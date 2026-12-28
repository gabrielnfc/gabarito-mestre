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

const AQUI = dirname(fileURLToPath(import.meta.url));
const GATES = join(AQUI, '..');
const PLUGIN = join(GATES, '..');
const RAIZ = join(PLUGIN, '..', '..');
const LOOP = join(GATES, 'scripts', 'loop.mjs');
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
  assert.match(s, /simule os despachos/);
  assert.match(s, /de uma vez, 1 `anotar` por item/);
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

test('skill-pedidos-comando-roda: o anotar do texto, com cada uma das 5 categorias, roda contra o loop.mjs real e grava a dúvida; categoria fora da lista é recusada', () => {
  const linha = PEDIDOS().split('\n').find((l) => l.startsWith('`node "${CLAUDE_PLUGIN_ROOT}/gates/scripts/loop.mjs" anotar'));
  assert.ok(linha !== undefined, 'comando de anotar ausente');
  const cmd = linha.match(/^`node "\$\{CLAUDE_PLUGIN_ROOT\}\/gates\/scripts\/loop\.mjs" (anotar [^`]+)`$/);
  assert.ok(cmd !== null, linha);
  const dir = repoTemp();
  for (const c of DO_DONO) {
    const args = palavras(cmd[1].replace('<a pergunta, em 1 linha>', `"pergunta ${c}"`));
    const preenchido = [];
    let opcoes = 0;
    for (let i = 0; i < args.length; i++) {
      let p = args[i];
      if (p === '<categoria>') p = c;
      else if (p === '<id>') p = 'sessao-teste';
      else if (p === '<rótulo>') p = `opcao ${++opcoes}`;
      preenchido.push(p);
    }
    assert.deepEqual(preenchido.filter((p) => /<[^>]+>/.test(p)), [], `placeholder sem preencher: ${preenchido}`);
    const r = cli(dir, preenchido);
    assert.equal(r.rc, 0, `${c}: ${r.out}`);
  }
  // o que o comando gravou: 1 dúvida por categoria, com a categoria (sem ela a dúvida ficaria sem categoria e o dono não a distingue)
  const notas = diario.ler(join(dir, '.harness', 'entregas', 'GM-10')).filter((e) => e.tipo === 'duvida.aberta');
  assert.deepEqual(notas.map((e) => e.dados.categoria).sort(), [...DO_DONO].sort());
  assert.deepEqual(notas.map((e) => e.dados.texto).sort(), DO_DONO.map((c) => `pergunta ${c}`).sort());
  const ruim = cli(dir, ['anotar', '--tipo', 'duvida', '--categoria', 'x_inexistente', '--texto', 'p', '--opcao', 'a', '--opcao', 'b', '--sessao', 'sessao-teste']);
  assert.notEqual(ruim.rc, 0, 'categoria inventada tem de ser recusada');
});

test('skill-pedidos-opcoes-e-fila: de 2 a 4 --opcao com a recomendada marcada, e o item aparece na fila', () => {
  const s = PEDIDOS();
  assert.match(s, /De 2 a 4 `--opcao`, a sua recomendação com "\(recomendado\)"/);
  assert.match(s, /`fila listar` e o painel mostram os itens/);
  assert.match(s, /Dúvida que só nasce no meio da entrega segue o `anotar` de sempre, na hora/);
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
  assert.match(s, /`painel\.mjs estado --entrega <ID>` mostra "<ID> entregue"/);
  assert.match(s, /o `proxima` devolve `esperar` com `motivo: entrega_encerrada`/);
  const ja = s.split('\n').find((l) => l.startsWith('- Já encerrada'));
  assert.ok(ja !== undefined, 'o caso "já encerrada" sumiu');
  assert.match(ja, /não peça nada/);
  const nao = s.split('\n').find((l) => l.startsWith('- Não encerrada'));
  assert.ok(nao !== undefined, 'o caso "não encerrada" sumiu');
  assert.match(nao, /peça numa linha só, com o comando pronto e o que você conferiu: `\/gabarito-mestre:encerrar <ID> <PR>` \(PR mesclada, nenhuma task aberta\)/);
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

test('skill-loop-tamanho: SKILL.md da gabarito-loop fica igual em bytes (20.943 de 20.945)', () => {
  const arq = join(PLUGIN, 'skills', 'gabarito-loop', 'SKILL.md');
  assert.equal(readFileSync(arq).length, 20943);
  assert.equal(sha(arq), 'd02177133049ab4d417c1537e747cd5f4553c43acbbb647a27242bd30f67194b');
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
  assert.match(p, /o mod não enxerga comando em segundo plano nem pergunta aberta, então o aviso pede ao dono que os confira/);
  assert.match(p, /Com agente vivo ou `\.harness\/PAUSAR` não manda limpar: diz o motivo, 1 vez por conversa/);
  assert.match(p, /O `\/clear` troca a sessão, e a conversa nova avisa de novo/);
  assert.match(p, /conversa \*\*sem loop\*\* \(sem entrega, ou entrega sem `plano\.json`\) em repositório com onboarding/);
  assert.match(p, /Para desligar: `false` \(ou tirar a chave\) na config que chega a `origin\/HEAD`/);
});

test('referencia-rapidos-sem-promessa: gates.rapidos diz a fonte (commit base), os códigos de recusa e os tetos que o código tem, e que este repositório não a declara', () => {
  const r = item('gates.rapidos');
  assert.match(r, /lida do commit base \(nunca da árvore de trabalho\)/);
  assert.match(r, /`arvore_suja`, `rapido_vermelho`, `rapido_lento` ou `rapidos_invalidos`/);
  const fonte = readFileSync(join(GATES, 'scripts', 'loop.mjs'), 'utf8');
  for (const cod of ['arvore_suja', 'rapido_vermelho', 'rapido_lento', 'rapidos_invalidos']) assert.ok(fonte.includes(`'${cod}'`), `${cod} não existe no loop.mjs`);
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
  assert.match(m, /`loop\.mjs metricas \[--entrega <ID>\] \[--json\]`, só leitura/);
  assert.match(m, /Sem `--entrega`, toda entrega com diário/);
  assert.match(m, /Diário que não se lê vira "não sei" \(nunca 0\)/);
  assert.match(m, /Não traz pessoa nem sessão/);
  const dir = repoTemp();
  const r = cli(dir, ['metricas', '--entrega', 'GM-10', '--json']);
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
