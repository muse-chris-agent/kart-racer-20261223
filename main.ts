// Sunset Kart Grand Prix — an original kart racer entry for make.fun.
// Node 22, standard library only. The playable game is the static site under
// game/ (serve it with any static server; it makes no network requests and
// loads no external assets). This program hands the entry in: it copies
// game/ and screenshots/ beside this file into the output directory
// (/output in the grader, MAKEFUN_OUTPUT_DIR elsewhere) and writes
// dossier.json there using the vendored make.fun library, under the
// scorer's caps.
//
// Local check:  mkdir -p /tmp/kart-out && MAKEFUN_OUTPUT_DIR=/tmp/kart-out node main.ts
// Play locally: node serve.ts   (then open http://localhost:8080)

import { cpSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// The scorer's caps: dossier text budget, at most 4 screenshots of 256 KiB
// each, and generous ceilings on the game tree that this entry stays far
// below (a few small text files, no vendored engine, no media files).
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

function handIn(): void {
  if (!existsSync(join(here, 'game', 'index.html'))) {
    throw new Error('game/index.html is missing beside main.ts');
  }
  // Check the screenshots against the scorer's caps up front, so an
  // oversized or surplus frame fails here with a clear message instead of
  // surfacing later as an opaque dossier refusal.
  const shotDir = join(here, 'screenshots');
  if (existsSync(shotDir)) {
    const names = readdirSync(shotDir).filter((n) => !n.startsWith('.'));
    if (names.length > caps.screenshots.max) {
      throw new Error(`too many screenshots: ${names.length} > ${caps.screenshots.max}`);
    }
    for (const name of names) {
      const size = statSync(join(shotDir, name)).size;
      if (size > caps.screenshots.max_bytes) {
        throw new Error(`screenshot ${name} is ${size} bytes, over the ${caps.screenshots.max_bytes}-byte cap`);
      }
    }
  }
  mkdirSync(out, { recursive: true });
  cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
  mkdirSync(join(out, 'screenshots'), { recursive: true });
  if (existsSync(join(here, 'screenshots'))) {
    cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
  }
  writeFileSync(join(out, 'dossier.json'), buildDossier(out, caps));
  const shots = readdirSync(join(out, 'screenshots')).filter((n) => !n.startsWith('.')).sort();
  // Report the game tree's size against its caps, so a local run shows at a
  // glance how much headroom the entry has.
  let gameFiles = 0, gameBytes = 0;
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else { gameFiles++; gameBytes += statSync(path).size; }
    }
  };
  walk(join(out, 'game'));
  console.log(`handed in: game/ (${gameFiles} files, ${gameBytes} bytes), ${shots.length} screenshot(s) (${shots.join(', ')}) and dossier.json written to ${out}`);
}

try {
  handIn();
} catch (err) {
  if (err instanceof DossierError) {
    console.error(`main.ts: dossier refused this entry: ${err.message}`);
    process.exitCode = 1;
  } else {
    throw err;
  }
}
