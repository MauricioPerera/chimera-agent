// ============================================
// Chimera Agent — Agent-Shell Bridge
// Connects to Agent-Shell Core for structured
// command execution with context + history
// ============================================

import type { ToolDefinition } from '../core/types.js';
import { execSync } from 'child_process';
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync, mkdirSync, unlinkSync } from 'fs';
import { resolve, join } from 'path';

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

interface AgentShellRegistry {
  register(definition: Record<string, unknown>, handler: Function): { ok: boolean; error?: unknown };
  listAll(): Array<{ namespace: string; name: string; description?: string }>;
  getNamespaces(): string[];
}

/**
 * Register Chimera's built-in commands into Agent-Shell registry.
 * Agent-Shell's register() takes (definition, handler) as separate args.
 */
function registerChimeraCommands(registry: AgentShellRegistry, CommandBuilder: any): void {
  const register = (def: any, handler: (args: Record<string, unknown>, input?: unknown) => Promise<unknown>) => {
    const result = registry.register(def, handler);
    if (result && !(result as any).ok) {
      // silently skip registration errors (e.g. duplicates)
    }
  };

  // --- fs namespace ---
  register(
    new CommandBuilder('fs', 'list')
      .description('List directory contents')
      .optionalParam('path', 'string', 'Directory path', '.')
      .example('fs:list --path ./src')
      .build(),
    async (args) => {
      const dirPath = resolve(String(args.path || '.'));
      const entries = readdirSync(dirPath, { withFileTypes: true });
      return entries.map(e => ({
        name: e.name,
        type: e.isDirectory() ? 'directory' : 'file',
        size: e.isFile() ? statSync(join(dirPath, e.name)).size : null,
      }));
    }
  );

  register(
    new CommandBuilder('fs', 'read')
      .description('Read file contents')
      .requiredParam('path', 'string', 'File path')
      .example('fs:read --path ./README.md')
      .build(),
    async (args) => {
      const content = readFileSync(resolve(String(args.path)), 'utf-8');
      return content.length > 10000 ? content.slice(0, 10000) + '\n... (truncated)' : content;
    }
  );

  register(
    new CommandBuilder('fs', 'write')
      .description('Write content to a file')
      .requiredParam('path', 'string', 'File path')
      .requiredParam('content', 'string', 'File content')
      .example('fs:write --path ./out.txt --content "hello"')
      .requiresConfirmation()
      .build(),
    async (args) => {
      const filePath = resolve(String(args.path));
      const dir = resolve(filePath, '..');
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
      writeFileSync(filePath, String(args.content), 'utf-8');
      return { written: filePath, bytes: String(args.content).length };
    }
  );

  register(
    new CommandBuilder('fs', 'mkdir')
      .description('Create a directory')
      .requiredParam('path', 'string', 'Directory path')
      .example('fs:mkdir --path ./new-dir')
      .build(),
    async (args) => {
      const dirPath = resolve(String(args.path));
      mkdirSync(dirPath, { recursive: true });
      return { created: dirPath };
    }
  );

  register(
    new CommandBuilder('fs', 'delete')
      .description('Delete a file')
      .requiredParam('path', 'string', 'File path')
      .example('fs:delete --path ./tmp.txt --confirm')
      .requiresConfirmation()
      .build(),
    async (args) => {
      const filePath = resolve(String(args.path));
      unlinkSync(filePath);
      return { deleted: filePath };
    }
  );

  register(
    new CommandBuilder('fs', 'stat')
      .description('Get file/directory info (size, dates, type)')
      .requiredParam('path', 'string', 'File path')
      .example('fs:stat --path ./package.json')
      .build(),
    async (args) => {
      const filePath = resolve(String(args.path));
      const stat = statSync(filePath);
      return {
        path: filePath,
        type: stat.isDirectory() ? 'directory' : 'file',
        size: stat.size,
        created: stat.birthtime.toISOString(),
        modified: stat.mtime.toISOString(),
      };
    }
  );

  // --- shell namespace ---
  register(
    new CommandBuilder('shell', 'run')
      .description('Execute a shell command and return stdout/stderr')
      .requiredParam('command', 'string', 'Shell command to execute')
      .optionalParam('cwd', 'string', 'Working directory', '.')
      .optionalParam('timeout', 'int', 'Timeout in ms', '30000')
      .example('shell:run --command "node --version"')
      .build(),
    async (args) => {
      const output = execSync(String(args.command), {
        cwd: resolve(String(args.cwd || '.')),
        timeout: Number(args.timeout) || 30000,
        encoding: 'utf-8',
        maxBuffer: 1024 * 1024,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      return output.trim();
    }
  );

  // --- http namespace ---
  register(
    new CommandBuilder('http', 'get')
      .description('Make HTTP GET request')
      .requiredParam('url', 'string', 'URL to fetch')
      .example('http:get --url https://api.example.com/data')
      .build(),
    async (args) => {
      const response = await fetch(String(args.url));
      const text = await response.text();
      return { status: response.status, body: text.slice(0, 5000) };
    }
  );

  // --- env namespace ---
  register(
    new CommandBuilder('env', 'list')
      .description('List environment variables (names only, no values for security)')
      .example('env:list')
      .build(),
    async () => Object.keys(process.env).sort()
  );
}

/**
 * Execute a registered Chimera command (called by Agent-Shell Core)
 */
async function executeChimeraCommand(
  namespace: string,
  name: string,
  args: Record<string, unknown>
): Promise<{ code: number; data: unknown; error: string | null }> {
  try {
    switch (`${namespace}:${name}`) {
      case 'fs:list': {
        const dirPath = resolve(String(args.path || '.'));
        const entries = readdirSync(dirPath, { withFileTypes: true });
        const items = entries.map(e => ({
          name: e.name,
          type: e.isDirectory() ? 'directory' : 'file',
          size: e.isFile() ? statSync(join(dirPath, e.name)).size : null,
        }));
        return { code: 0, data: items, error: null };
      }

      case 'fs:read': {
        const filePath = resolve(String(args.path));
        const content = readFileSync(filePath, 'utf-8');
        return { code: 0, data: content.length > 10000 ? content.slice(0, 10000) + '\n... (truncated)' : content, error: null };
      }

      case 'fs:write': {
        const filePath = resolve(String(args.path));
        const dir = resolve(filePath, '..');
        if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
        writeFileSync(filePath, String(args.content), 'utf-8');
        return { code: 0, data: { written: filePath, bytes: String(args.content).length }, error: null };
      }

      case 'fs:mkdir': {
        const dirPath = resolve(String(args.path));
        mkdirSync(dirPath, { recursive: true });
        return { code: 0, data: { created: dirPath }, error: null };
      }

      case 'fs:delete': {
        const filePath = resolve(String(args.path));
        unlinkSync(filePath);
        return { code: 0, data: { deleted: filePath }, error: null };
      }

      case 'fs:stat': {
        const filePath = resolve(String(args.path));
        const stat = statSync(filePath);
        return {
          code: 0,
          data: {
            path: filePath,
            type: stat.isDirectory() ? 'directory' : 'file',
            size: stat.size,
            created: stat.birthtime.toISOString(),
            modified: stat.mtime.toISOString(),
          },
          error: null,
        };
      }

      case 'shell:run': {
        const cmd = String(args.command);
        const cwd = resolve(String(args.cwd || '.'));
        const timeout = Number(args.timeout) || 30000;
        const output = execSync(cmd, {
          cwd,
          timeout,
          encoding: 'utf-8',
          maxBuffer: 1024 * 1024,
          stdio: ['pipe', 'pipe', 'pipe'],
        });
        return { code: 0, data: output.trim(), error: null };
      }

      case 'http:get': {
        const url = String(args.url);
        const response = await fetch(url);
        const text = await response.text();
        return {
          code: response.ok ? 0 : 1,
          data: { status: response.status, body: text.slice(0, 5000) },
          error: response.ok ? null : `HTTP ${response.status}`,
        };
      }

      case 'env:list': {
        const names = Object.keys(process.env).sort();
        return { code: 0, data: names, error: null };
      }

      default:
        return { code: 2, data: null, error: `Unknown command: ${namespace}:${name}` };
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return { code: 1, data: null, error: message };
  }
}

/**
 * Creates the Shell Bridge tools that connect Chimera to Agent-Shell.
 */
export function createShellBridge(shell: AgentShellCore): ToolDefinition[] {
  return [
    {
      name: 'cli_help',
      description: 'Search and discover available CLI commands. Use FIRST to find commands before executing. Returns matching commands with usage info. Supports: "search <query>", "describe <ns:cmd>", "context" (see state), "history" (past commands).',
      category: 'shell',
      safe: true,
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Search query or meta-command. Examples: "search list files", "describe fs:read", "context", "history"',
          },
        },
        required: ['query'],
      },
      handler: async (args) => {
        const query = args.query as string;
        try {
          const response = await shell.exec(query);
          if (response.code === 0) {
            return typeof response.data === 'string'
              ? response.data
              : JSON.stringify(response.data, null, 2);
          }
          if (response.code === 2) {
            return `No results for "${query}". Try broader search.\n\nProtocol:\n${shell.help()}`;
          }
          return response.error || 'Unknown error';
        } catch {
          return shell.help();
        }
      },
    },
    {
      name: 'cli_exec',
      description: `Execute a command via Agent-Shell. Use cli_help first to discover commands.

Commands:
- fs:list [path] — List directory
- fs:read --path <file> — Read file
- fs:write --path <file> --content <data> — Write file (--confirm)
- fs:mkdir --path <dir> — Create directory
- fs:delete --path <file> — Delete file (--confirm)
- fs:stat --path <file> — File info
- shell:run --command <cmd> — Run shell command
- http:get --url <url> — HTTP GET
- env:list — List env var names

Modifiers: --dry-run, --format json|table, --limit N
Pipelines: cmd1 >> cmd2`,
      category: 'shell',
      safe: false,
      parameters: {
        type: 'object',
        properties: {
          command: {
            type: 'string',
            description: 'Command to execute. Format: namespace:command --arg value. Example: "fs:list --path ./src"',
          },
        },
        required: ['command'],
      },
      handler: async (args) => {
        const command = args.command as string;
        try {
          const response = await shell.exec(command);
          const result: Record<string, unknown> = {
            success: response.code === 0,
            code: response.code,
            duration_ms: response.meta?.duration_ms,
          };
          if (response.code === 0) {
            result.data = response.data;
          } else {
            result.error = response.error;
            if (response.code === 2) result.hint = 'Command not found. Use cli_help("search <query>") to find it.';
            if (response.code === 4) result.hint = 'Needs confirmation. Re-run with --confirm.';
          }
          return JSON.stringify(result, null, 2);
        } catch (error) {
          return JSON.stringify({ success: false, error: error instanceof Error ? error.message : String(error) });
        }
      },
    },
  ];
}

/**
 * Creates a standalone shell bridge when Agent-Shell is not installed.
 * Provides direct fs/shell/http tools without the Agent-Shell framework.
 */
export function createFallbackShellBridge(): ToolDefinition[] {
  return [
    {
      name: 'shell_exec',
      description: 'Execute a shell command directly. Returns stdout. Supports: any system command, file operations, git, etc.',
      category: 'shell',
      safe: false,
      parameters: {
        type: 'object',
        properties: {
          command: {
            type: 'string',
            description: 'Shell command to execute. Examples: "ls -la", "cat file.txt", "git status"',
          },
          cwd: {
            type: 'string',
            description: 'Working directory (optional, defaults to current dir)',
          },
        },
        required: ['command'],
      },
      handler: async (args) => {
        try {
          const output = execSync(String(args.command), {
            cwd: args.cwd ? resolve(String(args.cwd)) : undefined,
            timeout: 30000,
            encoding: 'utf-8',
            maxBuffer: 1024 * 1024,
            stdio: ['pipe', 'pipe', 'pipe'],
          });
          return output.trim() || '(no output)';
        } catch (err: unknown) {
          const error = err as { stderr?: string; message?: string };
          return `Error: ${error.stderr || error.message || String(err)}`;
        }
      },
    },
    {
      name: 'read_file',
      description: 'Read the contents of a file',
      category: 'shell',
      safe: true,
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'File path to read' },
        },
        required: ['path'],
      },
      handler: async (args) => {
        try {
          const content = readFileSync(resolve(String(args.path)), 'utf-8');
          return content.length > 10000 ? content.slice(0, 10000) + '\n... (truncated)' : content;
        } catch (err: unknown) {
          return `Error: ${(err as Error).message}`;
        }
      },
    },
    {
      name: 'write_file',
      description: 'Write content to a file (creates dirs if needed)',
      category: 'shell',
      safe: false,
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'File path to write' },
          content: { type: 'string', description: 'Content to write' },
        },
        required: ['path', 'content'],
      },
      handler: async (args) => {
        try {
          const filePath = resolve(String(args.path));
          const dir = resolve(filePath, '..');
          if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
          writeFileSync(filePath, String(args.content), 'utf-8');
          return `Written ${String(args.content).length} bytes to ${filePath}`;
        } catch (err: unknown) {
          return `Error: ${(err as Error).message}`;
        }
      },
    },
    {
      name: 'list_dir',
      description: 'List directory contents with file types and sizes',
      category: 'shell',
      safe: true,
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Directory path (default: current dir)' },
        },
      },
      handler: async (args) => {
        try {
          const dirPath = resolve(String(args.path || '.'));
          const entries = readdirSync(dirPath, { withFileTypes: true });
          return entries.map(e => {
            const type = e.isDirectory() ? 'DIR ' : 'FILE';
            const size = e.isFile() ? ` (${statSync(join(dirPath, e.name)).size}b)` : '';
            return `${type} ${e.name}${size}`;
          }).join('\n');
        } catch (err: unknown) {
          return `Error: ${(err as Error).message}`;
        }
      },
    },
  ];
}

export { registerChimeraCommands, executeChimeraCommand };
