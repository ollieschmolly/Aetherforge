'use client';

import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  INITIAL_WORLD_STATS,
  SPELLS,
  type CameraMode,
  type GamePhase,
  type SpellId,
  type WorldStats,
} from '@/lib/sim/types';
import { WizardSandboxEngine } from '@/lib/three/WizardSandboxEngine';
import { soundEngine } from '@/lib/audio/soundEngine';
import TitleOverlay from './TitleOverlay';
import SandboxHud from './SandboxHud';
import PauseModal from './PauseModal';

export default function SandboxViewport() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<WizardSandboxEngine | null>(null);

  const [phase, setPhase] = useState<GamePhase>('title');
  const [cameraMode, setCameraMode] = useState<CameraMode>('god');
  const [activeSpell, setActiveSpell] = useState<SpellId>('inferno');
  const [stats, setStats] = useState<WorldStats>(INITIAL_WORLD_STATS);
  const [muted, setMuted] = useState(false);
  const [dockCollapsed, setDockCollapsed] = useState(false);

  const phaseRef = useRef<GamePhase>('title');
  const cameraModeRef = useRef<CameraMode>('god');

  const applyPhase = useCallback((next: GamePhase) => {
    phaseRef.current = next;
    setPhase(next);
    if (typeof document !== 'undefined') {
      document.body.dataset.state = next;
    }
    engineRef.current?.setPhase(next);
  }, []);

  const handleSetCameraMode = useCallback((next: CameraMode) => {
    if (cameraModeRef.current === next) return;
    cameraModeRef.current = next;
    setCameraMode(next);
    if (typeof document !== 'undefined') {
      document.body.dataset.cameraMode = next;
    }
    engineRef.current?.setCameraMode(next);
    soundEngine.playUiSelect();
  }, []);

  const handleToggleCameraMode = useCallback(() => {
    handleSetCameraMode(cameraModeRef.current === 'god' ? 'first-person' : 'god');
  }, [handleSetCameraMode]);

  const handleSelectSpell = useCallback((spell: SpellId) => {
    setActiveSpell(spell);
    engineRef.current?.setActiveSpell(spell);
    soundEngine.playUiSelect();
  }, []);

  const handleResetWorld = useCallback(() => {
    engineRef.current?.resetWorld();
  }, []);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      soundEngine.setMuted(next);
      return next;
    });
  }, []);

  const handleStart = useCallback(() => {
    soundEngine.playUiSelect();
    applyPhase('playing');
  }, [applyPhase]);

  // Mount Three.js engine once in isolated container ref
  useEffect(() => {
    const mountEl = canvasMountRef.current;
    if (!mountEl) return;

    const engine = new WizardSandboxEngine(mountEl, {
      onStatsChange: (nextStats) => {
        setStats(nextStats);
      },
      onSpellSelect: (spell) => {
        setActiveSpell(spell);
        soundEngine.playUiSelect();
      },
    });
    engineRef.current = engine;
    document.body.dataset.cameraMode = 'god';

    // Support ?autostart=1 to jump directly into active sandbox
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      phaseRef.current = 'playing';
      document.body.dataset.state = 'playing';
      engine.setPhase('playing');
      queueMicrotask(() => setPhase('playing'));
    } else {
      document.body.dataset.state = 'title';
      engine.setPhase('title');
    }

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  // Global keyboard shortcuts (Title start, 1-5 spells, V camera mode, R reset, M mute, H HUD toggle, P/Esc pause)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;

      const current = phaseRef.current;
      if (current === 'title') {
        if (e.code === 'Enter' || e.code === 'Space') {
          e.preventDefault();
          handleStart();
        }
        return;
      }

      if (e.code === 'Escape' || e.code === 'KeyP') {
        e.preventDefault();
        applyPhase(current === 'paused' ? 'playing' : 'paused');
        return;
      }

      if (current !== 'playing') return;

      if (e.key >= '1' && e.key <= '5') {
        const idx = Number(e.key) - 1;
        const def = SPELLS[idx];
        if (def) handleSelectSpell(def.id);
      } else if (e.code === 'KeyV') {
        handleToggleCameraMode();
      } else if (e.code === 'KeyR') {
        handleResetWorld();
      } else if (e.code === 'KeyM') {
        handleToggleMute();
      } else if (e.code === 'KeyH') {
        setDockCollapsed((prev) => !prev);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    applyPhase,
    handleResetWorld,
    handleSelectSpell,
    handleStart,
    handleToggleCameraMode,
    handleToggleMute,
  ]);

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-[#0e1116]">
      {/* Isolated WebGL canvas container (React HUD updates never re-render or tear down Three.js) */}
      <div
        ref={canvasMountRef}
        className={`absolute inset-0 h-full w-full ${
          cameraMode === 'first-person' ? 'cursor-none' : 'cursor-crosshair'
        }`}
        aria-label="3D Wizard Sandbox Playfield"
      />

      {phase === 'title' && <TitleOverlay onStart={handleStart} />}

      {phase === 'playing' && (
        <SandboxHud
          activeSpell={activeSpell}
          cameraMode={cameraMode}
          stats={stats}
          muted={muted}
          dockCollapsed={dockCollapsed}
          onSelectSpell={handleSelectSpell}
          onChangeCameraMode={handleSetCameraMode}
          onResetWorld={handleResetWorld}
          onToggleMute={handleToggleMute}
          onPause={() => applyPhase('paused')}
          onToggleDock={() => setDockCollapsed((prev) => !prev)}
        />
      )}

      {phase === 'paused' && (
        <PauseModal
          stats={stats}
          onResume={() => applyPhase('playing')}
          onResetWorld={handleResetWorld}
          onReturnTitle={() => applyPhase('title')}
        />
      )}
    </main>
  );
}
