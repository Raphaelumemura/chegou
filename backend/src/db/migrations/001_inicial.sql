-- Chegou: esquema inicial. Multi-tenant: o tenant é o condomínio (id_condominio).

CREATE TABLE IF NOT EXISTS condominios (
  id_condominio   SERIAL PRIMARY KEY,
  nome            TEXT NOT NULL,
  -- Lembrete (modelo aviso_aguardando): horas sem retirada até o aviso e quantos avisos no máximo
  lembrete_horas  INTEGER NOT NULL DEFAULT 24 CHECK (lembrete_horas BETWEEN 1 AND 720),
  lembrete_max    INTEGER NOT NULL DEFAULT 1  CHECK (lembrete_max BETWEEN 0 AND 10),
  ativo           BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS usuarios (
  id_usuario      SERIAL PRIMARY KEY,
  id_condominio   INTEGER NOT NULL REFERENCES condominios(id_condominio),
  nome            TEXT NOT NULL,
  email           TEXT NOT NULL,
  senha_hash      TEXT NOT NULL,
  papel           TEXT NOT NULL DEFAULT 'porteiro' CHECK (papel IN ('admin', 'porteiro')),
  ativo           BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS usuarios_email_uk ON usuarios (LOWER(email));

CREATE TABLE IF NOT EXISTS moradores (
  id_morador      SERIAL PRIMARY KEY,
  id_condominio   INTEGER NOT NULL REFERENCES condominios(id_condominio),
  nome            TEXT NOT NULL,
  whatsapp        TEXT NOT NULL,              -- só dígitos, celular BR com o 9 (utils/phoneBr)
  bloco           TEXT,
  apartamento     TEXT NOT NULL,
  -- PENDENTE: cadastrado, sem resposta ao cadastro_morador; ATIVO: confirmou; RECUSADO: pediu para parar
  optin_status    TEXT NOT NULL DEFAULT 'PENDENTE' CHECK (optin_status IN ('PENDENTE', 'ATIVO', 'RECUSADO')),
  optin_em        TIMESTAMPTZ,
  ativo           BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS moradores_cond_apto_ix ON moradores (id_condominio, apartamento);
CREATE INDEX IF NOT EXISTS moradores_whatsapp_ix ON moradores (whatsapp);

CREATE TABLE IF NOT EXISTS encomendas (
  id_encomenda        SERIAL PRIMARY KEY,
  id_condominio       INTEGER NOT NULL REFERENCES condominios(id_condominio),
  id_morador          INTEGER REFERENCES moradores(id_morador),
  numero              TEXT NOT NULL,          -- ENC-4827: o que o morador vê no WhatsApp
  bloco               TEXT,
  apartamento         TEXT NOT NULL,
  destinatario        TEXT,                   -- nome como está na etiqueta
  remetente           TEXT,
  transportadora      TEXT,
  foto_path           TEXT,                   -- caminho relativo a UPLOAD_DIR
  status              TEXT NOT NULL DEFAULT 'AGUARDANDO' CHECK (status IN ('AGUARDANDO', 'RETIRADA', 'CANCELADA')),
  recebida_em         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  id_usuario_recebeu  INTEGER REFERENCES usuarios(id_usuario),
  retirada_em         TIMESTAMPTZ,
  retirado_por        TEXT,
  id_usuario_entregou INTEGER REFERENCES usuarios(id_usuario),
  lembretes_enviados  INTEGER NOT NULL DEFAULT 0,
  ultimo_lembrete_em  TIMESTAMPTZ,
  -- Alerta do morador pelos botões: NAO_E_MINHA (aviso de chegada) ou NAO_RECONHECE (retirada)
  alerta              TEXT CHECK (alerta IN ('NAO_E_MINHA', 'NAO_RECONHECE')),
  alerta_em           TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- O número só precisa ser único entre as encomendas que ainda estão na portaria
CREATE UNIQUE INDEX IF NOT EXISTS encomendas_numero_aguardando_uk
  ON encomendas (id_condominio, numero) WHERE status = 'AGUARDANDO';
CREATE INDEX IF NOT EXISTS encomendas_cond_status_ix ON encomendas (id_condominio, status, recebida_em DESC);

CREATE TABLE IF NOT EXISTS mensagens (
  id_mensagem     SERIAL PRIMARY KEY,
  id_condominio   INTEGER REFERENCES condominios(id_condominio),
  id_morador      INTEGER REFERENCES moradores(id_morador),
  id_encomenda    INTEGER REFERENCES encomendas(id_encomenda),
  direcao         TEXT NOT NULL CHECK (direcao IN ('OUT', 'IN')),
  whatsapp        TEXT NOT NULL,
  template        TEXT,                       -- nome do modelo (só OUT)
  wamid           TEXT,                       -- id da mensagem na Meta
  -- OUT: ENVIANDO → ENVIADA → ENTREGUE → LIDA, ou FALHOU. IN: RECEBIDA
  status          TEXT NOT NULL CHECK (status IN ('ENVIANDO', 'ENVIADA', 'ENTREGUE', 'LIDA', 'FALHOU', 'RECEBIDA')),
  erro            TEXT,
  conteudo        JSONB,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS mensagens_wamid_uk ON mensagens (wamid) WHERE wamid IS NOT NULL;
CREATE INDEX IF NOT EXISTS mensagens_encomenda_ix ON mensagens (id_encomenda);
