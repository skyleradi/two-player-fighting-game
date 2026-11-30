// Motion inputs: the layer that makes a special a decision instead of a fifth button.
//
// A fighting-game motion is a short history of directions plus a button, and it has to be
// forgiving in exactly the way an arcade is: the directions do not have to be strictly
// consecutive, the whole thing has to be recent, and a dash (6,6) must not be mistaken for the
// 6 inside a quarter-circle (2,3,6). That last rule is the one most home-made implementations get
// wrong, so this file keeps the buffer per player and resolves motions against it explicitly.
//
// Directions are numpad notation relative to the fighter's own facing: 6 is toward the opponent,
// 4 is away, 2 is down, 3 is down-forward, 8 is up. Storing them facing-relative means the same
// buffer works after a cross-up.

/** How many frames of history a motion may span. A quarter-circle is ~10 frames of input. */
export const MOTION_WINDOW = 16;

/** A direction is only recorded when it changes, so holding 6 is one entry, not 16. */
const DIRS = { 1: '1', 2: '2', 3: '3', 4: '4', 6: '6', 7: '7', 8: '8', 9: '9' };

/**
 * Read a pad into a facing-relative numpad direction, plus the buttons held.
 *
 * `facing` is +1 when the fighter looks right. Holding "toward the opponent" is always 6, which
 * is what lets a command list be written once for both sides.
 */
export function readDirection(pad, facing) {
  const fwd = pad.right && !pad.left ? 1 : pad.left && !pad.right ? -1 : 0;
  const toward = fwd === 0 ? 0 : fwd === facing ? 1 : -1;
  const down = pad.down ? 1 : 0;
  const up = pad.jump ? 1 : 0;

  if (up && toward === 1) return '9';
  if (up && toward === -1) return '7';
  if (up) return '8';
  if (down && toward === 1) return '3';
  if (down && toward === -1) return '1';
  if (down) return '2';
  if (toward === 1) return '6';
  if (toward === -1) return '4';
  return '5';
}

/**
 * The button a command list names: P is punch (the jab/straight button), K is kick (the low-kick
 * button), and the heavy button covers both. Each button maps to a plain move when no motion is
 * behind it, which is why a new player can still play the game without learning a single command.
 */
export function readButtons(pad) {
  if (!pad.attack) return [];
  const map = { jab: 'P', straight: 'P', lowKick: 'K', heavy: 'H' };
  return [map[pad.attack] ?? 'H'];
}

export class MotionBuffer {
  constructor() {
    this.history = [];      // [{ dir, frame }] oldest first, one entry per direction change
    this.frame = 0;
    this.lastDir = '5';
  }

  /** Push this frame's direction. Returns true when the direction just changed. */
  push(dir) {
    this.frame += 1;
    const changed = dir !== this.lastDir;
    if (changed) {
      this.history.push({ dir, frame: this.frame });
      if (this.history.length > 24) this.history.shift();
      this.lastDir = dir;
    }
    // Expire anything older than the window so a stale motion cannot be cashed in.
    const cutoff = this.frame - MOTION_WINDOW;
    while (this.history.length > 0 && this.history[0].frame < cutoff) this.history.shift();
    return changed;
  }

  /**
   * Does the buffer end in the given motion's directions, in order, within the window?
   *
   * Matching is subsequence-with-gaps rather than a strict run, because a real pad almost never
   * produces a clean 2,3,6: it produces 2,2,3,5,3,6 as the stick rolls. Gaps are allowed as long
   * as the FIRST matched direction is within the window, which `push` already enforces.
   */
  matches(motion) {
    const want = motion.split('');
    if (want.length === 0) return false;

    // Walk backwards from the newest entry, matching the motion backwards. This is what makes
    // "the buffer ENDS in this motion" true: a leftover 6 from an earlier dash cannot satisfy
    // the final 6 of a quarter-circle that never happened.
    let wi = want.length - 1;
    for (let i = this.history.length - 1; i >= 0 && wi >= 0; i--) {
      if (this.history[i].dir === want[wi]) wi -= 1;
    }
    return wi < 0;
  }

  /**
   * A dash: two forward entries close together, with at most a brief neutral between them.
   *
   * Needing two separate entries is what stops a held 6 from dashing forever, and what lets `66`
   * be told apart from the 6 that ends a quarter-circle. But a real double-tap always releases the
   * key, so the buffer holds 6,5,6 rather than 6,6 — the neutral must not break the dash. The
   * window is measured from the first 6, so a slow tap does not count.
   */
  dashed(within = 14) {
    const h = this.history;
    // Walk back from the newest entry to the nearest 6, then keep walking for an earlier 6.
    let lastIdx = -1;
    for (let i = h.length - 1; i >= 0; i--) { if (h[i].dir === '6') { lastIdx = i; break; } }
    if (lastIdx < 0) return false;
    // Anything other than neutral between the two taps means this was not a double tap.
    for (let i = lastIdx - 1; i >= 0; i--) {
      const d = h[i].dir;
      if (d === '6') return h[lastIdx].frame - h[i].frame <= within;
      if (d !== '5') return false;
    }
    return false;
  }

  clear() {
    this.history.length = 0;
    this.lastDir = '5';
  }
}

/**
 * Resolve the move a motion and a button produce, or null when no command matches.
 *
 * Order matters: the longest motion wins, so 623 (dragon punch) is tested before 236 (quarter
 * circle) and a 6,2,3 input does not accidentally fire the fireball. A super outranks everything.
 */
export function resolveCommand(commandList, buffer, buttons) {
  if (buttons.length === 0) return null;
  const wantsP = buttons.includes('P') || buttons.includes('H');
  const wantsK = buttons.includes('K') || buttons.includes('H');

  const candidates = commandList.filter((cmd) => {
    if (cmd.button === 'P' && !wantsP) return false;
    if (cmd.button === 'K' && !wantsK) return false;
    if (cmd.button === '' && buttons.length === 0) return false;
    return true;
  });

  // Longest motion first: 623 before 236 before 66.
  const ordered = [...candidates].sort((a, b) => b.motion.length - a.motion.length);

  for (const cmd of ordered) {
    if (cmd.motion === '66') {
      if (buffer.dashed()) return cmd.move;
      continue;
    }
    // Button-pair commands (1+2, 2+3) are named by their motion string and need no direction
    // history: they resolve on the two buttons alone, which readButtons reports as 'H'.
    if (/^[0-9]\+[0-9]$/.test(cmd.motion)) {
      if (buttons.includes('H')) return cmd.move;
      continue;
    }
    if (buffer.matches(cmd.motion)) return cmd.move;
  }
  return null;
}
