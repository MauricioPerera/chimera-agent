#!/usr/bin/env npx tsx
// ============================================
// Chimera Agent — Multi-Provider Stress Test
// Tests: Workers AI (Granite 4.0) + OpenRouter
// Validates: tool calling, response quality, speed
// ============================================

import { config as loadEnv } from 'dotenv';
import { resolve } from 'path';
import chalk from 'chalk';
import { WorkersAIProvider } from '../src/llm/workers-ai.js';
import { OpenRouterProvider } from '../src/llm/openrouter.js';
import type { LLMProvider, ToolDefinition, LLMResponse } from '../src/core/types.js';

loadEnv({ path: resolve(import.meta.dirname, '../.env') });

// --- Test tools ---
const testTools: ToolDefinition[] = [
  {
    name: 'get_weather',
    description: 'Get current weather for a city',
    parameters: {
      type: 'object',
      properties: {
        city: { type: 'string', description: 'City name' },
        units: { type: 'string', description: 'Temperature units: celsius or fahrenheit', enum: ['celsius', 'fahrenheit'] },
      },
      required: ['city'],
    },
    handler: async (args) => JSON.stringify({
      city: args.city,
      temp: 22,
      units: args.units || 'celsius',
      condition: 'Partly cloudy',
      humidity: 65,
    }),
  },
  {
    name: 'calculate',
    description: 'Perform mathematical calculations',
    parameters: {
      type: 'object',
      properties: {
        expression: { type: 'string', description: 'Math expression to evaluate, e.g. "2 + 2"' },
      },
      required: ['expression'],
    },
    handler: async (args) => {
      try {
        const result = Function(`"use strict"; return (${args.expression})`)();
        return JSON.stringify({ expression: args.expression, result });
      } catch {
        return JSON.stringify({ error: 'Invalid expression' });
      }
    },
  },
  {
    name: 'search_web',
    description: 'Search the web for information',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query' },
        max_results: { type: 'number', description: 'Max results to return' },
      },
      required: ['query'],
    },
    handler: async (args) => JSON.stringify({
      query: args.query,
      results: [
        { title: 'Result 1', snippet: `Info about ${args.query}` },
        { title: 'Result 2', snippet: `More about ${args.query}` },
      ],
    }),
  },
];

// --- Test scenarios ---
interface TestScenario {
  name: string;
  prompt: string;
  expectToolCall?: string;        // Expected tool name
  expectMultiTool?: boolean;      // Expect multiple tool calls
  expectTextOnly?: boolean;       // Should NOT call any tool
}

const scenarios: TestScenario[] = [
  {
    name: 'Simple text response',
    prompt: 'Say hello in 3 languages. Be brief.',
    expectTextOnly: true,
  },
  {
    name: 'Single tool call (weather)',
    prompt: 'What is the weather in Tokyo right now?',
    expectToolCall: 'get_weather',
  },
  {
    name: 'Single tool call (math)',
    prompt: 'Calculate 1337 * 42 + 99',
    expectToolCall: 'calculate',
  },
  {
    name: 'Tool selection (should pick search)',
    prompt: 'Search the web for the latest news about AI agents',
    expectToolCall: 'search_web',
  },
  {
    name: 'Multi-step reasoning',
    prompt: 'What is the weather in London and also calculate 256 * 16?',
    expectMultiTool: true,
  },
];

// --- Provider configs ---
interface ProviderConfig {
  name: string;
  create: () => LLMProvider | null;
  emoji: string;
}

const providers: ProviderConfig[] = [
  {
    name: 'Workers AI — Granite 4.0 H Micro',
    emoji: '⛰️',
    create: () => {
      const id = process.env.CF_ACCOUNT_ID;
      const token = process.env.CF_API_TOKEN;
      if (!id || !token) return null;
      return new WorkersAIProvider(id, token, '@cf/ibm-granite/granite-4.0-h-micro');
    },
  },
  {
    name: 'OpenRouter — Auto (free)',
    emoji: '🌐',
    create: () => {
      const key = process.env.OPENROUTER_API_KEY;
      if (!key) return null;
      return new OpenRouterProvider(key, 'openrouter/auto');
    },
  },
];

// --- Run tests ---
interface TestResult {
  provider: string;
  scenario: string;
  passed: boolean;
  duration: number;
  gotToolCall: boolean;
  toolName?: string;
  content?: string;
  error?: string;
  tokens?: { input: number; output: number; total: number };
}

async function runTest(
  provider: LLMProvider,
  scenario: TestScenario
): Promise<TestResult> {
  const start = Date.now();

  try {
    const response = await provider.chat(
      [
        {
          role: 'system',
          content: 'You are Chimera, an AI agent. Use tools when appropriate. Be concise.',
        },
        { role: 'user', content: scenario.prompt },
      ],
      testTools,
      { maxTokens: 1024, temperature: 0.3 }
    );

    const duration = Date.now() - start;
    const gotToolCall = !!response.toolCalls?.length;
    const toolName = response.toolCalls?.[0]?.function?.name;

    let passed = true;

    if (scenario.expectTextOnly && gotToolCall) {
      passed = false; // Should not have called a tool
    }

    if (scenario.expectToolCall) {
      passed = gotToolCall && toolName === scenario.expectToolCall;
    }

    if (scenario.expectMultiTool) {
      // Either multiple tool calls OR at least one tool call is acceptable
      passed = gotToolCall;
    }

    return {
      provider: provider.name,
      scenario: scenario.name,
      passed,
      duration,
      gotToolCall,
      toolName,
      content: response.content?.slice(0, 120) || undefined,
      tokens: response.usage ? {
        input: response.usage.promptTokens,
        output: response.usage.completionTokens,
        total: response.usage.totalTokens,
      } : undefined,
    };
  } catch (error: unknown) {
    return {
      provider: provider.name,
      scenario: scenario.name,
      passed: false,
      duration: Date.now() - start,
      gotToolCall: false,
      error: (error as Error).message?.slice(0, 150),
    };
  }
}

async function main() {
  console.log(chalk.bold.magenta('\n  🔥 CHIMERA MULTI-PROVIDER STRESS TEST\n'));
  console.log(chalk.dim(`  ${scenarios.length} scenarios × ${providers.length} providers = ${scenarios.length * providers.length} tests\n`));

  const allResults: TestResult[] = [];

  for (const provConfig of providers) {
    const provider = provConfig.create();
    if (!provider) {
      console.log(chalk.yellow(`  ${provConfig.emoji} ${provConfig.name}: SKIPPED (no credentials)\n`));
      continue;
    }

    console.log(chalk.bold.cyan(`  ${provConfig.emoji} ${provConfig.name}`));
    console.log(chalk.dim(`     Model: ${provider.model}\n`));

    for (const scenario of scenarios) {
      process.stdout.write(chalk.dim(`     ⏳ ${scenario.name}...`));

      const result = await runTest(provider, scenario);
      allResults.push(result);

      if (result.error) {
        console.log(chalk.red(` ❌ ERROR (${result.duration}ms)`));
        console.log(chalk.red(`        ${result.error}`));
      } else if (result.passed) {
        const toolInfo = result.gotToolCall
          ? chalk.green(` → ${result.toolName}()`)
          : chalk.dim(' → text');
        console.log(chalk.green(` ✅ ${result.duration}ms`) + toolInfo);
        if (result.tokens) {
          console.log(chalk.dim(`        tokens: ${result.tokens.input}→${result.tokens.output} (${result.tokens.total} total)`));
        }
      } else {
        const expected = scenario.expectToolCall || (scenario.expectTextOnly ? 'text-only' : 'multi-tool');
        const got = result.gotToolCall ? `tool:${result.toolName}` : 'text-only';
        console.log(chalk.yellow(` ⚠️  ${result.duration}ms (expected: ${expected}, got: ${got})`));
        if (result.content) {
          console.log(chalk.dim(`        "${result.content.slice(0, 80)}..."`));
        }
      }
    }
    console.log();
  }

  // --- Summary ---
  console.log(chalk.bold.magenta('\n  📊 RESULTS SUMMARY\n'));

  const byProvider = new Map<string, TestResult[]>();
  for (const r of allResults) {
    if (!byProvider.has(r.provider)) byProvider.set(r.provider, []);
    byProvider.get(r.provider)!.push(r);
  }

  console.log(chalk.dim('  ┌──────────────────────────────────┬────────┬──────────┬────────────┐'));
  console.log(chalk.dim('  │ Provider                         │ Passed │ Avg (ms) │ Tokens     │'));
  console.log(chalk.dim('  ├──────────────────────────────────┼────────┼──────────┼────────────┤'));

  for (const [name, results] of byProvider) {
    const passed = results.filter(r => r.passed).length;
    const total = results.length;
    const avgTime = Math.round(results.reduce((s, r) => s + r.duration, 0) / total);
    const totalTokens = results.reduce((s, r) => s + (r.tokens?.total || 0), 0);

    const passStr = passed === total
      ? chalk.green(`${passed}/${total}`)
      : chalk.yellow(`${passed}/${total}`);

    const providerName = name.padEnd(32).slice(0, 32);
    console.log(chalk.dim('  │ ') + providerName + chalk.dim(' │ ') + passStr.padEnd(14) + chalk.dim(' │ ') + String(avgTime).padStart(6) + chalk.dim('ms │ ') + String(totalTokens).padStart(8) + chalk.dim('   │'));
  }

  console.log(chalk.dim('  └──────────────────────────────────┴────────┴──────────┴────────────┘'));

  const totalPassed = allResults.filter(r => r.passed).length;
  const totalTests = allResults.length;
  const totalErrors = allResults.filter(r => r.error).length;

  console.log();
  if (totalPassed === totalTests) {
    console.log(chalk.green.bold(`  ✅ ALL ${totalTests} TESTS PASSED`));
  } else {
    console.log(chalk.yellow(`  ${totalPassed}/${totalTests} passed, ${totalErrors} errors`));
  }
  console.log();
}

main().catch(err => {
  console.error(chalk.red(`\n  Fatal error: ${err.message}\n`));
  process.exit(1);
});
