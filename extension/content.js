(() => {
  if (window.__miloFloatingExtensionInjected) return;
  window.__miloFloatingExtensionInjected = true;

  // --- YouTube Caption & Transcript Collector ---
  const captionHistory = [];
  let cachedVideoId = null;
  let cachedTranscriptSegments = null;
  let lastCaptionText = '';

  function isYouTube() {
    return /(^|\.)youtube\.com$/i.test(location.hostname);
  }

  function getYouTubeVideoId() {
    try {
      return new URL(location.href).searchParams.get('v') || null;
    } catch {
      return null;
    }
  }

  function getCurrentVideoTime() {
    const v = document.querySelector('video');
    return v && typeof v.currentTime === 'number' && !Number.isNaN(v.currentTime)
      ? v.currentTime
      : 0;
  }

  function recordDomCaption() {
    if (!isYouTube()) return;
    const segs = document.querySelectorAll('.ytp-caption-segment');
    if (!segs || segs.length === 0) return;
    const text = Array.from(segs)
      .map((s) => (s.textContent || '').trim())
      .filter(Boolean)
      .join(' ');
    if (!text || text === lastCaptionText) return;
    lastCaptionText = text;
    const nowSec = getCurrentVideoTime();
    captionHistory.push({ t: nowSec, wall: Date.now(), text });
    const cutoff = Date.now() - 45000;
    while (captionHistory.length > 0 && captionHistory[0].wall < cutoff) {
      captionHistory.shift();
    }
  }

  if (isYouTube()) {
    setInterval(recordDomCaption, 600);
  }

  function extractCaptionTracksFromText(raw) {
    const marker = '"captionTracks":[';
    const idx = raw.indexOf(marker);
    if (idx === -1) return null;
    const start = idx + '"captionTracks":'.length;
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let i = start; i < raw.length; i++) {
      const ch = raw[i];
      if (inStr) {
        if (esc) {
          esc = false;
        } else if (ch === '\\') {
          esc = true;
        } else if (ch === '"') {
          inStr = false;
        }
        continue;
      }
      if (ch === '"') {
        inStr = true;
      } else if (ch === '[') {
        depth++;
      } else if (ch === ']') {
        depth--;
        if (depth === 0) {
          try {
            return JSON.parse(raw.slice(start, i + 1));
          } catch {
            return null;
          }
        }
      }
    }
    return null;
  }

  async function ensureYouTubeTranscript(videoId) {
    if (!videoId) return null;
    if (cachedVideoId === videoId && Array.isArray(cachedTranscriptSegments)) {
      return cachedTranscriptSegments;
    }
    cachedVideoId = videoId;
    cachedTranscriptSegments = null;

    try {
      let tracks = null;
      const scripts = document.querySelectorAll('script');
      for (const s of scripts) {
        const txt = s.textContent || '';
        if (txt.includes('"captionTracks":[')) {
          tracks = extractCaptionTracksFromText(txt);
          if (tracks && tracks.length) break;
        }
      }

      if (!tracks || !tracks.length) {
        const htmlRes = await fetch(location.href, { credentials: 'include' });
        const html = await htmlRes.text();
        tracks = extractCaptionTracksFromText(html);
      }

      if (!tracks || !tracks.length) return null;

      const picked =
        tracks.find((t) => /^en(-|$)/i.test(t.languageCode || '') && t.kind !== 'asr') ||
        tracks.find((t) => /^en(-|$)/i.test(t.languageCode || '')) ||
        tracks[0];
      if (!picked?.baseUrl) return null;

      const baseUrl = picked.baseUrl.replace(/\\u0026/g, '&');
      const sep = baseUrl.includes('?') ? '&' : '?';
      const url = baseUrl.includes('fmt=') ? baseUrl : `${baseUrl}${sep}fmt=json3`;

      const jsonRes = await fetch(url);
      if (!jsonRes.ok) return null;
      const data = await jsonRes.json();
      const events = Array.isArray(data?.events) ? data.events : [];
      const segments = [];
      for (const ev of events) {
        if (!Array.isArray(ev.segs)) continue;
        const text = ev.segs
          .map((seg) => seg.utf8 || '')
          .join('')
          .replace(/\s+/g, ' ')
          .trim();
        if (!text) continue;
        const startSec = (ev.tStartMs || 0) / 1000;
        const durSec = (ev.dDurationMs || 2500) / 1000;
        segments.push({ startSec, endSec: startSec + durSec, text });
      }
      cachedTranscriptSegments = segments;
      return segments;
    } catch {
      return null;
    }
  }

  async function collectPageContext() {
    if (isYouTube()) {
      const videoId = getYouTubeVideoId();
      const currentTime = getCurrentVideoTime();
      const segments = await ensureYouTubeTranscript(videoId);
      let recentTranscript = '';

      if (segments && segments.length > 0) {
        const winStart = Math.max(0, currentTime - 25);
        const winEnd = currentTime + 1.5;
        recentTranscript = segments
          .filter((s) => s.endSec >= winStart && s.startSec <= winEnd)
          .map((s) => s.text)
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
      }

      if (!recentTranscript && captionHistory.length > 0) {
        const cutoff = Date.now() - 28000;
        recentTranscript = captionHistory
          .filter((c) => c.wall >= cutoff)
          .map((c) => c.text)
          .join(' ')
          .trim();
      }

      return {
        title: document.title || '',
        url: location.href,
        currentTime: Math.round(currentTime),
        recentTranscript,
      };
    }

    const visibleText = (document.body?.innerText || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 1500);

    return {
      title: document.title || '',
      url: location.href,
      visibleText,
    };
  }

  // --- Floating Shadow DOM Widget ---
  const host = document.createElement('div');
  host.id = 'milo-ext-shadow-host';
  host.style.cssText =
    'position:fixed;right:20px;bottom:20px;z-index:2147483647;font-family:system-ui,-apple-system,sans-serif;';
  document.documentElement.appendChild(host);

  const shadow = host.attachShadow({ mode: 'open' });

  const style = document.createElement('style');
  style.textContent = `
    .wrap {
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 10px;
    }
    .popover {
      width: 256px;
      height: 268px;
      border-radius: 20px;
      overflow: hidden;
      background: #0b0b0d;
      border: 1px solid rgba(255, 255, 255, 0.1);
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.68);
      transition: width 160ms ease, height 160ms ease, opacity 140ms ease, transform 140ms ease;
      display: none;
    }
    .popover.open {
      display: block;
    }
    .popover iframe {
      width: 100%;
      height: 100%;
      border: 0;
      display: block;
      background: #0b0b0d;
    }
    .fab {
      position: relative;
      width: 54px;
      height: 54px;
      border-radius: 9999px;
      background: #131316;
      border: 1px solid rgba(255, 255, 255, 0.14);
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55);
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      padding: 0;
      transition: transform 150ms ease, border-color 150ms ease, box-shadow 150ms ease;
    }
    .fab:hover {
      transform: scale(1.06);
      border-color: rgba(245, 158, 11, 0.65);
      box-shadow: 0 14px 36px rgba(245, 158, 11, 0.18);
    }
    .fab.active {
      border-color: rgba(245, 158, 11, 0.85);
    }
    .dot {
      position: absolute;
      top: 3px;
      right: 3px;
      width: 9px;
      height: 9px;
      border-radius: 9999px;
      background: #34d399;
      border: 2px solid #0b0b0d;
      display: none;
    }
    .dot.show {
      display: block;
    }
  `;
  shadow.appendChild(style);

  const wrap = document.createElement('div');
  wrap.className = 'wrap';

  const popover = document.createElement('div');
  popover.className = 'popover';

  const fab = document.createElement('button');
  fab.className = 'fab';
  fab.type = 'button';
  fab.title = 'Talk to Milo';
  fab.innerHTML = `
    <svg viewBox="0 0 64 64" width="34" height="34" aria-hidden="true">
      <rect x="24" y="6" width="16" height="10" rx="2" fill="#18181b" stroke="#f59e0b" stroke-width="1"/>
      <rect x="20" y="14" width="24" height="3" rx="1.5" fill="#f59e0b"/>
      <path d="M32 16 L38 26 L50 28 L41 36 L44 48 L32 42 L20 48 L23 36 L14 28 L26 26 Z" fill="#facc15" stroke="#f59e0b" stroke-width="1.5" stroke-linejoin="round"/>
      <circle cx="27" cy="31" r="2.2" fill="#111827"/>
      <circle cx="37" cy="31" r="2.2" fill="#111827"/>
      <circle cx="23.5" cy="34" r="2" fill="#f472b6" opacity="0.65"/>
      <circle cx="40.5" cy="34" r="2" fill="#f472b6" opacity="0.65"/>
      <path d="M28 35 Q32 39 36 35" fill="none" stroke="#111827" stroke-width="2" stroke-linecap="round"/>
    </svg>
    <span class="dot"></span>
  `;
  const dot = fab.querySelector('.dot');

  wrap.appendChild(popover);
  wrap.appendChild(fab);
  shadow.appendChild(wrap);

  let isOpen = false;
  let audioActive = false;
  let extFrame = null;

  function syncFrameState() {
    if (!extFrame || !extFrame.contentWindow) return;
    extFrame.contentWindow.postMessage(
      {
        source: 'milo-content',
        type: 'MILO_STATE',
        open: isOpen,
        audioActive,
        tabTitle: document.title || '',
      },
      '*'
    );
  }

  function ensureIframe() {
    if (extFrame) return;
    extFrame = document.createElement('iframe');
    extFrame.src = chrome.runtime.getURL('frame.html');
    extFrame.allow = 'microphone; autoplay';
    extFrame.addEventListener('load', () => {
      syncFrameState();
    });
    popover.appendChild(extFrame);
  }

  function setOpen(nextOpen) {
    isOpen = nextOpen;
    if (isOpen) {
      ensureIframe();
      popover.classList.add('open');
      fab.classList.add('active');
    } else {
      popover.classList.remove('open');
      fab.classList.remove('active');
    }
    dot.classList.toggle('show', isOpen || audioActive);
    syncFrameState();
  }

  fab.addEventListener('click', () => {
    if (!isOpen) {
      chrome.runtime.sendMessage({ type: 'GET_AUDIO_STATUS' }, (res) => {
        if (res && typeof res.audioActive === 'boolean') {
          audioActive = res.audioActive;
        }
        setOpen(true);
      });
    } else {
      setOpen(false);
    }
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === 'MILO_EXT_OPEN_FROM_ACTION') {
      audioActive = Boolean(msg.audioActive);
      setOpen(true);
    }
  });

  window.addEventListener('message', (ev) => {
    const msg = ev.data;
    if (!msg || msg.source !== 'milo-ext') return;

    if (msg.type === 'MILO_RESIZE') {
      if (msg.width) popover.style.width = `${Number(msg.width)}px`;
      if (msg.height) popover.style.height = `${Number(msg.height)}px`;
    } else if (msg.type === 'MILO_CLOSE') {
      setOpen(false);
    } else if (msg.type === 'GET_PAGE_CONTEXT' && msg.reqId) {
      void collectPageContext().then((data) => {
        if (extFrame && extFrame.contentWindow) {
          extFrame.contentWindow.postMessage(
            {
              source: 'milo-content',
              type: 'PAGE_CONTEXT_RES',
              reqId: msg.reqId,
              data,
            },
            '*'
          );
        }
      });
    }
  });
})();
