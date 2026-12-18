/**
 * Contrato da vaga (GM-31 T1, REQ-SES-1). Só a pasta de estado: a reserva, a posse e a abertura são da T4.
 * Sem `import` de `node:`: o env chega por parâmetro e o caminho é montado por texto, então o módulo é puro.
 */

const sobra = (v: string | undefined): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);

function absoluto(nome: string, v: string): string {
  if (!v.startsWith('/')) throw new Error(`${nome} precisa ser um caminho absoluto`);
  return v;
}

/**
 * Pasta de estado das vagas da máquina: `GABARITO_ESTADO_DIR`; senão `$XDG_STATE_HOME/gabarito-mestre/vagas`; senão `$HOME/.local/state/gabarito-mestre/vagas`.
 * Variável vazia não conta como definida. Caminho relativo (ou sem nenhuma das 3 variáveis) não vira pasta: lança, nunca adivinha um lugar.
 */
export function dirDeEstado(env: Record<string, string | undefined>): string {
  const dir = sobra(env.GABARITO_ESTADO_DIR);
  if (dir !== null) return absoluto('GABARITO_ESTADO_DIR', dir);
  const xdg = sobra(env.XDG_STATE_HOME);
  if (xdg !== null) return `${absoluto('XDG_STATE_HOME', xdg).replace(/\/+$/, '')}/gabarito-mestre/vagas`;
  const home = sobra(env.HOME);
  if (home === null) throw new Error('sem GABARITO_ESTADO_DIR, XDG_STATE_HOME nem HOME: a pasta de estado das vagas não tem onde ficar');
  return `${absoluto('HOME', home).replace(/\/+$/, '')}/.local/state/gabarito-mestre/vagas`;
}
