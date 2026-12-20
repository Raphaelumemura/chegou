// Lista os modelos da conta Chegou com status, categoria e texto, para conferir com src/services/templates.js.
//   node scripts/meta-modelos.js
require('dotenv').config();
const { graph, cfg } = require('../src/services/metaService');

async function main() {
  const { wabaId } = cfg();
  const data = await graph(`${wabaId}/message_templates?fields=name,status,category,language,components&limit=100`);
  for (const t of data.data || []) {
    console.log(`\n${t.name} [${t.language}] ${t.category} ${t.status}`);
    for (const c of t.components || []) {
      if (c.type === 'BODY') console.log(`  corpo: ${c.text.replace(/\n/g, ' / ')}`);
      if (c.type === 'HEADER') console.log(`  cabeçalho: ${c.format}`);
      if (c.type === 'BUTTONS') console.log(`  botões: ${c.buttons.map((b) => b.text).join(' | ')}`);
    }
  }
}

main().catch((err) => {
  console.error('[META_MODELOS_ERROR]', err.message);
  process.exitCode = 1;
});
