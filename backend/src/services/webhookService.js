// Processa o que a Meta manda no webhook: status das mensagens enviadas e respostas dos moradores.
// Payload: entry[].changes[].value.{statuses[], messages[], contacts[]}
const { phoneVariants, canonicalPhone } = require('../utils/phoneBr');
const meta = require('./metaService');
const moradoresRepo = require('../repositories/moradoresRepository');
const encomendasRepo = require('../repositories/encomendasRepository');
const mensagensRepo = require('../repositories/mensagensRepository');

const STATUS_META = { sent: 'ENVIADA', delivered: 'ENTREGUE', read: 'LIDA', failed: 'FALHOU' };
const PALAVRAS_PARAR = /^\s*(sair|parar|parar avisos|stop|cancelar avisos)\s*[.!]?\s*$/i;

const RESPOSTAS = {
  OPTIN: 'Pronto! Você vai receber por aqui os avisos de encomendas da portaria.',
  OPTOUT: 'Tudo certo. Você não vai mais receber os avisos de encomendas por aqui. Para voltar, fale com a administração do condomínio.',
  NAO_E_MINHA: 'Obrigado por avisar. A portaria vai conferir essa encomenda.',
  NAO_RECONHECE: 'Obrigado por avisar. A portaria vai verificar essa retirada com urgência.',
};

/** Extrai a ação de uma mensagem recebida: botão de modelo, botão interativo ou texto "SAIR". */
function extrairAcao(msg) {
  let payload = null;
  if (msg.type === 'button') payload = msg.button?.payload || null;
  else if (msg.type === 'interactive') payload = msg.interactive?.button_reply?.id || null;
  if (payload) {
    const [acao, id] = String(payload).split(':');
    if (['OPTIN', 'OPTOUT', 'NAO_E_MINHA', 'NAO_RECONHECE'].includes(acao) && /^\d+$/.test(id || '')) {
      return { acao, id: Number(id) };
    }
  }
  const texto = msg.type === 'text' ? msg.text?.body : msg.button?.text;
  if (texto && PALAVRAS_PARAR.test(texto)) return { acao: 'OPTOUT', id: null };
  return null;
}

async function processarStatus(st) {
  const status = STATUS_META[st.status];
  if (!status) return;
  const erro = st.errors?.length ? st.errors.map((e) => `${e.code} ${e.title || e.message || ''}`.trim()).join('; ') : null;
  if (erro) console.error('[META_STATUS_FAILED]', st.id, st.recipient_id, erro);
  await mensagensRepo.atualizarStatusPorWamid(st.id, status, erro);
}

async function aplicarAcao(acao, from, variants) {
  const { acao: tipo, id } = acao;
  if (tipo === 'OPTOUT' && id === null) {
    const rows = await moradoresRepo.setOptinByPhone(variants, 'RECUSADO');
    return rows.length ? 'OPTOUT' : null;
  }
  if (tipo === 'OPTIN' || tipo === 'OPTOUT') {
    const morador = await moradoresRepo.getByIdGlobal(id);
    // O payload só vale para o próprio número que recebeu o modelo
    if (!morador || !variants.includes(morador.whatsapp)) return null;
    await moradoresRepo.setOptin(id, tipo === 'OPTIN' ? 'ATIVO' : 'RECUSADO');
    return tipo;
  }
  if (tipo === 'NAO_E_MINHA' || tipo === 'NAO_RECONHECE') {
    const enc = await encomendasRepo.getByIdGlobal(id);
    if (!enc) return null;
    const moradores = await moradoresRepo.findByPhone(variants);
    const daUnidade = moradores.some((m) => m.id_condominio === enc.id_condominio
      && m.apartamento === enc.apartamento && (m.bloco || '') === (enc.bloco || ''));
    if (!daUnidade) return null;
    await encomendasRepo.setAlerta(id, tipo);
    console.log('[ALERTA_PORTARIA]', enc.id_condominio, enc.numero, tipo, from);
    return tipo;
  }
  return null;
}

async function processarMensagem(msg) {
  const from = canonicalPhone(msg.from);
  const variants = phoneVariants(from);
  const moradores = await moradoresRepo.findByPhone(variants);
  const morador = moradores[0];
  const acao = extrairAcao(msg);
  let idEncomenda = null;
  if (acao?.acao === 'NAO_E_MINHA' || acao?.acao === 'NAO_RECONHECE') idEncomenda = acao.id;

  await mensagensRepo.create({
    id_condominio: morador?.id_condominio,
    id_morador: morador?.id_morador,
    id_encomenda: idEncomenda,
    direcao: 'IN',
    whatsapp: from,
    wamid: msg.id,
    status: 'RECEBIDA',
    conteudo: msg,
  });

  if (!acao) return null;
  const feita = await aplicarAcao(acao, from, variants);
  if (feita && RESPOSTAS[feita]) {
    // Mensagem livre: o morador acabou de escrever, então a janela de 24h está aberta.
    try {
      await meta.sendText(from, RESPOSTAS[feita]);
    } catch (err) {
      console.error('[META_REPLY_ERROR]', from, err.message);
    }
  }
  return feita;
}

async function processarPayload(body) {
  if (body?.object !== 'whatsapp_business_account') return;
  for (const entry of body.entry || []) {
    for (const change of entry.changes || []) {
      if (change.field !== 'messages') continue;
      const value = change.value || {};
      for (const st of value.statuses || []) await processarStatus(st);
      for (const msg of value.messages || []) await processarMensagem(msg);
    }
  }
}

module.exports = { processarPayload, extrairAcao, processarMensagem, processarStatus };
