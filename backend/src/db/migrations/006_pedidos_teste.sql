-- Pedido de teste grátis que chega do bot de vendas (Brabo). Aprovado, vira condomínio + administrador.
CREATE TABLE IF NOT EXISTS pedidos_teste (
  id_pedido       SERIAL PRIMARY KEY,
  conversa        TEXT NOT NULL,              -- conversa no Brabo, por onde o acesso é entregue
  nome            TEXT NOT NULL,
  email           TEXT NOT NULL,
  whatsapp        TEXT,                       -- só dígitos, como veio do WhatsApp
  condominio      TEXT NOT NULL,
  cidade          TEXT,
  apartamentos    INTEGER,
  status          TEXT NOT NULL DEFAULT 'PENDENTE' CHECK (status IN ('PENDENTE', 'APROVADO', 'RECUSADO')),
  id_condominio   INTEGER REFERENCES condominios(id_condominio),
  id_usuario      INTEGER REFERENCES usuarios(id_usuario),
  decidido_em     TIMESTAMPTZ,
  acesso_enviado_em TIMESTAMPTZ,              -- quando o Brabo aceitou entregar o link
  senha_criada_em TIMESTAMPTZ,                -- quando o administrador criou a senha
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Um pedido aberto por conversa: se a pessoa corrige um dado, o mesmo pedido é atualizado.
CREATE UNIQUE INDEX IF NOT EXISTS pedidos_teste_aberto_uk ON pedidos_teste (conversa) WHERE status = 'PENDENTE';

-- Fim do teste grátis. Vazio = não é conta de teste. Só informa: nada é bloqueado sozinho.
ALTER TABLE condominios ADD COLUMN IF NOT EXISTS teste_ate TIMESTAMPTZ;
