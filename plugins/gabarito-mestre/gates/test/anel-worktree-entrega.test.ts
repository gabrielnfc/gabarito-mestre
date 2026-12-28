/**
 * GM-37 T4 (REQ-PAR-1): o anel isenta SÓ o que a lista da guarda traz, no caminho de 2 níveis (`.harness/worktrees/<entrega>/<task>`).
 * MUTAÇÃO T4a: isentar pelo prefixo `.harness/worktrees/` em vez de pela lista ⇒ `anel-fora-da-lista-segue-no-anel` cai.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { anelDeCaminho } from '../src/aneis.ts';
import type { Contexto } from '../src/tipos.ts';

const base: Contexto = { branchAtual: null, refLinkado: null, remoteUrl: null, raiz: '/repo', pluginRoot: null };
const ctx = (isentas: string[]): Contexto => ({ ...base, ancora: '/repo', raizesDeAnel: ['/repo', ...isentas], raizesIsentas: isentas } as Contexto);

test('anel-worktree-de-2-niveis-na-lista-fica-isenta', () => {
  const c = ctx(['/repo/.harness/worktrees/GM-1/T1']);
  assert.equal(anelDeCaminho('/repo/.harness/worktrees/GM-1/T1/src/a.ts', c), null);
});

test('anel-fora-da-lista-segue-no-anel', () => {
  const c = ctx(['/repo/.harness/worktrees/GM-1/T1']);
  assert.equal(anelDeCaminho('/repo/.harness/worktrees/GM-1/T2/src/a.ts', c), 'integridade', 'outra task da mesma entrega, fora da lista');
  assert.equal(anelDeCaminho('/repo/.harness/worktrees/GM-2/T1/src/a.ts', c), 'integridade', 'mesma task de outra entrega');
  assert.equal(anelDeCaminho('/repo/.harness/worktrees/GM-1/T1/src/a.ts', ctx([])), 'integridade', 'lista vazia');
  assert.equal(anelDeCaminho('/repo/.harness/worktrees/GM-1/T10/src/a.ts', c), 'integridade', 'T10 não é filha de T1: a isenção casa a pasta inteira');
});
