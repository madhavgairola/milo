'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  ArrowLeft,
  ArrowRight,
  Mic,
  MicOff,
  Lightbulb,
  Pause,
  Play,
  SkipForward,
  Flag,
  Send,
  CheckCircle2,
  Circle,
  AlertCircle,
  Loader2,
  Sparkles,
  Link2,
} from 'lucide-react';
import type { BoardRepairSpec, StudySession } from '@/lib/db';
import MiloCompanionCard from '@/components/MiloCompanionCard';
import WhiteboardWorkspace from '@/components/WhiteboardWorkspace';
import ScreenBuddyWorkspace, { type ScreenBuddyHandle } from '@/components/ScreenBuddyWorkspace';
import { setAgoraMicMuted, setAgoraPaused, startAgoraVoice, stopAgoraVoice } from '@/lib/agoraClient';

interface StudyRoomClientProps {
  initialSession: StudySession;
}

function tokenToMcqIndex(token: string): number | null {
  switch (token.toLowerCase()) {
    case 'a':
    case '1':
    case 'one':
      return 0;
    case 'b':
    case '2':
    case 'two':
      return 1;
    case 'c':
    case '3':
    case 'three':
      return 2;
    case 'd':
    case '4':
    case 'four':
      return 3;
    default:
      return null;
  }
}

function matchSpokenMcqOption(spoken: string, options?: string[]): number | null {
  if (!options || options.length === 0) return null;
  const raw = spoken.trim();
  if (!raw) return null;

  const hasExplicitVerb = /\b(pick|choose|select|lock\s+in|go\s+with|final\s+answer|my\s+answer\s+is)\b/i.test(raw);
  if (
    (raw.endsWith('?') ||
      /\b(is it|could it be|might it be|what about|why not|tell me|give me|not sure|maybe|wait|explain|hint|confused|think about)\b/i.test(
        raw
      )) &&
    !hasExplicitVerb
  ) {
    return null;
  }

  const clean = raw.replace(/[.!,]+$/g, '').trim();
  if (!clean) return null;
  const words = clean.split(/\s+/).filter(Boolean);

  // Form A: explicit action command
  const formA = clean.match(
    /\b(?:pick|choose|select|lock\s+in|go\s+with|final\s+answer\s+is|my\s+answer\s+is)\s+(?:option\s+|number\s+)?(a|b|c|d|1|2|3|4|one|two|three|four)\b/i
  );
  if (formA) {
    const idx = tokenToMcqIndex(formA[1]);
    return idx !== null && idx < options.length ? idx : null;
  }

  // Form B: short direct option utterance (<= 4 words)
  if (words.length <= 4) {
    const formB1 = clean.match(
      /^(?:(?:it'?s|answer\s+is)\s+)?(?:option|number)\s+(a|b|c|d|1|2|3|4|one|two|three|four)$/i
    );
    if (formB1) {
      const idx = tokenToMcqIndex(formB1[1]);
      return idx !== null && idx < options.length ? idx : null;
    }

    const formB2 = clean.match(/^(?:it'?s\s+)?(a|b|c|d|1|2|3|4)$/i);
    if (formB2) {
      // Avoid matching lone filler utterance "a"
      if (words.length === 1 && formB2[1].toLowerCase() === 'a') {
        return null;
      }
      const idx = tokenToMcqIndex(formB2[1]);
      return idx !== null && idx < options.length ? idx : null;
    }
  }

  return null;
}

export default function StudyRoomClient({ initialSession }: StudyRoomClientProps) {
  const router = useRouter();
  const [session, setSession] = useState<StudySession>(initialSession);
  const [answerInput, setAnswerInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [checkingBoard, setCheckingBoard] = useState(false);
  const [repairingBoard, setRepairingBoard] = useState(false);
  const [pendingRepair, setPendingRepair] = useState<BoardRepairSpec | null>(null);
  const [evaluatingFinal, setEvaluatingFinal] = useState(false);
  const [paused, setPaused] = useState(false);

  // Voice state (Agora Gemini Live + graceful SpeechRecognition fallback)
  const [voiceStatus, setVoiceStatus] = useState<'off' | 'connecting' | 'live' | 'fallback'>('off');
  const [voiceBanner, setVoiceBanner] = useState<string | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [agentSpeaking, setAgentSpeaking] = useState(false);
  const [dictating, setDictating] = useState(false);

  const agentIdRef = useRef<string | null>(null);
  const lastStageChangeAtRef = useRef(Date.now());
  const submittingRef = useRef(false);
  const lockedMcqStageIdRef = useRef<string | null>(null);
  const recognitionRef = useRef<any>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const screenBuddyRef = useRef<ScreenBuddyHandle | null>(null);
  const pausedRef = useRef(paused);
  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  const activeStage =
    session.stages[session.currentStageIndex] || session.stages[0];
  const stageResult = activeStage ? session.stageResults[activeStage.id] : undefined;
  const activeStageRef = useRef(activeStage);
  const stageCompletedRef = useRef(Boolean(stageResult?.completed));
  useEffect(() => {
    activeStageRef.current = activeStage;
    stageCompletedRef.current = Boolean(stageResult?.completed);
  }, [activeStage, stageResult?.completed]);
  const stageTurns = session.turns.filter((t) => t.stageId === activeStage?.id);

  const isLastStage = session.currentStageIndex >= session.stages.length - 1;
  const isLastStageRef = useRef(isLastStage);
  const autoAdvanceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    lastStageChangeAtRef.current = Date.now();
    lockedMcqStageIdRef.current = null;
    if (autoAdvanceTimerRef.current) {
      clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
  }, [activeStage?.id]);
  const handleSelectMcqRef = useRef<
    (optionIdx: number, opts?: { autoAdvance?: boolean }) => Promise<void>
  >(async () => {});
  const handleAdvanceStageRef = useRef<(skip?: boolean) => Promise<void>>(async () => {});
  const handleTurnSubmitRef = useRef<(textOverride?: string) => Promise<void>>(async () => {});
  useEffect(() => {
    isLastStageRef.current = isLastStage;
  }, [isLastStage]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [session.turns.length]);

  const handleTurnSubmit = useCallback(
    async (textOverride?: string) => {
      const cleanText = (textOverride ?? answerInput).trim();
      if (!cleanText || !activeStage || submitting || submittingRef.current || paused) return;

      submittingRef.current = true;
      setSubmitting(true);
      if (!textOverride) setAnswerInput('');

      try {
        const res = await fetch('/api/study/turn', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: session.id,
            stageId: activeStage.id,
            action: 'answer',
            answerText: cleanText,
          }),
        });
        const data = await res.json();
        if (data.session) setSession(data.session);
      } finally {
        submittingRef.current = false;
        setSubmitting(false);
      }
    },
    [answerInput, activeStage, submitting, paused, session.id]
  );

  // Always connect Agora + Gemini Live voice so Milo feels like talking to a real person
  useEffect(() => {
    let cancelled = false;

    const bootVoice = async () => {
      setVoiceStatus('connecting');
      try {
        const candidateUid = Math.floor(1000 + Math.random() * 8000);
        const res = await fetch('/api/agora-mllm/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: initialSession.id, candidateUid }),
        });
        const data = await res.json();
        if (cancelled) {
          if (data?.agent_id) {
            fetch('/api/agora-mllm/stop', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ agent_id: data.agent_id }),
            }).catch(() => {});
          }
          return;
        }

        if (!data.available) {
          setVoiceStatus('fallback');
          setVoiceBanner(data.reason || 'Voice call unavailable — mic dictation & text active.');
          return;
        }

        agentIdRef.current = data.agent_id;
        await startAgoraVoice(data.app_id, data.channel_name, candidateUid, data.candidate_token, {
          onRemoteAudioLevel: (lvl) => setAgentSpeaking(lvl > 15),
          onTranscript: (speaker, text, isFinal) => {
            if (speaker === 'user' && isFinal && text.trim().length >= 1 && !pausedRef.current) {
              const spoken = text.trim();
              const now = Date.now();

              // Ignore echoed system injections and stale chunks right after stage switch
              if (/^\[/.test(spoken) || now - lastStageChangeAtRef.current < 500) {
                return;
              }

              if (screenBuddyRef.current?.isSharing()) {
                if (/explain.*(20|twenty|last|just happened|that|this|video|screen)|what did (he|she|they) (just )?say|break (that|this) down/i.test(spoken)) {
                  screenBuddyRef.current.triggerExplain20s(spoken);
                  return;
                }
                if (/quiz me|test me|ask me (a )?question/i.test(spoken)) {
                  screenBuddyRef.current.triggerQuiz();
                  return;
                }
              }

              if (
                stageCompletedRef.current &&
                !submittingRef.current &&
                spoken.split(/\s+/).length <= 5 &&
                /^(?:ok(?:ay)?\s+|alright\s+|let'?s\s+)?(?:next(?:\s+(?:question|stage|one))?|move\s+on|continue|keep\s+going)[.!?]*$/i.test(
                  spoken
                )
              ) {
                if (autoAdvanceTimerRef.current) {
                  clearTimeout(autoAdvanceTimerRef.current);
                  autoAdvanceTimerRef.current = null;
                }
                void handleAdvanceStageRef.current(false);
                return;
              }

              if (
                !stageCompletedRef.current &&
                /tell me the answer|give me the answer|what'?s the answer|which (option|one) is (right|correct)|just tell me|answer to this/i.test(
                  spoken
                )
              ) {
                if (agentIdRef.current) {
                  fetch('/api/agora-mllm/workspace-update', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      agent_id: agentIdRef.current,
                      interrupt: true,
                      text: `[ANTI-SPOILER GUARD] Student asked for the answer on "${activeStageRef.current?.concept || 'this question'}" before attempting it. Playfully refuse to give away the answer and offer ONE short Socratic nudge without revealing the answer.`,
                    }),
                  }).catch(() => {});
                }
                return;
              }

              if (activeStageRef.current?.type === 'mcq') {
                if (
                  !stageCompletedRef.current &&
                  !submittingRef.current &&
                  lockedMcqStageIdRef.current !== activeStageRef.current.id
                ) {
                  const matchedIdx = matchSpokenMcqOption(
                    spoken,
                    activeStageRef.current.mcqOptions
                  );
                  if (matchedIdx !== null) {
                    void handleSelectMcqRef.current(matchedIdx, { autoAdvance: true });
                  }
                }
                // Never fall through to handleTurnSubmit on an MCQ stage
                return;
              }

              // Feed real voice utterance directly into the Deterministic Scoring Brain on non-MCQ stages
              if (spoken.length > 2 && !submittingRef.current && !stageCompletedRef.current) {
                void handleTurnSubmitRef.current(spoken);
              }
            }
          },
        });
        if (cancelled) {
          stopAgoraVoice().catch(() => {});
          if (data?.agent_id) {
            fetch('/api/agora-mllm/stop', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ agent_id: data.agent_id }),
            }).catch(() => {});
          }
          if (agentIdRef.current === data?.agent_id) {
            agentIdRef.current = null;
          }
          return;
        }
        setVoiceStatus('live');
      } catch (err: any) {
        if (!cancelled) {
          setVoiceStatus('fallback');
          setVoiceBanner(err?.message || 'Voice call unavailable — switched to mic dictation & text.');
        }
      }
    };

    const bootTimer = setTimeout(() => {
      void bootVoice();
    }, 120);

    return () => {
      cancelled = true;
      clearTimeout(bootTimer);
      if (autoAdvanceTimerRef.current) {
        clearTimeout(autoAdvanceTimerRef.current);
        autoAdvanceTimerRef.current = null;
      }
      stopAgoraVoice().catch(() => {});
      const activeAgentId = agentIdRef.current;
      agentIdRef.current = null;
      if (activeAgentId) {
        fetch('/api/agora-mllm/stop', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ agent_id: activeAgentId }),
        }).catch(() => {});
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSession.id]);

  const handleSelectMcq = async (
    optionIdx: number,
    opts?: { autoAdvance?: boolean }
  ) => {
    if (
      !activeStage ||
      submitting ||
      submittingRef.current ||
      stageResult?.completed ||
      lockedMcqStageIdRef.current === activeStage.id ||
      paused
    ) {
      return;
    }
    const stageIdAtSelect = activeStage.id;
    submittingRef.current = true;
    lockedMcqStageIdRef.current = stageIdAtSelect;
    setSubmitting(true);
    try {
      const res = await fetch('/api/study/turn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: session.id,
          stageId: stageIdAtSelect,
          action: 'answer',
          selectedOptionIndex: optionIdx,
        }),
      });
      if (!res.ok) {
        lockedMcqStageIdRef.current = null;
        return;
      }
      const data = await res.json();
      if (data.session) setSession(data.session);

      if (agentIdRef.current) {
        const chosenText = activeStage.mcqOptions?.[optionIdx] || `Option ${optionIdx + 1}`;
        const statusWord = data.isCorrect ? 'CORRECT' : 'INCORRECT';
        fetch('/api/agora-mllm/workspace-update', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            agent_id: agentIdRef.current,
            interrupt: true,
            text: `[USER LOCKED IN OPTION ${optionIdx + 1}]: "${chosenText}" — Result: ${statusWord}. ${data.feedback || ''} React in 1 brief natural sentence without spoiling upcoming stages.`,
          }),
        }).catch(() => {});
      }

      if (opts?.autoAdvance && !isLastStageRef.current) {
        if (autoAdvanceTimerRef.current) {
          clearTimeout(autoAdvanceTimerRef.current);
        }
        autoAdvanceTimerRef.current = setTimeout(() => {
          autoAdvanceTimerRef.current = null;
          if (!pausedRef.current && activeStageRef.current?.id === stageIdAtSelect) {
            void handleAdvanceStageRef.current(false);
          }
        }, 3200);
      }
    } catch {
      lockedMcqStageIdRef.current = null;
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const handleCheckBoard = async ({
    diagramSummary,
    imageBase64,
  }: {
    diagramSummary: string;
    imageBase64?: string;
  }) => {
    if (!activeStage || checkingBoard || paused) return;
    setCheckingBoard(true);
    try {
      const res = await fetch('/api/study/analyze-board', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: session.id,
          stageId: activeStage.id,
          diagramSummary,
          imageBase64,
          userNote: answerInput.trim() || undefined,
          agentId: agentIdRef.current || undefined,
        }),
      });
      const data = await res.json();
      if (data.session) setSession(data.session);
      if (data.boardRepair) setPendingRepair(data.boardRepair);
      if (answerInput.trim()) setAnswerInput('');
    } finally {
      setCheckingBoard(false);
    }
  };

  const handleRequestBoardRepair = async ({
    diagramSummary,
    imageBase64,
  }: {
    diagramSummary: string;
    imageBase64?: string;
  }): Promise<BoardRepairSpec | null> => {
    if (!activeStage || repairingBoard || paused) return null;
    setRepairingBoard(true);
    try {
      const res = await fetch('/api/study/analyze-board', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: session.id,
          stageId: activeStage.id,
          diagramSummary,
          imageBase64,
          userNote: answerInput.trim() || undefined,
          agentId: agentIdRef.current || undefined,
          requestRepair: true,
        }),
      });
      const data = await res.json();
      if (data.session) setSession(data.session);
      return (data.boardRepair as BoardRepairSpec) || null;
    } finally {
      setRepairingBoard(false);
    }
  };

  const handleRequestHint = async () => {
    if (!activeStage || submitting || paused) return;
    setSubmitting(true);
    try {
      const res = await fetch('/api/study/turn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: session.id,
          stageId: activeStage.id,
          action: 'hint',
        }),
      });
      const data = await res.json();
      if (data.session) setSession(data.session);

      if (agentIdRef.current) {
        fetch('/api/agora-mllm/workspace-update', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            agent_id: agentIdRef.current,
            text: `[STUDENT ASKED FOR A HINT on "${activeStage.concept}"] Give a 1-sentence gentle clue from their notes WITHOUT revealing the correct option or full answer.`,
          }),
        }).catch(() => {});
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleEndSession = async () => {
    if (autoAdvanceTimerRef.current) {
      clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
    setEvaluatingFinal(true);
    try {
      await stopAgoraVoice().catch(() => {});
      if (agentIdRef.current) {
        await fetch('/api/agora-mllm/stop', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ agent_id: agentIdRef.current }),
        }).catch(() => {});
      }

      const res = await fetch('/api/study/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: session.id }),
      });
      if (res.ok) {
        router.push(`/report/${session.id}`);
      } else {
        setEvaluatingFinal(false);
      }
    } catch {
      setEvaluatingFinal(false);
    }
  };

  const handleAdvanceStage = async (skip: boolean = false) => {
    if (autoAdvanceTimerRef.current) {
      clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
    if (!activeStage || submitting || submittingRef.current) return;
    if (isLastStage) {
      await handleEndSession();
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const res = await fetch('/api/study/turn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: session.id,
          stageId: activeStage.id,
          action: skip ? 'skip' : 'advance',
        }),
      });
      const data = await res.json();
      if (data.session) {
        setSession(data.session);
        setPendingRepair(null);
        const nextSt = data.session.stages[data.session.currentStageIndex];
        if (agentIdRef.current && nextSt) {
          const optsText =
            nextSt.type === 'mcq' && nextSt.mcqOptions?.length
              ? `\nOn-Screen Options:\n${nextSt.mcqOptions
                  .map((o: string, i: number) => `Option ${i + 1}: ${o}`)
                  .join('\n')}`
              : '';
          fetch('/api/agora-mllm/workspace-update', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              agent_id: agentIdRef.current,
              text: `[STAGE TRANSITION] Now on "${nextSt.title}" (${nextSt.concept}).\nQuestion on screen: ${nextSt.prompt}${optsText}\nIntroduce this naturally WITHOUT revealing or hinting at the answer.`,
            }),
          }).catch(() => {});
        }
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  useEffect(() => {
    handleSelectMcqRef.current = handleSelectMcq;
    handleAdvanceStageRef.current = handleAdvanceStage;
    handleTurnSubmitRef.current = handleTurnSubmit;
  });

  const handleMicToggle = async () => {
    if (voiceStatus === 'live') {
      const next = !isMuted;
      await setAgoraMicMuted(next);
      setIsMuted(next);
      return;
    }

    // Browser Web Speech API dictation fallback for Text / Fallback mode
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setVoiceBanner('Browser speech dictation is not supported here—type your answer directly.');
      return;
    }

    if (dictating && recognitionRef.current) {
      recognitionRef.current.stop();
      setDictating(false);
      return;
    }

    const rec = new SpeechRecognition();
    rec.lang = 'en-US';
    rec.interimResults = false;
    rec.onresult = (event: any) => {
      const transcript = event.results?.[0]?.[0]?.transcript;
      if (transcript) {
        setAnswerInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
      }
    };
    rec.onend = () => setDictating(false);
    rec.onerror = () => setDictating(false);
    recognitionRef.current = rec;
    setDictating(true);
    rec.start();
  };

  const handleTogglePause = async () => {
    const nextPaused = !paused;
    setPaused(nextPaused);
    if (voiceStatus === 'live') {
      await setAgoraPaused(nextPaused, isMuted);
    }
  };

  // Keyboard shortcuts for Quick Drill MCQs (1-4 and Enter)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!activeStage || activeStage.type !== 'mcq') return;
      if (document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA') {
        return;
      }
      if (['1', '2', '3', '4'].includes(e.key) && !stageResult?.completed) {
        const idx = Number(e.key) - 1;
        if (activeStage.mcqOptions?.[idx]) handleSelectMcq(idx);
      } else if (e.key === 'Enter' && stageResult?.completed) {
        handleAdvanceStage(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeStage, stageResult]);

  const pulseClass =
    session.livePulse === 'Crushing It'
      ? 'bg-status-emerald/15 border-status-emerald/40 text-status-emerald'
      : session.livePulse === 'Needs Polish'
      ? 'bg-status-rose/15 border-status-rose/40 text-status-rose'
      : 'bg-amber-warm/15 border-amber-warm/40 text-amber-warm';

  if (evaluatingFinal) {
    return (
      <div className="min-h-screen bg-obsidian flex flex-col items-center justify-center p-6 text-center space-y-4">
        <Loader2 className="w-8 h-8 text-amber-warm animate-spin" />
        <h2 className="font-serif text-3xl text-ivory">Synthesizing your mastery report...</h2>
        <p className="text-xs font-mono text-ivory-muted">
          Grading concepts & writing your session learnings back into data/summary.md
        </p>
      </div>
    );
  }

  return (
    <div className="h-screen bg-obsidian text-ivory flex flex-col overflow-hidden">
      {/* Slim Top Stepper Bar */}
      <header className="h-14 border-b border-hairline bg-obsidian-card/80 px-4 sm:px-6 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <Link
            href="/"
            className="p-1.5 rounded-lg hover:bg-white/5 text-ivory-muted hover:text-ivory transition"
            title="Back to Dashboard"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-ivory truncate">{session.title}</div>
            <div className="font-mono text-[10px] text-ivory-dim truncate">
              {session.noteTitles.join(' · ')}
            </div>
          </div>
        </div>

        {/* Center Segmented Stage Stepper */}
        <div className="hidden md:flex items-center gap-1.5">
          {session.stages.map((st, idx) => {
            const done = Boolean(session.stageResults[st.id]?.completed);
            const current = idx === session.currentStageIndex;
            return (
              <div key={st.id} className="flex items-center gap-1.5">
                <div
                  className={`px-2.5 py-1 rounded-lg font-mono text-[11px] flex items-center gap-1.5 border transition ${
                    current
                      ? 'bg-amber-warm/15 border-amber-warm/50 text-amber-warm'
                      : done
                      ? 'bg-status-emerald/10 border-status-emerald/30 text-status-emerald'
                      : 'bg-obsidian border-hairline text-ivory-dim'
                  }`}
                >
                  <span>0{idx + 1}</span>
                  <span className="max-w-[110px] truncate">{st.title}</span>
                </div>
                {idx < session.stages.length - 1 && (
                  <span className="text-ivory-dim text-xs">→</span>
                )}
              </div>
            );
          })}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {paused ? (
            <span className="font-mono text-[10px] px-2.5 py-1 rounded-full bg-amber-warm/15 border border-amber-warm/30 text-amber-warm">
              Paused
            </span>
          ) : voiceStatus === 'live' ? (
            <span className="font-mono text-[10px] px-2.5 py-1 rounded-full bg-status-emerald/15 border border-status-emerald/30 text-status-emerald">
              ● Milo on call
            </span>
          ) : voiceStatus === 'connecting' ? (
            <span className="font-mono text-[10px] px-2.5 py-1 rounded-full bg-amber-warm/15 border border-amber-warm/30 text-amber-warm animate-pulse">
              Connecting to Milo...
            </span>
          ) : null}
          <span className="font-mono text-[11px] px-2.5 py-1 rounded-lg bg-obsidian border border-hairline text-ivory-muted">
            {session.currentStageIndex + 1} / {session.stages.length}
          </span>
        </div>
      </header>

      {voiceBanner && (
        <div className="bg-amber-warm/10 border-b border-amber-warm/25 px-6 py-1.5 text-[11px] font-mono text-amber-warm flex items-center justify-between">
          <span>{voiceBanner}</span>
          <button type="button" onClick={() => setVoiceBanner(null)} className="underline">
            dismiss
          </button>
        </div>
      )}

      {/* Main 2-Column Study Workspace */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4 p-4 overflow-y-auto lg:overflow-hidden">
        {/* LEFT PANEL (~72% -> 8.5 / 12 cols, use lg:col-span-8 or 9; 8/4 or 9/3) */}
        <section className="lg:col-span-8 xl:col-span-9 min-h-[480px] flex flex-col gap-3 min-w-0">
          {/* STAGE RENDERER */}
          {activeStage?.type === 'screen' && (
            <ScreenBuddyWorkspace
              ref={screenBuddyRef}
              sessionId={session.id}
              stageId={activeStage.id}
              agentIdRef={agentIdRef}
              paused={paused}
              onSessionUpdated={(updated) => setSession(updated)}
            />
          )}

          {activeStage?.type === 'mcq' && (
            <div className="flex-1 obsidian-card rounded-2xl p-6 sm:p-8 flex flex-col justify-between overflow-y-auto">
              <div className="max-w-2xl mx-auto w-full space-y-6 my-auto">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[11px] uppercase tracking-widest px-2.5 py-1 rounded-lg bg-amber-warm/15 text-amber-warm border border-amber-warm/30">
                    {activeStage.title} · {activeStage.concept}
                  </span>
                  {activeStage.bridgedFromNote && (
                    <span className="font-mono text-[11px] px-2.5 py-1 rounded-lg bg-white/5 border border-hairline text-ivory-muted inline-flex items-center gap-1.5">
                      <Link2 className="w-3 h-3 text-amber-warm" />
                      Bridges to: {activeStage.bridgedFromNote}
                    </span>
                  )}
                </div>

                <h2 className="font-serif text-2xl sm:text-3xl text-ivory leading-snug">
                  {activeStage.prompt}
                </h2>

                <div className="space-y-2.5">
                  {(activeStage.mcqOptions || []).map((opt, idx) => {
                    const isAnswered = Boolean(stageResult?.completed);
                    const isSelected = stageResult?.selectedOption === idx;
                    const isCorrect = activeStage.correctOptionIndex === idx;

                    let cardStyle =
                      'bg-obsidian-elevated border-hairline hover:border-amber-warm/50 text-ivory';
                    if (isAnswered) {
                      if (isCorrect) {
                        cardStyle =
                          'bg-status-emerald/15 border-status-emerald/60 text-ivory';
                      } else if (isSelected) {
                        cardStyle = 'bg-status-rose/15 border-status-rose/60 text-ivory';
                      } else {
                        cardStyle = 'bg-obsidian border-hairline text-ivory-dim opacity-65';
                      }
                    }

                    return (
                      <button
                        key={idx}
                        type="button"
                        disabled={isAnswered || submitting || paused}
                        onClick={() => handleSelectMcq(idx)}
                        className={`w-full p-4 rounded-xl border text-left flex items-center gap-3.5 transition ${cardStyle}`}
                      >
                        <kbd className="w-7 h-7 rounded-lg bg-obsidian border border-hairline font-mono text-xs flex items-center justify-center shrink-0 text-amber-warm">
                          {idx + 1}
                        </kbd>
                        <span className="text-sm leading-relaxed">{opt}</span>
                      </button>
                    );
                  })}
                </div>

                {stageResult?.completed && (
                  <div className="rounded-2xl bg-obsidian border border-hairline p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <p className="text-xs text-ivory/90 leading-relaxed">
                      {stageResult.feedback}
                    </p>
                    <button
                      type="button"
                      onClick={() => handleAdvanceStage(false)}
                      className="px-4 py-2.5 rounded-xl bg-amber-warm hover:bg-amber-deep text-obsidian font-semibold text-xs flex items-center gap-1.5 shrink-0 transition"
                    >
                      {isLastStage ? 'Finish & View Report' : 'Next Stage'}
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* VIVA / SOCRATIC PROBE / SYNTHESIS VIEW */}
          {(activeStage?.type === 'viva' ||
            activeStage?.type === 'probe' ||
            activeStage?.type === 'synthesis') && (
            <div className="flex-1 obsidian-card rounded-2xl p-5 sm:p-6 flex flex-col justify-between min-h-0">
              {/* Top Prompt Header */}
              <div className="pb-4 border-b border-hairline space-y-2 shrink-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[11px] uppercase tracking-widest px-2.5 py-0.5 rounded-lg bg-amber-warm/15 text-amber-warm border border-amber-warm/30">
                    {activeStage.title} · {activeStage.concept}
                  </span>
                  {activeStage.bridgedFromNote && (
                    <span className="font-mono text-[11px] px-2.5 py-0.5 rounded-lg bg-white/5 border border-hairline text-ivory-muted inline-flex items-center gap-1">
                      <Link2 className="w-3 h-3 text-amber-warm" />
                      Links to: {activeStage.bridgedFromNote}
                    </span>
                  )}
                </div>
                <h2 className="font-serif text-2xl text-ivory leading-snug">
                  {activeStage.prompt}
                </h2>
              </div>

              {/* Conversational Dialogue */}
              <div className="flex-1 overflow-y-auto py-4 space-y-3 pr-1">
                {stageTurns.map((t) => (
                  <div
                    key={t.id}
                    className={`flex flex-col ${
                      t.speaker === 'user' ? 'items-end' : 'items-start'
                    }`}
                  >
                    <div
                      className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                        t.speaker === 'user'
                          ? 'bg-amber-warm/15 border border-amber-warm/35 text-ivory'
                          : 'bg-obsidian-elevated border border-hairline text-ivory/90'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3 mb-1">
                        <span className="font-mono text-[10px] uppercase tracking-wider text-ivory-dim">
                          {t.speaker === 'user' ? 'You' : 'Milo'}
                        </span>
                        {t.depthLabel && (
                          <span
                            className={`font-mono text-[10px] px-1.5 py-0.5 rounded ${
                              t.depthLabel === 'Strong'
                                ? 'bg-status-emerald/15 text-status-emerald'
                                : t.depthLabel === 'Partial'
                                ? 'bg-amber-warm/15 text-amber-warm'
                                : 'bg-status-rose/15 text-status-rose'
                            }`}
                          >
                            {t.depthLabel} · {t.turnScore}%
                          </span>
                        )}
                      </div>
                      <p>{t.text}</p>
                    </div>
                  </div>
                ))}
                <div ref={chatEndRef} />
              </div>

              {/* Voice-First Status Bar (Typing only appears as fallback if Agora voice fails) */}
              <div className="pt-3 border-t border-hairline flex flex-col gap-2.5 shrink-0">
                {voiceStatus === 'fallback' ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleMicToggle}
                      className={`p-3 rounded-xl border transition shrink-0 ${
                        dictating
                          ? 'bg-amber-warm/15 border-amber-warm/50 text-amber-warm'
                          : 'bg-obsidian-elevated border-hairline text-ivory-muted hover:text-ivory'
                      }`}
                    >
                      <Mic className="w-4 h-4" />
                    </button>
                    <input
                      type="text"
                      value={answerInput}
                      disabled={paused || submitting}
                      onChange={(e) => setAnswerInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          handleTurnSubmit();
                        }
                      }}
                      placeholder={paused ? 'Paused' : 'Speak or type...'}
                      className="flex-1 rounded-xl bg-obsidian border border-hairline px-4 py-3 text-sm text-ivory placeholder:text-ivory-dim focus:outline-none focus:border-amber-warm/60"
                    />
                    <button
                      type="button"
                      disabled={submitting || !answerInput.trim() || paused}
                      onClick={() => handleTurnSubmit()}
                      className="px-4 py-3 rounded-xl bg-amber-warm hover:bg-amber-deep disabled:opacity-40 text-obsidian font-semibold text-xs flex items-center gap-1.5 transition shrink-0"
                    >
                      {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                      Send
                    </button>
                    {stageResult?.completed && (
                      <button
                        type="button"
                        onClick={() => handleAdvanceStage(false)}
                        className="px-4 py-3 rounded-xl bg-status-emerald hover:opacity-90 text-obsidian font-semibold text-xs flex items-center gap-1.5 shrink-0 transition"
                      >
                        {isLastStage ? 'Finish' : 'Next'}
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-3 px-2 py-1">
                    <div className="flex items-center gap-2.5 text-xs font-mono">
                      <span
                        className={`w-2 h-2 rounded-full ${
                          paused
                            ? 'bg-amber-warm'
                            : isMuted
                            ? 'bg-status-rose'
                            : agentSpeaking
                            ? 'bg-amber-warm animate-pulse'
                            : 'bg-status-emerald animate-pulse'
                        }`}
                      />
                      <span className="text-ivory-muted">
                        {paused
                          ? 'Session paused'
                          : isMuted
                          ? 'Mic muted'
                          : agentSpeaking
                          ? 'Milo is speaking...'
                          : voiceStatus === 'connecting'
                          ? 'Connecting to Milo...'
                          : 'Listening — speak naturally'}
                      </span>
                    </div>
                    {stageResult?.completed && (
                      <button
                        type="button"
                        onClick={() => handleAdvanceStage(false)}
                        className="px-4 py-2 rounded-xl bg-status-emerald hover:opacity-90 text-obsidian font-semibold text-xs flex items-center gap-1.5 shrink-0 transition"
                      >
                        {isLastStage ? 'Finish' : 'Next Stage'}
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* WHITEBOARD CHALLENGE (DEEP DIVE) OR TEACH MILO (FEYNMAN MODE) */}
          {(activeStage?.type === 'whiteboard' || activeStage?.type === 'teach') && (
            <div className="flex-1 flex flex-col gap-3 min-h-0">
              {/* Top Prompt & Checkpoints Strip */}
              <div className="obsidian-card rounded-2xl px-4 py-3 shrink-0 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono text-[10px] uppercase tracking-widest px-2 py-0.5 rounded bg-amber-warm/15 text-amber-warm border border-amber-warm/30 shrink-0">
                      {activeStage.type === 'teach' ? 'Teach Milo · Feynman Mode' : 'Whiteboard Challenge'}
                    </span>
                    <span className="text-xs font-medium text-ivory truncate">
                      {activeStage.prompt}
                    </span>
                  </div>
                  {(stageResult?.completed || activeStage.type === 'whiteboard') && (
                    <button
                      type="button"
                      onClick={() => handleAdvanceStage(false)}
                      className="px-3 py-1 rounded-lg bg-obsidian-elevated hover:bg-obsidian-hover border border-hairline text-xs font-medium text-ivory flex items-center gap-1 shrink-0"
                    >
                      {isLastStage ? 'Finish & Report' : 'Next Stage'}
                      <ArrowRight className="w-3 h-3 text-amber-warm" />
                    </button>
                  )}
                </div>

                {/* Live Concept Checkpoints Strip for Teach Milo */}
                {activeStage.checkpoints && activeStage.checkpoints.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <span className="font-mono text-[10px] uppercase tracking-wider text-ivory-dim">
                      Checkpoints:
                    </span>
                    {activeStage.checkpoints.map((cp) => (
                      <span
                        key={cp.id}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-mono border transition ${
                          cp.cleared
                            ? 'bg-status-emerald/15 border-status-emerald/40 text-status-emerald'
                            : 'bg-obsidian border-hairline text-ivory-muted'
                        }`}
                      >
                        {cp.cleared ? (
                          <CheckCircle2 className="w-3 h-3" />
                        ) : (
                          <Circle className="w-3 h-3" />
                        )}
                        {cp.label}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Excalidraw Canvas */}
              <div className="flex-1 min-h-[280px]">
                <WhiteboardWorkspace
                  onCheckBoard={handleCheckBoard}
                  checking={checkingBoard}
                  accentLabel="Check Board"
                  pendingRepair={pendingRepair}
                  onDismissRepair={() => setPendingRepair(null)}
                  onRequestRepair={handleRequestBoardRepair}
                  repairing={repairingBoard}
                />
              </div>

              {/* Voice-First Status Strip (Fallback text bar only if voice fails) */}
              {voiceStatus === 'fallback' ? (
                <div className="obsidian-card rounded-2xl p-2.5 flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleMicToggle}
                    className={`p-2.5 rounded-xl border transition shrink-0 ${
                      dictating
                        ? 'bg-amber-warm/15 border-amber-warm/50 text-amber-warm'
                        : 'bg-obsidian-elevated border-hairline text-ivory-muted hover:text-ivory'
                    }`}
                  >
                    <Mic className="w-4 h-4" />
                  </button>
                  <input
                    type="text"
                    value={answerInput}
                    disabled={paused || submitting}
                    onChange={(e) => setAnswerInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        handleTurnSubmit();
                      }
                    }}
                    placeholder="Walk Milo through your sketch..."
                    className="flex-1 bg-transparent px-2 py-1.5 text-sm text-ivory placeholder:text-ivory-dim focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={submitting || !answerInput.trim() || paused}
                    onClick={() => handleTurnSubmit()}
                    className="px-3.5 py-2 rounded-xl bg-amber-warm hover:bg-amber-deep disabled:opacity-40 text-obsidian font-semibold text-xs flex items-center gap-1.5 transition shrink-0"
                  >
                    {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                    Explain
                  </button>
                </div>
              ) : (
                <div className="obsidian-card rounded-2xl px-4 py-2.5 flex items-center justify-between gap-2 shrink-0">
                  <div className="flex items-center gap-2 text-xs font-mono text-ivory-muted">
                    <span
                      className={`w-2 h-2 rounded-full ${
                        paused
                          ? 'bg-amber-warm'
                          : isMuted
                          ? 'bg-status-rose'
                          : agentSpeaking
                          ? 'bg-amber-warm animate-pulse'
                          : 'bg-status-emerald animate-pulse'
                      }`}
                    />
                    <span>
                      {paused
                        ? 'Paused'
                        : isMuted
                        ? 'Mic muted'
                        : agentSpeaking
                        ? 'Milo is speaking...'
                        : 'Talk through your board as you sketch'}
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        {/* RIGHT SIDEBAR (~28% -> 4 / 12 or 3 / 12 cols): 3 Stacked Cards */}
        <aside className="lg:col-span-4 xl:col-span-3 flex flex-col gap-3 min-h-0 overflow-y-auto">
          {/* 1. Top Card: Piixpal Milo Companion */}
          <MiloCompanionCard
            mood={session.miloMood}
            isSpeaking={agentSpeaking}
            isListening={voiceStatus === 'live' || dictating}
            voiceActive={voiceStatus === 'live'}
            isMuted={isMuted}
          />

          {/* 2. Middle Card: Smart Controls Strip */}
          <div className="obsidian-card rounded-2xl p-3 grid grid-cols-5 gap-1.5">
            <button
              type="button"
              onClick={handleMicToggle}
              title={isMuted ? 'Unmute Mic' : 'Mute / Dictate'}
              className={`py-2.5 rounded-xl border flex flex-col items-center justify-center gap-1 text-[10px] font-mono transition ${
                isMuted
                  ? 'bg-status-rose/10 border-status-rose/30 text-status-rose'
                  : dictating || voiceStatus === 'live'
                  ? 'bg-amber-warm/15 border-amber-warm/40 text-amber-warm'
                  : 'bg-obsidian-elevated border-hairline text-ivory-muted hover:text-ivory'
              }`}
            >
              {isMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
              <span>Mic</span>
            </button>

            <button
              type="button"
              onClick={handleRequestHint}
              disabled={submitting || paused}
              title="Get a subtle hint from your notes"
              className="py-2.5 rounded-xl bg-obsidian-elevated hover:bg-obsidian-hover border border-hairline text-ivory-muted hover:text-amber-warm flex flex-col items-center justify-center gap-1 text-[10px] font-mono transition disabled:opacity-40"
            >
              <Lightbulb className="w-3.5 h-3.5" />
              <span>Hint</span>
            </button>

            <button
              type="button"
              onClick={handleTogglePause}
              title={paused ? 'Resume Session' : 'Pause Session'}
              className={`py-2.5 rounded-xl border flex flex-col items-center justify-center gap-1 text-[10px] font-mono transition ${
                paused
                  ? 'bg-amber-warm/15 border-amber-warm/40 text-amber-warm'
                  : 'bg-obsidian-elevated border-hairline text-ivory-muted hover:text-ivory'
              }`}
            >
              {paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
              <span>{paused ? 'Resume' : 'Pause'}</span>
            </button>

            <button
              type="button"
              onClick={() => handleAdvanceStage(true)}
              disabled={submitting}
              title="Skip / Next Stage"
              className="py-2.5 rounded-xl bg-obsidian-elevated hover:bg-obsidian-hover border border-hairline text-ivory-muted hover:text-ivory flex flex-col items-center justify-center gap-1 text-[10px] font-mono transition disabled:opacity-40"
            >
              <SkipForward className="w-3.5 h-3.5" />
              <span>Next</span>
            </button>

            <button
              type="button"
              onClick={handleEndSession}
              title="Finish and generate Final Report"
              className="py-2.5 rounded-xl bg-status-rose/10 hover:bg-status-rose/20 border border-status-rose/30 text-status-rose flex flex-col items-center justify-center gap-1 text-[10px] font-mono transition"
            >
              <Flag className="w-3.5 h-3.5" />
              <span>End</span>
            </button>
          </div>

          {/* 3. Bottom Card: Live Session Pulse */}
          <div className="obsidian-card rounded-2xl p-4 flex-1 flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[11px] uppercase tracking-widest text-ivory-dim">
                Live Pulse
              </span>
              <span className={`font-mono text-[11px] px-2.5 py-0.5 rounded-full border ${pulseClass}`}>
                {session.livePulse}
              </span>
            </div>

            {/* Completion Bar */}
            <div>
              <div className="flex items-center justify-between text-xs font-mono mb-1.5">
                <span className="text-ivory-muted">Completion</span>
                <span className="text-ivory font-semibold">{session.progressPercent}%</span>
              </div>
              <div className="h-2 rounded-full bg-obsidian overflow-hidden border border-hairline">
                <div
                  className="h-full bg-amber-warm transition-all duration-500 rounded-full"
                  style={{ width: `${session.progressPercent}%` }}
                />
              </div>
            </div>

            {/* Roadmap */}
            <div className="space-y-1.5">
              <div className="font-mono text-[10px] uppercase tracking-widest text-ivory-dim">
                Session Roadmap
              </div>
              <div className="space-y-1.5">
                {session.stages.map((st, idx) => {
                  const done = Boolean(session.stageResults[st.id]?.completed);
                  const current = idx === session.currentStageIndex;
                  return (
                    <div key={st.id} className="flex items-center gap-2 text-xs">
                      {done ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-status-emerald shrink-0" />
                      ) : current ? (
                        <Sparkles className="w-3.5 h-3.5 text-amber-warm shrink-0" />
                      ) : (
                        <Circle className="w-3.5 h-3.5 text-ivory-dim shrink-0" />
                      )}
                      <span
                        className={`truncate ${
                          current
                            ? 'text-ivory font-medium'
                            : done
                            ? 'text-ivory-muted'
                            : 'text-ivory-dim'
                        }`}
                      >
                        {st.concept}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Live Revision Watchlist */}
            <div className="pt-3 border-t border-hairline space-y-2">
              <div className="font-mono text-[10px] uppercase tracking-widest text-ivory-dim">
                Flagged for Revision ({session.revisionWatchlist.length})
              </div>
              {session.revisionWatchlist.length === 0 ? (
                <p className="text-[11px] text-ivory-dim">None yet</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {session.revisionWatchlist.map((w, idx) => (
                    <span
                      key={idx}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-status-rose/10 border border-status-rose/25 text-[11px] text-status-rose"
                    >
                      <AlertCircle className="w-3 h-3 shrink-0" />
                      <span className="truncate max-w-[170px]">{w.concept}</span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
