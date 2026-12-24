/**
 * Pausa do loop (GM-32 T16, REQ-GRD-3): o que o CLI `scripts/pausa.mjs` e o hook `scripts/pausa-dono.mjs` fazem com `.harness/PAUSAR`.
 *
 * O LEITOR do arquivo (`lerPausa`, `autorDaPausa`) mora em `src/guarda.ts`, porque a guarda roda de `dist/` e dois testes copiam só o `dist`
 * (`autonomia-processo`, `guarda-adaptador-excecao`); este módulo o reexporta. A existência do arquivo continua bastando para pausar: a 2.7.2 o lê como pausa.
 *
 * O arquivo é JSON `{autor, motivo, em}`. `orquestrador` só sai do CLI; `dono` só do mod e do hook de prompt humano. Ausência de autor, arquivo ilegível,
 * link, diretório, grande demais ou no formato antigo é do dono (nunca se desfaz pelo CLI). Escrita e retirada se confirmam relendo: o `rc` não decide.
 */
import { lstatSync, mkdirSync, unlinkSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { autorDaPausa, existePausar, lerPausa, raizesDePausa, raizPorFs, raizPrincipal } from '../dist/guarda.js';

export { autorDaPausa, existePausar, lerPausa, raizesDePausa };

export const MOTIVO_MAX = 300;

/** Motivo de uma linha, não vazio, até 300 caracteres (a forma de `pausa.declarada`). */
export const motivoValido = (m) => typeof m === 'string' && m.trim() !== '' && m.length <= MOTIVO_MAX && !/[\r\n\u0085\u2028\u2029]/.test(m);

/** O que a guarda vê daqui: as mesmas raízes e a mesma leitura. `raizes` vazio = fora de repositório. */
export function estadoDaPausa(cwd, projeto = process.env.CLAUDE_PROJECT_DIR) {
  const raizCwd = raizPorFs(cwd);
  const raizSessao = raizPorFs(projeto) ?? raizCwd;
  const { raizes, ilegivel } = raizesDePausa(raizSessao, raizCwd);
  const existentes = raizes.filter(existePausar);
  const principal = raizSessao === null ? null : raizPrincipal(raizSessao);
  const alvo = ilegivel || raizSessao === null ? null : (typeof principal === 'string' ? principal : raizSessao);
  return { raizSessao, raizCwd, raizes, ilegivel, existentes, alvo, autor: autorDaPausa({ raizes, ilegivel }) };
}

/** Cria `.harness/PAUSAR` em `alvo` só se ele não existe (`wx`): o que apareceu no meio do caminho não é trocado. `criado: false` = já havia algo. */
export function criarPausa(alvo, { autor, motivo, agora = () => new Date().toISOString() }) {
  mkdirSync(join(alvo, '.harness'), { recursive: true });
  try {
    writeFileSync(join(alvo, '.harness', 'PAUSAR'), `${JSON.stringify({ autor, motivo, em: agora() })}\n`, { flag: 'wx' });
    return { criado: true };
  } catch (e) {
    if (e.code === 'EEXIST') return { criado: false };
    throw e;
  }
}

/** Troca o arquivo da pausa do orquestrador pelo do dono (só o hook e o mod fazem isso). O link ou o diretório não se troca. */
export function trocarPorPausaDoDono(raiz, { motivo, agora = () => new Date().toISOString() }) {
  const caminho = join(raiz, '.harness', 'PAUSAR');
  if (!lstatSync(caminho).isFile()) return false;
  writeFileSync(caminho, `${JSON.stringify({ autor: 'dono', motivo, em: agora() })}\n`);
  return true;
}

/** Remove o arquivo da pausa de cada raiz. Devolve as raízes em que a remoção lançou. */
export function removerPausas(raizes) {
  const falhas = [];
  for (const r of raizes) {
    try { unlinkSync(join(r, '.harness', 'PAUSAR')); } catch (e) { if (e.code !== 'ENOENT') falhas.push(r); }
  }
  return falhas;
}

/**
 * Registra no diário da entrega: `{tipo, dados}` na sessão dada. Só em pasta de entrega que já existe (nunca cria a de uma entrega errada).
 * `{ok: false, motivo}` quando não gravou; quem chama avisa, a pausa já vale.
 */
export async function registrarNoDiario(cwd, { entrega, sessao, tipo, dados }) {
  try {
    const { contexto } = await import('../scripts/loop.mjs');
    const c = contexto(cwd, { entrega, sessao });
    try { readdirSync(c.dirEntrega); } catch { return { ok: false, motivo: `a entrega ${c.entrega} não tem pasta em .harness/entregas` }; }
    const { append } = await import('../dist/diario.js');
    const { execFileSync } = await import('node:child_process');
    let autor = 'desconhecido';
    try { autor = execFileSync('git', ['config', 'user.email'], { cwd: c.raiz, encoding: 'utf8', timeout: 3000 }).trim() || autor; } catch { /* sem user.email */ }
    const r = append(c.dirEntrega, c.sessao, { ts: new Date().toISOString(), autor, sessao: c.sessao, agente: 'orquestrador', tipo, dados });
    return r.ok && r.gravado === 'evento' ? { ok: true } : { ok: false, motivo: r.ok ? 'recusado pelo diário' : r.erro };
  } catch (e) {
    return { ok: false, motivo: e instanceof Error ? e.message : String(e) };
  }
}
