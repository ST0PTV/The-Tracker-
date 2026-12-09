// Design-System-Abgleich: keine Zeichen oder Emoji als Icons in der Oberfläche (eigene Linien-Icons aus js/core/icons.js).
// Nach Workout-Tracker/tests/icons.test.js (MIT, ST0PTV). iOS zeigt manche Zeichen als farbiges Emoji.
// Kommentare zählen nicht. Pfeile im Fließtext (z. B. „Teilen → Zum Home-Bildschirm“) bleiben erlaubt.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const JS = fileURLToPath(new URL('../js/', import.meta.url));
// Daten (Rezepte, Katalog, Quellen) und das Icon-Modul selbst sind ausgenommen
const SKIP = new Set(['icons.js', 'recipe-data.js', 'recipe-data-2.js', 'catalog.js']);
const FORBIDDEN = /[ℹ✎✓✔☰⌕✕✖›▾▸▴★☆♥♡●◌▥⓵-⓾]|\p{Extended_Pictographic}/u;

function files(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return f === 'dev' ? [] : files(p);
    return f.endsWith('.js') && !SKIP.has(f) ? [p] : [];
  });
}

test('keine Zeichen-Icons oder Emoji in UI-Dateien', () => {
  const hits = [];
  for (const f of files(JS)) {
    readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      const code = line.replace(/\/\/.*$/, '').replace(/\/\*.*?\*\//g, '').replace(/^\s*\*.*$/, '');
      if (FORBIDDEN.test(code)) hits.push(`${f.slice(JS.length)}:${i + 1}: ${line.trim().slice(0, 100)}`);
    });
  }
  assert.deepEqual(hits, []);
});
