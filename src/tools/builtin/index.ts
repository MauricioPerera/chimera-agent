// ============================================
// Chimera Agent — Builtin Tools Index
// ============================================

export { webFetchTool } from './web-fetch.js';
export { codeExecTool } from './code-exec.js';

import { webFetchTool } from './web-fetch.js';
import { codeExecTool } from './code-exec.js';
import type { ToolDefinition } from '../../core/types.js';

/**
 * All builtin tools
 */
export const builtinTools: ToolDefinition[] = [
  webFetchTool,
  codeExecTool,
];
