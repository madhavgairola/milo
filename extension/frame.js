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
const miloWrapEl = document.getElementById('milo-wrap');
const miloSvgEl = document.getElementById('milo-svg');
const videoPillEl = document.getElementById('video-pill');
const videoPillDotEl = document.getElementById('video-pill-dot');
const videoTitleEl = document.getElementById('video-title');
const micPillBtn = document.getElementById('mic-pill');

const errBoxEl = document.getElementById('err-box');
const toastEl = document.getElementById('toast');
const cardEl = document.getElementById('card');
let toastTimer = null;

let isOpen = true;
let tabAudioActive = false;
let seeingTitle = '';
let serverOnline = false;

let sessionId = null;
let isMuted = false;
let speaking = false;
let listening = false;
let micBlocked = false;

let analyzing = null; // 'explain-20s' | 'quiz' | 'take-notes' | null
let latestInsight = null;
let selectedOption = null;
let mcqResult = null;
let savedBrainId = null;
let recentContext = [];
let lastFrameSig = '';

let recognition = null;
let recognitionRestartTimer = null;
let currentAudio = null;
let currentBlobUrl = null;
let syncInitialTimer = null;
let syncPollTimer = null;
const pendingPageReqs = new Map();

function pushContext(line) {
  const clean = String(line || '').trim();
  if (!clean) return;
  recentContext = [...recentContext.slice(-9), clean];
}

function cleanVideoTitle(raw) {
  return String(raw || '')
    .replace(/\s*[-–|]\s*YouTube\s*$/i, '')
    .trim();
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

function requestPageContext() {
  const reqId = `ctx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (pendingPageReqs.has(reqId)) {
        pendingPageReqs.delete(reqId);
        resolve(null);
      }
    }, 2500);

    pendingPageReqs.set(reqId, (data) => {
      clearTimeout(timer);
      resolve(data || null);
    });

    try {
      window.parent.postMessage({ source: 'milo-ext', type: 'GET_PAGE_CONTEXT', reqId }, '*');
    } catch {
      clearTimeout(timer);
      pendingPageReqs.delete(reqId);
      resolve(null);
    }
  });
}

function showToast(msg) {
  if (toastTimer) {
    clearTimeout(toastTimer);
    toastTimer = null;
  }
  if (!msg) {
    toastEl.textContent = '';
    toastEl.classList.remove('show');
    return;
  }
  toastEl.textContent = String(msg);
  toastEl.classList.add('show');
  toastTimer = setTimeout(() => {
    toastEl.classList.remove('show');
    toastTimer = null;
  }, 4000);
}

function updateResize() {
  const showMcqCard = Boolean(latestInsight?.generatedMcq);
  window.parent.postMessage(
    {
      source: 'milo-ext',
      type: 'MILO_RESIZE',
      width: showMcqCard ? 276 : 256,
      height: showMcqCard ? 388 : 268,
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
  } else if (isMuted) {
    vdotEl.className = 'vdot muted';
    vstatusTextEl.textContent = 'Muted';
  } else if (listening && isOpen) {
    vdotEl.className = 'vdot live';
    vstatusTextEl.textContent = 'Listening';
  } else {
    vdotEl.className = 'vdot';
    vstatusTextEl.textContent = micBlocked ? 'Mic needed' : 'Ready';
  }

  muteBtn.classList.toggle('hidden', !serverOnline || micBlocked);
  muteBtn.classList.toggle('muted', isMuted);
  muteBtn.title = isMuted ? 'Unmute mic' : 'Mute mic';
  micPillBtn.classList.toggle('show', micBlocked);

  const busyOrSpeaking = Boolean(analyzing) || speaking;
  glowEl.className = busyOrSpeaking
    ? 'glow active'
    : listening && !isMuted && isOpen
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
        : 'Checking your screen...';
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

  // Never show bulky text boxes for explanations — Milo speaks them cleanly out loud!
  if (latestInsight?.savedNote) {
    cardEl.classList.remove('show');
    const msg = latestInsight.savedNote.appended
      ? `Added to ${latestInsight.savedNote.title} ✓`
      : `Saved: ${latestInsight.savedNote.title} ✓`;
    showToast(msg);
    latestInsight = null;
    updateResize();
    return;
  }

  if (!latestInsight || !latestInsight.generatedMcq || !Array.isArray(latestInsight.generatedMcq.options)) {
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
}

function stopRecognition() {
  if (recognitionRestartTimer) {
    clearTimeout(recognitionRestartTimer);
    recognitionRestartTimer = null;
  }
  listening = false;
  if (recognition) {
    const rec = recognition;
    recognition = null;
    try {
      rec.onend = null;
      rec.onresult = null;
      rec.onerror = null;
      rec.stop();
    } catch {}
  }
  renderStatus();
}

function scheduleRestartRecognition(delayMs = 220) {
  if (recognitionRestartTimer) {
    clearTimeout(recognitionRestartTimer);
  }
  recognitionRestartTimer = setTimeout(() => {
    recognitionRestartTimer = null;
    if (isOpen && !isMuted && !speaking && !analyzing && serverOnline && !micBlocked) {
      startRecognition();
    }
  }, delayMs);
}

function stopSpeaking() {
  if (currentAudio) {
    try {
      currentAudio.pause();
      currentAudio.src = '';
    } catch {}
    currentAudio = null;
  }
  if (currentBlobUrl) {
    URL.revokeObjectURL(currentBlobUrl);
    currentBlobUrl = null;
  }
  try {
    window.speechSynthesis?.cancel();
  } catch {}
  speaking = false;
  renderStatus();
}

async function speakText(text) {
  const clean = String(text || '').trim();
  if (!clean || !isOpen) return;

  stopRecognition();
  stopSpeaking();
  speaking = true;
  renderStatus();

  const finishSpeech = () => {
    stopSpeaking();
    scheduleRestartRecognition(260);
  };

  try {
    const res = await fetch(`${MILO_BASE_URL}/api/voice/speak`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: clean, voice: 'ash' }),
    });
    if (!res.ok) throw new Error('TTS fallback');
    if (!isOpen) {
      stopSpeaking();
      return;
    }

    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    currentBlobUrl = url;
    const audio = new Audio(url);
    currentAudio = audio;
    audio.onended = finishSpeech;
    audio.onerror = finishSpeech;
    await audio.play();
    return;
  } catch {
    // Graceful browser TTS fallback if neural TTS fails
    try {
      if (window.speechSynthesis && isOpen) {
        const u = new SpeechSynthesisUtterance(clean);
        u.rate = 1.04;
        u.onend = finishSpeech;
        u.onerror = finishSpeech;
        window.speechSynthesis.speak(u);
        return;
      }
    } catch {}
    finishSpeech();
  }
}

function tokenToMcqIndex(token) {
  switch (String(token || '').toLowerCase()) {
    case 'a':
    case '1':
    case 'one':
      return 0;
    case 'b':
    case '2':
    case 'two':
      return 1;
    case 'c':
    case '3':
    case 'three':
      return 2;
    case 'd':
    case '4':
    case 'four':
      return 3;
    default:
      return null;
  }
}

function matchSpokenMcqOption(spoken, options) {
  if (!Array.isArray(options) || options.length === 0) return null;
  const raw = String(spoken || '').trim();
  if (!raw) return null;

  const hasExplicitVerb = /\b(pick|choose|select|lock\s+in|go\s+with|final\s+answer|my\s+answer\s+is)\b/i.test(raw);
  if (
    (raw.endsWith('?') ||
      /\b(is it|could it be|might it be|what about|why not|tell me|give me|not sure|maybe|wait|explain|hint|confused|think about)\b/i.test(
        raw
      )) &&
    !hasExplicitVerb
  ) {
    return null;
  }

  const clean = raw.replace(/[.!,]+$/g, '').trim();
  if (!clean) return null;
  const words = clean.split(/\s+/).filter(Boolean);

  // Form A: explicit action command
  const formA = clean.match(
    /\b(?:pick|choose|select|lock\s+in|go\s+with|final\s+answer\s+is|my\s+answer\s+is)\s+(?:option\s+|number\s+)?(a|b|c|d|1|2|3|4|one|two|three|four)\b/i
  );
  if (formA) {
    const idx = tokenToMcqIndex(formA[1]);
    return idx !== null && idx < options.length ? idx : null;
  }

  // Form B: short direct option utterance (<= 4 words)
  if (words.length <= 4) {
    const formB1 = clean.match(
      /^(?:(?:it'?s|answer\s+is)\s+)?(?:option|number)\s+(a|b|c|d|1|2|3|4|one|two|three|four)$/i
    );
    if (formB1) {
      const idx = tokenToMcqIndex(formB1[1]);
      return idx !== null && idx < options.length ? idx : null;
    }

    const formB2 = clean.match(/^(?:it'?s\s+)?(a|b|c|d|1|2|3|4)$/i);
    if (formB2) {
      if (words.length === 1 && formB2[1].toLowerCase() === 'a') {
        return null;
      }
      const idx = tokenToMcqIndex(formB2[1]);
      return idx !== null && idx < options.length ? idx : null;
    }
  }

  return null;
}

function handleUserUtterance(text) {
  const clean = String(text || '').trim();
  if (!clean || !isOpen || analyzing || speaking) return;

  pushContext(`Student: ${clean}`);

  const hasUnansweredQuiz = Boolean(latestInsight?.generatedMcq && selectedOption === null);

  // 1) Note-taking (supports "add this to my Transformers notes")
  if (
    /(take|make|create|write|save|jot)\s+(me\s+)?(some\s+|a\s+)?notes?|add\s+(this|it)?\s*to\s+.*notes?|write this down|note this|jot this down|notes?\s+(on|about|from)\s+(this|what|my screen)/i.test(
      clean
    )
  ) {
    void runAction('take-notes', clean);
    return;
  }

  // 2) Anti-spoiler guard on active unanswered quiz
  if (
    hasUnansweredQuiz &&
    /tell me the answer|give me the answer|what'?s the answer|which (option|one) is (right|correct)|just tell me|answer to this/i.test(
      clean
    )
  ) {
    const concept = latestInsight?.generatedMcq?.concept || 'this idea';
    void speakText(
      `Nice try—I'm not handing you the answer! Think carefully about what ${concept} actually does, and pick the option that matches.`
    );
    return;
  }

  // 3) Hands-free voice MCQ option selection
  if (hasUnansweredQuiz && latestInsight?.generatedMcq?.options) {
    const matchedIdx = matchSpokenMcqOption(clean, latestInsight.generatedMcq.options);
    if (matchedIdx !== null) {
      void handleSelectMcq(matchedIdx, true);
      return;
    }
  }

  // 4) Quiz request
  if (/quiz me|test me|add to quiz|quiz on this|ask me a question/i.test(clean)) {
    void runAction('quiz', clean);
    return;
  }

  // 5) Any other spoken question/follow-up -> grounded screen + transcript explanation!
  if (clean.length >= 3) {
    void runAction('explain-20s', clean);
  }
}

function startRecognition() {
  if (recognition || !isOpen || isMuted || speaking || analyzing || !serverOnline || micBlocked) {
    return;
  }
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    showError('Speech recognition is unavailable in this browser.');
    return;
  }

  try {
    const rec = new SpeechRec();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = 'en-US';

    rec.onstart = () => {
      listening = true;
      micBlocked = false;
      renderStatus();
    };

    rec.onresult = (event) => {
      let finalChunk = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        if (res.isFinal && res[0]?.transcript) {
          finalChunk += ' ' + res[0].transcript;
        }
      }
      finalChunk = finalChunk.trim();
      if (finalChunk) {
        handleUserUtterance(finalChunk);
      }
    };

    rec.onerror = (event) => {
      const code = event?.error || '';
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        micBlocked = true;
        stopRecognition();
        renderStatus();
      }
    };

    rec.onend = () => {
      if (recognition === rec) {
        recognition = null;
        listening = false;
        renderStatus();
        scheduleRestartRecognition(200);
      }
    };

    recognition = rec;
    rec.start();
  } catch {
    recognition = null;
    listening = false;
    renderStatus();
  }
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

async function ensureSession() {
  if (sessionId) return sessionId;
  if (!serverOnline) {
    const ok = await checkServerOnline();
    if (!ok) return null;
  }
  try {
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
      return sessionId;
    }
  } catch {}
  return null;
}

async function syncVisibleScreen(isInitial) {
  if (!isOpen || analyzing || !serverOnline) return;
  const activeId = await ensureSession();
  if (!activeId) return;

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
        sessionId: activeId,
        intent: 'passive-watch',
        frames: [frame],
        isInitialSync: Boolean(isInitial),
      }),
    });
    const d = await res.json();
    if (d?.passive?.pageTitle || d?.passive?.whatIsOnScreen) {
      seeingTitle = String(d.passive.pageTitle || d.passive.whatIsOnScreen);
      renderStatus();
    }
  } catch {}
}

async function runAction(intent, userQuestion) {
  if (analyzing) return;
  if (!serverOnline) {
    const ok = await checkServerOnline();
    if (!ok) return;
  }

  stopRecognition();
  stopSpeaking();
  analyzing = intent;
  selectedOption = null;
  mcqResult = null;
  showError(null);
  renderStatus();

  try {
    const activeId = await ensureSession();
    if (!activeId) {
      throw new Error('Could not connect to Milo on localhost:3000.');
    }

    const [win, pageContext] = await Promise.all([
      sendBg({ type: 'CAPTURE_WINDOW' }),
      requestPageContext(),
    ]);

    let frames = [];
    let audioWavBase64 = undefined;

    if (win?.ok) {
      if (win.frameBase64) frames = [win.frameBase64];
      if (win.audioWavBase64) audioWavBase64 = win.audioWavBase64;
      if (typeof win.hasTabAudio === 'boolean') tabAudioActive = win.hasTabAudio;
      if (win.tabTitle) seeingTitle = String(win.tabTitle);
    }
    if (pageContext?.title && !seeingTitle) {
      seeingTitle = String(pageContext.title);
    }

    const res = await fetch(`${MILO_BASE_URL}/api/study/analyze-screen`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: activeId,
        intent,
        frames,
        audioWavBase64,
        pageContext,
        userQuestion: userQuestion ? String(userQuestion).trim() : undefined,
        recentContext,
      }),
    });
    const data = await res.json();
    if (!res.ok || !data.insight) {
      throw new Error(data.error || 'Could not analyze your screen.');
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

    const lineToSpeak =
      intent === 'quiz' && latestInsight.generatedMcq
        ? `${latestInsight.generatedMcq.prompt}`
        : data.spokenSummary || latestInsight.explanation;

    analyzing = null;
    renderCard();
    renderStatus();

    if (lineToSpeak) {
      await speakText(lineToSpeak);
    } else {
      scheduleRestartRecognition(200);
    }
  } catch (err) {
    analyzing = null;
    showError(err?.message || 'Could not reach Milo.');
    renderStatus();
    scheduleRestartRecognition(400);
  }
}

async function handleSelectMcq(idx, speakFeedback = false) {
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
  } catch {
    mcqResult = {
      isCorrect: idx === mcq.correctOptionIndex,
      feedback: mcq.explanation,
    };
  }
  renderCard();
  if (speakFeedback && mcqResult?.feedback) {
    void speakText(mcqResult.feedback);
  }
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
  clearSyncTimers();

  if (!isOpen) {
    stopSpeaking();
    stopRecognition();
    return;
  }

  if (serverOnline && !isMuted && !speaking && !analyzing && !micBlocked) {
    startRecognition();
  }

  syncInitialTimer = setTimeout(() => {
    void syncVisibleScreen(true);
  }, 1000);

  syncPollTimer = setInterval(() => {
    void syncVisibleScreen(false);
  }, 7000);
}

muteBtn.addEventListener('click', () => {
  isMuted = !isMuted;
  if (isMuted) {
    stopRecognition();
  } else {
    startRecognition();
  }
  renderStatus();
});

miloWrapEl.addEventListener('click', () => {
  if (speaking) {
    stopSpeaking();
    scheduleRestartRecognition(150);
  } else if (isMuted) {
    isMuted = false;
    startRecognition();
    renderStatus();
  } else if (!listening && !micBlocked) {
    startRecognition();
  }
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

  if (msg.source === 'milo-content' && msg.type === 'PAGE_CONTEXT_RES' && msg.reqId) {
    const resolver = pendingPageReqs.get(msg.reqId);
    if (resolver) {
      pendingPageReqs.delete(msg.reqId);
      resolver(msg.data);
    }
    return;
  }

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
    micBlocked = false;
    renderStatus();
    if (serverOnline && isOpen && !isMuted) {
      startRecognition();
    }
  }
});

window.addEventListener('beforeunload', () => {
  clearSyncTimers();
  stopSpeaking();
  stopRecognition();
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
