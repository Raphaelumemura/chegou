// Lê a planilha de moradores (CSV do Excel ou do Google Planilhas) no próprio navegador.
// Também é carregado pelos testes do backend (backend/test/unit.test.js).
(function (raiz) {
  'use strict';

  const TITULOS = {
    nome: ['nome', 'nome completo', 'nome do morador', 'morador'],
    apartamento: ['apartamento', 'apto', 'apt', 'ap', 'unidade', 'numero do apartamento'],
    bloco: ['bloco', 'torre', 'bl'],
    whatsapp: ['whatsapp', 'whats', 'celular', 'telefone', 'fone', 'numero do whatsapp'],
  };
  const dobra = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ').trim();

  /** O Excel em português salva em Windows-1252; o Google Planilhas, em UTF-8. */
  function decodificar(buffer) {
    const bytes = new Uint8Array(buffer);
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
      throw new Error('Esse arquivo é do Excel (.xlsx). No Excel, use Salvar como e escolha CSV.');
    }
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      return new TextDecoder('windows-1252').decode(bytes);
    }
  }

  function separador(texto) {
    const primeira = texto.split(/\r?\n/, 1)[0];
    return [';', '\t', ','].map((s) => [primeira.split(s).length, s]).sort((a, b) => b[0] - a[0])[0][1];
  }

  /** Quebra em células, respeitando aspas. Guarda a linha do arquivo em que cada registro começa. */
  function celulas(texto, sep) {
    const registros = [];
    let atual = [];
    let valor = '';
    let aspas = false;
    let linha = 1;
    let inicio = 1;
    const fecharRegistro = () => {
      atual.push(valor);
      registros.push({ linha: inicio, valores: atual });
      atual = [];
      valor = '';
    };
    for (let i = 0; i < texto.length; i++) {
      const c = texto[i];
      if (c === '\n') linha++;
      if (aspas) {
        if (c === '"' && texto[i + 1] === '"') { valor += '"'; i++; } else if (c === '"') aspas = false;
        else valor += c;
      } else if (c === '"' && valor === '') aspas = true;
      else if (c === sep) { atual.push(valor); valor = ''; } else if (c === '\n') { fecharRegistro(); inicio = linha; } else if (c !== '\r') valor += c;
    }
    if (valor || atual.length) fecharRegistro();
    return registros.filter((r) => r.valores.some((v) => v.trim()));
  }

  /** Devolve [{ linha, nome, apartamento, bloco, whatsapp }]. Lança erro com texto pronto para a tela. */
  function lerMoradores(texto) {
    const limpo = texto.replace(/^\uFEFF/, '').trimStart();
    // Linhas em branco antes do título não podem mudar o número da linha mostrado na conferência
    const puladas = texto.slice(0, texto.length - limpo.length).split('\n').length - 1;
    const [titulo, ...registros] = celulas(limpo, separador(limpo));
    const nomes = (titulo?.valores || []).map(dobra);
    const coluna = {};
    for (const [campo, aceitos] of Object.entries(TITULOS)) coluna[campo] = nomes.findIndex((n) => aceitos.includes(n));
    const faltam = ['nome', 'apartamento', 'whatsapp'].filter((campo) => coluna[campo] < 0);
    if (faltam.length) {
      throw new Error(`Não achei a coluna ${faltam.join(', ')}. A primeira linha precisa ter os títulos: nome, apartamento, bloco, whatsapp.`);
    }
    if (!registros.length) throw new Error('A planilha só tem os títulos.');
    return registros.map((r) => {
      const m = { linha: r.linha + puladas };
      for (const campo of Object.keys(TITULOS)) m[campo] = (r.valores[coluna[campo]] || '').trim();
      return m;
    });
  }

  const api = { decodificar, lerMoradores };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else raiz.ChegouCsv = api;
})(typeof window === 'undefined' ? globalThis : window);
