#!/usr/bin/env python3
"""Build a local French saint calendar from Wikipedia raw wikitext.

Writes scripts/saints.json: {"MM-DD": {"saints": [...], "names": [...]}}

Wikipedia raw is used because the usual nameday APIs (abalin.net, nominis)
are unreachable or rate-limited; the daily 08:00 run must not depend on a
live third-party service.

Usage:
    python3 scripts/build-saints.py           # all 366 days
    python3 scripts/build-saints.py 12-09     # one day (debug)
"""

from __future__ import annotations

import json
import re
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "scripts" / "saints.json"

MONTHS = [
    "janvier", "février", "mars", "avril", "mai", "juin",
    "juillet", "août", "septembre", "octobre", "novembre", "décembre",
]
MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

UA = ("TangoSaintCalendar/1.0 (personal daily-summary script; "
      "contact: ben@tangorestaurant.local) python-urllib")


def fetch_raw(title: str) -> str:
    url = ("https://fr.wikipedia.org/w/index.php"
           f"?title={urllib.parse.quote(title)}&action=raw")
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read().decode("utf-8", "replace")


def clean_wiki(text: str) -> str:
    """Strip wiki markup down to readable text."""
    text = re.sub(r"<ref[^>]*?/>", "", text)
    text = re.sub(r"<ref[^>]*?>.*?</ref>", "", text, flags=re.S)
    text = re.sub(r"\{\{[^{}]*\}\}", "", text)
    text = re.sub(r"'''?", "", text)
    # [[target|label]] -> label ; [[target]] -> target
    text = re.sub(r"\[\[([^\]|]+)\|([^\]]+)\]\]", r"\2", text)
    text = re.sub(r"\[\[([^\]]+)\]\]", r"\1", text)
    text = re.sub(r"&nbsp;", " ", text)
    return text.strip(" \t\n,;:-–—")


def parse_day(raw: str) -> dict:
    saints: list[str] = []
    names: list[str] = []

    # — Saints: the first bullet list after a heading that names both
    #   "catholiques" and "orthodoxes". The wording and word order change
    #   through the year ("Catholiques et orthodoxes", "Saints des Églises
    #   catholiques et orthodoxes", "Saints catholiques et orthodoxes du
    #   jour"...), so match on the words, not on an exact title.
    block = ""
    for heading in re.finditer(r"\n={3,4}\s*([^=\n]*?)\s*={3,4}", raw):
        title = heading.group(1)
        if "atholique" in title and "rthodox" in title:
            rest = raw[heading.end():]
            block = re.split(r"\n={3,4}", rest, maxsplit=1)[0]
            break
    for line in block.splitlines():
        line = line.strip()
        if not line.startswith("*"):
            continue
        body = clean_wiki(line.lstrip("* "))
        if not body:
            continue
        # A saint entry starts with a name, optionally followed by a date.
        name = re.split(r"\s*\(|\s*—|,\s", body, maxsplit=1)[0].strip()
        if 2 < len(name) < 60:
            saints.append(name)

    # — Prénoms du jour: names called out as "bonne fête à ..." —
    m = re.search(r"Prénoms du jour(.*?)(?:\n==[^=]|\Z)", raw, flags=re.S)
    block = m.group(1) if m else ""
    body = clean_wiki(block)

    # "Bonne fête aux Léocadie et ses variantes ..." lists the featured name first
    for line in body.splitlines():
        line = line.strip()
        if not line:
            continue
        low = line.lower()
        if "bonne fête" in low or line.startswith("*") or line.startswith("aux "):
            # Quoted/italic variants first, then capitalised words.
            for tok in re.findall(r"''([A-ZÉÈÀÂÎÔÛÇ][\wéèàâîôûç'-]{2,})''", line):
                names.append(tok)
            plain = re.sub(r"''.*?''", "", line)
            for tok in re.findall(r"\b([A-ZÉÈÀÂÎÔÛÇ][a-zéèàâîôûç'-]{2,})\b", plain):
                names.append(tok)

    # Dedupe, keep order, drop obvious noise words.
    noise = {
        "Bonne", "Fête", "Aux", "Et", "Les", "Des", "Calendrier", "Saints",
        "Saint", "Sainte", "Le", "La", "Voir", "Aussi", "Sinon", "Variantes",
    }
    def dedupe(items, seen):
        out = []
        for x in items:
            if x in noise or x in seen:
                continue
            seen.add(x)
            out.append(x)
        return out

    # Separate seen-sets: sharing one dropped "Anne" from the saints list
    # merely because it appeared in the first-names list first.
    names = dedupe(names, set())
    saints = dedupe(saints, set())
    return {"saints": saints[:10], "names": names[:14]}


def main() -> None:
    targets: list[tuple[str, int, int]] = []
    if len(sys.argv) > 1:
        mm, dd = sys.argv[1].split("-")
        targets.append((f"{mm}-{dd}", int(mm), int(dd)))
    else:
        for mi, days in enumerate(MONTH_DAYS, start=1):
            for d in range(1, days + 1):
                targets.append((f"{mi:02d}-{d:02d}", mi, d))

    data = {}
    if OUT.exists() and len(sys.argv) == 1:
        data = json.loads(OUT.read_text(encoding="utf-8"))

    for key, mi, d in targets:
        if key in data and len(sys.argv) == 1:
            continue
        title = f"{d}_{MONTHS[mi - 1]}"
        try:
            raw = fetch_raw(title)
            data[key] = parse_day(raw)
            print(f"{key}  saints={len(data[key]['saints'])} names={len(data[key]['names'])}",
                  flush=True)
        except Exception as e:  # noqa: BLE001
            print(f"{key}  FAILED: {e}", file=sys.stderr, flush=True)
        time.sleep(1.0)

    if not data:
        print("\nNothing fetched — existing file left untouched.", file=sys.stderr)
        return
    OUT.parent.mkdir(parents=True, exist_ok=True)
    tmp = OUT.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1, sort_keys=True) + "\n",
                   encoding="utf-8")
    tmp.replace(OUT)
    print(f"\n{len(data)} days -> {OUT}")


if __name__ == "__main__":
    main()
