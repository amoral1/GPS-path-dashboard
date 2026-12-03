import { registerWidget } from '../core/registry.js';
import { h, fmt } from '../core/util.js';

registerWidget({
  id: 'joins', title: 'Chunk joins', span: 5, order: 41,
  mount(body, { S, on, seek, acts }) {
    const sel = h(`<select></select>`); acts.append(sel);
    let sortKey = 'step_ratio', desc = true;
    sel.onchange = render;
    const COLS = [['join', '#'], ['frame', 'Frame'], ['step_ratio', 'Step ratio ×'], ['ate_jump_m', 'ATE jump m'], ['rot_jump_deg', 'Rot jump °'], ['heading_kink_deg', 'Heading kink °']];
    function render() {
      sel.innerHTML = S.selected.map(id => `<option value="${id}" ${id === sel.value ? 'selected' : ''}>${S.runs[id].meta.label}</option>`).join('');
      const r = S.runs[sel.value || S.selected[0]]; if (!r) return;
      const rows = [...r.m.joins].sort((a, b) => (desc ? -1 : 1) * (a[sortKey] - b[sortKey]));
      if (!rows.length) { body.innerHTML = `<div class="note">Single-pass run — no chunk joins.</div>`; return; }
      body.innerHTML = `<div style="max-height:300px;overflow:auto"><table class="t"><thead><tr>${COLS.map(([k, l]) => `<th class="sortable" data-k="${k}">${l}${k === sortKey ? (desc ? ' ▾' : ' ▴') : ''}</th>`).join('')}<th></th></tr></thead><tbody>` +
        rows.map(j => `<tr class="click" data-f="${j.frame}"><td>${j.join}</td><td class="num">${j.frame}</td><td class="num ${j.step_ratio > 2 ? 'flag' : ''}">${fmt(j.step_ratio, 2)}</td><td class="num">${fmt(j.ate_jump_m)}</td><td class="num">${fmt(j.rot_jump_deg)}</td><td class="num">${fmt(j.heading_kink_deg, 0)}</td><td>${j.flagged ? '<span class="flag">▲ flagged</span>' : ''}</td></tr>`).join('') + `</tbody></table></div><div class="note">Click a row to jump there. Flagged = step into the join &gt;2× GPS step or ATE jump &gt;10 m.</div>`;
      body.querySelectorAll('th.sortable').forEach(th => th.onclick = () => { const k = th.dataset.k; desc = k === sortKey ? !desc : true; sortKey = k; render(); });
      body.querySelectorAll('tr.click').forEach(tr => tr.onclick = () => seek(+tr.dataset.f));
    }
    on('runs', render); render();
  },
});
