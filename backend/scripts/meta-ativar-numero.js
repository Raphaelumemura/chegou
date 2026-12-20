// Ativação do número do Chegou na Cloud API (rodar uma vez, no servidor, com o .env preenchido).
//   node scripts/meta-ativar-numero.js <PIN de 6 dígitos>
// 1) registra o número com o PIN da verificação em duas etapas;
// 2) assina o app Chegou na conta do WhatsApp, para o webhook receber os eventos.
// O PIN não fica salvo em lugar nenhum: guarde-o no gerenciador de senhas.
require('dotenv').config();
const { graph, cfg } = require('../src/services/metaService');

async function main() {
  const pin = process.argv[2];
  if (!/^\d{6}$/.test(pin || '')) {
    console.error('Informe o PIN de 6 dígitos: node scripts/meta-ativar-numero.js 123456');
    process.exitCode = 1;
    return;
  }
  const { phoneNumberId, wabaId } = cfg();
  const reg = await graph(`${phoneNumberId}/register`, { method: 'POST', json: { messaging_product: 'whatsapp', pin } });
  console.log('Registro do número:', reg);
  const sub = await graph(`${wabaId}/subscribed_apps`, { method: 'POST' });
  console.log('Assinatura do app na conta:', sub);
  const info = await graph(`${phoneNumberId}?fields=display_phone_number,verified_name,name_status,quality_rating,status`);
  console.log('Número:', info);
}

main().catch((err) => {
  console.error('[META_ATIVAR_ERROR]', err.message, err.details || '');
  process.exitCode = 1;
});
