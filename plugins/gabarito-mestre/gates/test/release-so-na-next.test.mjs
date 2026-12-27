/**
 * GM-36 T8 (REQ-DNO-4, #150): o "merge da release para main" não some do painel quando a PR da branch entrou só em `next` (base da entrega em `main`).
 * Cenas do spike (3h, 3i) pelos scripts reais: `painel-medir.mjs` (gh falso, nenhuma rede) e `painel.mjs estado` (processo filho), repositório descartável em TMPDIR.
 *
 * Casos: release-so-na-next · release-na-base-some · release-encerrada-pelo-dono · release-fato-antigo · release-publicada-igual · release-perguntas.
 * Correção r1 (review): release-na-base-sem-encerrar (base next e develop, PR na própria base antes da última integração: o `medir` não encerra, a trilha decide) ·
 * release-base-declarada (`baseDaTrilha`; repo de `master` sem `entrega.base` como na 2.8.4) · release-pr-de-outra-entrega · release-ligada-por-resposta · release-aviso-do-titulo.
 * Mutações (gates/test/mutacoes/gm36-t8.json): T8a PR em next publica · T8b a encerrada do dono não vence · T8c base next com PR em main deixa de publicar ·
 * T8d o aviso some · T8e fato sem base deixa de publicar.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as diario from '../dist/diario.js';
import { entregaPublicada } from '../dist/guarda.js';
import { prForaDaBaseDaEntrega, trilhaDe } from '../dist/trilha.js';
import { medir } from '../scripts/painel-medir.mjs';
import { baseDaTrilha } from '../scripts/painel.mjs';
import { fecharPendenciasNoDiario } from './_adaptador-helpers.mjs';

const G = join(dirname(fileURLToPath(import.meta.url)), '..');
const PAINEL = join(G, 'scripts', 'painel.mjs');
const ID = 'GM-50';
const T0 = Date.now() - 6 * 3600e3;

const git = (d, ...a) => execFileSync('git', ['-C', d, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const amb = () => { const e = { ...process.env }; for (const k of Object.keys(e)) if (/^(GABARITO_|CLAUDE|NODE_TEST)/.test(k)) delete e[k]; return e; };
const sha = (m) => execFileSync('shasum', ['-a', '256', join(m.repo, m.spec)], { encoding: 'utf8' }).slice(0, 64);

/** Repositório descartável com origin, a branch da entrega e `harness.config.json` com a base da entrega. */
function montar({ base = 'main', aprovada = true, tronco = 'main', declara = true } = {}) {
  const raiz = realpathSync(mkdtempSync(join(tmpdir(), 'rsn-')));
  const repo = join(raiz, 'repo'); mkdirSync(repo);
  git(repo, 'init', '-q', '-b', tronco); git(repo, 'config', 'user.email', 't@t.test'); git(repo, 'config', 'user.name', 't'); git(repo, 'config', 'commit.gpgsign', 'false');
  mkdirSync(join(repo, 'docs/superpowers/specs'), { recursive: true });
  const spec = `docs/superpowers/specs/2026-01-01-${ID}.md`;
  writeFileSync(join(repo, spec), `# Spec ${ID}\n\nPBI: ${ID}\n\n## A\n`);
  writeFileSync(join(repo, 'harness.config.json'), JSON.stringify({ fluxo: { idPadrao: 'GM-\\d+' }, entrega: declara ? { politica: 'sob_demanda', base } : { politica: 'sob_demanda' } }));
  git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'i');
  const bare = join(raiz, 'o.git'); mkdirSync(bare); git(bare, 'init', '-q', '--bare', '-b', tronco);
  git(repo, 'remote', 'add', 'origin', bare); git(repo, 'push', '-q', 'origin', tronco); git(repo, 'remote', 'set-head', 'origin', tronco);
  if (declara && base !== tronco) { git(repo, 'branch', base); git(repo, 'push', '-q', 'origin', base); }
  git(repo, 'checkout', '-qb', `feat/${ID}-x`);
  const dir = join(repo, '.harness/entregas', ID); mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'plano.json'), JSON.stringify({ entrega: ID, spec, tasks: [{ id: 'T1', titulo: 'um', deps: [], arquivos: ['a'] }, { id: 'T2', titulo: 'dois', deps: ['T1'], arquivos: ['b'] }] }));
  const m = { repo, dir, spec, n: 0 };
  if (aprovada) ev(m, 'spec.aprovada', { spec, sha256: sha(m) });
  return m;
}
function ev(m, tipo, dados, { sessao = 'loop' } = {}) {
  m.n++;
  const r = diario.append(m.dir, sessao, { ts: new Date(T0 + m.n * 60e3).toISOString(), autor: 't@t.test', sessao, agente: 'orquestrador', tipo, dados });
  if (!r.ok || r.gravado !== 'evento') throw new Error(`${tipo}: ${JSON.stringify(r)}`);
}
const integrar = (m, t) => {
  ev(m, 'task.iniciada', { task: t, papel: 'implementador' }); ev(m, 'task.concluida', { task: t, sha: 'a'.repeat(40) });
  ev(m, 'review.veredito', { task: t, veredito: 'APROVADO', rodada: 1, blocker: 0, major: 0 }); ev(m, 'task.integrada', { task: t, sha: 'b'.repeat(40) });
};
const fechar = (m) => {
  fecharPendenciasNoDiario(m.dir, JSON.parse(readFileSync(join(m.dir, 'plano.json'), 'utf8')));
  writeFileSync(join(m.dir, 'registro.md'), 'r\n'); git(m.repo, 'add', '-f', `.harness/entregas/${ID}/registro.md`); git(m.repo, 'commit', '-qm', 'registro');
};
const pronta = (o) => { const m = montar(o); integrar(m, 'T1'); integrar(m, 'T2'); fechar(m); return m; };
const duvida = (m) => spawnSync(process.execPath, [join(G, 'scripts', 'loop.mjs'), 'anotar', '--tipo', 'duvida', '--texto', 'a T1 espera o evento X?', '--opcao', 'sim', '--opcao', 'nao', '--categoria', 'custo', '--task', 'T1'], { cwd: m.repo, encoding: 'utf8', env: amb(), timeout: 60000 });

/** `gh` falso: as PRs que o GitHub teria. */
function medirCom(m, prs) {
  const rodar = (bin, a, o) => {
    if (bin !== 'gh') { const r = spawnSync(bin, a, { cwd: o?.cwd ?? m.repo, encoding: 'utf8' }); return { status: r.status, stdout: r.stdout, stderr: r.stderr }; }
    if (a[0] === 'release') return { status: 0, stdout: '[]', stderr: '' };
    if (a[1] === 'view') return { status: 0, stdout: JSON.stringify(prs.find((p) => String(p.number) === a[2])), stderr: '' };
    const h = a.find((x) => x.startsWith('--head='));
    const l = h ? prs.filter((p) => p.headRefName === h.slice(7)) : prs.filter((p) => p.baseRefName === a[a.indexOf('--base') + 1] && p.state === 'MERGED' && p.title.includes(ID));
    return { status: 0, stdout: JSON.stringify(l), stderr: '' };
  };
  return medir(m.repo, { agentes: { session_id: 'sess1', agentes: [] }, rodar, agora: () => Date.now() });
}
const pr = (o = {}) => ({ number: 7, state: 'MERGED', baseRefName: 'main', headRefName: `feat/${ID}-x`, title: `feat(${ID}): x`, mergedAt: new Date().toISOString(), mergeCommit: { oid: 'c'.repeat(40) }, isDraft: false, ...o });

/** `painel.mjs estado` real (processo filho). */
function painel(m) {
  const r = spawnSync(process.execPath, [PAINEL, 'estado'], { cwd: m.repo, encoding: 'utf8', env: amb(), timeout: 60000 });
  const j = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.equal(j.ok, true, r.stdout + r.stderr);
  const e = j.estado;
  return {
    pergunta: e.pergunta ? e.pergunta.id : null, depende: e.depende.map((d) => d.motivo), entregue: e.entregue?.id ?? null, id: e.id,
    avisos: j.avisos.filter((a) => /PR #|entrou em/.test(a)),
  };
}
const MERGE = 'merge da release para main';

test('release-so-na-next: base main, tudo integrado e registrado, PR da branch mesclada em next ⇒ o item segue, a entrega segue identificada e sai 1 aviso com o comando', () => {
  const m = pronta();
  const r = medirCom(m, [pr({ baseRefName: 'next' })]);
  assert.ok(r.gravados.includes('pr'), JSON.stringify(r));
  assert.ok(!r.gravados.includes('entrega.encerrada'), 'a PR em next não encerra a entrega');
  const p = painel(m);
  assert.ok(p.depende.includes(MERGE), JSON.stringify(p));
  assert.equal(p.id, ID);
  assert.equal(p.entregue, null);
  assert.equal(p.avisos.length, 1, JSON.stringify(p.avisos));
  assert.match(p.avisos[0], /PR #7 .*entrou em next.*falta main/);
  assert.match(p.avisos[0], new RegExp(`/gabarito-mestre:encerrar ${ID} <PR do merge>`));
  assert.ok(p.avisos[0].length <= 300);
  // a mesma leitura, pela trilha pura: a entrega segue identificada (a fase PR não se cumpre)
  const t = trilhaDe({ branch: `feat/${ID}-x`, idPadrao: 'GM-\\d+', specs: [], plano: { tasks: ['T1', 'T2'] }, ledger: true, gh: 'ok', ultimas: [], baseEntrega: 'main' }, diarioPuro('next', 'main'));
  assert.equal(t.identificada, true);
  assert.equal(t.marcas[5], '●');
  // o filtro é só da PR MERGEADA: a PR aberta em next não é tirada da conta (com ela, a fase PR não se cumpre mesmo com outra PR mergeada em main)
  const aberta = diarioDe([{ numero: 7, estado: 'mergeado', base: 'main' }, { numero: 8, estado: 'aberto', base: 'next' }]);
  assert.equal(trilhaDe(fatos('main'), aberta).identificada, true);
});

test('release-so-na-next: o aviso (prForaDaBaseDaEntrega) fala da maior PR fora da base, e cala com outra PR que publica, com PR aberta não, sem base ou encerrada', () => {
  const fora = (prs, base = 'main', extra = []) => prForaDaBaseDaEntrega([...diarioDe(prs), ...extra], ID, 'GM-\\d+', base);
  assert.deepEqual(fora([{ numero: 7, estado: 'mergeado', base: 'next' }]), { pr: 7, base: 'next' });
  assert.deepEqual(fora([{ numero: 7, estado: 'mergeado', base: 'next' }, { numero: 9, estado: 'mergeado', base: 'staging' }, { numero: 8, estado: 'mergeado', base: 'next' }]), { pr: 9, base: 'staging' });
  // outra PR (maior) mergeada na base cumpre a fase PR: nada a avisar
  assert.equal(fora([{ numero: 7, estado: 'mergeado', base: 'next' }, { numero: 8, estado: 'mergeado', base: 'main' }]), null);
  // outra PR aberta (maior) mantém a fase PR por cumprir: o aviso segue
  assert.deepEqual(fora([{ numero: 7, estado: 'mergeado', base: 'next' }, { numero: 8, estado: 'aberto', base: 'main' }]), { pr: 7, base: 'next' });
  // a última medição do mesmo PR manda: se agora ele sai da conta por outro motivo (casado só pelo título), não há aviso do que já não conta
  assert.equal(fora([{ numero: 7, estado: 'mergeado', base: 'next' }, { numero: 7, estado: 'mergeado', base: 'next', via: 'titulo' }]), null);
  // PR aberta de número menor que o da mergeada em main: a fase PR segue por cumprir (a regra de `trilhaDe`), o aviso também
  assert.deepEqual(fora([{ numero: 6, estado: 'mergeado', base: 'next' }, { numero: 7, estado: 'aberto', base: 'main' }, { numero: 8, estado: 'mergeado', base: 'main' }]), { pr: 6, base: 'next' });
  // na base da entrega, em main ou sem base: nenhum aviso
  assert.equal(fora([{ numero: 7, estado: 'mergeado', base: 'main' }]), null);
  assert.equal(fora([{ numero: 7, estado: 'mergeado', base: 'next' }], 'next'), null);
  assert.equal(fora([{ numero: 7, estado: 'mergeado' }]), null);
  assert.equal(fora([{ numero: 7, estado: 'mergeado', base: '' }]), null);
  assert.equal(fora([{ numero: 7, estado: 'aberto', base: 'next' }]), null);
  // sem a base da entrega, nenhum aviso (a regra de antes)
  assert.equal(prForaDaBaseDaEntrega(diarioDe([{ numero: 7, estado: 'mergeado', base: 'next' }]), ID, 'GM-\\d+', undefined), null);
  assert.equal(fora([{ numero: 7, estado: 'mergeado', base: 'next' }], ''), null);
  // `entrega.encerrada` vigente: nenhum aviso
  const enc = { seq: 99, ts: new Date(T0 + 7200e3).toISOString(), autor: 't', sessao: 'loop', agente: 'orquestrador', tipo: 'entrega.encerrada', dados: { entrega: ID, pr: 9, via: 'dono', mergeado_em: new Date(T0 + 7200e3).toISOString() }, hash_anterior: null };
  assert.equal(fora([{ numero: 7, estado: 'mergeado', base: 'next' }], 'main', [enc]), null);
  // reabertura: a PR mergeada antes dela já não conta, nem como "fora da base"
  const reab = { seq: 98, ts: new Date(T0 + 3 * 3600e3).toISOString(), autor: 't', sessao: 'loop', agente: 'orquestrador', tipo: 'entrega.reaberta', dados: { entrega: ID, em: new Date(T0 + 3 * 3600e3).toISOString() }, hash_anterior: null };
  assert.equal(fora([{ numero: 7, estado: 'mergeado', base: 'next' }], 'main', [reab]), null);
});

test('release-so-na-next: com o plano aberto o painel não soma o aviso da base (o de plano aberto já fala)', () => {
  const m = montar();
  integrar(m, 'T1');
  medirCom(m, [pr({ baseRefName: 'next' })]);
  const p = painel(m);
  assert.equal(p.avisos.length, 1, JSON.stringify(p.avisos));
  assert.match(p.avisos[0], /mergeado não encerra a GM-50: tasks abertas T2/);
  assert.doesNotMatch(p.avisos[0], /entrou em/);
});

/** Diário puro (sem disco) com as 2 tasks integradas e os fatos de PR de `prs` (`{numero, estado, base}`; `base` ausente = fato antigo). */
function diarioDe(prs, extra = {}) {
  const evs = [];
  let n = 0;
  const add = (tipo, dados) => { n++; evs.push({ seq: n, ts: new Date(T0 + n * 60e3).toISOString(), autor: 't', sessao: 'loop', agente: 'orquestrador', tipo, dados, hash_anterior: null }); };
  for (const t of ['T1', 'T2']) { add('task.iniciada', { task: t, papel: 'implementador' }); add('task.concluida', { task: t, sha: 'a'.repeat(40) }); add('review.veredito', { task: t, veredito: 'APROVADO', rodada: 1, blocker: 0, major: 0 }); add('task.integrada', { task: t, sha: 'b'.repeat(40) }); }
  for (const p of prs) add('fato.medido', { chave: 'pr', fonte: 'gh', valor: { branch: `feat/${ID}-x`, via: 'head', mergeado_em: new Date(T0 + 3600e3).toISOString(), ...extra, ...p } });
  return evs;
}
const diarioPuro = (baseDoPr, _rotulo, extra = {}) => diarioDe([{ numero: 7, estado: 'mergeado', ...(baseDoPr === undefined ? {} : { base: baseDoPr }) }], extra);
const fatos = (baseEntrega) => ({ branch: `feat/${ID}-x`, idPadrao: 'GM-\\d+', specs: [], plano: { tasks: ['T1', 'T2'] }, ledger: true, gh: 'ok', ultimas: [], ...(baseEntrega === undefined ? {} : { baseEntrega }) });

test('release-na-base-some: a PR na base da entrega, ou em main, publica como hoje', () => {
  // base main, PR em main ⇒ some (o medir grava entrega.encerrada)
  let m = pronta();
  const r = medirCom(m, [pr()]);
  assert.ok(r.gravados.includes('entrega.encerrada'), JSON.stringify(r));
  let p = painel(m);
  assert.ok(!p.depende.includes(MERGE), JSON.stringify(p));
  assert.equal(p.entregue, ID);
  assert.deepEqual(p.avisos, []);
  // base next, PR em next ⇒ some
  m = pronta({ base: 'next' });
  medirCom(m, [pr({ baseRefName: 'next' })]);
  p = painel(m);
  assert.ok(!p.depende.includes(MERGE), JSON.stringify(p));
  assert.deepEqual(p.avisos, []);
  // base next, PR direto em main ⇒ some, como hoje (a trilha, no limite exato)
  const t = trilhaDe(fatos('next'), diarioPuro('main'));
  assert.equal(t.identificada, false, 'PR em main com base next publica');
  assert.equal(trilhaDe(fatos('next'), diarioPuro('next')).identificada, false, 'PR na base publica');
  assert.equal(trilhaDe(fatos('main'), diarioPuro('main')).identificada, false);
  // o valor que não é nenhum dos dois não publica: base main, PR em next; base next, PR em outra
  assert.equal(trilhaDe(fatos('main'), diarioPuro('next')).identificada, true);
  assert.equal(trilhaDe(fatos('next'), diarioPuro('outra')).identificada, true);
  // o aviso do painel de base next com PR em main: nenhum
  m = pronta({ base: 'next' });
  medirCom(m, [pr({ baseRefName: 'main' })]);
  assert.deepEqual(painel(m).avisos, []);
});

test('release-encerrada-pelo-dono: PR em next e depois entrega.encerrada via dono ⇒ entregue, sem item e sem aviso', () => {
  const m = pronta();
  medirCom(m, [pr({ baseRefName: 'next' })]);
  assert.ok(painel(m).depende.includes(MERGE));
  ev(m, 'entrega.encerrada', { entrega: ID, pr: 9, via: 'dono', mergeado_em: new Date().toISOString() });
  const p = painel(m);
  assert.equal(p.entregue, ID);
  assert.ok(!p.depende.includes(MERGE), JSON.stringify(p));
  assert.deepEqual(p.avisos, []);
  // pela trilha pura: com `entrega.encerrada` vigente a PR em next conta e a entrega deixa de ser identificada
  const base = diarioPuro('next');
  const enc = { seq: 99, ts: new Date(T0 + 7200e3).toISOString(), autor: 't', sessao: 'loop', agente: 'orquestrador', tipo: 'entrega.encerrada', dados: { entrega: ID, pr: 9, via: 'dono', mergeado_em: new Date(T0 + 7200e3).toISOString() }, hash_anterior: null };
  assert.equal(trilhaDe(fatos('main'), base).identificada, true);
  assert.equal(trilhaDe(fatos('main'), [...base, enc]).identificada, false);
});

test('release-fato-antigo: fato de PR sem base ⇒ como hoje; trilhaDe sem baseEntrega ⇒ a mesma saída com PR em qualquer base', () => {
  assert.equal(trilhaDe(fatos('main'), diarioPuro(undefined)).identificada, false, 'sem base no fato: publica como hoje');
  assert.equal(trilhaDe(fatos('main'), diarioPuro('')).identificada, false, 'base vazia no fato não é base conhecida');
  for (const b of ['next', 'main', 'outra', undefined]) {
    const sem = trilhaDe(fatos(undefined), diarioPuro(b));
    assert.equal(sem.identificada, false, `sem baseEntrega, PR em ${b}`);
    assert.deepEqual(trilhaDe({ ...fatos(undefined), baseEntrega: undefined }, diarioPuro(b)), sem);
    assert.deepEqual(trilhaDe({ ...fatos(undefined), baseEntrega: '' }, diarioPuro(b)), sem, 'baseEntrega vazia não filtra');
  }
  // o painel real com o fato sem base no diário
  const m = pronta();
  ev(m, 'fato.medido', { chave: 'pr', fonte: 'gh', valor: { numero: 7, estado: 'mergeado', branch: `feat/${ID}-x`, via: 'head', mergeado_em: new Date().toISOString() } }, { sessao: 's1' });
  const p = painel(m);
  assert.ok(!p.depende.includes(MERGE), JSON.stringify(p));
  assert.deepEqual(p.avisos, []);
});

test('release-publicada-igual: entregaPublicada responde o mesmo da base nas 4 cenas (a guarda e o relógio não mudam)', () => {
  const cenas = [
    ['base main, PR em next', 'main', 'next'],
    ['base main, PR em main', 'main', 'main'],
    ['base next, PR em next', 'next', 'next'],
    ['base next, PR em main', 'next', 'main'],
  ];
  for (const [nome, base, doPr] of cenas) {
    const m = pronta({ base });
    ev(m, 'fato.medido', { chave: 'pr', fonte: 'gh', valor: { numero: 7, estado: 'mergeado', branch: `feat/${ID}-x`, base: doPr, via: 'head', mergeado_em: new Date().toISOString() } }, { sessao: 's1' });
    assert.equal(entregaPublicada(m.repo, ID, null), true, nome);
  }
  // PR aberta nunca publica
  const m = pronta();
  ev(m, 'fato.medido', { chave: 'pr', fonte: 'gh', valor: { numero: 7, estado: 'aberto', branch: `feat/${ID}-x`, base: 'next', via: 'head' } }, { sessao: 's1' });
  assert.equal(entregaPublicada(m.repo, ID, null), false);
});

test('release-perguntas: na cena 3i a dúvida e a spec por aprovar continuam no painel com a entrega identificada', () => {
  const m = montar({ aprovada: false });
  duvida(m); integrar(m, 'T1'); integrar(m, 'T2'); fechar(m);
  const antes = painel(m);
  assert.ok(antes.pergunta !== null);
  medirCom(m, [pr({ baseRefName: 'next' })]);
  const p = painel(m);
  assert.equal(p.id, ID);
  assert.equal(p.pergunta, antes.pergunta);
  assert.ok(p.depende.includes('spec aguardando aprovação'), JSON.stringify(p));
  assert.ok(p.depende.includes(MERGE), JSON.stringify(p));
  assert.equal(p.avisos.length, 1, JSON.stringify(p.avisos));
});

/** `mergedAt` 1 h antes do 1º evento do diário: o `medir` não encerra (a PR é anterior à última integração), a decisão é só da trilha e do aviso. */
const ANTES = () => new Date(T0 - 3600e3).toISOString();
const itensDaRelease = (p) => p.depende.filter((d) => /merge da release/.test(d));

test('release-na-base-sem-encerrar: base next e develop, PR na própria base antes da última integração (sem entrega.encerrada) ⇒ nem item nem aviso (a base da config chega à trilha e ao aviso)', () => {
  for (const base of ['next', 'develop']) {
    const m = pronta({ base });
    const r = medirCom(m, [pr({ baseRefName: base, mergedAt: ANTES() })]);
    assert.ok(r.gravados.includes('pr'), `${base}: ${JSON.stringify(r)}`);
    assert.ok(!r.gravados.includes('entrega.encerrada'), `${base}: o medir não encerra`);
    const p = painel(m);
    assert.deepEqual(itensDaRelease(p), [], `${base}: ${JSON.stringify(p)}`);
    assert.deepEqual(p.avisos, [], base);
    // o controle: a PR numa base que não é a da entrega nem main mantém o item (com a base declarada na config) e soma 1 aviso
    const o = pronta({ base });
    medirCom(o, [pr({ baseRefName: 'staging', mergedAt: ANTES() })]);
    const q = painel(o);
    assert.deepEqual(itensDaRelease(q), [`merge da release para ${base}`], `${base}: ${JSON.stringify(q)}`);
    assert.equal(q.avisos.length, 1, JSON.stringify(q.avisos));
    assert.match(q.avisos[0], new RegExp(`entrou em staging, falta ${base}`));
  }
});

test('release-base-declarada: repo de master sem entrega.base ⇒ a PR em master (ou em next) some como na 2.8.4, sem item nem aviso; baseDaTrilha só devolve a base declarada', () => {
  for (const doPr of ['master', 'next']) {
    const m = pronta({ tronco: 'master', declara: false });
    const r = medirCom(m, [pr({ baseRefName: doPr, mergedAt: ANTES() })]);
    assert.ok(r.gravados.includes('pr') && !r.gravados.includes('entrega.encerrada'), JSON.stringify(r));
    const p = painel(m);
    assert.deepEqual(itensDaRelease(p), [], `PR em ${doPr}: ${JSON.stringify(p)}`);
    assert.deepEqual(p.avisos, [], doPr);
    assert.equal(baseDaTrilha(m.repo), undefined, 'sem declaração a base é suposta: não vai à trilha');
  }
  // repo de main sem entrega.base: a mesma regra (main é suposição, não declaração)
  assert.equal(baseDaTrilha(montar({ declara: false }).repo), undefined);
  // declarada: a base vai à trilha (main também)
  assert.equal(baseDaTrilha(montar({ base: 'next' }).repo), 'next');
  assert.equal(baseDaTrilha(montar({ base: 'main' }).repo), 'main');
  assert.equal(baseDaTrilha(montar({ base: 'master', tronco: 'master' }).repo), 'master');
});

test('release-base-declarada: a origem e o HEAD, cada uma sozinha, declaram; a inválida e a ausente não; a origem vence o HEAD', () => {
  const grava = (m, entrega, empurrar) => {
    writeFileSync(join(m.repo, 'harness.config.json'), JSON.stringify({ fluxo: { idPadrao: 'GM-\\d+' }, entrega }));
    git(m.repo, 'add', 'harness.config.json'); git(m.repo, 'commit', '-qm', 'cfg');
    if (empurrar) git(m.repo, 'push', '-q', 'origin', 'HEAD:main');
  };
  // só no HEAD (a origem sem a base): vale a do HEAD
  let m = montar({ declara: false });
  grava(m, { politica: 'sob_demanda', base: 'next' }, false);
  assert.equal(baseDaTrilha(m.repo), 'next', 'só o HEAD declara');
  // só na origem (o HEAD sem a base): vale a da origem
  m = montar({ base: 'next' });
  grava(m, { politica: 'sob_demanda' }, false);
  assert.equal(baseDaTrilha(m.repo), 'next', 'só a origem declara');
  // as duas, diferentes: a da origem
  m = montar({ base: 'next' });
  grava(m, { politica: 'sob_demanda', base: 'develop' }, false);
  assert.equal(baseDaTrilha(m.repo), 'next');
  // declarada inválida (na origem e no HEAD): nome de branch inválido cai em main por suposição ⇒ não declarada
  m = montar({ declara: false });
  grava(m, { politica: 'sob_demanda', base: 'a b' }, true);
  assert.equal(baseDaTrilha(m.repo), undefined, 'inválida na origem');
  m = montar({ declara: false });
  grava(m, { politica: 'sob_demanda', base: 'a b' }, false);
  assert.equal(baseDaTrilha(m.repo), undefined, 'inválida no HEAD');
  // fora de repo ou sem config: nunca lança
  assert.equal(baseDaTrilha(realpathSync(mkdtempSync(join(tmpdir(), 'rsn-')))), undefined);
});

test('release-pr-de-outra-entrega: a PR de head de outra entrega, mergeada em next, não vira aviso desta (o descarte por head vem antes do filtro da base)', () => {
  const fora = (p) => prForaDaBaseDaEntrega(diarioDe([p]), ID, 'GM-\\d+', 'main');
  assert.equal(fora({ numero: 3, estado: 'mergeado', base: 'next', branch: 'feat/GM-51-y' }), null);
  assert.equal(fora({ numero: 3, estado: 'mergeado', base: 'next', branch: 'feat/GM-51-y', via: 'head' }), null);
  // o controle: a mesma PR com o head desta entrega avisa; sem branch no fato (fato antigo) também
  assert.deepEqual(fora({ numero: 3, estado: 'mergeado', base: 'next', branch: `feat/${ID}-y` }), { pr: 3, base: 'next' });
  assert.deepEqual(fora({ numero: 3, estado: 'mergeado', base: 'next', branch: '' }), { pr: 3, base: 'next' });
  // e a trilha: a PR de outra entrega em next não é "vista" por esta (nem como PR que cumpre, nem como "fora")
  assert.equal(trilhaDe(fatos('main'), diarioDe([{ numero: 3, estado: 'mergeado', base: 'next', branch: 'feat/GM-51-y' }])).identificada, true);
});

test('release-ligada-por-resposta: a entrega ligada pela resposta (b) numa branch sem o ID, com a PR só em next, não vira "não consegui conferir" (a PR filtrada conta como vista)', () => {
  const quando = (n) => new Date(T0 + n * 60e3).toISOString();
  const lig = [
    { seq: 100, ts: quando(100), autor: 't', sessao: 'sess-b', agente: 'orquestrador', tipo: 'fato.medido', dados: { chave: 'branch', fonte: 'git', valor: { nome: 'main' } }, hash_anterior: null },
    { seq: 101, ts: quando(101), autor: 't', sessao: 'sess-b', agente: 'orquestrador', tipo: 'dono.resposta', dados: { pergunta: 'sess-b:100', opcao: 1, rotulo: ID }, hash_anterior: null },
  ];
  const f = (baseEntrega) => ({ ...fatos(baseEntrega), branch: 'main', sessao: 'sess-b' });
  const doNext = [...diarioDe([{ numero: 7, estado: 'mergeado', base: 'next' }]), ...lig];
  const t = trilhaDe(f('main'), doNext);
  assert.equal(t.identificada, true);
  assert.equal(t.entrega, ID);
  assert.notEqual(t.marcas[5], '?', JSON.stringify(t));
  assert.equal(t.motivos[5], null, JSON.stringify(t.motivos));
  assert.equal(t.marcas[5], '●', 'a PR em next não cumpre a fase PR (segue a fase atual)');
  // sem baseEntrega (a regra de antes): a PR conta e a fase PR se cumpre
  assert.equal(trilhaDe(f(undefined), doNext).marcas[5], '✓');
  // controle: sem PR nenhuma, a fonte sem o que conferir segue "não consegui conferir"
  const semPr = trilhaDe(f('main'), [...diarioDe([]), ...lig]);
  assert.equal(semPr.marcas[5], '?', JSON.stringify(semPr));
});

test('release-aviso-do-titulo: PR 7 só em next e virada 9 em main achada pelo título ⇒ 1 aviso só, o do título (o "entrou em next" cala quando o do título já avisa)', () => {
  const m = pronta();
  const mergeado_em = new Date().toISOString();
  ev(m, 'fato.medido', { chave: 'pr', fonte: 'gh', valor: { numero: 7, estado: 'mergeado', branch: `feat/${ID}-x`, base: 'next', via: 'head', mergeado_em } }, { sessao: 's1' });
  // sem a virada: o aviso da base fala (o controle de que o cenário avisa)
  assert.equal(painel(m).avisos.length, 1);
  assert.match(painel(m).avisos[0], /entrou em next, falta main/);
  ev(m, 'fato.medido', { chave: 'pr', fonte: 'gh', valor: { numero: 9, estado: 'mergeado', branch: 'release/x', base: 'main', via: 'titulo', mergeado_em } }, { sessao: 's1' });
  const p = painel(m);
  assert.equal(p.avisos.length, 1, JSON.stringify(p.avisos));
  assert.match(p.avisos[0], new RegExp(`PR #9 da entrega ${ID} casado só pelo título`));
  assert.match(p.avisos[0], new RegExp(`/gabarito-mestre:encerrar ${ID} 9`));
  assert.doesNotMatch(p.avisos[0], /entrou em/);
});
