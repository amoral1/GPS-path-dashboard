import { registerWidget } from '../core/registry.js';
import { KPIS, fmt } from '../core/util.js';

registerWidget({
  id: 'kpis', title: 'Metrics · side by side', span: 12, order: 30,
  mount(body, { S, on, colorVar }) {
    function render() {
      if (!S.selected.length) return;
      const runs = S.selected.map(id => S.runs[id]);
      let html = `<table class="t"><thead><tr><th>Metric</th>${runs.map(r => `<th><span class="th-dot" style="--c:${colorVar(r.meta.id)}"></span>${r.meta.label}</th>`).join('')}</tr></thead><tbody>`;
      for (const k of KPIS) {
        const vals = runs.map(r => r.m.scalars[k.key]);
        if (vals.every(v => v == null)) continue;
        const fin = vals.filter(Number.isFinite), best = k.better && runs.length > 1 && fin.length ? (k.better === 'low' ? Math.min(...fin) : Math.max(...fin)) : null;
        html += `<tr title="${k.tip || ''}"><td>${k.label}${k.tip ? ' <span class="muted">ⓘ</span>' : ''}</td>${runs.map((r, i) => {
          const v = vals[i] == null ? null : vals[i] * (k.scale || 1);
          return `<td class="num ${best != null && vals[i] === best ? 'best' : ''}">${fmt(v, k.d ?? 1)}${v == null ? '' : ' ' + k.unit}${k.fmtExtra && v != null ? ' ' + k.fmtExtra(r.m.scalars) : ''}</td>`;
        }).join('')}</tr>`;
      }
      body.innerHTML = html + `</tbody></table><div class="note">● = best of the selected runs. Errors are against raw GPS (itself ~10 m off Mapillary SfM), so differences under ~10 m are noise.</div>`;
    }
    on('runs', render); render();
  },
});
