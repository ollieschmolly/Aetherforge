'use client';

import React from 'react';
import { motion } from 'motion/react';

interface TitleOverlayProps {
  onStart: () => void;
}

export default function TitleOverlay({ onStart }: TitleOverlayProps) {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.25 }}
      className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between p-6 sm:p-10"
      style={{
        background:
          'radial-gradient(ellipse 68% 62% at 22% 30%, rgba(12, 16, 24, 0.72) 0%, rgba(12, 16, 24, 0.28) 54%, rgba(12, 16, 24, 0.08) 100%)',
      }}
    >
      {/* Upper-left calm sky negative space lockup */}
      <div className="pointer-events-auto mt-6 max-w-lg sm:mt-10">
        <div className="mb-4 flex items-center gap-3.5">
          {/* Bespoke arcane geometric title crest */}
          <svg
            viewBox="0 0 64 64"
            className="h-14 w-14 shrink-0 drop-shadow-[0_4px_14px_rgba(0,0,0,0.65)]"
            aria-hidden="true"
          >
            <circle
              cx="32"
              cy="32"
              r="28"
              fill="rgba(16, 18, 26, 0.85)"
              stroke="#e0b563"
              strokeWidth="2"
            />
            <circle
              cx="32"
              cy="32"
              r="22"
              fill="none"
              stroke="rgba(224, 181, 99, 0.45)"
              strokeWidth="1"
              strokeDasharray="4 3"
            />
            <polygon
              points="32,10 49,42 15,42"
              fill="none"
              stroke="#f2cc7e"
              strokeWidth="1.8"
            />
            <polygon
              points="32,54 15,22 49,22"
              fill="none"
              stroke="#7dd3fc"
              strokeWidth="1.5"
              opacity="0.85"
            />
            <circle cx="32" cy="32" r="5.5" fill="#f97316" stroke="#fff4d6" strokeWidth="1.5" />
          </svg>

          <div>
            <h1
              className="font-display text-4xl font-bold tracking-[0.09em] text-[#fbf5e9] sm:text-5xl"
              style={{
                textShadow: '0 3px 22px rgba(8, 10, 16, 0.88)',
              }}
            >
              AETHERFORGE
            </h1>
            <p
              className="mt-1 font-sans text-sm font-medium tracking-wide text-[#e5d9c3]"
              style={{ textShadow: '0 2px 10px rgba(8, 10, 16, 0.85)' }}
            >
              Arcane Terrain &amp; Elemental Destruction Sandbox
            </p>
          </div>
        </div>

        <p
          className="mt-4 max-w-md font-sans text-base leading-relaxed text-[#f1e9da]/95"
          style={{ textShadow: '0 2px 12px rgba(8, 10, 16, 0.9)' }}
        >
          Burn timber cottages to embers, freeze the alpine river solid, carve glowing meteor
          craters, slice buildings cleanly in half, and unleash gravitational black holes.
        </p>

        <div className="mt-7 flex items-center gap-4">
          <button
            type="button"
            data-start="true"
            onClick={(e) => {
              e.currentTarget.blur();
              onStart();
            }}
            className="cursor-pointer rounded-md border border-[#f2cc7e]/70 bg-[#d97724] px-7 py-3.5 font-sans text-sm font-semibold tracking-wide text-[#fffaf0] shadow-[0_8px_28px_rgba(0,0,0,0.45)] transition-transform duration-150 hover:bg-[#e5842e] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f2cc7e]"
          >
            Enter Sandbox
          </button>
          <span
            className="font-mono text-xs text-[#dfd5c3]/90"
            style={{ textShadow: '0 1px 8px rgba(0,0,0,0.85)' }}
          >
            Press Enter or Space
          </span>
        </div>
      </div>

      {/* Single flat borderless control-hint line in bottom safe margin */}
      <div className="flex justify-center pb-1">
        <p
          className="font-sans text-xs font-medium tracking-wide text-[#f2eadb]/90 sm:text-sm"
          style={{ textShadow: '0 2px 10px rgba(8, 10, 16, 0.95)' }}
        >
          Left-Click Cast · Drag to Aim Cleave · Right-Drag Orbit · WASD Pan · 1–5 Spells · R
          Rebuild · Esc Pause
        </p>
      </div>
    </motion.div>
  );
}
