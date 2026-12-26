/**
 * GM-27 T38 (REQ-DNO-1): a única leitura de `claude agents --json --all`, UMA por conta, com prazo de 2 s.
 * Devolve `{ conta, ok, sessoes }` por conta e NÃO descarta entrada sem `id`: sessão de terminal não tem `id` (M, S1 e S3). Casa por `pid` ou `sessionId`.
 * Quem precisa do `id` (abrir, fechar, nome) filtra por ele na hora de usar; aqui nada some. Conta ilegível é `ok: false`, nunca lista vazia.
 * `rodar(cmd, args, { cwd, env, timeoutMs })` devolve `{ rc, stdout, stderr }` e nunca rejeita (a de `loop-vaga.mjs`).
 */

export const PRAZO_AGENTES_MS = 2000;

/** O stderr que `rodarProcesso` monta quando o spawn falha por falta do executável: a mensagem do `error`, inteira e só ela. */
const SPAWN_ENOENT_RE = /^spawn \S+ ENOENT$/;

const ehObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

/** A entrada serve se é objeto e o `pid`, quando vem, é inteiro positivo: `pid: "123"` não é lido como parada. */
const legivel = (e) => ehObj(e) && (e.pid === undefined || e.pid === null || (Number.isInteger(e.pid) && e.pid > 0));

/** A entrada do `claude agents` em forma fixa: `id` só se vier texto, `pid` só se for inteiro positivo, o resto vazio. */
function normalizar(e) {
  return {
    ...(typeof e.id === 'string' ? { id: e.id } : {}),
    name: typeof e.name === 'string' ? e.name : '',
    cwd: typeof e.cwd === 'string' ? e.cwd : '',
    state: typeof e.state === 'string' ? e.state : '',
    // GM-34 T5: `status` (idle, busy, waiting) é outro campo que `state`; só vem quando o `claude agents` o dá em texto.
    ...(typeof e.status === 'string' ? { status: e.status } : {}),
    ...(Number.isInteger(e.pid) && e.pid > 0 ? { pid: e.pid } : {}),
    ...(typeof e.sessionId === 'string' ? { sessionId: e.sessionId } : {}),
  };
}

/**
 * Lê as sessões de UMA conta. `ok: false` (com `motivo`: `ausente` se o `claude` não está no PATH, `rc` se saiu com erro ou estourou o prazo, `forma`, `entradas`) se o comando saiu com erro, estourou o prazo, a saída não é uma lista, ou a lista não vazia não tem nenhuma entrada legível.
 * `descartadas` conta as entradas que não se leem (não é objeto, ou `pid` fora da forma): quem decide por "nenhuma sessão" olha o número.
 */
export async function lerConta({ rodar, conta, cwd, env, prazoMs = PRAZO_AGENTES_MS }) {
  const r = await rodar('claude', ['agents', '--json', '--all'], { cwd, env, timeoutMs: prazoMs });
  // `rodarProcesso` devolve rc -1 tanto no prazo vencido (SIGKILL) quanto no `error` do spawn: só o stderr do spawn (`spawn claude ENOENT`, sozinho) diz que o `claude` não está no PATH
  if (r.rc !== 0) return { conta, ok: false, motivo: r.rc === -1 && SPAWN_ENOENT_RE.test(String(r.stderr ?? '')) ? 'ausente' : 'rc', sessoes: [] };
  let lista;
  try { lista = JSON.parse(r.stdout); } catch { lista = null; }
  if (!Array.isArray(lista)) return { conta, ok: false, motivo: 'forma', sessoes: [] };
  const lidas = lista.filter(legivel);
  const descartadas = lista.length - lidas.length;
  if (lista.length > 0 && lidas.length === 0) return { conta, ok: false, motivo: 'entradas', sessoes: [], descartadas };
  return { conta, ok: true, sessoes: lidas.map(normalizar), descartadas };
}

/** Uma leitura por conta (`contas`: `[{ conta, cwd, env }]`), em série, na ordem dada. */
export async function lerContas({ rodar, contas, prazoMs = PRAZO_AGENTES_MS }) {
  const out = [];
  for (const c of contas) out.push(await lerConta({ rodar, conta: c.conta, cwd: c.cwd, env: c.env, prazoMs }));
  return out;
}

/** Viva = tem `pid`. */
export const viva = (s) => typeof s.pid === 'number';

/** Casa por `pid` OU `sessionId`; `id` não conta. Devolve as entradas de todas as contas lidas que casam. */
export function casar(leituras, { pid, sessionId } = {}) {
  const achadas = [];
  for (const l of leituras) {
    for (const s of l.sessoes) {
      if ((pid !== undefined && s.pid === pid) || (sessionId !== undefined && s.sessionId === sessionId)) achadas.push({ ...s, conta: l.conta });
    }
  }
  return achadas;
}
