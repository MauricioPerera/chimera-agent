# Chimera Agent

Self-improving AI agent with persistent memory and autonomous tool execution.

Inspired by [Hermes Agent](https://github.com/NousResearch/hermes-agent) from Nous Research. Powered by [Agent-Shell](https://github.com/MauricioPerera/Agent-Shell) for structured command execution and [RepoMemory v2](https://github.com/MauricioPerera/repomemory-v2) for cross-session memory persistence.

## Features

- **Multi-provider LLM support** -- Cloudflare Workers AI (Granite 4.0, Llama) and OpenRouter (200+ models, free tier)
- **Model-agnostic agent loop** -- handles different response formats, tool call styles, and mid-conversation model switching
- **Persistent memory** -- recalls facts, decisions, and skills across sessions via RepoMemory v2
- **Self-improving** -- Learning Loop auto-extracts reusable knowledge after each task
- **Structured shell execution** -- 9 registered commands via Agent-Shell Core (fs, shell, http, env)
- **Telegram gateway** -- multi-platform access through Telegraf
- **Anti-loop protection** -- detects repeated tool calls and forces text responses
- **Context budget management** -- auto-trims history and injects relevant memories

## Architecture

```
User --> [CLI / Telegram] --> Agent Loop --> LLM (Granite / OpenRouter)
                                 |               ^
                            Tool Registry <-> Tools
                                 |
                   +-------------+-------------+
                   Shell Bridge          Memory Bridge
                  (Agent-Shell)        (RepoMemory v2)
                       |                     |
                  9 commands          recall / remember / learn
                                             |
                                     Context Builder
                                  (auto-inject memories)
                                             |
                                      Learning Loop
                                  (auto-extract post-task)
```

## Quick Start

```bash
# Clone
git clone https://github.com/MauricioPerera/chimera-agent.git
cd chimera-agent

# Install
npm install

# Configure
cp .env.example .env
# Edit .env with your credentials (see Configuration below)

# Run
npx tsx src/index.ts
```

## Configuration

Copy `.env.example` to `.env` and set your provider:

### Option A: Cloudflare Workers AI (recommended, cheapest)

```env
CHIMERA_LLM_PROVIDER=workers-ai
CF_ACCOUNT_ID=your_account_id
CF_API_TOKEN=your_api_token
CF_MODEL=@cf/ibm-granite/granite-4.0-h-micro
```

Granite 4.0 H Micro: $0.017/M input, $0.11/M output, 131k context, native function calling.

### Option B: OpenRouter (free tier available)

```env
CHIMERA_LLM_PROVIDER=openrouter
OPENROUTER_API_KEY=your_key
OPENROUTER_MODEL=openrouter/auto
```

`openrouter/auto` selects the best available free model automatically.

### Telegram (optional)

```env
TELEGRAM_BOT_TOKEN=your_bot_token
TELEGRAM_ALLOWED_USERS=your_username
```

## Usage

### Interactive CLI

```bash
npx tsx src/index.ts
```

### Telegram Gateway

```bash
npx tsx src/index.ts gateway
```

### CLI Commands

```
/tools    -- List available tools
/model    -- Show current LLM provider and model
/sessions -- Show recent sessions
/help     -- Show help
```

### List tools

```bash
npx tsx src/index.ts tools
```

## Tools

### Shell (4 fallback tools, always available)

| Tool | Description |
|------|-------------|
| `shell_exec` | Execute any shell command |
| `read_file` | Read file contents |
| `write_file` | Write content to a file |
| `list_dir` | List directory contents |

### Shell via Agent-Shell Core (9 commands, when linked)

| Command | Description |
|---------|-------------|
| `fs:list` | List directory contents |
| `fs:read` | Read file contents |
| `fs:write` | Write to a file |
| `fs:mkdir` | Create directory |
| `fs:delete` | Delete a file |
| `fs:stat` | File info (size, dates) |
| `shell:run` | Execute shell command |
| `http:get` | HTTP GET request |
| `env:list` | List env variable names |

### Memory (4 tools, requires RepoMemory v2)

| Tool | Description |
|------|-------------|
| `recall` | Search memories, skills, and knowledge |
| `remember` | Save facts, decisions, preferences |
| `learn_skill` | Save reusable procedures |
| `memory_stats` | Show memory statistics |

## How It Works

### Agent Loop

1. User sends a message
2. Context Builder injects relevant memories from RepoMemory into the system prompt
3. LLM generates a response (text or tool calls)
4. If tool calls: execute tools, add results, go to step 3
5. If text: return response
6. Learning Loop evaluates the conversation for extractable knowledge

### Memory System

Chimera uses RepoMemory v2 for persistent, cross-session memory:

- **Memories**: facts, decisions, user preferences, corrections
- **Skills**: reusable procedures, configurations, troubleshooting steps
- **Sessions**: full conversation history with mining capability
- **Knowledge**: imported documents and RAG data

Memory is automatically recalled on each message and injected into the LLM context. The Learning Loop extracts new memories and skills after tool-heavy conversations.

### Self-Improvement

After each task that uses tools, the Learning Loop:

1. Saves the session to RepoMemory
2. Attempts RepoMemory's built-in AI mining (if configured)
3. Falls back to lightweight LLM-based extraction
4. Stores extracted memories and skills for future recall

## Optional Dependencies

Chimera works standalone but gains capabilities when linked with:

| Dependency | Benefit |
|------------|---------|
| [Agent-Shell](https://github.com/MauricioPerera/Agent-Shell) | Structured command registry with context, history, pipelines |
| [RepoMemory v2](https://github.com/MauricioPerera/repomemory-v2) | Persistent cross-session memory, skills, mining |
| [Telegraf](https://npmjs.com/package/telegraf) | Telegram bot gateway (auto-installed) |

To link Agent-Shell or RepoMemory, clone them as siblings:

```
repos/
  chimera-agent/
  agent-shell/       # auto-detected
  repomemory-v2/     # auto-detected
```

## Tests

```bash
# Multi-provider test (Granite + OpenRouter)
npx tsx test/multi-provider.ts

# Model-agnostic test (handles model switching)
npx tsx test/model-agnostic.ts

# E2E: Agent with shell tools
npx tsx test/e2e-agent-shell.ts

# E2E: Agent with persistent memory
npx tsx test/e2e-agent-memory.ts

# E2E: Learning Loop auto-extraction
npx tsx test/e2e-learning-loop.ts

# Full stack integration
npx tsx test/full-stack.ts

# Telegram adapter smoke test
npx tsx test/telegram-smoke.ts

# Agent-Shell bridge (requires agent-shell sibling)
npx tsx test/shell-bridge-live.ts

# RepoMemory bridge
npx tsx test/memory-bridge-live.ts
```

## Project Structure

```
src/
  core/
    agent.ts          -- Agent loop with anti-loop protection
    config.ts         -- Configuration loader
    types.ts          -- TypeScript interfaces
  llm/
    provider.ts       -- Provider factory
    workers-ai.ts     -- Cloudflare Workers AI provider
    openrouter.ts     -- OpenRouter provider (200+ models)
    message-format.ts -- Response normalization (OpenAI, Workers AI, <tool_call> tags)
  tools/
    registry.ts       -- Tool registry with parallel execution
    shell-bridge.ts   -- Agent-Shell integration + fallback shell tools
    memory-bridge.ts  -- RepoMemory v2 integration + fallback
    builtin/          -- Built-in tools (web search, etc.)
  memory/
    session-store.ts  -- SQLite session persistence
    context-builder.ts -- Memory-augmented context assembly
    learning-loop.ts  -- Auto-extraction of skills and memories
  gateway/
    adapter.ts        -- Base gateway adapter
    cli-adapter.ts    -- Interactive CLI with readline
    telegram-adapter.ts -- Telegram bot via Telegraf
  skills/             -- Skill templates (future)
  cron/               -- Scheduled tasks (future)
```

## Cost Comparison

Running Chimera with different providers:

| Provider | Input | Output | Monthly (light use) |
|----------|-------|--------|-------------------|
| Granite 4.0 H Micro | $0.017/M | $0.11/M | ~$0.50 |
| OpenRouter Auto | Free | Free | $0.00 |
| Hermes 4 405B | $0.09/M | $0.37/M | ~$2.00 |
| Claude Sonnet | $3.00/M | $15.00/M | ~$50.00 |
| GPT-4o | $2.50/M | $10.00/M | ~$40.00 |

## License

MIT

## Credits

- [Hermes Agent](https://github.com/NousResearch/hermes-agent) by Nous Research -- architectural inspiration
- [Agent-Shell](https://github.com/MauricioPerera/Agent-Shell) -- structured command execution framework
- [RepoMemory v2](https://github.com/MauricioPerera/repomemory-v2) -- persistent memory with git-like storage
- [Granite 4.0](https://developers.cloudflare.com/workers-ai/models/granite-4.0-h-micro/) by IBM -- optimized for agentic tasks
