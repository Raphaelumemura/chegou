// Login por JWT desde o início (lição do Encaixe: confiar em x-tenant-id deixa um condomínio ler o outro).
// O condomínio (tenant) vem sempre do token, nunca de cabeçalho ou corpo.
const jwt = require('jsonwebtoken');

function secret() {
  const s = process.env.JWT_SECRET;
  if (!s || s.length < 32) throw new Error('JWT_SECRET ausente ou curto (mínimo 32 caracteres).');
  return s;
}

function signToken(usuario) {
  return jwt.sign(
    { sub: usuario.id_usuario, cond: usuario.id_condominio, papel: usuario.papel },
    secret(),
    { expiresIn: process.env.JWT_EXPIRES_IN || '12h' },
  );
}

function authMiddleware(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ ok: false, error: 'Faça login.' });
  try {
    const p = jwt.verify(token, secret());
    req.user = { id_usuario: p.sub, id_condominio: p.cond, papel: p.papel };
    req.idCondominio = p.cond;
    return next();
  } catch {
    return res.status(401).json({ ok: false, error: 'Sessão expirada. Faça login de novo.' });
  }
}

function somenteAdmin(req, res, next) {
  if (req.user?.papel !== 'admin') return res.status(403).json({ ok: false, error: 'Só o administrador do condomínio.' });
  return next();
}

module.exports = { authMiddleware, somenteAdmin, signToken };
