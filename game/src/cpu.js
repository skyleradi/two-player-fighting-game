// A readable CPU opponent for player two, so the game can be played solo and so the screenshots
// can show a real exchange of blows.
//
// It is deliberately beatable in a specific way: it likes to hold a standing guard, and a
// standing guard loses to a low kick. It also ducks into crouching guard when it expects a high
// move, and a crouching guard loses to a mid. So the CPU is not a wall to mash against, it is a
// read to learn — which is the same thing a real opponent is.

import { PHYS, MOVES } from './config.js';

const THINK = 0.10;

export class Cpu {
  constructor(fighter) {
    this.fighter = fighter;
    this.timer = 0;
    this.plan = 'approach';
    this.hold = { jab: 0, straight: 0, lowKick: 0, heavy: 0 };
    this.lastPlan = 'approach';
    this.reactionBias = 0.55;
  }

  reset() {
    this.timer = 0;
    this.plan = 'approach';
    this.lastPlan = 'approach';
    this.hold = { jab: 0, straight: 0, lowKick: 0, heavy: 0 };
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
    const rivalThreat = rival.state === 'attack' && rivalSpec !== null
      && rival.moveTime < (rivalSpec.startup + rivalSpec.active) / 60;

    if (this.timer <= 0) {
      this.timer = THINK;
      const roll = Math.random();
      if (rivalRecovering && gap < 48) {
        // Punish the recovery: the longer the move it whiffed, the harder the answer.
        this.plan = rivalSpec.name === 'roundhouse' ? 'punishBig' : 'punish';
      } else if (rivalThreat && gap < 45 && roll < this.reactionBias) {
        // Guard the incoming move, choosing the height that actually stops it.
        this.plan = rivalSpec.height === 'low' ? 'guardLow'
          : rivalSpec.height === 'high' ? 'duckHigh' : 'guardHigh';
      } else if (gap > 62) this.plan = 'approach';
      else if (gap < 28) this.plan = roll < 0.45 ? 'space' : 'attack';
      else this.plan = roll < aggression ? 'attack' : (roll < 0.82 ? 'guardHigh' : 'guardLow');
    }

    const away = rival.x > me.x ? 'left' : 'right';
    const toward = rival.x > me.x ? 'right' : 'left';

    switch (this.plan) {
      case 'guardHigh':
        // Standing guard: stops high and mid, loses to a low.
        pad[away] = true;
        pad.back = away;
        break;

      case 'guardLow':
        // Crouching guard: stops low and mid, loses to a high.
        pad.down = true;
        break;

      case 'duckHigh':
        // Crouch without the guard bit set reads as a crouch; the guard still comes from `down`.
        pad.down = true;
        break;

      case 'space':
        pad[away] = true;
        if (Math.random() < 0.02) pad.jump = true;
        break;

      case 'approach':
        pad[toward] = true;
        if (gap > 84 && Math.random() < 0.03) pad.jump = true;
        break;

      case 'punishBig':
        pad.attack = gap > 42 ? 'roundhouse' : 'uppercut';
        break;

      case 'punish':
        pad.attack = gap > 36 ? 'straight' : 'jab';
        break;

      default:
        // Attack: pick a move whose reach and height actually fit the gap, and mix in lows so
        // a player who only holds standing guard gets opened up.
        if (gap > 49) pad.attack = Math.random() < 0.5 ? 'midKick' : 'roundhouse';
        else if (gap > 38) pad.attack = Math.random() < 0.4 ? 'lowKick' : 'straight';
        else if (gap > 30) pad.attack = Math.random() < 0.5 ? 'lowKick' : 'jab';
        else pad.attack = Math.random() < 0.35 ? 'uppercut' : 'jab';
        break;
    }

    this.lastPlan = this.plan;
    return pad;
  }
}
