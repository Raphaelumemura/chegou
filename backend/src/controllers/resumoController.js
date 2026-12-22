const resumoRepo = require('../repositories/resumoRepository');

const PERIODOS = [7, 30, 84]; // 84 = 12 semanas

/** Painel inicial do admin: situação de agora e números do período (?dias=7|30|84). */
async function get(req, res) {
  const pedido = Number(req.query.dias);
  const dias = PERIODOS.includes(pedido) ? pedido : 30;
  const id = req.idCondominio;
  const [agora, periodo, avisos, porDia, porHora, origens, moradores, maisAntigas] = await Promise.all([
    resumoRepo.agora(id), resumoRepo.periodo(id, dias), resumoRepo.avisos(id, dias), resumoRepo.porDia(id, dias),
    resumoRepo.porHora(id, dias), resumoRepo.origens(id, dias), resumoRepo.moradores(id), resumoRepo.maisAntigas(id),
  ]);
  const { condominio, lembrete_horas, primeira_em, ...situacao } = agora;
  const { inicio_anterior, ...totais } = periodo;
  // Só compara se o condomínio já usava o Chegou durante todo o período anterior
  const comparavel = primeira_em && primeira_em <= inicio_anterior;
  return res.json({
    ok: true,
    resumo: {
      dias, condominio, lembrete_horas, agora: situacao,
      periodo: { ...totais, recebidas_anterior: comparavel ? totais.recebidas_anterior : null },
      avisos, por_dia: porDia, por_hora: porHora, origens, moradores, mais_antigas: maisAntigas,
    },
  });
}

module.exports = { get };
