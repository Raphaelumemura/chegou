const pool = require('../db/pool');

async function getByEmail(email, db = pool) {
  const { rows } = await db.query(
    'SELECT * FROM usuarios WHERE LOWER(email) = LOWER($1) AND ativo = TRUE',
    [email],
  );
  return rows[0] || null;
}

async function create({ id_condominio, nome, email, senha_hash, papel }, db = pool) {
  const { rows } = await db.query(
    `INSERT INTO usuarios (id_condominio, nome, email, senha_hash, papel)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id_usuario, id_condominio, nome, email, papel`,
    [id_condominio, nome, email, senha_hash, papel],
  );
  return rows[0];
}

module.exports = { getByEmail, create };
