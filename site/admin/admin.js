// Chegou · administração do condomínio: painel inicial (painel.js), moradores (com planilha), porteiros, encomendas, alertas e lembrete.
// O condomínio vem sempre do login, no servidor. Sessão, API e montagem da tela vêm de /app/comum.js.
(function () {
  'use strict';

  const {
    $, conta, salvarSessao, api, mostrarErro, toast, unidade, quando, el, semAcento, carregarFoto, ampliar, limparFotos,
    itemAlerta, semCodigo, relatorioEntregas,
  } = window.Chegou;
  const ABAS = ['inicio', 'moradores', 'porteiros', 'encomendas', 'entregas', 'alertas', 'ajustes'];
  const PAGINA_UNIDADES = 60;
  const PAGINA_ENCOMENDAS = 50;
  const ATUALIZAR_MS = 60 * 1000;
  const FALHAS_SEGUIDAS_MAX = 3;

  let moradores = [];
  let unidadesVisiveis = PAGINA_UNIDADES;
  let porteiros = [];
  let timer = null;

  // ---------- Entrada e navegação ----------
  function iniciar() {
    const logado = Boolean(conta.sessao?.token);
    const admin = logado && conta.sessao.usuario?.papel === 'admin';
    $('tela-login').hidden = logado;
    $('tela-sem-acesso').hidden = !logado || admin;
    $('tela-app').hidden = !admin;
    clearInterval(timer);
    if (!logado) setTimeout(() => $('form-login').email.focus(), 0);
    if (!admin) return;
    abrirAba();
    carregarAlertas();
    timer = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      carregarAlertas();
      if (abaAtual() === 'inicio') inicio.atualizar();
    }, ATUALIZAR_MS);
  }

  const abaAtual = () => (ABAS.includes(location.hash.slice(1)) ? location.hash.slice(1) : ABAS[0]);

  function abrirAba() {
    const aba = abaAtual();
    inicio.esconderBalao();
    document.querySelectorAll('.abas a').forEach((a) => {
      const ativa = a.dataset.aba === aba;
      a.classList.toggle('ativa', ativa);
      if (ativa) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
      $(`aba-${a.dataset.aba}`).hidden = !ativa;
    });
    ({
      inicio: inicio.carregar, moradores: carregarMoradores, porteiros: carregarPorteiros, encomendas: () => carregarEncomendas(),
      entregas: abrirEntregas, alertas: carregarAlertas, ajustes: carregarAjustes,
    })[aba]();
  }

  function sair(msg) {
    salvarSessao(null);
    limparFotos();
    envio.parar = true;
    moradores = [];
    porteiros = [];
    document.querySelectorAll('dialog[open]').forEach((d) => d.close());
    document.querySelectorAll('form').forEach((f) => f.reset());
    for (const id of ['lista-moradores', 'lista-porteiros', 'lista-encomendas', 'lista-alertas']) $(id).replaceChildren();
    entregas.limpar();
    inicio.limpar();
    $('entregas-porteiro').replaceChildren($('entregas-porteiro').options[0]);
    iniciar();
    mostrarErro($('login-erro'), typeof msg === 'string' ? msg : '');
  }

  /** Erro de carregamento de uma aba; a sessão expirada já levou para o login. */
  const avisar = (err) => { if (err.status !== 401) toast(err.message); };

  /** Trava os botões enquanto a ação roda e mostra o erro no lugar certo. */
  async function executar(botao, erroEl, fn) {
    mostrarErro(erroEl, '');
    botao.disabled = true;
    try {
      await fn();
    } catch (err) {
      mostrarErro(erroEl, err.message);
    } finally {
      botao.disabled = false;
    }
  }

  $('form-login').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const f = ev.currentTarget;
    executar(f.querySelector('[type=submit]'), $('login-erro'), async () => {
      const data = await api('/auth/login', { method: 'POST', json: { email: f.email.value.trim(), senha: f.senha.value } });
      salvarSessao({ token: data.token, usuario: data.usuario });
      f.reset();
      history.replaceState(null, '', '#inicio'); // a primeira tela depois do login é o painel
      iniciar();
    });
  });
  document.querySelectorAll('[data-sair]').forEach((b) => b.addEventListener('click', () => sair()));
  document.querySelectorAll('[data-fechar]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));
  window.addEventListener('hashchange', () => { if (!$('tela-app').hidden) { abrirAba(); window.scrollTo(0, 0); } });
  $('link-inicio').addEventListener('click', () => { if (abaAtual() === 'inicio') { inicio.carregar(); window.scrollTo(0, 0); } });

  // ---------- Moradores ----------
  function telefone(v) {
    const m = /^55(\d{2})(\d{5})(\d{4})$/.exec(v);
    return m ? `(${m[1]}) ${m[2]}-${m[3]}` : v;
  }

  /** Situação do morador em relação aos avisos: o filtro, o selo da lista e a explicação na janela. */
  function situacao(m) {
    if (!m.ativo) return { filtro: 'desativado', selo: 'Desativado', classe: '', texto: 'Desativado: não aparece na portaria nem recebe avisos.' };
    if (m.optin_status === 'RECUSADO') {
      return { filtro: 'parou', selo: 'Parou os avisos', classe: 'aviso', texto: 'Pediu para parar os avisos e não recebe nada. Volte a enviar só se a pessoa pedir.' };
    }
    if (m.optin_status === 'ATIVO') return { filtro: 'confirmou', selo: 'Confirmou', classe: 'ok', texto: 'Confirmou que quer receber os avisos.' };
    if (!m.cadastro_status) return { filtro: 'problema', selo: 'Mensagem não enviada', classe: 'aviso', texto: 'A mensagem de cadastro ainda não foi enviada.' };
    if (m.cadastro_status === 'FALHOU') {
      return { filtro: 'problema', selo: 'Mensagem falhou', classe: 'erro-selo', texto: 'A mensagem de cadastro não chegou. Confira se o número está certo e tem WhatsApp.' };
    }
    return { filtro: 'aguardando', selo: 'Sem resposta', classe: '', texto: 'Recebeu a mensagem de cadastro e ainda não respondeu. Os avisos já são enviados.' };
  }

  async function carregarMoradores() {
    try {
      ({ moradores } = await api('/admin/moradores'));
      renderMoradores();
    } catch (err) {
      avisar(err);
    }
  }

  const ordem = new Intl.Collator('pt-BR', { numeric: true }); // 9 antes de 101

  /** Moradores agrupados por bloco e apartamento, em ordem. */
  function porUnidade(lista) {
    const mapa = new Map();
    for (const m of lista) {
      const chave = JSON.stringify([m.bloco, m.apartamento]);
      if (!mapa.has(chave)) mapa.set(chave, { bloco: m.bloco, apartamento: m.apartamento, moradores: [] });
      mapa.get(chave).moradores.push(m);
    }
    return [...mapa.values()].sort((a, b) => ordem.compare(a.bloco || '', b.bloco || '') || ordem.compare(a.apartamento, b.apartamento));
  }

  function cartaoUnidade(u) {
    return el('section', { class: 'unidade', 'aria-label': unidade(u) },
      el('div', { class: 'unidade-topo' },
        el('h3', { text: `Apto ${u.apartamento}` }),
        el('button', { type: 'button', class: 'link', 'aria-label': `Adicionar morador no ${unidade(u)}`, text: 'Adicionar morador', onclick: () => abrirMorador(null, u) })),
      el('ul', {}, ...u.moradores.map((m) => {
        const s = situacao(m);
        return el('li', {}, el('button', { type: 'button', class: 'linha-morador', onclick: () => abrirMorador(m) },
          el('span', { class: 'item-info' },
            el('span', { class: 'item-nome', text: m.nome }),
            el('span', { class: 'item-meta', text: telefone(m.whatsapp) })),
          el('span', { class: `selo ${s.classe}`, text: s.selo })));
      })));
  }

  function renderMoradores() {
    const termos = semAcento($('moradores-busca').value).split(/\s+/).filter(Boolean);
    const filtro = $('moradores-filtro').value;
    const ativos = moradores.filter((m) => m.ativo);
    const lista = moradores.filter((m) => {
      if (filtro === 'ativos' ? !m.ativo : situacao(m).filtro !== filtro) return false;
      const texto = semAcento(`${m.nome} ${m.apartamento} ${m.bloco || ''} ${m.whatsapp} ${telefone(m.whatsapp)}`);
      return termos.every((t) => texto.includes(t));
    });
    $('moradores-total').textContent = ativos.length ? `(${ativos.length})` : '';
    $('moradores-vazio').hidden = lista.length > 0;
    $('moradores-vazio').textContent = moradores.length
      ? 'Nenhum morador encontrado.' : 'Nenhum morador cadastrado. Cadastre um a um ou importe uma planilha.';
    const unidades = porUnidade(lista);
    $('moradores-mais').hidden = unidades.length <= unidadesVisiveis;
    const temBloco = moradores.some((m) => m.bloco);
    let blocoAtual;
    $('lista-moradores').replaceChildren(...unidades.slice(0, unidadesVisiveis).flatMap((u) => {
      const titulo = temBloco && u.bloco !== blocoAtual;
      blocoAtual = u.bloco;
      return [titulo ? el('h2', { class: 'bloco-titulo', text: u.bloco ? `Bloco ${u.bloco}` : 'Sem bloco' }) : null, cartaoUnidade(u)].filter(Boolean);
    }));
    renderEnvio();
  }

  const refiltrarMoradores = () => { unidadesVisiveis = PAGINA_UNIDADES; renderMoradores(); };
  $('moradores-busca').addEventListener('input', refiltrarMoradores);
  $('moradores-filtro').addEventListener('change', refiltrarMoradores);
  $('moradores-mais').addEventListener('click', () => { unidadesVisiveis += PAGINA_UNIDADES; renderMoradores(); });

  let moradorAberto = null; // null = cadastro novo

  /** m: morador a editar, ou null para cadastrar. u: unidade já preenchida no cadastro novo. */
  function abrirMorador(m, u = null) {
    const f = $('form-morador');
    moradorAberto = m;
    f.reset();
    const ativo = !m || m.ativo;
    $('morador-titulo').textContent = m ? 'Editar morador' : 'Novo morador';
    $('morador-situacao').hidden = !m;
    if (m) {
      $('morador-situacao').textContent = situacao(m).texto;
      f.nome.value = m.nome;
      f.apartamento.value = m.apartamento;
      f.bloco.value = m.bloco || '';
      f.whatsapp.value = telefone(m.whatsapp);
    }
    if (u) { f.apartamento.value = u.apartamento; f.bloco.value = u.bloco || ''; }
    for (const campo of ['nome', 'apartamento', 'bloco', 'whatsapp']) f[campo].disabled = !ativo;
    f.enviar.checked = true;
    f.querySelector('[type=submit]').hidden = !ativo;
    $('morador-extras').hidden = !m;
    if (m) {
      $('btn-reenviar').hidden = !m.ativo || m.optin_status !== 'PENDENTE';
      $('btn-reenviar').textContent = m.cadastro_status ? 'Reenviar mensagem de cadastro' : 'Enviar mensagem de cadastro';
      $('btn-voltar-avisos').hidden = !m.ativo || m.optin_status !== 'RECUSADO';
      $('btn-desativar-morador').hidden = !m.ativo;
      $('btn-reativar-morador').hidden = m.ativo;
    }
    mostrarErro($('morador-erro'), '');
    mostrarOpcaoEnviar();
    if (!$('dlg-morador').open) $('dlg-morador').showModal();
    if (!m) f.nome.focus();
  }

  const soDigitos = (v) => v.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');

  /** A mensagem de cadastro só faz sentido para número novo. */
  function mostrarOpcaoEnviar() {
    const m = moradorAberto;
    $('morador-enviar').hidden = Boolean(m) && soDigitos(m.whatsapp) === soDigitos($('form-morador').whatsapp.value);
  }
  $('form-morador').whatsapp.addEventListener('input', mostrarOpcaoEnviar);
  $('btn-novo-morador').addEventListener('click', () => abrirMorador(null));

  /** Resultado do envio do cadastro_morador, em uma frase. */
  const fraseEnvio = (r) => (r.ok ? 'Mensagem enviada no WhatsApp.' : `A mensagem não foi enviada: ${r.erro}`);

  $('form-morador').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const f = ev.currentTarget;
    const m = moradorAberto;
    const json = {
      nome: f.nome.value, apartamento: f.apartamento.value, bloco: f.bloco.value, whatsapp: f.whatsapp.value,
      enviar_boas_vindas: !$('morador-enviar').hidden && f.enviar.checked,
    };
    executar(f.querySelector('[type=submit]'), $('morador-erro'), async () => {
      const r = await api(m ? `/moradores/${m.id_morador}` : '/moradores', { method: m ? 'PUT' : 'POST', json });
      $('dlg-morador').close();
      toast(`Cadastro de ${r.morador.nome} ${m ? 'atualizado' : 'feito'}. ${r.boas_vindas ? fraseEnvio(r.boas_vindas) : ''}`.trim());
      carregarMoradores();
    });
  });

  /** Ações da parte de baixo da janela do morador. */
  function acaoMorador(botao, { confirmar, caminho, method = 'POST', feito }) {
    botao.addEventListener('click', () => {
      const m = moradorAberto;
      if (confirmar && !window.confirm(confirmar(m))) return;
      executar(botao, $('morador-erro'), async () => {
        const r = await api(`/moradores/${m.id_morador}${caminho}`, { method });
        $('dlg-morador').close();
        toast(feito(m, r));
      }).then(carregarMoradores);
    });
  }
  acaoMorador($('btn-reenviar'), { caminho: '/reenviar-cadastro', feito: (m) => `Mensagem enviada para ${m.nome}.` });
  acaoMorador($('btn-voltar-avisos'), {
    confirmar: (m) => `${m.nome} pediu para voltar a receber os avisos? Vai sair uma mensagem para confirmar.`,
    caminho: '/voltar-avisos', feito: (m, r) => `Avisos religados para ${m.nome}. ${fraseEnvio(r.boas_vindas)}`,
  });
  acaoMorador($('btn-desativar-morador'), {
    confirmar: (m) => `Desativar ${m.nome}? Os avisos de encomendas para este número param.`,
    caminho: '', method: 'DELETE', feito: (m) => `Cadastro de ${m.nome} desativado.`,
  });
  acaoMorador($('btn-reativar-morador'), { caminho: '/reativar', feito: (m) => `Cadastro de ${m.nome} reativado.` });

  // ---------- Envio da mensagem de cadastro para vários ----------
  // Um de cada vez, com a página aberta: dá para parar no meio, e quem ficou de fora continua na conta de "sem envio".
  const envio = { rodando: false, parar: false, feitos: 0, falhas: 0, total: 0, aviso: '' };
  const semEnvio = () => moradores.filter((m) => m.ativo && m.optin_status === 'PENDENTE' && !m.cadastro_status);

  function renderEnvio() {
    const faltam = semEnvio().length;
    $('envio-pendente').hidden = !envio.rodando && !faltam && !envio.aviso;
    $('btn-envio').hidden = !envio.rodando && !faltam;
    if (envio.rodando) {
      $('envio-pendente-texto').textContent = `Enviando mensagens: ${envio.feitos} de ${envio.total}. Deixe esta página aberta.`;
      $('btn-envio').textContent = envio.parar ? 'Parando…' : 'Parar';
      return;
    }
    const pendentes = faltam === 1 ? '1 morador ainda não recebeu a mensagem de cadastro.' : `${faltam} moradores ainda não receberam a mensagem de cadastro.`;
    $('envio-pendente-texto').textContent = [envio.aviso, faltam ? pendentes : ''].filter(Boolean).join(' ');
    $('btn-envio').textContent = 'Enviar agora';
  }

  async function enviarCadastros(lista) {
    if (envio.rodando || !lista.length) return;
    Object.assign(envio, { rodando: true, parar: false, feitos: 0, falhas: 0, total: lista.length, aviso: '' });
    let seguidas = 0;
    let ultimoErro = '';
    for (const m of lista) {
      if (envio.parar) break;
      renderEnvio();
      try {
        await api(`/moradores/${m.id_morador}/reenviar-cadastro`, { method: 'POST' });
        seguidas = 0;
      } catch (err) {
        envio.falhas++;
        seguidas++;
        ultimoErro = err.message;
      }
      envio.feitos++;
      if (seguidas >= FALHAS_SEGUIDAS_MAX) break; // problema geral (pagamento, limite da Meta): não insiste nos demais
    }
    envio.rodando = false;
    const ok = envio.feitos - envio.falhas;
    envio.aviso = `${ok} ${ok === 1 ? 'mensagem enviada' : 'mensagens enviadas'}${envio.falhas ? `, ${envio.falhas} com falha (${ultimoErro})` : ''}.`;
    if (conta.sessao?.token) await carregarMoradores();
    else envio.aviso = '';
  }

  $('btn-envio').addEventListener('click', () => {
    if (envio.rodando) { envio.parar = true; renderEnvio(); return; }
    const lista = semEnvio();
    if (window.confirm(`Enviar a mensagem de cadastro no WhatsApp para ${lista.length} ${lista.length === 1 ? 'morador' : 'moradores'}?`)) enviarCadastros(lista);
  });
  window.addEventListener('beforeunload', (ev) => { if (envio.rodando) ev.preventDefault(); });

  // ---------- Importar planilha ----------
  let linhasCsv = [];

  function etapaImportar(conferir) {
    $('importar-escolher').hidden = conferir;
    $('importar-conferir').hidden = !conferir;
    $('btn-outro-arquivo').hidden = !conferir;
    if (!conferir) {
      $('btn-confirmar-importar').hidden = true;
      $('importar-arquivo').value = '';
      linhasCsv = [];
    }
  }

  function mostrarAjudaImportar(aberta) {
    $('importar-ajuda').hidden = !aberta;
    $('btn-ajuda-importar').setAttribute('aria-expanded', String(aberta));
  }
  $('btn-ajuda-importar').addEventListener('click', () => mostrarAjudaImportar($('importar-ajuda').hidden));

  $('btn-importar').addEventListener('click', () => {
    etapaImportar(false);
    mostrarAjudaImportar(false);
    mostrarErro($('importar-erro'), '');
    $('dlg-importar').showModal();
  });
  $('btn-outro-arquivo').addEventListener('click', () => { etapaImportar(false); mostrarErro($('importar-erro'), ''); });

  $('btn-modelo-csv').addEventListener('click', () => {
    // BOM e ponto e vírgula: abre certo no Excel em português
    const csv = '\uFEFFnome;apartamento;bloco;whatsapp\r\nAna Souza;402;B;(44) 99999-9999\r\n';
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    el('a', { href: url, download: 'moradores-modelo.csv' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  $('importar-arquivo').addEventListener('change', async (ev) => {
    const arquivo = ev.target.files?.[0];
    if (!arquivo) return;
    mostrarErro($('importar-erro'), '');
    try {
      const linhas = window.ChegouCsv.lerMoradores(window.ChegouCsv.decodificar(await arquivo.arrayBuffer()));
      const { resultado } = await api('/moradores/importar', { method: 'POST', json: { linhas, simular: true } });
      linhasCsv = linhas;
      mostrarConferencia(resultado);
    } catch (err) {
      ev.target.value = '';
      mostrarErro($('importar-erro'), err.message);
    }
  });

  function mostrarConferencia(resultado) {
    const novos = resultado.filter((r) => r.situacao === 'NOVO').length;
    const repetidos = resultado.filter((r) => r.situacao === 'JA_CADASTRADO').length;
    const erros = resultado.filter((r) => r.situacao === 'ERRO').length;
    $('importar-resumo').textContent = [
      `${novos} ${novos === 1 ? 'morador novo' : 'moradores novos'}`,
      repetidos ? `${repetidos} já ${repetidos === 1 ? 'cadastrado' : 'cadastrados'}` : '',
      erros ? `${erros} com erro` : '',
    ].filter(Boolean).join(', ') + '.';
    $('importar-linhas').replaceChildren(...resultado.flatMap((r, i) => {
      if (r.situacao === 'NOVO') return [];
      const l = linhasCsv[i];
      const motivo = r.situacao === 'ERRO' ? r.erro : 'Já cadastrado nesse apartamento.';
      return [el('li', {}, el('b', { text: `Linha ${l.linha}${l.nome ? ` (${l.nome})` : ''}: ` }), motivo)];
    }));
    $('importar-enviar').hidden = !novos;
    const btn = $('btn-confirmar-importar');
    btn.hidden = !novos;
    btn.textContent = `Cadastrar ${novos} ${novos === 1 ? 'morador' : 'moradores'}`;
    etapaImportar(true);
  }

  $('btn-confirmar-importar').addEventListener('click', (ev) => {
    executar(ev.currentTarget, $('importar-erro'), async () => {
      const { resultado } = await api('/moradores/importar', { method: 'POST', json: { linhas: linhasCsv } });
      const novos = resultado.filter((r) => r.situacao === 'NOVO').map((r) => r.morador);
      const enviar = $('importar-enviar-check').checked;
      $('dlg-importar').close();
      toast(`${novos.length} ${novos.length === 1 ? 'morador cadastrado' : 'moradores cadastrados'}.`);
      await carregarMoradores();
      if (enviar) enviarCadastros(novos.filter((m) => m.optin_status !== 'RECUSADO'));
    });
  });

  // ---------- Porteiros ----------
  let porteiroAberto = null;

  async function carregarPorteiros() {
    try {
      ({ porteiros } = await api('/porteiros'));
    } catch (err) {
      return avisar(err);
    }
    $('porteiros-vazio').hidden = porteiros.length > 0;
    $('lista-porteiros').replaceChildren(...porteiros.map((p) => el('li', {},
      el('button', { type: 'button', class: 'linha-clicavel', onclick: () => abrirPorteiro(p) },
        el('span', { class: 'item-info' },
          el('span', { class: 'item-nome', text: p.nome }),
          el('span', { class: 'item-meta', text: p.email })),
        el('span', { class: `selo ${p.ativo ? 'ok' : ''}`, text: p.ativo ? 'Ativo' : 'Desativado' })))));
  }

  function abrirPorteiro(p) {
    const f = $('form-porteiro');
    porteiroAberto = p;
    f.reset();
    $('porteiro-titulo').textContent = p ? 'Editar porteiro' : 'Novo porteiro';
    if (p) { f.nome.value = p.nome; f.email.value = p.email; }
    $('porteiro-senha-rotulo').textContent = p ? 'Nova senha (vazio mantém a atual)' : 'Senha';
    $('porteiro-senha-ajuda').textContent = p
      ? 'Ao trocar a senha, o porteiro sai de todos os aparelhos e entra com a nova.'
      : 'Pelo menos 8 caracteres. Anote e passe ao porteiro: ela não aparece de novo.';
    $('porteiro-extras').hidden = !p;
    if (p) {
      $('btn-ativo-porteiro').textContent = p.ativo ? 'Desativar porteiro' : 'Reativar porteiro';
      $('btn-ativo-porteiro').classList.toggle('perigo', p.ativo);
    }
    mostrarErro($('porteiro-erro'), '');
    $('dlg-porteiro').showModal();
    if (!p) f.nome.focus();
  }
  $('btn-novo-porteiro').addEventListener('click', () => abrirPorteiro(null));

  $('btn-gerar-senha').addEventListener('click', () => {
    const letras = 'abcdefghjkmnpqrstuvwxyz23456789'; // sem os que se confundem (0/o, 1/l/i)
    const bytes = crypto.getRandomValues(new Uint8Array(12));
    const senha = [...bytes].map((b) => letras[b % letras.length]).join('');
    $('form-porteiro').senha.value = senha.replace(/(.{4})(?=.)/g, '$1-');
  });

  $('form-porteiro').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const f = ev.currentTarget;
    const p = porteiroAberto;
    const json = { nome: f.nome.value, email: f.email.value };
    if (!p || f.senha.value) json.senha = f.senha.value;
    executar(f.querySelector('[type=submit]'), $('porteiro-erro'), async () => {
      const r = await api(p ? `/porteiros/${p.id_usuario}` : '/porteiros', { method: p ? 'PUT' : 'POST', json });
      $('dlg-porteiro').close();
      toast(`Cadastro de ${r.porteiro.nome} ${p ? 'atualizado' : 'feito'}.`);
      carregarPorteiros();
    });
  });

  $('btn-ativo-porteiro').addEventListener('click', (ev) => {
    const p = porteiroAberto;
    if (p.ativo && !window.confirm(`Desativar ${p.nome}? O acesso à portaria acaba na hora.`)) return;
    executar(ev.currentTarget, $('porteiro-erro'), async () => {
      await api(`/porteiros/${p.id_usuario}`, { method: 'PUT', json: { ativo: !p.ativo } });
      $('dlg-porteiro').close();
      toast(`Cadastro de ${p.nome} ${p.ativo ? 'desativado' : 'reativado'}.`);
      carregarPorteiros();
    });
  });

  // ---------- Encomendas ----------
  const STATUS_ENCOMENDA = { AGUARDANDO: ['Aguardando', 'aviso'], RETIRADA: ['Retirada', 'ok'], CANCELADA: ['Cancelada', ''] };
  const MODELOS = { encomenda_recebida: 'Aviso de chegada', aviso_aguardando: 'Lembrete', aviso_retirada: 'Confirmação da retirada' };
  const STATUS_MENSAGEM = {
    ENVIANDO: ['Enviando', ''], ENVIADA: ['Enviada', ''], ENTREGUE: ['Entregue', 'ok'], LIDA: ['Lida', 'ok'],
    FALHOU: ['Falhou', 'erro-selo'], RECEBIDA: ['Resposta', 'aviso'],
  };
  let encomendasSeq = 0;
  let encomendasTotal = 0;

  async function carregarEncomendas({ mais = false } = {}) {
    const seq = ++encomendasSeq;
    const q = new URLSearchParams({ limit: PAGINA_ENCOMENDAS, offset: mais ? encomendasTotal : 0 });
    if ($('encomendas-filtro').value) q.set('status', $('encomendas-filtro').value);
    if ($('encomendas-busca').value.trim()) q.set('busca', $('encomendas-busca').value.trim());
    let rows;
    try { ({ encomendas: rows } = await api(`/encomendas?${q}`)); } catch (err) { return avisar(err); }
    if (seq !== encomendasSeq) return; // a busca já mudou
    encomendasTotal = (mais ? encomendasTotal : 0) + rows.length;
    const itens = rows.map(itemEncomenda);
    if (mais) $('lista-encomendas').append(...itens);
    else $('lista-encomendas').replaceChildren(...itens);
    $('encomendas-vazio').hidden = encomendasTotal > 0;
    $('encomendas-mais').hidden = rows.length < PAGINA_ENCOMENDAS;
  }

  function itemEncomenda(e) {
    const img = el('img', { alt: '' });
    carregarFoto(`/encomendas/${e.id_encomenda}/foto`).then((url) => { if (url) img.src = url; });
    const [texto, classe] = STATUS_ENCOMENDA[e.status];
    const nome = e.morador_nome || e.destinatario;
    return el('li', {}, el('button', { type: 'button', class: 'linha-clicavel', onclick: () => abrirEncomenda(e.id_encomenda) },
      el('span', { class: 'item-foto' }, img),
      el('span', { class: 'item-info' },
        el('span', { class: 'item-num', text: e.numero }),
        el('span', { class: 'item-meta', text: [unidade(e), nome].filter(Boolean).join(' · ') }),
        el('span', { class: 'item-meta', text: e.status === 'RETIRADA' ? `Retirada ${quando(e.retirada_em)}` : `Chegou ${quando(e.recebida_em)}` })),
      el('span', { class: `selo ${classe}`, text: texto })));
  }

  let buscaTimer;
  $('encomendas-busca').addEventListener('input', () => {
    clearTimeout(buscaTimer);
    buscaTimer = setTimeout(() => carregarEncomendas(), 300);
  });
  $('encomendas-filtro').addEventListener('change', () => carregarEncomendas());
  $('encomendas-mais').addEventListener('click', () => carregarEncomendas({ mais: true }));

  function textoMensagem(g) {
    if (g.direcao === 'OUT') return MODELOS[g.template] || g.template;
    return 'Respondeu pelo WhatsApp';
  }

  let detalheSeq = 0;
  async function abrirEncomenda(id) {
    const seq = ++detalheSeq;
    let dados;
    try { dados = await api(`/encomendas/${id}`); } catch (err) { return avisar(err); }
    if (seq !== detalheSeq) return;
    const { encomenda: e, mensagens } = dados;
    $('encomenda-titulo').textContent = `${e.numero} · ${unidade(e)}`;
    const alerta = { NAO_E_MINHA: 'Morador disse que a encomenda não é dessa unidade', NAO_RECONHECE: 'Morador não reconhece a retirada' }[e.alerta];
    const por = (nome) => (nome ? `, por ${nome}` : '');
    const campos = [
      ['Situação', STATUS_ENCOMENDA[e.status][0]],
      ['Morador', e.morador_nome],
      ['Nome na etiqueta', e.destinatario],
      ['Remetente', e.remetente],
      ['Transportadora', e.transportadora],
      ['Rastreio', e.codigo_rastreio],
      ['Chegou', `${quando(e.recebida_em)}${por(e.recebeu_nome)}`],
      ['Retirada', e.retirada_em && `${quando(e.retirada_em)}${por(e.entregou_nome)}`],
      ['Quem retirou', e.retirado_por],
      ['Sem código', e.justificativa_sem_codigo],
      ['Alerta', alerta && `${alerta} (${quando(e.alerta_em)})`],
      ['Alerta resolvido', e.alerta_resolvido_em && `${quando(e.alerta_resolvido_em)}${por(e.resolveu_nome)}`],
    ];
    $('encomenda-dados').replaceChildren(...campos.filter(([, v]) => v)
      .flatMap(([k, v]) => [el('dt', { text: k }), el('dd', { text: v })]));
    $('encomenda-sem-mensagens').hidden = mensagens.length > 0;
    $('encomenda-mensagens').replaceChildren(...mensagens.map((g) => {
      const [texto, classe] = STATUS_MENSAGEM[g.status];
      return el('li', {},
        el('span', {}, textoMensagem(g), el('small', { text: `${g.morador_nome || telefone(g.whatsapp)} · ${quando(g.created_at)}` }),
          g.erro ? el('small', { text: g.erro }) : null),
        el('span', { class: `selo ${classe}`, text: texto }));
    }));
    const foto = $('encomenda-foto');
    foto.hidden = true;
    foto.removeAttribute('src');
    // A janela da foto ampliada fica atrás de um dialog aberto: fecha este antes.
    foto.onclick = () => { $('dlg-encomenda').close(); ampliar(id); };
    $('dlg-encomenda').showModal();
    const url = await carregarFoto(`/encomendas/${id}/foto`);
    if (url && seq === detalheSeq) { foto.src = url; foto.hidden = false; }
  }

  // ---------- Relatório de entregas ----------
  const entregas = relatorioEntregas({
    item(e) {
      const img = el('img', { alt: '' });
      carregarFoto(`/encomendas/${e.id_encomenda}/foto`).then((url) => { if (url) img.src = url; });
      const meta = [e.morador_nome || e.destinatario, e.remetente || e.transportadora].filter(Boolean).join(' · ');
      return el('li', {}, el('button', { type: 'button', class: 'linha-clicavel', onclick: () => abrirEncomenda(e.id_encomenda) },
        el('span', { class: 'item-foto' }, img),
        el('span', { class: 'item-info' },
          el('span', { class: 'item-nome', text: unidade(e) }),
          meta ? el('span', { class: 'item-meta', text: meta }) : null,
          el('span', { class: 'item-meta', text: `Para ${e.retirado_por}, ${quando(e.retirada_em)}` }),
          el('span', { class: 'item-meta', text: `Porteiro: ${e.entregou_nome || 'não informado'}` }),
          semCodigo(e))));
    },
  });

  async function abrirEntregas() {
    entregas.carregar();
    try {
      const { entregadores } = await api('/encomendas/entregadores');
      const select = $('entregas-porteiro');
      const escolhido = select.value;
      select.replaceChildren(select.options[0], ...entregadores.map((u) => el('option', { value: u.id_usuario, text: u.nome })));
      select.value = escolhido;
    } catch (err) {
      avisar(err);
    }
  }

  // ---------- Alertas ----------
  async function carregarAlertas() {
    try {
      const { alertas } = await api('/encomendas/alertas');
      $('contador-alertas').textContent = String(alertas.length);
      $('contador-alertas').hidden = !alertas.length;
      $('alertas-vazio').hidden = alertas.length > 0;
      $('lista-alertas').replaceChildren(...alertas.map((e) => itemAlerta(e, carregarAlertas, { mostrarNumero: true })));
    } catch (err) {
      if (abaAtual() === 'alertas') avisar(err);
    }
  }

  // ---------- Ajustes ----------
  const formAjustes = $('form-ajustes');

  function preencherAjustes(c) {
    formAjustes.nome.value = c.nome;
    formAjustes.avisar_todos.checked = c.avisar_todos;
    formAjustes.lembrete.checked = c.lembrete_max > 0;
    formAjustes.lembrete_horas.value = c.lembrete_horas;
    formAjustes.lembrete_max.value = c.lembrete_max || 1;
    resumirLembrete();
  }

  async function carregarAjustes() {
    mostrarErro($('ajustes-erro'), '');
    try { preencherAjustes((await api('/condominio')).condominio); } catch (err) { avisar(err); }
  }

  function resumirLembrete() {
    const ligado = formAjustes.lembrete.checked;
    $('lembrete-campos').hidden = !ligado;
    const horas = Number(formAjustes.lembrete_horas.value);
    const vezes = Number(formAjustes.lembrete_max.value);
    let texto = 'Lembrete desligado: o morador recebe só o aviso de chegada e a confirmação da retirada.';
    if (ligado && vezes === 1) texto = `Um lembrete, ${horas}h depois da chegada, se ninguém retirar.`;
    else if (ligado) texto = `Um lembrete a cada ${horas}h até a retirada, no máximo ${vezes}.`;
    if (ligado) texto += ' Vale também para as encomendas que já estão na portaria.';
    $('lembrete-resumo').textContent = texto;
  }
  formAjustes.addEventListener('input', resumirLembrete);

  formAjustes.addEventListener('submit', (ev) => {
    ev.preventDefault();
    executar(formAjustes.querySelector('[type=submit]'), $('ajustes-erro'), async () => {
      const json = { nome: formAjustes.nome.value, avisar_todos: formAjustes.avisar_todos.checked, lembrete_max: 0 };
      if (formAjustes.lembrete.checked) {
        json.lembrete_horas = Number(formAjustes.lembrete_horas.value);
        json.lembrete_max = Number(formAjustes.lembrete_max.value);
        if (!Number.isInteger(json.lembrete_horas) || json.lembrete_horas < 1 || json.lembrete_horas > 720) {
          throw new Error('Informe as horas do lembrete, de 1 a 720.');
        }
        if (!Number.isInteger(json.lembrete_max) || json.lembrete_max < 1 || json.lembrete_max > 10) {
          throw new Error('Informe a quantidade de lembretes, de 1 a 10.');
        }
      }
      preencherAjustes((await api('/condominio', { method: 'PUT', json })).condominio);
      toast('Ajustes salvos.');
    });
  });

  const inicio = window.ChegouPainel({ abrirEncomenda, aoErro: avisar });

  conta.aoExpirar = sair;
  iniciar();
})();
