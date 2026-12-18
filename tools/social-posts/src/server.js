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

const APP_HTML = __APP_HTML__;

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
