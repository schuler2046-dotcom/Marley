// Reine Logik (ohne DOM), testbar mit `node --test`.
// Ereignis: { id, type: 'sleep'|'wake'|'pee'|'poo'|'food'|'weight', t: ms, food?, g?, kg?, inside?, by?, del? }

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

export const kg = v => v.toLocaleString('de-DE', { maximumFractionDigits: 2 });

// Wiegungen (schon zeitlich sortiert) und was sich daraus ablesen lässt.
export function weightStats(events, now) {
  const list = events.filter(e => e.type === 'weight' && e.t <= now);
  if (!list.length) return null;
  const first = list[0], last = list[list.length - 1], prev = list[list.length - 2] || null;
  const weeks = (last.t - first.t) / (7 * 86400000);
  const round = v => Math.round(v * 100) / 100;
  return { list, first, last, prev,
    sincePrev: prev ? round(last.kg - prev.kg) : null,
    sinceFirst: prev ? round(last.kg - first.kg) : null,
    // Erst ab einer Woche Abstand sinnvoll, sonst verzerrt die Tagesschwankung.
    perWeek: weeks >= 1 ? round((last.kg - first.kg) / weeks) : null };
}

export const BIRTHDAY = new Date(2026, 9, 8).getTime();   // Marley, 8. Oktober 2026

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// Alter nach Kalendertagen. "11 Wochen alt" und "in der 12. Lebenswoche" meinen dasselbe.
export function ageInfo(now, birth = BIRTHDAY) {
  const days = Math.round((dayStart(now) - dayStart(birth)) / 86400000);
  const weeks = Math.floor(days / 7), rest = days % 7, lifeWeek = weeks + 1;
  const a = new Date(birth), b = new Date(now);
  const months = (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth() - (b.getDate() < a.getDate() ? 1 : 0);
  const years = Math.floor(months / 12), extra = months % 12;
  const weekText = plural(weeks, 'Woche', 'Wochen') + (rest ? ` + ${plural(rest, 'Tag', 'Tage')}` : '');
  let main, sub;
  if (months < 6) { main = weekText; sub = `${lifeWeek}. Lebenswoche` + (months ? ` · ${plural(months, 'Monat', 'Monate')}` : ''); }
  else if (months < 24) {
    main = plural(months, 'Monat', 'Monate');
    sub = months < 12 ? `${weekText} · ${lifeWeek}. Lebenswoche` : `1 Jahr${extra ? ` + ${plural(extra, 'Monat', 'Monate')}` : ''}`;
  } else { main = `${years} Jahre`; sub = extra ? `+ ${plural(extra, 'Monat', 'Monate')}` : 'genau'; }
  return { days, weeks, rest, lifeWeek, months, years, main, sub };
}

export function toCsv(events) {
  const names = { sleep: 'eingeschlafen', wake: 'aufgewacht', pee: 'Pipi', poo: 'Kacka', food: 'Futter', weight: 'Gewicht' };
  const q = v => `"${String(v ?? '').replace(/"/g, '""').replace(/^([=+\-@])/, "'$1")}"`;
  const rows = events.map(e => {
    const d = new Date(e.t);
    return [`${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`, clock(e.t), names[e.type],
      FOODS.find(f => f.key === e.food)?.label, e.g, e.inside ? 'ja' : '', e.by, e.kg ? kg(e.kg) : ''].map(q).join(';');
  });
  return ['Datum;Uhrzeit;Ereignis;Futterart;Gramm;Drinnen;Eingetragen von;Gewicht (kg)', ...rows].join('\n');
}
