'use client';

import React from 'react';
import {
  Flame,
  Snowflake,
  Sparkles,
  Scissors,
  Orbit,
  RotateCcw,
  Volume2,
  VolumeX,
  Pause,
  ChevronDown,
  ChevronUp,
  Globe,
  User,
} from 'lucide-react';
import { SPELLS, type CameraMode, type SpellId, type WorldStats } from '@/lib/sim/types';

interface SandboxHudProps {
  activeSpell: SpellId;
  cameraMode: CameraMode;
  stats: WorldStats;
  muted: boolean;
  dockCollapsed: boolean;
  onSelectSpell: (spell: SpellId) => void;
  onChangeCameraMode: (mode: CameraMode) => void;
  onResetWorld: () => void;
  onToggleMute: () => void;
  onPause: () => void;
  onToggleDock: () => void;
}

function renderSpellIcon(id: SpellId, className: string) {
  switch (id) {
    case 'inferno':
      return <Flame className={className} aria-hidden="true" />;
    case 'frost':
      return <Snowflake className={className} aria-hidden="true" />;
    case 'meteor':
      return <Sparkles className={className} aria-hidden="true" />;
    case 'cleave':
      return <Scissors className={className} aria-hidden="true" />;
    case 'singularity':
      return <Orbit className={className} aria-hidden="true" />;
  }
}

export default function SandboxHud({
  activeSpell,
  cameraMode,
  stats,
  muted,
  dockCollapsed,
  onSelectSpell,
  onChangeCameraMode,
  onResetWorld,
  onToggleMute,
  onPause,
  onToggleDock,
}: SandboxHudProps) {
  const activeDef = SPELLS.find((s) => s.id === activeSpell) ?? SPELLS[0];

  return (
    <div className="pointer-events-none fixed inset-0 z-10 flex flex-col justify-between p-4 sm:p-5">
      {/* Minimalist First-Person Arcane Crosshair */}
      {cameraMode === 'first-person' && (
        <div
          aria-hidden="true"
          data-testid="fp-crosshair"
          className="pointer-events-none fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
        >
          <div className="relative h-6 w-6">
            <span
              className="absolute left-1/2 top-0 h-2 w-[1.5px] -translate-x-1/2 opacity-85"
              style={{ backgroundColor: activeDef.accentHex }}
            />
            <span
              className="absolute bottom-0 left-1/2 h-2 w-[1.5px] -translate-x-1/2 opacity-85"
              style={{ backgroundColor: activeDef.accentHex }}
            />
            <span
              className="absolute left-0 top-1/2 h-[1.5px] w-2 -translate-y-1/2 opacity-85"
              style={{ backgroundColor: activeDef.accentHex }}
            />
            <span
              className="absolute right-0 top-1/2 h-[1.5px] w-2 -translate-y-1/2 opacity-85"
              style={{ backgroundColor: activeDef.accentHex }}
            />
            <span
              className="absolute left-1/2 top-1/2 h-1 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#fffaf0]"
            />
          </div>
        </div>
      )}
      {/* Top perimeter row: Left world telemetry + Right utility actions */}
      <div className="flex items-start justify-between gap-4">
        {/* Compact world-matched telemetry cluster (zero static pills, tabular numerals) */}
        <div
          className="pointer-events-auto flex flex-wrap items-center gap-x-5 gap-y-1.5 rounded-md border border-[#d6b26c]/25 bg-[#11141c]/88 px-4 py-2.5 shadow-[0_6px_22px_rgba(0,0,0,0.45)]"
          aria-label="World state"
        >
          <div className="flex items-baseline gap-2">
            <span className="font-sans text-[11px] font-semibold tracking-wider text-[#b7aa96]">
              INTACT
            </span>
            <span
              data-testid="stat-intact"
              className="font-mono text-lg font-semibold leading-none text-[#fbf5e9] tabular-nums"
            >
              {stats.structuresIntact}/{stats.structuresTotal}
            </span>
          </div>

          <span className="text-[#d6b26c]/35" aria-hidden="true">
            ·
          </span>

          <div className="flex items-baseline gap-2">
            <span className="font-sans text-[11px] font-semibold tracking-wider text-[#b7aa96]">
              CRATERS
            </span>
            <span
              data-testid="stat-craters"
              className="font-mono text-lg font-semibold leading-none text-[#f99b52] tabular-nums"
            >
              {stats.cratersCarved}
            </span>
          </div>

          <span className="text-[#d6b26c]/35" aria-hidden="true">
            ·
          </span>

          <div className="flex items-baseline gap-2">
            <span className="font-sans text-[11px] font-semibold tracking-wider text-[#b7aa96]">
              RIVER ICE
            </span>
            <span
              data-testid="stat-frozen"
              className="font-mono text-lg font-semibold leading-none text-[#7dd3fc] tabular-nums"
            >
              {stats.riverFrozenPct}%
            </span>
          </div>

          {stats.structuresBurning > 0 && (
            <>
              <span className="text-[#d6b26c]/35" aria-hidden="true">
                ·
              </span>
              <div className="flex items-baseline gap-1.5">
                <span className="font-sans text-[11px] font-semibold tracking-wider text-[#fb923c]">
                  BURNING
                </span>
                <span className="font-mono text-lg font-semibold leading-none text-[#fdba74] tabular-nums">
                  {stats.structuresBurning}
                </span>
              </div>
            </>
          )}
        </div>

        {/* Top-Right Camera Mode Switcher + Compact Utility Controls */}
        <div className="pointer-events-auto flex items-center gap-2">
          <div
            role="group"
            aria-label="Camera perspective"
            className="flex h-10 items-center rounded-md border border-[#d6b26c]/25 bg-[#11141c]/88 p-1 shadow-[0_6px_18px_rgba(0,0,0,0.4)]"
          >
            <button
              type="button"
              tabIndex={-1}
              aria-pressed={cameraMode === 'god'}
              aria-label="God Mode (V)"
              title="God Mode — Overhead tactical camera (V)"
              onClick={(e) => {
                e.currentTarget.blur();
                onChangeCameraMode('god');
              }}
              className={`flex h-full cursor-pointer items-center gap-1.5 rounded px-2.5 font-sans text-xs font-medium transition-colors duration-150 whitespace-nowrap shrink-0 ${
                cameraMode === 'god'
                  ? 'bg-[#232938] text-[#fff8ea]'
                  : 'text-[#aba08e] hover:text-[#f2eadb]'
              }`}
            >
              <Globe
                className={`h-3.5 w-3.5 ${
                  cameraMode === 'god' ? 'text-[#e6be72]' : 'text-[#8e8474]'
                }`}
                aria-hidden="true"
              />
              <span className="hidden sm:inline">God Mode</span>
            </button>
            <button
              type="button"
              tabIndex={-1}
              aria-pressed={cameraMode === 'first-person'}
              aria-label="First Person Mode (V)"
              title="First Person — Walk and cast from ground level (V)"
              onClick={(e) => {
                e.currentTarget.blur();
                onChangeCameraMode('first-person');
              }}
              className={`flex h-full cursor-pointer items-center gap-1.5 rounded px-2.5 font-sans text-xs font-medium transition-colors duration-150 whitespace-nowrap shrink-0 ${
                cameraMode === 'first-person'
                  ? 'bg-[#232938] text-[#fff8ea]'
                  : 'text-[#aba08e] hover:text-[#f2eadb]'
              }`}
            >
              <User
                className={`h-3.5 w-3.5 ${
                  cameraMode === 'first-person' ? 'text-[#e6be72]' : 'text-[#8e8474]'
                }`}
                aria-hidden="true"
              />
              <span className="hidden sm:inline">First Person</span>
              <span className="font-mono text-[10px] text-[#9d917e]">V</span>
            </button>
          </div>

          <button
            type="button"
            tabIndex={-1}
            aria-label="Rebuild Valley (R)"
            title="Rebuild Valley (R)"
            onClick={(e) => {
              e.currentTarget.blur();
              onResetWorld();
            }}
            className="flex h-10 cursor-pointer items-center gap-2 rounded-md border border-[#d6b26c]/25 bg-[#11141c]/88 px-3 font-sans text-xs font-medium text-[#f2eadb] shadow-[0_6px_18px_rgba(0,0,0,0.4)] transition-colors duration-150 hover:border-[#d6b26c]/55 hover:bg-[#1a1f2b] whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-4 w-4 text-[#e2b969]" aria-hidden="true" />
            <span className="hidden sm:inline">Rebuild</span>
            <span className="font-mono text-[10px] text-[#b7aa96]">R</span>
          </button>

          <button
            type="button"
            tabIndex={-1}
            aria-label={muted ? 'Unmute Audio (M)' : 'Mute Audio (M)'}
            title={muted ? 'Unmute Audio (M)' : 'Mute Audio (M)'}
            onClick={(e) => {
              e.currentTarget.blur();
              onToggleMute();
            }}
            className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-md border border-[#d6b26c]/25 bg-[#11141c]/88 text-[#f2eadb] shadow-[0_6px_18px_rgba(0,0,0,0.4)] transition-colors duration-150 hover:border-[#d6b26c]/55 hover:bg-[#1a1f2b]"
          >
            {muted ? (
              <VolumeX className="h-4 w-4 text-[#9ea6b5]" aria-hidden="true" />
            ) : (
              <Volume2 className="h-4 w-4 text-[#e2b969]" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            tabIndex={-1}
            aria-label="Pause Sandbox (P)"
            title="Pause Sandbox (P)"
            onClick={(e) => {
              e.currentTarget.blur();
              onPause();
            }}
            className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-md border border-[#d6b26c]/25 bg-[#11141c]/88 text-[#f2eadb] shadow-[0_6px_18px_rgba(0,0,0,0.4)] transition-colors duration-150 hover:border-[#d6b26c]/55 hover:bg-[#1a1f2b]"
          >
            <Pause className="h-4 w-4 text-[#e2b969]" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Bottom-Center Collapsible Spell Grimoire Dock */}
      <div className="flex flex-col items-center">
        {/* Collapse / Expand toggle tab */}
        <button
          type="button"
          tabIndex={-1}
          aria-label={dockCollapsed ? 'Show Spell Dock (H)' : 'Hide Spell Dock (H)'}
          onClick={(e) => {
            e.currentTarget.blur();
            onToggleDock();
          }}
          className="pointer-events-auto mb-1.5 flex cursor-pointer items-center gap-1.5 rounded-t-md border border-b-0 border-[#d6b26c]/25 bg-[#11141c]/88 px-3 py-1 font-sans text-[11px] font-medium text-[#d4c7b0] transition-colors duration-150 hover:text-[#fbf5e9]"
        >
          {dockCollapsed ? (
            <>
              <ChevronUp className="h-3.5 w-3.5 text-[#e2b969]" aria-hidden="true" />
              <span>Show Spells</span>
            </>
          ) : (
            <>
              <ChevronDown className="h-3.5 w-3.5 text-[#e2b969]" aria-hidden="true" />
              <span>Hide Spells</span>
            </>
          )}
          <span className="font-mono text-[10px] text-[#9b8f7b]">H</span>
        </button>

        {!dockCollapsed && (
          <div
            role="toolbar"
            aria-label="Spell Grimoire"
            className="pointer-events-auto w-full max-w-[min(860px,95vw)] rounded-md border border-[#d6b26c]/30 bg-[#11141c]/90 p-2 shadow-[0_12px_36px_rgba(0,0,0,0.55)]"
          >
            <div className="grid grid-cols-5 gap-1.5 sm:gap-2">
              {SPELLS.map((spell) => {
                const isSelected = spell.id === activeSpell;
                return (
                  <button
                    key={spell.id}
                    type="button"
                    tabIndex={-1}
                    aria-pressed={isSelected}
                    aria-label={`${spell.name} (${spell.key}): ${spell.effect}`}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      onSelectSpell(spell.id);
                    }}
                    className={`group relative flex cursor-pointer flex-col items-start rounded border px-2.5 py-2 text-left transition-colors duration-150 sm:px-3 sm:py-2.5 ${
                      isSelected
                        ? 'border-[#e6be72] bg-[#1e2330] text-[#fff9ee]'
                        : 'border-white/10 bg-[#151923]/80 text-[#cfc5b4] hover:border-[#d6b26c]/40 hover:bg-[#1a1f2c]'
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-1">
                      <span
                        className="flex h-6 w-6 items-center justify-center rounded"
                        style={{
                          backgroundColor: isSelected
                            ? `${spell.accentHex}29`
                            : 'rgba(255,255,255,0.05)',
                          color: spell.accentHex,
                        }}
                      >
                        {renderSpellIcon(spell.id, 'h-4 w-4')}
                      </span>
                      <span className="font-mono text-[11px] font-semibold text-[#9d917e]">
                        [{spell.key}]
                      </span>
                    </div>
                    <span className="mt-1.5 font-sans text-xs font-semibold leading-tight tracking-wide whitespace-nowrap sm:text-sm">
                      {spell.name}
                    </span>
                    <span className="mt-0.5 hidden truncate font-sans text-[11px] text-[#a99e8b] sm:block sm:w-full">
                      {spell.effect}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="mt-1.5 flex items-center justify-between px-1 text-[11px] text-[#aba08e]">
              <span className="truncate">
                <strong className="font-semibold text-[#f3eadb]">{activeDef.name}</strong>
                <span aria-hidden="true"> · </span>
                {activeDef.hint}
              </span>
              <span className="hidden font-mono text-[10px] text-[#8f8574] whitespace-nowrap md:inline">
                {cameraMode === 'first-person'
                  ? 'WASD Move · Space Jump · Shift Sprint · Mouse Look · V God Mode'
                  : 'WASD Pan · Right-Drag Orbit · Scroll Zoom · V First Person'}
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
