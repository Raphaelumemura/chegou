const bcrypt = require('bcryptjs');
const usuariosRepo = require('../repositories/usuariosRepository');
const condominiosRepo = require('../repositories/condominiosRepository');
const pedidosRepo = require('../repositories/pedidosTesteRepository');
const { erroDaSenha } = require('../utils/credenciais');
const { signToken, usuarioDoConvite } = require('../middlewares/authMiddleware');

const sessao = (usuario) => ({
  ok: true,
  token: signToken(usuario),
  usuario: { id_usuario: usuario.id_usuario, nome: usuario.nome, papel: usuario.papel, id_condominio: usuario.id_condominio },
});

async function login(req, res) {
  const { email, senha } = req.body || {};
  if (!email || !senha) return res.status(400).json({ ok: false, error: 'Informe e-mail e senha.' });
  const usuario = await usuariosRepo.getByEmail(email);
  const ok = usuario && (await bcrypt.compare(String(senha), usuario.senha_hash));
  if (!ok) return res.status(401).json({ ok: false, error: 'E-mail ou senha inválidos.' });
  return res.json(sessao(usuario));
}

// O link chega pelo WhatsApp: abrir só mostra de quem é; a senha nasce no POST.
const LINK_VENCIDO = 'Este link venceu ou já foi usado. Se você já criou a senha, é só entrar. Se não, peça um link novo pelo WhatsApp.';

async function convite(req, res) {
  const usuario = await usuarioDoConvite(req.body?.token);
  if (!usuario) return res.status(400).json({ ok: false, error: LINK_VENCIDO });
  const c = await condominiosRepo.getById(usuario.id_condominio);
  return res.json({ ok: true, email: usuario.email, condominio: c.nome });
}

async function criarSenha(req, res) {
  const senha = String(req.body?.senha || '');
  const erro = erroDaSenha(senha);
  if (erro) return res.status(400).json({ ok: false, error: erro });
  const atual = await usuarioDoConvite(req.body?.token);
  const usuario = atual && await usuariosRepo.trocarSenha(
    atual.id_condominio, atual.id_usuario, atual.senha_hash, await bcrypt.hash(senha, 10),
  );
  if (!usuario) return res.status(400).json({ ok: false, error: LINK_VENCIDO });
  await pedidosRepo.marcarSenhaCriada(usuario.id_usuario);
  return res.json(sessao(usuario));
}

module.exports = { login, convite, criarSenha };
