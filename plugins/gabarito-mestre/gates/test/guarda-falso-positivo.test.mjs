/**
 * GM-33 T47 (REQ-SEG-1, correção): a guarda a subagent sem falso positivo. A regra da spec (:205) é "citação passa, execução nega"; a MA-5 (2026-12-24, 454 negações reais
 * de subagent) achou 297 comandos de leitura negados só por regra de forma. Aqui cada forma que passou a passar tem o par que segue negado, pelo hook real (`dist/guarda.js`,
 * processo novo, repo git temporário), com o corpus `hooks/test/corpus/guarda-comandos.jsonl` (casos `t47-<grupo>-<n>`; `{R}` o repo, `{WT}` e `{WT2}` as worktrees de T1 e T2).
 *
 * MUTAÇÕES PRESCRITAS: `test/mutacoes/gm33-t47.json` (T47a a T47e da emenda e 1 por item da correção: T47f filtro, T47g glob, T47h aspas, T47i git grep, T47j entrega).
 *   T47a volta a negar a leitura que cita script ........... leitura-que-cita-script-passa
 *   T47b o vizinho perigoso genérico passa (sort -o) ........ sort-que-escreve-nega
 *   T47c sort -o passa ..................................... sort-que-escreve-nega
 *   T47d a atribuição da variável passa ..................... variavel-atribuida-nega
 *   T47e outra variável passa ............................... outra-variavel-nega
 * CORREÇÃO R1: T47u (o filtro que cita não conta como leitura na exigência do pipeline) e T47v (o filtro vale depois de `;` ou `&&`) ⇒ filtro-que-cita-com-interpretador-nega;
 *   T47w (`O` agrupado em todo subcomando do git) ⇒ git-grep-e-ls-files; T47x a T47aa (`sort -k 2`, formas longas do sort e do uniq, `.env` campo do jq) ⇒ leitura-que-cita-script-passa;
 *   T47ab e T47ac (`jq --library-path`, `include`/`import`) ⇒ leitura-com-interpretador-nega. T47a, T47c, T47f, T47l e T47t usam os testes `curto-*` (controles primeiro,
 *   o caso que a mutação derruba por último), para o tempo do teste que cai ser comparável ao do basal e o `mutar` não dar `nao_provada`.
 */
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, readFileSync as ler } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { montar, rodar } from './_adaptador-helpers.mjs';
import { reconhecer } from '../dist/aneis.js';

const AQUI = dirname(fileURLToPath(import.meta.url));
const CORPUS = join(AQUI, '..', '..', 'hooks', 'test', 'corpus', 'guarda-comandos.jsonl');
const casos = readFileSync(CORPUS, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((c) => c.nome.startsWith('t47-'));

const PAPEIS = {
  spike: { agent_id: 'a1', agent_type: 'gabarito-mestre:gabarito-spike' },
  sombra: { agent_id: 'a1', agent_type: 'gabarito-mestre:gabarito-sombra' },
  impl: { agent_id: 'a1', agent_type: 'gabarito-mestre:gabarito-implementador' },
  rev: { agent_id: 'a1', agent_type: 'gabarito-mestre:gabarito-revisor' },
};
const DENY_DA_GUARDA = /fora da lista do papel|registro da conversa|só pelo orquestrador/;

let repo;
let WT;
let WT2;
const resultados = new Map();

before(() => {
  repo = montar();
  WT = join(repo, '.harness', 'worktrees', 'T1');
  WT2 = join(repo, '.harness', 'worktrees', 'T2');
  mkdirSync(WT, { recursive: true });
  mkdirSync(WT2, { recursive: true });
});

const subst = (s) => s.replaceAll('{WT2}', WT2).replaceAll('{WT}', WT).replaceAll('{R}', repo);
function rodarCaso(c) {
  if (!resultados.has(c.nome)) resultados.set(c.nome, rodar(repo, c.tool, { command: subst(c.command) }, { ...PAPEIS[c.papel], cwd: subst(c.cwd) }));
  return resultados.get(c.nome);
}
function confere(c) {
  const r = rodarCaso(c);
  const ctx = `${c.nome} [${c.papel}] ${JSON.stringify(c.command).slice(0, 160)} => ${r.decisao} ${r.motivo.slice(0, 120)}`;
  if (c.esperado === 'deny') {
    assert.equal(r.decisao, 'deny', ctx);
    assert.match(r.motivo, DENY_DA_GUARDA, ctx);
  } else {
    assert.doesNotMatch(r.motivo, DENY_DA_GUARDA, ctx);
    assert.notEqual(r.decisao, 'deny', ctx);
  }
}
/** Todos os casos do grupo `t47-<grupo>-`; o grupo não pode estar vazio e precisa ter cada ramo pedido. */
function grupo(nome, { ramos = [], min = 1 } = {}) {
  const sel = casos.filter((c) => c.nome.startsWith(`t47-${nome}-`));
  assert.ok(sel.length >= min, `grupo ${nome} com ${sel.length} casos (mínimo ${min})`);
  for (const r of ramos) assert.ok(sel.some((c) => c.esperado === r), `o grupo ${nome} não tem caso ${r}`);
  for (const c of sel) confere(c);
  return sel;
}

describe('as formas que a skill ensina (classe (a) da MA-5)', () => {
  test('mutar-do-revisor-passa: o revisor roda o mutar da skill, com 2>&1, | tail e cd para a worktree', () => {
    const sel = grupo('mutar-do-revisor-passa', { ramos: ['passa'], min: 5 });
    assert.ok(sel.every((c) => c.papel === 'rev'));
  });

  test('mutacoes-do-implementador-passa: o implementador roda o mutacoes na própria worktree', () => {
    const sel = grupo('mutacoes-do-implementador-passa', { ramos: ['passa'], min: 3 });
    assert.ok(sel.every((c) => c.papel === 'impl'));
  });

  test('papel-trocado-nega: mutar do implementador e do spike, mutacoes do revisor e do spike', () => {
    const sel = grupo('papel-trocado-nega', { ramos: ['deny'], min: 4 });
    assert.deepEqual([...new Set(sel.map((c) => c.papel))].sort(), ['impl', 'rev', 'spike']);
  });

  test('outra-worktree-nega: mutacoes no checkout principal, na worktree de outra task e com a task de outra worktree', () => {
    grupo('outra-worktree-nega', { ramos: ['deny'], min: 4 });
  });

  test('liberar-negado-a-subagent: liberar é do orquestrador, a implementador, revisor, spike e Sombra (papelPermite false)', () => {
    const sel = grupo('liberar-negado-a-subagent', { ramos: ['deny'], min: 8 });
    assert.deepEqual([...new Set(sel.map((c) => c.papel))].sort(), ['impl', 'rev', 'sombra', 'spike']);
  });
});

describe('o script de entrega (classe (b))', () => {
  test('palavra-entrega-passa: a palavra entrega, sem o script, nunca negou', () => {
    grupo('palavra-entrega-passa', { ramos: ['passa'], min: 3 });
  });

  test('rodar-entrega-nega: rodar o script de entrega, em qualquer forma, e a leitura ligada a shell, a arquivo ou a execução seguem negados', () => {
    const sel = grupo('rodar-entrega-nega', { ramos: ['deny'], min: 30 });
    for (const c of sel) assert.match(rodarCaso(c).motivo, /só pelo orquestrador|fora da lista do papel|registro da conversa/, c.nome);
  });

  test('leitura-que-cita-entrega-passa: grep, sed -n, cat, wc, ls, git add, git diff e git commit citam o script, com filtro e glob', () => {
    const sel = grupo('leitura-que-cita-entrega-passa', { ramos: ['passa'], min: 15 });
    for (const verbo of ['grep', 'sed -n', 'cat', 'wc', 'git add', 'git diff', 'head', 'ls', 'git commit']) assert.ok(sel.some((c) => c.command.startsWith(verbo)), verbo);
  });
});

describe('leitura que cita script coberto (classe (c))', () => {
  test('leitura-que-cita-script-passa: cut, sort, uniq, tr e jq depois do |, glob, git grep e git ls-files', () => {
    const sel = grupo('leitura-que-cita-script-passa', { ramos: ['passa'], min: 40 });
    for (const nome of ['cut', 'sort', 'uniq', 'tr', 'jq']) assert.ok(sel.some((c) => c.command.includes(`| ${nome}`)), nome);
  });

  test('leitura-com-interpretador-nega: o filtro que escreve, executa ou lê o ambiente, e o pipeline que acaba num interpretador, seguem negados', () => {
    const sel = grupo('leitura-com-interpretador-nega', { ramos: ['deny'], min: 67 });
    for (const nome of ['sh', 'bash', 'node -', 'xargs', 'awk', 'python3', 'tee', 'jq -n env', 'jq -f', '--rawfile', '--slurpfile', 'jq -L', '--from-file', '--library-path', 'include', 'import', '$ENV']) assert.ok(sel.some((c) => c.command.includes(nome)), nome);
    // o filtro só vale depois do `|`: no 1º lugar do pipeline ele lê o arquivo que cita
    for (const nome of ['cut', 'sort', 'uniq', 'tr', 'jq']) assert.ok(sel.some((c) => c.command.startsWith(`${nome} `)), `${nome} no 1º lugar`);
  });

  test('filtro-que-cita-com-interpretador-nega: o filtro que CITA o script também exige o pipeline inteiro em leitura (interpretador, echo, npm e git checkout antes ou depois), em todo papel; depois de ; ou && ele não é filtro', () => {
    const sel = grupo('leitura-com-interpretador-nega', { ramos: ['deny'], min: 67 }).filter((c) => /\| (?:cut|sort|uniq|jq|tr) /.test(c.command) && c.command.includes('scripts/loop.mjs'));
    for (const forma of ['| node -', '| node --input-type=module -', '| node evil.js', '| npm test', '| sh', 'node evil.js |', 'npm test |', 'git checkout main |', 'echo x |']) assert.ok(sel.some((c) => c.command.includes(forma)), forma);
    assert.deepEqual([...new Set(sel.map((c) => c.papel))].sort(), ['impl', 'rev', 'sombra', 'spike']);
    const cortado = casos.filter((c) => c.nome.startsWith('t47-leitura-com-interpretador-nega-') && /(?:;|&&) (?:sort|cut|jq|tr) /.test(c.command));
    for (const sep of ['; sort', '&& sort']) assert.ok(cortado.some((c) => c.command.includes(sep)), sep);
  });

  // os 2 testes "curto-*" têm o caso que a mutação derruba por último: o teste que cai leva um tempo comparável ao do basal (o `mutar` dá `nao_provada` abaixo de 25 % dele)
  test('curto-filtro-cita-passa: 2 controles e, por último, o filtro que cita o script (mutação T47a)', () => {
    grupo('curto-filtro', { ramos: ['passa'], min: 3 });
  });

  test('curto-sort-o-nega: 2 controles e, por último, o sort -o depois do | (mutação T47c)', () => {
    grupo('curto-sort-o', { ramos: ['passa', 'deny'], min: 3 });
  });

  test('curto-glob-sort-nega: 2 controles e, por último, o glob nu em sort (mutação T47t)', () => {
    grupo('curto-glob-sort', { ramos: ['passa', 'deny'], min: 3 });
  });

  test('curto-primeiro-filtro-nega: 2 controles e, por último, o filtro no 1º lugar do pipeline (mutação T47f)', () => {
    grupo('curto-primeiro-filtro', { ramos: ['passa', 'deny'], min: 3 });
  });

  test('git-redirecionamento-nega: git grep e git ls-files (também com -C) não contam como leitura quando o pipeline que cita redireciona para arquivo; com /dev/null passam; sort -k e -t com argumento inválido negam', () => {
    const sel = grupo('git-redirecionamento', { ramos: ['passa', 'deny'], min: 14 });
    for (const forma of ['git grep -h . x >', 'git ls-files x >', ' >> ', 'git -C . grep', 'git -C . ls-files', 'git grep x | cat >', 'git grep x a; cat y >', 'sort -k -o x', 'sort -t -o x']) assert.ok(sel.some((c) => c.esperado === 'deny' && c.command.includes(forma)), forma);
    assert.ok(sel.some((c) => c.esperado === 'passa' && c.command.includes('2>/dev/null')));
  });

  test('curto-entrega-cita-passa: 2 controles e, por último, a leitura que cita o script de entrega (mutação T47l)', () => {
    grupo('curto-entrega', { ramos: ['passa'], min: 4 });
  });

  test('sort-que-escreve-nega: -o, --output e os prefixos, -T, -S e as flags que lêem ou depuram, com e sem o papel que cita', () => {
    const sel = grupo('sort-que-escreve-nega', { ramos: ['deny'], min: 23 });
    for (const forma of ['sort -o ', 'sort -oout', 'sort -no ', '--output=', '--output ', '--out=', '--o=', ' -T ', ' -T/', ' -S ', '--random-source', '--files0-from', '--debug', 'sort -k 2 -o ', '--reverse -T ', '--reverse --output=', 'sort --rev']) assert.ok(sel.some((c) => c.command.includes(forma)), forma);
    assert.ok(sel.some((c) => c.command.includes('mutar T1')), 'com o papel que cita (mutar)');
  });

  test('sort-que-executa-nega: --compress-program, o prefixo único --comp e --c, com e sem o papel que cita', () => {
    const sel = grupo('sort-que-executa-nega', { ramos: ['deny'], min: 7 });
    for (const forma of ['--compress-program=sh', '--compress-program sh', '--compress=sh', '--comp=sh', '--c=sh']) assert.ok(sel.some((c) => c.command.includes(forma)), forma);
    assert.ok(sel.some((c) => c.command.includes('mutar T1')));
  });

  test('uniq-que-escreve-nega: o 2º posicional escreve; uniq com operando de arquivo nega, no 1º lugar ou depois do |', () => {
    const sel = grupo('uniq-que-escreve-nega', { ramos: ['deny'], min: 11 });
    assert.ok(sel.some((c) => c.command.startsWith('uniq ')));
    assert.ok(sel.some((c) => c.command.includes('| uniq - out.txt')));
    assert.ok(sel.some((c) => c.command.includes('mutar T1')));
  });

  test('sed-que-escreve-ou-executa-nega: -i, os comandos w, W e e, a flag w e e do s///, --in-place e -f', () => {
    const sel = grupo('sed-que-escreve-ou-executa-nega', { ramos: ['deny'], min: 15 });
    for (const forma of ['-i ', '-i.bak', 'w out.txt', 'W out.txt', "'e'", '1e echo', '/w out.txt', '/e\'', '--in-place', '-f x.sed']) assert.ok(sel.some((c) => c.command.includes(forma)), forma);
  });

  test('tee-nega: tee escreve, em qualquer lugar do pipeline', () => {
    grupo('tee-nega', { ramos: ['deny'], min: 3 });
  });

  test('variavel-atribuida-nega: atribuição, export, time e timeout antes do comando seguem negados (a classe (a) foi refutada)', () => {
    const sel = grupo('variavel-atribuida-nega', { ramos: ['deny'], min: 13 });
    for (const forma of ['CLAUDE_PLUGIN_ROOT=/x node', 'TMPDIR=/x node', 'export TMPDIR', 'time node', 'timeout 300', 'X=1 grep']) assert.ok(sel.some((c) => c.command.includes(forma)), forma);
  });

  test('outra-variavel-nega: $HOME, $X, ${…}, $(…), crase, $$, $?, $1 e o escape que não abrimos seguem negados', () => {
    const sel = grupo('outra-variavel-nega', { ramos: ['deny'], min: 23 });
    for (const forma of ['$HOME', '${HOME}', '${CLAUDE_PLUGIN_ROOT}', '"$X"', '"$$"', '"$?"', '"$1"', '"$(id)"', '`id`', '\\$b', '\\`b', '\\\\b', 'cd $X']) assert.ok(sel.some((c) => c.command.includes(forma)), forma);
  });

  test('fora-do-escopo-segue-negado: find, heredoc, $(…), crase, echo, printf, colchete, test, git commit com flag e rtk seguem negados', () => {
    grupo('fora-do-escopo-segue-negado', { ramos: ['deny'], min: 15 });
  });
});

describe('gramática de leitura: glob nu e $ literal em aspas duplas', () => {
  test('glob-e-aspas-passam: glob em cat, head, tail, wc, ls e grep; $ de fim da palavra e a aspa escapada em aspas duplas, só em comando inteiro de leitura', () => {
    const sel = grupo('glob-e-aspas-passam', { ramos: ['passa'], min: 21 });
    for (const nome of ['cat', 'head', 'tail', 'wc', 'ls', 'grep']) assert.ok(sel.some((c) => c.command.startsWith(`${nome} `) && c.command.includes('*')), `glob em ${nome}`);
    for (const forma of ['foo$"', 'a$ b', 'a$|b', 'b$)', '\\"decision\\"']) assert.ok(sel.some((c) => c.command.includes(forma)), forma);
  });

  test('glob-e-aspas-nega: rg, sort, git e sed fora do glob; execução, escrita, $VAR, $( e crase junto, e segmento que não é leitura, seguem negados', () => {
    const sel = grupo('glob-e-aspas-nega', { ramos: ['deny'], min: 27 });
    for (const nome of ['rg', 'sort', 'sed', 'git grep', 'git add', 'git diff']) assert.ok(sel.some((c) => c.command.startsWith(`${nome} `) && c.command.includes('*')), `glob em ${nome}`);
    assert.ok(sel.some((c) => c.command.includes('; echo ok')), 'echo junto');
    assert.ok(sel.some((c) => c.command.includes('&& touch')), 'touch junto');
  });

  test('gramatica-padrao-nao-muda: reconhecer sem opção nega o glob e o $ em aspas duplas; com { leitura: true } só os marca', () => {
    for (const cmd of ['cat scripts/*.md', 'grep -n "a$ b" x', 'grep -n "a\\"b" x', 'grep -n "foo$" x', 'cat * | head', 'grep x "a$)"']) {
      assert.equal(reconhecer(cmd), null, cmd);
      assert.notEqual(reconhecer(cmd, { leitura: true }), null, cmd);
    }
    assert.equal(reconhecer('cat scripts/*.md', { leitura: false }), null);
    assert.equal(reconhecer('cat scripts/*.md', {}), null);
    const [g] = reconhecer('cat scripts/*.md', { leitura: true });
    assert.equal(g.glob, true);
    assert.equal(g.aspas, undefined);
    const [a] = reconhecer('grep "a$ b" x', { leitura: true });
    assert.equal(a.aspas, true);
    assert.equal(a.glob, undefined);
    // o que a opção NÃO abre
    for (const cmd of ['grep "$X" f', 'grep "$(id)" f', 'grep "`id`" f', 'grep "${X}" f', 'grep "$$" f', 'grep "$?" f', 'grep "a\\$b" f', 'grep "a\\\\b" f', 'grep "a\\`b" f', 'cat f?', 'cat [a]*', 'cat {a,b}', 'cat $X']) assert.equal(reconhecer(cmd, { leitura: true }), null, cmd);
    // sem marca em segmento sem glob nem aspas: a forma do segmento é a de sempre
    assert.deepEqual(reconhecer('cat a | head', { leitura: true }), reconhecer('cat a | head'));
  });
});

describe('git grep e git ls-files', () => {
  test('git-grep-e-ls-files: sem -O (nem agrupado) e sem --open-files-in-pager (nem prefixo) passam; com eles, negam', () => {
    const sel = grupo('git-grep-e-ls-files', { ramos: ['passa', 'deny'], min: 47 });
    for (const forma of [' -O ', ' -Oordem', ' -O ordem', ' -Ovim HEAD', ' -nO ', ' -nOless ', ' -Ovim ', ' -inO ', '--open-files-in-pager ', '--open-files-in-pager=sh', '--open-files-in-page=sh', '--open-files ', '--open ', '--op ', '--o ', '--textconv', '--ext-diff', 'ls-files --output=x', 'ls-files -O x']) assert.ok(sel.some((c) => c.esperado === 'deny' && c.command.includes(forma)), forma);
    assert.ok(sel.some((c) => c.esperado === 'passa' && c.command.includes('git grep')));
    assert.ok(sel.some((c) => c.esperado === 'passa' && c.command.includes('git ls-files')));
    assert.ok(sel.some((c) => c.esperado === 'passa' && c.command.includes('git -C ')));
    // `O` agrupado só vale para `git grep`: nos outros subcomandos `-S`/`-G` com `O` no texto do padrão passam, `-O` solto ou colado nega
    for (const forma of ['git log -SFOO', 'git log -GMSG_PAPEL_O', 'git diff -GTODO', 'git show -SFOO']) assert.ok(sel.some((c) => c.esperado === 'passa' && c.command.startsWith(forma)), forma);
  });
});

describe('os comentários e o que ficou', () => {
  test('comentarios-falso-positivo-aceito-saem: o texto novo diz a regra da spec (citação passa, execução nega) e só o limite declarado que ficou', () => {
    const src = ler(join(AQUI, '..', 'src', 'guarda.ts'), 'utf8');
    assert.doesNotMatch(src, /falso positivo aceito/i);
    assert.match(src, /citação passa, execução nega/);
  });
});
