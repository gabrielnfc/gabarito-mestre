/**
 * GM-36 T7 (REQ-DNO-4, #150): o hook `responder` lê o mesmo mundo que o painel e acha a pergunta que o painel mostra.
 * Cenas 4a a 4k do spike (.claude-tmp/gm36/itens) pelos scripts reais (hook e `painel.mjs estado` em processo filho), repositório descartável em TMPDIR.
 *
 * Casos: responder-de-outra-branch · responder-idpadrao-da-origem · responder-specs-do-checkout · responder-diario-alheio-ruim · responder-2-achadas-recusa ·
 * responder-respondida-nao-procura-fora · responder-fora-conta-as-respondidas · responder-fora-pula-encerrada · responder-vaga-nao-busca-fora ·
 * responder-fora-so-duvida · responder-fora-so-o-botao · responder-fora-opcao-fora · responder-painel-mesma-leitura · responder-com-pr-na-next.
 * Mutações: gates/test/mutacoes/gm36-t7.json (T7a a T7j do plano e as das cláusulas que a T7 escreveu).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, realpathSync, statSync, symlinkSync, existsSync, chmodSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as diario from '../dist/diario.js';
import * as V from '../dist/vaga.js';
import { decidir } from '../scripts/responder.mjs';

const G = join(dirname(fileURLToPath(import.meta.url)), '..');
const HOOK = join(G, 'scripts', 'responder.mjs');
const PAINEL = join(G, 'scripts', 'painel.mjs');
const COMANDO = 'gabarito-mestre:responder';
const T0 = Date.now() - 6 * 3600e3;

const git = (d, ...a) => execFileSync('git', ['-C', d, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
/** O ambiente sem nada do harness: o hook e o painel leem só o repositório. */
const limpo = (extra = {}) => { const e = { ...process.env }; for (const k of Object.keys(e)) if (/^(GABARITO_|CLAUDE|NODE_TEST)/.test(k)) delete e[k]; return { ...e, ...extra }; };

/** Repositório descartável: origin com `harness.config.json` (a fonte do `idPadrao`), 1 spec da entrega GM-50 e a branch `feat/<id>-x`. */
function montar({ id = 'GM-50', cfgOrigin = { fluxo: { idPadrao: '^[A-Z]+-\\d+$' }, entrega: { politica: 'sob_demanda', base: 'main' } }, branch } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'rl-')));
  const repo = join(base, 'repo');
  mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.email', 't@t.test'); git(repo, 'config', 'user.name', 't'); git(repo, 'config', 'commit.gpgsign', 'false');
  mkdirSync(join(repo, 'docs/superpowers/specs'), { recursive: true });
  writeFileSync(join(repo, `docs/superpowers/specs/2026-01-01-${id}.md`), `# Spec ${id}\n\nPBI: ${id}\n\n## A\n`);
  writeFileSync(join(repo, 'harness.config.json'), JSON.stringify(cfgOrigin));
  git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'i');
  const bare = join(base, 'o.git');
  mkdirSync(bare);
  git(bare, 'init', '-q', '--bare', '-b', 'main');
  git(repo, 'remote', 'add', 'origin', bare); git(repo, 'push', '-q', 'origin', 'main'); git(repo, 'remote', 'set-head', 'origin', 'main');
  git(repo, 'checkout', '-qb', branch ?? `feat/${id}-x`);
  const m = {
    base, repo, n: 0,
    pasta: (entrega) => join(repo, '.harness', 'entregas', entrega),
    /** `semear(entrega, [[tipo, dados], …], sessao)`: grava pelo núcleo, com `ts` crescente em todo o repositório. */
    semear(entrega, lista, sessao = 'loop', agente = 'orquestrador') {
      for (const [tipo, dados] of lista) {
        m.n++;
        const r = diario.append(m.pasta(entrega), sessao, { ts: new Date(T0 + m.n * 60e3).toISOString(), autor: 't@t.test', sessao, agente, tipo, dados });
        assert.ok(r.ok && r.gravado === 'evento', JSON.stringify(r));
      }
    },
    eventos: (entrega) => diario.ler(m.pasta(entrega)),
    respostas: (entrega) => m.eventos(entrega).filter((e) => e.tipo === 'dono.resposta'),
    worktree(nome, ramo) { const d = join(base, nome); git(repo, 'worktree', 'add', '-q', '-b', ramo, d, 'main'); return d; },
    /** bytes de todos os diários, para provar "nada gravado". */
    bytes() {
      const out = {};
      const ande = (d, rel) => {
        for (const n of readdirSync(d).sort()) {
          const p = join(d, n);
          if (statSync(p).isDirectory()) ande(p, `${rel}${n}/`); else out[`${rel}${n}`] = readFileSync(p, 'utf8');
        }
      };
      ande(join(repo, '.harness', 'entregas'), '');
      return out;
    },
  };
  return m;
}
const duvida = (texto, opcoes = ['sim', 'nao']) => ['nota', { tipo: 'duvida', texto, opcoes }];
const respondida = (id = 'loop:1', opcao = 1, rotulo = 'sim') => ['dono.resposta', { pergunta: id, opcao, rotulo }];
/** Só cria a pasta da entrega com 1 evento que nunca é pergunta. */
const existe = () => ['nota', { tipo: 'desvio', texto: 'só para a pasta existir' }];

function hook(cwd, args, { sessao = 'S-dono', env = limpo() } = {}) {
  const r = spawnSync(process.execPath, [HOOK], {
    cwd, env, encoding: 'utf8', timeout: 60000,
    input: JSON.stringify({ session_id: sessao, cwd, hook_event_name: 'UserPromptExpansion', command_name: COMANDO, command_args: args, command_source: 'plugin' }),
  });
  let j = null;
  try { j = r.stdout.trim() === '' ? null : JSON.parse(r.stdout); } catch { /* fica null */ }
  return { rc: r.status, j, texto: String(j?.reason ?? j?.systemMessage ?? ''), out: r.stdout, err: r.stderr };
}
const ok = (r) => { assert.equal(r.rc, 0, r.err); assert.notEqual(r.j?.decision, 'block', r.out); return r.j.systemMessage; };
/** Recusa pelo hook com 0 bytes novos em qualquer diário. */
function recusa(m, cwd, args, causa, opcoes) {
  const antes = m.bytes();
  const r = hook(cwd, args, opcoes);
  assert.equal(r.rc, 0, r.err);
  assert.equal(r.j?.decision, 'block', r.out);
  assert.match(r.texto, causa);
  assert.deepEqual(m.bytes(), antes, 'recusa não grava nada');
  return r.texto;
}

/** `painel.mjs estado` real, no `cwd` dado: a pergunta que o dono vê. */
function painel(cwd, args = [], sessao = null) {
  // com `sessao`, o painel recebe a sessão como o mod a passa (`--agentes`, o stdin com o `session_id`): é o que liga a entrega pela resposta à pergunta (b)
  const r = spawnSync(process.execPath, [PAINEL, 'estado', ...args, ...(sessao === null ? [] : ['--agentes'])], { cwd, encoding: 'utf8', env: limpo(), timeout: 60000, input: sessao === null ? '' : JSON.stringify({ session_id: sessao, sessao: {}, agentes: [] }) });
  const j = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.equal(j.ok, true, r.stdout + r.stderr);
  return j.estado.pergunta === null || j.estado.pergunta === undefined ? null : j.estado.pergunta;
}

// ── as cenas do spike ────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('responder-de-outra-branch (4a, 4b, 4c): cwd na worktree da task, em branch sem ID e em branch de outra entrega ⇒ a dúvida da GM-50 é gravada na GM-50, e a mensagem diz a entrega e o texto', () => {
  for (const [onde, ramo] of [['worktree da task', 'wt/GM-50/T1'], ['branch sem ID', 'chore/outra'], ['branch de outra entrega', 'feat/GM-51-y']]) {
    const m = montar();
    m.semear('GM-50', [duvida('A T1 espera o evento X?', ['sim', 'nao'])]);
    m.semear('GM-51', [existe()]);
    const cwd = m.worktree('wt', ramo);
    const antes51 = JSON.stringify(m.eventos('GM-51'));
    const msg = ok(hook(cwd, 'loop:1 2'));
    assert.match(msg, /na GM-50/, `${onde}: ${msg}`);
    assert.match(msg, /A T1 espera o evento X\?/, `${onde}: ${msg}`);
    assert.match(msg, /nao/, onde);
    assert.deepEqual(m.respostas('GM-50').map((e) => e.dados), [{ pergunta: 'loop:1', opcao: 2, rotulo: 'nao' }], onde);
    assert.equal(JSON.stringify(m.eventos('GM-51')), antes51, `${onde}: a outra entrega não recebe nada`);
    assert.deepEqual(m.respostas('_sem-id'), [], onde);
  }
});

test('responder-idpadrao-da-origem (4f): fluxo.idPadrao local diferente do de origin/HEAD ⇒ responde na entrega da branch, sem procurar fora', () => {
  const m = montar({ id: 'XY-50', cfgOrigin: { fluxo: { idPadrao: 'XY-\\d+' } } });
  writeFileSync(join(m.repo, 'harness.config.json'), JSON.stringify({ fluxo: { idPadrao: 'PBI-\\d+' } })); // só no disco, não no origin
  m.semear('XY-50', [duvida('Qual caminho?', ['a', 'b'])]);
  m.semear('XY-51', [duvida('Outra com o mesmo id?', ['c', 'd'])]); // o mesmo id em outra entrega: se a branch não achar a entrega dela, é `ambigua`
  const p = painel(m.repo);
  assert.equal(p?.id, 'loop:1', 'o painel mostra a pergunta da entrega da branch');
  const msg = ok(hook(m.repo, 'loop:1 2'));
  assert.equal(msg, 'Resposta registrada: b.');
  assert.deepEqual(m.respostas('XY-50').map((e) => e.dados.rotulo), ['b']);
  assert.deepEqual(m.respostas('XY-51'), []);
});

test('responder-specs-do-checkout (4j): a 2ª spec da entrega só na worktree ⇒ a pergunta (c) é achada dali', () => {
  const m = montar();
  git(m.repo, 'checkout', '-q', 'main');
  const wt = join(m.base, 'wtE');
  git(m.repo, 'worktree', 'add', '-q', wt, 'feat/GM-50-x');
  writeFileSync(join(wt, 'docs/superpowers/specs/2026-01-02-GM-50-b.md'), '# Spec dois\n\nPBI: GM-50\n\n## A\n'); // só na worktree
  const h = 'd'.repeat(64);
  for (const c of ['2026-01-01-GM-50.md', '2026-01-02-GM-50-b.md']) m.semear('GM-50', [['fato.medido', { chave: 'spec', fonte: 'arquivo', valor: { caminho: `docs/superpowers/specs/${c}`, sha256: h, secoes: 1 } }]], 's1');
  const p = painel(wt);
  assert.equal(p?.gatilho, 'c', JSON.stringify(p));
  const msg = ok(hook(wt, `${p.id} 2`));
  assert.equal(msg, 'Resposta registrada: Spec dois.');
  assert.deepEqual(m.respostas('GM-50').map((e) => e.dados), [{ pergunta: p.id, opcao: 2, rotulo: 'Spec dois' }]);
});

const ruim = (m) => { mkdirSync(m.pasta('GM-49'), { recursive: true }); writeFileSync(join(m.pasta('GM-49'), 'events.loop.jsonl'), 'lixo\n'); };

test('responder-diario-alheio-ruim-da-branch (4k): outra entrega com diário corrompido ⇒ a pergunta da branch é respondida', () => {
  const a = montar();
  a.semear('GM-50', [duvida('Da branch?', ['sim', 'nao'])]);
  ruim(a);
  assert.equal(painel(a.repo)?.id, 'loop:1', 'o painel segue mostrando a pergunta');
  assert.equal(ok(hook(a.repo, 'loop:1 1')), 'Resposta registrada: sim.');
  assert.deepEqual(a.respostas('GM-50').map((e) => e.dados.rotulo), ['sim']);
});

test('responder-achada-fora-com-diario-ilegivel (r4): a dúvida achada fora e um diário que não lê ⇒ diario_ilegivel com o nome, nada gravado', () => {
  const b = montar({ branch: 'chore/avulsa' });
  b.semear('GM-50', [duvida('De fora?', ['sim', 'nao'])]);
  ruim(b);
  assert.match(recusa(b, b.repo, 'loop:1 1', /diario_ilegivel/), /GM-49/);
});

test('responder-fora-mensagem-da-entrega (r4): a dúvida de outra entrega aberta só nela ⇒ grava nela e a mensagem diz a entrega e a pergunta', () => {
  const m = montar({ branch: 'chore/avulsa' });
  m.semear('GM-50', [duvida('A pergunta da GM-50?', ['sim', 'nao'])]);
  m.semear('GM-51', [existe()]);
  assert.equal(ok(hook(m.repo, 'loop:1 2')), 'Resposta registrada na GM-50: nao (pergunta: "A pergunta da GM-50?").');
  assert.deepEqual(m.respostas('GM-50').map((e) => e.dados), [{ pergunta: 'loop:1', opcao: 2, rotulo: 'nao' }]);
  assert.deepEqual(m.respostas('GM-51'), []);
});

test('responder-fora-operacao-resolvida (r4): operação fechada por `fila.resolvida` numa entrega e dúvida aberta com o mesmo id noutra ⇒ respondida, nada gravado', () => {
  const m = montar({ branch: 'chore/avulsa' });
  m.semear('GM-50', [operacao(), resolvida()]);
  m.semear('GM-51', [duvida('Da GM-51?', ['sim', 'nao'])]);
  assert.match(recusa(m, m.repo, 'loop:1 1', /respondida/), /GM-50/);
  assert.deepEqual(m.respostas('GM-51'), []);
});

test('responder-diario-alheio-ruim (4k): achada fora com um diário ilegível ⇒ diario_ilegivel, nada gravado; o diário da própria entrega ou `_sem-id` ilegível segue recusando', () => {
  // achada fora: não se prova que há só 1 com um diário que não lê
  const b = montar({ branch: 'chore/avulsa' });
  b.semear('GM-50', [duvida('De fora?', ['sim', 'nao'])]);
  ruim(b);
  const t = recusa(b, b.repo, 'loop:1 1', /diario_ilegivel/);
  assert.match(t, /GM-49/, 'diz qual diário não leu');
  // nenhuma achada e um diário que não lê: não se prova que não está lá
  const c = montar({ branch: 'chore/avulsa' });
  ruim(c);
  const t2 = recusa(c, c.repo, 'loop:9 1', /diario_ilegivel/);
  assert.match(t2, /GM-49/);
  // o diário da PRÓPRIA entrega (e o `_sem-id`) ilegível segue recusando
  const d = montar();
  d.semear('GM-50', [duvida('Da branch?', ['sim', 'nao'])]);
  writeFileSync(join(d.pasta('GM-50'), 'events.zz.jsonl'), 'lixo\n');
  recusa(d, d.repo, 'loop:1 1', /diario_ilegivel.*GM-50/);
  const e = montar();
  e.semear('GM-50', [duvida('Da branch?', ['sim', 'nao'])]);
  e.semear('_sem-id', [existe()]);
  writeFileSync(join(e.pasta('_sem-id'), 'events.zz.jsonl'), 'lixo\n');
  recusa(e, e.repo, 'loop:1 1', /diario_ilegivel.*_sem-id/);
  // arquivo solto na pasta das entregas não é diário
  const f = montar({ branch: 'chore/avulsa' });
  f.semear('GM-50', [duvida('De fora?', ['sim', 'nao'])]);
  writeFileSync(join(f.repo, '.harness', 'entregas', 'LEIA-ME.txt'), 'não é uma entrega\n');
  assert.match(ok(hook(f.repo, 'loop:1 1')), /na GM-50/);
});

test('responder-2-achadas-recusa: o mesmo id aberto em 2 (ou 3) entregas fora da branch ⇒ ambigua com os nomes, nada gravado', () => {
  const m = montar({ branch: 'chore/avulsa' });
  m.semear('GM-50', [duvida('Da GM-50?', ['sim', 'nao'])]);
  m.semear('GM-51', [duvida('Da GM-51?', ['sim', 'nao'])]);
  const t = recusa(m, m.repo, 'loop:1 1', /ambigua/);
  assert.match(t, /GM-50 e GM-51/);
  assert.match(t, /clone e na branch em que o painel mostrou a pergunta/);
  // com 3, os 3 nomes
  m.semear('GM-52', [duvida('Da GM-52?', ['sim', 'nao'])]);
  const t3 = recusa(m, m.repo, 'loop:1 1', /ambigua/);
  for (const n of ['GM-50', 'GM-51', 'GM-52']) assert.match(t3, new RegExp(n));
});

test('responder-respondida-na-branch-nao-procura-fora (r4): id já respondido na entrega da branch e aberto em outra ⇒ respondida, nada gravado em nenhuma', () => {
  const m = montar();
  m.semear('GM-50', [duvida('Da branch?', ['sim', 'nao']), respondida('loop:1', 1, 'sim')]);
  m.semear('GM-51', [duvida('De outra?', ['sim', 'nao'])]);
  recusa(m, m.repo, 'loop:1 2', /respondida/);
  assert.deepEqual(m.respostas('GM-51'), []);
});

test('responder-respondida-nao-procura-fora: id já respondido no `_sem-id`, ou fechado pela Sombra, e aberto em outra ⇒ nada gravado fora; aberto na branch e em outra ⇒ grava na da branch', () => {
  // no `_sem-id`: respondida lá, aberta numa entrega ⇒ respondida
  const s = montar({ branch: 'chore/avulsa' });
  s.semear('_sem-id', [duvida('Solta?', ['sim', 'nao']), respondida('loop:1', 1, 'sim')]);
  s.semear('GM-51', [duvida('De outra?', ['sim', 'nao'])]);
  recusa(s, s.repo, 'loop:1 2', /respondida/);
  // aberta na entrega da branch e em outra ⇒ grava na da branch, sem mensagem de entrega
  const l = montar();
  l.semear('GM-50', [duvida('Da branch?', ['sim', 'nao'])]);
  l.semear('GM-51', [duvida('De outra?', ['sim', 'nao'])]);
  assert.equal(ok(hook(l.repo, 'loop:1 2')), 'Resposta registrada: nao.');
  assert.deepEqual(l.respostas('GM-50').map((e) => e.dados.rotulo), ['nao']);
  assert.deepEqual(l.respostas('GM-51'), []);
  // fechada na entrega da branch pela Sombra (o dono não a respondeu) e aberta em outra ⇒ nada se grava fora
  const x = montar();
  x.semear('GM-50', [['duvida.aberta', { texto: 'Da branch?', categoria: 'tecnica', opcoes: ['sim', 'nao'], task: 'T1' }], ['fila.consultada', { item: 'loop:1', pergunta_hash: 'a'.repeat(64) }],
    ['decisao.sombra', { pergunta_hash: 'a'.repeat(64), task: 'T1', resposta: 'sim, pela spec', arquivo: 'a.md', pergunta_enviesada: false, fontes: ['spec:1'] }]]);
  x.semear('GM-51', [duvida('De outra?', ['sim', 'nao'])]);
  recusa(x, x.repo, 'loop:1 1', /inexistente.*clone e na branch em que o painel mostrou a pergunta/);
  assert.deepEqual(x.respostas('GM-51'), []);
});

test('responder-fechada-vence-a-aberta (r4): cwd sem ID, id já respondido pelo dono na GM-50 e aberto na GM-51 ⇒ respondida, nada gravado na GM-51', () => {
  const m = montar({ branch: 'chore/avulsa' });
  m.semear('GM-50', [duvida('Da GM-50?', ['sim', 'nao']), respondida()]);
  m.semear('GM-51', [duvida('Da GM-51?', ['sim', 'nao'])]);
  assert.match(recusa(m, m.repo, 'loop:1 1', /respondida/), /GM-50/);
  assert.deepEqual(m.respostas('GM-51'), []);
});

test('responder-fora-conta-as-respondidas: cwd sem ID, id já respondido na GM-50 (pelo dono ou pela Sombra) e aberto na GM-51 ⇒ respondida, nada gravado na GM-51', () => {
  const H = 'a'.repeat(64);
  const aberta = ['duvida.aberta', { texto: 'Da GM-50?', categoria: 'tecnica', opcoes: ['sim', 'nao'], task: 'T1' }];
  const sombra = [aberta, ['fila.consultada', { item: 'loop:1', pergunta_hash: H }],
    ['decisao.sombra', { pergunta_hash: H, task: 'T1', resposta: 'sim, pela spec', arquivo: 'a.md', pergunta_enviesada: false, fontes: ['spec:1'] }]];
  for (const [quem, eventos] of [['dono', [duvida('Da GM-50?', ['sim', 'nao']), respondida()]], ['Sombra', sombra]]) {
    const m = montar({ branch: 'chore/avulsa' });
    m.semear('GM-50', eventos);
    m.semear('GM-51', [duvida('Da GM-51?', ['sim', 'nao'])]);
    const t = recusa(m, m.repo, 'loop:1 1', /respondida/);
    assert.match(t, /GM-50/, quem);
    assert.deepEqual(m.respostas('GM-51'), [], quem);
  }
  // fechada em 1 e aberta em 2: respondida (a fechada pesa mais que o número de abertas)
  const m = montar({ branch: 'chore/avulsa' });
  m.semear('GM-50', [duvida('Da GM-50?', ['sim', 'nao']), respondida()]);
  m.semear('GM-51', [duvida('Da GM-51?', ['sim', 'nao'])]);
  m.semear('GM-52', [duvida('Da GM-52?', ['sim', 'nao'])]);
  recusa(m, m.repo, 'loop:1 1', /respondida/);
  // controle: a dúvida adiada ("agora não") não é resposta, mas também não se grava fora nela
  const a = montar({ branch: 'chore/avulsa' });
  a.semear('GM-50', [duvida('Da GM-50?', ['sim', 'nao']), ['dono.resposta', { pergunta: 'loop:1', rotulo: 'agora não' }]]);
  recusa(a, a.repo, 'loop:1 1', /respondida|inexistente/);
});

const encerrada = (id) => ['entrega.encerrada', { entrega: id, pr: 9, via: 'dono', mergeado_em: new Date(T0 + 3600e3).toISOString() }];

test('responder-fora-so-encerrada (r4): dúvida aberta só em entrega encerrada ⇒ inexistente', () => {
  const so = montar({ branch: 'chore/avulsa' });
  so.semear('GM-40', [duvida('Velha?', ['sim', 'nao']), encerrada('GM-40')]);
  recusa(so, so.repo, 'loop:1 1', /inexistente.*clone e na branch em que o painel mostrou a pergunta/); // o texto da busca fora que não achou: o mesmo de quem não procura fora
});

test('responder-fora-pula-encerrada: a mesma dúvida aberta em 1 encerrada e em 1 em curso ⇒ grava na em curso; a reaberta volta a valer', () => {
  const m = montar({ branch: 'chore/avulsa' });
  m.semear('GM-40', [duvida('Velha?', ['sim', 'nao']), encerrada('GM-40')]);
  m.semear('GM-50', [duvida('Em curso?', ['sim', 'nao'])]);
  const msg = ok(hook(m.repo, 'loop:1 2'));
  assert.match(msg, /na GM-50/);
  assert.match(msg, /Em curso\?/);
  assert.deepEqual(m.respostas('GM-50').map((e) => e.dados.rotulo), ['nao']);
  assert.deepEqual(m.respostas('GM-40'), []);
  // a entrega reaberta depois de encerrada volta a valer
  const r = montar({ branch: 'chore/avulsa' });
  r.semear('GM-40', [duvida('Reaberta?', ['sim', 'nao']), encerrada('GM-40'), ['entrega.reaberta', { entrega: 'GM-40', em: new Date(T0 + 2 * 3600e3).toISOString() }]]);
  assert.match(ok(hook(r.repo, 'loop:1 1')), /na GM-40/);
  // encerrada e respondida ainda é pulada: o que ficou fechado lá não conta
  const e = montar({ branch: 'chore/avulsa' });
  e.semear('GM-40', [duvida('Velha?', ['sim', 'nao']), respondida(), encerrada('GM-40')]);
  e.semear('GM-50', [duvida('Em curso?', ['sim', 'nao'])]);
  assert.match(ok(hook(e.repo, 'loop:1 1')), /na GM-50/);
});

/** Servidor e cópia de `claude` (como a T3 da GM-27): a posse da vaga é de um processo com nome de claude; o hook roda como filho dele. */
const SERVIDOR = `
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
const ttl = setTimeout(() => process.exit(0), 100000);
const rl = createInterface({ input: process.stdin });
rl.on('close', () => process.exit(0));
rl.on('line', (l) => {
  const req = JSON.parse(l);
  const p = spawn(req.cmd, req.args, { env: req.env, cwd: req.cwd, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = ''; let err = '';
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { err += d; });
  p.on('close', (rc) => process.stdout.write(JSON.stringify({ rid: req.rid, rc, out, err: err.slice(0, 3000) }) + '\\n'));
  p.stdin.end(req.input ?? '');
});
void ttl;
`;

test('responder-vaga-nao-busca-fora: com GABARITO_VAGA_TOKEN e posse, a dúvida de outra entrega ⇒ inexistente, e a da branch segue respondida', async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'rl-vaga-')));
  const estado = join(base, 'estado');
  const bin = join(base, 'bin');
  const home = join(base, 'home');
  for (const d of [estado, bin, home]) mkdirSync(d, { recursive: true });
  const servidor = join(base, 'servidor.mjs');
  writeFileSync(servidor, SERVIDOR);
  const link = join(bin, 'claude-dona');
  if (!existsSync(link)) symlinkSync(process.execPath, link);
  const p = spawn(link, [servidor], { stdio: ['pipe', 'pipe', 'inherit'], env: { PATH: process.env.PATH } });
  const saiu = new Promise((fim) => p.on('exit', fim));
  const pendentes = new Map();
  let n = 0;
  createInterface({ input: p.stdout }).on('line', (l) => { const r = JSON.parse(l); pendentes.get(r.rid)?.(r); pendentes.delete(r.rid); });
  const exec = ({ cwd, env, input }) => new Promise((fim, falha) => {
    const rid = ++n;
    const t = setTimeout(() => falha(new Error('sessão sem resposta')), 60000);
    pendentes.set(rid, (x) => { clearTimeout(t); fim(x); });
    p.stdin.write(`${JSON.stringify({ rid, cmd: process.execPath, args: [HOOK], env, input, cwd })}\n`);
  });
  const env = (token) => ({ PATH: process.env.PATH, HOME: home, TMPDIR: base, GABARITO_ESTADO_DIR: estado, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GABARITO_VAGA: 'vaga-a', GABARITO_VAGA_TOKEN: token });
  const dono = async (cwd, args, token) => {
    const r = await exec({ cwd, env: env(token), input: JSON.stringify({ session_id: 'S-dono', cwd, hook_event_name: 'UserPromptExpansion', command_name: COMANDO, command_args: args, command_source: 'plugin' }) });
    assert.equal(r.rc, 0, r.err);
    return JSON.parse(r.out.trim());
  };
  try {
    const token = randomBytes(24).toString('hex');
    const reserva = V.mudarReserva('vaga-a', { GABARITO_ESTADO_DIR: estado }, () => ({
      token, nome: 'GM-99 validação', entrega: 'GM-99', em: Date.now(), prazo: Date.now() + 600000, tentativas: 1, ids: [],
      regente: { sessao: 'regente-1', pid: process.pid, inicio: V.inicioDoProcesso(process.pid), entrega: 'GM-99', repo: base, conta: base },
    }));
    assert.equal(reserva.ok && reserva.mudou, true);
    const posse = V.tomarOuRenovarPosse({ env: env(token), sessao: 'dona1111-aaaa', origem: 'startup', pid: p.pid });
    assert.equal(posse.posse, 'minha', JSON.stringify(posse));

    // a da branch segue respondida com token e posse
    const b = montar();
    b.semear('GM-50', [duvida('Da branch?', ['sim', 'nao'])]);
    const k = await dono(b.repo, 'loop:1 2', token);
    assert.equal(k.systemMessage, 'Resposta registrada: nao.', JSON.stringify(k));
    assert.deepEqual(b.respostas('GM-50').map((e) => e.dados.rotulo), ['nao']);
    // fora da branch com posse (por último: a mutação que a deixa buscar fora cai depois dos controles): a dúvida da GM-50 existe, mas a sessão de vaga não procura fora
    const a = montar({ branch: 'chore/avulsa' });
    a.semear('GM-50', [duvida('De fora?', ['sim', 'nao'])]);
    const antes = a.bytes();
    const j = await dono(a.repo, 'loop:1 1', token);
    assert.equal(j.decision, 'block', JSON.stringify(j));
    assert.match(j.reason, /inexistente.*clone e na branch em que o painel mostrou a pergunta/);
    assert.doesNotMatch(j.reason, /sessão de vaga sem posse/, 'a dona não é recusada por posse');
    assert.deepEqual(a.bytes(), antes, 'nada gravado');
    // a mesma cena sem token (ausente, vazio ou só de espaços não é sessão de vaga): busca fora e grava (o controle da regra; por último, para as mutações do critério de token caírem depois do resto)
    for (const [nome, extra] of [['ausente', {}], ['vazio', { GABARITO_VAGA_TOKEN: '' }], ['espaços', { GABARITO_VAGA_TOKEN: '   ' }]]) {
      const c = montar({ branch: 'chore/avulsa' });
      c.semear('GM-50', [duvida('De fora?', ['sim', 'nao'])]);
      assert.match(ok(hook(c.repo, 'loop:1 1', { env: limpo(extra) })), /na GM-50/, `token ${nome}`);
    }
  } finally {
    try { process.kill(p.pid, 'SIGKILL'); } catch { /* já saiu */ }
    await saiu;
  }
});

test('responder-fora-so-duvida: pergunta (b) de outra sessão e pendência de outra entrega ⇒ inexistente; lote e agora não olham outras entregas', () => {
  // (b): a pergunta "de que entrega é esta conversa?" da sessão `sa`, achada pelo painel no `_sem-id`
  const b = montar({ branch: 'chore/avulsa' });
  b.semear('_sem-id', [['sessao.inicio', { origem: 'startup' }], ['fato.medido', { chave: 'branch', fonte: 'git', valor: { nome: 'chore/avulsa' } }]], 'sa');
  const pb = painel(b.repo);
  assert.equal(pb?.gatilho, 'b', JSON.stringify(pb));
  // o mesmo fato num diário de entrega (que o dono não vê): nunca é achado fora
  const m = montar({ branch: 'chore/avulsa' });
  m.semear('GM-50', [['sessao.inicio', { origem: 'startup' }], ['fato.medido', { chave: 'branch', fonte: 'git', valor: { nome: 'feat/GM-50-x' } }]], 'sa');
  recusa(m, m.repo, 'sa:2 1', /inexistente/, { sessao: 'sb' });
  recusa(m, m.repo, 'sa:2 1', /inexistente/, { sessao: 'sa' });
  // pendência: nota `pendencia` do planejador (autoria fora do orquestrador) numa entrega
  const pe = montar({ branch: 'chore/avulsa' });
  pe.semear('GM-50', [['nota', { tipo: 'pendencia', texto: 'Rodar o deploy de teste' }]], 'loop', 'implementador');
  recusa(pe, pe.repo, 'loop:1 1', /inexistente/);
  // lote e agora: só a branch e `_sem-id`
  const l = montar({ branch: 'chore/avulsa' });
  l.semear('GM-50', [duvida('Recomendada?', ['sim (recomendado)', 'nao'])]);
  recusa(l, l.repo, 'lote', /nenhuma pergunta aberta/);
  recusa(l, l.repo, 'loop:1 agora', /inexistente/);
  // controle: na branch dela, o lote enxerga a mesma dúvida
  const c = montar();
  c.semear('GM-50', [duvida('Recomendada?', ['sim (recomendado)', 'nao'])]);
  const antes = c.bytes();
  const r = hook(c.repo, 'lote');
  assert.match(r.texto, /1 pergunta com recomendação/);
  assert.deepEqual(c.bytes(), antes);
});

test('responder-checkout-ilegivel: sem checkout da sessão (cwd dentro de .git) o hook recusa com a causa, nada gravado, e nunca lê as specs de outro lugar', () => {
  const m = montar();
  m.semear('GM-50', [duvida('Da branch?', ['sim', 'nao'])]);
  const t = recusa(m, join(m.repo, '.git'), 'loop:1 1', /checkout_ilegivel/);
  assert.match(t, /checkout da sessão/);
});

const operacao = () => ['operacao.falhou', { comando: 'integrar T1', motivo: 'o merge falhou', task: 'T1' }];
const resolvida = (item = 'loop:1') => ['fila.resolvida', { item, resultado: 'feito pelo orquestrador' }];

test('responder-fora-conta-toda-pergunta (r2): operação, pendência, nota de emenda, adiada, aberta ou fechada, em outra entrega em curso, conta como pergunta com o id: o texto recusa, nada gravado', () => {
  const duvidaEm = (m, entrega) => m.semear(entrega, [duvida(`Da ${entrega}?`, ['sim', 'nao'])]);
  // a operação que o dono respondeu na GM-50, e a dúvida aberta com o mesmo id na GM-51
  const a = montar({ branch: 'chore/avulsa' });
  a.semear('GM-50', [operacao(), respondida('loop:1', 1, 'repetir')]);
  duvidaEm(a, 'GM-51');
  assert.match(recusa(a, a.repo, 'loop:1 1', /respondida/), /GM-50/, 'operação respondida pelo dono');
  assert.deepEqual(a.respostas('GM-51'), []);
  // a operação fechada por `fila.resolvida` (sem resposta do dono)
  const b = montar({ branch: 'chore/avulsa' });
  b.semear('GM-50', [operacao(), resolvida()]);
  duvidaEm(b, 'GM-51');
  assert.match(recusa(b, b.repo, 'loop:1 1', /respondida/), /GM-50/, 'operação resolvida');
  // a mesma operação fechada na entrega DA BRANCH: nada se procura fora
  const c = montar();
  c.semear('GM-50', [operacao(), resolvida()]);
  duvidaEm(c, 'GM-51');
  recusa(c, c.repo, 'loop:1 1', /inexistente/);
  assert.deepEqual(c.respostas('GM-51'), []);
  // a nota de dúvida de emenda que o julgamento da emenda fecha, sem resposta do dono
  const d = montar({ branch: 'chore/avulsa' });
  d.semear('GM-50', [duvida('Emenda 13: aprovar?', ['aprovar', 'rejeitar']), ['emenda.rejeitada', { proposta_seq: 13, origem: 'sombra' }]]);
  duvidaEm(d, 'GM-51');
  assert.match(recusa(d, d.repo, 'loop:1 1', /respondida/), /GM-50/, 'dúvida de emenda julgada');
  // a pendência já respondida pelo dono (a âncora não é de dúvida: é a resposta que prova)
  const e = montar({ branch: 'chore/avulsa' });
  e.semear('GM-50', [['nota', { tipo: 'pendencia', texto: 'Rodar o deploy de teste' }]], 'loop', 'implementador');
  e.semear('GM-50', [['dono.resposta', { pergunta: 'loop:1', opcao: 1, rotulo: 'feito' }]]);
  duvidaEm(e, 'GM-51');
  assert.match(recusa(e, e.repo, 'loop:1 1', /respondida/), /GM-50/, 'pendência respondida');
  // a pendência ABERTA na GM-50 e a dúvida aberta na GM-51: 2 perguntas com o id, não se sabe de qual é o botão
  const f = montar({ branch: 'chore/avulsa' });
  f.semear('GM-50', [['nota', { tipo: 'pendencia', texto: 'Rodar o deploy de teste' }]], 'loop', 'implementador');
  duvidaEm(f, 'GM-51');
  const t = recusa(f, f.repo, 'loop:1 1', /ambigua/);
  assert.match(t, /GM-50/);
  assert.match(t, /GM-51/);
  // a dúvida ADIADA ("agora não") na GM-50 também conta, e a recusa diz que foi adiada
  const g = montar({ branch: 'chore/avulsa' });
  g.semear('GM-50', [duvida('Da GM-50?', ['sim', 'nao']), ['dono.resposta', { pergunta: 'loop:1', rotulo: 'agora não' }]]);
  duvidaEm(g, 'GM-51');
  assert.match(recusa(g, g.repo, 'loop:1 1', /respondida, fechada ou adiada/), /GM-50/);
  assert.deepEqual(g.respostas('GM-51'), []);
});

test('responder-mudou-de-lugar (r2): a dúvida da GM-50 fecha por encerramento e a mesma, com o mesmo rótulo, segue na GM-51 entre a conferência e a gravação ⇒ recusa, nada gravado', async () => {
  const m = montar({ branch: 'chore/avulsa' });
  m.semear('GM-50', [duvida('Da GM-50?', ['sim', 'nao'])]);
  const antes = () => {
    m.semear('GM-50', [['entrega.encerrada', { entrega: 'GM-50', pr: 9, via: 'dono', mergeado_em: new Date(T0 + 3600e3).toISOString() }]]);
    m.semear('GM-51', [duvida('Da GM-51?', ['sim', 'nao'])]);
  };
  const stdin = JSON.stringify({ session_id: 'S-dono', cwd: m.repo, hook_event_name: 'UserPromptExpansion', command_name: COMANDO, command_args: 'loop:1 2', command_source: 'plugin' });
  const saida = await decidir(stdin, m.repo, { antes });
  assert.equal(saida?.decision, 'block', JSON.stringify(saida));
  assert.match(saida.reason, /mudou de lugar/);
  assert.deepEqual(m.respostas('GM-50'), []);
  assert.deepEqual(m.respostas('GM-51'), []);
});

test('responder-mudou-de-lugar-o-rotulo (r2): na mesma entrega, o título da spec muda entre a conferência e a gravação e o botão passa a ser outro rótulo ⇒ recusa, nada gravado', async () => {
  const m = montar();
  const spec2 = join(m.repo, 'docs/superpowers/specs/2026-01-02-GM-50-b.md');
  writeFileSync(spec2, '# Spec dois\n\nPBI: GM-50\n\n## A\n');
  git(m.repo, 'add', '.'); git(m.repo, 'commit', '-qm', 'spec dois');
  for (const c of ['2026-01-01-GM-50.md', '2026-01-02-GM-50-b.md']) m.semear('GM-50', [['fato.medido', { chave: 'spec', fonte: 'arquivo', valor: { caminho: `docs/superpowers/specs/${c}`, sha256: 'd'.repeat(64), secoes: 1 } }]], 's1');
  const p = painel(m.repo);
  assert.equal(p?.gatilho, 'c', JSON.stringify(p));
  const stdin = JSON.stringify({ session_id: 'S-dono', cwd: m.repo, hook_event_name: 'UserPromptExpansion', command_name: COMANDO, command_args: `${p.id} 2`, command_source: 'plugin' });
  const saida = await decidir(stdin, m.repo, { antes: () => writeFileSync(spec2, '# Spec segundo\n\nPBI: GM-50\n\n## A\n') });
  assert.equal(saida?.decision, 'block', JSON.stringify(saida));
  assert.match(saida.reason, /mudou de lugar/);
  assert.deepEqual(m.respostas('GM-50'), []);
});

test('responder-gh-do-painel (emenda 3): com `gh: falhou`, ausente ou corrompido em .harness/painel-medir.json, o painel e o hook concordam sobre a pergunta (a)', () => {
  const pr = ['fato.medido', { chave: 'pr', fonte: 'gh', valor: { numero: 7, estado: 'mergeado', branch: 'feat/GM-50-x', base: 'main', via: 'head', mergeado_em: new Date(T0 + 3600e3).toISOString() } }];
  // a chave do painel: o ID quando o diário lido é o da entrega; `_sem-id` senão. O `falhou` da chave `_sem-id` não vale para a entrega da branch
  // o caso `falhou` da chave da GM-50 vai por último: quem volta a `nunca` cai nele, depois de provados os controles (a mutação não cai cedo demais)
  const controles = [['gh ok', JSON.stringify({ 'GM-50': { gh: 'ok' } })], ['arquivo ausente', null], ['arquivo corrompido', '{não é json'], ['falhou só na chave _sem-id', JSON.stringify({ '_sem-id': { gh: 'falhou' } })]];
  const vistas = [];
  const cena = (nome, medir) => {
    const m = montar();
    m.semear('GM-50', [['nota', { tipo: 'assunto', texto: 'mudou o assunto' }], pr]);
    if (medir !== null) writeFileSync(join(m.repo, '.harness', 'painel-medir.json'), medir);
    const p = painel(m.repo);
    vistas.push(p === null ? 'sem' : p.gatilho);
    if (p === null) recusa(m, m.repo, 'loop:1 1', /inexistente/);
    else { ok(hook(m.repo, `${p.id} 1`)); assert.equal(m.respostas('GM-50').length, 1, nome); }
  };
  for (const [nome, medir] of controles) cena(nome, medir);
  assert.deepEqual(vistas, ['a', 'a', 'a', 'a'], 'nos controles a PR mesclada publicou a entrega e o painel pergunta o assunto');
  // o diário lido é o `_sem-id` (branch sem ID): a chave é `_sem-id`, e o painel e o hook seguem concordando (com o `falhou` da chave da GM-50 sem valer aqui)
  for (const [nome, medir] of [['_sem-id falhou', { '_sem-id': { gh: 'falhou' } }], ['só a GM-50 falhou', { 'GM-50': { gh: 'falhou' } }]]) {
    const m = montar({ branch: 'chore/avulsa' });
    m.semear('_sem-id', [['nota', { tipo: 'assunto', texto: 'mudou o assunto' }]]);
    writeFileSync(join(m.repo, '.harness', 'painel-medir.json'), JSON.stringify(medir));
    const p = painel(m.repo);
    assert.equal(p?.gatilho, 'a', `${nome}: ${JSON.stringify(p)}`);
    ok(hook(m.repo, `${p.id} 1`));
    assert.equal(m.respostas('_sem-id').length, 1, nome);
  }
  // o `falhou` da chave da GM-50 identifica a entrega (a PR mesclada vira "?"): o painel não pergunta o assunto e o hook recusa
  cena('gh falhou', JSON.stringify({ 'GM-50': { gh: 'falhou' } }));
  assert.equal(vistas[4], 'sem');
});

test('responder-specs-da-mesma-leitura-do-painel (r2): spec de outra entrega que cita o PBI só no corpo não entra na lista; o botão grava o rótulo da opção que o painel mostra', () => {
  const m = montar();
  writeFileSync(join(m.repo, 'docs/superpowers/specs/2026-01-02-GM-50-b.md'), '# Spec dois\n\nPBI: GM-50\n\n## A\n');
  writeFileSync(join(m.repo, 'docs/superpowers/specs/2026-01-00-outra.md'), '# Spec da outra\n\nPBI: GM-77\n\n## A\n\n| PBI: GM-50 | só citada no corpo |\n');
  writeFileSync(join(m.repo, 'docs/superpowers/specs/2026-01-00-sem-cabecalho.md'), '# Spec sem PBI\n\n## A\n\nPBI: GM-50\n'); // o token só depois do 1º `## `
  git(m.repo, 'add', '.'); git(m.repo, 'commit', '-qm', 'specs');
  for (const c of ['2026-01-01-GM-50.md', '2026-01-02-GM-50-b.md']) m.semear('GM-50', [['fato.medido', { chave: 'spec', fonte: 'arquivo', valor: { caminho: `docs/superpowers/specs/${c}`, sha256: 'd'.repeat(64), secoes: 1 } }]], 's1');
  const p = painel(m.repo);
  assert.equal(p?.gatilho, 'c', JSON.stringify(p));
  assert.equal(p.opcoes.length, 2, `o painel mostra 2 opções: ${JSON.stringify(p.opcoes)}`);
  const rotulo = (o) => (typeof o === 'string' ? o : o.rotulo);
  assert.equal(rotulo(p.opcoes[0]), 'Spec GM-50');
  ok(hook(m.repo, `${p.id} 1`));
  assert.deepEqual(m.respostas('GM-50').map((e) => e.dados.rotulo), ['Spec GM-50'], 'o botão 1 grava a 1ª opção do painel');
});

test('responder-specs-ilegiveis (r2): spec que não lê ⇒ specs_ilegiveis, nada gravado (falha de leitura nunca vira "sem spec")', () => {
  const m = montar();
  m.semear('GM-50', [duvida('Da branch?', ['sim', 'nao'])]);
  const spec = join(m.repo, 'docs/superpowers/specs/2026-01-01-GM-50.md');
  chmodSync(spec, 0o000);
  try {
    recusa(m, m.repo, 'loop:1 1', /specs_ilegiveis/);
  } finally {
    chmodSync(spec, 0o644);
  }
  assert.match(ok(hook(m.repo, 'loop:1 1')), /Resposta registrada: sim/, 'controle: legível, responde');
});

test('responder-ledger-da-origem (r2): o `ledgerDir` é o de origin/HEAD, como o painel: a entrega com ledger não tem a pergunta (a) aberta nem no painel nem no hook', () => {
  const m = montar({ branch: 'feat/GM-60-x', cfgOrigin: { fluxo: { idPadrao: '^[A-Z]+-\\d+$', ledgerDir: 'led' }, entrega: { politica: 'sob_demanda', base: 'main' } } });
  writeFileSync(join(m.repo, 'harness.config.json'), JSON.stringify({ fluxo: { idPadrao: '^[A-Z]+-\\d+$' } })); // o disco sem o `ledgerDir`: só o origin o declara
  mkdirSync(join(m.repo, 'led'));
  writeFileSync(join(m.repo, 'led', 'GM-60.md'), '# ledger\n');
  m.semear('GM-60', [['nota', { tipo: 'assunto', texto: 'mudou o assunto' }]]);
  assert.equal(painel(m.repo), null, 'com o ledger a entrega está identificada: o painel não pergunta o assunto');
  recusa(m, m.repo, 'loop:1 1', /inexistente/);
  // controle: sem o ledger, o painel pergunta e o hook aceita
  const c = montar({ branch: 'feat/GM-60-x', cfgOrigin: { fluxo: { idPadrao: '^[A-Z]+-\\d+$', ledgerDir: 'led' }, entrega: { politica: 'sob_demanda', base: 'main' } } });
  c.semear('GM-60', [['nota', { tipo: 'assunto', texto: 'mudou o assunto' }]]);
  const p = painel(c.repo);
  assert.equal(p?.gatilho, 'a', JSON.stringify(p));
  ok(hook(c.repo, `${p.id} 1`));
  assert.equal(c.respostas('GM-60').length, 1);
});

const planoEm = (m, tasks) => { mkdirSync(m.pasta('GM-60'), { recursive: true }); writeFileSync(join(m.pasta('GM-60'), 'plano.json'), JSON.stringify({ entrega: 'GM-60', tasks })); };

test('responder-plano-do-painel (r2): o plano.json que a validação do painel recusa não identifica a entrega', () => {
  // só `tasks` com `id`, sem `deps` nem `arquivos`: o painel descarta; o hook também
  const a = montar({ branch: 'feat/GM-60-x' });
  a.semear('GM-60', [['nota', { tipo: 'assunto', texto: 'mudou o assunto' }]]);
  planoEm(a, [{ id: 'T1' }]);
  const p = painel(a.repo);
  assert.equal(p?.gatilho, 'a', `o painel pergunta o assunto: ${JSON.stringify(p)}`);
  ok(hook(a.repo, `${p.id} 1`));
  assert.equal(a.respostas('GM-60').length, 1);
});

test('responder-plano-valido-do-painel (r2): o plano que a validação aceita identifica a entrega nos dois: sem pergunta', () => {
  const b = montar({ branch: 'feat/GM-60-x' });
  b.semear('GM-60', [['nota', { tipo: 'assunto', texto: 'mudou o assunto' }]]);
  planoEm(b, [{ id: 'T1', deps: [], arquivos: ['a.txt'] }]);
  assert.equal(painel(b.repo), null);
  recusa(b, b.repo, 'loop:1 1', /inexistente/);
});

test('responder-plano-ids-do-painel (r3): os ids das tasks do plano valem: a PR mesclada com 1 task aberta no plano não publica a entrega (`planoImpedePublicada`), ela segue identificada e o painel não pergunta o assunto', () => {
  const c = montar({ branch: 'feat/GM-60-x' });
  c.semear('GM-60', [['nota', { tipo: 'assunto', texto: 'mudou o assunto' }], ['fato.medido', { chave: 'pr', fonte: 'gh', valor: { numero: 7, estado: 'mergeado', branch: 'feat/GM-60-x', base: 'main', via: 'head', mergeado_em: new Date(T0 + 3600e3).toISOString() } }]]);
  planoEm(c, [{ id: 'T1', deps: [], arquivos: ['a.txt'] }]);
  assert.equal(painel(c.repo), null);
  recusa(c, c.repo, 'loop:1 1', /inexistente/);
});

test('responder-entrega-que-e-link-simbolico (r2): o que não é pasta nem arquivo comum em .harness/entregas pode ser uma entrega que não se lê ⇒ diario_ilegivel com o nome', () => {
  const m = montar({ branch: 'chore/avulsa' });
  m.semear('GM-50', [duvida('De fora?', ['sim', 'nao'])]);
  const alvo = join(m.base, 'alvo');
  mkdirSync(alvo);
  symlinkSync(alvo, join(m.repo, '.harness', 'entregas', 'GM-48'));
  const t = recusa(m, m.repo, 'loop:1 1', /diario_ilegivel/);
  assert.match(t, /GM-48/);
});

/** O repositório das cenas da sessão ligada: 2 specs da GM-50 na branch dada (`main` ou outra) e a entrega GM-50 com 1 nota. */
function montarLigada(branch) {
  const m = montar();
  git(m.repo, 'checkout', '-q', 'main');
  writeFileSync(join(m.repo, 'docs/superpowers/specs/2026-01-02-GM-50-b.md'), '# Spec dois\n\nPBI: GM-50\n\n## A\n');
  git(m.repo, 'add', '.'); git(m.repo, 'commit', '-qm', 'spec dois');
  if (branch !== 'main') git(m.repo, 'checkout', '-q', '-b', branch);
  m.semear('GM-50', [existe()]);
  return m;
}
const inicioDa = () => ['sessao.inicio', { origem: 'startup' }];
const branchDa = (nome) => ['fato.medido', { chave: 'branch', fonte: 'git', valor: { nome } }];
const specMedida = (c) => ['fato.medido', { chave: 'spec', fonte: 'arquivo', valor: { caminho: `docs/superpowers/specs/${c}`, sha256: 'd'.repeat(64), secoes: 1 } }];

for (const branch of ['main', 'chore/avulsa']) {
  test(`responder-sessao-ligada-igual-ao-painel-cena-c (r3, MAJOR 1, ${branch}): a sessão que respondeu "GM-50" à (b) liga a trilha: o painel mostra a (c) e o hook a aceita`, () => {
    // a sessão `sa` pergunta (b), responde "GM-50", e as 2 specs da GM-50 entram no diário: o painel mostra (c) e o hook a aceita
    const m = montarLigada(branch);
    m.semear('_sem-id', [inicioDa(), branchDa(branch)], 'sa');
    const pb = painel(m.repo, [], 'sa');
    assert.equal(pb?.gatilho, 'b', `${branch}: ${JSON.stringify(pb)}`);
    assert.equal(ok(hook(m.repo, `${pb.id} 1`, { sessao: 'sa' })), 'Resposta registrada: GM-50.', branch);
    m.semear('_sem-id', [specMedida('2026-01-01-GM-50.md'), specMedida('2026-01-02-GM-50-b.md')], 'sa');
    const pc = painel(m.repo, [], 'sa');
    assert.equal(pc?.gatilho, 'c', `${branch} o painel mostra a (c) da GM-50: ${JSON.stringify(pc)}`);
    assert.equal(ok(hook(m.repo, `${pc.id} 2`, { sessao: 'sa' })), 'Resposta registrada: Spec dois.', `${branch}: o hook aceita a (c)`);
  });

  test(`responder-sessao-ligada-igual-ao-painel-cena-assunto (r3, MAJOR 1, ${branch}): a sessão ligada com uma nota de assunto depois: o painel não pergunta o assunto e o hook recusa`, () => {
    const k = montarLigada(branch);
    k.semear('_sem-id', [inicioDa(), branchDa(branch), ['dono.resposta', { pergunta: 'sa:2', opcao: 1, rotulo: 'GM-50' }], ['nota', { tipo: 'assunto', texto: 'mudou o assunto' }]], 'sa');
    assert.equal(painel(k.repo, [], 'sa'), null, `${branch}: o painel não pergunta o assunto`);
    recusa(k, k.repo, 'sa:4 1', /inexistente/, { sessao: 'sa' });
  });
}

test('responder-sessao-do-stdin-igual-ao-painel (r3): a pergunta (b) é da sessão que o painel recebe: a mesma sessão a responde, outra não', () => {
  const m = montar({ branch: 'chore/avulsa' });
  m.semear('_sem-id', [inicioDa(), branchDa('chore/avulsa')], 'sa');
  const p = painel(m.repo, [], 'sa');
  assert.equal(p?.gatilho, 'b', JSON.stringify(p));
  recusa(m, m.repo, `${p.id} 1`, /inexistente/, { sessao: 'sb' });
  ok(hook(m.repo, `${p.id} 1`, { sessao: 'sa' }));
});

test('responder-auxiliar-igual-ao-painel (r3): a marca de sessão auxiliar numa OUTRA entrega cala a pergunta (b) da sessão, no painel e no hook', () => {
  const m = montar({ branch: 'chore/avulsa' });
  m.semear('_sem-id', [inicioDa(), branchDa('chore/avulsa')], 'sa'); // sa:1 e sa:2: a pergunta (b) da sessão `sa`
  m.semear('GM-50', [['sessao.inicio', { origem: 'startup', auxiliar: true }]], 'sa'); // o início mais novo de `sa`, noutro diário, com a marca
  assert.equal(painel(m.repo, [], 'sa'), null, 'o painel não pergunta a (b) da sessão auxiliar');
  recusa(m, m.repo, 'sa:2 1', /inexistente/, { sessao: 'sa' });
  // controle: o início sem a marca deixa a (b) abrir, nos dois
  const c = montar({ branch: 'chore/avulsa' });
  c.semear('_sem-id', [inicioDa(), branchDa('chore/avulsa')], 'sa');
  c.semear('GM-50', [['sessao.inicio', { origem: 'startup' }]], 'sa');
  const p = painel(c.repo, [], 'sa');
  assert.equal(p?.gatilho, 'b', JSON.stringify(p));
  ok(hook(c.repo, `${p.id} 1`, { sessao: 'sa' }));
});

test('responder-fora-fatos-da-outra-entrega (r3): a trilha de cada entrega da busca fora usa o plano dela', () => {
  // cwd numa branch de outra entrega (GM-51, sem diário): na GM-50 a nota de assunto só é pergunta (a) se a trilha da GM-50 não a identifica; com o plano válido da GM-50 identifica
  const m = montar({ branch: 'feat/GM-51-x' });
  m.semear('GM-50', [['nota', { tipo: 'assunto', texto: 'mudou o assunto' }]]); // loop:1
  m.semear('GM-52', [duvida('A da GM-52?', ['sim', 'nao'])]); // loop:1
  mkdirSync(m.pasta('GM-50'), { recursive: true });
  writeFileSync(join(m.pasta('GM-50'), 'plano.json'), JSON.stringify({ entrega: 'GM-50', tasks: [{ id: 'T1', deps: [], arquivos: ['a.txt'] }] }));
  assert.match(ok(hook(m.repo, 'loop:1 1')), /na GM-52/);
  // sem o plano a (a) da GM-50 abre: 2 perguntas com o id ⇒ ambigua
  const n = montar({ branch: 'feat/GM-51-x' });
  n.semear('GM-50', [['nota', { tipo: 'assunto', texto: 'mudou o assunto' }]]);
  n.semear('GM-52', [duvida('A da GM-52?', ['sim', 'nao'])]);
  recusa(n, n.repo, 'loop:1 1', /ambigua/);
});

test('responder-jafoiaqui-conta-o-sem-id (r3, MAJOR 2): operação fechada por `fila.resolvida` no `_sem-id` e dúvida com o mesmo id aberta na GM-51 ⇒ recusa, nada gravado', () => {
  const m = montar({ branch: 'chore/x' });
  m.semear('_sem-id', [operacao(), resolvida()]);
  m.semear('GM-51', [duvida('Da GM-51?', ['sim', 'nao'])]);
  recusa(m, m.repo, 'loop:1 1', /inexistente/);
  assert.deepEqual(m.respostas('GM-51'), []);
});

test('responder-fora-so-conta-o-id (r3): a outra entrega tem um evento com o id que não é pergunta e OUTRA dúvida aberta ⇒ a resposta vai para a entrega da dúvida certa', () => {
  const m = montar({ branch: 'chore/avulsa' });
  m.semear('GM-50', [duvida('A certa?', ['sim', 'nao'])]); // loop:1
  m.semear('GM-51', [existe(), duvida('Outra, loop:2?', ['sim', 'nao'])]); // loop:1 é nota de desvio; loop:2 é dúvida aberta
  assert.match(ok(hook(m.repo, 'loop:1 1')), /na GM-50/);
  assert.deepEqual(m.respostas('GM-50').map((e) => e.dados.pergunta), ['loop:1']);
  assert.deepEqual(m.respostas('GM-51'), []);
});

test('responder-resposta-a-outra-pergunta-nao-fecha-este-id (r3, MAJOR 2): na entrega da branch, a resposta a OUTRA pergunta não impede a busca fora do id da dúvida da GM-51', () => {
  const m = montar({ branch: 'feat/GM-52-x' });
  m.semear('GM-52', [existe(), duvida('Outra?', ['sim', 'nao']), respondida('loop:2', 1, 'sim')]);
  m.semear('GM-51', [existe(), existe(), existe(), duvida('Da GM-51?', ['sim', 'nao'])]);
  assert.match(ok(hook(m.repo, 'loop:4 1')), /na GM-51/);
  assert.deepEqual(m.respostas('GM-51').map((e) => e.dados.pergunta), ['loop:4']);
});

test('responder-recusas-em-ordem (r3): fechada e 2 abertas vencem o diário que não lê; o texto da recusa não diz mais do que sabe', () => {
  // fechada na GM-50 + dúvida aberta na GM-51 + diário que não lê: respondida (não diario_ilegivel)
  const a = montar({ branch: 'chore/avulsa' });
  a.semear('GM-50', [duvida('Da GM-50?', ['sim', 'nao']), respondida()]);
  a.semear('GM-51', [duvida('Da GM-51?', ['sim', 'nao'])]);
  ruim(a);
  recusa(a, a.repo, 'loop:1 1', /respondida/);
  // 2 abertas + diário que não lê: ambigua
  const b = montar({ branch: 'chore/avulsa' });
  b.semear('GM-50', [duvida('Da GM-50?', ['sim', 'nao'])]);
  b.semear('GM-51', [duvida('Da GM-51?', ['sim', 'nao'])]);
  ruim(b);
  recusa(b, b.repo, 'loop:1 1', /ambigua/);
});

test('responder-pergunta-longa-da-operacao (r4): o item da fila da operação (comando até 200 + task + motivo até 500) vai inteiro na mensagem da resposta fora, sem corte', () => {
  const comando = `sombra perguntar ${'a'.repeat(183)}`; // 200 caracteres
  const motivo = 'm'.repeat(500);
  const m = montar({ branch: 'chore/avulsa' });
  m.semear('GM-50', [['operacao.falhou', { comando, motivo, task: 'T1' }], ['operacao.falhou', { comando, motivo, task: 'T1' }]]); // 2 falhas da Sombra ⇒ item do dono (loop:1)
  const msg = ok(hook(m.repo, 'loop:1 1'));
  assert.match(msg, /^Resposta registrada na GM-50: tentar de novo/);
  assert.ok(msg.includes(motivo), `a mensagem leva o motivo inteiro: ${msg.length} caracteres`);
  assert.ok(msg.length > 700, `${msg.length}`);
  assert.deepEqual(m.respostas('GM-50').map((e) => e.dados.rotulo), ['tentar de novo']);
});

test('responder-painel-que-nao-carrega (r3): sem a leitura do painel o hook recusa com a causa e não supõe base nem gh', () => {
  const copia = join(realpathSync(mkdtempSync(join(tmpdir(), 'rl-copia-'))), 'gates');
  mkdirSync(copia);
  for (const d of ['scripts', 'lib', 'dist', 'package.json']) cpSync(join(G, d), join(copia, d), { recursive: true });
  const m = montar();
  m.semear('GM-50', [duvida('Da branch?', ['sim', 'nao'])]);
  const roda = (args) => spawnSync(process.execPath, [join(copia, 'scripts', 'responder.mjs')], {
    cwd: m.repo, env: limpo(), encoding: 'utf8', timeout: 60000,
    input: JSON.stringify({ session_id: 'S-dono', cwd: m.repo, hook_event_name: 'UserPromptExpansion', command_name: COMANDO, command_args: args, command_source: 'plugin' }),
  });
  assert.match(JSON.parse(roda('loop:1 9').stdout).reason, /opcao_fora/, 'controle: a cópia inteira funciona');
  writeFileSync(join(copia, 'scripts', 'painel.mjs'), 'export const quebrado = ;\n');
  const antes = m.bytes();
  const r = JSON.parse(roda('loop:1 1').stdout);
  assert.equal(r.decision, 'block');
  assert.match(r.reason, /painel_ilegivel/);
  assert.deepEqual(m.bytes(), antes, 'nada gravado');
});

test('responder-fora-so-o-botao: a resposta digitada e a opção fora da lista não gravam em outra entrega', () => {
  const m = montar({ branch: 'chore/avulsa' });
  m.semear('GM-50', [duvida('De fora?', ['sim', 'nao'])]);
  recusa(m, m.repo, 'loop:1 qualquer coisa que digitei', /inexistente.*clone e na branch em que o painel mostrou a pergunta/);
  const t = recusa(m, m.repo, 'loop:1 7', /opcao_fora/);
  assert.match(t, /opção 7/);
  // controle: o botão certo grava
  assert.match(ok(hook(m.repo, 'loop:1 1')), /na GM-50/);
});

test('responder-painel-mesma-leitura (P9): em 4a, 4b, 4c, 4f, 4j e 4k, o id que painel.mjs estado mostra é aceito pelo hook real', () => {
  const duvidaDe = (id) => ['duvida.aberta', { texto: `a T1 de ${id} espera o evento X?`, categoria: 'custo', opcoes: ['sim', 'nao'] }];
  // 4a e 4b: o prompt no cwd de uma worktree da task e de uma branch sem ID; o painel na raiz da sessão
  for (const [caso, ramo] of [['4a', 'wt/GM-50/T1'], ['4b', 'chore/outra']]) {
    const m = montar();
    m.semear('GM-50', [duvidaDe('GM-50')]);
    const p = painel(m.repo);
    assert.ok(p, caso);
    ok(hook(m.worktree('wt', ramo), `${p.id} 1`));
    assert.equal(m.respostas('GM-50').length, 1, caso);
  }
  // 4c: o painel numa worktree de outra entrega, com `--entrega GM-50`; o prompt nessa worktree
  const c = montar();
  c.semear('GM-50', [duvidaDe('GM-50')]);
  const w51 = c.worktree('wt51', 'feat/GM-51-y');
  const pc = painel(w51, ['--entrega', 'GM-50']);
  assert.ok(pc, '4c');
  ok(hook(w51, `${pc.id} 1`));
  assert.equal(c.respostas('GM-50').length, 1, '4c');
  // 4f: idPadrao local diferente do de origin/HEAD
  const f = montar({ id: 'XY-50', cfgOrigin: { fluxo: { idPadrao: 'XY-\\d+' } } });
  f.semear('XY-50', [duvidaDe('XY-50')]);
  writeFileSync(join(f.repo, 'harness.config.json'), JSON.stringify({ fluxo: { idPadrao: 'PBI-\\d+' } }));
  const pf = painel(f.repo);
  assert.ok(pf, '4f');
  ok(hook(f.repo, `${pf.id} 1`));
  assert.equal(f.respostas('XY-50').length, 1, '4f');
  // 4j: 2 specs da entrega, a 2ª só na worktree
  const j = montar();
  git(j.repo, 'checkout', '-q', 'main');
  const wj = join(j.base, 'wtE');
  git(j.repo, 'worktree', 'add', '-q', wj, 'feat/GM-50-x');
  writeFileSync(join(wj, 'docs/superpowers/specs/2026-01-02-GM-50-b.md'), '# Spec dois\n\nPBI: GM-50\n');
  for (const cam of ['2026-01-01-GM-50.md', '2026-01-02-GM-50-b.md']) j.semear('GM-50', [['fato.medido', { chave: 'spec', fonte: 'arquivo', valor: { caminho: `docs/superpowers/specs/${cam}`, sha256: 'd'.repeat(64), secoes: 1 } }]], 's1');
  const pj = painel(wj);
  assert.equal(pj?.gatilho, 'c', '4j');
  ok(hook(wj, `${pj.id} 1`));
  assert.equal(j.respostas('GM-50').length, 1, '4j');
  // 4k: diário de OUTRA entrega corrompido
  const k = montar();
  k.semear('GM-50', [duvidaDe('GM-50')]);
  mkdirSync(k.pasta('GM-49'), { recursive: true });
  writeFileSync(join(k.pasta('GM-49'), 'events.loop.jsonl'), 'lixo\n');
  const pk = painel(k.repo);
  assert.ok(pk, '4k');
  ok(hook(k.repo, `${pk.id} 1`));
  assert.equal(k.respostas('GM-50').length, 1, '4k');
});

test('responder-com-pr-na-next (P9, cruza a T8): 2 specs da entrega e a PR da branch mesclada em next com base main ⇒ o painel mostra a pergunta (c), e o hook real a aceita', () => {
  const m = montar();
  writeFileSync(join(m.repo, 'docs/superpowers/specs/2026-01-02-GM-50-b.md'), '# Spec dois\n\nPBI: GM-50\n\n## A\n');
  git(m.repo, 'add', '.'); git(m.repo, 'commit', '-qm', 'spec dois');
  const h = 'd'.repeat(64);
  for (const c of ['2026-01-01-GM-50.md', '2026-01-02-GM-50-b.md']) m.semear('GM-50', [['fato.medido', { chave: 'spec', fonte: 'arquivo', valor: { caminho: `docs/superpowers/specs/${c}`, sha256: h, secoes: 1 } }]], 's1');
  m.semear('GM-50', [['fato.medido', { chave: 'pr', fonte: 'gh', valor: { numero: 7, estado: 'mergeado', branch: 'feat/GM-50-x', base: 'next', via: 'head', mergeado_em: new Date(T0 + 3600e3).toISOString() } }]], 's2');
  const p = painel(m.repo);
  assert.equal(p?.gatilho, 'c', `o painel mostra a (c): ${JSON.stringify(p)}`);
  const msg = ok(hook(m.repo, `${p.id} 2`));
  assert.equal(msg, 'Resposta registrada: Spec dois.');
  assert.deepEqual(m.respostas('GM-50').map((e) => e.dados), [{ pergunta: p.id, opcao: 2, rotulo: 'Spec dois' }]);
});

test('responder-base-igual-ao-painel (T8 r1): com e sem `entrega.base` declarada, a PR mesclada em next faz o painel e o hook concordarem sobre a pergunta (c)', () => {
  for (const [nome, cfgOrigin] of [['declarada', { fluxo: { idPadrao: '^[A-Z]+-\\d+$' }, entrega: { politica: 'sob_demanda', base: 'main' } }], ['não declarada', { fluxo: { idPadrao: '^[A-Z]+-\\d+$' } }]]) {
    const m = montar({ cfgOrigin });
    writeFileSync(join(m.repo, 'docs/superpowers/specs/2026-01-02-GM-50-b.md'), '# Spec dois\n\nPBI: GM-50\n\n## A\n');
    git(m.repo, 'add', '.'); git(m.repo, 'commit', '-qm', 'spec dois');
    for (const c of ['2026-01-01-GM-50.md', '2026-01-02-GM-50-b.md']) m.semear('GM-50', [['fato.medido', { chave: 'spec', fonte: 'arquivo', valor: { caminho: `docs/superpowers/specs/${c}`, sha256: 'd'.repeat(64), secoes: 1 } }]], 's1');
    m.semear('GM-50', [['fato.medido', { chave: 'pr', fonte: 'gh', valor: { numero: 7, estado: 'mergeado', branch: 'feat/GM-50-x', base: 'next', via: 'head', mergeado_em: new Date(T0 + 3600e3).toISOString() } }]], 's2');
    const p = painel(m.repo);
    const r = hook(m.repo, 's1:2 2');
    if (p?.id === 's1:2') assert.match(ok(r), /Spec dois/, `base ${nome}: o painel mostra, o hook aceita`);
    else assert.equal(r.j?.decision, 'block', `base ${nome}: o painel não mostra, o hook recusa: ${r.out}`);
    if (p?.id !== 's1:2') assert.equal(m.respostas('GM-50').length, 0, `base ${nome}: nada gravado`);
  }
});
