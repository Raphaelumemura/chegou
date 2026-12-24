// Teste grátis: o bot de vendas (Brabo) manda os dados, o dono aprova pelo link e a conta nasce aqui.
// O acesso volta para a conversa do cliente pelo Brabo, com um link para ele criar a própria senha.
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const pool = require('../db/pool');
const condominiosRepo = require('../repositories/condominiosRepository');
const usuariosRepo = require('../repositories/usuariosRepository');
const pedidosRepo = require('../repositories/pedidosTesteRepository');
const { signConvite } = require('../middlewares/authMiddleware');
const { EMAIL } = require('../utils/credenciais');
const { data, primeiroNome } = require('../utils/formatters');

const TESTE_DIAS = 30;
const CHAVE_MIN = 32;
const BRABO_TIMEOUT_MS = 10000;

/** Erro que pode ser mostrado a quem chamou. */
class ErroPedido extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const chave = () => process.env.TESTES_CHAVE || '';
const site = () => (process.env.SITE_URL || 'https://chegou.k7.app.br').replace(/\/+$/, '');

function iguais(a, b) {
  const h = (v) => crypto.createHash('sha256').update(String(v || '')).digest();
  return crypto.timingSafeEqual(h(a), h(b));
}

const ligado = () => chave().length >= CHAVE_MIN;
const chaveConfere = (recebida) => ligado() && iguais(recebida, chave());

// ---------- Link de aprovação ----------
const assinatura = (id) => crypto.createHmac('sha256', chave()).update(`aprovar-teste:${id}`).digest('hex');

/** O código fica depois do #: não vai para o servidor nem para o log ao abrir a página. */
const linkAprovar = (id) => `${site()}/aprovar/#${id}.${assinatura(id)}`;

/** Pedido do código do link, ou null se a assinatura não confere. */
async function pedidoDoCodigo(codigo) {
  const m = /^(\d{1,9})\.([0-9a-f]{64})$/.exec(String(codigo || ''));
  if (!ligado() || !m || !iguais(m[2], assinatura(m[1]))) return null;
  return pedidosRepo.getById(Number(m[1]));
}

// ---------- Registrar ----------
const texto = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

function validar(body) {
  const p = {
    conversa: texto(body.conversa, 64),
    nome: texto(body.nome, 120),
    email: texto(body.email, 200).toLowerCase(),
    condominio: texto(body.condominio, 120),
    cidade: texto(body.cidade, 120),
    whatsapp: String(body.whatsapp || '').replace(/\D/g, '').slice(0, 15) || null,
    apartamentos: null,
  };
  if (!p.conversa) throw new ErroPedido('Informe a conversa.');
  if (!p.nome) throw new ErroPedido('Falta o nome da pessoa.');
  if (!p.condominio) throw new ErroPedido('Falta o nome do condomínio.');
  if (!p.cidade) throw new ErroPedido('Falta a cidade. Pergunte antes de pedir de novo.');
  if (!EMAIL.test(p.email)) throw new ErroPedido('E-mail inválido. Peça o e-mail de novo.');
  const n = Number(body.apartamentos);
  if (!Number.isInteger(n) || n < 1 || n > 100000) throw new ErroPedido('Falta o número de apartamentos. Pergunte antes de pedir de novo.');
  p.apartamentos = n;
  return p;
}

async function registrar(body) {
  const dados = validar(body);
  if (await pedidosRepo.getAprovado(dados.conversa, dados.email)) return { ja_aprovado: true };
  if (await usuariosRepo.emailEmUso(dados.email)) {
    throw new ErroPedido('Esse e-mail já tem um login no Chegou. Peça outro e-mail.', 409);
  }
  const pedido = await pedidosRepo.salvar(dados);
  console.log('[TESTE_PEDIDO]', pedido.id_pedido, pedido.novo ? 'novo' : 'atualizado');
  return { novo: pedido.novo, aprovar_url: linkAprovar(pedido.id_pedido) };
}

// ---------- Decidir ----------
async function aprovar(idPedido) {
  const client = await pool.connect();
  let pedido;
  try {
    await client.query('BEGIN');
    const p = await pedidosRepo.getParaDecidir(idPedido, client);
    if (p.status !== 'PENDENTE') throw new ErroPedido('Este pedido já foi decidido.', 409);
    const c = await condominiosRepo.create({ nome: p.condominio, teste_dias: TESTE_DIAS }, client);
    // Senha que ninguém conhece: o administrador cria a dele pelo link.
    const senha_hash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);
    const u = await usuariosRepo.create({
      id_condominio: c.id_condominio, nome: p.nome, email: p.email, senha_hash, papel: 'admin',
    }, client);
    pedido = await pedidosRepo.aprovar(idPedido, { id_condominio: c.id_condominio, id_usuario: u.id_usuario }, client);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    if (err.code === '23505') throw new ErroPedido('Esse e-mail já tem um login no Chegou. Peça outro ao cliente pela conversa.', 409);
    throw err;
  } finally {
    client.release();
  }
  console.log('[TESTE_APROVADO]', pedido.id_pedido, 'condomínio', pedido.id_condominio);
  return enviarAcesso(pedido);
}

async function recusar(idPedido) {
  if (!(await pedidosRepo.recusar(idPedido))) throw new ErroPedido('Este pedido já foi decidido.', 409);
  console.log('[TESTE_RECUSADO]', idPedido);
}

// ---------- Entregar o acesso ----------
function mensagemAcesso(pedido, condominio, usuario) {
  return [
    `${primeiroNome(pedido.nome)}, a conta de teste do ${condominio.nome} está pronta 🙂`,
    `Crie sua senha por aqui (o link vale por 7 dias e só uma vez):\n${site()}/senha/#${signConvite(usuario)}`,
    `Seu login é o e-mail ${usuario.email}. Depois de entrar, cadastre os moradores e os porteiros. O teste grátis vai até ${data(condominio.teste_ate)}.`,
  ];
}

/** Entrega o acesso na conversa. Se o Brabo falhar, devolve o texto para o dono mandar à mão. */
async function enviarAcesso(pedido) {
  const usuario = await usuariosRepo.getAtivo(pedido.id_condominio, pedido.id_usuario);
  if (!usuario) throw new ErroPedido('A conta deste pedido está desativada.', 409);
  if (pedido.senha_criada_em) throw new ErroPedido('A pessoa já criou a senha. Ela entra com o e-mail e a senha dela.', 409);
  const condominio = await condominiosRepo.getById(pedido.id_condominio);
  const baloes = mensagemAcesso(pedido, condominio, usuario);
  try {
    if (!process.env.BRABO_ACESSO_URL) throw new Error('BRABO_ACESSO_URL não configurada');
    const res = await fetch(process.env.BRABO_ACESSO_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Chegou-Chave': chave() },
      body: JSON.stringify({ conversa: pedido.conversa, baloes }),
      signal: AbortSignal.timeout(BRABO_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Brabo HTTP ${res.status}`);
    await pedidosRepo.marcarEnviado(pedido.id_pedido);
    return { enviado: true };
  } catch (err) {
    console.error('[TESTE_ACESSO_ERROR]', pedido.id_pedido, err.message);
    return { enviado: false, texto: baloes.join('\n\n'), whatsapp: pedido.whatsapp };
  }
}

module.exports = { chaveConfere, pedidoDoCodigo, registrar, aprovar, recusar, enviarAcesso, ErroPedido };
