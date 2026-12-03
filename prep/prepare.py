"""Build the dashboard's data folder from run artifacts.

    python -m prep.prepare [--config datasets.yaml] [--out data] [--embed tiny|none|<file.npy>]
    python -m prep.prepare --discover ~/Downloads        # print starter yaml for run folders found
"""
from __future__ import annotations
import argparse, json, os, sys
from pathlib import Path
import numpy as np
import pandas as pd
import yaml
from . import metrics as M, posegraph as P


def jdump(obj, path):
    def conv(o):
        if isinstance(o, (np.floating, float)):
            return None if not np.isfinite(o) else round(float(o), 4)
        if isinstance(o, np.integer): return int(o)
        if isinstance(o, np.bool_): return bool(o)
        if isinstance(o, np.ndarray): return [conv(x) for x in o.tolist()]
        if isinstance(o, dict): return {k: conv(v) for k, v in o.items()}
        if isinstance(o, (list, tuple)): return [conv(x) for x in o]
        return o
    Path(path).write_text(json.dumps(conv(obj), separators=(",", ":")))


def symlink(link: Path, target: Path):
    link.parent.mkdir(parents=True, exist_ok=True)
    if link.is_symlink() or link.exists():
        link.unlink()
    link.symlink_to(target.resolve())


def discover(root: Path):
    found = []
    for p in sorted(root.rglob("camera_poses.txt")):
        d = p.parent
        if (d / "intrinsic.txt").exists() and (d / "frame_manifest.csv").exists():
            splats = sorted(d.glob("*.splat"))
            found.append(dict(id=d.name, label=d.name, dir=str(d), splat=splats[0].name if splats else None))
    print(yaml.safe_dump({"datasets": [dict(id="CHANGE_ME", name="CHANGE_ME", manifest="<dir>/frame_manifest.csv",
                                            images="<folder with frames>", fps=5, runs=found)]}, sort_keys=False))


def lonlat_fit(df):
    A = np.c_[df.gps_e, df.gps_n, np.ones(len(df))]
    cx = np.linalg.lstsq(A, df.lon_raw, rcond=None)[0]
    cy = np.linalg.lstsq(A, df.lat_raw, rcond=None)[0]
    return lambda en: np.c_[np.c_[en, np.ones(len(en))] @ cx, np.c_[en, np.ones(len(en))] @ cy]


def tiny_descriptor(path):
    from PIL import Image
    im = np.asarray(Image.open(path).convert("RGB").resize((64, 48)), np.float32) / 255
    g = im.mean(2)
    gy, gx = np.gradient(g)
    mag, ang = np.hypot(gx, gy), np.arctan2(gy, gx) % np.pi
    feats = []
    for cy in range(4):
        for cx in range(4):
            sl = (slice(cy * 12, cy * 12 + 12), slice(cx * 16, cx * 16 + 16))
            h, _ = np.histogram(ang[sl], bins=8, range=(0, np.pi), weights=mag[sl])
            feats.append(h)
            feats.append(im[sl].reshape(-1, 3).mean(0))   # mean colour of the cell
    return np.concatenate(feats)


def build_embeddings(ds_dir, images_dir, files, mode, base):
    if mode == "none":
        return None
    if mode == "tiny":
        X = np.stack([tiny_descriptor(images_dir / f) for f in files]).astype(np.float32)
        name = "tiny-HOG+colour (placeholder)"
    else:
        X = np.load(base / mode).astype(np.float32)
        name = Path(mode).stem
        assert len(X) == len(files), f"{mode}: {len(X)} rows vs {len(files)} frames"
    X = X - X.mean(0)
    X /= np.linalg.norm(X, axis=1, keepdims=True) + 1e-9
    X.tofile(ds_dir / "embeddings.f32")
    return dict(file="embeddings.f32", dim=int(X.shape[1]), name=name)


def run_bundle(ds, ds_dir: Path, base: Path, df, gps_en, outlier, rcfg, to_ll):
    rdir = (base / rcfg["dir"]).resolve()
    poses = M.load_poses(rdir / "camera_poses.txt")
    n = len(df)
    if len(poses) != n:
        print(f"  ! {rcfg['id']}: {len(poses)} poses vs {n} frames - truncating to the shorter", file=sys.stderr)
    m = min(len(poses), n)
    poses, df_, gps, out = poses[:m], df.iloc[:m], gps_en[:m], outlier[:m]
    K = np.loadtxt(rdir / "intrinsic.txt").reshape(-1, 4)[:m]

    cfg = {}
    cpath = rdir / "config_used.yaml"
    if cpath.exists():
        cfg = (yaml.safe_load(cpath.read_text()) or {}).get("Model", {}) or {}
    cs = rcfg.get("chunk_size", cfg.get("chunk_size"))
    ov = rcfg.get("overlap", cfg.get("overlap", 0))
    cs = None if cs in (None, "all", 0) else int(cs)
    ov = int(ov or 0)

    res = M.compute(poses, gps, out, cs, ov, join_offset=int(rcfg.get("join_offset", 0)))
    pg = P.run(res["aligned_en"], res["heading"], gps, out, res["joins"]) if P.available() else None
    if pg is None:
        print("  ! gtsam not importable: pose-graph series skipped (pip install gtsam)", file=sys.stderr)

    out_dir = ds_dir / rcfg["id"]
    out_dir.mkdir(parents=True, exist_ok=True)

    scalars = dict(res["scalars"])
    series = {k: v for k, v in res["series"].items()}
    pgd = None
    if pg:
        scalars.update(pg["scalars"] | {"pg_params": pg["scalars"]["params"]})
        scalars.pop("params", None)
        series.update(pg["series"])
        pgd = dict(held_mask=pg["held_mask"])

    gpu = None
    g = rdir / "gpu_usage.csv"
    if g.exists():
        gdf = pd.read_csv(g)
        gpu = gdf.to_dict("records")
        tot = gdf[gdf.stage == "TOTAL"]
        if len(tot):
            scalars["runtime_s"] = float(tot.time_s.iloc[0])
            scalars["peak_gpu_gb"] = float(tot.peak_gpu_used_gb.iloc[0])

    scene = None
    if rcfg.get("splat") and (rdir / rcfg["splat"]).exists():
        sp = rdir / rcfg["splat"]
        symlink(out_dir / "scene.splat", sp)
        scene = dict(url=f"{rcfg['id']}/scene.splat", n_splat=sp.stat().st_size // 32,
                     mb=round(sp.stat().st_size / 1e6, 1), format="splat")
        scalars["n_splat"] = scene["n_splat"]
    else:
        print(f"  ! {rcfg['id']}: no splat found ({rcfg.get('splat')}); splat panel will show pose track only", file=sys.stderr)

    q = _quats(poses)
    track_ll = to_ll(res["aligned_en"])
    fused_ll = to_ll(pg["fused_en"]) if pg else None
    jdump(dict(
        id=rcfg["id"], label=rcfg.get("label", rcfg["id"]), tag=rcfg.get("tag", rcfg["id"]),
        chunk_size=cs, overlap=ov, scene=scene, align=res["align"],
        pos=np.round(poses[:, :3, 3], 4), quat=np.round(q, 6), K=K, track_ll=np.round(track_ll, 7),
        fused_ll=None if fused_ll is None else np.round(fused_ll, 7),
        aligned_en=np.round(res["aligned_en"], 3), true_bb=np.round(res["true_bb"], 4),
    ), out_dir / "run.json")
    jdump(dict(series=series, scalars=scalars, joins=res["joins"], gpu=gpu, posegraph=pgd), out_dir / "metrics.json")
    print(f"  {rcfg['id']}: ATE rmse {scalars['ate_rmse_m']:.1f} m, joins flagged {scalars['n_joins_flagged']}/{scalars['n_joins']}"
          + (f", held-out fused {scalars['heldout_fused_m']:.1f} m" if pg else ""))
    return dict(id=rcfg["id"], label=rcfg.get("label", rcfg["id"]), path=f"{rcfg['id']}/",
                has_splat=scene is not None, scalars={k: scalars[k] for k in ("ate_rmse_m", "rpe_mean_m", "sim2_scale") if k in scalars})


def _quats(poses):
    """c2w rotation -> quaternion (w,x,y,z)."""
    from scipy.spatial.transform import Rotation
    q = Rotation.from_matrix(poses[:, :3, :3]).as_quat()      # x,y,z,w
    return np.c_[q[:, 3], q[:, :3]]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default="datasets.yaml")
    ap.add_argument("--out", default="data")
    ap.add_argument("--embed", default="tiny", help="tiny | none | path/to/features.npy (N x D, e.g. SALAD/DINOv2)")
    ap.add_argument("--discover", help="folder to scan for run outputs")
    a = ap.parse_args()
    if a.discover:
        return discover(Path(a.discover).expanduser())

    cfgp = Path(a.config).resolve()
    base = cfgp.parent
    cfg = yaml.safe_load(cfgp.read_text())
    out = (base / a.out) if not os.path.isabs(a.out) else Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    index = []
    for ds in cfg["datasets"]:
        print(f"[{ds['id']}]")
        df = pd.read_csv((base / ds["manifest"]))
        if "gps_e" not in df:
            lat0 = df.lat_raw.mean()
            df["gps_e"] = (df.lon_raw - df.lon_raw.iloc[0]) * 111320 * np.cos(np.radians(lat0))
            df["gps_n"] = (df.lat_raw - df.lat_raw.iloc[0]) * 110574
        gps_en = df[["gps_e", "gps_n"]].to_numpy(float)
        outlier = df["gps_outlier"].fillna(False).to_numpy(bool) if "gps_outlier" in df else np.zeros(len(df), bool)
        ds_dir = out / ds["id"]
        ds_dir.mkdir(parents=True, exist_ok=True)
        images = (base / ds["images"]).resolve()
        symlink(ds_dir / "images", images)
        to_ll = lonlat_fit(df)

        t = df.captured_at_ms.to_numpy(float) if "captured_at_ms" in df else np.arange(len(df)) * 1000 / ds.get("fps", 5)
        frames = [dict(i=int(i), id=str(r.image_id), file=r.file, e=round(r.gps_e, 3), n=round(r.gps_n, 3),
                       lon=round(r.lon_raw, 7), lat=round(r.lat_raw, 7), t=round((t[i] - t[0]) / 1000, 3),
                       compass=None if pd.isna(r.compass_raw) else round(r.compass_raw, 2), outlier=bool(outlier[i]))
                  for i, r in enumerate(df.itertuples(index=False))]
        runs = [run_bundle(ds, ds_dir, base, df, gps_en, outlier, r, to_ll) for r in ds["runs"]]
        emb = None
        try:
            emb = build_embeddings(ds_dir, images, df.file.tolist(), a.embed, base)
        except Exception as e:
            print(f"  ! embeddings skipped: {e}", file=sys.stderr)
        jdump(dict(id=ds["id"], name=ds.get("name", ds["id"]), fps=ds.get("fps", 5), n_frames=len(df),
                   image_base=f"data/{ds['id']}/images/", frames=frames, gps_ll=np.c_[df.lon_raw, df.lat_raw],
                   runs=runs, embeddings=emb), ds_dir / "dataset.json")
        index.append(dict(id=ds["id"], name=ds.get("name", ds["id"]), path=f"data/{ds['id']}/dataset.json"))
    jdump(dict(datasets=index), out / "index.json")
    print(f"wrote {out}/index.json")


if __name__ == "__main__":
    main()
