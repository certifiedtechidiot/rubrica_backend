const state = {
  mode: 'sandbox',
  activeTab: 'journey',
  selectedStation: 1,
  answerDataUrls: [],
  running: false,
  ocrResult: null,
  ocrMeta: null,
  finalResult: null,
  cloudSync: null,
  savedRuns: [],
  sampleExam: null,
};

const els = {
  btnModeSandbox: document.getElementById('btn-mode-sandbox'),
  btnModeLive: document.getElementById('btn-mode-live'),
  liveSettings: document.getElementById('live-settings'),
  sameKeyToggle: document.getElementById('same-key-toggle'),
  btnFetchModels: document.getElementById('btn-fetch-models'),
  modelsStatus: document.getElementById('models-status'),
  modelSuggestions: document.getElementById('model-suggestions'),
  ocrProvider: document.getElementById('ocr-provider'),
  ocrModel: document.getElementById('ocr-model'),
  ocrKey: document.getElementById('ocr-key'),
  graderProvider: document.getElementById('grader-provider'),
  graderModel: document.getElementById('grader-model'),
  graderKey: document.getElementById('grader-key'),
  graderKeyRow: document.getElementById('grader-key-row'),
  btnLoadSample: document.getElementById('btn-load-sample'),
  fileAnswer: document.getElementById('file-answer'),
  fileLabel: document.getElementById('file-label'),
  answerPreview: document.getElementById('answer-preview'),
  studentName: document.getElementById('student-name'),
  subjectName: document.getElementById('subject-name'),
  qpText: document.getElementById('qp-text'),
  keyText: document.getElementById('key-text'),
  errorBox: document.getElementById('error-box'),
  btnRun: document.getElementById('btn-run-pipeline'),
  savedRuns: document.getElementById('saved-runs'),
  stageOutput: document.getElementById('stage-output'),
};

function escapeHtml(str) {
  return String(str || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function cleanTranscriptText(str) {
  return escapeHtml(String(str || '').replace(/\[DIAGRAM[^\]]*\]\n?/gi, '').trim());
}

function renderMathInContainer(container) {
  if (typeof window.renderMathInElement === 'function') {
    try {
      window.renderMathInElement(container, {
        delimiters: [
          { left: '$$', right: '$$', display: true },
          { left: '$', right: '$', display: false },
        ],
        throwOnError: false,
      });
    } catch {
      // Fallback cleanly to readable text if offline
    }
  }
}

/**
 * Generates a realistic lined handwritten answer sheet PNG onto Canvas
 * so diagram cropping works on genuine pixels even without an API key!
 */
function buildSampleHandwrittenSheetDataUrl() {
  const canvas = document.createElement('canvas');
  canvas.width = 1200;
  canvas.height = 1650;
  const ctx = canvas.getContext('2d');

  // Cream lined notebook paper
  ctx.fillStyle = '#fffdf7';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Horizontal blue ruled lines
  ctx.strokeStyle = '#dbeafe';
  ctx.lineWidth = 2;
  for (let y = 130; y < 1600; y += 52) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(canvas.width, y);
    ctx.stroke();
  }

  // Red margin line
  ctx.strokeStyle = '#fda4af';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(110, 0);
  ctx.lineTo(110, canvas.height);
  ctx.stroke();

  // Header
  ctx.fillStyle = '#1e293b';
  ctx.font = 'italic bold 34px Georgia, serif';
  ctx.fillText('Name: Aarav Verma    |    Mid-Term Test', 135, 78);

  // Q1
  ctx.fillStyle = '#1d4ed8';
  ctx.font = 'italic 30px Georgia, serif';
  ctx.fillText('Q1)', 40, 175);
  ctx.fillText('Solve: x² - 5x + 6 = 0', 135, 175);
  ctx.fillText('(x - 2)(x - 3) = 0', 155, 227);
  ctx.fillText('=> x = 2,  x = 3', 155, 279);

  // Q2 with crossed-out rough line + intentional sign mistake
  ctx.fillText('Q2)', 40, 375);
  ctx.fillText('Solve: -2(x - 3) + 4 = 12', 135, 375);
  ctx.fillStyle = '#64748b';
  ctx.fillText('-2x - 5 + 4 = 12', 155, 427);
  // Cross-out ink stroke
  ctx.strokeStyle = '#1d4ed8';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(148, 417);
  ctx.lineTo(410, 422);
  ctx.stroke();

  ctx.fillStyle = '#1d4ed8';
  ctx.fillText('-2x - 6 + 4 = 12', 155, 480);
  ctx.fillText('-2x - 2 = 12   =>   -2x = 14   =>   x = -7', 155, 532);

  // Q3 header
  ctx.fillText('Q3)', 40, 645);
  ctx.fillText('m = 10 kg on 30° smooth inclined plane:', 135, 645);

  // Drawn Inclined Plane Diagram inside [625, 110, 845, 535] (normalized 0..1000 => y: 1031..1394, x: 132..642)
  const ox = 175;
  const oy = 1320;
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(ox, oy);
  ctx.lineTo(ox + 380, oy);
  ctx.lineTo(ox, oy - 220);
  ctx.closePath();
  ctx.stroke();

  // Angle arc & label
  ctx.font = 'bold 26px Georgia, serif';
  ctx.fillStyle = '#0f172a';
  ctx.fillText('30°', ox + 280, oy - 16);

  // Block on slope
  ctx.save();
  ctx.translate(ox + 175, oy - 122);
  ctx.rotate(Math.atan2(220, 380));
  ctx.fillStyle = '#e2e8f0';
  ctx.strokeStyle = '#1d4ed8';
  ctx.lineWidth = 3.5;
  ctx.fillRect(-45, -55, 90, 55);
  ctx.strokeRect(-45, -55, 90, 55);
  // Normal force N
  ctx.strokeStyle = '#059669';
  ctx.beginPath();
  ctx.moveTo(0, -55);
  ctx.lineTo(0, -130);
  ctx.stroke();
  ctx.fillStyle = '#059669';
  ctx.fillText('N', 10, -110);
  ctx.restore();

  // Vertical gravity arrow mg
  ctx.strokeStyle = '#dc2626';
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.moveTo(ox + 190, oy - 120);
  ctx.lineTo(ox + 190, oy - 15);
  ctx.stroke();
  ctx.fillStyle = '#dc2626';
  ctx.fillText('mg', ox + 202, oy - 25);

  // Wrong cos(30) formula below diagram
  ctx.fillStyle = '#1d4ed8';
  ctx.font = 'italic 30px Georgia, serif';
  ctx.fillText('Force along ramp: F = m g cos(30°)', 155, 1465);
  ctx.fillText('F = 10 x 9.8 x 0.866 = 84.87 N', 155, 1525);

  return canvas.toDataURL('image/png');
}

async function cropImageFromBox(imageDataUrl, box2d) {
  if (!imageDataUrl || !imageDataUrl.startsWith('data:image/')) return null;
  const img = new Image();
  img.src = imageDataUrl;
  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = reject;
  });

  const [ymin, xmin, ymax, xmax] = box2d;
  const sx = Math.max(0, Math.round((xmin / 1000) * img.width));
  const sy = Math.max(0, Math.round((ymin / 1000) * img.height));
  const sw = Math.max(20, Math.round(((xmax - xmin) / 1000) * img.width));
  const sh = Math.max(20, Math.round(((ymax - ymin) / 1000) * img.height));

  const out = document.createElement('canvas');
  out.width = sw;
  out.height = sh;
  const ctx = out.getContext('2d');
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
  return out.toDataURL('image/png');
}

function setStationState(step, mode, statusText) {
  const el = document.getElementById(`station-${step}`);
  const st = document.getElementById(`status-${step}`);
  if (!el || !st) return;
  el.classList.remove('is-active', 'is-done');
  if (mode === 'active') el.classList.add('is-active');
  if (mode === 'done') el.classList.add('is-done');
  st.textContent = statusText;
}

function selectStation(step) {
  state.selectedStation = step;
  document.querySelectorAll('.station').forEach((btn) => {
    btn.classList.toggle('is-selected', Number(btn.dataset.station) === step);
  });
  renderOutput();
}

function showError(msg) {
  els.errorBox.textContent = msg;
  els.errorBox.hidden = !msg;
}

function renderJourneyTab() {
  if (!state.finalResult && !state.ocrResult) {
    return `
      <div class="stage-card">
        <div class="stage-card-head">
          <strong>How to Test This Live Backend</strong>
          <span class="pill pill-amber">Ready</span>
        </div>
        <div class="stage-card-body">
          <p style="margin-top: 0">
            Click <strong>Run Pipeline Live →</strong> on the left to watch all 6 backend stages happen in front of you —
            no coding knowledge needed.
          </p>
          <ol style="padding-left: 18px; margin-bottom: 0">
            <li><strong>Step 1:</strong> Sends the handwritten photo + Question Paper + Answer Key to the backend.</li>
            <li><strong>Step 2 (Chef #1):</strong> AI reads the handwriting verbatim into clean math equations and separates scratched-out rough work.</li>
            <li><strong>Step 3:</strong> Backend detects drawing coordinates (with +10% safety padding) and crops ONLY diagrams/figures.</li>
            <li><strong>Step 4:</strong> Chops the exam into separate clean Q1, Q2, Q3 question packets.</li>
            <li><strong>Step 5 (Chef #2):</strong> Sends each question in parallel to a strict Grader AI with the Answer Key + Cropped Drawing.</li>
            <li><strong>Step 6:</strong> Pure JS adds exact total marks, compiles the <strong>Mistakes File</strong>, and saves the database JSON.</li>
          </ol>
        </div>
      </div>
    `;
  }

  const r = state.finalResult;
  const ocr = state.ocrResult || r?.ocrOutput;
  const metrics = r?.metrics;
  const fe = r?.frontendEvaluationJson;

  return `
    ${
      fe
        ? `<div class="metrics-bar">
            <div class="metric-card">
              <div class="label">Exact Score (JS Sum)</div>
              <div class="metric-val" style="color: var(--rose)" data-testid="final-score">${fe.score} / ${fe.maxScore} (${fe.percentage}%)</div>
            </div>
            <div class="metric-card">
              <div class="label">Mistakes Captured</div>
              <div class="metric-val">${r.mistakesFile.totalMistakes}</div>
            </div>
            <div class="metric-card">
              <div class="label">Pipeline Time</div>
              <div class="metric-val">${(metrics.totalLatencyMs / 1000).toFixed(2)}s</div>
            </div>
            <div class="metric-card">
              <div class="label">Estimated Cost</div>
              <div class="metric-val">₹${metrics.totalInr} <span style="font-size:12px;color:var(--muted)">($${metrics.totalUsd.toFixed(4)})</span></div>
            </div>
          </div>`
        : ''
    }

    <div class="stage-card">
      <div class="stage-card-head">
        <strong>Stage 2 · Chef #1 (OCR + Segmentation Output)</strong>
        <span class="pill pill-green">${ocr?.segments?.length || 0} Questions Found</span>
      </div>
      <div class="stage-card-body">
        ${(ocr?.segments || [])
          .map(
            (seg) => `
            <div class="question-block">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
                <strong>${escapeHtml(seg.questionNumber)} · ${escapeHtml(seg.questionSummary || 'Detected Answer')}</strong>
                <span class="pill">Page ${(seg.pages || [1]).join(', ')}</span>
              </div>
              <div style="margin-top:8px;white-space:pre-wrap;font-size:13px">${escapeHtml(seg.transcriptLatex)}</div>
              ${
                seg.crossedOutNotes
                  ? `<div class="crossed-out-box"><strong>Ignored Crossed-Out Scratchwork:</strong> ${escapeHtml(seg.crossedOutNotes)}</div>`
                  : ''
              }
              ${(seg.croppedDiagrams || [])
                .map(
                  (crop) => `
                  <div class="diagram-crop-card">
                    <div class="label">Stage 3 · Real Pixel Crop (${escapeHtml(crop.label)}) · Box [${crop.box_2d.join(', ')}]</div>
                    ${
                      crop.croppedDataUrl
                        ? `<img src="${crop.croppedDataUrl}" alt="${escapeHtml(crop.label)}" />`
                        : '<div style="font-size:12px;color:var(--muted)">Box detected (PDF/non-image crop skipped)</div>'
                    }
                  </div>
                `
                )
                .join('')}
            </div>
          `
          )
          .join('')}
      </div>
    </div>

    ${
      r
        ? `<div class="stage-card">
            <div class="stage-card-head">
              <strong>Stage 5 & 6 · Parallel Per-Question Grader Results</strong>
              <span class="pill pill-rose">${r.mode === 'sandbox' ? 'Sandbox Demo Run' : 'Live AI Run'}</span>
            </div>
            <div class="stage-card-body">
              ${r.questionBreakdowns
                .map(
                  (q) => `
                  <div class="question-block">
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
                      <strong>${escapeHtml(q.questionNumber)}</strong>
                      <span class="pill ${
                        q.verdict === 'correct'
                          ? 'pill-green'
                          : q.verdict === 'partial'
                            ? 'pill-amber'
                            : 'pill-rose'
                      }">${q.marksAwarded} / ${q.maxMarks} marks (${escapeHtml(q.verdict)})</span>
                    </div>
                    <p style="margin:6px 0 0;font-size:13px">${escapeHtml(q.reason)}</p>
                  </div>
                `
                )
                .join('')}
            </div>
          </div>`
        : ''
    }
  `;
}

function renderDigitizedTab() {
  const r = state.finalResult;
  if (!r) {
    return '<p>Run the pipeline first to generate the Clean Digitized Paper side-by-side comparison.</p>';
  }

  const allBoxes = (r.ocrOutput?.segments || []).flatMap((seg) =>
    (seg.croppedDiagrams || seg.diagramBoxes || []).map((b) => ({
      questionNumber: seg.questionNumber,
      ...b,
    }))
  );

  return `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px" class="no-print">
      <div>
        <strong class="font-display">Side-by-Side: Original Handwriting vs Clean Digitized Sheet</strong>
        <div style="font-size:12px;color:var(--muted)">Equations stay sharp as KaTeX math; ONLY drawn diagrams are pixel-cropped and placed inline.</div>
      </div>
      <button type="button" class="btn btn-dark" onclick="window.print()">Print / Save PDF</button>
    </div>

    <div class="side-by-side">
      <div class="paper-sheet">
        <div class="label">Original Handwritten Photo (with Detected Diagram Box)</div>
        <div class="overlay-wrap">
          ${
            state.answerDataUrls[0] && state.answerDataUrls[0].startsWith('data:image/')
              ? `<img src="${state.answerDataUrls[0]}" alt="Original exam sheet" />`
              : '<div style="padding:20px;background:var(--bg)">PDF uploaded</div>'
          }
          ${allBoxes
            .map((b) => {
              const [y1, x1, y2, x2] = b.box_2d;
              return `<div class="bbox-rect" style="top:${y1 / 10}%;left:${x1 / 10}%;height:${(y2 - y1) / 10}%;width:${(x2 - x1) / 10}%"><span class="bbox-tag">${escapeHtml(b.questionNumber)} Crop (+10% pad)</span></div>`;
            })
            .join('')}
        </div>
      </div>

      <div class="paper-sheet" data-testid="digitized-clean-paper">
        <div class="label">Digitized Student Sheet (${escapeHtml(r.studentName)})</div>
        <h3 style="margin-bottom:12px">${escapeHtml(r.examTitle)}</h3>
        ${r.digitizedPaper
          .map(
            (q) => `
            <div class="question-block">
              <div style="display:flex;justify-content:space-between;align-items:center">
                <strong>${escapeHtml(q.questionNumber)}</strong>
                <span class="pill">${q.maxMarks} Marks</span>
              </div>
              <div style="margin-top:8px;white-space:pre-wrap;font-size:13px">${cleanTranscriptText(q.cleanMarkdownLatex)}</div>
              ${(q.diagrams || [])
                .map((d) =>
                  d.croppedDataUrl
                    ? `<div class="diagram-crop-card"><div class="label">Student's Original Drawing (${escapeHtml(d.label)})</div><img src="${d.croppedDataUrl}" alt="${escapeHtml(d.label)}" /></div>`
                    : ''
                )
                .join('')}
              ${
                q.ignoredCrossedOutNotes
                  ? `<div class="crossed-out-box"><strong>Scratched Out (Excluded):</strong> ${escapeHtml(q.ignoredCrossedOutNotes)}</div>`
                  : ''
              }
            </div>
          `
          )
          .join('')}
      </div>
    </div>
  `;
}

function renderMistakesTab() {
  const r = state.finalResult;
  if (!r) return '<p>Run the pipeline first to generate the Student Mistakes & Examples file.</p>';

  const mf = r.mistakesFile;
  return `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:14px">
      <div>
        <strong class="font-display">${escapeHtml(mf.fileName)}</strong>
        <div style="font-size:12px;color:var(--muted)">Generated deterministically from Chef #2 (no extra 3rd LLM required). Ready for DPPs & AI Tutor!</div>
      </div>
      <button type="button" class="btn btn-dark" id="btn-copy-mistakes">Copy Mistakes JSON</button>
    </div>

    ${
      mf.entries.length === 0
        ? '<div class="pill pill-green">Zero mistakes found! Full marks achieved.</div>'
        : mf.entries
            .map(
              (m) => `
              <div class="mistake-card" data-testid="mistake-entry">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
                  <strong class="font-display">${escapeHtml(m.questionNumber)} · ${escapeHtml(m.mistakePattern)}</strong>
                  <span class="pill pill-rose">${escapeHtml(m.topic)}</span>
                </div>
                <p style="margin:6px 0 0;font-size:13px">${escapeHtml(m.whyMarksLost)}</p>
                <div class="diff-grid">
                  <div class="diff-bad">
                    <div class="label" style="color:#9f1239">Student Wrote (Exact Example)</div>
                    <code>${escapeHtml(m.studentWrote)}</code>
                  </div>
                  <div class="diff-good">
                    <div class="label" style="color:#065f46">Correct Step</div>
                    <code>${escapeHtml(m.correctFix)}</code>
                  </div>
                </div>
              </div>
            `
            )
            .join('')
    }

    <div class="label" style="margin-top:16px">Mistakes File JSON Payload</div>
    <pre class="pre-json">${escapeHtml(JSON.stringify(mf, null, 2))}</pre>
  `;
}

function renderJsonTab() {
  const r = state.finalResult;
  if (!r) return '<p>Run the pipeline first to inspect the exact Frontend Evaluation JSON & Database record.</p>';

  return `
    <div style="margin-bottom:14px;display:flex;justify-content:space-between;align-items:center;gap:10px">
      <div>
        <strong class="font-display">Saved Evaluation Record (ID: ${escapeHtml(r.runId)})</strong>
        <div style="font-size:12px;color:var(--muted)">
          Storage: ${escapeHtml(state.cloudSync?.reason || 'Saved to local data/runs.json')}
        </div>
      </div>
      <span class="pill pill-green">Matches Rubrica VisionEvaluation Type</span>
    </div>
    <div class="label">frontendEvaluationJson (Sent directly to Student & Teacher Dashboards)</div>
    <pre class="pre-json">${escapeHtml(JSON.stringify(r.frontendEvaluationJson, null, 2))}</pre>
  `;
}

function renderN8nTab() {
  return `
    <div class="stage-card">
      <div class="stage-card-head">
        <strong>How Your n8n Pipeline Matches This Live Studio</strong>
        <a href="/api/n8n-workflow" download="rubrica-ocr-grade-workflow.json" class="btn btn-primary">Download Workflow JSON</a>
      </div>
      <div class="stage-card-body">
        <ol style="padding-left:18px;margin-top:0">
          <li>Open <strong>n8n</strong> → Click <strong>...</strong> (top right) → <strong>Import from File</strong> → Pick <code>rubrica-ocr-grade-workflow.json</code>.</li>
          <li>Node 1 (<strong>Website Webhook</strong>) listens for uploaded Answer Paper + Question Paper + Key.</li>
          <li>Node 2 (<strong>Chef #1: OCR & Question Segmenter</strong>) calls Gemini/Mistral with <code>temperature: 0</code> to transcribe LaTeX + <code>box_2d</code> drawings.</li>
          <li>Node 3 (<strong>Expand Crops & Split Q1..Qn</strong>) pads diagram boxes by +10% and splits into separate items per question.</li>
          <li>Node 4 (<strong>Chef #2: Parallel Question Grader</strong>) grades each question separately with Claude Opus / GPT-6.3 Astra and records concrete mistakes.</li>
          <li>Node 5 (<strong>Deterministic JS Aggregator</strong>) adds exact scores and emits the Mistakes JSON + Frontend payload back via Node 6.</li>
        </ol>
      </div>
    </div>
  `;
}

function renderOutput() {
  const html =
    state.activeTab === 'journey'
      ? renderJourneyTab()
      : state.activeTab === 'digitized'
        ? renderDigitizedTab()
        : state.activeTab === 'mistakes'
          ? renderMistakesTab()
          : state.activeTab === 'json'
            ? renderJsonTab()
            : renderN8nTab();

  els.stageOutput.innerHTML = html;
  renderMathInContainer(els.stageOutput);

  const copyBtn = document.getElementById('btn-copy-mistakes');
  if (copyBtn && state.finalResult) {
    copyBtn.addEventListener('click', () => {
      navigator.clipboard?.writeText(JSON.stringify(state.finalResult.mistakesFile, null, 2));
      copyBtn.textContent = 'Copied!';
      setTimeout(() => {
        copyBtn.textContent = 'Copy Mistakes JSON';
      }, 1500);
    });
  }
}

async function refreshRunsList() {
  const res = await fetch('/api/runs');
  const json = await res.json();
  state.savedRuns = Array.isArray(json.runs) ? json.runs : [];
  els.savedRuns.innerHTML =
    state.savedRuns.length === 0
      ? '<option value="">No saved runs yet</option>'
      : '<option value="">-- Select a previous saved run --</option>' +
        state.savedRuns
          .map(
            (r) =>
              `<option value="${escapeHtml(r.runId)}">${escapeHtml(r.studentName)} · ${r.frontendEvaluationJson.score}/${r.frontendEvaluationJson.maxScore} (${new Date(r.createdAt).toLocaleTimeString()})</option>`
          )
          .join('');
}

async function loadBuiltInSample() {
  if (!state.sampleExam) {
    const res = await fetch('/api/samples');
    const json = await res.json();
    state.sampleExam = json.sampleExam;
  }
  const s = state.sampleExam;
  const sampleUrl = buildSampleHandwrittenSheetDataUrl();
  state.answerDataUrls = [sampleUrl];
  els.answerPreview.src = sampleUrl;
  els.fileLabel.textContent = 'Built-in Competition Handwritten Exam Sample (1200x1650)';
  els.studentName.value = s.studentName;
  els.subjectName.value = s.subject;
  els.qpText.value = s.questionPaperText;
  els.keyText.value = s.answerKeyText;
  showError('');
}

async function runPipeline() {
  if (state.running) return;
  showError('');
  state.running = true;
  els.btnRun.disabled = true;
  els.btnRun.textContent = 'Running Pipeline...';

  try {
    setStationState(1, 'done', 'Sent');
    setStationState(2, 'active', 'Reading...');
    setStationState(3, '', 'Waiting');
    setStationState(4, '', 'Waiting');
    setStationState(5, '', 'Waiting');
    setStationState(6, '', 'Waiting');

    const ocrRes = await fetch('/api/pipeline/ocr', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: state.mode,
        ocrProvider: els.ocrProvider.value,
        ocrModel: els.ocrModel.value,
        ocrApiKey: els.ocrKey.value,
        studentName: els.studentName.value,
        questionPaperText: els.qpText.value,
        answerImages: state.answerDataUrls,
      }),
    });
    const ocrPayload = await ocrRes.json();
    if (!ocrRes.ok) throw new Error(ocrPayload.error || 'Chef #1 OCR failed');

    state.ocrResult = ocrPayload.ocrResult;
    state.ocrMeta = ocrPayload.ocrMeta;
    setStationState(2, 'done', `${ocrPayload.ocrMeta.latencyMs}ms`);
    setStationState(3, 'active', 'Cropping...');

    // Stage 3: Client Canvas crops exact bounding boxes sent by backend
    for (const seg of state.ocrResult.segments || []) {
      const crops = [];
      for (const box of seg.diagramBoxes || []) {
        const srcUrl = state.answerDataUrls[Math.max(0, (box.page || 1) - 1)];
        const croppedDataUrl = await cropImageFromBox(srcUrl, box.box_2d);
        crops.push({ ...box, croppedDataUrl });
      }
      seg.croppedDiagrams = crops;
    }

    setStationState(3, 'done', 'Cropped');
    setStationState(4, 'done', `${(state.ocrResult.segments || []).length} Qs`);
    setStationState(5, 'active', 'Grading...');
    renderOutput();

    const gradeRes = await fetch('/api/pipeline/grade-segments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: state.mode,
        sameKeyForBoth: Boolean(els.sameKeyToggle?.checked),
        ocrProvider: els.ocrProvider.value,
        ocrApiKey: els.ocrKey.value,
        graderProvider: els.sameKeyToggle?.checked ? els.ocrProvider.value : els.graderProvider.value,
        graderModel: els.graderModel.value,
        graderApiKey: els.sameKeyToggle?.checked ? els.ocrKey.value : els.graderKey.value,
        studentName: els.studentName.value,
        subject: els.subjectName.value,
        examTitle: state.sampleExam?.examTitle || 'Exam Paper Evaluation',
        questionPaperText: els.qpText.value,
        answerKeyText: els.keyText.value,
        ocrResult: state.ocrResult,
        ocrMeta: state.ocrMeta,
        answerImages: state.answerDataUrls,
      }),
    });
    const gradePayload = await gradeRes.json();
    if (!gradeRes.ok) throw new Error(gradePayload.error || 'Chef #2 Grading failed');

    state.finalResult = gradePayload.run;
    state.cloudSync = gradePayload.cloudSync;

    setStationState(5, 'done', `${gradePayload.run.metrics.gradingLatencyMs}ms`);
    setStationState(6, 'done', `₹${gradePayload.run.metrics.totalInr}`);
    selectStation(6);
    await refreshRunsList();
  } catch (err) {
    showError(err instanceof Error ? err.message : 'Pipeline failed');
  } finally {
    state.running = false;
    els.btnRun.disabled = false;
    els.btnRun.textContent = 'Run Pipeline Live →';
  }
}

// Event Wiring
els.btnModeSandbox.addEventListener('click', () => {
  state.mode = 'sandbox';
  els.btnModeSandbox.classList.add('active-sandbox');
  els.btnModeLive.classList.remove('active-live');
  els.liveSettings.hidden = true;
});

els.btnModeLive.addEventListener('click', () => {
  state.mode = 'live';
  els.btnModeLive.classList.add('active-live');
  els.btnModeSandbox.classList.remove('active-sandbox');
  els.liveSettings.hidden = false;
});

els.btnLoadSample.addEventListener('click', () => {
  void loadBuiltInSample();
});

async function downscaleImageDataUrl(file) {
  const rawUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
  if (!file.type.startsWith('image/')) return rawUrl;

  const img = new Image();
  img.src = rawUrl;
  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = reject;
  });

  const maxSide = 1600;
  const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
  if (scale >= 0.99 && file.size <= 650_000) return rawUrl;

  const out = document.createElement('canvas');
  out.width = Math.round(img.width * scale);
  out.height = Math.round(img.height * scale);
  out.getContext('2d').drawImage(img, 0, 0, out.width, out.height);
  return out.toDataURL('image/jpeg', 0.88);
}

els.sameKeyToggle?.addEventListener('change', () => {
  const shared = els.sameKeyToggle.checked;
  if (els.graderKeyRow) els.graderKeyRow.hidden = shared;
  if (shared) {
    els.graderProvider.value = els.ocrProvider.value;
    els.graderProvider.disabled = true;
  } else {
    els.graderProvider.disabled = false;
  }
});

els.ocrProvider.addEventListener('change', () => {
  if (els.sameKeyToggle?.checked) {
    els.graderProvider.value = els.ocrProvider.value;
  }
  const p = els.ocrProvider.value;
  if (p === 'gemini') {
    els.ocrModel.value = 'gemini-2.5-flash';
    if (els.sameKeyToggle?.checked) els.graderModel.value = 'gemini-2.5-pro';
  } else if (p === 'anthropic') {
    els.ocrModel.value = 'claude-3-5-sonnet-20241022';
    if (els.sameKeyToggle?.checked) els.graderModel.value = 'claude-opus-5-6';
  } else {
    els.ocrModel.value = 'gpt-4o';
    if (els.sameKeyToggle?.checked) els.graderModel.value = 'gpt-4o';
  }
});

els.btnFetchModels?.addEventListener('click', async () => {
  els.modelsStatus.textContent = 'Checking available models for your key...';
  showError('');
  try {
    const res = await fetch('/api/provider/models', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: els.ocrProvider.value,
        apiKey: els.ocrKey.value,
      }),
    });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error || 'Could not fetch models');
    const models = Array.isArray(body.models) ? body.models : [];
    if (models.length && els.modelSuggestions) {
      els.modelSuggestions.innerHTML = models
        .map((id) => `<option value="${escapeHtml(id)}"></option>`)
        .join('');
    }
    els.modelsStatus.textContent = models.length
      ? `Found ${models.length} models (${models.slice(0, 6).join(', ')}${models.length > 6 ? '...' : ''}). Click the Model field to pick!`
      : 'Connected, but provider returned an empty list.';
  } catch (err) {
    els.modelsStatus.textContent = '';
    showError(err instanceof Error ? err.message : 'Failed to fetch provider models');
  }
});

els.fileAnswer.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const dataUrl = await downscaleImageDataUrl(file);
  state.answerDataUrls = [dataUrl];
  const kb = Math.round((dataUrl.length * 0.75) / 1024);
  els.fileLabel.textContent = `${file.name} (optimized ~${kb} KB for fast low-cost OCR)`;
  els.answerPreview.src = file.type.startsWith('image/') ? dataUrl : '';
});

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.activeTab = btn.dataset.tab;
    renderOutput();
  });
});

document.querySelectorAll('.station').forEach((btn) => {
  btn.addEventListener('click', () => {
    const step = Number(btn.dataset.station);
    selectStation(step);
    if (step === 3 && state.finalResult) state.activeTab = 'digitized';
    else if (step === 6 && state.finalResult) state.activeTab = 'mistakes';
    else state.activeTab = 'journey';
    document.querySelectorAll('.tab-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === state.activeTab);
    });
    renderOutput();
  });
});

els.savedRuns.addEventListener('change', () => {
  const found = state.savedRuns.find((r) => r.runId === els.savedRuns.value);
  if (!found) return;
  state.finalResult = found;
  state.ocrResult = found.ocrOutput;
  setStationState(2, 'done', `${found.metrics.ocrLatencyMs}ms`);
  setStationState(3, 'done', 'Loaded');
  setStationState(4, 'done', `${found.questionBreakdowns.length} Qs`);
  setStationState(5, 'done', `${found.metrics.gradingLatencyMs}ms`);
  setStationState(6, 'done', `₹${found.metrics.totalInr}`);
  renderOutput();
});

els.btnRun.addEventListener('click', () => {
  void runPipeline();
});

// Initialize on load
els.sameKeyToggle?.dispatchEvent(new Event('change'));
await loadBuiltInSample();
await refreshRunsList();
renderOutput();
