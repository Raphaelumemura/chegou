require('dotenv').config();
const { createApp } = require('./app');
const { startLembreteWatcher } = require('./services/lembreteService');

const PORT = process.env.PORT || 3020;
const app = createApp();

const server = app.listen(PORT, () => {
  console.log(`[CHEGOU_API] rodando em http://localhost:${PORT}`);
  startLembreteWatcher();
});

server.on('error', (err) => {
  console.error('[CHEGOU_API_LISTEN_ERROR]', err);
  process.exit(1);
});
