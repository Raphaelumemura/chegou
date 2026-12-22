const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { canonicalPhone, phoneVariants, isValidBrMobile } = require('../src/utils/phoneBr');
const { dataHora, unidade, primeiroNome, gerarNumeroEncomenda } = require('../src/utils/formatters');
const templates = require('../src/services/templates');
const { verifySignature } = require('../src/services/metaService');
const { extrairAcao } = require('../src/services/webhookService');

test('telefone: aceita formatos digitados e grava com o 9', () => {
  assert.equal(canonicalPhone('(44) 99143-5168'), '5544991435168');
  assert.equal(canonicalPhone('554491435168'), '5544991435168');
  assert.deepEqual(phoneVariants('5544991435168').sort(), ['554491435168', '5544991435168']);
  assert.equal(isValidBrMobile('44 99143-5168'), true);
  assert.ok(isValidBrMobile('(11) 95432-1234'));
  assert.ok(!isValidBrMobile('(11) 5432-1234'));
  assert.equal(isValidBrMobile('44 3025-1234'), false);
});

test('formatos: data em Brasília, unidade, primeiro nome e número ENC', () => {
  assert.equal(dataHora('2026-12-20T17:32:00Z'), '20/12 às 14:32');
  assert.equal(unidade({ apartamento: '402' }), '402');
  assert.equal(unidade({ apartamento: '402', bloco: 'B' }), '402, bloco B');
  assert.equal(primeiroNome('  Ana Paula Souza '), 'Ana');
  assert.equal(gerarNumeroEncomenda(() => 0.0482), 'ENC-0482');
  assert.match(gerarNumeroEncomenda(), /^ENC-\d{4}$/);
});

test('modelo encomenda_recebida: foto no cabeçalho, 6 variáveis na ordem aprovada e botão', () => {
  const t = templates.encomendaRecebida({
    morador: { nome: 'Ana Souza' },
    condominio: { nome: 'Condomínio Jardim das Flores' },
    encomenda: { id_encomenda: 7, apartamento: '402', remetente: 'Mercado Livre', recebida_em: '2026-12-20T17:32:00Z', numero: 'ENC-4827' },
    mediaId: 'MEDIA1',
  });
  assert.equal(t.name, 'encomenda_recebida');
  assert.deepEqual(t.language, { code: 'pt_BR' });
  assert.deepEqual(t.components[0], { type: 'header', parameters: [{ type: 'image', image: { id: 'MEDIA1' } }] });
  assert.deepEqual(t.components[1].parameters.map((p) => p.text),
    ['Ana', '402', 'Condomínio Jardim das Flores', 'Mercado Livre', '20/12 às 14:32', 'ENC-4827']);
  assert.deepEqual(t.components[2], { type: 'button', sub_type: 'quick_reply', index: '0', parameters: [{ type: 'payload', payload: 'NAO_E_MINHA:7' }] });
});

test('modelos aviso_aguardando, aviso_retirada e cadastro_morador', () => {
  const condominio = { nome: 'Jardim' };
  const encomenda = { numero: 'ENC-1', apartamento: '12', bloco: 'A', recebida_em: '2026-12-20T12:00:00Z', retirada_em: '2026-12-21T22:05:00Z', retirado_por: 'Carlos' };
  assert.deepEqual(templates.avisoAguardando({ condominio, encomenda }).components[0].parameters.map((p) => p.text),
    ['ENC-1', 'Jardim', '12, bloco A', '20/12']);
  assert.deepEqual(templates.avisoRetirada({ condominio, encomenda }).components[0].parameters.map((p) => p.text),
    ['ENC-1', 'Jardim', '12, bloco A', '21/12 às 19:05', 'Carlos']);
  const c = templates.cadastroMorador({ condominio, morador: { id_morador: 3, nome: 'Bia', apartamento: '12' } });
  assert.deepEqual(c.components.slice(1).map((b) => b.parameters[0].payload), ['OPTIN:3', 'OPTOUT:3']);
});

test('assinatura do webhook', () => {
  const body = Buffer.from('{"a":1}');
  const sig = `sha256=${crypto.createHmac('sha256', 'segredo').update(body).digest('hex')}`;
  assert.equal(verifySignature(body, sig, 'segredo'), true);
  assert.equal(verifySignature(body, sig, 'outro'), false);
  assert.equal(verifySignature(body, 'sha256=abc', 'segredo'), false);
  assert.equal(verifySignature(body, undefined, 'segredo'), false);
});

test('ações das respostas do morador', () => {
  assert.deepEqual(extrairAcao({ type: 'button', button: { payload: 'OPTIN:5', text: 'Ok, quero receber' } }), { acao: 'OPTIN', id: 5 });
  assert.deepEqual(extrairAcao({ type: 'button', button: { payload: 'NAO_E_MINHA:9' } }), { acao: 'NAO_E_MINHA', id: 9 });
  assert.deepEqual(extrairAcao({ type: 'button', button: { payload: 'NAO_RECONHECE:4' } }), { acao: 'NAO_RECONHECE', id: 4 });
  assert.deepEqual(extrairAcao({ type: 'text', text: { body: 'SAIR' } }), { acao: 'OPTOUT', id: null });
  assert.deepEqual(extrairAcao({ type: 'text', text: { body: 'Parar avisos' } }), { acao: 'OPTOUT', id: null });
  assert.equal(extrairAcao({ type: 'text', text: { body: 'obrigado, vou sair agora pra buscar' } }), null);
  assert.equal(extrairAcao({ type: 'button', button: { payload: 'DROP:1' } }), null);
});

test('etiqueta: acha a unidade no cadastro e avisa quando há dúvida', () => {
  const { casarMorador } = require('../src/utils/casarMorador');
  const moradores = [
    { id_morador: 1, nome: 'Raphael Issamu Umemura', apartamento: '101', bloco: null },
    { id_morador: 2, nome: 'Ana Souza', apartamento: '402', bloco: 'A' },
    { id_morador: 3, nome: 'João da Silva Lima', apartamento: '402', bloco: 'B' },
  ];
  const casar = (destinatario, apartamento = '', bloco = '') => casarMorador(moradores, { destinatario, apartamento, bloco });
  assert.deepEqual(casar('Raphael Umemura', 'Apto 101'), { apartamento: '101', bloco: '', id_morador: 1, aviso: null });
  assert.deepEqual(casar('Maria', '0101'), { apartamento: '101', bloco: '', id_morador: null, aviso: null }); // parente ou visita: vale o apto
  assert.deepEqual(casar('Outra Pessoa', '402', 'Bloco b'), { apartamento: '402', bloco: 'B', id_morador: null, aviso: null });
  assert.deepEqual(casar('JOAO LIMA', '402'), { apartamento: '402', bloco: 'B', id_morador: 3, aviso: null }); // o nome decide o bloco
  assert.match(casar('Outra Pessoa', '402').aviso, /mais de um bloco/);
  assert.match(casar('Ana Souza', '101').aviso, /cadastrado no apto 402, bloco A/);
  assert.equal(casar('Ana Souza', '101').apartamento, '101');
  assert.equal(casar('Ana Souza').apartamento, '402');
  assert.match(casar('Ana Souza').aviso, /não mostra o apartamento/);
  assert.equal(casar('Ana').apartamento, ''); // só o primeiro nome não basta
  assert.equal(casar('Fulano de Tal', '999').apartamento, '999');
  assert.equal(casar('Ana Souza').id_morador, 2); // só o nome na etiqueta: acha a pessoa e o apartamento
  assert.equal(casar('Ana', '402', 'A').id_morador, 2);
  assert.equal(casar('Ana Souza', '101').id_morador, null); // apartamento e nome não combinam: o porteiro decide

  const familia = [
    { id_morador: 1, nome: 'José Silva', apartamento: '7', bloco: null },
    { id_morador: 2, nome: 'José Silva Filho', apartamento: '7', bloco: null },
    { id_morador: 3, nome: 'Bia', apartamento: '7', bloco: null },
    { id_morador: 4, nome: 'José Silva', apartamento: '8', bloco: null },
  ];
  const na7 = (destinatario) => casarMorador(familia, { destinatario, apartamento: '7', bloco: '' }).id_morador;
  assert.equal(na7('JOSE SILVA'), 1);
  assert.equal(na7('José da Silva Filho'), 2);
  assert.equal(na7('José'), null);
  assert.equal(na7('Bia Ramos'), 3);
  assert.equal(na7(''), null);
  const doisAptos = casarMorador(familia, { destinatario: 'José Silva', apartamento: '', bloco: '' });
  assert.equal(doisAptos.id_morador, null);
  assert.match(doisAptos.aviso, /mais de um morador com esse nome/);
});

test('planilha de moradores: Excel (;, Windows-1252), Google (vírgula, aspas) e erros claros', () => {
  const { decodificar, lerMoradores } = require('../../site/admin/csv.js');
  const excel = Buffer.from('Nome;Apto;Torre;Celular\r\nJo\xe3o;402;B;(44) 99999-0001\r\n;;;\r\nAna;7;;44999990002', 'latin1');
  assert.deepEqual(lerMoradores(decodificar(excel)), [
    { linha: 2, nome: 'João', apartamento: '402', bloco: 'B', whatsapp: '(44) 99999-0001' },
    { linha: 4, nome: 'Ana', apartamento: '7', bloco: '', whatsapp: '44999990002' },
  ]);
  const google = Buffer.from('\uFEFF\nWhatsApp,Nome do morador,Unidade\n44999990001,"Souza, ""Zé""",12\n');
  assert.deepEqual(lerMoradores(decodificar(google)), [
    { linha: 3, nome: 'Souza, "Zé"', apartamento: '12', bloco: '', whatsapp: '44999990001' },
  ]);
  assert.throws(() => lerMoradores('nome;bloco\nAna;B'), /apartamento, whatsapp/);
  assert.throws(() => lerMoradores('nome;apto;whatsapp\n'), /só tem os títulos/);
  assert.throws(() => decodificar(Buffer.from('PK\x03\x04')), /CSV/);
});
