const TARGET_SAMPLE_RATE = 16000;
const AUDIO_WINDOW_SECONDS = 20;
const AUDIO_BUFFER_SIZE = TARGET_SAMPLE_RATE * AUDIO_WINDOW_SECONDS;

let mediaStream = null;
let audioCtx = null;
let sourceNode = null;
let processorNode = null;
let audioRing = new Float32Array(AUDIO_BUFFER_SIZE);
let audioWriteIdx = 0;
let audioTotalWritten = 0;

function encodeMonoWavBase64(samples, sampleRate) {
  const numSamples = samples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeString = (offset, str) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return 'data:audio/wav;base64,' + btoa(binary);
}

function stopCapture() {
  if (processorNode) {
    try {
      processorNode.disconnect();
    } catch {}
    processorNode = null;
  }
  if (sourceNode) {
    try {
      sourceNode.disconnect();
    } catch {}
    sourceNode = null;
  }
  if (audioCtx) {
    audioCtx.close().catch(() => {});
    audioCtx = null;
  }
  if (mediaStream) {
    mediaStream.getTracks().forEach((t) => t.stop());
    mediaStream = null;
  }
  audioRing.fill(0);
  audioWriteIdx = 0;
  audioTotalWritten = 0;
}

async function startCapture(streamId) {
  stopCapture();

  mediaStream = await navigator.mediaDevices.getUserMedia({
    audio: {
      mandatory: {
        chromeMediaSource: 'tab',
        chromeMediaSourceId: streamId,
      },
    },
    video: false,
  });

  audioCtx = new AudioContext();
  if (audioCtx.state === 'suspended') {
    await audioCtx.resume();
  }

  sourceNode = audioCtx.createMediaStreamSource(mediaStream);
  // Keep tab audio audible to the user!
  sourceNode.connect(audioCtx.destination);

  processorNode = audioCtx.createScriptProcessor(4096, 2, 1);
  const zeroGain = audioCtx.createGain();
  zeroGain.gain.value = 0;

  const step = Math.max(1, audioCtx.sampleRate / TARGET_SAMPLE_RATE);
  processorNode.onaudioprocess = (ev) => {
    const chCount = ev.inputBuffer.numberOfChannels;
    const ch0 = ev.inputBuffer.getChannelData(0);
    const ch1 = chCount > 1 ? ev.inputBuffer.getChannelData(1) : null;

    for (let pos = 0; pos < ch0.length; pos += step) {
      const startIdx = Math.floor(pos);
      const endIdx = Math.min(ch0.length, Math.max(startIdx + 1, Math.floor(pos + step)));
      let sum = 0;
      for (let i = startIdx; i < endIdx; i++) {
        sum += ch1 ? (ch0[i] + ch1[i]) * 0.5 : ch0[i];
      }
      audioRing[audioWriteIdx] = sum / (endIdx - startIdx);
      audioWriteIdx = (audioWriteIdx + 1) % AUDIO_BUFFER_SIZE;
      audioTotalWritten++;
    }
  };

  sourceNode.connect(processorNode);
  processorNode.connect(zeroGain);
  zeroGain.connect(audioCtx.destination);
}

function getLatestWav() {
  const samplesAvailable = Math.min(audioTotalWritten, AUDIO_BUFFER_SIZE);
  if (!mediaStream || samplesAvailable <= TARGET_SAMPLE_RATE * 1.0) {
    return { audioWavBase64: null, hasTabAudio: Boolean(mediaStream) };
  }

  const ordered = new Float32Array(samplesAvailable);
  if (audioTotalWritten < AUDIO_BUFFER_SIZE) {
    ordered.set(audioRing.subarray(0, samplesAvailable));
  } else {
    const tailLen = AUDIO_BUFFER_SIZE - audioWriteIdx;
    ordered.set(audioRing.subarray(audioWriteIdx), 0);
    ordered.set(audioRing.subarray(0, audioWriteIdx), tailLen);
  }

  let energy = 0;
  for (let i = 0; i < ordered.length; i += 8) {
    energy += ordered[i] * ordered[i];
  }

  return {
    audioWavBase64: energy > 1e-6 ? encodeMonoWavBase64(ordered, TARGET_SAMPLE_RATE) : null,
    hasTabAudio: true,
  };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string') return false;

  if (msg.type === 'OFFSCREEN_START_AUDIO') {
    startCapture(msg.streamId)
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || 'Tab audio error' }));
    return true;
  }

  if (msg.type === 'OFFSCREEN_GET_WAV') {
    sendResponse({ ok: true, ...getLatestWav() });
    return false;
  }

  if (msg.type === 'OFFSCREEN_STOP_AUDIO') {
    stopCapture();
    sendResponse({ ok: true });
    return false;
  }

  return false;
});
