# Deploy do Chegou no VPS (mesmo do Encaixe)

Pasta no servidor: `/home/ftpuser/chegou` (`site/` + `backend/`). O push na `main` roda os testes e envia por FTP.
O FTP **não** roda `npm ci`, migrations nem reinicia o processo: isso é manual, como no Encaixe.

## 1. DNS
Registro **A** `chegou.k7.app.br` → `191.252.196.127`.

## 2. Banco
```bash
sudo -u postgres createdb chegou   # ou com o usuário do Encaixe
```

## 3. Primeira subida do backend
```bash
cd /home/ftpuser/chegou/backend
cp .env.example .env   # (o .env.example não vai pelo FTP: copie do repositório) e preencha
mkdir -p /home/ftpuser/chegou-uploads
npm ci --omit=dev
npm run migrate
node scripts/criar-condominio.js "Condomínio Teste" "Raphael" voce@exemplo.com 'uma-senha-forte'
pm2 start src/server.js --name chegou --cwd /home/ftpuser/chegou/backend
pm2 save
curl -s localhost:3025/api/health
```
Confira antes se a porta **3025** está livre (`ss -ltnp | grep 3025`); o Encaixe usa 3010/3012 e o tradego-bot usa 3020.

A cada deploy com mudança no backend: `npm ci --omit=dev && npm run migrate && pm2 restart chegou --update-env`.

## 4. nginx (`/etc/nginx/sites-available/chegou.k7.app.br`)
```nginx
server {
    server_name chegou.k7.app.br;
    root /home/ftpuser/chegou/site;
    index index.html;

    client_max_body_size 8m;   # foto da encomenda

    location /api/ {
        proxy_pass http://127.0.0.1:3025;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location / {
        try_files $uri $uri/ =404;
    }
}
```
```bash
ln -s /etc/nginx/sites-available/chegou.k7.app.br /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
certbot --nginx -d chegou.k7.app.br
```

## 5. Meta (depois do backend no ar)
1. `.env`: `META_ACCESS_TOKEN` (usuário do sistema), `META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN`.
2. Ativar o número (uma vez): `node scripts/meta-ativar-numero.js <PIN de 6 dígitos>`.
3. App Chegou → WhatsApp → Configuração → Webhook: URL `https://chegou.k7.app.br/api/webhook/meta`,
   token de verificação = `META_WEBHOOK_VERIFY_TOKEN`; assinar o campo **messages**.
4. Conferir os modelos aprovados com `node scripts/meta-modelos.js` e comparar a ordem das variáveis
   com `src/services/templates.js`.

## 6. Leitura da etiqueta (API da Anthropic)
1. Crie uma chave no [Claude Console](https://platform.claude.com/) só para o Chegou e defina um limite de gasto mensal.
2. No `.env`: `ANTHROPIC_API_KEY=...` (e, se quiser, `LEITURA_MODELO` e `LEITURA_MAX_DIA`; ver `.env.example`).
3. `pm2 restart chegou --update-env`. Cada leitura aparece no log com o prefixo `[LEITURA]`, com o tempo e os tokens usados.

Sem a chave, o app funciona igual e o porteiro preenche à mão.

## 7. Teste grátis pelo bot (Brabo)
1. Gere uma chave: `openssl rand -hex 32`. Ela vai nos dois `.env`, com o mesmo valor.
2. `.env` do Chegou: `TESTES_CHAVE=...` (`BRABO_ACESSO_URL` e `SITE_URL`: ver `.env.example`). Depois `npm run migrate` e
   `pm2 restart chegou --update-env`.
3. `.env` do Brabo: `CHEGOU_TESTE_CHAVE=...`, `CHEGOU_TESTE_URL=https://chegou.k7.app.br/api/testes` e `CHEGOU_PIPELINE_ID=<id do pipeline Chegou>`.
4. Publique o Chegou antes do Brabo. Sem a chave, o Chegou recusa os pedidos e o bot do Brabo não mostra a ferramenta.

Os pedidos aparecem no log com `[TESTE_PEDIDO]`, `[TESTE_APROVADO]`, `[TESTE_RECUSADO]` e `[TESTE_ACESSO_ERROR]`.
