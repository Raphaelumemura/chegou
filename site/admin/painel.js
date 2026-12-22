// Painel inicial do admin: a portaria agora, o movimento do período e o que o Chegou fez sozinho.
// Gráficos em SVG, sem biblioteca. Todo texto entra por textContent.
window.ChegouPainel = function painel(acoes) {
  'use strict';

  const { abrirEncomenda, aoErro } = acoes;
  const { $, conta, api, el, unidade } = window.Chegou;
  const NS = 'http://www.w3.org/2000/svg';
  const PERIODO = { 7: 'nos últimos 7 dias', 30: 'nos últimos 30 dias', 84: 'nas últimas 12 semanas' };
  const semAnimacao = window.matchMedia('(prefers-reduced-motion: reduce)');
  const num = (n) => n.toLocaleString('pt-BR');
  const pct = (parte, todo) => (todo ? Math.round((parte / todo) * 100) : null);
  const plural = (n, um, varios) => `${num(n)} ${n === 1 ? um : varios}`;

  let dias = 30;
  let exemplo = false;
  let dados = null;
  let seq = 0;

  function svg(tag, atributos = {}, ...filhos) {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(atributos)) n.setAttribute(k, v);
    n.append(...filhos.filter(Boolean));
    return n;
  }

  /** "45 min", "5 h 12 min" ou "2,5 dias". */
  function duracao(min) {
    if (min < 60) return `${min} min`;
    if (min < 48 * 60) return `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`;
    return `${(min / 1440).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} dias`;
  }

  /** O número sobe do valor anterior até o novo. */
  function contar(alvo, valor) {
    const de = Number(alvo.dataset.valor || 0);
    alvo.dataset.valor = valor;
    if (semAnimacao.matches || de === valor) { alvo.textContent = num(valor); return; }
    const inicio = performance.now();
    const passo = (t) => {
      if (Number(alvo.dataset.valor) !== valor) return; // já chegou um número mais novo
      const p = Math.min(1, (t - inicio) / 900);
      alvo.textContent = num(Math.round(de + (valor - de) * (1 - (1 - p) ** 3)));
      if (p < 1) requestAnimationFrame(passo);
    };
    requestAnimationFrame(passo);
  }

  // ---------- Balão com os valores ----------
  function mostrarBalao(x, y, titulo, linhas) {
    const b = $('painel-balao');
    b.replaceChildren(el('div', { class: 'balao-titulo', text: titulo }), ...linhas.map(([valor, nome, classe]) => el('div', { class: 'balao-linha' },
      classe ? el('i', { class: `traco ${classe}` }) : null, el('b', { text: valor }), el('span', { text: nome }))));
    b.hidden = false;
    const meio = b.offsetWidth / 2;
    b.style.left = `${Math.max(meio + 8, Math.min(document.documentElement.clientWidth - meio - 8, x))}px`;
    b.style.top = `${y - b.offsetHeight < 8 ? y + 24 : y - b.offsetHeight - 12}px`;
  }
  const esconderBalao = () => { $('painel-balao').hidden = true; };
  window.addEventListener('scroll', esconderBalao, { passive: true });

  function tabela(alvo, titulos, linhas) {
    $(alvo).replaceChildren(
      el('thead', {}, el('tr', {}, ...titulos.map((t) => el('th', { scope: 'col', text: t })))),
      el('tbody', {}, ...linhas.map((l) => el('tr', {}, ...l.map((c) => el('td', { text: String(c) }))))));
  }

  // ---------- Movimento: chegaram x entregues ----------
  const diaMes = (iso) => `${iso.slice(8)}/${iso.slice(5, 7)}`;

  /** Um ponto por dia; em 12 semanas, um ponto por semana. */
  function pontosDoMovimento() {
    if (dados.dias <= 30) {
      return dados.por_dia.map((d) => {
        const semana = new Date(`${d.dia}T12:00:00Z`).toLocaleDateString('pt-BR', { weekday: 'long', timeZone: 'UTC' });
        return { ...d, curto: diaMes(d.dia), titulo: `${semana}, ${diaMes(d.dia)}` };
      });
    }
    const semanas = [];
    for (let i = 0; i < dados.por_dia.length; i += 7) {
      const s = dados.por_dia.slice(i, i + 7);
      semanas.push({
        curto: diaMes(s[0].dia), titulo: `${diaMes(s[0].dia)} a ${diaMes(s[s.length - 1].dia)}`,
        chegaram: s.reduce((t, d) => t + d.chegaram, 0), entregues: s.reduce((t, d) => t + d.entregues, 0),
      });
    }
    return semanas;
  }

  /** Topo do eixo em número redondo, com 2 divisões inteiras. */
  function topoRedondo(max) {
    const base = 10 ** Math.floor(Math.log10(Math.max(max, 1)));
    const topo = [1, 2, 4, 6, 8, 10].map((m) => m * base).find((v) => v >= max);
    return Math.max(2, topo);
  }

  function desenharMovimento() {
    const caixa = $('grafico-movimento');
    const L = caixa.clientWidth;
    if (!L) return;
    const pontos = pontosDoMovimento();
    const A = 210;
    const m = { t: 14, d: 12, b: 26, e: 38 };
    const topo = topoRedondo(Math.max(...pontos.map((p) => Math.max(p.chegaram, p.entregues))));
    const x = (i) => m.e + (i * (L - m.e - m.d)) / Math.max(1, pontos.length - 1);
    const y = (v) => A - m.b - (v * (A - m.t - m.b)) / topo;
    const linha = (campo) => pontos.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p[campo]).toFixed(1)}`).join('');
    const fim = pontos.length - 1;

    const eixo = [0, topo / 2, topo].map((v) => svg('g', {},
      svg('line', { class: 'grade', x1: m.e, x2: L - m.d, y1: y(v), y2: y(v) }),
      Object.assign(svg('text', { class: 'eixo', x: m.e - 8, y: y(v) + 4, 'text-anchor': 'end' }), { textContent: num(v) })));
    const cabem = Math.max(2, Math.floor((L - m.e) / 62));
    const pulo = Math.max(1, Math.ceil(pontos.length / cabem));
    const datas = pontos.map((p, i) => ((fim - i) % pulo ? null
      : Object.assign(svg('text', { class: 'eixo', x: x(i), y: A - 6, 'text-anchor': i === fim && fim ? 'end' : i ? 'middle' : 'start' }), { textContent: p.curto })));

    const cursor = svg('line', { class: 'cursor', y1: m.t, y2: A - m.b, visibility: 'hidden' });
    const bola = (classe) => svg('circle', { class: `ponto ${classe}`, r: 5 });
    const bolas = { chegaram: bola('chegaram'), entregues: bola('entregues') };
    const posicionar = (i) => Object.entries(bolas).forEach(([campo, b]) => { b.setAttribute('cx', x(i)); b.setAttribute('cy', y(pontos[i][campo])); });
    posicionar(fim);

    const total = (campo) => num(pontos.reduce((t, p) => t + p[campo], 0));
    const s = svg('svg', {
      width: L, height: A, viewBox: `0 0 ${L} ${A}`, role: 'img', tabindex: '0',
      'aria-label': `Movimento ${PERIODO[dados.dias]}: ${total('chegaram')} chegaram e ${total('entregues')} foram entregues. Use as setas para ver cada data.`,
    },
    ...eixo, ...datas,
    svg('path', { class: 'area', d: `${linha('chegaram')}L${x(fim)},${y(0)}L${x(0)},${y(0)}Z` }),
    svg('path', { class: 'linha entregues', d: linha('entregues') }),
    svg('path', { class: 'linha chegaram', d: linha('chegaram') }),
    cursor, bolas.entregues, bolas.chegaram);

    let atual = fim;
    const mostrar = (i) => {
      atual = Math.max(0, Math.min(fim, i));
      const p = pontos[atual];
      cursor.setAttribute('x1', x(atual));
      cursor.setAttribute('x2', x(atual));
      cursor.setAttribute('visibility', 'visible');
      posicionar(atual);
      const r = s.getBoundingClientRect();
      mostrarBalao(r.left + x(atual), r.top + y(Math.max(p.chegaram, p.entregues)), p.titulo,
        [[num(p.chegaram), 'chegaram', 'chegaram'], [num(p.entregues), 'entregues', 'entregues']]);
    };
    const sair = () => { cursor.setAttribute('visibility', 'hidden'); posicionar(fim); esconderBalao(); };
    const noPonteiro = (ev) => mostrar(Math.round(((ev.clientX - s.getBoundingClientRect().left - m.e) / (L - m.e - m.d)) * fim));
    s.addEventListener('pointermove', noPonteiro);
    s.addEventListener('pointerdown', noPonteiro);
    s.addEventListener('pointerleave', sair);
    s.addEventListener('blur', sair);
    s.addEventListener('focus', () => { if (s.matches(':focus-visible')) mostrar(fim); });
    s.addEventListener('keydown', (ev) => {
      if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
      ev.preventDefault();
      mostrar(atual + (ev.key === 'ArrowLeft' ? -1 : 1));
    });
    caixa.replaceChildren(s);
    tabela('tabela-movimento', [dados.dias > 30 ? 'Semana' : 'Dia', 'Chegaram', 'Entregues'], pontos.map((p) => [p.titulo, num(p.chegaram), num(p.entregues)]).reverse());
  }

  // ---------- Horário de pico ----------
  function desenharHoras() {
    const total = new Map(dados.por_hora.map((h) => [h.hora, h.total]));
    const horas = [...total.keys()];
    const de = Math.min(8, ...horas);
    const ate = Math.max(18, ...horas);
    const max = Math.max(0, ...total.values());
    const pico = dados.por_hora.find((h) => h.total === max);
    $('horas-resumo').textContent = pico ? `O pico é das ${pico.hora}h às ${pico.hora + 1}h.` : 'Ainda não há chegadas neste período.';
    const barras = [];
    for (let h = de; h <= ate; h++) {
      const n = total.get(h) || 0;
      const noPico = h === pico?.hora; // empate: destaca só o primeiro horário
      const titulo = `${h}h às ${h + 1}h`;
      const barra = el('i', { class: 'coluna' });
      barra.style.height = `${max ? (n / max) * 100 : 0}%`;
      const item = el('div', { class: `hora ${noPico ? 'pico' : ''}` },
        el('span', { class: 'hora-valor', text: noPico ? num(n) : '' }), el('span', { class: 'hora-area' }, barra),
        el('span', { class: 'hora-nome', text: (h - de) % 2 ? '' : `${h}h` }));
      const mostrar = () => { const r = barra.getBoundingClientRect(); mostrarBalao(r.left + r.width / 2, r.top, titulo, [[num(n), n === 1 ? 'encomenda' : 'encomendas']]); };
      item.addEventListener('pointerenter', mostrar);
      item.addEventListener('pointerdown', mostrar);
      item.addEventListener('pointerleave', esconderBalao);
      barras.push(item);
    }
    $('grafico-horas').replaceChildren(...barras);
    $('grafico-horas').hidden = !pico;
    $('tabela-horas').closest('details').hidden = !pico;
    tabela('tabela-horas', ['Horário', 'Chegaram'], dados.por_hora.map((h) => [`${h.hora}h às ${h.hora + 1}h`, num(h.total)]));
  }

  // ---------- Barras deitadas: origem e avisos ----------
  function barras(alvo, itens, max) {
    $(alvo).replaceChildren(...itens.map(({ nome, valor, rotulo }) => {
      const barra = el('i');
      barra.style.width = `${max ? (valor / max) * 100 : 0}%`;
      return el('li', {}, el('span', { class: 'barra-nome', text: nome }), el('b', { text: rotulo }), el('span', { class: 'barra' }, barra));
    }));
  }

  // ---------- Destaques ----------
  function destaque(id, valor, texto, medidor = null) {
    $(`${id}-valor`).textContent = valor;
    $(`${id}-texto`).textContent = texto;
    const barra = $(`${id}-medidor`);
    if (barra) barra.style.width = `${medidor ?? 0}%`;
  }

  function comparacao(p) {
    if (!p.recebidas_anterior) return '';
    const v = Math.round((p.recebidas / p.recebidas_anterior - 1) * 100);
    if (!v) return 'Mesmo movimento do período anterior';
    return `${v > 0 ? '▲' : '▼'} ${num(Math.abs(v))}% em relação ao período anterior`;
  }

  function saudacao() {
    const h = Number(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo', hour: 'numeric', hourCycle: 'h23' }));
    const nome = (conta.sessao?.usuario?.nome || '').split(' ')[0];
    return `${h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite'}${nome && !exemplo ? `, ${nome}` : ''}`;
  }

  function mostrar() {
    const { agora, periodo: p, avisos, moradores: mor } = dados;
    $('painel-corpo').hidden = false;
    $('painel-exemplo').hidden = !exemplo;
    $('btn-exemplo').hidden = exemplo;
    $('painel-saudacao').textContent = saudacao();
    $('painel-condominio').textContent = dados.condominio;
    contar($('painel-total'), p.recebidas);
    $('painel-total-texto').textContent = `${p.recebidas === 1 ? 'encomenda recebida' : 'encomendas recebidas'} ${PERIODO[dados.dias]}`;
    $('painel-comparacao').textContent = comparacao(p);
    contar($('agora-aguardando'), agora.aguardando);
    contar($('agora-chegaram'), agora.chegaram_hoje);
    contar($('agora-entregues'), agora.entregues_hoje);

    destaque('d-tempo', p.minutos_ate_retirada === null ? '–' : duracao(p.minutos_ate_retirada),
      p.minutos_ate_retirada === null ? 'Aparece depois da primeira entrega' : 'Metade das encomendas sai da portaria em até esse tempo');
    destaque('d-avisos', num(avisos.enviados), avisos.enviados ? 'O porteiro não precisou escrever nenhuma mensagem' : 'O Chegou avisa o morador a cada encomenda');
    const codigo = pct(p.com_codigo, p.retiradas);
    destaque('d-codigo', codigo === null ? '–' : `${codigo}%`,
      codigo === null ? 'Aparece depois da primeira entrega' : `${num(p.com_codigo)} de ${plural(p.retiradas, 'entrega', 'entregas')}${p.com_codigo < p.retiradas ? '. As outras têm o motivo registrado' : ''}`, codigo);
    const recebem = pct(mor.recebem, mor.ativos);
    destaque('d-moradores', recebem === null ? '–' : `${recebem}%`,
      recebem === null ? 'Cadastre os moradores para começar' : `${num(mor.recebem)} de ${plural(mor.ativos, 'morador', 'moradores')}, em ${plural(mor.apartamentos, 'apartamento', 'apartamentos')}`, recebem);

    desenharMovimento();
    desenharHoras();
    $('origens-vazio').hidden = dados.origens.length > 0;
    barras('lista-origens', dados.origens.map((o) => ({ nome: o.nome, valor: o.total, rotulo: num(o.total) })), dados.origens[0]?.total);
    const taxa = (n) => `${pct(n, avisos.enviados)}%`;
    $('avisos-vazio').hidden = avisos.enviados > 0;
    barras('lista-avisos', avisos.enviados ? [
      { nome: 'Enviados', valor: avisos.enviados, rotulo: num(avisos.enviados) },
      { nome: 'Chegaram ao celular', valor: avisos.entregues, rotulo: taxa(avisos.entregues) },
      { nome: 'Lidos', valor: avisos.lidos, rotulo: taxa(avisos.lidos) },
    ] : [], avisos.enviados);
    $('avisos-falhas').textContent = avisos.falharam ? `${plural(avisos.falharam, 'aviso falhou', 'avisos falharam')}. Veja o motivo no detalhe da encomenda.` : '';

    $('antigas-resumo').textContent = agora.paradas
      ? `${plural(agora.paradas, 'encomenda passou', 'encomendas passaram')} de ${dados.lembrete_horas} h na portaria.`
      : agora.aguardando ? `Nenhuma passou de ${dados.lembrete_horas} h. Tudo em dia.` : 'Nenhuma encomenda esperando. Tudo entregue.';
    $('lista-antigas').replaceChildren(...dados.mais_antigas.map((e) => {
      const espera = duracao(Math.max(0, Math.round((Date.now() - new Date(e.recebida_em)) / 60000)));
      const conteudo = [el('span', { class: 'antiga-info' }, el('b', { text: unidade(e) }), el('small', { text: e.nome || 'Sem nome' })), el('span', { class: 'antiga-tempo', text: espera })];
      return el('li', {}, e.id_encomenda
        ? el('button', { type: 'button', class: 'antiga', onclick: () => abrirEncomenda(e.id_encomenda) }, ...conteudo)
        : el('div', { class: 'antiga' }, ...conteudo));
    }));
    $('painel-alerta').hidden = !agora.alertas;
    $('painel-alerta-texto').textContent = `${plural(agora.alertas, 'morador avisou', 'moradores avisaram')} que algo não confere`;
  }

  // ---------- Carga ----------
  async function carregar() {
    const minha = ++seq;
    document.querySelectorAll('#painel-periodo button').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.dias) === dias)));
    if (exemplo) { dados = window.ChegouExemplo(dias); mostrar(); return; }
    $('painel-corpo').classList.add('atualizando');
    try {
      const { resumo } = await api(`/admin/resumo?dias=${dias}`);
      if (minha !== seq) return;
      dados = resumo;
      mostrar();
    } catch (err) {
      if (minha === seq) aoErro(err);
    } finally {
      if (minha === seq) $('painel-corpo').classList.remove('atualizando');
    }
  }

  function ligarExemplo(ligado) {
    exemplo = ligado;
    if (!ligado) $('painel-corpo').hidden = true; // não deixa números de exemplo na tela sem a faixa
    $('painel-exemplo').hidden = !ligado;
    window.scrollTo(0, 0);
    carregar();
  }

  document.querySelectorAll('#painel-periodo button').forEach((b) => b.addEventListener('click', () => { dias = Number(b.dataset.dias); carregar(); }));
  $('btn-exemplo').addEventListener('click', () => ligarExemplo(true));
  $('btn-sair-exemplo').addEventListener('click', () => ligarExemplo(false));
  $('painel-alerta').addEventListener('click', (ev) => { if (exemplo) ev.preventDefault(); });
  new ResizeObserver(() => { if (dados && !$('painel-corpo').hidden) desenharMovimento(); }).observe($('grafico-movimento'));

  return {
    carregar,
    /** Atualização de fundo: não mexe enquanto a pessoa lê um valor no gráfico. */
    atualizar() { if (!exemplo && $('painel-balao').hidden) carregar(); },
    esconderBalao,
    limpar() {
      seq++;
      exemplo = false;
      dados = null;
      $('painel-corpo').hidden = true;
      esconderBalao();
      document.querySelectorAll('#painel-corpo [data-valor]').forEach((n) => { delete n.dataset.valor; });
    },
  };
};
