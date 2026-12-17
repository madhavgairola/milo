import { callJsonModel, callTextModel } from '@/lib/aiClient';
import {
  GraphEdge,
  GraphNode,
  GraphNodeStatus,
  INITIAL_SUMMARY_MD,
  KnowledgeGraph,
  MiloDb,
  NoteDocument,
  readSummaryMd,
  saveDb,
  SessionReport,
  StudySession,
  writeSummaryMd,
} from '@/lib/db';

interface NoteMetadata {
  summary: string;
  concepts: string[];
}

function deterministicNoteMetadata(title: string, rawText: string): NoteMetadata {
  const headings = rawText
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^#{1,3}\s+/.test(l))
    .map((l) => l.replace(/^#{1,3}\s+/, '').replace(/^\d+\.\s*/, '').trim())
    .filter(Boolean)
    .slice(0, 5);

  const firstParagraph = rawText
    .replace(/^#.*$/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220);

  return {
    summary: firstParagraph ? `${firstParagraph}...` : `Study notes covering ${title}.`,
    concepts: headings.length > 0 ? headings : [title, 'Core Definitions', 'Key Mechanisms'],
  };
}

/**
 * Extracts a crisp summary and 4-6 core concepts from any newly uploaded/synced note.
 */
export async function extractNoteMetadata(title: string, rawText: string): Promise<NoteMetadata> {
  const fallback = deterministicNoteMetadata(title, rawText);

  const systemPrompt = `You analyze student study notes and extract structured metadata.
Return ONLY valid JSON matching:
{
  "summary": "2-sentence crisp summary of what this note teaches",
  "concepts": ["Concept 1", "Concept 2", "Concept 3", "Concept 4"]
}
Keep concept names concise (2-5 words each, max 6 concepts).`;

  const userPrompt = `Note Title: ${title}\n\nContent:\n${rawText.slice(0, 8000)}`;

  const res = await callJsonModel<NoteMetadata>(systemPrompt, userPrompt, fallback, undefined, 0.2);
  return {
    summary: typeof res.summary === 'string' && res.summary.trim() ? res.summary.trim() : fallback.summary,
    concepts:
      Array.isArray(res.concepts) && res.concepts.length > 0
        ? res.concepts.map((c) => String(c).trim()).filter(Boolean).slice(0, 6)
        : fallback.concepts,
  };
}

function buildDeterministicSummaryMd(db: MiloDb): string {
  if (db.notes.length === 0) {
    return INITIAL_SUMMARY_MD;
  }

  const indexLines = db.notes.map((n) => {
    const scoreBadge = typeof n.masteryScore === 'number' ? `Mastery: ${n.masteryScore}%` : 'Not quizzed yet';
    return `- **${n.title}** (\`${n.fileName}\`, ${scoreBadge}) — ${n.summary}`;
  });

  const activeWeak = db.weakSpots.filter((w) => w.status === 'active');
  const resolvedWeak = db.weakSpots.filter((w) => w.status === 'resolved');

  const weakLines =
    activeWeak.length > 0
      ? activeWeak.map((w) => `  - **${w.concept}** (*${w.sourceNoteTitle}*) — ${w.reason}`).join('\n')
      : '  - None recorded yet.';

  const masteredConcepts = [
    ...resolvedWeak.map((w) => w.concept),
    ...db.notes
      .filter((n) => (n.masteryScore ?? 0) >= 80)
      .flatMap((n) => n.concepts.slice(0, 2)),
  ];
  const uniqueMastered = Array.from(new Set(masteredConcepts)).slice(0, 8);

  return `# Milo Learner Brain — Summary & Context

## Learner Focus & Trajectory
Studying ${db.notes.map((n) => n.title).join(', ')} across ${db.notes.length} note${db.notes.length === 1 ? '' : 's'} and ${db.sessions.length} completed/active session${db.sessions.length === 1 ? '' : 's'}.

## Notes Library Index
${indexLines.join('\n')}

## Cross-Topic Connections
- Synthesize relationships across: ${db.notes.map((n) => `*${n.title}*`).join(' ↔ ')}.

## Mastery & Active Weak Spots
- **Mastered**: ${uniqueMastered.length > 0 ? uniqueMastered.join(', ') : 'Building baseline mastery.'}
- **Active Weak Spots (Prioritize in Upcoming Quizzes)**:
${weakLines}
`;
}

/**
 * Re-synthesizes data/summary.md from all notes in the library, weak spots, and past sessions.
 */
export async function resynthesizeSummaryMd(db: MiloDb): Promise<string> {
  if (db.notes.length === 0) {
    writeSummaryMd(INITIAL_SUMMARY_MD);
    return INITIAL_SUMMARY_MD;
  }

  const fallback = buildDeterministicSummaryMd(db);
  const currentMd = readSummaryMd();

  const notesDigest = db.notes.map((n) => ({
    title: n.title,
    fileName: n.fileName,
    masteryScore: n.masteryScore ?? null,
    concepts: n.concepts,
    summary: n.summary,
  }));

  const activeWeakSpots = db.weakSpots.filter((w) => w.status === 'active');
  const recentSessions = db.sessions
    .filter((s) => s.status === 'completed' && s.report)
    .slice(-5)
    .map((s) => ({
      title: s.title,
      mode: s.mode,
      score: s.report?.overallScore,
      mastered: s.report?.mastered,
      needsRevision: s.report?.needsRevision.map((r) => r.concept),
    }));

  const systemPrompt = `You maintain "summary.md" — Milo's living Learner Brain for a student.
Your job is to synthesize ALL notes in the student's library, cross-topic relationships between them, mastered topics, and active weak spots into a clean, concise, well-structured Markdown document.

Use EXACTLY these 4 level-2 headings:
## Learner Focus & Trajectory
## Notes Library Index
## Cross-Topic Connections
## Mastery & Active Weak Spots

Rules:
- Ground everything strictly in the provided notes and session results.
- Highlight concrete cross-topic connections between different notes (e.g., how Note A connects to Note B).
- Keep the entire file crisp (~250-450 words) so it works cleanly as high-signal context for future quizzes.
- Return ONLY raw Markdown (no surrounding \`\`\`markdown fences).`;

  const userPrompt = `Previous summary.md:\n${currentMd}\n\nCurrent Notes Library:\n${JSON.stringify(
    notesDigest,
    null,
    2
  )}\n\nActive Weak Spots:\n${JSON.stringify(activeWeakSpots, null, 2)}\n\nRecent Session Summaries:\n${JSON.stringify(
    recentSessions,
    null,
    2
  )}`;

  let synthesized = await callTextModel(systemPrompt, userPrompt, fallback, 0.25);
  synthesized = synthesized.replace(/^```(?:markdown|md)?\s*/i, '').replace(/\s*```$/i, '').trim();
  if (!synthesized.includes('## Notes Library Index')) {
    synthesized = fallback;
  }

  writeSummaryMd(synthesized);
  await rebuildKnowledgeGraph(db);
  saveDb(db);
  return synthesized;
}

function slugifyNodeId(noteId: string, label: string): string {
  const clean = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 24);
  return `node_${noteId.slice(-6)}_${clean}`;
}

function normalizeConceptKey(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function conceptMatches(a: string, b: string): boolean {
  const na = normalizeConceptKey(a);
  const nb = normalizeConceptKey(b);
  if (!na || !nb) return false;
  if (na === nb || na.includes(nb) || nb.includes(na)) return true;
  const wordsA = new Set(na.split(' ').filter((w) => w.length > 3));
  const wordsB = new Set(nb.split(' ').filter((w) => w.length > 3));
  if (wordsA.size === 0 || wordsB.size === 0) return false;
  let overlap = 0;
  for (const w of wordsA) {
    if (wordsB.has(w)) overlap++;
  }
  return overlap >= Math.min(2, Math.min(wordsA.size, wordsB.size));
}

export function buildDeterministicKnowledgeGraph(db: MiloDb): KnowledgeGraph {
  const now = new Date().toISOString();
  if (db.notes.length === 0) {
    return { nodes: [], edges: [], updatedAt: now };
  }

  const completedReports = db.sessions
    .filter((s) => s.status === 'completed' && s.report)
    .map((s) => s.report!);

  const masteredConcepts = completedReports.flatMap((r) => r.mastered);
  const resolvedWeakSpots = db.weakSpots.filter((w) => w.status === 'resolved').map((w) => w.concept);
  const activeWeakSpots = db.weakSpots.filter((w) => w.status === 'active');

  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const seenLabels = new Set<string>();
  const noteNodeIds = new Map<string, string[]>();

  for (const note of db.notes) {
    const concepts = note.concepts.length > 0 ? note.concepts : [note.title];
    const currentIds: string[] = [];

    for (const rawConcept of concepts) {
      const label = rawConcept.trim();
      const key = normalizeConceptKey(label);
      if (!label || seenLabels.has(key)) continue;
      seenLabels.add(key);

      const id = slugifyNodeId(note.id, label);
      currentIds.push(id);

      const matchedActiveWeak = activeWeakSpots.find((w) => conceptMatches(w.concept, label));
      const matchedMastered =
        masteredConcepts.some((m) => conceptMatches(m, label)) ||
        resolvedWeakSpots.some((r) => conceptMatches(r, label));

      let status: GraphNodeStatus = 'unverified';
      let reason: string | undefined;
      let score: number | undefined;

      if (matchedActiveWeak) {
        status = 'broken';
        reason = matchedActiveWeak.reason;
      } else if (matchedMastered || (typeof note.masteryScore === 'number' && note.masteryScore >= 80)) {
        status = 'verified';
        score = note.masteryScore ?? 85;
      }

      nodes.push({
        id,
        label,
        noteId: note.id,
        noteTitle: note.title,
        status,
        score,
        reason,
      });
    }

    noteNodeIds.set(note.id, currentIds);
    // Intra-note chain + hub connections
    for (let i = 0; i < currentIds.length - 1; i++) {
      edges.push({
        id: `edge_${currentIds[i]}_${currentIds[i + 1]}`,
        source: currentIds[i],
        target: currentIds[i + 1],
        isCrossNote: false,
      });
    }
  }

  // Deterministic cross-note bridge fallback based ONLY on genuine domain keywords (never arbitrary adjacent notes)
  const GENERIC_WORDS = new Set([
    'system', 'systems', 'model', 'models', 'data', 'design', 'state', 'theory',
    'analysis', 'fundamentals', 'introduction', 'overview', 'basics', 'concepts',
    'patterns', 'techniques', 'architecture', 'engineering', 'modern', 'smart',
    'practice', 'strategy', 'strategies', 'control', 'controls', 'scaling', 'limits',
  ]);
  if (db.notes.length >= 2) {
    const crossEdges: GraphEdge[] = [];
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        if (nodes[i].noteId === nodes[j].noteId) continue;
        const w1 = new Set(
          normalizeConceptKey(nodes[i].label)
            .split(' ')
            .filter((w) => w.length > 4 && !GENERIC_WORDS.has(w))
        );
        const w2 = new Set(
          normalizeConceptKey(nodes[j].label)
            .split(' ')
            .filter((w) => w.length > 4 && !GENERIC_WORDS.has(w))
        );
        let sharedWord: string | undefined;
        for (const w of w1) {
          if (w2.has(w)) {
            sharedWord = w;
            break;
          }
        }
        if (sharedWord && crossEdges.length < 6) {
          crossEdges.push({
            id: `xedge_${nodes[i].id}_${nodes[j].id}`,
            source: nodes[i].id,
            target: nodes[j].id,
            label: `shared: ${sharedWord}`,
            isCrossNote: true,
          });
        }
      }
    }

    edges.push(...crossEdges);
  }

  return { nodes, edges, updatedAt: now };
}

interface AiBridgeEdgeResponse {
  bridges: Array<{
    source: string;
    target: string;
    label: string;
  }>;
}

/**
 * Builds the Obsidian-style Knowledge Graph across all notes and uses Gemini
 * to infer causal cross-note bridge edges between different documents.
 */
export async function rebuildKnowledgeGraph(db: MiloDb): Promise<KnowledgeGraph> {
  const baseGraph = buildDeterministicKnowledgeGraph(db);

  if (db.notes.length >= 2 && baseGraph.nodes.length >= 2) {
    const nodeDigest = baseGraph.nodes.map((n) => ({
      id: n.id,
      label: n.label,
      noteTitle: n.noteTitle,
    }));
    const noteSummaries = db.notes.map((n) => ({
      noteTitle: n.title,
      summary: n.summary,
    }));

    const systemPrompt = `You map conceptual bridges across a student's different study notes for an Obsidian-style Knowledge Graph.
Given notes and their concept nodes, find 2 to 6 genuine causal or conceptual bridges BETWEEN DIFFERENT notes that belong to the same or closely adjacent technical domain (for example: AI Engineering Fundamentals <-> Transformers & Attention, e.g., "Context Windows" <-> "Quadratic Scaling and KV Caching" or "Tokens and Embeddings" <-> "Self-Attention Architecture").
STRICT DOMAIN RULE:
- NEVER force bridges between unrelated disciplines (for example, NEVER connect English Literature with Transformers, AI Engineering, Distributed Systems, or Solidity).
- If a note belongs to an unrelated discipline (like English Literature), give it ZERO cross-note bridges.
Return ONLY valid JSON:
{
  "bridges": [
    { "source": "node_id_a", "target": "node_id_b", "label": "2-3 word causal link" }
  ]
}`;

    const userPrompt = `Note Summaries:\n${JSON.stringify(noteSummaries, null, 2)}\n\nNodes:\n${JSON.stringify(nodeDigest, null, 2)}`;
    const aiRes = await callJsonModel<AiBridgeEdgeResponse>(
      systemPrompt,
      userPrompt,
      { bridges: [] },
      undefined,
      0.25
    );

    if (Array.isArray(aiRes.bridges) && aiRes.bridges.length > 0) {
      const nodeMap = new Map(baseGraph.nodes.map((n) => [n.id, n]));
      const validAiEdges: GraphEdge[] = [];
      const seenPairs = new Set<string>();

      for (const b of aiRes.bridges.slice(0, 8)) {
        const src = nodeMap.get(String(b.source));
        const tgt = nodeMap.get(String(b.target));
        if (!src || !tgt || src.noteId === tgt.noteId) continue;
        const pairKey = [src.id, tgt.id].sort().join('::');
        if (seenPairs.has(pairKey)) continue;
        seenPairs.add(pairKey);

        validAiEdges.push({
          id: `xedge_ai_${src.id}_${tgt.id}`,
          source: src.id,
          target: tgt.id,
          label: String(b.label || 'connects to').slice(0, 28),
          isCrossNote: true,
        });
      }

      if (validAiEdges.length > 0) {
        const intraEdges = baseGraph.edges.filter((e) => !e.isCrossNote);
        baseGraph.edges = [...intraEdges, ...validAiEdges];
      }
    }
  }

  db.knowledgeGraph = baseGraph;
  return baseGraph;
}

/**
 * Updates note mastery, active weakSpots, and data/summary.md after a session finishes,
 * returning an exact line-level diff for the Final Result Page's Brain Update Card.
 */
export async function updateSummaryAfterSession(
  db: MiloDb,
  session: StudySession,
  report: SessionReport
): Promise<{ newSummaryMd: string; diff: { added: string[]; updated: string[] } }> {
  const previousMd = readSummaryMd();
  const prevLines = new Set(previousMd.split('\n').map((l) => l.trim()).filter(Boolean));
  const now = new Date().toISOString();

  // 1. Update masteryScore & lastStudiedAt on involved notes
  for (const noteId of session.noteIds) {
    const note = db.notes.find((n) => n.id === noteId);
    if (note) {
      note.lastStudiedAt = now;
      note.masteryScore =
        typeof note.masteryScore === 'number'
          ? Math.round(note.masteryScore * 0.35 + report.overallScore * 0.65)
          : report.overallScore;
    }
  }

  // 2. Resolve mastered concepts in weakSpots
  const masteredLower = new Set(report.mastered.map((m) => m.toLowerCase()));
  for (const ws of db.weakSpots) {
    if (masteredLower.has(ws.concept.toLowerCase())) {
      ws.status = 'resolved';
    }
  }

  // 3. Upsert newly discovered needsRevision weak spots
  const primaryNoteTitle = session.noteTitles[0] || 'Study Session';
  for (const item of report.needsRevision) {
    const existing = db.weakSpots.find(
      (w) => w.concept.toLowerCase() === item.concept.toLowerCase()
    );
    if (existing) {
      existing.status = 'active';
      existing.reason = item.takeaway;
      existing.addedAt = now;
    } else {
      db.weakSpots.push({
        concept: item.concept,
        reason: item.takeaway,
        sourceNoteTitle: item.sourceNote || primaryNoteTitle,
        addedAt: now,
        status: 'active',
      });
    }
  }

  // 4. Re-synthesize summary.md
  const newSummaryMd = await resynthesizeSummaryMd(db);
  const newLines = newSummaryMd.split('\n').map((l) => l.trim()).filter(Boolean);

  const added = newLines
    .filter((l) => !prevLines.has(l) && !l.startsWith('#'))
    .slice(0, 8);

  const updated: string[] = [];
  if (report.mastered.length > 0) {
    updated.push(`Marked ${report.mastered.length} concept(s) mastered: ${report.mastered.slice(0, 3).join(', ')}`);
  }
  if (report.needsRevision.length > 0) {
    updated.push(
      `Flagged ${report.needsRevision.length} weak spot(s) for future drills: ${report.needsRevision
        .map((r) => r.concept)
        .slice(0, 3)
        .join(', ')}`
    );
  }

  return {
    newSummaryMd,
    diff: {
      added: added.length > 0 ? added : [`Updated mastery for ${session.noteTitles.join(', ')} (${report.overallScore}%)`],
      updated,
    },
  };
}
