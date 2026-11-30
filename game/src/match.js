// The match: two fighters, rounds, and a winner. A round ends on a knockout or on the round
// clock; the match ends when someone takes `roundsToWin` rounds. This file owns the rules, so
// the renderer only ever draws the state it is handed.
//
// It also owns the things a fighting game is felt through rather than read: the combo counter,
// the impact freeze, and the sound cues. Each is emitted as an event so presentation stays out
// of the simulation.

import { MATCH, seconds } from './config.js';
import { Fighter, separate, hitstopSeconds } from './fighter.js';

export const PHASE = {
  ready: 'ready',     // "ROUND 1 / FIGHT" cards
  fight: 'fight',
  roundEnd: 'roundEnd',
  matchEnd: 'matchEnd',
};

export class Match {
  constructor({ p1Pad, p2IsCpu, cpuFactory }) {
    this.p1 = new Fighter({
      side: 'p1', name: 'KAZE', x: 180, facing: 1, controls: p1Pad,
      colors: { trim: '#3fd2ff', deep: '#0d4a63', skin: '#f0c39a', accent: '#b6f3ff',
        hair: '#1a2233', cloth: '#16324a', glove: '#2a8fb8', boot: '#0f2739' },
    });
    this.p2 = new Fighter({
      side: 'p2', name: 'RAZE', x: 300, facing: -1, controls: null,
      colors: { trim: '#ff5f3d', deep: '#6d1f0d', skin: '#dfa878', accent: '#ffc9a3',
        hair: '#2a1208', cloth: '#5c1d10', glove: '#c44226', boot: '#3a1208' },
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
    this.lastHit = null;
    this.events = [];
    this.combo = { side: null, count: 0, damage: 0, at: 0 };
    this.announce = null;        // { text, sub, at, kind } for the renderer's banner
    this.shake = 0;
    this.freeze = 0;        // super freeze: the world holds while a super lands
    this.newRound();
  }

  newRound() {
    this.p1.reset(180, 1);
    this.p2.reset(300, -1);
    this.cpu?.reset();
    this.clock = MATCH.roundSeconds;
    this.phase = PHASE.ready;
    this.phaseTime = 0;
    this.roundWinner = null;
    this.lastHit = null;
    this.events.length = 0;
    this.combo = { side: null, count: 0, damage: 0, at: 0 };
    this.shake = 0;
    this.freeze = 0;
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
    if (this.shake > 0) this.shake = Math.max(0, this.shake - 1 / 60 * 2.4);

    // The combo counter expires on its own clock, so a juggle that ends reads as finished even
    // if the second hit never came.
    if (this.combo.count > 0 && this.phaseTime - this.combo.at > MATCH.comboWindow) {
      this.combo = { side: null, count: 0, damage: 0, at: 0 };
    }
    if (this.phase === PHASE.ready) {
      if (this.phaseTime >= MATCH.readySeconds) {
        this.phase = PHASE.fight;
        this.phaseTime = 0;
        this.events.push({ kind: 'announce', text: 'FIGHT', weight: 'big' });
      }
      this.p1.step(this.still(), this.p2);
      this.p2.step(this.still(), this.p1);
      separate(this.p1, this.p2);
      return;
    }

    if (this.phase === PHASE.fight) {
      // A super freeze holds the world: the clock stops and neither fighter acts, so the moment
      // reads as a super and not as another poke. It ends on its own timer.
      if (this.freeze > 0) {
        this.freeze = Math.max(0, this.freeze - 1 / 60);
        this.p1.step(this.still(), this.p2);
        this.p2.step(this.still(), this.p1);
        separate(this.p1, this.p2);
        return;
      }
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
  }

  /** A pad with nothing pressed, for the round card and the end cards. */
  still() {
    return {
      left: false, right: false, back: false, jump: false, down: false,
      attack: false, throw: false, super: false,
    };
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
      // These must be carried through: rebuilding the pad and forgetting a button silently
      // disables it, which is how the super key was dead for a while without any error.
      throw: !!pad.throw,
      super: !!pad.super,
    };
  }

  /**
   * Walk both hitboxes once. A move lands at most once per activation, and the defender's guard
   * is asked what it does about that move's HEIGHT — which is the whole guard game.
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
      const guard = defender.guardAgainst(box.spec);

      // A throw whiffs on an airborne defender and on a backdash, and the whiff IS the punish:
      // the attacker is left in recovery while the defender lands. A super never whiffs.
      if (box.spec.kind === 'throw' && (defender.airborne || defender.invulnTime > 0)) {
        this.events.push({ kind: 'throwWhiff', by: attackerSide, move: 'grab' });
        attacker.moveTime = Math.max(attacker.moveTime,
          seconds(box.spec.startup + box.spec.active + box.spec.recovery) - 0.001);
        continue;
      }

      // A duck is a whiff that still cost the attacker their recovery. Emit it so the HUD can
      // say "DUCKED" and the player learns the guard triangle exists.
      if (guard === 'duck') {
        this.events.push({ kind: 'duck', by: attackerSide, move: box.spec.name });
        this.heldHitFreeze(attacker, defender, box.spec, 0.4);
        continue;
      }

      const result = defender.takeHit(box.spec, guard, attacker.facing);
      this.heldHitFreeze(attacker, defender, box.spec, guard === 'block' ? 0.55 : 1);

      const x = (box.left + box.right) / 2;
      const y = (box.bottom + box.top) / 2;

      // Invulnerable frames made it pass through: the attacker gets nothing, not even meter.
      if (result.avoided) {
        this.events.push({ kind: 'avoid', by: defenderSide, move: box.spec.name, x, y });
        continue;
      }

      if (result.blocked) {
        this.events.push({
          kind: 'block', by: attackerSide, move: box.spec.name,
          height: box.spec.height, x, y, chip: result.chip,
        });
        this.combo = { side: null, count: 0, damage: 0, at: 0 };
        continue;
      }

      // A clean hit pays the attacker meter. This is the loop that makes jurus earnable: you
      // cannot open a round with a super, you have to fight your way to it.
      attacker.gainMeter(box.spec.meter ?? 0);

      // A clean hit extends the combo for the attacker.
      const sameSide = this.combo.side === attackerSide;
      const count = sameSide ? this.combo.count + 1 : 1;
      const damage = sameSide ? this.combo.damage + result.damage : result.damage;
      this.combo = { side: attackerSide, count, damage, at: this.phaseTime };

      this.events.push({
        kind: 'hit', by: attackerSide, move: box.spec.name,
        height: box.spec.height, x, y,
        damage: result.damage, combo: count, launched: !!result.launched,
        juggled: !!result.juggled, ko: !!result.ko,
        knockdown: !!result.knockdown, super: box.spec.kind === 'super',
        throw: box.spec.kind === 'throw',
      });

      // A super is a moment, not a poke: hold the world so the hit is read.
      if (box.spec.kind === 'super') this.freeze = Math.max(this.freeze, MATCH.superFreezeSeconds);
      this.shake = Math.min(1, 0.25 + box.spec.damage / 26);
      this.lastHit = { by: attackerSide, move: box.spec.name, blocked: false, at: this.phaseTime };

      if (result.ko) {
        this.events.push({ kind: 'ko', by: attackerSide, x, y });
      }
    }
  }

  /**
   * Impact freeze. Both fighters stop for the move's hitstop so the contact reads as a moment
   * rather than a frame that went past. Scaled so a blocked hit freezes less than a clean one.
   */
  heldHitFreeze(attacker, defender, spec, scale) {
    const freeze = hitstopSeconds(spec) * scale;
    attacker.hitstop = Math.max(attacker.hitstop, freeze);
    defender.hitstop = Math.max(defender.hitstop, freeze);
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
    this.combo = { side: null, count: 0, damage: 0, at: 0 };
    this.p1.step(this.still(), this.p2);
    this.p2.step(this.still(), this.p1);
    this.phase = PHASE.roundEnd;
    this.phaseTime = 0;
  }
}
