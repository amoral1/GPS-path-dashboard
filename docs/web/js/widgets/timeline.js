import { registerWidget } from '../core/registry.js';
import { h, TIMELINE } from '../core/util.js';
import { LineChart } from '../ui/linechart.js';

registerWidget({
  id: 'timeline', title: 'Metrics over the drive', span: 7, order: 21,
  mount(body, { S, on, seek, colorVar, acts }) {
    let cur = TIMELINE[0];
    const seg = h(`<div class="seg">${TIMELINE.map((t, i) => `<button data-k="${t.key}" class="${i ? '' : 'on'}">${t.label}</button>`).join('')}</div>`);
    acts.append(seg);
    const legend = h(`<div class="legend"></div>`), host = h(`<div></div>`), note = h(`<div class="note"></div>`);
    body.append(legend, host, note);
    const chart = new LineChart(host, { height: 260, onSeek: seek });
    seg.onclick = (e) => { const k = e.target.dataset.k; if (!k) return; cur = TIMELINE.find(t => t.key === k); seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.k === k)); render(); };
    function render() {
      if (!S.selected.length) return;
      const runs = S.selected.map(id => S.runs[id]);
      const series = runs.map(r => ({ key: r.meta.id, label: r.meta.label, color: colorVar(r.meta.id), values: r.m.series[cur.key] || [] }));
      const markers = runs[0].m.joins.map(j => ({ x: j.frame, color: j.flagged ? 'var(--bad)' : 'var(--ref)' }));
      chart.set({ series, markers, ref: cur.ref, unit: cur.unit });
      legend.innerHTML = series.map(s => `<span><i style="--c:${s.color}"></i>${s.label}</span>`).join('') + (cur.ref != null ? `<span><i class="dash" style="--c:var(--ref)"></i>GPS-consistent (${cur.ref}${cur.unit})</span>` : '') + (markers.length ? `<span><i class="dot" style="--c:var(--bad)"></i>flagged chunk join</span>` : '');
      note.textContent = cur.note; chart.setCursor(S.t);
    }
    on('runs', render); on('dataset', render); on('frame', (t) => chart.setCursor(t)); render();
  },
});
