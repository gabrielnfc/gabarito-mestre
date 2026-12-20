/**
 * Lista fechada por papel (GM-27 T1, REQ-SEG-1): o hook real (`dist/guarda.js`) em repo git temporário, um caso do corpus por vez.
 * Corpus: `hooks/test/corpus/guarda-comandos.jsonl` (campos `nome`, `tool`, `command`, `papel`, `cwd`, `esperado` = deny|passa|ask; `{R}` é o repo,
 * `{WT}` e `{WT2}` as worktrees das tasks T1 e T2). Cada teste nomeado abaixo roda o grupo de casos que o plano cita, e a mutação que o enfraquece cai.
 *
 * MUTAÇÕES PRESCRITAS: `test/mutacoes/gm27-t1.json` (T1a a T1o).
 */
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { montar, rodar } from './_adaptador-helpers.mjs';
import { ESPEC_DO_CLI } from '../scripts/loop.mjs';
import { segmentar, pipelinesDe } from '../dist/aneis.js';
import { comandoDeEstado } from '../dist/guarda.js';

const AQUI = dirname(fileURLToPath(import.meta.url));
const CORPUS = join(AQUI, '..', '..', 'hooks', 'test', 'corpus');
const linhas = (arq) => readFileSync(join(CORPUS, arq), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const casos = linhas('guarda-comandos.jsonl');

const PAPEIS = {
  spike: { agent_id: 'a1', agent_type: 'gabarito-mestre:gabarito-spike' },
  sombra: { agent_id: 'a1', agent_type: 'gabarito-mestre:gabarito-sombra' },
  impl: { agent_id: 'a1', agent_type: 'gabarito-mestre:gabarito-implementador' },
  rev: { agent_id: 'a1', agent_type: 'gabarito-mestre:gabarito-revisor' },
  'semprefixo-impl': { agent_id: 'a1', agent_type: 'gabarito-implementador' },
  'semprefixo-rev': { agent_id: 'a1', agent_type: 'gabarito-revisor' },
  vazio: { agent_id: 'a1', agent_type: '' },
  ausente: { agent_id: 'a1' },
  caixa: { agent_id: 'a1', agent_type: 'Gabarito-Mestre:Gabarito-Revisor' },
  'outro-plugin': { agent_id: 'a1', agent_type: 'outro:gabarito-revisor' },
  orq: {},
};
const DENY_DA_GUARDA = /fora da lista do papel|registro da conversa|só pelo orquestrador|abrir outro claude/;

let repo;
let WT;
let WT2;
const resultados = new Map();
const sub = (cwd) => ({ cwd, ...PAPEIS.spike });

before(() => {
  repo = montar();
  WT = join(repo, '.harness', 'worktrees', 'T1');
  WT2 = join(repo, '.harness', 'worktrees', 'T2');
  mkdirSync(WT, { recursive: true });
  mkdirSync(join(WT, 'plugins', 'x'), { recursive: true });
  mkdirSync(WT2, { recursive: true });
});

const subst = (s) => s.replaceAll('{WT2}', WT2).replaceAll('{WT}', WT).replaceAll('{R}', repo);
function rodarCaso(c) {
  if (!resultados.has(c.nome)) {
    const extra = { ...PAPEIS[c.papel], cwd: subst(c.cwd) };
    resultados.set(c.nome, rodar(repo, c.tool, { command: subst(c.command) }, extra));
  }
  return resultados.get(c.nome);
}
function confere(c) {
  const r = rodarCaso(c);
  const ctx = `${c.nome} [${c.papel}] ${JSON.stringify(c.command).slice(0, 140)} => ${r.decisao} ${r.motivo.slice(0, 120)}`;
  if (c.esperado === 'deny') {
    assert.equal(r.decisao, 'deny', ctx);
    assert.match(r.motivo, DENY_DA_GUARDA, ctx);
  } else if (c.esperado === 'ask') {
    assert.equal(r.decisao, 'ask', ctx);
    assert.match(r.motivo, /retomar/, ctx);
  } else {
    assert.doesNotMatch(r.motivo, DENY_DA_GUARDA, ctx);
    assert.notEqual(r.decisao, 'deny', ctx);
  }
}
/** Roda todos os casos cujo nome começa por um dos prefixos; o grupo não pode estar vazio, e cada ramo (deny e passa) é exercido quando `ramos` o pede. */
function grupo(prefixos, { ramos = [] } = {}) {
  const sel = casos.filter((c) => prefixos.some((p) => c.nome.startsWith(p)));
  assert.ok(sel.length > 0, `grupo vazio: ${prefixos}`);
  for (const r of ramos) assert.ok(sel.some((c) => c.esperado === r), `o grupo ${prefixos} não tem caso ${r}`);
  for (const c of sel) confere(c);
  return sel;
}

describe('corpus da lista fechada (dist/guarda.js real)', () => {
  test('corpus-meta: nomes únicos, campos e os 3 vereditos', () => {
    assert.equal(new Set(casos.map((c) => c.nome)).size, casos.length);
    assert.ok(casos.length >= 380, `corpus com ${casos.length} casos`);
    for (const c of casos) {
      assert.ok(['Bash', 'Monitor'].includes(c.tool), c.nome);
      assert.ok(Object.hasOwn(PAPEIS, c.papel), c.nome);
      assert.ok(['deny', 'passa', 'ask'].includes(c.esperado), c.nome);
    }
    for (const v of ['deny', 'passa', 'ask']) assert.ok(casos.some((c) => c.esperado === v), v);
    assert.ok(casos.some((c) => c.tool === 'Monitor'));
  });

  test('piso-da-272: cada forma que a 2.7.2 nega segue negada, a subagent, com o motivo do piso', () => {
    const sel = grupo(['piso-', 'q1-piso-'], { ramos: ['deny'] });
    for (const c of sel) assert.match(rodarCaso(c).motivo, /registro da conversa|só pelo orquestrador|fora da lista/, c.nome);
  });

  test('citacao-so-nas-3-formas: cada forma passa isolada e cada uma, com | bash, $(…), > x.sh, segundo plano e interpretador, é negada', () => {
    const sel = grupo(['cita-'], { ramos: ['deny', 'passa'] });
    assert.deepEqual(sel.filter((c) => c.esperado === 'passa').map((c) => c.nome), ['cita-commit', 'cita-ls-quebra', 'cita-grep', 'cita-rg']);
    // o que cita o comando de estado e não é uma das 3 formas, inteira e sem nada a mais, cai no PISO (mesma mensagem da 2.7.2), não na lista
    for (const c of sel.filter((x) => x.esperado === 'deny')) assert.match(rodarCaso(c).motivo, /registro da conversa/, c.nome);
    for (const forma of ['commit', 'ls', 'grep']) for (const veto of ['pipe-bash', 'pipe-tee', 'subst', 'redireciona']) assert.ok(sel.some((c) => c.nome === `cita-${forma}-${veto}`), `${forma} ${veto}`);
  });

  test('leitura-por-item: cada item da lista passa, com 2 arquivos no mesmo comando', () => {
    const sel = grupo(['leitura-'], { ramos: ['passa'] });
    for (const item of ['git-add', 'git-diff', 'git-log', 'git-show', 'git-grep', 'git-status', 'git-commit', 'node-check', 'cat', 'head', 'tail', 'wc', 'nl', 'ls', 'diff', 'cmp', 'grep', 'rg', 'sed-faixa']) assert.ok(sel.some((c) => c.nome === `leitura-${item}`), item);
  });

  test('fora-da-leitura-por-item: o resto do git, echo, printf, tee, cp, mv, xargs, shell e prefixos são execução', () => {
    const sel = grupo(['fora-', 'veto-'], { ramos: ['deny'] });
    for (const item of ['git-rebase', 'git-bisect', 'git-submodule', 'git-difftool', 'echo', 'printf', 'tee', 'cp', 'mv', 'xargs', 'sh', 'bash-c', 'nice', 'env', 'atribuicao']) assert.ok(sel.some((c) => c.nome === `fora-${item}`), item);
  });

  test('leitura-nao-vence-o-piso: a leitura que cita o comando de estado segue negada', () => {
    for (const nome of ['q1-piso-grep-pipe', 'q1-piso-git-c-commit', 'piso-fila-resolver', 'cita-commit-com-c']) confere(casos.find((c) => c.nome === nome));
    const r = rodarCaso(casos.find((c) => c.nome === 'q1-piso-grep-pipe'));
    assert.equal(r.decisao, 'deny');
  });

  test('leitura-pelo-pipeline: os 22 casos da decisão q1 (e o custo aceito)', () => {
    const sel = grupo(['q1-'], { ramos: ['deny', 'passa'] });
    assert.equal(sel.length, 23);
  });

  test('leitura-pelo-comando-inteiro: um caso por item da regra 4 (redireciona, substituição, grupo, laço, aspas abertas, heredoc)', () => {
    const sel = grupo(['alcance-'], { ramos: ['deny', 'passa'] });
    for (const item of ['redireciona-arquivo-gt-gt', 'redireciona-ampersand-gt', 'redireciona-gt-ampersand', 'substituicao-em-aspas', 'crase', 'process-subst', 'grupo-chaves', 'laco', 'aspas-abertas', 'heredoc-shell', 'citacao-dentro-de-substituicao']) assert.ok(sel.some((c) => c.nome === `alcance-${item}` && c.esperado === 'deny'), item);
  });

  test('git-c-so-literal-e-uma-vez: -C literal passa; -c, duas vezes, glob, crase, variável e opção global seguem fora', () => {
    for (const nome of ['q1-git-c-add', 'q1-git-c-commit', 'q1-git-c-diff-head', 'veto-git-c-minusculo', 'veto-git-c-duas-vezes', 'veto-git-c-glob', 'veto-git-c-crase', 'veto-git-c-opcao', 'q1-git-c-opcao-c', 'q1-git-c-variavel', 'veto-git-config-env', 'veto-git-dir', 'veto-git-work-tree']) confere(casos.find((c) => c.nome === nome));
  });

  test('execucao-por-forma: absoluto, cd, bash -c, nice, xargs, continuação de linha e as outras formas, 3 papéis', () => {
    const sel = grupo(['exec-'], { ramos: ['deny'] });
    for (const forma of ['absoluto', 'cd', 'bash-c', 'nice', 'xargs', 'continuacao', 'direto', 'flag-antes', 'vazio', 'desconhecido']) {
      for (const sufixo of ['', '-impl', '-rev']) assert.ok(sel.some((c) => c.nome === `exec-${forma}${sufixo}`), `${forma}${sufixo}`);
    }
  });

  test('script-de-host-negado: os scripts que só o host roda não têm subcomando de papel nenhum', () => {
    for (const nome of ['painel-medir', 'stop-loop', 'uso-subagent', 'cartao-sessao']) for (const s of ['', '-impl', '-rev']) confere(casos.find((c) => c.nome === `exec-${nome}${s}`));
  });

  test('registrar-da-sombra-negado: a todo papel, com e sem subcomando', () => {
    for (const s of ['', '-impl', '-rev']) confere(casos.find((c) => c.nome === `exec-sombra-registrar${s}`));
    confere(casos.find((c) => c.nome === 'exec-sombra-perguntar'));
    confere(casos.find((c) => c.nome === 'exec-sombra-sem-subcomando'));
  });

  test('exportar-negado: aprendizados --exportar a subagent; sem a flag passa', () => {
    confere(casos.find((c) => c.nome === 'exec-exportar'));
    confere(casos.find((c) => c.nome === 'exec-exportar-igual'));
    confere(casos.find((c) => c.nome === 'consulta-aprendizados-spike'));
    confere(casos.find((c) => c.nome === 'orq-exportar'));
  });

  test('papel-revisor-com-prefixo e papel-implementador-com-prefixo: só o nome com o prefixo do plugin', () => {
    grupo(['papel-revisor-com-prefixo', 'papel-implementador-com-prefixo', 'papel-implementador-nao-mutar', 'papel-revisor-nao-mutacoes'], { ramos: ['deny', 'passa'] });
  });

  test('papel-sem-prefixo-so-le e papel-estranho-so-le: sem prefixo, outro plugin, vazio, ausente, outra caixa e outro papel só consultam', () => {
    const sel = grupo(['papel-estranho-so-le-'], { ramos: ['deny'] });
    for (const p of ['semprefixo-impl', 'semprefixo-rev', 'vazio', 'ausente', 'caixa', 'outro-plugin', 'spike', 'sombra']) {
      assert.ok(sel.some((c) => c.nome === `papel-estranho-so-le-mutar-${p}`), p);
      assert.ok(sel.some((c) => c.nome === `papel-estranho-so-le-mutacoes-${p}`), p);
    }
    grupo(['consulta-'], { ramos: ['passa'] });
  });

  test('mutacoes-so-na-propria-worktree: checkout principal, worktree de outra task, cd que não resolve e task de outra worktree são negados', () => {
    grupo(['mutacoes-', 'papel-implementador-'], { ramos: ['deny', 'passa'] });
  });

  test('mutacoes-por-papel-e-forma: só o implementador, na própria worktree, passa (direto, absoluto, cd, Monitor); bash -c, env e pipe não', () => {
    const sel = grupo(['mutacoes-', 'mutar-', 'papel-'], { ramos: ['deny', 'passa'] });
    assert.ok(sel.some((c) => c.nome === 'papel-implementador-cd-literal' && c.esperado === 'passa'));
    assert.ok(sel.some((c) => c.nome === 'papel-implementador-monitor' && c.tool === 'Monitor'));
  });

  test('abrir-claude-para-retomar: deny a subagent (todas as formas), ask ao orquestrador; outra coisa do claude segue', () => {
    const sel = grupo(['claude-', 'orq-claude-'], { ramos: ['deny', 'passa', 'ask'] });
    assert.equal(sel.filter((c) => c.esperado === 'ask').length, 2);
  });

  test('mensagem-da-lista-orienta: o que fazer (consulta, o dono do comando, `node --test` para a cópia do CLI) e a que papel cada coisa cabe', () => {
    const r = rodarCaso(casos.find((c) => c.nome === 'exec-flag-antes'));
    assert.equal(r.decisao, 'deny');
    for (const trecho of [/subagent só lê/, /`mutar` é do revisor/, /`mutacoes` do implementador/, /própria worktree/, /orquestrador/, /node --test/]) assert.match(r.motivo, trecho);
    assert.doesNotMatch(r.motivo, new RegExp(repo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'a mensagem não cita o caminho do repo');
  });

  test('comando-novo-nasce-negado: subcomando que o CLI não tem, vazio e flag antes', () => {
    confere(casos.find((c) => c.nome === 'comando-novo-loop'));
    for (const n of ['desconhecido', 'vazio', 'flag-antes']) confere(casos.find((c) => c.nome === `exec-${n}`));
  });

  test('acima-do-teto-conservador: acima de 64 KB com o nome de um script coberto ⇒ negado pela lista; sem o nome, só a regra geral do teto nega', () => {
    grupo(['piso-acima-do-teto'], { ramos: ['deny'] });
    const grande = `${`${'a'.repeat(100)}\n`.repeat(700)}echo ok`;
    const r = rodar(repo, 'Bash', { command: grande }, { ...PAPEIS.spike, cwd: repo });
    assert.equal(r.decisao, 'deny');
    assert.match(r.motivo, /acima de 64 KB/);
    assert.doesNotMatch(r.motivo, DENY_DA_GUARDA);
  });

  test('orquestrador-nada-muda: o mesmo comando, sem agent_id, não leva a mensagem da lista', () => {
    grupo(['orq-'], { ramos: ['passa', 'ask'] });
  });
});

describe('lista fechada por papel × comando do CLI × ferramenta', () => {
  const SUBS_ESPEC = Object.keys(ESPEC_DO_CLI);
  const COMANDOS = [...new Set([...SUBS_ESPEC, 'mutar', 'mutacoes', 'inventado'])];
  // o que cada papel pode: consulta para todos; mutar do revisor; mutacoes do implementador
  const pode = (papel, cmd, resto) => {
    if (cmd === 'aprendizados') return true;
    if (cmd === 'fila' || cmd === 'vaga') return resto.startsWith('listar');
    if (cmd === 'mutar') return papel === 'rev';
    if (cmd === 'mutacoes') return papel === 'impl';
    return false;
  };

  test('lista-fechada-por-papel: cada comando de ESPEC_DO_CLI (e mutar, mutacoes, um inventado) × cada papel × Bash e Monitor', () => {
    assert.ok(SUBS_ESPEC.length >= 20);
    for (const tool of ['Bash', 'Monitor']) {
      for (const papel of tool === 'Monitor' ? ['spike', 'impl', 'rev'] : ['spike', 'sombra', 'impl', 'rev', 'semprefixo-impl', 'semprefixo-rev', 'vazio', 'ausente', 'caixa', 'outro-plugin']) {
        for (const cmd of COMANDOS) {
          for (const resto of cmd === 'fila' || cmd === 'vaga' ? ['listar', 'resolver s:1'] : cmd === 'mutacoes' ? ['T1'] : ['T1']) {
            const command = `node scripts/loop.mjs ${cmd} ${resto}`;
            const r = rodar(repo, tool, { command }, { ...PAPEIS[papel], cwd: WT });
            const ctx = `${tool} ${papel} ${command}`;
            if (pode(papel, cmd, resto)) {
              assert.doesNotMatch(r.motivo, DENY_DA_GUARDA, ctx);
              assert.notEqual(r.decisao, 'deny', ctx);
            } else {
              assert.equal(r.decisao, 'deny', ctx);
              assert.match(r.motivo, DENY_DA_GUARDA, ctx);
            }
          }
        }
      }
    }
  });
});

describe('segmentar e pipelinesDe', () => {
  test('segmentar-igual: a saída de segmentar para todo o corpus da guarda é a de antes da T1', () => {
    const cmds = [];
    for (const f of ['guarda-bash', 'guarda-mcp', 'guarda-caminho', 'guarda-integridade']) for (const l of linhas(`${f}.jsonl`)) if (typeof l.input?.command === 'string') cmds.push(l.input.command);
    assert.equal(cmds.length, 389);
    const sha = createHash('sha256').update(JSON.stringify(cmds.map((c) => segmentar(c)))).digest('hex');
    assert.equal(sha, '60099db4b75c9feee7a6aefe01b20470d9e1fbee68942a47a51c8c9bbb21ed6d');
  });

  test('pipelinesDe separa por | e |&, e fecha o pipeline em &&, ||, ;, & e quebra de linha', () => {
    const e = pipelinesDe('a x | b y |& c z && d || e ; f & g\nh');
    assert.deepEqual(e.pipelines.map((p) => p.segs.map((s) => s.palavras[0])), [['a', 'b', 'c'], ['d'], ['e'], ['f'], ['g'], ['h']]);
    assert.deepEqual(e.pipelines.flatMap((p) => p.segs.map((s) => s.sep)), ['|', '|&', '&&', '||', ';', '&', '\n', 'fim']);
    assert.equal(e.inteiro, false);
  });

  test('pipelinesDe: redireciona para arquivo (>, >>, >& x, &> x), mas não 2>&1 nem /dev/null', () => {
    const sim = ['cat x > y', 'cat x >> y', 'cat x >& y', 'cat x &> y', 'cat x 2> y'];
    for (const c of sim) assert.equal(pipelinesDe(c).pipelines[0].redirArquivo, true, c);
    const nao = ['cat x 2>&1', 'cat x 2>/dev/null', 'cat x > /dev/null', 'cat x >&2'];
    for (const c of nao) assert.equal(pipelinesDe(c).pipelines[0].redirArquivo, false, c);
    assert.equal(pipelinesDe('cat x &> y').pipelines.length, 1);
    assert.equal(pipelinesDe('cat x &> y && wc -l y').pipelines.length, 2);
  });

  test('pipelinesDe: grupo, subshell, crase, $( ), heredoc, aspas abertas e acima do teto são o comando inteiro; o resto separa', () => {
    for (const c of ['(cat x) | y', 'cat `x`', 'cat $(x)', 'cat <<E\nx\nE', 'cat "x', 'f() { x; }', 'diff <(x) y']) assert.equal(pipelinesDe(c).inteiro, true, c);
    assert.equal(pipelinesDe('cat "x').aspasAbertas, true);
    assert.equal(pipelinesDe('cat "x"').aspasAbertas, false);
    assert.equal(pipelinesDe('a'.repeat(70000)).inteiro, true);
    assert.equal(pipelinesDe('cat x | y && z').inteiro, false);
    assert.deepEqual(pipelinesDe('cat "$(x)" "`y`"').extras, ['x', 'y']);
  });

  test('comandoDeEstado segue como na 2.7.2 (o piso não mudou)', () => {
    for (const c of ['node scripts/loop.mjs decidido', 'node scripts/loop.mjs fila resolver', 'ls scripts/loop.mjs\nfila=1', 'git commit -m "loop.mjs vaga x"']) assert.equal(comandoDeEstado(c), true, c);
    for (const c of ['node scripts/loop.mjs proxima', 'node scripts/loop.mjs fila listar', 'node scripts/fumaca-loop.mjs decidido']) assert.equal(comandoDeEstado(c), false, c);
  });
});

void sub;
