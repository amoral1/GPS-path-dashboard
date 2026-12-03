import { S, emit, seek, nFrames } from './store.js';
let last = 0;
function tick(now) {
  if (S.playing && S.ds) {
    const dt = Math.min(0.5, (now - last) / 1000);
    let t = S.t + dt * (S.ds.fps || 5) * S.speed;
    if (t >= nFrames() - 1) t = 0;
    seek(t);
  }
  last = now; requestAnimationFrame(tick);
}
export function startClock() { requestAnimationFrame(tick); }
export function setPlaying(p) { S.playing = p; emit('play', p); }
