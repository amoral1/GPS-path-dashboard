"""Build the static GitHub Pages site into docs/ from web/ + data/ (run `python -m prep.prepare` first).

    python tools/build_site.py [--part-mb 64] [--no-images]

GitHub rejects files over 100 MB, so every .splat is cut into parts of --part-mb; run.json gets a
`scene.parts` list and the viewer joins them in the browser.  Symlinks in data/ are resolved to real copies.
docs/ is regenerated from scratch each time (parts are skipped if their size is unchanged).
"""
import argparse, json, shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REDIRECT = """<!doctype html><meta charset="utf-8"><title>Route reconstruction dashboard</title>
<meta http-equiv="refresh" content="0; url=web/"><a href="web/">Open the dashboard</a>
"""


def walk(d: Path):
    """rglob that also follows symlinked folders (data/<id>/images is one)."""
    for c in d.iterdir():
        yield c
        if c.is_dir():
            yield from walk(c)


def split_file(src: Path, dst: Path, part_bytes: int) -> list[str]:
    """Write dst.part0, dst.part1, … (each ≤ part_bytes, boundaries on 32-byte splat records); return their names."""
    part_bytes -= part_bytes % 32
    names, i = [], 0
    with open(src, "rb") as f:
        while True:
            buf = f.read(part_bytes)
            if not buf:
                break
            name = f"{dst.name}.part{i}"
            (dst.parent / name).write_bytes(buf)
            names.append(name); i += 1
    return names


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--part-mb", type=int, default=64)
    ap.add_argument("--no-images", action="store_true", help="leave the frame photos out of the site")
    a = ap.parse_args()
    out = ROOT / "docs"
    if out.exists():
        shutil.rmtree(out)
    shutil.copytree(ROOT / "web", out / "web")
    (out / "index.html").write_text(REDIRECT)
    (out / ".nojekyll").write_text("")

    src_data = ROOT / "data"
    assert src_data.exists(), "no data/ - run: python -m prep.prepare"
    for p in sorted(walk(src_data)):
        rel = p.relative_to(src_data)
        if p.name == ".DS_Store":
            continue
        if a.no_images and "images" in rel.parts:
            continue
        dst = out / "data" / rel
        if p.is_dir():
            dst.mkdir(parents=True, exist_ok=True); continue
        dst.parent.mkdir(parents=True, exist_ok=True)
        if p.suffix == ".splat":
            parts = split_file(p.resolve(), dst, a.part_mb * 1_000_000)
            rj = dst.parent / "run.json"
            run = json.loads((p.parent / "run.json").read_text())
            run["scene"]["parts"] = [f"{p.parent.name}/{n}" for n in parts]
            rj.write_text(json.dumps(run, separators=(",", ":")))
            print(f"  {rel}: {len(parts)} parts")
        elif p.name == "run.json" and (p.parent / "scene.splat").exists():
            continue                          # written above with the parts list
        else:
            shutil.copy2(p.resolve(), dst)

    tot = sum(f.stat().st_size for f in out.rglob("*") if f.is_file())
    big = max((f.stat().st_size for f in out.rglob("*") if f.is_file()), default=0)
    print(f"docs/: {tot / 1e6:.0f} MB, largest file {big / 1e6:.1f} MB (GitHub limit: 100 MB per file, ~1 GB per site)")
    assert big < 100_000_000


if __name__ == "__main__":
    main()
