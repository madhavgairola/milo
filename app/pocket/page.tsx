'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  ExternalLink,
  HelpCircle,
  Loader2,
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  NotebookPen,
  Sparkles,
  Volume2,
  X,
} from 'lucide-react';
import { MILO_PIIXPAL_MAKE } from '@/components/PiixpalMascot';
import { ScreenRollingBuffer } from '@/lib/screenCapture';
import {
  setAgoraMicMuted,
  setAgoraPaused,
  startAgoraVoice,
  stopAgoraVoice,
} from '@/lib/agoraClient';
import type { ScreenInsight } from '@/lib/db';

interface CaptureTabResult {
  ok?: boolean;
  frameBase64?: string;
  tabTitle?: string;
  tabUrl?: string;
}

interface CaptureWindowResult {
  ok?: boolean;
  frameBase64?: string;
  audioWavBase64?: string;
  hasTabAudio?: boolean;
  tabTitle?: string;
  tabUrl?: string;
}

function registerPocketBehavior(): boolean {
  if (typeof window === 'undefined') return false;
  const piix = (window as any).Piixpal;
  if (!piix || typeof piix.behavior !== 'function') return false;
  if ((window as any).__miloExtPocketBehaviorRegistered) return true;

  piix.behavior('milo-ext-pocket', (actor: any) => {
    actor.node.style.position = 'fixed';
    actor.node.style.zIndex = '40';
    actor.node.style.pointerEvents = 'none';
    actor.pinned = true;

    let hopVy = 0;
    let hopOffset = 0;

    const getBoxRect = () => {
      const el = document.getElementById('milo-ext-stage');
      return el ? el.getBoundingClientRect() : null;
    };

    const pickIdleClip = () => {
      if (actor.has('idle')) return 'idle';
      const keys = Object.keys(actor.frames || {});
      return keys[0] || 'idle';
    };

    const initial = getBoxRect();
    if (initial) {
      actor.x = initial.left + initial.width / 2;
      actor.y = initial.bottom - 4;
    }
    actor.face = 1;
    actor.play(pickIdleClip());

    return {
      awake: () => true,
      boxed: true,
      poke: () => {
        hopVy = -140;
      },
      tick: (dt: number) => {
        const rect = getBoxRect();
        if (rect) {
          actor.x = rect.left + rect.width / 2;
          actor.y = rect.bottom - 4;
        }
        actor.face = 1;

        if (hopOffset < 0 || hopVy < 0) {
          hopVy += 640 * dt;
          hopOffset += hopVy * dt;
          if (hopOffset >= 0) {
            hopOffset = 0;
            hopVy = 0;
          }
        }
        actor.oy = hopOffset;
      },
    };
  });

  (window as any).__miloExtPocketBehaviorRegistered = true;
  return true;
}

function PocketMiloAvatar({
  speaking,
  thinking,
}: {
  speaking: boolean;
  thinking: boolean;
}) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [piixReady, setPiixReady] = useState(false);

  useEffect(() => {
    const stageEl = stageRef.current;
    if (!stageEl) return;

    let cancelled = false;
    let palEl: HTMLElement | null = null;

    const mountPiix = () => {
      if (cancelled) return false;
      if (!registerPocketBehavior()) return false;

      palEl = document.createElement('piix-pal');
      palEl.setAttribute('make', MILO_PIIXPAL_MAKE);
      palEl.setAttribute('scale', '2.1');
      palEl.setAttribute('box', '#milo-ext-stage');
      palEl.setAttribute('do', 'milo-ext-pocket');
      stageEl.appendChild(palEl);
      setPiixReady(true);
      return true;
    };

    let timer: ReturnType<typeof setInterval> | null = null;
    let attempts = 0;
    if (!mountPiix()) {
      timer = setInterval(() => {
        attempts++;
        if (mountPiix() || attempts > 40) {
          if (timer) clearInterval(timer);
        }
      }, 100);
    }

    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
      if (palEl && palEl.parentNode === stageEl) {
        stageEl.removeChild(palEl);
      }
      setPiixReady(false);
    };
  }, []);

  return (
    <div
      id="milo-ext-stage"
      className="relative flex items-center justify-center w-full h-full select-none pointer-events-none"
    >
      <div ref={stageRef} className="w-full h-full flex items-center justify-center" />
      {!piixReady && (
        <svg
          viewBox="0 0 64 64"
          className={`w-14 h-14 drop-shadow ${speaking || thinking ? 'animate-bounce' : ''}`}
          aria-hidden="true"
        >
          <rect x="24" y="6" width="16" height="10" rx="2" fill="#18181b" />
          <rect x="20" y="14" width="24" height="3" rx="1.5" fill="#f59e0b" />
          <path
            d="M32 16 L38 26 L50 28 L41 36 L44 48 L32 42 L20 48 L23 36 L14 28 L26 26 Z"
            fill="#facc15"
            stroke="#f59e0b"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <circle cx="27" cy="31" r="2.2" fill="#111827" />
          <circle cx="37" cy="31" r="2.2" fill="#111827" />
          <circle cx="23.5" cy="34" r="2" fill="#f472b6" opacity="0.6" />
          <circle cx="40.5" cy="34" r="2" fill="#f472b6" opacity="0.6" />
          <path
            d="M28 35 Q32 39 36 35"
            fill="none"
            stroke="#111827"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
      )}
    </div>
  );
}

export default function ExtensionPocketPage() {
  const [isStandalone, setIsStandalone] = useState(false);
  const [extOpen, setExtOpen] = useState(true);
  const [sharing, setSharing] = useState(false);
  const [tabAudioActive, setTabAudioActive] = useState(false);
  const [seeingTitle, setSeeingTitle] = useState<string | null>(null);
  const [hasRecentContext, setHasRecentContext] = useState(false);

  const [sessionId, setSessionId] = useState<string | null>(null);
  const [agentId, setAgentId] = useState<string | null>(null);
  const [voiceConnected, setVoiceConnected] = useState(false);
  const [voiceConnecting, setVoiceConnecting] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [remoteAudioLevel, setRemoteAudioLevel] = useState(0);

  const [analyzing, setAnalyzing] = useState<'explain-20s' | 'quiz' | 'take-notes' | null>(null);
  const [latestInsight, setLatestInsight] = useState<ScreenInsight | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [selectedOption, setSelectedOption] = useState<number | null>(null);
  const [mcqResult, setMcqResult] = useState<{ isCorrect: boolean; feedback: string } | null>(null);
  const [submittingMcq, setSubmittingMcq] = useState(false);

  const [savingBrain, setSavingBrain] = useState(false);
  const [savedBrainId, setSavedBrainId] = useState<string | null>(null);

  const bufferRef = useRef<ScreenRollingBuffer | null>(null);
  const isStandaloneRef = useRef(false);
  const sharingRef = useRef(sharing);
  const openRef = useRef(extOpen);
  const isMutedRef = useRef(isMuted);
  const sessionIdRef = useRef<string | null>(sessionId);
  const agentIdRef = useRef<string | null>(agentId);
  const analyzingRef = useRef(analyzing);
  const hasUnansweredQuizRef = useRef(false);
  const recentContextRef = useRef<string[]>([]);
  const voiceInitPromiseRef = useRef<Promise<void> | null>(null);
  const lastVoiceTriggerAtRef = useRef(0);
  const lastFrameSigRef = useRef<string>('');
  const pendingReqsRef = useRef<
    Map<string, { resolve: (val: any) => void; reject: (err: Error) => void }>
  >(new Map());

  useEffect(() => {
    const standalone =
      window.parent === window ||
      new URLSearchParams(window.location.search).get('standalone') === '1';
    isStandaloneRef.current = standalone;
    setIsStandalone(standalone);
  }, []);

  useEffect(() => {
    sharingRef.current = sharing;
  }, [sharing]);

  useEffect(() => {
    openRef.current = extOpen;
  }, [extOpen]);

  useEffect(() => {
    isMutedRef.current = isMuted;
  }, [isMuted]);

  useEffect(() => {
    sessionIdRef.current = sessionId;
  }, [sessionId]);

  useEffect(() => {
    agentIdRef.current = agentId;
  }, [agentId]);

  useEffect(() => {
    analyzingRef.current = analyzing;
  }, [analyzing]);

  useEffect(() => {
    hasUnansweredQuizRef.current = Boolean(latestInsight?.generatedMcq && selectedOption === null);
  }, [latestInsight, selectedOption]);

  const pushContext = useCallback((line: string) => {
    const clean = line.trim();
    if (!clean) return;
    recentContextRef.current = [...recentContextRef.current.slice(-9), clean];
    setHasRecentContext(true);
  }, []);

  const isEmbedded = typeof window !== 'undefined' && window.parent !== window;

  const requestFromExtension = useCallback(<T,>(type: string, payload?: any): Promise<T> => {
    if (typeof window === 'undefined' || window.parent === window) {
      return Promise.reject(new Error('Open inside the Milo browser extension to capture tabs.'));
    }

    const reqId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (pendingReqsRef.current.has(reqId)) {
          pendingReqsRef.current.delete(reqId);
          reject(new Error('Extension capture timed out.'));
        }
      }, 6000);

      pendingReqsRef.current.set(reqId, {
        resolve: (val) => {
          clearTimeout(timer);
          resolve(val);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });

      window.parent.postMessage({ source: 'milo-pocket', type, reqId, payload }, '*');
    });
  }, []);

  const ensureSessionAndVoice = useCallback(async () => {
    if (voiceInitPromiseRef.current) return voiceInitPromiseRef.current;

    const run = async () => {
      setVoiceConnecting(true);
      try {
        let activeSessionId = sessionIdRef.current;
        if (!activeSessionId) {
          const bpRes = await fetch('/api/study/blueprint', {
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
            activeSessionId = bpData.sessionId as string;
            sessionIdRef.current = activeSessionId;
            setSessionId(activeSessionId);
          }
        }

        if (!activeSessionId || agentIdRef.current) return;

        const candidateUid = Math.floor(100000 + Math.random() * 800000);
        const startRes = await fetch('/api/agora-mllm/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: activeSessionId, candidateUid }),
        });
        const startData = await startRes.json();
        if (!startRes.ok || !startData.available || !startData.app_id) return;

        agentIdRef.current = startData.agent_id;
        setAgentId(startData.agent_id);

        await startAgoraVoice(
          startData.app_id,
          startData.channel_name,
          candidateUid,
          startData.candidate_token,
          {
            onConnectionChange: (connected) => {
              setVoiceConnected(connected);
              if (connected) {
                setAgoraPaused(!openRef.current, isMutedRef.current);
              }
            },
            onRemoteAudioLevel: (lvl) => setRemoteAudioLevel(lvl),
            onTranscript: (speaker, text, isFinal) => {
              if (!text?.trim()) return;
              if (isFinal) {
                pushContext(`${speaker === 'user' ? 'Student' : 'Milo'}: ${text}`);
              }

              if (openRef.current && speaker === 'user' && isFinal && !analyzingRef.current) {
                const lower = text.toLowerCase();
                const now = Date.now();
                if (now - lastVoiceTriggerAtRef.current < 4500) return;

                if (
                  /(take|make|create|write|save|jot)\s+(me\s+)?(some\s+|a\s+)?notes?|add to notes|write this down|note this|jot this down|notes?\s+(on|about|from)\s+(this|what|my screen)/i.test(
                    text
                  )
                ) {
                  lastVoiceTriggerAtRef.current = now;
                  void triggerActionRef.current('take-notes', text);
                } else if (
                  hasUnansweredQuizRef.current &&
                  /tell me the answer|give me the answer|what'?s the answer|which (option|one) is (right|correct)|just tell me|answer to this/i.test(
                    text
                  )
                ) {
                  lastVoiceTriggerAtRef.current = now;
                  if (agentIdRef.current) {
                    fetch('/api/agora-mllm/workspace-update', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        agent_id: agentIdRef.current,
                        interrupt: true,
                        text: '[ANTI-SPOILER GUARD] Student asked for the quiz answer before picking an option. Playfully refuse to reveal the answer and give at most ONE short Socratic hint.',
                      }),
                    }).catch(() => {});
                  }
                  return;
                } else if (
                  (!isStandaloneRef.current || sharingRef.current) &&
                  /quiz me|test me|add to quiz|quiz on this/i.test(text)
                ) {
                  lastVoiceTriggerAtRef.current = now;
                  void triggerActionRef.current('quiz', text);
                } else if (
                  !hasUnansweredQuizRef.current &&
                  (!isStandaloneRef.current || sharingRef.current) &&
                  (lower.includes('last 20') ||
                    lower.includes('explain') ||
                    lower.includes('what did') ||
                    lower.includes('just happened') ||
                    lower.includes('just say') ||
                    lower.includes('on my screen') ||
                    lower.includes('see my screen') ||
                    lower.includes('can you see') ||
                    lower.includes('what is this') ||
                    lower.includes("what's this") ||
                    lower.includes('what am i looking') ||
                    lower.includes('look at this') ||
                    lower.includes('read this') ||
                    lower.includes('this slide') ||
                    lower.includes('this code') ||
                    lower.includes('this diagram') ||
                    lower.includes('this page'))
                ) {
                  lastVoiceTriggerAtRef.current = now;
                  void triggerActionRef.current('explain-20s', text);
                }
              }
            },
          }
        );
      } catch (err) {
        console.warn('[ExtensionPocket] Voice init fallback:', err);
      } finally {
        setVoiceConnecting(false);
        voiceInitPromiseRef.current = null;
      }
    };

    voiceInitPromiseRef.current = run();
    return voiceInitPromiseRef.current;
  }, [pushContext]);

  const syncVisibleScreen = useCallback(
    async (isInitial: boolean) => {
      if (!openRef.current || analyzingRef.current || isStandaloneRef.current || !isEmbedded) return;
      try {
        if (!sessionIdRef.current) {
          await ensureSessionAndVoice();
        }
        const activeSessionId = sessionIdRef.current;
        if (!activeSessionId) return;

        const cap = await requestFromExtension<CaptureTabResult>('CAPTURE_VISIBLE_TAB');
        const frame = cap?.frameBase64;
        if (!frame) return;

        const sig = `${frame.length}:${frame.slice(120, 200)}:${frame.slice(-120, -40)}`;
        if (!isInitial && sig === lastFrameSigRef.current) return;
        lastFrameSigRef.current = sig;

        if (cap.tabTitle) {
          setSeeingTitle((prev) => prev || cap.tabTitle || null);
        }

        const r = await fetch('/api/study/analyze-screen', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: activeSessionId,
            intent: 'passive-watch',
            frames: [frame],
            agentId: agentIdRef.current || undefined,
            isInitialSync: isInitial,
          }),
        });
        const d = await r.json();
        if (d?.passive?.pageTitle || d?.passive?.whatIsOnScreen) {
          setSeeingTitle(String(d.passive.pageTitle || d.passive.whatIsOnScreen));
        }
        if (d?.passive?.whatIsOnScreen) {
          pushContext(`Screen: ${d.passive.whatIsOnScreen}`);
        }
      } catch {}
    },
    [ensureSessionAndVoice, isEmbedded, pushContext, requestFromExtension]
  );

  const runAction = useCallback(
    async (intent: 'explain-20s' | 'quiz' | 'take-notes', userQuestion?: string) => {
      if (analyzingRef.current) return;
      if (
        isStandaloneRef.current &&
        intent !== 'take-notes' &&
        (!bufferRef.current || !sharingRef.current)
      ) {
        setActionError('Click Share Tab / Window first so Milo can see it.');
        return;
      }

      setAnalyzing(intent);
      setActionError(null);
      setSelectedOption(null);
      setMcqResult(null);

      try {
        if (!sessionIdRef.current) {
          await ensureSessionAndVoice();
        }
        const activeSessionId = sessionIdRef.current;
        if (!activeSessionId) {
          throw new Error('Could not initialize Milo session.');
        }

        let frames: string[] = [];
        let audioWavBase64: string | undefined;

        if (isStandaloneRef.current) {
          if (bufferRef.current && sharingRef.current) {
            const win = await bufferRef.current.captureWindowAsync();
            frames = win.frames;
            audioWavBase64 = win.audioWavBase64;
          }
          if (intent !== 'take-notes' && !frames.length) {
            throw new Error('Waiting for screen frame...');
          }
        } else if (isEmbedded) {
          try {
            const win = await requestFromExtension<CaptureWindowResult>('CAPTURE_WINDOW');
            if (win?.frameBase64) frames = [win.frameBase64];
            if (win?.audioWavBase64) audioWavBase64 = win.audioWavBase64;
            if (typeof win?.hasTabAudio === 'boolean') {
              setTabAudioActive(win.hasTabAudio);
            }
            if (win?.tabTitle) {
              setSeeingTitle((prev) => prev || win.tabTitle || null);
            }
          } catch (capErr: any) {
            if (intent !== 'take-notes') {
              throw capErr;
            }
          }
        }

        const res = await fetch('/api/study/analyze-screen', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: activeSessionId,
            intent,
            frames,
            audioWavBase64,
            userQuestion: userQuestion?.trim() || undefined,
            agentId: agentIdRef.current || undefined,
            recentContext: recentContextRef.current,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.insight) {
          throw new Error(data.error || 'Action failed');
        }

        const insight = data.insight as ScreenInsight;
        setLatestInsight(insight);
        setSavedBrainId(data.savedNote?.id || null);

        if (insight.whatIsOnScreen) {
          setSeeingTitle((prev) => prev || insight.whatIsOnScreen);
        }
        if (insight.heardSummary) {
          pushContext(`Heard: ${insight.heardSummary}`);
        }
        if (insight.explanation) {
          pushContext(`Milo: ${insight.explanation}`);
        }
      } catch (err: any) {
        setActionError(err?.message || 'Could not capture active tab.');
      } finally {
        setAnalyzing(null);
      }
    },
    [ensureSessionAndVoice, isEmbedded, pushContext, requestFromExtension]
  );

  const triggerActionRef = useRef(runAction);
  useEffect(() => {
    triggerActionRef.current = runAction;
  }, [runAction]);

  // Listen for state + capture responses from extension parent frame
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      const msg = ev.data;
      if (!msg || msg.source !== 'milo-ext') return;

      if (msg.type === 'MILO_RES' && msg.reqId) {
        const pending = pendingReqsRef.current.get(msg.reqId);
        if (pending) {
          pendingReqsRef.current.delete(msg.reqId);
          if (msg.error) {
            pending.reject(new Error(msg.error));
          } else {
            pending.resolve(msg.data);
          }
        }
        return;
      }

      if (msg.type === 'MILO_STATE') {
        const nextOpen = Boolean(msg.open);
        setExtOpen(nextOpen);
        if (typeof msg.audioActive === 'boolean') {
          setTabAudioActive(msg.audioActive);
        }
        if (msg.tabTitle) {
          setSeeingTitle((prev) => prev || String(msg.tabTitle));
        }
      }
    };

    window.addEventListener('message', onMessage);
    if (window.parent !== window) {
      window.parent.postMessage({ source: 'milo-pocket', type: 'MILO_READY' }, '*');
    }
    return () => window.removeEventListener('message', onMessage);
  }, []);

  // Connect & pause/resume voice cleanly based on extOpen; sync active tab when opened
  useEffect(() => {
    if (voiceConnected) {
      setAgoraPaused(!extOpen, isMuted);
    }

    if (!extOpen) return;

    if (!voiceConnected && !voiceConnecting && !agentIdRef.current) {
      void ensureSessionAndVoice();
    }

    if (isStandalone) return;

    const initialTimer = setTimeout(() => {
      void syncVisibleScreen(true);
    }, 1200);

    const pollTimer = setInterval(() => {
      void syncVisibleScreen(false);
    }, 7000);

    return () => {
      clearTimeout(initialTimer);
      clearInterval(pollTimer);
    };
  }, [extOpen, isMuted, isStandalone, voiceConnected, voiceConnecting, ensureSessionAndVoice, syncVisibleScreen]);

  // Dynamically resize extension popover or standalone popup window height when showing result cards
  useEffect(() => {
    if (isStandalone) {
      try {
        window.resizeTo(latestInsight ? 304 : 296, latestInsight ? 448 : 356);
      } catch {}
      return;
    }
    if (window.parent === window) return;
    window.parent.postMessage(
      {
        source: 'milo-pocket',
        type: 'MILO_RESIZE',
        width: latestInsight ? 284 : 264,
        height: latestInsight ? 396 : 290,
      },
      '*'
    );
  }, [isStandalone, latestInsight]);

  const handleStartScreenShare = async () => {
    setActionError(null);
    if (!sessionIdRef.current) {
      await ensureSessionAndVoice();
    }

    const buf = new ScreenRollingBuffer();
    bufferRef.current = buf;

    try {
      await buf.start({
        onEnded: () => {
          setSharing(false);
          setTabAudioActive(false);
          setSeeingTitle(null);
        },
        onSceneChange: async (latestFrame, isInitial) => {
          if (!sessionIdRef.current || analyzingRef.current) return;
          try {
            const r = await fetch('/api/study/analyze-screen', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                sessionId: sessionIdRef.current,
                intent: 'passive-watch',
                frames: [latestFrame],
                agentId: agentIdRef.current || undefined,
                isInitialSync: Boolean(isInitial),
              }),
            });
            const d = await r.json();
            if (d?.passive?.pageTitle || d?.passive?.whatIsOnScreen) {
              setSeeingTitle(String(d.passive.pageTitle || d.passive.whatIsOnScreen));
            }
            if (d?.passive?.whatIsOnScreen) {
              pushContext(`Screen: ${d.passive.whatIsOnScreen}`);
            }
          } catch {}
        },
      });
      setSharing(true);
      setTabAudioActive(buf.hasAudio());
    } catch (err: any) {
      buf.stop();
      bufferRef.current = null;
      if (err?.name !== 'NotAllowedError') {
        setActionError(err?.message || 'Could not start screen sharing.');
      }
    }
  };

  const handleStopScreenShare = () => {
    bufferRef.current?.stop();
    bufferRef.current = null;
    setSharing(false);
    setTabAudioActive(false);
    setSeeingTitle(null);
  };

  const handleSelectMcq = async (idx: number) => {
    const mcq = latestInsight?.generatedMcq;
    if (!mcq || !sessionIdRef.current || selectedOption !== null || submittingMcq) return;

    setSelectedOption(idx);
    setSubmittingMcq(true);
    try {
      const res = await fetch('/api/study/turn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: sessionIdRef.current,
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
      setMcqResult({
        isCorrect: Boolean(data.isCorrect ?? idx === mcq.correctOptionIndex),
        feedback: data.feedback || mcq.explanation,
      });

      if (agentIdRef.current) {
        await fetch('/api/agora-mllm/workspace-update', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            agent_id: agentIdRef.current,
            interrupt: true,
            text: `[QUIZ ANSWERED — USER LOCKED IN OPTION ${idx + 1}]: "${mcq.options[idx]}" for "${mcq.prompt}". Correct answer: "${mcq.options[mcq.correctOptionIndex]}". React briefly in 1 natural sentence.`,
          }),
        }).catch(() => {});
      }
    } catch {
      setMcqResult({
        isCorrect: idx === mcq.correctOptionIndex,
        feedback: mcq.explanation,
      });
    } finally {
      setSubmittingMcq(false);
    }
  };

  const handleSaveToBrain = async () => {
    if (!latestInsight || savingBrain || savedBrainId) return;
    setSavingBrain(true);
    try {
      const title =
        latestInsight.generatedMcq?.concept ||
        latestInsight.relatedConcepts?.[0] ||
        'Extension Note';
      const res = await fetch('/api/library/save-screen', {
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
        setSavedBrainId(data.note.id);
      }
    } finally {
      setSavingBrain(false);
    }
  };

  const handleToggleMute = () => {
    const next = !isMuted;
    setIsMuted(next);
    setAgoraMicMuted(next);
  };

  const handleOpenDashboard = () => {
    if (isEmbedded) {
      window.parent.postMessage({ source: 'milo-pocket', type: 'MILO_OPEN_DASHBOARD' }, '*');
    } else {
      window.open('/', '_blank');
    }
  };

  const handleClose = () => {
    if (voiceConnected) {
      setAgoraPaused(true, isMuted);
    }
    if (isStandalone) {
      handleStopScreenShare();
      window.close();
      return;
    }
    if (isEmbedded) {
      window.parent.postMessage({ source: 'milo-pocket', type: 'MILO_CLOSE' }, '*');
    }
  };

  useEffect(() => {
    return () => {
      bufferRef.current?.stop();
      stopAgoraVoice().catch(() => {});
      if (agentIdRef.current) {
        fetch('/api/agora-mllm/stop', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ agent_id: agentIdRef.current }),
        }).catch(() => {});
      }
    };
  }, []);

  const speaking = voiceConnected && extOpen && remoteAudioLevel > 0.08;

  return (
    <div className="h-screen w-screen bg-obsidian text-ivory flex flex-col overflow-hidden select-none">
      {/* Compact Header */}
      <div className="px-3 py-2 flex items-center justify-between gap-2 border-b border-hairline/70 shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            title={
              voiceConnecting
                ? 'Connecting voice...'
                : voiceConnected
                ? isMuted
                  ? 'Mic muted'
                  : 'Listening'
                : 'Ready'
            }
            className={`w-2 h-2 rounded-full shrink-0 ${
              speaking
                ? 'bg-amber-warm animate-ping'
                : voiceConnected
                ? isMuted
                  ? 'bg-rose-400'
                  : 'bg-emerald-400'
                : 'bg-ivory-dim/50'
            }`}
          />
          <span
            className={`inline-flex items-center gap-1 font-mono text-[9px] truncate ${
              tabAudioActive ? 'text-emerald-400' : 'text-ivory-dim/70'
            }`}
            title={
              tabAudioActive
                ? 'Capturing rolling 20s tab audio'
                : isStandalone
                ? 'Check "Share tab audio" in picker'
                : 'Open extension popup or press Alt+M to capture tab audio'
            }
          >
            <Volume2 className="w-2.5 h-2.5 shrink-0" />
            {tabAudioActive
              ? 'Audio'
              : isStandalone
              ? sharing
                ? 'No Audio'
                : 'Ready'
              : 'Alt+M for audio'}
          </span>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          {voiceConnected && (
            <button
              type="button"
              onClick={handleToggleMute}
              title={isMuted ? 'Unmute mic' : 'Mute mic'}
              className={`p-1 rounded-md transition ${
                isMuted
                  ? 'text-rose-300 bg-rose-500/15'
                  : 'text-ivory-muted hover:text-ivory hover:bg-white/5'
              }`}
            >
              {isMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
            </button>
          )}
          {isStandalone && sharing && (
            <button
              type="button"
              onClick={handleStopScreenShare}
              title="Stop sharing"
              className="p-1 rounded-md text-ivory-muted hover:text-rose-300 hover:bg-white/5 transition"
            >
              <MonitorOff className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={handleOpenDashboard}
            title="Open Milo Dashboard (localhost:3000)"
            className="p-1 rounded-md text-ivory-muted hover:text-amber-warm hover:bg-white/5 transition"
          >
            <ExternalLink className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleClose}
            title="Minimize Milo"
            className="p-1 rounded-md text-ivory-muted hover:text-ivory hover:bg-white/5 transition"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Milo Voice Centerpiece */}
      <div className="relative flex-1 min-h-0 flex flex-col items-center justify-center px-3 py-2">
        <div
          className={`absolute w-24 h-24 rounded-full blur-xl transition-all duration-300 ${
            speaking || analyzing
              ? 'bg-amber-warm/35 scale-110'
              : voiceConnected && !isMuted
              ? 'bg-emerald-400/10'
              : 'bg-white/[0.03]'
          }`}
        />
        <div className="relative w-28 h-24">
          <PocketMiloAvatar speaking={speaking} thinking={Boolean(analyzing)} />
        </div>

        {analyzing ? (
          <span className="mt-1 inline-flex items-center gap-1 font-mono text-[10px] text-amber-warm">
            <Loader2 className="w-3 h-3 animate-spin" />
            {analyzing === 'take-notes'
              ? 'Saving note...'
              : analyzing === 'quiz'
              ? 'Building quiz...'
              : 'Checking last 20s...'}
          </span>
        ) : (
          seeingTitle && (
            <span
              title={seeingTitle}
              className="mt-1 max-w-[220px] truncate font-mono text-[9px] text-ivory-dim/80"
            >
              Seeing: {seeingTitle}
            </span>
          )
        )}
      </div>

      {/* Quick Actions */}
      <div className="px-3 pb-3 flex flex-col items-center gap-1.5 shrink-0">
        {isStandalone && !sharing ? (
          <>
            <div className="flex items-center justify-center gap-1.5">
              <button
                type="button"
                onClick={handleStartScreenShare}
                className="px-3.5 py-1.5 rounded-full bg-amber-warm text-obsidian font-medium text-[11px] flex items-center gap-1.5 hover:brightness-110 transition"
              >
                <Monitor className="w-3.5 h-3.5" />
                <span>Share Tab / Window</span>
              </button>
              {hasRecentContext && (
                <button
                  type="button"
                  disabled={Boolean(analyzing)}
                  onClick={() => void runAction('take-notes')}
                  title="Save notes from conversation"
                  className="px-2.5 py-1.5 rounded-full bg-white/5 border border-hairline text-ivory hover:bg-white/10 disabled:opacity-45 text-[11px] font-medium flex items-center gap-1 transition"
                >
                  <NotebookPen className="w-3 h-3 text-emerald-400" />
                  <span>Note</span>
                </button>
              )}
            </div>
            <p className="text-[10px] text-ivory-dim/75 text-center leading-tight">
              Pick any tab/window & check <span className="text-amber-warm font-mono">Share tab audio</span>
            </p>
          </>
        ) : (
          <div className="flex items-center justify-center gap-1.5">
            <button
              type="button"
              disabled={Boolean(analyzing)}
              onClick={() => void runAction('explain-20s')}
              title="Explain last 20 seconds"
              className="px-2.5 py-1.5 rounded-full bg-amber-warm/15 border border-amber-warm/40 text-amber-warm hover:bg-amber-warm/25 disabled:opacity-45 text-[11px] font-medium flex items-center gap-1 transition"
            >
              <Sparkles className="w-3 h-3" />
              <span>20s</span>
            </button>
            <button
              type="button"
              disabled={Boolean(analyzing)}
              onClick={() => void runAction('quiz')}
              title="Quiz me on this tab"
              className="px-2.5 py-1.5 rounded-full bg-white/5 border border-hairline text-ivory hover:bg-white/10 disabled:opacity-45 text-[11px] font-medium flex items-center gap-1 transition"
            >
              <HelpCircle className="w-3 h-3 text-amber-warm" />
              <span>Quiz</span>
            </button>
            <button
              type="button"
              disabled={Boolean(analyzing)}
              onClick={() => void runAction('take-notes')}
              title="Save structured note from this tab"
              className="px-2.5 py-1.5 rounded-full bg-white/5 border border-hairline text-ivory hover:bg-white/10 disabled:opacity-45 text-[11px] font-medium flex items-center gap-1 transition"
            >
              <NotebookPen className="w-3 h-3 text-emerald-400" />
              <span>Add to Notes</span>
            </button>
          </div>
        )}
      </div>

      {actionError && (
        <p className="mx-3 mb-2 text-[10px] text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-2 py-1 text-center shrink-0">
          {actionError}
        </p>
      )}

      {/* Transient Compact Card */}
      {latestInsight && (
        <div className="mx-2.5 mb-2.5 rounded-xl bg-obsidian-elevated border border-hairline p-2.5 space-y-1.5 max-h-36 overflow-y-auto relative shrink-0">
          <button
            type="button"
            onClick={() => setLatestInsight(null)}
            title="Dismiss"
            className="absolute top-1.5 right-1.5 p-0.5 rounded text-ivory-dim hover:text-ivory"
          >
            <X className="w-3 h-3" />
          </button>

          {latestInsight.savedNote ? (
            <div className="pr-4 space-y-1">
              <p className="text-[11px] text-emerald-300 font-medium flex items-center gap-1">
                <Check className="w-3 h-3 shrink-0" />
                Saved: {latestInsight.savedNote.title}
              </p>
              <p className="text-[10px] text-ivory-dim">
                Synced to localhost:3000 ({latestInsight.savedNote.concepts.length} concepts)
              </p>
            </div>
          ) : latestInsight.generatedMcq ? (
            <div className="pr-3 space-y-1.5">
              <p className="text-[11px] font-medium text-ivory leading-snug">
                {latestInsight.generatedMcq.prompt}
              </p>
              <div className="space-y-1">
                {latestInsight.generatedMcq.options.map((opt, idx) => {
                  const isPicked = selectedOption === idx;
                  const isCorrectOpt = idx === latestInsight.generatedMcq?.correctOptionIndex;
                  let cls =
                    'bg-white/[0.03] border-hairline text-ivory-muted hover:text-ivory hover:bg-white/[0.07]';
                  if (selectedOption !== null) {
                    if (isCorrectOpt) {
                      cls = 'bg-emerald-500/15 border-emerald-400/50 text-emerald-200';
                    } else if (isPicked) {
                      cls = 'bg-rose-500/15 border-rose-400/50 text-rose-200';
                    } else {
                      cls = 'bg-white/[0.02] border-hairline text-ivory-dim opacity-60';
                    }
                  }
                  return (
                    <button
                      key={idx}
                      type="button"
                      disabled={selectedOption !== null || submittingMcq}
                      onClick={() => void handleSelectMcq(idx)}
                      className={`w-full text-left px-2 py-1 rounded-md border text-[10px] leading-tight transition ${cls}`}
                    >
                      {opt}
                    </button>
                  );
                })}
              </div>
              {mcqResult && (
                <p
                  className={`text-[10px] leading-snug ${
                    mcqResult.isCorrect ? 'text-emerald-300' : 'text-amber-warm'
                  }`}
                >
                  {mcqResult.feedback}
                </p>
              )}
            </div>
          ) : (
            <div className="pr-4 space-y-1.5">
              {latestInsight.heardSummary && (
                <p className="text-[10px] text-emerald-300/90 leading-snug">
                  “{latestInsight.heardSummary}”
                </p>
              )}
              <p className="text-[11px] text-ivory/90 leading-snug">
                {latestInsight.explanation}
              </p>
              <div className="flex items-center justify-end">
                <button
                  type="button"
                  disabled={savingBrain || Boolean(savedBrainId)}
                  onClick={handleSaveToBrain}
                  className="flex items-center gap-1 font-mono text-[10px] text-ivory-muted hover:text-amber-warm disabled:text-emerald-400 transition"
                >
                  {savedBrainId ? (
                    <>
                      <Check className="w-2.5 h-2.5" /> Saved
                    </>
                  ) : (
                    <>
                      <BookmarkPlus className="w-2.5 h-2.5" /> Save
                    </>
                  )}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
