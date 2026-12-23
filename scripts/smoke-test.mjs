import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = 8791;
const BASE = `http://127.0.0.1:${PORT}`;

async function waitForHealth() {
  for (let i = 0; i < 30; i += 1) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('Backend server did not start in time');
}

const proc = spawn(process.execPath, ['server.mjs'], {
  cwd: process.cwd(),
  env: { ...process.env, PORT: String(PORT) },
  stdio: 'inherit',
});

try {
  await waitForHealth();

  // 1. Validate both n8n workflow JSON files load cleanly
  const n8nRes = await fetch(`${BASE}/api/n8n-workflow`);
  assert.equal(n8nRes.status, 200);
  const n8nJson = await n8nRes.json();
  assert.ok(Array.isArray(n8nJson.nodes) && n8nJson.nodes.length >= 10);
  assert.ok(n8nJson.nodes.some((n) => n.type === 'n8n-nodes-base.manualTrigger'));
  assert.ok(n8nJson.nodes.some((n) => n.type === 'n8n-nodes-base.webhook'));
  assert.ok(n8nJson.nodes.some((n) => n.type === 'n8n-nodes-base.respondToWebhook'));
  const formWf = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'n8n', 'rubrica-form-upload-workflow.json'), 'utf8')
  );
  assert.ok(formWf.nodes.some((n) => n.type === 'n8n-nodes-base.formTrigger'));

  // 1b. Validate sample sheet & PIL diagram crop helper
  const sampleSheetRes = await fetch(`${BASE}/api/sample-sheet`);
  assert.equal(sampleSheetRes.status, 200);
  const sampleSheetBody = await sampleSheetRes.json();
  assert.ok(sampleSheetBody.dataUrl?.startsWith('data:image/png;base64,'));
  const cropRes = await fetch(`${BASE}/api/tools/crop-diagrams`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      imageDataUrl: sampleSheetBody.dataUrl,
      boxes: [{ questionNumber: 'Q3', label: '30 deg ramp', box_2d: [607, 76, 863, 569] }],
    }),
  });
  assert.equal(cropRes.status, 200);
  const cropBody = await cropRes.json();
  assert.equal(cropBody.crops.length, 1);
  assert.ok(cropBody.crops[0].croppedDataUrl?.startsWith('data:image/png;base64,'));

  // 2. Run full sandbox pipeline via single-shot REST webhook
  const runRes = await fetch(`${BASE}/api/pipeline/run`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'sandbox' }),
  });
  assert.equal(runRes.status, 200);
  const runBody = await runRes.json();
  assert.equal(runBody.run.frontendEvaluationJson.score, 7);
  assert.equal(runBody.run.frontendEvaluationJson.maxScore, 13);
  assert.equal(runBody.run.frontendEvaluationJson.percentage, 54);
  assert.equal(runBody.run.mistakesFile.totalMistakes, 2);

  // 3. Validate persistence in /api/runs/:id
  const getRes = await fetch(`${BASE}/api/runs/${encodeURIComponent(runBody.run.runId)}`);
  assert.equal(getRes.status, 200);

  console.log('ALL_API_SMOKE_TESTS_PASSED');
} finally {
  proc.kill();
  const runsFile = path.join(process.cwd(), 'data', 'runs.json');
  if (fs.existsSync(runsFile)) fs.unlinkSync(runsFile);
}
