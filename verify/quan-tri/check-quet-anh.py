#!/usr/bin/env python3
"""check-quet-anh.py — checks the picture-scan worker on a TEMP copy of a phieu dir (never the draft data).

  sudo -u web3q /srv/_thu-quet-anh/venv/bin/python -I verify/quan-tri/check-quet-anh.py \
      [--mau /srv/_thu-quet-anh/mau] [--model /srv/_thu-quet-anh/model/model_uint8.onnx]
--mau = folder with the sample pictures (share-*, game-*, trung-*, khong-lien-quan-chu).
Prints "N checks passed" or the failures (exit 1).
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from PIL import Image

HERE = Path(__file__).resolve().parent
WORKER = HERE.parent.parent / "scripts" / "quet-anh" / "quet_anh_worker.py"

ap = argparse.ArgumentParser()
ap.add_argument("--mau", default="/srv/_thu-quet-anh/mau")
ap.add_argument("--model", default="/srv/_thu-quet-anh/model/model_uint8.onnx")
a = ap.parse_args()

passed, failed = 0, []


def check(ok, name):
    global passed
    if ok:
        passed += 1
    else:
        failed.append(name)
        print("FAIL", name)


mau = Path(a.mau)
tmp = Path(tempfile.mkdtemp(prefix="check-quet-anh-"))
try:
    anh = tmp / "chia-se-anh"
    anh.mkdir()
    items, base = [], time.time() - 600
    for i, p in enumerate(sorted(mau.iterdir())):
        if p.suffix.lower() not in (".png", ".jpg", ".jpeg", ".webp"):
            continue
        shutil.copy(p, anh / p.name)
        # earlier pictures first so the "trung-*" copies are scanned after their original
        os.utime(anh / p.name, (base + i, base + i))
        items.append({"id": p.stem, "suKien": "ev-a", "anh": p.name})
    names = {i["id"] for i in items}
    for need in ("share-pc-sang", "share-dt-toi", "share-chat-nhom", "share-dt-sang-jpg", "game-hinh-anh-2",
                 "khong-lien-quan-chu", "trung-cat-vien", "trung-nen-jpeg", "trung-thu-nho"):
        check(need in names, f"sample present: {need}")

    # a big picture with EXIF -> the view copy must be <=1600 px and carry no EXIF
    big = Image.open(anh / "game-hinh-anh-2.png").convert("RGB").resize((2400, 1500))
    ex = Image.Exif()
    ex[0x010F] = "TestCamera"
    big.save(anh / "big-exif.jpg", exif=ex.tobytes())
    items.append({"id": "big-exif", "suKien": "ev-a", "anh": "big-exif.jpg"})
    # same share picture in another event whose keywords never match
    shutil.copy(mau / "share-pc-sang.png", anh / "share-event-b.png")
    items.append({"id": "share-event-b", "suKien": "ev-b", "anh": "share-event-b.png"})
    # corrupt picture and a half-written upload
    (anh / "hong.png").write_bytes(b"this is not a picture")
    items.append({"id": "hong", "suKien": "ev-a", "anh": "hong.png"})
    (anh / "dang-tai.png.part").write_bytes(b"\x89PNG partial")
    (anh / "dang-tai2.jpg.part").write_bytes(b"x")

    (tmp / "chia-se.json").write_text(json.dumps({"items": items}), encoding="utf-8")
    (tmp / "su-kien.json").write_text(json.dumps({"items": [
        {"id": "ev-a", "loai": "anh", "chuKhoa": ["3Q Đại Chiến", "chia sẻ", "share"]},
        {"id": "ev-b", "loai": "anh", "chuKhoa": ["khong-bao-gio-co-chu-nay"]},
    ]}), encoding="utf-8")

    cmd = [sys.executable, "-I", str(WORKER), "--data", str(tmp), "--model", a.model, "--once"]
    t0 = time.time()
    r = subprocess.run(cmd, capture_output=True, text=True, timeout=900)
    print(f"worker pass 1: {time.time() - t0:.0f}s exit={r.returncode}")
    check(r.returncode == 0, "worker exits 0 in --once mode")
    if r.returncode:
        print(r.stdout[-1500:], r.stderr[-1500:])

    quet = tmp / "chia-se-quet"

    def res(i):
        p = quet / f"{i}.json"
        return json.loads(p.read_text(encoding="utf-8")) if p.exists() else None

    for i in sorted(names | {"big-exif", "share-event-b", "hong"}):
        check(res(i) is not None, f"result written: {i}")

    for i in ("share-pc-sang", "share-dt-toi", "share-chat-nhom", "share-dt-sang-jpg",
              "trung-cat-vien", "trung-nen-jpeg", "trung-thu-nho"):
        x = res(i)
        check(bool(x and x.get("chuKhoa")), f"share picture has keywords: {i}")
    for i in sorted(n for n in names if n.startswith("game-") or n == "khong-lien-quan-chu"):
        x = res(i)
        check(bool(x) and x.get("chuKhoa") == [], f"no keywords: {i} -> {x and x.get('chuKhoa')}")
    x = res("share-event-b")
    check(bool(x) and x.get("chuKhoa") == [], "keywords come from the picture's own event (ev-b)")

    pc = res("share-pc-sang")
    for i in ("trung-cat-vien", "trung-nen-jpeg", "trung-thu-nho"):
        check(pc is not None and "share-pc-sang" in (res(i) or {}).get("trungVoi", []), f"{i} lists share-pc-sang in trungVoi")
    check(res("game-hinh-anh-2") and res("game-hinh-anh-2")["trungVoi"] == [], "unrelated picture is not a duplicate")

    for i in sorted(names | {"big-exif", "share-event-b"}):
        x = res(i)
        check(bool(x) and isinstance(x.get("nsfw"), float) and x["nsfw"] < 0.5, f"nsfw < 0.5: {i} ({x and x.get('nsfw')})")
        check(bool(x) and x.get("luc", "").endswith("+07:00"), f"luc has +07:00: {i}")

    for i in ("share-pc-sang", "big-exif", "game-hinh-anh-1"):
        x = res(i)
        v = quet / f"{i}.xem.webp"
        check(bool(x) and x.get("xem") == f"{i}.xem.webp" and v.exists(), f"view webp exists: {i}")
        if v.exists():
            im = Image.open(v)
            check(im.format == "WEBP" and max(im.size) <= 1600, f"view <=1600px: {i} {im.size}")
            check(len(im.getexif()) == 0 and "exif" not in im.info, f"view has no EXIF: {i}")
    check(Image.open(quet / "big-exif.xem.webp").size == (1600, 1000), "big picture scaled to 1600 wide")

    bad = res("hong")
    check(bool(bad) and bool(bad.get("loi")) and bad.get("xem") is None and bad.get("nsfw") is None, "corrupt file yields loi")
    check(not any(quet.glob("dang-tai*")), ".part files ignored")
    check(not any(p.name.endswith(".tmp") for p in quet.iterdir()), "no temp files left")

    # second pass: nothing pending, results untouched; fresh process rebuilds the duplicate index
    before = {p.name: p.stat().st_mtime_ns for p in quet.iterdir()}
    shutil.copy(mau / "trung-thu-nho.png", anh / "zz-late.png")
    items.append({"id": "zz-late", "suKien": "ev-a", "anh": "zz-late.png"})
    (tmp / "chia-se.json").write_text(json.dumps({"items": items}), encoding="utf-8")
    r2 = subprocess.run(cmd, capture_output=True, text=True, timeout=900)
    check(r2.returncode == 0, "second pass exits 0")
    check(all((quet / n).stat().st_mtime_ns == t for n, t in before.items()), "second pass leaves old results untouched")
    late = res("zz-late")
    check(bool(late) and "share-pc-sang" in late["trungVoi"], "index rebuilt from disk: late copy matches share-pc-sang")
finally:
    shutil.rmtree(tmp, ignore_errors=True)

if failed:
    print(f"{len(failed)} FAILED, {passed} passed")
    sys.exit(1)
print(f"{passed} checks passed")
