// Chegou · app da portaria (login, registrar encomenda com foto, aguardando retirada e baixa pelo número).
// Sem build: JavaScript puro servido como arquivo estático em chegou.k7.app.br/app/.
// Todo texto que vem da API entra na tela por textContent (nunca innerHTML).
(function () {
  'use strict';

  const SESSAO = 'chegou_sessao';
  const FOTO_MAX_LADO = 1600;
  const FOTO_QUALIDADE = 0.82;
  const ATUALIZAR_MS = 60 * 1000;
  const fuso = 'America/Sao_Paulo';

  const $ = (id) => document.getElementById(id);
  let sessao = lerSessao();
  let encomendas = [];
  let fotoBlob = null;
  let timerAtualizar = null;
  const fotosCache = new Map();

  // ---------- Sessão e API ----------
  function lerSessao() {
    try { return JSON.parse(localStorage.getItem(SESSAO)) || null; } catch { return null; }
  }
  function salvarSessao(s) {
    sessao = s;
    if (s) localStorage.setItem(SESSAO, JSON.stringify(s));
    else localStorage.removeItem(SESSAO);
  }

  class ErroApi extends Error {
    constructor(msg, status) { super(msg); this.status = status; }
  }

  async function api(caminho, { method = 'GET', json, form } = {}) {
    const headers = {};
    if (sessao?.token) headers.Authorization = `Bearer ${sessao.token}`;
    let body;
    if (json) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
    else if (form) body = form;
    let res;
    try {
      res = await fetch(`/api${caminho}`, { method, headers, body });
    } catch {
      throw new ErroApi('Sem conexão. Confira a internet e tente de novo.', 0);
    }
    let data = {};
    try { data = await res.json(); } catch { /* resposta sem JSON */ }
    if (res.status === 401 && sessao?.token && caminho !== '/auth/login') {
      sair('Sua sessão expirou. Entre de novo.');
      throw new ErroApi('Sessão expirada.', 401);
    }
    if (!res.ok || data.ok === false) throw new ErroApi(data.error || `Erro ${res.status}.`, res.status);
    return data;
  }

  // ---------- Utilidades de tela ----------
  function mostrarErro(el, msg) { el.textContent = msg; el.hidden = !msg; }

  let toastTimer;
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
  }

  function unidade(e) {
    return e.bloco ? `Apto ${e.apartamento} · Bloco ${e.bloco}` : `Apto ${e.apartamento}`;
  }

  function quando(iso) {
    const d = new Date(iso);
    const agora = new Date();
    const dia = (x) => x.toLocaleDateString('pt-BR', { timeZone: fuso });
    const hora = d.toLocaleTimeString('pt-BR', { timeZone: fuso, hour: '2-digit', minute: '2-digit' });
    if (dia(d) === dia(agora)) return `hoje às ${hora}`;
    const ontem = new Date(agora.getTime() - 86400000);
    if (dia(d) === dia(ontem)) return `ontem às ${hora}`;
    return `${d.toLocaleDateString('pt-BR', { timeZone: fuso, day: '2-digit', month: '2-digit' })} às ${hora}`;
  }

  function normalizarNumero(v) {
    const so = String(v || '').toUpperCase().replace(/^ENC-?/, '').replace(/\D/g, '');
    return so ? `ENC-${so.padStart(4, '0')}` : '';
  }

  function el(tag, props = {}, ...filhos) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v);
    }
    for (const f of filhos) if (f) n.append(f);
    return n;
  }

  // ---------- Navegação ----------
  function iniciar() {
    if (!sessao?.token) {
      $('tela-app').hidden = true;
      $('tela-login').hidden = false;
      pararAtualizacao();
      setTimeout(() => $('form-login').email.focus(), 0);
      return;
    }
    $('tela-login').hidden = true;
    $('tela-app').hidden = false;
    const u = sessao.usuario || {};
    $('usuario-nome').textContent = u.nome ? `${u.nome}${u.papel === 'admin' ? ' (admin)' : ''}` : '';
    abrirAba();
    carregarEncomendas();
    iniciarAtualizacao();
  }

  function abrirAba() {
    const aba = location.hash === '#portaria' ? 'portaria' : 'registrar';
    document.querySelectorAll('.abas a').forEach((a) => a.classList.toggle('ativa', a.dataset.aba === aba));
    $('aba-registrar').hidden = aba !== 'registrar';
    $('aba-portaria').hidden = aba !== 'portaria';
    if (aba === 'portaria') carregarEncomendas();
  }

  function sair(msg) {
    salvarSessao(null);
    fotosCache.forEach((url) => URL.revokeObjectURL(url));
    fotosCache.clear();
    encomendas = [];
    $('lista').replaceChildren();
    iniciar();
    if (msg) mostrarErro($('login-erro'), msg);
  }

  function iniciarAtualizacao() {
    pararAtualizacao();
    timerAtualizar = setInterval(() => {
      if (document.visibilityState === 'visible') carregarEncomendas();
    }, ATUALIZAR_MS);
  }
  function pararAtualizacao() { clearInterval(timerAtualizar); timerAtualizar = null; }

  // ---------- Login ----------
  $('form-login').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.currentTarget;
    const btn = f.querySelector('button[type=submit]');
    mostrarErro($('login-erro'), '');
    btn.disabled = true;
    try {
      const data = await api('/auth/login', { method: 'POST', json: { email: f.email.value.trim(), senha: f.senha.value } });
      salvarSessao({ token: data.token, usuario: data.usuario });
      f.senha.value = '';
      location.hash = '#registrar';
      iniciar();
    } catch (err) {
      mostrarErro($('login-erro'), err.message);
    } finally {
      btn.disabled = false;
    }
  });

  $('btn-sair').addEventListener('click', () => sair());
  window.addEventListener('hashchange', () => { if (sessao?.token) abrirAba(); });

  // ---------- Registrar encomenda ----------
  async function reduzirFoto(file) {
    // Reduz para no máximo 1600px e JPEG: fica bem abaixo dos 5 MB que a Meta aceita e sobe rápido no 4G.
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      const escala = Math.min(1, FOTO_MAX_LADO / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * escala);
      c.height = Math.round(bmp.height * escala);
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; // PNG com transparência não fica preto no JPEG
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(bmp, 0, 0, c.width, c.height);
      bmp.close?.();
      const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', FOTO_QUALIDADE));
      return blob || file;
    } catch {
      return file;
    }
  }

  $('foto-input').addEventListener('change', async (ev) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    mostrarErro($('encomenda-erro'), '');
    fotoBlob = await reduzirFoto(file);
    const prev = $('foto-preview');
    if (prev.src) URL.revokeObjectURL(prev.src);
    prev.src = URL.createObjectURL(fotoBlob);
    prev.hidden = false;
    $('foto-vazia').hidden = true;
    $('foto-campo').classList.add('com-foto');
    $('btn-trocar-foto').hidden = false;
    if (!$('apartamento').value) $('apartamento').focus();
  });
  $('btn-trocar-foto').addEventListener('click', () => $('foto-input').click());

  // Mostra quem vai receber o aviso, para o porteiro conferir o apartamento antes de enviar.
  let destinosTimer;
  let destinosSeq = 0;
  function atualizarDestinos() {
    clearTimeout(destinosTimer);
    destinosTimer = setTimeout(async () => {
      const apto = $('apartamento').value.trim();
      const bloco = $('bloco').value.trim();
      const out = $('destinos');
      if (!apto) { out.hidden = true; return; }
      const seq = ++destinosSeq;
      try {
        const q = new URLSearchParams({ apartamento: apto });
        const { moradores } = await api(`/moradores?${q}`);
        if (seq !== destinosSeq) return;
        const daUnidade = moradores.filter((m) => (m.bloco || '').toLowerCase() === bloco.toLowerCase());
        const recebem = daUnidade.filter((m) => m.optin_status !== 'RECUSADO');
        out.classList.toggle('aviso', recebem.length === 0);
        if (recebem.length) {
          out.textContent = `Vai avisar no WhatsApp: ${recebem.map((m) => m.nome.split(' ')[0]).join(', ')}.`;
        } else if (daUnidade.length) {
          out.textContent = 'Os moradores desse apartamento pediram para não receber avisos. A encomenda fica registrada mesmo assim.';
        } else {
          const outrosBlocos = [...new Set(moradores.map((m) => m.bloco).filter(Boolean))];
          out.textContent = outrosBlocos.length && !bloco
            ? `Esse apartamento existe nos blocos ${outrosBlocos.join(', ')}. Informe o bloco.`
            : 'Nenhum morador cadastrado nesse apartamento. A encomenda fica registrada, mas ninguém recebe aviso.';
        }
        out.hidden = false;
      } catch {
        if (seq === destinosSeq) out.hidden = true;
      }
    }, 350);
  }
  $('apartamento').addEventListener('input', atualizarDestinos);
  $('bloco').addEventListener('input', atualizarDestinos);

  function limparFormulario() {
    const f = $('form-encomenda');
    f.reset();
    fotoBlob = null;
    const prev = $('foto-preview');
    if (prev.src) URL.revokeObjectURL(prev.src);
    prev.removeAttribute('src');
    prev.hidden = true;
    $('foto-vazia').hidden = false;
    $('foto-campo').classList.remove('com-foto');
    $('btn-trocar-foto').hidden = true;
    $('destinos').hidden = true;
    mostrarErro($('encomenda-erro'), '');
  }

  $('form-encomenda').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.currentTarget;
    const erro = $('encomenda-erro');
    if (!fotoBlob) return mostrarErro(erro, 'Tire a foto da encomenda.');
    if (!f.apartamento.value.trim()) { f.apartamento.focus(); return mostrarErro(erro, 'Informe o apartamento.'); }
    mostrarErro(erro, '');

    const form = new FormData();
    form.append('foto', fotoBlob, fotoBlob.type === 'image/png' ? 'encomenda.png' : 'encomenda.jpg');
    for (const campo of ['apartamento', 'bloco', 'remetente', 'destinatario']) {
      const v = f[campo].value.trim();
      if (v) form.append(campo, v);
    }
    const btn = $('btn-registrar');
    btn.disabled = true;
    btn.textContent = 'Enviando…';
    try {
      const { encomenda, avisos } = await api('/encomendas', { method: 'POST', form });
      mostrarResultado(encomenda, avisos || []);
      limparFormulario();
      carregarEncomendas();
    } catch (err) {
      mostrarErro(erro, err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Registrar e avisar';
    }
  });

  function mostrarResultado(encomenda, avisos) {
    $('resultado-numero').textContent = encomenda.numero;
    const enviados = avisos.filter((a) => a.ok).length;
    const falhas = avisos.length - enviados;
    let txt;
    if (!avisos.length) txt = `${unidade(encomenda)}. Ninguém foi avisado: não há morador cadastrado para receber.`;
    else if (!falhas) txt = `${unidade(encomenda)}. Aviso enviado no WhatsApp para ${enviados} ${enviados === 1 ? 'morador' : 'moradores'}.`;
    else txt = `${unidade(encomenda)}. ${enviados} aviso(s) enviado(s) e ${falhas} com falha. A encomenda está registrada.`;
    $('resultado-avisos').textContent = txt;
    $('form-encomenda').hidden = true;
    $('resultado').hidden = false;
    window.scrollTo(0, 0);
  }

  $('btn-outra').addEventListener('click', () => {
    $('resultado').hidden = true;
    $('form-encomenda').hidden = false;
    $('foto-input').click();
  });

  // ---------- Na portaria ----------
  async function carregarEncomendas() {
    if (!sessao?.token) return;
    try {
      const { encomendas: rows } = await api('/encomendas?status=AGUARDANDO&limit=500');
      encomendas = rows;
      const c = $('contador');
      c.textContent = String(rows.length);
      c.hidden = rows.length === 0;
      renderLista();
    } catch (err) {
      if (err.status !== 401 && !$('aba-portaria').hidden) toast(err.message);
    }
  }

  function renderLista() {
    const termo = $('busca').value.trim().toLowerCase();
    const filtradas = encomendas.filter((e) => {
      if (!termo) return true;
      return [e.numero, e.apartamento, e.bloco, e.morador_nome, e.destinatario, e.remetente]
        .some((v) => v && String(v).toLowerCase().includes(termo));
    });
    $('total-aguardando').textContent = encomendas.length ? `(${encomendas.length})` : '';
    $('lista-vazia').hidden = encomendas.length > 0;
    $('lista').replaceChildren(...filtradas.map(itemEncomenda));
  }

  function itemEncomenda(e) {
    const img = el('img', { alt: `Foto da ${e.numero}`, loading: 'lazy' });
    carregarFoto(e.id_encomenda).then((url) => { if (url) img.src = url; });
    const fotoBtn = el('button', { type: 'button', class: 'item-foto', 'aria-label': 'Ampliar foto', onclick: () => ampliar(e.id_encomenda) }, img);

    const nome = e.morador_nome || e.destinatario;
    const meta = [nome, e.remetente].filter(Boolean).join(' · ');
    const info = el('div', { class: 'item-info' },
      el('div', { class: 'item-num', text: e.numero }),
      el('div', { class: 'item-apto', text: unidade(e) }),
      meta ? el('div', { class: 'item-meta', text: meta }) : null,
      el('div', { class: 'item-meta', text: `Chegou ${quando(e.recebida_em)}` }),
      e.alerta === 'NAO_E_MINHA' ? el('span', { class: 'alerta', text: 'Morador avisou: não é minha' }) : null,
    );
    const btn = el('button', { type: 'button', class: 'btn btn-sec', text: 'Entregar', onclick: () => prepararRetirada(e) });
    return el('li', { class: 'item' }, fotoBtn, info, btn);
  }

  async function carregarFoto(id) {
    if (fotosCache.has(id)) return fotosCache.get(id);
    try {
      const res = await fetch(`/api/encomendas/${id}/foto`, { headers: { Authorization: `Bearer ${sessao.token}` } });
      if (!res.ok) return null;
      const url = URL.createObjectURL(await res.blob());
      fotosCache.set(id, url);
      return url;
    } catch {
      return null;
    }
  }

  async function ampliar(id) {
    const url = await carregarFoto(id);
    if (!url) return toast('Foto indisponível.');
    const fechar = () => { z.remove(); document.removeEventListener('keydown', esc); };
    const esc = (ev) => { if (ev.key === 'Escape') fechar(); };
    const z = el('div', { class: 'zoom', role: 'dialog', 'aria-label': 'Foto da encomenda', onclick: fechar }, el('img', { src: url, alt: 'Foto da encomenda' }));
    document.addEventListener('keydown', esc);
    document.body.append(z);
  }

  function prepararRetirada(e) {
    $('retirada-numero').value = e.numero.replace(/^ENC-/, '');
    mostrarErro($('retirada-erro'), '');
    $('retirada-ok').hidden = true;
    $('form-retirada').scrollIntoView({ behavior: 'smooth', block: 'start' });
    $('retirada-quem').focus({ preventScroll: true });
  }

  $('busca').addEventListener('input', renderLista);

  $('form-retirada').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.currentTarget;
    const erro = $('retirada-erro');
    const ok = $('retirada-ok');
    ok.hidden = true;
    const numero = normalizarNumero(f.numero.value);
    const quem = f.retirado_por.value.trim();
    if (!numero) { f.numero.focus(); return mostrarErro(erro, 'Informe o número da encomenda.'); }
    if (!quem) { f.retirado_por.focus(); return mostrarErro(erro, 'Informe quem retirou.'); }
    mostrarErro(erro, '');
    const btn = f.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      const { encomenda } = await api('/encomendas/retirada', { method: 'POST', json: { numero, retirado_por: quem } });
      f.reset();
      ok.textContent = `${encomenda.numero} entregue para ${quem} (${unidade(encomenda)}). O morador recebe a confirmação no WhatsApp.`;
      ok.hidden = false;
      carregarEncomendas();
    } catch (err) {
      mostrarErro(erro, err.status === 404
        ? `Não há encomenda ${numero} aguardando retirada. Confira o número com o morador.`
        : err.message);
    } finally {
      btn.disabled = false;
    }
  });

  iniciar();
})();
