const express = require('express');
const cors = require('cors');
const pool = require('./db/pool');
const routes = require('./routes');

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(cors());
  // Guarda o corpo cru: a assinatura do webhook da Meta é calculada sobre ele.
  app.use(express.json({ limit: '2mb', verify: (req, res, buf) => { req.rawBody = buf; } }));

  app.get('/api/health', async (req, res) => {
    try {
      const { rows } = await pool.query('SELECT NOW() AS now');
      return res.json({ ok: true, message: 'API Chegou online', db_time: rows[0].now });
    } catch (err) {
      console.error('[HEALTH_ERROR]', err.message);
      return res.status(500).json({ ok: false, error: 'Erro ao conectar no banco.' });
    }
  });

  app.use('/api', routes);

  // Express 5 repassa erros de handlers async para cá
  app.use((err, req, res, next) => {
    console.error('[API_ERROR]', req.method, req.originalUrl, err);
    if (res.headersSent) return next(err);
    return res.status(500).json({ ok: false, error: 'Erro interno.' });
  });

  return app;
}

module.exports = { createApp };
