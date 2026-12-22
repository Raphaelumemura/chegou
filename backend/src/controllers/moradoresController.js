const moradoresRepo = require('../repositories/moradoresRepository');
const moradoresService = require('../services/moradoresService');
const notificacao = require('../services/notificacaoService');

const IMPORTAR_MAX = 2000;

const recusar = (res, { status, erro }) => res.status(status).json({ ok: false, error: erro });

async function list(req, res) {
  const rows = await moradoresRepo.list(req.idCondominio, { apartamento: req.query.apartamento, bloco: req.query.bloco });
  return res.json({ ok: true, moradores: rows });
}

/** Lista do admin: também os desativados e a situação da mensagem de cadastro. */
async function listAdmin(req, res) {
  return res.json({ ok: true, moradores: await moradoresRepo.listAdmin(req.idCondominio) });
}

async function create(req, res) {
  const r = await moradoresService.criar(req.idCondominio, req.body || {});
  if (r.erro) return recusar(res, r);
  // Por padrão manda o cadastro_morador (opt-in). enviar_boas_vindas=false para cadastrar em silêncio.
  let boas_vindas = null;
  if (req.body.enviar_boas_vindas !== false) boas_vindas = await notificacao.enviarCadastro(r.morador);
  return res.status(201).json({ ok: true, morador: r.morador, boas_vindas });
}

async function update(req, res) {
  const body = req.body || {};
  const r = await moradoresService.alterar(req.idCondominio, Number(req.params.id), body);
  if (r.erro) return recusar(res, r);
  let boas_vindas = null;
  if (r.trocouNumero && body.enviar_boas_vindas === true) boas_vindas = await notificacao.enviarCadastro(r.morador);
  return res.json({ ok: true, morador: r.morador, boas_vindas });
}

async function remove(req, res) {
  const ok = await moradoresRepo.softDelete(req.idCondominio, Number(req.params.id));
  if (!ok) return res.status(404).json({ ok: false, error: 'Morador não encontrado.' });
  return res.json({ ok: true });
}

async function reativar(req, res) {
  const r = await moradoresService.reativar(req.idCondominio, Number(req.params.id));
  if (r.erro) return recusar(res, r);
  return res.json({ ok: true, morador: r.morador });
}

async function reenviarCadastro(req, res) {
  const morador = await moradoresRepo.getById(req.idCondominio, Number(req.params.id));
  if (!morador || !morador.ativo) return res.status(404).json({ ok: false, error: 'Morador não encontrado.' });
  const r = await notificacao.enviarCadastro(morador);
  return res.status(r.ok ? 200 : 422).json({ ok: r.ok, error: r.ok ? undefined : r.erro, resultado: r });
}

/**
 * Morador que tinha pedido para parar e procurou a administração para voltar (é o que a resposta
 * do "Parar avisos" orienta). Volta para PENDENTE e recebe o cadastro_morador para confirmar.
 */
async function voltarAvisos(req, res) {
  const morador = await moradoresRepo.voltarAvisos(req.idCondominio, Number(req.params.id));
  if (!morador) return res.status(404).json({ ok: false, error: 'Esse morador não está com os avisos parados.' });
  return res.json({ ok: true, morador, boas_vindas: await notificacao.enviarCadastro(morador) });
}

async function importar(req, res) {
  const { linhas, simular } = req.body || {};
  if (!Array.isArray(linhas) || !linhas.length) return res.status(400).json({ ok: false, error: 'A planilha está vazia.' });
  if (linhas.length > IMPORTAR_MAX) {
    return res.status(400).json({ ok: false, error: `A planilha passa de ${IMPORTAR_MAX} linhas. Divida em partes.` });
  }
  const resultado = await moradoresService.importar(req.idCondominio, linhas, { simular: simular === true });
  return res.json({ ok: true, resultado });
}

module.exports = { list, listAdmin, create, update, remove, reativar, reenviarCadastro, voltarAvisos, importar };
