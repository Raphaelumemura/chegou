const fs = require('fs/promises');
const fotosRepo = require('../repositories/fotosRepository');
const moradoresRepo = require('../repositories/moradoresRepository');
const fotoService = require('../services/fotoService');
const etiquetaService = require('../services/etiquetaService');
const { casarMorador } = require('../utils/casarMorador');

/** Lê a etiqueta de uma foto enviada agora (foto) ou da fila do celular (id_foto) e sugere o registro. */
async function ler(req, res) {
  let buffer = req.file?.buffer;
  if (!buffer && req.body?.id_foto) {
    const pendente = await fotosRepo.getPendente(req.idCondominio, Number(req.body.id_foto));
    const abs = pendente && fotoService.caminhoDaFoto(pendente.foto_path);
    if (!abs) return res.status(404).json({ ok: false, error: 'Foto não encontrada.' });
    buffer = await fs.readFile(abs);
  }
  if (!buffer) return res.status(400).json({ ok: false, error: 'Envie a foto da encomenda.' });

  const { leitura, motivo } = await etiquetaService.lerEtiqueta(req.idCondominio, buffer);
  if (!leitura) return res.json({ ok: true, leitura: null, motivo });
  const { aviso, ...unidade } = casarMorador(await moradoresRepo.list(req.idCondominio), leitura);
  return res.json({ ok: true, leitura: { ...leitura, ...unidade }, aviso });
}

module.exports = { ler };
