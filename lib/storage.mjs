import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = path.join(process.cwd(), 'data');
const RUNS_FILE = path.join(DATA_DIR, 'runs.json');

function ensureDb() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(RUNS_FILE)) fs.writeFileSync(RUNS_FILE, '[]', 'utf8');
}

export function listRuns() {
  ensureDb();
  try {
    const parsed = JSON.parse(fs.readFileSync(RUNS_FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function getRun(runId) {
  return listRuns().find((r) => r.runId === runId) || null;
}

export async function saveRun(runRecord) {
  ensureDb();
  const existing = listRuns().filter((r) => r.runId !== runRecord.runId);
  const next = [runRecord, ...existing].slice(0, 30);
  fs.writeFileSync(RUNS_FILE, JSON.stringify(next, null, 2), 'utf8');

  let cloudSync = { synced: false, reason: 'Local DB only (no Supabase env configured)' };
  const supabaseUrl = (process.env.SUPABASE_URL || '').trim();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (supabaseUrl && serviceKey && runRecord.supabaseUserId && runRecord.supabaseStudentId) {
    try {
      const fe = runRecord.frontendEvaluationJson;
      const res = await fetch(`${supabaseUrl.replace(/\/$/, '')}/rest/v1/evaluations`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          Prefer: 'return=representation',
        },
        body: JSON.stringify({
          id: runRecord.runId,
          user_id: runRecord.supabaseUserId,
          student_id: runRecord.supabaseStudentId,
          title: fe.title,
          subject: fe.subject,
          score: fe.score,
          max_score: fe.maxScore,
          percentage: fe.percentage,
          file_name: runRecord.mistakesFile?.fileName || 'scanned_paper.png',
          overall_feedback: fe.overallFeedback,
          detailed_analysis: fe.detailedAnalysis,
          confirmed_strengths: fe.confirmedStrengths,
          watch_out_areas: fe.watchOutAreas,
          raw_json_result: {
            ...fe,
            mistakesFile: runRecord.mistakesFile,
            digitizedPaper: runRecord.digitizedPaper,
          },
        }),
      });
      cloudSync = res.ok
        ? { synced: true, reason: 'Synced evaluation to Supabase Postgres' }
        : { synced: false, reason: `Supabase HTTP ${res.status}` };
    } catch (err) {
      cloudSync = { synced: false, reason: err instanceof Error ? err.message : 'Sync failed' };
    }
  }

  return { run: runRecord, cloudSync };
}
