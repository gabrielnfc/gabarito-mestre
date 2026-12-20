/**
 * GM-27 T38 (REQ-DNO-1): a única leitura de `claude agents --json --all`, UMA por conta, com prazo de 2 s.
 * Devolve `{ conta, ok, sessoes }` por conta e NÃO descarta entrada sem `id`: sessão de terminal não tem `id` (M, S1 e S3). Casa por `pid` ou `sessionId`.
 * Quem precisa do `id` (abrir, fechar, nome) filtra por ele na hora de usar; aqui nada some. Conta ilegível é `ok: false`, nunca lista vazia.
 * `rodar(cmd, args, { cwd, env, timeoutMs })` devolve `{ rc, stdout, stderr }` e nunca rejeita (a de `loop-vaga.mjs`).
 */

export const PRAZO_AGENTES_MS = 2000;

const ehObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

/** A entrada do `claude agents` em forma fixa: `id` só se vier texto, `pid` só se for inteiro positivo, o resto vazio. */
function normalizar(e) {
  return {
    ...(typeof e.id === 'string' ? { id: e.id } : {}),
    name: typeof e.name === 'string' ? e.name : '',
    cwd: typeof e.cwd === 'string' ? e.cwd : '',
    state: typeof e.state === 'string' ? e.state : '',
    ...(Number.isInteger(e.pid) && e.pid > 0 ? { pid: e.pid } : {}),
    ...(typeof e.sessionId === 'string' ? { sessionId: e.sessionId } : {}),
  };
}

/** Lê as sessões de UMA conta. `ok: false` (com `motivo`) se o comando saiu com erro, estourou o prazo ou a saída não é uma lista. */
export async function lerConta({ rodar, conta, cwd, env, prazoMs = PRAZO_AGENTES_MS }) {
  const r = await rodar('claude', ['agents', '--json', '--all'], { cwd, env, timeoutMs: prazoMs });
  if (r.rc !== 0) return { conta, ok: false, motivo: 'rc', sessoes: [] };
  let lista;
  try { lista = JSON.parse(r.stdout); } catch { lista = null; }
  if (!Array.isArray(lista)) return { conta, ok: false, motivo: 'forma', sessoes: [] };
  return { conta, ok: true, sessoes: lista.filter(ehObj).map(normalizar) };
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
