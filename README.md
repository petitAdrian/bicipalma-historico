# BiciPalma Histórico · v0.1

Recolector de disponibilidad de **todas** las estaciones de BiciPalma cada 15 minutos (programación aproximada). No incluye aún la interfaz web pública.

## Puesta en marcha

1. Crea un repositorio **público** en GitHub llamado `bicipalma-historico` y sube el contenido de esta carpeta, incluida `.github/workflows/collect.yml`, a la rama principal. Comprueba que GitHub Actions esté habilitado.
2. Crea una base de datos en [Turso](https://turso.tech/) (puedes llamarla `bicipalma`). Obtén su URL y genera un **token de base de datos**, no un token de administración de la plataforma. La documentación de Turso muestra los comandos `turso db show bicipalma --url` y `turso db tokens create bicipalma`.
3. En GitHub: **Settings → Secrets and variables → Actions → New repository secret**. Añade `TURSO_DATABASE_URL` (por ejemplo, `libsql://...turso.io`) y `TURSO_AUTH_TOKEN` (token de base de datos). Nunca los incluyas en archivos del repositorio.
4. Abre **Actions → Recoger BiciPalma → Run workflow** para la primera ejecución manual. Si termina correctamente, se crean las tablas automáticamente.
5. Comprueba las ejecuciones periódicas en **Actions**. Los horarios UTC previstos son los minutos 07, 22, 37 y 52 de cada hora; GitHub puede retrasarlos u omitirlos.

## Pruebas locales

`python -m unittest discover -s tests -v`

Para ejecutar una recogida local, configura `TURSO_DATABASE_URL` y `TURSO_AUTH_TOKEN` como variables de entorno y ejecuta `python collector.py`.

## Tablas

- `stations`: identificador, nombre, coordenadas y capacidad.
- `observations`: estación, instante de consulta UTC, último reporte de la fuente, bicicletas, anclajes y estados operativos.
- `collection_runs`: ejecuciones satisfactorias o fallidas y número de estaciones recogidas.

Consultas de verificación en el panel SQL de Turso:

```sql
SELECT COUNT(*) AS observaciones, COUNT(DISTINCT station_id) AS estaciones FROM observations;
SELECT datetime(MAX(observed_at),'unixepoch') AS ultima_consulta_utc FROM observations;
SELECT datetime(started_at,'unixepoch') AS inicio_utc, outcome, station_count, message FROM collection_runs ORDER BY started_at DESC LIMIT 10;
```

## Calidad y limitaciones

- Las observaciones reflejan el estado **en el instante consultado**, no viajes realizados ni tiempo exacto sin bicicletas.
- No se inventan valores: anclajes desconocidos se guardan como NULL. Una estación ausente en el feed no se registra como vacía.
- Se guardan las horas UTC como segundos Unix; la futura web mostrará Europe/Madrid.
- Una ejecución fallida se registra en `collection_runs` si la base de datos responde, y hace fallar el workflow para que aparezca en GitHub Actions.
- `INSERT OR IGNORE` impide duplicar una observación con la misma estación y segundo de consulta. Las ejecuciones solapadas se serializan con `concurrency`.
- La recolección no es un archivo íntegro de los JSON de origen: en una fase posterior se añadirá exportación/backup independiente para auditoría.
- Los cron de repositorios públicos pueden deshabilitarse tras 60 días de inactividad; hay que vigilar las ejecuciones.
- El servicio GBFS puede cambiar de URL, campos o condiciones. Validar el feed en la primera ejecución real.
- El nombre de estación se actualiza con el último dato; si se necesita histórico de cambios de nombre/capacidad habrá que versionarlo.

## Próximos hitos

v0.2: exportaciones públicas JSON/CSV sin secretos, página de gráficos y cobertura de datos. v0.3: mapas de calor y comparativas. v1.0: informes PDF con metodología.
