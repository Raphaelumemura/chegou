// Envio dos modelos pelo WhatsApp. Toda mensagem é registrada em `mensagens` antes de sair
// (status ENVIANDO) e atualizada com o wamid; o webhook completa ENTREGUE/LIDA/FALHOU.
const fs = require('fs/promises');
const path = require('path');
const meta = require('./metaService');
const templates = require('./templates');
const condominiosRepo = require('../repositories/condominiosRepository');
const moradoresRepo = require('../repositories/moradoresRepository');
const encomendasRepo = require('../repositories/encomendasRepository');
const mensagensRepo = require('../repositories/mensagensRepository');

function uploadDir() {
  return process.env.UPLOAD_DIR || path.join(__dirname, '../../uploads');
}

async function enviar({ id_condominio, morador, id_encomenda, template }) {
  const msg = await mensagensRepo.create({
    id_condominio,
    id_morador: morador.id_morador,
    id_encomenda,
    direcao: 'OUT',
    whatsapp: morador.whatsapp,
    template: template.name,
    status: 'ENVIANDO',
    conteudo: template,
  });
  try {
    const { wamid } = await meta.sendTemplate(morador.whatsapp, template);
    if (wamid) await mensagensRepo.marcarEnviada(msg.id_mensagem, wamid);
    console.log('[META_SEND]', template.name, morador.whatsapp, wamid);
    return { ok: true, id_mensagem: msg.id_mensagem, wamid };
  } catch (err) {
    console.error('[META_SEND_ERROR]', template.name, morador.whatsapp, err.message, err.details || '');
    await mensagensRepo.marcarFalha(msg.id_mensagem, `${err.code || ''} ${err.message}`.trim());
    return { ok: false, id_mensagem: msg.id_mensagem, erro: err.message };
  }
}

/**
 * Quem recebe os avisos da encomenda: só o morador identificado. Sem morador identificado, ou com
 * `avisar_todos` ligado no condomínio, todos da unidade. Quem pediu para parar nunca recebe.
 */
async function destinatarios(encomenda, condominio) {
  if (encomenda.id_morador && !condominio.avisar_todos) {
    const m = await moradoresRepo.getById(encomenda.id_condominio, encomenda.id_morador);
    return m && m.ativo && m.optin_status !== 'RECUSADO' ? [m] : [];
  }
  return moradoresRepo.listDestinatarios(encomenda.id_condominio, encomenda);
}

async function mediaIdDaFoto(encomenda) {
  if (!encomenda.foto_path) return null;
  try {
    const file = path.join(uploadDir(), encomenda.foto_path);
    const buffer = await fs.readFile(file);
    const mime = /\.png$/i.test(file) ? 'image/png' : 'image/jpeg';
    return await meta.uploadMedia(buffer, mime, path.basename(file));
  } catch (err) {
    console.error('[META_MEDIA_ERROR]', encomenda.id_encomenda, err.message);
    return null;
  }
}

async function notificarRecebida(encomenda) {
  const condominio = await condominiosRepo.getById(encomenda.id_condominio);
  const lista = await destinatarios(encomenda, condominio);
  if (!lista.length) return [];
  // O cabeçalho do modelo exige a imagem: sem foto (ou se o upload falhar), não dá para enviar este modelo.
  const mediaId = await mediaIdDaFoto(encomenda);
  if (!mediaId) {
    console.error('[NOTIFICAR_RECEBIDA_SEM_FOTO]', encomenda.id_encomenda);
    return lista.map((m) => ({ ok: false, id_morador: m.id_morador, erro: 'Encomenda sem foto enviada à Meta.' }));
  }
  const out = [];
  for (const morador of lista) {
    const template = templates.encomendaRecebida({ morador, condominio, encomenda, mediaId });
    out.push({ id_morador: morador.id_morador, ...(await enviar({ id_condominio: encomenda.id_condominio, morador, id_encomenda: encomenda.id_encomenda, template })) });
  }
  return out;
}

async function notificarRetirada(encomenda) {
  const condominio = await condominiosRepo.getById(encomenda.id_condominio);
  const lista = await destinatarios(encomenda, condominio);
  const out = [];
  for (const morador of lista) {
    const template = templates.avisoRetirada({ condominio, encomenda });
    out.push({ id_morador: morador.id_morador, ...(await enviar({ id_condominio: encomenda.id_condominio, morador, id_encomenda: encomenda.id_encomenda, template })) });
  }
  return out;
}

async function notificarAguardando(encomenda) {
  const condominio = await condominiosRepo.getById(encomenda.id_condominio);
  const lista = await destinatarios(encomenda, condominio);
  const out = [];
  for (const morador of lista) {
    const template = templates.avisoAguardando({ condominio, encomenda });
    out.push({ id_morador: morador.id_morador, ...(await enviar({ id_condominio: encomenda.id_condominio, morador, id_encomenda: encomenda.id_encomenda, template })) });
  }
  return out;
}

async function enviarCadastro(morador) {
  if (morador.optin_status === 'RECUSADO') return { ok: false, erro: 'Morador pediu para não receber avisos.' };
  const condominio = await condominiosRepo.getById(morador.id_condominio);
  const template = templates.cadastroMorador({ morador, condominio });
  return enviar({ id_condominio: morador.id_condominio, morador, id_encomenda: null, template });
}

module.exports = { notificarRecebida, notificarRetirada, notificarAguardando, enviarCadastro, uploadDir };
