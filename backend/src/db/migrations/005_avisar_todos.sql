-- Encomenda com morador identificado avisa só ele. Ligado, avisa sempre todos do apartamento.
ALTER TABLE condominios ADD COLUMN IF NOT EXISTS avisar_todos BOOLEAN NOT NULL DEFAULT FALSE;
