// Login por JWT desde o início (lição do Encaixe: confiar em x-tenant-id deixa um condomínio ler o outro).
// O condomínio (tenant) vem sempre do token, nunca de cabeçalho ou corpo.
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const usuariosRepo = require('../repositories/usuariosRepository');

function secret() {
  const s = process.env.JWT_SECRET;
  if (!s || s.length < 32) throw new Error('JWT_SECRET ausente ou curto (mínimo 32 caracteres).');
  return s;
}

/** Marca da senha atual: trocar a senha derruba as sessões que já estavam abertas. */
function marcaDaSenha(senhaHash) {
  return crypto.createHash('sha256').update(senhaHash).digest('hex').slice(0, 16);
}

function signToken(usuario) {
  return jwt.sign(
    { sub: usuario.id_usuario, cond: usuario.id_condominio, papel: usuario.papel, sv: marcaDaSenha(usuario.senha_hash) },
    secret(),
    { expiresIn: process.env.JWT_EXPIRES_IN || '12h' },
  );
}

// O link de criar senha é assinado com outra chave: ele nunca serve como sessão, nem a sessão como link.
const segredoConvite = () => `${secret()}:criar-senha`;

/** Token do link "Crie sua senha". Criada a senha, a marca muda e o link deixa de valer. */
function signConvite(usuario) {
  return jwt.sign(
    { sub: usuario.id_usuario, cond: usuario.id_condominio, sv: marcaDaSenha(usuario.senha_hash) },
    segredoConvite(),
    { expiresIn: '7d' },
  );
}

/** Usuário do link, ou null se ele venceu, já foi usado ou a conta foi desativada. */
async function usuarioDoConvite(token) {
  let p;
  try {
    p = jwt.verify(String(token || ''), segredoConvite());
  } catch {
    return null;
  }
  const usuario = await usuariosRepo.getAtivo(p.cond, p.sub);
  return usuario && marcaDaSenha(usuario.senha_hash) === p.sv ? usuario : null;
}

async function authMiddleware(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ ok: false, error: 'Faça login.' });
  const expirada = () => res.status(401).json({ ok: false, error: 'Sessão expirada. Faça login de novo.' });
  let p;
  try {
    p = jwt.verify(token, secret());
  } catch {
    return expirada();
  }
  // Confere no banco: quem foi desativado ou teve a senha trocada perde o acesso na hora, não em 12h.
  const usuario = await usuariosRepo.getAtivo(p.cond, p.sub);
  if (!usuario || marcaDaSenha(usuario.senha_hash) !== p.sv) return expirada();
  req.user = { id_usuario: usuario.id_usuario, id_condominio: usuario.id_condominio, papel: usuario.papel };
  req.idCondominio = usuario.id_condominio;
  return next();
}

function somenteAdmin(req, res, next) {
  if (req.user?.papel !== 'admin') return res.status(403).json({ ok: false, error: 'Só o administrador do condomínio.' });
  return next();
}

module.exports = { authMiddleware, somenteAdmin, signToken, signConvite, usuarioDoConvite };
