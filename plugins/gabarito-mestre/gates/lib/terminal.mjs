/**
 * GM-33 T26 (REQ-SES-2): ver a sessão numa aba do terminal da regente, ou imprimir o comando.
 * Puro quanto ao processo: quem executa o `osascript` é o `rodar` injetado (`rodar(cmd, args, { timeoutMs })` devolve `{ rc, stdout, stderr }` e nunca rejeita, o de `loop-vaga.mjs`).
 *
 * Só o iTerm abre aba (MA-1, a medição por terminal, ainda não foi feita; a emenda E3 não foi julgada). Terminal.app, o terminal integrado do VS Code e do Cursor,
 * terminal desconhecido, regente em `--bg` e janela não achada imprimem o comando, como hoje. A aba nasce SÓ na janela da sessão `ITERM_SESSION_ID` da regente,
 * nunca na janela da frente. 1 tentativa por pedido, com prazo; vencido, imprime e não repete. Fechar a aba não encerra a sessão: nada aqui grava estado.
 */

/** Terminais com medição de que a aba abre na janela certa. Só o iTerm, até a MA-1 e a E3. */
export const TERMINAIS_MEDIDOS = Object.freeze({ iterm: true, 'terminal-app': false, vscode: false, cursor: false, desconhecido: false });

export const PRAZO_ABA_MS = 5000;

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;
const UUID_RE = /^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$/;
const AVISO = 'não deu para mirar a janela da regente: rode o comando num terminal';

/** O terminal da regente pelo ambiente, e a janela dele quando é o iTerm (o UUID depois dos dois pontos de `ITERM_SESSION_ID`, ou `null` se não se lê). */
export function terminalDaRegente({ env }) {
  const prog = typeof env?.TERM_PROGRAM === 'string' ? env.TERM_PROGRAM : '';
  if (prog === 'iTerm.app') {
    const bruto = typeof env.ITERM_SESSION_ID === 'string' ? env.ITERM_SESSION_ID : '';
    const uuid = bruto.includes(':') ? bruto.slice(bruto.indexOf(':') + 1) : '';
    return { terminal: 'iterm', janela: UUID_RE.test(uuid) ? uuid : null };
  }
  if (prog === 'Apple_Terminal') return { terminal: 'terminal-app', janela: null };
  if (prog === 'vscode') return { terminal: typeof env.CURSOR_TRACE_ID === 'string' ? 'cursor' : 'vscode', janela: null };
  return { terminal: 'desconhecido', janela: null };
}

/** `claude attach <id>`, ou `null` se o id não tem a forma de um id de sessão. */
export function comandoAttach(id) {
  return typeof id === 'string' && ID_RE.test(id) ? `claude attach ${id}` : null;
}

/** O AppleScript: percorre as janelas do iTerm, acha a sessão pelo UUID e abre a aba NA janela dela; não achando, devolve o motivo (nunca outra janela). `uuid` e `comando` já foram conferidos. */
function scriptDaAba(uuid, comando) {
  return [
    'tell application "iTerm2"',
    '  repeat with w in windows',
    '    repeat with t in tabs of w',
    '      repeat with s in sessions of t',
    `        if (unique id of s) is "${uuid}" then`,
    `          tell w to create tab with default profile command "${comando}"`,
    '          return "ok"',
    '        end if',
    '      end repeat',
    '    end repeat',
    '  end repeat',
    '  return "janela_nao_achada"',
    'end tell',
  ].join('\n');
}

/**
 * `{ aba, comando, aviso? }`. `aba: true` só quando o iTerm respondeu `ok` no prazo; em qualquer outra coisa (terminal sem medição, `--bg`, janela não achada,
 * rc de erro, prazo vencido, `rodar` que lança) `aba: false`, o comando fica para quem chama imprimir e `aviso` diz que não deu para mirar a janela.
 * `id` fora da forma: `comando: null` e nada é chamado.
 */
export async function mostrarSessao({ env, bg = false, id, rodar, prazoMs = PRAZO_ABA_MS }) {
  const comando = comandoAttach(id);
  if (comando === null) return { aba: false, comando: null, aviso: 'o id da sessão não tem a forma esperada: nada foi aberto' };
  const sem = { aba: false, comando, aviso: AVISO };
  if (bg) return sem;
  const { terminal, janela } = terminalDaRegente({ env });
  if (TERMINAIS_MEDIDOS[terminal] !== true || janela === null) return sem;
  let timer;
  try {
    const corrida = await Promise.race([
      rodar('osascript', ['-e', scriptDaAba(janela, comando)], { timeoutMs: prazoMs }),
      new Promise((ok) => { timer = setTimeout(() => ok(null), prazoMs); }),
    ]);
    if (corrida !== null && corrida.rc === 0 && String(corrida.stdout).trim() === 'ok') return { aba: true, comando };
  } catch { /* qualquer falha imprime o comando */ } finally { clearTimeout(timer); }
  return sem;
}
