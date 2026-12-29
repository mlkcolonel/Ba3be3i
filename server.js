'use strict';
/* ============================================================
   hypno-backend — serveur de profil + journal de visites
   node >= 18 · aucune dépendance
   ============================================================ */
const http = require('node:http');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const DATA = path.join(ROOT, 'data');
const ENV_FILE = path.join(ROOT, '.env');
try {
  const envText = fs.readFileSync(ENV_FILE, 'utf8');
  envText.split(/\r?\n/).forEach(function (line) {
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (match && process.env[match[1]] === undefined) {
      let value = match[2].trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
      process.env[match[1]] = value;
    }
  });
} catch (e) {
  if (e.code !== 'ENOENT') console.error('[env]', e.message);
}
const ENV = process.env;

const CFG = {
  port: parseInt(ENV.PORT || '8080', 10),
  host: ENV.HOST || '0.0.0.0',
  trustProxy: ENV.TRUST_PROXY === '1',
  cookieSecure: ENV.COOKIE_SECURE === '1',
  sessionMinutes: parseInt(ENV.SESSION_MINUTES || '30', 10),
  retention: parseInt(ENV.RETENTION || '2000', 10),
  webhook: ENV.WEBHOOK_URL || '',
  blurIp: ENV.BLUR_IP === '1',
  collect: ENV.COLLECT !== '0',
  geo: ENV.GEO !== '0'
};

fs.mkdirSync(DATA, { recursive: true });

const F = {
  logs: path.join(DATA, 'logs.ndjson'),
  settings: path.join(DATA, 'settings.json'),
  auth: path.join(DATA, 'auth.json'),
  guest: path.join(DATA, 'guest.json')
};

let logs = [];
let guest = [];
let settings = { blurIp: CFG.blurIp, collect: CFG.collect, retention: CFG.retention, webhook: CFG.webhook, geo: CFG.geo };
let auth = null;

const sessions = new Map();
const buckets = new Map();
const locks = new Map();
const geoCache = new Map();
let ioQueue = Promise.resolve();

function enqueue(fn) { ioQueue = ioQueue.then(fn).catch(function (e) { console.error('[io]', e.message); }); return ioQueue; }
function loadJson(file, fallback) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; } }
function saveJson(file, value) { enqueue(function () { const tmp = file + '.tmp'; return fsp.writeFile(tmp, JSON.stringify(value, null, 2)).then(function () { return fsp.rename(tmp, file); }); }); }

/* ---------- init données ---------- */
(function boot() {
  settings = Object.assign(settings, loadJson(F.settings, {}));
  guest = loadJson(F.guest, []);
  try {
    const raw = fs.readFileSync(F.logs, 'utf8').split('\n').filter(Boolean);
    logs = raw.map(function (l) { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean);
    if (logs.length > settings.retention) logs = logs.slice(-settings.retention);
  } catch (e) { logs = []; }
})();

function hashPw(pw, salt) { return crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex'); }
function initAuth() {
  auth = loadJson(F.auth, null);
  if (auth) return;
  const pw = ENV.ADMIN_PASSWORD || crypto.randomBytes(12).toString('base64url');
  const salt = crypto.randomBytes(16).toString('hex');
  auth = { salt: salt, hash: hashPw(pw, salt), createdAt: Date.now() };
  saveJson(F.auth, auth);
  if (!ENV.ADMIN_PASSWORD) {
    console.log('\n  mot de passe admin généré : ' + pw + '\n  (définis ADMIN_PASSWORD pour le choisir)\n');
  }
}
initAuth();

/* ---------- utilitaires ---------- */
function json(res, code, obj, headers) {
  const body = JSON.stringify(obj);
  res.writeHead(code, Object.assign({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  }, headers || {}));
  res.end(body);
}
function secHeaders(res, nonce) {
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(), microphone=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  if (CFG.cookieSecure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
}
function clientIP(req) {
  let ip = '';
  if (CFG.trustProxy) {
    const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    ip = xff || (req.headers['x-real-ip'] || '');
  }
  if (!ip) ip = (req.socket && req.socket.remoteAddress) || '';
  return ip.replace(/^::ffff:/, '');
}
function maskIp(ip) {
  if (!ip) return '';
  if (ip.indexOf(':') > -1) return ip.replace(/:([0-9a-f]{0,4})[0-9a-f:]*$/i, ':$1:xxxx');
  return ip.replace(/\.\d+$/, '.xxx');
}
function hashIp(ip) { return crypto.createHash('sha256').update(ip + '|' + (auth && auth.salt || '')).digest('hex').slice(0, 16); }
function cookies(req) {
  const out = {};
  String(req.headers.cookie || '').split(';').forEach(function (p) {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}
function setCookie(res, name, value, maxAge) {
  const parts = [name + '=' + encodeURIComponent(value), 'Path=/', 'HttpOnly', 'SameSite=Strict', 'Max-Age=' + maxAge];
  if (CFG.cookieSecure) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}
function limit(key, max, windowMs) {
  const now = Date.now();
  let b = buckets.get(key);
  if (!b || b.reset < now) { b = { n: 0, reset: now + windowMs }; buckets.set(key, b); }
  b.n++;
  if (b.n > max) return Math.ceil((b.reset - now) / 1000);
  return 0;
}
function readBody(req, max) {
  return new Promise(function (resolve, reject) {
    let size = 0; const chunks = [];
    req.on('data', function (c) {
      size += c.length;
      if (size > max) { reject(new Error('payload')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', function () {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch (e) { reject(new Error('json')); }
    });
    req.on('error', reject);
  });
}
function sanitize(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
}
function bot(ua) { return /bot|crawl|spider|headless|slurp|curl|wget|python-requests|phantom|facebookexternalhit/i.test(ua); }
function parseUA(ua) {
  const b = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'autre';
  const os = /Windows NT/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'inconnu';
  return { b: b, os: os };
}

/* ---------- géo ---------- */
async function geo(ip) {
  if (!settings.geo || !ip) return null;
  if (/^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1|fc|fd)/.test(ip)) return null;
  const hit = geoCache.get(ip);
  if (hit && hit.exp > Date.now()) return hit.data;
  try {
    const r = await fetch('https://ipwho.is/' + encodeURIComponent(ip), { signal: AbortSignal.timeout(2500) });
    const j = await r.json();
    if (!j || j.success === false) return null;
    const d = {
      country: sanitize(j.country, 60), cc: sanitize(j.country_code, 2), region: sanitize(j.region, 60),
      city: sanitize(j.city, 60), lat: j.latitude, lon: j.longitude,
      isp: sanitize((j.connection && (j.connection.isp || j.connection.org)) || '', 80),
      asn: sanitize((j.connection && j.connection.asn) || '', 24),
      tz: sanitize((j.timezone && j.timezone.id) || '', 48)
    };
    geoCache.set(ip, { data: d, exp: Date.now() + 864e5 });
    return d;
  } catch (e) { return null; }
}

/* ---------- stockage logs ---------- */
function appendLog(rec) {
  logs.push(rec);
  enqueue(function () { return fsp.appendFile(F.logs, JSON.stringify(rec) + '\n'); });
  if (logs.length > settings.retention) {
    logs = logs.slice(-settings.retention);
    enqueue(function () {
      const body = logs.map(function (l) { return JSON.stringify(l); }).join('\n') + '\n';
      const tmp = F.logs + '.tmp';
      return fsp.writeFile(tmp, body).then(function () { return fsp.rename(tmp, F.logs); });
    });
  }
}
function webhook(rec) {
  if (!settings.webhook) return;
  const txt = '**HS · visite**\n`' + maskIp(rec.ip) + '` · ' + rec.city + ' / ' + rec.country + '\n' + rec.browser + ' · ' + rec.os + ' · ' + rec.device + ' · bot:' + (rec.bot ? 'oui' : 'non');
  fetch(settings.webhook, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content: txt.slice(0, 1900) })
  }).catch(function () {});
}

/* ---------- sessions ---------- */
function newSession(ip) {
  const token = crypto.randomBytes(32).toString('base64url');
  const csrf = crypto.randomBytes(24).toString('base64url');
  sessions.set(crypto.createHash('sha256').update(token).digest('hex'), { csrf: csrf, ip: ip, last: Date.now() });
  return { token: token, csrf: csrf };
}
function getSession(req) {
  const c = cookies(req);
  if (!c.hs_sid) return null;
  const key = crypto.createHash('sha256').update(c.hs_sid).digest('hex');
  const s = sessions.get(key);
  if (!s) return null;
  if (Date.now() - s.last > CFG.sessionMinutes * 60000) { sessions.delete(key); return null; }
  s.last = Date.now();
  return { key: key, csrf: s.csrf };
}
function requireAuth(req, res, mutating) {
  const s = getSession(req);
  if (!s) { json(res, 401, { error: 'non authentifié' }); return null; }
  if (mutating) {
    const t = String(req.headers['x-csrf-token'] || '');
    const a = Buffer.from(t), b = Buffer.from(s.csrf);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) { json(res, 403, { error: 'csrf' }); return null; }
  }
  return s;
}

/* ---------- routes ---------- */
async function handleApi(req, res, url) {
  const p = url.pathname;
  const ip = clientIP(req);

  if (p === '/api/visit' && req.method === 'POST') {
    const wait = limit('v:' + ip, 30, 60000);
    if (wait) return json(res, 429, { error: 'trop de requêtes', retry: wait });
    const body = await readBody(req, 8 * 1024);
    const ua = String(req.headers['user-agent'] || '');
    let vid = cookies(req).hs_vid;
    if (!vid) { vid = crypto.randomBytes(12).toString('base64url'); setCookie(res, 'hs_vid', vid, 31536000); }
    if (!settings.collect) return json(res, 200, { ok: true, collected: false });
    const pa = parseUA(ua);
    const g = await geo(ip);
    const rec = {
      id: crypto.randomBytes(8).toString('hex'),
      ts: Date.now(), sess: crypto.createHash('sha256').update(vid).digest('hex').slice(0, 12),
      ip: ip, ipHash: hashIp(ip),
      country: g ? g.country : '', cc: g ? g.cc : '', region: g ? g.region : '', city: g ? g.city : '',
      lat: g ? g.lat : null, lon: g ? g.lon : null, isp: g ? g.isp : '', asn: g ? g.asn : '',
      ua: ua.slice(0, 320), browser: pa.b, os: pa.os,
      device: sanitize(body.device, 12), vp: sanitize(body.vp, 16), scr: sanitize(body.scr, 16),
      dpr: Number(body.dpr) || 1, lang: sanitize(body.lang, 20), langs: sanitize(body.langs, 120),
      tz: sanitize(body.tz, 48), cores: Number(body.cores) || 0, mem: Number(body.mem) || 0,
      touch: Number(body.touch) || 0, gl: sanitize(body.gl, 90), fp: sanitize(body.fp, 24),
      ref: sanitize(req.headers.referer || body.ref || 'direct', 200),
      bot: bot(ua), webdriver: !!body.webdriver
    };
    appendLog(rec);
    webhook(rec);
    return json(res, 201, { ok: true });
  }

  if (p === '/api/session' && req.method === 'GET') {
    const s = getSession(req);
    return json(res, 200, {
      authed: !!s, csrf: s ? s.csrf : '',
      settings: { blurIp: settings.blurIp, collect: settings.collect, retention: settings.retention, webhook: settings.webhook, geo: settings.geo }
    });
  }

  if (p === '/api/login' && req.method === 'POST') {
    const wait = limit('l:' + ip, 8, 600000);
    if (wait) return json(res, 429, { error: 'trop d\'essais, réessaie dans ' + wait + ' s' });
    const l = locks.get(ip);
    if (l && l.until > Date.now()) return json(res, 429, { error: 'verrouillé ' + Math.ceil((l.until - Date.now()) / 1000) + ' s' });
    const body = await readBody(req, 1024);
    const pw = String(body.password || '');
    const calc = hashPw(pw, auth.salt);
    const ok = calc.length === auth.hash.length && crypto.timingSafeEqual(Buffer.from(calc), Buffer.from(auth.hash));
    if (!ok) {
      const cur = l && l.until > 0 ? l : { fails: 0, until: 0 };
      cur.fails++;
      if (cur.fails >= 10) { cur.until = Date.now() + 15 * 60000; cur.fails = 0; }
      locks.set(ip, cur);
      return json(res, 401, { error: 'mot de passe incorrect' });
    }
    locks.delete(ip);
    const s = newSession(ip);
    setCookie(res, 'hs_sid', s.token, CFG.sessionMinutes * 60);
    return json(res, 200, { ok: true, csrf: s.csrf });
  }

  if (p === '/api/logout' && req.method === 'POST') {
    const c = cookies(req);
    if (c.hs_sid) sessions.delete(crypto.createHash('sha256').update(c.hs_sid).digest('hex'));
    setCookie(res, 'hs_sid', '', 0);
    return json(res, 200, { ok: true });
  }

  if (p === '/api/logs' && req.method === 'GET') {
    if (!requireAuth(req, res, false)) return;
    const q = String(url.searchParams.get('q') || '').toLowerCase().slice(0, 80);
    const limitN = Math.min(parseInt(url.searchParams.get('limit') || '50', 10) || 50, 200);
    const offset = Math.max(parseInt(url.searchParams.get('offset') || '0', 10) || 0, 0);
    let list = logs.slice().reverse();
    if (q) list = list.filter(function (l) {
      return [l.ip, l.city, l.country, l.browser, l.os, l.device, l.isp, l.fp, l.ref].join(' ').toLowerCase().indexOf(q) > -1;
    });
    const page = list.slice(offset, offset + limitN).map(function (l) {
      const o = Object.assign({}, l);
      if (settings.blurIp) o.ip = maskIp(o.ip);
      return o;
    });
    return json(res, 200, { total: list.length, offset: offset, items: page });
  }

  if (p === '/api/stats' && req.method === 'GET') {
    if (!requireAuth(req, res, false)) return;
    const day = 864e5, now = Date.now();
    const days = [];
    for (let i = 6; i >= 0; i--) {
      const from = now - i * day;
      days.push({ n: logs.filter(function (l) { return l.ts >= from - day && l.ts <= from; }).length });
    }
    const count = function (key) {
      const m = new Map();
      logs.forEach(function (l) { const v = l[key] || '?'; m.set(v, (m.get(v) || 0) + 1); });
      return Array.from(m.entries()).sort(function (a, b) { return b[1] - a[1]; }).slice(0, 5).map(function (e) { return { k: e[0], n: e[1] }; });
    };
    return json(res, 200, {
      total: logs.length,
      uniques: new Set(logs.map(function (l) { return l.ipHash; })).size,
      sessions: new Set(logs.map(function (l) { return l.sess; })).size,
      bots: logs.filter(function (l) { return l.bot; }).length,
      days: days,
      countries: count('country'),
      browsers: count('browser')
    });
  }

  if (p === '/api/logs/export' && req.method === 'GET') {
    if (!requireAuth(req, res, false)) return;
    const format = url.searchParams.get('format') === 'csv' ? 'csv' : 'json';
    if (format === 'json') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Disposition': 'attachment; filename="hs-logs.json"', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify(logs, null, 2));
    }
    const head = ['ts', 'ip', 'country', 'city', 'region', 'isp', 'asn', 'browser', 'os', 'device', 'vp', 'scr', 'lang', 'tz', 'fp', 'ref', 'bot', 'sess'];
    const rows = logs.map(function (l) {
      return head.map(function (k) { return '"' + String(l[k] == null ? '' : l[k]).replace(/"/g, '""') + '"'; }).join(';');
    });
    res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="hs-logs.csv"', 'Cache-Control': 'no-store' });
    return res.end(head.join(';') + '\n' + rows.join('\n'));
  }

  if (p === '/api/logs' && req.method === 'DELETE') {
    if (!requireAuth(req, res, true)) return;
    logs = [];
    enqueue(function () { return fsp.writeFile(F.logs, ''); });
    return json(res, 200, { ok: true });
  }

  if (p === '/api/settings' && req.method === 'PUT') {
    if (!requireAuth(req, res, true)) return;
    const b = await readBody(req, 2048);
    if (typeof b.blurIp === 'boolean') settings.blurIp = b.blurIp;
    if (typeof b.collect === 'boolean') settings.collect = b.collect;
    if (typeof b.geo === 'boolean') settings.geo = b.geo;
    if (b.retention) settings.retention = Math.min(Math.max(parseInt(b.retention, 10) || 2000, 50), 20000);
    if (typeof b.webhook === 'string') {
      const w = b.webhook.trim();
      if (w && !/^https:\/\/discord(app)?\.com\/api\/webhooks\//.test(w)) return json(res, 400, { error: 'webhook invalide' });
      settings.webhook = w;
    }
    saveJson(F.settings, settings);
    return json(res, 200, { ok: true, settings: settings });
  }

  if (p === '/api/password' && req.method === 'POST') {
    if (!requireAuth(req, res, true)) return;
    const b = await readBody(req, 1024);
    const cur = String(b.current || ''), next = String(b.next || '');
    const calc = hashPw(cur, auth.salt);
    if (calc !== auth.hash) return json(res, 401, { error: 'mot de passe actuel incorrect' });
    if (next.length < 12) return json(res, 400, { error: '12 caractères minimum' });
    const salt = crypto.randomBytes(16).toString('hex');
    auth = { salt: salt, hash: hashPw(next, salt), createdAt: Date.now() };
    saveJson(F.auth, auth);
    sessions.clear();
    return json(res, 200, { ok: true });
  }

  if (p === '/api/guest' && req.method === 'GET') return json(res, 200, { items: guest.slice(0, 40) });

  if (p === '/api/guest' && req.method === 'POST') {
    const wait = limit('g:' + ip, 5, 300000);
    if (wait) return json(res, 429, { error: 'patient ' + wait + ' s' });
    const b = await readBody(req, 1024);
    const n = sanitize(b.name, 24), m = sanitize(b.msg, 180);
    if (!n || !m) return json(res, 400, { error: 'pseudo et message requis' });
    guest.unshift({ n: n, m: m, t: Date.now() });
    guest = guest.slice(0, 100);
    saveJson(F.guest, guest);
    return json(res, 201, { ok: true });
  }

  return json(res, 404, { error: 'route inconnue' });
}

/* ---------- statique ---------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json; charset=utf-8', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };

async function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.join(PUBLIC, path.normalize(rel).replace(/^(\.\.[\/\\])+/, ''));
  if (!file.startsWith(PUBLIC)) return json(res, 403, { error: 'forbidden' });
  try {
    const stat = await fsp.stat(file);
    if (stat.isDirectory()) throw new Error('dir');
    const ext = path.extname(file).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': stat.size,
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=86400'
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<h1>404</h1><p>page introuvable — <a href="/">retour</a></p>');
  }
}

/* ---------- serveur ---------- */
const server = http.createServer(async function (req, res) {
  secHeaders(res);
  const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
  try {
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'méthode' });
    return await serveStatic(req, res, url);
  } catch (e) {
    const code = e.message === 'payload' ? 413 : e.message === 'json' ? 400 : 500;
    if (!res.headersSent) json(res, code, { error: e.message === 'payload' ? 'payload trop gros' : e.message === 'json' ? 'json invalide' : 'erreur serveur' });
    else res.end();
    if (code === 500) console.error('[500]', e);
  }
});

setInterval(function () {
  const now = Date.now();
  sessions.forEach(function (s, k) { if (now - s.last > CFG.sessionMinutes * 60000) sessions.delete(k); });
  buckets.forEach(function (b, k) { if (b.reset < now) buckets.delete(k); });
  locks.forEach(function (l, k) { if (l.until && l.until < now) locks.delete(k); });
  geoCache.forEach(function (g, k) { if (g.exp < now) geoCache.delete(k); });
}, 60000).unref();

server.listen(CFG.port, CFG.host, function () {
  console.log('hypno-backend sur http://' + CFG.host + ':' + CFG.port);
  console.log('proxy de confiance : ' + CFG.trustProxy + ' · cookie secure : ' + CFG.cookieSecure);
});
