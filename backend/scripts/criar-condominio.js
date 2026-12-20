// Cria um condomínio e o usuário administrador dele.
// node scripts/criar-condominio.js "Condomínio Jardim das Flores" "Nome do Síndico" sindico@exemplo.com 'senha-forte'
require('dotenv').config();
const bcrypt = require('bcryptjs');
const pool = require('../src/db/pool');
const condominiosRepo = require('../src/repositories/condominiosRepository');
const usuariosRepo = require('../src/repositories/usuariosRepository');

async function main() {
  const [nome, adminNome, email, senha] = process.argv.slice(2);
  if (!nome || !adminNome || !email || !senha || senha.length < 8) {
    console.error('Uso: node scripts/criar-condominio.js "<condomínio>" "<nome do admin>" <email> <senha (8+ caracteres)>');
    process.exitCode = 1;
    return;
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const c = await condominiosRepo.create({ nome }, client);
    const u = await usuariosRepo.create({
      id_condominio: c.id_condominio, nome: adminNome, email, senha_hash: await bcrypt.hash(senha, 10), papel: 'admin',
    }, client);
    await client.query('COMMIT');
    console.log(`Condomínio ${c.id_condominio} criado; admin ${u.email} (usuário ${u.id_usuario}).`);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[CRIAR_CONDOMINIO_ERROR]', err.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

main();
