// Teto de tempo que É a regra (custo quadrático, regex sem limite): mede `n` vezes e usa a MENOR. Disputa de CPU com a
// suíte em paralelo só aumenta o tempo de uma amostra; custo que cresce com a entrada continua alto em todas as `n`.
// `agora` é injetável (ms): o teste do helper não lê relógio. Teto de parede que não é a regra não usa isto: tira o relógio.

/** Menor duração (ms) de `n` execuções síncronas de `fn`. `n` inteiro >= 1; o erro de `fn` sobe. */
export function menorDe(n, fn, agora = () => performance.now()) {
  if (!Number.isInteger(n) || n < 1) throw new Error(`menorDe: n inteiro >= 1, recebi ${n}`);
  let menor = Infinity;
  for (let i = 0; i < n; i++) {
    const t0 = agora();
    fn();
    menor = Math.min(menor, agora() - t0);
  }
  return menor;
}
