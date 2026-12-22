const pool = require('../db/pool');

async function list(idCondominio, { apartamento, bloco } = {}, db = pool) {
  const params = [idCondominio];
  let where = 'id_condominio = $1 AND ativo = TRUE';
  if (apartamento) {
    params.push(apartamento);
    where += ` AND apartamento = $${params.length}`;
  }
  if (bloco) {
    params.push(bloco);
    where += ` AND bloco = $${params.length}`;
  }
  const { rows } = await db.query(
    `SELECT * FROM moradores WHERE ${where} ORDER BY bloco NULLS FIRST, apartamento, nome`,
    params,
  );
  return rows;
}

/** Todos, inclusive desativados, com o último cadastro_morador enviado ao número atual. */
async function listAdmin(idCondominio, db = pool) {
  const { rows } = await db.query(
    `SELECT m.*, c.status AS cadastro_status, c.erro AS cadastro_erro
       FROM moradores m
       LEFT JOIN (
         SELECT DISTINCT ON (id_morador, whatsapp) id_morador, whatsapp, status, erro
           FROM mensagens
          WHERE id_condominio = $1 AND template = 'cadastro_morador' AND direcao = 'OUT'
          ORDER BY id_morador, whatsapp, id_mensagem DESC
       ) c ON c.id_morador = m.id_morador AND c.whatsapp = m.whatsapp
      WHERE m.id_condominio = $1
      ORDER BY m.bloco NULLS FIRST, m.apartamento, m.nome`,
    [idCondominio],
  );
  return rows;
}

/** Números que pediram para parar neste condomínio, mesmo que o cadastro tenha sido desativado. */
async function whatsappsRecusados(idCondominio, db = pool) {
  const { rows } = await db.query(
    `SELECT DISTINCT whatsapp FROM moradores WHERE id_condominio = $1 AND optin_status = 'RECUSADO'`,
    [idCondominio],
  );
  return new Set(rows.map((r) => r.whatsapp));
}

async function getById(idCondominio, idMorador, db = pool) {
  const { rows } = await db.query(
    'SELECT * FROM moradores WHERE id_condominio = $1 AND id_morador = $2',
    [idCondominio, idMorador],
  );
  return rows[0] || null;
}

/** Sem filtro de condomínio: usado pelo webhook, que só conhece o telefone. */
async function getByIdGlobal(idMorador, db = pool) {
  const { rows } = await db.query('SELECT * FROM moradores WHERE id_morador = $1', [idMorador]);
  return rows[0] || null;
}

async function findByPhone(variants, db = pool) {
  const { rows } = await db.query(
    'SELECT * FROM moradores WHERE whatsapp = ANY($1::text[]) AND ativo = TRUE ORDER BY id_morador',
    [variants],
  );
  return rows;
}

/** Moradores que podem receber aviso de uma unidade (não pediram para parar). */
async function listDestinatarios(idCondominio, { apartamento, bloco }, db = pool) {
  const { rows } = await db.query(
    `SELECT * FROM moradores
      WHERE id_condominio = $1 AND apartamento = $2 AND COALESCE(bloco, '') = COALESCE($3, '')
        AND ativo = TRUE AND optin_status <> 'RECUSADO'
      ORDER BY id_morador`,
    [idCondominio, apartamento, bloco || null],
  );
  return rows;
}

async function create(idCondominio, { nome, whatsapp, bloco, apartamento, optin_status }, db = pool) {
  const { rows } = await db.query(
    `INSERT INTO moradores (id_condominio, nome, whatsapp, bloco, apartamento, optin_status)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
    [idCondominio, nome, whatsapp, bloco || null, apartamento, optin_status || 'PENDENTE'],
  );
  return rows[0];
}

async function update(idCondominio, idMorador, { nome, whatsapp, bloco, apartamento, optin_status }, db = pool) {
  const { rows } = await db.query(
    `UPDATE moradores
        SET nome = COALESCE($3, nome), whatsapp = COALESCE($4, whatsapp),
            bloco = CASE WHEN $5::boolean THEN $6 ELSE bloco END,
            apartamento = COALESCE($7, apartamento),
            optin_status = COALESCE($8, optin_status),
            optin_em = CASE WHEN $8::text IS NULL THEN optin_em END, updated_at = NOW()
      WHERE id_condominio = $1 AND id_morador = $2 AND ativo = TRUE
      RETURNING *`,
    [idCondominio, idMorador, nome ?? null, whatsapp ?? null, bloco !== undefined, bloco || null, apartamento ?? null, optin_status ?? null],
  );
  return rows[0] || null;
}

async function softDelete(idCondominio, idMorador, db = pool) {
  const { rowCount } = await db.query(
    'UPDATE moradores SET ativo = FALSE, updated_at = NOW() WHERE id_condominio = $1 AND id_morador = $2',
    [idCondominio, idMorador],
  );
  return rowCount > 0;
}

async function reativar(idCondominio, idMorador, db = pool) {
  const { rows } = await db.query(
    `UPDATE moradores SET ativo = TRUE, updated_at = NOW()
      WHERE id_condominio = $1 AND id_morador = $2 AND ativo = FALSE RETURNING *`,
    [idCondominio, idMorador],
  );
  return rows[0] || null;
}

/** Tira o RECUSADO do número em todos os cadastros dele no condomínio (o "SAIR" também vale para o número). */
async function voltarAvisos(idCondominio, idMorador, db = pool) {
  const { rows } = await db.query(
    `UPDATE moradores m SET optin_status = 'PENDENTE', optin_em = NULL, updated_at = NOW()
       FROM moradores alvo
      WHERE alvo.id_condominio = $1 AND alvo.id_morador = $2 AND alvo.ativo = TRUE AND alvo.optin_status = 'RECUSADO'
        AND m.id_condominio = $1 AND m.whatsapp = alvo.whatsapp AND m.optin_status = 'RECUSADO'
      RETURNING m.*`,
    [idCondominio, idMorador],
  );
  return rows.find((m) => m.id_morador === idMorador) || null;
}

async function setOptin(idMorador, status, db = pool) {
  const { rows } = await db.query(
    `UPDATE moradores SET optin_status = $2, optin_em = NOW(), updated_at = NOW()
      WHERE id_morador = $1 RETURNING *`,
    [idMorador, status],
  );
  return rows[0] || null;
}

async function setOptinByPhone(variants, status, db = pool) {
  const { rows } = await db.query(
    `UPDATE moradores SET optin_status = $2, optin_em = NOW(), updated_at = NOW()
      WHERE whatsapp = ANY($1::text[]) AND ativo = TRUE RETURNING *`,
    [variants, status],
  );
  return rows;
}

module.exports = {
  list, listAdmin, whatsappsRecusados, getById, getByIdGlobal, findByPhone, listDestinatarios, create, update,
  softDelete, reativar, voltarAvisos, setOptin, setOptinByPhone,
};
