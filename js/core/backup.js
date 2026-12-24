// Backup der ganzen App (0.5.0): alle eigenen Daten (tt_…) als eine JSON-Datei sichern und wiederherstellen.
// Eigenes Format von The Tracker, ohne Kompatibilität zu den Ursprungs-Apps (Nutzerwunsch 2026-11-15).
// Grenzen und Prüfungen nach dem Vorbild von Workout-Tracker/js/backup.js 3.14 (MIT, ST0PTV): Dateigröße, Länge jedes
// Textes, nur bekannte Keys, Prüfung vor jeder Änderung, alles oder nichts beim Schreiben.
// Nicht im Backup: PIN (lock) – sie bleibt auf dem Gerät; beschädigte Reste (broken_…); interne Merker (schema).
// Kopf nach den Platform & Data Conventions (Regel 8, 2026-12): { app, schemaVersion, exportedAt, data }.
// Sicherungen bis 0.5.4 tragen statt schemaVersion nur „format“ (gleiche Zählung); sie bleiben lesbar.
// Neue Sicherungen schreiben „format“ weiter mit, damit ältere App-Stände sie noch einlesen.
import * as store from './store.js';
import { VERSION } from './version.js';
import { checkContent } from './backup-check.js';

export const APP_ID = 'the-tracker';
export const SCHEMA_VERSION = store.SCHEMA_VERSION;
export const FORMAT = SCHEMA_VERSION; // alter Name, nur noch für ältere App-Stände

// Ein Schritt pro Version: MIGRATIONS[n](data) hebt Daten von n auf n+1. Eingabe nicht verändern.
// Noch leer: Schema 1 ist die erste Fassung.
export const MIGRATIONS = {};

/** Hebt data von Version from auf SCHEMA_VERSION. → { ok, data } oder { ok: false, error }. */
export function migrate(data, from) {
  let out = data;
  for (let v = from; v < SCHEMA_VERSION; v++) {
    if (typeof MIGRATIONS[v] !== 'function') return { ok: false, error: `Die Sicherung (Schema ${from}) kann nicht übernommen werden.` };
    // Der Inhalt ist hier noch ungeprüft: Stolpert ein Schritt über kaputte Daten, bleibt es bei einer Meldung.
    try { out = MIGRATIONS[v](out); } catch { return { ok: false, error: `Die Sicherung (Schema ${from}) kann nicht übernommen werden.` }; }
  }
  return { ok: true, data: out };
}
export const MAX_BYTES = 20 * 1024 * 1024;
export const MAX_TEXT = 20000; // wie im Calorie Tracker; Notizen im Training hatten bis 0.5.4 keine eigene Grenze

// Keys des Trainingsbereichs: werden erst beim Öffnen des Tabs angemeldet (js/features/training/store.js),
// gehören aber ins Backup. tests/backup.test.js prüft, dass die Liste mit dem Trainingsbereich übereinstimmt.
export const LAZY_KEYS = ['training_exercises', 'training_groups', 'training_plans', 'training_sessions', 'training_routines', 'training_settings'];

const SKIP = (k) => k === 'lock' || k === 'schema' || k.startsWith('broken_');
const KEY_RE = /^[a-z][a-z0-9_]{0,63}$/;
const allowed = () => new Set([...store.keys(), ...LAZY_KEYS].filter((k) => !SKIP(k)));

// Mit der Schein-PIN entsperrt: Die Sicherung zeigt nur den Schein-Bestand des Zyklus als echte Tage.
// Sonst läge der echte Zyklus in der Datei, obwohl die App ihn mit der Schein-PIN nicht zeigt.
function decoyCycle(z) {
  if (!z || typeof z !== 'object' || Array.isArray(z)) return z;
  const days = z.decoyDays && typeof z.decoyDays === 'object' && !Array.isArray(z.decoyDays) ? z.decoyDays : {};
  // Von den Angaben nur, was der Schein-Modus zeigt: Verhütung, Lebensphase, Medikamente usw. bleiben draußen
  const set = z.decoySet && typeof z.decoySet === 'object' && !Array.isArray(z.decoySet) ? z.decoySet : {};
  const shared = Object.fromEntries(['on', 'card', 'cal'].filter((k) => k in z).map((k) => [k, z[k]]));
  return { ...set, ...shared, days, decoyDays: {} };
}

/** Inhalt der Sicherung: { app, schemaVersion, format, version, exportedAt, data: { key: Wert } }. decoy: mit Schein-PIN entsperrt. */
export function buildBackup(now = new Date(), { decoy = false } = {}) {
  const ok = allowed();
  const data = {};
  for (const [k, raw] of Object.entries(store.ownRaw(SKIP))) {
    if (!ok.has(k)) continue;
    try { data[k] = JSON.parse(raw); } catch { /* beschädigt: weglassen */ }
  }
  if (decoy && 'zyklus' in data) data.zyklus = decoyCycle(data.zyklus);
  return { app: APP_ID, schemaVersion: SCHEMA_VERSION, format: FORMAT, version: VERSION, exportedAt: now.toISOString(), data };
}

export const fileName = (now = new Date()) => {
  const p = (n) => String(n).padStart(2, '0');
  return `the-tracker-backup-${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}.json`;
};

// Längster Text bzw. Key in einem Wert (iterativ, keine Rekursionstiefe).
function tooLong(value) {
  const stack = [value];
  while (stack.length) {
    const v = stack.pop();
    if (typeof v === 'string') { if (v.length > MAX_TEXT) return true; continue; }
    if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) { if (k.length > MAX_TEXT) return true; stack.push(x); }
    }
  }
  return false;
}

// Gleiche Grundform wie der Standardwert (Liste bleibt Liste, Objekt bleibt Objekt).
const sameShape = (v, fallback) => {
  if (Array.isArray(fallback)) return Array.isArray(v);
  if (fallback && typeof fallback === 'object') return !!v && typeof v === 'object' && !Array.isArray(v);
  return v === null || ['string', 'number', 'boolean'].includes(typeof v);
};

/**
 * Prüft den Text einer Sicherungsdatei, ändert nichts.
 * → { ok: true, backup, summary, dropped } (dropped: { Bereich: Zahl ausgelassener Einträge }) oder { ok: false, error: 'Text für die Meldung' }
 */
export function parseBackup(text) {
  if (typeof text !== 'string' || !text.trim()) return { ok: false, error: 'Die Datei ist leer.' };
  if (text.length > MAX_BYTES) return { ok: false, error: 'Die Datei ist größer als 20 MB.' };
  let b;
  try { b = JSON.parse(text); } catch { return { ok: false, error: 'Die Datei ist keine gültige Sicherung (kein JSON).' }; }
  if (!b || typeof b !== 'object' || Array.isArray(b)) return { ok: false, error: 'Die Datei ist keine gültige Sicherung.' };
  if (b.app !== APP_ID) return { ok: false, error: 'Das ist keine Sicherung von The Tracker.' };
  const schema = b.schemaVersion !== undefined ? b.schemaVersion : b.format; // bis 0.5.4 nur „format“
  if (!Number.isInteger(schema) || schema < 1) return { ok: false, error: 'Unbekanntes Format der Sicherung.' };
  if (schema > SCHEMA_VERSION) return { ok: false, error: 'Die Sicherung stammt aus einer neueren Version. Bitte die App aktualisieren.' };
  if (!b.data || typeof b.data !== 'object' || Array.isArray(b.data)) return { ok: false, error: 'Die Sicherung enthält keine Daten.' };
  if (tooLong(b)) return { ok: false, error: `Ein Text in der Datei ist länger als ${MAX_TEXT} Zeichen.` };
  const m = migrate(b.data, schema);
  if (!m.ok) return { ok: false, error: m.error };
  const ok = allowed();
  const defaultsOf = (k) => (LAZY_KEYS.includes(k) ? (k === 'training_settings' ? {} : []) : store.defaultOf(k));
  let data = {};
  for (const [k, v] of Object.entries(m.data)) {
    if (!KEY_RE.test(k) || !ok.has(k)) return { ok: false, error: `Unbekannter Bereich in der Sicherung: „${k.slice(0, 40)}“.` };
    if (!sameShape(v, defaultsOf(k))) return { ok: false, error: `Der Bereich „${k}“ hat eine falsche Form.` };
    data[k] = v;
  }
  // Tagebuch: jeder Tag ist eine Liste von Einträgen (sonst bricht die Anzeige nach dem Import).
  if (data.days) {
    for (const [d, list] of Object.entries(data.days)) {
      if (!Array.isArray(list) || list.some((e) => !e || typeof e !== 'object' || Array.isArray(e))) return { ok: false, error: `Der Tag „${d.slice(0, 20)}“ im Tagebuch hat eine falsche Form.` };
    }
  }
  if (Array.isArray(data.training_sessions) || Array.isArray(data.training_plans)) {
    for (const k of ['training_exercises', 'training_groups', 'training_plans', 'training_sessions', 'training_routines']) {
      const list = data[k] || [];
      const ids = list.map((x) => x && x.id);
      if (ids.some((id) => typeof id !== 'string' || !id) || new Set(ids).size !== ids.length) return { ok: false, error: `Im Bereich „${k}“ fehlen Kennungen oder sind doppelt.` };
    }
  }
  // Einzelne unlesbare Einträge auslassen und zählen, statt die ganze Sicherung abzulehnen
  const checked = checkContent(data, defaultsOf);
  data = checked.data;
  return { ok: true, backup: { ...b, schemaVersion: SCHEMA_VERSION, data }, summary: summarize(b, data), dropped: checked.dropped };
}

/** Kurze Übersicht für die Bestätigung. */
export function summarize(b, data = b.data) {
  const days = data.days && typeof data.days === 'object' ? Object.values(data.days).filter((x) => Array.isArray(x) && x.length).length : 0;
  const cyc = data.zyklus && data.zyklus.days && typeof data.zyklus.days === 'object' ? Object.keys(data.zyklus.days).length : 0;
  return {
    exportedAt: typeof b.exportedAt === 'string' ? b.exportedAt : null,
    version: typeof b.version === 'string' ? b.version.slice(0, 20) : '',
    days,
    trainings: Array.isArray(data.training_sessions) ? data.training_sessions.length : 0,
    plans: Array.isArray(data.training_plans) ? data.training_plans.length : 0,
    weights: data.weight && typeof data.weight === 'object' ? Object.keys(data.weight).length : 0,
    cycleDays: cyc,
    ownFoods: Array.isArray(data.custom) ? data.custom.length : 0,
    ownRecipes: data.recipes && Array.isArray(data.recipes.own) ? data.recipes.own.length : 0
  };
}

/**
 * Ersetzt alle Daten durch die geprüfte Sicherung. PIN bleibt. true = geschafft, false = alter Stand bleibt.
 * decoy (mit Schein-PIN entsperrt): Der Zyklus auf dem Gerät bleibt unangetastet. Sonst löschte eine Sicherung aus dem
 * Schein-Modus unbemerkt die echten Tage, und eine echte Sicherung würde sie hinter der Schein-PIN austauschen.
 */
export function applyBackup(backup, { decoy = false } = {}) {
  const keep = (k) => k === 'lock' || (decoy && k === 'zyklus');
  return store.replaceOwn(Object.fromEntries(Object.entries(backup.data).filter(([k]) => !keep(k))), keep);
}
