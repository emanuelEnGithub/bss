#!/usr/bin/env python3
"""
Genera los comentarios históricos por temporadas para Study Suite / BBS.

Fuentes (en orden de prioridad):
  1. Logia (logia.faith/open-data, CC0 1.0): logia-en.csv, 78.163 excerpts de 35 autores.
     Metadatos de obras: github.com/jdegreef/logia (library/works/*.json).
  2. rust-sword-modules (github.com/garridolecca/rust-sword-modules): módulos JSON.gz
     por libro; textos en dominio público, indexado CC0. Módulos usados:
     jfb, barnes-notes, keil-delitzsch, catena-aurea, geneva-notes.
  3. bibliaco-dados (github.com/joathanmf/bibliaco-dados, release classicos-en-2026-10-19,
     dominio público): obra adam-clarke (Adam Clarke).
  4. Contemporáneo / Acceso Abierto: sin fuente clara todavía; la temporada se genera
     vacía con "pending": true ("En preparación").

Salida:
  public/data/commentaries/index.json
      temporadas, autores disponibles, libros/capítulos cubiertos por temporada
  public/data/commentaries/{era}/{bookFile}/{chapter}.json
      { era, book, chapter, entries: [{ era, author, work, ref, from, to, html }] }
      El Markdown/HTML de cada comentario se pre-renderiza a HTML en este script.

Uso:
  python3 utils/build-commentaries.py
Las fuentes se descargan a /tmp/comm-src (o COMM_SRC) si no están; se reutilizan si ya existen.
"""
import concurrent.futures
import csv
import gzip
import html as htmlmod
import json
import os
import re
import shutil
import sys
import time
import urllib.request
from collections import defaultdict
from pathlib import Path

csv.field_size_limit(sys.maxsize)

SCRIPT_DIR = Path(__file__).resolve().parent
ROOT = SCRIPT_DIR.parent
RV_DIR = ROOT / "public" / "data" / "rv1909" / "spa"
OUT_DIR = ROOT / "public" / "data" / "commentaries"
SRC = Path(os.environ.get("COMM_SRC", "/tmp/comm-src"))

LOGIA_CSV_URL = "https://logia.faith/downloads/logia-en.csv"
LOGIA_WORKS_API = "https://api.github.com/repos/jdegreef/logia/contents/library/works?ref=main"
LOGIA_WORKS_RAW = "https://raw.githubusercontent.com/jdegreef/logia/main/library/works/"
SWORD_RAW = "https://raw.githubusercontent.com/garridolecca/rust-sword-modules/main/"
BIBL_RELEASE = "https://github.com/joathanmf/bibliaco-dados/releases/download/classicos-en-2026-10-19/"

# Temporadas en orden de la UI.
ERAS = [
    ("patristic", "Padres de la Iglesia"),
    ("medieval", "Edad Media"),
    ("reformation", "Reforma"),
    ("enlightenment", "Ilustración / Post-Reforma"),
    ("modern", "Modernos"),
    ("contemporary", "Contemporáneo / Acceso Abierto"),
]
ERA_IDS = [e[0] for e in ERAS]

# Códigos USFM en orden de los archivos 01..66 de RV1909 (igual que utils/build-interlinear-data.mjs).
USFM_CODES = [
    "GEN", "EXO", "LEV", "NUM", "DEU", "JOS", "JDG", "RUT", "1SA", "2SA", "1KI", "2KI",
    "1CH", "2CH", "EZR", "NEH", "EST", "JOB", "PSA", "PRO", "ECC", "SNG", "ISA", "JER",
    "LAM", "EZK", "DAN", "HOS", "JOL", "AMO", "OBA", "JON", "MIC", "NAM", "HAB", "ZEP",
    "HAG", "ZEC", "MAL", "MAT", "MRK", "LUK", "JHN", "ACT", "ROM", "1CO", "2CO", "GAL",
    "EPH", "PHP", "COL", "1TH", "2TH", "1TI", "2TI", "TIT", "PHM", "HEB", "JAS", "1PE",
    "2PE", "1JN", "2JN", "3JN", "JUD", "REV",
]
USFM_TO_FILE = {code: f"{i + 1:02d}" for i, code in enumerate(USFM_CODES)}

# Autor de Logia → (nombre en español para la UI, temporada, fechas)
LOGIA_AUTHORS = {
    "aquinas": ("Tomás de Aquino", "medieval", "1225-1274"),
    "augustine": ("Agustín de Hipona", "patristic", "354-430"),
    "basil": ("Basilio de Cesarea", "patristic", "c. 330-379"),
    "bellarmine": ("Roberto Belarmino", "reformation", "1542-1621"),
    "bengel": ("Johann Albrecht Bengel", "enlightenment", "1687-1752"),
    "bernard": ("Bernardo de Claraval", "medieval", "1090-1153"),
    "bridges": ("Charles Bridges", "modern", "1794-1869"),
    "brown": ("David Brown", "modern", "1803-1897"),
    "browne": ("Simon Browne", "enlightenment", "1680-1732"),
    "calvin": ("Juan Calvino", "reformation", "1509-1564"),
    "chrysostom": ("Juan Crisóstomo", "patristic", "c. 347-407"),
    "cyril": ("Cirilo de Alejandría", "patristic", "c. 376-444"),
    "delitzsch": ("Franz Delitzsch", "modern", "1813-1890"),
    "evans": ("John Evans", "enlightenment", "1680-1730"),
    "fausset": ("A. R. Fausset", "modern", "1821-1910"),
    "godet": ("Frédéric Louis Godet", "modern", "1812-1900"),
    "gregory": ("Gregorio Magno", "patristic", "c. 540-604"),
    "harris": ("William Harris", "enlightenment", "1675-1740"),
    "haydock": ("George Leo Haydock", "modern", "1774-1849"),
    "henry": ("Matthew Henry", "enlightenment", "1662-1714"),
    "hodge": ("Charles Hodge", "modern", "1797-1878"),
    "jamieson": ("Robert Jamieson", "modern", "1802-1880"),
    "keil": ("C. F. Keil", "modern", "1807-1888"),
    "lapide": ("Cornelio a Lapide", "reformation", "1567-1637"),
    "luther": ("Martín Lutero", "reformation", "1483-1546"),
    "origen": ("Orígenes", "patristic", "c. 185-c. 253"),
    "reynolds": ("John Reynolds", "enlightenment", "1668-1727"),
    "rosewell": ("Samuel Rosewell", "enlightenment", "1679-1722"),
    "rossetti": ("Christina G. Rossetti", "modern", "1830-1894"),
    "ryle": ("J. C. Ryle", "modern", "1816-1900"),
    "spurgeon": ("C. H. Spurgeon", "modern", "1834-1892"),
    "tong": ("William Tong", "enlightenment", "1662-1727"),
    "victorinus": ("Victorino de Pettau", "patristic", "d. c. 304"),
    "wesley": ("John Wesley", "enlightenment", "1703-1791"),
    "westcott": ("B. F. Westcott", "modern", "1825-1901"),
}

# Módulos de rust-sword-modules incluidos (abbr → autor/temporada/obra en español).
SWORD_MODULES = {
    "jfb": {
        "author": "Robert Jamieson, A. R. Fausset y David Brown",
        "era": "modern",
        "work": "Comentario crítico y explicativo de toda la Biblia (JFB)",
    },
    "barnes-notes": {
        "author": "Albert Barnes",
        "era": "modern",
        "work": "Notas sobre el Nuevo Testamento",
    },
    "keil-delitzsch": {
        "author": "C. F. Keil y Franz Delitzsch",
        "era": "modern",
        "work": "Comentario del Antiguo Testamento",
    },
    "catena-aurea": {
        "author": "Tomás de Aquino (Catena Aurea)",
        "era": "medieval",
        "work": "Catena Aurea: los Evangelios según los Padres",
    },
    "geneva-notes": {
        "author": "Beza, Tomson, Junio y los traductores de Ginebra",
        "era": "reformation",
        "work": "Notas de la Biblia de Ginebra (1599)",
    },
}

# Obras de bibliaco-dados incluidas (id → autor/temporada/obra en español).
BIBL_WORKS = {
    "adam-clarke": {
        "author": "Adam Clarke",
        "era": "enlightenment",
        "work": "Comentario y notas críticas de la Santa Biblia",
    },
}

SOURCES = [
    {"id": "logia", "name": "Logia open data", "url": "https://logia.faith/open-data", "license": "CC0 1.0"},
    {
        "id": "rust-sword-modules",
        "name": "rust-sword-modules",
        "url": "https://github.com/garridolecca/rust-sword-modules",
        "license": "Textos en dominio público; indexado CC0 1.0",
    },
    {
        "id": "bibliaco-dados",
        "name": "bibliaco-dados (clássicos en inglés, 2026-10-19)",
        "url": "https://github.com/joathanmf/bibliaco-dados",
        "license": "Dominio público",
    },
]


# ---------------------------------------------------------------------------
# Descargas con caché
# ---------------------------------------------------------------------------

def download(url: str, dest: Path, timeout: int = 120) -> Path:
    if dest.exists() and dest.stat().st_size > 0:
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_name(dest.name + ".part")
    req = urllib.request.Request(url, headers={"User-Agent": "StudySuite-BBS-commentaries/1.0"})
    with urllib.request.urlopen(req, timeout=timeout) as resp, open(tmp, "wb") as fh:
        shutil.copyfileobj(resp, fh)
    tmp.replace(dest)
    return dest


def download_many(jobs, workers: int = 8):
    """jobs: lista de (url, Path). Descarga en paralelo los que falten."""
    todo = [(u, d) for u, d in jobs if not (d.exists() and d.stat().st_size > 0)]
    if not todo:
        return
    print(f"Descargando {len(todo)} archivos…")

    def one(job):
        url, dest = job
        try:
            download(url, dest, timeout=60)
            return None
        except Exception as exc:  # noqa: BLE001
            return f"{url}: {exc}"

    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
        for res in pool.map(one, todo):
            if res:
                print("  AVISO fallo de descarga:", res)


# ---------------------------------------------------------------------------
# Markdown mínimo → HTML y saneado
# ---------------------------------------------------------------------------

INLINE_CODE_RE = re.compile(r"`([^`]+)`")
LINK_RE = re.compile(r"\[([^\]]+)\]\((https?://[^)\s]+)\)")
BOLD_RE = re.compile(r"\*\*(.+?)\*\*")
ITALIC_RE = re.compile(r"(?<!\*)\*(?!\s)(.+?)(?<!\s)\*(?!\*)")
HEADING_RE = re.compile(r"^(#{1,6})\s+(.*)$")
UL_RE = re.compile(r"^\s*[-*+]\s+")
OL_RE = re.compile(r"^\s*\d+[.)]\s+")


def inline_md(s: str) -> str:
    """s ya viene escapado para HTML."""
    s = INLINE_CODE_RE.sub(lambda m: "<code>" + m.group(1) + "</code>", s)
    s = LINK_RE.sub(
        lambda m: '<a href="' + m.group(2) + '" target="_blank" rel="noopener noreferrer">' + m.group(1) + "</a>",
        s,
    )
    s = BOLD_RE.sub(lambda m: "<strong>" + m.group(1) + "</strong>", s)
    s = ITALIC_RE.sub(lambda m: "<em>" + m.group(1) + "</em>", s)
    return s


def md_to_html(text: str) -> str:
    """Conversor Markdown mínimo (párrafos, énfasis, listas, citas, código, enlaces)."""
    text = str(text or "").replace("\r\n", "\n").replace("\r", "\n").strip()
    if not text:
        return ""
    text = htmlmod.escape(text, quote=False)
    lines = text.split("\n")
    out = []
    i = 0
    n = len(lines)
    while i < n:
        line = lines[i]
        if not line.strip():
            i += 1
            continue
        stripped = line.strip()
        if stripped.startswith("```"):
            i += 1
            buf = []
            while i < n and not lines[i].strip().startswith("```"):
                buf.append(lines[i])
                i += 1
            i += 1
            out.append("<pre><code>" + "\n".join(buf) + "</code></pre>")
            continue
        m = HEADING_RE.match(line)
        if m:
            lvl = min(len(m.group(1)) + 3, 6)  # # → h4 (h1/h2 están reservados a temporada/autor)
            out.append(f"<h{lvl}>" + inline_md(m.group(2).strip()) + f"</h{lvl}>")
            i += 1
            continue
        if line.lstrip().startswith(">"):
            buf = []
            while i < n and lines[i].lstrip().startswith(">"):
                buf.append(re.sub(r"^\s*>\s?", "", lines[i]))
                i += 1
            paras = [p.strip() for p in "\n".join(buf).split("\n\n") if p.strip()]
            inner = "".join("<p>" + inline_md(p).replace("\n", "<br>") + "</p>" for p in paras)
            out.append("<blockquote>" + inner + "</blockquote>")
            continue
        if UL_RE.match(line):
            items = []
            while i < n and UL_RE.match(lines[i]):
                items.append(UL_RE.sub("", lines[i]).strip())
                i += 1
            out.append("<ul>" + "".join("<li>" + inline_md(x) + "</li>" for x in items) + "</ul>")
            continue
        if OL_RE.match(line):
            items = []
            while i < n and OL_RE.match(lines[i]):
                items.append(OL_RE.sub("", lines[i]).strip())
                i += 1
            out.append("<ol>" + "".join("<li>" + inline_md(x) + "</li>" for x in items) + "</ol>")
            continue
        # Párrafo: líneas consecutivas que no abren otro bloque.
        buf = []
        while i < n:
            ln = lines[i]
            if (
                not ln.strip()
                or HEADING_RE.match(ln)
                or ln.lstrip().startswith(">")
                or UL_RE.match(ln)
                or OL_RE.match(ln)
                or ln.strip().startswith("```")
            ):
                break
            buf.append(ln.strip())
            i += 1
        if buf:
            out.append("<p>" + inline_md("\n".join(buf)).replace("\n", "<br>") + "</p>")
    return "\n".join(out)


def render_markdown(text: str, heading: str = "") -> str:
    body = md_to_html(text)
    head = ""
    if heading and heading.strip():
        head = '<h3 class="comm-entry-heading">' + inline_md(htmlmod.escape(heading.strip(), quote=False)) + "</h3>"
    if not body and not head:
        return ""
    return head + body


TAG_RE = re.compile(r"<(/?)([a-zA-Z][a-zA-Z0-9]*)([^>]*)>", re.S)
ALLOWED_TAGS = {"p", "br", "b", "strong", "i", "em", "u", "blockquote", "ul", "ol", "li", "h4", "h5", "h6", "sup", "sub"}


def sanitize_html(raw: str) -> str:
    """Deja solo etiquetas seguras y sin atributos (el HTML de sword ya viene listo)."""
    s = str(raw or "")
    s = re.sub(r"(?is)<(script|style|iframe|object|embed|noscript)[^>]*>.*?</\1>", "", s)
    s = re.sub(r"(?s)<!--.*?-->", "", s)

    def repl(m):
        close, tag = m.group(1), m.group(2).lower()
        if tag == "br":
            return "<br>"
        if tag in ALLOWED_TAGS:
            return f"<{close}{tag}>"
        if tag in ("h1", "h2", "h3"):
            return f"<{close}h4>"
        if tag == "h4":
            return f"<{close}h5>"
        return ""  # enlaces, span, div, etc.: se quita la etiqueta y queda el texto

    s = TAG_RE.sub(repl, s)
    return s.strip()


# ---------------------------------------------------------------------------
# Datos de referencia de RV1909
# ---------------------------------------------------------------------------

def load_reference():
    books = json.loads((RV_DIR / "index.json").read_text(encoding="utf-8"))
    book_by_file = {b["file"]: b for b in books}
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
    return books, book_by_file, last_verse


def main():
    t0 = time.time()
    SRC.mkdir(parents=True, exist_ok=True)
    books, book_by_file, last_verse = load_reference()

    def clamp_verses(book_file, chapter, v1, v2):
        last = last_verse.get((book_file, chapter), 0)
        if not last:
            return None
        v1 = max(1, min(int(v1), last))
        v2 = max(v1, min(int(v2), last))
        return v1, v2, last

    def make_ref(book_file, chapter, v1, v2, last):
        bname = book_by_file[book_file]["bookName"]
        if v1 == v2:
            return f"{bname} {chapter}:{v1}"
        if v1 == 1 and v2 >= last:
            return f"{bname} {chapter}"
        return f"{bname} {chapter}:{v1}-{v2}"

    entries = defaultdict(list)  # (era, bookFile, chapter) → [entry, ...]

    def add_entry(era, book_file, chapter, author, work, v1, v2, html_text, ref=None):
        chapter = int(chapter)
        if book_file not in book_by_file or chapter < 1:
            return False
        clamped = clamp_verses(book_file, chapter, v1, v2)
        if clamped is None:
            return False
        c1, c2, last = clamped
        if not html_text or not html_text.strip():
            return False
        entries[(era, book_file, chapter)].append(
            {
                "era": era,
                "author": author,
                "work": work,
                "ref": ref or make_ref(book_file, chapter, c1, c2, last),
                "from": c1,
                "to": c2,
                "html": html_text.strip(),
            }
        )
        return True

    # ------------------------------------------------------------------
    # 1) Logia
    # ------------------------------------------------------------------
    logia_csv = download(LOGIA_CSV_URL, SRC / "logia-en.csv")
    works_list_path = SRC / "logia-works-list.json"
    try:
        download(LOGIA_WORKS_API, works_list_path, timeout=60)
        works_listing = json.loads(works_list_path.read_text(encoding="utf-8"))
    except Exception as exc:  # noqa: BLE001
        print("AVISO: no se pudo listar las obras de Logia:", exc)
        works_listing = []
    work_jobs = []
    for item in works_listing if isinstance(works_listing, list) else []:
        name = item.get("name", "")
        if name.endswith(".json"):
            work_jobs.append((LOGIA_WORKS_RAW + name, SRC / "logia-works" / name))
    download_many(work_jobs, workers=8)
    logia_works = {}
    for p in (SRC / "logia-works").glob("*.json") if (SRC / "logia-works").exists() else []:
        try:
            w = json.loads(p.read_text(encoding="utf-8"))
            if w.get("id") and w.get("title"):
                logia_works[w["id"]] = w["title"]
        except Exception:  # noqa: BLE001
            pass

    logia_ok = 0
    logia_skip = 0
    with open(logia_csv, newline="", encoding="utf-8") as fh:
        reader = csv.DictReader(fh)
        for row in reader:
            info = LOGIA_AUTHORS.get(row.get("author", ""))
            if not info:
                logia_skip += 1
                continue
            author, era, _dates = info
            try:
                sb, sc, sv = row["start"].split(".")
                eb, ec, ev = row["end"].split(".")
                book_file = USFM_TO_FILE.get(sb.upper())
                if not book_file:
                    logia_skip += 1
                    continue
                chapter = int(sc)
                v1 = int(sv)
                v2 = int(ev) if (eb.upper() == sb.upper() and int(ec) == chapter) else v1
                if v2 < v1:
                    v1, v2 = v2, v1
            except Exception:  # noqa: BLE001
                logia_skip += 1
                continue
            work = logia_works.get(row.get("work", "")) or row.get("work", "")
            html_text = render_markdown(row.get("text") or "", heading=row.get("heading") or "")
            if add_entry(era, book_file, chapter, author, work, v1, v2, html_text):
                logia_ok += 1
            else:
                logia_skip += 1
    print(f"Logia: {logia_ok} comentarios añadidos, {logia_skip} omitidos")

    # ------------------------------------------------------------------
    # 2) rust-sword-modules
    # ------------------------------------------------------------------
    registry_path = download(SWORD_RAW + "registry.json", SRC / "sword-registry.json")
    registry = json.loads(registry_path.read_text(encoding="utf-8"))
    by_abbr = {m.get("abbr"): m for m in registry.get("modules", [])}
    sword_jobs = []
    for abbr in SWORD_MODULES:
        mod = by_abbr.get(abbr)
        if not mod:
            print(f"AVISO: módulo sword no encontrado en registry: {abbr}")
            continue
        for num in mod.get("books", []):
            sword_jobs.append(
                (SWORD_RAW + f"{mod.get('path', 'modules/' + abbr)}/{int(num):02d}.json.gz",
                 SRC / "sword" / abbr / f"{int(num):02d}.json.gz")
            )
    download_many(sword_jobs, workers=8)

    sword_entries = 0
    for abbr, cfg in SWORD_MODULES.items():
        mod = by_abbr.get(abbr)
        if not mod:
            continue
        files = sorted((SRC / "sword" / abbr).glob("[0-9][0-9].json.gz"))
        for path in files:
            try:
                with gzip.open(path, "rt", encoding="utf-8") as gz:
                    payload = json.loads(gz.read())
            except Exception as exc:  # noqa: BLE001
                print(f"AVISO: no se pudo leer {path}: {exc}")
                continue
            chapters = payload.get("chapters") if isinstance(payload, dict) else None
            if not isinstance(chapters, dict):
                continue
            for ckey, items in chapters.items():
                try:
                    cnum = int(ckey)
                    bnum = cnum // 1000
                    chapter = cnum % 1000
                except Exception:  # noqa: BLE001
                    continue
                book_file = f"{bnum:02d}"
                if book_file not in book_by_file or chapter < 1 or not isinstance(items, list):
                    continue
                for item in items:
                    if not isinstance(item, list) or len(item) < 3:
                        continue
                    try:
                        start = int(item[0])
                        end = int(item[1])
                    except Exception:  # noqa: BLE001
                        continue
                    html_raw = str(item[2] or "")
                    if not html_raw.strip():
                        continue
                    start_ch = (start // 1000) % 1000
                    end_ch = (end // 1000) % 1000
                    v1 = start % 1000 or 1
                    v2 = (end % 1000) if end_ch == chapter else 0
                    if not v1 and start_ch == chapter:
                        v1 = 1
                    if v2 == 0:
                        v2 = last_verse.get((book_file, chapter), 0)
                    html_text = sanitize_html(html_raw)
                    if add_entry(cfg["era"], book_file, chapter, cfg["author"], cfg["work"], v1, v2, html_text):
                        sword_entries += 1
    print(f"rust-sword-modules: {sword_entries} comentarios añadidos ({', '.join(SWORD_MODULES)})")

    # ------------------------------------------------------------------
    # 3) bibliaco-dados
    # ------------------------------------------------------------------
    bibl_manifest_path = download(BIBL_RELEASE + "manifest.en.json", SRC / "bibl-manifest.json")
    bibl_manifest = json.loads(bibl_manifest_path.read_text(encoding="utf-8"))
    bibl_works_meta = {w.get("id"): w for w in bibl_manifest.get("works", [])}
    bibl_entries = 0
    for wid, cfg in BIBL_WORKS.items():
        meta = bibl_works_meta.get(wid)
        if not meta:
            print(f"AVISO: obra de bibliaco no encontrada: {wid}")
            continue
        fname = (meta.get("files") or {}).get("en", {}).get("file")
        if not fname:
            print(f"AVISO: obra de bibliaco sin archivo en inglés: {wid}")
            continue
        path = download(BIBL_RELEASE + fname, SRC / "bibliaco" / fname)
        with gzip.open(path, "rt", encoding="utf-8") as gz:
            for line in gz:
                line = line.strip()
                if not line:
                    continue
                try:
                    d = json.loads(line)
                except Exception:  # noqa: BLE001
                    continue
                book_file = USFM_TO_FILE.get(str(d.get("book", "")).upper())
                if not book_file:
                    continue
                chapter = int(d.get("chapter") or 0)
                if chapter < 1:
                    continue
                last = last_verse.get((book_file, chapter), 0)
                if not last:
                    continue
                v1 = int(d.get("start_verse") or 0) or 1
                v2 = int(d.get("end_verse") or 0) or last
                if v2 < v1:
                    v2 = v1
                html_text = render_markdown(str(d.get("text") or ""))
                if add_entry(cfg["era"], book_file, chapter, cfg["author"], cfg["work"], v1, v2, html_text):
                    bibl_entries += 1
    print(f"bibliaco-dados: {bibl_entries} comentarios añadidos ({', '.join(BIBL_WORKS)})")

    # ------------------------------------------------------------------
    # Escritura de archivos por temporada / libro / capítulo
    # ------------------------------------------------------------------
    if OUT_DIR.exists():
        shutil.rmtree(OUT_DIR)
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    era_books = {e: defaultdict(set) for e in ERA_IDS}
    era_authors = {e: set() for e in ERA_IDS}
    era_counts = {e: 0 for e in ERA_IDS}
    total_files = 0
    total_bytes = 0
    largest = ("", 0)

    for (era, book_file, chapter), lst in sorted(entries.items()):
        if era not in era_books:
            continue
        # Orden estable: autor, luego versículo inicial, luego obra.
        lst.sort(key=lambda e: (e["author"].lower(), e["from"], e["work"].lower()))
        payload = {"era": era, "book": book_file, "chapter": chapter, "entries": lst}
        raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        dest = OUT_DIR / era / book_file / f"{chapter}.json"
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(raw)
        total_files += 1
        total_bytes += len(raw)
        if len(raw) > largest[1]:
            largest = (f"{era}/{book_file}/{chapter}.json", len(raw))
        era_books[era][book_file].add(chapter)
        era_counts[era] += len(lst)
        for e in lst:
            era_authors[era].add(e["author"])

    # Techo de tamaño para el archivo más grande (informativo).
    index = {
        "version": 1,
        "eras": [
            {
                "id": era,
                "name": name,
                **({"pending": True, "message": "En preparación"} if era == "contemporary" else {}),
                "authors": sorted(era_authors[era], key=str.lower),
                "books": {b: sorted(chs) for b, chs in sorted(era_books[era].items())},
                "entries": era_counts[era],
            }
            for era, name in ERAS
        ],
        "books": {b["file"]: {"name": b["bookName"], "chapters": len(b["chapters"])} for b in books},
        "sources": SOURCES,
    }
    index_path = OUT_DIR / "index.json"
    index_path.write_text(json.dumps(index, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    print("\nResumen por temporada:")
    for era, name in ERAS:
        author_count = len(era_authors[era])
        print(f"  {era:14s} {name:32s} {era_counts[era]:6d} entradas, {author_count:2d} autores, {len(era_books[era])} libros")
    print(
        f"\nArchivos: {total_files} capítulos + index.json ({(total_bytes + index_path.stat().st_size) / 1048576:.2f} MB)\n"
        f"Archivo más grande: {largest[0]} ({largest[1] / 1024:.0f} KB)\n"
        f"Tiempo: {time.time() - t0:.1f} s"
    )


if __name__ == "__main__":
    main()
