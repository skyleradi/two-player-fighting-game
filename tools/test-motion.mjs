// Unit tests for the motion parser. Run: node tools/test-motion.mjs
//
// These exist because a motion parser fails in ways that are invisible in a screenshot: a
// quarter-circle that never fires, a dash that fires on a held direction, a dragon punch that
// resolves as a fireball. Each case below is one of those failures.
import { MotionBuffer, readDirection, resolveCommand, MOTION_WINDOW } from '../game/src/motion.js';
import { COMMANDS } from '../game/src/config.js';

let pass = 0;
const fails = [];
function check(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) pass += 1;
  else fails.push(`${name}\n    got  ${JSON.stringify(got)}\n    want ${JSON.stringify(want)}`);
}

/** Feed a list of directions, one per frame. */
function feed(dirs) {
  const b = new MotionBuffer();
  for (const d of dirs) b.push(d);
  return b;
}

// ---- readDirection: facing-relative numpad ----
const pad = (o) => ({ left: false, right: false, back: false, jump: false, down: false, attack: false, ...o });
check('facing right, right held  -> 6', readDirection(pad({ right: true }), 1), '6');
check('facing right, left held   -> 4', readDirection(pad({ left: true }), 1), '4');
check('facing left,  left held   -> 6 (toward)', readDirection(pad({ left: true }), -1), '6');
check('facing left,  right held  -> 4 (away)', readDirection(pad({ right: true }), -1), '4');
check('down only                -> 2', readDirection(pad({ down: true }), 1), '2');
check('down + toward            -> 3', readDirection(pad({ down: true, right: true }), 1), '3');
check('neutral                  -> 5', readDirection(pad({}), 1), '5');
check('jump + toward            -> 9', readDirection(pad({ jump: true, right: true }), 1), '9');

// ---- quarter circle 236 ----
check('clean 2,3,6 matches 236', feed(['2', '3', '6']).matches('236'), true);
check('noisy 2,3,5,3,6 matches 236', feed(['2', '3', '5', '3', '6']).matches('236'), true);
check('6 alone does NOT match 236', feed(['6']).matches('236'), false);
check('2,6 (no 3) does NOT match 236 — direction order matters', feed(['2', '6']).matches('236'), false);
check('6,3,2 does not match 236 (reversed)', feed(['6', '3', '2']).matches('236'), false);

// ---- a stale 6 must not complete a motion it never finished ----
const stale = feed(['6', '5', '5', '5', '5', '5', '5', '5', '5', '5', '5', '5', '5', '5', '5', '5', '5', '5', '5', '2']);
check('old 6 outside the window does not complete 236', stale.matches('236'), false);

// ---- dragon punch 623 must win over 236 ----
const dp = feed(['6', '2', '3']);
check('6,2,3 matches 623', dp.matches('623'), true);
check('resolves 623 to ascent, not surge', resolveCommand(COMMANDS, dp, ['P']), 'ascent');

// ---- dash 66 ----
const dash = feed(['6', '5', '6']);
check('6,5,6 is a dash', dash.dashed(), true);
check('held 6 (one entry) is NOT a dash', feed(['6']).dashed(), false);
check('dash resolves to dashelbow', resolveCommand(COMMANDS, dash, ['P']), 'dashelbow');

// ---- a quarter-circle's trailing 6 must not read as a dash ----
const qc = feed(['2', '3', '6']);
check('2,3,6 is not a dash', qc.dashed(), false);
check('2,3,6 with P resolves to surge', resolveCommand(COMMANDS, qc, ['P']), 'surge');

// ---- kicks and punches pick different moves ----
const qc2 = feed(['2', '1', '4']);
check('2,1,4 parses as 214', qc2.matches('214'), true);
check('214 with K resolves to tempest', resolveCommand(COMMANDS, qc2, ['K']), 'tempest');
check('214 with P resolves to nothing', resolveCommand(COMMANDS, qc2, ['P']), null);

// ---- button pairs need no motion ----
check('H alone resolves to grab or breaker (a pair command)', ['grab', 'breaker'].includes(resolveCommand(COMMANDS, new MotionBuffer(), ['H'])), true);
check('no button resolves to nothing', resolveCommand(COMMANDS, feed(['2', '3', '6']), []), null);

// ---- window expiry ----
const aged = new MotionBuffer();
for (const d of ['2', '3']) aged.push(d);
for (let i = 0; i < MOTION_WINDOW + 4; i++) aged.push('5');
aged.push('6');
check('a motion older than the window is forgotten', aged.matches('236'), false);

console.log(`${pass} passed, ${fails.length} failed`);
if (fails.length) {
  console.error('\nFAILURES:');
  for (const f of fails) console.error(' -', f);
  process.exitCode = 1;
}
