// Pedidos de teste grátis. Não são de um condomínio (ele ainda não existe): por isso não há id_condominio no filtro.
const pool = require('../db/pool');

/** Cria o pedido ou atualiza o que ainda está aberto na mesma conversa. `novo` diz qual dos dois foi. */
async function salvar(p, db = pool) {
  const { rows } = await db.query(
    `INSERT INTO pedidos_teste (conversa, nome, email, whatsapp, condominio, cidade, apartamentos)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (conversa) WHERE status = 'PENDENTE' DO UPDATE
        SET nome = EXCLUDED.nome, email = EXCLUDED.email, whatsapp = COALESCE(EXCLUDED.whatsapp, pedidos_teste.whatsapp),
            condominio = EXCLUDED.condominio, cidade = COALESCE(EXCLUDED.cidade, pedidos_teste.cidade),
            apartamentos = COALESCE(EXCLUDED.apartamentos, pedidos_teste.apartamentos), updated_at = NOW()
     RETURNING *, (xmax = 0) AS novo`,
    [p.conversa, p.nome, p.email, p.whatsapp, p.condominio, p.cidade, p.apartamentos],
  );
  return rows[0];
}

async function getById(id, db = pool) {
  const { rows } = await db.query('SELECT * FROM pedidos_teste WHERE id_pedido = $1', [id]);
  return rows[0] || null;
}

/** Trava a linha até o fim da transação: dois toques em "Aprovar" não criam duas contas. */
async function getParaDecidir(id, db) {
  const { rows } = await db.query('SELECT * FROM pedidos_teste WHERE id_pedido = $1 FOR UPDATE', [id]);
  return rows[0] || null;
}

async function getAprovado(conversa, email, db = pool) {
  const { rows } = await db.query(
    `SELECT * FROM pedidos_teste WHERE conversa = $1 AND LOWER(email) = LOWER($2) AND status = 'APROVADO' LIMIT 1`,
    [conversa, email],
  );
  return rows[0] || null;
}

async function aprovar(id, { id_condominio, id_usuario }, db) {
  const { rows } = await db.query(
    `UPDATE pedidos_teste SET status = 'APROVADO', id_condominio = $2, id_usuario = $3, decidido_em = NOW(), updated_at = NOW()
      WHERE id_pedido = $1 RETURNING *`,
    [id, id_condominio, id_usuario],
  );
  return rows[0];
}

async function recusar(id, db = pool) {
  const { rows } = await db.query(
    `UPDATE pedidos_teste SET status = 'RECUSADO', decidido_em = NOW(), updated_at = NOW()
      WHERE id_pedido = $1 AND status = 'PENDENTE' RETURNING *`,
    [id],
  );
  return rows[0] || null;
}

async function marcarEnviado(id, db = pool) {
  await db.query('UPDATE pedidos_teste SET acesso_enviado_em = NOW() WHERE id_pedido = $1', [id]);
}

async function marcarSenhaCriada(idUsuario, db = pool) {
  await db.query('UPDATE pedidos_teste SET senha_criada_em = COALESCE(senha_criada_em, NOW()) WHERE id_usuario = $1', [idUsuario]);
}

module.exports = { salvar, getById, getParaDecidir, getAprovado, aprovar, recusar, marcarEnviado, marcarSenhaCriada };
