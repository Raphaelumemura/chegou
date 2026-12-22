// Compara o que foi lido na etiqueta com os moradores do condomínio. Devolve a unidade como está no
// cadastro (o aviso só sai se apartamento e bloco baterem exatamente) e um aviso quando há dúvida.

const semAcento = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const LIGACAO = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);

function normApto(v) {
  return semAcento(v).replace(/^(apartamento|apto|apt|ap|unidade|casa)\b[\s.:nº°]*/, '').replace(/[^a-z0-9]/g, '').replace(/^0+(?=\w)/, '');
}
function normBloco(v) {
  return semAcento(v).replace(/^(bloco|bl|torre|tr|edificio|ed)\b[\s.:]*/, '').replace(/[^a-z0-9]/g, '').replace(/^0+(?=\w)/, '');
}
function palavras(nome) {
  return semAcento(nome).split(/[^a-z0-9]+/).filter((p) => p.length > 1 && !LIGACAO.has(p));
}

/** Mesmo primeiro nome e pelo menos um sobrenome em comum. */
function mesmoNome(a, b) {
  const pa = palavras(a);
  const pb = palavras(b);
  if (pa.length < 2 || pb.length < 2 || pa[0] !== pb[0]) return false;
  return pa.slice(1).some((p) => pb.slice(1).includes(p));
}

const chave = (m) => `${m.apartamento}|${m.bloco || ''}`;
const descreve = (m) => (m.bloco ? `apto ${m.apartamento}, bloco ${m.bloco}` : `apto ${m.apartamento}`);
const unidades = (lista) => [...new Map(lista.map((m) => [chave(m), m])).values()];

function casarMorador(moradores, leitura) {
  const apto = normApto(leitura.apartamento);
  const bloco = normBloco(leitura.bloco);
  const peloNome = unidades(moradores.filter((m) => mesmoNome(m.nome, leitura.destinatario)));
  const res = (m, aviso = null) => ({ apartamento: m.apartamento, bloco: m.bloco || '', aviso });

  let doApto = apto ? moradores.filter((m) => normApto(m.apartamento) === apto) : [];
  if (bloco && doApto.some((m) => m.bloco)) doApto = doApto.filter((m) => normBloco(m.bloco) === bloco);
  const candidatas = unidades(doApto);

  if (candidatas.length) {
    const comNome = candidatas.filter((u) => peloNome.some((m) => chave(m) === chave(u)));
    if (comNome.length === 1) return res(comNome[0]);
    if (candidatas.length > 1) {
      return { apartamento: candidatas[0].apartamento, bloco: '', aviso: 'Esse apartamento existe em mais de um bloco. Informe o bloco.' };
    }
    if (peloNome.length === 1) {
      return res(candidatas[0], `A etiqueta diz ${descreve(candidatas[0])}, mas esse nome está cadastrado no ${descreve(peloNome[0])}. Confira.`);
    }
    return res(candidatas[0]);
  }
  if (peloNome.length === 1) {
    return res(peloNome[0], apto
      ? `O apto ${leitura.apartamento} da etiqueta não está no cadastro. Usei o do morador com esse nome. Confira.`
      : 'A etiqueta não mostra o apartamento. Usei o do morador com esse nome. Confira.');
  }
  return {
    apartamento: leitura.apartamento, bloco: leitura.bloco,
    aviso: apto ? null : 'Não encontrei o apartamento na etiqueta. Preencha à mão.',
  };
}

module.exports = { casarMorador, mesmoNome };
