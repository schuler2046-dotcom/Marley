// Reine Logik (ohne DOM), testbar mit `node --test`.
// Ereignis: { id, type: 'sleep'|'wake'|'pee'|'poo'|'food', t: ms, food?, g?, inside?, by?, del? }

export const FOODS = [
  { key: 'trocken', label: 'Trockenfutter', short: 'Trocken' },
  { key: 'nass', label: 'Nassfutter', short: 'Nass' },
  { key: 'barf', label: 'BARF', short: 'BARF' },
  { key: 'snack', label: 'Snack', short: 'Snack' }
];

export const pad = n => String(n).padStart(2, '0');

export const dayStart = ms => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
// Über den Kalender rechnen, damit die Zeitumstellung (23/25 h) stimmt.
export const addDays = (ms, n) => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime(); };
export const monthKey = ms => { const d = new Date(ms); return `ev-${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };

export const clock = ms => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

export function dur(ms) {
  const m = Math.max(0, Math.floor(ms / 60000));
  const h = Math.floor(m / 60);
  return h ? `${h} h ${pad(m % 60)}` : `${m} min`;
}

export const sortEvents = list => list.filter(e => !e.del).sort((a, b) => a.t - b.t || a.id.localeCompare(b.id));

// Schlafblöcke aus den Ereignissen. Doppelte "eingeschlafen" (beide tippen) zählen nur einmal.
export function sleepBlocks(events, now) {
  const blocks = [];
  let open = null;
  for (const e of events) {
    if (e.t > now) continue;
    if (e.type === 'sleep') { if (!open) open = e; }
    else if (e.type === 'wake' && open) { blocks.push({ from: open.t, to: e.t }); open = null; }
  }
  if (open) blocks.push({ from: open.t, to: now, ongoing: true });
  return blocks;
}

// Aktueller Zustand: schläft er, und seit wann gilt das?
export function sleepState(events, now) {
  let asleep = false, since = null;
  for (const e of events) {
    if (e.t > now) continue;
    if (e.type === 'sleep' && !asleep) { asleep = true; since = e.t; }
    else if (e.type === 'wake') { if (asleep || since === null) since = e.t; asleep = false; }
  }
  return { asleep, since };
}

export const lastOf = (events, type, now) => {
  for (let i = events.length - 1; i >= 0; i--) if (events[i].type === type && events[i].t <= now) return events[i];
  return null;
};

export function dayStats(events, day, now) {
  const start = dayStart(day), end = addDays(start, 1);
  // Schlaf und Wach zählen erst, seit Schlaf mitgeschrieben wird (nicht ab dem ersten Pipi).
  const firstSleep = events.find(e => e.type === 'sleep' || e.type === 'wake');
  const first = firstSleep ? firstSleep.t : now;
  const from = Math.max(start, first), to = Math.min(end, now);
  const tracked = Math.max(0, to - from);
  let sleep = 0, longest = 0;
  for (const b of sleepBlocks(events, now)) {
    const o = Math.min(b.to, to) - Math.max(b.from, from);
    if (o > 0) sleep += o;
    // Längster Block zählt an dem Tag, an dem er endet, in voller Länge.
    if (b.to > start && b.to <= end) longest = Math.max(longest, b.to - b.from);
  }
  const food = Object.fromEntries(FOODS.map(f => [f.key, 0]));
  let grams = 0, meals = 0, pee = 0, poo = 0, inside = 0;
  for (const e of events) {
    if (e.t < start || e.t >= end || e.t > now) continue;
    if (e.type === 'food') { food[e.food] = (food[e.food] || 0) + (e.g || 0); grams += e.g || 0; meals++; }
    if (e.type === 'pee') pee++;
    if (e.type === 'poo') poo++;
    if (e.inside) inside++;
  }
  // "Vollständig" = abgeschlossener Tag, an dem von Anfang an mitgeschrieben wurde.
  const complete = !!firstSleep && first <= start && end <= now;
  return { day: start, sleep, awake: tracked - sleep, tracked, longest, food, grams, meals, pee, poo, inside, complete };
}

export function toCsv(events) {
  const names = { sleep: 'eingeschlafen', wake: 'aufgewacht', pee: 'Pipi', poo: 'Kacka', food: 'Futter' };
  const q = v => `"${String(v ?? '').replace(/"/g, '""').replace(/^([=+\-@])/, "'$1")}"`;
  const rows = events.map(e => {
    const d = new Date(e.t);
    return [`${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`, clock(e.t), names[e.type],
      FOODS.find(f => f.key === e.food)?.label, e.g, e.inside ? 'ja' : '', e.by].map(q).join(';');
  });
  return ['Datum;Uhrzeit;Ereignis;Futterart;Gramm;Drinnen;Eingetragen von', ...rows].join('\n');
}
