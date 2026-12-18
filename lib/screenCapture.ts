'use client';

const TARGET_SAMPLE_RATE = 16000;
const AUDIO_WINDOW_SECONDS = 20;
const AUDIO_BUFFER_SIZE = TARGET_SAMPLE_RATE * AUDIO_WINDOW_SECONDS; // 320,000 samples (~640 KB WAV)
const MAX_KEYFRAMES = 5; // 1 frame every 4s = rolling 20s window

/**
 * Encodes Float32 PCM samples into a 16-bit mono RIFF/WAV base64 string.
 */
export function encodeMonoWavBase64(samples: Float32Array, sampleRate: number): string {
  const numSamples = samples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export interface ScreenWindowCapture {
  frames: string[];
  audioWavBase64?: string;
  hasAudio: boolean;
  audioSecondsBuffered: number;
}

/**
 * Maintains a rolling 20-second ring buffer of compressed screen keyframes AND
 * tab/system audio PCM so Milo can explain or quiz on the exact last 20 seconds.
 */
export class ScreenRollingBuffer {
  private stream: MediaStream | null = null;
  private videoEl: HTMLVideoElement | null = null;
  private captureCanvas: HTMLCanvasElement | null = null;
  private diffCanvas: HTMLCanvasElement | null = null;
  private frames: string[] = [];
  private videoTrack: MediaStreamTrack | null = null;
  private imageCapture: any = null;
  private lastSignature: Uint8ClampedArray | null = null;
  private frameTimer: ReturnType<typeof setInterval> | null = null;
  private lastPassiveAlertAt = 0;

  // Audio ring buffer state
  private audioCtx: AudioContext | null = null;
  private audioProcessor: ScriptProcessorNode | null = null;
  private audioSource: MediaStreamAudioSourceNode | null = null;
  private audioRing = new Float32Array(AUDIO_BUFFER_SIZE);
  private audioWriteIdx = 0;
  private audioTotalWritten = 0;
  private hasAudioTrack = false;

  private onStopCallback?: () => void;

  async start(options?: {
    onSceneChange?: (frameBase64: string, isInitial?: boolean) => void;
    onEnded?: () => void;
  }): Promise<MediaStream> {
    this.onStopCallback = options?.onEnded;

    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 5, max: 10 } },
      audio: true,
    });
    this.stream = stream;

    const videoTrack = stream.getVideoTracks()[0];
    this.videoTrack = videoTrack || null;
    if (videoTrack) {
      videoTrack.onended = () => {
        this.stop();
        this.onStopCallback?.();
      };
      if (typeof window !== 'undefined' && typeof (window as any).ImageCapture === 'function') {
        try {
          this.imageCapture = new (window as any).ImageCapture(videoTrack);
        } catch {
          this.imageCapture = null;
        }
      }
    }

    // Offscreen video + canvases
    const video = document.createElement('video');
    video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;
    await video.play().catch(() => {});
    this.videoEl = video;

    this.captureCanvas = document.createElement('canvas');
    this.diffCanvas = document.createElement('canvas');
    this.diffCanvas.width = 16;
    this.diffCanvas.height = 16;

    // Audio ring buffer setup (if user checked "Share tab audio")
    const audioTracks = stream.getAudioTracks();
    this.hasAudioTrack = audioTracks.length > 0;
    if (this.hasAudioTrack && typeof AudioContext !== 'undefined') {
      try {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        const ctx: AudioContext = new AudioCtx();
        if (ctx.state === 'suspended') {
          await ctx.resume();
        }
        this.audioCtx = ctx;
        const audioOnlyStream = new MediaStream(audioTracks);
        const source = ctx.createMediaStreamSource(audioOnlyStream);
        const processor = ctx.createScriptProcessor(4096, 2, 1);
        const zeroGain = ctx.createGain();
        zeroGain.gain.value = 0; // Mute duplicate output; browser already plays tab audio

        const step = Math.max(1, ctx.sampleRate / TARGET_SAMPLE_RATE);
        processor.onaudioprocess = (ev) => {
          const chCount = ev.inputBuffer.numberOfChannels;
          const ch0 = ev.inputBuffer.getChannelData(0);
          const ch1 = chCount > 1 ? ev.inputBuffer.getChannelData(1) : null;
          for (let pos = 0; pos < ch0.length; pos += step) {
            const startIdx = Math.floor(pos);
            const endIdx = Math.min(ch0.length, Math.max(startIdx + 1, Math.floor(pos + step)));
            let sum = 0;
            for (let i = startIdx; i < endIdx; i++) {
              const s = ch1 ? (ch0[i] + ch1[i]) * 0.5 : ch0[i];
              sum += s;
            }
            const avgSample = sum / (endIdx - startIdx);
            this.audioRing[this.audioWriteIdx] = avgSample;
            this.audioWriteIdx = (this.audioWriteIdx + 1) % AUDIO_BUFFER_SIZE;
            this.audioTotalWritten++;
          }
        };

        source.connect(processor);
        processor.connect(zeroGain);
        zeroGain.connect(ctx.destination);

        this.audioSource = source;
        this.audioProcessor = processor;
      } catch (err) {
        console.warn('[ScreenRollingBuffer] Audio capture fallback:', err);
        this.hasAudioTrack = false;
      }
    }

    // Grab initial keyframe after a 2s settle delay so the screen picker closes cleanly
    setTimeout(async () => {
      if (!this.stream) return;
      const f = await this.grabFreshFrameAsync();
      if (!f) {
        setTimeout(async () => {
          if (!this.stream) return;
          const retry = await this.grabFreshFrameAsync();
          if (retry) {
            this.pushFrame(retry);
            this.computeLuminanceDiffFromCanvas();
            this.lastPassiveAlertAt = Date.now();
            options?.onSceneChange?.(retry, true);
          }
        }, 1000);
        return;
      }
      this.pushFrame(f);
      this.computeLuminanceDiffFromCanvas();
      this.lastPassiveAlertAt = Date.now();
      options?.onSceneChange?.(f, true);
    }, 2000);

    // Sample keyframes every 4s into rolling 20s window (works reliably in background tabs via ImageCapture)
    this.frameTimer = setInterval(async () => {
      if (!this.stream) return;
      const frame = await this.grabFreshFrameAsync();
      if (!frame) return;
      this.pushFrame(frame);

      const diff = this.computeLuminanceDiffFromCanvas();
      const now = Date.now();
      if (
        (diff > 0.045 && now - this.lastPassiveAlertAt > 6000) ||
        (diff > 0.012 && now - this.lastPassiveAlertAt > 12000)
      ) {
        this.lastPassiveAlertAt = now;
        options?.onSceneChange?.(frame, false);
      }
    }, 4000);

    return stream;
  }

  private async grabFreshFrameAsync(): Promise<string | null> {
    if (this.imageCapture && this.videoTrack?.readyState === 'live' && this.captureCanvas) {
      let bitmap: ImageBitmap | null = null;
      try {
        bitmap = await this.imageCapture.grabFrame();
        if (bitmap && bitmap.width > 0 && bitmap.height > 0) {
          const maxW = 1024;
          const scale = Math.min(1, maxW / bitmap.width);
          const w = Math.round(bitmap.width * scale);
          const h = Math.round(bitmap.height * scale);

          this.captureCanvas.width = w;
          this.captureCanvas.height = h;
          const ctx = this.captureCanvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(bitmap, 0, 0, w, h);
            if (this.diffCanvas) {
              const dctx = this.diffCanvas.getContext('2d');
              dctx?.drawImage(bitmap, 0, 0, 16, 16);
            }
            return this.captureCanvas.toDataURL('image/jpeg', 0.72);
          }
        }
      } catch {
        // Fallback cleanly to videoEl below
      } finally {
        if (bitmap && typeof bitmap.close === 'function') {
          bitmap.close();
        }
      }
    }
    return this.grabFrame();
  }

  private grabFrame(): string | null {
    if (!this.videoEl || !this.captureCanvas) return null;
    const vw = this.videoEl.videoWidth;
    const vh = this.videoEl.videoHeight;
    if (!vw || !vh) return null;

    const maxW = 1024;
    const scale = Math.min(1, maxW / vw);
    const w = Math.round(vw * scale);
    const h = Math.round(vh * scale);

    this.captureCanvas.width = w;
    this.captureCanvas.height = h;
    const ctx = this.captureCanvas.getContext('2d');
    if (!ctx) return null;

    ctx.drawImage(this.videoEl, 0, 0, w, h);
    if (this.diffCanvas) {
      const dctx = this.diffCanvas.getContext('2d');
      dctx?.drawImage(this.videoEl, 0, 0, 16, 16);
    }
    return this.captureCanvas.toDataURL('image/jpeg', 0.72);
  }

  private pushFrame(frame: string) {
    this.frames.push(frame);
    if (this.frames.length > MAX_KEYFRAMES) {
      this.frames.shift();
    }
  }

  private computeLuminanceDiffFromCanvas(): number {
    if (!this.diffCanvas) return 0;
    const ctx = this.diffCanvas.getContext('2d');
    if (!ctx) return 0;
    const data = ctx.getImageData(0, 0, 16, 16).data;
    const sig = new Uint8ClampedArray(256);
    for (let i = 0; i < 256; i++) {
      const idx = i * 4;
      sig[i] = Math.round(0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2]);
    }
    if (!this.lastSignature) {
      this.lastSignature = sig;
      return 0;
    }
    let totalDiff = 0;
    for (let i = 0; i < 256; i++) {
      totalDiff += Math.abs(sig[i] - this.lastSignature[i]) / 255;
    }
    this.lastSignature = sig;
    return totalDiff / 256;
  }

  getStream(): MediaStream | null {
    return this.stream;
  }

  hasAudio(): boolean {
    return this.hasAudioTrack;
  }

  private buildWindowCapture(): ScreenWindowCapture {
    const selectedFrames = this.frames.slice(-3);
    let audioWavBase64: string | undefined;
    const samplesAvailable = Math.min(this.audioTotalWritten, AUDIO_BUFFER_SIZE);

    if (this.hasAudioTrack && samplesAvailable > TARGET_SAMPLE_RATE * 1.5) {
      const ordered = new Float32Array(samplesAvailable);
      if (this.audioTotalWritten < AUDIO_BUFFER_SIZE) {
        ordered.set(this.audioRing.subarray(0, samplesAvailable));
      } else {
        const tailLen = AUDIO_BUFFER_SIZE - this.audioWriteIdx;
        ordered.set(this.audioRing.subarray(this.audioWriteIdx), 0);
        ordered.set(this.audioRing.subarray(0, this.audioWriteIdx), tailLen);
      }

      // Check RMS so we don't upload pure digital silence
      let energy = 0;
      for (let i = 0; i < ordered.length; i += 8) {
        energy += ordered[i] * ordered[i];
      }
      if (energy > 1e-6) {
        audioWavBase64 = encodeMonoWavBase64(ordered, TARGET_SAMPLE_RATE);
      }
    }

    return {
      frames: selectedFrames,
      audioWavBase64,
      hasAudio: this.hasAudioTrack,
      audioSecondsBuffered: Math.round(samplesAvailable / TARGET_SAMPLE_RATE),
    };
  }

  captureWindow(): ScreenWindowCapture {
    const fresh = this.grabFrame();
    if (fresh) this.pushFrame(fresh);
    return this.buildWindowCapture();
  }

  async captureWindowAsync(): Promise<ScreenWindowCapture> {
    const fresh = await this.grabFreshFrameAsync();
    if (fresh) this.pushFrame(fresh);
    return this.buildWindowCapture();
  }

  stop(): void {
    if (this.frameTimer) {
      clearInterval(this.frameTimer);
      this.frameTimer = null;
    }
    if (this.audioProcessor) {
      try {
        this.audioProcessor.disconnect();
      } catch {}
      this.audioProcessor = null;
    }
    if (this.audioSource) {
      try {
        this.audioSource.disconnect();
      } catch {}
      this.audioSource = null;
    }
    if (this.audioCtx) {
      this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    this.videoTrack = null;
    this.imageCapture = null;
    this.videoEl = null;
    this.frames = [];
    this.lastSignature = null;
    this.audioTotalWritten = 0;
    this.audioWriteIdx = 0;
    this.hasAudioTrack = false;
  }
}
