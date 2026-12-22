// Números do painel inicial do admin. Dias e horas no horário de Brasília.
const pool = require('../db/pool');

const TZ = "'America/Sao_Paulo'";
const HOJE = `date_trunc('day', NOW() AT TIME ZONE ${TZ}) AT TIME ZONE ${TZ}`;
// Início do período ($2 dias, contando hoje) e do período anterior, do mesmo tamanho
const INICIO = `(date_trunc('day', NOW() AT TIME ZONE ${TZ}) - make_interval(days => $2::int - 1)) AT TIME ZONE ${TZ}`;
const INICIO_ANTERIOR = `(date_trunc('day', NOW() AT TIME ZONE ${TZ}) - make_interval(days => 2 * $2::int - 1)) AT TIME ZONE ${TZ}`;

/** Como a portaria está agora. Parada: passou das horas do lembrete do condomínio. */
async function agora(idCondominio, db = pool) {
  const { rows } = await db.query(
    `SELECT COUNT(*) FILTER (WHERE e.status = 'AGUARDANDO')::int AS aguardando,
            COUNT(*) FILTER (WHERE e.status = 'AGUARDANDO'
              AND e.recebida_em < NOW() - make_interval(hours => c.lembrete_horas))::int AS paradas,
            COUNT(*) FILTER (WHERE e.recebida_em >= ${HOJE})::int AS chegaram_hoje,
            COUNT(*) FILTER (WHERE e.retirada_em >= ${HOJE})::int AS entregues_hoje,
            COUNT(*) FILTER (WHERE e.alerta IS NOT NULL AND e.alerta_resolvido_em IS NULL)::int AS alertas,
            MIN(e.recebida_em) AS primeira_em,
            c.nome AS condominio, c.lembrete_horas
       FROM condominios c LEFT JOIN encomendas e ON e.id_condominio = c.id_condominio AND e.status <> 'CANCELADA'
      WHERE c.id_condominio = $1
      GROUP BY c.id_condominio`,
    [idCondominio],
  );
  return rows[0];
}

/** Totais do período. O tempo até a retirada é a mediana: uma encomenda esquecida não distorce o número. */
async function periodo(idCondominio, dias, db = pool) {
  const { rows } = await db.query(
    `SELECT COUNT(*) FILTER (WHERE recebida_em >= ${INICIO})::int AS recebidas,
            COUNT(*) FILTER (WHERE recebida_em >= ${INICIO_ANTERIOR} AND recebida_em < ${INICIO})::int AS recebidas_anterior,
            COUNT(*) FILTER (WHERE retirada_em >= ${INICIO})::int AS retiradas,
            COUNT(*) FILTER (WHERE retirada_em >= ${INICIO} AND justificativa_sem_codigo IS NULL)::int AS com_codigo,
            (percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM retirada_em - recebida_em) / 60)
              FILTER (WHERE retirada_em >= ${INICIO}))::int AS minutos_ate_retirada,
            ${INICIO_ANTERIOR} AS inicio_anterior
       FROM encomendas WHERE id_condominio = $1 AND status <> 'CANCELADA'`,
    [idCondominio, dias],
  );
  return rows[0];
}

/** Avisos de encomenda no WhatsApp. Lido depende de o morador deixar ligada a confirmação de leitura. */
async function avisos(idCondominio, dias, db = pool) {
  const { rows } = await db.query(
    `SELECT COUNT(*) FILTER (WHERE status IN ('ENVIADA', 'ENTREGUE', 'LIDA'))::int AS enviados,
            COUNT(*) FILTER (WHERE status IN ('ENTREGUE', 'LIDA'))::int AS entregues,
            COUNT(*) FILTER (WHERE status = 'LIDA')::int AS lidos,
            COUNT(*) FILTER (WHERE status = 'FALHOU')::int AS falharam
       FROM mensagens
      WHERE id_condominio = $1 AND direcao = 'OUT' AND id_encomenda IS NOT NULL AND created_at >= ${INICIO}`,
    [idCondominio, dias],
  );
  return rows[0];
}

/** Uma linha por dia do período, inclusive os dias sem movimento. */
async function porDia(idCondominio, dias, db = pool) {
  const { rows } = await db.query(
    `WITH dias AS (
       SELECT generate_series(date_trunc('day', NOW() AT TIME ZONE ${TZ}) - make_interval(days => $2::int - 1),
                              date_trunc('day', NOW() AT TIME ZONE ${TZ}), INTERVAL '1 day')::date AS dia
     ), chegadas AS (
       SELECT (recebida_em AT TIME ZONE ${TZ})::date AS dia, COUNT(*)::int AS n FROM encomendas
        WHERE id_condominio = $1 AND status <> 'CANCELADA' AND recebida_em >= ${INICIO} GROUP BY 1
     ), saidas AS (
       SELECT (retirada_em AT TIME ZONE ${TZ})::date AS dia, COUNT(*)::int AS n FROM encomendas
        WHERE id_condominio = $1 AND retirada_em >= ${INICIO} GROUP BY 1
     )
     SELECT to_char(d.dia, 'YYYY-MM-DD') AS dia, COALESCE(c.n, 0) AS chegaram, COALESCE(s.n, 0) AS entregues
       FROM dias d LEFT JOIN chegadas c USING (dia) LEFT JOIN saidas s USING (dia) ORDER BY d.dia`,
    [idCondominio, dias],
  );
  return rows;
}

async function porHora(idCondominio, dias, db = pool) {
  const { rows } = await db.query(
    `SELECT EXTRACT(HOUR FROM recebida_em AT TIME ZONE ${TZ})::int AS hora, COUNT(*)::int AS total
       FROM encomendas WHERE id_condominio = $1 AND status <> 'CANCELADA' AND recebida_em >= ${INICIO}
      GROUP BY 1 ORDER BY 1`,
    [idCondominio, dias],
  );
  return rows;
}

/** Lojas que mais entregam; sem a loja, vale a transportadora. "amazon" e "Amazon" contam juntas. */
async function origens(idCondominio, dias, db = pool) {
  const { rows } = await db.query(
    `SELECT mode() WITHIN GROUP (ORDER BY origem) AS nome, COUNT(*)::int AS total
       FROM (SELECT TRIM(COALESCE(NULLIF(TRIM(remetente), ''), transportadora)) AS origem FROM encomendas
              WHERE id_condominio = $1 AND status <> 'CANCELADA' AND recebida_em >= ${INICIO}) o
      WHERE origem <> ''
      GROUP BY LOWER(origem) ORDER BY total DESC, nome LIMIT 5`,
    [idCondominio, dias],
  );
  return rows;
}

async function moradores(idCondominio, db = pool) {
  const { rows } = await db.query(
    `SELECT COUNT(*)::int AS ativos,
            COUNT(*) FILTER (WHERE optin_status <> 'RECUSADO')::int AS recebem,
            COUNT(DISTINCT (apartamento, COALESCE(bloco, '')))::int AS apartamentos
       FROM moradores WHERE id_condominio = $1 AND ativo = TRUE`,
    [idCondominio],
  );
  return rows[0];
}

/** As que esperam há mais tempo na portaria. */
async function maisAntigas(idCondominio, db = pool) {
  const { rows } = await db.query(
    `SELECT e.id_encomenda, e.apartamento, e.bloco, e.recebida_em, COALESCE(m.nome, e.destinatario) AS nome
       FROM encomendas e LEFT JOIN moradores m ON m.id_morador = e.id_morador
      WHERE e.id_condominio = $1 AND e.status = 'AGUARDANDO' ORDER BY e.recebida_em LIMIT 5`,
    [idCondominio],
  );
  return rows;
}

module.exports = { agora, periodo, avisos, porDia, porHora, origens, moradores, maisAntigas };
