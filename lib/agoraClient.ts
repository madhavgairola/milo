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
  const AgoraRTC = await getAgoraRTC();
  AgoraRTC.setLogLevel(3);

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

  client.on('stream-message', (_uid: number, payload: Uint8Array) => {
    try {
      const str = new TextDecoder('utf8').decode(payload);
      const data = JSON.parse(str);
      if (data?.text) {
        const numUid = Number(data.uid);
        const speaker = numUid === 9991 || numUid === 9999 ? 'milo' : 'user';
        handlers.onTranscript(speaker, String(data.text), Boolean(data.is_final));
      }
    } catch {
      // Ignore non-JSON control messages
    }
  });

  await client.join(appId, channel, token, uid);
  localMicTrack = await AgoraRTC.createMicrophoneAudioTrack();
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
