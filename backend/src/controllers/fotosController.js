// Celular como câmera do computador: a foto entra na fila do condomínio e o registro é feito na outra tela.
const fotosRepo = require('../repositories/fotosRepository');
const fotoService = require('../services/fotoService');
const etiquetaService = require('../services/etiquetaService');

async function create(req, res) {
  if (!req.file) return res.status(400).json({ ok: false, error: 'Envie a foto da encomenda (JPG ou PNG).' });
  const foto_path = await fotoService.salvarFoto(req.idCondominio, req.file);
  const foto = await fotosRepo.create(req.idCondominio, { id_usuario: req.user.id_usuario, foto_path });
  // Já deixa a etiqueta lida (fica em memória): quando o computador abrir a foto, os campos vêm na hora.
  etiquetaService.lerEtiqueta(req.idCondominio, req.file.buffer);
  return res.status(201).json({ ok: true, foto });
}

async function list(req, res) {
  return res.json({ ok: true, fotos: await fotosRepo.listPendentes(req.idCondominio) });
}

async function imagem(req, res) {
  const foto = await fotosRepo.getPendente(req.idCondominio, Number(req.params.id));
  if (!foto) return res.status(404).json({ ok: false, error: 'Foto não encontrada.' });
  return fotoService.enviarFoto(res, foto.foto_path);
}

async function remove(req, res) {
  const foto = await fotosRepo.descartar(req.idCondominio, Number(req.params.id));
  if (!foto) return res.status(404).json({ ok: false, error: 'Essa foto já foi usada ou descartada.' });
  await fotoService.apagarFoto(foto.foto_path);
  return res.json({ ok: true });
}

module.exports = { create, list, imagem, remove };
