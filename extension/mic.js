const statusEl = document.getElementById('status');
const retryBtn = document.getElementById('retry-btn');

async function requestMic() {
  retryBtn.style.display = 'none';
  statusEl.className = '';
  statusEl.textContent = 'Asking for microphone access...';

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((t) => t.stop());

    statusEl.className = 'ok';
    statusEl.textContent = 'Mic enabled! You can close this tab.';

    chrome.runtime.sendMessage({ type: 'MILO_MIC_GRANTED' }, () => {
      void chrome.runtime.lastError;
    });

    setTimeout(() => {
      window.close();
    }, 700);
  } catch (err) {
    statusEl.className = 'err';
    statusEl.textContent =
      err?.name === 'NotAllowedError'
        ? 'Microphone permission was blocked. Click the lock icon or Try Again.'
        : err?.message || 'Could not access microphone.';
    retryBtn.style.display = 'inline-block';
  }
}

retryBtn.addEventListener('click', () => {
  void requestMic();
});

void requestMic();
