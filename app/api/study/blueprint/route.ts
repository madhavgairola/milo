import { NextRequest, NextResponse } from 'next/server';
import { callJsonModel } from '@/lib/aiClient';
import {
  getDb,
  NoteDocument,
  readSummaryMd,
  saveDb,
  StageType,
  StudyMode,
  StudySession,
  StudyStage,
} from '@/lib/db';
import { buildLearnerKnowledgeBase } from '@/lib/memory/knowledgeBase';

interface BlueprintResponse {
  title?: string;
  stages: Array<{
    title: string;
    type: StageType;
    concept: string;
    prompt: string;
    bridgedFromNote?: string;
    mcqOptions?: string[];
    correctOptionIndex?: number;
    explanation?: string;
    checkpoints?: string[];
    rubricPoints?: string[];
  }>;
}

function buildFallbackStages(
  mode: StudyMode,
  notes: NoteDocument[],
  otherNotes: NoteDocument[]
): StudyStage[] {
  const mainNote = notes[0];
  const c1 = mainNote.concepts[0] || mainNote.title;
  const c2 = mainNote.concepts[1] || 'Core Mechanism';
  const c3 = mainNote.concepts[2] || 'System Trade-offs';
  const bridgeNote = otherNotes[0]?.title;

  if (mode === 'quick-drill') {
    return [
      {
        id: 'stage_1',
        index: 0,
        title: 'Core Mechanism',
        type: 'mcq',
        concept: c1,
        prompt: `Which statement best captures the primary purpose of ${c1} in "${mainNote.title}"?`,
        mcqOptions: [
          `It structures representation and information flow for ${c1}.`,
          'It disables gradient propagation completely during training.',
          'It replaces all memory structures with fixed random constants.',
          'It only applies when zero context tokens are present.',
        ],
        correctOptionIndex: 0,
        explanation: `${c1} is central to how "${mainNote.title}" models information efficiently.`,
        rubricPoints: [`Identify core role of ${c1}`],
      },
      {
        id: 'stage_2',
        index: 1,
        title: 'Design Trade-Off',
        type: 'mcq',
        concept: c2,
        prompt: `When working with ${c2}, what key trade-off or bottleneck should you watch out for?`,
        bridgedFromNote: bridgeNote,
        mcqOptions: [
          'Balancing computational/memory cost against representational fidelity.',
          'Eliminating all non-linearities from the architecture.',
          'Forcing single-threaded sequential execution.',
          'Ignoring token ordering entirely.',
        ],
        correctOptionIndex: 0,
        explanation: `Understanding ${c2} requires weighing quality vs. compute/memory scaling.`,
        rubricPoints: [`Explain trade-off in ${c2}`],
      },
      {
        id: 'stage_3',
        index: 2,
        title: 'Rapid Viva Check',
        type: 'viva',
        concept: c3,
        prompt: `In 1-2 crisp sentences, explain why ${c3} matters in practice—and how it connects to what you already know.`,
        bridgedFromNote: bridgeNote,
        rubricPoints: [`Clear mechanism of ${c3}`, 'Concrete real-world implication'],
      },
    ];
  }

  if (mode === 'teach-milo') {
    const concepts = Array.from(new Set(notes.flatMap((n) => n.concepts))).slice(0, 4);
    const list = concepts.length >= 2 ? concepts : [c1, c2, c3];
    return [
      {
        id: 'stage_1',
        index: 0,
        title: `Teach Milo: ${mainNote.title}`,
        type: 'teach',
        concept: mainNote.title,
        prompt: `Draw the big picture of "${mainNote.title}" on the whiteboard and teach it to me step by step! Where should we start?`,
        bridgedFromNote: bridgeNote,
        checkpoints: list.map((label, idx) => ({
          id: `cp_${idx + 1}`,
          label,
          cleared: false,
        })),
        rubricPoints: list,
      },
    ];
  }

  // Deep Dive
  return [
    {
      id: 'stage_1',
      index: 0,
      title: 'Warm-Up Check',
      type: 'mcq',
      concept: c1,
      prompt: `Before we go deeper: what is the foundational job of ${c1} in "${mainNote.title}"?`,
      mcqOptions: [
        `Directly enables ${c1} as described in your notes.`,
        'Bypasses input encoding completely.',
        'Guarantees zero memory usage regardless of input size.',
        'Turns probabilistic inference into pure lookup tables.',
      ],
      correctOptionIndex: 0,
      explanation: `Locking in ${c1} sets up the deeper architectural trade-offs.`,
      rubricPoints: [`Baseline grasp of ${c1}`],
    },
    {
      id: 'stage_2',
      index: 1,
      title: 'Socratic Probe',
      type: 'probe',
      concept: c2,
      prompt: `Walk me through *why* ${c2} works the way it does—what breaks if we remove or misconfigure it?`,
      rubricPoints: ['Causal explanation (not hand-wavy)', 'Failure mode awareness'],
    },
    {
      id: 'stage_3',
      index: 2,
      title: 'Whiteboard Challenge',
      type: 'whiteboard',
      concept: c3,
      prompt: `Sketch a clean diagram of ${c3} (or the core data flow in "${mainNote.title}") on the whiteboard, then hit "Check My Board" and walk me through it.`,
      rubricPoints: ['Accurate components & arrows', 'Clear walkthrough of flow'],
    },
    {
      id: 'stage_4',
      index: 3,
      title: 'Cross-Topic Synthesis',
      type: 'synthesis',
      concept: bridgeNote ? `${c1} ↔ ${bridgeNote}` : `Applied ${mainNote.title}`,
      bridgedFromNote: bridgeNote,
      prompt: bridgeNote
        ? `Zooming out to your earlier notes on "${bridgeNote}": how does "${mainNote.title}" directly build on or solve a limitation from "${bridgeNote}"?`
        : `Zooming out: how would you combine ${c1} and ${c3} to solve a real-world bottleneck?`,
      rubricPoints: ['Connects concepts across topics', 'Identifies architectural bridge'],
    },
  ];
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const noteIds: string[] = Array.isArray(body?.noteIds) ? body.noteIds : [];
    const mode: StudyMode =
      body?.mode === 'quick-drill' ||
      body?.mode === 'teach-milo' ||
      body?.mode === 'screen-buddy'
        ? body.mode
        : 'deep-dive';
    const channel: 'voice-text' | 'text-only' =
      body?.channel === 'text-only' ? 'text-only' : 'voice-text';
    const focusWeakSpots: boolean = Boolean(body?.focusWeakSpots);
    const focusConcept: string | undefined = body?.focusConcept ? String(body.focusConcept).trim() : undefined;

    const db = getDb();
    let selectedNotes = db.notes.filter((n) => noteIds.includes(n.id));
    if (selectedNotes.length === 0 && db.notes.length > 0) {
      selectedNotes = mode === 'screen-buddy' ? db.notes.slice(0, 4) : [db.notes[db.notes.length - 1]];
    }

    if (mode === 'screen-buddy') {
      const sessionId = `sess_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const screenStage: StudyStage = {
        id: 'stage_1',
        index: 0,
        title: 'Screen Buddy',
        type: 'screen',
        concept: 'Live Screen Study',
        prompt: 'Share a tab or screen—tell me to explain the last 20 seconds or quiz you on what you’re watching.',
        rubricPoints: ['Screen comprehension', 'Active recall'],
      };
      const session: StudySession = {
        id: sessionId,
        title: 'Study With Screen',
        mode: 'screen-buddy',
        channel,
        noteIds: selectedNotes.map((n) => n.id),
        noteTitles: selectedNotes.map((n) => n.title),
        status: 'active',
        stages: [screenStage],
        currentStageIndex: 0,
        progressPercent: 0,
        livePulse: 'Steady',
        miloMood: 'curious',
        hintsUsed: 0,
        revisionWatchlist: [],
        turns: [
          {
            id: `turn_init_${Date.now()}`,
            stageId: screenStage.id,
            speaker: 'milo',
            text: screenStage.prompt,
            timestamp: new Date().toISOString(),
          },
        ],
        stageResults: {},
        createdAt: new Date().toISOString(),
      };
      db.sessions.push(session);
      saveDb(db);
      return NextResponse.json({ sessionId, session });
    }

    if (selectedNotes.length === 0) {
      return NextResponse.json(
        { error: 'Your Notes Library is empty. Upload or sync notes first.' },
        { status: 400 }
      );
    }

    const selectedIdSet = new Set(selectedNotes.map((n) => n.id));
    // Only consider other notes that are genuinely bridged in the Knowledge Graph (never unrelated subjects)
    const connectedNoteIds = new Set<string>();
    const graphNodes = db.knowledgeGraph?.nodes || [];
    const graphEdges = db.knowledgeGraph?.edges || [];
    const nodeNoteMap = new Map(graphNodes.map((gn) => [gn.id, gn.noteId]));
    for (const edge of graphEdges) {
      if (!edge.isCrossNote) continue;
      const nA = nodeNoteMap.get(edge.source);
      const nB = nodeNoteMap.get(edge.target);
      if (nA && nB && nA !== nB) {
        if (selectedIdSet.has(nA)) connectedNoteIds.add(nB);
        if (selectedIdSet.has(nB)) connectedNoteIds.add(nA);
      }
    }
    const relatedOtherNotes = db.notes.filter(
      (n) => !selectedIdSet.has(n.id) && connectedNoteIds.has(n.id)
    );
    const summaryMd = readSummaryMd();
    const kb = buildLearnerKnowledgeBase(selectedNotes, summaryMd, db.weakSpots, mode);

    const modeSpec =
      mode === 'quick-drill'
        ? `Generate 5 stages for QUICK DRILL:
- Stages 1-4 MUST have type "mcq" (each with exactly 4 realistic, non-trivial options, varied correctOptionIndex across 0-3, and a crisp 1-2 sentence explanation).
- Stage 5 MUST have type "viva" (a sharp 1-2 sentence rapid active-recall prompt).
- Only bridge to an older note (via "bridgedFromNote") if it appears in the Related Notes list and genuinely shares domain concepts.`
        : mode === 'teach-milo'
        ? `Generate EXACTLY 1 comprehensive stage for TEACH MILO (Feynman Mode):
- type MUST be "teach".
- prompt: A warm, curious opening prompt from Milo asking the student to sketch and teach the core idea of the selected notes on the whiteboard.
- checkpoints: Array of 4 concise concept strings (3-6 words each) that the student must successfully explain on the board/in dialogue to convince Milo.`
        : `Generate EXACTLY 4 stages for DEEP DIVE:
- Stage 1: type "mcq" — Warm-Up Check verifying a core concept (4 options, varied correctOptionIndex across 0-3, explanation).
- Stage 2: type "probe" — Socratic Probe asking a deep "why/how" question grounded in the notes (prioritize active weak spots if relevant).
- Stage 3: type "whiteboard" — Whiteboard Challenge asking the student to sketch a mechanism, architecture, or flow on Excalidraw and explain it.
- Stage 4: type "synthesis" — Cross-Topic Synthesis bridging today's selected notes with a genuinely related note from the Related Notes list (set "bridgedFromNote" only if listed; if none are related, synthesize deeper concepts WITHIN the selected note(s) and set "bridgedFromNote": null).`;

    const systemPrompt = `You are Milo's Study Blueprint Orchestrator.
Design a tightly focused, high-signal study session tailored to the student's selected notes AND their persistent summary.md history.

${modeSpec}

${focusWeakSpots ? 'PRIORITY: Weight questions heavily toward the student\'s Active Weak Spots in summary.md.' : ''}
${focusConcept ? `TARGET GRAPH NODE FOCUS: The student clicked the "${focusConcept}" node on their Obsidian Brain Map. Center the session around verifying "${focusConcept}" and its connected cross-note bridges.` : ''}

Return ONLY valid JSON matching:
{
  "title": "Concise 3-6 word session title",
  "stages": [
    {
      "title": "2-4 word stage title",
      "type": "mcq | viva | probe | whiteboard | synthesis | teach",
      "concept": "Core concept tested (2-5 words)",
      "prompt": "The exact question or challenge shown to the student",
      "bridgedFromNote": "Optional older note title from summary.md if bridging",
      "mcqOptions": ["Option A", "Option B", "Option C", "Option D"],
      "correctOptionIndex": 0,
      "explanation": "Why the answer is correct (for mcq)",
      "checkpoints": ["Checkpoint 1", "Checkpoint 2", "Checkpoint 3", "Checkpoint 4"],
      "rubricPoints": ["Key idea 1", "Key idea 2"]
    }
  ]
}`;

    const userPrompt = `${kb}\n\nRelated Notes Available for Cross-Topic Bridging: ${
      relatedOtherNotes.map((n) => n.title).join(', ') || 'None (do NOT reference unrelated notes; keep bridgedFromNote null)'
    }\n\nGenerate the JSON study blueprint now.`;

    const fallbackRaw = buildFallbackStages(mode, selectedNotes, relatedOtherNotes);
    const aiRes = await callJsonModel<BlueprintResponse>(
      systemPrompt,
      userPrompt,
      {
        title: `${selectedNotes[0].title} — ${mode === 'quick-drill' ? 'Quick Drill' : mode === 'teach-milo' ? 'Teach Milo' : 'Deep Dive'}`,
        stages: fallbackRaw.map((s) => ({
          ...s,
          checkpoints: s.checkpoints?.map((c) => c.label),
        })),
      },
      undefined,
      0.35
    );

    const normalizedStages: StudyStage[] = (Array.isArray(aiRes.stages) && aiRes.stages.length > 0
      ? aiRes.stages
      : fallbackRaw.map((s) => ({
          ...s,
          checkpoints: s.checkpoints?.map((c) => c.label),
        }))
    ).map((st, idx) => {
      const validType = ['mcq', 'viva', 'probe', 'whiteboard', 'synthesis', 'teach'].includes(st.type)
        ? st.type
        : mode === 'teach-milo'
        ? 'teach'
        : 'probe';
      const hasMcq = validType === 'mcq' && Array.isArray(st.mcqOptions) && st.mcqOptions.length >= 2;
      let finalOptions: string[] | undefined;
      let finalCorrectIndex: number | undefined;
      if (hasMcq) {
        const rawOpts = st.mcqOptions!.slice(0, 4).map(String);
        const origCorrectIdx = Math.max(0, Math.min(rawOpts.length - 1, Number(st.correctOptionIndex ?? 0)));
        const tagged = rawOpts.map((text, i) => ({ text, isCorrect: i === origCorrectIdx }));
        for (let i = tagged.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [tagged[i], tagged[j]] = [tagged[j], tagged[i]];
        }
        finalOptions = tagged.map((t) => t.text);
        finalCorrectIndex = tagged.findIndex((t) => t.isCorrect);
      }

      return {
        id: `stage_${idx + 1}`,
        index: idx,
        title: String(st.title || `Stage ${idx + 1}`).trim(),
        type: validType,
        concept: String(st.concept || selectedNotes[0].title).trim(),
        prompt: String(st.prompt || '').trim(),
        bridgedFromNote: st.bridgedFromNote ? String(st.bridgedFromNote).trim() : undefined,
        mcqOptions: finalOptions,
        correctOptionIndex: finalCorrectIndex,
        explanation: st.explanation ? String(st.explanation).trim() : undefined,
        checkpoints:
          validType === 'teach'
            ? (Array.isArray(st.checkpoints) && st.checkpoints.length > 0
                ? st.checkpoints
                : selectedNotes[0].concepts.slice(0, 4)
              ).map((label, cIdx) => ({
                id: `cp_${cIdx + 1}`,
                label: String(label).trim(),
                cleared: false,
              }))
            : undefined,
        rubricPoints:
          Array.isArray(st.rubricPoints) && st.rubricPoints.length > 0
            ? st.rubricPoints.map(String)
            : [String(st.concept || 'Core understanding')],
      };
    });

    const sessionId = `sess_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const firstStage = normalizedStages[0];

    const session: StudySession = {
      id: sessionId,
      title:
        aiRes.title?.trim() ||
        (focusConcept
          ? `${focusConcept} — Verification`
          : `${selectedNotes.map((n) => n.title).slice(0, 2).join(' + ')}`),
      mode,
      channel,
      noteIds: selectedNotes.map((n) => n.id),
      noteTitles: selectedNotes.map((n) => n.title),
      status: 'active',
      stages: normalizedStages,
      currentStageIndex: 0,
      progressPercent: 0,
      livePulse: 'Steady',
      miloMood: mode === 'teach-milo' ? 'curious' : 'listening',
      hintsUsed: 0,
      revisionWatchlist: [],
      turns: [
        {
          id: `turn_init_${Date.now()}`,
          stageId: firstStage.id,
          speaker: 'milo',
          text: firstStage.prompt,
          timestamp: new Date().toISOString(),
        },
      ],
      stageResults: {},
      createdAt: new Date().toISOString(),
    };

    db.sessions.push(session);
    saveDb(db);

    return NextResponse.json({ sessionId, session });
  } catch (err: any) {
    console.error('[api/study/blueprint]', err);
    return NextResponse.json({ error: err?.message || 'Failed to create study blueprint' }, { status: 500 });
  }
}
