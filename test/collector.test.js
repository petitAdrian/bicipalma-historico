import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { getPlatformProxy } from 'wrangler';
import { localSlot } from '../public/stats.js';
import { normalize, save } from '../src/collector.js';
import worker from '../src/index.js';

const NOW = 1798399900;
const info = { data: { stations: [
  { station_id: '1', name: 'Uno', lat: 39.5, lon: 2.6, capacity: 20 },
  { station_id: '2', name: 'Dos', lat: 39.6, lon: 2.7, capacity: 10 }
] } };
const status = (a = {}, b = {}, updated = NOW) => ({ last_updated: updated, data: { stations: [
  { station_id: '1', num_bikes_available: 7, num_docks_available: 13, is_installed: true, is_renting: true, ...a },
  { station_id: '2', num_bikes_available: 0, num_docks_available: 10, is_installed: true, is_renting: true, ...b }
] } });

test('usa la hora de Palma en invierno y en verano', () => {
  assert.deepEqual(localSlot(new Date('2026-12-31T23:07:00Z')), { day: '2027-01-01', slot: 1 });
  assert.deepEqual(localSlot(new Date('2026-07-01T05:00:00Z')), { day: '2026-07-01', slot: 84 });
});

test('distingue estación vacía de estación fuera de servicio', () => {
  const s = normalize(info, status({ is_renting: false }), NOW);
  assert.equal(s[0].bikesCode, '--');
  assert.equal(s[1].bikesCode, '00');
});

test('rechaza feeds antiguos, vacíos o con valores no válidos', () => {
  assert.throws(() => normalize(info, status({}, {}, NOW - 3600), NOW), /desactualizado/);
  assert.throws(() => normalize(info, { last_updated: NOW, data: { stations: [] } }, NOW), /vacío/);
  assert.throws(() => normalize(info, status({ num_bikes_available: -1 }), NOW), /no válido/);
});

let platform, db;
before(async () => {
  platform = await getPlatformProxy({ persist: false });
  db = platform.env.DB;
});
after(() => platform.dispose());
beforeEach(() => db.batch(['stations', 'daily', 'state'].map(t => db.prepare(`DROP TABLE IF EXISTS ${t}`))));

const get = async (path, init) => {
  const env = { DB: db, API_LIMITER: { limit: async () => ({ success: true }) } };
  const response = await worker.fetch(new Request(`http://x${path}`, init), env);
  return { status: response.status, body: await response.json() };
};

test('guarda tramos sucesivos sin pisar los anteriores', async () => {
  const t1 = new Date();
  t1.setUTCHours(10, 0, 0, 0);
  const t2 = new Date(t1.getTime() + 10 * 60_000);
  await save(db, normalize(info, status(), NOW), t1);
  await save(db, normalize(info, status({ num_bikes_available: 3 }), NOW), t2);
  const { day, slot } = localSlot(t1);
  const text = (await get('/api/history/1')).body.days[day];
  assert.equal(text.length, 576);
  assert.equal(text.slice(slot * 2, slot * 2 + 6), '07..03');
  assert.equal(text.replaceAll('.', ''), '0703');
});

test('escribe bien el primer y el último tramo del día', async () => {
  await save(db, normalize(info, status(), NOW), new Date('2027-01-10T22:59:00Z'));
  await save(db, normalize(info, status(), NOW), new Date('2027-01-09T23:01:00Z'));
  const row = await db.prepare("SELECT bikes, docks FROM daily WHERE station_id = '1'").first();
  assert.equal(row.bikes, '07' + '..'.repeat(286) + '07');
  assert.equal(row.docks, '13' + '..'.repeat(286) + '13');
});

test('una estación retirada sale de la lista pero conserva su histórico', async () => {
  const stations = normalize(info, status(), NOW);
  await save(db, stations, new Date());
  await save(db, stations.slice(0, 1), new Date());
  assert.deepEqual((await get('/api/stations')).body.stations.map(s => s.id), ['1']);
  assert.equal(Object.keys((await get('/api/history/2')).body.days).length, 1);
});

test('gasta menos de 100.000 escrituras diarias con 126 estaciones', async () => {
  const stations = Array.from({ length: 126 }, (_, i) => ({
    id: String(i), name: 'E', lat: 1.5, lon: 2.5, capacity: 9, bikes: 1, docks: 1, bikesCode: '01', docksCode: '01'
  }));
  await save(db, stations, new Date());
  // Peor caso: cambian todas las estaciones en cada lectura.
  const changed = stations.map(s => ({ ...s, bikes: 2 }));
  let written = 0;
  const spy = { prepare: sql => db.prepare(sql), batch: async s => {
    const results = await db.batch(s);
    written = results.reduce((n, r) => n + r.meta.rows_written, 0);
    return results;
  } };
  await save(spy, changed, new Date());
  assert.ok(written > 0);
  assert.ok(written * 288 < 100_000, `${written * 288} escrituras al día`);
});

test('la API responde vacía antes de la primera recogida y es de solo lectura', async () => {
  assert.deepEqual((await get('/api/stations')).body.stations, []);
  assert.equal((await get('/api/stations', { method: 'POST' })).status, 405);
  assert.equal((await get("/api/history/1'--")).status, 404);
});
