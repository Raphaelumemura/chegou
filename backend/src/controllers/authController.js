const bcrypt = require('bcryptjs');
const usuariosRepo = require('../repositories/usuariosRepository');
const { signToken } = require('../middlewares/authMiddleware');

async function login(req, res) {
  const { email, senha } = req.body || {};
  if (!email || !senha) return res.status(400).json({ ok: false, error: 'Informe e-mail e senha.' });
  const usuario = await usuariosRepo.getByEmail(email);
  const ok = usuario && (await bcrypt.compare(String(senha), usuario.senha_hash));
  if (!ok) return res.status(401).json({ ok: false, error: 'E-mail ou senha inválidos.' });
  return res.json({
    ok: true,
    token: signToken(usuario),
    usuario: { id_usuario: usuario.id_usuario, nome: usuario.nome, papel: usuario.papel, id_condominio: usuario.id_condominio },
  });
}

module.exports = { login };
