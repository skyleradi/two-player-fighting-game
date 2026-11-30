// The fighter: a state machine over (idle, walk, crouch, jump, attack, block, hitstun, ko).
//
// Two things here decide whether the game reads as a fighting game at all:
//   1. a move only reaches as far as its own hitbox, so spacing matters; and
//   2. after a move there is recovery the fighter cannot cancel, so a whiffed heavy is
//      punishable. Both are properties of this file, not of the drawing code.

import { PHYS, MOVES, FRAME, MATCH, STAGE } from './config.js';

const FACING = { right: 1, left: -1 };

/** Seconds a phase's frame count lasts, at the fixed 60 fps step. */
const seconds = (frames) => frames * FRAME;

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
    this.y = 0;               // height above the floor, 0 means standing on it
    this.vx = 0;
    this.vy = 0;
    this.facing = facing;
    this.state = 'idle';
    this.crouching = false;
    this.blocking = false;
    this.health = 100;
    this.stateTime = 0;
    this.move = null;
    this.moveTime = 0;
    this.hasHit = false;
    this.stunTime = 0;
    this.walkPhase = 0;
    this.lastInput = { attack: false, jump: false };
    this.flash = 0;
    this.hitFlash = 0;
  }

  get alive() {
    return this.health > 0;
  }

  get airborne() {
    return this.y > 0.5;
  }

  /** The body box used for pushing and for the opponent's hit test. */
  bounds() {
    const height = this.crouching ? 62 : 96;
    const width = 44;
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
    const low = body.bottom + body.height * (spec.height - 0.22);
    const high = body.bottom + body.height * (spec.height + 0.26);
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
    return this.state !== 'attack' && this.state !== 'hitstun' && this.state !== 'ko';
  }

  /**
   * Step one fixed frame. `input` is the pad's current reading; `rival` is the other fighter,
   * needed only to face the right way and to be pushed apart.
   */
  step(input, rival) {
    this.stateTime += FRAME;
    if (this.flash > 0) this.flash = Math.max(0, this.flash - FRAME * 4);
    if (this.hitFlash > 0) this.hitFlash = Math.max(0, this.hitFlash - FRAME * 3);

    if (this.state === 'ko') {
      this.vy -= PHYS.gravity * FRAME;
      this.y = Math.max(0, this.y + this.vy * FRAME);
      if (this.y === 0) this.vy = 0;
      return;
    }

    // Face the rival whenever there is nothing else to do, so a cross-up reads naturally.
    if (this.actionable && rival !== null) this.facing = rival.x >= this.x ? FACING.right : FACING.left;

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
    // A guard is only up when the fighter holds back or crouches: walking forward is exposed.
    this.blocking = this.crouching || (input.back && !this.airborne);

    if (!this.airborne) {
      const speed = input.back ? PHYS.backSpeed : PHYS.walkSpeed;
      const dir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
      // Walking backwards is the block walk: slower, and it faces the rival.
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
        // Standing attacks only: keeping the air clean means every whiff is punishable.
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

  /** Take a hit. `blocked` is decided by the attacker, who knows if the guard was up. */
  takeHit(spec, blocked, fromFacing) {
    const damage = blocked ? spec.chip : spec.damage;
    this.health = Math.max(0, this.health - damage);
    this.flash = blocked ? 0.35 : 1;
    if (blocked) {
      this.vx = -fromFacing * spec.push * 0.35;
      return;
    }
    this.hitFlash = 1;
    this.vx = -fromFacing * spec.push;
    if (spec.lift > 0) {
      this.vy = spec.lift;
      this.y = Math.max(this.y, 0.01);
    }
    if (this.health <= 0) {
      this.setState('ko');
      this.vx = -fromFacing * 180;
      this.vy = Math.max(this.vy, 120);
      return;
    }
    this.stunTime = spec.stun;
    this.move = null;
    this.moveTime = 0;
    this.setState('hitstun');
  }

  clampToStage() {
    if (this.x < STAGE.wallLeft) this.x = STAGE.wallLeft;
    if (this.x > STAGE.wallRight) this.x = STAGE.wallRight;
  }
}

/** Push two fighters apart so they cannot occupy the same spot. */
export function separate(a, b) {
  const gap = 44;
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
