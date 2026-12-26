#!/usr/bin/env python3
"""
Genera las referencias cruzadas por capítulo a partir de la Treasury of Scripture Knowledge
(dominio público), empaquetada como JSON en j0sue-dev/Comentarios (es/tsk/tsk.json.xz).

Salida:
  public/data/crossrefs/{bookFile}_{chapter}.json
      { "<verseNumber>": [ { "bookFile": "43", "chapter": 3, "verse": 16, "label": "Juan 3:16" } ] }

Uso: python3 utils/build-crossrefs.py
"""
import json
import lzma
import os
import re
import shutil
import sys
import urllib.request
from collections import defaultdict
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
ROOT = SCRIPT_DIR.parent
RV_DIR = ROOT / "public" / "data" / "rv1909" / "spa"
OUT_DIR = ROOT / "public" / "data" / "crossrefs"
CACHE = SCRIPT_DIR / ".cache" / "tsk.json.xz"
TSK_URL = "https://raw.githubusercontent.com/j0sue-dev/Comentarios/main/es/tsk/tsk.json.xz"
MAX_PER_VERSE = 16
REF_RE = re.compile(r"\[\[ref:(\d+):(\d+):(\d+):(\d+):(\d+)\]\]")


def download(url: str, dest: Path, timeout: int = 120) -> Path:
    if dest.exists() and dest.stat().st_size > 0:
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_name(dest.name + ".part")
    req = urllib.request.Request(url, headers={"User-Agent": "StudySuite-BBS-crossrefs/1.0"})
    with urllib.request.urlopen(req, timeout=timeout) as resp, open(tmp, "wb") as fh:
        shutil.copyfileobj(resp, fh)
    tmp.replace(dest)
    return dest


def main() -> None:
    if not RV_DIR.exists():
        sys.exit(f"Falta {RV_DIR}")
    books = json.loads((RV_DIR / "index.json").read_text(encoding="utf-8"))
    book_by_file = {b["file"]: b for b in books}
    book_names = {int(b["file"]): b["bookName"] for b in books}
    valid_chapters = {int(b["file"]): set(int(c) for c in b["chapters"]) for b in books}
    last_verse = {}
    for b in books:
        for ch in b["chapters"]:
            p = RV_DIR / "chapters" / f"{b['file']}_{ch}.json"
            try:
                segs = json.loads(p.read_text(encoding="utf-8"))
            except FileNotFoundError:
                continue
            nums = [int(s.get("number") or 0) for s in segs if isinstance(s, dict)]
            last_verse[(b["file"], int(ch))] = max(nums) if nums else len(segs)

    src = download(TSK_URL, CACHE)
    with lzma.open(src, "rt", encoding="utf-8") as fh:
        payload = json.loads(fh.read())
    rows = payload.get("$r") if isinstance(payload, dict) else None
    if not isinstance(rows, list):
        sys.exit("Formato TSK inesperado: falta $r")

    data = defaultdict(lambda: defaultdict(list))  # (bookFile, chapter) -> verse -> refs
    seen = defaultdict(set)
    for row in rows:
        if not isinstance(row, list) or len(row) < 5:
            continue
        try:
            book, chapter, v1, v2 = int(row[0]), int(row[1]), int(row[2]), int(row[3])
        except Exception:  # noqa: BLE001
            continue
        book_file = f"{book:02d}"
        if book_file not in book_by_file or chapter not in valid_chapters.get(book, set()):
            continue
        last = last_verse.get((book_file, chapter), 0)
        if not last:
            continue
        v1 = max(1, min(v1, last))
        v2 = max(v1, min(v2, last))
        refs = []
        for blk in row[4] or []:
            if not isinstance(blk, list) or len(blk) < 2 or blk[0] != "p":
                continue
            for m in REF_RE.finditer(str(blk[1])):
                tb, tc, tv = int(m.group(1)), int(m.group(2)), int(m.group(3))
                t_file = f"{tb:02d}"
                if t_file not in book_by_file or tc not in valid_chapters.get(tb, set()):
                    continue
                t_last = last_verse.get((t_file, tc), 0)
                if tv < 1 or (t_last and tv > t_last):
                    continue
                refs.append((tb, t_file, tc, tv))
        if not refs:
            continue
        for v in range(v1, v2 + 1):
            bucket = data[(book_file, chapter)][v]
            for tb, t_file, tc, tv in refs:
                if t_file == book_file and tc == chapter and tv == v:
                    continue  # no autorreferencia
                if len(bucket) >= MAX_PER_VERSE:
                    break
                tkey = (t_file, tc, tv)
                if tkey in seen[(book_file, chapter, v)]:
                    continue
                seen[(book_file, chapter, v)].add(tkey)
                bucket.append(
                    {
                        "bookFile": t_file,
                        "chapter": tc,
                        "verse": tv,
                        "label": f"{book_names[tb]} {tc}:{tv}",
                    }
                )

    if OUT_DIR.exists():
        shutil.rmtree(OUT_DIR)
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    total_files = 0
    total_refs = 0
    for (book_file, chapter), verses in sorted(data.items()):
        out = {str(v): refs for v, refs in sorted(verses.items()) if refs}
        if not out:
            continue
        dest = OUT_DIR / f"{book_file}_{chapter}.json"
        dest.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        total_files += 1
        total_refs += sum(len(v) for v in out.values())
    print(f"Referencias cruzadas: {total_files} capítulos, {total_refs} enlaces (máx. {MAX_PER_VERSE}/versículo)")


if __name__ == "__main__":
    main()
