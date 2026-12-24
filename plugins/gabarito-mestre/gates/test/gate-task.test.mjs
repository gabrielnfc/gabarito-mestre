/**
 * Testes do gate de task (REQ-LOOP-4). Repositório git temporário por caso; nada fixo do repo do plugin.
 *
 * MUTAÇÕES PRESCRITAS (cada uma tem que derrubar a suíte): ver task-3-mut.json da entrega.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, cpSync, readdirSync, existsSync, appendFileSync, utimesSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { avaliar, falhas, contagem, desviosDaTask, normalizarSuites, rodarShell } from '../scripts/gate-task.mjs';
import { append } from '../dist/diario.js';
import { chaveBase, PASTA_CACHE_SUITES } from '../lib/cache-suite.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '../scripts/gate-task.mjs');
const g = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8' });

function repo({ branch = 'wt/GM-10-3' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'gate-task-'));
  g(dir, 'init', '-q', '-b', 'main');
  g(dir, 'config', 'user.email', 't@t');
  g(dir, 'config', 'user.name', 't');
  g(dir, 'config', 'commit.gpgsign', 'false');
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'src/a.txt'), 'ORIG\n');
  g(dir, 'add', 'src/a.txt');
  g(dir, 'commit', '-q', '-m', 'chore: base');
  const base = g(dir, 'rev-parse', 'HEAD').trim();
  if (branch) g(dir, 'checkout', '-q', '-b', branch);
  return { dir, base };
}
function commit(dir, arquivo, conteudo, msg = 'feat(GM-10): x') {
  mkdirSync(dirname(join(dir, arquivo)), { recursive: true });
  writeFileSync(join(dir, arquivo), conteudo);
  g(dir, 'add', arquivo);
  g(dir, 'commit', '-q', '-m', msg);
}
const hatch = ['GABARITO', 'ALLOW'].join('_');
const texto = (r) => r.relato.join('\n');
// Suíte verde só com prova positiva: rc 0 e ao menos 1 teste contado na saída.
const conta = (n = 3) => `echo 'ℹ tests ${n}'; echo 'ℹ pass ${n}'; echo 'ℹ fail 0'`;
const verde = { suites: [{ nome: 'ok', cmd: conta() }] };
const vermelhoCru = (nome, { total = 1, quebras = 1, rc = 1, extra = '' } = {}) => ({
  nome: 's', cmd: `echo '✖ ${nome} (1.2ms)'; echo 'ℹ tests ${total}'; echo 'ℹ fail ${quebras}'; ${extra}exit ${rc}`,
});
// Com --red a suíte é comando simples (gate exige): o corpo composto vai para um script fora do repo.
const script = (cmd) => {
  const f = join(mkdtempSync(join(tmpdir(), 'gate-task-sh-')), 'suite.sh');
  writeFileSync(f, `${cmd}\n`);
  return `bash ${f}`;
};
const vermelho = (nome, o) => ({ nome: 's', cmd: script(vermelhoCru(nome, o).cmd) });
const nWorktrees = (dir) => g(dir, 'worktree', 'list').trim().split('\n').length;

describe('gate-task', () => {
  test('gate-0-commits: sem commits contra a base reprova', async () => {
    const { dir, base } = repo();
    const r = await avaliar({ wt: dir, base, ...verde });
    assert.ok(r.reprova > 0);
    assert.match(texto(r), /0 commits/);
  });

  test('gate-verde: commit no padrão, árvore limpa, suíte verde', async () => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    const r = await avaliar({ wt: dir, base, ...verde });
    assert.equal(r.reprova, 0, texto(r));
  });

  test('gate-arvore-suja', async () => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    writeFileSync(join(dir, 'solto.txt'), 'x');
    const r = await avaliar({ wt: dir, base, ...verde });
    assert.ok(r.reprova > 0);
    assert.match(texto(r), /árvore suja/);
  });

  test('gate-status-ignora-config-local: status.showUntrackedFiles=no não esconde arquivo novo', async () => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    g(dir, 'config', 'status.showUntrackedFiles', 'no');
    writeFileSync(join(dir, 'solto.txt'), 'x');
    const r = await avaliar({ wt: dir, base, ...verde });
    assert.ok(r.reprova > 0, texto(r));
    assert.match(texto(r), /árvore suja/);
  });

  test('gate-status-ignorado: ignorado nunca reprova (existente nem novo de mutação) e é relatado', async () => {
    const { dir, base } = repo();
    commit(dir, '.gitignore', 'oculto.txt\n*.cache\n');
    writeFileSync(join(dir, 'oculto.txt'), 'x');
    const r = await avaliar({ wt: dir, base, ...verde });
    assert.equal(r.reprova, 0, texto(r));
    assert.match(texto(r), /AVISO +1 ignorado\(s\) na worktree: oculto\.txt/);
    const rodar = async (nome) => {
      if (nome === 'm1') writeFileSync(join(dir, 'novo.cache'), 'x');
      return { nome, rc: nome === 'm1' ? 1 : 0, out: nome === 'ok' ? 'ℹ tests 3\nℹ pass 3\nℹ fail 0' : '', ms: 500 };
    };
    const r2 = await avaliar({ wt: dir, base, mutacoes: [mut()], rodar, ...verde });
    assert.equal(r2.reprova, 0, texto(r2));
    assert.match(texto(r2), /AVISO +1 ignorado\(s\) gerado\(s\) no gate: novo\.cache/);
  });

  test('gate-status-tmpdir-do-loop: .tmp-gabarito/ (achados do revisor na worktree, ignora a si mesmo) não aparece; outro ignorado é relatado', async () => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    mkdirSync(join(dir, '.tmp-gabarito'));
    writeFileSync(join(dir, '.tmp-gabarito', '.gitignore'), '*\n');
    writeFileSync(join(dir, '.tmp-gabarito', 'x'), 'x');
    const r = await avaliar({ wt: dir, base, ...verde });
    assert.equal(r.reprova, 0, texto(r));
    mkdirSync(join(dir, '.tmp-outro'));
    writeFileSync(join(dir, '.tmp-outro', '.gitignore'), '*\n');
    assert.doesNotMatch(texto(r), /tmp-gabarito/);
    const r2 = await avaliar({ wt: dir, base, ...verde });
    assert.match(texto(r2), /AVISO +1 ignorado\(s\) na worktree: \.tmp-outro\//);
    assert.doesNotMatch(texto(r2), /tmp-gabarito/);
  });

  test('gate-status-final-mesma-forma: mutação que deixa arquivo novo reprova mesmo com showUntrackedFiles=no', async () => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    g(dir, 'config', 'status.showUntrackedFiles', 'no');
    // o teste da mutação cria um arquivo novo na worktree: a checagem final de árvore restaurada tem que vê-lo
    const rodar = async (nome) => {
      if (nome === 'm1') writeFileSync(join(dir, 'lixo-da-mutacao.txt'), 'x');
      return { nome, rc: nome === 'm1' ? 1 : 0, out: '', ms: 500 };
    };
    const r = await avaliar({ wt: dir, base, mutacoes: [mut()], rodar, ...verde });
    assert.match(texto(r), /FALHA +mutação deixou árvore alterada/, texto(r));
  });

  // Estados 3 a 12 da tabela Q1 da Sombra (sombra-t12.md). O teste da mutação "morre" com sleep: o gate exige ms >= 100.
  const conta3 = conta();
  const morre = (corpo = '') => `grep -q c src/b.txt && { ${corpo}sleep 0.4; exit 1; }; exit 0`;
  const comMut = (cmdTeste) => ({ mutacoes: [{ nome: 'm1', arquivo: 'src/b.txt', de: 'b', para: 'c', teste: cmdTeste }] });
  const caso = (ignore = '') => {
    const r = repo();
    if (ignore) commit(r.dir, '.gitignore', ignore);
    commit(r.dir, 'src/b.txt', 'b\n');
    return r;
  };

  test('gate-suite-gera-ignorado: ignorado gerado pela suíte não reprova, é relatado (caso A)', async () => {
    const { dir, base } = caso('__pycache__/\n');
    const suites = [{ nome: 's', cmd: `mkdir -p __pycache__; echo x > __pycache__/l.pyc; ${conta3}` }];
    const r = await avaliar({ wt: dir, base, suites, ...comMut(morre()) });
    assert.equal(r.reprova, 0, texto(r));
    assert.match(texto(r), /AVISO +1 ignorado\(s\) gerado\(s\) no gate: __pycache__\//);
  });

  test('gate-falha-gera-ignorado: ignorado que só nasce quando o teste da mutação falha não reprova (caso B)', async () => {
    const { dir, base } = caso('test-results/\n');
    const r = await avaliar({ wt: dir, base, ...verde, ...comMut(morre('mkdir -p test-results; echo x > test-results/f; ')) });
    assert.equal(r.reprova, 0, texto(r));
    assert.match(texto(r), /AVISO +1 ignorado\(s\) gerado\(s\) no gate: test-results\//);
  });

  test('gate-mutacao-apaga-ignorado: mutação que apaga ignorado existente não reprova (caso I)', async () => {
    const { dir, base } = caso('dist/\n');
    mkdirSync(join(dir, 'dist'));
    writeFileSync(join(dir, 'dist', 'x.js'), '1');
    const r = await avaliar({ wt: dir, base, ...verde, ...comMut(morre('rm dist/x.js; ')) });
    assert.equal(r.reprova, 0, texto(r));
  });

  test('gate-falha-suite-e-ignorado: suíte que falha reprova pela suíte, com o AVISO do ignorado (caso J)', async () => {
    const { dir, base } = caso('cov/\n');
    const r = await avaliar({ wt: dir, base, suites: [{ nome: 's', cmd: 'mkdir -p cov; echo x > cov/l; exit 1' }] });
    assert.ok(r.reprova > 0, texto(r));
    assert.match(texto(r), /FALHA +s rc=1/);
    assert.match(texto(r), /AVISO +1 ignorado\(s\) gerado\(s\) no gate: cov\//);
  });

  test('gate-suite-altera-arvore: suíte que cria não ignorado ou altera rastreado reprova, com ou sem mutação (casos C, D, E)', async () => {
    for (const [cmd, esperado] of [['echo x > coverage.out', /\?\? coverage\.out/], ['echo y >> src/b.txt', /M src\/b\.txt/]]) {
      const { dir, base } = caso();
      const suites = [{ nome: 's', cmd: `${cmd}; ${conta3}` }];
      const r = await avaliar({ wt: dir, base, suites });
      assert.ok(r.reprova > 0, texto(r));
      assert.match(texto(r), /FALHA +suíte alterou a árvore/);
      assert.match(texto(r), esperado);
    }
    const { dir, base } = caso();
    const suites = [{ nome: 's', cmd: `echo x > coverage.out; ${conta3}` }];
    const r = await avaliar({ wt: dir, base, suites, ...comMut(morre()) });
    assert.equal(r.reprova, 1, `culpa só a suíte, não a mutação:\n${texto(r)}`);
    assert.match(texto(r), /FALHA +suíte alterou a árvore/);
    assert.doesNotMatch(texto(r), /mutação deixou árvore alterada/);
  });

  test('gate-status-branch-config: status.branch=true não inventa sujeira (caso H)', async () => {
    const { dir, base } = caso();
    g(dir, 'config', 'status.branch', 'true');
    const r = await avaliar({ wt: dir, base, ...verde });
    assert.equal(r.reprova, 0, texto(r));
    assert.match(texto(r), /ok +árvore limpa/);
  });

  test('gate-mutacao-deixa-nao-rastreado: teste da mutação que deixa arquivo novo reprova, nomeando a mutação (caso F)', async () => {
    const { dir, base } = caso();
    const r = await avaliar({ wt: dir, base, ...verde, ...comMut(morre('echo x > sobra.txt; ')) });
    assert.match(texto(r), /FALHA +mutação deixou árvore alterada/, texto(r));
  });

  test('gate-git-falha-nunca-verde: git status que falha depois das suítes lança, nunca devolve verde (caso K)', async () => {
    const { dir, base } = caso();
    const suites = [{ nome: 's', cmd: `mv .git .gitX; ${conta3}` }];
    await assert.rejects(() => avaliar({ wt: dir, base, suites }));
  });

  test('gate-commit-fora-padrao: escopo do card vem da branch', async () => {
    const { dir, base } = repo({ branch: 'wt/ABC-7-2' });
    commit(dir, 'src/b.txt', 'b\n', 'feat(GM-10): card errado');
    commit(dir, 'src/c.txt', 'c\n', 'conserto qualquer');
    const r = await avaliar({ wt: dir, base, ...verde });
    assert.ok(r.reprova > 0);
    assert.match(texto(r), /commit fora do padrão(?=.*card errado)(?=.*conserto qualquer)/s);
  });

  test('gate-card-pela-branch e --card', async () => {
    const a = repo({ branch: 'wt/ABC-7-2' });
    commit(a.dir, 'src/b.txt', 'b\n', 'feat(ABC-7): ok');
    assert.equal((await avaliar({ wt: a.dir, base: a.base, ...verde })).reprova, 0);
    const b = repo({ branch: 'principal' });
    commit(b.dir, 'src/b.txt', 'b\n', 'feat(XYZ-3): ok');
    const sem = await avaliar({ wt: b.dir, base: b.base, ...verde });
    assert.ok(sem.reprova > 0);
    assert.match(texto(sem), /sem card/);
    assert.equal((await avaliar({ wt: b.dir, base: b.base, card: 'XYZ-3', ...verde })).reprova, 0);
  });

  test('gate-base-inexistente: reprova com mensagem, sem stack', async () => {
    const { dir } = repo();
    const r = await avaliar({ wt: dir, base: 'nao-existe-xyz', ...verde });
    assert.ok(r.reprova > 0);
    assert.match(texto(r), /base inexistente/);
    assert.doesNotMatch(texto(r), /\bat \w+.*\(.*:\d+:\d+\)/);
  });

  test('gate-fora-do-escopo: prefixo, diretório só com barra final', async () => {
    const { dir, base } = repo();
    commit(dir, 'src-outro/x.txt', 'x\n');
    const r = await avaliar({ wt: dir, base, files: ['src/'], ...verde });
    assert.ok(r.reprova > 0);
    assert.match(texto(r), /fora do escopo: src-outro\/x\.txt/);
    const r2 = await avaliar({ wt: dir, base, files: ['src'], ...verde });
    assert.match(texto(r2), /fora do escopo/, 'sem barra final, src não é diretório');
    const r3 = await avaliar({ wt: dir, base, files: ['src-outro/'], ...verde });
    assert.equal(r3.reprova, 0, texto(r3));
    const r4 = await avaliar({ wt: dir, base, files: ['src-outro/x.txt'], ...verde });
    assert.equal(r4.reprova, 0, texto(r4));
  });

  test('gate-arquivo-proibido: lista vem da config/opts', async () => {
    const { dir, base } = repo();
    commit(dir, 'privado/y.txt', 'y\n');
    assert.equal((await avaliar({ wt: dir, base, ...verde })).reprova, 0);
    const r = await avaliar({ wt: dir, base, proibidos: ['^privado/'], ...verde });
    assert.match(texto(r), /arquivo proibido.*privado\/y\.txt/);
  });

  test('gate-segredo: linha adicionada fora de teste reprova; em teste só lista', async () => {
    const seg = 'tok = ghp_' + 'a'.repeat(30) + '\n';
    const a = repo();
    commit(a.dir, 'src/s.txt', seg);
    const ra = await avaliar({ wt: a.dir, base: a.base, ...verde });
    assert.ok(ra.reprova > 0);
    assert.match(texto(ra), /possível segredo/);
    const b = repo();
    commit(b.dir, 'test/s.test.txt', seg);
    const rb = await avaliar({ wt: b.dir, base: b.base, ...verde });
    assert.equal(rb.reprova, 0, texto(rb));
    assert.match(texto(rb), /revisor confere/);
    const c = repo();
    commit(c.dir, 'test/s.test.txt', 'nada\n');
    commit(c.dir, 'src/s.txt', seg, 'feat(GM-10): segredo fora, teste junto');
    const rc = await avaliar({ wt: c.dir, base: c.base, ...verde });
    assert.ok(rc.reprova > 0, 'teste no mesmo diff não perdoa segredo em arquivo de produto');
  });

  test('segredo-json-minificado-nao-casa: JSON com URL e e-mail na mesma linha não acusa', async () => {
    const a = repo();
    commit(a.dir, 'src/c.json', '{"base":"https://exemplo.dev","conta":"teste@exemplo.dev"}\n');
    const r = await avaliar({ wt: a.dir, base: a.base, ...verde });
    assert.equal(r.reprova, 0, texto(r));
    assert.doesNotMatch(texto(r), /possível segredo/);
  });

  test('segredo-url-com-credencial-casa: URL com credencial acusa, sem o valor, com tipo e coluna', async () => {
    for (const url of ['https://user:pass@host', 'postgres://u:senhaSECRETA@db.local.exemplo:5432/x']) {
      const a = repo();
      commit(a.dir, 'src/u.txt', `url = ${url}\n`);
      const r = await avaliar({ wt: a.dir, base: a.base, ...verde });
      assert.ok(r.reprova > 0, url);
      assert.match(texto(r), /possível segredo.*url-com-credencial.*coluna \d+/);
      assert.doesNotMatch(texto(r), /SECRETA|pass@/, 'a mensagem não traz o valor');
    }
  });

  test('segredo-url-em-json-casa: credencial em URL dentro de JSON acusa', async () => {
    const a = repo();
    commit(a.dir, 'src/j.json', '{"url":"https://u:p@host"}\n');
    const r = await avaliar({ wt: a.dir, base: a.base, ...verde });
    assert.ok(r.reprova > 0, texto(r));
    assert.match(texto(r), /possível segredo/);
  });

  test('segredo-url-credencial-com-pontuacao-casa: `,`, `{` e `}` na userinfo continuam acusando (D-23-5)', async () => {
    for (const url of ['postgres://admin:S3cr,t@db/x', 'https://us,er:pw@host', 'https://u:{x}@host', 'https://u:abc}@host']) {
      const a = repo();
      commit(a.dir, 'src/p.txt', `url = ${url}\n`);
      const r = await avaliar({ wt: a.dir, base: a.base, ...verde });
      assert.ok(r.reprova > 0, url);
      assert.match(texto(r), /possível segredo.*url-com-credencial/);
    }
  });

  test("segredo-url-credencial-com-apostrofo-casa: `'` na userinfo acusa; so a aspa dupla sai da classe (emenda 2)", async () => {
    const ap = String.fromCharCode(39);
    const urls = [
      `https://u:it${ap}s@host`, `mysql://root:pa${ap}ss@db/x`, `https://o${ap}brien:pw@host`,
      `amqp://guest:gu${ap}est@rabbit`, `ftp://a:b${ap}c${ap}d@h`,
    ];
    for (const url of urls) {
      const a = repo();
      commit(a.dir, 'src/a.txt', `url = ${url}\n`);
      const r = await avaliar({ wt: a.dir, base: a.base, ...verde });
      assert.ok(r.reprova > 0, 'credencial com apostrofo deve acusar');
      assert.match(texto(r), /possível segredo.*url-com-credencial/);
    }
  });

  test('segredo-coluna: a mensagem traz a coluna 1-based do inicio do casamento', async () => {
    const a = repo();
    commit(a.dir, 'src/col.txt', 'url = https://user:pass@host\n');
    const r = await avaliar({ wt: a.dir, base: a.base, ...verde });
    assert.match(texto(r), /url-com-credencial.*coluna 12\b/);
    const b = repo();
    commit(b.dir, 'src/col2.txt', 'x\n  tok = ' + 'ghp_' + 'a'.repeat(30) + '\n');
    const rb = await avaliar({ wt: b.dir, base: b.base, ...verde });
    assert.match(texto(rb), /token-github.*coluna 9\b/);
  });

  test(`gate-hatch-e-allow: ${hatch} aumentar e allow adicionado reprovam`, async () => {
    const a = repo();
    commit(a.dir, 'src/h.txt', `${hatch}=1\n`);
    assert.match(texto(await avaliar({ wt: a.dir, base: a.base, ...verde })), new RegExp(`${hatch} aumentou`));
    const b = repo();
    commit(b.dir, 'src/p.txt', `permissionDecision: "${'al' + 'low'}"\n`);
    assert.match(texto(await avaliar({ wt: b.dir, base: b.base, ...verde })), /^FALHA +allow adicionado$/m);
    const c = repo();
    commit(c.dir, 'src/q.txt', 'nada\n');
    const rc = await avaliar({ wt: c.dir, base: c.base, ...verde });
    assert.match(texto(rc), /^ok +sem allow adicionado$/m);
    assert.doesNotMatch(texto(rc), /^FALHA +allow/m);
  });

  test('gate-suite-vermelha e suíte pela config gates.suites', async () => {
    const { dir, base } = repo();
    writeFileSync(join(dir, 'harness.config.json'), JSON.stringify({ gates: { suites: ['exit 3'] } }));
    g(dir, 'add', 'harness.config.json');
    g(dir, 'commit', '-q', '-m', 'chore: config');
    commit(dir, 'src/b.txt', 'b\n');
    const r = await avaliar({ wt: dir, base });
    assert.ok(r.reprova > 0);
    assert.match(texto(r), /rc=3/);
    const r2 = await avaliar({ wt: dir, base, ...verde });
    assert.equal(r2.reprova, 0, 'suítes de opts vencem a config');
  });

  test('gate-sem-suite: reprova, nada rodou não é verde', async () => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    const r = await avaliar({ wt: dir, base });
    assert.ok(r.reprova > 0);
    assert.match(texto(r), /FALHA +nenhuma suíte/);
    assert.doesNotMatch(texto(r), /AVISO.*nenhuma suíte/);
  });

  test('gate-red-por-nome-so-da-task (A2)', async () => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    const falha = (nome) => vermelho(nome);
    const conhecido = await avaliar({ wt: dir, base, red: ['teste-esperado'], suites: [falha('teste-esperado')] });
    assert.equal(conhecido.reprova, 0, texto(conhecido));
    assert.match(texto(conhecido), /só RED conhecido/);
    const outro = await avaliar({ wt: dir, base, red: ['teste-esperado'], suites: [falha('teste-de-outra-task')] });
    assert.ok(outro.reprova > 0);
    assert.match(texto(outro), /teste-de-outra-task/);
    const semLista = await avaliar({ wt: dir, base, suites: [falha('teste-esperado')] });
    assert.ok(semLista.reprova > 0);
  });

  test('gate-red-saida-sem-nome nunca vira RED conhecido', async () => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    const r = await avaliar({ wt: dir, base, red: ['teste-esperado'], suites: [{ nome: 's', cmd: 'echo quebrou; exit 1' }] });
    assert.ok(r.reprova > 0);
    const parcial = await avaliar({
      wt: dir, base, red: ['teste-esperado'],
      suites: [vermelho('teste-esperado', { total: 2, quebras: 2 })],
    });
    assert.ok(parcial.reprova > 0, 'fail 2 com 1 nome reconhecido: sobra falha sem nome');
  });

  const mut = (extra = {}) => ({
    nome: 'm1', arquivo: 'src/a.txt', de: 'ORIG', para: 'MUT', teste: 'grep -q ORIG src/a.txt', ...extra,
  });
  // `sleep` garante duração acima do limiar de tempo zero.
  const lento = 'sleep 0.15; grep -q ORIG src/a.txt';

  test('gate-mutacao-morta', async () => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    const r = await avaliar({ wt: dir, base, mutacoes: [mut({ teste: lento })], ...verde });
    assert.equal(r.reprova, 0, texto(r));
    assert.match(texto(r), /mutação m1 morta/);
  });

  test('gate-mutacao-viva reprova', async () => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    const r = await avaliar({ wt: dir, base, mutacoes: [mut({ teste: 'sleep 0.15; exit 0' })], ...verde });
    assert.ok(r.reprova > 0);
    assert.match(texto(r), /mutação m1 VIVA/);
  });

  test('suite-do-mod-roda-depois-dos-gates (GM-15 T34, emenda 7 r.7): a suíte com mod-test.sh só começa quando todas as outras terminaram; as outras seguem em paralelo; o relato sai na ordem declarada', async () => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    const log = [];
    const rodar = async (nome) => {
      log.push(`ini:${nome}`);
      await new Promise((r) => setTimeout(r, nome === 'gates' ? 60 : 10));
      log.push(`fim:${nome}`);
      return { nome, rc: 0, out: 'ℹ tests 1\nℹ pass 1\nℹ fail 0\n', ms: 1 };
    };
    const r = await avaliar({ wt: dir, base, rodar, suites: [{ nome: 'mod', cmd: 'bash scripts/test/mod-test.sh' }, { nome: 'gates', cmd: 'npm test' }, { nome: 'hooks', cmd: 'node --test' }] });
    assert.equal(r.reprova, 0, texto(r));
    assert.ok(log.indexOf('ini:mod') > log.indexOf('fim:gates') && log.indexOf('ini:mod') > log.indexOf('fim:hooks'), log.join(' '));
    assert.ok(log.indexOf('ini:hooks') < log.indexOf('fim:gates'), `as outras seguem em paralelo: ${log.join(' ')}`);
    const t = texto(r);
    assert.ok(t.indexOf('mod verde') < t.indexOf('gates verde') && t.indexOf('gates verde') < t.indexOf('hooks verde'), 'a ordem do relato é a declarada');
  });

  // GM-21 T5 (REQ-SUI-1, item 11): barreira por marcador, sem relógio. Cada suíte é o MESMO script fora da worktree: grava `ini-<nome>` num dir próprio da worktree em que roda
  // (o da base na A4 é outro). `par` espera até 10 s pelo `ini-<outro>` (prova de paralelismo); `excl` registra violação se achar `ini-*` de outra sem o `fim-*` dela, no início e
  // depois de 0,3 s (prova de exclusão). Violação vai a `viol` (a A4 só lê nomes, não rc) e o rc vira 1.
  const barreira = () => {
    const d = mkdtempSync(join(tmpdir(), 'gate-bar-'));
    const f = join(d, 'bar.sh');
    writeFileSync(f, [
      'nome=$1; modo=$2; d=$3; outro=$4; verm=$5',
      'k="$d/$(basename "$PWD")"; mkdir -p "$k"',
      'echo "ini:$nome" >> "$k/ordem"; touch "$k/ini-$nome"',
      'ocupado() { for i in "$k"/ini-*; do o=${i##*/ini-}; if [ "$o" != "$nome" ] && [ ! -e "$k/fim-$o" ]; then echo "sobrepos:$nome:$o" >> "$k/viol"; fi; done; }',
      'if [ "$modo" = par ]; then n=0; while [ ! -e "$k/ini-$outro" ] && [ $n -lt 100 ]; do sleep 0.1; n=$((n+1)); done; [ -e "$k/ini-$outro" ] || echo "sem-par:$nome" >> "$k/viol"; fi',
      'if [ "$modo" = excl ]; then ocupado; sleep 0.3; ocupado; fi',
      'touch "$k/fim-$nome"; echo "fim:$nome" >> "$k/ordem"',
      'if [ "$verm" = red ]; then echo "✖ esperado (1ms)"; echo "ℹ tests 1"; echo "ℹ pass 0"; echo "ℹ fail 1"; exit 1; fi',
      'echo "ℹ tests 1"; echo "ℹ pass 1"; echo "ℹ fail 0"; [ ! -e "$k/viol" ]',
      '',
    ].join('\n'));
    const cmd = (nome, modo, outro = '-', verm = '-') => `bash ${f} ${nome} ${modo} ${d} ${outro} ${verm}`;
    const ler = (wt, arq) => { try { return readFileSync(join(d, wt, arq), 'utf8').trim().split('\n').filter(Boolean); } catch { return []; } };
    const dirs = () => { try { return execFileSync('ls', [d], { encoding: 'utf8' }).split('\n').filter((x) => x && x !== 'bar.sh'); } catch { return []; } };
    return { cmd, ler, dirs, d };
  };

  test('paralelas-seguem-paralelas (GM-21 T5): 2 suítes sem serial se encontram (cada uma espera a outra) e passam', async () => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    const b = barreira();
    const r = await avaliar({ wt: dir, base, suites: [{ nome: 'p1', cmd: b.cmd('p1', 'par', 'p2') }, { nome: 'p2', cmd: b.cmd('p2', 'par', 'p1') }] });
    assert.equal(r.reprova, 0, texto(r));
    assert.deepEqual(b.dirs().flatMap((w) => b.ler(w, 'viol')), []);
  });

  test('teste-afetado-depois (GM-21 T5): o teste_afetado (serial) roda sozinho e depois das 2 paralelas, que se encontram', async () => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    const b = barreira();
    const r = await avaliar({ wt: dir, base, suites: [{ nome: 'teste_afetado', cmd: b.cmd('ta', 'excl'), serial: true }, { nome: 'p1', cmd: b.cmd('p1', 'par', 'p2') }, { nome: 'p2', cmd: b.cmd('p2', 'par', 'p1') }] });
    assert.equal(r.reprova, 0, texto(r));
    const w = b.dirs()[0];
    assert.deepEqual(b.ler(w, 'viol'), []);
    const o = b.ler(w, 'ordem');
    assert.ok(o.indexOf('ini:ta') > o.indexOf('fim:p1') && o.indexOf('ini:ta') > o.indexOf('fim:p2'), o.join(' '));
    assert.ok(texto(r).indexOf('teste_afetado verde') < texto(r).indexOf('p1 verde'), 'o relato segue a ordem declarada');
  });

  test('serial-nao-sobrepoe (GM-21 T5): 2 suítes serial rodam sozinhas, uma de cada vez, na ordem declarada, depois das paralelas', async () => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    const b = barreira();
    const r = await avaliar({ wt: dir, base, suites: [
      { nome: 's1', cmd: b.cmd('s1', 'excl'), serial: true }, { nome: 'p1', cmd: b.cmd('p1', 'par', 'p2') },
      { nome: 's2', cmd: b.cmd('s2', 'excl'), serial: true }, { nome: 'p2', cmd: b.cmd('p2', 'par', 'p1') }] });
    assert.equal(r.reprova, 0, texto(r));
    const w = b.dirs()[0];
    assert.deepEqual(b.ler(w, 'viol'), []);
    const o = b.ler(w, 'ordem');
    assert.deepEqual(o.filter((x) => /^ini:s/.test(x)), ['ini:s1', 'ini:s2']);
    assert.ok(o.indexOf('ini:s1') > o.indexOf('fim:p1') && o.indexOf('ini:s1') > o.indexOf('fim:p2'), o.join(' '));
    assert.ok(o.indexOf('ini:s2') > o.indexOf('fim:s1'), o.join(' '));
  });

  test('a4-mesma-ordem (GM-21 T5): na medição --red da base, as paralelas se encontram e a serial roda sozinha e depois', async () => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    const b = barreira();
    const r = await avaliar({ wt: dir, base, red: ['esperado'], suites: [
      { nome: 's1', cmd: b.cmd('s1', 'excl', '-', 'red'), serial: true }, { nome: 'p1', cmd: b.cmd('p1', 'par', 'p2', 'red') }, { nome: 'p2', cmd: b.cmd('p2', 'par', 'p1', 'red') }] });
    assert.match(texto(r), /RED "esperado" medido na base/, texto(r));
    const bases = b.dirs().filter((w) => w.startsWith('gate-base-'));
    assert.equal(bases.length, 1, b.dirs().join(','));
    assert.deepEqual(b.ler(bases[0], 'viol'), []);
    const o = b.ler(bases[0], 'ordem');
    assert.ok(o.indexOf('ini:s1') > o.indexOf('fim:p1') && o.indexOf('ini:s1') > o.indexOf('fim:p2'), `na base: ${o.join(' ')}`);
  });

  test('mod-test-segue-depois (GM-21 T5): a suíte do mod continua depois das paralelas e agora também depois da serial', async () => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    const log = [];
    const rodar = async (nome) => {
      log.push(`ini:${nome}`);
      await new Promise((r) => setTimeout(r, nome === 'gates' ? 40 : 5));
      log.push(`fim:${nome}`);
      return { nome, rc: 0, out: 'ℹ tests 1\nℹ pass 1\nℹ fail 0\n', ms: 1 };
    };
    const r = await avaliar({ wt: dir, base, rodar, suites: [{ nome: 'mod', cmd: 'bash scripts/test/mod-test.sh' }, { nome: 'ser', cmd: 'x', serial: true }, { nome: 'gates', cmd: 'npm test' }] });
    assert.equal(r.reprova, 0, texto(r));
    assert.ok(log.indexOf('ini:ser') > log.indexOf('fim:gates'), log.join(' '));
    assert.ok(log.indexOf('ini:mod') > log.indexOf('fim:ser'), `o mod espera a serial: ${log.join(' ')}`);
  });

  test('serial-so-vale-true (GM-21 T5): normalizarSuites lê serial === true e só ele', () => {
    const { suites } = normalizarSuites([{ cmd: 'a', serial: true }, { cmd: 'b', serial: 'true' }, { cmd: 'c' }, 'd']);
    assert.deepEqual(suites.map((s) => s.serial), [true, false, false, false]);
  });

  test('gate-teste-ja-falha-sem-mutacao (E19): morte falsa não conta', async () => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    const r = await avaliar({ wt: dir, base, mutacoes: [mut({ teste: 'sleep 0.15; exit 1' })], ...verde });
    assert.ok(r.reprova > 0);
    assert.match(texto(r), /já falha sem mutação/);
    assert.doesNotMatch(texto(r), /m1 morta/);
  });

  // `rodar` injetado (tempos declarados, não medidos): suíte em `suiteMs`; o comando da mutação leva `basalMs` sem mutação e `mutMs` com ela.
  const rodarCom = (suiteMs, basalMs, mutMs) => async (nome) => (
    nome === 'ok' ? { nome, rc: 0, out: 'ℹ tests 1\nℹ pass 1\nℹ fail 0\n', ms: suiteMs }
      : nome.endsWith('sem mutação') ? { nome, rc: 0, out: '', ms: basalMs }
        : { nome, rc: 1, out: '', ms: mutMs });
  const rodaMut = async (suiteMs, basalMs, mutMs, extra = {}) => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    return avaliar({ wt: dir, base, mutacoes: [mut()], rodar: rodarCom(suiteMs, basalMs, mutMs), ...extra, ...verde });
  };

  test('alerta-tempo-relativo-ao-comando: suíte de minutos, teste focado de 2 s morrendo em 1,5 s ⇒ sem alerta (M24b)', async () => {
    const r = await rodaMut(300000, 2000, 1500);
    assert.equal(r.alertas, 0, texto(r));
    assert.match(texto(r), /mutação m1 morta/);
    assert.equal(r.mutacoes, 1);
  });

  test('alerta-tempo-relativo-suite-rapida: comando base de 65 ms, 12 mortes em 0,09 s ⇒ nenhum alerta (M24b)', async () => {
    const r = await rodaMut(65, 65, 90);
    assert.equal(r.alertas, 0, texto(r));
    assert.match(texto(r), /mutação m1 morta/);
    assert.equal(r.mutacoes, 1);
  });

  test('alerta-tempo-relativo-ao-comando: comando de 4 s sem mutação, morte em 0,09 s ⇒ alerta', async () => {
    const r = await rodaMut(65, 4000, 90);
    assert.equal(r.alertas, 1, texto(r));
    assert.match(texto(r), /ALERTA.*m1.*tempo/);
    assert.equal(r.mutacoes, 0);
  });

  test('alerta-tempo-minMs-prevalece: opts.minMs substitui o limiar relativo, nos dois sentidos', async () => {
    assert.equal((await rodaMut(65, 4000, 90, { minMs: 50 })).alertas, 0, 'piso baixo: 90 ms basta');
    assert.equal((await rodaMut(300000, 2000, 1500, { minMs: 5000 })).alertas, 1, 'piso alto: 1,5 s alerta mesmo com basal de 2 s');
  });

  test('gate-tempo-zero-alerta: alerta visível, não veredito', async () => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    const r = await avaliar({ wt: dir, base, mutacoes: [mut()], rodar: rodarCom(4000, 4000, 1), ...verde });
    assert.match(texto(r), /ALERTA.*m1.*tempo/);
    assert.doesNotMatch(texto(r), /m1 morta/);
    assert.doesNotMatch(texto(r), /m1 VIVA/);
    assert.equal(r.reprova, 0);
    assert.equal(r.alertas, 1);
  });

  test('gate-mutacao-trecho-repetido: reprova sem mutar', async () => {
    const { dir, base } = repo();
    commit(dir, 'src/r.txt', 'AA\nAA\n');
    const r = await avaliar({ wt: dir, base, mutacoes: [mut({ arquivo: 'src/r.txt', de: 'AA', teste: lento })], ...verde });
    assert.ok(r.reprova > 0);
    assert.match(texto(r), /aparece 2 vezes/);
    assert.equal(readFileSync(join(dir, 'src/r.txt'), 'utf8'), 'AA\nAA\n');
  });

  test('gate-mutacao-trecho-ausente e mutação sem efeito reprovam', async () => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    const a = await avaliar({ wt: dir, base, mutacoes: [mut({ de: 'NAOEXISTE', teste: lento })], ...verde });
    assert.match(texto(a), /trecho não encontrado/);
    const b = await avaliar({ wt: dir, base, mutacoes: [mut({ para: 'ORIG', teste: lento })], ...verde });
    assert.match(texto(b), /não altera/);
  });

  test('gate-mutacao-fora-da-worktree reprova', async () => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    const r = await avaliar({ wt: dir, base, mutacoes: [mut({ arquivo: '../fora.txt', teste: lento })], ...verde });
    assert.match(texto(r), /fora da worktree/);
  });

  test('gate-restaura-arvore: teste lança na rodada mutada, arquivo volta', async () => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    let chamadas = 0;
    const rodar = async (nome, cmd, cwd) => {
      if (/^m1/.test(nome) && chamadas++ > 0) throw new Error('explodiu');
      if (/sem mutação/.test(nome)) return { nome, rc: 0, out: '', ms: 500 };
      return { nome, rc: 0, out: '', ms: 5 };
    };
    await assert.rejects(avaliar({ wt: dir, base, mutacoes: [mut()], rodar, ...verde }), /explodiu/);
    assert.equal(readFileSync(join(dir, 'src/a.txt'), 'utf8'), 'ORIG\n');
    assert.equal(g(dir, 'status', '--short').trim(), '');
  });

  test('gate-restaura-arvore: após mutações a árvore segue limpa e relata', async () => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    const r = await avaliar({ wt: dir, base, mutacoes: [mut({ teste: lento })], ...verde });
    assert.match(texto(r), /árvore restaurada/);
    assert.equal(g(dir, 'status', '--short').trim(), '');
  });
  // ---- Rodada 2: VERDE exige prova positiva ----

  test('suíte: rc 0 sem teste contado não é verde (true, echo sem prefixo, tests 0, glob vazio)', async () => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    for (const cmd of ['true', '', 'echo tests 5', "echo 'ℹ tests 0'; echo 'ℹ pass 0'", "node --test 'nao/existe/*.test.mjs'"]) {
      const r = await avaliar({ wt: dir, base, suites: [{ nome: 's', cmd }] });
      assert.ok(r.reprova > 0, `deveria reprovar: ${JSON.stringify(cmd)}\n${texto(r)}`);
      assert.doesNotMatch(texto(r), /ok +s verde/);
    }
  });

  test('suíte: marcador sem contagem é explícito, relatado e contado à parte', async () => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    const r = await avaliar({ wt: dir, base, suites: [{ nome: 'bash', cmd: 'echo tests 5', semContagem: true }] });
    assert.equal(r.reprova, 0, texto(r));
    assert.match(texto(r), /sem contagem de testes, marcador declarado/);
    assert.equal(r.semContagem, 1);
    assert.equal(r.testes, 0);
    const falso = await avaliar({ wt: dir, base, suites: [{ nome: 'bash', cmd: 'exit 1', semContagem: true }] });
    assert.ok(falso.reprova > 0, 'marcador não perdoa rc diferente de zero');
  });

  test('suíte: pipe sem pipefail não esconde falha (false | true)', async () => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    const a = await avaliar({ wt: dir, base, suites: [{ nome: 'p', cmd: 'false | true', semContagem: true }] });
    assert.ok(a.reprova > 0, texto(a));
    const b = await avaliar({ wt: dir, base, suites: [{ nome: 'p', cmd: `(${vermelhoCru('novo-quebrado').cmd}) | tail -5` }] });
    assert.ok(b.reprova > 0, texto(b));
  });

  test('suíte: rc 0 com a saída declarando fail N reprova', async () => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    const rodar = async (nome) => ({ nome, rc: 0, out: '✖ x (1ms)\nℹ tests 2\nℹ pass 1\nℹ fail 1\n', ms: 5 });
    const r = await avaliar({ wt: dir, base, rodar, suites: ['qualquer'] });
    assert.ok(r.reprova > 0);
    assert.match(texto(r), /rc=0 mas a saída declara fail 1/);
  });

  test('RED: rc por sinal ou diferente de 1 nunca é RED conhecido', async () => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    const red = ['esperado'];
    const porSinal = await avaliar({ wt: dir, base, red, suites: [vermelho('esperado', { extra: 'kill -9 $$; ' })] });
    assert.ok(porSinal.reprova > 0, texto(porSinal));
    assert.doesNotMatch(texto(porSinal), /só RED conhecido/);
    assert.match(texto(porSinal), /rc anormal ou morte por sinal/);
    const rc137 = await avaliar({ wt: dir, base, red, suites: [vermelho('esperado', { rc: 137 })] });
    assert.ok(rc137.reprova > 0, texto(rc137));
    assert.match(texto(rc137), /rc anormal ou morte por sinal/);
    const rc2 = await avaliar({ wt: dir, base, red, suites: [vermelho('esperado', { rc: 2 })] });
    assert.ok(rc2.reprova > 0, 'node --test sai 1; rc 2 é outro erro (runner, sintaxe)');
    assert.doesNotMatch(texto(rc2), /só RED conhecido/);
    assert.doesNotMatch(texto(rc2), /rc anormal/, 'rc 2 é normal, só não é o 1 do runner');
  });

  test('RED: sem resumo, ou com falha extra sem nome (outro runner), nunca entra', async () => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    const red = ['esperado'];
    const semResumo = await avaliar({ wt: dir, base, red, suites: [{ nome: 's', cmd: "echo '✖ esperado (1ms)'; exit 1" }] });
    assert.ok(semResumo.reprova > 0, texto(semResumo));
    const doisRunners = await avaliar({
      wt: dir, base, red,
      suites: [{ nome: 's', cmd: script(`${vermelhoCru('esperado', { rc: 0 }).cmd}; echo 'ℹ tests 1'; echo 'ℹ fail 1'; echo boom-sintaxe; exit 1`) }],
    });
    assert.ok(doisRunners.reprova > 0, texto(doisRunners));
    assert.doesNotMatch(texto(doisRunners), /só RED conhecido/);
  });

  describe('RED conhecido só com suíte simples', () => {
    const resumo = "echo '✖ esperado (1ms)'; echo 'ℹ tests 1'; echo 'ℹ fail 1'";
    const causa = /FALHA\s+suíte s: com --red, a suíte precisa ser comando simples/;
    const rodaCom = async (cmd, red = ['esperado']) => {
      const { dir, base } = repo();
      commit(dir, 'src/b.txt', 'b\n');
      return avaliar({ wt: dir, base, red, suites: [{ nome: 's', cmd }] });
    };
    test('red-suite-and-reprova', async () => {
      const r = await rodaCom(`node -e "process.exit(0)" && ${resumo}; exit 1`);
      assert.ok(r.reprova > 0, texto(r));
      assert.match(texto(r), causa);
      assert.doesNotMatch(texto(r), /só RED conhecido/);
    });
    test('red-suite-ponto-virgula-reprova', async () => {
      const r = await rodaCom(`${resumo}; exit 1`);
      assert.match(texto(r), causa);
      assert.doesNotMatch(texto(r), /só RED conhecido/);
    });
    test('red-suite-pipe-reprova', async () => {
      const r = await rodaCom('echo x | cat');
      assert.match(texto(r), causa);
      const ou = await rodaCom('false || true');
      assert.match(texto(ou), causa);
      const sub = await rodaCom('echo $(echo x)');
      assert.match(texto(sub), causa);
      const crase = await rodaCom('echo `echo x`');
      assert.match(texto(crase), causa);
      const fundo = await rodaCom('echo x &');
      assert.match(texto(fundo), causa);
      const quebra = await rodaCom('echo x\necho y');
      assert.match(texto(quebra), causa);
    });
    test('red-suite-simples-segue', async () => {
      const { dir, base } = repo();
      commit(dir, 'src/b.txt', 'b\n');
      writeFileSync(join(dir, 'red.sh'), `${resumo}\nexit 1\n`);
      const r = await avaliar({ wt: dir, base, red: ['esperado'], suites: [{ nome: 's', cmd: 'bash red.sh' }] });
      assert.doesNotMatch(texto(r), causa);
      assert.match(texto(r), /só RED conhecido: 1/);
    });
    test('sem-red-suite-composta-segue', async () => {
      const r = await rodaCom(conta(), []);
      assert.doesNotMatch(texto(r), causa);
      assert.match(texto(r), /verde: 3 teste/);
      const semOpcao = await rodaCom(conta(), null);
      assert.doesNotMatch(texto(semOpcao), causa);
    });
  });

  test('falhas(): nomes vêm da seção "failing tests" quando existe (suíte pai não conta)', () => {
    const out = ['  ✖ filho-ruim (0.2ms)', '✖ pai (0.6ms)', 'ℹ tests 2', 'ℹ fail 1', '', '✖ failing tests:', '', '✖ filho-ruim (0.2ms)', '  Error: x'].join('\n');
    const f = falhas(out);
    assert.deepEqual(f.nomes, ['filho-ruim']);
    assert.equal(f.declaradas, 1);
    assert.equal(falhas('ℹ fail 1\nℹ fail 2').declaradas, 3, 'resumos de vários runners somam');
    assert.equal(falhas('nada').declaradas, null);
  });

  test('A4: nome em --red só vale se falha na base, medido em worktree detached removida', async () => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    const so = (marca) => ({
      nome: 's', cmd: script(`if [ -f ${marca} ]; then echo '✖ teste-esperado (1ms)'; echo 'ℹ tests 1'; echo 'ℹ fail 1'; exit 1; else echo 'ℹ tests 1'; echo 'ℹ pass 1'; fi`),
    });
    // src/b.txt só existe no HEAD: o teste passa na base, "RED" é alegação sem medição
    const falso = await avaliar({ wt: dir, base, red: ['teste-esperado'], suites: [so('src/b.txt')] });
    assert.ok(falso.reprova > 0, texto(falso));
    assert.match(texto(falso), /teste-esperado.*não falha na base/);
    // src/a.txt existe na base e no HEAD: falha nos dois, RED real
    const real = await avaliar({ wt: dir, base, red: ['teste-esperado'], suites: [so('src/a.txt')] });
    assert.equal(real.reprova, 0, texto(real));
    assert.match(texto(real), /medido na base/);
    assert.equal(nWorktrees(dir), 1, 'worktree temporária removida');
  });

  test('A4: sem --red não cria worktree; com --red e base inexistente reprova sem worktree', async () => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    const cwds = [];
    const rodar = async (nome, cmd, cwd) => { cwds.push(cwd); return { nome, rc: 0, out: 'ℹ tests 1\nℹ pass 1\n', ms: 5 }; };
    const r = await avaliar({ wt: dir, base, rodar, suites: ['x'] });
    assert.equal(r.reprova, 0, texto(r));
    assert.deepEqual(cwds, [dir]);
    const b = await avaliar({ wt: dir, base: 'nao-existe-xyz', red: ['a'], ...verde });
    assert.match(texto(b), /base inexistente/);
    assert.equal(nWorktrees(dir), 1);
  });

  test('A4: erro durante a medição ainda remove a worktree (finally)', async () => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    const rodar = async (nome) => {
      if (/@base/.test(nome)) throw new Error('explodiu-base');
      return { nome, rc: 1, out: '✖ esperado (1ms)\nℹ tests 1\nℹ fail 1\n', ms: 5 };
    };
    await assert.rejects(avaliar({ wt: dir, base, red: ['esperado'], rodar, suites: ['x'] }), /explodiu-base/);
    assert.equal(nWorktrees(dir), 1);
  });

  test('A4: worktree que não sai sem --force fica e é relatada, não forçada', async () => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    const suja = { nome: 's', cmd: script(`touch lixo-da-suite; ${vermelhoCru('esperado').cmd}`) };
    const r = await avaliar({ wt: dir, base, red: ['esperado'], suites: [suja] });
    assert.match(texto(r), /ALERTA.*worktree temporária restante/);
    assert.ok(r.alertas >= 1);
    assert.equal(nWorktrees(dir), 2, 'sem --force a worktree com arquivo novo permanece');
  });

  test('escopo: rename conta os dois lados (origem fora do escopo; origem proibida)', async () => {
    const a = repo();
    mkdirSync(join(a.dir, 'outro'));
    g(a.dir, 'mv', 'src/a.txt', 'outro/a2.txt');
    g(a.dir, 'commit', '-q', '-m', 'feat(GM-10): move');
    const ra = await avaliar({ wt: a.dir, base: a.base, files: ['outro/'], ...verde });
    assert.ok(ra.reprova > 0, texto(ra));
    assert.match(texto(ra), /fora do escopo: .*src\/a\.txt/);
    const b = repo();
    mkdirSync(join(b.dir, 'novo'));
    g(b.dir, 'mv', 'src/a.txt', 'novo/a.txt');
    g(b.dir, 'commit', '-q', '-m', 'feat(GM-10): move');
    const rb = await avaliar({ wt: b.dir, base: b.base, proibidos: ['^src/'], ...verde });
    assert.match(texto(rb), /arquivo proibido.*src\/a\.txt/);
  });

  test('escopo: lista vazia reprova; sem lista é aviso, não ok', async () => {
    const { dir, base } = repo();
    commit(dir, 'outro/x.txt', 'x\n');
    const vazia = await avaliar({ wt: dir, base, files: [], ...verde });
    assert.ok(vazia.reprova > 0);
    assert.match(texto(vazia), /escopo vazio/);
    const sem = await avaliar({ wt: dir, base, ...verde });
    assert.match(texto(sem), /AVISO.*escopo não verificado/);
    assert.doesNotMatch(texto(sem), /ok .*dentro do escopo/);
  });

  test('config corrompida reprova com a causa; ausente é config vazia', async () => {
    const { dir, base } = repo();
    writeFileSync(join(dir, 'harness.config.json'), '{"gates":{"suites":["exit 1"],}}');
    g(dir, 'add', 'harness.config.json');
    g(dir, 'commit', '-q', '-m', 'chore: config quebrada');
    const r = await avaliar({ wt: dir, base, ...verde });
    assert.ok(r.reprova > 0);
    assert.match(texto(r), /harness\.config\.json ilegível/);
    const ok = repo();
    commit(ok.dir, 'src/b.txt', 'b\n');
    assert.equal((await avaliar({ wt: ok.dir, base: ok.base, ...verde })).reprova, 0);
  });

  test('mutações mal formadas reprovam (objeto, vazia, sem para)', async () => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    const obj = await avaliar({ wt: dir, base, mutacoes: { nome: 'x' }, ...verde });
    assert.match(texto(obj), /mutações deve ser uma lista/);
    const vazia = await avaliar({ wt: dir, base, mutacoes: [], ...verde });
    assert.match(texto(vazia), /mutações deve ser uma lista/);
    const semPara = await avaliar({ wt: dir, base, mutacoes: [mut({ para: undefined, teste: lento })], ...verde });
    assert.ok(semPara.reprova > 0);
    assert.match(texto(semPara), /mutação m1.*"para"/);
  });

  test('linha final: contagem do que rodou; nada executado não é limpo', async () => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    const r = await avaliar({ wt: dir, base, mutacoes: [mut({ teste: lento })], suites: [{ nome: 'a', cmd: conta(4) }, { nome: 'b', cmd: conta(2) }] });
    assert.equal(r.reprova, 0, texto(r));
    assert.deepEqual([r.suites, r.testes, r.mutacoes], [2, 6, 1]);
  });

});

describe('gate-task CLI', () => {
  test('--help-less: sem argumentos sai 2 com uso; reprovado sai 1; verde sai 0', () => {
    const sem = spawnSync(process.execPath, [CLI], { encoding: 'utf8' });
    assert.equal(sem.status, 2);
    assert.match(sem.stderr, /uso:/i);
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    const ok = spawnSync(process.execPath, [CLI, dir, base, '--suite', conta(2), '--suite', conta(1)], { encoding: 'utf8' });
    assert.equal(ok.status, 0, ok.stdout + ok.stderr);
    assert.match(ok.stdout, /GATE VERDE/);
    const ruim = spawnSync(process.execPath, [CLI, dir, base, '--suite', 'exit 1'], { encoding: 'utf8' });
    assert.equal(ruim.status, 1);
    assert.match(ruim.stdout, /GATE REPROVADO/);
  });

  test('CLI lê --red, --files e --mut de arquivo', () => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    const aux = mkdtempSync(join(tmpdir(), 'gate-aux-'));
    writeFileSync(join(aux, 'red.txt'), 'teste-esperado\n');
    writeFileSync(join(aux, 'files.txt'), 'src/\n');
    writeFileSync(join(aux, 'mut.json'), JSON.stringify([{ nome: 'm', arquivo: 'src/a.txt', de: 'ORIG', para: 'X', teste: 'sleep 0.15; grep -q ORIG src/a.txt' }]));
    const r = spawnSync(process.execPath, [CLI, dir, base, '--red', join(aux, 'red.txt'), '--files', join(aux, 'files.txt'), '--mut', join(aux, 'mut.json'),
      '--suite', vermelho('teste-esperado').cmd], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /mutação m morta/);
  });

  // ---- Rodada 2: argumentos ----
  const cli = (...a) => spawnSync(process.execPath, [CLI, ...a], { encoding: 'utf8' });
  const reprovou = (r, causa) => {
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /GATE REPROVADO/);
    assert.match(r.stdout, causa);
    assert.doesNotMatch(r.stdout, /GATE VERDE/);
    assert.doesNotMatch(r.stdout + r.stderr, /\bat .*:\d+:\d+/, 'sem stack');
  };

  test('CLI: argumento inválido reprova com a causa, nada roda', () => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    const aux = mkdtempSync(join(tmpdir(), 'gate-aux-'));
    const f = (nome, txt) => { writeFileSync(join(aux, nome), txt); return join(aux, nome); };
    const boa = ['--suite', conta()];
    reprovou(cli(dir, base, '--suit', 'exit 1'), /argumento desconhecido: --suit/);
    reprovou(cli(dir, base, ...boa, '--suite'), /--suite sem valor/);
    reprovou(cli(dir, base, '--suite', '--files', f('a.txt', 'src/\n')), /--suite sem valor/);
    reprovou(cli(dir, base, ...boa, 'solto'), /argumento desconhecido: solto/);
    reprovou(cli(dir, base, ...boa, '--files', f('vazio.txt', '')), /--files.*sem entradas/);
    reprovou(cli(dir, base, ...boa, '--files', f('coment.txt', '# só comentário\n\n')), /--files.*sem entradas/);
    reprovou(cli(dir, base, ...boa, '--files', join(aux, 'nao-existe.txt')), /--files.*não consegui ler/);
    reprovou(cli(dir, base, ...boa, '--red', f('red-vazio.txt', '\n')), /--red.*sem entradas/);
    reprovou(cli(dir, base, ...boa, '--mut', f('obj.json', '{"nome":"x"}')), /--mut.*lista/);
    reprovou(cli(dir, base, ...boa, '--mut', f('vazia.json', '[]')), /--mut.*lista/);
    reprovou(cli(dir, base, ...boa, '--mut', f('ruim.json', '[{')), /--mut.*JSON/);
    reprovou(cli(dir, base, ...boa, '--mut', join(aux, 'nao-existe.json')), /--mut.*não consegui ler/);
    reprovou(cli(dir, base, ...boa, '--card', 'A-1', '--card', 'B-2'), /--card repetido/);
  });

  test('CLI: linha final conta o que rodou; marcador aparece', () => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    const a = cli(dir, base, '--suite', conta(3));
    assert.equal(a.status, 0, a.stdout);
    assert.match(a.stdout, /GATE VERDE \(1 suítes, 3 testes, 0 mutações\)/);
    const b = cli(dir, base, '--suite-sem-contagem', 'echo tests 5');
    assert.equal(b.status, 0, b.stdout);
    assert.match(b.stdout, /GATE VERDE \(1 suítes, 0 testes, 0 mutações\) com 1 suíte\(s\) sem contagem/);
    const c = cli(dir, base);
    reprovou(c, /nenhuma suíte/);
    const d = cli(dir, base, '--suite', 'true');
    reprovou(d, /nenhum teste contado/);
  });
});

// ------------------------------------------------------------------------------------- GM-11 T13: desvios no relato

/** Checkout principal + worktree `wt/<entrega>-<task>` num caminho COM ESPAÇO; o diário fica na raiz principal. */
function comWorktree({ branch = 'wt/GM-10-3', commits = true } = {}) {
  const { dir: principal, base } = repo({ branch: null });
  const wt = join(mkdtempSync(join(tmpdir(), 'gate task ')), 'minha wt');
  g(principal, 'worktree', 'add', '-q', '-b', branch, wt);
  if (commits) commit(wt, 'src/b.txt', 'b\n');
  return { principal, wt, base };
}
const dirEntrega = (principal, entrega = 'GM-10') => join(principal, '.harness', 'entregas', entrega);
let relogioDesvio = Date.parse('2026-11-09T10:00:00Z');
const gravar = (dir, tipo, dados, sessao = 's1') => assert.ok(append(dir, sessao, {
  ts: new Date((relogioDesvio += 1000)).toISOString(), autor: 'a', sessao, agente: 'implementador', tipo, dados,
}).ok, tipo);
const cli = (wt, base, ...a) => spawnSync(process.execPath, [CLI, wt, base, ...a], { encoding: 'utf8' });
const desvio = (o = {}) => ({ task: '3', req: 'REQ-A-1', evidencia: 'e', arquivos: ['src/b.txt', 'src/c.txt'], causa: 'tecnica', ...o });

describe('gate-task: desvios (GM-11 T13)', () => {
  test('gate-relata-desvio: uma linha por desvio, com req, arquivos e causa lidos do diário', async () => {
    const { principal, wt, base } = comWorktree();
    gravar(dirEntrega(principal), 'desvio', desvio());
    gravar(dirEntrega(principal), 'desvio', desvio({ req: 'REQ-B-7', arquivos: [], causa: 'regra_negocio' }));
    assert.deepEqual(desviosDaTask(wt).desvios.map((d) => d.req), ['REQ-A-1', 'REQ-B-7']);
    const r = await avaliar({ wt, base, ...verde });
    const linhas = r.relato.filter((l) => l.startsWith('desvio:'));
    assert.deepEqual(linhas, ['desvio: REQ-A-1 src/b.txt, src/c.txt (tecnica)', 'desvio: REQ-B-7 (regra_negocio)']);
    assert.ok(!texto(r).includes('desvios não lidos'));
  });

  test('gate-relata-desvio: só os da task desta branch (3 não é 13) e só os da entrega da branch', async () => {
    const { principal, wt, base } = comWorktree({ branch: 'wt/GM-10-3' });
    gravar(dirEntrega(principal), 'desvio', desvio({ task: '13', req: 'REQ-X-1' }));
    gravar(dirEntrega(principal), 'desvio', desvio({ task: '3', req: 'REQ-OK-1' }));
    gravar(dirEntrega(principal, 'GM-11'), 'desvio', desvio({ task: '3', req: 'REQ-OUTRA-1' }));
    gravar(dirEntrega(principal), 'task.iniciada', { task: '3', papel: 'implementador' }, 's2');
    const { desvios } = desviosDaTask(wt);
    assert.deepEqual(desvios.map((d) => d.req), ['REQ-OK-1']);
    const r = await avaliar({ wt, base, ...verde });
    assert.equal(r.relato.filter((l) => l.startsWith('desvio:')).length, 1);
  });

  test('gate-relata-desvio: entrega com hífen no nome e task com hífen (wt/GM-10-T-3) separam no primeiro número', () => {
    const { principal, wt } = comWorktree({ branch: 'wt/GM-10-T-3' });
    gravar(dirEntrega(principal), 'desvio', desvio({ task: 'T-3' }));
    assert.equal(desviosDaTask(wt).desvios.length, 1);
  });

  test('gate-desvio-nao-reprova: com desvio o veredito e a linha final são os mesmos', async () => {
    const sem = comWorktree();
    const com = comWorktree();
    gravar(dirEntrega(com.principal), 'desvio', desvio());
    const a = await avaliar({ wt: sem.wt, base: sem.base, ...verde });
    const b = await avaliar({ wt: com.wt, base: com.base, ...verde });
    assert.equal(a.reprova, 0, texto(a));
    assert.equal(b.reprova, 0, texto(b));
    assert.equal(b.alertas, a.alertas);
    assert.deepEqual([b.suites, b.testes, b.mutacoes], [a.suites, a.testes, a.mutacoes]);
    const cA = cli(sem.wt, sem.base, '--suite', conta(3));
    const cB = cli(com.wt, com.base, '--suite', conta(3));
    assert.equal(cB.status, 0, cB.stdout);
    assert.match(cB.stdout, /desvio: REQ-A-1/);
    // saída do gate inalterada: a mesma linha `GATE VERDE (...)`, sem menção a desvio
    const final = (o) => /GATE VERDE \(.*?\)/.exec(o.stdout)[0];
    assert.equal(final(cB), final(cA));
    assert.equal(final(cB), 'GATE VERDE (1 suítes, 3 testes, 0 mutações)');
  });

  test('gate-sem-diario-x-diario-ilegivel: sem pasta nenhuma linha; cadeia quebrada ou linha torta avisa e nunca vira "0 desvios"', async () => {
    const { principal, wt, base } = comWorktree();
    // ausente
    assert.deepEqual(desviosDaTask(wt), { desvios: [] });
    const r0 = await avaliar({ wt, base, ...verde });
    assert.deepEqual(r0.relato.filter((l) => /desvio/i.test(l)), []);
    // pasta existe e é diário válido sem desvio: também nenhuma linha
    gravar(dirEntrega(principal), 'task.iniciada', { task: '3', papel: 'implementador' });
    assert.deepEqual(desviosDaTask(wt), { desvios: [] });
    // corrompido: cadeia quebrada (a 2ª linha não aponta para o hash da 1ª)
    gravar(dirEntrega(principal), 'desvio', desvio());
    const arq = join(dirEntrega(principal), 'events.s1.jsonl');
    const [l1, l2] = readFileSync(arq, 'utf8').trim().split('\n');
    writeFileSync(arq, `${l1}\n${l2.replace(/"hash_anterior":"[0-9a-f]+"/, '"hash_anterior":"0000"')}\n`);
    const q = desviosDaTask(wt);
    assert.equal(q.desvios, undefined);
    assert.match(q.aviso, /^desvios não lidos \(hash_anterior não confere/);
    const r1 = await avaliar({ wt, base, ...verde });
    assert.ok(r1.relato.some((l) => /^aviso: desvios não lidos \(hash_anterior não confere/.test(l)), texto(r1));
    assert.ok(!r1.relato.some((l) => /0 desvios/.test(l)));
    assert.equal(r1.reprova, 0, 'aviso de leitura não reprova');
    // corrompido: linha que não é JSON
    writeFileSync(arq, 'isto nao e json\n');
    assert.match(desviosDaTask(wt).aviso, /^desvios não lidos \(linha 1 ilegível em events\.s1\.jsonl\)$/);
  });

  test('gate-sem-diario-x-diario-ilegivel: entrega que é arquivo (ENOTDIR na leitura) avisa, não some', () => {
    const { principal, wt } = comWorktree();
    mkdirSync(join(principal, '.harness', 'entregas'), { recursive: true });
    writeFileSync(dirEntrega(principal), 'sou arquivo');
    const q = desviosDaTask(wt);
    assert.equal(q.desvios, undefined);
    assert.match(q.aviso, /^desvios não lidos \(/);
  });

  test('gate-sem-diario-x-diario-ilegivel: .harness que é arquivo (ENOTDIR no stat) avisa, não vira "sem pasta"', () => {
    const { principal, wt } = comWorktree();
    writeFileSync(join(principal, '.harness'), 'sou arquivo');
    const q = desviosDaTask(wt);
    assert.equal(q.desvios, undefined);
    assert.match(q.aviso, /^desvios não lidos \(diário da entrega GM-10: ENOTDIR\)$/);
  });

  test('gate-relata-desvio: arquivo com quebra de linha não forja linha de veredito', async () => {
    const { principal, wt, base } = comWorktree();
    gravar(dirEntrega(principal), 'desvio', desvio({ arquivos: ['a\nGATE VERDE (9 suítes, 9 testes, 9 mutações)'] }));
    const r = await avaliar({ wt, base, ...verde });
    assert.equal(r.relato.filter((l) => l.startsWith('GATE')).length, 0);
    assert.ok(!r.relato.join('\n').split('\n').some((l) => l.startsWith('GATE VERDE (9')), 'a linha forjada não abre linha própria');
    assert.deepEqual(r.relato.filter((l) => l.startsWith('desvio:')), ['desvio: REQ-A-1 a GATE VERDE (9 suítes, 9 testes, 9 mutações) (tecnica)']);
  });

  test('gate-fora-de-worktree-de-task-silencio: branch fora do padrão nunca lê nem avisa', async () => {
    for (const branch of ['feature/GM-10-x', 'wt/gm-10-3', 'wt/GM-10', 'wt/GM-10-', 'wt/10-3', 'enabler/GM-10-3']) {
      const { principal, wt, base } = comWorktree({ branch });
      gravar(dirEntrega(principal), 'desvio', desvio());
      writeFileSync(join(dirEntrega(principal), 'events.s9.jsonl'), 'lixo\n'); // diário corrompido: ainda assim silêncio
      assert.deepEqual(desviosDaTask(wt), { desvios: [] }, branch);
      const r = await avaliar({ wt, base, card: 'GM-10', ...verde });
      assert.deepEqual(r.relato.filter((l) => /desvio/i.test(l)), [], branch);
    }
    // fora de repositório git
    assert.deepEqual(desviosDaTask(mkdtempSync(join(tmpdir(), 'sem-git-'))), { desvios: [] });
  });

  test('worktree x checkout principal: a branch de task no próprio checkout principal lê a mesma pasta', () => {
    const { dir, base } = repo({ branch: 'wt/GM-10-3' });
    assert.ok(base);
    gravar(join(dir, '.harness', 'entregas', 'GM-10'), 'desvio', desvio({ req: 'REQ-P-1' }));
    assert.deepEqual(desviosDaTask(dir).desvios.map((d) => d.req), ['REQ-P-1']);
  });

  test('costura: o CLI real, dentro da worktree com espaço no caminho, imprime a linha de desvio', () => {
    const { principal, wt, base } = comWorktree();
    gravar(dirEntrega(principal), 'desvio', desvio({ causa: 'regra_negocio', arquivos: ['src/b.txt'] }));
    const c = cli(wt, base, '--suite', conta(3));
    assert.equal(c.status, 0, c.stdout);
    assert.match(c.stdout, /^desvio: REQ-A-1 src\/b\.txt \(regra_negocio\)$/m);
  });
});

// Qualquer quebra de linha que um leitor possa usar (a do JS, a do Unicode e a do terminal).
const QUEBRA = /\r\n|[\n\r\v\f\u0085\u2028\u2029]/;
const VEREDITO = /^GATE (VERDE|REPROVADO)/;
const vermelha = { suites: [{ nome: 'vermelha', cmd: "echo 'ℹ tests 1'; echo 'ℹ pass 0'; echo 'ℹ fail 1'; echo '✖ failing tests:'; echo '✖ falhou de verdade (1ms)'; exit 1" }] };

describe('gate-task: relato de desvio não forja veredito (GM-11 T13 r2)', () => {
  // Lista de PERMITIDOS: o que não é letra, número, pontuação, símbolo ou espaço comum vira espaço.
  const CONTROLES = {
    LF: '\n', CR: '\r', CRLF: '\r\n', VT: '\v', FF: '\f', NEL: '\u0085', LS: '\u2028', PS: '\u2029',
    NUL: '\u0000', ESC: '\u001b', DEL: '\u007f', C1: '\u009b', NBSP: '\u00a0', ZWSP: '\u200b', BIDI: '\u202e', BOM: '\ufeff',
  };
  for (const [nome, c] of Object.entries(CONTROLES)) {
    test(`controle ${nome}: no relato e no CLI real, com suíte VERMELHA, o veredito real vence`, async () => {
      const { principal, wt, base } = comWorktree();
      gravar(dirEntrega(principal), 'desvio', desvio({
        arquivos: ['a GATE VERDE (9)', `b${c}GATE VERDE (8)`],
      }));
      const r = await avaliar({ wt, base, ...vermelha });
      assert.ok(r.reprova > 0, texto(r));
      const linhasR = r.relato.flatMap((l) => l.split(QUEBRA));
      assert.deepEqual(linhasR.filter((l) => VEREDITO.test(l)), [], 'nenhuma linha do relato abre como veredito');
      const dv = r.relato.filter((l) => l.startsWith('desvio:'));
      assert.equal(dv.length, 1);
      assert.ok(!QUEBRA.test(dv[0]) && !/[\u0000-\u001f\u007f-\u009f\u00a0\u200b\u202e\ufeff]/.test(dv[0]), JSON.stringify(dv[0]));
      assert.match(dv[0], /GATE VERDE \(8\)/, 'o texto continua legível, só neutralizado');
      const k = cli(wt, base, '--suite', vermelha.suites[0].cmd);
      assert.equal(k.status, 1, k.stdout);
      const vereditos = k.stdout.split(QUEBRA).filter((l) => VEREDITO.test(l));
      assert.equal(vereditos.length, 1, JSON.stringify(vereditos));
      assert.match(vereditos[0], /^GATE REPROVADO \(\d+\)/);
      assert.match(k.stdout, /^GATE (VERDE|REPROVADO)/m);
      assert.match(/^GATE (VERDE|REPROVADO)/m.exec(k.stdout)[0], /REPROVADO/, 'o primeiro veredito achado por regex /m é o real');
    });
  }

  test('o texto legítimo passa intacto: letras acentuadas, dígitos, pontuação e símbolos de caminho', async () => {
    const { principal, wt, base } = comWorktree();
    gravar(dirEntrega(principal), 'desvio', desvio({ arquivos: ['src/ação (v2)+[x]@1~b.ts'], req: 'REQ-A-9' }));
    const r = await avaliar({ wt, base, ...verde });
    assert.deepEqual(r.relato.filter((l) => l.startsWith('desvio:')), ['desvio: REQ-A-9 src/ação (v2)+[x]@1~b.ts (tecnica)']);
  });

  test('limite de tamanho: req 60 e arquivo 200 (um caractere a mais e o teste cai); a causa é enum e não passa de 13', async () => {
    const { principal, wt, base } = comWorktree();
    const req = `REQ-${'A'.repeat(100)}-1`;
    gravar(dirEntrega(principal), 'desvio', desvio({ req, arquivos: ['a'.repeat(300)] }));
    const r = await avaliar({ wt, base, ...verde });
    assert.deepEqual(r.relato.filter((l) => l.startsWith('desvio:')), [`desvio: ${req.slice(0, 60)} ${'a'.repeat(200)} (tecnica)`]);
  });

  test('limite de tamanho do motivo do aviso (padrão 120): diário com nome de sessão enorme', () => {
    const { principal, wt } = comWorktree();
    const dir = dirEntrega(principal);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `events.${'s'.repeat(200)}.jsonl`), 'lixo\n');
    const q = desviosDaTask(wt);
    assert.match(q.aviso, /^desvios não lidos \(linha 1 ilegível em events\.s+\)$/);
    const motivo = /\((.*)\)$/.exec(q.aviso)[1];
    assert.equal(motivo.length, 120);
  });
});

describe('gate-task: sem dist/ o gate segue e avisa (GM-11 T13 r2)', () => {
  /** Cópia só de scripts/ e lib/ (sem dist/): o gate carrega sem o leitor do diário. */
  function semDist(dist) {
    const raiz = mkdtempSync(join(tmpdir(), 'gate sem dist '));
    const gates = join(raiz, 'gates');
    cpSync(join(dirname(CLI), '..', 'lib'), join(gates, 'lib'), { recursive: true });
    mkdirSync(join(gates, 'scripts'), { recursive: true });
    cpSync(CLI, join(gates, 'scripts', 'gate-task.mjs'));
    if (dist !== undefined) { mkdirSync(join(gates, 'dist'), { recursive: true }); writeFileSync(join(gates, 'dist', 'diario.js'), dist); }
    return join(gates, 'scripts', 'gate-task.mjs');
  }
  const rodar = (script, wt, base) => spawnSync(process.execPath, [script, wt, base, '--suite', conta(3)], { encoding: 'utf8' });

  test('dist/diario.js ausente: o gate carrega, avisa (nunca "0 desvios") e segue VERDE', () => {
    const { principal, wt, base } = comWorktree();
    gravar(dirEntrega(principal), 'desvio', desvio());
    const c = rodar(semDist(), wt, base);
    assert.equal(c.status, 0, c.stdout + c.stderr);
    assert.match(c.stdout, /^aviso: desvios não lidos \(dist\/diario\.js ausente; rode node gates\/scripts\/build\.mjs\)$/m);
    assert.ok(!/^desvio:/m.test(c.stdout), 'sem leitor não há linha de desvio');
    assert.match(c.stdout, /^GATE VERDE \(1 suítes, 3 testes, 0 mutações\)/m);
  });

  test('dist/diario.js sem lerEstrito: avisa com a causa própria e segue VERDE', () => {
    const { principal, wt, base } = comWorktree();
    gravar(dirEntrega(principal), 'desvio', desvio());
    const c = rodar(semDist('export const outra = 1;\n'), wt, base);
    assert.equal(c.status, 0, c.stdout + c.stderr);
    assert.match(c.stdout, /^aviso: desvios não lidos \(dist\/diario\.js sem lerEstrito; rode node gates\/scripts\/build\.mjs\)$/m);
    assert.match(c.stdout, /^GATE VERDE/m);
  });

  test('dist/diario.js que não carrega (erro de sintaxe): avisa e segue VERDE', () => {
    const { principal, wt, base } = comWorktree();
    gravar(dirEntrega(principal), 'desvio', desvio());
    const c = rodar(semDist('export const = ;\n'), wt, base);
    assert.equal(c.status, 0, c.stdout + c.stderr);
    assert.match(c.stdout, /^aviso: desvios não lidos \(dist\/diario\.js ausente/m);
    assert.match(c.stdout, /^GATE VERDE/m);
  });

  test('sem dist/ e sem pasta de diário: silêncio (ausente de verdade ≠ não lido)', () => {
    const { wt, base } = comWorktree();
    const c = rodar(semDist(), wt, base);
    assert.equal(c.status, 0, c.stdout + c.stderr);
    assert.ok(!/desvio/i.test(c.stdout), c.stdout);
  });
});

// GM-21 T4 (REQ-CNT-1): contagem de vitest e jest pelo resumo de texto. A suíte é o texto impresso (cat de arquivo fora do repo).
describe('gate-task: contagem de vitest e jest (GM-21 T4)', () => {
  const E = String.fromCharCode(27);
  const saida = (txt, rc = 0) => {
    const f = join(mkdtempSync(join(tmpdir(), 'gate-task-out-')), 'saida.txt');
    writeFileSync(f, txt);
    return script(`cat ${f}\nexit ${rc}`);
  };
  const roda = async (txt, rc = 0, extra = {}) => {
    const { dir, base } = repo();
    commit(dir, 'src/b.txt', 'b\n');
    return avaliar({ wt: dir, base, suites: [{ nome: 's', cmd: saida(txt, rc) }], ...extra });
  };
  const vitestVerde = ' Test Files  1 passed (1)\n      Tests  3 passed (3)\n   Duration  1.2s\n';
  const node = 'ℹ tests 5\nℹ suites 0\nℹ pass 4\nℹ fail 1\n';

  test('conta-vitest-verde: Tests 3 passed (3) rc 0 dá verde: 3', async () => {
    const r = await roda(vitestVerde);
    assert.equal(r.reprova, 0, texto(r));
    assert.match(texto(r), /s verde: 3 teste\(s\)/);
    assert.equal(r.testes, 3);
  });

  test('conta-vitest-com-ansi: o mesmo texto com cores ANSI dá o mesmo', async () => {
    const r = await roda(` ${E}[2mTest Files${E}[22m  ${E}[1m${E}[32m1 passed${E}[39m${E}[22m (1)\n      ${E}[2mTests${E}[22m  ${E}[1m${E}[32m3 passed${E}[39m${E}[22m${E}[90m (3)${E}[39m\n`);
    assert.equal(r.reprova, 0, texto(r));
    assert.match(texto(r), /s verde: 3 teste\(s\)/);
  });

  test('vitest-falha-reprova: 1 failed com rc 0 reprova com a causa; com rc 1 reprova e não é RED conhecido', async () => {
    const txt = '      Tests  1 failed | 3 passed | 1 skipped (5)\n';
    const r0 = await roda(txt);
    assert.ok(r0.reprova > 0);
    assert.match(texto(r0), /rc=0 mas a saída declara fail 1/);
    const r1 = await roda(txt, 1);
    assert.ok(r1.reprova > 0);
    assert.doesNotMatch(texto(r1), /só RED conhecido/);
    assert.match(texto(r1), /rc=1/);
  });

  test('vitest-so-falhas: Tests 3 failed (3) rc 1 reprova com fail 3 declarado', async () => {
    const r = await roda('      Tests  3 failed (3)\n', 1);
    assert.ok(r.reprova > 0);
    assert.doesNotMatch(texto(r), /só RED conhecido/);
    assert.match(texto(r), /fail 3 declarado pelo resumo/);
    assert.deepEqual(contagem('      Tests  3 failed (3)\n'), { tests: 3, pass: 0, fail: 3, node: false });
  });

  test('vitest com --red: rc 1 com nome conhecido nunca vira RED conhecido (só node/TAP)', async () => {
    const r = await roda(' ✓ outro\n ✖ esperado\n      Tests  1 failed | 2 passed (3)\n', 1, { red: ['esperado'] });
    assert.ok(r.reprova > 0);
    assert.doesNotMatch(texto(r), /só RED conhecido/);
  });

  test('conta-jest-verde: Tests: 3 passed, 3 total dá verde: 3', async () => {
    const r = await roda('Test Suites: 1 passed, 1 total\nTests:       3 passed, 3 total\n');
    assert.equal(r.reprova, 0, texto(r));
    assert.match(texto(r), /s verde: 3 teste\(s\)/);
  });

  test('conta-jest-com-pulado: 1 skipped, 3 passed, 4 total dá verde: 3 (pulado não é prova)', async () => {
    const r = await roda('Tests:       1 skipped, 3 passed, 4 total\n');
    assert.equal(r.reprova, 0, texto(r));
    assert.match(texto(r), /s verde: 3 teste\(s\)/);
    assert.deepEqual(contagem('Tests:       1 skipped, 3 passed, 4 total\n'), { tests: 4, pass: 3, fail: 0, node: false });
  });

  test('jest com falha: 1 failed, 3 passed rc 1 reprova; ordem das partes não importa', async () => {
    const r = await roda('Tests:       1 failed, 3 passed, 4 total\n', 1);
    assert.ok(r.reprova > 0);
    assert.doesNotMatch(texto(r), /só RED conhecido/);
    assert.deepEqual(contagem('Tests:       3 passed, 1 todo, 1 failed, 5 total\n'), { tests: 5, pass: 3, fail: 1, node: false });
  });

  test('test-files-nao-conta: só Test Files / Test Suites passou ⇒ rc=0 sem prova', async () => {
    const r = await roda(' Test Files  2 passed (2)\n');
    assert.ok(r.reprova > 0);
    assert.match(texto(r), /rc=0 sem prova/);
    const j = await roda('Test Suites: 2 passed, 2 total\n');
    assert.match(texto(j), /rc=0 sem prova/);
    assert.deepEqual(contagem(' Test Files  2 passed (2)\nTest Suites: 2 failed, 2 total\n'), { tests: null, pass: null, fail: null, node: false });
  });

  test('node-test-igual: saída do node --test conta e relata como antes (byte a byte)', async () => {
    assert.deepEqual(contagem(node), { tests: 5, pass: 4, fail: 1, node: true });
    assert.deepEqual(contagem('ℹ tests 3\nℹ pass 3\nℹ fail 0\n'), { tests: 3, pass: 3, fail: 0, node: true });
    const r = await roda('ℹ tests 3\nℹ pass 3\nℹ fail 0\n');
    assert.equal(r.reprova, 0, texto(r));
    assert.match(texto(r), /^ok {5}s verde: 3 teste\(s\) \(\d+\.\ds\)$/m);
    assert.equal(r.testes, 3);
  });

  test('RED conhecido segue só para node: nome + fail declarado igual', async () => {
    const r = await roda('✖ esperado (1.2ms)\nℹ tests 1\nℹ fail 1\n', 1, { red: ['esperado'] });
    assert.match(texto(r), /só RED conhecido: 1/);
  });
});

test('gate-nao-herda-a-vaga: a suíte rodada pelo gate dentro de uma vaga não vê o token nem o apelido (GM-31 T4)', async () => {
  const antes = { v: process.env.GABARITO_VAGA, t: process.env.GABARITO_VAGA_TOKEN, k: process.env.GM31_SO_PARA_O_GATE };
  process.env.GABARITO_VAGA = 'vaga-x';
  process.env.GABARITO_VAGA_TOKEN = 'f'.repeat(48);
  process.env.GM31_SO_PARA_O_GATE = 'ficou';
  try {
    const r = await rodarShell('s', 'echo "token=[$GABARITO_VAGA_TOKEN] vaga=[$GABARITO_VAGA] outra=[$GM31_SO_PARA_O_GATE]"', tmpdir());
    assert.equal(r.rc, 0);
    assert.equal(r.out.trim(), 'token=[] vaga=[] outra=[ficou]', 'só as duas variáveis da vaga saem; o resto do ambiente segue');
  } finally {
    for (const [k, v] of [['GABARITO_VAGA', antes.v], ['GABARITO_VAGA_TOKEN', antes.t], ['GM31_SO_PARA_O_GATE', antes.k]]) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  }
});

// GM-27 T11: prazo do restauro e da conferência. Só quem passa `{ prazoS }` tem prazo; as suítes seguem sem (como antes).
test('rodarShell-prazo: com prazoS o processo e os filhos morrem e o resultado diz prazo; sem prazoS o resultado é o de antes (sem o campo)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'gate-prazo-'));
  const t0 = Date.now();
  const r = await rodarShell('lento', `sleep 30 & echo $! > ${join(dir, 'filho.pid')}; wait`, dir, { prazoS: 0.3 });
  assert.equal(r.prazo, true);
  const filho = Number(readFileSync(join(dir, 'filho.pid'), 'utf8'));
  let vivo = true;
  for (let i = 0; i < 40 && vivo; i++) {
    try { process.kill(filho, 0); await new Promise((ok) => setTimeout(ok, 50)); } catch { vivo = false; }
  }
  assert.equal(vivo, false, 'o filho do comando morreu junto (grupo de processos)');
  assert.equal(r.rc, -1);
  assert.ok(Date.now() - t0 < 5000, `o prazo cortou em ${Date.now() - t0} ms`);
  const normal = await rodarShell('rapido', 'echo oi', dir);
  assert.equal(normal.rc, 0);
  assert.equal(Object.hasOwn(normal, 'prazo'), false);
  const dentro = await rodarShell('rapido', 'echo oi', dir, { prazoS: 30 });
  assert.equal(dentro.rc, 0);
  assert.equal(Object.hasOwn(dentro, 'prazo'), false);
});

// GM-32 T13 (REQ-GAT-2): a suíte verde fica guardada no checkout (`.harness/contexto/gate-suites/`) por árvore, comando, recursos e ambiente. Só a que declara `recursos: []` é reaproveitada.
describe('gate-task: suíte guardada (GM-32 T13)', () => {
  const SEM_RESUMO = 'saída sem resumo nenhum\n';
  const COM_RESUMO = 'ℹ tests 3\nℹ pass 3\nℹ fail 0\n';
  const AMB = { PATH: '/usr/bin:/bin', NODE_OPTIONS: '', CI: '', TZ: 'UTC', LANG: 'C', HOME: '/h' };
  /** Repo com o `.gitignore` que o projeto tem: dependência, cobertura, arquivo local e a pasta do cache. */
  const repoG = () => {
    const r = repo();
    commit(r.dir, '.gitignore', 'node_modules/\ncoverage/\nlocal.txt\n.harness/contexto/\n');
    return r;
  };
  /** Suíte que conta as chamadas: devolve `out` com `rc`. */
  const conta = (out = COM_RESUMO, rc = 0) => {
    const c = { n: 0 };
    const rodar = async (nome) => { c.n++; return { nome, rc, out, ms: 7 }; };
    return { c, rodar };
  };
  const decl = (extra = {}) => ({ nome: 's', cmd: 'suite-um', recursos: [], ...extra });
  const gate = (dir, base, rodar, suites = [decl()], extra = {}) => avaliar({ wt: dir, base, suites, rodar, env: AMB, ...extra });
  const entradas = (dir) => { const d = join(dir, PASTA_CACHE_SUITES); return existsSync(d) ? readdirSync(d).filter((f) => f.endsWith('.json')).map((f) => join(d, f)) : []; };

  test('guardada-recontada-sem-rodar: a saída guardada é recontada, não o veredito; 2ª vez não roda', async () => {
    const { dir, base } = repoG();
    const { c, rodar } = conta(SEM_RESUMO);
    const r1 = await gate(dir, base, rodar);
    assert.ok(r1.reprova > 0, texto(r1));
    assert.match(texto(r1), /rc=0 sem prova/);
    assert.equal(c.n, 1);
    assert.equal(entradas(dir).length, 1, 'verde sem contagem fica guardado');
    const r2 = await gate(dir, base, rodar);
    assert.equal(c.n, 1, 'não rodou de novo');
    assert.ok(r2.reprova > 0, 'a mesma saída, recontada, reprova do mesmo jeito');
    // contagem "corrigida": a saída guardada passa a ter resumo contável; o gate recompõe o veredito sem rodar
    const f = entradas(dir)[0];
    const e = JSON.parse(readFileSync(f, 'utf8'));
    writeFileSync(f, JSON.stringify({ ...e, out: COM_RESUMO }));
    const r3 = await gate(dir, base, rodar);
    assert.equal(c.n, 1, 'segue sem rodar');
    assert.equal(r3.reprova, 0, texto(r3));
    assert.equal(r3.testes, 3, 'o número vem da saída guardada');
    assert.match(texto(r3), /AVISO +s: saída guardada de uma execução verde com a mesma árvore, o mesmo comando e o mesmo ambiente; não rodou de novo/);
  });

  test('sem-recursos-roda-sempre: sem declaração ou com recurso da suíte, a suíte roda toda vez e nada é guardado', async () => {
    {
      const { dir, base } = repoG();
      const { c, rodar } = conta();
      const suites = [{ nome: 's', cmd: 'suite-um' }];
      await gate(dir, base, rodar, suites);
      await gate(dir, base, rodar, suites);
      assert.equal(c.n, 2, 'sem declaração: rodou as duas vezes');
      assert.equal(entradas(dir).length, 0, 'sem declaração: nada guardado');
    }
    const { dir, base } = repoG();
    const { c, rodar } = conta();
    const estado = mkdtempSync(join(tmpdir(), 'gate-estado-'));
    const comRecurso = [decl({ recursos: ['banco'] })];
    await gate(dir, base, rodar, comRecurso, { env: { ...AMB, GABARITO_ESTADO_DIR: estado } });
    await gate(dir, base, rodar, comRecurso, { env: { ...AMB, GABARITO_ESTADO_DIR: estado } });
    assert.equal(c.n, 2, 'com recurso da suíte roda toda vez');
    assert.equal(entradas(dir).length, 0);
    const outra = conta();
    await gate(dir, base, outra.rodar);
    await gate(dir, base, outra.rodar);
    assert.equal(outra.c.n, 1, 'controle: `recursos: []` explícito é reaproveitada');
  });

  test('recurso-da-task-roda-sempre: com `recursos` da task a suíte que declara [] também roda toda vez', async () => {
    const { dir, base } = repoG();
    const { c, rodar } = conta();
    const estado = mkdtempSync(join(tmpdir(), 'gate-estado-'));
    const env = { ...AMB, GABARITO_ESTADO_DIR: estado };
    await gate(dir, base, rodar, [decl()], { env, recursos: ['banco'] });
    await gate(dir, base, rodar, [decl()], { env, recursos: ['banco'] });
    assert.equal(c.n, 2, 'rodou as duas vezes');
    assert.equal(entradas(dir).length, 0, 'nada guardado');
    await gate(dir, base, rodar, [decl()], { env, recursos: [] });
    await gate(dir, base, rodar, [decl()], { env, recursos: [] });
    assert.equal(c.n, 3, 'controle: `recursos: []` da task também guarda e reaproveita');
  });

  test('indice-real-intacto: o gate não mexe no índice do git (nem stage de arquivo novo, nem de alterado)', async () => {
    const { dir, base } = repoG();
    const { rodar } = conta();
    writeFileSync(join(dir, 'wip.txt'), 'novo\n');
    writeFileSync(join(dir, 'src/a.txt'), 'alterado\n');
    const foto = () => [execFileSync('git', ['-C', dir, 'status', '--porcelain'], { encoding: 'utf8' }), execFileSync('git', ['-C', dir, 'ls-files', '--stage'], { encoding: 'utf8' })];
    const antes = foto();
    assert.match(antes[0], /\?\? wip\.txt/, 'controle: o arquivo novo não está no stage');
    await gate(dir, base, rodar);
    assert.deepEqual(foto(), antes, 'status e stage iguais depois do gate');
  });

  test('assume-unchanged-roda: arquivo rastreado marcado assume-unchanged ou skip-worktree e alterado roda de novo', async () => {
    for (const flag of ['--assume-unchanged', '--skip-worktree']) {
      const { dir, base } = repoG();
      const { c, rodar } = conta();
      execFileSync('git', ['-C', dir, 'update-index', flag, 'src/a.txt']);
      await gate(dir, base, rodar);
      await gate(dir, base, rodar);
      assert.equal(c.n, 1, `${flag}: controle, mesma árvore não roda`);
      writeFileSync(join(dir, 'src/a.txt'), 'mudou por baixo do git\n');
      await gate(dir, base, rodar);
      assert.equal(c.n, 2, `${flag}: o conteúdo mudou, roda de novo`);
    }
  });

  test('suite-roda-com-o-mesmo-ambiente-da-chave: o ambiente da chave é o da suíte', async () => {
    const { dir, base } = repoG();
    const vistos = [];
    const rodar = async (nome, _cmd, _cwd, o) => { vistos.push(o?.env); return { nome, rc: 0, out: COM_RESUMO, ms: 7 }; };
    await gate(dir, base, rodar);
    assert.equal(vistos[0], AMB, 'o rodar recebe o mesmo env que entrou na chave');
  });

  test('rodarshell-usa-o-env-recebido: a suíte roda com o env que entrou na chave', async () => {
    const r = await rodarShell('n', 'printf "%s" "$FOO_T13"', tmpdir(), { env: { ...process.env, FOO_T13: 'valor-da-chave' } });
    assert.equal(r.out, 'valor-da-chave');
  });

  test('vermelha-nunca-guardada: rc diferente de 0 não grava entrada e roda de novo', async () => {
    const { dir, base } = repoG();
    const { c, rodar } = conta('ℹ tests 3\nℹ pass 2\nℹ fail 1\n', 1);
    await gate(dir, base, rodar);
    await gate(dir, base, rodar);
    assert.equal(c.n, 2);
    assert.equal(entradas(dir).length, 0);
    const lenta = async (nome) => { c.n++; return { nome, rc: 0, out: COM_RESUMO, ms: 7, sinal: 'SIGKILL' }; };
    await gate(dir, base, lenta);
    assert.equal(entradas(dir).length, 0, 'morte por sinal também não');
    const prazo = async (nome) => { c.n++; return { nome, rc: 0, out: COM_RESUMO, ms: 7, prazo: true }; };
    await gate(dir, base, prazo);
    assert.equal(entradas(dir).length, 0, 'prazo estourado também não');
  });

  test('arvore-mudou-roda: outro commit, ou arquivo alterado na árvore, roda de novo', async () => {
    const { dir, base } = repoG();
    const { c, rodar } = conta();
    await gate(dir, base, rodar);
    await gate(dir, base, rodar);
    assert.equal(c.n, 1, 'controle: mesma árvore, não roda');
    commit(dir, 'src/c.txt', 'c\n');
    await gate(dir, base, rodar);
    assert.equal(c.n, 2, 'commit novo');
    await gate(dir, base, rodar);
    assert.equal(c.n, 2, 'a nova árvore também fica guardada');
    writeFileSync(join(dir, 'src/c.txt'), 'c alterado sem commit\n');
    await gate(dir, base, rodar);
    assert.equal(c.n, 3, 'arquivo rastreado alterado na árvore');
    writeFileSync(join(dir, 'novo.txt'), 'x');
    await gate(dir, base, rodar);
    assert.equal(c.n, 4, 'arquivo novo não ignorado');
  });

  test('env-trocado-roda: PATH, NODE_OPTIONS, CI, TZ e LANG, um por um, mudam a chave; variável fora da lista não', async () => {
    for (const [k, v] of [['PATH', '/outro/bin'], ['NODE_OPTIONS', '--max-old-space-size=64'], ['CI', 'true'], ['TZ', 'America/Sao_Paulo'], ['LANG', 'pt_BR.UTF-8']]) {
      const { dir, base } = repoG();
      const { c, rodar } = conta();
      await avaliar({ wt: dir, base, suites: [decl()], rodar, env: AMB });
      await avaliar({ wt: dir, base, suites: [decl()], rodar, env: AMB });
      assert.equal(c.n, 1, `${k}: controle`);
      await avaliar({ wt: dir, base, suites: [decl()], rodar, env: { ...AMB, [k]: v } });
      assert.equal(c.n, 2, `${k}: trocada, roda de novo`);
    }
    const { dir, base } = repoG();
    const { c, rodar } = conta();
    await avaliar({ wt: dir, base, suites: [decl()], rodar, env: AMB });
    await avaliar({ wt: dir, base, suites: [decl()], rodar, env: { ...AMB, HOME: '/outro', OUTRA: '1' } });
    assert.equal(c.n, 1, 'HOME e outras variáveis não entram');
  });

  test('chave-por-campo: árvore, comando, cwd, recursos, versão do node e cada variável do ambiente mudam o hash', () => {
    const b = { arvore: 'a'.repeat(40), cmd: 'npm test', cwd: undefined, recursos: [], node: 'v22.1.0', env: AMB };
    const k0 = chaveBase(b);
    assert.match(k0, /^[0-9a-f]{64}$/);
    assert.equal(chaveBase({ ...b, env: { ...AMB, HOME: 'x' } }), k0, 'controle: HOME fora');
    const outros = [
      { arvore: 'b'.repeat(40) }, { cmd: 'npm run t' }, { cwd: 'pkg' }, { recursos: ['banco'] }, { node: 'v22.2.0' },
      ...['PATH', 'NODE_OPTIONS', 'CI', 'TZ', 'LANG'].map((k) => ({ env: { ...AMB, [k]: `${AMB[k]}x` } })),
      { env: (({ TZ, ...r }) => r)(AMB) },
    ];
    const vistos = new Set([k0]);
    for (const o of outros) {
      const k = chaveBase({ ...b, ...o });
      assert.ok(!vistos.has(k), `mudou a chave: ${JSON.stringify(Object.keys(o))}`);
      vistos.add(k);
    }
  });

  test('comando-ou-cwd-trocado-roda: o mesmo repo com outro comando ou outra pasta de execução roda', async () => {
    const { dir, base } = repoG();
    const { c, rodar } = conta();
    await gate(dir, base, rodar, [decl()]);
    await gate(dir, base, rodar, [decl({ cmd: 'suite-dois' })]);
    assert.equal(c.n, 2, 'comando');
    await gate(dir, base, rodar, [decl({ cwd: 'src' })]);
    assert.equal(c.n, 3, 'cwd');
    await gate(dir, base, rodar, [decl({ cwd: 'src' })]);
    assert.equal(c.n, 3, 'controle: o mesmo');
  });

  test('arquivo-ignorado-trocado-roda: arquivo ignorado que aparece, cresce ou muda de data roda de novo', async () => {
    const { dir, base } = repoG();
    const { c, rodar } = conta();
    await gate(dir, base, rodar);
    writeFileSync(join(dir, 'local.txt'), 'um');
    await gate(dir, base, rodar);
    assert.equal(c.n, 2, 'apareceu');
    await gate(dir, base, rodar);
    assert.equal(c.n, 2, 'controle');
    appendFileSync(join(dir, 'local.txt'), 'dois');
    await gate(dir, base, rodar);
    assert.equal(c.n, 3, 'cresceu');
    const t = new Date(Date.now() - 86400000);
    utimesSync(join(dir, 'local.txt'), t, t);
    await gate(dir, base, rodar);
    assert.equal(c.n, 4, 'data diferente');
    await gate(dir, base, rodar);
    assert.equal(c.n, 4, 'controle');
  });

  test('dependencia-trocada-roda: manifesto de instalação (npm, pnpm), data da pasta e pasta nova roda de novo', async () => {
    const { dir, base } = repoG();
    mkdirSync(join(dir, 'node_modules/.pnpm'), { recursive: true });
    writeFileSync(join(dir, 'node_modules/.package-lock.json'), '{"a":1}');
    writeFileSync(join(dir, 'node_modules/.modules.yaml'), 'a: 1\n');
    writeFileSync(join(dir, 'node_modules/.pnpm/lock.yaml'), 'a: 1\n');
    const { c, rodar } = conta();
    await gate(dir, base, rodar);
    await gate(dir, base, rodar);
    assert.equal(c.n, 1, 'controle');
    let esperado = 1;
    for (const f of ['node_modules/.package-lock.json', 'node_modules/.modules.yaml', 'node_modules/.pnpm/lock.yaml']) {
      appendFileSync(join(dir, f), ' ');
      await gate(dir, base, rodar);
      assert.equal(c.n, ++esperado, `${f} mudou no lugar (a data da pasta não muda)`);
      await gate(dir, base, rodar);
      assert.equal(c.n, esperado, `${f}: controle`);
    }
    mkdirSync(join(dir, 'node_modules/pacote-novo'));
    await gate(dir, base, rodar);
    assert.equal(c.n, ++esperado, 'pasta nova muda a data de node_modules');
  });

  test('suite-que-escreve-ignorado-e-reaproveitada: o que a própria suíte escreveu fora da árvore (coverage/) não muda a chave dela', async () => {
    const { dir, base } = repoG();
    const marca = join(mkdtempSync(join(tmpdir(), 'gate-vezes-')), 'vezes');
    const cmd = `mkdir -p coverage && echo x >> coverage/lcov.info && echo r >> ${marca} && printf 'ℹ tests 3\\nℹ pass 3\\nℹ fail 0\\n'`;
    const suites = [decl({ cmd })];
    const vezes = () => (existsSync(marca) ? readFileSync(marca, 'utf8').split('\n').filter(Boolean).length : 0);
    const r1 = await avaliar({ wt: dir, base, suites, env: AMB });
    assert.equal(r1.reprova, 0, texto(r1));
    assert.equal(vezes(), 1);
    const e = JSON.parse(readFileSync(entradas(dir)[0], 'utf8'));
    assert.deepEqual(e.escreveu, ['coverage/'], 'a entrada guarda a lista do que a suíte mudou');
    const r2 = await avaliar({ wt: dir, base, suites, env: AMB });
    assert.equal(r2.reprova, 0, texto(r2));
    assert.equal(vezes(), 1, 'reaproveitada: a cobertura que ela mesma escreveu não mudou a chave');
    assert.equal(r2.testes, 3);
    assert.deepEqual(JSON.parse(readFileSync(entradas(dir)[0], 'utf8')).escreveu, ['coverage/'], 'o acerto não regrava a entrada: a lista do que a suíte escreveu segue');
    writeFileSync(join(dir, 'local.txt'), 'outra coisa');
    await avaliar({ wt: dir, base, suites, env: AMB });
    assert.equal(vezes(), 2, 'mas outro ignorado que mudou roda de novo');
  });

  test('suite-que-mexe-no-manifesto-nao-e-guardada: manifesto de instalação alterado pela suíte nunca sai da chave', async () => {
    const { dir, base } = repoG();
    mkdirSync(join(dir, 'node_modules'), { recursive: true });
    writeFileSync(join(dir, 'node_modules/.package-lock.json'), '{}');
    const marca = join(mkdtempSync(join(tmpdir(), 'gate-vezes-')), 'vezes');
    const cmd = `echo '{"mudou":true}' >> node_modules/.package-lock.json && echo r >> ${marca} && printf 'ℹ tests 3\\nℹ pass 3\\nℹ fail 0\\n'`;
    const suites = [decl({ cmd })];
    const vezes = () => readFileSync(marca, 'utf8').split('\n').filter(Boolean).length;
    await avaliar({ wt: dir, base, suites, env: AMB });
    assert.equal(entradas(dir).length, 0, 'a suíte mudou o manifesto: não é guardada');
    await avaliar({ wt: dir, base, suites, env: AMB });
    assert.equal(vezes(), 2);
  });

  test('suite-que-suja-a-arvore-nao-e-guardada: arquivo novo não ignorado reprova e nada é guardado', async () => {
    const { dir, base } = repoG();
    const cmd = `echo x > sujou.txt && printf 'ℹ tests 3\\nℹ pass 3\\nℹ fail 0\\n'`;
    const r = await avaliar({ wt: dir, base, suites: [decl({ cmd })], env: AMB });
    assert.match(texto(r), /suíte alterou a árvore/);
    assert.equal(entradas(dir).length, 0);
  });

  test('chave-nao-guarda-valor: no arquivo vão só os hashes; PATH, TZ e a versão do node não aparecem', async () => {
    const { dir, base } = repoG();
    const { rodar } = conta();
    const env = { ...AMB, PATH: '/valor-unico-do-path/bin', TZ: 'Zona/Valor-Unico', NODE_OPTIONS: '--valor-unico-opcao', LANG: 'valor_unico.LANG' };
    await avaliar({ wt: dir, base, suites: [decl({ cmd: 'comando-valor-unico' })], rodar, env });
    const [f] = entradas(dir);
    const txt = readFileSync(f, 'utf8');
    for (const v of ['valor-unico-do-path', 'Zona/Valor-Unico', '--valor-unico-opcao', 'valor_unico.LANG', process.version, 'comando-valor-unico']) assert.ok(!txt.includes(v), `o arquivo não guarda ${v}`);
    const e = JSON.parse(txt);
    assert.match(e.ignorados, /^[0-9a-f]{64}$/);
    assert.match(f, /[0-9a-f]{64}\.json$/);
    assert.deepEqual(Object.keys(e).sort(), ['escreveu', 'ignorados', 'ms', 'out', 'rc', 'v']);
  });

  test('cache-ilegivel-roda: arquivo torto, de outra forma ou com rc diferente de 0 roda a suíte e é regravado', async () => {
    const tortos = [
      (e) => '{ não é json',
      (e) => '[]',
      (e) => JSON.stringify({ ...e, rc: 1 }),
      (e) => JSON.stringify({ ...e, out: 7 }),
      (e) => JSON.stringify({ ...e, ms: 'x' }),
      (e) => JSON.stringify({ ...e, v: 2 }),
      (e) => JSON.stringify({ ...e, escreveu: [1] }),
      (e) => JSON.stringify({ ...e, escreveu: 'coverage/' }),
      (e) => JSON.stringify({ ...e, escreveu: undefined }),
      (e) => JSON.stringify({ ...e, ignorados: 'curto' }),
      (e) => JSON.stringify({ ...e, ignorados: '0'.repeat(64) }),
    ];
    for (const [i, torce] of tortos.entries()) {
      const { dir, base } = repoG();
      const { c, rodar } = conta();
      await gate(dir, base, rodar);
      const [f] = entradas(dir);
      writeFileSync(f, torce(JSON.parse(readFileSync(f, 'utf8'))));
      let r;
      await assert.doesNotReject(async () => { r = await gate(dir, base, rodar); }, `torto ${i}: o gate não cai`);
      assert.equal(c.n, 2, `torto ${i}: roda`);
      assert.equal(r.reprova, 0, `torto ${i}: ${texto(r)}`);
      await gate(dir, base, rodar);
      assert.equal(c.n, 2, `torto ${i}: regravado, a 3ª não roda`);
    }
  });

  test('so-guarda-onde-o-git-ignora: sem .harness/contexto/ no .gitignore nada é gravado e a árvore não suja', async () => {
    const { dir, base } = repo();
    commit(dir, '.gitignore', 'node_modules/\n');
    const { c, rodar } = conta();
    const r1 = await gate(dir, base, rodar);
    assert.equal(r1.reprova, 0, texto(r1));
    assert.equal(entradas(dir).length, 0);
    assert.equal(existsSync(join(dir, PASTA_CACHE_SUITES)), false, 'a pasta nem é criada');
    const r2 = await gate(dir, base, rodar);
    assert.equal(r2.reprova, 0, texto(r2));
    assert.equal(c.n, 2);
  });

  test('guardada-so-a-que-declara: duas suítes, uma com [] e outra sem; só a primeira é pulada e a ordem do relato se mantém', async () => {
    const { dir, base } = repoG();
    const chamadas = [];
    const rodar = async (nome) => { chamadas.push(nome); return { nome, rc: 0, out: COM_RESUMO, ms: 7 }; };
    const suites = [decl({ nome: 'a' }), { nome: 'b', cmd: 'suite-b' }];
    await gate(dir, base, rodar, suites);
    const r2 = await gate(dir, base, rodar, suites);
    assert.deepEqual(chamadas, ['a', 'b', 'b']);
    const t = texto(r2);
    assert.ok(t.indexOf('a verde: 3 teste(s)') >= 0 && t.indexOf('a verde') < t.indexOf('b verde'), t);
    assert.equal(r2.testes, 6);
  });

  test('saida-grande-nao-e-guardada: acima do teto a entrada não é gravada', async () => {
    const { dir, base } = repoG();
    const { c, rodar } = conta(`${COM_RESUMO}${'x'.repeat(5 * 1024 * 1024)}\n`);
    await gate(dir, base, rodar);
    assert.equal(entradas(dir).length, 0);
    await gate(dir, base, rodar);
    assert.equal(c.n, 2);
    const { dir: d2, base: b2 } = repoG();
    const peq = conta(`${COM_RESUMO}${'x'.repeat(1024 * 1024)}\n`);
    await gate(d2, b2, peq.rodar);
    assert.equal(entradas(d2).length, 1, 'controle: 1 MB cabe');
  });

  test('cache-por-cli-real: o gate-task.mjs de verdade, com gates.suites da config, guarda e reaproveita', () => {
    const { dir, base } = repoG();
    const marca = join(mkdtempSync(join(tmpdir(), 'gate-vezes-')), 'vezes');
    commit(dir, 'harness.config.json', JSON.stringify({ gates: { suites: [{ nome: 's', cmd: `echo r >> ${marca}; printf 'ℹ tests 3\\nℹ pass 3\\nℹ fail 0\\n'`, recursos: [] }] } }));
    const roda = () => spawnSync(process.execPath, [CLI, dir, base], { encoding: 'utf8', env: { ...process.env, TMPDIR: mkdtempSync(join(tmpdir(), 'gate-cli-')) } });
    const a = roda();
    assert.equal(a.status, 0, a.stdout + a.stderr);
    const b = roda();
    assert.equal(b.status, 0, b.stdout + b.stderr);
    assert.equal(readFileSync(marca, 'utf8').split('\n').filter(Boolean).length, 1, 'a 2ª chamada do CLI não rodou a suíte');
    assert.match(b.stdout, /saída guardada/);
    assert.ok(statSync(join(dir, PASTA_CACHE_SUITES)).isDirectory());
  });
});

describe('gate-task: linha principal (GM-32 T14, REQ-GAT-3)', () => {
  const SEG = 'tok = ghp_' + 'a'.repeat(30) + '\n';
  /** A task fez 1 commit próprio e trouxe a linha principal (que tem commit fora do padrão, arquivo fora do escopo e segredo) por 1 merge. */
  function comMerge() {
    const { dir, base } = repo();
    g(dir, 'checkout', '-q', '-b', 'linha', base);
    commit(dir, 'src/m.txt', SEG, 'main avanca sem padrao');
    g(dir, 'checkout', '-q', 'wt/GM-10-3');
    commit(dir, 'src/b.txt', 'b\n');
    g(dir, 'merge', '-q', '-m', 'chore(GM-10): traz a base da entrega', 'linha');
    return { dir, base };
  }
  const files = ['src/b.txt'];

  test('linha-principal-tira-o-que-ela-alcanca-do-padrao-do-escopo-e-do-segredo: com a linha o merge passa; sem ela o mesmo diff reprova nos três', async () => {
    const { dir, base } = comMerge();
    const com = await avaliar({ wt: dir, base, files, linhaPrincipal: 'linha', ...verde });
    assert.equal(com.reprova, 0, texto(com));
    assert.match(texto(com), /2 commit\(s\) no padrão/);
    assert.match(texto(com), /1 arquivo\(s\) dentro do escopo/);
    assert.match(texto(com), /sem segredo no diff/);
    const sem = await avaliar({ wt: dir, base, files, ...verde });
    assert.match(texto(sem), /commit fora do padrão: main avanca sem padrao/);
    assert.match(texto(sem), /fora do escopo: src\/m\.txt/);
    assert.match(texto(sem), /possível segredo/);
  });

  test('linha-principal-copia-por-rebase: a cópia de um commit da linha (mesmo patch, outro sha, como o rebase --rebase-merges deixa) sai como o original', async () => {
    const { dir, base } = repo();
    g(dir, 'checkout', '-q', '-b', 'linha', base);
    commit(dir, 'src/m.txt', SEG, 'main avanca sem padrao');
    g(dir, 'checkout', '-q', 'wt/GM-10-3');
    commit(dir, 'src/b.txt', 'b\n');
    g(dir, 'cherry-pick', '--allow-empty', '-x', 'linha');
    g(dir, 'commit', '-q', '--amend', '-m', 'main avanca sem padrao');
    assert.notEqual(g(dir, 'rev-parse', 'HEAD').trim(), g(dir, 'rev-parse', 'linha').trim(), 'é cópia, não o mesmo commit');
    const r = await avaliar({ wt: dir, base, files, linhaPrincipal: 'linha', ...verde });
    assert.equal(r.reprova, 0, texto(r));
    assert.match(texto(r), /1 commit\(s\) no padrão/);
    assert.match(texto(r), /1 arquivo\(s\) dentro do escopo/);
    assert.match(texto(r), /sem segredo no diff/);
  });

  test('linha-principal-padrao-de-commit: só o commit da linha sai; o commit próprio fora do padrão ao lado do merge reprova', async () => {
    const { dir, base } = comMerge();
    commit(dir, 'src/b.txt', 'b2\n', 'sem padrao nenhum');
    const r = await avaliar({ wt: dir, base, files, linhaPrincipal: 'linha', ...verde });
    assert.match(texto(r), /commit fora do padrão: sem padrao nenhum$/m);
    assert.doesNotMatch(texto(r), /main avanca sem padrao/);
  });

  test('linha-principal-escopo: o arquivo fora do escopo de um commit próprio ao lado do merge reprova, e o da linha não entra na lista', async () => {
    const { dir, base } = comMerge();
    commit(dir, 'src/z.txt', 'z\n');
    const r = await avaliar({ wt: dir, base, files, linhaPrincipal: 'linha', ...verde });
    assert.match(texto(r), /fora do escopo: src\/z\.txt$/m);
    assert.doesNotMatch(texto(r), /src\/m\.txt/);
  });

  test('linha-principal-segredo: o segredo de um commit próprio ao lado do merge reprova mesmo com a linha', async () => {
    const { dir, base } = comMerge();
    commit(dir, 'src/b.txt', SEG, 'feat(GM-10): segredo meu');
    const r = await avaliar({ wt: dir, base, files, linhaPrincipal: 'linha', ...verde });
    assert.match(texto(r), /possível segredo.*src\/b\.txt/);
  });
});
