const pool = require('../db/pool');

async function create(idCondominio, { id_usuario, foto_path }, db = pool) {
  const { rows } = await db.query(
    `INSERT INTO fotos_pendentes (id_condominio, id_usuario, foto_path) VALUES ($1, $2, $3)
     RETURNING id_foto, created_at`,
    [idCondominio, id_usuario || null, foto_path],
  );
  return rows[0];
}

/** Fila da portaria: a foto mais antiga primeiro. */
async function listPendentes(idCondominio, db = pool) {
  const { rows } = await db.query(
    `SELECT f.id_foto, f.created_at, u.nome AS usuario_nome
       FROM fotos_pendentes f LEFT JOIN usuarios u ON u.id_usuario = f.id_usuario
      WHERE f.id_condominio = $1 AND f.usada_em IS NULL
      ORDER BY f.id_foto LIMIT 200`,
    [idCondominio],
  );
  return rows;
}

async function getPendente(idCondominio, idFoto, db = pool) {
  const { rows } = await db.query(
    'SELECT * FROM fotos_pendentes WHERE id_condominio = $1 AND id_foto = $2 AND usada_em IS NULL',
    [idCondominio, idFoto],
  );
  return rows[0] || null;
}

/** Reserva a foto para uma encomenda. Só um registro consegue, mesmo com dois computadores abertos. */
async function reservar(idCondominio, idFoto, db = pool) {
  const { rows } = await db.query(
    `UPDATE fotos_pendentes SET usada_em = NOW()
      WHERE id_condominio = $1 AND id_foto = $2 AND usada_em IS NULL RETURNING *`,
    [idCondominio, idFoto],
  );
  return rows[0] || null;
}

async function liberar(idCondominio, idFoto, db = pool) {
  await db.query('UPDATE fotos_pendentes SET usada_em = NULL WHERE id_condominio = $1 AND id_foto = $2', [idCondominio, idFoto]);
}

async function descartar(idCondominio, idFoto, db = pool) {
  const { rows } = await db.query(
    'DELETE FROM fotos_pendentes WHERE id_condominio = $1 AND id_foto = $2 AND usada_em IS NULL RETURNING foto_path',
    [idCondominio, idFoto],
  );
  return rows[0] || null;
}

module.exports = { create, listPendentes, getPendente, reservar, liberar, descartar };
