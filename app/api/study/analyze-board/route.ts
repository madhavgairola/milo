import { NextRequest, NextResponse } from 'next/server';
import { AgoraClient, Area } from 'agora-agents';
import { callJsonModel } from '@/lib/aiClient';
import { BoardRepairSpec, getDb, MiloMood, readSummaryMd, saveDb } from '@/lib/db';
import { buildLearnerKnowledgeBase } from '@/lib/memory/knowledgeBase';

interface BoardVisionEval {
  boardObservation: string;
  turnScore: number;
  depthLabel: 'Strong' | 'Partial' | 'Vague' | 'Incorrect';
  miloMood: MiloMood;
  feedback: string;
  followUpQuestion?: string;
  checkpointsCleared?: string[];
  revisionFlag?: string | null;
  boardRepair?: BoardRepairSpec | null;
}

function buildFallbackBoardRepair(concept: string, rubricPoints: string[]): BoardRepairSpec {
  const step1 = rubricPoints[0] || `Input to ${concept}`;
  const step2 = concept.slice(0, 28);
  const step3 = rubricPoints[1] || 'Output / Impact';
  return {
    summary: `Key missing link in ${concept}`,
    nodes: [
      { id: 'r1', label: step1.slice(0, 26), sublabel: 'Setup', tone: 'emerald' },
      { id: 'r2', label: step2, sublabel: 'Missing step', tone: 'amber' },
      { id: 'r3', label: step3.slice(0, 26), sublabel: 'Outcome', tone: 'emerald' },
    ],
    edges: [
      { from: 'r1', to: 'r2', label: 'drives' },
      { from: 'r2', to: 'r3', label: 'produces' },
    ],
  };
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { sessionId, stageId, diagramSummary, imageBase64, userNote, agentId, requestRepair } = body;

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
    const kb = buildLearnerKnowledgeBase(selectedNotes, summaryMd, db.weakSpots, session.mode);

    const checkpointInstruction =
      activeStage.type === 'teach' && activeStage.checkpoints
        ? `\nTeach Milo Checkpoints (return cleared IDs in "checkpointsCleared"):
${activeStage.checkpoints.map((c) => `- ${c.id}: "${c.label}" (cleared: ${c.cleared})`).join('\n')}`
        : '';

    const systemPrompt = `You are Milo's Multimodal Whiteboard Evaluator (Gemini Vision + Scoring Brain).
The student drew a diagram on Excalidraw to explain "${activeStage.concept}".
Inspect the whiteboard image (if attached) AND the element summary below, then evaluate how accurately and clearly it explains the concept from their notes.

${kb}
${checkpointInstruction}

Return ONLY valid JSON:
{
  "boardObservation": "1 sentence describing specifically what boxes, arrows, labels, or equations you see on their whiteboard",
  "turnScore": 0-100,
  "depthLabel": "Strong | Partial | Vague | Incorrect",
  "miloMood": "impressed | curious | skeptical",
  "feedback": "1-2 sentences reacting to their diagram (praise accurate links, point out missing components)",
  "followUpQuestion": "1 targeted question about their diagram (or empty string if complete)",
  "checkpointsCleared": ["cp_1"],
  "revisionFlag": "Short reason if diagram shows a misconception or gap, else null",
  "boardRepair": {
    "summary": "Short 4-7 word description of the missing link Milo wants to draw",
    "nodes": [
      { "id": "r1", "label": "Short Box Label (2-4 words)", "sublabel": "Optional micro-note", "tone": "amber | emerald | rose" }
    ],
    "edges": [
      { "from": "r1", "to": "r2", "label": "2-word arrow label" }
    ]
  }
}
NOTE ON "boardRepair": ${
      requestRepair
        ? 'The student explicitly asked Milo to draw the missing link on their board. You MUST return a crisp 2-4 node "boardRepair" diagram showing the exact missing mechanism/connection from their notes.'
        : 'If turnScore < 85 or the diagram omits an important step from their notes, return a crisp 2-4 node "boardRepair" showing the missing link; if their diagram is already complete (>=85), set "boardRepair": null.'
    }`;

    const userPrompt = `Stage Prompt: ${activeStage.prompt}
${userNote ? `Student's Accompanying Explanation: "${userNote}"` : ''}
Excalidraw Element Summary:\n${diagramSummary || '(Freehand sketch / no text elements extracted)'}`;

    const hasDrawing = Boolean(imageBase64 || (diagramSummary && diagramSummary.trim().length > 10));
    const fallbackRepair = buildFallbackBoardRepair(activeStage.concept, activeStage.rubricPoints);
    const fallback: BoardVisionEval = {
      boardObservation: hasDrawing
        ? 'I see your sketched components and connections on the board.'
        : 'The whiteboard still looks mostly blank.',
      turnScore: hasDrawing ? 76 : 30,
      depthLabel: hasDrawing ? 'Partial' : 'Vague',
      miloMood: hasDrawing ? 'curious' : 'skeptical',
      feedback: hasDrawing
        ? `Good start mapping out ${activeStage.concept} visually!`
        : 'Try sketching the key components and arrows on the canvas first so we can trace the flow together.',
      followUpQuestion: hasDrawing
        ? `Can you walk me through the main transformation between those components?`
        : 'What is the very first block you would put on the board?',
      checkpointsCleared: [],
      revisionFlag: hasDrawing ? null : `Visualizing ${activeStage.concept}`,
      boardRepair: fallbackRepair,
    };

    const evalRes = await callJsonModel<BoardVisionEval>(
      systemPrompt,
      userPrompt,
      fallback,
      imageBase64 || undefined,
      0.25
    );

    const safeScore = Math.max(0, Math.min(100, Math.round(Number(evalRes.turnScore ?? fallback.turnScore))));
    const miloReply = [evalRes.boardObservation, evalRes.feedback, evalRes.followUpQuestion]
      .filter(Boolean)
      .join(' ')
      .trim();

    session.turns.push(
      {
        id: `turn_board_u_${Date.now()}`,
        stageId: activeStage.id,
        speaker: 'user',
        text: userNote ? `[Whiteboard Check] ${userNote}` : '[Submitted Whiteboard Snapshot]',
        timestamp: new Date().toISOString(),
        boardSnapshot: imageBase64 ? imageBase64.slice(0, 220000) : undefined,
        turnScore: safeScore,
        depthLabel: evalRes.depthLabel,
      },
      {
        id: `turn_board_m_${Date.now() + 1}`,
        stageId: activeStage.id,
        speaker: 'milo',
        text: miloReply,
        timestamp: new Date().toISOString(),
      }
    );

    if (activeStage.type === 'teach' && activeStage.checkpoints && Array.isArray(evalRes.checkpointsCleared)) {
      const clearedSet = new Set(evalRes.checkpointsCleared);
      activeStage.checkpoints = activeStage.checkpoints.map((cp) =>
        clearedSet.has(cp.id) || clearedSet.has(cp.label) ? { ...cp, cleared: true } : cp
      );
    }

    const prevRes = session.stageResults[activeStage.id];
    session.stageResults[activeStage.id] = {
      score: typeof prevRes?.score === 'number' ? Math.round((prevRes.score + safeScore) / 2) : safeScore,
      completed: safeScore >= 72 || Boolean(activeStage.checkpoints?.every((c) => c.cleared)),
      boardSnapshot: imageBase64 ? imageBase64.slice(0, 220000) : prevRes?.boardSnapshot,
      feedback: evalRes.feedback,
    };

    if (evalRes.revisionFlag && !session.revisionWatchlist.some((r) => r.concept === activeStage.concept)) {
      session.revisionWatchlist.push({
        concept: activeStage.concept,
        reason: evalRes.revisionFlag,
      });
    }

    session.miloMood = evalRes.miloMood || 'curious';
    if (session.mode === 'teach-milo' && activeStage.checkpoints?.length) {
      const cleared = activeStage.checkpoints.filter((c) => c.cleared).length;
      session.progressPercent = Math.round((cleared / activeStage.checkpoints.length) * 100);
    } else {
      const done = Object.values(session.stageResults).filter((r) => r.completed).length;
      session.progressPercent = Math.min(100, Math.round((done / Math.max(1, session.stages.length)) * 100));
    }

    saveDb(db);

    // If Live Voice Agent (Agora + Gemini Live) is active, inject Vision summary into its brain!
    if (agentId) {
      const appId = process.env.AGORA_APP_ID;
      const appCertificate = process.env.AGORA_APP_CERTIFICATE;
      const customerId = process.env.AGORA_CUSTOMER_ID;
      const customerSecret = process.env.AGORA_CUSTOMER_SECRET;
      if (appId && appCertificate && customerId && customerSecret) {
        try {
          const client = new AgoraClient({
            area: Area.US,
            appId,
            appCertificate,
            customerId,
            customerSecret,
          });
          await client.agentManagement.agentThink({
            appid: appId,
            agentId,
            text: `[LIVE WHITEBOARD VISION UPDATE]\nWhat is currently drawn on the student's Excalidraw board: ${evalRes.boardObservation}\nDiagram elements: ${diagramSummary || 'freehand sketch'}\nMilo follow-up focus: ${evalRes.followUpQuestion || evalRes.feedback}\nRespond naturally referencing what you see on their whiteboard.`,
            on_listening_action: 'inject',
            on_thinking_action: 'append',
            on_speaking_action: 'append',
          });
        } catch (thinkErr: any) {
          console.warn('[analyze-board] agentThink warning:', thinkErr?.message || thinkErr);
        }
      }
    }

    let resolvedRepair: BoardRepairSpec | null = null;
    if (evalRes.boardRepair && Array.isArray(evalRes.boardRepair.nodes) && evalRes.boardRepair.nodes.length >= 2) {
      const validNodes = evalRes.boardRepair.nodes.slice(0, 4).map((n, idx) => ({
        id: String(n.id || `r${idx + 1}`),
        label: String(n.label || activeStage.concept).slice(0, 30),
        sublabel: n.sublabel ? String(n.sublabel).slice(0, 28) : undefined,
        tone: (['amber', 'emerald', 'rose'].includes(n.tone) ? n.tone : 'amber') as 'amber' | 'emerald' | 'rose',
      }));
      const nodeIds = new Set(validNodes.map((n) => n.id));
      const validEdges = Array.isArray(evalRes.boardRepair.edges)
        ? evalRes.boardRepair.edges
            .filter((e) => nodeIds.has(String(e.from)) && nodeIds.has(String(e.to)))
            .slice(0, 4)
            .map((e) => ({
              from: String(e.from),
              to: String(e.to),
              label: e.label ? String(e.label).slice(0, 22) : undefined,
            }))
        : [];
      resolvedRepair = {
        summary: String(evalRes.boardRepair.summary || `Missing step in ${activeStage.concept}`).slice(0, 64),
        nodes: validNodes,
        edges: validEdges,
      };
    } else if (requestRepair || safeScore < 85) {
      resolvedRepair = fallbackRepair;
    }

    return NextResponse.json({
      evaluation: {
        ...evalRes,
        turnScore: safeScore,
      },
      boardRepair: resolvedRepair,
      miloReply,
      session,
    });
  } catch (err: any) {
    console.error('[api/study/analyze-board]', err);
    return NextResponse.json({ error: err?.message || 'Whiteboard analysis failed' }, { status: 500 });
  }
}
