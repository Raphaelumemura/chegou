-- Código de rastreio lido na etiqueta (ou digitado pelo porteiro).
ALTER TABLE encomendas ADD COLUMN IF NOT EXISTS codigo_rastreio TEXT;
