// Drives the real game in a real browser and captures the four screenshots the entry ships.
//
// Every shot is a render of the game at a named moment, driven by the game's own scripted seek
// (?shot=), so nothing is staged that the code cannot produce. After each capture the script
// reads the live match state back out of the page and asserts it matches the claim the filename
// makes — a shot labelled "combo" must have a combo on the counter, a shot labelled "finish"
// must have a winner. Without that check a stale build produces a plausible picture of the
// wrong moment, which is the failure mode this file exists to prevent.
import { chromium } from 'playwright';
import { startServer } from './serve.mjs';
import { mkdir, writeFile } from 'node:fs/promises';

const SHOTS = [
  { name: '1-standoff', shot: 'start', claim: 'both fighters standing, round card up' },
  { name: '2-exchange', shot: 'play', claim: 'a move is out with its range guide' },
  { name: '3-combo', shot: 'combo', claim: 'a combo counter is on screen' },
  { name: '4-finish', shot: 'end', claim: 'a knockout and a match winner' },
];

const OUT = new URL('../screenshots/', import.meta.url).pathname;

const { server, port } = await startServer(0);
const browser = await chromium.launch({ args: ['--force-color-profile=srgb'] });
const page = await browser.newPage({ viewport: { width: 1000, height: 620 }, deviceScaleFactor: 1 });

const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}\n${e.stack ?? ''}`));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(`console.error: ${m.text()}`);
});

await mkdir(OUT, { recursive: true });

const results = [];
for (const spec of SHOTS) {
  const url = `http://127.0.0.1:${port}/?shot=${spec.shot}&seed=7`;
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game?.ready === true, { timeout: 15000 });

  // Read the live state back so the claim can be checked instead of assumed.
  const state = await page.evaluate(() => {
    const g = window.__game;
    const m = g.match;
    const attacking = [m.p1, m.p2].filter((f) => f.state === 'attack').map((f) => f.move);
    return {
      phase: m.phase,
      round: m.round,
      clock: Math.ceil(m.clock),
      p1Health: m.p1.health,
      p2Health: m.p2.health,
      combo: m.combo,
      winner: m.winner,
      roundWinner: m.roundWinner,
      attacking,
      p1State: m.p1.state,
      p2State: m.p2.state,
      sparks: g.sparks.length,
    };
  });

  const file = `${OUT}${spec.name}.jpg`;
  // The canvas only: the page chrome is not part of the game.
  const canvas = page.locator('#screen');
  await canvas.screenshot({ path: file, type: 'jpeg', quality: 88 });

  results.push({ ...spec, state, file });
  console.log(`${spec.name}: ${spec.claim}`);
  console.log(`  phase=${state.phase} round=${state.round} clock=${state.clock}` +
    ` hp=${state.p1Health}/${state.p2Health} attacking=[${state.attacking.join(',')}]` +
    ` combo=${state.combo.count} winner=${state.winner} sparks=${state.sparks}`);
}

await browser.close();
server.close();

if (errors.length > 0) {
  console.error('\nBROWSER ERRORS:');
  for (const e of errors) console.error(' ', e);
  process.exitCode = 1;
}

// Assert the shots say what their names say. A shot that fails here is not shippable.
const failures = [];
const by = Object.fromEntries(results.map((r) => [r.name, r.state]));
if (!(by['1-standoff'].phase === 'ready')) failures.push('1-standoff: not on the round card');
if (by['2-exchange'].attacking.length === 0) failures.push('2-exchange: no move out');
if (by['3-combo'].combo.count < 2) failures.push(`3-combo: combo is ${by['3-combo'].combo.count}, wanted >= 2`);
if (!(by['4-finish'].winner)) failures.push('4-finish: no match winner');
// A shot must also be a moment, not a pose: somebody has to be hurt, airborne or mid-move.
const dynamic = results.some((r) =>
  r.state.attacking.length > 0 || r.state.sparks > 0 || r.state.p1State === 'hitstun'
  || r.state.p2State === 'hitstun' || r.state.p1State === 'juggle' || r.state.p2State === 'juggle');
if (!dynamic) failures.push('no shot shows a hit in progress');

await writeFile(new URL('../screenshots/state.json', import.meta.url).pathname,
  JSON.stringify({ results, failures }, null, 2));

if (failures.length > 0) {
  console.error('\nCLAIM FAILURES:');
  for (const f of failures) console.error(' ', f);
  process.exitCode = 1;
} else {
  console.log('\nall four shots match their claims');
}
