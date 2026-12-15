'use client';

import React, { useEffect, useState } from 'react';
import { MILO_PIIXPAL_MAKE } from './PiixpalMascot';

function registerMiloHeaderBehavior(): boolean {
  if (typeof window === 'undefined') return false;
  const piix = (window as any).Piixpal;
  if (!piix || typeof piix.behavior !== 'function') return false;

  if ((window as any).__miloHeaderBehaviorRegistered) return true;

  piix.behavior('milo-header', (actor: any) => {
    // Pin to fixed header coordinates so scroll doesn't detach Milo
    actor.node.style.position = 'fixed';
    actor.node.style.zIndex = '40';
    actor.pinned = true;

    const getMetrics = () => {
      const homeEl = document.getElementById('milo-header-home');
      const headerEl = document.getElementById('milo-header-bar');
      const homeRect = homeEl?.getBoundingClientRect();
      const headerRect = headerEl?.getBoundingClientRect();

      const homeX = homeRect ? homeRect.left + homeRect.width / 2 : 76;
      const leftMostX = headerRect
        ? Math.max(headerRect.left + actor.w / 2 + 12, actor.w / 2 + 12)
        : actor.w / 2 + 12;
      const floorY = headerRect ? headerRect.bottom - 5 : 71;

      return { homeX, leftMostX, floorY };
    };

    const pickIdleClip = () => {
      if (actor.has('idle')) return 'idle';
      const keys = Object.keys(actor.frames || {});
      return keys[0] || 'idle';
    };

    const pickWalkClip = () => {
      if (actor.has('walk')) return 'walk';
      return pickIdleClip();
    };

    type State = 'IDLE_HOME' | 'WALK_LEFT' | 'PAUSE_LEFT' | 'WALK_HOME';
    let state: State = 'IDLE_HOME';
    let timer = 9 + Math.random() * 5;
    let hopVy = 0;
    let hopOffset = 0;

    const initial = getMetrics();
    actor.x = initial.homeX;
    actor.y = initial.floorY;
    actor.face = 1;
    actor.play(pickIdleClip());

    return {
      awake: () => true,
      poke: () => {
        actor.say('star', 1300);
        hopVy = -170;
      },
      tick: (dt: number) => {
        const { homeX, leftMostX, floorY } = getMetrics();

        // Gentle hop physics when poked
        if (hopOffset < 0 || hopVy < 0) {
          hopVy += 680 * dt;
          hopOffset += hopVy * dt;
          if (hopOffset >= 0) {
            hopOffset = 0;
            hopVy = 0;
          }
        }
        actor.oy = hopOffset;
        actor.y = floorY;

        if (state === 'IDLE_HOME') {
          actor.x = homeX;
          actor.face = 1;
          timer -= dt;
          if (timer <= 0) {
            if (homeX - leftMostX <= 16) {
              timer = 10 + Math.random() * 6;
            } else {
              state = 'WALK_LEFT';
              actor.face = -1;
              actor.play(pickWalkClip());
            }
          }
        } else if (state === 'WALK_LEFT') {
          actor.face = -1;
          actor.x -= 55 * dt;
          if (actor.x <= leftMostX) {
            actor.x = leftMostX;
            state = 'PAUSE_LEFT';
            timer = 1.6 + Math.random() * 0.8;
            actor.play(pickIdleClip());
          }
        } else if (state === 'PAUSE_LEFT') {
          actor.x = leftMostX;
          timer -= dt;
          if (timer <= 0) {
            state = 'WALK_HOME';
            actor.face = 1;
            actor.play(pickWalkClip());
          }
        } else if (state === 'WALK_HOME') {
          actor.face = 1;
          actor.x += 58 * dt;
          if (actor.x >= homeX) {
            actor.x = homeX;
            state = 'IDLE_HOME';
            timer = 10 + Math.random() * 6;
            actor.play(pickIdleClip());
          }
        }
      },
    };
  });

  (window as any).__miloHeaderBehaviorRegistered = true;
  return true;
}

export default function HeaderMilo() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (registerMiloHeaderBehavior()) {
      setReady(true);
      return;
    }

    const interval = setInterval(() => {
      if (registerMiloHeaderBehavior()) {
        setReady(true);
        clearInterval(interval);
      }
    }, 100);

    return () => clearInterval(interval);
  }, []);

  return (
    <div
      id="milo-header-home"
      className="w-12 h-14 flex items-end justify-center shrink-0 relative"
      aria-label="Milo mascot"
    >
      {ready ? (
        <piix-pal make={MILO_PIIXPAL_MAKE} scale="2" do="milo-header" />
      ) : (
        <span className="w-8 h-8 rounded-lg bg-amber-warm/15 border border-amber-warm/30 flex items-center justify-center font-serif text-sm text-amber-warm">
          M
        </span>
      )}
    </div>
  );
}
