const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const encomendasRepo = require('../repositories/encomendasRepository');
const moradoresRepo = require('../repositories/moradoresRepository');
const mensagensRepo = require('../repositories/mensagensRepository');
const notificacao = require('../services/notificacaoService');
const { gerarNumeroEncomenda } = require('../utils/formatters');

const STATUS = ['AGUARDANDO', 'RETIRADA', 'CANCELADA'];

async function salvarFoto(idCondominio, file) {
  const ext = file.mimetype === 'image/png' ? 'png' : 'jpg';
  const mes = new Date().toISOString().slice(0, 7);
  const rel = path.join(String(idCondominio), mes, `${crypto.randomUUID()}.${ext}`);
  const abs = path.join(notificacao.uploadDir(), rel);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, file.buffer);
  return rel;
}

async function list(req, res) {
  const status = req.query.status && STATUS.includes(req.query.status) ? req.query.status : undefined;
  const rows = await encomendasRepo.list(req.idCondominio, {
    status, apartamento: req.query.apartamento, limit: req.query.limit, offset: req.query.offset,
  });
  return res.json({ ok: true, encomendas: rows });
}

async function get(req, res) {
  const enc = await encomendasRepo.getById(req.idCondominio, Number(req.params.id));
  if (!enc) return res.status(404).json({ ok: false, error: 'Encomenda não encontrada.' });
  const mensagens = await mensagensRepo.listByEncomenda(req.idCondominio, enc.id_encomenda);
  return res.json({ ok: true, encomenda: enc, mensagens });
}

/** Porteiro registra a encomenda (multipart: foto + campos) e o Chegou avisa o morador. */
async function create(req, res) {
  const b = req.body || {};
  if (!req.file) return res.status(400).json({ ok: false, error: 'Envie a foto da encomenda.' });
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

  const foto_path = await salvarFoto(req.idCondominio, req.file);
  let encomenda = null;
  for (let tentativa = 0; tentativa < 8 && !encomenda; tentativa++) {
    try {
      encomenda = await encomendasRepo.create(req.idCondominio, {
        id_morador: idMorador, numero: gerarNumeroEncomenda(), bloco, apartamento,
        destinatario: b.destinatario, remetente: b.remetente, transportadora: b.transportadora,
        foto_path, id_usuario_recebeu: req.user.id_usuario,
      });
    } catch (err) {
      if (err.code !== '23505') throw err; // número repetido entre as que estão na portaria: sorteia outro
    }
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
  const base = path.resolve(notificacao.uploadDir());
  const abs = path.resolve(base, enc.foto_path);
  if (!abs.startsWith(base + path.sep)) return res.status(404).end();
  res.set('Cache-Control', 'private, max-age=3600');
  return res.sendFile(abs);
}

module.exports = { list, get, create, retirada, foto };
