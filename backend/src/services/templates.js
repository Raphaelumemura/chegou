// Modelos de mensagem aprovados na Meta (conta WhatsApp "Chegou", categoria Utilidade, pt_BR).
// A ORDEM das variáveis aqui precisa bater com o texto aprovado. Se um modelo for editado na Meta,
// confira com: GET /{META_WABA_ID}/message_templates?name=<nome>  (scripts/meta-modelos.js lista todos).
//
// Botões de resposta rápida levam um payload "ACAO:id", que volta no webhook quando o morador toca.

const { dataHora, data, unidade, primeiroNome } = require('../utils/formatters');

// A Graph API exige um objeto aqui; texto puro é recusado (erro 100).
const LANG = { code: 'pt_BR' };

function body(...values) {
  return { type: 'body', parameters: values.map((v) => ({ type: 'text', text: String(v ?? '').trim() || '-' })) };
}

function quickReply(index, payload) {
  return { type: 'button', sub_type: 'quick_reply', index: String(index), parameters: [{ type: 'payload', payload }] };
}

/**
 * encomenda_recebida — cabeçalho com a foto.
 * {{1}} primeiro nome · {{2}} apartamento · {{3}} condomínio · {{4}} remetente · {{5}} recebida em · {{6}} número (ENC-4827)
 * Botão 0: "Não é minha"
 */
function encomendaRecebida({ morador, condominio, encomenda, mediaId }) {
  const components = [];
  if (mediaId) components.push({ type: 'header', parameters: [{ type: 'image', image: { id: mediaId } }] });
  components.push(
    body(
      primeiroNome(morador.nome),
      unidade(encomenda),
      condominio.nome,
      encomenda.remetente || encomenda.transportadora || 'não identificado',
      dataHora(encomenda.recebida_em),
      encomenda.numero,
    ),
    quickReply(0, `NAO_E_MINHA:${encomenda.id_encomenda}`),
  );
  return { name: 'encomenda_recebida', language: LANG, components };
}

/**
 * cadastro_morador — confirma o opt-in.
 * {{1}} primeiro nome · {{2}} condomínio · {{3}} apartamento
 * Botão 0: "Ok, quero receber" · Botão 1: "Parar avisos"
 */
function cadastroMorador({ morador, condominio }) {
  return {
    name: 'cadastro_morador',
    language: LANG,
    components: [
      body(primeiroNome(morador.nome), condominio.nome, unidade(morador)),
      quickReply(0, `OPTIN:${morador.id_morador}`),
      quickReply(1, `OPTOUT:${morador.id_morador}`),
    ],
  };
}

/**
 * aviso_aguardando — lembrete de encomenda parada.
 * {{1}} número · {{2}} condomínio · {{3}} apartamento · {{4}} desde (data)
 */
function avisoAguardando({ condominio, encomenda }) {
  return {
    name: 'aviso_aguardando',
    language: LANG,
    components: [body(encomenda.numero, condominio.nome, unidade(encomenda), data(encomenda.recebida_em))],
  };
}

/**
 * aviso_retirada — confirmação de segurança da retirada.
 * {{1}} número · {{2}} condomínio · {{3}} apartamento · {{4}} retirada em · {{5}} retirado por
 * Botão 0: "Não reconheço"
 */
function avisoRetirada({ condominio, encomenda }) {
  return {
    name: 'aviso_retirada',
    language: LANG,
    components: [
      body(
        encomenda.numero,
        condominio.nome,
        unidade(encomenda),
        dataHora(encomenda.retirada_em),
        encomenda.retirado_por || 'não informado',
      ),
      quickReply(0, `NAO_RECONHECE:${encomenda.id_encomenda}`),
    ],
  };
}

module.exports = { encomendaRecebida, cadastroMorador, avisoAguardando, avisoRetirada };
