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
const cardEl = document.getElementById('card');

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

function updateResize() {
  window.parent.postMessage(
    {
      source: 'milo-ext',
      type: 'MILO_RESIZE',
      width: latestInsight ? 276 : 256,
      height: latestInsight ? 388 : 268,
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
    title.textContent = latestInsight.savedNote.appended
      ? `Added to ${latestInsight.savedNote.title} ✓`
      : `Saved: ${latestInsight.savedNote.title} ✓`;
    const sub = document.createElement('p');
    sub.className = 'saved-sub';
    const count = Array.isArray(latestInsight.savedNote.concepts)
      ? latestInsight.savedNote.concepts.length
      : 0;
    sub.textContent = latestInsight.savedNote.appended
      ? `Updated note on localhost:3000 (${count} concepts)`
      : `Synced to localhost:3000 (${count} concepts)`;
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
      body: JSON.stringify({ text: clean, voice: 'onyx' }),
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

    analyzing = null;
    renderCard();
    renderStatus();

    const lineToSpeak =
      intent === 'quiz' && latestInsight.generatedMcq
        ? `${latestInsight.generatedMcq.prompt}`
        : data.spokenSummary || latestInsight.explanation;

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
