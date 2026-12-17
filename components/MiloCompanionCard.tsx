'use client';

import React from 'react';
import { motion } from 'framer-motion';
import { Volume2, Mic, Sparkles } from 'lucide-react';
import PiixpalMascot from './PiixpalMascot';
import type { MiloMood } from '@/lib/db';

interface MiloCompanionCardProps {
  mood: MiloMood;
  caption: string;
  isSpeaking?: boolean;
  isListening?: boolean;
  voiceActive?: boolean;
  isMuted?: boolean;
}

const MOOD_META: Record<
  MiloMood,
  { label: string; ringClass: string; badgeClass: string; glowColor: string }
> = {
  listening: {
    label: 'Listening',
    ringClass: 'border-white/15',
    badgeClass: 'text-ivory-muted bg-white/5 border-white/10',
    glowColor: 'rgba(244, 242, 236, 0.08)',
  },
  thinking: {
    label: 'Thinking...',
    ringClass: 'border-amber-warm/50',
    badgeClass: 'text-amber-warm bg-amber-warm/10 border-amber-warm/30',
    glowColor: 'rgba(245, 158, 11, 0.16)',
  },
  speaking: {
    label: 'Speaking',
    ringClass: 'border-amber-warm/60',
    badgeClass: 'text-amber-warm bg-amber-warm/15 border-amber-warm/40',
    glowColor: 'rgba(245, 158, 11, 0.22)',
  },
  impressed: {
    label: 'Impressed',
    ringClass: 'border-status-emerald/50',
    badgeClass: 'text-status-emerald bg-status-emerald/10 border-status-emerald/30',
    glowColor: 'rgba(52, 211, 153, 0.18)',
  },
  curious: {
    label: 'Curious',
    ringClass: 'border-status-ochre/50',
    badgeClass: 'text-status-ochre bg-status-ochre/10 border-status-ochre/30',
    glowColor: 'rgba(251, 191, 36, 0.16)',
  },
  skeptical: {
    label: 'Probing Deeper',
    ringClass: 'border-status-rose/50',
    badgeClass: 'text-status-rose bg-status-rose/10 border-status-rose/30',
    glowColor: 'rgba(251, 113, 133, 0.16)',
  },
};

export default function MiloCompanionCard({
  mood,
  caption,
  isSpeaking = false,
  isListening = false,
  voiceActive = false,
  isMuted = false,
}: MiloCompanionCardProps) {
  const effectiveMood: MiloMood = isSpeaking ? 'speaking' : mood;
  const meta = MOOD_META[effectiveMood] || MOOD_META.listening;

  return (
    <div className="obsidian-card rounded-2xl p-4 flex flex-col gap-3">
      {/* Top Status Strip */}
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-ivory">Milo</span>
        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-mono border ${meta.badgeClass}`}
        >
          {isSpeaking ? (
            <Volume2 className="w-3 h-3 animate-pulse" />
          ) : isListening && !isMuted ? (
            <Mic className="w-3 h-3" />
          ) : (
            <Sparkles className="w-3 h-3" />
          )}
          {meta.label}
        </span>
      </div>

      {/* Interactive Piixpal Stage */}
      <div
        className={`relative h-44 rounded-xl border ${meta.ringClass} bg-[#0E0E11] flex flex-col items-center justify-center overflow-hidden transition-colors duration-300`}
        style={{
          backgroundImage: `radial-gradient(circle at 50% 60%, ${meta.glowColor}, transparent 72%)`,
        }}
      >
        {/* Subtle pulsing voice aura when active */}
        {(isSpeaking || (voiceActive && !isMuted)) && (
          <motion.div
            animate={{ scale: [1, 1.18, 1], opacity: [0.35, 0.65, 0.35] }}
            transition={{ duration: 1.8, repeat: Infinity, ease: 'easeInOut' }}
            className="absolute w-28 h-28 rounded-full border border-amber-warm/30 pointer-events-none"
          />
        )}

        <div className="relative z-10 w-full h-full">
          <PiixpalMascot scale={3} contained className="w-full h-full" />
        </div>
      </div>

      {/* Live Subtitle Caption */}
      <div className="rounded-xl bg-obsidian-elevated/80 border border-hairline px-3.5 py-2.5">
        <p className="text-xs leading-relaxed text-ivory/90 line-clamp-4">
          {caption || 'Ready whenever you are.'}
        </p>
      </div>
    </div>
  );
}
