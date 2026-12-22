# Chegou para Android (Expo)

App nativo que abre `chegou.k7.app.br/app/` em tela cheia. As telas são as do site, então mudança em `site/` chega ao app
sem APK novo. Mesma forma de gerar do TradeGO: build na nuvem da Expo (EAS), que também guarda a chave de assinatura.
No iPhone, o app é a PWA (`/app/#instalar`).

## Primeira vez (no Mac, uma vez só)
```bash
cd mobile && npm ci
npx eas-cli@latest init                                   # cria o projeto "chegou" e grava o projectId no app.json
npx eas-cli@latest build -p android --profile production  # responda Y para a Expo criar a chave
```
Faça o commit do `app.json` com o `projectId`. No GitHub do Chegou, crie o secret `EXPO_TOKEN`.

## Depois
GitHub → Actions → **Gerar APK** → Run workflow: `apk` (instalar por link) ou `loja` (arquivo da Google Play).
O link sai em expo.dev → chegou → Builds. Só é preciso gerar de novo quando a pasta `mobile/` mudar.

## Verificação de desenvolvedor do Google
Desde 30/09/2026, no Brasil, celular com Google só instala normalmente app de desenvolvedor verificado e com o pacote registrado,
mesmo fora da loja. Registre `br.app.k7.chegou` na conta do Play Console antes de mandar o link aos porteiros
(https://developer.android.com/developer-verification/guides), ou publique pela Google Play com o perfil `loja`.

## Cuidados
- Não declare a permissão `CAMERA`: sem ela concedida, a WebView recusa a câmera. Quem tira a foto é o app de câmera do celular.
- `plugins/camera-android.js` faz o botão da câmera funcionar no Android 11+ e apaga do aparelho as fotos já enviadas.
- `android/` é gerada pelo `expo prebuild` e não entra no Git.
