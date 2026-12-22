// Chegou · o /app/ como aplicativo no celular: instalação (Android e iPhone), aviso de versão nova e de falta de internet.
// O que fica guardado no aparelho está em sw.js.
(function () {
  'use strict';

  const { $, toast } = window.Chegou;
  const DISPENSADO = 'chegou_instalar_dispensado';
  const CONFERIR_MS = 15 * 60 * 1000;
  const INTERVALO_MIN_MS = 60 * 1000;

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/app/sw.js', { scope: '/app/', updateViaCache: 'none' })
      .catch((err) => console.warn('[PWA]', err.message)); // sem ele o app funciona igual, só não abre sem internet
  }

  // ---------- Instalar ----------
  // ChegouApp: o APK para Android (mobile/), que abre esta mesma página
  const instalado = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true
    || /ChegouApp\//.test(navigator.userAgent);
  // O iPad se apresenta como Mac: a diferença é a tela de toque.
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  const android = /Android/.test(navigator.userAgent);
  let convite = null; // o pedido de instalação do Chrome, quando ele oferece

  function mostrarConvites() {
    $('btn-instalar-login').hidden = instalado;
    $('instalar').hidden = instalado || Boolean(localStorage.getItem(DISPENSADO));
  }
  function dispensar() {
    localStorage.setItem(DISPENSADO, '1');
    mostrarConvites();
  }

  function abrirPassos() {
    $('passos-ios').hidden = android;
    $('passos-android').hidden = ios;
    if (!$('dlg-instalar').open) $('dlg-instalar').showModal();
  }

  async function instalar() {
    if (!convite) return abrirPassos();
    const pedido = convite;
    convite = null; // cada pedido só pode ser usado uma vez
    await pedido.prompt();
  }

  window.addEventListener('beforeinstallprompt', (ev) => { ev.preventDefault(); convite = ev; });
  window.addEventListener('appinstalled', () => {
    dispensar();
    if ($('dlg-instalar').open) $('dlg-instalar').close();
    toast('Pronto. O Chegou está na tela inicial do celular.');
  });
  $('btn-instalar-login').addEventListener('click', instalar);
  $('btn-instalar').addEventListener('click', instalar);
  $('btn-instalar-depois').addEventListener('click', dispensar);
  $('btn-fechar-instalar').addEventListener('click', () => $('dlg-instalar').close());
  mostrarConvites();
  // Link para mandar aos porteiros: /app/#instalar já abre o passo a passo
  if (location.hash === '#instalar' && !instalado) abrirPassos();

  // ---------- Versão nova ----------
  // O app instalado e a aba do computador ficam dias abertos. Nunca recarrega sozinho: a foto na tela se perderia.
  const versoes = (html) => [...html.matchAll(/(?:src|href)="(\/app\/[^"]+\?v=\d+)"/g)].map((m) => m[1]).sort().join();
  const aberta = () => [...document.querySelectorAll('script[src*="?v="], link[href*="?v="]')]
    .map((n) => n.getAttribute('src') || n.getAttribute('href')).sort().join();
  let conferidaEm = 0;

  async function conferirVersao() {
    if (document.visibilityState !== 'visible' || Date.now() - conferidaEm < INTERVALO_MIN_MS) return;
    conferidaEm = Date.now();
    try {
      const res = await fetch('/app/', { cache: 'no-cache' });
      const servidor = res.ok ? versoes(await res.text()) : '';
      if (servidor) $('faixa-versao').hidden = servidor === aberta();
    } catch { /* sem internet: confere na próxima */ }
  }
  document.addEventListener('visibilitychange', conferirVersao);
  setInterval(conferirVersao, CONFERIR_MS);
  document.addEventListener('DOMContentLoaded', conferirVersao); // antes disso os scripts seguintes ainda não estão na página
  $('btn-atualizar').addEventListener('click', () => location.reload());

  // ---------- Internet ----------
  const marcarInternet = () => { $('faixa-internet').hidden = navigator.onLine; };
  window.addEventListener('online', () => { marcarInternet(); conferirVersao(); });
  window.addEventListener('offline', marcarInternet);
  marcarInternet();
})();
