/* NexLevel online layer (v53)
 * Loaded after app.js. Replaces the local-only demo parts (accounts, friends, chats, community,
 * clans, shared profiles, game rooms) with real server-backed versions. */
(function () {
  'use strict';
  const NL = window.NL = {
    ready: false, social: { friends: [], incoming: [], outgoing: [] }, msgs: {}, groups: [], groupsAt: 0,
    clans: [], clanMine: '', players: [], clansAt: 0, active: { dm: null, room: 'lobby' }, es: null, esOpen: false,
    searchSeq: 0, gameRoom: null
  };
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const E = v => esc(v);
  const GERMAN = /^de/i.test(navigator.language || '');
  void GERMAN;

  // ---------- API ----------
  async function api(method, url, body) {
    let res;
    try {
      res = await fetch(url, { method, credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch (e) { const err = new Error('Keine Verbindung zum Server.'); err.network = true; throw err; }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || 'Fehler ' + res.status); err.status = res.status;
      if (res.status === 401 && NL.ready && !/^\/api\/(auth|discord)\//.test(url)) sessionExpired();
      throw err;
    }
    return data;
  }
  NL.api = api;
  const quiet = fn => (...a) => Promise.resolve(fn(...a)).catch(e => { if (!e.network) console.warn('NexLevel:', e.message); });

  // ---------- local state glue ----------
  const baseSave = save;
  let syncing = false, syncAgain = false, syncTimer = null, noSync = 0, syncFailToast = 0;
  save = function () {
    const keep = state.users;
    state.users = keep.filter(x => !x._remote);
    let r;
    try { r = baseSave.apply(this, arguments); } finally { state.users = keep; }
    if (!noSync) scheduleSync();
    return r;
  };
  function scheduleSync() {
    const u = NL.ready ? user() : null;
    if (!u) return;
    u.nlDirty = true;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(syncNow, 1200);
  }
  async function syncNow() {
    if (syncing) { syncAgain = true; return; }
    const u = user(); if (!u) return;
    syncing = true;
    try {
      for (const k of ['avatar', 'banner']) {
        if (/^data:image\//.test(u[k] || '')) { const r = await api('POST', '/api/media', { dataUrl: u[k] }); u[k] = r.url; }
      }
      const profile = JSON.parse(JSON.stringify(u));
      delete profile.password; delete profile.email; delete profile.nlDirty;
      await api('PUT', '/api/me/profile', { profile });
      const key = 'nexlevel_shared_profile_' + u.id, raw = localStorage.getItem(key);
      if (raw) {
        const rec = JSON.parse(raw);
        if (rec && rec.profile) {
          rec.profile.avatar = u.avatar || ''; rec.profile.banner = u.banner || '';
          await api('PUT', '/api/share', { profile: rec.profile });
          localStorage.setItem(key, JSON.stringify(rec));
        }
      }
      u.nlDirty = false; noSync++; try { baseSave(); } finally { noSync--; }
    } catch (e) {
      if (!e.network && e.status !== 401 && Date.now() - syncFailToast > 60000) { syncFailToast = Date.now(); toast(e.message || 'Profil konnte nicht gespeichert werden.'); }
      if (e.network || e.status >= 500) { clearTimeout(syncTimer); syncTimer = setTimeout(syncNow, 15000); }
    } finally { syncing = false; if (syncAgain) { syncAgain = false; scheduleSync(); } }
  }
  window.addEventListener('pagehide', () => { const u = NL.ready ? user() : null; if (u && u.nlDirty && !/^data:/.test(u.avatar || '') && !/^data:/.test(u.banner || '')) { const p = JSON.parse(JSON.stringify(u)); delete p.password; delete p.email; delete p.nlDirty; try { fetch('/api/me/profile', { method: 'PUT', keepalive: true, credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ profile: p }) }); } catch {} } });

  function localUserFrom(me) {
    return { id: me.user.id, username: me.user.username, email: me.user.email, avatar: '', banner: '', frame: 'violet', glow: '#ffffff', font: 'DM Sans', created: me.user.created || Date.now(), tokens: 250, badges: ['member'], ownedFrames: [], isOwner: false, premium: false, claimedQuests: [], lastAppReward: '' };
  }
  function applyMe(me) {
    state.users = state.users || [];
    let u = state.users.find(x => x.id === me.user.id);
    const sp = me.profile || {}, hasServer = Object.keys(sp).length > 0;
    if (!u) { u = localUserFrom(me); state.users.push(u); }
    if (hasServer && !u.nlDirty) Object.assign(u, sp);
    u.id = me.user.id; u.username = me.user.username; u.email = me.user.email; delete u.password;
    ownerSessionVerified = !!me.isOwner; u.discordOwnerVerified = !!me.isOwner; discordSessionCheckStarted = true;
    if (me.discord) u.discordConnection = { connected: true, username: me.discord.username, id: me.discord.id };
    else if (u.discordConnection && u.discordConnection.connected) u.discordConnection = { connected: false };
    state.current = u.id;
    noSync++; try { baseSave(); } finally { noSync--; }
    if (!hasServer || u.nlDirty) scheduleSync();
  }

  // ---------- auth ----------
  auth = function () {
    const reg = authMode === 'register';
    document.getElementById('app').innerHTML = `<div class="auth-wrap"><section class="auth-box">${brand()}<h1>${reg ? 'Create your account' : 'Welcome back'}</h1><p>${reg ? 'Join the NexLevel community.' : 'Sign in and explore your gaming world.'}</p><form id="authForm" novalidate>${reg ? `<div class="field"><label for="username">USERNAME</label><input id="username" minlength="1" maxlength="16" autocomplete="username" placeholder="YourGamingName" required></div>` : ''}<div class="field"><label for="email">EMAIL</label><input id="email" type="email" autocomplete="email" placeholder="name@example.com" required></div><div class="field"><label for="password">PASSWORD</label><input id="password" type="password" minlength="8" autocomplete="${reg ? 'new-password' : 'current-password'}" placeholder="At least 8 characters" required></div><label class="nl-check"><input type="checkbox" id="showPw"> Passwort anzeigen</label><div id="authError" class="error" role="alert"></div><button class="primary" id="authSubmit" style="width:100%;margin-top:8px">${reg ? 'Create account' : 'Sign in'}</button></form><div class="auth-switch">${reg ? 'Already have an account?' : 'No account yet?'} <button id="switchAuth" type="button">${reg ? 'Sign in' : 'Sign up'}</button></div><p class="settings-note" style="margin-top:20px">Dein Konto wird sicher auf dem NexLevel-Server gespeichert (Passwort verschlüsselt). Freunde, Chats und Profil funktionieren auf allen deinen Geräten.</p></section></div>`;
    $('#switchAuth').onclick = () => { authMode = reg ? 'login' : 'register'; auth(); };
    $('#showPw').onchange = e => { $('#password').type = e.target.checked ? 'text' : 'password'; };
    $('#authForm').onsubmit = async e => {
      e.preventDefault();
      const err = $('#authError'), btn = $('#authSubmit');
      const email = $('#email').value.trim().toLowerCase(), password = $('#password').value;
      err.textContent = '';
      let body = { email, password };
      if (reg) {
        const username = $('#username').value.trim();
        const msg = safeName(username) || (password.length < 8 ? 'Password must be at least 8 characters.' : '');
        if (msg) { err.textContent = msg; return; }
        body.username = username;
      }
      btn.disabled = true; const label = btn.textContent; btn.textContent = '…';
      try {
        const me = await api('POST', reg ? '/api/auth/register' : '/api/auth/login', body);
        try { const k='nexlevel_linked_accounts_v1', a=JSON.parse(localStorage.getItem(k)||'[]').filter(x=>x.email?.toLowerCase()!==me.user.email.toLowerCase()); a.unshift({email:me.user.email,username:me.user.username,id:me.user.id}); localStorage.setItem(k,JSON.stringify(a.slice(0,8))); } catch {}
        applyMe(me); NL.ready = true; page = 'home';
        startRealtime(); await Promise.all([loadSocial(), loadGroups()]).catch(() => {});
        render(); toast(reg ? 'Your NexLevel account has been created!' : 'Willkommen zurück!');
      } catch (ex) { err.textContent = ex.message; btn.disabled = false; btn.textContent = label; }
    };
  };

  async function logout() {
    try { await syncNow(); } catch {}
    try { await api('POST', '/api/auth/logout', {}); } catch {}
    const u = user();
    if (u && !u.nlDirty) state.users = state.users.filter(x => x.id !== u.id);
    state.current = null; NL.ready = false; stopRealtime();
    NL.social = { friends: [], incoming: [], outgoing: [] }; NL.msgs = {}; NL.active = { dm: null, room: 'lobby' };
    noSync++; try { baseSave(); } finally { noSync--; }
    authMode = 'login'; auth();
  }
  window.nlLogout = logout;
  function sessionExpired() {
    if (!NL.ready) return;
    NL.ready = false; stopRealtime(); state.current = null; authMode = 'login'; auth(); toast('Sitzung abgelaufen – bitte erneut anmelden.');
  }

  // ---------- realtime ----------
  let pollTimer = null;
  function startRealtime() {
    stopRealtime();
    try {
      const es = new EventSource('/api/events'); NL.es = es;
      es.addEventListener('hello', () => { NL.esOpen = true; });
      es.addEventListener('dm', e => onDm(JSON.parse(e.data)));
      es.addEventListener('friend', e => onFriend(JSON.parse(e.data)));
      es.addEventListener('social', () => loadSocial());
      es.addEventListener('presence', e => onPresence(JSON.parse(e.data)));
      es.addEventListener('room', e => onRoom(JSON.parse(e.data)));
      es.onerror = () => { NL.esOpen = false; if (es.readyState === 2) { api('GET', '/api/auth/me').then(() => setTimeout(startRealtime, 3000)).catch(() => {}); } };
    } catch { NL.esOpen = false; }
    pollTimer = setInterval(() => {
      if (document.hidden || !NL.ready) return;
      loadSocial();
      if (!NL.esOpen) { if (NL.active.dm && page === 'friends') loadDm(NL.active.dm, true); if (page === 'community') loadRoom(NL.active.room, true); if (NL.gameRoom) loadRoomInto(NL.gameRoom); }
    }, NL.esOpen ? 30000 : 6000);
  }
  function stopRealtime() { if (NL.es) { NL.es.close(); NL.es = null; } NL.esOpen = false; clearInterval(pollTimer); }

  const keyDm = id => 'dm:' + id, keyRoom = r => 'room:' + r;
  const fmtTime = t => { const d = new Date(t), n = new Date(); const hm = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); return d.toDateString() === n.toDateString() ? hm : d.toLocaleDateString([], { day: '2-digit', month: '2-digit' }) + ' ' + hm; };
  const lastSeenText = t => { if (!t) return 'Offline'; const m = Math.round((Date.now() - t) / 60000); if (m < 2) return 'Gerade eben online'; if (m < 60) return 'Zuletzt online vor ' + m + ' Min.'; const h = Math.round(m / 60); if (h < 24) return 'Zuletzt online vor ' + h + ' Std.'; return 'Zuletzt online vor ' + Math.round(h / 24) + ' Tagen'; };
  const friendById = id => NL.social.friends.find(f => f.id === id);
  const totalUnread = () => NL.social.friends.reduce((n, f) => n + (f.unread || 0), 0);
  const notifCount = () => totalUnread() + NL.social.incoming.length;

  function pushMsg(key, m) {
    const list = (NL.msgs[key] ||= []);
    if (list.some(x => x.id === m.id)) return false;
    list.push(m); if (list.length > 200) list.splice(0, list.length - 200); return true;
  }
  function onDm(d) {
    const other = d.echo ? d.to : d.from, m = d.message, mine = m.userId === user()?.id;
    pushMsg(keyDm(other), m);
    const f = friendById(other);
    const viewing = page === 'friends' && NL.active.dm === other && !document.hidden;
    if (!mine) {
      if (viewing) { api('POST', '/api/dm/' + other + '/read', {}).catch(() => {}); }
      else { if (f) f.unread = (f.unread || 0) + 1; toast('💬 ' + m.name + ': ' + m.text.slice(0, 80)); }
    }
    if (page === 'friends') { paintDm(); paintFriendList(); }
    paintBadges();
  }
  function onFriend(d) {
    if (d.kind === 'request') toast('👋 ' + d.user.username + ' möchte dein Freund sein.');
    if (d.kind === 'accepted') toast('✅ ' + d.user.username + ' ist jetzt dein Freund.');
  }
  function onPresence(d) {
    const f = friendById(d.userId); if (f) { f.online = d.online; f.lastSeen = d.lastSeen; if (page === 'friends') { paintFriendList(); paintDmHead(); } }
  }
  function onRoom(d) {
    const mine = d.message.userId === user()?.id;
    const added = pushMsg(keyRoom(d.room), d.message);
    if (!added) return;
    if (page === 'community' && NL.active.room === d.room) paintRoom();
    if (NL.gameRoom === d.room) paintGameRoom();
    if (!mine && !(page === 'community' && NL.active.room === d.room) && NL.gameRoom !== d.room && d.room !== 'lobby') toast('💬 ' + d.message.name + ': ' + d.message.text.slice(0, 60));
  }

  async function loadSocial() {
    try { NL.social = await api('GET', '/api/social'); } catch { return; }
    if (page === 'friends') { paintFriendList(); paintRequests(); paintDmHead(); }
    paintBadges();
  }
  async function loadDm(id, silent) {
    try { const r = await api('GET', '/api/dm/' + id); NL.msgs[keyDm(id)] = r.messages; } catch (e) { if (!silent) toast(e.message); return; }
    paintDm();
  }
  async function loadGroups() { try { NL.groups = (await api('GET', '/api/groups')).groups; NL.groupsAt = Date.now(); } catch {} if (page === 'community') { paintGroups(); paintRoomList(); } }
  async function loadRoom(room, silent) {
    try { const r = await api('GET', '/api/rooms/' + encodeURIComponent(room) + '/messages'); NL.msgs[keyRoom(room)] = r.messages; } catch (e) { if (!silent) toast(e.message); if (e.status === 403) { NL.active.room = 'lobby'; paintRoomList(); paintRoom(); } return; }
    paintRoom();
  }

  // ---------- badges & notifications ----------
  function paintBadges() {
    if (!$('.shell')) return;
    const n = notifCount();
    const trig = $('#notificationToggle');
    if (trig) { let b = $('.notification-count', trig); if (n) { if (!b) { b = document.createElement('span'); b.className = 'notification-count'; trig.appendChild(b); } b.textContent = n > 99 ? '99+' : n; } else if (b) b.remove(); }
    $$('.nav [data-page="friends"]').forEach(nav => { let b = $('.nl-nav-badge', nav); if (n) { if (!b) { b = document.createElement('span'); b.className = 'nl-nav-badge'; nav.appendChild(b); } b.textContent = n > 99 ? '99+' : n; } else if (b) b.remove(); });
    document.title = (n ? '(' + n + ') ' : '') + 'NexLevel — Gaming Hub';
    fillNotifications();
  }
  function fillNotifications() {
    const panel = $('#notificationPanel'); if (!panel) return;
    const rows = [];
    NL.social.incoming.forEach(r => rows.push(`<div class="notification-item"><span class="notification-symbol">♙</span><div><strong>${E(r.user.username)}</strong><small>hat dir eine Freundschaftsanfrage gesendet</small></div><button class="outline-btn" data-nl-accept="${E(r.id)}">Accept</button><button class="outline-btn" data-nl-decline="${E(r.id)}">✕</button></div>`));
    NL.social.friends.filter(f => f.unread).forEach(f => rows.push(`<div class="notification-item nl-click" data-nl-chat="${E(f.id)}"><span class="notification-symbol">✉</span><div><strong>${E(f.username)}</strong><small>${f.unread} neue Nachricht${f.unread > 1 ? 'en' : ''}</small></div></div>`));
    const n = notifCount();
    panel.innerHTML = `<div class="notification-head"><strong>Notifications</strong><span>${n} new</span></div>${rows.join('') || '<p class="notification-empty">Keine neuen Freundschaftsanfragen oder Nachrichten.</p>'}`;
    panel.onclick = async e => {
      const a = e.target.closest('[data-nl-accept]'), d = e.target.closest('[data-nl-decline]'), c = e.target.closest('[data-nl-chat]');
      try {
        if (a) { await api('POST', '/api/friends/respond', { requestId: a.dataset.nlAccept, accept: true }); await loadSocial(); toast('Freundschaftsanfrage angenommen.'); }
        else if (d) { await api('POST', '/api/friends/respond', { requestId: d.dataset.nlDecline, accept: false }); await loadSocial(); }
        else if (c) { NL.active.dm = c.dataset.nlChat; page = 'friends'; render(); }
      } catch (ex) { toast(ex.message); }
    };
  }
  notificationsFor = () => [];

  // ---------- shared UI bits ----------
  const miniAvatar = p => avatarHTML({ username: p.username, avatar: p.avatar, avatarShape: p.avatarShape || 'squircle' }, 'avatar');
  const msgHTML = (m, mine) => `<div class="nl-msg ${mine ? 'mine' : ''}"><div class="nl-bubble"><b>${mine ? 'Du' : E(m.name)}</b><span>${E(m.text)}</span><time>${fmtTime(m.at)}</time></div></div>`;
  function paintMsgs(box, list, myId, empty) {
    if (!box) return;
    const near = box.scrollHeight - box.scrollTop - box.clientHeight < 90 || !box.dataset.painted;
    box.innerHTML = list.length ? list.map(m => msgHTML(m, m.userId === myId)).join('') : `<div class="empty">${empty}</div>`;
    box.dataset.painted = '1';
    if (near) box.scrollTop = box.scrollHeight;
  }

  // ---------- friends page ----------
  friendsPage = function () {
    return `<h1 class="page-title">Friends</h1><p class="sub">Find teammates, send requests and chat live.</p><div class="nl-layout"><div class="nl-col"><section class="content-card"><div class="section-head compact"><h3>YOUR FRIENDS</h3><span class="count-pill" id="nlFriendCount"></span></div><div id="nlFriendList"></div></section><section class="content-card" id="nlRequests" hidden></section><section class="content-card"><div class="section-head compact"><h3>FIND PLAYERS</h3><span class="count-pill">COMMUNITY</span></div><div class="field"><input id="nlPlayerSearch" placeholder="Search players by name…" autocomplete="off"></div><div id="nlPlayerResults" class="people-list"></div></section></div><section class="content-card nl-chat" id="nlDmPanel"><div class="nl-chat-head" id="nlDmHead"></div><div class="nl-msgs" id="nlDmMsgs" aria-live="polite"></div><form class="chat-compose" id="nlDmForm"><input id="nlDmInput" maxlength="500" placeholder="Nachricht schreiben…" autocomplete="off"><button class="primary">Senden</button></form></section></div>`;
  };
  function paintFriendList() {
    const box = $('#nlFriendList'); if (!box) return;
    const fr = [...NL.social.friends].sort((a, b) => (b.unread || 0) - (a.unread || 0) || b.online - a.online || a.username.localeCompare(b.username));
    $('#nlFriendCount').textContent = fr.length + ' FRIENDS';
    box.innerHTML = fr.length ? fr.map(f => `<article class="person-card nl-person ${NL.active.dm === f.id ? 'active' : ''}" data-chat="${E(f.id)}" tabindex="0" role="button">${miniAvatar(f)}<div class="person-meta"><strong>${E(f.username)}</strong><small>${f.online ? '<span class="nl-dot"></span>Online' : E(lastSeenText(f.lastSeen))}</small></div>${f.unread ? `<span class="nl-unread">${f.unread}</span>` : ''}<button class="outline-btn nl-remove" data-remove="${E(f.id)}" title="Freund entfernen" aria-label="Freund entfernen">✕</button></article>`).join('') : '<div class="empty">Noch keine Freunde. Suche unten nach Spielern und sende eine Anfrage.</div>';
  }
  function paintRequests() {
    const box = $('#nlRequests'); if (!box) return;
    const { incoming, outgoing } = NL.social;
    box.hidden = !incoming.length && !outgoing.length;
    box.innerHTML = `<div class="section-head compact"><h3>REQUESTS</h3><span class="count-pill">${incoming.length + outgoing.length}</span></div>` +
      incoming.map(r => `<article class="person-card">${miniAvatar(r.user)}<div class="person-meta"><strong>${E(r.user.username)}</strong><small>möchte dein Freund sein</small></div><button class="outline-btn" data-accept="${E(r.id)}">Accept</button><button class="outline-btn" data-decline="${E(r.id)}">✕</button></article>`).join('') +
      outgoing.map(r => `<article class="person-card">${miniAvatar(r.user)}<div class="person-meta"><strong>${E(r.user.username)}</strong><small>Anfrage gesendet</small></div><button class="outline-btn" data-cancel="${E(r.id)}">Zurückziehen</button></article>`).join('');
  }
  function relationButton(u) {
    if (u.relation === 'friend') return `<span class="small-state">FREUND</span><button class="outline-btn" data-chat="${E(u.id)}">Chat</button>`;
    if (u.relation === 'outgoing') return '<span class="small-state">ANGEFRAGT</span>';
    if (u.relation === 'incoming') return `<button class="outline-btn" data-addfriend="${E(u.id)}">Annehmen</button>`;
    return `<button class="outline-btn" data-addfriend="${E(u.id)}">＋ Add</button>`;
  }
  async function runSearch() {
    const q = ($('#nlPlayerSearch')?.value || '').trim(), box = $('#nlPlayerResults'); if (!box) return;
    const seq = ++NL.searchSeq;
    try {
      const r = await api('GET', '/api/users/search?q=' + encodeURIComponent(q));
      if (seq !== NL.searchSeq || !$('#nlPlayerResults')) return;
      box.innerHTML = r.users.length ? r.users.map(u => `<article class="person-card" data-uid="${E(u.id)}">${miniAvatar(u)}<div class="person-meta"><strong>${E(u.username)}</strong><small>${u.online ? '<span class="nl-dot"></span>Online' : E(lastSeenText(u.lastSeen))}</small></div>${relationButton(u)}</article>`).join('') : `<div class="empty">${q ? 'Keine Spieler gefunden.' : 'Noch keine anderen Spieler registriert – lade Freunde ein!'}</div>`;
    } catch (e) { if (!e.network) box.innerHTML = `<div class="empty">${E(e.message)}</div>`; }
  }
  function paintDmHead() {
    const head = $('#nlDmHead'); if (!head) return;
    const f = friendById(NL.active.dm);
    const form = $('#nlDmForm'); if (form) form.hidden = !f;
    head.innerHTML = f ? `${miniAvatar(f)}<div><strong>${E(f.username)}</strong><small>${f.online ? '<span class="nl-dot"></span>Online' : E(lastSeenText(f.lastSeen))}</small></div>` : '<div><strong>Chat</strong><small>Wähle einen Freund aus der Liste</small></div>';
  }
  function paintDm() {
    const box = $('#nlDmMsgs'); if (!box) return;
    const f = friendById(NL.active.dm);
    if (!f) { box.innerHTML = '<div class="empty">Wähle links einen Freund, um zu chatten.</div>'; return; }
    paintMsgs(box, NL.msgs[keyDm(f.id)] || [], user().id, 'Noch keine Nachrichten – sag Hallo! 👋');
  }
  async function openDm(id) {
    NL.active.dm = id;
    const f = friendById(id); if (f) f.unread = 0;
    paintFriendList(); paintDmHead(); const box = $('#nlDmMsgs'); if (box) delete box.dataset.painted;
    await loadDm(id); paintBadges();
    api('POST', '/api/dm/' + id + '/read', {}).catch(() => {});
    $('#nlDmInput')?.focus();
  }
  function initFriends() {
    paintFriendList(); paintRequests(); paintDmHead(); paintDm(); runSearch();
    loadSocial().then(() => { if (NL.active.dm && !friendById(NL.active.dm)) NL.active.dm = null; paintDmHead(); });
    if (NL.active.dm) openDm(NL.active.dm);
    let t; $('#nlPlayerSearch').addEventListener('input', () => { clearTimeout(t); t = setTimeout(runSearch, 250); });
    $('.nl-layout').addEventListener('click', async e => {
      const rm = e.target.closest('[data-remove]'), ch = e.target.closest('[data-chat]'), ad = e.target.closest('[data-addfriend]'), ac = e.target.closest('[data-accept]'), dc = e.target.closest('[data-decline]'), ca = e.target.closest('[data-cancel]');
      try {
        if (rm) { e.stopPropagation(); if (confirm('Freund wirklich entfernen?')) { await api('POST', '/api/friends/remove', { userId: rm.dataset.remove }); if (NL.active.dm === rm.dataset.remove) NL.active.dm = null; await loadSocial(); paintDm(); runSearch(); } }
        else if (ad) { const r = await api('POST', '/api/friends/request', { userId: ad.dataset.addfriend }); toast(r.relation === 'friend' ? 'Ihr seid jetzt Freunde!' : 'Freundschaftsanfrage gesendet.'); await loadSocial(); runSearch(); }
        else if (ac) { await api('POST', '/api/friends/respond', { requestId: ac.dataset.accept, accept: true }); toast('Freundschaftsanfrage angenommen.'); await loadSocial(); runSearch(); }
        else if (dc) { await api('POST', '/api/friends/respond', { requestId: dc.dataset.decline, accept: false }); await loadSocial(); runSearch(); }
        else if (ca) { await api('POST', '/api/friends/cancel', { requestId: ca.dataset.cancel }); await loadSocial(); runSearch(); }
        else if (ch) { openDm(ch.dataset.chat); }
      } catch (ex) { toast(ex.message); }
    });
    $('#nlFriendList').addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.dataset.chat) { e.preventDefault(); openDm(e.target.dataset.chat); } });
    $('#nlDmForm').addEventListener('submit', async e => {
      e.preventDefault();
      const input = $('#nlDmInput'), text = input.value.trim(), id = NL.active.dm; if (!text || !id) return;
      input.value = ''; input.focus();
      try { const r = await api('POST', '/api/dm/' + id, { text }); pushMsg(keyDm(id), r.message); paintDm(); }
      catch (ex) { input.value = text; toast(ex.message); }
    });
  }

  // ---------- community page ----------
  community = function () {
    return `<h1 class="page-title">Community</h1><p class="sub">Join groups, chat live and find your squad.</p><div class="nl-layout"><div class="nl-col"><section class="content-card"><div class="section-head compact"><h3>CHAT ROOMS</h3></div><div id="nlRoomList"></div></section><section class="content-card"><div class="section-head compact"><h3>DISCOVER GROUPS</h3><span class="count-pill" id="nlGroupCount"></span></div><div class="group-list" id="nlGroupList"></div></section><section class="content-card"><h3>CREATE A GROUP</h3><form id="nlGroupForm" class="form-grid"><div class="field"><label for="nlGName">GROUP NAME</label><input id="nlGName" maxlength="32" minlength="3" placeholder="e.g. Looking for a duo" required></div><div class="field"><label for="nlGGame">GAME</label><input id="nlGGame" maxlength="32" placeholder="e.g. ARC Raiders" required></div><div class="field full"><label for="nlGDesc">DESCRIPTION</label><input id="nlGDesc" maxlength="100" placeholder="Was sucht ihr?"></div><div class="field full"><button class="primary">Create group</button></div></form></section></div><section class="content-card nl-chat" id="nlRoomPanel"><div class="nl-chat-head" id="nlRoomHead"></div><div class="nl-msgs" id="nlRoomMsgs" aria-live="polite"></div><form class="chat-compose" id="nlRoomForm"><input id="nlRoomInput" maxlength="300" placeholder="Nachricht schreiben…" autocomplete="off"><button class="primary">Senden</button></form></section></div>`;
  };
  const roomTitle = r => r === 'lobby' ? 'Lobby' : (NL.groups.find(g => 'group:' + g.id === r)?.name || 'Gruppe');
  function paintRoomList() {
    const box = $('#nlRoomList'); if (!box) return;
    const mine = NL.groups.filter(g => g.joined);
    const row = (room, name, sub) => `<article class="person-card nl-person ${NL.active.room === room ? 'active' : ''}" data-room="${E(room)}" tabindex="0" role="button"><div class="group-symbol">${E([...name][0] || '#')}</div><div class="person-meta"><strong>${E(name)}</strong><small>${E(sub)}</small></div></article>`;
    box.innerHTML = row('lobby', 'Lobby', 'Für alle Spieler') + mine.map(g => row('group:' + g.id, g.name, g.game + ' · ' + g.members + ' Mitglieder')).join('');
  }
  function paintGroups() {
    const box = $('#nlGroupList'); if (!box) return;
    $('#nlGroupCount').textContent = NL.groups.length + ' GROUPS';
    box.innerHTML = NL.groups.map(g => `<article class="group-card"><div class="group-symbol">${E([...g.name][0] || '#')}</div><div class="group-meta"><strong>${E(g.name)}</strong><small>${E(g.game)} · ${g.members} ${g.members === 1 ? 'Mitglied' : 'Mitglieder'}</small><p>${E(g.desc || '')}</p></div>${g.joined ? `<button class="outline-btn" data-leave="${E(g.id)}">Leave</button>` : `<button class="outline-btn" data-join="${E(g.id)}">Join</button>`}${g.mine && !g.system ? `<button class="outline-btn" data-delgroup="${E(g.id)}" title="Gruppe löschen">🗑</button>` : ''}</article>`).join('') || '<div class="empty">Noch keine Gruppen.</div>';
  }
  function paintRoom() {
    const head = $('#nlRoomHead'); if (!head) return;
    const g = NL.groups.find(x => 'group:' + x.id === NL.active.room);
    head.innerHTML = `<div class="group-symbol">${E([...roomTitle(NL.active.room)][0])}</div><div><strong>${E(roomTitle(NL.active.room))}</strong><small>${g ? E(g.game) + ' · ' + g.members + ' Mitglieder' : 'Alle Spieler von NexLevel'}</small></div>`;
    paintMsgs($('#nlRoomMsgs'), NL.msgs[keyRoom(NL.active.room)] || [], user().id, 'Noch keine Nachrichten – schreib die erste!');
  }
  function openRoom(room) { NL.active.room = room; const box = $('#nlRoomMsgs'); if (box) delete box.dataset.painted; paintRoomList(); paintRoom(); loadRoom(room); $('#nlRoomInput')?.focus(); }
  function initCommunity() {
    paintRoomList(); paintGroups(); paintRoom(); loadGroups().then(() => { if (!NL.groups.some(g => 'group:' + g.id === NL.active.room) && NL.active.room !== 'lobby') NL.active.room = 'lobby'; paintRoomList(); paintRoom(); }); loadRoom(NL.active.room);
    $('.nl-layout').addEventListener('click', async e => {
      const rm = e.target.closest('[data-room]'), jn = e.target.closest('[data-join]'), lv = e.target.closest('[data-leave]'), dg = e.target.closest('[data-delgroup]');
      try {
        if (rm) openRoom(rm.dataset.room);
        else if (jn) { await api('POST', '/api/groups/' + jn.dataset.join + '/join', {}); await loadGroups(); openRoom('group:' + jn.dataset.join); toast('You joined the group.'); }
        else if (lv) { await api('POST', '/api/groups/' + lv.dataset.leave + '/leave', {}); if (NL.active.room === 'group:' + lv.dataset.leave) NL.active.room = 'lobby'; await loadGroups(); paintRoom(); toast('Gruppe verlassen.'); }
        else if (dg) { if (confirm('Gruppe wirklich löschen?')) { await api('DELETE', '/api/groups/' + dg.dataset.delgroup); if (NL.active.room === 'group:' + dg.dataset.delgroup) NL.active.room = 'lobby'; await loadGroups(); paintRoom(); } }
      } catch (ex) { toast(ex.message); }
    });
    $('#nlRoomList').addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.dataset.room) { e.preventDefault(); openRoom(e.target.dataset.room); } });
    $('#nlGroupForm').addEventListener('submit', async e => {
      e.preventDefault();
      try { const r = await api('POST', '/api/groups', { name: $('#nlGName').value, game: $('#nlGGame').value, desc: $('#nlGDesc').value }); e.target.reset(); await loadGroups(); openRoom('group:' + r.group.id); toast('Your group has been created.'); }
      catch (ex) { toast(ex.message); }
    });
    $('#nlRoomForm').addEventListener('submit', async e => {
      e.preventDefault();
      const input = $('#nlRoomInput'), text = input.value.trim(), room = NL.active.room; if (!text) return;
      input.value = ''; input.focus();
      try { const r = await api('POST', '/api/rooms/' + encodeURIComponent(room) + '/messages', { text }); pushMsg(keyRoom(room), r.message); paintRoom(); }
      catch (ex) { input.value = text; toast(ex.message); }
    });
  }

  // ---------- games ----------
  function gameCardHTML(g, legacy) {
    const attr = legacy ? 'data-open-game' : 'data-nl-game';
    return `<article class="game-card" role="button" tabindex="0" ${attr}="${E(g.name)}"><span class="game-tag">${E(g.tag)}</span><div class="game-logo-wrap"><img class="game-logo" src="${E(g.img)}" alt="${E(g.name)} logo" loading="lazy" onerror="this.closest('.game-logo-wrap').classList.add('logo-missing')"></div><div class="game-card-copy"><h4>${E(g.name)}</h4><p>${E(g.genre)}</p></div></article>`;
  }
  gameCard = g => gameCardHTML(g, true);
  const GAME_FILTERS = [['all', 'Alle'], ['hype', 'New & Hyped'], ['shooter', 'Shooter'], ['action', 'Action & Adventure'], ['survival', 'Survival & Co-op'], ['f2p', 'Free to Play'], ['sports', 'Sports & Racing']];
  let gameFilter = 'all';
  const allGames = () => [...games, ...(state.customGames || [])];
  function filteredGames() {
    const q = ($('#nlGameSearch')?.value || '').trim().toLowerCase();
    return allGames().filter(g => (gameFilter === 'all' || (gameFilter === 'hype' ? g.hype : (g.cats || []).includes(gameFilter))) && (g.name + ' ' + g.genre + ' ' + g.tag).toLowerCase().includes(q));
  }
  gamesPage = function () {
    return `<h1 class="page-title">Your Games</h1><p class="sub">Discover new and hyped games and jump into their community chat.</p><div class="content-card"><div class="field"><label for="nlGameSearch">SEARCH GAMES</label><input id="nlGameSearch" placeholder="Search for a game…" autocomplete="off"></div><div class="nl-chips" id="nlGameChips">${GAME_FILTERS.map(([k, l]) => `<button type="button" class="nl-chip ${k === gameFilter ? 'on' : ''}" data-filter="${k}">${l}</button>`).join('')}</div></div><section class="game-grid" id="nlGameGrid"></section><p class="settings-note" style="margin-top:15px">Stand: 3. Dezember 2026 – Auswahl nach aktuellen Steam-/Konsolen-Charts, Neuerscheinungen und den Nominierungen der Game Awards 2026. Live-Spielerzahlen sind nicht angebunden. Logos sind eigene NexLevel-Motive; Marken gehören ihren Inhabern.</p>`;
  };
  function paintGames() { const g = $('#nlGameGrid'); if (g) g.innerHTML = filteredGames().map(x => gameCardHTML(x, false)).join('') || '<div class="empty">No games found.</div>'; }
  function initGames() {
    paintGames();
    $('#nlGameSearch').addEventListener('input', paintGames);
    $('#nlGameChips').addEventListener('click', e => { const b = e.target.closest('[data-filter]'); if (!b) return; gameFilter = b.dataset.filter; $$('.nl-chip').forEach(c => c.classList.toggle('on', c === b)); paintGames(); });
    const grid = $('#nlGameGrid');
    grid.addEventListener('click', e => { const c = e.target.closest('[data-nl-game]'); if (c) nlOpenGame(c.dataset.nlGame); });
    grid.addEventListener('keydown', e => { const c = e.target.closest('[data-nl-game]'); if (c && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); nlOpenGame(c.dataset.nlGame); } });
  }
  const slugOf = g => g.slug || String(g.name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'game';
  function paintGameRoom() { const box = $('#nlGameMsgs'); if (box && NL.gameRoom) paintMsgs(box, NL.msgs[keyRoom(NL.gameRoom)] || [], user().id, 'Noch keine Nachrichten – starte die Unterhaltung!'); }
  async function loadRoomInto(room) { try { NL.msgs[keyRoom(room)] = (await api('GET', '/api/rooms/' + encodeURIComponent(room) + '/messages')).messages; paintGameRoom(); } catch {} }
  window.nlOpenGame = function (name) {
    const g = allGames().find(x => x.name === name); if (!g) return;
    $('.game-modal-backdrop')?.remove();
    const room = 'game:' + slugOf(g), grp = NL.groups.find(x => x.game.toLowerCase() === g.name.toLowerCase());
    const modal = document.createElement('div'); modal.className = 'game-modal-backdrop';
    modal.innerHTML = `<section class="game-modal" role="dialog" aria-modal="true" aria-label="${E(g.name)}"><button class="ghost-btn modal-close" type="button">Close ✕</button><div class="nl-game-head"><img src="${E(g.img)}" alt="${E(g.name)} logo"><div><h2>${E(g.name)}</h2><p>${E(g.genre)} · <span class="game-tag-inline">${E(g.tag)}</span></p>${grp ? `<button class="outline-btn" id="nlGameGroup">${grp.joined ? 'Zur Gruppe' : 'Gruppe beitreten'}</button>` : ''}</div></div><h3>Game chat · live</h3><div class="nl-msgs nl-msgs-small" id="nlGameMsgs"></div><form class="chat-compose" id="nlGameForm"><input id="nlGameInput" maxlength="300" placeholder="Nachricht schreiben…" autocomplete="off" required><button class="primary">Send</button></form></section>`;
    document.body.append(modal);
    NL.gameRoom = room;
    const close = () => { modal.remove(); NL.gameRoom = null; document.removeEventListener('keydown', esc2); };
    const esc2 = e => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', esc2);
    modal.addEventListener('click', e => { if (e.target === modal) close(); });
    $('.modal-close', modal).onclick = close;
    $('#nlGameGroup', modal)?.addEventListener('click', async () => { try { if (!grp.joined) await api('POST', '/api/groups/' + grp.id + '/join', {}); await loadGroups(); NL.active.room = 'group:' + grp.id; close(); page = 'community'; render(); } catch (ex) { toast(ex.message); } });
    paintGameRoom(); loadRoomInto(room); $('#nlGameInput', modal).focus();
    $('#nlGameForm', modal).onsubmit = async e => {
      e.preventDefault();
      const input = $('#nlGameInput', modal), text = input.value.trim(); if (!text) return; input.value = '';
      try { const r = await api('POST', '/api/rooms/' + encodeURIComponent(room) + '/messages', { text }); pushMsg(keyRoom(room), r.message); paintGameRoom(); } catch (ex) { input.value = text; toast(ex.message); }
    };
  };

  // ---------- clans + leaderboard (server-backed) ----------
  async function refreshClans() {
    NL.clansAt = Date.now();
    try {
      const [c, l] = await Promise.all([api('GET', '/api/clans'), api('GET', '/api/leaderboard')]);
      NL.clans = c.clans; NL.clanMine = c.mine; NL.players = l.players;
      l.players.forEach(p => { try { localStorage.setItem(profileMetricKey('profile_likes', p.id), String(p.likes || 0)); } catch {} });
    } catch { return false; }
    return true;
  }
  const baseClansPage = clansPage;
  clansPage = function () {
    const real = state.users, me = user(), realClans = state.clans;
    const stubs = NL.players.filter(p => p.id !== me.id).map(p => ({ id: p.id, username: p.username, displayName: p.displayName, tokens: p.tokens, level: p.level, xp: p.xp, avatar: p.avatar, avatarShape: p.avatarShape, _remote: true }));
    state.users = [me, ...stubs]; state.clans = NL.clans.map(c => ({ ...c })); me.clanId = NL.clanMine || '';
    try { return baseClansPage(); } finally { state.users = real; state.clans = realClans; }
  };
  function initClans() {
    const rebuild = async () => { await refreshClans(); if (page === 'clans') render(); };
    if (Date.now() - NL.clansAt > 5000) rebuild();
    const fresh = id => { const el = document.getElementById(id); if (!el) return null; const c = el.cloneNode(true); el.replaceWith(c); return c; };
    const act = fn => async e => { e.preventDefault(); try { await fn(e); await rebuild(); } catch (ex) { toast(ex.message); } };
    const val = id => document.getElementById(id)?.value || '';
    fresh('createClanForm')?.addEventListener('submit', act(async () => { await api('POST', '/api/clans', { name: val('newClanName'), icon: val('newClanIcon'), color: val('newClanColor'), description: val('newClanDesc') }); toast('Clan erstellt!'); }));
    fresh('clanEditForm')?.addEventListener('submit', act(async () => { await api('PUT', '/api/clans/' + NL.clanMine, { name: val('editClanName'), icon: val('editClanIcon'), color: val('editClanColor'), description: val('editClanDesc') }); toast('Clan gespeichert.'); }));
    fresh('leaveClan')?.addEventListener('click', act(async () => { if (!confirm('Clan wirklich verlassen?')) return; await api('POST', '/api/clans/leave', {}); }));
    $$('[data-join-clan]').forEach(b => { const c = b.cloneNode(true); b.replaceWith(c); c.addEventListener('click', act(async () => { await api('POST', '/api/clans/' + c.dataset.joinClan + '/join', {}); toast('Clan beigetreten!'); })); });
  }

  // ---------- settings ----------
  const baseSettings = settings;
  settings = function () {
    let h = baseSettings();
    h = h.replace(/<p class="settings-note">This demo stores account data[\s\S]*?<\/p>/, '<p class="settings-note">Dein Konto, deine Freunde und dein Profil liegen auf dem NexLevel-Server und sind auf jedem Gerät verfügbar.</p>')
      .replace('Export demo data', 'Daten exportieren').replace('Delete demo account', 'Konto endgültig löschen')
      .replace(/<section class="content-card"><h3>ACCOUNT RECOVERY<\/h3>[\s\S]*?<\/section>/, '<section class="content-card"><h3>PASSWORT ÄNDERN</h3><form id="nlPwForm" class="form-grid"><div class="field"><label for="nlOldPw">AKTUELLES PASSWORT</label><input id="nlOldPw" type="password" autocomplete="current-password" required></div><div class="field"><label for="nlNewPw">NEUES PASSWORT</label><input id="nlNewPw" type="password" minlength="8" autocomplete="new-password" required></div><div class="field full"><button class="primary">Passwort ändern</button></div></form><p class="settings-note">Passwort vergessen? Dafür ist ein E-Mail-Dienst nötig (siehe README) – melde dich beim Betreiber.</p></section>');
    const discordPanel = `<section class="content-card nl-discord-card"><div class="nl-settings-heading"><div><span class="nl-kicker">CONNECTED IDENTITY</span><h3>CONNECT YOUR DISCORD</h3><p>Verbinde Discord sicher über OAuth2. NexLevel erhält nur Zugriff auf deine Discord-Identität.</p></div><span class="nl-discord-mark">◉</span></div><div id="nlDiscordStatus" class="nl-discord-status"><span class="nl-status-dot"></span>Verbindungsstatus wird geprüft …</div><div class="nl-discord-actions"><button class="primary nl-liquid-btn" id="nlDiscordConnect" type="button">Discord verbinden</button><button class="outline-btn" id="nlDiscordUnlink" type="button" hidden>Verbindung trennen</button></div><p class="settings-note" id="nlDiscordHint">Wenn Discord noch nicht eingerichtet ist, muss der Betreiber die Discord OAuth2 Client-ID und das Secret in den Server-Umgebungsvariablen hinterlegen.</p></section>`;
    const accountPanel = `<section class="content-card nl-account-switcher"><div class="nl-settings-heading"><div><span class="nl-kicker">NEXLEVEL IDENTITY</span><h3>ACCOUNT SWITCHER</h3><p>Verknüpfe mehrere Konten auf diesem Gerät und wechsle jederzeit zwischen ihnen.</p></div><span class="nl-orbit-icon">✦</span></div><div id="nlSavedAccounts" class="nl-saved-accounts"></div><form id="nlAddAccountForm" class="nl-add-account"><div class="field"><label for="nlAddAccountEmail">WEITERES KONTO – E-MAIL</label><input id="nlAddAccountEmail" type="email" autocomplete="username" placeholder="name@example.com" required></div><div class="field"><label for="nlAddAccountPassword">PASSWORT</label><input id="nlAddAccountPassword" type="password" autocomplete="current-password" placeholder="Passwort des Kontos" required></div><button class="primary nl-liquid-btn" type="submit">＋ Konto hinzufügen</button></form><p class="settings-note">Aus Sicherheitsgründen werden keine Passwörter gespeichert. Beim Wechsel bestätigst du das Passwort des ausgewählten Kontos. Konten werden nur lokal auf diesem Gerät gemerkt.</p></section>`;
    h = h.replace('<h1 class="page-title">Settings</h1>', '<h1 class="page-title">Settings</h1>') .replace('<section class="content-card"><h3>ACCOUNT</h3>', discordPanel + accountPanel + '<section class="content-card"><h3>ACCOUNT</h3>');
    return h;
  };
  function initSettings() {
    const accountKey = 'nexlevel_linked_accounts_v1';
    const readAccounts = () => { try { return JSON.parse(localStorage.getItem(accountKey) || '[]').filter(x => x && x.email); } catch { return []; } };
    const writeAccounts = list => { try { localStorage.setItem(accountKey, JSON.stringify(list.slice(0, 8))); } catch {} };
    const rememberAccount = (account) => { if (!account?.email) return; const list = readAccounts().filter(x => x.email.toLowerCase() !== account.email.toLowerCase()); list.unshift({ email: account.email, username: account.username || account.email.split('@')[0], id: account.id }); writeAccounts(list); };
    rememberAccount(NL.me || user());
    const renderAccounts = () => {
      const host = $('#nlSavedAccounts'); if (!host) return;
      const list = readAccounts();
      host.innerHTML = list.length ? list.map((a, i) => `<div class="nl-account-row"><div class="nl-account-avatar">${E((a.username || a.email).slice(0,1).toUpperCase())}</div><div class="nl-account-copy"><strong>${E(a.username || 'NexLevel User')} ${a.id === state.current ? '<span class="nl-current-pill">AKTIV</span>' : ''}</strong><small>${E(a.email)}</small></div>${a.id === state.current ? '<span class="nl-active-check">✓</span>' : `<button class="outline-btn" type="button" data-switch-account="${E(a.email)}">Wechseln</button>`}<button class="nl-remove-account" type="button" data-remove-account="${E(a.email)}" aria-label="Konto aus Liste entfernen" title="Aus Liste entfernen">×</button></div>`).join('') : '<div class="empty">Noch keine weiteren Konten verknüpft.</div>';
      $$('[data-switch-account]', host).forEach(btn => btn.addEventListener('click', async () => {
        const email = btn.dataset.switchAccount; const password = prompt('Passwort für ' + email + ' eingeben:'); if (password === null || !password) return;
        btn.disabled = true;
        try { const me = await api('POST', '/api/auth/login', { email, password }); NL.me = me.user; NL.ready = true; const previous = state.current; state.current = me.user.id; state.users = state.users.filter(x => !x._remote); const remote = { ...me.user, ...me.profile, _remote: true }; state.users.unshift(remote); save(); await syncNow(); startRealtime(); render(); toast('Konto gewechselt: ' + me.user.username); }
        catch (ex) { toast(ex.message || 'Anmeldung fehlgeschlagen.'); btn.disabled = false; }
      }));
      $$('[data-remove-account]', host).forEach(btn => btn.addEventListener('click', () => { const email = btn.dataset.removeAccount; writeAccounts(readAccounts().filter(x => x.email.toLowerCase() !== email.toLowerCase())); renderAccounts(); toast('Konto aus der Wechsel-Liste entfernt.'); }));
    };
    renderAccounts();
    const discordStatus = $('#nlDiscordStatus'), discordConnect = $('#nlDiscordConnect'), discordUnlink = $('#nlDiscordUnlink'), discordHint = $('#nlDiscordHint');
    const refreshDiscordStatus = async () => {
      try {
        const status = await api('GET', '/api/discord/status');
        if (!status.configured) { discordStatus.innerHTML = '<span class="nl-status-dot is-off"></span>Discord ist auf diesem Server noch nicht eingerichtet.'; discordConnect.textContent = 'Discord nicht eingerichtet'; discordConnect.disabled = true; discordHint.textContent = 'Der Betreiber muss DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET und PUBLIC_URL setzen und die Redirect-URL im Discord Developer Portal eintragen.'; return; }
        if (status.connected) { const d = NL.me?.discord || user()?.discordConnection || {}; discordStatus.innerHTML = `<span class="nl-status-dot is-on"></span>Verbunden als <strong>${E(d.username || 'Discord User')}</strong>`; discordConnect.textContent = 'Discord erneut verbinden'; discordUnlink.hidden = false; discordHint.textContent = 'Deine Discord-Identität ist mit diesem NexLevel-Konto verknüpft.'; }
        else { discordStatus.innerHTML = '<span class="nl-status-dot is-off"></span>Nicht verbunden'; discordConnect.textContent = 'Discord verbinden'; discordUnlink.hidden = true; }
      } catch (ex) { discordStatus.textContent = ex.message || 'Status konnte nicht geladen werden.'; }
    };
    refreshDiscordStatus();
    discordConnect?.addEventListener('click', async () => { discordConnect.disabled = true; try { const r = await api('GET', '/api/discord/oauth/start'); location.assign(r.url); } catch (ex) { toast(ex.message || 'Discord konnte nicht gestartet werden.'); discordConnect.disabled = false; } });
    discordUnlink?.addEventListener('click', async () => { if (!confirm('Discord-Verbindung wirklich trennen?')) return; try { await api('POST', '/api/discord/unlink', {}); if (user()) { user().discordConnection = { connected: false }; user().discordOwnerVerified = false; } ownerSessionVerified = false; refreshDiscordStatus(); save(); toast('Discord-Verbindung getrennt.'); render(); } catch (ex) { toast(ex.message || 'Trennen fehlgeschlagen.'); } });
    $('#nlAddAccountForm')?.addEventListener('submit', async e => { e.preventDefault(); const email = $('#nlAddAccountEmail').value.trim().toLowerCase(), password = $('#nlAddAccountPassword').value; const submit = e.target.querySelector('button[type="submit"]'); submit.disabled = true;
      try { const me = await api('POST', '/api/auth/login', { email, password }); rememberAccount(me.user); NL.me = me.user; NL.ready = true; state.current = me.user.id; state.users = state.users.filter(x => !x._remote); state.users.unshift({ ...me.user, ...me.profile, _remote: true }); save(); await syncNow(); startRealtime(); render(); toast('Konto hinzugefügt und aktiviert.'); }
      catch (ex) { toast(ex.message || 'Konto konnte nicht hinzugefügt werden.'); submit.disabled = false; }
    });
    const del = document.getElementById('deleteData');
    if (del) { const c = del.cloneNode(true); del.replaceWith(c); c.addEventListener('click', async () => {
      const pw = prompt('Konto endgültig löschen? Gib zur Bestätigung dein Passwort ein:'); if (!pw) return;
      try { await api('DELETE', '/api/me', { password: pw }); const id = state.current; state.users = state.users.filter(x => x.id !== id); state.current = null; NL.ready = false; stopRealtime(); noSync++; try { baseSave(); } finally { noSync--; } authMode = 'register'; auth(); toast('Dein Konto wurde gelöscht.'); }
      catch (ex) { toast(ex.message); }
    }); }
    $('#nlPwForm')?.addEventListener('submit', async e => { e.preventDefault(); try { await api('POST', '/api/me/password', { oldPassword: $('#nlOldPw').value, newPassword: $('#nlNewPw').value }); e.target.reset(); toast('Passwort geändert.'); } catch (ex) { toast(ex.message); } });
  }

  // ---------- premium popup: not right at sign-up ----------
  const basePremiumAd = premiumAd;
  premiumAd = function () { const u = user(); if (!u || Date.now() - (u.created || 0) < 24 * 3600 * 1000) return ''; return basePremiumAd(); };

  // ---------- shared profiles (server) ----------
  const baseShare = shareProfile;
  shareProfile = function () { const url = baseShare(); if (url) { scheduleSync(); setTimeout(syncNow, 50); } return url; };
  const baseView = recordProfileView, baseLike = likeProfile, baseClick = recordProfileLinkClick;
  recordProfileView = function (name) { return window.__nlViews != null ? window.__nlViews : baseView(name); };
  likeProfile = function (id) { const ok = baseLike(id); if (ok) api('POST', '/api/share/' + encodeURIComponent(id) + '/like', {}).catch(() => {}); return ok; };
  recordProfileLinkClick = function (id) { baseClick(id); api('POST', '/api/share/' + encodeURIComponent(id) + '/click', {}).catch(() => {}); };
  async function prepareShare(id) {
    try {
      const r = await api('GET', '/api/share/' + encodeURIComponent(id));
      localStorage.setItem('nexlevel_shared_profile_' + id, JSON.stringify({ version: 2, userId: id, profile: r.profile, updatedAt: r.updatedAt }));
      localStorage.setItem(profileMetricKey('profile_likes', id), String(r.likes));
      localStorage.setItem(profileMetricKey('profile_link_clicks', id), String(r.clicks));
      const lk = profileMetricKey('profile_liked_by_' + viewerToken(), id);
      if (r.liked) localStorage.setItem(lk, '1'); else localStorage.removeItem(lk);
      const v = await api('POST', '/api/share/' + encodeURIComponent(id) + '/view', {});
      window.__nlViews = v.views;
    } catch (e) { if (e.status === 404) { try { localStorage.removeItem('nexlevel_shared_profile_' + id); } catch {} } }
  }

  // ---------- after-render hook ----------
  const baseRender = render;
  render = function () {
    baseRender();
    if (!NL.ready || !user() || !$('.shell')) return;
    paintBadges();
    if (page === 'friends') initFriends();
    else if (page === 'community') initCommunity();
    else if (page === 'games') initGames();
    else if (page === 'clans') initClans();
    else if (page === 'settings') initSettings();
  };

  // ---------- boot ----------
  function offlineScreen(msg) {
    document.getElementById('app').innerHTML = `<main style="min-height:100vh;display:grid;place-items:center;background:#080808;color:#f5f5f5;font:14px Arial;padding:24px;text-align:center"><section><h2>NexLevel ist gerade nicht erreichbar</h2><p style="color:#aab">${E(msg)}</p><p style="color:#aab">Bitte öffne NexLevel über die Webadresse des Servers (nicht als Datei) und prüfe deine Internetverbindung.</p><button onclick="location.reload()" style="padding:12px 18px;border:0;border-radius:10px;background:#8b5cf6;color:white;font-weight:bold">Neu laden</button></section></main>`;
  }
  window.nlBoot = async function () {
    const p = new URLSearchParams(location.search);
    try {
      if (p.has('share')) { await prepareShare(p.get('share')); render(); return; }
      if (p.has('p')) { render(); return; }
      try {
        const me = await api('GET', '/api/auth/me');
        if (!me.user) throw Object.assign(new Error('signed out'), { status: 401 });
        applyMe(me); NL.ready = true; startRealtime();
        const discordCallback = new URLSearchParams(location.search).get('discord') === 'connected';
        if (discordCallback) {
          try { const identity = await api('GET', '/api/discord/me'); await applyDiscordIdentity(identity, { notify: true }); history.replaceState({}, '', location.pathname); }
          catch (discordError) { toast(discordError.message || 'Discord-Verbindung konnte nicht bestätigt werden.'); }
        }
        await Promise.race([Promise.all([loadSocial(), loadGroups()]), new Promise(r => setTimeout(r, 1500))]);
      } catch (e) {
        if (e.network) { offlineScreen(e.message); return; }
        state.current = null; ownerSessionVerified = false;
      }
      render();
    } catch (error) { console.error('NexLevel startup failed:', error); offlineScreen(String(error && error.message || error)); }
  };
  window.addEventListener('online', () => { if (NL.ready) { startRealtime(); loadSocial(); } });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && NL.ready) { loadSocial(); if (NL.active.dm && page === 'friends') openDm(NL.active.dm); } });
  quiet(() => 0);
})();
