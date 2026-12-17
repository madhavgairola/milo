'use client';

import React, { useEffect, useState, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  Brain,
  Plus,
  Search,
  FolderSync,
  Upload,
  Link2,
  Sparkles,
  Trash2,
  ArrowUpRight,
  RefreshCw,
  FileText,
  Clock,
  AlertCircle,
  Zap,
  Compass,
  GraduationCap,
  Monitor,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import type {
  GraphNode,
  KnowledgeGraph,
  NoteDocument,
  StudyMode,
  StudySession,
  SyncedFolder,
  WeakSpot,
} from '@/lib/db';
import HeaderMilo from '@/components/HeaderMilo';
import BrainDrawer from '@/components/BrainDrawer';
import NewSessionModal from '@/components/NewSessionModal';
import IntentionalLoader from '@/components/IntentionalLoader';
import ObsidianBrainGraph from '@/components/ObsidianBrainGraph';
import MiloPocketWidget, { type MiloPocketHandle } from '@/components/MiloPocketWidget';

export default function DashboardPage() {
  const router = useRouter();
  const [notes, setNotes] = useState<NoteDocument[]>([]);
  const [syncedFolders, setSyncedFolders] = useState<SyncedFolder[]>([]);
  const [weakSpots, setWeakSpots] = useState<WeakSpot[]>([]);
  const [knowledgeGraph, setKnowledgeGraph] = useState<KnowledgeGraph | undefined>(undefined);
  const [sessions, setSessions] = useState<StudySession[]>([]);
  const [stats, setStats] = useState<{
    totalNotes: number;
    completedSessions: number;
    avgMastery: number | null;
    activeWeakSpots: number;
  }>({ totalNotes: 0, completedSessions: 0, avgMastery: null, activeWeakSpots: 0 });

  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [showAllNotes, setShowAllNotes] = useState(false);
  const [brainOpen, setBrainOpen] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalFocusWeak, setModalFocusWeak] = useState(false);
  const [pocketActive, setPocketActive] = useState(false);
  const [pocketOpen, setPocketOpen] = useState(false);
  const [pocketNoteIds, setPocketNoteIds] = useState<string[]>([]);
  const pocketRef = useRef<MiloPocketHandle | null>(null);
  const [syncingFolder, setSyncingFolder] = useState(false);
  const [seedingDemo, setSeedingDemo] = useState(false);
  const [launchingSession, setLaunchingSession] = useState<{
    noteTitles: string[];
    modeLabel: string;
  } | null>(null);
  const [selectedNoteDetail, setSelectedNoteDetail] = useState<NoteDocument | null>(null);

  const fetchAll = useCallback(async () => {
    try {
      const [libRes, sessRes] = await Promise.all([
        fetch('/api/library/notes'),
        fetch('/api/sessions'),
      ]);
      const libData = await libRes.json();
      const sessData = await sessRes.json();

      if (Array.isArray(libData.notes)) setNotes(libData.notes);
      if (Array.isArray(libData.syncedFolders)) setSyncedFolders(libData.syncedFolders);
      if (Array.isArray(libData.weakSpots)) setWeakSpots(libData.weakSpots);
      if (libData.knowledgeGraph) setKnowledgeGraph(libData.knowledgeGraph);
      if (Array.isArray(sessData.sessions)) setSessions(sessData.sessions);
      if (sessData.stats) setStats(sessData.stats);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  const handleSeedDemo = async () => {
    setSeedingDemo(true);
    try {
      await fetch('/api/library/notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'seed-demo' }),
      });
      await fetchAll();
    } finally {
      setSeedingDemo(false);
    }
  };

  const handleDeleteNote = async (id: string) => {
    await fetch(`/api/library/notes?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    await fetchAll();
  };

  const handleQuickRefreshFolder = async () => {
    if (syncedFolders.length === 0) {
      setModalFocusWeak(false);
      setModalOpen(true);
      return;
    }
    setSyncingFolder(true);
    try {
      await fetch('/api/library/folder-sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folderId: syncedFolders[0].id }),
      });
      await fetchAll();
    } finally {
      setSyncingFolder(false);
    }
  };

  const handleStartMiloPocket = (targetNoteIds?: string[]) => {
    if (targetNoteIds) {
      setPocketNoteIds(targetNoteIds);
    }
    setPocketActive(true);
    setPocketOpen(true);
    void pocketRef.current?.openAndFloat();
  };

  const handleLaunchSession = async (config: {
    noteIds: string[];
    noteTitles: string[];
    mode: StudyMode;
    channel: 'voice-text' | 'text-only';
    focusWeakSpots?: boolean;
    focusConcept?: string;
  }) => {
    setModalOpen(false);
    if (config.mode === 'screen-buddy') {
      handleStartMiloPocket(config.noteIds);
      return;
    }

    const modeLabel =
      config.mode === 'quick-drill'
        ? 'Quick Drill'
        : config.mode === 'teach-milo'
        ? 'Teach Milo'
        : 'Deep Dive';
    setLaunchingSession({ noteTitles: config.noteTitles, modeLabel });

    try {
      const res = await fetch('/api/study/blueprint', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(config),
      });
      const data = await res.json();
      if (!res.ok || !data.sessionId) {
        throw new Error(data.error || 'Could not start session');
      }
      router.push(`/study/${data.sessionId}`);
    } catch (err) {
      console.error(err);
      setLaunchingSession(null);
    }
  };

  const handleVerifyGraphNode = (node: GraphNode, mode: StudyMode) => {
    const matchedNote = notes.find((n) => n.id === node.noteId);
    const allIds = notes.map((n) => n.id);
    const orderedIds = matchedNote
      ? [matchedNote.id, ...allIds.filter((id) => id !== matchedNote.id)]
      : allIds;
    const orderedTitles = matchedNote
      ? [matchedNote.title, ...notes.filter((n) => n.id !== matchedNote.id).map((n) => n.title)]
      : notes.map((n) => n.title);

    handleLaunchSession({
      noteIds: orderedIds.slice(0, 3),
      noteTitles: orderedTitles.slice(0, 3),
      mode,
      channel: 'voice-text',
      focusWeakSpots: node.status === 'broken',
      focusConcept: node.label,
    });
  };

  const handleDrillWeakSpots = () => {
    if (notes.length === 0) {
      setModalOpen(true);
      return;
    }
    handleLaunchSession({
      noteIds: notes.map((n) => n.id),
      noteTitles: notes.map((n) => n.title),
      mode: 'quick-drill',
      channel: 'voice-text',
      focusWeakSpots: true,
    });
  };

  const filteredNotes = notes.filter((n) => {
    const q = searchQuery.toLowerCase().trim();
    if (!q) return true;
    return (
      n.title.toLowerCase().includes(q) ||
      n.summary.toLowerCase().includes(q) ||
      n.concepts.some((c) => c.toLowerCase().includes(q))
    );
  });

  const activeWeakSpots = weakSpots.filter((w) => w.status === 'active');

  const sourceBadge = (sourceType: NoteDocument['sourceType']) => {
    if (sourceType === 'local-folder') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-status-emerald/10 border border-status-emerald/25 text-[10px] font-mono text-status-emerald">
          <FolderSync className="w-2.5 h-2.5" />
          Local Folder
        </span>
      );
    }
    if (sourceType === 'google-drive') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-warm/10 border border-amber-warm/25 text-[10px] font-mono text-amber-warm">
          <Link2 className="w-2.5 h-2.5" />
          Google Drive
        </span>
      );
    }
    if (sourceType === 'screen-capture') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-warm/10 border border-amber-warm/25 text-[10px] font-mono text-amber-warm">
          <Monitor className="w-2.5 h-2.5" />
          Screen
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/5 border border-hairline text-[10px] font-mono text-ivory-muted">
        <Upload className="w-2.5 h-2.5" />
        Uploaded
      </span>
    );
  };

  const modeBadge = (mode: StudyMode) => {
    if (mode === 'screen-buddy') {
      return (
        <span className="inline-flex items-center gap-1 text-[10px] font-mono text-amber-warm">
          <Monitor className="w-3 h-3" /> Screen Buddy
        </span>
      );
    }
    if (mode === 'quick-drill') {
      return (
        <span className="inline-flex items-center gap-1 text-[10px] font-mono text-amber-warm">
          <Zap className="w-3 h-3" /> Quick Drill
        </span>
      );
    }
    if (mode === 'teach-milo') {
      return (
        <span className="inline-flex items-center gap-1 text-[10px] font-mono text-status-emerald">
          <GraduationCap className="w-3 h-3" /> Teach Milo
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-mono text-ivory-muted">
        <Compass className="w-3 h-3 text-amber-warm" /> Deep Dive
      </span>
    );
  };

  if (launchingSession) {
    return (
      <IntentionalLoader
        noteTitles={launchingSession.noteTitles}
        modeLabel={launchingSession.modeLabel}
      />
    );
  }

  return (
    <div className="min-h-screen bg-obsidian text-ivory">
      {/* Minimal Studio Header */}
      <header id="milo-header-bar" className="sticky top-0 z-30 border-b border-hairline bg-obsidian/85 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-5 sm:px-8 h-[76px] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <HeaderMilo />
            <div>
              <div className="flex items-center gap-2">
                <span className="font-serif text-2xl tracking-tight text-ivory leading-none">
                  Milo
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => handleStartMiloPocket(notes.slice(0, 4).map((n) => n.id))}
              className={`px-3.5 py-2 rounded-xl obsidian-card hover:bg-obsidian-elevated text-xs font-medium text-ivory flex items-center gap-2 transition ${
                pocketActive ? 'border-amber-warm/60 text-amber-warm' : ''
              }`}
            >
              <Monitor className="w-3.5 h-3.5 text-amber-warm" />
              <span>Milo Pocket</span>
            </button>

            <button
              type="button"
              onClick={() => setBrainOpen(true)}
              className="px-3.5 py-2 rounded-xl obsidian-card hover:bg-obsidian-elevated text-xs font-medium text-ivory flex items-center gap-2 transition"
            >
              <Brain className="w-3.5 h-3.5 text-amber-warm" />
              <span>Brain</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setModalFocusWeak(false);
                setModalOpen(true);
              }}
              className="px-4 py-2 rounded-xl bg-amber-warm hover:bg-amber-deep text-obsidian font-semibold text-xs flex items-center gap-1.5 transition shadow-sm"
            >
              <Plus className="w-3.5 h-3.5" />
              New Session
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-5 sm:px-8 py-8 space-y-8">
        {/* Hero Greeting + 3-Card Study Pulse */}
        <section className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div>
              <h1 className="font-serif text-3xl sm:text-4xl text-ivory tracking-tight">
                Your living study desk
              </h1>
            </div>
            {notes.length === 0 && !loading && (
              <button
                type="button"
                onClick={handleSeedDemo}
                disabled={seedingDemo}
                className="px-3.5 py-2 rounded-xl bg-obsidian-card hover:bg-obsidian-elevated border border-amber-warm/40 text-xs font-medium text-amber-warm flex items-center gap-2 transition self-start"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {seedingDemo ? 'Loading Sample Notes...' : 'Load Sample AI Notes (Quick Demo)'}
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Card 1: Overall Mastery */}
            <div className="obsidian-card rounded-2xl p-5 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[11px] uppercase tracking-widest text-ivory-dim">
                  Mastery
                </span>
                <span className="font-mono text-xs text-ivory-muted">
                  {stats.completedSessions} session{stats.completedSessions === 1 ? '' : 's'}
                </span>
              </div>
              <div className="mt-4 flex items-baseline gap-2.5">
                <span className="font-serif text-4xl text-ivory">
                  {stats.avgMastery !== null ? `${stats.avgMastery}%` : '—'}
                </span>
              </div>
            </div>

            {/* Card 2: Priority Revision Queue */}
            <div className="obsidian-card rounded-2xl p-5 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[11px] uppercase tracking-widest text-ivory-dim">
                  Revision
                </span>
                {activeWeakSpots.length > 0 && (
                  <button
                    type="button"
                    onClick={handleDrillWeakSpots}
                    className="text-xs font-mono text-amber-warm hover:underline flex items-center gap-1"
                  >
                    Drill now <ArrowUpRight className="w-3 h-3" />
                  </button>
                )}
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {activeWeakSpots.length > 0 ? (
                  activeWeakSpots.slice(0, 3).map((w, idx) => (
                    <span
                      key={idx}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-status-rose/10 border border-status-rose/25 text-xs text-status-rose"
                    >
                      <AlertCircle className="w-3 h-3 shrink-0" />
                      <span className="truncate max-w-[160px]">{w.concept}</span>
                    </span>
                  ))
                ) : (
                  <span className="text-xs text-ivory-muted">All clear</span>
                )}
              </div>
            </div>

            {/* Card 3: Compact Living Brain Map (replaces Connected Library) */}
            {notes.length > 0 && knowledgeGraph && knowledgeGraph.nodes.length > 0 ? (
              <ObsidianBrainGraph
                compact
                graph={knowledgeGraph}
                onVerifyNode={handleVerifyGraphNode}
              />
            ) : (
              <div className="obsidian-card rounded-2xl p-5 flex flex-col justify-between min-h-[148px]">
                <span className="font-mono text-[11px] uppercase tracking-widest text-ivory-dim">
                  Living Brain Map
                </span>
                <p className="text-xs text-ivory-muted mt-3">
                  Add notes to visualize your concept graph and cross-topic bridges.
                </p>
              </div>
            )}
          </div>
        </section>

        {/* Main 2-Column Workspace: Notes Library (60%) + Past Results (40%) */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: My Notes Library */}
          <div className="lg:col-span-7 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-serif text-2xl text-ivory">My Notes Library</h2>
              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-ivory-dim absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter notes or concepts..."
                    className="pl-8 pr-3 py-1.5 rounded-xl bg-obsidian-card border border-hairline text-xs text-ivory placeholder:text-ivory-dim focus:outline-none focus:border-amber-warm/50 w-48 sm:w-56"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setModalOpen(true)}
                  className="px-3 py-1.5 rounded-xl obsidian-card hover:bg-obsidian-elevated text-xs font-medium text-ivory flex items-center gap-1.5 transition"
                >
                  <Plus className="w-3.5 h-3.5 text-amber-warm" />
                  Add Notes
                </button>
              </div>
            </div>

            {loading ? (
              <div className="obsidian-card rounded-2xl p-8 text-center font-mono text-xs text-ivory-dim animate-pulse">
                Loading your study library...
              </div>
            ) : filteredNotes.length === 0 ? (
              <div className="obsidian-card rounded-2xl p-8 text-center space-y-3">
                <div className="w-10 h-10 rounded-xl bg-white/5 border border-hairline mx-auto flex items-center justify-center text-ivory-muted">
                  <FileText className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-ivory">No notes match right now</h3>
                  <p className="text-xs text-ivory-muted mt-1 max-w-sm mx-auto">
                    Upload PDFs/Markdown, connect a local notes folder, import from Google Drive, or load the sample LLM notes to test Milo right away.
                  </p>
                </div>
                <div className="flex items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setModalOpen(true)}
                    className="px-3.5 py-2 rounded-xl bg-amber-warm text-obsidian font-semibold text-xs"
                  >
                    Add Study Material
                  </button>
                  {notes.length === 0 && (
                    <button
                      type="button"
                      onClick={handleSeedDemo}
                      disabled={seedingDemo}
                      className="px-3.5 py-2 rounded-xl obsidian-card text-xs text-ivory"
                    >
                      Load Sample Notes
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  {(showAllNotes ? filteredNotes : filteredNotes.slice(0, 4)).map((note) => (
                    <div
                      key={note.id}
                      onClick={() => setSelectedNoteDetail(note)}
                      className="obsidian-card hover:border-white/20 rounded-2xl p-4 flex flex-col justify-between gap-3 cursor-pointer transition group"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          {sourceBadge(note.sourceType)}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteNote(note.id);
                            }}
                            title="Remove from library"
                            className="p-1 rounded-lg opacity-0 group-hover:opacity-100 hover:bg-white/5 text-ivory-dim hover:text-status-rose transition"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <h3 className="text-sm font-semibold text-ivory mt-2.5 line-clamp-1">
                          {note.title}
                        </h3>

                        <div className="flex flex-wrap gap-1.5 mt-3">
                          {note.concepts.slice(0, 3).map((c, idx) => (
                            <span
                              key={idx}
                              className="px-2 py-0.5 rounded-md bg-obsidian border border-hairline font-mono text-[10px] text-ivory-muted truncate max-w-[140px]"
                            >
                              {c}
                            </span>
                          ))}
                        </div>
                      </div>

                      <div className="pt-2.5 border-t border-hairline flex items-center justify-between text-[11px] font-mono text-ivory-dim">
                        <span>{note.wordCount} words</span>
                        {typeof note.masteryScore === 'number' ? (
                          <span className="text-status-emerald">{note.masteryScore}% mastery</span>
                        ) : (
                          <span>Not quizzed yet</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {filteredNotes.length > 4 && (
                  <div className="flex justify-center pt-1">
                    <button
                      type="button"
                      onClick={() => setShowAllNotes((prev) => !prev)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-obsidian-card hover:bg-obsidian-elevated border border-hairline text-xs font-mono text-ivory-muted hover:text-ivory transition"
                    >
                      {showAllNotes ? (
                        <>
                          <ChevronUp className="w-3.5 h-3.5" />
                          Show less
                        </>
                      ) : (
                        <>
                          <ChevronDown className="w-3.5 h-3.5" />
                          Show more
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right: Past Results & History */}
          <div className="lg:col-span-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-serif text-2xl text-ivory">Past Results</h2>
              <span className="font-mono text-[11px] text-ivory-dim">
                {sessions.length} total
              </span>
            </div>

            {sessions.length === 0 ? (
              <div className="obsidian-card rounded-2xl p-6 text-center text-xs text-ivory-muted">
                No sessions yet.
              </div>
            ) : (
              <div className="space-y-2.5">
                {sessions.map((sess) => {
                  const score = sess.report?.overallScore;
                  const targetHref =
                    sess.status === 'completed'
                      ? `/report/${sess.id}`
                      : `/study/${sess.id}`;

                  return (
                    <Link
                      key={sess.id}
                      href={targetHref}
                      className="obsidian-card hover:border-amber-warm/40 rounded-2xl p-4 flex items-center justify-between gap-3 transition group block"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          {modeBadge(sess.mode)}
                          <span className="text-ivory-dim">·</span>
                          <span className="font-mono text-[10px] text-ivory-dim inline-flex items-center gap-1">
                            <Clock className="w-2.5 h-2.5" />
                            {new Date(sess.createdAt).toLocaleDateString()}
                          </span>
                        </div>
                        <div className="text-sm font-semibold text-ivory truncate mt-1">
                          {sess.title}
                        </div>
                        <div className="text-[11px] text-ivory-muted truncate mt-0.5">
                          {sess.status === 'completed'
                            ? sess.report?.verdict || 'Report ready'
                            : `In progress · ${sess.progressPercent}% complete`}
                        </div>
                      </div>

                      <div className="flex items-center gap-2.5 shrink-0">
                        {typeof score === 'number' ? (
                          <span
                            className={`font-mono text-sm font-semibold px-2.5 py-1 rounded-xl border ${
                              score >= 78
                                ? 'bg-status-emerald/10 border-status-emerald/30 text-status-emerald'
                                : score >= 55
                                ? 'bg-amber-warm/10 border-amber-warm/30 text-amber-warm'
                                : 'bg-status-rose/10 border-status-rose/30 text-status-rose'
                            }`}
                          >
                            {score}%
                          </span>
                        ) : (
                          <span className="font-mono text-[11px] px-2.5 py-1 rounded-xl bg-white/5 border border-hairline text-ivory-muted">
                            Resume
                          </span>
                        )}
                        <ArrowUpRight className="w-4 h-4 text-ivory-dim group-hover:text-amber-warm transition" />
                      </div>
                    </Link>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </main>

      {/* Note Preview Modal */}
      {selectedNoteDetail && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setSelectedNoteDetail(null)}
        >
          <div
            className="obsidian-card rounded-3xl max-w-2xl w-full max-h-[80vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-hairline flex items-center justify-between">
              <div>
                <h3 className="font-serif text-2xl text-ivory">{selectedNoteDetail.title}</h3>
                <p className="font-mono text-[11px] text-ivory-dim">{selectedNoteDetail.fileName}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedNoteDetail(null)}
                className="px-3 py-1.5 rounded-lg bg-white/5 text-xs text-ivory-muted hover:text-ivory"
              >
                Close
              </button>
            </div>
            <div className="p-6 overflow-y-auto space-y-4">
              <div className="flex flex-wrap gap-1.5">
                {selectedNoteDetail.concepts.map((c, i) => (
                  <span
                    key={i}
                    className="px-2.5 py-1 rounded-lg bg-amber-warm/10 border border-amber-warm/30 font-mono text-[11px] text-amber-warm"
                  >
                    {c}
                  </span>
                ))}
              </div>
              <pre className="whitespace-pre-wrap font-sans text-xs text-ivory/85 leading-relaxed bg-obsidian p-4 rounded-xl border border-hairline">
                {selectedNoteDetail.rawText}
              </pre>
            </div>
          </div>
        </div>
      )}

      <BrainDrawer open={brainOpen} onClose={() => setBrainOpen(false)} onUpdated={fetchAll} />

      <NewSessionModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        notes={notes}
        onNotesUpdated={(updated) => {
          setNotes(updated);
          fetchAll();
        }}
        onLaunchSession={handleLaunchSession}
        initialFocusWeakSpots={modalFocusWeak}
      />

      <MiloPocketWidget
        ref={pocketRef}
        active={pocketActive}
        open={pocketOpen}
        onOpenChange={setPocketOpen}
        onDeactivate={() => {
          setPocketOpen(false);
          setPocketActive(false);
        }}
        noteIds={pocketNoteIds.length ? pocketNoteIds : notes.slice(0, 4).map((n) => n.id)}
        onSavedNote={fetchAll}
      />
    </div>
  );
}
