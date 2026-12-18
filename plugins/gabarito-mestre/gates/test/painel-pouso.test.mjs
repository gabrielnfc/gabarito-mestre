/**
 * GM-15 T33 (emendas 5 e 12; REQ-POU-3): o painel decide o pouso pendente pela MESMA medição do `loop.mjs proxima` (`medicaoDoPouso`, fresca até 120 s,
 * a sessão vigente) e o pouso fecha também por retomada medida (g.18). A regra é uma só (`pouso-pendente.ts`); aqui se prova que o painel a chama com a
 * medição e que a entrega do painel sai da mesma regra do loop (`idDaBranch` + `idPadraoDe`).
 * Mutações: tirar `medicao` da chamada do painel; ignorar a medição na retomada; tirar a comparação com X; PADROES.idPadrao no lugar de `idPadraoDe`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as diario from '../dist/diario.js';
import { projetarPainel } from '../dist/painel.js';
import { pousoPendente, sessoesDeRetomada } from '../dist/pouso-pendente.js';
import { estadoDoPainel, main } from '../scripts/painel.mjs';
import { medicaoDoPouso } from '../scripts/loop.mjs';
import { CONTEXTO_PADRAO, textoBaseAlta } from '../dist/limite-contexto.js';

const AQUI = dirname(fileURLToPath(import.meta.url));
const LOOP = join(AQUI, '..', 'scripts', 'loop.mjs');
const AGORA = Date.parse('2026-11-15T22:00:00Z');
const iso = (seg) => new Date(AGORA + seg * 1000).toISOString();

// ───────────────────────────── núcleo puro: diário e medição à mão
const ev = (seg, tipo, dados = {}, sessao = 'sA', seq = 1) => ({ seq, ts: iso(seg), autor: 't', sessao, agente: 'orquestrador', tipo, dados, hash_anterior: null });
/** A fronteira de T1 (veredito) e o pouso dela, na sessão `sA`; tudo antes de AGORA. */
const base = () => [
  ev(-900, 'task.iniciada', { task: 'T1', papel: 'implementador' }, 'sA', 1), ev(-890, 'task.concluida', { task: 'T1', sha: 'a'.repeat(40) }, 'sA', 2),
  ev(-880, 'review.veredito', { task: 'T1', veredito: 'APROVADO', rodada: 1, blocker: 0, major: 0 }, 'sA', 3),
  ev(-870, 'task.integrada', { task: 'T1', sha: 'b'.repeat(40), mutacoes: { total: 3, mortas: 3 } }, 'sA', 4),
  ev(-860, 'sessao.pouso', { percent: 60, x: 50 }, 'sA', 5),
];
const leitura = (sessao, percent, segAntes = 10, fonte = 'mod') => ({ sessao, percent, fonte, emMs: AGORA - segAntes * 1000 });
const medicao = (sessaoAtual, leituras, x = 50) => ({ x, agoraMs: AGORA, sessaoAtual, leituras });

test('pouso-fecha-por-retomada-medida: retomada de outra sessão, depois do pouso, com contexto medido abaixo de X ⇒ não pendente', () => {
  const eventos = [...base(), ev(-300, 'sessao.retomada', { via: 'mod', chars: 10 }, 'sB', 1)];
  const r = pousoPendente(eventos, true, medicao('sC', [leitura('sB', 9)]));
  assert.equal(r.pendente, false);
});

test('pouso-fecha-por-retomada-medida: sessao.inicio de origem startup/resume de outra sessão também fecha, com a mesma medição', () => {
  const eventos = [...base(), ev(-300, 'sessao.inicio', { origem: 'resume' }, 'sB', 1)];
  assert.equal(pousoPendente(eventos, true, medicao('sC', [leitura('sB', 9)])).pendente, false);
  assert.equal(pousoPendente(eventos, true, undefined).pendente, true);
});

test('pouso-retomada-sem-medicao-pendente: retomada sem leitura da sessão nova (ausente, velha ou de outra fonte) não fecha', () => {
  const eventos = [...base(), ev(-300, 'sessao.retomada', { via: 'mod', chars: 10 }, 'sB', 1)];
  assert.equal(pousoPendente(eventos, true, undefined).pendente, true, 'sem medição nenhuma');
  assert.equal(pousoPendente(eventos, true, medicao('sC', [])).pendente, true, 'sem leitura da sessão nova');
  assert.equal(pousoPendente(eventos, true, medicao('sC', [leitura('sB', 9, 300)])).pendente, true, 'leitura de 300 s não é fresca');
  assert.equal(pousoPendente(eventos, true, medicao('sC', [leitura('sB', 9, 10, 'hook')])).pendente, true, 'só a fonte mod conta');
  assert.equal(pousoPendente(eventos, true, medicao('sC', [leitura('sX', 9)])).pendente, true, 'leitura de uma sessão que não retomou não fecha');
});

test('pouso-retomada-mesma-sessao-pendente: retomada da MESMA sessão que pousou não fecha, nem com contexto baixo', () => {
  const eventos = [...base(), ev(-300, 'sessao.retomada', { via: 'mod', chars: 10 }, 'sA', 6)];
  assert.equal(pousoPendente(eventos, true, medicao('sC', [leitura('sA', 9)])).pendente, true);
});

test('pouso-retomada-acima-x-pendente: retomada com o contexto medido em X ou acima segue pendente (a comparação com X vale)', () => {
  const eventos = [...base(), ev(-300, 'sessao.retomada', { via: 'mod', chars: 10 }, 'sB', 1)];
  assert.equal(pousoPendente(eventos, true, medicao('sC', [leitura('sB', 50)])).pendente, true, 'em X');
  assert.equal(pousoPendente(eventos, true, medicao('sC', [leitura('sB', 71)])).pendente, true, 'acima de X');
  assert.equal(pousoPendente(eventos, true, medicao('sC', [leitura('sB', 49.5)])).pendente, false, 'abaixo de X (decimal)');
});

test('pouso-retomada-anterior-ao-pouso-nao-fecha: a retomada de ANTES do pouso não o fecha', () => {
  const eventos = [ev(-950, 'sessao.retomada', { via: 'mod', chars: 10 }, 'sB', 1), ...base()];
  assert.equal(pousoPendente(eventos, true, medicao('sC', [leitura('sB', 9)])).pendente, true);
});

test('pouso-inicio-clear-sem-leitura-fecha: sessao.inicio{clear} de outra sessão segue fechando sem leitura nenhuma (regra sem mod intocada)', () => {
  const eventos = [...base(), ev(-300, 'sessao.inicio', { origem: 'clear' }, 'sB', 1)];
  assert.equal(pousoPendente(eventos, true, undefined).pendente, false);
  assert.equal(pousoPendente(eventos, true, medicao('sC', [])).pendente, false);
  assert.equal(pousoPendente(base(), true, undefined).pendente, true, 'sem o clear segue pendente');
});

test('sessoes-de-retomada: só sessões diferentes da que pousou, depois do pouso, sem repetir', () => {
  const eventos = [...base(), ev(-300, 'sessao.retomada', {}, 'sB', 1), ev(-200, 'sessao.inicio', { origem: 'startup' }, 'sB', 2), ev(-100, 'sessao.inicio', { origem: 'clear' }, 'sD', 1),
    ev(-90, 'sessao.retomada', {}, 'sA', 6)];
  assert.deepEqual(sessoesDeRetomada(eventos), ['sB']);
  assert.deepEqual(sessoesDeRetomada(null), []);
});

// ───────────────────────────── a projeção do painel
const FATOS = { branch: 'enabler/GM-15-fluidez', idPadrao: '[A-Z]+-\\d+', specs: [], plano: { tasks: ['T1', 'T2'] }, ledger: false, gh: 'ok', ultimas: [], sessao: 'sP' };
const PLANO = { entrega: 'GM-15', tasks: [{ id: 'T1', deps: [], arquivos: [] }, { id: 'T2', deps: ['T1'], arquivos: [] }] };
const entrada = (extra = {}) => ({
  decisaoEntrega: null, pausado: false, contexto: { percent: 40, tokens: null, window: null }, limites: { h5: null, d7: null }, x: 50, agentes: [],
  pacote: { nome: 'Terra Média', lider: 'GANDALF', sabio: 'ELROND', nomes: ['ARAGORN', 'LEGOLAS', 'GIMLI', 'FRODO'] }, notificacao: null, agoraMs: AGORA, fuso: 'UTC', titulo: null,
  politica: { politica: 'continua', dias: null }, entregaId: 'GM-15', modeloSessao: null, specSha: null, tetoSombra: 26, fatos: FATOS, onboarding: true, ...extra,
});
const limpar = (s) => s.depende.some((i) => i.motivo === 'limpar a conversa');

test('painel-pouso-leitura-propria-abaixo-x-sem-item: pouso no diário + leitura própria de 19 % (fresca) ⇒ sem "limpar a conversa"', () => {
  const s = projetarPainel(PLANO, base(), entrada({ medicaoPouso: medicao('sP', [leitura('sP', 19)]) }));
  assert.equal(limpar(s), false);
  assert.equal(s.pousoPendente.pendente, false);
});

test('painel-pouso-leitura-acima-x-com-item: pouso no diário + leitura própria em X ou acima ⇒ com "limpar a conversa"', () => {
  for (const p of [50, 62]) {
    const s = projetarPainel(PLANO, base(), entrada({ medicaoPouso: medicao('sP', [leitura('sP', p)]) }));
    assert.equal(limpar(s), true, `percent ${p}`);
    assert.equal(s.pousoPendente.pendente, true);
  }
});

// GM-15 T35 (r.12, D-P13) revoga a regra sem medição no painel: sem leitura própria fresca não há pedido de /clear
test('painel-pouso-sem-leitura-sem-pedido (T35 r.12): sem leitura própria fresca o painel não pede limpar (nem sem medição, nem sem leitura, nem com leitura velha)', () => {
  assert.equal(limpar(projetarPainel(PLANO, base(), entrada())), false, 'sem medicaoPouso');
  assert.equal(limpar(projetarPainel(PLANO, base(), entrada({ medicaoPouso: medicao('sP', []) }))), false, 'medição sem leitura');
  assert.equal(limpar(projetarPainel(PLANO, base(), entrada({ medicaoPouso: medicao('sP', [leitura('sP', 61, 500)]) }))), false, 'leitura velha');
  assert.equal(limpar(projetarPainel(PLANO, base(), entrada({ medicaoPouso: medicao('sP', [leitura('sP', 61)]) }))), true, 'controle: leitura fresca em 61 %');
  const comClear = [...base(), ev(-300, 'sessao.inicio', { origem: 'clear' }, 'sB', 1)];
  assert.equal(limpar(projetarPainel(PLANO, comClear, entrada())), false, 'o /clear fecha');
});

test('painel-retomada-medida: a retomada com a leitura da sessão nova abaixo de X tira o item do painel', () => {
  const eventos = [...base(), ev(-300, 'sessao.retomada', { via: 'mod', chars: 10 }, 'sB', 1)];
  assert.equal(limpar(projetarPainel(PLANO, eventos, entrada({ medicaoPouso: medicao('sP', [leitura('sB', 9)]) }))), false);
  // GM-15 T35 (r.12): sem a leitura própria da sessão que pergunta não há pedido de /clear algum
  assert.equal(limpar(projetarPainel(PLANO, eventos, entrada({ medicaoPouso: medicao('sP', []) }))), false);
});

// ───────────────────────────── pelo CLI: o mesmo diário e a mesma leitura dão a mesma resposta que `proxima`
const g = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
function repo({ branch = 'feat/GM-77-painel', entrega = 'GM-77', origem, eventos = [] } = {}) {
  const raiz = realpathSync(mkdtempSync(join(tmpdir(), 'painel pouso ')));
  const r = join(raiz, 'repo com espaço');
  mkdirSync(r);
  g(r, 'init', '-q', '-b', branch);
  g(r, 'config', 'user.email', 't@t.test');
  g(r, 'config', 'user.name', 't');
  g(r, 'config', 'commit.gpgsign', 'false');
  writeFileSync(join(r, 'README.md'), 'x\n');
  if (origem !== undefined) writeFileSync(join(r, 'harness.config.json'), JSON.stringify(origem));
  g(r, 'add', '.');
  g(r, 'commit', '-q', '-m', 'inicio');
  if (origem !== undefined) {
    const bare = join(raiz, 'origin.git');
    mkdirSync(bare);
    g(bare, 'init', '-q', '--bare', '-b', branch);
    g(r, 'remote', 'add', 'origin', bare);
    g(r, 'push', '-q', 'origin', branch);
    g(r, 'remote', 'set-head', 'origin', branch);
  }
  const dir = join(r, '.harness', 'entregas', entrega);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'plano.json'), JSON.stringify({ entrega, tasks: [{ id: 'T1', titulo: 'Primeira', deps: [], arquivos: ['a.txt'] }, { id: 'T2', titulo: 'Segunda', deps: ['T1'], arquivos: ['b.txt'] }] }));
  let seq = 0;
  for (const [tipo, dados, sessao = 'sA'] of eventos) {
    seq += 1;
    const ap = diario.append(dir, sessao, { ts: new Date(Date.now() - 600_000 + seq * 1000).toISOString(), autor: 't@t.test', sessao, agente: 'orquestrador', tipo, dados });
    assert.ok(ap.ok, JSON.stringify(ap));
  }
  return { raiz, r, dir };
}
const FRONTEIRA = [
  ['task.iniciada', { task: 'T1', papel: 'implementador' }], ['task.concluida', { task: 'T1', sha: 'a'.repeat(40) }],
  ['review.veredito', { task: 'T1', veredito: 'APROVADO', rodada: 1, blocker: 0, major: 0 }], ['task.integrada', { task: 'T1', sha: 'b'.repeat(40), mutacoes: { total: 3, mortas: 3 } }],
  ['sessao.pouso', { percent: 60, x: 50 }],
];
const gravaContexto = (r, sessao, percent) => {
  mkdirSync(join(r, '.harness', 'contexto'), { recursive: true });
  writeFileSync(join(r, '.harness', 'contexto', `${sessao}.json`), JSON.stringify({ percent, fonte: 'mod', em: new Date().toISOString() }));
};
// GM-15 T19: estes testes não são sobre o loop; arma o sinal da sessão (forma do mod: gabarito.mjs `interpretarSinalLoop`), sem o que o painel não oferece o pouso
const armaLoop = (r, sessao) => {
  mkdirSync(join(r, '.harness', 'contexto'), { recursive: true });
  writeFileSync(join(r, '.harness', 'contexto', `loop-dinamico.${sessao}.json`), JSON.stringify({ estado: 'armado', intervalo: 0, dinamico: 1, sessao, em: new Date().toISOString() }) + '\n');
};
const proxima = (r, sessao) => {
  const p = spawnSync(process.execPath, [LOOP, 'proxima', '--entrega', 'GM-77', '--sessao', sessao], { cwd: r, encoding: 'utf8', timeout: 60_000, env: { ...process.env, GABARITO_POUSO_X: '50' } });
  return JSON.parse(p.stdout.split('\n').filter(Boolean).pop());
};

test('painel-e-proxima-mesma-resposta: o mesmo diário e a mesma leitura dão o mesmo pendente no painel (CLI) e no `proxima`', () => {
  const origem = { fluxo: { resolvidoEm: '2026-11-01T00:00:00Z' } };
  for (const [percent, pendente] of [[19, false], [61, true]]) {
    const { r } = repo({ origem, eventos: FRONTEIRA });
    gravaContexto(r, 'sessao-p', percent);
    armaLoop(r, 'sessao-p');
    const a = proxima(r, 'sessao-p');
    assert.equal(a.acao.tipo === 'pousar', pendente, `proxima com ${percent} %: ${JSON.stringify(a.acao)}`);
    const est = estadoDoPainel(r, { agoraMs: Date.now(), agentes: { session_id: 'sessao-p', agentes: [], sessao: {} } });
    assert.equal(est.ok, true, JSON.stringify(est));
    assert.equal(est.estado.pousoPendente.pendente, pendente, `painel com ${percent} %`);
    assert.equal(est.estado.depende.some((i) => i.motivo === 'limpar a conversa'), pendente);
  }
});

test('painel-medicao-pela-flag-sessao: `painel.mjs estado --sessao <id>` usa a leitura dessa sessão (sem o stdin do mod)', () => {
  const origem = { fluxo: { resolvidoEm: '2026-11-01T00:00:00Z' } };
  const { r } = repo({ origem, eventos: FRONTEIRA });
  gravaContexto(r, 'sessao-p', 19);
  const saidas = [];
  const rc = main(['estado', '--sessao', 'sessao-p'], r, { saida: (t) => saidas.push(t), aviso: () => {}, agoraMs: Date.now(), stdin: () => { throw new Error('stdin lido'); } });
  assert.equal(rc, 0, saidas.join(''));
  assert.equal(JSON.parse(saidas.join('')).estado.pousoPendente.pendente, false);
  const rc2 = main(['estado'], r, { saida: (t) => saidas.push(t), aviso: () => {}, agoraMs: Date.now(), stdin: () => { throw new Error('stdin lido'); } });
  assert.equal(rc2, 0);
  assert.equal(JSON.parse(saidas.slice(1).join('')).estado.pousoPendente.pendente, false, 'sem --sessao e sem stdin ⇒ sem medição ⇒ sem pedido (T35 r.12)');
  gravaContexto(r, 'sessao-p', 61);
  const s3 = [];
  assert.equal(main(['estado', '--sessao', 'sessao-p'], r, { saida: (t) => s3.push(t), aviso: () => {}, agoraMs: Date.now(), stdin: () => { throw new Error('stdin lido'); } }), 0);
  assert.equal(JSON.parse(s3.join('')).estado.pousoPendente.pendente, true, 'controle: a leitura da flag em 61 % pede');
  assert.equal(main(['estado', '--sessao', '../x'], r, { saida: () => {}, aviso: () => {} }), 2, 'forma inválida é uso errado');
});

// GM-15 T35 (r.12, D-P13): o pedido de /clear exige a leitura PRÓPRIA da sessão que pergunta; a da sessão que retomou não o abre nem o mantém
test('painel-retomada-medida-cli (T35 r.12): sem a leitura própria da sessão que pergunta não há pedido, qualquer que seja a leitura da sessão que retomou; com a própria em 61 %, há', () => {
  const origem = { fluxo: { resolvidoEm: '2026-11-01T00:00:00Z' } };
  const { r } = repo({ origem, eventos: [...FRONTEIRA, ['sessao.retomada', { via: 'mod', chars: 5 }, 'sessao-nova']] });
  const pedir = () => estadoDoPainel(r, { agoraMs: Date.now(), agentes: { session_id: 'sessao-velha', agentes: [], sessao: {} } });
  assert.equal(pedir().estado.pousoPendente.pendente, false, 'sem leitura nenhuma');
  gravaContexto(r, 'sessao-nova', 77);
  assert.equal(pedir().estado.pousoPendente.pendente, false, 'a leitura da sessão nova não decide pela velha');
  gravaContexto(r, 'sessao-velha', 61);
  assert.equal(pedir().estado.pousoPendente.pendente, true, 'a própria em 61 % pede');
});

test('painel-texto-entrega-da-branch-enabler: enabler/GM-15-fluidez ⇒ a entrega GM-15, não "entrega não identificada"', () => {
  const { r } = repo({ branch: 'enabler/GM-15-fluidez', entrega: 'GM-15', origem: { fluxo: { resolvidoEm: '2026-11-01T00:00:00Z' } }, eventos: [['task.iniciada', { task: 'T1', papel: 'implementador' }]] });
  const saidas = [];
  const rc = main(['texto', '--largura', '100'], r, { saida: (t) => saidas.push(t), aviso: () => {}, agoraMs: Date.now() });
  assert.equal(rc, 0, saidas.join(''));
  const t = saidas.join('');
  assert.match(t, /GABARITO · GM-15/);
  assert.doesNotMatch(t, /entrega não identificada/);
});

test('idPadrao-da-origem-no-painel: fluxo.idPadrao de origin/HEAD decide a entrega do painel (a regra do loop), com e sem a chave', () => {
  const sem = repo({ branch: 'feat/GM-5-x', entrega: 'GM-5', origem: { fluxo: { resolvidoEm: '2026-11-01T00:00:00Z' } } });
  assert.equal(estadoDoPainel(sem.r, { agoraMs: Date.now() }).estado.id, 'GM-5', 'sem a chave vale o padrão');
  const com = repo({ branch: 'feat/GM-5-x', entrega: 'GM-5', origem: { fluxo: { idPadrao: 'QQ-\\d+', resolvidoEm: '2026-11-01T00:00:00Z' } } });
  const est = estadoDoPainel(com.r, { agoraMs: Date.now() });
  assert.equal(est.ok, true, JSON.stringify(est));
  assert.notEqual(est.estado.id, 'GM-5', 'com fluxo.idPadrao próprio a branch GM-5 não é a entrega');
});

test('fonte-unica-idPadraoDe: painel.mjs e painel-medir.mjs importam idPadraoDe de lib/config.mjs e não têm cópia nem PADROES.idPadrao', () => {
  for (const arq of ['painel.mjs', 'painel-medir.mjs']) {
    const src = readFileSync(join(AQUI, '..', 'scripts', arq), 'utf8');
    assert.match(src, /import \{[^}]*\bidPadraoDe\b[^}]*\} from '\.\.\/lib\/config\.mjs'/, `${arq} importa a fonte única`);
    assert.doesNotMatch(src, /function idPadraoDe/, `${arq} sem cópia própria`);
    assert.doesNotMatch(src, /PADROES\.idPadrao|ID_PADRAO\b/, `${arq} sem o padrão fixo`);
  }
});

test('medicaoDoPouso-e-a-do-loop: o painel a importa de loop.mjs (não monta a leitura por conta)', () => {
  const src = readFileSync(join(AQUI, '..', 'scripts', 'painel.mjs'), 'utf8');
  assert.match(src, /medicaoDoPouso/);
  assert.equal(typeof medicaoDoPouso, 'function');
});

// ───────────────────────────── g.17: o pacote de nomes da CLI é o da sessão
import { gravarContexto } from '../../mod/painel.mjs';

/** Roda o script que o mod manda o `$.process.run` executar (o `node -e` de verdade), no repo `r`. */
const gravaPeloMod = (r, dados) => {
  const g = gravarContexto(dados);
  assert.ok(g !== null);
  const p = spawnSync(g.argv[0], g.argv.slice(1), { cwd: r, input: g.stdin, encoding: 'utf8' });
  assert.equal(p.status, 0, p.stderr);
};
const origemOnb = { fluxo: { resolvidoEm: '2026-11-01T00:00:00Z' } };

test('cli-pacote-da-sessao: o mod grava o pacote vigente no contexto da sessão e `painel.mjs` o usa (--sessao e o session_id do stdin), sem pacote cai em terra-media', () => {
  const { r } = repo({ origem: origemOnb, eventos: [['task.iniciada', { task: 'T1', papel: 'implementador' }]] });
  gravaPeloMod(r, { sessao: 'sessao-p', percent: 19, fonte: 'mod', emMs: Date.now(), pacote: 'hogwarts' });
  const arq = JSON.parse(readFileSync(join(r, '.harness', 'contexto', 'sessao-p.json'), 'utf8'));
  assert.equal(arq.pacote, 'hogwarts');
  assert.equal(arq.percent, 19);
  const pelaFlag = estadoDoPainel(r, { agoraMs: Date.now(), sessao: 'sessao-p' });
  assert.equal(pelaFlag.estado.pacote, 'Hogwarts');
  const pelaMod = estadoDoPainel(r, { agoraMs: Date.now(), agentes: { session_id: 'sessao-p', agentes: [], sessao: {} } });
  assert.equal(pelaMod.estado.pacote, 'Hogwarts');
  const semSessao = estadoDoPainel(r, { agoraMs: Date.now() });
  assert.equal(semSessao.estado.pacote, 'Hogwarts', 'sem sessão dada: a leitura recente do mod é a vigente');
  const flag = estadoDoPainel(r, { agoraMs: Date.now(), sessao: 'sessao-p', pacote: 'galaxia' });
  assert.notEqual(flag.estado.pacote, 'Hogwarts', 'a flag --pacote vence a leitura gravada');
  const stdin = estadoDoPainel(r, { agoraMs: Date.now(), agentes: { session_id: 'sessao-p', agentes: [], sessao: { pacote: 'herois' } } });
  assert.notEqual(stdin.estado.pacote, 'Hogwarts', 'o pacote do stdin do mod vence a leitura gravada');
});

test('cli-pacote-da-sessao: leitura sem pacote, pacote fora da forma ou velha de 1 h não decide; fica a fábrica (terra-media)', () => {
  const { r } = repo({ origem: origemOnb, eventos: [['task.iniciada', { task: 'T1', papel: 'implementador' }]] });
  gravaPeloMod(r, { sessao: 'sessao-p', percent: 19, fonte: 'mod', emMs: Date.now() });
  assert.equal(estadoDoPainel(r, { agoraMs: Date.now(), sessao: 'sessao-p' }).estado.pacote, 'Terra Média');
  gravaPeloMod(r, { sessao: 'sessao-p', percent: 19, fonte: 'mod', emMs: Date.now(), pacote: '../x' });
  assert.equal(estadoDoPainel(r, { agoraMs: Date.now(), sessao: 'sessao-p' }).estado.pacote, 'Terra Média');
  gravaPeloMod(r, { sessao: 'sessao-v', percent: 19, fonte: 'mod', emMs: Date.now() - 3_600_000, pacote: 'hogwarts' });
  assert.equal(estadoDoPainel(r, { agoraMs: Date.now() }).estado.pacote, 'Terra Média', 'sem --sessao a leitura de 1 h atrás não vale');
  assert.equal(estadoDoPainel(r, { agoraMs: Date.now(), sessao: 'sessao-v' }).estado.pacote, 'Hogwarts', 'pedindo a sessão pelo id, o pacote dela vale');
});

// ───────────────────────────── g.11/g.15 pela borda: o `comando` do shell de fundo chega à narração
test('narracao-integrando-pela-cli: o `comando` do segundoPlano do mod passa pelo validador do stdin e a narração diz "integrando T1"', () => {
  const { r } = repo({ origem: origemOnb, eventos: [['task.iniciada', { task: 'T2', papel: 'implementador' }]] });
  const sp = (extra) => ({ session_id: 'sessao-p', agentes: [], sessao: {}, segundoPlano: [{ id: 'bg1', dono: 'orquestrador', texto: 'rodando', desde: 1, ...extra }] });
  const ok = estadoDoPainel(r, { agoraMs: Date.now(), agentes: sp({ comando: 'cd /r && node scripts/loop.mjs integrar T1 | tail' }) });
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.match(ok.estado.equipe.lider.narrativa, /integrando T1\b/);
  const sem = estadoDoPainel(r, { agoraMs: Date.now(), agentes: sp({ comando: 'ls' }) });
  assert.doesNotMatch(sem.estado.equipe.lider.narrativa, /integrando/);
  const ruim = estadoDoPainel(r, { agoraMs: Date.now(), agentes: sp({ comando: 7 }) });
  assert.equal(ruim.ok, false);
  assert.equal(ruim.erro, 'stdin_invalido');
});

// ───────────────────────────── GM-23 T2 (REQ-POU-1, review r1 MAJOR): TODA camada que lê a medição aplica `leiturasDepoisDoClear`
const PAINEL = join(AQUI, '..', 'scripts', 'painel.mjs');
const CARTAO = join(AQUI, '..', 'scripts', 'cartao-sessao.mjs');
const pousarPeloCli = (r, sessao) => spawnSync(process.execPath, [LOOP, 'pousar', '--entrega', 'GM-77', '--sessao', sessao], { cwd: r, encoding: 'utf8', timeout: 60_000, env: { ...process.env, GABARITO_POUSO_X: '50' } });
/** GM-26 T5 r1 (MAJOR 2, emenda 7): a leitura própria sem base é conversa suja, e o `pousar` espera o `decidido`; só a PREPARAÇÃO o registra (antes do pouso, nunca entre o /clear e a asserção). */
const pousarPreparado = (r, sessao) => {
  const d = spawnSync(process.execPath, [LOOP, 'decidido', '--nada', '--entrega', 'GM-77', '--sessao', sessao], { cwd: r, encoding: 'utf8', timeout: 60_000, env: { ...process.env, GABARITO_POUSO_X: '50' } });
  assert.equal(d.status, 0, d.stdout + d.stderr);
  return pousarPeloCli(r, sessao);
};
const cartaoClear = (r, sessao, ms) => {
  const plug = mkdtempSync(join(tmpdir(), 'plug-'));
  mkdirSync(join(plug, '.claude-plugin'), { recursive: true });
  writeFileSync(join(plug, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'gabarito-mestre', version: '1.1.0' }));
  const p = spawnSync(process.execPath, [CARTAO, '--hook', '--root', r, '--plugin-root', plug, '--agora', new Date(ms).toISOString()], {
    cwd: r, encoding: 'utf8', input: JSON.stringify({ session_id: sessao, source: 'clear', hook_event_name: 'SessionStart', cwd: r }),
    env: { ...process.env, GABARITO_INSTALLED_PLUGINS: '/nao/existe.json' },
  });
  assert.equal(p.status, 0, p.stderr);
};
const painelCli = (r, sessao) => {
  const p = spawnSync(process.execPath, [PAINEL, 'estado', '--sessao', sessao], { cwd: r, encoding: 'utf8', input: '', timeout: 60_000, env: { ...process.env, GABARITO_POUSO_X: '50' } });
  return JSON.parse(p.stdout.trim().split('\n').filter(Boolean).pop());
};

test('P9 painel-e-proxima-apos-clear-com-leitura-velha (#62): leitura de 61 % de ANTES do /clear da mesma sessão (cartão real) ⇒ nem `proxima` nem `painel.mjs` pedem limpar a conversa (nem ligar o loop antes de limpar); o controle sem clear pede', () => {
  const origem = { fluxo: { resolvidoEm: '2026-11-01T00:00:00Z' } };
  // o pedido de /clear (e o "ligar o loop antes de limpar"); o item solto "ligar o loop automático: sem ele nada retoma" é outro e não entra
  const pedeLimpar = (est) => est.estado.depende.some((i) => i.motivo === 'limpar a conversa' || /antes de limpar a conversa/.test(i.motivo));
  // controle: pouso aceito, leitura própria em 61 %, sem clear ainda ⇒ o painel pede (a leitura vale)
  const c = repo({ origem, eventos: FRONTEIRA.slice(0, 4) });
  gravaContexto(c.r, 'sessao-p', 61);
  assert.equal(pousarPreparado(c.r, 'sessao-p').status, 0);
  assert.equal(pedeLimpar(painelCli(c.r, 'sessao-p')), true, 'controle: sem clear a leitura de 61 % pede');
  // o cenário da sonda: leitura 30 s atrás, pousar, /clear da MESMA sessão pelo cartão real depois do pouso
  const { r, dir } = repo({ origem, eventos: FRONTEIRA.slice(0, 4) });
  mkdirSync(join(r, '.harness', 'contexto'), { recursive: true });
  writeFileSync(join(r, '.harness', 'contexto', 'sessao-p.json'), JSON.stringify({ percent: 61, fonte: 'mod', em: new Date(Date.now() - 30_000).toISOString() }));
  assert.equal(pousarPreparado(r, 'sessao-p').status, 0);
  const ult = Math.max(...diario.ler(dir).map((e) => Date.parse(e.ts)));
  cartaoClear(r, 'sessao-p', Math.max(ult, Date.now()) + 1);
  const px = proxima(r, 'sessao-p');
  assert.equal(px.sinais.percent, null, `proxima: a leitura de antes do clear não vale: ${JSON.stringify(px)}`);
  assert.notEqual(px.acao.tipo, 'pousar');
  const pn = painelCli(r, 'sessao-p');
  assert.equal(pn.ok, true, JSON.stringify(pn));
  assert.equal(pedeLimpar(pn), false, `painel contradiz o proxima: ${JSON.stringify(pn.estado.depende)}`);
});

test('medicaoDoPouso-sem-eventos-le-o-diario (T2 r1): sem `eventos` a leitura de antes do /clear não vale; diário ilegível ⇒ nenhuma leitura (falha fechada); `eventos: null` explícito é o único "sem filtro"', async () => {
  const { percentDaSessao } = await import('../scripts/loop.mjs');
  const origem = { fluxo: { resolvidoEm: '2026-11-01T00:00:00Z' } };
  const { r, dir } = repo({ origem, eventos: [['sessao.inicio', { origem: 'clear' }, 'sessao-p']] });
  const agora = Date.now();
  writeFileSync(join(r, '.harness', 'contexto-x'), '');
  mkdirSync(join(r, '.harness', 'contexto'), { recursive: true });
  const grava = (emMs) => writeFileSync(join(r, '.harness', 'contexto', 'sessao-p.json'), JSON.stringify({ percent: 61, fonte: 'mod', em: new Date(emMs).toISOString() }));
  grava(agora - 300_000 + 290_000); // 10 s atrás: o clear do repo() foi gravado em Date.now() - 600 s + 1 s ⇒ a leitura é POSTERIOR
  assert.equal(medicaoDoPouso(r, 'sessao-p', 50, agora).leituras.length, 1, 'leitura depois do clear vale');
  assert.equal(percentDaSessao(r, 'sessao-p', agora), 61);
  grava(agora - 700_000); // antes do clear
  assert.equal(medicaoDoPouso(r, 'sessao-p', 50, agora + 600_000).leituras.length, 0, 'leitura antes do clear não vale, sem passar eventos');
  assert.equal(medicaoDoPouso(r, 'sessao-p', 50, agora + 600_000, null).leituras.length, 1, 'null explícito: sem filtro');
  // diário ilegível: linha que não é JSON
  grava(agora - 5_000);
  writeFileSync(join(dir, 'events.lixo.jsonl'), 'isto não é json\n');
  assert.equal(medicaoDoPouso(r, 'sessao-p', 50, agora).leituras.length, 0, 'diário ilegível ⇒ falha fechada, não sucesso silencioso');
  assert.equal(percentDaSessao(r, 'sessao-p', agora), null);
});

// GM-23 T2 (review r2, MAJOR): sem `eventos`, a medição lê SÓ o diário da entrega da branch (`contexto()`, a mesma do `proxima`), nunca a união das entregas.
const pedeLimparR2 = (est) => est.estado.depende.some((i) => i.motivo === 'limpar a conversa' || /antes de limpar a conversa/.test(i.motivo));
const pedidoDoProxima = (px) => px.acao.tipo === 'pousar' || px.acao.tipo === 'esperar';

test('r2-diario-quebrado-de-OUTRA-entrega: painel e proxima concordam (ambos pedem o /clear); o /clear da própria entrega fecha nos dois', () => {
  const origem = { fluxo: { resolvidoEm: '2026-11-01T00:00:00Z' } };
  const { r, dir } = repo({ origem, eventos: FRONTEIRA.slice(0, 4) });
  mkdirSync(join(r, '.harness', 'contexto'), { recursive: true });
  writeFileSync(join(r, '.harness', 'contexto', 'sessao-p.json'), JSON.stringify({ percent: 61, fonte: 'mod', em: new Date(Date.now() - 30_000).toISOString() }));
  armaLoop(r, 'sessao-p');
  assert.equal(pousarPreparado(r, 'sessao-p').status, 0);
  const outra = join(r, '.harness', 'entregas', 'GM-99');
  mkdirSync(outra, { recursive: true });
  writeFileSync(join(outra, 'events.velho.jsonl'), 'isto não é json\n');
  const px = proxima(r, 'sessao-p');
  assert.equal(px.sinais.percent, 61, `proxima lê a própria entrega e vê a leitura: ${JSON.stringify(px.sinais)}`);
  const pn = painelCli(r, 'sessao-p');
  assert.equal(pn.ok, true, JSON.stringify(pn));
  assert.equal(pedeLimparR2(pn), true, `painel cego pelo diário de OUTRA entrega: ${JSON.stringify(pn.estado.depende)}`);
  // o /clear da PRÓPRIA entrega, depois da leitura, fecha nos dois (a medição não ficou sem filtro)
  const ult = Math.max(...diario.ler(dir).map((e) => Date.parse(e.ts)));
  cartaoClear(r, 'sessao-p', Math.max(ult, Date.now()) + 1);
  const px2 = proxima(r, 'sessao-p');
  assert.equal(px2.sinais.percent, null);
  assert.equal(pedeLimparR2(painelCli(r, 'sessao-p')), false, 'painel aplica o /clear da própria entrega');
  assert.notEqual(px2.acao.tipo, 'pousar');
  assert.equal(pedidoDoProxima(px), true);
});

test('r2-clear-gravado-em-OUTRA-entrega: não muda a decisão do painel em relação ao proxima (os dois ignoram)', () => {
  const origem = { fluxo: { resolvidoEm: '2026-11-01T00:00:00Z' } };
  const { r, dir } = repo({ origem, eventos: FRONTEIRA.slice(0, 4) });
  mkdirSync(join(r, '.harness', 'contexto'), { recursive: true });
  writeFileSync(join(r, '.harness', 'contexto', 'sessao-p.json'), JSON.stringify({ percent: 61, fonte: 'mod', em: new Date(Date.now() - 30_000).toISOString() }));
  armaLoop(r, 'sessao-p');
  assert.equal(pousarPreparado(r, 'sessao-p').status, 0);
  const ult = Math.max(...diario.ler(dir).map((e) => Date.parse(e.ts)));
  const outra = join(r, '.harness', 'entregas', 'GM-99');
  mkdirSync(outra, { recursive: true });
  const ap = diario.append(outra, 'sessao-p', { ts: new Date(Math.max(ult, Date.now()) + 1).toISOString(), autor: 't@t.test', sessao: 'sessao-p', agente: 'orquestrador', tipo: 'sessao.inicio', dados: { origem: 'clear' } });
  assert.ok(ap.ok, JSON.stringify(ap));
  const px = proxima(r, 'sessao-p');
  const pn = painelCli(r, 'sessao-p');
  assert.equal(px.sinais.percent, 61, 'proxima não vê o clear de outra entrega');
  assert.equal(pedeLimparR2(pn), true, `painel diverge do proxima: ${JSON.stringify(pn.estado.depende)}`);
});

test('r2-sem-entrega-resolvivel-e-diario-ilegivel-da-entrega: sem branch de entrega a leitura vale (sem diário a aplicar); diário DA entrega ilegível ⇒ nenhuma leitura (o proxima falha)', () => {
  const origem = { fluxo: { resolvidoEm: '2026-11-01T00:00:00Z' } };
  const { r, dir } = repo({ origem, branch: 'main', eventos: [['sessao.inicio', { origem: 'clear' }, 'sessao-p']] });
  mkdirSync(join(r, '.harness', 'contexto'), { recursive: true });
  writeFileSync(join(r, '.harness', 'contexto', 'sessao-p.json'), JSON.stringify({ percent: 61, fonte: 'mod', em: new Date(Date.now() - 700_000 + 5_000).toISOString() }));
  const agora = Date.now() - 700_000 + 10_000;
  assert.equal(medicaoDoPouso(r, 'sessao-p', 50, agora).leituras.length, 1, 'fora de branch de entrega: sem diário, a leitura vale');
  const g2 = repo({ origem, eventos: [] });
  mkdirSync(join(g2.r, '.harness', 'contexto'), { recursive: true });
  writeFileSync(join(g2.r, '.harness', 'contexto', 'sessao-p.json'), JSON.stringify({ percent: 61, fonte: 'mod', em: new Date().toISOString() }));
  writeFileSync(join(g2.dir, 'events.lixo.jsonl'), 'isto não é json\n');
  assert.equal(medicaoDoPouso(g2.r, 'sessao-p', 50).leituras.length, 0, 'diário da PRÓPRIA entrega ilegível ⇒ falha fechada');
  const px = spawnSync(process.execPath, [LOOP, 'proxima', '--entrega', 'GM-77', '--sessao', 'sessao-p'], { cwd: g2.r, encoding: 'utf8', timeout: 60_000 });
  assert.notEqual(px.status, 0, 'o proxima também não decide com o diário da entrega ilegível');
  assert.ok(dir);
});

// ───────────────────────────── GM-26 T9 (REQ-TOK-1, REQ-POU-1): o painel e o `proxima` leem o limite em tokens pela MESMA função (`contextoDaSessao`)
const M1 = 1_000_000;
/** A leitura do mod como o GM-26 a grava: `percent` do motor mais `tokens` e `janela`; `campos` soma ou troca chaves (`aguardando`, `percent: undefined` a tira). */
const gravaTokens = (r, sessao, campos) => {
  mkdirSync(join(r, '.harness', 'contexto'), { recursive: true });
  const j = { percent: 10, fonte: 'mod', em: new Date().toISOString(), ...campos };
  for (const k of Object.keys(j)) if (j[k] === undefined) delete j[k];
  writeFileSync(join(r, '.harness', 'contexto', `${sessao}.json`), JSON.stringify(j));
};
const gravaBase = (r, sessao, tokens, janela) => {
  mkdirSync(join(r, '.harness', 'contexto'), { recursive: true });
  writeFileSync(join(r, '.harness', 'contexto', `base.${sessao}.json`), JSON.stringify({ tokens, janela, em: new Date().toISOString() }));
};
/** `painel.mjs texto --agentes` e `estado --agentes` (o que o mod roda), com o `percent` do stdin do mod em `percentMod`. */
const painelComMod = (r, sessao, percentMod = 10) => {
  const entrada = JSON.stringify({ session_id: sessao, agentes: [], sessao: { percent: percentMod } });
  const rodar = (sub) => {
    const p = spawnSync(process.execPath, [PAINEL, sub, '--agentes', ...(sub === 'texto' ? ['--largura', '110'] : [])], { cwd: r, encoding: 'utf8', input: entrada, timeout: 60_000, env: { ...process.env, GABARITO_POUSO_X: '50' } });
    assert.equal(p.status, 0, p.stdout + p.stderr);
    return p.stdout;
  };
  return { estado: JSON.parse(rodar('estado')).estado, texto: rodar('texto') };
};
const linhaCtx = (texto) => texto.split('\n').find((l) => /^(│ {2}|\S+ )ctx/.test(l)) ?? '';
const origemT9 = { fluxo: { resolvidoEm: '2026-11-01T00:00:00Z' } };

test('painel-limite-em-tokens: janela de 1 milhão e 150 mil tokens ⇒ "pouso em 20%" (200 mil), a MESMA x do `proxima` real; com 200 mil, hora de pousar', () => {
  const { r } = repo({ origem: origemT9, eventos: FRONTEIRA });
  gravaTokens(r, 'sessao-p', { percent: 15, tokens: 150_000, janela: M1 });
  gravaBase(r, 'sessao-p', 60_000, M1);
  armaLoop(r, 'sessao-p');
  const px = proxima(r, 'sessao-p');
  const p = painelComMod(r, 'sessao-p', 15);
  assert.equal(px.sinais.x, 20, JSON.stringify(px.sinais));
  assert.equal(p.estado.equipe.lider.x, px.sinais.x, 'o painel e o proxima mostram o mesmo limite');
  assert.match(linhaCtx(p.texto), /ctx █+░+ 15% · pouso em 20% {3}tok/, p.texto);
  assert.equal(p.estado.agora.orquestrador.pousar, false);
  // 200 mil tokens = 20 % exatos: hora de pousar, no painel e no proxima
  gravaTokens(r, 'sessao-p', { percent: 20, tokens: 200_000, janela: M1 });
  const px2 = proxima(r, 'sessao-p');
  const p2 = painelComMod(r, 'sessao-p', 20);
  assert.equal(px2.sinais.percent, 20);
  assert.equal(p2.estado.agora.orquestrador.pousar, true);
  assert.match(linhaCtx(p2.texto), /ctx █+░+ 20% · pouso em 20% · hora de pousar/, p2.texto);
  assert.equal(px2.acao.tipo, 'pousar');
});

test('painel-limite-em-tokens-config: o limite da config de origin (`contexto.max_tokens`) chega ao painel pela mesma leitura do `proxima`', () => {
  const { r } = repo({ origem: { ...origemT9, contexto: { max_tokens: 100_000 } }, eventos: FRONTEIRA });
  gravaTokens(r, 'sessao-p', { percent: 5, tokens: 50_000, janela: M1 });
  gravaBase(r, 'sessao-p', 30_000, M1);
  const px = proxima(r, 'sessao-p');
  const p = painelComMod(r, 'sessao-p', 5);
  assert.equal(px.sinais.x, 10);
  assert.equal(p.estado.equipe.lider.x, 10);
  assert.match(linhaCtx(p.texto), /pouso em 10%/);
});

test('painel-aguardando-diz-medindo: leitura `aguardando` sem percent (o mod mede o 1º turno) ⇒ "ctx medindo", nunca 0 %, e sem "pouso em" (X_NUNCA)', () => {
  const { r } = repo({ origem: origemT9, eventos: FRONTEIRA });
  gravaTokens(r, 'sessao-p', { percent: undefined, aguardando: true });
  armaLoop(r, 'sessao-p');
  const px = proxima(r, 'sessao-p');
  assert.equal(px.sinais.percent, null, 'o proxima também não mede nada');
  const p = painelComMod(r, 'sessao-p', 0); // o stdin do mod diz 0: o painel não o repete
  const l = linhaCtx(p.texto);
  assert.match(l, /ctx medindo {3}tok/, p.texto);
  assert.doesNotMatch(l, /0%|pouso em|hora de pousar|[█░]/);
  assert.equal(p.estado.agora.orquestrador.contexto, null);
  assert.equal(p.estado.agora.orquestrador.pousar, false);
  assert.equal(p.estado.pousoPendente.pendente, false, 'medindo não pede /clear');
});

test('painel-x-nunca-nao-mostra-pouso: base conhecida e nenhum veredito (a fronteira atual não pousa) ⇒ o `proxima` não pousa e o painel não desenha "pouso em" nem hora de pousar', () => {
  const { r } = repo({ origem: origemT9, eventos: [['task.iniciada', { task: 'T1', papel: 'implementador' }]] });
  gravaTokens(r, 'sessao-p', { percent: 25, tokens: 250_000, janela: M1 });
  gravaBase(r, 'sessao-p', 60_000, M1);
  const px = proxima(r, 'sessao-p');
  assert.notEqual(px.acao.tipo, 'pousar', JSON.stringify(px.acao));
  const p = painelComMod(r, 'sessao-p', 25);
  const l = linhaCtx(p.texto);
  assert.match(l, /ctx █+░+ 25%/, p.texto);
  assert.doesNotMatch(l, /pouso em|hora de pousar/);
  assert.equal(p.estado.agora.orquestrador.pousar, false);
});

test('painel-base-alta: a conversa seguinte repetiu a base alta ⇒ o `proxima` para com `contexto_base_alto` e o painel mostra 1 linha com o mesmo motivo (`textoBaseAlta`); com uma só base alta (limpa uma vez) ou com task entre as duas, nenhuma', () => {
  const ALTA = { base: 140_000, limite: 150_000, janela: 200_000 };
  const esperado = `contexto: ${textoBaseAlta(ALTA, CONTEXTO_PADRAO)}`;
  const cena = (eventos) => {
    const { r } = repo({ origem: { ...origemT9, gates: { suites: ["echo '# pass 1'"] }, loop: { slots: 2 } }, eventos });
    gravaTokens(r, 'sessao-p', { percent: 70, tokens: 140_000, janela: 200_000 });
    gravaBase(r, 'sessao-p', 140_000, 200_000);
    return { r, p: painelComMod(r, 'sessao-p', 70) };
  };
  const duas = cena([['contexto.base_alta', ALTA, 'sessao-velha'], ['contexto.base_alta', ALTA, 'sessao-p']]);
  const px = proxima(duas.r, 'sessao-p');
  assert.equal(px.acao.motivo, 'contexto_base_alto', JSON.stringify(px.acao));
  assert.equal(px.acao.saida, esperado.slice('contexto: '.length), 'o painel usa o texto do `proxima`, nenhum outro');
  assert.deepEqual(duas.p.estado.atencao.filter((a) => /^contexto: base de/.test(a)), [esperado]);
  assert.ok(duas.p.texto.includes('contexto: base de 140.000 tokens deixa menos de 40.000'), duas.p.texto);
  const uma = cena([['contexto.base_alta', ALTA, 'sessao-p']]);
  assert.equal(uma.p.estado.atencao.some((a) => /^contexto: base de/.test(a)), false, 'a 1ª base alta limpa; não para');
  const comTask = cena([['contexto.base_alta', ALTA, 'sessao-velha'], ['task.iniciada', { task: 'T1', papel: 'implementador' }], ['contexto.base_alta', ALTA, 'sessao-p']]);
  assert.equal(comTask.p.estado.atencao.some((a) => /^contexto: base de/.test(a)), false, 'task entre as duas: não repete');
});

test('painel-leitura-antiga-igual: leitura sem tokens nem janela (a do mod antigo) vale o x do ambiente (50 %) no painel e no `proxima`, como antes', () => {
  const { r } = repo({ origem: origemT9, eventos: FRONTEIRA });
  gravaTokens(r, 'sessao-p', { percent: 61 });
  armaLoop(r, 'sessao-p');
  const px = proxima(r, 'sessao-p');
  assert.equal(px.sinais.x, 50);
  const p = painelComMod(r, 'sessao-p', 61);
  assert.equal(p.estado.equipe.lider.x, 50);
  assert.match(linhaCtx(p.texto), /ctx █+░+ 61% · pouso em 50% · hora de pousar/, p.texto);
  gravaTokens(r, 'sessao-p', { percent: 19 });
  const baixo = painelComMod(r, 'sessao-p', 19);
  assert.match(linhaCtx(baixo.texto), /ctx █+░+ 19% · pouso em 50% {3}tok/, baixo.texto);
});

// GM-26 T9 (review r1, MAJOR): o item do DEPENDE desenha o teto pelo MESMO limite em tokens da linha ctx e do `proxima` (`xDe`), nunca pelo `x` do ambiente
const tetoDoDepende = (texto) => {
  const l = texto.split('\n').find((x) => /limpar a conversa: contexto em/.test(x)) ?? '';
  return { linha: l, teto: /teto (\d+) %/.exec(l)?.[1] };
};
test('depende-teto-do-limite-em-tokens: 220 mil tokens em janela de 1 milhão, sem base ⇒ "teto 20 %" no DEPENDE desenhado, igual ao `x` do `proxima` e à linha ctx', () => {
  const { r } = repo({ origem: origemT9, eventos: [['task.iniciada', { task: 'T1', papel: 'implementador' }]] });
  gravaTokens(r, 'sessao-p', { percent: 22, tokens: 220_000, janela: M1 });
  armaLoop(r, 'sessao-p');
  const px = proxima(r, 'sessao-p');
  assert.equal(px.sinais.x, 20, JSON.stringify(px.sinais));
  const p = painelComMod(r, 'sessao-p', 22);
  assert.match(linhaCtx(p.texto), /pouso em 20%/, p.texto);
  const d = tetoDoDepende(p.texto);
  assert.equal(d.teto, String(px.sinais.x), `o DEPENDE usa o x do proxima: ${d.linha}\n${p.texto}`);
  assert.equal(p.estado.depende.some((i) => /\(teto 20 %\)/.test(i.motivo)), true, JSON.stringify(p.estado.depende));
});

test('depende-teto-base-alta-na-1a-vez: 140 mil de base em janela de 200 mil (limpa uma vez) ⇒ "teto 70 %" no DEPENDE, a mesma x da linha ctx e do `proxima`', () => {
  const ALTA = { base: 140_000, limite: 150_000, janela: 200_000 };
  const { r } = repo({ origem: { ...origemT9, loop: { slots: 2 } }, eventos: [['task.iniciada', { task: 'T1', papel: 'implementador' }], ['contexto.base_alta', ALTA, 'sessao-p']] });
  gravaTokens(r, 'sessao-p', { percent: 70, tokens: 140_000, janela: 200_000 });
  gravaBase(r, 'sessao-p', 140_000, 200_000);
  armaLoop(r, 'sessao-p');
  const px = proxima(r, 'sessao-p');
  const p = painelComMod(r, 'sessao-p', 70);
  const ctx = /pouso em (\d+)%/.exec(linhaCtx(p.texto))?.[1];
  const d = tetoDoDepende(p.texto);
  assert.equal(d.teto, ctx, `DEPENDE e linha ctx com o mesmo teto: ${d.linha}\n${p.texto}`);
  assert.equal(Number(d.teto), px.sinais.x, `DEPENDE e proxima com o mesmo x: ${JSON.stringify(px.sinais)}\n${p.texto}`);
  assert.notEqual(d.teto, '50', 'nunca o x do ambiente');
});
