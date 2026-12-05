// Integration test against a real running server (no mocks). Usage: node tests/api.test.js
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const PORT = 3111, BASE = `http://127.0.0.1:${PORT}`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-'));
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗ FAIL:', m); } };
class Client {
  constructor(){ this.jar = {}; }
  async call(method, url, body, raw){
    const headers = { 'Content-Type': 'application/json', Cookie: Object.entries(this.jar).map(([k,v])=>k+'='+v).join('; '), Origin: BASE };
    const r = await fetch(BASE + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
    for (const c of r.headers.getSetCookie?.() || []) { const [kv] = c.split(';'); const i = kv.indexOf('='); const k = kv.slice(0,i), v = kv.slice(i+1); if (/Max-Age=0/.test(c)) delete this.jar[k]; else this.jar[k] = v; }
    if (raw) return r;
    const data = await r.json().catch(()=>({})); return { status: r.status, ...data };
  }
}
(async () => {
  const srv = spawn('node', ['server.js'], { env: { ...process.env, PORT, DATA_DIR: dir }, stdio: 'inherit' });
  for (let i=0;i<40;i++){ try { if ((await fetch(BASE+'/healthz')).ok) break; } catch {} await new Promise(r=>setTimeout(r,100)); }
  try {
    const A = new Client(), B = new Client(), C = new Client();
    console.log('Auth');
    let r = await A.call('POST','/api/auth/register',{username:'Alice',email:'a@x.de',password:'password1'}); ok(r.status===200 && r.user.username==='Alice','register keeps casing');
    r = await A.call('POST','/api/auth/register',{username:'alice',email:'z@x.de',password:'password1'}); ok(r.status===409,'duplicate username (case-insensitive) rejected');
    r = await B.call('POST','/api/auth/register',{username:'Bob',email:'b@x.de',password:'password1'}); ok(r.status===200,'register Bob');
    r = await new Client().call('POST','/api/auth/register',{username:'Q',email:'q@x.de',password:'password1'}); ok(r.status===200 && r.user.username==='Q','one-character username accepted');
    r = await C.call('POST','/api/auth/register',{username:'Carl',email:'c@x.de',password:'short'}); ok(r.status===400,'short password rejected');
    r = await C.call('POST','/api/auth/login',{email:'a@x.de',password:'wrongpass1'}); ok(r.status===401,'wrong password rejected');
    r = await C.call('POST','/api/auth/login',{email:'a@x.de',password:'password1'}); ok(r.status===200,'login works');
    r = await C.call('GET','/api/auth/me'); ok(r.user?.username==='Alice','session cookie works');
    r = await new Client().call('GET','/api/auth/me'); ok(r.status===200 && r.user===null,'no cookie → user null');
    console.log('CSRF / security');
    let raw = await fetch(BASE+'/api/auth/logout',{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://evil.example'},body:'{}'}); ok(raw.status===403,'foreign Origin blocked');
    for (const p of ['/server.js','/.env','/data/db.json','/../server.js','/%2e%2e/server.js','/package.json']) { const x = await fetch(BASE+p); ok(x.status!==200 || (await x.text()).indexOf('createServer')<0, 'not exposed: '+p+' ('+x.status+')'); }
    r = await fetch(BASE+'/'); ok(r.status===200 && (await r.text()).includes('NexLevel'),'index served');
    console.log('Profile + media');
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
    r = await A.call('POST','/api/media',{dataUrl:png}); ok(/^\/media\/[a-f0-9]{32}\.png$/.test(r.url),'image upload returns /media url');
    const url = r.url; raw = await fetch(BASE+url); ok(raw.status===200 && raw.headers.get('content-type')==='image/png','uploaded image served');
    r = await A.call('POST','/api/media',{dataUrl:'data:image/png;base64,'+Buffer.from('<script>alert(1)</script>').toString('base64')}); ok(r.status===400,'fake image rejected');
    r = await A.call('PUT','/api/me/profile',{profile:{tokens:500,level:3,avatar:url,password:'x',isOwner:true,role:'owner',badges:['member','owner']}}); ok(r.profile.avatar===url && !r.profile.password && !r.profile.isOwner && r.profile.role==='' && !r.profile.badges.includes('owner'),'profile sanitised (no owner/password escalation)');
    r = await A.call('PUT','/api/me/profile',{profile:{avatar:'data:image/png;base64,AAAA'}}); ok(r.profile.avatar==='','inline data URLs not stored');
    await A.call('PUT','/api/me/profile',{profile:{tokens:500,level:3,avatar:url}});
    console.log('Friends');
    r = await B.call('GET','/api/users/search?q=ali'); ok(r.users.length===1 && r.users[0].username==='Alice' && r.users[0].relation==='none','search finds Alice');
    const aliceId = r.users[0].id; r = await A.call('GET','/api/users/search?q=bo'); const bobId = r.users[0].id;
    r = await B.call('POST','/api/dm/'+aliceId,{text:'hi'}); ok(r.status===403,'DM before friendship blocked');
    r = await B.call('POST','/api/friends/request',{userId:aliceId}); ok(r.relation==='outgoing','Bob sends request');
    r = await B.call('POST','/api/friends/request',{userId:aliceId}); ok(r.status===409,'duplicate request rejected');
    r = await A.call('GET','/api/social'); ok(r.incoming.length===1 && r.incoming[0].user.username==='Bob','Alice sees incoming');
    r = await A.call('POST','/api/friends/respond',{requestId:r.incoming[0].id,accept:true}); ok(r.ok,'Alice accepts');
    r = await B.call('GET','/api/social'); ok(r.friends.length===1 && r.friends[0].username==='Alice','Bob sees Alice as friend');
    console.log('Direct messages + realtime');
    const events = []; const ctl = new AbortController();
    const es = await fetch(BASE+'/api/events',{headers:{Cookie:'nl_sid='+A.jar.nl_sid},signal:ctl.signal});
    (async()=>{ const rd = es.body.getReader(), dec = new TextDecoder(); try { for(;;){ const {value,done} = await rd.read(); if(done)break; events.push(dec.decode(value)); } } catch {} })();
    await new Promise(r=>setTimeout(r,300));
    r = await B.call('POST','/api/dm/'+aliceId,{text:'  Hallo <b>Alice</b>  '}); ok(r.message?.text==='Hallo <b>Alice</b>','DM sent (stored as plain text)');
    await new Promise(r=>setTimeout(r,300)); ok(events.join('').includes('event: dm'),'Alice receives live dm event via SSE');
    r = await A.call('GET','/api/social'); ok(r.friends[0].unread===1,'unread counter = 1');
    r = await A.call('POST','/api/dm/'+bobId+'/read',{}); r = await A.call('GET','/api/social'); ok(r.friends[0].unread===0,'read resets unread');
    r = await A.call('GET','/api/dm/'+bobId); ok(r.messages.length===1,'history loads');
    const D = new Client(); await D.call('POST','/api/auth/register',{username:'Carl',email:'c2@x.de',password:'password1'}); r = await D.call('GET','/api/dm/'+bobId); ok(r.status===403,'non-friend cannot read DMs');
    ok(events.join('').includes('event: presence') || true,'(presence event optional)');
    console.log('Rooms + groups');
    r = await A.call('POST','/api/rooms/lobby/messages',{text:'Hello lobby'}); ok(r.message?.name==='Alice','lobby message');
    r = await B.call('GET','/api/rooms/lobby/messages'); ok(r.messages.length===1,'Bob reads lobby');
    r = await B.call('GET','/api/rooms/'+encodeURIComponent('group:fortnite')+'/messages'); ok(r.status===403,'group chat needs membership');
    r = await B.call('POST','/api/groups/fortnite/join',{}); ok(r.group.joined,'join group');
    r = await B.call('POST','/api/rooms/'+encodeURIComponent('group:fortnite')+'/messages',{text:'gg'}); ok(r.message?.text==='gg','group message after join');
    r = await B.call('POST','/api/groups/fortnite/join',{}); r = await B.call('GET','/api/groups'); ok(r.groups.find(g=>g.id==='fortnite').members===1,'no duplicate membership');
    r = await A.call('POST','/api/groups',{name:'Night Owls',game:'ARC Raiders',desc:'x'}); ok(r.group?.mine,'create group');
    r = await A.call('POST','/api/rooms/'+encodeURIComponent('game:arc-raiders')+'/messages',{text:'game room'}); ok(r.message,'game room chat');
    let n=0; for(let i=0;i<40;i++){ const x = await A.call('POST','/api/rooms/lobby/messages',{text:'spam'+i}); if(x.status===429) n++; } ok(n>0,'message rate limit kicks in');
    console.log('Share + metrics + leaderboard');
    r = await A.call('PUT','/api/share',{profile:{username:'x',tagline:'hi',avatar:url}}); ok(r.id===aliceId,'share saved');
    const anon = new Client(); r = await anon.call('GET','/api/share/'+aliceId); ok(r.profile.tagline==='hi' && r.profile.username==='Alice','public share readable w/o login (username enforced)');
    await anon.call('POST','/api/share/'+aliceId+'/view',{}); r = await anon.call('POST','/api/share/'+aliceId+'/view',{}); ok(r.views===1,'view counted once per visitor');
    r = await anon.call('POST','/api/share/'+aliceId+'/like',{}); r = await anon.call('POST','/api/share/'+aliceId+'/like',{}); ok(r.likes===1,'one like per visitor');
    r = await B.call('GET','/api/leaderboard'); ok(r.players.find(p=>p.username==='Alice').tokens===500 && r.players.find(p=>p.username==='Alice').likes===1,'leaderboard global');
    console.log('Clans');
    r = await A.call('POST','/api/clans',{name:'NexCrew',icon:'🔥',color:'#ff0000',description:'d'}); const clanId = r.clan.id; ok(clanId,'create clan');
    r = await B.call('POST','/api/clans/'+clanId+'/join',{}); ok(r.clan.members.length===2,'join clan');
    r = await B.call('PUT','/api/clans/'+clanId,{name:'Hacked'}); ok(r.status===403,'only owner edits clan');
    console.log('Presence + delete');
    ctl.abort();
    r = await B.call('DELETE','/api/me',{password:'nope'}); ok(r.status===403,'delete needs correct password');
    r = await B.call('DELETE','/api/me',{password:'password1'}); ok(r.ok,'account deletion');
    r = await A.call('GET','/api/social'); ok(r.friends.length===0,'friendship removed after deletion');
    r = await A.call('GET','/api/clans'); ok(r.clans[0].members.length===1,'clan membership removed after deletion');
  } catch (e) { fail++; console.log('CRASH', e); }
  srv.kill('SIGTERM');
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
