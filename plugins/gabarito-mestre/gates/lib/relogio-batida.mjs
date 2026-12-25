/**
 * GM-34 T8 (REQ-REL-1): a batida do relógio, a hora da última volta de quem fala por uma entrega. Dono único do caminho e da leitura; só o cartão a lê, e nenhuma decisão do relógio depende dela.
 * Mora no checkout principal, ao lado das fichas (`scripts/relogio.mjs`): `.harness/contexto/relogio/<entrega>.batida.json` = `{em}`.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { raizPrincipal } from '../dist/guarda.js';

/** A pasta do relógio: a do checkout principal, também quando `raiz` é uma worktree. */
export function pastaDoRelogio(raiz) {
  const principal = raizPrincipal(raiz);
  return join(typeof principal === 'string' ? principal : raiz, '.harness', 'contexto', 'relogio');
}

export const arquivoDaBatida = (raiz, entrega) => join(pastaDoRelogio(raiz), `${entrega}.batida.json`);

/** `{estado: 'ok', ms}`, `{estado: 'ausente'}` (o relógio nunca correu aqui) ou `{estado: 'ilegivel'}`. Nunca lança. */
export function lerBatida(raiz, entrega) {
  try {
    const ms = Date.parse(JSON.parse(readFileSync(arquivoDaBatida(raiz, entrega), 'utf8')).em);
    return Number.isFinite(ms) ? { estado: 'ok', ms } : { estado: 'ilegivel' };
  } catch (e) {
    return { estado: e?.code === 'ENOENT' ? 'ausente' : 'ilegivel' };
  }
}

/** Troca a batida inteira de uma vez (temporário e `rename`): quem lê nunca a vê pela metade. */
export function gravarBatida(raiz, entrega, agoraMs) {
  const fim = arquivoDaBatida(raiz, entrega);
  mkdirSync(pastaDoRelogio(raiz), { recursive: true });
  const tmp = `${fim}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify({ em: new Date(agoraMs).toISOString() })}\n`);
  renameSync(tmp, fim);
}
