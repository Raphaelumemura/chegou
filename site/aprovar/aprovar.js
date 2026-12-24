// Chegou · o dono aprova ou recusa um pedido de teste grátis pelo link que recebeu no WhatsApp.
// Abrir a página não decide nada: a prévia de links do WhatsApp também abre endereços.
(function () {
  'use strict';

  const { $, el, mostrarErro, quando } = window.Chegou;
  const BOTOES = ['btn-aprovar', 'btn-reenviar', 'btn-recusar'];
  let pedido = null;

  async function chamar(acao, method = 'POST') {
    let res;
    try {
      res = await fetch(`/api/testes/pedido${acao}`, { method, headers: { 'X-Pedido': location.hash.slice(1) } });
    } catch {
      throw new Error('Sem conexão. Confira a internet e tente de novo.');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ${res.status}.`);
    return data;
  }

  function situacao(p, acesso) {
    if (p.status === 'RECUSADO') return `Pedido recusado ${quando(p.decidido_em)}. O cliente não foi avisado.`;
    if (p.status !== 'APROVADO') return '';
    if (p.senha_criada_em) return `Conta em uso: a senha foi criada ${quando(p.senha_criada_em)}.`;
    if (acesso && !acesso.enviado) return 'Conta criada, mas o acesso não saiu pela conversa do bot. Envie pelo seu WhatsApp.';
    if (p.acesso_enviado_em) return `Conta criada. O acesso foi para a conversa do cliente ${quando(p.acesso_enviado_em)}.`;
    return 'Conta criada. O acesso ainda não foi enviado.';
  }

  function mostrar({ pedido: p, acesso }) {
    pedido = p;
    const linhas = [
      ['Condomínio', p.condominio], ['Cidade', p.cidade], ['Apartamentos', p.apartamentos], ['Responsável', p.nome],
      ['E-mail (será o login)', p.email], ['WhatsApp', p.whatsapp], ['Pedido feito', quando(p.created_at)],
    ].filter(([, v]) => v);
    $('pedido-dados').replaceChildren(...linhas.map(([t, v]) => el('div', {}, el('dt', { text: t }), el('dd', { text: v }))));
    const texto = situacao(p, acesso);
    $('pedido-situacao').textContent = texto;
    $('pedido-situacao').hidden = !texto;
    $('btn-aprovar').hidden = p.status !== 'PENDENTE';
    $('btn-recusar').hidden = p.status !== 'PENDENTE';
    $('btn-reenviar').hidden = p.status !== 'APROVADO' || Boolean(p.senha_criada_em);
    const manual = acesso && !acesso.enviado;
    $('link-whatsapp').hidden = !manual;
    if (manual) $('link-whatsapp').href = `https://wa.me/${acesso.whatsapp || ''}?text=${encodeURIComponent(acesso.texto)}`;
  }

  async function executar(acao, method) {
    mostrarErro($('pedido-erro'), '');
    BOTOES.forEach((id) => { $(id).disabled = true; });
    try {
      mostrar(await chamar(acao, method));
    } catch (err) {
      mostrarErro($('pedido-erro'), err.message);
    } finally {
      BOTOES.forEach((id) => { $(id).disabled = false; });
    }
  }

  $('btn-aprovar').addEventListener('click', () => executar('/aprovar'));
  $('btn-reenviar').addEventListener('click', () => executar('/reenviar'));
  $('btn-recusar').addEventListener('click', () => {
    if (window.confirm(`Recusar o pedido do ${pedido.condominio}?`)) executar('/recusar');
  });
  window.addEventListener('hashchange', () => location.reload());

  executar('', 'GET');
})();
