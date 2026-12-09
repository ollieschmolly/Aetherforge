export type SpellId = 'inferno' | 'frost' | 'meteor' | 'cleave' | 'singularity';

export type GamePhase = 'title' | 'playing' | 'paused';

export type CameraMode = 'god' | 'first-person';

export type StructureKind =
  | 'watchtower'
  | 'cottage'
  | 'watermill'
  | 'bridge'
  | 'well'
  | 'obelisk';

export interface SpellDefinition {
  id: SpellId;
  key: string;
  name: string;
  effect: string;
  hint: string;
  accentHex: string;
  reticleHex: number;
  cooldown: number;
}

export const SPELLS: SpellDefinition[] = [
  {
    id: 'inferno',
    key: '1',
    name: 'Inferno',
    effect: 'Burns houses',
    hint: 'Ignites houses & trees to ashes, melts frozen river ice',
    accentHex: '#f97316',
    reticleHex: 0xff6b24,
    cooldown: 0.35,
  },
  {
    id: 'frost',
    key: '2',
    name: 'Glacier',
    effect: 'Freezes river',
    hint: 'Freezes river surface solid, coats terrain in frost, snuffs flames',
    accentHex: '#38bdf8',
    reticleHex: 0x56ccf2,
    cooldown: 0.35,
  },
  {
    id: 'meteor',
    key: '3',
    name: 'Meteor',
    effect: 'Carves craters',
    hint: 'Drops a molten asteroid that carves deep craters & blasts debris',
    accentHex: '#ef4444',
    reticleHex: 0xff3b1f,
    cooldown: 1.0,
  },
  {
    id: 'cleave',
    key: '4',
    name: 'Rift Cleave',
    effect: 'Slices buildings',
    hint: 'Click or drag across any building to slice it cleanly in half',
    accentHex: '#e8c266',
    reticleHex: 0xf4d378,
    cooldown: 0.55,
  },
  {
    id: 'singularity',
    key: '5',
    name: 'Singularity',
    effect: 'Pulls everything',
    hint: 'Summons a black hole that tears apart and consumes the valley',
    accentHex: '#a855f7',
    reticleHex: 0xb975ff,
    cooldown: 1.4,
  },
];

export interface WorldStats {
  structuresIntact: number;
  structuresTotal: number;
  structuresBurning: number;
  structuresSliced: number;
  cratersCarved: number;
  riverFrozenPct: number;
  activeBlackHoles: number;
  spellsCast: number;
}

export interface StructureBlueprint {
  id: string;
  name: string;
  kind: StructureKind;
  x: number;
  z: number;
  rotationY: number;
  scale?: number;
}

export const INITIAL_WORLD_STATS: WorldStats = {
  structuresIntact: 8,
  structuresTotal: 8,
  structuresBurning: 0,
  structuresSliced: 0,
  cratersCarved: 0,
  riverFrozenPct: 0,
  activeBlackHoles: 0,
  spellsCast: 0,
};
