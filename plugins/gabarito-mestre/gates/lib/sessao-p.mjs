/**
 * A sessão é `claude -p` ou `--print`? (GM-32 T16, REQ-SEG-1; a T39 usa a mesma leitura.)
 *
 * Medido na GM-27 (S1, 12 de 12): o argumento `-p` do processo `claude` separa a sessão `-p` da interativa; `CLAUDE_CODE_ENTRYPOINT` sozinho erra
 * (o valor herdado de um terminal `sdk-cli` ficou, inclusive depois do `/clear`). O argumento vem de `ps -o args=`, que junta o argv com espaço,
 * e o `claude` lê opção depois do 1º texto (medido: `claude xyz --version` imprime a versão): a POSIÇÃO não distingue opção de texto.
 *
 * REGRA CONSERVADORA (emenda 2): qualquer token igual a `-p` ou `--print`, ou que comece por `--print=` (ou `-` com letras agrupadas que tragam `p`),
 * em QUALQUER posição do argv ⇒ sessão `-p` ⇒ quem chama RECUSA e indica o mod. Argv ilegível (vazio, não texto, sem processo `claude`, `ps` falhou
 * ou estourou) ⇒ `erro`, e quem chama também recusa. FALSO POSITIVO DECLARADO: pedido digitado com ` -p ` como palavra solta é recusado; o dono usa o
 * mod ou reescreve o pedido. Também recusam a mais (mesmo lado seguro): `-p` agrupado com letra que não é opção (`-xp`) e, no Linux, um único
 * argumento com quebra de linha seguida de `-p` (o `ps` o separa em tokens). Executável com espaço no caminho só sai inteiro quando o `comm` o traz (macOS).
 */
import { execFileSync } from 'node:child_process';
import { processoDaSessao, tabelaDeProcessos } from '../dist/vaga.js';

const ehPrint = (t) => t === '-p' || t === '--print' || t.startsWith('--print=') || /^-[A-Za-z]+$/.test(t) && t.includes('p');

/**
 * `true` se algum token do argv é `-p`/`--print` (em qualquer posição); `false` se não; `null` se `args` não é legível.
 * `comm`: o nome do executável como o `ps` o diz (no macOS, o caminho inteiro); tira o executável pelo prefixo exato quando casa, senão pelo 1º token.
 */
export function argumentosTemP(args, comm = '') {
  if (typeof args !== 'string' || args.trim() === '') return null;
  const linha = args.trim();
  const resto = typeof comm === 'string' && comm !== '' && (linha === comm || linha.startsWith(`${comm} `)) ? linha.slice(comm.length) : linha.replace(/^\S+/, '');
  return resto.split(/\s+/).filter((x) => x !== '').some(ehPrint);
}

/** O argumento do processo `pid`, com o `comm` da tabela. `null` se o `ps` falha, estoura ou volta vazio. */
function argumentosDoProcesso(pid, comm, env) {
  try {
    const saida = execFileSync('ps', ['-o', 'args=', '-p', String(pid)], { encoding: 'utf8', env: { PATH: env.PATH ?? '/usr/bin:/bin', LC_ALL: 'C' }, timeout: 1500, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1024 * 1024 });
    const linha = saida.split('\n').find((l) => l.trim() !== '');
    return linha === undefined ? null : argumentosTemP(linha, comm) === null ? null : linha;
  } catch {
    return null;
  }
}

/**
 * A sessão deste processo (o ancestral `claude`, ou o `CLAUDE_PID` que é ancestral) é `-p`? `{p: boolean}` ou `{erro}` (não deu para ler).
 * `deps` injeta a tabela, o processo e o argumento (só o teste usa).
 */
export function sessaoComP(env = process.env, deps = {}) {
  try {
    const tabela = deps.tabela ?? tabelaDeProcessos();
    const proc = (deps.processo ?? processoDaSessao)(env, tabela);
    if (proc === null || proc === undefined) return { erro: 'não achei o processo claude desta sessão' };
    const comm = tabela?.get(proc.pid)?.comm ?? '';
    const args = (deps.argumentos ?? argumentosDoProcesso)(proc.pid, comm, env);
    if (args === null || args === undefined) return { erro: 'não consegui ler o argumento do processo claude' };
    const p = argumentosTemP(args, comm);
    return p === null ? { erro: 'o argumento do processo claude não é legível' } : { p };
  } catch (e) {
    return { erro: `leitura do processo falhou (${e instanceof Error ? e.message : String(e)})` };
  }
}
