// Small SVG line chart: one x axis (frame index), shared cursor, hover tooltip, click/drag to seek.
// set({series:[{key,label,color,values,dash}], bands:[{x0,x1}], markers:[{x,label,color}], ref, unit, yMax})
import { fmt, quantile } from '../core/util.js';
const NS = 'http://www.w3.org/2000/svg';
const el = (n, a = {}, p) => { const e = document.createElementNS(NS, n); for (const k in a) e.setAttribute(k, a[k]); p?.append(e); return e; };
const niceStep = (r) => { const p = 10 ** Math.floor(Math.log10(r)); const m = r / p; return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p; };

export class LineChart {
  constructor(host, { height = 240, onSeek } = {}) {
    this.host = host; this.H = height; this.onSeek = onSeek; this.m = { l: 44, r: 12, t: 8, b: 22 };
    host.classList.add('chart');
    this.svg = el('svg', { height }); host.append(this.svg);
    this.tip = document.createElement('div'); this.tip.className = 'tip'; this.tip.hidden = true; host.append(this.tip);
    this.data = null; this.cursor = null; this.drag = false;
    new ResizeObserver(() => this.draw()).observe(host);
    const pos = (e) => { const r = this.svg.getBoundingClientRect(); return this.xinv(e.clientX - r.left); };
    this.svg.addEventListener('pointermove', (e) => { const i = Math.round(pos(e)); this.hover(i, e); if (this.drag) this.onSeek?.(i); });
    this.svg.addEventListener('pointerdown', (e) => { this.drag = true; this.svg.setPointerCapture(e.pointerId); this.onSeek?.(Math.round(pos(e))); });
    this.svg.addEventListener('pointerup', () => (this.drag = false));
    this.svg.addEventListener('pointerleave', () => { this.tip.hidden = true; this.hoverLine?.setAttribute('visibility', 'hidden'); });
  }
  set(data) { this.data = data; this.draw(); }
  setCursor(t) { this.cursor = t; if (this.cur && this.W) { const x = this.x(t); this.cur.setAttribute('x1', x); this.cur.setAttribute('x2', x); } }
  x(i) { return this.m.l + (i / (this.n - 1)) * (this.W - this.m.l - this.m.r); }
  xinv(px) { return ((px - this.m.l) / (this.W - this.m.l - this.m.r)) * (this.n - 1); }
  y(v) { return this.m.t + (1 - (v - this.y0) / (this.y1 - this.y0)) * (this.H - this.m.t - this.m.b); }

  draw() {
    const d = this.data; if (!d) return;
    this.W = this.host.clientWidth; if (!this.W) return;
    const svg = this.svg; svg.replaceChildren(); svg.setAttribute('viewBox', `0 0 ${this.W} ${this.H}`);
    this.n = Math.max(...d.series.map(s => s.values.length), 2);
    const all = d.series.flatMap(s => s.values).filter(Number.isFinite);
    const lo = d.yMin ?? Math.min(0, ...all, d.ref ?? 0);
    let hi = d.yMax ?? Math.max(quantile(all, 0.995) * 1.1, d.ref != null ? d.ref * 1.5 : 0, 1e-6);
    const step = niceStep((hi - lo) / 4); this.y0 = lo; this.y1 = Math.ceil(hi / step) * step;
    const css = (v) => `var(--${v})`;
    for (const b of d.bands || []) el('rect', { x: this.x(b.x0), width: Math.max(1, this.x(b.x1) - this.x(b.x0)), y: this.m.t, height: this.H - this.m.t - this.m.b, fill: css('band') }, svg);
    for (let v = this.y0; v <= this.y1 + 1e-9; v += step) {
      el('line', { x1: this.m.l, x2: this.W - this.m.r, y1: this.y(v), y2: this.y(v), stroke: css('grid') }, svg);
      const t = el('text', { x: this.m.l - 6, y: this.y(v) + 4, 'text-anchor': 'end', 'font-size': 11, fill: css('text-3') }, svg); t.textContent = +v.toPrecision(3);
    }
    const xs = niceStep(this.n / 8);
    for (let i = 0; i < this.n; i += xs) { const t = el('text', { x: this.x(i), y: this.H - 6, 'text-anchor': 'middle', 'font-size': 11, fill: css('text-3') }, svg); t.textContent = i; }
    if (d.ref != null) el('line', { x1: this.m.l, x2: this.W - this.m.r, y1: this.y(d.ref), y2: this.y(d.ref), stroke: css('ref'), 'stroke-dasharray': '5 4' }, svg);
    for (const mk of d.markers || []) el('line', { x1: this.x(mk.x), x2: this.x(mk.x), y1: this.m.t, y2: this.H - this.m.b, stroke: mk.color || css('ref'), 'stroke-width': 1, 'stroke-dasharray': '2 3', opacity: .8 }, svg);
    for (const s of d.series) {
      let path = '', pen = false;
      s.values.forEach((v, i) => { if (!Number.isFinite(v)) { pen = false; return; } const yy = this.y(Math.min(v, this.y1)); path += `${pen ? 'L' : 'M'}${this.x(i).toFixed(1)},${yy.toFixed(1)}`; pen = true; });
      el('path', { d: path, fill: 'none', stroke: s.color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-dasharray': s.dash || '', opacity: s.dim ? .75 : 1 }, svg);
    }
    this.hoverLine = el('line', { y1: this.m.t, y2: this.H - this.m.b, stroke: css('text-3'), visibility: 'hidden' }, svg);
    this.cur = el('line', { y1: this.m.t, y2: this.H - this.m.b, stroke: css('text'), 'stroke-width': 1.5 }, svg);
    this.setCursor(this.cursor ?? 0);
  }
  hover(i, e) {
    const d = this.data; if (!d || i < 0 || i >= this.n) return;
    this.hoverLine.setAttribute('x1', this.x(i)); this.hoverLine.setAttribute('x2', this.x(i)); this.hoverLine.setAttribute('visibility', 'visible');
    const u = d.unit || '';
    this.tip.innerHTML = `<b>frame ${i}</b>` + d.series.map(s => `<div><i style="--c:${s.color}"></i>${s.label}: <b>${fmt(s.values[i], 2)}</b> ${u}</div>`).join('');
    this.tip.hidden = false;
    const r = this.host.getBoundingClientRect(); let lx = e.clientX - r.left + 14;
    if (lx + 190 > this.W) lx = e.clientX - r.left - 190;
    this.tip.style.left = lx + 'px'; this.tip.style.top = Math.max(0, e.clientY - r.top - 20) + 'px';
  }
}
