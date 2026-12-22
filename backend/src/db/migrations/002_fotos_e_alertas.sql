-- Fotos tiradas no celular que esperam o registro no computador da portaria.
CREATE TABLE IF NOT EXISTS fotos_pendentes (
  id_foto         SERIAL PRIMARY KEY,
  id_condominio   INTEGER NOT NULL REFERENCES condominios(id_condominio),
  id_usuario      INTEGER REFERENCES usuarios(id_usuario),
  foto_path       TEXT NOT NULL,              -- caminho relativo a UPLOAD_DIR
  usada_em        TIMESTAMPTZ,                -- preenchido quando vira encomenda
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS fotos_pendentes_fila_ix
  ON fotos_pendentes (id_condominio, id_foto) WHERE usada_em IS NULL;

-- Alerta do morador ("Não é minha" / "Não reconheço"): quem conferiu e quando.
ALTER TABLE encomendas ADD COLUMN IF NOT EXISTS alerta_resolvido_em TIMESTAMPTZ;
ALTER TABLE encomendas ADD COLUMN IF NOT EXISTS id_usuario_resolveu_alerta INTEGER REFERENCES usuarios(id_usuario);
CREATE INDEX IF NOT EXISTS encomendas_alerta_aberto_ix
  ON encomendas (id_condominio, alerta_em DESC) WHERE alerta IS NOT NULL AND alerta_resolvido_em IS NULL;
