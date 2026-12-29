// GM-37 T1 (REQ-GAT-1): a marca de gate morto sai de forma atômica. Processos reais; o filho segura numa chamada de `fs` por um módulo de `node --import`
// (nenhum gancho no produto). Nenhuma cena depende de relógio: quem segura avisa por arquivo e só continua quando o teste libera.
import { test as testeBase, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { avisoDaRetirada, donoDaMarca, impressao, prepararRecurso, retirarMarca, euMesmo, projetoDe, tomarTrava } from '../lib/restauro.mjs';
import { avaliar, rodarShell } from '../scripts/gate-task.mjs';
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

// O `ps` deste arquivo. O `ps` do produto corta em 1,5 s (`PS_LIMITE_MS`) e devolve `ilegivel`. O corte se registra em QUEM CHAMA: um módulo (`--import`, por NODE_OPTIONS nos filhos e importado aqui)
// envolve `child_process.execFileSync` e grava `c` no registro quando a chamada do `ps` volta por prazo (ETIMEDOUT); falha do `ps` que não é prazo (`exit 1`) não conta. O invólucro `envolver`
// refaz a CENA inteira (pasta e registro novos) só quando o registro tem corte, no máximo 5 vezes; asserção que cai sem corte reprova na hora. O `ps` que vai no PATH só serve à prova (atraso).
const PS_DO_SISTEMA = ['/bin/ps', '/usr/bin/ps'].find((p) => existsSync(p));
const PS_DIR = mkdtempSync(join(tmpdir(), 'ps-rapido-'));
const PS_RAPIDO = join(PS_DIR, 'bin');
const PS_REG = join(PS_DIR, 'reg'); // `i <id>` a cada chamada do `ps`, `c <id>` a cada uma cortada pelo prazo (escreve o módulo de quem chama)
const PS_ATRASO = join(PS_DIR, 'atraso'); // `<k> <antes|fim>`: só na prova do invólucro
const PS_USOS = join(PS_DIR, 'usos'); // `u <k> <fase>`: cada atraso de fato usado pelo script do `ps`
mkdirSync(PS_RAPIDO);
for (const f of [PS_REG, PS_USOS]) writeFileSync(f, '');
writeFileSync(join(PS_RAPIDO, 'ps'), `#!/bin/sh
espera() {
  if [ -f ${PS_ATRASO} ]; then
    read k fase < ${PS_ATRASO}
    if [ "$k" = "$GM_PS_K" ] && [ "$fase" = "$1" ]; then echo "u $k $1" >> ${PS_USOS}; sleep 2; fi
  fi
}
espera antes
${PS_DO_SISTEMA} "$@"
rc=$?
espera fim
exit $rc
`, { mode: 0o755 });
const PS_CORTE = join(PS_DIR, 'ps-corte.mjs');
writeFileSync(PS_CORTE, `
import cp from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const REG = ${JSON.stringify(PS_REG)};
const ATRASO = ${JSON.stringify(PS_ATRASO)};
if (!cp.execFileSync.psCorte) {
  const orig = cp.execFileSync;
  let seq = 0;
  const envolvida = function (...a) {
    if (a[0] !== 'ps') return orig.apply(this, a);
    const id = process.pid + '.' + (++seq);
    fs.appendFileSync(REG, 'i ' + id + '\\n');
    if (fs.existsSync(ATRASO)) {
      const k = fs.readFileSync(REG, 'utf8').split('\\n').filter((l) => l.startsWith('i ')).indexOf('i ' + id) + 1;
      a[2] = { ...a[2], env: { ...a[2]?.env, GM_PS_K: String(k) } };
    }
    try { return orig.apply(this, a); } catch (e) { if (e?.code === 'ETIMEDOUT') fs.appendFileSync(REG, 'c ' + id + '\\n'); throw e; }
  };
  envolvida.psCorte = true;
  cp.execFileSync = envolvida;
  syncBuiltinESMExports();
}
`);
process.env.PATH = `${PS_RAPIDO}:${process.env.PATH}`;
process.env.NODE_OPTIONS = [process.env.NODE_OPTIONS, `--import ${pathToFileURL(PS_CORTE).href}`].filter(Boolean).join(' ');
await import(pathToFileURL(PS_CORTE).href);

/** O registro do `ps` desde o último zero: as chamadas, as cortadas pelo prazo e os atrasos de prova de fato usados. */
function leiturasDoPs() {
  const linhas = readFileSync(PS_REG, 'utf8').split('\n').filter(Boolean);
  return { total: linhas.filter((l) => l.startsWith('i ')).length, cortadas: linhas.filter((l) => l.startsWith('c ')).length, usos: readFileSync(PS_USOS, 'utf8').split('\n').filter(Boolean).length };
}

const vivos = [];
const TENTATIVAS = 5;
// Só para provar o invólucro: `GM_PS_ATRASO=<k>:<antes|fim>` atrasa 2 s a leitura k do `ps` na 1ª tentativa de cada cena, e `GM_PS_LOG` recebe 1 linha JSON por tentativa.
const PROVA_ATRASO = process.env.GM_PS_ATRASO === undefined ? null : process.env.GM_PS_ATRASO.replace(':', ' ');
/** O `io` do invólucro de verdade: o registro do arquivo, os processos vivos e o log da prova. */
const ioDoPs = {
  vivos,
  zerar(tentativa) {
    for (const f of [PS_REG, PS_USOS]) writeFileSync(f, '');
    if (PROVA_ATRASO !== null && tentativa === 1) writeFileSync(PS_ATRASO, PROVA_ATRASO); else rmSync(PS_ATRASO, { force: true });
  },
  ler: leiturasDoPs,
  registrar(nome, tentativa, l, caiu) { if (process.env.GM_PS_LOG) appendFileSync(process.env.GM_PS_LOG, `${JSON.stringify({ nome, tentativa, ...l, caiu })}\n`); },
};

/** O `test` com a cena refeita inteira só quando o registro tem leitura do `ps` cortada pelo prazo; mesma assinatura do `test` do node. `io`: `vivos`, `zerar(tentativa)`, `ler()`, `registrar(...)`. */
function envolver(base, io) {
  return function test(nome, a, b) {
    const [opcoes, fn] = typeof a === 'function' ? [{}, a] : [a, b];
    base(nome, opcoes, async (t) => {
      let cortadasNoTotal = 0;
      for (let tentativa = 1; ; tentativa++) {
        io.zerar(tentativa);
        const nVivos = io.vivos.length;
        let erro = null;
        try { await fn(t); } catch (e) { erro = e; }
        const l = io.ler();
        io.registrar(nome, tentativa, l, erro !== null);
        if (erro === null) return;
        if (l.cortadas === 0) throw erro;
        cortadasNoTotal += l.cortadas;
        for (const p of io.vivos.splice(nVivos)) { try { p.kill('SIGKILL'); } catch { /* já saiu */ } }
        if (tentativa >= TENTATIVAS) throw new Error(`leitura do ps cortada ${cortadasNoTotal} vezes em ${tentativa} tentativas da cena: ${erro?.message ?? erro}`);
      }
    });
  };
}
const test = envolver(testeBase, ioDoPs);

const PROJETO = '0123456789ab';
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
    assert.match(r.j.mensagem, /nada foi tirado nem gravado/);
    assert.equal(e.tipos().includes('recurso.limpo'), false, 'nenhum recurso.limpo');
    assert.equal(JSON.stringify(e.eventos()), antes, 'o diário fica igual');
    assert.deepEqual(readFileSync(arq), bytes, 'a marca fica igual em bytes');
  });
});

/** `rodaGate(TROCAR)`: em vez de plantar uma trava, o "teste da mutação" troca a marca por outra (outro gate a pôs) antes da retirada. */
const TROCAR = Symbol('trocar a marca');
const FONTE_TROCA = `
import { readdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
const pasta = join(process.argv[2], 'sujo');
for (const f of readdirSync(pasta).filter((n) => n.endsWith('.banco.json'))) {
  const arq = join(pasta, f);
  const m = JSON.parse(readFileSync(arq, 'utf8'));
  m.em = (m.em ?? 0) + 1;
  writeFileSync(arq + '.novo', JSON.stringify(m) + '\\n');
  renameSync(arq + '.novo', arq);
}
`;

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
    writeFileSync(planta, conteudoDaTrava === TROCAR ? FONTE_TROCA : `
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

  test('gate-marca-trocada-no-fim: outro gate trocou a marca antes da retirada: o relato diz que a marca foi trocada e fica, sem "conferido" e sem pid, e a marca fica', async () => {
    const { relato, marcaFica } = await rodaGate(TROCAR);
    assert.doesNotMatch(relato, /recurso banco restaurado e conferido/);
    assert.match(relato, /recurso banco restaurado; a marca foi trocada por outro gate e fica/);
    assert.doesNotMatch(relato, /em uso|ilegível/);
    assert.equal(marcaFica, true, 'a marca do outro fica');
  });

  test('gate-trava-sem-forma-no-fim: a trava da retirada é JSON sem pid e inicio: o relato diz que a trava está ilegível, aponta o limpar, e a marca fica', async () => {
    const { relato, marcaFica } = await rodaGate({});
    assert.doesNotMatch(relato, /recurso banco restaurado e conferido/);
    assert.match(relato, /a retirada da marca está com a trava da retirada ilegível/);
    assert.match(relato, /recurso limpar banco/);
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

  // JSON que lê bem mas não tem a forma `{ pid inteiro > 0, inicio texto }`: cada corpo falha numa cláusula
  const SEM_FORMA = ['{}', '[]', '"lixo"', 'null', '{"pid":0,"inicio":"x"}', '{"pid":-3,"inicio":"x"}', '{"pid":1.5,"inicio":"x"}', '{"pid":"7","inicio":"x"}', '{"pid":4242}', '{"pid":4242,"inicio":5}', '{"inicio":"x"}'];

  test('trava-sem-forma-e-ilegivel: JSON sem pid inteiro > 0 ou sem inicio texto conta como ilegível (pid 0, nada apagado), e só o limpar a toma', () => {
    for (const corpo of SEM_FORMA) {
      const a = amb();
      const lida = impressao(a.arq);
      const bytes = readFileSync(a.arq);
      const trava = `${a.arq}.trava.${sha(String(lida)).slice(0, 16)}.1`;
      writeFileSync(trava, `${corpo}\n`);
      let r;
      assert.doesNotThrow(() => { r = retirarMarca(a.arq, lida, euMesmo()); }, `${corpo}: a leitura da trava não derruba`);
      assert.deepEqual(r, { pid: 0 }, `${corpo}: não vale como dono vivo`);
      assert.deepEqual(readFileSync(a.arq), bytes, `${corpo}: a marca fica`);
      assert.equal(readFileSync(trava, 'utf8'), `${corpo}\n`, `${corpo}: a trava não é apagada por quem foi recusado`);
      const toma = retirarMarca(a.arq, lida, euMesmo(), { ilegivelComoMorta: true });
      assert.equal(toma, true, `${corpo}: o limpar a vence`);
      assert.deepEqual(a.restos(), [], `${corpo}: a soltura limpa todas`);
    }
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
    const real = join(PS_RAPIDO, "ps");
    // o `ps` do produto roda com ambiente próprio (só PATH, LC_ALL, TZ): os caminhos entram no texto do script
    const texto = corpo.replaceAll('$SINAIS', sinais).replaceAll('$ARQ', arq).replaceAll('$PASTA', pasta);
    writeFileSync(join(bin, 'ps'), `#!/bin/sh\n${texto}\nexec ${real} "$@"\n`, { mode: 0o755 });
    return bin;
  };
  const cli = (extra = {}) => e.cli(['recurso', 'limpar', 'banco'], { cwd: e.dir, extra: { GABARITO_ESTADO_DIR: estado, ...extra } });
  return { t, e, estado, pasta, arq, sinais, proj, marca, morta, psDeMentira, cli, comPs: (bin) => cli({ PATH: `${bin}:${e.env.PATH}` }) };
}

describe('recurso limpar sob a trava', () => {
  test('limpar-trava-sem-forma-sai: a trava que é JSON sem pid e inicio (`{}`) não prende o limpar: ele toma a geração seguinte, grava recurso.limpo, tira a marca e deixa a pasta vazia', () => {
    const a = ambLimpar();
    assert.equal(criarExclusivo(a.arq, a.morta()), true);
    writeFileSync(`${a.arq}.trava.${sha(String(impressao(a.arq))).slice(0, 16)}.1`, '{}\n');
    const r = a.cli();
    assert.equal(r.rc, 0, r.out + r.err);
    assert.equal(r.j.limpo, true);
    assert.equal(a.e.tipos().filter((x) => x === 'recurso.limpo').length, 1);
    assert.deepEqual(readdirSync(a.pasta), [], 'marca e trava fora');
  });

  test('limpar-trava-ilegivel-sai: a trava que não se lê não prende o limpar: ele toma a geração seguinte sem apagar a ilegível pelo nome, grava recurso.limpo, tira a marca e a soltura deixa a pasta vazia', () => {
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
    assert.match(r.j.mensagem, /nada foi gravado, repita/);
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
      assert.match(r.j.mensagem, /o evento recurso\.limpo já foi gravado e a marca fica; repita/);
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
      assert.match(r.j.mensagem, /o evento recurso\.limpo já foi gravado e a marca fica; repita/);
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

// ── correção c2r2: o que a varredura de cláusulas achou sem teste ────────────────────────────────────────────────────────────────────────────────────────────────

const DONO_MORTO = () => ({ pid: spawnSync('true').pid, inicio: 'Mon Jan  1 00:00:00 2024' });

/** Roda `fn` com a listagem da `pasta` trocada por `falsa(lista, n)` (n = a chamada, de 1 em diante): é o que se vê quando outro processo mexe entre a listagem e a leitura. */
function comListagem(pasta, falsa, fn) {
  const orig = fs.readdirSync;
  let chamadas = 0;
  fs.readdirSync = (p, ...r) => {
    const v = orig(p, ...r);
    if (p !== pasta) return v;
    chamadas += 1;
    return falsa(v, chamadas);
  };
  syncBuiltinESMExports();
  try { return fn(); } finally { fs.readdirSync = orig; syncBuiltinESMExports(); }
}

describe('tomarTrava: cada cláusula da leitura das gerações', () => {
  test('tomar-marca-ausente-nao-cria-nada: sem marca no caminho a resposta é { ausente: true }, nenhuma trava é criada, e retirarMarca diz que já não havia', () => {
    const a = amb();
    const lida = impressao(a.arq);
    fs.unlinkSync(a.arq);
    assert.deepEqual(tomarTrava(a.arq, lida, euMesmo()), { ausente: true });
    assert.deepEqual(a.restos(), [], 'nenhuma trava');
    assert.equal(retirarMarca(a.arq, lida, euMesmo()), true);
  });

  test('tomar-sem-eu-grava-dono-desconhecido: sem o início deste processo a trava grava o pid do processo com início desconhecido, e outro gate a toma como a de dono morto', () => {
    const a = amb();
    const lida = impressao(a.arq);
    const t = tomarTrava(a.arq, lida, null);
    assert.equal(typeof t.retirar, 'function');
    const arqTrava = a.restos().find((n) => n.includes('.trava.'));
    assert.deepEqual(JSON.parse(readFileSync(join(a.pasta, arqTrava), 'utf8')), { pid: process.pid, inicio: 'desconhecido' });
    const outro = tomarTrava(a.arq, lida, euMesmo());
    assert.equal(typeof outro.retirar, 'function', 'a trava de início desconhecido não segura ninguém');
    outro.soltar();
  });

  test('trava-de-outra-impressao-nao-conta: a trava de dono vivo de OUTRA impressão da mesma marca não segura a retirada desta', () => {
    const a = amb();
    const lida = impressao(a.arq);
    travaDe(a.arq, 'b:outra-impressao', 1, processoVivo());
    assert.equal(retirarMarca(a.arq, lida, euMesmo()), true);
    assert.equal(a.restos().filter((n) => n.includes('.trava.')).length, 1, 'a trava da outra impressão fica onde estava');
  });

  test('trava-com-sufixo-nao-numerico-nao-e-geracao: um arquivo `<geração>.planta` ao lado não vira geração: a trava de dono vivo continua valendo', () => {
    const a = amb();
    const lida = impressao(a.arq);
    const dono = processoVivo();
    const gen1 = travaDe(a.arq, lida, 1, dono);
    writeFileSync(`${gen1}.planta`, 'qualquer\n');
    assert.deepEqual(tomarTrava(a.arq, lida, euMesmo()), { pid: dono.pid });
  });

  test('dez-geracoes-a-maior-e-a-10: com as gerações 1 a 9 de dono morto e a 10 de dono vivo, quem chega vê o dono vivo da 10 (a ordem é numérica, não de texto)', () => {
    const a = amb();
    const lida = impressao(a.arq);
    const dono = processoVivo();
    for (let n = 1; n <= 9; n++) travaDe(a.arq, lida, n, DONO_MORTO());
    travaDe(a.arq, lida, 10, dono);
    assert.deepEqual(tomarTrava(a.arq, lida, euMesmo()), { pid: dono.pid });
  });

  test('retirar-marca-some-com-a-trava-na-mao: a marca some depois de a trava ser tomada: retirar() diz que já não havia (true), e a soltura deixa a pasta vazia', () => {
    const a = amb();
    const t = tomarTrava(a.arq, impressao(a.arq), euMesmo());
    fs.unlinkSync(a.arq);
    assert.equal(t.retirar(), true);
    t.soltar();
    assert.deepEqual(a.restos(), []);
  });

  test('retirar-enoent-ao-apagar-ja-tirou: outro apaga a marca entre a conferência e o unlink (ENOENT): retirar() é true, nada sobe', () => {
    const a = amb();
    const t = tomarTrava(a.arq, impressao(a.arq), euMesmo());
    const unl = fs.unlinkSync;
    fs.unlinkSync = (p, ...r) => { if (p === a.arq) unl(p); return unl(p, ...r); };
    syncBuiltinESMExports();
    try {
      let r;
      assert.doesNotThrow(() => { r = t.retirar(); }, 'o ENOENT ao apagar não sobe');
      assert.equal(r, true);
    } finally {
      fs.unlinkSync = unl;
      syncBuiltinESMExports();
    }
    t.soltar();
    assert.deepEqual(a.restos(), []);
  });

  /** Roda `fn` e devolve o que a trava continha (o JSON do dono) no instante em que a marca foi apagada. */
  async function travaNoUnlink(a, fn) {
    const unl = fs.unlinkSync;
    let trava = null;
    fs.unlinkSync = (p, ...r) => {
      if (p === a.arq) trava = JSON.parse(readFileSync(join(a.pasta, a.restos().find((n) => n.includes('.trava.'))), 'utf8'));
      return unl(p, ...r);
    };
    syncBuiltinESMExports();
    try { await fn(); } finally { fs.unlinkSync = unl; syncBuiltinESMExports(); }
    return trava;
  }

  test('retirar-sem-eu-usa-este-processo: retirarMarca sem o 3º argumento grava a trava com o pid e o início reais deste processo, não com o início desconhecido', async () => {
    const a = amb();
    const lida = impressao(a.arq);
    const trava = await travaNoUnlink(a, () => assert.equal(retirarMarca(a.arq, lida), true));
    assert.deepEqual(trava, euMesmo());
  });

  test('preparar-grava-a-trava-com-o-eu-recebido: o gate que restaura a marca morta grava a trava com o `eu` que recebeu', async () => {
    const a = amb();
    const eu = { pid: process.pid, inicio: 'Sat Jan  1 00:00:00 2000' };
    const { prepararRecurso } = await import('../lib/restauro.mjs');
    const { rodarShell } = await import('../scripts/gate-task.mjs');
    const trava = await travaNoUnlink(a, () => prepararRecurso({ recurso: 'banco', projeto: PROJETO, dir: a.pasta, eu, raizAtual: a.raiz, rodar: rodarShell }));
    assert.deepEqual(trava, eu);
  });

  /** A geração 1 (dono morto) está no disco, mas a listagem de `velhas` chamadas não a mostra: cada volta tenta criar a 1 e falha. */
  const comListaVelha = (velhas) => {
    const a = amb();
    const lida = impressao(a.arq);
    travaDe(a.arq, lida, 1, DONO_MORTO());
    const r = comListagem(a.pasta, (v, n) => (n <= velhas ? v.filter((f) => !f.includes('.trava.')) : v), () => tomarTrava(a.arq, lida, euMesmo()));
    return { a, r };
  };

  test('tomar-50-voltas-no-limite: a 50ª volta ainda toma a trava; a 51ª não existe e a resposta é { pid: 0 }', () => {
    const dentro = comListaVelha(49);
    assert.equal(typeof dentro.r.retirar, 'function', 'a volta 50 (a 49 listagens velhas depois) toma a trava');
    dentro.r.soltar();
    const fora = comListaVelha(50);
    assert.deepEqual(fora.r, { pid: 0 }, '50 listagens velhas esgotam as voltas');
  });

  test('trava-que-sai-entre-a-listagem-e-a-leitura-relista: a geração listada que já não existe não é lida como ilegível: a trava relê a pasta e toma', () => {
    const a = amb();
    const lida = impressao(a.arq);
    const fantasma = `${basename(a.arq)}.trava.${sha(String(lida)).slice(0, 16)}.1`;
    const r = comListagem(a.pasta, (v, n) => (n === 1 ? [...v, fantasma] : v), () => tomarTrava(a.arq, lida, euMesmo()));
    assert.equal(typeof r.retirar, 'function');
    r.soltar();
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
  const mutar = () => e.cli(['mutar', 'T1', 'm1'], { extra: { GABARITO_ESTADO_DIR: estado } });
  return { e, t, estado, pasta: join(estado, 'sujo'), mutar };
}

/** O teste da mutação que passa na hora e, com a mutação, falha só depois de 2 s, para não ser tomada por falha instantânea. Se a mutação sai `morta` ou `nao_provada` depende da duração do basal na máquina: as cenas que a usam só afirmam o aviso e a marca. */
const FALHA_LENTA = 'grep -q ORIG src/t1.txt || { sleep 2; exit 1; }';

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
    assert.ok(Array.isArray(r.j.aviso), 'o erro traz o aviso');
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
    const a = ambMutar((planta, estado) => `node ${planta} ${estado}; ${FALHA_LENTA}`, 'lixo');
    const r = a.mutar();
    assert.equal(r.j.resultados.length, 1, r.out + r.err);
    const av = r.j.resultados[0].aviso;
    assert.match(av, /trava da retirada ilegível/);
    assert.match(av, /recurso limpar banco/);
    assert.doesNotMatch(av, /pid 0/);
    assert.equal(sobraMarca(a), true, 'a marca fica');
  });

  test('mutar-sem-aviso-quando-sai: a retirada sem ninguém no caminho: nenhum aviso em lugar nenhum e a marca sai', () => {
    const a = ambMutar(() => FALHA_LENTA);
    const r = a.mutar();
    assert.equal(r.j.resultados.length, 1, r.out + r.err);
    assert.equal('aviso' in r.j.resultados[0], false);
    assert.equal(sobraMarca(a), false);
  });

  test('mutar-aviso-no-erro-e-no-espelho: a mutação é recusada com a retirada em uso e o espelho não sai: o erro traz os dois avisos, o da marca primeiro, e a marca fica', { skip: process.getuid() === 0 }, () => {
    const dono = processoVivo();
    const a = ambMutar((planta, estado) => `node ${planta} ${estado}; mkdir preso; touch preso/f; chmod 500 preso; printf 'XX\\n' > src/t1.txt`, { pid: dono.pid, inicio: dono.inicio });
    const r = a.mutar();
    const espelho = /o espelho não foi removido: (\S+)/.exec(String(r.j.aviso?.[1]));
    try {
      assert.deepEqual([r.rc, r.j.erro], [1, 'mutacao_invalida'], r.out + r.err);
      assert.equal(r.j.aviso.length, 2, JSON.stringify(r.j.aviso));
      assert.match(r.j.aviso[0], new RegExp(`a marca do recurso banco fica: a retirada está em uso pelo gate de pid ${dono.pid}`));
      assert.notEqual(espelho, null, 'o 2º aviso é o do espelho');
      assert.equal(sobraMarca(a), true, 'a marca fica');
    } finally {
      if (espelho !== null) chmodSync(join(espelho[1], 'espelho', 'preso'), 0o700);
    }
  });

  test('mutar-excecao-leva-o-aviso: erro que não é Falha (o arquivo da mutação some do espelho) com a retirada em uso: volta excecao SEM o texto original e COM o aviso da marca, e a marca fica', () => {
    const dono = processoVivo();
    const a = ambMutar((planta, estado) => `node ${planta} ${estado}; rm src/t1.txt`, { pid: dono.pid, inicio: dono.inicio });
    const r = a.mutar();
    assert.deepEqual([r.rc, r.j.erro], [1, 'excecao'], r.out + r.err);
    assert.doesNotMatch(r.j.mensagem, /ENOENT|src\/t1\.txt/, 'o texto original fica fora da saída');
    assert.ok(Array.isArray(r.j.aviso), 'o erro traz o aviso');
    assert.equal(r.j.aviso.length, 1, JSON.stringify(r.j.aviso));
    assert.match(r.j.aviso[0], new RegExp(`a marca do recurso banco fica: a retirada está em uso pelo gate de pid ${dono.pid}`));
    assert.deepEqual(r.j.resultados, [], 'o que veio antes continua na resposta');
    assert.equal(sobraMarca(a), true, 'a marca fica');
  });

  test('mutar-excecao-sem-trava-alheia: o mesmo erro sem ninguém no caminho: a marca sai e a resposta não traz aviso nem vira Falha com texto novo', () => {
    const a = ambMutar(() => 'rm src/t1.txt');
    const r = a.mutar();
    assert.equal(r.rc, 1, r.out + r.err);
    assert.equal(r.j.erro, 'excecao', r.out + r.err);
    assert.equal('aviso' in r.j, false);
    assert.equal(sobraMarca(a), false, 'a marca saiu');
  });

  test('mutar-aviso-no-fim-trava-sem-forma: a trava da retirada é JSON sem pid e inicio: o resultado diz ilegível, aponta o limpar, e a marca fica', () => {
    const a = ambMutar((planta, estado) => `node ${planta} ${estado}; ${FALHA_LENTA}`, {});
    const r = a.mutar();
    assert.equal(r.j.resultados.length, 1, r.out + r.err);
    assert.match(r.j.resultados[0].aviso, /trava da retirada ilegível/);
    assert.equal(sobraMarca(a), true, 'a marca fica');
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
    const eu = euMesmo();
    let t1;
    assert.doesNotThrow(() => { t1 = tomarTrava(a.arq, lida, eu, { ilegivelComoMorta: true }); }, 'ler a trava ilegível não derruba');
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

  test('limpar-marca-some-entre-a-conferencia-e-a-trava: a marca some depois de a conferência dar verde e antes de a trava ser tomada: marca_mudou, nenhum recurso.limpo gravado, nenhuma trava criada', async () => {
    const a = ambLimpar();
    assert.equal(criarExclusivo(a.arq, a.morta()), true);
    let armado = false;
    const rodar = async (...args) => { const r = await rodarProcesso(...args); if (args[0] === 'bash') armado = true; return r; };
    let gravou = 0;
    const lerOrig = fs.readFileSync;
    // a leitura da impressão que vem logo depois da conferência passa e, em seguida, a marca some: a trava encontra o caminho vazio
    fs.readFileSync = (p, ...r) => {
      const v = lerOrig(p, ...r);
      if (armado && p === a.arq) { armado = false; fs.unlinkSync(a.arq); }
      return v;
    };
    syncBuiltinESMExports();
    try {
      await assert.rejects(() => recursoLimpar({ ...depsDe(a, () => { gravou += 1; return { gravado: 'evento' }; }), rodar }, ['limpar', 'banco'], {}), (e) => {
        assert.equal(e.erro, 'marca_mudou');
        assert.match(e.message, /nada foi gravado, repita/);
        return true;
      });
    } finally {
      fs.readFileSync = lerOrig;
      syncBuiltinESMExports();
    }
    assert.equal(armado, false, 'a marca sumiu no ponto previsto');
    assert.equal(gravou, 0, 'nenhum evento');
    assert.deepEqual(readdirSync(a.pasta), [], 'nem marca nem trava');
  });

  test('limpar-marca-trocada-na-conferencia-vence-a-trava-alheia: a marca é trocada durante a conferência e a trava da impressão antiga é de um gate vivo: a resposta é marca_mudou (a marca lida já não é a que está lá), não recurso_em_uso, e nada é gravado', async () => {
    const a = ambLimpar();
    assert.equal(criarExclusivo(a.arq, a.morta()), true);
    travaDe(a.arq, impressao(a.arq), 1, processoVivo());
    const dono = processoVivo();
    const nova = `${JSON.stringify(a.marca(dono.pid, dono.inicio))}\n`;
    const rodar = async (...args) => {
      const r = await rodarProcesso(...args);
      if (args[0] === 'bash') { writeFileSync(`${a.arq}.novo`, nova); renameSync(`${a.arq}.novo`, a.arq); }
      return r;
    };
    let gravou = 0;
    await assert.rejects(() => recursoLimpar({ ...depsDe(a, () => { gravou += 1; return { gravado: 'evento' }; }), rodar }, ['limpar', 'banco'], {}), (e) => {
      assert.equal(e.erro, 'marca_mudou');
      return true;
    });
    assert.equal(gravou, 0, 'nenhum evento');
    assert.equal(readFileSync(a.arq, 'utf8'), nova, 'a marca do gate vivo fica');
  });

  test('limpar-erro-passageiro-na-trava-ainda-limpa: a pasta recusa a 1ª listagem da trava (erro de disco) e a retirada que vem depois funciona: o evento é gravado 1 vez, a marca sai e a resposta é limpo', async () => {
    const a = ambLimpar();
    assert.equal(criarExclusivo(a.arq, a.morta()), true);
    let gravou = 0;
    let listagens = 0;
    const orig = fs.readdirSync;
    fs.readdirSync = (p, ...r) => {
      const v = orig(p, ...r);
      if (p === a.pasta && ++listagens === 1) throw new Error('o disco recusou');
      return v;
    };
    syncBuiltinESMExports();
    let r;
    try {
      r = await recursoLimpar(depsDe(a, () => { gravou += 1; return { gravado: 'evento' }; }), ['limpar', 'banco'], {});
    } finally {
      fs.readdirSync = orig;
      syncBuiltinESMExports();
    }
    assert.equal(r.limpo, true);
    assert.equal(r.recurso, 'banco');
    assert.equal(gravou, 1, 'o evento sai 1 vez');
    assert.deepEqual(readdirSync(a.pasta), [], 'marca e trava fora');
  });

  test('limpar-erro-passageiro-com-trava-ilegivel-ainda-limpa: a pasta recusa a 1ª listagem da trava (erro de disco) e há uma trava ilegível no disco: a retirada do catch a toma como a de dono morto, o evento sai 1 vez, a marca sai e a resposta é limpo, nunca recurso_em_uso', async () => {
    const a = ambLimpar();
    assert.equal(criarExclusivo(a.arq, a.morta()), true);
    travaIlegivelDe(a.arq, impressao(a.arq), 1);
    let gravou = 0;
    let listagens = 0;
    const orig = fs.readdirSync;
    fs.readdirSync = (p, ...r) => {
      const v = orig(p, ...r);
      if (p === a.pasta && ++listagens === 1) throw new Error('o disco recusou');
      return v;
    };
    syncBuiltinESMExports();
    let r;
    try {
      r = await recursoLimpar(depsDe(a, () => { gravou += 1; return { gravado: 'evento' }; }), ['limpar', 'banco'], {});
    } finally {
      fs.readdirSync = orig;
      syncBuiltinESMExports();
    }
    assert.equal(r.limpo, true);
    assert.equal(gravou, 1, 'o evento sai 1 vez');
    assert.deepEqual(readdirSync(a.pasta), [], 'marca e travas fora, a ilegível também');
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


/** Um `ps` de mentira numa pasta nova: `corpo` roda antes de chamar o `ps` do arquivo. Devolve a pasta para o início do PATH. */
function psComCorpo(corpo) {
  const bin = join(tmp('ps-mentira-'), 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'ps'), `#!/bin/sh\n${corpo}\nexec ${join(PS_RAPIDO, 'ps')} "$@"\n`, { mode: 0o755 });
  return bin;
}

/** Roda `f` (síncrona ou não) com o PATH deste processo começando por `bin`; o PATH volta ao que era. */
async function comPathDe(bin, f) {
  const antes = process.env.PATH;
  process.env.PATH = `${bin}:${antes}`;
  try { return await f(); } finally { process.env.PATH = antes; }
}

describe('o corte do ps se registra em quem chama (REQ-GAT-5, GM-37 T1)', () => {
  const zera = () => { for (const f of [PS_REG, PS_USOS]) writeFileSync(f, ''); rmSync(PS_ATRASO, { force: true }); };

  testeBase('corte-no-processo-do-teste: o ps passa do prazo do produto: a leitura volta ilegível e o registro tem 1 chamada e 1 corte', async () => {
    zera();
    const r = await comPathDe(psComCorpo('sleep 3'), () => lerProcesso(process.pid));
    assert.equal(r.estado, 'ilegivel');
    const l = leiturasDoPs();
    assert.equal(l.total, 1, 'uma chamada do ps');
    assert.equal(l.cortadas, 1, 'cortada pelo prazo');
  });

  testeBase('ps-lento-e-so-nao-e-corte: o ps demora 0,5 s e responde: a leitura é viva e nenhum corte entra no registro', async () => {
    zera();
    const r = await comPathDe(psComCorpo('sleep 0.5'), () => lerProcesso(process.pid));
    assert.equal(r.estado, 'vivo');
    const l = leiturasDoPs();
    assert.equal(l.total, 1);
    assert.equal(l.cortadas, 0, 'lento e são não é corte');
  });

  testeBase('chamada-que-nao-e-ps-passa-sem-registro: outro programa chamado por execFileSync (echo) volta como sempre e nada entra no registro', () => {
    zera();
    assert.equal(execFileSync('echo', ['x'], { encoding: 'utf8' }), 'x\n');
    assert.equal(leiturasDoPs().total, 0, 'só o ps entra no registro');
  });

  testeBase('falha-do-ps-nao-e-corte: o ps sai com erro (exit 1): a leitura é ilegível e nenhum corte entra no registro', async () => {
    zera();
    const r = await comPathDe(psComCorpo('exit 1'), () => lerProcesso(process.pid));
    assert.equal(r.estado, 'ilegivel');
    const l = leiturasDoPs();
    assert.equal(l.total, 1, 'a chamada foi vista');
    assert.equal(l.cortadas, 0, 'falha que não é prazo não é corte');
  });

  testeBase('corte-no-filho: um processo filho lê o ps com o ps cortado: o corte entra no mesmo registro', () => {
    zera();
    const fonte = `import { lerProcesso } from ${JSON.stringify(url('dist/vaga.js'))}; process.stdout.write(lerProcesso(process.pid).estado);`;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', fonte], { encoding: 'utf8', env: { ...process.env, PATH: `${psComCorpo('sleep 3')}:${process.env.PATH}` } });
    assert.equal(r.stdout, 'ilegivel', r.stderr);
    const l = leiturasDoPs();
    assert.equal(l.total, 1);
    assert.equal(l.cortadas, 1);
  });

  testeBase('corte-no-cli: o recurso limpar real lê o ps cortado: recusa com estado_ilegivel e o corte do CLI entra no registro', () => {
    zera();
    const a = ambLimpar();
    writeFileSync(a.arq, 'lixo\n');
    const r = a.comPs(a.psDeMentira('sleep 3'));
    assert.equal(r.rc, 1, r.out + r.err);
    assert.equal(r.j.erro, 'estado_ilegivel', r.out + r.err);
    const l = leiturasDoPs();
    assert.equal(l.cortadas >= 1, true, `o CLI foi cortado: ${JSON.stringify(l)}`);
  });
});

/** `ps` que falha (`exit 1`): não é corte, o invólucro não refaz, e a leitura é `ilegivel`. */
const comPsQuebrado = (f) => comPathDe(psComCorpo('exit 1'), f);

describe('leitura ilegível do ps: nenhuma decisão do produto dá alguém como morto (REQ-GAT-5, GM-37 T1)', () => {
  test('ps-ilegivel-trava-de-dono-vivo-segura: com o ps falhando, a trava de um processo vivo segura a retirada: devolve { pid } do dono e a marca e a trava ficam', async () => {
    const a = amb();
    const eu = euMesmo();
    const dono = processoVivo();
    const lida = impressao(a.arq);
    travaDe(a.arq, lida, 1, dono);
    const bytes = readFileSync(a.arq);
    const r = await comPsQuebrado(() => retirarMarca(a.arq, lida, eu));
    assert.notEqual(r, true, 'não tirou');
    assert.equal(r.pid, dono.pid, 'o dono da trava, que não deu para ler, vale como vivo');
    assert.deepEqual(readFileSync(a.arq), bytes, 'a marca fica igual em bytes');
    assert.equal(a.restos().filter((n) => n.includes('.trava.')).length, 1, 'nenhuma geração seguinte foi criada');
  });

  test('ps-ilegivel-marca-de-dono-vivo-recusa: com o ps falhando, o gate diante da marca de um processo vivo recusa com recurso_em_uso e a marca fica', async () => {
    const a = amb();
    const eu = euMesmo();
    const dono = processoVivo();
    rmSync(a.arq);
    assert.equal(criarExclusivo(a.arq, { projeto: PROJETO, recurso: 'banco', comando: 'true', arquivo: 'src/a.txt', raiz: a.raiz, sha256: sha('ORIG\n'), pid: dono.pid, inicio: dono.inicio, em: 1 }), true);
    const bytes = readFileSync(a.arq);
    await comPsQuebrado(() => assert.rejects(
      prepararRecurso({ recurso: 'banco', projeto: PROJETO, dir: a.pasta, eu, raizAtual: a.raiz, rodar: rodarShell }),
      (e) => { assert.equal(e.codigo, 'recurso_em_uso'); assert.equal(e.pid, dono.pid); return true; },
    ));
    assert.deepEqual(readFileSync(a.arq), bytes, 'a marca do vivo fica igual em bytes');
  });

  test('ps-ilegivel-ninguem-e-dado-como-morto: sem o ps euMesmo é null e até um pid que já saiu conta como vivo; com o ps ele é morto, e este processo é meu', async () => {
    const eu = euMesmo();
    assert.notEqual(eu, null);
    const saiu = { pid: spawnSync('true').pid, inicio: 'Mon Jan  1 00:00:00 2024' };
    assert.equal(donoDaMarca(saiu, eu), 'morto', 'com o ps lido, quem saiu é morto');
    assert.equal(donoDaMarca({ pid: process.pid, inicio: eu.inicio }, eu), 'meu');
    assert.equal(await comPsQuebrado(() => euMesmo()), null, 'sem o ps não há início para gravar marca');
    assert.equal(await comPsQuebrado(() => donoDaMarca(saiu, eu)), 'vivo', 'sem o ps ninguém é dado como morto');
  });
});

/** O invólucro `envolver` com um `io` de mentira e uma `base` que só guarda a cena: roda a cena como o node a rodaria. `cortes[i]` = cortes no registro da tentativa i+1. */
function involucroDeMentira(cortes, vivosDe = []) {
  const zeradas = [];
  const registros = [];
  let atual = 0;
  const io = {
    vivos: vivosDe,
    zerar(tentativa) { atual = tentativa; zeradas.push(tentativa); },
    ler: () => ({ total: 1, cortadas: cortes[atual - 1] ?? 0, usos: 0 }),
    registrar(nome, tentativa, l, caiu) { registros.push({ nome, tentativa, caiu }); },
  };
  const guardadas = [];
  const t = envolver((nome, opcoes, fn) => guardadas.push({ nome, opcoes, fn }), io);
  return { t, io, guardadas, zeradas, registros, roda: () => guardadas[0].fn({}) };
}

describe('o invólucro refaz a cena só com leitura do ps cortada (REQ-GAT-5, GM-37 T1)', () => {
  testeBase('involucro-sem-corte-reprova-na-hora: a cena cai na 1ª vez e passaria na 2ª, sem corte no registro: reprova com a asserção, 1 só tentativa', async () => {
    const m = involucroDeMentira([0, 0]);
    let vezes = 0;
    m.t('cena', async () => { vezes++; if (vezes === 1) throw new Error('caiu na 1ª'); });
    await assert.rejects(m.roda(), /caiu na 1ª/);
    assert.equal(vezes, 1, 'não refez');
    assert.deepEqual(m.zeradas, [1]);
  });

  testeBase('involucro-com-corte-refaz: a cena cai na 1ª com 1 corte no registro e passa na 2ª: o teste passa, a cena rodou 2 vezes e o registro foi zerado a cada tentativa', async () => {
    const m = involucroDeMentira([1, 0]);
    let vezes = 0;
    m.t('cena', async () => { vezes++; if (vezes === 1) throw new Error('caiu na 1ª'); });
    await m.roda();
    assert.equal(vezes, 2);
    assert.deepEqual(m.zeradas, [1, 2]);
    assert.deepEqual(m.registros, [{ nome: 'cena', tentativa: 1, caiu: true }, { nome: 'cena', tentativa: 2, caiu: false }]);
  });

  testeBase('involucro-cena-que-passa-nao-refaz: a cena passa de primeira mesmo com corte no registro: roda 1 vez, e as opções do teste chegam à base', async () => {
    const m = involucroDeMentira([3]);
    let vezes = 0;
    m.t('cena', { skip: false }, async () => { vezes++; });
    await m.roda();
    assert.equal(vezes, 1);
    assert.deepEqual(m.guardadas[0].opcoes, { skip: false });
    assert.equal(m.guardadas[0].nome, 'cena');
  });

  testeBase('involucro-esgota-em-5: a cena cai sempre e o registro tem 2 cortes a cada tentativa: reprova na 5ª dizendo "leitura do ps cortada 10 vezes em 5 tentativas" e com a asserção', async () => {
    const m = involucroDeMentira([2, 2, 2, 2, 2, 2, 2]);
    let vezes = 0;
    m.t('cena', async () => { vezes++; throw new Error('sempre cai'); });
    await assert.rejects(m.roda(), /leitura do ps cortada 10 vezes em 5 tentativas da cena: sempre cai/);
    assert.equal(vezes, 5);
  });

  testeBase('involucro-mata-so-os-processos-da-tentativa: a cena refeita mata os processos que a tentativa subiu e não os de antes', async () => {
    const mortos = [];
    const velho = { kill: (s) => mortos.push(['velho', s]) };
    const m = involucroDeMentira([1, 0], [velho]);
    let vezes = 0;
    m.t('cena', async () => { vezes++; if (vezes === 1) { m.io.vivos.push({ kill: (s) => mortos.push(['novo', s]) }); throw new Error('caiu'); } });
    await m.roda();
    assert.deepEqual(mortos, [['novo', 'SIGKILL']]);
    assert.deepEqual(m.io.vivos, [velho]);
  });
});
