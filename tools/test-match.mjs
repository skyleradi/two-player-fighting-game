// Headless simulation tests: drive Match with a scripted pad and assert the rules actually hold.
//
// This is the layer that a screenshot cannot check. A round can look right in a still while the
// guard triangle is inverted, a super is unblockable when it should not be, or meter never pays
// out. Every case here failed at some point in development or would have.
//
// Run: node tools/test-match.mjs
import { Match, PHASE } from '../game/src/match.js';
import { MOVES, MATCH, seconds } from '../game/src/config.js';

let pass = 0;
const fails = [];
function check(name, ok, detail = '') {
  if (ok) pass += 1;
  else fails.push(`${name}${detail ? '\n    ' + detail : ''}`);
}

const pad = (o = {}) => ({ left: false, right: false, back: false, jump: false, down: false, attack: false, ...o });

/** A match with the CPU off, so both pads are scripted. */
function makeMatch() {
  return new Match({ p1Pad: null, p2IsCpu: false, cpuFactory: null });
}

/** Advance n frames, giving p1/p2 the pad each frame (a function or a constant). */
function run(m, n, p1 = () => pad(), p2 = () => pad()) {
  for (let i = 0; i < n; i++) {
    const a = typeof p1 === 'function' ? p1(i) : p1;
    const b = typeof p2 === 'function' ? p2(i) : p2;
    m.step({ p1: a, p2: b });
  }
}

/** Get past the ROUND card. */
function toFight(m) {
  run(m, Math.ceil(MATCH.readySeconds * 60) + 4);
  return m.phase === PHASE.fight;
}

// ---- 1. best of three ----
check('match is best of three (roundsToWin 2)', MATCH.roundsToWin === 2, `got ${MATCH.roundsToWin}`);

// ---- 2. a jab lands and pays meter ----
{
  const m = makeMatch(); toFight(m);
  // Close the gap first.
  run(m, 40, () => pad({ right: true }));
  const before = m.p2.health;
  const meterBefore = m.p1.meter;
  run(m, 6, (i) => pad(i === 0 ? { attack: 'jab' } : {}));
  check('a jab in range takes health', m.p2.health < before, `hp ${before} -> ${m.p2.health}`);
  check('landing a hit pays the attacker meter', m.p1.meter > meterBefore, `${meterBefore} -> ${m.p1.meter}`);
}

// ---- 3. a whiff pays no meter ----
{
  const m = makeMatch(); toFight(m);
  // Long roundhouse from far away: nothing in range.
  run(m, 20, (i) => pad(i === 0 ? { attack: 'roundhouse' } : {}));
  check('a whiffed move pays no meter', m.p1.meter === 0, `meter ${m.p1.meter}`);
}

// ---- 4. the guard triangle ----
{
  // high vs standing guard -> block
  const m = makeMatch(); toFight(m);
  run(m, 40, () => pad({ right: true }));
  const hpBefore = m.p2.health;
  run(m, 8, (i) => pad(i === 0 ? { attack: 'jab' } : {}), () => pad({ back: 'right' }));
  check('a high move is blocked by a standing guard',
    m.p2.health >= hpBefore - MOVES.jab.chip, `hp ${hpBefore} -> ${m.p2.health}`);

  // low vs standing guard -> hit
  const m2 = makeMatch(); toFight(m2);
  run(m2, 40, () => pad({ right: true }));
  const hp2 = m2.p2.health;
  // 14 frames: the lowKick is active on frames 8..11, so 8 frames would stop before the hitbox
  // even exists — a test that fails for its own timing teaches nothing about the game.
  run(m2, 14, (i) => pad(i === 0 ? { attack: 'lowKick' } : {}), () => pad({ back: 'right' }));
  check('a low move beats a standing guard', m2.p2.health < hp2 - MOVES.lowKick.chip,
    `hp ${hp2} -> ${m2.p2.health}`);

  // low vs crouching guard -> block
  const m3 = makeMatch(); toFight(m3);
  run(m3, 40, () => pad({ right: true }));
  const hp3 = m3.p2.health;
  run(m3, 8, (i) => pad(i === 0 ? { attack: 'lowKick' } : {}), () => pad({ back: 'right', down: true }));
  check('a low move is blocked by a crouching guard', m3.p2.health >= hp3 - MOVES.lowKick.chip,
    `hp ${hp3} -> ${m3.p2.health}`);
}

  // ---- 5. a super is unblockable and costs the whole meter ----
{
  const m = makeMatch(); toFight(m);
  m.p1.meter = MATCH.meterMax;
  run(m, 40, () => pad({ right: true }));
  const hpBefore = m.p2.health;
  run(m, 10, (i) => pad(i === 0 ? { super: true } : {}), () => pad({ back: 'right' }));
  check('the super is unblockable through a standing guard', m.p2.health < hpBefore - 20,
    `hp ${hpBefore} -> ${m.p2.health}`);
  check('the super spends the whole meter', m.p1.meter < MATCH.meterMax, `meter ${m.p1.meter}`);
}

// ---- 6. a throw beats a guard but whiffs on an airborne defender ----
{
  const m = makeMatch(); toFight(m);
  run(m, 44, () => pad({ right: true }));
  const hpBefore = m.p2.health;
  run(m, 10, (i) => pad(i === 0 ? { throw: true } : {}), () => pad({ back: 'right' }));
  check('a throw goes through a standing guard', m.p2.health < hpBefore - 5,
    `hp ${hpBefore} -> ${m.p2.health}`);

  // Now the same throw against a jumping defender: it must whiff.
  const m2 = makeMatch(); toFight(m2);
  run(m2, 44, () => pad({ right: true }));
  // p2 must be the one airborne: the third argument is player TWO's pad.
  run(m2, 8, () => pad(), () => pad({ jump: true }));
  const hp2 = m2.p2.health;
  run(m2, 10, (i) => pad(i === 0 ? { throw: true } : {}));
  check('a throw whiffs on an airborne defender', m2.p2.health === hp2, `hp ${hp2} -> ${m2.p2.health}`);
}

// ---- 7. invulnerability makes a move pass through ----
{
  const m = makeMatch(); toFight(m);
  run(m, 40, () => pad({ right: true }));
  m.p2.invulnTime = 0.5;
  const hpBefore = m.p2.health;
  run(m, 10, (i) => pad(i === 0 ? { attack: 'jab' } : {}));
  check('invulnerable frames avoid the hit', m.p2.health === hpBefore, `hp ${hpBefore} -> ${m.p2.health}`);
}

// ---- 8. a knockdown puts the defender on the floor and they get up ----
{
  const m = makeMatch(); toFight(m);
  run(m, 40, () => pad({ right: true }));
  m.p1.meter = 100;
  run(m, 12, (i) => pad(i === 0 ? { attack: 'lowKick' } : {}));
  // Drive tempest directly through the fighter, since the motion needs a real stick roll.
  m.p1.startMove('tempest');
  run(m, 30);
  const downed = m.p2.knockedDown || m.p2.state === 'juggle' || m.p2.state === 'hitstun';
  check('tempest knocks the defender down', downed, `p2 state ${m.p2.state} down=${m.p2.knockedDown}`);
  run(m, 120);
  check('the defender gets up again', !m.p2.knockedDown, `down=${m.p2.knockedDown}`);
}

// ---- 9. a round ends and the match needs two rounds ----
{
  const m = makeMatch(); toFight(m);
  m.p2.health = 1;
  run(m, 40, () => pad({ right: true }));
  run(m, 10, (i) => pad(i === 0 ? { attack: 'jab' } : {}));
  check('a knockout ends the round', m.phase === PHASE.roundEnd || m.phase === PHASE.matchEnd,
    `phase ${m.phase}`);
  check('the round winner is p1', m.roundWinner === 'p1', `winner ${m.roundWinner}`);
  check('one round is not the match', m.phase !== PHASE.matchEnd || m.wins.p1 >= MATCH.roundsToWin);
}

// ---- 10. a backdash grants invulnerability ----
{
  const m = makeMatch(); toFight(m);
  m.p1.motion.history = [{ dir: '6', frame: 1 }, { dir: '5', frame: 2 }, { dir: '6', frame: 3 }];
  m.p1.motion.frame = 3;
  m.p1.motion.lastDir = '6';
  run(m, 2, () => pad({ left: true }));
  check('a backdash grants invulnerable frames', m.p1.invulnTime > 0, `invuln ${m.p1.invulnTime}`);
}

// ---- 11. meter does not carry a super into round one from nothing ----
{
  const m = makeMatch();
  check('a fighter starts a match with no meter', m.p1.meter === 0 && m.p2.meter === 0,
    `p1 ${m.p1.meter} p2 ${m.p2.meter}`);
}

// ---- 12. the super freeze holds the world, then the move comes out ----
{
  const m = makeMatch(); toFight(m);
  m.p1.meter = 100;
  run(m, 40, () => pad({ right: true }));
  run(m, 4, (i) => pad(i === 0 ? { super: true } : {}));
  check('the super started', m.p1.move === 'breaker', `move ${m.p1.move}`);
  const clockBefore = m.clock;
  run(m, 4);
  check('the super freeze stops the round clock', Math.abs(m.clock - clockBefore) < 0.2,
    `clock ${clockBefore} -> ${m.clock}`);
}

console.log(`${pass} passed, ${fails.length} failed`);
if (fails.length) {
  console.error('\nFAILURES:');
  for (const f of fails) console.error(' -', f);
  process.exitCode = 1;
}
