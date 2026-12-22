const pool = require('../db/pool');

async function create(m, db = pool) {
  const { rows } = await db.query(
    `INSERT INTO mensagens (id_condominio, id_morador, id_encomenda, direcao, whatsapp, template, wamid, status, erro, conteudo)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     ON CONFLICT (wamid) WHERE wamid IS NOT NULL DO NOTHING
     RETURNING *`,
    [
      m.id_condominio || null, m.id_morador || null, m.id_encomenda || null, m.direcao, m.whatsapp,
      m.template || null, m.wamid || null, m.status, m.erro || null, m.conteudo ? JSON.stringify(m.conteudo) : null,
    ],
  );
  return rows[0] || null;
}

async function marcarEnviada(idMensagem, wamid, db = pool) {
  await db.query(
    `UPDATE mensagens SET wamid = $2, status = 'ENVIADA', updated_at = NOW() WHERE id_mensagem = $1`,
    [idMensagem, wamid],
  );
}

async function marcarFalha(idMensagem, erro, db = pool) {
  await db.query(
    `UPDATE mensagens SET status = 'FALHOU', erro = $2, updated_at = NOW() WHERE id_mensagem = $1`,
    [idMensagem, String(erro).slice(0, 1000)],
  );
}

// Os status da Meta podem chegar fora de ordem: nunca voltamos de LIDA para ENTREGUE, por exemplo.
const RANK = { ENVIANDO: 0, ENVIADA: 1, ENTREGUE: 2, LIDA: 3, FALHOU: 4 };

async function atualizarStatusPorWamid(wamid, status, erro, db = pool) {
  const { rows } = await db.query(
    `UPDATE mensagens SET status = $2, erro = COALESCE($3, erro), updated_at = NOW()
      WHERE wamid = $1 AND direcao = 'OUT'
        AND (CASE status WHEN 'ENVIANDO' THEN 0 WHEN 'ENVIADA' THEN 1 WHEN 'ENTREGUE' THEN 2
                         WHEN 'LIDA' THEN 3 WHEN 'FALHOU' THEN 4 ELSE 0 END) < $4
      RETURNING *`,
    [wamid, status, erro || null, RANK[status]],
  );
  return rows[0] || null;
}

async function listByEncomenda(idCondominio, idEncomenda, db = pool) {
  const { rows } = await db.query(
    `SELECT g.id_mensagem, g.id_morador, m.nome AS morador_nome, g.direcao, g.whatsapp, g.template, g.status, g.erro,
            g.created_at, g.updated_at
       FROM mensagens g LEFT JOIN moradores m ON m.id_morador = g.id_morador
      WHERE g.id_condominio = $1 AND g.id_encomenda = $2 ORDER BY g.created_at, g.id_mensagem`,
    [idCondominio, idEncomenda],
  );
  return rows;
}

module.exports = { create, marcarEnviada, marcarFalha, atualizarStatusPorWamid, listByEncomenda, RANK };
