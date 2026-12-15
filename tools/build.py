#!/usr/bin/env python3
"""Build store packages from the same sources.

    python3 tools/build.py            -> dist/chrome, dist/firefox, dist/lantern-<v>-{chrome,firefox}.zip
    python3 tools/build.py --test URL -> dist/test: Chrome build with host access to URL, for e2e tests

Chrome uses a service worker and ignores browser_specific_settings; Firefox uses an event
page (background.scripts). Each build keeps only the keys its browser understands.
"""
import argparse
import json
import shutil
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / "dist"


def copy_tree(dst: Path) -> None:
    if dst.exists():
        shutil.rmtree(dst)
    shutil.copytree(ROOT / "src", dst / "src")
    for f in ("LICENSE", "PRIVACY.md"):
        if (ROOT / f).exists():
            shutil.copy(ROOT / f, dst / f)


def manifest() -> dict:
    return json.loads((ROOT / "manifest.json").read_text())


def write_manifest(dst: Path, m: dict) -> None:
    (dst / "manifest.json").write_text(json.dumps(m, indent=2, ensure_ascii=False) + "\n")


def zip_dir(src: Path, out: Path) -> None:
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for p in sorted(src.rglob("*")):
            if p.is_file():
                z.write(p, p.relative_to(src).as_posix())


def build_chrome(extra_hosts=None) -> Path:
    dst = DIST / ("test" if extra_hosts else "chrome")
    copy_tree(dst)
    m = manifest()
    m["background"] = {"service_worker": m["background"]["service_worker"]}
    m.pop("browser_specific_settings", None)
    m["minimum_chrome_version"] = "116"
    if extra_hosts:
        m["host_permissions"] = extra_hosts
    write_manifest(dst, m)
    return dst


def build_firefox() -> Path:
    dst = DIST / "firefox"
    copy_tree(dst)
    m = manifest()
    m["background"] = {"scripts": m["background"]["scripts"]}
    write_manifest(dst, m)
    return dst


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--test", metavar="URL", help="build dist/test with host access to URL")
    a = ap.parse_args()
    DIST.mkdir(exist_ok=True)
    if a.test:
        origin = a.test.rstrip("/")
        print(build_chrome([f"{origin}/*"]))
        return
    v = manifest()["version"]
    c = build_chrome()
    f = build_firefox()
    zip_dir(c, DIST / f"lantern-{v}-chrome.zip")
    zip_dir(f, DIST / f"lantern-{v}-firefox.zip")
    print(f"built {c}, {f} and the store zips in {DIST}")


if __name__ == "__main__":
    main()
