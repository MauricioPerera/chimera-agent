// ============================================
// Chimera Agent — Web Fetch Tool
// ============================================

import type { ToolDefinition } from '../../core/types.js';

export const webFetchTool: ToolDefinition = {
  name: 'web_fetch',
  description: 'Fetch content from a URL and return the text. Useful for reading web pages, APIs, or downloading text content.',
  category: 'web',
  safe: true,
  parameters: {
    type: 'object',
    properties: {
      url: {
        type: 'string',
        description: 'The URL to fetch',
      },
      method: {
        type: 'string',
        description: 'HTTP method',
        enum: ['GET', 'POST', 'PUT', 'DELETE'],
        default: 'GET',
      },
      headers: {
        type: 'string',
        description: 'JSON string of headers to include',
      },
      body: {
        type: 'string',
        description: 'Request body (for POST/PUT)',
      },
      max_length: {
        type: 'string',
        description: 'Maximum response length in characters (default: 10000)',
        default: '10000',
      },
    },
    required: ['url'],
  },
  handler: async (args) => {
    const url = args.url as string;
    const method = (args.method as string) || 'GET';
    const maxLength = parseInt((args.max_length as string) || '10000', 10);

    try {
      const fetchOptions: RequestInit = {
        method,
        headers: {
          'User-Agent': 'Chimera-Agent/0.1',
          ...(args.headers ? JSON.parse(args.headers as string) : {}),
        },
      };

      if (args.body && (method === 'POST' || method === 'PUT')) {
        fetchOptions.body = args.body as string;
      }

      const response = await fetch(url, fetchOptions);
      const contentType = response.headers.get('content-type') || '';

      let text: string;
      if (contentType.includes('application/json')) {
        const json = await response.json();
        text = JSON.stringify(json, null, 2);
      } else {
        text = await response.text();
      }

      // Truncate if needed
      if (text.length > maxLength) {
        text = text.slice(0, maxLength) + `\n\n[Truncated: ${text.length} total characters]`;
      }

      return JSON.stringify({
        status: response.status,
        contentType,
        length: text.length,
        content: text,
      });
    } catch (error) {
      return JSON.stringify({
        error: error instanceof Error ? error.message : String(error),
      });
    }
  },
};
