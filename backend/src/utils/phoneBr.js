// Mesmo padrão do Encaixe: celulares BR chegam com o 9 extra (13 dígitos) ou sem ele (12 dígitos,
// como o WhatsApp identifica números antigos). Gravamos sempre com o 9 e buscamos pelos dois.

function digits(v) {
  return String(v || '').replace(/\D/g, '');
}

function isBrMobileWithout9(d) {
  return d.length === 12 && d.startsWith('55') && /[6-9]/.test(d[4]);
}

function isBrMobileWith9(d) {
  return d.length === 13 && d.startsWith('55') && d[4] === '9' && /[6-9]/.test(d[5]);
}

/** Formato gravado: DDI 55 + DDD + número, celular sempre com o 9. Aceita "(44) 99143-5168". */
function canonicalPhone(v) {
  let d = digits(v);
  if (d.length === 10 || d.length === 11) d = `55${d}`; // digitado sem DDI
  if (isBrMobileWithout9(d)) return `${d.slice(0, 4)}9${d.slice(4)}`;
  return d;
}

/** Todas as formas do mesmo número, para buscar no banco. */
function phoneVariants(v) {
  const d = canonicalPhone(v);
  if (!d) return [];
  const out = new Set([d]);
  if (isBrMobileWith9(d)) out.add(`${d.slice(0, 4)}${d.slice(5)}`);
  return [...out];
}

/** Todo celular tem DDD + 9 + 8 dígitos. Em São Paulo, o que vem depois do 9 também pode ser 1 a 5 (11 95432-1234). */
function isValidBrMobile(v) {
  return /^55[1-9][1-9]9\d{8}$/.test(canonicalPhone(v));
}

module.exports = { canonicalPhone, phoneVariants, isValidBrMobile };
