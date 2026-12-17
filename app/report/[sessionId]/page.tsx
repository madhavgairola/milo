'use client';

import React, { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  ArrowLeft,
  Brain,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  Link2,
  ChevronDown,
  ChevronUp,
  Zap,
  Loader2,
  Sparkles,
} from 'lucide-react';
import {
  ResponsiveContainer,
  RadarChart,
  PolarGrid,
  PolarAngleAxis,
  PolarRadiusAxis,
  Radar,
  Tooltip,
} from 'recharts';
import type { SessionReport, StudySession } from '@/lib/db';
import PiixpalMascot from '@/components/PiixpalMascot';

export default function FinalResultPage() {
  const params = useParams<{ sessionId: string }>();
  const router = useRouter();
  const sessionId = params?.sessionId;

  const [session, setSession] = useState<StudySession | null>(null);
  const [report, setReport] = useState<SessionReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [drilling, setDrilling] = useState(false);
  const [expandedStage, setExpandedStage] = useState<string | null>(null);

  useEffect(() => {
    if (!sessionId) return;
    const load = async () => {
      try {
        const res = await fetch(`/api/sessions/${sessionId}`);
        const data = await res.json();
        if (data.session) {
          setSession(data.session);
          if (data.session.report) {
            setReport(data.session.report);
          } else {
            const evalRes = await fetch('/api/study/evaluate', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ sessionId }),
            });
            const evalData = await evalRes.json();
            if (evalData.report) setReport(evalData.report);
            if (evalData.session) setSession(evalData.session);
          }
        }
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [sessionId]);

  const handleDrillWeakSpots = async () => {
    if (!session) return;
    setDrilling(true);
    try {
      const res = await fetch('/api/study/blueprint', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          noteIds: session.noteIds,
          mode: 'quick-drill',
          channel: 'voice-text',
          focusWeakSpots: true,
        }),
      });
      const data = await res.json();
      if (data.sessionId) {
        router.push(`/study/${data.sessionId}`);
      }
    } finally {
      setDrilling(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-obsidian text-ivory flex flex-col items-center justify-center p-6 gap-3">
        <Loader2 className="w-7 h-7 text-amber-warm animate-spin" />
        <span className="font-mono text-xs text-ivory-muted">Loading your study report...</span>
      </div>
    );
  }

  if (!session || !report) {
    return (
      <div className="min-h-screen bg-obsidian text-ivory flex flex-col items-center justify-center p-6 gap-4 text-center">
        <h1 className="font-serif text-3xl">Report not found</h1>
        <Link
          href="/"
          className="px-4 py-2 rounded-xl bg-amber-warm text-obsidian font-semibold text-xs"
        >
          Back to Dashboard
        </Link>
      </div>
    );
  }

  const scoreColor =
    report.overallScore >= 78
      ? 'text-status-emerald'
      : report.overallScore >= 55
      ? 'text-amber-warm'
      : 'text-status-rose';

  const radarData =
    report.conceptRadar.length >= 3
      ? report.conceptRadar
      : [
          ...report.conceptRadar,
          { concept: 'Recall', score: report.overallScore },
          { concept: 'Clarity', score: Math.min(100, report.overallScore + 5) },
        ].slice(0, 3);

  return (
    <div className="min-h-screen bg-obsidian text-ivory pb-16">
      {/* Top Bar */}
      <header className="border-b border-hairline bg-obsidian/85 backdrop-blur-md sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-5 sm:px-8 h-16 flex items-center justify-between">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-xs font-medium text-ivory-muted hover:text-ivory transition"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Dashboard
          </Link>
          <span className="font-mono text-[11px] text-ivory-dim">
            Session Report · {new Date(report.generatedAt).toLocaleString()}
          </span>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-5 sm:px-8 pt-8 space-y-6">
        {/* 1. Hero Verdict Banner */}
        <section className="obsidian-card rounded-3xl p-6 sm:p-8 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div className="flex flex-col sm:flex-row items-start sm:items-center gap-6">
            {/* Circular Mastery Score */}
            <div className="w-28 h-28 rounded-3xl bg-obsidian border border-hairline flex flex-col items-center justify-center shrink-0 relative">
              <span className={`font-serif text-4xl ${scoreColor}`}>{report.overallScore}%</span>
              <span className="font-mono text-[10px] uppercase tracking-widest text-ivory-dim mt-0.5">
                Mastery
              </span>
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[11px] uppercase tracking-widest px-2.5 py-0.5 rounded-full bg-amber-warm/15 border border-amber-warm/30 text-amber-warm">
                  {report.verdict}
                </span>
                <span className="font-mono text-[11px] text-ivory-dim">
                  {session.mode} · {session.noteTitles.join(', ')}
                </span>
              </div>
              <h1 className="font-serif text-3xl text-ivory">{session.title}</h1>
              <p className="text-sm text-ivory/85 max-w-2xl leading-relaxed">
                {report.miloDebrief}
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row md:flex-col items-stretch sm:items-center gap-2.5 shrink-0 w-full md:w-auto">
            <div className="hidden md:flex justify-end mb-1">
              <div className="rounded-2xl bg-obsidian border border-hairline overflow-hidden">
                <PiixpalMascot scale={2} contained className="w-32 h-28" />
              </div>
            </div>
            <button
              type="button"
              onClick={handleDrillWeakSpots}
              disabled={drilling}
              className="px-4 py-2.5 rounded-xl bg-amber-warm hover:bg-amber-deep text-obsidian font-semibold text-xs flex items-center justify-center gap-1.5 transition"
            >
              {drilling ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
              Drill Weak Spots
            </button>
            <Link
              href="/"
              className="px-4 py-2.5 rounded-xl bg-obsidian-elevated hover:bg-obsidian-hover border border-hairline text-xs font-medium text-ivory text-center transition"
            >
              Dashboard
            </Link>
          </div>
        </section>

        {/* 2. Two-Column Analytics: Radar + Cross-Topic Bridges | Traffic-Light Breakdown */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left: Radar & Cross-Topic Connections */}
          <div className="lg:col-span-6 space-y-6">
            <div className="obsidian-card rounded-2xl p-5">
              <div className="flex items-center justify-between mb-3">
                <h2 className="font-serif text-xl text-ivory">Concept Mastery Radar</h2>
              </div>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <RadarChart cx="50%" cy="50%" outerRadius="74%" data={radarData}>
                    <PolarGrid stroke="rgba(255,255,255,0.1)" />
                    <PolarAngleAxis
                      dataKey="concept"
                      tick={{ fill: '#A6A29A', fontSize: 11 }}
                    />
                    <PolarRadiusAxis
                      angle={30}
                      domain={[0, 100]}
                      tick={{ fill: '#6E6B64', fontSize: 10 }}
                    />
                    <Radar
                      name="Mastery"
                      dataKey="score"
                      stroke="#F59E0B"
                      fill="#F59E0B"
                      fillOpacity={0.28}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#131316',
                        borderColor: 'rgba(255,255,255,0.1)',
                        borderRadius: '12px',
                        fontSize: '12px',
                      }}
                    />
                  </RadarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="obsidian-card rounded-2xl p-5 space-y-3">
              <div className="flex items-center gap-2">
                <Link2 className="w-4 h-4 text-amber-warm" />
                <h2 className="font-serif text-xl text-ivory">Cross-Topic Connections</h2>
              </div>
              {report.crossTopicConnections.length === 0 ? (
                <p className="text-xs text-ivory-muted">
                  Add more related notes to your library so Milo can map even richer bridges across topics.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {report.crossTopicConnections.map((c, idx) => (
                    <div
                      key={idx}
                      className="rounded-xl bg-obsidian border border-hairline p-3.5 flex items-start justify-between gap-3"
                    >
                      <div>
                        <div className="text-xs font-semibold text-ivory">
                          {c.fromTopic} ↔ {c.toTopic}
                        </div>
                        <p className="text-xs text-ivory-muted mt-1">{c.note}</p>
                      </div>
                      <span
                        className={`font-mono text-[10px] px-2 py-0.5 rounded-full border shrink-0 ${
                          c.status === 'bridged'
                            ? 'bg-status-emerald/15 border-status-emerald/30 text-status-emerald'
                            : 'bg-status-ochre/15 border-status-ochre/30 text-status-ochre'
                        }`}
                      >
                        {c.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right: Traffic-Light Concept Buckets */}
          <div className="lg:col-span-6 obsidian-card rounded-2xl p-5 space-y-5">
            <h2 className="font-serif text-xl text-ivory">Concept Breakdown</h2>

            {/* Mastered */}
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-widest text-status-emerald">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Mastered ({report.mastered.length})
              </div>
              <div className="flex flex-wrap gap-2">
                {report.mastered.length > 0 ? (
                  report.mastered.map((m, i) => (
                    <span
                      key={i}
                      className="px-3 py-1 rounded-xl bg-status-emerald/10 border border-status-emerald/25 text-xs text-status-emerald"
                    >
                      {m}
                    </span>
                  ))
                ) : (
                  <span className="text-xs text-ivory-dim">Keep drilling to lock concepts into green.</span>
                )}
              </div>
            </div>

            {/* Shaky */}
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-widest text-status-ochre">
                <AlertTriangle className="w-3.5 h-3.5" />
                Shaky / Used Hints ({report.shaky.length})
              </div>
              <div className="flex flex-wrap gap-2">
                {report.shaky.length > 0 ? (
                  report.shaky.map((s, i) => (
                    <span
                      key={i}
                      className="px-3 py-1 rounded-xl bg-status-ochre/10 border border-status-ochre/25 text-xs text-status-ochre"
                    >
                      {s}
                    </span>
                  ))
                ) : (
                  <span className="text-xs text-ivory-dim">None in this bucket.</span>
                )}
              </div>
            </div>

            {/* Needs Revision + Cheat Sheet Takeaways */}
            <div className="space-y-2.5">
              <div className="flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-widest text-status-rose">
                <AlertCircle className="w-3.5 h-3.5" />
                Needs Revision ({report.needsRevision.length})
              </div>
              {report.needsRevision.length > 0 ? (
                <div className="space-y-2.5">
                  {report.needsRevision.map((r, i) => (
                    <div
                      key={i}
                      className="rounded-xl bg-status-rose/5 border border-status-rose/25 p-3.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-ivory">{r.concept}</span>
                        {r.sourceNote && (
                          <span className="font-mono text-[10px] text-ivory-dim">{r.sourceNote}</span>
                        )}
                      </div>
                      <p className="text-xs text-ivory/85 mt-1 leading-relaxed">{r.takeaway}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-ivory-dim">All clear</p>
              )}
            </div>
          </div>
        </section>

        {/* 3. Milo's Brain Update (summary.md Diff Card) */}
        <section className="obsidian-card rounded-2xl p-5 sm:p-6 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <span className="p-2 rounded-xl bg-amber-warm/15 border border-amber-warm/30 text-amber-warm">
                <Brain className="w-4 h-4" />
              </span>
              <div>
                <h2 className="font-serif text-xl text-ivory">Memory Update (summary.md)</h2>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <Link
                href="/"
                className="inline-flex items-center gap-1 font-mono text-[11px] text-amber-warm hover:underline"
              >
                View Updated Brain Map →
              </Link>
              <span className="inline-flex items-center gap-1 font-mono text-[11px] text-status-emerald">
                <Sparkles className="w-3.5 h-3.5" />
                Brain synced
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
            <span className="px-2.5 py-1 rounded-lg bg-status-emerald/10 border border-status-emerald/25 text-status-emerald">
              ● {report.mastered.length} node{report.mastered.length === 1 ? '' : 's'} verified
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-status-rose/10 border border-status-rose/25 text-status-rose">
              ● {report.needsRevision.length} broken link{report.needsRevision.length === 1 ? '' : 's'} flagged
            </span>
          </div>

          <div className="rounded-xl bg-obsidian border border-hairline p-4 font-mono text-xs space-y-1.5 overflow-x-auto">
            {report.summaryDiff.updated.map((line, i) => (
              <div key={`upd_${i}`} className="text-amber-warm">
                ~ {line}
              </div>
            ))}
            {report.summaryDiff.added.map((line, i) => (
              <div key={`add_${i}`} className="text-status-emerald">
                + {line}
              </div>
            ))}
          </div>
        </section>

        {/* 4. Expandable Stage-by-Stage Replay */}
        <section className="obsidian-card rounded-2xl p-5 sm:p-6 space-y-3">
          <h2 className="font-serif text-xl text-ivory">Session Replay</h2>
          <div className="space-y-2">
            {session.stages.map((st) => {
              const isOpen = expandedStage === st.id;
              const stResult = session.stageResults[st.id];
              const turns = session.turns.filter((t) => t.stageId === st.id);

              return (
                <div
                  key={st.id}
                  className="rounded-xl bg-obsidian border border-hairline overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => setExpandedStage(isOpen ? null : st.id)}
                    className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-white/[0.02] transition"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="font-mono text-xs text-amber-warm">
                        0{st.index + 1}
                      </span>
                      <span className="text-sm font-medium text-ivory truncate">{st.title}</span>
                      <span className="font-mono text-[11px] text-ivory-dim hidden sm:inline">
                        {st.concept}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      {typeof stResult?.score === 'number' && (
                        <span className="font-mono text-xs text-ivory-muted">
                          {stResult.score}%
                        </span>
                      )}
                      {isOpen ? (
                        <ChevronUp className="w-4 h-4 text-ivory-dim" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-ivory-dim" />
                      )}
                    </div>
                  </button>

                  {isOpen && (
                    <div className="px-4 pb-4 pt-2 border-t border-hairline space-y-3">
                      {stResult?.boardSnapshot && (
                        <div>
                          <div className="font-mono text-[10px] uppercase text-ivory-dim mb-1.5">
                            Saved Whiteboard Sketch
                          </div>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={stResult.boardSnapshot}
                            alt="Whiteboard snapshot"
                            className="max-h-56 rounded-xl border border-hairline"
                          />
                        </div>
                      )}
                      <div className="space-y-2">
                        {turns.map((t) => (
                          <div key={t.id} className="text-xs leading-relaxed">
                            <span className="font-mono uppercase text-[10px] text-amber-warm mr-2">
                              {t.speaker}:
                            </span>
                            <span className="text-ivory/85">{t.text}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      </main>
    </div>
  );
}
