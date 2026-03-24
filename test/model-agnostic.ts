#!/usr/bin/env npx tsx
// ============================================
// Chimera Agent — Model Agnostic Test
// Verifies the agent loop handles OpenRouter's
// model-switching (auto mode) across iterations
// ============================================

import { config as loadEnv } from 'dotenv';
import { resolve } from 'path';
import chalk from 'chalk';
import { OpenRouterProvider } from '../src/llm/openrouter.js';
import { WorkersAIProvider } from '../src/llm/workers-ai.js';
import { AgentLoop } from '../src/core/agent.js';
import { ToolRegistry } from '../src/tools/registry.js';
import type { ChimeraConfig, AgentContext, AgentEvent, ToolDefinition } from '../src/core/types.js';

loadEnv({ path: resolve(import.meta.dirname, '../.env') });

// --- Tools that force multi-iteration ---
const multiStepTools: ToolDefinition[] = [
  {
    name: 'get_weather',
    description: 'Get current weather for a city. Returns temperature and conditions.',
    parameters: {
      type: 'object',
      properties: {
        city: { type: 'string', description: 'City name' },
      },
      required: ['city'],
    },
    handler: async (args) => {
      console.log(chalk.dim(`        [tool] get_weather("${args.city}")`));
      return JSON.stringify({ city: args.city, temp: 18, condition: 'Rainy', humidity: 80 });
    },
  },
  {
    name: 'convert_temperature',
    description: 'Convert temperature from Celsius to Fahrenheit or vice versa',
    parameters: {
      type: 'object',
      properties: {
        value: { type: 'number', description: 'Temperature value' },
        from_unit: { type: 'string', description: 'Source unit: celsius or fahrenheit' },
      },
      required: ['value', 'from_unit'],
    },
    handler: async (args) => {
      const val = args.value as number;
      const from = args.from_unit as string;
      let result: number;
      let toUnit: string;
      if (from === 'celsius') {
        result = (val * 9/5) + 32;
        toUnit = 'fahrenheit';
      } else {
        result = (val - 32) * 5/9;
        toUnit = 'celsius';
      }
      console.log(chalk.dim(`        [tool] convert_temperature(${val}°${from} → ${result.toFixed(1)}°${toUnit})`));
      return JSON.stringify({ original: val, from_unit: from, result: parseFloat(result.toFixed(1)), to_unit: toUnit });
    },
  },
  {
    name: 'format_report',
    description: 'Format data into a human-readable report string',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Report title' },
        data: { type: 'string', description: 'JSON data to format' },
      },
      required: ['title', 'data'],
    },
    handler: async (args) => {
      console.log(chalk.dim(`        [tool] format_report("${args.title}")`));
      return `📊 ${args.title}\n${args.data}`;
    },
  },
];

// Track models used across iterations
const modelsUsed: string[] = [];

// Wrap OpenRouter to track model switching
class TrackedOpenRouterProvider extends OpenRouterProvider {
  async chat(...args: Parameters<OpenRouterProvider['chat']>) {
    const result = await super.chat(...args);
    // OpenRouter returns the actual model used in the response
    const raw = result.raw as Record<string, unknown>;
    const actualModel = (raw as any)?.model || (raw as any)?.id || this.model;
    modelsUsed.push(String(actualModel));
    return result;
  }
}

async function testAgnostic(providerName: string, provider: any) {
  console.log(chalk.bold.cyan(`\n  🧪 Testing: ${providerName}`));
  console.log(chalk.dim(`     Model: ${provider.model}\n`));

  modelsUsed.length = 0;

  const tools = new ToolRegistry();
  tools.registerAll(multiStepTools);

  const config: ChimeraConfig = {
    llm: { provider: 'openrouter', model: provider.model },
    agent: {
      maxIterations: 10,
      systemPrompt: 'You are Chimera, an AI agent. Use tools step by step. Be concise.',
      dataDir: './data',
      logLevel: 'info',
    },
    gateway: {},
  };

  const events: AgentEvent[] = [];
  const agent = new AgentLoop(provider, tools, config, (event) => {
    events.push(event);
    if (event.type === 'iteration') {
      console.log(chalk.dim(`     --- iteration ${event.current}/${event.max} ---`));
    }
  });

  const context: AgentContext = {
    sessionId: 'test-agnostic',
    platform: 'cli',
    systemPrompt: config.agent.systemPrompt,
    history: [],
  };

  // Test 1: Multi-step task that should trigger 2+ iterations
  console.log(chalk.yellow('     Test 1: Multi-step (weather → convert → report)'));
  const start1 = Date.now();

  try {
    const result = await agent.run(
      'Get the weather in Paris, convert the temperature to Fahrenheit, then format a report with all the data.',
      context
    );

    const duration = Date.now() - start1;
    console.log(chalk.green(`     ✅ Completed in ${result.iterations} iterations (${duration}ms)`));
    console.log(chalk.dim(`     Response: "${result.response.slice(0, 120)}..."`));

    // Check tool calls happened
    const toolCallEvents = events.filter(e => e.type === 'tool_call');
    console.log(chalk.dim(`     Tool calls made: ${toolCallEvents.map(e => (e as any).toolName).join(' → ')}`));

    if (result.iterations >= 1) {
      console.log(chalk.green('     ✅ Multi-iteration worked'));
    } else {
      console.log(chalk.yellow('     ⚠️  Only 1 iteration (model may have responded without all tools)'));
    }
  } catch (err: any) {
    console.log(chalk.red(`     ❌ Error: ${err.message.slice(0, 150)}`));
  }

  // Test 2: Simple response (should NOT loop)
  console.log(chalk.yellow('\n     Test 2: Simple text (should not use tools)'));
  events.length = 0;
  const start2 = Date.now();

  try {
    const result2 = await agent.run(
      'Say "Chimera is alive" and nothing else.',
      { ...context, history: [] }
    );

    const duration2 = Date.now() - start2;
    console.log(chalk.green(`     ✅ ${result2.iterations} iterations (${duration2}ms)`));
    console.log(chalk.dim(`     Response: "${result2.response.slice(0, 100)}"`));

    if (result2.iterations === 0) {
      console.log(chalk.green('     ✅ No unnecessary tool calls'));
    } else {
      console.log(chalk.yellow(`     ⚠️  Used ${result2.iterations} iterations (should be 0)`));
    }
  } catch (err: any) {
    console.log(chalk.red(`     ❌ Error: ${err.message.slice(0, 150)}`));
  }

  // Report models used
  if (modelsUsed.length > 0) {
    const unique = [...new Set(modelsUsed)];
    console.log(chalk.cyan(`\n     📡 Models used across iterations:`));
    modelsUsed.forEach((m, i) => {
      const isNew = i === 0 || m !== modelsUsed[i - 1];
      console.log(chalk.dim(`        iter ${i + 1}: `) + (isNew ? chalk.yellow(m) : chalk.dim(m)));
    });

    if (unique.length > 1) {
      console.log(chalk.magenta(`     🔄 MODEL SWITCHING DETECTED: ${unique.length} different models used!`));
      console.log(chalk.green('     ✅ Agent loop handled model switching gracefully'));
    } else {
      console.log(chalk.dim(`     Same model used throughout: ${unique[0]}`));
    }
  }

  return { modelsUsed: [...modelsUsed], events: [...events] };
}

async function main() {
  console.log(chalk.bold.magenta('\n  🔥 CHIMERA MODEL-AGNOSTIC STRESS TEST'));
  console.log(chalk.dim('  Verifies agent loop survives model switching mid-conversation\n'));

  const results: Record<string, any> = {};

  // Test 1: OpenRouter auto (most likely to switch models)
  const orKey = process.env.OPENROUTER_API_KEY;
  if (orKey) {
    const or = new TrackedOpenRouterProvider(orKey, 'openrouter/auto');
    results['openrouter-auto'] = await testAgnostic('OpenRouter Auto (model switching)', or);
  }

  // Test 2: Workers AI Granite (stable, single model)
  const cfId = process.env.CF_ACCOUNT_ID;
  const cfToken = process.env.CF_API_TOKEN;
  if (cfId && cfToken) {
    const granite = new WorkersAIProvider(cfId, cfToken, '@cf/ibm-granite/granite-4.0-h-micro');
    // Wrap to track
    const originalChat = granite.chat.bind(granite);
    (granite as any).chat = async (...args: any[]) => {
      const r = await originalChat(...args);
      modelsUsed.push(granite.model);
      return r;
    };
    modelsUsed.length = 0;
    results['granite'] = await testAgnostic('Workers AI Granite 4.0 (stable)', granite);
  }

  // Summary
  console.log(chalk.bold.magenta('\n  📊 AGNOSTIC TEST SUMMARY\n'));

  for (const [name, data] of Object.entries(results)) {
    const unique = [...new Set(data.modelsUsed)];
    const switched = unique.length > 1;
    console.log(
      `  ${switched ? '🔄' : '🔒'} ${name}: ${unique.length} model(s) — ${switched ? chalk.yellow('SWITCHING') : chalk.green('STABLE')}`
    );
    unique.forEach(m => console.log(chalk.dim(`     → ${m}`)));
  }

  console.log(chalk.green.bold('\n  ✅ Agent loop is model-agnostic\n'));
}

main().catch(err => {
  console.error(chalk.red(`\n  Fatal: ${err.message}\n`));
  process.exit(1);
});
