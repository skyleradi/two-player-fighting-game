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
};

/**
 * The move table. Each move trades reach against recovery, and each carries a HEIGHT:
 *
 *   high  — a standing guard stops it, a crouching guard ducks under it
 *   mid   — a standing guard stops it, a crouch is hit by it
 *   low   — a standing guard is hit by it, a crouching guard stops it
 *
 * That triangle is what makes guarding a read instead of a button, and it is the whole reason
 * the CPU can be beaten: it guards high too often, so a low kick opens it up.
 *
 *   startup / active / recovery — frames at 60 fps, converted to seconds at load
 *   reach    — how far past the body edge the hitbox extends
 *   height   — 'high' | 'mid' | 'low'
 *   damage   — health removed on a clean hit
 *   chip     — health removed when the defender blocks correctly
 *   push     — horizontal impulse applied to the defender
 *   lift     — upward impulse (a launcher opens a juggle)
 *   stun     — how long the defender cannot act after being hit
 *   hitstop  — frames both fighters freeze on contact, which is what makes a hit feel heavy
 */
export const MOVES = {
  jab: {
    name: 'jab', startup: 4, active: 3, recovery: 7,
    reach: 29, height: 'high', damage: 6, chip: 1, push: 45, lift: 0, stun: 0.15,
    hitstop: 4, limb: 'arm', trail: 0.25,
  },
  straight: {
    name: 'straight', startup: 7, active: 4, recovery: 12,
    reach: 37, height: 'mid', damage: 11, chip: 2, push: 75, lift: 0, stun: 0.24,
    hitstop: 6, limb: 'arm', trail: 0.45,
  },
  hook: {
    name: 'hook', startup: 10, active: 4, recovery: 16,
    reach: 34, height: 'high', damage: 16, chip: 3, push: 102, lift: 0, stun: 0.3,
    hitstop: 8, limb: 'arm', trail: 0.6,
  },
  uppercut: {
    name: 'uppercut', startup: 11, active: 5, recovery: 22,
    reach: 31, height: 'mid', damage: 14, chip: 3, push: 60, lift: 215, stun: 0.42,
    hitstop: 9, limb: 'arm', trail: 0.7,
  },
  lowKick: {
    name: 'lowKick', startup: 8, active: 4, recovery: 13,
    reach: 38, height: 'low', damage: 9, chip: 2, push: 65, lift: 0, stun: 0.22,
    hitstop: 5, limb: 'leg', trail: 0.35,
  },
  midKick: {
    name: 'midKick', startup: 9, active: 5, recovery: 16,
    reach: 46, height: 'mid', damage: 15, chip: 3, push: 108, lift: 0, stun: 0.3,
    hitstop: 8, limb: 'leg', trail: 0.55,
  },
  roundhouse: {
    name: 'roundhouse', startup: 14, active: 5, recovery: 24,
    reach: 52, height: 'high', damage: 22, chip: 4, push: 150, lift: 150, stun: 0.5,
    hitstop: 12, limb: 'leg', trail: 0.85,
  },
};

/** The order a button cycles through, so one key is still a real move list. */
export const MOVE_CHAIN = ['jab', 'straight', 'hook', 'uppercut', 'lowKick', 'midKick', 'roundhouse'];

/** Round rules: first to three rounds wins the match, 60 seconds a round. */
export const MATCH = {
  roundsToWin: 3,
  roundSeconds: 60,
  readySeconds: 1.9,
  endSeconds: 3.4,
  /** Health a fighter starts a round with; 120 gives a round room for ~8 clean hits. */
  maxHealth: 120,
  /** A juggle ends when the defender lands and this long passes with no new hit. */
  comboWindow: 1.1,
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
