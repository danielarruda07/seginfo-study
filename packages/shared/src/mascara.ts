/**
 * Mascaramento mínimo de dados pessoais: esconde o suficiente para o dado não ficar inteiro na tela,
 * no índice ou no e-mail, e deixa o resto legível para a pessoa reconhecer o cliente de relance.
 *
 *   Nome      João Pedro Silva       ->  João P**** S****
 *   CPF       123.456.789-09         ->  ***.456.789-**   (padrão do Portal da Transparência)
 *   E-mail    joao.silva@gmail.com   ->  joa*******@gmail.com
 *   Telefone  (11) 98765-4321        ->  (11) 9****-4321
 *
 * CNPJ não é mascarado: é dado público de cadastro de empresa (ver `mascararDocumento`).
 * Funções puras, sem dependência: servem ao front, à API e de referência para outros sistemas.
 */

const estrelas = (n: number) => '*'.repeat(Math.max(n, 0));
const digitos = (s: string) => s.replace(/\D/g, '');

/** Partículas de nome não identificam ninguém: ficam como estão. */
const PARTICULAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'di', 'du', 'del', 'van', 'von']);

/** Primeiro nome inteiro; dos demais, só a primeira letra. */
export function mascararNome(nome: string | null | undefined): string {
  const partes = (nome ?? '').trim().split(/\s+/).filter(Boolean);
  if (partes.length === 0) return '';
  return partes
    .map((p, i) => (i === 0 || PARTICULAS.has(p.toLowerCase()) ? p : `${[...p][0]}${estrelas([...p].length - 1)}`))
    .join(' ');
}

/** Esconde os 3 primeiros dígitos e o verificador; mantém os 6 do meio. Entrada inválida vira só asteriscos. */
export function mascararCpf(cpf: string | null | undefined): string {
  const d = digitos(cpf ?? '');
  if (d.length !== 11) return d ? estrelas(d.length) : '';
  return `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**`;
}

/** Mantém o começo do usuário (3 letras, ou 1 se for curto) e o domínio inteiro. */
export function mascararEmail(email: string | null | undefined): string {
  const e = (email ?? '').trim();
  const arroba = e.lastIndexOf('@');
  if (arroba <= 0) return e ? estrelas(e.length) : '';
  const usuario = e.slice(0, arroba);
  const visivel = usuario.length > 4 ? 3 : 1;
  return `${usuario.slice(0, visivel)}${estrelas(usuario.length - visivel)}${e.slice(arroba)}`;
}

/** Mantém DDD, o primeiro dígito do número e os 4 últimos. Aceita +55 na frente. */
export function mascararTelefone(tel: string | null | undefined): string {
  let d = digitos(tel ?? '');
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
  if (d.length !== 10 && d.length !== 11) return d.length > 4 ? `${estrelas(d.length - 4)}${d.slice(-4)}` : estrelas(d.length);
  const numero = d.slice(2);
  return `(${d.slice(0, 2)}) ${numero[0]}${estrelas(numero.length - 5)}-${numero.slice(-4)}`;
}

/** CPF mascarado; CNPJ (14 dígitos) formatado sem máscara, por ser dado público de empresa. */
export function mascararDocumento(doc: string | null | undefined): string {
  const d = digitos(doc ?? '');
  if (d.length === 14) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
  return mascararCpf(d);
}

const RE_EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// CPF formatado (000.000.000-00) ou 11 dígitos soltos, sem fazer parte de número maior
const RE_CPF = /(?<![\d.])(?:\d{3}\.\d{3}\.\d{3}-\d{2}|\d{11})(?![\d.])/g;

/**
 * Mascara e-mails e CPFs dentro de um texto livre (ex.: a mensagem de um alerta).
 * Nomes soltos num texto não dá para achar com segurança: mascare o campo de nome com `mascararNome`.
 */
export function mascararTexto(texto: string | null | undefined): string {
  return (texto ?? '').replace(RE_EMAIL, (m) => mascararEmail(m)).replace(RE_CPF, (m) => mascararCpf(m));
}
