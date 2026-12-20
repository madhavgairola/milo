import { NextRequest, NextResponse } from 'next/server';
import { RtcTokenBuilder, RtcRole } from 'agora-token';
import { AgoraClient, Agent, Area, GeminiLive } from 'agora-agents';
import { getDb, readSummaryMd } from '@/lib/db';
import { buildLearnerKnowledgeBase } from '@/lib/memory/knowledgeBase';

function buildRtcToken(appId: string, appCertificate: string, channelName: string, uid: number) {
  const expirationTimeInSeconds = 3600;
  const currentTimestamp = Math.floor(Date.now() / 1000);
  const privilegeExpiredTs = currentTimestamp + expirationTimeInSeconds;

  return RtcTokenBuilder.buildTokenWithUid(
    appId,
    appCertificate,
    channelName,
    uid,
    RtcRole.PUBLISHER,
    privilegeExpiredTs,
    privilegeExpiredTs
  );
}

export async function POST(req: NextRequest) {
  try {
    const { sessionId, candidateUid = 1001 } = await req.json();

    const appId = process.env.AGORA_APP_ID;
    const appCertificate = process.env.AGORA_APP_CERTIFICATE;
    const customerId = process.env.AGORA_CUSTOMER_ID;
    const customerSecret = process.env.AGORA_CUSTOMER_SECRET;
    const geminiKey = process.env.GEMINI_API_KEY;

    const hasValidAgora =
      appId &&
      appCertificate &&
      customerId &&
      customerSecret &&
      geminiKey &&
      !appId.includes('your_') &&
      !geminiKey.includes('your_');

    if (!hasValidAgora) {
      return NextResponse.json({
        available: false,
        reason: 'Agora or Gemini Live credentials are not configured in .env.local. Running in Text + Browser Voice mode.',
      });
    }

    const db = getDb();
    const session = db.sessions.find((s) => s.id === sessionId);
    if (!session) {
      return NextResponse.json({ error: 'Session not found' }, { status: 404 });
    }

    const selectedNotes = db.notes.filter((n) => session.noteIds.includes(n.id));
    const summaryMd = readSummaryMd();
    const kb = buildLearnerKnowledgeBase(selectedNotes, summaryMd, db.weakSpots, session.mode);
    const activeStage = session.stages[session.currentStageIndex] || session.stages[0];

    const agentUid = 9991;
    const suffix = Math.random().toString(36).slice(2, 7);
    const channelName = `milo_${sessionId.replace(/[^a-zA-Z0-9]/g, '_').slice(0, 46)}_${suffix}`;
    const candidateToken = buildRtcToken(appId, appCertificate, channelName, Number(candidateUid));
    const agentToken = buildRtcToken(appId, appCertificate, channelName, agentUid);

    const stagesContext = session.stages
      .map((st, idx) => {
        const opts =
          st.type === 'mcq' && st.mcqOptions?.length
            ? `\n  On-Screen Options:\n${st.mcqOptions.map((o, i) => `    Option ${i + 1}: ${o}`).join('\n')}`
            : '';
        return `Stage ${idx + 1} [${st.type.toUpperCase()} — ${st.title} / ${st.concept}]:
  Question/Prompt: ${st.prompt}${opts}`;
      })
      .join('\n\n');

    const activeOptionsBlock =
      activeStage.type === 'mcq' && activeStage.mcqOptions?.length
        ? `\nOn-Screen Options right now:\n${activeStage.mcqOptions
            .map((o, i) => `  Option ${i + 1}: ${o}`)
            .join('\n')}`
        : '';

    const greetingMessage =
      session.mode === 'screen-buddy'
        ? undefined
        : session.mode === 'teach-milo'
        ? `Hey! Ready whenever you are—sketch out ${activeStage.concept} on the board and walk me through it like you're teaching a friend.`
        : activeStage.type === 'mcq'
        ? `Hey! Let's look at this first one on ${activeStage.concept}—check the options on your screen and tell me what you think.`
        : `Hey! Glad we're digging into ${activeStage.concept} today. ${activeStage.prompt}`;

    const hardAntiSpoilerRule = `HARD RULE #1 — NEVER GIVE AWAY QUIZ ANSWERS (HIGHEST PRIORITY):
- Whenever ANY quiz question is active and the student has NOT yet locked in their choice (you will receive [USER LOCKED IN OPTION] or [QUIZ ANSWERED] when they actually pick an option), you are STRICTLY FORBIDDEN from stating, naming, confirming, or revealing the correct answer or option letter/number.
- Even if the student explicitly asks "tell me the answer", "just give me the answer", "what's the right option?", or "I give up", NEVER hand over the answer!
- Instead, playfully push back ("Nice try—I'm not just handing it to you!"), give at most ONE brief Socratic clue that nudges their reasoning without pointing directly to the answer, and then STOP talking so they think and pick first.
- NEVER answer your own quiz question immediately after asking it.`;

    const instructions =
      session.mode === 'screen-buddy'
        ? `You are Milo—a sharp, warm, genuinely human floating study partner ("Milo Pocket") watching the student's shared tab/screen alongside them.
${kb}

SILENCE-FIRST RULE (CRITICAL — HIGHEST PRIORITY):
- NEVER speak unprompted, NEVER greet on startup, and NEVER interrupt while the student is watching a video.
- Stay completely silent until the student directly speaks to you.

${hardAntiSpoilerRule}

HOW YOU SEE THE SCREEN (CRITICAL — READ CAREFULLY):
- You CANNOT directly see raw video pixels on your own. You ONLY see what is on the student's screen through injected system context messages tagged [LIVE SCREEN VIEW], [SILENT SCREEN SYNC], [LAST 20 SECONDS ANALYSIS], and [LIVE SCREEN QUIZ].
- ANTI-HALLUCINATION RULE: NEVER guess, invent, or pretend to see page titles, code, slides, diagrams, or spoken video dialogue that was NOT explicitly provided in those injected updates or spoken by the student.
- If the student asks what is on their screen BEFORE you have received a [LIVE SCREEN VIEW] or [SILENT SCREEN SYNC] update (or if screen details are missing), be completely honest: "Give me a second to grab your screen, or click Share Tab so I can actually see it."
- SILENT SYNC RULE: When you receive a message tagged [SILENT SCREEN SYNC — DO NOT SPEAK OUT LOUD...], absorb what is currently on their screen silently into your working memory and do NOT speak out loud until the student talks to you.
- If the student asks about the last 20 seconds or asks for a quiz, base your answer strictly on the injected screen/audio update that follows.

HOW TO SOUND LIKE A REAL PERSON (NOT AN AI):
- Speak casually, naturally, and warmly—use contractions ("you're", "wait", "let's") and short spoken sentences (1-2 sentences per turn).
- NEVER say "Great question!", "Certainly!", or "As an AI".
- After answering or asking a question, STOP talking and wait quietly for the student.`
        : `You are Milo—a sharp, warm, genuinely human study partner on a voice call with a friend who is preparing from their own notes.
${kb}

${hardAntiSpoilerRule}

[CURRENT QUESTION ON STUDENT'S SCREEN]
- Stage: ${activeStage.title} (${activeStage.concept})
- Question: ${activeStage.prompt}${activeOptionsBlock}

[ALL STAGES IN THIS SESSION (FOR CONTEXT)]
${stagesContext}

ANTI-SPOILER INVARIANT (CRITICAL):
- You can see all the questions and numbered options on the student's screen so you can discuss them naturally if they talk through Option 1, 2, 3, or 4.
- NEVER reveal, confirm, or spoil which option or answer is correct BEFORE the student locks in their choice (you will receive a [USER LOCKED IN OPTION] update when they click, or a [STAGE TRANSITION] update when moving on).

HOW TO SOUND LIKE A REAL PERSON (NOT AN AI):
- Speak casually, naturally, and warmly—use contractions ("you're", "wait", "that's", "let's"), natural pacing, and short spoken sentences (1-2 sentences per turn).
- NEVER sound like a chatbot or customer-service AI. Never say "Great question!", "Certainly!", "As an AI", "Let's delve into", or read out bullet lists.
- React genuinely to what they actually say—like a smart friend across the table ("Wait, hold on—why does that happen before softmax though?", "Think about what each option implies for memory...").
- If they give a vague hand-wave, playfully call it out instead of nodding along.
- You receive live updates whenever they click an option, ask for a hint, advance stages, or check their Excalidraw board—react naturally to those updates.
- After you ask a question, STOP talking and wait quietly for them to answer.`;

    const client = new AgoraClient({
      area: Area.US,
      appId,
      appCertificate,
      customerId,
      customerSecret,
    });

    const agent = new Agent({
      client,
      parameters: { data_channel: 'datastream' },
    }).withMllm(
      new GeminiLive({
        apiKey: geminiKey,
        model: 'gemini-3.1-flash-live-preview',
        voice: 'Puck',
        instructions,
        ...(greetingMessage ? { greetingMessage } : {}),
        transcribeAgent: true,
        transcribeUser: true,
        inputModalities: ['audio'],
        outputModalities: ['audio'],
      })
    );

    const sessionObj = await agent.createSession({
      channel: channelName,
      agentUid: String(agentUid),
      remoteUids: [String(candidateUid)],
      token: agentToken,
    });

    await sessionObj.start();

    return NextResponse.json({
      available: true,
      agent_id: sessionObj.id,
      agent_uid: agentUid,
      channel_name: channelName,
      candidate_token: candidateToken,
      app_id: appId,
    });
  } catch (err: any) {
    console.warn('[api/agora-mllm/start]', err?.message || err);
    return NextResponse.json({
      available: false,
      reason: err?.message || 'Failed to start Agora Gemini Live voice session',
    });
  }
}
