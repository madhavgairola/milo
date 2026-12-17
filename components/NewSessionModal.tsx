'use client';

import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  X,
  Upload,
  FolderSync,
  Link2,
  Zap,
  Compass,
  GraduationCap,
  Monitor,
  Check,
  ArrowRight,
  FileText,
  Loader2,
  Plus,
} from 'lucide-react';
import type { NoteDocument, StudyMode } from '@/lib/db';

interface NewSessionModalProps {
  open: boolean;
  onClose: () => void;
  notes: NoteDocument[];
  onNotesUpdated: (notes: NoteDocument[]) => void;
  onLaunchSession: (config: {
    noteIds: string[];
    noteTitles: string[];
    mode: StudyMode;
    channel: 'voice-text' | 'text-only';
    focusWeakSpots?: boolean;
  }) => void;
  initialFocusWeakSpots?: boolean;
}

export default function NewSessionModal({
  open,
  onClose,
  notes,
  onNotesUpdated,
  onLaunchSession,
  initialFocusWeakSpots = false,
}: NewSessionModalProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    notes.length > 0 ? [notes[notes.length - 1].id] : []
  );
  const [mode, setMode] = useState<StudyMode>('deep-dive');
  const [focusWeakSpots, setFocusWeakSpots] = useState(initialFocusWeakSpots);

  // Inline note ingestion tab
  const [ingestTab, setIngestTab] = useState<'none' | 'upload' | 'folder' | 'drive' | 'paste'>('none');
  const [folderPath, setFolderPath] = useState('');
  const [driveUrl, setDriveUrl] = useState('');
  const [pasteTitle, setPasteTitle] = useState('');
  const [pasteText, setPasteText] = useState('');
  const [ingesting, setIngesting] = useState(false);
  const [ingestMessage, setIngestMessage] = useState<string | null>(null);
  const [ingestError, setIngestError] = useState<string | null>(null);

  React.useEffect(() => {
    if (open) {
      setFocusWeakSpots(initialFocusWeakSpots);
      if (selectedIds.length === 0 && notes.length > 0) {
        setSelectedIds([notes[notes.length - 1].id]);
      }
    }
  }, [open, initialFocusWeakSpots, notes, selectedIds.length]);

  const toggleNote = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setIngesting(true);
    setIngestError(null);
    setIngestMessage(null);
    try {
      const formData = new FormData();
      Array.from(files).forEach((f) => formData.append('files', f));
      const res = await fetch('/api/library/upload', { method: 'POST', body: formData });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Upload failed');
      onNotesUpdated(data.notes);
      const newIds = [...(data.added || []), ...(data.updated || [])].map((n: NoteDocument) => n.id);
      setSelectedIds((prev) => Array.from(new Set([...prev, ...newIds])));
      setIngestMessage(`Added ${newIds.length} note(s) and updated summary.md`);
      setIngestTab('none');
    } catch (err: any) {
      setIngestError(err.message);
    } finally {
      setIngesting(false);
    }
  };

  const handlePasteSubmit = async () => {
    if (!pasteText.trim()) return;
    setIngesting(true);
    setIngestError(null);
    setIngestMessage(null);
    try {
      const res = await fetch('/api/library/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: pasteTitle || 'Pasted Study Notes', content: pasteText }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save note');
      onNotesUpdated(data.notes);
      const newIds = (data.added || []).map((n: NoteDocument) => n.id);
      setSelectedIds((prev) => Array.from(new Set([...prev, ...newIds])));
      setPasteTitle('');
      setPasteText('');
      setIngestMessage('Saved note and updated summary.md');
      setIngestTab('none');
    } catch (err: any) {
      setIngestError(err.message);
    } finally {
      setIngesting(false);
    }
  };

  const handleFolderSync = async () => {
    if (!folderPath.trim()) return;
    setIngesting(true);
    setIngestError(null);
    setIngestMessage(null);
    try {
      const res = await fetch('/api/library/folder-sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folderPath }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Folder sync failed');
      onNotesUpdated(data.notes);
      const newIds = [...(data.added || []), ...(data.updated || [])].map((n: NoteDocument) => n.id);
      if (newIds.length > 0) {
        setSelectedIds((prev) => Array.from(new Set([...prev, ...newIds])));
      }
      setIngestMessage(
        `Synced folder: ${data.addedCount} added, ${data.updatedCount} updated, ${data.skippedCount} unchanged`
      );
      setIngestTab('none');
    } catch (err: any) {
      setIngestError(err.message);
    } finally {
      setIngesting(false);
    }
  };

  const handleDriveImport = async () => {
    if (!driveUrl.trim()) return;
    setIngesting(true);
    setIngestError(null);
    setIngestMessage(null);
    try {
      const res = await fetch('/api/library/drive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: driveUrl }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Drive import failed');
      onNotesUpdated(data.notes);
      if (data.note?.id) {
        setSelectedIds((prev) => Array.from(new Set([...prev, data.note.id])));
      }
      setDriveUrl('');
      setIngestMessage(`Imported "${data.note?.title}" from Google Drive`);
      setIngestTab('none');
    } catch (err: any) {
      setIngestError(err.message);
    } finally {
      setIngesting(false);
    }
  };

  const handleStart = () => {
    const activeNotes = notes.filter((n) => selectedIds.includes(n.id));
    if (activeNotes.length === 0 && mode !== 'screen-buddy') return;
    onLaunchSession({
      noteIds: activeNotes.map((n) => n.id),
      noteTitles: activeNotes.map((n) => n.title),
      mode,
      channel: 'voice-text',
      focusWeakSpots,
    });
  };

  const MODES: Array<{
    id: StudyMode;
    name: string;
    subtitle: string;
    icon: React.ReactNode;
  }> = [
    {
      id: 'quick-drill',
      name: 'Quick Drill',
      subtitle: 'MCQs & Recall',
      icon: <Zap className="w-4 h-4 text-amber-warm" />,
    },
    {
      id: 'deep-dive',
      name: 'Deep Dive',
      subtitle: 'Probe & Board',
      icon: <Compass className="w-4 h-4 text-amber-warm" />,
    },
    {
      id: 'teach-milo',
      name: 'Teach Milo',
      subtitle: 'Feynman Board',
      icon: <GraduationCap className="w-4 h-4 text-amber-warm" />,
    },
    {
      id: 'screen-buddy',
      name: 'Milo Pocket',
      subtitle: 'Side pop-up',
      icon: <Monitor className="w-4 h-4 text-amber-warm" />,
    },
  ];

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/75 backdrop-blur-sm"
          />

          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 12 }}
            className="relative w-full max-w-2xl obsidian-card rounded-3xl overflow-hidden shadow-2xl max-h-[90vh] flex flex-col"
          >
            {/* Header */}
            <div className="px-6 py-4 border-b border-hairline flex items-center justify-between">
              <h2 className="font-serif text-2xl text-ivory">New Session</h2>
              <button
                type="button"
                onClick={onClose}
                className="p-2 rounded-xl hover:bg-white/5 text-ivory-muted hover:text-ivory transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div className="p-6 overflow-y-auto space-y-6">
              {/* Step 1: Select Study Material */}
              <div>
                <div className="flex items-center justify-between mb-2.5">
                  <span className="font-mono text-[11px] uppercase tracking-widest text-ivory-dim">
                    Notes · {selectedIds.length}
                  </span>
                  <div className="flex items-center gap-2">
                    {notes.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedIds(
                            selectedIds.length === notes.length ? [] : notes.map((n) => n.id)
                          )
                        }
                        className="text-xs text-amber-warm hover:underline font-mono"
                      >
                        {selectedIds.length === notes.length ? 'Clear all' : 'Select all'}
                      </button>
                    )}
                  </div>
                </div>

                {notes.length > 0 ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-40 overflow-y-auto pr-1">
                    {notes.map((n) => {
                      const active = selectedIds.includes(n.id);
                      return (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => toggleNote(n.id)}
                          className={`flex items-start gap-2.5 p-3 rounded-xl border text-left transition ${
                            active
                              ? 'bg-amber-warm/10 border-amber-warm/50 text-ivory'
                              : 'bg-obsidian-elevated border-hairline text-ivory-muted hover:border-white/20'
                          }`}
                        >
                          <span
                            className={`mt-0.5 w-4 h-4 rounded flex items-center justify-center border shrink-0 ${
                              active
                                ? 'bg-amber-warm border-amber-warm text-obsidian'
                                : 'border-white/25'
                            }`}
                          >
                            {active && <Check className="w-3 h-3" />}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-semibold truncate">{n.title}</div>
                            <div className="font-mono text-[10px] text-ivory-dim truncate mt-0.5">
                              {n.sourceType} · {n.concepts.slice(0, 2).join(', ')}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-hairline p-4 text-center text-xs text-ivory-muted">
                    No notes in your library yet — add a file, folder, or Drive link below.
                  </div>
                )}

                {/* Inline Ingestion Triggers */}
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIngestTab(ingestTab === 'upload' ? 'none' : 'upload')}
                    className={`px-2.5 py-1.5 rounded-lg border text-xs flex items-center gap-1.5 transition ${
                      ingestTab === 'upload'
                        ? 'bg-amber-warm/15 border-amber-warm/40 text-amber-warm'
                        : 'bg-obsidian-elevated border-hairline text-ivory-muted hover:text-ivory'
                    }`}
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Upload
                  </button>
                  <button
                    type="button"
                    onClick={() => setIngestTab(ingestTab === 'folder' ? 'none' : 'folder')}
                    className={`px-2.5 py-1.5 rounded-lg border text-xs flex items-center gap-1.5 transition ${
                      ingestTab === 'folder'
                        ? 'bg-amber-warm/15 border-amber-warm/40 text-amber-warm'
                        : 'bg-obsidian-elevated border-hairline text-ivory-muted hover:text-ivory'
                    }`}
                  >
                    <FolderSync className="w-3.5 h-3.5" />
                    Folder
                  </button>
                  <button
                    type="button"
                    onClick={() => setIngestTab(ingestTab === 'drive' ? 'none' : 'drive')}
                    className={`px-2.5 py-1.5 rounded-lg border text-xs flex items-center gap-1.5 transition ${
                      ingestTab === 'drive'
                        ? 'bg-amber-warm/15 border-amber-warm/40 text-amber-warm'
                        : 'bg-obsidian-elevated border-hairline text-ivory-muted hover:text-ivory'
                    }`}
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    Drive
                  </button>
                  <button
                    type="button"
                    onClick={() => setIngestTab(ingestTab === 'paste' ? 'none' : 'paste')}
                    className={`px-2.5 py-1.5 rounded-lg border text-xs flex items-center gap-1.5 transition ${
                      ingestTab === 'paste'
                        ? 'bg-amber-warm/15 border-amber-warm/40 text-amber-warm'
                        : 'bg-obsidian-elevated border-hairline text-ivory-muted hover:text-ivory'
                    }`}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Paste
                  </button>
                </div>

                {/* Inline Ingestion Form */}
                {ingestTab !== 'none' && (
                  <div className="mt-3 p-3.5 rounded-xl bg-obsidian border border-hairline space-y-2.5">
                    {ingestTab === 'upload' && (
                      <label className="flex items-center justify-between gap-3 cursor-pointer">
                        <div className="flex items-center gap-2 text-xs text-ivory-muted">
                          <FileText className="w-4 h-4 text-amber-warm" />
                          <span>Choose .pdf, .md, or .txt files to add to Milo&apos;s library</span>
                        </div>
                        <input
                          type="file"
                          multiple
                          accept=".pdf,.md,.markdown,.txt"
                          onChange={handleFileUpload}
                          className="hidden"
                        />
                        <span className="px-3 py-1.5 rounded-lg bg-amber-warm text-obsidian text-xs font-semibold">
                          {ingesting ? 'Uploading...' : 'Browse Files'}
                        </span>
                      </label>
                    )}

                    {ingestTab === 'folder' && (
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={folderPath}
                          onChange={(e) => setFolderPath(e.target.value)}
                          placeholder="e.g. C:\Users\acer\Desktop\notes"
                          className="flex-1 rounded-lg bg-obsidian-card border border-hairline px-3 py-1.5 text-xs font-mono text-ivory focus:outline-none focus:border-amber-warm/60"
                        />
                        <button
                          type="button"
                          onClick={handleFolderSync}
                          disabled={ingesting}
                          className="px-3 py-1.5 rounded-lg bg-amber-warm text-obsidian text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                        >
                          {ingesting && <Loader2 className="w-3 h-3 animate-spin" />}
                          Sync
                        </button>
                      </div>
                    )}

                    {ingestTab === 'drive' && (
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={driveUrl}
                          onChange={(e) => setDriveUrl(e.target.value)}
                          placeholder="https://drive.google.com/file/d/.../view"
                          className="flex-1 rounded-lg bg-obsidian-card border border-hairline px-3 py-1.5 text-xs font-mono text-ivory focus:outline-none focus:border-amber-warm/60"
                        />
                        <button
                          type="button"
                          onClick={handleDriveImport}
                          disabled={ingesting}
                          className="px-3 py-1.5 rounded-lg bg-amber-warm text-obsidian text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                        >
                          {ingesting && <Loader2 className="w-3 h-3 animate-spin" />}
                          Import
                        </button>
                      </div>
                    )}

                    {ingestTab === 'paste' && (
                      <div className="space-y-2">
                        <input
                          type="text"
                          value={pasteTitle}
                          onChange={(e) => setPasteTitle(e.target.value)}
                          placeholder="Note title (e.g., RAG & Vector Databases)"
                          className="w-full rounded-lg bg-obsidian-card border border-hairline px-3 py-1.5 text-xs text-ivory focus:outline-none focus:border-amber-warm/60"
                        />
                        <textarea
                          value={pasteText}
                          onChange={(e) => setPasteText(e.target.value)}
                          rows={3}
                          placeholder="Paste your markdown or study notes..."
                          className="w-full rounded-lg bg-obsidian-card border border-hairline px-3 py-2 text-xs text-ivory focus:outline-none focus:border-amber-warm/60"
                        />
                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={handlePasteSubmit}
                            disabled={ingesting}
                            className="px-3 py-1.5 rounded-lg bg-amber-warm text-obsidian text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                          >
                            {ingesting && <Loader2 className="w-3 h-3 animate-spin" />}
                            Save Note
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {ingestMessage && (
                  <p className="mt-2 text-xs font-mono text-status-emerald">{ingestMessage}</p>
                )}
                {ingestError && (
                  <p className="mt-2 text-xs font-mono text-status-rose">{ingestError}</p>
                )}
              </div>

              {/* Step 2: Choose Session Mode */}
              <div>
                <div className="flex items-center justify-between mb-2.5">
                  <span className="font-mono text-[11px] uppercase tracking-widest text-ivory-dim">
                    Mode
                  </span>
                  <label className="flex items-center gap-2 text-xs text-ivory-muted cursor-pointer">
                    <input
                      type="checkbox"
                      checked={focusWeakSpots}
                      onChange={(e) => setFocusWeakSpots(e.target.checked)}
                      className="rounded accent-amber-warm"
                    />
                    Weak spots
                  </label>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {MODES.map((m) => {
                    const selected = mode === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setMode(m.id)}
                        className={`p-3.5 rounded-2xl border text-left transition flex flex-col justify-between ${
                          selected
                            ? 'bg-amber-warm/10 border-amber-warm/60 shadow-inner'
                            : 'bg-obsidian-elevated border-hairline hover:border-white/20'
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between mb-2">
                            <span className="p-1.5 rounded-lg bg-obsidian border border-hairline">
                              {m.icon}
                            </span>
                            {selected && (
                              <span className="w-2 h-2 rounded-full bg-amber-warm" />
                            )}
                          </div>
                          <div className="text-sm font-semibold text-ivory">{m.name}</div>
                          <div className="font-mono text-[10px] text-amber-warm/90 mt-0.5">
                            {m.subtitle}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="px-6 py-4 border-t border-hairline bg-obsidian flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl text-xs font-medium text-ivory-muted hover:text-ivory transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleStart}
                disabled={selectedIds.length === 0 && mode !== 'screen-buddy'}
                className="px-5 py-2.5 rounded-xl bg-amber-warm hover:bg-amber-deep disabled:opacity-40 text-obsidian font-semibold text-xs flex items-center gap-2 transition"
              >
                Start
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
