import { estimateTokenCost } from './env.mjs';

export function parseDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string') return null;
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) return null;
  return { mimeType: match[1], base64: match[2] };
}

export function extractJsonObject(text) {
  const cleaned = String(text || '')
    .trim()
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const first = cleaned.indexOf('{');
    const last = cleaned.lastIndexOf('}');
    if (first >= 0 && last > first) {
      return JSON.parse(cleaned.slice(first, last + 1));
    }
    throw new Error('AI response did not contain valid JSON.');
  }
}

function resolveApiKey(provider, overrideKey) {
  const clean = typeof overrideKey === 'string' ? overrideKey.trim() : '';
  if (clean) return clean;
  if (provider === 'gemini') return (process.env.GEMINI_API_KEY || '').trim();
  if (provider === 'anthropic') return (process.env.ANTHROPIC_API_KEY || '').trim();
  if (provider === 'openai') return (process.env.OPENAI_API_KEY || '').trim();
  if (provider === 'mistral') return (process.env.MISTRAL_API_KEY || '').trim();
  if (provider === 'aicredits') return (process.env.AICREDITS_API_KEY || '').trim();
  return '';
}

export async function callVisionJson({
  provider,
  model,
  apiKey: overrideKey,
  systemPrompt,
  userPrompt,
  images = [],
  temperature = 0,
  timeoutMs = 95_000,
}) {
  const apiKey = resolveApiKey(provider, overrideKey);
  if (!apiKey) {
    throw new Error(
      `Missing API key for "${provider}". Enter it in Live AI settings or set it in .env on the server.`
    );
  }

  const startedAt = Date.now();
  const parsedImages = images.map(parseDataUrl).filter(Boolean);

  if (provider === 'gemini') {
    const parts = [{ text: userPrompt }];
    for (const img of parsedImages) {
      parts.push({ inline_data: { mime_type: img.mimeType, data: img.base64 } });
    }
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts }],
        generationConfig: {
          temperature,
          responseMimeType: 'application/json',
        },
      }),
    });

    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(`Gemini (${res.status}): ${body?.error?.message || 'Request failed'}`);
    }
    const text = (body?.candidates?.[0]?.content?.parts || [])
      .map((p) => p.text || '')
      .join('');
    const usage = body?.usageMetadata || {};
    return {
      json: extractJsonObject(text),
      rawText: text,
      latencyMs: Date.now() - startedAt,
      cost: estimateTokenCost(
        model,
        Number(usage.promptTokenCount || 0),
        Number(usage.candidatesTokenCount || 0)
      ),
    };
  }

  if (provider === 'anthropic') {
    const content = [{ type: 'text', text: userPrompt }];
    for (const img of parsedImages) {
      if (img.mimeType === 'application/pdf') {
        content.push({
          type: 'document',
          source: { type: 'base64', media_type: 'application/pdf', data: img.base64 },
        });
      } else {
        content.push({
          type: 'image',
          source: { type: 'base64', media_type: img.mimeType, data: img.base64 },
        });
      }
    }

    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        model,
        max_tokens: 4096,
        temperature,
        system: `${systemPrompt}\n\nReturn ONLY a single valid JSON object with no markdown fences.`,
        messages: [{ role: 'user', content }],
      }),
    });

    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(`Anthropic (${res.status}): ${body?.error?.message || 'Request failed'}`);
    }
    const text = (body?.content || []).map((b) => b.text || '').join('');
    const usage = body?.usage || {};
    return {
      json: extractJsonObject(text),
      rawText: text,
      latencyMs: Date.now() - startedAt,
      cost: estimateTokenCost(
        model,
        Number(usage.input_tokens || 0),
        Number(usage.output_tokens || 0)
      ),
    };
  }

  if (provider === 'openai' || provider === 'aicredits') {
    const endpoint =
      provider === 'aicredits'
        ? 'https://api.aicredits.in/v1/chat/completions'
        : 'https://api.openai.com/v1/chat/completions';

    const userContent = [{ type: 'text', text: userPrompt }];
    for (const url of images) {
      if (typeof url === 'string' && url.trim()) {
        userContent.push({ type: 'image_url', image_url: { url } });
      }
    }

    const makeOpenAiCompatibleRequest = async (withJsonFormat) => {
      const payload = {
        model,
        temperature,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContent },
        ],
      };
      if (withJsonFormat) payload.response_format = { type: 'json_object' };
      return fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify(payload),
      });
    };

    let res = await makeOpenAiCompatibleRequest(true);
    let body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const errText = JSON.stringify(body).toLowerCase();
      if (res.status === 400 && (errText.includes('response_format') || errText.includes('json_object'))) {
        res = await makeOpenAiCompatibleRequest(false);
        body = await res.json().catch(() => ({}));
      }
    }

    if (!res.ok) {
      const msg =
        typeof body?.error === 'string'
          ? body.error
          : body?.error?.message || body?.message || 'Request failed';
      throw new Error(`${provider} (${res.status}): ${msg}`);
    }
    const rawContent = body?.choices?.[0]?.message?.content;
    const text =
      typeof rawContent === 'string'
        ? rawContent
        : Array.isArray(rawContent)
          ? rawContent.map((p) => p.text || '').join('')
          : '';
    const usage = body?.usage || {};
    return {
      json: extractJsonObject(text),
      rawText: text,
      latencyMs: Date.now() - startedAt,
      cost: estimateTokenCost(
        model,
        Number(usage.prompt_tokens || 0),
        Number(usage.completion_tokens || 0)
      ),
    };
  }

  throw new Error(`Unsupported provider "${provider}".`);
}

export async function callMistralOcr({ apiKey: overrideKey, dataUrl, model = 'mistral-ocr-latest' }) {
  const apiKey = resolveApiKey('mistral', overrideKey);
  if (!apiKey) {
    throw new Error('Missing MISTRAL_API_KEY.');
  }
  const parsed = parseDataUrl(dataUrl);
  const startedAt = Date.now();
  const document =
    parsed?.mimeType === 'application/pdf'
      ? { type: 'document_url', document_url: dataUrl }
      : { type: 'image_url', image_url: dataUrl };

  const res = await fetch('https://api.mistral.ai/v1/ocr', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    signal: AbortSignal.timeout(90_000),
    body: JSON.stringify({
      model,
      document,
      include_image_base64: true,
    }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`Mistral OCR (${res.status}): ${body?.message || 'Request failed'}`);
  }
  const pages = Array.isArray(body?.pages) ? body.pages : [];
  const pageCount = Math.max(1, pages.length);
  const usd = Number((pageCount * 0.004).toFixed(5));
  return {
    pages,
    markdown: pages.map((p, idx) => `### Page ${idx + 1}\n${p.markdown || ''}`).join('\n\n'),
    latencyMs: Date.now() - startedAt,
    cost: {
      inputTokens: 0,
      outputTokens: 0,
      usd,
      inr: Number((usd * 92.5).toFixed(2)),
    },
  };
}

export async function listProviderModels({ provider, apiKey: overrideKey }) {
  const apiKey = resolveApiKey(provider, overrideKey);
  if (!apiKey) throw new Error(`Enter your "${provider}" API key first.`);

  if (provider === 'aicredits' || provider === 'openai') {
    const url =
      provider === 'aicredits'
        ? 'https://api.aicredits.in/v1/models'
        : 'https://api.openai.com/v1/models';
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(15_000),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(body?.error?.message || body?.message || `HTTP ${res.status}`);
    }
    return (Array.isArray(body?.data) ? body.data : [])
      .map((m) => m?.id)
      .filter((id) => typeof id === 'string')
      .sort();
  }

  if (provider === 'gemini') {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`,
      { signal: AbortSignal.timeout(15_000) }
    );
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body?.error?.message || `HTTP ${res.status}`);
    return (Array.isArray(body?.models) ? body.models : [])
      .map((m) => String(m?.name || '').replace(/^models\//, ''))
      .filter(Boolean)
      .sort();
  }

  if (provider === 'anthropic') {
    const res = await fetch('https://api.anthropic.com/v1/models', {
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      signal: AbortSignal.timeout(15_000),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body?.error?.message || `HTTP ${res.status}`);
    return (Array.isArray(body?.data) ? body.data : []).map((m) => m?.id).filter(Boolean).sort();
  }

  return [];
}
