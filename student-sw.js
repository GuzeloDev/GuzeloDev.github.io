'use strict';

// Only anonymous, public, language-specific documents. No assets or API routes.
const origin = self.location.origin;
const bucket = 'guzelo-public-guide-v1';
const paths = ['/index.html','/index-ru.html','/support.html','/support-ru.html'];
const hour = 3600000;
const warming = new Map();
function page(url) {
  if (url === origin + '/') return paths[0];
  return paths.find(p => url === origin + p);
}
const clean = {credentials:'omit', mode:'same-origin', referrerPolicy:'no-referrer', redirect:'manual'};
const stamp = 'X-Guzelo-Saved';
async function saved(path, maxAge = 168*hour) {
  const cache = await caches.open(bucket);
  const res = await cache.match(origin + path);
  if (!res) return;
  const age = Date.now() - Number(res.headers.get(stamp));
  if (!(age >= 0 && age < 168*hour)) { await cache.delete(origin + path); return; }
  if (age < maxAge) return res;
}
async function store(path,url,res) {
  const h=res.headers;
  if (res.status!==200 || res.type!=='basic' || res.url!==url || res.redirected ||
      !/^text\/html(?:;|$)/i.test(h.get('content-type')||'') ||
      /private|no-store/i.test(h.get('cache-control')||'') || h.has('set-cookie') ||
      /cookie|authorization|\*/i.test(h.get('vary')||'') || h.has('content-range') ||
      Number(h.get('content-length'))>100000) return;
  const raw=await res.clone().arrayBuffer();
  if (!raw.byteLength || raw.byteLength>100000) return;
  let html=new TextDecoder('utf-8',{fatal:true}).decode(raw);
  if (!html.includes('<meta name="guzelo-lite" content="1">') ||
      !/<meta name="guzelo-revision" content="[0-9]+">/.test(html) ||
      !html.includes('<aside id="offline" hidden>') ||
      !html.includes(path.includes('-ru.')?'<html lang="ru"':'<html lang="zh-CN"') ||
      /<(?:form|input|textarea|iframe)\b/i.test(html)) return;
  html=html.replace('<aside id="offline" hidden>','<aside id="offline">')
    .replace(/<div class="news">[\s\S]*?<\/div>/g,'')
    .replace(/<div class="version">[\s\S]*?<\/div>/g,'')
    .replace(/<a [^>]*data-install="apple"[^>]*>[\s\S]*?<\/a>/g,'');
  if (/class="(?:news|version)"|data-install=|href="https:\/\/(?:testflight|apps)\.apple\.com\//i.test(html)) return;
  const reply = new Response(html, {headers:{'Content-Type':'text/html; charset=utf-8',
    'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
    [stamp]:String(Date.now())}});
  await (await caches.open(bucket)).put(origin+path,reply);
}
async function warm(path) {
  if (warming.has(path)) return warming.get(path);
  const job=(async()=>{
    if (await saved(path,6*hour)) return;
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),12000);
    try {
      const url=origin+path;
      const res=await fetch(url,{...clean,signal:controller.signal});
      await store(path,url,res);
    } finally { clearTimeout(timer); }
  })().catch(()=>{}).finally(()=>warming.delete(path));
  warming.set(path,job);
  return job;
}
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('message',e=>{
  if (e.data?.type!=='prime' || e.source?.type!=='window') return;
  const path=page(e.source.url);
  if(!path) return;
  const ru=path.includes('-ru.');
  e.waitUntil(Promise.all(paths.filter(p=>p.includes('-ru.')===ru).map(warm)));
});
async function navigate(url,path) {
  const fallback=await saved(path).catch(()=>undefined);
  const controller=new AbortController();
  const timer=fallback ? setTimeout(()=>controller.abort(),5000) : null;
  try {
    const res=await fetch(url,{...clean,cache:'no-store',signal:controller.signal});
    if (fallback && [502,503,504].includes(res.status)) return fallback;
    if (res.status!==200) return res;
    try { await store(path,url,res); }
    catch (e) { if (fallback && (controller.signal.aborted || e instanceof TypeError)) return fallback; }
    return res;
  } catch (e) {
    if (fallback) return fallback;
    throw e;
  } finally { clearTimeout(timer); }
}
self.addEventListener('fetch',e=>{
  const r=e.request;
  const path=page(r.url);
  if (!path || r.method!=='GET' || r.mode!=='navigate' || r.destination!=='document' ||
      r.headers.has('authorization') || r.headers.has('range') || r.headers.has('cookie')) return;
  e.respondWith(navigate(r.url,path));
});
