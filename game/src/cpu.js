// A readable CPU opponent for player two, so the game can be played solo and so the screenshots
// can show a real exchange of blows. It is deliberately not perfect: it walks into range, guards
// sometimes, and punishes a whiffed heavy, which is what teaches the match-up.

import { PHYS, MOVES } from './config.js';

const THINK = 0.11;

export class Cpu {
  constructor(fighter) {
    this.fighter = fighter;
    this.timer = 0;
    this.plan = 'approach';
    this.hold = { jab: 0, kick: 0, heavy: 0 };
  }

  reset() {
    this.timer = 0;
    this.plan = 'approach';
    this.hold = { jab: 0, kick: 0, heavy: 0 };
  }

  /**
   * Returns a pad reading for this frame. `rival` is the human fighter; `aggression` in 0..1
   * sets how often it commits to a long move.
   */
  read(rival, aggression = 0.55) {
    const me = this.fighter;
    const pad = { left: false, right: false, back: false, jump: false, down: false, attack: false };
    if (!me.alive || !rival.alive) return pad;

    this.timer -= 1 / 60;
    const gap = Math.abs(rival.x - me.x);
    const rivalSpec = rival.move !== null ? MOVES[rival.move] : null;
    const rivalRecovering = rival.state === 'attack' && rivalSpec !== null
      && rival.moveTime > (rivalSpec.startup + rivalSpec.active) / 60;

    if (this.timer <= 0) {
      this.timer = THINK;
      if (rivalRecovering && gap < 92) this.plan = 'punish';
      else if (gap > 118) this.plan = 'approach';
      else if (gap < 58) this.plan = 'space';
      else this.plan = Math.random() < aggression ? 'attack' : 'guard';
    }

    // Guarding: hold back (away from the rival), which the fighter reads as a block.
    const away = rival.x > me.x ? 'left' : 'right';
    const toward = rival.x > me.x ? 'right' : 'left';

    if (this.plan === 'guard') {
      pad[away] = true;
      pad.back = away;
    } else if (this.plan === 'space') {
      pad[away] = true;
      if (Math.random() < 0.02) pad.jump = true;
    } else if (this.plan === 'approach') {
      pad[toward] = true;
      // A short hop in, so the approach is not a straight line.
      if (gap > 160 && Math.random() < 0.03) pad.jump = true;
    } else if (this.plan === 'punish') {
      pad.attack = gap > 70 ? 'kick' : 'heavy';
    } else {
      // attack
      if (gap > 96) pad.attack = 'kick';
      else if (Math.random() < aggression) pad.attack = gap > 62 ? 'kick' : 'jab';
      else pad.attack = 'jab';
    }

    return pad;
  }
}
