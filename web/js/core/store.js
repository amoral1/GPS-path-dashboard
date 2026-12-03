// Shared state + tiny event bus.  Widgets read `S` and subscribe with `on`.
// Events: 'dataset' (S.ds loaded) · 'runs' (S.selected / S.runs changed) · 'frame' (S.t changed) · 'play' · 'theme' · 'search'
export const ROOT = new URL('../../../', import.meta.url).href;   // project root (serves /data/…)
export const S = { index: [], ds: null, runs: {}, selected: [], t: 0, playing: false, speed: 1 };

const handlers = {};
export const on = (ev, fn) => ((handlers[ev] ||= []).push(fn), fn);
export const emit = (ev, detail) => (handlers[ev] || []).forEach(fn => { try { fn(detail); } catch (e) { console.error(ev, e); } });

export const nFrames = () => S.ds?.n_frames ?? 0;
export const frameIdx = (t = S.t) => Math.max(0, Math.min(nFrames() - 1, Math.round(t)));
export function seek(t) { S.t = Math.max(0, Math.min(nFrames() - 1, t)); emit('frame', S.t); }

export function toast(msg) {
  const el = document.getElementById('toast'); el.textContent = msg; el.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => el.classList.remove('show'), 2600);
}

const getJSON = async (p) => { const r = await fetch(ROOT + p); if (!r.ok) throw new Error(`${p}: ${r.status}`); return r.json(); };

export async function loadIndex() {
  S.index = (await getJSON('data/index.json')).datasets;
  return S.index;
}

export async function selectDataset(id) {
  const meta = S.index.find(d => d.id === id);
  S.ds = await getJSON(meta.path);
  S.runs = {}; S.selected = []; S.t = 0; S.playing = false;
  emit('dataset', S.ds);
  const first = S.ds.runs.slice(0, 2).map(r => r.id);
  for (const r of first) await toggleRun(r, true);
}

export async function ensureRun(id) {
  if (S.runs[id]) return S.runs[id];
  const meta = S.ds.runs.find(r => r.id === id);
  const base = `data/${S.ds.id}/${meta.path}`;
  const [run, m] = await Promise.all([getJSON(base + 'run.json'), getJSON(base + 'metrics.json')]);
  return (S.runs[id] = { meta, run, m, base });
}

export async function toggleRun(id, force) {
  const has = S.selected.includes(id);
  const want = force ?? !has;
  if (want && !has) { await ensureRun(id); S.selected.push(id); }
  else if (!want && has) { if (S.selected.length === 1) { toast('Keep at least one run selected'); return; } S.selected = S.selected.filter(x => x !== id); }
  S.selected.sort((a, b) => S.ds.runs.findIndex(r => r.id === a) - S.ds.runs.findIndex(r => r.id === b));
  emit('runs', S.selected);
}

// Fixed colour per run (by position in the dataset), never by selection order.
export const colorVar = (id) => `var(--s${(S.ds.runs.findIndex(r => r.id === id) % 8) + 1})`;
export const imgUrl = (i) => ROOT + S.ds.image_base + S.ds.frames[i].file;
