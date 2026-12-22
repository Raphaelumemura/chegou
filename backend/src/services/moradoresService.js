// Regras do cadastro de moradores, usadas pelo formulário e pela importação de planilha.
const pool = require('../db/pool');
const moradoresRepo = require('../repositories/moradoresRepository');
const { canonicalPhone, isValidBrMobile } = require('../utils/phoneBr');

const limpo = (v) => String(v ?? '').trim().replace(/\s+/g, ' ');
const dobra = (v) => limpo(v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** "Apto 402" ou "ap402" vira "402" e "Bloco B" vira "B": as telas e o WhatsApp já escrevem "apartamento" e "bloco". */
const semRotuloApto = (v) => limpo(v).replace(/^(apartamento|apto|apt|ap)(?=[\s.:\d])[\s.:]*(?=\S)/i, '');
const semRotuloBloco = (v) => limpo(v).replace(/^(bloco|bl)(?=[\s.:\d])[\s.:]*(?=\S)/i, '');

function validar(body, parcial = false) {
  const out = {};
  if (!parcial || body.nome !== undefined) {
    out.nome = limpo(body.nome);
    if (!out.nome) return { erro: 'Informe o nome.' };
  }
  if (!parcial || body.whatsapp !== undefined) {
    if (!isValidBrMobile(body.whatsapp)) return { erro: 'WhatsApp inválido. Use DDD + celular, ex.: (44) 99143-5168.' };
    out.whatsapp = canonicalPhone(body.whatsapp);
  }
  if (!parcial || body.apartamento !== undefined) {
    out.apartamento = semRotuloApto(body.apartamento);
    if (!out.apartamento) return { erro: 'Informe o apartamento.' };
  }
  if (body.bloco !== undefined) out.bloco = semRotuloBloco(body.bloco) || null;
  return { dados: out };
}

const mesmaUnidade = (a, b) => dobra(semRotuloApto(a.apartamento)) === dobra(semRotuloApto(b.apartamento))
  && dobra(semRotuloBloco(a.bloco)) === dobra(semRotuloBloco(b.bloco));

/**
 * O aviso só sai se apartamento e bloco forem iguais aos do cadastro. Se a unidade já existe,
 * usa a mesma escrita ("b" vira "B"), para os vizinhos de apartamento não se separarem.
 */
function comoNoCadastro(ativos, dados) {
  const m = ativos.find((x) => mesmaUnidade(x, dados));
  return m ? { ...dados, apartamento: m.apartamento, bloco: m.bloco } : dados;
}

const repetido = (ativos, dados) => ativos.some((m) => m.whatsapp === dados.whatsapp && mesmaUnidade(m, dados));

/** Quem pediu para parar continua sem receber, mesmo se for cadastrado de novo com o mesmo número. */
const optinInicial = (recusados, whatsapp) => (recusados.has(whatsapp) ? 'RECUSADO' : 'PENDENTE');

/** Uma alteração de cadastro por vez em cada condomínio: dois cliques não duplicam o morador. */
async function emTransacao(idCondominio, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('chegou.moradores'), $1)`, [idCondominio]);
    const r = await fn(client);
    await client.query('COMMIT');
    return r;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

const JA_CADASTRADO = 'Esse WhatsApp já está cadastrado nesse apartamento.';

async function criar(idCondominio, body) {
  const { erro, dados } = validar(body);
  if (erro) return { status: 400, erro };
  return emTransacao(idCondominio, async (db) => {
    const ativos = await moradoresRepo.list(idCondominio, {}, db);
    if (repetido(ativos, dados)) return { status: 409, erro: JA_CADASTRADO };
    const recusados = await moradoresRepo.whatsappsRecusados(idCondominio, db);
    const morador = await moradoresRepo.create(idCondominio, {
      ...comoNoCadastro(ativos, dados), optin_status: optinInicial(recusados, dados.whatsapp),
    }, db);
    return { morador };
  });
}

/** Trocar o número zera a confirmação: o número novo ainda não aceitou nada. */
async function alterar(idCondominio, idMorador, body) {
  const { erro, dados } = validar(body, true);
  if (erro) return { status: 400, erro };
  return emTransacao(idCondominio, async (db) => {
    const atual = await moradoresRepo.getById(idCondominio, idMorador, db);
    if (!atual || !atual.ativo) return { status: 404, erro: 'Morador não encontrado.' };
    const outros = (await moradoresRepo.list(idCondominio, {}, db)).filter((m) => m.id_morador !== idMorador);
    const novo = comoNoCadastro(outros, { ...atual, ...dados });
    if (repetido(outros, novo)) return { status: 409, erro: JA_CADASTRADO };
    const trocouNumero = novo.whatsapp !== atual.whatsapp;
    if (trocouNumero) {
      novo.optin_status = optinInicial(await moradoresRepo.whatsappsRecusados(idCondominio, db), novo.whatsapp);
    }
    const morador = await moradoresRepo.update(idCondominio, idMorador, {
      nome: novo.nome, whatsapp: novo.whatsapp, apartamento: novo.apartamento, bloco: novo.bloco,
      optin_status: trocouNumero ? novo.optin_status : undefined,
    }, db);
    return { morador, trocouNumero };
  });
}

async function reativar(idCondominio, idMorador) {
  return emTransacao(idCondominio, async (db) => {
    const m = await moradoresRepo.getById(idCondominio, idMorador, db);
    if (!m || m.ativo) return { status: 404, erro: 'Morador não encontrado entre os desativados.' };
    if (repetido(await moradoresRepo.list(idCondominio, {}, db), m)) return { status: 409, erro: JA_CADASTRADO };
    return { morador: await moradoresRepo.reativar(idCondominio, idMorador, db) };
  });
}

/**
 * Confere (simular) ou grava as linhas da planilha. Cada linha volta como NOVO, JA_CADASTRADO ou ERRO;
 * só as NOVO são gravadas. Não envia mensagem: quem chama decide o envio depois.
 */
async function importar(idCondominio, linhas, { simular = false } = {}) {
  return emTransacao(idCondominio, async (db) => {
    const conhecidos = await moradoresRepo.list(idCondominio, {}, db);
    const recusados = await moradoresRepo.whatsappsRecusados(idCondominio, db);
    const resultado = [];
    for (const linha of linhas) {
      const { erro, dados } = validar(linha && typeof linha === 'object' ? linha : {});
      if (erro) { resultado.push({ situacao: 'ERRO', erro }); continue; }
      if (repetido(conhecidos, dados)) { resultado.push({ situacao: 'JA_CADASTRADO' }); continue; }
      const novo = { ...comoNoCadastro(conhecidos, dados), optin_status: optinInicial(recusados, dados.whatsapp) };
      const morador = simular ? novo : await moradoresRepo.create(idCondominio, novo, db);
      conhecidos.push(morador);
      resultado.push({ situacao: 'NOVO', morador });
    }
    return resultado;
  });
}

module.exports = { criar, alterar, reativar, importar };
