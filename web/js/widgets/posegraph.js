// 2D pose-graph (GTSAM) error views.  Add a view = add an entry to VIEWS.
import { registerWidget } from '../core/registry.js';
import { h, fmt } from '../core/util.js';
import { LineChart } from '../ui/linechart.js';

const VIEWS = [
  { id: 'ate', label: 'Backbone vs GPS', unit: 'm', note: 'Backbone odometry only (global similarity fit). What the pipeline notebooks chart as ATE.',
    series: (r, c) => [{ label: r.meta.label, color: c, values: r.m.series.ate_m }] },
  { id: 'fused', label: 'Fused vs GPS', unit: 'm', note: 'After the GTSAM pose graph (odometry + GPS priors). Small by construction — GPS is in the graph. Use Held-out for an honest number.',
    series: (r, c) => [{ label: r.meta.label + ' fused', color: c, values: r.m.series.fused_err_m }] },
  { id: 'held', label: 'Held-out GPS', unit: 'm', bands: true, note: 'GPS removed in the shaded blocks; error measured there against the withheld GPS. Solid = fused graph, dashed = backbone alone, grey dotted = just interpolating GPS across the gap. Fusion only earns its keep if solid < dotted.',
    series: (r, c, first) => [{ label: r.meta.label + ' fused', color: c, values: r.m.series.heldout_err_m },
      { label: r.meta.label + ' backbone only', color: c, dash: '6 4', dim: true, values: r.m.series.base_heldout_err_m },
      ...(first ? [{ label: 'GPS interpolation', color: 'var(--ref)', dash: '2 3', values: r.m.series.interp_heldout_err_m }] : [])] },
  { id: 'odo', label: 'Odometry factor residual', unit: 'σ', note: 'Whitened error of each BetweenFactor after optimisation: where the backbone motion fights the GPS. Peaks should line up with chunk joins.',
    series: (r, c) => [{ label: r.meta.label, color: c, values: r.m.series.odo_resid }] },
  { id: 'gps', label: 'GPS factor residual', unit: 'σ', note: 'Whitened error of each GPS prior: sustained highs = GPS bias or backbone drift pulling the graph away.',
    series: (r, c) => [{ label: r.meta.label, color: c, values: r.m.series.gps_resid }] },
];

registerWidget({
  id: 'posegraph', title: '2D pose graph · GTSAM', span: 7, order: 40,
  mount(body, { S, on, seek, colorVar, acts }) {
    let view = VIEWS[2];
    const seg = h(`<div class="seg">${VIEWS.map(v => `<button data-v="${v.id}" class="${v === view ? 'on' : ''}">${v.label}</button>`).join('')}</div>`);
    body.append(seg); seg.style.marginBottom = '8px';
    const stats = h(`<div></div>`), legend = h(`<div class="legend"></div>`), host = h(`<div></div>`), note = h(`<div class="note"></div>`);
    body.append(stats, legend, host, note);
    const chart = new LineChart(host, { height: 240, onSeek: seek });
    seg.onclick = (e) => { const v = VIEWS.find(x => x.id === e.target.dataset.v); if (!v) return; view = v; seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === v.id)); render(); };
    function render() {
      if (!S.selected.length) return;
      const runs = S.selected.map(id => S.runs[id]).filter(r => r.m.series.fused_err_m);
      if (!runs.length) { body.querySelector('.note').textContent = 'No pose-graph data: run prep with gtsam installed (pip install gtsam).'; return; }
      const series = runs.flatMap((r, i) => view.series(r, colorVar(r.meta.id), i === 0));
      const bands = []; if (view.bands) { const m = runs[0].m.posegraph.held_mask; let s = -1; m.forEach((b, i) => { if (b && s < 0) s = i; if ((!b || i === m.length - 1) && s >= 0) { bands.push({ x0: s, x1: i }); s = -1; } }); }
      const markers = runs[0].m.joins.filter(j => j.flagged).map(j => ({ x: j.frame, color: 'var(--bad)' }));
      chart.set({ series, bands, markers, unit: view.unit });
      legend.innerHTML = series.map(s => `<span><i class="${s.dash ? (s.dash.startsWith('2') ? 'dot' : 'dash') : ''}" style="--c:${s.color}"></i>${s.label}</span>`).join('') + (bands.length ? `<span><span style="color:var(--s4)">▇</span> held-out GPS</span>` : '');
      const p = runs[0].m.scalars.pg_params;
      stats.innerHTML = runs.map(r => `<span class="stat"><b>${fmt(r.m.scalars.heldout_fused_m)} m</b><span>${r.meta.label}: held-out fused</span></span><span class="stat"><b>${fmt(r.m.scalars.heldout_backbone_m)} m</b><span>backbone only</span></span>`).join('')
        + `<span class="stat"><b>${fmt(runs[0].m.scalars.heldout_interp_m)} m</b><span>GPS interpolation</span></span>`;
      note.textContent = view.note + (p ? `  Graph: σ_odo ${p.sig_t} m / ${p.sig_r_deg}°, σ_GPS ${p.sig_gps} m, chunk joins ×${p.join_inflate}, held-out ${p.block}-frame blocks, 1 in ${p.every}.` : '');
      chart.setCursor(S.t);
    }
    on('runs', render); on('dataset', render); on('frame', (t) => chart.setCursor(t)); render();
  },
});
