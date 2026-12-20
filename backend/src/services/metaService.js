// Meta Cloud API (WhatsApp oficial), direto, sem intermediário.
// Docs: https://developers.facebook.com/documentation/business-messaging/whatsapp
const crypto = require('crypto');
require('dotenv').config();

function cfg() {
  return {
    version: process.env.META_GRAPH_VERSION || 'v23.0',
    token: process.env.META_ACCESS_TOKEN,
    phoneNumberId: process.env.META_PHONE_NUMBER_ID,
    wabaId: process.env.META_WABA_ID,
    appSecret: process.env.META_APP_SECRET,
    verifyToken: process.env.META_WEBHOOK_VERIFY_TOKEN,
    enabled: process.env.META_SEND_ENABLED !== 'false',
  };
}

class MetaError extends Error {
  constructor(message, { status, code, details } = {}) {
    super(message);
    this.name = 'MetaError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function graph(path, { method = 'GET', json, form } = {}) {
  const c = cfg();
  if (!c.token) throw new MetaError('META_ACCESS_TOKEN não configurado.');
  const headers = { Authorization: `Bearer ${c.token}` };
  let bodyOut;
  if (json) {
    headers['Content-Type'] = 'application/json';
    bodyOut = JSON.stringify(json);
  } else if (form) {
    bodyOut = form;
  }
  const res = await fetch(`https://graph.facebook.com/${c.version}/${path}`, { method, headers, body: bodyOut });
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  if (!res.ok || data.error) {
    const e = data.error || {};
    throw new MetaError(e.message || `Meta HTTP ${res.status}`, {
      status: res.status,
      code: e.code,
      details: e.error_data?.details || e.error_user_msg,
    });
  }
  return data;
}

/** Envia um modelo aprovado. Devolve o wamid da mensagem. */
async function sendTemplate(to, template) {
  const c = cfg();
  if (!c.enabled) {
    console.log('[META_SEND_DISABLED]', to, template.name);
    return { wamid: null, disabled: true };
  }
  const data = await graph(`${c.phoneNumberId}/messages`, {
    method: 'POST',
    json: { messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'template', template },
  });
  return { wamid: data.messages?.[0]?.id || null };
}

/** Texto livre: só funciona dentro da janela de 24h depois que o morador escreveu. */
async function sendText(to, text) {
  const c = cfg();
  if (!c.enabled) return { wamid: null, disabled: true };
  const data = await graph(`${c.phoneNumberId}/messages`, {
    method: 'POST',
    json: { messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'text', text: { body: text } },
  });
  return { wamid: data.messages?.[0]?.id || null };
}

/** Sobe a foto para a Meta e devolve o media id (vale 30 dias), usado no cabeçalho do modelo. */
async function uploadMedia(buffer, mimeType, filename = 'encomenda.jpg') {
  const c = cfg();
  if (!c.enabled) return null;
  const form = new FormData();
  form.append('messaging_product', 'whatsapp');
  form.append('type', mimeType);
  form.append('file', new Blob([buffer], { type: mimeType }), filename);
  const data = await graph(`${c.phoneNumberId}/media`, { method: 'POST', form });
  return data.id;
}

/** Confere o cabeçalho X-Hub-Signature-256 (HMAC-SHA256 do corpo cru com o App Secret). */
function verifySignature(rawBody, header, appSecret = cfg().appSecret) {
  if (!appSecret || !rawBody || !header || !header.startsWith('sha256=')) return false;
  const expected = crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
  const got = header.slice('sha256='.length);
  if (got.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(got, 'hex'), Buffer.from(expected, 'hex'));
}

module.exports = { cfg, graph, sendTemplate, sendText, uploadMedia, verifySignature, MetaError };
