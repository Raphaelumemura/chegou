// Regras de e-mail e senha dos logins (administrador e porteiro).
const SENHA_MIN = 8;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Mensagem de erro da senha, ou null se ela serve. */
function erroDaSenha(senha) {
  if (senha.length < SENHA_MIN) return `A senha precisa ter pelo menos ${SENHA_MIN} caracteres.`;
  // O bcrypt ignora o que passa de 72 bytes: melhor recusar do que aceitar uma senha cortada.
  if (Buffer.byteLength(senha) > 72) return 'Senha longa demais.';
  return null;
}

module.exports = { EMAIL, erroDaSenha };
