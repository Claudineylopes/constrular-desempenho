// Service worker simples: sempre busca a versão nova na internet; sem internet, mostra a última página guardada.
const C='constrular-v1';
self.addEventListener('install',e=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('fetch',e=>{const r=e.request;if(r.method!=='GET'||new URL(r.url).origin!==location.origin)return;
  e.respondWith(fetch(r).then(res=>{if(res.ok){const c=res.clone();caches.open(C).then(x=>x.put(r,c))}return res}).catch(()=>caches.match(r).then(m=>m||caches.match('./'))))});
// Notificação no celular: mostra só um aviso genérico (sem o conteúdo) e abre o sistema ao tocar.
self.addEventListener('push',e=>{let d={};try{d=e.data?e.data.json():{}}catch(_){}
  e.waitUntil(self.registration.showNotification(d.title||'Constrular',{body:d.body||'Você tem uma novidade do seu gerente.',icon:'icon-192.png',badge:'icon-192.png',tag:'novidade'}))});
self.addEventListener('notificationclick',e=>{e.notification.close();
  e.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(l=>{for(const c of l){if('focus' in c)return c.focus()}return clients.openWindow('./')}))});
