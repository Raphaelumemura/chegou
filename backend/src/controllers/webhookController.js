const meta = require('../services/metaService');
const webhookService = require('../services/webhookService');

/** GET: verificação da Meta ao cadastrar a URL do webhook (devolve o hub.challenge). */
function verify(req, res) {
  const { verifyToken } = meta.cfg();
  if (req.query['hub.mode'] === 'subscribe' && verifyToken && req.query['hub.verify_token'] === verifyToken) {
    return res.status(200).type('text/plain').send(String(req.query['hub.challenge'] || ''));
  }
  return res.sendStatus(403);
}

/** POST: confere a assinatura, responde 200 na hora e processa depois (a Meta reenvia se demorar). */
function receive(req, res) {
  if (!meta.verifySignature(req.rawBody, req.get('x-hub-signature-256'))) {
    console.error('[META_WEBHOOK_BAD_SIGNATURE]');
    return res.sendStatus(401);
  }
  res.sendStatus(200);
  setImmediate(() => {
    webhookService.processarPayload(req.body).catch((err) => console.error('[META_WEBHOOK_ERROR]', err));
  });
  return undefined;
}

module.exports = { verify, receive };
