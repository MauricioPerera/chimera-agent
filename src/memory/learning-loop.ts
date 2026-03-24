// ============================================
// Chimera Agent — Learning Loop
// Auto-extracts skills and memories after tasks
// Inspired by Hermes Agent's self-improving skills
// ============================================

import type { Message, LLMProvider } from '../core/types.js';

interface RepoMemoryLike {
  mine?(sessionId: string): Promise<unknown>;
  sessions: {
    save(agentId: string, userId: string, input: {
      content: string;
      messages?: Array<{ role: string; content: string }>;
      conversationId?: string;
      startedAt?: string;
      endedAt?: string;
    }): [{ id: string }, unknown];
  };
  memories: {
    save(agentId: string, userId: string, input: {
      content: string;
      tags?: string[];
      category?: string;
    }): [{ id: string }, unknown];
  };
  skills: {
    save(agentId: string, userId: string | undefined, input: {
      content: string;
      tags?: string[];
      category?: string;
    }): [{ id: string }, unknown];
  };
}

export interface LearningResult {
  sessionSaved: boolean;
  mined: boolean;
  memoriesExtracted: number;
  skillsExtracted: number;
}

/**
 * The Learning Loop evaluates completed conversations and:
 * 1. Saves the session to RepoMemory
 * 2. If RepoMemory has AI mining, triggers automatic extraction
 * 3. If not, uses a lightweight LLM-based extraction
 *
 * This is what makes Chimera self-improving:
 * each task can generate reusable knowledge.
 */
export class LearningLoop {
  private readonly repo?: RepoMemoryLike;
  private readonly llm?: LLMProvider;
  private readonly minMessagesForLearning = 4; // At least 2 exchanges

  constructor(repo?: RepoMemoryLike, llm?: LLMProvider) {
    this.repo = repo;
    this.llm = llm;
  }

  /**
   * Evaluate a completed conversation for learning opportunities.
   * Called at the end of each agent turn when tools were used.
   */
  async evaluate(
    messages: Message[],
    sessionId: string,
    userId = 'default'
  ): Promise<LearningResult> {
    const result: LearningResult = {
      sessionSaved: false,
      mined: false,
      memoriesExtracted: 0,
      skillsExtracted: 0,
    };

    if (!this.repo) return result;

    // Filter relevant messages
    const relevant = messages.filter(m =>
      m.role === 'user' || m.role === 'assistant'
    );

    if (relevant.length < this.minMessagesForLearning) return result;

    // 1. Save session to RepoMemory
    try {
      const content = relevant
        .map(m => `${m.role}: ${m.content || ''}`)
        .join('\n\n');

      this.repo.sessions.save('chimera', userId, {
        content: content.slice(0, 100000),
        messages: relevant.map(m => ({
          role: m.role,
          content: m.content || '',
        })),
        conversationId: sessionId,
        startedAt: new Date().toISOString(),
        endedAt: new Date().toISOString(),
      });

      result.sessionSaved = true;
    } catch {
      // Session save is best-effort
    }

    // 2. Check if the conversation involved tool usage (indicates a task)
    const hadToolCalls = messages.some(m => m.tool_calls?.length);
    if (!hadToolCalls) return result;

    // 3. Try RepoMemory's built-in mining first
    if (this.repo.mine) {
      try {
        await this.repo.mine(sessionId);
        result.mined = true;
        return result;
      } catch {
        // Fall through to LLM-based extraction
      }
    }

    // 4. Lightweight LLM-based extraction (if no mining available)
    if (this.llm) {
      try {
        const extracted = await this.extractWithLLM(messages);
        result.memoriesExtracted = extracted.memories;
        result.skillsExtracted = extracted.skills;
      } catch {
        // Extraction is best-effort
      }
    }

    return result;
  }

  /**
   * Use the LLM to extract memories and skills from a conversation.
   * This is a lightweight alternative to RepoMemory's mining pipeline.
   */
  private async extractWithLLM(
    messages: Message[]
  ): Promise<{ memories: number; skills: number }> {
    if (!this.llm || !this.repo) return { memories: 0, skills: 0 };

    const conversation = messages
      .filter(m => m.role === 'user' || m.role === 'assistant')
      .map(m => `${m.role}: ${m.content || ''}`)
      .join('\n')
      .slice(0, 4000); // Keep prompt small

    const extractionPrompt = `Analyze this conversation and extract learnings.

Return a JSON object with:
- "memories": array of {content, tags[], category} — facts or preferences learned
- "skills": array of {content, tags[], category} — reusable procedures discovered

Categories for memories: fact, decision, issue, task, correction
Categories for skills: procedure, configuration, troubleshooting, workflow

Only include genuinely useful learnings. Return empty arrays if nothing significant.

Conversation:
${conversation}

JSON:`;

    const response = await this.llm.chat([
      { role: 'user', content: extractionPrompt },
    ]);

    if (!response.content) return { memories: 0, skills: 0 };

    try {
      // Extract JSON from response
      const jsonMatch = response.content.match(/\{[\s\S]*\}/);
      if (!jsonMatch) return { memories: 0, skills: 0 };

      const extracted = JSON.parse(jsonMatch[0]) as {
        memories?: Array<{ content: string; tags?: string[]; category?: string }>;
        skills?: Array<{ content: string; tags?: string[]; category?: string }>;
      };

      let memCount = 0;
      let skillCount = 0;

      // Save extracted memories
      if (extracted.memories?.length) {
        for (const mem of extracted.memories.slice(0, 3)) { // Max 3 per conversation
          try {
            this.repo.memories.save('chimera', 'default', {
              content: mem.content,
              tags: mem.tags || [],
              category: mem.category || 'fact',
            });
            memCount++;
          } catch { /* skip invalid */ }
        }
      }

      // Save extracted skills
      if (extracted.skills?.length) {
        for (const skill of extracted.skills.slice(0, 2)) { // Max 2 per conversation
          try {
            this.repo.skills.save('chimera', undefined, {
              content: skill.content,
              tags: skill.tags || [],
              category: skill.category || 'procedure',
            });
            skillCount++;
          } catch { /* skip invalid */ }
        }
      }

      return { memories: memCount, skills: skillCount };
    } catch {
      return { memories: 0, skills: 0 };
    }
  }
}
