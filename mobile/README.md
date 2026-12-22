# Chegou para Android (Expo)

App nativo que abre `chegou.k7.app.br/app/` em tela cheia. As telas são as do site, então mudança em `site/` chega ao app
sem APK novo. Mesma forma de gerar do TradeGO: build na nuvem da Expo (EAS), que também guarda a chave de assinatura.
No iPhone, o app é a PWA (`/app/#instalar`).

## Primeira vez
O projeto já existe na Expo (`@raphaelumemura/chegou`, `projectId` no `app.json`). A chave de assinatura é criada no primeiro build,
que por isso é feito no Mac: `cd mobile && npm ci && npx eas-cli@latest build -p android --profile production` (responda Y).
Para os botões do GitHub funcionarem, crie no repositório o secret `EXPO_TOKEN`.

## Depois
GitHub → Actions → **Gerar APK** → Run workflow: `apk` (instalar por link) ou `loja` (arquivo da Google Play).
O link sai em expo.dev → chegou → Builds. 
Mudou só o `App.tsx`? Actions → **Publicar APK (EAS Update)** leva a mudança aos celulares sem reinstalar.
Mudança nativa (biblioteca, permissão, ícone, `plugins/`): suba o `version` do `app.json` e gere APK novo.

## Verificação de desenvolvedor do Google
Desde 30/09/2026, no Brasil, celular com Google só instala normalmente app de desenvolvedor verificado e com o pacote registrado,
mesmo fora da loja. Registre `br.app.k7.chegou` na conta do Play Console antes de mandar o link aos porteiros
(https://developer.android.com/developer-verification/guides), ou publique pela Google Play com o perfil `loja`.

## Cuidados
- Não declare a permissão `CAMERA`: sem ela concedida, a WebView recusa a câmera. Quem tira a foto é o app de câmera do celular.
- `plugins/camera-android.js` faz o botão da câmera funcionar no Android 11+ e apaga do aparelho as fotos já enviadas.
- `android/` é gerada pelo `expo prebuild` e não entra no Git.
