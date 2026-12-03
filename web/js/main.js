import { S, on, emit, loadIndex, selectDataset, toggleRun, seek, nFrames, colorVar, toast } from './core/store.js';
import { startClock, setPlaying } from './core/clock.js';
import { mountAll } from './core/registry.js';
import { fmt } from './core/util.js';
import './widgets/index.js';

const $ = (id) => document.getElementById(id);
const root = document.documentElement;
try { const t = localStorage.getItem('theme'); if (t) root.dataset.theme = t; } catch {}

$('theme').onclick = () => {
  const dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  root.dataset.theme = dark ? 'light' : 'dark'; try { localStorage.setItem('theme', root.dataset.theme); } catch {}
  emit('theme');
};
$('play').onclick = () => setPlaying(!S.playing);
on('play', (p) => ($('play').textContent = p ? '❚❚' : '▶'));
$('speed').onchange = (e) => (S.speed = +e.target.value);
$('scrub').oninput = (e) => seek(+e.target.value);
on('frame', (t) => {
  $('scrub').value = t; const n = nFrames(), f = S.ds.frames[Math.round(t)];
  $('readout').textContent = `frame ${Math.round(t)} / ${n - 1} · ${fmt(f.t, 1)} s`;
});
window.addEventListener('keydown', (e) => {
  if (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName) && e.target.type !== 'range') return;
  if (e.code === 'Space') { e.preventDefault(); setPlaying(!S.playing); }
  if (e.code === 'ArrowRight') seek(Math.round(S.t) + (e.shiftKey ? 10 : 1));
  if (e.code === 'ArrowLeft') seek(Math.round(S.t) - (e.shiftKey ? 10 : 1));
});

function chips() {
  const box = $('run-chips');
  box.innerHTML = S.ds.runs.map(r => `<span class="chip ${S.selected.includes(r.id) ? 'on' : ''}" data-id="${r.id}" style="--c:${colorVar(r.id)}"><i></i>${r.label}</span>`).join('');
  box.querySelectorAll('.chip').forEach(c => (c.onclick = () => toggleRun(c.dataset.id)));
}
on('runs', chips);
on('dataset', (ds) => { $('scrub').max = ds.n_frames - 1; });

(async () => {
  try {
    const idx = await loadIndex();
    $('dataset').innerHTML = idx.map(d => `<option value="${d.id}">${d.name}</option>`).join('');
    $('dataset').onchange = (e) => selectDataset(e.target.value);
    mountAll($('grid'), $('widget-list'));
    startClock();
    await selectDataset(idx[0].id);
    seek(0);
  } catch (e) { console.error(e); toast('Failed to load data: ' + e.message + ' — did you run python -m prep.prepare?'); }
})();
