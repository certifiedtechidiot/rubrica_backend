import { USD_TO_INR, estimateTokenCost } from './env.mjs';

export function expandBoundingBox(box2d, padRatio = 0.1) {
  if (!Array.isArray(box2d) || box2d.length !== 4) return [0, 0, 1000, 1000];
  const [ymin, xmin, ymax, xmax] = box2d.map((n) => Math.max(0, Math.min(1000, Number(n) || 0)));
  const h = Math.max(1, ymax - ymin);
  const w = Math.max(1, xmax - xmin);
  const padY = Math.round(h * padRatio);
  const padX = Math.round(w * padRatio);
  return [
    Math.max(0, ymin - padY),
    Math.max(0, xmin - padX),
    Math.min(1000, ymax + padY),
    Math.min(1000, xmax + padX),
  ];
}

export const OCR_SEGMENTER_SYSTEM_PROMPT = `You are Chef #1 (Rubrica Verbatim Exam OCR & Structural Segmenter).
Your ONLY job is to read the student's uploaded exam pages accurately and group their answers by question number — NEVER grade, NEVER correct, and NEVER fix the student's algebra or spelling mistakes.

Rules:
1. Transcribe every handwritten step literally as written using Markdown and LaTeX ($...$ / $$...$$).
2. If a student scribbled out / crossed through rough work, put ONLY that crossed-out part in "crossedOutNotes" so the grader does NOT deduct marks for discarded scratchwork.
3. Merge multi-page answers (e.g. if Q3 starts at bottom of Page 1 and continues on Page 2, group all of Q3 into ONE segment).
4. Detect bounding boxes ("box_2d": [ymin, xmin, ymax, xmax] on 0..1000 integer scale) ONLY for drawn diagrams, figures, circuits, triangles, or plotted graphs — NEVER crop pure text or typed/handwritten equations (keep equations as crisp $LaTeX$ text!).
5. Return ONLY valid JSON matching this exact structure:
{
  "studentNameGuess": "string",
  "pageCount": number,
  "fullTranscriptMarkdown": "string",
  "segments": [
    {
      "questionNumber": "Q1",
      "questionSummary": "brief label of what question this answers",
      "pages": [1],
      "maxMarksHint": number,
      "transcriptLatex": "clean verbatim steps in Markdown + $LaTeX$",
      "crossedOutNotes": "any scratched-out rough work on this question, or empty string",
      "diagramBoxes": [
        {
          "page": 1,
          "label": "short description of diagram",
          "box_2d": [ymin, xmin, ymax, xmax]
        }
      ]
    }
  ]
}`;

export const QUESTION_GRADER_SYSTEM_PROMPT = `You are Chef #2 (Rubrica Strict Per-Question Examiner).
You are grading ONE SINGLE QUESTION segment for maximum accuracy.

You are given:
- The Question Text + Answer Key / Marking Scheme
- The Student's verbatim transcribed steps (Markdown + $LaTeX$)
- Any cropped student diagram(s) + original page reference (ignore anything listed under crossedOutNotes unless no final answer exists)

Rules:
1. Award step-by-step partial marks strictly according to the rubric/answer key.
2. Never assume intermediate math the student did not write.
3. For every deduction, record a concrete mistake object showing the exact wrong step the student wrote vs the right step.
4. Return ONLY valid JSON with this exact shape:
{
  "questionNumber": "Q1",
  "maxMarks": number,
  "marksAwarded": number,
  "verdict": "correct" | "partial" | "incorrect",
  "reason": "Clear plain-English step-by-step marking justification",
  "confirmedStrengths": ["short skill demonstrated"],
  "mistakesWithExamples": [
    {
      "questionNumber": "Q1",
      "topic": "short topic name",
      "mistakePattern": "reusable mistake pattern name",
      "studentWrote": "exact expression or step student wrote",
      "correctFix": "exact corrected expression or step",
      "whyMarksLost": "short explanation for student/teacher"
    }
  ]
}`;

export function aggregateEvaluation({
  runId,
  mode,
  studentName,
  subject,
  examTitle,
  questionPaperText,
  answerKeyText,
  ocrResult,
  questionResults,
  ocrMeta,
  graderMetas = [],
}) {
  const normalizedQuestions = questionResults.map((q, index) => {
    const seg = ocrResult.segments?.[index];
    const maxMarks = Math.max(0, Number(q.maxMarks) || Number(seg?.maxMarksHint) || 0);
    const marksAwarded = Math.max(0, Math.min(maxMarks || 100, Number(q.marksAwarded) || 0));
    return {
      questionNumber: String(q.questionNumber || seg?.questionNumber || `Q${index + 1}`),
      pages: Array.isArray(seg?.pages) ? seg.pages : [1],
      maxMarks,
      marksAwarded,
      verdict:
        q.verdict ||
        (marksAwarded >= maxMarks && maxMarks > 0
          ? 'correct'
          : marksAwarded > 0
            ? 'partial'
            : 'incorrect'),
      reason: String(q.reason || ''),
      transcriptLatex: seg?.transcriptLatex || '',
      crossedOutNotes: seg?.crossedOutNotes || '',
      diagramCrops: seg?.croppedDiagrams || seg?.diagramBoxes || [],
      confirmedStrengths: Array.isArray(q.confirmedStrengths) ? q.confirmedStrengths : [],
      mistakesWithExamples: Array.isArray(q.mistakesWithExamples) ? q.mistakesWithExamples : [],
    };
  });

  // Deterministic math addition in Node JS (never trust LLM arithmetic)
  const score = Number(
    normalizedQuestions.reduce((sum, q) => sum + Number(q.marksAwarded || 0), 0).toFixed(2)
  );
  const maxScore = Number(
    normalizedQuestions.reduce((sum, q) => sum + Number(q.maxMarks || 0), 0).toFixed(2)
  );
  const percentage = maxScore > 0 ? Math.round((score / maxScore) * 100) : 0;

  const confirmedStrengths = [
    ...new Set(normalizedQuestions.flatMap((q) => q.confirmedStrengths).filter(Boolean)),
  ];

  const mistakesWithExamples = normalizedQuestions.flatMap((q) =>
    (q.mistakesWithExamples || []).map((m) => ({
      questionNumber: m.questionNumber || q.questionNumber,
      topic: m.topic || subject || 'General',
      mistakePattern: m.mistakePattern || 'Conceptual slip',
      studentWrote: m.studentWrote || '',
      correctFix: m.correctFix || '',
      whyMarksLost: m.whyMarksLost || q.reason,
    }))
  );

  const watchOutAreas = [
    ...new Set(mistakesWithExamples.map((m) => m.mistakePattern).filter(Boolean)),
  ];

  const totalInputTokens =
    (ocrMeta?.cost?.inputTokens || 0) +
    graderMetas.reduce((s, m) => s + (m?.cost?.inputTokens || 0), 0);
  const totalOutputTokens =
    (ocrMeta?.cost?.outputTokens || 0) +
    graderMetas.reduce((s, m) => s + (m?.cost?.outputTokens || 0), 0);
  const totalUsd = Number(
    (
      (ocrMeta?.cost?.usd || 0) + graderMetas.reduce((s, m) => s + (m?.cost?.usd || 0), 0)
    ).toFixed(6)
  );

  const overallFeedback =
    mistakesWithExamples.length === 0
      ? `Strong work (${score}/${maxScore}). All steps checked match the marking scheme.`
      : `Scored ${score}/${maxScore} (${percentage}%). Good clarity on ${
          confirmedStrengths[0] || 'core steps'
        }; review ${mistakesWithExamples.map((m) => `${m.questionNumber} (${m.mistakePattern})`).join(', ')}.`;

  return {
    runId,
    createdAt: new Date().toISOString(),
    mode,
    studentName: studentName || ocrResult.studentNameGuess || 'Sample Student',
    subject: subject || 'Physics & Mathematics',
    examTitle: examTitle || 'Competition Demo Mid-Term',
    metrics: {
      ocrLatencyMs: ocrMeta?.latencyMs || 0,
      gradingLatencyMs: Math.max(0, ...graderMetas.map((m) => m?.latencyMs || 0)),
      totalLatencyMs:
        (ocrMeta?.latencyMs || 0) + Math.max(0, ...graderMetas.map((m) => m?.latencyMs || 0)),
      totalInputTokens,
      totalOutputTokens,
      totalUsd,
      totalInr: Number((totalUsd * USD_TO_INR).toFixed(2)),
    },
    ocrOutput: {
      pageCount: ocrResult.pageCount || 1,
      fullTranscriptMarkdown: ocrResult.fullTranscriptMarkdown || '',
      segments: ocrResult.segments || [],
    },
    digitizedPaper: normalizedQuestions.map((q) => ({
      questionNumber: q.questionNumber,
      pages: q.pages,
      maxMarks: q.maxMarks,
      cleanMarkdownLatex: q.transcriptLatex,
      ignoredCrossedOutNotes: q.crossedOutNotes,
      diagrams: q.diagramCrops,
    })),
    mistakesFile: {
      fileName: `${(studentName || 'student').toLowerCase().replace(/[^a-z0-9]+/g, '_')}_mistakes.json`,
      generatedAt: new Date().toISOString(),
      totalMistakes: mistakesWithExamples.length,
      entries: mistakesWithExamples,
    },
    frontendEvaluationJson: {
      title: examTitle || 'Competition Demo Mid-Term',
      subject: subject || 'Physics & Mathematics',
      score,
      maxScore,
      percentage,
      confirmedStrengths,
      watchOutAreas,
      overallFeedback,
      detailedAnalysis: normalizedQuestions
        .map((q) => `${q.questionNumber} (${q.marksAwarded}/${q.maxMarks}): ${q.reason}`)
        .join('\n'),
      questions: normalizedQuestions.map((q) => ({
        questionNumber: q.questionNumber,
        pages: q.pages,
        maxMarks: q.maxMarks,
        marksAwarded: q.marksAwarded,
        reason: q.reason,
      })),
    },
    questionBreakdowns: normalizedQuestions,
    contextUsed: {
      questionPaperText,
      answerKeyText,
    },
  };
}

export const SAMPLE_EXAM = {
  studentName: 'Aarav Verma',
  subject: 'Mathematics & Physics',
  examTitle: 'Class 11 Mid-Term Test (Sample)',
  questionPaperText: `Q1 [4 Marks]: Solve the quadratic equation x^2 - 5x + 6 = 0 using factorization.
Q2 [4 Marks]: Solve for x: -2(x - 3) + 4 = 12. Show each expansion step clearly.
Q3 [5 Marks]: A block of mass m = 10 kg rests on a smooth inclined plane at angle θ = 30°. Draw the free-body diagram showing gravity mg and normal N, and calculate the force pulling the block down the slope (take g = 9.8 m/s²).`,
  answerKeyText: `Q1 Rubric (4 Marks): Factor as (x - 2)(x - 3) = 0 [2 marks]. Correct roots x = 2, x = 3 [2 marks].
Q2 Rubric (4 Marks): Expand -2(x - 3) = -2x + 6 [2 marks]. Simplify -2x + 10 = 12 -> -2x = 2 [1 mark]. Final x = -1 [1 mark].
Q3 Rubric (5 Marks): Correct ramp diagram with block, vertical mg, perpendicular N, and 30° angle [2 marks]. Correct parallel component F = mg sin(30°) [2 marks]. Calculation 10 × 9.8 × 0.5 = 49 N [1 mark].`,
  // Matches exact coordinates on our built-in Canvas-rendered sample sheet (1200x1650)
  simulatedOcr: {
    studentNameGuess: 'Aarav Verma',
    pageCount: 1,
    fullTranscriptMarkdown: `### Q1\nx^2 - 5x + 6 = 0\n(x - 2)(x - 3) = 0\nx = 2, x = 3\n\n### Q2\n[CROSSED_OUT: -2x - 5 + 4 = 12]\n-2(x - 3) + 4 = 12\n-2x - 6 + 4 = 12\n-2x - 2 = 12\n-2x = 14\nx = -7\n\n### Q3\n[DIAGRAM: Free-body diagram of block on 30° inclined plane]\nComponent along ramp:\nF = m g \\cos(30°)\nF = 10 \\times 9.8 \\times 0.866 = 84.87 N`,
    segments: [
      {
        questionNumber: 'Q1',
        questionSummary: 'Quadratic equation factorization',
        pages: [1],
        maxMarksHint: 4,
        transcriptLatex:
          '$$x^2 - 5x + 6 = 0$$\n$$(x - 2)(x - 3) = 0$$\n$$\\Rightarrow x = 2,\\; x = 3$$',
        crossedOutNotes: '',
        diagramBoxes: [],
      },
      {
        questionNumber: 'Q2',
        questionSummary: 'Linear bracket expansion & solve for x',
        pages: [1],
        maxMarksHint: 4,
        transcriptLatex:
          '$$-2(x - 3) + 4 = 12$$\n$$-2x - 6 + 4 = 12$$\n$$-2x - 2 = 12 \\Rightarrow x = -7$$',
        crossedOutNotes: '-2x - 5 + 4 = 12 (student crossed out rough line with strike)',
        diagramBoxes: [],
      },
      {
        questionNumber: 'Q3',
        questionSummary: 'Inclined plane free-body diagram & downslope force',
        pages: [1],
        maxMarksHint: 5,
        transcriptLatex:
          '[DIAGRAM_1: Inclined plane ramp θ = 30° with block, mg, and N]\n$$F = m g \\cos(30^\\circ)$$\n$$F = 10 \\times 9.8 \\times 0.866 = 84.87\\text{ N}$$',
        crossedOutNotes: '',
        diagramBoxes: [
          {
            page: 1,
            label: 'Free-body diagram (30° ramp + block + mg + N)',
            box_2d: expandBoundingBox([625, 110, 845, 535], 0.08),
          },
        ],
      },
    ],
  },
  simulatedQuestionGrades: [
    {
      questionNumber: 'Q1',
      maxMarks: 4,
      marksAwarded: 4,
      verdict: 'correct',
      reason: 'Factored cleanly into (x - 2)(x - 3) = 0 (2/2) and solved both roots x = 2, 3 (2/2).',
      confirmedStrengths: ['Quadratic factorization & root isolation'],
      mistakesWithExamples: [],
    },
    {
      questionNumber: 'Q2',
      maxMarks: 4,
      marksAwarded: 1,
      verdict: 'partial',
      reason:
        'Crossed-out rough line was properly ignored. Lost 2 marks in bracket sign expansion (-2 × -3 = +6, student wrote -6) and 1 mark on final root, awarded 1/4 for valid subsequent isolation step.',
      confirmedStrengths: ['Consistent algebraic transposition after expansion'],
      mistakesWithExamples: [
        {
          questionNumber: 'Q2',
          topic: 'Linear Algebra',
          mistakePattern: 'Negative sign error during bracket expansion',
          studentWrote: '-2(x - 3) = -2x - 6',
          correctFix: '-2(x - 3) = -2x + 6 -> -2x + 10 = 12 -> x = -1',
          whyMarksLost: 'Multiplying two negative terms (-2 × -3) produces +6, not -6.',
        },
      ],
    },
    {
      questionNumber: 'Q3',
      maxMarks: 5,
      marksAwarded: 2,
      verdict: 'partial',
      reason:
        'Cropped diagram shows a clear 30° ramp, block, vertical mg, and perpendicular N (2/2 marks). Component formula used cos(30°) instead of sin(30°) along the slope (0/2 marks, wrong final value 84.87 N instead of 49 N).',
      confirmedStrengths: ['Clean free-body force labeling on inclined planes'],
      mistakesWithExamples: [
        {
          questionNumber: 'Q3',
          topic: 'Mechanics / Vectors',
          mistakePattern: 'Swapped sin(θ) and cos(θ) on inclined plane component',
          studentWrote: 'F_parallel = mg cos(30°) = 84.87 N',
          correctFix: 'F_parallel = mg sin(30°) = 10 × 9.8 × 0.5 = 49 N',
          whyMarksLost:
            'Force parallel to the inclined surface pulls down with mg sin(θ); mg cos(θ) is balanced by the Normal force.',
        },
      ],
    },
  ],
  simulatedMeta: {
    ocr: {
      latencyMs: 1180,
      cost: estimateTokenCost('gemini-4-carbon', 1240, 620),
    },
    graders: [
      { latencyMs: 740, cost: estimateTokenCost('claude-opus-5-6', 1100, 310) },
      { latencyMs: 890, cost: estimateTokenCost('claude-opus-5-6', 1180, 420) },
      { latencyMs: 1020, cost: estimateTokenCost('claude-opus-5-6', 2950, 460) },
    ],
  },
};
