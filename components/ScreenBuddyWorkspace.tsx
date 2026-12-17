'use client';

import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import {
  Monitor,
  MonitorOff,
  Sparkles,
  Zap,
  BookmarkPlus,
  Check,
  Loader2,
  Volume2,
  Link2,
} from 'lucide-react';
import type { ScreenInsight, StudySession } from '@/lib/db';
import { ScreenRollingBuffer } from '@/lib/screenCapture';

export interface ScreenBuddyHandle {
  triggerExplain20s: (userQuestion?: string) => Promise<void>;
  triggerQuiz: () => Promise<void>;
  isSharing: () => boolean;
}

interface ScreenBuddyWorkspaceProps {
  sessionId: string;
  stageId: string;
  agentIdRef: React.MutableRefObject<string | null>;
  paused: boolean;
  onSessionUpdated: (session: StudySession) => void;
}

const ScreenBuddyWorkspace = forwardRef<ScreenBuddyHandle, ScreenBuddyWorkspaceProps>(
  function ScreenBuddyWorkspace(
    { sessionId, stageId, agentIdRef, paused, onSessionUpdated },
    ref
  ) {
    const bufferRef = useRef<ScreenRollingBuffer | null>(null);
    const videoPreviewRef = useRef<HTMLVideoElement | null>(null);

    const [sharing, setSharing] = useState(false);
    const [hasAudio, setHasAudio] = useState(false);
    const [analyzing, setAnalyzing] = useState<'explain-20s' | 'quiz' | null>(null);
    const [insight, setInsight] = useState<ScreenInsight | null>(null);
    const [selectedOption, setSelectedOption] = useState<number | null>(null);
    const [quizFeedback, setQuizFeedback] = useState<string | null>(null);
    const [savingNote, setSavingNote] = useState(false);
    const [savedNote, setSavedNote] = useState(false);
    const [errorMsg, setErrorMsg] = useState<string | null>(null);

    useEffect(() => {
      return () => {
        bufferRef.current?.stop();
        bufferRef.current = null;
      };
    }, []);

    useEffect(() => {
      if (sharing && videoPreviewRef.current && bufferRef.current) {
        const stream = bufferRef.current.getStream();
        if (stream && videoPreviewRef.current.srcObject !== stream) {
          videoPreviewRef.current.srcObject = stream;
          videoPreviewRef.current.play().catch(() => {});
        }
      }
    }, [sharing]);

    const handleStopSharing = useCallback(() => {
      bufferRef.current?.stop();
      bufferRef.current = null;
      setSharing(false);
      setHasAudio(false);
    }, []);

    const handleStartSharing = async () => {
      setErrorMsg(null);
      try {
        const buf = new ScreenRollingBuffer();
        await buf.start({
          onEnded: () => {
            setSharing(false);
            setHasAudio(false);
          },
          onSceneChange: async (frameBase64) => {
            if (paused) return;
            try {
              await fetch('/api/study/analyze-screen', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  sessionId,
                  intent: 'passive-watch',
                  frames: [frameBase64],
                  agentId: agentIdRef.current || undefined,
                }),
              });
            } catch {
              // ignore passive errors
            }
          },
        });
        bufferRef.current = buf;
        setHasAudio(buf.hasAudio());
        setSharing(true);
      } catch (err: any) {
        setErrorMsg(
          err?.name === 'NotAllowedError'
            ? 'Screen share cancelled.'
            : err?.message || 'Could not start screen share.'
        );
      }
    };

    const runAnalysis = useCallback(
      async (intent: 'explain-20s' | 'quiz', userQuestion?: string) => {
        if (!bufferRef.current || analyzing || paused) return;
        setAnalyzing(intent);
        setErrorMsg(null);
        setSelectedOption(null);
        setQuizFeedback(null);
        setSavedNote(false);

        try {
          const captured = bufferRef.current.captureWindow();
          const res = await fetch('/api/study/analyze-screen', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              sessionId,
              intent,
              frames: captured.frames,
              audioWavBase64: captured.audioWavBase64,
              userQuestion,
              agentId: agentIdRef.current || undefined,
            }),
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Screen analysis failed');
          if (data.insight) setInsight(data.insight);
          if (data.session) onSessionUpdated(data.session);
        } catch (err: any) {
          setErrorMsg(err?.message || 'Could not analyze screen.');
        } finally {
          setAnalyzing(null);
        }
      },
      [analyzing, paused, sessionId, agentIdRef, onSessionUpdated]
    );

    useImperativeHandle(
      ref,
      () => ({
        triggerExplain20s: async (q?: string) => {
          await runAnalysis('explain-20s', q);
        },
        triggerQuiz: async () => {
          await runAnalysis('quiz');
        },
        isSharing: () => sharing,
      }),
      [runAnalysis, sharing]
    );

    const handleSelectScreenQuizOption = async (optIdx: number) => {
      if (!insight?.generatedMcq || selectedOption !== null || paused) return;
      const mcq = insight.generatedMcq;
      setSelectedOption(optIdx);

      try {
        const res = await fetch('/api/study/turn', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId,
            stageId,
            action: 'screen-mcq-answer',
            selectedOptionIndex: optIdx,
            correctOptionIndex: mcq.correctOptionIndex,
            options: mcq.options,
            concept: mcq.concept,
            explanation: mcq.explanation,
          }),
        });
        const data = await res.json();
        if (data.feedback) setQuizFeedback(data.feedback);
        if (data.session) onSessionUpdated(data.session);

        if (agentIdRef.current) {
          const chosenText = mcq.options[optIdx] || `Option ${optIdx + 1}`;
          const statusWord = data.isCorrect ? 'CORRECT' : 'INCORRECT';
          fetch('/api/agora-mllm/workspace-update', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              agent_id: agentIdRef.current,
              text: `[USER LOCKED IN SCREEN QUIZ OPTION ${optIdx + 1}]: "${chosenText}" — Result: ${statusWord}. ${data.feedback || ''} React in 1 brief natural sentence.`,
            }),
          }).catch(() => {});
        }
      } catch {
        // ignore
      }
    };

    const handleSaveToBrain = async () => {
      if (!insight || savingNote || savedNote) return;
      setSavingNote(true);
      try {
        const title =
          insight.relatedConcepts[0] ||
          insight.whatIsOnScreen.split(/\s+/).slice(0, 5).join(' ') ||
          'Screen Capture';
        const res = await fetch('/api/library/save-screen', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title,
            whatIsOnScreen: insight.whatIsOnScreen,
            heardSummary: insight.heardSummary,
            explanation: insight.explanation,
            concepts: insight.relatedConcepts,
          }),
        });
        if (res.ok) setSavedNote(true);
      } finally {
        setSavingNote(false);
      }
    };

    if (!sharing) {
      return (
        <div className="flex-1 obsidian-card rounded-2xl p-8 flex flex-col items-center justify-center text-center gap-5">
          <div className="w-14 h-14 rounded-2xl bg-amber-warm/15 border border-amber-warm/35 flex items-center justify-center text-amber-warm">
            <Monitor className="w-7 h-7" />
          </div>
          <div className="space-y-1.5 max-w-md">
            <h2 className="font-serif text-3xl text-ivory">Study with your screen</h2>
            <p className="text-xs text-ivory-muted leading-relaxed">
              Share a video, PDF, or slides. Check <strong className="text-ivory">&ldquo;Share tab audio&rdquo;</strong> so Milo hears the last 20 seconds too.
            </p>
          </div>
          <button
            type="button"
            onClick={handleStartSharing}
            className="px-5 py-2.5 rounded-xl bg-amber-warm hover:bg-amber-deep text-obsidian font-semibold text-xs flex items-center gap-2 transition"
          >
            <Monitor className="w-4 h-4" />
            Share Screen / Tab
          </button>
          {errorMsg && <p className="text-xs font-mono text-status-rose">{errorMsg}</p>}
        </div>
      );
    }

    return (
      <div className="flex-1 flex flex-col gap-3 min-h-0 overflow-y-auto">
        {/* Live Video Preview + Action Bar */}
        <div className="obsidian-card rounded-2xl overflow-hidden shrink-0">
          <div className="relative bg-[#0E0E11] aspect-video max-h-[300px] w-full flex items-center justify-center">
            <video
              ref={videoPreviewRef}
              muted
              autoPlay
              playsInline
              className="w-full h-full object-contain"
            />
            <div className="absolute top-3 left-3 flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-obsidian-card/90 border border-hairline font-mono text-[10px] text-status-emerald backdrop-blur-sm">
                <span className="w-2 h-2 rounded-full bg-status-emerald animate-pulse" />
                {hasAudio ? '20s vision + audio' : '20s vision'}
              </span>
            </div>
            <button
              type="button"
              onClick={handleStopSharing}
              className="absolute top-3 right-3 px-2.5 py-1 rounded-lg bg-obsidian-card/90 hover:bg-status-rose/20 border border-hairline text-[11px] font-mono text-ivory-muted hover:text-status-rose flex items-center gap-1.5 backdrop-blur-sm transition"
            >
              <MonitorOff className="w-3.5 h-3.5" />
              Stop
            </button>
          </div>

          {/* Action Strip */}
          <div className="px-4 py-2.5 bg-obsidian-card border-t border-hairline flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                disabled={Boolean(analyzing) || paused}
                onClick={() => runAnalysis('explain-20s')}
                className="px-3.5 py-1.5 rounded-xl bg-obsidian-elevated hover:bg-amber-warm/15 border border-amber-warm/40 text-amber-warm font-medium text-xs flex items-center gap-1.5 transition disabled:opacity-50"
              >
                {analyzing === 'explain-20s' ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Rewinding 20s...
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    Explain Last 20s
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={Boolean(analyzing) || paused}
                onClick={() => runAnalysis('quiz')}
                className="px-3.5 py-1.5 rounded-xl bg-amber-warm hover:bg-amber-deep text-obsidian font-semibold text-xs flex items-center gap-1.5 transition disabled:opacity-50"
              >
                {analyzing === 'quiz' ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Building Quiz...
                  </>
                ) : (
                  <>
                    <Zap className="w-3.5 h-3.5" />
                    Quiz Me On This
                  </>
                )}
              </button>
            </div>

            {insight && (
              <button
                type="button"
                disabled={savingNote || savedNote}
                onClick={handleSaveToBrain}
                className={`px-3 py-1.5 rounded-xl border text-xs font-medium flex items-center gap-1.5 transition ${
                  savedNote
                    ? 'bg-status-emerald/15 border-status-emerald/40 text-status-emerald'
                    : 'bg-obsidian-elevated hover:bg-obsidian-hover border-hairline text-ivory'
                }`}
              >
                {savedNote ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    Saved to Brain
                  </>
                ) : savingNote ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Saving...
                  </>
                ) : (
                  <>
                    <BookmarkPlus className="w-3.5 h-3.5 text-amber-warm" />
                    Save to Brain
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {errorMsg && <p className="text-xs font-mono text-status-rose px-1">{errorMsg}</p>}

        {/* Live Explanation or Screen Quiz Card */}
        {insight && (
          <div className="obsidian-card rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {insight.relatedConcepts.map((c, idx) => (
                  <span
                    key={idx}
                    className="px-2 py-0.5 rounded-md bg-amber-warm/10 border border-amber-warm/30 font-mono text-[10px] text-amber-warm"
                  >
                    {c}
                  </span>
                ))}
                {insight.bridgedNoteTitle && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/5 border border-hairline font-mono text-[10px] text-ivory-muted">
                    <Link2 className="w-3 h-3 text-amber-warm" />
                    Links to: {insight.bridgedNoteTitle}
                  </span>
                )}
              </div>
              <span className="font-mono text-[10px] text-ivory-dim">
                {new Date(insight.timestamp).toLocaleTimeString()}
              </span>
            </div>

            {insight.heardSummary && (
              <div className="rounded-xl bg-obsidian border border-hairline px-3.5 py-2 flex items-start gap-2 text-xs text-ivory-muted">
                <Volume2 className="w-3.5 h-3.5 text-amber-warm mt-0.5 shrink-0" />
                <span>{insight.heardSummary}</span>
              </div>
            )}

            {insight.generatedMcq ? (
              <div className="space-y-3">
                <h3 className="font-serif text-xl text-ivory leading-snug">
                  {insight.generatedMcq.prompt}
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {insight.generatedMcq.options.map((opt, idx) => {
                    const answered = selectedOption !== null;
                    const isSelected = selectedOption === idx;
                    const isCorrect = insight.generatedMcq!.correctOptionIndex === idx;
                    let cls =
                      'bg-obsidian-elevated border-hairline hover:border-amber-warm/50 text-ivory';
                    if (answered) {
                      if (isCorrect) {
                        cls = 'bg-status-emerald/15 border-status-emerald/60 text-ivory';
                      } else if (isSelected) {
                        cls = 'bg-status-rose/15 border-status-rose/60 text-ivory';
                      } else {
                        cls = 'bg-obsidian border-hairline text-ivory-dim opacity-60';
                      }
                    }

                    return (
                      <button
                        key={idx}
                        type="button"
                        disabled={answered || paused}
                        onClick={() => handleSelectScreenQuizOption(idx)}
                        className={`p-3 rounded-xl border text-left flex items-center gap-2.5 text-xs transition ${cls}`}
                      >
                        <kbd className="w-6 h-6 rounded-md bg-obsidian border border-hairline font-mono text-[11px] flex items-center justify-center shrink-0 text-amber-warm">
                          {idx + 1}
                        </kbd>
                        <span className="leading-relaxed">{opt}</span>
                      </button>
                    );
                  })}
                </div>
                {quizFeedback && (
                  <p className="text-xs text-ivory/90 bg-obsidian border border-hairline rounded-xl px-3.5 py-2.5">
                    {quizFeedback}
                  </p>
                )}
              </div>
            ) : (
              <div className="space-y-1.5">
                <p className="text-xs font-mono text-ivory-dim">{insight.whatIsOnScreen}</p>
                <p className="text-sm text-ivory/90 leading-relaxed">{insight.explanation}</p>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }
);

export default ScreenBuddyWorkspace;
