/**
 * `projetoDoRepo`: a data do último commit do `plano.json` só serve para escolher entre versões DIFERENTES do mesmo plano. Com a mesma versão em toda
 * worktree, nenhuma consulta ao git: eram entregas × worktrees processos por leitura (102 medidos em 2026-12-20), e o painel passava dos 5 s do mod.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { projetoDoRepo } from '../scripts/painel.mjs';

const plano = (id, n) => JSON.stringify({
  entrega: id, spec: 'docs/spec.md',
  tasks: Array.from({ length: n }, (_, i) => ({ id: `T${i + 1}`, titulo: `t${i + 1}`, deps: [], arquivos: [`a${i + 1}.js`] })),
});

/** `arvores`: lista de `{ <id>: texto do plano.json }`; a 1ª é a atual. `datas`: `<índice>/<id>` ⇒ ms (ausente ⇒ `null`). */
function ler(arvores, datas = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'painel datas ')));
  const dirs = arvores.map((planos, i) => {
    const d = join(base, `wt${i}`);
    mkdirSync(d);
    for (const [id, texto] of Object.entries(planos)) {
      mkdirSync(join(d, '.harness', 'entregas', id), { recursive: true });
      writeFileSync(join(d, '.harness', 'entregas', id, 'plano.json'), texto);
    }
    return d;
  });
  const consultas = [];
  const projeto = projetoDoRepo({
    atual: dirs[0], cfg: {}, idPadrao: '^GM-\\d+$', agoraMs: Date.UTC(2026, 11, 20), fuso: 'America/Sao_Paulo',
    deps: {
      worktreeList: () => ({ ok: true, saida: dirs.map((d, i) => `worktree ${d}\nHEAD ${'a'.repeat(40)}\nbranch refs/heads/b${i}\n`).join('\n') }),
      commitMs: (caminho, rel) => {
        const chave = `${dirs.indexOf(caminho)}/${rel.split('/')[2]}`;
        consultas.push(chave);
        return datas[chave] ?? null;
      },
    },
  });
  const total = (id) => projeto.linhas.find((l) => l.id === id)?.tasks?.total;
  return { consultas, total, linhas: projeto.linhas };
}

describe('painel: data do plano só quando as versões diferem', () => {
  test('planos-iguais-nao-consultam-o-git: 3 entregas em 3 árvores, mesma versão ⇒ 0 consultas e as tasks aparecem', () => {
    const mesma = { 'GM-1': plano('GM-1', 1), 'GM-2': plano('GM-2', 2), 'GM-3': plano('GM-3', 3) };
    const r = ler([mesma, mesma, mesma]);
    assert.deepEqual(r.consultas, []);
    assert.deepEqual(['GM-1', 'GM-2', 'GM-3'].map(r.total), [1, 2, 3], JSON.stringify(r.linhas.map((l) => l.motivo)));
  });

  test('plano-numa-arvore-so-nao-consulta: sem outra versão não há escolha', () => {
    const r = ler([{}, { 'GM-1': plano('GM-1', 2) }]);
    assert.deepEqual(r.consultas, []);
    assert.equal(r.total('GM-1'), 2);
  });

  test('versoes-diferentes-consultam-e-a-mais-nova-vence: só a entrega divergente, em todas as árvores que a têm', () => {
    const r = ler([
      { 'GM-1': plano('GM-1', 1), 'GM-2': plano('GM-2', 2) },
      { 'GM-1': plano('GM-1', 3), 'GM-2': plano('GM-2', 2) },
      { 'GM-1': plano('GM-1', 1) },
    ], { '0/GM-1': 1000, '1/GM-1': 2000, '2/GM-1': 1000 });
    assert.deepEqual(r.consultas.sort(), ['0/GM-1', '1/GM-1', '2/GM-1']);
    assert.equal(r.total('GM-1'), 3);
    assert.equal(r.total('GM-2'), 2);
  });

  test('versao-diferente-sem-data-fica-com-a-atual: alguma árvore sem commit do plano ⇒ a da árvore atual', () => {
    const r = ler([{ 'GM-1': plano('GM-1', 1) }, { 'GM-1': plano('GM-1', 3) }], { '1/GM-1': 2000 });
    assert.equal(r.total('GM-1'), 1);
  });
});
