/**
 * GM-38 T6 (REQ-GIT-1): quanto tempo cada git pode levar. Zero dependência. Dois limites, os dois do processo inteiro:
 *  - o prazo por chamada (`definirPrazoGit`, 5 s sem ninguém definir): vale para as leituras de lib/base-entrega.mjs e de lib/config.mjs;
 *  - o orçamento (`definirOrcamentoGit`, desligado até alguém definir): 1 instante final para todo git que passa por `comPrazoGit`. Conta o relógio desde a
 *    definição, e não só o tempo dentro do git: o que o processo gastou em outra coisa também sai dele.
 * Vencido um dos dois, o erro tem `code` `PRAZO_GIT`: "o git não respondeu", que nunca é "o git respondeu que não".
 */
export const PRAZO_GIT_PADRAO_MS = 5000;
export const PRAZO_GIT = 'PRAZO_GIT';

let prazoMs = PRAZO_GIT_PADRAO_MS;
let orcamento = null; // { totalMs, fim }

/** Prazo, em ms, de cada chamada de git; sem argumento volta ao padrão (`PRAZO_GIT_PADRAO_MS`, 5 s). */
export function definirPrazoGit(ms = PRAZO_GIT_PADRAO_MS) { prazoMs = ms; }

/** O tempo, em ms a partir de agora, para todo git do processo; sem argumento, tira o orçamento. */
export function definirOrcamentoGit(totalMs) {
  orcamento = totalMs === undefined ? null : { totalMs, fim: performance.now() + totalMs };
}

/** Há orçamento definido: é um processo curto, de 1 comando (os hooks do dono e o Stop). */
export const temOrcamentoGit = () => orcamento !== null;

const vencido = (texto) => Object.assign(new Error(texto), { code: PRAZO_GIT });
const segundos = (ms) => `${String(Math.round(ms / 100) / 10).replace('.', ',')} s`;

/**
 * Roda `abrir(opcoes)`, que abre 1 git e espalha `opcoes` (`{ timeout }`, ou `{}` se não há limite). O limite é o menor entre o prazo por chamada e o que
 * resta do orçamento; com `soOrcamento`, só o que resta. Orçamento esgotado: lança sem chamar `abrir`. Erro que não é de prazo passa como veio.
 */
export function comPrazoGit(abrir, { soOrcamento = false } = {}) {
  const resta = orcamento === null ? Infinity : orcamento.fim - performance.now();
  if (resta < 1) throw vencido(`o orçamento de ${segundos(orcamento.totalMs)} para o git acabou: esta chamada não foi feita`); // timeout 0 seria "sem prazo"
  const limite = Math.min(soOrcamento ? Infinity : prazoMs, resta);
  if (limite === Infinity) return abrir({});
  const timeout = Math.floor(limite);
  try { return abrir({ timeout }); } catch (e) {
    if (e?.code !== 'ETIMEDOUT') throw e;
    throw vencido(`o git não respondeu em ${segundos(timeout)}`);
  }
}
