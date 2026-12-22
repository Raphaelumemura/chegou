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

// ---- Meta simulada ----
const chamadas = [];
let seq = 0;
const fetchReal = global.fetch;
global.fetch = async (url, opts = {}) => {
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

  let enc;
  await t.test('porteiro registra encomenda com foto e os moradores do apto recebem o aviso', async () => {
    assert.equal((await api('POST', '/api/encomendas', { token: porteiro, json: { apartamento: '402' } })).status, 400);
    const r = await api('POST', '/api/encomendas', { token: porteiro, form: fotoForm({ apartamento: '402', remetente: 'Mercado Livre' }) });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    enc = r.data.encomenda;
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
    assert.equal((await api('POST', `/api/encomendas/${enc.id_encomenda}/retirada`, { token: porteiro, json: { retirado_por: 'X' } })).status, 409);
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
});
