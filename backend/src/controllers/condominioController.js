const condominiosRepo = require('../repositories/condominiosRepository');

async function get(req, res) {
  const c = await condominiosRepo.getById(req.idCondominio);
  return res.json({ ok: true, condominio: c });
}

// Configuração do admin do condomínio: nome e regra do lembrete (padrão 24h, 1 vez).
async function update(req, res) {
  const { nome, lembrete_horas, lembrete_max } = req.body || {};
  const horas = lembrete_horas === undefined ? undefined : Number(lembrete_horas);
  const max = lembrete_max === undefined ? undefined : Number(lembrete_max);
  if (horas !== undefined && (!Number.isInteger(horas) || horas < 1 || horas > 720)) {
    return res.status(400).json({ ok: false, error: 'lembrete_horas deve ser um número inteiro entre 1 e 720.' });
  }
  if (max !== undefined && (!Number.isInteger(max) || max < 0 || max > 10)) {
    return res.status(400).json({ ok: false, error: 'lembrete_max deve ser um número inteiro entre 0 e 10 (0 desliga).' });
  }
  if (nome !== undefined && !String(nome).trim()) {
    return res.status(400).json({ ok: false, error: 'Nome inválido.' });
  }
  const c = await condominiosRepo.updateConfig(req.idCondominio, {
    nome: nome === undefined ? undefined : String(nome).trim(), lembrete_horas: horas, lembrete_max: max,
  });
  return res.json({ ok: true, condominio: c });
}

module.exports = { get, update };
