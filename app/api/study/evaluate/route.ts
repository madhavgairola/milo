import { NextRequest, NextResponse } from 'next/server';
import { callJsonModel } from '@/lib/aiClient';
import { getDb, readSummaryMd, saveDb, SessionReport, StudySession } from '@/lib/db';
import { updateSummaryAfterSession } from '@/lib/memory/synthesizer';

interface AiReportDraft {
  verdict: string;
  miloDebrief: string;
  conceptRadar: Array<{ concept: string; score: number }>;
  mastered: string[];
  shaky: string[];
  needsRevision: Array<{
    concept: string;
    takeaway: string;
    sourceNote?: string;
  }>;
  crossTopicConnections: Array<{
    fromTopic: string;
    toTopic: string;
    status: 'bridged' | 'missed';
    note: string;
  }>;
}

function buildDeterministicReport(session: StudySession): Omit<SessionReport, 'summaryDiff' | 'generatedAt'> {
  const stageScores: Array<{ concept: string; score: number; completed: boolean }> = session.stages.map((st) => {
    const res = session.stageResults[st.id];
    const turns = session.turns.filter((t) => t.stageId === st.id && t.speaker === 'user' && typeof t.turnScore === 'number');
    const avgTurn =
      turns.length > 0 ? Math.round(turns.reduce((a, b) => a + (b.turnScore || 0), 0) / turns.length) : null;
    const score = res?.score ?? avgTurn ?? 60;
    return {
      concept: st.concept,
      score,
      completed: Boolean(res?.completed || turns.length > 0),
    };
  });

  // For Teach Milo, incorporate checkpoint completion rate
  if (session.mode === 'teach-milo' && session.stages[0]?.checkpoints?.length) {
    const cps = session.stages[0].checkpoints;
    const clearedRatio = cps.filter((c) => c.cleared).length / cps.length;
    const baseScore = stageScores[0]?.score ?? 65;
    const combined = Math.round(baseScore * 0.5 + clearedRatio * 100 * 0.5);
    stageScores.splice(
      0,
      stageScores.length,
      ...cps.map((cp) => ({
        concept: cp.label,
        score: cp.cleared ? Math.max(82, combined) : Math.min(58, combined),
        completed: cp.cleared,
      }))
    );
  }

  const hintPenalty = Math.min(12, session.hintsUsed * 3);
  const rawAvg =
    stageScores.length > 0
      ? Math.round(stageScores.reduce((acc, s) => acc + s.score, 0) / stageScores.length)
      : 70;
  const overallScore = Math.max(15, Math.min(100, rawAvg - hintPenalty));

  const mastered = stageScores.filter((s) => s.score >= 78).map((s) => s.concept);
  const shaky = stageScores.filter((s) => s.score >= 55 && s.score < 78).map((s) => s.concept);
  const needsRevision = stageScores
    .filter((s) => s.score < 55)
    .map((s) => ({
      concept: s.concept,
      takeaway: `Review the core mechanism and trade-offs behind ${s.concept} in ${session.noteTitles[0] || 'your notes'}.`,
      sourceNote: session.noteTitles[0],
    }));

  // Ensure watchlist items appear if nothing was <55
  for (const w of session.revisionWatchlist) {
    if (!mastered.includes(w.concept) && !needsRevision.some((n) => n.concept === w.concept)) {
      needsRevision.push({
        concept: w.concept,
        takeaway: w.reason,
        sourceNote: session.noteTitles[0],
      });
    }
  }

  const bridgedStages = session.stages.filter((s) => s.bridgedFromNote);
  const crossTopicConnections = bridgedStages.map((s) => ({
    fromTopic: s.concept,
    toTopic: s.bridgedFromNote!,
    status: (session.stageResults[s.id]?.score ?? 0) >= 65 ? ('bridged' as const) : ('missed' as const),
    note: `Connected ${s.concept} with ${s.bridgedFromNote}.`,
  }));

  const verdict =
    overallScore >= 85
      ? 'High Mastery'
      : overallScore >= 70
      ? 'Solid Foundation'
      : overallScore >= 50
      ? 'Developing Understanding'
      : 'Needs Focused Review';

  return {
    sessionId: session.id,
    overallScore,
    verdict,
    miloDebrief:
      overallScore >= 78
        ? `Strong work on ${session.title}! You explained the core ideas clearly and handled follow-ups well.`
        : `Good effort on ${session.title}. Locking down the concepts flagged below will sharpen your recall significantly.`,
    conceptRadar: stageScores.slice(0, 6).map((s) => ({ concept: s.concept, score: s.score })),
    mastered,
    shaky,
    needsRevision,
    crossTopicConnections,
  };
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { sessionId } = body;

    if (!sessionId) {
      return NextResponse.json({ error: 'Missing sessionId' }, { status: 400 });
    }

    const db = getDb();
    const session = db.sessions.find((s) => s.id === sessionId);
    if (!session) {
      return NextResponse.json({ error: 'Session not found' }, { status: 404 });
    }

    // Return cached report if already evaluated
    if (session.status === 'completed' && session.report) {
      return NextResponse.json({ report: session.report, session });
    }

    const deterministic = buildDeterministicReport(session);
    const selectedNotes = db.notes.filter((n) => session.noteIds.includes(n.id));
    const summaryMd = readSummaryMd();

    const transcriptDigest = session.turns
      .map((t) => `[${t.stageId}] ${t.speaker.toUpperCase()}: ${t.text}${t.turnScore !== undefined ? ` (score:${t.turnScore})` : ''}`)
      .join('\n')
      .slice(0, 9000);

    const systemPrompt = `You are Milo's Post-Session Evaluator.
Analyze the student's actual answers, scores, hints used, and notes to write an accurate, encouraging, specific Mastery Report.
Use the deterministic baseline score (${deterministic.overallScore}%) as your anchor so scores stay fair and consistent with turn telemetry.

Return ONLY valid JSON:
{
  "verdict": "2-3 word headline e.g. Strong Conceptual Grip",
  "miloDebrief": "2 crisp, personal sentences from Milo referencing what the student nailed and what to tighten next",
  "conceptRadar": [{ "concept": "Short Name", "score": 0-100 }],
  "mastered": ["Concept 1"],
  "shaky": ["Concept 2"],
  "needsRevision": [
    { "concept": "Concept 3", "takeaway": "Crisp 1-2 line cheat-sheet takeaway straight from their notes", "sourceNote": "Note Title" }
  ],
  "crossTopicConnections": [
    { "fromTopic": "Today's Concept", "toTopic": "Earlier Note/Topic", "status": "bridged | missed", "note": "1 sentence on the connection" }
  ]
}`;

    const userPrompt = `Session: ${session.title} (Mode: ${session.mode}, Hints Used: ${session.hintsUsed})
Deterministic Stage Scores: ${JSON.stringify(deterministic.conceptRadar)}
Notes Studied: ${selectedNotes.map((n) => `${n.title}: ${n.summary}`).join('\n')}
Global summary.md:\n${summaryMd.slice(0, 2000)}

Transcript:\n${transcriptDigest}`;

    const aiDraft = await callJsonModel<AiReportDraft>(
      systemPrompt,
      userPrompt,
      {
        verdict: deterministic.verdict,
        miloDebrief: deterministic.miloDebrief,
        conceptRadar: deterministic.conceptRadar,
        mastered: deterministic.mastered,
        shaky: deterministic.shaky,
        needsRevision: deterministic.needsRevision,
        crossTopicConnections: deterministic.crossTopicConnections,
      },
      undefined,
      0.25
    );

    const reportBase: SessionReport = {
      sessionId: session.id,
      overallScore: deterministic.overallScore,
      verdict: aiDraft.verdict || deterministic.verdict,
      miloDebrief: aiDraft.miloDebrief || deterministic.miloDebrief,
      conceptRadar:
        Array.isArray(aiDraft.conceptRadar) && aiDraft.conceptRadar.length >= 2
          ? aiDraft.conceptRadar.slice(0, 6).map((c) => ({
              concept: String(c.concept).slice(0, 28),
              score: Math.max(0, Math.min(100, Math.round(Number(c.score) || 60))),
            }))
          : deterministic.conceptRadar,
      mastered: Array.isArray(aiDraft.mastered) ? aiDraft.mastered.map(String) : deterministic.mastered,
      shaky: Array.isArray(aiDraft.shaky) ? aiDraft.shaky.map(String) : deterministic.shaky,
      needsRevision: Array.isArray(aiDraft.needsRevision)
        ? aiDraft.needsRevision.map((r) => ({
            concept: String(r.concept),
            takeaway: String(r.takeaway),
            sourceNote: r.sourceNote ? String(r.sourceNote) : session.noteTitles[0],
          }))
        : deterministic.needsRevision,
      crossTopicConnections: Array.isArray(aiDraft.crossTopicConnections)
        ? aiDraft.crossTopicConnections.map((c) => ({
            fromTopic: String(c.fromTopic),
            toTopic: String(c.toTopic),
            status: c.status === 'missed' ? 'missed' : 'bridged',
            note: String(c.note),
          }))
        : deterministic.crossTopicConnections,
      summaryDiff: { added: [], updated: [] },
      generatedAt: new Date().toISOString(),
    };

    session.status = 'completed';
    session.progressPercent = 100;
    session.completedAt = new Date().toISOString();

    // Close the loop: update summary.md & capture exact diff
    const { diff } = await updateSummaryAfterSession(db, session, reportBase);
    reportBase.summaryDiff = diff;
    session.report = reportBase;

    saveDb(db);

    return NextResponse.json({ report: reportBase, session });
  } catch (err: any) {
    console.error('[api/study/evaluate]', err);
    return NextResponse.json({ error: err?.message || 'Failed to evaluate session' }, { status: 500 });
  }
}
