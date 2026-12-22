const pool = require('../db/pool');

async function list(idCondominio, { status, apartamento, limit = 100, offset = 0 } = {}, db = pool) {
  const params = [idCondominio];
  let where = 'e.id_condominio = $1';
  if (status) {
    params.push(status);
    where += ` AND e.status = $${params.length}`;
  }
  if (apartamento) {
    params.push(apartamento);
    where += ` AND e.apartamento = $${params.length}`;
  }
  params.push(Math.min(Number(limit) || 100, 500), Number(offset) || 0);
  const { rows } = await db.query(
    `SELECT e.*, m.nome AS morador_nome
       FROM encomendas e LEFT JOIN moradores m ON m.id_morador = e.id_morador
      WHERE ${where}
      ORDER BY e.recebida_em DESC
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  return rows;
}

async function getById(idCondominio, idEncomenda, db = pool) {
  const { rows } = await db.query(
    'SELECT * FROM encomendas WHERE id_condominio = $1 AND id_encomenda = $2',
    [idCondominio, idEncomenda],
  );
  return rows[0] || null;
}

async function getByIdGlobal(idEncomenda, db = pool) {
  const { rows } = await db.query('SELECT * FROM encomendas WHERE id_encomenda = $1', [idEncomenda]);
  return rows[0] || null;
}

async function getAguardandoByNumero(idCondominio, numero, db = pool) {
  const { rows } = await db.query(
    `SELECT * FROM encomendas WHERE id_condominio = $1 AND numero = UPPER($2) AND status = 'AGUARDANDO'`,
    [idCondominio, numero],
  );
  return rows[0] || null;
}

async function create(idCondominio, data, db = pool) {
  const { rows } = await db.query(
    `INSERT INTO encomendas (id_condominio, id_morador, numero, bloco, apartamento, destinatario,
                             remetente, transportadora, foto_path, id_usuario_recebeu, codigo_rastreio)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     RETURNING *`,
    [
      idCondominio, data.id_morador || null, data.numero, data.bloco || null, data.apartamento,
      data.destinatario || null, data.remetente || null, data.transportadora || null,
      data.foto_path || null, data.id_usuario_recebeu || null, data.codigo_rastreio || null,
    ],
  );
  return rows[0];
}

async function marcarRetirada(idCondominio, idEncomenda, { retirado_por, id_usuario_entregou }, db = pool) {
  const { rows } = await db.query(
    `UPDATE encomendas
        SET status = 'RETIRADA', retirada_em = NOW(), retirado_por = $3,
            id_usuario_entregou = $4, updated_at = NOW()
      WHERE id_condominio = $1 AND id_encomenda = $2 AND status = 'AGUARDANDO'
      RETURNING *`,
    [idCondominio, idEncomenda, retirado_por, id_usuario_entregou || null],
  );
  return rows[0] || null;
}

async function setAlerta(idEncomenda, alerta, db = pool) {
  const { rows } = await db.query(
    `UPDATE encomendas SET alerta = $2, alerta_em = NOW(), alerta_resolvido_em = NULL,
            id_usuario_resolveu_alerta = NULL, updated_at = NOW()
      WHERE id_encomenda = $1 RETURNING *`,
    [idEncomenda, alerta],
  );
  return rows[0] || null;
}

async function listAlertasAbertos(idCondominio, db = pool) {
  const { rows } = await db.query(
    `SELECT e.*, m.nome AS morador_nome
       FROM encomendas e LEFT JOIN moradores m ON m.id_morador = e.id_morador
      WHERE e.id_condominio = $1 AND e.alerta IS NOT NULL AND e.alerta_resolvido_em IS NULL
      ORDER BY e.alerta_em DESC LIMIT 200`,
    [idCondominio],
  );
  return rows;
}

async function resolverAlerta(idCondominio, idEncomenda, idUsuario, db = pool) {
  const { rows } = await db.query(
    `UPDATE encomendas
        SET alerta_resolvido_em = NOW(), id_usuario_resolveu_alerta = $3, updated_at = NOW()
      WHERE id_condominio = $1 AND id_encomenda = $2 AND alerta IS NOT NULL AND alerta_resolvido_em IS NULL
      RETURNING *`,
    [idCondominio, idEncomenda, idUsuario],
  );
  return rows[0] || null;
}

/** Encomendas na portaria cujo próximo lembrete já venceu, conforme a configuração de cada condomínio. */
async function listLembretesVencidos({ limit = 200 } = {}, db = pool) {
  const { rows } = await db.query(
    `SELECT e.*
       FROM encomendas e
       JOIN condominios c ON c.id_condominio = e.id_condominio AND c.ativo = TRUE
      WHERE e.status = 'AGUARDANDO'
        AND e.lembretes_enviados < c.lembrete_max
        AND COALESCE(e.ultimo_lembrete_em, e.recebida_em) + make_interval(hours => c.lembrete_horas) <= NOW()
      ORDER BY e.recebida_em
      LIMIT $1`,
    [limit],
  );
  return rows;
}

/** Marca o lembrete antes de enviar (evita mandar duas vezes se duas rodadas se cruzarem). */
async function registrarLembrete(idEncomenda, lembretesEnviadosAntes, db = pool) {
  const { rowCount } = await db.query(
    `UPDATE encomendas SET lembretes_enviados = lembretes_enviados + 1, ultimo_lembrete_em = NOW(), updated_at = NOW()
      WHERE id_encomenda = $1 AND lembretes_enviados = $2 AND status = 'AGUARDANDO'`,
    [idEncomenda, lembretesEnviadosAntes],
  );
  return rowCount > 0;
}

module.exports = {
  list, getById, getByIdGlobal, getAguardandoByNumero, create, marcarRetirada, setAlerta,
  listAlertasAbertos, resolverAlerta,
  listLembretesVencidos, registrarLembrete,
};
