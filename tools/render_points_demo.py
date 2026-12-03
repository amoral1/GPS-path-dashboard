#!/usr/bin/env python3
"""Offline renders of each run's splat as SPARSE POINTS (splat centres only), no GPU / browser needed.

For every run in a dataset it writes
  photo_view_true_path.png   photo | sparse view from the photo's own pose, at each --frames; paths drawn on the road
  aerial_true_path.png       sparse view from --aerial-up m up looking --aerial-down deg down, at each --frames
Blue = the backbone's own camera path, magenta = the true (raw GPS) path mapped into the backbone frame
(inverse of the same global similarity fit the metrics use).  Read-only: nothing under the run folders is touched.

    .venv/bin/python tools/render_points_demo.py                       # all runs in datasets.yaml, frames 400 650
    .venv/bin/python tools/render_points_demo.py --frames 150 400 --dot 1 --runs pi_long --out demo_out
"""
import argparse, glob, os, sys
from pathlib import Path
import numpy as np, pandas as pd, yaml
from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from prep import metrics as M      # noqa: E402

SS = 2                              # render at 2x and downsample: smooth, sparse dots
BACK, TRUE = (60, 200, 255), (255, 70, 200)
DT = np.dtype([("p", "<f4", 3), ("s", "<f4", 3), ("c", "u1", 4), ("r", "u1", 4)])


def look(eye, target, up):
    z = target - eye; z /= np.linalg.norm(z)
    x = np.cross(-up, z); x /= np.linalg.norm(x)             # OpenCV camera: x right, y down, z forward
    return np.stack([x, np.cross(z, x), z])


def draw(p, col, R, eye, f, W, H, paths, title, dot):
    w, h = W * SS, H * SS
    X = (p - eye) @ R.T; z = X[:, 2]; m = z > 0.05
    u = (f * SS * X[m, 0] / z[m] + w / 2).astype(int); v = (f * SS * X[m, 1] / z[m] + h / 2).astype(int)
    d = max(1, int(round(dot * SS)))
    ok = (u >= d) & (u < w - d) & (v >= d) & (v < h - d)
    o = np.argsort(-z[m][ok]); u, v, c = u[ok][o], v[ok][o], col[m][ok][o]    # far -> near
    img = np.zeros((h, w, 3), np.uint8)
    for dx in range(d):
        for dy in range(d):
            img[v + dy, u + dx] = c
    im = Image.fromarray(img); dr = ImageDraw.Draw(im)
    for pts, colr, width in paths:
        Xp = (pts - eye) @ R.T; pz = Xp[:, 2]
        pu = f * SS * Xp[:, 0] / np.maximum(pz, 1e-6) + w / 2; pv = f * SS * Xp[:, 1] / np.maximum(pz, 1e-6) + h / 2
        for j in range(len(pts) - 1):
            if pz[j] > 0.05 and pz[j + 1] > 0.05:
                dr.line([(pu[j], pv[j]), (pu[j + 1], pv[j + 1])], fill=colr, width=width * SS)
    im = im.resize((W, H), Image.LANCZOS)
    ImageDraw.Draw(im).text((8, 6), title, fill=(255, 255, 255))
    return im


def main():
    root = Path(__file__).resolve().parents[1]
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--config", default=str(root / "datasets.yaml"))
    ap.add_argument("--dataset", help="dataset id (default: first)")
    ap.add_argument("--runs", nargs="*", help="run ids (default: all)")
    ap.add_argument("--frames", nargs="+", type=int, default=[400, 650])
    ap.add_argument("--dot", type=float, default=1.0, help="dot size in output pixels (earlier demo used 2; default 1 = half)")
    ap.add_argument("--radius", type=float, default=200, help="only draw points within this many metres of the camera")
    ap.add_argument("--ahead", type=int, default=110, help="frames of path to draw ahead (photo view)")
    ap.add_argument("--aerial-up", type=float, default=25); ap.add_argument("--aerial-down", type=float, default=38)
    ap.add_argument("--aerial-back", type=float, default=20)
    ap.add_argument("--out", default=str(root / "demo_out"))
    a = ap.parse_args()

    cfgp = Path(a.config).resolve(); base = cfgp.parent; cfg = yaml.safe_load(cfgp.read_text())
    ds = next((d for d in cfg["datasets"] if d["id"] == a.dataset), cfg["datasets"][0]) if a.dataset else cfg["datasets"][0]
    man = pd.read_csv(base / ds["manifest"]); gps = man[["gps_e", "gps_n"]].to_numpy(float); img_dir = (base / ds["images"]).resolve()
    out = Path(a.out); out.mkdir(parents=True, exist_ok=True)
    runs = [r for r in ds["runs"] if not a.runs or r["id"] in a.runs]

    W, H = 440, 330
    photo_rows, aerial_rows = [], []
    for r in runs:
        rd = (base / r["dir"]).resolve(); sp = rd / r["splat"] if r.get("splat") else None
        if not sp or not sp.exists():
            print(f"skip {r['id']}: no splat"); continue
        s_arr = np.fromfile(sp, dtype=DT); p = s_arr["p"].astype(np.float64); col = s_arr["c"][:, :3]
        P = M.load_poses(rd / "camera_poses.txt"); K = np.loadtxt(rd / "intrinsic.txt").reshape(len(P), 4)
        n = min(len(P), len(man)); P, K, g = P[:n], K[:n], gps[:n]
        e1, e2, up = M.ground_plane_basis(P); xy, _ = M.to_plane(P, (e1, e2, up)); s, R, t = M.umeyama2d(xy, g)
        m2u = 1 / s; c = P[:, :3, 3]
        xy_true = ((g - t) @ R) / s                                   # GPS back into the backbone frame (inverse of the global fit)
        true3 = np.outer(xy_true[:, 0], e1) + np.outer(xy_true[:, 1], e2) + np.outer(c @ up, up)
        ground = -up * 1.5 * m2u                                      # draw paths ~1.5 m below the camera (road level)
        pics, aers = [], []
        for i in a.frames:
            eye = c[i]; near = np.linalg.norm(p - eye, axis=1) < a.radius * m2u
            sl = slice(max(0, i - 8), min(n, i + a.ahead)); fpx = K[i, 1] * (H / (2 * K[i, 3]))
            err = np.linalg.norm(c[i] - true3[i]) / m2u
            photo = Image.open(img_dir / man.file.iloc[i]).convert("RGB").resize((W, H)); ImageDraw.Draw(photo).text((8, 6), f"photo · frame {i}", fill=(255, 255, 255))
            sparse = draw(p[near], col[near], look(eye, eye + P[i, :3, 2], up), eye, fpx, W, H,
                          [(c[sl] + ground, BACK, 3), (true3[sl] + ground, TRUE, 3)], f"{r['id']} · frame {i} · true path {err:.0f} m away", a.dot)
            pics += [np.asarray(photo), np.asarray(sparse)]
            fwd = P[i, :3, 2]; fh = fwd - up * (fwd @ up); fh /= np.linalg.norm(fh)
            ae = eye - fh * a.aerial_back * m2u + up * a.aerial_up * m2u; ang = np.radians(a.aerial_down)
            tgt = ae + fh * np.cos(ang) - up * np.sin(ang); f60 = (H / 2) / np.tan(np.radians(60) / 2)
            sl2 = slice(max(0, i - 120), min(n, i + 160))
            aers.append(np.asarray(draw(p[np.linalg.norm(p - eye, axis=1) < 220 * m2u], col[np.linalg.norm(p - eye, axis=1) < 220 * m2u],
                                        look(ae, tgt, up), ae, f60, W, H, [(c[sl2] + ground, BACK, 3), (true3[sl2] + ground, TRUE, 3)],
                                        f"{r['id']} · frame {i} · {a.aerial_up:g} m up, {a.aerial_down:g} deg down", a.dot)))
        photo_rows.append(np.hstack(pics)); aerial_rows.append(np.hstack(aers)); print(f"{r['id']}: done")
    Image.fromarray(np.vstack(photo_rows)).save(out / "photo_view_true_path.png")
    Image.fromarray(np.vstack(aerial_rows)).save(out / "aerial_true_path.png")
    print(f"wrote {out}/photo_view_true_path.png and aerial_true_path.png")


if __name__ == "__main__":
    main()
