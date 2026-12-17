"""Recolector GBFS BiciPalma -> Turso SQL over HTTP. Python stdlib only."""
import json
import logging
import os
import sys
import time
import urllib.request
from datetime import datetime, timezone

DISCOVERY = os.getenv('GBFS_URL', 'https://gbfs.nextbike.net/maps/gbfs/v2/nextbike_ea/gbfs.json')
LOG = logging.getLogger('bicipalma')


def get_json(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'BiciPalmaHistorico/0.1 (public-interest research)', 'Accept': 'application/json'})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=25) as res:
                return json.load(res)
        except Exception:
            if attempt == 2:
                raise
            time.sleep(2 ** attempt)


def feeds(document):
    data = document.get('data', {})
    groups = data.values() if isinstance(data, dict) else []
    for group in groups:
        if isinstance(group, dict) and isinstance(group.get('feeds'), list):
            mapping = {x['name']: x['url'] for x in group['feeds']}
            if 'station_status' in mapping and 'station_information' in mapping:
                return mapping
    raise ValueError('No se encuentran feeds station_status y station_information')


def required_int(value, name):
    if type(value) is not int or value < 0:
        raise ValueError(f'{name} no es entero no negativo: {value!r}')
    return value


def normalize(status, information, observed_at):
    statuses = status.get('data', {}).get('stations', [])
    infos = information.get('data', {}).get('stations', [])
    if not isinstance(statuses, list) or not statuses or not isinstance(infos, list) or not infos:
        raise ValueError('Feed vacío o estructura inválida')
    meta = {str(x['station_id']): x for x in infos}
    stations, rows = [], []
    seen = set()
    for item in statuses:
        sid = str(item['station_id'])
        if sid in seen:
            raise ValueError('ID duplicado en feed: ' + sid)
        seen.add(sid)
        bikes = required_int(item['num_bikes_available'], 'num_bikes_available')
        docks = item.get('num_docks_available')
        if docks is not None:
            docks = required_int(docks, 'num_docks_available')
        info = meta.get(sid, {})
        stations.append((sid, str(info.get('name', sid)), info.get('lat'), info.get('lon'), info.get('capacity')))
        reported = item.get('last_reported')
        if reported is not None:
            reported = required_int(reported, 'last_reported')
        rows.append((sid, observed_at, reported, bikes, docks, int(bool(item.get('is_renting', False))), int(bool(item.get('is_returning', False))), int(bool(item.get('is_installed', False)))))
    return stations, rows


def arg(value):
    if value is None:
        return {'type': 'null'}
    if type(value) is int:
        return {'type': 'integer', 'value': str(value)}
    if type(value) is float:
        return {'type': 'float', 'value': value}
    return {'type': 'text', 'value': str(value)}


class Turso:
    def __init__(self):
        url = os.environ['TURSO_DATABASE_URL']
        self.url = url.replace('libsql://', 'https://').replace('turso://', 'https://').rstrip('/') + '/v2/pipeline'
        self.token = os.environ['TURSO_AUTH_TOKEN']

    def execute(self, statements):
        payload = {'requests': [{'type': 'execute', 'stmt': {'sql': sql, 'args': [arg(x) for x in args]}} for sql, args in statements] + [{'type': 'close'}]}
        req = urllib.request.Request(self.url, data=json.dumps(payload).encode(), headers={'Authorization': 'Bearer ' + self.token, 'Content-Type': 'application/json'}, method='POST')
        with urllib.request.urlopen(req, timeout=60) as response:
            result = json.load(response)
        for entry in result.get('results', []):
            if entry.get('type') != 'ok':
                raise RuntimeError('Error Turso: ' + str(entry.get('error', entry)))
        if len(result.get('results', [])) != len(payload['requests']):
            raise RuntimeError('Respuesta Turso incompleta')
        return result


def run():
    started = int(time.time())
    db = Turso()
    try:
        mapping = feeds(get_json(DISCOVERY))
        status = get_json(mapping['station_status'])
        information = get_json(mapping['station_information'])
        stations, rows = normalize(status, information, started)
        # Esquema idempotente. Se inicializa antes de cualquier escritura.
        db.execute([
            ('CREATE TABLE IF NOT EXISTS stations (station_id TEXT PRIMARY KEY, name TEXT NOT NULL, lat REAL, lon REAL, capacity INTEGER)', []),
            ('CREATE TABLE IF NOT EXISTS observations (station_id TEXT NOT NULL, observed_at INTEGER NOT NULL, source_reported_at INTEGER, bikes_available INTEGER NOT NULL, docks_available INTEGER, is_renting INTEGER NOT NULL, is_returning INTEGER NOT NULL, is_installed INTEGER NOT NULL, PRIMARY KEY(station_id, observed_at))', []),
            ('CREATE TABLE IF NOT EXISTS collection_runs (started_at INTEGER PRIMARY KEY, finished_at INTEGER NOT NULL, station_count INTEGER NOT NULL, outcome TEXT NOT NULL, message TEXT)', []),
            ('CREATE INDEX IF NOT EXISTS idx_observations_time ON observations(observed_at)', []),
        ])
        # Transacciones por lotes. BEGIN/COMMIT en una sola conexión de pipeline.
        for offset in range(0, len(rows), 60):
            subset = rows[offset:offset + 60]
            ids = {r[0] for r in subset}
            batch = [('BEGIN', [])]
            for s in stations:
                if s[0] in ids:
                    batch.append(('INSERT INTO stations(station_id,name,lat,lon,capacity) VALUES(?,?,?,?,?) ON CONFLICT(station_id) DO UPDATE SET name=excluded.name,lat=excluded.lat,lon=excluded.lon,capacity=excluded.capacity', s))
            for row in subset:
                batch.append(('INSERT OR IGNORE INTO observations(station_id,observed_at,source_reported_at,bikes_available,docks_available,is_renting,is_returning,is_installed) VALUES(?,?,?,?,?,?,?,?)', row))
            batch.append(('COMMIT', []))
            db.execute(batch)
        db.execute([('INSERT OR REPLACE INTO collection_runs(started_at,finished_at,station_count,outcome,message) VALUES(?,?,?,?,?)', (started, int(time.time()), len(rows), 'ok', None))])
        LOG.info('Guardadas observaciones de %s estaciones a %s', len(rows), datetime.fromtimestamp(started, timezone.utc).isoformat())
    except Exception as exc:
        LOG.exception('Fallo de recogida')
        try:
            db.execute([('INSERT OR REPLACE INTO collection_runs(started_at,finished_at,station_count,outcome,message) VALUES(?,?,?,?,?)', (started, int(time.time()), 0, 'error', str(exc)[:500]))])
        except Exception:
            LOG.exception('No se pudo registrar el error en Turso')
        raise


if __name__ == '__main__':
    logging.basicConfig(level=logging.INFO)
    run()
