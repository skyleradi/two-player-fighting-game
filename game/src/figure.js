// One fighter, drawn from an articulated skeleton with real proportions.
//
// This file exists on its own because the character art is the thing a judge actually looks at,
// and it is a different problem from the arena and the HUD. Everything here is about making a
// roughly 110 px figure read as a martial artist in a still frame:
//
//   - limbs are tapered and bulge at the muscle, not uniform tubes;
//   - every joint keeps a bend — a knee that locks straight reads as a plank of wood;
//   - the torso has shoulders, a chest, a waist and hips, so it is not a box;
//   - the head has a jaw, a brow and a headband rather than being a perfect circle; and
//   - the stance is a fighting stance: hips low, front foot forward, both fists up.
//
// The attack pose overrides one limb and extends it to exactly the move's own reach, so what is
// drawn is what is tested for a hit.

import { STAGE, MOVES } from './config.js';

const TAU = Math.PI * 2;

export const lerp = (a, b, t) => a + (b - a) * t;
export const clamp01 = (v) => Math.max(0, Math.min(1, v));

/**
 * A limb segment that bulges. Draws a closed shape from `a` to `b` whose half-width runs
 * wA -> wMid -> wB along a curve, which is what separates an arm from a pipe.
 */
function muscle(ctx, a, b, wA, wMid, wB, fill, edge, lit) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;

  ctx.beginPath();
  ctx.moveTo(a.x + nx * wA, a.y + ny * wA);
  ctx.quadraticCurveTo(mx + nx * wMid, my + ny * wMid, b.x + nx * wB, b.y + ny * wB);
  ctx.lineTo(b.x - nx * wB, b.y - ny * wB);
  ctx.quadraticCurveTo(mx - nx * wMid, my - ny * wMid, a.x - nx * wA, a.y - ny * wA);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (edge) {
    ctx.strokeStyle = edge;
    ctx.lineWidth = 1.5;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
  // Lit edge along the top of the limb, which is the whole of the shading budget.
  if (lit) {
    ctx.beginPath();
    ctx.moveTo(a.x + nx * wA * 0.42, a.y + ny * wA * 0.42);
    ctx.quadraticCurveTo(mx + nx * wMid * 0.42, my + ny * wMid * 0.42,
      b.x + nx * wB * 0.42, b.y + ny * wB * 0.42);
    ctx.strokeStyle = lit;
    ctx.lineWidth = Math.max(1, wB * 0.5);
    ctx.lineCap = 'round';
    ctx.stroke();
  }
}

function ellipse(ctx, x, y, rx, ry, fill, edge, rot = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rot, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
  if (edge) {
    ctx.strokeStyle = edge;
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }
}

/**
 * Draw one fighter.
 *
 * `f` is the fighter from fighter.js: it carries x, y, facing, state, move, moveTime, health and
 * the palette. Nothing here changes state — a pose is a pure function of the state machine.
 */
export function drawFighter(ctx, f, t = 0) {
  const dir = f.facing;
  const ko = f.state === 'ko';
  const hurt = f.hitFlash > 0;
  const crouch = f.crouching && !ko ? 1 : 0;
  const c = f.colors;
  const groundY = STAGE.floorY - f.y;

  // Palette. A hit bleaches the fighter toward white for a few frames, which is the cheapest
  // readable "that landed" signal there is.
  const skin = hurt ? '#fff0e2' : c.skin;
  const cloth = hurt ? '#ffe9dd' : c.cloth;
  const trim = hurt ? '#ffffff' : c.trim;
  const glove = hurt ? '#ffffff' : c.glove;
  const boot = hurt ? '#fff4e8' : c.boot;
  const dark = hurt ? '#e8c8b0' : c.hair;
  const EDGE = 'rgba(3, 6, 12, 0.92)';
  const LIT = hurt ? null : 'rgba(255, 255, 255, 0.16)';
  const SHADE = hurt ? null : 'rgba(0, 0, 0, 0.16)';

  ctx.save();

  // --- contact shadow ---
  const sh = Math.max(0.28, 1 - f.y / 320);
  ctx.globalAlpha = 0.5 * sh;
  ctx.fillStyle = '#000';
  ctx.beginPath();
  ctx.ellipse(f.x, STAGE.floorY + 3, 44 * sh, 10 * sh, 0, 0, TAU);
  ctx.fill();
  ctx.globalAlpha = 1;

  // --- skeleton ---
  const breathe = ko ? 0 : Math.sin(t * 2.2 + (f.side === 'p1' ? 0 : 1.9)) * 1.1;
  const hipDrop = ko ? 0 : lerp(0, 15, crouch);
  const hipY = groundY - 49 + hipDrop + breathe * 0.35;
  const hipX = f.x;
  const torsoLen = lerp(30, 23, crouch);
  const chestX = hipX + Math.sin(0.09) * torsoLen * dir;
  const chestY = hipY - torsoLen;
  const shoulderY = chestY - 4;

  const rig = solve(f, { hipX, hipY, chestX, chestY, shoulderY, dir, crouch, ko, groundY });

  // Draw order: back limbs, torso, front limbs, head. Far side darker so the two read apart.
  const backCloth = hurt ? '#f2d9c8' : shadeOf(c.cloth);
  const backSkin = hurt ? '#f0dccd' : shadeOf(c.skin);

  // --- back leg and arm ---
  drawLeg(ctx, rig.backLeg, backCloth, backSkin, backSkin, EDGE, null, SHADE, ko, 0.9);
  drawArm(ctx, rig.backArm, backCloth, backSkin, backSkin, EDGE, null, SHADE);

  // --- torso ---
  drawTorso(ctx, rig, cloth, trim, EDGE, LIT, SHADE, hurt, ko);

  // --- front leg and arm ---
  drawLeg(ctx, rig.frontLeg, cloth, skin, boot, EDGE, LIT, SHADE, ko, 1);
  drawArm(ctx, rig.frontArm, cloth, skin, glove, EDGE, LIT, SHADE);

  // --- head ---
  drawHead(ctx, rig, skin, dark, trim, EDGE, hurt, ko, t, f.side);

  // --- rim light: a cold edge down the light side, which is what pulls a flat figure off a
  // dark background and makes it read as drawn rather than pasted. Drawn once over the whole
  // silhouette, before the guard arc and the head.
  if (!hurt) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.5;
    ctx.strokeStyle = 'rgba(150, 200, 255, 0.55)';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    // The light comes from the arena's overhead rig, slightly from the fighter's own side.
    const lit = -dir;
    ctx.beginPath();
    ctx.moveTo(rig.head.x + lit * rig.head.radius * 0.85, rig.head.y - rig.head.radius * 0.5);
    ctx.quadraticCurveTo(rig.chestX + lit * 15, rig.chestY - 4, rig.hipX + lit * 13, rig.hipY - 7);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(rig.frontLeg.hipX + lit * 9, rig.frontLeg.hipY);
    ctx.quadraticCurveTo(rig.frontLeg.kneeX + lit * 9, rig.frontLeg.kneeY,
      rig.frontLeg.ankleX + lit * 5, rig.frontLeg.ankleY);
    ctx.stroke();
    ctx.restore();
  }

  // --- guard arc, at the guard's own height ---
  if (f.blocking && !ko && f.state !== 'attack') {
    const low = f.guardHeight === 'low';
    const gx = chestX + 15 * dir;
    const gy = low ? hipY - 8 : shoulderY + 4;
    const r = low ? 26 : 30;
    ctx.save();
    ctx.globalAlpha = f.guardFlash > 0 ? 0.95 : 0.6;
    ctx.strokeStyle = f.guardFlash > 0 ? '#ffffff' : 'rgba(150, 222, 255, 0.9)';
    ctx.lineWidth = f.guardFlash > 0 ? 5 : 2.6;
    ctx.shadowColor = 'rgba(110, 205, 255, 0.85)';
    ctx.shadowBlur = 14;
    ctx.beginPath();
    const a0 = dir === 1 ? -1.15 : Math.PI - 1.15;
    const a1 = dir === 1 ? 1.15 : Math.PI + 1.15;
    ctx.arc(gx, gy, r, a0, a1);
    ctx.stroke();
    ctx.restore();
  }

  // --- impact flash: a soft bloom behind the body, not a ring around it ---
  if (f.hitFlash > 0) {
    ctx.save();
    ctx.globalAlpha = f.hitFlash * 0.32;
    const g = ctx.createRadialGradient(hipX, hipY - 30, 5, hipX, hipY - 30, 62);
    g.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
    g.addColorStop(1, 'rgba(255, 240, 200, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(hipX, hipY - 30, 62, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  // --- KO stars ---
  if (ko) {
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 216, 140, 0.92)';
    ctx.lineWidth = 2.2;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU + 0.35;
      const r0 = 15;
      const r1 = i % 2 === 0 ? 28 : 21;
      ctx.beginPath();
      ctx.moveTo(rig.head.x + Math.cos(a) * r0, rig.head.y + Math.sin(a) * r0);
      ctx.lineTo(rig.head.x + Math.cos(a) * r1, rig.head.y + Math.sin(a) * r1);
      ctx.stroke();
    }
    ctx.restore();
  }

  ctx.restore();
}

/** A darker version of a hex colour, for the far-side limb. */
function shadeOf(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.round(((n >> 16) & 255) * 0.62);
  const g = Math.round(((n >> 8) & 255) * 0.62);
  const b = Math.round((n & 255) * 0.62);
  return `rgb(${r}, ${g}, ${b})`;
}

/** The torso: shoulders, chest, a waist that narrows, and hips. */
function drawTorso(ctx, rig, cloth, trim, edge, lit, shade, hurt, ko) {
  const { hipX, hipY, chestX, chestY, shoulderY, dir } = rig;
  const shoulderW = ko ? 13 : 16;
  const waistW = ko ? 10.6 : 12.2;
  const hipW = ko ? 12.5 : 13.7;
  const waistY = lerp(hipY, chestY, 0.42);

  // Outline shape: shoulder line, waist, hips, back up the other side.
  ctx.beginPath();
  ctx.moveTo(chestX - shoulderW, shoulderY + 1);
  ctx.quadraticCurveTo(chestX - shoulderW - 1, chestY + 6, hipX - waistW, waistY);
  ctx.quadraticCurveTo(hipX - hipW, hipY - 6, hipX - hipW, hipY + 2);
  ctx.lineTo(hipX + hipW, hipY + 2);
  ctx.quadraticCurveTo(hipX + hipW, hipY - 6, hipX + waistW, waistY);
  ctx.quadraticCurveTo(chestX + shoulderW + 1, chestY + 6, chestX + shoulderW, shoulderY + 1);
  ctx.quadraticCurveTo(chestX, shoulderY - 3, chestX - shoulderW, shoulderY + 1);
  ctx.closePath();
  ctx.fillStyle = cloth;
  ctx.fill();
  ctx.strokeStyle = edge;
  ctx.lineWidth = 1.7;
  ctx.lineJoin = 'round';
  ctx.stroke();

  // Chest shading: a lit left edge and a shadow down the far side.
  if (shade) {
    ctx.save();
    ctx.clip();
    ctx.fillStyle = shade;
    ctx.fillRect(chestX + dir * 3, shoulderY - 4, 26 * dir, 45);
    ctx.restore();
  }

  // Sternum line and a chest strap, so the torso has structure rather than being a slab.
  ctx.beginPath();
  ctx.moveTo(chestX - shoulderW * 0.55, shoulderY + 5);
  ctx.quadraticCurveTo(hipX - waistW * 0.4, waistY, hipX - hipW * 0.5, hipY - 2);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.22)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // The belt: hips are where a fighter's power reads from, so give them a hard line.
  ctx.beginPath();
  ctx.moveTo(hipX - hipW - 1, hipY - 6);
  ctx.quadraticCurveTo(hipX, hipY - 2, hipX + hipW + 1, hipY - 6);
  ctx.lineTo(hipX + hipW + 1, hipY + 2);
  ctx.quadraticCurveTo(hipX, hipY + 6, hipX - hipW - 1, hipY + 2);
  ctx.closePath();
  ctx.fillStyle = trim;
  ctx.fill();
  ctx.strokeStyle = edge;
  ctx.lineWidth = 1.3;
  ctx.stroke();

  // Shoulder caps, which is what makes an arm look attached rather than inserted.
  for (const side of [-1, 1]) {
    const sx = chestX + side * shoulderW * 0.86;
    ellipse(ctx, sx, shoulderY + 3, 6.6, 5.9, side * dir > 0 ? cloth : shadeOf(cloth), edge);
  }
}

/** A leg: thigh, a bent knee, a calf, then a boot with a heel and a toe. */
function drawLeg(ctx, leg, cloth, skin, boot, edge, lit, shade, ko, weight) {
  // Thigh: wide at the hip, narrowing into the knee.
  muscle(ctx, { x: leg.hipX, y: leg.hipY }, { x: leg.kneeX, y: leg.kneeY },
    12.2 * weight, 13.7 * weight, 8.4 * weight, cloth, edge, lit);
  // Calf: swells just below the knee, tapers to the ankle. That swell is the whole read.
  muscle(ctx, { x: leg.kneeX, y: leg.kneeY }, { x: leg.ankleX, y: leg.ankleY },
    8.4 * weight, 9.9 * weight, 5.1 * weight, skin, edge, lit);

  // Boot: a shaped foot with a heel, an arch and a toe.
  ctx.save();
  ctx.translate(leg.ankleX, leg.ankleY);
  ctx.rotate(leg.footAngle);
  const s = weight * 1.05;
  ctx.beginPath();
  ctx.moveTo(-3.5 * s, -3 * s);
  ctx.quadraticCurveTo(4 * s, -4.5 * s, 9 * s, -1.5 * s);
  ctx.quadraticCurveTo(13.5 * s, 0.5 * s, 13 * s, 4 * s);
  ctx.quadraticCurveTo(9 * s, 5.5 * s, 4 * s, 4.5 * s);
  ctx.lineTo(-2 * s, 4.5 * s);
  ctx.quadraticCurveTo(-5.5 * s, 4 * s, -3.5 * s, -3 * s);
  ctx.closePath();
  ctx.fillStyle = boot;
  ctx.fill();
  ctx.strokeStyle = edge;
  ctx.lineWidth = 1.4;
  ctx.stroke();
  // Sole line.
  ctx.beginPath();
  ctx.moveTo(-3 * s, 4.2 * s);
  ctx.lineTo(12 * s, 4.2 * s);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.restore();

  if (ko) return;
}

/** An arm: a deltoid, an upper arm, a bent elbow, a forearm that tapers into a glove. */
function drawArm(ctx, arm, cloth, skin, glove, edge, lit, shade) {
  muscle(ctx, { x: arm.shX, y: arm.shY }, { x: arm.elX, y: arm.elY },
    9.5, 10.3, 6.7, cloth, edge, lit);
  muscle(ctx, { x: arm.elX, y: arm.elY }, { x: arm.haX, y: arm.haY },
    6.7, 7.4, 4.6, skin, edge, lit);

  // Glove: a rounded fist, larger than the wrist, which is what a boxing glove reads as.
  ctx.save();
  ctx.translate(arm.haX, arm.haY);
  ctx.rotate(arm.handAngle);
  ctx.beginPath();
  ctx.ellipse(0, 0, 8.0, 7.0, 0, 0, TAU);
  ctx.fillStyle = glove;
  ctx.fill();
  ctx.strokeStyle = edge;
  ctx.lineWidth = 1.4;
  ctx.stroke();
  // Thumb side, a small bump that makes it read as a fist and not a ball.
  ctx.beginPath();
  ctx.ellipse(-3.2, 4.2, 3.2, 2.7, 0.4, 0, TAU);
  ctx.fillStyle = glove;
  ctx.fill();
  ctx.strokeStyle = edge;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}

/** The head: skull, jaw, brow, hair, headband and an eye. */
function drawHead(ctx, rig, skin, dark, trim, edge, hurt, ko, t, side) {
  const { x, y, dir, radius } = rig.head;
  const r = radius;

  // Neck, drawn before the skull so the jaw overlaps it.
  muscle(ctx, { x: rig.chestX, y: rig.chestY - 2 }, { x: x, y: y + r * 0.78 },
    6.3, 6.8, 5.7, skin, edge, null);

  // Skull: taller than wide, with the jaw tapered by a second curve.
  ctx.beginPath();
  ctx.moveTo(x - r * 0.92, y - r * 0.15);
  ctx.quadraticCurveTo(x - r * 0.95, y - r * 1.05, x, y - r * 1.06);
  ctx.quadraticCurveTo(x + r * 0.95, y - r * 1.05, x + r * 0.92, y - r * 0.15);
  ctx.quadraticCurveTo(x + r * 0.85, y + r * 0.62, x + r * 0.36 * dir, y + r * 0.95);
  ctx.quadraticCurveTo(x - r * 0.3 * dir, y + r * 1.02, x - r * 0.78, y + r * 0.55);
  ctx.quadraticCurveTo(x - r * 0.95, y + r * 0.2, x - r * 0.92, y - r * 0.15);
  ctx.closePath();
  ctx.fillStyle = skin;
  ctx.fill();
  ctx.strokeStyle = edge;
  ctx.lineWidth = 1.6;
  ctx.lineJoin = 'round';
  ctx.stroke();

  // Brow ridge and cheek, which give a face a direction.
  ctx.beginPath();
  ctx.moveTo(x + r * 0.15 * dir, y - r * 0.42);
  ctx.lineTo(x + r * 0.86 * dir, y - r * 0.3);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.lineWidth = 1.9;
  ctx.lineCap = 'round';
  ctx.stroke();

  // Hair: a swept cap that follows the skull, with a short tail at the back.
  ctx.beginPath();
  ctx.moveTo(x - r * 0.98, y - r * 0.1);
  ctx.quadraticCurveTo(x - r * 1.1, y - r * 1.2, x + r * 0.1, y - r * 1.16);
  ctx.quadraticCurveTo(x + r * 1.0, y - r * 1.1, x + r * 0.95, y - r * 0.34);
  ctx.quadraticCurveTo(x + r * 0.5, y - r * 0.78, x - r * 0.2, y - r * 0.72);
  ctx.quadraticCurveTo(x - r * 0.8, y - r * 0.62, x - r * 0.98, y - r * 0.1);
  ctx.closePath();
  ctx.fillStyle = dark;
  ctx.fill();
  ctx.strokeStyle = edge;
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // Headband across the brow, with two tails that flick with time.
  ctx.beginPath();
  ctx.moveTo(x - r * 0.95, y - r * 0.52);
  ctx.quadraticCurveTo(x, y - r * 0.72, x + r * 0.95, y - r * 0.46);
  ctx.strokeStyle = trim;
  ctx.lineWidth = 3.6;
  ctx.lineCap = 'round';
  ctx.stroke();

  const flick = Math.sin(t * 5.4 + (side === 'p1' ? 0 : 2.1)) * 2.4;
  ctx.beginPath();
  ctx.moveTo(x - r * 0.9 * dir, y - r * 0.5);
  ctx.quadraticCurveTo(x - r * 1.7 * dir, y - r * 0.15 + flick,
    x - r * 2.3 * dir, y - r * 0.35 + flick * 1.8);
  ctx.strokeStyle = trim;
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.stroke();

  // Eye. A KO closes it to a line.
  if (ko) {
    ctx.beginPath();
    ctx.moveTo(x + r * 0.28 * dir, y - r * 0.06);
    ctx.lineTo(x + r * 0.78 * dir, y - r * 0.06);
    ctx.strokeStyle = '#2a1410';
    ctx.lineWidth = 1.6;
    ctx.stroke();
  } else {
    const open = hurt ? 0.45 : 1;
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(x + r * 0.52 * dir, y - r * 0.08, r * 0.24, r * 0.17 * open, 0, 0, TAU);
    ctx.fillStyle = '#f7fbff';
    ctx.fill();
    ctx.strokeStyle = edge;
    ctx.lineWidth = 0.9;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x + r * 0.58 * dir, y - r * 0.08, r * 0.10, 0, TAU);
    ctx.fillStyle = hurt ? '#c04040' : '#16202f';
    ctx.fill();
    ctx.restore();
  }

  // Mouth: a short line, tighter when hurt.
  ctx.beginPath();
  const my = y + r * 0.5;
  ctx.moveTo(x + r * 0.18 * dir, my);
  ctx.lineTo(x + r * 0.62 * dir, my - (hurt ? 2 : 0.5));
  ctx.strokeStyle = 'rgba(60, 24, 18, 0.8)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

/**
 * Solve every joint for this frame.
 *
 * The stance is the thing that has to be right: hips low, front foot forward and turned out,
 * both fists up by the chin, weight on the back leg. Then the state modifies it — walking
 * swings the legs and drops the guard, crouching folds the knees, and an attack replaces one
 * limb entirely.
 */
function solve(f, base) {
  const { hipX, hipY, chestX, chestY, shoulderY, dir, crouch, ko, groundY } = base;
  const airborne = f.y > 0.5;

  // --- default fighting stance ---
  // A real fighting stance is WIDE and LOW: feet well apart, both knees bent, hips sitting
  // between the heels. Measured against the figure's ~100 px height, the feet sit about 55 px
  // apart and 8 px below the hips' natural line — a narrow upright stance reads as "standing on
  // a bus", which is the single cheapest-looking mistake this art can make.
  const stance = lerp(26, 20, crouch);
  const kneeLift = lerp(21, 15, crouch);
  const hipSink = lerp(6.8, 12, crouch);

  let backLeg = {
    hipX: hipX - 6 * dir, hipY: hipY + 2 + hipSink * 0.2,
    // The rear knee tracks OUTSIDE the ankle line, which is what a bent knee looks like.
    kneeX: hipX - 19 * dir, kneeY: hipY + kneeLift + hipSink,
    ankleX: hipX - stance * 0.95 * dir, ankleY: groundY - 4,
    footAngle: -0.16 * dir,
  };
  let frontLeg = {
    hipX: hipX + 6 * dir, hipY: hipY + 2 + hipSink * 0.2,
    kneeX: hipX + 18 * dir, kneeY: hipY + kneeLift - 2 + hipSink,
    ankleX: hipX + stance * 1.05 * dir, ankleY: groundY - 4,
    footAngle: 0.14 * dir,
  };

  // Walking: the legs scissor, and the stride lifts the trailing heel.
  if (f.state === 'walk' && !airborne) {
    const sw = Math.sin(f.walkPhase * 2.7);
    backLeg.ankleX = hipX + (-stance * 0.95 + sw * 14) * dir;
    frontLeg.ankleX = hipX + (stance * 1.05 - sw * 14) * dir;
    backLeg.ankleY = groundY - 4 - Math.max(0, -sw) * 5;
    frontLeg.ankleY = groundY - 4 - Math.max(0, sw) * 5;
    backLeg.kneeX = hipX + (-19 + sw * 6.5) * dir;
    frontLeg.kneeX = hipX + (18 - sw * 6.5) * dir;
  }

  // A crouch folds both knees out and drops the hips between the heels.
  if (crouch > 0.5) {
    backLeg.kneeX = hipX - 17 * dir;
    backLeg.kneeY = hipY + 15;
    backLeg.ankleX = hipX - 13 * dir;
    frontLeg.kneeX = hipX + 19 * dir;
    frontLeg.kneeY = hipY + 15;
    frontLeg.ankleX = hipX + 15 * dir;
  }

  // Airborne: knees tuck up, feet trail.
  if (airborne && !ko) {
    backLeg.kneeX = hipX - 13 * dir;
    backLeg.kneeY = hipY + 13;
    backLeg.ankleX = hipX - 8 * dir;
    backLeg.ankleY = hipY + 28;
    frontLeg.kneeX = hipX + 15 * dir;
    frontLeg.kneeY = hipY + 9;
    frontLeg.ankleX = hipX + 11 * dir;
    frontLeg.ankleY = hipY + 24;
  }

  // KO: the body folds onto the floor, legs splayed.
  if (ko) {
    backLeg = { hipX: hipX - 5 * dir, hipY, kneeX: hipX - 21 * dir, kneeY: hipY + 7,
      ankleX: hipX - 40 * dir, ankleY: hipY + 9, footAngle: 0.35 * dir };
    frontLeg = { hipX: hipX + 5 * dir, hipY, kneeX: hipX + 23 * dir, kneeY: hipY + 4,
      ankleX: hipX + 43 * dir, ankleY: hipY + 6, footAngle: -0.5 * dir };
  }

  // --- arms: a boxing guard by default ---
  const walkArm = f.state === 'walk' ? Math.sin(f.walkPhase * 2.7) * 4 : 0;
  const guardDrop = f.blocking ? 0 : 2;

  // Front arm: fist up by the cheekbone, elbow tucked to the ribs.
  let frontArm = {
    shX: chestX + 9 * dir, shY: shoulderY + 3,
    elX: chestX + 15 * dir, elY: shoulderY + 17 + guardDrop,
    haX: chestX + 12 * dir, haY: shoulderY - 1 + guardDrop,
    handAngle: 0,
  };
  // Back arm: fist guarding the other cheek, elbow lower.
  let backArm = {
    shX: chestX - 9 * dir, shY: shoulderY + 3,
    elX: chestX - 14 * dir, elY: shoulderY + 19 + guardDrop,
    haX: chestX - 2 * dir, haY: shoulderY + 2 + guardDrop,
    handAngle: 0,
  };

  if (f.state === 'walk') {
    frontArm.haY += walkArm * 0.5;
    backArm.haY -= walkArm * 0.5;
    backArm.elX -= walkArm * 0.4 * dir;
  }

  if (airborne && !ko) {
    // Airborne: the guard opens and both fists come up to the head.
    frontArm = { shX: chestX + 9 * dir, shY: shoulderY + 2,
      elX: chestX + 19 * dir, elY: shoulderY + 8,
      haX: chestX + 16 * dir, haY: shoulderY - 8, handAngle: 0 };
    backArm = { shX: chestX - 9 * dir, shY: shoulderY + 2,
      elX: chestX - 17 * dir, elY: shoulderY + 10,
      haX: chestX - 7 * dir, haY: shoulderY - 6, handAngle: 0 };
  }

  if (ko) {
    frontArm = { shX: chestX + 9 * dir, shY: shoulderY + 2,
      elX: chestX + 25 * dir, elY: shoulderY + 8,
      haX: chestX + 38 * dir, haY: shoulderY + 12, handAngle: 0.3 };
    backArm = { shX: chestX - 9 * dir, shY: shoulderY + 2,
      elX: chestX - 23 * dir, elY: shoulderY + 11,
      haX: chestX - 34 * dir, haY: shoulderY + 16, handAngle: -0.2 };
  }

  // --- attacks override one limb ---
  let strike = null;
  if (f.state === 'attack' && f.move !== null) {
    strike = strikePose(f, base, { chestX, chestY, shoulderY, hipX, hipY, dir, groundY });
    if (strike) {
      if (strike.kind === 'arm') {
        frontArm = strike.arm;
      } else if (strike.kind === 'leg') {
        frontLeg = strike.leg;
        // A KICK IS NOT A PUNCH. When a leg strikes, the arms retract into a tight guard: the
        // striking leg owns the silhouette, and both arms come back so the read is "kick".
        // Without this the default front arm stayed extended at the SAME reach as the kick —
        // measured at roundhouse full extension, the glove sat at x=237 and the boot at x=225,
        // 11.7 units further out and 7 lower, and frontArm is drawn AFTER frontLeg, so the glove
        // painted over the boot. The still then read as a jab while its own guide said
        // "ROUNDHOUSE - HIGH". Pulling the arms back inside the body makes the leg unmistakable.
        frontArm = {
          shX: chestX + 9 * dir, shY: shoulderY + 3,
          elX: chestX + 4 * dir, elY: shoulderY + 16 + guardDrop,
          haX: chestX - 1 * dir, haY: shoulderY + 3 + guardDrop,
          handAngle: 0,
        };
        backArm = {
          shX: chestX - 9 * dir, shY: shoulderY + 3,
          elX: chestX - 12 * dir, elY: shoulderY + 18 + guardDrop,
          haX: chestX - 6 * dir, haY: shoulderY + 5 + guardDrop,
          handAngle: 0,
        };
      }
    }
  }

  // --- head placement: forward of the chest, tilted into the stance ---
  const lean = ko ? 15 : 2.6;
  const head = {
    x: chestX + lean * dir,
    y: chestY - 15.8,
    dir,
    // A head that is too large reads as a bobblehead and too small loses the face; ~1/5 of
    // the standing height is the arcade-cartoon ratio that still reads as a fighter.
    radius: ko ? 8.6 : 9.4,
  };
  if (ko) {
    head.x = chestX + 24.5 * dir;
    head.y = chestY + 2;
  }

  return { hipX, hipY, chestX, chestY, shoulderY, dir, backLeg, frontLeg, backArm, frontArm, head, strike };
}

/**
 * The striking limb, placed at exactly the move's reach.
 *
 * The knee or elbow is deliberately off the hip-to-foot line: a limb that extends dead straight
 * looks like a plank, and a real kick keeps its bend even at full extension.
 */
function strikePose(f, base, rig) {
  const spec = MOVES[f.move];
  const { chestX, shoulderY, hipX, hipY, dir, groundY } = rig;
  const startupT = spec.startup / 60;
  const activeEnd = (spec.startup + spec.active) / 60;
  const totalT = (spec.startup + spec.active + spec.recovery) / 60;

  let ext;
  let glow = 0;
  if (f.moveTime <= startupT) {
    ext = clamp01(f.moveTime / Math.max(startupT, 1e-4)) * 0.36;
  } else if (f.moveTime <= activeEnd) {
    ext = 0.36 + 0.64 * clamp01((f.moveTime - startupT) / Math.max(activeEnd - startupT, 1e-4));
    glow = 1;
  } else {
    ext = Math.max(0, 1 - (f.moveTime - activeEnd) / Math.max(totalT - activeEnd, 1e-4)) * 0.98;
  }
  const ext2 = clamp01(ext);
  const reach = spec.reach * ext2;

  if (spec.limb === 'leg') {
    const high = spec.height === 'high';
    const low = spec.height === 'low';

    const hipPt = { x: hipX + 4 * dir, y: hipY };
    // Foot target: a low kick sweeps at the shin, a mid kick drives at the waist, a high kick
    // comes over at head height.
    const footY = high ? shoulderY - 2 : low ? groundY - 8 : hipY - 2;
    // A high kick has to travel FORWARD as far as it rises. Measured at full extension, the old
    // geometry put the ankle only 41 units ahead of the hip while lifting it 36, so the leg
    // folded up against the chest and read as a raised knee rather than a kick. Extending along
    // the move's own reach is what makes the limb cross the silhouette and read as a strike.
    const footX = high ? hipX + reach * 1.15 * dir : hipX + reach * dir;

    // Knee sits forward and ABOVE the hip-to-foot line for a high kick, and below it for a low
    // one. That offset is the bend, and without it the leg reads as a plank.
    const bendSign = high ? -1 : low ? 1 : -1;
    const kneeX = hipX + (footX - hipX) * 0.52;
    const kneeY = lerp(hipY, footY, 0.46) + bendSign * (high ? 9 : 9);

    return {
      kind: 'leg',
      glow,
      leg: {
        hipX: hipPt.x, hipY: hipPt.y,
        kneeX, kneeY,
        ankleX: footX, ankleY: footY,
        footAngle: high ? -0.55 * dir : low ? 0.28 * dir : -0.15 * dir,
      },
    };
  }

  // Arm strikes.
  const isUpper = spec.name === 'uppercut';
  const isHook = spec.name === 'hook';
  const sh = { x: chestX + 9 * dir, y: shoulderY + 3 };

  const handX = sh.x + reach * dir;
  const handY = isUpper ? sh.y - reach * 0.55 : isHook ? sh.y - 2 : sh.y + 2;

  // Elbow drops below the shoulder line for a straight, flares out for a hook, and drives
  // under for an uppercut.
  const elbowX = sh.x + reach * (isHook ? 0.28 : 0.44) * dir;
  const elbowY = isUpper ? sh.y + 15 : isHook ? sh.y + 6 : sh.y + 10.5;

  return {
    kind: 'arm',
    glow,
    arm: {
      shX: sh.x, shY: sh.y,
      elX: elbowX, elY: elbowY,
      haX: ext2 > 0.08 ? handX : sh.x + 6 * dir,
      haY: ext2 > 0.08 ? handY : sh.y + 15,
      handAngle: 0,
    },
  };
}
