// GM-37 T1 (REQ-GAT-1): a marca de gate morto sai de forma atômica. Processos reais; o filho segura numa chamada de `fs` por um módulo de `node --import`
// (nenhum gancho no produto). Nenhuma cena depende de relógio: quem segura avisa por arquivo e só continua quando o teste libera.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { avisoDaRetirada, impressao, retirarMarca, euMesmo, projetoDe, tomarTrava } from '../lib/restauro.mjs';
import { avaliar } from '../scripts/gate-task.mjs';
import { criarExclusivo, lerProcesso } from '../dist/vaga.js';
import { ambiente, planoDe, CONFIG_PADRAO, SCRIPT } from './_loop-cli-helpers.mjs';
import { Falha, carregarPlano, contexto, lerDiarioEstrito } from '../scripts/loop.mjs';
import { rodarProcesso } from '../scripts/loop-vaga.mjs';
import { recurso as recursoLimpar } from '../scripts/loop-recurso.mjs';

const GATES = join(dirname(fileURLToPath(import.meta.url)), '..');
const url = (rel) => pathToFileURL(join(GATES, rel)).href;
const sha = (txt) => createHash('sha256').update(txt).digest('hex');
const tmp = (p) => mkdtempSync(join(tmpdir(), p));
const dorme = (ms) => new Promise((ok) => setTimeout(ok, ms));
const PROJETO = '0123456789ab';
const vivos = [];
after(() => { for (const p of vivos) { try { p.kill('SIGKILL'); } catch { /* já saiu */ } } });

/** Espera a condição (sem relógio na prova: o prazo só impede o teste de ficar preso). */
async function espera(cond, que, ms = 40000) {
  const fim = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > fim) throw new Error(`não chegou: ${que}`);
    await dorme(10);
  }
}

/** O módulo `--import` do filho: segura nas chamadas de `fs` da cena e só segue quando o teste cria `<papel>.liberar.<k>` (ou `liberar-tudo`). */
const PRE = `
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
const { GM_MODO: modo, GM_SINAIS: sin, GM_PAPEL: papel } = process.env;
const max = Number(process.env.GM_PAUSAS ?? 1);
const orig = { unlink: fs.unlinkSync, rename: fs.renameSync, link: fs.linkSync, open: fs.openSync };
const existe = fs.existsSync; const grava = fs.writeFileSync;
const fam = (p) => typeof p === 'string' && /\\.banco\\.json(\\.|$)/.test(p);
const marca = (p) => typeof p === 'string' && p.endsWith('.banco.json');
let k = 0;
const cel = new Int32Array(new SharedArrayBuffer(4));
const segura = () => {
  if (k >= max) return;
  k++;
  grava(join(sin, papel + '.parado.' + k), '');
  const lim = Date.now() + 60000;
  while (!existe(join(sin, papel + '.liberar.' + k)) && !existe(join(sin, 'liberar-tudo')) && Date.now() < lim) Atomics.wait(cel, 0, 0, 5);
};
if (modo === 'unlink-marca') {
  fs.unlinkSync = (p) => { if (marca(p)) segura(); return orig.unlink(p); };
} else if (modo === 'tudo') {
  fs.unlinkSync = (p) => { if (fam(p)) segura(); return orig.unlink(p); };
  fs.renameSync = (a, b) => { if (fam(a) || fam(b)) segura(); return orig.rename(a, b); };
  fs.linkSync = (a, b) => { if (fam(a) || fam(b)) segura(); return orig.link(a, b); };
  fs.openSync = (p, f, ...r) => { if (f === 'wx' && fam(p)) segura(); return orig.open(p, f, ...r); };
}
syncBuiltinESMExports();
`;

/** O gate de mentira: o mesmo caminho do gate (prepararRecurso, abrirMarca, mede, retirarMarca), com a medição presa até o teste criar `fim`. */
const filhoFonte = () => `
import { prepararRecurso, abrirMarca, euMesmo, retirarMarca, lerMarca } from '${url('lib/restauro.mjs')}';
import { rodarShell } from '${url('scripts/gate-task.mjs')}';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const { papel, pasta, projeto, raiz, sinais } = JSON.parse(process.env.FILHO);
const eu = euMesmo();
const res = { papel, pid: process.pid };
try {
  const a = { recurso: 'banco', projeto, dir: pasta, eu, raizAtual: raiz, rodar: rodarShell };
  await prepararRecurso(a);
  const ab = await abrirMarca({ ...a, dados: { comando: 'true', arquivo: 'src/a.txt', raiz, sha256: '${sha('ORIG\n')}' } });
  if (!ab.ok) { res.resultado = 'nao_abriu'; res.motivo = ab.motivo; } else {
    res.resultado = 'mediu';
    writeFileSync(join(sinais, papel + '.mede'), '');
    const lim = Date.now() + 60000;
    while (!existsSync(join(sinais, 'fim')) && Date.now() < lim) await new Promise((ok) => setTimeout(ok, 5));
    res.marcaDeQuem = lerMarca(pasta, projeto, 'banco').marca?.pid;
    retirarMarca(ab.arq, ab.impressao, eu);
  }
} catch (e) { res.resultado = e.codigo ?? ('erro:' + (e.code ?? e.message)); res.pidEmUso = e.pid; }
writeFileSync(join(sinais, papel + '.res.json'), JSON.stringify(res));
`;

/** Pasta de estado com uma marca MORTA do recurso `banco` e o arquivo original no lugar. */
function amb() {
  const t = tmp('marca-atomica-');
  const pasta = join(t, 'estado', 'sujo');
  const sinais = join(t, 'sinais');
  const raiz = join(t, 'raiz');
  for (const d of [pasta, sinais, join(raiz, 'src')]) mkdirSync(d, { recursive: true, mode: 0o700 });
  writeFileSync(join(raiz, 'src/a.txt'), 'ORIG\n');
  writeFileSync(join(t, 'pre.mjs'), PRE);
  writeFileSync(join(t, 'filho.mjs'), filhoFonte());
  const arq = join(pasta, `${PROJETO}.banco.json`);
  const morta = { projeto: PROJETO, recurso: 'banco', comando: 'true', arquivo: 'src/a.txt', raiz, sha256: sha('ORIG\n'), pid: spawnSync('true').pid, inicio: 'Mon Jan  1 00:00:00 2024', em: 1 };
  assert.equal(criarExclusivo(arq, morta), true);
  const a = {
    t, pasta, sinais, raiz, arq,
    sinal: (n) => join(sinais, n),
    tem: (n) => existsSync(join(sinais, n)),
    libera: (papel, k) => writeFileSync(join(sinais, `${papel}.liberar.${k}`), ''),
    fim: () => writeFileSync(join(sinais, 'fim'), ''),
    soltaTudo: () => { writeFileSync(join(sinais, 'liberar-tudo'), ''); writeFileSync(join(sinais, 'fim'), ''); },
    restos: () => readdirSync(pasta).sort(),
    filho(papel, { modo, pausas = 1 } = {}) {
      const env = { ...process.env, GABARITO_ESTADO_DIR: join(t, 'estado'), FILHO: JSON.stringify({ papel, pasta, projeto: PROJETO, raiz, sinais }), GM_SINAIS: sinais, GM_PAPEL: papel, GM_PAUSAS: String(pausas) };
      if (modo !== undefined) env.GM_MODO = modo;
      const p = spawn(process.execPath, [...(modo === undefined ? [] : ['--import', join(t, 'pre.mjs')]), join(t, 'filho.mjs')], { stdio: ['ignore', 'ignore', 'inherit'], env });
      vivos.push(p);
      const saiu = new Promise((ok) => p.on('exit', (rc, sig) => ok({ rc, sig })));
      const res = () => (existsSync(join(sinais, `${papel}.res.json`)) ? JSON.parse(readFileSync(join(sinais, `${papel}.res.json`), 'utf8')) : null);
      return {
        papel, p, pid: p.pid, saiu, res,
        parado: (k) => existsSync(join(sinais, `${papel}.parado.${k}`)),
        mede: () => existsSync(join(sinais, `${papel}.mede`)),
        // o filho "decidiu" quando mede ou já tem resultado final
        decidiu: () => existsSync(join(sinais, `${papel}.mede`)) || existsSync(join(sinais, `${papel}.res.json`)),
      };
    },
  };
  return a;
}

const final = async (...fs) => { const r = await Promise.all(fs.map((f) => f.saiu)); for (const x of r) assert.equal(x.rc, 0, JSON.stringify(x)); return fs.map((f) => f.res()); };

/** Exatamente 1 mediu, os outros receberam recurso_em_uso citando quem mediu, e a marca lida no fim da medição era de quem mediu. */
function umMedeOsOutrosRecusam(rs, que) {
  const mediram = rs.filter((r) => r.resultado === 'mediu');
  const recusaram = rs.filter((r) => r.resultado === 'recurso_em_uso');
  assert.equal(mediram.length, 1, `${que}: exatamente 1 mede: ${JSON.stringify(rs)}`);
  assert.equal(recusaram.length, rs.length - 1, `${que}: os outros recebem recurso_em_uso (nenhum ENOENT): ${JSON.stringify(rs)}`);
  assert.equal(mediram[0].marcaDeQuem, mediram[0].pid, `${que}: a marca no fim da medição é de quem mediu`);
  for (const r of recusaram) assert.equal(r.pidEmUso, mediram[0].pid, `${que}: o pid citado é o de quem mediu`);
}

describe('retirada da marca de gate morto, atômica (REQ-GAT-1, GM-37 T1)', () => {
  test('corrida-pausa-antes-de-apagar: B segura antes de apagar a marca morta; A chega e mede: 1 mediu, 1 recurso_em_uso, e a marca lida no fim é de quem mediu', async () => {
    const a = amb();
    try {
      const B = a.filho('B', { modo: 'unlink-marca', pausas: 1 });
      await espera(() => B.parado(1), 'B parado antes de apagar');
      const A = a.filho('A');
      await espera(() => A.decidiu(), 'A mediu ou foi recusado');
      a.libera('B', 1);
      await espera(() => B.decidiu(), 'B mediu ou foi recusado');
      a.fim();
      umMedeOsOutrosRecusam(await final(A, B), 'cena 1');
      assert.deepEqual(a.restos(), [], 'nenhuma marca nem trava no fim');
    } finally { a.soltaTudo(); }
  });

  test('corrida-dois-seguram-juntos: A e B seguram no mesmo ponto: o mesmo resultado, e nenhum cai com ENOENT', async () => {
    const a = amb();
    try {
      const A = a.filho('A', { modo: 'unlink-marca', pausas: 1 });
      const B = a.filho('B', { modo: 'unlink-marca', pausas: 1 });
      // quem não ficou parado já foi recusado: os dois estão parados ou decididos
      await espera(() => (A.parado(1) || A.decidiu()) && (B.parado(1) || B.decidiu()) && (A.parado(1) || B.parado(1)), 'os dois no ponto');
      for (const f of [A, B]) if (f.parado(1)) a.libera(f.papel, 1);
      await espera(() => A.decidiu() && B.decidiu(), 'os dois decididos');
      a.fim();
      umMedeOsOutrosRecusam(await final(A, B), 'cena 2');
      assert.deepEqual(a.restos(), []);
    } finally { a.soltaTudo(); }
  });

  test('corrida-tres-processos: A já mede; B segura depois do restauro e antes de criar a trava; C chega a cada parada de B: todos recebem recurso_em_uso e a marca de A fica igual em bytes', async () => {
    const a = amb();
    try {
      const B = a.filho('B', { modo: 'tudo', pausas: 99 });
      await espera(() => B.parado(1), 'B parado depois do restauro, na 1ª escrita no disco');
      const A = a.filho('A');
      await espera(() => A.decidiu(), 'A mede');
      assert.equal(A.mede(), true, 'A mede (B ainda não tocou na marca)');
      const bytesDeA = readFileSync(a.arq);
      let paradas = 0;
      for (let k = 1; ; k++) {
        await espera(() => B.parado(k) || B.decidiu(), `B parado ${k} ou decidido`);
        if (!B.parado(k)) break;
        paradas++;
        const C = a.filho(`C${k}`);
        await espera(() => C.decidiu(), `C${k} decidiu`);
        assert.equal(C.mede(), false, `C${k} não mede com a marca de A no disco (parada ${k} de B)`);
        assert.deepEqual(readFileSync(a.arq), bytesDeA, `a marca de A fica igual em bytes (parada ${k} de B)`);
        const [rc] = await final(C);
        assert.equal(rc.resultado, 'recurso_em_uso', `C${k}`);
        assert.equal(rc.pidEmUso, A.pid, `C${k} cita A`);
        a.libera('B', k);
      }
      assert.equal(paradas >= 1, true, 'B parou ao menos 1 vez');
      assert.equal(B.mede(), false, 'B não mede com a marca de A');
      assert.deepEqual(readFileSync(a.arq), bytesDeA, 'a marca de A fica igual em bytes no fim');
      a.fim();
      const [ra, rb] = await final(A, B);
      assert.equal(ra.resultado, 'mediu');
      assert.equal(ra.marcaDeQuem, A.pid);
      assert.equal(rb.resultado, 'recurso_em_uso');
      assert.equal(rb.pidEmUso, A.pid);
    } finally { a.soltaTudo(); }
  });

  test('morte-com-a-trava: quem tem a trava morre (SIGKILL) e 2 chegam juntos: 1 mede e 1 recusa; a trava que sobra não impede o gate seguinte', async () => {
    const a = amb();
    try {
      const B = a.filho('B', { modo: 'unlink-marca', pausas: 1 });
      await espera(() => B.parado(1), 'B parado com a trava');
      assert.equal(a.restos().some((n) => n.includes('.trava.')), true, 'B tem a trava no disco');
      B.p.kill('SIGKILL');
      await B.saiu; // morto e recolhido: o ps não o vê mais
      assert.equal(a.restos().some((n) => n.includes('.trava.')), true, 'a trava de B sobrou');
      const A = a.filho('A');
      const C = a.filho('C');
      await espera(() => A.decidiu() && C.decidiu(), 'A e C decidiram');
      a.fim();
      umMedeOsOutrosRecusam(await final(A, C), 'cena 4');
      assert.deepEqual(a.restos(), [], 'nada sobra: nem marca, nem a trava de B');
      // o gate seguinte, sem marca nem trava: mede
      const D = a.filho('D');
      await espera(() => D.decidiu(), 'D decidiu');
      a.fim();
      const [rd] = await final(D);
      assert.equal(rd.resultado, 'mediu');
    } finally { a.soltaTudo(); }
  });

  test('gate-so-com-marca-morta: um gate só, marca morta: restaura, tira e mede, como hoje (cena 6), sem trava no fim', async () => {
    const a = amb();
    try {
      const A = a.filho('A');
      await espera(() => A.decidiu(), 'A mede');
      a.fim();
      const [r] = await final(A);
      assert.equal(r.resultado, 'mediu');
      assert.equal(r.marcaDeQuem, A.pid);
      assert.deepEqual(a.restos(), []);
    } finally { a.soltaTudo(); }
  });
});

/** Uma trava de geração `n` feita à mão para a marca `arq` com a impressão lida, como se fosse de outro processo. */
function travaDe(arq, lida, n, dono) {
  const arqTrava = `${arq}.trava.${sha(String(lida)).slice(0, 16)}.${n}`;
  assert.equal(criarExclusivo(arqTrava, dono), true);
  return arqTrava;
}

/** Um processo vivo que não é este teste: `{ pid, inicio }`. */
function processoVivo() {
  const p = spawn('sleep', ['120'], { stdio: 'ignore' });
  vivos.push(p);
  const l = lerProcesso(p.pid);
  assert.equal(l.estado, 'vivo');
  return { pid: p.pid, inicio: l.inicio };
}

describe('retirarMarca e recurso limpar diante da trava de outro processo vivo', () => {
  test('retirar-em-uso-nao-e-tirou: retirarMarca com a trava de outro processo vivo: o retorno não é true, traz o pid, e a marca fica igual em bytes', () => {
    const a = amb();
    const eu = euMesmo();
    const dono = processoVivo();
    const lida = impressao(a.arq);
    const bytes = readFileSync(a.arq);
    travaDe(a.arq, lida, 1, dono);
    const r = retirarMarca(a.arq, lida, eu);
    assert.notEqual(r, true, 'não tirou');
    assert.notEqual(r, false, 'não é "outro trocou a marca": a marca é a mesma e está em uso');
    assert.equal(r.pid, dono.pid, 'traz o pid de quem tem a trava');
    assert.deepEqual(readFileSync(a.arq), bytes, 'a marca fica igual em bytes');
    const dir = a.restos().filter((n) => n.includes('.trava.'));
    assert.equal(dir.length, 1, 'a trava de outro não é removida por quem foi recusado');
  });

  test('retirar-trava-de-dono-morto-nao-segura: trava de processo morto: a geração seguinte é criada, a marca sai e as travas saem depois', () => {
    const a = amb();
    const eu = euMesmo();
    const lida = impressao(a.arq);
    travaDe(a.arq, lida, 1, { pid: spawnSync('true').pid, inicio: 'Mon Jan  1 00:00:00 2024' });
    assert.equal(retirarMarca(a.arq, lida, eu), true);
    assert.deepEqual(a.restos(), [], 'marca e travas fora');
  });

  test('retirar-marca-trocada-fica: a marca de outro não é a lida: retorna false, a marca fica e a trava sai', () => {
    const a = amb();
    const eu = euMesmo();
    const bytes = readFileSync(a.arq);
    assert.equal(retirarMarca(a.arq, 'b:outra-coisa', eu), false);
    assert.deepEqual(readFileSync(a.arq), bytes);
    assert.deepEqual(a.restos().filter((n) => n.includes('.trava.')), []);
  });

  test('limpar-em-uso-nao-grava: recurso limpar com a trava de outro processo vivo: recurso_em_uso e nenhum recurso.limpo no diário', () => {
    const t = tmp('limpar-trava-');
    const e = ambiente({ config: { gates: { suites: ["echo '# pass 1'"], restaurar: [{ arquivo: 'src/*', recurso: 'banco', comando: 'true', conferir: 'true' }] }, loop: { slots: 2 } } });
    const estado = join(t, 'estado');
    const pasta = join(estado, 'sujo');
    mkdirSync(pasta, { recursive: true, mode: 0o700 });
    const proj = projetoDe(e.dir).projeto;
    const arq = join(pasta, `${proj}.banco.json`);
    const morta = { projeto: proj, recurso: 'banco', comando: 'true', arquivo: 'a.txt', raiz: e.dir, sha256: sha('x'), pid: spawnSync('true').pid, inicio: 'Mon Jan  1 00:00:00 2024', em: 1 };
    assert.equal(criarExclusivo(arq, morta), true);
    const dono = processoVivo();
    travaDe(arq, impressao(arq), 1, dono);
    const bytes = readFileSync(arq);
    const antes = JSON.stringify(e.eventos());
    const r = e.cli(['recurso', 'limpar', 'banco'], { cwd: e.dir, extra: { GABARITO_ESTADO_DIR: estado } });
    assert.equal(r.rc, 1, r.out + r.err);
    assert.equal(r.j.erro, 'recurso_em_uso', r.out + r.err);
    assert.equal(r.j.pid, dono.pid);
    assert.equal(e.tipos().includes('recurso.limpo'), false, 'nenhum recurso.limpo');
    assert.equal(JSON.stringify(e.eventos()), antes, 'o diário fica igual');
    assert.deepEqual(readFileSync(arq), bytes, 'a marca fica igual em bytes');
  });
});

describe('o gate diante da trava de outro processo vivo no fim', () => {
  const g = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8' });

  /** O gate real mede, e o "teste da mutação" planta a trava da retirada com `conteudoDaTrava` para a marca que ele gravou (a retirada final tem de recusar). */
  const rodaGate = async (conteudoDaTrava) => {
    const dir = tmp('marca-atomica-repo-');
    g(dir, 'init', '-q', '-b', 'main');
    g(dir, 'config', 'user.email', 't@t');
    g(dir, 'config', 'user.name', 't');
    g(dir, 'config', 'commit.gpgsign', 'false');
    mkdirSync(join(dir, 'src'));
    writeFileSync(join(dir, 'src/a.txt'), 'ORIG\n');
    g(dir, 'add', 'src');
    g(dir, 'commit', '-q', '-m', 'chore: base');
    const base = g(dir, 'rev-parse', 'HEAD').trim();
    g(dir, 'checkout', '-q', '-b', 'wt/GM-10-3');
    const t = tmp('marca-atomica-gate-');
    const estado = join(t, 'estado');
    const planta = join(t, 'planta.mjs');
    writeFileSync(planta, `
import { readdirSync, readFileSync, linkSync, writeFileSync, unlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
const pasta = join(process.argv[2], 'sujo');
const sha = (x) => createHash('sha256').update(x).digest('hex');
for (const f of readdirSync(pasta).filter((n) => n.endsWith('.banco.json'))) {
  const arq = join(pasta, f);
  const imp = 'b:' + sha(readFileSync(arq));
  const alvo = arq + '.trava.' + sha(imp).slice(0, 16) + '.1';
  const tmp = alvo + '.planta';
  writeFileSync(tmp, ${JSON.stringify(JSON.stringify(conteudoDaTrava))} + '\\n');
  try { linkSync(tmp, alvo); } catch { /* já plantada */ }
  unlinkSync(tmp);
}
`);
    const cfg = { gates: { restaurar: [{ arquivo: 'src/*.txt', recurso: 'banco', comando: 'true', conferir: 'true' }] } };
    writeFileSync(join(dir, 'harness.config.json'), JSON.stringify(cfg));
    g(dir, 'add', 'harness.config.json');
    g(dir, 'commit', '-q', '-m', 'chore(GM-10): config');
    writeFileSync(join(dir, 'src/c.txt'), 'c\n');
    g(dir, 'add', 'src/c.txt');
    g(dir, 'commit', '-q', '-m', 'feat(GM-10): x');
    const mut = { nome: 'm1', arquivo: 'src/a.txt', de: 'ORIG', para: 'MUT', teste: `node ${planta} ${estado}; grep -q ORIG src/a.txt` };
    const suite = { nome: 'ok', cmd: "echo 'ℹ tests 3'; echo 'ℹ pass 3'; echo 'ℹ fail 0'" };
    const r = await avaliar({ wt: dir, base, minMs: 0, env: { ...process.env, GABARITO_ESTADO_DIR: estado }, mutacoes: [mut], suites: [suite] });
    return { relato: r.relato.join('\n'), marcaFica: readdirSync(join(estado, 'sujo')).some((n) => n.endsWith('.banco.json')) };
  };

  test('gate-retirada-em-uso-nao-diz-restaurado: a trava de outro gate vivo aparece depois da medição: o relato não diz "restaurado e conferido", cita o pid e a marca fica', async () => {
    const dono = processoVivo();
    const { relato, marcaFica } = await rodaGate({ pid: dono.pid, inicio: dono.inicio });
    assert.doesNotMatch(relato, /recurso banco restaurado e conferido/);
    assert.match(relato, new RegExp(`recurso banco restaurado; a retirada da marca está em uso pelo gate de pid ${dono.pid} e a marca fica`));
    assert.equal(marcaFica, true, 'a marca fica');
  });

  test('gate-trava-ilegivel-no-fim: a trava da retirada que não se lê: o relato não diz "restaurado e conferido", diz que a trava está ilegível e aponta o limpar, sem pid 0; a marca fica', async () => {
    const { relato, marcaFica } = await rodaGate('lixo');
    assert.doesNotMatch(relato, /recurso banco restaurado e conferido/);
    assert.match(relato, /recurso banco restaurado; a retirada da marca está com a trava da retirada ilegível/);
    assert.match(relato, /recurso limpar banco/);
    assert.doesNotMatch(relato, /pid 0/);
    assert.doesNotMatch(relato, /limpar banco e a marca fica/, 'o texto da trava ilegível não ganha o rabicho do pid');
    assert.equal(marcaFica, true, 'a marca fica');
  });
});

// ── correção r2: trava ilegível, releitura sob a trava, retorno da retirada ──────────────────────────────────────────────────────────────────────────────────────

/** Uma trava de geração `n` com bytes que não são JSON de dono. */
function travaIlegivelDe(arq, lida, n) {
  const arqTrava = `${arq}.trava.${sha(String(lida)).slice(0, 16)}.${n}`;
  writeFileSync(arqTrava, 'lixo\n');
  return arqTrava;
}

describe('trava ilegível não se supõe morta, e o limpar é a saída', () => {
  test('retirar-trava-ilegivel-recusa: a trava que não se lê: retirarMarca não devolve true nem false, traz pid 0, a marca e a trava ficam iguais em bytes e nada é gravado', () => {
    const a = amb();
    const eu = euMesmo();
    const lida = impressao(a.arq);
    const bytes = readFileSync(a.arq);
    const trava = travaIlegivelDe(a.arq, lida, 1);
    const antes = a.restos();
    const r = retirarMarca(a.arq, lida, eu);
    assert.notEqual(r, true, 'não tirou');
    assert.notEqual(r, false, 'não é "outro trocou a marca"');
    assert.equal(r.pid, 0);
    assert.deepEqual(readFileSync(a.arq), bytes, 'a marca fica igual em bytes');
    assert.equal(readFileSync(trava, 'utf8'), 'lixo\n', 'a trava ilegível não é apagada por quem foi recusado');
    assert.deepEqual(a.restos(), antes, 'nada novo na pasta');
  });

  test('preparar-trava-ilegivel-diz-ilegivel: o gate diante da trava que não se lê recusa com recurso_em_uso, diz que a trava está ilegível e aponta o limpar, sem "pid 0"', async () => {
    const a = amb();
    const lida = impressao(a.arq);
    travaIlegivelDe(a.arq, lida, 1);
    const { prepararRecurso } = await import('../lib/restauro.mjs');
    const { rodarShell } = await import('../scripts/gate-task.mjs');
    await assert.rejects(
      prepararRecurso({ recurso: 'banco', projeto: PROJETO, dir: a.pasta, eu: euMesmo(), raizAtual: a.raiz, rodar: rodarShell }),
      (e) => {
        assert.equal(e.codigo, 'recurso_em_uso');
        assert.match(e.message, /trava da retirada ilegível/);
        assert.match(e.message, /recurso limpar banco/);
        assert.doesNotMatch(e.message, /pid 0/);
        return true;
      },
    );
    assert.equal(existsSync(a.arq), true, 'a marca fica');
  });

  test('aviso-da-retirada: true não avisa; false diz que outro trocou a marca; {pid} cita o pid; {pid: 0} diz ilegível e aponta o limpar', () => {
    assert.equal(avisoDaRetirada(true, 'banco'), null);
    assert.match(avisoDaRetirada(false, 'banco'), /foi trocada por outro gate e fica/);
    assert.match(avisoDaRetirada({ pid: 4242 }, 'banco'), /a marca do recurso banco fica: a retirada está em uso pelo gate de pid 4242/);
    const ilegivel = avisoDaRetirada({ pid: 0 }, 'banco');
    assert.match(ilegivel, /trava da retirada ilegível/);
    assert.match(ilegivel, /recurso limpar banco/);
    assert.doesNotMatch(ilegivel, /pid 0/);
  });
});

/** O recurso `limpar` do CLI real, com a marca de um gate morto e (se pedido) um `ps` de mentira no PATH. `conferir` recebe a pasta dos sinais. */
function ambLimpar(conferir = () => 'true') {
  const t = tmp('limpar-r2-');
  const sinais = join(t, 'sinais');
  mkdirSync(sinais);
  const e = ambiente({ config: { gates: { suites: ["echo '# pass 1'"], restaurar: [{ arquivo: 'src/*', recurso: 'banco', comando: 'true', conferir: conferir(sinais) }] }, loop: { slots: 2 } } });
  const estado = join(t, 'estado');
  const pasta = join(estado, 'sujo');
  mkdirSync(pasta, { recursive: true, mode: 0o700 });
  const proj = projetoDe(e.dir).projeto;
  const arq = join(pasta, `${proj}.banco.json`);
  const marca = (pid, inicio) => ({ projeto: proj, recurso: 'banco', comando: 'true', arquivo: 'a.txt', raiz: e.dir, sha256: sha('x'), pid, inicio, em: 1 });
  const morta = () => marca(spawnSync('true').pid, 'Mon Jan  1 00:00:00 2024');
  /** `ps` de mentira: o corpo roda a cada chamada e o `ps` de verdade responde. */
  const psDeMentira = (corpo) => {
    const bin = join(t, 'bin');
    mkdirSync(bin, { recursive: true });
    const real = execFileSync('which', ['ps'], { encoding: 'utf8' }).trim();
    // o `ps` do produto roda com ambiente próprio (só PATH, LC_ALL, TZ): os caminhos entram no texto do script
    const texto = corpo.replaceAll('$SINAIS', sinais).replaceAll('$ARQ', arq).replaceAll('$PASTA', pasta);
    writeFileSync(join(bin, 'ps'), `#!/bin/sh\n${texto}\nexec ${real} "$@"\n`, { mode: 0o755 });
    return bin;
  };
  const cli = (extra = {}) => e.cli(['recurso', 'limpar', 'banco'], { cwd: e.dir, extra: { GABARITO_ESTADO_DIR: estado, ...extra } });
  return { t, e, estado, pasta, arq, sinais, proj, marca, morta, psDeMentira, cli, comPs: (bin) => cli({ PATH: `${bin}:${e.env.PATH}` }) };
}

describe('recurso limpar sob a trava', () => {
  test('limpar-trava-ilegivel-sai: a trava que não se lê não prende o limpar: ele apaga essa geração, grava recurso.limpo, tira a marca e deixa a pasta vazia', () => {
    const a = ambLimpar();
    assert.equal(criarExclusivo(a.arq, a.morta()), true);
    travaIlegivelDe(a.arq, impressao(a.arq), 1);
    const r = a.cli();
    assert.equal(r.rc, 0, r.out + r.err);
    assert.equal(r.j.limpo, true);
    assert.equal(a.e.tipos().filter((x) => x === 'recurso.limpo').length, 1);
    assert.deepEqual(readdirSync(a.pasta), [], 'marca e trava fora');
  });

  test('limpar-deixa-a-pasta-vazia: o limpar verde solta a trava: nenhum arquivo de trava sobra', () => {
    const a = ambLimpar();
    assert.equal(criarExclusivo(a.arq, a.morta()), true);
    const r = a.cli();
    assert.equal(r.rc, 0, r.out + r.err);
    assert.deepEqual(readdirSync(a.pasta), []);
  });

  test('limpar-marca-trocada-sob-a-trava: outro gate tira a marca morta e põe a dele entre a conferência e a trava: marca_mudou, nenhum recurso.limpo, a marca viva fica', () => {
    const a = ambLimpar((sinais) => `touch ${sinais}/armado`);
    assert.equal(criarExclusivo(a.arq, a.morta()), true);
    travaDe(a.arq, impressao(a.arq), 1, { pid: spawnSync('true').pid, inicio: 'Mon Jan  1 00:00:00 2024' });
    const dono = processoVivo();
    const nova = `${JSON.stringify(a.marca(dono.pid, dono.inicio))}\n`;
    writeFileSync(join(a.sinais, 'nova.json'), nova);
    const bin = a.psDeMentira('if [ -f "$SINAIS/armado" ]; then rm -f "$SINAIS/armado"; cp "$SINAIS/nova.json" "$ARQ.novo"; mv "$ARQ.novo" "$ARQ"; fi');
    const r = a.comPs(bin);
    assert.equal(r.rc, 1, r.out + r.err);
    assert.equal(r.j.erro, 'marca_mudou', r.out + r.err);
    assert.equal(a.e.tipos().includes('recurso.limpo'), false, 'nenhum recurso.limpo');
    assert.equal(readFileSync(a.arq, 'utf8'), nova, 'a marca do gate vivo fica');
    assert.deepEqual(readdirSync(a.pasta), [basename(a.arq)], 'nenhuma trava sobra: só a marca do gate vivo');
  });

  test('limpar-erro-de-disco-e-trava-alheia: a trava falha por erro de disco e na retirada o gate vivo de outro já a tem: o evento fica, mas a resposta é recurso_em_uso, nunca limpo', { skip: process.getuid() === 0 }, () => {
    const a = ambLimpar((sinais) => `chmod 500 ${join(sinais, '..', 'estado', 'sujo')}; touch ${sinais}/armado`);
    assert.equal(criarExclusivo(a.arq, a.morta()), true);
    travaDe(a.arq, impressao(a.arq), 1, { pid: spawnSync('true').pid, inicio: 'Mon Jan  1 00:00:00 2024' });
    const dono = processoVivo();
    writeFileSync(join(a.sinais, 'gen2.json'), `${JSON.stringify({ pid: dono.pid, inicio: dono.inicio })}\n`);
    const gen2 = `${a.arq}.trava.${sha(String(impressao(a.arq))).slice(0, 16)}.2`;
    const bin = a.psDeMentira(`if [ -f "$SINAIS/armado" ]; then n=$(cat "$SINAIS/n" 2>/dev/null || echo 0); n=$((n+1)); echo $n > "$SINAIS/n"; if [ "$n" = 2 ]; then chmod 700 "$PASTA"; cp "$SINAIS/gen2.json" "${gen2}"; rm -f "$SINAIS/armado"; fi; fi`);
    try {
      const r = a.comPs(bin);
      assert.equal(r.rc, 1, r.out + r.err);
      assert.equal(r.j.erro, 'recurso_em_uso', r.out + r.err);
      assert.equal(r.j.pid, dono.pid);
      assert.notEqual(r.j.limpo, true);
      assert.equal(existsSync(a.arq), true, 'a marca fica');
    } finally { chmodSync(a.pasta, 0o700); }
  });

  test('limpar-erro-de-disco-e-marca-trocada: a trava falha por erro de disco e na retirada a marca já é de outro gate: o evento fica, mas a resposta é marca_mudou, nunca limpo, e a marca do outro fica', { skip: process.getuid() === 0 }, () => {
    const a = ambLimpar((sinais) => `chmod 500 ${join(sinais, '..', 'estado', 'sujo')}; touch ${sinais}/armado`);
    assert.equal(criarExclusivo(a.arq, a.morta()), true);
    travaDe(a.arq, impressao(a.arq), 1, { pid: spawnSync('true').pid, inicio: 'Mon Jan  1 00:00:00 2024' });
    const dono = processoVivo();
    const nova = `${JSON.stringify(a.marca(dono.pid, dono.inicio))}\n`;
    writeFileSync(join(a.sinais, 'nova.json'), nova);
    const bin = a.psDeMentira('if [ -f "$SINAIS/armado" ]; then n=$(cat "$SINAIS/n" 2>/dev/null || echo 0); n=$((n+1)); echo $n > "$SINAIS/n"; if [ "$n" = 2 ]; then chmod 700 "$PASTA"; cp "$SINAIS/nova.json" "$ARQ.novo"; mv "$ARQ.novo" "$ARQ"; rm -f "$SINAIS/armado"; fi; fi');
    try {
      const r = a.comPs(bin);
      assert.equal(r.rc, 1, r.out + r.err);
      assert.equal(r.j.erro, 'marca_mudou', r.out + r.err);
      assert.notEqual(r.j.limpo, true);
      assert.equal(readFileSync(a.arq, 'utf8'), nova, 'a marca do gate vivo fica');
    } finally { chmodSync(a.pasta, 0o700); }
  });

  test('limpar-sem-ps-recusa: o ps não responde: o limpar recusa sem tocar em nada (nem evento, nem marca, nem trava)', () => {
    const a = ambLimpar();
    writeFileSync(a.arq, 'lixo\n');
    const bytes = readFileSync(a.arq);
    const bin = a.psDeMentira('exit 1');
    const r = a.comPs(bin);
    assert.equal(r.rc, 1, r.out + r.err);
    assert.equal(r.j.erro, 'estado_ilegivel', r.out + r.err);
    assert.match(r.j.mensagem, /ps/);
    assert.equal(a.e.tipos().includes('recurso.limpo'), false);
    assert.deepEqual(readFileSync(a.arq), bytes);
    assert.deepEqual(readdirSync(a.pasta), [basename(a.arq)], 'só a marca');
  });

  test('retirar-erro-de-disco-nao-solta-as-travas: o erro de disco ao tirar a marca deixa a trava na mão (vale como de dono morto quando o processo sai): nenhuma geração é apagada', () => {
    const a = amb();
    const eu = euMesmo();
    const dirMarca = join(a.pasta, `${PROJETO}.pasta.json`);
    mkdirSync(dirMarca);
    const lida = impressao(dirMarca);
    assert.throws(() => retirarMarca(dirMarca, lida, eu), 'apagar uma pasta como se fosse a marca é erro de disco, não ENOENT');
    const travas = a.restos().filter((n) => n.includes('.pasta.json.trava.'));
    assert.equal(travas.length, 1, 'a trava fica');
  });
});

// ── correção r3: o aviso do mutar nos 3 sítios e no erro, a trava ilegível do limpar, o throw e a trava solta ───────────────────────────────────────────────────

/** O script que o "teste da mutação" roda para plantar a trava da retirada de outro gate na marca que o `mutar` gravou. */
const fontePlanta = (conteudo) => `
import { readdirSync, readFileSync, linkSync, writeFileSync, unlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
const pasta = join(process.argv[2], 'sujo');
const sha = (x) => createHash('sha256').update(x).digest('hex');
for (const f of readdirSync(pasta).filter((n) => n.endsWith('.banco.json'))) {
  const arq = join(pasta, f);
  const imp = 'b:' + sha(readFileSync(arq));
  const alvo = arq + '.trava.' + sha(imp).slice(0, 16) + '.1';
  const tmp = alvo + '.planta';
  writeFileSync(tmp, ${JSON.stringify(JSON.stringify(conteudo))} + '\\n');
  try { linkSync(tmp, alvo); } catch { /* já plantada */ }
  unlinkSync(tmp);
}
`;

/** O `mutar` real sobre a task T1 com o recurso `banco`: `teste(planta, estado)` monta o comando da mutação, que roda dentro do espelho. */
function ambMutar(teste, conteudoDaTrava, { semRecurso = false } = {}) {
  const plano = planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt', 'src/t1-mut.json'], mutacoes: 'src/t1-mut.json' }]);
  const config = semRecurso ? CONFIG_PADRAO : { ...CONFIG_PADRAO, gates: { ...CONFIG_PADRAO.gates, restaurar: [{ arquivo: 'src/t1.txt', recurso: 'banco', comando: 'true' }] } };
  const e = ambiente({ plano, config });
  const t = tmp('mutar-r3-');
  const estado = join(t, 'estado');
  const planta = join(t, 'planta.mjs');
  if (conteudoDaTrava !== undefined) writeFileSync(planta, fontePlanta(conteudoDaTrava));
  for (const a of [['abrir', 'T1'], ['iniciar', 'T1', 'implementador']]) assert.equal(e.cli(a).rc, 0, a.join(' '));
  e.commitNaWt('T1', 'src/t1.txt', 'ORIG\n');
  e.commitNaWt('T1', 'src/t1-mut.json', `${JSON.stringify([{ nome: 'm1', arquivo: 'src/t1.txt', de: 'ORIG', para: 'MUT', teste: teste(planta, estado) }], null, 2)}\n`);
  assert.equal(e.cli(['concluir', 'T1']).rc, 0);
  return { e, t, estado, pasta: join(estado, 'sujo'), mutar: () => e.cli(['mutar', 'T1', 'm1'], { extra: { GABARITO_ESTADO_DIR: estado } }) };
}

describe('mutar: o aviso da marca que não saiu, em cada sítio e no erro', () => {
  const sobraMarca = (a) => existsSync(a.pasta) && readdirSync(a.pasta).some((n) => n.endsWith('.banco.json'));

  test('mutar-aviso-basal-vermelho: o basal fica vermelho e a retirada está com outro gate vivo: o resultado traz o aviso com o pid e a marca fica', () => {
    const dono = processoVivo();
    const a = ambMutar((planta, estado) => `node ${planta} ${estado}; exit 1`, { pid: dono.pid, inicio: dono.inicio });
    const r = a.mutar();
    assert.deepEqual([r.rc, r.j.erro], [1, 'basal_vermelho'], r.out + r.err);
    assert.equal(r.j.resultados.length, 1);
    assert.match(r.j.resultados[0].aviso, new RegExp(`a marca do recurso banco fica: a retirada está em uso pelo gate de pid ${dono.pid}`));
    assert.equal(sobraMarca(a), true, 'a marca fica');
  });

  test('mutar-aviso-no-erro: a mutação é recusada com a marca já aberta e a retirada está com outro gate: a resposta de erro traz o aviso, e a marca fica', () => {
    const dono = processoVivo();
    // o 1º teste (o basal) planta a trava e tira o trecho da mutação do arquivo: a aplicação recusa
    const a = ambMutar((planta, estado) => `node ${planta} ${estado}; printf 'XX\\n' > src/t1.txt`, { pid: dono.pid, inicio: dono.inicio });
    const r = a.mutar();
    assert.deepEqual([r.rc, r.j.erro], [1, 'mutacao_invalida'], r.out + r.err);
    assert.equal(r.j.aviso.length, 1);
    assert.match(r.j.aviso[0], new RegExp(`a marca do recurso banco fica: a retirada está em uso pelo gate de pid ${dono.pid}`));
    assert.deepEqual(r.j.resultados, [], 'o que veio antes continua na resposta');
    assert.equal(sobraMarca(a), true, 'a marca fica');
  });

  test('mutar-aviso-no-erro-marca-tirada: a mesma recusa sem trava alheia: o erro não traz aviso e a marca sai', () => {
    const a = ambMutar(() => "printf 'XX\\n' > src/t1.txt");
    const r = a.mutar();
    assert.deepEqual([r.rc, r.j.erro], [1, 'mutacao_invalida'], r.out + r.err);
    assert.equal(r.j.aviso, undefined);
    assert.equal(sobraMarca(a), false, 'a marca saiu');
  });

  test('mutar-erro-sem-recurso-sem-aviso: a mesma recusa numa mutação sem recurso: nenhuma marca, nenhum aviso na resposta', () => {
    const a = ambMutar(() => "printf 'XX\\n' > src/t1.txt", undefined, { semRecurso: true });
    const r = a.mutar();
    assert.deepEqual([r.rc, r.j.erro], [1, 'mutacao_invalida'], r.out + r.err);
    assert.equal('aviso' in r.j, false);
  });

  test('mutar-aviso-no-fim: o restauro e a repetição final dão verde e a retirada está com a trava ilegível: o resultado diz ilegível, aponta o limpar, sem "pid 0", e a marca fica', () => {
    const a = ambMutar((planta, estado) => `sleep 0.15; node ${planta} ${estado}; grep -q ORIG src/t1.txt`, 'lixo');
    const r = a.mutar();
    assert.equal(r.rc, 0, r.out + r.err);
    assert.equal(r.j.resultados[0].resultado, 'morta');
    const av = r.j.resultados[0].aviso;
    assert.match(av, /trava da retirada ilegível/);
    assert.match(av, /recurso limpar banco/);
    assert.doesNotMatch(av, /pid 0/);
    assert.equal(sobraMarca(a), true, 'a marca fica');
  });

  test('mutar-sem-aviso-quando-sai: a retirada sem ninguém no caminho: nenhum aviso em lugar nenhum e a marca sai', () => {
    const a = ambMutar(() => 'sleep 0.15; grep -q ORIG src/t1.txt');
    const r = a.mutar();
    assert.equal(r.rc, 0, r.out + r.err);
    assert.equal('aviso' in r.j.resultados[0], false);
    assert.equal(sobraMarca(a), false);
  });

  test('mutar-recurso-em-uso-trava-ilegivel: a trava da retirada ilegível já no disco: recurso_em_uso, diz ilegível e aponta o limpar, sem pid 0, e nada roda', () => {
    const marcador = join(tmp('mutar-r3-marca-'), 'rodou');
    const a = ambMutar(() => `touch ${marcador}; sleep 0.15; grep -q ORIG src/t1.txt`);
    mkdirSync(a.pasta, { recursive: true, mode: 0o700 });
    const projeto = projetoDe(a.e.dir).projeto;
    const arq = join(a.pasta, `${projeto}.banco.json`);
    const morta = { projeto, recurso: 'banco', comando: 'true', arquivo: 'src/t1.txt', raiz: a.e.dir, sha256: sha('ORIG\n'), pid: spawnSync('true').pid, inicio: 'Mon Jan  1 00:00:00 2024', em: 1 };
    assert.equal(criarExclusivo(arq, morta), true);
    travaIlegivelDe(arq, impressao(arq), 1);
    const r = a.mutar();
    assert.deepEqual([r.rc, r.j.erro], [1, 'recurso_em_uso'], r.out + r.err);
    assert.match(r.j.mensagem, /trava da retirada ilegível/);
    assert.match(r.j.mensagem, /recurso limpar banco/);
    assert.doesNotMatch(r.j.mensagem, /pid 0/);
    assert.equal(existsSync(marcador), false, 'o basal não rodou');
    assert.equal(existsSync(arq), true, 'a marca fica');
  });
});

describe('a trava ilegível: só o limpar a toma, sem apagá-la pelo nome', () => {
  /** A pasta com a marca de gate morto e uma trava ilegível (geração 1) dela. */
  const comIlegivel = () => {
    const a = amb();
    const lida = impressao(a.arq);
    const ilegivel = travaIlegivelDe(a.arq, lida, 1);
    return { a, lida, ilegivel };
  };

  test('limpar-toma-ilegivel-sem-apagar: o limpar toma criando a geração seguinte e a ilegível segue no disco até a soltura; um 2º limpar de outro processo recebe o pid do 1º; a soltura limpa todas', () => {
    const { a, lida, ilegivel } = comIlegivel();
    const outro = processoVivo();
    const t1 = tomarTrava(a.arq, lida, euMesmo(), { ilegivelComoMorta: true });
    assert.equal(typeof t1.retirar, 'function', 'o 1º toma');
    assert.equal(readFileSync(ilegivel, 'utf8'), 'lixo\n', 'a ilegível não foi apagada pelo nome');
    assert.equal(a.restos().filter((n) => n.includes('.trava.')).length, 2, 'a ilegível e a geração seguinte');
    const t2 = tomarTrava(a.arq, lida, outro, { ilegivelComoMorta: true });
    assert.equal(t2.retirar, undefined, 'o 2º não toma');
    assert.equal(t2.pid, process.pid, 'e recebe o pid de quem tomou');
    assert.equal(t1.retirar(), true);
    t1.soltar();
    assert.deepEqual(a.restos(), [], 'marca e todas as travas fora');
  });

  test('gate-nao-toma-ilegivel: sem a opção do limpar a ilegível continua recusando com pid 0, e fica no disco', () => {
    const { a, lida, ilegivel } = comIlegivel();
    const t = tomarTrava(a.arq, lida, euMesmo());
    assert.equal(t.retirar, undefined);
    assert.equal(t.pid, 0);
    assert.equal(readFileSync(ilegivel, 'utf8'), 'lixo\n');
  });

  test('limpar-dois-sobre-uma-ilegivel: 2 limpar reais juntos sobre 1 trava ilegível: só 1 tira a marca e grava recurso.limpo, e a pasta fica sem travas', async () => {
    for (let rodada = 0; rodada < 4; rodada++) {
      const a = ambLimpar();
      assert.equal(criarExclusivo(a.arq, a.morta()), true);
      travaIlegivelDe(a.arq, impressao(a.arq), 1);
      const lanca = () => new Promise((ok) => {
        const p = spawn(process.execPath, [SCRIPT, 'recurso', 'limpar', 'banco'], { cwd: a.e.dir, env: { ...a.e.env, GABARITO_ESTADO_DIR: a.estado } });
        vivos.push(p);
        let out = '';
        p.stdout.on('data', (d) => { out += d; });
        p.on('exit', (rc) => ok({ rc, out }));
      });
      const rs = await Promise.all([lanca(), lanca()]);
      assert.equal(rs.filter((r) => r.rc === 0).length, 1, `rodada ${rodada}: só 1 limpa: ${JSON.stringify(rs)}`);
      assert.equal(a.e.tipos().filter((x) => x === 'recurso.limpo').length, 1, `rodada ${rodada}: 1 evento`);
      assert.deepEqual(readdirSync(a.pasta), [], `rodada ${rodada}: a pasta fica vazia`);
    }
  });
});

describe('recurso limpar: a retirada que muda depois do evento, e a marca trocada sob a trava', () => {
  const depsDe = (a, gravarSemPlano) => ({
    cwd: a.e.dir, flags: {}, Falha, gravar: () => { throw new Error('limpar não grava com plano'); }, gravarSemPlano, lerDiarioEstrito, contexto: (x = {}) => contexto(a.e.dir, x), carregarPlano,
    raizDe: () => a.e.dir, rodar: rodarProcesso, agora: Date.now, env: { ...a.e.env, GABARITO_ESTADO_DIR: a.estado },
  });

  test('limpar-marca-trocada-depois-do-evento: a marca é trocada depois de o evento gravar e antes da retirada: marca_mudou com o evento já gravado, e a marca do outro fica', async () => {
    const a = ambLimpar();
    assert.equal(criarExclusivo(a.arq, a.morta()), true);
    const dono = processoVivo();
    const nova = `${JSON.stringify(a.marca(dono.pid, dono.inicio))}\n`;
    let gravou = 0;
    const gravarSemPlano = () => {
      gravou += 1;
      writeFileSync(`${a.arq}.novo`, nova);
      renameSync(`${a.arq}.novo`, a.arq);
      return { gravado: 'evento' };
    };
    await assert.rejects(() => recursoLimpar(depsDe(a, gravarSemPlano), ['limpar', 'banco'], {}), (e) => {
      assert.equal(e.erro, 'marca_mudou');
      assert.match(e.message, /o evento recurso\.limpo já foi gravado e a marca fica; repita/);
      return true;
    });
    assert.equal(gravou, 1);
    assert.equal(readFileSync(a.arq, 'utf8'), nova, 'a marca do gate vivo fica');
  });
});
