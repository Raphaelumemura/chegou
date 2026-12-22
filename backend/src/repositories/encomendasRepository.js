const pool = require('../db/pool');

/** comNumero: a busca também acha pelo número da encomenda (só para o admin; o porteiro não pode descobri-lo). */
async function list(idCondominio, { status, apartamento, busca, comNumero = false, limit = 100, offset = 0 } = {}, db = pool) {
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
  if (busca) {
    params.push(busca);
    where += ` AND strpos(LOWER(CONCAT_WS(' ', ${comNumero ? 'e.numero,' : ''} e.apartamento, e.bloco, m.nome, e.destinatario,
                  e.remetente, e.transportadora, e.codigo_rastreio, e.retirado_por)), LOWER($${params.length})) > 0`;
  }
  params.push(Math.min(Number(limit) || 100, 500), Number(offset) || 0);
  const { rows } = await db.query(
    `SELECT e.*, m.nome AS morador_nome
       FROM encomendas e LEFT JOIN moradores m ON m.id_morador = e.id_morador
      WHERE ${where}
      ORDER BY e.recebida_em DESC, e.id_encomenda DESC
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  return rows;
}

/** Encomenda com os nomes de quem está envolvido (morador, quem recebeu e quem entregou na portaria). */
async function getDetalhe(idCondominio, idEncomenda, db = pool) {
  const { rows } = await db.query(
    `SELECT e.*, m.nome AS morador_nome, r.nome AS recebeu_nome, g.nome AS entregou_nome, a.nome AS resolveu_nome
       FROM encomendas e
       LEFT JOIN moradores m ON m.id_morador = e.id_morador
       LEFT JOIN usuarios r ON r.id_usuario = e.id_usuario_recebeu
       LEFT JOIN usuarios g ON g.id_usuario = e.id_usuario_entregou
       LEFT JOIN usuarios a ON a.id_usuario = e.id_usuario_resolveu_alerta
      WHERE e.id_condominio = $1 AND e.id_encomenda = $2`,
    [idCondominio, idEncomenda],
  );
  return rows[0] || null;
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

/** justificativa: motivo da entrega sem o número; vazia quando o morador informou o número. */
async function marcarRetirada(idCondominio, idEncomenda, { retirado_por, id_usuario_entregou, justificativa }, db = pool) {
  const { rows } = await db.query(
    `UPDATE encomendas
        SET status = 'RETIRADA', retirada_em = NOW(), retirado_por = $3,
            id_usuario_entregou = $4, justificativa_sem_codigo = $5, updated_at = NOW()
      WHERE id_condominio = $1 AND id_encomenda = $2 AND status = 'AGUARDANDO'
      RETURNING *`,
    [idCondominio, idEncomenda, retirado_por, id_usuario_entregou || null, justificativa || null],
  );
  return rows[0] || null;
}

const COM_ACENTO = 'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑáàâãäéèêëíìîïóòôõöúùûüçñ';
const SEM_ACENTO = 'AAAAAEEEEIIIIOOOOOUUUUCNaaaaaeeeeiiiiooooouuuucn';
const dobra = (sql) => `LOWER(TRANSLATE(${sql}, '${COM_ACENTO}', '${SEM_ACENTO}'))`;

/**
 * Relatório de entregas, da mais recente para a mais antiga, com os totais do filtro.
 * de/ate são dias (AAAA-MM-DD) no horário de Brasília; codigo: 'com' ou 'sem'.
 */
async function listEntregas(idCondominio, {
  id_usuario, apartamento, bloco, busca, de, ate, codigo, comNumero = false, limit = 50, offset = 0,
} = {}, db = pool) {
  const params = [idCondominio];
  const p = (v) => `$${params.push(v)}`;
  const where = ["e.id_condominio = $1", "e.status = 'RETIRADA'"];
  if (id_usuario) where.push(`e.id_usuario_entregou = ${p(id_usuario)}`);
  if (apartamento) where.push(`LOWER(e.apartamento) = LOWER(${p(apartamento)})`);
  if (bloco) where.push(`LOWER(e.bloco) = LOWER(${p(bloco)})`);
  if (de) where.push(`e.retirada_em >= ${p(de)}::date::timestamp AT TIME ZONE 'America/Sao_Paulo'`);
  if (ate) where.push(`e.retirada_em < (${p(ate)}::date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo'`);
  if (codigo === 'sem') where.push('e.justificativa_sem_codigo IS NOT NULL');
  if (codigo === 'com') where.push('e.justificativa_sem_codigo IS NULL');
  const texto = dobra(`CONCAT_WS(' ', ${comNumero ? 'e.numero,' : ''} e.apartamento, e.bloco, m.nome, e.destinatario, e.remetente,
    e.transportadora, e.codigo_rastreio, e.retirado_por, g.nome, e.justificativa_sem_codigo)`);
  for (const termo of String(busca || '').split(/\s+/).filter(Boolean)) {
    where.push(`strpos(${texto}, ${dobra(`${p(termo)}::text`)}) > 0`);
  }
  const from = `FROM encomendas e
       LEFT JOIN moradores m ON m.id_morador = e.id_morador
       LEFT JOIN usuarios g ON g.id_usuario = e.id_usuario_entregou
      WHERE ${where.join(' AND ')}`;
  const { rows: [totais] } = await db.query(
    `SELECT COUNT(*)::int AS total, COUNT(e.justificativa_sem_codigo)::int AS sem_codigo ${from}`, params,
  );
  const { rows } = await db.query(
    `SELECT e.*, m.nome AS morador_nome, g.nome AS entregou_nome ${from}
      ORDER BY e.retirada_em DESC, e.id_encomenda DESC
      LIMIT ${p(Math.min(Number(limit) || 50, 500))} OFFSET ${p(Number(offset) || 0)}`,
    params,
  );
  return { ...totais, entregas: rows };
}

/** Quem já entregou alguma encomenda no condomínio (inclui desativados): opções do filtro do admin. */
async function listEntregadores(idCondominio, db = pool) {
  const { rows } = await db.query(
    `SELECT u.id_usuario, u.nome FROM usuarios u
      WHERE u.id_condominio = $1
        AND EXISTS (SELECT 1 FROM encomendas e WHERE e.id_condominio = $1 AND e.id_usuario_entregou = u.id_usuario)
      ORDER BY u.nome`,
    [idCondominio],
  );
  return rows;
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
  list, getDetalhe, getById, getByIdGlobal, getAguardandoByNumero, create, marcarRetirada, listEntregas, listEntregadores, setAlerta,
  listAlertasAbertos, resolverAlerta,
  listLembretesVencidos, registrarLembrete,
};
