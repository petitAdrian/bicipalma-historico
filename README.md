# BiciPalma histórico

Web ciudadana para ver cuántas bicis ha habido en cada estación de BiciPalma durante los últimos 6 meses. Permite agrupar las estaciones cercanas a casa y elegir las horas críticas de cada uno.

Todo es un único proyecto en el plan gratuito de Cloudflare:

- **Recogida** (`src/collector.js`): cada 5 minutos lee la [fuente pública GBFS](https://gbfs.nextbike.net/maps/gbfs/v2/nextbike_ea/gbfs.json) (licencia CC0) y guarda todas las estaciones.
- **Base de datos** (`src/schema.js`): Cloudflare D1.
- **API de solo lectura** (`src/index.js`): `/api/stations` y `/api/history/:id`.
- **Web** (`public/`): sin cuentas, cookies ni datos personales. La selección se guarda en la dirección y en el navegador.

## Desplegar

1. Entra en [dash.cloudflare.com](https://dash.cloudflare.com) → **Workers & Pages** → **Create** → importar un repositorio de GitHub.
2. Elige `bicipalma-historico`, con el nombre de proyecto `bicipalma-historico` y la rama `main`. Comando de despliegue: `npx wrangler deploy`.
3. Despliega. La base de datos y la programación se crean solas; no hay que configurar claves.
4. En unos 5 a 10 minutos la web debe decir «Actualizado hace X min».

Cada cambio en `main` se despliega automáticamente. Si la recogida se para más de 20 minutos, la web lo avisa; el motivo aparece en los registros (*Logs*) del Worker.

## Cómo se calculan las cifras

- Todo va en hora de Palma, en tramos de 5 minutos.
- **Día sin bicis:** al menos 15 minutos a cero, en total, dentro de las horas críticas.
- **Grupo:** se suman las bicis de sus estaciones; está vacío cuando lo están todas a la vez.
- **Sin dato no es cero.** Si la recogida falla, o la fuente lleva más de 15 minutos sin actualizarse, queda un hueco. Los días con menos del 80 % de los datos en las horas críticas no se evalúan.
- Una estación fuera de servicio no cuenta como vacía. En un grupo, simplemente no aporta bicis.

Limitaciones: la fuente puede contar como disponible una bici averiada; no se distinguen los festivos; y en el cambio de hora de octubre, la hora repetida (de 2 a 3 h) conserva solo la segunda lectura.

La web muestra 6 meses, pero no se borra nada: el histórico completo ocupa unos 65 MB al año y el límite gratuito es de 500 MB.

## Desarrollo

```bash
npm install
npm test
npm run dev
```

En local, `curl "http://localhost:8787/__scheduled"` lanza una recogida.
