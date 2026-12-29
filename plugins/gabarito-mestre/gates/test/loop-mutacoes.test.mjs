// GM-32 T15 (REQ-GRD-4, REQ-GRD-5): `loop.mjs mutar` (a mutação num espelho descartável) e `loop.mjs mutacoes` (gravar as mutações da task só criando ou acrescentando).
// Tudo pelo CLI real (`loop.mjs`, processo filho) sobre repositório temporário; os casos de releitura e de executor injetado chamam o corpo do módulo com `deps` reais e `gravar` falso.
// MUTAÇÕES PRESCRITAS: `test/mutacoes/gm32-t15.json` (T15a a T15i do plano, mais uma por decisão do brief).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import * as diario from '../dist/diario.js';
import { Falha, carregarPlano, contexto, lerDiarioEstrito } from '../scripts/loop.mjs';
import { rodarProcesso } from '../scripts/loop-vaga.mjs';
import { rodarShell } from '../scripts/gate-task.mjs';
import * as modulo from '../scripts/loop-mutacoes.mjs';
import { CONFIG_PADRAO, IMPL_E, APROVA_E, INTEGRA_E, ambiente, novoTmp, paraAntiga, planoDe } from './_loop-cli-helpers.mjs';

const ESPERA = 'sleep 0.15;';
/** O teste que só passa com `ORIG` em src/t1.txt; o `sleep` dá ao teste o mesmo tempo com e sem a mutação (a morte é por asserção, nunca por tempo ~zero). */
const TESTE = `${ESPERA} grep -q ORIG src/t1.txt`;
const mut = (extra = {}) => ({ nome: 'm1', arquivo: 'src/t1.txt', de: 'ORIG', para: 'MUT', teste: TESTE, ...extra });
const mut2 = (extra = {}) => mut({ nome: 'm2', de: 'ORIG', para: 'OUTRO', ...extra });
const PLANO = planoDe([
  { id: 'T1', deps: [], arquivos: ['src/t1.txt', 'src/t1-mut.json', 'src/extra.txt', 'src/db.dat', 'src/real.json', 'packages', '.github/workflows/ci.yml', 'ext'], mutacoes: 'src/t1-mut.json' },
  { id: 'T2', deps: [], arquivos: ['src/t2.txt', 'src/t2-mut.json'], mutacoes: 'src/t2-mut.json' },
  { id: 'T3', deps: [], arquivos: ['src/t3.txt'], mutacoes: '.harness/mut-T3.json' },
  { id: 'T4', deps: [], arquivos: ['src/t4.txt'] },
]);
const sha = (b) => createHash('sha256').update(b).digest('hex');
const json = (o) => `${JSON.stringify(o, null, 2)}\n`;
const g = (dir, ...a) => { const r = spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' }); assert.equal(r.status, 0, `${a.join(' ')}: ${r.stderr}`); return r.stdout.trim(); };

/** Fotografia de uma árvore (sem `.git`): caminho → bytes e mtime (ou o alvo do link). Escrever e restaurar o mesmo arquivo muda o mtime. */
function foto(dir) {
  const r = {};
  const anda = (rel) => {
    for (const n of readdirSync(join(dir, rel)).sort()) {
      if (n === '.git' && rel === '') continue;
      const p = join(rel, n);
      const st = lstatSync(join(dir, p));
      if (st.isSymbolicLink()) r[p] = `-> ${readlinkSync(join(dir, p))}`;
      else if (st.isDirectory()) anda(p);
      else r[p] = `${sha(readFileSync(join(dir, p)))} ${st.mtimeMs}`;
    }
  };
  anda('');
  return r;
}

/**
 * A task T1 pronta: aberta, com o implementador iniciado, os arquivos commitados na worktree e (por padrão) concluída. `ignorados(wt)` cria o que o git ignora (depois do `abrir`).
 * `mutacoes` é o conteúdo de src/t1-mut.json commitado na worktree (nenhum ⇒ sem o arquivo).
 */
function montar({ plano = PLANO, config = CONFIG_PADRAO, mutacoes = [mut()], arquivos = {}, ignorados, concluir = true, gitignore = '.harness/entregas/\n.harness/worktrees/\nnode_modules\n.env\n' } = {}) {
  const amb = ambiente({ plano, config });
  writeFileSync(join(amb.dir, '.gitignore'), gitignore);
  g(amb.dir, 'add', '.gitignore');
  g(amb.dir, 'commit', '-q', '-m', 'chore: ignorados');
  const wt = amb.wt('T1');
  for (const a of [['abrir', 'T1'], ['iniciar', 'T1', 'implementador']]) assert.equal(amb.cli(a).rc, 0, a.join(' '));
  amb.commitNaWt('T1', 'src/t1.txt', 'ORIG\n');
  if (mutacoes !== null) amb.commitNaWt('T1', 'src/t1-mut.json', json(mutacoes));
  for (const [f, conteudo] of Object.entries(arquivos)) amb.commitNaWt('T1', f, conteudo);
  ignorados?.(wt, amb);
  if (concluir) assert.equal(amb.cli(['concluir', 'T1']).rc, 0);
  return amb;
}

const arquivoDe = (amb, nome, conteudo) => { const f = join(amb.tmpSistema, nome); writeFileSync(f, typeof conteudo === 'string' ? conteudo : json(conteudo)); return f; };
const mutar = (amb, ...args) => amb.cli(['mutar', 'T1', ...args]);
const concluidaSha = (amb) => amb.eventos().filter((e) => e.tipo === 'task.concluida' && e.dados.task === 'T1').at(-1).dados.sha;
/** O que o espelho deixa para trás: pasta `gabarito-mutar-*` no TMPDIR do processo (os logs são arquivos, não pastas) e worktree registrada além da principal e da T1. */
const sobras = (amb) => ({
  pastas: readdirSync(amb.tmpSistema).filter((n) => n.startsWith('gabarito-mutar-') && statSync(join(amb.tmpSistema, n)).isDirectory()),
  wts: g(amb.dir, 'worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree ')).length,
});
const SEM_SOBRAS = { pastas: [], wts: 2 };
const mortas = (r) => { assert.equal(r.rc, 0, `${r.out}${r.err}`); assert.deepEqual(r.j.resultados.map((x) => x.resultado), r.j.resultados.map(() => 'morta')); return r.j; };

describe('mutar: a mutação roda num espelho descartável', () => {
  test('mutar-morta-pelo-cli: a mutação do plano morre no espelho no sha do último task.concluida; a saída diz o que mediu e o espelho sai com tudo', () => {
    const amb = montar();
    const r = mutar(amb, 'm1');
    const j = mortas(r);
    assert.deepEqual([j.task, j.sha, j.mortas], ['T1', concluidaSha(amb), 1]);
    assert.deepEqual(j.resultados.map((x) => [x.nome, x.resultado]), [['m1', 'morta']]);
    assert.ok(Number.isInteger(j.resultados[0].rc) && j.resultados[0].rc !== 0, 'o rc do teste com a mutação (diferente de zero) vai na saída');
    assert.deepEqual(sobras(amb), SEM_SOBRAS, 'o espelho sai por inteiro, com o registro da worktree destacada');
  });

  test('mutar-espelho-no-sha-da-conclusao: o espelho nasce no commit do último task.concluida, não no HEAD da worktree nem no da raiz', () => {
    const amb = montar();
    amb.commitNaWt('T1', 'src/extra.txt', 'DEPOIS\n'); // depois do concluir: o espelho não pode ter este arquivo
    const teste = `${ESPERA} test ! -f src/extra.txt && grep -q ORIG src/t1.txt`;
    writeFileSync(join(amb.wt('T1'), 'src', 't1-mut.json'), json([mut({ teste })]));
    g(amb.wt('T1'), 'commit', '-q', '-am', 'feat(GM-10): teste');
    const r = amb.cli(['mutar', 'T1', '--arquivo', arquivoDe(amb, 'proprias.json', [mut({ nome: 'p1', teste })])]);
    assert.equal(mortas(r).mortas, 1, `${r.out}`);
  });

  test('mutar-basal-vermelho-recusa: teste que já falha sem a mutação sai basal_vermelho (rc 1), nunca morta, com a saída do teste em arquivo', () => {
    const amb = montar({ mutacoes: [mut({ teste: 'echo SAIDA-DO-BASAL; exit 1' })] });
    const r = mutar(amb, 'm1');
    assert.deepEqual([r.rc, r.j.erro], [1, 'basal_vermelho'], r.out);
    assert.deepEqual(r.j.resultados.map((x) => x.resultado), ['basal_vermelho']);
    assert.equal(r.j.mortas, 0);
    assert.doesNotMatch(r.out, /"morta"/, 'basal vermelho nunca aparece como morta');
    const log = r.j.resultados[0].log;
    assert.ok(typeof log === 'string' && existsSync(log), 'a saída do basal está num arquivo');
    assert.match(readFileSync(log, 'utf8'), /SAIDA-DO-BASAL/);
    assert.equal(statSync(log).mode & 0o777, 0o600, 'o arquivo da saída é só do dono');
    assert.deepEqual(sobras(amb), SEM_SOBRAS);
  });

  test('mutar-sem-dependencias: módulo que só existe fora do repositório (node_modules ausente) deixa o basal vermelho', () => {
    const amb = montar({ mutacoes: [mut({ teste: `${ESPERA} node -e "require('dep-x')" && grep -q ORIG src/t1.txt` })] });
    const r = mutar(amb, 'm1');
    assert.deepEqual([r.rc, r.j.erro], [1, 'basal_vermelho'], r.out);
  });

  test('mutar-com-node-modules-da-worktree: o espelho recebe os arquivos ignorados da worktree da task (node_modules e .env) e o teste que depende deles passa no basal', () => {
    const amb = montar({
      gitignore: '.harness/entregas/\n.harness/worktrees/\nnode_modules\n.env\n.tmp-gabarito/\n',
      mutacoes: [mut({ teste: `${ESPERA} node -e "if (require('dep-x') !== 'ok') process.exit(1)" && test -f .env && test ! -e .tmp-gabarito && grep -q ORIG src/t1.txt` })],
      ignorados: (wt) => {
        mkdirSync(join(wt, '.tmp-gabarito'), { recursive: true }); // o relatório do revisor: ignorado pelo git, nunca vai ao espelho
        writeFileSync(join(wt, '.tmp-gabarito', 'review-r1.md'), 'relatorio\n');
        mkdirSync(join(wt, 'node_modules', 'dep-x'), { recursive: true });
        writeFileSync(join(wt, 'node_modules', 'dep-x', 'index.js'), "module.exports = 'ok';\n");
        writeFileSync(join(wt, '.env'), 'SEGREDO=valor-que-nunca-sai\n');
      },
    });
    const r = mutar(amb, 'm1');
    assert.equal(mortas(r).mortas, 1, r.out);
    assert.deepEqual(sobras(amb), SEM_SOBRAS, 'a cópia do ambiente sai com o espelho');
  });

  test('mutar-nao-imprime-ignorado: nem o nome nem o conteúdo do que o git ignora aparece na saída', () => {
    const amb = montar({
      ignorados: (wt) => {
        mkdirSync(join(wt, 'node_modules', 'pacote-secreto'), { recursive: true });
        writeFileSync(join(wt, 'node_modules', 'pacote-secreto', 'index.js'), 'x\n');
        writeFileSync(join(wt, '.env'), 'SEGREDO=valor-que-nunca-sai\n');
      },
    });
    const r = mutar(amb, 'm1');
    assert.equal(mortas(r).mortas, 1);
    for (const proibido of ['node_modules', 'pacote-secreto', '.env', 'valor-que-nunca-sai']) assert.equal((r.out + r.err).includes(proibido), false, `a saída não cita ${proibido}`);
  });

  test('mutar-link-relativo-ve-a-mutacao: o link relativo dos ignorados (monorepo) aponta para o código do ESPELHO, então o teste vê a mutação', () => {
    const amb = montar({
      arquivos: { 'packages/lib/index.js': 'module.exports = "ORIG";\n' },
      ignorados: (wt) => {
        mkdirSync(join(wt, 'node_modules'), { recursive: true });
        symlinkSync('../packages/lib', join(wt, 'node_modules', 'lib'));
      },
      mutacoes: [mut({ arquivo: 'packages/lib/index.js', teste: `${ESPERA} node -e "if (require('lib') !== 'ORIG') process.exit(1)"` })],
    });
    const r = mutar(amb, 'm1');
    assert.equal(mortas(r).mortas, 1, `a mutação tem de ser vista pelo link: ${r.out}`);
  });

  test('mutar-link-absoluto-recusa: link dos ignorados que aponta para dentro da worktree recusa com espelho_compartilhado, sem rodar nada', () => {
    const marca = join(novoTmp('mutar-marca-'), 'rodou');
    const amb = montar({
      arquivos: { 'packages/lib/index.js': 'module.exports = "ORIG";\n' },
      ignorados: (wt) => {
        mkdirSync(join(wt, 'node_modules'), { recursive: true });
        symlinkSync(join(wt, 'packages', 'lib'), join(wt, 'node_modules', 'lib'));
      },
      mutacoes: [mut({ teste: `touch '${marca}'; ${TESTE}` })],
    });
    const r = mutar(amb, 'm1');
    assert.deepEqual([r.rc, r.j.erro], [1, 'espelho_compartilhado'], r.out);
    assert.equal(existsSync(marca), false, 'nenhum teste rodou');
    assert.deepEqual(sobras(amb), SEM_SOBRAS);
  });

  test('mutar-link-relativo-para-a-worktree-recusa: link relativo que sobe até a raiz e desce à worktree cai no código dela: recusa com espelho_compartilhado, sem rodar nada', () => {
    const marca = join(novoTmp('mutar-marca-'), 'rodou');
    const amb = montar({
      arquivos: { 'packages/lib/index.js': 'module.exports = "ORIG";\n' },
      ignorados: (wt) => {
        mkdirSync(join(wt, 'node_modules'), { recursive: true });
        symlinkSync(`${'../'.repeat(40)}${join(wt, 'packages', 'lib').slice(1)}`, join(wt, 'node_modules', 'lib'));
      },
      mutacoes: [mut({ teste: `touch '${marca}'; ${TESTE}` })],
    });
    const r = mutar(amb, 'm1');
    assert.deepEqual([r.rc, r.j.erro], [1, 'espelho_compartilhado'], r.out);
    assert.equal(existsSync(marca), false, 'nenhum teste rodou');
    assert.deepEqual(sobras(amb), SEM_SOBRAS);
  });

  test('mutar-cwd-fora-do-espelho-recusa: cwd absoluto (a worktree) ou ../.. recusa com mutacoes_invalidas e nenhum comando roda, nem o basal', () => {
    for (const cwd of [null, '../..', '..']) {
      const marca = join(novoTmp('mutar-marca-'), 'rodou');
      const amb = montar({ mutacoes: [mut({ teste: `touch '${marca}'; ${TESTE}` })] });
      const fora = cwd ?? amb.wt('T1');
      const r = amb.cli(['mutar', 'T1', '--arquivo', arquivoDe(amb, 'cwd.json', [mut({ nome: 'p1', cwd: fora, teste: `touch '${marca}'; ${TESTE}` })])]);
      assert.deepEqual([r.rc, r.j.erro], [1, 'mutacoes_invalidas'], `${fora}: ${r.out}`);
      assert.match(r.j.mensagem, /cwd fora do espelho/);
      assert.equal(existsSync(marca), false, `${fora}: nenhum comando rodou`);
      assert.deepEqual(sobras(amb), SEM_SOBRAS);
    }
  });

  test('mutar-tempo-zero-nao-prova: o teste que falha em tempo ~zero (frente ao basal) sai nao_provada, rc 1, nunca morta', () => {
    const amb = montar({ mutacoes: [mut({ teste: 'if grep -q MUT src/t1.txt; then exit 3; fi; sleep 0.8' })] });
    const r = mutar(amb, 'm1');
    assert.deepEqual([r.rc, r.j.erro], [1, 'nao_provada'], r.out);
    assert.deepEqual(r.j.resultados.map((x) => x.resultado), ['nao_provada']);
  });

  test('mutar-viva-sai-com-rc-1: o teste que passa com a mutação sai viva (rc 1); só morta é prova', () => {
    const amb = montar({ mutacoes: [mut({ teste: `${ESPERA} true` })] });
    const r = mutar(amb, 'm1');
    assert.deepEqual([r.rc, r.j.erro], [1, 'viva'], r.out);
    assert.equal(r.j.mortas, 0);
  });

  test('mutar-uma-viva-entre-mortas-sai-viva: com várias mutações, a primeira que não morreu decide o erro e todas as medidas vão na saída', () => {
    const amb = montar();
    const f = arquivoDe(amb, 'varias.json', [mut({ nome: 'boa' }), mut({ nome: 'ruim', teste: `${ESPERA} true` }), mut({ nome: 'boa2' })]);
    const r = amb.cli(['mutar', 'T1', '--arquivo', f]);
    assert.deepEqual([r.rc, r.j.erro, r.j.mortas], [1, 'viva', 2], r.out);
    assert.deepEqual(r.j.resultados.map((x) => [x.nome, x.resultado]), [['boa', 'morta'], ['ruim', 'viva'], ['boa2', 'morta']]);
  });

  test('mutar-workflow-sem-tocar-a-worktree: arquivo protegido (workflow) é mutado no espelho sem pergunta, e a worktree e a raiz ficam com os mesmos bytes e mtimes', () => {
    const amb = montar({
      arquivos: { '.github/workflows/ci.yml': 'name: ORIG\n' },
      mutacoes: [mut({ arquivo: '.github/workflows/ci.yml', teste: `${ESPERA} grep -q ORIG .github/workflows/ci.yml` })],
    });
    const antes = { wt: foto(amb.wt('T1')), raiz: foto(amb.dir) };
    const r = mutar(amb, 'm1');
    assert.equal(mortas(r).mortas, 1, r.out);
    assert.deepEqual(foto(amb.wt('T1')), antes.wt, 'a worktree da task não mudou (nem o mtime)');
    assert.deepEqual(foto(amb.dir), antes.raiz, 'a raiz não mudou');
  });

  test('mutar-propria-do-revisor: --arquivo roda mutação que não está no plano; nome que não está no arquivo da task é recusado sem aplicar', () => {
    const amb = montar();
    const r = amb.cli(['mutar', 'T1', '--arquivo', arquivoDe(amb, 'propria.json', [mut({ nome: 'propria-do-revisor' })])]);
    assert.equal(mortas(r).resultados[0].nome, 'propria-do-revisor');
    const nenhuma = mutar(amb, 'nao-existe');
    assert.deepEqual([nenhuma.rc, nenhuma.j.erro], [1, 'mutacao_inexistente'], nenhuma.out);
    assert.deepEqual(sobras(amb), SEM_SOBRAS);
  });

  test('mutar-sem-conclusao-recusa: task que nunca concluiu não tem sha para espelhar; recusa sem criar espelho', () => {
    const amb = montar({ concluir: false });
    const r = mutar(amb, 'm1');
    assert.deepEqual([r.rc, r.j.erro], [1, 'sem_conclusao'], r.out);
    assert.deepEqual(sobras(amb), SEM_SOBRAS);
  });

  test('mutar-uso: sem nome nem arquivo, ou com os dois, é uso (rc 2); mutar sem mutação no plano e sem arquivo recusa', () => {
    const amb = montar();
    const f = arquivoDe(amb, 'u.json', [mut({ nome: 'u' })]);
    for (const args of [['mutar', 'T1'], ['mutar', 'T1', 'm1', '--arquivo', f], ['mutar', 'T1', 'a', 'b']]) {
      const r = amb.cli(args);
      assert.deepEqual([r.rc, r.j.erro], [2, 'uso'], args.join(' '));
    }
    const semCampo = amb.cli(['mutar', 'T4', 'm1']);
    assert.equal(semCampo.j.erro, 'sem_conclusao', 'T4 nem concluiu');
  });

  test('mutar-banco-sem-restauro-recusa: mutação em arquivo de banco sem restauro recusa ANTES de aplicar (a mesma regra do integrar): nem o basal roda, nem o espelho nasce', () => {
    const marca = join(novoTmp('mutar-marca-'), 'rodou');
    const amb = montar({
      config: { ...CONFIG_PADRAO, gates: { ...CONFIG_PADRAO.gates, banco: ['src/db.dat'] } },
      arquivos: { 'src/db.dat': 'ORIG\n' },
      mutacoes: [mut({ arquivo: 'src/db.dat', teste: `touch '${marca}'; ${ESPERA} grep -q ORIG src/db.dat` })],
    });
    const r = mutar(amb, 'm1');
    assert.deepEqual([r.rc, r.j.erro], [1, 'mutacoes_invalidas'], r.out);
    assert.ok(r.j.problemas.some((p) => p.codigo === 'mutacao_sem_restauro'), JSON.stringify(r.j.problemas));
    assert.equal(existsSync(marca), false, 'nada rodou');
    assert.deepEqual(sobras(amb), SEM_SOBRAS);
  });

  test('mutar-config-ausente-nao-e-ilegivel: harness.config.json ausente no commit vale como config vazia (a mutação roda); config que não é JSON recusa antes de aplicar', () => {
    const plano = planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt', 'src/t1-mut.json', 'harness.config.json'], mutacoes: 'src/t1-mut.json' }]);
    const sem = montar({ plano, concluir: false });
    g(sem.wt('T1'), 'rm', '-q', 'harness.config.json');
    g(sem.wt('T1'), 'commit', '-q', '-m', 'feat(GM-10): sem config');
    assert.equal(sem.cli(['concluir', 'T1']).rc, 0);
    const r = mutar(sem, 'm1');
    assert.equal(mortas(r).mortas, 1, `config ausente é config vazia: ${r.out}`);
    const torta = montar({ plano, concluir: false });
    torta.commitNaWt('T1', 'harness.config.json', '{ nao json');
    assert.equal(torta.cli(['concluir', 'T1']).rc, 0);
    const t = mutar(torta, 'm1');
    assert.deepEqual([t.rc, t.j.erro], [1, 'config_ilegivel'], t.out);
    assert.deepEqual(sobras(torta), SEM_SOBRAS);
  });

  test('mutar-fora-do-escopo-recusa: mutação própria em arquivo fora do escopo da task recusa antes de aplicar', () => {
    const amb = montar();
    const r = amb.cli(['mutar', 'T1', '--arquivo', arquivoDe(amb, 'fora.json', [mut({ nome: 'fora', arquivo: 'src/a.txt' })])]);
    assert.deepEqual([r.rc, r.j.erro], [1, 'mutacoes_invalidas'], r.out);
    assert.ok(r.j.problemas.some((p) => p.codigo === 'mutacoes_escopo'));
  });
});

describe('mutar: o recurso (banco) é restaurado', () => {
  const comBanco = (restaurar, extra = {}) => {
    const contador = join(novoTmp('mutar-contador-'), 'restauros');
    const estado = novoTmp('mutar-estado-');
    const amb = montar({
      config: { ...CONFIG_PADRAO, gates: { ...CONFIG_PADRAO.gates, restaurar: [{ arquivo: 'src/db.dat', recurso: 'banco', comando: restaurar(contador) }] } },
      arquivos: { 'src/db.dat': 'ORIG\n' },
      mutacoes: [mut({ arquivo: 'src/db.dat', teste: `${ESPERA} grep -q ORIG src/db.dat` })],
      ...extra,
    });
    return { amb, contador, estado, cli: (args) => amb.cli(args, { extra: { GABARITO_ESTADO_DIR: estado } }) };
  };

  test('mutar-restaura-o-recurso: o comando de restauro roda depois da mutação, a repetição final fica verde e a marca do recurso sai', () => {
    const { amb, contador, estado, cli } = comBanco((c) => `echo restaurou >> '${c}'`);
    const r = cli(['mutar', 'T1', 'm1']);
    assert.equal(mortas(r).mortas, 1, `${r.out}${r.err}`);
    assert.equal(readFileSync(contador, 'utf8'), 'restaurou\n', 'o restauro rodou uma vez');
    assert.deepEqual(existsSync(join(estado, 'sujo')) ? readdirSync(join(estado, 'sujo')) : [], [], 'a marca do recurso saiu');
    assert.deepEqual(sobras(amb), SEM_SOBRAS);
  });

  test('mutar-recurso-em-uso-nao-roda-o-basal: a marca viva de outro gate no banco recusa com recurso_em_uso ANTES de qualquer comando do teste (a ordem do gate: marca, depois o basal)', async () => {
    const marcador = join(novoTmp('mutar-basal-'), 'tocou-o-banco');
    const { amb, estado } = comBanco(() => 'true', { mutacoes: [mut({ arquivo: 'src/db.dat', teste: `touch '${marcador}'; ${ESPERA} grep -q ORIG src/db.dat` })] });
    const R = await import('../lib/restauro.mjs');
    const pd = R.pastaDasMarcas({ ...process.env, GABARITO_ESTADO_DIR: estado });
    const a = await R.abrirMarca({ recurso: 'banco', projeto: R.projetoDe(amb.dir).projeto, dir: pd.dir, eu: R.euMesmo(), raizAtual: amb.dir, rodar: async () => ({ rc: 0 }), prazoS: 5, dados: { comando: 'true', arquivo: 'src/db.dat', raiz: amb.dir, sha256: 'a'.repeat(64) } });
    assert.equal(a.ok, true, JSON.stringify(a));
    const r = amb.cli(['mutar', 'T1', 'm1'], { extra: { GABARITO_ESTADO_DIR: estado } });
    assert.deepEqual([r.rc, r.j.erro], [1, 'recurso_em_uso'], r.out);
    assert.equal(existsSync(marcador), false, 'o basal não rodou sobre o recurso em uso');
    assert.equal(readdirSync(join(estado, 'sujo')).length, 1, 'a marca do outro gate segue');
    assert.deepEqual(sobras(amb), SEM_SOBRAS);
  });

  test('mutar-basal-vermelho-com-recurso-tira-a-marca: basal vermelho no banco sai basal_vermelho e a marca que abriu antes do basal sai (nada de recurso sujo)', () => {
    const { estado, cli } = comBanco(() => 'true', { mutacoes: [mut({ arquivo: 'src/db.dat', teste: 'exit 1' })] });
    const r = cli(['mutar', 'T1', 'm1']);
    assert.deepEqual([r.rc, r.j.erro], [1, 'basal_vermelho'], r.out);
    assert.deepEqual(existsSync(join(estado, 'sujo')) ? readdirSync(join(estado, 'sujo')) : [], [], 'a marca saiu');
  });

  test('mutar-restauro-que-falha-mantem-a-marca: restauro com rc diferente de zero recusa (restauro_falhou), mantém a marca e aponta recurso limpar', () => {
    const { estado, cli } = comBanco(() => 'exit 1');
    const r = cli(['mutar', 'T1', 'm1']);
    assert.deepEqual([r.rc, r.j.erro], [1, 'restauro_falhou'], r.out);
    assert.match(r.j.mensagem, /recurso limpar banco/);
    assert.equal(readdirSync(join(estado, 'sujo')).length, 1, 'a marca fica: o recurso está sujo');
  });
});

describe('mutar: o executor é do teste de módulo', () => {
  const depsDe = (amb, extra = {}) => ({
    cwd: amb.dir, flags: {}, Falha, gravar: () => { throw new Error('mutar não grava'); }, gravarSemPlano: () => { throw new Error('mutar não grava'); },
    lerDiarioEstrito, contexto: (e = {}) => contexto(amb.dir, e), carregarPlano, raizDe: () => amb.dir, rodar: rodarProcesso, agora: Date.now, env: { ...amb.env }, ...extra,
  });
  const comTmpDoTeste = async (amb, fn) => { const antes = process.env.TMPDIR; process.env.TMPDIR = amb.tmpSistema; try { return await fn(); } finally { if (antes === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = antes; } };

  test('mutar-descarta-quando-lanca: o teste que lança (ou o executor que quebra) não deixa espelho, e a worktree da task segue com os mesmos bytes', async () => {
    const amb = montar();
    const antes = foto(amb.wt('T1'));
    const rodarTeste = (nome, cmd, cwd) => { if (nome.endsWith('sem mutação')) return rodarShell(nome, cmd, cwd); throw new Error('executor quebrou'); };
    await comTmpDoTeste(amb, () => assert.rejects(() => modulo.mutar(depsDe(amb, { rodarTeste }), ['T1', 'm1'], {}), /executor quebrou/));
    assert.deepEqual(sobras(amb), SEM_SOBRAS, 'o espelho sai mesmo quando o teste lança');
    assert.deepEqual(foto(amb.wt('T1')), antes);
  });

  test('mutar-espelho-0700: o espelho vive numa pasta só do dono, no commit da conclusão, e o teste roda dentro dele (nunca na worktree)', async () => {
    const amb = montar();
    const vistos = [];
    const rodarTeste = (nome, cmd, cwd) => { vistos.push({ nome, cwd, modo: statSync(join(cwd, '..')).mode & 0o777, head: g(cwd, 'rev-parse', 'HEAD') }); return rodarShell(nome, cmd, cwd); };
    await comTmpDoTeste(amb, () => modulo.mutar(depsDe(amb, { rodarTeste }), ['T1', 'm1'], {}));
    assert.ok(vistos.length >= 2, 'basal e mutação');
    for (const v of vistos) {
      assert.equal(v.modo, 0o700, `${v.nome}: a pasta do espelho é só do dono`);
      assert.equal(v.head, concluidaSha(amb));
      assert.equal(v.cwd.startsWith(amb.wt('T1')), false, 'nunca a worktree da task');
      assert.equal(v.cwd.startsWith(amb.dir), false, 'nunca a raiz');
    }
  });
});

describe('mutacoes: gravar as mutações da task, só criando ou acrescentando', () => {
  const de = (amb, lista, nome = 'de.json') => arquivoDe(amb, nome, lista);
  const grava = (amb, lista, { cwd, task = 'T1' } = {}) => amb.cli(['mutacoes', task, '--de', de(amb, lista)], { cwd: cwd ?? amb.wt(task) });
  const doArquivo = (amb) => JSON.parse(readFileSync(join(amb.wt('T1'), 'src', 't1-mut.json'), 'utf8'));
  const gravadas = (amb, task = 'T1') => amb.eventos().filter((e) => e.tipo === 'mutacoes.gravadas' && e.dados.task === task).map((e) => e.dados);
  /** T1 em implementação, sem arquivo de mutações ainda. */
  const emImpl = (extra = {}) => montar({ mutacoes: null, concluir: false, ...extra });

  test('mutacoes-cria: sem arquivo ainda, grava a lista na worktree da task (o arquivo está no escopo) e registra o evento', () => {
    const amb = emImpl();
    const r = grava(amb, [mut()]);
    assert.equal(r.rc, 0, `${r.out}${r.err}`);
    assert.deepEqual(doArquivo(amb), [mut()]);
    assert.equal(existsSync(join(amb.dir, 'src', 't1-mut.json')), false, 'na raiz nada: o arquivo é da worktree');
    assert.deepEqual([r.j.task, r.j.total, r.j.acrescentadas, r.j.gravado_em], ['T1', 1, 1, 'worktree']);
    assert.equal(gravadas(amb).length, 1);
  });

  test('mutacoes-grava-evento: o evento carrega só {task, sha256 do arquivo, total, acrescentadas}, e a saída repete o mesmo', () => {
    const amb = emImpl();
    const plano = readFileSync(join(amb.entregas, 'plano.json'));
    const tiposAntes = amb.tipos();
    const r = grava(amb, [mut(), mut2()]);
    assert.equal(r.rc, 0, r.out);
    assert.deepEqual(readFileSync(join(amb.entregas, 'plano.json')), plano, 'o plano.json não é tocado');
    assert.deepEqual(amb.tipos().slice(tiposAntes.length), ['mutacoes.gravadas'], 'só o evento: sem pergunta à Sombra, sem emenda');
    const bytes = readFileSync(join(amb.wt('T1'), 'src', 't1-mut.json'));
    const [e] = gravadas(amb);
    assert.deepEqual(e, { task: 'T1', sha256: sha(bytes), total: 2, acrescentadas: 2 });
    assert.deepEqual([r.j.sha256, r.j.total, r.j.acrescentadas], [e.sha256, 2, 2]);
  });

  test('mutacoes-acrescenta: a lista inteira com um item novo acrescenta (a ordem antiga fica, o novo vai ao fim); o evento conta o total e o acréscimo; repetir a mesma lista não grava outro evento', () => {
    const amb = emImpl();
    assert.equal(grava(amb, [mut()]).rc, 0);
    const r = grava(amb, [mut(), mut2()]);
    assert.equal(r.rc, 0, r.out);
    assert.deepEqual(doArquivo(amb).map((m) => m.nome), ['m1', 'm2']);
    assert.deepEqual(gravadas(amb).map((e) => [e.total, e.acrescentadas]), [[1, 1], [2, 1]]);
    const igual = grava(amb, [mut(), mut2()]);
    assert.equal(igual.rc, 0, igual.out);
    assert.deepEqual([igual.j.igual, igual.j.acrescentadas, igual.j.evento], [true, 0, null]);
    assert.equal(gravadas(amb).length, 2, 'a mesma lista de novo não é acréscimo e não grava evento');
  });

  test('mutacoes-mesmo-conteudo-nao-conta: mesmo nome e mesmo conteúdo (mesmo com as chaves em outra ordem) não é acréscimo', () => {
    const amb = emImpl();
    assert.equal(grava(amb, [mut()]).rc, 0);
    const reordenada = { teste: TESTE, para: 'MUT', de: 'ORIG', arquivo: 'src/t1.txt', nome: 'm1' };
    const r = grava(amb, [reordenada, mut2()]);
    assert.equal(r.rc, 0, r.out);
    assert.deepEqual([r.j.total, r.j.acrescentadas], [2, 1], 'só o m2 é novo');
  });

  test('mutacoes-trocar-recusa: mesmo nome com conteúdo diferente é troca, e troca é emenda: recusa com a emenda como saída, sem gravar arquivo nem evento', () => {
    const amb = emImpl();
    assert.equal(grava(amb, [mut()]).rc, 0);
    const antes = readFileSync(join(amb.wt('T1'), 'src', 't1-mut.json'));
    const r = grava(amb, [mut({ para: 'OUTRA-COISA' })]);
    assert.deepEqual([r.rc, r.j.erro], [1, 'mutacoes_so_acrescenta'], r.out);
    assert.match(r.j.mensagem, /emenda propor --task T1/);
    assert.deepEqual(r.j.trocadas, ['m1']);
    assert.deepEqual(readFileSync(join(amb.wt('T1'), 'src', 't1-mut.json')), antes, 'o arquivo não mudou');
    assert.equal(gravadas(amb).length, 1, 'nenhum evento novo');
  });

  test('mutacoes-remover-recusa: item a menos é remoção e recusa (a lista da task é a inteira), sem gravar', () => {
    const amb = emImpl();
    assert.equal(grava(amb, [mut(), mut2()]).rc, 0);
    const antes = readFileSync(join(amb.wt('T1'), 'src', 't1-mut.json'));
    const r = grava(amb, [mut()]);
    assert.deepEqual([r.rc, r.j.erro], [1, 'mutacoes_so_acrescenta'], r.out);
    assert.deepEqual(r.j.removidas, ['m2']);
    assert.match(r.j.mensagem, /emenda propor --task T1/);
    assert.deepEqual(readFileSync(join(amb.wt('T1'), 'src', 't1-mut.json')), antes);
    assert.equal(gravadas(amb).length, 1);
  });

  test('mutacoes-de-outra-task-recusa: de dentro da worktree de outra task recusa; do checkout principal (o orquestrador) grava na worktree da task pedida', () => {
    const amb = emImpl();
    assert.equal(amb.cli(['abrir', 'T2']).rc, 0);
    paraAntiga(amb, 'T2'); // no caminho antigo a entrega sai da branch da worktree: outra task, nunca outra entrega
    const outra = grava(amb, [mut()], { cwd: amb.wt('T2') });
    assert.deepEqual([outra.rc, outra.j.erro], [1, 'outra_task'], outra.out);
    assert.equal(existsSync(join(amb.wt('T1'), 'src', 't1-mut.json')), false, 'nada gravado na T1');
    assert.equal(gravadas(amb).length, 0);
    const doOrquestrador = grava(amb, [mut()], { cwd: amb.dir });
    assert.equal(doOrquestrador.rc, 0, doOrquestrador.out);
    assert.deepEqual(doArquivo(amb), [mut()]);
    const propria = grava(amb, [mut(), mut2()], { cwd: join(amb.wt('T1'), 'src') });
    assert.equal(propria.rc, 0, 'de uma pasta dentro da própria worktree vale');
  });

  const ESTADOS_FECHADOS = {
    concluida: (t) => IMPL_E(t),
    em_revisao: (t) => [...IMPL_E(t), ['task.iniciada', { task: t, papel: 'revisor', sha: 'a'.repeat(40) }]],
    aprovada: (t) => [...IMPL_E(t), ['task.iniciada', { task: t, papel: 'revisor', sha: 'a'.repeat(40) }], APROVA_E(t)],
    integrada: (t) => [...IMPL_E(t), ['task.iniciada', { task: t, papel: 'revisor', sha: 'a'.repeat(40) }], APROVA_E(t), INTEGRA_E(t)],
  };
  for (const [estado, eventos] of Object.entries(ESTADOS_FECHADOS)) {
    test(`mutacoes-${estado}-recusa: a task em ${estado} não recebe mutação por comando (só por emenda), nada é gravado`, () => {
      const amb = ambiente({ plano: PLANO });
      amb.semear(eventos('T1'));
      const antes = amb.eventos().length;
      const r = amb.cli(['mutacoes', 'T1', '--de', de(amb, [mut()])]);
      assert.deepEqual([r.rc, r.j.erro, r.j.estado], [1, 'task_fechada', estado], r.out);
      assert.equal(amb.eventos().length, antes);
    });
  }

  test('mutacoes-estados-abertos-passam: task pendente, implementando e corrigindo não são recusadas como fechadas (a recusa, se houver, é de outra regra)', () => {
    const amb = ambiente({ plano: PLANO });
    amb.semear([...IMPL_E('T2'), ['task.iniciada', { task: 'T2', papel: 'revisor', sha: 'a'.repeat(40) }], ['review.veredito', { task: 'T2', veredito: 'REPROVADO', rodada: 1, blocker: 0, major: 1 }], ['task.iniciada', { task: 'T2', papel: 'correcao' }]]);
    amb.semear([['task.iniciada', { task: 'T3', papel: 'implementador' }]]);
    for (const t of ['T1', 'T2', 'T3']) {
      const r = amb.cli(['mutacoes', t, '--de', de(amb, [mut({ arquivo: `src/${t.toLowerCase()}.txt` })])]);
      assert.notEqual(r.j.erro, 'task_fechada', `${t}: ${r.out}`);
    }
  });

  test('mutacoes-link-para-fora-recusa: o arquivo (ou uma pasta do caminho) que é link simbólico para fora da raiz recusa sem gravar; o link que fica dentro da raiz vale', () => {
    const fora = novoTmp('mutacoes-fora-');
    writeFileSync(join(fora, 'alvo.json'), '[]\n');
    // o arquivo é link para fora
    const a = emImpl();
    symlinkSync(join(fora, 'alvo.json'), join(a.wt('T1'), 'src', 't1-mut.json'));
    const ra = grava(a, [mut()]);
    assert.deepEqual([ra.rc, ra.j.erro], [1, 'caminho_fora_da_raiz'], ra.out);
    assert.equal(readFileSync(join(fora, 'alvo.json'), 'utf8'), '[]\n', 'o alvo de fora não foi tocado');
    assert.equal(lstatSync(join(a.wt('T1'), 'src', 't1-mut.json')).isSymbolicLink(), true, 'o link continua link');
    assert.equal(gravadas(a).length, 0);
    // uma pasta do caminho é link para fora
    const planoExt = planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt', 'ext'], mutacoes: 'ext/mut.json' }]);
    const b = montar({ plano: planoExt, mutacoes: null, concluir: false });
    symlinkSync(fora, join(b.wt('T1'), 'ext'));
    const rb = grava(b, [mut()]);
    assert.deepEqual([rb.rc, rb.j.erro], [1, 'caminho_fora_da_raiz'], rb.out);
    assert.equal(existsSync(join(fora, 'mut.json')), false, 'nada foi criado fora da raiz');
    // link que fica dentro da raiz: grava no alvo e mantém o link
    const c = emImpl();
    writeFileSync(join(c.wt('T1'), 'src', 'real.json'), '[]\n');
    symlinkSync('real.json', join(c.wt('T1'), 'src', 't1-mut.json'));
    const rc = grava(c, [mut()]);
    assert.equal(rc.rc, 0, rc.out);
    assert.deepEqual(JSON.parse(readFileSync(join(c.wt('T1'), 'src', 'real.json'), 'utf8')), [mut()]);
    assert.equal(lstatSync(join(c.wt('T1'), 'src', 't1-mut.json')).isSymbolicLink(), true);
  });

  test('mutacoes-banco-sem-restauro-recusa: mutação de banco sem restauro recusa pela mesma regra do integrar, sem gravar', () => {
    const amb = emImpl({ config: { ...CONFIG_PADRAO, gates: { ...CONFIG_PADRAO.gates, banco: ['src/db.dat'] } } });
    const r = grava(amb, [mut({ arquivo: 'src/db.dat' })]);
    assert.deepEqual([r.rc, r.j.erro], [1, 'mutacoes_invalidas'], r.out);
    assert.ok(r.j.problemas.some((p) => p.codigo === 'mutacao_sem_restauro'));
    assert.equal(existsSync(join(amb.wt('T1'), 'src', 't1-mut.json')), false);
    assert.equal(gravadas(amb).length, 0);
    const com = grava(amb, [mut({ arquivo: 'src/db.dat', recurso: 'banco', restaurar: 'true' })]);
    assert.equal(com.rc, 0, `com restauro declarado passa: ${com.out}`);
  });

  test('mutacoes-formato-recusa: arquivo fora do escopo, nome repetido, lista vazia, JSON ruim e --de ausente recusam sem gravar', () => {
    const amb = emImpl();
    const casos = [
      [[mut({ arquivo: 'src/a.txt' })], 'mutacoes_invalidas'],
      [[mut(), mut()], 'mutacoes_invalidas'],
      [[], 'mutacoes_invalidas'],
      [[{ nome: 'x' }], 'mutacoes_invalidas'],
    ];
    for (const [lista, erro] of casos) {
      const r = grava(amb, lista);
      assert.deepEqual([r.rc, r.j.erro], [1, erro], `${JSON.stringify(lista)}: ${r.out}`);
    }
    const ruim = amb.cli(['mutacoes', 'T1', '--de', arquivoDe(amb, 'ruim.json', '{nao json')], { cwd: amb.wt('T1') });
    assert.equal(ruim.j.erro, 'mutacoes_invalidas');
    const ausente = amb.cli(['mutacoes', 'T1', '--de', join(amb.tmpSistema, 'nao-existe.json')], { cwd: amb.wt('T1') });
    assert.equal(ausente.j.erro, 'mutacoes_invalidas');
    const semDe = amb.cli(['mutacoes', 'T1'], { cwd: amb.wt('T1') });
    assert.deepEqual([semDe.rc, semDe.j.erro], [2, 'uso']);
    assert.equal(existsSync(join(amb.wt('T1'), 'src', 't1-mut.json')), false, 'nenhuma recusa gravou');
    assert.equal(gravadas(amb).length, 0);
  });

  test('mutacoes-sem-campo-recusa: task que o plano não declara com `mutacoes` recusa (o caminho é do plano, REQ-PLN-1); task fora do plano também', () => {
    const amb = emImpl();
    const r = amb.cli(['mutacoes', 'T4', '--de', de(amb, [mut({ arquivo: 'src/t4.txt' })])]);
    assert.deepEqual([r.rc, r.j.erro], [1, 'sem_campo_mutacoes'], r.out);
    const fora = amb.cli(['mutacoes', 'T9', '--de', de(amb, [mut()])]);
    assert.deepEqual([fora.rc, fora.j.erro], [1, 'task_fora_do_plano'], fora.out);
  });

  test('mutacoes-fora-do-escopo-grava-na-raiz: o arquivo do plano que não é do escopo da task fica na raiz principal (nunca na worktree)', () => {
    const amb = emImpl();
    mkdirSync(join(amb.dir, '.harness'), { recursive: true });
    writeFileSync(join(amb.dir, '.harness', 'mut-T3.json'), json([mut({ nome: 'm0', arquivo: 'src/t3.txt', teste: TESTE })]));
    const r = amb.cli(['mutacoes', 'T3', '--de', de(amb, [mut({ nome: 'm0', arquivo: 'src/t3.txt', teste: TESTE }), mut({ nome: 'm9', arquivo: 'src/t3.txt' })])]);
    assert.equal(r.rc, 0, r.out);
    assert.deepEqual([r.j.gravado_em, r.j.total, r.j.acrescentadas], ['raiz', 2, 2], 'sem evento anterior, o total inteiro é acréscimo (o arquivo já existia, mas nenhum comando o gravou)');
    assert.deepEqual(JSON.parse(readFileSync(join(amb.dir, '.harness', 'mut-T3.json'), 'utf8')).map((m) => m.nome), ['m0', 'm9']);
  });

  test('mutacoes-config-ilegivel-recusa: harness.config.json da raiz que não é JSON recusa sem gravar (ausente seria config vazia)', () => {
    const amb = emImpl();
    writeFileSync(join(amb.dir, 'harness.config.json'), '{ nao json');
    const r = grava(amb, [mut()]);
    assert.deepEqual([r.rc, r.j.erro], [1, 'config_ilegivel'], r.out);
    assert.equal(existsSync(join(amb.wt('T1'), 'src', 't1-mut.json')), false);
  });

  test('mutacoes-worktree-ausente-recusa: arquivo no escopo e worktree que não existe recusa (rode abrir), sem gravar na raiz', () => {
    const amb = ambiente({ plano: PLANO });
    const r = amb.cli(['mutacoes', 'T2', '--de', de(amb, [mut({ arquivo: 'src/t2.txt' })])]);
    assert.deepEqual([r.rc, r.j.erro], [1, 'worktree_ausente'], r.out);
    assert.equal(existsSync(join(amb.dir, 'src', 't2-mut.json')), false);
  });

  test('mutacoes-repete-e-grava-evento-perdido: o evento que não gravou deixa o arquivo mudado (rc 1, dizendo que o arquivo já mudou); repetir grava só o evento, com o acréscimo contado contra o último evento', () => {
    const amb = emImpl();
    assert.equal(grava(amb, [mut()]).rc, 0);
    // o diário some do alcance de escrita: o arquivo muda, o evento não
    chmodSync(amb.entregas, 0o555);
    let perdido;
    try { perdido = grava(amb, [mut(), mut2()]); } finally { chmodSync(amb.entregas, 0o755); }
    if (process.getuid?.() !== 0) {
      assert.equal(perdido.rc, 1, perdido.out);
      assert.match(perdido.j.mensagem, /o arquivo src\/t1-mut\.json já mudou/);
      assert.equal(perdido.j.arquivo_mudou, true);
      assert.equal(doArquivo(amb).length, 2, 'o arquivo já mudou');
      assert.equal(gravadas(amb).length, 1, 'e o evento não saiu');
      const de2 = grava(amb, [mut(), mut2()]);
      assert.equal(de2.rc, 0, de2.out);
      assert.deepEqual(gravadas(amb).map((e) => [e.total, e.acrescentadas]), [[1, 1], [2, 1]], 'total de agora menos o total do último evento');
      assert.equal(grava(amb, [mut(), mut2()]).j.igual, true, 'e agora repetir não grava de novo');
    }
  });

  test('mutacoes-evento-perdido-sem-evento-anterior: arquivo já igual ao --de e nenhum evento ainda grava o evento com o total inteiro como acréscimo', () => {
    const amb = emImpl();
    writeFileSync(join(amb.wt('T1'), 'src', 't1-mut.json'), json([mut(), mut2()]));
    const r = grava(amb, [mut(), mut2()]);
    assert.equal(r.rc, 0, r.out);
    assert.deepEqual(gravadas(amb), [{ task: 'T1', sha256: sha(readFileSync(join(amb.wt('T1'), 'src', 't1-mut.json'))), total: 2, acrescentadas: 2 }]);
  });

  test('mutacoes-evento-com-sha-diferente-grava: o arquivo mudou desde o último evento (mesmo total): o sha256 difere, então grava o evento (acrescentadas 0)', () => {
    const amb = emImpl();
    assert.equal(grava(amb, [mut()]).rc, 0);
    amb.semear([['mutacoes.gravadas', { task: 'T1', sha256: 'b'.repeat(64), total: 1, acrescentadas: 1 }]]);
    const r = grava(amb, [mut()]);
    assert.equal(r.rc, 0, r.out);
    assert.deepEqual(gravadas(amb).at(-1), { task: 'T1', sha256: sha(readFileSync(join(amb.wt('T1'), 'src', 't1-mut.json'))), total: 1, acrescentadas: 0 });
  });

  describe('a releitura de dentro do gravar (uma condição por teste)', () => {
    const depsDe = (amb, gravar) => ({
      cwd: amb.wt('T1'), flags: { de: arquivoDe(amb, 'rel.json', [mut(), mut2()]) }, Falha, gravar, gravarSemPlano: () => { throw new Error('não'); },
      lerDiarioEstrito, contexto: (e = {}) => contexto(amb.wt('T1'), e), carregarPlano, raizDe: () => amb.dir, rodar: rodarProcesso, agora: Date.now, env: { ...amb.env },
    });
    /** O `gravar` falso: roda `muda()` (o mundo muda depois da conferência), relê o diário como o real e chama o `antes`. */
    const falso = (amb, muda) => {
      const gravados = [];
      const gravar = (c, plano, tipo, dados, antes) => { muda(); antes({}, lerDiarioEstrito(c.dirEntrega)); gravados.push({ tipo, dados }); return { tipo, ...dados }; };
      return { gravar, gravados };
    };

    test('releitura-task-fechou: a task fechou entre a conferência e a gravação ⇒ task_fechada, nada gravado', async () => {
      const amb = emImpl();
      const { gravar, gravados } = falso(amb, () => amb.semear([['task.concluida', { task: 'T1', sha: 'a'.repeat(40) }]]));
      await assert.rejects(() => modulo.mutacoes(depsDe(amb, gravar), ['T1'], depsDe(amb, gravar).flags), (e) => e.erro === 'task_fechada');
      assert.deepEqual(gravados, []);
    });

    test('releitura-outra-gravacao-entrou: outra mutacoes.gravadas da task entrou entre a conferência e a gravação ⇒ diario_mudou, nada gravado', async () => {
      const amb = emImpl();
      const { gravar, gravados } = falso(amb, () => amb.semear([['mutacoes.gravadas', { task: 'T1', sha256: 'c'.repeat(64), total: 1, acrescentadas: 1 }]]));
      await assert.rejects(() => modulo.mutacoes(depsDe(amb, gravar), ['T1'], depsDe(amb, gravar).flags), (e) => e.erro === 'diario_mudou');
      assert.deepEqual(gravados, []);
    });

    test('releitura-arquivo-mudou: o arquivo de mutações mudou entre a conta e a gravação do evento ⇒ arquivo_mudou, nada gravado', async () => {
      const amb = emImpl();
      const { gravar, gravados } = falso(amb, () => writeFileSync(join(amb.wt('T1'), 'src', 't1-mut.json'), json([mut(), mut2(), mut2({ nome: 'm3' })])));
      await assert.rejects(() => modulo.mutacoes(depsDe(amb, gravar), ['T1'], depsDe(amb, gravar).flags), (e) => e.erro === 'arquivo_mudou');
      assert.deepEqual(gravados, []);
    });

    test('releitura-item-sobrescrito-por-outra-chamada: outra chamada sobrescreve o arquivo entre a gravação e a releitura (os itens desta somem) ⇒ arquivo_mudou, nenhum evento', async () => {
      const amb = emImpl();
      const { gravar, gravados } = falso(amb, () => {});
      const deps = { ...depsDe(amb, gravar), aposGravarArquivo: (destino) => writeFileSync(destino, json([mut({ nome: 'de-outra-chamada' })])) };
      await assert.rejects(() => modulo.mutacoes(deps, ['T1'], deps.flags), (e) => e.erro === 'arquivo_mudou' && /já não traz todos os itens/.test(e.message));
      assert.deepEqual(gravados, [], 'nenhum evento diz que os itens estão lá');
    });

    test('releitura-sem-mudanca-grava: sem nada mudando, o evento sai pelo gravar com os dados da conta', async () => {
      const amb = emImpl();
      const { gravar, gravados } = falso(amb, () => {});
      const r = await modulo.mutacoes(depsDe(amb, gravar), ['T1'], depsDe(amb, gravar).flags);
      assert.deepEqual(gravados.map((x) => [x.tipo, x.dados.total, x.dados.acrescentadas]), [['mutacoes.gravadas', 2, 2]]);
      assert.equal(r.total, 2);
    });
  });
});

describe('o revisor vê o que entrou por comando', () => {
  test('revisor-ve-a-diferenca: o `iniciar <task> revisor` devolve {total, acrescentadas} do último mutacoes.gravadas', () => {
    const amb = montar({ mutacoes: null, concluir: false });
    const f1 = arquivoDe(amb, 'um.json', [mut()]);
    const f2 = arquivoDe(amb, 'dois.json', [mut(), mut2()]);
    assert.equal(amb.cli(['mutacoes', 'T1', '--de', f1], { cwd: amb.wt('T1') }).rc, 0);
    assert.equal(amb.cli(['mutacoes', 'T1', '--de', f2], { cwd: amb.wt('T1') }).rc, 0);
    amb.commitNaWt('T1', 'src/t1-mut.json', readFileSync(join(amb.wt('T1'), 'src', 't1-mut.json'), 'utf8'));
    assert.equal(amb.cli(['concluir', 'T1']).rc, 0);
    const r = amb.cli(['iniciar', 'T1', 'revisor']);
    assert.equal(r.rc, 0, `${r.out}${r.err}`);
    assert.deepEqual(r.j.mutacoes, { total: 2, acrescentadas: 1 }, 'o último evento: 2 no total, 1 acrescentada');
  });

  test('revisor-sem-comando-nao-ve-diferenca: sem mutacoes.gravadas o `iniciar revisor` não traz o campo', () => {
    const amb = montar();
    const r = amb.cli(['iniciar', 'T1', 'revisor']);
    assert.equal(r.rc, 0, `${r.out}${r.err}`);
    assert.equal(Object.hasOwn(r.j, 'mutacoes'), false);
  });
});
