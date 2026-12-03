// A widget is { id, title, span (1-12 grid cols), order, default (bool), mount(body, ctx) }.
// To add one: create web/js/widgets/<name>.js, call registerWidget({...}), import it in widgets/index.js.
import * as store from './store.js';
export const widgets = [];
export const registerWidget = (def) => widgets.push({ default: true, span: 6, order: 50, ...def });

export function mountAll(grid, menu) {
  const saved = (() => { try { return JSON.parse(localStorage.getItem('widgets') || '{}'); } catch { return {}; } })();
  const persist = () => { try { localStorage.setItem('widgets', JSON.stringify(Object.fromEntries(widgets.map(w => [w.id, !w.card.hidden])))); } catch {} };
  for (const w of [...widgets].sort((a, b) => a.order - b.order)) {
    const card = document.createElement('section'); card.className = 'card'; card.style.gridColumn = `span ${w.span}`; card.dataset.widget = w.id;
    card.innerHTML = `<div class="card-h"><h2>${w.title}</h2><div class="acts"></div></div><div class="card-b"></div>`;
    grid.append(card); w.card = card; w.mounted = false;
    const show = (on) => {
      card.hidden = !on;
      if (on && !w.mounted) {
        w.mounted = true;
        try { w.api = w.mount(card.querySelector('.card-b'), { ...store, acts: card.querySelector('.acts'), card }) || {}; }
        catch (e) { console.error(w.id, e); card.querySelector('.card-b').textContent = 'Widget failed: ' + e.message; }
      }
    };
    w.show = show;
    const lab = document.createElement('label');
    lab.innerHTML = `<input type="checkbox"> ${w.title}`;
    const cb = lab.querySelector('input'); cb.checked = saved[w.id] ?? w.default;
    cb.onchange = () => { show(cb.checked); persist(); };
    menu.append(lab); show(cb.checked);
  }
}
