// Chegou · service worker do app da portaria. Serve para o app abrir mesmo com a internet ruim ou fora do ar.
// - A internet vem sempre primeiro e confere com o servidor: depois de um deploy, abrir o app já traz a versão nova.
// - A cópia guardada só entra quando a internet falha ou demora mais que ESPERA_MS.
// - Só a "casca" é guardada (HTML, CSS, JS, fonte e imagens do próprio app). Nada de /api/: encomendas, moradores,
//   fotos e login nunca passam por aqui.
// A lista da casca sai do próprio index.html, então mudar o ?v= de um arquivo basta.
'use strict';

const CASCA = 'chegou-casca';
const INICIO = '/app/';
const ESPERA_MS = 3000;

const doServidor = (url) => fetch(url, { cache: 'no-cache' }); // sempre confere se mudou

/** Guarda o index.html e tudo o que ele usa, só se veio tudo: a cópia nunca mistura duas versões. */
async function guardarCasca(resposta) {
  const html = await resposta.clone().text();
  const urls = [...new Set([...html.matchAll(/(?:src|href)="(\/(?:app|img)\/[^"#]*\.[^"#]+)"/g)].map((m) => m[1]))];
  const arquivos = await Promise.all(urls.map(doServidor));
  if (arquivos.some((r) => !r.ok)) throw new Error('casca incompleta');
  const cache = await caches.open(CASCA);
  await Promise.all(urls.map((url, i) => cache.put(url, arquivos[i])));
  await cache.put(INICIO, resposta);
  const atuais = new Set([INICIO, ...urls].map((u) => new URL(u, self.location.origin).href));
  for (const req of await cache.keys()) if (!atuais.has(req.url)) await cache.delete(req);
}

/** Internet primeiro. rede: promessa da resposta; url: o que procurar na cópia guardada se ela falhar ou demorar. */
async function redeOuCopia(rede, url) {
  const copia = async () => (await caches.open(CASCA)).match(url);
  let timer;
  const demorou = new Promise((ok) => { timer = setTimeout(ok, ESPERA_MS); });
  try {
    const res = await Promise.race([rede, demorou]);
    if (res && res.status < 500) return res;
    return (await copia()) || await rede;
  } catch (err) {
    const guardada = await copia();
    if (guardada) return guardada;
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

self.addEventListener('install', (ev) => {
  self.skipWaiting();
  ev.waitUntil(doServidor(INICIO).then((res) => {
    if (!res.ok) throw new Error(`index ${res.status}`);
    return guardarCasca(res);
  }));
});

self.addEventListener('activate', (ev) => ev.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (ev) => {
  const url = new URL(ev.request.url);
  if (ev.request.method !== 'GET' || url.origin !== self.location.origin) return;

  if (ev.request.mode === 'navigate') {
    if (url.pathname !== INICIO) return;
    const rede = doServidor(INICIO);
    ev.respondWith(redeOuCopia(rede, INICIO));
    ev.waitUntil(rede.then((res) => (res.ok ? guardarCasca(res.clone()) : null)).catch(() => {}));
    return;
  }
  if (/^\/(app|img)\//.test(url.pathname)) ev.respondWith(redeOuCopia(doServidor(ev.request), ev.request.url));
});
