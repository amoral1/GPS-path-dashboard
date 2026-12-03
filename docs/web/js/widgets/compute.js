import { registerWidget } from '../core/registry.js';
import { fmt } from '../core/util.js';

registerWidget({
  id: 'compute', title: 'Compute cost', span: 7, order: 43, default: true,
  mount(body, { S, on, colorVar }) {
    const slots = ['s1', 's2', 's3', 's4', 's5'];
    function render() {
      const runs = S.selected.map(id => S.runs[id]).filter(r => r.m.gpu);
      if (!runs.length) { body.innerHTML = '<div class="note">No gpu_usage.csv for the selected runs.</div>'; return; }
      body.innerHTML = runs.map(r => {
        const st = r.m.gpu.filter(g => !['TOTAL', 'init'].includes(g.stage)), tot = r.m.scalars.runtime_s || 1;
        return `<div style="margin-bottom:14px"><div class="splat-label" style="--c:${colorVar(r.meta.id)}"><i></i><b>${r.meta.label}</b><span class="muted">${fmt(tot / 60, 1)} min · peak ${fmt(r.m.scalars.peak_gpu_gb)} GB GPU · ${fmt(r.m.scalars.n_frames / tot, 2)} frames/s</span></div>
          <div class="bar">${st.map((g, i) => `<div title="${g.stage}: ${fmt(g.time_s, 0)} s" style="--c:var(--${slots[i % 5]});width:${100 * g.time_s / tot}%"></div>`).join('')}</div>
          <div class="legend" style="margin-top:6px">${st.map((g, i) => `<span><i style="--c:var(--${slots[i % 5]})"></i>${g.stage} ${fmt(g.time_s, 0)} s (${fmt(100 * g.time_s / tot, 0)}%)</span>`).join('')}</div></div>`;
      }).join('');
    }
    on('runs', render); render();
  },
});
