// Chegou · app da portaria (login, registrar encomenda com foto, aguardando retirada, baixa e alertas).
// O celular registra tudo sozinho ou só tira a foto, que entra na fila e aparece no computador da portaria.
// Sem build: JavaScript puro servido como arquivo estático em chegou.k7.app.br/app/.
// Todo texto que vem da API entra na tela por textContent (nunca innerHTML).
(function () {
  'use strict';

  const SESSAO = 'chegou_sessao';
  const FOTO_MAX_LADO = 1600;
  const FOTO_QUALIDADE = 0.82;
  const ATUALIZAR_MS = 60 * 1000;
  const FILA_MS = 4 * 1000;
  const fuso = 'America/Sao_Paulo';

  const $ = (id) => document.getElementById(id);
  let sessao = lerSessao();
  let encomendas = [];
  let fotoBlob = null;
  let timerAtualizar = null;
  let timerFila = null;
  let fila = [];            // fotos do celular à espera de registro
  let fotoFila = null;      // id da foto da fila que está no formulário (null = foto tirada aqui)
  let enviando = false;
  let moradores = [];
  const celular = window.matchMedia('(max-width: 640px), (pointer: coarse)');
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
    carregarAlertas();
    iniciarAtualizacao();
  }

  function abrirAba() {
    const pedida = location.hash.slice(1);
    const aba = ['registrar', 'portaria', 'alertas'].includes(pedida) ? pedida : 'registrar';
    document.querySelectorAll('.abas a').forEach((a) => {
      a.classList.toggle('ativa', a.dataset.aba === aba);
      if (a.dataset.aba === aba) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
      $(`aba-${a.dataset.aba}`).hidden = a.dataset.aba !== aba;
    });
    if (aba === 'portaria') carregarEncomendas();
    if (aba === 'alertas') carregarAlertas();
    if (aba === 'registrar') { carregarFila(); carregarMoradores(); }
  }

  function sair(msg) {
    salvarSessao(null);
    fotosCache.forEach((url) => URL.revokeObjectURL(url));
    fotosCache.clear();
    encomendas = [];
    fila = [];
    moradores = [];
    limparFormulario();
    $('resultado').hidden = true;
    $('form-encomenda').hidden = false;
    $('form-retirada').reset();
    $('retirada-ok').hidden = true;
    for (const id of ['lista', 'lista-alertas', 'fila-lista']) $(id).replaceChildren();
    iniciar();
    if (msg) mostrarErro($('login-erro'), msg);
  }

  function iniciarAtualizacao() {
    pararAtualizacao();
    timerAtualizar = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      carregarEncomendas();
      carregarAlertas();
    }, ATUALIZAR_MS);
    timerFila = setInterval(() => {
      if (document.visibilityState === 'visible' && !$('aba-registrar').hidden) carregarFila();
    }, FILA_MS);
  }
  function pararAtualizacao() { clearInterval(timerAtualizar); clearInterval(timerFila); }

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
  const marcarAparelho = () => document.body.classList.toggle('celular', celular.matches);
  celular.addEventListener('change', marcarAparelho);
  marcarAparelho();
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
    const blob = await reduzirFoto(file);
    ev.target.value = ''; // permite escolher a mesma foto de novo
    usarFoto(blob, null);
  });
  $('btn-trocar-foto').addEventListener('click', () => $('foto-input').click());

  /** Põe a foto no formulário. idFila: foto que já está no servidor, mandada pelo celular. */
  function usarFoto(blob, idFila) {
    const prev = $('foto-preview');
    if (prev.src) URL.revokeObjectURL(prev.src);
    fotoBlob = blob;
    fotoFila = idFila;
    if (blob) prev.src = URL.createObjectURL(blob);
    else prev.removeAttribute('src');
    prev.hidden = !blob;
    $('foto-vazia').hidden = Boolean(blob);
    $('foto-campo').classList.toggle('com-foto', Boolean(blob));
    $('btn-trocar-foto').hidden = !blob || idFila !== null;
    $('btn-descartar-foto').hidden = idFila === null;
    $('mandar-computador').hidden = !blob || idFila !== null;
    marcarFila();
    lerEtiqueta();
  }

  // ---------- Leitura da etiqueta ----------
  const CAMPOS_LIDOS = ['apartamento', 'bloco', 'remetente', 'destinatario', 'transportadora', 'codigo_rastreio'];
  const digitados = new Set(); // o que o porteiro digitou nunca é trocado pela leitura
  let leituraSeq = 0;

  function mostrarLeitura(msg, classe = '') {
    const p = $('leitura');
    p.textContent = msg;
    p.className = `leitura ${classe}`;
    p.hidden = !msg;
  }

  /** Preenche só o que ainda não foi digitado. Sem valor, limpa o que veio da foto anterior. */
  function preencherLido(leitura) {
    const f = $('form-encomenda');
    // Apartamento e bloco andam juntos: se um foi digitado, a leitura não mexe no outro.
    const unidadeDigitada = digitados.has('apartamento') || digitados.has('bloco');
    let preencheu = false;
    for (const campo of CAMPOS_LIDOS) {
      if (digitados.has(campo) || (unidadeDigitada && (campo === 'apartamento' || campo === 'bloco'))) continue;
      const valor = leitura?.[campo] || '';
      f[campo].value = valor;
      f[campo].classList.toggle('lido', Boolean(valor));
      if (valor) preencheu = true;
    }
    atualizarDestinos();
    return preencheu;
  }

  async function lerEtiqueta() {
    const seq = ++leituraSeq;
    mostrarLeitura('');
    preencherLido(null);
    if (!fotoBlob) return;
    const form = new FormData();
    if (fotoFila !== null) form.append('id_foto', String(fotoFila));
    else form.append('foto', fotoBlob, fotoBlob.type === 'image/png' ? 'encomenda.png' : 'encomenda.jpg');
    mostrarLeitura('Lendo a etiqueta…', 'lendo');
    let r;
    try { r = await api('/etiquetas/ler', { method: 'POST', form }); } catch { r = { leitura: null, motivo: 'FALHOU' }; }
    if (seq !== leituraSeq) return; // a foto já é outra
    if (r.leitura) {
      const preencheu = preencherLido(r.leitura);
      if (r.aviso && !digitados.has('apartamento')) mostrarLeitura(r.aviso, 'aviso');
      else if (preencheu) mostrarLeitura('Preenchido pela etiqueta. Confira antes de registrar.', 'ok');
      else mostrarLeitura('');
    } else if (r.motivo === 'DESLIGADA') mostrarLeitura('');
    else if (r.motivo === 'LIMITE') mostrarLeitura('O limite de leituras de hoje acabou. Preencha à mão.', 'aviso');
    else mostrarLeitura('Não consegui ler a etiqueta. Preencha à mão ou tire outra foto.', 'aviso');
  }

  $('form-encomenda').addEventListener('input', (ev) => {
    if (!CAMPOS_LIDOS.includes(ev.target.name)) return;
    if (ev.target.value) digitados.add(ev.target.name);
    else digitados.delete(ev.target.name);
    ev.target.classList.remove('lido');
  });

  // ---------- Fotos do celular ----------
  $('btn-mandar').addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    if (!fotoBlob) return;
    const form = new FormData();
    form.append('foto', fotoBlob, fotoBlob.type === 'image/png' ? 'encomenda.png' : 'encomenda.jpg');
    btn.disabled = true;
    btn.textContent = 'Mandando…';
    mostrarErro($('encomenda-erro'), '');
    try {
      await api('/fotos', { method: 'POST', form });
      limparFormulario();
      window.scrollTo(0, 0);
      toast('Foto enviada. Ela já aparece no computador.');
      carregarFila();
    } catch (err) {
      toast(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Mandar para o computador';
    }
  });

  async function carregarFila() {
    if (!sessao?.token || enviando) return;
    let fotos;
    try { ({ fotos } = await api('/fotos')); } catch { return; } // tenta de novo na próxima rodada
    if (enviando || !sessao?.token) return;
    const mudou = fotos.map((f) => f.id_foto).join() !== fila.map((f) => f.id_foto).join();
    fila = fotos;
    if (mudou) renderFila();
    if (fotoFila !== null && !fila.some((f) => f.id_foto === fotoFila)) {
      limparFormulario(); // o que foi digitado era da foto que saiu, não da próxima
      toast('Essa foto já foi usada ou descartada em outra tela.');
    }
    await abrirPrimeiraDaFila();
  }

  /** No computador, a foto mais antiga já entra no formulário: o porteiro só preenche o apartamento. */
  async function abrirPrimeiraDaFila() {
    if (!celular.matches && !fotoBlob && fila.length) await escolherDaFila(fila[0].id_foto);
  }

  function renderFila() {
    $('fila').classList.toggle('so-computador', fila.length === 0);
    $('fila-vazia').hidden = fila.length > 0;
    $('fila-total').textContent = fila.length ? `(${fila.length})` : '';
    $('fila-lista').replaceChildren(...fila.map((f) => {
      const img = el('img', { alt: '' });
      carregarFoto(`/fotos/${f.id_foto}/imagem`).then((url) => { if (url) img.src = url; });
      const hora = quando(f.created_at);
      return el('li', {}, el('button', {
        type: 'button', 'data-id': f.id_foto, 'aria-label': `Usar foto tirada ${hora}`, onclick: () => escolherDaFila(f.id_foto),
      }, img, el('span', { text: hora.replace('hoje às ', '') })));
    }));
    marcarFila();
  }

  function marcarFila() {
    $('fila-lista').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.id) === fotoFila)));
  }

  let escolhaSeq = 0;
  async function escolherDaFila(id) {
    const seq = ++escolhaSeq;
    const url = await carregarFoto(`/fotos/${id}/imagem`);
    if (!url) return toast('Foto indisponível.');
    const blob = await (await fetch(url)).blob();
    if (seq !== escolhaSeq || enviando || !fila.some((f) => f.id_foto === id)) return;
    if (id === fotoFila) return;
    if (fotoBlob) limparFormulario(); // o que estava preenchido era da outra encomenda
    usarFoto(blob, id);
    if (celular.matches) window.scrollTo(0, 0);
  }

  $('btn-descartar-foto').addEventListener('click', async () => {
    const id = fotoFila;
    if (id === null || !window.confirm('Descartar esta foto? Ela não vai virar encomenda.')) return;
    try {
      await api(`/fotos/${id}`, { method: 'DELETE' });
      limparFormulario();
    } catch (err) {
      toast(err.message);
    }
    carregarFila();
  });

  // ---------- Busca de morador ----------
  const semAcento = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

  async function carregarMoradores() {
    try { ({ moradores } = await api('/moradores')); } catch { /* o apartamento ainda pode ser digitado */ }
  }

  let sugeridos = [];
  let sugestaoAtiva = 0;
  function renderSugestoes() {
    const termos = semAcento($('busca-morador').value).split(/\s+/).filter(Boolean);
    const ul = $('sugestoes');
    sugeridos = termos.length ? moradores.filter((m) => {
      const palavras = semAcento(`${m.nome} ${m.apartamento} ${m.bloco || ''}`).split(/\s+/);
      return termos.every((t) => palavras.some((p) => p.startsWith(t)));
    }).slice(0, 20) : [];
    sugestaoAtiva = Math.min(sugestaoAtiva, Math.max(0, sugeridos.length - 1));
    ul.hidden = !termos.length;
    $('busca-morador').setAttribute('aria-expanded', String(!ul.hidden));
    if (sugeridos.length) $('busca-morador').setAttribute('aria-activedescendant', `sugestao-${sugestaoAtiva}`);
    else $('busca-morador').removeAttribute('aria-activedescendant');
    ul.replaceChildren(...(sugeridos.length
      ? sugeridos.map((m, i) => el('li', {
        id: `sugestao-${i}`, role: 'option', 'aria-selected': String(i === sugestaoAtiva),
        onmousedown: (ev) => ev.preventDefault(), onclick: () => escolherMorador(m),
      }, el('span', { text: m.nome }), el('span', { text: unidade(m) })))
      : [el('li', { class: 'nada', text: 'Nenhum morador encontrado. Digite o apartamento abaixo.' })]));
  }

  function fecharSugestoes() {
    $('sugestoes').hidden = true;
    $('busca-morador').setAttribute('aria-expanded', 'false');
    $('busca-morador').removeAttribute('aria-activedescendant');
  }

  // O aviso vai para todos do apartamento; o nome escolhido fica como o da etiqueta.
  function escolherMorador(m) {
    const f = $('form-encomenda');
    f.apartamento.value = m.apartamento;
    f.bloco.value = m.bloco || '';
    if (!f.destinatario.value) f.destinatario.value = m.nome;
    ['apartamento', 'bloco'].forEach((c) => { digitados.add(c); f[c].classList.remove('lido'); });
    if ($('leitura').classList.contains('aviso')) mostrarLeitura('');
    $('busca-morador').value = '';
    fecharSugestoes();
    atualizarDestinos();
    f.remetente.focus();
  }

  $('busca-morador').addEventListener('input', () => { sugestaoAtiva = 0; renderSugestoes(); });
  $('busca-morador').addEventListener('blur', fecharSugestoes);
  $('busca-morador').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault(); // Enter aqui escolhe o morador, nunca envia o formulário
      if (!$('sugestoes').hidden && sugeridos[sugestaoAtiva]) escolherMorador(sugeridos[sugestaoAtiva]);
    } else if (ev.key === 'Escape') fecharSugestoes();
    else if ((ev.key === 'ArrowDown' || ev.key === 'ArrowUp') && sugeridos.length) {
      ev.preventDefault();
      sugestaoAtiva = (sugestaoAtiva + (ev.key === 'ArrowDown' ? 1 : -1) + sugeridos.length) % sugeridos.length;
      renderSugestoes();
      $(`sugestao-${sugestaoAtiva}`).scrollIntoView({ block: 'nearest' });
    }
  });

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
        const { moradores: doApto } = await api(`/moradores?${q}`);
        if (seq !== destinosSeq) return;
        const daUnidade = doApto.filter((m) => (m.bloco || '').toLowerCase() === bloco.toLowerCase());
        const recebem = daUnidade.filter((m) => m.optin_status !== 'RECUSADO');
        out.classList.toggle('aviso', recebem.length === 0);
        if (recebem.length) {
          out.textContent = `Vai avisar no WhatsApp: ${recebem.map((m) => m.nome.split(' ')[0]).join(', ')}.`;
        } else if (daUnidade.length) {
          out.textContent = 'Os moradores desse apartamento pediram para não receber avisos. A encomenda fica registrada mesmo assim.';
        } else {
          const outrosBlocos = [...new Set(doApto.map((m) => m.bloco).filter(Boolean))];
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
    digitados.clear();
    usarFoto(null, null);
    fecharSugestoes();
    clearTimeout(destinosTimer);
    destinosSeq++;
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
    if (fotoFila !== null) form.append('id_foto', String(fotoFila));
    else form.append('foto', fotoBlob, fotoBlob.type === 'image/png' ? 'encomenda.png' : 'encomenda.jpg');
    for (const campo of CAMPOS_LIDOS) {
      let v = f[campo].value.trim();
      if (campo === 'bloco') v = blocoCadastrado(f.apartamento.value.trim(), v);
      if (v) form.append(campo, v);
    }
    const btn = $('btn-registrar');
    enviando = true;
    btn.disabled = true;
    btn.textContent = 'Enviando…';
    try {
      const { encomenda, avisos } = await api('/encomendas', { method: 'POST', form });
      mostrarResultado(encomenda, avisos || []);
      fila = fila.filter((x) => x.id_foto !== fotoFila);
      limparFormulario();
      renderFila();
      carregarEncomendas();
    } catch (err) {
      mostrarErro(erro, err.message);
    } finally {
      enviando = false;
      btn.disabled = false;
      btn.textContent = 'Registrar e avisar';
    }
    carregarFila();
  });

  /** "b" digitado vira "B" do cadastro: o servidor compara o bloco exatamente como foi gravado. */
  function blocoCadastrado(apto, bloco) {
    const m = moradores.find((x) => x.apartamento === apto && (x.bloco || '').toLowerCase() === bloco.toLowerCase());
    return m ? m.bloco || '' : bloco;
  }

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
    if (celular.matches) $('foto-input').click();
    else $('busca-morador').focus();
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
      return [e.numero, e.apartamento, e.bloco, e.morador_nome, e.destinatario, e.remetente, e.codigo_rastreio]
        .some((v) => v && String(v).toLowerCase().includes(termo));
    });
    $('total-aguardando').textContent = encomendas.length ? `(${encomendas.length})` : '';
    $('lista-vazia').hidden = encomendas.length > 0;
    $('lista').replaceChildren(...filtradas.map(itemEncomenda));
  }

  function itemEncomenda(e) {
    const img = el('img', { alt: `Foto da ${e.numero}`, loading: 'lazy' });
    carregarFoto(`/encomendas/${e.id_encomenda}/foto`).then((url) => { if (url) img.src = url; });
    const fotoBtn = el('button', { type: 'button', class: 'item-foto', 'aria-label': 'Ampliar foto', onclick: () => ampliar(e.id_encomenda) }, img);

    const nome = e.morador_nome || e.destinatario;
    const meta = [nome, e.remetente || e.transportadora].filter(Boolean).join(' · ');
    const info = el('div', { class: 'item-info' },
      el('div', { class: 'item-num', text: e.numero }),
      el('div', { class: 'item-apto', text: unidade(e) }),
      meta ? el('div', { class: 'item-meta', text: meta }) : null,
      el('div', { class: 'item-meta', text: `Chegou ${quando(e.recebida_em)}` }),
      e.alerta === 'NAO_E_MINHA' && !e.alerta_resolvido_em ? el('span', { class: 'alerta', text: 'Morador avisou: não é minha' }) : null,
    );
    const btn = el('button', { type: 'button', class: 'btn btn-sec', text: 'Entregar', onclick: () => prepararRetirada(e) });
    return el('li', { class: 'item' }, fotoBtn, info, btn);
  }

  async function carregarFoto(caminho) {
    if (fotosCache.has(caminho)) return fotosCache.get(caminho);
    try {
      const res = await fetch(`/api${caminho}`, { headers: { Authorization: `Bearer ${sessao.token}` } });
      if (!res.ok) return null;
      const url = URL.createObjectURL(await res.blob());
      fotosCache.set(caminho, url);
      return url;
    } catch {
      return null;
    }
  }

  async function ampliar(id) {
    const url = await carregarFoto(`/encomendas/${id}/foto`);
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
      const { encomenda, avisos } = await api('/encomendas/retirada', { method: 'POST', json: { numero, retirado_por: quem } });
      f.reset();
      ok.textContent = `${encomenda.numero} entregue para ${quem} (${unidade(encomenda)}). ${(avisos || []).some((a) => a.ok)
        ? 'A confirmação foi enviada no WhatsApp.' : 'Nenhum morador recebeu a confirmação no WhatsApp.'}`;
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

  // ---------- Alertas ----------
  async function carregarAlertas() {
    if (!sessao?.token) return;
    try {
      const { alertas } = await api('/encomendas/alertas');
      const c = $('contador-alertas');
      c.textContent = String(alertas.length);
      c.hidden = alertas.length === 0;
      $('alertas-vazio').hidden = alertas.length > 0;
      $('lista-alertas').replaceChildren(...alertas.map(itemAlerta));
    } catch (err) {
      if (err.status !== 401 && !$('aba-alertas').hidden) toast(err.message);
    }
  }

  function itemAlerta(e) {
    const img = el('img', { alt: `Foto da ${e.numero}`, loading: 'lazy' });
    carregarFoto(`/encomendas/${e.id_encomenda}/foto`).then((url) => { if (url) img.src = url; });
    const naoReconhece = e.alerta === 'NAO_RECONHECE';
    const resolver = async (ev) => {
      const btn = ev.currentTarget;
      btn.disabled = true;
      try {
        await api(`/encomendas/${e.id_encomenda}/alerta/resolver`, { method: 'POST' });
        toast(`Alerta da ${e.numero} resolvido.`);
      } catch (err) {
        btn.disabled = false;
        toast(err.message);
      }
      carregarAlertas();
      carregarEncomendas();
    };
    return el('li', { class: 'item item-alerta' },
      el('button', { type: 'button', class: 'item-foto', 'aria-label': 'Ampliar foto', onclick: () => ampliar(e.id_encomenda) }, img),
      el('div', { class: 'item-info' },
        el('span', { class: 'alerta', text: naoReconhece ? 'Não reconhece a retirada' : 'Disse que não é dele(a)' }),
        el('div', { class: 'item-num', text: e.numero }),
        el('div', { class: 'item-apto', text: unidade(e) }),
        el('div', { class: 'item-meta', text: `Respondeu ${quando(e.alerta_em)}` }),
        el('div', { class: 'item-meta', text: naoReconhece
          ? `Retirada por ${e.retirado_por || 'não informado'}, ${quando(e.retirada_em)}. Confira com urgência para quem foi entregue.`
          : 'Confira o apartamento e o nome na etiqueta.' }),
        el('button', { type: 'button', class: 'btn btn-sec', text: 'Marcar como resolvido', onclick: resolver })));
  }

  renderFila();
  iniciar();
})();
