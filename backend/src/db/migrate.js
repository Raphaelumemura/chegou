// npm run migrate — roda, em ordem, as migrations de src/db/migrations que ainda não rodaram.
// Guarda o que já rodou em schema_migrations (o deploy por FTP não roda migrations sozinho).
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const pool = require('./pool');

async function migrate({ log = console.log } = {}) {
  const dir = path.join(__dirname, 'migrations');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  const client = await pool.connect();
  try {
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      arquivo TEXT PRIMARY KEY, executada_em TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
    const { rows } = await client.query('SELECT arquivo FROM schema_migrations');
    const feitas = new Set(rows.map((r) => r.arquivo));
    for (const file of files) {
      if (feitas.has(file)) continue;
      log(`[MIGRATION] ${file}`);
      await client.query('BEGIN');
      try {
        await client.query(fs.readFileSync(path.join(dir, file), 'utf8'));
        await client.query('INSERT INTO schema_migrations (arquivo) VALUES ($1)', [file]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`${file}: ${err.message}`);
      }
    }
    log('[MIGRATION] OK');
  } finally {
    client.release();
  }
}

if (require.main === module) {
  migrate()
    .catch((err) => {
      console.error('[MIGRATION_ERROR]', err.message);
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}

module.exports = { migrate };
