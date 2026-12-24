// Pedidos de teste grátis: o Brabo registra e o dono decide pelo link que recebe no WhatsApp.
const pedidosRepo = require('../repositories/pedidosTesteRepository');
const teste = require('../services/testeService');

function somenteBrabo(req, res, next) {
  if (!teste.chaveConfere(req.headers['x-chegou-chave'])) return res.status(403).json({ ok: false, error: 'Chave inválida.' });
  return next();
}

/** O código do link vai no cabeçalho, para não aparecer no log de acesso. */
async function comLink(req, res, next) {
  req.pedido = await teste.pedidoDoCodigo(req.headers['x-pedido']);
  if (!req.pedido) return res.status(404).json({ ok: false, error: 'Link inválido. Abra de novo pela mensagem do WhatsApp.' });
  return next();
}

const visivel = (p) => ({
  status: p.status, nome: p.nome, email: p.email, whatsapp: p.whatsapp, condominio: p.condominio, cidade: p.cidade,
  apartamentos: p.apartamentos, created_at: p.created_at, decidido_em: p.decidido_em,
  acesso_enviado_em: p.acesso_enviado_em, senha_criada_em: p.senha_criada_em,
});

/** Roda a ação e devolve o pedido como ficou. Recusa de regra vira a mensagem dela. */
const acao = (fn) => async (req, res) => {
  try {
    const acesso = await fn(req.pedido);
    return res.json({ ok: true, pedido: visivel(await pedidosRepo.getById(req.pedido.id_pedido)), acesso });
  } catch (err) {
    if (err instanceof teste.ErroPedido) return res.status(err.status).json({ ok: false, error: err.message });
    throw err;
  }
};

async function create(req, res) {
  try {
    return res.json({ ok: true, ...(await teste.registrar(req.body || {})) });
  } catch (err) {
    if (err instanceof teste.ErroPedido) return res.status(err.status).json({ ok: false, error: err.message });
    throw err;
  }
}

const get = (req, res) => res.json({ ok: true, pedido: visivel(req.pedido) });
const aprovar = acao((p) => teste.aprovar(p.id_pedido));
const recusar = acao((p) => teste.recusar(p.id_pedido));
const reenviar = acao((p) => {
  if (p.status !== 'APROVADO') throw new teste.ErroPedido('Aprove o pedido antes de enviar o acesso.', 409);
  return teste.enviarAcesso(p);
});

module.exports = { somenteBrabo, comLink, create, get, aprovar, recusar, reenviar };
