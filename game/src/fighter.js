// The fighter: a state machine over (idle, walk, crouch, jump, attack, blockstun, hitstun,
// juggle, ko).
//
// Three things here decide whether the game reads as a fighting game at all:
//   1. a move only reaches as far as its own hitbox, so spacing matters;
//   2. after a move there is recovery the fighter cannot cancel, so a whiffed roundhouse is
//      punishable; and
//   3. a guard has a HEIGHT. Standing guard stops high and mid, crouching guard stops mid and
//      low, and a high move whiffs over a crouching guard entirely. That triangle is why
//      guarding is a read instead of a held button.
//
// All of it is properties of this file. The renderer only ever draws the state it is handed.

import { PHYS, MOVES, FRAME, MATCH, STAGE, seconds } from './config.js';

const FACING = { right: 1, left: -1 };

/** Guard flash strength when a hit is absorbed, named so the colour has one home. */
const BLOCKED_FLASH = 0.42;

/** How long a fighter is frozen on impact, in seconds, from the move's own hitstop frames. */
export const hitstopSeconds = (spec) => seconds(spec.hitstop);

export class Fighter {
  constructor({ side, x, facing, controls, colors, name }) {
    this.side = side;
    this.name = name;
    this.colors = colors;
    this.controls = controls;
    this.spawnX = x;
    this.spawnFacing = facing;
    this.reset(x, facing);
  }

  reset(x = this.spawnX, facing = this.spawnFacing) {
    this.x = x;
    this.y = 0;                 // height above the floor; 0 means standing on it
    this.vx = 0;
    this.vy = 0;
    this.facing = facing;
    this.state = 'idle';
    this.crouching = false;
    this.blocking = false;
    this.health = MATCH.maxHealth;
    this.maxHealth = MATCH.maxHealth;
    this.stateTime = 0;
    this.move = null;
    this.moveTime = 0;
    this.hasHit = false;
    this.stunTime = 0;
    this.walkPhase = 0;
    this.lastInput = { attack: false, jump: false };
    this.flash = 0;
    this.hitFlash = 0;
    // Impact freeze, shared by both fighters: whoever is hit stops the world for a few frames.
    this.hitstop = 0;
    // Juggle bookkeeping. `airborneHits` is how many times this fighter has been hit while off
    // the floor in the current sequence; the match reads it to score a combo.
    this.airborneHits = 0;
    this.comboResetAt = 0;
    // Set when a guard absorbed a move, so the renderer can flash the right half of the body.
    this.guardFlash = 0;
    this.guardHeight = 'mid';
    // Damage taken this sequence, for the combo counter and the damage readout.
    this.lastDamage = 0;
  }

  get alive() {
    return this.health > 0;
  }

  get airborne() {
    return this.y > 0.5;
  }

  /** The body box used for pushing and for the opponent's hit test. */
  bounds() {
    // World units, and they describe the SAME body the renderer draws: the standing figure is
    // 98 tall from the soles to the top of the head, 27 wide at the shoulders, 36 tall crouched.
    // Keeping the hitbox and the drawing on one number is what makes a whiffed move read as a
    // whiff: if the box is half the figure, a jab that visibly touches nothing still connects.
    const height = this.crouching ? 68 : 98;
    const width = 27;
    return {
      left: this.x - width / 2,
      right: this.x + width / 2,
      bottom: this.y,
      top: this.y + height,
      width,
      height,
    };
  }

  /** The box a move puts out in front of the fighter, or null when nothing is out. */
  hitbox() {
    if (this.move === null) return null;
    const spec = MOVES[this.move];
    const { startup, active } = spec;
    if (this.moveTime < seconds(startup) || this.moveTime >= seconds(startup + active)) return null;
    const body = this.bounds();
    const reach = spec.reach;
    // A low move sweeps at the shins, a high move at the head. The band is what the guard reads.
    const band = spec.height === 'low' ? [0.04, 0.34]
      : spec.height === 'high' ? [0.62, 0.98]
        : [0.30, 0.72];
    const low = body.bottom + body.height * band[0];
    const high = body.bottom + body.height * band[1];
    const near = this.facing === 1 ? body.right - 6 : body.left - reach + 6;
    const far = this.facing === 1 ? body.right + reach : body.left + 6;
    return {
      left: Math.min(near, far),
      right: Math.max(near, far),
      top: high,
      bottom: low,
      spec,
    };
  }

  /** Free to start a new action. */
  get actionable() {
    return this.state !== 'attack' && this.state !== 'hitstun' && this.state !== 'ko'
      && this.state !== 'juggle';
  }

  /**
   * Does this fighter's current guard stop `spec`?
   *
   *   standing guard — stops high and mid; a low move goes under it
   *   crouching guard — stops low and mid; a high move goes over it
   *
   * Returns 'block' when the guard holds, 'duck' when the move passes over or under it, and
   * 'hit' when no guard is up at all.
   */
  guardAgainst(spec) {
    if (!this.blocking || this.airborne) return 'hit';
    const crouched = this.crouching;
    if (spec.height === 'high') return crouched ? 'duck' : 'block';
    if (spec.height === 'low') return crouched ? 'block' : 'hit';
    return 'block';                       // mid beats both guards
  }

  /**
   * Step one fixed frame. `input` is the pad's current reading; `rival` is the other fighter,
   * needed only to face the right way and to be pushed apart.
   */
  step(input, rival) {
    // Impact freeze: nobody moves, nothing decays. This is the whole difference between a hit
    // that lands and a hit that connects.
    if (this.hitstop > 0) {
      this.hitstop = Math.max(0, this.hitstop - FRAME);
      return;
    }

    this.stateTime += FRAME;
    if (this.flash > 0) this.flash = Math.max(0, this.flash - FRAME * 4);
    if (this.hitFlash > 0) this.hitFlash = Math.max(0, this.hitFlash - FRAME * 3);
    if (this.guardFlash > 0) this.guardFlash = Math.max(0, this.guardFlash - FRAME * 5);

    if (this.state === 'ko') {
      this.vy -= PHYS.gravity * FRAME;
      this.y = Math.max(0, this.y + this.vy * FRAME);
      if (this.y === 0) this.vy = 0;
      return;
    }

    // Face the rival whenever there is nothing else to do, so a cross-up reads naturally.
    if (this.actionable && rival !== null) this.facing = rival.x >= this.x ? FACING.right : FACING.left;

    if (this.state === 'juggle') {
      // A juggled fighter is airborne and helpless until they land.
      this.stunTime -= FRAME;
      this.x += this.vx * FRAME;
      this.vx *= 0.985;
      this.applyGravity();
      this.clampToStage();
      if (!this.airborne && this.vy === 0) {
        this.setState('idle');
        this.airborneHits = 0;
      }
      return;
    }

    if (this.state === 'hitstun') {
      this.stunTime -= FRAME;
      this.x += this.vx * FRAME;
      this.vx *= 0.86;
      this.applyGravity();
      if (this.stunTime <= 0 && !this.airborne) this.setState('idle');
      this.clampToStage();
      return;
    }

    if (this.state === 'attack') {
      this.moveTime += FRAME;
      const spec = MOVES[this.move];
      const total = seconds(spec.startup + spec.active + spec.recovery);
      // A little forward drift on the move itself, so an attack carries you into range.
      this.x += this.vx * FRAME * 0.3;
      this.vx *= 0.82;
      this.applyGravity();
      if (this.moveTime >= total) {
        this.move = null;
        this.moveTime = 0;
        this.setState('idle');
      }
      this.clampToStage();
      return;
    }

    // ---- free movement ----
    this.crouching = input.down && !this.airborne;
    // A guard is up when the fighter holds back or crouches; walking forward is exposed.
    this.blocking = this.crouching || (input.back && !this.airborne);
    this.guardHeight = this.crouching ? 'low' : 'high';

    if (!this.airborne) {
      const speed = input.back ? PHYS.backSpeed : PHYS.walkSpeed;
      const dir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
      const away = dir !== 0 && Math.sign(dir) !== this.facing;
      const move = away ? Math.min(speed, PHYS.backSpeed) : speed;
      if (dir !== 0 && !this.crouching) {
        this.x += dir * move * FRAME;
        this.walkPhase += Math.abs(move) * FRAME * 0.05;
        this.setState('walk');
      } else if (this.crouching) {
        this.setState('crouch');
      } else {
        this.setState('idle');
      }
      this.vx = 0;
    } else {
      this.x += this.vx * FRAME;
      this.vx *= PHYS.airDrag;
      this.applyGravity();
      this.setState('jump');
    }

    // Attacks and jumps start only from a free state, and a held button does not repeat.
    if (this.actionable) {
      if (input.attack && !this.lastInput.attack && !this.airborne) {
        this.startMove(input.attack);
      } else if (input.jump && !this.lastInput.jump && !this.airborne && !this.crouching) {
        this.vy = PHYS.jumpSpeed;
        this.y = 0.01;
        this.vx = 0;
        this.setState('jump');
      }
    }

    this.lastInput.attack = input.attack;
    this.lastInput.jump = input.jump;
    this.clampToStage();
  }

  applyGravity() {
    if (this.y > 0 || this.vy > 0) {
      this.vy -= PHYS.gravity * FRAME;
      this.y += this.vy * FRAME;
      if (this.y <= 0) {
        this.y = 0;
        this.vy = 0;
      }
    }
  }

  setState(next) {
    if (this.state === next) return;
    this.state = next;
    this.stateTime = 0;
  }

  startMove(kind) {
    const spec = MOVES[kind];
    if (spec === undefined) return;
    this.move = kind;
    this.moveTime = 0;
    this.hasHit = false;
    this.setState('attack');
    this.blocking = false;
  }

  /**
   * Take a hit. `guard` is what the defender's guard did about it: 'block', 'duck' or 'hit'.
   * A duck is not a hit — the move passed over or under, and the attacker gets nothing.
   */
  takeHit(spec, guard, fromFacing) {
    if (guard === 'duck') return { landed: false, ducked: true };

    if (guard === 'block') {
      this.health = Math.max(0, this.health - spec.chip);
      this.flash = BLOCKED_FLASH;
      this.guardFlash = 1;
      this.vx = -fromFacing * spec.push * 0.30;
      this.hitstop = Math.max(this.hitstop, seconds(spec.hitstop) * 0.6);
      return { landed: false, blocked: true, chip: spec.chip };
    }

    // Clean hit.
    this.health = Math.max(0, this.health - spec.damage);
    this.lastDamage = spec.damage;
    this.hitFlash = 1;
    this.flash = 1;
    this.vx = -fromFacing * spec.push;
    this.hitstop = Math.max(this.hitstop, seconds(spec.hitstop));

    if (this.health <= 0) {
      this.setState('ko');
      this.vx = -fromFacing * 210;
      this.vy = Math.max(this.vy, 150);
      this.y = Math.max(this.y, 0.01);
      return { landed: true, damage: spec.damage, ko: true };
    }

    if (spec.lift > 0) {
      // A launcher puts the defender in the air, where further hits are a juggle.
      this.vy = spec.lift;
      this.y = Math.max(this.y, 0.01);
      this.stunTime = spec.stun;
      this.airborneHits += 1;
      this.move = null;
      this.moveTime = 0;
      this.setState('juggle');
      return { landed: true, damage: spec.damage, launched: true };
    }

    if (this.airborne) {
      // Already in the air: keep them there a moment longer, which is a juggle.
      this.airborneHits += 1;
      this.stunTime = spec.stun;
      this.vy = Math.max(this.vy * 0.4, 120);
      this.setState('juggle');
      return { landed: true, damage: spec.damage, juggled: true };
    }

    this.stunTime = spec.stun;
    this.move = null;
    this.moveTime = 0;
    this.setState('hitstun');
    return { landed: true, damage: spec.damage };
  }

  clampToStage() {
    if (this.x < STAGE.wallLeft) this.x = STAGE.wallLeft;
    if (this.x > STAGE.wallRight) this.x = STAGE.wallRight;
  }
}

// A named constant so the flash colour is not a magic number in two places.
const blockedFlash = 0.42;

/** Push two fighters apart so they cannot occupy the same spot. */
export function separate(a, b) {
  const gap = 22;
  const dx = b.x - a.x;
  const dist = Math.abs(dx);
  if (dist >= gap) return;
  const push = (gap - dist) / 2;
  const dir = dx >= 0 ? 1 : -1;
  a.x -= dir * push;
  b.x += dir * push;
  a.clampToStage();
  b.clampToStage();
}
