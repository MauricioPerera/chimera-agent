// ============================================
// Chimera Agent — Core Types
// Inspired by Hermes Agent's type system
// ============================================

// --- LLM Message Types (OpenAI-compatible) ---

export interface Message {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  name?: string;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

export interface ToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string; // JSON string
  };
}

export interface ToolResult {
  role: 'tool';
  tool_call_id: string;
  content: string;
}

// --- Tool Definition (JSON Schema format) ---

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: JsonSchema;
  handler: ToolHandler;
  safe?: boolean;       // Can run in parallel (read-only operations)
  category?: string;
  enabled?: boolean;
}

export interface JsonSchema {
  type: 'object';
  properties: Record<string, {
    type: string;
    description?: string;
    enum?: string[];
    items?: { type: string };
    default?: unknown;
  }>;
  required?: string[];
}

export type ToolHandler = (args: Record<string, unknown>) => Promise<string>;

// --- LLM Provider Interface ---

export interface LLMResponse {
  content: string | null;
  toolCalls: ToolCall[] | null;
  finishReason: 'stop' | 'tool_calls' | 'length' | 'error';
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  model?: string;
  raw?: unknown;
}

export interface LLMProvider {
  readonly name: string;
  readonly model: string;

  chat(
    messages: Message[],
    tools?: ToolDefinition[],
    options?: LLMOptions
  ): Promise<LLMResponse>;

  listModels?(): Promise<string[]>;
  setModel?(model: string): void;
}

export interface LLMOptions {
  temperature?: number;
  maxTokens?: number;
  topP?: number;
  stop?: string[];
  stream?: boolean;
}

// --- Agent Context ---

export interface AgentContext {
  sessionId: string;
  userId?: string;
  platform: 'cli' | 'telegram' | 'discord' | 'slack' | 'api';
  systemPrompt: string;
  history: Message[];
  metadata?: Record<string, unknown>;
}

// --- Session ---

export interface Session {
  id: string;
  title: string;
  platform: string;
  userId?: string;
  model: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  tokenCount: number;
}

// --- Gateway Adapter ---

export interface GatewayAdapter {
  readonly platform: string;

  start(): Promise<void>;
  stop(): Promise<void>;
  onMessage(handler: MessageHandler): void;
  sendResponse(chatId: string, content: string): Promise<void>;
}

export type MessageHandler = (
  message: IncomingMessage
) => Promise<string>;

export interface IncomingMessage {
  id: string;
  chatId: string;
  userId: string;
  username?: string;
  text: string;
  platform: string;
  timestamp: Date;
  replyTo?: string;
  attachments?: Attachment[];
}

export interface Attachment {
  type: 'image' | 'file' | 'audio' | 'video';
  url?: string;
  data?: Buffer;
  mimeType?: string;
  filename?: string;
}

// --- Config ---

export interface ChimeraConfig {
  llm: {
    provider: 'workers-ai' | 'openrouter' | 'custom';
    model: string;
    apiKey?: string;
    baseUrl?: string;
    // Workers AI specific
    cfAccountId?: string;
    cfApiToken?: string;
  };
  agent: {
    maxIterations: number;
    systemPrompt: string;
    dataDir: string;
    logLevel: 'debug' | 'info' | 'warn' | 'error';
  };
  gateway: {
    telegram?: {
      token: string;
      allowedUsers?: string[];
    };
  };
}

// --- Events ---

export type AgentEvent =
  | { type: 'thinking'; content: string }
  | { type: 'tool_call'; toolName: string; args: Record<string, unknown> }
  | { type: 'tool_result'; toolName: string; result: string }
  | { type: 'response'; content: string }
  | { type: 'error'; error: Error }
  | { type: 'iteration'; current: number; max: number };

export type AgentEventHandler = (event: AgentEvent) => void;
