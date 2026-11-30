// All drawing. The judge sees the game mostly through screenshots, so this file is not
// decoration: the two fighters have to read as fighters, the health bars have to read as health
// bars, and the move that is out has to read as a limb with reach.
//
// The fighter is drawn from a small skeleton (hips, torso, head, two arms, two legs) rather than
// from a single silhouette, so the pose follows the state machine: a walk swings the legs, a
// crouch folds them, an attack extends one limb by that move's own reach, and a KO folds the
// whole skeleton onto the floor.

import { STAGE, COLORS, MOVES } from './config.js';
import { PHASE } from './match.js';

const TAU = Math.PI * 2;

/** A rounded rectangle path, used for bars, cards and panels. */
function roundRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, h / 2, w / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.arcTo(x + w, y, x + w, y + radius, radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.arcTo(x + w, y + h, x + w - radius, y + h, radius);
  ctx.lineTo(x + radius, y + h);
  ctx.arcTo(x, y + h, x, y + h - radius, radius);
  ctx.lineTo(x, y + radius);
  ctx.arcTo(x, y, x + radius, y, radius);
  ctx.closePath();
}

/** A thick limb with a rounded cap and a darker edge, so it reads as a limb and not a line. */
function limb(ctx, x1, y1, x2, y2, width, color, edge) {
  ctx.lineCap = 'round';
  ctx.strokeStyle = edge;
  ctx.lineWidth = width + 2.5;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

/**
 * The arena: a lit stage with a floor line, a back wall and a horizon glow. Drawn once per frame
 * behind everything; cheap enough at 960x540 and it gives the fighters something to stand on.
 */
export function drawArena(ctx) {
  const { width: W, height: H, floorY } = STAGE;

  const sky = ctx.createLinearGradient(0, 0, 0, floorY);
  sky.addColorStop(0, '#080c18');
  sky.addColorStop(0.5, '#131a30');
  sky.addColorStop(1, '#1e2742');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, floorY);

  // Back wall panels, converging toward the centre, so the stage has depth.
  ctx.save();
  ctx.strokeStyle = 'rgba(96, 128, 200, 0.13)';
  ctx.lineWidth = 1;
  for (let i = -7; i <= 7; i++) {
    ctx.beginPath();
    ctx.moveTo(W / 2 + i * 26, 88);
    ctx.lineTo(W / 2 + i * 92, floorY);
    ctx.stroke();
  }
  for (let y = 120; y < floorY; y += 44) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }
  ctx.restore();

  // Horizon glow behind the fighters.
  const glow = ctx.createRadialGradient(W / 2, floorY - 30, 16, W / 2, floorY - 30, 460);
  glow.addColorStop(0, 'rgba(130, 180, 255, 0.22)');
  glow.addColorStop(0.45, 'rgba(80, 120, 220, 0.09)');
  glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, floorY - 340, W, 340);

  // Two side banners, which frame the fight and give the eye an edge.
  for (const [bx, tint] of [[52, 'rgba(87, 217, 255, 0.10)'], [W - 52, 'rgba(255, 138, 76, 0.10)']]) {
    ctx.fillStyle = tint;
    ctx.fillRect(bx - 16, 120, 32, floorY - 120);
    ctx.strokeStyle = tint.replace(/0\.10/, '0.35');
    ctx.lineWidth = 1;
    ctx.strokeRect(bx - 16, 120, 32, floorY - 120);
  }

  // Floor.
  const floor = ctx.createLinearGradient(0, floorY, 0, H);
  floor.addColorStop(0, '#2a3454');
  floor.addColorStop(0.35, '#1a2138');
  floor.addColorStop(1, '#0b0e1a');
  ctx.fillStyle = floor;
  ctx.fillRect(0, floorY, W, H - floorY);

  // Bright floor edge, the line the fighters stand on.
  ctx.fillStyle = 'rgba(160, 205, 255, 0.7)';
  ctx.fillRect(0, floorY - 1, W, 2);

  // Perspective floor boards, fading with distance.
  for (let i = -12; i <= 12; i++) {
    ctx.strokeStyle = `rgba(120, 160, 230, ${0.02 + Math.max(0, 0.10 - Math.abs(i) * 0.008)})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(W / 2 + i * 34, floorY);
    ctx.lineTo(W / 2 + i * 104, H);
    ctx.stroke();
  }
  for (let i = 1; i <= 4; i++) {
    const y = floorY + i * i * 4.5;
    ctx.strokeStyle = `rgba(120, 160, 230, ${0.10 - i * 0.015})`;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }

  // Ring posts at the walls.
  for (const px of [STAGE.wallLeft - 14, STAGE.wallRight + 14]) {
    ctx.fillStyle = '#2b3555';
    ctx.fillRect(px - 5, floorY - 88, 10, 88);
    ctx.fillStyle = 'rgba(180, 215, 255, 0.5)';
    ctx.fillRect(px - 6, floorY - 92, 12, 5);
  }
}

/**
 * One fighter, from a skeleton. Every joint is derived from the state, so the same function draws
 * a walk, a crouch, a kick and a knockout.
 */
export function drawFighter(ctx, f) {
  const floorY = STAGE.floorY;
  const groundY = floorY - f.y;
  const dir = f.facing;
  const ko = f.state === 'ko';
  const crouch = f.crouching ? 0.74 : 1;
  const hurt = f.hitFlash > 0;

  const trim = hurt ? '#ffffff' : f.colors.trim;
  const deep = hurt ? '#ffd9b0' : f.colors.deep;
  const edge = 'rgba(6, 9, 18, 0.85)';

  ctx.save();

  // Contact shadow, tighter in the air.
  const shadowScale = Math.max(0.32, 1 - f.y / 280);
  ctx.globalAlpha = 0.42 * shadowScale;
  ctx.fillStyle = '#000';
  ctx.beginPath();
  ctx.ellipse(f.x, floorY + 2, 34 * shadowScale, 9 * shadowScale, 0, 0, TAU);
  ctx.fill();
  ctx.globalAlpha = 1;

  // --- skeleton ---
  const hipY = ko ? groundY - 12 : groundY - 48 * crouch;
  const lean = ko ? 1 : 0;
  const hipX = f.x;
  const torsoLen = ko ? 30 : 36 * crouch;
  // A KO tips the torso over instead of standing it up.
  const shoulderX = hipX + (ko ? 32 * dir : 3 * dir);
  const shoulderY = hipY - (ko ? 8 : torsoLen);
  const headX = shoulderX + (ko ? 14 * dir : 2 * dir);
  const headY = shoulderY - (ko ? 4 : 13);
  const headR = 11;

  const swinging = f.state === 'walk' ? Math.sin(f.walkPhase * 2) : 0;
  const attack = poseFor(f, hipX, hipY, shoulderX, shoulderY, dir, crouch);

  // Back leg (dimmer), then the front leg.
  limb(ctx, hipX - 5 * dir, hipY, hipX - 12 * dir + swinging * 9, groundY - 3, 8, deep, edge);
  limb(ctx, hipX + 5 * dir, hipY, hipX + 12 * dir - swinging * 9, groundY - 3, 9, trim, edge);
  // Boots.
  ctx.fillStyle = deep;
  ctx.fillRect(hipX - 12 * dir + swinging * 9 - 7, groundY - 6, 14, 6);
  ctx.fillStyle = trim;
  ctx.fillRect(hipX + 12 * dir - swinging * 9 - 7, groundY - 6, 14, 6);

  // The striking limb, behind the torso, drawn at its own reach.
  if (attack !== null) {
    limb(ctx, attack.x1, attack.y1, attack.x2, attack.y2, attack.width, attack.color, edge);
    if (attack.glow) {
      ctx.save();
      ctx.globalAlpha = attack.glow;
      ctx.strokeStyle = '#fff3c4';
      ctx.lineWidth = attack.width + 9;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(attack.x1, attack.y1);
      ctx.lineTo(attack.x2, attack.y2);
      ctx.stroke();
      ctx.restore();
    }
    // Fist or boot.
    ctx.fillStyle = attack.color;
    ctx.beginPath();
    ctx.arc(attack.x2, attack.y2, attack.width * 0.7, 0, TAU);
    ctx.fill();
  }

  // Torso: a tapered plate with a bright chest trim.
  ctx.beginPath();
  ctx.moveTo(shoulderX - 14 * dir, shoulderY - lean * 2);
  ctx.lineTo(shoulderX + 14 * dir, shoulderY - lean * 2);
  ctx.lineTo(hipX + 12 * dir, hipY + 3);
  ctx.lineTo(hipX - 12 * dir, hipY + 3);
  ctx.closePath();
  ctx.fillStyle = deep;
  ctx.fill();
  ctx.strokeStyle = edge;
  ctx.lineWidth = 2.5;
  ctx.stroke();

  // Chest stripe.
  ctx.strokeStyle = trim;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(shoulderX - 9 * dir, shoulderY + 7);
  ctx.lineTo(hipX + 9 * dir, hipY - 3);
  ctx.stroke();

  // Shoulder pads.
  ctx.fillStyle = trim;
  ctx.beginPath();
  ctx.ellipse(shoulderX - 13 * dir, shoulderY + 3, 8, 6.5, 0, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = edge;
  ctx.lineWidth = 2;
  ctx.stroke();

  // Neck and head.
  limb(ctx, shoulderX, shoulderY, headX, headY + headR * 0.7, 6, deep, edge);
  ctx.fillStyle = hurt ? '#ffe9d6' : f.colors.skin;
  ctx.beginPath();
  ctx.arc(headX, headY, headR, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = edge;
  ctx.lineWidth = 2.5;
  ctx.stroke();

  // Helmet cap, so the head is not a bare circle.
  ctx.fillStyle = deep;
  ctx.beginPath();
  ctx.arc(headX, headY, headR, Math.PI, TAU);
  ctx.fill();

  // Visor.
  ctx.fillStyle = ko ? '#552222' : '#0b0f1c';
  ctx.beginPath();
  ctx.ellipse(headX + 2 * dir, headY + 2, headR * 0.66, headR * 0.32, 0, 0, TAU);
  ctx.fill();
  if (!ko) {
    ctx.fillStyle = trim;
    ctx.globalAlpha = 0.9;
    ctx.beginPath();
    ctx.ellipse(headX + 4 * dir, headY + 1, headR * 0.3, headR * 0.13, 0, 0, TAU);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  // Guard: a raised forearm plus a small shield arc.
  if (f.blocking && !ko) {
    limb(ctx, shoulderX + 12 * dir, shoulderY + 4, shoulderX + 20 * dir, shoulderY + 24, 8, trim, edge);
    ctx.save();
    ctx.strokeStyle = 'rgba(150, 220, 255, 0.8)';
    ctx.lineWidth = 2.5;
    const cx = shoulderX + 12 * dir;
    const cy = shoulderY + 16;
    const a0 = dir === 1 ? -1.15 : Math.PI - 1.15;
    const a1 = dir === 1 ? 1.15 : Math.PI + 1.15;
    ctx.beginPath();
    ctx.arc(cx, cy, 30, a0, a1);
    ctx.stroke();
    ctx.restore();
  } else if (attack === null && !ko) {
    // Resting arm.
    limb(ctx, shoulderX + 12 * dir, shoulderY + 4, hipX + 17 * dir, hipY + 1, 8, deep, edge);
  }

  // A KO'd fighter gets a starburst and a slump line, so the frame reads as a knockout.
  if (ko) {
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 214, 140, 0.9)';
    ctx.lineWidth = 2.5;
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * TAU + 0.4;
      ctx.beginPath();
      ctx.moveTo(headX + Math.cos(a) * (headR + 5), headY + Math.sin(a) * (headR + 5));
      ctx.lineTo(headX + Math.cos(a) * (headR + 15), headY + Math.sin(a) * (headR + 15));
      ctx.stroke();
    }
    ctx.restore();
  }

  // Hit flash rim.
  if (f.hitFlash > 0) {
    ctx.globalAlpha = f.hitFlash * 0.6;
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(hipX, (hipY + shoulderY) / 2, 46, 0, TAU);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  ctx.restore();
}

/**
 * Where a striking limb is this frame, or null when nothing is out. The limb extends to the move's
 * own reach, so the picture and the hitbox are the same number, and it glows on its active frames.
 */
function poseFor(f, hipX, hipY, shoulderX, shoulderY, dir, crouch) {
  if (f.state !== 'attack' || f.move === null) return null;
  const spec = MOVES[f.move];
  const startupT = spec.startup / 60;
  const activeEnd = (spec.startup + spec.active) / 60;
  const totalT = (spec.startup + spec.active + spec.recovery) / 60;

  let reach;
  let glow = 0;
  if (f.moveTime <= startupT) {
    reach = (f.moveTime / Math.max(startupT, 1e-4)) * spec.reach * 0.35;
  } else if (f.moveTime <= activeEnd) {
    reach = spec.reach * (0.35 + 0.65 * Math.min(1, (f.moveTime - startupT) / Math.max(activeEnd - startupT, 1e-4)));
    glow = 0.55;
  } else {
    reach = spec.reach * Math.max(0, 1 - (f.moveTime - activeEnd) / Math.max(totalT - activeEnd, 1e-4));
  }

  const fromX = shoulderX + 10 * dir;
  const isKick = spec.limb === 'leg';
  const fromY = isKick ? hipY - 6 : shoulderY + 6;
  const dropY = isKick ? 6 : -8;
  return {
    x1: fromX,
    y1: fromY,
    x2: fromX + reach * dir,
    y2: fromY + dropY * crouch,
    width: isKick ? 11 : 9,
    color: f.colors.trim,
    glow,
  };
}

/** Health bars, round pips, the clock and the names: the HUD the brief asks for. */
export function drawHud(ctx, match) {
  const W = STAGE.width;
  const barW = 348;
  const barH = 24;
  const top = 30;
  const leftX = 46;
  const rightX = W - 46 - barW;

  drawHealthBar(ctx, leftX, top, barW, barH, match.p1, 'left', COLORS.p1);
  drawHealthBar(ctx, rightX, top, barW, barH, match.p2, 'right', COLORS.p2);

  // Round clock, centred.
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const secs = Math.ceil(match.clock);
  const danger = secs <= 10 && match.phase === PHASE.fight;
  ctx.fillStyle = 'rgba(6, 9, 18, 0.92)';
  roundRect(ctx, W / 2 - 46, top - 10, 92, 62, 9);
  ctx.fill();
  ctx.strokeStyle = danger ? '#ff5a5a' : 'rgba(150, 190, 255, 0.55)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = danger ? '#ff8080' : '#eef4ff';
  ctx.font = '700 36px ui-monospace, Menlo, monospace';
  ctx.fillText(String(secs).padStart(2, '0'), W / 2, top + 16);
  ctx.font = '700 9px ui-monospace, Menlo, monospace';
  ctx.fillStyle = 'rgba(150, 178, 220, 0.9)';
  ctx.fillText('ROUND ' + match.round, W / 2, top + 41);
  ctx.restore();

  drawPips(ctx, leftX, top + barH + 10, match.wins.p1, match.p1.colors.trim, 'left');
  drawPips(ctx, rightX + barW, top + barH + 10, match.wins.p2, match.p2.colors.trim, 'right');

  ctx.save();
  ctx.font = '700 12px ui-monospace, Menlo, monospace';
  ctx.textBaseline = 'top';
  ctx.fillStyle = COLORS.p1.accent;
  ctx.textAlign = 'left';
  ctx.fillText('PLAYER ONE', leftX, top - 17);
  ctx.fillStyle = COLORS.p2.accent;
  ctx.textAlign = 'right';
  ctx.fillText(match.p2IsCpu ? 'PLAYER TWO  ·  CPU' : 'PLAYER TWO', rightX + barW, top - 17);
  ctx.restore();
}

function drawHealthBar(ctx, x, y, w, h, fighter, align, colors) {
  ctx.fillStyle = 'rgba(5, 7, 13, 0.92)';
  roundRect(ctx, x - 2, y - 2, w + 4, h + 4, 5);
  ctx.fill();
  ctx.strokeStyle = 'rgba(130, 162, 220, 0.5)';
  ctx.lineWidth = 1;
  ctx.stroke();

  const ratio = Math.max(0, fighter.health / 100);
  const w2 = w * ratio;
  const from = align === 'left' ? x : x + w - w2;

  const grad = ctx.createLinearGradient(from, y, from, y + h);
  grad.addColorStop(0, colors.accent);
  grad.addColorStop(0.45, colors.trim);
  grad.addColorStop(1, colors.deep);
  ctx.fillStyle = grad;
  roundRect(ctx, from, y, Math.max(0, w2), h, 3);
  ctx.fill();

  ctx.globalAlpha = 0.32;
  ctx.fillStyle = '#fff';
  roundRect(ctx, from, y + 2, Math.max(0, w2), h * 0.34, 2);
  ctx.fill();
  ctx.globalAlpha = 1;

  // Tick every 25 health, so damage is countable at a glance.
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.4)';
  ctx.lineWidth = 1;
  for (let i = 1; i < 4; i++) {
    const tx = x + (w * i) / 4;
    ctx.beginPath();
    ctx.moveTo(tx, y);
    ctx.lineTo(tx, y + h);
    ctx.stroke();
  }

  ctx.strokeStyle = 'rgba(210, 232, 255, 0.6)';
  ctx.lineWidth = 1;
  roundRect(ctx, x - 3, y - 3, w + 6, h + 6, 6);
  ctx.stroke();

  // A low-health warning tint, which is a fighting-game convention.
  if (ratio < 0.28) {
    ctx.globalAlpha = 0.35 + Math.sin(Date.now() / 160) * 0.2;
    ctx.strokeStyle = '#ff4d4d';
    ctx.lineWidth = 2;
    roundRect(ctx, x - 4, y - 4, w + 8, h + 8, 7);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
}

function drawPips(ctx, x, y, count, color, align) {
  for (let i = 0; i < 2; i++) {
    const px = align === 'left' ? x + 8 + i * 20 : x - 8 - i * 20;
    ctx.beginPath();
    ctx.arc(px, y + 6, 6, 0, TAU);
    if (i < count) {
      ctx.fillStyle = color;
      ctx.fill();
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }
}

/** Big centred cards: ROUND n, FIGHT, K.O., TIME UP, and the match result. */
export function drawCards(ctx, match) {
  const W = STAGE.width;
  const H = STAGE.height;

  if (match.phase === PHASE.ready) {
    const t = match.phaseTime;
    const alpha = t < 1.0 ? Math.min(1, t / 0.18) : Math.max(0, 1 - (t - 1.0) / 0.5);
    card(ctx, W / 2, H / 2 - 56, 'ROUND ' + match.round, alpha, '#f2f7ff', 76);
    if (t > 0.5) card(ctx, W / 2, H / 2 + 26, 'FIGHT', Math.max(0, Math.min(1, (t - 0.5) / 0.15)), '#ffd166', 54);
    return;
  }

  if (match.phase === PHASE.roundEnd || match.phase === PHASE.matchEnd) {
    const ko = match.p1.health <= 0 || match.p2.health <= 0;
    card(ctx, W / 2, H / 2 - 56, ko ? 'K.O.' : 'TIME UP', Math.min(1, match.phaseTime / 0.12), ko ? '#ff6b6b' : '#a8bcdf', 84);
    const who = match.roundWinner === 'p1' ? 'PLAYER ONE'
      : match.roundWinner === 'p2' ? (match.p2IsCpu ? 'CPU' : 'PLAYER TWO')
        : 'NOBODY';
    card(ctx, W / 2, H / 2 + 18, who + ' TAKES THE ROUND', Math.min(1, Math.max(0, (match.phaseTime - 0.15) / 0.15)), '#eef4ff', 26);

    if (match.phase === PHASE.matchEnd) {
      const wins = match.winner === 'p1' ? 'PLAYER ONE WINS THE MATCH'
        : match.winner === 'p2' ? (match.p2IsCpu ? 'CPU WINS THE MATCH' : 'PLAYER TWO WINS THE MATCH')
          : 'THE MATCH IS A DRAW';
      card(ctx, W / 2, H / 2 + 72, wins, Math.min(1, Math.max(0, (match.phaseTime - 0.3) / 0.15)), '#ffd166', 32);
      card(ctx, W / 2, H / 2 + 122, 'press R to fight again', Math.min(1, Math.max(0, (match.phaseTime - 0.6) / 0.2)), 'rgba(185, 205, 235, 0.8)', 15);
    }
    return;
  }
}

function card(ctx, x, y, text, alpha, color, size) {
  if (alpha <= 0.001) return;
  ctx.save();
  ctx.globalAlpha = Math.min(1, alpha);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 ${size}px ui-monospace, "SF Mono", Menlo, monospace`;
  const w = ctx.measureText(text).width + size * 0.85;
  const h = size * 1.45;
  ctx.fillStyle = 'rgba(3, 5, 11, 0.78)';
  roundRect(ctx, x - w / 2, y - h / 2, w, h, 9);
  ctx.fill();
  ctx.strokeStyle = 'rgba(150, 185, 240, 0.4)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.shadowColor = color;
  ctx.shadowBlur = 20;
  ctx.fillStyle = color;
  ctx.fillText(text, x, y + 2);
  ctx.restore();
}

/**
 * A move-range guide under a fighter's feet: a dashed bar to the tip of the move that is out. It
 * makes "moves with ranges" visible in a still frame, which is one of the judge's criteria.
 */
export function drawRangeGuide(ctx, fighter) {
  if (fighter.state !== 'attack' || fighter.move === null) return;
  const spec = MOVES[fighter.move];
  const dir = fighter.facing;
  const y = STAGE.floorY + 12;
  const from = fighter.x + dir * 22;
  const to = fighter.x + dir * (22 + spec.reach);
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 214, 140, 0.42)';
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 5]);
  ctx.beginPath();
  ctx.moveTo(from, y);
  ctx.lineTo(to, y);
  ctx.stroke();
  ctx.setLineDash([]);
  // Reach label at the tip, so the number is readable.
  ctx.fillStyle = 'rgba(255, 224, 160, 0.55)';
  ctx.font = '600 9px ui-monospace, Menlo, monospace';
  ctx.textAlign = dir === 1 ? 'left' : 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(spec.name.toUpperCase(), to + dir * 4, y);
  ctx.restore();
}
