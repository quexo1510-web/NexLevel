'use strict';
/**
 * NexLevel server — zero dependencies (Node.js >= 18).
 * Accounts, friends, direct messages, group/lobby/game chats (live via Server-Sent Events),
 * shared public profiles, clans, leaderboard, media uploads and Discord identity linking.
 * Data is stored as JSON in DATA_DIR (put DATA_DIR on a persistent disk when you deploy).
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');

const ROOT = __dirname;
// ---------- .env (tiny loader, no dotenv needed) ----------
try {
  const envFile = path.join(ROOT, '.env');
  if (fs.existsSync(envFile)) {
    for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/i);
      if (!m || line.trim().startsWith('#')) continue;
      let v = m[2];
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      if (process.env[m[1]] === undefined) process.env[m[1]] = v;
    }
  }
} catch (e) { console.warn('.env konnte nicht gelesen werden:', e.message); }

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
const MEDIA_DIR = path.join(DATA_DIR, 'media');
const TRUST_PROXY = /^(1|true|yes)$/i.test(process.env.TRUST_PROXY || '');
const CLIENT_ID = process.env.DISCORD_CLIENT_ID || '';
const CLIENT_SECRET = process.env.DISCORD_CLIENT_SECRET || '';
const OWNER_DISCORD_ID = String(process.env.OWNER_DISCORD_ID || '').trim();
// Supports multiple Discord owners. Keep OWNER_DISCORD_ID for backwards compatibility.
// The legacy ID is retained so an existing owner does not lose access during migration.
const OWNER_DISCORD_IDS = new Set([
  ...String(process.env.OWNER_DISCORD_IDS || '').split(/[\s,;]+/),
  OWNER_DISCORD_ID,
  // The two authorized NexLevel owners. Keep these server-side; never trust client profile flags.
  '1578836974255603873',
  '1060918980614815836'
].map(id => String(id || '').trim()).filter(id => /^\d{17,20}$/.test(id)));
const PUBLIC_URL = String(process.env.PUBLIC_URL || '').replace(/\/+$/, '');
const REDIRECT_URI = process.env.DISCORD_REDIRECT_URI || `${PUBLIC_URL || 'http://localhost:' + PORT}/api/discord/oauth/callback`;
const discordConfigured = () => Boolean(CLIENT_ID && CLIENT_SECRET && !/PASTE_YOUR/.test(CLIENT_ID + CLIENT_SECRET));

fs.mkdirSync(MEDIA_DIR, { recursive: true });

// ---------- secret ----------
let SECRET = process.env.SESSION_SECRET;
if (!SECRET || /REPLACE_WITH|local-development/.test(SECRET) || SECRET.length < 16) {
  const f = path.join(DATA_DIR, 'secret.key');
  try { SECRET = fs.readFileSync(f, 'utf8').trim(); } catch { SECRET = ''; }
  if (!SECRET) { SECRET = crypto.randomBytes(48).toString('hex'); fs.writeFileSync(f, SECRET, { mode: 0o600 }); }
}

// ---------- tiny JSON database ----------
const DB_FILE = path.join(DATA_DIR, 'db.json');
function emptyDb() {
  return { users: {}, friendships: {}, requests: {}, dms: {}, reads: {}, rooms: { lobby: [] }, groups: {}, clans: {}, shares: {}, metrics: {}, v: 1 };
}
let db = emptyDb();
try {
  if (fs.existsSync(DB_FILE)) db = Object.assign(emptyDb(), JSON.parse(fs.readFileSync(DB_FILE, 'utf8')));
} catch (e) {
  console.error('db.json defekt – Backup wird angelegt:', e.message);
  try { fs.copyFileSync(DB_FILE, DB_FILE + '.broken-' + Date.now()); } catch {}
}
let saveTimer = null;
function saveDb(sync = false) {
  const write = () => {
    saveTimer = null;
    const tmp = DB_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db));
    fs.renameSync(tmp, DB_FILE);
  };
  if (sync) { if (saveTimer) clearTimeout(saveTimer); try { write(); } catch (e) { console.error(e); } return; }
  if (!saveTimer) saveTimer = setTimeout(() => { try { write(); } catch (e) { console.error('Speichern fehlgeschlagen', e); } }, 400);
}
['SIGINT', 'SIGTERM'].forEach(sig => process.on(sig, () => { saveDb(true); process.exit(0); }));

// seed default community groups (real, empty groups — no fake member counts)
const SEED_GROUPS = [
  ['allgames', 'All Games', 'Gemischte Games', 'Treffpunkt für alle Gaming-Fans.'],
  ['gta-vi', 'GTA VI Crew', 'Grand Theft Auto VI', 'Tipps, Crews und Gerüchte rund um GTA VI.'],
  ['arc-raiders', 'ARC Raiders Squad', 'ARC Raiders', 'Teams für Raids finden.'],
  ['fortnite', 'Fortnite Squad', 'Fortnite', 'Finde Teammates und spiele zusammen.'],
  ['minecraft', 'Minecraft World', 'Minecraft', 'Bauen, erkunden, zusammen spielen.'],
  ['valorant', 'Valorant Tactics', 'Valorant', 'Taktiken, Teamplay und Casual-Matches.']
];
for (const [id, name, game, desc] of SEED_GROUPS) {
  if (!db.groups[id]) db.groups[id] = { id, name, game, desc, owner: 'system', members: [], created: 1, system: true };
}

// ---------- helpers ----------
const now = () => Date.now();
const rid = (n = 8) => crypto.randomBytes(n).toString('hex');
const pairKey = (a, b) => (a < b ? a + '|' + b : b + '|' + a);
const b64u = buf => Buffer.from(buf).toString('base64url');
function cleanText(s, max) {
  return String(s ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
}
function safeEq(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function hashPassword(pw, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex') };
}
function checkPassword(pw, rec) {
  if (!rec) return false;
  return safeEq(crypto.scryptSync(pw, rec.salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex'), rec.hash);
}
function sign(v) { return crypto.createHmac('sha256', SECRET).update(v).digest('base64url'); }
function parseCookies(req) {
  const out = {};
  String(req.headers.cookie || '').split(';').forEach(p => { const i = p.indexOf('='); if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); });
  return out;
}
function isHttps(req) { return Boolean(req.socket.encrypted) || (TRUST_PROXY && String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https'); }
function setCookie(res, req, name, value, maxAgeSec) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSec}`];
  if (isHttps(req) || /^(1|true)$/i.test(process.env.COOKIE_SECURE || '')) parts.push('Secure');
  const prev = res.getHeader('Set-Cookie');
  const list = prev ? (Array.isArray(prev) ? prev : [prev]) : [];
  list.push(parts.join('; '));
  res.setHeader('Set-Cookie', list);
}
function clientIp(req) {
  if (TRUST_PROXY) { const x = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim(); if (x) return x; }
  return req.socket.remoteAddress || 'unknown';
}
const buckets = new Map();
function rateLimit(key, max, windowMs) {
  const t = now();
  let b = buckets.get(key);
  if (!b || b.reset < t) { b = { n: 0, reset: t + windowMs }; buckets.set(key, b); }
  b.n++;
  return b.n <= max;
}
setInterval(() => { const t = now(); for (const [k, b] of buckets) if (b.reset < t) buckets.delete(k); }, 60000).unref();

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const bad = (m, s = 400) => { throw new HttpError(s, m); };

function json(res, status, data, extraHeaders) {
  const body = Buffer.from(JSON.stringify(data));
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': body.length, ...(extraHeaders || {}) });
  res.end(body);
}
function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > limit) { reject(new HttpError(413, 'Daten zu groß.')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new HttpError(400, 'Ungültiges JSON.')); }
    });
    req.on('error', reject);
  });
}

// ---------- sessions ----------
function createSession(res, req, userId) {
  const exp = now() + 365 * 24 * 3600 * 1000;
  const body = `${userId}.${exp}`;
  setCookie(res, req, 'nl_sid', `${body}.${sign(body)}`, 365 * 24 * 3600);
}
function currentUser(req) {
  const raw = parseCookies(req).nl_sid;
  if (!raw) return null;
  const i = raw.lastIndexOf('.');
  if (i < 0) return null;
  const body = raw.slice(0, i);
  if (!safeEq(raw.slice(i + 1), sign(body))) return null;
  const [uid, exp] = body.split('.');
  if (Number(exp) < now()) return null;
  return db.users[uid] || null;
}
function viewerToken(req, res, user) {
  if (user) return 'u:' + user.id;
  let v = parseCookies(req).nl_vid;
  if (!v || !/^[a-f0-9]{16,32}$/.test(v)) { v = rid(12); setCookie(res, req, 'nl_vid', v, 365 * 24 * 3600); }
  return 'v:' + v;
}

// ---------- users / presentation ----------
const online = new Map(); // userId -> Set(res)
const isOnline = id => (online.get(id)?.size || 0) > 0;
function safeAvatar(u) {
  const a = u?.profile?.avatar;
  if (typeof a !== 'string') return '';
  if (/^\/media\/[a-f0-9]{16,64}\.(png|jpg|webp|gif)$/.test(a)) return a;
  if (/^https:\/\/(cdn\.discordapp\.com|media\.discordapp\.net)\//.test(a)) return a;
  return '';
}
function pubUser(u) {
  return { id: u.id, username: u.username, displayName: cleanText(u.profile?.displayName || '', 24), avatar: safeAvatar(u), avatarShape: u.profile?.avatarShape || 'squircle', online: isOnline(u.id), lastSeen: u.lastSeen || 0 };
}
function isOwnerUser(u) { return Boolean(u?.discord?.id && OWNER_DISCORD_IDS.has(String(u.discord.id).trim())); }
function selfPayload(u) {
  const profile = { ...(u.profile || {}) };
  return { user: { id: u.id, username: u.username, email: u.email, created: u.created }, profile, isOwner: isOwnerUser(u), discord: u.discord || null };
}
const RESERVED = ['admin', 'administrator', 'owner', 'nexlevel', 'support', 'system', 'moderator', 'mod', 'staff', 'root', 'null', 'undefined'];
function validUsername(name) {
  const n = String(name || '').trim();
  if (!/^[A-Za-z0-9_]{1,16}$/.test(n)) return 'Benutzername: 1–16 Zeichen (a–z, 0–9, _).';
  if (RESERVED.includes(n.toLowerCase())) return 'Dieser Benutzername ist reserviert.';
  return '';
}
const findByUsername = name => Object.values(db.users).find(u => u.usernameLower === String(name).toLowerCase());
const findByEmail = email => Object.values(db.users).find(u => u.emailLower === String(email).toLowerCase());

// ---------- realtime ----------
function emit(userId, event, data) {
  const set = online.get(userId);
  if (!set) return;
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of set) { try { res.write(payload); } catch {} }
}
const friendIds = uid => Object.keys(db.friendships).filter(k => k.split('|').includes(uid)).map(k => k.split('|').find(x => x !== uid));
function broadcastPresence(uid, on) {
  friendIds(uid).forEach(fid => emit(fid, 'presence', { userId: uid, online: on, lastSeen: now() }));
}

// ---------- chat helpers ----------
function msgView(m) {
  const u = db.users[m.userId || m.from];
  return { id: m.id, userId: m.userId || m.from, name: u ? u.username : 'gelöscht', avatar: u ? safeAvatar(u) : '', text: m.text, at: m.at };
}
function roomAccess(user, room) {
  if (room === 'lobby') return true;
  if (/^game:[a-z0-9-]{1,40}$/.test(room)) return true;
  const m = room.match(/^group:([a-z0-9-]{1,40})$/);
  if (m) { const g = db.groups[m[1]]; return Boolean(g && g.members.includes(user.id)); }
  return false;
}
function roomRecipients(room) {
  const m = room.match(/^group:(.+)$/);
  if (m) return db.groups[m[1]]?.members || [];
  return [...online.keys()];
}

// ---------- media ----------
const MIME_EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
function sniffImage(buf) {
  if (buf.length > 8 && buf[0] === 0x89 && buf.toString('ascii', 1, 4) === 'PNG') return 'png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8) return 'jpg';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (buf.length > 6 && /^GIF8[79]a/.test(buf.toString('ascii', 0, 6))) return 'gif';
  return '';
}
function storeDataUrl(dataUrl) {
  const m = String(dataUrl || '').match(/^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/);
  if (!m) bad('Nur PNG, JPG, WEBP oder GIF erlaubt.');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 4 * 1024 * 1024) bad('Bild ist größer als 4 MB.', 413);
  const ext = sniffImage(buf);
  if (!ext) bad('Bilddatei ist ungültig.');
  const name = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 32) + '.' + ext;
  const file = path.join(MEDIA_DIR, name);
  if (!fs.existsSync(file)) fs.writeFileSync(file, buf);
  return '/media/' + name;
}

// ---------- profile sanitising ----------
const STRIP_PROFILE = ['password', 'email', 'isOwner', 'discordOwnerVerified', 'passwordHash'];
function sanitizeProfile(p, user) {
  const out = JSON.parse(JSON.stringify(p && typeof p === 'object' ? p : {}));
  STRIP_PROFILE.forEach(k => delete out[k]);
  out.id = user.id; out.username = user.username;
  const owner = isOwnerUser(user);
  out.isOwner = owner;
  if (!owner) {
    if (out.role === 'owner') out.role = '';
    if (Array.isArray(out.badges)) out.badges = out.badges.filter(b => b !== 'owner');
    out.ownerFrame = ''; out.ownedOwnerFrames = [];
  }
  for (const k of ['avatar', 'banner']) {
    const v = out[k];
    if (typeof v !== 'string' || !v) { out[k] = ''; continue; }
    if (v.startsWith('data:')) { out[k] = ''; continue; } // must be uploaded through /api/media first
    if (!/^\/media\/[a-f0-9]{16,64}\.(png|jpg|webp|gif)$/.test(v) && !/^https:\/\//.test(v)) out[k] = '';
  }
  return out;
}

// ---------- API ----------
const routes = [];
const route = (method, pattern, handler, opts = {}) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:([a-z]+)/g, '(?<$1>[^/]+)') + '$'), handler, opts });

function requireUser(ctx) { if (!ctx.user) bad('Bitte anmelden.', 401); return ctx.user; }
function relationOf(me, other) {
  if (friendIds(me.id).includes(other.id)) return 'friend';
  const reqs = Object.values(db.requests);
  if (reqs.some(r => r.from === me.id && r.to === other.id)) return 'outgoing';
  if (reqs.some(r => r.from === other.id && r.to === me.id)) return 'incoming';
  return 'none';
}
function socialState(me) {
  const friends = friendIds(me.id).map(id => db.users[id]).filter(Boolean).map(u => ({ ...pubUser(u), unread: unreadCount(me.id, u.id) }));
  const reqs = Object.values(db.requests);
  const incoming = reqs.filter(r => r.to === me.id && db.users[r.from]).map(r => ({ id: r.id, created: r.created, user: pubUser(db.users[r.from]) }));
  const outgoing = reqs.filter(r => r.from === me.id && db.users[r.to]).map(r => ({ id: r.id, created: r.created, user: pubUser(db.users[r.to]) }));
  return { friends, incoming, outgoing };
}
function unreadCount(meId, otherId) {
  const list = db.dms[pairKey(meId, otherId)] || [];
  const readAt = db.reads[meId + '>' + otherId] || 0;
  return list.filter(m => m.from === otherId && m.at > readAt).length;
}
function pushSocial(uid) { emit(uid, 'social', {}); }

// auth
route('POST', '/api/auth/register', async ctx => {
  if (!rateLimit('reg:' + ctx.ip, 8, 3600 * 1000)) bad('Zu viele Registrierungen. Bitte später erneut versuchen.', 429);
  const b = ctx.body;
  const username = String(b.username || '').trim(), email = String(b.email || '').trim().toLowerCase(), password = String(b.password || '');
  const e = validUsername(username);
  if (e) bad(e);
  if (!/^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(email) || email.length > 254) bad('Bitte eine gültige E-Mail eingeben.');
  if (password.length < 8 || password.length > 200) bad('Passwort muss mindestens 8 Zeichen haben.');
  if (findByUsername(username)) bad('Dieser Benutzername ist bereits vergeben.', 409);
  if (findByEmail(email)) bad('Für diese E-Mail existiert bereits ein Konto.', 409);
  const id = rid(6);
  db.users[id] = { id, username, usernameLower: username.toLowerCase(), email, emailLower: email, pass: hashPassword(password), created: now(), lastSeen: now(), profile: {}, profileUpdated: 0, discord: null };
  saveDb();
  createSession(ctx.res, ctx.req, id);
  return selfPayload(db.users[id]);
});
route('POST', '/api/auth/login', async ctx => {
  if (!rateLimit('login:' + ctx.ip, 15, 10 * 60 * 1000)) bad('Zu viele Anmeldeversuche. Bitte in ein paar Minuten erneut versuchen.', 429);
  const ident = String(ctx.body.email || ctx.body.identifier || '').trim();
  const u = ident.includes('@') ? findByEmail(ident) : findByUsername(ident);
  // always run scrypt to keep timing similar
  const ok = checkPassword(String(ctx.body.password || ''), u?.pass || { salt: 'x'.repeat(32), hash: '0'.repeat(128) });
  if (!u || !ok) bad('E-Mail oder Passwort ist falsch.', 401);
  u.lastSeen = now(); saveDb();
  createSession(ctx.res, ctx.req, u.id);
  return selfPayload(u);
});
route('POST', '/api/auth/logout', async ctx => { setCookie(ctx.res, ctx.req, 'nl_sid', '', 0); return { ok: true }; });
route('GET', '/api/auth/me', async ctx => (ctx.user ? selfPayload(ctx.user) : { user: null }));
route('DELETE', '/api/me', async ctx => {
  const u = requireUser(ctx);
  if (!checkPassword(String(ctx.body.password || ''), u.pass)) bad('Passwort ist falsch.', 403);
  const id = u.id;
  friendIds(id).forEach(f => { delete db.friendships[pairKey(id, f)]; pushSocial(f); });
  Object.keys(db.requests).forEach(k => { const r = db.requests[k]; if (r.from === id || r.to === id) delete db.requests[k]; });
  Object.keys(db.dms).forEach(k => { if (k.split('|').includes(id)) delete db.dms[k]; });
  Object.keys(db.reads).forEach(k => { if (k.startsWith(id + '>') || k.endsWith('>' + id)) delete db.reads[k]; });
  Object.keys(db.rooms).forEach(r => { db.rooms[r] = db.rooms[r].filter(m => m.userId !== id); });
  Object.values(db.groups).forEach(g => { g.members = g.members.filter(m => m !== id); });
  Object.keys(db.groups).forEach(k => { const g = db.groups[k]; if (g.owner === id) { if (g.members.length) g.owner = g.members[0]; else delete db.groups[k]; } });
  Object.values(db.clans).forEach(c => { c.members = c.members.filter(m => m !== id); });
  Object.keys(db.clans).forEach(k => { const c = db.clans[k]; if (!c.members.length) delete db.clans[k]; else if (c.owner === id) c.owner = c.members[0]; });
  delete db.shares[id]; delete db.metrics[id]; delete db.users[id];
  saveDb();
  setCookie(ctx.res, ctx.req, 'nl_sid', '', 0);
  return { ok: true };
});

route('POST', '/api/me/password', async ctx => {
  const u = requireUser(ctx);
  if (!rateLimit('pw:' + u.id, 8, 3600 * 1000)) bad('Zu viele Versuche.', 429);
  if (!checkPassword(String(ctx.body.oldPassword || ''), u.pass)) bad('Aktuelles Passwort ist falsch.', 403);
  const np = String(ctx.body.newPassword || '');
  if (np.length < 8 || np.length > 200) bad('Neues Passwort muss mindestens 8 Zeichen haben.');
  u.pass = hashPassword(np); saveDb();
  return { ok: true };
});

// profile + media
route('PUT', '/api/me/profile', async ctx => {
  const u = requireUser(ctx);
  const p = sanitizeProfile(ctx.body.profile, u);
  const size = JSON.stringify(p).length;
  if (size > 600 * 1024) bad('Profil ist zu groß.', 413);
  u.profile = p; u.profileUpdated = now(); saveDb();
  return { ok: true, profile: p };
}, { limit: 700 * 1024 });
route('POST', '/api/media', async ctx => {
  const u = requireUser(ctx);
  if (!rateLimit('media:' + u.id, 30, 3600 * 1000)) bad('Zu viele Uploads. Bitte später erneut versuchen.', 429);
  return { url: storeDataUrl(ctx.body.dataUrl) };
}, { limit: 6 * 1024 * 1024 });

// users + friends
route('GET', '/api/users/search', async ctx => {
  const me = requireUser(ctx);
  const q = cleanText(ctx.query.get('q') || '', 20).toLowerCase();
  let list = Object.values(db.users).filter(u => u.id !== me.id);
  if (q) list = list.filter(u => u.usernameLower.includes(q) || (u.profile?.displayName || '').toLowerCase().includes(q));
  list.sort((a, b) => (isOnline(b.id) - isOnline(a.id)) || (b.lastSeen - a.lastSeen));
  return { users: list.slice(0, 20).map(u => ({ ...pubUser(u), relation: relationOf(me, u) })) };
});
route('GET', '/api/social', async ctx => socialState(requireUser(ctx)));
route('POST', '/api/friends/request', async ctx => {
  const me = requireUser(ctx);
  if (!rateLimit('freq:' + me.id, 30, 3600 * 1000)) bad('Zu viele Anfragen.', 429);
  const other = db.users[String(ctx.body.userId || '')];
  if (!other || other.id === me.id) bad('Spieler nicht gefunden.', 404);
  const rel = relationOf(me, other);
  if (rel === 'friend') bad('Ihr seid bereits befreundet.', 409);
  if (rel === 'outgoing') bad('Anfrage wurde bereits gesendet.', 409);
  if (rel === 'incoming') {
    const r = Object.values(db.requests).find(x => x.from === other.id && x.to === me.id);
    delete db.requests[r.id]; db.friendships[pairKey(me.id, other.id)] = now(); saveDb();
    pushSocial(me.id); emit(other.id, 'friend', { kind: 'accepted', user: pubUser(me) }); pushSocial(other.id);
    return { relation: 'friend' };
  }
  const id = rid(6);
  db.requests[id] = { id, from: me.id, to: other.id, created: now() }; saveDb();
  emit(other.id, 'friend', { kind: 'request', user: pubUser(me), requestId: id }); pushSocial(other.id); pushSocial(me.id);
  return { relation: 'outgoing', requestId: id };
});
route('POST', '/api/friends/respond', async ctx => {
  const me = requireUser(ctx);
  const r = db.requests[String(ctx.body.requestId || '')];
  if (!r || r.to !== me.id) bad('Anfrage nicht gefunden.', 404);
  delete db.requests[r.id];
  if (ctx.body.accept) { db.friendships[pairKey(r.from, r.to)] = now(); emit(r.from, 'friend', { kind: 'accepted', user: pubUser(me) }); }
  saveDb(); pushSocial(r.from); pushSocial(me.id);
  return { ok: true };
});
route('POST', '/api/friends/cancel', async ctx => {
  const me = requireUser(ctx);
  const r = db.requests[String(ctx.body.requestId || '')];
  if (!r || r.from !== me.id) bad('Anfrage nicht gefunden.', 404);
  delete db.requests[r.id]; saveDb(); pushSocial(r.to); pushSocial(me.id);
  return { ok: true };
});
route('POST', '/api/friends/remove', async ctx => {
  const me = requireUser(ctx);
  const other = String(ctx.body.userId || '');
  if (!db.friendships[pairKey(me.id, other)]) bad('Kein Freund.', 404);
  delete db.friendships[pairKey(me.id, other)]; saveDb();
  pushSocial(other); pushSocial(me.id);
  return { ok: true };
});

// direct messages
function requireFriend(me, otherId) {
  const other = db.users[otherId];
  if (!other || !db.friendships[pairKey(me.id, otherId)]) bad('Nur mit Freunden möglich.', 403);
  return other;
}
route('GET', '/api/dm/:id', async ctx => {
  const me = requireUser(ctx); requireFriend(me, ctx.params.id);
  const list = db.dms[pairKey(me.id, ctx.params.id)] || [];
  return { messages: list.slice(-80).map(msgView) };
});
route('POST', '/api/dm/:id', async ctx => {
  const me = requireUser(ctx); requireFriend(me, ctx.params.id);
  if (!rateLimit('msg:' + me.id, 25, 10 * 1000)) bad('Langsamer bitte – zu viele Nachrichten.', 429);
  const text = cleanText(ctx.body.text, 500);
  if (!text) bad('Nachricht ist leer.');
  const k = pairKey(me.id, ctx.params.id);
  const m = { id: rid(6), from: me.id, text, at: now() };
  (db.dms[k] ||= []).push(m);
  if (db.dms[k].length > 500) db.dms[k].splice(0, db.dms[k].length - 500);
  db.reads[me.id + '>' + ctx.params.id] = m.at;
  saveDb();
  const view = msgView(m);
  emit(ctx.params.id, 'dm', { from: me.id, message: view });
  emit(me.id, 'dm', { from: me.id, to: ctx.params.id, message: view, echo: true });
  return { message: view };
});
route('POST', '/api/dm/:id/read', async ctx => {
  const me = requireUser(ctx); requireFriend(me, ctx.params.id);
  db.reads[me.id + '>' + ctx.params.id] = now(); saveDb();
  return { ok: true };
});

// groups + rooms
function groupView(g, me) {
  return { id: g.id, name: g.name, game: g.game, desc: g.desc, members: g.members.length, joined: g.members.includes(me.id), mine: g.owner === me.id, system: Boolean(g.system) };
}
route('GET', '/api/groups', async ctx => { const me = requireUser(ctx); return { groups: Object.values(db.groups).sort((a, b) => b.members.length - a.members.length || a.created - b.created).map(g => groupView(g, me)) }; });
route('POST', '/api/groups', async ctx => {
  const me = requireUser(ctx);
  if (!rateLimit('grp:' + me.id, 5, 3600 * 1000)) bad('Zu viele Gruppen erstellt.', 429);
  const name = cleanText(ctx.body.name, 32), game = cleanText(ctx.body.game, 32), desc = cleanText(ctx.body.desc, 100);
  if (name.length < 3 || !game) bad('Name (mind. 3 Zeichen) und Spiel angeben.');
  if (Object.values(db.groups).filter(g => g.owner === me.id).length >= 5) bad('Maximal 5 eigene Gruppen.');
  const id = 'g' + rid(5);
  db.groups[id] = { id, name, game, desc, owner: me.id, members: [me.id], created: now() }; saveDb();
  return { group: groupView(db.groups[id], me) };
});
route('POST', '/api/groups/:id/join', async ctx => {
  const me = requireUser(ctx); const g = db.groups[ctx.params.id]; if (!g) bad('Gruppe nicht gefunden.', 404);
  if (!g.members.includes(me.id)) { if (g.members.length >= 500) bad('Gruppe ist voll.'); g.members.push(me.id); saveDb(); }
  return { group: groupView(g, me) };
});
route('POST', '/api/groups/:id/leave', async ctx => {
  const me = requireUser(ctx); const g = db.groups[ctx.params.id]; if (!g) bad('Gruppe nicht gefunden.', 404);
  g.members = g.members.filter(x => x !== me.id);
  if (!g.system && g.owner === me.id) { if (g.members.length) g.owner = g.members[0]; else { delete db.groups[g.id]; delete db.rooms['group:' + g.id]; } }
  saveDb();
  return { ok: true };
});
route('DELETE', '/api/groups/:id', async ctx => {
  const me = requireUser(ctx); const g = db.groups[ctx.params.id];
  if (!g || g.system || g.owner !== me.id) bad('Nicht erlaubt.', 403);
  delete db.groups[g.id]; delete db.rooms['group:' + g.id]; saveDb();
  return { ok: true };
});
route('GET', '/api/rooms/:room/messages', async ctx => {
  const me = requireUser(ctx);
  const room = decodeURIComponent(ctx.params.room);
  if (!roomAccess(me, room)) bad('Kein Zugriff auf diesen Chat.', 403);
  const list = db.rooms[room] || [];
  return { messages: list.slice(-80).map(msgView) };
});
route('POST', '/api/rooms/:room/messages', async ctx => {
  const me = requireUser(ctx);
  const room = decodeURIComponent(ctx.params.room);
  if (!roomAccess(me, room)) bad('Kein Zugriff auf diesen Chat.', 403);
  if (!rateLimit('msg:' + me.id, 25, 10 * 1000)) bad('Langsamer bitte – zu viele Nachrichten.', 429);
  const text = cleanText(ctx.body.text, 300);
  if (!text) bad('Nachricht ist leer.');
  const m = { id: rid(6), userId: me.id, text, at: now() };
  const list = (db.rooms[room] ||= []);
  list.push(m); if (list.length > 300) list.splice(0, list.length - 300);
  saveDb();
  const view = msgView(m);
  roomRecipients(room).forEach(uid => emit(uid, 'room', { room, message: view }));
  return { message: view };
});

// shared public profiles + metrics
function metricsFor(id) { return (db.metrics[id] ||= { views: 0, likes: 0, clicks: 0, likedBy: [], viewedBy: {} }); }
route('PUT', '/api/share', async ctx => {
  const me = requireUser(ctx);
  const p = sanitizeProfile(ctx.body.profile, me);
  if (JSON.stringify(p).length > 400 * 1024) bad('Profil ist zu groß.', 413);
  db.shares[me.id] = { profile: p, updatedAt: now() }; saveDb();
  return { id: me.id };
}, { limit: 500 * 1024 });
route('GET', '/api/share/:id', async ctx => {
  const rec = db.shares[ctx.params.id];
  if (!rec) bad('Profil nicht gefunden.', 404);
  const m = metricsFor(ctx.params.id), vt = viewerToken(ctx.req, ctx.res, ctx.user);
  return { profile: rec.profile, updatedAt: rec.updatedAt, views: m.views, likes: m.likes, clicks: m.clicks, liked: m.likedBy.includes(vt) };
});
route('POST', '/api/share/:id/view', async ctx => {
  if (!db.shares[ctx.params.id]) bad('Profil nicht gefunden.', 404);
  const m = metricsFor(ctx.params.id), vt = viewerToken(ctx.req, ctx.res, ctx.user);
  if (vt !== 'u:' + ctx.params.id && (m.viewedBy[vt] || 0) < now() - 3600 * 1000) {
    m.viewedBy[vt] = now(); m.views++;
    const keys = Object.keys(m.viewedBy); if (keys.length > 500) keys.sort((a, b) => m.viewedBy[a] - m.viewedBy[b]).slice(0, keys.length - 500).forEach(k => delete m.viewedBy[k]);
    saveDb();
  }
  return { views: m.views };
});
route('POST', '/api/share/:id/like', async ctx => {
  if (!db.shares[ctx.params.id]) bad('Profil nicht gefunden.', 404);
  const m = metricsFor(ctx.params.id), vt = viewerToken(ctx.req, ctx.res, ctx.user);
  if (!rateLimit('like:' + ctx.ip, 60, 3600 * 1000)) bad('Zu viele Likes.', 429);
  if (!m.likedBy.includes(vt)) { m.likedBy.push(vt); m.likes++; saveDb(); }
  return { likes: m.likes, liked: true };
});
route('POST', '/api/share/:id/click', async ctx => {
  if (!db.shares[ctx.params.id]) bad('Profil nicht gefunden.', 404);
  const m = metricsFor(ctx.params.id);
  if (rateLimit('click:' + ctx.ip + ctx.params.id, 20, 3600 * 1000)) { m.clicks++; saveDb(); }
  return { clicks: m.clicks };
});

// leaderboard (values come from the player's synced profile — see README for the trust note)
route('GET', '/api/leaderboard', async ctx => {
  requireUser(ctx);
  const players = Object.values(db.users).map(u => ({
    id: u.id, username: u.username, displayName: cleanText(u.profile?.displayName || '', 24), avatar: safeAvatar(u), avatarShape: u.profile?.avatarShape || 'squircle',
    tokens: Math.max(0, Math.min(1e9, Number(u.profile?.tokens) || 0)), level: Math.max(1, Math.min(999, Number(u.profile?.level) || 1)), xp: Math.max(0, Math.min(1e9, Number(u.profile?.xp) || 0)),
    likes: db.metrics[u.id]?.likes || 0, clanId: Object.values(db.clans).find(c => c.members.includes(u.id))?.id || ''
  }));
  return { players };
});

// clans
function clanScore(c) { return c.members.reduce((s, id) => s + Math.max(0, Math.min(1e9, Number(db.users[id]?.profile?.tokens) || 0)), 0); }
function clanView(c) { return { id: c.id, name: c.name, icon: c.icon, color: c.color, description: c.description, owner: c.owner, members: c.members.filter(id => db.users[id]), created: c.created, earnedPlaces: c.earnedPlaces || [], score: clanScore(c) }; }
function awardClanPlaces() {
  const ranked = Object.values(db.clans).sort((a, b) => clanScore(b) - clanScore(a) || a.created - b.created).slice(0, 3);
  let changed = false;
  ranked.forEach((c, i) => { c.earnedPlaces ||= []; if (clanScore(c) > 0 && !c.earnedPlaces.includes(i + 1)) { c.earnedPlaces.push(i + 1); changed = true; } });
  if (changed) saveDb();
}
const myClan = uid => Object.values(db.clans).find(c => c.members.includes(uid));
function clanFields(b) {
  const color = /^#[0-9a-f]{6}$/i.test(String(b.color || '')) ? String(b.color) : '#aaaaaa';
  return { name: cleanText(b.name, 24), icon: [...cleanText(b.icon || '♛', 8)].slice(0, 3).join('') || '♛', color, description: cleanText(b.description, 100) };
}
route('GET', '/api/clans', async ctx => {
  const me = requireUser(ctx); awardClanPlaces();
  const mine = myClan(me.id);
  return { clans: Object.values(db.clans).map(clanView), mine: mine ? mine.id : '' };
});
route('POST', '/api/clans', async ctx => {
  const me = requireUser(ctx);
  if (myClan(me.id)) bad('Du bist bereits in einem Clan.');
  const f = clanFields(ctx.body);
  if (f.name.length < 3) bad('Clanname: mindestens 3 Zeichen.');
  if (Object.values(db.clans).some(c => c.name.toLowerCase() === f.name.toLowerCase())) bad('Clanname ist bereits vergeben.', 409);
  const id = 'c' + rid(5);
  db.clans[id] = { id, ...f, owner: me.id, members: [me.id], created: now(), earnedPlaces: [] }; saveDb();
  return { clan: clanView(db.clans[id]) };
});
route('PUT', '/api/clans/:id', async ctx => {
  const me = requireUser(ctx); const c = db.clans[ctx.params.id];
  if (!c || c.owner !== me.id) bad('Nur der Clan-Besitzer darf das.', 403);
  const f = clanFields(ctx.body);
  if (f.name.length < 3) bad('Clanname: mindestens 3 Zeichen.');
  if (Object.values(db.clans).some(x => x.id !== c.id && x.name.toLowerCase() === f.name.toLowerCase())) bad('Clanname ist bereits vergeben.', 409);
  Object.assign(c, f); saveDb();
  return { clan: clanView(c) };
});
route('POST', '/api/clans/:id/join', async ctx => {
  const me = requireUser(ctx); const c = db.clans[ctx.params.id];
  if (!c) bad('Clan nicht gefunden.', 404);
  if (myClan(me.id)) bad('Verlasse zuerst deinen aktuellen Clan.');
  if (c.members.length >= 100) bad('Clan ist voll.');
  c.members.push(me.id); saveDb();
  return { clan: clanView(c) };
});
route('POST', '/api/clans/leave', async ctx => {
  const me = requireUser(ctx); const c = myClan(me.id);
  if (!c) return { ok: true };
  c.members = c.members.filter(x => x !== me.id);
  if (!c.members.length) delete db.clans[c.id]; else if (c.owner === me.id) c.owner = c.members[0];
  saveDb();
  return { ok: true };
});

// Discord identity linking (identify scope only; the account id is verified server-side)
const oauthStates = new Map();
route('GET', '/api/discord/status', async ctx => ({ configured: discordConfigured(), connected: Boolean(ctx.user?.discord) }));
route('GET', '/api/discord/oauth/start', async ctx => {
  const me = requireUser(ctx);
  if (!discordConfigured()) bad('Discord ist auf diesem Server nicht eingerichtet (DISCORD_CLIENT_ID / DISCORD_CLIENT_SECRET fehlen).', 503);
  const state = rid(24);
  oauthStates.set(state, { uid: me.id, exp: now() + 10 * 60 * 1000 });
  const url = new URL('https://discord.com/oauth2/authorize');
  url.search = new URLSearchParams({ client_id: CLIENT_ID, redirect_uri: REDIRECT_URI, response_type: 'code', scope: 'identify', state }).toString();
  return { url: url.toString() };
});
async function discordRequest(url, options = {}) {
  const r = await fetch(url, options);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error_description || data.message || `Discord API ${r.status}`);
  return data;
}
routes.push({ method: 'GET', re: /^\/api\/discord\/oauth\/callback$/, raw: true, opts: {}, handler: async ctx => {
  const { res } = ctx;
  const page = (status, msg) => { res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(`<!doctype html><meta charset="utf-8"><title>NexLevel</title><body style="font:16px system-ui;background:#080808;color:#eee;padding:40px"><p>${msg}</p><p><a style="color:#a78bfa" href="/">Zurück zu NexLevel</a></p>`); };
  try {
    if (!discordConfigured()) return page(503, 'Discord ist noch nicht konfiguriert.');
    if (ctx.query.get('error')) return page(400, 'Discord-Anmeldung wurde abgebrochen.');
    const st = oauthStates.get(String(ctx.query.get('state') || ''));
    oauthStates.delete(String(ctx.query.get('state') || ''));
    if (!st || st.exp < now() || !ctx.user || ctx.user.id !== st.uid) return page(400, 'Ungültiger oder abgelaufener Status. Bitte starte die Discord-Verbindung erneut (und bleibe in NexLevel angemeldet).');
    const code = String(ctx.query.get('code') || '');
    if (!code) return page(400, 'Discord hat keinen Code zurückgegeben.');
    const token = await discordRequest('https://discord.com/api/v10/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: 'Basic ' + Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64') },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT_URI })
    });
    const du = await discordRequest('https://discord.com/api/v10/users/@me', { headers: { Authorization: `Bearer ${token.access_token}` } });
    const taken = Object.values(db.users).find(u => u.discord?.id === du.id && u.id !== ctx.user.id);
    if (taken) return page(409, 'Dieses Discord-Konto ist bereits mit einem anderen NexLevel-Konto verbunden.');
    ctx.user.discord = { id: du.id, username: du.global_name || du.username };
    saveDb();
    res.writeHead(302, { Location: '/?discord=connected' }); res.end();
  } catch (e) {
    console.error('Discord callback:', e.message);
    page(502, 'Discord-Verbindung fehlgeschlagen. Prüfe Client-ID, Secret und die Redirect-URL.');
  }
} });
route('GET', '/api/discord/me', async ctx => {
  const me = requireUser(ctx);
  if (!me.discord) bad('Kein Discord-Konto verbunden.', 401);
  return { user: { id: me.discord.id, username: me.discord.username }, roles: [], isOwner: isOwnerUser(me) };
});
route('POST', '/api/discord/unlink', async ctx => { const me = requireUser(ctx); me.discord = null; saveDb(); return { connected: false }; });

// realtime stream
routes.push({ method: 'GET', re: /^\/api\/events$/, raw: true, opts: {}, handler: async ctx => {
  const { req, res } = ctx;
  const me = ctx.user;
  if (!me) { json(res, 401, { error: 'Bitte anmelden.' }); return; }
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write('retry: 3000\n\nevent: hello\ndata: {}\n\n');
  const wasOnline = isOnline(me.id);
  if (!online.has(me.id)) online.set(me.id, new Set());
  online.get(me.id).add(res);
  if (!wasOnline) broadcastPresence(me.id, true);
  const hb = setInterval(() => { try { res.write(': hb\n\n'); } catch {} }, 25000);
  req.on('close', () => {
    clearInterval(hb);
    const set = online.get(me.id); set?.delete(res);
    if (set && !set.size) { online.delete(me.id); if (db.users[me.id]) { db.users[me.id].lastSeen = now(); saveDb(); } broadcastPresence(me.id, false); }
  });
} });
route('GET', '/healthz', async () => ({ ok: true }));

// ---------- static files ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
const gzCache = new Map();
function serveFile(req, res, file, { immutable = false } = {}) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Nicht gefunden'); }
    const ext = path.extname(file).toLowerCase();
    const etag = `W/"${st.size}-${Math.floor(st.mtimeMs)}"`;
    const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream', ETag: etag, 'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache' };
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); return res.end(); }
    const compressible = /^(text\/|application\/json|application\/manifest|image\/svg)/.test(headers['Content-Type']) && st.size > 800;
    if (compressible && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) {
      const key = file + etag; let gz = gzCache.get(key);
      if (!gz) { gz = zlib.gzipSync(fs.readFileSync(file)); gzCache.set(key, gz); if (gzCache.size > 200) gzCache.delete(gzCache.keys().next().value); }
      res.writeHead(200, { ...headers, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding', 'Content-Length': gz.length });
      return res.end(req.method === 'HEAD' ? undefined : gz);
    }
    res.writeHead(200, { ...headers, 'Content-Length': st.size });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}
function serveStatic(req, res, pathname) {
  if (pathname.startsWith('/media/')) {
    const name = path.basename(pathname);
    if (!/^[a-f0-9]{16,64}\.(png|jpg|webp|gif)$/.test(name)) { res.writeHead(404); return res.end(); }
    return serveFile(req, res, path.join(MEDIA_DIR, name), { immutable: true });
  }
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep) || path.basename(file).startsWith('.')) { res.writeHead(403); return res.end('Verboten'); }
  serveFile(req, res, file);
}

// ---------- server ----------
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob: https:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; script-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'self'; base-uri 'self'; form-action 'self'"
};
const server = http.createServer(async (req, res) => {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
  if (isHttps(req)) res.setHeader('Strict-Transport-Security', 'max-age=15552000');
  let url;
  try { url = new URL(req.url, 'http://x'); } catch { res.writeHead(400); return res.end(); }
  const pathname = url.pathname;
  try {
    const isApi = pathname.startsWith('/api/') || pathname === '/healthz';
    if (!isApi) {
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
      return serveStatic(req, res, pathname);
    }
    const user = currentUser(req);
    const r = routes.find(x => x.method === req.method && x.re.test(pathname));
    if (!r) return json(res, 404, { error: 'Unbekannte Funktion.' });
    if (req.method !== 'GET') {
      const origin = req.headers.origin;
      if (origin) { let ok = false; try { ok = new URL(origin).host === req.headers.host; } catch {} if (!ok) return json(res, 403, { error: 'Ungültiger Ursprung.' }); }
      if (!/application\/json/.test(String(req.headers['content-type'] || '')) && Number(req.headers['content-length'] || 0) > 0) return json(res, 415, { error: 'JSON erwartet.' });
    }
    const params = r.re.exec(pathname).groups || {};
    const body = req.method === 'GET' || req.method === 'HEAD' ? {} : await readBody(req, r.opts.limit || 64 * 1024);
    const ctx = { req, res, user, body, params, query: url.searchParams, ip: clientIp(req) };
    if (user) { user.lastSeen = now(); }
    const out = await r.handler(ctx);
    if (r.raw || res.writableEnded || res.headersSent) return;
    json(res, 200, out);
  } catch (e) {
    if (res.headersSent) { try { res.end(); } catch {} return; }
    if (e instanceof HttpError) return json(res, e.status, { error: e.message });
    console.error('Serverfehler:', e);
    json(res, 500, { error: 'Interner Serverfehler.' });
  }
});
server.keepAliveTimeout = 65000;
server.listen(PORT, HOST, () => {
  console.log(`NexLevel läuft auf http://localhost:${PORT}  (Daten: ${DATA_DIR})`);
  if (!discordConfigured()) console.log('Hinweis: Discord ist nicht konfiguriert (optional).');
});
module.exports = server;
