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

interface DeterministicReportResult
  extends Omit<SessionReport, 'summaryDiff' | 'generatedAt'> {
  attemptedCount: number;
  totalStages: number;
}

function buildDeterministicReport(session: StudySession): DeterministicReportResult {
  const stageScores: Array<{
    concept: string;
    score: number;
    completed: boolean;
    attempted: boolean;
    skipped: boolean;
  }> = session.stages.map((st) => {
    const res = session.stageResults[st.id];
    const turns = session.turns.filter(
      (t) => t.stageId === st.id && t.speaker === 'user' && typeof t.turnScore === 'number'
    );
    const avgTurn =
      turns.length > 0
        ? Math.round(turns.reduce((a, b) => a + (b.turnScore || 0), 0) / turns.length)
        : null;
    const skipped = Boolean(res?.feedback?.toLowerCase().startsWith('skipped'));
    const attempted = Boolean(
      !skipped && (turns.length > 0 || (res && typeof res.selectedOption === 'number'))
    );
    const score = !attempted || skipped ? 0 : (res?.score ?? avgTurn ?? 0);
    return {
      concept: st.concept,
      score,
      completed: Boolean(res?.completed || turns.length > 0),
      attempted,
      skipped,
    };
  });

  // For Teach Milo, incorporate checkpoint completion rate
  if (session.mode === 'teach-milo' && session.stages[0]?.checkpoints?.length) {
    const cps = session.stages[0].checkpoints;
    const clearedCount = cps.filter((c) => c.cleared).length;
    const clearedRatio = clearedCount / cps.length;
    const baseAttempted = stageScores[0]?.attempted ?? false;
    const baseScore = stageScores[0]?.score ?? 0;
    const combined = Math.round(baseScore * 0.5 + clearedRatio * 100 * 0.5);
    stageScores.splice(
      0,
      stageScores.length,
      ...cps.map((cp) => ({
        concept: cp.label,
        score:
          clearedCount === 0 && !baseAttempted
            ? 0
            : cp.cleared
            ? Math.max(82, combined)
            : Math.min(45, combined),
        completed: cp.cleared,
        attempted: cp.cleared || baseAttempted,
        skipped: !cp.cleared && !baseAttempted,
      }))
    );
  }

  const totalStages = stageScores.length;
  const attemptedCount = stageScores.filter((s) => s.attempted && !s.skipped).length;

  const hintPenalty = Math.min(12, session.hintsUsed * 3);
  const rawAvg =
    totalStages > 0
      ? Math.round(stageScores.reduce((acc, s) => acc + s.score, 0) / totalStages)
      : 0;
  const overallScore = Math.max(0, Math.min(100, rawAvg - hintPenalty));

  const mastered = stageScores
    .filter((s) => s.attempted && !s.skipped && s.score >= 78)
    .map((s) => s.concept);
  const shaky = stageScores
    .filter((s) => s.attempted && !s.skipped && s.score >= 55 && s.score < 78)
    .map((s) => s.concept);
  const needsRevision = stageScores
    .filter((s) => !s.attempted || s.skipped || s.score < 55)
    .map((s) => ({
      concept: s.concept,
      takeaway:
        !s.attempted || s.skipped
          ? `Skipped/unanswered — review the core mechanism behind ${s.concept} in ${session.noteTitles[0] || 'your notes'}.`
          : `Review the core mechanism and trade-offs behind ${s.concept} in ${session.noteTitles[0] || 'your notes'}.`,
      sourceNote: session.noteTitles[0],
    }));

  // Ensure watchlist items appear if not already mastered or flagged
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
  const crossTopicConnections = bridgedStages.map((s) => {
    const match = stageScores.find((sc) => sc.concept === s.concept);
    const isBridged = Boolean(match && match.attempted && !match.skipped && match.score >= 65);
    return {
      fromTopic: s.concept,
      toTopic: s.bridgedFromNote!,
      status: isBridged ? ('bridged' as const) : ('missed' as const),
      note: isBridged
        ? `Connected ${s.concept} with ${s.bridgedFromNote}.`
        : `Missed the connection between ${s.concept} and ${s.bridgedFromNote}.`,
    };
  });

  const verdict =
    attemptedCount === 0
      ? 'Not Attempted'
      : overallScore >= 85
      ? 'High Mastery'
      : overallScore >= 70
      ? 'Solid Foundation'
      : overallScore >= 50
      ? 'Developing Understanding'
      : 'Needs Focused Review';

  const miloDebrief =
    attemptedCount === 0
      ? 'You ended the session before answering any questions, so every topic here has been flagged for revision on your map.'
      : overallScore < 40 && attemptedCount < totalStages
      ? `You only got through ${attemptedCount} of ${totalStages} stages, so the missed and skipped topics are flagged for your next drill.`
      : overallScore >= 78
      ? `Strong work on ${session.title}! You explained the core ideas clearly and handled follow-ups well.`
      : `Good effort on ${session.title}. Locking down the concepts flagged below will sharpen your recall significantly.`;

  return {
    sessionId: session.id,
    overallScore,
    verdict,
    miloDebrief,
    conceptRadar: stageScores.slice(0, 6).map((s) => ({ concept: s.concept, score: s.score })),
    mastered,
    shaky,
    needsRevision,
    crossTopicConnections,
    attemptedCount,
    totalStages,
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
Analyze the student's actual answers, scores, hints used, and notes to write an accurate, honest, specific Mastery Report.
STRICT GROUNDING RULE (CRITICAL):
- Use the deterministic baseline score (${deterministic.overallScore}%) and deterministic concept lists as absolute truth.
- NEVER praise, compliment, or claim mastery for unanswered or skipped concepts.
- If stages were skipped or unanswered, explicitly reflect that honestly in "miloDebrief" without inventing fake student progress.
- Keep your "needsRevision" takeaway text crisp and grounded in the student's notes.

Return ONLY valid JSON:
{
  "verdict": "2-3 word headline matching the score",
  "miloDebrief": "2 crisp, honest sentences from Milo referencing only what was actually answered and what was missed/skipped",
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
Attempted Stages: ${deterministic.attemptedCount}/${deterministic.totalStages}
Deterministic Overall Score: ${deterministic.overallScore}%
Deterministic Stage Scores: ${JSON.stringify(deterministic.conceptRadar)}
Deterministic Mastered: ${JSON.stringify(deterministic.mastered)}
Deterministic Shaky: ${JSON.stringify(deterministic.shaky)}
Deterministic Needs Revision: ${JSON.stringify(deterministic.needsRevision.map((r) => r.concept))}
Notes Studied: ${selectedNotes.map((n) => `${n.title}: ${n.summary}`).join('\n')}
Global summary.md:\n${summaryMd.slice(0, 2000)}

Transcript:\n${transcriptDigest}`;

    const aiDraft =
      deterministic.attemptedCount === 0
        ? null
        : await callJsonModel<AiReportDraft>(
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
            0.2
          );

    const aiTakeawayByConcept = new Map<string, { takeaway: string; sourceNote?: string }>();
    if (aiDraft && Array.isArray(aiDraft.needsRevision)) {
      for (const item of aiDraft.needsRevision) {
        const key = String(item.concept || '').toLowerCase().trim();
        if (key && item.takeaway) {
          aiTakeawayByConcept.set(key, {
            takeaway: String(item.takeaway),
            sourceNote: item.sourceNote ? String(item.sourceNote) : undefined,
          });
        }
      }
    }

    const reportBase: SessionReport = {
      sessionId: session.id,
      overallScore: deterministic.overallScore,
      verdict:
        deterministic.attemptedCount === 0
          ? deterministic.verdict
          : aiDraft?.verdict || deterministic.verdict,
      miloDebrief:
        deterministic.attemptedCount === 0
          ? deterministic.miloDebrief
          : aiDraft?.miloDebrief || deterministic.miloDebrief,
      conceptRadar: deterministic.conceptRadar,
      mastered: deterministic.mastered,
      shaky: deterministic.shaky,
      needsRevision: deterministic.needsRevision.map((r) => {
        const key = r.concept.toLowerCase().trim();
        const match = aiTakeawayByConcept.get(key);
        return {
          concept: r.concept,
          takeaway: match?.takeaway || r.takeaway,
          sourceNote: match?.sourceNote || r.sourceNote || session.noteTitles[0],
        };
      }),
      crossTopicConnections: deterministic.crossTopicConnections,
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
