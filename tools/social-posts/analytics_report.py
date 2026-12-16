#!/usr/bin/env python3
"""Build the Catholic Doorway analytics report email (weekly, monthly or quarterly year to date).

Reads the same numbers as the Analytics tab of Social Posts (social.catholicdoorway.com) from
GET /api/report with the drafts token (read only), and writes an email-ready HTML body.
It sends nothing: whoever runs it sends report.html as the HTML body of an email.

  python3 analytics_report.py weekly     # last full week, Monday to Sunday
  python3 analytics_report.py monthly    # last full calendar month
  python3 analytics_report.py quarterly  # last full quarter, with year-to-date totals
  python3 analytics_report.py combined   # all three in ONE email (on-demand runs); same look as the singles

Always send report.html exactly as written here. Never hand-write the email HTML: Gmail drops
<div> backgrounds and <style> blocks, so a hand-made header loses its navy banner and the light
title text becomes unreadable (happened 2026-12-04).
If the last full quarter ended before launch, quarterly reports this quarter so far (or force it with --qtd).

Options:
  --today YYYY-MM-DD   pretend today is this date (America/Chicago)
  --out DIR            where to write report.html, report.txt and subject.txt (default: ./report-out)
  --base URL           Social Posts address (default https://social.catholicdoorway.com)

The drafts token comes from $DRAFTS_TOKEN or the file named by $DRAFTS_TOKEN_FILE.
Dates are whole UTC days, the way Cloudflare counts them. Google and Meta run about 2 days
behind, so run the weekly report on Wednesday and the others on the 3rd of the month.
"""
import argparse
import datetime as dt
import html
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from zoneinfo import ZoneInfo

LAUNCH = dt.date(2026, 11, 1)  # Nothing to count before the site went live (Nov 17, 2026).
UA = "CatholicDoorway analytics report"
SOCIAL_HOSTS = ("facebook", "fb.", "instagram", "tiktok", "t.co", "twitter", "x.com", "youtube", "pinterest", "reddit", "linkedin", "threads")

# Catholic Doorway colors (site/assets/css/style.css)
BG, BG_ALT, SURFACE, INK, INK_SOFT = "#faf6ee", "#f3ecdd", "#ffffff", "#1f2430", "#4a5060"
NAVY, NAVY_DEEP, GOLD, GOLD_SOFT, LINE = "#1d2b4f", "#131d38", "#876522", "#e7d6ad", "#e2d8c3"
UP, DOWN = "#3f7a4a", "#a8322d"
SANS = "'Source Sans 3','Segoe UI',Helvetica,Arial,sans-serif"
SERIF = "'Cormorant Garamond','Iowan Old Style',Georgia,serif"


def token():
    t = os.environ.get("DRAFTS_TOKEN", "").strip()
    if not t and os.environ.get("DRAFTS_TOKEN_FILE"):
        t = open(os.environ["DRAFTS_TOKEN_FILE"]).read().strip()
    if not t:
        sys.exit("No drafts token: set DRAFTS_TOKEN or DRAFTS_TOKEN_FILE.")
    return t


def fetch(base, tok, start, end, pstart):
    # lean=1: skip the per-post lists the email never shows (keeps the Worker under its 50-request cap).
    q = urllib.parse.urlencode({"from": start.isoformat(), "to": end.isoformat(), "pfrom": pstart.isoformat(), "lean": "1"})
    req = urllib.request.Request(base.rstrip("/") + "/api/report?" + q, headers={"Authorization": "Bearer " + tok, "User-Agent": UA, "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", "replace")[:300]
        sys.exit(f"Social Posts answered {e.code} for {start} to {end}: {body}")


# ---------------- periods ----------------

def month_start(d):
    return d.replace(day=1)


def prev_month(d):
    return month_start(month_start(d) - dt.timedelta(days=1))


def month_end(d):
    nxt = (month_start(d) + dt.timedelta(days=32)).replace(day=1)
    return nxt - dt.timedelta(days=1)


def quarter_start(d):
    return dt.date(d.year, 3 * ((d.month - 1) // 3) + 1, 1)


def periods(kind, today):
    if kind == "weekly":
        end = today - dt.timedelta(days=today.weekday() + 1)  # last Sunday
        start = end - dt.timedelta(days=6)
        return start, end, start - dt.timedelta(days=7)
    if kind == "monthly":
        start = prev_month(today)
        return start, month_end(start), prev_month(start)
    qs = quarter_start(quarter_start(today) - dt.timedelta(days=1))
    qe = quarter_start(today) - dt.timedelta(days=1)
    return qs, qe, quarter_start(qs - dt.timedelta(days=1))


def fmt_day(d, year=True):
    s = d.strftime("%b ") + str(d.day)
    return s + (d.strftime(", %Y") if year else "")


def period_label(kind, start, end):
    if kind == "weekly":
        if start.month == end.month:
            return f"{start.strftime('%b')} {start.day} to {end.day}, {end.year}"
        return f"{fmt_day(start, start.year != end.year)} to {fmt_day(end)}"
    if kind == "monthly":
        return start.strftime("%B %Y")
    return f"Q{(start.month - 1) // 3 + 1} {start.year}"


# ---------------- pulling numbers out ----------------

def ok(x):
    return isinstance(x, dict) and not x.get("error") and not x.get("setup") and not x.get("connect")


def social_visits(v):
    key = "visits" if v.get("has_visits") else "views"
    return sum(r.get(key, 0) for r in (v.get("referrer") or []) if r.get("name") and any(h in r["name"].lower() for h in SOCIAL_HOSTS))


def numbers(rep):
    """Flatten one /api/report answer into {source: {metric: (now, before)}} plus lists."""
    out = {"lists": {}, "notes": {}}
    v = rep.get("visitors") or {}
    if ok(v):
        t, p = v.get("total") or {}, v.get("previous") or {}
        out["web"] = {"visits": (t.get("visits"), p.get("visits")) if v.get("has_visits") else None, "views": (t.get("views"), p.get("views"))}
        if v.get("referrer") is not None:
            out["web"]["social"] = (social_visits(v), None)
        out["lists"]["pages"] = [(r["name"], r.get("visits" if v.get("has_visits") else "views", 0)) for r in (v.get("page") or [])[:5]]
    else:
        out["notes"]["web"] = (v or {}).get("error") or "Not set up"
    s = rep.get("search") or {}
    if ok(s):
        t, p = s.get("total") or {}, s.get("previous") or {}
        out["gsc"] = {"clicks": (t.get("clicks"), p.get("clicks")), "impressions": (t.get("impressions"), p.get("impressions")), "position": (t.get("position") or None, p.get("position") or None)}
        out["lists"]["queries"] = [(r["name"], r.get("impressions", 0), r.get("clicks", 0)) for r in (s.get("queries") or [])[:5]]
    else:
        out["notes"]["gsc"] = (s or {}).get("error") or "Not set up"
    m = rep.get("social") or {}
    if ok(m):
        f = m.get("fb") or {}
        if ok(f):
            n, b, miss = f.get("now") or {}, f.get("before") or {}, f.get("missing") or []
            g = lambda k: None if k in miss else (n.get(k, 0), b.get(k, 0))
            out["fb"] = {"views": g("page_media_view"), "reach": g("page_total_media_view_unique"), "inter": g("page_post_engagements"), "video": g("page_video_views"), "follows": g("page_daily_follows_unique"), "followers": (f.get("followers"), None)}
        elif f:
            out["notes"]["fb"] = f.get("error")
        i = m.get("ig")
        if ok(i):
            pick = lambda x: (x.get("now"), x.get("before")) if x and x.get("now") is not None else None
            out["ig"] = {"views": pick(i.get("views")), "reach": pick(i.get("reach")), "inter": pick(i.get("interactions")), "engaged": pick(i.get("engaged")), "follows": (i.get("follows"), None) if i.get("follows") is not None else None, "followers": (i.get("followers"), None)}
        elif i:
            out["notes"]["ig"] = i.get("error")
    else:
        out["notes"]["fb"] = (m or {}).get("error") or "Facebook is not connected"
    t = rep.get("tiktok") or {}
    if ok(t):
        b = t.get("before") or {}
        out["tt"] = {"views": (t.get("views"), b.get("views")) if t.get("views") is not None else None, "follows": (t.get("follows"), b.get("follows")) if t.get("follows") is not None else None, "likes": (t.get("likes"), b.get("likes")) if t.get("likes") is not None else None, "posted": (t.get("posted"), t.get("posted_before")), "followers": (t.get("followers"), None), "total_likes": (t.get("total_likes"), None)}
        out["tt_first"] = t.get("first") or ""
    else:
        out["notes"]["tt"] = (t or {}).get("error") or "TikTok is not connected"
    return out


NOW_ONLY = {"followers", "total_likes"}


def add_up(parts):
    """Year to date: add the months together. Followers are taken from the latest month."""
    tot = {"lists": {}, "notes": {}}
    for part in parts:
        for src, mets in part.items():
            if src in ("lists", "notes", "tt_first"):
                continue
            d = tot.setdefault(src, {})
            for k, val in mets.items():
                if val is None or val[0] is None:
                    d.setdefault(k, None)
                    continue
                if k in NOW_ONLY:
                    d[k] = (val[0], None)
                elif k == "position":
                    continue
                else:
                    cur = d.get(k)
                    d[k] = ((cur[0] if cur else 0) + val[0], None)
            if src == "gsc" and mets.get("impressions") and mets.get("position") and mets["position"][0]:
                w = tot.setdefault("_pos", [0.0, 0])
                w[0] += mets["position"][0] * mets["impressions"][0]
                w[1] += mets["impressions"][0]
    if "_pos" in tot:
        w = tot.pop("_pos")
        tot["gsc"]["position"] = (w[0] / w[1] if w[1] else None, None)
    return tot


# ---------------- HTML ----------------

def n(x, kind=None):
    if x is None:
        return "&ndash;"
    if kind == "position":
        return f"{x:.1f}"
    return f"{int(round(x)):,}"


def change(now, before, vs, lower_better=False):
    if now is None or before is None:
        return ""
    if kind_equal(now, before):
        return f'<div class="d" style="color:{INK_SOFT}">no change vs {vs}</div>'
    better = (now < before) if lower_better else (now > before)
    color = UP if better else DOWN
    if not before:
        word = "up" if now > before else "down"
        return f'<div class="d" style="color:{color}">{word} from 0 vs {vs}</div>'
    pct = abs(now - before) / before * 100
    if round(pct) == 0:
        return f'<div class="d" style="color:{INK_SOFT}">about the same vs {vs}</div>'
    arrow = "&#9650;" if now > before else "&#9660;"
    return f'<div class="d" style="color:{color}">{arrow} {pct:.0f}% vs {vs}</div>'


def kind_equal(a, b):
    return abs(a - b) < 0.05


def tile(label, val, sub=""):
    return f'<td class="tc" width="33%" valign="top"><div class="t"><div class="k">{html.escape(label)}</div><div class="v">{val}</div>{sub}</div></td>'


def tiles(cells):
    rows = []
    for i in range(0, len(cells), 3):
        row = cells[i:i + 3]
        row += ['<td class="tc" width="33%"></td>'] * (3 - len(row))
        rows.append("<tr>" + "".join(row) + "</tr>")
    return '<table role="presentation" class="g" width="100%" cellpadding="0" cellspacing="0">' + "".join(rows) + "</table>"


def card(dot, title, body, foot=""):
    f = f'<p class="f">{foot}</p>' if foot else ""
    return f'<tr><td class="cw"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="c"><tr><td class="ci"><h2 class="h"><span style="color:{dot}">&#9679;</span> {html.escape(title)}</h2>{body}{f}</td></tr></table></td></tr>'


def mini_list(title, rows, unit):
    if not rows:
        return ""
    lis = "".join(f'<tr><td class="ln">{html.escape(name)}</td><td class="lv">{n(v)}</td></tr>' for name, v in rows)
    return f'<div class="lh">{html.escape(title)} <span class="lu">({html.escape(unit)})</span></div><table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="l">{lis}</table>'


def met(src, key, label, data, vs, sub_now=None, lower_better=False):
    v = (data.get(src) or {}).get(key)
    if v is None:
        return tile(label, "&ndash;", f'<div class="d" style="color:{INK_SOFT}">not available</div>')
    kind = "position" if key == "position" else None
    sub = change(v[0], v[1], vs, lower_better) if vs else ""
    if sub_now is not None:
        sub += sub_now(v)
    return tile(label, n(v[0], kind), sub)


def build(kind, start, end, main, ytd=None, ytd_label=""):
    vs = {"weekly": "week before", "monthly": "month before", "quarterly": "quarter before"}[kind]
    title = {"weekly": "Weekly Analytics Report", "monthly": "Monthly Analytics Report", "quarterly": "Quarterly Analytics Report"}[kind]
    label = period_label(kind, start, end)
    sub_label = f"{fmt_day(start)} to {fmt_day(end)}"
    if kind == "quarterly":
        sub_label = f"{label} ({sub_label}) and {ytd_label}"
    # In the quarterly report the big number is year to date; the line under it is the quarter alone.
    show = ytd if kind == "quarterly" else main

    def qline(src, key, kind_=None, lower_better=False):
        if kind != "quarterly":
            return None
        q = (main.get(src) or {}).get(key)
        if q is None or q[0] is None:
            return lambda v: ""
        txt = f"{label}: {n(q[0], kind_)}"
        return lambda v: f'<div class="d" style="color:{INK_SOFT}">{txt}</div>' + change(q[0], q[1], vs, lower_better)

    cvs = None if kind == "quarterly" else vs
    blocks = []
    glance = []
    notes = main.get("notes", {})

    w = show.get("web")
    if w:
        cells = []
        if w.get("visits") is not None:
            cells.append(met("web", "visits", "Visits", show, cvs, qline("web", "visits")))
        cells.append(met("web", "views", "Page views", show, cvs, qline("web", "views")))
        if kind != "quarterly" and w.get("social") is not None:
            base = (w.get("visits") or w.get("views"))[0] or 0
            pct = round(w["social"][0] / base * 100) if base else 0
            cells.append(tile("From social media", n(w["social"][0]), f'<div class="d" style="color:{INK_SOFT}">{pct}% of visits</div>'))
        lists = "" if kind == "quarterly" else mini_list("Top pages", main["lists"].get("pages"), "visits")
        blocks.append(card(NAVY, "Website (Cloudflare Web Analytics)", tiles(cells) + lists, "Counts browsers that ran the Cloudflare beacon. Some bots that run scripts are counted too, and small lists are estimated from a sample."))
        vv = (w.get("visits") or w.get("views"))[0]
        glance.append(f"the website had <b>{n(vv)}</b> {'visits' if w.get('visits') else 'page views'}")
    else:
        blocks.append(card(NAVY, "Website (Cloudflare Web Analytics)", f'<p class="f">{html.escape(notes.get("web") or "No numbers.")}</p>'))

    g = show.get("gsc")
    if g:
        cells = [met("gsc", "clicks", "Clicks from Google", show, cvs, qline("gsc", "clicks")),
                 met("gsc", "impressions", "Times shown in results", show, cvs, qline("gsc", "impressions")),
                 met("gsc", "position", "Average position", show, cvs, qline("gsc", "position", "position", True), lower_better=True)]
        lists = "" if kind == "quarterly" else mini_list("What people searched", [(a, b) for a, b, _ in main["lists"].get("queries", [])], "times shown")
        blocks.append(card("#4285f4", "Google searches (Search Console)", tiles(cells) + lists, "Average position: 1 is the top result, so lower is better."))
        glance.append(f"Google showed it <b>{n(g['impressions'][0])}</b> times in search, with <b>{n(g['clicks'][0])}</b> clicks")
    else:
        blocks.append(card("#4285f4", "Google searches (Search Console)", f'<p class="f">{html.escape(notes.get("gsc") or "No numbers.")}</p>'))

    f = show.get("fb")
    if f:
        cells = [met("fb", "views", "Views", show, cvs, qline("fb", "views")),
                 met("fb", "reach", "People reached", show, cvs, qline("fb", "reach")),
                 met("fb", "inter", "Interactions", show, cvs, qline("fb", "inter")),
                 met("fb", "video", "Video views", show, cvs, qline("fb", "video")),
                 met("fb", "follows", "New follows", show, cvs, qline("fb", "follows")),
                 met("fb", "followers", "Followers now", show, None)]
        blocks.append(card("#1877f2", "Facebook", tiles(cells), "People reached is added up day by day, so one person can count more than once. From Meta, usually up to 2 days behind."))
        if f.get("views") and f["views"][0] is not None:
            glance.append(f"Facebook posts were seen <b>{n(f['views'][0])}</b> times" + (f", with <b>{n(f['inter'][0])}</b> interactions" if f.get("inter") else ""))
    elif notes.get("fb"):
        blocks.append(card("#1877f2", "Facebook", f'<p class="f">{html.escape(notes["fb"])}</p>'))

    i = show.get("ig")
    if i:
        cells = [met("ig", "views", "Views", show, cvs, qline("ig", "views")),
                 met("ig", "reach", "Accounts reached", show, cvs, qline("ig", "reach")),
                 met("ig", "inter", "Interactions", show, cvs, qline("ig", "inter")),
                 met("ig", "engaged", "Accounts engaged", show, cvs, qline("ig", "engaged")),
                 met("ig", "follows", "New follows", show, None, qline("ig", "follows")),
                 met("ig", "followers", "Followers now", show, None)]
        blocks.append(card("#c13584", "Instagram", tiles(cells), "From Meta, usually up to 2 days behind."))
        if i.get("views") and i["views"][0] is not None:
            glance.append(f"Instagram got <b>{n(i['views'][0])}</b> views")
    elif notes.get("ig"):
        blocks.append(card("#c13584", "Instagram", f'<p class="f">{html.escape(notes["ig"])}</p>'))

    t = show.get("tt")
    if t:
        cells = [met("tt", "views", "Video views", show, cvs, qline("tt", "views")),
                 met("tt", "follows", "New followers", show, cvs, qline("tt", "follows")),
                 met("tt", "likes", "New likes", show, cvs, qline("tt", "likes")),
                 met("tt", "posted", "Videos posted", show, cvs, qline("tt", "posted")),
                 met("tt", "followers", "Followers now", show, None),
                 met("tt", "total_likes", "Total likes now", show, None)]
        first = main.get("tt_first")
        foot = "TikTok only shares running totals, so Social Posts saves a daily snapshot and reports the change." + (f" Counting started {fmt_day(dt.date.fromisoformat(first))}." if first else "")
        blocks.append(card(INK, "TikTok", tiles(cells), foot))
        if t.get("views") and t["views"][0] is not None:
            glance.append(f"TikTok videos gained <b>{n(t['views'][0])}</b> views")
    elif notes.get("tt"):
        blocks.append(card(INK, "TikTok", f'<p class="f">{html.escape(notes["tt"])}</p>'))

    when = f"So far in {end.year}" if kind == "quarterly" else {"weekly": "This week", "monthly": "This month"}[kind]
    glance_txt = f"{when}, " + "; ".join(glance) + "." if glance else "No numbers came back for this period."

    css = {
        "w": f"font-family:{SANS};background:{BG};color:{INK}",
        "hd": f"font-family:{SANS};background:{NAVY_DEEP};padding:28px 28px 24px;border-radius:14px 14px 0 0",
        "kick": f"font-size:20px;font-weight:700;color:{GOLD_SOFT};margin:0 0 6px",
        "ttl": f"font-family:{SERIF};font-size:32px;line-height:1.15;font-weight:600;color:#ffffff;margin:0 0 8px",
        "per": f"font-size:16px;color:#d9dfeb",
        "gl": f"font-family:{SANS};padding:18px 4px 6px;font-size:16px;line-height:1.55;color:{INK}",
        "cw": "padding:10px 0",
        "c": f"background:{SURFACE};border:1px solid {LINE};border-radius:14px;border-collapse:separate",
        "ci": f"font-family:{SANS};padding:20px 18px 14px",
        "h": f"font-family:{SERIF};font-size:24px;line-height:1.2;font-weight:600;color:{NAVY};margin:0 0 12px",
        "g": "border-collapse:separate;border-spacing:0",
        "tc": f"font-family:{SANS};padding:5px",
        "t": f"background:{BG_ALT};border:1px solid {LINE};border-radius:12px;padding:12px 12px 10px",
        "k": f"font-size:11px;letter-spacing:1.2px;text-transform:uppercase;color:{INK_SOFT};font-weight:600",
        "v": f"font-size:26px;line-height:1.2;font-weight:700;color:{NAVY};margin:6px 0 4px",
        "d": f"font-size:13px;line-height:1.35",
        "f": f"font-size:13px;color:{INK_SOFT};margin:10px 5px 2px;line-height:1.45",
        "lh": f"font-size:13px;font-weight:700;color:{GOLD};text-transform:uppercase;letter-spacing:1px;margin:14px 5px 4px",
        "lu": f"text-transform:none;letter-spacing:0;font-weight:400;color:{INK_SOFT}",
        "l": "border-collapse:collapse",
        "ln": f"font-family:{SANS};font-size:14px;padding:5px;border-bottom:1px solid {LINE};color:{INK};word-break:break-all",
        "lv": f"font-family:{SANS};font-size:14px;padding:5px;border-bottom:1px solid {LINE};text-align:right;font-weight:600;color:{NAVY};white-space:nowrap",
        "ft": f"font-family:{SANS};font-size:12px;color:{INK_SOFT};text-align:center;padding:14px 8px 26px;line-height:1.5",
        "fa": "color:#24407a",
    }
    bg = {"w": BG, "hd": NAVY_DEEP, "c": SURFACE}
    page = f"""<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;padding:0;background:{BG}"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="w" bgcolor="{BG}"><tr><td align="center" style="padding:16px 10px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:680px"><tr><td class="hd" bgcolor="{NAVY_DEEP}"><div class="ttl">Catholic Doorway {title}</div><div class="kick">{html.escape(label + (" (Year to Date)" if kind == "quarterly" else ""))}</div><div class="per">{html.escape(sub_label)}</div></td></tr><tr><td class="gl"><b>At a glance:</b> {glance_txt}</td></tr>{"".join(blocks)}<tr><td class="ft">From the Analytics tab of <a class="fa" href="https://social.catholicdoorway.com/#analytics">Social Posts</a>. Days are counted in UTC.</td></tr></table></td></tr></table></body></html>"""
    page = inline(page, css, bg)
    subject = f"Catholic Doorway {title} {label}" + (" (Year to Date)" if kind == "quarterly" else "")
    text = f"{subject}\n\n" + html.unescape(glance_txt.replace("<b>", "").replace("</b>", "")) + "\n\nOpen this email in an HTML-capable mail app to see the full report, or see https://social.catholicdoorway.com/#analytics\n"
    return subject, page, text


def inline(page, css, bg):
    """Gmail drops <style> blocks, so every class becomes an inline style (plus bgcolor on tables)."""
    import re

    def one(m):
        tag, attrs = m.group(1), m.group(2)
        cm = re.search(r' class="([a-z]+)"', attrs)
        if not cm:
            return m.group(0)
        name = cm.group(1)
        attrs = attrs.replace(cm.group(0), "")
        rule = css.get(name, "")
        sm = re.search(r' style="([^"]*)"', attrs)
        if sm:
            attrs = attrs.replace(sm.group(0), f' style="{rule};{sm.group(1)}"')
        else:
            attrs += f' style="{rule}"'
        if name in bg and "bgcolor=" not in attrs:
            attrs += f' bgcolor="{bg[name]}"'
        return f"<{tag}{attrs}>"

    return re.sub(r"<([a-z0-9]+)((?: [^>]*)?)>", one, page)


def make(kind, today, base, tok, qtd=False):
    """Build one report. qtd: quarterly covers the current quarter up to yesterday (for on-demand runs
    when the last full quarter ended before launch)."""
    start, end, pstart = periods(kind, today)
    if kind == "quarterly" and (qtd or end < LAUNCH):
        start = quarter_start(today)
        end = today - dt.timedelta(days=1)
        pstart = quarter_start(start - dt.timedelta(days=1))
    main_rep = numbers(fetch(base, tok, start, end, pstart))
    ytd, ytd_label = None, ""
    if kind == "quarterly":
        # Year to date = the months of the year added up, each asked for the way the monthly
        # report asks (so they come from the saved copies once Cloudflare no longer keeps the days).
        parts, m = [], max(dt.date(end.year, 1, 1), LAUNCH)
        while m <= end:
            parts.append(numbers(fetch(base, tok, m, min(month_end(m), end), prev_month(m))))
            m = month_end(m) + dt.timedelta(days=1)
        ytd = add_up(parts)
        ytd_label = f"year to date since {fmt_day(max(dt.date(end.year, 1, 1), LAUNCH))}"
        if end < quarter_end(start):
            global period_label
            orig = period_label
            period_label = lambda k, s, e: orig(k, s, e) + (" so far" if k == "quarterly" else "")
            try:
                return build(kind, start, end, main_rep, ytd, ytd_label)
            finally:
                period_label = orig
    return build(kind, start, end, main_rep, ytd, ytd_label)


def quarter_end(d):
    return month_end(dt.date(d.year, quarter_start(d).month + 2, 1))


def combine(reports, today):
    """One email holding several reports, built from the same template pieces as the single reports
    (dark table-cell banner with bgcolor, At a glance line, cards), so Gmail shows it the same way.
    Never hand-write email HTML with div backgrounds: Gmail drops them and the light header text vanishes."""
    import re
    names = {"weekly": "Weekly", "monthly": "Monthly", "quarterly": "Quarterly"}
    rows, texts = [], []
    for kind, (subject, page, text) in reports:
        a = page.index("<b>At a glance:</b>")
        a = page.rindex("<tr>", 0, a)
        b = page.rindex('<tr><td style="font-family:' + SANS + ';font-size:12px')
        label = re.search(r'margin:0 0 6px">([^<]*)</div>', page).group(1)
        rows.append(f'<tr><td bgcolor="{NAVY}" style="font-family:{SANS};background:{NAVY};padding:14px 20px;border-radius:12px;margin-top:18px"><div style="font-size:18px;font-weight:700;color:{GOLD_SOFT}">{names[kind]}: {label}</div></td></tr>' + page[a:b])
        texts.append(text.split("\n\nOpen this email")[0])
    title = "Catholic Doorway Analytics Reports"
    when = f"{today.strftime('%A')}, {fmt_day(today)}"
    page = f"""<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;padding:0;background:{BG}"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="{BG}" style="font-family:{SANS};background:{BG};color:{INK}"><tr><td align="center" style="padding:16px 10px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:680px"><tr><td bgcolor="{NAVY_DEEP}" style="font-family:{SANS};background:{NAVY_DEEP};padding:28px 28px 24px;border-radius:14px 14px 0 0"><div style="font-family:{SERIF};font-size:32px;line-height:1.15;font-weight:600;color:#ffffff;margin:0 0 8px">{title}</div><div style="font-size:20px;font-weight:700;color:{GOLD_SOFT};margin:0 0 6px">{" , ".join(names[k] for k, _ in reports).replace(" , ", ", ")}</div><div style="font-size:16px;color:#d9dfeb">{html.escape(when)}</div></td></tr><tr><td style="padding:8px 0"></td></tr>{"<tr><td style='padding:10px 0'></td></tr>".join(rows)}<tr><td style="font-family:{SANS};font-size:12px;color:{INK_SOFT};text-align:center;padding:14px 8px 26px;line-height:1.5">From the Analytics tab of <a href="https://social.catholicdoorway.com/#analytics" style="color:#24407a">Social Posts</a>. Days are counted in UTC.</td></tr></table></td></tr></table></body></html>"""
    subject = f"{title}: " + ", ".join(names[k] for k, _ in reports) + f" ({fmt_day(today)})"
    text = subject + "\n\n" + "\n\n".join(texts) + "\n\nOpen this email in an HTML-capable mail app to see the full reports, or see https://social.catholicdoorway.com/#analytics\n"
    return subject, page, text


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("kind", choices=["weekly", "monthly", "quarterly", "combined"])
    ap.add_argument("--today")
    ap.add_argument("--out", default="report-out")
    ap.add_argument("--base", default="https://social.catholicdoorway.com")
    ap.add_argument("--qtd", action="store_true", help="quarterly: current quarter to date")
    a = ap.parse_args()
    today = dt.date.fromisoformat(a.today) if a.today else dt.datetime.now(ZoneInfo("America/Chicago")).date()
    tok = token()
    if a.kind == "combined":
        subject, page, text = combine([(k, make(k, today, a.base, tok, a.qtd)) for k in ("weekly", "monthly", "quarterly")], today)
    else:
        subject, page, text = make(a.kind, today, a.base, tok, a.qtd)
    os.makedirs(a.out, exist_ok=True)
    for name, body in (("subject.txt", subject), ("report.html", page), ("report.txt", text)):
        with open(os.path.join(a.out, name), "w") as fh:
            fh.write(body)
    print(subject)
    print(os.path.abspath(os.path.join(a.out, "report.html")))


if __name__ == "__main__":
    main()
