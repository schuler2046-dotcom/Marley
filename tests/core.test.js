import test from 'node:test';
import assert from 'node:assert/strict';
import { sleepBlocks, sleepState, dayStats, dayStart, addDays, sortEvents, dur, toCsv, weightStats, ageInfo } from '../core.js';

const at = (d, h, m = 0) => new Date(2027, 0, d, h, m).getTime();
let n = 0;
const ev = (type, t, x = {}) => ({ id: 'e' + n++, type, t, ...x });
const H = 3600000;

test('Schlaf über Mitternacht wird auf beide Tage verteilt', () => {
  const e = sortEvents([ev('sleep', at(1, 22)), ev('wake', at(2, 6))]);
  assert.equal(dayStats(e, at(1, 12), at(3, 0)).sleep, 2 * H);
  const b = dayStats(e, at(2, 12), at(3, 0));
  assert.equal(b.sleep, 6 * H);
  assert.equal(b.awake, 18 * H);
  assert.equal(b.longest, 8 * H);
});

test('doppeltes "eingeschlafen" und verwaistes "aufgewacht" stören nicht', () => {
  const e = sortEvents([ev('wake', at(1, 8)), ev('sleep', at(1, 9)), ev('sleep', at(1, 9, 5)), ev('wake', at(1, 10))]);
  assert.deepEqual(sleepBlocks(e, at(1, 12)), [{ from: at(1, 9), to: at(1, 10) }]);
  assert.deepEqual(sleepState(e, at(1, 12)), { asleep: false, since: at(1, 10) });
});

test('laufender Schlaf zählt bis jetzt', () => {
  const e = [ev('sleep', at(1, 9))];
  assert.equal(dayStats(e, at(1, 0), at(1, 11)).sleep, 2 * H);
  assert.equal(sleepState(e, at(1, 11)).asleep, true);
});

test('Futter je Art, Gelöschtes zählt nicht, Starttag ist unvollständig', () => {
  const e = sortEvents([ev('wake', at(1, 7)), ev('food', at(1, 8), { food: 'trocken', g: 50 }), ev('food', at(1, 12), { food: 'barf', g: 100 }),
    ev('food', at(1, 13), { food: 'nass', g: 999, del: true }), ev('pee', at(1, 14), { inside: true })]);
  const s = dayStats(e, at(1, 0), at(2, 9));
  assert.equal(s.grams, 150);
  assert.equal(s.food.barf, 100);
  assert.equal(s.pee, 1);
  assert.equal(s.inside, 1);
  assert.equal(s.complete, false);
  assert.equal(dayStats(e, at(2, 0), at(3, 1)).complete, true);
});

test('Gassi-Einträge vor dem ersten Schlaf zählen nicht als Wachzeit', () => {
  const e = [ev('pee', at(1, 23)), ev('sleep', at(2, 10))];
  assert.equal(dayStats(e, at(2, 0), at(2, 12)).awake, 0);
  assert.equal(dayStats(e, at(2, 0), at(3, 1)).complete, false);
});

test('Zeitumstellung: Tagesgrenzen folgen dem Kalender', () => {
  const d = new Date(2027, 2, 28, 12).getTime();
  assert.equal(addDays(dayStart(d), 1), new Date(2027, 2, 29).getTime());
});

test('Dauer und CSV', () => {
  assert.equal(dur(65 * 60000), '1 h 05');
  assert.equal(dur(5 * 60000), '5 min');
  assert.match(toCsv([ev('pee', at(1, 8), { by: '=1+1' })]), /"'=1\+1"/);
});

test('Gewicht: Veränderung und Wochenschnitt, ohne Einfluss auf Tageswerte', () => {
  const e = sortEvents([ev('weight', at(1, 8), { kg: 5.2 }), ev('weight', at(15, 8), { kg: 6.4 })]);
  const w = weightStats(e, at(16, 0));
  assert.equal(w.sincePrev, 1.2);
  assert.equal(w.perWeek, 0.6);
  assert.equal(weightStats([e[0]], at(16, 0)).perWeek, null);
  assert.equal(dayStats(e, at(1, 0), at(2, 0)).grams, 0);
  assert.match(toCsv(e), /"5,2"/);
});

test('Alter als eine Zeile: Lebensmonat und Lebenswoche', () => {
  const at13 = (y, m, day) => ageInfo(new Date(y, m - 1, day, 13).getTime()).label;
  assert.equal(at13(2026, 10, 8), '1. Monat · 1. Lebenswoche');
  assert.equal(at13(2026, 12, 30), '3. Monat · 12. Lebenswoche');
  assert.equal(at13(2026, 12, 31), '3. Monat · 13. Lebenswoche');
  assert.equal(at13(2027, 1, 8), '4. Monat · 14. Lebenswoche');
  assert.equal(at13(2027, 10, 8), '13. Lebensmonat');
  assert.equal(at13(2028, 11, 9), '2 Jahre');
});
