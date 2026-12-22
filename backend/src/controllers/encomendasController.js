const encomendasRepo = require('../repositories/encomendasRepository');
const moradoresRepo = require('../repositories/moradoresRepository');
const mensagensRepo = require('../repositories/mensagensRepository');
const fotosRepo = require('../repositories/fotosRepository');
const notificacao = require('../services/notificacaoService');
const fotoService = require('../services/fotoService');
const { gerarNumeroEncomenda } = require('../utils/formatters');

const STATUS = ['AGUARDANDO', 'RETIRADA', 'CANCELADA'];

async function criarComNumero(idCondominio, dados) {
  for (let tentativa = 0; tentativa < 8; tentativa++) {
    try {
      return await encomendasRepo.create(idCondominio, { ...dados, numero: gerarNumeroEncomenda() });
    } catch (err) {
      if (err.code !== '23505') throw err; // número repetido entre as que estão na portaria: sorteia outro
    }
  }
  return null;
}

async function list(req, res) {
  const status = req.query.status && STATUS.includes(req.query.status) ? req.query.status : undefined;
  const rows = await encomendasRepo.list(req.idCondominio, {
    status, apartamento: req.query.apartamento, busca: String(req.query.busca || '').trim(), limit: req.query.limit, offset: req.query.offset,
  });
  return res.json({ ok: true, encomendas: rows });
}

async function get(req, res) {
  const enc = await encomendasRepo.getDetalhe(req.idCondominio, Number(req.params.id));
  if (!enc) return res.status(404).json({ ok: false, error: 'Encomenda não encontrada.' });
  const mensagens = await mensagensRepo.listByEncomenda(req.idCondominio, enc.id_encomenda);
  return res.json({ ok: true, encomenda: enc, mensagens });
}

/** Encomendas com resposta "Não é minha" / "Não reconheço" que a portaria ainda não conferiu. */
async function alertas(req, res) {
  return res.json({ ok: true, alertas: await encomendasRepo.listAlertasAbertos(req.idCondominio) });
}

async function resolverAlerta(req, res) {
  const encomenda = await encomendasRepo.resolverAlerta(req.idCondominio, Number(req.params.id), req.user.id_usuario);
  if (!encomenda) return res.status(404).json({ ok: false, error: 'Esse alerta já foi resolvido.' });
  return res.json({ ok: true, encomenda });
}

/**
 * Porteiro registra a encomenda e o Chegou avisa o morador. A foto vem no próprio envio (multipart)
 * ou da fila do celular (id_foto).
 */
async function create(req, res) {
  const b = req.body || {};
  const idFoto = !req.file && b.id_foto ? Number(b.id_foto) : null;
  if (!req.file && !idFoto) return res.status(400).json({ ok: false, error: 'Envie a foto da encomenda.' });
  let apartamento = String(b.apartamento || '').trim();
  let bloco = String(b.bloco || '').trim() || null;
  let idMorador = b.id_morador ? Number(b.id_morador) : null;

  if (idMorador) {
    const m = await moradoresRepo.getById(req.idCondominio, idMorador);
    if (!m || !m.ativo) return res.status(400).json({ ok: false, error: 'Morador não encontrado.' });
    apartamento = m.apartamento;
    bloco = m.bloco;
  }
  if (!apartamento) return res.status(400).json({ ok: false, error: 'Informe o apartamento ou o morador.' });

  let foto_path;
  if (idFoto) {
    const pendente = await fotosRepo.reservar(req.idCondominio, idFoto);
    if (!pendente) return res.status(409).json({ ok: false, error: 'Essa foto já foi usada ou descartada. Escolha outra.' });
    foto_path = pendente.foto_path;
  } else {
    foto_path = await fotoService.salvarFoto(req.idCondominio, req.file);
  }

  let encomenda = null;
  try {
    encomenda = await criarComNumero(req.idCondominio, {
      id_morador: idMorador, bloco, apartamento,
      destinatario: b.destinatario, remetente: b.remetente, transportadora: b.transportadora,
      codigo_rastreio: b.codigo_rastreio,
      foto_path, id_usuario_recebeu: req.user.id_usuario,
    });
  } finally {
    if (!encomenda && idFoto) await fotosRepo.liberar(req.idCondominio, idFoto);
  }
  if (!encomenda) return res.status(500).json({ ok: false, error: 'Não foi possível gerar o número da encomenda.' });

  const avisos = await notificacao.notificarRecebida(encomenda);
  return res.status(201).json({ ok: true, encomenda, avisos });
}

/** Retirada: por id (/encomendas/:id/retirada) ou pelo número que o morador mostra (/encomendas/retirada). */
async function retirada(req, res) {
  const b = req.body || {};
  const retiradoPor = String(b.retirado_por || '').trim();
  if (!retiradoPor) return res.status(400).json({ ok: false, error: 'Informe quem retirou.' });

  let alvo;
  if (req.params.id) alvo = await encomendasRepo.getById(req.idCondominio, Number(req.params.id));
  else if (b.numero) alvo = await encomendasRepo.getAguardandoByNumero(req.idCondominio, String(b.numero).trim());
  if (!alvo) return res.status(404).json({ ok: false, error: 'Encomenda não encontrada.' });
  if (alvo.status !== 'AGUARDANDO') return res.status(409).json({ ok: false, error: 'Essa encomenda já foi retirada ou cancelada.' });

  const encomenda = await encomendasRepo.marcarRetirada(req.idCondominio, alvo.id_encomenda, {
    retirado_por: retiradoPor, id_usuario_entregou: req.user.id_usuario,
  });
  if (!encomenda) return res.status(409).json({ ok: false, error: 'Essa encomenda já foi retirada.' });
  const avisos = await notificacao.notificarRetirada(encomenda);
  return res.json({ ok: true, encomenda, avisos });
}

async function foto(req, res) {
  const enc = await encomendasRepo.getById(req.idCondominio, Number(req.params.id));
  if (!enc || !enc.foto_path) return res.status(404).json({ ok: false, error: 'Foto não encontrada.' });
  return fotoService.enviarFoto(res, enc.foto_path);
}

module.exports = { list, get, create, retirada, foto, alertas, resolverAlerta };
