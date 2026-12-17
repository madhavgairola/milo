'use client';

import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Loader2 } from 'lucide-react';
import PiixpalMascot from './PiixpalMascot';

interface IntentionalLoaderProps {
  noteTitles: string[];
  modeLabel: string;
}

export default function IntentionalLoader({ noteTitles, modeLabel }: IntentionalLoaderProps) {
  const [activeStep, setActiveStep] = useState(0);

  const steps = [
    `Reading ${noteTitles.slice(0, 2).join(', ') || 'your notes'}...`,
    'Loading memory from summary.md...',
    'Checking weak spots & bridges...',
    `Building your ${modeLabel} session...`,
  ];

  useEffect(() => {
    const timers = [
      setTimeout(() => setActiveStep(1), 800),
      setTimeout(() => setActiveStep(2), 1700),
      setTimeout(() => setActiveStep(3), 2700),
    ];
    return () => timers.forEach(clearTimeout);
  }, []);

  return (
    <div className="fixed inset-0 z-50 bg-obsidian flex flex-col items-center justify-center px-6">
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'radial-gradient(circle at 50% 42%, rgba(245, 158, 11, 0.12), transparent 55%)',
        }}
      />

      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        className="relative z-10 max-w-md w-full flex flex-col items-center text-center"
      >
        <div className="mb-4 w-28 h-24">
          <PiixpalMascot scale={2} contained className="w-full h-full" />
        </div>

        <span className="font-mono text-[11px] uppercase tracking-widest text-amber-warm mb-1.5">
          Preparing {modeLabel}
        </span>
        <h2 className="font-serif text-3xl text-ivory mb-5">
          Milo is tailoring your session
        </h2>

        <div className="h-7 flex items-center justify-center">
          <AnimatePresence mode="wait">
            <motion.div
              key={activeStep}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.2 }}
              className="inline-flex items-center gap-2 text-sm text-ivory-muted"
            >
              <Loader2 className="w-3.5 h-3.5 text-amber-warm animate-spin shrink-0" />
              <span>{steps[activeStep]}</span>
            </motion.div>
          </AnimatePresence>
        </div>
      </motion.div>
    </div>
  );
}
