'use client';

import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Brain, RefreshCw, Save, Edit3, Eye, Check, AlertTriangle } from 'lucide-react';
import type { WeakSpot } from '@/lib/db';

interface BrainDrawerProps {
  open: boolean;
  onClose: () => void;
  onUpdated?: () => void;
}

export default function BrainDrawer({ open, onClose, onUpdated }: BrainDrawerProps) {
  const [summaryMd, setSummaryMd] = useState('');
  const [weakSpots, setWeakSpots] = useState<WeakSpot[]>([]);
  const [editing, setEditing] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedToast, setSavedToast] = useState(false);

  const loadBrain = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/brain');
      const data = await res.json();
      if (data.summaryMd !== undefined) setSummaryMd(data.summaryMd);
      if (Array.isArray(data.weakSpots)) setWeakSpots(data.weakSpots);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      loadBrain();
      setEditing(false);
    }
  }, [open]);

  const handleSave = async () => {
    setSaving(true);
    try {
      await fetch('/api/brain', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ summaryMd }),
      });
      setEditing(false);
      setSavedToast(true);
      setTimeout(() => setSavedToast(false), 1800);
      onUpdated?.();
    } finally {
      setSaving(false);
    }
  };

  const handleResynthesize = async () => {
    setSaving(true);
    try {
      const res = await fetch('/api/brain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'resynthesize' }),
      });
      const data = await res.json();
      if (data.summaryMd) setSummaryMd(data.summaryMd);
      if (Array.isArray(data.weakSpots)) setWeakSpots(data.weakSpots);
      onUpdated?.();
    } finally {
      setSaving(false);
    }
  };

  const renderMarkdownLines = (md: string) => {
    return md.split('\n').map((line, i) => {
      const trimmed = line.trim();
      if (!trimmed) return <div key={i} className="h-2.5" />;
      if (trimmed.startsWith('# ')) {
        return (
          <h2 key={i} className="font-serif text-2xl text-ivory mt-1 mb-3">
            {trimmed.slice(2)}
          </h2>
        );
      }
      if (trimmed.startsWith('## ')) {
        return (
          <h3
            key={i}
            className="font-mono text-xs uppercase tracking-widest text-amber-warm mt-5 mb-2 pb-1 border-b border-hairline"
          >
            {trimmed.slice(3)}
          </h3>
        );
      }
      if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
        const clean = trimmed.slice(2);
        return (
          <div key={i} className="flex gap-2 text-sm text-ivory/85 leading-relaxed ml-1 my-1">
            <span className="text-amber-warm mt-0.5">•</span>
            <span
              dangerouslySetInnerHTML={{
                __html: clean
                  .replace(/\*\*(.*?)\*\*/g, '<strong class="text-ivory font-semibold">$1</strong>')
                  .replace(/\*(.*?)\*/g, '<em class="text-ivory-muted">$1</em>')
                  .replace(/`(.*?)`/g, '<code class="font-mono text-xs px-1.5 py-0.5 rounded bg-white/5 text-amber-warm">$1</code>'),
              }}
            />
          </div>
        );
      }
      return (
        <p key={i} className="text-sm text-ivory/80 leading-relaxed">
          {trimmed}
        </p>
      );
    });
  };

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/70 backdrop-blur-sm z-40"
          />
          <motion.aside
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', damping: 28, stiffness: 280 }}
            className="fixed right-0 top-0 bottom-0 w-full max-w-xl bg-obsidian-card border-l border-hairline z-50 flex flex-col shadow-2xl"
          >
            {/* Header */}
            <div className="px-6 py-4 border-b border-hairline flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-amber-warm/15 border border-amber-warm/30 flex items-center justify-center text-amber-warm">
                  <Brain className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="font-serif text-xl text-ivory leading-tight">Milo&apos;s Brain</h2>
                  <p className="font-mono text-[11px] text-ivory-dim">summary.md</p>
                </div>
              </div>

              <button
                type="button"
                onClick={onClose}
                className="p-2 rounded-xl hover:bg-white/5 text-ivory-muted hover:text-ivory transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Action Bar */}
            <div className="px-6 py-3 bg-obsidian border-b border-hairline flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditing(!editing)}
                  className="px-3 py-1.5 rounded-lg bg-obsidian-elevated hover:bg-obsidian-hover border border-hairline text-xs font-medium text-ivory flex items-center gap-1.5 transition"
                >
                  {editing ? (
                    <>
                      <Eye className="w-3.5 h-3.5 text-amber-warm" />
                      Preview
                    </>
                  ) : (
                    <>
                      <Edit3 className="w-3.5 h-3.5 text-amber-warm" />
                      Edit
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleResynthesize}
                  disabled={saving}
                  className="px-3 py-1.5 rounded-lg bg-obsidian-elevated hover:bg-obsidian-hover border border-hairline text-xs font-medium text-ivory flex items-center gap-1.5 transition disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 text-ivory-muted ${saving ? 'animate-spin' : ''}`} />
                  Sync
                </button>
              </div>

              {editing ? (
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={saving}
                  className="px-3.5 py-1.5 rounded-lg bg-amber-warm hover:bg-amber-deep text-obsidian font-semibold text-xs flex items-center gap-1.5 transition"
                >
                  <Save className="w-3.5 h-3.5" />
                  Save Brain
                </button>
              ) : savedToast ? (
                <span className="inline-flex items-center gap-1 text-xs font-mono text-status-emerald">
                  <Check className="w-3.5 h-3.5" />
                  Saved
                </span>
              ) : null}
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-6">
              {loading ? (
                <div className="text-sm font-mono text-ivory-dim animate-pulse">Reading summary.md...</div>
              ) : editing ? (
                <textarea
                  value={summaryMd}
                  onChange={(e) => setSummaryMd(e.target.value)}
                  className="w-full h-full min-h-[460px] rounded-xl bg-obsidian border border-hairline p-4 font-mono text-xs text-ivory leading-relaxed focus:outline-none focus:border-amber-warm/60 resize-none"
                />
              ) : (
                <div className="space-y-1">
                  {renderMarkdownLines(summaryMd)}

                  {weakSpots.filter((w) => w.status === 'active').length > 0 && (
                    <div className="mt-6 pt-4 border-t border-hairline">
                      <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-widest text-status-rose mb-2.5">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        Tracked Weak Spots ({weakSpots.filter((w) => w.status === 'active').length})
                      </div>
                      <div className="space-y-2">
                        {weakSpots
                          .filter((w) => w.status === 'active')
                          .map((w, idx) => (
                            <div
                              key={idx}
                              className="rounded-xl bg-status-rose/5 border border-status-rose/20 p-3"
                            >
                              <div className="text-xs font-semibold text-ivory">{w.concept}</div>
                              <div className="text-xs text-ivory-muted mt-0.5">{w.reason}</div>
                            </div>
                          ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}
