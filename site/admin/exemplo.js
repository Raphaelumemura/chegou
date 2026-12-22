// Dados inventados para mostrar o painel a quem ainda não usa o Chegou. Nunca se misturam com os do condomínio:
// a tela mostra a faixa "Dados de exemplo" enquanto eles estiverem ligados.
window.ChegouExemplo = function exemplo(dias) {
  'use strict';

  let semente = 4827; // sorteio repetível: os números não mudam a cada abertura
  const sorteio = () => { semente = (semente * 16807) % 2147483647; return semente / 2147483647; };
  const entre = (a, b) => Math.round(a + sorteio() * (b - a));

  const dia = (atras) => {
    const d = new Date(Date.now() - atras * 86400000);
    return d.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  };
  const porDia = [];
  let espera = 14;
  for (let i = 83; i >= 0; i--) {
    const semana = new Date(`${dia(i)}T12:00:00Z`).getUTCDay();
    const base = semana === 0 ? 9 : semana === 6 ? 20 : 38;
    const chegaram = Math.round((base + entre(-4, 9)) * (1 + (83 - i) / 260));
    const entregues = Math.min(espera + chegaram, Math.round(chegaram * 0.72 + espera * 0.7));
    espera += chegaram - entregues;
    porDia.push({ dia: dia(i), chegaram, entregues });
  }
  const periodo = porDia.slice(-dias);
  const soma = (campo) => periodo.reduce((t, d) => t + d[campo], 0);
  const recebidas = soma('chegaram');
  const retiradas = soma('entregues');
  const enviados = Math.round((recebidas + retiradas) * 1.12);
  const pesoHora = { 8: 4, 9: 9, 10: 15, 11: 13, 12: 6, 13: 7, 14: 12, 15: 14, 16: 10, 17: 6, 18: 3, 19: 1 };
  const parte = (peso) => Math.round((recebidas * peso) / 100);
  const atras = (horas) => new Date(Date.now() - horas * 3600000).toISOString();
  const hoje = porDia[porDia.length - 1];

  return {
    dias, condominio: 'Residencial Exemplo', lembrete_horas: 24,
    agora: { aguardando: espera, paradas: 4, chegaram_hoje: hoje.chegaram, entregues_hoje: hoje.entregues, alertas: 1 },
    periodo: {
      recebidas, recebidas_anterior: Math.round(recebidas / 1.12), retiradas,
      com_codigo: Math.round(retiradas * 0.96), minutos_ate_retirada: 312,
    },
    avisos: { enviados, entregues: Math.round(enviados * 0.98), lidos: Math.round(enviados * 0.91), falharam: Math.round(enviados * 0.01) },
    por_dia: periodo,
    por_hora: Object.entries(pesoHora).map(([hora, peso]) => ({ hora: Number(hora), total: parte(peso) })),
    origens: [['Loja A', 31], ['Loja B', 22], ['Loja C', 14], ['Farmácia', 8], ['Pet shop', 5]].map(([nome, peso]) => ({ nome, total: parte(peso) })),
    moradores: { ativos: 238, recebem: 231, apartamentos: 120 },
    mais_antigas: [['1203', 'B', 'Marina Alves', 51], ['304', 'A', 'Paulo Reis', 44], ['802', 'A', 'Lúcia Prado', 33], ['1101', 'B', 'Igor Teles', 27], ['506', 'A', 'Rita Moraes', 19]]
      .map(([apartamento, bloco, nome, horas]) => ({ id_encomenda: null, apartamento, bloco, nome, recebida_em: atras(horas) })),
  };
};
