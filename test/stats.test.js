import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze, averageDay, decodeDay, groupHistories, slotToTime, timeToSlot, weekday } from '../public/stats.js';

const from = timeToSlot('07:00'), to = timeToSlot('09:00');
const base = { from, to, weekdays: [1, 2, 3, 4, 5], period: 30, today: '2027-01-08', nowSlot: 287 };
/** Día con `value` bicis y los primeros `empty` tramos críticos a cero. */
const day = (value, empty = 0) => {
  const slots = Array(288).fill(String(value).padStart(2, '0'));
  slots.fill('00', from, from + empty);
  return slots;
};

test('decodifica bicis, sin dato y fuera de servicio', () => {
  const v = decodeDay('0700--..' + '..'.repeat(284));
  assert.deepEqual(v.slice(0, 4), [7, 0, null, null]);
  assert.equal(v.length, 288);
});

test('convierte horas y días de la semana', () => {
  assert.equal(slotToTime(timeToSlot('07:35')), '07:35');
  assert.equal(slotToTime(288), '24:00');
  assert.equal(weekday('2027-01-03'), 7);
  assert.equal(weekday('2027-01-04'), 1);
});

test('el grupo solo está vacío si lo están todas las estaciones a la vez', () => {
  const g = groupHistories([
    { '2027-01-04': '000002--..' + '..'.repeat(283) },
    { '2027-01-04': '0003--00..' + '..'.repeat(283) }
  ]);
  assert.deepEqual(g.get('2027-01-04').slice(0, 5), [0, 3, 2, 0, null]);
});

test('un día cuenta como sin bicis a partir de 15 minutos', () => {
  const g = groupHistories([{ '2027-01-04': day(5, 2).join(''), '2027-01-05': day(5, 3).join('') }]);
  const r = analyze(g, { ...base, today: '2027-01-05' });
  assert.equal(r.validDays, 2);
  assert.equal(r.emptyDays, 1);
  assert.equal(r.emptyDaysPct, 50);
});

test('los días sin datos suficientes no cuentan ni a favor ni en contra', () => {
  const partial = day(0);
  partial.fill('..', from, from + 10);
  const g = groupHistories([{ '2027-01-04': partial.join(''), '2027-01-06': day(5).join('') }]);
  const r = analyze(g, { ...base, today: '2027-01-06' });
  assert.equal(r.rows.length, 3); // incluye el día 5, del que no hay nada
  assert.equal(r.validDays, 1);
  assert.equal(r.emptyDays, 0);
  assert.ok(r.coveragePct < 60);
});

test('excluye fines de semana no elegidos y el día de hoy sin terminar', () => {
  const g = groupHistories([{ '2027-01-08': day(1).join(''), '2027-01-09': day(1).join(''), '2027-01-11': day(1).join('') }]);
  const r = analyze(g, { ...base, today: '2027-01-11', nowSlot: timeToSlot('08:00') });
  assert.deepEqual(r.rows.map(x => x.day), ['2027-01-08']);
});

test('sin datos no inventa porcentajes', () => {
  const r = analyze(new Map(), base);
  assert.equal(r.emptyDaysPct, null);
  assert.equal(r.coveragePct, null);
});

test('media por tramo ignorando huecos', () => {
  const g = new Map([['a', [2, null]], ['b', [4, null]]]);
  assert.deepEqual(averageDay(g, ['a', 'b']).slice(0, 2), [3, null]);
});
