let activeAudioTabId = null;
let standaloneWindowId = null;

async function ensureOffscreenDocument() {
  const existing = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [chrome.runtime.getURL('offscreen.html')],
  });
  if (existing.length > 0) return;

  await chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: ['USER_MEDIA'],
    justification: 'Buffer rolling 20-second tab audio so Milo can explain and quiz on live video audio.',
  });
}

async function stopTabAudio() {
  activeAudioTabId = null;
  try {
    await chrome.runtime.sendMessage({ type: 'OFFSCREEN_STOP_AUDIO' });
  } catch {}
}

chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === activeAudioTabId) {
    void stopTabAudio();
  }
});

chrome.windows.onRemoved.addListener((winId) => {
  if (winId === standaloneWindowId) {
    standaloneWindowId = null;
  }
});

async function openStandalonePocketWindow() {
  if (standaloneWindowId !== null) {
    try {
      const existing = await chrome.windows.get(standaloneWindowId);
      if (existing?.id) {
        await chrome.windows.update(existing.id, { focused: true });
        return;
      }
    } catch {
      standaloneWindowId = null;
    }
  }

  let left = undefined;
  let top = undefined;
  try {
    const current = await chrome.windows.getLastFocused();
    if (
      typeof current?.left === 'number' &&
      typeof current?.top === 'number' &&
      typeof current?.width === 'number' &&
      typeof current?.height === 'number'
    ) {
      left = Math.max(0, current.left + current.width - 320);
      top = Math.max(0, current.top + current.height - 390);
    }
  } catch {}

  const win = await chrome.windows.create({
    url: 'http://localhost:3000/pocket?standalone=1',
    type: 'popup',
    width: 296,
    height: 356,
    left,
    top,
    focused: true,
  });
  standaloneWindowId = win?.id ?? null;
}

async function floatMiloOnTab(tabId, tabTitle) {
  // Ensure content.js is present even on tabs already open before installing extension
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ['content.js'],
  });

  let audioActive = activeAudioTabId === tabId;
  try {
    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
    if (streamId) {
      await ensureOffscreenDocument();
      const res = await chrome.runtime.sendMessage({
        type: 'OFFSCREEN_START_AUDIO',
        streamId,
        tabId,
      });
      if (res?.ok) {
        activeAudioTabId = tabId;
        audioActive = true;
      }
    }
  } catch (err) {
    console.warn('[Milo BG] tabCapture fallback:', err?.message || err);
  }

  await chrome.tabs.sendMessage(tabId, {
    type: 'MILO_EXT_OPEN_FROM_ACTION',
    audioActive,
    tabTitle: tabTitle || '',
  });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string') return false;

  if (msg.type === 'OPEN_MIC_PERMISSION') {
    chrome.tabs
      .create({ url: chrome.runtime.getURL('mic.html'), active: true })
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || 'Could not open mic page' }));
    return true;
  }

  if (msg.type === 'MILO_MIC_GRANTED') {
    chrome.runtime.sendMessage({ type: 'MILO_MIC_GRANTED_BROADCAST' }).catch(() => {});
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === 'OPEN_STANDALONE_POCKET') {
    openStandalonePocketWindow()
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || 'Could not open popup window' }));
    return true;
  }

  if (msg.type === 'FLOAT_ON_ACTIVE_TAB') {
    if (!msg.tabId) {
      sendResponse({ ok: false, error: 'No active tab' });
      return false;
    }
    floatMiloOnTab(msg.tabId, msg.tabTitle)
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || 'Could not inject onto this tab' }));
    return true;
  }

  if (msg.type === 'GET_AUDIO_STATUS') {
    const tabId = sender.tab?.id;
    sendResponse({
      ok: true,
      audioActive: Boolean(tabId && activeAudioTabId === tabId),
      tabTitle: sender.tab?.title || '',
    });
    return false;
  }

  if (msg.type === 'STOP_TAB_AUDIO') {
    void stopTabAudio().then(() => sendResponse({ ok: true }));
    return true;
  }

  if (msg.type === 'OPEN_DASHBOARD') {
    (async () => {
      try {
        const tabs = await chrome.tabs.query({ url: 'http://localhost:3000/*' });
        if (tabs.length > 0 && tabs[0].id) {
          await chrome.tabs.update(tabs[0].id, { active: true });
          if (tabs[0].windowId) {
            await chrome.windows.update(tabs[0].windowId, { focused: true });
          }
        } else {
          await chrome.tabs.create({ url: 'http://localhost:3000' });
        }
        sendResponse({ ok: true });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || 'Failed to open dashboard' });
      }
    })();
    return true;
  }

  if (msg.type === 'CAPTURE_VISIBLE_TAB') {
    (async () => {
      try {
        const winId = sender.tab?.windowId ?? chrome.windows.WINDOW_ID_CURRENT;
        const frameBase64 = await chrome.tabs.captureVisibleTab(winId, {
          format: 'jpeg',
          quality: 75,
        });
        sendResponse({
          ok: true,
          frameBase64,
          tabTitle: sender.tab?.title || '',
          tabUrl: sender.tab?.url || '',
        });
      } catch (err) {
        sendResponse({
          ok: false,
          error: err?.message || 'Click the Milo extension icon on this tab first.',
        });
      }
    })();
    return true;
  }

  if (msg.type === 'CAPTURE_WINDOW') {
    (async () => {
      try {
        const tabId = sender.tab?.id;
        const winId = sender.tab?.windowId ?? chrome.windows.WINDOW_ID_CURRENT;
        const frameBase64 = await chrome.tabs.captureVisibleTab(winId, {
          format: 'jpeg',
          quality: 75,
        });

        let audioWavBase64 = undefined;
        let hasTabAudio = false;

        if (tabId && activeAudioTabId === tabId) {
          try {
            const wavRes = await chrome.runtime.sendMessage({ type: 'OFFSCREEN_GET_WAV' });
            if (wavRes?.ok) {
              hasTabAudio = Boolean(wavRes.hasTabAudio);
              audioWavBase64 = wavRes.audioWavBase64 || undefined;
            }
          } catch {}
        }

        sendResponse({
          ok: true,
          frameBase64,
          audioWavBase64,
          hasTabAudio,
          tabTitle: sender.tab?.title || '',
          tabUrl: sender.tab?.url || '',
        });
      } catch (err) {
        sendResponse({
          ok: false,
          error: err?.message || 'Click the Milo extension icon or press Alt+M to grant tab access.',
        });
      }
    })();
    return true;
  }

  return false;
});
