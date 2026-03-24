// ============================================
// Chimera Agent — Agent-Shell Bridge
// Exposes Agent-Shell's 58+ commands as 2 tools
// for the LLM: cli_help and cli_exec
// ============================================

import type { ToolDefinition } from '../core/types.js';

/**
 * Agent-Shell Core response interface
 */
interface ShellResponse {
  code: number;     // 0=success, 1=error, 2=notfound, 3=ratereject, 4=confirm
  data: unknown;
  error: string | null;
  meta: {
    duration_ms: number;
    command: string;
    mode: string;
    timestamp: string;
  };
}

/**
 * Agent-Shell Core interface (from agent-shell package)
 */
interface AgentShellCore {
  help(): string;
  exec(cmd: string): Promise<ShellResponse>;
}

/**
 * Creates the Shell Bridge tools that connect Chimera to Agent-Shell.
 *
 * Agent-Shell's genius: instead of registering 58+ individual tools
 * (consuming ~600 tokens each in the LLM context), it exposes just 2:
 *   - cli_help(query) → semantic search finds relevant commands
 *   - cli_exec(command) → executes any registered command
 *
 * This keeps the token budget constant regardless of how many
 * commands are registered.
 */
export function createShellBridge(shell: AgentShellCore): ToolDefinition[] {
  return [
    {
      name: 'cli_help',
      description: `Search and discover available CLI commands by description. Returns matching commands with usage info. Use this FIRST to find the right command before executing. Supports: search <query>, describe <command>, list namespaces.

Available command namespaces: fs (files), shell (system), http (web requests), json (data), env (environment), workspace (project), git (version control), cron (scheduling), secrets (credentials), process (system processes).

Example queries: "search list files", "describe fs:list", "search git status"`,
      category: 'shell',
      safe: true, // Read-only discovery
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Search query or command. Examples: "search read file", "describe fs:read", "list"',
          },
        },
        required: ['query'],
      },
      handler: async (args) => {
        const query = args.query as string;

        try {
          // Use Agent-Shell's exec for search/describe commands
          const response = await shell.exec(query);

          if (response.code === 0) {
            return typeof response.data === 'string'
              ? response.data
              : JSON.stringify(response.data, null, 2);
          }

          // If search fails, return the help protocol
          if (response.code === 2) {
            return `No results for "${query}". Try: search <broader query>\n\nProtocol:\n${shell.help()}`;
          }

          return response.error || 'Unknown error during search';
        } catch (error) {
          // Fallback: return the static help protocol
          return shell.help();
        }
      },
    },
    {
      name: 'cli_exec',
      description: `Execute a CLI command from the Agent-Shell registry. Use cli_help first to find the right command and its arguments.

Command format: namespace:command [arguments]

Common commands:
- fs:list [path] — List directory contents
- fs:read <path> — Read file content
- fs:write <path> --content <data> — Write to file
- shell:run <command> — Execute shell command
- http:get <url> — HTTP GET request
- git:status — Git repository status
- git:log — Git commit history
- json:query <path> <jq-filter> — Query JSON files

Supports: pipelines (cmd1 >> cmd2), dry-run (--dry-run), batch operations.`,
      category: 'shell',
      safe: false, // Commands may modify state
      parameters: {
        type: 'object',
        properties: {
          command: {
            type: 'string',
            description: 'The command to execute. Format: namespace:command [args]. Example: "fs:list ./src"',
          },
        },
        required: ['command'],
      },
      handler: async (args) => {
        const command = args.command as string;

        try {
          const response = await shell.exec(command);

          // Format response based on code
          const result: Record<string, unknown> = {
            success: response.code === 0,
            code: response.code,
            duration_ms: response.meta?.duration_ms,
          };

          if (response.code === 0) {
            result.data = response.data;
          } else {
            result.error = response.error;
            // Add helpful hints for common errors
            if (response.code === 2) {
              result.hint = 'Command not found. Use cli_help to search for the right command.';
            } else if (response.code === 4) {
              result.hint = 'Command requires confirmation. Re-run with --confirm flag.';
            }
          }

          return JSON.stringify(result, null, 2);
        } catch (error) {
          return JSON.stringify({
            success: false,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      },
    },
  ];
}

/**
 * Creates a lightweight shell bridge when Agent-Shell is not installed.
 * Falls back to basic shell execution via child_process.
 */
export function createFallbackShellBridge(): ToolDefinition[] {
  return [
    {
      name: 'cli_help',
      description: 'List available commands. Note: Agent-Shell is not installed, only basic shell execution is available.',
      category: 'shell',
      safe: true,
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search query (ignored in fallback mode)' },
        },
        required: ['query'],
      },
      handler: async () => {
        return 'Agent-Shell is not installed. Only shell_exec (basic shell command execution) is available. Install Agent-Shell for 58+ semantic-searchable commands.';
      },
    },
  ];
}
