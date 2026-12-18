# Social Posts (catholicdoorway-social Worker)

Private posting page at https://social.catholicdoorway.com. Write a post once, preview it, approve it.
Facebook (and Instagram once linked) post through Meta's Graph API; X and TikTok finish from a phone's share button.

This is Social Posts 1.0.0 trimmed for Catholic Doorway: only Facebook, Instagram, X and TikTok,
gold accent, links to catholicdoorway.com, and an optional `post_on` date (YYYY-MM-DD) on drafts,
shown as "planned for ..." in the list.

Since 1.6.0 each post's date can be changed by hand: a "Post on" date box on every To do row and a
"Posting date" card on the post page (`POST /api/posts/<id>/date` with `{"post_on":"YYYY-MM-DD"}`,
signed-in session only, any status except posted). Only that post moves; the rest of the week stays.
The weekly scripts don't read dates back: `send_drafts.py` only creates drafts once per week folder
(`sent.txt`), so a date moved in Social Posts is never reset or re-sent. `plan.json` keeps the
original date, which only matters for picking the next video's look.

It is a separate Worker from the website. Nothing in `site/` uses it.

- Edit `src/server.js` / `src/app.html`, then `cd src && python3 build.py` to rebuild `worker.js`.
- Deploy by uploading `worker.js` to the `catholicdoorway-social` Worker (KV binding `SOCIAL`,
  secrets `ADMIN_PASSWORD`, `SESSION_SECRET`, `DRAFTS_TOKEN`, text var `SITE_NAME`).
- Drafts API: `POST /api/media` (raw JPEG) then `POST /api/drafts` with
  `{"kind":"photo","platforms":[...],"media":[key],"caption":"...","post_on":"2026-11-23"}`,
  both with `Authorization: Bearer <DRAFTS_TOKEN>`.

## Coach notes (1.1.0)

Drafts can carry an optional `coach` object from the posting skills (content-coach, post-writer,
post-grader, viral-hooks, repurpose, brand-brief): score, hook pattern, why it works, scorecard,
fixes, and up to 3 alternate captions. The draft page shows it as "Coach notes" with a
"Use this version" button that swaps an alternate in (the old text is kept as an alternate).
Editing the text by hand keeps the notes and marks the score as being for the earlier wording.
`brand-brief.md` holds the voice and the House Rules; the House Rules win over skill defaults.

License: GPL-2.0-or-later.

## Analytics tab (1.6.0)

Shows how catholicdoorway.com is doing: visits, page views, a by-day chart, top pages, referrers,
countries, devices and browsers from Cloudflare Web Analytics (the beacon in every page footer),
and optionally Google Search Console clicks, impressions and top searches. Numbers are cached in KV
for 10 minutes (`analytics:<days>`); Refresh skips the cache. Tokens never reach the page.

- `CF_API_TOKEN` (secret): Cloudflare API token, Account permissions **Account Analytics: Read** and
  **Account Settings: Read** (the second lets the Worker find the Web Analytics site by its beacon token).
- `CF_ACCOUNT_ID` / `CF_SITE_TAG` (text, optional): skip the lookups.
- `GSC_SERVICE_ACCOUNT` (secret, optional): the whole Google service account JSON key; add the
  service account's email as a user on the `sc-domain:catholicdoorway.com` property.
  `GSC_SITE` (text) overrides the property.

The Worker reads the Web Analytics field names from the GraphQL schema (cached a week in KV as
`cf_rum_schema_v2`), so a renamed field drops one breakdown instead of breaking the tab.
### Social media on the Analytics tab

- **Facebook and Instagram** use the Page connection from Settings. It needs two more permissions
  than posting: `read_insights` and `instagram_manage_insights` (connect again after adding them).
  Page metrics: `page_media_view`, `page_total_media_view_unique`, `page_post_engagements`,
  `page_video_views`, `page_daily_follows_unique`, `page_daily_unfollows_unique` (one call per metric,
  90-day chunks). Instagram: `views`, `reach`, `accounts_engaged`, `total_interactions`,
  `follows_and_unfollows` (`metric_type=total_value`, 30-day chunks), plus per-post `views` and
  `total_interactions`. Facebook gives Page numbers only from 100 likes, Instagram follows only from
  100 followers; the tiles show a dash until then.
- **TikTok** uses its own TikTok developer app (Login Kit, scopes `user.info.basic`,
  `user.info.stats`, `video.list`). Redirect URI: `https://social.catholicdoorway.com/api/tiktok/callback/`.
  Secrets `TIKTOK_CLIENT_KEY` and `TIKTOK_CLIENT_SECRET`. Tokens live in KV `tiktok` and refresh
  themselves. TikTok only gives running totals, so a snapshot is saved once a day in KV `tt_snaps`
  (by a daily Cron Trigger on the Worker if one is set, otherwise on the first Analytics visit of the
  day); gains count from the first snapshot.


## Analytics periods and report emails

- The Analytics tab has a **Show** list: Today / last 7, 30, 90 days, the last weeks (Monday to Sunday),
  this month so far, past months, and year to date. Fixed periods come from `GET /api/report?from=&to=[&pfrom=]`
  (UTC days, both ends included), compared with the period before. Finished periods are kept in KV for 400 days.
- `/api/report` also accepts the drafts token (read only), so `analytics_report.py weekly|monthly|quarterly`
  can build the emailed report (`report.html`, `report.txt`, `subject.txt`). It sends nothing itself.
  Quarterly = the last quarter plus year-to-date totals, added up month by month.
