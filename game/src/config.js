// Every tunable number in one place, so the balance is readable without hunting through the sim.
// Distances are in WORLD units; the canvas draws them at VIEW.scale, so the fighters fill the
// frame the way an arcade fighter does rather than standing in the middle distance.
//
// The world is 480x270 and the canvas is 960x540, so one world unit is two screen pixels. All
// gameplay numbers (reach, gravity, walk speed, hitbox height) live in world units and are
// therefore half the size you would write for a 960-wide stage — that is deliberate: it keeps
// the simulation resolution-independent and lets the camera scale be a rendering decision.

export const VIEW = { width: 960, height: 540, scale: 2 };

export const STAGE = {
  width: 480,
  height: 270,
  /** The line the fighters stand on, in world coordinates. */
  floorY: 196,
  wallLeft: 58,
  wallRight: 422,
  /** Vanishing point for the floor, which is what gives the stage its depth. */
  vanishX: 240,
  vanishY: 118,
};

export const PHYS = {
  gravity: 1200,
  walkSpeed: 103,
  backSpeed: 79,
  jumpSpeed: 360,
  airDrag: 0.9975,
  friction: 0.14,
  crouchScale: 0.68,
  /** A forward dash covers this much ground, then stops dead. */
  dashSpeed: 300,
  dashFrames: 13,
  backdashSpeed: 250,
  backdashFrames: 15,
  /** Invulnerable frames at the start of a backdash: the dodge. */
  backdashInvuln: 7,
  /** A throw only reaches this far, which is why it answers a turtle. */
  throwRange: 34,
};

/**
 * The move table. Each move trades reach against recovery, and each carries a HEIGHT and a
 * GUARD rule:
 *
 *   high  — a standing guard stops it, a crouching guard ducks under it
 *   mid   — both guards stop it; the honest poke
 *   low   — a standing guard is hit by it, a crouching guard stops it
 *   unlockable — nothing stops it but the invulnerable frames of a backdash
 *
 * That triangle is what makes guarding a read instead of a button, and it is the whole reason
 * the CPU can be beaten: it guards high too often, so a low kick opens it up.
 *
 *   startup / active / recovery — frames at 60 fps, converted to seconds at load
 *   reach     — how far past the body edge the hitbox extends
 *   height    — 'high' | 'mid' | 'low'
 *   damage    — health removed on a clean hit
 *   chip      — health removed when the defender blocks correctly
 *   push      — horizontal impulse applied to the defender
 *   lift      — upward impulse (a launcher opens a juggle)
 *   stun      — how long the defender cannot act after being hit
 *   hitstop   — frames both fighters freeze on contact, which is what makes a hit feel heavy
 *   meter     — meter the ATTACKER earns for landing it (a whiff earns nothing)
 *   cost      — meter spent to start it
 *   kind      — 'strike' | 'throw' | 'super', which decides how it resolves
 *   invuln    — frames of invulnerability from the first startup frame (a reversal)
 *   knockdown — puts the defender on the floor instead of in hitstun
 */
export const MOVES = {
  jab: {
    name: 'jab', label: 'JAB', startup: 4, active: 3, recovery: 7,
    reach: 29, height: 'high', damage: 6, chip: 1, push: 45, lift: 0, stun: 0.15,
    hitstop: 4, limb: 'arm', trail: 0.25, meter: 5, cost: 0, kind: 'strike',
  },
  straight: {
    name: 'straight', label: 'STRAIGHT', startup: 7, active: 4, recovery: 12,
    reach: 37, height: 'mid', damage: 11, chip: 2, push: 75, lift: 0, stun: 0.24,
    hitstop: 6, limb: 'arm', trail: 0.45, meter: 7, cost: 0, kind: 'strike',
  },
  hook: {
    name: 'hook', label: 'HOOK', startup: 10, active: 4, recovery: 16,
    reach: 34, height: 'high', damage: 16, chip: 3, push: 102, lift: 0, stun: 0.3,
    hitstop: 8, limb: 'arm', trail: 0.6, meter: 9, cost: 0, kind: 'strike',
  },
  uppercut: {
    name: 'uppercut', label: 'UPPERCUT', startup: 11, active: 5, recovery: 22,
    reach: 31, height: 'mid', damage: 14, chip: 3, push: 60, lift: 215, stun: 0.42,
    hitstop: 9, limb: 'arm', trail: 0.7, meter: 10, cost: 0, kind: 'strike',
  },
  lowKick: {
    name: 'lowKick', label: 'LOW KICK', startup: 8, active: 4, recovery: 13,
    reach: 38, height: 'low', damage: 9, chip: 2, push: 65, lift: 0, stun: 0.22,
    hitstop: 5, limb: 'leg', trail: 0.35, meter: 6, cost: 0, kind: 'strike',
  },
  midKick: {
    name: 'midKick', label: 'MID KICK', startup: 9, active: 5, recovery: 16,
    reach: 46, height: 'mid', damage: 15, chip: 3, push: 108, lift: 0, stun: 0.3,
    hitstop: 8, limb: 'leg', trail: 0.55, meter: 9, cost: 0, kind: 'strike',
  },
  roundhouse: {
    name: 'roundhouse', label: 'ROUNDHOUSE', startup: 14, active: 5, recovery: 24,
    reach: 52, height: 'high', damage: 22, chip: 4, push: 150, lift: 150, stun: 0.5,
    hitstop: 12, limb: 'leg', trail: 0.85, meter: 12, cost: 0, kind: 'strike',
  },

  // ---- jurus: command moves. A motion buys reach, damage or a launcher, and pays for it with
  // startup a patient player can punish. This is the layer that turns mashing into a matchup.
  surge: {
    name: 'surge', label: 'SURGE', startup: 13, active: 6, recovery: 20,
    reach: 74, height: 'mid', damage: 18, chip: 5, push: 90, lift: 0, stun: 0.34,
    hitstop: 9, limb: 'arm', trail: 1, meter: 0, cost: 25, kind: 'strike',
    projectile: 'burst',
  },
  tempest: {
    name: 'tempest', label: 'TEMPEST', startup: 12, active: 5, recovery: 26,
    reach: 54, height: 'low', damage: 17, chip: 4, push: 120, lift: 0, stun: 0.55,
    hitstop: 10, limb: 'leg', trail: 0.9, meter: 0, cost: 25, kind: 'strike',
    knockdown: true,
  },
  ascent: {
    name: 'ascent', label: 'ASCENT', startup: 9, active: 6, recovery: 30,
    reach: 36, height: 'mid', damage: 20, chip: 4, push: 50, lift: 250, stun: 0.6,
    hitstop: 11, limb: 'arm', trail: 0.95, meter: 0, cost: 25, kind: 'strike',
    invuln: 9,
  },
  dashelbow: {
    name: 'dashelbow', label: 'DASH ELBOW', startup: 10, active: 5, recovery: 22,
    reach: 44, height: 'mid', damage: 16, chip: 3, push: 140, lift: 0, stun: 0.32,
    hitstop: 9, limb: 'arm', trail: 0.8, meter: 0, cost: 0, kind: 'strike',
  },

  // ---- a throw: it beats a standing guard outright, which is what stops a turtle.
  grab: {
    name: 'grab', label: 'THROW', startup: 5, active: 3, recovery: 22,
    reach: 0, height: 'mid', damage: 17, chip: 0, push: 0, lift: 0, stun: 0.6,
    hitstop: 12, limb: 'arm', trail: 0.3, meter: 0, cost: 0, kind: 'throw',
  },

  // ---- the super: unblockable, paid for with a full meter, and it ends a round.
  breaker: {
    name: 'breaker', label: 'IRONCLAD BREAKER', startup: 8, active: 10, recovery: 34,
    reach: 62, height: 'mid', damage: 44, chip: 0, push: 200, lift: 190, stun: 0.8,
    hitstop: 18, limb: 'arm', trail: 1, meter: 0, cost: 100, kind: 'super',
    guard: 'unblockable', invuln: 12,
  },
};

/** The order a button cycles through, so one key is still a real move list. */
export const MOVE_CHAIN = ['jab', 'straight', 'hook', 'uppercut', 'lowKick', 'midKick', 'roundhouse'];

/**
 * The command list, as the HUD and the screenshots show it. Kept next to the table it describes
 * so the game cannot advertise a move it does not have.
 *
 * Notation: directions are relative to the fighter's own facing, so 6 is "toward the opponent"
 * and 4 is "away" — the notation a Tekken player already reads.
 */
export const COMMANDS = [
  { motion: '236', button: 'P', move: 'surge', note: 'long burst' },
  { motion: '214', button: 'K', move: 'tempest', note: 'sweep, knockdown' },
  { motion: '623', button: 'P', move: 'ascent', note: 'reversal launcher' },
  { motion: '66', button: 'P', move: 'dashelbow', note: 'dash punish' },
  { motion: '1+2', button: '', move: 'grab', note: 'beats guard' },
  { motion: '2+3', button: '', move: 'breaker', note: 'super, unblockable' },
];

/** Round rules: best of three, 60 seconds a round. */
export const MATCH = {
  roundsToWin: 2,
  roundSeconds: 60,
  readySeconds: 1.9,
  endSeconds: 3.4,
  /** Health a fighter starts a round with; 120 gives a round room for ~8 clean hits. */
  maxHealth: 120,
  /** A juggle ends when the defender lands and this long passes with no new hit. */
  comboWindow: 1.1,
  /** Meter: 0..100. Built by landing hits, spent on jurus and the super. */
  meterMax: 100,
  superCost: 100,
  /** How long the super freeze holds before the move comes out. */
  superFreezeSeconds: 0.55,
  /** A throw whiffs if the defender is airborne; the whiff is the punish window. */
  throwWhiffRecovery: 0.4,
};

export const COLORS = {
  p1: {
    trim: '#3fd2ff', deep: '#0d4a63', skin: '#f0c39a', accent: '#b6f3ff',
    hair: '#1a2233', cloth: '#16324a', glove: '#2a8fb8', boot: '#0f2739',
  },
  p2: {
    trim: '#ff5f3d', deep: '#6d1f0d', skin: '#dfa878', accent: '#ffc9a3',
    hair: '#2a1208', cloth: '#5c1d10', glove: '#c44226', boot: '#3a1208',
  },
};

export const FRAME = 1 / 60;

/** Seconds a phase's frame count lasts, at the fixed 60 fps step. */
export const seconds = (frames) => frames * FRAME;
