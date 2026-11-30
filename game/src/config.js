// Every tunable number in one place, so the balance is readable without hunting through the sim.
// Distances are in stage pixels on a 960x540 canvas; times are in seconds.

export const STAGE = { width: 960, height: 540, floorY: 430, wallLeft: 40, wallRight: 920 };

/** Gravity while a fighter is off the floor, and how fast they stop on it. */
export const PHYS = {
  gravity: 2100,
  walkSpeed: 190,
  backSpeed: 140,
  jumpSpeed: 690,
  airDrag: 0.998,
  friction: 0.14,
  crouchScale: 0.62,
};

/**
 * The move table. Each move trades reach against recovery, which is the whole of the
 * match-up: the jab is fast and short, the heavy is long and punishable.
 *
 *   startup / active / recovery — frames at 60 fps, converted to seconds at load
 *   reach   — how far past the body edge the hitbox extends
 *   damage  — health removed on a clean hit
 *   chip    — health removed when the defender blocks
 *   push    — horizontal impulse applied to the defender
 *   lift    — upward impulse (a launcher opens a combo)
 *   stun    — how long the defender cannot act after being hit
 */
export const MOVES = {
  jab: {
    name: 'jab', startup: 3, active: 3, recovery: 6,
    reach: 52, height: 0.62, damage: 7, chip: 1, push: 95, lift: 0, stun: 0.16,
    limb: 'arm', sound: 'jab',
  },
  kick: {
    name: 'kick', startup: 6, active: 4, recovery: 11,
    reach: 78, height: 0.46, damage: 13, chip: 2, push: 175, lift: 0, stun: 0.26,
    limb: 'leg', sound: 'kick',
  },
  heavy: {
    name: 'heavy', startup: 11, active: 5, recovery: 18,
    reach: 96, height: 0.74, damage: 21, chip: 4, push: 260, lift: 210, stun: 0.34,
    limb: 'leg', sound: 'heavy',
  },
};

/** Round rules: first to two rounds wins the match, 60 seconds a round. */
export const MATCH = { roundsToWin: 2, roundSeconds: 60, readySeconds: 1.6, endSeconds: 3.2 };

export const COLORS = {
  p1: { trim: '#57d9ff', deep: '#1b6f8c', skin: '#f2c9a0', accent: '#a8f0ff' },
  p2: { trim: '#ff8a4c', deep: '#8c3f1b', skin: '#e8b48a', accent: '#ffd7a8' },
};

export const FRAME = 1 / 60;
