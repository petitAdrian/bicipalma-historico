const GBFS_URL =
  "https://gbfs.nextbike.net/maps/gbfs/v2/nextbike_ea/gbfs.json";

export default {
  // La URL publica no permite ejecutar recopilaciones
  async fetch(request, env) {
    return new Response(
      JSON.stringify({
        service: "BiciPalma Collector",
        status: "running"
      }),
      {
        headers: {
          "Content-Type": "application/json"
        }
      }
    );
  },

  // Ejecucion automatica o prueba desde Cloudflare
  async scheduled(event, env, ctx) {
    ctx.waitUntil(collectData(env));
  }
};

async function getJSON(url) {
  const response = await fetch(url, {
    headers: {
      "Accept": "application/json"
    },
    signal: AbortSignal.timeout(15000)
  });

  if (!response.ok) {
    throw new Error(
      `HTTP ${response.status}: ${url}`
    );
  }

  return response.json();
}

async function collectData(env) {
  const startedAt = new Date().toISOString();

  let logId = null;
  let processed = 0;

  try {
    // Registrar inicio
    const log = await env.DB.prepare(`
      INSERT INTO collection_logs
      (started_at, status)
      VALUES (?, 'running')
    `)
      .bind(startedAt)
      .run();

    logId = log.meta.last_row_id;

    // Descubrir endpoints
    const gbfs = await getJSON(GBFS_URL);

    const feeds =
      gbfs.data?.es?.feeds ||
      gbfs.data?.en?.feeds ||
      gbfs.data?.ca?.feeds;

    if (!feeds) {
      throw new Error("No se encontraron feeds GBFS");
    }

    const infoURL = feeds.find(
      f => f.name === "station_information"
    )?.url;

    const statusURL = feeds.find(
      f => f.name === "station_status"
    )?.url;

    if (!infoURL || !statusURL) {
      throw new Error("Faltan endpoints de estaciones");
    }

    // Consultar API
    const [info, status] = await Promise.all([
      getJSON(infoURL),
      getJSON(statusURL)
    ]);

    const stations = info.data?.stations || [];
    const measurements = status.data?.stations || [];

    if (!stations.length || !measurements.length) {
      throw new Error("La API devolvio datos vacios");
    }

    // Identificadores prioritarios
    const priorityIds = new Set([
      "630274214", // Estacion 87
      "160367131"  // Estacion 83
    ]);

    // Actualizar catalogo de estaciones
    for (const station of stations) {
      const id = String(station.station_id);

      await env.DB.prepare(`
        INSERT INTO stations (
          station_id,
          name,
          short_name,
          latitude,
          longitude,
          capacity,
          is_priority,
          updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)

        ON CONFLICT(station_id)
        DO UPDATE SET
          name = excluded.name,
          short_name = excluded.short_name,
          latitude = excluded.latitude,
          longitude = excluded.longitude,
          capacity = excluded.capacity,
          is_priority = excluded.is_priority,
          updated_at = excluded.updated_at
      `)
        .bind(
          id,
          station.name || id,
          station.short_name || null,
          station.lat ?? null,
          station.lon ?? null,
          station.capacity ?? null,
          priorityIds.has(id) ? 1 : 0,
          startedAt
        )
        .run();
    }

    // Normalizar el momento de recopilacion
    // a intervalos UTC de 5 minutos
    const intervalMs = 5 * 60 * 1000;

    const timestamp = new Date(
      Math.floor(Date.now() / intervalMs) * intervalMs
    ).toISOString();

    // Guardar mediciones
    for (const station of measurements) {
      const id = String(station.station_id);

      const result = await env.DB.prepare(`
        INSERT INTO station_measurements (
          station_id,
          collected_at,
          last_reported,
          bikes_available,
          docks_available,
          is_installed,
          is_renting,
          is_returning,
          vehicle_types_json
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)

        ON CONFLICT(station_id, collected_at)
        DO NOTHING
      `)
        .bind(
          id,
          timestamp,
          station.last_reported ?? null,
          station.num_bikes_available ?? null,
          station.num_docks_available ?? null,
          station.is_installed == null
            ? null : Number(station.is_installed),
          station.is_renting == null
            ? null : Number(station.is_renting),
          station.is_returning == null
            ? null : Number(station.is_returning),
          JSON.stringify(
            station.vehicle_types_available || []
          )
        )
        .run();

      processed += result.meta.changes || 0;
    }

    // Registrar finalizacion correcta
    await env.DB.prepare(`
      UPDATE collection_logs
      SET
        finished_at = ?,
        status = 'success',
        stations_processed = ?
      WHERE id = ?
    `)
      .bind(
        new Date().toISOString(),
        processed,
        logId
      )
      .run();

    console.log(
      `BiciPalma: ${processed} mediciones guardadas`
    );

  } catch (error) {
    console.error("Error recopilando BiciPalma:", error);

    if (logId !== null) {
      await env.DB.prepare(`
        UPDATE collection_logs
        SET
          finished_at = ?,
          status = 'error',
          stations_processed = ?,
          error_message = ?
        WHERE id = ?
      `)
        .bind(
          new Date().toISOString(),
          processed,
          String(error.message),
          logId
        )
        .run();
    }

    throw error;
  }
}
