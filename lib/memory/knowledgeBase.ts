import { NoteDocument, StudyMode, WeakSpot } from '@/lib/db';

/**
 * Formats Milo's dual-source Learner Knowledge Base (70% Selected Notes + 30% Living summary.md)
 * directly inspired by EchoSphere's lib/enrichment/knowledgeBase.ts.
 */
export function buildLearnerKnowledgeBase(
  selectedNotes: NoteDocument[],
  summaryMd: string,
  weakSpots: WeakSpot[],
  mode: StudyMode
): string {
  const activeWeak = weakSpots.filter((w) => w.status === 'active');

  const selectedNotesBlock = selectedNotes
    .map((n, idx) => {
      const textBudget = selectedNotes.length === 1 ? 6000 : Math.floor(7000 / selectedNotes.length);
      return `--- NOTE ${idx + 1}: ${n.title} (${n.fileName}) ---
Key Concepts: ${n.concepts.join(', ')}
Content:
${n.rawText.slice(0, textBudget)}`;
    })
    .join('\n\n');

  const weakSpotBlock =
    activeWeak.length > 0
      ? activeWeak.map((w) => `• ${w.concept} (from ${w.sourceNoteTitle}): ${w.reason}`).join('\n')
      : '• None flagged yet.';

  const modeDirective =
    mode === 'teach-milo'
      ? `MODE: TEACH MILO (FEYNMAN TECHNIQUE)
- Role reversal: The student is teaching YOU. You are Milo, a sharp, curious study buddy.
- Do NOT lecture or give away answers unprompted. Instead, listen to their explanation (and inspect their whiteboard) and ask targeted "Wait, why does that happen?" or "How does that connect to [past note]?" questions whenever they skip a step or use hand-wavy logic.`
      : mode === 'deep-dive'
      ? `MODE: DEEP DIVE (SOCRATIC MASTERY TUTOR)
- Ask probing "Why / How / What-if" questions grounded in the selected notes.
- NEVER accept vague hand-waving ("it just makes it faster", "it handles it automatically"). Probe once with a sharp follow-up until they explain the mechanism.
- Bridge at least once to related concepts from their past notes in summary.md.`
      : `MODE: QUICK DRILL (RAPID ACTIVE RECALL)
- Keep prompts crisp, high-signal, and focused on active recall and cross-topic intuition.
- Give rapid, accurate feedback with 1-2 sentence explanations grounded in their notes.`;

  return `================================================================================
MILO LEARNER KNOWLEDGE BASE (70% SELECTED NOTES + 30% PERSISTENT SUMMARY.MD)
================================================================================
${modeDirective}

[PRIMARY STUDY MATERIAL (70% FOCUS)]
${selectedNotesBlock}

[GLOBAL LEARNER MEMORY — summary.md (30% CROSS-TOPIC CONTEXT)]
${summaryMd.slice(0, 3000)}

[ACTIVE WEAK SPOTS TO SUBTLY RE-TEST]
${weakSpotBlock}

[STRICT GROUNDING & VALIDATION PROTOCOL]
1. Stay grounded in the student's actual notes and established computer science / domain fundamentals.
2. Never say "Great answer!" to vague, circular, or incorrect claims—kindly pinpoint what's missing and probe deeper.
3. Keep spoken/conversational turns concise (2-3 sentences max) so the session feels like a real back-and-forth study partner.`;
}
