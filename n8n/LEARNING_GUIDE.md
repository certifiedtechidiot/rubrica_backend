# Rubrica n8n Pipeline — Beginner's Visual Guide

You now have a **real, local n8n instance** running on your PC with **two interconnected workflows** already imported and published:

| Workflow | URL / Trigger | What it does |
| --- | --- | --- |
| **1. Rubrica Core Grading Pipeline** | `POST http://localhost:5678/webhook/rubrica-evaluate` (plus **Execute workflow** inside the Editor) | Runs OCR (Chef #1) → crops diagrams (Python PIL) → splits `Q1..Qn` → grades each question (Chef #2) → sums marks deterministically → builds `digitizedPaper`, `mistakesFile`, and `frontendEvaluationJson`. |
| **2. Rubrica Upload Form UI** | `http://localhost:5678/form/rubrica-upload` | Easy web form where you upload a handwritten photo (or leave blank for the sample sheet), choose Sandbox (`Rs 0`) or Live AI + paste your API key, and view the formatted report page. |

---

## How to Start Anytime

Double-click or run [`start-n8n.cmd`](file:///C:/new%20projects/rubrica_backend/n8n/start-n8n.cmd):

```bat
"C:\new projects\rubrica_backend\n8n\start-n8n.cmd"
```

It automatically ensures the helper API (`http://localhost:8787`, needed for the sample PNG and Python PIL diagram cropping) is running, then starts n8n at **`http://localhost:5678`**.

---

## Step-by-Step Tour of What Each n8n Node Teaches

### Workflow 2 (`http://localhost:5678/form/rubrica-upload`) — Input UI
1. **Student Paper Upload Form (`formTrigger`)**: Creates an automatic web form with file upload, dropdowns, and password-masked API key input.
2. **Has Uploaded Photo? (`if`)**: Branches based on whether `$binary` exists.
3. **Convert Photo to Base64 (`extractFromFile`)**: Uses `binaryToPropery` to turn your uploaded PNG/JPG into base64 text so it can be sent to AI Vision models.
4. **Call Core Rubrica Pipeline (`httpRequest`)**: Calls `POST http://127.0.0.1:5678/webhook/rubrica-evaluate` and gets back the structured evaluation JSON + HTML summary.
5. **Render Grade & Mistakes Report (`form` completion)**: Displays the graded breakdown and `Mistakes of Student` card right in your browser.

### Workflow 1 (Core Pipeline) — Inside the Engine
1. **Triggers (`0A` Manual / `0B` Webhook)**:
   - Use **0A. Test Manually** inside the n8n Editor to run at `Rs 0` and click on every node to inspect exact Input vs Output JSON!
2. **Normalize & Sample Fallback (`1` → `1B` → `1C` → `1D` → `1E`)**:
   - Standardizes inputs and selects the OpenAI-compatible gateway URL (`api.aicredits.in`, Google Gemini OpenAI endpoint, OpenAI, or Anthropic).
   - If you didn't upload an image, **1C** fetches `http://127.0.0.1:8787/api/sample-sheet`.
   - **1E. Input Ready (Snapshot)** acts as a clean checkpoint after branching so downstream nodes never hit `"Node hasn't been executed"` errors.
3. **Chef #1 — Verbatim OCR & Segmentation (`2` → `2A`/`2B`)**:
   - Instructs the Vision LLM at `temperature: 0` to transcribe literally into Markdown + `$LaTeX$`, quarantine crossed-out scratch lines into `crossedOutNotes`, and return `box_2d: [ymin, xmin, ymax, xmax]` ONLY for drawings.
4. **Real Diagram Cropping (`3` → `3-If` → `3A` → `3B`)**:
   - Adds `+10%` padding around every `box_2d` so axis labels never clip, then calls `POST http://127.0.0.1:8787/api/tools/crop-diagrams` (Python Pillow) to slice cropped diagram PNGs.
5. **Split into `Q1..Qn` (`4. Split Paper`)**:
   - Breaks 1 exam JSON into **N separate n8n items** (`Q1`, `Q2`, `Q3`...) — notice n8n shows `3 items` flowing into **5A. Chef #2**, grading each question with focused rubric context instead of overloading one massive prompt!
6. **Deterministic Score & Mistakes File (`6. Deterministic Score & Mistakes File`)**:
   - Never trusts LLM arithmetic — sums marks strictly in JavaScript (`score`, `maxScore`, `percentage`) and generates:
     - `digitizedPaper` (clean Markdown + `$LaTeX$` + cropped diagram PNGs)
     - `mistakesFile` (`entries[]` with `studentWrote`, `correctFix`, `whyMarksLost`)
     - `frontendEvaluationJson` (ready for Rubrica frontend + Supabase)

---

## Testing Safely with Your Rs 100 Credits

1. Run **`Sandbox Demo (Rs 0)`** once first at `http://localhost:5678/form/rubrica-upload`, then open **Executions** in `http://localhost:5678` to watch every node light up green!
2. For your first **Live AI API** run (`Run Mode` → `Live AI API`):
   - Keep **AI Gateway** set to `AICredits Gateway` (or whichever provider holds your credits).
   - Start with lightweight vision models listed on your account (for example `gpt-4o` or flash-tier models) and test on the 1-page sample or a compressed phone photo (`< 1 MB`) before multi-page sets.
   - Compare **OCR tokens + Grader tokens** shown at the top of the report after each run!
