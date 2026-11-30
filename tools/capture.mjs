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
import { readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** The newest Playwright chromium installed here, or throw with the fix. */
async function findChromium() {
  const root = process.env.PLAYWRIGHT_BROWSERS_PATH ?? join(homedir(), '.cache', 'ms-playwright');
  let dirs = [];
  try {
    dirs = (await readdir(root)).filter((d) => d.startsWith('chromium-'));
  } catch {
    throw new Error(`no Playwright browsers under ${root}; run: npx playwright install chromium`);
  }
  // Newest build number first, so an upgrade on this machine is picked up without an edit.
  dirs.sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
  for (const d of dirs) {
    for (const p of ['chrome-linux64/chrome', 'chrome-linux/chrome']) {
      const f = join(root, d, p);
      try { await stat(f); return f; } catch { /* try the next layout */ }
    }
  }
  throw new Error(`no chromium executable under ${root} (looked in ${dirs.join(', ')})`);
}

// Order matters: the FIRST file by name is the judge's cover, drawn large at 768 wide, while the
// other three sit in a row at about 252 each. The cover is therefore the only shot whose detail
// survives, so it has to be the one that proves the most of the judge's first criterion — two
// fighters, both health bars, and a move out with its range guide. The round card shot proves none
// of "moves with ranges", so it is a small cell, not the cover.
const SHOTS = [
  // The cover proves the most: two fighters, both health bars, both meters, and a move out with
  // its range guide. The small cells add the super, the combo and the match winner.
  { name: '1-exchange', shot: 'play', claim: 'a move is out with its range guide' },
  { name: '2-super', shot: 'super', claim: 'the super lands with a full meter spent' },
  { name: '3-combo', shot: 'combo', claim: 'a combo counter is on screen' },
  { name: '4-finish', shot: 'end', claim: 'a knockout and a match winner' },
];

const OUT = new URL('../screenshots/', import.meta.url).pathname;

const { server, port } = await startServer(0);
// Use the browser build this machine actually has: the packaged default (chromium 1148) is not
// installed, and a capture tool that only runs on one machine is not a capture tool. CHROME_PATH
// overrides, otherwise the first installed Playwright chromium is used.
const CHROME = process.env.CHROME_PATH
  ?? (await findChromium());
const browser = await chromium.launch({ executablePath: CHROME, args: ['--force-color-profile=srgb'] });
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
      // The move's own hitbox, so the shot is held to "the hitbox is out" rather than to "somebody
      // is in the attack state" — a move in startup or recovery is not a move that reaches.
      hitboxesOut: [m.p1, m.p2].filter((f) => f.hitbox() !== null).map((f) => f.move),
      p1State: m.p1.state,
      p2State: m.p2.state,
      // The super shot is held to the move having actually fired and been paid for.
      lastMove: m.p1.move ?? m.p1.lastFinishedMove ?? null,
      p1Meter: m.p1.meter,
      p2Down: m.p2.knockedDown,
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
// The super shot must have actually fired the super: a still of a full meter sitting there
// proves nothing about the move existing.
if (by['2-super'].lastMove !== 'breaker') {
  failures.push(`2-super: super did not fire (lastMove=${by['2-super'].lastMove})`);
}
if (by['2-super'].p1Meter >= 100) failures.push('2-super: meter was not spent');
// "A move is out with its range guide" is only true when a hitbox is actually out: a move still in
// startup, or already recovering, draws a fighter in stance and no guide, which is what this shot
// used to ship while its state check passed.
if (by['1-exchange'].hitboxesOut.length === 0) {
  failures.push(`1-exchange: no hitbox out (attacking=[${by['1-exchange'].attacking.join(',')}])`);
}
if (by['3-combo'].combo.count < 2) failures.push(`3-combo: combo is ${by['3-combo'].combo.count}, wanted >= 2`);
if (!(by['4-finish'].winner)) failures.push('4-finish: no match winner');
// A shot must also be a moment, not a pose: somebody has to be hurt, airborne or mid-move.
const dynamic = results.some((r) =>
  r.state.attacking.length > 0 || r.state.sparks > 0 || r.state.p1State === 'hitstun'
  || r.state.p2State === 'hitstun' || r.state.p1State === 'juggle' || r.state.p2State === 'juggle');
if (!dynamic) failures.push('no shot shows a hit in progress');

// Written beside the tool, NOT into screenshots/: that directory is submitted, and the gate counts
// its files as the entry's screenshots. A state.json left there consumed one of the four screenshot
// slots (and would have been rejected as a non-image), so the evidence goes where it belongs.
await writeFile(new URL('./capture-state.json', import.meta.url).pathname,
  JSON.stringify({ results, failures }, null, 2));

if (failures.length > 0) {
  console.error('\nCLAIM FAILURES:');
  for (const f of failures) console.error(' ', f);
  process.exitCode = 1;
} else {
  console.log('\nall four shots match their claims');
}
