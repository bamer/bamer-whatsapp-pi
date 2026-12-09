#!/usr/bin/env python3
"""Daily info helper — date, saint of the day, and contact birthdays.

Usage:
    python3 scripts/daily-context.py                  # today
    python3 scripts/daily-context.py 2026-12-09       # a given date
    python3 scripts/daily-context.py --birthdays FILE # birthdays as JSON

Birthdays JSON shape (produced from the People Graph MCP):
    [{"name": "Emilio", "birth_date": "2021-01-20"}, ...]

Output: JSON on stdout, plus a ready-to-paste text block so the daily
message can carry the date, the saint and any birthday without extra work.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SAINTS = ROOT / "scripts" / "saints.json"

FR_MONTHS = [
    "janvier", "février", "mars", "avril", "mai", "juin",
    "juillet", "août", "septembre", "octobre", "novembre", "décembre",
]
FR_DAYS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"]

# Names too generic to be worth flagging as "someone's name day".
NOISE = {
    "Bonne", "Fête", "Aux", "Et", "Les", "Des", "Calendrier", "Saints",
    "Saint", "Sainte", "Le", "La", "Voir", "Aussi", "Sinon", "Variantes",
    "Kerne", "Jour", "Du",
}


def load_saints() -> dict:
    if not SAINTS.exists():
        return {}
    return json.loads(SAINTS.read_text(encoding="utf-8"))


def build(day_key: str, birthdays: list[dict]) -> dict:
    from datetime import date

    y, m, d = (int(x) for x in day_key.split("-"))
    dt = date(y, m, d)

    saints = load_saints().get(f"{m:02d}-{d:02d}", {"saints": [], "names": []})
    names = [n for n in saints.get("names", []) if n not in NOISE]
    saint_list = saints.get("saints", [])

    # — birthdays today, and the next ones to come —
    today_birthdays = []
    upcoming = []
    for b in birthdays:
        bd = (b.get("birth_date") or "").strip()
        if len(bd) != 10:
            # No birth date: still eligible for the name-day check below.
            continue
        try:
            bm, bdd = int(bd[5:7]), int(bd[8:10])
        except ValueError:
            continue
        age = dt.year - int(bd[:4])
        if (bm, bdd) == (m, d):
            today_birthdays.append({"name": b.get("name"), "turns": age, "birth_date": bd})
        else:
            # days until (this year, wrapping to next year)
            try:
                nxt = date(dt.year, bm, bdd)
            except ValueError:
                continue
            if nxt < dt:
                nxt = date(dt.year + 1, bm, bdd)
            upcoming.append({
                "name": b.get("name"),
                "birth_date": bd,
                "in_days": (nxt - dt).days,
                "turns": nxt.year - int(bd[:4]),
            })
    upcoming.sort(key=lambda x: x["in_days"])

    # — name days: a contact whose first name is in today's list —
    contact_name_days = []
    for b in birthdays:
        first = (b.get("name") or "").split()[0]
        if not first:
            continue
        for n in names:
            base = n.rstrip("h").rstrip("a") if False else n
            if first.lower() in (n.lower(), base.lower()) or n.lower().startswith(first.lower()):
                contact_name_days.append({"name": b.get("name"), "saint_name": n})
                break

    date_long = f"{FR_DAYS[dt.weekday()]} {d} {FR_MONTHS[m - 1]} {y}"
    date_short = f"{d:02d}/{m:02d}/{y}"

    headline = f"📅 *{date_long.capitalize()}*"

    saint_line = None
    if saint_list or names:
        parts = []
        if saint_list:
            parts.append("Saint " + ", ".join(saint_list[:3]))
        if names:
            parts.append("bonne fête aux " + ", ".join(names[:6]))
        saint_line = " · ".join(parts)

    flags = []
    for b in today_birthdays:
        flags.append(f"🎂 *{b['name']}* fête son anniversaire aujourd'hui ({b['turns']} ans) !")
    for b in contact_name_days:
        flags.append(f"🎉 *{b['name']}* — c'est la fête de {b['saint_name']}, tu peux lui souhaiter !")
    for u in upcoming[:3]:
        if 0 < u["in_days"] <= 14:
            flags.append(f"🎂 Anniversaire de *{u['name']}* dans {u['in_days']} j ({u['turns']} ans)")

    return {
        "date_long": date_long,
        "date_short": date_short,
        "day_key": f"{m:02d}-{d:02d}",
        "headline": headline,
        "saints": saint_list,
        "names": names,
        "saint_line": saint_line,
        "today_birthdays": today_birthdays,
        "contact_name_days": contact_name_days,
        "upcoming_birthdays": upcoming[:5],
        "flags": flags,
    }


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("date", nargs="?", help="YYYY-MM-DD (default: today)")
    ap.add_argument("--birthdays", type=Path, help="JSON file with name/birth_date")
    ap.add_argument("--text", action="store_true", help="print only the message block")
    args = ap.parse_args()

    if args.date:
        day_key = args.date
    else:
        from datetime import date as _d
        today = _d.today()
        day_key = f"{today.year:04d}-{today.month:02d}-{today.day:02d}"

    birthdays: list[dict] = []
    if args.birthdays and args.birthdays.exists():
        birthdays = json.loads(args.birthdays.read_text(encoding="utf-8"))

    res = build(day_key, birthdays)

    if args.text:
        print(res["headline"])
        if res["saint_line"]:
            print(f"⛪ *Saint du jour :* {res['saint_line']}")
        for f in res["flags"]:
            print(f)
        return

    print(json.dumps(res, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    sys.exit(main())
