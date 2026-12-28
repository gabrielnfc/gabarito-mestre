/**
 * GM-28 T11 (REQ-DNO-5, REQ-DNO-4): o texto que a 2.9.0 acrescenta à skill `gabarito-loop` (o anexo `fila-e-vaga.md`) e à `referencia.md`.
 * Texto sem código de produto: cada teste liga a frase ao que o código faz (a lista de categorias vem de `formas.ts`, o comando de `anotar` RODA contra o `loop.mjs` real, as chaves
 * e os comandos citados existem no código) e cada cláusula da regra cai quando sai do texto. As mutações estão em `mutacoes/gm28-t11.json`.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, realpathSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { raizSegura } from './_raiz-segura.mjs';
import { CATEGORIAS, CATEGORIAS_DE_ACHADO, CATEGORIAS_POR_VEREDITO_MAX } from '../dist/formas.js';
import { CONTEXTO_PADRAO } from '../dist/limite-contexto.js';
import * as diario from '../dist/diario.js';
import { validarPlano } from '../dist/plano.js';
import { situacaoDoStop } from '../scripts/stop-loop.mjs';
import { ambiente, planoDe } from './_loop-cli-helpers.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));
const GATES = join(AQUI, '..');
const PLUGIN = join(GATES, '..');
const RAIZ = join(PLUGIN, '..', '..');
const LOOP = join(GATES, 'scripts', 'loop.mjs');
const PAINEL = join(GATES, 'scripts', 'painel.mjs');
const le = (...p) => readFileSync(join(PLUGIN, ...p), 'utf8');
const ANEXO = le('skills', 'gabarito-loop', 'fila-e-vaga.md');
const REFERENCIA = le('reference', 'referencia.md');

const raizes = [];
after(() => { for (const d of raizes) rmSync(d, { recursive: true, force: true }); });

/** Texto da seção `<nivel> <titulo>` até o próximo título de nível igual ou menor. */
function secao(texto, nivel, titulo) {
  const cab = `\n${nivel} ${titulo}\n`;
  const i = texto.indexOf(cab);
  assert.ok(i >= 0, `seção ${titulo} ausente`);
  const resto = texto.slice(i + cab.length);
  const fim = resto.search(new RegExp(`\\n#{1,${nivel.length}} |\\n---\\n`));
  return fim < 0 ? resto : resto.slice(0, fim);
}
const PEDIDOS = () => secao(ANEXO, '##', 'Pedidos do dono no começo');
const ENCERRAR = () => secao(ANEXO, '##', 'O `encerrar` segue do dono');
const CHAVES = () => secao(REFERENCIA, '###', '3.6 Chaves e comandos da 2.9.0');
/** O bullet `- **\`chave\`**` ou `- **\`chave\`** (...)` da seção da referência. */
function item(chave) {
  const l = CHAVES().split('\n').find((x) => x.startsWith(`- **\`${chave}\`**`));
  assert.ok(l !== undefined, `item ${chave} ausente da referência`);
  return l;
}
const sha = (arq) => createHash('sha256').update(readFileSync(arq)).digest('hex');
const palavras = (cmd) => [...cmd.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]);

/** Repositório temporário (fora do checkout), com a entrega GM-10, para o CLI real. */
function repoTemp() {
  const dir = raizSegura(realpathSync(mkdtempSync(join(tmpdir(), 'skill-gm28-'))));
  raizes.push(dir);
  const g = (...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  g('init', '-q', '-b', 'enabler/GM-10-loop');
  g('config', 'user.email', 't@t'); g('config', 'user.name', 't'); g('config', 'commit.gpgsign', 'false');
  writeFileSync(join(dir, 'harness.config.json'), JSON.stringify({ gates: { suites: ["echo '# pass 1'"] }, loop: { slots: 1 } }));
  writeFileSync(join(dir, '.gitignore'), '.harness/entregas/\n.harness/worktrees/\n');
  g('add', '-A'); g('commit', '-q', '-m', 'chore: base');
  mkdirSync(join(dir, '.harness', 'entregas', 'GM-10'), { recursive: true });
  writeFileSync(join(dir, '.harness', 'entregas', 'GM-10', 'plano.json'), JSON.stringify({ entrega: 'GM-10', tasks: [{ id: 'T1', deps: [], arquivos: ['a.txt'] }] }));
  return dir;
}
function cli(dir, args) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR))/i.test(k)) delete env[k];
  const r = spawnSync(process.execPath, [LOOP, ...args], { cwd: dir, encoding: 'utf8', env });
  let j = null;
  try { j = JSON.parse(r.stdout.trim().split('\n').at(-1)); } catch { /* fica null */ }
  return { rc: r.status, j, out: r.stdout + r.stderr };
}

const DO_DONO = ['custo', 'credencial', 'producao', 'apagar_dado', 'regra_negocio'];

// ── REQ-DNO-5: pedidos do dono no começo ─────────────────────────────────────────────────────────────

test('skill-pedidos-no-comeco: fila-e-vaga.md traz a regra antes do 1º iniciar, em 1 anotar por item, e a seção é a primeira do anexo', () => {
  const s = PEDIDOS();
  assert.match(s, /Antes do 1º `iniciar` da entrega/);
  assert.match(s, /simule os despachos: leia o `plano\.json` e, task a task, o que o agente vai precisar decidir\./);
  assert.match(s, /O que só o dono decide você grava de uma vez, 1 `anotar` por item, e então segue no que não depende dele/);
  assert.ok(!s.includes('O que você já sabe decidir'), 'a regra é do que SÓ o dono decide');
  assert.match(s, /segue no que não depende dele/);
  const titulos = [...ANEXO.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  assert.equal(titulos[0], 'Pedidos do dono no começo', 'a regra vem no começo do anexo');
});

test('skill-pedidos-categorias-da-d4: as 5 categorias são as do dono em formas.ts, nenhuma outra (tecnica, as do sistema) entra na frase', () => {
  const s = PEDIDOS();
  const frase = s.split('\n').find((l) => l.startsWith('As categorias deste pedido são cinco'));
  assert.ok(frase !== undefined, 'frase das categorias ausente');
  const lista = frase.split(/\.\s/)[0];
  const citadas = [...lista.matchAll(/`([a-z_]+)`/g)].map((m) => m[1]);
  const doSistema = ['tecnica', 'fora_da_regra', 'teto_esgotado', 'comando_falhou', 'dona_ilegivel'];
  for (const c of DO_DONO) assert.ok(CATEGORIAS.includes(c), `${c} não está em formas.ts`);
  assert.deepEqual(CATEGORIAS.filter((c) => !doSistema.includes(c)).sort(), [...DO_DONO].sort(), 'as do dono em formas.ts');
  assert.deepEqual(citadas.filter((c) => !doSistema.includes(c)).sort(), [...DO_DONO].sort());
  assert.deepEqual(citadas.filter((c) => doSistema.includes(c)), [], 'nenhuma categoria da Sombra ou do sistema na lista do pedido');
  assert.match(lista, /`apagar_dado` e `regra_negocio`$/);
  assert.match(frase, /`tecnica` não entra: vai à Sombra/);
  for (const c of DO_DONO) assert.ok(lista.includes(`\`${c}\``), c);
});

/** Os argumentos do `anotar` ensinado em "Pedidos do dono no começo", como o shell os entregaria (aspas tiradas), com os marcadores preenchidos. */
function argsDoPedido({ categoria, task = 'T1', texto = `pergunta ${categoria}`, sessao = 'sessao-teste' }) {
  const linha = PEDIDOS().split('\n').find((l) => l.startsWith('`node "${CLAUDE_PLUGIN_ROOT}/gates/scripts/loop.mjs" anotar'));
  assert.ok(linha !== undefined, 'comando de anotar ausente');
  const cmd = linha.match(/^`node "\$\{CLAUDE_PLUGIN_ROOT\}\/gates\/scripts\/loop\.mjs" (anotar [^`]+)`$/);
  assert.ok(cmd !== null, linha);
  const preenchido = [];
  let opcoes = 0;
  for (const p0 of palavras(cmd[1])) {
    let p = p0;
    if (p === '<categoria>') p = categoria;
    else if (p === '<id>') p = sessao;
    else if (p === '<task>') p = task;
    else if (p === '<a pergunta, em 1 linha>') p = texto;
    else if (p === '<rótulo>') p = `opcao ${++opcoes}`;
    preenchido.push(p);
  }
  assert.deepEqual(preenchido.filter((p) => /<[^>]+>/.test(p)), [], `placeholder sem preencher: ${preenchido}`);
  return preenchido;
}

test('skill-pedidos-comando-roda: o anotar do texto, com cada uma das 5 categorias, roda contra o loop.mjs real e grava a dúvida; categoria fora da lista é recusada', () => {
  const dir = repoTemp();
  for (const c of DO_DONO) {
    const preenchido = argsDoPedido({ categoria: c });
    assert.ok(preenchido.includes('--task'), 'o comando ensinado leva --task');
    const r = cli(dir, preenchido);
    assert.equal(r.rc, 0, `${c}: ${r.out}`);
  }
  // o que o comando gravou: 1 dúvida por categoria, com a categoria (sem ela a dúvida ficaria sem categoria e o dono não a distingue)
  const notas = diario.ler(join(dir, '.harness', 'entregas', 'GM-10')).filter((e) => e.tipo === 'duvida.aberta');
  assert.deepEqual(notas.map((e) => e.dados.categoria).sort(), [...DO_DONO].sort());
  assert.deepEqual(notas.map((e) => e.dados.texto).sort(), DO_DONO.map((c) => `pergunta ${c}`).sort());
  assert.deepEqual(notas.map((e) => e.dados.task), DO_DONO.map(() => 'T1'), 'a dúvida grava a task que depende dela');
  const ruim = cli(dir, ['anotar', '--tipo', 'duvida', '--categoria', 'x_inexistente', '--texto', 'p', '--opcao', 'a', '--opcao', 'b', '--sessao', 'sessao-teste']);
  assert.notEqual(ruim.rc, 0, 'categoria inventada tem de ser recusada');
});

test('skill-pedidos-opcoes-e-fila: de 2 a 4 --opcao com a recomendada marcada, e o item aparece na fila', () => {
  const s = PEDIDOS();
  assert.match(s, /De 2 a 4 `--opcao`, a sua recomendação com "\(recomendado\)"; cada uma tem até 60 caracteres, contando o " \(recomendado\)", e nenhuma repete outra \(fora disso o CLI recusa com `forma_invalida`\)/);
  // o limite é o do CLI real: 60 grava, 61 recusa, repetida recusa; o " (recomendado)" conta
  const dir = repoTemp();
  const com = (o1, o2) => { const a = argsDoPedido({ categoria: 'custo' }); const i = a.indexOf('--opcao'); a.splice(i, 4, '--opcao', o1, '--opcao', o2); return cli(dir, a); };
  const marca = ' (recomendado)';
  assert.equal(com('a'.repeat(60), 'b').rc, 0, 'opção de 60 grava');
  const longa = com('a'.repeat(61), 'b');
  assert.equal(longa.j?.erro, 'forma_invalida', longa.out);
  assert.equal(com('a'.repeat(60 - marca.length) + marca, 'b').rc, 0, 'com a marca, 60 grava');
  assert.equal(com('a'.repeat(61 - marca.length) + marca, 'b').j?.erro, 'forma_invalida', 'a marca conta no limite');
  assert.equal(com('igual', 'igual').j?.erro, 'forma_invalida', 'opção repetida recusa');
  assert.match(s, /`fila listar` e o painel mostram os itens/);
  assert.match(s, /Dúvida que só nasce no meio da entrega segue o `anotar` de sempre, na hora/);
});

test('skill-pedidos-limites-do-comando: --texto até 160 caracteres (forma_invalida acima), sem aspas e com espaço o CLI recusa com uso, task fora do plano recusa e nada grava; o texto diz isso', () => {
  const s = PEDIDOS();
  assert.match(s, /`--texto` e `--opcao` vão entre aspas, e o `--texto` tem até 160 caracteres \(acima disso o CLI recusa com `forma_invalida`; sem aspas, com espaço, recusa com `uso`\)/);
  assert.match(s, /A task tem de estar no plano \(senão `task_fora_do_plano`, e nada se grava\)/);
  const dir = repoTemp();
  const gravadas = () => diario.ler(join(dir, '.harness', 'entregas', 'GM-10')).filter((e) => e.tipo === 'duvida.aberta').length;
  const ok160 = cli(dir, argsDoPedido({ categoria: 'custo', texto: 'x'.repeat(160) }));
  assert.equal(ok160.rc, 0, ok160.out);
  const longo = cli(dir, argsDoPedido({ categoria: 'custo', texto: 'x'.repeat(161) }));
  assert.notEqual(longo.rc, 0);
  assert.equal(longo.j?.erro, 'forma_invalida', longo.out);
  const semAspas = cli(dir, ['anotar', '--tipo', 'duvida', '--categoria', 'custo', '--task', 'T1', '--texto', 'a', 'pergunta', 'sem', 'aspas', '--opcao', 'sim', '--opcao', 'nao', '--sessao', 'sessao-teste']);
  assert.equal(semAspas.rc, 2, semAspas.out);
  assert.match(semAspas.out, /uso/);
  const fora = cli(dir, argsDoPedido({ categoria: 'custo', task: 'T9' }));
  assert.notEqual(fora.rc, 0);
  assert.equal(fora.j?.erro, 'task_fora_do_plano', fora.out);
  assert.equal(gravadas(), 1, 'só a dúvida de 160 caracteres foi gravada');
});

/** A entrega com T1, T2 livres e T3 (depende da T1), 4 slots e onboarding; o `proxima` e o Stop de verdade sobre o diário que o `anotar` do texto grava. */
function entregaDoStop() {
  const plano = planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }, { id: 'T2', deps: [], arquivos: ['src/t2.txt'] }, { id: 'T3', deps: ['T1'], arquivos: ['src/t3.txt'] }]);
  const amb = ambiente({
    config: { gates: { suites: ["echo '# pass 1'"] }, loop: { slots: 4 }, fluxo: { resolvidoEm: '2026-11-01T00:00:00Z' } },
    plano,
    capacidade: { hostname: 'host-teste', slots_max: 4, rss_pico_mb: 500, tmpdir_mb: 100, cpu_total: 100, load_medido: 1 },
  });
  const proxima = () => {
    const r = amb.cli(['proxima', '--vivos', '0', '--sessao', 'S1']);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.equal(r.j.acao.tipo, 'despachar', JSON.stringify(r.j.acao));
    return r.j.acao.itens.map((i) => i.task);
  };
  const anotar = (args) => { const r = amb.cli(args); assert.equal(r.rc, 0, r.out + r.err); };
  const stop = async () => {
    const guardado = { ...process.env };
    for (const k of Object.keys(process.env)) if (k.startsWith('GABARITO_') || k === 'CLAUDE_PROJECT_DIR') delete process.env[k];
    process.env.CLAUDE_CODE_SESSION_ID = 'S1';
    try {
      return await situacaoDoStop({ raiz: amb.dir, entrega: 'GM-10', dir: amb.entregas, plano: validarPlano(plano).plano, sessaoAtual: 'S1' }, {}, {});
    } finally {
      for (const k of Object.keys(process.env)) if (!(k in guardado)) delete process.env[k];
      Object.assign(process.env, guardado);
    }
  };
  return { amb, proxima, anotar, stop };
}
const INTEGRA_T1 = [['task.iniciada', { task: 'T1', papel: 'implementador' }], ['task.concluida', { task: 'T1', sha: 'a'.repeat(40) }], ['review.veredito', { task: 'T1', veredito: 'APROVADO', rodada: 1, blocker: 0, major: 0 }], ['task.integrada', { task: 'T1', sha: 'a'.repeat(40) }]];

test('skill-pedidos-task-segura-so-a-citada: com --task o proxima tira só a task citada e o Stop segue cobrando o resto; sem --task nada fica segurado e o Stop cala; o texto diz os dois', async () => {
  const s = PEDIDOS();
  assert.match(s, /O `--task <task>` vai em 1 dúvida por task que depende da resposta: o `proxima` não despacha essa task até o dono responder, e o resto segue, cobrado pelo Stop e pelo relógio/);
  assert.match(s, /Depois de gravar, rode `proxima` de novo e despache só o que ele devolver\./);
  assert.match(s, /Sem `--task` nada fica segurado: o `proxima` despacha tudo, e o Stop e o relógio calam até o dono responder\. Por isso só fica sem task o que vale para a entrega inteira\./);
  // com --task (o comando do texto, T1 citada): só a T2 sai, e o Stop cobra
  const com = entregaDoStop();
  assert.deepEqual(com.proxima(), ['T1', 'T2'], 'antes do pedido as duas saem');
  com.anotar(argsDoPedido({ categoria: 'custo', task: 'T1', sessao: 'S1' }));
  assert.deepEqual(com.proxima(), ['T2'], 'o proxima tira só a task citada');
  const stopCom = await com.stop();
  assert.equal(stopCom.acao.tipo, 'despachar');
  assert.deepEqual(stopCom.acao.itens.map((i) => i.task), ['T2']);
  assert.equal(stopCom.calada, false, 'o Stop segue cobrando o que não depende do dono');
  assert.equal(stopCom.duvida, false);
  // sem --task (o mesmo comando sem a flag): nada fica segurado e o Stop cala
  const sem = entregaDoStop();
  const semTask = argsDoPedido({ categoria: 'custo', task: 'T1', sessao: 'S1' });
  semTask.splice(semTask.indexOf('--task'), 2);
  assert.ok(!semTask.includes('--task'));
  sem.anotar(semTask);
  assert.deepEqual(sem.proxima(), ['T1', 'T2'], 'sem --task a task que depende da resposta sai junto');
  const stopSem = await sem.stop();
  assert.equal(stopSem.calada, true, 'o Stop cala até o dono responder');
  assert.equal(stopSem.duvida, true);
});

test('skill-pedidos-task-ainda-nao-livre: a dúvida de task que depende de outra não segura nada agora e segura essa task quando livrar; sem a dúvida ela sai', () => {
  const com = entregaDoStop();
  com.anotar(argsDoPedido({ categoria: 'regra_negocio', task: 'T3', sessao: 'S1' }));
  assert.deepEqual(com.proxima(), ['T1', 'T2'], 'a T3 ainda não é livre: nada muda agora');
  com.amb.semear(INTEGRA_T1);
  assert.deepEqual(com.proxima(), ['T2'], 'a T3 livrou e está segurada pela dúvida');
  const livre = entregaDoStop();
  livre.amb.semear(INTEGRA_T1);
  assert.deepEqual(livre.proxima(), ['T2', 'T3'], 'sem a dúvida a T3 sai');
  assert.match(PEDIDOS(), /a que ainda não está livre fica segurada quando livrar/);
});

// ── REQ-DNO-4: o encerrar segue do dono ──────────────────────────────────────────────────────────────

test('skill-encerrar-confere-o-diario: confere entrega.encerrada vigente ANTES de pedir; encerrada ⇒ não pede e encerra o turno; senão 1 linha com o comando pronto e o que foi conferido', () => {
  const s = ENCERRAR();
  const confere = s.indexOf('confira no diário se já existe `entrega.encerrada` vigente (sem `entrega.reaberta` depois)');
  const pede = s.indexOf('peça numa linha só');
  assert.ok(confere >= 0, 'a conferência do diário sumiu');
  assert.ok(pede >= 0, 'o pedido em 1 linha sumiu');
  assert.ok(confere < pede, 'a conferência vem antes do pedido');
  assert.match(s, /Antes de pedi-lo, confira no diário/);
  assert.match(s, /`painel\.mjs estado --entrega <ID>` traz `estado\.entregue` preenchido \(`\{id, versao\}`; `null` se não encerrada\)/);
  assert.match(s, /o `proxima` devolve `esperar` com `motivo: entrega_encerrada`/);
  const ja = s.split('\n').find((l) => l.startsWith('- Já encerrada'));
  assert.ok(ja !== undefined, 'o caso "já encerrada" sumiu');
  assert.match(ja, /não peça nada/);
  const nao = s.split('\n').find((l) => l.startsWith('- Não encerrada'));
  assert.ok(nao !== undefined, 'o caso "não encerrada" sumiu');
  assert.match(nao, /^- Não encerrada: com a PR mesclada e nenhuma task aberta, peça numa linha só, com o comando pronto e o que você conferiu: `\/gabarito-mestre:encerrar <ID> <PR>`\. Sem isso, não peça ainda\.$/);
});

test('skill-encerrar-estado-entregue: o painel.mjs estado traz estado.entregue null com a entrega aberta e {id, versao} com entrega.encerrada vigente, como o texto diz; a frase "<ID> entregue" é do texto, não do estado', () => {
  const dir = repoTemp();
  const painel = () => {
    const r = spawnSync(process.execPath, [PAINEL, 'estado', '--entrega', 'GM-10'], { cwd: dir, encoding: 'utf8', env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(GABARITO_|GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR)|CLAUDE_PROJECT_DIR)/.test(k))) });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    return JSON.parse(r.stdout);
  };
  assert.equal(painel().estado.entregue, null, 'aberta: null');
  const d = join(dir, '.harness', 'entregas', 'GM-10');
  const r = diario.append(d, 'loop', { ts: new Date().toISOString(), autor: 't@t', sessao: 'loop', agente: 'orquestrador', tipo: 'entrega.encerrada', dados: { entrega: 'GM-10', pr: 5, via: 'dono', mergeado_em: new Date().toISOString(), versao: '2.9.0' } });
  assert.ok(r.ok && r.gravado === 'evento', JSON.stringify(r));
  assert.deepEqual(painel().estado.entregue, { id: 'GM-10', versao: '2.9.0' }, 'encerrada: preenchido');
  assert.doesNotMatch(JSON.stringify(painel().estado), /GM-10 entregue/, 'a frase "<ID> entregue" não está no estado');
  assert.doesNotMatch(ENCERRAR(), /mostra "<ID> entregue"/);
});

test('skill-encerrar-entrega-encerrada-nao-espera: com esperar{entrega_encerrada} não há o que esperar e o turno acaba (nunca "espere")', () => {
  const ja = ENCERRAR().split('\n').find((l) => l.startsWith('- Já encerrada'));
  assert.match(ja, /Com `esperar\{entrega_encerrada\}` não há o que esperar: encerre o turno/);
  assert.doesNotMatch(ja, /(?<!não há o que )espere/i);
  // o que o texto cita é o que o núcleo devolve
  const src = readFileSync(LOOP, 'utf8');
  assert.match(src, /acao: \{ tipo: 'esperar', motivo: 'entrega_encerrada' \}/);
});

test('skill-encerrar-segue-do-dono: diz que o encerrar é do dono nesta versão e que o modelo não o grava; a skill encerrar e o loop ficam iguais em bytes', () => {
  const s = ENCERRAR();
  assert.match(s, /Nesta versão quem encerra a entrega é o dono, digitando `\/gabarito-mestre:encerrar <ID> <PR>`/);
  assert.match(s, /a skill `encerrar` não mudou, e você não grava o encerramento/);
  assert.doesNotMatch(s, /delega/i, 'o texto não ensina a delegação que saiu da 2.9.0');
  assert.equal(sha(join(PLUGIN, 'skills', 'encerrar', 'SKILL.md')), '315fbe1fa3faca1f1a56e52972554068f9119c90f0b3befe10e77abcd4e7c87d');
  assert.equal(readFileSync(join(PLUGIN, 'skills', 'encerrar', 'SKILL.md')).length, 4531);
});

test('skill-loop-remete: a SKILL.md, no passo despachar, remete a fila-e-vaga.md para os pedidos do dono antes do 1º iniciar, e segue em 80 linhas e 20.945 bytes', () => {
  const skill = le('skills', 'gabarito-loop', 'SKILL.md');
  const despachar = skill.split('\n').find((l) => l.startsWith('   - `despachar` ('));
  assert.ok(despachar !== undefined, 'o passo despachar sumiu da skill');
  assert.ok(despachar.includes('Antes do 1º `iniciar`: pedidos do dono, `fila-e-vaga.md`.'), 'a remissão aos pedidos do dono sumiu do passo despachar');
  assert.ok(despachar.indexOf('Despache **só** os itens de `proxima`') < despachar.indexOf('pedidos do dono'), 'a remissão vem na regra de despachar, depois dos itens do proxima');
  // o que a remissão aponta existe: o anexo está na pasta da skill e a seção que ele abre é a dos pedidos
  assert.ok(existsSync(join(PLUGIN, 'skills', 'gabarito-loop', 'fila-e-vaga.md')));
  assert.equal([...ANEXO.matchAll(/^## (.+)$/gm)][0][1], 'Pedidos do dono no começo');
  assert.ok(Buffer.byteLength(skill) <= 20_945, `SKILL.md tem ${Buffer.byteLength(skill)} bytes (limite 20.945)`);
  assert.ok(skill.split('\n').length - 1 <= 80, `SKILL.md tem ${skill.split('\n').length - 1} linhas (limite 80)`);
});

// ── a referência: chaves e comandos ──────────────────────────────────────────────────────────────────

test('referencia-cita-as-chaves: contexto.pouso_sem_entrega e gates.rapidos, cada uma com a fonte certa; nenhuma chave sem efeito, e nenhuma delegação', () => {
  const s = CHAVES();
  const pouso = item('contexto.pouso_sem_entrega');
  const rapidos = item('gates.rapidos');
  assert.match(pouso, /\(`gates\/src\/limite-contexto\.ts`; `harness\.config\.json`\)/);
  assert.match(rapidos, /\(`gates\/lib\/rapidos\.mjs`; `harness\.config\.json`\)/);
  for (const f of ['src/limite-contexto.ts', 'lib/rapidos.mjs']) assert.ok(existsSync(join(GATES, f)), f);
  assert.match(readFileSync(join(GATES, 'src', 'limite-contexto.ts'), 'utf8'), /pouso_sem_entrega/);
  assert.match(readFileSync(join(GATES, 'lib', 'rapidos.mjs'), 'utf8'), /gates\?\.rapidos/);
  // toda chave citada existe: contexto.* é do CONTEXTO_PADRAO, gates.* é suites ou rapidos
  const chaves = [...s.matchAll(/`(contexto|gates)\.([a-z_]+)`/g)].map((m) => [m[1], m[2]]);
  assert.ok(chaves.length >= 2);
  for (const [grupo, nome] of chaves) {
    if (grupo === 'contexto') assert.ok(Object.hasOwn(CONTEXTO_PADRAO, nome), `contexto.${nome} não existe`);
    else assert.ok(['suites', 'rapidos'].includes(nome), `gates.${nome} não existe`);
  }
  assert.doesNotMatch(s, /delega/i, 'a delegação saiu desta versão');
  assert.doesNotMatch(REFERENCIA, /\bdelegacao\b/i);
});

test('referencia-pouso-so-origin: a chave vale lida de origin/HEAD, nunca da config local; false por padrão, como o CONTEXTO_PADRAO', () => {
  const p = item('contexto.pouso_sem_entrega');
  assert.equal(CONTEXTO_PADRAO.pouso_sem_entrega, false);
  assert.match(p, /Booleano, `false` por padrão/);
  assert.match(p, /Só vale lido de `origin\/HEAD`: a config da árvore local nunca a liga/);
  assert.doesNotMatch(p, /vale da config local/i);
  assert.match(p, /valor que não é booleano vale `false`, com aviso/);
});

test('referencia-pouso-forma-reduzida: o pouso sem loop só avisa (nunca limpa), 1 vez por conversa, e diz como desligar', () => {
  const p = item('contexto.pouso_sem_entrega');
  assert.match(p, /Nesta versão o mod \*\*só avisa\*\*/);
  assert.match(p, /diz 1 vez por conversa o motivo e o comando `\/clear` para o dono digitar/);
  assert.match(p, /\*\*Nunca limpa\*\*, nem abre turno/);
  assert.match(p, /o mod não enxerga comando em segundo plano nem pergunta aberta, então o aviso pede ao dono que os confira e que guarde antes o que precisar continuar/);
  assert.match(p, /Só avisa onde o dono pode digitar: sessão interativa ou app desktop; em `claude -p` o mod se cala/);
  assert.match(p, /Com agente vivo ou `\.harness\/PAUSAR` não manda limpar: diz o motivo \(a pausa vem dita como pausa, não como loop pausado\), 1 vez por conversa/);
  assert.match(p, /O `\/clear` troca a sessão, e a conversa nova avisa de novo/);
  assert.match(p, /Ligada, vale na conversa \*\*sem loop\*\* \(sem entrega, ou entrega sem `plano\.json`\) em repositório com onboarding/);
  assert.match(p, /Para desligar: `false` \(ou tirar a chave\) na config que chega a `origin\/HEAD`/);
});

test('referencia-pouso-limite-inteiro: o limite do aviso é o do pouso com loop, contexto.max_tokens ou X % da janela, o que vier primeiro, como a adocao.md §3 diz', () => {
  const p = item('contexto.pouso_sem_entrega');
  assert.match(p, /quando o contexto chega ao limite do pouso \(o mesmo do pouso com loop: `contexto\.max_tokens` ou X % da janela, o que vier primeiro, `adocao\.md §3`\)/);
  assert.doesNotMatch(p, /o mesmo X %/, 'o X % sozinho esconde o max_tokens');
  assert.ok(Object.hasOwn(CONTEXTO_PADRAO, 'max_tokens'), 'contexto.max_tokens não existe');
  const adocao = readFileSync(join(PLUGIN, 'reference', 'adocao.md'), 'utf8');
  assert.match(adocao, /em `contexto\.max_tokens` ou em X % da janela[^\n]*\*\*o que vier primeiro\*\*/, 'a adocao.md §3 não diz o limite como a referência cita');
});

test('referencia-rapidos-sem-promessa: gates.rapidos diz a fonte (commit base), que a recusa tem código próprio sem repetir a lista que muda, e os tetos que o código tem, e que este repositório não a declara', () => {
  const r = item('gates.rapidos');
  assert.match(r, /lida do commit base \(nunca da árvore de trabalho\)/);
  assert.match(r, /Lista `\{nome, cmd\}`, a forma de `gates\.suites`, lida do commit base/);
  assert.match(r, /O `concluir` do loop roda cada comando na worktree da task antes de gravar e recusa, sem gravar nada,/);
  // a forma é a de gates.suites (a mesma normalização) e o concluir roda na worktree antes de gravar
  assert.match(readFileSync(join(GATES, 'lib', 'rapidos.mjs'), 'utf8'), /normalizarSuites/);
  assert.match(readFileSync(join(GATES, 'scripts', 'loop.mjs'), 'utf8'), /cada comando roda na worktree[^\n]*\n?[^\n]*Toda recusa vem antes de gravar: nada é gravado/);
  assert.match(r, /recusa, sem gravar nada, com um código próprio \(`rapido_vermelho` e `rapido_lento` entre eles\)/);
  assert.doesNotMatch(r, /arvore_suja|rapidos_invalidos|rapido_mudou_arvore|head_fora_da_branch|config_ilegivel/, 'a lista de recusas é do gates.md: aqui ela só envelheceria');
  assert.match(r, /A lista de recusas e o que cada uma quer dizer mudam com a checagem: `reference\/gates\.md`/);
  const fonte = readFileSync(join(GATES, 'scripts', 'loop.mjs'), 'utf8');
  for (const cod of ['rapido_vermelho', 'rapido_lento']) assert.ok(fonte.includes(`'${cod}'`), `${cod} não existe no loop.mjs`);
  assert.match(r, /que valem sempre: o comando que passa deles é morto, não se espera a saída/);
  const rap = readFileSync(join(GATES, 'lib', 'rapidos.mjs'), 'utf8');
  assert.match(rap, /TETO_CMD_MS = 60_000/);
  assert.match(rap, /TETO_TOTAL_MS = 90_000/);
  assert.match(r, /tetos de 60 s por comando e 90 s no total/);
  assert.match(r, /Sem a chave nada muda/);
  assert.match(r, /\*\*Este repositório não a declara\.\*\*/);
  const cfg = JSON.parse(readFileSync(join(RAIZ, 'harness.config.json'), 'utf8'));
  assert.equal(cfg.gates?.rapidos, undefined, 'este repositório declara gates.rapidos: o texto mente');
  assert.match(r, /`reference\/gates\.md`, "Checagem rápida antes do review"/);
  assert.match(readFileSync(join(PLUGIN, 'reference', 'gates.md'), 'utf8'), /### 8\. Checagem rápida antes do review/);
});

test('referencia-veredito-entrega: forma do comando, sha do HEAD, relatório sem link, só aviso nesta versão, repassar o aviso_review e a ordem registro, veredito-entrega, decidir', () => {
  const v = item('veredito-entrega');
  assert.match(v, /`loop\.mjs veredito-entrega APROVADO\|REPROVADO --sha <sha> --rodada <n> --blocker <n> --major <n> --relatorio <arquivo>` grava `veredito\.entrega`/);
  assert.match(v, /o sha é o HEAD do checkout onde roda e o relatório é um arquivo dentro dele, sem link/);
  assert.match(v, /o `entrega\.mjs decidir` só avisa: sem APROVADO do HEAD, soma `aviso_review` à saída, e a decisão e o rc são os de antes; o bloqueio vem na versão seguinte/);
  assert.match(v, /Repasse o `aviso_review` ao dono/);
  assert.match(v, /A ordem é `registro`, depois `veredito-entrega`, depois `decidir`: o `registro` commita, o HEAD muda, e um APROVADO gravado antes dele deixa de valer/);
  assert.match(v, /O comando não prova quem fez o review/);
  // o campo e o comando existem no código
  assert.match(readFileSync(join(GATES, 'scripts', 'entrega.mjs'), 'utf8'), /aviso_review/);
  const dir = repoTemp();
  const r = cli(dir, ['veredito-entrega']);
  assert.equal(r.rc, 2, r.out);
});

test('referencia-metricas: comando, só leitura, por entrega, "não sei" nunca 0, sem pessoa nem sessão; roda contra o loop.mjs real', () => {
  const m = item('metricas');
  assert.match(m, /`loop\.mjs metricas \[--entrega <ID>\] \[--json\]`, só leitura: por entrega, a partir do diário/);
  assert.match(m, /Sem `--entrega`, toda entrega com diário/);
  assert.match(m, /Diário que não se lê vira "não sei" \(nunca 0\)/);
  assert.match(m, /Não traz pessoa nem sessão/);
  const dir = repoTemp();
  assert.equal(cli(dir, argsDoPedido({ categoria: 'custo' })).rc, 0, 'um diário para o metricas ler');
  const r = cli(dir, ['metricas', '--entrega', 'GM-10', '--json']);
  // o que o texto diz que o comando mostra é a lista, na ordem, dos campos reais do --json
  const lista = m.match(/a partir do diário, (.+)\. Sem `--entrega`/);
  assert.ok(lista !== null, 'a lista do que o metricas mostra sumiu');
  const MOSTRA = { 'o tempo com agente': ['com_agente_s'], 'o parado por causa': ['parado_por_causa'], 'o que esperou o dono': ['esperou_o_dono_s'], 'as rodadas': ['rodadas'], 'as reprovações por categoria': ['reprovacoes', 'por_categoria'] };
  assert.deepEqual(lista[1].split(/, | e (?=as reprova)/), Object.keys(MOSTRA), 'a lista do texto, item a item e na ordem');
  assert.ok(r.j !== null, r.out);
  const campo = r.j.metricas?.[0] ?? r.j.entregas?.[0] ?? r.j;
  for (const caminho of Object.values(MOSTRA)) assert.ok(caminho.reduce((o, k) => o?.[k], campo) !== undefined, `o --json não tem ${caminho.join('.')}: ${r.out}`);
  assert.ok(r.rc === 0 || r.rc === 1, `o comando não existe? ${r.out}`);
  assert.doesNotMatch(r.out, /comando desconhecido|unknown command/i);
  assert.ok(r.j !== null, r.out);
});

test('referencia-categorias: a flag --categorias lista as categorias de formas.ts, de 1 a 5, no REPROVADO com grave; opcional nesta versão, exigida na seguinte', () => {
  const c = item('--categorias');
  const lista = c.match(/: ((?:`[a-z_]+`(?:, )?)+)\./);
  assert.ok(lista !== null, 'lista ausente');
  assert.deepEqual([...lista[1].matchAll(/`([a-z_]+)`/g)].map((x) => x[1]), [...CATEGORIAS_DE_ACHADO]);
  assert.equal(CATEGORIAS_POR_VEREDITO_MAX, 5);
  assert.match(c, /De 1 a 5 categorias da lista fechada de `CATEGORIAS_DE_ACHADO`/);
  assert.match(c, /Grava `review\.categorias` depois do REPROVADO com BLOCKER ou MAJOR; no APROVADO a flag é ignorada/);
  assert.match(c, /É opcional nesta versão: o REPROVADO com BLOCKER ou MAJOR sem ela é gravado, com aviso, e a categoria passa a ser exigida na versão seguinte/);
});
