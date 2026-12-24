const pool = require('../db/pool');

async function getById(idCondominio, db = pool) {
  const { rows } = await db.query('SELECT * FROM condominios WHERE id_condominio = $1', [idCondominio]);
  return rows[0] || null;
}

async function create({ nome, lembrete_horas = 24, lembrete_max = 1, teste_dias = null }, db = pool) {
  const { rows } = await db.query(
    `INSERT INTO condominios (nome, lembrete_horas, lembrete_max, teste_ate)
     VALUES ($1, $2, $3, NOW() + make_interval(days => $4::int)) RETURNING *`,
    [nome, lembrete_horas, lembrete_max, teste_dias],
  );
  return rows[0];
}

async function updateConfig(idCondominio, { nome, lembrete_horas, lembrete_max, avisar_todos }, db = pool) {
  const { rows } = await db.query(
    `UPDATE condominios
        SET nome = COALESCE($2, nome),
            lembrete_horas = COALESCE($3, lembrete_horas),
            lembrete_max = COALESCE($4, lembrete_max),
            avisar_todos = COALESCE($5, avisar_todos),
            updated_at = NOW()
      WHERE id_condominio = $1
      RETURNING *`,
    [idCondominio, nome ?? null, lembrete_horas ?? null, lembrete_max ?? null, avisar_todos ?? null],
  );
  return rows[0] || null;
}

module.exports = { getById, create, updateConfig };
