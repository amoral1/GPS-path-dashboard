// Optional image–image search over per-frame descriptors (data/<ds>/embeddings.f32, L2-normalised).
// Swap the placeholder descriptor for SALAD/DINOv2 with:  python -m prep.prepare --embed features.npy
// Hits are shown here and as dotted lines on the map (loop-closure candidates when the temporal gap is large).
import { registerWidget } from '../core/registry.js';
import { h, debounce } from '../core/util.js';

registerWidget({
  id: 'search', title: 'Image–image search', span: 5, order: 42, default: true,
  mount(body, { S, on, emit, seek, frameIdx, imgUrl, ROOT }) {
    body.innerHTML = `<div class="ctl"><label>Results <input id="k" type="range" min="4" max="12" value="8"> <span id="kv">8</span></label>
      <label>Min frame gap <input id="gap" type="range" min="0" max="400" step="10" value="60"> <span id="gv">60</span></label>
      <button class="btn sm" id="go">Search current frame</button></div><div class="results"></div><div class="note"></div>`;
    const res = body.querySelector('.results'), note = body.querySelector('.note'), $ = (s) => body.querySelector(s);
    let X = null, D = 0, loadedFor = null;
    async function load() {
      if (loadedFor === S.ds.id) return; loadedFor = S.ds.id; X = null;
      const e = S.ds.embeddings; if (!e) { note.textContent = 'No embeddings for this sequence (prep with --embed).'; return; }
      X = new Float32Array(await (await fetch(ROOT + `data/${S.ds.id}/${e.file}`)).arrayBuffer()); D = e.dim;
      note.textContent = `Descriptor: ${e.name}, ${D}-d, cosine similarity.` + (/placeholder/.test(e.name) ? ' Placeholder — pass SALAD/DINOv2 features for real place recognition.' : '');
    }
    async function search() {
      if (!S.ds) return; await load(); if (!X) return;
      const q = frameIdx(), k = +$('#k').value, gap = +$('#gap').value, n = S.ds.n_frames, sc = [];
      for (let i = 0; i < n; i++) { if (Math.abs(i - q) < gap) continue; let s = 0; for (let d = 0; d < D; d++) s += X[q * D + d] * X[i * D + d]; sc.push({ i, s }); }
      sc.sort((a, b) => b.s - a.s);
      const hits = []; for (const c of sc) { if (hits.every(x => Math.abs(x.i - c.i) > 10)) hits.push(c); if (hits.length >= k) break; }   // suppress near-duplicates
      res.replaceChildren(...hits.map(c => { const e = h(`<div class="res"><img loading="lazy" src="${imgUrl(c.i)}"><div><span>#${c.i}</span><span>${(c.s * 100).toFixed(0)}%</span></div></div>`); e.onclick = () => seek(c.i); return e; }));
      emit('search', hits);
    }
    const lazy = debounce(() => { if (!S.playing) search(); }, 250);
    $('#k').oninput = (e) => { $('#kv').textContent = e.target.value; search(); }; $('#gap').oninput = (e) => { $('#gv').textContent = e.target.value; search(); };
    $('#go').onclick = search; on('frame', lazy); on('dataset', () => { loadedFor = null; search(); }); search();
  },
});
