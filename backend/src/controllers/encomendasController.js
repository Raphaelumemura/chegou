const encomendasRepo = require('../repositories/encomendasRepository');
const moradoresRepo = require('../repositories/moradoresRepository');
const mensagensRepo = require('../repositories/mensagensRepository');
const fotosRepo = require('../repositories/fotosRepository');
const notificacao = require('../services/notificacaoService');
const fotoService = require('../services/fotoService');
const { gerarNumeroEncomenda } = require('../utils/formatters');

const STATUS = ['AGUARDANDO', 'RETIRADA', 'CANCELADA'];
const JUSTIFICATIVA_MIN = 5;
const JUSTIFICATIVA_MAX = 200;

const ehAdmin = (req) => req.user.papel === 'admin';

/**
 * O número é o código de segurança da retirada: só o morador (no WhatsApp) e o admin veem.
 * Toda encomenda que sai desta API passa por aqui.
 */
function visivel(req, encomenda) {
  if (ehAdmin(req)) return encomenda;
  const { numero, ...resto } = encomenda;
  return resto;
}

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
    status, apartamento: req.query.apartamento, busca: String(req.query.busca || '').trim(),
    comNumero: ehAdmin(req), limit: req.query.limit, offset: req.query.offset,
  });
  return res.json({ ok: true, encomendas: rows.map((e) => visivel(req, e)) });
}

async function get(req, res) {
  const enc = await encomendasRepo.getDetalhe(req.idCondominio, Number(req.params.id));
  if (!enc) return res.status(404).json({ ok: false, error: 'Encomenda não encontrada.' });
  const mensagens = await mensagensRepo.listByEncomenda(req.idCondominio, enc.id_encomenda);
  return res.json({ ok: true, encomenda: visivel(req, enc), mensagens });
}

/** Encomendas com resposta "Não é minha" / "Não reconheço" que a portaria ainda não conferiu. */
async function alertas(req, res) {
  const rows = await encomendasRepo.listAlertasAbertos(req.idCondominio);
  return res.json({ ok: true, alertas: rows.map((e) => visivel(req, e)) });
}

async function resolverAlerta(req, res) {
  const encomenda = await encomendasRepo.resolverAlerta(req.idCondominio, Number(req.params.id), req.user.id_usuario);
  if (!encomenda) return res.status(404).json({ ok: false, error: 'Esse alerta já foi resolvido.' });
  return res.json({ ok: true, encomenda: visivel(req, encomenda) });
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
  return res.status(201).json({ ok: true, encomenda: visivel(req, encomenda), avisos });
}

async function concluirEntrega(req, res, alvo, { retiradoPor, justificativa }) {
  const encomenda = await encomendasRepo.marcarRetirada(req.idCondominio, alvo.id_encomenda, {
    retirado_por: retiradoPor, id_usuario_entregou: req.user.id_usuario, justificativa,
  });
  if (!encomenda) return res.status(409).json({ ok: false, error: 'Essa encomenda já foi retirada.' });
  const avisos = await notificacao.notificarRetirada(encomenda);
  return res.json({ ok: true, encomenda: visivel(req, encomenda), avisos });
}

/** Retirada só pelo número que o morador informa. */
async function retirada(req, res) {
  const b = req.body || {};
  const retiradoPor = String(b.retirado_por || '').trim();
  if (!retiradoPor) return res.status(400).json({ ok: false, error: 'Informe quem retirou.' });
  const numero = String(b.numero || '').trim();
  if (!numero) return res.status(400).json({ ok: false, error: 'Informe o número da encomenda.' });
  const alvo = await encomendasRepo.getAguardandoByNumero(req.idCondominio, numero);
  if (!alvo) return res.status(404).json({ ok: false, error: 'Encomenda não encontrada.' });
  return concluirEntrega(req, res, alvo, { retiradoPor });
}

/** Entrega de uma encomenda escolhida na lista: com o número dela ou sem ele (sem_codigo + justificativa). */
async function entregar(req, res) {
  const b = req.body || {};
  const retiradoPor = String(b.retirado_por || '').trim();
  if (!retiradoPor) return res.status(400).json({ ok: false, error: 'Informe quem retirou.' });
  const alvo = await encomendasRepo.getById(req.idCondominio, Number(req.params.id));
  if (!alvo) return res.status(404).json({ ok: false, error: 'Encomenda não encontrada.' });
  if (alvo.status !== 'AGUARDANDO') return res.status(409).json({ ok: false, error: 'Essa encomenda já foi retirada ou cancelada.' });

  if (b.sem_codigo === true) {
    const justificativa = String(b.justificativa || '').trim();
    if (justificativa.length < JUSTIFICATIVA_MIN) return res.status(400).json({ ok: false, error: 'Informe o motivo da entrega sem código.' });
    if (justificativa.length > JUSTIFICATIVA_MAX) return res.status(400).json({ ok: false, error: `O motivo pode ter até ${JUSTIFICATIVA_MAX} caracteres.` });
    return concluirEntrega(req, res, alvo, { retiradoPor, justificativa });
  }
  if (String(b.numero || '').trim().toUpperCase() !== alvo.numero) {
    return res.status(400).json({ ok: false, error: 'Esse número não é o desta encomenda. Confira com o morador.' });
  }
  return concluirEntrega(req, res, alvo, { retiradoPor });
}

function diaValido(v) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v);
}

/** Relatório de entregas: o porteiro vê só as dele; o admin vê todas, ou as de um porteiro (id_usuario). */
async function entregas(req, res) {
  const texto = (campo) => String(req.query[campo] || '').trim();
  const de = texto('de');
  const ate = texto('ate');
  if ((de && !diaValido(de)) || (ate && !diaValido(ate))) return res.status(400).json({ ok: false, error: 'Data inválida.' });
  const soMinhas = !ehAdmin(req) || texto('minhas') === '1';
  const r = await encomendasRepo.listEntregas(req.idCondominio, {
    id_usuario: soMinhas ? req.user.id_usuario : Number(texto('id_usuario')) || null,
    apartamento: texto('apartamento'), bloco: texto('bloco'), busca: texto('busca'), de, ate, codigo: texto('codigo'),
    comNumero: ehAdmin(req), limit: req.query.limit, offset: req.query.offset,
  });
  return res.json({ ok: true, ...r, entregas: r.entregas.map((e) => visivel(req, e)) });
}

async function entregadores(req, res) {
  return res.json({ ok: true, entregadores: await encomendasRepo.listEntregadores(req.idCondominio) });
}

async function foto(req, res) {
  const enc = await encomendasRepo.getById(req.idCondominio, Number(req.params.id));
  if (!enc || !enc.foto_path) return res.status(404).json({ ok: false, error: 'Foto não encontrada.' });
  return fotoService.enviarFoto(res, enc.foto_path);
}

module.exports = { list, get, create, retirada, entregar, entregas, entregadores, foto, alertas, resolverAlerta };
