// ============================================
// Chimera Agent — Session Store
// SQLite-based session persistence with FTS5
// Inspired by Hermes Agent's hermes_state.py
// ============================================

import Database from 'better-sqlite3';
import { randomUUID } from 'crypto';
import { mkdirSync, existsSync } from 'fs';
import { dirname } from 'path';
import type { Message, Session } from '../core/types.js';

export class SessionStore {
  private db: Database.Database;

  constructor(dbPath: string) {
    // Ensure directory exists
    const dir = dirname(dbPath);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }

    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.initialize();
  }

  private initialize(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL DEFAULT 'Untitled',
        platform TEXT NOT NULL DEFAULT 'cli',
        user_id TEXT,
        model TEXT NOT NULL DEFAULT 'unknown',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        message_count INTEGER NOT NULL DEFAULT 0,
        token_count INTEGER NOT NULL DEFAULT 0,
        metadata TEXT
      );

      CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL REFERENCES sessions(id),
        role TEXT NOT NULL,
        content TEXT,
        tool_calls TEXT,
        tool_call_id TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_messages_session
        ON messages(session_id, id);
    `);

    // FTS5 for full-text search across messages
    try {
      this.db.exec(`
        CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
          content,
          session_id UNINDEXED,
          content='messages',
          content_rowid='id'
        );

        CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages BEGIN
          INSERT INTO messages_fts(rowid, content, session_id)
          VALUES (new.id, new.content, new.session_id);
        END;
      `);
    } catch {
      // FTS5 might already exist or not be available
    }
  }

  /**
   * Create a new session
   */
  createSession(platform: string, model: string, userId?: string): string {
    const id = randomUUID();
    this.db.prepare(`
      INSERT INTO sessions (id, platform, model, user_id)
      VALUES (?, ?, ?, ?)
    `).run(id, platform, model, userId || null);
    return id;
  }

  /**
   * Save messages to a session
   */
  saveMessages(sessionId: string, messages: Message[]): void {
    const insert = this.db.prepare(`
      INSERT INTO messages (session_id, role, content, tool_calls, tool_call_id)
      VALUES (?, ?, ?, ?, ?)
    `);

    const transaction = this.db.transaction((msgs: Message[]) => {
      for (const msg of msgs) {
        // Skip system messages
        if (msg.role === 'system') continue;

        insert.run(
          sessionId,
          msg.role,
          msg.content,
          msg.tool_calls ? JSON.stringify(msg.tool_calls) : null,
          msg.tool_call_id || null
        );
      }

      // Update session stats
      this.db.prepare(`
        UPDATE sessions SET
          updated_at = datetime('now'),
          message_count = (SELECT COUNT(*) FROM messages WHERE session_id = ?)
        WHERE id = ?
      `).run(sessionId, sessionId);
    });

    transaction(messages);
  }

  /**
   * Update session title (auto-generate from first user message)
   */
  updateTitle(sessionId: string, title: string): void {
    this.db.prepare('UPDATE sessions SET title = ? WHERE id = ?').run(title, sessionId);
  }

  /**
   * Get messages for a session
   */
  getMessages(sessionId: string): Message[] {
    const rows = this.db.prepare(`
      SELECT role, content, tool_calls, tool_call_id
      FROM messages
      WHERE session_id = ?
      ORDER BY id ASC
    `).all(sessionId) as Array<{
      role: string;
      content: string | null;
      tool_calls: string | null;
      tool_call_id: string | null;
    }>;

    return rows.map(row => ({
      role: row.role as Message['role'],
      content: row.content,
      ...(row.tool_calls ? { tool_calls: JSON.parse(row.tool_calls) } : {}),
      ...(row.tool_call_id ? { tool_call_id: row.tool_call_id } : {}),
    }));
  }

  /**
   * List recent sessions
   */
  listSessions(limit = 20): Session[] {
    return this.db.prepare(`
      SELECT id, title, platform, user_id as userId, model,
             created_at as createdAt, updated_at as updatedAt,
             message_count as messageCount, token_count as tokenCount
      FROM sessions
      ORDER BY updated_at DESC
      LIMIT ?
    `).all(limit) as Session[];
  }

  /**
   * Full-text search across messages
   */
  search(query: string, limit = 10): Array<{ sessionId: string; content: string; rank: number }> {
    try {
      return this.db.prepare(`
        SELECT session_id as sessionId, content, rank
        FROM messages_fts
        WHERE messages_fts MATCH ?
        ORDER BY rank
        LIMIT ?
      `).all(query, limit) as Array<{ sessionId: string; content: string; rank: number }>;
    } catch {
      return [];
    }
  }

  /**
   * Get session by ID
   */
  getSession(sessionId: string): Session | undefined {
    return this.db.prepare(`
      SELECT id, title, platform, user_id as userId, model,
             created_at as createdAt, updated_at as updatedAt,
             message_count as messageCount, token_count as tokenCount
      FROM sessions
      WHERE id = ?
    `).get(sessionId) as Session | undefined;
  }

  /**
   * Close database
   */
  close(): void {
    this.db.close();
  }
}
