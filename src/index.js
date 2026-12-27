import { localSlot } from '../public/stats.js';
import { collect } from './collector.js';

const HISTORY_DAYS = 184; // 6 meses

function json(data, { status = 200, maxAge = 0 } = {}) {
  return Response.json(data, {
    status,
    headers: {
      'Cache-Control': maxAge ? `public, max-age=${maxAge}` : 'no-store',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

async function getStations(env) {
  const [stations, state] = await env.DB.batch([
    env.DB.prepare('SELECT station_id AS id, name, lat, lon, capacity, bikes, docks FROM stations WHERE active = 1 ORDER BY name'),
    env.DB.prepare('SELECT observed_at FROM state WHERE id = 1')
  ]);
  return json({ observedAt: state.results[0]?.observed_at ?? null, stations: stations.results }, { maxAge: 60 });
}

async function getHistory(env, id) {
  const since = localSlot(new Date(Date.now() - HISTORY_DAYS * 86_400_000)).day;
  const { results } = await env.DB
    .prepare('SELECT day, bikes FROM daily WHERE station_id = ?1 AND day >= ?2 ORDER BY day')
    .bind(id, since).all();
  return json({ id, days: Object.fromEntries(results.map(r => [r.day, r.bikes])) }, { maxAge: 300 });
}

export default {
  async scheduled(_event, env) {
    await collect(env);
  },

  // Solo lectura: no existe ninguna ruta pública que escriba o lance una recogida.
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    const history = pathname.match(/^\/api\/history\/(\d{1,20})$/);
    if (pathname !== '/api/stations' && !history) return json({ error: 'No encontrado' }, { status: 404 });
    if (request.method !== 'GET') return json({ error: 'Método no permitido' }, { status: 405 });

    const { success } = await env.API_LIMITER.limit({ key: request.headers.get('CF-Connecting-IP') ?? 'local' });
    if (!success) return json({ error: 'Demasiadas peticiones. Espera un minuto.' }, { status: 429 });

    try {
      return history ? await getHistory(env, history[1]) : await getStations(env);
    } catch (error) {
      if (String(error).includes('no such table')) return json({ observedAt: null, stations: [], days: {} });
      console.error(error);
      return json({ error: 'Los datos no están disponibles ahora mismo' }, { status: 503 });
    }
  }
};
