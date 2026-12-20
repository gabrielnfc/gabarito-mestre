// GM-27 T38 (REQ-DNO-1): `lib/agentes.mjs`, a única leitura de `claude agents --json --all`, 1 por conta, com prazo de 2 s.
// SESSÃO REAL NUNCA: `rodar` é injetado; nenhum `claude` roda aqui.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const GATES = join(dirname(fileURLToPath(import.meta.url)), '..');
const { PRAZO_AGENTES_MS, casar, lerConta, lerContas, viva } = await import(pathToFileURL(join(GATES, 'lib/agentes.mjs')).href);
const { contasConhecidas } = await import(pathToFileURL(join(GATES, 'scripts/loop-vaga.mjs')).href);
const V = await import(pathToFileURL(join(GATES, 'dist/vaga.js')).href);

/** `rodar` falso: responde por conta (pelo `CLAUDE_CONFIG_DIR` do env) e guarda cada chamada. */
function rodarFalso(porConta) {
  const chamadas = [];
  const rodar = async (cmd, args, opcoes) => {
    chamadas.push({ cmd, args, ...opcoes });
    const r = porConta[opcoes.env?.CLAUDE_CONFIG_DIR];
    return typeof r === 'function' ? r() : r;
  };
  return { rodar, chamadas };
}
const ok = (lista) => ({ rc: 0, stdout: JSON.stringify(lista), stderr: '' });
const SEM_ID = { pid: 11, sessionId: 'sess-terminal', name: 'terminal', cwd: '/x/clone', state: 'idle' };
const COM_ID = { id: 'abc12345', pid: 22, sessionId: 'sess-bg', name: 'GM-1 x', cwd: '/x/outro', state: 'done' };

test('sessao-sem-id-aparece: a entrada de terminal, sem id, fica na lista e casa por pid ou por sessionId', async () => {
  const { rodar } = rodarFalso({ '/c1': ok([SEM_ID, COM_ID, null, 5, 'x', [], { id: 7, pid: 33, sessionId: 'id-numerico' }]) });
  const l = await lerConta({ rodar, conta: '/c1', cwd: '/x', env: { CLAUDE_CONFIG_DIR: '/c1' } });
  assert.equal(l.ok, true);
  assert.equal(l.sessoes.length, 3, 'as 3 entradas que são objeto ficam: a sem id, a com id e a de id que não é texto');
  assert.equal('id' in l.sessoes[0], false, 'sem id, sem chave id');
  assert.deepEqual(l.sessoes[0], { name: 'terminal', cwd: '/x/clone', state: 'idle', pid: 11, sessionId: 'sess-terminal' });
  assert.equal('id' in l.sessoes[2], false, 'id que não é texto não vira id');
  assert.equal(l.sessoes[1].id, 'abc12345');
  // casa por pid
  assert.deepEqual(casar([l], { pid: 11 }).map((s) => s.sessionId), ['sess-terminal']);
  // casa por sessionId
  assert.deepEqual(casar([l], { sessionId: 'sess-terminal' }).map((s) => s.pid), [11]);
  assert.deepEqual(casar([l], { sessionId: 'sess-bg' }).map((s) => s.id), ['abc12345']);
  // `id` não é chave de casamento, pid e sessionId de outra entrada não casam, e sem critério nada casa
  assert.deepEqual(casar([l], { pid: 999, sessionId: 'nenhuma' }), []);
  assert.deepEqual(casar([l], {}), []);
  assert.deepEqual(casar([l], { pid: 11 }).map((s) => s.conta), ['/c1'], 'o casamento diz a conta');
  assert.equal(viva(l.sessoes[0]), true);
  assert.equal(viva({ name: 'parada' }), false);
});

test('conta-ilegivel-e-dita: erro, prazo, texto e forma errada dão ok false por conta, nunca lista vazia; lista vazia de verdade é ok true', async () => {
  const { rodar, chamadas } = rodarFalso({
    '/boa': ok([COM_ID]), '/rc1': { rc: 1, stdout: '', stderr: 'erro' }, '/prazo': { rc: -1, stdout: '', stderr: '' },
    '/lixo': { rc: 0, stdout: 'não é json', stderr: '' }, '/objeto': { rc: 0, stdout: '{"a":1}', stderr: '' }, '/vazia': ok([]),
  });
  const contas = ['/boa', '/rc1', '/prazo', '/lixo', '/objeto', '/vazia'].map((conta) => ({ conta, cwd: `/raiz${conta}`, env: { CLAUDE_CONFIG_DIR: conta } }));
  const ls = await lerContas({ rodar, contas });
  assert.deepEqual(ls.map((l) => [l.conta, l.ok]), [['/boa', true], ['/rc1', false], ['/prazo', false], ['/lixo', false], ['/objeto', false], ['/vazia', true]]);
  assert.deepEqual(ls.filter((l) => !l.ok).map((l) => [l.conta, l.motivo, l.sessoes]), [['/rc1', 'rc', []], ['/prazo', 'rc', []], ['/lixo', 'forma', []], ['/objeto', 'forma', []]]);
  assert.deepEqual(ls[5].sessoes, [], 'lista vazia lida é ok: true');
  // ilegível nunca casa
  assert.deepEqual(casar(ls.filter((l) => l.conta !== '/boa'), { pid: 22 }), []);
  assert.equal(casar(ls, { pid: 22 }).length, 1);
});

test('uma-leitura-por-conta: 1 chamada por conta, com o prazo de 2 s, a pasta e o ambiente da conta', async () => {
  assert.equal(PRAZO_AGENTES_MS, 2000);
  const { rodar, chamadas } = rodarFalso({ '/c1': ok([]), '/c2': ok([]), '/c3': ok([]) });
  await lerContas({ rodar, contas: ['/c1', '/c2', '/c3'].map((conta) => ({ conta, cwd: `/raiz${conta}`, env: { CLAUDE_CONFIG_DIR: conta } })) });
  assert.equal(chamadas.length, 3);
  for (const [i, c] of chamadas.entries()) {
    const conta = `/c${i + 1}`;
    assert.deepEqual([c.cmd, c.args, c.timeoutMs, c.cwd, c.env.CLAUDE_CONFIG_DIR], ['claude', ['agents', '--json', '--all'], 2000, `/raiz${conta}`, conta]);
  }
  const { rodar: r2, chamadas: c2 } = rodarFalso({ '/c1': ok([]) });
  await lerConta({ rodar: r2, conta: '/c1', cwd: '/x', env: { CLAUDE_CONFIG_DIR: '/c1' }, prazoMs: 500 });
  assert.equal(c2[0].timeoutMs, 500, 'o prazo pode ser trocado por quem chama');
});

test('contas-conhecidas: a da sessão e a de cada vaga registrada, sem repetir (pelo caminho real)', () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'gm27-t38-')));
  const estado = join(base, 'estado');
  const sessao = join(base, 'conta-sessao');
  const outra = join(base, 'conta-outra');
  const apelido = join(base, 'atalho');
  for (const d of [estado, sessao, outra]) mkdirSync(d, { recursive: true });
  symlinkSync(sessao, apelido);
  const reg = (nome, conta, raiz) => V.criarExclusivo(V.arqRegistro(estado, nome), { apelido: nome, raiz, conta, recursos: [], mcp: null, em: 1 });
  assert.equal(reg('vaga-a', outra, '/x/clone-a'), true);
  assert.equal(reg('vaga-b', apelido, '/x/clone-b'), true, 'a mesma conta da sessão, por um atalho');
  assert.equal(reg('vaga-c', outra, '/x/clone-c'), true, 'a mesma conta da vaga a');
  const deps = { env: { GABARITO_ESTADO_DIR: estado, CLAUDE_CONFIG_DIR: sessao }, c: { raiz: '/x/regente' } };
  assert.deepEqual(contasConhecidas(deps).map((c) => [c.conta, c.raiz]), [[sessao, '/x/regente'], [outra, '/x/clone-a']]);
  // sem vaga registrada: só a da sessão; registro ilegível não derruba
  writeFileSync(V.arqRegistro(estado, 'vaga-d'), 'não é json');
  assert.equal(contasConhecidas(deps).length, 2);
  assert.deepEqual(contasConhecidas({ env: { GABARITO_ESTADO_DIR: join(base, 'nao-existe'), CLAUDE_CONFIG_DIR: sessao }, c: { raiz: '/x/regente' } }).map((c) => c.conta), [sessao]);
});
