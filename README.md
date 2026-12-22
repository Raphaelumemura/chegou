# Chegou

Encomendas da portaria do condomínio com aviso automático no WhatsApp oficial (Meta Cloud API, sem intermediário).

- `site/`: página pública de chegou.k7.app.br (estática): `index.html` e `privacidade.html`.
- `mobile/`: app Android (APK) que abre o `/app/`. Ver `mobile/README.md`.
- `backend/`: API Node/Express + PostgreSQL. Ver `CLAUDE.md`.
- `docs/infra/deploy.md`: DNS, nginx, PM2 e ativação na Meta.
