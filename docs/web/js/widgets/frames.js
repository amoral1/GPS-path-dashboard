import { registerWidget } from '../core/registry.js';
import { h, fmt } from '../core/util.js';

registerWidget({
  id: 'frames', title: 'Mapillary frames', span: 5, order: 10,
  mount(body, { S, on, frameIdx, imgUrl, acts, toast }) {
    // Source: local downloaded frames (default) or live Mapillary API thumbs (needs your own client token).
    let source = 'local';
    const seg = h(`<div class="seg"><button data-s="local" class="on">Local frames</button><button data-s="api" title="Fetch thumbs from graph.mapillary.com (needs a token)">Mapillary API</button></div>`);
    acts.append(seg);
    seg.onclick = (e) => {
      const s = e.target.dataset.s; if (!s) return;
      if (s === 'api' && !localStorage.getItem('mly_token')) {
        const t = prompt('Mapillary access token (stays in this browser only):'); if (!t) return; localStorage.setItem('mly_token', t.trim());
      }
      source = s; seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.s === s)); last = -1; show();
    };
    const wrap = h(`<div class="frame-wrap"><img alt="Mapillary frame"><div class="frame-meta mono"></div></div>`);
    body.append(wrap);
    const img = wrap.querySelector('img'), meta = wrap.querySelector('.frame-meta');
    img.onload = () => document.documentElement.style.setProperty('--frame-ar', `${img.naturalWidth}/${img.naturalHeight}`);
    let last = -1; const cache = new Map();
    async function apiUrl(id) {
      if (cache.has(id)) return cache.get(id);
      const r = await fetch(`https://graph.mapillary.com/${id}?fields=thumb_1024_url&access_token=${localStorage.getItem('mly_token')}`);
      if (!r.ok) throw new Error('Mapillary API ' + r.status);
      const u = (await r.json()).thumb_1024_url; cache.set(id, u); return u;
    }
    async function show() {
      if (!S.ds) return; const i = frameIdx(); if (i === last) return; last = i;
      const f = S.ds.frames[i];
      try { img.src = source === 'local' ? imgUrl(i) : await apiUrl(f.id); } catch (e) { toast(e.message); }
      const v = i ? Math.hypot(f.e - S.ds.frames[i - 1].e, f.n - S.ds.frames[i - 1].n) / Math.max(0.01, f.t - S.ds.frames[i - 1].t) : 0;
      meta.textContent = `#${i}  ${f.id}  t=${fmt(f.t, 1)}s  ${fmt(v * 3.6, 0)} km/h`;
      wrap.querySelector('.frame-bad')?.remove();
      if (f.outlier) wrap.append(h(`<div class="frame-bad">GPS outlier</div>`));
      for (let k = 1; k <= 4; k++) if (source === 'local' && i + k < S.ds.n_frames) new Image().src = imgUrl(i + k);   // warm the cache for playback
    }
    on('frame', show); on('dataset', () => { last = -1; show(); });
    show();
  },
});
