const statusDot = document.getElementById('status-dot');
const statusText = document.getElementById('status-text');
const shareBtn = document.getElementById('share-btn');
const floatBtn = document.getElementById('float-btn');
const dashBtn = document.getElementById('dash-btn');
const noteEl = document.getElementById('note');

function showNote(msg) {
  noteEl.textContent = msg;
  noteEl.style.display = 'block';
}

async function checkLocalServer() {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1800);
    const res = await fetch('http://localhost:3000/api/sessions', { signal: controller.signal });
    clearTimeout(timer);
    if (res.ok) {
      statusDot.className = 'dot ok';
      statusText.textContent = 'localhost:3000';
      return;
    }
  } catch {}
  statusDot.className = 'dot err';
  statusText.textContent = 'offline';
  showNote('Start Milo on localhost:3000 (npm run dev / npm start) first.');
}

shareBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'OPEN_STANDALONE_POCKET' }, () => {
    window.close();
  });
});

floatBtn.addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;

  const url = tab.url || '';
  if (
    url.startsWith('chrome://') ||
    url.startsWith('edge://') ||
    url.startsWith('chrome-extension://') ||
    url.startsWith('http://localhost:3000') ||
    url.startsWith('http://127.0.0.1:3000')
  ) {
    showNote('On this page, use "Share Tab / Window" above instead.');
    return;
  }

  chrome.runtime.sendMessage(
    { type: 'FLOAT_ON_ACTIVE_TAB', tabId: tab.id, tabTitle: tab.title || '' },
    (res) => {
      if (chrome.runtime.lastError || !res?.ok) {
        showNote(
          res?.error ||
            chrome.runtime.lastError?.message ||
            'Could not attach here—use "Share Tab / Window" instead.'
        );
        return;
      }
      window.close();
    }
  );
});

dashBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'OPEN_DASHBOARD' }, () => {
    window.close();
  });
});

void checkLocalServer();
