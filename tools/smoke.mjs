// Smoke test: play the game for real (no ?shot= freeze), press buttons, and fail on any runtime
// error. The capture tool only exercises the frozen frames, so a render bug that needs a live
// state transition would slip past it.
import { chromium } from 'playwright';
import { startServer } from './serve.mjs';
import { readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

async function findChromium() {
  const root = join(homedir(), '.cache', 'ms-playwright');
  const dirs = (await readdir(root)).filter((d) => d.startsWith('chromium-'))
    .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
  for (const d of dirs) {
    for (const p of ['chrome-linux64/chrome', 'chrome-linux/chrome']) {
      const f = join(root, d, p);
      try { await stat(f); return f; } catch {}
    }
  }
  throw new Error('no chromium');
}

const { server, port } = await startServer(0);
const browser = await chromium.launch({ executablePath: await findChromium() });
const page = await browser.newPage({ viewport: { width: 1000, height: 620 } });

const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error' && !/favicon/i.test(m.text())) errors.push(`console.error: ${m.text()}`); });

// Live mode: no ?shot=, so the real loop runs.
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__game?.ready === true, { timeout: 15000 });

// Every key the game advertises, pressed for real.
const KEYS = ['j', 'k', 'u', 'l', 's', 'w', 'a', 'd'];
for (const k of KEYS) {
  await page.keyboard.down(k);
  await page.waitForTimeout(220);
  await page.keyboard.up(k);
  await page.waitForTimeout(80);
}

// Let the match actually resolve, so a KO / round transition is exercised.
await page.waitForTimeout(1500);

const st = await page.evaluate(() => {
  const m = window.__game.match;
  return {
    phase: m.phase, round: m.round, clock: Math.ceil(m.clock),
    p1: { hp: m.p1.health, state: m.p1.state },
    p2: { hp: m.p2.health, state: m.p2.state },
    // A stray __rig would mean the debug instrumentation came back.
    hasRig: typeof window.__rig !== 'undefined',
    canvas: !!document.getElementById('screen'),
  };
});
console.log(JSON.stringify(st));

// Draw a frame and confirm the canvas is not blank.
const ink = await page.evaluate(() => {
  const cv = document.getElementById('screen');
  const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
  let lit = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 90) lit++;
  return +(lit / (d.length / 4) * 100).toFixed(1);
});
console.log('lit pixels %:', ink);

await browser.close();
server.close();

if (errors.length) {
  console.error('RUNTIME ERRORS:'); for (const e of errors) console.error(' ', e);
  process.exitCode = 1;
} else {
  console.log('live play: no runtime errors');
}
if (ink < 3) { console.error('canvas looks blank'); process.exitCode = 1; }
