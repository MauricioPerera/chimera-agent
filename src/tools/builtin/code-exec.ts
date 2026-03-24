// ============================================
// Chimera Agent — Code Execution Tool
// Safe subprocess execution with timeout
// ============================================

import { execSync } from 'child_process';
import type { ToolDefinition } from '../../core/types.js';

export const codeExecTool: ToolDefinition = {
  name: 'shell_exec',
  description: 'Execute a shell command and return stdout/stderr. Use for running scripts, checking file contents, git operations, etc. Commands run in the current working directory.',
  category: 'execution',
  safe: false, // Never run shell commands in parallel
  parameters: {
    type: 'object',
    properties: {
      command: {
        type: 'string',
        description: 'The shell command to execute',
      },
      timeout: {
        type: 'string',
        description: 'Timeout in milliseconds (default: 30000)',
        default: '30000',
      },
      cwd: {
        type: 'string',
        description: 'Working directory (default: current directory)',
      },
    },
    required: ['command'],
  },
  handler: async (args) => {
    const command = args.command as string;
    const timeout = parseInt((args.timeout as string) || '30000', 10);
    const cwd = (args.cwd as string) || process.cwd();

    // Basic safety: block obviously dangerous commands
    const blocked = ['rm -rf /', 'format c:', 'mkfs', ':(){:|:&};:'];
    if (blocked.some(b => command.includes(b))) {
      return JSON.stringify({ error: 'Command blocked for safety' });
    }

    try {
      const output = execSync(command, {
        timeout,
        cwd,
        encoding: 'utf-8',
        maxBuffer: 1024 * 1024, // 1MB
        stdio: ['pipe', 'pipe', 'pipe'],
      });

      return JSON.stringify({
        exitCode: 0,
        stdout: output.slice(0, 10000),
        command,
      });
    } catch (error: unknown) {
      const execError = error as { status?: number; stdout?: string; stderr?: string; message?: string };
      return JSON.stringify({
        exitCode: execError.status || 1,
        stdout: (execError.stdout || '').slice(0, 5000),
        stderr: (execError.stderr || execError.message || '').slice(0, 5000),
        command,
      });
    }
  },
};
