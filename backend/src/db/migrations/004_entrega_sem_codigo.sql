-- Entrega sem o número da encomenda: o motivo informado pelo porteiro. Vazio = entregue com o número.
ALTER TABLE encomendas ADD COLUMN IF NOT EXISTS justificativa_sem_codigo TEXT;
-- Relatório de entregas: as mais recentes primeiro.
CREATE INDEX IF NOT EXISTS encomendas_entregas_ix
  ON encomendas (id_condominio, retirada_em DESC, id_encomenda DESC) WHERE status = 'RETIRADA';
