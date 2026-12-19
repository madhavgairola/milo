import fs from 'fs';
import path from 'path';
import { NextRequest, NextResponse } from 'next/server';
import { AgoraClient, Area } from 'agora-agents';
import { callMultimodalJsonModel, transcribeWavAudio } from '@/lib/aiClient';
import {
  computeHash,
  getDb,
  getUploadsDir,
  MiloMood,
  NoteDocument,
  readSummaryMd,
  saveDb,
  ScreenInsight,
} from '@/lib/db';
import { buildLearnerKnowledgeBase } from '@/lib/memory/knowledgeBase';
import { extractNoteMetadata, resynthesizeSummaryMd } from '@/lib/memory/synthesizer';

interface AiScreenResponse {
  whatIsOnScreen: string;
  heardSummary?: string;
  explanation: string;
  spokenSummary?: string;
  noteTitle?: string;
  coreIdea?: string;
  takeaways?: string[];
  connections?: string;
  relatedConcepts: string[];
  bridgedNoteTitle?: string | null;
  miloMood?: MiloMood;
  generatedMcq?: {
    concept: string;
    prompt: string;
    options: string[];
    correctOptionIndex: number;
    explanation: string;
  } | null;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      sessionId,
      intent = 'explain-20s',
      frames = [],
      audioWavBase64,
      userQuestion,
      agentId,
      recentContext = [],
      isInitialSync = false,
      pageContext,
    } = body;

    const safePageContext =
      pageContext && typeof pageContext === 'object'
        ? {
            title: String(pageContext.title || '').trim(),
            url: String(pageContext.url || '').trim(),
            currentTime:
              typeof pageContext.currentTime === 'number' ? pageContext.currentTime : undefined,
            recentTranscript: String(pageContext.recentTranscript || '').trim().slice(0, 2200),
            visibleText: String(pageContext.visibleText || '').trim().slice(0, 1800),
          }
        : null;

    const safeRecentContext: string[] = Array.isArray(recentContext)
      ? recentContext.map((c) => String(c).trim()).filter(Boolean).slice(-10)
      : [];

    if (!sessionId) {
      return NextResponse.json({ error: 'Missing sessionId' }, { status: 400 });
    }

    const db = getDb();
    const session = db.sessions.find((s) => s.id === sessionId);
    if (!session) {
      return NextResponse.json({ error: 'Session not found' }, { status: 404 });
    }

    const safeFrames: string[] = Array.isArray(frames) ? frames.filter(Boolean).slice(-4) : [];
    const selectedNotes =
      session.noteIds.length > 0
        ? db.notes.filter((n) => session.noteIds.includes(n.id))
        : db.notes.slice(0, 4);

    const summaryMd = readSummaryMd();
    const kb =
      selectedNotes.length > 0
        ? buildLearnerKnowledgeBase(selectedNotes, summaryMd, db.weakSpots, session.mode)
        : `LEARNER SUMMARY.MD:\n${summaryMd}`;

    const hasAudio = Boolean(audioWavBase64 && String(audioWavBase64).length > 64);

    if (intent === 'passive-watch') {
      const passiveFallback = {
        pageTitle: 'Shared Screen',
        whatIsOnScreen: 'Viewing study material on screen.',
        relatedConcepts: [] as string[],
      };
      const passiveRes = await callMultimodalJsonModel<{
        pageTitle?: string;
        whatIsOnScreen: string;
        relatedConcepts: string[];
      }>({
        systemPrompt: `You accurately read and describe what is visibly displayed on the student's shared screen right now.
STRICT RULE: Describe ONLY text, headings, code, diagrams, math, or UI that are actually legible in the image. Never guess unseen words.
Return ONLY valid JSON:
{
  "pageTitle": "2-8 word exact heading, slide title, or video/tab title legible on screen",
  "whatIsOnScreen": "2-4 factual sentences capturing exact visible headings, key bullets, code/equations, or diagram elements.",
  "relatedConcepts": ["Concept 1", "Concept 2", "Concept 3"]
}`,
        userPrompt: `Notes context:\n${summaryMd.slice(0, 1200)}\n\nRead the attached screen image carefully and extract its exact visible heading and content.`,
        imagesBase64: safeFrames.slice(-1),
        fallback: passiveFallback,
        temperature: 0.15,
      });

      const pageLabel = String(passiveRes.pageTitle || passiveFallback.pageTitle).trim();
      const visualSummary = String(passiveRes.whatIsOnScreen || passiveFallback.whatIsOnScreen).trim();

      return NextResponse.json({
        passive: {
          pageTitle: pageLabel,
          whatIsOnScreen: visualSummary,
          relatedConcepts: Array.isArray(passiveRes.relatedConcepts)
            ? passiveRes.relatedConcepts.map(String).slice(0, 3)
            : [],
        },
      });
    }

    const audioTranscript = hasAudio ? await transcribeWavAudio(audioWavBase64) : null;
    const captionTranscript = safePageContext?.recentTranscript || '';
    const effectiveTranscript = [
      audioTranscript ? `Audio (Whisper): ${audioTranscript}` : '',
      captionTranscript ? `Video captions (last ~25s): ${captionTranscript}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    const audioAvailableForAnalysis = Boolean(effectiveTranscript || hasAudio);

    const intentInstruction =
      intent === 'take-notes'
        ? `INTENT: TAKE STRUCTURED STUDY NOTES FROM WHAT THE STUDENT IS STUDYING
- Synthesize a crisp, genuinely useful study note directly from what the student is currently studying on their shared screen${safeFrames.length ? ' (read the visible slides, code, diagrams, equations, or headings closely)' : ''}${audioAvailableForAnalysis ? ', the verbatim spoken audio' : ''}, and recent session discussion.
- Set "noteTitle" to a concise 2-6 word topic title (NOT generic like "Study Note").
- Set "coreIdea" to 1-2 crisp sentences explaining the core mechanism/concept.
- Set "takeaways" to an array of 3-5 concrete bullet point strings capturing specific formulas, steps, or mechanisms (single-line each, no newlines inside strings).
- Set "connections" to 1 sentence linking genuinely to an existing note in summary.md, or "" if none.
- Keep "explanation" to 1 crisp sentence confirming what was saved, and "spokenSummary" to 1 warm spoken sentence confirming Milo wrote the note down.
- Set "generatedMcq": null.`
        : intent === 'quiz'
        ? `INTENT: QUIZ ON SCREEN + LAST 20 SECONDS
- Carefully inspect the attached screen keyframes (ordered oldest -> newest over the last ~20 seconds)${audioAvailableForAnalysis ? ' AND read the verbatim 20-second spoken transcript / listen to the attached audio clip' : ''}.
- Create ONE crisp, high-signal 4-option MCQ testing whether the student truly understands the mechanism/idea currently shown or just explained—NOT trivia about UI chrome.
- If a concept connects genuinely to one of their existing notes in summary.md, set "bridgedNoteTitle" to that note's title; otherwise null.
- Return "generatedMcq" with 4 realistic options and varied "correctOptionIndex" (0-3).`
        : `INTENT: EXPLAIN THE LAST 20 SECONDS
- Carefully inspect the attached screen keyframes (ordered oldest -> newest over the last ~20 seconds)${audioAvailableForAnalysis ? ' AND read the verbatim 20-second spoken transcript / listen to the attached audio clip' : ''}.
- Explain clearly and intuitively what just happened in those 20 seconds—connecting what was visually shown${audioAvailableForAnalysis ? ' and actually spoken' : ''} directly to concepts in the student's existing notes where genuinely relevant.
- Keep "explanation" crisp (2-4 sentences) and "spokenSummary" ultra-natural (1-2 conversational spoken sentences).
- Set "generatedMcq": null.`;

    const groundingRule = effectiveTranscript
      ? `GROUNDING RULE: Base your response strictly on the attached keyframes (if any), the VERBATIM VIDEO/AUDIO TRANSCRIPT below, visible page context, and recent conversation. Do NOT invent quotes or claims that were neither shown on screen nor spoken.`
      : hasAudio
      ? `GROUNDING RULE: Tab audio is attached as a file, though Whisper returned no transcript. Inspect the attached audio file, keyframes, and page context carefully; never invent spoken dialogue.`
      : safeFrames.length === 0 && !safePageContext?.visibleText
      ? `GROUNDING RULE: NO SCREEN FRAMES OR SPOKEN AUDIO WERE CAPTURED — synthesize strictly from RECENT CONVERSATION / SESSION CONTEXT below without inventing unseen details.`
      : `GROUNDING RULE: NO SPOKEN AUDIO WAS CAPTURED — base your response strictly on the visible screen keyframes${safePageContext?.visibleText ? ', visible page text' : ''}${safeRecentContext.length ? ', and recent session context' : ''} and DO NOT guess or invent dialogue from the video.`;

    const systemPrompt = `You are Milo's Multimodal Screen Buddy (Vision + Audio Understanding).
${kb}

${intentInstruction}

${groundingRule}

Return ONLY valid JSON:
{
  "whatIsOnScreen": "1 crisp sentence describing what slide/video/code/diagram or topic is in focus",
  "heardSummary": "${audioAvailableForAnalysis ? 'Concise summary of what was actually spoken (or empty string if silent)' : ''}",
  "explanation": "Clear explanation grounded strictly in screen + notes${audioTranscript ? ' + spoken audio' : ''}",
  "spokenSummary": "1-2 short, casual spoken sentences like a real friend explaining it across a desk—use contractions, no stiff textbook phrasing or robotic narration",${
    intent === 'take-notes'
      ? `
  "noteTitle": "2-6 word topic title",
  "coreIdea": "1-2 sentences explaining the core concept",
  "takeaways": ["Takeaway 1", "Takeaway 2", "Takeaway 3"],
  "connections": "1 sentence linking to existing notes or empty string",`
      : ''
  }
  "relatedConcepts": ["Concept 1", "Concept 2"],
  "bridgedNoteTitle": "Existing note title if genuinely related, else null",
  "miloMood": "curious | impressed | thinking",
  "generatedMcq": ${
    intent === 'quiz'
      ? `{
    "concept": "2-4 word concept",
    "prompt": "Clear quiz question grounded in the screen/audio",
    "options": ["Option 1", "Option 2", "Option 3", "Option 4"],
    "correctOptionIndex": 0,
    "explanation": "1-2 sentence explanation of the right answer"
  }`
      : 'null'
  }
}`;

    const userPrompt = `Note Titles in Library: ${db.notes.map((n) => n.title).join(', ') || 'None yet'}
${safePageContext?.title ? `PAGE TITLE: ${safePageContext.title}` : ''}
${safePageContext?.url ? `PAGE URL: ${safePageContext.url}` : ''}
${typeof safePageContext?.currentTime === 'number' ? `VIDEO TIMESTAMP: ${Math.floor(safePageContext.currentTime)}s` : ''}
${userQuestion ? `Student asked: "${userQuestion}"` : ''}
${
  safeRecentContext.length > 0
    ? `RECENT CONVERSATION / SESSION CONTEXT:\n${safeRecentContext.map((c) => `- ${c}`).join('\n')}`
    : ''
}
${
  effectiveTranscript
    ? `VERBATIM VIDEO / AUDIO TRANSCRIPT (LAST ~25 SECONDS):\n"""\n${effectiveTranscript}\n"""`
    : hasAudio
    ? 'Tab audio WAV is attached for direct listening.'
    : 'NO SPOKEN AUDIO OR CAPTIONS WERE CAPTURED (do not guess spoken dialogue).'
}
${
  safePageContext?.visibleText
    ? `VISIBLE PAGE TEXT:\n"""\n${safePageContext.visibleText}\n"""`
    : ''
}
Attached: ${safeFrames.length} screen keyframe(s)${hasAudio ? ' + 20-second tab audio WAV' : ''}.`;

    const fallback: AiScreenResponse = {
      whatIsOnScreen: 'Shared study material on screen.',
      heardSummary: hasAudio ? 'Captured the last 20 seconds of tab audio.' : undefined,
      explanation:
        intent === 'quiz'
          ? 'Generated a quick comprehension check from your current screen.'
          : 'Based on your screen, focus on the core mechanism connecting the visual step shown to the underlying concept in your notes.',
      spokenSummary:
        intent === 'quiz'
          ? 'Let’s test what’s on your screen right now—take a look at the question and tell me what you think.'
          : 'Here’s what’s happening in that last snippet—notice how the step on screen drives the main mechanism.',
      relatedConcepts: selectedNotes[0]?.concepts?.slice(0, 2) || ['Screen Concept'],
      bridgedNoteTitle: null,
      miloMood: 'curious',
      generatedMcq:
        intent === 'quiz'
          ? {
              concept: selectedNotes[0]?.concepts?.[0] || 'Screen Concept',
              prompt: 'What is the primary purpose of the mechanism currently shown on your screen?',
              options: [
                'It transforms or routes information efficiently to solve the core bottleneck.',
                'It disables all intermediate state updates completely.',
                'It forces sequential blocking on every step.',
                'It removes all context dependencies.',
              ],
              correctOptionIndex: 0,
              explanation: 'Understanding the cause-and-effect on screen lets you reconstruct it without notes.',
            }
          : null,
    };

    const aiRes = await callMultimodalJsonModel<AiScreenResponse>({
      systemPrompt,
      userPrompt,
      imagesBase64: safeFrames,
      audioWavBase64: audioTranscript ? undefined : audioWavBase64,
      fallback,
      temperature: 0.25,
    });

    // Shuffle MCQ options with Fisher-Yates so correct answer isn't stuck on index 0
    let finalMcq: ScreenInsight['generatedMcq'] | undefined;
    if (intent === 'quiz' && aiRes.generatedMcq && Array.isArray(aiRes.generatedMcq.options)) {
      const rawOpts = aiRes.generatedMcq.options.slice(0, 4).map(String);
      if (rawOpts.length >= 2) {
        const origIdx = Math.max(
          0,
          Math.min(rawOpts.length - 1, Number(aiRes.generatedMcq.correctOptionIndex ?? 0))
        );
        const tagged = rawOpts.map((text, i) => ({ text, isCorrect: i === origIdx }));
        for (let i = tagged.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [tagged[i], tagged[j]] = [tagged[j], tagged[i]];
        }
        finalMcq = {
          concept: String(aiRes.generatedMcq.concept || aiRes.relatedConcepts?.[0] || 'Screen Check'),
          prompt: String(aiRes.generatedMcq.prompt),
          options: tagged.map((t) => t.text),
          correctOptionIndex: tagged.findIndex((t) => t.isCorrect),
          explanation: String(aiRes.generatedMcq.explanation || ''),
        };
      }
    }

    const insight: ScreenInsight = {
      id: `scr_${Date.now()}`,
      intent,
      timestamp: new Date().toISOString(),
      whatIsOnScreen: String(aiRes.whatIsOnScreen || fallback.whatIsOnScreen),
      heardSummary: audioTranscript
        ? audioTranscript
        : captionTranscript
        ? captionTranscript
        : hasAudio && aiRes.heardSummary
        ? String(aiRes.heardSummary)
        : undefined,
      explanation: String(aiRes.explanation || fallback.explanation),
      relatedConcepts: Array.isArray(aiRes.relatedConcepts)
        ? aiRes.relatedConcepts.map(String).slice(0, 4)
        : [],
      bridgedNoteTitle: aiRes.bridgedNoteTitle ? String(aiRes.bridgedNoteTitle) : undefined,
      generatedMcq: finalMcq,
    };

    let savedNoteResult:
      | { id: string; title: string; concepts: string[]; appended?: boolean }
      | undefined;
    if (intent === 'take-notes') {
      const noteTitle = String(
        aiRes.noteTitle || aiRes.relatedConcepts?.[0] || 'Pocket Study Note'
      ).trim();
      const coreIdea = String(aiRes.coreIdea || insight.whatIsOnScreen || '').trim();
      const takeaways = Array.isArray(aiRes.takeaways)
        ? aiRes.takeaways.map((t) => String(t).trim()).filter(Boolean)
        : insight.explanation
        ? [insight.explanation]
        : [];
      const connections = String(aiRes.connections || '').trim();

      // Match an existing named note when user says e.g. "add this to my Transformers notes"
      const qLower = String(userQuestion || '').toLowerCase();
      const wantsAppend = /\b(add|append|put|save|update|include)\b.*\b(to|into|in)\b.*\bnotes?\b/i.test(qLower);
      const genericTitleWords = new Set([
        'notes', 'note', 'fundamentals', 'introduction', 'basics', 'overview',
        'study', 'guide', 'with', 'from', 'into', 'this', 'that', 'about', 'what',
        'and', 'the', 'for', 'smart', 'modern',
      ]);

      let targetExistingNote: NoteDocument | undefined;
      let bestMatchCount = 0;
      for (const n of db.notes) {
        const titleWords = n.title
          .toLowerCase()
          .replace(/[^a-z0-9\s]/g, ' ')
          .split(/\s+/)
          .filter((w) => w.length >= 4 && !genericTitleWords.has(w));
        let matches = 0;
        for (const w of titleWords) {
          if (qLower.includes(w)) matches++;
        }
        if (matches > bestMatchCount) {
          bestMatchCount = matches;
          targetExistingNote = n;
        }
      }
      if (!targetExistingNote && wantsAppend && aiRes.bridgedNoteTitle) {
        const bridgedLower = String(aiRes.bridgedNoteTitle).trim().toLowerCase();
        targetExistingNote = db.notes.find((n) => n.title.toLowerCase() === bridgedLower);
      }

      const now = new Date().toISOString();

      if (targetExistingNote && (bestMatchCount >= 1 || wantsAppend)) {
        const sectionBlock = [
          `\n\n## ${noteTitle}`,
          coreIdea ? coreIdea : '',
          takeaways.length ? `\n${takeaways.map((t) => `- ${t}`).join('\n')}` : '',
        ]
          .filter(Boolean)
          .join('\n');

        const updatedRaw = `${targetExistingNote.rawText.trimEnd()}${sectionBlock}\n`;
        if (targetExistingNote.sourcePath) {
          try {
            if (fs.existsSync(targetExistingNote.sourcePath)) {
              fs.writeFileSync(targetExistingNote.sourcePath, updatedRaw, 'utf-8');
            }
          } catch {}
        }

        const meta = await extractNoteMetadata(targetExistingNote.title, updatedRaw);
        targetExistingNote.rawText = updatedRaw;
        targetExistingNote.contentHash = computeHash(updatedRaw);
        targetExistingNote.wordCount = updatedRaw.split(/\s+/).length;
        targetExistingNote.summary = meta.summary;
        targetExistingNote.concepts = Array.from(
          new Set([
            ...(targetExistingNote.concepts || []),
            ...(insight.relatedConcepts || []),
            ...meta.concepts,
          ])
        ).slice(0, 10);
        targetExistingNote.updatedAt = now;

        saveDb(db);
        await resynthesizeSummaryMd(db);

        savedNoteResult = {
          id: targetExistingNote.id,
          title: targetExistingNote.title,
          concepts: targetExistingNote.concepts,
          appended: true,
        };
        insight.savedNote = savedNoteResult;
        insight.explanation = `Added "${noteTitle}" to your ${targetExistingNote.title} notes.`;
        aiRes.spokenSummary =
          aiRes.spokenSummary || `Done—I added "${noteTitle}" to your ${targetExistingNote.title} notes.`;
      } else {
        const rawText = [
          `# ${noteTitle}`,
          coreIdea ? `\n## Core Idea\n${coreIdea}` : '',
          audioTranscript ? `\n## Spoken Summary\n- ${audioTranscript}` : captionTranscript ? `\n## Spoken Summary\n- ${captionTranscript}` : '',
          takeaways.length
            ? `\n## Key Takeaways\n${takeaways.map((t) => `- ${t}`).join('\n')}`
            : '',
          connections ? `\n## Connections\n- ${connections}` : '',
        ]
          .filter(Boolean)
          .join('\n');

        const uploadsDir = getUploadsDir();
        const safeSlug =
          noteTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'pocket-note';
        const fileName = `${safeSlug}.md`;
        const storedPath = path.join(uploadsDir, `${Date.now()}_${fileName}`);
        fs.writeFileSync(storedPath, rawText, 'utf-8');

        const meta = await extractNoteMetadata(noteTitle, rawText);
        const mergedConcepts = Array.from(
          new Set([...(insight.relatedConcepts || []), ...meta.concepts])
        ).slice(0, 6);

        const newNote: NoteDocument = {
          id: `note_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          title: noteTitle,
          fileName,
          sourceType: 'screen-capture',
          sourcePath: storedPath,
          contentHash: computeHash(rawText),
          rawText,
          summary: meta.summary,
          concepts: mergedConcepts,
          wordCount: rawText.split(/\s+/).length,
          createdAt: now,
          updatedAt: now,
        };

        db.notes.push(newNote);
        saveDb(db);
        await resynthesizeSummaryMd(db);

        savedNoteResult = {
          id: newNote.id,
          title: newNote.title,
          concepts: newNote.concepts,
          appended: false,
        };
        insight.savedNote = savedNoteResult;
        if (!aiRes.explanation) {
          insight.explanation = `Saved "${newNote.title}" to your library & brain map.`;
        }
      }
    }

    const activeStage = session.stages[session.currentStageIndex] || session.stages[0];
    const spokenText = String(aiRes.spokenSummary || aiRes.explanation || insight.whatIsOnScreen);

    session.miloMood = aiRes.miloMood || 'curious';
    session.turns.push({
      id: `turn_scr_${Date.now()}`,
      stageId: activeStage?.id || 'stage_1',
      speaker: 'milo',
      text:
        intent === 'take-notes' && savedNoteResult
          ? `[Saved Note] ${savedNoteResult.title}`
          : intent === 'quiz' && finalMcq
          ? `[Screen Quiz] ${finalMcq.prompt}`
          : `[Last 20s] ${insight.explanation}`,
      timestamp: new Date().toISOString(),
    });
    saveDb(db);

    if (agentId) {
      if (intent === 'take-notes' && savedNoteResult) {
        await pushAgentThink(
          agentId,
          `[NOTE SAVED TO LIBRARY] Saved structured study note "${savedNoteResult.title}" into the student's library and summary.md. Confirm briefly in 1 warm, natural sentence.`,
          'interrupt'
        );
      } else if (intent === 'quiz' && finalMcq) {
        const optsList = finalMcq.options.map((o, i) => `Option ${i + 1}: ${o}`).join('\n');
        await pushAgentThink(
          agentId,
          `[LIVE SCREEN QUIZ LAUNCHED]\nWhat's on their screen: ${insight.whatIsOnScreen}\n${
            insight.heardSummary ? `What was just spoken: ${insight.heardSummary}\n` : ''
          }Question now on student's screen: ${finalMcq.prompt}\n${optsList}\nIntroduce this screen quiz naturally in 1-2 short sentences.\nANTI-SPOILER: NEVER reveal or confirm which option is correct even if they say "tell me the answer"—playfully refuse and give only 1 brief Socratic clue until you receive [QUIZ ANSWERED].`,
          'interrupt'
        );
      } else {
        await pushAgentThink(
          agentId,
          `[LAST 20 SECONDS ANALYSIS]\nScreen visual: ${insight.whatIsOnScreen}\n${
            insight.heardSummary ? `Audio heard: ${insight.heardSummary}\n` : ''
          }Explanation to deliver naturally like a human study buddy: ${spokenText} ${insight.explanation}`,
          'interrupt'
        );
      }
    }

    return NextResponse.json({
      insight,
      spokenSummary: spokenText,
      savedNote: savedNoteResult,
      session,
    });
  } catch (err: any) {
    console.error('[api/study/analyze-screen]', err);
    return NextResponse.json({ error: err?.message || 'Screen analysis failed' }, { status: 500 });
  }
}

async function pushAgentThink(
  agentId: string,
  text: string,
  mode: 'inject' | 'interrupt' = 'interrupt'
): Promise<void> {
  const appId = process.env.AGORA_APP_ID;
  const appCertificate = process.env.AGORA_APP_CERTIFICATE;
  const customerId = process.env.AGORA_CUSTOMER_ID;
  const customerSecret = process.env.AGORA_CUSTOMER_SECRET;
  if (!appId || !appCertificate || !customerId || !customerSecret) return;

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
      text,
      on_listening_action: mode === 'interrupt' ? 'interrupt' : 'inject',
      on_thinking_action: mode === 'interrupt' ? 'interrupt' : 'append',
      on_speaking_action: mode === 'interrupt' ? 'interrupt' : 'append',
    });
  } catch (err: any) {
    console.warn('[analyze-screen] agentThink warning:', err?.message || err);
  }
}
