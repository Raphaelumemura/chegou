const moradoresRepo = require('../repositories/moradoresRepository');
const notificacao = require('../services/notificacaoService');
const { canonicalPhone, isValidBrMobile } = require('../utils/phoneBr');

function validar(body, parcial = false) {
  const out = {};
  if (!parcial || body.nome !== undefined) {
    if (!String(body.nome || '').trim()) return { erro: 'Informe o nome.' };
    out.nome = String(body.nome).trim();
  }
  if (!parcial || body.whatsapp !== undefined) {
    if (!isValidBrMobile(body.whatsapp)) return { erro: 'WhatsApp inválido. Use DDD + celular, ex.: (44) 99143-5168.' };
    out.whatsapp = canonicalPhone(body.whatsapp);
  }
  if (!parcial || body.apartamento !== undefined) {
    if (!String(body.apartamento || '').trim()) return { erro: 'Informe o apartamento.' };
    out.apartamento = String(body.apartamento).trim();
  }
  if (body.bloco !== undefined) out.bloco = String(body.bloco || '').trim() || null;
  return { dados: out };
}

async function list(req, res) {
  const rows = await moradoresRepo.list(req.idCondominio, { apartamento: req.query.apartamento, bloco: req.query.bloco });
  return res.json({ ok: true, moradores: rows });
}

async function create(req, res) {
  const { erro, dados } = validar(req.body || {});
  if (erro) return res.status(400).json({ ok: false, error: erro });
  const morador = await moradoresRepo.create(req.idCondominio, dados);
  // Por padrão manda o cadastro_morador (opt-in). enviar_boas_vindas=false para cadastrar em silêncio.
  let boas_vindas = null;
  if (req.body.enviar_boas_vindas !== false) boas_vindas = await notificacao.enviarCadastro(morador);
  return res.status(201).json({ ok: true, morador, boas_vindas });
}

async function update(req, res) {
  const { erro, dados } = validar(req.body || {}, true);
  if (erro) return res.status(400).json({ ok: false, error: erro });
  const morador = await moradoresRepo.update(req.idCondominio, Number(req.params.id), dados);
  if (!morador) return res.status(404).json({ ok: false, error: 'Morador não encontrado.' });
  return res.json({ ok: true, morador });
}

async function remove(req, res) {
  const ok = await moradoresRepo.softDelete(req.idCondominio, Number(req.params.id));
  if (!ok) return res.status(404).json({ ok: false, error: 'Morador não encontrado.' });
  return res.json({ ok: true });
}

async function reenviarCadastro(req, res) {
  const morador = await moradoresRepo.getById(req.idCondominio, Number(req.params.id));
  if (!morador || !morador.ativo) return res.status(404).json({ ok: false, error: 'Morador não encontrado.' });
  const r = await notificacao.enviarCadastro(morador);
  return res.status(r.ok ? 200 : 422).json({ ok: r.ok, resultado: r });
}

module.exports = { list, create, update, remove, reenviarCadastro };
