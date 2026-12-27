import * as L from './vendor/leaflet/leaflet-src.esm.js';
import { drawBars, drawLine } from './charts.js';
import { analyze, averageDay, groupHistories, localSlot, slotToTime, timeToSlot, weekday } from './stats.js';

const $ = selector => document.querySelector(selector);
const MAX_STATIONS = 10;
const STORAGE_KEY = 'bicipalma';
const WEEKDAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];

let stations = [];
let selectedDay = null;
let renderId = 0;
const markers = new Map();
const cache = new Map();
const state = loadState();

// ---------- Estado: se guarda en la URL (para compartir) y en el navegador ----------

function loadState() {
  let saved = '';
  try { saved = localStorage.getItem(STORAGE_KEY) ?? ''; } catch { /* almacenamiento bloqueado */ }
  const q = new URLSearchParams(location.search.length > 1 ? location.search : saved);
  const time = (key, fallback) => /^([01]\d|2[0-3]):[0-5]\d$/.test(q.get(key) ?? '') ? q.get(key) : fallback;
  const days = [...new Set((q.get('dias') ?? '').match(/[1-7]/g) ?? [])].map(Number);
  const ids = [...new Set((q.get('e') ?? '').split(',').filter(id => /^\d{1,20}$/.test(id)))].slice(0, MAX_STATIONS);
  return {
    ids, grouping: ids.length > 1, from: time('de', '07:00'), to: time('a', '09:00'),
    weekdays: days.length ? days : [1, 2, 3, 4, 5],
    period: ['7', '30', '90', '183'].includes(q.get('p')) ? Number(q.get('p')) : 183
  };
}

function saveState() {
  const q = new URLSearchParams({ de: state.from, a: state.to, dias: state.weekdays.join(''), p: state.period });
  if (state.ids.length) q.set('e', state.ids.join(','));
  const text = q.toString().replaceAll('%2C', ',').replaceAll('%3A', ':');
  history.replaceState(null, '', `?${text}`);
  try { localStorage.setItem(STORAGE_KEY, text); } catch { /* almacenamiento bloqueado */ }
}

// ---------- Datos ----------

async function getJson(url) {
  const response = await fetch(url);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? 'No se han podido cargar los datos');
  return body;
}

function getHistory(id) {
  if (!cache.has(id)) {
    const promise = getJson(`/api/history/${id}`).then(r => r.days);
    promise.catch(() => cache.delete(id));
    cache.set(id, promise);
  }
  return cache.get(id);
}

// ---------- Mapa y lista ----------

const level = s => s.bikes === null ? 'off' : s.bikes === 0 ? 'empty' : s.bikes < 3 ? 'low' : 'ok';
const describe = s => s.bikes === null ? 'fuera de servicio' : s.bikes === 1 ? '1 bici ahora' : `${s.bikes} bicis ahora`;

const map = L.map('map', { zoomSnap: .5 }).setView([39.575, 2.65], 13);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
}).addTo(map);

function drawMarkers() {
  for (const marker of markers.values()) marker.remove();
  markers.clear();
  for (const s of stations) {
    if (s.lat === null || s.lon === null) continue;
    const marker = L.marker([s.lat, s.lon], {
      title: `${s.name}: ${describe(s)}`, alt: `${s.name}: ${describe(s)}`,
      icon: L.divIcon({ className: `badge ${level(s)}`, html: String(s.bikes ?? '–'), iconSize: [28, 28] })
    }).addTo(map).on('click', () => toggle(s.id));
    markers.set(s.id, marker);
  }
}

const plain = text => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

function drawList() {
  const query = plain($('#search').value.trim());
  const found = stations.filter(s => plain(s.name).includes(query));
  const items = found.map(s => {
    const li = document.createElement('li'), button = document.createElement('button');
    const badge = document.createElement('span');
    badge.className = `badge ${level(s)}`;
    badge.textContent = s.bikes ?? '–';
    badge.setAttribute('aria-hidden', 'true');
    button.type = 'button';
    button.dataset.id = s.id;
    button.setAttribute('aria-label', `${s.name}, ${describe(s)}`);
    button.append(badge, s.name);
    button.addEventListener('click', () => toggle(s.id));
    li.append(button);
    return li;
  });
  if (!items.length) {
    const li = document.createElement('li');
    li.className = 'none';
    li.textContent = stations.length ? 'Ninguna estación coincide.' : 'Todavía no hay estaciones.';
    items.push(li);
  }
  $('#list').replaceChildren(...items);
  markSelection();
}

function markSelection() {
  for (const button of $('#list').querySelectorAll('button')) {
    button.setAttribute('aria-pressed', state.ids.includes(button.dataset.id));
  }
  for (const [id, marker] of markers) {
    marker.getElement()?.classList.toggle('selected', state.ids.includes(id));
    marker.setZIndexOffset(state.ids.includes(id) ? 1000 : 0);
  }
}

function toggle(id) {
  if (!state.grouping) state.ids = [id];
  else if (state.ids.includes(id)) state.ids = state.ids.filter(x => x !== id);
  else if (state.ids.length < MAX_STATIONS) state.ids.push(id);
  else return void ($('#message').textContent = `Puedes agrupar hasta ${MAX_STATIONS} estaciones.`);
  selectedDay = null;
  update();
}

// ---------- Histórico ----------

const nameOf = id => stations.find(s => s.id === id)?.name ?? `Estación ${id}`;
const formatDay = (day, short) => new Date(`${day}T12:00:00Z`).toLocaleDateString('es-ES',
  { timeZone: 'UTC', ...(short ? { day: 'numeric', month: 'short' } : { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) });
const number = (n, digits = 0) => n.toLocaleString('es-ES', { maximumFractionDigits: digits });
const percent = n => n === null ? '–' : `${number(n)} %`;

function drawChips() {
  $('#chips').replaceChildren(...(state.ids.length < 2 ? [] : state.ids).map(id => {
    const li = document.createElement('li'), button = document.createElement('button');
    button.type = 'button';
    button.textContent = `${nameOf(id)} ×`;
    button.setAttribute('aria-label', `Quitar ${nameOf(id)}`);
    button.addEventListener('click', () => toggle(id));
    li.append(button);
    return li;
  }));
}

async function update() {
  const id = ++renderId;
  saveState();
  markSelection();
  $('#hint').hidden = state.ids.length > 0;
  $('#history').hidden = state.ids.length === 0;
  if (!state.ids.length) return;
  $('#title').textContent = state.ids.length === 1 ? nameOf(state.ids[0]) : `Grupo de ${state.ids.length} estaciones`;
  drawChips();

  const from = timeToSlot(state.from), to = timeToSlot(state.to);
  const problem = to <= from ? 'La hora final debe ser posterior a la inicial.'
    : !state.weekdays.length ? 'Elige al menos un día de la semana.' : '';
  $('#message').textContent = problem;
  $('#results').hidden = Boolean(problem);
  if (problem) return;

  let days;
  try {
    days = groupHistories(await Promise.all(state.ids.map(getHistory)));
  } catch (error) {
    if (id !== renderId) return;
    $('#message').textContent = error.message;
    $('#results').hidden = true;
    return;
  }
  if (id !== renderId) return; // ha llegado una selección más reciente
  drawResults(days, from, to);
}

function drawResults(days, from, to) {
  const now = localSlot(new Date());
  const result = analyze(days, { ...state, from, to, today: now.day, nowSlot: now.slot });
  const group = state.ids.length > 1;
  const range = `de ${state.from} a ${state.to}`;

  $('#hero').textContent = percent(result.emptyDaysPct);
  $('#hero-text').textContent = result.validDays
    ? `de los días ${group ? 'no hubo bicis en ninguna de estas estaciones' : 'no hubo bicis'} durante al menos 15 minutos, ${range}: ${result.emptyDays} de ${result.validDays} días.`
    : `Aún no hay ningún día con datos suficientes ${range}. Vuelve a mirarlo cuando pase el próximo día completo.`;
  $('#empty-time').textContent = percent(result.emptyTimePct);
  $('#average').textContent = result.average === null ? '–' : number(result.average, 1);
  $('#coverage').textContent = percent(result.coveragePct);

  $('#bars-sub').textContent = `${range[0].toUpperCase()}${range.slice(1)}. Pulsa un día para verlo entero. En gris, días sin datos suficientes.`;
  drawBars($('#bars'), result.rows, (to - from) * 5, {
    formatDay, onSelect: day => { selectedDay = day; drawResults(days, from, to); }
  });

  $('#back').hidden = !selectedDay;
  $('#back').onclick = () => { selectedDay = null; drawResults(days, from, to); };
  $('#line-title').textContent = selectedDay ? `Bicis el ${formatDay(selectedDay)}` : 'Bicis de media a lo largo del día';
  $('#line-sub').textContent = `${group ? 'Suma de todas las estaciones del grupo. ' : ''}Sombreadas, tus horas críticas.`;
  // La media incluye el día de hoy: aquí cada tramo se promedia por separado.
  const first = result.rows[0]?.day ?? now.day;
  const list = selectedDay ? [selectedDay]
    : [...days.keys()].filter(d => d >= first && d <= now.day && state.weekdays.includes(weekday(d)));
  drawLine($('#line'), averageDay(days, list), {
    from, to, decimals: selectedDay ? 0 : 1, label: `${$('#line-title').textContent}, por horas`
  });

  $('#rows').replaceChildren(...result.rows.toReversed().map(row => {
    const tr = document.createElement('tr');
    const cells = [formatDay(row.day), row.valid ? row.emptyMinutes : 'Datos insuficientes',
      row.average === null ? '–' : number(row.average, 1), percent(100 * row.coverage)];
    for (const text of cells) tr.insertCell().textContent = text;
    return tr;
  }));
}

// ---------- Controles ----------

$('#weekdays').append(...WEEKDAYS.map((name, i) => {
  const label = document.createElement('label'), input = document.createElement('input');
  input.type = 'checkbox';
  input.value = i + 1;
  input.checked = state.weekdays.includes(i + 1);
  input.setAttribute('aria-label', name);
  label.title = name;
  label.append(input, 'LMXJVSD'[i]);
  return label;
}));
$('#from').value = state.from;
$('#to').value = state.to;
$('#period').value = state.period;
$('#group').checked = state.grouping;

$('#filters').addEventListener('submit', event => event.preventDefault());
$('#filters').addEventListener('change', () => {
  if (!$('#from').value || !$('#to').value) return;
  // Los datos van de 5 en 5 minutos; algunos navegadores dejan escribir cualquier minuto.
  state.from = $('#from').value = slotToTime(timeToSlot($('#from').value));
  state.to = $('#to').value = slotToTime(timeToSlot($('#to').value));
  state.weekdays = [...$('#weekdays').querySelectorAll(':checked')].map(i => Number(i.value));
  state.period = Number($('#period').value);
  selectedDay = null;
  update();
});
$('#group').addEventListener('change', event => {
  state.grouping = event.target.checked;
  if (!state.grouping && state.ids.length > 1) {
    state.ids = state.ids.slice(-1);
    update();
  }
});
$('#search').addEventListener('input', drawList);
let resizeTimer;
addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(update, 150); });

try {
  const data = await getJson('/api/stations');
  stations = data.stations.sort((a, b) => a.name.localeCompare(b.name, 'es', { numeric: true }));
  const minutes = data.observedAt === null ? null : Math.max(0, Math.round((Date.now() / 1000 - data.observedAt) / 60));
  $('#freshness').textContent = minutes === null ? 'La recogida de datos aún no ha empezado.'
    : minutes <= 20 ? `Actualizado hace ${minutes} min`
    : `Atención: la recogida está parada desde ${new Date(data.observedAt * 1000).toLocaleString('es-ES', { timeZone: 'Europe/Madrid', dateStyle: 'short', timeStyle: 'short' })}`;
  drawMarkers();
  drawList();
  const chosen = stations.filter(s => state.ids.includes(s.id) && s.lat !== null);
  if (chosen.length) map.fitBounds(chosen.map(s => [s.lat, s.lon]), { maxZoom: 16, padding: [40, 40] });
} catch (error) {
  $('#freshness').textContent = error.message;
}
update();
