const TZ = 'America/Sao_Paulo';

/** "20/12 às 14:32" no horário de Brasília. */
function dataHora(d) {
  const dt = new Date(d);
  const data = dt.toLocaleDateString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit' });
  const hora = dt.toLocaleTimeString('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
  return `${data} às ${hora}`;
}

/** "20/12" no horário de Brasília. */
function data(d) {
  return new Date(d).toLocaleDateString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit' });
}

/** "402" ou "402, bloco B". */
function unidade({ apartamento, bloco }) {
  return bloco ? `${apartamento}, bloco ${bloco}` : String(apartamento);
}

/** Primeiro nome, para o "Olá, Ana!". */
function primeiroNome(nome) {
  return String(nome || '').trim().split(/\s+/)[0] || 'morador';
}

/** ENC-4827: o número que o morador vê. Prefixo de letras evita que a Meta trate como código de login. */
function gerarNumeroEncomenda(rand = Math.random) {
  return `ENC-${String(Math.floor(rand() * 10000)).padStart(4, '0')}`;
}

module.exports = { dataHora, data, unidade, primeiroNome, gerarNumeroEncomenda };
