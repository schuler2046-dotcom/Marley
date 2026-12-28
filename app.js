import { FOODS, pad, dayStart, addDays, clock, dur, sleepBlocks, sleepState, lastOf, dayStats, weightStats, kg, ageInfo, BIRTHDAY, toCsv } from './core.js';
import { createStore } from './store.js';

const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pref = {
  get: (k, f) => { try { return JSON.parse(localStorage.getItem('marley-' + k)) ?? f; } catch { return f; } },
  set: (k, v) => localStorage.setItem('marley-' + k, JSON.stringify(v))
};

// ---------- Rudel-Code ----------
const isLocalTest = new URLSearchParams(location.search).has('test');
const codeFrom = s => /marley-[a-z0-9]{20,}/.exec(String(s).toLowerCase())?.[0] || null;
let code = codeFrom(location.hash) || pref.get('code', null);
if (code) pref.set('code', code);
// Code in der Adresse halten: so bringt ihn das Home-Bildschirm-Symbol auf dem iPhone mit.
if (code && !location.hash) history.replaceState(null, '', '#h=' + code);
addEventListener('hashchange', () => { const c = codeFrom(location.hash); if (c && c !== code) { pref.set('code', c); location.reload(); } });

function newCode() {
  const abc = 'abcdefghijklmnopqrstuvwxyz0123456789';
  return 'marley-' + [...crypto.getRandomValues(new Uint8Array(24))].map(b => abc[b % 36]).join('');
}

const settings = () => ({ name: '', wakeMax: 60, peeMax: 120, grams: {}, ...pref.get('settings', {}) });
const saveSettings = patch => pref.set('settings', { ...settings(), ...patch });

// ---------- Zustand ----------
let tab = 'today', day = null /* null = heute */, range = 7, offset = 0, fixedTime = null, sync = 'local';
let store = null;

const VERSION = 10;   // zusammen mit der Cache-Version in sw.js hochzählen
const SYNC = { local: 'nur auf diesem Gerät', connecting: 'verbinde …', ok: 'synchron', pending: 'wird gesendet …', offline: 'offline, wird nachgesendet', error: 'Sync-Fehler' };

// ---------- Eintragen ----------
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const chosenTime = () => fixedTime ?? Date.now() - offset * 60000;

let lastTap = { type: null, at: 0 };
function log(type, extra = {}, t = chosenTime()) {
  if (lastTap.type === type && Date.now() - lastTap.at < 1500) return null;   // Doppeltipp
  lastTap = { type, at: Date.now() };
  const ev = { id: uid(), type, t, by: settings().name || undefined, ...extra };
  offset = 0; fixedTime = null;
  store.put(ev);
  navigator.vibrate?.(15);
  const actions = [{ label: 'Rückgängig', run: () => { lastTap.at = 0; store.put({ ...store.get(ev.id), del: true }); } }];
  if (type === 'pee' || type === 'poo') actions.unshift({ label: 'War drinnen', run: () => store.put({ ...store.get(ev.id), inside: true }) });
  toast(`${title(ev)} · ${clock(ev.t)}`, actions);
  return ev;
}

// Mehrere Einträge mit derselben Zeit aus einem Tipp (Pipi + Kacka, gemischtes Futter).
function logGroup(kind, parts, label, t = chosenTime(), extraActions = []) {
  if (lastTap.type === kind && Date.now() - lastTap.at < 1500) return;
  lastTap = { type: kind, at: Date.now() };
  const by = settings().name || undefined;
  const ids = parts.map(part => { const id = uid(); store.put({ id, t, by, ...part }); return id; });
  offset = 0; fixedTime = null;
  navigator.vibrate?.(15);
  const patch = change => ids.forEach(id => store.put({ ...store.get(id), ...change }));
  toast(`${label} · ${clock(t)}`, [
    ...extraActions.map(a => ({ label: a.label, run: () => patch(a.change) })),
    { label: 'Rückgängig', run: () => { lastTap.at = 0; patch({ del: true }); } }
  ]);
}

const logBoth = () => logGroup('both', [{ type: 'pee' }, { type: 'poo' }], 'Pipi + Kacka', chosenTime(), [{ label: 'War drinnen', change: { inside: true } }]);

const mealLabel = items => items.map(i => `${i.g} g ${FOODS.find(f => f.key === i.food)?.[items.length > 1 ? 'short' : 'label'] || 'Futter'}`).join(' + ');
const logMeal = items => logGroup('food', items.map(i => ({ type: 'food', ...i })), mealLabel(items));

// Die letzte Mahlzeit = alle Futter-Einträge mit derselben Zeit wie der letzte.
function lastMealItems(events, now) {
  const last = lastOf(events, 'food', now);
  return last ? events.filter(e => e.type === 'food' && e.t === last.t).map(e => ({ food: e.food, g: e.g })) : [];
}

let toastTimer;
function toast(text, actions = []) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(text)}</span>` + actions.map((a, i) => `<button data-i="${i}">${a.label}</button>`).join('');
  el.classList.add('show');
  el.onclick = e => {
    const b = e.target.closest('button');
    if (!b) return;
    actions[b.dataset.i].run();
    b.remove();
    if (!el.querySelector('button') || actions[b.dataset.i].label === 'Rückgängig') el.classList.remove('show');
  };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 7000);
}

function title(e) {
  if (e.type === 'sleep') return 'Eingeschlafen';
  if (e.type === 'wake') return 'Aufgewacht';
  if (e.type === 'pee') return 'Pipi' + (e.inside ? ' (drinnen)' : '');
  if (e.type === 'poo') return 'Kacka' + (e.inside ? ' (drinnen)' : '');
  if (e.type === 'weight') return `Gewicht ${kg(e.kg)} kg`;
  return `${e.g} g ${FOODS.find(f => f.key === e.food)?.label || 'Futter'}`;
}
// Pipi und Kacka mit derselben Zeit erscheinen in der Liste als eine Zeile.
function listRows(events) {
  const rows = [], toilet = new Map();
  for (const e of events) {
    if (e.type !== 'pee' && e.type !== 'poo') { rows.push([e]); continue; }
    const row = toilet.get(e.t);
    if (row && !row.some(x => x.type === e.type)) row.push(e);
    else { const fresh = [e]; toilet.set(e.t, fresh); rows.push(fresh); }
  }
  rows.forEach(r => r.length > 1 && r.sort((a, b) => (a.type === 'pee' ? -1 : 1)));
  return rows;
}
function rowTitle(row) {
  if (row.length === 1) return title(row[0]);
  if (row.every(e => e.inside)) return 'Pipi + Kacka (drinnen)';
  return row.map(title).join(' + ');
}
const ICON = { sleep: '🌙', wake: '☀️', pee: '💧', poo: '💩', food: '🦴', weight: '⚖️' };

// ---------- Marley ----------
const face = asleep => `<svg class="face" viewBox="0 0 120 110" aria-hidden="true">
  <path class="ear" d="M34 28C12 26 4 52 8 74c3 16 16 20 24 10 7-9 6-24 10-38z"/>
  <path class="ear" d="M86 28c22-2 30 24 26 46-3 16-16 20-24 10-7-9-6-24-10-38z"/>
  <path class="fur" d="M60 16c-22 0-32 17-31 37 1 14 6 22 10 30 4 9 11 15 21 15s17-6 21-15c4-8 9-16 10-30 1-20-9-37-31-37z"/>
  <ellipse class="muzzle" cx="60" cy="78" rx="19" ry="17"/>
  ${asleep
    ? '<path class="line" d="M41 54q6 6 12 0M67 54q6 6 12 0"/><text class="zzz" x="92" y="22">z</text><text class="zzz z2" x="103" y="11">z</text>'
    : '<circle class="eye" cx="47" cy="53" r="4.5"/><circle class="eye" cx="73" cy="53" r="4.5"/><circle class="glint" cx="48.5" cy="51.5" r="1.4"/><circle class="glint" cx="74.5" cy="51.5" r="1.4"/>'}
  <path class="eye" d="M52 70q8-5 16 0-2 8-8 8t-8-8z"/>
  <path class="line" d="M60 78v6m-8 1q8 6 16 0"/>
</svg>`;

// ---------- Ansicht "Heute" ----------
function viewToday(events, now) {
  const today = dayStart(now), shown = day ?? today;
  const st = sleepState(events, now);
  const s = dayStats(events, shown, now);
  const cfg = settings();
  const since = st.since ? dur(now - st.since) : null;

  let hint = '';
  const pee = lastOf(events, 'pee', now);
  if (!st.asleep && st.since && now - st.since > cfg.wakeMax * 60000) hint = `Schon ${since} wach. Zeit für Ruhe?`;
  else if (!st.asleep && pee && now - pee.t > cfg.peeMax * 60000) hint = `Letztes Pipi vor ${dur(now - pee.t)}. Kurz raus?`;

  const ago = type => { const e = lastOf(events, type, now); return e ? `vor ${dur(now - e.t)}` : 'noch nie'; };
  const lastMeal = lastMealItems(events, now);
  const w = weightStats(events, now);
  const weighed = w && Math.round((today - dayStart(w.last.t)) / 86400000);
  const weightInfo = w ? `${kg(w.last.kg)} kg · ${weighed === 0 ? 'heute' : weighed === 1 ? 'gestern' : `vor ${weighed} Tagen`}` : 'noch nie gewogen';

  const chips = [0, 5, 10, 15, 30].map(m =>
    `<button class="chip${fixedTime === null && offset === m ? ' on' : ''}" data-act="offset" data-m="${m}">${m ? '−' + m : 'Jetzt'}</button>`).join('');

  const rows = events.filter(e => e.t >= shown && e.t < addDays(shown, 1)).reverse();
  const blocks = sleepBlocks(events, now);
  const blockLen = e => {
    if (e.type !== 'wake') return '';
    const b = blocks.find(b => !b.ongoing && b.to === e.t);
    return b ? `<small>${dur(b.to - b.from)} geschlafen</small>` : '';
  };
  const dayName = shown === today ? 'Heute' : shown === addDays(today, -1) ? 'Gestern'
    : new Date(shown).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric' });

  const age = ageInfo(now);
  // Solange noch nichts vom Server da ist, keine Nullen als Tatsache zeigen.
  const waiting = !store.fresh();
  const unknown = waiting && !events.some(e => e.t >= shown && e.t < addDays(shown, 1));
  const val = v => unknown ? '…' : v;

  return `
  <button class="age" data-act="ages"><span>🎂 <b>${age.main}</b><small>${age.sub}</small></span><em>Kalender ›</em></button>
  <section class="hero ${st.asleep ? 'asleep' : ''}">
    ${face(st.asleep)}
    <div class="state">
      <p>${st.since ? (st.asleep ? 'Marley schläft seit' : 'Marley ist wach seit') : 'Marley ist'}</p>
      <strong>${since ?? 'bereit'}</strong>
      <small>${st.since ? 'seit ' + clock(st.since) + ' Uhr' : 'Tippe unten den ersten Eintrag'}</small>
    </div>
  </section>
  ${hint ? `<p class="hint">${esc(hint)}</p>` : ''}

  <div class="when" role="group" aria-label="Zeitpunkt des Eintrags">
    ${chips}
    <button class="chip${fixedTime !== null ? ' on' : ''}" data-act="pick">${fixedTime !== null ? clock(fixedTime) : 'Uhr…'}</button>
  </div>

  <button class="big" data-act="toggle" data-type="${st.asleep ? 'wake' : 'sleep'}">
    ${st.asleep ? '☀️ Aufgewacht' : '🌙 Eingeschlafen'}
  </button>
  <div class="trio">
    <button data-act="quick" data-type="pee"><b>💧</b><span>Pipi</span><small>${ago('pee')}</small></button>
    <button data-act="quick" data-type="poo"><b>💩</b><span>Kacka</span><small>${ago('poo')}</small></button>
    <button data-act="food"><b>🦴</b><span>Futter</span><small>${ago('food')}</small></button>
    <button class="both" data-act="both">💧💩 Pipi + Kacka zusammen</button>
  </div>
  ${lastMeal.length ? `<button class="repeat" data-act="repeat">Wie zuletzt: ${esc(mealLabel(lastMeal))}</button>` : ''}

  <button class="weigh" data-act="weigh"><span>⚖️ Gewicht eintragen</span><small>${weightInfo}</small></button>

  <div class="daynav">
    <button data-act="day" data-d="-1" aria-label="Tag zurück">‹</button>
    <h2>${dayName}</h2>
    <button data-act="day" data-d="1" aria-label="Tag vor" ${shown >= today ? 'disabled' : ''}>›</button>
  </div>
  ${waiting ? `<p class="note">${sync === 'offline' || sync === 'error' ? 'Keine Verbindung: Ihr seht den Stand dieses Handys.' : 'Wird abgeglichen …'}</p>` : ''}
  <div class="tiles">
    <div><small>Schlaf</small><strong>${val(dur(s.sleep))}</strong></div>
    <div><small>Wach</small><strong>${val(dur(s.awake))}</strong></div>
    <div><small>Futter</small><strong>${val(s.grams + ' g')}</strong></div>
    <div><small>Pipi / Kacka</small><strong>${val(`${s.pee} / ${s.poo}`)}</strong></div>
  </div>
  ${s.grams ? `<p class="split">${FOODS.filter(f => s.food[f.key]).map(f => `<span><i class="dot ${f.key}"></i>${f.short} ${s.food[f.key]} g</span>`).join('')}</p>` : ''}
  <ul class="log">
    ${listRows(rows).map(row => {
      const e = row[0];
      return `<li><button data-act="edit" data-id="${esc(row.map(x => x.id).join(','))}">
      <time>${clock(e.t)}</time><span class="ic">${row.map(x => ICON[x.type]).join('')}</span>
      <span class="what">${esc(rowTitle(row))}${blockLen(e)}</span><span class="by">${esc(e.by || '')}</span></button></li>`;
    }).join('')
    || '<li class="empty">Keine Einträge an diesem Tag.</li>'}
  </ul>
  <button class="ghost" data-act="add">+ Nachtragen</button>`;
}

// ---------- Gewicht ----------
const signed = v => (v > 0 ? '+' : v < 0 ? '−' : '±') + kg(Math.abs(v));
const fullDate = t => new Date(t).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit' });

function weightChart(list) {
  const W = 340, H = 170, L = 34, R = 12, T = 18, B = 22;
  const values = list.map(e => e.kg);
  // Gerundete Grenzen mit etwas Luft, damit die Linie nicht am Rand klebt.
  const span = Math.max(...values) - Math.min(...values);
  const step = span > 8 ? 5 : span > 3 ? 2 : span > 1 ? 1 : 0.5;
  const lo = Math.max(0, Math.floor((Math.min(...values) - step / 2) / step) * step);
  const hi = Math.ceil((Math.max(...values) + step / 2) / step) * step;
  const t0 = list[0].t, t1 = list[list.length - 1].t;
  const x = t => t1 === t0 ? (L + W - R) / 2 : L + (t - t0) / (t1 - t0) * (W - L - R);
  const y = v => T + (hi - v) / (hi - lo) * (H - T - B);
  const grid = [];
  for (let v = lo; v <= hi + 1e-9; v += step) grid.push(`<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${kg(v)}</text>`);
  const last = list[list.length - 1];
  return `<svg class="weightchart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Gewichtsverlauf in Kilogramm">
    ${grid.join('')}
    ${list.length > 1 ? `<polyline points="${list.map(e => `${x(e.t).toFixed(1)},${y(e.kg).toFixed(1)}`).join(' ')}"/>` : ''}
    ${list.map(e => `<g data-tip="${fullDate(e.t)}: ${kg(e.kg)} kg"><circle class="hit" cx="${x(e.t).toFixed(1)}" cy="${y(e.kg).toFixed(1)}" r="12"/><circle class="pt" cx="${x(e.t).toFixed(1)}" cy="${y(e.kg).toFixed(1)}" r="4.5"/></g>`).join('')}
    <text class="val" x="${Math.min(x(last.t), W - R)}" y="${y(last.kg) - 10}" text-anchor="${t1 === t0 ? 'middle' : 'end'}">${kg(last.kg)} kg</text>
    <text x="${t1 === t0 ? x(t0) : L}" y="${H - 6}" text-anchor="${t1 === t0 ? 'middle' : 'start'}">${fullDate(t0)}</text>
    ${t1 === t0 ? '' : `<text x="${W - R}" y="${H - 6}" text-anchor="end">${fullDate(t1)}</text>`}
  </svg>`;
}

function weightSection(events, now) {
  const w = weightStats(events, now);
  const button = '<button class="ghost" data-act="weigh">⚖️ Gewicht eintragen</button>';
  if (!w) return `<h3>Gewicht</h3><p class="note">Noch keine Wiegung. Ab der ersten seht ihr hier die Entwicklung.</p>${button}`;
  return `<h3>Gewicht (kg)</h3>
  <div class="tiles">
    <div><small>Aktuell</small><strong>${kg(w.last.kg)} kg</strong></div>
    <div><small>Seit letzter Wiegung</small><strong>${w.sincePrev === null ? '–' : signed(w.sincePrev) + ' kg'}</strong></div>
    <div><small>Seit erster Wiegung</small><strong>${w.sinceFirst === null ? '–' : signed(w.sinceFirst) + ' kg'}</strong></div>
    <div><small>Ø pro Woche</small><strong>${w.perWeek === null ? '–' : signed(w.perWeek) + ' kg'}</strong></div>
  </div>
  ${weightChart(w.list)}
  ${button}
  <table class="weights"><tr><th>Datum</th><th>Gewicht</th><th>Veränderung</th></tr>
  ${w.list.map((e, i) => `<tr data-act="edit" data-id="${esc(e.id)}"><td>${fullDate(e.t)}</td><td>${kg(e.kg)} kg</td><td>${i ? signed(Math.round((e.kg - w.list[i - 1].kg) * 100) / 100) + ' kg' : '–'}</td></tr>`).reverse().join('')}
  </table>
  <p class="note">Zum Ändern oder Löschen eine Zeile antippen.</p>`;
}

// ---------- Ansicht "Verlauf" ----------
function viewTrend(events, now) {
  const today = dayStart(now);
  const daily = events.filter(e => e.type !== 'weight');
  const first = daily.length ? dayStart(daily[0].t) : today;
  const days = [];
  for (let i = range - 1; i >= 0; i--) { const d = addDays(today, -i); if (d >= first) days.push(d); }
  const stats = days.map(d => dayStats(events, d, now));
  const full = stats.filter(s => s.complete);
  const avg = f => full.length ? full.reduce((a, s) => a + f(s), 0) / full.length : null;
  const show = (v, fmt) => v === null ? '–' : fmt(v);
  const wd = d => new Date(d).toLocaleDateString('de-DE', { weekday: 'short' }).slice(0, 2);
  const dm = d => { const x = new Date(d); return `${x.getDate()}.${x.getMonth() + 1}.`; };

  const blocks = sleepBlocks(events, now);
  const rhythm = stats.slice().reverse().map(s => {
    const end = addDays(s.day, 1), len = end - s.day;
    const pos = t => ((t - s.day) / len * 100).toFixed(2);
    const bars = blocks.filter(b => b.to > s.day && b.from < end).map(b => {
      const a = Math.max(b.from, s.day), z = Math.min(b.to, end);
      return `<i class="sl" style="left:${pos(a)}%;width:${((z - a) / len * 100).toFixed(2)}%" data-tip="Schlaf ${clock(b.from)} – ${b.ongoing ? 'jetzt' : clock(b.to)} (${dur(b.to - b.from)})"></i>`;
    }).join('');
    const marks = events.filter(e => e.t >= s.day && e.t < end && ['food', 'pee', 'poo'].includes(e.type)).map(e =>
      `<i class="mk ${e.type}" style="left:${pos(e.t)}%" data-tip="${esc(clock(e.t) + ' ' + title(e))}"></i>`).join('');
    return `<div class="row"><span>${wd(s.day)} ${dm(s.day)}</span><div class="track">${bars}${marks}</div></div>`;
  }).join('');

  const chart = (segments, label, tip) => {
    const max = Math.max(1, ...stats.map(label.value));
    return `<div class="bars">${stats.map(s => `<div class="col${s.day === today ? ' today' : ''}" data-tip="${esc(dm(s.day) + ' ' + tip(s))}">
      <em>${stats.length <= 7 ? label.text(s) : ''}</em>
      <div class="stack">${segments.map(g => g.value(s) ? `<i class="${g.cls}" style="height:${(g.value(s) / max * 100).toFixed(1)}%"></i>` : '').join('')}</div>
      <span>${stats.length <= 14 ? wd(s.day) : ''}</span></div>`).join('')}</div>`;
  };
  const h = ms => (ms / 3600000).toFixed(1).replace('.', ',');
  const usedFoods = FOODS.filter(f => stats.some(s => s.food[f.key]));

  if (!daily.length) return '<p class="empty">Sobald ihr die ersten Einträge habt, erscheint hier Marleys Rhythmus.</p>' + weightSection(events, now);
  return `
  <div class="when">${[7, 14, 30].map(n => `<button class="chip${range === n ? ' on' : ''}" data-act="range" data-n="${n}">${n} Tage</button>`).join('')}</div>
  <div class="tiles">
    <div><small>Ø Schlaf</small><strong>${show(avg(s => s.sleep), dur)}</strong></div>
    <div><small>Ø längster Block</small><strong>${show(avg(s => s.longest), dur)}</strong></div>
    <div><small>Ø Futter</small><strong>${show(avg(s => s.grams), v => Math.round(v) + ' g')}</strong></div>
    <div><small>Pfützen drinnen</small><strong>${stats.reduce((a, s) => a + s.inside, 0)}</strong></div>
  </div>
  <p class="note">Durchschnitt aus ${full.length} vollständigen Tagen. Heute und der Starttag zählen nicht mit. „Drinnen“ zählt alle gezeigten Tage.</p>

  <h3>Rhythmus</h3>
  <p class="legend"><span><i class="key sl"></i>Schlaf</span><span><i class="key food"></i>Futter</span><span><i class="key pee"></i>Pipi</span><span><i class="key poo"></i>Kacka</span></p>
  <div class="rhythm">${rhythm}<div class="row axis"><span></span><div><b>0</b><b>6</b><b>12</b><b>18</b><b>24 Uhr</b></div></div></div>

  <h3>Schlaf pro Tag (Stunden)</h3>
  ${chart([{ cls: 'sl', value: s => s.sleep }], { value: s => s.sleep, text: s => h(s.sleep) }, s => `Schlaf ${dur(s.sleep)}, wach ${dur(s.awake)}`)}

  <h3>Futter pro Tag (Gramm)</h3>
  <p class="legend">${usedFoods.map(f => `<span><i class="key ${f.key}"></i>${f.short}</span>`).join('')}</p>
  ${chart(FOODS.map(f => ({ cls: f.key, value: s => s.food[f.key] })), { value: s => s.grams, text: s => s.grams || '' },
    s => `${s.grams} g` + FOODS.filter(f => s.food[f.key]).map(f => `, ${f.short} ${s.food[f.key]}`).join(''))}

  <h3>Als Tabelle</h3>
  <table><tr><th>Tag</th><th>Schlaf</th><th>Wach</th><th>Futter</th><th>Pipi</th><th>Kacka</th></tr>
  ${stats.slice().reverse().map(s => `<tr><td>${dm(s.day)}</td><td>${dur(s.sleep)}</td><td>${dur(s.awake)}</td><td>${s.grams} g</td><td>${s.pee}</td><td>${s.poo}</td></tr>`).join('')}
  </table>
  ${weightSection(events, now)}`;
}

// ---------- Ansicht "Mehr" ----------
function viewMore() {
  const c = settings();
  return `
  <div class="card"><h3>Zu zweit nutzen</h3>
    ${code ? `<p>Schick diesen Link an die zweite Person. Er ist euer Schlüssel zu den Daten, also nicht weitergeben.</p>
      <button class="big small" data-act="share">Einladungslink teilen</button>`
    : '<p>Testmodus: Die Daten bleiben auf diesem Gerät.</p>'}
  </div>
  <div class="card"><h3>Dieses Handy</h3>
    <label>Dein Name (steht neben deinen Einträgen)<input data-set="name" value="${esc(c.name)}" maxlength="20"></label>
    <label>Hinweis „Zeit für Ruhe“ nach (Minuten wach)<input data-set="wakeMax" type="number" inputmode="numeric" min="15" value="${esc(c.wakeMax)}"></label>
    <label>Hinweis „Kurz raus“ nach (Minuten seit Pipi)<input data-set="peeMax" type="number" inputmode="numeric" min="15" value="${esc(c.peeMax)}"></label>
  </div>
  <div class="card"><h3>Auf den Home-Bildschirm</h3>
    <p>iPhone: diese Seite in Safari öffnen, auf „Teilen“ tippen, dann „Zum Home-Bildschirm“. Danach startet Marley wie eine App.</p>
  </div>
  <div class="card"><h3>Daten sichern</h3>
    <p>Alle Einträge als Tabelle, zum Beispiel für den Tierarzt.</p>
    <button class="ghost" data-act="export">CSV exportieren</button>
  </div>
  <p class="note">Version ${VERSION}</p>`;
}

// ---------- Alterskalender ----------
const shortDate = t => new Date(t).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' });
function agesSheet() {
  const now = Date.now(), age = ageInfo(now);
  // Aktuelle Lebenswoche und die nächsten 20.
  const weeks = Array.from({ length: 21 }, (_, i) => age.lifeWeek + i).map(n =>
    `<tr class="${n === age.lifeWeek ? 'now' : ''}"><td>${n}.</td><td>${shortDate(addDays(BIRTHDAY, 7 * (n - 1)))} – ${shortDate(addDays(BIRTHDAY, 7 * n - 1))}</td><td>${n - 1} Wo.</td></tr>`).join('');
  const born = new Date(BIRTHDAY);
  const marks = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 18, 24, 36, 48, 60].filter(m => m > age.months).slice(0, 8).map(m => {
    const t = new Date(born.getFullYear(), born.getMonth() + m, born.getDate()).getTime();
    return `<tr><td>${m % 12 === 0 ? (m === 12 ? '1 Jahr' : `${m / 12} Jahre`) : `${m} Monate`}</td><td>${new Date(t).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' })}</td></tr>`;
  }).join('');
  openSheet(`<h3>Marleys Alter: ${age.main}</h3>
    <p class="note">Geboren am 8. Oktober 2026. Die 1. Lebenswoche begann an diesem Tag, „Wo.“ sind die vollendeten Wochen zu Beginn der Zeile.</p>
    <table class="ages"><tr><th>Lebenswoche</th><th>Zeitraum</th><th>Alter</th></tr>${weeks}</table>
    <h3>Monate und Jahre</h3>
    <table class="ages"><tr><th>Er wird</th><th>am</th></tr>${marks}</table>
    <button class="ghost" data-act="close">Schließen</button>`);
}

// ---------- Eingabeblätter ----------
const sheet = () => $('#sheet');
function openSheet(html) { $('#toast').classList.remove('show'); sheet().innerHTML = `<div class="panel" role="dialog">${html}</div>`; sheet().hidden = false; }
function closeSheet() { sheet().hidden = true; sheet().innerHTML = ''; }

const localInput = t => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };

// Eigenes Fenster: iOS meldet schon beim Drehen am Rädchen eine Änderung,
// deshalb wird die Uhrzeit erst mit "Passt" übernommen.
function timeSheet() {
  openSheet(`<h3>Uhrzeit wählen</h3>
    <label>Gilt für den nächsten Eintrag<input id="picktime" type="time" value="${clock(fixedTime ?? Date.now())}"></label>
    <button class="big" data-act="picked">Passt</button><button class="ghost" data-act="close">Abbrechen</button>`);
}

// Ausgewählte Sorten mit Gramm. single = beim Bearbeiten eines Eintrags nur eine Sorte.
let food = { items: {}, single: false };
const PRESETS = { trocken: [30, 50, 70, 90], nass: [50, 100, 150, 200], barf: [50, 100, 150, 200], snack: [5, 10, 20, 30] };
const lastGrams = key => settings().grams[key] || PRESETS[key][1];
const picked = () => FOODS.filter(f => f.key in food.items);
const total = () => picked().reduce((a, f) => a + (Number(food.items[f.key]) || 0), 0);

const foodFields = () => `
  ${food.single ? '' : '<p class="note">Mehrere Sorten antippen, wenn gemischt wird.</p>'}
  <div class="chips">${FOODS.map(f => `<button class="chip${f.key in food.items ? ' on' : ''}" aria-pressed="${f.key in food.items}" data-act="kind" data-k="${f.key}">${f.short}</button>`).join('')}</div>
  ${picked().map(f => `<div class="foodrow"><b><i class="dot ${f.key}"></i>${f.label}</b>
    <div class="stepper"><button data-act="step" data-k="${f.key}" data-d="-5">−5</button>
      <label><input data-food="${f.key}" type="number" inputmode="numeric" min="1" max="2000" value="${food.items[f.key]}">g</label>
      <button data-act="step" data-k="${f.key}" data-d="5">+5</button></div>
    <div class="chips">${PRESETS[f.key].map(g => `<button class="chip${food.items[f.key] === g ? ' on' : ''}" data-act="grams" data-k="${f.key}" data-g="${g}">${g} g</button>`).join('')}</div></div>`).join('')}
  ${picked().length > 1 ? `<p class="total">Zusammen <b id="total">${total()} g</b></p>` : ''}`;
const redrawFood = () => { $('#foodfields').innerHTML = foodFields(); };

// Vorauswahl wie bei der letzten Mahlzeit: eine gleiche Mischung ist mit "Speichern" fertig.
function presetFood() {
  const last = lastMealItems(store.list(), Date.now());
  food = { single: false, items: Object.fromEntries(last.length ? last.map(i => [i.food, i.g]) : [['trocken', lastGrams('trocken')]]) };
}

function foodSheet() {
  presetFood();
  openSheet(`<h3>Futter</h3><div id="foodfields">${foodFields()}</div>
    <button class="big" data-act="savefood">Speichern</button><button class="ghost" data-act="close">Abbrechen</button>`);
}

const weightField = value => `<label>Gewicht in kg<input id="kg" type="text" inputmode="decimal" autocomplete="off" placeholder="z. B. 5,4" value="${value ? kg(value) : ''}"></label>`;
const readKg = () => {
  const v = Math.round(Number($('#kg').value.trim().replace(',', '.')) * 100) / 100;
  if (!(v >= 0.5 && v <= 60)) return toast('Bitte das Gewicht in kg angeben, z. B. 5,4'), null;
  return v;
};

function weightSheet() {
  openSheet(`<h3>Gewicht eintragen</h3>
    ${weightField()}
    <label>Gewogen am<input id="when" type="datetime-local" value="${localInput(Date.now())}"></label>
    <button class="big" data-act="saveweight">Speichern</button><button class="ghost" data-act="close">Abbrechen</button>`);
  $('#kg').focus();
}

function editSheet(row) {
  const ev = row[0], ids = row.map(e => e.id).join(',');
  if (ev.type === 'food') food = { single: true, items: { [ev.food]: ev.g } };
  openSheet(`<h3>${esc(rowTitle(row))}</h3>
    <label>Zeitpunkt<input id="when" type="datetime-local" value="${localInput(ev.t)}"></label>
    ${ev.type === 'food' ? `<div id="foodfields">${foodFields()}</div>` : ''}
    ${ev.type === 'weight' ? weightField(ev.kg) : ''}
    ${ev.type === 'pee' || ev.type === 'poo' ? `<label class="check"><input id="inside" type="checkbox" ${row.every(e => e.inside) ? 'checked' : ''}> war drinnen</label>` : ''}
    <button class="big" data-act="update" data-id="${esc(ids)}">Speichern</button>
    <div class="pair"><button class="ghost danger" data-act="delete" data-id="${esc(ids)}">Löschen</button><button class="ghost" data-act="close">Abbrechen</button></div>`);
}

let addType = 'block';
function addSheet() {
  const base = day === null ? Date.now() : day + 12 * 3600000;
  const types = [['block', 'Schlaf von–bis'], ['sleep', 'Eingeschlafen'], ['wake', 'Aufgewacht'], ['pee', 'Pipi'], ['poo', 'Kacka'], ['food', 'Futter']];
  openSheet(`<h3>Nachtragen</h3>
    <div class="chips">${types.map(([k, l]) => `<button class="chip${addType === k ? ' on' : ''}" data-act="addtype" data-k="${k}">${l}</button>`).join('')}</div>
    <label>${addType === 'block' ? 'Von' : 'Zeitpunkt'}<input id="when" type="datetime-local" value="${localInput(addType === 'block' ? base - 3600000 : base)}"></label>
    ${addType === 'block' ? `<label>Bis<input id="until" type="datetime-local" value="${localInput(base)}"></label>` : ''}
    ${addType === 'food' ? `<div id="foodfields">${foodFields()}</div>` : ''}
    <button class="big" data-act="saveadd">Speichern</button><button class="ghost" data-act="close">Abbrechen</button>`);
}

const readWhen = id => {
  const t = new Date($(id).value).getTime();
  if (!Number.isFinite(t)) return toast('Bitte eine Uhrzeit angeben'), null;
  if (t > Date.now() + 60000) return toast('Das liegt in der Zukunft'), null;
  return t;
};
const readFood = () => {
  const items = picked().map(f => ({ food: f.key, g: Math.round(Number(food.items[f.key])) }));
  if (!items.length) return toast('Bitte eine Futtersorte wählen'), null;
  if (items.some(i => !(i.g > 0 && i.g <= 2000))) return toast('Bitte Gramm zwischen 1 und 2000 angeben'), null;
  saveSettings({ grams: { ...settings().grams, ...Object.fromEntries(items.map(i => [i.food, i.g])) } });
  return items;
};

// ---------- Aktionen ----------
const actions = {
  tab: d => { tab = d.tab; day = null; scrollTo(0, 0); },
  offset: d => { offset = Number(d.m); fixedTime = null; },
  pick: timeSheet,
  ages: agesSheet,
  weigh: weightSheet,
  saveweight: () => {
    const value = readKg(), t = value === null ? null : readWhen('#when');
    if (t === null) return;
    const ev = { id: uid(), type: 'weight', t, kg: value, by: settings().name || undefined };
    store.put(ev);
    closeSheet();
    toast(title(ev), [{ label: 'Rückgängig', run: () => store.put({ ...ev, del: true }) }]);
  },
  picked: () => {
    const value = $('#picktime').value;
    if (!value) return toast('Bitte eine Uhrzeit angeben');
    const [h, m] = value.split(':').map(Number), d = new Date();
    d.setHours(h, m, 0, 0);
    // Eine Uhrzeit "in der Zukunft" meint gestern (z. B. 23:50 nach Mitternacht).
    if (d.getTime() > Date.now() + 60000) d.setDate(d.getDate() - 1);
    fixedTime = d.getTime(); offset = 0;
    closeSheet();
  },
  toggle: d => log(d.type),
  quick: d => log(d.type),
  both: () => logBoth(),
  food: foodSheet,
  repeat: () => logMeal(lastMealItems(store.list(), Date.now())),
  kind: d => {
    if (food.single) food.items = {};
    if (d.k in food.items) delete food.items[d.k]; else food.items[d.k] = lastGrams(d.k);
    redrawFood();
  },
  grams: d => { food.items[d.k] = Number(d.g); redrawFood(); },
  step: d => { food.items[d.k] = Math.max(5, (Number(food.items[d.k]) || 0) + Number(d.d)); redrawFood(); },
  savefood: () => { const items = readFood(); if (items) { closeSheet(); logMeal(items); } },
  day: d => { const t = dayStart(Date.now()); const n = addDays(day ?? t, Number(d.d)); day = n >= t ? null : n; },
  range: d => { range = Number(d.n); },
  edit: d => editSheet(d.id.split(',').map(id => store.get(id))),
  add: () => { addType = 'block'; presetFood(); addSheet(); },
  addtype: d => { addType = d.k; addSheet(); },
  saveadd: () => {
    const t = readWhen('#when');
    if (t === null) return;
    const base = { by: settings().name || undefined };
    if (addType === 'block') {
      const end = readWhen('#until');
      if (end === null) return;
      if (end <= t) return toast('„Bis“ muss nach „Von“ liegen');
      store.put({ id: uid(), type: 'sleep', t, ...base });
      store.put({ id: uid(), type: 'wake', t: end, ...base });
    } else if (addType === 'food') {
      const items = readFood();
      if (!items) return;
      items.forEach(i => store.put({ id: uid(), type: 'food', t, ...i, ...base }));
    } else store.put({ id: uid(), type: addType, t, ...base });
    closeSheet();
    toast('Nachgetragen');
  },
  update: d => {
    const row = d.id.split(',').map(id => ({ ...store.get(id) })), t = readWhen('#when');
    if (t === null) return;
    // Unveränderte Zeit behalten (das Feld kennt keine Sekunden), sonst zerfällt eine gemischte Mahlzeit.
    const moved = $('#when').value !== localInput(row[0].t);
    let meal = null, weight = null;
    if (row[0].type === 'weight') { weight = readKg(); if (weight === null) return; }
    if (row[0].type === 'food') { const items = readFood(); if (!items) return; meal = items[0]; }
    // Häkchen nur übernehmen, wenn es geändert wurde (sonst ginge "nur Pipi drinnen" verloren).
    const box = $('#inside'), insideChanged = box && box.checked !== box.defaultChecked;
    for (const ev of row) {
      if (moved) ev.t = t;
      if (meal) Object.assign(ev, meal);
      if (weight !== null) ev.kg = weight;
      if (insideChanged) ev.inside = box.checked || undefined;
      store.put(ev);
    }
    closeSheet();
  },
  delete: d => {
    const row = d.id.split(',').map(id => store.get(id));
    row.forEach(ev => store.put({ ...ev, del: true }));
    closeSheet();
    toast('Gelöscht', [{ label: 'Rückgängig', run: () => row.forEach(ev => store.put({ ...ev })) }]);
  },
  close: closeSheet,
  share: async () => {
    const url = location.origin + location.pathname + '#h=' + code;
    try {
      if (navigator.share) await navigator.share({ title: 'Marley', url });
      else { await navigator.clipboard.writeText(url); toast('Link kopiert'); }
    } catch (e) { if (e.name !== 'AbortError') prompt('Link kopieren:', url); }
  },
  export: () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + toCsv(store.list())], { type: 'text/csv' }));
    a.download = 'marley.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  },
  create: () => { pref.set('code', newCode()); location.hash = ''; location.reload(); },
  join: () => {
    const c = codeFrom($('#invite').value);
    if (!c) return toast('Das ist kein gültiger Einladungslink');
    pref.set('code', c); history.replaceState(null, '', '#h=' + c); location.reload();
  }
};

// ---------- Rendern ----------
function render() {
  const app = $('#app');
  if (!store) {
    $('nav').hidden = true;
    app.innerHTML = `<section class="welcome">${face(false)}<h1>Marley</h1>
      <p>Schlaf, Futter und Gassi mit einem Tipp. Für euch beide.</p>
      <button class="big" data-act="create">Neu starten (erstes Handy)</button>
      <label>Zweites Handy: Einladungslink hier einfügen<input id="invite" autocomplete="off" autocapitalize="off"></label>
      <button class="ghost" data-act="join">Beitreten</button></section>`;
    return;
  }
  // Nicht neu zeichnen, während jemand in ein Feld tippt.
  if (app.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
  const events = store.list(), now = Date.now();
  app.innerHTML = tab === 'today' ? viewToday(events, now) : tab === 'trend' ? viewTrend(events, now) : viewMore();
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  const s = $('#sync');
  s.textContent = SYNC[sync];
  s.dataset.state = sync;
}

document.addEventListener('click', e => {
  const tip = e.target.closest('[data-tip]');
  if (tip) return toast(tip.dataset.tip);
  if (e.target === sheet()) return closeSheet();
  const el = e.target.closest('button[data-act], tr[data-act]');
  if (!el || el.disabled) return;
  actions[el.dataset.act](el.dataset);
  render();
});
document.addEventListener('input', e => {
  const key = e.target.dataset.food;
  if (!key) return;
  food.items[key] = Number(e.target.value);
  if ($('#total')) $('#total').textContent = `${total()} g`;
});
document.addEventListener('change', e => {
  const el = e.target;
  if (el.dataset.set) {
    const num = el.type === 'number';
    saveSettings({ [el.dataset.set]: num ? Math.max(15, Number(el.value) || 15) : el.value.trim() });
  }
});

if (code || isLocalTest) {
  if (isLocalTest) code = null;
  store = createStore(code, () => render(), state => { sync = state; render(); });
  store.connect();
}
render();
setInterval(render, 30000);
// Zurück aus dem Hintergrund: Anzeige auf heute und Verbindung neu aufbauen.
let hiddenSince = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenSince = Date.now(); return; }
  offset = 0; fixedTime = null; day = null;
  if (hiddenSince && Date.now() - hiddenSince > 5000) store?.refresh();
  render();
});
addEventListener('pageshow', e => { if (e.persisted) { store?.refresh(); render(); } });
addEventListener('online', () => store?.refresh());
// Neue Version sofort anwenden: beim Zurückholen der App nachsehen und danach neu laden.
if ('serviceWorker' in navigator) {
  const hadWorker = !!navigator.serviceWorker.controller;
  let reload = false;
  const apply = () => { if (reload && sheet().hidden) location.reload(); };
  navigator.serviceWorker.addEventListener('controllerchange', () => { reload = hadWorker; apply(); });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg =>
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { apply(); reg.update().catch(() => {}); } }));
}
