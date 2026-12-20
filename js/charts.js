// charts.js: flat drawings made of plain SVG shapes. No library, no gradients, no 3D.

const NS = 'http://www.w3.org/2000/svg';

export function svgEl(tag, attrs = {}, text) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e;
}

// A ring split by share. parts: [{ value, color }]. It starts at the top and runs clockwise.
export function donut(parts, { size = 176, thick = 22, value = '', label = '' } = {}) {
  const r = (size - thick) / 2, c = 2 * Math.PI * r, mid = size / 2;
  const svg = svgEl('svg', { viewBox: `0 0 ${size} ${size}`, width: size, height: size, class: 'donut', role: 'img', 'aria-label': `${value} ${label}`.trim() });
  svg.append(svgEl('circle', { cx: mid, cy: mid, r, fill: 'none', stroke: '#ECEFF0', 'stroke-width': thick }));
  const live = parts.filter((p) => p.value > 0);
  const total = live.reduce((n, p) => n + p.value, 0);
  const gap = live.length > 1 ? 2 : 0;
  let start = 0;
  for (const p of live) {
    const len = (p.value / total) * c;
    const dash = Math.max(0.5, len - gap);
    svg.append(svgEl('circle', { cx: mid, cy: mid, r, fill: 'none', stroke: p.color, 'stroke-width': thick, 'stroke-dasharray': `${dash} ${c - dash}`, 'stroke-dashoffset': -start, transform: `rotate(-90 ${mid} ${mid})` }));
    start += len;
  }
  svg.append(svgEl('text', { x: mid, y: mid + 4, 'text-anchor': 'middle', class: 'donut-n' }, String(value)));
  svg.append(svgEl('text', { x: mid, y: mid + 26, 'text-anchor': 'middle', class: 'donut-l' }, label));
  return svg;
}

// The picture on the empty dashboard: a clipboard with three lines, the first one ticked.
export function clipboardArt() {
  const svg = svgEl('svg', { viewBox: '0 0 200 150', width: 200, height: 150, class: 'art', 'aria-hidden': 'true' });
  svg.append(svgEl('rect', { x: 0, y: 132, width: 200, height: 6, fill: '#ECEFF0' }));
  svg.append(svgEl('rect', { x: 46, y: 16, width: 108, height: 122, fill: '#FFFFFF', stroke: '#43494E', 'stroke-width': 3 }));
  svg.append(svgEl('rect', { x: 78, y: 6, width: 44, height: 20, fill: '#43494E' }));
  const rows = [48, 78, 108];
  rows.forEach((y, i) => {
    svg.append(svgEl('rect', { x: 60, y, width: 18, height: 18, fill: i === 0 ? '#CC0000' : '#FFFFFF', stroke: i === 0 ? '#CC0000' : '#A8AFB5', 'stroke-width': 2.5 }));
    svg.append(svgEl('rect', { x: 88, y: y + 5, width: i === 1 ? 40 : 52, height: 8, fill: i === 0 ? '#43494E' : '#D4DADD' }));
  });
  svg.append(svgEl('path', { d: 'M64 57l4 4 7-8', fill: 'none', stroke: '#FFFFFF', 'stroke-width': 2.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
  return svg;
}
