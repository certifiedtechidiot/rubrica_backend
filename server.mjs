import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDotEnv } from './lib/env.mjs';
import { callVisionJson, listProviderModels } from './lib/ai-providers.mjs';
import {
  OCR_SEGMENTER_SYSTEM_PROMPT,
  QUESTION_GRADER_SYSTEM_PROMPT,
  SAMPLE_EXAM,
  aggregateEvaluation,
  expandBoundingBox,
} from './lib/pipeline.mjs';
import { getRun, listRuns, saveRun } from './lib/storage.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadDotEnv(__dirname);

const PORT = Number(process.env.PORT || 8787);
const PUBLIC_DIR = path.join(__dirname, 'public');
const N8N_PATH = path.join(__dirname, 'n8n', 'rubrica-ocr-grade-workflow.json');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function sendJson(res, status, data, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(JSON.stringify(data));
}

function readJsonBody(req, maxBytes = 25 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Request payload exceeds 25 MB limit.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('Invalid JSON body.'));
      }
    });
    req.on('error', reject);
  });
}

function cropWithPythonHelper(payload) {
  return new Promise((resolve, reject) => {
    const scriptPath = path.join(__dirname, 'scripts', 'image_tools.py');
    const proc = spawn('python', [scriptPath, 'crop'], { stdio: ['pipe', 'pipe', 'pipe'] });
    const stdout = [];
    const stderr = [];
    proc.stdout.on('data', (d) => stdout.push(d));
    proc.stderr.on('data', (d) => stderr.push(d));
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code !== 0) {
        return reject(new Error(Buffer.concat(stderr).toString('utf8') || `Crop exited ${code}`));
      }
      try {
        resolve(JSON.parse(Buffer.concat(stdout).toString('utf8')));
      } catch (err) {
        reject(err);
      }
    });
    proc.stdin.end(JSON.stringify(payload || {}));
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runOcrStage(payload) {
  const mode = payload.mode === 'live' ? 'live' : 'sandbox';
  if (mode === 'sandbox') {
    await sleep(450);
    return {
      ocrResult: structuredClone(SAMPLE_EXAM.simulatedOcr),
      ocrMeta: SAMPLE_EXAM.simulatedMeta.ocr,
    };
  }

  const answerImages = Array.isArray(payload.answerImages) ? payload.answerImages.filter(Boolean) : [];
  if (answerImages.length === 0) {
    throw new Error('Please upload an answer sheet image or PDF (or click Load Sample Exam).');
  }

  const ocrProvider = payload.ocrProvider || process.env.OCR_PROVIDER || 'gemini';
  const ocrModel = payload.ocrModel || process.env.OCR_MODEL || 'gemini-4-carbon';
  const apiKey = payload.ocrApiKey || payload.apiKey || '';

  const userPrompt = [
    payload.questionPaperText
      ? `QUESTION PAPER CONTEXT (use to identify Q numbers and max marks only):\n${payload.questionPaperText}`
      : 'No question paper text provided; infer question numbers written by the student.',
    'Transcribe ALL uploaded answer sheet pages verbatim into Markdown + $LaTeX$ grouped by question segment, keeping crossedOutNotes separate and detecting diagramBoxes ONLY for drawings/diagrams/graphs.',
  ].join('\n\n');

  const response = await callVisionJson({
    provider: ocrProvider,
    model: ocrModel,
    apiKey,
    systemPrompt: OCR_SEGMENTER_SYSTEM_PROMPT,
    userPrompt,
    images: answerImages,
    temperature: 0,
  });

  const raw = response.json || {};
  const segments = (Array.isArray(raw.segments) ? raw.segments : []).map((seg, idx) => ({
    questionNumber: String(seg.questionNumber || `Q${idx + 1}`),
    questionSummary: String(seg.questionSummary || ''),
    pages: Array.isArray(seg.pages) && seg.pages.length ? seg.pages.map(Number) : [1],
    maxMarksHint: Math.max(0, Number(seg.maxMarksHint) || 0),
    transcriptLatex: String(seg.transcriptLatex || ''),
    crossedOutNotes: String(seg.crossedOutNotes || ''),
    diagramBoxes: (Array.isArray(seg.diagramBoxes) ? seg.diagramBoxes : []).map((box) => ({
      page: Number(box.page || 1),
      label: String(box.label || 'Student diagram'),
      box_2d: expandBoundingBox(box.box_2d, 0.1),
    })),
  }));

  return {
    ocrResult: {
      studentNameGuess: String(raw.studentNameGuess || payload.studentName || 'Student'),
      pageCount: Number(raw.pageCount || answerImages.length),
      fullTranscriptMarkdown: String(
        raw.fullTranscriptMarkdown ||
          segments.map((s) => `### ${s.questionNumber}\n${s.transcriptLatex}`).join('\n\n')
      ),
      segments,
    },
    ocrMeta: {
      latencyMs: response.latencyMs,
      cost: response.cost,
    },
  };
}

async function runGradeSegmentsStage(payload) {
  const mode = payload.mode === 'live' ? 'live' : 'sandbox';
  const ocrResult = payload.ocrResult || {};
  const segments = Array.isArray(ocrResult.segments) ? ocrResult.segments : [];
  const runId = crypto.randomUUID();

  if (mode === 'sandbox') {
    await sleep(600);
    const aggregated = aggregateEvaluation({
      runId,
      mode,
      studentName: payload.studentName || SAMPLE_EXAM.studentName,
      subject: payload.subject || SAMPLE_EXAM.subject,
      examTitle: payload.examTitle || SAMPLE_EXAM.examTitle,
      questionPaperText: payload.questionPaperText || SAMPLE_EXAM.questionPaperText,
      answerKeyText: payload.answerKeyText || SAMPLE_EXAM.answerKeyText,
      ocrResult,
      questionResults: SAMPLE_EXAM.simulatedQuestionGrades,
      ocrMeta: payload.ocrMeta || SAMPLE_EXAM.simulatedMeta.ocr,
      graderMetas: SAMPLE_EXAM.simulatedMeta.graders,
    });
    return saveRun(aggregated);
  }

  if (segments.length === 0) {
    throw new Error('Chef #1 did not detect any question segments to grade.');
  }

  const graderProvider = payload.graderProvider || process.env.GRADER_PROVIDER || 'anthropic';
  const graderModel = payload.graderModel || process.env.GRADER_MODEL || 'claude-opus-5-6';
  const apiKey =
    payload.graderApiKey ||
    (payload.sameKeyForBoth || payload.graderProvider === payload.ocrProvider
      ? payload.ocrApiKey
      : '') ||
    payload.apiKey ||
    '';
  const answerImages = Array.isArray(payload.answerImages) ? payload.answerImages.filter(Boolean) : [];

  // Parallel per-question Chef #2 execution
  const perQuestionResults = await Promise.all(
    segments.map(async (seg) => {
      const croppedUrls = (Array.isArray(seg.croppedDiagrams) ? seg.croppedDiagrams : [])
        .map((d) => d?.croppedDataUrl)
        .filter((u) => typeof u === 'string' && u.startsWith('data:'));

      const pageIndices = Array.isArray(seg.pages) ? seg.pages : [1];
      const pageRefs = pageIndices
        .map((p) => answerImages[Math.max(0, Number(p) - 1)])
        .filter(Boolean);

      const attachedImages = [...croppedUrls, ...pageRefs].slice(0, 4);

      const userPrompt = [
        `Target Question: ${seg.questionNumber} (${seg.questionSummary || 'Exam question'})`,
        `Hinted Max Marks: ${seg.maxMarksHint || 'infer from Question Paper / Answer Key'}`,
        '',
        'QUESTION PAPER:',
        payload.questionPaperText || '(Not provided)',
        '',
        'ANSWER KEY & MARKING RUBRIC:',
        payload.answerKeyText || '(Grade strictly against standard STEM principles)',
        '',
        'CHEF #1 VERBATIM STUDENT TRANSCRIPT (Markdown + $LaTeX$):',
        seg.transcriptLatex || '(Empty)',
        seg.crossedOutNotes
          ? `\nIGNORED CROSSED-OUT ROUGH WORK:\n${seg.crossedOutNotes}`
          : '',
      ].join('\n');

      const res = await callVisionJson({
        provider: graderProvider,
        model: graderModel,
        apiKey,
        systemPrompt: QUESTION_GRADER_SYSTEM_PROMPT,
        userPrompt,
        images: attachedImages,
        temperature: 0,
      });

      return {
        grade: res.json || {},
        meta: {
          questionNumber: seg.questionNumber,
          latencyMs: res.latencyMs,
          cost: res.cost,
        },
      };
    })
  );

  const aggregated = aggregateEvaluation({
    runId,
    mode,
    studentName: payload.studentName || ocrResult.studentNameGuess || 'Student',
    subject: payload.subject || 'General',
    examTitle: payload.examTitle || 'Exam Evaluation',
    questionPaperText: payload.questionPaperText || '',
    answerKeyText: payload.answerKeyText || '',
    ocrResult,
    questionResults: perQuestionResults.map((r) => r.grade),
    ocrMeta: payload.ocrMeta || { latencyMs: 0, cost: { inputTokens: 0, outputTokens: 0, usd: 0 } },
    graderMetas: perQuestionResults.map((r) => r.meta),
  });

  if (payload.supabaseUserId) aggregated.supabaseUserId = payload.supabaseUserId;
  if (payload.supabaseStudentId) aggregated.supabaseStudentId = payload.supabaseStudentId;

  return saveRun(aggregated);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://localhost:${PORT}`);
  const pathname = url.pathname;

  try {
    if (req.method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, service: 'rubrica_backend', port: PORT });
    }

    if (req.method === 'GET' && pathname === '/api/samples') {
      return sendJson(res, 200, {
        sampleExam: SAMPLE_EXAM,
        envConfigured: {
          gemini: Boolean(process.env.GEMINI_API_KEY),
          anthropic: Boolean(process.env.ANTHROPIC_API_KEY),
          openai: Boolean(process.env.OPENAI_API_KEY),
          aicredits: Boolean(process.env.AICREDITS_API_KEY),
          supabase: Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY),
        },
      });
    }

    if (req.method === 'GET' && pathname === '/api/sample-sheet') {
      const pngPath = path.join(PUBLIC_DIR, 'sample-sheet.png');
      const b64 = fs.readFileSync(pngPath).toString('base64');
      return sendJson(res, 200, {
        mimeType: 'image/png',
        base64: b64,
        dataUrl: `data:image/png;base64,${b64}`,
        sampleExam: SAMPLE_EXAM,
      });
    }

    if (req.method === 'POST' && pathname === '/api/tools/crop-diagrams') {
      const payload = await readJsonBody(req);
      const out = await cropWithPythonHelper(payload);
      return sendJson(res, 200, out);
    }

    if (req.method === 'GET' && pathname === '/api/n8n-workflow') {
      const content = fs.readFileSync(N8N_PATH, 'utf8');
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': 'attachment; filename="rubrica-ocr-grade-workflow.json"',
      });
      return res.end(content);
    }

    if (req.method === 'GET' && pathname === '/api/runs') {
      return sendJson(res, 200, { runs: listRuns() });
    }

    if (req.method === 'GET' && pathname.startsWith('/api/runs/')) {
      const id = decodeURIComponent(pathname.slice('/api/runs/'.length));
      const run = getRun(id);
      return run ? sendJson(res, 200, { run }) : sendJson(res, 404, { error: 'Run not found' });
    }

    if (req.method === 'POST' && pathname === '/api/provider/models') {
      const payload = await readJsonBody(req);
      const models = await listProviderModels({
        provider: payload.provider || 'aicredits',
        apiKey: payload.apiKey || '',
      });
      return sendJson(res, 200, { models });
    }

    if (req.method === 'POST' && pathname === '/api/pipeline/ocr') {
      const payload = await readJsonBody(req);
      const out = await runOcrStage(payload);
      return sendJson(res, 200, out);
    }

    if (req.method === 'POST' && pathname === '/api/pipeline/grade-segments') {
      const payload = await readJsonBody(req);
      const out = await runGradeSegmentsStage(payload);
      return sendJson(res, 200, out);
    }

    if (req.method === 'POST' && pathname === '/api/pipeline/run') {
      const payload = await readJsonBody(req);
      const ocrStage = await runOcrStage(payload);
      const finalOut = await runGradeSegmentsStage({
        ...payload,
        ocrResult: ocrStage.ocrResult,
        ocrMeta: ocrStage.ocrMeta,
      });
      return sendJson(res, 200, finalOut);
    }

    // Serve static visual UI assets
    const safeRel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const filePath = path.resolve(PUBLIC_DIR, safeRel);
    if (!filePath.startsWith(PUBLIC_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      const fallbackHtml = path.join(PUBLIC_DIR, 'index.html');
      if (fs.existsSync(fallbackHtml) && !pathname.startsWith('/api/')) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(fs.readFileSync(fallbackHtml));
      }
      return sendJson(res, 404, { error: 'Not found' });
    }

    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    return res.end(fs.readFileSync(filePath));
  } catch (err) {
    console.error('[rubrica_backend error]', err);
    return sendJson(res, 500, {
      error: err instanceof Error ? err.message : 'Unexpected server error',
    });
  }
});

server.listen(PORT, () => {
  console.log(`Rubrica Visual Backend running at http://localhost:${PORT}`);
});
