// Fotos das encomendas em UPLOAD_DIR, separadas por condomínio e mês.
const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const { uploadDir } = require('./notificacaoService');

async function salvarFoto(idCondominio, file) {
  const ext = file.mimetype === 'image/png' ? 'png' : 'jpg';
  const mes = new Date().toISOString().slice(0, 7);
  const rel = path.join(String(idCondominio), mes, `${crypto.randomUUID()}.${ext}`);
  const abs = path.join(uploadDir(), rel);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, file.buffer);
  return rel;
}

/** Caminho absoluto, ou null se apontar para fora de UPLOAD_DIR. */
function caminhoDaFoto(rel) {
  const base = path.resolve(uploadDir());
  const abs = path.resolve(base, rel);
  return abs.startsWith(base + path.sep) ? abs : null;
}

function enviarFoto(res, rel) {
  const abs = caminhoDaFoto(rel);
  if (!abs) return res.status(404).json({ ok: false, error: 'Foto não encontrada.' });
  res.set('Cache-Control', 'private, max-age=3600');
  return res.sendFile(abs);
}

async function apagarFoto(rel) {
  const abs = caminhoDaFoto(rel);
  if (abs) await fs.rm(abs, { force: true });
}

module.exports = { salvarFoto, caminhoDaFoto, enviarFoto, apagarFoto };
