// The match: two fighters, rounds, and a winner. A round ends on a knockout or on the round
// clock; the match ends when someone takes `roundsToWin` rounds. This file owns the rules, so
// the renderer only ever draws the state it is handed.

import { MATCH } from './config.js';
import { Fighter, separate } from './fighter.js';

export const PHASE = {
  ready: 'ready',     // "ROUND 1 / FIGHT" cards
  fight: 'fight',
  roundEnd: 'roundEnd',
  matchEnd: 'matchEnd',
};

export class Match {
  constructor({ p1Pad, p2IsCpu, cpuFactory }) {
    this.p1 = new Fighter({
      side: 'p1',
      name: 'P1',
      x: 340,
      facing: 1,
      controls: p1Pad,
      colors: { trim: '#57d9ff', deep: '#1b6f8c', skin: '#f2c9a0', accent: '#a8f0ff' },
    });
    this.p2 = new Fighter({
      side: 'p2',
      name: 'P2',
      x: 620,
      facing: -1,
      controls: null,
      colors: { trim: '#ff8a4c', deep: '#8c3f1b', skin: '#e8b48a', accent: '#ffd7a8' },
    });
    this.p2IsCpu = p2IsCpu;
    this.cpu = cpuFactory ? cpuFactory(this.p2) : null;
    this.reset();
  }

  reset() {
    this.phase = PHASE.ready;
    this.phaseTime = 0;
    this.round = 1;
    this.wins = { p1: 0, p2: 0 };
    this.clock = MATCH.roundSeconds;
    this.winner = null;          // 'p1' | 'p2' | 'draw'
    this.roundWinner = null;
    this.lastHit = null;         // { by, move, at } for the hit spark and the HUD
    this.events = [];
    this.newRound();
  }

  newRound() {
    this.p1.reset(340, 1);
    this.p2.reset(620, -1);
    this.cpu?.reset();
    this.clock = MATCH.roundSeconds;
    this.phase = PHASE.ready;
    this.phaseTime = 0;
    this.roundWinner = null;
    this.lastHit = null;
    this.events.length = 0;
  }

  get over() {
    return this.phase === PHASE.matchEnd;
  }

  /**
   * One fixed 1/60 step. `pads` is { p1, p2 } as the input layer read them this frame; when
   * player two is a CPU its pad comes from the CPU instead.
   */
  step(pads) {
    this.phaseTime += 1 / 60;

    if (this.phase === PHASE.ready) {
      // Fighters hold still for the round card, then the round starts.
      if (this.phaseTime >= MATCH.readySeconds) {
        this.phase = PHASE.fight;
        this.phaseTime = 0;
      }
      this.p1.step(this.still(), this.p2);
      this.p2.step(this.still(), this.p1);
      separate(this.p1, this.p2);
      return;
    }

    if (this.phase === PHASE.fight) {
      this.clock = Math.max(0, this.clock - 1 / 60);
      const p2Pad = this.p2IsCpu ? this.cpu.read(this.p1) : pads.p2;
      this.p1.step(this.resolveBack(pads.p1, this.p1, this.p2), this.p2);
      this.p2.step(this.resolveBack(p2Pad, this.p2, this.p1), this.p1);
      separate(this.p1, this.p2);
      this.resolveHits();
      if (this.p1.health <= 0 || this.p2.health <= 0) {
        this.endRound();
      } else if (this.clock <= 0) {
        this.endRound();
      }
      return;
    }

    // roundEnd / matchEnd: let the knockback and the KO fall play out, then advance.
    this.p1.step(this.still(), this.p2);
    this.p2.step(this.still(), this.p1);
    separate(this.p1, this.p2);

    if (this.phase === PHASE.roundEnd && this.phaseTime >= MATCH.endSeconds) {
      const needed = MATCH.roundsToWin;
      if (this.wins.p1 >= needed || this.wins.p2 >= needed) {
        this.phase = PHASE.matchEnd;
        this.phaseTime = 0;
        this.winner = this.wins.p1 > this.wins.p2 ? 'p1' : this.wins.p2 > this.wins.p1 ? 'p2' : 'draw';
      } else {
        this.round += 1;
        this.newRound();
      }
      return;
    }

    if (this.phase === PHASE.matchEnd && this.phaseTime >= MATCH.endSeconds) {
      this.winner = this.wins.p1 > this.wins.p2 ? 'p1' : this.wins.p2 > this.wins.p1 ? 'p2' : 'draw';
    }
  }

  /** A pad with nothing pressed, for the round card and the end cards. */
  still() {
    return { left: false, right: false, back: false, jump: false, down: false, attack: false };
  }

  /**
   * A player holds back to guard, but back is left for one side and right for the other. The
   * input layer reads "back" as the direction held, so resolve it against who is where.
   */
  resolveBack(pad, me, rival) {
    if (pad === null || pad === undefined) return this.still();
    const facing = rival.x >= me.x ? 1 : -1;
    const held = pad.back;
    const guards = held !== false && (facing === 1 ? held === 'left' : held === 'right');
    return {
      left: !!pad.left,
      right: !!pad.right,
      back: guards,
      jump: !!pad.jump,
      down: !!pad.down,
      attack: pad.attack ?? false,
    };
  }

  /**
   * Walk both hitboxes once. A move lands at most once per activation, and a guard absorbs it
   * for chip damage, which is what makes a blocked heavy worse than a landed jab.
   */
  resolveHits() {
    for (const [attacker, defender, attackerSide, defenderSide] of [
      [this.p1, this.p2, 'p1', 'p2'],
      [this.p2, this.p1, 'p2', 'p1'],
    ]) {
      if (attacker.hasHit) continue;
      const box = attacker.hitbox();
      if (box === null) continue;
      const body = defender.bounds();
      const overlapY = box.bottom < body.top && box.top > body.bottom;
      const overlapX = box.left < body.right && box.right > body.left;
      if (!overlapX || !overlapY) continue;

      attacker.hasHit = true;
      // A crouching defender ducks under a standing heavy, which is the reason to crouch.
      const ducksUnder = defender.crouching && box.spec.height > 0.66;
      if (ducksUnder) {
        this.events.push({ kind: 'whiff', by: attackerSide });
        continue;
      }
      const blocked = defender.blocking && !defender.airborne;
      defender.takeHit(box.spec, blocked, attacker.facing);
      this.events.push({
        kind: blocked ? 'block' : 'hit',
        by: attackerSide,
        move: box.spec.name,
        x: (box.left + box.right) / 2,
        y: (box.bottom + box.top) / 2,
      });
      this.lastHit = { by: attackerSide, move: box.spec.name, blocked, at: performance.now() };
    }
  }

  endRound() {
    const p1Out = this.p1.health <= 0;
    const p2Out = this.p2.health <= 0;
    if (p1Out && p2Out) this.roundWinner = 'draw';
    else if (p2Out) this.roundWinner = 'p1';
    else if (p1Out) this.roundWinner = 'p2';
    else this.roundWinner = this.p1.health === this.p2.health
      ? 'draw'
      : this.p1.health > this.p2.health ? 'p1' : 'p2';
    if (this.roundWinner === 'p1') this.wins.p1 += 1;
    if (this.roundWinner === 'p2') this.wins.p2 += 1;
    this.p1.step(this.still(), this.p2);
    this.p2.step(this.still(), this.p1);
    this.phase = PHASE.roundEnd;
    this.phaseTime = 0;
  }
}
