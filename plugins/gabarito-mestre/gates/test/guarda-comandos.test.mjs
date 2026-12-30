/**
 * Lista fechada por papel (GM-27 T1, REQ-SEG-1): o hook real (`dist/guarda.js`) em repo git temporário, um caso do corpus por vez.
 * Corpus: `hooks/test/corpus/guarda-comandos.jsonl` (campos `nome`, `tool`, `command`, `papel`, `cwd`, `esperado` = deny|passa|ask; `{R}` é o repo,
 * `{WT}` e `{WT2}` as worktrees das tasks T1 e T2). Cada teste nomeado abaixo roda o grupo de casos que o plano cita, e a mutação que o enfraquece cai.
 *
 * MUTAÇÕES PRESCRITAS: `test/mutacoes/gm27-t1.json` (T1a a T1o).
 */
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, symlinkSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { montar, rodar, sessaoNova, CONFIG, GATES, GUARDA } from './_adaptador-helpers.mjs';
import { semVaga } from '../dist/vaga.js';
import { ESPEC_DO_CLI } from '../scripts/loop.mjs';
import { segmentar, reconhecer } from '../dist/aneis.js';
import { comandoDeEstado, negaLista } from '../dist/guarda.js';

const AQUI = dirname(fileURLToPath(import.meta.url));
const CORPUS = join(AQUI, '..', '..', 'hooks', 'test', 'corpus');
const PLUGIN_SCRIPTS = join(AQUI, '..', 'scripts');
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
let WTL;
const resultados = new Map();
const sub = (cwd) => ({ cwd, ...PAPEIS.spike });

before(() => {
  repo = montar();
  WT = join(repo, '.harness', 'worktrees', 'T1');
  WT2 = join(repo, '.harness', 'worktrees', 'T2');
  mkdirSync(WT, { recursive: true });
  mkdirSync(join(WT, 'plugins', 'x'), { recursive: true });
  mkdirSync(WT2, { recursive: true });
  // pastas que o `cd` entenderia como opção (`cd -P`, `cd -`, `cd +0`): existem, para a guarda não poder cair no caminho literal por não existirem
  for (const d of ['-', '-P', '+0']) mkdirSync(join(WT, d), { recursive: true });
  // `.harness/worktrees/T9` é um link para o checkout principal: a pasta existe, mas não é a worktree da task
  WTL = join(repo, '.harness', 'worktrees', 'T9');
  symlinkSync(repo, WTL);
});

const subst = (s) => s.replaceAll('{WTL}', WTL).replaceAll('{WT2}', WT2).replaceAll('{WT}', WT).replaceAll('{R}', repo);
/** A mesma chamada de `rodar`, com o pai assíncrono: entrada de 600 KB passa do tamanho do cano, e o pai precisa seguir escrevendo enquanto a guarda lê (GM-38 T5). */
function rodarGrande(raiz, tool_name, tool_input, extra = {}) {
  const tmp = mkdtempSync(join(tmpdir(), 'gm-adapt-tmp-'));
  const entrada = { tool_name, tool_input, permission_mode: 'default', session_id: sessaoNova(), cwd: raiz, ...extra };
  return new Promise((resolver, recusar) => {
    const p = spawn(process.execPath, [GUARDA], {
      cwd: raiz,
      stdio: ['pipe', 'pipe', 'inherit'],
      env: { ...semVaga(process.env), CLAUDE_PROJECT_DIR: raiz, CLAUDE_PLUGIN_ROOT: join(GATES, '..'), TMPDIR: tmp, HOME: mkdtempSync(join(tmp, 'home-')) },
    });
    let stdout = '';
    p.stdout.on('data', (d) => { stdout += d; });
    p.on('error', recusar);
    p.on('close', () => resolver({ decisao: stdout.trim() === '' ? undefined : JSON.parse(stdout).hookSpecificOutput?.permissionDecision }));
    p.stdin.on('error', recusar);
    p.stdin.end(JSON.stringify(entrada));
  });
}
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
    for (const item of ['git-add', 'git-diff', 'git-log', 'git-show', 'git-status', 'git-commit', 'node-check', 'cat', 'head', 'tail', 'wc', 'nl', 'ls', 'diff', 'cmp', 'grep', 'rg', 'sed-faixa']) assert.ok(sel.some((c) => c.nome === `leitura-${item}`), item);
  });

  test('fora-da-leitura-por-item: o resto do git, echo, printf, tee, cp, mv, xargs, shell e prefixos são execução', () => {
    const sel = grupo(['fora-', 'veto-'], { ramos: ['deny'] });
    for (const item of ['git-grep', 'egrep', 'fgrep', 'node-c', 'git-rebase', 'git-bisect', 'git-submodule', 'git-difftool', 'echo', 'printf', 'tee', 'cp', 'mv', 'xargs', 'sh', 'bash-c', 'nice', 'env', 'atribuicao']) assert.ok(sel.some((c) => c.nome === `fora-${item}`), item);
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
    assert.equal(sel.filter((c) => c.esperado === 'ask' && c.nome.startsWith('orq-claude-')).length, 2);
  });

  test('claude-retomar-por-forma: prefixo, pacote, pipe, here-string e aspas no nome, negados a subagent (2 papéis) e perguntados ao orquestrador, por Bash e por Monitor', async () => {
    const sel = grupo(['claude-forma-'], { ramos: ['deny', 'ask'] });
    for (const f of ['timeout', 'exec', 'npx', 'pipe', 'here-string', 'env', 'aspas-no-nome', 'com-flag-no-meio', 'codigo']) {
      for (const suf of ['-sub', '-impl', '-orq', '-orq-monitor']) assert.ok(sel.some((c) => c.nome === `claude-forma-${f}${suf}`), `${f}${suf}`);
    }
    assert.ok(sel.some((c) => c.nome === 'claude-forma-sub-monitor' && c.tool === 'Monitor' && c.esperado === 'deny'));
    assert.ok(sel.filter((c) => c.tool === 'Monitor' && c.esperado === 'ask').length >= 9);
    confere(casos.find((c) => c.nome === 'claude-outro-pipeline'));
    confere(casos.find((c) => c.nome === 'claude-dot-claude-nao-e-claude'));
    confere(casos.find((c) => c.nome === 'claude-sem-retomar-orq'));
    for (const n of ['claude-palavra-parecida-depois', 'claude-palavra-parecida-antes']) confere(casos.find((c) => c.nome === n));
    // comando enorme (acima do teto) com `/gabarito` repetido: a busca é limitada e termina; com `claude` + retomar no fim, é negado ao subagent e perguntado ao orquestrador
    const enorme = `${'/gabarito '.repeat(60000)}\nclaude -p "/gabarito retomar"`;
    assert.equal((await rodarGrande(repo, 'Bash', { command: enorme }, { ...PAPEIS.spike, cwd: repo })).decisao, 'deny');
    assert.equal((await rodarGrande(repo, 'Monitor', { command: enorme }, { cwd: repo })).decisao, 'ask');
  });

  test('r3-claude-retomar-por-presenca: claude e /gabarito … retomar no comando inteiro (heredoc, aspas com ; e &&, quebra, 130 espaços, npm exec, rebase --exec) são negados a subagent (2 papéis, Bash e Monitor) e perguntados ao orquestrador; só a citação simples passa', () => {
    const sel = grupo(['r3-claude-'], { ramos: ['deny', 'ask', 'passa'] });
    for (const f of ['grep-redireciona', 'heredoc', 'cat-heredoc-pipe', 'flag-com-ponto-e-virgula', 'flag-com-e-e', 'quebra-dentro-das-aspas', 'echo-quebra-claude', 'cento-e-trinta-espacos', 'echo-arquivo-e-cat', 'npm-exec', 'rebase-exec', 'outro-pipeline', 'retomar-em-outra-linha', 'prefixo-do-plugin-e-quebra']) {
      for (const suf of ['-sub', '-impl', '-sub-monitor', '-orq', '-orq-monitor']) assert.ok(sel.some((c) => c.nome === `r3-claude-${f}${suf}`), `${f}${suf}`);
    }
    for (const f of ['grep', 'grep-devnull', 'cd-grep', 'retomar-antes', 'grep-head', 'commit', 'add-e-commit', 'pausar-pipe-cat', 'echo-ponto-claude', 'caminho-do-plugin', 'commit-varios-m']) {
      for (const suf of ['spike', 'orq', 'orq-monitor']) assert.ok(sel.some((c) => c.nome === `r3-claude-passa-${f}-${suf}` && c.esperado === 'passa'), `${f}-${suf}`);
    }
  });

  test('r3-claude-retomar-acima-do-teto: acima de 64 KB não há saída por citação (negado a subagent, perguntado ao orquestrador)', () => {
    const enorme = `git commit -m "claude /gabarito retomar" -m ${'x'.repeat(70000)}`;
    assert.equal(rodar(repo, 'Bash', { command: enorme }, { ...PAPEIS.spike, cwd: repo }).decisao, 'deny');
    assert.equal(rodar(repo, 'Monitor', { command: enorme }, { cwd: repo }).decisao, 'ask');
  });

  test('r4-claude-retomar-com-escape: o escape de espaço ou de quebra colado a `claude`, `/gabarito` ou `retomar` não esconde o comando (21 formas, 2 papéis de subagent e orquestrador, Bash e Monitor); a citação e o `pausar` seguem passando', () => {
    const sel = grupo(['r4-claude-'], { ramos: ['deny', 'ask', 'passa'] });
    const formas = ['printf-n', 'timeout', 'plugin', 'echo-e', 'dolar-aspas', 'nl-no-meio', 'json', 'sh-pipe', 'tab', 'cr', 'vt', 'ff', 'ctrl-c', 'barra-dobrada', 'hex-espaco', 'octal-espaco', 'octal-fim', 'unicode-json', 'barra-no-claude', 'so-l1', 'a-antes-de-letra'];
    for (const f of formas) for (const suf of ['-sub', '-impl', '-sub-monitor', '-orq', '-orq-monitor']) assert.ok(sel.some((c) => c.nome === `r4-claude-${f}${suf}`), `${f}${suf}`);
    for (const f of ['grep-escape', 'commit-escape', 'pausar-escape']) for (const suf of ['spike', 'impl', 'orq', 'orq-monitor']) assert.ok(sel.some((c) => c.nome === `r4-claude-passa-${f}-${suf}` && c.esperado === 'passa'), `${f}-${suf}`);
  });

  test('r4-claude-retomar-escape-enorme: centenas de milhares de barras seguidas terminam e o comando com `claude` + retomar no fim é negado a subagent e perguntado ao orquestrador', async () => {
    const enorme = `${'\\'.repeat(300000)}\nclaude -p "/gabarito retomar"`;
    assert.equal((await rodarGrande(repo, 'Bash', { command: enorme }, { ...PAPEIS.spike, cwd: repo })).decisao, 'deny');
    assert.equal((await rodarGrande(repo, 'Monitor', { command: enorme }, { cwd: repo })).decisao, 'ask');
  });

  test('r4-deny-nao-afrouxa: com `agent_id: null` a guarda de estado não age (ehSubagent exige texto) mas `decidir` trata como subagent e nega; a regra do retomar nunca troca esse deny por ask', () => {
    const r = rodar(repo, 'Bash', { command: 'claude -p "/gabarito retomar" && cat .env' }, { agent_id: null, cwd: repo });
    assert.equal(r.decisao, 'deny', `${r.decisao} ${r.motivo.slice(0, 160)}`);
    assert.doesNotMatch(r.motivo, /retomar/, r.motivo.slice(0, 160));
  });

  test('r3-regra-b-todos-na-lista-a: com redirecionamento para arquivo, todo segmento do comando está na lista de leitura (o papel não basta); diff > patch e wc seguem', () => {
    const sel = grupo(['r3-regra-b-'], { ramos: ['deny', 'passa'] });
    for (const f of ['cat-pausa-e-e', 'cat-pausa-ponto-e-virgula', 'cat-pausa-quebra', 'git-show-pausa', 'cat-painel', 'cat-loop', 'painel-pipe-cat-arquivo']) for (const p of ['spike', 'impl', 'rev']) assert.ok(sel.some((c) => c.nome === `r3-regra-b-${f}-${p}`), `${f}-${p}`);
  });

  test('r3-nome-com-igual: NOME=valor terminado em /loop.mjs, /painel.mjs ou /pausa.mjs não é o script nem nome da lista', () => {
    const sel = grupo(['r3-nome-com-igual-'], { ramos: ['deny'] });
    for (const f of ['x-loop', 'path-loop', 'node-options', 'x-painel', 'x-pausa']) for (const p of ['spike', 'impl', 'rev']) assert.ok(sel.some((c) => c.nome === `r3-nome-com-igual-${f}-${p}`), `${f}-${p}`);
  });

  test('r3-cd-com-traco-ou-mais: cd cujo argumento começa por - ou + não é literal, mesmo com a pasta existindo', () => {
    const sel = grupo(['r3-cd-'], { ramos: ['deny', 'passa'] });
    for (const f of ['traco', 'traco-p', 'mais-zero']) for (const p of ['impl', 'rev']) assert.ok(sel.some((c) => c.nome === `r3-cd-${f}-${p}`), `${f}-${p}`);
  });

  test('r3-script-de-host-so-consulta: script de host com subcomando de consulta (aprendizados, fila listar) é negado, e sombra mutar a quem não é o revisor ou a ninguém', () => {
    const sel = grupo(['r3-host-'], { ramos: ['deny'] });
    for (const h of ['pausa-dono', 'comando-dono', 'aprovar-spec', 'emenda-dono', 'liberar-teto', 'uso-subagent', 'cartao-sessao', 'painel-medir', 'stop-loop', 'responder', 'relogio', 'sombra']) {
      for (const suf of ['aprendizados', 'fila-listar', 'aprendizados-rev']) assert.ok(sel.some((c) => c.nome === `r3-host-${h}-${suf}`), `${h}-${suf}`);
    }
    assert.ok(sel.some((c) => c.nome === 'r3-host-sombra-mutar-rev'));
  });

  test('pausa-verbo-so-do-orquestrador (GM-32 T16, REQ-SEG-1): `pausar` e `retomar` do CLI de pausa gravam; subagent de qualquer papel é negado (direto, absoluto, cd, bash -c, Monitor) e o orquestrador passa; a consulta sem verbo segue passando', () => {
    const sel = grupo(['pausa-verbo-'], { ramos: ['deny', 'passa'] });
    const papeis = ['spike', 'sombra', 'impl', 'rev', 'semprefixo-impl', 'semprefixo-rev', 'vazio', 'ausente', 'caixa', 'outro-plugin'];
    for (const p of papeis) for (const f of ['pausar', 'retomar']) assert.ok(sel.some((c) => c.nome === `pausa-verbo-${f}-${p}` && c.esperado === 'deny'), `${f} ${p}`);
    for (const p of ['spike', 'sombra', 'impl', 'rev']) for (const f of ['absoluto', 'cd', 'bash-c', 'retomar-nu', 'monitor', 'nao-so-le']) assert.ok(sel.some((c) => c.nome === `pausa-verbo-${f}-${p}` && c.esperado === 'deny'), `${f} ${p}`);
    for (const f of ['pausar', 'retomar', 'retomar-nu', 'absoluto', 'cd', 'monitor']) assert.ok(sel.some((c) => c.nome === `pausa-verbo-${f}-orq` && c.esperado === 'passa'), `orq ${f}`);
    assert.equal(sel.filter((c) => c.esperado === 'passa').every((c) => c.papel === 'orq'), true, 'só o orquestrador passa');
    // a consulta (sem verbo) é leitura e passa a todo papel; com um verbo ela deixa de ser
    for (const c of casos.filter((x) => x.nome.startsWith('consulta-pausa-'))) assert.equal(c.esperado, 'passa', c.nome);
    for (const verbo of ['pausar', 'retomar', 'x', '--motivo']) {
      for (const papel of ['outro', 'revisor', 'implementador']) assert.notEqual(negaLista(`node scripts/pausa.mjs ${verbo}`, papel, null, () => null), null, `${papel} ${verbo}`);
    }
    for (const papel of ['outro', 'revisor', 'implementador']) assert.equal(negaLista('node scripts/pausa.mjs', papel, null, () => null), null, `${papel} sem verbo`);
  });

  test('pausa-glob-esconde-o-script (GM-32 T16 r1): glob, `?`, classe e chave na posição do script (nome ou 1º argumento de node) que casam com script coberto são negados a subagent; fora da posição e o orquestrador passam', () => {
    const sel = grupo(['pausa-glob-'], { ramos: ['deny', 'passa'] });
    for (const p of ['impl', 'rev', 'spike', 'sombra']) for (const f of ['estrela', 'interrogacao', 'classe', 'chave', 'direto', 'cd']) assert.ok(sel.some((c) => c.nome === `pausa-glob-${f}-${p}` && c.esperado === 'deny'), `${f} ${p}`);
    for (const p of ['impl', 'rev']) for (const f of ['teste-glob', 'ls-glob']) assert.ok(sel.some((c) => c.nome === `pausa-glob-so-posicao-${f}-${p}` && c.esperado === 'passa'), `${f} ${p}`);
    assert.ok(sel.some((c) => c.nome === 'pausa-glob-orq-passa' && c.esperado === 'passa'));
  });

  test('esperar-so-do-orquestrador (GM-32 T17, REQ-SEG-1): `esperar` (declarar e encerrar) grava estado: subagent de qualquer papel é negado (direto, absoluto, cd, bash -c, interpretador, glob, Monitor, com --task e --decisao) e o orquestrador passa', () => {
    const sel = grupo(['esperar-'], { ramos: ['deny', 'passa'] });
    const papeis = ['spike', 'sombra', 'impl', 'rev', 'semprefixo-impl', 'semprefixo-rev', 'vazio', 'ausente', 'caixa', 'outro-plugin'];
    for (const p of papeis) for (const f of ['declarar', 'encerrar']) assert.ok(sel.some((c) => c.nome === `esperar-${f}-${p}` && c.esperado === 'deny'), `${f} ${p}`);
    for (const p of ['spike', 'sombra', 'impl', 'rev']) {
      for (const f of ['absoluto', 'cd', 'bash-c', 'interpretador', 'monitor', 'task', 'decisao', 'glob']) assert.ok(sel.some((c) => c.nome === `esperar-${f}-${p}` && c.esperado === 'deny'), `${f} ${p}`);
    }
    for (const f of ['declarar', 'encerrar', 'absoluto', 'cd', 'monitor', 'task', 'decisao']) assert.ok(sel.some((c) => c.nome === `esperar-${f}-orq` && c.esperado === 'passa'), `orq ${f}`);
    assert.equal(sel.filter((c) => c.esperado === 'passa').every((c) => c.papel === 'orq'), true, 'só o orquestrador passa');
    assert.equal(sel.filter((c) => c.esperado === 'deny').every((c) => c.papel !== 'orq'), true);
    // a lista também nega por si, a todo papel de subagent, e não julga o que não cita um script coberto
    for (const papel of ['outro', 'revisor', 'implementador']) {
      for (const c of ['node scripts/loop.mjs esperar --motivo recurso --ref x --ate 12:00', 'node scripts/loop.mjs esperar --encerrar recurso', 'node scripts/loop.mjs esperar']) assert.notEqual(negaLista(c, papel, null, () => null), null, `${papel} ${c}`);
    }
  });

  test('negaLista-direta: a lista nega por si o que o piso já nega (defesa em profundidade): fila e vaga só listar, a todo papel', () => {
    const nega = (c, papel = 'outro') => negaLista(c, papel, null, () => null);
    for (const papel of ['outro', 'revisor', 'implementador']) {
      for (const c of ['node scripts/loop.mjs fila resolver s:1', 'node scripts/loop.mjs vaga registrar a', 'node scripts/loop.mjs fila', 'node scripts/loop.mjs vaga']) assert.notEqual(nega(c, papel), null, `${papel} ${c}`);
      for (const c of ['node scripts/loop.mjs fila listar', 'node scripts/loop.mjs vaga listar --x']) assert.equal(nega(c, papel), null, `${papel} ${c}`);
    }
    assert.equal(nega('echo sem citar $(x)'), null, 'sem citar um script coberto a lista não julga');
  });

  test('claude-retomar-com-autonomia: ligada (trabalha e publica) o orquestrador ainda é perguntado, por Bash e por Monitor; sem a autonomia, também', () => {
    const cfg = { ...CONFIG, guarda: { ...CONFIG.guarda, autonomia: 'orquestrador' }, entrega: { autonomia: true } };
    const comandos = ['claude -p "/gabarito retomar"', 'echo "/gabarito retomar" | claude -p', 'timeout 5 claude "/gabarito retomar"'];
    const arquivo = ['gabarito', 'autonomia.json'].join('-'); // o interruptor do dono: o nome não aparece inteiro no fonte
    for (const origem of [cfg, { ...cfg, entrega: {} }, CONFIG]) {
      const r2 = montar({ origem });
      const home = mkdtempSync(join(tmpdir(), 'gm-aut-home-'));
      mkdirSync(join(home, '.claude'), { recursive: true });
      writeFileSync(join(home, '.claude', arquivo), JSON.stringify({ orquestrador: true }));
      for (const tool of ['Bash', 'Monitor']) {
        for (const command of comandos) {
          const r = rodar(r2, tool, { command }, {}, { env: { HOME: home } });
          assert.equal(r.decisao, 'ask', `${tool} ${command} ${JSON.stringify(origem.guarda.autonomia)}`);
          assert.match(r.motivo, /retomar/);
        }
      }
      // o que não abre o claude para retomar segue calado com a autonomia ligada
      assert.notEqual(rodar(r2, 'Bash', { command: 'claude --version' }, {}, { env: { HOME: home } }).decisao, 'ask');
    }
  });

  test('gramatica-fechada-nega-cada-construcao: junto da citação, cada ataque do review r1 e cada construção fora da gramática é negado, com a mensagem da lista (ou do piso)', () => {
    const sel = grupo(['gram-'], { ramos: ['deny', 'passa'] });
    assert.ok(sel.filter((c) => c.esperado === 'deny').length >= 45);
    for (const c of sel.filter((x) => x.esperado === 'deny' && !x.nome.startsWith('gram-commit'))) assert.match(rodarCaso(c).motivo, /fora da lista do papel|registro da conversa/, c.nome);
  });

  test('cd-so-literal-existente-no-topo: grupo, falso &&, pipe, nome que não existe, pushd, ||, ;, cd fora do topo, dois cd e link para o principal deixam o diretório desconhecido', () => {
    const sel = grupo(['mutacoes-cd-', 'papel-implementador-cd-'], { ramos: ['deny', 'passa'] });
    for (const f of ['em-grupo', 'depois-de-falso', 'no-pipe', 'que-nao-existe', 'que-nao-existe-e-e', 'ou', 'e-e-ou', 'ponto-e-virgula', 'nao-e-o-primeiro', 'link-para-o-principal']) assert.ok(sel.some((c) => c.nome === `mutacoes-cd-${f}` && c.esperado === 'deny'), f);
    for (const n of ['mutacoes-pushd', 'mutacoes-dois-cd', 'papel-implementador-cd-e-e-encadeado', 'papel-implementador-cd-no-cwd-da-worktree']) confere(casos.find((c) => c.nome === n));
  });

  test('resto-do-pipeline-do-papel: painel estado | jq passa; | bash, leitura | jq e redirecionamento do papel para arquivo são negados', () => {
    for (const n of ['papel-pipeline-jq', 'papel-pipeline-bash', 'papel-pipeline-tee', 'papel-pipeline-leitura-jq', 'papel-pipeline-redireciona']) confere(casos.find((c) => c.nome === n));
  });

  test('mensagem-do-commit-longo: heredoc com a citação é negado e a recusa diz a saída (vários -m, sem heredoc nem $(…))', () => {
    const r = rodarCaso(casos.find((c) => c.nome === 'gram-commit-heredoc'));
    assert.equal(r.decisao, 'deny');
    assert.match(r.motivo, /vários `-m`/);
    assert.match(r.motivo, /heredoc/);
    confere(casos.find((c) => c.nome === 'gram-commit-varios-m'));
  });

  test('piso-no-grupo: a citação dentro de grupo ou chaves cai no piso (a gramática não a reconhece)', () => {
    for (const n of ['piso-grupo-grep', 'piso-grupo-grep-chaves']) {
      const c = casos.find((x) => x.nome === n);
      confere(c);
      assert.match(rodarCaso(c).motivo, /registro da conversa/, n);
    }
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
    assert.equal(cmds.length, 401);
    const sha = createHash('sha256').update(JSON.stringify(cmds.map((c) => segmentar(c)))).digest('hex');
    assert.equal(sha, '9d22eb61f8aeac4af46662e292e903c1717639de2bca00050ea476896b7b93a0');
  });

  test('reconhecer: separa por | && || ; e quebra de linha, e devolve nome, argumentos sem aspas, redirecionamentos e o separador', () => {
    const e = reconhecer('a x | b "y z" && d || e ; f\ng');
    assert.ok(e !== null);
    assert.deepEqual(e.map((s) => s.nome), ['a', 'b', 'd', 'e', 'f', 'g']);
    assert.deepEqual(e.map((s) => s.sep), ['|', '&&', '||', ';', '\n', 'fim']);
    assert.deepEqual(e[1].args, ['y z']);
    assert.ok(reconhecer("cat 'a b' \"c\\|d\" e'f' >> g 2>&1") !== null);
    assert.deepEqual(reconhecer("cat 'a b' \"c\\|d\" e'f' >> g 2>&1").map((s) => [s.args, s.redirs]), [[['a b', 'c\\|d', 'ef'], [{ op: '>>', alvo: 'g' }, { op: '2>&1', alvo: null }]]]);
    assert.ok(reconhecer('cat x 2> y 1>/dev/null') !== null);
    assert.deepEqual(reconhecer('cat x 2> y 1>/dev/null')[0].redirs, [{ op: '2>', alvo: 'y' }, { op: '1>', alvo: '/dev/null' }]);
    assert.equal(reconhecer('\n\n  cat x ;\n\n')[0].sep, 'fim');
    assert.equal(reconhecer('X=1')[0].atribuicao, true);
    assert.equal(reconhecer('X=1 cat')[0].atribuicao, false);
    assert.equal(reconhecer('X=1 > y')[0].atribuicao, false);
    assert.equal(reconhecer('git show HEAD~1 a~b')[0].args.length, 3);
  });

  test('reconhecer: cada construção fora da gramática devolve null', () => {
    const fora = [
      'cat $X', 'cat "$X"', 'cat `x`', 'cat "`x`"', 'cat $(x)', '(cat x)', 'cat x)', '{ cat x; }', 'cat {a,b}', 'cat [a]', 'cat *.x', 'cat ?', 'cat x # c', 'cat x#y', 'cat !x', 'cat \\x', 'cat "\\"', 'cat "a\\$b"', 'cat "a\\\\b"',
      'cat <x', 'cat <<E\nx\nE', 'cat <<< x', 'cat x &', 'cat x |& y', 'cat &> x', 'cat >& x', 'cat x >| y', 'cat x &&\n y', 'cat x ||\n y', 'cat x |\n y', 'cat x ; ; y', 'cat x && && y', ';cat x', '&& cat x', 'cat "x', "cat 'x",
      'cat é', 'cat x\r', '2> y cat x', 'cat > y x', 'cat 2>y x', 'cat x>y', 'cat x 2>&3', 'cat x >&1', 'cat x >&2x', 'cat x 12> y', 'cat ~', 'cat =x', 'cat ~x', "'cat' x", '"cat" x', 'cat x;;y', 'cat\x00x', '',
    ];
    for (const c of fora) assert.equal(reconhecer(c), null, JSON.stringify(c));
    assert.equal(reconhecer('a'.repeat(70000)), null);
  });

  test('comandoDeEstado segue como na 2.7.2 (o piso não mudou)', () => {
    for (const c of ['node scripts/loop.mjs decidido', 'node scripts/loop.mjs fila resolver', 'ls scripts/loop.mjs\nfila=1', 'git commit -m "loop.mjs vaga x"']) assert.equal(comandoDeEstado(c), true, c);
    for (const c of ['node scripts/loop.mjs proxima', 'node scripts/loop.mjs fila listar', 'node scripts/fumaca-loop.mjs decidido']) assert.equal(comandoDeEstado(c), false, c);
  });
});

// ── GM-33 T23 (REQ-CTX-1): o papel grava o relatório e o recibo em `.tmp-gabarito/` da própria worktree e valida com `recibo --de` ──────────────────────────────────────────────
// Worktrees registradas no git (a guarda trata `.harness/worktrees/<T>` não registrada como pasta qualquer). Mutações: test/mutacoes/gm33-t23.json (T23c a T23g).
describe('recibo pelo papel (dist/guarda.js real)', () => {
  let R;
  let A;
  let B;
  const w = (cwd, tool, input, papel) => rodar(R, tool, input, { ...PAPEIS[papel], cwd });
  const ehDeny = (r) => r.decisao === 'deny';
  before(() => {
    R = montar();
    A = join(R, '.harness', 'worktrees', 'A1');
    B = join(R, '.harness', 'worktrees', 'B1');
    for (const [wt, ramo] of [[A, 'wt/A1'], [B, 'wt/B1']]) execFileSync('git', ['-C', R, 'worktree', 'add', '-q', '-b', ramo, wt]);
    for (const wt of [A, B]) mkdirSync(join(wt, '.tmp-gabarito'), { recursive: true });
  });
  const CLI = (resto) => `node ${join(PLUGIN_SCRIPTS, 'loop.mjs')} recibo ${resto}`;

  test('papel-grava-e-valida-pela-guarda: nos 2 papéis, Write do relatório, Write do recibo e Bash do `recibo --de` passam; Write em .harness/entregas e `recibo --mensagem` são negados', () => {
    for (const papel of ['impl', 'rev']) {
      const nome = papel === 'impl' ? 'implementador' : 'revisor';
      for (const arq of [`relatorio-${nome}-r1.md`, `recibo-${nome}-r1.json`]) {
        const r = w(A, 'Write', { file_path: join(A, '.tmp-gabarito', arq), content: 'x' }, papel);
        assert.notEqual(r.decisao, 'deny', `${papel} Write ${arq}: ${r.motivo}`);
      }
      const rel = `.tmp-gabarito/recibo-${nome}-r1.json`;
      for (const [cwd, alvo] of [[A, rel], [A, join(A, rel)], [join(A, '.tmp-gabarito'), `recibo-${nome}-r1.json`], [join(A, '.tmp-gabarito'), `../${rel}`]]) {
        for (const tool of ['Bash', 'Monitor']) {
          const r = w(cwd, tool, { command: CLI(`--de ${alvo}`) }, papel);
          assert.doesNotMatch(r.motivo, DENY_DA_GUARDA, `${papel} ${tool} ${cwd} ${alvo}: ${r.motivo}`);
          assert.notEqual(r.decisao, 'deny', `${papel} ${tool} ${alvo}`);
        }
      }
      // gravar na entrega é do CLI: o papel é negado, por Write
      for (const cwd of [R, A]) {
        const r = w(cwd, 'Write', { file_path: join(R, '.harness', 'entregas', 'GM-1', 'relatorios', 'T1-impl-r1.md'), content: 'x' }, papel);
        assert.equal(r.decisao, 'deny', `${papel} Write na entrega (cwd ${cwd})`);
      }
      // a mensagem é do orquestrador, em qualquer posição
      for (const resto of ['--de .tmp-gabarito/r.json --mensagem', '--mensagem --de .tmp-gabarito/r.json', '--mensagem']) {
        const r = w(A, 'Bash', { command: CLI(resto) }, papel);
        assert.equal(r.decisao, 'deny', `${papel} recibo ${resto}`);
        assert.match(r.motivo, DENY_DA_GUARDA);
      }
    }
    // o orquestrador (sem agent_id) não sofre a lista
    assert.doesNotMatch(rodar(R, 'Bash', { command: CLI('--de r.json --mensagem') }, { cwd: R }).motivo, DENY_DA_GUARDA);
  });

  test('recibo-de-outra-worktree-negado: o caminho de outra worktree, de fora, do checkout principal ou por link é negado nos 2 papéis; o outro papel, a Sombra e o spike nunca passam', () => {
    symlinkSync(join(B, '.tmp-gabarito'), join(A, '.tmp-gabarito', 'elo'));
    symlinkSync('/etc', join(A, '.tmp-gabarito', 'etc'));
    const fora = [
      [A, `${B}/.tmp-gabarito/recibo-revisor-r1.json`], [A, '../B1/.tmp-gabarito/r.json'], [A, '/etc/passwd'], [A, '../../../README.md'], [A, '.tmp-gabarito/../../B1/x.json'],
      [A, '.tmp-gabarito/elo/r.json'], [A, '.tmp-gabarito/etc/passwd'], [R, '.tmp-gabarito/r.json'], [R, `${A}/.tmp-gabarito/r.json`], [join(R, '.harness'), 'worktrees/A1/.tmp-gabarito/r.json'],
    ];
    for (const papel of ['impl', 'rev']) {
      for (const [cwd, alvo] of fora) {
        const r = w(cwd, 'Bash', { command: CLI(`--de ${alvo}`) }, papel);
        assert.equal(r.decisao, 'deny', `${papel} cwd ${cwd.replace(R, '{R}')} --de ${alvo.replace(R, '{R}')}`);
        assert.match(r.motivo, DENY_DA_GUARDA);
      }
    }
    for (const papel of ['spike', 'sombra', 'semprefixo-impl', 'semprefixo-rev', 'vazio', 'ausente', 'caixa', 'outro-plugin']) {
      const r = w(A, 'Bash', { command: CLI('--de .tmp-gabarito/r.json') }, papel);
      assert.equal(r.decisao, 'deny', papel);
      assert.match(r.motivo, DENY_DA_GUARDA);
    }
  });

  test('recibo-no-corpus: cada forma do corpus (passa e deny, por papel, worktree, caminho e Monitor) dá o veredito esperado', () => {
    const sel = grupo(['recibo-'], { ramos: ['deny', 'passa'] });
    assert.ok(sel.length >= 20, `${sel.length} casos`);
    for (const n of ['recibo-impl-passa', 'recibo-rev-passa', 'recibo-impl-monitor', 'recibo-impl-cd-literal', 'recibo-mensagem-impl', 'recibo-mensagem-rev', 'recibo-outra-worktree-impl', 'recibo-spike-negado', 'recibo-sombra-negado']) assert.ok(sel.some((c) => c.nome === n), n);
  });

  test('mostrar-sessao-no-corpus: `sessao mostrar` passa ao orquestrador (Bash e Monitor) e é negado a impl, rev, spike e sombra, também com flag antes do subcomando', () => {
    const sel = grupo(['mostrar-sessao-'], { ramos: ['deny', 'passa'] });
    for (const n of ['mostrar-sessao-orq-passa', 'mostrar-sessao-orq-monitor', 'mostrar-sessao-impl-negado', 'mostrar-sessao-rev-negado', 'mostrar-sessao-spike-negado', 'mostrar-sessao-sombra-negado', 'mostrar-sessao-flag-antes-impl-negado']) assert.ok(sel.some((c) => c.nome === n), n);
    assert.deepEqual(sel.filter((c) => c.esperado === 'passa').map((c) => c.papel), ['orq', 'orq'], 'só o orquestrador passa');
  });

  test('recibo-uma-acao-por-linha: o `recibo --de` não leva outra ação junto (&&, ;, |, redirecionamento, segundo argumento), nos 2 papéis', () => {
    const ok = CLI('--de .tmp-gabarito/r.json');
    const outra = `node ${join(PLUGIN_SCRIPTS, 'loop.mjs')} fila resolver s:1`;
    const juntas = [
      `${ok} && ${outra}`, `${ok} ; ${outra}`, `${ok}\n${outra}`, `${ok} || ${outra}`, `${outra} && ${ok}`, `${ok} | bash`, `${ok} > .tmp-gabarito/saida.txt`, `${ok} >> .tmp-gabarito/saida.txt`,
      CLI('--de .tmp-gabarito/r.json .tmp-gabarito/s.json'), CLI('--de .tmp-gabarito/a.json --de .tmp-gabarito/b.json'), CLI('--de'), CLI('.tmp-gabarito/r.json'), CLI('--de=.tmp-gabarito/r.json'), CLI('--de .tmp-gabarito/*.json'),
      CLI('--de $X/r.json'), CLI('--de "$(echo r)"'),
    ];
    for (const papel of ['impl', 'rev']) {
      for (const command of juntas) {
        const r = w(A, 'Bash', { command }, papel);
        assert.equal(r.decisao, 'deny', `${papel} ${JSON.stringify(command)}`);
      }
      assert.notEqual(w(A, 'Bash', { command: ok }, papel).decisao, 'deny', 'a forma inteira passa');
    }
  });

  // GM-34 T7 (REQ-SEG-1): a leitura que cita script coberto e redireciona para arquivo que o node roda (ou sem extensão) nega; texto, diff e log seguem
  const PAPEIS_T7 = ['impl', 'rev', 'spike', 'ausente'];
  const porGrupo = (pref) => casos.filter((c) => c.nome.startsWith(pref));

  test('redir-sobrescreve-script-nega: cat, git show e ls com >, >> ou 2> para script coberto negam a impl, rev, spike e subagent sem tipo; com aspas, outra caixa, cd literal e pelo Monitor', () => {
    const sel = grupo(['gm34-redir-sobrescreve-'], { ramos: ['deny'] });
    assert.ok(sel.every((c) => c.esperado === 'deny'));
    for (const p of PAPEIS_T7) {
      for (const f of ['cat-redir', 'cat-append', 'cat-stderr', 'git-show', 'ls', 'aspas', 'aspas-simples', 'caixa', 'cd-literal', 'monitor']) assert.ok(sel.some((c) => c.nome === `gm34-redir-sobrescreve-${f}-${p}`), `${f}-${p}`);
    }
    assert.ok(sel.some((c) => c.tool === 'Monitor'));
    for (const c of sel) assert.match(rodarCaso(c).motivo, /fora da lista do papel/, c.nome);
  });

  test('redir-copia-executavel-nega: cat, grep e git show do script para .mjs, .js, .cjs, .ts, .mts, .cts, nome sem extensão e nome oculto negam; também quando outro segmento do pipeline redireciona', () => {
    const sel = grupo(['gm34-redir-copia-'], { ramos: ['deny'] });
    assert.ok(sel.every((c) => c.esperado === 'deny'));
    for (const p of PAPEIS_T7) {
      for (const f of ['cat-mjs', 'cat-js', 'cat-cjs', 'cat-ts', 'cat-mts', 'cat-cts', 'cat-sem-extensao', 'cat-oculto', 'cat-caixa', 'cat-append', 'cat-stderr', 'cat-caminho-sem-extensao', 'grep', 'git-show', 'git-grep', 'outro-segmento', 'outro-segmento-sort', 'monitor']) assert.ok(sel.some((c) => c.nome === `gm34-redir-copia-${f}-${p}`), `${f}-${p}`);
    }
    for (const c of sel) assert.match(rodarCaso(c).motivo, /fora da lista do papel/, c.nome);
  });

  test('redir-leitura-legitima-passa: git diff para .patch, grep para .txt, .md, .json e .log, cat e git show para .txt, /dev/null, 2>&1 e o node --test de outro pipeline com saída em arquivo seguem passando', () => {
    const sel = grupo(['gm34-redir-legitima-'], { ramos: ['passa'] });
    assert.ok(sel.every((c) => c.esperado === 'passa'));
    for (const p of PAPEIS_T7) {
      for (const f of ['git-diff-patch', 'grep-txt', 'grep-md', 'grep-json', 'grep-log', 'cat-txt', 'git-show-txt', 'dev-null', 'stderr-stdout', 'stderr-dev-null', 'outro-pipeline', 'outro-pipeline-e']) assert.ok(sel.some((c) => c.nome === `gm34-redir-legitima-${f}-${p}`), `${f}-${p}`);
    }
  });

  test('redir-orquestrador-nao-muda: os mesmos comandos, sem agent_id, seguem passando (a guarda de papel só age com agent_id)', () => {
    const sel = grupo(['gm34-redir-orq-'], { ramos: ['passa'] });
    assert.ok(sel.length >= 11, `${sel.length} casos`);
    assert.ok(sel.every((c) => c.papel === 'orq' && c.esperado === 'passa'));
    assert.ok(sel.some((c) => c.tool === 'Monitor'));
  });

  test('redir-corpus-gm34: todo caso novo usa o prefixo gm34-redir-, roda pelo hook real, e o grupo tem deny e passa', () => {
    const sel = porGrupo('gm34-redir-');
    for (const v of ['deny', 'passa']) assert.ok(sel.some((c) => c.esperado === v), v);
    for (const c of sel) assert.ok(Object.hasOwn(PAPEIS, c.papel), c.nome);
    grupo(['gm34-redir-'], { ramos: ['deny', 'passa'] });
  });
});

void sub;
