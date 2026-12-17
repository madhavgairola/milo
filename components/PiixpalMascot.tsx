'use client';

import React, { useEffect, useId, useState } from 'react';

export const MILO_PIIXPAL_MAKE =
  'AlWOPU4DMRCFk5aKigM8KqRB8theZ3caeo7AaguvN84iFoI2UQJCSDkGVUqOQMFFaHIYZCdConvzvR_N9OYNTxCs1n4EIUBqXMbYaRNBSUXTlknNlS-VSiq4aI3OLMYYMptF7zgcGzPvc8OGUMXsutaGeNorvelOy_HIuGWtHRpCC6mtIWtIsyGtuSHMXyE1EytDzJbYUpHw4xJSa2JdEqd81RBCD2HCsIDUhgrVEPwI0YTtAqII_To7qVQYskzXaWo5ZPP-AfL3DGEI_87nlxzqIAij3w4grCCVe59Mzy8mZzv3Mf5sPvdfh9337eFuf7Xpx18';

function registerMiloStageBehavior(): boolean {
  if (typeof window === 'undefined') return false;
  const piix = (window as any).Piixpal;
  if (!piix || typeof piix.behavior !== 'function') return false;
  if ((window as any).__miloStageBehaviorRegistered) return true;

  piix.behavior('milo-stage', (actor: any) => {
    let hopVy = 0;
    let hopOffset = 0;

    const getBoxRect = () => {
      const boxSel = actor.host?.getAttribute?.('box');
      if (!boxSel) return null;
      const el = document.querySelector(boxSel);
      return el ? el.getBoundingClientRect() : null;
    };

    const pickIdleClip = () => {
      if (actor.has('idle')) return 'idle';
      const keys = Object.keys(actor.frames || {});
      return keys[0] || 'idle';
    };

    const initial = getBoxRect();
    if (initial) {
      actor.x = initial.left + window.scrollX + initial.width / 2;
      actor.y = initial.bottom + window.scrollY - 8;
    }
    actor.face = 1;
    actor.play(pickIdleClip());

    return {
      awake: () => true,
      boxed: true,
      poke: () => {
        actor.say('star', 1300);
        hopVy = -170;
      },
      tick: (dt: number) => {
        const rect = getBoxRect();
        if (rect) {
          actor.x = rect.left + window.scrollX + rect.width / 2;
          actor.y = rect.bottom + window.scrollY - 8;
        }
        actor.face = 1;

        if (hopOffset < 0 || hopVy < 0) {
          hopVy += 680 * dt;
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

  (window as any).__miloStageBehaviorRegistered = true;
  return true;
}

interface PiixpalMascotProps {
  scale?: number;
  contained?: boolean;
  className?: string;
}

export default function PiixpalMascot({
  scale = 3,
  contained = true,
  className = '',
}: PiixpalMascotProps) {
  const [ready, setReady] = useState(false);
  const rawId = useId();
  const boxId = `piix_box_${rawId.replace(/[^a-zA-Z0-9]/g, '')}`;

  useEffect(() => {
    if (!contained) {
      setReady(true);
      return;
    }
    if (registerMiloStageBehavior()) {
      setReady(true);
      return;
    }
    const interval = setInterval(() => {
      if (registerMiloStageBehavior()) {
        setReady(true);
        clearInterval(interval);
      }
    }, 100);
    return () => clearInterval(interval);
  }, [contained]);

  if (!contained) {
    if (!ready) return null;
    return (
      <span className={`inline-block align-baseline select-none ${className}`}>
        <piix-pal make={MILO_PIIXPAL_MAKE} scale={String(scale)} />
      </span>
    );
  }

  return (
    <div id={boxId} className={`relative w-full h-full ${className}`}>
      {ready && (
        <piix-pal
          make={MILO_PIIXPAL_MAKE}
          scale={String(scale)}
          box={`#${boxId}`}
          do="milo-stage"
        />
      )}
    </div>
  );
}
