'use client';

import type AgoraRTC from 'agora-rtc-sdk-ng';
import type { IAgoraRTCClient, IMicrophoneAudioTrack, IAgoraRTCRemoteUser } from 'agora-rtc-sdk-ng';

let AgoraRTCInstance: typeof AgoraRTC | null = null;
let rtcClient: IAgoraRTCClient | null = null;
let localMicTrack: IMicrophoneAudioTrack | null = null;
let levelInterval: ReturnType<typeof setInterval> | null = null;
const remoteAudioTracks = new Set<any>();

async function getAgoraRTC(): Promise<typeof AgoraRTC> {
  if (!AgoraRTCInstance) {
    AgoraRTCInstance = (await import('agora-rtc-sdk-ng')).default;
  }
  return AgoraRTCInstance;
}

export interface AgoraVoiceHandlers {
  onTranscript: (speaker: 'user' | 'milo', text: string, isFinal: boolean) => void;
  onRemoteAudioLevel?: (level: number) => void;
  onConnectionChange?: (connected: boolean) => void;
}

export async function startAgoraVoice(
  appId: string,
  channel: string,
  uid: number,
  token: string,
  handlers: AgoraVoiceHandlers
): Promise<IAgoraRTCClient> {
  await stopAgoraVoice().catch(() => {});

  const AgoraRTC = await getAgoraRTC();
  AgoraRTC.setLogLevel(3);

  AgoraRTC.onAutoplayFailed = () => {
    const resume = () => {
      remoteAudioTracks.forEach((track) => {
        try {
          track.play();
        } catch {
          // ignore
        }
      });
      window.removeEventListener('pointerdown', resume);
      window.removeEventListener('keydown', resume);
    };
    window.addEventListener('pointerdown', resume, { once: true });
    window.addEventListener('keydown', resume, { once: true });
  };

  const client = AgoraRTC.createClient({ mode: 'rtc', codec: 'vp8' });
  rtcClient = client;

  client.on('user-published', async (user: IAgoraRTCRemoteUser, mediaType) => {
    if (mediaType !== 'audio') return;
    try {
      await client.subscribe(user, mediaType);
      if (user.audioTrack) {
        remoteAudioTracks.add(user.audioTrack);
        user.audioTrack.play();
      }
    } catch (err) {
      console.error('[agoraClient] subscribe error:', err);
    }
  });

  client.on('user-unpublished', (user: IAgoraRTCRemoteUser, mediaType) => {
    if (mediaType === 'audio' && user.audioTrack) {
      remoteAudioTracks.delete(user.audioTrack);
    }
  });

  const streamChunkMap = new Map<string, { parts: string[]; total: number }>();
  let lastFinalUserText = '';
  let lastFinalUserTs = 0;

  client.on('stream-message', (_uid: number, payload: Uint8Array) => {
    try {
      const str = new TextDecoder('utf8').decode(payload);
      let jsonStr = str;

      // Decode Agora ConvoAI 4-part chunked format: messageId|partIdx|totalParts|base64Json
      if (str.includes('|') && !str.trimStart().startsWith('{')) {
        const pipeParts = str.split('|');
        if (pipeParts.length >= 4) {
          const messageId = pipeParts[0];
          const partIdx = Number(pipeParts[1]) - 1;
          const totalParts = Number(pipeParts[2]);
          const b64Chunk = pipeParts.slice(3).join('|');

          if (Number.isInteger(partIdx) && Number.isInteger(totalParts) && totalParts > 0 && partIdx >= 0 && partIdx < totalParts) {
            let entry = streamChunkMap.get(messageId);
            if (!entry) {
              entry = { parts: new Array(totalParts).fill(''), total: totalParts };
              streamChunkMap.set(messageId, entry);
            }
            entry.parts[partIdx] = b64Chunk;
            if (entry.parts.every((p) => p.length > 0)) {
              const combined = entry.parts.join('');
              streamChunkMap.delete(messageId);
              const binary = atob(combined);
              const bytes = new Uint8Array(binary.length);
              for (let i = 0; i < binary.length; i++) {
                bytes[i] = binary.charCodeAt(i);
              }
              jsonStr = new TextDecoder('utf8').decode(bytes);
            } else {
              return;
            }
          }
        }
      }

      const data = JSON.parse(jsonStr);
      if (typeof data?.text !== 'string' || !data.text.trim()) return;

      let speaker: 'user' | 'milo' | null = null;
      if (typeof data.object === 'string') {
        if (data.object === 'user.transcription') {
          speaker = 'user';
        } else if (data.object === 'assistant.transcription') {
          speaker = 'milo';
        } else {
          // Ignore non-transcription control/assistant objects (e.g. message.interrupt, message.state, message.metrics, assistant.text)
          return;
        }
      } else {
        const msgUid = Number(data.uid ?? data.user_id);
        if (msgUid === Number(uid)) {
          speaker = 'user';
        } else if (msgUid === 9991 || msgUid === 9999) {
          speaker = 'milo';
        } else {
          return;
        }
      }

      const isFinal = Boolean(data.is_final ?? data.final ?? (data.turn_status === 1));
      const cleanText = String(data.text).trim();

      // Drop echoed agentThink system injections (e.g. [USER LOCKED IN OPTION ...], [STAGE TRANSITION], [ANTI-SPOILER GUARD])
      if (speaker === 'user' && /^\[/.test(cleanText)) {
        return;
      }

      if (speaker === 'user' && isFinal) {
        const now = Date.now();
        if (cleanText.toLowerCase() === lastFinalUserText.toLowerCase() && now - lastFinalUserTs < 2000) {
          return;
        }
        lastFinalUserText = cleanText;
        lastFinalUserTs = now;
      }

      handlers.onTranscript(speaker, cleanText, isFinal);
    } catch {
      // Ignore non-JSON control messages
    }
  });

  await client.join(appId, channel, token, uid);
  localMicTrack = await AgoraRTC.createMicrophoneAudioTrack({
    AEC: true,
    ANS: true,
    AGC: true,
  });
  await client.publish([localMicTrack]);

  handlers.onConnectionChange?.(true);

  levelInterval = setInterval(() => {
    if (!rtcClient) return;
    const stats = rtcClient.getRemoteAudioStats();
    let maxLevel = 0;
    Object.values(stats).forEach((s: any) => {
      if ((s?.receiveLevel ?? 0) > maxLevel) maxLevel = s.receiveLevel;
    });
    handlers.onRemoteAudioLevel?.(maxLevel);
  }, 140);

  return client;
}

export async function setAgoraMicMuted(muted: boolean): Promise<boolean> {
  if (!localMicTrack) return muted;
  await localMicTrack.setMuted(muted);
  return muted;
}

export async function setAgoraPaused(paused: boolean, userMuted: boolean): Promise<void> {
  if (localMicTrack) {
    await localMicTrack.setMuted(paused ? true : userMuted);
  }
  remoteAudioTracks.forEach((track) => {
    try {
      track.setVolume(paused ? 0 : 100);
    } catch {
      // ignore
    }
  });
}

export async function stopAgoraVoice(): Promise<void> {
  if (levelInterval) {
    clearInterval(levelInterval);
    levelInterval = null;
  }
  remoteAudioTracks.clear();
  if (localMicTrack) {
    localMicTrack.stop();
    localMicTrack.close();
    localMicTrack = null;
  }
  if (rtcClient) {
    await rtcClient.leave();
    rtcClient = null;
  }
}
