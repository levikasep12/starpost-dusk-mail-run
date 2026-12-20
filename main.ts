// Starpost hand-in program (Node 22+, standard library only).
// Copies the game/ and screenshots/ folders that sit beside this file
// into the output directory (/output in the grader, MAKEFUN_OUTPUT_DIR
// elsewhere) and writes the judge's dossier with the vendored kit
// library. Every path resolves from this script's own location, never
// from process.cwd(), so it runs the same from any directory. The
// four screenshots are real captures of the game running in Chromium
// (cover, ring, parcel drop, final approach).

import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, type DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

mkdirSync(out, { recursive: true });
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
const dossier = buildDossier(out, caps);
if (dossier.length > 1572864) {
  throw new Error(`dossier is ${dossier.length} bytes, over the 1.5 MiB gate cap`);
}
writeFileSync(join(out, 'dossier.json'), dossier);
console.log(`Starpost: game, screenshots and a ${dossier.length}-byte dossier written to ${out}`);
