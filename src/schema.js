// daily.bikes y daily.docks guardan un día completo en 576 caracteres: 2 por cada
// tramo de 5 minutos, en hora local de Palma. Así, 6 meses de una estación son
// ~183 filas leídas en lugar de ~52.000, y todo cabe en el plan gratuito de D1.
//   "07" = 7 bicis · "--" = estación fuera de servicio · ".." = sin dato
// daily no usa WITHOUT ROWID: con filas de ~1,2 KB ocuparía el triple.
export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS stations (
    station_id TEXT PRIMARY KEY, name TEXT NOT NULL, lat REAL, lon REAL,
    capacity INTEGER, bikes INTEGER, docks INTEGER, active INTEGER NOT NULL
  ) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS daily (
    station_id TEXT NOT NULL, day TEXT NOT NULL, bikes TEXT NOT NULL, docks TEXT NOT NULL,
    PRIMARY KEY (station_id, day)
  )`,
  `CREATE TABLE IF NOT EXISTS state (id INTEGER PRIMARY KEY, observed_at INTEGER NOT NULL)`
];
