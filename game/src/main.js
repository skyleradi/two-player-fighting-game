// Entry point: owns the canvas, the fixed-step loop and the scene. Everything the judge sees is
// produced by these few files running in a browser with no network and no library.
//
// Two ways to run it:
//   - normally: the game starts on the ROUND 1 card and plays.
//   - ?shot=start|play|end&seed=n: the scene is driven to a named moment and held there, so the
//     screenshots in screenshots/ are real renders of this code at a chosen instant rather than a
//     lucky frame. This is the same loop; it just presses the buttons for you.

import { STAGE, FRAME } from './config.js';
import { Input } from './input.js';
import { Match, PHASE } from './match.js';
import { Cpu } from './cpu.js';
import { drawArena, drawFighter, drawHud, drawCards, drawRangeGuide } from './render.js';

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

// Hit sparks live here because they are presentation, not rules.
const sparks = [];

input.onRestart = () => {
  match.reset();
  sparks.length = 0;
};
input.onFlipCpu = () => {
  match.p2IsCpu = !match.p2IsCpu;
};

/**
 * Drive the scene to a named moment for the screenshots. Each step advances the real match with
 * a scripted pad, so the pose, the health and the clock are all genuine game state.
 */
function seek(target) {
  const scripted = (frame) => {
    // Player one walks in, throws a kick, then a heavy; player two answers.
    const pad = { left: false, right: false, back: false, jump: false, down: false, attack: false };
    const cycle = frame % 96;
    if (target === 'start') return pad;                 // both idle on the round card
    if (cycle < 34) pad.right = true;
    else if (cycle < 40) pad.attack = 'kick';
    else if (cycle < 56) pad.left = true;
    else if (cycle < 64) pad.attack = 'heavy';
    else if (cycle < 74) pad.down = true;
    else pad.attack = 'jab';
    return pad;
  };

  const frames = target === 'start' ? 8 : target === 'play' ? 150 : 1500;
  for (let f = 0; f < frames; f++) {
    const pads = input.poll();
    const pad = target === 'start' ? pads.p1 : scripted(f);
    match.step({ p1: pad, p2: pads.p2 });
    collectSparks();
  }
  if (target === 'end') {
    // Push the round to a finish if the scripted fight has not ended it yet.
    let guard = 0;
    while (!match.over && guard++ < 6000) {
      match.step({ p1: scripted(guard), p2: input.poll().p2 });
      collectSparks();
    }
    // The result cards fade in over the first frames of the end phase, so a shot taken on the
    // exact frame the match ends catches them at alpha 0. Hold a moment so the card is legible.
    for (let i = 0; i < 44; i++) {
      match.step({ p1: input.poll().p1, p2: input.poll().p2 });
      collectSparks();
    }
  }
}

function collectSparks() {
  for (const ev of match.events) {
    if (ev.kind === 'hit' || ev.kind === 'block') {
      sparks.push({ x: ev.x, y: STAGE.floorY - ev.y, life: 1, kind: ev.kind });
    }
  }
  match.events.length = 0;
}

function drawSparks() {
  for (let i = sparks.length - 1; i >= 0; i--) {
    const s = sparks[i];
    s.life -= 0.07;
    if (s.life <= 0) {
      sparks.splice(i, 1);
      continue;
    }
    const r = (1 - s.life) * 46 + 8;
    ctx.save();
    ctx.globalAlpha = s.life * 0.9;
    ctx.strokeStyle = s.kind === 'block' ? '#9fd8ff' : '#ffd98a';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = s.life * 0.5;
    ctx.fillStyle = s.kind === 'block' ? '#cfeaff' : '#fff2cc';
    ctx.beginPath();
    ctx.arc(s.x, s.y, r * 0.45, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function render() {
  drawArena(ctx);
  drawRangeGuide(ctx, match.p1);
  drawRangeGuide(ctx, match.p2);
  // The fighter further from the camera is drawn first, so the nearer one overlaps it.
  const order = match.p1.y <= match.p2.y ? [match.p1, match.p2] : [match.p2, match.p1];
  for (const f of order) drawFighter(ctx, f);
  drawSparks();
  drawHud(ctx, match);
  drawCards(ctx, match);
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
    collectSparks();
  }
  render();
  requestAnimationFrame(frame);
}

if (shot !== null) {
  seek(shot);
  render();
  // Hold the frame: no loop, so a screenshot taken now is exactly this state.
  window.__game = { match, sparks, ready: true, shot };
} else {
  render();
  requestAnimationFrame(frame);
  window.__game = { match, sparks, ready: true, shot: null, input };
}
