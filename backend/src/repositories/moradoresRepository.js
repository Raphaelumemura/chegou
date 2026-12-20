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

async function create(idCondominio, { nome, whatsapp, bloco, apartamento }, db = pool) {
  const { rows } = await db.query(
    `INSERT INTO moradores (id_condominio, nome, whatsapp, bloco, apartamento)
     VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [idCondominio, nome, whatsapp, bloco || null, apartamento],
  );
  return rows[0];
}

async function update(idCondominio, idMorador, { nome, whatsapp, bloco, apartamento }, db = pool) {
  const { rows } = await db.query(
    `UPDATE moradores
        SET nome = COALESCE($3, nome), whatsapp = COALESCE($4, whatsapp),
            bloco = CASE WHEN $5::boolean THEN $6 ELSE bloco END,
            apartamento = COALESCE($7, apartamento), updated_at = NOW()
      WHERE id_condominio = $1 AND id_morador = $2 AND ativo = TRUE
      RETURNING *`,
    [idCondominio, idMorador, nome ?? null, whatsapp ?? null, bloco !== undefined, bloco || null, apartamento ?? null],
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
  list, getById, getByIdGlobal, findByPhone, listDestinatarios, create, update, softDelete, setOptin, setOptinByPhone,
};
