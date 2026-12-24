// Inhaltsprüfung für den Backup-Import (Review 2026-12-24). parseBackup prüft Kopf und Grundform, hier geht es um die
// einzelnen Einträge. Grundsatz: Ein kaputter Eintrag darf nicht die ganze Sicherung unbrauchbar machen – er wird
// ausgelassen und gezählt, die Bestätigung nennt die Zahl vor dem Ersetzen. Geprüft wird nur, was die Ansichten zum
// Rechnen und Zeigen brauchen; unbekannte und fehlende Zusatzfelder sind erlaubt, damit alte Sicherungen lesbar bleiben.
// Rein: ohne Speicher und DOM. Die Eingabe wird nicht verändert.

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v) => typeof v === 'number' && Number.isFinite(v);
const str = (v) => typeof v === 'string';
const id = (v) => str(v) && v !== '';
const opt = (fn) => (v) => v === undefined || v === null || fn(v);
const listOf = (fn) => (v) => Array.isArray(v) && v.every(fn);
/** Objekt, dessen genannte Felder passen; alles andere bleibt unbeachtet. */
const shape = (spec) => (v) => isObj(v) && Object.entries(spec).every(([k, fn]) => fn(v[k]));
/** Echtes Datum JJJJ-MM-TT von 1900 bis 2199 (ferne Jahre ließen Tagesschleifen endlos laufen). */
const date = (v) => {
  if (!str(v) || !/^(19|20|21)\d{2}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(v + 'T12:00:00Z');
  return !Number.isNaN(+d) && d.toISOString().slice(0, 10) === v;
};
const time = (v) => str(v) && /^\d{2}:\d{2}$/.test(v);
const stamp = (v) => str(v) && !Number.isNaN(Date.parse(v));
const n = opt(num), s = opt(str), strs = opt(listOf(str));

// ---------- Formen der Einträge ----------
const NUTR = { k: n, p: n, c: n, f: n, fi: n, su: n, fs: n };
const food = { n: str, brand: s, src: s, ...NUTR, serving: n, cf: n, a: strs, sw: strs, miss: strs };
const entry = shape({ ...food, id, meal: str, grams: num, ref: s, link: s, t: opt(time) });
const cycleDay = shape({ bleed: n, temp: n, body: strs, mood: strs, meds: strs, pain: s, note: s, cm: s, lh: s, pill: s });
const ownRecipe = shape({ id, name: str, time: n, portions: n, meals: strs, ingredients: strs, steps: strs, foods: strs, allergens: strs,
  tint: s, diet: s, nutrients: (v) => isObj(v) && num(v.kcal) && Object.values(v).every(n), rows: opt(listOf(shape({ name: str, unit: s, kcal100: n }))) });
const planItem = shape({ id, exerciseId: id, targetSets: n, restSeconds: n, repRange: opt(shape({ min: num, max: num })) });
const set = shape({ id, type: str, weightKg: n, reps: n, durationSec: n, distanceM: n, completedAt: opt(stamp), tags: listOf(str),
  drops: listOf(shape({ weightKg: n, reps: n })) });
const sessionEntry = shape({ id, exerciseId: id, sets: listOf(set), restSeconds: n, repRange: opt(shape({ min: num, max: num })) });

// ---------- Bereiche ----------
// list: Liste von Einträgen · map: { Schlüssel: Wert } · log: { Tag: [Einträge] }
const list = (fn) => ({ kind: 'list', fn });
const map = (fn, key = () => true) => ({ kind: 'map', fn, key });
const log = (fn) => ({ kind: 'log', fn });

const AREAS = {
  days: log(entry),
  weight: map(shape({ kg: (v) => num(v) && v > 0 }), date),
  goals: list(shape({ from: date, goal: n, preset: s, pf: n, ff: n, protein: n, carbs: n, fat: n, fiber: n, sugar: n, weight: n })),
  favs: list(shape({ ...food, id })),
  recent: list(shape({ ...food, id, lastGrams: n })),
  custom: list(shape({ ...food, id, barcode: s })),
  offcache: map(shape({ ...food, id, barcode: s, pq: n, sliceG: n, scannedAt: s })),
  meals: list(shape({ id, name: str, items: listOf(shape({ ...food, grams: num })) })),
  vorrat: list(shape({ ...food, id, qty: n, qu: s, ug: n, pq: n, ref: s, fn: s, grp: s, added: s })),
  food_events: list(shape({ at: str, kind: str, ref: s })),
  training_exercises: list(shape({ id, name: str, kind: str, note: s, groupIds: listOf(str), defaultWorkSets: n, restSeconds: n, barKg: n,
    muscles: shape({ primary: listOf(str), secondary: listOf(str) }), source: isObj })),
  training_groups: list(shape({ id, name: str })),
  training_plans: list(shape({ id, name: str, items: listOf(planItem), days: opt(listOf(num)), skipWeeks: strs })),
  training_sessions: list(shape({ id, startedAt: stamp, endedAt: opt(stamp), planId: s, note: s, entries: listOf(sessionEntry),
    restTimer: opt(shape({ entryId: id, startedAt: stamp, durationSec: num })), returnAdjust: opt(shape({ days: num, pct: num })),
    routines: opt(listOf(shape({ routineId: id, name: str, startedAt: stamp, endedAt: stamp, done: num, total: num }))) })),
  training_routines: list(shape({ id, name: str, phase: str, items: listOf(shape({ id, ref: str, seconds: n, reps: n, rounds: n })) }))
};

// Bereiche mit Einstellungen: Unterfelder mit Einträgen und Felder, deren Standardwert (null) nichts über den Typ sagt.
const SUB = {
  water: { log: log(shape({ id, ml: num, min: n })) },
  caffeine: { log: log(shape({ id, min: num, mg: num, n: str, dur: n, ml: n, kcal: n })), foods: map(num) },
  alcohol: { log: log(shape({ id, min: num, ml: num, vol: num, kcal: n, n: str })) },
  supp: { items: list(shape({ id, name: str, kind: s, amount: (v) => num(v) || str(v), unit: str, form: s, mode: str, days: opt(listOf(num)), slot: str, time: s, from: opt(date), anchor: opt(date) })), log: log(str) },
  zyklus: { days: map(cycleDay, date), decoyDays: map(cycleDay, date), medList: list(str), decoySet: { kind: 'settings', key: 'zyklus' } },
  recipes: { own: list(ownRecipe), notes: map(str), cooking: map(listOf(num)) },
  week: { slots: map(shape({ id }), (k) => date(k.split('|')[0])), extra: list(shape({ key: str, text: str })) },
  diet: { allergens: list(str) },
  profile: { deficits: list(str) }
};
const NULLABLE = {
  profile: { sex: str, birthYear: num, heightCm: num, weightKg: num, bed: time, wake: time, cycle: str },
  wgoal: { target: num, date, maint: num, bmr: num },
  zyklus: { tol: num },
  week: { meals: listOf(str), portions: num },
  review: { seen: date }, closing: { hidden: date }, backupmeta: { last: stamp },
  training_settings: { focus: listOf(str), restSeconds: num, barKg: num, figure: str, lightWeek: date, lastBackupAt: stamp, tutorial: isObj, equipment: listOf(str) }
};

/** Einträge eines Bereichs filtern. miss() zählt jeden ausgelassenen Eintrag. */
function filter(rule, value, miss) {
  if (rule.kind === 'list') return value.filter((x) => rule.fn(x) || miss());
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (rule.kind === 'log') {
      if (!date(k) || !Array.isArray(v)) { miss(); continue; }
      const keep = v.filter((x) => rule.fn(x) || miss());
      if (keep.length) out[k] = keep;
    } else if (rule.key(k) && rule.fn(v)) out[k] = v; else miss();
  }
  return out;
}

const sameKind = (v, fallback) => (Array.isArray(fallback) ? Array.isArray(v) : isObj(fallback) ? isObj(v) : typeof v === typeof fallback && (typeof v !== 'number' || num(v)));

/** Einstellungen: Feld mit falschem Typ fällt weg (dann gilt der Standardwert); Unterobjekte wie Uhrzeiten genauso. */
function settings(key, value, defaults, miss) {
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    const known = isObj(defaults) && Object.hasOwn(defaults, k) ? defaults[k] : null;
    // null bei einfachen Werten stand schon so im Speicher; Listen und Objekte brauchen ihre Form
    if (known !== null && !(v === null && typeof known !== 'object') && !sameKind(v, known)) { miss(); continue; }
    const nul = NULLABLE[key]?.[k];
    if (nul && v !== null && !nul(v)) { miss(); continue; }
    const rule = SUB[key]?.[k];
    out[k] = rule ? (rule.kind === 'settings' ? settings(rule.key, v, defaults, miss) : filter(rule, v, miss)) : isObj(known) && Object.keys(known).length ? settings('', v, known, miss) : v;
  }
  return out;
}

/**
 * Prüft die Einträge aller Bereiche. defaultsOf(key) → Standardwert des Bereichs.
 * → { data, dropped } – data ohne unlesbare Einträge, dropped = { Bereich: Anzahl } (leer, wenn alles passt).
 */
export function checkContent(data, defaultsOf) {
  const out = {}, dropped = {};
  for (const [key, value] of Object.entries(data)) {
    const miss = () => { dropped[key] = (dropped[key] || 0) + 1; return false; };
    out[key] = AREAS[key] ? filter(AREAS[key], value, miss) : isObj(value) ? settings(key, value, defaultsOf(key), miss) : value;
  }
  return { data: out, dropped };
}
