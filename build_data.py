#!/usr/bin/env python3
"""Convert ~/workspace/nurani-book/full-book.md into site data files.
Outputs: js/data.js (chapters), js/audio-map.js (displayed Arabic -> ar-XXXX),
js/admin-items.js (recordable items grouped by chapter).
Arabic text is copied exactly from the book files; nothing is invented.
"""
import html, json, re, unicodedata
from pathlib import Path

ROOT = Path(__file__).parent
BOOK = Path.home() / "workspace/nurani-book/full-book.md"
MANIFEST = Path.home() / "workspace/nurani-book/audio-sprites/sprite-manifest.json"

AR = r"؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿"
AR_RUN = re.compile(rf"[{AR}]+(?:[ \t]+[{AR}]+)*")
WAQF = "ۖۗۘۙۚۛۜ۝"
DIACRITICS = re.compile(r"[ً-ٰٟۖ-ۜ۟-۪ۤۧۨ-ۭ]")


def norm(s):
    s = s.replace("ـ", "").replace("ٱ", "ا")
    for c in WAQF:
        s = s.replace(c, "")
    return re.sub(r"\s+", " ", s).strip(" ।.,;:!?()[]{}«»\"'")


def loose(s):
    return norm(DIACRITICS.sub("", s))


manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
mapping = {k: v[:-4] for k, v in manifest["mapping_displayed_to_file"].items()}  # strip .mp3
norm_index, loose_index = {}, {}
for k, v in mapping.items():
    norm_index.setdefault(norm(k), v)
    loose_index.setdefault(loose(k), v)


def resolve(text):
    t = text.strip()
    if t in mapping:
        return mapping[t]
    if norm(t) in norm_index:
        return norm_index[norm(t)]
    if loose(t) in loose_index:
        return loose_index[loose(t)]
    return None


def inline(text):
    """Escape HTML, apply **bold**, wrap Arabic runs in .ar spans."""
    parts, last = [], 0
    for m in AR_RUN.finditer(text):
        seg = m.group(0).strip()
        if not seg:
            continue
        start = m.start() + (len(m.group(0)) - len(m.group(0).lstrip()))
        parts.append(("bn", text[last:start]))
        parts.append(("ar", seg))
        last = start + len(seg)
    parts.append(("bn", text[last:]))
    out = []
    for kind, seg in parts:
        if kind == "ar":
            out.append(f'<span class="ar" dir="rtl" data-ar="{html.escape(seg, quote=True)}">{html.escape(seg)}</span>')
        else:
            e = html.escape(seg)
            e = re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", e)
            out.append(e)
    return "".join(out)


def is_arabic_line(text):
    letters = [c for c in text if c.isalpha()]
    if not letters:
        return False
    ar = sum(1 for c in letters if "؀" <= c <= "ۿ" or "ࢠ" <= c <= "ࣿ")
    return ar / len(letters) > 0.7


BN_DIGITS = "০১২৩৪৫৬৭৮৯"
def bn_num(n):
    return "".join(BN_DIGITS[int(d)] for d in str(n))


text = BOOK.read_text(encoding="utf-8")
# split chapters
chunks = re.split(r"^# অধ্যায় ([০-৯]+): (.+)$", text, flags=re.M)
# chunks: [pre, num, title, body, num, title, body, ...]
chapters = []
admin_items = []          # {key, ar, chapter, context}
seen_keys = set()

for i in range(1, len(chunks), 3):
    num_bn, title, body = chunks[i], re.sub(r"\s*\(খসড়া\)$","",chunks[i + 1].strip()), chunks[i + 2]
    num = int("".join(str(BN_DIGITS.index(d)) for d in num_bn))
    lines = body.splitlines()
    blocks, plain = [], []
    heading = title
    j = 0
    prev_ar_line = False
    surah_open = False

    def note_arabic(seg, context):
        key = resolve(seg)
        if key and key not in seen_keys:
            seen_keys.add(key)
            admin_items.append({"key": key, "ar": seg, "chapter": num,
                                "context": (context or heading)[:120]})

    while j < len(lines):
        line = lines[j].rstrip()
        if not line.strip() or line.strip() == "---":
            j += 1
            continue
        if line.startswith("## ") or line.startswith("### "):
            level = 2 if line.startswith("## ") else 3
            h = line[level + 1:].strip()
            heading = h
            if num == 11 and level == 2:
                if surah_open:
                    blocks.append("</section>")
                blocks.append(f'<section class="surah"><div class="surah-band">{inline(h)}</div>')
                surah_open = True
            else:
                blocks.append(f"<h{level}>{inline(h)}</h{level}>")
            plain.append(h)
            prev_ar_line = False
            j += 1
            continue
        if line.startswith("|"):
            rows = []
            while j < len(lines) and lines[j].startswith("|"):
                cells = [c.strip() for c in lines[j].strip().strip("|").split("|")]
                if not all(re.fullmatch(r":?-{2,}:?", c or "-") for c in cells):
                    rows.append(cells)
                j += 1
            if rows:
                head, *rest = rows
                t = ['<div class="tbl-wrap"><table><thead><tr>']
                t += [f"<th>{inline(c)}</th>" for c in head]
                t.append("</tr></thead><tbody>")
                for r in rest:
                    t.append("<tr>" + "".join(
                        f'<td class="{"ar-cell" if is_arabic_line(c) else ""}">{inline(c)}</td>'
                        for c in r) + "</tr>")
                    for c in r:
                        if is_arabic_line(c):
                            ctx = " · ".join(x for x in r if x != c and not is_arabic_line(x))
                            note_arabic(c, ctx or heading)
                    plain.append(" ".join(r))
                t.append("</tbody></table></div>")
                blocks.append("".join(t))
            prev_ar_line = False
            continue
        if re.match(r"^\s*[-*] ", line) or re.match(r"^\s*[০-৯0-9]+[.)] ", line):
            ordered = bool(re.match(r"^\s*[০-৯0-9]+[.)] ", line))
            items = []
            pat = r"^\s*[০-৯0-9]+[.)] " if ordered else r"^\s*[-*] "
            while j < len(lines) and re.match(pat, lines[j]):
                item = re.sub(pat, "", lines[j]).strip()
                # continuation lines
                j += 1
                while j < len(lines) and lines[j].startswith("  ") and lines[j].strip():
                    item += " " + lines[j].strip()
                    j += 1
                items.append(item)
            tag = "ol" if ordered else "ul"
            blocks.append(f"<{tag}>" + "".join(f"<li>{inline(x)}</li>" for x in items) + f"</{tag}>")
            for x in items:
                plain.append(x)
                for m in AR_RUN.finditer(x):
                    if len(m.group(0).strip()) >= 2:
                        note_arabic(m.group(0).strip(), re.sub(r"[*]", "", x)[:120])
            prev_ar_line = False
            continue
        # paragraph: join until blank/heading/table/list
        para = [line.strip()]
        j += 1
        while j < len(lines) and lines[j].strip() and not lines[j].startswith(("#", "|")) \
                and not re.match(r"^\s*[-*] ", lines[j]) and not re.match(r"^\s*[০-৯0-9]+[.)] ", lines[j]):
            para.append(lines[j].strip())
            j += 1
        p = " ".join(para)
        plain.append(p)
        if is_arabic_line(p):
            blocks.append(f'<p class="ar-line">{inline(p)}</p>')
            note_arabic(p, heading)
            prev_ar_line = True
        else:
            cls = ' class="meaning"' if prev_ar_line else ""
            blocks.append(f"<p{cls}>{inline(p)}</p>")
            for m in AR_RUN.finditer(p):
                seg = m.group(0).strip()
                if len(seg) >= 2 and resolve(seg):
                    note_arabic(seg, heading)
            prev_ar_line = False
    if surah_open:
        blocks.append("</section>")
    chapters.append({"num": num, "numBn": num_bn, "title": title,
                     "html": "\n".join(blocks), "text": "\n".join(plain)})

# any recordable keys not found in chapter order -> append under their best guess: chapter 14 review
all_keys = {v: k for k, v in mapping.items()}
missing = [k for k in all_keys if k not in seen_keys]
for k in sorted(missing):
    admin_items.append({"key": k, "ar": all_keys[k], "chapter": 0, "context": "আরও অনুশীলন"})


# Arabic segments in the book with no generated-audio key still need a recordable
# admin item + listen button (user rule: every Arabic item has a button).
EXTRA_ITEMS = [("بِسْمِ اللَّهِ الرَّحْمٰنِ الرَّحِيمِ الْحَمْدُ لِلَّهِ رَبِّ الْعَالَمِينَ قُلْ هُوَ اللَّهُ أَحَدٌ", 14, "মূল্যায়ন ও অনুশীলন")]
_next = max(int(k.split("-")[1]) for k in all_keys) + 1
for _ar, _ch, _ctx in EXTRA_ITEMS:
    _key = f"ar-{_next:04d}"; _next += 1
    mapping[_ar] = _key
    admin_items.append({"key": _key, "ar": _ar, "chapter": _ch, "context": _ctx})

chapters.sort(key=lambda c: c["num"])
(ROOT / "js/data.js").write_text(
    "window.CHAPTERS=" + json.dumps(chapters, ensure_ascii=False) + ";\n", encoding="utf-8")
(ROOT / "js/audio-map.js").write_text(
    "window.AUDIO_MAP=" + json.dumps(mapping, ensure_ascii=False) + ";\n", encoding="utf-8")
(ROOT / "js/admin-items.js").write_text(
    "window.ADMIN_ITEMS=" + json.dumps(admin_items, ensure_ascii=False) + ";\n", encoding="utf-8")
print(f"chapters={len(chapters)} admin_items={len(admin_items)} "
      f"(in-chapter={len(admin_items)-len(missing)}, extra={len(missing)}) map={len(mapping)}")
for c in chapters:
    print(c["num"], c["title"], len(c["html"]))
