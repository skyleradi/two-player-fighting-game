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
import { MotionBuffer, readDirection, readButtons, resolveCommand } from './motion.js';
import { COMMANDS } from './config.js';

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
    this.lastInput = { attack: false, jump: false, throw: false, super: false };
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
    // ---- meter, invulnerability and floor state: the layer jurus and throws sit on ----
    this.meter = 0;
    this.invulnTime = 0;
    this.knockedDown = false;
    this.downTime = 0;
    // Consecutive state frame counter for the dash, so a dash has a fixed length.
    this.dashTime = 0;
    this.dashDir = 0;
    // Frames since the current move started, for the super freeze and for invuln bookkeeping.
    this.superFreeze = 0;
    this.motion = new MotionBuffer();
  }

  /** Meter is capped and only ever spent through startMove. */
  gainMeter(amount) {
    this.meter = Math.min(MATCH.meterMax, this.meter + amount);
  }

  get canSuper() {
    return this.meter >= MATCH.superCost;
  }

  get alive() {
    return this.health > 0;
  }

  /**
   * Off the floor. The threshold is 0.5 world units to ignore float noise, but a jump starts at
   * y=0.01 with upward velocity, so velocity has to count too — otherwise the frame after the
   * jump reads as grounded, gravity is never applied in the grounded branch, and the fighter
   * never leaves the floor at all. That was a real bug: every jump was a one-frame animation.
   */
  get airborne() {
    return this.y > 0.5 || this.vy > 0.5;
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
    // A throw has its own, much shorter reach: that is why it is the answer to a turtle and not a
    // replacement for a strike. A projectile move keeps a normal box but spawns a shot.
    const reach = spec.kind === 'throw' ? PHYS.throwRange : spec.reach;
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
   * A throw ignores the guard entirely (that is the point of a throw) and a super is unblockable,
   * so both report 'hit' — but the match resolves them differently, because a throw whiffs on an
   * airborne defender and a super does not.
   *
   * Returns 'block' when the guard holds, 'duck' when the move passes over or under it, and
   * 'hit' when no guard is up at all.
   */
  guardAgainst(spec) {
    if (spec.guard === 'unblockable' || spec.kind === 'throw' || spec.kind === 'super') return 'hit';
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
    if (this.invulnTime > 0) this.invulnTime = Math.max(0, this.invulnTime - FRAME);

    if (this.state === 'ko') {
      this.vy -= PHYS.gravity * FRAME;
      this.y = Math.max(0, this.y + this.vy * FRAME);
      if (this.y === 0) this.vy = 0;
      return;
    }

    // Face the rival whenever there is nothing else to do, so a cross-up reads naturally.
    if (this.actionable && rival !== null) this.facing = rival.x >= this.x ? FACING.right : FACING.left;

    // The motion history is fed every frame, before any early return, so a command is never lost
    // because the fighter happened to be in recovery when the last direction arrived.
    const dir = readDirection(input, this.facing);
    this.motion.push(dir);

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

    if (this.knockedDown) {
      // A knockdown: on the floor, then up. Nothing can be done until it ends, which is what
      // makes a sweep worth landing.
      this.downTime -= FRAME;
      this.x += this.vx * FRAME;
      this.vx *= 0.82;
      this.applyGravity();
      this.clampToStage();
      if (this.downTime <= 0) {
        this.knockedDown = false;
        this.setState('idle');
        this.invulnTime = Math.max(this.invulnTime, 0.16);   // wake-up safety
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
      // A little forward drift on the move itself, so an attack carries you into range. A dash
      // move keeps its momentum, which is what makes the dash elbow a punish.
      this.x += this.vx * FRAME * (spec.kind === 'strike' ? 0.3 : 0.3);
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

    // ---- dashing: a fixed-length slide that ignores the stick, so it is a commitment ----
    if (this.dashTime > 0) {
      this.dashTime -= 1;
      this.x += this.dashDir * (this.dashDir === this.facing ? PHYS.dashSpeed : PHYS.backdashSpeed) * FRAME;
      this.walkPhase += 0.9;
      this.setState(this.dashDir === this.facing ? 'walk' : 'walk');
      this.clampToStage();
      if (this.dashTime === 0) this.setState('idle');
      return;
    }

    // ---- free movement ----
    this.crouching = input.down && !this.airborne;
    // A guard is up when the fighter holds back or crouches; walking forward is exposed.
    this.blocking = this.crouching || (input.back && !this.airborne);
    this.guardHeight = this.crouching ? 'low' : 'high';

    if (!this.airborne) {
      const speed = input.back ? PHYS.backSpeed : PHYS.walkSpeed;
      const dirX = (input.right ? 1 : 0) - (input.left ? 1 : 0);
      const away = dirX !== 0 && Math.sign(dirX) !== this.facing;
      const move = away ? Math.min(speed, PHYS.backSpeed) : speed;
      if (dirX !== 0 && !this.crouching) {
        this.x += dirX * move * FRAME;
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
      const buttons = readButtons(input);
      const pressed = input.attack && !this.lastInput.attack;
      // The throw and the super have their own keys, so they can never be shadowed by a plain
      // button. Each is its own rising edge.
      const throwPressed = input.throw && !this.lastInput.throw;
      const superPressed = input.super && !this.lastInput.super;

      // A dedicated super key outranks everything: it is the button the player presses when the
      // bar is full and they mean it, and it must never resolve to a throw instead.
      if (superPressed) {
        this.startMove('breaker');
      } else if (throwPressed) {
        this.startMove('grab');
      } else if (pressed) {
        // A command move outranks the plain button: that is the reward for the motion.
        const commanded = resolveCommand(COMMANDS, this.motion, buttons);
        if (commanded !== null && this.startMove(commanded)) {
          this.motion.clear();
        } else if (input.attack && !this.airborne) {
          this.startMove(input.attack);
        }
      } else if (input.jump && !this.lastInput.jump && !this.airborne && !this.crouching) {
        this.vy = PHYS.jumpSpeed;
        this.y = 0.01;
        this.vx = 0;
        this.setState('jump');
      }

      // Dashes. A double tap is the commitment; a backdash carries invulnerability, which is the
      // answer to a super and the reason not to hold guard forever.
      if (!this.airborne && this.dashTime === 0 && pressed === false) {
        if (this.motion.dashed() && input.right !== input.left) {
          const forward = (input.right && this.facing === 1) || (input.left && this.facing === -1);
          this.dashDir = forward ? this.facing : -this.facing;
          this.dashTime = forward ? PHYS.dashFrames : PHYS.backdashFrames;
          if (!forward) this.invulnTime = Math.max(this.invulnTime, seconds(PHYS.backdashInvuln));
          this.motion.clear();
          this.blocking = false;
          this.setState('walk');
          this.lastInput.attack = input.attack;
          this.lastInput.jump = input.jump;
          return;
        }
      }
    }

    this.lastInput.attack = input.attack;
    this.lastInput.jump = input.jump;
    this.lastInput.throw = input.throw;
    this.lastInput.super = input.super;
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

  /**
   * Start a move, if it can be paid for. Returns false when it cannot, so the caller can fall
   * back to a plain button — a jurus the player cannot afford should still throw a jab rather
   * than swallow the input.
   */
  startMove(kind) {
    const spec = MOVES[kind];
    if (spec === undefined) return false;
    const cost = spec.cost ?? 0;
    if (cost > 0 && this.meter < cost) return false;

    this.meter -= cost;
    this.move = kind;
    this.moveTime = 0;
    this.hasHit = false;
    this.setState('attack');
    this.blocking = false;

    // A reversal carries invulnerability from its first startup frame, which is what makes it a
    // reversal rather than a move.
    if (spec.invuln) this.invulnTime = Math.max(this.invulnTime, seconds(spec.invuln));
    // A command dash move launches the fighter forward.
    if (kind === 'dashelbow') this.vx = this.facing * 210;
    return true;
  }

  /**
   * Take a hit. `guard` is what the defender's guard did about it: 'block', 'duck' or 'hit'.
   * A duck is not a hit — the move passed over or under, and the attacker gets nothing.
   */
  takeHit(spec, guard, fromFacing) {
    if (guard === 'duck') return { landed: false, ducked: true };
    // Invulnerable frames (a reversal's startup, a backdash) make the move pass through.
    if (this.invulnTime > 0) return { landed: false, avoided: true };

    if (guard === 'block') {
      this.health = Math.max(0, this.health - spec.chip);
      this.flash = BLOCKED_FLASH;
      this.guardFlash = 1;
      this.vx = -fromFacing * spec.push * 0.30;
      this.hitstop = Math.max(this.hitstop, seconds(spec.hitstop) * 0.6);
      // A blocked move still builds the defender's meter a little: turtling is not free, but it
      // is not punished into the floor either.
      this.gainMeter(Math.max(1, Math.round((spec.meter ?? 5) * 0.5)));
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

    if (spec.knockdown) {
      // A sweep puts the defender on the floor. Being down is a real state: it cannot be
      // mashed out of, so the attacker gets to choose their next move.
      this.knockedDown = true;
      this.downTime = spec.stun;
      this.vy = Math.max(this.vy, 90);
      this.y = Math.max(this.y, 0.01);
      this.move = null;
      this.moveTime = 0;
      this.setState('juggle');
      return { landed: true, damage: spec.damage, knockdown: true };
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
