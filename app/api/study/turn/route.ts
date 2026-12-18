import { NextRequest, NextResponse } from 'next/server';
import { callJsonModel } from '@/lib/aiClient';
import {
  getDb,
  LivePulse,
  MiloMood,
  readSummaryMd,
  saveDb,
  StudySession,
} from '@/lib/db';
import { buildLearnerKnowledgeBase } from '@/lib/memory/knowledgeBase';

interface TurnAiEval {
  turnScore: number;
  depthLabel: 'Strong' | 'Partial' | 'Vague' | 'Incorrect';
  miloMood: MiloMood;
  feedback: string;
  followUpQuestion?: string;
  stageComplete: boolean;
  checkpointsCleared?: string[];
  revisionFlag?: string | null;
}

interface HintAiRes {
  hint: string;
}

function computeSessionPulse(session: StudySession): LivePulse {
  const scores: number[] = [];
  for (const res of Object.values(session.stageResults)) {
    if (typeof res.score === 'number') scores.push(res.score);
  }
  for (const t of session.turns) {
    if (t.speaker === 'user' && typeof t.turnScore === 'number') {
      scores.push(t.turnScore);
    }
  }
  if (scores.length === 0) return 'Steady';
  const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
  if (avg >= 78) return 'Crushing It';
  if (avg >= 55) return 'Steady';
  return 'Needs Polish';
}

function computeProgressPercent(session: StudySession): number {
  if (session.stages.length === 0) return 0;
  if (session.mode === 'teach-milo') {
    const cps = session.stages[0]?.checkpoints || [];
    if (cps.length > 0) {
      const cleared = cps.filter((c) => c.cleared).length;
      return Math.round((cleared / cps.length) * 100);
    }
  }
  const completedCount = Object.values(session.stageResults).filter((r) => r.completed).length;
  return Math.min(100, Math.round((completedCount / session.stages.length) * 100));
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { sessionId, stageId, action = 'answer', answerText, selectedOptionIndex, diagramSummary } = body;

    if (!sessionId) {
      return NextResponse.json({ error: 'Missing sessionId' }, { status: 400 });
    }

    const db = getDb();
    const session = db.sessions.find((s) => s.id === sessionId);
    if (!session) {
      return NextResponse.json({ error: 'Session not found' }, { status: 404 });
    }

    const activeStage =
      session.stages.find((st) => st.id === stageId) ||
      session.stages[session.currentStageIndex] ||
      session.stages[0];

    const selectedNotes = db.notes.filter((n) => session.noteIds.includes(n.id));
    const summaryMd = readSummaryMd();

    // 0. SCREEN BUDDY DYNAMIC MCQ ANSWER
    if (action === 'screen-mcq-answer' && typeof selectedOptionIndex === 'number') {
      const correctIdx = Number(body?.correctOptionIndex ?? 0);
      const isCorrect = selectedOptionIndex === correctIdx;
      const options: string[] = Array.isArray(body?.options) ? body.options.map(String) : [];
      const chosenText = options[selectedOptionIndex] || `Option ${selectedOptionIndex + 1}`;
      const concept = String(body?.concept || activeStage.concept);
      const explanation = String(body?.explanation || '');
      const score = isCorrect ? 95 : 35;
      const feedback = isCorrect
        ? `Spot on! ${explanation}`.trim()
        : `Not quite — it's "${options[correctIdx] || ''}". ${explanation}`.trim();

      session.turns.push(
        {
          id: `turn_scr_u_${Date.now()}`,
          stageId: activeStage.id,
          speaker: 'user',
          text: `[Screen Quiz] ${chosenText}`,
          timestamp: new Date().toISOString(),
          turnScore: score,
          depthLabel: isCorrect ? 'Strong' : 'Incorrect',
        },
        {
          id: `turn_scr_m_${Date.now() + 1}`,
          stageId: activeStage.id,
          speaker: 'milo',
          text: feedback,
          timestamp: new Date().toISOString(),
          feedback,
        }
      );

      const prevScore = session.stageResults[activeStage.id]?.score;
      session.stageResults[activeStage.id] = {
        score: typeof prevScore === 'number' ? Math.round((prevScore + score) / 2) : score,
        completed: true,
        selectedOption: selectedOptionIndex,
        feedback,
      };

      if (!isCorrect && !session.revisionWatchlist.some((r) => r.concept === concept)) {
        session.revisionWatchlist.push({
          concept,
          reason: 'Missed live screen quiz',
        });
      }

      session.miloMood = isCorrect ? 'impressed' : 'skeptical';
      session.progressPercent = Math.min(100, Math.max(session.progressPercent + 25, 25));
      session.livePulse = computeSessionPulse(session);
      saveDb(db);

      return NextResponse.json({
        isCorrect,
        correctOptionIndex: correctIdx,
        feedback,
        turnScore: score,
        session,
      });
    }

    // 1. HINT REQUEST
    if (action === 'hint') {
      session.hintsUsed += 1;
      session.miloMood = 'curious';

      const kb = buildLearnerKnowledgeBase(selectedNotes, summaryMd, db.weakSpots, session.mode);
      const hintRes = await callJsonModel<HintAiRes>(
        `You are Milo, a supportive study partner. Give a crisp 1-2 sentence hint for the current challenge without revealing the full answer.`,
        `${kb}\n\nCurrent Stage (${activeStage.concept}): ${activeStage.prompt}\nReturn JSON: { "hint": "..." }`,
        {
          hint: `Think back to how ${activeStage.concept} works in "${session.noteTitles[0] || 'your notes'}"—focus on the cause-and-effect relationship.`,
        },
        undefined,
        0.3
      );

      session.turns.push({
        id: `turn_hint_${Date.now()}`,
        stageId: activeStage.id,
        speaker: 'milo',
        text: `Hint: ${hintRes.hint}`,
        timestamp: new Date().toISOString(),
      });

      // Gently note concept in revisionWatchlist if hint was needed
      if (!session.revisionWatchlist.some((r) => r.concept === activeStage.concept)) {
        session.revisionWatchlist.push({
          concept: activeStage.concept,
          reason: 'Used a hint during session',
        });
      }

      saveDb(db);
      return NextResponse.json({
        hint: hintRes.hint,
        session,
      });
    }

    // 2. ADVANCE / SKIP STAGE
    if (action === 'advance' || action === 'skip') {
      if (action === 'skip' && !session.stageResults[activeStage.id]?.completed) {
        session.stageResults[activeStage.id] = {
          score: 35,
          completed: true,
          feedback: 'Skipped — flagged for revision.',
        };
        if (!session.revisionWatchlist.some((r) => r.concept === activeStage.concept)) {
          session.revisionWatchlist.push({
            concept: activeStage.concept,
            reason: 'Skipped stage',
          });
        }
      }

      const nextIdx = Math.min(session.stages.length - 1, session.currentStageIndex + 1);
      const isAtEnd = session.currentStageIndex >= session.stages.length - 1;
      session.currentStageIndex = nextIdx;
      session.progressPercent = computeProgressPercent(session);
      session.livePulse = computeSessionPulse(session);
      session.miloMood = session.mode === 'teach-milo' ? 'curious' : 'listening';

      if (!isAtEnd) {
        const nextStage = session.stages[nextIdx];
        const alreadyPrompted = session.turns.some(
          (t) => t.stageId === nextStage.id && t.speaker === 'milo'
        );
        if (!alreadyPrompted) {
          session.turns.push({
            id: `turn_stage_${Date.now()}`,
            stageId: nextStage.id,
            speaker: 'milo',
            text: nextStage.prompt,
            timestamp: new Date().toISOString(),
          });
        }
      }

      saveDb(db);
      return NextResponse.json({
        isAtEnd,
        session,
      });
    }

    // 3. MCQ SUBMISSION (Deterministic Exact Check)
    if (activeStage.type === 'mcq' && typeof selectedOptionIndex === 'number') {
      const correctIdx = activeStage.correctOptionIndex ?? 0;
      const isCorrect = selectedOptionIndex === correctIdx;
      const chosenText = activeStage.mcqOptions?.[selectedOptionIndex] || `Option ${selectedOptionIndex + 1}`;
      const score = isCorrect ? 95 : 30;
      const feedback = isCorrect
        ? `Spot on! ${activeStage.explanation || ''}`.trim()
        : `Not quite — the right choice is "${activeStage.mcqOptions?.[correctIdx]}". ${activeStage.explanation || ''}`.trim();

      session.turns.push(
        {
          id: `turn_u_${Date.now()}`,
          stageId: activeStage.id,
          speaker: 'user',
          text: chosenText,
          timestamp: new Date().toISOString(),
          turnScore: score,
          depthLabel: isCorrect ? 'Strong' : 'Incorrect',
        },
        {
          id: `turn_m_${Date.now() + 1}`,
          stageId: activeStage.id,
          speaker: 'milo',
          text: feedback,
          timestamp: new Date().toISOString(),
          feedback,
        }
      );

      session.stageResults[activeStage.id] = {
        score,
        completed: true,
        selectedOption: selectedOptionIndex,
        feedback,
      };

      if (!isCorrect && !session.revisionWatchlist.some((r) => r.concept === activeStage.concept)) {
        session.revisionWatchlist.push({
          concept: activeStage.concept,
          reason: 'Missed MCQ check',
        });
      }

      session.miloMood = isCorrect ? 'impressed' : 'skeptical';
      session.progressPercent = computeProgressPercent(session);
      session.livePulse = computeSessionPulse(session);
      saveDb(db);

      return NextResponse.json({
        isCorrect,
        correctOptionIndex: correctIdx,
        feedback,
        turnScore: score,
        session,
      });
    }

    // 4. OPEN-ENDED ANSWER (Text or Live Voice Transcript -> Deterministic Scoring Brain)
    const cleanAnswer = String(answerText || '').trim();
    if (!cleanAnswer) {
      return NextResponse.json({ error: 'Answer text is empty' }, { status: 400 });
    }

    const kb = buildLearnerKnowledgeBase(selectedNotes, summaryMd, db.weakSpots, session.mode);
    const stageHistory = session.turns
      .filter((t) => t.stageId === activeStage.id)
      .slice(-6)
      .map((t) => `${t.speaker.toUpperCase()}: ${t.text}`)
      .join('\n');

    const checkpointInstruction =
      activeStage.type === 'teach' && activeStage.checkpoints
        ? `\nTeach Milo Checkpoints (return exact IDs of checkpoints clearly explained so far in "checkpointsCleared"):
${activeStage.checkpoints.map((c) => `- ${c.id}: "${c.label}" (already cleared: ${c.cleared})`).join('\n')}`
        : '';

    const systemPrompt = `You are Milo's Deterministic Scoring Brain. Evaluate the student's latest response objectively against their notes and rubric.
Do NOT reward vague hand-waving ("it makes it better", "it just scales"). Require actual mechanism/reasoning.

ANTI-SPOILER GUARDRAIL (CRITICAL):
- NEVER reveal the correct option or give away the full answer when evaluating an unanswered question.
- If the student says "tell me the answer", "just tell me", "which option is right?", or "I give up", set "stageComplete": false, "turnScore": 20, "depthLabel": "Vague", playfully refuse to hand over the answer, and ask ONE smaller guiding follow-up question instead.

${kb}

Stage Type: ${activeStage.type}
Concept Tested: ${activeStage.concept}
Rubric Points: ${activeStage.rubricPoints.join('; ')}
${checkpointInstruction}
${diagramSummary ? `\nCurrent Whiteboard Diagram State:\n${diagramSummary}` : ''}

Return ONLY valid JSON:
{
  "turnScore": 0-100,
  "depthLabel": "Strong | Partial | Vague | Incorrect",
  "miloMood": "impressed | curious | skeptical | thinking",
  "feedback": "1-2 crisp sentences reacting to what the student said (and what was accurate or missing)",
  "followUpQuestion": "If Partial/Vague/Incorrect or Teach Milo checkpoints remain, ask 1 sharp follow-up question; otherwise empty string",
  "stageComplete": true or false,
  "checkpointsCleared": ["cp_1"],
  "revisionFlag": "Short reason if concept needs revision, else null"
}`;

    const userPrompt = `Recent Stage Dialogue:\n${stageHistory}\n\nLatest Student Answer:\n"${cleanAnswer}"`;

    const wordCount = cleanAnswer.split(/\s+/).length;
    const heuristicStrong = wordCount >= 14;
    const fallbackEval: TurnAiEval = {
      turnScore: heuristicStrong ? 80 : 52,
      depthLabel: heuristicStrong ? 'Strong' : 'Partial',
      miloMood: heuristicStrong ? 'impressed' : 'curious',
      feedback: heuristicStrong
        ? `Nice explanation covering ${activeStage.concept}!`
        : `You're on the right track, though that's a bit brief—can you unpack the exact mechanism behind ${activeStage.concept}?`,
      followUpQuestion: heuristicStrong ? '' : `Specifically, why does ${activeStage.concept} behave that way?`,
      stageComplete: heuristicStrong,
      checkpointsCleared:
        activeStage.type === 'teach' && activeStage.checkpoints && heuristicStrong
          ? [activeStage.checkpoints.find((c) => !c.cleared)?.id].filter(Boolean) as string[]
          : [],
      revisionFlag: heuristicStrong ? null : `Deepen explanation of ${activeStage.concept}`,
    };

    const evalRes = await callJsonModel<TurnAiEval>(systemPrompt, userPrompt, fallbackEval, undefined, 0.2);

    const safeScore = Math.max(0, Math.min(100, Math.round(Number(evalRes.turnScore ?? fallbackEval.turnScore))));
    const depthLabel = ['Strong', 'Partial', 'Vague', 'Incorrect'].includes(evalRes.depthLabel)
      ? evalRes.depthLabel
      : safeScore >= 75
      ? 'Strong'
      : safeScore >= 50
      ? 'Partial'
      : 'Vague';

    const miloReplyText = [evalRes.feedback, evalRes.followUpQuestion].filter(Boolean).join(' ').trim();

    session.turns.push(
      {
        id: `turn_u_${Date.now()}`,
        stageId: activeStage.id,
        speaker: 'user',
        text: cleanAnswer,
        timestamp: new Date().toISOString(),
        turnScore: safeScore,
        depthLabel,
        feedback: evalRes.feedback,
      },
      {
        id: `turn_m_${Date.now() + 1}`,
        stageId: activeStage.id,
        speaker: 'milo',
        text: miloReplyText || evalRes.feedback,
        timestamp: new Date().toISOString(),
      }
    );

    // Update Teach Milo checkpoints if cleared
    if (activeStage.type === 'teach' && activeStage.checkpoints && Array.isArray(evalRes.checkpointsCleared)) {
      const clearedSet = new Set(evalRes.checkpointsCleared);
      activeStage.checkpoints = activeStage.checkpoints.map((cp) =>
        clearedSet.has(cp.id) || clearedSet.has(cp.label) ? { ...cp, cleared: true } : cp
      );
    }

    const allTeachCleared =
      activeStage.type === 'teach' &&
      activeStage.checkpoints &&
      activeStage.checkpoints.length > 0 &&
      activeStage.checkpoints.every((cp) => cp.cleared);

    const prevStageScore = session.stageResults[activeStage.id]?.score;
    const blendedStageScore =
      typeof prevStageScore === 'number' ? Math.round(prevStageScore * 0.4 + safeScore * 0.6) : safeScore;

    const isMcqUnanswered =
      activeStage.type === 'mcq' && !session.stageResults[activeStage.id]?.completed;

    const isStageDone = isMcqUnanswered
      ? false
      : activeStage.type === 'teach'
      ? Boolean(allTeachCleared || evalRes.stageComplete)
      : Boolean(evalRes.stageComplete || depthLabel === 'Strong' || session.turns.filter((t) => t.stageId === activeStage.id && t.speaker === 'user').length >= 3);

    session.stageResults[activeStage.id] = {
      ...session.stageResults[activeStage.id],
      score: blendedStageScore,
      completed: isStageDone,
      feedback: evalRes.feedback,
    };

    if (evalRes.revisionFlag && !session.revisionWatchlist.some((r) => r.concept === activeStage.concept)) {
      session.revisionWatchlist.push({
        concept: activeStage.concept,
        reason: evalRes.revisionFlag,
      });
    }

    session.miloMood = evalRes.miloMood || (safeScore >= 75 ? 'impressed' : 'curious');
    session.progressPercent = computeProgressPercent(session);
    session.livePulse = computeSessionPulse(session);

    saveDb(db);

    return NextResponse.json({
      evaluation: {
        ...evalRes,
        turnScore: safeScore,
        depthLabel,
        stageComplete: isStageDone,
      },
      miloReply: miloReplyText,
      session,
    });
  } catch (err: any) {
    console.error('[api/study/turn]', err);
    return NextResponse.json({ error: err?.message || 'Turn evaluation failed' }, { status: 500 });
  }
}
