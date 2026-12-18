/**
 * Social Posts — a Cloudflare Worker.
 *
 * Write a post once, preview it for every platform, approve it. Facebook and
 * Instagram post automatically through Meta's Graph API (free). X, YouTube,
 * TikTok and Pinterest finish from a phone's share button (free).
 *
 * Needs (Worker → Settings → Variables and Bindings):
 *   SOCIAL          KV namespace binding (required)
 *   ADMIN_PASSWORD  secret: the sign-in password (required)
 *   SESSION_SECRET  secret: any long random text (optional, recommended)
 *   DRAFTS_TOKEN    secret: lets Claude or a script leave drafts (optional)
 *   SITE_NAME       text: shown on the page (optional)
 *
 * Version 1.6.0-cd (Catholic Doorway; Articles tab for This Week in the Church; Analytics tab for the website plus Facebook, Instagram and TikTok numbers: Facebook, Instagram, X, TikTok only; optional post_on date on drafts, editable per post from To do). License: GPL-2.0-or-later.
 */

const VERSION = '1.0.0';
const GRAPH = 'https://graph.facebook.com/';
const MAX_MEDIA = 25 * 1024 * 1024; // Workers KV value limit.
const PLATFORMS = {
	facebook: { label: 'Facebook', photo: true, video: true },
	instagram: { label: 'Instagram', photo: true, video: true },
	x: { label: 'X (Twitter)', photo: true, video: true },
	tiktok: { label: 'TikTok', photo: true, video: true },
};
const DEFAULT_SETTINGS = {
	test_mode: true,
	site_name: '',
	site_link: 'https://catholicdoorway.com',
	accent: '#a8802f',
	facebook_via: 'meta',
	instagram_via: 'meta',
	default_platforms: ['facebook', 'instagram'],
	graph_version: 'v24.0',
	meta_page_id: '',
	meta_page: '',
	meta_token: '',
	meta_ig_id: '',
	meta_ig_user: '',
	meta_at: 0,
};

const APP_HTML = "<!DOCTYPE html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n<meta name=\"robots\" content=\"noindex, nofollow\">\n<title>Social Posts</title>\n<script>try{var t=localStorage.getItem(\"cd-theme\");if(t===\"dark\"||t===\"light\")document.documentElement.setAttribute(\"data-theme\",t)}catch(e){}</script>\n<style>\n:root{--accent:#2563eb;--ink:#16181d;--muted:#5d6470;--line:#e2e5ea;--bg:#f6f7f9;--card:#fff;--surface:#fff;color-scheme:light;--ok:#157f3b;--bad:#b42318;--warn:#a15c07;--radius:12px}\n*{box-sizing:border-box}\nhtml,body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 -apple-system,BlinkMacSystemFont,\"Segoe UI\",Roboto,Helvetica,Arial,sans-serif}\na{color:var(--accent)}\nbutton,input,select,textarea{font:inherit;color:inherit}\n.bar{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 16px;background:var(--barbg,#16181d);color:#fff;border-bottom:3px solid var(--accent)}\n.bar strong{font-size:17px}\n.bar .who{font-size:14px;opacity:.9}\n.bar button{background:none;border:0;color:#fff;text-decoration:underline;cursor:pointer;padding:0 0 0 6px}\nmain{max-width:1080px;margin:0 auto;padding:20px 16px 60px}\nh1{font-size:24px;margin:4px 0 16px}\nh2{font-size:18px;margin:0 0 12px}\n.card{background:var(--card);border:1px solid var(--line);border-radius:var(--radius);padding:18px;margin:0 0 16px}\n.banner{border-left:4px solid var(--accent);background:var(--surface);padding:10px 14px;border-radius:8px;margin:0 0 16px;font-size:15px}\n.banner.test{border-color:var(--warn);background:#fff8eb}\n.msg{padding:10px 14px;border-radius:8px;margin:0 0 16px;font-size:15px}\n.msg.ok{background:#e9f7ee;color:var(--ok)}\n.msg.err{background:#fdecea;color:var(--bad)}\n.tabs{display:flex;gap:6px;flex-wrap:wrap;margin:0 0 16px}\n.tabs a{padding:8px 14px;border-radius:999px;background:var(--surface);border:1px solid var(--line);text-decoration:none;color:var(--ink);font-weight:600;font-size:15px}\n.tabs a.on{background:var(--accent);border-color:var(--accent);color:#fff}\n.btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:44px;padding:8px 18px;border-radius:10px;border:1px solid var(--accent);background:var(--accent);color:#fff;font-weight:600;cursor:pointer;text-decoration:none}\n.btn.ghost{background:var(--surface);color:var(--accent)}\n.btn.danger{background:var(--surface);color:var(--bad);border-color:#f0c6c2}\n.btn:disabled{opacity:.6;cursor:wait}\n.row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}\nlabel.field{display:block;font-weight:600;margin:14px 0 6px}\ninput[type=text],input[type=password],input[type=url],textarea,select{width:100%;padding:10px 12px;border:1px solid #c9ced6;border-radius:8px;background:var(--surface)}\ntextarea{min-height:140px;resize:vertical}\n.hint{color:var(--muted);font-size:14px;margin:6px 0 0}\n.art{border-top:1px solid var(--line);padding:14px 0}.art:first-of-type{border-top:0}.art h3{margin:4px 0}.art p{margin:0 0 8px}\n.counts{display:flex;gap:12px;flex-wrap:wrap;font-size:13px;color:var(--muted);margin-top:4px}\n.counts .over{color:var(--bad);font-weight:700}\n.seg{display:inline-flex;border:1px solid var(--line);border-radius:10px;overflow:hidden;background:var(--surface)}\n.seg button{border:0;background:none;padding:10px 18px;font-weight:600;cursor:pointer;min-height:44px}\n.seg button.on{background:var(--accent);color:#fff}\n.plats{display:flex;flex-wrap:wrap;gap:8px}\n.plats label{display:flex;align-items:center;gap:8px;border:1px solid var(--line);border-radius:10px;padding:8px 12px;background:var(--surface);cursor:pointer;min-height:44px}\n.thumbs{display:flex;flex-wrap:wrap;gap:10px;margin:10px 0}\n.thumb{position:relative;width:104px;height:104px;border-radius:10px;overflow:hidden;background:#e9ecf0;border:1px solid var(--line)}\n.thumb img,.thumb video{width:100%;height:100%;object-fit:cover;display:block}\n.thumb .x{position:absolute;top:4px;right:4px;width:28px;height:28px;border-radius:50%;border:0;background:rgba(0,0,0,.65);color:#fff;cursor:pointer;font-size:16px;line-height:1}\n.thumb .mv{position:absolute;bottom:4px;left:4px;width:28px;height:28px;border-radius:50%;border:0;background:rgba(0,0,0,.65);color:#fff;cursor:pointer}\n.thumb .bar2{position:absolute;left:0;right:0;bottom:0;height:5px;background:rgba(0,0,0,.2)}\n.thumb .bar2 i{display:block;height:100%;background:var(--accent);width:0}\n.drop{border:2px dashed #c9ced6;border-radius:12px;padding:18px;text-align:center;background:var(--surface);cursor:pointer}\n.drop.hot{border-color:var(--accent);background:#eef3ff}\ntable.list{width:100%;border-collapse:collapse;font-size:15px}\ntable.list th,table.list td{text-align:left;padding:10px 8px;border-bottom:1px solid var(--line);vertical-align:top}\ntable.list a{font-weight:600}\n.pill{display:inline-block;padding:2px 10px;border-radius:999px;font-size:13px;font-weight:600;background:#eef0f3;color:var(--muted);white-space:nowrap}\n.pill.draft{background:#fff1d6;color:var(--warn)}\n.pill.sent{background:#e2f5e9;color:var(--ok)}\n.coach{border-color:#e6d3a3;background:#fffdf7}\n.coach .score{display:inline-flex;align-items:baseline;gap:2px;font-weight:700;font-size:28px;color:var(--accent)}\n.coach .score small{font-size:15px;color:var(--muted);font-weight:600}\n.coach .sc{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:4px 16px;margin:10px 0 0;padding:0;list-style:none;font-size:14px;color:var(--muted)}\n.coach .sc b{color:var(--ink)}\n.coach .alt{border:1px solid var(--line);border-radius:10px;padding:10px 12px;margin:10px 0 0;background:var(--surface)}\n.coach .alt p{margin:0 0 8px;white-space:pre-wrap}\n.coach details{margin-top:10px}\n.sc-hi,.sc-mid,.sc-lo{display:inline-block;font-weight:800;border-radius:999px;padding:1px 9px;line-height:1.5}\n.sc-hi{background:#16a34a;color:#fff}.sc-mid{background:#facc15;color:#1f1a00}.sc-lo{background:#dc2626;color:#fff}\n.coach .score.sc-hi,.coach .score.sc-mid,.coach .score.sc-lo{font-size:26px;padding:4px 16px}\n.coach .score.sc-hi small,.coach .score.sc-lo small{color:rgba(255,255,255,.85)}.coach .score.sc-mid small{color:#4a3f00}\ntr.day td{background:#f3ead6;color:#5b4413;font-weight:700;font-size:14px;letter-spacing:.04em;text-transform:uppercase;padding:8px 12px}\n.pill.failed{background:#fdecea;color:var(--bad)}\n.pdate{padding:6px 10px;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:var(--ink);min-height:40px;font-size:15px}\n.mvd{margin-top:6px;display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:14px;color:var(--muted)}\n.pill.todo,.pill.processing{background:#e8efff;color:var(--accent)}\n.pv-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:14px}\n.pv{background:var(--surface);border:1px solid var(--line);border-radius:12px;overflow:hidden;margin:0}\n.pv-head{display:flex;gap:10px;align-items:center;padding:12px}\n.av{width:38px;height:38px;border-radius:50%;background:var(--accent);color:#fff;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:14px;flex:none}\n.pv-sub{color:var(--muted);font-size:13px}\n.pv-text{padding:0 12px 12px;white-space:pre-wrap;word-wrap:break-word;font-size:15px}\n.pv-media{position:relative;background:#111}\n.pv-media img,.pv-media video{display:block;width:100%;max-height:420px;object-fit:cover}\n.pv-media .more{position:absolute;right:10px;bottom:10px;background:rgba(0,0,0,.7);color:#fff;border-radius:999px;padding:2px 10px;font-size:13px}\n.pv.instagram .pv-media img{aspect-ratio:4/5}\n.pv.tiktok .pv-media video,.pv.youtube .pv-media video{aspect-ratio:9/16;max-height:480px;object-fit:cover}\n.pv-note{padding:8px 12px;font-size:13px;color:var(--muted);border-top:1px solid var(--line)}\n.pv-note.bad{color:var(--bad)}\n.results{list-style:none;margin:0;padding:0}\n.results li{padding:10px 0;border-bottom:1px solid var(--line)}\n.results li:last-child{border:0}\n.ok{color:var(--ok)}.bad{color:var(--bad)}\n.phone{border:1px solid var(--line);border-radius:12px;padding:14px;margin:10px 0;background:#fbfcfd}\n.phone h3{margin:0 0 6px;font-size:16px}\n.phone .row{margin-top:10px}\n.login{max-width:420px;margin:40px auto}\n.choose label{display:flex;gap:10px;align-items:center;padding:10px;border:1px solid var(--line);border-radius:10px;margin:6px 0;cursor:pointer;background:var(--surface)}\ndetails.howto{margin-top:14px}\ndetails.howto summary{cursor:pointer;font-weight:600}\ndetails.howto li{margin:6px 0}\ncode{background:#eef0f3;border-radius:4px;padding:1px 5px;font-size:14px}\n.empty{color:var(--muted);padding:12px 0}\n.an-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin:0 0 16px}\n.an-tile{background:var(--card);border:1px solid var(--line);border-radius:var(--radius);padding:14px 16px}\n.an-tile .k{font-size:14px;color:var(--muted);font-weight:600}\n.an-tile .v{font-size:30px;font-weight:700;line-height:1.2;font-variant-numeric:tabular-nums}\n.an-tile .d{display:block;font-size:13px;color:var(--muted);margin-top:4px}\n.an-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:16px;margin:0 0 16px}.an-grid .card{margin:0}@media (max-width:600px){.an-grid{grid-template-columns:1fr}}\n.an-list{width:100%;border-collapse:collapse;font-size:15px}\n.an-list td{padding:7px 4px;border-bottom:1px solid var(--line);vertical-align:middle}\n.an-list td.n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums;width:1%}\n.an-list .nm{word-break:break-all}\n.an-h{font-size:22px;margin:28px 0 12px}.an-sub{font-size:17px;margin:16px 0 10px;display:flex;align-items:center;gap:8px}.dot{width:12px;height:12px;border-radius:50%;display:inline-block}.dot.fb{background:#1877f2}.dot.ig{background:#d62976}.an-posts{list-style:none;margin:0;padding:0}.an-posts li{display:flex;gap:14px;align-items:flex-start;padding:12px 0;border-bottom:1px solid var(--line)}.an-posts li:last-child{border-bottom:0}.an-posts img,.an-posts .ph{width:64px;height:64px;border-radius:8px;object-fit:cover;flex:none;background:var(--line)}.an-posts .t{overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}a.bad{color:var(--bad)}\n.an-bar{height:4px;border-radius:0 4px 4px 0;background:var(--accent);opacity:.75;margin-top:4px}\n.an-plot{display:grid;grid-template-columns:auto 1fr;gap:8px}.an-y{position:relative;width:36px;height:200px;font-size:12px;color:var(--muted);font-variant-numeric:tabular-nums}.an-y span{position:absolute;right:0;transform:translateY(50%)}\n.an-chart{position:relative;min-width:0}.an-chart svg{display:block;width:100%;height:200px}.an-axis span{white-space:nowrap}.an-axis.even span{flex:1;text-align:center}@media (max-width:600px){.an-axis.even span:nth-child(even){visibility:hidden}.seg button{padding:10px 12px}}.an-bar.soc{opacity:.4}\n.an-chart rect.b{fill:var(--accent)}.an-chart rect.hit{fill:transparent;cursor:default}.an-chart rect.hit:hover+rect.b,.an-chart g:hover rect.b{opacity:.75}\n.an-axis{display:flex;justify-content:space-between;font-size:12px;color:var(--muted);margin-top:4px}\n.an-chart line{stroke:var(--line);stroke-width:1;vector-effect:non-scaling-stroke}.an-chart text{fill:var(--muted);font-size:11px}\n.an-tip{position:absolute;pointer-events:none;background:var(--ink);color:var(--bg);font-size:13px;padding:6px 10px;border-radius:8px;white-space:nowrap;transform:translate(-50%,-110%);display:none}\n.up{color:var(--ok)}.down{color:var(--bad)}\n@media (max-width:600px){h1{font-size:21px}.card{padding:14px}table.list .hide-s{display:none}.btn{width:100%}.row .btn{flex:1 1 auto}}\n\n/* Dark mode: follows the device unless the moon/sun button picked one (saved per browser). */\n@media (prefers-color-scheme: dark){\n:root:not([data-theme=\"light\"]){--ink:#ece7dc;--muted:#b9b3a6;--line:#2c3243;--bg:#12151d;--card:#1c2130;--surface:#1c2130;--ok:#5cc983;--bad:#f2867c;--warn:#e2b25a;--accent:#d4b26a !important;--barbg:#0c0f16;color-scheme:dark}\n:root:not([data-theme=\"light\"]) .banner.test{background:#2c2617}:root:not([data-theme=\"light\"]) .msg.ok{background:#16301f}:root:not([data-theme=\"light\"]) .msg.err{background:#3a1d1b}\n:root:not([data-theme=\"light\"]) .btn,:root:not([data-theme=\"light\"]) .tabs a.on,:root:not([data-theme=\"light\"]) .seg button.on{color:#14171f}:root:not([data-theme=\"light\"]) .btn.ghost,:root:not([data-theme=\"light\"]) .btn.danger{color:var(--accent)}:root:not([data-theme=\"light\"]) .btn.danger{color:var(--bad);border-color:#5a2b28}\n:root:not([data-theme=\"light\"]) input[type=text],:root:not([data-theme=\"light\"]) input[type=password],:root:not([data-theme=\"light\"]) input[type=url],:root:not([data-theme=\"light\"]) textarea,:root:not([data-theme=\"light\"]) select{border-color:#3a4152;color:var(--ink)}\n:root:not([data-theme=\"light\"]) .drop{border-color:#3a4152}:root:not([data-theme=\"light\"]) .drop.hot{background:#232a3d}:root:not([data-theme=\"light\"]) .thumb{background:#262c3b}\n:root:not([data-theme=\"light\"]) .pill{background:#262c3b}:root:not([data-theme=\"light\"]) .pill.draft{background:#3b3018}:root:not([data-theme=\"light\"]) .pill.sent{background:#183522}:root:not([data-theme=\"light\"]) .pill.failed{background:#3a1d1b}:root:not([data-theme=\"light\"]) .pill.todo,:root:not([data-theme=\"light\"]) .pill.processing{background:#1f2a44}\n:root:not([data-theme=\"light\"]) .coach{border-color:#4a3f22;background:#1f1c14}:root:not([data-theme=\"light\"]) tr.day td{background:#2a2416;color:#e2c37c}\n:root:not([data-theme=\"light\"]) .phone{background:#181c27}:root:not([data-theme=\"light\"]) code{background:#262c3b}:root:not([data-theme=\"light\"]) .av{color:#14171f}:root:not([data-theme=\"light\"]) .drop.hot{border-color:var(--accent)}\n}\n:root[data-theme=\"dark\"]{--ink:#ece7dc;--muted:#b9b3a6;--line:#2c3243;--bg:#12151d;--card:#1c2130;--surface:#1c2130;--ok:#5cc983;--bad:#f2867c;--warn:#e2b25a;--accent:#d4b26a !important;--barbg:#0c0f16;color-scheme:dark}\n:root[data-theme=\"dark\"] .banner.test{background:#2c2617}:root[data-theme=\"dark\"] .msg.ok{background:#16301f}:root[data-theme=\"dark\"] .msg.err{background:#3a1d1b}\n:root[data-theme=\"dark\"] .btn,:root[data-theme=\"dark\"] .tabs a.on,:root[data-theme=\"dark\"] .seg button.on{color:#14171f}:root[data-theme=\"dark\"] .btn.ghost,:root[data-theme=\"dark\"] .btn.danger{color:var(--accent)}:root[data-theme=\"dark\"] .btn.danger{color:var(--bad);border-color:#5a2b28}\n:root[data-theme=\"dark\"] input[type=text],:root[data-theme=\"dark\"] input[type=password],:root[data-theme=\"dark\"] input[type=url],:root[data-theme=\"dark\"] textarea,:root[data-theme=\"dark\"] select{border-color:#3a4152;color:var(--ink)}\n:root[data-theme=\"dark\"] .drop{border-color:#3a4152}:root[data-theme=\"dark\"] .drop.hot{background:#232a3d}:root[data-theme=\"dark\"] .thumb{background:#262c3b}\n:root[data-theme=\"dark\"] .pill{background:#262c3b}:root[data-theme=\"dark\"] .pill.draft{background:#3b3018}:root[data-theme=\"dark\"] .pill.sent{background:#183522}:root[data-theme=\"dark\"] .pill.failed{background:#3a1d1b}:root[data-theme=\"dark\"] .pill.todo,:root[data-theme=\"dark\"] .pill.processing{background:#1f2a44}\n:root[data-theme=\"dark\"] .coach{border-color:#4a3f22;background:#1f1c14}:root[data-theme=\"dark\"] tr.day td{background:#2a2416;color:#e2c37c}\n:root[data-theme=\"dark\"] .phone{background:#181c27}:root[data-theme=\"dark\"] code{background:#262c3b}:root[data-theme=\"dark\"] .av{color:#14171f}:root[data-theme=\"dark\"] .drop.hot{border-color:var(--accent)}\n.bar .themebtn{background:none;border:1px solid rgba(255,255,255,.35);color:#fff;border-radius:999px;width:34px;height:34px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;margin-left:10px;padding:0;text-decoration:none}\n.bar .themebtn svg{width:18px;height:18px}\n.bar .right{display:flex;align-items:center}\n</style>\n</head>\n<body>\n<header class=\"bar\"><strong id=\"brand\">Social Posts</strong><span class=\"right\"><span class=\"who\" id=\"who\"></span><button type=\"button\" class=\"themebtn\" id=\"themebtn\" aria-label=\"Switch light or dark mode\" title=\"Light or dark mode\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z\"/></svg></button></span></header>\n<main id=\"app\"><p class=\"empty\">Loading\u2026</p></main>\n<script>\ndocument.getElementById('themebtn').onclick = function () {\n\tvar r = document.documentElement, cur = r.getAttribute('data-theme') || (window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');\n\tvar next = cur === 'dark' ? 'light' : 'dark'; r.setAttribute('data-theme', next);\n\ttry { localStorage.setItem('cd-theme', next); } catch (e) {}\n};\n(function () {\n\t'use strict';\n\tvar S = { settings: null, platforms: {}, posts: [], who: '' };\n\tvar app = document.getElementById('app');\n\tvar draft = null; // Compose state.\n\n\tfunction esc(s) {\n\t\treturn String(s == null ? '' : s).replace(/[&<>\"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;', \"'\": '&#39;' }[c]; });\n\t}\n\tfunction api(method, path, body) {\n\t\tvar opt = { method: method, headers: { 'X-SP': '1' }, credentials: 'same-origin' };\n\t\tif (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }\n\t\treturn fetch(path, opt).then(function (r) {\n\t\t\treturn r.json().catch(function () { return {}; }).then(function (d) {\n\t\t\t\tif (r.status === 401) { showLogin(); throw new Error(d.error || 'Please sign in.'); }\n\t\t\t\tif (!r.ok) { throw new Error(d.error || ('Error ' + r.status)); }\n\t\t\t\treturn d;\n\t\t\t});\n\t\t});\n\t}\n\tfunction flash(kind, text) {\n\t\tsessionStorageSet('sp_flash', JSON.stringify({ kind: kind, text: text }));\n\t}\n\tfunction sessionStorageSet(k, v) { try { sessionStorage.setItem(k, v); } catch (e) { /* ignore */ } }\n\tfunction takeFlash() {\n\t\tvar v = null;\n\t\ttry { v = sessionStorage.getItem('sp_flash'); sessionStorage.removeItem('sp_flash'); } catch (e) { /* ignore */ }\n\t\tif (!v) { return ''; }\n\t\ttry { var f = JSON.parse(v); return '<div class=\"msg ' + (f.kind === 'ok' ? 'ok' : 'err') + '\">' + esc(f.text) + '</div>'; } catch (e) { return ''; }\n\t}\n\tfunction siteName() { return (S.settings && S.settings.site_name) || 'Social Posts'; }\n\tfunction initials() {\n\t\tvar w = siteName().replace(/[^A-Za-z0-9 ]/g, ' ').trim().split(/\\s+/);\n\t\treturn ((w[0] || 'S').charAt(0) + (w[1] ? w[1].charAt(0) : '')).toUpperCase();\n\t}\n\tfunction when(t) {\n\t\tif (!t) { return ''; }\n\t\tvar d = new Date(t);\n\t\treturn d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ', ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });\n\t}\n\tfunction postOn(d) { var t = new Date(d + 'T12:00:00'); return isNaN(t) ? d : t.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' }); }\n\tfunction label(p) { return (S.platforms[p] && S.platforms[p].label) || p; }\n\tfunction statusPill(st) {\n\t\tvar t = { draft: 'Waiting for approval', todo: 'Finish on phone', processing: 'Processing', failed: 'Needs attention', sent: 'Posted' }[st] || st;\n\t\treturn '<span class=\"pill ' + esc(st) + '\">' + esc(t) + '</span>';\n\t}\n\tfunction mediaSrc(m, ig) { return '/m/' + (ig && m.ig_key ? m.ig_key : m.key); }\n\n\t/* ---------------- Sign-in ---------------- */\n\tfunction showLogin(err) {\n\t\tdocument.getElementById('who').innerHTML = '';\n\t\tapp.innerHTML = '<div class=\"login card\"><h1>Social Posts</h1><p>Sign in to write and approve posts.</p>' +\n\t\t\t(err ? '<div class=\"msg err\">' + esc(err) + '</div>' : '') +\n\t\t\t'<form id=\"lf\"><label class=\"field\" for=\"ln\">Your name</label><input type=\"text\" id=\"ln\" autocomplete=\"name\" placeholder=\"So posts show who wrote them\">' +\n\t\t\t'<label class=\"field\" for=\"lp\">Password</label><input type=\"password\" id=\"lp\" autocomplete=\"current-password\" required>' +\n\t\t\t'<label style=\"display:flex;gap:8px;align-items:center;margin:14px 0\"><input type=\"checkbox\" id=\"lr\" checked> Keep me signed in on this device</label>' +\n\t\t\t'<button class=\"btn\" type=\"submit\" style=\"width:100%\">Sign in</button></form></div>';\n\t\ttry { document.getElementById('ln').value = localStorage.getItem('sp_name') || ''; } catch (e) { /* ignore */ }\n\t\tdocument.getElementById('lf').onsubmit = function (e) {\n\t\t\te.preventDefault();\n\t\t\tvar name = document.getElementById('ln').value;\n\t\t\ttry { localStorage.setItem('sp_name', name); } catch (er) { /* ignore */ }\n\t\t\tvar b = this.querySelector('button'); b.disabled = true;\n\t\t\tfetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ name: name, password: document.getElementById('lp').value, remember: document.getElementById('lr').checked }) })\n\t\t\t\t.then(function (r) { return r.json().then(function (d) { if (!r.ok) { throw new Error(d.error || 'Sign-in failed.'); } }); })\n\t\t\t\t.then(load).catch(function (er) { showLogin(er.message); });\n\t\t};\n\t}\n\n\t/* ---------------- Load + route ---------------- */\n\tfunction load() {\n\t\treturn fetch('/api/state', { credentials: 'same-origin' }).then(function (r) {\n\t\t\tif (r.status === 401) { showLogin(); return null; }\n\t\t\treturn r.json().then(function (d) {\n\t\t\t\tif (!r.ok) { throw new Error(d.error || 'Could not load.'); }\n\t\t\t\tS = d;\n\t\t\t\tdocument.documentElement.style.setProperty('--accent', S.settings.accent || '#2563eb');\n\t\t\t\tdocument.getElementById('brand').textContent = siteName();\n\t\t\t\tdocument.title = 'Social Posts \u00b7 ' + siteName();\n\t\t\t\tdocument.getElementById('who').innerHTML = '<a href=\"https://catholicdoorway.com/my-links-fd50805aa3\" target=\"_blank\" rel=\"noopener noreferrer\" style=\"color:#fff\">My sites</a> \u00b7 ' + esc(S.who) + ' \u00b7 <button type=\"button\" id=\"so\">Sign out</button>';\n\t\t\t\tdocument.getElementById('so').onclick = function () { api('POST', '/api/logout', {}).then(function () { showLogin(); }); };\n\t\t\t\trender();\n\t\t\t\trefreshArtCount();\n\t\t\t\treturn d;\n\t\t\t});\n\t\t}).catch(function (e) { app.innerHTML = '<div class=\"msg err\">' + esc(e.message) + '</div>'; });\n\t}\n\twindow.addEventListener('hashchange', function () { if (S.settings) { render(); } });\n\n\tfunction render() {\n\t\tvar h = location.hash.replace(/^#/, '') || 'new';\n\t\tvar todo = S.posts.filter(function (p) { return p.status !== 'sent'; }).length;\n\t\tvar tabs = [['new', 'New post'], ['todo', 'To do' + (todo ? ' (' + todo + ')' : '')], ['articles', artTab()], ['analytics', 'Analytics'], ['history', 'History'], ['settings', 'Settings']];\n\t\tvar top = '<h1>Social Posts</h1>' + takeFlash();\n\t\tif (S.settings.test_mode) {\n\t\t\ttop += '<div class=\"banner test\"><strong>Test mode is on.</strong> Nothing will be posted. Approving shows exactly what would have been sent. Turn it off under <a href=\"#settings\">Settings</a> when you are ready.</div>';\n\t\t}\n\t\ttop += '<nav class=\"tabs\">' + tabs.map(function (t) { return '<a href=\"#' + t[0] + '\" class=\"' + (h === t[0] || (h.indexOf(t[0]) === 0 && t[0] !== 'new') ? 'on' : '') + '\">' + esc(t[1]) + '</a>'; }).join('') + '</nav>';\n\t\tif (h.indexOf('post/') === 0) { return viewPost(top, h.slice(5)); }\n\t\tif (h.indexOf('edit/') === 0) { return viewCompose(top, h.slice(5)); }\n\t\tif (h === 'todo') { return viewList(top, 'todo'); }\n\t\tif (h === 'history') { return viewList(top, 'history'); }\n\t\tif (h === 'articles') { return viewArticles(top); }\n\t\tif (h === 'analytics') { return viewAnalytics(top); }\n\t\tif (h === 'settings') { return viewSettings(top); }\n\t\treturn viewCompose(top, '');\n\t}\n\n\t/* ---------------- Lists ---------------- */\n\tfunction viewList(top, which) {\n\t\tvar rows = S.posts.filter(function (p) { return which === 'todo' ? p.status !== 'sent' : true; });\n\t\tif (which === 'todo') {\n\t\t\t// Next in line first: by post date (undated last), then the photo post before the TikTok video.\n\t\t\trows = rows.slice().sort(function (a, b) {\n\t\t\t\tvar da = a.post_on || '9999-99-99', db = b.post_on || '9999-99-99';\n\t\t\t\tif (da !== db) { return da < db ? -1 : 1; }\n\t\t\t\tvar ka = a.kind === 'video' ? 1 : 0, kb = b.kind === 'video' ? 1 : 0;\n\t\t\t\treturn ka !== kb ? ka - kb : a.created - b.created;\n\t\t\t});\n\t\t}\n\t\tvar html = top + '<div class=\"card\"><h2>' + (which === 'todo' ? 'Waiting on you' : 'All posts') + '</h2>';\n\t\tif (!rows.length) {\n\t\t\thtml += '<p class=\"empty\">' + (which === 'todo' ? 'Nothing waiting. Nice.' : 'No posts yet.') + '</p>';\n\t\t} else {\n\t\t\thtml += '<table class=\"list\"><thead><tr><th>Post</th><th class=\"hide-s\">Goes to</th><th>Status</th><th class=\"hide-s\">When</th></tr></thead><tbody>';\n\t\t\tvar lastDay = null;\n\t\t\trows.forEach(function (p) {\n\t\t\t\tif (which === 'todo' && (p.post_on || '') !== lastDay) {\n\t\t\t\t\tlastDay = p.post_on || '';\n\t\t\t\t\thtml += '<tr class=\"day\"><td colspan=\"4\">' + (lastDay ? esc(postOn(lastDay)) : 'No date set') + '</td></tr>';\n\t\t\t\t}\n\t\t\t\tvar t = p.caption.length > 70 ? p.caption.slice(0, 70) + '\u2026' : p.caption;\n\t\t\t\thtml += '<tr><td><a href=\"#post/' + esc(p.id) + '\">' + esc(t) + '</a><div class=\"hint\">' + (p.kind === 'video' ? '<strong>' + esc(p.platforms.map(label).join(', ')) + ' video</strong>' : '<strong>' + esc(p.platforms.map(label).join(', ')) + '</strong> \u00b7 ' + p.media.length + ' photo' + (p.media.length > 1 ? 's' : '')) + ' \u00b7 by ' + esc(p.author) + (p.post_on ? ' \u00b7 <strong>post on ' + esc(postOn(p.post_on)) + '</strong>' : '') + (p.coach && p.coach.score !== null && p.coach.score !== undefined ? ' \u00b7 ' + scoreTag(p.coach.score) : '') + '</div>' + (which === 'todo' ? '<div class=\"mvd\"><label for=\"pd-' + esc(p.id) + '\">Post on</label><input type=\"date\" class=\"pdate\" id=\"pd-' + esc(p.id) + '\" data-id=\"' + esc(p.id) + '\" value=\"' + esc(p.post_on || '') + '\" aria-label=\"Change the posting date\"></div>' : '') + '</td>' +\n\t\t\t\t\t'<td class=\"hide-s\">' + p.platforms.map(label).map(esc).join(', ') + '</td><td>' + statusPill(p.status) + '</td><td class=\"hide-s\">' + esc(when(p.sent_at || p.created)) + '</td></tr>';\n\t\t\t});\n\t\t\thtml += '</tbody></table>';\n\t\t}\n\t\tapp.innerHTML = html + '</div>';\n\t\tArray.prototype.forEach.call(app.querySelectorAll('input.pdate'), wireDate);\n\t}\n\t// Change one post's date from the To do list or the post page. Only that post moves.\n\tfunction wireDate(inp) {\n\t\tinp.onchange = function () {\n\t\t\tvar id = inp.dataset.id, p = S.posts.filter(function (x) { return x.id === id; })[0];\n\t\t\tif (inp.disabled || !p || inp.value === (p.post_on || '')) { return; }\n\t\t\tinp.disabled = true;\n\t\t\tapi('POST', '/api/posts/' + id + '/date', { post_on: inp.value }).then(function (np) {\n\t\t\t\treplacePost(np);\n\t\t\t\tflash('ok', np.post_on ? 'Moved to ' + postOn(np.post_on) + '.' : 'Date cleared.');\n\t\t\t\trender();\n\t\t\t}).catch(function (e) { inp.disabled = false; inp.value = p.post_on || ''; alert(e.message); });\n\t\t};\n\t}\n\n\t/* ---------------- Articles (This Week in the Church) ---------------- */\n\t// Count of articles waiting for approval, shown on the Articles tab like the To do count.\n\tfunction artTab() { return 'Articles' + (S.artWaiting ? ' (' + S.artWaiting + ')' : ''); }\n\tfunction setArtCount(n) {\n\t\tS.artWaiting = n;\n\t\tvar t = document.querySelector('.tabs a[href=\"#articles\"]');\n\t\tif (t) { t.textContent = artTab(); }\n\t}\n\tfunction refreshArtCount() {\n\t\tapi('GET', '/api/articles').then(function (d) {\n\t\t\tsetArtCount((d.articles || []).filter(function (a) { return a.status !== 'published'; }).length);\n\t\t}).catch(function () { /* the tab just shows no count */ });\n\t}\n\tfunction viewArticles(top) {\n\t\tapp.innerHTML = top + '<div class=\"card\"><h2>This Week in the Church</h2><p class=\"hint\">Loading articles\u2026</p></div>';\n\t\tapi('GET', '/api/articles').then(function (d) {\n\t\t\tif (location.hash !== '#articles') { return; }\n\t\t\tvar rows = d.articles || [];\n\t\t\tvar drafts = rows.filter(function (a) { return a.status !== 'published'; }), live = rows.filter(function (a) { return a.status === 'published'; });\n\t\t\tfunction item(a) {\n\t\t\t\tvar pub = a.status === 'published';\n\t\t\t\treturn '<div class=\"art\"><div class=\"hint\" style=\"margin:0\">' + esc(a.kicker) + '</div><h3>' + esc(a.title) + '</h3><p>' + esc(a.description) + '</p>' +\n\t\t\t\t\t'<div class=\"hint\" style=\"margin:0 0 10px\">' + (pub ? '<span class=\"pill sent\">Live</span> since ' + esc(when(Date.parse(a.published))) : '<span class=\"pill draft\">Waiting for approval</span>') + ' \u00b7 ' + esc(a.minutes) + ' min read</div>' +\n\t\t\t\t\t'<div class=\"row\"><a class=\"btn ghost\" href=\"' + esc(a.review_url) + '\" target=\"_blank\" rel=\"noopener\">Read the preview</a>' +\n\t\t\t\t\t(pub ? '<a class=\"btn ghost\" href=\"' + esc(a.url) + '\" target=\"_blank\" rel=\"noopener\">Open live page</a><button class=\"btn danger\" type=\"button\" data-act=\"unpublish\" data-slug=\"' + esc(a.slug) + '\">Unpublish</button>'\n\t\t\t\t\t\t: '<button class=\"btn\" type=\"button\" data-act=\"publish\" data-slug=\"' + esc(a.slug) + '\">Publish on the website</button><button class=\"btn danger\" type=\"button\" data-act=\"delete\" data-slug=\"' + esc(a.slug) + '\">Delete draft</button>') + '</div></div>';\n\t\t\t}\n\t\t\tapp.innerHTML = top + '<div class=\"card\"><h2>Waiting on you (' + drafts.length + ')</h2><p class=\"hint\" style=\"margin-bottom:12px\">Read the preview, then publish. It goes live on catholicdoorway.com/this-week right away, and you can unpublish it any time. Publish the article before approving the social post that links to it.</p>' +\n\t\t\t\t(drafts.map(item).join('') || '<p class=\"empty\">Nothing waiting. A new article comes every Monday.</p>') + '</div>' +\n\t\t\t\t'<div class=\"card\"><h2>Published (' + live.length + ')</h2>' + (live.map(item).join('') || '<p class=\"empty\">None yet.</p>') + '</div>';\n\t\t\tsetArtCount(drafts.length);\n\t\t\tArray.prototype.forEach.call(app.querySelectorAll('[data-act]'), function (b) {\n\t\t\t\tb.onclick = function () {\n\t\t\t\t\tvar act = b.getAttribute('data-act');\n\t\t\t\t\tif (act === 'delete' && !confirm('Delete this draft article?')) { return; }\n\t\t\t\t\tif (act === 'unpublish' && !confirm('Take this article off the website? It goes back to the drafts.')) { return; }\n\t\t\t\t\tb.disabled = true;\n\t\t\t\t\tapi('POST', '/api/articles/action', { slug: b.getAttribute('data-slug'), action: act }).then(function () {\n\t\t\t\t\t\tflash('ok', act === 'publish' ? 'Published. It is live on the website now.' : act === 'unpublish' ? 'Unpublished.' : 'Deleted.');\n\t\t\t\t\t\trender();\n\t\t\t\t\t}).catch(function (e) { b.disabled = false; alert(e.message); });\n\t\t\t\t};\n\t\t\t});\n\t\t}).catch(function (e) { app.innerHTML = top + '<div class=\"msg err\">' + esc(e.message) + '</div>'; });\n\t}\n\n\t/* ---------------- Analytics (catholicdoorway.com) ---------------- */\n\tfunction anDays() { var v = 7; try { v = +localStorage.getItem('sp_an_days') || 7; } catch (e) { /* ignore */ } return [1, 7, 30, 90].indexOf(v) > -1 ? v : 7; }\n\t// Fixed periods for the \"Show\" list: weeks (Monday to Sunday), months and the year so far, as UTC days.\n\tvar AN_START = '2026-11-17'; // Nothing to count before the site went live (Nov 17, 2026).\n\tfunction ymd(d) { return d.toISOString().slice(0, 10); }\n\tfunction utcDay(s) { return new Date(s + 'T00:00:00Z'); }\n\tfunction addDays(d, n) { return new Date(d.getTime() + n * 86400000); }\n\tfunction dLabel(s, year) { return utcDay(s).toLocaleDateString(undefined, year ? { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' } : { month: 'short', day: 'numeric', timeZone: 'UTC' }); }\n\tfunction anOptions() {\n\t\tvar today = utcDay(ymd(new Date())), groups = [];\n\t\tgroups.push(['Recent', [['d1', 'Today'], ['d7', 'Last 7 days'], ['d30', 'Last 30 days'], ['d90', 'Last 90 days']]]);\n\t\tvar weeks = [], sun = addDays(today, -((today.getUTCDay() + 6) % 7) - 1);\n\t\tfor (var i = 0; i < 8 && ymd(sun) >= AN_START; i++) {\n\t\t\tvar mon = addDays(sun, -6), a = ymd(mon), b = ymd(sun);\n\t\t\tweeks.push(['r:' + a + ':' + b + ':' + ymd(addDays(mon, -7)) + ':week', (i ? '' : 'Last week: ') + dLabel(a) + ' to ' + dLabel(b, true)]);\n\t\t\tsun = addDays(sun, -7);\n\t\t}\n\t\tif (weeks.length) { groups.push(['Weeks (Monday to Sunday)', weeks]); }\n\t\tvar months = [], first = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));\n\t\tvar mname = function (d, year) { return d.toLocaleDateString(undefined, year ? { month: 'long', year: 'numeric', timeZone: 'UTC' } : { month: 'long', timeZone: 'UTC' }); };\n\t\tmonths.push(['r:' + ymd(first) + ':' + ymd(today) + '::month', 'This month so far (' + mname(first) + ')']);\n\t\tfor (var j = 0; j < 12; j++) {\n\t\t\tvar prev = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() - 1, 1));\n\t\t\tif (ymd(addDays(first, -1)) < AN_START) { break; }\n\t\t\tvar pp = new Date(Date.UTC(prev.getUTCFullYear(), prev.getUTCMonth() - 1, 1));\n\t\t\tmonths.push(['r:' + ymd(prev) + ':' + ymd(addDays(first, -1)) + ':' + ymd(pp) + ':month', mname(prev, true)]);\n\t\t\tfirst = prev;\n\t\t}\n\t\tgroups.push(['Months', months]);\n\t\tvar jan = ymd(today).slice(0, 4) + '-01-01';\n\t\tgroups.push(['Year', [['r:' + (jan < AN_START ? AN_START : jan) + ':' + ymd(today) + '::year', 'Year to date (' + jan.slice(0, 4) + ')']]]);\n\t\treturn groups;\n\t}\n\tfunction anSel() {\n\t\tvar v = '';\n\t\ttry { v = localStorage.getItem('sp_an_range') || ''; } catch (e) { /* ignore */ }\n\t\tif (!v) { v = 'd' + anDays(); }\n\t\tvar all = []; anOptions().forEach(function (g) { all = all.concat(g[1]); });\n\t\treturn all.filter(function (o) { return o[0] === v; })[0] || all.filter(function (o) { return o[0] === 'd7'; })[0];\n\t}\n\tfunction anUrl(sel, fresh) {\n\t\tvar f = fresh ? '&fresh=1' : '';\n\t\tif (sel[0].charAt(0) === 'd') { return '/api/analytics?days=' + sel[0].slice(1) + f; }\n\t\tvar p = sel[0].split(':');\n\t\treturn '/api/report?from=' + p[1] + '&to=' + p[2] + (p[3] ? '&pfrom=' + p[3] : '') + f;\n\t}\n\tfunction anNote(sel) {\n\t\tif (sel[0].charAt(0) === 'd') { return ''; }\n\t\tvar p = sel[0].split(':'), vs = { week: 'the week before', month: p[3] ? 'the month before' : 'the same number of days before', year: 'the same number of days before' }[p[4]];\n\t\treturn '<p class=\"hint\" style=\"margin:-6px 0 14px\">Numbers for <strong>' + esc(dLabel(p[1], true)) + ' to ' + esc(dLabel(p[2], true)) + '</strong> (UTC days), compared with ' + vs + '. They are not real time: Google, Facebook and Instagram can be up to 2 days behind, and TikTok counts from its daily snapshots.</p>';\n\t}\n\tfunction fmt(n) { return Math.round(n || 0).toLocaleString(); }\n\tfunction change(now, before) {\n\t\tif (!before) { return now ? '<span class=\"d\">new this period</span>' : '<span class=\"d\">no change</span>'; }\n\t\tvar p = Math.round((now - before) / before * 100);\n\t\treturn '<span class=\"d ' + (p > 0 ? 'up' : p < 0 ? 'down' : '') + '\">' + (p > 0 ? '\u25b2 ' : p < 0 ? '\u25bc ' : '') + Math.abs(p) + '% vs the period before (' + fmt(before) + ')</span>';\n\t}\n\tfunction anRange(a, b) {\n\t\tvar o = { month: 'short', day: 'numeric' };\n\t\to.timeZone = 'UTC';\n\t\treturn new Date(a).toLocaleDateString(undefined, o) + ' to ' + new Date(b - 1).toLocaleDateString(undefined, o);\n\t}\n\tfunction anList(title, rows, key, nameFn, hint) {\n\t\tif (!rows) { return ''; }\n\t\tvar max = rows.reduce(function (m, r) { return Math.max(m, r[key]); }, 0) || 1;\n\t\treturn '<div class=\"card an-box\"><h2>' + esc(title) + '</h2>' + (hint ? '<p class=\"hint\" style=\"margin:-8px 0 8px\">' + esc(hint) + '</p>' : '') +\n\t\t\t(rows.length ? '<table class=\"an-list\"><tbody>' + rows.map(function (r) {\n\t\t\t\treturn '<tr><td><div class=\"nm\">' + nameFn(r) + '</div><div class=\"an-bar' + (r.social ? ' soc' : '') + '\" style=\"width:' + Math.max(2, Math.round(r[key] / max * 100)) + '%\"></div></td><td class=\"n\">' + fmt(r[key]) + '</td></tr>';\n\t\t\t}).join('') + '</tbody></table>' : '<p class=\"empty\">Nothing yet.</p>') + '</div>';\n\t}\n\tfunction niceMax(n) {\n\t\tif (n <= 5) { return 5; }\n\t\tvar p = Math.pow(10, Math.floor(Math.log10(n))), steps = [1, 2, 2.5, 5, 10];\n\t\tfor (var i = 0; i < steps.length; i++) { if (steps[i] * p >= n) { return steps[i] * p; } }\n\t\treturn 10 * p;\n\t}\n\tfunction anChart(daily, key) {\n\t\tif (!daily || daily.length < 2) { return ''; }\n\t\tvar W = 700, H = 200, top = 0, max = niceMax(daily.reduce(function (m, r) { return Math.max(m, r[key]); }, 0) || 1);\n\t\tvar bw = (W - 8) / daily.length, g = Math.min(10, bw * 0.28);\n\t\tvar grid = '', labels = '';\n\t\tfor (var k = 0; k <= 5; k++) {\n\t\t\tvar y = H - (H - 4) * k / 5;\n\t\t\tgrid += '<line x1=\"0\" x2=\"' + W + '\" y1=\"' + y + '\" y2=\"' + y + '\"></line>';\n\t\t\tlabels += '<span style=\"bottom:' + (k * 20) + '%\">' + fmt(max * k / 5) + '</span>';\n\t\t}\n\t\tvar bars = daily.map(function (r, i) {\n\t\t\tvar h = r[key] ? Math.max(2, (H - 4) * r[key] / max) : 0, x = 4 + i * bw;\n\t\t\tvar d = new Date(r.name + 'T12:00:00'), lbl = d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });\n\t\t\treturn '<g data-t=\"' + esc(lbl + ': ' + fmt(r.visits) + ' visits, ' + fmt(r.views) + ' page views') + '\"><rect class=\"hit\" x=\"' + x + '\" y=\"0\" width=\"' + bw + '\" height=\"' + H + '\"></rect><rect class=\"b\" x=\"' + (x + g / 2) + '\" y=\"' + (H - h) + '\" width=\"' + Math.max(1, bw - g) + '\" height=\"' + h + '\" rx=\"' + Math.min(4, (bw - g) / 2) + '\"></rect></g>';\n\t\t}).join('');\n\t\tvar ticks = daily.length <= 10 ? daily.map(function (r) { return r.name; }) : [daily[0].name, daily[Math.floor((daily.length - 1) / 2)].name, daily[daily.length - 1].name];\n\t\treturn '<div class=\"card\"><h2>' + (key === 'visits' ? 'Visits per day' : 'Page views per day') + '</h2><div class=\"an-plot\"><div class=\"an-y\">' + labels + '</div><div class=\"an-chart\"><svg viewBox=\"0 0 ' + W + ' ' + H + '\" preserveAspectRatio=\"none\" role=\"img\" aria-label=\"' + (key === 'visits' ? 'Visits' : 'Page views') + ' per day\">' + grid + bars + '</svg><div class=\"an-tip\"></div><div class=\"an-axis' + (daily.length <= 10 ? ' even' : '') + '\">' + ticks.map(function (t) { return '<span>' + esc(postOnShort(t)) + '</span>'; }).join('') + '</div></div></div>' +\n\t\t\t'<details class=\"howto\"><summary>Show as a table</summary><table class=\"an-list\"><tbody>' + daily.map(function (r) { return '<tr><td>' + esc(postOn(r.name)) + '</td><td class=\"n\">' + fmt(r.visits) + ' visits</td><td class=\"n\">' + fmt(r.views) + ' views</td></tr>'; }).join('') + '</tbody></table></details></div>';\n\t}\n\t// Referrers: friendly names, social sites marked, and the site's own pages and direct visits left out.\n\tvar SOCIAL = /(^|\\.)(facebook\\.com|fb\\.com|instagram\\.com|t\\.co|x\\.com|twitter\\.com|tiktok\\.com|youtube\\.com|pinterest\\.[a-z.]+|reddit\\.com|linkedin\\.com|threads\\.net)$/;\n\tfunction refName(h) {\n\t\tvar m = { 'm.facebook.com': 'Facebook (mobile)', 'l.facebook.com': 'Facebook (links)', 'lm.facebook.com': 'Facebook (links)', 'www.facebook.com': 'facebook.com', 'l.instagram.com': 'Instagram (links)', 'www.instagram.com': 'instagram.com', 't.co': 'X (Twitter)', 'www.google.com': 'Google', 'www.bing.com': 'Bing', 'duckduckgo.com': 'DuckDuckGo', 'search.yahoo.com': 'Yahoo', 'us.search.yahoo.com': 'Yahoo' };\n\t\treturn m[h] || h.replace(/^www\\./, '');\n\t}\n\tfunction referrers(list) {\n\t\tvar out = {};\n\t\t(list || []).forEach(function (r) {\n\t\t\tvar h = (r.name || '').toLowerCase();\n\t\t\tif (!h || /(^|\\.)catholicdoorway\\.com$/.test(h)) { return; }\n\t\t\tvar n = refName(h), x = out[n] || (out[n] = { name: n, visits: 0, views: 0, social: SOCIAL.test(h) });\n\t\t\tx.visits += r.visits; x.views += r.views;\n\t\t});\n\t\treturn Object.keys(out).map(function (k) { return out[k]; }).sort(function (a, b) { return b.visits - a.visits; }).slice(0, 12);\n\t}\n\tfunction postOnShort(d) { var t = new Date(d + 'T12:00:00'); return isNaN(t) ? d : t.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); }\n\tfunction country(c) { if (!/^[A-Z]{2}$/.test(c || '')) { return c || 'Unknown'; } try { return new Intl.DisplayNames(undefined, { type: 'region' }).of(c) || c; } catch (e) { return c; } }\n\tfunction clicksTag(n) { return n ? ' <span class=\"hint\">' + fmt(n) + (n === 1 ? ' click' : ' clicks') + '</span>' : ''; }\n\tfunction pathLink(p) { return '<a href=\"https://catholicdoorway.com' + esc(p) + '\" target=\"_blank\" rel=\"noopener noreferrer\">' + esc(p || '/') + '</a>'; }\n\tfunction tile(k, v, sub) { return '<div class=\"an-tile\"><div class=\"k\">' + esc(k) + '</div><div class=\"v\">' + v + '</div>' + (sub || '') + '</div>'; }\n\tfunction num(n) { return n === null || n === undefined ? '\u2013' : fmt(n); }\n\tfunction hintLine(t) { return '<span class=\"d\">' + esc(t) + '</span>'; }\n\tfunction postList(title, list) {\n\t\treturn '<h3 class=\"an-sub\">' + esc(title) + '</h3>' + (list && list.length ? '<ul class=\"an-posts\">' + list.map(function (p) {\n\t\t\tvar meta = new Date(p.at).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) + (p.kind ? ' \u00b7 ' + p.kind : '') + (p.views !== null && p.views !== undefined ? ' \u00b7 <b>' + fmt(p.views) + '</b> views' : '') + ' \u00b7 <b>' + fmt(p.interactions) + '</b> interactions';\n\t\t\treturn '<li>' + (p.pic ? '<img src=\"' + esc(p.pic) + '\" alt=\"\" loading=\"lazy\" referrerpolicy=\"no-referrer\">' : '<span class=\"ph\"></span>') + '<div><div class=\"t\">' + esc(p.text || '(no text)') + '</div><div class=\"hint\">' + meta + (p.link ? ' \u00b7 <a href=\"' + esc(p.link) + '\" target=\"_blank\" rel=\"noopener noreferrer\">Open</a>' : '') + '</div></div></li>';\n\t\t}).join('') + '</ul>' : '<p class=\"empty\">Nothing posted in this period.</p>');\n\t}\n\tfunction socialHtml(m, tt) {\n\t\tvar html = '<h2 class=\"an-h\">Social media</h2>';\n\t\tif (!m || m.setup) {\n\t\t\thtml += '<div class=\"card\"><h2>Facebook and Instagram</h2><p class=\"hint\">Connect Facebook under Settings to see numbers here.</p></div>';\n\t\t} else if (m.error) {\n\t\t\thtml += '<div class=\"msg err\"><strong>Facebook and Instagram:</strong> ' + esc(m.error) + '</div>';\n\t\t} else {\n\t\t\tvar f = m.fb || {}, i = m.ig;\n\t\t\thtml += '<div class=\"card\"><h2>Facebook and Instagram</h2><h3 class=\"an-sub\"><span class=\"dot fb\"></span>Facebook' + (m.page ? ' \u00b7 ' + esc(m.page) : '') + '</h3>';\n\t\t\tif (f.error) {\n\t\t\t\thtml += '<div class=\"msg err\">' + esc(f.error) + '</div>';\n\t\t\t} else {\n\t\t\t\tvar n = f.now || {}, b = f.before || {}, has = function (k) { return f.missing.indexOf(k) < 0; };\n\t\t\t\tvar fbt = function (k, label, sub) { return tile(label, has(k) ? fmt(n[k]) : '\u2013', has(k) ? change(n[k] || 0, b[k] || 0) + (sub ? hintLine(sub) : '') : hintLine('Facebook sent no numbers')); };\n\t\t\t\thtml += '<div class=\"an-tiles\">' +\n\t\t\t\t\tfbt('page_media_view', 'Views', 'Times your posts and Page were seen') +\n\t\t\t\t\tfbt('page_total_media_view_unique', 'People reached', 'Added up day by day, so one person can count more than once') +\n\t\t\t\t\tfbt('page_post_engagements', 'Interactions', 'Reactions, comments, shares and clicks') +\n\t\t\t\t\tfbt('page_video_views', 'Video views') +\n\t\t\t\t\ttile('New follows', has('page_daily_follows_unique') ? fmt(n.page_daily_follows_unique) : '\u2013', has('page_daily_unfollows_unique') ? hintLine(fmt(n.page_daily_unfollows_unique) + ' unfollowed') : '') +\n\t\t\t\t\ttile('Followers now', num(f.followers)) + '</div>';\n\t\t\t\tif (f.missing.length === 6) { html += '<p class=\"hint\">Facebook only shares Page numbers once a Page has 100 or more likes. The posts below still count.</p>'; }\n\t\t\t\thtml += postList('Top Facebook posts', f.posts) + (f.posts_error ? '<p class=\"hint\">Facebook would not list the posts: ' + esc(f.posts_error) + '</p>' : '');\n\t\t\t}\n\t\t\tif (i) {\n\t\t\t\thtml += '<h3 class=\"an-sub\" style=\"margin-top:22px\"><span class=\"dot ig\"></span>Instagram' + (m.ig_user ? ' \u00b7 @' + esc(m.ig_user) : '') + '</h3>';\n\t\t\t\tif (i.error) {\n\t\t\t\t\thtml += '<div class=\"msg err\">' + esc(i.error) + '</div>';\n\t\t\t\t} else {\n\t\t\t\t\tvar it = function (x, label, fallback, sub) {\n\t\t\t\t\t\tif (x.now === null || x.now === undefined) { return fallback ? tile(label, fmt(fallback[0]), hintLine(fallback[1])) : tile(label, '\u2013', hintLine('Instagram sent no numbers')); }\n\t\t\t\t\t\treturn tile(label, fmt(x.now), change(x.now, x.before || 0) + (sub ? hintLine(sub) : ''));\n\t\t\t\t\t};\n\t\t\t\t\tvar fromPosts = 'Added up from posts made in this period, because Instagram sent no account totals';\n\t\t\t\t\thtml += '<div class=\"an-tiles\">' +\n\t\t\t\t\t\tit(i.views, 'Views', [i.post_views, fromPosts]) +\n\t\t\t\t\t\tit(i.reach, 'Accounts reached') +\n\t\t\t\t\t\tit(i.interactions, 'Interactions', [i.post_interactions, fromPosts]) +\n\t\t\t\t\t\tit(i.engaged, 'Accounts engaged') +\n\t\t\t\t\t\ttile('New follows', num(i.follows), i.unfollows !== null ? hintLine(fmt(i.unfollows) + ' unfollowed') : hintLine('Instagram shares this from 100 followers')) +\n\t\t\t\t\t\ttile('Followers now', num(i.followers)) + '</div>' + postList('Top Instagram posts', i.posts) + (i.posts_error ? '<p class=\"hint\">Instagram would not list the posts: ' + esc(i.posts_error) + '</p>' : '');\n\t\t\t\t}\n\t\t\t}\n\t\t\thtml += '<p class=\"hint\" style=\"margin-top:14px\">From Meta, usually up to 2 days behind.</p></div>';\n\t\t}\n\t\thtml += '<div class=\"card\"><h2>TikTok</h2>';\n\t\tif (!tt || tt.setup) {\n\t\t\thtml += '<p class=\"hint\">Add the <code>TIKTOK_CLIENT_KEY</code> and <code>TIKTOK_CLIENT_SECRET</code> secrets to this Worker, then come back to connect TikTok.</p>';\n\t\t} else if (tt.error) {\n\t\t\thtml += '<div class=\"msg err\">' + esc(tt.error) + '</div><p><a class=\"btn ghost\" href=\"/api/tiktok/connect\">Connect TikTok again</a></p>';\n\t\t} else if (tt.connect) {\n\t\t\thtml += '<p>TikTok is not connected yet.</p><p><a class=\"btn\" href=\"/api/tiktok/connect\">Connect TikTok</a></p>';\n\t\t} else {\n\t\t\tvar since = tt.first ? 'Starts counting from ' + postOnShort(tt.first) + ', when TikTok was connected' : '';\n\t\t\tvar gt = function (label, v) { return tile(label, v === null ? '\u2013' : fmt(v), v === null ? hintLine(since) : ''); };\n\t\t\thtml += '<div class=\"an-tiles\">' + gt('Video views', tt.views) + gt('New followers', tt.follows) + gt('New likes', tt.likes) +\n\t\t\t\ttile('Videos posted', fmt(tt.posted), change(tt.posted, tt.posted_before) + (tt.posted ? hintLine(fmt(tt.posted_views) + ' views on them so far') : '')) +\n\t\t\t\ttile('Followers now', num(tt.followers)) + tile('Total likes now', num(tt.total_likes)) + '</div>' +\n\t\t\t\t(tt.video_error ? '<p class=\"hint\">' + esc(tt.video_error) + '</p>' : postList('Top TikToks posted in this period', tt.posts)) +\n\t\t\t\t'<p class=\"hint\" style=\"margin-top:14px\">TikTok only shares running totals, so the site saves a snapshot every day and shows the change. Video views here are views gained during the period; the top list shows each video\\'s views so far.</p>' +\n\t\t\t\t'<p class=\"hint\">Connected: ' + esc(tt.name || 'TikTok') + '. <a href=\"#\" id=\"ttdc\" class=\"bad\">Disconnect TikTok</a></p>';\n\t\t}\n\t\treturn html + '</div>';\n\t}\n\tfunction viewAnalytics(top, fresh) {\n\t\tvar ttm = new URLSearchParams(location.search).get('tt');\n\t\tif (ttm) { try { history.replaceState(null, '', location.pathname + location.hash); } catch (e) { /* ignore */ } top += ttm === 'ok' ? '<div class=\"msg ok\">TikTok is connected.</div>' : '<div class=\"msg err\">TikTok: ' + esc(ttm) + '</div>'; fresh = true; }\n\t\tvar sel = anSel(), days = sel[0];\n\t\tvar head = '<div class=\"row\" style=\"justify-content:space-between;margin:0 0 16px;gap:10px;flex-wrap:wrap\"><label class=\"row\" style=\"gap:10px;margin:0;align-items:center\"><strong>Show</strong> <select id=\"anp\" aria-label=\"Time range\" style=\"min-height:44px;max-width:100%\">' + anOptions().map(function (g) { return '<optgroup label=\"' + esc(g[0]) + '\">' + g[1].map(function (o) { return '<option value=\"' + esc(o[0]) + '\"' + (o[0] === days ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</optgroup>'; }).join('') + '</select></label><button type=\"button\" class=\"btn ghost\" id=\"anr\">Refresh</button></div>' + anNote(sel);\n\t\tapp.innerHTML = top + head + '<div class=\"card\"><p class=\"hint\">Loading website numbers\u2026</p></div>';\n\t\tfunction wire() {\n\t\t\tvar ps = document.getElementById('anp');\n\t\t\tif (ps) { ps.onchange = function () { try { localStorage.setItem('sp_an_range', ps.value); } catch (e) { /* ignore */ } viewAnalytics(top); }; }\n\t\t\tvar r = document.getElementById('anr'); if (r) { r.onclick = function () { viewAnalytics(top, true); }; }\n\t\t}\n\t\twire();\n\t\tapi('GET', anUrl(sel, fresh)).then(function (d) {\n\t\t\tif (location.hash !== '#analytics' || anSel()[0] !== days) { return; }\n\t\t\tvar v = d.visitors || {}, s = d.search || {}, html = top + head;\n\t\t\tif (v.setup) {\n\t\t\t\thtml += '<div class=\"card\"><h2>Connect Cloudflare Web Analytics</h2><p>Add a secret named <code>CF_API_TOKEN</code> to this Worker: a Cloudflare API token with <strong>Account Analytics: Read</strong> and <strong>Account Settings: Read</strong>. Then come back to this tab.</p></div>';\n\t\t\t} else if (v.error) {\n\t\t\t\thtml += '<div class=\"msg err\"><strong>Visitors:</strong> ' + esc(v.error) + '</div>';\n\t\t\t} else {\n\t\t\t\tvar t = v.total, p = v.previous, key = v.has_visits ? 'visits' : 'views';\n\t\t\t\tvar social = (v.referrer || []).filter(function (r) { return r.name && SOCIAL.test(r.name.toLowerCase()); }).reduce(function (n, r) { return n + r[key]; }, 0);\n\t\t\t\tvar best = (v.page || [])[0];\n\t\t\t\thtml += '<p class=\"hint\" style=\"margin:-6px 0 12px\">' + esc(anRange(v.from, v.to)) + ' \u00b7 from Cloudflare Web Analytics' + (d.cached ? ' \u00b7 updated ' + esc(when(d.made)) : '') + '</p><div class=\"an-tiles\">' +\n\t\t\t\t\t(v.has_visits ? '<div class=\"an-tile\"><div class=\"k\">Visits</div><div class=\"v\">' + fmt(t.visits) + '</div>' + change(t.visits, p.visits) + '</div>' : '') +\n\t\t\t\t\t'<div class=\"an-tile\"><div class=\"k\">Page views</div><div class=\"v\">' + fmt(t.views) + '</div>' + change(t.views, p.views) + '</div>' +\n\t\t\t\t\t(v.referrer ? '<div class=\"an-tile\"><div class=\"k\">From social media</div><div class=\"v\">' + fmt(social) + '</div><span class=\"d\">' + (t[key] ? Math.round(social / t[key] * 100) : 0) + '% of ' + (key === 'visits' ? 'visits' : 'page views') + '</span></div>' : '') +\n\t\t\t\t\t(best ? '<div class=\"an-tile\"><div class=\"k\">Most-read page</div><div class=\"v\" style=\"font-size:20px;line-height:1.4;word-break:break-all\">' + '<a href=\"https://catholicdoorway.com' + esc(best.name) + '\" target=\"_blank\" rel=\"noopener noreferrer\">' + esc(best.name === '/' ? 'Home page' : best.name) + '</a>' + '</div><span class=\"d\">' + fmt(best[key]) + ' ' + (key === 'visits' ? 'visits' : 'page views') + '</span></div>' : '') + '</div>';\n\t\t\t\thtml += anChart(v.daily, key);\n\t\t\t\tvar unit = key === 'visits' ? 'Visits' : 'Page views';\n\t\t\t\thtml += '<div class=\"an-grid\">' +\n\t\t\t\t\tanList('Top pages', v.page, key, function (r) { return pathLink(r.name); }, unit) +\n\t\t\t\t\tanList('Where visitors came from', referrers(v.referrer), key, function (r) { return esc(r.name); }, 'Other websites that sent visitors. Social media sites have lighter bars. People who typed the address or used a bookmark are not listed.') +\n\t\t\t\t\tanList('Countries', v.country, key, function (r) { return esc(country(r.name)); }) +\n\t\t\t\t\tanList('Devices', v.device, key, function (r) { return esc(r.name ? r.name.charAt(0).toUpperCase() + r.name.slice(1) : 'Unknown'); }) +\n\t\t\t\t\tanList('Browsers', v.browser, key, function (r) { return esc(r.name || 'Unknown'); }) +\n\t\t\t\t\t'</div><p class=\"hint\" style=\"margin:0 0 16px\">Counts browsers that ran the Cloudflare beacon. People with ad blockers are missed, and some bots that run scripts get counted. On a smaller site Cloudflare estimates the lists from a sample, so small numbers come out rounded (100, 200, 1,000). Numbers refresh every 10 minutes.</p>' + (v.daily && v.daily.length ? '' : '<p class=\"hint\">No by-day numbers came back. Fields Cloudflare offers: ' + esc((v.fields || []).join(', ')) + '</p>');\n\t\t\t}\n\t\t\tif (s.setup) {\n\t\t\t\thtml += '<div class=\"card\"><h2>Google searches (optional)</h2><p class=\"hint\">Add a secret named <code>GSC_SERVICE_ACCOUNT</code> (a Google service account key with access to the Search Console property) to see what people searched on Google to find the site.</p></div>';\n\t\t\t} else if (s.error) {\n\t\t\t\thtml += '<div class=\"msg err\"><strong>Google searches:</strong> ' + esc(s.error) + '</div>';\n\t\t\t} else {\n\t\t\t\tvar g = s.total;\n\t\t\t\thtml += '<div class=\"card\"><h2>Google searches</h2><p class=\"hint\" style=\"margin-top:-6px\">' + esc(postOn(s.from)) + ' to ' + esc(postOn(s.to)) + ' \u00b7 Google runs about 2 days behind</p><div class=\"an-tiles\" style=\"margin-top:12px\">' +\n\t\t\t\t\t'<div class=\"an-tile\"><div class=\"k\">Clicks from Google</div><div class=\"v\">' + fmt(g.clicks) + '</div>' + (s.previous ? change(g.clicks, s.previous.clicks) : '') + '</div>' +\n\t\t\t\t\t'<div class=\"an-tile\"><div class=\"k\">Times shown in results</div><div class=\"v\">' + fmt(g.impressions) + '</div>' + (s.previous ? change(g.impressions, s.previous.impressions) : '') + '</div>' +\n\t\t\t\t\t'<div class=\"an-tile\"><div class=\"k\">Average position</div><div class=\"v\">' + (g.position ? g.position.toFixed(1) : '\u2013') + '</div><span class=\"d\">1 is the top result</span></div></div>' +\n\t\t\t\t\t'</div><div class=\"an-grid\">' + anList('What people searched', s.queries, 'impressions', function (r) { return esc(r.name) + clicksTag(r.clicks); }, 'Times shown in results') +\n\t\t\t\t\tanList('Pages found on Google', s.pages, 'impressions', function (r) { return pathLink(r.name.replace(/^https?:\\/\\/[^/]+/, '')) + clicksTag(r.clicks); }, 'Times shown in results') + '</div>';\n\t\t\t}\n\t\t\thtml += socialHtml(d.social, d.tiktok);\n\t\t\tapp.innerHTML = html;\n\t\t\twire();\n\t\t\tvar dc = document.getElementById('ttdc');\n\t\t\tif (dc) { dc.onclick = function (e) { e.preventDefault(); if (!confirm('Disconnect TikTok? The saved daily numbers are kept.')) { return; } api('POST', '/api/tiktok/disconnect', {}).then(function () { viewAnalytics(top, true); }); }; }\n\t\t\tvar tip = app.querySelector('.an-tip');\n\t\t\tArray.prototype.forEach.call(app.querySelectorAll('.an-chart g[data-t]'), function (gEl) {\n\t\t\t\tgEl.onmouseenter = function () { tip.textContent = gEl.getAttribute('data-t'); tip.style.display = 'block'; };\n\t\t\t\tgEl.onmousemove = function (e) { var b = gEl.ownerSVGElement.parentNode.getBoundingClientRect(); tip.style.left = Math.min(Math.max(e.clientX - b.left, 90), b.width - 90) + 'px'; tip.style.top = (e.clientY - b.top) + 'px'; };\n\t\t\t\tgEl.onmouseleave = function () { tip.style.display = 'none'; };\n\t\t\t});\n\t\t}).catch(function (e) { app.innerHTML = top + head + '<div class=\"msg err\">' + esc(e.message) + '</div>'; wire(); });\n\t}\n\n\t/* ---------------- Compose ---------------- */\n\tfunction viewCompose(top, id) {\n\t\tvar existing = id ? S.posts.filter(function (p) { return p.id === id; })[0] : null;\n\t\tif (!draft || draft.id !== (existing ? existing.id : '')) {\n\t\t\tdraft = existing ? { id: existing.id, kind: existing.kind, caption: existing.caption, title: existing.title, platforms: existing.platforms.slice(), media: existing.media.map(function (m) { return { key: m.key, ig_key: m.ig_key, type: m.type, src: '/m/' + m.key, done: true }; }) }\n\t\t\t\t: { id: '', kind: 'photo', caption: '', title: '', platforms: (S.settings.default_platforms || ['facebook', 'instagram']).slice(), media: [] };\n\t\t}\n\t\tvar d = draft;\n\t\tvar plats = Object.keys(S.platforms).filter(function (p) { return S.platforms[p][d.kind]; });\n\t\tvar html = top + '<form class=\"card\" id=\"cf\"><h2>' + (d.id ? 'Edit draft' : 'New post') + '</h2>';\n\t\tif (!d.id) {\n\t\t\thtml += '<div class=\"seg\" role=\"group\" aria-label=\"Post type\"><button type=\"button\" data-k=\"photo\" class=\"' + (d.kind === 'photo' ? 'on' : '') + '\">Photo post</button><button type=\"button\" data-k=\"video\" class=\"' + (d.kind === 'video' ? 'on' : '') + '\">Video post</button></div>';\n\t\t}\n\t\thtml += '<label class=\"field\">' + (d.kind === 'video' ? 'Video' : 'Photos (up to 10)') + '</label>' +\n\t\t\t'<div class=\"drop\" id=\"drop\" tabindex=\"0\" role=\"button\">' + (d.kind === 'video' ? 'Tap to choose a video, or drop it here. MP4 or MOV, 25 MB or less. Vertical and under 90 seconds works everywhere.' : 'Tap to choose photos, or drop them here.') + '</div>' +\n\t\t\t'<input type=\"file\" id=\"file\" hidden ' + (d.kind === 'video' ? 'accept=\"video/mp4,video/quicktime\"' : 'accept=\"image/*\" multiple') + '>' +\n\t\t\t'<div class=\"thumbs\" id=\"thumbs\"></div>' +\n\t\t\t'<label class=\"field\" for=\"cap\">Post text</label><textarea id=\"cap\" maxlength=\"2200\" placeholder=\"Write it once. It goes to every place you tick.\">' + esc(d.caption) + '</textarea><div class=\"counts\" id=\"counts\"></div>' +\n\t\t\t'<div id=\"ytbox\"' + (d.kind === 'video' && d.platforms.indexOf('youtube') > -1 ? '' : ' hidden') + '><label class=\"field\" for=\"ttl\">YouTube title</label><input type=\"text\" id=\"ttl\" maxlength=\"100\" value=\"' + esc(d.title) + '\"><p class=\"hint\">100 characters or fewer.</p></div>' +\n\t\t\t'<label class=\"field\">Post to</label><div class=\"plats\">' + plats.map(function (p) {\n\t\t\t\treturn '<label><input type=\"checkbox\" name=\"pl\" value=\"' + p + '\"' + (d.platforms.indexOf(p) > -1 ? ' checked' : '') + '> ' + esc(label(p)) + '</label>';\n\t\t\t}).join('') + '</div><p class=\"hint\">' + esc(viaHint()) + '</p>' +\n\t\t\t'<div class=\"row\" style=\"margin-top:18px\"><button class=\"btn\" type=\"submit\" id=\"save\">Save and preview</button>' + (d.id ? '<a class=\"btn ghost\" href=\"#post/' + esc(d.id) + '\">Cancel</a>' : '') + '</div></form>';\n\t\tapp.innerHTML = html;\n\t\tvar form = document.getElementById('cf');\n\t\tArray.prototype.forEach.call(form.querySelectorAll('.seg button'), function (b) {\n\t\t\tb.onclick = function () {\n\t\t\t\tif (d.kind === b.dataset.k) { return; }\n\t\t\t\tif (d.media.length && !confirm('Switching clears the files you added. Continue?')) { return; }\n\t\t\t\td.kind = b.dataset.k; d.media = []; render();\n\t\t\t};\n\t\t});\n\t\tvar file = document.getElementById('file'), drop = document.getElementById('drop');\n\t\tdrop.onclick = function () { file.click(); };\n\t\tdrop.onkeydown = function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); file.click(); } };\n\t\tdrop.ondragover = function (e) { e.preventDefault(); drop.classList.add('hot'); };\n\t\tdrop.ondragleave = function () { drop.classList.remove('hot'); };\n\t\tdrop.ondrop = function (e) { e.preventDefault(); drop.classList.remove('hot'); addFiles(e.dataTransfer.files); };\n\t\tfile.onchange = function () { addFiles(file.files); file.value = ''; };\n\t\tvar cap = document.getElementById('cap');\n\t\tcap.oninput = function () { d.caption = cap.value; counts(); };\n\t\tvar ttl = document.getElementById('ttl');\n\t\tif (ttl) { ttl.oninput = function () { d.title = ttl.value; }; }\n\t\tArray.prototype.forEach.call(form.querySelectorAll('input[name=pl]'), function (c) {\n\t\t\tc.onchange = function () {\n\t\t\t\td.platforms = Array.prototype.map.call(form.querySelectorAll('input[name=pl]:checked'), function (x) { return x.value; });\n\t\t\t\tdocument.getElementById('ytbox').hidden = !(d.kind === 'video' && d.platforms.indexOf('youtube') > -1);\n\t\t\t\tcounts();\n\t\t\t};\n\t\t});\n\t\tform.onsubmit = function (e) { e.preventDefault(); saveDraft(); };\n\t\tdrawThumbs(); counts();\n\t}\n\tfunction viaHint() {\n\t\tvar s = S.settings, auto = [], phone = [];\n\t\t[['facebook', s.facebook_via], ['instagram', s.instagram_via]].forEach(function (x) { (x[1] === 'share' ? phone : auto).push(label(x[0])); });\n\t\t['x', 'tiktok'].forEach(function (p) { phone.push(label(p)); });\n\t\treturn (auto.length ? auto.join(' and ') + ' post automatically. ' : '') + phone.join(', ') + ' finish from your phone with one tap.';\n\t}\n\tfunction counts() {\n\t\tvar n = Array.from(draft.caption || '').length, out = [];\n\t\tvar lim = { x: 280, pinterest: 500, instagram: 2200, tiktok: 2200, facebook: 2200 };\n\t\tdraft.platforms.forEach(function (p) { if (lim[p]) { out.push('<span class=\"' + (n > lim[p] ? 'over' : '') + '\">' + esc(label(p)) + ': ' + n + ' / ' + lim[p] + '</span>'); } });\n\t\tvar el = document.getElementById('counts'); if (el) { el.innerHTML = out.join(''); }\n\t}\n\tfunction drawThumbs() {\n\t\tvar box = document.getElementById('thumbs'); if (!box) { return; }\n\t\tbox.innerHTML = draft.media.map(function (m, i) {\n\t\t\treturn '<div class=\"thumb\">' + (m.type.indexOf('video') === 0 ? '<video src=\"' + esc(m.src) + '\" muted playsinline preload=\"metadata\"></video>' : '<img src=\"' + esc(m.src) + '\" alt=\"\">') +\n\t\t\t\t'<button type=\"button\" class=\"x\" data-i=\"' + i + '\" aria-label=\"Remove\">\u00d7</button>' + (i > 0 ? '<button type=\"button\" class=\"mv\" data-i=\"' + i + '\" aria-label=\"Move earlier\">\u2039</button>' : '') +\n\t\t\t\t(m.done ? '' : '<div class=\"bar2\"><i style=\"width:' + Math.round((m.pct || 0) * 100) + '%\"></i></div>') + '</div>';\n\t\t}).join('');\n\t\tArray.prototype.forEach.call(box.querySelectorAll('.x'), function (b) { b.onclick = function () { draft.media.splice(+b.dataset.i, 1); drawThumbs(); }; });\n\t\tArray.prototype.forEach.call(box.querySelectorAll('.mv'), function (b) { b.onclick = function () { var i = +b.dataset.i; var t = draft.media[i]; draft.media[i] = draft.media[i - 1]; draft.media[i - 1] = t; drawThumbs(); }; });\n\t}\n\tfunction upload(blob, name, w, h, onPct) {\n\t\treturn new Promise(function (resolve, reject) {\n\t\t\tvar x = new XMLHttpRequest();\n\t\t\tx.open('POST', '/api/media');\n\t\t\tx.setRequestHeader('X-SP', '1');\n\t\t\tx.setRequestHeader('Content-Type', blob.type);\n\t\t\tx.setRequestHeader('X-Filename', (name || 'media').replace(/[^\\w.\\- ]/g, ''));\n\t\t\tif (w) { x.setRequestHeader('X-Width', String(w)); x.setRequestHeader('X-Height', String(h)); }\n\t\t\tx.upload.onprogress = function (e) { if (e.lengthComputable && onPct) { onPct(e.loaded / e.total); } };\n\t\t\tx.onload = function () { var d = {}; try { d = JSON.parse(x.responseText); } catch (e) { /* ignore */ } if (x.status === 200) { resolve(d); } else { reject(new Error(d.error || 'Upload failed (' + x.status + ').')); } };\n\t\t\tx.onerror = function () { reject(new Error('Upload failed. Check the connection and try again.')); };\n\t\t\tx.send(blob);\n\t\t});\n\t}\n\tfunction toJpeg(file, crop) {\n\t\t// Re-saves a photo as JPEG (max 2160px), optionally center-cropped to fit Instagram (4:5 to 1.91:1).\n\t\treturn new Promise(function (resolve, reject) {\n\t\t\tvar url = URL.createObjectURL(file), img = new Image();\n\t\t\timg.onload = function () {\n\t\t\t\tvar sw = img.naturalWidth, sh = img.naturalHeight, sx = 0, sy = 0, r = sw / sh;\n\t\t\t\tif (crop) {\n\t\t\t\t\tif (r < 0.8) { var nh = Math.floor(sw / 0.8); sy = Math.round((sh - nh) / 2); sh = nh; }\n\t\t\t\t\telse if (r > 1.91) { var nw = Math.floor(sh * 1.91); sx = Math.round((sw - nw) / 2); sw = nw; }\n\t\t\t\t}\n\t\t\t\tvar scale = Math.min(1, 2160 / Math.max(sw, sh)), cw = Math.round(sw * scale), ch = Math.round(sh * scale);\n\t\t\t\tvar c = document.createElement('canvas'); c.width = cw; c.height = ch;\n\t\t\t\tvar g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cw, ch);\n\t\t\t\tg.drawImage(img, sx, sy, sw, sh, 0, 0, cw, ch);\n\t\t\t\tURL.revokeObjectURL(url);\n\t\t\t\tc.toBlob(function (b) { if (b) { resolve({ blob: b, w: cw, h: ch, ratio: img.naturalWidth / img.naturalHeight }); } else { reject(new Error('Could not read that photo.')); } }, 'image/jpeg', 0.88);\n\t\t\t};\n\t\t\timg.onerror = function () { URL.revokeObjectURL(url); reject(new Error('Could not read that photo. Try a JPEG or PNG.')); };\n\t\t\timg.src = url;\n\t\t});\n\t}\n\tfunction addFiles(list) {\n\t\tvar files = Array.prototype.slice.call(list || []);\n\t\tif (draft.kind === 'video') { files = files.slice(0, 1); draft.media = []; }\n\t\tfiles = files.slice(0, Math.max(0, 10 - draft.media.length));\n\t\tfiles.forEach(function (f) {\n\t\t\tvar m = { type: f.type || 'application/octet-stream', src: URL.createObjectURL(f), done: false, pct: 0 };\n\t\t\tdraft.media.push(m); drawThumbs();\n\t\t\tvar job;\n\t\t\tif (draft.kind === 'video') {\n\t\t\t\tif (!/^video\\/(mp4|quicktime)$/.test(f.type)) { job = Promise.reject(new Error('Use an MP4 or MOV video.')); }\n\t\t\t\telse if (f.size > 25 * 1024 * 1024) { job = Promise.reject(new Error('That video is over 25 MB. Export it smaller (1080p, under 90 seconds) and try again.')); }\n\t\t\t\telse { job = upload(f, f.name, 0, 0, function (p) { m.pct = p; drawThumbs(); }).then(function (r) { m.key = r.key; }); }\n\t\t\t} else {\n\t\t\t\tjob = toJpeg(f, false).then(function (j) {\n\t\t\t\t\treturn upload(j.blob, f.name.replace(/\\.\\w+$/, '') + '.jpg', j.w, j.h, function (p) { m.pct = p; drawThumbs(); }).then(function (r) {\n\t\t\t\t\t\tm.key = r.key; m.type = 'image/jpeg';\n\t\t\t\t\t\tif (j.ratio < 0.8 || j.ratio > 1.91) {\n\t\t\t\t\t\t\treturn toJpeg(f, true).then(function (c) { return upload(c.blob, 'ig-' + f.name.replace(/\\.\\w+$/, '') + '.jpg', c.w, c.h); }).then(function (r2) { m.ig_key = r2.key; });\n\t\t\t\t\t\t}\n\t\t\t\t\t});\n\t\t\t\t});\n\t\t\t}\n\t\t\tjob.then(function () { m.done = true; drawThumbs(); }).catch(function (e) {\n\t\t\t\tvar i = draft.media.indexOf(m); if (i > -1) { draft.media.splice(i, 1); }\n\t\t\t\tdrawThumbs(); alert(e.message);\n\t\t\t});\n\t\t});\n\t}\n\tfunction saveDraft() {\n\t\tvar d = draft, b = document.getElementById('save');\n\t\tif (d.media.some(function (m) { return !m.done; })) { alert('Wait for the files to finish uploading.'); return; }\n\t\tb.disabled = true; b.textContent = 'Saving\u2026';\n\t\tvar body = { kind: d.kind, caption: d.caption, title: d.title, platforms: d.platforms, media: d.media.map(function (m) { return m.key; }), ig_media: d.media.map(function (m) { return m.ig_key || ''; }) };\n\t\t(d.id ? api('PUT', '/api/posts/' + d.id, body) : api('POST', '/api/posts', body)).then(function (r) {\n\t\t\tvar id = r.id; draft = null;\n\t\t\tflash('ok', 'Saved. Check the preview, then approve it.');\n\t\t\treturn load().then(function () { location.hash = 'post/' + id; });\n\t\t}).catch(function (e) { b.disabled = false; b.textContent = 'Save and preview'; alert(e.message); });\n\t}\n\n\t/* ---------------- One post ---------------- */\n\tfunction viewPost(top, id) {\n\t\tvar p = S.posts.filter(function (x) { return x.id === id; })[0];\n\t\tif (!p) {\n\t\t\tapp.innerHTML = top + '<div class=\"card\"><p class=\"empty\">Loading\u2026</p></div>';\n\t\t\tapi('GET', '/api/posts/' + id).then(function (post) { S.posts.unshift(post); render(); }).catch(function (e) { app.innerHTML = top + '<div class=\"msg err\">' + esc(e.message) + '</div>'; });\n\t\t\treturn;\n\t\t}\n\t\tvar html = top + '<div class=\"row\" style=\"margin-bottom:12px\">' + statusPill(p.status) + '<span class=\"hint\" style=\"margin:0\">Written by ' + esc(p.author) + ', ' + esc(when(p.created)) + (p.approved_by ? ' \u00b7 approved by ' + esc(p.approved_by) : '') + (p.post_on ? ' \u00b7 <strong>planned for ' + esc(postOn(p.post_on)) + '</strong>' : '') + '</span></div>';\n\t\tif (p.status === 'draft') {\n\t\t\thtml += '<div class=\"card\" style=\"border-color:var(--accent)\"><div class=\"row\"><button class=\"btn\" id=\"ap\">' + (S.settings.test_mode ? 'Approve (test run)' : 'Approve and post') + '</button><a class=\"btn ghost\" href=\"#edit/' + esc(p.id) + '\">Edit</a><button class=\"btn danger\" id=\"del\">Delete draft</button></div></div>';\n\t\t} else {\n\t\t\thtml += resultsHtml(p);\n\t\t}\n\t\tif (p.status !== 'sent') {\n\t\t\thtml += '<div class=\"card\"><h2>Posting date</h2><div class=\"mvd\" style=\"margin:0\"><label for=\"pd-' + esc(p.id) + '\">Post on</label><input type=\"date\" class=\"pdate\" id=\"pd-' + esc(p.id) + '\" data-id=\"' + esc(p.id) + '\" value=\"' + esc(p.post_on || '') + '\"></div><p class=\"hint\">Changes the day for this post only. It saves as soon as you pick a date, and the To do list moves it to that day.</p></div>';\n\t\t}\n\t\tif (p.coach) { html += coachHtml(p); }\n\t\thtml += '<h2>Preview</h2><div class=\"pv-grid\">' + p.platforms.map(function (pl) { return previewCard(p, pl); }).join('') + '</div>';\n\t\tif (p.status !== 'draft') { html += '<div class=\"row\" style=\"margin-top:16px\"><button class=\"btn danger\" id=\"del\">Remove from this list</button></div>'; }\n\t\tapp.innerHTML = html;\n\t\tvar ap = document.getElementById('ap');\n\t\tif (ap) {\n\t\t\tap.onclick = function () {\n\t\t\t\tif (!S.settings.test_mode && !confirm('Post this now to ' + p.platforms.map(label).join(', ') + '?')) { return; }\n\t\t\t\tap.disabled = true; ap.textContent = 'Posting\u2026 this can take up to a minute for videos';\n\t\t\t\tapi('POST', '/api/posts/' + p.id + '/approve', {}).then(function (np) { replacePost(np); flash(np.status === 'failed' ? 'err' : 'ok', np.status === 'failed' ? 'Some places failed. See below.' : (np.status === 'todo' ? 'Approved. Finish the phone steps below.' : 'Approved.')); render(); })\n\t\t\t\t\t.catch(function (e) { ap.disabled = false; ap.textContent = 'Approve'; alert(e.message); });\n\t\t\t};\n\t\t}\n\t\tvar rt = document.getElementById('retry');\n\t\tif (rt) { rt.onclick = function () { rt.disabled = true; api('POST', '/api/posts/' + p.id + '/approve', {}).then(function (np) { replacePost(np); render(); }).catch(function (e) { rt.disabled = false; alert(e.message); }); }; }\n\t\tvar ck = document.getElementById('check');\n\t\tif (ck) { ck.onclick = function () { ck.disabled = true; ck.textContent = 'Checking\u2026'; api('POST', '/api/posts/' + p.id + '/check', {}).then(function (np) { replacePost(np); render(); }).catch(function (e) { ck.disabled = false; alert(e.message); }); }; }\n\t\tvar del = document.getElementById('del');\n\t\tif (del) { del.onclick = function () { if (!confirm(p.status === 'draft' ? 'Delete this draft?' : 'Remove this post and its files from this list? It stays on the social sites.')) { return; } api('DELETE', '/api/posts/' + p.id).then(function () { S.posts = S.posts.filter(function (x) { return x.id !== p.id; }); flash('ok', 'Deleted.'); location.hash = 'todo'; }).catch(function (e) { alert(e.message); }); }; }\n\t\tArray.prototype.forEach.call(app.querySelectorAll('.phone'), wirePhone);\n\t\tArray.prototype.forEach.call(app.querySelectorAll('input.pdate'), wireDate);\n\t\tArray.prototype.forEach.call(app.querySelectorAll('.use-alt'), function (b) {\n\t\t\tb.onclick = function () {\n\t\t\t\tvar i = Number(b.dataset.i), c = p.coach, alt = c.alternates[i];\n\t\t\t\tvar alts = c.alternates.slice(); alts[i] = { caption: p.caption, hook: c.edited ? 'Your edit' : c.hook, score: c.edited ? null : c.score, why: c.edited ? '' : c.why, scorecard: c.edited ? [] : c.scorecard, fixes: c.edited ? [] : c.fixes };\n\t\t\t\tvar coach = { hook: alt.hook, score: alt.score, why: alt.why || '', scorecard: alt.scorecard || [], fixes: alt.fixes || [], alternates: alts };\n\t\t\t\tvar body = { kind: p.kind, caption: alt.caption, title: p.title, platforms: p.platforms, media: p.media.map(function (m) { return m.key; }), ig_media: p.media.map(function (m) { return m.ig_key || ''; }), coach: coach };\n\t\t\t\tb.disabled = true;\n\t\t\t\tapi('PUT', '/api/posts/' + p.id, body).then(function (np) { replacePost(np); flash('ok', 'Switched to that version. The old one is kept under Other versions.'); render(); }).catch(function (e) { b.disabled = false; alert(e.message); });\n\t\t\t};\n\t\t});\n\t}\n\t// Rating colors: green 8+ (likely to do well), yellow 6.5-7.9 (could go either way), red under 6.5 (unlikely).\n\tfunction scoreClass(n) { return n >= 8 ? 'hi' : n >= 6.5 ? 'mid' : 'lo'; }\n\tfunction scoreTag(n) { return '<span class=\"sc-' + scoreClass(n) + '\" title=\"' + (n >= 8 ? 'Likely to do well' : n >= 6.5 ? 'Could go either way' : 'Unlikely to do well') + '\">' + esc(String(n)) + '/10</span>'; }\n\tfunction coachHtml(p) {\n\t\tvar c = p.coach, h = '<div class=\"card coach\"><div class=\"row\" style=\"justify-content:space-between\"><h2 style=\"margin:0\">Coach notes</h2>' +\n\t\t\t(c.score !== null && c.score !== undefined ? '<span class=\"score sc-' + scoreClass(c.score) + '\">' + esc(String(c.score)) + '<small>/10</small></span>' : '') + '</div>' +\n\t\t\t'<p class=\"hint\" style=\"margin-top:2px\"><span class=\"sc-hi\">Green 8+</span> likely to do well \u00b7 <span class=\"sc-mid\">Yellow 6.5 to 7.9</span> could go either way \u00b7 <span class=\"sc-lo\">Red under 6.5</span> unlikely</p>';\n\t\tif (c.hook) { h += '<p class=\"hint\" style=\"margin-top:4px\">Hook: <strong>' + esc(c.hook) + '</strong></p>'; }\n\t\tif (c.edited) { h += '<p class=\"hint\">You edited the text after it was scored, so the score is for the earlier wording.</p>'; }\n\t\tif (c.why) { h += '<p style=\"margin:10px 0 0\">' + esc(c.why) + '</p>'; }\n\t\tif (c.scorecard && c.scorecard.length) { h += '<ul class=\"sc\">' + c.scorecard.map(function (r) { return '<li>' + esc(r.name) + ': <b>' + esc(String(r.score)) + '</b></li>'; }).join('') + '</ul>'; }\n\t\tif (c.fixes && c.fixes.length) { h += '<details><summary>What would make it stronger</summary><ul>' + c.fixes.map(function (f) { return '<li>' + esc(f) + '</li>'; }).join('') + '</ul></details>'; }\n\t\tif (c.alternates && c.alternates.length) {\n\t\t\th += '<details' + (p.status === 'draft' ? ' open' : '') + '><summary>Other versions (' + c.alternates.length + ')</summary>' + c.alternates.map(function (a, i) {\n\t\t\t\treturn '<div class=\"alt\"><p>' + esc(a.caption) + '</p><div class=\"row\"><span class=\"hint\" style=\"margin:0\">' + esc(a.hook || '') + (a.score !== null && a.score !== undefined ? ' \u00b7 ' + scoreTag(a.score) : '') + ' \u00b7 ' + Array.from(a.caption).length + ' characters</span>' +\n\t\t\t\t\t(p.status === 'draft' ? '<button type=\"button\" class=\"btn ghost use-alt\" style=\"min-height:34px;padding:4px 12px\" data-i=\"' + i + '\">Use this version</button>' : '') + '</div></div>';\n\t\t\t}).join('') + '</details>';\n\t\t}\n\t\treturn h + '</div>';\n\t}\n\tfunction replacePost(np) { S.posts = S.posts.map(function (x) { return x.id === np.id ? np : x; }); }\n\tfunction resultsHtml(p) {\n\t\tvar r = p.results || {}, html = '<div class=\"card\"><h2>What happened</h2><ul class=\"results\">', failed = false, processing = false, phones = '';\n\t\tp.platforms.forEach(function (pl) {\n\t\t\tvar x = r[pl] || {}, line = '';\n\t\t\tif (x.state === 'sent') { line = '<span class=\"ok\">Posted.</span>' + (x.url ? ' <a href=\"' + esc(x.url) + '\" target=\"_blank\" rel=\"noopener\">View it</a>' : ''); }\n\t\t\telse if (x.state === 'test') { line = '<span class=\"ok\">' + esc(x.message) + '</span>'; }\n\t\t\telse if (x.state === 'failed') { failed = true; line = '<span class=\"bad\">Failed: ' + esc(x.message) + '</span>'; }\n\t\t\telse if (x.state === 'processing') { processing = true; line = esc(x.message); }\n\t\t\telse if (x.state === 'done') { line = '<span class=\"ok\">Done from phone.</span> <button type=\"button\" class=\"btn ghost undo\" style=\"min-height:32px;padding:2px 10px\" data-p=\"' + pl + '\">Undo</button>'; }\n\t\t\telse if (x.state === 'phone') { line = 'Finish on your phone (below).'; phones += phoneBox(p, pl); }\n\t\t\telse { line = 'Not sent yet.'; }\n\t\t\thtml += '<li><strong>' + esc(label(pl)) + ':</strong> ' + line + '</li>';\n\t\t});\n\t\thtml += '</ul>';\n\t\tif (failed) { html += '<div class=\"row\" style=\"margin-top:10px\"><button class=\"btn\" id=\"retry\">Try the failed ones again</button></div>'; }\n\t\tif (processing) { html += '<div class=\"row\" style=\"margin-top:10px\"><button class=\"btn\" id=\"check\">Check Instagram now</button></div>'; }\n\t\thtml += phones + '</div>';\n\t\tsetTimeout(function () {\n\t\t\tArray.prototype.forEach.call(app.querySelectorAll('.undo'), function (b) { b.onclick = function () { api('POST', '/api/posts/' + p.id + '/done', { platform: b.dataset.p, undo: true }).then(function (np) { replacePost(np); render(); }); }; });\n\t\t}, 0);\n\t\treturn html;\n\t}\n\tfunction shareText(p, pl) {\n\t\tvar t = p.caption;\n\t\tif (pl === 'youtube' && p.title) { t = p.title + '\\n\\n' + t; }\n\t\tif (pl === 'pinterest' && S.settings.site_link) { t += '\\n\\n' + S.settings.site_link; }\n\t\treturn t;\n\t}\n\tfunction phoneBox(p, pl) {\n\t\tvar app2 = { x: 'X', youtube: 'YouTube', tiktok: 'TikTok', pinterest: 'Pinterest', facebook: 'Facebook (or Meta Business Suite)', instagram: 'Instagram' }[pl] || label(pl);\n\t\treturn '<div class=\"phone\" data-p=\"' + pl + '\" data-id=\"' + esc(p.id) + '\"><h3>Finish on ' + esc(label(pl)) + '</h3>' +\n\t\t\t'<p class=\"hint\">Open this page on your phone. Tap Share, pick ' + esc(app2) + ', paste the text if it is not already there, and tap Post. Then come back and tap Done.' + (pl === 'x' ? ' X allows 280 characters.' : '') + '</p>' +\n\t\t\t(pl === 'facebook' ? '<p class=\"hint\"><strong>Post as the Page:</strong> in the Facebook app, switch to the Page (or use Meta Business Suite) before you post, or it lands on your personal profile.</p>' : '<p class=\"hint\"><strong>Don\\'t pick Facebook in the share list.</strong> That posts to your personal profile, not the Page.</p>') +\n\t\t\t'<textarea readonly style=\"min-height:90px\">' + esc(shareText(p, pl)) + '</textarea>' +\n\t\t\t'<div class=\"row\"><button type=\"button\" class=\"btn sh\">Share to ' + esc(label(pl).replace(/ \\(.*\\)$/, '')) + '</button><button type=\"button\" class=\"btn ghost cp\">Copy text</button><button type=\"button\" class=\"btn ghost dn\">Done</button></div>' +\n\t\t\t'<p class=\"hint fb\" hidden>This browser can\\'t share files. Save the ' + (p.kind === 'video' ? 'video' : 'photos') + ': ' + p.media.map(function (m, i) { return '<a href=\"' + esc(mediaSrc(m, pl === 'instagram')) + '\" download>file ' + (i + 1) + '</a>'; }).join(', ') + ', copy the text, then post them in the app.</p></div>';\n\t}\n\tfunction copy(text) {\n\t\tif (navigator.clipboard && window.isSecureContext) { return navigator.clipboard.writeText(text); }\n\t\tvar t = document.createElement('textarea'); t.value = text; t.style.position = 'fixed'; t.style.opacity = '0'; document.body.appendChild(t); t.select();\n\t\ttry { document.execCommand('copy'); } catch (e) { /* ignore */ }\n\t\tt.remove(); return Promise.resolve();\n\t}\n\tfunction wirePhone(box) {\n\t\tvar pl = box.dataset.p, p = S.posts.filter(function (x) { return x.id === box.dataset.id; })[0], text = shareText(p, pl);\n\t\tvar sh = box.querySelector('.sh'), fb = box.querySelector('.fb');\n\t\tif (!(navigator.canShare && window.File)) { fb.hidden = false; }\n\t\tbox.querySelector('.cp').onclick = function () { var b = this; copy(text).then(function () { b.textContent = 'Text copied'; }); };\n\t\tbox.querySelector('.dn').onclick = function () { api('POST', '/api/posts/' + p.id + '/done', { platform: pl }).then(function (np) { replacePost(np); render(); }).catch(function (e) { alert(e.message); }); };\n\t\tsh.onclick = function () {\n\t\t\tvar lbl = sh.textContent; sh.disabled = true; sh.textContent = 'Getting it ready\u2026';\n\t\t\tcopy(text).catch(function () {}).then(function () {\n\t\t\t\treturn Promise.all(p.media.map(function (m, i) {\n\t\t\t\t\treturn fetch(mediaSrc(m, pl === 'instagram')).then(function (r) { if (!r.ok) { throw new Error('download'); } return r.blob(); }).then(function (b) {\n\t\t\t\t\t\treturn new File([b], 'post-' + (i + 1) + '.' + (b.type.indexOf('video') === 0 ? 'mp4' : 'jpg'), { type: b.type });\n\t\t\t\t\t});\n\t\t\t\t}));\n\t\t\t}).then(function (files) {\n\t\t\t\tvar data = { files: files, text: text };\n\t\t\t\tif (!navigator.canShare || !navigator.canShare({ files: files })) { throw new Error('noshare'); }\n\t\t\t\tif (!navigator.canShare(data)) { delete data.text; }\n\t\t\t\treturn navigator.share(data);\n\t\t\t}).then(function () { sh.disabled = false; sh.textContent = 'Sent. Paste the text if needed, post, then tap Done.'; })\n\t\t\t\t.catch(function (err) { sh.disabled = false; sh.textContent = lbl; if (err && err.name === 'AbortError') { return; } fb.hidden = false; });\n\t\t};\n\t}\n\tfunction previewCard(p, pl) {\n\t\tvar s = S.settings, name = siteName(), sub = label(pl), note = '', bad = false;\n\t\tif (pl === 'facebook' && s.meta_page) { name = s.meta_page; }\n\t\tif (pl === 'instagram' && s.meta_ig_user) { name = s.meta_ig_user; sub = '@' + s.meta_ig_user + ' \u00b7 Instagram'; }\n\t\tvar auto = (pl === 'facebook' && s.facebook_via !== 'share') || (pl === 'instagram' && s.instagram_via !== 'share');\n\t\tif (auto && !s.connected) { note = 'Not connected yet. Connect it under Settings.'; bad = true; }\n\t\telse if (auto && pl === 'instagram' && !s.meta_ig_id) { note = 'No Instagram account is linked to the Facebook Page.'; bad = true; }\n\t\telse if (!auto) { note = 'You finish this one from your phone after approving.'; }\n\t\tif (pl === 'x' && Array.from(p.caption).length > 280) { note = 'Over 280 characters. X will cut it off; shorten it when you share.'; bad = true; }\n\t\tif (pl === 'instagram' && p.media.some(function (m) { return m.ig_key; })) { note = (note ? note + ' ' : '') + 'Instagram gets a cropped copy of tall or wide photos.'; }\n\t\tvar media = '';\n\t\tif (p.kind === 'video') { media = '<div class=\"pv-media\"><video src=\"' + esc(mediaSrc(p.media[0])) + '\" controls playsinline preload=\"metadata\"></video></div>'; }\n\t\telse { media = '<div class=\"pv-media\"><img src=\"' + esc(mediaSrc(p.media[0], pl === 'instagram')) + '\" alt=\"\">' + (p.media.length > 1 ? '<span class=\"more\">1 / ' + p.media.length + '</span>' : '') + '</div>'; }\n\t\tvar textTop = pl === 'facebook' || pl === 'x';\n\t\tvar cap = esc(pl === 'x' && Array.from(p.caption).length > 280 ? Array.from(p.caption).slice(0, 279).join('') + '\u2026' : p.caption);\n\t\tvar title = pl === 'youtube' && p.title ? '<div class=\"pv-text\"><strong>' + esc(p.title) + '</strong></div>' : '';\n\t\treturn '<figure class=\"pv ' + pl + '\"><figcaption class=\"pv-head\"><span class=\"av\">' + esc(initials()) + '</span><span><strong>' + esc(name) + '</strong><br><span class=\"pv-sub\">' + esc(sub) + '</span></span></figcaption>' +\n\t\t\t(textTop ? '<div class=\"pv-text\">' + cap + '</div>' : '') + media + title + (!textTop ? '<div class=\"pv-text\" style=\"padding-top:10px\">' + cap + '</div>' : '') +\n\t\t\t(note ? '<div class=\"pv-note' + (bad ? ' bad' : '') + '\">' + esc(note) + '</div>' : '') + '</figure>';\n\t}\n\n\t/* ---------------- Settings ---------------- */\n\tfunction viewSettings(top) {\n\t\tvar s = S.settings, origin = location.origin;\n\t\tvar html = top + '<form class=\"card\" id=\"sf\"><h2>General</h2>' +\n\t\t\t'<label style=\"display:flex;gap:8px;align-items:center\"><input type=\"checkbox\" id=\"tm\"' + (s.test_mode ? ' checked' : '') + '> Test mode: approving shows what would be sent, and nothing is posted</label>' +\n\t\t\t'<label class=\"field\" for=\"sn\">Name shown on this page</label><input type=\"text\" id=\"sn\" value=\"' + esc(s.site_name) + '\">' +\n\t\t\t'<label class=\"field\" for=\"sl\">Your website address</label><input type=\"text\" inputmode=\"url\" id=\"sl\" placeholder=\"https://example.com\" value=\"' + esc(s.site_link) + '\"><p class=\"hint\">Added to the end of Pinterest pins so people can click through.</p>' +\n\t\t\t'<label class=\"field\" for=\"ac\">Accent color</label><input type=\"color\" id=\"ac\" value=\"' + esc(s.accent) + '\" style=\"width:64px;height:44px;padding:2px;border:1px solid #c9ced6;border-radius:8px\">' +\n\t\t\t'<label class=\"field\">Ticked on new posts</label><div class=\"plats\">' + Object.keys(S.platforms).map(function (p) { return '<label><input type=\"checkbox\" name=\"dp\" value=\"' + p + '\"' + (s.default_platforms.indexOf(p) > -1 ? ' checked' : '') + '> ' + esc(label(p)) + '</label>'; }).join('') + '</div>' +\n\t\t\t'<h2 style=\"margin-top:22px\">Facebook and Instagram</h2>' +\n\t\t\t'<label class=\"field\">Facebook posts</label><label style=\"display:block\"><input type=\"radio\" name=\"fv\" value=\"meta\"' + (s.facebook_via !== 'share' ? ' checked' : '') + '> Post automatically (the Meta app must be in Live mode, or only you will see the posts)</label><label style=\"display:block\"><input type=\"radio\" name=\"fv\" value=\"share\"' + (s.facebook_via === 'share' ? ' checked' : '') + '> Always send from my phone</label>' +\n\t\t\t'<label class=\"field\">Instagram posts</label><label style=\"display:block\"><input type=\"radio\" name=\"iv\" value=\"meta\"' + (s.instagram_via !== 'share' ? ' checked' : '') + '> Post automatically</label><label style=\"display:block\"><input type=\"radio\" name=\"iv\" value=\"share\"' + (s.instagram_via === 'share' ? ' checked' : '') + '> Always send from my phone</label>' +\n\t\t\t'<div class=\"row\" style=\"margin-top:18px\"><button class=\"btn\" type=\"submit\">Save settings</button></div></form>';\n\t\thtml += '<div class=\"card\"><h2>Connect Facebook and Instagram</h2>';\n\t\tif (s.connected) {\n\t\t\thtml += '<ul class=\"results\"><li class=\"ok\"><strong>Facebook Page:</strong> ' + esc(s.meta_page) + '</li><li class=\"' + (s.meta_ig_id ? 'ok' : 'bad') + '\"><strong>Instagram:</strong> ' + (s.meta_ig_id ? '@' + esc(s.meta_ig_user) : 'not linked to this Page') + '</li></ul><p class=\"hint\">Connected ' + esc(when(s.meta_at)) + '. ' + (s.meta_expires === 0 ? 'Facebook says this connection never expires. It only stops if a Page admin removes the app or changes their Facebook password.' : s.meta_expires > 0 ? '<strong class=\"bad\">This connection expires ' + esc(when(s.meta_expires)) + '.</strong> Connect again with the App Secret to make it permanent.' : '<strong>Connect again once with the App Secret</strong> so this connection never expires.') + (s.meta_data_expires ? ' Facebook asks a Page admin to reconfirm access by ' + esc(when(s.meta_data_expires)) + '; using Graph API Explorer with this app before then renews it.' : '') + '</p>';\n\t\t} else {\n\t\t\thtml += '<p>Not connected yet. Follow the steps once. It takes about 10 minutes.</p>';\n\t\t}\n\t\thtml += '<form id=\"mf\"><label class=\"field\" for=\"ut\">Access token from Graph API Explorer</label><textarea id=\"ut\" style=\"min-height:80px\" autocomplete=\"off\" placeholder=\"Paste it here. It is swapped for a Page connection that does not expire; the pasted token is not kept.\"></textarea>' +\n\t\t\t'<details class=\"howto\" open><summary>App ID and App Secret (makes the connection permanent)</summary><label class=\"field\" for=\"ai\">Meta App ID</label><input type=\"text\" id=\"ai\" value=\"1675670417433537\"><label class=\"field\" for=\"as\">Meta App Secret</label><input type=\"password\" id=\"as\" autocomplete=\"off\"><p class=\"hint\">Find it in your Meta app under App settings, Basic (click Show). It swaps the pasted token for one that doesn\\'t expire, is used once, and is not saved.</p></details>' +\n\t\t\t'<div id=\"choose\"></div><div class=\"row\" style=\"margin-top:14px\"><button class=\"btn\" type=\"submit\" id=\"cn\">' + (s.connected ? 'Connect again' : 'Connect') + '</button>' + (s.connected ? '<button class=\"btn danger\" type=\"button\" id=\"dc\">Disconnect</button>' : '') + '</div></form>' +\n\t\t\t'<details class=\"howto\"' + (s.connected ? '' : ' open') + '><summary>How to connect</summary><ol>' +\n\t\t\t'<li>Make sure your Instagram is a <strong>Business</strong> or <strong>Creator</strong> account linked to your Facebook Page (Page settings \u2192 Linked accounts).</li>' +\n\t\t\t'<li>At <a href=\"https://developers.facebook.com/apps/\" target=\"_blank\" rel=\"noopener\">developers.facebook.com/apps</a>, sign in as a Page admin and create a <strong>Business</strong> app (or reuse one you have). In <strong>App settings \u2192 Basic</strong> add your domain, a privacy policy URL and a category, then switch the app to <strong>Live</strong>.</li>' +\n\t\t\t'<li>Open the <a href=\"https://developers.facebook.com/tools/explorer/\" target=\"_blank\" rel=\"noopener\">Graph API Explorer</a>, pick the app, and add these permissions: <code>pages_show_list</code>, <code>pages_read_engagement</code>, <code>pages_manage_posts</code>, <code>business_management</code>, <code>instagram_basic</code>, <code>instagram_content_publish</code>, and for the Analytics tab <code>read_insights</code> and <code>instagram_manage_insights</code>.</li>' +\n\t\t\t'<li>Click <strong>Generate Access Token</strong>. When Facebook asks which Pages to allow, pick only the Page this site posts to, and its Instagram.</li>' +\n\t\t\t'<li>Can\\'t use the App Secret? Open the token in the <a href=\"https://developers.facebook.com/tools/debug/accesstoken/\" target=\"_blank\" rel=\"noopener\">Access Token Debugger</a> and click <strong>Extend Access Token</strong>; use the longer token.</li>' +\n\t\t\t'<li>Paste it above and click Connect. Then make a test post with test mode on before turning test mode off.</li></ol></details></div>';\n\t\thtml += '<div class=\"card\"><h2>Drafts from Claude or a script</h2>' + (s.drafts_api ? '<p class=\"ok\">On. Drafts can be sent to <code>' + esc(origin) + '/api/drafts</code> with the drafts token. They wait here for approval.</p>' : '<p>Off. Add a secret named <code>DRAFTS_TOKEN</code> to the Worker to turn it on.</p>') + '<p class=\"hint\">Social Posts ' + esc(s.version) + '</p></div>';\n\t\tapp.innerHTML = html;\n\t\tdocument.getElementById('sf').onsubmit = function (e) {\n\t\t\te.preventDefault();\n\t\t\tvar b = { test_mode: document.getElementById('tm').checked, site_name: document.getElementById('sn').value, site_link: document.getElementById('sl').value, accent: document.getElementById('ac').value,\n\t\t\t\tfacebook_via: (document.querySelector('input[name=fv]:checked') || {}).value, instagram_via: (document.querySelector('input[name=iv]:checked') || {}).value,\n\t\t\t\tdefault_platforms: Array.prototype.map.call(document.querySelectorAll('input[name=dp]:checked'), function (x) { return x.value; }) };\n\t\t\tapi('POST', '/api/settings', b).then(function () { flash('ok', b.test_mode ? 'Saved. Test mode is on.' : 'Saved. Test mode is off, so approved posts will go live.'); return load(); }).catch(function (er) { alert(er.message); });\n\t\t};\n\t\tvar dc = document.getElementById('dc');\n\t\tif (dc) { dc.onclick = function () { if (confirm('Disconnect Facebook and Instagram?')) { api('POST', '/api/disconnect', {}).then(function () { flash('ok', 'Disconnected.'); load(); }); } }; }\n\t\tdocument.getElementById('mf').onsubmit = function (e) {\n\t\t\te.preventDefault();\n\t\t\tvar cn = document.getElementById('cn'); cn.disabled = true; cn.textContent = 'Connecting\u2026';\n\t\t\tapi('POST', '/api/connect', { user_token: document.getElementById('ut').value, app_id: document.getElementById('ai').value, app_secret: document.getElementById('as').value }).then(function (r) {\n\t\t\t\tif (r.choose) {\n\t\t\t\t\tcn.disabled = false; cn.textContent = 'Connect';\n\t\t\t\t\tvar c = document.getElementById('choose');\n\t\t\t\t\tc.innerHTML = '<p><strong>Which Page should posts go to?</strong></p><div class=\"choose\">' + r.choose.map(function (pg) { return '<label><input type=\"radio\" name=\"pg\" value=\"' + esc(pg.id) + '\"> ' + esc(pg.name) + (pg.ig_user ? ' <span class=\"hint\">(Instagram @' + esc(pg.ig_user) + ')</span>' : ' <span class=\"hint\">(no Instagram linked)</span>') + '</label>'; }).join('') + '</div><button class=\"btn\" type=\"button\" id=\"pk\">Use this Page</button>';\n\t\t\t\t\tdocument.getElementById('pk').onclick = function () {\n\t\t\t\t\t\tvar v = (document.querySelector('input[name=pg]:checked') || {}).value; if (!v) { alert('Pick a Page.'); return; }\n\t\t\t\t\t\tapi('POST', '/api/connect/pick', { page_id: v }).then(done).catch(function (er) { alert(er.message); });\n\t\t\t\t\t};\n\t\t\t\t\treturn;\n\t\t\t\t}\n\t\t\t\tdone(r);\n\t\t\t}).catch(function (er) { cn.disabled = false; cn.textContent = 'Connect'; alert(er.message); });\n\t\t\tfunction done(r) { flash(r.warning ? 'err' : 'ok', r.warning || 'Connected. Facebook and Instagram are ready.'); load(); }\n\t\t};\n\t}\n\n\tload();\n}());\n</script>\n</body>\n</html>\n";

export default {
	async fetch(request, env, ctx) {
		try {
			return await route(request, env, ctx);
		} catch (err) {
			const msg = err && err.message ? err.message : String(err);
			return json({ error: msg }, err && err.status ? err.status : 500);
		}
	},
	// Optional daily cron trigger (Worker > Settings > Triggers): saves the TikTok snapshot each morning.
	async scheduled(event, env, ctx) {
		if (env.SOCIAL && env.TIKTOK_CLIENT_KEY) ctx.waitUntil(ttSnapshot(env, false).catch(() => null));
	},
};

/* ------------------------------------------------------------------ */
/* Routing                                                            */
/* ------------------------------------------------------------------ */

async function route(request, env, ctx) {
	if (!env.SOCIAL) {
		return text('Setup is not finished: add a KV namespace binding named SOCIAL to this Worker.', 500);
	}
	if (!env.ADMIN_PASSWORD) {
		return text('Setup is not finished: add a secret named ADMIN_PASSWORD to this Worker.', 500);
	}
	globalThis.SP_GRAPH = env.GRAPH_URL || GRAPH; // GRAPH_URL is only for testing.
	const url = new URL(request.url);
	const path = url.pathname.replace(/\/+$/, '') || '/';
	const method = request.method;

	if (path === '/robots.txt') {
		return text('User-agent: *\nDisallow: /\n');
	}
	if (path.startsWith('/m/') && (method === 'GET' || method === 'HEAD')) {
		return serveMedia(request, env, path.slice(3));
	}
	if (path === '/' || path === '/index.html') {
		return new Response(APP_HTML, {
			headers: {
				'Content-Type': 'text/html; charset=utf-8',
				'Cache-Control': 'no-store',
				'X-Robots-Tag': 'noindex, nofollow',
				'X-Frame-Options': 'DENY',
				'Referrer-Policy': 'same-origin',
			},
		});
	}
	if (!path.startsWith('/api/')) {
		return text('Not found', 404);
	}

	// Sign-in does not need a session.
	if (path === '/api/login' && method === 'POST') {
		return login(request, env);
	}
	if (path === '/api/logout' && method === 'POST') {
		return json({ ok: true }, 200, { 'Set-Cookie': 'sp=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0' });
	}

	const who = await whoIs(request, env);
	if (!who) {
		return json({ error: 'Please sign in.' }, 401);
	}
	// Cookie sessions must send the X-SP header (blocks cross-site form posts).
	if (who.via === 'cookie' && method !== 'GET' && request.headers.get('X-SP') !== '1') {
		return json({ error: 'Bad request.' }, 400);
	}
	const bearerOk = ['/api/media', '/api/drafts', '/api/posts'];
	if (who.via === 'bearer' && !(bearerOk.includes(path) && method === 'POST') && !((path === '/api/state' || path === '/api/report') && method === 'GET')) {
		return json({ error: 'The drafts token can only upload media and create drafts.' }, 403);
	}

	if (path === '/api/state' && method === 'GET') {
		return json(await state(env, who));
	}
	if (path === '/api/media' && method === 'POST') {
		return json(await uploadMedia(request, env, url));
	}
	if ((path === '/api/posts' || path === '/api/drafts') && method === 'POST') {
		const body = await readJson(request);
		const post = await savePost(env, null, body, who);
		return json({ id: post.id, status: 'draft', review_url: url.origin + '/#post/' + post.id });
	}
	let m = path.match(/^\/api\/posts\/([a-z0-9]+)(\/[a-z]+)?$/);
	if (m) {
		const id = m[1];
		const action = m[2] || '';
		if (!action && method === 'GET') {
			return json(await getPost(env, id, true));
		}
		if (!action && method === 'PUT') {
			return json(await savePost(env, id, await readJson(request), who));
		}
		if (!action && method === 'DELETE') {
			return json(await deletePost(env, id));
		}
		if (action === '/approve' && method === 'POST') {
			return json(await approve(env, id, who, url.origin));
		}
		if (action === '/check' && method === 'POST') {
			return json(await checkPending(env, id));
		}
		if (action === '/date' && method === 'POST') {
			const b = await readJson(request);
			return json(await setPostDate(env, id, b.post_on));
		}
		if (action === '/done' && method === 'POST') {
			const b = await readJson(request);
			return json(await phoneDone(env, id, String(b.platform || ''), b.undo === true));
		}
	}
	if (path === '/api/articles' && method === 'GET') {
		return json(await siteArticles(env, 'GET', '/api/articles/all'));
	}
	if (path === '/api/articles/action' && method === 'POST') {
		const b = await readJson(request);
		return json(await siteArticles(env, 'POST', '/api/articles/action', { slug: String(b.slug || ''), action: String(b.action || '') }));
	}
	if (path === '/api/tiktok/connect' && method === 'GET') {
		return ttConnect(env, url);
	}
	if (path === '/api/tiktok/callback' && method === 'GET') {
		return ttCallback(env, url);
	}
	if (path === '/api/tiktok/disconnect' && method === 'POST') {
		await env.SOCIAL.delete('tiktok');
		for (const d of [1, 7, 30, 90]) await env.SOCIAL.delete('analytics:' + d);
		return json({ ok: true });
	}
	if (path === '/api/analytics' && method === 'GET') {
		return json(await analytics(env, url));
	}
	if (path === '/api/report' && method === 'GET') {
		return json(await report(env, url));
	}
	if (path === '/api/settings' && method === 'POST') {
		return json(await saveSettings(env, await readJson(request)));
	}
	if (path === '/api/connect' && method === 'POST') {
		return json(await metaConnect(env, await readJson(request)));
	}
	if (path === '/api/connect/pick' && method === 'POST') {
		return json(await metaPick(env, await readJson(request)));
	}
	if (path === '/api/disconnect' && method === 'POST') {
		const s = await getSettings(env);
		Object.assign(s, { meta_page_id: '', meta_page: '', meta_token: '', meta_ig_id: '', meta_ig_user: '', meta_at: 0, meta_expires: -1, meta_data_expires: 0 });
		await env.SOCIAL.put('settings', JSON.stringify(s));
		return json({ ok: true, settings: publicSettings(s, env) });
	}
	return json({ error: 'Not found.' }, 404);
}

/* ------------------------------------------------------------------ */
/* Articles tab: "This Week in the Church" on the website              */
/* ------------------------------------------------------------------ */

// The website keeps the articles; this page lists them and publishes them for a signed-in person,
// calling the website with this Worker's DRAFTS_TOKEN. Set SITE_URL to point somewhere else.
async function siteArticles(env, method, path, body) {
	if (!env.DRAFTS_TOKEN) { throw fail('Add the DRAFTS_TOKEN secret to this Worker to use Articles.', 500); }
	const base = env.SITE_URL || 'https://catholicdoorway.com';
	let r;
	try {
		r = await fetch(base + path, { method, headers: { Authorization: 'Bearer ' + env.DRAFTS_TOKEN, 'Content-Type': 'application/json', 'User-Agent': 'CatholicDoorway Social Posts' }, body: body ? JSON.stringify(body) : undefined });
	} catch (e) {
		throw fail('Could not reach the website: ' + e.message, 502);
	}
	let d = {};
	try { d = await r.json(); } catch (e) { /* not JSON */ }
	if (!r.ok) { throw fail(d.error === 'unauthorized' ? 'The website did not accept this page\'s drafts token.' : (d.error || 'The website answered ' + r.status + '.'), r.status === 401 ? 502 : r.status); }
	return d;
}

/* ------------------------------------------------------------------ */
/* Analytics tab: how catholicdoorway.com is doing                     */
/* ------------------------------------------------------------------ */

// Visitors come from Cloudflare Web Analytics (the beacon on every page), read with the GraphQL
// Analytics API. Searches come from Google Search Console, if a service account is set up.
// Tokens stay in Worker secrets; the page only ever gets the numbers.
//   CF_API_TOKEN        secret: Cloudflare API token with Account Analytics Read (+ Account Settings Read
//                       so the site can be found by itself)
//   CF_ACCOUNT_ID       text: Cloudflare account ID (optional; found from the token when it can see one account)
//   CF_SITE_TAG         text: Web Analytics site tag (optional; found from the beacon token otherwise)
//   GSC_SERVICE_ACCOUNT secret: Google service account JSON key (optional)
//   GSC_SITE            text: Search Console property (optional, default sc-domain:catholicdoorway.com)
const CF_API = 'https://api.cloudflare.com/client/v4';
const BEACON_TOKEN = 'e8528e6a106c4138a78b047670f742e1'; // From the website's footer (src/build.py).
const RUM = 'rumPageloadEventsAdaptiveGroups';
// The first name the schema actually has is used; a breakdown whose field is missing is left out.
const RUM_DIMS = {
	date: ['date', 'datetimeDay', 'datetimeHour'],
	page: ['requestPath'],
	referrer: ['refererHost', 'refererHostname', 'referer'],
	country: ['countryName', 'clientCountryName'],
	device: ['deviceType'],
	browser: ['userAgentBrowser', 'browserName'],
};

async function analytics(env, url) {
	const days = [1, 7, 30, 90].includes(+url.searchParams.get('days')) ? +url.searchParams.get('days') : 7;
	const cacheKey = 'analytics:' + days;
	if (url.searchParams.get('fresh') !== '1') {
		const hit = await env.SOCIAL.get(cacheKey, 'json');
		if (hit) return Object.assign(hit, { cached: true });
	}
	const [visitors, search, social, tiktok] = await Promise.all([
		cfVisitors(env, days).catch((e) => ({ error: e.message || String(e) })),
		gscSearch(env, days).catch((e) => ({ error: e.message || String(e) })),
		metaStats(env, days).catch((e) => ({ error: e.message || String(e) })),
		ttStats(env, days).catch((e) => ({ error: e.message || String(e) })),
	]);
	const out = { days, made: Date.now(), visitors, search, social, tiktok };
	if (!visitors.error || !search.error) await env.SOCIAL.put(cacheKey, JSON.stringify(out), { expirationTtl: 600 });
	return out;
}

// Numbers for one fixed period, for the emailed weekly, monthly and quarterly reports.
// GET /api/report?from=YYYY-MM-DD&to=YYYY-MM-DD (both days included, UTC) [&pfrom=YYYY-MM-DD]
// The comparison period runs from pfrom up to the day before from (default: the same length).
// Signed-in people and the drafts token (read only) can call it. Finished periods are kept in KV.
async function report(env, url) {
	const day = (k) => {
		const v = String(url.searchParams.get(k) || '');
		if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(Date.parse(v + 'T00:00:00Z'))) throw fail('Give ' + k + ' as YYYY-MM-DD.');
		return Date.parse(v + 'T00:00:00Z');
	};
	const start = day('from');
	const end = day('to') + 86400000;
	if (end <= start || end - start > 400 * 86400000) throw fail('The period must be 1 to 400 days long.');
	const pstart = url.searchParams.get('pfrom') ? day('pfrom') : start - (end - start);
	if (pstart >= start) throw fail('pfrom must be before from.');
	// lean=1 (the emailed reports) skips the per-post lists, which the emails don't show. Cloudflare's free plan
	// allows 50 outside requests per call, and every post costs one or two, so busy weeks ran out (Dec 16, 2026).
	const lean = url.searchParams.get('lean') === '1';
	const W = { start, end, pstart, lean };
	const cacheKey = 'report:' + isoDay(start) + ':' + isoDay(end - 86400000) + ':' + isoDay(pstart) + (lean ? ':lean' : '');
	if (url.searchParams.get('fresh') !== '1') {
		const hit = await env.SOCIAL.get(cacheKey, 'json');
		if (hit) return Object.assign(hit, { cached: true });
	}
	const days = Math.round((end - start) / 86400000);
	const P = { start: pstart, end: start, pstart: pstart - (start - pstart) };
	const safe = (p) => p.catch((e) => ({ error: e.message || String(e) }));
	const [visitors, search, searchBefore, social, tiktok] = await Promise.all([
		safe(cfVisitors(env, days, W)),
		safe(gscSearch(env, days, W)),
		safe(gscSearch(env, days, P, true)),
		safe(metaStats(env, days, W)),
		safe(ttStats(env, days, W)),
	]);
	if (search && !search.error && !search.setup) search.previous = searchBefore && searchBefore.total ? searchBefore.total : null;
	const out = { from: isoDay(start), to: isoDay(end - 86400000), pfrom: isoDay(pstart), made: Date.now(), visitors, search, social, tiktok };
	// Google and Meta run about 2 days behind, so a period is kept for good only once it is 3 days old.
	const done = Date.now() - end > 3 * 86400000;
	const ok = [visitors, search, social, tiktok].every((x) => x && !x.error);
	await env.SOCIAL.put(cacheKey, JSON.stringify(out), { expirationTtl: done && ok ? 400 * 86400 : 3600 });
	return out;
}

async function cfApi(env, path) {
	const r = await fetch(CF_API + path, { headers: { Authorization: 'Bearer ' + env.CF_API_TOKEN } });
	let d = {};
	try { d = await r.json(); } catch (e) { /* not JSON */ }
	if (!r.ok || d.success === false) {
		const m = (d.errors || []).map((x) => x.message).join(' ') || 'Cloudflare answered ' + r.status + '.';
		throw new Error(m);
	}
	return d.result;
}

async function cfGql(env, query) {
	let r;
	try {
		r = await fetch(CF_API + '/graphql', { method: 'POST', headers: { Authorization: 'Bearer ' + env.CF_API_TOKEN, 'Content-Type': 'application/json' }, body: JSON.stringify({ query }) });
	} catch (e) {
		throw new Error('Could not reach Cloudflare: ' + e.message);
	}
	let d = {};
	try { d = await r.json(); } catch (e) { /* not JSON */ }
	if (d.errors && d.errors.length) throw new Error('Cloudflare analytics: ' + d.errors.map((x) => x.message).join(' '));
	if (!r.ok || !d.data) throw new Error('Cloudflare analytics answered ' + r.status + '.');
	return d.data;
}

async function cfAccountId(env) {
	if (env.CF_ACCOUNT_ID) return String(env.CF_ACCOUNT_ID).trim();
	const saved = await env.SOCIAL.get('cf_account');
	if (saved) return saved;
	let list = [];
	try { list = await cfApi(env, '/accounts?per_page=5'); } catch (e) { list = []; }
	if (!list || list.length !== 1) throw new Error('Add a text variable CF_ACCOUNT_ID with your Cloudflare account ID (Workers & Pages overview, right side).');
	await env.SOCIAL.put('cf_account', list[0].id);
	return list[0].id;
}

async function cfSiteTag(env, account) {
	if (env.CF_SITE_TAG) return String(env.CF_SITE_TAG).trim();
	const saved = await env.SOCIAL.get('cf_site_tag');
	if (saved) return saved;
	let sites;
	try {
		sites = await cfApi(env, '/accounts/' + account + '/rum/site_info/list?per_page=50');
	} catch (e) {
		throw new Error('Could not find the Web Analytics site (' + e.message + '). Give the API token "Account Settings: Read" too, or add a text variable CF_SITE_TAG.');
	}
	sites = sites || [];
	const pick = sites.find((s) => s.site_token === BEACON_TOKEN) || sites.find((s) => JSON.stringify(s).includes('catholicdoorway.com')) || (sites.length === 1 ? sites[0] : null);
	if (!pick || !pick.site_tag) throw new Error('No Web Analytics site for catholicdoorway.com was found in this Cloudflare account.');
	await env.SOCIAL.put('cf_site_tag', pick.site_tag);
	return pick.site_tag;
}

// Reads the field names of the Web Analytics dataset from the API itself, so a renamed field
// drops one breakdown instead of breaking the tab. Kept for 30 days (rebuilding it takes about 8 requests).
async function rumSchema(env) {
	const saved = await env.SOCIAL.get('cf_rum_schema_v2', 'json');
	if (saved) return saved;
	const T = 'fragment T on __Type{name kind ofType{name kind ofType{name kind ofType{name kind}}}}';
	const typeOf = (t) => { while (t && !t.name) t = t.ofType; return t ? t.name : ''; };
	const fields = async (name) => {
		const d = await cfGql(env, 'query{__type(name:' + JSON.stringify(name) + '){fields{name type{...T} args{name type{...T}}} inputFields{name type{...T}}}}' + T);
		return d.__type || { fields: [], inputFields: [] };
	};
	const field = (t, n) => (t.fields || []).find((f) => f.name === n);
	const root = (await cfGql(env, 'query{__schema{queryType{name}}}')).__schema.queryType.name;
	const viewer = field(await fields(root), 'viewer');
	const accounts = viewer && field(await fields(typeOf(viewer.type)), 'accounts');
	const rum = accounts && field(await fields(typeOf(accounts.type)), RUM);
	if (!rum) throw new Error('This Cloudflare account has no Web Analytics data set (' + RUM + ').');
	const group = await fields(typeOf(rum.type));
	const filterArg = (rum.args || []).find((a) => a.name === 'filter');
	const [dims, sums, filter] = await Promise.all([
		field(group, 'dimensions') ? fields(typeOf(field(group, 'dimensions').type)) : { fields: [] },
		field(group, 'sum') ? fields(typeOf(field(group, 'sum').type)) : { fields: [] },
		filterArg ? fields(typeOf(filterArg.type)) : { inputFields: [] },
	]);
	const have = (dims.fields || []).map((f) => f.name);
	const fnames = (filter.inputFields || []).map((f) => f.name);
	const out = { dims: {}, visits: (sums.fields || []).some((f) => f.name === 'visits'), time: fnames.includes('datetime_geq') ? 'datetime' : 'date', lt: fnames.includes('datetime_lt') || fnames.includes('date_lt') ? 'lt' : 'leq', siteTag: fnames.includes('siteTag') };
	for (const [k, names] of Object.entries(RUM_DIMS)) out.dims[k] = names.find((n) => have.includes(n)) || '';
	out.all = have;
	await env.SOCIAL.put('cf_rum_schema_v2', JSON.stringify(out), { expirationTtl: 30 * 86400 });
	return out;
}

// Adds up hourly rows into days (UTC) when the data set has no plain date field.
function byDay(list) {
	const m = new Map();
	for (const r of list) {
		const k = r.name.slice(0, 10);
		const x = m.get(k) || { name: k, views: 0, visits: 0 };
		x.views += r.views;
		x.visits += r.visits;
		m.set(k, x);
	}
	return [...m.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
}

function isoDay(t) {
	return new Date(t).toISOString().slice(0, 10);
}

async function cfVisitors(env, days, W) {
	if (!env.CF_API_TOKEN) return { setup: true };
	const account = await cfAccountId(env);
	const site = await cfSiteTag(env, account);
	if (!/^[A-Za-z0-9_-]{8,64}$/.test(site) || !/^[a-f0-9]{32}$/i.test(account)) throw new Error('The Cloudflare account ID or site tag does not look right.');
	const sc = await rumSchema(env);
	if (!sc.siteTag) throw new Error('The Web Analytics data set cannot be filtered by site.');
	const now = Date.now();
	const span = days * 86400000;
	const win = (a, b) => sc.time === 'datetime'
		? '{datetime_geq:"' + new Date(a).toISOString().slice(0, 19) + 'Z",datetime_' + (sc.lt || 'lt') + ':"' + new Date(b).toISOString().slice(0, 19) + 'Z",siteTag:"' + site + '"}'
		: '{date_geq:"' + isoDay(a) + '",date_' + (sc.lt || 'lt') + ':"' + isoDay(sc.lt === 'leq' ? b - 86400000 : b) + '",siteTag:"' + site + '"}';
	// "Today" and "7 days" end now; whole UTC days are used when the data set only has dates.
	const end = W ? W.end : sc.time === 'datetime' ? now : Date.parse(isoDay(now)) + 86400000;
	const F = W ? win(W.start, W.end) : win(end - span, end);
	const P = W ? win(W.pstart, W.start) : win(end - 2 * span, end - span);
	const m = 'count' + (sc.visits ? ' sum{visits}' : '');
	const d = sc.dims;
	let q = 'tot:' + RUM + '(limit:1,filter:' + F + '){' + m + '} prev:' + RUM + '(limit:1,filter:' + P + '){' + m + '}';
	if (d.date && days > 1 && days <= 92) q += ' days:' + RUM + '(limit:' + (d.date === 'datetimeHour' ? days * 24 + 48 : 100) + ',filter:' + F + ',orderBy:[' + d.date + '_ASC]){' + m + ' dimensions{' + d.date + '}}';
	for (const k of ['page', 'referrer', 'country', 'device', 'browser']) {
		if (d[k]) q += ' ' + k + ':' + RUM + '(limit:' + (k === 'referrer' ? 30 : k === 'page' ? 15 : 10) + ',filter:' + F + ',orderBy:[' + (sc.visits ? 'sum_visits_DESC' : 'count_DESC') + ']){' + m + ' dimensions{' + d[k] + '}}';
	}
	const data = await cfGql(env, '{viewer{accounts(filter:{accountTag:"' + account + '"}){' + q + '}}}');
	const a = (data.viewer.accounts || [])[0] || {};
	const num = (r) => ({ views: (r && r.count) || 0, visits: (r && r.sum && r.sum.visits) || 0 });
	const rows = (list, dim) => (list || []).map((r) => Object.assign({ name: String((r.dimensions || {})[dim] || '') }, num(r)));
	const out = {
		from: W ? W.start : end - span,
		to: end,
		total: num((a.tot || [])[0]),
		previous: num((a.prev || [])[0]),
		has_visits: sc.visits,
		fields: sc.all || [],
		daily: byDay(rows(a.days, d.date)),
	};
	for (const k of ['page', 'referrer', 'country', 'device', 'browser']) out[k] = d[k] ? rows(a[k], d[k]) : null;
	return out;
}

/* Google Search Console (optional) */

function pemToDer(pem) {
	const b = atob(String(pem).replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''));
	return Uint8Array.from(b, (c) => c.charCodeAt(0)).buffer;
}

// One token serves every Search Console call for about an hour, so it is kept per Worker instance
// (the promise is shared, so two calls at once still ask Google only once).
let gToken = null;
function googleToken(sa) {
	const now = Math.floor(Date.now() / 1000);
	if (gToken && gToken.email === sa.client_email && gToken.exp - now > 300) return gToken.token;
	const token = newGoogleToken(sa);
	gToken = { email: sa.client_email, token, exp: now + 3300 };
	token.catch(() => { gToken = null; });
	return token;
}

async function newGoogleToken(sa) {
	const now = Math.floor(Date.now() / 1000);
	const enc = (o) => b64url(new TextEncoder().encode(JSON.stringify(o)));
	const unsigned = enc({ alg: 'RS256', typ: 'JWT' }) + '.' + enc({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/webmasters.readonly', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 });
	const key = await crypto.subtle.importKey('pkcs8', pemToDer(sa.private_key), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
	const jwt = unsigned + '.' + b64url(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned)));
	const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }) });
	const d = await r.json().catch(() => ({}));
	if (!r.ok || !d.access_token) throw new Error('Google did not accept the service account (' + (d.error_description || d.error || r.status) + ').');
	return d.access_token;
}

async function gscSearch(env, days, W, totalsOnly) {
	if (!env.GSC_SERVICE_ACCOUNT) return { setup: true };
	let sa;
	try { sa = JSON.parse(env.GSC_SERVICE_ACCOUNT); } catch (e) { throw new Error('GSC_SERVICE_ACCOUNT is not the JSON key file. Paste the whole file as the secret.'); }
	if (!sa.client_email || !sa.private_key) throw new Error('GSC_SERVICE_ACCOUNT is missing client_email or private_key.');
	const token = await googleToken(sa);
	const site = env.GSC_SITE || 'sc-domain:catholicdoorway.com';
	// Google's numbers run about 2 days behind, so the window ends 2 days ago (at least 7 days long).
	const len = Math.max(days, 7);
	const end = Date.now() - 2 * 86400000;
	const startDate = W ? isoDay(W.start) : isoDay(end - (len - 1) * 86400000);
	const endDate = W ? isoDay(W.end - 86400000) : isoDay(end);
	const ask = async (dimensions, rowLimit) => {
		const r = await fetch('https://www.googleapis.com/webmasters/v3/sites/' + encodeURIComponent(site) + '/searchAnalytics/query', {
			method: 'POST',
			headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
			body: JSON.stringify({ startDate, endDate, dimensions, rowLimit }),
		});
		const d = await r.json().catch(() => ({}));
		if (!r.ok) throw new Error('Search Console: ' + ((d.error && d.error.message) || r.status) + (r.status === 403 ? ' Add ' + sa.client_email + ' as a user on the Search Console property.' : ''));
		return (d.rows || []).map((x) => ({ name: (x.keys || [])[0] || '', clicks: x.clicks || 0, impressions: x.impressions || 0, ctr: x.ctr || 0, position: x.position || 0 }));
	};
	if (totalsOnly) {
		const tot = await ask([], 1);
		return { from: startDate, to: endDate, total: tot[0] || { clicks: 0, impressions: 0, ctr: 0, position: 0 }, queries: [], pages: [] };
	}
	const [tot, queries, pages] = await Promise.all([ask([], 1), ask(['query'], 100), ask(['page'], 100)]);
	// The same page can come back as www/non-www or http/https; add those together by path.
	const merged = new Map();
	for (const r of pages) {
		const k = r.name.replace(/^https?:\/\/(www\.)?[^/]+/, '').replace(/(.)\/$/, '$1') || '/';
		const x = merged.get(k) || { name: k, clicks: 0, impressions: 0, pos: 0 };
		x.clicks += r.clicks;
		x.impressions += r.impressions;
		x.pos += r.position * r.impressions;
		merged.set(k, x);
	}
	const top = (list, n) => list.sort((a, b) => b.impressions - a.impressions || b.clicks - a.clicks).slice(0, n);
	const pageRows = [...merged.values()].map((x) => ({ name: x.name, clicks: x.clicks, impressions: x.impressions, ctr: x.impressions ? x.clicks / x.impressions : 0, position: x.impressions ? x.pos / x.impressions : 0 }));
	return { from: startDate, to: endDate, total: tot[0] || { clicks: 0, impressions: 0, ctr: 0, position: 0 }, queries: top(queries, 15), pages: top(pageRows, 15) };
}

/* ------------------------------------------------------------------ */
/* Helpers                                                            */
/* ------------------------------------------------------------------ */

/* ---- Facebook and Instagram numbers (needs read_insights + instagram_manage_insights on the Page connection) ---- */

// Splits [from, to] (unix seconds) into pieces no longer than maxDays, because Meta caps the range per call.
function spans(from, to, maxDays) {
	const out = [];
	for (let a = from; a < to; a += maxDays * 86400) out.push([a, Math.min(to, a + maxDays * 86400)]);
	return out;
}

async function metaStats(env, days, W) {
	const s = await getSettings(env);
	if (!s.meta_token || !s.meta_page_id) return { setup: true };
	const end = W ? Math.floor(W.end / 1000) : Math.floor(Date.now() / 1000);
	const start = W ? Math.floor(W.start / 1000) : end - days * 86400;
	const prev = W ? Math.floor(W.pstart / 1000) : start - days * 86400;
	const [fb, ig] = await Promise.all([
		fbStats(s, prev, start, end, W && W.lean).catch((e) => ({ error: e.message || String(e) })),
		s.meta_ig_id ? igStats(s, prev, start, end, W && W.lean).catch((e) => ({ error: e.message || String(e) })) : null,
	]);
	return { page: s.meta_page, ig_user: s.meta_ig_user, from: start * 1000, to: end * 1000, fb, ig };
}

// At most this many posts per network get their own views call (newest first), to stay under the request cap.
const POST_DETAIL = 8;

const FB_METRICS = ['page_media_view', 'page_total_media_view_unique', 'page_post_engagements', 'page_video_views', 'page_daily_follows_unique', 'page_daily_unfollows_unique'];

async function fbStats(s, prev, start, end, lean) {
	const page = s.meta_page_id;
	const now = {}, before = {}, missing = [];
	const got = new Set();
	let refused = '';
	const add = (res) => {
		for (const row of res.data || []) {
			const m = row.name;
			for (const v of row.values || []) {
				const t = Date.parse(v.end_time) / 1000;
				const n = typeof v.value === 'number' ? v.value : 0;
				got.add(m);
				if (t > start) now[m] = (now[m] || 0) + n;
				else if (t > prev) before[m] = (before[m] || 0) + n;
			}
		}
	};
	// All metrics in one call per date range; if Meta refuses that (say a metric was retired),
	// fall back to one call per metric so the others still show.
	for (const [a, b] of spans(prev, end, 90)) {
		try {
			add(await graph(s, 'GET', page + '/insights', { metric: FB_METRICS.join(','), period: 'day', since: a, until: b }));
			continue;
		} catch (e) {
			if (/refused permission/.test(e.message)) refused = e.message;
		}
		await Promise.all(
			FB_METRICS.map(async (m) => {
				try {
					add(await graph(s, 'GET', page + '/insights', { metric: m, period: 'day', since: a, until: b }));
				} catch (e) {
					if (/refused permission/.test(e.message)) refused = e.message;
				}
			})
		);
	}
	for (const m of FB_METRICS) if (!got.has(m)) missing.push(m);
	if (refused && missing.length === FB_METRICS.length) throw new Error(refused);
	const info = await graph(s, 'GET', page, { fields: 'followers_count,fan_count' }).catch(() => ({}));
	let posts = [];
	let postsError = '';
	if (lean) return { now, before, missing, followers: info.followers_count ?? info.fan_count ?? null, posted: null, posts: [], posts_error: '' };
	try {
		const q = { since: start, until: end, limit: 50 };
		// Try the Page's posts, then its published posts, then its feed; with and without reaction counts
		// (those can need pages_read_user_content). The first list that has anything wins.
		let res = { data: [] };
		const tried = [];
		outer: for (const edge of ['posts', 'published_posts', 'feed']) {
			for (const fields of ['id,message,created_time,permalink_url,full_picture,shares,reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0)', 'id,message,created_time,permalink_url,full_picture,shares']) {
				try {
					const r = await graph(s, 'GET', page + '/' + edge, Object.assign({ fields }, q));
					tried.push(edge + ': ' + (r.data || []).length);
					if ((r.data || []).length) {
						res = r;
						break outer;
					}
					break;
				} catch (e) {
					tried.push(edge + ': ' + (e.message || e));
				}
			}
		}
		if (!res.data.length) postsError = 'Facebook listed no posts for these dates (' + tried.join('; ') + ').';
		posts = await Promise.all(
			(res.data || []).slice(0, 25).map(async (p, i) => {
				let views = null;
				let insReactions = 0;
				// Only the newest posts get a views call (both metrics in one request).
				if (i < POST_DETAIL) {
					try {
						const ins = await graph(s, 'GET', p.id + '/insights', { metric: 'post_media_view,post_reactions_by_type_total' });
						for (const row of ins.data || []) {
							const v = row.values && row.values[0] ? row.values[0].value : null;
							if (row.name === 'post_media_view') views = v === null ? null : Number(v) || 0;
							else if (row.name === 'post_reactions_by_type_total' && v && typeof v === 'object') insReactions = Object.values(v).reduce((n, x) => n + (Number(x) || 0), 0);
						}
					} catch (e) {
						/* leave it out */
					}
				}
				// Reaction counts on the post need pages_read_user_content; insights give them without it.
				const r = Math.max(p.reactions && p.reactions.summary ? p.reactions.summary.total_count || 0 : 0, insReactions);
				const c = p.comments && p.comments.summary ? p.comments.summary.total_count || 0 : 0;
				const sh = p.shares ? p.shares.count || 0 : 0;
				return { text: String(p.message || '').slice(0, 160), at: Date.parse(p.created_time), link: p.permalink_url || '', pic: p.full_picture || '', views, interactions: r + c + sh };
			})
		);
	} catch (e) {
		posts = [];
		postsError = e.message || String(e);
	}
	posts.sort((a, b) => (b.views || 0) - (a.views || 0) || b.interactions - a.interactions);
	return { now, before, missing, followers: info.followers_count ?? info.fan_count ?? null, posted: posts.length, posts: posts.slice(0, 5), posts_error: postsError };
}

async function igTotal(s, metric, a, b, extra) {
	let sum = 0, got = false;
	for (const [x, y] of spans(a, b, 30)) {
		const res = await graph(s, 'GET', s.meta_ig_id + '/insights', Object.assign({ metric, period: 'day', metric_type: 'total_value', since: x, until: y }, extra || {}));
		const row = (res.data || [])[0];
		if (!row || !row.total_value) continue;
		got = true;
		if (extra && extra.breakdown) {
			const out = {};
			for (const bd of row.total_value.breakdowns || []) for (const r of bd.results || []) out[r.dimension_values[0]] = (out[r.dimension_values[0]] || 0) + (r.value || 0);
			sum = typeof sum === 'object' ? sum : {};
			for (const k in out) sum[k] = (sum[k] || 0) + out[k];
		} else sum += Number(row.total_value.value) || 0;
	}
	return got ? sum : null;
}

// Several plain total_value metrics in one call per date range: { metric: number|null }.
async function igTotals(s, metrics, a, b) {
	const sum = {};
	for (const [x, y] of spans(a, b, 30)) {
		const res = await graph(s, 'GET', s.meta_ig_id + '/insights', { metric: metrics.join(','), period: 'day', metric_type: 'total_value', since: x, until: y });
		for (const row of res.data || []) {
			if (!row.total_value) continue;
			sum[row.name] = (sum[row.name] || 0) + (Number(row.total_value.value) || 0);
		}
	}
	const out = {};
	for (const m of metrics) out[m] = m in sum ? sum[m] : null;
	return out;
}

async function igStats(s, prev, start, end, lean) {
	const ig = s.meta_ig_id;
	const pair = async (m, extra) => {
		const [n, b] = await Promise.all([igTotal(s, m, start, end, extra).catch((e) => e), igTotal(s, m, prev, start, extra).catch(() => null)]);
		return n instanceof Error ? { err: n.message, now: null, before: b } : { now: n, before: b };
	};
	const IG_METRICS = ['views', 'reach', 'accounts_engaged', 'total_interactions'];
	// One call per period for the four totals; one call per metric only if Meta refuses the combined call.
	const combined = await Promise.all([igTotals(s, IG_METRICS, start, end), igTotals(s, IG_METRICS, prev, start).catch(() => null)]).catch(() => null);
	const one = (m) => (combined ? Promise.resolve({ now: combined[0][m], before: combined[1] ? combined[1][m] : null }) : pair(m));
	const [views, reach, engaged, inter, follows] = await Promise.all([one('views'), one('reach'), one('accounts_engaged'), one('total_interactions'), pair('follows_and_unfollows', { breakdown: 'follow_type' })]);
	const all = [views, reach, engaged, inter];
	const perm = all.find((x) => x.err && /refused permission/.test(x.err));
	if (perm && all.every((x) => x.err)) throw new Error(perm.err);
	const info = await graph(s, 'GET', ig, { fields: 'followers_count,username' }).catch(() => ({}));
	let media = [];
	if (lean) return { views, reach, engaged, interactions: inter, follows: follows.now && typeof follows.now === 'object' ? follows.now.FOLLOWER || 0 : null, unfollows: follows.now && typeof follows.now === 'object' ? follows.now.NON_FOLLOWER || 0 : null, followers: info.followers_count ?? null, posted: null, post_views: null, post_interactions: null, posts: [], posts_error: '' };
	try {
		const res = await graph(s, 'GET', ig + '/media', { fields: 'id,caption,media_product_type,media_type,timestamp,permalink,thumbnail_url,media_url,like_count,comments_count', limit: 50 });
		media = (res.data || []).filter((m) => {
			const t = Date.parse(m.timestamp) / 1000;
			return t >= start && t <= end;
		});
		media = await Promise.all(
			media.slice(0, 25).map(async (m, i) => {
				const out = { text: String(m.caption || '').slice(0, 160), at: Date.parse(m.timestamp), link: m.permalink || '', pic: m.thumbnail_url || (m.media_type === 'VIDEO' ? '' : m.media_url) || '', kind: m.media_product_type === 'REELS' ? 'Reel' : 'Post', views: null, interactions: (m.like_count || 0) + (m.comments_count || 0) };
				if (i < POST_DETAIL) try {
					const ins = await graph(s, 'GET', m.id + '/insights', { metric: 'views,total_interactions' });
					for (const row of ins.data || []) {
						const v = row.total_value ? row.total_value.value : row.values && row.values[0] ? row.values[0].value : null;
						if (row.name === 'views') out.views = Number(v) || 0;
						if (row.name === 'total_interactions') out.interactions = Number(v) || 0;
					}
				} catch (e) {
					/* keep likes + comments */
				}
				return out;
			})
		);
	} catch (e) {
		media = [];
		var mediaError = e.message || String(e);
	}
	media.sort((a, b) => (b.views || 0) - (a.views || 0) || b.interactions - a.interactions);
	const f = follows.now && typeof follows.now === 'object' ? follows.now : null;
	return {
		views,
		reach,
		engaged,
		interactions: inter,
		follows: f ? f.FOLLOWER || 0 : null,
		unfollows: f ? f.NON_FOLLOWER || 0 : null,
		followers: info.followers_count ?? null,
		posted: media.length,
		post_views: media.reduce((n, m) => n + (m.views || 0), 0),
		post_interactions: media.reduce((n, m) => n + (m.interactions || 0), 0),
		posts: media.slice(0, 5),
		posts_error: typeof mediaError === 'string' ? mediaError : '',
	};
}

/* ---- TikTok numbers (Login Kit + Display API; scopes user.info.basic, user.info.stats, video.list) ---- */
// TikTok only gives running totals, so a snapshot is saved once a day (cron, or the first Analytics visit
// of the day) and the report shows the change between snapshots.

const TT_AUTH = 'https://www.tiktok.com/v2/auth/authorize/';
const TT_API = 'https://open.tiktokapis.com/v2/';
const TT_SCOPES = 'user.info.basic,user.info.stats,video.list';

function ttRedirect(origin) {
	return origin + '/api/tiktok/callback/';
}

async function ttConnect(env, url) {
	if (!env.TIKTOK_CLIENT_KEY || !env.TIKTOK_CLIENT_SECRET) throw fail('Add the TIKTOK_CLIENT_KEY and TIKTOK_CLIENT_SECRET secrets to this Worker first.');
	const state = randomId(16);
	await env.SOCIAL.put('tt_state:' + state, '1', { expirationTtl: 900 });
	const q = new URLSearchParams({ client_key: env.TIKTOK_CLIENT_KEY, scope: TT_SCOPES, response_type: 'code', redirect_uri: ttRedirect(url.origin), state, disable_auto_auth: '1' });
	return Response.redirect(TT_AUTH + '?' + q.toString(), 302);
}

async function ttToken(env, params) {
	const body = new URLSearchParams(Object.assign({ client_key: env.TIKTOK_CLIENT_KEY, client_secret: env.TIKTOK_CLIENT_SECRET }, params));
	const res = await fetch(TT_API + 'oauth/token/', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Cache-Control': 'no-cache' }, body });
	const d = await res.json().catch(() => ({}));
	if (!res.ok || d.error || !d.access_token) throw new Error('TikTok: ' + (d.error_description || d.error || 'HTTP ' + res.status));
	const now = Date.now();
	return { access: d.access_token, refresh: d.refresh_token, expires: now + (d.expires_in || 0) * 1000, refresh_expires: now + (d.refresh_expires_in || 0) * 1000, open_id: d.open_id || '', scope: d.scope || '' };
}

async function ttCallback(env, url) {
	const back = (msg) => Response.redirect(url.origin + '/' + (msg ? '?tt=' + encodeURIComponent(msg.slice(0, 300)) : '?tt=ok') + '#analytics', 302);
	const state = url.searchParams.get('state') || '';
	if (!state || !(await env.SOCIAL.get('tt_state:' + state))) return back('That TikTok sign-in expired. Try Connect TikTok again.');
	await env.SOCIAL.delete('tt_state:' + state);
	if (url.searchParams.get('error')) return back(url.searchParams.get('error_description') || url.searchParams.get('error'));
	try {
		const tok = await ttToken(env, { code: url.searchParams.get('code') || '', grant_type: 'authorization_code', redirect_uri: ttRedirect(url.origin) });
		const me = await ttCall(tok.access, 'GET', 'user/info/?fields=open_id,display_name');
		tok.name = (me.user && me.user.display_name) || '';
		tok.at = Date.now();
		await env.SOCIAL.put('tiktok', JSON.stringify(tok));
		await ttSnapshot(env, true).catch(() => null);
		for (const d of [1, 7, 30, 90]) await env.SOCIAL.delete('analytics:' + d);
		return back('');
	} catch (e) {
		return back(e.message);
	}
}

async function ttCall(access, method, path, body) {
	const res = await fetch(TT_API + path, { method, headers: Object.assign({ Authorization: 'Bearer ' + access }, body ? { 'Content-Type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined });
	const d = await res.json().catch(() => ({}));
	if (!res.ok || (d.error && d.error.code && d.error.code !== 'ok')) throw new Error('TikTok: ' + ((d.error && (d.error.message || d.error.code)) || 'HTTP ' + res.status));
	return d.data || {};
}

async function ttAccess(env) {
	const tok = await env.SOCIAL.get('tiktok', 'json');
	if (!tok) return null;
	if (tok.expires - Date.now() > 5 * 60000) return tok;
	if (tok.refresh_expires && tok.refresh_expires < Date.now()) throw new Error('The TikTok connection ran out after 180 days unused. Click Connect TikTok again.');
	const fresh = await ttToken(env, { grant_type: 'refresh_token', refresh_token: tok.refresh });
	const next = Object.assign(tok, fresh);
	await env.SOCIAL.put('tiktok', JSON.stringify(next));
	return next;
}

// Reads the account totals and every video's running counts (up to 200 videos).
async function ttRead(env) {
	const tok = await ttAccess(env);
	if (!tok) return null;
	const me = await ttCall(tok.access, 'GET', 'user/info/?fields=display_name,follower_count,likes_count,video_count');
	const videos = [];
	let cursor = 0;
	let videoError = '';
	// video.list is optional: without it the account totals still work.
	if (!tok.scope || tok.scope.split(',').includes('video.list')) {
		try {
			for (let i = 0; i < 10; i++) {
				const d = await ttCall(tok.access, 'POST', 'video/list/?fields=id,create_time,cover_image_url,share_url,video_description,title,view_count,like_count,comment_count,share_count', Object.assign({ max_count: 20 }, cursor ? { cursor } : {}));
				videos.push(...(d.videos || []));
				if (!d.has_more) break;
				cursor = d.cursor;
			}
		} catch (e) {
			videoError = e.message || String(e);
		}
	} else videoError = 'The TikTok app does not have the video.list scope, so video views and the top list are not available.';
	return { tok, user: me.user || {}, videos, videoError };
}

function dayKey(t) {
	return new Date(t).toISOString().slice(0, 10);
}

async function ttSnapshot(env, force) {
	const snaps = (await env.SOCIAL.get('tt_snaps', 'json')) || [];
	const today = dayKey(Date.now());
	if (!force && snaps.length && snaps[snaps.length - 1].day === today) return snaps;
	const r = await ttRead(env);
	if (!r) return snaps;
	const snap = {
		day: today,
		followers: r.user.follower_count || 0,
		likes: r.user.likes_count || 0,
		videos: r.user.video_count || 0,
		views: r.videoError ? null : r.videos.reduce((n, v) => n + (v.view_count || 0), 0),
	};
	const out = snaps.filter((x) => x.day !== today).concat([snap]).slice(-200);
	await env.SOCIAL.put('tt_snaps', JSON.stringify(out));
	return out;
}

async function ttStats(env, days, W) {
	if (!env.TIKTOK_CLIENT_KEY || !env.TIKTOK_CLIENT_SECRET) return { setup: true };
	const r = await ttRead(env);
	if (!r) return { connect: true };
	const snaps = await ttSnapshot(env, false);
	const end = W ? W.end : Date.now();
	const start = W ? W.start : end - days * 86400000;
	const pstart = W ? W.pstart : start - days * 86400000;
	const startDay = dayKey(start);
	// For a report, the period ends with the snapshot taken on the morning after its last day.
	const last = W ? snaps.filter((x) => x.day <= dayKey(end)).pop() : snaps[snaps.length - 1];
	// The snapshot taken on or just before the first day of the period.
	const base = snaps.filter((x) => x.day <= startDay).pop();
	const gain = (k) => (base && last && base[k] !== null && base[k] !== undefined && last[k] !== null && last[k] !== undefined ? last[k] - base[k] : null);
	const inPeriod = r.videos.filter((v) => v.create_time * 1000 >= start && v.create_time * 1000 < end);
	const prevPeriod = r.videos.filter((v) => v.create_time * 1000 >= pstart && v.create_time * 1000 < start);
	const pbase = snaps.filter((x) => x.day <= dayKey(pstart)).pop();
	const pgain = (k) => (pbase && base && pbase.day < base.day && pbase[k] != null && base[k] != null ? base[k] - pbase[k] : null);
	inPeriod.sort((a, b) => (b.view_count || 0) - (a.view_count || 0));
	return {
		name: r.tok.name || r.user.display_name || '',
		video_error: r.videoError || '',
		first: snaps.length ? snaps[0].day : '',
		views: gain('views'),
		follows: gain('followers'),
		likes: gain('likes'),
		before: { views: pgain('views'), follows: pgain('followers'), likes: pgain('likes') },
		posted: inPeriod.length,
		posted_before: prevPeriod.length,
		posted_views: inPeriod.reduce((n, v) => n + (v.view_count || 0), 0),
		followers: r.user.follower_count ?? null,
		total_likes: r.user.likes_count ?? null,
		posts: inPeriod.slice(0, 5).map((v) => ({
			text: String(v.video_description || v.title || '').slice(0, 160),
			at: v.create_time * 1000,
			link: v.share_url || '',
			pic: v.cover_image_url || '',
			views: v.view_count || 0,
			interactions: (v.like_count || 0) + (v.comment_count || 0) + (v.share_count || 0),
		})),
	};
}

function json(data, status = 200, headers = {}) {
	return new Response(JSON.stringify(data), {
		status,
		headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' }, headers),
	});
}

function text(body, status = 200) {
	return new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Robots-Tag': 'noindex' } });
}

function fail(message, status = 400) {
	const e = new Error(message);
	e.status = status;
	return e;
}

async function readJson(request) {
	try {
		return await request.json();
	} catch (e) {
		throw fail('Expected JSON.');
	}
}

function randomId(bytes = 9) {
	const a = new Uint8Array(bytes);
	crypto.getRandomValues(a);
	return Array.from(a, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, bytes * 2).replace(/[^a-z0-9]/g, 'x');
}

function b64url(buf) {
	let s = '';
	new Uint8Array(buf).forEach((b) => (s += String.fromCharCode(b)));
	return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function hmac(env, data) {
	const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('sp:' + (env.SESSION_SECRET || env.ADMIN_PASSWORD)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
	return b64url(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data)));
}

async function sameText(a, b) {
	// Compare digests so the time taken does not depend on where they differ.
	const da = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(a))));
	const db = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(b))));
	let diff = 0;
	for (let i = 0; i < da.length; i++) diff |= da[i] ^ db[i];
	return diff === 0;
}

// Coach notes from the posting skills (post-writer, post-grader, viral-hooks): a score, the hook
// pattern, why it works, the grader's scorecard and up to 3 alternate captions. Display only.
function cleanCoach(c) {
	if (!c || typeof c !== 'object') return null;
	const num = (n) => { const v = Number(n); return isFinite(v) ? Math.max(0, Math.min(10, Math.round(v * 10) / 10)) : null; };
	const card = (a) => (Array.isArray(a) ? a : []).slice(0, 8).map((r) => ({ name: cleanText(r && r.name, 40).trim(), score: num(r && r.score) })).filter((r) => r.name && r.score !== null);
	const fixes = (a) => (Array.isArray(a) ? a : []).slice(0, 3).map((f) => cleanText(f, 300).trim()).filter(Boolean);
	const out = {
		score: num(c.score),
		hook: cleanText(c.hook, 80).trim(),
		why: cleanText(c.why, 400).trim(),
		scorecard: card(c.scorecard),
		fixes: fixes(c.fixes),
		alternates: (Array.isArray(c.alternates) ? c.alternates : []).slice(0, 3).filter((a) => a && typeof a === 'object').map((a) => ({ caption: cleanText(a.caption, 2200).trim(), hook: cleanText(a.hook, 80).trim(), score: num(a.score), why: cleanText(a.why, 400).trim(), scorecard: card(a.scorecard), fixes: fixes(a.fixes) })).filter((a) => a.caption),
	};
	return out.score === null && !out.hook && !out.why && !out.alternates.length ? null : out;
}

function cleanText(s, max) {
	return String(s == null ? '' : s).replace(/\r\n/g, '\n').slice(0, max);
}

/* ------------------------------------------------------------------ */
/* Sign-in                                                            */
/* ------------------------------------------------------------------ */

async function login(request, env) {
	const b = await readJson(request);
	const ip = request.headers.get('CF-Connecting-IP') || 'x';
	const lockKey = 'lock:' + ip;
	const tries = parseInt((await env.SOCIAL.get(lockKey)) || '0', 10);
	if (tries >= 8) {
		return json({ error: 'Too many tries. Wait 15 minutes and try again.' }, 429);
	}
	if (!(await sameText(b.password || '', env.ADMIN_PASSWORD))) {
		await env.SOCIAL.put(lockKey, String(tries + 1), { expirationTtl: 900 });
		await new Promise((r) => setTimeout(r, 800));
		return json({ error: "That password didn't work. Try again." }, 401);
	}
	const name = cleanText(b.name, 40).replace(/[|]/g, '').trim() || 'Staff';
	const days = b.remember ? 30 : 1;
	const exp = Math.floor(Date.now() / 1000) + days * 86400;
	const payload = b64url(new TextEncoder().encode(exp + '|' + name));
	const token = payload + '.' + (await hmac(env, payload));
	return json({ ok: true }, 200, {
		'Set-Cookie': 'sp=' + token + '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=' + days * 86400,
	});
}

async function whoIs(request, env) {
	const auth = request.headers.get('Authorization') || '';
	if (auth.startsWith('Bearer ') && env.DRAFTS_TOKEN) {
		if (await sameText(auth.slice(7).trim(), env.DRAFTS_TOKEN)) {
			return { name: 'Drafts API', via: 'bearer' };
		}
		return null;
	}
	const cookie = request.headers.get('Cookie') || '';
	const m = cookie.match(/(?:^|;\s*)sp=([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)/);
	if (!m) return null;
	if (!(await sameText(await hmac(env, m[1]), m[2]))) return null;
	let raw;
	try {
		raw = atob(m[1].replace(/-/g, '+').replace(/_/g, '/'));
		raw = new TextDecoder().decode(Uint8Array.from(raw, (c) => c.charCodeAt(0)));
	} catch (e) {
		return null;
	}
	const [exp, name] = raw.split('|');
	if (parseInt(exp, 10) < Date.now() / 1000) return null;
	return { name: name || 'Staff', via: 'cookie' };
}

/* ------------------------------------------------------------------ */
/* Settings                                                           */
/* ------------------------------------------------------------------ */

async function getSettings(env) {
	const raw = await env.SOCIAL.get('settings', 'json');
	return Object.assign({}, DEFAULT_SETTINGS, raw || {});
}

function publicSettings(s, env) {
	const out = Object.assign({}, s);
	delete out.meta_token;
	out.connected = !!s.meta_token;
	out.site_name = s.site_name || env.SITE_NAME || 'Social Posts';
	out.drafts_api = !!env.DRAFTS_TOKEN;
	out.version = VERSION;
	return out;
}

async function saveSettings(env, b) {
	const s = await getSettings(env);
	if ('test_mode' in b) s.test_mode = !!b.test_mode;
	if ('site_name' in b) s.site_name = cleanText(b.site_name, 80).trim();
	if ('site_link' in b) {
		const l = cleanText(b.site_link, 300).trim();
		s.site_link = /^https?:\/\//i.test(l) || l === '' ? l : 'https://' + l;
	}
	if ('accent' in b && /^#[0-9a-f]{6}$/i.test(String(b.accent))) s.accent = b.accent;
	if ('facebook_via' in b) s.facebook_via = b.facebook_via === 'share' ? 'share' : 'meta';
	if ('instagram_via' in b) s.instagram_via = b.instagram_via === 'share' ? 'share' : 'meta';
	if (Array.isArray(b.default_platforms)) s.default_platforms = b.default_platforms.filter((p) => PLATFORMS[p]);
	if ('graph_version' in b && /^v\d+\.\d+$/.test(String(b.graph_version))) s.graph_version = b.graph_version;
	await env.SOCIAL.put('settings', JSON.stringify(s));
	return { ok: true, settings: publicSettings(s, env) };
}

/* ------------------------------------------------------------------ */
/* Media                                                              */
/* ------------------------------------------------------------------ */

async function uploadMedia(request, env, url) {
	const type = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
	if (!/^(image\/(jpeg|png|webp|gif)|video\/(mp4|quicktime))$/.test(type)) {
		throw fail('Use a JPEG, PNG or WebP photo, or an MP4 or MOV video.');
	}
	const len = parseInt(request.headers.get('Content-Length') || '0', 10);
	if (len > MAX_MEDIA) throw fail('That file is over 25 MB. Make it smaller and try again.');
	const buf = await request.arrayBuffer();
	if (buf.byteLength > MAX_MEDIA) throw fail('That file is over 25 MB. Make it smaller and try again.');
	if (!buf.byteLength) throw fail('The file was empty.');
	const name = cleanText(request.headers.get('X-Filename') || 'media', 120).replace(/[^\w.\- ]/g, '');
	const w = parseInt(request.headers.get('X-Width') || '0', 10) || 0;
	const h = parseInt(request.headers.get('X-Height') || '0', 10) || 0;
	const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'video/mp4': 'mp4', 'video/quicktime': 'mov' }[type];
	const key = randomId(12) + '.' + ext;
	await env.SOCIAL.put('media:' + key, buf, { metadata: { type, name, w, h, size: buf.byteLength } });
	return { key, type, name, w, h, url: url.origin + '/m/' + key };
}

async function serveMedia(request, env, key) {
	if (!/^[a-z0-9]+\.(jpg|png|webp|gif|mp4|mov)$/.test(key)) return text('Not found', 404);
	const { value, metadata } = await env.SOCIAL.getWithMetadata('media:' + key, 'arrayBuffer');
	if (!value) return text('Not found', 404);
	const type = (metadata && metadata.type) || 'application/octet-stream';
	const total = value.byteLength;
	const base = {
		'Content-Type': type,
		'Accept-Ranges': 'bytes',
		'Cache-Control': 'public, max-age=86400',
		'X-Robots-Tag': 'noindex',
	};
	const range = request.headers.get('Range');
	const m = range && range.match(/bytes=(\d*)-(\d*)/);
	if (m && (m[1] || m[2])) {
		let start = m[1] ? parseInt(m[1], 10) : total - parseInt(m[2], 10);
		let end = m[1] && m[2] ? parseInt(m[2], 10) : total - 1;
		start = Math.max(0, start);
		end = Math.min(end, total - 1);
		if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + total } });
		return new Response(request.method === 'HEAD' ? null : value.slice(start, end + 1), {
			status: 206,
			headers: Object.assign({}, base, { 'Content-Range': 'bytes ' + start + '-' + end + '/' + total, 'Content-Length': String(end - start + 1) }),
		});
	}
	return new Response(request.method === 'HEAD' ? null : value, { headers: Object.assign({}, base, { 'Content-Length': String(total) }) });
}

async function mediaInfo(env, key) {
	const { metadata } = await env.SOCIAL.getWithMetadata('media:' + key, 'stream');
	return metadata || null;
}

/* ------------------------------------------------------------------ */
/* Posts                                                              */
/* ------------------------------------------------------------------ */

async function getIndex(env) {
	return (await env.SOCIAL.get('index', 'json')) || [];
}

async function putIndexEntry(env, post) {
	const idx = (await getIndex(env)).filter((e) => e.id !== post.id);
	idx.unshift({ id: post.id, status: post.status, kind: post.kind, created: post.created, sent_at: post.sent_at || 0 });
	idx.sort((a, b) => (b.sent_at || b.created) - (a.sent_at || a.created));
	await env.SOCIAL.put('index', JSON.stringify(idx.slice(0, 500)));
}

async function getPost(env, id, must) {
	const p = await env.SOCIAL.get('post:' + id, 'json');
	if (!p && must) throw fail('That post was not found. It may have been deleted.', 404);
	return p;
}

async function state(env, who) {
	const s = await getSettings(env);
	const idx = await getIndex(env);
	const recent = idx.slice(0, 60);
	const posts = (await Promise.all(recent.map((e) => getPost(env, e.id, false)))).filter(Boolean);
	return { who: who.name, settings: publicSettings(s, env), platforms: PLATFORMS, posts };
}

async function savePost(env, id, b, who) {
	let post = id ? await getPost(env, id, true) : null;
	if (post && post.status !== 'draft') throw fail('That post was already approved, so it can no longer be edited.');
	const kind = b.kind === 'video' ? 'video' : 'photo';
	const platforms = (Array.isArray(b.platforms) ? b.platforms : []).filter((p) => PLATFORMS[p] && PLATFORMS[p][kind]);
	if (!platforms.length) throw fail('Tick at least one place to post.');
	const keys = (Array.isArray(b.media) ? b.media : []).map(String).filter((k) => /^[a-z0-9]+\.(jpg|png|webp|gif|mp4|mov)$/.test(k));
	if (!keys.length) throw fail(kind === 'video' ? 'Add a video.' : 'Add at least one photo.');
	if (kind === 'video' && keys.length > 1) throw fail('A video post takes one video.');
	if (kind === 'photo' && keys.length > 10) throw fail('Use up to 10 photos.');
	const media = [];
	for (const k of keys) {
		const info = await mediaInfo(env, k);
		if (!info) throw fail('A file is missing. Upload it again.');
		if (kind === 'photo' && !info.type.startsWith('image/')) throw fail('A photo post takes photos only.');
		if (kind === 'video' && !info.type.startsWith('video/')) throw fail('A video post takes a video file.');
		const igKey = Array.isArray(b.ig_media) ? b.ig_media[keys.indexOf(k)] : '';
		media.push({ key: k, type: info.type, w: info.w, h: info.h, ig_key: igKey && /^[a-z0-9]+\.jpg$/.test(igKey) ? igKey : '' });
	}
	const caption = cleanText(b.caption, 2200).trim();
	if (!caption) throw fail('Write the post text.');
	const title = cleanText(b.title, 100).trim();
	if (kind === 'video' && platforms.includes('youtube') && !title) throw fail('YouTube needs a title.');
	const now = Date.now();
	post = Object.assign(post || { id: randomId(8), created: now, author: who.name, results: {}, status: 'draft' }, {
		kind,
		platforms,
		media,
		caption,
		title,
		post_on: /^\d{4}-\d{2}-\d{2}$/.test(String(b.post_on || '')) ? String(b.post_on) : (post && post.post_on) || '',
		coach: b.coach !== undefined ? cleanCoach(b.coach) : post && post.coach ? Object.assign({}, post.coach, { edited: post.coach.edited || post.caption !== caption }) : null,
		updated: now,
	});
	await env.SOCIAL.put('post:' + post.id, JSON.stringify(post));
	await putIndexEntry(env, post);
	return post;
}

// Move one post to another day (or clear its date) without touching anything else.
// Works for any post that has not been fully posted yet, including approved ones waiting on phone steps.
async function setPostDate(env, id, value) {
	const post = await getPost(env, id, true);
	if (post.status === 'sent') throw fail('That post already went out, so its date can no longer be changed.');
	const d = String(value || '');
	if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) throw fail('Pick a date.');
	post.post_on = d;
	post.updated = Date.now();
	await env.SOCIAL.put('post:' + post.id, JSON.stringify(post));
	return post;
}

async function deletePost(env, id) {
	const post = await getPost(env, id, true);
	await env.SOCIAL.delete('post:' + id);
	const idx = (await getIndex(env)).filter((e) => e.id !== id);
	await env.SOCIAL.put('index', JSON.stringify(idx));
	// Facebook and Instagram keep their own copies, so the files can go.
	for (const m of post.media) {
		await env.SOCIAL.delete('media:' + m.key);
		if (m.ig_key) await env.SOCIAL.delete('media:' + m.ig_key);
	}
	return { ok: true };
}

function viaOf(s, p) {
	if (p === 'facebook') return s.facebook_via === 'share' ? 'phone' : 'meta';
	if (p === 'instagram') return s.instagram_via === 'share' ? 'phone' : 'meta';
	return 'phone';
}

function overallStatus(post) {
	const r = post.results || {};
	let todo = false;
	let failed = false;
	let processing = false;
	for (const p of post.platforms) {
		const x = r[p];
		if (!x) {
			todo = true;
			continue;
		}
		if (x.state === 'failed') failed = true;
		if (x.state === 'processing') processing = true;
		if (x.state === 'phone') todo = true;
	}
	if (failed) return 'failed';
	if (processing) return 'processing';
	if (todo) return 'todo';
	return 'sent';
}

async function approve(env, id, who, origin) {
	const post = await getPost(env, id, true);
	const s = await getSettings(env);
	post.results = post.results || {};
	const test = !!s.test_mode;
	for (const p of post.platforms) {
		const prev = post.results[p];
		if (prev && prev.state !== 'failed') continue; // Only retry what failed.
		const via = viaOf(s, p);
		if (via === 'phone') {
			post.results[p] = { state: 'phone', via, test };
			continue;
		}
		if (test) {
			post.results[p] = { state: 'test', via, test, message: testMessage(p, post, s) };
			continue;
		}
		try {
			post.results[p] = p === 'facebook' ? await sendFacebook(post, s, origin) : await sendInstagram(post, s, origin);
		} catch (err) {
			post.results[p] = { state: 'failed', via, message: err.message || String(err) };
		}
	}
	post.approved_by = who.name;
	post.sent_at = post.sent_at || Date.now();
	post.status = overallStatus(post);
	await env.SOCIAL.put('post:' + post.id, JSON.stringify(post));
	await putIndexEntry(env, post);
	return post;
}

function testMessage(p, post, s) {
	const what = post.kind === 'video' ? 'the video' : post.media.length > 1 ? post.media.length + ' photos' : 'the photo';
	if (p === 'facebook') return 'Test mode: would post ' + what + ' with the text to the Facebook Page' + (s.meta_page ? ' "' + s.meta_page + '"' : '') + '.';
	return 'Test mode: would post ' + what + ' with the text to Instagram' + (s.meta_ig_user ? ' @' + s.meta_ig_user : '') + (post.kind === 'video' ? ' as a Reel.' : '.');
}

async function phoneDone(env, id, platform, undo) {
	const post = await getPost(env, id, true);
	const r = post.results && post.results[platform];
	if (!r || (r.state !== 'phone' && r.state !== 'done')) throw fail('Nothing to mark for that platform.');
	r.state = undo ? 'phone' : 'done';
	r.done_at = undo ? 0 : Date.now();
	post.status = overallStatus(post);
	await env.SOCIAL.put('post:' + post.id, JSON.stringify(post));
	await putIndexEntry(env, post);
	return post;
}

/* ------------------------------------------------------------------ */
/* Meta Graph API                                                     */
/* ------------------------------------------------------------------ */

async function graph(s, method, path, params, token) {
	const u = new URL((globalThis.SP_GRAPH || GRAPH) + (s.graph_version || 'v24.0') + '/' + path);
	const body = new URLSearchParams();
	const all = Object.assign({}, params || {}, { access_token: token || s.meta_token });
	for (const [k, v] of Object.entries(all)) {
		if (v === undefined || v === null || v === '') continue;
		(method === 'GET' ? u.searchParams : body).append(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
	}
	const res = await fetch(u.toString(), method === 'GET' ? { method } : { method, body });
	let data = {};
	try {
		data = await res.json();
	} catch (e) {
		/* not JSON */
	}
	if (!res.ok || data.error) {
		const e = data.error || {};
		let msg = e.error_user_msg || e.message || 'Facebook answered with HTTP ' + res.status + '.';
		if (e.code === 190) msg = 'The Facebook connection has expired or was removed. Connect again under Settings. (' + msg + ')';
		if (e.code === 10 || e.code === 200) msg = 'Facebook refused permission: ' + msg + ' Check the permissions on the access token and connect again.';
		throw new Error(msg);
	}
	return data;
}

function mediaUrl(origin, m, forIg) {
	return origin + '/m/' + (forIg && m.ig_key ? m.ig_key : m.key);
}

async function sendFacebook(post, s, origin) {
	if (!s.meta_token || !s.meta_page_id) throw new Error('Facebook is not connected yet. Connect it under Settings.');
	const page = s.meta_page_id;
	if (post.kind === 'video') {
		const params = { file_url: mediaUrl(origin, post.media[0]), description: post.caption };
		if (post.title) params.title = post.title;
		const r = await graph(s, 'POST', page + '/videos', params);
		return { state: 'sent', via: 'meta', id: r.id, url: 'https://www.facebook.com/' + page + '/videos/' + r.id };
	}
	if (post.media.length === 1) {
		const r = await graph(s, 'POST', page + '/photos', { url: mediaUrl(origin, post.media[0]), message: post.caption });
		const pid = r.post_id || r.id;
		return { state: 'sent', via: 'meta', id: pid, url: 'https://www.facebook.com/' + pid };
	}
	const ids = [];
	for (const m of post.media) {
		const r = await graph(s, 'POST', page + '/photos', { url: mediaUrl(origin, m), published: 'false' });
		ids.push(r.id);
	}
	const params = { message: post.caption };
	ids.forEach((fid, i) => (params['attached_media[' + i + ']'] = JSON.stringify({ media_fbid: fid })));
	const r = await graph(s, 'POST', page + '/feed', params);
	return { state: 'sent', via: 'meta', id: r.id, url: 'https://www.facebook.com/' + r.id };
}

async function igWait(s, cid, tries) {
	for (let i = 0; i < tries; i++) {
		const st = await graph(s, 'GET', cid, { fields: 'status_code,status' });
		if (st.status_code === 'FINISHED') return 'ready';
		if (st.status_code === 'ERROR' || st.status_code === 'EXPIRED') {
			throw new Error('Instagram could not process this file (' + (st.status || st.status_code) + '). Photos should be JPEG between 4:5 and 1.91:1; videos MP4 (H.264), 3 to 90 seconds.');
		}
		await new Promise((r) => setTimeout(r, i < 3 ? 2000 : 3000));
	}
	return 'waiting';
}

async function igPublish(s, cid) {
	const pub = await graph(s, 'POST', s.meta_ig_id + '/media_publish', { creation_id: cid });
	let link = '';
	try {
		link = (await graph(s, 'GET', pub.id, { fields: 'permalink' })).permalink || '';
	} catch (e) {
		/* link is optional */
	}
	return { state: 'sent', via: 'meta', id: pub.id, url: link };
}

async function sendInstagram(post, s, origin) {
	if (!s.meta_token || !s.meta_ig_id) throw new Error('Instagram is not connected yet. Connect it under Settings (the Instagram account must be linked to the Facebook Page).');
	const ig = s.meta_ig_id;
	let cid;
	if (post.kind === 'video') {
		cid = (await graph(s, 'POST', ig + '/media', { media_type: 'REELS', video_url: mediaUrl(origin, post.media[0]), caption: post.caption, share_to_feed: 'true' })).id;
		const st = await igWait(s, cid, 12);
		if (st !== 'ready') {
			return { state: 'processing', via: 'meta', container: cid, message: 'Instagram is still processing the video. Open this post again in a few minutes to finish it.' };
		}
		return igPublish(s, cid);
	}
	if (post.media.length === 1) {
		cid = (await graph(s, 'POST', ig + '/media', { image_url: mediaUrl(origin, post.media[0], true), caption: post.caption })).id;
	} else {
		const children = [];
		for (const m of post.media) {
			children.push((await graph(s, 'POST', ig + '/media', { image_url: mediaUrl(origin, m, true), is_carousel_item: 'true' })).id);
		}
		cid = (await graph(s, 'POST', ig + '/media', { media_type: 'CAROUSEL', children: children.join(','), caption: post.caption })).id;
	}
	const st = await igWait(s, cid, 10);
	if (st !== 'ready') {
		return { state: 'processing', via: 'meta', container: cid, message: 'Instagram is still processing. Open this post again in a minute to finish it.' };
	}
	return igPublish(s, cid);
}

async function checkPending(env, id) {
	const post = await getPost(env, id, true);
	const s = await getSettings(env);
	const r = post.results && post.results.instagram;
	if (r && r.state === 'processing' && r.container) {
		try {
			const st = await igWait(s, r.container, 4);
			if (st === 'ready') post.results.instagram = await igPublish(s, r.container);
		} catch (err) {
			post.results.instagram = { state: 'failed', via: 'meta', message: err.message || String(err) };
		}
		post.status = overallStatus(post);
		await env.SOCIAL.put('post:' + post.id, JSON.stringify(post));
		await putIndexEntry(env, post);
	}
	return post;
}

async function metaConnect(env, b) {
	const s = await getSettings(env);
	let token = String(b.user_token || '').trim();
	if (!token) throw fail('Paste the access token from the Graph API Explorer.');
	const appId = String(b.app_id || env.META_APP_ID || '').trim();
	const secret = String(b.app_secret || env.META_APP_SECRET || '').trim();
	if (appId && secret) {
		// Swap the short token for a long one. A Page token made from a long-lived user token never expires.
		// The secret is used once and not kept.
		const ex = await graph(s, 'GET', 'oauth/access_token', { grant_type: 'fb_exchange_token', client_id: appId, client_secret: secret, fb_exchange_token: token }, token);
		token = ex.access_token;
	}
	const pages = await graph(s, 'GET', 'me/accounts', { fields: 'id,name,access_token,instagram_business_account{id,username}', limit: 100 }, token);
	const list = (pages.data || []).map((p) => ({
		id: String(p.id),
		name: p.name,
		token: p.access_token,
		ig_id: p.instagram_business_account ? String(p.instagram_business_account.id) : '',
		ig_user: p.instagram_business_account ? p.instagram_business_account.username || '' : '',
	}));
	if (!list.length) throw fail('No Facebook Pages came back. In the Graph API Explorer, pick your Page when Facebook asks which Pages to allow, then try again.');
	// Check how long each Page token lasts, and refuse one that expires soon, so posting doesn't break later.
	const debugAs = appId && secret ? appId + '|' + secret : token;
	for (const p of list) {
		let info = null;
		try {
			info = (await graph(s, 'GET', 'debug_token', { input_token: p.token }, debugAs)).data || null;
		} catch (e) {
			info = null;
		}
		p.expires = info ? Number(info.expires_at || 0) * 1000 : -1;
		p.data_expires = info ? Number(info.data_access_expires_at || 0) * 1000 : 0;
		if (p.expires > 0 && p.expires - Date.now() < 30 * 86400000) {
			throw fail(
				'Facebook gave a short-lived token (it would stop working ' +
					new Date(p.expires).toUTCString() +
					'). Open "App ID and App Secret" below, enter the App Secret from your Meta app (App settings, Basic), and connect again. The secret is used once and not saved.'
			);
		}
	}
	await env.SOCIAL.put('pending_pages', JSON.stringify(list), { expirationTtl: 900 });
	if (list.length === 1) return metaPick(env, { page_id: list[0].id });
	return { ok: true, choose: list.map((p) => ({ id: p.id, name: p.name, ig_user: p.ig_user })) };
}

async function metaPick(env, b) {
	const list = (await env.SOCIAL.get('pending_pages', 'json')) || [];
	const pick = list.find((p) => p.id === String(b.page_id || ''));
	if (!pick) throw fail('That choice expired. Paste the token and connect again.');
	const s = await getSettings(env);
	Object.assign(s, {
		meta_page_id: pick.id,
		meta_page: pick.name,
		meta_token: pick.token,
		meta_ig_id: pick.ig_id,
		meta_ig_user: pick.ig_user,
		meta_at: Date.now(),
		meta_expires: pick.expires === undefined ? -1 : pick.expires,
		meta_data_expires: pick.data_expires || 0,
	});
	await graph(s, 'GET', 'me', { fields: 'id' });
	await env.SOCIAL.put('settings', JSON.stringify(s));
	await env.SOCIAL.delete('pending_pages');
	return {
		ok: true,
		settings: publicSettings(s, env),
		warning: pick.ig_id ? '' : 'Facebook is connected, but no Instagram Business account is linked to this Page. Link it in the Page settings, then connect again.',
	};
}
