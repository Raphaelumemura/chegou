// Teste de ponta a ponta com Postgres de verdade e a Meta simulada (fetch interceptado).
// Requer TEST_DATABASE_URL-like envs: DB_HOST, DB_PORT, DB_NAME, DB_USER. Pulado se DB_NAME não estiver definido.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const os = require('os');
const path = require('path');
const fs = require('fs');

const temBanco = Boolean(process.env.DB_NAME);

process.env.JWT_SECRET = 'x'.repeat(40);
process.env.META_ACCESS_TOKEN = 'token-teste';
process.env.META_APP_SECRET = 'app-secret-teste';
process.env.META_WEBHOOK_VERIFY_TOKEN = 'verifica';
process.env.META_PHONE_NUMBER_ID = 'PHONE1';
process.env.META_WABA_ID = 'WABA1';
process.env.UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'chegou-up-'));
process.env.LEMBRETE_ENABLED = 'false';
process.env.TESTES_CHAVE = 'c'.repeat(40);
process.env.SITE_URL = 'https://site.teste';
process.env.BRABO_ACESSO_URL = 'https://brabo.teste/acesso';

// ---- Meta simulada ----
const chamadas = [];
let seq = 0;
const fetchReal = global.fetch;
const acessos = []; // o que o Chegou pediu para o Brabo entregar
let braboFora = false;
global.fetch = async (url, opts = {}) => {
  if (String(url) === process.env.BRABO_ACESSO_URL) {
    if (braboFora) return new Response('{}', { status: 502 });
    acessos.push({ chave: opts.headers['X-Chegou-Chave'], ...JSON.parse(opts.body) });
    return new Response('{"ok":true}', { status: 200 });
  }
  if (!String(url).startsWith('https://graph.facebook.com/')) return fetchReal(url, opts);
  const isJson = typeof opts.body === 'string';
  const body = isJson ? JSON.parse(opts.body) : opts.body;
  chamadas.push({ url: String(url), body });
  // Como a Meta de verdade: language precisa ser objeto com code
  if (body?.template && !body.template.language?.code) {
    return new Response(JSON.stringify({ error: { code: 100, message: "JSON schema constraint 'type' template.language" } }), { status: 400 });
  }
  const resp = String(url).endsWith('/media') ? { id: `MEDIA${++seq}` } : { messages: [{ id: `wamid.${++seq}` }] };
  return new Response(JSON.stringify(resp), { status: 200, headers: { 'Content-Type': 'application/json' } });
};
const enviados = (nome) => chamadas.filter((c) => c.body?.template?.name === nome);
const textos = () => chamadas.filter((c) => c.body?.type === 'text');

let server;
let base;
let pool;

async function api(method, url, { token, json, form, headers = {} } = {}) {
  const h = { ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  let body;
  if (json) {
    h['Content-Type'] = 'application/json';
    body = JSON.stringify(json);
  } else if (form) body = form;
  const res = await fetchReal(`${base}${url}`, { method, headers: h, body });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}

async function webhook(payload, { assinatura = true } = {}) {
  const raw = JSON.stringify(payload);
  const sig = `sha256=${crypto.createHmac('sha256', process.env.META_APP_SECRET).update(raw).digest('hex')}`;
  const res = await fetchReal(`${base}/api/webhook/meta`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(assinatura ? { 'X-Hub-Signature-256': sig } : {}) },
    body: raw,
  });
  await new Promise((r) => setTimeout(r, 150)); // processamento é assíncrono
  return res.status;
}

const envelope = (value) => ({
  object: 'whatsapp_business_account',
  entry: [{ id: 'WABA1', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', ...value } }] }],
});
const botao = (from, payload, text = 'x') => envelope({ messages: [{ from, id: `in.${++seq}`, type: 'button', button: { payload, text } }] });

function fotoForm(campos) {
  const f = new FormData();
  f.append('foto', new Blob([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])], { type: 'image/jpeg' }), 'caixa.jpg');
  for (const [k, v] of Object.entries(campos)) f.append(k, v);
  return f;
}

test('fluxo completo do Chegou', { skip: !temBanco && 'defina DB_* para rodar' }, async (t) => {
  pool = require('../src/db/pool');
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await require('../src/db/migrate').migrate({ log: () => {} });

  const bcrypt = require('bcryptjs');
  const condRepo = require('../src/repositories/condominiosRepository');
  const userRepo = require('../src/repositories/usuariosRepository');
  const c1 = await condRepo.create({ nome: 'Condomínio Jardim das Flores' });
  const c2 = await condRepo.create({ nome: 'Edifício Vizinho' });
  const hash = await bcrypt.hash('senha-123', 4);
  await userRepo.create({ id_condominio: c1.id_condominio, nome: 'Síndico', email: 'sindico@a.com', senha_hash: hash, papel: 'admin' });
  await userRepo.create({ id_condominio: c1.id_condominio, nome: 'Porteiro', email: 'porteiro@a.com', senha_hash: hash, papel: 'porteiro' });
  await userRepo.create({ id_condominio: c2.id_condominio, nome: 'Outro', email: 'outro@b.com', senha_hash: hash, papel: 'admin' });

  const { createApp } = require('../src/app');
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    server.close();
    await pool.end();
  });

  const login = async (email) => (await api('POST', '/api/auth/login', { json: { email, senha: 'senha-123' } })).data.token;
  const admin = await login('sindico@a.com');
  const porteiro = await login('porteiro@a.com');
  const outro = await login('outro@b.com');

  await t.test('login e proteção', async () => {
    assert.equal((await api('POST', '/api/auth/login', { json: { email: 'sindico@a.com', senha: 'errada' } })).status, 401);
    assert.equal((await api('GET', '/api/encomendas')).status, 401);
    assert.equal((await api('GET', '/api/encomendas', { token: 'lixo' })).status, 401);
  });

  await t.test('verificação do webhook (hub.challenge)', async () => {
    const ok = await api('GET', '/api/webhook/meta?hub.mode=subscribe&hub.verify_token=verifica&hub.challenge=123');
    assert.equal(ok.status, 200);
    assert.equal(ok.data, 123);
    assert.equal((await api('GET', '/api/webhook/meta?hub.mode=subscribe&hub.verify_token=errado&hub.challenge=1')).status, 403);
  });

  await t.test('config do lembrete: padrão 24h, só admin altera, valida limites', async () => {
    const g = await api('GET', '/api/condominio', { token: porteiro });
    assert.equal(g.data.condominio.lembrete_horas, 24);
    assert.equal(g.data.condominio.lembrete_max, 1);
    assert.equal((await api('PUT', '/api/condominio', { token: porteiro, json: { lembrete_horas: 12 } })).status, 403);
    assert.equal((await api('PUT', '/api/condominio', { token: admin, json: { lembrete_horas: 0 } })).status, 400);
    const u = await api('PUT', '/api/condominio', { token: admin, json: { lembrete_horas: 24, lembrete_max: 2 } });
    assert.equal(u.data.condominio.lembrete_max, 2);
  });

  let ana;
  let beto;
  await t.test('cadastro de morador manda o cadastro_morador', async () => {
    assert.equal((await api('POST', '/api/moradores', { token: admin, json: { nome: 'Ana', whatsapp: '123', apartamento: '402' } })).status, 400);
    const r = await api('POST', '/api/moradores', { token: admin, json: { nome: 'Ana Souza', whatsapp: '(44) 99143-5168', apartamento: '402' } });
    assert.equal(r.status, 201);
    ana = r.data.morador;
    assert.equal(ana.whatsapp, '5544991435168');
    assert.equal(r.data.boas_vindas.ok, true);
    const env = enviados('cadastro_morador');
    assert.equal(env.length, 1);
    assert.equal(env[0].body.to, '5544991435168');
    assert.equal(env[0].url, 'https://graph.facebook.com/v27.0/PHONE1/messages');
    const r2 = await api('POST', '/api/moradores', { token: admin, json: { nome: 'Beto', whatsapp: '44988887777', apartamento: '402', enviar_boas_vindas: false } });
    beto = r2.data.morador;
    assert.equal(enviados('cadastro_morador').length, 1);
  });

  await t.test('webhook sem assinatura válida é recusado', async () => {
    assert.equal(await webhook(botao('554491435168', `OPTIN:${ana.id_morador}`), { assinatura: false }), 401);
  });

  await t.test('botão "Ok, quero receber" confirma o opt-in (número sem o 9 também)', async () => {
    assert.equal(await webhook(botao('554491435168', `OPTIN:${ana.id_morador}`)), 200);
    const { rows } = await pool.query('SELECT optin_status FROM moradores WHERE id_morador = $1', [ana.id_morador]);
    assert.equal(rows[0].optin_status, 'ATIVO');
    assert.equal(textos().length, 1);
  });

  await t.test('payload de outro morador não muda nada', async () => {
    await webhook(botao('5544988887777', `OPTOUT:${ana.id_morador}`));
    const { rows } = await pool.query('SELECT optin_status FROM moradores WHERE id_morador = $1', [ana.id_morador]);
    assert.equal(rows[0].optin_status, 'ATIVO');
  });

  const comNumero = async (id) => (await api('GET', `/api/encomendas/${id}`, { token: admin })).data.encomenda;

  let enc;
  await t.test('porteiro registra encomenda com foto e os moradores do apto recebem o aviso', async () => {
    assert.equal((await api('POST', '/api/encomendas', { token: porteiro, json: { apartamento: '402' } })).status, 400);
    const r = await api('POST', '/api/encomendas', { token: porteiro, form: fotoForm({ apartamento: '402', remetente: 'Mercado Livre' }) });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.encomenda.numero, undefined); // só o morador recebe o número
    enc = await comNumero(r.data.encomenda.id_encomenda);
    assert.match(enc.numero, /^ENC-\d{4}$/);
    assert.equal(r.data.avisos.length, 2);
    assert.ok(r.data.avisos.every((a) => a.ok));
    const env = enviados('encomenda_recebida');
    assert.equal(env.length, 2);
    const header = env[0].body.template.components[0];
    assert.equal(header.type, 'header');
    assert.match(header.parameters[0].image.id, /^MEDIA/);
    assert.equal(env[0].body.template.components[1].parameters[5].text, enc.numero);
    assert.ok(chamadas.some((c) => c.url.endsWith('/PHONE1/media')));
  });

  await t.test('outro condomínio não enxerga a encomenda', async () => {
    assert.equal((await api('GET', `/api/encomendas/${enc.id_encomenda}`, { token: outro })).status, 404);
    assert.equal((await api('GET', `/api/encomendas/${enc.id_encomenda}/foto`, { token: outro })).status, 404);
    assert.equal((await api('GET', `/api/encomendas/${enc.id_encomenda}/foto`, { token: porteiro })).status, 200);
    const l = await api('GET', '/api/encomendas', { token: outro });
    assert.equal(l.data.encomendas.length, 0);
  });

  await t.test('status da Meta atualizam a mensagem e não voltam para trás', async () => {
    const { rows: [m] } = await pool.query(
      `SELECT wamid FROM mensagens WHERE id_encomenda = $1 AND id_morador = $2`, [enc.id_encomenda, ana.id_morador]);
    await webhook(envelope({ statuses: [{ id: m.wamid, status: 'read', recipient_id: '554491435168' }] }));
    await webhook(envelope({ statuses: [{ id: m.wamid, status: 'delivered', recipient_id: '554491435168' }] }));
    const d = await api('GET', `/api/encomendas/${enc.id_encomenda}`, { token: porteiro });
    const minha = d.data.mensagens.find((x) => x.id_morador === ana.id_morador);
    assert.equal(minha.status, 'LIDA');
  });

  await t.test('"Não é minha" vira alerta para a portaria', async () => {
    await webhook(botao('5544988887777', `NAO_E_MINHA:${enc.id_encomenda}`));
    const { rows } = await pool.query('SELECT alerta FROM encomendas WHERE id_encomenda = $1', [enc.id_encomenda]);
    assert.equal(rows[0].alerta, 'NAO_E_MINHA');
  });

  await t.test('alerta aparece só para o condomínio dele e some quando a portaria resolve', async () => {
    const url = `/api/encomendas/${enc.id_encomenda}/alerta/resolver`;
    assert.equal((await api('GET', '/api/encomendas/alertas', { token: outro })).data.alertas.length, 0);
    assert.equal((await api('POST', url, { token: outro })).status, 404);
    const l = await api('GET', '/api/encomendas/alertas', { token: porteiro });
    assert.deepEqual(l.data.alertas.map((a) => a.id_encomenda), [enc.id_encomenda]);
    assert.equal((await api('POST', url, { token: porteiro })).status, 200);
    assert.equal((await api('POST', url, { token: porteiro })).status, 404);
    assert.equal((await api('GET', '/api/encomendas/alertas', { token: porteiro })).data.alertas.length, 0);
  });

  await t.test('foto do celular entra na fila e vira encomenda no computador, uma vez só', async () => {
    assert.equal((await api('POST', '/api/fotos', { token: porteiro })).status, 400);
    const f1 = (await api('POST', '/api/fotos', { token: porteiro, form: fotoForm({}) })).data.foto;
    const f2 = (await api('POST', '/api/fotos', { token: porteiro, form: fotoForm({}) })).data.foto;
    const fila = async (token) => (await api('GET', '/api/fotos', { token })).data.fotos.map((f) => f.id_foto);
    assert.deepEqual(await fila(porteiro), [f1.id_foto, f2.id_foto]);
    assert.deepEqual(await fila(outro), []);
    assert.equal((await api('GET', `/api/fotos/${f1.id_foto}/imagem`, { token: outro })).status, 404);
    assert.equal((await api('DELETE', `/api/fotos/${f1.id_foto}`, { token: outro })).status, 404);
    assert.equal((await api('POST', '/api/encomendas', { token: outro, json: { id_foto: f1.id_foto, apartamento: '1' } })).status, 409);
    assert.equal((await api('GET', `/api/fotos/${f1.id_foto}/imagem`, { token: porteiro })).status, 200);

    const dados = { id_foto: f1.id_foto, apartamento: '909', codigo_rastreio: 'EV1BR' };
    const rs = await Promise.all([1, 2].map(() => api('POST', '/api/encomendas', { token: porteiro, json: dados })));
    assert.deepEqual(rs.map((r) => r.status).sort(), [201, 409]);
    const criada = rs.find((r) => r.status === 201).data.encomenda;
    assert.equal(criada.codigo_rastreio, 'EV1BR');
    assert.equal((await api('GET', `/api/encomendas/${criada.id_encomenda}/foto`, { token: porteiro })).status, 200);
    assert.equal((await api('DELETE', `/api/fotos/${f1.id_foto}`, { token: porteiro })).status, 404);
    assert.equal((await api('DELETE', `/api/fotos/${f2.id_foto}`, { token: porteiro })).status, 200);
    assert.deepEqual(await fila(porteiro), []);
  });

  await t.test('leitura da etiqueta: sugere a unidade do cadastro, não paga duas vezes e nunca trava o registro', async () => {
    const f = global.fetch;
    const pedidos = [];
    let resposta;
    global.fetch = async (url, opts) => {
      if (!String(url).startsWith('https://api.anthropic.com/')) return f(url, opts);
      pedidos.push(JSON.parse(opts.body));
      return resposta();
    };
    const lida = (campos, stop = 'end_turn') => () => new Response(JSON.stringify({
      id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', stop_reason: stop, usage: { input_tokens: 1, output_tokens: 1 },
      content: [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'text', text: JSON.stringify(campos) }],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    const foto = (n) => {
      const form = new FormData();
      form.append('foto', new Blob([Buffer.from([0xff, 0xd8, 0xff, n])], { type: 'image/jpeg' }), 'e.jpg');
      return form;
    };
    const ler = (n, token = porteiro) => api('POST', '/api/etiquetas/ler', { token, form: foto(n) });
    const vazio = { destinatario: '', apartamento: '', bloco: '', remetente: '', transportadora: '', codigo_rastreio: '' };
    try {
      delete process.env.ANTHROPIC_API_KEY;
      assert.equal((await ler(1)).data.motivo, 'DESLIGADA');
      assert.equal(pedidos.length, 0);

      process.env.ANTHROPIC_API_KEY = 'chave-teste';
      resposta = lida({ ...vazio, destinatario: 'Ana Souza', apartamento: 'Apto 402', remetente: 'Loja', codigo_rastreio: 'EV 482 710 355 BR' });
      const r = await ler(1);
      assert.equal(r.data.leitura.apartamento, '402');
      assert.equal(r.data.leitura.codigo_rastreio, 'EV482710355BR');
      assert.equal(pedidos[0].model, 'claude-haiku-5-5');
      assert.equal(pedidos[0].messages[0].content[0].source.media_type, 'image/jpeg');
      assert.ok(!JSON.stringify(pedidos[0]).includes('Beto')); // o cadastro não sai do servidor
      await ler(1);
      assert.equal(pedidos.length, 1); // mesma foto: não chama de novo

      // Foto da fila: lida ao chegar do celular, o computador reaproveita
      const { id_foto } = (await api('POST', '/api/fotos', { token: porteiro, form: foto(2) })).data.foto;
      const daFila = await api('POST', '/api/etiquetas/ler', { token: porteiro, json: { id_foto } });
      assert.equal(daFila.data.leitura.destinatario, 'Ana Souza');
      assert.equal(pedidos.length, 2);
      assert.equal((await api('POST', '/api/etiquetas/ler', { token: outro, json: { id_foto } })).status, 404);
      await api('DELETE', `/api/fotos/${id_foto}`, { token: porteiro });

      resposta = lida(vazio);
      assert.equal((await ler(3)).data.motivo, 'ILEGIVEL');
      resposta = lida(vazio, 'refusal');
      assert.equal((await ler(4)).data.motivo, 'FALHOU');
      resposta = () => new Response(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'x' } }), { status: 401 });
      const falha = await ler(5);
      assert.equal(falha.status, 200);
      assert.equal(falha.data.motivo, 'FALHOU');

      process.env.LEITURA_MAX_DIA = '0';
      assert.equal((await ler(6)).data.motivo, 'LIMITE');
    } finally {
      global.fetch = f;
      delete process.env.ANTHROPIC_API_KEY;
      delete process.env.LEITURA_MAX_DIA;
    }
  });

  await t.test('lembrete sai depois das horas configuradas, até o máximo', async () => {
    const { rodarLembretes } = require('../src/services/lembreteService');
    assert.equal((await rodarLembretes()).encomendas, 0);
    await pool.query(`UPDATE encomendas SET recebida_em = NOW() - INTERVAL '25 hours' WHERE id_encomenda = $1`, [enc.id_encomenda]);
    const r1 = await rodarLembretes();
    assert.equal(r1.enviados, 2);
    assert.equal(enviados('aviso_aguardando').length, 2);
    assert.equal((await rodarLembretes()).encomendas, 0); // segundo só depois de mais 24h
    await pool.query(`UPDATE encomendas SET ultimo_lembrete_em = NOW() - INTERVAL '25 hours' WHERE id_encomenda = $1`, [enc.id_encomenda]);
    assert.equal((await rodarLembretes()).enviados, 2);
    await pool.query(`UPDATE encomendas SET ultimo_lembrete_em = NOW() - INTERVAL '25 hours' WHERE id_encomenda = $1`, [enc.id_encomenda]);
    assert.equal((await rodarLembretes()).encomendas, 0); // lembrete_max = 2
  });

  await t.test('retirada pelo número manda o aviso_retirada e não repete', async () => {
    const r = await api('POST', '/api/encomendas/retirada', { token: porteiro, json: { numero: enc.numero.toLowerCase(), retirado_por: 'Carlos Souza' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.encomenda.status, 'RETIRADA');
    const env = enviados('aviso_retirada');
    assert.equal(env.length, 2);
    assert.equal(env[0].body.template.components[0].parameters[4].text, 'Carlos Souza');
    assert.equal(env[0].body.template.components[1].parameters[0].payload, `NAO_RECONHECE:${enc.id_encomenda}`);
    assert.equal((await api('POST', `/api/encomendas/${enc.id_encomenda}/entrega`, { token: porteiro, json: { numero: enc.numero, retirado_por: 'X' } })).status, 409);
  });

  await t.test('"Não reconheço" na retirada vira alerta para a portaria', async () => {
    await webhook(botao('5544988887777', `NAO_RECONHECE:${enc.id_encomenda}`));
    const { rows } = await pool.query('SELECT alerta FROM encomendas WHERE id_encomenda = $1', [enc.id_encomenda]);
    assert.equal(rows[0].alerta, 'NAO_RECONHECE');
    const l = await api('GET', '/api/encomendas/alertas', { token: porteiro }); // reabre, mesmo com o anterior resolvido
    assert.equal(l.data.alertas[0].alerta, 'NAO_RECONHECE');
  });

  await t.test('"SAIR" desliga os avisos e o morador não recebe mais', async () => {
    await webhook(envelope({ messages: [{ from: '5544991435168', id: `in.${++seq}`, type: 'text', text: { body: 'Sair' } }] }));
    const { rows } = await pool.query('SELECT optin_status FROM moradores WHERE id_morador = $1', [ana.id_morador]);
    assert.equal(rows[0].optin_status, 'RECUSADO');
    const antes = enviados('encomenda_recebida').length;
    const r = await api('POST', '/api/encomendas', { token: porteiro, form: fotoForm({ apartamento: '402' }) });
    assert.equal(r.data.avisos.length, 1); // só o Beto
    assert.equal(enviados('encomenda_recebida').length, antes + 1);
    assert.equal(enviados('encomenda_recebida').at(-1).body.to, beto.whatsapp);
  });

  await t.test('mensagem repetida da Meta (mesmo id) não duplica', async () => {
    const msg = envelope({ messages: [{ from: '5544988887777', id: 'in.repetida', type: 'text', text: { body: 'oi' } }] });
    await webhook(msg);
    await webhook(msg);
    const { rows } = await pool.query(`SELECT COUNT(*)::int AS n FROM mensagens WHERE wamid = 'in.repetida'`);
    assert.equal(rows[0].n, 1);
  });

  await t.test('falha da Meta fica registrada e não derruba o cadastro', async () => {
    const f = global.fetch;
    global.fetch = async (url, opts) => (String(url).includes('graph.facebook.com')
      ? new Response(JSON.stringify({ error: { message: 'Template name does not exist', code: 132001 } }), { status: 400 })
      : f(url, opts));
    const r = await api('POST', '/api/moradores', { token: admin, json: { nome: 'Caio', whatsapp: '44977776666', apartamento: '101' } });
    global.fetch = f;
    assert.equal(r.status, 201);
    assert.equal(r.data.boas_vindas.ok, false);
    const { rows } = await pool.query(`SELECT status, erro FROM mensagens WHERE id_morador = $1`, [r.data.morador.id_morador]);
    assert.equal(rows[0].status, 'FALHOU');
    assert.match(rows[0].erro, /132001/);
  });

  const lista = async (token = admin) => (await api('GET', '/api/admin/moradores', { token })).data.moradores;

  await t.test('admin: porteiro e outro condomínio não entram', async () => {
    for (const [m, u] of [['GET', '/api/admin/moradores'], ['GET', '/api/porteiros'], ['POST', '/api/porteiros'],
      ['POST', '/api/moradores/importar'], ['POST', `/api/moradores/${ana.id_morador}/voltar-avisos`],
      ['POST', `/api/moradores/${ana.id_morador}/reativar`]]) {
      assert.equal((await api(m, u, { token: porteiro })).status, 403, u);
    }
    assert.equal((await lista(outro)).length, 0);
    assert.equal((await api('PUT', `/api/moradores/${beto.id_morador}`, { token: outro, json: { nome: 'X' } })).status, 404);
    assert.equal((await api('POST', `/api/moradores/${ana.id_morador}/voltar-avisos`, { token: outro })).status, 404);
  });

  await t.test('morador: não duplica, segue a escrita da unidade e a troca de número zera a confirmação', async () => {
    const novo = (json) => api('POST', '/api/moradores', { token: admin, json: { enviar_boas_vindas: false, ...json } });
    assert.equal((await novo({ nome: 'Beto', whatsapp: '(44) 98888-7777', apartamento: 'Apto 402' })).status, 409);
    const a = (await novo({ nome: 'Davi', whatsapp: '44966660001', apartamento: '12', bloco: 'B' })).data.morador;
    const b = (await novo({ nome: 'Eva', whatsapp: '44966660002', apartamento: 'ap12', bloco: 'Bloco b' })).data.morador;
    assert.deepEqual([b.apartamento, b.bloco], ['12', 'B']);
    const dois = await Promise.all([1, 2].map(() => novo({ nome: 'Gil', whatsapp: '44966660009', apartamento: '9' })));
    assert.deepEqual(dois.map((r) => r.status).sort(), [201, 409]);

    await pool.query(`UPDATE moradores SET optin_status = 'ATIVO' WHERE id_morador = $1`, [a.id_morador]);
    const put = (json) => api('PUT', `/api/moradores/${a.id_morador}`, { token: admin, json });
    assert.equal((await put({ nome: 'Davi Lima' })).data.morador.optin_status, 'ATIVO');
    assert.equal((await put({ whatsapp: '44966660002' })).status, 409);
    const antes = enviados('cadastro_morador').length;
    const r = await put({ whatsapp: '44966660003', enviar_boas_vindas: true });
    assert.equal(r.data.morador.optin_status, 'PENDENTE');
    assert.equal(r.data.morador.bloco, 'B');
    assert.equal(enviados('cadastro_morador').length, antes + 1);
    // Trocar para o número de quem pediu para parar não fura o pedido
    const p = await put({ whatsapp: ana.whatsapp, enviar_boas_vindas: true });
    assert.equal(p.data.morador.optin_status, 'RECUSADO');
    assert.equal(p.data.boas_vindas.ok, false);
    assert.equal(enviados('cadastro_morador').length, antes + 1);
  });

  await t.test('quem parou não volta por recadastro; volta quando a administração religa', async () => {
    await api('DELETE', `/api/moradores/${ana.id_morador}`, { token: admin });
    const r = await api('POST', '/api/moradores', { token: admin, json: { nome: 'Ana S.', whatsapp: ana.whatsapp, apartamento: '402' } });
    assert.equal(r.data.morador.optin_status, 'RECUSADO');
    assert.equal((await api('POST', `/api/moradores/${ana.id_morador}/reativar`, { token: admin })).status, 409); // já há outro igual
    await api('DELETE', `/api/moradores/${r.data.morador.id_morador}`, { token: admin });
    assert.equal((await api('POST', `/api/moradores/${ana.id_morador}/reativar`, { token: admin })).status, 200);
    const antes = enviados('cadastro_morador').length;
    const v = await api('POST', `/api/moradores/${ana.id_morador}/voltar-avisos`, { token: admin });
    assert.equal(v.data.morador.optin_status, 'PENDENTE');
    assert.equal(enviados('cadastro_morador').length, antes + 1);
    assert.equal((await api('POST', `/api/moradores/${ana.id_morador}/voltar-avisos`, { token: admin })).status, 404);
    const todos = await lista();
    assert.equal(todos.find((x) => x.id_morador === ana.id_morador).cadastro_status, 'ENVIADA');
    assert.equal(todos.find((x) => x.nome === 'Caio').cadastro_status, 'FALHOU');
  });

  await t.test('importar planilha: confere sem gravar, grava só os novos e não envia mensagem', async () => {
    const linhas = [
      { nome: 'Hugo', apartamento: '12', bloco: 'b', whatsapp: '44 95555-0001' },
      { nome: 'Hugo de novo', apartamento: '12', bloco: 'B', whatsapp: '44955550001' },
      { nome: 'Beto', apartamento: '402', bloco: '', whatsapp: beto.whatsapp },
      { nome: 'Sem número', apartamento: '1', whatsapp: '4,49914E+10' }, null,
    ];
    const enviar = (json) => api('POST', '/api/moradores/importar', { token: admin, json });
    const esperado = ['NOVO', 'JA_CADASTRADO', 'JA_CADASTRADO', 'ERRO', 'ERRO'];
    const antes = (await lista()).length;
    const mensagens = enviados('cadastro_morador').length;
    assert.deepEqual((await enviar({ linhas, simular: true })).data.resultado.map((r) => r.situacao), esperado);
    assert.equal((await lista()).length, antes);
    const r = await enviar({ linhas });
    assert.deepEqual(r.data.resultado.map((x) => x.situacao), esperado);
    assert.equal(r.data.resultado[0].morador.bloco, 'B');
    assert.equal((await lista()).length, antes + 1);
    assert.equal(enviados('cadastro_morador').length, mensagens);
    assert.equal((await enviar({ linhas })).data.resultado[0].situacao, 'JA_CADASTRADO');
    assert.equal((await enviar({ linhas: [] })).status, 400);
    assert.equal((await enviar({ linhas: Array(2001).fill({}) })).status, 400);
  });

  await t.test('porteiros: cadastro, troca de senha derruba a sessão e desativado perde o acesso na hora', async () => {
    const criar = (json) => api('POST', '/api/porteiros', { token: admin, json });
    assert.equal((await criar({ nome: 'Zé', email: 'ze@a.com', senha: 'curta' })).status, 400);
    assert.equal((await criar({ nome: 'Zé', email: 'OUTRO@b.com', senha: 'senha-boa-1' })).status, 409);
    const r = await criar({ nome: 'Zé', email: 'Ze@A.com', senha: 'senha-boa-1', papel: 'admin' });
    assert.equal(r.status, 201);
    assert.equal(r.data.porteiro.papel, 'porteiro');
    assert.equal(r.data.porteiro.senha_hash, undefined);
    const id = r.data.porteiro.id_usuario;
    const entrar = (senha) => api('POST', '/api/auth/login', { json: { email: 'ze@a.com', senha } });
    const put = (json, token = admin, alvo = id) => api('PUT', `/api/porteiros/${alvo}`, { token, json });
    const acesso = async (token) => (await api('GET', '/api/encomendas', { token })).status;

    const t1 = (await entrar('senha-boa-1')).data.token;
    await put({ nome: 'José' });
    assert.equal(await acesso(t1), 200);
    assert.equal((await put({ senha: 'senha-nova-2' }, outro)).status, 404);
    assert.equal((await put({ senha: 'senha-nova-2' })).status, 200);
    assert.equal(await acesso(t1), 401);
    const t2 = (await entrar('senha-nova-2')).data.token;
    assert.equal(await acesso(t2), 200);
    await put({ ativo: false });
    assert.equal(await acesso(t2), 401);
    assert.equal((await entrar('senha-nova-2')).status, 401);
    assert.equal((await put({ ativo: true })).data.porteiro.ativo, true);

    const { rows: [sindico] } = await pool.query(`SELECT id_usuario FROM usuarios WHERE email = 'sindico@a.com'`);
    assert.equal((await put({ ativo: false }, admin, sindico.id_usuario)).status, 404); // o admin não se altera por aqui
    const l = (await api('GET', '/api/porteiros', { token: admin })).data.porteiros;
    assert.deepEqual(l.map((p) => p.nome).sort(), ['José', 'Porteiro']);
  });

  await t.test('condomínio desativado perde o acesso', async () => {
    const mudar = (ativo) => pool.query('UPDATE condominios SET ativo = $2 WHERE id_condominio = $1', [c2.id_condominio, ativo]);
    await mudar(false);
    assert.equal((await api('GET', '/api/encomendas', { token: outro })).status, 401);
    await mudar(true);
  });

  await t.test('encomendas: busca e detalhe com nomes', async () => {
    const busca = async (q, token = admin) => (await api('GET', `/api/encomendas?${new URLSearchParams(q)}`, { token })).data.encomendas;
    assert.deepEqual((await busca({ busca: 'mercado LIVRE' })).map((e) => e.id_encomenda), [enc.id_encomenda]);
    assert.equal((await busca({ busca: 'mercado livre', status: 'AGUARDANDO' })).length, 0);
    assert.equal((await busca({ busca: '%' })).length, 0);
    assert.equal((await busca({ busca: 'mercado' }, outro)).length, 0);
    const d = (await api('GET', `/api/encomendas/${enc.id_encomenda}`, { token: admin })).data;
    assert.equal(d.encomenda.recebeu_nome, 'Porteiro');
    assert.equal(d.encomenda.entregou_nome, 'Porteiro');
    assert.ok(d.mensagens.some((m) => m.morador_nome === 'Beto'));
  });

  await t.test('entrega da lista: confere o número daquela encomenda ou exige o motivo', async () => {
    const registrar = async (campos) => (await api('POST', '/api/encomendas', { token: porteiro, form: fotoForm(campos) })).data.encomenda.id_encomenda;
    const a = await comNumero(await registrar({ apartamento: '402', bloco: 'B', remetente: 'Farmácia São João' }));
    const b = await comNumero(await registrar({ apartamento: '77', remetente: 'Amazon' }));
    const entregar = (id, json, token = porteiro) => api('POST', `/api/encomendas/${id}/entrega`, { token, json: { retirado_por: 'Rui', ...json } });

    assert.equal((await api('POST', `/api/encomendas/${a.id_encomenda}/retirada`, { token: porteiro, json: { retirado_por: 'X' } })).status, 404);
    assert.equal((await entregar(a.id_encomenda, {})).status, 400);
    assert.equal((await entregar(a.id_encomenda, { numero: b.numero })).status, 400);
    assert.equal((await entregar(a.id_encomenda, { justificativa: 'Morador está sem o celular' })).status, 400); // falta o sem_codigo
    assert.equal((await entregar(a.id_encomenda, { sem_codigo: true })).status, 400);
    assert.equal((await entregar(a.id_encomenda, { sem_codigo: true, justificativa: '   x ' })).status, 400);
    assert.equal((await entregar(a.id_encomenda, { sem_codigo: true, justificativa: 'x'.repeat(201) })).status, 400);
    assert.equal((await entregar(a.id_encomenda, { sem_codigo: true, justificativa: 'Sem o celular' }, outro)).status, 404);
    assert.equal((await comNumero(a.id_encomenda)).status, 'AGUARDANDO');

    const r = await entregar(a.id_encomenda, { sem_codigo: true, justificativa: 'Morador está sem o celular' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.encomenda.justificativa_sem_codigo, 'Morador está sem o celular');
    // Com o número, um motivo enviado junto não marca a entrega como sem código
    const c = await entregar(b.id_encomenda, { numero: b.numero, justificativa: 'Sem o celular' }, admin);
    assert.equal(c.data.encomenda.justificativa_sem_codigo, null);
  });

  await t.test('relatório de entregas: porteiro vê só as dele, admin vê todas e filtra', async () => {
    const rel = async (q = {}, token = admin) => (await api('GET', `/api/encomendas/entregas?${new URLSearchParams(q)}`, { token })).data;
    const aptos = async (q, token) => (await rel(q, token)).entregas.map((e) => e.apartamento);
    const { rows: [p] } = await pool.query(`SELECT id_usuario FROM usuarios WHERE email = 'porteiro@a.com'`);
    const { rows: [s] } = await pool.query(`SELECT id_usuario FROM usuarios WHERE email = 'sindico@a.com'`);

    const todas = await rel();
    assert.deepEqual([todas.total, todas.sem_codigo], [3, 1]);
    assert.deepEqual(todas.entregas.map((e) => e.entregou_nome), ['Síndico', 'Porteiro', 'Porteiro']);
    assert.deepEqual(await aptos({ id_usuario: s.id_usuario }), ['77']);
    assert.deepEqual(await aptos({ minhas: 1 }), ['77']);
    assert.deepEqual(await aptos({}, porteiro), ['402', '402']);
    assert.deepEqual(await aptos({ id_usuario: s.id_usuario }, porteiro), ['402', '402']); // o porteiro não escolhe outro
    assert.equal((await rel({}, outro)).total, 0);

    assert.deepEqual(await aptos({ busca: 'farmacia SAO' }), ['402']);
    assert.deepEqual(await aptos({ busca: 'amazon rui' }), ['77']);
    assert.equal((await rel({ busca: '%' })).total, 0);
    assert.equal((await rel({ apartamento: '402' })).total, 2);
    assert.equal((await rel({ apartamento: '402', bloco: 'b' })).total, 1);
    assert.equal((await rel({ codigo: 'sem' })).total, 1);
    assert.equal((await rel({ codigo: 'com' })).total, 2);
    assert.deepEqual([(await rel({ limit: 1 })).total, (await aptos({ limit: 1, offset: 1 }))], [3, ['402']]);

    // O dia é o de Brasília: 21/12 às 23h30 já é 22/12 em UTC
    await pool.query(`UPDATE encomendas SET retirada_em = '2026-12-22T02:30:00Z' WHERE id_encomenda = $1`, [enc.id_encomenda]);
    assert.equal((await rel({ de: '2026-12-21', ate: '2026-12-21' })).total, 1);
    assert.equal((await rel({ de: '2026-12-22', ate: '2026-12-22', busca: 'mercado' })).total, 0);
    assert.equal((await api('GET', '/api/encomendas/entregas?de=2026-02-31', { token: admin })).status, 400);

    assert.equal((await api('GET', '/api/encomendas/entregadores', { token: porteiro })).status, 403);
    const { entregadores } = (await api('GET', '/api/encomendas/entregadores', { token: admin })).data;
    assert.deepEqual(entregadores, [{ id_usuario: p.id_usuario, nome: 'Porteiro' }, { id_usuario: s.id_usuario, nome: 'Síndico' }]);
  });

  await t.test('o número da encomenda nunca chega ao porteiro', async () => {
    const nova = (await api('POST', '/api/encomendas', { token: porteiro, form: fotoForm({ apartamento: '402' }) })).data.encomenda;
    await webhook(botao('5544988887777', `NAO_E_MINHA:${nova.id_encomenda}`));
    const { numero } = await comNumero(nova.id_encomenda);
    const ver = async (url, token) => JSON.stringify((await api('GET', url, { token })).data);
    for (const url of ['/api/encomendas', '/api/encomendas/alertas', '/api/encomendas/entregas', `/api/encomendas/${nova.id_encomenda}`]) {
      assert.match(await ver(url, admin), /ENC-\d{4}/, url);
      const doPorteiro = await ver(url, porteiro);
      assert.match(doPorteiro, /"id_encomenda"/, url);
      assert.doesNotMatch(doPorteiro, /ENC-\d|"numero"/, url);
    }
    // Nem dá para descobrir pela busca
    const achou = async (url, token) => (await ver(`${url}?busca=${numero}`, token)).includes('"id_encomenda"');
    assert.equal(await achou('/api/encomendas', admin), true);
    assert.equal(await achou('/api/encomendas', porteiro), false);
    assert.equal(await achou('/api/encomendas/entregas', porteiro), false);
    const resolvido = await api('POST', `/api/encomendas/${nova.id_encomenda}/alerta/resolver`, { token: porteiro });
    const retirada = await api('POST', '/api/encomendas/retirada', { token: porteiro, json: { numero, retirado_por: 'Beto' } });
    for (const r of [resolvido, retirada]) {
      assert.equal(r.status, 200);
      assert.doesNotMatch(JSON.stringify(r.data), /ENC-\d|"numero"/);
    }
  });

  await t.test('avisa só o morador da encomenda; sem ele ou com avisar_todos, todos do apartamento', async () => {
    const novo = async (nome, whatsapp) => (await api('POST', '/api/moradores', {
      token: admin, json: { nome, whatsapp, apartamento: '77', bloco: 'C', enviar_boas_vindas: false },
    })).data.morador;
    const iara = await novo('Iara Reis', '44977770001');
    const joel = await novo('Joel Reis', '44977770002');
    const registrar = async (campos) => (await api('POST', '/api/encomendas', { token: porteiro, form: fotoForm(campos) })).data;
    const avisados = (r) => r.avisos.map((a) => a.id_morador).sort((a, b) => a - b);
    const entregar = (r) => api('POST', `/api/encomendas/${r.encomenda.id_encomenda}/entrega`, {
      token: porteiro, json: { sem_codigo: true, justificativa: 'Sem celular', retirado_por: 'Joel' },
    });

    const daIara = await registrar({ id_morador: iara.id_morador });
    assert.deepEqual([daIara.encomenda.apartamento, daIara.encomenda.bloco], ['77', 'C']);
    assert.deepEqual(avisados(daIara), [iara.id_morador]);
    assert.deepEqual(avisados((await entregar(daIara)).data), [iara.id_morador]);
    assert.deepEqual(avisados(await registrar({ apartamento: '77', bloco: 'C' })), [iara.id_morador, joel.id_morador]);

    const ajustar = (token, avisar_todos) => api('PUT', '/api/condominio', { token, json: { avisar_todos } });
    assert.equal((await ajustar(porteiro, true)).status, 403);
    assert.equal((await ajustar(admin, 'sim')).status, 400);
    assert.equal((await ajustar(admin, true)).data.condominio.avisar_todos, true);
    assert.deepEqual(avisados(await registrar({ id_morador: iara.id_morador })), [iara.id_morador, joel.id_morador]);
    assert.equal((await ajustar(admin, false)).data.condominio.avisar_todos, false);

    // Quem pediu para parar não recebe, e o vizinho de apartamento não é avisado no lugar
    await pool.query(`UPDATE moradores SET optin_status = 'RECUSADO' WHERE id_morador = $1`, [iara.id_morador]);
    assert.deepEqual(avisados(await registrar({ id_morador: iara.id_morador })), []);
  });

  await t.test('painel: números reais do condomínio, só para o admin dele', async () => {
    const resumo = async (token, dias = 30) => (await api('GET', `/api/admin/resumo?dias=${dias}`, { token }));
    assert.equal((await resumo(porteiro)).status, 403);

    const { rows: [c3] } = await pool.query(`INSERT INTO condominios (nome) VALUES ('Painel') RETURNING id_condominio AS id`);
    await userRepo.create({ id_condominio: c3.id, nome: 'P', email: 'painel@c.com', senha_hash: hash, papel: 'admin' });
    const dono = await login('painel@c.com');
    const vazio = (await resumo(dono)).data.resumo;
    assert.equal(vazio.periodo.recebidas, 0);
    assert.equal(vazio.periodo.minutos_ate_retirada, null);
    assert.equal(vazio.por_dia.length, 30);
    assert.deepEqual([vazio.agora.aguardando, vazio.origens, vazio.mais_antigas], [0, [], []]);

    // Meio-dia de Brasília de N dias atrás, com a retirada H horas depois
    const nova = (atras, horas, extra = {}) => pool.query(
      `INSERT INTO encomendas (id_condominio, numero, apartamento, remetente, status, recebida_em, retirada_em, justificativa_sem_codigo)
       SELECT $1, $2, '1', $3, $4, r, r + make_interval(hours => $6::int), $7
         FROM (SELECT (date_trunc('day', NOW() AT TIME ZONE 'America/Sao_Paulo') - make_interval(days => $5::int) + INTERVAL '12 hours')
                 AT TIME ZONE 'America/Sao_Paulo' AS r) x`,
      [c3.id, `ENC-${++seq}`, extra.loja || null, extra.status || (horas === null ? 'AGUARDANDO' : 'RETIRADA'), atras, horas, extra.motivo || null]);
    await nova(3, 2, { loja: 'Amazon' });
    await nova(3, 4, { loja: 'amazon ' });
    await nova(5, 100, { loja: 'Shein', motivo: 'Sem celular' });
    await nova(6, null);
    await nova(2, null, { status: 'CANCELADA' });
    await nova(40, 1);
    const r = (await resumo(dono)).data.resumo;
    assert.deepEqual(r.periodo, { recebidas: 4, recebidas_anterior: null, retiradas: 3, com_codigo: 2, minutos_ate_retirada: 240 });
    assert.deepEqual([r.agora.aguardando, r.agora.paradas], [1, 1]);
    assert.equal(r.por_dia.at(-4).chegaram, 2);
    assert.equal(r.por_dia.at(-4).entregues, 2);
    assert.equal(r.por_dia.reduce((n, d) => n + d.chegaram, 0), 4);
    assert.deepEqual(r.por_hora, [{ hora: 12, total: 4 }]);
    assert.deepEqual(r.origens.map((o) => [o.nome.toLowerCase(), o.total]), [['amazon', 2], ['shein', 1]]);
    assert.equal(r.mais_antigas.length, 1);
    await nova(70, 1); // já usava antes do período anterior começar: agora dá para comparar
    assert.equal((await resumo(dono)).data.resumo.periodo.recebidas_anterior, 1);
    assert.equal((await resumo(dono, 84)).data.resumo.por_dia.length, 84);
    assert.equal((await resumo(dono, 999)).data.resumo.dias, 30);

    const a = (await resumo(admin)).data.resumo;
    assert.ok(a.avisos.enviados >= a.avisos.entregues && a.avisos.entregues >= a.avisos.lidos && a.avisos.lidos >= 1);
    assert.equal((await resumo(outro)).data.resumo.avisos.enviados, 0);
  });

  await t.test('teste grátis: o pedido só vira conta com a aprovação, e a pessoa cria a própria senha', async () => {
    const dados = { conversa: 'conv-1', nome: 'Carla  Dias', email: 'Carla@Cond.com', condominio: 'Condomínio Sol', cidade: 'Maringá', apartamentos: 80, whatsapp: '5544999990000' };
    const pedir = (json, chave = process.env.TESTES_CHAVE) => api('POST', '/api/testes', { json, headers: { 'X-Chegou-Chave': chave } });
    const pedido = (metodo, acao, codigo) => api(metodo, `/api/testes/pedido${acao}`, { headers: { 'X-Pedido': codigo } });
    const codigoDe = (r) => r.data.aprovar_url.split('#')[1];

    assert.equal((await pedir(dados, 'errada')).status, 403);
    assert.equal((await pedir(dados, '')).status, 403);
    assert.equal((await pedir({ ...dados, email: 'sem-arroba' })).status, 400);
    assert.match((await pedir({ ...dados, cidade: ' ' })).data.error, /cidade/);
    assert.match((await pedir({ ...dados, apartamentos: 0 })).data.error, /apartamentos/);
    assert.equal((await pedir({ ...dados, email: 'SINDICO@a.com' })).status, 409);

    const p1 = await pedir({ ...dados, condominio: 'Condomínio So' });
    assert.equal(p1.data.novo, true);
    assert.ok(p1.data.aprovar_url.startsWith('https://site.teste/aprovar/#'));
    const p2 = await pedir(dados); // corrigiu o nome: mesmo pedido, mesmo link
    assert.equal(p2.data.novo, false);
    assert.equal(p2.data.aprovar_url, p1.data.aprovar_url);

    const codigo = codigoDe(p1);
    const outroPedido = codigoDe(await pedir({ ...dados, conversa: 'conv-2' })); // mesmo e-mail em outra conversa
    assert.equal((await pedido('GET', '', `${codigo.split('.')[0]}.${outroPedido.split('.')[1]}`)).status, 404);
    assert.equal((await pedido('POST', '/aprovar', 'lixo')).status, 404);
    const aberto = await pedido('GET', '', codigo);
    assert.deepEqual([aberto.data.pedido.status, aberto.data.pedido.condominio, aberto.data.pedido.nome], ['PENDENTE', 'Condomínio Sol', 'Carla Dias']);
    assert.equal((await pedido('POST', '/reenviar', codigo)).status, 409);
    assert.equal((await pool.query(`SELECT 1 FROM usuarios WHERE email = 'carla@cond.com'`)).rowCount, 0); // abrir não aprova

    // Dois toques juntos em "Aprovar": uma conta só
    const toques = await Promise.all([pedido('POST', '/aprovar', codigo), pedido('POST', '/aprovar', codigo)]);
    assert.deepEqual(toques.map((r) => r.status).sort(), [200, 409]);
    assert.equal(toques.find((r) => r.status === 200).data.acesso.enviado, true);
    const { rows: conds } = await pool.query(`SELECT *, teste_ate - NOW() > INTERVAL '29 days' AS dura FROM condominios WHERE nome = 'Condomínio Sol'`);
    assert.equal(conds.length, 1);
    assert.equal(conds[0].dura, true);
    assert.equal(acessos.length, 1);
    assert.deepEqual([acessos[0].conversa, acessos[0].chave, acessos[0].baloes.length], ['conv-1', process.env.TESTES_CHAVE, 3]);
    assert.equal((await pedir(dados)).data.ja_aprovado, true);

    // O outro pedido com o mesmo e-mail não aprova, e recusar encerra
    assert.equal((await pedido('POST', '/aprovar', outroPedido)).status, 409);
    assert.equal((await pedido('POST', '/recusar', outroPedido)).data.pedido.status, 'RECUSADO');
    assert.equal((await pedido('POST', '/aprovar', outroPedido)).status, 409);

    // O link do convite só cria a senha: não abre sessão, e a sessão não serve de convite
    const convite = /senha\/#(\S+)/.exec(acessos[0].baloes[1])[1];
    const criar = (token, senha) => api('POST', '/api/auth/criar-senha', { json: { token, senha } });
    assert.equal((await api('GET', '/api/condominio', { token: convite })).status, 401);
    assert.equal((await criar(admin, 'senha-nova-1')).status, 400);
    assert.equal((await api('POST', '/api/auth/convite', { json: { token: convite } })).data.condominio, 'Condomínio Sol');
    assert.equal((await criar(convite, 'curta')).status, 400);

    braboFora = true;
    const falhou = await pedido('POST', '/reenviar', codigo);
    braboFora = false;
    assert.equal(falhou.data.acesso.enviado, false);
    assert.match(falhou.data.acesso.texto, /senha\/#/);

    const entrou = await criar(convite, 'senha-nova-1');
    assert.equal(entrou.data.usuario.papel, 'admin');
    assert.equal((await api('GET', '/api/condominio', { token: entrou.data.token })).data.condominio.nome, 'Condomínio Sol');
    assert.equal((await criar(convite, 'outra-senha-2')).status, 400); // vale uma vez
    assert.equal((await api('POST', '/api/auth/convite', { json: { token: convite } })).status, 400);
    assert.equal((await api('POST', '/api/auth/login', { json: { email: 'carla@cond.com', senha: 'senha-nova-1' } })).status, 200);
    assert.equal((await pedido('POST', '/reenviar', codigo)).status, 409);
  });
});
