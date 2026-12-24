// PIN-Sperre (0.2.6; ab 0.3.2 nur für die ganze App): PIN, Schein-PIN, Sperren, „vergessen“; Schein-PIN trennt die Zyklusdaten.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStorage } from './helpers.js';
import * as L from '../js/core/lock.js';
import * as C from '../js/features/cycle/cycle.js';
import { setProfile } from '../js/core/profile.js';
import { isoDate } from '../js/core/format.js';

const FOREIGN = { 'rezeptbuch-v1': '{"cycle":{"pin":"x"}}', 'ct.v1': '{}', wt_x: '1' };
const fresh = () => { globalThis.localStorage = new MemoryStorage({ ...FOREIGN }); L._resetSession(); };

test('Ohne PIN nichts gesperrt; PIN setzen entsperrt die Sitzung; nach relock gesperrt', async () => {
  fresh();
  assert.equal(L.isLocked(), false);
  await assert.rejects(L.setPin('pin', '12'), /4 bis 8/);
  await L.setPin('pin', '2580');
  assert.equal(L.lockSettings().on, true);
  assert.equal(L.isLocked(), false);
  L.relock();
  assert.equal(L.isLocked(), true, 'mit PIN ist die ganze App gesperrt');
  assert.equal(await L.unlock('1111'), null);
  assert.equal(await L.unlock('2580'), 'ok');
  assert.equal(L.isLocked(), false);
  const raw = JSON.parse(localStorage.getItem('tt_lock'));
  assert.notEqual(raw.pin, '2580');
  assert.match(raw.pin, /^[0-9a-f]{64}$/);
});

test('Ganze App sperren; Schein-PIN öffnet leeren Zyklus, darf nichts umstellen', async () => {
  fresh();
  setProfile({ sex: 'f', cycle: 'yes' });
  await L.setPin('pin', '2580');
  const today = isoDate();
  C.setDayField(today, 'bleed', 3);
  await assert.rejects(L.setPin('decoy', '2580'), /verschieden/);
  await L.setPin('decoy', '1357');
  L.relock();
  assert.equal(L.isLocked(), true);
  assert.equal(await L.unlock('1357'), 'decoy');
  assert.equal(L.isDecoy(), true);
  assert.deepEqual(C.cycleDays(), {});
  C.setDayField(today, 'pain', 'Leicht');
  await assert.rejects(L.setPin('pin', '9999'), /richtigen PIN/);
  assert.throws(() => L.clearPin('pin'), /richtigen PIN/);
  L.relock();
  await L.unlock('2580');
  assert.deepEqual(C.cycleDays()[today], { bleed: 3 });
  assert.equal(localStorage.getItem('rezeptbuch-v1'), FOREIGN['rezeptbuch-v1']);
});

test('PIN vergessen hebt die Sperre auf', async () => {
  fresh();
  await L.setPin('pin', '2580');
  L.relock();
  L.forgetPin();
  assert.equal(L.isLocked(), false);
  assert.equal(L.lockSettings().on, false);
});

test('Kein Bereich mehr: alter Wert scope "zyklus" sperrt trotzdem die ganze App', async () => {
  fresh();
  await L.setPin('pin', '2580');
  const raw = JSON.parse(localStorage.getItem('tt_lock'));
  localStorage.setItem('tt_lock', JSON.stringify({ ...raw, scope: 'zyklus' }));
  L.relock();
  assert.equal(L.isLocked(), true);
  assert.deepEqual(Object.keys(L.lockSettings()).sort(), ['decoyOn', 'on']);
  assert.equal(typeof L.setScope, 'undefined');
});

test('PIN vergessen: wipeAll löscht alle tt_-Keys (auch Training), fremde bleiben', async () => {
  fresh();
  const store = await import('../js/core/store.js');
  localStorage.setItem('tt_training_sessions', '[{"id":"x"}]'); // Bereich noch nicht geladen
  setProfile({ sex: 'f' });
  await L.setPin('pin', '2580');
  L.forgetPin();
  store.wipeAll();
  const keys = Object.keys(Object.fromEntries([...Array(localStorage.length).keys()].map((i) => [localStorage.key(i), 1])));
  assert.deepEqual(keys.filter((k) => k.startsWith('tt_')), ['tt_schema']);
  for (const [k, v] of Object.entries(FOREIGN)) assert.equal(localStorage.getItem(k), v);
});

test('Sperren während eines Imports im Schein-Modus: die Tage landen nicht im echten Zyklus', async () => {
  fresh();
  setProfile({ sex: 'f', cycle: 'yes' });
  await L.setPin('pin', '2580');
  await L.setPin('decoy', '1357');
  L.relock();
  await L.unlock('1357');
  L.relock(); // z. B. Dateiauswahl schickt die App in den Hintergrund
  C.importBleedDays(['2026-11-01']);
  await L.unlock('2580');
  assert.equal(L.isDecoy(), false);
  assert.deepEqual(C.cycleDays(), {});
});

test('Schein-PIN verbirgt Verhütung, Lebensphase und Medikamente; eigene Angaben dort bleiben getrennt', async () => {
  const { buildBackup, parseBackup } = await import('../js/core/backup.js');
  fresh();
  setProfile({ sex: 'f', cycle: 'yes' });
  C.setCycleSettings({ method: 'pille', phase: 'schwanger', tol: 4, card: 'ring', rem: { period: false, pill: true, pillTime: '06:15' } });
  C.addMed('Testmittel');
  await L.setPin('pin', '2580');
  await L.setPin('decoy', '1357');
  L.relock();
  await L.unlock('1357');
  let s = C.cycleSettings();
  assert.deepEqual([s.method, s.phase, s.tol, s.medList, s.rem.pillTime], ['none', 'normal', null, [], '21:00']);
  assert.equal(s.card, 'ring', 'Darstellung bleibt gemeinsam');
  assert.equal('decoySet' in s, false);
  assert.equal(C.showFertile(), true);
  assert.doesNotMatch(JSON.stringify(buildBackup(new Date(), { decoy: true }).data.zyklus), /pille|schwanger|Testmittel|06:15|decoySet/);
  C.setCycleSettings({ method: 'kupfer' });
  C.addMed('Scheinmittel');
  s = C.cycleSettings();
  assert.deepEqual([s.method, s.medList], ['kupfer', ['Scheinmittel']]);
  assert.equal(buildBackup(new Date(), { decoy: true }).data.zyklus.method, 'kupfer');
  C.removeMed('Scheinmittel');
  await L.unlock('2580');
  s = C.cycleSettings();
  assert.deepEqual([s.method, s.phase, s.tol, s.medList, s.rem.pillTime], ['pille', 'schwanger', 4, ['Testmittel'], '06:15']);
  const full = buildBackup();
  assert.deepEqual(parseBackup(JSON.stringify(full)).dropped, {});
  full.data.zyklus.decoySet = { method: 'kupfer', medList: 'x', track: [] };
  const r = parseBackup(JSON.stringify(full));
  assert.deepEqual(r.backup.data.zyklus.decoySet, { method: 'kupfer' });
  assert.deepEqual(r.dropped, { zyklus: 2 });
});
