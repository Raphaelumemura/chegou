// Chegou · o que o app da portaria (/app/) e o do administrador (/admin/) têm em comum:
// sessão, chamadas da API, montagem de elementos e fotos. Carregado antes de app.js e admin.js.
// Todo texto que vem da API entra na tela por textContent (nunca innerHTML).
window.Chegou = (function () {
  'use strict';

  const SESSAO = 'chegou_sessao';
  const fuso = 'America/Sao_Paulo';
  const $ = (id) => document.getElementById(id);
  const fotosCache = new Map();
  // aoExpirar: cada app define o que fazer quando a API recusa a sessão
  const conta = { sessao: lerSessao(), aoExpirar: () => {} };

  // ---------- Sessão e API ----------
  function lerSessao() {
    try { return JSON.parse(localStorage.getItem(SESSAO)) || null; } catch { return null; }
  }
  function salvarSessao(s) {
    conta.sessao = s;
    if (s) localStorage.setItem(SESSAO, JSON.stringify(s));
    else localStorage.removeItem(SESSAO);
  }

  class ErroApi extends Error {
    constructor(msg, status) { super(msg); this.status = status; }
  }

  async function api(caminho, { method = 'GET', json, form } = {}) {
    const headers = {};
    if (conta.sessao?.token) headers.Authorization = `Bearer ${conta.sessao.token}`;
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
    if (res.status === 401 && conta.sessao?.token && caminho !== '/auth/login') {
      conta.aoExpirar('Sua sessão expirou. Entre de novo.');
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

  const semAcento = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

  // ---------- Fotos ----------
  async function carregarFoto(caminho) {
    if (fotosCache.has(caminho)) return fotosCache.get(caminho);
    try {
      const res = await fetch(`/api${caminho}`, { headers: { Authorization: `Bearer ${conta.sessao.token}` } });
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

  function limparFotos() {
    fotosCache.forEach((url) => URL.revokeObjectURL(url));
    fotosCache.clear();
  }

  // ---------- Entregas ----------
  const semCodigo = (e) => (e.justificativa_sem_codigo
    ? el('span', { class: 'sem-codigo', text: `Sem código: ${e.justificativa_sem_codigo}` }) : null);

  /**
   * Relatório de entregas: liga os filtros da tela (#entregas-form) à lista, com "Mostrar mais".
   * fixos: parâmetros que valem sempre; item: monta cada linha. Devolve carregar e limpar.
   */
  function relatorioEntregas({ fixos = {}, item }) {
    const PAGINA = 50;
    const form = $('entregas-form');
    let seq = 0;
    let mostradas = 0;
    let timer;

    async function carregar({ mais = false } = {}) {
      clearTimeout(timer);
      const minha = ++seq;
      const q = new URLSearchParams({ ...fixos, limit: PAGINA, offset: mais ? mostradas : 0 });
      for (const [campo, valor] of new FormData(form)) if (valor.trim()) q.set(campo, valor.trim());
      let r;
      try {
        r = await api(`/encomendas/entregas?${q}`);
      } catch (err) {
        if (err.status !== 401 && minha === seq) toast(err.message);
        return;
      }
      if (minha !== seq) return; // o filtro já mudou
      mostradas = (mais ? mostradas : 0) + r.entregas.length;
      const itens = r.entregas.map(item);
      if (mais) $('lista-entregas').append(...itens);
      else $('lista-entregas').replaceChildren(...itens);
      $('entregas-mais').hidden = !r.entregas.length || mostradas >= r.total;
      $('entregas-resumo').textContent = r.total
        ? `${r.total} ${r.total === 1 ? 'entrega' : 'entregas'}, ${r.sem_codigo} sem código.` : 'Nenhuma entrega encontrada.';
    }

    function limpar() {
      seq++;
      clearTimeout(timer);
      form.reset();
      $('lista-entregas').replaceChildren();
      $('entregas-resumo').textContent = '';
      $('entregas-mais').hidden = true;
    }

    form.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(carregar, 300); });
    form.addEventListener('submit', (ev) => { ev.preventDefault(); carregar(); });
    $('entregas-mais').addEventListener('click', () => carregar({ mais: true }));
    return { carregar, limpar };
  }

  // ---------- Alertas ----------
  /**
   * Cartão de um alerta. aoResolver roda depois do toque em "Marcar como resolvido".
   * O número é o código de segurança da retirada: só o /admin/ pede mostrarNumero.
   */
  function itemAlerta(e, aoResolver, { mostrarNumero = false } = {}) {
    const img = el('img', { alt: `Foto da encomenda, ${unidade(e)}`, loading: 'lazy' });
    carregarFoto(`/encomendas/${e.id_encomenda}/foto`).then((url) => { if (url) img.src = url; });
    const naoReconhece = e.alerta === 'NAO_RECONHECE';
    const resolver = async (ev) => {
      const btn = ev.currentTarget;
      btn.disabled = true;
      try {
        await api(`/encomendas/${e.id_encomenda}/alerta/resolver`, { method: 'POST' });
        toast(`Alerta do ${unidade(e)} resolvido.`);
      } catch (err) {
        btn.disabled = false;
        toast(err.message);
      }
      aoResolver();
    };
    return el('li', { class: 'item item-alerta' },
      el('button', { type: 'button', class: 'item-foto', 'aria-label': 'Ampliar foto', onclick: () => ampliar(e.id_encomenda) }, img),
      el('div', { class: 'item-info' },
        el('span', { class: 'alerta', text: naoReconhece ? 'Não reconhece a retirada' : 'Disse que não é dele(a)' }),
        mostrarNumero ? el('div', { class: 'item-num', text: e.numero }) : null,
        el('div', { class: 'item-apto', text: unidade(e) }),
        el('div', { class: 'item-meta', text: `Respondeu ${quando(e.alerta_em)}` }),
        el('div', { class: 'item-meta', text: naoReconhece
          ? `Retirada por ${e.retirado_por || 'não informado'}, ${quando(e.retirada_em)}. Confira com urgência para quem foi entregue.`
          : 'Confira o apartamento e o nome na etiqueta.' }),
        naoReconhece ? semCodigo(e) : null,
        el('button', { type: 'button', class: 'btn btn-sec', text: 'Marcar como resolvido', onclick: resolver })));
  }

  return {
    $, conta, salvarSessao, api, mostrarErro, toast, unidade, quando, el, semAcento, carregarFoto, ampliar, limparFotos,
    itemAlerta, semCodigo, relatorioEntregas,
  };
})();
