import fs from 'node:fs';
import path from 'node:path';

export const USD_TO_INR = 92.5;

export function loadDotEnv(cwd = process.cwd()) {
  const envPath = path.join(cwd, '.env');
  if (!fs.existsSync(envPath)) return;
  const raw = fs.readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env) || !process.env[key]) {
      process.env[key] = val;
    }
  }
}

export const MODEL_PRICING_PER_M = {
  'gemini-4-carbon': { input: 4.0, output: 20.0 },
  'gemini-4-neon': { input: 3.0, output: 15.0 },
  'gemini-2.5-pro': { input: 1.25, output: 10.0 },
  'gemini-2.5-flash': { input: 0.3, output: 2.5 },
  'claude-opus-5-6': { input: 4.0, output: 20.0 },
  'claude-sonnet-5-6': { input: 2.0, output: 10.0 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
  'gpt-6.3-astra': { input: 8.0, output: 40.0 },
  'gpt-6.2-sol': { input: 2.0, output: 10.0 },
  'gpt-6-luna': { input: 0.1, output: 0.5 },
  'gpt-4o': { input: 2.5, output: 10.0 },
  'gpt-4o-mini': { input: 0.15, output: 0.6 },
};

export function estimateTokenCost(model, inputTokens = 0, outputTokens = 0) {
  const rate = MODEL_PRICING_PER_M[model] || { input: 3.0, output: 15.0 };
  const usd = (inputTokens / 1_000_000) * rate.input + (outputTokens / 1_000_000) * rate.output;
  return {
    inputTokens,
    outputTokens,
    usd: Number(usd.toFixed(6)),
    inr: Number((usd * USD_TO_INR).toFixed(2)),
  };
}
