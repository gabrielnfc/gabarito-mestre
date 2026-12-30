// GM-27 T11 (REQ-GAT-1): recurso restaurado. Banco SÓ de mentira (arquivo em pasta temporária), processo SÓ de mentira (`sleep` aberto pelo teste, encerrado pelo pid).
// Nenhum teste toca a pasta de estado real: `GABARITO_ESTADO_DIR` aponta para uma pasta temporária em cada caso.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, symlinkSync, writeFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { aplicarMutacao, avaliar, rodarShell } from '../scripts/gate-task.mjs';
import { abrirMarca, arqMarca, euMesmo, impressao, prepararRecurso, projetoDe, retirarMarca, PRAZO_RESTAURO_S } from '../lib/restauro.mjs';
import { criarExclusivo, lerProcesso } from '../dist/vaga.js';
import { contexto, integrarComGate } from '../scripts/loop.mjs';
import { ambiente, planoDe } from './_loop-cli-helpers.mjs';

const g = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
const sha = (txt) => createHash('sha256').update(txt).digest('hex');
const tmp = (p) => mkdtempSync(join(tmpdir(), p));
const vivos = [];
after(() => { for (const p of vivos) { try { p.kill('SIGKILL'); } catch { /* já saiu */ } } });
const texto = (r) => r.relato.join('\n');
const conta = (n = 3) => `echo 'ℹ tests ${n}'; echo 'ℹ pass ${n}'; echo 'ℹ fail 0'`;

function repo() {
  const dir = tmp('restauro-repo-');
  g(dir, 'init', '-q', '-b', 'main');
  g(dir, 'config', 'user.email', 't@t');
  g(dir, 'config', 'user.name', 't');
  g(dir, 'config', 'commit.gpgsign', 'false');
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'src/a.txt'), 'ORIG\n');
  writeFileSync(join(dir, 'src/b.txt'), 'BORIG\n');
  g(dir, 'add', 'src');
  g(dir, 'commit', '-q', '-m', 'chore: base');
  const base = g(dir, 'rev-parse', 'HEAD').trim();
  g(dir, 'checkout', '-q', '-b', 'wt/GM-10-3');
  return { dir, base };
}
function commit(dir, arquivo, conteudo, msg = 'feat(GM-10): x') {
  mkdirSync(join(dir, arquivo, '..'), { recursive: true });
  writeFileSync(join(dir, arquivo), conteudo);
  g(dir, 'add', arquivo);
  g(dir, 'commit', '-q', '-m', msg);
}

/** Um projeto com banco de mentira: o teste da mutação suja o banco SÓ quando o arquivo está mutado; o restauro copia a semente de volta. */
function amb({ comando, conferir, entradas } = {}) {
  const { dir, base } = repo();
  const t = tmp('restauro-amb-');
  const estado = join(t, 'estado');
  const banco = join(t, 'banco.txt');
  const seed = join(t, 'seed.txt');
  const log = join(t, 'log.txt');
  writeFileSync(banco, 'LIMPO\n');
  writeFileSync(seed, 'LIMPO\n');
  writeFileSync(log, '');
  const restaura = typeof comando === 'function' ? comando({ log, seed, banco, t }) : comando ?? `echo restauro >> ${log}; cp ${seed} ${banco}`;
  const confere = conferir ?? `grep -q LIMPO ${banco}`;
  const cfg = { gates: { restaurar: entradas ?? [{ arquivo: 'src/*.txt', recurso: 'banco', comando: restaura, conferir: confere }] } };
  commit(dir, 'harness.config.json', JSON.stringify(cfg), 'chore(GM-10): config');
  commit(dir, 'src/c.txt', 'c\n');
  const teste = `echo teste >> ${log}; cat ${banco} >> ${log}; if grep -q MUT src/a.txt src/b.txt; then echo SUJO > ${banco}; fi; grep -q ORIG src/a.txt`;
  const mut = (extra = {}) => ({ nome: 'm1', arquivo: 'src/a.txt', de: 'ORIG', para: 'MUT', teste, ...extra });
  const env = { ...process.env, GABARITO_ESTADO_DIR: estado };
  const suite = { nome: 'ok', cmd: `echo suite >> ${log}; cat ${banco} >> ${log}; ${conta()}` };
  const gate = (extra = {}) => avaliar({ wt: dir, base, minMs: 0, env, mutacoes: [mut()], suites: [suite], ...extra });
  return {
    dir, base, t, estado, banco, seed, log, env, mut, gate, teste, suite, restaura, confere,
    banco_: () => readFileSync(banco, 'utf8'),
    log_: () => readFileSync(log, 'utf8'),
    marcas: () => (existsSync(join(estado, 'sujo')) ? readdirSync(join(estado, 'sujo')).filter((n) => !n.endsWith('.tmp')) : []),
    pasta: () => join(estado, 'sujo'),
    projeto: () => projetoDe(dir).projeto,
  };
}

/** Um processo vivo que não é o gate: devolve `{ pid, inicio, matar }`. */
function processoVivo() {
  const p = spawn('sleep', ['120'], { stdio: 'ignore' });
  vivos.push(p);
  // GM-37 T16 (REQ-GAT-5): leitura ilegível (o `ps` passou do corte de 1,5 s sob carga) é relida, por contagem (até 10), nunca por tempo; vivo e morto não são relidos
  let l = lerProcesso(p.pid);
  for (let i = 1; i < 10 && l.estado === 'ilegivel'; i++) l = lerProcesso(p.pid);
  assert.equal(l.estado, 'vivo');
  return { pid: p.pid, inicio: l.inicio, matar: () => new Promise((ok) => { p.once('exit', ok); p.kill('SIGKILL'); }) };
}

/** Marca válida de qualquer dono, gravada de forma exclusiva na pasta do ambiente. */
function gravarMarca(a, { projeto = a.projeto(), recurso = 'banco', pid, inicio, raiz = a.dir, arquivo = 'src/a.txt', conteudo = 'ORIG\n', comando, conferir, nome } = {}) {
  mkdirSync(a.pasta(), { recursive: true, mode: 0o700 });
  const marca = { projeto, recurso, comando: comando ?? `echo marca-comando >> ${a.log}`, ...(conferir === undefined ? {} : { conferir }), arquivo, raiz, sha256: sha(conteudo), pid, inicio, em: 1 };
  const arq = nome ?? join(a.pasta(), `${projeto}.${recurso.toLowerCase()}.json`);
  assert.equal(criarExclusivo(arq, marca), true);
  return { arq, marca };
}

describe('aplicarMutacao', () => {
  const arquivo = () => { const wt = tmp('aplicar-'); writeFileSync(join(wt, 'a.txt'), 'ORIG\n'); return wt; };
  const m = { nome: 'm', arquivo: 'a.txt', de: 'ORIG', para: 'MUT', teste: 'x' };
  const espiao = (resp) => { const chamadas = []; const rodar = async (nome, cmd) => { chamadas.push(nome); return typeof resp === 'function' ? resp(nome, cmd) : resp; }; return { chamadas, rodar }; };

  test('sem-basal-nao-aplica: sem basal o arquivo nem é lido e o teste não roda', async () => {
    const wt = arquivo();
    const antes = statSync(join(wt, 'a.txt')).mtimeMs;
    const { chamadas, rodar } = espiao({ rc: 1, ms: 5 });
    const r = await aplicarMutacao({ wt, m, rodar });
    assert.deepEqual(r, { resultado: 'basal_vermelho' });
    assert.equal(chamadas.length, 0);
    assert.equal(readFileSync(join(wt, 'a.txt'), 'utf8'), 'ORIG\n');
    assert.equal(statSync(join(wt, 'a.txt')).mtimeMs, antes);
  });

  test('basal-vermelho-nao-aplica: rc != 0, rc ausente, ms ausente, NaN ou negativo: o arquivo não chega a mudar (e o basal {rc:0} sem ms não vira morta)', async () => {
    for (const basal of [{ rc: 1, ms: 100 }, { rc: -1, ms: 100 }, { rc: 0 }, { rc: 0, ms: Number.NaN }, { rc: 0, ms: -1 }, { rc: '0', ms: 100 }, { ms: 100 }, null, 'x']) {
      const wt = arquivo();
      const antes = statSync(join(wt, 'a.txt')).mtimeMs;
      const { chamadas, rodar } = espiao({ rc: 1, ms: 5 });
      const r = await aplicarMutacao({ wt, m, basal, rodar });
      assert.deepEqual(r, { resultado: 'basal_vermelho' }, JSON.stringify(basal));
      assert.equal(chamadas.length, 0, JSON.stringify(basal));
      assert.equal(statSync(join(wt, 'a.txt')).mtimeMs, antes, `o arquivo não foi nem tocado: ${JSON.stringify(basal)}`);
    }
  });

  test('quatro-resultados: basal_vermelho, viva (rc 0), nao_provada (rc != 0 em < 25 % do basal) e morta (o resto); minMs vale no lugar do limiar', async () => {
    const basal = { rc: 0, ms: 1000 };
    const com = async (resp, extra = {}) => (await aplicarMutacao({ wt: arquivo(), m, basal, rodar: async () => resp, ...extra }));
    assert.equal((await com({ rc: 0, ms: 900 })).resultado, 'viva');
    assert.equal((await com({ rc: 1, ms: 249 })).resultado, 'nao_provada');
    assert.equal((await com({ rc: 1, ms: 250 })).resultado, 'morta');
    assert.equal((await com({ rc: 1, ms: 900 })).resultado, 'morta');
    assert.equal((await com({ rc: 1, ms: 249 }, { minMs: 100 })).resultado, 'morta');
    assert.equal((await com({ rc: 1, ms: 900 }, { minMs: 1000 })).resultado, 'nao_provada');
    assert.equal((await aplicarMutacao({ wt: arquivo(), m, basal: { rc: 2, ms: 1 }, rodar: async () => ({ rc: 1, ms: 9 }) })).resultado, 'basal_vermelho');
  });

  test('arquivo-regravado-com-os-bytes-originais: o resultado volta com o arquivo igual ao de antes, também com bytes que não são utf8', async () => {
    const wt = tmp('aplicar-bytes-');
    const bytes = Buffer.concat([Buffer.from('ORIG'), Buffer.from([0xff, 0xfe, 0x00, 0x80])]);
    writeFileSync(join(wt, 'a.txt'), bytes);
    await aplicarMutacao({ wt, m, basal: { rc: 0, ms: 10 }, rodar: async () => ({ rc: 1, ms: 9 }) });
    assert.deepEqual(readFileSync(join(wt, 'a.txt')), bytes);
  });

  test('aplicar-recusa-trecho-que-nao-e-unico: lança sem tocar no arquivo (a regra de 1 ocorrência é de quem aplica, não só do gate)', async () => {
    const wt = arquivo();
    writeFileSync(join(wt, 'a.txt'), 'ORIG ORIG\n');
    await assert.rejects(aplicarMutacao({ wt, m, basal: { rc: 0, ms: 1 }, rodar: async () => ({ rc: 1, ms: 1 }) }), /precisa aparecer 1 vez/);
    await assert.rejects(aplicarMutacao({ wt, m: { ...m, de: 'AUSENTE' }, basal: { rc: 0, ms: 1 }, rodar: async () => ({ rc: 1, ms: 1 }) }), /precisa aparecer 1 vez/);
    assert.equal(readFileSync(join(wt, 'a.txt'), 'utf8'), 'ORIG ORIG\n');
  });

  test('falha-ao-regravar-nao-roda-o-restauro: arquivo que não volta nunca recebe o comando (bytes diferentes)', async () => {
    const wt = arquivo();
    chmodSync(join(wt, 'a.txt'), 0o444);
    const { chamadas, rodar } = espiao({ rc: 1, ms: 9 });
    let erro;
    try { await aplicarMutacao({ wt, m, basal: { rc: 0, ms: 10 }, restaurar: { recurso: 'banco', comando: 'echo vai' }, rodar }); } catch (e) { erro = e; }
    assert.ok(erro, 'a escrita da mutação falhou e o erro sobe');
    assert.equal(erro.restauro.ok, false);
    assert.equal(erro.restauro.feito, false);
    assert.ok(!chamadas.includes('restauro banco'), `o restauro não rodou: ${chamadas}`);
    chmodSync(join(wt, 'a.txt'), 0o644);
  });

  test('restauro-roda-depois-da-regravacao: o comando só roda com o arquivo original no disco (ataque 8)', async () => {
    const wt = arquivo();
    const visto = [];
    const rodar = async (nome) => { if (nome === 'restauro banco') visto.push(readFileSync(join(wt, 'a.txt'), 'utf8')); return { rc: nome === 'restauro banco' ? 0 : 1, ms: 9 }; };
    const r = await aplicarMutacao({ wt, m, basal: { rc: 0, ms: 10 }, restaurar: { recurso: 'banco', comando: 'x' }, rodar });
    assert.deepEqual(visto, ['ORIG\n']);
    assert.deepEqual({ feito: r.restauro.feito, ok: r.restauro.ok }, { feito: true, ok: true });
  });

  test('restauro-falha-vira-campo-proprio: morta com restauro falho continua morta e o campo diz que o recurso está sujo (não é quinto resultado)', async () => {
    const wt = arquivo();
    const rodar = async (nome) => (nome === 'restauro banco' ? { rc: 3, ms: 1 } : { rc: 1, ms: 9 });
    const r = await aplicarMutacao({ wt, m, basal: { rc: 0, ms: 10 }, restaurar: { recurso: 'banco', comando: 'x' }, rodar });
    assert.equal(r.resultado, 'morta');
    assert.equal(r.restauro.ok, false);
    assert.match(r.restauro.motivo, /restauro do recurso banco saiu com rc 3/);
  });

  test('conferencia-vermelha-e-restauro-falho: restauro rc 0 e conferir rc != 0, ou conferir que lança ou estoura o prazo, também falha', async () => {
    const wt = arquivo();
    const base = { wt, m, basal: { rc: 0, ms: 10 } };
    const rodar = (conf) => async (nome) => (nome === 'restauro banco' ? { rc: 0, ms: 1 } : nome === 'conferência banco' ? conf() : { rc: 1, ms: 9 });
    const a = await aplicarMutacao({ ...base, restaurar: { recurso: 'banco', comando: 'x', conferir: 'y' }, rodar: rodar(() => ({ rc: 1, ms: 1 })) });
    assert.equal(a.restauro.ok, false);
    const b = await aplicarMutacao({ ...base, restaurar: { recurso: 'banco', comando: 'x', conferir: 'y' }, rodar: rodar(() => { throw new Error('boom'); }) });
    assert.equal(b.restauro.ok, false);
    const c = await aplicarMutacao({ ...base, restaurar: { recurso: 'banco', comando: 'x', conferir: 'y' }, rodar: rodar(() => ({ rc: -1, ms: 1, prazo: true })) });
    assert.match(c.restauro.motivo, /prazo/);
    const d = await aplicarMutacao({ ...base, restaurar: { recurso: 'banco', comando: 'x', conferir: 'y' }, rodar: rodar(() => ({ rc: 0, ms: 1 })) });
    assert.equal(d.restauro.ok, true);
  });
});

describe('gate com recurso', () => {
  test('gate-igual-sem-restaurar: sem config nem restaurar, o gate faz as mesmas chamadas de antes e não toca a pasta de estado', async () => {
    const { dir, base } = repo();
    commit(dir, 'src/c.txt', 'c\n');
    const estado = join(tmp('sem-restauro-'), 'estado');
    const chamadas = [];
    const rodar = async (nome, cmd, cwd, o) => { chamadas.push([nome, o]); return nome === 'ok' ? { nome, rc: 0, out: 'ℹ tests 1\nℹ pass 1\nℹ fail 0\n', ms: 5 } : nome.endsWith('sem mutação') ? { nome, rc: 0, out: '', ms: 100 } : { nome, rc: 1, out: '', ms: 90 }; };
    const r = await avaliar({
      wt: dir, base, env: { ...process.env, GABARITO_ESTADO_DIR: estado }, rodar, suites: [{ nome: 'ok', cmd: 'x' }],
      mutacoes: [{ nome: 'm1', arquivo: 'src/a.txt', de: 'ORIG', para: 'MUT', teste: 'grep -q ORIG src/a.txt' }],
    });
    assert.equal(r.reprova, 0, texto(r));
    assert.equal(r.mutacoes, 1);
    assert.deepEqual(chamadas.map((c) => c[0]), ['ok', 'm1 sem mutação', 'm1'], 'nenhuma chamada a mais');
    assert.equal(existsSync(estado), false, 'a pasta de estado nem foi criada');
    assert.equal(readFileSync(join(dir, 'src/a.txt'), 'utf8'), 'ORIG\n');
  });

  test('sem-restaurar-igual: gates.restaurar vazio e ausente dão o mesmo relato (sem a linha de tempo) que antes, e a mutação viva segue reprovando', async () => {
    const a = amb({ entradas: [] });
    const com = await a.gate();
    const b = amb({ entradas: [] });
    const viva = await b.gate({ mutacoes: [b.mut({ teste: 'true' })] });
    assert.equal(com.reprova, 0, texto(com));
    assert.equal(com.mutacoes, 1);
    assert.match(texto(com), /mutação m1 morta/);
    assert.equal(viva.reprova, 1);
    assert.match(texto(viva), /mutação m1 VIVA/);
    assert.deepEqual(a.marcas(), []);
    assert.equal(a.log_().includes('restauro'), false);
  });

  test('tempo-zero-segue-alerta-no-gate: mutação que cai em tempo ~zero é ALERTA (não reprova, não conta) também com restauro, e o restauro roda', async () => {
    const a = amb();
    const rodar = (nome, cmd, cwd, o) => (nome === 'm1' ? { nome, rc: 1, out: '', ms: 1 } : nome === 'm1 sem mutação' ? { nome, rc: 0, out: '', ms: 4000 } : rodarShell(nome, cmd, cwd, o));
    const r = await a.gate({ minMs: undefined, rodar: async (...x) => rodar(...x) });
    assert.equal(r.reprova, 0, texto(r));
    assert.equal(r.alertas, 1);
    assert.equal(r.mutacoes, 0);
    assert.match(texto(r), /ALERTA.*m1.*tempo/);
    assert.equal(a.log_().includes('restauro'), true);
  });

  test('restaura-depois-de-cada-mutacao: 2 mutações, 2 restauros, banco e arquivo como antes, nenhuma marca no fim', async () => {
    const a = amb();
    const r = await a.gate({ mutacoes: [a.mut(), a.mut({ nome: 'm2', para: 'MUT2' })] });
    assert.equal(r.reprova, 0, texto(r));
    assert.equal(r.mutacoes, 2);
    assert.equal(a.log_().match(/^restauro$/gm)?.length, 2);
    assert.equal(a.banco_(), 'LIMPO\n');
    assert.equal(readFileSync(join(a.dir, 'src/a.txt'), 'utf8'), 'ORIG\n');
    assert.deepEqual(a.marcas(), []);
    assert.match(texto(r), /recurso banco restaurado e conferido/);
  });

  test('restaura-com-o-arquivo-original-no-disco: o comando de restauro roda depois da regravação, no gate real (ataque 8)', async () => {
    const a = amb({ comando: ({ log, seed, banco }) => `grep -q ORIG src/a.txt && echo restauro >> ${log} && cp ${seed} ${banco}` });
    const r = await a.gate();
    assert.equal(r.reprova, 0, texto(r));
    assert.equal(a.banco_(), 'LIMPO\n');
    assert.deepEqual(a.marcas(), []);
  });

  test('restaura-quando-o-teste-lanca: o teste lança, o arquivo e o banco voltam e a marca fica para o próximo gate', async () => {
    const a = amb();
    const rodar = (nome, cmd, cwd, o) => { if (nome === 'm1') throw new Error('boom'); return rodarShell(nome, cmd, cwd, o); };
    // o banco é sujado antes de lançar, como um teste que escreve e cai
    const sujar = async (nome, cmd, cwd, o) => { if (nome === 'm1') { writeFileSync(a.banco, 'SUJO\n'); throw new Error('boom'); } return rodar(nome, cmd, cwd, o); };
    await assert.rejects(a.gate({ rodar: sujar }), /boom/);
    assert.equal(readFileSync(join(a.dir, 'src/a.txt'), 'utf8'), 'ORIG\n');
    assert.equal(a.banco_(), 'LIMPO\n');
    assert.equal(a.log_().includes('restauro'), true);
    assert.equal(a.marcas().length, 1, 'a marca fica até a repetição final verde');
  });

  test('teste-lanca-e-restauro-falha-marca-fica: um erro não esconde o outro (ataque 9)', async () => {
    const a = amb({ comando: 'exit 1' });
    const sujar = async (nome, cmd, cwd, o) => { if (nome === 'm1') throw new Error('boom'); return rodarShell(nome, cmd, cwd, o); };
    let erro;
    try { await a.gate({ rodar: sujar }); } catch (e) { erro = e; }
    assert.match(erro.message, /boom/);
    assert.equal(erro.restauro.ok, false);
    assert.equal(a.marcas().length, 1);
    assert.equal(readFileSync(join(a.dir, 'src/a.txt'), 'utf8'), 'ORIG\n');
  });

  test('restauro-falho-marca-sujo: restauro rc != 0 reprova, deixa a marca (recurso, comando, arquivo, raiz, sha256, pid, início; nunca o conteúdo) e aponta recurso limpar', async () => {
    const a = amb({ comando: 'exit 1' });
    const r = await a.gate();
    assert.equal(r.reprova >= 1, true, texto(r));
    assert.match(texto(r), /restauro do recurso banco saiu com rc 1/);
    assert.match(texto(r), /recurso limpar banco/);
    assert.equal(readFileSync(join(a.dir, 'src/a.txt'), 'utf8'), 'ORIG\n');
    assert.deepEqual(a.marcas(), [`${a.projeto()}.banco.json`]);
    const marca = JSON.parse(readFileSync(join(a.pasta(), a.marcas()[0]), 'utf8'));
    assert.deepEqual(Object.keys(marca).sort(), ['arquivo', 'comando', 'conferir', 'em', 'inicio', 'pid', 'projeto', 'raiz', 'recurso', 'sha256']);
    assert.equal(marca.arquivo, 'src/a.txt');
    assert.equal(marca.sha256, sha('ORIG\n'));
    assert.equal(marca.recurso, 'banco');
    assert.equal(marca.projeto, a.projeto());
    assert.equal(marca.pid, process.pid);
    assert.equal(marca.comando, 'exit 1');
    assert.equal(JSON.stringify(marca).includes('MUT'), false, 'nunca o conteúdo');
    assert.equal(statSync(join(a.pasta(), a.marcas()[0])).mode & 0o077, 0, 'marca sem acesso de grupo nem de outros');
  });

  test('conferir-vermelho-marca-sujo: restauro rc 0 e conferência vermelha também reprova e marca', async () => {
    const a = amb({ conferir: 'exit 1' });
    const r = await a.gate();
    assert.match(texto(r), /conferência do recurso banco saiu com rc 1/);
    assert.equal(a.marcas().length, 1);
  });

  test('restauro-passa-do-prazo-reprova-e-marca: o comando e os filhos dele morrem no prazo (ataque 14)', async () => {
    const a = amb({ comando: `sleep 20 & echo $! > ${join(tmpdir(), 'x-filho')}; wait` });
    const t0 = Date.now();
    const r = await a.gate({ prazoRestauroS: 1 });
    assert.ok(Date.now() - t0 < 12000, `o prazo cortou (${Date.now() - t0} ms)`);
    assert.match(texto(r), /restauro do recurso banco passou do prazo de 1 s/);
    assert.equal(a.marcas().length, 1);
  });

  test('prazo-padrao-600: a constante é 600 s, única, declarada no cabeçalho, e é o que o gate passa ao restauro sem opção', async () => {
    assert.equal(PRAZO_RESTAURO_S, 600);
    const fonte = readFileSync(new URL('../lib/restauro.mjs', import.meta.url), 'utf8');
    assert.match(fonte.slice(0, fonte.indexOf('*/')), /600 s.*NÃO medido|NÃO medido/s);
    const a = amb();
    const prazos = [];
    const rodar = (nome, cmd, cwd, o) => { if (/^(restauro|conferência) /.test(nome)) prazos.push(o?.prazoS); return rodarShell(nome, cmd, cwd, o); };
    const r = await a.gate({ rodar: async (...x) => rodar(...x) });
    assert.equal(r.reprova, 0, texto(r));
    assert.deepEqual(prazos, [600, 600]);
  });

  test('sujo-visto-por-outro-clone: o gate de OUTRO clone do mesmo projeto vê a marca, restaura com o comando dela e só então mede', async () => {
    const A = amb({ comando: ({ t, log, seed, banco }) => `test -f ${join(t, 'flag')} && echo restauro >> ${log} && cp ${seed} ${banco}` });
    const rA = await A.gate();
    assert.match(texto(rA), /restauro do recurso banco saiu com rc 1/);
    assert.equal(A.banco_(), 'SUJO\n');
    assert.equal(A.marcas().length, 1);
    writeFileSync(join(A.t, 'flag'), '');
    // outro clone do mesmo projeto, outra pasta, a MESMA pasta de estado
    const clone = tmp('restauro-clone2-');
    g(tmp('x-'), 'clone', '-q', A.dir, clone);
    g(clone, 'config', 'user.email', 't@t');
    const B = { dir: clone, base: A.base };
    assert.equal(projetoDe(B.dir).projeto, A.projeto(), 'projeto-igual-entre-clones');
    writeFileSync(A.log, '');
    const r = await avaliar({ wt: B.dir, base: B.base, minMs: 0, env: A.env, mutacoes: [A.mut()], suites: [A.suite], recursos: ['banco'] });
    assert.equal(r.reprova, 0, texto(r));
    assert.match(texto(r), /recurso banco estava sujo e foi restaurado antes de medir/);
    const linhas = A.log_().split('\n');
    const iRestauro = linhas.indexOf('restauro');
    const iPrimeiro = linhas.findIndex((l) => l === 'teste' || l === 'suite');
    assert.ok(iRestauro >= 0 && iRestauro < iPrimeiro, `restaura antes de medir: ${linhas.join('|')}`);
    assert.equal(linhas[iPrimeiro + 1], 'LIMPO', 'a primeira medição viu o banco limpo');
    assert.deepEqual(A.marcas(), [], 'restaurada e retirada');
  });

  test('sujo-restaura-antes: marca de gate morto + mutação que cita o recurso: restaura ANTES do basal (depois das suítes, que não declaram o recurso)', async () => {
    const a = amb();
    const morto = processoVivo();
    gravarMarca(a, { pid: morto.pid, inicio: morto.inicio });
    await morto.matar();
    writeFileSync(a.banco, 'SUJO\n');
    const r = await a.gate();
    assert.equal(r.reprova, 0, texto(r));
    const linhas = a.log_().split('\n').filter(Boolean);
    assert.deepEqual(linhas.slice(0, 5), ['suite', 'SUJO', 'marca-comando', 'teste', 'SUJO'], 'a suíte não declarou o recurso: só o basal espera o restauro; o comando é o da MARCA');
    assert.deepEqual(a.marcas(), []);
  });

  test('marca-declarada-na-suite-confere-antes-da-1a-suite: suíte com `recursos` restaura antes de rodar; restauro que falha reprova sem rodar suíte nem mutação', async () => {
    const a = amb();
    const morto = processoVivo();
    gravarMarca(a, { pid: morto.pid, inicio: morto.inicio });
    await morto.matar();
    const suite = { ...a.suite, recursos: ['banco'] };
    const r = await a.gate({ suites: [suite], mutacoes: undefined });
    assert.equal(r.reprova, 0, texto(r));
    assert.deepEqual(a.log_().split('\n').filter(Boolean).slice(0, 2), ['marca-comando', 'suite']);

    const b = amb();
    const m2 = processoVivo();
    gravarMarca(b, { pid: m2.pid, inicio: m2.inicio, comando: 'exit 1' });
    await m2.matar();
    const r2 = await b.gate({ suites: [{ ...b.suite, recursos: ['banco'] }] });
    assert.equal(r2.reprova, 1, texto(r2));
    assert.match(texto(r2), /recurso banco: restauro do recurso banco saiu com rc 1/);
    assert.equal(b.log_().includes('suite'), false, 'nenhuma suíte rodou');
    assert.equal(b.log_().includes('teste'), false, 'nenhuma mutação rodou');
    assert.equal(b.marcas().length, 1);
  });

  test('marca-declarada-na-task-confere-antes-da-1a-suite: `recursos` da task (opts.recursos) vale como o da suíte, e lista torta reprova', async () => {
    const a = amb();
    const morto = processoVivo();
    gravarMarca(a, { pid: morto.pid, inicio: morto.inicio });
    await morto.matar();
    const r = await a.gate({ recursos: ['banco'], mutacoes: undefined });
    assert.equal(r.reprova, 0, texto(r));
    assert.deepEqual(a.log_().split('\n').filter(Boolean).slice(0, 2), ['marca-comando', 'suite']);
    const torta = await amb().gate({ recursos: 'banco', mutacoes: undefined });
    assert.ok(torta.reprova >= 1);
    assert.match(texto(torta), /recursos da task deve ser uma lista/);
    const t2 = await amb().gate({ recursos: ['a/b'], mutacoes: undefined });
    assert.ok(t2.reprova >= 1);
  });

  test('suite-com-recursos-torto-reprova: `recursos` que não é lista de nomes é erro, nunca "sem recurso"', async () => {
    const a = amb();
    for (const recursos of ['banco', [1], ['a/b'], ['..'], ['']]) {
      const r = await a.gate({ suites: [{ ...a.suite, recursos }], mutacoes: undefined });
      assert.ok(r.reprova >= 1, JSON.stringify(recursos));
      assert.match(texto(r), /recursos deve ser uma lista de nomes/);
    }
  });

  test('marca-de-gate-vivo-nao-se-toca: B não restaura, não tira e não mede; a marca de A fica depois que A morre', async () => {
    const a = amb();
    const dono = processoVivo();
    const { arq } = gravarMarca(a, { pid: dono.pid, inicio: dono.inicio });
    const antes = readFileSync(arq, 'utf8');
    await assert.rejects(a.gate(), (e) => {
      assert.equal(e.codigo, 'recurso_em_uso');
      assert.match(e.message, new RegExp(`recurso_em_uso: .*banco.*pid ${dono.pid}`));
      assert.equal(e.message.includes(a.dir), false, 'nunca o caminho do clone');
      return true;
    });
    assert.equal(a.log_(), 'suite\nLIMPO\n', 'só a suíte rodou: nenhum restauro, nenhum basal, nenhuma mutação');
    assert.equal(readFileSync(arq, 'utf8'), antes, 'a marca é a mesma');
    assert.equal(readFileSync(join(a.dir, 'src/a.txt'), 'utf8'), 'ORIG\n');
    await dono.matar();
    assert.equal(readFileSync(arq, 'utf8'), antes, 'depois que A morre a marca de A continua');
    const c = await a.gate();
    assert.equal(c.reprova, 0, texto(c));
    assert.equal(a.log_().includes('marca-comando'), true, 'o gate seguinte restaura com a marca de A');
    assert.deepEqual(a.marcas(), []);
  });

  test('marca-de-gate-vivo-na-suite-nao-roda-nada: recurso declarado pela suíte e em uso por outro gate lança antes da 1a suíte', async () => {
    const a = amb();
    const dono = processoVivo();
    gravarMarca(a, { pid: dono.pid, inicio: dono.inicio });
    await assert.rejects(a.gate({ suites: [{ ...a.suite, recursos: ['banco'] }] }), (e) => e.codigo === 'recurso_em_uso');
    assert.equal(a.log_(), '', 'nem a suíte rodou');
  });

  test('marca-de-pid-que-nao-le-conta-como-viva: ps que não lê nunca vira "morto"', async () => {
    const a = amb();
    const v = processoVivo();
    gravarMarca(a, { pid: v.pid, inicio: `${v.inicio.slice(0, -4)}1999` });
    // o início gravado difere do real: é outro processo que reutilizou o pid ⇒ morto; já um pid que o `ps` não consegue ler fica vivo (cobertura em vaga.test)
    const r = await a.gate();
    assert.equal(r.reprova, 0, texto(r));
    assert.equal(a.log_().includes('marca-comando'), true);
  });

  test('sujo-de-outro-projeto-nao-vale: mesmo nome de recurso em outro projeto: 0 comandos do outro e a marca dele intacta', async () => {
    const a = amb();
    const dono = processoVivo();
    const outro = gravarMarca(a, { projeto: 'aaaaaaaaaaaa', pid: dono.pid, inicio: dono.inicio, comando: `echo outro >> ${a.log}` });
    await dono.matar();
    const antes = readFileSync(outro.arq, 'utf8');
    const r = await a.gate();
    assert.equal(r.reprova, 0, texto(r));
    assert.equal(a.log_().includes('outro'), false);
    assert.equal(readFileSync(outro.arq, 'utf8'), antes);
    assert.deepEqual(a.marcas(), ['aaaaaaaaaaaa.banco.json'], 'a do gate saiu; a do outro ficou');
  });

  test('marca-com-projeto-de-dentro-diferente-e-ilegivel: o nome diz um projeto e o conteúdo outro: conta como suja, o comando nunca roda', async () => {
    const a = amb();
    const dono = processoVivo();
    gravarMarca(a, { projeto: 'bbbbbbbbbbbb', pid: dono.pid, inicio: dono.inicio, comando: `echo traicao >> ${a.log}`, nome: join(a.pasta(), `${a.projeto()}.banco.json`) });
    await dono.matar();
    const r = await a.gate();
    assert.ok(r.reprova >= 1, texto(r));
    assert.match(texto(r), /ilegível e conta como suja/);
    assert.match(texto(r), /recurso limpar banco/);
    assert.equal(a.log_().includes('traicao'), false);
    assert.equal(a.marcas().length, 1);
  });

  test('marca-ilegivel-conta-como-suja: JSON torto, link e arquivo grande reprovam, nunca viram limpo (ataque 13)', async () => {
    for (const forma of ['torto', 'link', 'grande', 'modo-aberto']) {
      const a = amb();
      mkdirSync(a.pasta(), { recursive: true, mode: 0o700 });
      const arq = join(a.pasta(), `${a.projeto()}.banco.json`);
      if (forma === 'torto') writeFileSync(arq, '{nao json', { mode: 0o600 });
      if (forma === 'link') { writeFileSync(join(a.t, 'alvo.json'), '{}', { mode: 0o600 }); symlinkSync(join(a.t, 'alvo.json'), arq); }
      if (forma === 'grande') writeFileSync(arq, `{"x":"${'a'.repeat(70000)}"}`, { mode: 0o600 });
      if (forma === 'modo-aberto') { writeFileSync(arq, JSON.stringify({ projeto: a.projeto() }), { mode: 0o666 }); chmodSync(arq, 0o666); }
      const r = await a.gate();
      assert.ok(r.reprova >= 1, `${forma}: ${texto(r)}`);
      assert.match(texto(r), /ilegível e conta como suja/, forma);
      assert.equal(a.log_().includes('teste'), false, `${forma}: nada foi medido`);
    }
  });

  test('clone-raso-reprova-com-recurso: sem o commit raiz o projeto é ilegível, com o caminho pelo git fetch --unshallow; sem recurso, o gate segue igual', async () => {
    const a = amb();
    const raso = tmp('restauro-raso-');
    g(tmp('x-'), 'clone', '-q', a.dir, raso);
    writeFileSync(join(raso, '.git', 'shallow'), `${a.base}\n`);
    assert.equal(g(raso, 'rev-parse', '--is-shallow-repository').trim(), 'true');
    assert.equal(projetoDe(raso).erro, 'projeto_ilegivel');
    assert.notEqual(g(raso, 'rev-list', '--first-parent', 'HEAD').trim().split('\n').pop(), '', 'rev-list devolve um "último" que não é a raiz e não dá erro');
    const comRecurso = await avaliar({ wt: raso, base: a.base, minMs: 0, env: a.env, mutacoes: [a.mut()], suites: [a.suite] });
    assert.ok(comRecurso.reprova >= 1, texto(comRecurso));
    assert.match(texto(comRecurso), /projeto_ilegivel.*git fetch --unshallow/);
    assert.equal(readFileSync(join(raso, 'src/a.txt'), 'utf8'), 'ORIG\n');
    assert.equal(a.log_().includes('teste'), false, 'a mutação não rodou');
    const semRecurso = await avaliar({ wt: raso, base: a.base, minMs: 0, env: a.env, suites: [a.suite] });
    assert.equal(semRecurso.reprova, 0, texto(semRecurso));
  });

  test('projeto-igual-entre-clones: o mesmo projeto em dois clones, outro projeto em outro repositório', () => {
    const a = amb();
    const clone = tmp('restauro-clone-');
    g(tmp('x-'), 'clone', '-q', a.dir, clone);
    // o clone não herda o `config` local da origem: sem a identidade, o commit abaixo depende da global de quem roda (o runner do CI não tem)
    g(clone, 'config', 'user.email', 't@t');
    g(clone, 'config', 'user.name', 't');
    g(clone, 'config', 'commit.gpgsign', 'false');
    assert.equal(projetoDe(clone).projeto, projetoDe(a.dir).projeto);
    assert.match(projetoDe(a.dir).projeto, /^[0-9a-f]{12}$/);
    const outro = tmp('restauro-outro-');
    g(outro, 'init', '-q', '-b', 'main');
    g(outro, 'config', 'user.email', 'o@o');
    g(outro, 'config', 'user.name', 'o');
    writeFileSync(join(outro, 'x.txt'), 'outro projeto\n');
    g(outro, 'add', 'x.txt');
    g(outro, 'commit', '-q', '-m', 'chore: outro');
    assert.notEqual(projetoDe(outro).projeto, projetoDe(a.dir).projeto);
    // a raiz é a da linha principal: um commit a mais no clone não muda
    commit(clone, 'src/novo.txt', 'n\n');
    assert.equal(projetoDe(clone).projeto, projetoDe(a.dir).projeto);
  });

  test('cadeia-sql: 2 mutações do mesmo arquivo (a #80), o gate seguinte verde', async () => {
    const a = amb();
    const m1 = a.mut({ nome: 'sql1', de: 'ORIG', para: 'MUT1' });
    const m2 = a.mut({ nome: 'sql2', de: 'ORIG', para: 'MUT2' });
    const r1 = await a.gate({ mutacoes: [m1, m2] });
    assert.equal(r1.reprova, 0, texto(r1));
    assert.equal(r1.mutacoes, 2);
    const r2 = await a.gate({ mutacoes: [m1, m2] });
    assert.equal(r2.reprova, 0, texto(r2));
    assert.equal(r2.mutacoes, 2);
    assert.equal(a.banco_(), 'LIMPO\n');
    assert.deepEqual(a.marcas(), []);
  });

  test('marca-existe-durante-a-mutacao-e-acompanha-o-arquivo: gravada ANTES de mutar, com o arquivo da mutação de agora, e sai depois', async () => {
    const a = amb();
    const lerMarca = `cat ${a.pasta()}/*.json >> ${a.log}; echo >> ${a.log}`;
    const mA = a.mut({ nome: 'mA', teste: `${lerMarca}; if grep -q MUT src/a.txt; then echo SUJO > ${a.banco}; fi; grep -q ORIG src/a.txt` });
    const mB = a.mut({ nome: 'mB', arquivo: 'src/b.txt', de: 'BORIG', teste: `${lerMarca}; if grep -q MUT src/b.txt; then echo SUJO > ${a.banco}; fi; grep -q BORIG src/b.txt` });
    const r = await a.gate({ mutacoes: [mA, mB] });
    assert.equal(r.reprova, 0, texto(r));
    const marcas = a.log_().split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));
    const arquivos = marcas.map((m) => m.arquivo);
    assert.equal(arquivos.filter((x) => x === 'src/a.txt').length >= 1, true);
    assert.equal(arquivos.filter((x) => x === 'src/b.txt').length >= 1, true);
    assert.ok(arquivos.lastIndexOf('src/a.txt') < arquivos.indexOf('src/b.txt'), `a marca passou a descrever b depois de a: ${arquivos}`);
    assert.equal(marcas.find((m) => m.arquivo === 'src/b.txt').sha256, sha('BORIG\n'));
    assert.deepEqual(a.marcas(), []);
  });

  test('marca-fica-ate-a-repeticao-final-verde: repetição final vermelha reprova e mantém a marca; verde a tira', async () => {
    const a = amb();
    const cnt = join(a.t, 'cnt');
    writeFileSync(cnt, '0');
    const teste = `c=$(cat ${cnt}); echo $((c+1)) > ${cnt}; if grep -q MUT src/a.txt; then echo SUJO > ${a.banco}; fi; [ $((c+1)) -lt 3 ] && grep -q ORIG src/a.txt`;
    const r = await a.gate({ mutacoes: [a.mut({ teste })] });
    assert.ok(r.reprova >= 1, texto(r));
    assert.match(texto(r), /repetição final do teste da mutação m1 falhou depois do restauro/);
    assert.equal(a.banco_(), 'LIMPO\n', 'o restauro rodou');
    assert.equal(a.marcas().length, 1, 'a marca fica');
    const b = await amb().gate();
    assert.equal(b.reprova, 0);
  });

  test('repeticao-final-por-par-de-teste-e-recurso: 2 testes em 2 recursos dão 2 repetições e as 2 marcas saem', async () => {
    const a = amb({ entradas: [
      { arquivo: 'src/a.txt', recurso: 'banco', comando: `echo restauro >> ${join(tmpdir(), 'x1')}`, conferir: undefined },
      { arquivo: 'src/b.txt', recurso: 'fila', comando: 'true' },
    ] });
    const chamadas = [];
    const rodar = (nome, cmd, cwd, o) => { chamadas.push(nome); return rodarShell(nome, cmd, cwd, o); };
    const mA = a.mut({ nome: 'mA', teste: `grep -q ORIG src/a.txt` });
    const mB = a.mut({ nome: 'mB', arquivo: 'src/b.txt', de: 'BORIG', teste: `grep -q BORIG src/b.txt` });
    const mC = a.mut({ nome: 'mC', para: 'MUTC', teste: `grep -q ORIG src/a.txt && true` });
    const r = await a.gate({ mutacoes: [mA, mB, mC], rodar: async (...x) => rodar(...x) });
    assert.equal(r.reprova, 0, texto(r));
    const finais = chamadas.filter((c) => c.endsWith('repetição final'));
    assert.deepEqual(finais.sort(), ['mA repetição final', 'mB repetição final', 'mC repetição final'], 'um por par (teste, recurso)');
    assert.deepEqual(a.marcas(), []);
  });

  test('marca-minha-de-chamada-anterior-e-suja-nao-em-uso: o mesmo processo que falhou antes não se bloqueia (ataque 20)', async () => {
    const a = amb({ comando: 'exit 1' });
    await a.gate();
    assert.equal(a.marcas().length, 1);
    const b = a.gate();
    // o comando da marca segue sendo `exit 1`: restauro falha de novo, mas NÃO é recurso_em_uso
    const r = await b;
    assert.match(texto(r), /restauro do recurso banco saiu com rc 1/);
    assert.equal(a.marcas().length, 1);
  });

  test('recurso-em-uso-pelo-integrar-real-0-merge-task-aprovada: gate_erro com recurso, pid e sem o caminho do clone; sem merge e sem task.integrada', async () => {
    const amb1 = ambiente({ config: { gates: { suites: ["echo '# pass 1'"] } }, plano: planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }]) });
    amb1.aprovar('T1');
    const t = tmp('restauro-integrar-');
    const estado = join(t, 'estado');
    const a = { dir: amb1.dir, estado, pasta: () => join(estado, 'sujo'), log: join(t, 'log.txt'), projeto: () => projetoDe(amb1.dir).projeto };
    const dono = processoVivo();
    gravarMarca(a, { pid: dono.pid, inicio: dono.inicio, raiz: '/Users/fulano/clone-secreto' });
    const base = amb1.topo();
    const avaliarComRecurso = (o) => avaliar({ ...o, env: { ...process.env, GABARITO_ESTADO_DIR: estado }, recursos: ['banco'] });
    const r = await integrarComGate(amb1.dir, 'T1', { avaliar: avaliarComRecurso });
    assert.equal(r.ok, false);
    assert.equal(r.erro, 'gate_erro');
    assert.match(r.mensagem, /recurso_em_uso/);
    assert.match(r.mensagem, new RegExp(`banco.*pid ${dono.pid}`));
    assert.equal(r.mensagem.includes('clone-secreto'), false);
    assert.equal(r.mensagem.includes(amb1.dir), false, 'nunca o caminho do clone');
    assert.equal(r.merge, false);
    assert.equal(r.evento, false);
    assert.equal(amb1.topo(), base, 'o merge não aconteceu');
    assert.equal(amb1.tipos().includes('task.integrada'), false);
    assert.equal(amb1.tipos().includes('task.concluida'), true, 'a task segue aprovada');
    assert.equal(JSON.stringify(amb1.eventos()).includes('clone-secreto'), false, 'o diário não cita o clone da marca');
    assert.equal(JSON.stringify(amb1.eventos()).includes(amb1.dir), false);
  });

  test('marca-nao-cita-o-clone-no-diario: restauro sem o arquivo original (sumido) aponta recurso limpar e não cita o clone da marca', async () => {
    const a = amb();
    const morto = processoVivo();
    gravarMarca(a, { pid: morto.pid, inicio: morto.inicio, raiz: '/Users/fulano/clone-secreto', conteudo: 'OUTROS BYTES\n' });
    await morto.matar();
    const r = await a.gate({ mutacoes: undefined, recursos: ['banco'] });
    assert.ok(r.reprova >= 1);
    assert.match(texto(r), /recurso limpar banco/);
    assert.equal(texto(r).includes('clone-secreto'), false);
    assert.equal(a.log_().includes('marca-comando'), false, 'o comando nunca roda com bytes diferentes');
  });

  test('restauro-roda-na-raiz-da-marca-se-os-bytes-batem: a raiz da marca primeiro, a do gate só se a outra mudou', async () => {
    const a = amb();
    const B = amb();
    const morto = processoVivo();
    // raiz da marca = clone B, que tem os bytes originais; o gate é o do ambiente A
    gravarMarca(a, { pid: morto.pid, inicio: morto.inicio, raiz: B.dir, comando: `pwd >> ${a.log}` });
    await morto.matar();
    const r = await a.gate({ mutacoes: undefined, recursos: ['banco'] });
    assert.equal(r.reprova, 0, texto(r));
    assert.equal(readFileSync(a.log, 'utf8').split('\n')[0], g(B.dir, 'rev-parse', '--show-toplevel').trim().replace(/\/$/, ''));

    const c = amb();
    const m2 = processoVivo();
    // a raiz da marca tem o arquivo mutado: roda na do gate atual
    const D = amb();
    writeFileSync(join(D.dir, 'src/a.txt'), 'MUT\n');
    gravarMarca(c, { pid: m2.pid, inicio: m2.inicio, raiz: D.dir, comando: `pwd >> ${c.log}` });
    await m2.matar();
    const r2 = await c.gate({ mutacoes: undefined, recursos: ['banco'] });
    assert.equal(r2.reprova, 0, texto(r2));
    assert.equal(readFileSync(c.log, 'utf8').split('\n')[0], g(c.dir, 'rev-parse', '--show-toplevel').trim().replace(/\/$/, ''));
  });

  test('restauro-com-bytes-diferentes-nunca-roda: nenhum dos dois clones tem os bytes originais ⇒ arquivo sumido, aponta limpar, o comando não roda (ataque 1)', async () => {
    const a = amb();
    const morto = processoVivo();
    gravarMarca(a, { pid: morto.pid, inicio: morto.inicio, raiz: join(a.t, 'nao-existe'), conteudo: 'MUT\n' });
    await morto.matar();
    const r = await a.gate({ mutacoes: undefined, recursos: ['banco'] });
    assert.ok(r.reprova >= 1);
    assert.match(texto(r), /bytes originais/);
    assert.match(texto(r), /recurso limpar banco/);
    assert.equal(a.log_().includes('marca-comando'), false);
    assert.equal(a.marcas().length, 1, 'a marca fica');
  });

  test('marca-exclusiva-e-so-retira-quem-leu: abrirMarca não sobrescreve marca de gate vivo; retirarMarca só tira se os bytes são os lidos (ataques 4 a 6)', async () => {
    const a = amb();
    const dono = processoVivo();
    const { arq } = gravarMarca(a, { pid: dono.pid, inicio: dono.inicio });
    const antes = readFileSync(arq, 'utf8');
    const eu = euMesmo();
    await assert.rejects(abrirMarca({ recurso: 'banco', projeto: a.projeto(), dir: a.pasta(), eu, raizAtual: a.dir, rodar: rodarShell, dados: { comando: 'true', arquivo: 'src/a.txt', raiz: a.dir, sha256: sha('ORIG\n') } }), (e) => e.codigo === 'recurso_em_uso');
    assert.equal(readFileSync(arq, 'utf8'), antes, 'a marca do outro ficou como estava');
    const lida = impressao(arq);
    writeFileSync(arq, `${antes.trim()} \n`);
    assert.equal(retirarMarca(arq, lida), false, 'outro a trocou: fica');
    assert.equal(existsSync(arq), true);
    assert.equal(retirarMarca(arq, impressao(arq)), true);
    assert.equal(existsSync(arq), false);
    assert.equal(retirarMarca(arq, lida), true, 'já não havia');
  });

  test('nome-do-recurso-da-mutacao-ou-da-entrada-que-casa: o campo recurso vale; sem ele, o da entrada pelo padrão do arquivo; marca por caixa única', async () => {
    const a = amb();
    const r = await a.gate({ mutacoes: [a.mut({ recurso: 'Outro', restaurar: `echo restauro-outro >> ${a.log}; cp ${a.seed} ${a.banco}` })] });
    assert.equal(r.reprova, 0, texto(r));
    assert.match(texto(r), /recurso Outro restaurado e conferido/);
    assert.equal(a.log_().includes('restauro-outro'), true);
    assert.equal(arqMarca('/x', 'p', 'Banco:X'), arqMarca('/x', 'p', 'banco:x'), 'APFS ignora a caixa');
  });

  test('restaurar-sem-recurso-reprova-antes-de-mutar: mutação com restaurar e sem recurso, fora de qualquer padrão da config, pede o recurso', async () => {
    const a = amb({ entradas: [{ arquivo: 'outra/**', recurso: 'x', comando: 'true' }] });
    const r = await a.gate({ mutacoes: [a.mut({ restaurar: 'true' })] });
    assert.ok(r.reprova >= 1);
    assert.match(texto(r), /traz restaurar mas nenhum recurso.*diga o recurso/);
    assert.equal(a.log_().includes('teste'), false, 'nem o basal rodou');
    assert.equal(readFileSync(join(a.dir, 'src/a.txt'), 'utf8'), 'ORIG\n');
  });

  test('comando-da-mutacao-vence-o-da-config: os dois presentes, só o da mutação roda', async () => {
    const a = amb();
    const r = await a.gate({ mutacoes: [a.mut({ restaurar: `echo da-mutacao >> ${a.log}; cp ${a.seed} ${a.banco}` })] });
    assert.equal(r.reprova, 0, texto(r));
    assert.equal(a.log_().includes('da-mutacao'), true);
    assert.equal(a.log_().split('\n').includes('restauro'), false, 'o da config não rodou');
  });

  test('config-torta-reprova-com-o-motivo: dois recursos para o mesmo arquivo, ou o mesmo recurso com conferir diferentes: nenhuma mutação roda', async () => {
    const duas = amb({ entradas: [{ arquivo: 'src/*.txt', recurso: 'banco', comando: 'true' }, { arquivo: 'src/a.txt', recurso: 'fila', comando: 'true' }] });
    const r = await duas.gate();
    assert.ok(r.reprova >= 1);
    assert.match(texto(r), /casa com entradas de recursos diferentes \(banco, fila\)/);
    assert.equal(duas.log_().includes('teste'), false);
    const conf = amb({ entradas: [{ arquivo: 'src/a.txt', recurso: 'banco', comando: 'true', conferir: 'true' }, { arquivo: 'src/b.txt', recurso: 'banco', comando: 'true', conferir: 'false' }] });
    const r2 = await conf.gate();
    assert.match(texto(r2), /recurso banco aparece com conferir diferentes/);
    assert.equal(conf.log_().includes('teste'), false);
    const torta = amb({ entradas: [{ arquivo: '/abs', recurso: 'banco', comando: 'true' }] });
    assert.match(texto(await torta.gate()), /gates\.restaurar\[0\]: arquivo ausente, absoluto/);
  });

  test('arvore-suja-pelo-restauro-reprova: restauro que escreve na worktree é pego pela árvore restaurada (ataque 15)', async () => {
    const a = amb({ comando: `touch src/lixo.txt; cp ${join(tmpdir(), 'nada')} /dev/null; true` });
    const r = await a.gate();
    assert.ok(r.reprova >= 1);
    assert.match(texto(r), /mutação deixou árvore alterada/);
  });
});

describe('recurso limpar (CLI real)', () => {
  const comMarca = ({ conferir = true, entradas, viva = false } = {}) => {
    const t = tmp('limpar-');
    const log = join(t, 'log.txt');
    writeFileSync(log, '');
    const cfg = { gates: { suites: ["echo '# pass 1'"], restaurar: entradas ?? [{ arquivo: 'src/*', recurso: 'banco', comando: 'true', ...(conferir === true ? { conferir: `echo conferiu >> ${log}` } : conferir === false ? {} : { conferir }) }] }, loop: { slots: 2 } };
    const e = ambiente({ config: cfg });
    const estado = join(t, 'estado');
    const a = { pasta: () => join(estado, 'sujo'), log, projeto: () => projetoDe(e.dir).projeto, dir: e.dir };
    const dono = processoVivo();
    let m;
    if (viva) m = gravarMarca(a, { pid: dono.pid, inicio: dono.inicio });
    else m = gravarMarca(a, { pid: spawnSync('true').pid, inicio: 'Mon Jan  1 00:00:00 2024' });
    const cli = (args = ['recurso', 'limpar', 'banco'], extra = {}, cwd = e.dir) => e.cli(args, { cwd, extra: { GABARITO_ESTADO_DIR: estado, ...extra } });
    return { e, a, m, cli, estado, log, dono, tem: () => e.tipos().includes('recurso.limpo') };
  };

  test('limpar-so-com-conferencia: conferência verde grava recurso.limpo e tira a marca; vermelha, ou sem conferir declarado, recusa sem gravar', () => {
    const verde = comMarca();
    const r = verde.cli();
    assert.equal(r.rc, 0, r.out + r.err);
    assert.equal(r.j.recurso, 'banco');
    assert.equal(verde.tem(), true);
    assert.deepEqual(verde.e.eventos().filter((x) => x.tipo === 'recurso.limpo').map((x) => x.dados), [{ recurso: 'banco' }]);
    assert.equal(existsSync(verde.m.arq), false);
    assert.equal(readFileSync(verde.log, 'utf8'), 'conferiu\n');

    const vermelho = comMarca({ conferir: 'exit 3' });
    const v = vermelho.cli();
    assert.equal(v.rc, 1);
    assert.equal(v.j.erro, 'conferencia_falhou');
    assert.equal(vermelho.tem(), false);
    assert.equal(existsSync(vermelho.m.arq), true);

    const sem = comMarca({ conferir: false });
    const s = sem.cli();
    assert.equal(s.rc, 1);
    assert.equal(s.j.erro, 'sem_conferencia');
    assert.equal(sem.tem(), false);
    assert.equal(existsSync(sem.m.arq), true);

    const semEntrada = comMarca({ entradas: [] });
    assert.equal(semEntrada.cli().j.erro, 'sem_conferencia');
    assert.equal(existsSync(semEntrada.m.arq), true);
  });

  test('limpar-sem-marca-recusa: sem_marca, rc 1, a conferência não roda e nada é gravado', () => {
    const c = comMarca();
    const r = c.cli(['recurso', 'limpar', 'fila']);
    assert.equal(r.rc, 1);
    assert.equal(r.j.erro, 'sem_marca');
    assert.equal(readFileSync(c.log, 'utf8'), '');
    assert.equal(c.tem(), false);
    assert.equal(existsSync(c.m.arq), true, 'a marca de outro recurso fica');
  });

  test('limpar-marca-de-gate-vivo-e-recurso-em-uso: não roda a conferência nem tira a marca', async () => {
    const c = comMarca({ viva: true });
    const r = c.cli();
    assert.equal(r.rc, 1);
    assert.equal(r.j.erro, 'recurso_em_uso');
    assert.match(r.j.mensagem, new RegExp(`pid ${c.dono.pid}`));
    assert.equal(readFileSync(c.log, 'utf8'), '');
    assert.equal(c.tem(), false);
    assert.equal(existsSync(c.m.arq), true);
  });

  test('limpar-marca-ilegivel-com-conferencia-verde-limpa: a marca torta sai pela conferência, não pelo comando dela', () => {
    const c = comMarca();
    writeFileSync(c.m.arq, '{torto', { mode: 0o600 });
    const r = c.cli();
    assert.equal(r.rc, 0, r.out + r.err);
    assert.equal(existsSync(c.m.arq), false);
    assert.equal(c.tem(), true);
  });

  test('limpar-marca-de-outro-projeto-nao-e-vista: o mesmo nome em outro projeto é sem_marca e a marca dele não sai', () => {
    const c = comMarca();
    renameSync(c.m.arq, join(c.estado, 'guardada.json'));
    const dono = processoVivo();
    const outro = gravarMarca(c.a, { projeto: 'cccccccccccc', pid: dono.pid, inicio: dono.inicio });
    const r = c.cli();
    assert.equal(r.j.erro, 'sem_marca');
    assert.equal(existsSync(outro.arq), true);
  });

  test('limpar-le-a-config-da-raiz-do-checkout: rodar de uma subpasta usa o harness.config.json da raiz', () => {
    const c = comMarca();
    mkdirSync(join(c.e.dir, 'sub'), { recursive: true });
    const r = c.cli(undefined, {}, join(c.e.dir, 'sub'));
    assert.equal(r.rc, 0, r.out + r.err);
    assert.equal(readFileSync(c.log, 'utf8'), 'conferiu\n');
  });

  test('limpar-uso: sem nome, com nome a mais, nome fora da forma: uso rc 2, nada roda', () => {
    const c = comMarca();
    for (const args of [['recurso', 'limpar'], ['recurso', 'limpar', 'a', 'b'], ['recurso', 'limpar', 'a/b'], ['recurso', 'limpar', '..'], ['recurso', 'limpar', '.x']]) {
      const r = c.cli(args);
      assert.equal(r.rc, 2, args.join(' '));
      assert.equal(r.j.erro, 'uso');
    }
    assert.equal(readFileSync(c.log, 'utf8'), '');
  });

  test('limpar-sem-entrega-nao-roda-a-conferencia: sem entrega resolvível o contexto falha ANTES de a conferência rodar e a marca fica (ataque 19)', () => {
    const t = tmp('limpar-main-');
    const log = join(t, 'log.txt');
    writeFileSync(log, '');
    const e = ambiente({ branch: 'main', config: { gates: { suites: ["echo '# pass 1'"], restaurar: [{ arquivo: 'src/*', recurso: 'banco', comando: 'true', conferir: `echo conferiu >> ${log}` }] }, loop: { slots: 2 } } });
    const estado = join(t, 'estado');
    const a = { pasta: () => join(estado, 'sujo'), log, projeto: () => projetoDe(e.dir).projeto, dir: e.dir };
    const m = gravarMarca(a, { pid: spawnSync('true').pid, inicio: 'Mon Jan  1 00:00:00 2024' });
    const r = e.cli(['recurso', 'limpar', 'banco'], { extra: { GABARITO_ESTADO_DIR: estado } });
    assert.equal(r.rc !== 0, true, r.out + r.err);
    assert.equal(r.j.erro, 'entrega_nao_inferida');
    assert.equal(readFileSync(log, 'utf8'), '');
    assert.equal(existsSync(m.arq), true);
  });

  test('limpar-erro-inesperado-nao-vaza-o-caminho: o evento sai antes e a marca que não sai vira excecao sem o texto da exceção (MINOR 4 da T5)', () => {
    const c = comMarca();
    chmodSync(c.a.pasta(), 0o500);
    try {
      const r = c.cli();
      assert.equal(r.j.erro, 'excecao');
      assert.equal(r.out.includes(c.estado), false, 'nem o caminho da pasta de estado');
      assert.equal(r.out.includes('EACCES'), false);
      assert.equal(c.tem(), true, 'o evento foi gravado ANTES de tirar a marca');
      assert.equal(existsSync(c.m.arq), true);
    } finally {
      chmodSync(c.a.pasta(), 0o700);
    }
  });
});

const GATES = join(dirname(fileURLToPath(import.meta.url)), '..');
const url = (rel) => pathToFileURL(join(GATES, rel)).href;

describe('T11 correção r1', () => {
  test('viva-num-recurso-restaura: mutação VIVA que suja o banco reprova por VIVA e deixa o banco LIMPO, sem marca (aceite 3)', async () => {
    const a = amb();
    const viva = `echo teste >> ${a.log}; if grep -q MUT src/a.txt; then echo SUJO > ${a.banco}; fi; true`;
    const r = await a.gate({ mutacoes: [a.mut({ teste: viva })] });
    assert.equal(r.reprova, 1, texto(r));
    assert.match(texto(r), /mutação m1 VIVA/);
    assert.equal(a.log_().match(/^restauro$/gm)?.length, 1, 'o restauro rodou depois da mutação viva');
    assert.equal(a.banco_(), 'LIMPO\n');
    assert.equal(readFileSync(join(a.dir, 'src/a.txt'), 'utf8'), 'ORIG\n');
    assert.deepEqual(a.marcas(), []);
  });

  describe('prepararRecurso: retirarMarca falso', () => {
    const base = (a, dono, extra = {}) => ({ recurso: 'banco', projeto: a.projeto(), dir: a.pasta(), eu: { pid: process.pid, inicio: 'eu' }, raizAtual: a.dir, ...extra, ...(dono ?? {}) });
    const morta = () => ({ pid: spawnSync('true').pid, inicio: 'Mon Jan  1 00:00:00 2024' });

    test('retirar-falso-com-marca-viva-lanca-em-uso: a marca morta trocada por marca viva durante o restauro não é tirada nem seguida', async () => {
      const a = amb();
      const dono = processoVivo();
      const m = gravarMarca(a, morta());
      let chamadas = 0;
      const rodar = async (nome, cmd, cwd, o) => {
        chamadas++;
        renameSync(m.arq, `${m.arq}.velha`);
        gravarMarca(a, { pid: dono.pid, inicio: dono.inicio });
        return rodarShell(nome, cmd, cwd, o);
      };
      await assert.rejects(prepararRecurso({ ...base(a), rodar }), (e) => e.codigo === 'recurso_em_uso' && e.pid === dono.pid);
      assert.equal(chamadas, 1, 'restaurou 1 vez; a marca viva nunca é restaurada');
      assert.equal(JSON.parse(readFileSync(m.arq, 'utf8')).pid, dono.pid, 'a marca viva fica');
    });

    test('retirar-falso-com-outra-marca-morta-repete: lê de novo, restaura de novo e só então segue', async () => {
      const a = amb();
      const m = gravarMarca(a, morta());
      let chamadas = 0;
      const rodar = async (nome, cmd, cwd, o) => {
        chamadas++;
        if (chamadas === 1) { renameSync(m.arq, `${m.arq}.velha`); gravarMarca(a, { ...morta(), comando: `echo segunda >> ${a.log}` }); }
        return rodarShell(nome, cmd, cwd, o);
      };
      const r = await prepararRecurso({ ...base(a), rodar });
      assert.deepEqual(r, { ok: true, restaurado: true });
      assert.equal(chamadas, 2);
      assert.match(a.log_(), /segunda/, 'a 2ª marca restaurou com o comando dela');
      assert.equal(existsSync(m.arq), false, 'a marca só sai depois do segundo restauro');
    });

    test('retirar-falso-sem-fim-nao-gira: marca nova a cada volta devolve motivo, nunca laço', async () => {
      const a = amb();
      const m = gravarMarca(a, morta());
      let n = 0;
      const rodar = async (nome, cmd, cwd, o) => { n++; renameSync(m.arq, `${m.arq}.v${n}`); gravarMarca(a, morta()); return rodarShell(nome, cmd, cwd, o); };
      const r = await prepararRecurso({ ...base(a), rodar });
      assert.equal(r.ok, false);
      assert.match(r.motivo, /disputad/);
      assert.equal(n, 3);
    });
  });

  describe('corrida de 2 processos reais na marca MORTA', () => {
    const filho = (dir) => {
      const arq = join(dir, 'filho.mjs');
      writeFileSync(arq, `
import { prepararRecurso, abrirMarca, euMesmo, retirarMarca, lerMarca } from '${url('lib/restauro.mjs')}';
import { rodarShell } from '${url('scripts/gate-task.mjs')}';
import { readFileSync, writeFileSync } from 'node:fs';
const [papel, pasta, projeto, raiz, saida, atraso, mede, checar] = process.argv.slice(2);
const eu = euMesmo();
const res = { papel, pid: process.pid };
await new Promise((ok) => setTimeout(ok, Number(atraso)));
try {
  const a = { recurso: 'banco', projeto, dir: pasta, eu, raizAtual: raiz, rodar: rodarShell };
  await prepararRecurso(a);
  // quem volta de prepararRecurso segue para as suítes: com a marca de outro gate vivo no disco isso é o defeito (sem esperar o abrirMarca para pegá-lo)
  const l = lerMarca(pasta, projeto, 'banco');
  if (checar === '1' && l.estado === 'ok' && l.marca.pid !== process.pid) throw Object.assign(new Error('seguiu'), { codigo: 'seguiu_com_marca_viva', pid: l.marca.pid });
  const ab = await abrirMarca({ ...a, dados: { comando: 'true', arquivo: 'src/a.txt', raiz, sha256: '0'.repeat(64) } });
  if (!ab.ok) res.resultado = 'nao_abriu';
  else {
    res.resultado = 'mediu'; res.ini = Date.now();
    await new Promise((ok) => setTimeout(ok, Number(mede)));
    res.fim = Date.now();
    res.marcaDeQuem = lerMarca(pasta, projeto, 'banco').marca?.pid;
    retirarMarca(ab.arq, ab.impressao);
  }
} catch (e) { res.resultado = e.codigo ?? 'erro'; res.pidEmUso = e.pid; res.fim = Date.now(); }
writeFileSync(saida, JSON.stringify(res));
`);
      return arq;
    };
    const roda = (a, script, papel, { atraso, mede, restauro, checar }) => new Promise((ok, falha) => {
      const saida = join(a.t, `saida-${papel}.json`);
      const p = spawn('node', [script, papel, a.pasta(), a.projeto(), a.dir, saida, String(atraso), String(mede), checar ? '1' : '0'], { stdio: 'ignore', env: { ...process.env, ATRASO_RESTAURO: String(restauro) } });
      vivos.push(p);
      p.on('error', falha);
      p.on('exit', (rc) => (rc === 0 ? ok(JSON.parse(readFileSync(saida, 'utf8'))) : falha(new Error(`filho ${papel} rc ${rc}`))));
    });
    const comMorta = () => {
      const a = amb();
      gravarMarca(a, { pid: spawnSync('true').pid, inicio: 'Mon Jan  1 00:00:00 2024', comando: `sleep "$ATRASO_RESTAURO"; echo restauro >> ${a.log}` });
      return { a, script: filho(a.t) };
    };

    test('corrida-marca-morta-o-lento-nao-segue: B leu a marca morta e demora no restauro; A toma a marca e mede; B recebe recurso_em_uso e nunca mede (3 de 3 voltas)', async () => {
      for (let volta = 1; volta <= 3; volta++) {
        const { a, script } = comMorta();
        const [b, aa] = await Promise.all([
          roda(a, script, 'B', { atraso: 0, mede: 0, restauro: 3, checar: true }),
          roda(a, script, 'A', { atraso: 1500, mede: 3500, restauro: 0 }),
        ]);
        assert.equal(aa.resultado, 'mediu', `volta ${volta}: A mede`);
        assert.equal(b.resultado, 'recurso_em_uso', `volta ${volta}: B recusa em vez de seguir`);
        assert.equal(b.pidEmUso, aa.pid, `volta ${volta}: o pid citado é o de A`);
        assert.equal(b.fim < aa.fim, true, `volta ${volta}: B recebeu a recusa enquanto A ainda media`);
        assert.equal(aa.marcaDeQuem, aa.pid, `volta ${volta}: a marca de A ficou intacta durante a medição`);
        assert.equal(a.log_().match(/^restauro$/gm)?.length, 2, `volta ${volta}: os dois leram a marca morta e restauraram (o caminho disputado foi exercido)`);
        assert.deepEqual(a.marcas(), [], `volta ${volta}: nenhuma marca no fim`);
      }
    });

    test('corrida-marca-morta-simultanea-so-um-mede: 2 processos na mesma marca morta, sem folga: exatamente um mede, o outro recusa e as medições não se sobrepõem (3 de 3 voltas)', async () => {
      for (let volta = 1; volta <= 3; volta++) {
        const { a, script } = comMorta();
        const rs = await Promise.all([
          roda(a, script, 'A', { atraso: 0, mede: 1500, restauro: 0 }),
          roda(a, script, 'B', { atraso: 0, mede: 1500, restauro: 0 }),
        ]);
        const mediram = rs.filter((r) => r.resultado === 'mediu');
        const recusaram = rs.filter((r) => r.resultado === 'recurso_em_uso');
        assert.equal(mediram.length, 1, `volta ${volta}: ${JSON.stringify(rs)}`);
        assert.equal(recusaram.length, 1, `volta ${volta}: ${JSON.stringify(rs)}`);
        assert.equal(recusaram[0].pidEmUso, mediram[0].pid);
        assert.equal(mediram[0].marcaDeQuem, mediram[0].pid);
        assert.deepEqual(a.marcas(), []);
      }
    });
  });

  test('cli-recurso-em-uso-sai-com-rc-3: gate-task.mjs com marca de gate vivo imprime GATE RECURSO_EM_USO, sai com 3 e não cita o clone (R4)', () => {
    const a = amb();
    const dono = processoVivo();
    gravarMarca(a, { pid: dono.pid, inicio: dono.inicio });
    const mutf = join(a.t, 'mut.json');
    writeFileSync(mutf, JSON.stringify([a.mut()]));
    const r = spawnSync('node', [join(GATES, 'scripts/gate-task.mjs'), a.dir, a.base, '--card', 'GM-10', '--suite', conta(), '--mut', mutf], { encoding: 'utf8', env: { ...process.env, GABARITO_ESTADO_DIR: a.estado } });
    assert.equal(r.status, 3, r.stdout + r.stderr);
    assert.match(r.stdout, /^GATE RECURSO_EM_USO: recurso_em_uso: .*banco.*pid \d+/m);
    assert.equal(r.stdout.includes(a.dir), false, 'nunca o caminho do clone');
    assert.equal(a.log_().includes('restauro'), false);
  });

  test('mutacao-pula-recurso-sujo: o 1º restauro falha, a 2ª mutação do mesmo recurso nem roda e o aviso diz por quê (R1)', async () => {
    const a = amb({ comando: 'exit 1' });
    const r = await a.gate({ mutacoes: [a.mut(), a.mut({ nome: 'm2', para: 'MUT2' })] });
    assert.match(texto(r), /mutação m2 não rodou: o recurso banco ficou sujo numa mutação anterior deste gate/);
    assert.equal(a.log_().match(/^teste$/gm)?.length, 2, 'só o basal e a m1 rodaram o teste; a m2 não');
    assert.equal(a.marcas().length, 1, 'a marca fica para recurso limpar');
    assert.equal(r.mutacoes, 1);
  });

  test('sem-vaga-js-o-gate-sem-recurso-segue-e-com-recurso-diz-a-causa: dist/vaga.js ausente no gate e em recurso limpar, por script real (aprendizado 6)', () => {
    const t = tmp('sem-vaga-');
    for (const d of ['scripts', 'lib', 'dist']) mkdirSync(join(t, d));
    for (const f of ['scripts/gate-task.mjs', 'scripts/loop-recurso.mjs']) copyFileSync(join(GATES, f), join(t, f));
    for (const f of readdirSync(join(GATES, 'lib'))) copyFileSync(join(GATES, 'lib', f), join(t, 'lib', f));
    for (const f of readdirSync(join(GATES, 'dist'))) if (f !== 'vaga.js' && f.endsWith('.js')) copyFileSync(join(GATES, 'dist', f), join(t, 'dist', f));
    assert.equal(existsSync(join(t, 'dist/vaga.js')), false);
    const gate = join(t, 'scripts/gate-task.mjs');

    // sem recurso: o gate roda como sempre
    const sem = repo();
    commit(sem.dir, 'src/c.txt', 'c\n');
    const r1 = spawnSync('node', [gate, sem.dir, sem.base, '--card', 'GM-10', '--suite', conta()], { encoding: 'utf8' });
    assert.equal(r1.status, 0, r1.stdout + r1.stderr);
    assert.match(r1.stdout, /GATE VERDE/);

    // com recurso: reprova dizendo a causa, nada é mutado
    const a = amb();
    const mutf = join(a.t, 'mut.json');
    writeFileSync(mutf, JSON.stringify([a.mut()]));
    const r2 = spawnSync('node', [gate, a.dir, a.base, '--card', 'GM-10', '--suite', conta(), '--mut', mutf], { encoding: 'utf8', env: { ...process.env, GABARITO_ESTADO_DIR: a.estado } });
    assert.equal(r2.status, 1, r2.stdout + r2.stderr);
    assert.match(r2.stdout, /dist\/vaga\.js ausente/);
    assert.equal(a.log_().includes('teste'), false, 'nenhuma mutação rodou');
    assert.equal(readFileSync(join(a.dir, 'src/a.txt'), 'utf8'), 'ORIG\n');

    // recurso limpar: recusa com a causa, nada roda
    const ent = join(t, 'limpar.mjs');
    writeFileSync(ent, `
import { recurso } from '${pathToFileURL(join(t, 'scripts/loop-recurso.mjs')).href}';
import { execFileSync } from 'node:child_process';
class Falha extends Error { constructor(erro, msg, extra, rc) { super(msg); this.erro = erro; this.rc = rc; } }
const deps = { cwd: process.argv[2], env: process.env, Falha, flags: {}, rodar: async (c, args) => { try { return { rc: 0, stdout: execFileSync(c, args, { encoding: 'utf8' }) }; } catch { return { rc: 1, stdout: '' }; } }, contexto: () => { throw new Error('nada deveria rodar'); } };
try { await recurso(deps, ['limpar', 'banco']); console.log('SEGUIU'); } catch (e) { console.log(JSON.stringify({ erro: e.erro, msg: e.message })); }
`);
    const r3 = spawnSync('node', [ent, a.dir], { encoding: 'utf8', env: { ...process.env, GABARITO_ESTADO_DIR: a.estado } });
    const j = JSON.parse(r3.stdout.trim().split('\n').pop());
    assert.equal(j.erro, 'estado_ilegivel', r3.stdout + r3.stderr);
    assert.match(j.msg, /dist\/vaga\.js ausente/);
  });

  test('limpar-marca-mudou-recusa: a conferência troca a marca; rc 1, marca_mudou, 0 eventos e a marca nova fica (R2)', () => {
    const t = tmp('limpar-mudou-');
    const conferir = 'for f in "$GABARITO_ESTADO_DIR"/sujo/*.banco.json; do echo trocada > "$f"; done';
    const e = ambiente({ config: { gates: { suites: ["echo '# pass 1'"], restaurar: [{ arquivo: 'src/*', recurso: 'banco', comando: 'true', conferir }] }, loop: { slots: 2 } } });
    const estado = join(t, 'estado');
    const a = { pasta: () => join(estado, 'sujo'), log: join(t, 'log.txt'), projeto: () => projetoDe(e.dir).projeto, dir: e.dir };
    const m = gravarMarca(a, { pid: spawnSync('true').pid, inicio: 'Mon Jan  1 00:00:00 2024' });
    const r = e.cli(['recurso', 'limpar', 'banco'], { cwd: e.dir, extra: { GABARITO_ESTADO_DIR: estado } });
    assert.equal(r.rc, 1, r.out + r.err);
    assert.equal(r.j.erro, 'marca_mudou');
    assert.equal(e.tipos().includes('recurso.limpo'), false, '0 eventos');
    assert.equal(readFileSync(m.arq, 'utf8').trim(), 'trocada', 'a marca nova fica');
  });
});
