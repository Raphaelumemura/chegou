// Chegou · primeiro acesso do administrador: cria a senha pelo link que chegou no WhatsApp.
(function () {
  'use strict';

  const { $, api, mostrarErro, salvarSessao } = window.Chegou;
  const token = location.hash.slice(1);
  const form = $('form-senha');

  async function abrir() {
    try {
      const r = await api('/auth/convite', { method: 'POST', json: { token } });
      $('senha-sub').textContent = `Primeiro acesso do ${r.condominio}`;
      form.email.value = r.email;
      $('senha-campos').hidden = false;
      $('btn-senha').hidden = false;
      form.senha.focus();
    } catch (err) {
      $('senha-sub').textContent = 'Primeiro acesso';
      mostrarErro($('senha-erro'), err.message);
      $('link-entrar').hidden = err.status !== 400;
    }
  }

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    mostrarErro($('senha-erro'), '');
    if (form.senha.value !== form.repetir.value) return mostrarErro($('senha-erro'), 'As senhas estão diferentes.');
    $('btn-senha').disabled = true;
    try {
      const r = await api('/auth/criar-senha', { method: 'POST', json: { token, senha: form.senha.value } });
      salvarSessao({ token: r.token, usuario: r.usuario });
      location.replace('/admin/');
    } catch (err) {
      $('btn-senha').disabled = false;
      mostrarErro($('senha-erro'), err.message);
    }
  });

  abrir();
})();
