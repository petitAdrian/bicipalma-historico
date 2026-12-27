import { EMPTY_DAY_MINUTES, slotToTime, SLOTS_PER_DAY } from './stats.js';

const M = { left: 34, right: 8, top: 10, bottom: 24 };
const HEIGHT = 220;
const tooltip = document.querySelector('#tooltip');

function el(name, attributes = {}, text) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [k, v] of Object.entries(attributes)) node.setAttribute(k, v);
  if (text !== undefined) node.textContent = text;
  return node;
}

function showTooltip(event, text) {
  tooltip.textContent = text;
  tooltip.hidden = false;
  const { width, height } = tooltip.getBoundingClientRect();
  tooltip.style.left = `${Math.max(8, Math.min(event.clientX + 14, innerWidth - width - 8))}px`;
  tooltip.style.top = `${Math.max(8, event.clientY - height - 12)}px`;
}
const hideTooltip = () => { tooltip.hidden = true; };

function frame(host, label, max, ticks) {
  const width = Math.max(host.clientWidth, 280);
  const svg = el('svg', { viewBox: `0 0 ${width} ${HEIGHT}`, height: HEIGHT, role: 'img', 'aria-label': label });
  const bottom = HEIGHT - M.bottom;
  const y = v => bottom - (v / max) * (bottom - M.top);
  for (const t of ticks) {
    svg.append(el('line', { class: t ? 'grid' : 'axis', x1: M.left, x2: width - M.right, y1: y(t), y2: y(t) }));
    svg.append(el('text', { x: M.left - 6, y: y(t) + 4, 'text-anchor': 'end' }, t));
  }
  host.replaceChildren(svg);
  return { svg, y, bottom, plot: width - M.left - M.right };
}

function niceTicks(max, steps) {
  const step = steps.find(s => max / s <= 4) ?? Math.ceil(max / 4);
  const top = Math.max(step, Math.ceil(max / step) * step);
  return Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
}

export function drawBars(host, rows, windowMinutes, { formatDay, onSelect }) {
  const ticks = niceTicks(windowMinutes, [5, 15, 30, 60, 120, 240, 360]);
  const { svg, y, bottom, plot } = frame(host,
    `Minutos sin bicis en cada uno de los ${rows.length} días. Los valores están en la tabla.`, ticks.at(-1), ticks);
  if (!rows.length) return;
  const band = plot / rows.length;
  const bar = Math.min(24, Math.max(1, band - (band > 5 ? 2 : 0.75)));
  const hover = el('rect', { class: 'hover', y: M.top, height: bottom - M.top, width: Math.max(band, 3), visibility: 'hidden' });
  svg.append(hover);

  rows.forEach((row, i) => {
    const x = M.left + band * i + (band - bar) / 2;
    if (!row.valid) {
      svg.append(el('rect', { class: 'missing', x, y: bottom - 3, width: bar, height: 3 }));
    } else if (row.emptyMinutes) {
      const top = y(row.emptyMinutes), r = Math.min(4, bar / 2, bottom - top);
      svg.append(el('path', { class: 'bar', d: `M${x} ${bottom}V${top + r}q0 ${-r} ${r} ${-r}H${x + bar - r}q${r} 0 ${r} ${r}V${bottom}Z` }));
    }
  });

  const labels = Math.min(rows.length, Math.max(2, Math.floor(plot / 90)));
  for (let k = 0; k < labels; k++) {
    const i = labels === 1 ? 0 : Math.round(k * (rows.length - 1) / (labels - 1));
    const anchor = rows.length < 8 ? 'middle' : k === 0 ? 'start' : k === labels - 1 ? 'end' : 'middle';
    svg.append(el('text', { x: M.left + band * (i + .5), y: HEIGHT - 6, 'text-anchor': anchor }, formatDay(rows[i].day, true)));
  }

  const indexAt = event => {
    const x = event.clientX - svg.getBoundingClientRect().left - M.left;
    return Math.max(0, Math.min(rows.length - 1, Math.floor(x / band)));
  };
  svg.addEventListener('pointermove', event => {
    const i = indexAt(event), row = rows[i];
    hover.setAttribute('x', M.left + band * i);
    hover.setAttribute('visibility', 'visible');
    showTooltip(event, `${formatDay(row.day)}\n${row.valid
      ? `${row.emptyMinutes} min sin bicis${row.emptyMinutes >= EMPTY_DAY_MINUTES ? ' (día sin bicis)' : ''}`
      : 'Datos insuficientes'}`);
  });
  svg.addEventListener('pointerleave', () => { hover.setAttribute('visibility', 'hidden'); hideTooltip(); });
  svg.addEventListener('click', event => { hideTooltip(); onSelect(rows[indexAt(event)].day); });
}

export function drawLine(host, values, { from, to, label, decimals }) {
  const ticks = niceTicks(Math.max(1, ...values.filter(v => v !== null)), [1, 2, 5, 10, 20, 50]);
  const { svg, y, bottom, plot } = frame(host, label, ticks.at(-1), ticks);
  const x = slot => M.left + plot * slot / SLOTS_PER_DAY;
  svg.append(el('rect', { class: 'band', x: x(from), y: M.top, width: x(to) - x(from), height: bottom - M.top }));
  const everyHours = plot < 480 ? 6 : 3;
  for (let h = 0; h <= 24; h += everyHours) {
    svg.append(el('text', { x: x(h * 12), y: HEIGHT - 6, 'text-anchor': h === 24 ? 'end' : h ? 'middle' : 'start' }, `${h} h`));
  }
  let path = '', open = false;
  values.forEach((v, i) => {
    if (v === null) { open = false; return; } // los huecos se ven como huecos
    path += `${open ? 'L' : 'M'}${x(i + .5).toFixed(1)} ${y(v).toFixed(1)}`;
    if (!open && (values[i + 1] ?? null) === null) path += 'h0.1';
    open = true;
  });
  svg.append(el('path', { class: 'curve', d: path }));
  const cross = el('line', { class: 'cross', y1: M.top, y2: bottom, visibility: 'hidden' });
  const point = el('circle', { class: 'point', r: 5, visibility: 'hidden' });
  svg.append(cross, point);
  svg.addEventListener('pointermove', event => {
    const px = event.clientX - svg.getBoundingClientRect().left - M.left;
    const i = Math.max(0, Math.min(SLOTS_PER_DAY - 1, Math.floor(px / plot * SLOTS_PER_DAY)));
    const v = values[i];
    cross.setAttribute('x1', x(i + .5)); cross.setAttribute('x2', x(i + .5));
    cross.setAttribute('visibility', 'visible');
    point.setAttribute('visibility', v === null ? 'hidden' : 'visible');
    if (v !== null) { point.setAttribute('cx', x(i + .5)); point.setAttribute('cy', y(v)); }
    showTooltip(event, `${slotToTime(i)}\n${v === null ? 'Sin datos' : `${v.toLocaleString('es-ES', { maximumFractionDigits: decimals })} bicis`}`);
  });
  svg.addEventListener('pointerleave', () => {
    cross.setAttribute('visibility', 'hidden'); point.setAttribute('visibility', 'hidden'); hideTooltip();
  });
}
