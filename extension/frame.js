const MILO_BASE_URL = 'http://localhost:3000';

const shellEl = document.getElementById('shell');
const offlineEl = document.getElementById('offline');
const retryBtn = document.getElementById('retry-btn');

const vdotEl = document.getElementById('vdot');
const vstatusTextEl = document.getElementById('vstatus-text');
const muteBtn = document.getElementById('mute-btn');
const dashBtn = document.getElementById('dash-btn');
const closeBtn = document.getElementById('close-btn');

const glowEl = document.getElementById('glow');
const miloSvgEl = document.getElementById('milo-svg');
const videoPillEl = document.getElementById('video-pill');
const videoPillDotEl = document.getElementById('video-pill-dot');
const videoTitleEl = document.getElementById('video-title');
const micPillBtn = document.getElementById('mic-pill');

const errBoxEl = document.getElementById('err-box');
const cardEl = document.getElementById('card');

let isOpen = true;
let tabAudioActive = false;
let seeingTitle = '';
let serverOnline = false;

let sessionId = null;
let agentId = null;
let rtcClient = null;
let localMicTrack = null;
let levelInterval = null;
const remoteAudioTracks = new Set();

let voiceConnected = false;
let voiceConnecting = false;
let isMuted = false;
let speaking = false;

let analyzing = null; // 'explain-20s' | 'quiz' | 'take-notes' | null
let latestInsight = null;
let selectedOption = null;
let mcqResult = null;
let savedBrainId = null;
let recentContext = [];
let lastFrameSig = '';
let lastVoiceTriggerAt = 0;

let syncInitialTimer = null;
let syncPollTimer = null;

function pushContext(line) {
  const clean = String(line || '').trim();
  if (!clean) return;
  recentContext = [...recentContext.slice(-9), clean];
}

function sendBg(msg) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(msg, (res) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: chrome.runtime.lastError.message });
          return;
        }
        resolve(res || { ok: false });
      });
    } catch (err) {
      resolve({ ok: false, error: err?.message || 'Extension messaging failed' });
    }
  });
}

function cleanVideoTitle(raw) {
  return String(raw || '')
    .replace(/\s*[-–|]\s*YouTube\s*$/i, '')
    .trim();
}

function updateResize() {
  window.parent.postMessage(
    {
      source: 'milo-ext',
      type: 'MILO_RESIZE',
      width: latestInsight ? 276 : 256,
      height: latestInsight ? 384 : 268,
    },
    '*'
  );
}

function showError(msg) {
  if (!msg) {
    errBoxEl.textContent = '';
    errBoxEl.classList.remove('show');
    return;
  }
  errBoxEl.textContent = String(msg);
  errBoxEl.classList.add('show');
}

function renderStatus() {
  if (speaking) {
    vdotEl.className = 'vdot speaking';
    vstatusTextEl.textContent = 'Speaking';
  } else if (voiceConnected) {
    vdotEl.className = isMuted ? 'vdot muted' : 'vdot live';
    vstatusTextEl.textContent = isMuted ? 'Muted' : 'Listening';
  } else if (voiceConnecting) {
    vdotEl.className = 'vdot';
    vstatusTextEl.textContent = 'Connecting...';
  } else {
    vdotEl.className = 'vdot';
    vstatusTextEl.textContent = 'Ready';
  }

  muteBtn.classList.toggle('hidden', !voiceConnected);
  muteBtn.classList.toggle('muted', isMuted);
  muteBtn.title = isMuted ? 'Unmute mic' : 'Mute mic';

  const busyOrSpeaking = Boolean(analyzing) || speaking;
  glowEl.className = busyOrSpeaking
    ? 'glow active'
    : voiceConnected && !isMuted
    ? 'glow live'
    : 'glow';
  miloSvgEl.classList.toggle('bob', busyOrSpeaking);

  if (analyzing) {
    videoPillEl.classList.add('show');
    videoPillDotEl.className = 'video-pill-dot busy';
    videoTitleEl.textContent =
      analyzing === 'take-notes'
        ? 'Saving note...'
        : analyzing === 'quiz'
        ? 'Building quiz...'
        : 'Checking last 20s...';
  } else {
    const cleaned = cleanVideoTitle(seeingTitle);
    if (cleaned) {
      videoPillEl.classList.add('show');
      videoPillDotEl.className = 'video-pill-dot';
      videoTitleEl.textContent = cleaned;
      videoTitleEl.title = cleaned;
    } else {
      videoPillEl.classList.remove('show');
      videoTitleEl.textContent = '';
    }
  }
}

function renderCard() {
  cardEl.innerHTML = '';
  if (!latestInsight) {
    cardEl.classList.remove('show');
    updateResize();
    return;
  }

  cardEl.classList.add('show');

  const close = document.createElement('button');
  close.className = 'card-close';
  close.type = 'button';
  close.title = 'Dismiss';
  close.textContent = '×';
  close.addEventListener('click', () => {
    latestInsight = null;
    selectedOption = null;
    mcqResult = null;
    renderCard();
  });
  cardEl.appendChild(close);

  if (latestInsight.savedNote) {
    const title = document.createElement('p');
    title.className = 'saved-title';
    title.textContent = `Saved: ${latestInsight.savedNote.title}`;
    const sub = document.createElement('p');
    sub.className = 'saved-sub';
    const count = Array.isArray(latestInsight.savedNote.concepts)
      ? latestInsight.savedNote.concepts.length
      : 0;
    sub.textContent = `Synced to localhost:3000 (${count} concepts)`;
    cardEl.appendChild(title);
    cardEl.appendChild(sub);
    updateResize();
    return;
  }

  if (latestInsight.generatedMcq && Array.isArray(latestInsight.generatedMcq.options)) {
    const mcq = latestInsight.generatedMcq;
    const q = document.createElement('p');
    q.className = 'mcq-q';
    q.textContent = mcq.prompt || '';
    cardEl.appendChild(q);

    const optsWrap = document.createElement('div');
    optsWrap.className = 'mcq-opts';

    mcq.options.forEach((optText, idx) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'mcq-opt';
      b.textContent = String(optText);

      if (selectedOption !== null) {
        b.disabled = true;
        if (idx === mcq.correctOptionIndex) {
          b.classList.add('correct');
        } else if (idx === selectedOption) {
          b.classList.add('wrong');
        } else {
          b.classList.add('dim');
        }
      } else {
        b.addEventListener('click', () => {
          void handleSelectMcq(idx);
        });
      }
      optsWrap.appendChild(b);
    });

    cardEl.appendChild(optsWrap);

    if (mcqResult) {
      const fb = document.createElement('p');
      fb.className = mcqResult.isCorrect ? 'mcq-fb ok' : 'mcq-fb';
      fb.textContent = mcqResult.feedback || '';
      cardEl.appendChild(fb);
    }

    updateResize();
    return;
  }

  if (latestInsight.heardSummary) {
    const heard = document.createElement('p');
    heard.className = 'heard';
    heard.textContent = `“${latestInsight.heardSummary}”`;
    cardEl.appendChild(heard);
  }

  const txt = document.createElement('p');
  txt.className = 'card-text';
  txt.textContent = latestInsight.explanation || '';
  cardEl.appendChild(txt);

  const foot = document.createElement('div');
  foot.className = 'card-foot';
  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = savedBrainId ? 'save-btn done' : 'save-btn';
  saveBtn.disabled = Boolean(savedBrainId);
  saveBtn.textContent = savedBrainId ? 'Saved ✓' : '+ Save';
  saveBtn.addEventListener('click', () => {
    void handleSaveToBrain(saveBtn);
  });
  foot.appendChild(saveBtn);
  cardEl.appendChild(foot);

  updateResize();
}

async function applyAgoraPaused(paused) {
  if (localMicTrack) {
    try {
      await localMicTrack.setMuted(paused ? true : isMuted);
    } catch {}
  }
  remoteAudioTracks.forEach((track) => {
    try {
      track.setVolume(paused ? 0 : 100);
    } catch {}
  });
}

async function stopAgoraVoice() {
  if (levelInterval) {
    clearInterval(levelInterval);
    levelInterval = null;
  }
  remoteAudioTracks.clear();
  if (localMicTrack) {
    try {
      localMicTrack.stop();
      localMicTrack.close();
    } catch {}
    localMicTrack = null;
  }
  if (rtcClient) {
    try {
      await rtcClient.leave();
    } catch {}
    rtcClient = null;
  }
  voiceConnected = false;
  speaking = false;
  renderStatus();
}

async function checkServerOnline() {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2200);
    const res = await fetch(`${MILO_BASE_URL}/api/sessions`, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) throw new Error('Offline');
    serverOnline = true;
    offlineEl.classList.remove('show');
    shellEl.classList.remove('hide');
    return true;
  } catch {
    serverOnline = false;
    shellEl.classList.add('hide');
    offlineEl.classList.add('show');
    return false;
  }
}

async function ensureSessionAndVoice() {
  if (!serverOnline) {
    const ok = await checkServerOnline();
    if (!ok) return;
  }
  if (voiceConnecting) return;

  voiceConnecting = true;
  renderStatus();

  try {
    if (!sessionId) {
      const bpRes = await fetch(`${MILO_BASE_URL}/api/study/blueprint`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          noteIds: [],
          mode: 'screen-buddy',
          channel: 'voice-text',
        }),
      });
      const bpData = await bpRes.json();
      if (bpRes.ok && bpData.sessionId) {
        sessionId = bpData.sessionId;
      }
    }

    if (!sessionId || agentId) return;

    const AgoraRTC = window.AgoraRTC;
    if (!AgoraRTC) return;

    const candidateUid = Math.floor(100000 + Math.random() * 800000);
    const startRes = await fetch(`${MILO_BASE_URL}/api/agora-mllm/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, candidateUid }),
    });
    const startData = await startRes.json();
    if (!startRes.ok || !startData.available || !startData.app_id) return;

    agentId = startData.agent_id;

    AgoraRTC.setLogLevel(3);
    const client = AgoraRTC.createClient({ mode: 'rtc', codec: 'vp8' });
    rtcClient = client;

    client.on('user-published', async (user, mediaType) => {
      if (mediaType !== 'audio') return;
      try {
        await client.subscribe(user, mediaType);
        if (user.audioTrack) {
          remoteAudioTracks.add(user.audioTrack);
          user.audioTrack.play();
          user.audioTrack.setVolume(isOpen ? 100 : 0);
        }
      } catch {}
    });

    client.on('user-unpublished', (user, mediaType) => {
      if (mediaType === 'audio' && user.audioTrack) {
        remoteAudioTracks.delete(user.audioTrack);
      }
    });

    client.on('stream-message', (_uid, payload) => {
      try {
        const str = new TextDecoder('utf8').decode(payload);
        const data = JSON.parse(str);
        if (data?.text) {
          const numUid = Number(data.uid);
          const speaker = numUid === 9991 || numUid === 9999 ? 'milo' : 'user';
          handleTranscript(speaker, String(data.text), Boolean(data.is_final));
        }
      } catch {}
    });

    await client.join(
      startData.app_id,
      startData.channel_name,
      startData.candidate_token,
      candidateUid
    );

    try {
      localMicTrack = await AgoraRTC.createMicrophoneAudioTrack();
      await client.publish([localMicTrack]);
      micPillBtn.classList.remove('show');
    } catch (micErr) {
      const msg = String(micErr?.message || micErr || '');
      if (
        micErr?.name === 'NotAllowedError' ||
        /permission|denied|not allowed|DEVICE_NOT_FOUND/i.test(msg)
      ) {
        micPillBtn.classList.add('show');
      }
      await stopAgoraVoice();
      if (agentId) {
        const stopId = agentId;
        agentId = null;
        fetch(`${MILO_BASE_URL}/api/agora-mllm/stop`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ agent_id: stopId }),
        }).catch(() => {});
      }
      return;
    }

    voiceConnected = true;
    await applyAgoraPaused(!isOpen);

    levelInterval = setInterval(() => {
      if (!rtcClient) return;
      const stats = rtcClient.getRemoteAudioStats();
      let maxLevel = 0;
      Object.values(stats).forEach((s) => {
        if ((s?.receiveLevel ?? 0) > maxLevel) maxLevel = s.receiveLevel;
      });
      const nextSpeaking = isOpen && maxLevel > 8;
      if (nextSpeaking !== speaking) {
        speaking = nextSpeaking;
        renderStatus();
      }
    }, 160);
  } catch (err) {
    console.warn('[Milo Ext] Voice connect fallback:', err?.message || err);
  } finally {
    voiceConnecting = false;
    renderStatus();
  }
}

const MCQ_STOP_WORDS = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'from', 'are', 'was', 'were',
  'have', 'has', 'had', 'not', 'but', 'can', 'will', 'all', 'its', 'into',
  'over', 'more', 'most', 'only', 'than', 'then', 'when', 'what', 'which',
  'option', 'answer', 'choice', 'think', 'about', 'because', 'they', 'their',
]);

function matchSpokenMcqOption(spoken, options) {
  if (!Array.isArray(options) || options.length === 0) return null;
  const clean = String(spoken || '').trim();
  if (!clean) return null;

  const hasExplicitVerb = /\b(pick|choose|select|go\s+with|lock\s+in)\b/i.test(clean);
  if (
    (/\b(is it|could it be|might it be|what about|why not|tell me|give me)\b/i.test(clean) ||
      clean.endsWith('?')) &&
    !hasExplicitVerb
  ) {
    return null;
  }

  const patterns = [
    [0, /\b(option\s*(a|1|one)|number\s*(1|one)|first\s*(one|option|choice)?|(it'?s|answer\s+is|pick|choose|select|go\s+with|lock\s+in)\s+(option\s*)?(a|1|one))\b|^([a1])\.?$/i],
    [1, /\b(option\s*(b|2|two)|number\s*(2|two)|second\s*(one|option|choice)?|(it'?s|answer\s+is|pick|choose|select|go\s+with|lock\s+in)\s+(option\s*)?(b|2|two))\b|^([b2])\.?$/i],
    [2, /\b(option\s*(c|3|three)|number\s*(3|three)|third\s*(one|option|choice)?|(it'?s|answer\s+is|pick|choose|select|go\s+with|lock\s+in)\s+(option\s*)?(c|3|three))\b|^([c3])\.?$/i],
    [3, /\b(option\s*(d|4|four)|number\s*(4|four)|(fourth|last)\s*(one|option|choice)?|(it'?s|answer\s+is|pick|choose|select|go\s+with|lock\s+in)\s+(option\s*)?(d|4|four))\b|^([d4])\.?$/i],
  ];

  for (const [idx, re] of patterns) {
    if (re.test(clean) && idx < options.length) return idx;
  }

  const tokenize = (s) =>
    String(s || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !MCQ_STOP_WORDS.has(w));

  const spokenWords = new Set(tokenize(clean));
  if (spokenWords.size === 0) return null;

  const ranked = options
    .map((opt, idx) => {
      const optWords = Array.from(new Set(tokenize(opt)));
      if (optWords.length === 0) return { idx, overlap: 0, ratio: 0 };
      let overlap = 0;
      for (const w of optWords) {
        if (spokenWords.has(w)) overlap++;
      }
      return { idx, overlap, ratio: overlap / optWords.length };
    })
    .sort((a, b) => b.overlap - a.overlap || b.ratio - a.ratio);

  const best = ranked[0];
  const second = ranked[1] || { overlap: 0, ratio: 0 };
  if (
    best &&
    (best.overlap >= 2 || best.ratio >= 0.45) &&
    best.overlap > second.overlap * 1.4
  ) {
    return best.idx;
  }

  return null;
}

function handleTranscript(speaker, text, isFinal) {
  const clean = String(text || '').trim();
  if (!clean) return;
  if (isFinal) {
    pushContext(`${speaker === 'user' ? 'Student' : 'Milo'}: ${clean}`);
  }
  if (!isOpen || speaker !== 'user' || !isFinal || analyzing) return;

  const lower = clean.toLowerCase();
  const now = Date.now();
  if (now - lastVoiceTriggerAt < 4500) return;

  const hasUnansweredQuiz = Boolean(latestInsight?.generatedMcq && selectedOption === null);

  if (
    /(take|make|create|write|save|jot)\s+(me\s+)?(some\s+|a\s+)?notes?|add\s+(this|it)?\s*to\s+.*notes?|write this down|note this|jot this down|notes?\s+(on|about|from)\s+(this|what|my screen)/i.test(
      clean
    )
  ) {
    lastVoiceTriggerAt = now;
    void runAction('take-notes', clean);
    return;
  }

  if (
    hasUnansweredQuiz &&
    /tell me the answer|give me the answer|what'?s the answer|which (option|one) is (right|correct)|just tell me|answer to this/i.test(
      clean
    )
  ) {
    lastVoiceTriggerAt = now;
    if (agentId) {
      fetch(`${MILO_BASE_URL}/api/agora-mllm/workspace-update`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agent_id: agentId,
          interrupt: true,
          text: '[ANTI-SPOILER GUARD] Student asked for the quiz answer before picking an option. Playfully refuse to reveal the answer and give at most ONE short Socratic hint.',
        }),
      }).catch(() => {});
    }
    return;
  }

  if (hasUnansweredQuiz && latestInsight?.generatedMcq?.options) {
    const matchedIdx = matchSpokenMcqOption(clean, latestInsight.generatedMcq.options);
    if (matchedIdx !== null) {
      lastVoiceTriggerAt = now;
      void handleSelectMcq(matchedIdx);
      return;
    }
  }

  if (/quiz me|test me|add to quiz|quiz on this/i.test(clean)) {
    lastVoiceTriggerAt = now;
    void runAction('quiz', clean);
    return;
  }

  if (
    !hasUnansweredQuiz &&
    (lower.includes('last 20') ||
      lower.includes('explain') ||
      lower.includes('what did') ||
      lower.includes('just happened') ||
      lower.includes('just say') ||
      lower.includes('on my screen') ||
      lower.includes('see my screen') ||
      lower.includes('can you see') ||
      lower.includes('what is this') ||
      lower.includes("what's this") ||
      lower.includes('what am i looking') ||
      lower.includes('look at this') ||
      lower.includes('read this') ||
      lower.includes('this slide') ||
      lower.includes('this code') ||
      lower.includes('this diagram') ||
      lower.includes('this page'))
  ) {
    lastVoiceTriggerAt = now;
    void runAction('explain-20s', clean);
  }
}

async function syncVisibleScreen(isInitial) {
  if (!isOpen || analyzing || !serverOnline) return;
  if (!sessionId) {
    await ensureSessionAndVoice();
  }
  if (!sessionId) return;

  const cap = await sendBg({ type: 'CAPTURE_VISIBLE_TAB' });
  const frame = cap?.frameBase64;
  if (!cap?.ok || !frame) return;

  const sig = `${frame.length}:${frame.slice(120, 200)}:${frame.slice(-120, -40)}`;
  if (!isInitial && sig === lastFrameSig) return;
  lastFrameSig = sig;

  if (cap.tabTitle && !seeingTitle) {
    seeingTitle = String(cap.tabTitle);
    renderStatus();
  }

  try {
    const res = await fetch(`${MILO_BASE_URL}/api/study/analyze-screen`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId,
        intent: 'passive-watch',
        frames: [frame],
        agentId: agentId || undefined,
        isInitialSync: Boolean(isInitial),
      }),
    });
    const d = await res.json();
    if (d?.passive?.pageTitle || d?.passive?.whatIsOnScreen) {
      seeingTitle = String(d.passive.pageTitle || d.passive.whatIsOnScreen);
      renderStatus();
    }
    if (d?.passive?.whatIsOnScreen) {
      pushContext(`Screen: ${d.passive.whatIsOnScreen}`);
    }
  } catch {}
}

async function runAction(intent, userQuestion) {
  if (analyzing) return;
  if (!serverOnline) {
    const ok = await checkServerOnline();
    if (!ok) return;
  }

  analyzing = intent;
  selectedOption = null;
  mcqResult = null;
  showError(null);
  renderStatus();

  try {
    if (!sessionId) {
      await ensureSessionAndVoice();
    }
    if (!sessionId) {
      throw new Error('Could not connect to Milo on localhost:3000.');
    }

    let frames = [];
    let audioWavBase64 = undefined;

    const win = await sendBg({ type: 'CAPTURE_WINDOW' });
    if (win?.ok) {
      if (win.frameBase64) frames = [win.frameBase64];
      if (win.audioWavBase64) audioWavBase64 = win.audioWavBase64;
      if (typeof win.hasTabAudio === 'boolean') {
        tabAudioActive = win.hasTabAudio;
      }
      if (win.tabTitle && !seeingTitle) {
        seeingTitle = String(win.tabTitle);
      }
    } else if (intent !== 'take-notes') {
      throw new Error(win?.error || 'Press Alt+M or use Share Window icon to grant tab access.');
    }

    const res = await fetch(`${MILO_BASE_URL}/api/study/analyze-screen`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId,
        intent,
        frames,
        audioWavBase64,
        userQuestion: userQuestion ? String(userQuestion).trim() : undefined,
        agentId: agentId || undefined,
        recentContext,
      }),
    });
    const data = await res.json();
    if (!res.ok || !data.insight) {
      throw new Error(data.error || 'Action failed.');
    }

    latestInsight = data.insight;
    savedBrainId = data.savedNote?.id || null;

    if (latestInsight.whatIsOnScreen && !seeingTitle) {
      seeingTitle = String(latestInsight.whatIsOnScreen);
    }
    if (latestInsight.heardSummary) {
      pushContext(`Heard: ${latestInsight.heardSummary}`);
    }
    if (latestInsight.explanation) {
      pushContext(`Milo: ${latestInsight.explanation}`);
    }
    renderCard();
  } catch (err) {
    showError(err?.message || 'Could not capture active tab.');
  } finally {
    analyzing = null;
    renderStatus();
  }
}

async function handleSelectMcq(idx) {
  const mcq = latestInsight?.generatedMcq;
  if (!mcq || !sessionId || selectedOption !== null) return;

  selectedOption = idx;
  renderCard();

  try {
    const res = await fetch(`${MILO_BASE_URL}/api/study/turn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId,
        stageId: latestInsight.id,
        action: 'screen-mcq-answer',
        selectedOptionIndex: idx,
        correctOptionIndex: mcq.correctOptionIndex,
        options: mcq.options,
        concept: mcq.concept,
        explanation: mcq.explanation,
      }),
    });
    const data = await res.json();
    mcqResult = {
      isCorrect: Boolean(data.isCorrect ?? idx === mcq.correctOptionIndex),
      feedback: data.feedback || mcq.explanation,
    };

    if (agentId) {
      fetch(`${MILO_BASE_URL}/api/agora-mllm/workspace-update`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agent_id: agentId,
          interrupt: true,
          text: `[QUIZ ANSWERED — USER LOCKED IN OPTION ${idx + 1}]: "${mcq.options[idx]}" for "${mcq.prompt}". Correct answer: "${mcq.options[mcq.correctOptionIndex]}". React briefly in 1 natural sentence.`,
        }),
      }).catch(() => {});
    }
  } catch {
    mcqResult = {
      isCorrect: idx === mcq.correctOptionIndex,
      feedback: mcq.explanation,
    };
  }
  renderCard();
}

async function handleSaveToBrain(btn) {
  if (!latestInsight || savedBrainId) return;
  btn.disabled = true;
  btn.textContent = 'Saving...';
  try {
    const title =
      latestInsight.generatedMcq?.concept ||
      latestInsight.relatedConcepts?.[0] ||
      'Extension Note';
    const res = await fetch(`${MILO_BASE_URL}/api/library/save-screen`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title,
        whatIsOnScreen: latestInsight.whatIsOnScreen,
        heardSummary: latestInsight.heardSummary,
        explanation: latestInsight.explanation,
        concepts: latestInsight.relatedConcepts || [title],
      }),
    });
    const data = await res.json();
    if (res.ok && data.note?.id) {
      savedBrainId = data.note.id;
      btn.className = 'save-btn done';
      btn.textContent = 'Saved ✓';
      return;
    }
  } catch {}
  btn.disabled = false;
  btn.textContent = '+ Save';
}

function clearSyncTimers() {
  if (syncInitialTimer) {
    clearTimeout(syncInitialTimer);
    syncInitialTimer = null;
  }
  if (syncPollTimer) {
    clearInterval(syncPollTimer);
    syncPollTimer = null;
  }
}

function onOpenStateChanged() {
  void applyAgoraPaused(!isOpen);
  clearSyncTimers();

  if (!isOpen) return;

  if (!voiceConnected && !voiceConnecting && !agentId) {
    void ensureSessionAndVoice();
  }

  syncInitialTimer = setTimeout(() => {
    void syncVisibleScreen(true);
  }, 1200);

  syncPollTimer = setInterval(() => {
    void syncVisibleScreen(false);
  }, 7000);
}

muteBtn.addEventListener('click', () => {
  isMuted = !isMuted;
  void applyAgoraPaused(!isOpen);
  renderStatus();
});

dashBtn.addEventListener('click', () => {
  void sendBg({ type: 'OPEN_DASHBOARD' });
});

closeBtn.addEventListener('click', () => {
  isOpen = false;
  onOpenStateChanged();
  window.parent.postMessage({ source: 'milo-ext', type: 'MILO_CLOSE' }, '*');
});

micPillBtn.addEventListener('click', () => {
  void sendBg({ type: 'OPEN_MIC_PERMISSION' });
});

retryBtn.addEventListener('click', () => {
  void boot();
});

window.addEventListener('message', (ev) => {
  const msg = ev.data;
  if (!msg || typeof msg !== 'object') return;
  if (msg.source === 'milo-content' && msg.type === 'MILO_STATE') {
    isOpen = Boolean(msg.open);
    if (typeof msg.audioActive === 'boolean') {
      tabAudioActive = msg.audioActive;
    }
    if (msg.tabTitle && !seeingTitle) {
      seeingTitle = String(msg.tabTitle);
    }
    renderStatus();
    if (serverOnline) {
      onOpenStateChanged();
    }
  }
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === 'MILO_MIC_GRANTED_BROADCAST') {
    micPillBtn.classList.remove('show');
    if (serverOnline && isOpen && !voiceConnected && !voiceConnecting) {
      void ensureSessionAndVoice();
    }
  }
});

window.addEventListener('beforeunload', () => {
  clearSyncTimers();
  void stopAgoraVoice();
  if (agentId) {
    try {
      navigator.sendBeacon(
        `${MILO_BASE_URL}/api/agora-mllm/stop`,
        new Blob([JSON.stringify({ agent_id: agentId })], { type: 'application/json' })
      );
    } catch {}
  }
});

async function boot() {
  renderStatus();
  const ok = await checkServerOnline();
  if (!ok) return;

  const statusRes = await sendBg({ type: 'GET_AUDIO_STATUS' });
  if (statusRes?.ok) {
    if (typeof statusRes.audioActive === 'boolean') tabAudioActive = statusRes.audioActive;
    if (statusRes.tabTitle && !seeingTitle) seeingTitle = String(statusRes.tabTitle);
  }
  renderStatus();
  if (isOpen) {
    onOpenStateChanged();
  }
}

void boot();
