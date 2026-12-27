// Cálculos puros, sin DOM: los usan la web, el recolector y las pruebas.
export const SLOT_MINUTES = 5;
export const SLOTS_PER_DAY = 288;
/** Un día cuenta como «sin bicis» a partir de estos minutos dentro de las horas críticas. */
export const EMPTY_DAY_MINUTES = 15;
/** Con menos datos que esto en las horas críticas, el día no se evalúa. */
export const MIN_COVERAGE = 0.8;

const localFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Madrid', hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
});

/** Día y tramo de 5 minutos en hora local de Palma. */
export function localSlot(date) {
  const p = Object.fromEntries(localFormat.formatToParts(date).map(x => [x.type, x.value]));
  return {
    day: `${p.year}-${p.month}-${p.day}`,
    slot: Math.floor((Number(p.hour) * 60 + Number(p.minute)) / SLOT_MINUTES)
  };
}

/** Cadena de un día → 288 valores; null = sin dato o estación fuera de servicio. */
export function decodeDay(text) {
  return Array.from({ length: SLOTS_PER_DAY }, (_, i) => {
    const code = text.slice(i * 2, i * 2 + 2);
    return /^\d\d$/.test(code) ? Number(code) : null;
  });
}

/**
 * Suma las bicis de varias estaciones como si fueran una sola. Una estación fuera de
 * servicio no aporta bicis; el tramo solo es desconocido si no hay dato de ninguna.
 */
export function groupHistories(histories) {
  const days = new Map();
  for (const history of histories) {
    for (const [day, text] of Object.entries(history)) {
      const values = decodeDay(text);
      const total = days.get(day);
      if (!total) days.set(day, values);
      else values.forEach((v, i) => { if (v !== null) total[i] = (total[i] ?? 0) + v; });
    }
  }
  return days;
}

const toDate = day => new Date(`${day}T12:00:00Z`);
/** 1 = lunes … 7 = domingo */
export const weekday = day => toDate(day).getUTCDay() || 7;
export function addDays(day, n) {
  const date = toDate(day);
  date.setUTCDate(date.getUTCDate() + n);
  return date.toISOString().slice(0, 10);
}
export const timeToSlot = time => {
  const [h, m] = time.split(':').map(Number);
  return Math.floor((h * 60 + m) / SLOT_MINUTES);
};
export const slotToTime = slot => {
  const minutes = slot * SLOT_MINUTES;
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
};

/**
 * @param days Map día → 288 valores
 * @param options from/to: tramos [from, to); weekdays: lista 1-7; period: días; today; nowSlot
 */
export function analyze(days, { from, to, weekdays, period, today, nowSlot }) {
  const firstData = [...days.keys()].sort()[0];
  const rows = [];
  if (firstData) {
    let day = addDays(today, 1 - period);
    if (day < firstData) day = firstData;
    for (; day <= today; day = addDays(day, 1)) {
      if (!weekdays.includes(weekday(day))) continue;
      if (day === today && nowSlot < to) continue; // las horas críticas de hoy no han acabado
      const window = (days.get(day) ?? []).slice(from, to);
      const known = window.filter(v => v !== null && v !== undefined);
      const coverage = known.length / (to - from);
      rows.push({
        day, coverage, valid: coverage >= MIN_COVERAGE,
        emptyMinutes: known.filter(v => v === 0).length * SLOT_MINUTES,
        average: known.length ? known.reduce((a, b) => a + b, 0) / known.length : null,
        known: known.length
      });
    }
  }
  const valid = rows.filter(r => r.valid);
  const known = valid.reduce((n, r) => n + r.known, 0);
  const emptyDays = valid.filter(r => r.emptyMinutes >= EMPTY_DAY_MINUTES).length;
  return {
    rows,
    validDays: valid.length,
    emptyDays,
    emptyDaysPct: valid.length ? 100 * emptyDays / valid.length : null,
    emptyTimePct: known ? 100 * valid.reduce((n, r) => n + r.emptyMinutes / SLOT_MINUTES, 0) / known : null,
    average: known ? valid.reduce((n, r) => n + r.average * r.known, 0) / known : null,
    coveragePct: rows.length ? 100 * rows.reduce((n, r) => n + r.coverage, 0) / rows.length : null
  };
}

/** Media de bicis en cada tramo del día, para los días indicados. */
export function averageDay(days, dayList) {
  return Array.from({ length: SLOTS_PER_DAY }, (_, i) => {
    let sum = 0, n = 0;
    for (const day of dayList) {
      const v = days.get(day)?.[i];
      if (v !== null && v !== undefined) { sum += v; n++; }
    }
    return n ? sum / n : null;
  });
}
