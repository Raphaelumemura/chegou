// Chegou · app da portaria (login, registrar encomenda com foto, aguardando retirada, baixa, minhas entregas e alertas).
// O número da encomenda é o código de segurança do morador: nenhuma tela daqui mostra, nem a API manda ao porteiro.
// O celular registra tudo sozinho ou só tira a foto, que entra na fila e aparece no computador da portaria.
// Sem build: JavaScript puro servido como arquivo estático em chegou.k7.app.br/app/.
// Sessão, API e montagem da tela vêm de comum.js.
(function () {
  'use strict';

  const {
    $, conta, salvarSessao, api, mostrarErro, toast, unidade, quando, el, semAcento, carregarFoto, ampliar, limparFotos,
    itemAlerta, semCodigo, relatorioEntregas,
  } = window.Chegou;
  const FOTO_MAX_LADO = 1600;
  const FOTO_QUALIDADE = 0.82;
  const ATUALIZAR_MS = 60 * 1000;
  const FILA_MS = 4 * 1000;

  let encomendas = [];
  let fotoBlob = null;
  let timerAtualizar = null;
  let timerFila = null;
  let fila = [];            // fotos do celular à espera de registro
  let fotoFila = null;      // id da foto da fila que está no formulário (null = foto tirada aqui)
  let enviando = false;
  let moradores = [];
  let moradorId = null;     // para quem é a encomenda; null = só se sabe o apartamento
  let avisarTodos = false;  // configuração do condomínio: avisa sempre todos do apartamento
  const celular = window.matchMedia('(max-width: 640px), (pointer: coarse)');

  function normalizarNumero(v) {
    const so = String(v || '').toUpperCase().replace(/^ENC-?/, '').replace(/\D/g, '');
    return so ? `ENC-${so.padStart(4, '0')}` : '';
  }

  // ---------- Navegação ----------
  function iniciar() {
    if (!conta.sessao?.token) {
      $('tela-app').hidden = true;
      $('tela-login').hidden = false;
      pararAtualizacao();
      setTimeout(() => $('form-login').email.focus(), 0);
      return;
    }
    $('tela-login').hidden = true;
    $('tela-app').hidden = false;
    const u = conta.sessao.usuario || {};
    $('usuario-nome').textContent = u.nome ? `${u.nome}${u.papel === 'admin' ? ' (admin)' : ''}` : '';
    $('link-admin').hidden = u.papel !== 'admin';
    abrirAba();
    carregarEncomendas();
    carregarAlertas();
    iniciarAtualizacao();
  }

  function abrirAba() {
    const pedida = location.hash.slice(1);
    const aba = ['registrar', 'portaria', 'entregues', 'alertas'].includes(pedida) ? pedida : 'registrar';
    document.querySelectorAll('.abas a').forEach((a) => {
      a.classList.toggle('ativa', a.dataset.aba === aba);
      if (a.dataset.aba === aba) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
      $(`aba-${a.dataset.aba}`).hidden = a.dataset.aba !== aba;
    });
    if (aba === 'portaria') { limparRetirada(); carregarEncomendas(); }
    if (aba === 'entregues') entregas.carregar();
    if (aba === 'alertas') carregarAlertas();
    if (aba === 'registrar') { carregarFila(); carregarMoradores(); }
  }

  function sair(msg) {
    salvarSessao(null);
    limparFotos();
    encomendas = [];
    fila = [];
    moradores = [];
    limparFormulario();
    $('resultado').hidden = true;
    $('form-encomenda').hidden = false;
    limparRetirada();
    entregas.limpar();
    $('dlg-entrega').close();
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
  window.addEventListener('hashchange', () => { if (conta.sessao?.token) abrirAba(); });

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
    if (!unidadeDigitada) moradorId = leitura?.id_morador ?? null;
    else if (!moradorId && leitura?.id_morador && mesmaUnidade(leitura)) moradorId = leitura.id_morador;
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

  /** A unidade digitada é a mesma da leitura? */
  function mesmaUnidade(m) {
    const f = $('form-encomenda');
    const igual = (a, b) => (a || '').trim().toLowerCase() === (b || '').trim().toLowerCase();
    return igual(f.apartamento.value, m.apartamento) && igual(f.bloco.value, m.bloco);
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
    if (ev.target.name === 'apartamento' || ev.target.name === 'bloco') moradorId = null;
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
    if (!conta.sessao?.token || enviando) return;
    let fotos;
    try { ({ fotos } = await api('/fotos')); } catch { return; } // tenta de novo na próxima rodada
    if (enviando || !conta.sessao?.token) return;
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

  async function carregarMoradores() {
    try { ({ moradores } = await api('/moradores')); } catch { /* o apartamento ainda pode ser digitado */ }
    try { avisarTodos = (await api('/condominio')).condominio.avisar_todos; } catch { /* só muda o texto de quem recebe */ }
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

  // O nome escolhido traz o apartamento, e o aviso vai para o WhatsApp dele.
  function escolherMorador(m) {
    const f = $('form-encomenda');
    f.apartamento.value = m.apartamento;
    f.bloco.value = m.bloco || '';
    moradorId = m.id_morador;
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
  function atualizarDestinos(espera = 350) {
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
        const dono = avisarTodos ? null : daUnidade.find((m) => m.id_morador === moradorId);
        out.classList.toggle('aviso', dono ? dono.optin_status === 'RECUSADO' : recebem.length === 0);
        if (dono) {
          out.textContent = dono.optin_status === 'RECUSADO'
            ? `${dono.nome} pediu para não receber avisos. A encomenda fica registrada, mas ninguém é avisado.`
            : `Vai avisar no WhatsApp só ${dono.nome}.`;
        } else if (recebem.length) {
          const nomes = recebem.map((m) => m.nome.split(' ')[0]).join(', ');
          out.textContent = recebem.length > 1 && !avisarTodos
            ? `Para quem é? Sem escolher, o aviso vai para todos do apartamento: ${nomes}.`
            : `Vai avisar no WhatsApp: ${nomes}.`;
        } else if (daUnidade.length) {
          out.textContent = 'Os moradores desse apartamento pediram para não receber avisos. A encomenda fica registrada mesmo assim.';
        } else {
          const outrosBlocos = [...new Set(doApto.map((m) => m.bloco).filter(Boolean))];
          out.textContent = outrosBlocos.length && !bloco
            ? `Esse apartamento existe nos blocos ${outrosBlocos.join(', ')}. Informe o bloco.`
            : 'Nenhum morador cadastrado nesse apartamento. A encomenda fica registrada, mas ninguém recebe aviso.';
        }
        if (daUnidade.length > 1 && !avisarTodos) out.append(opcoesDeMorador(daUnidade, dono));
        out.hidden = false;
      } catch {
        if (seq === destinosSeq) out.hidden = true;
      }
    }, espera);
  }
  /** Botões com os moradores da unidade, para dizer de quem é a encomenda. */
  function opcoesDeMorador(daUnidade, dono) {
    const opcao = (texto, id) => el('button', {
      type: 'button', 'aria-pressed': String((dono?.id_morador ?? null) === id), text: texto,
      onclick: () => { moradorId = id; atualizarDestinos(0); },
    });
    return el('div', { class: 'destinos-opcoes', role: 'group', 'aria-label': 'Para quem é a encomenda' },
      ...daUnidade.map((m) => opcao(m.nome, m.id_morador)), opcao('Todos do apartamento', null));
  }
  $('apartamento').addEventListener('input', () => atualizarDestinos());
  $('bloco').addEventListener('input', () => atualizarDestinos());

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
    if (moradorId) form.append('id_morador', String(moradorId));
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
    const enviados = avisos.filter((a) => a.ok).length;
    const falhas = avisos.length - enviados;
    let txt;
    if (!avisos.length) txt = `${unidade(encomenda)}. Ninguém foi avisado: não há morador cadastrado para receber. Na retirada, use “Entregar sem código”.`;
    else if (!falhas) txt = `${unidade(encomenda)}. Aviso enviado no WhatsApp para ${enviados} ${enviados === 1 ? 'morador' : 'moradores'}, com o número para a retirada.`;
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
    if (!conta.sessao?.token) return;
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
    const filtradas = encomendas.filter((e) => !termo
      || [e.apartamento, e.bloco, e.morador_nome, e.destinatario, e.remetente, e.codigo_rastreio]
        .some((v) => v && String(v).toLowerCase().includes(termo)));
    $('total-aguardando').textContent = encomendas.length ? `(${encomendas.length})` : '';
    $('lista-vazia').hidden = encomendas.length > 0;
    $('lista').replaceChildren(...filtradas.map(itemEncomenda));
  }

  /** Sem o número da encomenda: quem informa é o morador na retirada. */
  function itemEncomenda(e) {
    const img = el('img', { alt: `Foto da encomenda, ${unidade(e)}`, loading: 'lazy' });
    carregarFoto(`/encomendas/${e.id_encomenda}/foto`).then((url) => { if (url) img.src = url; });
    const fotoBtn = el('button', { type: 'button', class: 'item-foto', 'aria-label': 'Ampliar foto', onclick: () => ampliar(e.id_encomenda) }, img);

    const nome = e.morador_nome || e.destinatario;
    const meta = [nome, e.remetente || e.transportadora].filter(Boolean).join(' · ');
    const info = el('div', { class: 'item-info' },
      el('div', { class: 'item-apto', text: unidade(e) }),
      meta ? el('div', { class: 'item-meta', text: meta }) : null,
      el('div', { class: 'item-meta', text: `Chegou ${quando(e.recebida_em)}` }),
      e.alerta === 'NAO_E_MINHA' && !e.alerta_resolvido_em ? el('span', { class: 'alerta', text: 'Morador avisou: não é minha' }) : null,
    );
    const btn = el('button', { type: 'button', class: 'btn btn-sec', text: 'Entregar', onclick: () => abrirEntrega(e) });
    return el('li', { class: 'item' }, fotoBtn, info, btn);
  }

  function limparRetirada() {
    $('form-retirada').reset();
    mostrarErro($('retirada-erro'), '');
    $('retirada-ok').hidden = true;
  }

  const confirmacao = (avisos) => ((avisos || []).some((a) => a.ok)
    ? 'A confirmação foi enviada no WhatsApp.' : 'Nenhum morador recebeu a confirmação no WhatsApp.');

  // ---------- Entregar uma encomenda da lista ----------
  // O número nunca vem preenchido: quem informa é o morador. Sem ele, a entrega exige o motivo.
  const formEntrega = $('form-entrega');
  let entregando = null; // encomenda aberta na janela
  let semNumero = false;

  function abrirEntrega(e) {
    entregando = e;
    limparRetirada();
    formEntrega.reset();
    $('entrega-titulo').textContent = `Entregar: ${unidade(e)}`;
    $('entrega-dados').textContent = [e.morador_nome || e.destinatario, e.remetente || e.transportadora, `chegou ${quando(e.recebida_em)}`]
      .filter(Boolean).join(' · ');
    modoEntrega(false);
    $('dlg-entrega').showModal();
    formEntrega.numero.focus();
  }

  function modoEntrega(sem) {
    semNumero = sem;
    $('entrega-com').hidden = sem;
    $('entrega-sem').hidden = !sem;
    $('btn-entregar').textContent = sem ? 'Confirmar sem código' : 'Confirmar entrega';
    $('btn-sem-codigo').textContent = sem ? 'Tenho o código' : 'Entregar sem código';
    mostrarErro($('entrega-erro'), '');
    mostrarOutroMotivo();
  }

  function mostrarOutroMotivo() { $('motivo-texto').hidden = !$('motivo-outro').checked; }

  $('btn-sem-codigo').addEventListener('click', () => modoEntrega(!semNumero));
  $('btn-fechar-entrega').addEventListener('click', () => $('dlg-entrega').close());
  $('entrega-sem').addEventListener('change', (ev) => {
    if (ev.target.name !== 'motivo') return;
    mostrarErro($('entrega-erro'), '');
    mostrarOutroMotivo();
    if ($('motivo-outro').checked) $('motivo-texto').focus();
  });

  formEntrega.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = formEntrega;
    const alvo = entregando;
    const erro = $('entrega-erro');
    const quem = f.retirado_por.value.trim();
    const json = { retirado_por: quem };
    if (semNumero) {
      const marcado = f.querySelector('[name=motivo]:checked');
      if (!marcado) return mostrarErro(erro, 'Escolha o motivo da entrega sem código.');
      json.sem_codigo = true;
      json.justificativa = marcado.value || f.outro.value.trim();
      if (json.justificativa.length < 5) { f.outro.focus(); return mostrarErro(erro, 'Escreva o motivo da entrega sem código.'); }
    } else {
      json.numero = normalizarNumero(f.numero.value);
      if (!json.numero) { f.numero.focus(); return mostrarErro(erro, 'Informe o número da encomenda.'); }
    }
    if (!quem) { f.retirado_por.focus(); return mostrarErro(erro, 'Informe quem retirou.'); }
    mostrarErro(erro, '');
    const btn = $('btn-entregar');
    btn.disabled = true;
    try {
      const { encomenda, avisos } = await api(`/encomendas/${alvo.id_encomenda}/entrega`, { method: 'POST', json });
      if (entregando === alvo) $('dlg-entrega').close();
      toast(`${unidade(encomenda)}: entregue para ${quem}. ${confirmacao(avisos)}`);
    } catch (err) {
      mostrarErro(erro, err.message);
    } finally {
      btn.disabled = false;
    }
    carregarEncomendas();
  });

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
      ok.textContent = `Encomenda do ${unidade(encomenda)} entregue para ${quem}. ${confirmacao(avisos)}`;
      ok.hidden = false;
      carregarEncomendas();
    } catch (err) {
      mostrarErro(erro, err.status === 404
        ? 'Nenhuma encomenda aguardando com esse número. Confira com o morador.'
        : err.message);
    } finally {
      btn.disabled = false;
    }
  });

  // ---------- Minhas entregas ----------
  const entregas = relatorioEntregas({
    fixos: { minhas: 1 }, // o porteiro só vê as dele de qualquer jeito; vale para o admin que entra aqui
    item(e) {
      const img = el('img', { alt: `Foto da encomenda, ${unidade(e)}`, loading: 'lazy' });
      carregarFoto(`/encomendas/${e.id_encomenda}/foto`).then((url) => { if (url) img.src = url; });
      const meta = [e.morador_nome || e.destinatario, e.remetente || e.transportadora].filter(Boolean).join(' · ');
      return el('li', { class: 'item' },
        el('button', { type: 'button', class: 'item-foto', 'aria-label': 'Ampliar foto', onclick: () => ampliar(e.id_encomenda) }, img),
        el('div', { class: 'item-info' },
          el('div', { class: 'item-apto', text: unidade(e) }),
          meta ? el('div', { class: 'item-meta', text: meta }) : null,
          el('div', { class: 'item-meta', text: `Para ${e.retirado_por}, ${quando(e.retirada_em)}` }),
          semCodigo(e)));
    },
  });

  // ---------- Alertas ----------
  async function carregarAlertas() {
    if (!conta.sessao?.token) return;
    try {
      const { alertas } = await api('/encomendas/alertas');
      const c = $('contador-alertas');
      c.textContent = String(alertas.length);
      c.hidden = alertas.length === 0;
      $('alertas-vazio').hidden = alertas.length > 0;
      $('lista-alertas').replaceChildren(...alertas.map((e) => itemAlerta(e, () => { carregarAlertas(); carregarEncomendas(); })));
    } catch (err) {
      if (err.status !== 401 && !$('aba-alertas').hidden) toast(err.message);
    }
  }

  conta.aoExpirar = sair;
  renderFila();
  iniciar();
})();
