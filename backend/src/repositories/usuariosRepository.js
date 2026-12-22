const pool = require('../db/pool');

const PUBLICO = 'id_usuario, id_condominio, nome, email, papel, ativo, created_at';

async function getByEmail(email, db = pool) {
  const { rows } = await db.query(
    `SELECT u.* FROM usuarios u JOIN condominios c ON c.id_condominio = u.id_condominio AND c.ativo = TRUE
      WHERE LOWER(u.email) = LOWER($1) AND u.ativo = TRUE`,
    [email],
  );
  return rows[0] || null;
}

/** Usuário que ainda pode usar o sistema (ele e o condomínio ativos). Traz a senha_hash: só para o login/JWT. */
async function getAtivo(idCondominio, idUsuario, db = pool) {
  const { rows } = await db.query(
    `SELECT u.* FROM usuarios u JOIN condominios c ON c.id_condominio = u.id_condominio AND c.ativo = TRUE
      WHERE u.id_condominio = $1 AND u.id_usuario = $2 AND u.ativo = TRUE`,
    [idCondominio, idUsuario],
  );
  return rows[0] || null;
}

async function listPorteiros(idCondominio, db = pool) {
  const { rows } = await db.query(
    `SELECT ${PUBLICO} FROM usuarios WHERE id_condominio = $1 AND papel = 'porteiro' ORDER BY ativo DESC, nome`,
    [idCondominio],
  );
  return rows;
}

async function create({ id_condominio, nome, email, senha_hash, papel }, db = pool) {
  const { rows } = await db.query(
    `INSERT INTO usuarios (id_condominio, nome, email, senha_hash, papel)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING ${PUBLICO}`,
    [id_condominio, nome, email, senha_hash, papel],
  );
  return rows[0];
}

/** Só mexe em porteiro: o administrador não é alterado por aqui. */
async function updatePorteiro(idCondominio, idUsuario, { nome, email, senha_hash, ativo }, db = pool) {
  const { rows } = await db.query(
    `UPDATE usuarios
        SET nome = COALESCE($3, nome), email = COALESCE($4, email),
            senha_hash = COALESCE($5, senha_hash), ativo = COALESCE($6, ativo)
      WHERE id_condominio = $1 AND id_usuario = $2 AND papel = 'porteiro'
      RETURNING ${PUBLICO}`,
    [idCondominio, idUsuario, nome ?? null, email ?? null, senha_hash ?? null, ativo ?? null],
  );
  return rows[0] || null;
}

module.exports = { getByEmail, getAtivo, listPorteiros, create, updatePorteiro };
