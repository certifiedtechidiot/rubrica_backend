"""Generates Rubrica's two clean, interconnected n8n v2 workflows:

1. n8n/rubrica-ocr-grade-workflow.json (id: rubrica-pipeline-v2)
   Core grading engine triggered by Website Webhook (POST /webhook/rubrica-evaluate)
   OR Manual Test Trigger (inside the n8n canvas editor).
2. n8n/rubrica-form-upload-workflow.json (id: rubrica-form-upload-v2)
   Interactive browser Form UI (GET /form/rubrica-upload) that accepts paper uploads,
   calls the core webhook, and renders the Score + Mistakes report page.
"""
import json
from pathlib import Path

N8N_DIR = Path(__file__).resolve().parent.parent / "n8n"
CORE_OUT = N8N_DIR / "rubrica-ocr-grade-workflow.json"
FORM_OUT = N8N_DIR / "rubrica-form-upload-workflow.json"

OCR_SYSTEM_PROMPT = r"""You are Chef #1 (Rubrica Verbatim Exam OCR & Structural Segmenter).
Your ONLY job is to read the student's uploaded exam pages accurately and group their answers by question number — NEVER grade, NEVER correct, and NEVER fix the student's algebra or spelling mistakes.

Rules:
1. Transcribe every handwritten step literally as written using Markdown and LaTeX ($...$ / $$...$$).
2. If a student scribbled out / crossed through rough work, put ONLY that crossed-out part in "crossedOutNotes" so the grader does NOT deduct marks for discarded scratchwork.
3. Merge multi-page answers into ONE segment per question.
4. Detect bounding boxes ("box_2d": [ymin, xmin, ymax, xmax] on 0..1000 integer scale) ONLY for drawn diagrams, figures, circuits, triangles, or plotted graphs — NEVER crop pure text or equations.
5. Return ONLY valid JSON (no markdown fences) matching this exact schema:
{
  "studentNameGuess": "string",
  "pageCount": 1,
  "fullTranscriptMarkdown": "string",
  "segments": [
    {
      "questionNumber": "Q1",
      "questionSummary": "brief label of what question this answers",
      "pages": [1],
      "maxMarksHint": 5,
      "transcriptLatex": "clean verbatim steps in Markdown + $LaTeX$",
      "crossedOutNotes": "any scratched-out rough work on this question, or empty string",
      "diagramBoxes": [
        { "page": 1, "label": "short description of diagram", "box_2d": [0, 0, 1000, 1000] }
      ]
    }
  ]
}"""

GRADER_SYSTEM_PROMPT = r"""You are Chef #2 (Rubrica Strict Per-Question Examiner).
You are grading ONE SINGLE QUESTION segment for maximum accuracy.
Award step-by-step partial marks strictly according to the rubric/answer key. Never assume intermediate math the student did not write. Ignore crossedOutNotes unless no final answer exists.

Return ONLY valid JSON (no markdown fences) with this exact shape:
{
  "questionNumber": "Q1",
  "maxMarks": 4,
  "marksAwarded": 2,
  "verdict": "correct",
  "reason": "Clear step-by-step marking justification",
  "confirmedStrengths": ["short skill demonstrated"],
  "mistakesWithExamples": [
    {
      "questionNumber": "Q1",
      "topic": "short topic name",
      "mistakePattern": "reusable mistake pattern name",
      "studentWrote": "exact wrong expression or step student wrote",
      "correctFix": "exact corrected expression or step",
      "whyMarksLost": "short explanation for student/teacher"
    }
  ]
}"""


def node(nid, name, ntype, tv, pos, params, extra=None):
    obj = {
        "id": nid,
        "name": name,
        "type": ntype,
        "typeVersion": tv,
        "position": pos,
        "parameters": params,
    }
    if extra:
        obj.update(extra)
    return obj


def sticky(nid, name, pos, width, height, color, content):
    return node(
        nid,
        name,
        "n8n-nodes-base.stickyNote",
        1,
        pos,
        {"content": content, "width": width, "height": height, "color": color},
    )


def if_equals(cid, left_expr, right_val, op_type="string", op_name="equals"):
    cond = {
        "id": cid,
        "leftValue": left_expr,
        "operator": {"type": op_type, "operation": op_name},
    }
    if op_type != "boolean":
        cond["rightValue"] = right_val
    return {
        "conditions": {
            "options": {"caseSensitive": True, "leftValue": "", "typeValidation": "loose", "version": 2},
            "conditions": [cond],
            "combinator": "and",
        },
        "looseTypeValidation": True,
        "options": {},
    }


def conn_to(target, idx=0):
    return {"node": target, "type": "main", "index": idx}


CODE_1_NORMALIZE = rf"""const item = $input.first().json || {{}};
const isWebhook = Boolean(item.body && typeof item.body === 'object');
const src = isWebhook ? item.body : item;
const triggerSource = isWebhook ? 'webhook' : 'manual';

const DEFAULT_QP = `Q1 [4 Marks]: Solve the quadratic equation x^2 - 5x + 6 = 0 using factorization.
Q2 [4 Marks]: Solve for x: -2(x - 3) + 4 = 12. Show each expansion step clearly.
Q3 [5 Marks]: A block of mass m = 10 kg rests on a smooth inclined plane at angle 30 deg. Draw the free-body diagram showing gravity mg and normal N, and calculate the force pulling the block down the slope (take g = 9.8 m/s^2).`;

const DEFAULT_KEY = `Q1 Rubric (4 Marks): Factor as (x - 2)(x - 3) = 0 [2 marks]. Correct roots x = 2, x = 3 [2 marks].
Q2 Rubric (4 Marks): Expand -2(x - 3) = -2x + 6 [2 marks]. Simplify -2x + 10 = 12 -> -2x = 2 [1 mark]. Final x = -1 [1 mark].
Q3 Rubric (5 Marks): Correct ramp diagram with block, vertical mg, perpendicular N, and 30 deg angle [2 marks]. Correct parallel component F = mg sin(30 deg) [2 marks]. Calculation 10 x 9.8 x 0.5 = 49 N [1 mark].`;

const rawMode = String(src.mode || 'Sandbox Demo (Rs 0)').toLowerCase();
const mode = rawMode.includes('live') ? 'live' : 'sandbox';

const rawProv = String(src.provider || 'AICredits Gateway').toLowerCase();
let provider = 'aicredits';
let providerEndpoint = 'https://api.aicredits.in/v1/chat/completions';
if (rawProv.includes('gemini') || rawProv.includes('google')) {{
  provider = 'gemini';
  providerEndpoint = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
}} else if (rawProv.includes('openai')) {{
  provider = 'openai';
  providerEndpoint = 'https://api.openai.com/v1/chat/completions';
}} else if (rawProv.includes('anthropic') || rawProv.includes('claude')) {{
  provider = 'anthropic';
  providerEndpoint = 'https://api.anthropic.com/v1/chat/completions';
}}

const ocrModel = String(src.ocrModel || 'gpt-4o').trim();
const graderModel = String(src.graderModel || ocrModel || 'gpt-4o').trim();
const apiKey = String(src.apiKey || src.ocrApiKey || '').trim();

let imageDataUrl = '';
if (typeof src.answerImageUrl === 'string' && src.answerImageUrl.startsWith('data:')) {{
  imageDataUrl = src.answerImageUrl;
}} else if (typeof src.answerBase64 === 'string' && src.answerBase64.length > 50) {{
  const mime = src.answerMimeType || 'image/png';
  imageDataUrl = `data:${{mime}};base64,${{src.answerBase64}}`;
}}

const questionPaperText = String(src.questionPaperText || '').trim() || DEFAULT_QP;
const answerKeyText = String(src.answerKeyText || '').trim() || DEFAULT_KEY;
const studentName = String(src.studentName || 'Aarav Verma').trim();
const subject = String(src.subject || 'Physics & Mathematics').trim();

const OCR_SYSTEM_PROMPT = {json.dumps(OCR_SYSTEM_PROMPT)};
const ocrUserPrompt = `QUESTION PAPER CONTEXT (use to identify question numbers & max marks only):\n${{questionPaperText}}\n\nTranscribe ALL written steps verbatim into Markdown + $LaTeX$ grouped by question segment, keeping crossedOutNotes separate and detecting diagramBoxes ONLY for drawn diagrams.`;

const httpPayload = imageDataUrl ? {{
  model: ocrModel,
  temperature: 0,
  messages: [
    {{ role: 'system', content: OCR_SYSTEM_PROMPT }},
    {{
      role: 'user',
      content: [
        {{ type: 'text', text: ocrUserPrompt }},
        {{ type: 'image_url', image_url: {{ url: imageDataUrl }} }}
      ]
    }}
  ]
}} : null;

return [{{
  json: {{
    triggerSource,
    mode,
    provider,
    providerEndpoint,
    ocrModel,
    graderModel,
    apiKey,
    studentName,
    subject,
    questionPaperText,
    answerKeyText,
    imageDataUrl,
    needsSampleImage: !imageDataUrl,
    ocrSystemPrompt: OCR_SYSTEM_PROMPT,
    ocrUserPrompt,
    httpPayload
  }}
}}];"""

CODE_1D_ATTACH_SAMPLE = r"""const base = $('1. Normalize Inputs & Prompts').first().json;
const sampleRes = $input.first().json || {};
const imageDataUrl = sampleRes.dataUrl || '';
if (!imageDataUrl) {
  throw new Error('Sample paper image missing from http://127.0.0.1:8787/api/sample-sheet. Start server.mjs first.');
}

const httpPayload = {
  model: base.ocrModel,
  temperature: 0,
  messages: [
    { role: 'system', content: base.ocrSystemPrompt },
    {
      role: 'user',
      content: [
        { type: 'text', text: base.ocrUserPrompt },
        { type: 'image_url', image_url: { url: imageDataUrl } }
      ]
    }
  ]
};

return [{
  json: {
    ...base,
    imageDataUrl,
    needsSampleImage: false,
    usedBuiltinSample: true,
    httpPayload
  }
}];"""

CODE_1E_SNAPSHOT = r"""return $input.all();"""

CODE_2A_PARSE_OCR = r"""const snap = $('1E. Input Ready (Snapshot)').first().json;
const resp = $input.first().json || {};

if (resp.error) {
  throw new Error(`Chef #1 OCR API error: ${resp.error.message || JSON.stringify(resp.error)}`);
}

const rawContent = resp.choices?.[0]?.message?.content;
const text = typeof rawContent === 'string'
  ? rawContent
  : Array.isArray(rawContent)
    ? rawContent.map((p) => p.text || '').join('')
    : '';

const cleaned = String(text || '').trim().replace(/^```(?:json)?/i, '').replace(/```$/i, '').trim();
let parsed;
try {
  parsed = JSON.parse(cleaned);
} catch {
  const s = cleaned.indexOf('{');
  const e = cleaned.lastIndexOf('}');
  if (s >= 0 && e > s) parsed = JSON.parse(cleaned.slice(s, e + 1));
  else throw new Error('Chef #1 did not return valid JSON: ' + cleaned.slice(0, 200));
}

const usage = resp.usage || {};
return [{
  json: {
    ocrResult: parsed,
    ocrCost: {
      inputTokens: Number(usage.prompt_tokens || 0),
      outputTokens: Number(usage.completion_tokens || 0),
      model: snap.ocrModel
    }
  }
}];"""

CODE_2B_SANDBOX_OCR = r"""const snap = $('1E. Input Ready (Snapshot)').first().json;
return [{
  json: {
    ocrResult: {
      studentNameGuess: snap.studentName || 'Aarav Verma',
      pageCount: 1,
      fullTranscriptMarkdown: "### Q1\nx^2 - 5x + 6 = 0\n(x - 2)(x - 3) = 0\nx = 2, x = 3\n\n### Q2\n[CROSSED_OUT: -2x - 5 + 4 = 12]\n-2(x - 3) + 4 = 12\n-2x - 6 + 4 = 12\n-2x - 2 = 12 => x = -7\n\n### Q3\n[DIAGRAM: Free-body diagram of 10 kg block on 30 deg ramp]\nF = m g cos(30 deg) = 84.87 N",
      segments: [
        {
          questionNumber: 'Q1',
          questionSummary: 'Quadratic equation factorization',
          pages: [1],
          maxMarksHint: 4,
          transcriptLatex: '$$x^2 - 5x + 6 = 0$$\n$$(x - 2)(x - 3) = 0$$\n$$\\Rightarrow x = 2,\\; x = 3$$',
          crossedOutNotes: '',
          diagramBoxes: []
        },
        {
          questionNumber: 'Q2',
          questionSummary: 'Linear bracket expansion & solve for x',
          pages: [1],
          maxMarksHint: 4,
          transcriptLatex: '$$-2(x - 3) + 4 = 12$$\n$$-2x - 6 + 4 = 12$$\n$$-2x - 2 = 12 \\Rightarrow x = -7$$',
          crossedOutNotes: '-2x - 5 + 4 = 12 (crossed out rough line)',
          diagramBoxes: []
        },
        {
          questionNumber: 'Q3',
          questionSummary: 'Inclined plane free-body diagram & downslope force',
          pages: [1],
          maxMarksHint: 5,
          transcriptLatex: '[DIAGRAM_1: Inclined plane ramp 30 deg with block, mg, and N]\n$$F = m g \\cos(30^\\circ)$$\n$$F = 10 \\times 9.8 \\times 0.866 = 84.87\\text{ N}$$',
          crossedOutNotes: '',
          diagramBoxes: [
            { page: 1, label: 'Free-body diagram (30 deg ramp + block + mg + N)', box_2d: [625, 110, 845, 535] }
          ]
        }
      ]
    },
    ocrCost: { inputTokens: 0, outputTokens: 0, model: 'sandbox-demo (Rs 0)' }
  }
}];"""

CODE_3_PREP_CROPS = r"""const snap = $('1E. Input Ready (Snapshot)').first().json;
const ocrOut = $input.first().json || {};
const ocrResult = ocrOut.ocrResult || {};

const padBox = (box) => {
  if (!Array.isArray(box) || box.length !== 4) return [0, 0, 1000, 1000];
  const [y1, x1, y2, x2] = box.map((v) => Math.max(0, Math.min(1000, Number(v) || 0)));
  const py = Math.round(Math.max(1, y2 - y1) * 0.1);
  const px = Math.round(Math.max(1, x2 - x1) * 0.1);
  return [Math.max(0, y1 - py), Math.max(0, x1 - px), Math.min(1000, y2 + py), Math.min(1000, x2 + px)];
};

const allDiagramBoxes = [];
const segments = (Array.isArray(ocrResult.segments) ? ocrResult.segments : []).map((seg, idx) => {
  const qNum = String(seg.questionNumber || `Q${idx + 1}`);
  const boxes = (Array.isArray(seg.diagramBoxes) ? seg.diagramBoxes : []).map((d) => {
    const padded = {
      questionNumber: qNum,
      page: Number(d.page || 1),
      label: String(d.label || 'Student diagram'),
      box_2d: padBox(d.box_2d)
    };
    allDiagramBoxes.push(padded);
    return padded;
  });
  return {
    questionNumber: qNum,
    questionSummary: String(seg.questionSummary || ''),
    pages: Array.isArray(seg.pages) && seg.pages.length ? seg.pages.map(Number) : [1],
    maxMarksHint: Math.max(0, Number(seg.maxMarksHint) || 0),
    transcriptLatex: String(seg.transcriptLatex || ''),
    crossedOutNotes: String(seg.crossedOutNotes || ''),
    diagramBoxes: boxes,
    croppedDiagrams: boxes
  };
});

return [{
  json: {
    ...snap,
    ocrCost: ocrOut.ocrCost || { inputTokens: 0, outputTokens: 0 },
    ocrResult: { ...ocrResult, segments },
    allDiagramBoxes
  }
}];"""

CODE_3B_ATTACH_CROPS = r"""const state = $('3. Inspect OCR & Prep Crops').first().json;
const cropRes = $input.first().json || {};
const crops = Array.isArray(cropRes.crops) ? cropRes.crops : [];

const segments = (state.ocrResult?.segments || []).map((seg) => {
  const matchingCrops = crops.filter((c) => c.questionNumber === seg.questionNumber);
  return {
    ...seg,
    croppedDiagrams: matchingCrops.length ? matchingCrops : seg.diagramBoxes
  };
});

return [{
  json: {
    ...state,
    cropStatus: cropRes.error ? `Skipped crop (${cropRes.error})` : `Cropped ${crops.length} diagram(s)`,
    ocrResult: { ...state.ocrResult, segments }
  }
}];"""

CODE_4_SPLIT_QUESTIONS = rf"""const state = $input.first().json;
const segments = state.ocrResult?.segments || [];
if (segments.length === 0) {{
  throw new Error('Chef #1 did not return any question segments.');
}}

const GRADER_SYSTEM_PROMPT = {json.dumps(GRADER_SYSTEM_PROMPT)};

return segments.map((seg, idx) => {{
  const cropUrls = (seg.croppedDiagrams || [])
    .map((d) => d.croppedDataUrl)
    .filter((u) => typeof u === 'string' && u.startsWith('data:'));
  const attachedImages = [...cropUrls, ...(state.imageDataUrl ? [state.imageDataUrl] : [])].slice(0, 3);

  const userPrompt = [
    `Target Question: ${{seg.questionNumber}} (${{seg.questionSummary || 'Exam question'}})`,
    `Hinted Max Marks: ${{seg.maxMarksHint || 'infer from rubric'}}`,
    '',
    'QUESTION PAPER:',
    state.questionPaperText,
    '',
    'ANSWER KEY & MARKING RUBRIC:',
    state.answerKeyText,
    '',
    'CHEF #1 VERBATIM STUDENT TRANSCRIPT (Markdown + $LaTeX$):',
    seg.transcriptLatex || '(Empty)',
    seg.crossedOutNotes ? `\nIGNORED CROSSED-OUT ROUGH WORK:\n${{seg.crossedOutNotes}}` : ''
  ].join('\n');

  const httpPayload = {{
    model: state.graderModel,
    temperature: 0,
    messages: [
      {{ role: 'system', content: GRADER_SYSTEM_PROMPT }},
      {{
        role: 'user',
        content: [
          {{ type: 'text', text: userPrompt }},
          ...attachedImages.map((url) => ({{ type: 'image_url', image_url: {{ url }} }}))
        ]
      }}
    ]
  }};

  return {{
    json: {{
      segmentIndex: idx,
      mode: state.mode,
      providerEndpoint: state.providerEndpoint,
      apiKey: state.apiKey,
      graderModel: state.graderModel,
      questionNumber: seg.questionNumber,
      maxMarksHint: seg.maxMarksHint,
      segment: seg,
      httpPayload
    }}
  }};
}});"""

CODE_5A_PARSE_GRADE = r"""const splitItems = $('4. Split Paper into Q1..Qn Items').all();
const outputs = $input.all();

return outputs.map((item, idx) => {
  const segItem = splitItems[idx]?.json || {};
  const resp = item.json || {};
  if (resp.error) {
    throw new Error(`Chef #2 error on ${segItem.questionNumber}: ${resp.error.message || JSON.stringify(resp.error)}`);
  }

  const rawContent = resp.choices?.[0]?.message?.content;
  const text = typeof rawContent === 'string'
    ? rawContent
    : Array.isArray(rawContent)
      ? rawContent.map((p) => p.text || '').join('')
      : '';
  const cleaned = String(text || '').trim().replace(/^```(?:json)?/i, '').replace(/```$/i, '').trim();
  let grade;
  try {
    grade = JSON.parse(cleaned);
  } catch {
    const s = cleaned.indexOf('{');
    const e = cleaned.lastIndexOf('}');
    if (s >= 0 && e > s) grade = JSON.parse(cleaned.slice(s, e + 1));
    else throw new Error('Chef #2 returned invalid JSON for ' + segItem.questionNumber);
  }

  const usage = resp.usage || {};
  return {
    json: {
      segmentIndex: segItem.segmentIndex ?? idx,
      segment: segItem.segment || {},
      grade,
      usage: {
        inputTokens: Number(usage.prompt_tokens || 0),
        outputTokens: Number(usage.completion_tokens || 0),
        model: segItem.graderModel
      }
    }
  };
});"""

CODE_5B_SANDBOX_GRADE = r"""const splitItems = $input.all();
const SIMULATED = {
  Q1: {
    questionNumber: 'Q1', maxMarks: 4, marksAwarded: 4, verdict: 'correct',
    reason: 'Factored cleanly into (x - 2)(x - 3) = 0 (2/2) and solved roots x = 2, 3 (2/2).',
    confirmedStrengths: ['Quadratic factorization & root isolation'],
    mistakesWithExamples: []
  },
  Q2: {
    questionNumber: 'Q2', maxMarks: 4, marksAwarded: 1, verdict: 'partial',
    reason: 'Crossed-out rough line properly ignored. Lost 2 marks in bracket sign expansion (-2 x -3 = +6, wrote -6) and 1 mark on final root; awarded 1/4 for valid subsequent isolation.',
    confirmedStrengths: ['Consistent algebraic transposition after expansion'],
    mistakesWithExamples: [{
      questionNumber: 'Q2',
      topic: 'Linear Algebra',
      mistakePattern: 'Negative sign error during bracket expansion',
      studentWrote: '-2(x - 3) = -2x - 6',
      correctFix: '-2(x - 3) = -2x + 6 -> -2x + 10 = 12 -> x = -1',
      whyMarksLost: 'Multiplying two negative terms (-2 x -3) gives +6, not -6.'
    }]
  },
  Q3: {
    questionNumber: 'Q3', maxMarks: 5, marksAwarded: 2, verdict: 'partial',
    reason: 'Cropped ramp diagram shows block, vertical mg, perpendicular N, and 30 deg angle (2/2). Used cos(30 deg) instead of sin(30 deg) along the slope (0/2, wrote 84.87 N instead of 49 N).',
    confirmedStrengths: ['Clear free-body diagram force labeling'],
    mistakesWithExamples: [{
      questionNumber: 'Q3',
      topic: 'Mechanics / Vectors',
      mistakePattern: 'Swapped sin(theta) and cos(theta) on inclined plane',
      studentWrote: 'F_parallel = mg cos(30 deg) = 84.87 N',
      correctFix: 'F_parallel = mg sin(30 deg) = 10 x 9.8 x 0.5 = 49 N',
      whyMarksLost: 'Force parallel to the inclined surface is mg sin(theta); mg cos(theta) acts perpendicular to the plane.'
    }]
  }
};

return splitItems.map((item, idx) => {
  const segItem = item.json;
  const qNum = segItem.questionNumber || `Q${idx + 1}`;
  const grade = SIMULATED[qNum] || {
    questionNumber: qNum,
    maxMarks: segItem.maxMarksHint || 5,
    marksAwarded: Math.max(0, (segItem.maxMarksHint || 5) - 1),
    verdict: 'partial',
    reason: 'Simulated Sandbox grading completed.',
    confirmedStrengths: ['Clear step presentation'],
    mistakesWithExamples: []
  };
  return {
    json: {
      segmentIndex: segItem.segmentIndex ?? idx,
      segment: segItem.segment || {},
      grade,
      usage: { inputTokens: 0, outputTokens: 0, model: 'sandbox-demo (Rs 0)' }
    }
  };
});"""

CODE_6_AGGREGATE = r"""const snap = $('1E. Input Ready (Snapshot)').first().json;
const ocrState = $('3. Inspect OCR & Prep Crops').first().json;
const items = $input.all().map((i) => i.json).sort((a, b) => (a.segmentIndex || 0) - (b.segmentIndex || 0));

const questions = items.map((entry, idx) => {
  const seg = entry.segment || {};
  const g = entry.grade || {};
  const maxMarks = Math.max(0, Number(g.maxMarks) || Number(seg.maxMarksHint) || 0);
  const marksAwarded = Math.max(0, Math.min(maxMarks || 100, Number(g.marksAwarded) || 0));
  return {
    questionNumber: String(g.questionNumber || seg.questionNumber || `Q${idx + 1}`),
    pages: seg.pages || [1],
    maxMarks,
    marksAwarded,
    verdict: g.verdict || (marksAwarded >= maxMarks && maxMarks > 0 ? 'correct' : marksAwarded > 0 ? 'partial' : 'incorrect'),
    reason: String(g.reason || ''),
    transcriptLatex: seg.transcriptLatex || '',
    crossedOutNotes: seg.crossedOutNotes || '',
    croppedDiagrams: seg.croppedDiagrams || seg.diagramBoxes || [],
    confirmedStrengths: Array.isArray(g.confirmedStrengths) ? g.confirmedStrengths : [],
    mistakesWithExamples: Array.isArray(g.mistakesWithExamples) ? g.mistakesWithExamples : []
  };
});

// Deterministic addition in JS — NEVER trust LLM arithmetic!
const score = Number(questions.reduce((s, q) => s + q.marksAwarded, 0).toFixed(2));
const maxScore = Number(questions.reduce((s, q) => s + q.maxMarks, 0).toFixed(2));
const percentage = maxScore > 0 ? Math.round((score / maxScore) * 100) : 0;

const confirmedStrengths = [...new Set(questions.flatMap((q) => q.confirmedStrengths).filter(Boolean))];
const mistakesEntries = questions.flatMap((q) =>
  (q.mistakesWithExamples || []).map((m) => ({
    questionNumber: m.questionNumber || q.questionNumber,
    topic: m.topic || snap.subject || 'General',
    mistakePattern: m.mistakePattern || 'Conceptual slip',
    studentWrote: m.studentWrote || '',
    correctFix: m.correctFix || '',
    whyMarksLost: m.whyMarksLost || q.reason
  }))
);
const watchOutAreas = [...new Set(mistakesEntries.map((m) => m.mistakePattern).filter(Boolean))];

const ocrCost = ocrState.ocrCost || { inputTokens: 0, outputTokens: 0 };
const graderInputTokens = items.reduce((s, it) => s + (it.usage?.inputTokens || 0), 0);
const graderOutputTokens = items.reduce((s, it) => s + (it.usage?.outputTokens || 0), 0);

const digitizedPaper = questions.map((q) => ({
  questionNumber: q.questionNumber,
  pages: q.pages,
  maxMarks: q.maxMarks,
  cleanMarkdownLatex: q.transcriptLatex,
  ignoredCrossedOutNotes: q.crossedOutNotes,
  diagrams: (q.croppedDiagrams || []).map((d) => ({
    label: d.label,
    box_2d: d.box_2d,
    width: d.width,
    height: d.height,
    hasCroppedPng: Boolean(d.croppedDataUrl),
    croppedDataUrl: d.croppedDataUrl || null
  }))
}));

const mistakesFile = {
  fileName: `${(snap.studentName || 'student').toLowerCase().replace(/[^a-z0-9]+/g, '_')}_mistakes.json`,
  generatedAt: new Date().toISOString(),
  totalMistakes: mistakesEntries.length,
  entries: mistakesEntries
};

const frontendEvaluationJson = {
  title: `${snap.subject} Exam Evaluation`,
  studentName: snap.studentName,
  subject: snap.subject,
  score,
  maxScore,
  percentage,
  confirmedStrengths,
  watchOutAreas,
  overallFeedback: mistakesEntries.length === 0
    ? `Strong work (${score}/${maxScore}). All checked steps match the answer key.`
    : `Scored ${score}/${maxScore} (${percentage}%). Review: ${mistakesEntries.map((m) => `${m.questionNumber} (${m.mistakePattern})`).join(', ')}.`,
  questions: questions.map((q) => ({
    questionNumber: q.questionNumber,
    maxMarks: q.maxMarks,
    marksAwarded: q.marksAwarded,
    verdict: q.verdict,
    reason: q.reason
  }))
};

const esc = (v) => String(v || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const qHtml = questions.map((q) =>
  `<div style="margin:10px 0;padding:10px 12px;border:1px solid #334155;border-radius:8px;background:#0f172a;color:#f8fafc;">` +
  `<strong>${esc(q.questionNumber)}</strong> — <b>${q.marksAwarded} / ${q.maxMarks} marks</b> (${esc(q.verdict)})<br/>` +
  `<small style="color:#cbd5e1;">${esc(q.reason)}</small>` +
  (q.crossedOutNotes ? `<br/><small style="color:#94a3b8;"><i>Ignored crossed-out rough line: ${esc(q.crossedOutNotes)}</i></small>` : '') +
  `</div>`
).join('');

const mHtml = mistakesEntries.length === 0
  ? `<p style="color:#34d399;">Zero mistakes logged.</p>`
  : mistakesEntries.map((m) =>
      `<div style="margin:8px 0;padding:10px 12px;border-left:4px solid #f43f5e;background:#1e293b;color:#f8fafc;border-radius:4px;">` +
      `<b>${esc(m.questionNumber)} · ${esc(m.mistakePattern)}</b><br/>` +
      `<span style="color:#fda4af;">Student wrote:</span> <code>${esc(m.studentWrote)}</code><br/>` +
      `<span style="color:#86efac;">Correct fix:</span> <code>${esc(m.correctFix)}</code><br/>` +
      `<small style="color:#cbd5e1;">${esc(m.whyMarksLost)}</small>` +
      `</div>`
    ).join('');

const dHtml = digitizedPaper.map((d) =>
  `<div style="margin:8px 0;padding:10px 12px;border:1px solid #334155;border-radius:8px;background:#0f172a;color:#e2e8f0;">` +
  `<b>${esc(d.questionNumber)}</b>` +
  `<pre style="margin:6px 0 0;white-space:pre-wrap;word-break:break-word;font-size:12px;color:#cbd5e1;">${esc(d.cleanMarkdownLatex)}</pre>` +
  (d.diagrams && d.diagrams.length ? `<small style="color:#38bdf8;">Cropped Diagram: ${esc(d.diagrams.map((g) => `${g.label} (${g.width || '?'}x${g.height || '?'})`).join(', '))}</small>` : '') +
  `</div>`
).join('');

const completionHtml = `
<div style="font-family:system-ui,sans-serif;max-width:740px;margin:0 auto;text-align:left;">
  <h2 style="margin:0 0 6px;">${esc(snap.studentName)} — Score: ${score} / ${maxScore} (${percentage}%)</h2>
  <p style="margin:0 0 14px;color:#475569;">Mode: <b>${esc(snap.mode.toUpperCase())}</b> | Provider: <b>${esc(snap.provider)}</b> | OCR tokens: ${ocrCost.inputTokens}+${ocrCost.outputTokens} | Grader tokens: ${graderInputTokens}+${graderOutputTokens}</p>
  <h3>Per-Question Marking</h3>
  ${qHtml}
  <h3>Digitized Paper (Clean Markdown + LaTeX)</h3>
  ${dHtml}
  <h3>Mistakes of Student (${mistakesEntries.length})</h3>
  ${mHtml}
  <h3>Frontend JSON Contract Preview</h3>
  <pre style="background:#0f172a;color:#e2e8f0;padding:12px;border-radius:8px;white-space:pre-wrap;word-break:break-word;font-size:12px;">${esc(JSON.stringify(frontendEvaluationJson, null, 2))}</pre>
</div>`;

return [{
  json: {
    triggerSource: snap.triggerSource,
    mode: snap.mode,
    provider: snap.provider,
    models: { ocr: snap.ocrModel, grader: snap.graderModel },
    tokenUsage: {
      ocr: ocrCost,
      grader: { inputTokens: graderInputTokens, outputTokens: graderOutputTokens }
    },
    frontendEvaluationJson,
    mistakesFile,
    digitizedPaper,
    completionHtml
  }
}];"""


def build_core_workflow():
    nodes = [
        sticky(
            "sticky-1",
            "Note: Triggers & Input",
            [120, 40],
            580,
            150,
            5,
            "### Stage 0-1: Triggers & Input Normalization\n- **0A Manual Test**: Click **Execute workflow** right in the editor to trace the Rs 0 built-in Aarav Verma sheet.\n- **0B Webhook**: `POST /webhook/rubrica-evaluate` receives requests from the Rubrica website or the Upload Form workflow.\n- **1E Snapshot**: Saves one clean input object so downstream nodes never fail after `If` branches.",
        ),
        sticky(
            "sticky-2",
            "Note: Chef 1 OCR",
            [1320, 40],
            660,
            150,
            4,
            "### Stage 2: Chef #1 (Verbatim OCR & Segmentation)\n- Transcribes handwritten steps at **temperature 0** into Markdown + `$LaTeX$`.\n- Quarantines crossed-out scratch lines so Chef #2 ignores them.\n- Outputs `box_2d` `[ymin, xmin, ymax, xmax]` coordinates for diagrams ONLY.\n- Switch cleanly between **Sandbox (Rs 0)** and **Live AI API**!",
        ),
        sticky(
            "sticky-3",
            "Note: Crop & Split",
            [2080, 40],
            880,
            150,
            6,
            "### Stage 3-4: Real Diagram Cropper & Fan-Out\n- Expands every diagram box by **+10% padding** so axis labels never clip.\n- Calls `127.0.0.1:8787/api/tools/crop-diagrams` (Python PIL) to slice real diagram PNGs.\n- **4. Split Paper**: Breaks 1 exam into N separate items (`Q1`, `Q2`, `Q3`...) so Chef #2 grades each question individually!",
        ),
        sticky(
            "sticky-4",
            "Note: Chef 2 & Mistakes",
            [3040, 40],
            1220,
            150,
            3,
            "### Stage 5-7: Per-Question Grading, Deterministic Math & Output\n- **Chef #2**: Runs once per question item against Question Paper + Answer Key + cropped diagram.\n- **6. Deterministic Score**: Sums marks in JS (never trusts LLM arithmetic!) and produces 3 clean outputs: `digitizedPaper`, `mistakesFile`, and `frontendEvaluationJson`.",
        ),
        node(
            "node-manual-trigger",
            "0A. Test Manually (Built-in Sample)",
            "n8n-nodes-base.manualTrigger",
            1,
            [120, 240],
            {},
        ),
        node(
            "node-webhook-trigger",
            "0B. Website Webhook (API Trigger)",
            "n8n-nodes-base.webhook",
            2.1,
            [120, 460],
            {"httpMethod": "POST", "path": "rubrica-evaluate", "responseMode": "responseNode", "options": {}},
            {"webhookId": "rubrica-evaluate-webhook"},
        ),
        node(
            "node-1-normalize",
            "1. Normalize Inputs & Prompts",
            "n8n-nodes-base.code",
            2,
            [380, 350],
            {"jsCode": CODE_1_NORMALIZE},
        ),
        node(
            "node-1b-needs-sample",
            "1B. Needs Built-in Sample Image?",
            "n8n-nodes-base.if",
            2.2,
            [600, 350],
            if_equals("cond-needs-sample", "={{ $json.needsSampleImage }}", True, "boolean", "true"),
        ),
        node(
            "node-1c-fetch-sample",
            "1C. Fetch Sample Paper PNG",
            "n8n-nodes-base.httpRequest",
            4.2,
            [820, 230],
            {"method": "GET", "url": "http://127.0.0.1:8787/api/sample-sheet", "options": {"timeout": 10000}},
        ),
        node(
            "node-1d-attach-sample",
            "1D. Attach Sample Data URL",
            "n8n-nodes-base.code",
            2,
            [1020, 230],
            {"jsCode": CODE_1D_ATTACH_SAMPLE},
        ),
        node(
            "node-1e-snapshot",
            "1E. Input Ready (Snapshot)",
            "n8n-nodes-base.code",
            2,
            [1200, 350],
            {"jsCode": CODE_1E_SNAPSHOT},
        ),
        node(
            "node-2-if-live-ocr",
            "2. Live AI or Rs 0 Sandbox?",
            "n8n-nodes-base.if",
            2.2,
            [1400, 350],
            if_equals("cond-live-ocr", "={{ $json.mode }}", "live", "string", "equals"),
        ),
        node(
            "node-2a-chef1-http",
            "2A. Chef #1: Vision OCR API",
            "n8n-nodes-base.httpRequest",
            4.2,
            [1620, 230],
            {
                "method": "POST",
                "url": "={{ $json.providerEndpoint }}",
                "sendHeaders": True,
                "headerParameters": {
                    "parameters": [
                        {"name": "Authorization", "value": "={{ 'Bearer ' + $json.apiKey }}"},
                        {"name": "Content-Type", "value": "application/json"},
                    ]
                },
                "sendBody": True,
                "specifyBody": "json",
                "jsonBody": "={{ JSON.stringify($json.httpPayload) }}",
                "options": {"timeout": 90000},
            },
        ),
        node(
            "node-2a-parse",
            "2A-Parse. Extract OCR JSON",
            "n8n-nodes-base.code",
            2,
            [1840, 230],
            {"jsCode": CODE_2A_PARSE_OCR},
        ),
        node(
            "node-2b-sandbox-ocr",
            "2B. Chef #1: Sandbox Demo (Rs 0)",
            "n8n-nodes-base.code",
            2,
            [1620, 470],
            {"jsCode": CODE_2B_SANDBOX_OCR},
        ),
        node(
            "node-3-prep-crops",
            "3. Inspect OCR & Prep Crops",
            "n8n-nodes-base.code",
            2,
            [2060, 350],
            {"jsCode": CODE_3_PREP_CROPS},
        ),
        node(
            "node-3-if-diagrams",
            "3-If. Any Diagrams to Crop?",
            "n8n-nodes-base.if",
            2.2,
            [2260, 350],
            if_equals("cond-has-boxes", "={{ $json.allDiagramBoxes.length }}", 0, "number", "gt"),
        ),
        node(
            "node-3a-crop-http",
            "3A. Crop Diagram PNGs (PIL)",
            "n8n-nodes-base.httpRequest",
            4.2,
            [2480, 230],
            {
                "method": "POST",
                "url": "http://127.0.0.1:8787/api/tools/crop-diagrams",
                "sendBody": True,
                "specifyBody": "json",
                "jsonBody": "={{ JSON.stringify({ imageDataUrl: $json.imageDataUrl, boxes: $json.allDiagramBoxes }) }}",
                "options": {"timeout": 15000},
            },
            {"onError": "continueRegularOutput"},
        ),
        node(
            "node-3b-attach-crops",
            "3B. Attach Cropped Diagrams",
            "n8n-nodes-base.code",
            2,
            [2680, 230],
            {"jsCode": CODE_3B_ATTACH_CROPS},
        ),
        node(
            "node-4-split",
            "4. Split Paper into Q1..Qn Items",
            "n8n-nodes-base.code",
            2,
            [2900, 350],
            {"jsCode": CODE_4_SPLIT_QUESTIONS},
        ),
        node(
            "node-5-if-live-grade",
            "5. Live AI or Rs 0 Sandbox Grader?",
            "n8n-nodes-base.if",
            2.2,
            [3100, 350],
            if_equals("cond-live-grade", "={{ $json.mode }}", "live", "string", "equals"),
        ),
        node(
            "node-5a-chef2-http",
            "5A. Chef #2: Grade Each Question",
            "n8n-nodes-base.httpRequest",
            4.2,
            [3320, 230],
            {
                "method": "POST",
                "url": "={{ $json.providerEndpoint }}",
                "sendHeaders": True,
                "headerParameters": {
                    "parameters": [
                        {"name": "Authorization", "value": "={{ 'Bearer ' + $json.apiKey }}"},
                        {"name": "Content-Type", "value": "application/json"},
                    ]
                },
                "sendBody": True,
                "specifyBody": "json",
                "jsonBody": "={{ JSON.stringify($json.httpPayload) }}",
                "options": {"timeout": 90000},
            },
        ),
        node(
            "node-5a-parse",
            "5A-Parse. Extract Grade JSON",
            "n8n-nodes-base.code",
            2,
            [3520, 230],
            {"jsCode": CODE_5A_PARSE_GRADE},
        ),
        node(
            "node-5b-sandbox-grade",
            "5B. Chef #2: Sandbox Grader (Rs 0)",
            "n8n-nodes-base.code",
            2,
            [3320, 470],
            {"jsCode": CODE_5B_SANDBOX_GRADE},
        ),
        node(
            "node-6-aggregate",
            "6. Deterministic Score & Mistakes File",
            "n8n-nodes-base.code",
            2,
            [3740, 350],
            {"jsCode": CODE_6_AGGREGATE},
        ),
        node(
            "node-7-if-webhook",
            "7. Triggered by Webhook?",
            "n8n-nodes-base.if",
            2.2,
            [3960, 350],
            if_equals("cond-is-webhook", "={{ $json.triggerSource }}", "webhook", "string", "equals"),
        ),
        node(
            "node-7a-respond-webhook",
            "7A. Return JSON to Website",
            "n8n-nodes-base.respondToWebhook",
            1.1,
            [4180, 230],
            {"respondWith": "json", "responseBody": "={{ $json }}", "options": {}},
        ),
        node(
            "node-7b-manual-summary",
            "7B. Manual Run Output (Canvas View)",
            "n8n-nodes-base.code",
            2,
            [4180, 470],
            {"jsCode": "return $input.all();"},
        ),
    ]

    connections = {
        "0A. Test Manually (Built-in Sample)": {"main": [[conn_to("1. Normalize Inputs & Prompts")]]},
        "0B. Website Webhook (API Trigger)": {"main": [[conn_to("1. Normalize Inputs & Prompts")]]},
        "1. Normalize Inputs & Prompts": {"main": [[conn_to("1B. Needs Built-in Sample Image?")]]},
        "1B. Needs Built-in Sample Image?": {
            "main": [
                [conn_to("1C. Fetch Sample Paper PNG")],
                [conn_to("1E. Input Ready (Snapshot)")],
            ]
        },
        "1C. Fetch Sample Paper PNG": {"main": [[conn_to("1D. Attach Sample Data URL")]]},
        "1D. Attach Sample Data URL": {"main": [[conn_to("1E. Input Ready (Snapshot)")]]},
        "1E. Input Ready (Snapshot)": {"main": [[conn_to("2. Live AI or Rs 0 Sandbox?")]]},
        "2. Live AI or Rs 0 Sandbox?": {
            "main": [
                [conn_to("2A. Chef #1: Vision OCR API")],
                [conn_to("2B. Chef #1: Sandbox Demo (Rs 0)")],
            ]
        },
        "2A. Chef #1: Vision OCR API": {"main": [[conn_to("2A-Parse. Extract OCR JSON")]]},
        "2A-Parse. Extract OCR JSON": {"main": [[conn_to("3. Inspect OCR & Prep Crops")]]},
        "2B. Chef #1: Sandbox Demo (Rs 0)": {"main": [[conn_to("3. Inspect OCR & Prep Crops")]]},
        "3. Inspect OCR & Prep Crops": {"main": [[conn_to("3-If. Any Diagrams to Crop?")]]},
        "3-If. Any Diagrams to Crop?": {
            "main": [
                [conn_to("3A. Crop Diagram PNGs (PIL)")],
                [conn_to("4. Split Paper into Q1..Qn Items")],
            ]
        },
        "3A. Crop Diagram PNGs (PIL)": {"main": [[conn_to("3B. Attach Cropped Diagrams")]]},
        "3B. Attach Cropped Diagrams": {"main": [[conn_to("4. Split Paper into Q1..Qn Items")]]},
        "4. Split Paper into Q1..Qn Items": {"main": [[conn_to("5. Live AI or Rs 0 Sandbox Grader?")]]},
        "5. Live AI or Rs 0 Sandbox Grader?": {
            "main": [
                [conn_to("5A. Chef #2: Grade Each Question")],
                [conn_to("5B. Chef #2: Sandbox Grader (Rs 0)")],
            ]
        },
        "5A. Chef #2: Grade Each Question": {"main": [[conn_to("5A-Parse. Extract Grade JSON")]]},
        "5A-Parse. Extract Grade JSON": {"main": [[conn_to("6. Deterministic Score & Mistakes File")]]},
        "5B. Chef #2: Sandbox Grader (Rs 0)": {"main": [[conn_to("6. Deterministic Score & Mistakes File")]]},
        "6. Deterministic Score & Mistakes File": {"main": [[conn_to("7. Triggered by Webhook?")]]},
        "7. Triggered by Webhook?": {
            "main": [
                [conn_to("7A. Return JSON to Website")],
                [conn_to("7B. Manual Run Output (Canvas View)")],
            ]
        },
    }

    wf = {
        "id": "rubrica-pipeline-v2",
        "name": "1. Rubrica Core Grading Pipeline (OCR + Crop + Per-Question Grader)",
        "nodes": nodes,
        "connections": connections,
        "active": False,
        "settings": {"executionOrder": "v1"},
        "versionId": "2.1.0",
        "pinData": {},
        "meta": {"templateCredsSetupCompleted": True},
    }
    CORE_OUT.write_text(json.dumps(wf, indent=2), encoding="utf-8")
    print(f"Wrote {CORE_OUT} ({len(nodes)} nodes)")


CODE_FORM_PAYLOAD = r"""const item = $input.first();
const j = item.json || {};
let mime = 'image/png';
try {
  const bins = Object.values(item.binary || {});
  if (bins[0]?.mimeType) mime = bins[0].mimeType;
} catch {}

return [{
  json: {
    mode: j.mode || 'Sandbox Demo (Rs 0)',
    provider: j.provider || 'AICredits Gateway',
    ocrModel: j.ocrModel || 'gpt-4o',
    graderModel: j.graderModel || 'gpt-4o',
    apiKey: j.apiKey || '',
    studentName: j.studentName || 'Aarav Verma',
    subject: j.subject || 'Physics & Mathematics',
    questionPaperText: j.questionPaperText || '',
    answerKeyText: j.answerKeyText || '',
    answerBase64: j.uploadedBase64 || '',
    answerMimeType: mime
  }
}];"""


def build_form_workflow():
    nodes = [
        sticky(
            "form-sticky-1",
            "Note: Browser Upload Form",
            [120, 60],
            1160,
            150,
            5,
            "### Rubrica No-Code Browser Uploader (`/form/rubrica-upload`)\n- Open **`http://localhost:5678/form/rubrica-upload`** to upload a real paper photo + paste your API key safely in the browser.\n- If you leave the file blank, the core workflow loads the built-in **Aarav Verma** handwritten sample automatically.\n- Calls **`1. Rubrica Core Grading Pipeline`** at `/webhook/rubrica-evaluate` and renders your Score + Mistakes report!",
        ),
        node(
            "form-1-trigger",
            "1. Student Paper Upload Form",
            "n8n-nodes-base.formTrigger",
            2.5,
            [140, 300],
            {
                "authentication": "none",
                "formTitle": "Rubrica Exam Grader (n8n Pipeline)",
                "formDescription": "Upload a handwritten photo (or leave empty for built-in Aarav Verma sample). Start with Sandbox Demo (Rs 0), then switch to Live AI API with your AICredits / Gemini / OpenAI key.",
                "responseMode": "lastNode",
                "formFields": {
                    "values": [
                        {
                            "fieldLabel": "Student Answer Sheet Photo (leave blank for built-in sample)",
                            "fieldName": "answerFile",
                            "fieldType": "file",
                            "multipleFiles": False,
                            "acceptFileTypes": ".png,.jpg,.jpeg,.webp",
                            "requiredField": False,
                        },
                        {
                            "fieldLabel": "Run Mode",
                            "fieldName": "mode",
                            "fieldType": "dropdown",
                            "defaultValue": "Sandbox Demo (Rs 0)",
                            "fieldOptions": {"values": [{"option": "Sandbox Demo (Rs 0)"}, {"option": "Live AI API"}]},
                            "requiredField": True,
                        },
                        {
                            "fieldLabel": "AI Gateway / Provider",
                            "fieldName": "provider",
                            "fieldType": "dropdown",
                            "defaultValue": "AICredits Gateway",
                            "fieldOptions": {
                                "values": [
                                    {"option": "AICredits Gateway"},
                                    {"option": "Google Gemini"},
                                    {"option": "OpenAI"},
                                    {"option": "Anthropic"},
                                ]
                            },
                            "requiredField": True,
                        },
                        {
                            "fieldLabel": "Chef 1 OCR Model",
                            "fieldName": "ocrModel",
                            "fieldType": "text",
                            "defaultValue": "gpt-4o",
                            "placeholder": "e.g. gpt-4o or gemini-2.5-flash",
                        },
                        {
                            "fieldLabel": "Chef 2 Grader Model",
                            "fieldName": "graderModel",
                            "fieldType": "text",
                            "defaultValue": "gpt-4o",
                            "placeholder": "e.g. gpt-4o or gemini-2.5-pro",
                        },
                        {
                            "fieldLabel": "API Key (leave empty in Sandbox mode)",
                            "fieldName": "apiKey",
                            "fieldType": "password",
                            "placeholder": "Paste your API key for Live AI mode",
                        },
                        {
                            "fieldLabel": "Student Name",
                            "fieldName": "studentName",
                            "fieldType": "text",
                            "defaultValue": "Aarav Verma",
                        },
                        {
                            "fieldLabel": "Subject",
                            "fieldName": "subject",
                            "fieldType": "text",
                            "defaultValue": "Physics & Mathematics",
                        },
                        {
                            "fieldLabel": "Question Paper Text (optional)",
                            "fieldName": "questionPaperText",
                            "fieldType": "textarea",
                        },
                        {
                            "fieldLabel": "Answer Key / Marking Scheme (optional)",
                            "fieldName": "answerKeyText",
                            "fieldType": "textarea",
                        },
                    ]
                },
                "options": {"path": "rubrica-upload", "buttonLabel": "Run Rubrica Pipeline"},
            },
            {"webhookId": "rubrica-form-upload"},
        ),
        node(
            "form-2-if-binary",
            "2. Has Uploaded Photo?",
            "n8n-nodes-base.if",
            2.2,
            [380, 300],
            if_equals("cond-form-bin", "={{ Boolean($binary && Object.keys($binary).length > 0) }}", True, "boolean", "true"),
        ),
        node(
            "form-2a-extract",
            "2A. Convert Photo to Base64",
            "n8n-nodes-base.extractFromFile",
            1.1,
            [580, 200],
            {
                "operation": "binaryToPropery",
                "binaryPropertyName": "={{ Object.keys($binary || {})[0] || 'answerFile' }}",
                "destinationKey": "uploadedBase64",
                "options": {"keepSource": "both"},
            },
        ),
        node(
            "form-3-build-payload",
            "3. Prepare Webhook Payload",
            "n8n-nodes-base.code",
            2,
            [780, 300],
            {"jsCode": CODE_FORM_PAYLOAD},
        ),
        node(
            "form-4-call-core",
            "4. Call Core Rubrica Pipeline",
            "n8n-nodes-base.httpRequest",
            4.2,
            [1000, 300],
            {
                "method": "POST",
                "url": "http://127.0.0.1:5678/webhook/rubrica-evaluate",
                "sendBody": True,
                "specifyBody": "json",
                "jsonBody": "={{ JSON.stringify($json) }}",
                "options": {"timeout": 180000},
            },
        ),
        node(
            "form-5-completion",
            "5. Render Grade & Mistakes Report",
            "n8n-nodes-base.form",
            2.5,
            [1220, 300],
            {
                "operation": "completion",
                "respondWith": "showText",
                "responseText": "={{ $json.completionHtml }}",
                "options": {},
            },
        ),
    ]

    connections = {
        "1. Student Paper Upload Form": {"main": [[conn_to("2. Has Uploaded Photo?")]]},
        "2. Has Uploaded Photo?": {
            "main": [
                [conn_to("2A. Convert Photo to Base64")],
                [conn_to("3. Prepare Webhook Payload")],
            ]
        },
        "2A. Convert Photo to Base64": {"main": [[conn_to("3. Prepare Webhook Payload")]]},
        "3. Prepare Webhook Payload": {"main": [[conn_to("4. Call Core Rubrica Pipeline")]]},
        "4. Call Core Rubrica Pipeline": {"main": [[conn_to("5. Render Grade & Mistakes Report")]]},
    }

    wf = {
        "id": "rubrica-form-upload-v2",
        "name": "2. Rubrica Upload Form UI (/form/rubrica-upload)",
        "nodes": nodes,
        "connections": connections,
        "active": False,
        "settings": {"executionOrder": "v1"},
        "versionId": "2.1.0",
        "pinData": {},
        "meta": {"templateCredsSetupCompleted": True},
    }
    FORM_OUT.write_text(json.dumps(wf, indent=2), encoding="utf-8")
    print(f"Wrote {FORM_OUT} ({len(nodes)} nodes)")


if __name__ == "__main__":
    build_core_workflow()
    build_form_workflow()
