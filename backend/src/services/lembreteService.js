// Lembrete de encomenda parada (modelo aviso_aguardando). Cada condomínio define no admin
// depois de quantas horas (padrão 24) e quantas vezes (padrão 1).
const encomendasRepo = require('../repositories/encomendasRepository');
const notificacao = require('./notificacaoService');

let timer = null;
let rodando = false;

async function rodarLembretes() {
  if (rodando) return { pulou: true };
  rodando = true;
  let enviados = 0;
  try {
    const vencidas = await encomendasRepo.listLembretesVencidos();
    for (const enc of vencidas) {
      const marcou = await encomendasRepo.registrarLembrete(enc.id_encomenda, enc.lembretes_enviados);
      if (!marcou) continue; // outra rodada já pegou, ou foi retirada agora
      const res = await notificacao.notificarAguardando(enc);
      enviados += res.filter((r) => r.ok).length;
    }
    if (vencidas.length) console.log(`[LEMBRETE] ${vencidas.length} encomenda(s), ${enviados} aviso(s) enviado(s)`);
    return { encomendas: vencidas.length, enviados };
  } catch (err) {
    console.error('[LEMBRETE_ERROR]', err.message);
    return { erro: err.message };
  } finally {
    rodando = false;
  }
}

function startLembreteWatcher() {
  const minutos = Number(process.env.LEMBRETE_INTERVALO_MIN || 10);
  if (process.env.LEMBRETE_ENABLED === 'false' || timer) return;
  timer = setInterval(rodarLembretes, minutos * 60 * 1000);
  timer.unref();
  console.log(`[LEMBRETE] verificando a cada ${minutos} min`);
}

function stopLembreteWatcher() {
  if (timer) clearInterval(timer);
  timer = null;
}

module.exports = { rodarLembretes, startLembreteWatcher, stopLembreteWatcher };
