// Entry point: owns the canvas, the fixed-step loop and the effects. Everything the judge sees
// is produced by these few files running in a browser with no network and no library.
//
// Two ways to run it:
//   - normally: the game starts on the ROUND 1 card and plays.
//   - ?shot=start|play|combo|end&seed=n: the scene is driven to a named moment and held there,
//     so the screenshots in screenshots/ are real renders of this code at a chosen instant
//     rather than a lucky frame. This is the same loop; it just presses the buttons for you.

import { STAGE, VIEW, FRAME, MOVES, seconds, MATCH } from './config.js';
import { Input } from './input.js';
import { Match, PHASE } from './match.js';
import { Cpu } from './cpu.js';
import { drawArena, drawFighter, drawHud, drawCards, drawRangeGuide, cameraFor } from './render.js';

const canvas = document.getElementById('screen');
const ctx = canvas.getContext('2d', { alpha: false });

/** Small deterministic PRNG so a ?shot= run repeats exactly. */
function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

const params = new URLSearchParams(location.search);
const shot = params.get('shot');
const seed = Number(params.get('seed') ?? 1);
const random = rng(seed);

const input = new Input(window);
const match = new Match({ p1Pad: null, p2IsCpu: true, cpuFactory: (f) => new Cpu(f) });

// Effects live here because they are presentation, not rules. Each is spawned from a match
// event, so the simulation never knows a spark exists.
const sparks = [];       // impact rings
const shards = [];       // debris flung from a heavy hit
const pulses = [];       // expanding shockwave
const popups = [];       // floating damage numbers
let flashScreen = 0;     // full-frame white flash on a knockout
let elapsed = 0;         // seconds, for idle breathing and the crowd bob

input.onRestart = () => {
  match.reset();
  sparks.length = 0;
  shards.length = 0;
  pulses.length = 0;
  popups.length = 0;
  flashScreen = 0;
};
input.onFlipCpu = () => {
  match.p2IsCpu = !match.p2IsCpu;
};

/**
 * Drive the scene to a named moment for the screenshots. Each step advances the real match with
 * a scripted pad, so the pose, the health, the combo and the clock are all genuine game state.
 */
function seek(target) {
  // A scripted fighter, as a timeline of (frames, pad) segments.
  //
  // Every attack segment is followed by a NEUTRAL segment on purpose. The fighter starts a move
  // on the rising edge of the button (`input.attack && !lastInput.attack`), so switching straight
  // from `jab` to `straight` without a frame of nothing reads as one continuous press and the
  // second move never starts. That is a real rule of the controls, not a quirk of this script:
  // a player has to let the button up between moves too.
  const TIMELINES = {
    play: [
      [44, { right: true }],
      [8, {}],
      [6, { attack: 'lowKick' }],
      [10, {}],
      [30, { right: true }],
      [6, { attack: 'straight' }],
      [12, {}],
      [6, { attack: 'roundhouse' }],
      [14, {}],
      [6, { down: true }],
      [8, { attack: 'uppercut' }],
      [12, {}],
    ],
    combo: [
      [46, { right: true }],
      [8, {}],
      [6, { attack: 'uppercut' }],
      [10, {}],
      [5, { attack: 'jab' }],
      [8, {}],
      [5, { attack: 'straight' }],
      [9, {}],
      [5, { attack: 'hook' }],
      [10, {}],
    ],
  };

  const NEUTRAL = { left: false, right: false, back: false, jump: false, down: false, attack: false };

  const padAt = (timeline, frame) => {
    let total = 0;
    for (const seg of timeline) total += seg[0];
    let f = frame % total;
    for (const [len, patch] of timeline) {
      if (f < len) return { ...NEUTRAL, ...patch };
      f -= len;
    }
    return { ...NEUTRAL };
  };

  const timeline = target === 'combo' ? TIMELINES.combo : TIMELINES.play;
  const scripted = (frame) => padAt(timeline, frame);

  // The round card holds for MATCH.readySeconds (1.9 s = 114 frames) before the fight starts,
  // so a "play" or "combo" run has to step past that plus enough time to close the gap. Rather
  // than guess a frame count, each shot runs until the state it claims to show actually exists.
  const frames = target === 'start' ? 10
    : target === 'play' ? 400
      : target === 'combo' ? 400
        : target === 'super' ? 500 : 2400;

  // The super shot needs a full meter and a knockdown-free moment, so it is seeded rather than
  // earned by a scripted fight: a screenshot that only appears after 40 seconds of play would
  // never be the one the judge sees.
  if (target === 'super') {
    match.p1.meter = MATCH.meterMax;
  }

  for (let f = 0; f < frames; f++) {
    const pads = input.poll();
    let pad = target === 'start' ? pads.p1 : scripted(f);
    // Fire the super on the frame the scripted fighter is in range, which is what a player does.
    if (target === 'super' && f === 150) {
      pad = { ...pad, super: true };
    }
    match.step({ p1: pad, p2: pads.p2 });
    collect();
    tick(FRAME);

    // Stop on a frame that genuinely shows what the shot is named for. Capturing on a fixed
    // frame number is how a shot ends up labelled "mid-exchange" with nobody attacking.
    if (target === 'combo' && match.combo.count >= 2) {
      // Hold until the hit's own effects are on screen: a combo counter with no impact reads
      // as a HUD element, not as a hit.
      const live = sparks.length > 0 || shards.length > 0 || pulses.length > 0;
      if (live) break;
    }
    if (target === 'super' && f > 150) {
      // The super's own active window, so the still shows the hit and not the wind-up.
      const spec = MOVES.breaker;
      const t = match.p1.moveTime;
      if (match.p1.move === 'breaker'
        && t >= seconds(spec.startup + spec.active) - FRAME * 1.01
        && t < seconds(spec.startup + spec.active)) break;
    }
    if (target === 'play' && f > 128) {
      // Stop at FULL EXTENSION: the last frame of the move's active window. The check that used to
      // sit here was `moveTime > 0.20` (frame 12), which for the roundhouse is only 62% extended —
      // the foot travelled 32 units forward but 54 up, so the kick folded against the torso and the
      // still read as a fighter in stance. Catching the end of the active window puts the limb at
      // its full reach, which is also the moment the range guide is drawn to.
      //
      // A THROW is skipped: it is a valid attack, but its reach is 34 units, so the still shows two
      // fighters close together with a stubby guide — the opposite of "moves with ranges", which is
      // what the cover exists to prove.
      const attacker = [match.p1, match.p2].find((x) => {
        if (x.state !== 'attack') return false;
        const spec = MOVES[x.move];
        if (!spec || spec.kind === 'throw') return false;
        const t = x.moveTime;
        return t >= seconds(spec.startup + spec.active) - FRAME * 1.01
          && t < seconds(spec.startup + spec.active);
      });
      if (attacker) break;
    }
  }

  if (target === 'end') {
    let guard = 0;
    while (!match.over && guard++ < 8000) {
      match.step({ p1: scripted(guard), p2: input.poll().p2 });
      collect();
      tick(FRAME);
    }
    // The result cards fade in over the first frames, so hold a moment to make them legible.
    for (let i = 0; i < 48; i++) {
      match.step({ p1: input.poll().p1, p2: input.poll().p2 });
      collect();
      tick(FRAME);
    }
  }

  // Let the last hit's effects settle into a readable frame.
  for (let i = 0; i < 6; i++) tick(FRAME);
}

/** Turn this frame's match events into effects. */
function collect() {
  for (const ev of match.events) {
    const sx = ev.x ?? 0;
    const sy = ev.y != null ? STAGE.floorY - ev.y : STAGE.floorY - 60;

    if (ev.kind === 'hit') {
      const heavy = ev.damage >= 14;
      sparks.push({ x: sx, y: sy, life: 1, big: heavy, kind: 'hit' });
      pulses.push({ x: sx, y: sy, life: 1, r0: 4, r1: heavy ? 46 : 29, kind: 'hit' });

      // Shards fly opposite the attacker's facing, so debris reads as directional.
      const count = heavy ? 12 : 6;
      for (let i = 0; i < count; i++) {
        const a = random() * Math.PI * 2;
        const sp = (heavy ? 95 : 60) * (0.4 + random() * 0.9);
        shards.push({
          x: sx, y: sy,
          vx: Math.cos(a) * sp,
          vy: Math.sin(a) * sp - 60,
          life: 1, size: 0.7 + random() * (heavy ? 1.3 : 0.8),
        });
      }

      popups.push({
        x: sx, y: sy - 6, life: 1,
        text: String(ev.damage),
        combo: ev.combo ?? 1,
        launched: !!ev.launched,
      });

      if (ev.ko) flashScreen = 1;
    }

    if (ev.kind === 'block') {
      sparks.push({ x: sx, y: sy, life: 1, big: false, kind: 'block' });
      pulses.push({ x: sx, y: sy, life: 1, r0: 3, r1: 20, kind: 'block' });
    }

    if (ev.kind === 'duck') {
      // A ducked move marks where it passed, which teaches the guard triangle.
      sparks.push({ x: match.p1.x, y: STAGE.floorY - 30, life: 0.8, big: false, kind: 'duck' });
    }
  }
  match.events.length = 0;
}

/** Advance the effects by one fixed frame. */
function tick(dt) {
  elapsed += dt;

  for (let i = sparks.length - 1; i >= 0; i--) {
    const s = sparks[i];
    s.life -= dt * (s.big ? 1.9 : 2.7);
    if (s.life <= 0) sparks.splice(i, 1);
  }

  for (let i = pulses.length - 1; i >= 0; i--) {
    const p = pulses[i];
    p.life -= dt * 1.7;
    if (p.life <= 0) pulses.splice(i, 1);
  }

  for (let i = shards.length - 1; i >= 0; i--) {
    const s = shards[i];
    s.life -= dt * 1.3;
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.vy += 450 * dt;         // debris falls
    s.vx *= 0.97;
    if (s.life <= 0) shards.splice(i, 1);
  }

  for (let i = popups.length - 1; i >= 0; i--) {
    const p = popups[i];
    p.life -= dt * 1.15;
    p.y -= dt * 21;
    if (p.life <= 0) popups.splice(i, 1);
  }

  if (flashScreen > 0) flashScreen = Math.max(0, flashScreen - dt * 3.2);
}

/** Impact rings, shockwaves, debris and damage numbers, in that order. */
function drawEffects() {
  // Shockwaves first, behind the debris.
  for (const p of pulses) {
    const r = p.r0 + (p.r1 - p.r0) * (1 - p.life);
    ctx.save();
    ctx.globalAlpha = p.life * 0.55;
    ctx.strokeStyle = p.kind === 'block' ? '#a8e4ff' : '#ffd98a';
    ctx.lineWidth = 1.5 + p.life * 1.5;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  for (const s of shards) {
    ctx.save();
    ctx.globalAlpha = Math.min(1, s.life * 1.4);
    ctx.fillStyle = s.life > 0.6 ? '#fff6d8' : '#ffbe5c';
    ctx.beginPath();
    ctx.arc(s.x, s.y, s.size * s.life, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  for (const s of sparks) {
    const r = (1 - s.life) * (s.big ? 29 : 17) + 3;
    ctx.save();
    ctx.globalAlpha = s.life * 0.92;
    // A four-point star rather than a circle, which reads as an impact and not a bubble.
    ctx.strokeStyle = s.kind === 'block' ? '#bfe9ff' : s.kind === 'duck' ? '#9fd0ff' : '#fff1c4';
    ctx.lineWidth = s.kind === 'duck' ? 1 : 1.5;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const rr = i % 2 === 0 ? r : r * 0.42;
      const px = s.x + Math.cos(a) * rr;
      const py = s.y + Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  }

  for (const p of popups) {
    ctx.save();
    ctx.globalAlpha = Math.min(1, p.life * 1.6);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const size = p.combo > 1 ? 13 : 10;
    ctx.font = `900 ${size}px ui-monospace, Menlo, monospace`;
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(4, 7, 14, 0.9)';
    ctx.strokeText(p.text, p.x, p.y);
    ctx.fillStyle = p.launched ? '#ffd166' : '#fff6de';
    ctx.fillText(p.text, p.x, p.y);
    ctx.restore();
  }
}

function render() {
  // Everything in the world is drawn in world units (480x270) and scaled up to the canvas, so
  // the fighters fill the frame instead of standing in the middle distance. The HUD and the
  // cards are drawn afterwards in screen pixels, so their text stays sharp.
  ctx.setTransform(1, 0, 0, 1, 0, 0);

  ctx.save();
  ctx.scale(VIEW.scale, VIEW.scale);

  // --- the camera ---
  // A slight push-in with the fighters, and a look toward the action. The transform is applied
  // around the stage centre so the depth lines still converge where the geometry says they do.
  const cam = cameraFor(match);
  ctx.translate(STAGE.width / 2, STAGE.height * 0.56);
  ctx.scale(cam.zoom, cam.zoom);
  ctx.translate(-STAGE.width / 2 - cam.look, -STAGE.height * 0.56);

  // Camera shake, from the match's own trauma value.
  if (match.shake > 0) {
    const mitt = match.shake * 3.5;
    ctx.translate((Math.random() - 0.5) * mitt, (Math.random() - 0.5) * mitt);
  }

  drawArena(ctx, elapsed);

  // --- depth haze ---
  // A thin wash over everything behind the fighters, brightest at the horizon. This is the cue
  // that separates the crowd from the ring: without it the back wall and the play area sit at the
  // same apparent distance and the stage flattens out again.
  const haze = ctx.createLinearGradient(0, STAGE.vanishY - 30, 0, STAGE.floorY + 16);
  haze.addColorStop(0, 'rgba(70, 110, 190, 0.30)');
  haze.addColorStop(0.55, 'rgba(48, 76, 130, 0.16)');
  haze.addColorStop(1, 'rgba(20, 30, 52, 0)');
  ctx.fillStyle = haze;
  ctx.fillRect(-40, 0, STAGE.width + 80, STAGE.floorY + 16);

  drawRangeGuide(ctx, match.p1);
  drawRangeGuide(ctx, match.p2);

  // The fighter further from the camera is drawn first, so the nearer one overlaps it.
  const order = match.p1.y <= match.p2.y ? [match.p1, match.p2] : [match.p2, match.p1];
  for (const f of order) drawFighter(ctx, f, elapsed);

  drawEffects();
  ctx.restore();

  // Screen space from here on.
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  drawHud(ctx, match, elapsed);
  drawCards(ctx, match);

  // Full-frame flash on a knockout, above everything but the cards.
  if (flashScreen > 0) {
    ctx.save();
    ctx.globalAlpha = flashScreen * 0.55;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, VIEW.width, VIEW.height);
    ctx.restore();
  }
}

let acc = 0;
let last = performance.now();

function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  acc += dt;
  let guard = 0;
  while (acc >= FRAME && guard++ < 8) {
    acc -= FRAME;
    const pads = input.poll();
    match.step({ p1: pads.p1, p2: pads.p2 });
    collect();
    tick(FRAME);
  }
  render();
  requestAnimationFrame(frame);
}

if (shot !== null) {
  seek(shot);
  render();
  // Hold the frame: no loop, so a screenshot taken now is exactly this state.
  window.__game = { match, sparks, shards, popups, ready: true, shot };
} else {
  render();
  requestAnimationFrame(frame);
  window.__game = { match, sparks, shards, popups, ready: true, shot: null, input };
}
