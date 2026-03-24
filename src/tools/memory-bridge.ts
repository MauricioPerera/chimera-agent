// ============================================
// Chimera Agent — RepoMemory Bridge
// Exposes RepoMemory v2 as tools for the LLM:
// recall, remember, learn_skill, save_session
// ============================================

import type { ToolDefinition, Message } from '../core/types.js';

/**
 * RepoMemory interfaces (from @rckflr/repomemory)
 */
interface SearchResult<T> {
  entity: T;
  score: number;
}

interface RecallContext {
  memories: SearchResult<{ content: string; tags: string[] }>[];
  skills: SearchResult<{ content: string; tags: string[] }>[];
  knowledge: SearchResult<{ content: string }>[];
  profile: Record<string, unknown> | null;
  formatted: string;
  totalItems: number;
  estimatedChars: number;
}

interface SaveResult {
  id: string;
  type: string;
}

interface RepoMemoryInstance {
  recall(agentId: string, userId: string, query: string, options?: Record<string, unknown>): RecallContext;
  memories: {
    save(agentId: string, userId: string, input: {
      content: string;
      tags?: string[];
      category?: string;
    }): [SaveResult, unknown];
    search(agentId: string, userId: string, query: string, limit?: number): SearchResult<{ content: string; tags: string[] }>[];
    list(agentId: string, userId?: string): Array<{ id: string; content: string; tags: string[]; category: string }>;
  };
  skills: {
    save(agentId: string, userId: string | undefined, input: {
      content: string;
      tags?: string[];
      category?: string;
      status?: string;
    }): [SaveResult, unknown];
    search(agentId: string, query: string, limit?: number, includeShared?: boolean): SearchResult<{ content: string; tags: string[] }>[];
  };
  sessions: {
    save(agentId: string, userId: string, input: {
      content: string;
      messages?: Array<{ role: string; content: string; timestamp?: string }>;
      conversationId?: string;
      startedAt?: string;
      endedAt?: string;
    }): [SaveResult, unknown];
  };
  mine?(sessionId: string): Promise<unknown>;
  consolidate?(agentId: string, userId: string): Promise<unknown>;
  stats(): Record<string, unknown>;
}

/**
 * Default agent/user IDs for Chimera
 */
const CHIMERA_AGENT_ID = 'chimera';

/**
 * Creates the Memory Bridge tools that connect Chimera to RepoMemory v2.
 *
 * RepoMemory provides:
 * - Persistent memory across sessions (facts, decisions, preferences)
 * - Skill storage (procedures, workflows, configurations)
 * - Session history with mining capabilities
 * - Semantic search across all collections
 * - Git-like versioning with snapshots
 */
export function createMemoryBridge(repo: RepoMemoryInstance, userId = 'default'): ToolDefinition[] {
  return [
    // --- Recall: search all memory ---
    {
      name: 'recall',
      description: `Search agent memory for relevant context. Searches across memories, skills, and knowledge to find information from past sessions. Use this to remember things you've learned, user preferences, or procedures you've used before.`,
      category: 'memory',
      safe: true,
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'What to search for in memory. Be specific. Examples: "user timezone preference", "deploy procedure for production", "database connection settings"',
          },
          limit: {
            type: 'string',
            description: 'Maximum results to return (default: 5)',
            default: '5',
          },
        },
        required: ['query'],
      },
      handler: async (args) => {
        const query = args.query as string;
        const limit = parseInt((args.limit as string) || '5', 10);

        try {
          const context = repo.recall(CHIMERA_AGENT_ID, userId, query, { limit });

          if (context.totalItems === 0) {
            return JSON.stringify({ found: false, message: 'No relevant memories found for this query.' });
          }

          return JSON.stringify({
            found: true,
            totalItems: context.totalItems,
            memories: context.memories.map(r => ({
              content: r.entity.content,
              tags: r.entity.tags,
              relevance: Math.round(r.score * 100) / 100,
            })),
            skills: context.skills.map(r => ({
              content: r.entity.content,
              tags: r.entity.tags,
              relevance: Math.round(r.score * 100) / 100,
            })),
            knowledge: context.knowledge.map(r => ({
              content: r.entity.content,
              relevance: Math.round(r.score * 100) / 100,
            })),
            formatted: context.formatted,
          }, null, 2);
        } catch (error) {
          return JSON.stringify({ error: error instanceof Error ? error.message : String(error) });
        }
      },
    },

    // --- Remember: save a memory ---
    {
      name: 'remember',
      description: `Save important information to persistent memory. Use this to remember facts, decisions, user preferences, or anything useful for future sessions. Memories persist across all sessions and are searchable.

Categories: fact (default), decision, issue, task, correction`,
      category: 'memory',
      safe: false,
      parameters: {
        type: 'object',
        properties: {
          content: {
            type: 'string',
            description: 'What to remember. Be clear and specific. Example: "User prefers TypeScript over JavaScript for new projects"',
          },
          tags: {
            type: 'string',
            description: 'Comma-separated tags for categorization. Example: "user-preference,language,typescript"',
          },
          category: {
            type: 'string',
            description: 'Memory category',
            enum: ['fact', 'decision', 'issue', 'task', 'correction'],
            default: 'fact',
          },
        },
        required: ['content'],
      },
      handler: async (args) => {
        const content = args.content as string;
        const tags = (args.tags as string)?.split(',').map(t => t.trim()).filter(Boolean) || [];
        const category = (args.category as string) || 'fact';

        try {
          const [memory] = repo.memories.save(CHIMERA_AGENT_ID, userId, {
            content,
            tags,
            category,
          });

          return JSON.stringify({
            saved: true,
            id: memory.id,
            message: `Memory saved: "${content.slice(0, 60)}..."`,
          });
        } catch (error) {
          return JSON.stringify({ error: error instanceof Error ? error.message : String(error) });
        }
      },
    },

    // --- Learn Skill: save a reusable procedure ---
    {
      name: 'learn_skill',
      description: `Save a reusable procedure or skill to memory. Use this after completing a complex task to save the steps for future reuse. Skills are searchable and can be recalled in future sessions.

Categories: procedure (default), configuration, troubleshooting, workflow`,
      category: 'memory',
      safe: false,
      parameters: {
        type: 'object',
        properties: {
          content: {
            type: 'string',
            description: 'The procedure/skill to save. Include step-by-step instructions. Example: "To deploy to production: 1. Run tests 2. Build 3. Push to main 4. Verify deployment"',
          },
          tags: {
            type: 'string',
            description: 'Comma-separated tags. Example: "deployment,production,ci-cd"',
          },
          category: {
            type: 'string',
            description: 'Skill category',
            enum: ['procedure', 'configuration', 'troubleshooting', 'workflow'],
            default: 'procedure',
          },
        },
        required: ['content'],
      },
      handler: async (args) => {
        const content = args.content as string;
        const tags = (args.tags as string)?.split(',').map(t => t.trim()).filter(Boolean) || [];
        const category = (args.category as string) || 'procedure';

        try {
          const [skill] = repo.skills.save(CHIMERA_AGENT_ID, undefined, {
            content,
            tags,
            category,
          });

          return JSON.stringify({
            saved: true,
            id: skill.id,
            message: `Skill saved: "${content.slice(0, 60)}..."`,
          });
        } catch (error) {
          return JSON.stringify({ error: error instanceof Error ? error.message : String(error) });
        }
      },
    },

    // --- Memory Stats ---
    {
      name: 'memory_stats',
      description: 'Show memory statistics: how many memories, skills, sessions, etc. are stored.',
      category: 'memory',
      safe: true,
      parameters: {
        type: 'object',
        properties: {},
      },
      handler: async () => {
        try {
          const stats = repo.stats();
          return JSON.stringify(stats, null, 2);
        } catch (error) {
          return JSON.stringify({ error: error instanceof Error ? error.message : String(error) });
        }
      },
    },
  ];
}

/**
 * Save a conversation session to RepoMemory.
 * Called automatically at end of each agent conversation.
 */
export function saveSessionToMemory(
  repo: RepoMemoryInstance,
  messages: Message[],
  sessionId: string,
  userId = 'default'
): void {
  try {
    // Filter to user/assistant messages only
    const sessionMessages = messages
      .filter(m => m.role === 'user' || m.role === 'assistant')
      .map(m => ({
        role: m.role,
        content: m.content || '',
        timestamp: new Date().toISOString(),
      }));

    if (sessionMessages.length === 0) return;

    // Build content summary
    const content = sessionMessages
      .map(m => `${m.role}: ${m.content}`)
      .join('\n\n');

    repo.sessions.save(CHIMERA_AGENT_ID, userId, {
      content: content.slice(0, 100000), // Max 100k chars
      messages: sessionMessages,
      conversationId: sessionId,
      startedAt: sessionMessages[0].timestamp,
      endedAt: sessionMessages[sessionMessages.length - 1].timestamp,
    });
  } catch {
    // Silently fail — memory is best-effort
  }
}

/**
 * Creates a fallback memory bridge when RepoMemory is not installed.
 * Uses in-memory Map for basic recall within a session.
 */
export function createFallbackMemoryBridge(): ToolDefinition[] {
  const inMemory = new Map<string, { content: string; tags: string[] }>();

  return [
    {
      name: 'recall',
      description: 'Search memory (in-memory only — RepoMemory not installed).',
      category: 'memory',
      safe: true,
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search query' },
        },
        required: ['query'],
      },
      handler: async (args) => {
        const query = (args.query as string).toLowerCase();
        const results = Array.from(inMemory.values())
          .filter(m => m.content.toLowerCase().includes(query) || m.tags.some(t => t.includes(query)));

        return JSON.stringify({
          found: results.length > 0,
          results: results.slice(0, 5),
          note: 'Using in-memory fallback. Install RepoMemory for persistent memory.',
        });
      },
    },
    {
      name: 'remember',
      description: 'Save to memory (in-memory only — RepoMemory not installed).',
      category: 'memory',
      safe: false,
      parameters: {
        type: 'object',
        properties: {
          content: { type: 'string', description: 'What to remember' },
          tags: { type: 'string', description: 'Comma-separated tags' },
        },
        required: ['content'],
      },
      handler: async (args) => {
        const content = args.content as string;
        const tags = (args.tags as string)?.split(',').map(t => t.trim()) || [];
        const id = `mem_${Date.now()}`;
        inMemory.set(id, { content, tags });
        return JSON.stringify({ saved: true, id, note: 'In-memory only. Will be lost on restart.' });
      },
    },
  ];
}
