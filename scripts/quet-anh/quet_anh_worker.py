"""quet_anh_worker.py — picture-scan worker for the "Quà chia sẻ" review queue.

Watches <data>/chia-se-anh/ and, for every picture that has no <data>/chia-se-quet/<id>.json yet, writes
  chia-se-quet/<id>.json      {phash, nsfw, chuKhoa, trungVoi, xem, luc, loi?}
  chia-se-quet/<id>.xem.webp  review copy (<=1600 px, EXIF dropped)
The scan only labels pictures for the human reviewer; nothing is rejected here. The Node server never
runs this code and only reads the results; this worker only reads chia-se.json / su-kien.json.

Run (needs tesseract-ocr + tesseract-ocr-vie installed, and a venv with requirements.txt):
  python -I quet_anh_worker.py --data /srv/.../games/3qdc/phieu-be-ngoan --model /path/model_uint8.onnx
  add --once to scan what is pending and exit; --interval N = seconds between rounds (default 5).
Model: AdamCodd/vit-base-nsfw-detector, onnx/model_uint8.onnx (the int8 file fails with ConvInteger).
"""
import argparse
import json
import os
import subprocess
import sys
import tempfile
import time
import unicodedata
from datetime import datetime, timedelta, timezone
from pathlib import Path

import imagehash
import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps

SIZE = 384                 # model input (mean = std = 0.5)
OCR_MIN_W = 1000           # Tesseract misses small text: enlarge to at least this width
OCR_MAX_W = 2600           # ...and shrink huge screenshots so OCR stays fast
XEM_MAX = 1600             # longest side of the review copy
XEM_QUALITY = 82
DUP_DISTANCE = 10          # pHash Hamming distance <= this => same picture
PIC_EXT = {".jpg", ".jpeg", ".png", ".webp"}
DEFAULT_EVENT = "qua-chia-se"
DEFAULT_KEYWORDS = ["3q dai chien", "3qdc", "dai chien", "chia se", "share"]
TZ = timezone(timedelta(hours=7))


def log(msg):
    print(f"{datetime.now(TZ).isoformat(timespec='seconds')} {msg}", flush=True)


def fold(text):
    """lowercase, no Vietnamese marks (đ -> d), single spaces: "Đã chia sẻ" matches "da chia se"."""
    t = unicodedata.normalize("NFD", str(text).lower()).replace("đ", "d")
    t = "".join(c for c in t if unicodedata.category(c) != "Mn")
    return " ".join(t.split())


def read_json(path):
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def write_atomic(path, data):
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_bytes(data)
    os.replace(tmp, path)


class Scanner:
    def __init__(self, data_dir, model_path):
        self.data = Path(data_dir)
        self.anh = self.data / "chia-se-anh"
        self.quet = self.data / "chia-se-quet"
        self.quet.mkdir(parents=True, exist_ok=True)
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = 2  # leave the other cores to the web server
        self.session = ort.InferenceSession(str(model_path), opts, providers=["CPUExecutionProvider"])
        self.input_name = self.session.get_inputs()[0].name
        self.hashes = {}  # id -> ImageHash of every scanned picture
        for p in self.quet.glob("*.json"):
            r = read_json(p)
            if isinstance(r, dict) and r.get("phash"):
                try:
                    self.hashes[p.stem] = imagehash.hex_to_hash(r["phash"])
                except ValueError:
                    pass

    # ---- settings -------------------------------------------------------------------------------
    def event_of(self, pic_id):
        data = read_json(self.data / "chia-se.json")
        for it in (data or {}).get("items", []) if isinstance(data, dict) else []:
            if isinstance(it, dict) and it.get("id") == pic_id:
                return it.get("suKien") or DEFAULT_EVENT
        return None

    def keywords_for(self, event_id):
        raw = None
        sk = read_json(self.data / "su-kien.json")
        for ev in (sk or {}).get("items", []) if isinstance(sk, dict) else []:
            if isinstance(ev, dict) and ev.get("id") == event_id and ev.get("chuKhoa"):
                raw = ev["chuKhoa"]
                break
        if not raw:
            cd = read_json(self.data / "chia-se-cai-dat.json")
            if isinstance(cd, dict):
                node = cd.get(event_id) if isinstance(cd.get(event_id), dict) else cd  # nested, else flat
                raw = node.get("chuKhoa")
        if not isinstance(raw, list) or not raw:
            raw = DEFAULT_KEYWORDS
        out = [fold(k) for k in raw if isinstance(k, str) and fold(k)]
        return out or [fold(k) for k in DEFAULT_KEYWORDS]

    # ---- checks ---------------------------------------------------------------------------------
    def nsfw(self, img):
        x = img.convert("RGB").resize((SIZE, SIZE), Image.BICUBIC)
        a = ((np.asarray(x, dtype=np.float32) / 255.0 - 0.5) / 0.5).transpose(2, 0, 1)[None, ...]
        logits = self.session.run(None, {self.input_name: a})[0][0]
        e = np.exp(logits - logits.max())
        return float((e / e.sum())[1])

    @staticmethod
    def ocr(img):
        g = img.convert("L")
        if g.width < OCR_MIN_W or g.width > OCR_MAX_W:
            k = (OCR_MIN_W if g.width < OCR_MIN_W else OCR_MAX_W) / g.width
            g = g.resize((max(1, round(g.width * k)), max(1, round(g.height * k))), Image.LANCZOS)
        with tempfile.TemporaryDirectory() as d:
            f = os.path.join(d, "o.png")
            g.save(f)
            r = subprocess.run(["tesseract", f, "-", "-l", "vie+eng", "--psm", "3"],
                               capture_output=True, timeout=90)
        return r.stdout.decode("utf-8", "replace")

    # ---- one picture ----------------------------------------------------------------------------
    def scan(self, path):
        pic_id = path.stem
        result = {"phash": None, "nsfw": None, "chuKhoa": [], "trungVoi": [], "xem": None,
                  "luc": datetime.now(TZ).isoformat(timespec="seconds")}
        try:
            with Image.open(path) as im:
                im.load()
                img = ImageOps.exif_transpose(im)
                rgb = img.convert("RGB")
            h = imagehash.phash(rgb)
            result["phash"] = str(h)
            result["nsfw"] = round(self.nsfw(rgb), 4)
            text = fold(self.ocr(rgb))
            kws = self.keywords_for(self.event_of(pic_id) or DEFAULT_EVENT)
            result["chuKhoa"] = [k for k in kws if k in text]
            result["trungVoi"] = sorted(i for i, o in self.hashes.items() if i != pic_id and h - o <= DUP_DISTANCE)
            small = rgb.copy()
            small.thumbnail((XEM_MAX, XEM_MAX), Image.LANCZOS)
            xem = self.quet / f"{pic_id}.xem.webp"
            tmp = xem.with_name(xem.name + ".tmp")
            small.save(tmp, format="WEBP", quality=XEM_QUALITY)  # no exif= argument => EXIF dropped
            os.replace(tmp, xem)
            result["xem"] = xem.name
            self.hashes[pic_id] = h
        except Exception as e:  # a broken picture must never stop the loop
            result["loi"] = f"{type(e).__name__}: {e}"[:200]
        write_atomic(self.quet / f"{pic_id}.json", json.dumps(result, ensure_ascii=False).encode("utf-8"))
        return result

    def pending(self, once):
        if not self.anh.is_dir():
            return []
        out = []
        for p in self.anh.iterdir():
            if p.suffix.lower() not in PIC_EXT or p.name.endswith(".part") or not p.is_file():
                continue
            if (self.quet / f"{p.stem}.json").exists():
                continue
            out.append((p.stat().st_mtime, p))
        out.sort()
        now = time.time()
        res = []
        for mt, p in out:
            # a picture renamed into place a moment before its chia-se.json entry is saved: wait briefly
            if not once and now - mt < 30 and self.event_of(p.stem) is None:
                continue
            res.append(p)
        return res

    def round(self, once=False):
        n = 0
        for p in self.pending(once):
            t0 = time.time()
            r = self.scan(p)
            n += 1
            if "loi" in r:
                log(f"{p.stem} LOI {r['loi']}")
            else:
                log(f"{p.stem} nsfw={r['nsfw']} chuKhoa={r['chuKhoa']} trung={r['trungVoi']} {round((time.time() - t0) * 1000)}ms")
        return n


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--data", required=True, help="phieu-be-ngoan data dir")
    ap.add_argument("--model", required=True, help="model_uint8.onnx")
    ap.add_argument("--once", action="store_true", help="scan pending pictures then exit")
    ap.add_argument("--interval", type=float, default=5.0, help="seconds between rounds")
    a = ap.parse_args()
    if not os.path.isfile(a.model):
        log(f"model not found: {a.model}")
        return 2
    if not os.path.isdir(a.data):
        log(f"data dir not found: {a.data}")
        return 2
    sc = Scanner(a.data, a.model)
    log(f"start data={a.data} known={len(sc.hashes)}")
    while True:
        try:
            n = sc.round(a.once)
        except Exception as e:  # e.g. disk hiccup: log and try again next round
            n = 0
            log(f"round failed: {type(e).__name__}: {e}")
        if a.once:
            log(f"done scanned={n}")
            return 0
        time.sleep(a.interval)


if __name__ == "__main__":
    sys.exit(main())
