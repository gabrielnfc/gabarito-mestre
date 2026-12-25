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
  assert.equal(l.descartadas, 4, 'null, 5, "x" e [] não são entrada: a lista diz quantas saíram');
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

test('agentes-leva-status: lerConta devolve `status` (idle, busy, waiting) quando vem texto, em campo à parte de `state`, e omite a chave quando não vem ou não é texto', async () => {
  const { rodar } = rodarFalso({ '/c1': ok([{ ...SEM_ID, status: 'busy' }, { ...COM_ID, status: 'idle' },{ pid: 33, name: 'a', cwd: '/x', state: 'waiting', status: 'waiting' }, { pid: 44, name: 'b', cwd: '/x', state: 'idle' }, { pid: 55, name: 'c', cwd: '/x', status: 7 }, { pid: 66, name: 'd', cwd: '/x', status: null }]) });
  const l = await lerConta({ rodar, conta: '/c1', cwd: '/x', env: { CLAUDE_CONFIG_DIR: '/c1' } });
  assert.deepEqual(l.sessoes.map((s) => [s.pid, s.state, 'status' in s ? s.status : '(sem)']), [[11, 'idle', 'busy'], [22, 'done', 'idle'], [33, 'waiting', 'waiting'], [44, 'idle', '(sem)'], [55, '', '(sem)'], [66, '', '(sem)']]);
  assert.equal('status' in l.sessoes[3], false, 'sem texto a chave não existe (a forma de hoje não muda)');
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

test('claude-ausente-e-dito: o spawn que falha por ENOENT é `ausente`; prazo vencido (rc -1 sem texto de spawn), rc ≠ 0 e texto de spawn fora de rc -1 seguem `rc` (T42)', async () => {
  const { rodar } = rodarFalso({
    '/ausente': { rc: -1, stdout: '', stderr: 'spawn claude ENOENT' }, '/prazo': { rc: -1, stdout: '', stderr: '' },
    '/prazo-com-texto': { rc: -1, stdout: '', stderr: 'carregando... spawn claude ENOENT' }, '/rc1': { rc: 1, stdout: '', stderr: 'spawn claude ENOENT' },
  });
  const ls = await lerContas({ rodar, contas: ['/ausente', '/prazo', '/prazo-com-texto', '/rc1'].map((conta) => ({ conta, cwd: '/x', env: { CLAUDE_CONFIG_DIR: conta } })) });
  assert.deepEqual(ls.map((l) => [l.conta, l.ok, l.motivo, l.sessoes]), [['/ausente', false, 'ausente', []], ['/prazo', false, 'rc', []], ['/prazo-com-texto', false, 'rc', []], ['/rc1', false, 'rc', []]]);
});

test('claude-ausente-spawn-real: com o PATH sem `claude`, o `rodarProcesso` de verdade devolve rc -1 e a leitura diz `ausente`; com um `claude` lento, o prazo vencido diz `rc` (nunca `ausente`)', async () => {
  const { rodarProcesso } = await import(pathToFileURL(join(GATES, 'scripts/loop-vaga.mjs')).href);
  const vazia = mkdtempSync(join(tmpdir(), 'gm32-t42-vazia-'));
  const sem = await lerConta({ rodar: rodarProcesso, conta: '/c', cwd: vazia, env: { PATH: vazia } });
  assert.deepEqual([sem.ok, sem.motivo, sem.sessoes], [false, 'ausente', []]);
  const lento = mkdtempSync(join(tmpdir(), 'gm32-t42-lento-'));
  writeFileSync(join(lento, 'claude'), `#!${process.execPath}\nsetTimeout(() => {}, 30000);\n`, { mode: 0o755 });
  const t0 = Date.now();
  const l = await lerConta({ rodar: rodarProcesso, conta: '/c', cwd: lento, env: { PATH: lento }, prazoMs: 300 });
  assert.deepEqual([l.ok, l.motivo], [false, 'rc']);
  assert.ok(Date.now() - t0 < 10000, 'o prazo corta o processo');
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

test('entrada-torta-e-dita: entrada que não é objeto ou com pid fora da forma é contada em `descartadas`; lista não vazia sem nenhuma legível é ok false', async () => {
  const { rodar } = rodarFalso({
    '/misto': ok([SEM_ID, null, 5, 'x']), '/pidtexto': ok([COM_ID, { ...SEM_ID, pid: '123' }]), '/pidzero': ok([{ ...SEM_ID, pid: 0 }, { ...SEM_ID, pid: -4 }, { ...SEM_ID, pid: 1.5 }]),
    '/so-tortas': ok([null, 5, 'x']), '/vazia': ok([]), '/limpa': ok([SEM_ID, COM_ID]),
  });
  const ls = await lerContas({ rodar, contas: ['/misto', '/pidtexto', '/pidzero', '/so-tortas', '/vazia', '/limpa'].map((conta) => ({ conta, cwd: '/x', env: { CLAUDE_CONFIG_DIR: conta } })) });
  const por = Object.fromEntries(ls.map((l) => [l.conta, l]));
  assert.deepEqual([por['/misto'].ok, por['/misto'].descartadas, por['/misto'].sessoes.length], [true, 3, 1]);
  assert.deepEqual([por['/pidtexto'].ok, por['/pidtexto'].descartadas, por['/pidtexto'].sessoes.map((x) => x.id)], [true, 1, ['abc12345']], 'pid "123" não vira sessão parada: sai da lista e é contado');
  assert.deepEqual([por['/pidzero'].ok, por['/pidzero'].motivo, por['/pidzero'].descartadas], [false, 'entradas', 3], 'pid 0, negativo e fracionário também não se leem');
  assert.deepEqual([por['/so-tortas'].ok, por['/so-tortas'].motivo, por['/so-tortas'].sessoes], [false, 'entradas', []], 'lista com entrada e nenhuma legível nunca vira "nenhuma sessão"');
  assert.deepEqual([por['/vazia'].ok, por['/vazia'].descartadas], [true, 0], 'lista vazia de verdade segue ok');
  assert.deepEqual([por['/limpa'].ok, por['/limpa'].descartadas], [true, 0]);
});

function ambienteDeContas() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'gm27-t38-')));
  const estado = join(base, 'estado');
  const sessao = join(base, 'conta-sessao');
  const outra = join(base, 'conta-outra');
  const apelido = join(base, 'atalho');
  for (const d of [estado, sessao, outra]) mkdirSync(d, { recursive: true });
  symlinkSync(sessao, apelido);
  const reg = (nome, conta, raiz) => V.criarExclusivo(V.arqRegistro(estado, nome), { apelido: nome, raiz, conta, recursos: [], mcp: null, em: 1 });
  const deps = { env: { GABARITO_ESTADO_DIR: estado, CLAUDE_CONFIG_DIR: sessao }, c: { raiz: '/x/regente' } };
  return { base, estado, sessao, outra, apelido, reg, deps };
}

test('contas-conhecidas: a da sessão e a de cada vaga registrada, sem repetir (pelo caminho real)', () => {
  const { base, estado, sessao, outra, apelido, reg, deps } = ambienteDeContas();
  assert.equal(reg('vaga-a', outra, '/x/clone-a'), true);
  assert.equal(reg('vaga-b', apelido, '/x/clone-b'), true, 'a mesma conta da sessão, por um atalho');
  assert.equal(reg('vaga-c', outra, '/x/clone-c'), true, 'a mesma conta da vaga a');
  const r = contasConhecidas(deps);
  assert.deepEqual(r.contas.map((c) => [c.conta, c.raiz]), [[sessao, '/x/regente'], [outra, '/x/clone-a']]);
  assert.deepEqual(r.ilegiveis, [], 'todas se leram');
  // sem vaga registrada, ou sem a pasta de estado: só a da sessão, e a lista está completa
  const semPasta = contasConhecidas({ env: { GABARITO_ESTADO_DIR: join(base, 'nao-existe'), CLAUDE_CONFIG_DIR: sessao }, c: { raiz: '/x/regente' } });
  assert.deepEqual(semPasta.contas.map((c) => c.conta), [sessao]);
  assert.deepEqual(semPasta.ilegiveis, []);
  void estado;
});

test('conta-ilegivel-e-dita (vaga registrada): registro torto, sem conta ou sem raiz aparece em `ilegiveis`, nunca some; pasta de estado que não se lista também', () => {
  const { base, estado, sessao, outra, reg, deps } = ambienteDeContas();
  assert.equal(reg('vaga-boa', outra, '/x/clone-a'), true);
  writeFileSync(V.arqRegistro(estado, 'vaga-json'), 'não é json');
  assert.equal(V.criarExclusivo(V.arqRegistro(estado, 'vaga-semconta'), { apelido: 'vaga-semconta', raiz: '/x/c', recursos: [], mcp: null, em: 1 }), true);
  assert.equal(V.criarExclusivo(V.arqRegistro(estado, 'vaga-contarel'), { apelido: 'vaga-contarel', raiz: '/x/c', conta: 'relativa', recursos: [], mcp: null, em: 1 }), true);
  assert.equal(V.criarExclusivo(V.arqRegistro(estado, 'vaga-semraiz'), { apelido: 'vaga-semraiz', conta: outra, recursos: [], mcp: null, em: 1 }), true);
  assert.equal(V.criarExclusivo(V.arqRegistro(estado, 'vaga-nula'), null), true);
  const r = contasConhecidas(deps);
  assert.deepEqual(r.contas.map((c) => c.conta), [sessao, outra], 'a boa e a da sessão seguem na lista');
  assert.deepEqual(r.ilegiveis.map((x) => [x.apelido, x.motivo]).sort(), [['vaga-contarel', 'registro'], ['vaga-json', 'registro'], ['vaga-nula', 'registro'], ['vaga-semconta', 'registro'], ['vaga-semraiz', 'registro']], 'cada registro que não se leu é dito, com o apelido');
  // a pasta de estado é um arquivo: não se lista, e isso é dito (diferente de não existir)
  const arquivo = join(base, 'estado-arquivo');
  writeFileSync(arquivo, 'x');
  const p = contasConhecidas({ env: { GABARITO_ESTADO_DIR: arquivo, CLAUDE_CONFIG_DIR: sessao }, c: { raiz: '/x/regente' } });
  assert.deepEqual(p.contas.map((c) => c.conta), [sessao]);
  assert.deepEqual(p.ilegiveis, [{ apelido: null, motivo: 'pasta' }]);
  // sem onde guardar estado (sem HOME nem GABARITO_ESTADO_DIR): também não se sabe quais vagas existem
  const sem = contasConhecidas({ env: { CLAUDE_CONFIG_DIR: sessao }, c: { raiz: '/x/regente' } });
  assert.deepEqual(sem.ilegiveis, [{ apelido: null, motivo: 'pasta' }]);
});
