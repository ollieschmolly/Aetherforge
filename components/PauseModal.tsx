'use client';

import React from 'react';
import { Play, RotateCcw, Home } from 'lucide-react';
import type { WorldStats } from '@/lib/sim/types';

interface PauseModalProps {
  stats: WorldStats;
  onResume: () => void;
  onResetWorld: () => void;
  onReturnTitle: () => void;
}

export default function PauseModal({
  stats,
  onResume,
  onResetWorld,
  onReturnTitle,
}: PauseModalProps) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pause-modal-title"
      className="fixed inset-0 z-30 flex items-center justify-center bg-[#0a0c12]/72 p-4"
    >
      <div className="w-full max-w-md rounded-lg border border-[#d6b26c]/35 bg-[#131720] p-6 shadow-[0_24px_60px_rgba(0,0,0,0.7)] sm:p-7">
        <h2
          id="pause-modal-title"
          className="font-display text-2xl font-bold tracking-[0.06em] text-[#fbf5e9]"
        >
          Sandbox Paused
        </h2>
        <p className="mt-1 font-sans text-sm text-[#b9ae9b]">
          The valley awaits your next spell.
        </p>

        {/* World destruction snapshot */}
        <div className="mt-5 grid grid-cols-3 gap-3 border-y border-white/10 py-4">
          <div>
            <div className="font-sans text-[11px] font-semibold tracking-wider text-[#9f9482]">
              INTACT
            </div>
            <div className="mt-1 font-mono text-xl font-semibold text-[#fbf5e9] tabular-nums">
              {stats.structuresIntact}/{stats.structuresTotal}
            </div>
          </div>
          <div>
            <div className="font-sans text-[11px] font-semibold tracking-wider text-[#9f9482]">
              CRATERS
            </div>
            <div className="mt-1 font-mono text-xl font-semibold text-[#f99b52] tabular-nums">
              {stats.cratersCarved}
            </div>
          </div>
          <div>
            <div className="font-sans text-[11px] font-semibold tracking-wider text-[#9f9482]">
              RIVER ICE
            </div>
            <div className="mt-1 font-mono text-xl font-semibold text-[#7dd3fc] tabular-nums">
              {stats.riverFrozenPct}%
            </div>
          </div>
        </div>

        <div className="mt-6 flex flex-col gap-2.5">
          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              onResume();
            }}
            className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-md border border-[#f2cc7e]/60 bg-[#d97724] px-5 py-3 font-sans text-sm font-semibold text-[#fffaf0] transition-colors duration-150 hover:bg-[#e5842e]"
          >
            <Play className="h-4 w-4" aria-hidden="true" />
            <span>Resume Sandbox</span>
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              onResetWorld();
              onResume();
            }}
            className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-md border border-[#d6b26c]/30 bg-[#1c212e] px-5 py-2.5 font-sans text-sm font-medium text-[#f2eadb] transition-colors duration-150 hover:border-[#d6b26c]/55 hover:bg-[#242a3a]"
          >
            <RotateCcw className="h-4 w-4 text-[#e2b969]" aria-hidden="true" />
            <span>Rebuild Valley</span>
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              onReturnTitle();
            }}
            className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-md border border-white/10 bg-transparent px-5 py-2.5 font-sans text-sm font-medium text-[#c5b9a6] transition-colors duration-150 hover:bg-white/5 hover:text-[#fbf5e9]"
          >
            <Home className="h-4 w-4" aria-hidden="true" />
            <span>Return to Title</span>
          </button>
        </div>
      </div>
    </div>
  );
}
