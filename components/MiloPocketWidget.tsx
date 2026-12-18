'use client';

import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import {
  BookmarkPlus,
  Check,
  HelpCircle,
  Loader2,
  Mic,
  MicOff,
  Minus,
  Monitor,
  MonitorOff,
  NotebookPen,
  PictureInPicture2,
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

export interface MiloPocketHandle {
  openAndFloat: () => Promise<void>;
}

interface MiloPocketWidgetProps {
  active: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeactivate: () => void;
  noteIds?: string[];
  onSavedNote?: () => void;
}

function registerMiloPocketBehavior(targetWin: Window): boolean {
  const piix = (targetWin as any).Piixpal;
  if (!piix || typeof piix.behavior !== 'function') return false;
  if ((targetWin as any).__miloPocketBehaviorRegistered) return true;

  piix.behavior('milo-pocket', (actor: any) => {
    actor.node.style.position = 'fixed';
    actor.node.style.zIndex = '40';
    actor.node.style.pointerEvents = 'none';
    actor.pinned = true;

    let hopVy = 0;
    let hopOffset = 0;

    const getBoxRect = () => {
      const boxSel = actor.host?.getAttribute?.('box');
      if (!boxSel) return null;
      const el = targetWin.document.querySelector(boxSel);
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

  (targetWin as any).__miloPocketBehaviorRegistered = true;
  return true;
}

function PocketMiloAvatar({
  stageId,
  scale = 2,
  speaking = false,
  thinking = false,
}: {
  stageId: string;
  scale?: number;
  speaking?: boolean;
  thinking?: boolean;
}) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [piixReady, setPiixReady] = useState(false);

  useEffect(() => {
    const stageEl = stageRef.current;
    if (!stageEl) return;

    const targetDoc = stageEl.ownerDocument;
    const targetWin = targetDoc.defaultView;
    if (!targetWin) return;

    let cancelled = false;
    let palEl: HTMLElement | null = null;
    setPiixReady(false);

    const mountPiix = () => {
      if (cancelled) return false;
      if (!registerMiloPocketBehavior(targetWin)) return false;

      palEl = targetDoc.createElement('piix-pal');
      palEl.setAttribute('make', MILO_PIIXPAL_MAKE);
      palEl.setAttribute('scale', String(scale));
      palEl.setAttribute('box', `#${stageId}`);
      palEl.setAttribute('do', 'milo-pocket');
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
  }, [stageId, scale]);

  return (
    <div
      id={stageId}
      className="relative flex items-center justify-center w-full h-full select-none pointer-events-none"
    >
      <div
        ref={stageRef}
        className="w-full h-full flex items-center justify-center"
      />
      {!piixReady && (
        <svg
          viewBox="0 0 64 64"
          className={`w-12 h-12 drop-shadow ${
            speaking || thinking ? 'animate-bounce' : ''
          }`}
          aria-hidden="true"
        >
          {/* Top hat */}
          <rect x="24" y="6" width="16" height="10" rx="2" fill="#18181b" />
          <rect x="20" y="14" width="24" height="3" rx="1.5" fill="#f59e0b" />
          {/* Star body */}
          <path
            d="M32 16 L38 26 L50 28 L41 36 L44 48 L32 42 L20 48 L23 36 L14 28 L26 26 Z"
            fill="#facc15"
            stroke="#f59e0b"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          {/* Eyes & cheeks & smile */}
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

function copyStylesToPipWindow(pipWin: Window) {
  pipWin.document.title = 'Milo Pocket';
  pipWin.document.documentElement.className = document.documentElement.className;
  pipWin.document.body.className =
    'bg-obsidian text-ivory m-0 p-0 h-screen w-screen overflow-hidden antialiased';

  for (const sheet of Array.from(document.styleSheets)) {
    try {
      const cssRules = Array.from(sheet.cssRules)
        .map((rule) => rule.cssText)
        .join('\n');
      const style = pipWin.document.createElement('style');
      style.textContent = cssRules;
      pipWin.document.head.appendChild(style);
    } catch {
      if (sheet.href) {
        const link = pipWin.document.createElement('link');
        link.rel = 'stylesheet';
        link.href = sheet.href;
        pipWin.document.head.appendChild(link);
      }
    }
  }

  const piixScript = pipWin.document.createElement('script');
  piixScript.src = 'https://piixpal.dvkk.dev/piixpal.min.js';
  piixScript.async = true;
  pipWin.document.head.appendChild(piixScript);
}

const MiloPocketWidget = forwardRef<MiloPocketHandle, MiloPocketWidgetProps>(
  function MiloPocketWidget(
    { active, open, onOpenChange, onDeactivate, noteIds = [], onSavedNote },
    ref
  ) {
    const [sessionId, setSessionId] = useState<string | null>(null);
    const [agentId, setAgentId] = useState<string | null>(null);
    const [voiceConnected, setVoiceConnected] = useState(false);
    const [voiceConnecting, setVoiceConnecting] = useState(false);
    const [isMuted, setIsMuted] = useState(false);
    const [remoteAudioLevel, setRemoteAudioLevel] = useState(0);

    const [sharing, setSharing] = useState(false);
    const [hasAudio, setHasAudio] = useState(false);
    const [shareError, setShareError] = useState<string | null>(null);
    const [seeingTitle, setSeeingTitle] = useState<string | null>(null);

    const [analyzing, setAnalyzing] = useState<'explain-20s' | 'quiz' | 'take-notes' | null>(null);
    const [latestInsight, setLatestInsight] = useState<ScreenInsight | null>(null);
    const [hasRecentContext, setHasRecentContext] = useState(false);

    const [selectedOption, setSelectedOption] = useState<number | null>(null);
    const [mcqResult, setMcqResult] = useState<{ isCorrect: boolean; feedback: string } | null>(null);
    const [submittingMcq, setSubmittingMcq] = useState(false);

    const [savingBrain, setSavingBrain] = useState(false);
    const [savedBrainId, setSavedBrainId] = useState<string | null>(null);

    const [pipWindow, setPipWindow] = useState<Window | null>(null);
    const [pipSupported, setPipSupported] = useState(false);

    const bufferRef = useRef<ScreenRollingBuffer | null>(null);
    const pipWindowRef = useRef<Window | null>(null);
    const closingProgrammaticallyRef = useRef(false);
    const recentContextRef = useRef<string[]>([]);

    const openRef = useRef(open);
    const isMutedRef = useRef(isMuted);
    const sessionIdRef = useRef<string | null>(sessionId);
    const agentIdRef = useRef<string | null>(agentId);
    const sharingRef = useRef(sharing);
    const analyzingRef = useRef(analyzing);
    const hasUnansweredQuizRef = useRef(false);
    const voiceInitPromiseRef = useRef<Promise<void> | null>(null);
    const lastVoiceTriggerAtRef = useRef(0);

    useEffect(() => {
      if (typeof window !== 'undefined' && 'documentPictureInPicture' in window) {
        setPipSupported(true);
      }
    }, []);

    useEffect(() => {
      openRef.current = open;
    }, [open]);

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
      sharingRef.current = sharing;
    }, [sharing]);

    useEffect(() => {
      analyzingRef.current = analyzing;
    }, [analyzing]);

    useEffect(() => {
      hasUnansweredQuizRef.current = Boolean(
        latestInsight?.generatedMcq && selectedOption === null
      );
    }, [latestInsight, selectedOption]);

    const pushContext = useCallback((line: string) => {
      const clean = line.trim();
      if (!clean) return;
      recentContextRef.current = [...recentContextRef.current.slice(-9), clean];
      setHasRecentContext(true);
    }, []);

    const requestPipWindow = useCallback(async () => {
      if (typeof window === 'undefined') return;

      if (pipWindowRef.current && !pipWindowRef.current.closed) {
        pipWindowRef.current.focus();
        try {
          pipWindowRef.current.resizeTo(224, 236);
        } catch {}
        return;
      }

      const dpip = (window as any).documentPictureInPicture;
      if (!dpip?.requestWindow) return;

      try {
        const win: Window = await dpip.requestWindow({ width: 224, height: 236 });
        copyStylesToPipWindow(win);
        win.addEventListener('pagehide', () => {
          pipWindowRef.current = null;
          setPipWindow(null);
          if (!closingProgrammaticallyRef.current) {
            onOpenChange(false);
          }
          closingProgrammaticallyRef.current = false;
        });
        pipWindowRef.current = win;
        setPipWindow(win);
      } catch (err) {
        console.warn('[MiloPocketWidget] Document PiP unavailable, keeping in-page widget:', err);
      }
    }, [onOpenChange]);

    useImperativeHandle(
      ref,
      () => ({
        openAndFloat: requestPipWindow,
      }),
      [requestPipWindow]
    );

    // Resize PiP window cleanly between minimized avatar pill, compact character studio, and card view
    useEffect(() => {
      if (!pipWindow || pipWindow.closed) return;
      try {
        if (!open) {
          pipWindow.resizeTo(132, 124);
        } else if (latestInsight) {
          pipWindow.resizeTo(268, 360);
        } else {
          pipWindow.resizeTo(224, 236);
        }
      } catch {}
    }, [open, latestInsight, pipWindow]);

    // Pause Agora mic/audio whenever Pocket is minimized or deactivated; resume only when open
    useEffect(() => {
      if (voiceConnected) {
        setAgoraPaused(!(active && open), isMuted);
      }
    }, [active, open, isMuted, voiceConnected]);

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
                noteIds: noteIds.slice(0, 4),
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

                // Only trigger voice commands when the Pocket pop-up is open
                if (
                  openRef.current &&
                  speaker === 'user' &&
                  isFinal &&
                  !analyzingRef.current
                ) {
                  const lower = text.toLowerCase();
                  const now = Date.now();
                  if (now - lastVoiceTriggerAtRef.current < 4500) return;

                  if (
                    /(take|make|create|write|save|jot)\s+(me\s+)?(some\s+|a\s+)?notes?|write this down|note this|jot this down|notes?\s+(on|about|from)\s+(this|what|my screen)/i.test(
                      text
                    )
                  ) {
                    lastVoiceTriggerAtRef.current = now;
                    void triggerAnalyzeRef.current('take-notes', text);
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
                    !hasUnansweredQuizRef.current &&
                    sharingRef.current &&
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
                    void triggerAnalyzeRef.current('explain-20s', text);
                  } else if (
                    sharingRef.current &&
                    (lower.includes('quiz') || lower.includes('test me'))
                  ) {
                    lastVoiceTriggerAtRef.current = now;
                    void triggerAnalyzeRef.current('quiz', text);
                  }
                }
              },
            }
          );
        } catch (err) {
          console.warn('[MiloPocketWidget] Voice init fallback:', err);
        } finally {
          setVoiceConnecting(false);
          voiceInitPromiseRef.current = null;
        }
      };

      voiceInitPromiseRef.current = run();
      return voiceInitPromiseRef.current;
    }, [noteIds, pushContext]);

    // Connect voice when Pocket becomes active and open for the first time
    useEffect(() => {
      if (active && open && !voiceConnected && !voiceConnecting && !agentIdRef.current) {
        void ensureSessionAndVoice();
      }
    }, [active, open, voiceConnected, voiceConnecting, ensureSessionAndVoice]);

    const runAnalysis = useCallback(
      async (intent: 'explain-20s' | 'quiz' | 'take-notes', userQuestion?: string) => {
        if (analyzingRef.current) return;
        if (intent !== 'take-notes' && (!bufferRef.current || !sharingRef.current)) return;

        setAnalyzing(intent);
        setShareError(null);
        setSelectedOption(null);
        setMcqResult(null);

        try {
          if (!sessionIdRef.current) {
            await ensureSessionAndVoice();
          }
          const activeSessionId = sessionIdRef.current;
          if (!activeSessionId) {
            throw new Error('Could not initialize Milo Pocket session.');
          }

          let frames: string[] = [];
          let audioWavBase64: string | undefined;

          if (bufferRef.current && sharingRef.current) {
            const win = await bufferRef.current.captureWindowAsync();
            frames = win.frames;
            audioWavBase64 = win.audioWavBase64;
          }

          if (intent !== 'take-notes' && !frames.length) {
            throw new Error('Waiting for screen frame...');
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
          if (data.savedNote) {
            onSavedNote?.();
          }
        } catch (err: any) {
          setShareError(err?.message || 'Could not analyze screen.');
        } finally {
          setAnalyzing(null);
        }
      },
      [ensureSessionAndVoice, onSavedNote, pushContext]
    );

    const triggerAnalyzeRef = useRef(runAnalysis);
    useEffect(() => {
      triggerAnalyzeRef.current = runAnalysis;
    }, [runAnalysis]);

    const handleStartScreenShare = async () => {
      setShareError(null);
      if (!sessionIdRef.current) {
        await ensureSessionAndVoice();
      }

      const buf = new ScreenRollingBuffer();
      bufferRef.current = buf;

      try {
        await buf.start({
          onEnded: () => {
            setSharing(false);
            setHasAudio(false);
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
        setHasAudio(buf.hasAudio());
      } catch (err: any) {
        buf.stop();
        bufferRef.current = null;
        if (err?.name !== 'NotAllowedError') {
          setShareError(err?.message || 'Could not start screen sharing.');
        }
      }
    };

    const handleStopScreenShare = () => {
      bufferRef.current?.stop();
      bufferRef.current = null;
      setSharing(false);
      setHasAudio(false);
      setSeeingTitle(null);
    };

    const handleCloseCompletely = () => {
      closingProgrammaticallyRef.current = true;
      handleStopScreenShare();
      if (voiceConnected) {
        setAgoraPaused(true, isMuted);
      }
      if (pipWindowRef.current && !pipWindowRef.current.closed) {
        try {
          pipWindowRef.current.close();
        } catch {}
      }
      pipWindowRef.current = null;
      setPipWindow(null);
      setLatestInsight(null);
      onOpenChange(false);
      onDeactivate();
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
        const ok = idx === mcq.correctOptionIndex;
        setMcqResult({ isCorrect: ok, feedback: mcq.explanation });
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
          'Pocket Note';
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
          onSavedNote?.();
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

    // Cleanup everything on full component unmount
    useEffect(() => {
      return () => {
        closingProgrammaticallyRef.current = true;
        if (pipWindowRef.current && !pipWindowRef.current.closed) {
          try {
            pipWindowRef.current.close();
          } catch {}
        }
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

    if (!active) return null;

    const speaking = voiceConnected && open && remoteAudioLevel > 0.08;
    const activeStageId = pipWindow ? 'milo-pocket-stage-pip' : 'milo-pocket-stage-page';

    const renderPanelContent = (inPip: boolean) => (
      <div
        className={
          inPip
            ? 'w-full h-full flex flex-col bg-obsidian text-ivory overflow-hidden'
            : 'pointer-events-auto w-[256px] max-w-[calc(100vw-2.5rem)] obsidian-card rounded-2xl border border-hairline shadow-2xl overflow-hidden flex flex-col'
        }
      >
        {/* Ultra-minimal icon-only header */}
        <div className="px-2.5 py-1.5 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5">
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
              className={`w-2 h-2 rounded-full ${
                speaking
                  ? 'bg-amber-warm animate-ping'
                  : voiceConnected
                  ? isMuted
                    ? 'bg-rose-400'
                    : 'bg-emerald-400'
                  : sharing
                  ? 'bg-amber-warm'
                  : 'bg-ivory-dim/50'
              }`}
            />
            {sharing && (
              <Volume2
                className={`w-3 h-3 ${hasAudio ? 'text-emerald-400' : 'text-ivory-dim/40'}`}
              />
            )}
          </div>

          <div className="flex items-center gap-0.5">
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
                {isMuted ? <MicOff className="w-3 h-3" /> : <Mic className="w-3 h-3" />}
              </button>
            )}
            {sharing && (
              <button
                type="button"
                onClick={handleStopScreenShare}
                title="Stop screen share"
                className="p-1 rounded-md text-ivory-muted hover:text-rose-300 hover:bg-white/5 transition"
              >
                <MonitorOff className="w-3 h-3" />
              </button>
            )}
            {!inPip && pipSupported && (
              <button
                type="button"
                onClick={() => void requestPipWindow()}
                title="Float over other tabs"
                className="p-1 rounded-md text-ivory-muted hover:text-ivory hover:bg-white/5 transition"
              >
                <PictureInPicture2 className="w-3 h-3" />
              </button>
            )}
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              title="Minimize (pauses voice)"
              className="p-1 rounded-md text-ivory-muted hover:text-ivory hover:bg-white/5 transition"
            >
              <Minus className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={handleCloseCompletely}
              title="Close"
              className="p-1 rounded-md text-ivory-muted hover:text-ivory hover:bg-white/5 transition"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        </div>

        {/* Milo Character Centerpiece */}
        <div className="relative flex flex-col items-center justify-center py-2 shrink-0">
          <div
            className={`absolute w-20 h-20 rounded-full blur-xl transition-all duration-300 ${
              speaking || analyzing
                ? 'bg-amber-warm/30 scale-110'
                : voiceConnected && !isMuted
                ? 'bg-emerald-400/10'
                : 'bg-white/[0.03]'
            }`}
          />
          <div className="relative w-24 h-20">
            <PocketMiloAvatar
              stageId={activeStageId}
              scale={2}
              speaking={speaking}
              thinking={Boolean(analyzing)}
            />
          </div>

          {analyzing && (
            <span className="mt-0.5 inline-flex items-center gap-1 font-mono text-[10px] text-amber-warm">
              <Loader2 className="w-2.5 h-2.5 animate-spin" />
              {analyzing === 'take-notes'
                ? 'Saving note...'
                : analyzing === 'quiz'
                ? 'Quiz...'
                : 'Thinking...'}
            </span>
          )}
          {!analyzing && sharing && seeingTitle && (
            <span
              title={seeingTitle}
              className="mt-0.5 max-w-[190px] truncate font-mono text-[9px] text-ivory-dim/80"
            >
              Seeing: {seeingTitle}
            </span>
          )}
        </div>

        {/* Compact Action Pills */}
        <div className="px-3 pb-2.5 flex items-center justify-center gap-1.5 shrink-0">
          {!sharing ? (
            <>
              <button
                type="button"
                onClick={handleStartScreenShare}
                className="px-3 py-1.5 rounded-full bg-amber-warm text-obsidian font-medium text-[11px] flex items-center gap-1.5 hover:brightness-110 transition"
              >
                <Monitor className="w-3 h-3" />
                <span>Share Tab</span>
              </button>
              {hasRecentContext && (
                <button
                  type="button"
                  disabled={Boolean(analyzing)}
                  onClick={() => void runAnalysis('take-notes')}
                  title="Take notes on what we just did"
                  className="px-2.5 py-1.5 rounded-full bg-white/5 border border-hairline text-ivory-muted hover:text-amber-warm disabled:opacity-40 text-[11px] flex items-center gap-1 transition"
                >
                  <NotebookPen className="w-3 h-3" />
                  <span>Note</span>
                </button>
              )}
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={Boolean(analyzing)}
                onClick={() => void runAnalysis('explain-20s')}
                title="Explain last 20 seconds"
                className="px-2.5 py-1.5 rounded-full bg-amber-warm/15 border border-amber-warm/40 text-amber-warm hover:bg-amber-warm/25 disabled:opacity-45 text-[11px] font-medium flex items-center gap-1 transition"
              >
                <Sparkles className="w-3 h-3" />
                <span>20s</span>
              </button>
              <button
                type="button"
                disabled={Boolean(analyzing)}
                onClick={() => void runAnalysis('quiz')}
                title="Quiz me on screen"
                className="px-2.5 py-1.5 rounded-full bg-white/5 border border-hairline text-ivory hover:bg-white/10 disabled:opacity-45 text-[11px] font-medium flex items-center gap-1 transition"
              >
                <HelpCircle className="w-3 h-3 text-amber-warm" />
                <span>Quiz</span>
              </button>
              <button
                type="button"
                disabled={Boolean(analyzing)}
                onClick={() => void runAnalysis('take-notes')}
                title="Take notes on what we just did"
                className="px-2.5 py-1.5 rounded-full bg-white/5 border border-hairline text-ivory hover:bg-white/10 disabled:opacity-45 text-[11px] font-medium flex items-center gap-1 transition"
              >
                <NotebookPen className="w-3 h-3 text-emerald-400" />
                <span>Note</span>
              </button>
            </>
          )}
        </div>

        {shareError && (
          <p className="mx-3 mb-2 text-[10px] text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-2 py-1 text-center">
            {shareError}
          </p>
        )}

        {/* Transient compact result card */}
        {latestInsight && (
          <div className="mx-2.5 mb-2.5 rounded-xl bg-obsidian-elevated border border-hairline p-2.5 space-y-1.5 max-h-36 overflow-y-auto relative">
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
                  Added to library & Brain Map ({latestInsight.savedNote.concepts.length} concepts)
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

    if (pipWindow && !pipWindow.closed) {
      return createPortal(
        open ? (
          renderPanelContent(true)
        ) : (
          <button
            type="button"
            onClick={() => onOpenChange(true)}
            title="Click to talk with Milo"
            className="w-full h-full flex items-center justify-center bg-obsidian hover:bg-obsidian-elevated cursor-pointer relative transition"
          >
            <div className="w-20 h-16">
              <PocketMiloAvatar stageId="milo-pocket-stage-pip-min" scale={1.8} />
            </div>
            <span
              className={`absolute top-2 right-2 w-2 h-2 rounded-full ${
                sharing ? 'bg-amber-warm animate-pulse' : 'bg-ivory-dim/50'
              }`}
            />
          </button>
        ),
        pipWindow.document.body
      );
    }

    return (
      <div className="fixed right-5 bottom-6 z-50 flex flex-col items-end gap-2.5 pointer-events-none">
        {open && renderPanelContent(false)}

        {/* Minimized / Docked Milo Character Circle (only visible once activated) */}
        {!open && (
          <button
            type="button"
            onClick={() => onOpenChange(true)}
            aria-label="Open Milo Pocket"
            title="Open Milo Pocket"
            className={`pointer-events-auto relative w-14 h-14 rounded-full flex items-center justify-center transition-all shadow-2xl border overflow-hidden ${
              sharing
                ? 'bg-obsidian-elevated border-amber-warm/60 hover:scale-105'
                : 'bg-obsidian-elevated border-hairline hover:border-amber-warm/50 hover:scale-105'
            }`}
          >
            <div className="w-12 h-12">
              <PocketMiloAvatar stageId="milo-pocket-stage-dock" scale={1.4} />
            </div>
            {sharing && (
              <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-amber-warm animate-pulse" />
            )}
          </button>
        )}
      </div>
    );
  }
);

export default MiloPocketWidget;
