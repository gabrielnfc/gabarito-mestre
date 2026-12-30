/**
 * Skill sem comando em variável (GM-10, REQ-LOOP-3, D-1).
 * Em zsh, `$VAR` com argumentos não separa palavras: `L="node --version"; $L` dá exit 127.
 * Texto de skill, agente, comando, reference e template usa o comando inteiro.
 *
 * MUTAÇÕES PRESCRITAS (JSON em .superpowers/sdd/2026-11-03-e2-loop/task-29-mut.json):
 *  M1  volta `LOOP=` e `$LOOP proxima` ⇒ `skills-sem-comando-em-variavel` falha
 *  M2  só `$LOOP reabrir` na linha 48 ⇒ `skills-sem-comando-em-variavel` falha
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { montar, rodar, eventosDe, ENV_GIT } from './_adaptador-helpers.mjs';
import { register as registrarMod } from '../../mod/gabarito.mjs';
import { comRecibo, recibo as reciboDoCli } from '../scripts/loop-recibo.mjs';
import { mostrarSessao, TERMINAIS_MEDIDOS } from '../lib/terminal.mjs';

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

function md(dir, recursivo) {
  const base = join(PLUGIN, dir);
  if (!existsSync(base)) return [];
  const out = [];
  const anda = (d) => {
    for (const nome of readdirSync(d)) {
      const p = join(d, nome);
      if (statSync(p).isDirectory()) { if (recursivo) anda(p); }
      else if (dir === 'templates' || nome.endsWith('.md')) out.push(p);
    }
  };
  anda(base);
  return out;
}

const ARQUIVOS = [
  ...md('skills', true), ...md('agents', false), ...md('commands', false),
  ...md('reference', false), ...md('templates', true),
];

const ATRIBUICAO = /^\s*[A-Z_]{2,}="?[a-z]+ /;
const USO = /\$[A-Z_]{2,} +[a-z<-]/;

test('skills-sem-comando-em-variavel', () => {
  assert.ok(ARQUIVOS.length > 0, 'nenhum arquivo varrido');
  const achados = [];
  for (const f of ARQUIVOS) {
    readFileSync(f, 'utf8').split('\n').forEach((linha, i) => {
      if (ATRIBUICAO.test(linha) || USO.test(linha)) achados.push(`${relative(PLUGIN, f)}:${i + 1}: ${linha.trim()}`);
    });
  }
  assert.deepEqual(achados, [], `comando em variável (zsh não separa $VAR):\n${achados.join('\n')}`);
});

test('regex-pega-o-que-deve-e-poupa-o-legitimo', () => {
  for (const ruim of ['LOOP="node x.mjs"', '$LOOP proxima --vivos 1', '$LOOP reabrir <task>', '  CMD=node foo']) {
    assert.ok(ATRIBUICAO.test(ruim) || USO.test(ruim), ruim);
  }
  for (const bom of ['cd "$TMPDIR" && ls', 'TMPDIR=/x/y', 'export PORT=3000', 'use $HOME/bin', '${CLAUDE_PLUGIN_ROOT}/x']) {
    assert.ok(!ATRIBUICAO.test(bom) && !USO.test(bom), bom);
  }
});

// ---- Costura (P9): o comando da skill roda de verdade no shell, com a raiz do plugin com espaço no caminho.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, symlinkSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

const FONTES = ['skills/gabarito-loop/SKILL.md', 'skills/gabarito-conformidade/SKILL.md', 'commands/gabarito.md'];
const CMD_LOOP = /node "?\$\{CLAUDE_PLUGIN_ROOT\}\/gates\/scripts\/loop\.mjs"?[^`\n]*/g;

/** Todo `node ${CLAUDE_PLUGIN_ROOT}/gates/scripts/<x>.mjs` das fontes: o caminho precisa estar entre aspas. */
function extrairComandosLoop(ref = '1:1') {
  const out = [];
  for (const rel of FONTES) {
    for (const m of readFileSync(join(PLUGIN, rel), 'utf8').matchAll(CMD_LOOP)) {
      // Placeholders viram valores de forma válida (`<E|A>` ⇒ E); o que sobrar vira `x`, senão `<`/`>` são redirecionamento no shell.
      const cmd = m[0].replace(/\s+#.*$/, '').replace(/<E\|A>/g, 'E').replace(/<sessao>:<seq>/g, ref)
        .replace(/<n>/g, '1').replace(/<tipo>/g, 'ideia').replace(/<task>/g, 'T1').replace(/<[^<>]*>/g, 'x').trim();
      out.push({ rel, cmd });
    }
  }
  return out;
}

function shellsDisponiveis() {
  return ['bash', 'zsh'].filter((sh) => spawnSync(sh, ['-c', 'exit 0']).status === 0);
}

test('comando-da-skill-roda-de-verdade-em-bash-e-zsh', () => {
  const cmds = extrairComandosLoop();
  assert.ok(cmds.length >= 2, `extração achou ${cmds.length} comando(s) do loop.mjs; esperado >= 2`);
  const subs = cmds.map((c) => c.cmd.match(/loop\.mjs"?\s+(\S+)/)?.[1]);
  assert.ok(subs.includes('proxima') && subs.includes('reabrir'), `subcomandos achados: ${subs}`);
  const shells = shellsDisponiveis();
  assert.ok(shells.includes('bash'), 'bash ausente');
  const base = mkdtempSync(join(tmpdir(), 'skills-shell-'));
  const raiz = join(base, 'raiz com espaco');
  mkdirSync(raiz);
  symlinkSync(PLUGIN, join(raiz, 'plugin'));
  const repo = join(base, 'repo');
  mkdirSync(repo);
  assert.equal(spawnSync('git', ['init', '-q', repo]).status, 0);
  for (const sh of shells) {
    for (const { rel, cmd } of cmds) {
      const r = spawnSync(sh, ['-c', cmd], {
        cwd: repo, encoding: 'utf8',
        env: { ...process.env, CLAUDE_PLUGIN_ROOT: join(raiz, 'plugin') },
      });
      const ctx = `${sh} ${rel}: ${cmd}\nrc=${r.status} stdout=${r.stdout} stderr=${r.stderr}`;
      assert.notEqual(r.status, 127, `comando não encontrado\n${ctx}`);
      assert.ok(!/Cannot find module/.test(r.stderr), `script não achado\n${ctx}`);
      let j;
      try { j = JSON.parse(r.stdout.trim().split('\n').pop()); } catch { assert.fail(`saída sem JSON\n${ctx}`); }
      assert.equal(typeof j.ok, 'boolean', ctx);
      assert.notEqual(j.erro, 'uso', `subcomando caiu em uso\n${ctx}`);
    }
  }
});

// ---- GM-13 T15 r2: os comandos de aprendizado da skill, como escritos, gravam de verdade (entrega e evento reais; D, M e nada).
import { writeFileSync } from 'node:fs';
import * as diario from '../dist/diario.js';
import { promptDoLoop, PROMPT_LOOP_MAX } from '../scripts/loop-aprendizado.mjs';
import { CONTEXTO_PADRAO } from '../dist/limite-contexto.js';
import { ESPEC_DO_CLI } from '../scripts/loop.mjs';
import { MOTIVOS_ESPERA } from '../dist/formas.js';
import { ESPERA_MAX_MS, RENOVACOES_MAX } from '../scripts/loop-espera.mjs';

function repoComEntrega() {
  const dir = mkdtempSync(join(tmpdir(), 'skills-apr-'));
  const g = (...a) => assert.equal(spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' }).status, 0, a.join(' '));
  g('init', '-q', '-b', 'enabler/GM-10-loop');
  g('config', 'user.email', 't@t'); g('config', 'user.name', 't'); g('config', 'commit.gpgsign', 'false');
  writeFileSync(join(dir, 'README.md'), 'x\n');
  g('add', '-A'); g('commit', '-q', '-m', 'base');
  const entrega = join(dir, '.harness', 'entregas', 'GM-10');
  mkdirSync(entrega, { recursive: true });
  writeFileSync(join(entrega, 'plano.json'), JSON.stringify({ entrega: 'GM-10', tasks: [{ id: 'T1', deps: [], arquivos: ['a'] }] }));
  [['ci.resultado', { verde: true }], ['loop.parar', { motivo: 'ci_vermelho' }]].forEach(([tipo, dados], i) => {
    const r = diario.append(entrega, 'loop', { ts: new Date(Date.UTC(2026, 0, 1, 0, 0, i + 1)).toISOString(), autor: 't@t', sessao: 'loop', agente: 'orquestrador', tipo, dados });
    assert.ok(r.ok, JSON.stringify(r));
  });
  return dir;
}

test('comandos-de-aprendizado-da-skill-gravam-de-verdade-D-M-e-nada', () => {
  const cmds = extrairComandosLoop('loop:2').filter((c) => c.rel === 'skills/gabarito-loop/SKILL.md' && /loop\.mjs"? aprendizado /.test(c.cmd));
  const formas = cmds.map((c) => c.cmd.match(/aprendizado (E [DM]|nada)/)[1]);
  assert.deepEqual(formas, ['E M', 'E D', 'nada'], `comandos de aprendizado na skill: ${formas}`);
  const base = mkdtempSync(join(tmpdir(), 'skills-apr-raiz-'));
  const raiz = join(base, 'raiz com espaco');
  mkdirSync(raiz);
  symlinkSync(PLUGIN, join(raiz, 'plugin'));
  for (const sh of shellsDisponiveis()) {
    for (const { cmd } of cmds) {
      const repo = repoComEntrega();
      const r = spawnSync(sh, ['-c', cmd], { cwd: repo, encoding: 'utf8', env: { ...process.env, CLAUDE_PLUGIN_ROOT: join(raiz, 'plugin') } });
      const ctx = `${sh}: ${cmd}\nrc=${r.status} stdout=${r.stdout} stderr=${r.stderr}`;
      const j = JSON.parse(r.stdout.trim().split('\n').pop());
      assert.equal(j.ok, true, ctx);
      assert.equal(r.status, 0, ctx);
      const nada = /aprendizado nada/.test(cmd);
      const ultimo = diario.ler(join(repo, '.harness', 'entregas', 'GM-10')).at(-1);
      assert.equal(ultimo.tipo, nada ? 'aprendizado.nada' : 'aprendizado', ctx);
      if (!nada) assert.equal(ultimo.dados.status, / E D --regra/.test(cmd) ? 'D' : 'M', ctx);
    }
  }
});

// ---- Costura (P9, GM-12 T13): o comando do painel que a skill manda rodar no topo do status resolve e executa.
test('comando-do-painel-da-skill-roda-em-bash-e-zsh', () => {
  const cmd = readFileSync(join(PLUGIN, 'skills/gabarito-loop/SKILL.md'), 'utf8')
    .match(/node "\$\{CLAUDE_PLUGIN_ROOT\}\/gates\/scripts\/painel\.mjs" texto[^`\n]*/)?.[0];
  assert.ok(cmd, 'a skill não cita `painel.mjs texto`');
  const base = mkdtempSync(join(tmpdir(), 'skills-painel-'));
  const raiz = join(base, 'raiz com espaco');
  mkdirSync(raiz);
  symlinkSync(PLUGIN, join(raiz, 'plugin'));
  const repo = join(base, 'repo');
  mkdirSync(repo);
  assert.equal(spawnSync('git', ['init', '-q', repo]).status, 0);
  for (const sh of shellsDisponiveis()) {
    const r = spawnSync(sh, ['-c', cmd], {
      cwd: repo, encoding: 'utf8',
      env: { ...process.env, CLAUDE_PLUGIN_ROOT: join(raiz, 'plugin') },
    });
    const ctx = `${sh}: ${cmd}\nrc=${r.status} stdout=${r.stdout} stderr=${r.stderr}`;
    assert.notEqual(r.status, 127, `comando não encontrado\n${ctx}`);
    assert.ok(!/Cannot find module/.test(r.stderr), `script não achado\n${ctx}`);
    // Sem entrega inferida o CLI responde JSON com erro; o que não pode é cair em uso (flag mal formada).
    const ultima = r.stdout.trim().split('\n').pop() ?? '';
    if (ultima.startsWith('{')) assert.notEqual(JSON.parse(ultima).erro, 'uso', `flag caiu em uso\n${ctx}`);
  }
});

// ---- GM-13 T15: a skill do loop cita o aprendizado, o pouso sem mod e o registro; a conformidade lista os D da spec.
const SKILL_LOOP = join(PLUGIN, 'skills/gabarito-loop/SKILL.md');
const SKILL_CONF = join(PLUGIN, 'skills/gabarito-conformidade/SKILL.md');

/**
 * Frases que mandam ou afirmam o agente rodando `/clear`: um verbo de execução (imperativo "rode/execute/digite", 1ª pessoa "vou/irei",
 * ou "você roda") nos 60 caracteres antes do `/clear`, sem o dono no meio e sem negação. "peça ao dono ... que digite `/clear`" é o texto certo.
 * `\b` é ASCII no JS: nada de fronteira depois de letra acentuada.
 */
const VERBO_CLEAR = /\b(?:rode|rodar|roda|rodo|executa|execute|executar|executo|digite|digitar|digita|digito|mande|mandar|manda|use|usar|faça|fazer|vou|irei|run)\b/i;
function atribuiClearAoAgente(texto) {
  const achados = [];
  for (const frase of texto.split(/(?<=[.!?])\s+|\n/)) {
    for (const m of frase.matchAll(/\/clear/g)) {
      const antes = frase.slice(Math.max(0, m.index - 60), m.index);
      if (VERBO_CLEAR.test(antes) && !/\bdono\b/i.test(antes) && !/nunca|não|jamais/i.test(antes)) achados.push(frase.trim());
    }
  }
  return achados;
}

test('clear-clausula-pega-imperativo-e-variacoes-e-poupa-o-pedido-ao-dono', () => {
  const t = readFileSync(SKILL_LOOP, 'utf8');
  const frase = 'Nunca diga que você roda `/clear`.';
  assert.ok(t.includes(frase), 'a negativa mudou: ajuste o teste');
  for (const ruim of ['Rode `/clear` você mesmo.', 'Vou rodar `/clear` quando passar de 50 %.', 'Execute `/clear` ao pousar.', 'O agente digita `/clear`.', 'Você roda `/clear` no pouso.', 'Mande `/clear` ao pousar.']) {
    assert.equal(atribuiClearAoAgente(t.replace(frase, ruim)).length, 1, `não pegou: ${ruim}`);
  }
  for (const bom of ['Peça ao dono, em 1 linha, que digite `/clear`.', 'Nunca diga que você roda `/clear`.', 'Nunca rode `/clear` você mesmo.']) {
    assert.deepEqual(atribuiClearAoAgente(bom), [], `falso positivo: ${bom}`);
  }
});

test('skill-loop-cita-aprender-pousar-registro-loop-dinamico', () => {
  const t = readFileSync(SKILL_LOOP, 'utf8');
  // (a) aprender ⇒ fechar cada pendência antes de despachar, com os dois comandos reais
  assert.match(t, /`aprender` \(`pendencias\[\{tipo,sessao,seq\}\]`\): antes de qualquer despacho, feche cada uma/);
  assert.match(t, /loop\.mjs" aprendizado <E\|A> M --regra <t> --entra-em instantaneo,brief:implementador --gatilho <sessao>:<seq>`/);
  assert.match(t, /loop\.mjs" aprendizado <E\|A> D --regra <t> --entra-em instantaneo,brief:implementador --gatilho <sessao>:<seq> --eventos <sessao>:<seq>`/);
  assert.match(t, /\(ou `--fonte <arquivo> --numero <n>` no lugar de `--eventos`; D sem evidência o CLI recusa\)/);
  assert.match(t, /loop\.mjs" aprendizado nada --gatilho <sessao>:<seq> --motivo <t>`/);
  // (b) aprendizados[] do item vão no brief
  assert.match(t, /`aprendizados\[\]` do item vão no brief/);
  // (c) pouso sem mod: pousar + pedir /clear ao dono em 1 linha; repassa o aviso
  assert.match(t, /rode `node "\$\{CLAUDE_PLUGIN_ROOT\}\/gates\/scripts\/loop\.mjs" pousar --sessao <id>`/);
  assert.match(t, /peça ao dono, em 1 linha, que digite `\/clear`/);
  assert.match(t, /repasse o `aviso` do JSON/);
  assert.match(t, /\(`task_em_voo` ⇒ ainda não\)/);
  // Cláusula negativa (P15): nenhuma frase atribui ao agente o `/clear` (imperativo, 1ª pessoa ou sujeito explícito); ver `atribuiClearAoAgente`.
  const frasesComClear = t.split(/(?<=[.!?])\s+|\n/).filter((f) => f.includes('/clear'));
  assert.deepEqual(atribuiClearAoAgente(t), [], 'frase que atribui o /clear ao agente');
  assert.ok(frasesComClear.length >= 2, 'o texto precisa citar o /clear (pedido ao dono e negação)');
  // (d) concluir ⇒ registro (gera e commita; FX6/D1), depois Entrega
  assert.match(t, /loop\.mjs" registro`, que gera e commita o registro \(não commite à mão\); então \*\*Entrega\*\* abaixo\./);
  // (c2) MINORs do review r1: pouso só na fronteira; /clear só se o pousar passou; commit só do registro, sem `git add` largo
  assert.match(t, /na fronteira \(contexto no limite, entre tasks\), rode/);
  assert.match(t, /\(`task_em_voo` ⇒ ainda não\); se passar, peça ao dono/);
  assert.doesNotMatch(t, /git add (-A|--all|\.)(\s|`|$)/m);
  // (e) loop dinâmico (S3)
  assert.match(t, /sob `\/loop` dinâmico \(sem intervalo\)/);
});

test('skill-conformidade-lista-d-com-spec: allowed-tools com node, comando real, D marcados AVISO, erro não vira "nenhum"', () => {
  const t = readFileSync(SKILL_CONF, 'utf8');
  assert.match(t, /^allowed-tools: .*Bash\(node:\*\)$/m);
  assert.match(t, /node "\$\{CLAUDE_PLUGIN_ROOT\}\/gates\/scripts\/loop\.mjs" aprendizados --para spec`/);
  assert.match(t, /marque `AVISO` os que a spec não trata/);
  assert.match(t, /Liste cada D devolvido \(`regra`, `entrega`, `sessao:seq`\)/);
  assert.match(t, /M não entra nessa lista\./);
  assert.match(t, /Lista vazia é "nenhum D para spec"; erro/);
  assert.match(t, /erro ou `ok:false` é "aprendizados indisponíveis: <erro>", nunca "nenhum"/);
  // cláusula "não precisa de entrega" (REQ-APR-3): o comando real responde ok em repositório sem entrega
  const repo = mkdtempSync(join(tmpdir(), 'skill-conf-aprendizados-'));
  assert.equal(spawnSync('git', ['init', '-q', repo]).status, 0);
  const r = spawnSync(process.execPath, [join(PLUGIN, 'gates', 'scripts', 'loop.mjs'), 'aprendizados', '--para', 'spec'], { cwd: repo, encoding: 'utf8' });
  assert.equal(JSON.parse(r.stdout.trim().split('\n').pop()).ok, true, r.stdout + r.stderr);
  // comando real: roda em bash e zsh na costura (o extrator de FONTES cobre este arquivo)
  assert.ok(extrairComandosLoop().some((c) => c.rel === 'skills/gabarito-conformidade/SKILL.md' && /aprendizados --para spec/.test(c.cmd)), 'o comando não entrou na costura');
});

// ---- GM-13 FX8 (t6): o bullet `release_pr` da skill do loop manda o comando exato e proíbe `executar`.
test('skill-loop-release_pr-empurra-e-abre-o-pr', () => {
  const linha = readFileSync(SKILL_LOOP, 'utf8').split('\n').find((l) => l.startsWith('- `release_pr`'));
  assert.ok(linha, 'bullet release_pr ausente');
  assert.match(linha, /git push -u origin/);
  assert.match(linha, /gh pr create --base/);
  assert.match(linha, /não rode `executar`/i);
  assert.match(linha, /Nunca merge/);
  // GM-13 FX9 r3: o bullet INTEIRO por igualdade com o texto aprovado (4d24d8f); qualquer palavra trocada falha
  assert.equal(linha, "- `release_pr`: `git push -u origin HEAD` e `gh pr create --base <base> --head <branch> --title \"<entrega>: …\" --body-file <registro.md>`. Push de branch e PR não são deploy. Não rode `executar` nem `devolver`: só valem para `subir` e aqui dão `nao_subiu`. A base é a do `decidir`, mesmo que a doc do projeto diga outra; repasse o `aviso`, se vier. Negado pelo modo de permissão: dê ao dono os 2 comandos exatos e pare o turno. Se o `AGENTS.md` do projeto pedir ok para push/PR sem essa exceção (R1 da 1.1.0), não passe por cima: dê ao dono as 2 linhas completas, já preenchidas (`git push -u origin HEAD` e `gh pr create --base <base> --head <branch> --title \"…\" --body-file <registro.md>`), diga que `gabarito-instalar --atualizar` traz a R1 nova, e pare o turno. **Nunca merge.**", 'o bullet release_pr mudou');
});

// ---- GM-14 T22 (REQ-DIA-2, REQ-APR-5): a skill do loop, as regras de anotar, o comando e a nota da 2.1.0.
const COMANDO = join(PLUGIN, 'commands/gabarito.md');
const VIRADA = join(PLUGIN, 'docs/virada-2.1.md');
const AGENTS = join(PLUGIN, 'reference/AGENTS.md');
const LIMITE_LOCAL = 'Pane (lateral): a plataforma só a põe sozinha com ≥ 144 colunas (ao lado em tela cheia, acima da linha de digitar nas outras); abaixo disso o painel avisa e a Pane abre quando você pede /gabarito painel, em qualquer largura — sempre um só local';
const LIMITE_ONB = 'a plataforma só o põe sozinho com 144 colunas ou mais (ao lado da conversa em tela cheia, acima da linha de digitar nas outras); abaixo disso o painel avisa e ele abre quando você pede /gabarito painel, em qualquer largura';
const lerSkill = () => readFileSync(SKILL_LOOP, 'utf8');

/** Todo exemplo de `proxima`/`pousar` num texto: código inline `loop.mjs proxima|pousar …` ou `proxima|pousar --…`; devolve os que NÃO têm `--sessao`. */
export function exemplosSemSessao(texto) {
  const ruins = [];
  const eExemplo = (c) => /\bloop\.mjs"?\s+(proxima|pousar)(\s|$)/.test(c) || /^(proxima|pousar)\s+--/.test(c);
  let cerca = false;
  for (const linha of texto.split('\n')) {
    if (/^\s*```/.test(linha)) { cerca = !cerca; continue; }
    // linha de bloco cercado: a linha inteira é o exemplo; fora dele, só o código inline entre crases
    const trechos = cerca ? [linha] : [...linha.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]);
    for (const c of trechos) if (eExemplo(c) && !/--sessao\s/.test(c)) ruins.push(c);
  }
  return ruins;
}

test('skill-loop-proxima-e-pousar-com-sessao: todo exemplo de proxima e pousar (skill e comando) leva --sessao <id>', () => {
  for (const f of [SKILL_LOOP, COMANDO]) {
    const texto = readFileSync(f, 'utf8');
    assert.ok(/loop\.mjs"? (proxima|pousar)[^`\n]*--sessao <id>/.test(texto), `${f}: nenhum exemplo com --sessao`);
    assert.deepEqual(exemplosSemSessao(texto), [], `${f}: exemplo sem --sessao`);
  }
  // o detector pega o exemplo sem a flag (M-W10) e poupa o que a tem
  assert.deepEqual(exemplosSemSessao('rode `node "${CLAUDE_PLUGIN_ROOT}/gates/scripts/loop.mjs" proxima --vivos <n>`'), ['node "${CLAUDE_PLUGIN_ROOT}/gates/scripts/loop.mjs" proxima --vivos <n>']);
  assert.deepEqual(exemplosSemSessao('`node "${CLAUDE_PLUGIN_ROOT}/gates/scripts/loop.mjs" pousar`'), ['node "${CLAUDE_PLUGIN_ROOT}/gates/scripts/loop.mjs" pousar']);
  assert.deepEqual(exemplosSemSessao('só então `proxima --vivos <n>`.'), ['proxima --vivos <n>']);
  assert.deepEqual(exemplosSemSessao('`node "x/loop.mjs" proxima --vivos <n> --sessao <id>` e `pousar` nunca vem sozinho'), []);
  // bloco cercado (o exemplo canônico que o orquestrador copia): sem a flag falha, com ela passa
  const sem = 'node "${CLAUDE_PLUGIN_ROOT}/gates/scripts/loop.mjs" proxima --vivos <n>   # n = vivos';
  assert.deepEqual(exemplosSemSessao('```bash\n' + sem + '\n```\n'), [sem]);
  assert.deepEqual(exemplosSemSessao('```bash\n' + sem.replace('<n> ', '<n> --sessao <id> ') + '\n```\n'), []);
  assert.equal(exemplosSemSessao(lerSkill().replace(' --sessao <id>   # n =', '   # n =')).length, 1);
  // a flag existe de verdade no CLI (nome conferido contra o cabeçalho de loop.mjs)
  const cli = readFileSync(join(PLUGIN, 'gates/scripts/loop.mjs'), 'utf8');
  assert.match(cli, /proxima: \{ pos: 0, flags: \['entrega', 'vivos', 'sessao'\] \}/);
  assert.match(cli, /pousar: \{ pos: null, flags: \['entrega', 'sessao'\] \}/);
});

test('skill-loop-cita-anotar-cinco-tipos: a seção "Anotar na hora" traz o comando e os cinco tipos; o comando grava de verdade', () => {
  const t = lerSkill();
  const secao = t.split('\n## ').find((s) => s.startsWith('Anotar na hora'));
  assert.ok(secao, 'seção "Anotar na hora" ausente');
  for (const tipo of ['ideia', 'desvio', 'assunto', 'duvida', 'pendencia']) assert.ok(secao.includes('`' + tipo + '`'), `tipo ${tipo} ausente`);
  assert.match(secao, /2 a 4 `--opcao <rótulo>`/);
  assert.match(secao, /suas\*\* palavras/);
  // GM-15 T35 (r.13): a skill ensina que pendência do orquestrador vai ao plano ou à retomada, e como fechar a antiga
  assert.match(secao, /`pendencia` o CLI recusa/);
  assert.match(secao, /plano \(plano\.json, brief da task\) ou à retomada/);
  assert.match(secao, /anotar --fechar <sessao>:<seq>/);
  assert.match(secao, /loop\.mjs" anotar --tipo <tipo> --texto <t> --sessao <id>`/);
  // o comando como escrito grava uma `nota` (bash e zsh, caminho com espaço)
  const cmd = secao.match(/node "\$\{CLAUDE_PLUGIN_ROOT\}\/gates\/scripts\/loop\.mjs" anotar[^`\n]*/)[0]
    .replace('<tipo>', 'ideia').replace('<t>', 'ligar para o banco').replace('<id>', 'sessao-1'); // GM-15 T35 (r.13): pendência do orquestrador recusa
  const base = mkdtempSync(join(tmpdir(), 'skills-anotar-'));
  const raiz = join(base, 'raiz com espaco');
  mkdirSync(raiz);
  symlinkSync(PLUGIN, join(raiz, 'plugin'));
  for (const sh of shellsDisponiveis()) {
    const repo = repoComEntrega();
    const r = spawnSync(sh, ['-c', cmd.replace('ligar para o banco', "'ligar para o banco'")], { cwd: repo, encoding: 'utf8', env: { ...process.env, CLAUDE_PLUGIN_ROOT: join(raiz, 'plugin') } });
    const ctx = `${sh}: ${cmd}\nrc=${r.status} stdout=${r.stdout} stderr=${r.stderr}`;
    assert.equal(JSON.parse(r.stdout.trim().split('\n').pop()).ok, true, ctx);
    const nota = diario.ler(join(repo, '.harness', 'entregas', 'GM-10')).filter((e) => e.tipo === 'nota').at(-1);
    assert.equal(nota?.dados?.tipo, 'ideia', ctx);
    assert.equal(nota?.dados?.texto, 'ligar para o banco', ctx);
  }
});

test('skill-loop-nao-cola-painel-texto: com o painel visível a skill proíbe colar painel.mjs texto; o comando só vale sem mod ou oculto', () => {
  const t = lerSkill();
  const i = t.indexOf('Com o painel visível (mod), **não cole** a saída de `painel.mjs texto` na conversa');
  const j = t.indexOf('Status ao dono: comece por `node');
  assert.ok(i >= 0, 'a proibição de colar sumiu');
  assert.ok(j > i, 'o comando do painel precisa vir DEPOIS da condição');
  assert.match(t.slice(i, j), /Sem mod ou com o painel oculto \(`\/gabarito painel ocultar`\):\n$/);
  assert.equal(t.split('painel.mjs" texto').length - 1, 1, 'um só comando do painel na skill');
});

test('skill-loop-description-com-task-e-modelo: despacho com a descricao do item e iniciar --modelo; spike entra como implementador', () => {
  const t = lerSkill();
  assert.match(t, /`iniciar <task> <papel> --modelo <modelo do item>`/);
  assert.match(t, /\(spike entra como `implementador`: `iniciar T0 spike` recusa\)/);
  assert.match(t, /`descricao` do item, sem mudar\. Ela é "<task> <resto>": o 1º token é o id da task\./);
  const cli = readFileSync(join(PLUGIN, 'gates/scripts/loop.mjs'), 'utf8');
  assert.ok(cli.includes('descricao: `${item.task} ${item.papel}`'), 'a descricao do item mudou');
  assert.match(cli, /iniciar: \{ pos: 2, flags: \['entrega', 'sessao', 'modelo', 'executor', 'motivo'\] \}/);
  assert.ok(t.includes('--executor orquestrador --motivo'), 'a skill não cita o desvio --executor orquestrador --motivo');
});

test('skill-loop-prompt-ponteiro: o wakeup do /loop usa o `prompt_loop` do pousar (ponteiro de até 300 caracteres), nunca o instantâneo; pedir limpar e push, pendente não despacha (GM-26 T10, REQ-TOK-1)', () => {
  const t = lerSkill();
  assert.match(t, /- `pousar` \(com `--sessao`, no limite do contexto: `contexto\.max_tokens` ou `x` % da janela, o que vier primeiro\): nesta ordem, `node "\$\{CLAUDE_PLUGIN_ROOT\}\/gates\/scripts\/loop\.mjs" pousar --sessao <id>`;/);
  assert.match(t, /arme o wakeup do `\/loop` com o `prompt_loop` do JSON \(ponteiro de até 300 caracteres; o estado vem do `proxima`, nunca o `instantaneo`\)\./);
  // a frase da 2.7.0 (prompt autossuficiente com o instantâneo) deixou de valer
  assert.doesNotMatch(t, /prompt autossuficiente|1ª linha "retome a entrega|não existe arquivo de retomada/);
  // o sentido: o CLI devolve `prompt_loop` no pousar, dentro de 300, e ele manda rodar o proxima (não carrega o estado)
  const cli = readFileSync(join(PLUGIN, 'gates/scripts/loop-aprendizado.mjs'), 'utf8');
  assert.match(cli, /return \{ evento, instantaneo, prompt_loop: promptDoLoop\(c\.entrega\)/);
  assert.equal(PROMPT_LOOP_MAX, 300);
  const p = promptDoLoop('GM-26');
  assert.ok(p.length <= 300 && /loop\.mjs proxima/.test(p) && p.includes('GM-26'), p);
  assert.ok(promptDoLoop(`GM-${'9'.repeat(400)}`).length <= 300);
  // o push não é ação do dono nem do orquestrador (FIEL-14 d)
  assert.match(t, /Com o mod, ele limpa a conversa e avisa o dono por push \(o push é o aviso do mod, nunca `git push`\); sem mod, peça ao dono, em 1 linha, que digite `\/clear`\./);
  assert.doesNotMatch(t, /dê o push|dar o push|arquivo de retomada>/);
  assert.match(t, /Pouso pendente \(`\/clear` ainda não dado\): \*\*não despache nada novo\*\*\. Depois do `pousar` aceito/);
  assert.match(t, /Sem onboarding nunca há pouso pendente\./);
  assert.match(t, /O `\/clear` do pouso é feito pelo mod; sem mod é do dono/);
  // a ordem prescrita: pousar antes do wakeup antes do pedido
  const l = t.split('\n').find((x) => x.startsWith('   - `pousar` (com'));
  assert.ok(l.indexOf('pousar --sessao') < l.indexOf('arme o wakeup') && l.indexOf('arme o wakeup') < l.indexOf('peça ao dono'));
  // a regra única do CLI, citada na skill, existe: `proxima` devolve esperar/pouso_pendente
  const nucleo = readFileSync(join(PLUGIN, 'gates/src/loop.ts'), 'utf8');
  assert.match(nucleo, /motivo: 'pouso_pendente'/);
});

test('skill-decidido-antes-de-pousar: conversa suja pede `decidido` antes do pousar; o texto é do orquestrador; vale sem task em voo (GM-26 T10, REQ-POU-1)', () => {
  const t = lerSkill();
  const l = t.split('\n').find((x) => x.startsWith('   - `pousar` com `antes: "decidido"`'));
  assert.ok(l !== undefined, 'a skill não trata o `pousar` com `antes: "decidido"`');
  assert.match(l, /conversa suja \(sem base medida, como a que carregou a skill já grande\)/);
  assert.match(l, /`node "\$\{CLAUDE_PLUGIN_ROOT\}\/gates\/scripts\/loop\.mjs" decidido --sessao <id> --texto "<o que a conversa decidiu e ainda não está em arquivo, 1 linha>"`/);
  assert.match(l, /ou `--nada`/);
  assert.match(l, /sem isso o `pousar` recusa `decidido_pendente`/);
  assert.match(l, /O CLI não sabe se o texto está completo: quem responde é você\./);
  assert.match(l, /só pousa sem task em voo/);
  // o sentido: o CLI devolve `antes: 'decidido'`, recusa `decidido_pendente` e o `decidido` aceita as flags que a skill usa
  const loop = readFileSync(join(PLUGIN, 'gates/scripts/loop.mjs'), 'utf8');
  assert.match(loop, /return \{ tipo: 'pousar', antes: 'decidido' \}/);
  assert.match(loop, /decidido: \{ pos: 0, flags: \['entrega', 'sessao', 'texto', 'nada'\], semValor: \['nada'\] \}/);
  assert.match(readFileSync(join(PLUGIN, 'gates/scripts/loop-aprendizado.mjs'), 'utf8'), /new Falha\('decidido_pendente'/);
});

test('skill-base-alta: `parar contexto_base_alto` mostra a `saida` ao dono, task nova espera, o texto só vale para origin/HEAD; `iniciar` recusa por papel (GM-26 T10, REQ-POU-1)', () => {
  const t = lerSkill();
  const l = t.split('\n').find((x) => x.startsWith('   - `parar{contexto_base_alto}`'));
  assert.ok(l !== undefined, 'a skill não trata o `parar contexto_base_alto`');
  assert.match(l, /\(`base`, `limite`, `janela`, `compoe`, `saida`\)/);
  assert.match(l, /Mostre a `saida` ao dono e não despache task nova/);
  assert.match(l, /revisão, correção e integração seguem/);
  assert.match(l, /A `saida` só vale para a config em `origin\/HEAD`: mudar `contexto\.\*` no seu branch não destrava, só depois do merge\./);
  // as recusas do `iniciar`, por papel, citadas na skill existem no CLI com o mesmo escopo
  assert.match(t, /`iniciar` recusa `pouso_pendente` \(todo papel\), `contexto_acima_do_limite` \(menos o revisor\) e `contexto_base_alto` \(só o implementador\)/);
  const loop = readFileSync(join(PLUGIN, 'gates/scripts/loop.mjs'), 'utf8');
  for (const c of ['pouso_pendente', 'contexto_acima_do_limite', 'contexto_base_alto']) assert.ok(loop.includes(`new Falha('${c}'`), `o CLI não recusa ${c}`);
  assert.match(loop, /return \{ tipo: 'parar', motivo: 'contexto_base_alto', base: b\.base, limite: b\.limite, janela: b\.janela, compoe: COMPOE_A_BASE, saida: textoBaseAlta\(b, ctx\.config\) \}/);
  // o limite é o de hoje, em tokens, e a skill do "Sem mod" não fala mais em 50 %
  assert.doesNotMatch(t, /perto de 50 %/);
  assert.doesNotMatch(t, /contexto ≥ `x` sem pouso/);
});

test('adocao-tabela-contexto-bate-com-o-padrao: as 5 chaves `contexto.*` da adocao.md têm o padrão do código e o CHANGELOG [2.7.1] só as 4 antigas (GM-26 T10, GM-31 T1, REQ-TOK-1)', () => {
  const adocao = readFileSync(join(PLUGIN, 'reference/adocao.md'), 'utf8');
  const changelog = readFileSync(join(PLUGIN, '..', '..', 'CHANGELOG.md'), 'utf8');
  const sec = changelog.slice(changelog.indexOf('## [2.7.1]'), changelog.indexOf('## [2.7.0]'));
  assert.deepEqual(Object.keys(CONTEXTO_PADRAO), ['max_tokens', 'folga_min', 'margem_base', 'teto_janela_pct', 'aviso_subagent', 'pouso_sem_entrega']);
  for (const [k, v] of Object.entries(CONTEXTO_PADRAO)) {
    assert.match(adocao, new RegExp(`^\\| \`contexto\\.${k}\` \\| ${v} \\|`, 'm'), `adocao.md: contexto.${k} ${v}`);
    // a seção publicada [2.7.1] não muda (só as 4 antigas); a chave nova entra na [2.7.2] (T13)
    if (k === 'aviso_subagent' || k === 'pouso_sem_entrega') assert.doesNotMatch(sec, new RegExp('contexto\\.' + k), 'CHANGELOG [2.7.1] não cita a chave nova');
    else assert.match(sec, new RegExp(`\`contexto\\.${k}\` ${v}`), `CHANGELOG [2.7.1]: contexto.${k} ${v}`);
  }
  assert.match(adocao, /63,7 mil tokens com os conectores da conta e 38,2 mil com `--strict-mcp-config`/);
  assert.match(sec, /lidas? de `origin\/HEAD`|Só vale a config de `origin\/HEAD`/);
  assert.match(sec, /### Para quem já usa[\s\S]*### Volta[\s\S]*### Limites declarados/);
  assert.match(sec, /a 2\.7\.0 pode repetir um `loop\.parar`, porque não conhece os tipos novos/);
  // GM-31 T13: a chave nova entra na [2.7.2], com o valor do código
  const s272 = changelog.slice(changelog.indexOf('## [2.7.2]'), changelog.indexOf('## [2.7.1]'));
  assert.ok(s272.length > 0, 'CHANGELOG sem a [2.7.2]');
  assert.match(s272, new RegExp(`\`contexto\\.aviso_subagent\` ${CONTEXTO_PADRAO.aviso_subagent}`), 'CHANGELOG [2.7.2]: contexto.aviso_subagent com o valor do código');
});

test('skill-loop-nao-cresce', () => assert.ok(Buffer.byteLength(lerSkill()) <= 20_945)); // F15: tamanho na 2.7.0

// GM-31 T1 (REQ-FIL-1): a skill ganhou o caso `resolver` e entregou o resto a `fila-e-vaga.md`, na pasta dela; o limite de 80 linhas e de bytes vale.
test('skill-loop-resolver-remete-a-fila-e-vaga: o bullet `resolver` cita o arquivo da pasta da skill, que guarda a frase do `sombra_recusou`; a skill segue em 80 linhas', () => {
  const t = lerSkill();
  assert.ok(t.split('\n').length <= 81, `SKILL.md tem ${t.split('\n').length - 1} linhas (limite 80)`);
  const linha = t.split('\n').find((l) => l.startsWith('   - `resolver` (`itens[]`, `junto`)'));
  assert.ok(linha !== undefined, 'a skill não ensina o `resolver`');
  assert.match(linha, /trate cada item pelo `comando` dele e, no mesmo turno, siga `junto`/);
  assert.match(linha, /`sombra_recusou`: `fila-e-vaga\.md`, na pasta desta skill\./);
  const anexo = readFileSync(join(PLUGIN, 'skills/gabarito-loop/fila-e-vaga.md'), 'utf8');
  const frase = '`sombra_recusou`: a Sombra já recusou a liberação desta task e nada mudou depois (nenhum veredito, reabertura nem emenda da task): só um fato novo reabre a pergunta; até lá a task é do dono.';
  assert.ok(anexo.includes(frase), 'a frase inteira foi para o arquivo da pasta');
  assert.ok(!t.includes('a Sombra já recusou a liberação desta task'), 'e saiu da skill');
  assert.match(t, /Recusa \(`libera_teto_desligado`.*`sombra_nao_liberou`\) nada grava: siga a saída em `liberacao\.saida` ou no `aviso`, e só sem ela escale ao dono\. 2 abordagens novas/); // GM-34 T4: a recusa da Sombra no teto traz a saída (REQ-TET-1); antes dizia só "escale ao dono"
});

// GM-27 T36 (REQ-DNO-1, REQ-ESP-1): as ações novas do núcleo e as duas esperas novas, e a saída de cada recusa.
const RECUSAS_DO_ASSUMIR = ['dono_vivo', 'dona_ilegivel', 'sessao_viva_no_checkout', 'conta_nao_consultavel', 'agentes_sem_resposta', 'claude_ausente'];
const linhaDo = (t, inicio) => t.split('\n').find((l) => l.startsWith(inicio));
/** O que saiu da skill para caber nos 20.945 bytes (T36): cada frase está no anexo e não está mais na skill. */
const FRASES_QUE_SAIRAM = [
  'Sem o plugin, o script é `tools/gabarito-gates/scripts/loop.mjs`.',
  'o wakeup deve retomar o turno depois do `/clear` (ainda em verificação)',
  '1 por vez, o painel mostra o desvio e o `registro.md` o lista.',
  'Anote ao acontecer, antes de seguir o ciclo.',
  '`--vivos` conta só agente lançado e não devolvido.',
  '(config: a que está no commit, a worktree nasce dele)',
  'sugira `node "${CLAUDE_PLUGIN_ROOT}/gates/scripts/capacidade.mjs" --calibrar` (é do dono)',
];
const anexoDaSkill = () => readFileSync(join(PLUGIN, 'skills/gabarito-loop/fila-e-vaga.md'), 'utf8');

test('skill-continuar-e-assumir: a skill ensina `continuar` (segue pelo ponteiro, sem reabrir) e `assumir` (o comando inteiro), e as esperas dono_vivo e espera_declarada', () => {
  const t = lerSkill();
  const cont = linhaDo(t, '   - `continuar` (`task`, `ponteiro`):');
  assert.ok(cont !== undefined, 'a skill não ensina o `continuar`');
  assert.match(cont, /Não reabra\./);
  assert.match(cont, /`ponteiro`/);
  const ass = linhaDo(t, '   - `assumir` (`task`):');
  assert.ok(ass !== undefined, 'a skill não ensina o `assumir`');
  assert.match(ass, /`node "\$\{CLAUDE_PLUGIN_ROOT\}\/gates\/scripts\/loop\.mjs" assumir <task> --sessao <id>`/);
  const esp = linhaDo(t, '   - `esperar`:');
  assert.ok(esp !== undefined, 'a skill não ensina o `esperar`');
  assert.match(esp, /`dono_vivo`/);
  assert.match(esp, /`espera_declarada`/);
  assert.match(esp, /não toque na task/);
  // sem o comando que o `assumir` ensina, o exemplo sem sessão não passaria na regra geral
  assert.deepEqual(exemplosSemSessao(t), []);
});

test('skill-diz-a-saida-da-recusa: cada ação nova diz o que fazer quando o comando recusa, e o anexo traz a saída de cada recusa do `assumir`', () => {
  const t = lerSkill();
  const cont = linhaDo(t, '   - `continuar` (`task`, `ponteiro`):');
  assert.match(cont, /Recusa `dono_vivo`: .*espere/);
  const ass = linhaDo(t, '   - `assumir` (`task`):');
  for (const r of RECUSAS_DO_ASSUMIR) assert.ok(ass.includes(`\`${r}\``), `o \`assumir\` da skill não cita a recusa ${r}`);
  assert.match(ass, /nada grava, não repita no mesmo turno/);
  assert.match(ass, /`fila-e-vaga\.md`/);
  // GM-32 T42 (muda asserção): a espera declarada da T17 existe e a skill a oferece; GM-32 T40 (muda asserção, backlog 455): com a forma inteira (--ref e --ate), a que o CLI aceita
  assert.match(ass, /sem ela, `esperar --motivo coordenacao --ref <task> --ate <HH:MM>` ou peça ao dono\./);
  const anexo = anexoDaSkill();
  const TITULO = '## `assumir` e `continuar`: a saída de cada recusa';
  assert.ok(anexo.includes(TITULO), 'o anexo não tem a seção da saída das recusas');
  const ini = anexo.indexOf(TITULO);
  const fim = anexo.indexOf('\n## ', ini + 4);
  const sec = anexo.slice(ini, fim < 0 ? undefined : fim);
  const saidas = {
    dono_vivo: /`dono_vivo`: .*a dona.*espere/,
    dona_ilegivel: /`dona_ilegivel`: .*a solta/,
    sessao_viva_no_checkout: /`sessao_viva_no_checkout`: .*feche a outra sessão/,
    conta_nao_consultavel: /`conta_nao_consultavel`: .*`vaga registrar`/,
    agentes_sem_resposta: /`agentes_sem_resposta`: .*passou de 2 s ou saiu com erro.*repita o `assumir` depois, sem `vaga registrar`/,
    claude_ausente: /`claude_ausente`: .*não está no PATH.*repetir não resolve/,
  };
  for (const [r, re] of Object.entries(saidas)) assert.match(sec, re, `o anexo não diz a saída de ${r}`);
  // GM-32 T39 (muda asserção): a saída da dona sem processo agora anuncia o `liberar` do dono (era da 2.8.1) e o `--resume` com o id
  assert.match(sec, /gabarito-mestre:liberar <task>/, 'a saída de dona ilegível anuncia o liberar do dono (GM-32 T39)');
  assert.match(sec, /`dona_ilegivel`[^\n]*\n[^\n]*só ela a tira daí\. Volte à sessão dela \(`claude --resume <id>`: o id vem na recusa e no item `dona_ilegivel` de `fila listar`, que é do dono\), ou peça ao dono\. Se a sessão acabou, só o dono a solta, digitando `\/gabarito-mestre:liberar <task>` num terminal \(nunca em `claude -p`, nunca por você\)/);
  // GM-32 T42 (muda asserção): a espera declarada (T17) é oferecida no `dono_vivo` e no fecho
  assert.match(sec, /Sem nenhuma dessas saídas, espere a dona ou peça ao dono; a espera se declara com `esperar --motivo coordenacao` \(acima\)\./);
  assert.match(sec, /`dono_vivo`: [^\n]*esperar --motivo coordenacao --ref <task> --ate <HH:MM>/);
  assert.match(sec, /`assumir` recusado não volta em laço/);
});

/** A seção do anexo com a saída das recusas, de `continuar` e de `assumir`. */
const secaoDasSaidas = () => {
  const anexo = anexoDaSkill();
  const ini = anexo.indexOf('## `assumir` e `continuar`: a saída de cada recusa');
  const fim = anexo.indexOf('\n## ', ini + 4);
  return anexo.slice(ini, fim < 0 ? undefined : fim);
};
const sentencaDe = (t, inicio) => { const i = t.indexOf(inicio); return i < 0 ? '' : t.slice(i, t.indexOf('. ', i) + 1); };

// T36 r1: `continuar` sai também com o AGENTE vivo (depois do `/clear`); cada caso fecha de um jeito, na skill e no anexo.
test('skill-continuar-agente-vivo: com agente vivo na task, não toca na worktree, espera o hand-back e fecha com o comando do papel (concluir ou veredito)', () => {
  const cont = linhaDo(lerSkill(), '   - `continuar` (`task`, `ponteiro`):');
  const viva = sentencaDe(cont, 'Agente vivo na task:');
  assert.match(viva, /não toque na worktree, espere o hand-back e feche com o comando do papel/);
  assert.match(viva, /`concluir <task>`/);
  assert.match(viva, /`veredito`/);
  assert.doesNotMatch(viva, /siga o `ponteiro`/, 'agente vivo nunca segue o ponteiro');
  const sec = secaoDasSaidas();
  const l = sec.split('\n').find((x) => x.startsWith('- Agente vivo na task'));
  assert.ok(l !== undefined, 'o anexo não separa o caso do agente vivo');
  assert.match(l, /não toque na worktree dele/);
  assert.match(l, /Espere o hand-back/);
  assert.match(l, /`concluir <task>` para implementador e correção/);
  assert.match(l, /`veredito <task> APROVADO\|REPROVADO <rodada> <blocker> <major>` para revisor/);
  assert.match(l, /em `em_revisao` o `concluir` é inválido/);
});

test('skill-continuar-orquestrador: executor orquestrador segue o ponteiro, termina e conclui', () => {
  const cont = linhaDo(lerSkill(), '   - `continuar` (`task`, `ponteiro`):');
  assert.match(cont, /Executor orquestrador: siga o `ponteiro`, termine e `concluir <task>`\./);
  const sec = secaoDasSaidas();
  const l = sec.split('\n').find((x) => x.startsWith('- Executor orquestrador'));
  assert.ok(l !== undefined, 'o anexo não separa o caso do orquestrador');
  assert.match(l, /siga o `ponteiro`, termine e rode `concluir <task>`/);
  assert.doesNotMatch(l, /veredito/);
});

// T36 r1: `dona_ilegivel` tem 2 casos. GM-32 T39 (muda asserção; era GM-27 T19, em que o `liberar` de dona ilegível não existia): a dona sem processo sai pela própria dona (`--resume`) ou pelo dono, que a confirma com o `liberar` (REQ-DNO-1).
test('anexo-dona-ilegivel-pid-nulo: dona gravada sem processo volta à sessão com --resume <id> ou pede ao dono, e anuncia o liberar do dono (num terminal, nunca em -p)', () => {
  const l = secaoDasSaidas().split('\n').find((x) => x.startsWith('  - Dona gravada sem processo'));
  assert.ok(l !== undefined, 'o anexo não trata o `pid` nulo');
  assert.match(l, /\(`pid` nulo\)/);
  assert.match(l, /`claude --resume <id>`/);
  assert.match(l, /ou peça ao dono/);
  assert.match(l, /`\/gabarito-mestre:liberar <task>` num terminal \(nunca em `claude -p`, nunca por você\)/);
  assert.match(l, /ele encerra a sessão antiga e os agentes dela/);
});

// GM-32 T39: o texto do `liberar` (a skill) diz o caso novo, e a frase sobre onde o item aparece vale no CLI real (loop-fila.test.mjs: `fila-listar-traz-o-item-da-dona-ilegivel` e `texto-diz-onde-aparece-a-dona-ilegivel`)
test('skill-liberar-diz-a-dona-sem-processo: o corpo e a descrição citam o caso, o terminal, o fim do -p e a recusa do pid gravado', () => {
  const t = readFileSync(join(PLUGIN, 'skills', 'liberar', 'SKILL.md'), 'utf8');
  assert.match(t, /^description: .*cuja dona não tem processo legível .*Só o humano digita, num terminal/m);
  assert.match(t, /item `dona_ilegivel` de `fila listar`/);
  assert.match(t, /nunca em `claude -p`/);
  assert.match(t, /Dona com `pid` gravado, viva ou que não se leu agora, é sempre recusada\./);
  assert.match(t, /encerre a sessão antiga e os agentes dela/);
  assert.match(t, /Task em voo sem a retomada gasta é recusada \(`nao_orfa`\)/, 'a frase da T33 segue, com a exceção');
});

test('anexo-dona-ilegivel-pid-gravado: com pid gravado e leitura que falhou agora, repete o assumir depois e nunca liberar', () => {
  const l = secaoDasSaidas().split('\n').find((x) => x.startsWith('  - `pid` gravado'));
  assert.ok(l !== undefined, 'o anexo não trata o `pid` gravado');
  assert.match(l, /repita o `assumir` depois/);
  assert.match(l, /`liberar` recusa nesse caso/);
  assert.doesNotMatch(l, /`--resume`/);
});

// T36 r1: o que a base da skill tinha e saiu sem ponteiro volta, e o resto do anexo diz o sentido original.
test('skill-guarda-as-regras-de-parada: o teto só o dono libera, nunca reabra com agente vivo e `corrigindo` sem `sugestao`', () => {
  const t = lerSkill();
  assert.match(t, /O teto de rodadas só o dono libera \(ou a Sombra, com o flag em origin e dentro dos freios acima\)\./);
  const pausa = t.slice(t.indexOf('## Pausa'), t.indexOf('## Sem mod'));
  assert.match(pausa, /por task em voo e só\nentão `proxima --vivos <n> --sessao <id>`\. Nunca reabra com agente vivo\./);
  const bloq = linhaDo(t, '   - `parar{bloqueio_guarda}`');
  assert.match(bloq, /Em `corrigindo` não há `sugestao`: escale ao dono\./);
});

test('anexo-esperas-e-plano: plano_nao_executavel diz qual config vale e a espera sem saída é esperar a dona ou pedir ao dono (a declaração é da 2.8.1)', () => {
  const anexo = anexoDaSkill();
  const plano = anexo.split('\n').find((x) => x.startsWith('- `esperar{plano_nao_executavel}`'));
  assert.ok(plano !== undefined, 'o anexo perdeu o plano_nao_executavel');
  assert.match(plano, /\(config: a que está no commit, a worktree nasce dele\)/);
  assert.match(plano, /mostre o `aviso` ao dono e pare o turno/);
  assert.doesNotMatch(plano, /corrija o plano ou a config/);
  assert.match(secaoDasSaidas(), /espere a dona ou peça ao dono; a espera se declara com `esperar --motivo coordenacao`/); // GM-32 T42 (muda asserção)
});

test('skill-no-limite-de-bytes: a skill segue em 80 linhas e 20.945 bytes com as ações novas, e o texto que saiu dela está no anexo', () => {
  const t = lerSkill();
  assert.ok(Buffer.byteLength(t) <= 20_945, `SKILL.md tem ${Buffer.byteLength(t)} bytes (limite 20.945)`);
  assert.ok(t.split('\n').length <= 81, `SKILL.md tem ${t.split('\n').length - 1} linhas (limite 80)`);
  const anexo = anexoDaSkill();
  for (const frase of FRASES_QUE_SAIRAM) {
    assert.ok(anexo.includes(frase), `o anexo perdeu: ${frase.slice(0, 60)}`);
    assert.ok(!t.includes(frase), `a skill ainda carrega: ${frase.slice(0, 60)}`);
  }
  assert.match(t, /fila-e-vaga\.md/);
});

test('skill-loop-despacha-so-por-proxima-com-aprendizados: só os itens de proxima; aprendizados colados no brief com o limite declarado', () => {
  const t = lerSkill();
  assert.match(t, /Despache \*\*só\*\* os itens de `proxima`, nada de cabeça\./);
  assert.match(t, /`aprendizados\[\]` do item vão no brief, como texto, colados por você \(limite declarado: nada confere que foram colados\)/);
  const cli = readFileSync(join(PLUGIN, 'gates/scripts/loop.mjs'), 'utf8');
  assert.match(cli, /aprendizados: paraDestino\(extra\.vigentes, `brief:\$\{item\.papel\}`\)/);
});

test('skill-loop-fatos-do-cli: --diff é caminho, --causa só duas, julgar da Sombra pede a opção em origin, liberar da Sombra com hash', () => {
  const t = lerSkill();
  assert.match(t, /`--diff` é o CAMINHO de um arquivo com o diff, não o texto/);
  assert.match(t, /`--causa` só aceita `regra_negocio` ou `tecnica`/);
  assert.match(t, /`emenda julgar <seq> aprovar\|rejeitar` com origem Sombra só vale com `sombra\.julga_emendas: true` em `origin\/HEAD`/);
  assert.match(t, /loop\.mjs" liberar <task> --origem sombra --hash <hash>`/);
  assert.match(t, /sombra\.mjs" perguntar --task <task> --libera-teto`/);
  assert.match(t, /`sombra_nao_liberou`/);
  // GM-23 T5 (T3: a recusa da Sombra freia a liberação): o motivo novo entra nas duas listas, sem tirar os antigos; GM-31 T13: `sombra_falhou` e `fora_da_regra` também
  assert.match(t, /`oferecer: false` e o motivo: `libera_teto_desligado`, `abordagens_esgotadas`, `sombra_recusou`, `sombra_falhou`, `fora_da_regra`, `orcamento_estourado`;/);
  assert.match(t, /Recusa \(`libera_teto_desligado`, `abordagens_esgotadas`, `sombra_recusou`, `sombra_falhou`, `fora_da_regra`, `orcamento_estourado`, `sem_progresso_sem_abordagem`, `fora_do_teto`, `hash_invalido`, `sombra_nao_liberou`\) nada grava/);
  const cli = readFileSync(join(PLUGIN, 'gates/scripts/loop.mjs'), 'utf8');
  assert.match(cli, /const CAUSAS = \['regra_negocio', 'tecnica'\];/);
  assert.match(cli, /emenda propor \[--req <REQ>\] \[--task <id>\] --diff <arquivo>/);
  assert.match(cli, /sombra_nao_liberou/);
  // os 2 comentários do CLI com a mesma lista (cabeçalho do `liberar` e `ofertaDeLiberacao`) também a trazem
  assert.match(cli, /Recusa: `libera_teto_desligado`, `abordagens_esgotadas`, `sombra_recusou`/);
  assert.match(cli, /`libera_teto_desligado`, `abordagens_esgotadas`,\n \* `sombra_recusou` \(GM-23 T3\) ou `orcamento_estourado`/);
  // e a recusa existe de verdade: o motivo do freio é o `erro` do `liberar`
  assert.match(readFileSync(join(PLUGIN, 'gates/src/loop.ts'), 'utf8'), /motivo: 'abordagens_esgotadas' \| 'sombra_recusou' \| 'sombra_falhou' \| 'fora_da_regra' \| 'orcamento_estourado'/);
});

// GM-23 T5 (REQ-TETO-3/4, pendência (a) da T2): o texto do pouso pendente é o que o `proxima` faz; `bloqueio`, órfã e mesmo sha estão nas skills
test('skill-loop-pouso-pendente-espera-nao-repete: depois do pousar aceito o proxima devolve esperar pouso_pendente, e só a leitura ainda alta pede pousar de novo', () => {
  const t = lerSkill();
  assert.doesNotMatch(t, /`pousar` de novo repete o pedido/);
  assert.match(t, /o `proxima` devolve `esperar` com `motivo: pouso_pendente` \(ou `pouso_adiado`/);
  assert.match(t, /espere, não repita o `pousar` nem o pedido/);
  assert.match(t, /Só a leitura de contexto da própria sessão ainda em `x` ou acima, depois do pouso, devolve `pousar` de novo/);
  // o CLI faz isso mesmo: o `pousar` aceito sem o mod vira `esperar pouso_pendente`/`pouso_adiado`
  assert.match(readFileSync(join(PLUGIN, 'gates/scripts/loop.mjs'), 'utf8'), /clear\.adiado \? 'pouso_adiado' : 'pouso_pendente'/);
});

test('skill-loop-bloqueio-e-orfa: o comando bloqueio, o parar bloqueio_guarda, a órfã do dono e o mesmo sha existem no CLI e nas skills', () => {
  const t = lerSkill();
  assert.match(t, /`parar\{bloqueio_guarda\}` \(`task`, `sugestao`\)/);
  assert.match(t, /loop\.mjs" bloqueio <task> --negacao "<texto da negação, 1 linha, até 500 caracteres>"/);
  assert.match(t, /iniciar <task> implementador --executor orquestrador --motivo "<o que a regra barrou>"/);
  assert.match(t, /a task órfã \(em voo, retomada já gasta\) o dono tira com `\/gabarito-mestre:liberar <task>`/);
  assert.match(t, /salvo depois de `task\.reaberta` do dono ou da Sombra/);
  const cli = readFileSync(join(PLUGIN, 'gates/scripts/loop.mjs'), 'utf8');
  assert.match(cli, /bloqueio: \{ pos: 1, flags: \['entrega', 'sessao', 'negacao'\], obrig: \['negacao'\] \}/);
  assert.match(cli, /bloqueio <task> --negacao <texto>/);
  const lib = readFileSync(join(PLUGIN, 'skills/liberar/SKILL.md'), 'utf8');
  assert.match(lib, /\*\*órfã\*\* \(em voo, com a retomada do loop já gasta/);
  assert.match(lib, /`implementando` a `pendente`, `em_revisao` a `concluida`, `corrigindo` a `reprovada`/);
  assert.match(lib, /\*\*se ainda há agente desta task vivo, pare-o\*\*/);
  assert.match(lib, /`nao_orfa`/);
  const conf = readFileSync(SKILL_CONF, 'utf8');
  assert.match(conf, /Task que lê arquivo de ambiente \(`--env-file`, `\.env`\): marque a parte com `executor: orquestrador`/);
});

test('agents-regra-anotar-palavras-proprias: a regra de REQ-DIA-2 no AGENTS.md de referência', () => {
  const t = readFileSync(AGENTS, 'utf8');
  const linha = t.split('\n').find((l) => l.startsWith('**Anota na hora (REQ-DIA-2).**'));
  assert.ok(linha, 'regra ausente');
  assert.match(linha, /loop\.mjs anotar --tipo <ideia\|desvio\|assunto\|duvida\|pendencia> --texto <t>/);
  assert.match(linha, /em 1 linha, com palavras próprias \(nunca a fala do dono copiada\)/);
  for (const frag of ['ideia nova', 'desvio', 'mudança de assunto', 'dúvida (`--categoria`; do dono, 2 a 4 `--opcao`)', 'tarefa do dono fora daqui (`pendencia`)']) assert.ok(linha.includes(frag), frag);
  assert.equal(t.split('**Anota na hora (REQ-DIA-2).**').length - 1, 1, 'uma só regra');
});

test('commands-cita-ocultar-e-chat: o comando declara painel ocultar|mostrar, chat cru|natural e os limites sem medição', () => {
  const t = readFileSync(COMANDO, 'utf8');
  assert.match(t, /`painel ocultar\|mostrar` \(menos o PAROU e a pergunta aberta, que ficam\)/);
  assert.match(t, /`chat cru\|natural`/);
  assert.match(t, /S1c NÃO MEDIDO: `hasSurvey` não teve teste real/);
  assert.match(t, /S2b: o `ToolUse` solo chegou como grupo de 1 em 6\/6 medições, mas só a leitura \(`Read`\) foi medida/);
  assert.match(t, /N11: o contexto do orquestrador no mod depende de `usage\.context\.percent` \(spike S10 a medir\)/);
  assert.match(t, /S13 \(fim de subagente\), medido em 6\/6: .*O AGORA só encerra um agente pela lista, nunca pelo `SubagentStop` sozinho\./);
  assert.match(t, /S14 \(segundo plano\), fim de tarefa de subagente: a notificação do fim não chegou ao mod em 0\/3; o fim só se vê pelo sumiço em `background_tasks`/);
  assert.match(t, /o segundo plano já aparece no painel\): `\.superpowers\/sdd\/2026-11-11-proxima\/t0b-relatorio\.md`/);
  assert.doesNotMatch(t, /sem a confirmação|e o segundo plano não aparece|sem medição que os feche/);
  assert.match(t, /`onboarding\.mjs herdar` é o passo de adoção do `--atualizar`/);
  assert.match(t, /`--gravar` grava só `fluxo\.planosLegados` e `fluxo\.status\.terminais`; nenhum card é escrito/);
  assert.match(t, /A herança das regras da 1\.x nunca foi feita e está no backlog/);
  assert.doesNotMatch(t, /chega na 2\.2|regras herdadas da 1\.x/);
  // o que o comando cita do mod existe no mod
  const mod = readFileSync(join(PLUGIN, 'mod/chat.mjs'), 'utf8');
  assert.match(mod, /uso: \/gabarito chat cru\|natural/);
});

test('commands-cita-painel-local: /gabarito painel lateral|acima com o limite da plataforma', () => {
  const t = readFileSync(COMANDO, 'utf8');
  assert.match(t, /`painel lateral\|acima` \(onde o painel fica\)/);
  assert.ok(t.includes(LIMITE_LOCAL), 'limite literal ausente do comando');
  assert.match(t, /O mod nunca troca de local sozinho pela largura; o padrão é `lateral`\./);
});

test('virada-diz-o-limite-do-local: a nota da 2.1.0 traz a frase da escolha e a do limite, as duas completas (144 colunas, acima da linha de digitar, qualquer largura a pedido)', () => {
  const t = readFileSync(VIRADA, 'utf8');
  assert.ok(t.includes(LIMITE_ONB), 'frase da escolha do local incompleta na nota da virada');
  assert.ok(t.includes(LIMITE_LOCAL), 'frase do limite incompleta na nota da virada');
});

test('texto-nao-promete-o-que-saiu: FIEL-16 e FIEL-17 (T40/T41, fora da 2.1.0) não aparecem como entregues; sem emoji', () => {
  for (const f of [SKILL_LOOP, COMANDO, VIRADA, AGENTS]) {
    const t = readFileSync(f, 'utf8');
    assert.doesNotMatch(t, /FIEL-1[67]|autonomia sem trava|diario_de_versao_nova/, `${f}: promete o que não entrou`);
    assert.doesNotMatch(t, /[\p{Extended_Pictographic}\uFE0F]/u, `${f}: emoji`);
  }
});

// ── GM-31 T13 (REQ-FIL-1, REQ-SES-1): a skill ensina a fila, a categoria e a vaga, e remete o detalhe a `fila-e-vaga.md` ──────────────
const ANEXO_LOOP = join(PLUGIN, 'skills/gabarito-loop/fila-e-vaga.md');
const lerAnexo = () => readFileSync(ANEXO_LOOP, 'utf8');
const linhaDe = (t, inicio) => t.split('\n').find((l) => l.startsWith(inicio));

test('skill-resolver: a skill manda tratar cada item pelo `comando` e, no mesmo turno, seguir `junto`; o anexo diz o resto da ordem (T13a)', () => {
  const l = linhaDe(lerSkill(), '   - `resolver` (`itens[]`, `junto`)');
  assert.ok(l !== undefined, 'a skill não ensina o `resolver`');
  assert.match(l, /trate cada item pelo `comando` dele e, no mesmo turno, siga `junto`\./);
  assert.doesNotMatch(l, /depois de todos, rode `proxima`/, 'a skill não troca o `junto` por um novo `proxima`');
  const a = lerAnexo();
  assert.match(a, /Trate cada item pelo `comando` dele e, no mesmo turno, siga `junto`/);
  // o CLI traz mesmo `junto` e `itens` no `resolver`
  const loopTs = readFileSync(join(PLUGIN, 'gates/src/fila.ts'), 'utf8');
  assert.match(loopTs, /junto/);
  // `mensagem` está em `fila listar`, não em `itens[]` do `resolver`: o anexo não a lista entre os tipos
  const tipos = /`tipo` \(([^)]*)\)/.exec(a);
  assert.ok(tipos !== null, 'o anexo não lista os tipos do item');
  assert.doesNotMatch(tipos[1], /mensagem/);
  assert.match(a, /A `mensagem` do dono sem aprendizado não vem em `itens\[\]`/);
  assert.match(loopTs, /i\.tipo !== 'mensagem' && \(i\.responsavel === 'orquestrador'/);
  // item com `comando: null`: a quem mostrar e como a emenda com decisão antiga (sem `julgamento`) sai, pela `resposta`
  assert.match(a, /Emenda da Sombra com decisão antiga, sem `julgamento`: o item traz a `resposta` dela\. Leia-a, rode a alternativa/);
  assert.match(loopTs, /comando: null, hash, resposta: texto\(dec\.resposta\)/);
  assert.match(loopTs, /alternativas: \[`loop\.mjs emenda julgar \$\{seq\} aprovar`, `loop\.mjs emenda julgar \$\{seq\} rejeitar`\]/);
  assert.match(a, /`fila resolver <id> --resultado <o que foi feito>`/);
});

test('skill-duvida-com-categoria: os 2 comandos de `anotar --tipo duvida` da skill levam `--categoria` (T13, REQ-FIL-1)', () => {
  const t = lerSkill();
  const cmds = [...t.matchAll(/anotar --tipo duvida[^`]*/g)].map((m) => m[0]);
  const completos = cmds.filter((c) => c.includes('--texto'));
  assert.equal(completos.length, 1, `comandos completos de dúvida: ${cmds.join(' | ')}`);
  assert.match(completos[0], /^anotar --tipo duvida --categoria regra_negocio --texto /);
  // o `item_do_dono` é do dono: a categoria é uma das que o CLI manda ao dono (não `tecnica`) e a lista existe no CLI
  const cli = readFileSync(join(PLUGIN, 'gates/src/formas.ts'), 'utf8');
  assert.match(cli, /CATEGORIAS: readonly string\[\] = Object\.freeze\(\['tecnica', 'regra_negocio',.*'comando_falhou', 'dona_ilegivel'\]\);/);
  // a regra genérica de `anotar` diz que a dúvida leva categoria, e que `tecnica` leva `--task`
  const geral = linhaDe(t, 'Sem plano e sem pedir licença');
  assert.ok(geral !== undefined);
  assert.match(geral, /`duvida` \(2 a 4 `--opcao <rótulo>`.*; `--categoria <c>`, e `tecnica` leva `--task <id>` e vai à Sombra/);
  assert.match(geral, /sem a categoria a dúvida fica com o dono/);
  assert.match(t, /leve com `anotar --tipo duvida --categoria regra_negocio`/);
  // AGENTS.md:158 cita a flag sem crescer (o núcleo tem teto de bytes)
  const ag = readFileSync(AGENTS, 'utf8');
  assert.match(linhaDe(ag, '**Anota na hora (REQ-DIA-2).**'), /dúvida \(`--categoria`; do dono, 2 a 4 `--opcao`\)/);
  assert.ok(Buffer.byteLength(ag) <= 19_060, 'AGENTS.md não cresce');
});

test('skill-vaga-e-sessao: `sessao` e `vaga` só pelo CLI, nunca digitar em terminal, pasta sem confiança é do dono; o detalhe está no anexo (T13b)', () => {
  const t = lerSkill();
  const l = linhaDe(t, '   - `resolver` (`itens[]`, `junto`)');
  assert.match(l, /`sessao` e `vaga`: só pelo CLI, nunca digitando em terminal; pasta sem confiança é do dono/);
  const a = lerAnexo();
  assert.ok(a.includes('Nunca digite em terminal de outra sessão.'), 'o anexo perdeu a regra do terminal');
  assert.match(a, /Só pelo CLI: `vaga registrar\|listar` e `sessao abrir\|fechar\|recuperar\|assumir`\./);
  assert.match(a, /Pasta sem confiança \(`pasta_sem_confianca`\) é do dono/);
  // vaga presa: as 3 saídas
  assert.match(a, /Retomada cujo hook falhou: a dona fica só em leitura\. A saída é `sessao fechar` e abrir outra, com outro assunto\./);
  assert.match(a, /Sessão parada com task em voo: `claude attach <id>`, termine a task e só então `sessao fechar`\./);
  assert.match(a, /Regente morta: `sessao assumir`, depois `sessao fechar`\./);
  // os comandos e o erro citados existem no CLI
  const vaga = readFileSync(join(PLUGIN, 'gates/scripts/loop-vaga.mjs'), 'utf8');
  for (const c of ['vaga registrar', 'vaga listar', 'sessao abrir', 'sessao recuperar|fechar|assumir']) assert.ok(vaga.includes(`loop.mjs ${c}`), c);
  assert.match(vaga, /new Falha\('pasta_sem_confianca'/);
});

test('skill-aponta-o-detalhe: a skill remete ao anexo o detalhe do teto e o que saiu dela; o anexo os guarda inteiros (T13, 6 trechos da 2.7.1)', () => {
  const t = lerSkill();
  const motivo = linhaDe(t, '   - `parar{motivo}`');
  assert.match(motivo, /`fila-e-vaga\.md`/);
  assert.doesNotMatch(motivo, /O painel mostra "N decisões da Sombra/, 'o detalhe do painel saiu da skill');
  assert.doesNotMatch(motivo, /Sem progresso medido \(`exigeAbordagem: true`\), só com uma abordagem nova/, 'o detalhe da abordagem nova saiu da skill');
  const a = lerAnexo();
  assert.match(a, /acrescente `--abordagem-nova "<1 linha, até 500 caracteres>"`/);
  assert.match(a, /`painel\.mjs texto --sombra` as lista com o comando de reverter/);
  // os 6 trechos cortados na 2.7.1
  for (const f of [
    'O `abrir` repetido devolve o mesmo caminho do `TMPDIR`: o revisor usa o mesmo do implementador.',
    'O `Agent` vai logo depois do `iniciar`, mesmo com hand-back no meio (trate-o depois).',
    '`reabrir <task>` só recomeça a task (origem `retomada`).',
    'Com o mod, a retomada (`/gabarito retomar`) já reabre a task em voo.',
    'O Stop também não cobra despacho enquanto a task espera outra entrega.',
    'task fora sai do PRONTO e não segura o `concluir`.',
  ]) assert.ok(a.includes(f), `o anexo perdeu: ${f}`);
  for (const f of ['`sombra_falhou`', '`fora_da_regra`']) {
    assert.ok(a.includes(f), `anexo sem ${f}`);
    assert.ok(motivo.includes(f), `skill sem ${f}`);
  }
});

test('skill-motivos-da-oferta-batem-com-o-codigo: os motivos de `oferecer: false` e de recusa do `liberar` da skill e do anexo são os do núcleo, com `sombra_falhou` e `fora_da_regra` (T13, item 4)', () => {
  const nucleo = readFileSync(join(PLUGIN, 'gates/src/loop.ts'), 'utf8');
  const decl = /FreioDaLiberacao = \{ motivo: ([^;]*?);/.exec(nucleo);
  assert.ok(decl !== null);
  const doCodigo = [...decl[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).sort();
  assert.deepEqual(doCodigo, ['abordagens_esgotadas', 'fora_da_regra', 'orcamento_estourado', 'sombra_falhou', 'sombra_recusou']);
  const t = lerSkill();
  const oferta = /`oferecer: false` e o motivo: ([^;]*);/.exec(t);
  assert.ok(oferta !== null);
  const naSkill = [...oferta[1].matchAll(/`([a-z_]+)`/g)].map((m) => m[1]);
  assert.deepEqual(naSkill.sort(), [...doCodigo, 'libera_teto_desligado'].sort());
  const recusa = /Recusa \(([^)]*)\) nada grava/.exec(t);
  assert.ok(recusa !== null);
  const recusas = [...recusa[1].matchAll(/`([a-z_]+)`/g)].map((m) => m[1]);
  for (const m of [...doCodigo, 'libera_teto_desligado', 'sem_progresso_sem_abordagem', 'fora_do_teto', 'hash_invalido', 'sombra_nao_liberou']) assert.ok(recusas.includes(m), `recusa sem ${m}`);
  assert.equal(recusas.length, doCodigo.length + 5);
  // e o `liberar` recusa mesmo com o motivo do freio (o `erro` é o do freio)
  assert.match(readFileSync(join(PLUGIN, 'gates/scripts/loop.mjs'), 'utf8'), /throw new Falha\(freio\.motivo, /);
  const a = lerAnexo();
  const sec = a.slice(a.indexOf('## Liberação do teto'), a.indexOf('## Vaga e sessão'));
  for (const m of [...doCodigo, 'libera_teto_desligado', 'sem_progresso_sem_abordagem', 'fora_do_teto', 'hash_invalido', 'sombra_nao_liberou']) assert.ok(sec.includes(`\`${m}\``), `anexo sem ${m}`);
});

// ── GM-27 T19 e GM-32 T40: o CHANGELOG [2.8.0] não promete o que era da 2.8.1; o texto da 2.8.1 diz o que o CLI faz ─────────────────────────────────────────────────────────

/** O que a 2.8.0 não entregava: mandar rodar `mutar`, `mutacoes`, `esperar` ou `pausa.mjs pausar`, ou anunciar PAUSADO ou AGUARDANDO. Com a 2.8.1 (T40, backlog 404) a skill, o anexo, o AGENTS.md, o README e a reference passam a dizê-lo; a varredura vale só para a seção publicada [2.8.0] do CHANGELOG. */
const DA_2_8_1 = [
  [/loop\.mjs"?\s+(mutar|mutacoes|esperar)\b/, 'comando do CLI da 2.8.1'],
  [/\besperar --(motivo|encerrar)\b/, 'esperar --motivo'],
  [/pausa\.mjs"?\s+pausar/, 'pausa.mjs pausar'],
  [/\bPAUSADO\b|\bAGUARDANDO\b/, 'PAUSADO ou AGUARDANDO'],
];
const RAIZ = join(PLUGIN, '..', '..');
const secaoDoChangelog = (versao, proxima) => {
  const log = readFileSync(join(RAIZ, 'CHANGELOG.md'), 'utf8');
  const ini = log.indexOf(`## [${versao}]`);
  assert.ok(ini >= 0, `o CHANGELOG não tem a [${versao}]`);
  return log.slice(ini, log.indexOf(`## [${proxima}]`, ini + 5));
};

test('texto-da-2-8-0-nao-promete-a-2-8-1: o CHANGELOG [2.8.0], já publicado, não manda rodar mutar, mutacoes, esperar nem pausa.mjs pausar, nem anuncia PAUSADO ou AGUARDANDO antes dos limites, e os limites dizem que a 2.8.1 traz o resto', () => {
  const sec = secaoDoChangelog('2.8.0', '2.7.3');
  assert.ok(sec.length > 500, 'o CHANGELOG não tem a [2.8.0]');
  const antesDosLimites = sec.slice(0, sec.indexOf('### Limites declarados'));
  assert.ok(antesDosLimites.length > 500 && sec.includes('### Limites declarados'), 'a [2.8.0] perdeu o Limites declarados');
  const achados = DA_2_8_1.filter(([re]) => re.test(antesDosLimites)).map(([, nome]) => `CHANGELOG [2.8.0] (antes dos limites): ${nome}`);
  const apresentacao = sec.slice(0, sec.indexOf('### Muda'));
  assert.match(apresentacao, /chegam na 2\.8\.1\./, 'a apresentação diz que o resto chega na 2.8.1');
  assert.doesNotMatch(antesDosLimites.slice(apresentacao.length), /`(mutar|mutacoes)`|\bpausa\b|espera declarada/, 'o que muda não cita o que é da 2.8.1');
  assert.deepEqual(achados, [], `texto que promete o que é da 2.8.1:\n${achados.join('\n')}`);
  // nos limites, cada bullet que cita o que falta diz que chega na 2.8.1
  const limites = sec.slice(sec.indexOf('### Limites declarados')).split('\n').filter((l) => l.startsWith('- '));
  const faltam = limites.filter((l) => /`mutar`|`mutacoes`|espera declarada|pausa/.test(l));
  assert.equal(faltam.length, 1, 'um bullet diz o que a 2.8.1 traz');
  assert.match(faltam[0], /A 2\.8\.1 traz o resto da lista: pausa, espera declarada, `mutar`, `mutacoes`, recursos da task no `integrar` e a saída para dona ilegível/);
  assert.match(faltam[0], /só sai pela própria dona: volte à sessão dela \(`--resume`\) ou peça ao dono/);
  assert.ok(limites.some((l) => /`\/clear` automático do mod falha em 2 casos/.test(l)), 'o limite do /clear automático');
});

/** Os nomes de teste de um arquivo de `gates/test`, até os dois-pontos (a forma `test('nome: descrição', …)` que a suíte usa), com o arquivo que os guarda. */
const testeExiste = (nome, arquivo) => {
  const f = join(PLUGIN, 'gates', 'test', arquivo);
  assert.ok(existsSync(f), `${arquivo} não existe`);
  return new RegExp(`(?:^|\\s)test\\((?:'|\`)${nome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?::|'|\`)`, 'm').test(readFileSync(f, 'utf8'));
};

test('texto-da-2-8-0-diz-onde-aparece: a frase do CHANGELOG sobre a `task.iniciada` sem `dono` vale no CLI real (proxima e Stop pedem `assumir`; o painel a conta em voo, sem trava): é o caso `sem dono no evento` de camadas-concordam-na-dona', () => {
  const sec = secaoDoChangelog('2.8.0', '2.7.3');
  assert.match(sec, /`task\.iniciada` antiga, sem `dono`, passa a pedir `assumir <task>`: o `proxima` e o Stop o pedem, o mod não reabre nem para por ela, e o painel a conta como em voo, sem trava\./);
  assert.match(sec, /`iniciar` pede a sessão \(`--sessao` ou `CLAUDE_CODE_SESSION_ID`\); sem ela recusa `sessao_ausente` e nada é gravado\./);
  assert.match(sec, /Subagent perde comandos/);
  assert.match(sec, /`continuar` dá 1 `block` no Stop e nunca conta para o `loop\.parar`; `assumir` conta\./);
  // as provas no CLI real, pelo nome exato do teste (GM-32 T40, backlog 405: `/continuar/` casava qualquer coisa)
  const costura = readFileSync(join(PLUGIN, 'gates', 'test', 'costura-camadas.test.mjs'), 'utf8');
  assert.match(costura, /nome: 'sem dono no evento \(a 2\.7\.2\)'/);
  assert.ok(testeExiste('iniciar-sem-sessao-recusa', 'loop-dono.test.mjs'), 'o teste do `iniciar` sem sessão');
  assert.ok(testeExiste('stop-continuar-nunca-conta-para-parar', 'stop-loop.test.mjs'), 'o teste do Stop: `continuar` dá 1 block e não conta');
  assert.ok(testeExiste('camadas-concordam-na-dona', 'costura-camadas.test.mjs'), 'a costura da dona');
});

/** A linha de uso que o CLI imprime (rc 2) quando chamado sem comando: o que a skill e os agentes citam tem de estar nela, palavra por palavra. */
function usoDoCli() {
  const r = spawnSync(process.execPath, [join(PLUGIN, 'gates', 'scripts', 'loop.mjs')], { cwd: tmpdir(), encoding: 'utf8' });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').at(-1)).mensagem;
}

test('texto-da-2-8-1-diz-onde-aparece: o que a skill do loop ensina de `esperar` e de `pausa.mjs` é o que o CLI real aceita (a linha de uso, as flags do ESPEC e o `pausar`/`retomar` rodados), e cada issue do CHANGELOG [2.8.1] cita o teste que a reproduz, pelo nome exato', () => {
  const uso = usoDoCli();
  const skill = lerSkill();
  // `esperar`: a declaração e o encerramento que a skill mostra estão na linha de uso do CLI, e toda flag que ela cita está no ESPEC
  const declarar = '`loop.mjs" esperar --motivo <m> --ref <r> --ate <HH:MM|ISO> [--task <T>]` (até 4 h; `--encerrar <m>` a tira)';
  assert.ok(skill.includes(declarar), 'a skill ensina a declarar e a encerrar a espera');
  assert.ok(uso.includes('esperar --motivo <m> --ref <r> --ate <HH:MM|ISO> [--task <T>]'), 'a linha de uso do CLI tem a mesma forma');
  assert.ok(uso.includes('esperar --encerrar <motivo> [--task <T>]'), 'e o encerramento (a skill o abrevia com `<m>`)');
  const flagsDeEsperar = new Set(ESPEC_DO_CLI.esperar.flags);
  const flagsCitadas = [...`${declarar} esperar --motivo coordenacao --ref <task> --ate <HH:MM>`.matchAll(/--([a-z]+)/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(flagsCitadas)].sort(), ['ate', 'encerrar', 'motivo', 'ref', 'task']);
  for (const f of flagsCitadas) assert.ok(flagsDeEsperar.has(f), `o ESPEC não tem --${f} em esperar`);
  assert.ok(skill.includes('sem ela, `esperar --motivo coordenacao --ref <task> --ate <HH:MM>` ou peça ao dono.'), 'a recusa do `assumir` oferece a forma inteira (backlog 455)');
  // `pausa.mjs`: o que a skill diz rodado de verdade, num repositório descartável
  assert.ok(skill.includes('`node "${CLAUDE_PLUGIN_ROOT}/gates/scripts/pausa.mjs" pausar --motivo <t>` (a Sombra segue lendo) e `pausa.mjs" retomar`; a pausa do dono o CLI não desfaz.'), 'a skill ensina a pausa pelo CLI');
  const repo = realpathSync(mkdtempSync(join(tmpdir(), 'gm32-t40-skill-')));
  const git = (...a) => spawnSync('git', ['-C', repo, ...a], { encoding: 'utf8' });
  assert.equal(git('init', '-q', '-b', 'main').status, 0);
  const pausa = (...args) => { const r = spawnSync(process.execPath, [join(PLUGIN, 'gates', 'scripts', 'pausa.mjs'), ...args], { cwd: repo, encoding: 'utf8' }); return { rc: r.status, j: JSON.parse(r.stdout.trim().split('\n').at(-1)) }; };
  assert.equal(pausa('pausar').rc, 1, 'sem `--motivo` o `pausar` recusa: a skill o cita');
  const p = pausa('pausar', '--motivo', 'teste da skill');
  assert.deepEqual([p.rc, p.j.autor], [0, 'orquestrador']);
  assert.equal(JSON.parse(readFileSync(join(repo, '.harness', 'PAUSAR'), 'utf8')).autor, 'orquestrador');
  const retomou = pausa('retomar');
  assert.deepEqual([retomou.rc, retomou.j.pausado, existsSync(join(repo, '.harness', 'PAUSAR'))], [0, false, false], 'o `retomar` tira a pausa do orquestrador');
  writeFileSync(join(repo, '.harness', 'PAUSAR'), JSON.stringify({ autor: 'dono', motivo: 'x', em: new Date().toISOString() }));
  assert.equal(pausa('retomar').j.erro, 'pausa_do_dono', 'a pausa do dono o CLI não desfaz');
  rmSync(join(repo, '.harness', 'PAUSAR'));
  const livre = pausa('retomar');
  assert.deepEqual([livre.rc, livre.j.pausado], [0, false], 'sem pausa o `retomar` só confirma que não há');
  // o CHANGELOG [2.8.1]: cada issue que fecha cita o teste que a reproduz, e o teste existe com esse nome no arquivo citado
  const sec = secaoDoChangelog('2.8.1', '2.8.0');
  const iniFecha = sec.indexOf('### Issues que fecham');
  assert.ok(iniFecha >= 0, 'o CHANGELOG [2.8.1] tem a seção "Issues que fecham"');
  const fimFecha = sec.indexOf('\n### ', iniFecha + 5);
  const fecha = sec.slice(iniFecha, fimFecha < 0 ? undefined : fimFecha);
  const linhas = fecha.split('\n').filter((l) => /^- #\d+/.test(l));
  assert.deepEqual(linhas.map((l) => Number(/^- #(\d+)/.exec(l)[1])), [80, 84, 89, 96, 106, 117, 118, 119, 120, 121, 124], 'as 11 issues da 2.8.1, na ordem, nenhuma a mais');
  let citados = 0;
  for (const l of linhas) {
    const refs = [...l.matchAll(/`([a-z0-9-]+)` \(`([A-Za-z0-9._-]+\.test\.(?:mjs|ts))`\)/g)];
    assert.ok(refs.length >= 1, `${l.slice(0, 60)}: cita ao menos 1 teste, no formato \`nome\` (\`arquivo\`)`);
    for (const [, nome, arquivo] of refs) { assert.ok(testeExiste(nome, arquivo), `${l.slice(0, 8)}: o teste ${nome} não existe em ${arquivo}`); citados += 1; }
  }
  assert.ok(citados >= 14, `${citados} testes citados`);
  // o README cita as mesmas formas da linha de uso do CLI
  const readme = readFileSync(join(RAIZ, 'README.md'), 'utf8');
  for (const forma of ['loop.mjs esperar --motivo <m> --ref <r> --ate <HH:MM|ISO>', 'pausa.mjs pausar --motivo <t>', 'loop.mjs mutar <task> <nome>', 'loop.mjs mutacoes <task> --de <arquivo>']) assert.ok(readme.includes(`\`${forma}\``), `o README cita \`${forma}\``);
  for (const forma of ['esperar --motivo <m> --ref <r> --ate <HH:MM|ISO>', 'mutar <task> (<nome> | --arquivo <json>)', 'mutacoes <task> --de <arquivo>']) assert.ok(uso.includes(forma), `a linha de uso do CLI traz ${forma}`);
  // o "Muda" do CHANGELOG cita os comandos como o CLI os aceita: a lista de motivos da espera é a do código e as formas estão na linha de uso
  assert.ok(sec.includes(`--motivo <${MOTIVOS_ESPERA.join('|')}> --ref <r> --ate <HH:MM|ISO> [--task <T>]`), 'o CHANGELOG lista os motivos da espera que o CLI aceita');
  assert.ok(sec.includes('loop.mjs esperar --encerrar <motivo> [--task <T>]') && uso.includes('esperar --encerrar <motivo> [--task <T>]'));
  assert.ok(sec.includes('loop.mjs mutar <task> (<nome> | --arquivo <json>)') && uso.includes('mutar <task> (<nome> | --arquivo <json>)'));
  assert.ok(sec.includes('loop.mjs mutacoes <task> --de <arquivo>') && uso.includes('mutacoes <task> --de <arquivo>'));
  assert.ok(sec.includes('pausa.mjs" pausar --motivo <t>`') && sec.includes('`/gabarito-mestre:liberar <task>`'));
  // a frase "onde aparece": a pausa e a espera no painel, provadas pela fumaça com os adaptadores reais
  assert.match(sec, /PAUSADO/);
  assert.match(sec, /AGUARDANDO/);
  for (const nome of ['fumaca-gm32-pausa', 'fumaca-gm32-espera', 'espera-igual-nas-4-camadas']) assert.ok(sec.includes(`\`${nome}\``), `o CHANGELOG cita ${nome}`);
});

test('texto-da-2-8-1-mutar-e-mutacoes-nos-4-arquivos: o revisor (agents e reference/prompts.md) e a skill de review ensinam o `mutar` e o implementador (agents e reference/prompts.md) ensina o `mutacoes`, na forma da linha de uso do CLI: só `morta` conta como prova e o `mutacoes` só cria ou acrescenta, da própria worktree e antes de concluir (E6, REQ-GRD-4, REQ-GRD-5, REQ-SEG-1)', () => {
  const uso = usoDoCli();
  assert.ok(uso.includes('mutar <task> (<nome> | --arquivo <json>)'), 'a linha de uso do CLI traz o `mutar`');
  assert.ok(uso.includes('mutacoes <task> --de <arquivo>'), 'e o `mutacoes`');
  const ler = (...p) => readFileSync(join(PLUGIN, ...p), 'utf8');
  const MUTAR = 'no loop, rode cada mutação pelo comando `mutar <task> <nome>` do CLI do loop (`--arquivo <json>` no lugar do nome, para a sua): ela roda num espelho descartável e nunca edita arquivo do repositório, protegido ou não; só o resultado `morta` conta como prova, e `viva`, `nao_provada` e `basal_vermelho` (rc 1) são achado';
  const MUTACOES = 'Mutação da task: a lista entra pelo comando `mutacoes <task> --de <arquivo>` do CLI do loop (a lista inteira da task; o comando só cria ou acrescenta, trocar ou remover é emenda), de dentro da sua worktree e enquanto a task não concluiu.';
  const prompts = ler('reference', 'prompts.md');
  assert.ok(ler('agents', 'gabarito-revisor.md').includes(MUTAR), 'agents/gabarito-revisor.md');
  assert.ok(ler('agents', 'gabarito-implementador.md').includes(MUTACOES), 'agents/gabarito-implementador.md');
  assert.equal(prompts.split(MUTAR).length - 1, 1, 'reference/prompts.md: o revisor, 1 vez');
  assert.equal(prompts.split(MUTACOES).length - 1, 1, 'reference/prompts.md: o implementador, 1 vez');
  const review = ler('skills', 'gabarito-review', 'SKILL.md');
  assert.match(review, /método, no loop: o comando `mutar <task> <nome>` do CLI do loop \(`\$\{CLAUDE_PLUGIN_ROOT\}\/gates\/scripts\/loop\.mjs`, chamado com `node`; `--arquivo <json>` no lugar do nome, para a sua\) roda a mutação num espelho descartável e nunca edita arquivo do repositório, protegido ou não\. \*\*Só `morta` conta como prova\*\*: `viva`, `nao_provada` e `basal_vermelho` saem com rc 1 e são achado\./);
  assert.match(review, /sem o loop \(não há entrega nem CLI\): aplique a mutação com `Edit`/, 'sem entrega a skill segue com o Edit');
  // a promessa vale no CLI real: fora de repositório os dois recusam por `fora_de_repo` (rc 1), nunca por módulo vazio, e não gravam
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'gm32-t40-4arq-')));
  for (const args of [['mutar', 'T1', 'nome'], ['mutacoes', 'T1', '--de', 'x.json']]) {
    const r = spawnSync(process.execPath, [join(PLUGIN, 'gates', 'scripts', 'loop.mjs'), ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CEILING_DIRECTORIES: dirname(dir) } });
    assert.deepEqual([r.status, JSON.parse(r.stdout.trim().split('\n').at(-1)).erro], [1, 'fora_de_repo'], args.join(' '));
  }
  assert.deepEqual(readdirSync(dir), [], 'nada foi gravado');
});

// GM-32 T40 r1 (MAJOR do review): a regra do TMPDIR e a saída do veredito com a rodada errada são da skill; o corte de bytes não as tira.
test('skill-loop-tmpdir-exportado-e-rodada-esperada: a skill manda o agente exportar o `TMPDIR` que o `abrir` devolveu em todo Bash de teste, e diz a saída da rodada errada, que o CLI real emite', () => {
  const t = lerSkill();
  assert.ok(t.includes('o `env.TMPDIR` que `abrir` devolveu (fora da worktree; o agente o exporta em todo Bash de teste, senão o `TMPDIR` próprio não vale)'), 'a skill perdeu a regra do TMPDIR');
  assert.ok(t.includes('Rodada errada: `rodada esperada: N`.'), 'a skill perdeu a saída da rodada errada');
  const cli = readFileSync(join(PLUGIN, 'gates', 'scripts', 'loop.mjs'), 'utf8');
  assert.ok(cli.includes('rodada esperada: ${esperada.rodada + 1}'), 'o CLI real emite `rodada esperada: N`');
});

// GM-32 T40 r1 (MINOR do review): os números do CHANGELOG [2.8.1] e da skill são os do código; trocar 4 h ou 2 renovações no texto ou no código derruba o teste.
test('texto-da-2-8-1-numeros-da-espera: o prazo máximo e as renovações do CHANGELOG [2.8.1] e da skill são os de ESPERA_MAX_MS e RENOVACOES_MAX', () => {
  const horas = ESPERA_MAX_MS / 3_600_000;
  assert.ok(Number.isInteger(horas), `ESPERA_MAX_MS ${ESPERA_MAX_MS} não é um número inteiro de horas`);
  const sec = secaoDoChangelog('2.8.1', '2.8.0');
  assert.ok(sec.includes(`no máximo ${horas} h`), `o CHANGELOG [2.8.1] diz o prazo máximo: no máximo ${horas} h`);
  assert.deepEqual([...sec.matchAll(/no máximo (\d+) h/g)].map((m) => Number(m[1])), [horas], 'e nenhum outro prazo máximo');
  assert.ok(sec.includes(`O mesmo motivo renova até ${RENOVACOES_MAX} vezes; a ${RENOVACOES_MAX + 1}ª renovação vai à Sombra`), 'o CHANGELOG [2.8.1] diz as renovações do código');
  assert.ok(lerSkill().includes(`(até ${horas} h; \`--encerrar <m>\` a tira)`), 'a skill diz o mesmo prazo');
  // o prazo do núcleo (dist) é o mesmo do CLI: 2 constantes, 1 número
  assert.match(readFileSync(join(PLUGIN, 'gates', 'dist', 'loop.js'), 'utf8'), new RegExp(`const ESPERA_MAX_MS = ${horas} \\* 60 \\* 60 \\* 1000;`));
});

// ── GM-33 T32: o CHANGELOG [2.8.2] diz onde cada coisa aparece e nunca dá por fechado o que ficou parcial ou adiado ─────────────────────────────────────────────────────────

/** O trecho de `### <titulo>` até o próximo `### ` da seção do CHANGELOG (ou o fim dela). */
const trechoDoChangelog = (sec, titulo) => {
  const ini = sec.indexOf(`### ${titulo}\n`);
  assert.ok(ini >= 0, `o CHANGELOG [2.8.2] tem a seção "### ${titulo}"`);
  const fim = sec.indexOf('\n### ', ini + 5);
  return sec.slice(ini, fim < 0 ? undefined : fim);
};
/** Como `testeExiste`, e aceita o nome seguido de ` (#issue…)`: vários testes da 2.8.2 levam a issue entre parênteses logo depois do nome. */
const testeComNome = (nome, arquivo) => {
  const f = join(PLUGIN, 'gates', 'test', arquivo);
  assert.ok(existsSync(f), `${arquivo} não existe`);
  return new RegExp(`(?:^|\\s)test\\((?:'|\`)${nome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?::|'|\`| \\()`, 'm').test(readFileSync(f, 'utf8'));
};
/** Issues que a 2.8.2 deixa abertas, inteiras (adiadas) ou em parte (#99, que fica com REG-3 e REG-4): nunca aparecem como fechadas. A #132 nem aparece. */
const ADIADAS_DA_2_8_2 = [75, 86, 99, 103, 105, 111, 114];

test('texto-da-2-8-2-diz-onde-aparece: cada teste citado no CHANGELOG [2.8.2] existe com o nome exato; só a #97 fecha; a #99 é parcial e as adiadas são adiadas; o relógio vai para a 2.8.3; a #132 não aparece; a skill e o anexo não ensinam `liberar --origem orquestrador|automatica`', () => {
  const sec = secaoDoChangelog('2.8.2', '2.8.1');
  // cada `nome` (`arquivo`) do CHANGELOG [2.8.2] existe, com o nome exato, no arquivo citado
  const refs = [...sec.matchAll(/`([a-z0-9-]+)` \(`([A-Za-z0-9._-]+\.test\.(?:mjs|ts))`\)/g)];
  assert.ok(refs.length >= 12, `${refs.length} testes citados`);
  for (const [, nome, arquivo] of refs) assert.ok(testeComNome(nome, arquivo), `o teste ${nome} não existe em ${arquivo}`);
  // só a #97 fecha, com os 2 testes (a função e o CLI real)
  const fecha = trechoDoChangelog(sec, 'Issues que fecham');
  const linhas = fecha.split('\n').filter((l) => /^- #\d+/.test(l));
  assert.deepEqual(linhas.map((l) => Number(/^- #(\d+)/.exec(l)[1])), [97], 'a 2.8.2 fecha só a #97');
  assert.ok(linhas[0].includes('`pr-de-planejamento-nao-publica` (`encerramento.test.ts`)') && linhas[0].includes('`pr-de-planejamento-nao-publica` (`entrega-encerrada-cli.test.mjs`)'), 'a #97 cita o teste da função e o do CLI real');
  // a #99 é parcial, com o teste da sessão auxiliar e o que fica (REG-3 e REG-4)
  const parcial = trechoDoChangelog(sec, 'Parcial');
  const linhasParcial = parcial.split('\n').filter((l) => /^- #\d+/.test(l));
  assert.deepEqual(linhasParcial.map((l) => Number(/^- #(\d+)/.exec(l)[1])), [99], 'só a #99 é parcial');
  assert.ok(linhasParcial[0].includes('`auxiliar-sem-pergunta` (`perguntas.test.ts`)') && /REQ-REG-3/.test(linhasParcial[0]) && /REQ-REG-4/.test(linhasParcial[0]), 'a #99 cita o teste e o que fica (REQ-REG-3 e REQ-REG-4)');
  // o adiado: o relógio para a 2.8.3, o resto para a 2.9.x, cada um com o REQ
  const adiado = trechoDoChangelog(sec, 'Adiado');
  assert.match(adiado, /2\.8\.3[^\n]*REQ-REL-1/,'o relógio (REQ-REL-1) é adiado para a 2.8.3');
  for (const req of ['REQ-GRD-2', 'REQ-PNL-1', 'REQ-DNO-3', 'REQ-PNL-2', 'REQ-REG-1', 'REQ-REG-3', 'REQ-REG-4', 'REQ-REG-8', 'REQ-REG-9', 'REQ-AMB-1']) assert.ok(adiado.includes(req), `o adiado cita ${req}`);
  for (const n of [75, 86, 103, 105, 111, 114]) assert.match(adiado, new RegExp(`#${n}\\b`), `o adiado cita a #${n}`);
  assert.match(adiado, /2\.9\.x/);
  // nunca dado como fechado: nenhuma adiada ou parcial na lista que fecha, e nenhuma linha que a cite diz `fecha`
  for (const n of ADIADAS_DA_2_8_2) assert.ok(!linhas.some((l) => l.startsWith(`- #${n}`)), `#${n} não fecha na 2.8.2`);
  for (const l of sec.split('\n')) {
    const cita = ADIADAS_DA_2_8_2.filter((n) => new RegExp(`#${n}\\b`).test(l));
    if (cita.length === 0 || l.startsWith('### ')) continue;
    assert.doesNotMatch(l, /\bfech(a|am|ada|adas|ado|ou)\b/i, `a linha dá por fechada a #${cita.join(', #')}: ${l.slice(0, 100)}`);
    assert.match(l, /parcial|adiad|ficam?|segue aberta|2\.9\.x|2\.8\.3/i, `a linha da #${cita.join(', #')} não diz que fica aberta: ${l.slice(0, 100)}`);
  }
  // a #132 é da 2.8.3 e não aparece no CHANGELOG da 2.8.2
  assert.doesNotMatch(sec, /#132\b/, 'o CHANGELOG [2.8.2] não cita a #132');
  // a skill e o anexo não ensinam o `liberar` com origem. GM-34 T4: o caso que proibia citar o relógio saiu, porque a 2.8.3 o traz (`skill-loop-so-sem-o-mod` cobre o texto novo)
  const skill = lerSkill();
  const anexo = readFileSync(join(PLUGIN, 'skills/gabarito-loop/fila-e-vaga.md'), 'utf8');
  for (const [nome, t] of [['SKILL.md', skill], ['fila-e-vaga.md', anexo]]) {
    assert.doesNotMatch(t, /--origem (orquestrador|automatica)/, `${nome} não ensina \`--origem orquestrador\` nem \`--origem automatica\``);
  }
});

test('texto-da-2-8-2-formas-do-cli: o que o CHANGELOG [2.8.2] diz de `recibo` e de `sessao mostrar` é a linha de uso do CLI real, e a fumaça da 2.8.2 tem os 4 casos que ele cita', () => {
  const sec = secaoDoChangelog('2.8.2', '2.8.1');
  const uso = usoDoCli();
  for (const forma of ['recibo --de <json> [--mensagem]', 'sessao mostrar|recuperar|fechar|assumir <apelido>']) {
    assert.ok(uso.includes(forma), `a linha de uso do CLI traz ${forma}`);
    assert.ok(sec.includes(forma.startsWith('sessao') ? '`loop.mjs sessao mostrar <apelido>`' :`\`loop.mjs ${forma}\``), `o CHANGELOG cita ${forma}`);
  }
  for (const nome of ['fumaca-gm33-espera', 'fumaca-gm33-recibo', 'fumaca-gm33-recibo-na-saida', 'fumaca-gm33-sessao-auxiliar']) {
    assert.ok(sec.includes(`\`${nome}\` (\`fumaca-gm33.test.mjs\`)`), `o CHANGELOG cita ${nome}`);
    assert.ok(testeExiste(nome, 'fumaca-gm33.test.mjs'), `${nome} existe`);
  }
});

// ── GM-33 T32 r1: cada frase de COMPORTAMENTO do CHANGELOG [2.8.2] é lida e provada contra o código real (a guarda, o mod, os scripts, o terminal) ──────────────────────────────
// O texto some se a frase mudar; o comportamento cai se o código mudar sem o texto (o redirecionamento, por exemplo: a 2.8.3 passou a barrar o que o node roda e o backlog mudou junto; o caso do `.txt` é o limite que fica, e cai no dia em que a guarda o barrar).

const IMPL_R1 = { agent_id: 'a1', agent_type: 'gabarito-mestre:gabarito-implementador' };
const backlogDaRaiz = () => readFileSync(join(RAIZ, 'docs', 'backlog.md'), 'utf8');
const linhaCom = (txt, re, onde) => {
  const l = txt.split('\n').find((x) => re.test(x));
  assert.ok(l !== undefined, `${onde}: nenhuma linha casa ${re}`);
  return l;
};

test('texto-da-2-8-2-limite-do-redirecionamento: o CHANGELOG [2.8.2] diz que a guarda AINDA NÃO barra o redirecionamento da leitura para arquivo fora das áreas de integridade (a corrigir na próxima versão, sem receita) e que os 109 são negações a mais; o backlog diz, desde a 2.8.3, que ela passou a barrar o que o node roda e que os 109 seguem; a guarda real confere os dois lados', () => {
  const sec = secaoDoChangelog('2.8.2', '2.8.1');
  const limites = trechoDoChangelog(sec, 'Limites declarados');
  const furo = linhaCom(limites, /ainda não barra o redirecionamento/, 'Limites declarados');
  assert.match(furo, /próxima versão/);
  assert.match(furo, /áreas de integridade/);
  assert.doesNotMatch(furo, /`(?:cat|head|tail|grep|git|sort|tee|sed)\b|>\s*\S/, 'sem receita nem exemplo de comando');
  const cento = linhaCom(limites, /109 bloqueios indevidos/, 'Limites declarados');
  assert.ok(cento !== furo, 'o furo e os 109 são linhas separadas');
  assert.match(cento, /`export`.*`find`.*`echo`|`export`.*`echo`.*`find`/s);
  assert.doesNotMatch(limites, /redirecionamento da saída para um script[^\n]*segue negado/, 'o texto invertido sumiu');
  const muda = linhaCom(sec, /\*\*Guarda sem falso positivo no subagent\*\*/, 'Muda');
  assert.doesNotMatch(muda, /leitura ligada a shell, a escrita ou a execução/, 'a leitura com redirecionamento não segue negada em geral');
  assert.match(muda, /`tee`, `sed -i`, `sort -o` e `cp`/);
  const bl = linhaCom(backlogDaRaiz(), /Limite GM-33 \(T47, MA-5\)/, 'backlog');
  // GM-34 T4 (muda asserção): o furo fechou na 2.8.3 (T7), então o backlog diz que a guarda passou a barrar; o limite que fica e os 109 seguem nele
  assert.match(bl, /a guarda de subagent passou a barrar o redirecionamento da saída de uma leitura/);
  assert.doesNotMatch(bl, /ainda não barra o redirecionamento/, 'o furo não está mais aberto');
  assert.match(bl, /109/);
  assert.doesNotMatch(bl, /ainda nega, por engano, o redirecionamento/);
  // a guarda real, pelo hook (dist), com o papel implementador
  const repo = montar();
  const decide = (cmd) => rodar(repo, 'Bash', { command: cmd }, { ...IMPL_R1, cwd: repo });
  const passa = (cmd) => { const r = decide(cmd); assert.notEqual(r.decisao, 'deny', `${cmd} => ${r.motivo.slice(0, 120)}`); };
  const nega = (cmd) => { const r = decide(cmd); assert.equal(r.decisao, 'deny', `${cmd} deveria negar`); };
  passa('cat scripts/loop.mjs > saida.txt'); // o limite que fica na 2.8.3: este caso cai no dia em que a guarda o barrar
  nega('cat x.mjs > scripts/loop.mjs'); // o que a 2.8.3 barra (T7): sobrescrever o script
  nega('cat scripts/loop.mjs > x.mjs'); // e criar a cópia que o node roda
  nega('cat scripts/loop.mjs > .harness/entregas/x.txt'); // dentro da área de integridade segue negado
  nega('cat scripts/loop.mjs > tools/gabarito-gates/x.txt');
  for (const c of ['grep -n x scripts/loop.mjs | tee saida.txt', 'sed -i s/a/b/ scripts/loop.mjs', 'grep -n x scripts/loop.mjs | sort -o saida.txt', 'cp scripts/loop.mjs saida.txt']) nega(c); // o que o CHANGELOG diz que segue negado
  for (const c of ['export A=1; grep -n x scripts/loop.mjs', 'echo scripts/loop.mjs', 'find . -name loop.mjs', 'time grep -n x scripts/loop.mjs']) nega(c); // os que seguem negados por engano
  passa('grep -n x scripts/loop.mjs | cut -c1-80'); // os 188 que passam
  passa('wc -l scripts/entrega.mjs');
  nega('node scripts/entrega.mjs decidir'); // rodar o script de entrega segue negado
});

test('texto-da-2-8-2-pergunta-dono-grava-so-com-motivo: o CHANGELOG diz que grava `pergunta.dono` a pergunta que passa COM motivo e que a conversa do dono, o diário ilegível e o repositório sem plano passam sem gravar; o hook real confere', () => {
  const sec = secaoDoChangelog('2.8.2', '2.8.1');
  const l = linhaCom(sec, /\*\*Pergunta ao dono com motivo\*\*/, 'Muda');
  assert.ok(l.includes('Cada pergunta que passa com motivo grava `pergunta.dono`'), 'grava só com motivo');
  assert.doesNotMatch(l, /Cada pergunta que passa grava/);
  assert.match(l, /a conversa do dono, o diário ilegível e o repositório sem plano passam sem gravar/);
  assert.match(l, /só com loop ativo/, 'a marca do hook só com loop ativo');
  const novo = ({ loop = true } = {}) => {
    const repo = montar({ branch: 'feat/GM-10-x' });
    if (loop) {
      mkdirSync(join(repo, '.harness', 'entregas', 'GM-10'), { recursive: true });
      writeFileSync(join(repo, '.harness', 'entregas', 'GM-10', 'plano.json'), JSON.stringify({ entrega: 'GM-10', tasks: [{ id: 'T1', deps: [], arquivos: ['a.txt'] }] }));
    }
    return repo;
  };
  const perguntar = (repo, header) => rodar(repo, 'AskUserQuestion', { questions: [{ question: 'Qual?', header, options: [{ label: 'a', description: 'a' }, { label: 'b', description: 'b' }], multiSelect: false }] }, { session_id: 's1' });
  const gravadas = (repo) => eventosDe(repo).flatMap((f) => f.texto.split('\n').filter(Boolean).map((x) => JSON.parse(x))).filter((e) => e.tipo === 'pergunta.dono');
  const comMotivo = novo();
  assert.notEqual(perguntar(comMotivo, 'custo').decisao, 'deny');
  assert.equal(gravadas(comMotivo).length, 1, 'a pergunta com motivo grava');
  const semMotivo = novo();
  assert.equal(perguntar(semMotivo, 'livre').decisao, 'deny', 'controle: sem motivo e sem a conversa do dono, nega');
  assert.equal(gravadas(semMotivo).length, 0);
  const conversa = novo();
  const r = diario.append(join(conversa, '.harness', 'entregas', 'GM-10'), 's1', { ts: new Date().toISOString(), autor: 't@exemplo.com', sessao: 's1', agente: 'dono', tipo: 'dono.prompt', dados: { sha256: 'a'.repeat(64), chars: 5 } });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.notEqual(perguntar(conversa, 'livre').decisao, 'deny', 'a conversa que o dono abriu passa sem motivo');
  assert.equal(gravadas(conversa).length, 0, 'e passa sem gravar pergunta.dono');
  const semPlano = novo({ loop: false });
  assert.notEqual(perguntar(semPlano, 'livre').decisao, 'deny', 'sem plano nada muda');
  assert.equal(gravadas(semPlano).length, 0, 'e nada grava');
});

test('texto-da-2-8-2-retorno-de-agente-com-loop-ativo: o CHANGELOG diz que, com loop ativo na entrega da branch, o retorno de QUALQUER agente vira recibo (também o que não é do loop) e onde está o texto inteiro; o `agent.report` real do mod troca o retorno de um agente qualquer e deixa intacto sem loop', async () => {
  const sec = secaoDoChangelog('2.8.2', '2.8.1');
  const rec = linhaCom(sec, /\*\*Recibo no lugar do retorno\*\*/, 'Muda');
  assert.match(rec, /com loop ativo na entrega da branch \(a entrega tem `plano\.json`\), o retorno \(`agent\.report`\) de qualquer agente, também o que não é do loop/);
  assert.match(rec, /sem loop ativo, se a gravação falha, se há segredo no texto ou se o retorno já é um recibo válido, o texto original segue intacto/);
  assert.doesNotMatch(rec, /ou o agente não é do loop, o texto original/, 'o mod não confere se o agente é do loop');
  const uso = trechoDoChangelog(sec, 'Para quem já usa');
  assert.ok(uso.includes('`.harness/entregas/<id>/relatorios/<id do agente>.md`'), 'Para quem já usa diz onde está o texto inteiro');
  assert.match(uso, /também o que não é do loop/);
  assert.match(linhaCom(readFileSync(join(RAIZ, 'README.md'), 'utf8'), /Recibo, pergunta ao dono e sessão da vaga \(2\.8\.2\)/, 'README'), /com o mod e loop ativo na entrega da branch, o retorno de qualquer agente vira recibo/);
  const montarRepo = (loop) => {
    const repo = montar({ branch: 'feat/GM-10-x' });
    if (loop) {
      mkdirSync(join(repo, '.harness', 'entregas', 'GM-10'), { recursive: true });
      writeFileSync(join(repo, '.harness', 'entregas', 'GM-10', 'plano.json'), JSON.stringify({ entrega: 'GM-10', tasks: [] }));
    }
    return repo;
  };
  const $de = (repo) => ({
    plugin: { root: PLUGIN },
    session: { root: async () => repo, id: async () => 'sx', repo: async () => repo },
    fs: { exists: async (p) => existsSync(p) },
    process: { run: async (argv, o) => { const r = spawnSync(argv[0], argv.slice(1), { cwd: o.cwd ?? repo, input: o.stdin, encoding: 'utf8', timeout: o.timeoutMs }); return { exitCode: r.status, stdout: r.stdout, stderr: r.stderr }; } },
  });
  const handlers = new Map();
  registrarMod((...a) => { handlers.set(a[0], a.at(-1)); });
  const relatar = handlers.get('agent.report');
  const texto = 'Li os arquivos e nada mudou.\n\nSegundo parágrafo que só fica no arquivo.\nMAJOR x.js:3 quebra\n';
  const com = montarRepo(true);
  const r1 = await relatar($de(com), { agentId: 'Explore-1', text: texto }, async (e) => ({ text: e.text }));
  assert.match(r1.text, /^Recibo montado/, 'o agente que nada tem do loop (um Explore) também vira recibo');
  assert.ok(r1.text.includes('MAJOR x.js:3 quebra') && !r1.text.includes('Segundo parágrafo'), 'o recibo traz o 1º parágrafo e o MAJOR, não o resto');
  const arq = join(com, '.harness', 'entregas', 'GM-10', 'relatorios', 'Explore-1.md');
  assert.equal(readFileSync(arq, 'utf8'), texto, 'o texto inteiro está em relatorios/<id do agente>.md');
  assert.ok(r1.text.includes(arq));
  const sem = montarRepo(false);
  const r2 = await relatar($de(sem), { agentId: 'Explore-1', text: texto }, async (e) => ({ text: e.text }));
  assert.equal(r2.text, texto, 'sem loop ativo o texto segue intacto');
  assert.ok(!existsSync(join(sem, '.harness', 'entregas')), 'e nada é gravado');
  const r3 = await relatar($de(com), { agentId: '../fora', text: texto }, async (e) => ({ text: e.text }));
  assert.equal(r3.text, texto, 'id de agente fora da forma: intacto');
});

test('sombra-pelo-recibo-registra: com o mod e loop ativo o JSON da Sombra chega ao principal como "Recibo montado" (cortado) e o `registrar` real o recusa; o arquivo de `relatorios/` tem o texto inteiro e, dele, o `registrar` aceita; a skill manda ler o arquivo e o CHANGELOG declara o limite', async () => {
  const repo = montar({ branch: 'feat/GM-10-x' });
  const entrega = join(repo, '.harness', 'entregas', 'GM-10');
  mkdirSync(join(repo, 'docs'), { recursive: true });
  writeFileSync(join(repo, 'docs', 'spec.md'), '# Spec\n\n**REQ-A-1 Limite.** o limite é 10\n');
  mkdirSync(entrega, { recursive: true });
  writeFileSync(join(entrega, 'plano.json'), JSON.stringify({ entrega: 'GM-10', spec: 'docs/spec.md', tasks: [{ id: 'T1', deps: [], arquivos: ['src/a.txt'], reqs: ['REQ-A-1'] }] }));
  const SOMBRA = join(PLUGIN, 'gates', 'scripts', 'sombra.mjs');
  const sombra = (...args) => {
    const r = spawnSync(process.execPath, [SOMBRA, ...args, '--entrega', 'GM-10'], { cwd: repo, encoding: 'utf8', env: ENV_GIT });
    const linhas = r.stdout.trim().split('\n');
    assert.equal(linhas.length, 1, `uma linha de JSON: ${r.stdout} / ${r.stderr}`);
    return { rc: r.status, out: JSON.parse(linhas[0]) };
  };
  // 2 consultas: a recusa e o aceite não dividem estado (a recusa de uma não pode preparar o aceite da outra)
  const hashRecusa = sombra('perguntar', '--req', 'REQ-A-1', '--pergunta', 'Qual o limite, para a recusa?').out.hash;
  const hashAceite = sombra('perguntar', '--req', 'REQ-A-1', '--pergunta', 'Qual o limite, para o aceite?').out.hash;
  assert.match(hashRecusa, /^[0-9a-f]{64}$/);
  assert.notEqual(hashRecusa, hashAceite);
  // o que a Sombra devolve: 1 objeto JSON na ordem de campos de agents/gabarito-sombra.md, com mais de 1.200 caracteres
  const devolvido = JSON.stringify({ resposta: `Limite é 10. ${'a'.repeat(600)}`, texto: `Limite é 10 conforme A1. ${'b'.repeat(900)}`, pergunta_enviesada: false, fontes: ['docs/spec.md:3'] }, null, 2);
  assert.ok(devolvido.length > 1200, `o retorno tem ${devolvido.length} caracteres`);
  const $de = {
    plugin: { root: PLUGIN },
    session: { root: async () => repo, id: async () => 'sx', repo: async () => repo },
    fs: { exists: async (p) => existsSync(p) },
    process: { run: async (argv, o) => { const r = spawnSync(argv[0], argv.slice(1), { cwd: o.cwd ?? repo, input: o.stdin, encoding: 'utf8', timeout: o.timeoutMs }); return { exitCode: r.status, stdout: r.stdout, stderr: r.stderr }; } },
  };
  const handlers = new Map();
  registrarMod((...a) => { handlers.set(a[0], a.at(-1)); });
  const recebido = (await handlers.get('agent.report')($de, { agentId: 'gabarito-sombra-1', text: devolvido }, async (e) => ({ text: e.text }))).text;
  assert.match(recebido, /^Recibo montado/, 'o JSON da Sombra chega como recibo montado');
  const linhaDoArquivo = recebido.split('\n').find((l) => l.startsWith('texto inteiro do retorno: '));
  assert.ok(linhaDoArquivo, 'o recibo traz a linha `texto inteiro do retorno:`');
  const arquivo = linhaDoArquivo.slice('texto inteiro do retorno: '.length);
  assert.equal(arquivo, join(entrega, 'relatorios', 'gabarito-sombra-1.md'), 'o recibo traz o caminho do arquivo');
  assert.equal(readFileSync(arquivo, 'utf8'), devolvido, 'o arquivo tem o texto igual ao original');
  assert.ok(recebido.length < devolvido.length && !recebido.includes('b'.repeat(900)), 'o que o principal recebeu está cortado');
  const resposta = (nome, conteudo) => { const arq = join(repo, nome); writeFileSync(arq, conteudo); return arq; };
  // o texto que o principal recebeu, gravado como resposta.json: recusado
  const recusa = sombra('registrar', hashRecusa, resposta('resposta-recibo.json', recebido));
  assert.equal(recusa.out.erro, 'resposta_invalida', JSON.stringify(recusa.out));
  assert.notEqual(recusa.rc, 0);
  // o JSON lido do arquivo: aceito, e a decisão entra no diário
  const aceite = sombra('registrar', hashAceite, resposta('resposta-arquivo.json', readFileSync(arquivo, 'utf8')));
  assert.equal(aceite.rc, 0, JSON.stringify(aceite.out));
  const eventos = readdirSync(entrega).filter((n) => /^events\..+\.jsonl$/.test(n)).flatMap((n) => readFileSync(join(entrega, n), 'utf8').split('\n').filter((l) => l !== '').map((l) => JSON.parse(l)));
  const decisoes = eventos.filter((e) => e.tipo === 'decisao.sombra');
  assert.equal(decisoes.length, 1, 'só a resposta lida do arquivo entra no diário');
  assert.equal(decisoes[0].dados.pergunta_hash, hashAceite);
  assert.equal(readFileSync(join(repo, decisoes[0].dados.arquivo), 'utf8').startsWith('Limite é 10 conforme A1.'), true, 'o texto inteiro da Sombra está no arquivo da decisão');
  // a skill manda ler o arquivo antes do `registrar`; o CHANGELOG declara o limite
  const skill = readFileSync(join(PLUGIN, 'skills', 'gabarito-loop', 'SKILL.md'), 'utf8');
  assert.match(skill, /Recibo montado = JSON cortado: antes do `registrar` leia o arquivo de `texto inteiro do retorno:` e copie o objeto inteiro, não complete de cabeça\./);
  assert.ok(skill.indexOf('Recibo montado = JSON cortado') > skill.indexOf('registrar <hash> <resposta.json>'), 'a instrução fica junto do `registrar` da Sombra');
  const lim = linhaCom(trechoDoChangelog(secaoDoChangelog('2.8.2', '2.8.1'), 'Limites declarados'), /a resposta da Sombra também chega ao principal como recibo/, 'Limites declarados');
  assert.ok(lim.includes('com o JSON cortado') && lim.includes('o `resposta.json` sai do arquivo em `relatorios/`') && lim.includes('`sombra-pelo-recibo-registra`'), lim);
});

test('texto-da-2-8-2-nomes-sem-chamador:o CHANGELOG diz que a abertura só aplica `<entrega> <assunto>` e que os nomes da regente e do subagent são função pronta sem ligação (e o backlog também); nenhum chamador no código, nas skills, nos agentes nem no mod', () => {
  const sec = secaoDoChangelog('2.8.2', '2.8.1');
  const ver = linhaCom(sec, /\*\*Ver a sessão da vaga\*\*/, 'Muda');
  assert.ok(ver.includes('O nome que a abertura aplica é `<entrega> <assunto>`'), 'só esse nome é aplicado');
  assert.match(ver, /os nomes da regente \(`<guarda-chuva> orquestrador`\) e do subagent \(`<entrega> <task> <papel>`[^)]*\) existem como função pronta, ainda sem ligação/);
  assert.doesNotMatch(ver, /O nome da sessão é previsível/);
  assert.match(linhaCom(trechoDoChangelog(sec, 'Limites declarados'), /nomes da regente e do subagent/, 'Limites declarados'), /sem ligação/);
  const bl = linhaCom(backlogDaRaiz(), /nomeDaRegente/, 'backlog');
  assert.ok(bl.includes('nomeDoSubagent') && /sem (chamador|ligação)/.test(bl) && bl.includes('REQ-SES-3'), 'o backlog lista as duas funções sem ligação');
  // o código: só a definição, em nenhum outro arquivo do plugin
  const arquivos = [];
  const anda = (d) => { for (const n of readdirSync(d)) { if (n === 'node_modules' || n === 'test') continue; const p = join(d, n); if (statSync(p).isDirectory()) anda(p); else if (/\.(mjs|js|ts|md|sh|json)$/.test(n)) arquivos.push(p); } };
  for (const d of ['gates/scripts', 'gates/lib', 'gates/src', 'gates/dist', 'mod', 'skills', 'agents', 'commands', 'reference', 'hooks', 'templates']) anda(join(PLUGIN, d));
  const vaga = join(PLUGIN, 'gates', 'scripts', 'loop-vaga.mjs');
  for (const f of arquivos) {
    if (f === vaga) continue;
    const t = readFileSync(f, 'utf8');
    assert.ok(!t.includes('nomeDaRegente') && !t.includes('nomeDoSubagent'), `${relative(PLUGIN, f)} cita um dos nomes sem ligação`);
  }
  const src = readFileSync(vaga, 'utf8');
  for (const nome of ['nomeDaRegente', 'nomeDoSubagent']) assert.equal(src.split(`${nome}(`).length - 1, 1, `${nome} só aparece na definição`);
  assert.ok(src.split('nomeDaSessao(').length - 1 >= 2, 'nomeDaSessao tem definição e chamador (a abertura)');
});

test('texto-da-2-8-2-iterm-e-o-unico-aceito-e-nao-medido: o CHANGELOG diz que só o iTerm é aceito e que a medição por terminal e a aba na janela certa não foram vistas; o terminal real só abre aba no iTerm', async () => {
  const sec = secaoDoChangelog('2.8.2', '2.8.1');
  const ver = linhaCom(sec, /\*\*Ver a sessão da vaga\*\*/, 'Muda');
  assert.match(ver, /só no iTerm, o único terminal que o código aceita \(a medição por terminal não foi feita e a aba na janela certa ainda não foi vista em sessão real\)/);
  assert.doesNotMatch(sec, /único terminal medido/);
  const lim = trechoDoChangelog(sec, 'Limites declarados');
  assert.match(linhaCom(lim, /`sessao mostrar` abre a aba só no iTerm/, 'Limites declarados'), /A medição por terminal não foi feita, nem a da aba na janela certa em sessão real/);
  assert.match(linhaCom(readFileSync(join(RAIZ, 'README.md'), 'utf8'), /Recibo, pergunta ao dono e sessão da vaga \(2\.8\.2\)/, 'README'), /abre a aba da vaga no iTerm \(nos outros terminais imprime o comando\)/);
  assert.match(readFileSync(join(PLUGIN, 'gates', 'lib', 'terminal.mjs'), 'utf8'), /MA-1, a medição por terminal, ainda não foi feita/, 'o código diz o mesmo');
  assert.deepEqual(Object.entries(TERMINAIS_MEDIDOS).filter(([, v]) => v).map(([k]) => k), ['iterm'], 'só o iTerm é aceito');
  const chamadas = [];
  const rodarFalso = async (cmd) => { chamadas.push(cmd); return { rc: 0, stdout: 'ok\n', stderr: '' }; };
  const uuid = '11111111-2222-3333-4444-555555555555';
  const iterm = await mostrarSessao({ env: { TERM_PROGRAM: 'iTerm.app', ITERM_SESSION_ID: `w0t0p0:${uuid}` }, id: 'abc-1', rodar: rodarFalso });
  assert.equal(iterm.aba, true);
  assert.deepEqual(chamadas, ['osascript']);
  for (const env of [{ TERM_PROGRAM: 'Apple_Terminal' }, { TERM_PROGRAM: 'vscode' }, { TERM_PROGRAM: 'vscode', CURSOR_TRACE_ID: 'x' }, {}]) {
    const r = await mostrarSessao({ env, id: 'abc-1', rodar: rodarFalso });
    assert.equal(r.aba, false, JSON.stringify(env));
    assert.equal(r.comando, 'claude attach abc-1');
  }
  assert.equal(chamadas.length, 1, 'os outros terminais não chamam o osascript');
});

test('texto-da-2-8-2-sessao-p-nao-medido: o CHANGELOG e o backlog dizem que o `-p` no SessionStart é "não medido", como o código', () => {
  const sec = secaoDoChangelog('2.8.2', '2.8.1');
  assert.match(linhaCom(trechoDoChangelog(sec, 'Limites declarados'), /`claude -p` sem a variável/, 'Limites declarados'), /o SessionStart não mostra o `-p` \(não medido\)/);
  assert.match(linhaCom(backlogDaRaiz(), /Limite GM-33 \(T30\)/, 'backlog'), /não mostra o `-p` \(não medido\)/);
  assert.match(readFileSync(join(PLUGIN, 'gates', 'scripts', 'cartao-sessao.mjs'), 'utf8'), /`-p` não entra: o SessionStart não o mostra \(não medido\)/);
});

test('texto-da-2-8-2-recibo-campos-e-tetos: o CHANGELOG diz que o campo que o comando já tinha vale, que o teto de 1.200 e a mensagem de 400 não contam `bloqueia` e que BLOCKER e MAJOR vão inteiros; o código real confere', async () => {
  const sec = secaoDoChangelog('2.8.2', '2.8.1');
  const forma = linhaCom(sec, /\*\*Saída do CLI em forma fixa\*\*/, 'Muda');
  assert.match(forma, /o comando que já tinha um campo com um desses nomes mantém o dele \(no comando `recibo` o número de achados sai em `bloqueia_total`\)/);
  const rec = linhaCom(sec, /\*\*Recibo no lugar do retorno\*\*/, 'Muda');
  assert.match(rec, /até 1\.200 caracteres quando não há BLOCKER nem MAJOR; com achado não há teto/);
  assert.doesNotMatch(rec, /até 1\.200 caracteres sem contar/);
  assert.match(rec, /a de até 400 entre sessões, também sem contar o `bloqueia`/);
  assert.match(rec, /BLOCKER e MAJOR vão por inteiro, nunca cortados\./);
  // o campo que o comando já tinha vale
  const s = comRecibo({ ok: true, bloqueia: 3, relatorio: 'x.md', extra: 1 }, { cli: 'loop', argv: ['proxima'] });
  assert.equal(s.bloqueia, 3);
  assert.equal(s.relatorio, 'x.md');
  assert.equal(s.extra, 1);
  assert.equal(s.resultado, 'ok');
  // `recibo --de`: os 1.200 não contam o bloqueia, a mensagem de 400 também não, e o achado vai inteiro
  const dir = mkdtempSync(join(tmpdir(), 'gm33-t32r1-'));
  class Falha extends Error { constructor(erro, msg, extra, rc) { super(msg); this.erro = erro; this.rc = rc; } }
  const sha = 'a'.repeat(40);
  const achado = (n) => ({ nivel: n % 2 ? 'MAJOR' : 'BLOCKER', texto: `${'achado longo '.repeat(20)}#${n}`.slice(0, 280), arquivo: `a/b${n}.js:${n}` });
  const com = join(dir, 'com.json');
  writeFileSync(com, JSON.stringify({ resultado: 'REPROVADO', sha, bloqueia: [1, 2, 3, 4, 5, 6].map(achado), proxima: 'corrigir os achados da lista', relatorio: 'relatorios/T1-revisor-r1.md', faltou: [] }));
  const o = await reciboDoCli({ Falha, cwd: dir }, [], { de: com });
  assert.ok(o.caracteres > 1200, `o texto com 6 achados passa de 1.200 (${o.caracteres})`);
  for (const n of [1, 2, 3, 4, 5, 6]) assert.ok(o.texto.includes(achado(n).texto), `o achado ${n} vai inteiro`);
  const m = await reciboDoCli({ Falha, cwd: dir }, [], { de: com, mensagem: true });
  assert.ok(m.caracteres > 400, 'a mensagem passa de 400 por causa do bloqueia');
  assert.ok(m.mensagem.split(' | bloqueia: ')[0].length <= 400, 'e a parte sem o bloqueia cabe nos 400');
  for (const n of [1, 2, 3, 4, 5, 6]) assert.ok(m.mensagem.includes(achado(n).texto), `o achado ${n} vai inteiro na mensagem`);
  const sem = join(dir, 'sem.json');
  writeFileSync(sem, JSON.stringify({ resultado: 'APROVADO', sha, bloqueia: [], proxima: 'integrar', relatorio: 'relatorios/T1-revisor-r1.md', faltou: Array.from({ length: 7 }, (_, i) => `faltou ${i} ${'x'.repeat(190)}`) }));
  await assert.rejects(reciboDoCli({ Falha, cwd: dir }, [], { de: sem }), (e) => e.erro === 'recibo_invalido', 'sem achado, acima de 1.200 recusa');
  // 1 achado e o resto (fora do bloqueia) acima de 1.200 passa: com achado não há teto; o mesmo recibo sem achado recusa
  const um = join(dir, 'um.json');
  writeFileSync(um, JSON.stringify({ resultado: 'REPROVADO', sha, bloqueia: [achado(1)], proxima: 'corrigir o achado', relatorio: 'relatorios/T1-revisor-r1.md', faltou: Array.from({ length: 7 }, (_, i) => `faltou ${i} ${'x'.repeat(190)}`) }));
  const passa = await reciboDoCli({ Falha, cwd: dir }, [], { de: um });
  assert.ok(passa.caracteres > 1200 + achado(1).texto.length, `com 1 achado o resto passa de 1.200 (${passa.caracteres})`);
  const igual = join(dir, 'igual.json');
  writeFileSync(igual, JSON.stringify({ ...JSON.parse(readFileSync(um, 'utf8')), bloqueia: [] }));
  await assert.rejects(reciboDoCli({ Falha, cwd: dir }, [], { de: igual }), (e) => e.erro === 'recibo_invalido', 'o mesmo resto sem achado recusa');
});

test('texto-da-2-8-2-volta-a-2-8-1: o que a seção "Volta" diz do que é novo vale contra o código e, com a tag, contra a 2.8.1 (o tipo `dono.prompt` e a categoria `dona_ilegivel` não existem lá)', async (t) => {
  // Sem a tag `gabarito-mestre--v2.8.1` no clone a comparação com a 2.8.1 sai como `skip`: os checkouts do job `gates` do ci.yml não trazem tags, então no CI só a parte contra o código vale.
  const volta = trechoDoChangelog(secaoDoChangelog('2.8.2', '2.8.1'), 'Volta');
  assert.match(volta, /O evento `dono\.prompt` é ignorado com aviso \(a 2\.8\.1 o lê como evento de versão mais nova e pede para atualizar o plugin\)/);
  assert.match(volta, /A categoria `dona_ilegivel` é nova: um `pergunta\.dono` com ela já gravado tem forma inválida para a 2\.8\.1, que não a conhece/);
  assert.match(volta, /`sessao\.inicio\.dados\.auxiliar` passa a ser ignorado/);
  assert.match(volta, /O PR só de título volta a publicar a entrega\./);
  const { CATEGORIAS, TIPOS_EVENTO } = await import('../dist/formas.js');
  assert.ok(CATEGORIAS.includes('dona_ilegivel') && TIPOS_EVENTO.includes('dono.prompt'), 'a 2.8.2 tem os dois');
  const antiga = spawnSync('git', ['show', 'gabarito-mestre--v2.8.1:plugins/gabarito-mestre/gates/src/formas.ts'], { cwd: RAIZ, encoding: 'utf8' });
  if (antiga.status !== 0) return t.skip('a tag gabarito-mestre--v2.8.1 não existe neste clone');
  assert.ok(!antiga.stdout.includes("'dono.prompt'") && !antiga.stdout.includes("'dona_ilegivel'"), 'a 2.8.1 não conhece nenhum dos dois');
  const unico = spawnSync('git', ['show', 'gabarito-mestre--v2.8.1:plugins/gabarito-mestre/gates/src/depende.ts'], { cwd: RAIZ, encoding: 'utf8' });
  assert.match(unico.stdout, /atualizar o plugin[^\n]*evento de uma versão mais nova/, 'o evento de tipo desconhecido vira o aviso de atualizar o plugin');
});

test('texto-da-2-8-2-fumaca-sem-diario-a-mao: o cabeçalho da fumaça não promete que nenhum passo grava o diário à mão, porque um passo grava `fato.medido` por `append`', () => {
  const f = readFileSync(join(PLUGIN, 'gates', 'test', 'fumaca-gm33.test.mjs'), 'utf8');
  const cab = f.slice(0, f.indexOf('*/'));
  assert.doesNotMatch(cab, /Nenhum passo monta o diário à mão/);
  assert.match(cab, /Só um passo grava evento à mão \(o `fato\.medido` da branch/);
  const chamadas = f.split('\n').filter((l) => /\bappend\(/.test(l) && !/^\s*(import|\/\/|\*)/.test(l));
  assert.equal(chamadas.length, 1, 'um só `append` à mão na fumaça');
  assert.ok(chamadas[0].includes("tipo: 'fato.medido'"));
});

test('texto-da-2-8-2-ci-do-linux: o CHANGELOG diz que o CI roda os testes de gates só no ubuntu (o macos cobre o instalador e os hooks), no PR e nos pushes para `main` e `next`, como o workflow', () => {
  const lim = trechoDoChangelog(secaoDoChangelog('2.8.2', '2.8.1'), 'Limites declarados');
  assert.match(linhaCom(lim, /Linux/, 'Limites declarados'), /o CI roda os testes de gates só no ubuntu \(o macos cobre o instalador e os hooks\), no PR e nos pushes para `main` e `next`/);
  assert.doesNotMatch(linhaCom(lim, /Linux/, 'Limites declarados'), /o CI \(ubuntu e macos\) os roda/);
  const ci = readFileSync(join(RAIZ, '.github', 'workflows', 'ci.yml'), 'utf8');
  assert.match(ci, /\n {2}pull_request:\n {2}push:\n {4}branches: \[main, next\]/);
  // o `runs-on` de cada job, lido do job (um job vai de `  <nome>:` ao próximo)
  const jobs = Object.fromEntries(ci.split(/\n(?=  [a-z][a-z-]*:\n)/).slice(1).map((b) => [b.match(/^ {2}([a-z-]+):/)[1], b]));
  const dosGates = Object.entries(jobs).filter(([, b]) => /run: cd plugins\/gabarito-mestre\/gates && npm test/.test(b));
  assert.equal(dosGates.length, 1, 'um só job roda `npm test` de gates');
  assert.match(dosGates[0][1], /runs-on: ubuntu-latest\n/, 'o job que roda os testes de gates é só ubuntu');
  assert.doesNotMatch(dosGates[0][1], /macos/);
  for (const nome of ['instalador', 'hooks']) assert.match(jobs[nome], /os: \[ubuntu-latest, macos-latest\]/, `o ${nome} roda no macos também`);
});

// ── GM-34 T4: a skill diz quando pedir o /loop e como segue a retomada e o teto; o CHANGELOG [2.8.3] diz onde cada coisa aparece e nunca dá por fechado o que ficou parcial ou adiado ──────────────────────
import { ambiente as ambienteCli, planoDe as planoCli } from './_loop-cli-helpers.mjs';
import { JANELA_1M, MAX_TOKENS_1M } from '../lib/config.mjs';

/** A linha do `retomar` na skill: só texto, sem CLI. O `mutar` conta como `nao_provada` a morte em menos de 25 % do tempo do basal (T4 r1): um teste só de texto cai tão rápido quanto o basal dele. */
const textoDaRetomada = () => {
  const l = linhaDo(lerSkill(), '   - `retomar` (`task`):');
  assert.ok(l !== undefined, 'a skill não ensina o `retomar`');
  assert.match(l, /Reabra-a 1 vez por trecho sem progresso \(veredito, `concluir` sem `--motivo` ou `gate` com sha novo a devolve\), sem agente vivo nela:/);
  assert.match(l, /Duas mortes sem progresso: o núcleo devolve `parar nao_conseguiu` e você escala;/);
  assert.doesNotMatch(l, /Nunca uma 2ª vez/, 'a 2.8.2 proibia a 2ª retomada; a 2.8.3 a devolve com o progresso');
  assert.match(l, /loop\.mjs" reabrir <task>/);
  assert.match(l, /nao_conseguiu/);
};

test('skill-retomar-texto-da-linha: a linha do `retomar` da skill diz 1 vez por trecho sem progresso, o que devolve a vez e as duas mortes sem progresso em `nao_conseguiu`; a frase da 2.8.2 (nunca uma 2ª vez) saiu', () => textoDaRetomada());

test('skill-retomar-volta-com-progresso: a skill manda reabrir 1 vez por trecho sem progresso e diz o que devolve a vez; o CLI real faz o que ela diz: o `concluir` sem `--motivo` devolve a vez, a reentrega não, e duas mortes sem progresso param em `nao_conseguiu`', () => {
  textoDaRetomada();
  const voo = () => {
    const amb = ambienteCli({ plano: planoCli([{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }]) }); // 1 task só: com outra livre o `proxima` despacha a outra
    const ok = (a) => { const r = amb.cli(a); assert.equal(r.rc, 0, `${a.join(' ')}: ${r.out}${r.err}`); return r.j; };
    return { amb, ok, acao: () => ok(['proxima', '--vivos', '0']).acao };
  };
  // sem progresso entre as duas mortes: a 2ª para
  const a = voo();
  a.ok(['abrir', 'T1']); a.ok(['iniciar', 'T1', 'implementador']);
  assert.equal(a.acao().tipo, 'retomar', '1ª morte: retomar');
  a.ok(['reabrir', 'T1']); a.ok(['iniciar', 'T1', 'implementador']);
  const parou = a.acao();
  assert.deepEqual([parou.tipo, parou.motivo, parou.task], ['parar', 'nao_conseguiu', 'T1'], '2ª morte sem progresso: parar');
  // com o `concluir` sem `--motivo` entre elas: a vez volta
  const b = voo();
  b.ok(['abrir', 'T1']); b.ok(['iniciar', 'T1', 'implementador']);
  b.ok(['reabrir', 'T1']); b.ok(['iniciar', 'T1', 'implementador']);
  b.amb.commitNaWt('T1', 'src/t1.txt');
  b.ok(['concluir', 'T1']); b.ok(['iniciar', 'T1', 'revisor']);
  assert.equal(b.acao().tipo, 'retomar', 'o `concluir` sem `--motivo` devolveu a vez');
  // a reentrega (`concluir --motivo`) não devolve: depois dela, a morte seguinte da retomada gasta para
  b.ok(['reabrir', 'T1']);
  b.amb.commitNaWt('T1', 'src/t1.txt', 'novo\n');
  b.ok(['concluir', 'T1', '--motivo', 'sombra']); b.ok(['iniciar', 'T1', 'revisor']);
  const reentrega = b.acao();
  assert.deepEqual([reentrega.tipo, reentrega.motivo], ['parar', 'nao_conseguiu'], 'a reentrega não devolve a vez');
});

test('skill-retomada-excecao: a linha do `retomar` diz que o `gate` com sha novo também devolve a vez; pelo CLI real a reentrega por `gate` com commit que o revisor não viu devolve, e a por `sombra` (o caso do teste acima) não', () => {
  textoDaRetomada();
  const reentrega = (motivo) => {
    const amb = ambienteCli({ plano: planoCli([{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }]) });
    const ok = (a) => { const r = amb.cli(a); assert.equal(r.rc, 0, `${a.join(' ')}: ${r.out}${r.err}`); return r.j; };
    ok(['abrir', 'T1']); ok(['iniciar', 'T1', 'implementador']);
    amb.commitNaWt('T1', 'src/t1.txt');
    ok(['concluir', 'T1']); ok(['iniciar', 'T1', 'revisor']);
    ok(['reabrir', 'T1']); // a retomada gasta aqui
    amb.commitNaWt('T1', 'src/t1.txt', 'commit que o revisor não viu\n');
    ok(['concluir', 'T1', '--motivo', motivo]); ok(['iniciar', 'T1', 'revisor']);
    return ok(['proxima', '--vivos', '0']).acao;
  };
  const gate = reentrega('gate');
  assert.deepEqual([gate.tipo, gate.task], ['retomar', 'T1'], `o gate com sha novo devolve a vez: ${JSON.stringify(gate)}`);
  const sombra = reentrega('sombra');
  assert.deepEqual([sombra.tipo, sombra.motivo], ['parar', 'nao_conseguiu'], 'a sombra não devolve');
});

test('skill-orcamento-pelo-tamanho: a SKILL.md diz 4,5× o esperado pelo tamanho e não diz mais 3× a mediana, e segue em 80 linhas e 20.945 bytes', () => {
  const t = lerSkill();
  const l = t.split('\n').find((x) => x.startsWith('   - `parar{motivo}`:'));
  assert.ok(l !== undefined, 'a skill não ensina o `parar{motivo}`');
  assert.match(l, /2 abordagens novas sem convergir ou tempo\/tokens acima de 4,5× o esperado pelo tamanho mandam a task ao dono \(`\/gabarito-mestre:liberar <task>`\)/);
  assert.doesNotMatch(t, /3× a mediana/, 'a regra de 3× a mediana saiu (D-G22)');
  assert.ok(t.split('\n').length <= 80, `SKILL.md tem ${t.split('\n').length} linhas`);
  assert.ok(Buffer.byteLength(t) <= 20_945, `SKILL.md tem ${Buffer.byteLength(t)} bytes (limite 20.945)`);
});

test('skill-teto-segue-a-saida-da-recusa: no teto, a skill manda seguir a saída da recusa (`liberacao.saida` ou o `aviso`) e só sem ela escalar ao dono; o anexo diz os dois lugares da saída; o `liberar` do dono segue sendo só dele', () => {
  const l = lerSkill().split('\n').find((x) => x.startsWith('   - `parar{motivo}`:'));
  assert.ok(l !== undefined, 'a skill não ensina o `parar{motivo}`');
  assert.match(l, /`sombra_nao_liberou`\) nada grava: siga a saída em `liberacao\.saida` ou no `aviso`, e só sem ela escale ao dono\./);
  assert.doesNotMatch(l, /nada grava: escale ao dono/, 'a 2.8.2 escalava ao dono sem olhar a saída');
  assert.match(l, /`\/gabarito-mestre:liberar <task>` \(recomeça em `pendente`\); você não o invoca\./, 'o liberar segue sendo do dono');
  const anexo = anexoDaSkill();
  assert.match(anexo, /`acao\.liberacao\.saida` e, em `aviso`, 1 linha `<task>: …` por task recusada/);
  assert.ok(testeExiste('recusa-diz-a-saida', 'recusa-emenda-cli.test.mjs'), 'a saída que a skill manda seguir tem teste pelo CLI real');
  assert.ok(testeExiste('recusa-nunca-libera', 'recusa-emenda-cli.test.mjs'));
});

const PEDE_LOOP = /`\/loop`/;
const SO_SEM_O_MOD = /sem o mod|sem mod|stop ou (o )?painel/i;

test('skill-loop-so-sem-o-mod: SKILL.md e fila-e-vaga.md só pedem /loop sem o mod, ou quando o Stop ou o painel pedir; a regra de nunca pedir /clear sem o wakeup segue; o anexo manda fechar a sessão antiga na troca; o caso da 2.8.2 que proibia citar o relógio saiu', () => {
  const skill = lerSkill();
  const anexo = anexoDaSkill();
  assert.match(skill, /Com o mod, o relógio retoma: não arme `\/loop`, salvo se o Stop ou painel pedir\. Sem o mod, na 1ª mensagem peça ao dono para ligar o loop automático \(`\/loop` sem intervalo\)\./);
  assert.doesNotMatch(skill, /Na 1ª mensagem da entrega, sem o `\/loop` dinâmico ativo, peça ao dono/, 'a frase da 2.8.2 pedia o /loop com o mod também');
  for (const [nome, t] of [['SKILL.md', skill], ['fila-e-vaga.md', anexo]]) {
    const linhas = t.split('\n').filter((x) => PEDE_LOOP.test(x));
    assert.ok(linhas.length >= 2, `${nome}: ${linhas.length} linhas citam o /loop`);
    for (const x of linhas) assert.match(x, SO_SEM_O_MOD, `${nome}: a linha pede o /loop sem dizer "sem o mod" nem "Stop ou painel": ${x.slice(0, 140)}`);
  }
  assert.match(skill, /sem o mod, arme o wakeup do `\/loop` com o `prompt_loop`/);
  assert.match(skill, /Sem o mod, rode a entrega sob `\/loop` dinâmico \(sem intervalo\)\./);
  assert.match(anexo, /- Sem o mod, rode a entrega sob `\/loop` dinâmico:/);
  assert.match(anexo, /Sem o mod \(ou com o relógio parado\), o Stop, o painel e o DEPENDE repetem o aviso do `\/loop` até o sinal aparecer\./);
  // a regra de nunca pedir /clear sem o wakeup segue nas 2 linhas que pedem o /clear ao dono
  assert.equal(skill.split('Sem o wakeup do `/loop` armado, nunca peça `/clear`').length - 1, 2);
  // o anexo manda fechar a sessão antiga na troca, e diz por quê: o relógio acorda quem iniciou a última task (a dona do diário, `dona-pelo-cli-real`)
  assert.match(anexo, /- Trocou de sessão no mesmo checkout: feche a antiga\. O relógio acorda quem iniciou a última task\./);
  assert.ok(testeExiste('dona-pelo-cli-real', 'relogio.test.mjs'));
  // a skill agora cita o relógio, e o `liberar` com origem segue fora do texto
  assert.match(skill, /o relógio retoma/);
  for (const t of [skill, anexo]) assert.doesNotMatch(t, /--origem (orquestrador|automatica)/);
  // o que o Stop e o painel fazem com o relógio falando é o que a skill diz
  assert.ok(testeExiste('relogio-ativo-nao-pede-o-loop', 'relogio-ligacao.test.mjs'));
});

test('skill-entrega-diz-quem-acorda: a espera da CI do push usa `gh run watch <run>` em segundo plano e relê, e a skill segue em 80 linhas e 20.945 bytes', () => {
  const skill = lerSkill();
  const ent = skill.slice(skill.indexOf('## Entrega'), skill.indexOf('## Slots'));
  assert.match(ent, /Run em curso \(`status` diferente de `completed`\) ⇒ `gh run watch <run>` em segundo plano e reler, nunca declarar; nenhum run ainda ⇒ esperar\./);
  assert.doesNotMatch(ent, /⇒ esperar e reler/, 'a 2.8.2 pedia esperar sem dizer quem acorda');
  assert.match(ent, /gh run rerun <run> --failed/, 'o `<run>` do watch é o mesmo do rerun');
  assert.ok(Buffer.byteLength(skill) <= 20_945, `SKILL.md tem ${Buffer.byteLength(skill)} bytes (limite 20.945)`);
  assert.ok(skill.split('\n').length <= 81, `SKILL.md tem ${skill.split('\n').length - 1} linhas (limite 80)`);
});

/** Os nomes de teste que o texto cita, no formato `a`, `b` e `c` (`arquivo.test.mjs`), com o arquivo de cada um. */
const NOMES_CITADOS = /((?:`[a-z0-9-]+`(?:, | e ))*`[a-z0-9-]+`) \(`([A-Za-z0-9._-]+\.test\.(?:mjs|ts))`\)/g;
const citados = (sec) => [...sec.matchAll(NOMES_CITADOS)].flatMap(([, nomes, arquivo]) => [...nomes.matchAll(/`([a-z0-9-]+)`/g)].map((m) => [m[1], arquivo]));
const ABERTAS_NA_2_8_3 = [87, 132];

test('texto-da-2-8-3-diz-onde-aparece: cada teste citado no CHANGELOG [2.8.3] existe com o nome exato; nenhuma issue fecha; a #132 é parcial e a #87 segue com o dono; o que fica para a GM-28 é adiado; o relógio substitui o /loop com o mod e sem o mod nada muda; a janela diz o que muda para quem já usa', () => {
  const sec = secaoDoChangelog('2.8.3', '2.8.2');
  const refs = citados(sec);
  assert.ok(refs.length >= 30, `${refs.length} testes citados`);
  for (const [nome, arquivo] of refs) assert.ok(testeComNome(nome, arquivo), `o teste ${nome} não existe em ${arquivo}`);
  for (const nome of ['fumaca-gm34-revisor-de-sha-antigo', 'fumaca-gm34-executor', 'fumaca-gm34-relogio-na-entrega', 'volta-2-8-2']) assert.ok(refs.some(([n, a]) => n === nome && a === 'fumaca-gm34.test.mjs'), `o CHANGELOG cita ${nome}`);
  // nenhuma issue fecha: não há "Issues que fecham"; a #132 é a única linha de "Parcial", e a #87 segue com o dono (REQ-SOM-2)
  assert.doesNotMatch(sec, /### Issues que fecham/, 'a 2.8.3 não fecha issue');
  const parcial = trechoDoChangelog(sec, 'Parcial');
  assert.deepEqual(parcial.split('\n').filter((l) => /^- #\d+/.test(l)).map((l) => Number(/^- #(\d+)/.exec(l)[1])), [132], 'só a #132 é parcial');
  const l132 = linhaCom(parcial, /^- #132/, 'Parcial');
  assert.match(l132, /\(parcial\)/);
  assert.match(l132, /a parada por `orcamento_estourado` segue com o dono até o REQ-SOM-2 \(#87\), e a issue segue aberta/);
  for (const l of sec.split('\n')) {
    const cita = ABERTAS_NA_2_8_3.filter((n) => new RegExp(`#${n}\\b`).test(l));
    if (cita.length === 0 || l.startsWith('### ')) continue;
    assert.doesNotMatch(l, /\bfech(a|am|ada|adas|ado|ou)\b/i, `a linha dá por fechada a #${cita.join(', #')}: ${l.slice(0, 100)}`);
    assert.match(l, /parcial|segue|aberta/i, `a linha da #${cita.join(', #')} não diz que fica aberta: ${l.slice(0, 100)}`);
  }
  // o adiado: o que o relógio deixa para a GM-28 não é dado como entregue
  const adiado = trechoDoChangelog(sec, 'Adiado');
  const gm28 = linhaCom(adiado, /GM-28/, 'Adiado');
  for (const parte of ['mensagem entre sessões', 'leitura por conta de vaga', 'aviso nativo']) assert.ok(gm28.includes(parte), `o adiado para a GM-28 cita "${parte}"`);
  assert.doesNotMatch(gm28, /entregue|entregues|entra na 2\.8\.3|chega na 2\.8\.3/i, 'o que fica para a GM-28 não é dado como entregue');
  // o relógio
  const relogio = linhaCom(trechoDoChangelog(sec, 'Muda'), /\*\*Relógio sem modelo\*\*/, 'Muda');
  assert.match(relogio, /O relógio substitui o `\/loop` com o mod ativo, e o Stop e o painel não pedem o `\/loop` enquanto ele fala\./);
  assert.match(relogio, /Sem o mod nada muda: o `\/loop` segue como na 2\.8\.2\./);
  // a janela: o que muda para quem já usa vale contra as constantes do código
  const usa = trechoDoChangelog(sec, 'Para quem já usa');
  const janela = linhaCom(usa, /gabarito-instalar --atualizar/, 'Para quem já usa');
  assert.match(janela, /sem rodar `gabarito-instalar --atualizar`, a limpeza segue em 200 mil/);
  assert.match(janela, /a limpeza fica em 500 mil em janela de 1M/);
  assert.equal(CONTEXTO_PADRAO.max_tokens, 200_000, 'o padrão do código é 200 mil');
  assert.equal(MAX_TOKENS_1M, 500_000);
  assert.equal(JANELA_1M, 1_000_000);
  assert.match(linhaCom(trechoDoChangelog(sec, 'Muda'), /\*\*Janela de 1 milhão/, 'Muda'), /`autoCompactWindow: 1000000`.*`contexto\.max_tokens: 500000`/);
  // nenhum evento novo, como diz a Volta (a prova com a 2.8.2 real está em `volta-2-8-2`)
  assert.match(sec, /- Nenhum evento novo no diário\./);
  // a skill segue nos limites
  assert.ok(Buffer.byteLength(lerSkill()) <= 20_945 && lerSkill().split('\n').length <= 81, 'SKILL.md dentro de 80 linhas e 20.945 bytes');
});

// o corpo da seção [2.8.2] do CHANGELOG, como estava na tag gabarito-mestre--v2.8.2: a 2.8.3 não o reescreve (o furo do redirecionamento e os 109 seguem ali como histórico)
const SHA256_DA_SECAO_2_8_2 = 'fb7094d236d43e0928ac56d6399e1704ebae76e8b3fccacd0705b91716fe9ede';

/** O que o CHANGELOG [2.8.3] e o backlog dizem da guarda: só texto, sem a guarda real (ver `textoDaRetomada`). */
async function textoDaGuarda() {
  const { createHash } = await import('node:crypto');
  const sec = secaoDoChangelog('2.8.3', '2.8.2');
  const muda = linhaCom(trechoDoChangelog(sec, 'Muda'), /\*\*Guarda: leitura redirecionada para script\*\*/, 'Muda');
  assert.match(muda, /a guarda nega a subagent a leitura que cita um script coberto e redireciona a saída para um arquivo que o node roda \(`\.js`, `\.mjs`, `\.cjs`, `\.ts`, `\.mts` ou `\.cts`, em qualquer caixa\) ou para um nome sem extensão/);
  assert.match(muda, /Seguem passando o redirecionamento para arquivo de texto \(`\.txt`, `\.patch`, por exemplo\), para `\/dev\/null` e `2>&1`, e o orquestrador não muda\./);
  const limite = linhaCom(trechoDoChangelog(sec, 'Limites declarados'), /cópia do script em arquivo de outra extensão/, 'Limites declarados');
  assert.match(limite, /renomeada depois em outra chamada, e a cópia que não cita o nome do script/);
  assert.match(limite, /Os 109 bloqueios indevidos do CHANGELOG \[2\.8\.2\] seguem como estavam\./);
  assert.doesNotMatch(limite, /`(?:cat|head|tail|grep|git|sort|tee|sed)\b|>\s*\S/, 'sem receita nem exemplo de comando');
  // o backlog diz o mesmo
  const bl = linhaCom(backlogDaRaiz(), /Limite GM-33 \(T47, MA-5\)/, 'backlog');
  assert.match(bl, /passou a barrar o redirecionamento da saída de uma leitura que cita script coberto para arquivo que o node roda \(`\.js`, `\.mjs`, `\.cjs`, `\.ts`, `\.mts`, `\.cts`\) ou sem extensão/);
  assert.match(bl, /Seguem passando a cópia em arquivo de outra extensão \(`\.txt`, por exemplo\), renomeada depois em outra chamada, e a cópia que não cita o nome do script/);
  assert.match(bl, /109 seguem negados por engano/);
  assert.doesNotMatch(bl, /ainda não barra o redirecionamento/);
  // a seção [2.8.2] não muda
  const antiga = secaoDoChangelog('2.8.2', '2.8.1');
  assert.equal(createHash('sha256').update(antiga).digest('hex'), SHA256_DA_SECAO_2_8_2, 'a seção [2.8.2] do CHANGELOG foi reescrita');
  assert.match(antiga, /A guarda ainda não barra o redirecionamento da saída de uma leitura/, 'a 2.8.2 segue dizendo o furo, como histórico');
}

test('texto-guarda-texto-do-limite: o CHANGELOG [2.8.3] e o backlog dizem o que a guarda passa a barrar e o limite que fica (cópia em .txt e cópia sem citar o nome), sem receita; a seção [2.8.2] não muda', () => textoDaGuarda());

test('texto-guarda-redirecionamento: o CHANGELOG [2.8.3] diz o que a guarda passa a barrar e o limite que fica (cópia em .txt e cópia sem citar o nome), sem receita; o backlog diz o mesmo; a seção [2.8.2] não muda; a guarda real confere os dois lados', async () => {
  await textoDaGuarda();
  // a guarda real, pelo hook (dist), com o papel implementador e sem papel
  const repo = montar();
  const como = (papel) => (cmd) => rodar(repo, 'Bash', { command: cmd }, { ...papel, cwd: repo });
  const sub = como(IMPL_R1);
  const orq = como({});
  for (const c of ['cat x.mjs > scripts/loop.mjs', 'cat scripts/loop.mjs > x.mjs', 'cat scripts/loop.mjs > x.MJS', 'cat scripts/loop.mjs > x']) assert.equal(sub(c).decisao, 'deny', `${c} deveria negar a subagent`);
  for (const c of ['cat scripts/loop.mjs > saida.txt', 'cat scripts/loop.mjs > saida.patch', 'cat scripts/loop.mjs > /dev/null', 'cat scripts/loop.mjs 2>&1', 'cat scripts/l*.mjs > x.mjs']) assert.notEqual(sub(c).decisao, 'deny', `${c} segue passando: ${sub(c).motivo?.slice(0, 100)}`);
  for (const c of ['cat x.mjs > scripts/loop.mjs', 'cat scripts/loop.mjs > x.mjs']) assert.notEqual(orq(c).decisao, 'deny', `${c}: o orquestrador não muda`);
});

// ── GM-34 T4 r1: os números do relógio são os do código, as frases cortadas da skill estão escritas em outro lugar, o CI não traz a tag ──────────────────────────────────────────────────────────────

test('texto-da-2-8-3-numeros-do-relogio: os prazos e os 8 turnos em 24 h do CHANGELOG [2.8.3] são os do código, valem para o mesmo estado do diário e o estado novo recomeça a conta; 50 % e 2 h conferem', async () => {
  const { fichaDevida, prazoDaFicha } = await import('../scripts/relogio.mjs');
  const MIN = 60_000;
  const HORA = 60 * MIN;
  const sec = secaoDoChangelog('2.8.3', '2.8.2');
  const relogio = linhaCom(trechoDoChangelog(sec, 'Muda'), /\*\*Relógio sem modelo\*\*/, 'Muda');
  // os prazos entre fichas, lidos do código
  const sem = [1, 2, 3, 4, 5].map((n) => prazoDaFicha(n, false) / HORA);
  const com = [1, 2, 3, 4, 5].map((n) => prazoDaFicha(n, true) / MIN);
  assert.deepEqual(sem, [2, 2, 6, 6, 6], 'o código: 2 h depois das 2 primeiras fichas e 6 h daí em diante');
  assert.deepEqual(com, [5, 15, 60, 120, 360], 'o código: 5, 15, 60 e 120 min com o turno que falhou, depois 6 h');
  assert.ok(relogio.includes(`o mesmo estado volta a abrir um turno ${sem[0]} h depois, até a 3ª ficha, e a cada ${sem[2]} h daí em diante`), 'o CHANGELOG diz o espaço entre as fichas');
  assert.ok(relogio.includes(`turno que falhou repete em ${com[0]}, ${com[1]}, ${com[2]} e ${com[3]} min, depois a cada ${com[4] / 60} h`), 'o CHANGELOG diz a escada do turno que falhou');
  // a conta dos turnos em 24 h, minuto a minuto, para UM estado do diário: o pior caso é o turno que sempre falha
  const turnosEm24h = (falhando) => {
    const fichas = [];
    for (let m = 0; m < 24 * 60; m++) {
      const agora = Date.UTC(2026, 11, 25) + m * MIN;
      const f = fichaDevida({ classe: 'acao', versao: 1 }, fichas, falhando ? { ms: agora, falhou: true } : undefined, agora);
      if (f !== null) fichas.push({ classe: f.classe, versao: f.versao, n: f.n, em: agora });
    }
    return fichas.length;
  };
  const pior = turnosEm24h(true);
  assert.equal(pior, 8, 'o código: no pior caso, 8 turnos em 24 h para o mesmo estado');
  assert.ok(turnosEm24h(false) <= pior, 'sem falha cabem menos');
  assert.ok(relogio.includes(`para o mesmo estado do diário, no máximo ${pior} turnos em 24 h por ação ou parada; estado novo recomeça a conta`), 'o CHANGELOG prende o número e a condição na mesma frase');
  // estado novo recomeça a conta: a mesma classe, a versão seguinte, 1 minuto depois da 7ª ficha
  const agora = Date.UTC(2026, 11, 25);
  const velhas = [{ classe: 'acao', versao: 1, n: 7, em: agora }];
  assert.equal(fichaDevida({ classe: 'acao', versao: 1 }, velhas, undefined, agora + MIN), null, 'o mesmo estado espera o prazo');
  assert.deepEqual(fichaDevida({ classe: 'acao', versao: 2 }, velhas, undefined, agora + MIN), { classe: 'acao', versao: 2, n: 1 }, 'o estado novo abre a ficha 1');
  // a 3ª ficha avisa o dono e a outra sessão ocupada cala até 2 h depois do último progresso: os testes que provam cada um existem
  assert.ok(testeExiste('esgotou-avisa', 'relogio.test.mjs') && testeExiste('outra-ocupada-cala', 'relogio.test.mjs'));
  assert.ok(relogio.includes('a 3ª ficha avisa o dono na tela e por notificação'));
  assert.ok(linhaCom(trechoDoChangelog(sec, 'Limites declarados'), /em `busy` cala o relógio/, 'Limites declarados').includes('até 2 h depois do último progresso'));
  // a janela: 50 % é 500 mil em 1 milhão, e os 367 mil são os do comentário do código
  assert.equal(MAX_TOKENS_1M / JANELA_1M, 0.5, 'o código: a limpeza é em 50 % da janela');
  const janela = linhaCom(trechoDoChangelog(sec, 'Muda'), /\*\*Janela de 1 milhão/, 'Muda');
  assert.ok(janela.includes('Janela de 1 milhão, limpeza em 50 %'));
  assert.ok(readFileSync(join(PLUGIN, 'gates', 'scripts', 'onboarding-janela.mjs'), 'utf8').includes('compacta perto de 367 mil'), 'o código diz os 367 mil');
  assert.ok(janela.includes('compacta perto de 367 mil'));
});

test('texto-da-2-8-3-recusa-da-sombra-diz-quando-vale: o CHANGELOG [2.8.3] diz que a saída da recusa vale 1 vez por teto e que sem ela a task é do dono, como o anexo', () => {
  const sec = secaoDoChangelog('2.8.3', '2.8.2');
  const l = linhaCom(trechoDoChangelog(sec, 'Muda'), /\*\*Saídas do teto ditas pelo CLI\*\*/, 'Muda');
  assert.ok(l.includes('a recusa não libera e a task segue no lote do dono até a emenda ser aprovada'));
  assert.ok(l.includes('A saída vale 1 vez por teto; sem ela, a task é do dono.'), 'o CHANGELOG diz que a saída vale 1 vez por teto e que sem ela a task é do dono');
  assert.match(anexoDaSkill(), /A saída vale 1 vez por teto e a recusa nunca libera/);
});

test('texto-da-2-8-3-limite-do-ci: a `volta-2-8-2` sai `skip` no CI (o job `gates` faz checkout sem tags): o CHANGELOG [2.8.3] diz que a prova é só local e o backlog traz o item', () => {
  const ci = readFileSync(join(RAIZ, '.github', 'workflows', 'ci.yml'), 'utf8');
  const job = ci.split(/\n(?=  [a-z][a-z-]*:\n)/).find((b) => /^ {2}gates:/.test(b));
  assert.ok(job !== undefined, 'o ci.yml tem o job `gates`');
  assert.doesNotMatch(job, /fetch-tags|fetch-depth: 0|git fetch --tags/, 'o job `gates` passou a trazer as tags: tire o limite do CHANGELOG e do backlog');
  assert.match(job, /actions\/checkout@/);
  const sec = secaoDoChangelog('2.8.3', '2.8.2');
  const lim = linhaCom(trechoDoChangelog(sec, 'Limites declarados'), /volta-2-8-2/, 'Limites declarados');
  assert.match(lim, /`volta-2-8-2` precisa da tag `gabarito-mestre--v2\.8\.2` no clone/);
  assert.match(lim, /o job `gates` do CI faz checkout sem tags \(`\.github\/workflows\/ci\.yml`\), então lá ela sai `skip` e a prova da volta roda só no clone local\./);
  const volta = linhaCom(trechoDoChangelog(sec, 'Volta'), /volta-2-8-2/, 'Volta');
  assert.match(volta, /\(`volta-2-8-2`, `fumaca-gm34\.test\.mjs`; só local, ver "Limites declarados"\)/);
  const bl = linhaCom(backlogDaRaiz(), /`volta-2-8-2`.*sai `skip` no CI/, 'backlog');
  assert.match(bl, /Buscar a tag no job \(`fetch-tags: true` no checkout\)/);
  assert.match(bl, /\| GM-34, review T4 r1 — dono: Gabriel \| próxima mudança do `ci\.yml` \|$/);
  // sem a tag o teste não passa em silêncio: o cabeçalho dele diz o skip
  assert.match(readFileSync(join(PLUGIN, 'gates', 'test', 'fumaca-gm34.test.mjs'), 'utf8'), /sem a tag/);
});

/** As frases que a skill perdeu no corte de bytes da T4 e onde cada uma está escrita hoje (git grep, T4 r1): 3 não tinham outra fonte e voltaram ao anexo; a 4ª está no `gabarito.md` dos comandos. */
const FRASES_DO_CORTE_DA_T4 = [
  '- `lote` igual ao da última mensagem ao dono: não o repita se nada mudou.',
  '- `parar{motivo}`: não reabra o que a regra manda escalar.',
  '- `esperar{contenda_externa}`: ao integrar na outra entrega a task que segura a sua, o `proxima` solta; o `aviso` diz qual entrega segura.',
];

test('skill-frases-do-corte-seguem-escritas: a regra do lote, o "não reabra o que a regra manda escalar" e a saída da `contenda_externa` estão no anexo `fila-e-vaga.md`, fora da skill; a lista dos estados em voo está nos comandos', () => {
  const anexo = anexoDaSkill();
  const sobra = anexo.slice(anexo.indexOf('## O que saiu da skill'));
  for (const f of FRASES_DO_CORTE_DA_T4) assert.ok(sobra.split('\n').includes(f), `o anexo perdeu a linha: ${f}`);
  const skill = lerSkill();
  assert.ok(skill.includes('repasse os itens ao dono numa mensagem só'), 'a regra do lote que a skill guarda segue nela');
  assert.ok(!skill.includes('não repita o lote'), 'e a frase cortada não voltou à skill: o limite de bytes vale');
  // a 4ª frase cortada, a lista dos estados em voo do "Retomar": o comando `/gabarito` diz os mesmos estados
  const cmd = readFileSync(join(PLUGIN, 'commands', 'gabarito.md'), 'utf8');
  assert.match(cmd, /task em voo continua em voo, e o `proxima` pula uma task `implementando`, `corrigindo`/);
  assert.ok(Buffer.byteLength(skill) <= 20_945 && skill.split('\n').length <= 81, 'SKILL.md dentro de 80 linhas e 20.945 bytes');
});

// ── GM-35 T11: o CHANGELOG [2.8.4] diz onde cada coisa aparece, nunca dá por entregue o que ficou parcial ou adiado, e cada número dele é o do código ───────────────────────────────

import { createHash as hashDoTexto } from 'node:crypto';
import { PREFIXO_RELOGIO } from '../dist/pouso.js';
import { projetarProjeto } from '../dist/projeto.js';

/** O corpo da seção [2.8.3] do CHANGELOG, como estava na tag gabarito-mestre--v2.8.3: a 2.8.4 não o reescreve. */
const SHA256_DA_SECAO_2_8_3 = '25cbaf0863e4e925b605fbc8828dc3bf8a75cbe27c9b7fd4c1ef3b62dfe0744c';

/** Como `testeComNome`, e o arquivo pode estar em `gates/test`, `hooks/test` ou `mod/test`: a 2.8.4 cita testes dos três. */
const testeNoPlugin = (nome, arquivo) => {
  const f = ['gates', 'hooks', 'mod'].map((d) => join(PLUGIN, d, 'test', arquivo)).find((x) => existsSync(x));
  assert.ok(f !== undefined, `${arquivo} não existe em gates/test, hooks/test nem mod/test`);
  return new RegExp(`(?:^|\\s)test\\((?:'|\`)${nome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?::|'|\`| \\()`, 'm').test(readFileSync(f, 'utf8'));
};
const fonte = (...partes) => readFileSync(join(PLUGIN, ...partes), 'utf8');
const sec284 = () => secaoDoChangelog('2.8.4', '2.8.3');
const muda284 = (marca) => linhaCom(trechoDoChangelog(sec284(), 'Muda'), marca, 'Muda');
/** As 4 issues da 2.8.5 e os testes das tasks que foram para lá (T8, T9, T10, T13 e T14): nenhum texto da 2.8.4 os cita como prova. */
const ISSUES_DA_2_8_5 = [87, 135, 165];
const TESTES_DA_2_8_5 = ['assume-despachar', 'assume-ja-pedida', 'total-conta-a-vida', 'total-no-proxima', 'orcamento-solta-a-87', 'orcamento-pega-o-estouro', 'reload-nunca-para-tras', 'reload-1-vez-com-modulo-novo', 'painel-abre-na-falha', 'painel-fechado-fica-fechado'];
/** Caminho da máquina, usuário, número de PBI e nome de projeto: os dois nomes entram por pedaços, para este arquivo público não os escrever. */
const NOMES_PRIVADOS = [['gabs', 'dev'].join('-'), ['Hori', 'zon'].join('')];
const PRIVADO = new RegExp(`/Users/|/home/|${NOMES_PRIVADOS[0]}|\\bPBI-\\d+|\\b${NOMES_PRIVADOS[1]}\\b`);

test('texto-da-2-8-4-diz-onde-aparece: cada teste citado no CHANGELOG [2.8.4] existe com o nome exato; nenhuma issue fecha; a #132 é parcial e segue aberta; as fumaças novas estão citadas; a seção [2.8.3] não muda; as correções de teste não mudam o plugin e a frequência das quedas não foi medida', () => {
  const sec = sec284();
  const refs = citados(sec);
  assert.ok(refs.length >= 60, `${refs.length} testes citados`);
  for (const [nome, arquivo] of refs) assert.ok(testeNoPlugin(nome, arquivo), `o teste ${nome} não existe em ${arquivo}`);
  for (const nome of ['fumaca-gm35-relogio-nao-e-dono', 'fumaca-gm35-vaga-com-ps-lento', 'fumaca-gm35-revisor-morre-depois-do-sha', 'volta-2-8-3']) assert.ok(refs.some(([n, a]) => n === nome && a === 'fumaca-gm35.test.mjs'), `o CHANGELOG cita ${nome}`);
  for (const nome of ['fumaca-cena-da-164', 'fumaca-texto-80-e-120', 'fumaca-acerto-do-dono', 'fumaca-lote', 'fumaca-gravacao-recusa', 'fumaca-diario-antigo', 'fumaca-tempo-de-leitura']) assert.ok(refs.some(([n, a]) => n === nome && a === 'fumaca-painel-real.test.mjs'), `o CHANGELOG cita ${nome}`);
  // as 6 seções, na ordem; a [2.8.4] vem acima da [2.8.3]
  const ordem = ['Muda', 'Para quem já usa', 'Volta', 'Limites declarados', 'Parcial', 'Adiado'].map((t) => sec.indexOf(`### ${t}\n`));
  assert.ok(ordem.every((i, k) => i >= 0 && (k === 0 || i > ordem[k - 1])), `seções fora de ordem ou ausentes: ${ordem}`);
  const log = readFileSync(join(RAIZ, 'CHANGELOG.md'), 'utf8');
  assert.ok(log.indexOf('## [2.8.4]') >= 0 && log.indexOf('## [2.8.4]') < log.indexOf('## [2.8.3]'));
  assert.match(sec, /^## \[2\.8\.4\] — \d{4}-\d{2}-\d{2}$/m);
  // nenhuma issue fecha, e nenhuma linha dá a #132 por fechada
  assert.doesNotMatch(sec, /### Issues que fecham/, 'a 2.8.4 não fecha issue');
  for (const l of sec.split('\n')) {
    if (!/#132\b/.test(l) || l.startsWith('### ')) continue;
    assert.doesNotMatch(l, /\bfech(a|am|ada|adas|ado|ou)\b/i, `a linha dá por fechada a #132: ${l.slice(0, 100)}`);
    assert.match(l, /parcial|segue|aberta/i, `a linha da #132 não diz que fica aberta: ${l.slice(0, 100)}`);
  }
  const parcial = trechoDoChangelog(sec, 'Parcial');
  const l132 = linhaCom(parcial, /^- #132/, 'Parcial');
  assert.match(l132, /\(parcial\)/);
  assert.match(l132, /a parada por `orcamento_estourado` segue com o dono até o REQ-SOM-2 \(#87\), que fica para a 2\.8\.5, e a issue segue aberta/);
  assert.deepEqual(parcial.split('\n').filter((l) => /^- #\d+/.test(l)).map((l) => /^- (#\d+(?: e #\d+)?)/.exec(l)[1]), ['#132', '#105', '#154 e #153'], 'as linhas de Parcial');
  // a seção [2.8.3] não muda
  assert.equal(hashDoTexto('sha256').update(secaoDoChangelog('2.8.3', '2.8.2')).digest('hex'), SHA256_DA_SECAO_2_8_3, 'a seção [2.8.3] do CHANGELOG foi reescrita');
  // as correções de teste não mudam o plugin de quem usa, e a frequência das quedas não foi medida
  const gates = muda284(/\*\*Suíte de gates: as quedas por máquina conhecidas\*\*/);
  assert.match(gates, /As correções de teste não mudam o plugin de quem usa, e a frequência das quedas depois delas não foi medida; as quedas que restam estão em "Limites declarados"\./);
  // o código novo do mod: entra no reload que troca a versão (spike da #165, em cópia reduzida do mod) ou numa sessão nova; a frase de antes e o documento da GM-32, que não mediu isso, não voltam
  const paraQuem = trechoDoChangelog(sec, 'Para quem já usa');
  assert.match(paraQuem, /O código novo do mod entra no reload que troca a versão carregada do plugin instalado \(medido no spike da #165, que segue para a 2\.8\.5, em cópia reduzida do mod, não no plugin inteiro\) ou numa sessão nova: a recarga do relógio e o aviso novo do pouso valem a partir daí\./);
  assert.doesNotMatch(paraQuem, /só muda numa sessão nova|medido na GM-32|gm32-spike-reload/, 'a frase de antes voltou: o reload troca o código do mod com o plugin instalado e a versão nova');
  // nenhuma frase promete suíte sem queda: nem a de antes, nem a do README e da abertura
  const readmeDaVersao = fonte('..', '..', 'README.md').split('\n').filter((x) => x.includes('(2.8.4)')).join('\n');
  for (const [onde, texto] of [['Muda', trechoDoChangelog(sec, 'Muda')], ['abertura', sec.split('\n### ')[0]], ['README', readmeDaVersao]]) {
    assert.doesNotMatch(texto, /sem queda por máquina|só reprova por defeito/, `${onde}: promete a suíte sem queda`);
  }
  assert.match(sec.split('\n### ')[0], /as quedas por máquina conhecidas da suíte de gates, corrigidas \(as que restam estão em "Limites declarados"\)/);
  assert.match(readmeDaVersao, /os que ainda podem cair estão nos limites do CHANGELOG/);
  // os tetos trocados são os dos 3 arquivos que a T3 mexeu, e as quedas que restam são as do backlog: cada nome existe onde o texto diz
  assert.ok(gates.includes('os tetos de relógio de até 1,5 s de `diario.test.ts`, `robustez-guarda.test.ts` e `guarda-adaptador-diario.test.mjs`'));
  const restam = linhaCom(trechoDoChangelog(sec, 'Limites declarados'), /^- Quedas por máquina que a suíte de gates ainda pode ter/, 'Limites declarados');
  for (const [nome, arq, achado] of [['lerguarda-custo', 'lib.test.mjs', /t\[19\] < 500/], ['abrir-teto-linha-de-quem-morreu', 'vaga.test.mjs', /abrir-teto-linha-de-quem-morreu/], ['releitura-na-trava-liberar', 'loop-dono.test.mjs', /releitura-na-trava-liberar/], ['o prazo de 300 ms', 'painel-medir.test.mjs', /300/], ['de 2 s ou mais de `diario.test.ts`', 'diario.test.ts', /o\.ms >= 2500 && o\.ms < 4500/], ['`guarda-adaptador-diario.test.mjs`', 'guarda-adaptador-diario.test.mjs', /fim < 4800/]]) {
    assert.ok(restam.includes(nome), `o limite cita ${nome}`);
    assert.match(fonte('gates', 'test', arq), achado, `${arq} não tem mais o que o limite diz: ${nome}`);
  }
  assert.match(gates, /Dessas correções, o único arquivo de produto que muda é `gates\/scripts\/bench-guarda\.mjs`: `--limite-excesso` aceita número negativo/);
  assert.match(fonte('gates', 'scripts', 'bench-guarda.mjs'), /limiteExcessoBruto\.trim\(\) === '' \|\| Number\.isNaN\(limiteExcesso\)/, 'o código aceita o limite negativo');
  assert.match(fonte('..', '..', '.github', 'workflows', 'ci.yml'), /bench-guarda\.mjs --n 20 --limite-excesso 240\b/, 'o ci.yml usa 240');
  assert.ok(gates.includes('o `ci.yml` usa 240 e não muda'));
  // nenhum evento novo no diário, como diz a Volta (a prova com a 2.8.3 real está em `volta-2-8-3`)
  assert.match(sec, /- Nenhum evento novo nem campo novo no diário\.\n/);
  assert.doesNotMatch(sec, PRIVADO, 'a seção cita nome de projeto, caminho da máquina ou PBI');
});

test('changelog-adiado-2-8-5: a [2.8.4] diz, em Adiado, que ficam para a 2.8.5 a #87 (orçamento pelo tamanho), a #135 (total de reprovações à vista), a #165 (reload repetido do plugin) e a parte da #105 em que o painel não abre quando a 1ª leitura falha; nenhum texto dá alguma delas como resolvida; o teste lê só texto, e não o código que a 2.8.5 muda', () => {
  const sec = sec284();
  const adiado = trechoDoChangelog(sec, 'Adiado');
  const l = linhaCom(adiado, /^- Adiado para a 2\.8\.5/, 'Adiado');
  for (const parte of ['o REQ-SOM-2 (#87, o orçamento pelo tamanho da task)', 'o REQ-TET-3 (#135, o total de reprovações à vista)', 'a #165 (REQ-MIU-1, o reload repetido do plugin)', 'a abertura do painel quando a 1ª leitura falha (REQ-PNL-1, parte da #105)']) assert.ok(l.includes(parte), `Adiado para a 2.8.5 cita "${parte}"`);
  assert.match(adiado, /Nada disso é dado como entregue; cada item entra numa entrega própria\./);
  // nenhuma linha da seção, do README e do backlog dá essas issues por feitas
  const textos = [['CHANGELOG', sec], ['README', fonte('..', '..', 'README.md').split('\n').filter((x) => x.includes('(2.8.4)')).join('\n')]];
  for (const [onde, txt] of textos) {
    for (const x of txt.split('\n')) {
      const cita = ISSUES_DA_2_8_5.filter((n) => new RegExp(`#${n}\\b`).test(x));
      if (cita.length === 0 || x.startsWith('### ')) continue;
      assert.doesNotMatch(x, /\bfech(a|am|ada|adas|ado|ou)\b|\bresolvid|\bcorrigid|\bentregue\b/i, `${onde}: a linha dá por resolvida a #${cita.join(', #')}: ${x.slice(0, 100)}`);
      assert.match(x, /2\.8\.5|segue|aberta|parcial/i, `${onde}: a linha da #${cita.join(', #')} não diz que fica para depois: ${x.slice(0, 100)}`);
    }
  }
  assert.doesNotMatch(sec, /REQ-SOM-2[^\n]*\bfech|REQ-TET-3[^\n]*\bentregue/i);
  for (const nome of TESTES_DA_2_8_5) assert.ok(!sec.includes(`\`${nome}\``), `o CHANGELOG cita ${nome} como prova, e a task dele ficou para a 2.8.5`);
  // a parte da #105 que entra e a que fica
  const parcial = linhaCom(trechoDoChangelog(sec, 'Parcial'), /^- #105/, 'Parcial');
  assert.match(parcial, /entra a consulta única das datas dos planos \(REQ-PNL-1\)/);
  assert.match(parcial, /a abertura do painel quando a 1ª leitura falha fica para a 2\.8\.5, e a issue segue aberta/);
});

test('changelog-adiado-loop: a [2.8.4] põe em Adiado, para a 2.8.5, a regra única do Stop e do painel para não pedir o /loop antes da 1ª task (MINOR do review final da GM-34); nenhum texto a dá como entregue, e o código segue sem ela', () => {
  const sec = sec284();
  const l = linhaCom(trechoDoChangelog(sec, 'Adiado'), /^- Adiado para a 2\.8\.5/, 'Adiado');
  assert.ok(l.includes('a regra única do Stop e do painel para não pedir o `/loop` antes da 1ª task (REQ-REL-1, o MINOR do review final da GM-34)'));
  const lim = linhaCom(trechoDoChangelog(sec, 'Limites declarados'), /Antes da 1ª task iniciada o relógio cala/, 'Limites declarados');
  assert.match(lim, /Antes da 1ª task iniciada o relógio cala \(sem dona ele cala: `sem-dona-cala` \(`relogio\.test\.mjs`\)\), e o Stop e o painel pedem o `\/loop`, como na 2\.8\.3\. A regra única para não pedi-lo fica para a 2\.8\.5 \(ver "Adiado"\)\./);
  assert.ok(testeNoPlugin('sem-dona-cala', 'relogio.test.mjs'));
  for (const f of [['gates', 'src', 'painel.ts'], ['gates', 'scripts', 'stop-loop.mjs'], ['gates', 'scripts', 'painel.mjs']]) assert.ok(!fonte(...f).includes('relogioVaiAssumir'), `${f.join('/')} já tem a regra única (T8): o texto do Limite e do Adiado envelheceu`);
  assert.doesNotMatch(sec, /relogioVaiAssumir|assume-despachar/);
  assert.ok(lim.includes('2.8.3') && !/entregue|resolvid/i.test(lim));
});

test('changelog-painel: a [2.8.4] traz a parte do REQ-PNL-1 (#105) entregue, a consulta única das datas, com o antes e o depois medidos no projeto piloto, só leitura; em Adiado fica só a abertura do painel quando a leitura falha; os números do texto são os do código', () => {
  const l = muda284(/\*\*Painel: as datas dos planos numa leitura\*\*/);
  assert.match(l, /\(REQ-PNL-1, #105, em parte\)/);
  assert.match(l, /1 `git log` por HEAD, e não 1 por plano e por pasta de trabalho/);
  // o antes e o depois do piloto, como o orquestrador mediu (só leitura, mesmo minuto): 1ª leitura, leituras seguintes e processos do git
  for (const n of ['de 2,21 s para 1,22 s', 'de 1,42 e 1,45 s para 0,63 a 0,71 s', 'de 398 para 8 na 1ª leitura (1 por HEAD) e 0 com as datas guardadas']) assert.ok(l.includes(n), `o texto traz a medida "${n}"`);
  assert.match(l, /Medido num projeto piloto, só leitura, com 8 pastas de trabalho e a máquina com carga de cerca de 2,5 em 16 núcleos, no mesmo minuto antes e depois \(o antes é a leitura da 2\.8\.3; o depois, a da 2\.8\.4 inteira\)/);
  // o orçamento de 2,5 s e o corte do mod de 5 s são os do código
  const painel = fonte('gates', 'scripts', 'painel.mjs');
  const orcamento = Number(/const ORCAMENTO_DATAS_MS = (\d+);/.exec(painel)[1]);
  assert.equal(orcamento, 2500, 'o código: 2,5 s de orçamento das datas');
  assert.ok(l.includes(`orçamento de ${String(orcamento / 1000).replace('.', ',')} s por leitura`));
  const corte = Number(/export const TIMEOUT_MS = (\d+);/.exec(fonte('mod', 'painel.mjs'))[1]);
  assert.ok(l.includes(`o mod mata o \`estado\` aos ${corte / 1000} s`), 'o texto diz o corte do mod');
  assert.ok(l.includes(/const NOME_CACHE_DATAS = '([^']+)'/.exec(painel)[1]), 'o texto diz o nome do cache');
  assert.match(painel, /'datas dos planos: tempo esgotado, parte dos planos ficou sem data e vale a árvore atual; a próxima leitura continua de onde parou'/);
  for (const t of ['datas-1-leitura-por-head', 'datas-iguais-ao-git-log-1', 'datas-guardadas-por-head', 'datas-cache-ruim', 'datas-teto-da-leitura']) assert.ok(l.includes(`\`${t}\``) && testeNoPlugin(t, 'painel-datas-plano.test.mjs'), t);
  // o que fica para depois
  assert.ok(linhaCom(trechoDoChangelog(sec284(), 'Adiado'), /^- Adiado para a 2\.8\.5/, 'Adiado').includes('a abertura do painel quando a 1ª leitura falha (REQ-PNL-1, parte da #105)'));
  assert.doesNotMatch(l, /abre quando a 1ª leitura falha|abertura do painel/, 'a linha das datas não promete a abertura do painel');
});

test('changelog-issues-novas: a [2.8.4] traz as partes de texto da #154 e da #153, e diz o que ficou para depois das #150, #153 e #154', () => {
  const sec = sec284();
  const l = muda284(/\*\*Recusa da guarda diz o caminho\*\*/);
  assert.match(l, /\(REQ-GRD-5, #154, e a parte de texto da #153\)/);
  // a frase da recusa da lista de mutações é a do código
  const dica = /const DICA_MUTACOES = '\. ([^']+)';/.exec(fonte('gates', 'src', 'decidir.ts'))[1];
  assert.ok(l.includes(`"${dica}"`), `o texto cita a frase do código: ${dica}`);
  assert.match(l, /outro arquivo de `\.harness` não leva a frase/);
  assert.match(l, /Só os textos mudam: a decisão é a mesma em cada cena, e o corpo do heredoc segue julgado\./);
  assert.match(fonte('agents', 'gabarito-implementador.md'), /rode na worktree o lint e a checagem de tipos do projeto, e corrija o que acusarem/, 'o brief do implementador diz o lint');
  assert.ok(l.includes('manda rodar, antes de devolver, o lint e a checagem de tipos do projeto na worktree'));
  for (const t of ['recusa-mutacoes-diz-o-comando', 'recusa-papel-nomeia-o-script', 'recusa-decisao-igual', 'brief-lint-antes']) assert.ok(l.includes(`\`${t}\``) && testeNoPlugin(t, 'guarda-sombra.test.mjs'), t);
  // as partes de #154 e #153 que ficaram: Parcial diz que as duas seguem abertas; Adiado diz o que pediu código ou regra nova
  const parcial = linhaCom(trechoDoChangelog(sec, 'Parcial'), /^- #154 e #153/, 'Parcial');
  assert.match(parcial, /\(parciais\): entram as mensagens da recusa e a frase do brief; o resto fica para depois \(ver "Adiado"\), e as duas issues seguem abertas/);
  const adiado = linhaCom(trechoDoChangelog(sec, 'Adiado'), /#150/, 'Adiado');
  for (const parte of ['a #150 (itens vencidos em "DEPENDE DE VOCÊ", com spike antes)', 'o que a #153 pede no código (a suíte marcada como cedo rodar no `concluir` e o delta ao revisor)', 'o item da #154 em que o `integrar` compara a lista de mutações do commit com a gravada', 'pedem regra nova ou têm causa sem prova']) assert.ok(adiado.includes(parte), `Adiado cita "${parte}"`);
  assert.doesNotMatch(adiado, /entregue|resolvid|fecha/i);
  // o prompt espelhado não ganhou as frases: o limite está dito, e o arquivo segue sem elas
  assert.ok(trechoDoChangelog(sec, 'Limites declarados').includes('O prompt de papel espelhado em `reference/prompts.md` não ganhou as frases novas do brief do implementador.'));
  assert.ok(!fonte('reference', 'prompts.md').includes('lint e a checagem de tipos'), 'o prompts.md ganhou a frase: tire o limite do CHANGELOG e do backlog');
});

test('changelog-painel-real: a [2.8.4] traz o REQ-PNL-3 (#164, #168, #169), com o antes e o depois medidos no piloto, o comando do dono para acertar entrega mesclada e a #102 como fora', () => {
  const sec = sec284();
  const real = muda284(/\*\*Painel real\*\*/);
  assert.match(real, /\(REQ-PNL-3, #164, #168 e #169\)/);
  assert.match(real, /o painel diz "sem medição aqui" onde antes dizia "não feito", nos casos abaixo\./);
  assert.doesNotMatch(real, /nunca "não feito"/, 'a frase absoluta voltou: a entrega com o card na 1ª coluna segue em 0 %');
  assert.match(real, /"sem medição aqui \(N tasks\)"/);
  assert.match(real, /entrega com card na 1ª coluna e sem evento segue em 0 %/);
  assert.match(real, /título acima de 40 colunas é lido pelo painel, com aviso; gravar ou executar o plano assim segue recusado \(#164\)/);
  assert.match(real, /a gravação segue recusando integrar sem liberação \(#168\)/);
  assert.match(real, /a CI sem registro no diário diz "CI não acompanhada por este painel", com 100 colunas ou mais, e só o `\?` abaixo disso \(#169\)/);
  assert.match(fonte('gates', 'src', 'plano.ts'), /const TITULO_MAX_COLUNAS = 40;/, 'o código: 40 colunas');
  // o antes e o depois do piloto, como o orquestrador mediu
  for (const n of ['tasks na conta de 536 para 459', 'as 77 sem medição, que contavam como não feitas, saem ditas à parte', 'integradas de 336 para 339 (3 integradas por versão antiga do diário)', 'restantes de 167 para 87', 'percentual, com herdadas e estimadas, de 69 % para 81 %', 'PBIs feitos seguem 88 de 142, porque o acerto desta versão só grava com o `/gabarito-mestre:encerrar` do dono']) assert.ok(real.includes(n), `o texto traz a medida "${n}"`);
  assert.equal(536 - 77, 459, 'a conta do piloto fecha: 536 tasks menos as 77 sem medição');
  assert.equal(167 - 77 - 3, 87, 'a conta do piloto fecha: 167 restantes menos as 77 e as 3 integradas');
  // o comando do dono é o do código, e as duas formas novas valem contra ele
  const dono = fonte('gates', 'scripts', 'comando-dono.mjs');
  const uso = /encerrar: '([^']+)'/.exec(dono)[1];
  const enc = muda284(/\*\*Encerrar: acerto sem diário e lote\*\*/);
  assert.ok(enc.includes(`\`${uso}\``), `o texto traz o uso do código: ${uso}`);
  const loteMax = Number(/const LOTE_MAX = (\d+);/.exec(dono)[1]);
  assert.ok(enc.includes(`de 2 a ${loteMax} entregas distintas`), 'o texto diz o teto do lote');
  assert.match(enc, /\(sem espaço na lista; `parcial` só vale com 1 e pede o diário\)/);
  assert.match(enc, /O evento é o mesmo de hoje, `entrega\.encerrada` via dono, sem campo nem tipo novo: o acerto cria o diário, e as tasks saem como estimadas, e não como medidas\./);
  assert.match(enc, /\(senão `pr_sem_a_entrega`\)/);
  assert.match(enc, /o `gh` diz MERGED na base da entrega; o commit do merge existe no git local e é ancestral da base; e a PR mudou o `plano\.json` da entrega ou ao menos 1 arquivo do plano dela/);
  assert.match(enc, /O `onboarding\.mjs herdar` segue recusando task do `plano\.json` e passa a dizer o comando do dono\./);
  assert.match(fonte('skills', 'encerrar', 'SKILL.md'), /<entrega>\[,<entrega>…\] <PR>/, 'a skill diz a forma de lote');
  assert.match(fonte('gates', 'scripts', 'onboarding-herdar.mjs'), /o dono digita \/gabarito-mestre:encerrar <entrega> <PR>/, 'o herdar diz o comando do dono');
  // a #102 e o encerramento automático ficam fora
  const fora = linhaCom(trechoDoChangelog(sec, 'Adiado'), /#102/, 'Adiado');
  assert.match(fora, /^- Fora desta entrega: o diário viajar com a branch \(#102\); o encerramento automático por PR de lote \(a #97 segue valendo\)\./);
  // a Volta diz o que volta, e a Para quem já usa diz quem digita
  const volta = trechoDoChangelog(sec, 'Volta');
  assert.match(volta, /o `encerrar` volta a recusar a pasta sem diário e a lista de entregas/);
  assert.match(volta, /a dar 0 % para a entrega sem evento de task aqui \(com o card adiante da 1ª coluna\)/);
  assert.doesNotMatch(volta, /0 % para a entrega sem diário/, 'a frase sem a condição do card voltou');
  const usa = trechoDoChangelog(sec, 'Para quem já usa');
  assert.match(usa, /O agente não digita esse comando, e nenhum argumento do CLI do loop grava o evento\./);
  // o painel diz o que a regra do código diz: a falta de evento de task neste clone, e não "o diário está em outro clone"
  assert.match(usa, /é a entrega sem nenhum evento de task neste clone: o diário pode estar em outro clone, estar ilegível, ou nenhuma task ter começado\./);
  assert.doesNotMatch(usa, /e não uma entrega parada/, 'a frase falsa voltou: a entrega parada antes da 1ª task também sai sem medição');
  assert.match(fonte('gates', 'src', 'projeto.ts'), /&& !eventos\.some\(\(ev\) => TIPOS_DE_TASK\.includes\(ev\.tipo\) \|\| ev\.tipo === 'task\.herdada'\)/, 'o código olha só a falta de evento de task');
  // o caso local: diário deste clone, com evento que não é de task, nenhuma task iniciada e o card adiante da 1ª coluna ⇒ sem medição aqui
  const cardLocal = { arquivo: 'PBI-1.md', texto: '---\nid: PBI-1\nstatus: Revisão e teste\natualizadoEm: 2026-12-20\n---\n# PBI-1 titulo\n', planoMd: null };
  const planoLocal = { ok: true, bruto: { entrega: 'PBI-1', spec: 'docs/spec.md', tasks: [{ id: 'T1', titulo: 'Task 1', deps: [], arquivos: ['src/a.ts'] }] } };
  const evLocal = { seq: 1, ts: '2026-12-26T10:00:00.000Z', autor: 'a@b', sessao: 's1', agente: 'orquestrador', tipo: 'ci.resultado', dados: { verde: true }, hash_anterior: null };
  const opcPainel = { agoraMs: Date.parse('2026-12-26T15:00:00.000Z'), fuso: 'America/Sao_Paulo' };
  const local = projetarProjeto([{ caminho: '/repo', cards: [cardLocal], entregas: [{ id: 'PBI-1', plano: planoLocal, eventos: [evLocal] }], branch: 'main' }], opcPainel);
  assert.equal(local.linhas.find((x) => x.id === 'PBI-1').texto, 'sem medição aqui (1 task)', 'diário local com evento que não é de task');
  const primeira = projetarProjeto([{ caminho: '/repo', cards: [{ ...cardLocal, texto: cardLocal.texto.replace('Revisão e teste', 'Preparado') }], entregas: [{ id: 'PBI-1', plano: planoLocal, eventos: [evLocal] }], branch: 'main' }], opcPainel);
  assert.equal(primeira.linhas.find((x) => x.id === 'PBI-1').texto, '0 % (0 de 1)', 'o card na 1ª coluna segue em 0 %');
  assert.match(usa, /rode `git fetch` antes, para o commit do merge estar no clone/);
  for (const t of ['sem-medicao-card-adiante', 'integrada-antiga-conta', 'gravacao-segue-recusando']) assert.ok(real.includes(`\`${t}\``) && testeNoPlugin(t, 'painel-real.test.ts'), t);
  for (const t of ['acerto-sem-diario-grava', 'lote-tudo-ou-nada', 'volta-le-o-acerto']) assert.ok(enc.includes(`\`${t}\``) && testeNoPlugin(t, 'encerrar-acerto.test.mjs'), t);
});

test('texto-da-2-8-4-limites: os limites declarados valem contra o código: o prefixo do relógio, o `/loop` antes da 1ª task, o sinal da 2.8.3, o orçamento das datas, o git medido, o diário pela metade, a prova com 100 arquivos, a base reescrita e o arquivo comum (as duas só pelo texto), e o `ps` da regente', () => {
  const lim = trechoDoChangelog(sec284(), 'Limites declarados');
  const l = (re) => linhaCom(lim, re, 'Limites declarados');
  // o prefixo é o do núcleo, e só o começo exato é do mod
  assert.ok(l(/^- Prompt do dono que começa exatamente por/).includes(`\`${PREFIXO_RELOGIO}\``));
  assert.match(l(/^- Prompt do dono que começa exatamente por/), /não grava a marca e não libera a pergunta sem motivo \(a citação no meio da frase conta\)/);
  // o sinal da 2.8.3 e o /loop junto do relógio
  assert.match(l(/^- O sinal gravado pela 2\.8\.3/), /\(sem origem\) não é devolvido na recarga do mod; e com o `\/loop` e o relógio ligados juntos vale o último que gravou, e a recarga pode perder o do `\/loop`\./);
  assert.match(fonte('mod', 'gabarito.mjs'), /if \(s\.estado === 'armado' && s\.origem === ORIGEM_RELOGIO\) armadoGravado/, 'o código só devolve o armado com a origem do relógio');
  // o painel: HEAD sozinho acima do orçamento, clone raso, git medido, linha da previsão
  const p = l(/^- Painel: um HEAD/);
  assert.ok(p.includes('orçamento de 2,5 s das datas') && p.includes('"tempo esgotado sem guardar nenhuma data nova"'));
  assert.match(fonte('gates', 'scripts', 'painel.mjs'), /datas dos planos: tempo esgotado sem guardar nenhuma data nova/);
  assert.match(p, /Clone raso que vira completo pode manter a data antiga até o HEAD mudar\./);
  assert.ok(p.includes('o plano que o histórico nunca teve não confere o orçamento (medido: 600 desses em 2 HEADs levaram 4,29 s, e o mod mata o `estado` aos 5 s)'), 'o orçamento de 2,5 s tem a exceção do backlog');
  assert.ok(backlogDaRaiz().includes('600 planos nunca commitados em 2 HEADs a volta levou 4,29 s'), 'o número do limite é o da linha do backlog');
  assert.match(p, /A leitura do log usa `--diff-merges=first-parent`; foi medida só com o git 2\.54\.0 \(Apple Git-157\), e o git anterior ao 2\.31 é suspeita não medida: o painel não promete as versões antigas\./);
  assert.ok(fonte('gates', 'scripts', 'painel.mjs').includes("'--diff-merges=first-parent'"), 'o código usa a opção que o texto cita');
  assert.match(p, /Com a previsão medida, a estimada e as tasks sem medição, a linha da previsão pode perder a hora estimada para caber o aviso\./);
  // o diário pela metade
  assert.match(l(/^- Entrega com o diário pela metade/), /\(ao menos 1 evento de task\) segue medida pelo que existe, e não sai como "sem medição aqui"\./);
  // a prova do encerrar: os números são os do código
  const dono = fonte('gates', 'scripts', 'comando-dono.mjs');
  const gh = Number(/const GH_LISTA_MAX = (\d+);/.exec(dono)[1]);
  const prova = /LIMITES_DA_PROVA = Object\.freeze\(\{ gh_ms: (\d+), git_ms: (\d+), total_ms: (\d+) \}\)/.exec(dono);
  const e = l(/^- Encerrar com prova:/);
  assert.ok(e.includes(`a PR com ${gh} arquivos ou mais pode ser recusada por segurança (\`pr_nao_conferido\`), porque o \`gh\` lista só ${gh}`), 'o texto diz o teto de arquivos do gh');
  assert.ok(e.includes(`(${Number(prova[2]) / 1000} s por chamada, ${Number(prova[3]) / 1000} s no total)`), 'o texto diz os prazos do git e o total');
  assert.match(e, /O repositório que reescreve a base depois do release tem o acerto sem diário e o lote recusados, porque o commit do merge sai da base \(`pr_fora_da_base`, ou `pr_nao_conferido` se esse commit já não existe no git local\)\./);
  assert.match(e, /A prova pede só 1 arquivo do plano na PR: arquivo comum a várias entregas prova todas, então confira os ids antes de digitar o lote\./);
  // o `ps` da regente: 2 leituras de até 1,5 s por vaga
  const ps = /const PS_LIMITE_MS = (\d+);/.exec(fonte('gates', 'src', 'vaga.ts'))[1];
  const r = l(/^- A regente com várias vagas/);
  assert.ok(r.includes(`gasta até ${(2 * Number(ps)) / 1000} s por vaga (2 leituras de até ${String(Number(ps) / 1000).replace('.', ',')} s)`), 'o texto diz o custo por vaga do código');
  assert.ok(r.includes('o hook de início, que tem 30 s, pode estourar com muitas vagas. A 2.8.3 gastava até 1,5 s por vaga.'));
  assert.ok(r.includes('Com o onboarding feito e o `ps` travado, o hook leva ainda 33 a 37 s (a 2.8.3, 32 a 34 s), porque o `ps` de `capacidade.mjs` não tem limite; o número é o do backlog, não remedido.'));
  assert.ok(!/timeout/.test(/execFileSync\('ps', \['-axo', 'pid,ppid,%cpu,rss'\], \{[^}]*\}/.exec(fonte('gates', 'scripts', 'capacidade.mjs'))?.[0] ?? 'timeout'), 'o `ps` de capacidade.mjs ganhou limite: tire o caso do CHANGELOG e do backlog');
  const hooks = JSON.parse(fonte('hooks', 'hooks.json')).hooks;
  const tempo = (evento, cmd) => hooks[evento].flatMap((x) => x.hooks).find((h) => h.command.includes(cmd)).timeout;
  assert.equal(tempo('SessionStart', 'session-card.sh'), 30, 'o hook de início tem 30 s');
  assert.equal(tempo('PreToolUse', 'guarda.js'), 5, 'o hook da guarda vence em 5 s');
  assert.ok(lim.includes('o hook dela vence em 5 s') === false, 'o limite da regente não repete o texto do ps da guarda');
  assert.doesNotMatch(lim, PRIVADO, 'os limites citam nome de projeto, caminho da máquina ou PBI');
  assert.match(lim, /Os testes que leem processo ou fazem clone não foram rodados no Linux nesta máquina: o CI roda os testes de gates só no ubuntu, no PR e nos pushes para `main` e `next`\./);
});

test('texto-da-2-8-4-limite-do-ci: a `volta-2-8-3` sai `skip` no CI (o job `gates` faz checkout sem tags): o CHANGELOG [2.8.4] diz que a prova é só local e a Volta aponta o limite', () => {
  const ci = readFileSync(join(RAIZ, '.github', 'workflows', 'ci.yml'), 'utf8');
  const job = ci.split(/\n(?=  [a-z][a-z-]*:\n)/).find((b) => /^ {2}gates:/.test(b));
  assert.ok(job !== undefined, 'o ci.yml tem o job `gates`');
  assert.doesNotMatch(job, /fetch-tags|fetch-depth: 0|git fetch --tags/, 'o job `gates` passou a trazer as tags: tire o limite do CHANGELOG');
  const sec = sec284();
  const lim = linhaCom(trechoDoChangelog(sec, 'Limites declarados'), /volta-2-8-3/, 'Limites declarados');
  assert.match(lim, /A `volta-2-8-3` precisa da tag `gabarito-mestre--v2\.8\.3` no clone: o job `gates` do CI faz checkout sem tags \(`\.github\/workflows\/ci\.yml`\), então lá ela sai `skip`, e a prova da volta só roda no clone local\./);
  const volta = linhaCom(trechoDoChangelog(sec, 'Volta'), /volta-2-8-3/, 'Volta');
  assert.match(volta, /\(`volta-2-8-3`, `fumaca-gm35\.test\.mjs`, só no clone local: ver "Limites declarados"\)/);
  assert.match(fonte('gates', 'test', 'fumaca-gm35.test.mjs'), /Sem a tag no clone .* a `volta-2-8-3` sai como `skip`/, 'o cabeçalho da fumaça diz o skip');
  assert.match(fonte('gates', 'test', 'fumaca-gm35.test.mjs'), /return t\.skip\(/, 'sem a tag o teste não passa em silêncio');
});

test('texto-da-2-8-4-backlog: saem as linhas entregues (o gate, o `armadoGravado`, a saída do `sha_diferente` e o submit do pouso) e a da GM-31 do `ps`; ficam as que a 2.8.4 abriu e a 2.8.5 não entregou, uma linha cada, sem caminho da máquina (as que a 2.8.5 entrega estão em `texto-da-2-8-5-backlog`)', () => {
  const bl = backlogDaRaiz();
  const linhas = bl.split('\n').filter((x) => x.startsWith('| '));
  for (const re of [/^\| GM-34 \(gate cheio, 5 testes diferentes/, /^\| MINOR GM-34 \(T6\): `armadoGravado` se perde/, /^\| MINOR GM-34 \(T1 x T2\): a saída do `sha_diferente` começa por `reabrir`/, /^\| MINOR GM-34 \(T6 x pouso, suspeita, lido\)/, /^\| MINOR GM-31: `ps` travado só durante o início/]) assert.ok(!linhas.some((x) => re.test(x)), `a linha entregue segue no backlog: ${re}`);
  // as novas
  const novas = [
    /^\| MINOR GM-35 \(T4 e a GM-31\): os outros motivos de recusa do cartão da vaga \(`vaga_ilegivel`, `token_nao_vigente`, `sessao_ilegivel`, `posse_ilegivel`, `sem_posse_no_startup`, `vaga_indisponivel` e `posse_nao_gravada`\) ainda dizem "a vaga <apelido> já tem dona; encerre"/,
    /^\| GM-35 \(T3, limite\): os tetos de parede de 2 s ou mais seguem como estavam/,
    /^\| GM-35 \(#135, fora da 2\.8\.5\): a ação própria `replanejar` e a marca `tardio`/,
    /^\| GM-35 \(#153, D-G24\)/, /^\| GM-35 \(#154 item 4, D-G24\)/,
  ];
  for (const re of novas) assert.equal(linhas.filter((x) => re.test(x)).length, 1, `a linha nova não está 1 vez no backlog: ${re}`);
  assert.ok(linhas.filter((x) => /^\| (MINOR )?(Spec )?GM-35 /.test(x) || /^\| GM-35 /.test(x)).length >= 30, 'as linhas do GM-35');
  for (const x of linhas.filter((y) => /GM-35/.test(y.split(' | ')[0] ?? ''))) assert.equal(x.split(' | ').length, 3, `a linha não tem as 3 colunas: ${x.slice(0, 80)}`);
  assert.doesNotMatch(linhas.filter((x) => /GM-35/.test(x)).join('\n'), new RegExp(`/Users/|/home/|${NOMES_PRIVADOS[0]}|\\bPBI-\\d+`), 'as linhas do GM-35 citam caminho da máquina ou PBI');
  // a linha da correção r1 que ficou: o teto de relógio (a do aviso do mod saiu com a #165, na 2.8.5)
  const custo = linhas.filter((x) => /^\| MINOR GM-35 \(T11 r1, REQ-GAT-5\): `lerguarda-custo`/.test(x));
  assert.equal(custo.length, 1, 'a linha do lerguarda-custo, 1 vez');
  assert.match(fonte('gates', 'test', 'lib.test.mjs').split('\n')[349], /assert\.ok\(t\[19\] < 500/, 'o teto de 500 ms segue na linha 350 de lib.test.mjs');
  // o do cartão: o código ainda diz "já tem dona" para esses motivos
  const cartao = fonte('gates', 'scripts', 'cartao-sessao.mjs');
  assert.match(cartao, /: `sessão recusada: a vaga \$\{apelido\} já tem dona; encerre`;/);
  assert.equal([...cartao.matchAll(/codigo === 'processo_ilegivel'/g)].length, 1, 'só `processo_ilegivel` tem a frase própria');
});

test('texto-da-2-8-4-readme: o README diz a 2.8.4 em 1 parágrafo, com os parciais e o que fica para a 2.8.5, e aponta o CHANGELOG [2.8.4]', () => {
  const readme = fonte('..', '..', 'README.md');
  const p = linhaCom(readme, /^\*\*Firme: suíte estável, vaga, relógio, painel e guarda \(2\.8\.4\)\.\*\*/, 'README');
  assert.match(p, /Ficam para a 2\.8\.5 o freio de custo pelo tamanho, o total de reprovações à vista, o reload repetido do plugin, a abertura do painel quando a 1ª leitura falha e a regra única do `\/loop` antes da 1ª task\./);
  assert.match(p, /Detalhe, os parciais \(#132, #105, #153, #154\), o adiado e os limites: `CHANGELOG\.md` \[2\.8\.4\]\.$/);
  assert.match(p, /diz "sem medição aqui" onde dava 0 % para a entrega sem evento de task neste clone e com o card adiante da 1ª coluna,/);
  assert.doesNotMatch(p, /para a entrega sem diário neste clone/, 'a frase sem a condição do card voltou');
  assert.doesNotMatch(p, PRIVADO);
  assert.ok(readme.indexOf(p) > readme.indexOf('(2.8.3).**'), 'o parágrafo da 2.8.4 vem depois do da 2.8.3');
});

// ── GM-36 T10: o CHANGELOG [2.8.5] diz onde cada coisa aparece, fecha só o que tem o teste que a reproduz e nunca dá por entregue o que ficou parcial ou adiado ───────────────
// Estes testes leem só TEXTO (o CHANGELOG, o README, o backlog) e os NOMES de teste: nenhuma leitura de código que a próxima versão muda (a lição da T1 da GM-36).

const sec285 = () => secaoDoChangelog('2.8.5', '2.8.4');
const muda285 = (marca) => linhaCom(trechoDoChangelog(sec285(), 'Muda'), marca, 'Muda');
/** A seção [2.8.4], como foi publicada: a 2.8.5 não a reescreve (sha256 dos bytes de `## [2.8.4]` até `## [2.8.3]`). */
const SHA256_DA_SECAO_2_8_4 = '7066df7f352a1169474b52d63ebf29d458ff0a1688b1f5a3b3bbb64d1fd50fde';
const FECHAM_NA_2_8_5 = [165, 105, 87, 190];
const PARCIAIS_NA_2_8_5 = [135, 150];
const readmeDa285 = () => fonte('..', '..', 'README.md').split('\n').find((x) => /^\*\*[^*]+\(2\.8\.5\)\.\*\*/.test(x));

test('texto-da-2-8-5-diz-onde-aparece: cada teste citado no CHANGELOG [2.8.5] existe com o nome exato; #165, #105, #87 e #190 fecham com o teste que as reproduz; #135 e #150 saem como parciais e seguem abertas; a [2.8.4] não muda; as 4 fumaças estão citadas', () => {
  const sec = sec285();
  const refs = citados(sec);
  assert.ok(refs.length >= 70, `${refs.length} testes citados`);
  for (const [nome, arquivo] of refs) assert.ok(testeNoPlugin(nome, arquivo), `o teste ${nome} não existe em ${arquivo}`);
  for (const nome of ['fumaca-gm36-aprovar-e-responder', 'fumaca-gm36-release-ate-o-encerrar', 'fumaca-gm36-teto-com-total', 'volta-2-8-4']) assert.ok(refs.some(([n, a]) => n === nome && a === 'fumaca-gm36.test.mjs'), `o CHANGELOG cita ${nome}`);
  // as 7 seções, na ordem; a [2.8.5] é datada e vem acima da [2.8.4]
  const ordem = ['Muda', 'Para quem já usa', 'Volta', 'Limites declarados', 'Issues que fecham', 'Parcial', 'Adiado'].map((t) => sec.indexOf(`### ${t}\n`));
  assert.ok(ordem.every((i, k) => i >= 0 && (k === 0 || i > ordem[k - 1])), `seções fora de ordem ou ausentes: ${ordem}`);
  const log = readFileSync(join(RAIZ, 'CHANGELOG.md'), 'utf8');
  assert.ok(log.indexOf('## [2.8.5]') >= 0 && log.indexOf('## [2.8.5]') < log.indexOf('## [2.8.4]'));
  assert.match(sec, /^## \[2\.8\.5\] — 2026-12-27$/m);
  // fecham as 4, cada uma com o teste que a reproduz; nenhuma outra fecha
  const fecha = trechoDoChangelog(sec, 'Issues que fecham');
  const linhas = fecha.split('\n').filter((l) => /^- #\d+/.test(l));
  assert.deepEqual(linhas.map((l) => Number(/^- #(\d+)/.exec(l)[1])), FECHAM_NA_2_8_5, 'a 2.8.5 fecha só as #165, #105, #87 e #190, nessa ordem');
  for (const [n, nome, arquivo] of [[165, 'reload-1-vez-com-modulo-novo', 'recarga.test.ts'], [105, 'painel-abre-na-falha', 'painel-abre-na-falha.test.mjs'], [87, 'orcamento-solta-a-87', 'loop.test.ts'], [190, 'projeto-aviso-do-acerto-some-ao-encerrar', 'painel-real.test.ts']]) {
    const l = linhas.find((x) => x.startsWith(`- #${n}:`));
    assert.ok(l.includes(`\`${nome}\` (\`${arquivo}\`)`), `a #${n} cita o teste ${nome}`);
    assert.ok(testeNoPlugin(nome, arquivo), `${nome} não existe em ${arquivo}`);
  }
  // a #135 e a #150 são parciais, seguem abertas, e nenhuma linha as dá por fechadas
  const parcial = trechoDoChangelog(sec, 'Parcial');
  assert.deepEqual(parcial.split('\n').filter((l) => /^- #\d+/.test(l)).map((l) => Number(/^- #(\d+)/.exec(l)[1])), PARCIAIS_NA_2_8_5, 'as linhas de Parcial');
  for (const n of PARCIAIS_NA_2_8_5) {
    const l = linhaCom(parcial, new RegExp(`^- #${n}`), 'Parcial');
    assert.match(l, /\(parcial\)/);
    assert.match(l, /a issue segue aberta/);
    assert.ok(!fecha.includes(`#${n}`), `a #${n} aparece em "Issues que fecham"`);
    for (const x of sec.split('\n')) if (new RegExp(`#${n}\\b`).test(x) && !x.startsWith('### ')) assert.doesNotMatch(x, /\bfech(a|am|ada|adas|ado|ou)\b|\bresolvid/i, `a linha dá por fechada a #${n}: ${x.slice(0, 100)}`);
  }
  // a seção [2.8.4] não muda
  assert.equal(hashDoTexto('sha256').update(secaoDoChangelog('2.8.4', '2.8.3')).digest('hex'), SHA256_DA_SECAO_2_8_4, 'a seção [2.8.4] do CHANGELOG foi reescrita');
  // nenhum evento novo no diário
  assert.match(sec, /- Nenhum evento novo nem campo novo no diário\.\n/);
  assert.doesNotMatch(sec, PRIVADO, 'a seção cita nome de projeto, caminho da máquina ou PBI');
});

test('changelog-numeros-da-2-8-5: os números que a [2.8.5] cita (4,5 vezes, 5 minutos, Claude Code 2.1.358) e o que ela diz de Adiado e de limite da marca, fixados no texto', () => {
  assert.match(muda285(/\*\*Freio de custo pelo tamanho da task\*\*/), /passa a ser 4,5 vezes o esperado pelo tamanho/);
  assert.match(muda285(/\*\*`\/encerrar` prova pelo conteúdo/), /desde 5 minutos antes do merge/);
  assert.match(muda285(/\*\*Reload do plugin só para versão maior\*\*/), /medida no Claude Code 2\.1\.358 com o plugin da 2\.8\.2 inteiro/);
  const lim = trechoDoChangelog(sec285(), 'Limites declarados');
  assert.match(linhaCom(lim, /^- A marca do reload vale 30 dias/, 'Limites declarados'), /se a marca sumir do store ou o início do processo mudar e o módulo for recriado depois \(2 reloads e até 4 avisos/);
  assert.match(linhaCom(lim, /^- Com o local gravado `acima`/, 'Limites declarados'), /cai em `lateral`/);
  assert.match(muda285(/\*\*`\/encerrar` prova pelo conteúdo/), /na prova com o commit do merge na base, avisa também quando o arquivo é comum a outra entrega do lote/);
  assert.match(linhaCom(trechoDoChangelog(sec285(), 'Adiado'), /^- A #132 segue aberta/, 'Adiado'), /^- A #132 segue aberta: com `sombra\.libera_teto` ligada, a Sombra já decide abaixo do limite de custo da #87 e, acima dele, a parada por `orcamento_estourado` segue com o dono\.$/);
});

test('texto-da-2-8-5-readme: o README diz a 2.8.5 em 1 parágrafo, depois do da 2.8.4, com os parciais, e aponta o CHANGELOG [2.8.5]', () => {
  const readme = fonte('..', '..', 'README.md');
  const p = readmeDa285();
  assert.ok(p !== undefined, 'o README não tem o parágrafo da 2.8.5');
  assert.ok(readme.indexOf(p) > readme.indexOf('(2.8.4).**'), 'o parágrafo da 2.8.5 vem depois do da 2.8.4');
  assert.match(p, /Detalhe, os parciais \(#135, #150\), o adiado e os limites: `CHANGELOG\.md` \[2\.8\.5\]\.$/);
  assert.match(p, /A regra única do `\/loop` antes da 1ª task foi retirada\./);
  assert.doesNotMatch(p, /\(2\.8\.4\)/, 'o parágrafo da 2.8.5 não pode casar os filtros dos testes da 2.8.4');
  assert.doesNotMatch(p, PRIVADO);
  for (const n of FECHAM_NA_2_8_5) assert.doesNotMatch(p, new RegExp(`#${n}\\b`), `o README cita a #${n} fora do CHANGELOG`);
});

test('changelog-aviso-do-acerto: a [2.8.5] diz que o aviso do encerrar some depois que a entrega é encerrada e volta se ela é reaberta (#190 fecha com o teste que a reproduz)', () => {
  const l = muda285(/\*\*O aviso do acerto some depois que a entrega é encerrada\*\*/);
  assert.match(l, /\(REQ-PNL-3, #190\)/);
  assert.match(l, /Com a entrega já encerrada \(`entrega\.encerrada` vigente\) o aviso não sai, e a task segue contada: a contagem de feitas e o total são os mesmos\./);
  assert.match(l, /Se a entrega é reaberta depois, o aviso volta; o aviso de sequência inválida que não acaba em `task\.integrada` segue com a entrega encerrada\./);
  assert.match(l, /manda o dono rodar `\/gabarito-mestre:encerrar <entrega> <PR>`/);
  for (const t of ['projeto-aviso-do-acerto-some-ao-encerrar', 'projeto-aviso-do-acerto-volta-ao-reabrir', 'projeto-invalido-sem-integrada-segue-avisado']) assert.ok(l.includes(`\`${t}\``) && testeNoPlugin(t, 'painel-real.test.ts'), t);
  assert.ok(linhaCom(trechoDoChangelog(sec285(), 'Issues que fecham'), /^- #190:/, 'Issues que fecham').includes('o aviso do acerto segue depois que a entrega é encerrada'));
});

test('changelog-regra-do-loop: a [2.8.5] diz que a regra única do `/loop` antes da 1ª task foi retirada, com a medida (no máximo 1 pedido a menos em 35 das 83 entregas), e não a deixa em Adiado nem em Limites como pendente', () => {
  const sec = sec285();
  const l = muda285(/\*\*A regra única do `\/loop` antes da 1ª task foi retirada\*\*/);
  assert.match(l, /\(REQ-REL-1, D-G26\)/);
  assert.match(l, /o dono decidiu não fazê-la/);
  assert.match(l, /pouparia no máximo 1 pedido em 35 das 83 entregas/);
  assert.match(l, /o Stop e o painel pedem o `\/loop`/);
  assert.match(l, /o risco que 2 reviews acharam foi ninguém acordar a sessão/);
  for (const t of ['Adiado', 'Limites declarados']) assert.doesNotMatch(trechoDoChangelog(sec, t), /regra única/, `a regra retirada aparece em "${t}" como se ainda valesse`);
  assert.doesNotMatch(sec, /relogioVaiAssumir|assume-despachar/);
  assert.doesNotMatch(readmeDa285() ?? '', /regra única do `\/loop` antes da 1ª task (fica|segue)/);
});

test('changelog-limites-do-encerrar: a [2.8.5] diz que o commit do merge ausente do clone pede `git fetch origin <sha>`, que com a base reescrita 1 arquivo só da entrega já prova, que os planos comparados são os do checkout da raiz e que a PR por rebase pode ser recusada', () => {
  const sec = sec285();
  const m = muda285(/\*\*`\/encerrar` prova pelo conteúdo quando a base foi reescrita\*\*/);
  assert.match(m, /\(REQ-PNL-3, D-G28\)/);
  assert.match(m, /Commit do merge que não está no clone: a recusa diz `git fetch origin <sha>`; clone raso: diz `git fetch --unshallow`, antes de olhar o conteúdo\./);
  assert.match(m, /Arquivo comum a outro plano, apagado ou vazio não prova\./);
  const lim = linhaCom(trechoDoChangelog(sec, 'Limites declarados'), /^- Encerrar com a base reescrita:/, 'Limites declarados');
  assert.match(lim, /1 arquivo só da entrega já prova, e a entrega publicada pela metade pode passar/);
  assert.match(lim, /os planos comparados são os do checkout da raiz/);
  assert.match(lim, /a PR mesclada por rebase pode ser recusada/);
  assert.match(lim, /não se ainda está \(release revertida depois segue provando\)/);
  for (const t of ['encerrar-base-reescrita', 'encerrar-base-que-perdeu-a-pr', 'encerrar-hotfix-nao-prova', 'encerrar-commit-ausente']) assert.ok(m.includes(`\`${t}\``) && testeNoPlugin(t, 'encerrar-acerto.test.mjs'), t);
});

test('changelog-limites-da-2-8-5: os limites declarados e o "Para quem já usa" dizem o que a 2.8.5 não prova', () => {
  const sec = sec285();
  const lim = trechoDoChangelog(sec, 'Limites declarados');
  assert.match(linhaCom(lim, /^- Base `main` com a PR só em `next`/, 'Limites declarados'), /o painel mostra o merge pendente até o dono encerrar a entrega com a PR do release; a guarda e o relógio não o veem/);
  assert.match(linhaCom(lim, /^- Base `main` com a PR só em `next`/, 'Limites declarados'), /o `\/aprovar` sem argumento, na `main`, nesse estado .* não entra na lista nem na conta das terminadas; se não houver outra entrega sem aprovação, responde só `entrega_nao_inferida`/);
  assert.match(linhaCom(lim, /^- Entrega cuja PR antiga foi mesclada em `main`/, 'Limites declarados'), /^- Entrega cuja PR antiga foi mesclada em `main` e cuja PR nova, de número maior, entrou só em `next`: o item da release some e nenhum aviso diz que a PR nova falta em `main`, como na 2\.8\.4\.$/);
  assert.match(linhaCom(lim, /^- O painel que abre na falha depende do `node`/, 'Limites declarados'), /se o `node` não inicia, a consulta do onboarding também não confirma e o painel não abre, como antes/);
  const reload = linhaCom(lim, /^- A marca do reload vale 30 dias/, 'Limites declarados');
  assert.match(reload, /A marca do reload vale 30 dias: a sessão aberta há mais tempo pode perdê-la e, se o módulo for recriado, pedir 1 reload a mais/);
  assert.match(reload, /As versões do Claude Code medidas na #165 são só a 2\.1\.358; a atualização feita em segundo plano pelo próprio Claude Code não foi medida/);
  assert.match(linhaCom(lim, /^- O freio de custo conta o tempo do diário/, 'Limites declarados'), /com a máquina em repouso/);
  assert.match(linhaCom(lim, /^- A `volta-2-8-4` precisa da tag `gabarito-mestre--v2\.8\.4` no clone/, 'Limites declarados'), /o job `gates` do CI faz checkout sem tags \(`\.github\/workflows\/ci\.yml`\), então lá ela sai `skip`, e a prova da volta só roda no clone local\./);
  assert.match(linhaCom(lim, /^- `\/responder`:/, 'Limites declarados'), /`responder-specs-ilegiveis`, `responder-leitura\.test\.mjs`/);
  assert.ok(testeNoPlugin('responder-specs-ilegiveis', 'responder-leitura.test.mjs'));
  const paraQuem = trechoDoChangelog(sec, 'Para quem já usa');
  assert.match(paraQuem, /A sessão que já está aberta na 2\.8\.4 roda o mod antigo e segue com o defeito do reload até trocar de versão uma vez: o reload que carrega a 2\.8\.5, ou uma sessão nova, já usa a regra nova\./);
  const volta = trechoDoChangelog(sec, 'Volta');
  assert.match(volta, /\(`volta-2-8-4`, `fumaca-gm36\.test\.mjs`, só no clone local: ver "Limites declarados"\)/);
  assert.ok(testeNoPlugin('volta-2-8-4', 'fumaca-gm36.test.mjs'));
});

test('texto-da-2-8-5-backlog: saem as linhas que a 2.8.5 entrega e a do Stop e do `/loop` (a regra foi retirada); a #150 fica em 1 linha com o que ficou de fora; as novas, 1 linha cada, sem caminho da máquina nem nome de projeto', () => {
  const linhas = backlogDaRaiz().split('\n').filter((x) => x.startsWith('| '));
  for (const re of [
    /^\| MINOR GM-34 \(T5 x T8 x T4\): com o mod e nenhuma task iniciada o relógio cala/,
    /^\| GM-35 \(2\.8\.5, REQ-SOM-2, #87\)/, /^\| GM-35 \(2\.8\.5, REQ-TET-3, #135 itens 1 e 3\)/, /^\| GM-35 \(2\.8\.5, REQ-MIU-1, #165\)/, /^\| GM-35 \(2\.8\.5, REQ-PNL-1, #105\)/,
    /^\| GM-35 \(#150, D-G24\)/, /^\| Spec GM-35 \(ressalva da Sombra na emenda 1\): a pergunta S6/,
    /^\| MINOR GM-35 \(T7 r1 e r2\): `plugins\/gabarito-mestre\/skills\/gabarito-loop\/SKILL\.md:31`/,
    /^\| MINOR GM-35 \(T18 r1(, lacuna da spec)?\)/, /^\| MINOR GM-35 \(T11 r1, #165\)/, /^\| MINOR GM-35 \(T16 r1\): com a entrega já encerrada, o aviso da integrada antiga/,
    /^\| GM-33\/34: `fechar-espera-a-morte`/,
  ]) assert.ok(!linhas.some((x) => re.test(x)), `a linha entregue segue no backlog: ${re}`);
  // a #150 vira 1 linha, com o que ficou de fora, e a #135 diz que o total entrou
  const l150 = linhas.filter((x) => /^\| GM-36 \(#150, parcial[,)]/.test(x));
  assert.equal(l150.length, 1, 'a #150: 1 linha');
  for (const parte of ['fechar a dúvida só porque a task dela integrou', 'esconder "spec aguardando aprovação" com tudo integrado', 'tirar o merge da release pela ancestralidade do git', 'responder de outro clone', 'contarem a PR só em `next` como publicada']) assert.ok(l150[0].includes(parte), `a linha da #150 cita "${parte}"`);
  const l135 = linhas.filter((x) => /^\| GM-35 \(#135, fora da 2\.8\.5\)/.test(x));
  assert.equal(l135.length, 1, 'a #135: 1 linha');
  assert.match(l135[0], /o REQ-TET-3 entrou na 2\.8\.5/);
  // as novas da GM-36: 1 linha cada, 3 colunas, sem caminho da máquina nem nome de projeto
  const novas = linhas.filter((x) => /^\| (MINOR )?GM-36 /.test(x));
  assert.equal(novas.length, 25, `${novas.length} linhas da GM-36`);
  for (const x of novas) assert.equal(x.split(' | ').length, 3, `a linha não tem as 3 colunas: ${x.slice(0, 80)}`);
  assert.doesNotMatch(novas.join('\n'), PRIVADO, 'as linhas da GM-36 citam caminho da máquina, nome de projeto ou PBI');
  for (const re of [/^\| MINOR GM-36 \(T2 r1\): `ui\.open` lança/, /^\| MINOR GM-36 \(T4 r1\): o total entra antes/, /^\| MINOR GM-36 \(T6 r1\): entrega com `entrega\.reaberta`/, /^\| MINOR GM-36 \(T11 r1\): o REQ-PNL-3 da spec/, /^\| GM-36 \(processo\): `iniciar` aceita task em `no_teto`/]) assert.equal(linhas.filter((x) => re.test(x)).length, 1, `a linha nova não está 1 vez no backlog: ${re}`);
});

// ── GM-28 T12: o CHANGELOG [2.9.0] diz onde cada coisa aparece, fecha só o que tem o teste que a reproduz e nunca dá por entregue o que ficou parcial ou adiado ─────────────────
// Estes testes leem só TEXTO (o CHANGELOG, o README, o backlog) e os NOMES de teste: nenhuma leitura de código que a próxima versão muda.

const sec290 = () => secaoDoChangelog('2.9.0', '2.8.5');
const muda290 = (marca) => linhaCom(trechoDoChangelog(sec290(), 'Muda'), marca, 'Muda');
const FECHAM_NA_2_9_0 = [116];
const PARCIAIS_NA_2_9_0 = [189, 153, 136, 134, 150];
const ADIADAS_NA_2_9_0 = [99, 191, 132];
const readmeDa290 = () => fonte('..', '..', 'README.md').split('\n').find((x) => /^\*\*[^*]+\(2\.9\.0\)\.\*\*/.test(x));
/** A seção [2.8.5] como foi publicada (sha256 dos bytes de `## [2.8.5]` até `## [2.8.4]`): a 2.9.0 só troca as 2 linhas dos MINOR do review final da GM-36. */
const SHA256_DA_SECAO_2_8_5 = 'dbbd55ae8df3d944bc67512694cd7a1d75d372bb2fa2329995c2589c57ced739';
const LINHA_40_DE_ANTES = '- Base `main` com a PR só em `next`: o painel mostra o merge pendente até o dono encerrar a entrega com a PR do release; a guarda e o relógio não o veem, porque seguem com a regra de antes, e o `/aprovar` sem argumento, na `main`, nesse estado (tudo integrado e a spec sem aprovação) responde só `entrega_nao_inferida`, sem a lista e sem a conta das terminadas (`/aprovar <ID>` vale).';
const LINHA_40_DE_AGORA = '- Base `main` com a PR só em `next`: o painel mostra o merge pendente até o dono encerrar a entrega com a PR do release; a guarda e o relógio não o veem, porque seguem com a regra de antes, e o `/aprovar` sem argumento, na `main`, nesse estado (tudo integrado e a spec sem aprovação) não entra na lista nem na conta das terminadas; se não houver outra entrega sem aprovação, responde só `entrega_nao_inferida` (`/aprovar <ID>` vale).';
const LINHA_71_DE_ANTES = '- A #132 segue aberta: a Sombra já decide abaixo do limite de custo da #87 e, acima dele, a parada por `orcamento_estourado` segue com o dono.';
const LINHA_71_DE_AGORA = '- A #132 segue aberta: com `sombra.libera_teto` ligada, a Sombra já decide abaixo do limite de custo da #87 e, acima dele, a parada por `orcamento_estourado` segue com o dono.';
const numerosDe = (trecho) => trecho.split('\n').filter((l) => /^- #\d+/.test(l)).map((l) => Number(/^- #(\d+)/.exec(l)[1]));

test('texto-da-2-9-0: cada teste citado no CHANGELOG [2.9.0] existe com o nome exato; só a #116 fecha, com o teste que a reproduz; as 5 parciais seguem abertas; #99, #191 e #132 ficam em Adiado com a versão e a medição; a [2.8.4] não muda e a [2.8.5] só troca as 2 linhas dos MINOR', () => {
  const sec = sec290();
  const refs = citados(sec);
  assert.ok(refs.length >= 25, `${refs.length} testes citados`);
  for (const [nome, arquivo] of refs) assert.ok(testeNoPlugin(nome, arquivo), `o teste ${nome} não existe em ${arquivo}`);
  for (const nome of ['fumaca-gm28-fluxo', 'fumaca-gm28-encerrada-e-reaberta', 'fumaca-gm28-git-parado', 'volta-2-8-5', 'nenhum-comando-vazio']) assert.ok(testeNoPlugin(nome, 'fumaca-gm28.test.mjs'), `${nome} não existe`);
  assert.ok(sec.includes('`fumaca-gm28-fluxo`') && sec.includes('`fumaca-gm28-encerrada-e-reaberta`') && sec.includes('`fumaca-gm28-git-parado`') && sec.includes('`nenhum-comando-vazio`'), 'o CHANGELOG cita as fumaças');
  assert.ok(refs.some(([n, a]) => n === 'volta-2-8-5' && a === 'fumaca-gm28.test.mjs'), 'o CHANGELOG cita a volta-2-8-5');
  // as 7 seções, na ordem; a [2.9.0] é datada e vem acima da [2.8.5]
  const ordem = ['Muda', 'Para quem já usa', 'Volta', 'Limites declarados', 'Issues que fecham', 'Parcial', 'Adiado'].map((t) => sec.indexOf(`### ${t}\n`));
  assert.ok(ordem.every((i, k) => i >= 0 && (k === 0 || i > ordem[k - 1])), `seções fora de ordem ou ausentes: ${ordem}`);
  const log = readFileSync(join(RAIZ, 'CHANGELOG.md'), 'utf8');
  assert.ok(log.indexOf('## [2.9.0]') >= 0 && log.indexOf('## [2.9.0]') < log.indexOf('## [2.8.5]'));
  assert.match(sec, /^## \[2\.9\.0\] — 2026-12-28$/m);
  // fecha só a #116, com o teste que a reproduz
  const fecha = trechoDoChangelog(sec, 'Issues que fecham');
  assert.deepEqual(numerosDe(fecha), FECHAM_NA_2_9_0, 'a 2.9.0 fecha só a #116');
  assert.ok(linhaCom(fecha, /^- #116:/, 'Issues que fecham').includes('`issue-116` (`entrega-cli.test.mjs`)'));
  assert.ok(testeNoPlugin('issue-116', 'entrega-cli.test.mjs'));
  // as 5 parciais seguem abertas e nenhuma linha as dá por fechadas
  const parcial = trechoDoChangelog(sec, 'Parcial');
  assert.deepEqual(numerosDe(parcial), PARCIAIS_NA_2_9_0, 'as linhas de Parcial');
  for (const n of PARCIAIS_NA_2_9_0) {
    const l = linhaCom(parcial, new RegExp(`^- #${n} `), 'Parcial');
    assert.match(l, /\(parcial\)/);
    assert.match(l, /a issue segue aberta/);
    assert.ok(!fecha.includes(`#${n}`), `a #${n} aparece em "Issues que fecham"`);
    for (const x of sec.split('\n')) if (new RegExp(`#${n}\\b`).test(x) && !x.startsWith('### ')) assert.doesNotMatch(x.replaceAll('lista fechada', ''), /\bfech(a|am|ada|adas|ado|ou)\b|\bresolvid/i, `a linha dá por fechada a #${n}: ${x.slice(0, 100)}`);
  }
  // #99, #191 e #132 ficam em Adiado, abertas, com a versão e a medição
  const adiado = trechoDoChangelog(sec, 'Adiado');
  const encerrar = linhaCom(adiado, /^- Para a 2\.10\.0, depois da medição já feita/, 'Adiado');
  assert.match(encerrar, /a regra acertou 5 de 9 casos do dono e 18 de 21 nos diários deste repositório, sem nenhum par errado/);
  assert.match(encerrar, /o `encerrar` pelo orquestrador \(#99 e #191 seguem abertas\)/);
  assert.match(encerrar, /A brecha a fechar primeiro é a aprovação de emenda que o próprio orquestrador grava/);
  assert.match(encerrar, /Até lá o `encerrar` é do dono/);
  assert.match(linhaCom(adiado, /^- Para a 2\.10\.0, com medição nova: o orçamento estourado/, 'Adiado'), /\(#132, que segue aberta\); 6 das 12 liberações medidas, em 7 tasks, integraram sem novo teto, e nenhum limite de custo separou quem termina de quem não termina\./);
  for (const n of ADIADAS_NA_2_9_0) {
    assert.ok(new RegExp(`#${n}\\b`).test(adiado), `a #${n} não está em Adiado`);
    assert.ok(!fecha.includes(`#${n}`), `a #${n} aparece em "Issues que fecham"`);
    for (const x of sec.split('\n')) if (new RegExp(`#${n}\\b`).test(x) && !x.startsWith('### ')) assert.doesNotMatch(x.replaceAll('lista fechada', ''), /\bfech(a|am|ada|adas|ado|ou)\b|\bresolvid/i, `a linha dá por fechada a #${n}: ${x.slice(0, 100)}`);
  }
  // cada item da tabela "O que fica fora" do plano tem destino
  for (const parte of ['`REQ-PAR-1`: #78, #108, #112', '`REQ-PLN-1` (#93, #104, #115)', '`REQ-PLN-2` (#109)', '`REQ-GRD-2` (#111)', 'o plano largo (#137)', 'a ação `replanejar` (#135)', 'O `REQ-DNO-3` (#103)', 'o review por lentes (#136, item 4)', 'o campo de pedidos do dono no plano', '`REQ-AMB-1` (#90, #100, #107)', 'aprovar spec por delegação', 'task órfã', '`medir` de lote', 'o review só do delta', '`REQ-REG-1`, `2`, `3`, `4`, `10` e `11`', 'A prova do relógio depois da cota', 'As PRs #19 e #20 são fechadas']) assert.ok(adiado.includes(parte), `Adiado não traz "${parte}"`);
  // a [2.8.4] não muda; a [2.8.5] só troca as 2 linhas dos MINOR
  assert.equal(hashDoTexto('sha256').update(secaoDoChangelog('2.8.4', '2.8.3')).digest('hex'), SHA256_DA_SECAO_2_8_4, 'a seção [2.8.4] do CHANGELOG foi reescrita');
  const s285 = secaoDoChangelog('2.8.5', '2.8.4');
  assert.ok(s285.includes(`${LINHA_40_DE_AGORA}\n`) && s285.includes(`${LINHA_71_DE_AGORA}\n`), 'as 2 linhas novas dos MINOR estão na [2.8.5]');
  assert.equal(hashDoTexto('sha256').update(s285.replace(LINHA_40_DE_AGORA, LINHA_40_DE_ANTES).replace(LINHA_71_DE_AGORA, LINHA_71_DE_ANTES)).digest('hex'), SHA256_DA_SECAO_2_8_5, 'a [2.8.5] mudou além das 2 linhas dos MINOR');
  assert.doesNotMatch(sec, PRIVADO, 'a seção cita nome de projeto, caminho da máquina ou PBI');
});

test('issues-sem-adiada-fechada: nenhuma issue com item adiado ou parcial na [2.9.0] aparece em "Issues que fecham"', () => {
  const sec = sec290();
  const fecha = numerosDe(trechoDoChangelog(sec, 'Issues que fecham'));
  assert.ok(fecha.length >= 1, 'a seção "Issues que fecham" tem linha');
  const adiadas = new Set();
  for (const t of ['Parcial', 'Adiado', 'Limites declarados']) for (const m of trechoDoChangelog(sec, t).matchAll(/#(\d+)\b/g)) adiadas.add(Number(m[1]));
  for (const n of [...ADIADAS_NA_2_9_0, ...PARCIAIS_NA_2_9_0]) assert.ok(adiadas.has(n), `a #${n} tem item adiado e não está em Parcial nem em Adiado`);
  for (const n of fecha) assert.ok(!adiadas.has(n), `a #${n} fecha e tem item adiado, parcial ou limite`);
});

test('changelog-para-quem-ja-usa-2-9-0: o aviso do pouso sem loop vem DESLIGADO e o texto diz como ligar; `gates.rapidos` só vale onde for declarado; a sessão na 2.8.5 pede atualizar o plugin', () => {
  const sec = sec290();
  const paraQuem = trechoDoChangelog(sec, 'Para quem já usa');
  const pouso = linhaCom(paraQuem, /^- \*\*O aviso de pouso sem loop vem desligado\.\*\*/, 'Para quem já usa');
  assert.match(pouso, /Para ligar, ponha `"contexto": \{ "pouso_sem_entrega": true \}` no `harness\.config\.json` que chega a `origin\/HEAD`; a config só da árvore local nunca liga\./);
  assert.match(pouso, /Para desligar, volte a `false` ou tire a chave\./);
  assert.match(pouso, /outro valor vale `false`, com aviso\./);
  assert.doesNotMatch(paraQuem, /vem ligad|nasce ligad|ligado por padrão|ligada por padrão/i, 'o texto diz o pouso ligado por padrão');
  // a seção inteira: nenhuma frase da [2.9.0] diz o aviso ligado por padrão, e as 2 que o nomeiam dizem "desligado"
  assert.doesNotMatch(sec, /vem ligad|nasce ligad|(?<!des)ligad[oa] por padrão|ligado de início/i, 'a [2.9.0] diz o pouso ligado por padrão');
  assert.match(sec.split('\n').find((x) => x.startsWith('Autonomia e fluxo (GM-28)')), /o aviso de pouso \(desligado até o dono ligar\)/);
  assert.match(linhaCom(trechoDoChangelog(sec, 'Parcial'), /^- #189 /, 'Parcial'), /acima, desligado por padrão;/);
  assert.match(linhaCom(paraQuem, /^- \*\*`gates\.rapidos` só vale onde for declarado\.\*\*/, 'Para quem já usa'), /Quem não a declara não vê mudança no `concluir`\./);
  assert.match(linhaCom(paraQuem, /^- \*\*Atualize o plugin em todos os escopos/, 'Para quem já usa'), /Uma sessão que segue na 2\.8\.5 não entende os 2 tipos novos do diário e pede ao dono atualizar o plugin \(ver "Volta"\)\./);
  // o que o código faz (o texto lido do código, nunca do plano): a chave vem desligada
  assert.match(fonte('gates', 'src', 'limite-contexto.ts'), /pouso_sem_entrega: false \}\);/);
  assert.match(muda290(/^- \*\*Aviso de pouso na conversa sem loop\*\*/), /O mod não limpa a conversa, não abre turno e não envia nada/);
  // o aviso só vale como o código o faz: a chave, o limite do pouso, o agente vivo
  assert.match(muda290(/^- \*\*Aviso de pouso na conversa sem loop\*\*/), /Cada aviso vale 1 vez por conversa; o `\/clear` abre outra conversa, que avisa de novo\./);
});

test('changelog-volta-e-limites-2-9-0: a Volta diz o que a 2.8.5 lê e o que volta; os limites trazem os 3 do review e o que a fumaça não cobre', () => {
  const sec = sec290();
  const volta = trechoDoChangelog(sec, 'Volta');
  assert.match(volta, /A 2\.8\.5 lê o diário da 2\.9\.0: os 2 tipos novos não derrubam nada \(nenhum `diario_invalido`\)/);
  assert.match(volta, /atualizar o plugin \(instalado: 2\.8\.5\): o diário tem evento de uma versão mais nova/);
  assert.match(volta, /\(`volta-2-8-5`, `fumaca-gm28\.test\.mjs`, só no clone local: ver "Limites declarados"\)/);
  assert.match(volta, /o `proxima` que manda despachar ou concluir numa entrega já encerrada/);
  assert.match(volta, /a mensagem `fora_de_repo` \("não é um repositório"\) quando o git está parado/);
  assert.match(volta, /o `concluir` sem a checagem rápida, que grava a task mesmo com o lint vermelho/);
  assert.match(volta, /sem os comandos `veredito-entrega` e `metricas`: a 2\.8\.5 trata os três como uso errado e não grava nada/);
  const lim = trechoDoChangelog(sec, 'Limites declarados');
  assert.match(linhaCom(lim, /^- `retomadaValida` e `SECOES_DA_RETOMADA`/, 'Limites declarados'), /nenhum código de produção as chama nesta versão/);
  assert.match(linhaCom(lim, /^- O `metricas` fica lento em diário grande/, 'Limites declarados'), /cerca de 6 s de CPU com 3\.013 eventos/);
  const parcialC = trechoDoChangelog(sec, 'Parcial');
  assert.match(linhaCom(parcialC, /^- #153 /, 'Parcial'), /a volta do delta não contar no teto de rodadas \(item 3\)/);
  assert.match(linhaCom(parcialC, /^- #134 /, 'Parcial'), /sem o paralelismo médio que o item pede/);
  assert.match(linhaCom(lim, /^- No `metricas`, o início da espera pela aprovação da spec/, 'Limites declarados'), /só aparece em 14 das 139 aprovações medidas no spike;/);
  assert.match(linhaCom(lim, /^- O aviso de pouso sem loop não enxerga comando em segundo plano nem pergunta aberta/, 'Limites declarados'), /por isso só avisa e não limpa/);
  assert.match(linhaCom(lim, /^- A `volta-2-8-5` precisa da tag `gabarito-mestre--v2\.8\.5` no clone/, 'Limites declarados'), /o job `gates` do CI faz checkout sem tags \(`\.github\/workflows\/ci\.yml`\), então lá ela sai `skip`/);
  assert.match(linhaCom(lim, /^- Com o git parado, o `entrega\.mjs`/, 'Limites declarados'), /o `entrega\.mjs` \(`decidir`, `executar` e `devolver`\) segue respondendo `fora_de_repo`/);
  // os 3 que o review da GM-36 achou no CHANGELOG [2.8.5] foram corrigidos na [2.8.5]: a Volta não os repete
  assert.doesNotMatch(volta, /entrega_nao_inferida/);
});

test('changelog-ajustes-finais-2-9-0: "Para quem já usa" diz o `proxima` encerrado e o código com o git parado; os limites dizem a conta do `metricas` e a conversa numa entrega encerrada com plano', () => {
  const sec = sec290();
  const usa = trechoDoChangelog(sec, 'Para quem já usa');
  assert.match(linhaCom(usa, /^- \*\*O `proxima` de uma entrega encerrada passa a esperar\*\*/, 'Para quem já usa'), /`esperar`, motivo `entrega_encerrada`\), no 1º dia e sem ligar nada: quem lê a resposta em script/);
  const gitL = linhaCom(usa, /^- \*\*Com o git parado o código da recusa passa de `fora_de_repo` a `git_indisponivel`\*\*/, 'Para quem já usa');
  assert.match(gitL, /quem casa esse código em script próprio acrescenta o novo \(o `entrega\.mjs` segue com o antigo, ver Limites declarados\)\./);
  assert.doesNotMatch(gitL, /troca ou acrescenta/);
  assert.match(gitL, /A pasta que não é repositório segue `fora_de_repo`\./);
  const lim = trechoDoChangelog(sec, 'Limites declarados');
  const met = linhaCom(lim, /^- O `metricas` conta "sem categoria" a menos/, 'Limites declarados');
  assert.match(met, /quando a task volta à rodada 1 depois de o dono liberar o teto/);
  assert.match(met, /pela task e pela rodada, e a rodada recomeça em 1/);
  assert.match(met, /dão `total: 4` e `sem_categoria: 0`, quando o certo é 2; com a rodada 2 repetida no teto \(r1, r2 e r2 de novo\), `total: 3` e `sem_categoria: 0`\. O `por_categoria` sai certo\./);
  assert.doesNotMatch(met, /2 vereditos da mesma rodada/);
  const enc = linhaCom(lim, /^- A conversa numa entrega encerrada que tem `plano\.json` só fica sem o aviso de pouso/, 'Limites declarados');
  assert.match(enc, /só fica sem o aviso de pouso enquanto a última PR dela no diário \(a de maior número, o fato `pr`\) não está mesclada, ou há PR dela aberta:/);
  assert.match(enc, /sem PR no diário, com a última fechada sem merge ou com PR aberta, a ponte devolve a entrega com `plano\.json` e o mod a lê como loop ativo;/);
  assert.match(enc, /com a última mesclada e nenhuma aberta, devolve `entrega: null` e o mod a lê como conversa sem loop e avisa\./);
  assert.match(enc, /Medido em cena de teste, com o plano todo integrado, nas 4 situações\./);
  // as frases falsas valem na seção inteira, não só na linha do limite: posta como item novo, a frase falsa também cai
  assert.doesNotMatch(lim, /não recebe o aviso|Só a conversa sem entrega|Toda conversa tem o aviso|`pousar`|entrega_publicada/);
});

test('ci-teto-do-mod: o MOD_TEST_TIMEOUT do ci.yml é 3 vezes a mediana arredondada da amostra de 20 runs que o comentário traz (378)', () => {
  const ci = readFileSync(join(RAIZ, '.github', 'workflows', 'ci.yml'), 'utf8');
  const teto = ci.match(/MOD_TEST_TIMEOUT=(\d+) bash scripts\/test\/mod-test\.sh/);
  assert.ok(teto !== null, 'o ci.yml passa MOD_TEST_TIMEOUT ao mod-test.sh');
  assert.equal(ci.match(/MOD_TEST_TIMEOUT=/g).length, 1, 'um só MOD_TEST_TIMEOUT no ci.yml');
  const amostra = ci.match(/mediana de 20 runs verdes de 2026-12-28 \(segundos:([\d \n#]+);/);
  assert.ok(amostra !== null, 'o comentário da emenda 7 traz a amostra');
  const n = amostra[1].replace(/#/g, ' ').trim().split(/\s+/).map(Number).sort((a, b) => a - b);
  assert.equal(n.length, 20, 'a amostra tem 20 números');
  const mediana = (n[9] + n[10]) / 2;
  assert.equal(mediana, 125.5, 'a mediana da amostra');
  assert.match(ci, /mediana = \(124\+127\)\/2 = 125,5, arredondada para 126\) => 378 s\./);
  assert.equal(3 * Math.round(mediana), 378, 'a conta do comentário');
  assert.equal(Number(teto[1]), 378, 'o teto é 3 vezes a mediana arredondada');
});

test('texto-da-2-9-0-readme: o README diz a 2.9.0 em 1 parágrafo, depois do da 2.8.5, com os parciais, e aponta o CHANGELOG [2.9.0]', () => {
  const readme = fonte('..', '..', 'README.md');
  const p = readmeDa290();
  assert.ok(p !== undefined, 'o README não tem o parágrafo da 2.9.0');
  assert.ok(readme.indexOf(p) > readme.indexOf('(2.8.5).**'), 'o parágrafo da 2.9.0 vem depois do da 2.8.5');
  assert.match(p, /Detalhe, os parciais \(#189, #153, #136, #134, #150\), o adiado e os limites: `CHANGELOG\.md` \[2\.9\.0\]\.$/);
  assert.match(p, /Com `contexto\.pouso_sem_entrega` ligada \(vem desligada\)/);
  assert.doesNotMatch(p, /\(2\.8\.5\)/, 'o parágrafo da 2.9.0 não pode casar os filtros dos testes da 2.8.5');
  assert.doesNotMatch(p, PRIVADO);
  for (const n of FECHAM_NA_2_9_0) assert.doesNotMatch(p, new RegExp(`#${n}\\b`), `o README cita a #${n} fora do CHANGELOG`);
});

test('texto-da-2-9-0-backlog: entram os MINOR de backlog-pendente em 1 linha cada, sem repetir, e saem os que a 2.9.0 resolveu; a linha da GM-36 que o CHANGELOG corrigiu diz o mesmo que ele', () => {
  const linhas = backlogDaRaiz().split('\n').filter((x) => x.startsWith('| '));
  const novas = linhas.filter((x) => /^\| (MINOR )?GM-28 /.test(x));
  assert.equal(novas.length, 28, `${novas.length} linhas da GM-28`);
  for (const x of novas) assert.equal(x.split(' | ').length, 3, `a linha não tem as 3 colunas: ${x.slice(0, 80)}`);
  assert.doesNotMatch(novas.join('\n'), PRIVADO, 'as linhas da GM-28 citam caminho da máquina, nome de projeto ou PBI');
  for (const re of [
    /^\| GM-28 \(processo\): regra de decisão nova/,
    /^\| MINOR GM-28 \(T0b r2\): `docs\/aprendizados\/gm28-medicoes\/m3-pouso\.md:64`/, /^\| MINOR GM-28 \(T0b r2\): `docs\/aprendizados\/gm28-medicoes\/m3-pouso\.md:7`/,
    /^\| MINOR GM-28 \(T0b r2\): `docs\/aprendizados\/gm28-medicoes\/m3-pouso\.md:56-58`/, /^\| MINOR GM-28 \(T0b r2\): `docs\/aprendizados\/gm28-medicoes\/m3-pouso\.md:41`/, /^\| MINOR GM-28 \(T0b r2\): `docs\/aprendizados\/gm28-medicoes\/m3-pouso\.md:75`/,
    /^\| MINOR GM-28 \(T4\): `gates\/scripts\/entrega\.mjs:96-102`/, /^\| MINOR GM-28 \(T9 r1\): `gates\/scripts\/loop-veredito\.mjs` \(`lerCheckout`\)/, /^\| MINOR GM-28 \(T9 r1\): `gates\/scripts\/loop-veredito\.mjs` \(`relatorioConferido`\)/,
    /^\| MINOR GM-28 \(T10 r2\): `gates\/src\/metricas\.ts:231`/, /^\| MINOR GM-28 \(T10 r2\): `gates\/src\/metricas\.ts:20`/, /^\| MINOR GM-28 \(T10 r2\): `gates\/test\/metricas\.test\.ts:583`/,
    /^\| MINOR GM-28 \(T4 r3\): `gates\/scripts\/painel\.mjs:1214`/, /^\| MINOR GM-28 \(T1 r2\): `gates\/test\/mutacoes\/gm28-t1\.json`/, /^\| MINOR GM-28 \(T6b r1\): `mod\/gabarito\.mjs:1014`/, /^\| MINOR GM-28 \(T6b r2\): `mod\/gabarito\.mjs:1032`/, /^\| MINOR GM-28 \(T7 r2\): `gates\/lib\/rapidos\.mjs:113-119`/, /^\| MINOR GM-28 \(T7 r2\): `gates\/test\/mutacoes\/gm28-t7\.json`/, /^\| MINOR GM-28 \(T8 r1\): `gates\/scripts\/loop-recibo\.mjs:234`/, /^\| MINOR GM-28 \(T8 r2\): `gates\/test\/veredito-categorias\.test\.mjs:64`/, /^\| MINOR GM-28 \(T12\): `scripts\/test\/mod-test\.sh:4`/,
    /^\| MINOR GM-28 \(T7, integrar a1\): `gates\/test\/concluir-rapidos\.test\.mjs:659`/, /^\| MINOR GM-28 \(review final\): `gates\/src\/metricas\.ts:274` e `:278`/, /^\| MINOR GM-28 \(review final\): `gates\/test\/metricas\.test\.ts`: nenhum teste tem 2 reprovações da mesma task e rodada/,
    /^\| MINOR GM-28 \(review final\): `gates\/scripts\/loop\.mjs` \(`falhaDeRepositorio`\)/, /^\| MINOR GM-28 \(review final\): `gates\/scripts\/stop-loop\.mjs`/,
    /^\| MINOR GM-28 \(T11 r3\): `gates\/test\/mutacoes\/gm28-t11\.json` \(campo `teste` de `T11a13`/,
    /^\| GM-28 \(processo do CLI\): o `veredito` depois de `liberar`/,
  ]) assert.equal(novas.filter((x) => re.test(x)).length, 1, `a linha não está 1 vez no backlog: ${re}`);
  // função, não linha: a linha do `loop.mjs` anda a cada commit
  for (const x of novas.filter((y) => /`gates\/scripts\/loop\.mjs`/.test(y))) assert.doesNotMatch(x, /loop\.mjs:\d/, `linha do loop.mjs citada: ${x.slice(0, 90)}`);
  assert.equal(novas.filter((y) => /skill-gm28\.test\.mjs:381/.test(y)).length, 0, 'o item da âncora no comentário saiu: a T11 a tirou do teste');
  // os que a 2.9.0 resolveu não ficam: o limite da `retomadaValida` foi para o CHANGELOG, o `aviso_review` ganhou a ordem na referência, a `proxima` de entrega encerrada espera
  assert.ok(!novas.some((x) => /retomadaValida|AVISO_SEM_REVIEW|campo_ausente|categoria repetida|20\.943 de 20\.945/.test(x)), 'linha que a 2.9.0 resolveu segue no backlog');
  // a linha da GM-36 que o CHANGELOG corrigiu diz o mesmo que ele
  const l = linhas.find((x) => /^\| MINOR GM-36 \(final, T8 x T6\)/.test(x));
  assert.match(l, /não lista nem conta essa entrega \(se não houver outra sem aprovação, responde só `entrega_nao_inferida`/);
});

// ── GM-37 T12: o texto da [2.9.1] foi medido no produto, item por item; cada item fica preso pelo hash, e cada limite está no CHANGELOG ou em docs/backlog.md ───────
// Estes testes leem TEXTO e os NOMES de teste; só `limites-da-2-9-1-medidos-no-produto` e `encerrar-base-reescrita-recusa-e-a-saida` rodam código do produto.

const sec291 = () => secaoDoChangelog('2.9.1', '2.9.0');
const FECHAM_NA_2_9_1 = [78, 108, 112];
const readmeDa291 = () => fonte('..', '..', 'README.md').split('\n').find((x) => /^\*\*[^*]+\(2\.9\.1\)\.\*\*/.test(x));
/** A seção [2.9.0] como foi publicada: a 2.9.1 não a reescreve. */
const SHA256_DA_SECAO_2_9_0 = 'a28930d98f3ab86b0931adfab21177fdcbc20f595c6a4c17bb9f4ac141b983fe';
/** Teste ou grupo (`test`, `it` ou `describe`) com o nome exato, no arquivo, ou a constante `N` que o nomeia. */
const existeTeste291 = (nome, arquivo) => {
  const f = ['gates', 'hooks', 'mod'].map((d) => join(PLUGIN, d, 'test', arquivo)).find((x) => existsSync(x));
  assert.ok(f !== undefined, `${arquivo} não existe em gates/test, hooks/test nem mod/test`);
  const n = nome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|\\s)(?:test|it|describe)\\((?:'|\`)${n}(?::|'|\`| \\()|const N = '${n}'`, 'm').test(readFileSync(f, 'utf8'));
};
/** Os testes que o texto da [2.9.1] cita sem o formato `a` (`arquivo`) colado; os que ele cita nesse formato saem de `citados`. */
const CITADOS_SEM_ARQUIVO_2_9_1 = [
  ['worktree-antiga-fecha-e-integra', 'loop-caminho-entrega.test.mjs'], ['continuar-aponta-onde-esta-nova', 'loop-caminho-entrega.test.mjs'],
];
/**
 * O texto da [2.9.1], item por item, na ordem: `[12 primeiros do sha256 do item com os espaços normalizados, começo do item]`. Item é a linha que começa na coluna 0, com as linhas recuadas dela.
 * Mudou uma frase? Meça de novo no produto e só então troque o hash: a falha diz o item e o hash novo.
 */
const ITENS_DA_2_9_1 = {
  'Resumo': [
    ['b76093b308f3', 'Duas entregas no mesmo clone (GM-37): cada t'],
  ],
  'Muda': [
    ['2aa05e57d336', '- **A worktree da task fica na pasta da entr'],
    ['0cc39fe7a896', '- **O `abrir` recusa nome que colide, com `w'],
    ['d6be7592a119', '- **Entrega em outro checkout** (REQ-PAR-1, '],
    ['3595c2e9d3e9', '- **De qual `plano.json` cada comando lê** ('],
    ['548dd072efff', '- **O `registro` não commita na branch de ou'],
    ['0656d00bc973', '- **Os leitores acham o plano no checkout da'],
    ['b74147fe1019', '- **O Stop, o relógio, a guarda e o cartão a'],
    ['7517add314d3', '- **Aviso do plano aberto em outro checkout*'],
    ['edcf17dcab88', '- **A guarda, o doctor, o banco e o Stop con'],
    ['000bf4ac8ce8', '- **Um gate não tira a marca do outro** (REQ'],
    ['df113badb8c2', '- **O relato do gate traz a mensagem do test'],
    ['a6c4fcab110a', '- **Checagem rápida** (REQ-GAT-5): o comando'],
    ['845d03a7dd0d', '- **`/responder` e `/aprovar` com git lento*'],
    ['bf181309397f', '- **Dois avisos que faltavam**: com o git pa'],
    ['bee404f47ab5', '- **A Sombra do teto lê a worktree da entreg'],
    ['4b564ce19b5c', '- **Fumaça da versão**: `fumaca-gm37-duas-en'],
    ['2ac126872804', '- **Testes da suíte que caíam por espera cur'],
    ['822eba45ecc3', '- **Medições da entrega**: `docs/aprendizado'],
  ],
  'Para quem já usa': [
    ['46088893a66b', '- **A worktree nova fica em `.harness/worktr'],
    ['8b9e510b9318', '- **A pasta solta em `.harness/worktrees/<ta'],
    ['af143053c2a9', '- **O `abrir` passa a recusar `worktree_exis'],
    ['9f1125ca6a27', '- **Com planos diferentes em dois lugares, o'],
    ['1ee930f6e2d6', '- **O `/encerrar` recusa em 2 situações nova'],
    ['274b107e1940', '- **O `registro` não commita na branch de ou'],
    ['06679ecff119', '- **O Stop e o relógio de uma sessão em outr'],
    ['776518847404', '- **Atualize o plugin em todos os escopos em'],
  ],
  'Volta': [
    ['88deeadad370', 'A 2.9.0 lê o diário da 2.9.1: nenhum tipo e '],
    ['cdc9c6a36a3b', '- não derruba nada, mas não acha a worktree '],
    ['21b718a99ca9', '- lista o banco da worktree nova como órfão;'],
    ['9a3bce51ce05', '- com o plano da entrega só no outro checkou'],
    ['d09a8339be5f', '- abre a worktree no caminho antigo, e a tas'],
    ['3e3beba73757', '- com a marca morta e a trava de um gate viv'],
    ['a38199b3c17c', 'Antes de voltar, integre ou feche as tasks a'],
  ],
  'Limites declarados': [
    ['ee689fa35ac9', '- **O `executar` do `entrega.mjs` lê o plano'],
    ['341001ed8e3b', '- O Stop de uma sessão com a pasta numa work'],
    ['5a79beff83e4', '- A trava da marca só protege a retirada da '],
    ['dedebb60f49e', '- A corrida da marca foi medida e consertada'],
    ['6ac5227cd88b', '- O teste que interrompe a checagem rápida c'],
    ['85b79eeceb27', '- A worktree antiga em HEAD solto é dada a q'],
    ['4a58b90a833e', '- O `abrir` morto entre criar a worktree e g'],
    ['c8593acc32ac', '- No caminho dos achados do revisor, a workt'],
    ['b875fe492442', '- O painel mostra "integrando T5" para um co'],
    ['f6e5b6ce77d7', '- A 2.8.5 não foi medida: a volta de 2 versõ'],
    ['23da6d01d3bb', '- A guarda e o `/encerrar` leem o plano da r'],
    ['d6be24fe254b', '- O Stop ainda sai mudo em 2 casos de git pa'],
    ['2bf423152cc6', '- Se o git não responde ao listar as worktre'],
    ['a5e7ed93dfbf', '- Com o diário da raiz com a cadeia de hash '],
    ['fb861f670fbc', '- Nos hooks `/responder` e `/aprovar`, o lim'],
    ['87bebb29685e', '- O `for-each-ref` e o `show` do config, na '],
    ['8ddaea0213d3', '- O `mutacoes`, rodado de dentro de uma work'],
    ['bd30357c2be2', '- Um `.git` que é link simbólico direto para'],
    ['93c40c781a3e', '- O `registro` tem 3 limites, medidos: (1) e'],
    ['77025a689a34', '- O mod não acompanha a entrega cujo plano s'],
    ['f3424c3dd231', '- Não medidos nesta versão: a spec que a fil'],
    ['38e570163f6d', '- A `volta-2-9-0` precisa da tag `gabarito-m'],
    ['2211574de3bd', '- A fumaça roda os scripts do CLI e os hooks'],
  ],
  'Issues que fecham': [
    ['e4613e9cc405', '- #78: o `abrir`, o `integrar` e o `registro'],
    ['1b8f6668ffbf', '- #108: a task de mesmo nome em duas entrega'],
    ['41e4c2db458b', '- #112: uma sessão com a pasta de trabalho e'],
  ],
  'Parcial': [
    ['372bfc188807', 'Nenhuma issue entra só em parte nesta versão'],
  ],
  'Adiado': [
    ['3ab0c168be03', 'Nada disso é dado como entregue; cada item t'],
    ['d462a83d6dc9', '- Para a 2.9.2: `REQ-PLN-1` (#93, #104, #115'],
    ['f7e7049e6fdd', '- Para a 2.9.2: o agente retomado (`REQ-DNO-'],
    ['8bc4b1e22bf3', '- Sem versão marcada: rodar no `concluir` as'],
    ['e3698c50817b', '- Para a 2.9.2, com 30 vereditos com categor'],
    ['5ab642029577', '- Para a 2.9.2, depois do estudo pedido pelo'],
    ['b65cac4e7ef4', '- Para a 2.9.2, com a entrada do Stop captur'],
    ['ea7d3178bf8c', '- Para a 2.10.0, com o `REQ-PAR-2`: o restau'],
    ['6ad47436e123', '- Sem versão marcada: a regra do teste alhei'],
    ['b371e2ee3fa9', '- Para a 2.10.0, como na [2.9.0]: o `encerra'],
    ['a909904b1acf', '- Os MINOR dos reviews desta versão que não '],
  ],
};
const itensDe = (trecho) => trecho.split('\n').slice(1).filter((l) => l.trim() !== '').reduce((r, l) => {
  if (/^\s/.test(l) && r.length > 0) r[r.length - 1] += ` ${l}`; else r.push(l);
  return r;
}, []).map((x) => x.replace(/\s+/g, ' ').trim());
const hash12 = (t) => hashDoTexto('sha256').update(t).digest('hex').slice(0, 12);
/** `agora` e `medidos` são listas de `[hash, começo do texto]`: item mudado, novo, tirado, repetido ou fora de ordem cai, e a falha diz qual e o hash novo. */
const conferirItens = (agora, medidos, onde) => {
  const fora = (a, b) => a.filter(([h]) => !b.some(([x]) => x === h)).map(([h, t]) => `${h} ${t}`);
  assert.deepEqual({ mudou_ou_entrou: fora(agora, medidos), como_foi_medido: fora(medidos, agora) }, { mudou_ou_entrou: [], como_foi_medido: [] }, `${onde}: item diferente do que foi medido`);
  assert.deepEqual(agora.map(([h]) => h), medidos.map(([h]) => h), `${onde}: item repetido ou fora de ordem`);
};
/** O resumo da versão (antes da 1ª seção) conta como seção: 'Resumo'. */
const itensDaSecao = (titulo) => (titulo === 'Resumo' ? itensDe(sec291().split('\n### ')[0]) : itensDe(trechoDoChangelog(sec291(), titulo))).map((t) => [hash12(t), t.slice(0, 70)]);

test('changelog-291-frases-medidas: cada item da [2.9.1] está inteiro, como foi medido, na ordem, sem item a mais nem a menos; cada teste citado existe; as 7 seções vêm na ordem; a [2.9.0] não muda', () => {
  const sec = sec291();
  const log = readFileSync(join(RAIZ, 'CHANGELOG.md'), 'utf8');
  assert.ok(log.indexOf('## [2.9.1]') < log.indexOf('## [2.9.0]'), 'a [2.9.1] vem acima da [2.9.0]');
  assert.match(sec, /^## \[2\.9\.1\] — 2026-12-30$/m);
  assert.deepEqual(['Resumo', ...[...sec.matchAll(/^### (.+)$/gm)].map((m) => m[1])], Object.keys(ITENS_DA_2_9_1), 'seções da [2.9.1], na ordem');
  for (const [titulo, medidos] of Object.entries(ITENS_DA_2_9_1)) {
    conferirItens(itensDaSecao(titulo), medidos, `"${titulo}" da [2.9.1]`);
  }
  const refs = citados(sec);
  assert.ok(refs.length >= 45, `${refs.length} testes citados`);
  for (const [nome, arquivo] of [...refs, ...CITADOS_SEM_ARQUIVO_2_9_1]) assert.ok(existeTeste291(nome, arquivo), `o teste ${nome} não existe em ${arquivo}`);
  assert.equal(hashDoTexto('sha256').update(secaoDoChangelog('2.9.0', '2.8.5')).digest('hex'), SHA256_DA_SECAO_2_9_0, 'a seção [2.9.0] do CHANGELOG foi reescrita');
});

/** Caminho de pasta da máquina de quem mediu: não entra em documento publicado. */
const PASTA_DA_MAQUINA = /\/private\/|\/var\/folders\/|(?<![\w.])\/tmp\//;

test('changelog-291-frases-falsas: o texto da [2.9.1] e o parágrafo do README não dizem o que as revisões mediram como falso, nem nome interno de medição ou de task; os documentos novos não citam a máquina', () => {
  const sec = sec291();
  for (const [onde, txt] of [['CHANGELOG [2.9.1]', sec], ['README', readmeDa291()]]) {
    for (const re of [
      /1 s por (git|chamada)|um segundo por (git|chamada)/, // o prazo é por comando
      /plano da raiz é sempre lido|igual a hoje|rode `abrir T1`, e passa/,
      /antes valia sempre o da raiz/, // o Stop da 2.9.0 lia o do checkout da sessão
      /em dois lugares,? vale o de commit mais recente/, // com o principal na branch da entrega vale o da raiz
      /o `proxima` de quem volta/, // o aviso da volta é do concluir, do fechar e do abrir
      /não se repetiu numa sonda/, // com a base reescrita a recusa do encerrar se repete
      /nenhum desses arquivos mudou/, /caiu 2 vezes no CI/,
      /`registro`[^.]* commita só na branch da própria entrega/, // sem checkout próprio commita na main, com aviso
    ]) assert.doesNotMatch(txt, re, `${onde}: frase falsa`);
    assert.doesNotMatch(txt, /\bS-[AM]\b|\bS8\b|\b(?:review|sha|relatório) da T\d/, `${onde}: nome interno que quem lê de fora não entende`);
    assert.doesNotMatch(txt, PRIVADO, `${onde}: nome de projeto, caminho da máquina ou PBI`);
    assert.doesNotMatch(txt, PASTA_DA_MAQUINA, onde);
  }
  assert.doesNotMatch(sec.replace(/\(`volta-2-9-0`[^)]*\)/g, ''), /em todo clone|sem exceção|nunca falha/, 'frase absoluta sobre a volta');
  for (const doc of ['m5-worktrees.md', 'corrida-marca.md']) {
    const txt = fonte('..', '..', 'docs', 'aprendizados', 'gm37-medicoes', doc);
    assert.doesNotMatch(txt, PRIVADO, doc);
    assert.doesNotMatch(txt, PASTA_DA_MAQUINA, doc);
  }
});

test('changelog-291-issues-e-adiado: fecham só as #78, #108 e #112, cada uma com o teste que a reproduz; nada adiado é dado por entregue; os itens da [2.9.0] têm destino', () => {
  const sec = sec291();
  const fecha = trechoDoChangelog(sec, 'Issues que fecham');
  assert.deepEqual(numerosDe(fecha), FECHAM_NA_2_9_1, 'a 2.9.1 fecha só a #78, a #108 e a #112');
  for (const [n, teste, arquivo] of [[78, 'issue-78', 'loop-base-entrega.test.mjs'], [108, 'issue-108-na-branch', 'loop-caminho-entrega.test.mjs'], [112, 'issue-112', 'loop-base-entrega.test.mjs']]) {
    assert.ok(linhaCom(fecha, new RegExp(`^- #${n}:`), 'Issues que fecham').includes(`\`${teste}\` (\`${arquivo}\`)`), `a #${n} não cita ${teste}`);
    assert.ok(existeTeste291(teste, arquivo), `${teste} não existe`);
  }
  // nenhuma issue adiada aparece em "Issues que fecham", nem dada por fechada em outra linha; e todas as que a [2.9.0] prometia têm linha
  const adiado = trechoDoChangelog(sec, 'Adiado');
  for (const n of [93, 104, 115, 154, 109, 111, 137, 135, 209, 103, 136, 132, 99, 191, 90, 100, 107]) {
    assert.ok(!fecha.includes(`#${n}`), `a #${n} aparece em "Issues que fecham"`);
    const linhas = adiado.split('\n').filter((x) => new RegExp(`#${n}\\b`).test(x));
    assert.ok(linhas.length > 0, `a #${n} ficou sem destino em "Adiado"`);
    for (const x of linhas) assert.doesNotMatch(x, /\bfech(a|am|ada|adas|ado|ou)\b|\bresolvid|\bentreg(ue|ou)\b/i, `a linha dá por entregue a #${n}: ${x.slice(0, 100)}`);
  }
});

/** As linhas que a GM-37 escreveu em docs/backlog.md, na ordem: as dela e as da GM-28 que ela marcou como feitas na 2.9.1. Mesma forma e mesma regra de `ITENS_DA_2_9_1`. */
const LINHAS_DO_BACKLOG_2_9_1 = [
  ['0ad92b680e27', '| MINOR GM-28 (review final): `gates/scripts/loop.mjs` (`fal'],
  ['7e708b86b5cb', '| MINOR GM-28 (review final): `gates/scripts/stop-loop.mjs`:'],
  ['9b19f4fa0fbd', '| GM-37 (2.9.1, corrida da marca): a falha de `gate-restauro'],
  ['432c46d3c655', '| GM-37 (T1 c3 r2): `relogio.mjs:164` chama `donoDaMarca` se'],
  ['8e584cd320fb', '| GM-37 (T2 c2 r1, `lib/base-entrega.mjs`): falta teste do `'],
  ['2bfd18854f88', '| GM-37 (T2 r2): a guarda nega a subagent qualquer comando q'],
  ['bc3567f5b702', '| GM-37 (T5 r2): `gm37-t5.json` T5bd sai `nao_provada` no `m'],
  ['b48ce1e74d90', '| GM-37 (T7 c3 r1, `stop-loop.mjs:104`): tirar o `trim` do `'],
  ['fc8a99c51735', '| GM-37 (T9 c2 r2): `comando-dono.mjs:453` a mutação RV11 sa'],
  ['68aa37df9a12', '| GM-37 (T10 c3 r2 e c4 r1): `gate-task.mjs:706`, nome de te'],
  ['89c8746c0f0a', '| GM-37 (T11 r1): `concluir-rapidos.test.mjs`, `rapido-teto-'],
  ['38ec570d1732', '| GM-37 (T16 r1): `encerrar-acerto.test.mjs` (`prova-gh-trav'],
  ['78a37725a902', '| GM-37 (T0c r1, `docs/aprendizados/gm37-medicoes/m8-quedas-'],
  ['3036ae6369da', '| GM-37 (T14 r1, só teste): `_loop-cli-helpers.mjs`, `acharW'],
  ['a3363388c3f1', '| GM-37 (T15 c2 r1, `loop-aprendizado.mjs`, `registro`): a b'],
  ['e7ee93374397', '| GM-37 (T9 c2 r2, `comando-dono.mjs`, `secundariosPorArquiv'],
  ['e35e663c552a', '| GM-37 (T7, medição M7): a ponte e o `loopAtivo` do mod não'],
  ['cdcf71c764a6', '| GM-37 (T13 c3 r2): `guarda.ts:235`, `plano.json` FIFO em o'],
  ['7565523c604e', '| GM-37 (T6 r1): `loop-cli-5.test.mjs:1497` (a cena de recus'],
  ['81cdf65cb6af', '| GM-37 (T8 r2): ler o config de `origin` 1 vez em `lerMundo'],
  ['fb0387629905', '| GM-37 (T9 c2 r1): `for-each-ref` e `show` do config na pro'],
  ['2be7d8dbab82', '| GM-37 (T17 r1): `gm37-t17.json` T17b com o `para` que comm'],
  ['7f42ab125e11', '| GM-37 (limpeza de mutações): 73 mutações têm `de` que não '],
  ['d9be18723368', '| GM-37 (guarda parada no stdin, prioridade alta): a guarda '],
  ['86e6309bc568', '| GM-37 (CI Linux, teste dos sinais): `concluir-rapidos.test'],
  ['fbce3b3448e8', '| GM-37 (testes que caíram no integrar): `dois-assumir-um-ga'],
  ['abd40550988e', '| GM-37 (2.9.2): o Stop gravou `loop.parar` `sem_progresso` '],
  ['569559e8673a', '| GM-37 (T0c, M8): `m8-quedas-sob-carga.md` e as 3 quedas qu'],
  ['5fa2680ad55f', '| GM-37 (higiene de testes da 2.9.0): 12 entradas de `gm28-t'],
  ['c8b99223119b', '| GM-37 (caminho do deploy, prioridade alta): `entrega.mjs`,'],
  ['72c4b0b459d8', '| GM-37 (review final, MINOR 2): `gates/lib/restauro.mjs`, `'],
  ['06dc0e4e5d88', '| GM-37 (review final, MINOR 3): `gates/test/fumaca-gm37.tes'],
  ['4ffcf555d09c', '| GM-37 (review final, MINOR 4): `gates/test/fumaca-gm37.tes'],
  ['a89a65cda101', '| GM-37 (review final, MINOR 5): `gates/scripts/loop.mjs`, `'],
];
const ehLinhaDaGm37 = (x) => /^\| GM-37 /.test(x) || /^\| MINOR GM-28 .*\*\*Feito (?:em parte )?na 2\.9\.1\*\*/.test(x);

test('changelog-291-backlog: o que o texto público não diz está em docs/backlog.md, cada linha inteira, como foi escrita, na ordem, sem linha a mais nem a menos; a linha da corrida da marca saiu', () => {
  const linhas = backlogDaRaiz().split('\n').filter((x) => x.startsWith('| '));
  assert.ok(!linhas.some((x) => /^\| Flaky GM-32 \(suíte final\): gate-restauro\.test\.mjs:1009 corrida-marca-morta-simultanea-so-um-mede/.test(x)), 'a linha da corrida da marca segue como instável');
  const novas = linhas.filter(ehLinhaDaGm37).map((x) => x.replace(/\s+/g, ' ').trim());
  conferirItens(novas.map((x) => [hash12(x), x.slice(0, 70)]), LINHAS_DO_BACKLOG_2_9_1, 'docs/backlog.md');
  for (const x of novas) assert.equal(x.split(' | ').length, 3, `a linha não tem as 3 colunas: ${x.slice(0, 80)}`);
  assert.doesNotMatch(novas.join('\n'), PRIVADO, 'as linhas da GM-37 citam caminho da máquina, nome de projeto ou PBI');
});

test('texto-da-2-9-1-readme: o README diz a 2.9.1 em 1 parágrafo, depois do da 2.9.0, com o que fecha, e aponta o CHANGELOG [2.9.1]', () => {
  const readme = fonte('..', '..', 'README.md');
  const p = readmeDa291();
  assert.ok(p !== undefined, 'o README não tem o parágrafo da 2.9.1');
  assert.equal(readme.split('\n').filter((x) => /\(2\.9\.1\)\.\*\*/.test(x)).length, 1, 'o parágrafo da 2.9.1 está 1 vez');
  assert.ok(readme.indexOf(p) > readme.indexOf('(2.9.0).**'), 'o parágrafo da 2.9.1 vem depois do da 2.9.0');
  assert.equal(hash12(p.replace(/\s+/g, ' ').trim()), '3481b9607f99', 'o parágrafo da 2.9.1 no README mudou: meça a frase e troque o hash');
  assert.ok(p.includes('Fecha a #78, a #108 e a #112;') && p.endsWith('`CHANGELOG.md` [2.9.1].'));
});

test('limites-da-2-9-1-medidos-no-produto: os 2 efeitos do corte do prefixo dos achados em worktree antiga com id de forma de entrega, e o painel que narra "integrando" para o gate rodado dentro dela', async () => {
  const { achadosDeReview, progressoMedido } = await import('../dist/loop.js');
  const { integrandoDe } = await import('../dist/painel-equipe.js');
  const raiz = '/r';
  const dois = achadosDeReview('BLOCKER /r/.harness/worktrees/GM-2/src/a.ts:10 um\nMAJOR /r/.harness/worktrees/GM-2/test/a.ts:10 dois', raiz);
  assert.deepEqual(dois.map((a) => [a.arquivo, a.linha]), [['a.ts', 10], ['a.ts', 10]], 'os dois arquivos viram a.ts');
  const antigo = progressoMedido('BLOCKER /r/.harness/worktrees/GM-2/src/a.ts:10 um', 'BLOCKER /r/.harness/worktrees/GM-2/test/a.ts:10 dois', raiz);
  assert.deepEqual([antigo.progresso, antigo.motivo], [false, 'o achado a.ts:10 reapareceu do ciclo anterior (a.ts:10)']);
  const novo = progressoMedido('BLOCKER /r/.harness/worktrees/GM-2/T1/src/a.ts:10 um', 'BLOCKER /r/.harness/worktrees/GM-2/T1/test/a.ts:10 dois', raiz);
  assert.equal(novo.progresso, true, 'no caminho da entrega os dois arquivos seguem diferentes');
  for (const comando of ['cd /r/.harness/worktrees/GM-2/T5 && node gate-task.mjs --x', 'cd /r/.harness/worktrees/T5 && node gate-task.mjs --x']) assert.deepEqual(integrandoDe([{ comando, texto: '' }]), ['T5'], comando);
});

/**
 * O `/encerrar` pelo hook real, com a base reescrita depois do merge (a PR saiu da base, o conteúdo dela não), o plano da entrega na raiz e um 2º checkout dela.
 * `na_base`: o commit do merge continua na base (o controle). Devolve o que o caso muda e `encerrar()`, com a resposta e quantas entregas ficaram encerradas.
 */
function cenaDoEncerrar({ naBase = false } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'encerrar-291-')));
  const raiz = join(base, 'raiz');
  const dir = join(raiz, '.harness', 'entregas', 'GM-20');
  const g = (...a) => {
    const r = spawnSync('git', ['-c', 'user.name=F', '-c', 'user.email=f@example.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd: raiz, encoding: 'utf8', env: ENV_GIT });
    assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const grava = (onde, id) => { mkdirSync(join(onde, '.harness', 'entregas', id), { recursive: true }); writeFileSync(join(onde, '.harness', 'entregas', id, 'plano.json'), JSON.stringify(planoCli([{ id: 'T1', deps: [], arquivos: ['src/comum.ts'] }], id))); };
  const commita = (msg) => { g('add', '-A'); g('commit', '-q', '-m', msg); return g('rev-parse', 'HEAD'); };
  mkdirSync(raiz);
  spawnSync('git', ['init', '-q', '--bare', '-b', 'main', join(base, 'origin.git')], { env: ENV_GIT });
  g('init', '-q', '-b', 'main');
  writeFileSync(join(raiz, 'harness.config.json'), JSON.stringify({ entrega: { politica: 'sob_demanda', base: 'main' } }));
  grava(raiz, 'GM-20');
  commita('base');
  g('remote', 'add', 'origin', join(base, 'origin.git')); g('push', '-q', 'origin', 'main'); g('remote', 'set-head', 'origin', 'main');
  for (const id of ['GM-20', 'GM-21']) g('worktree', 'add', '-q', '-b', `enabler/${id}-b`, join(base, id));
  mkdirSync(join(raiz, 'src'));
  writeFileSync(join(raiz, 'src', 'comum.ts'), 'comum\n');
  let oid = commita('squash da PR');
  if (!naBase) { const daPr = oid; g('reset', '-q', '--hard', 'HEAD^'); mkdirSync(join(raiz, 'src'), { recursive: true }); writeFileSync(join(raiz, 'src', 'comum.ts'), 'comum\n'); commita('release'); oid = daPr; }
  g('push', '-q', '-f', 'origin', 'main');
  const pr = { number: 10, state: 'MERGED', mergedAt: new Date().toISOString().replace(/\.\d+Z$/, 'Z'), baseRefName: 'main', mergeCommit: { oid }, changedFiles: 1, files: [{ path: 'src/comum.ts', additions: 1, deletions: 0 }], commits: [{ oid: 'a'.repeat(40) }] };
  mkdirSync(join(base, 'bin'));
  writeFileSync(join(base, 'bin', 'gh'), `#!/bin/sh\ncat <<'FIM'\n${JSON.stringify(pr)}\nFIM\n`, { mode: 0o755 });
  const encerrar = () => {
    const env = { ...ENV_GIT, PATH: `${join(base, 'bin')}:${process.env.PATH}` };
    delete env.CLAUDE_PROJECT_DIR;
    const entrada = { session_id: 'S-dono', cwd: raiz, hook_event_name: 'UserPromptExpansion', command_name: 'gabarito-mestre:encerrar', command_args: 'GM-20 10', command_source: 'plugin' };
    const r = spawnSync(process.execPath, [join(PLUGIN, 'gates', 'scripts', 'comando-dono.mjs')], { cwd: raiz, encoding: 'utf8', input: JSON.stringify(entrada), env });
    assert.equal(r.status, 0, r.stderr);
    const j = JSON.parse(r.stdout);
    return { recusa: j.decision === 'block' ? j.reason : null, dito: j.systemMessage ?? '', gravados: diario.ler(dir).filter((e) => e.tipo === 'entrega.encerrada').length };
  };
  return { raiz, dir, g, grava, outro: join(base, 'GM-21'), registro: join(raiz, '.git', 'worktrees'), encerrar };
}

test('encerrar-base-reescrita-recusa-e-a-saida: base reescrita e sobra em .git/worktrees, ou plano de outro checkout que cita o mesmo arquivo ou não se lê ⇒ pr_sem_a_entrega e nada gravado; a saída que o CHANGELOG diz encerra; com o commit na base, ou com diário, não recusa', () => {
  const passou = (r, rotulo) => { assert.equal(r.recusa, null, rotulo); assert.equal(r.gravados, 1, rotulo); };
  const recusou = (r, causa, rotulo) => { assert.match(r.recusa ?? r.dito, /pr_sem_a_entrega/, rotulo); assert.match(r.recusa, causa, rotulo); assert.equal(r.gravados, 0, rotulo); };
  const sobras = { '.DS_Store': (p) => writeFileSync(p, 'x'), velha: (p) => mkdirSync(p) };
  passou(cenaDoEncerrar().encerrar(), 'base reescrita, sem sobra: o conteúdo prova');
  for (const [nome, cria] of Object.entries(sobras)) {
    const c = cenaDoEncerrar();
    cria(join(c.registro, nome));
    recusou(c.encerrar(), new RegExp(`plano de \\.git/worktrees/${nome.replace('.', '\\.')} ilegível: só o plano\\.json prova`), nome);
    c.g('worktree', 'prune');
    assert.deepEqual(readdirSync(c.registro).sort(), ['GM-20', 'GM-21'], 'o prune só apaga a sobra');
    passou(c.encerrar(), `${nome}, depois do prune`);
  }
  // o plano da outra entrega, que só existe no checkout dela
  const comum = cenaDoEncerrar();
  comum.grava(comum.outro, 'GM-21');
  recusou(comum.encerrar(), /só arquivo comum a outro plano: src\/comum\.ts/, 'arquivo comum');
  comum.g('worktree', 'remove', '--force', comum.outro);
  passou(comum.encerrar(), 'sem o outro checkout');
  const torto = cenaDoEncerrar();
  torto.grava(torto.outro, 'GM-21');
  writeFileSync(join(torto.outro, '.harness', 'entregas', 'GM-21', 'plano.json'), '{ torto');
  recusou(torto.encerrar(), /plano de GM-21 ilegível/, 'plano que não se lê');
  // os controles: a sobra só pesa com a base reescrita e sem diário
  const naBase = cenaDoEncerrar({ naBase: true });
  sobras['.DS_Store'](join(naBase.registro, '.DS_Store'));
  passou(naBase.encerrar(), 'commit na base');
  const comDiario = cenaDoEncerrar();
  sobras['.DS_Store'](join(comDiario.registro, '.DS_Store'));
  const ev = diario.append(comDiario.dir, 'loop', { ts: new Date().toISOString(), autor: 't', sessao: 'loop', agente: 'orquestrador', tipo: 'task.iniciada', dados: { task: 'T1', papel: 'implementador' } });
  assert.equal(ev.gravado, 'evento', JSON.stringify(ev));
  passou(comDiario.encerrar(), 'entrega com diário: sem a prova da PR');
});
