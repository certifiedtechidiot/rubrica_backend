# Rubrica Backend — Visual Pipeline Lab & n8n Orchestrator

Zero-dependency Node.js backend + **Live Visual Pipeline Explorer** for Rubrica's 2-stage AI grading architecture (`OCR + Question Segmentation -> Diagram Cropping -> Parallel Per-Question Grading -> Deterministic Score + Mistakes JSON -> DB`) plus a ready-to-import **n8n workflow**.

Designed so you can **watch every step happen live from uploaded paper to final frontend JSON** without needing to read code.

---

## Quick Start (1 Command, Zero Installs Required)

Requires **Node.js 18+** (or **Bun**).

```bash
node server.mjs
```

Then open **http://localhost:8787** in your browser.

---

## Two Ways to Test Inside the Live UI

1. **Instant Sandbox Mode (Zero API Keys Required):**
   Click **Load Sample Exam** → **Run Pipeline Live**. Watch a realistic 3-question handwritten Physics & Math exam (complete with crossed-out rough work, a sign error, and a drawn inclined-plane diagram) move step-by-step from raw scan → OCR transcript → cropped diagram → parallel Q1/Q2/Q3 grading → Mistakes File → saved DB JSON.
2. **Real Live AI Mode:**
   Upload any real student answer photo/PDF (and optional Question Paper / Answer Key), switch the top bar to **Real AI API**, enter your **Gemini**, **OpenAI**, **Anthropic**, or **AICredits** key (or put it in `.env`), and run the actual live API calls.

---

## Environment Variables (Optional — for `.env` on Server)

Copy `.env.example` to `.env` if you want server-side keys stored safely outside the browser:

```env
PORT=8787
AI_PROVIDER=gemini
OCR_MODEL=gemini-4-carbon
GRADER_MODEL=claude-opus-5-6
GEMINI_API_KEY=
ANTHROPIC_API_KEY=
OPENAI_API_KEY=
AICREDITS_API_KEY=
MISTRAL_API_KEY=
SUPABASE_URL=
SUPABASE_SERVICE_ROLE_KEY=
```

---

## Included Files

- `server.mjs` — Zero-dependency HTTP backend (`POST /api/pipeline/ocr`, `POST /api/pipeline/grade-segments`, `POST /api/pipeline/run`, `GET /api/runs`, `GET /api/samples`, `GET /api/sample-sheet`, `POST /api/tools/crop-diagrams`, `GET /api/n8n-workflow`)
- `lib/ai-providers.mjs` — Real adapters for Google Gemini, Anthropic Claude, OpenAI, AICredits Gateway (`api.aicredits.in`), and Mistral OCR
- `lib/pipeline.mjs` — System prompts, padding/bounding-box expansion (`+10%`), deterministic score summation, Mistake-with-Example builder, and built-in sandbox simulation
- `lib/storage.mjs` — Local JSON database (`data/runs.json`) + optional Supabase Postgres persistence
- `scripts/image_tools.py` — Pure Pillow helper for generating `public/sample-sheet.png` and cropping student diagrams from normalized `box_2d` coordinates
- `scripts/build_n8n_workflow.py` — Generates both clean n8n v2 workflows inside `n8n/`
- `n8n/rubrica-ocr-grade-workflow.json` — Core **n8n workflow** (`Manual Test` + `Webhook POST /webhook/rubrica-evaluate` → Normalize/Sample Fallback → Live AI vs Sandbox `If` → Chef #1 OCR → PIL Diagram Crop → Split `Q1..Qn` → Per-Question Chef #2 Grader → Deterministic JS Score + `mistakesFile` + `digitizedPaper` JSON)
- `n8n/rubrica-form-upload-workflow.json` — Companion **n8n Upload Form UI** (`http://localhost:5678/form/rubrica-upload`) with photo upload, gateway/model selector, and HTML graded report screen
- `n8n/start-n8n.cmd` & `n8n/LEARNING_GUIDE.md` — One-click local launcher and beginner walkthrough for learning every node safely using Sandbox (`Rs 0`) before live API runs
