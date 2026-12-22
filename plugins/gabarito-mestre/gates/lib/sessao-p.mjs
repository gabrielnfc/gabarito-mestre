/**
 * A sessão é `claude -p` ou `--print`? (GM-32 T16, REQ-SEG-1; a T39 usa a mesma leitura.)
 *
 * Medido na GM-27 (S1, 12 de 12): o argumento `-p` do processo `claude` separa a sessão `-p` da interativa; `CLAUDE_CODE_ENTRYPOINT` sozinho erra
 * (o valor herdado de um terminal `sdk-cli` ficou, inclusive depois do `/clear`). O argumento vem de `ps -o args=`, que junta tudo numa linha:
 * por isso só as OPÇÕES antes do 1º texto valem. Um pedido cujo texto contenha ` -p ` não é `-p`. `--print` não foi medido: tratado igual (H).
 *
 * Não deu para ler (sem processo `claude` na cadeia, `ps` falhou ou estourou, linha vazia) ⇒ `erro`, e quem chama RECUSA e indica o mod.
 * GRAMÁTICA FECHADA: só se lê por inteiro o que se reconhece (opção sem valor, de 1 valor exato, de lista, ou `--x=v`). Opção de valor livre
 * (`--system-prompt`, `--append-system-prompt`, `--settings`, `--agents`, `--debug`/`-d` com filtro opcional) ou DESCONHECIDA tem aridade incerta (o `ps` junta o argv com
 * espaço): se um `-p`/`--print` vem depois dela, não sabemos se é opção ou texto ⇒ `null` (não leu ⇒ quem chama recusa). Isso também recusa a sessão interativa
 * cujo pedido cita ` -p ` depois de uma dessas opções. Executável com espaço no caminho só sai inteiro quando o `comm` o traz (macOS).
 */
import { execFileSync } from 'node:child_process';
import { processoDaSessao, tabelaDeProcessos } from '../dist/vaga.js';

/** Opções sem valor: o texto que vem depois é o pedido. */
const SEM_VALOR = new Set(['-c', '--continue', '--verbose', '--dangerously-skip-permissions', '--ide', '--strict-mcp-config', '--bg', '--fork-session', '--no-session-persistence', '--include-partial-messages', '-h', '--help', '-v', '--version']);
/** Opções de exatamente 1 valor (uma palavra): pula 1 texto, e só 1. Tudo que não está aqui, nem em SEM_VALOR/DE_LISTA, é de aridade incerta. */
const DE_1_VALOR = new Set(['--model', '--permission-mode', '--output-format', '--input-format', '--max-turns', '--session-id', '--fallback-model', '--effort', '--max-budget-usd', '--permission-prompt-tool']);
/** Opções de lista (o commander engole todo texto até a próxima opção). */
const DE_LISTA = new Set(['--add-dir', '--allowedTools', '--allowed-tools', '--disallowedTools', '--disallowed-tools', '--mcp-config', '--tools', '--plugin-dir']);

const ehPrint = (t) => t === '-p' || t === '--print' || t.startsWith('--print=') || /^-[A-Za-z]+$/.test(t) && t.includes('p');

/**
 * `true` se `-p`/`--print` está entre as opções antes do 1º texto; `false` se não; `null` se `args` não é legível OU se um `-p`/`--print` vem depois de opção de aridade incerta.
 * `comm`: o nome do executável como o `ps` o diz (no macOS, o caminho inteiro); tira o executável pelo prefixo exato quando casa, senão pelo 1º token.
 */
export function argumentosTemP(args, comm = '') {
  if (typeof args !== 'string' || args.trim() === '') return null;
  const linha = args.trim();
  const resto = typeof comm === 'string' && comm !== '' && (linha === comm || linha.startsWith(`${comm} `)) ? linha.slice(comm.length) : linha.replace(/^\S+/, '');
  const t = resto.split(/\s+/).filter((x) => x !== '');
  let i = 0;
  while (i < t.length) {
    const a = t[i];
    if (a === '--' || a === '-' || !a.startsWith('-')) return false; // fim das opções ou o 1º texto
    if (ehPrint(a)) return true;
    i++;
    if (a.includes('=') || SEM_VALOR.has(a)) continue;
    if (DE_LISTA.has(a)) {
      while (i < t.length && !t[i].startsWith('-')) i++;
      continue;
    }
    if (DE_1_VALOR.has(a)) {
      if (i < t.length && !t[i].startsWith('-')) i++;
      continue;
    }
    if (t.slice(i).some(ehPrint)) return null; // aridade incerta: o -p seguinte pode ser valor ou opção
    return false;
  }
  return false;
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
