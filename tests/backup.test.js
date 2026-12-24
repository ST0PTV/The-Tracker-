// Backup der ganzen App (0.5.0): Inhalt, Prüfungen beim Import, alles oder nichts, PIN und fremde Keys bleiben.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStorage } from './helpers.js';
import * as store from '../js/core/store.js';
import '../js/core/lock.js';
import '../js/features/journal/journal.js';
import '../js/core/profile.js';
import '../js/features/cycle/cycle.js';
import { KEYS as TRAINING_KEYS } from '../js/features/training/store.js';
import { buildBackup, parseBackup, applyBackup, fileName, LAZY_KEYS, MAX_TEXT, APP_ID, MIGRATIONS, migrate } from '../js/core/backup.js';
import { checkContent } from '../js/core/backup-check.js';
import '../js/features/drinks/water.js';
import '../js/features/recipes/week.js';
import '../js/features/supp/supplements.js';

const fresh = (init) => { globalThis.localStorage = new MemoryStorage(init); };
const BASE = {
  'ct.v1': '{"fremd":1}', wt_sessions: '[]',
  tt_days: '{"2026-11-01":[{"id":"a","meal":"lunch","n":"Brot","grams":50,"k":250}]}',
  tt_weight: '{"2026-11-01":{"kg":75.5}}',
  tt_lock: '{"pin":"abc","decoy":null,"salt":"s"}',
  tt_schema: '1', tt_broken_days: 'kaputt',
  tt_training_sessions: '[{"id":"s1","startedAt":"2026-11-02T10:00:00Z","entries":[]}]', tt_training_plans: '[{"id":"p1","name":"A","items":[]}]'
};

test('Trainings-Keys im Backup = Keys des Trainingsbereichs', () => {
  assert.deepEqual(LAZY_KEYS.slice().sort(), TRAINING_KEYS.map((k) => `training_${k}`).sort());
});

test('Sicherung enthält alle eigenen Daten, aber keine PIN, keine Reste und nichts Fremdes', () => {
  fresh(BASE);
  const b = buildBackup(new Date('2026-11-15T10:00:00Z'));
  assert.equal(b.app, APP_ID);
  assert.equal(b.schemaVersion, 1);
  assert.equal(b.format, 1, 'alter Name bleibt für ältere App-Stände');
  assert.match(b.exportedAt, /^\d{4}-\d\d-\d\dT.*Z$/);
  assert.deepEqual(Object.keys(b.data).sort(), ['days', 'training_plans', 'training_sessions', 'weight']);
  assert.equal(b.data.days['2026-11-01'][0].n, 'Brot');
  assert.equal(fileName(new Date(2026, 10, 5)), 'the-tracker-backup-2026-11-05.json');
});

test('Rundweg: sichern, ändern, wiederherstellen – PIN und fremde Keys bleiben', () => {
  fresh(BASE);
  const text = JSON.stringify(buildBackup());
  localStorage.setItem('tt_days', '{}');
  localStorage.setItem('tt_water', '{"x":1}');
  const r = parseBackup(text);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.summary.days, 1);
  assert.equal(r.summary.trainings, 1);
  assert.equal(applyBackup(r.backup), true);
  assert.equal(JSON.parse(localStorage.getItem('tt_days'))['2026-11-01'][0].n, 'Brot');
  assert.equal(localStorage.getItem('tt_water'), null, 'nicht gesicherte Bereiche werden zurückgesetzt');
  assert.equal(localStorage.getItem('tt_lock'), BASE.tt_lock, 'PIN bleibt');
  assert.equal(localStorage.getItem('ct.v1'), '{"fremd":1}');
  assert.equal(localStorage.getItem('wt_sessions'), '[]');
});

test('Import prüft alles, bevor etwas geändert wird', () => {
  fresh(BASE);
  const good = buildBackup();
  const bad = (patch) => parseBackup(JSON.stringify({ ...good, ...patch }));
  assert.match(parseBackup('').error, /leer/);
  assert.match(parseBackup('{kein json').error, /kein JSON/);
  assert.match(bad({ app: 'workout-tracker' }).error, /keine Sicherung von The Tracker/);
  assert.match(bad({ schemaVersion: 2 }).error, /neueren Version/);
  assert.match(bad({ schemaVersion: 0 }).error, /Unbekanntes Format/);
  assert.match(bad({ schemaVersion: undefined, format: undefined }).error, /Unbekanntes Format/);
  assert.match(bad({ data: [] }).error, /keine Daten/);
  assert.match(bad({ data: { ...good.data, lock: { pin: 'x' } } }).error, /Unbekannter Bereich/, 'PIN kann nicht importiert werden');
  assert.match(bad({ data: { __proto__x: 1 } }).error, /Unbekannter Bereich/);
  assert.match(bad({ data: { ...good.data, days: [] } }).error, /falsche Form/);
  assert.match(bad({ data: { ...good.data, days: { '2026-11-01': 'Text' } } }).error, /Tag „2026-11-01“/);
  assert.match(bad({ data: { ...good.data, days: { '2026-11-01': [null] } } }).error, /Tag „2026-11-01“/);
  assert.match(bad({ data: { ...good.data, weight: { a: 'x'.repeat(MAX_TEXT + 1) } } }).error, /länger als/);
  assert.match(bad({ data: { ...good.data, training_sessions: [{ id: 'a' }, { id: 'a' }] } }).error, /doppelt/);
  assert.match(parseBackup('x'.repeat(20 * 1024 * 1024 + 1)).error, /20 MB/);
  // __proto__ als Key im JSON verschmutzt nichts
  const proto = parseBackup(`{"app":"the-tracker","format":1,"data":{"__proto__":{"polluted":1}}}`);
  assert.equal(({}).polluted, undefined);
  assert.equal(proto.ok, false);
  assert.equal(localStorage.getItem('tt_days'), BASE.tt_days, 'nichts geändert');
});

test('Alte Sicherung (bis 0.5.4, nur „format“) bleibt lesbar', () => {
  fresh(BASE);
  const { schemaVersion, ...old } = buildBackup();
  assert.equal(old.format, 1);
  const r = parseBackup(JSON.stringify(old));
  assert.equal(r.ok, true, r.error);
  assert.equal(r.backup.schemaVersion, 1);
  assert.match(parseBackup(JSON.stringify({ ...old, format: 2 })).error, /neueren Version/);
});

test('Speicher voll beim Wiederherstellen: alter Stand bleibt vollständig', () => {
  fresh(BASE);
  const r = parseBackup(JSON.stringify({ ...buildBackup(), data: { days: { '2026-11-03': [] }, weight: { '2026-11-03': { kg: 70 } } } }));
  assert.equal(r.ok, true, r.error);
  const ls = globalThis.localStorage;
  const orig = ls.setItem.bind(ls);
  let n = 0;
  ls.setItem = (k, v) => { if (k === 'tt_weight' && n++ === 0) throw new Error('QuotaExceeded'); return orig(k, v); };
  assert.equal(applyBackup(r.backup), false);
  ls.setItem = orig;
  for (const k of ['tt_days', 'tt_weight', 'tt_training_sessions', 'tt_lock']) assert.equal(ls.getItem(k), BASE[k], k);
});

test('store.ownRaw liest nur eigene Keys', () => {
  fresh(BASE);
  const raw = store.ownRaw();
  assert.ok(!Object.keys(raw).some((k) => k.startsWith('ct') || k.startsWith('wt')));
  assert.ok('lock' in raw && 'days' in raw);
});

test('Mit Schein-PIN enthält die Sicherung nur den Schein-Zyklus, nie die echten Tage', () => {
  fresh({ ...BASE, tt_zyklus: JSON.stringify({ on: true, days: { '2026-11-01': { bleed: 3 } }, decoyDays: { '2026-11-05': { bleed: 2 } } }) });
  const echt = buildBackup();
  assert.deepEqual(Object.keys(echt.data.zyklus.days), ['2026-11-01']);
  const schein = buildBackup(new Date(), { decoy: true });
  assert.deepEqual(schein.data.zyklus.days, { '2026-11-05': { bleed: 2 } });
  assert.deepEqual(schein.data.zyklus.decoyDays, {});
  assert.equal(JSON.stringify(schein).includes('2026-11-01"'), true); // Tagebuch bleibt
  assert.equal(JSON.stringify(schein.data.zyklus).includes('2026-11-01'), false);
});

test('Mit Schein-PIN wiederherstellen lässt den echten Zyklus auf dem Gerät unangetastet', () => {
  const z = JSON.stringify({ on: true, days: { '2026-11-01': { bleed: 3 } }, decoyDays: { '2026-11-05': { bleed: 2 } } });
  fresh({ ...BASE, tt_zyklus: z });
  const r = parseBackup(JSON.stringify(buildBackup(new Date(), { decoy: true })));
  localStorage.setItem('tt_days', '{}');
  assert.equal(applyBackup(r.backup, { decoy: true }), true);
  assert.equal(localStorage.getItem('tt_zyklus'), z);
  assert.equal(JSON.parse(localStorage.getItem('tt_days'))['2026-11-01'][0].n, 'Brot', 'alles andere wird ersetzt');
  assert.equal(applyBackup(r.backup), true);
  assert.deepEqual(JSON.parse(localStorage.getItem('tt_zyklus')).days, { '2026-11-05': { bleed: 2 } }, 'mit richtiger PIN wird alles ersetzt');
});

const imp = (data) => { fresh(BASE); return parseBackup(JSON.stringify({ app: APP_ID, schemaVersion: 1, data })); };

test('Import lässt einzelne kaputte Einträge aus und zählt sie; der Rest kommt an', () => {
  const good = { id: 'a', meal: 'lunch', n: 'Brot', grams: 50, k: 250 };
  const r = imp({
    days: { '2026-11-01': [good, { ...good, grams: '50' }, { ...good, n: { x: 1 } }], 'kein-datum': [good], '0001-01-01': [good], '2026-02-31': [good] },
    weight: { '2026-11-01': { kg: 70 }, '2026-11-02': null, '2026-11-03': { kg: 'x' } },
    zyklus: { on: true, days: { '2026-11-01': { bleed: 3 }, '2026-11-02': { temp: '36,5' }, '2026-11-03': { body: 'Kopf' } }, medList: ['A', 5] },
    water: { goal: 2000, step: 'viel', log: { '2026-11-01': [{ id: 'w', ml: 250, min: null }, { id: 'v', ml: null }] } },
    training_sessions: [{ id: 's1', startedAt: '2026-11-02T10:00:00Z', entries: [] }, { id: 's2', startedAt: 'gestern', entries: [] }, { id: 's3', startedAt: '2026-11-02T10:00:00Z' }],
    goals: [{ from: '2026-11-01', goal: 2000 }, { goal: 1 }]
  });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.backup.data.days, { '2026-11-01': [good] });
  assert.deepEqual(r.backup.data.weight, { '2026-11-01': { kg: 70 } });
  assert.deepEqual(r.backup.data.zyklus, { on: true, days: { '2026-11-01': { bleed: 3 } }, medList: ['A'] });
  assert.deepEqual(r.backup.data.water, { goal: 2000, log: { '2026-11-01': [{ id: 'w', ml: 250, min: null }] } });
  assert.deepEqual(r.backup.data.training_sessions.map((x) => x.id), ['s1']);
  assert.deepEqual(r.backup.data.goals, [{ from: '2026-11-01', goal: 2000 }]);
  assert.deepEqual(r.dropped, { days: 5, weight: 2, zyklus: 3, water: 2, training_sessions: 2, goals: 1 });
  assert.equal(r.summary.days, 1);
});

test('Einstellungen mit falscher Form fallen auf den Standard zurück', () => {
  const r = imp({ water: { log: null, enabled: true }, profile: { sex: 'f', birthYear: { a: 1 }, bed: 23, deficits: 'fe' }, week: { slots: [], fit: false }, supp: { items: {} } });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.backup.data, { water: { enabled: true }, profile: { sex: 'f' }, week: { fit: false }, supp: {} });
  assert.deepEqual(r.dropped, { water: 1, profile: 3, week: 1, supp: 1 });
  assert.equal(applyBackup(r.backup), true);
  assert.deepEqual(store.get('water').log, {});
});

test('Alte Sicherungen: fehlende und unbekannte Zusatzfelder sind kein Fehler', () => {
  const data = {
    days: { '2026-11-01': [{ id: 'a', meal: 'lunch', n: 'Brot', grams: 50, k: 250, p: 8, c: 45, f: 1, fs: null, demo: true, neu: [1] }] }, // ohne at, brand
    profile: { sex: null, birthYear: null, neu: 1 },
    zyklus: { days: { '2026-11-01': { bleed: 3, imp: 1 } } }, water: { log: {}, step: null }
  };
  const r = imp(data);
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.dropped, {});
  assert.deepEqual(r.backup.data, JSON.parse(JSON.stringify(data)));
});

test('checkContent verändert die Eingabe nicht', () => {
  const data = { days: { '2026-11-01': [{ id: 1 }] } }, before = JSON.stringify(data);
  assert.deepEqual(checkContent(data, () => ({})), { data: { days: {} }, dropped: { days: 1 } });
  assert.equal(JSON.stringify(data), before);
});

test('Lange Notiz aus dem Training lässt sich wiederherstellen', () => {
  const ex = { id: 'e', name: 'A', kind: 'strength', muscles: { primary: [], secondary: [] }, groupIds: [], source: {}, note: 'x'.repeat(6000) };
  const r = imp({ training_exercises: [ex] });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.dropped, {});
});

test('Ein Migrationsschritt, der an kaputten Daten scheitert, ergibt eine Meldung statt eines Absturzes', () => {
  MIGRATIONS[0] = (d) => ({ ...d, x: d.fehlt.y });
  try { assert.match(migrate({}, 0).error, /kann nicht übernommen/); } finally { delete MIGRATIONS[0]; }
});
