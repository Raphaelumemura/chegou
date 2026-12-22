// Porteiros do condomínio, cadastrados pelo admin. A senha é definida por ele e nunca volta pela API.
const bcrypt = require('bcryptjs');
const usuariosRepo = require('../repositories/usuariosRepository');

const SENHA_MIN = 8;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EMAIL_EM_USO = 'Esse e-mail já está em uso. Use outro.';

async function validar(body, parcial = false) {
  const out = {};
  if (!parcial || body.nome !== undefined) {
    out.nome = String(body.nome || '').trim();
    if (!out.nome) return { erro: 'Informe o nome.' };
  }
  if (!parcial || body.email !== undefined) {
    out.email = String(body.email || '').trim().toLowerCase();
    if (!EMAIL.test(out.email)) return { erro: 'E-mail inválido.' };
  }
  if (!parcial || body.senha !== undefined) {
    const senha = String(body.senha || '');
    if (senha.length < SENHA_MIN) return { erro: `A senha precisa ter pelo menos ${SENHA_MIN} caracteres.` };
    // O bcrypt ignora o que passa de 72 bytes: melhor recusar do que aceitar uma senha cortada.
    if (Buffer.byteLength(senha) > 72) return { erro: 'Senha longa demais.' };
    out.senha_hash = await bcrypt.hash(senha, 10);
  }
  if (parcial && body.ativo !== undefined) out.ativo = body.ativo === true;
  return { dados: out };
}

async function list(req, res) {
  return res.json({ ok: true, porteiros: await usuariosRepo.listPorteiros(req.idCondominio) });
}

async function create(req, res) {
  const { erro, dados } = await validar(req.body || {});
  if (erro) return res.status(400).json({ ok: false, error: erro });
  try {
    const porteiro = await usuariosRepo.create({ ...dados, id_condominio: req.idCondominio, papel: 'porteiro' });
    return res.status(201).json({ ok: true, porteiro });
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ ok: false, error: EMAIL_EM_USO });
    throw err;
  }
}

async function update(req, res) {
  const { erro, dados } = await validar(req.body || {}, true);
  if (erro) return res.status(400).json({ ok: false, error: erro });
  try {
    const porteiro = await usuariosRepo.updatePorteiro(req.idCondominio, Number(req.params.id), dados);
    if (!porteiro) return res.status(404).json({ ok: false, error: 'Porteiro não encontrado.' });
    return res.json({ ok: true, porteiro });
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ ok: false, error: EMAIL_EM_USO });
    throw err;
  }
}

module.exports = { list, create, update };
