// GM-28 T10 (REQ-MET-1): `loop.mjs metricas [--entrega <ID>] [--json]` pelo CLI real (processo filho), contra repositórios descartáveis em TMPDIR fora do checkout.
// O núcleo está em `metricas.test.ts`; aqui o que só o comando prova: a leitura dos arquivos, a raiz (worktree e subpasta), o `--json`, a lista de todas as entregas, o "não sei" sem vazar nome de arquivo e a leitura só leitura.
// Lê o `dist` e o script (o gate de mutação troca `dist/metricas.js` e `scripts/loop-metricas.mjs`, nunca o `src`).
// MUTAÇÕES PRESCRITAS: `test/mutacoes/gm28-t10.json` (as do CLI, sobre `scripts/loop-metricas.mjs`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { entregasDe, metricas } from '../scripts/loop-metricas.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));
const LOOP = join(AQUI, '..', 'scripts', 'loop.mjs');
const BASE = Date.parse('2026-12-01T10:00:00.000Z');
const iso = (min) => new Date(BASE + Math.round(min * 60_000)).toISOString();
const H = 3600;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const SEGREDOS = /pessoa@|exemplo\.com|sessao-secreta|"autor"|"sessao"|orquestrador/;

const raizes = [];
/** Um repositório git descartável (a raiz principal, com `.harness/entregas`), com 1 commit para a worktree poder nascer. */
function repo() {
  const raiz = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'gm28-t10-cli-'));
  raizes.push(raiz);
  const g = (...a) => { const r = spawnSync('git', ['-C', raiz, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); };
  g('init', '-q');
  writeFileSync(join(raiz, 'a.txt'), 'a\n');
  g('add', 'a.txt');
  g('commit', '-q', '-m', 'raiz');
  return { raiz, g };
}
process.on('exit', () => { for (const r of raizes) rmSync(r, { recursive: true, force: true }); });

/** Grava `events.<sessao>.jsonl` com a cadeia de hash do diário (a leitura estrita do CLI a confere). */
function gravar(raiz, entrega, sessao, eventos, { arquivo = `events.${sessao}.jsonl` } = {}) {
  const dir = join(raiz, '.harness', 'entregas', entrega);
  mkdirSync(dir, { recursive: true });
  let anterior = null;
  const linhas = eventos.map((e, i) => {
    const linha = JSON.stringify({ seq: i + 1, ts: iso(e.min), autor: 'pessoa@exemplo.com', sessao, agente: 'orquestrador', tipo: e.tipo, dados: e.dados ?? {}, hash_anterior: anterior === null ? null : sha(anterior) });
    anterior = linha;
    return linha;
  });
  writeFileSync(join(dir, arquivo), `${linhas.join('\n')}\n`);
}
const ev = (min, tipo, dados) => ({ min, tipo, dados });
/** A cena 1 do plano: 40 min de agente e 3 h no teto até o `liberar` do dono. */
const CENA_TETO = [
  ev(0, 'task.iniciada', { task: 'T1', papel: 'implementador' }), ev(10, 'task.concluida', { task: 'T1' }),
  ev(10, 'task.iniciada', { task: 'T1', papel: 'revisor' }), ev(20, 'review.veredito', { task: 'T1', veredito: 'REPROVADO', rodada: 1, blocker: 1, major: 0 }),
  ev(20, 'task.iniciada', { task: 'T1', papel: 'correcao' }), ev(30, 'task.concluida', { task: 'T1' }),
  ev(30, 'task.iniciada', { task: 'T1', papel: 'revisor' }), ev(40, 'review.veredito', { task: 'T1', veredito: 'REPROVADO', rodada: 2, blocker: 1, major: 0 }),
  ev(220, 'task.reaberta', { task: 'T1', origem: 'dono' }),
];
const SESSAO = 'sessao-secreta-42';

function cli(args, cwd, { semSessao = false } = {}) {
  const env = { ...process.env, CLAUDE_CODE_SESSION_ID: 'S1' };
  if (semSessao) delete env.CLAUDE_CODE_SESSION_ID;
  for (const k of Object.keys(env)) if (/^GIT_/.test(k) || k === 'GABARITO_VAGA' || k === 'GABARITO_VAGA_TOKEN') delete env[k];
  const r = spawnSync(process.execPath, [LOOP, ...args], { cwd, encoding: 'utf8', env });
  let j = null;
  try { j = JSON.parse(r.stdout); } catch { /* o teste diz o que veio */ }
  return { rc: r.status, j, out: r.stdout, err: r.stderr };
}

/** O conteúdo de tudo sob `raiz` fora de `.git`: nome, tipo, tamanho e sha dos bytes. */
function foto(raiz) {
  const saida = [];
  const anda = (dir) => {
    for (const nome of readdirSync(dir).sort()) {
      if (dir === raiz && nome === '.git') continue;
      const p = join(dir, nome);
      const st = statSync(p);
      if (st.isDirectory()) { saida.push(`d ${p}`); anda(p); } else saida.push(`f ${p} ${st.size} ${sha(readFileSync(p))}`);
    }
  };
  anda(raiz);
  return saida;
}

test('metricas-cli: pelo loop.mjs real, numa entrega, com e sem --json; sem --json traz também o texto para o dono ler', () => {
  const { raiz } = repo();
  gravar(raiz, 'GM-1', SESSAO, CENA_TETO);
  gravar(raiz, 'GM-2', SESSAO, CENA_TETO); // outra entrega com diário: `--entrega GM-1` não a traz
  const sem = cli(['metricas', '--entrega', 'GM-1'], raiz);
  assert.equal(sem.rc, 0, sem.out + sem.err);
  assert.equal(sem.j.ok, true);
  assert.equal(sem.j.entregas.length, 1);
  const m = sem.j.entregas[0];
  assert.equal(m.entrega, 'GM-1');
  assert.equal(m.sei, true);
  assert.equal(m.com_agente_s, 40 * 60);
  assert.equal(m.parado_por_causa.teto, 3 * H);
  assert.equal(m.parado_por_causa.dono, 0);
  assert.equal(m.esperou_o_dono_s, 3 * H);
  assert.match(sem.j.texto, /^GM-1$/m);
  assert.match(sem.j.texto, /teto: 3 h/);
  assert.match(sem.j.texto, /esperou o dono: 3 h/);
  const com = cli(['metricas', '--entrega', 'GM-1', '--json'], raiz);
  assert.equal(com.rc, 0, com.out + com.err);
  assert.equal(com.j.ok, true);
  assert.equal(Object.hasOwn(com.j, 'texto'), false, '--json: só os dados');
  assert.deepEqual(com.j.entregas, sem.j.entregas, 'os mesmos dados nas duas formas');
  // a flag --json vale em qualquer posição
  const antes = cli(['metricas', '--json', '--entrega', 'GM-1'], raiz);
  assert.deepEqual(antes.j.entregas, sem.j.entregas);
  assert.equal(Object.hasOwn(antes.j, 'texto'), false);
  // sem a variável da sessão (CI, shell comum) a resposta é a mesma
  const ci = cli(['metricas', '--entrega', 'GM-1', '--json'], raiz, { semSessao: true });
  assert.deepEqual(ci.j.entregas, sem.j.entregas);
});

test('metricas-cli-todas: sem --entrega mede toda entrega com diário, em ordem; fica de fora `_sem-id`, pasta de outro nome e entrega sem diário', () => {
  const { raiz } = repo();
  gravar(raiz, 'GM-2', SESSAO, [ev(0, 'task.iniciada', { task: 'T1', papel: 'implementador' }), ev(10, 'task.concluida', { task: 'T1' })]);
  gravar(raiz, 'GM-1', SESSAO, CENA_TETO);
  gravar(raiz, '_sem-id', SESSAO, CENA_TETO);
  gravar(raiz, 'gm-3', SESSAO, CENA_TETO);
  gravar(raiz, 'GM-4.x', SESSAO, CENA_TETO);
  mkdirSync(join(raiz, '.harness', 'entregas', 'GM-5'), { recursive: true });
  writeFileSync(join(raiz, '.harness', 'entregas', 'GM-5', 'plano.json'), '{}');
  writeFileSync(join(raiz, '.harness', 'entregas', 'GM-6'), 'um arquivo com nome de entrega');
  const r = cli(['metricas', '--json'], raiz);
  assert.equal(r.rc, 0, r.out + r.err);
  assert.deepEqual(r.j.entregas.map((m) => m.entrega), ['GM-1', 'GM-2']);
  assert.equal(r.j.entregas[1].com_agente_s, 10 * 60);
  const t = cli(['metricas'], raiz);
  assert.match(t.j.texto, /^GM-1$[\s\S]*^GM-2$/m);
  // nenhuma entrega com diário: lista vazia, rc 0, texto que diz isso
  const vazio = repo();
  mkdirSync(join(vazio.raiz, '.harness', 'entregas'), { recursive: true });
  const v = cli(['metricas'], vazio.raiz);
  assert.deepEqual([v.rc, v.j.entregas, v.j.texto], [0, [], 'nenhuma entrega com diário']);
  const semPasta = cli(['metricas', '--json'], repo().raiz);
  assert.deepEqual([semPasta.rc, semPasta.j.entregas], [0, []], 'nem a pasta das entregas existe');
});

test('metricas-cli-entrega-ausente: --entrega de entrega sem diário recusa (rc 1), e o ID fora da forma é uso (rc 2); nada é lido do que não é entrega', () => {
  const { raiz } = repo();
  gravar(raiz, 'GM-1', SESSAO, CENA_TETO);
  gravar(raiz, '_sem-id', SESSAO, CENA_TETO);
  const ausente = cli(['metricas', '--entrega', 'GM-9'], raiz);
  assert.deepEqual([ausente.rc, ausente.j.ok, ausente.j.erro], [1, false, 'entrega_sem_diario'], ausente.out);
  assert.doesNotMatch(ausente.out, SEGREDOS);
  // GM-5 com pasta e sem diário é o mesmo caso
  mkdirSync(join(raiz, '.harness', 'entregas', 'GM-5'), { recursive: true });
  assert.equal(cli(['metricas', '--entrega', 'GM-5'], raiz).j.erro, 'entrega_sem_diario');
  for (const id of ['gm-1', '_sem-id', 'GM-1/../GM-1', '../..', 'GM-', 'GM-1 ', '']) {
    const r = cli(['metricas', '--entrega', id], raiz);
    assert.deepEqual([r.rc, r.j?.erro], [1, 'entrega_invalida'], `id ${JSON.stringify(id)}: ${r.out}`);
  }
});

test('metricas-modulo-entrega-invalida: o módulo, chamado sem o despacho, também recusa o ID que viraria caminho, antes de ler a raiz', async () => {
  class Falha extends Error { constructor(erro, mensagem, extra, rc) { super(mensagem); this.erro = erro; this.extra = extra; this.rc = rc; } }
  let lidas = 0;
  const deps = { Falha, raizDe: () => { lidas++; return '/nao/existe'; }, lerDiarioEstrito: () => { lidas++; return []; } };
  for (const id of ['../..', 'gm-1', '_sem-id', 'GM-1/../GM-2', 'GM-', 42, true, null, '', ['GM-1'], { toString: () => 'GM-1' }]) {
    await assert.rejects(() => metricas(deps, [], { entrega: id }), (e) => e instanceof Falha && e.erro === 'entrega_invalida', `id ${JSON.stringify(id)}`);
  }
  assert.equal(lidas, 0, 'nenhuma leitura antes da recusa');
  // o ID válido segue para a leitura (a pasta não existe: sem diário)
  await assert.rejects(() => metricas(deps, [], { entrega: 'GM-1' }), (e) => e instanceof Falha && e.erro === 'entrega_sem_diario');
  assert.equal(lidas, 1);
});

test('metricas-modulo-erro-que-nao-e-diario: falha de leitura que não é `diario_ilegivel` segue para o despacho; só o diário ilegível vira "não sei"', async () => {
  class Falha extends Error { constructor(erro, mensagem, extra, rc) { super(mensagem); this.erro = erro; this.extra = extra; this.rc = rc; } }
  const raiz = repo().raiz;
  gravar(raiz, 'GM-1', SESSAO, CENA_TETO);
  const com = (lerDiarioEstrito) => ({ Falha, raizDe: () => raiz, lerDiarioEstrito });
  const ilegivel = await metricas(com(() => { throw new Falha('diario_ilegivel', 'x', {}, 1); }), [], { entrega: 'GM-1', json: true });
  assert.deepEqual([ilegivel.entregas[0].sei, ilegivel.entregas[0].motivo], [false, 'diário ilegível']);
  await assert.rejects(() => metricas(com(() => { throw new Falha('outra', 'x', {}, 1); }), [], { entrega: 'GM-1' }), (e) => e instanceof Falha && e.erro === 'outra');
  await assert.rejects(() => metricas(com(() => { throw new Error('inesperado'); }), [], { entrega: 'GM-1' }), (e) => e.message === 'inesperado');
  // um erro que só tem o nome `diario_ilegivel` mas não é a `Falha` do CLI também segue (não é leitura estrita que falhou)
  await assert.rejects(() => metricas(com(() => { throw Object.assign(new Error('de outro lugar'), { erro: 'diario_ilegivel' }); }), [], { entrega: 'GM-1' }), (e) => e.message === 'de outro lugar');
});

test('metricas-cli-ordem-das-entregas: a lista sai em ordem de nome, qualquer que seja a ordem em que o sistema de arquivos lista (no Linux não é a do nome); só nome na forma e com diário', () => {
  const tem = (n) => n !== 'GM-5';
  assert.deepEqual(entregasDe(['GM-2', 'GM-10', 'GM-1', 'GM-5', '_sem-id', 'gm-3', 'GM-4.x', 'AB-7', 'GM-'], tem), ['AB-7', 'GM-1', 'GM-10', 'GM-2']);
  assert.deepEqual(entregasDe(['GM-1'], () => false), [], 'sem diário');
  assert.deepEqual(entregasDe([], () => true), []);
  const chamados = [];
  entregasDe(['GM-1', 'x'], (n) => { chamados.push(n); return true; });
  assert.deepEqual(chamados, ['GM-1'], 'o nome fora da forma nem chega a procurar diário');
});

test('metricas-nao-sei: diário ilegível ou fora de ordem ⇒ "não sei" em todo campo, rc 0, sem citar o arquivo nem a sessão; a entrega ao lado segue medida', () => {
  const { raiz } = repo();
  gravar(raiz, 'GM-1', SESSAO, CENA_TETO);
  // GM-2: linha que não é JSON
  gravar(raiz, 'GM-2', SESSAO, CENA_TETO);
  writeFileSync(join(raiz, '.harness', 'entregas', 'GM-2', `events.${SESSAO}.jsonl`), 'isto não é json\n');
  // GM-3: lida, mas fora de ordem (o seq volta na sessão)
  gravar(raiz, 'GM-3', SESSAO, CENA_TETO);
  const arq = join(raiz, '.harness', 'entregas', 'GM-3', `events.${SESSAO}.jsonl`);
  const linhas = readFileSync(arq, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const gravarLinhas = (objs) => { let ant = null; writeFileSync(arq, `${objs.map((o) => { const l = JSON.stringify({ ...o, hash_anterior: ant === null ? null : sha(ant) }); ant = l; return l; }).join('\n')}\n`); };
  gravarLinhas([linhas[1], linhas[0], ...linhas.slice(2)]);
  const naoSei = (m, motivo) => {
    assert.equal(m.sei, false);
    assert.match(m.motivo, motivo);
    // tirados `entrega`, `motivo`, `sei` e todo campo `null`, sobram só as chaves das listas: nenhum número, nem 0
    const sobra = JSON.stringify(m).replace(/"entrega":"[^"]*"|"motivo":"[^"]*"|"sei":false|"[^"]+":null/g, '');
    assert.match(sobra, /^[{},"a-z_:]*$/, 'sobrou valor que não é null');
    assert.doesNotMatch(sobra, /\d|:[^"{]/);
  };
  for (const args of [['metricas', '--json'], ['metricas']]) {
    const r = cli(args, raiz);
    assert.equal(r.rc, 0, r.out + r.err);
    const [a, b, c] = r.j.entregas;
    assert.equal(a.sei, true);
    assert.equal(a.parado_por_causa.teto, 3 * H);
    naoSei(b, /ilegível/);
    naoSei(c, /fora de ordem/);
    assert.doesNotMatch(r.out, SEGREDOS, 'nem o nome do arquivo (events.<sessão>.jsonl) nem a sessão');
    assert.doesNotMatch(r.out, /events\.|\.jsonl/);
  }
  const so = cli(['metricas', '--entrega', 'GM-2'], raiz);
  assert.deepEqual([so.rc, so.j.ok, so.j.entregas[0].sei], [0, true, false]);
  assert.match(so.j.texto, /^GM-2: não sei \(diário ilegível\)$/m);
  // cadeia de hash quebrada e arquivo que não é regular também são "não sei"
  gravar(raiz, 'GM-4', SESSAO, CENA_TETO);
  const ruim = join(raiz, '.harness', 'entregas', 'GM-4', `events.${SESSAO}.jsonl`);
  const l4 = readFileSync(ruim, 'utf8').trim().split('\n');
  l4[2] = l4[2].replace(/"hash_anterior":"[0-9a-f]+"/, `"hash_anterior":"${'0'.repeat(64)}"`);
  writeFileSync(ruim, `${l4.join('\n')}\n`);
  naoSei(cli(['metricas', '--entrega', 'GM-4', '--json'], raiz).j.entregas[0], /ilegível/);
  mkdirSync(join(raiz, '.harness', 'entregas', 'GM-7'), { recursive: true });
  mkdirSync(join(raiz, '.harness', 'entregas', 'GM-7', 'events.pasta.jsonl'));
  naoSei(cli(['metricas', '--entrega', 'GM-7', '--json'], raiz).j.entregas[0], /ilegível/);
});

test('metricas-sem-repetir: o mesmo evento em 2 arquivos (o diário de 2 clones) conta 1 vez, pelo CLI', () => {
  const { raiz } = repo();
  gravar(raiz, 'GM-1', SESSAO, CENA_TETO);
  const unico = cli(['metricas', '--entrega', 'GM-1', '--json'], raiz).j.entregas[0];
  cpSync(join(raiz, '.harness', 'entregas', 'GM-1', `events.${SESSAO}.jsonl`), join(raiz, '.harness', 'entregas', 'GM-1', 'events.clone-2.jsonl'));
  const r = cli(['metricas', '--entrega', 'GM-1', '--json'], raiz);
  assert.equal(r.rc, 0, r.out + r.err);
  assert.equal(unico.sei, true);
  assert.deepEqual(r.j.entregas[0], unico);
});

test('metricas-so-leitura: o diário e a pasta da entrega ficam iguais em bytes depois do comando, em toda forma (entrega, todas, --json, não sei)', () => {
  const { raiz } = repo();
  gravar(raiz, 'GM-1', SESSAO, CENA_TETO);
  gravar(raiz, 'GM-2', SESSAO, CENA_TETO);
  writeFileSync(join(raiz, '.harness', 'entregas', 'GM-2', `events.${SESSAO}.jsonl`), 'isto não é json\n');
  writeFileSync(join(raiz, '.harness', 'entregas', 'GM-1', 'plano.json'), JSON.stringify({ entrega: 'GM-1', tasks: [{ id: 'T1', deps: [], arquivos: ['a.txt'] }] }));
  const antes = foto(raiz);
  for (const args of [['metricas'], ['metricas', '--json'], ['metricas', '--entrega', 'GM-1'], ['metricas', '--entrega', 'GM-1', '--json'], ['metricas', '--entrega', 'GM-2'], ['metricas', '--entrega', 'GM-9'], ['metricas', '--entrega', 'x']]) {
    cli(args, raiz);
    assert.deepEqual(foto(raiz), antes, `depois de ${args.join(' ')}`);
  }
});

test('metricas-sem-pessoa: a saída do comando não traz autor, e-mail nem sessão, em nenhuma forma', () => {
  const { raiz } = repo();
  gravar(raiz, 'GM-1', SESSAO, [...CENA_TETO, ev(230, 'duvida.aberta', { texto: 'qual regra vale?', categoria: 'regra_negocio', opcoes: ['a', 'b'] })]);
  gravar(raiz, 'GM-2', SESSAO, CENA_TETO);
  writeFileSync(join(raiz, '.harness', 'entregas', 'GM-2', `events.${SESSAO}.jsonl`), 'lixo\n');
  for (const args of [['metricas'], ['metricas', '--json'], ['metricas', '--entrega', 'GM-1'], ['metricas', '--entrega', 'GM-1', '--json'], ['metricas', '--entrega', 'GM-2', '--json']]) {
    const r = cli(args, raiz);
    assert.equal(r.rc, 0, `${args.join(' ')}: ${r.out}${r.err}`);
    assert.doesNotMatch(r.out, SEGREDOS, args.join(' '));
    assert.doesNotMatch(r.err, SEGREDOS, args.join(' '));
    for (const m of r.j.entregas) assert.deepEqual(Object.keys(m).sort(), ['aprovada_a_integrada', 'com_agente_s', 'entrega', 'esperou_o_dono_s', 'fora_do_limite', 'motivo', 'parado_por_causa', 'parado_s', 'reprovacoes', 'rodadas', 'sei'], args.join(' '));
  }
});

test('metricas-cli-raiz: de uma worktree e de uma subpasta o comando lê o diário da raiz principal (a mesma resposta da raiz)', () => {
  const { raiz, g } = repo();
  gravar(raiz, 'GM-1', SESSAO, CENA_TETO);
  const daRaiz = cli(['metricas', '--entrega', 'GM-1', '--json'], raiz).j.entregas[0];
  assert.equal(daRaiz.sei, true);
  const wt = join(raiz, '.harness', 'worktrees', 'T1');
  g('worktree', 'add', '-q', '-b', 'wt-t1', wt);
  // a worktree tem o próprio .harness (vazio): ler dela daria "sem diário"; a resposta tem de ser a da raiz principal
  mkdirSync(join(wt, '.harness', 'entregas'), { recursive: true });
  const daWt = cli(['metricas', '--entrega', 'GM-1', '--json'], wt);
  assert.deepEqual([daWt.rc, daWt.j.entregas?.[0]], [0, daRaiz], daWt.out + daWt.err);
  const todasDaWt = cli(['metricas', '--json'], wt);
  assert.deepEqual(todasDaWt.j.entregas.map((m) => m.entrega), ['GM-1']);
  const sub = join(raiz, '.harness');
  const daSub = cli(['metricas', '--entrega', 'GM-1', '--json'], sub);
  assert.deepEqual(daSub.j.entregas?.[0], daRaiz, daSub.out + daSub.err);
  // fora de repositório: recusa com o erro do CLI, sem ler nada
  const fora = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'gm28-t10-fora-'));
  raizes.push(fora);
  const f = cli(['metricas'], fora);
  assert.deepEqual([f.rc, f.j.ok, f.j.erro], [1, false, 'fora_de_repo'], f.out);
});

test('metricas-cli-uso: o despacho recusa posicional e flag fora da lista (rc 2) antes de ler qualquer coisa', () => {
  const { raiz } = repo();
  gravar(raiz, 'GM-1', SESSAO, CENA_TETO);
  for (const args of [['metricas', 'GM-1'], ['metricas', '--foo', 'x'], ['metricas', '--json', '--json'], ['metricas', '--entrega', 'GM-1', '--entrega', 'GM-1']]) {
    const r = cli(args, raiz);
    assert.deepEqual([r.rc, r.j?.erro], [2, 'uso'], `${args.join(' ')}: ${r.out}`);
  }
});
