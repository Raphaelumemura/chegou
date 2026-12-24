# Chegou

Porteiro fotografa a encomenda, o Chegou grava e avisa o morador no WhatsApp com a foto e o número
da encomenda (ENC-4827). Na retirada, a portaria confere o número e o morador recebe a confirmação.
Mesmo padrão do projeto irmão Encaixe (`../encaixe`): Node/Express + PostgreSQL, routes → controllers →
services → repositories, deploy por FTP no mesmo VPS.

## Estrutura
```
site/                     página pública (estática) de chegou.k7.app.br
site/app/                 app da portaria em /app/ (JS puro, sem build): login, registrar com foto, aguardando, baixa por ENC-xxxx, minhas entregas e alertas
site/app/comum.js         sessão, API, fotos e cartão de alerta: usado por /app/ e /admin/ (mudou? suba o ?v= nos dois index.html)
site/app/pwa.js, sw.js   app instalável (PWA): convite e passo a passo (/app/#instalar), aviso de versão nova, abrir sem internet
site/admin/               administração do condomínio em /admin/: painel inicial (painel.js; exemplo.js = dados de demonstração), moradores (com CSV), porteiros, encomendas, relatório de entregas, alertas e ajustes
site/aprovar/, site/senha/  aprovar o pedido de teste grátis (link do dono) e criar a senha no primeiro acesso do administrador
mobile/                   app Android (Expo, WebView do /app/), gerado pela EAS como no TradeGO: ver mobile/README.md. No iPhone é a PWA
backend/src/
  app.js, server.js       Express (porta 3025) + rotina de lembrete
  db/migrate.js           npm run migrate (controla o que já rodou em schema_migrations)
  db/migrations/*.sql
  middlewares/authMiddleware.js   JWT; o condomínio (tenant) vem SEMPRE do token
  services/metaService.js         Graph API: sendTemplate, sendText, uploadMedia, verifySignature
  services/moradoresService.js    regras do cadastro: repetidos, escrita da unidade, recusa que vale para o número, importação
  services/templates.js           os 4 modelos aprovados e a ordem das variáveis
  services/notificacaoService.js  envia e registra em `mensagens`
  services/webhookService.js      status (ENVIADA/ENTREGUE/LIDA/FALHOU) e botões dos moradores
  services/etiquetaService.js     lê a etiqueta na foto (Claude, API da Anthropic); utils/casarMorador.js acha a unidade no cadastro
  services/testeService.js        teste grátis: pedido do bot (Brabo), aprovação, criação da conta e entrega do acesso
  services/lembreteService.js     aviso_aguardando por condomínio
backend/scripts/          criar-condominio, meta-ativar-numero, meta-modelos
```

## WhatsApp (Meta Cloud API direta)
- Conta WhatsApp "Chegou" (WABA 1577150278812143, que o Meta Business mostra como "conta de mensagens"; o usuário do sistema precisa de acesso a ela, não só à "conta do WhatsApp" 1083454214153296 do número), número (44) 99143-5168 (phone_number_id 1569474649575774),
  app "Chegou" no portfólio da K7 (verificado). Sem coexistência: o número é só da API.
- Modelos (Utilidade, pt_BR): `encomenda_recebida` (cabeçalho com a foto, botão "Não é minha"),
  `cadastro_morador` (botões "Ok, quero receber" / "Parar avisos"), `aviso_aguardando`, `aviso_retirada` (botão "Não reconheço").
- **Lição da aprovação:** a Meta joga para Autenticação texto com "código" + número curto, e para Marketing
  texto com tom de lembrete/saudação. Por isso "Número da encomenda: ENC-4827" e textos que começam pela encomenda.
- Período de validade dos modelos: desligado (padrão de 30 dias; ligado, o máximo é 12h).
- Payload dos botões: `ACAO:id` (`OPTIN`, `OPTOUT`, `NAO_E_MINHA`, `NAO_RECONHECE`). O webhook só aceita a ação se o telefone
  que respondeu for o do morador / da unidade. "SAIR" ou "Parar avisos" em texto também desligam.
- Respostas aos botões são texto livre (janela de 24h aberta pela resposta do morador, sem custo de modelo).

## Regras
- Site público (`site/index.html`, `privacidade.html`): nunca mostrar nome de pessoa, razão social, CNPJ ou endereço (decisão do Raphael, 22/12/2026).
  Só afirmar o que o produto já faz; telas e nomes são de exemplo e ficam identificados assim. `img/compartilhar.jpg` é a prévia do link.
  Contato de vendas: WhatsApp 554488281320 (bot no Brabo, sem o nono dígito no link; escrito (44) 98828-1320) e e-mail. Não é o número dos avisos, que é só da API.
- Multi-tenant: toda query filtra `id_condominio`, que vem do JWT (nunca de cabeçalho ou corpo).
- Morador com `optin_status = 'RECUSADO'` não recebe nada. `PENDENTE` recebe (o condomínio cadastrou).
- Quem recebe os avisos (chegada, lembrete e retirada): só o morador da encomenda (`id_morador`), achado pelo nome na etiqueta ou
  escolhido pelo porteiro. Sem ele, todos os moradores ativos da unidade (apartamento + bloco). `condominios.avisar_todos` (padrão
  desligado, em Ajustes) avisa sempre todos da unidade.
- **O número (ENC-xxxx) é o código de segurança da retirada e nunca chega ao porteiro**, em tela nem em resposta da API: toda encomenda
  sai por `visivel()` (encomendasController), que tira o `numero` se o usuário não for admin, e a busca do porteiro não procura por ele.
  O /app/ não mostra o número nem para o admin. Na retirada, o campo abre sempre vazio.
- Entrega de uma encomenda da lista: `POST /api/encomendas/:id/entrega` com o `numero` dela, ou `sem_codigo: true` + `justificativa`
  (5 a 200 letras, gravada em `justificativa_sem_codigo`; vazia = entregue com o número). O morador recebe o aviso_retirada nos dois casos.
- Relatório: `GET /api/encomendas/entregas`. O porteiro recebe só as entregas do próprio login; o admin, todas (filtro `id_usuario`).
- Painel do admin: `GET /api/admin/resumo?dias=7|30|84`, só dados reais. Os de exemplo existem apenas no navegador, sempre com a faixa
  "Dados de exemplo" na tela, e nunca se misturam com os reais.
- Número ENC-xxxx é único só entre as encomendas `AGUARDANDO` do condomínio.
- Lembrete: `condominios.lembrete_horas` (padrão 24) e `lembrete_max` (padrão 1, 0 desliga), configurados pelo admin.
- Foto pelo celular, registro no computador: o celular manda para `fotos_pendentes` (`POST /api/fotos`) e o computador busca a fila a cada 4s;
  `POST /api/encomendas` aceita `foto` (arquivo) ou `id_foto` (da fila). A fila é do condomínio, e cada foto vira uma encomenda só.
- Alerta do morador fica aberto até a portaria marcar como resolvido (`alerta_resolvido_em`); uma nova resposta reabre.
- Leitura da etiqueta: `POST /api/etiquetas/ler` só sugere; o porteiro confere e pode mudar tudo, e o que ele digitou nunca é trocado.
  Sem `ANTHROPIC_API_KEY`, ou se falhar, o registro segue à mão. Os nomes dos moradores não vão para a API. Modelo em `LEITURA_MODELO`.
- PWA: o `sw.js` guarda só a casca do /app/ (o que o index.html referencia) e nunca `/api/`. Internet sempre primeiro; a cópia só entra
  se ela falhar ou passar de 3 s. Mudou CSS ou JS? Suba o `?v=`: é por ele que o app já aberto mostra "Tem uma versão nova". O app nunca
  recarrega sozinho (perderia a foto). O escopo do manifesto é `/`, para o /admin/ abrir dentro do app.
- Sessão: cada chamada confere no banco se o usuário e o condomínio estão ativos; trocar a senha derruba as sessões abertas.
- O admin cadastra e altera só porteiros do próprio condomínio (`/api/porteiros`); administradores nascem do teste grátis aprovado ou de `scripts/criar-condominio.js`.
- Recusa vale para o número: recadastrar, importar ou trocar para um número `RECUSADO` no condomínio mantém `RECUSADO`. Só volta pelo
  botão do WhatsApp ou por `POST /api/moradores/:id/voltar-avisos` (a pedido do morador). Trocar o número volta para `PENDENTE`.
- Importação (`POST /api/moradores/importar`, com `simular`) nunca envia mensagem; a tela envia o cadastro_morador um a um depois.
- Teste grátis: o bot do Brabo chama `POST /api/testes` (cabeçalho `X-Chegou-Chave` = `TESTES_CHAVE`) e recebe o link `/aprovar/#id.assinatura`, que
  só o dono recebe. Quem tem o link aprova; abrir a página nunca aprova (a prévia de links também abre). Aprovar cria condomínio + admin e manda
  pelo Brabo (`BRABO_ACESSO_URL`) o link `/senha/#token` (7 dias, uma vez): senha nunca vai em mensagem. `condominios.teste_ate` (30 dias) só informa: nada é bloqueado no fim.
- Futuro painel de vários condomínios: papel novo, com rotas próprias. As rotas atuais continuam com o condomínio do token.
- Logs com prefixo `[LEITURA*]`, `[META_*]`, `[LEMBRETE]`, `[API_ERROR]`.

## Comandos
```bash
cd backend && npm install
npm run dev
npm run migrate
DB_HOST=... DB_NAME=chegou_test DB_USER=... npm test   # teste de ponta a ponta usa Postgres de verdade e Meta simulada
```

## Falta
- Painel para gerenciar vários condomínios.
- Corrigir o apartamento de uma encomenda com "Não é minha".
- Deploy: DNS, nginx, PM2 e ativação na Meta — passo a passo em `docs/infra/deploy.md`.
