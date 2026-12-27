import { localSlot, SLOTS_PER_DAY } from '../public/stats.js';
import { SCHEMA } from './schema.js';

const DISCOVERY_URL = 'https://gbfs.nextbike.net/maps/gbfs/v2/nextbike_ea/gbfs.json';
const MAX_FEED_AGE_SECONDS = 15 * 60;

function code(value) {
  if (value === null) return '..';
  return String(Math.min(value, 99)).padStart(2, '0');
}

const isCount = n => Number.isInteger(n) && n >= 0;

/** Une los dos feeds. Lanza un error antes que guardar datos dudosos. */
export function normalize(information, status, nowSeconds) {
  const infos = information?.data?.stations;
  const statuses = status?.data?.stations;
  if (!infos?.length || !statuses?.length) throw new Error('Feed vacío o con estructura inesperada');
  const updated = status.last_updated;
  if (!Number.isInteger(updated)) throw new Error('Feed sin last_updated');
  if (nowSeconds - updated > MAX_FEED_AGE_SECONDS) {
    throw new Error(`Feed desactualizado: ${nowSeconds - updated} s de antigüedad`);
  }
  const byId = new Map(infos.map(s => [String(s.station_id), s]));
  return statuses.map(s => {
    const id = String(s.station_id);
    const info = byId.get(id) ?? {};
    if (!isCount(s.num_bikes_available)) throw new Error(`Número de bicis no válido en la estación ${id}`);
    const open = s.is_installed === true && s.is_renting === true;
    const bikes = open ? s.num_bikes_available : null;
    const docks = open && isCount(s.num_docks_available) ? s.num_docks_available : null;
    return {
      id, name: info.name ?? id, lat: info.lat ?? null, lon: info.lon ?? null,
      capacity: info.capacity ?? null, bikes, docks,
      bikesCode: open ? code(bikes) : '--', docksCode: open ? code(docks) : '--'
    };
  });
}

async function getJson(url) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, {
        headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15_000)
      });
      if (!response.ok) throw new Error(`HTTP ${response.status} en ${url}`);
      return await response.json();
    } catch (error) {
      if (attempt === 2) throw error;
    }
  }
}

async function fetchFeeds() {
  const discovery = await getJson(DISCOVERY_URL);
  const feeds = discovery.data?.es?.feeds ?? Object.values(discovery.data ?? {})[0]?.feeds ?? [];
  const url = name => {
    const feed = feeds.find(f => f.name === name);
    if (!feed) throw new Error(`Falta el feed ${name}`);
    return feed.url;
  };
  return Promise.all([getJson(url('station_information')), getJson(url('station_status'))]);
}

const UPSERT_STATIONS = `
  INSERT INTO stations (station_id, name, lat, lon, capacity, bikes, docks, active)
  SELECT value->>'id', value->>'name', value->>'lat', value->>'lon', value->>'capacity',
         value->>'bikes', value->>'docks', 1
  FROM json_each(?1) WHERE true
  ON CONFLICT (station_id) DO UPDATE SET
    name = excluded.name, lat = excluded.lat, lon = excluded.lon, capacity = excluded.capacity,
    bikes = excluded.bikes, docks = excluded.docks, active = 1
  WHERE (name, lat, lon, capacity, bikes, docks, active) IS NOT
        (excluded.name, excluded.lat, excluded.lon, excluded.capacity, excluded.bikes, excluded.docks, 1)`;

const RETIRE_STATIONS = `
  UPDATE stations SET active = 0, bikes = NULL, docks = NULL
  WHERE active = 1 AND station_id NOT IN (SELECT value->>'id' FROM json_each(?1))`;

// ?3 = día vacío, ?4 = posición (desde 0) del tramo dentro de la cadena
const UPSERT_DAILY = `
  INSERT INTO daily (station_id, day, bikes, docks)
  SELECT value->>'id', ?2,
         substr(?3, 1, ?4) || (value->>'bikesCode') || substr(?3, ?4 + 3),
         substr(?3, 1, ?4) || (value->>'docksCode') || substr(?3, ?4 + 3)
  FROM json_each(?1) WHERE true
  ON CONFLICT (station_id, day) DO UPDATE SET
    bikes = substr(bikes, 1, ?4) || substr(excluded.bikes, ?4 + 1, 2) || substr(bikes, ?4 + 3),
    docks = substr(docks, 1, ?4) || substr(excluded.docks, ?4 + 1, 2) || substr(docks, ?4 + 3)`;

/** Guarda una lectura completa. batch() es una transacción: o entra todo o nada. */
export async function save(db, stations, date) {
  const { day, slot } = localSlot(date);
  const json = JSON.stringify(stations);
  await db.batch([
    ...SCHEMA.map(sql => db.prepare(sql)),
    db.prepare(UPSERT_STATIONS).bind(json),
    db.prepare(RETIRE_STATIONS).bind(json),
    db.prepare(UPSERT_DAILY).bind(json, day, '..'.repeat(SLOTS_PER_DAY), slot * 2),
    db.prepare(`INSERT INTO state (id, observed_at) VALUES (1, ?1)
                ON CONFLICT (id) DO UPDATE SET observed_at = excluded.observed_at`)
      .bind(Math.floor(date.getTime() / 1000))
  ]);
}

export async function collect(env) {
  const [information, status] = await fetchFeeds();
  const now = new Date();
  const stations = normalize(information, status, Math.floor(now.getTime() / 1000));
  await save(env.DB, stations, now);
  console.log(`Guardadas ${stations.length} estaciones`);
}
