/**
 * Costura do mod do painel (E4, T10, P9): `mod/painel.mjs` (funções puras) + o CLI REAL `painel.mjs estado --agentes` + o `dist/` do núcleo.
 * O mod em si (hooks, Pane, faixa, relógio, aviso) tem seus testes em `mod/test/gabarito.test.ts` (`claude plugin test`); aqui o que só o node prova:
 * a cadeia `API crua → montarPedido → CLI → interpretarSaida → linhasDaPane/faixaDe` e as funções puras campo a campo (P15).
 *
 * MUTAÇÕES PRESCRITAS: task-10-mut.json da entrega.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { raizSegura } from './_raiz-segura.mjs';
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync, copyFileSync, readdirSync, readFileSync, chmodSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as diario from '../dist/diario.js';
import { acaoDoLoopDoPainel, renderPainel } from '../dist/painel.js';
import {
  caminhoDoTranscript, chaveMod, classeDaFalha, comandoParaPrompt, faixaCortada, faixaDe, inserirComTeto, interpretarSaida, linhasDaPane, montarPedido, PACOTES_FABRICA,
  prefsValidas, PREFS_PADRAO, TETO_TRANSCRIPTS, textoDaFalha, textoDoAviso, umaLinha, USO_GABARITO,
} from '../../mod/painel.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));
const CLI = join(AQUI, '..', 'scripts', 'painel.mjs');
const LOOP = join(AQUI, '..', 'scripts', 'loop.mjs');
const FIXTURE = join(AQUI, 'fixtures', 'transcript-agente.jsonl');
const ROOT = '/opt/gabarito mestre';
const novoTmp = (p) => raizSegura(realpathSync(mkdtempSync(join(tmpdir(), p))));
const g = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const texto = (linhas) => linhas.map((l) => l.map((s) => s.texto).join('')).join('\n');
const cores = (linhas) => new Set(linhas.flatMap((l) => l.map((s) => s.cor ?? null)));

// ─── a costura (P9): costura-mod-cli-ctx-e-parou ───
describe('costura mod → CLI real → mod', () => {
  const montarRepo = () => {
    const base = novoTmp('painel mod costura ');
    const repo = join(base, 'repo');
    mkdirSync(repo);
    g(repo, 'init', '-q', '-b', 'feat/GM-12-costura');
    g(repo, 'config', 'user.email', 't@t'); g(repo, 'config', 'user.name', 't'); g(repo, 'config', 'commit.gpgsign', 'false');
    writeFileSync(join(repo, 'README.md'), 'x\n');
    g(repo, 'add', '-A');
    g(repo, 'commit', '-q', '-m', 'chore: base');
    const dir = join(repo, '.harness', 'entregas', 'GM-12');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'plano.json'), JSON.stringify({
      entrega: 'GM-12',
      tasks: [{ id: 'T1', titulo: 'Primeira', deps: [], arquivos: ['src/t1.txt'] }, { id: 'T2', titulo: 'Segunda', deps: ['T1'], arquivos: ['src/t2.txt'] }],
    }));
    let seq = 0;
    const ev = (tipo, dados) => {
      seq += 1;
      const r = diario.append(dir, 'loop', { ts: new Date(Date.UTC(2026, 10, 9, 12, 0, seq)).toISOString(), autor: 't@t', sessao: 'loop', agente: 'orquestrador', tipo, dados });
      assert.ok(r.ok, `preparo: ${tipo}: ${JSON.stringify(r)}`);
    };
    return { base, repo, dir, ev };
  };
  const cli = (repo, stdin) => {
    const r = spawnSync(process.execPath, [CLI, 'estado', '--agentes'], { cwd: repo, encoding: 'utf8', input: stdin, timeout: 60_000 });
    return { exitCode: r.status, stdout: r.stdout, isStdoutTruncated: false };
  };

  test('costura-mod-cli-ctx-e-parou (P9): ctx da fixture (92.762 ⇒ 93k), nenhuma linha 5h, e com loop.parar a faixa ■ PAROU com botão de liberar T2', () => {
    const m = montarRepo();
    // saídas CRUAS da API do motor: usage só com `seven_day`; lista de agentes; mapa de transcripts do mod
    const usage = { startedAt: 0, context: { window: 200000, percent: 46, tokens: 92762 }, rateLimits: [{ kind: 'seven_day', percentUsed: 9, resetsAt: '2026-11-15T18:00:00.000Z' }] };
    const agentes = [{ id: 'aANON1', type: 'implementador', description: 'T2 implementador', status: 'running' }];
    const sub = join(m.base, 'sessao', 'subagents');
    mkdirSync(sub, { recursive: true });
    copyFileSync(FIXTURE, join(sub, 'agent-aANON1.jsonl'));
    const pedido = montarPedido({ usage, agentes, x: 50, notificacao: null, pacote: null, transcripts: { aANON1: join(sub, 'agent-aANON1.jsonl') } });

    for (const [tipo, dados] of [['task.iniciada', { task: 'T1', papel: 'implementador' }], ['task.concluida', { task: 'T1', sha: 'a'.repeat(40) }],
      ['review.veredito', { task: 'T1', veredito: 'APROVADO', rodada: 1, blocker: 0, major: 0 }], ['task.integrada', { task: 'T1', sha: 'b'.repeat(40) }],
      ['task.iniciada', { task: 'T2', papel: 'implementador' }]]) m.ev(tipo, dados);

    // (A) em voo
    const a = interpretarSaida(cli(m.repo, JSON.stringify(pedido)));
    assert.equal(a.classe, 'ok', JSON.stringify(a));
    const prefs = { preset: 'esquadrao', tema: 'mono', narracao: true, ligado: true };
    const txt = texto(linhasDaPane(a.estado, prefs, 80));
    // GM-14 T18: o CLI passa `fatos` ⇒ render dos 5 blocos (T17, FIEL-11 a): o orquestrador mostra o contexto da sessão; o uso do transcript segue no estado
    // GM-15 T29 (desenho do E4): a linha do contexto do líder com a barra
    assert.match(txt, /^│ {2}ctx █+░+ 46% · pouso em 50% {3}tok \S+$/m, txt);
    assert.equal(a.estado.equipe.agentes.find((x) => x.task === 'T2' && x.vivo)?.ctxTok, 92762, 'o ctx da fixture (92.762) chega ao estado pelo CLI real');
    // GM-15 T33 (g.10, D-G7: o Claude não tem mais limite de 5 h): rateLimits sem five_hour ⇒ o campo 5h é OMITIDO (nunca `5h ?`, barra nem 0%); o 7d segue
    assert.match(txt, /^│ {2}7d █░{9} 9%$/m, txt);
    assert.doesNotMatch(txt, /\b5h\b/, 'rateLimits sem five_hour ⇒ nenhum campo de 5h');
    assert.equal(a.estado.equipe.lider.d7, 9, 'seven_day (9) chega ao líder no estado');
    // GM-14 T18: o estado novo traz o item "nada depende de você" (T13/T17, D-P13). `faixaDe` do mod (mod/painel.mjs, T20) ainda o lê como
    // pendência ("depende de você: nada depende de você"): defeito de costura relatado à T20, fora dos arquivos da T18. Aqui só o que o CLI entrega.
    assert.deepEqual(a.estado.depende.map((i) => i.motivo), ['nada depende de você']);

    // (B) o loop PARA pelo CLI real do loop, com T2 no teto
    for (const [tipo, dados] of [['task.concluida', { task: 'T2', sha: 'c'.repeat(40) }],
      ['review.veredito', { task: 'T2', veredito: 'REPROVADO', rodada: 1, blocker: 0, major: 1 }], ['task.iniciada', { task: 'T2', papel: 'correcao' }],
      ['task.concluida', { task: 'T2', sha: 'd'.repeat(40) }], ['review.veredito', { task: 'T2', veredito: 'REPROVADO', rodada: 2, blocker: 0, major: 1 }]]) m.ev(tipo, dados);
    const p = spawnSync(process.execPath, [LOOP, 'parar', 'teto_rodadas'], { cwd: m.repo, encoding: 'utf8' });
    assert.equal(p.status, 0, p.stdout + p.stderr);
    const b = interpretarSaida(cli(m.repo, JSON.stringify(pedido)));
    assert.equal(b.classe, 'ok', JSON.stringify(b));
    const f = faixaDe(b.estado, false, null, { root: ROOT });
    assert.match(f.texto, /^■ PAROU .+teto de rodadas de review em T2/);
    assert.equal(f.cor, 'error');
    assert.equal(f.comando, '/gabarito-mestre:liberar T2');
    assert.equal(f.rotulo, 'aprovar');
    assert.equal(chaveMod(b.estado), `GM-12|${b.estado.parar.chave}`);
    assert.match(texto(linhasDaPane(b.estado, prefs, 80)), /PAROU/);
  });

  test('sem-plano-fase-zero-sem-loop (GM-14 T18): branch com ID e sem plano.json ⇒ o CLI real devolve ok e o mod lê classe `ok`, nunca `sem_loop`', () => {
    const base = novoTmp('painel mod sem loop ');
    const repo = join(base, 'repo');
    mkdirSync(repo);
    g(repo, 'init', '-q', '-b', 'feat/GM-12-x');
    g(repo, 'config', 'user.email', 't@t'); g(repo, 'config', 'user.name', 't');
    const r = interpretarSaida(cli(repo, JSON.stringify(montarPedido({ usage: null, agentes: [], x: 50, notificacao: null, pacote: null, transcripts: {} }))));
    assert.equal(r.classe, 'ok', JSON.stringify(r));
    assert.equal(r.estado.modo, 'projeto', 'branch com ID mas sem 2º fato: entrega não identificada');
  });
});

// ─── montarPedido: cada campo lido (P15) ───
describe('montarPedido', () => {
  const USO = { context: { window: 200000, percent: 37, tokens: 74000 }, rateLimits: [{ kind: 'five_hour', percentUsed: 11 }, { kind: 'seven_day', percentUsed: 9 }] };
  const base = (o = {}) => montarPedido({ usage: USO, agentes: [], x: 35, notificacao: null, pacote: null, transcripts: {}, ...o });

  test('x-e-limites-no-stdin: percent, tokens, window, h5, d7 e x; cada um trocado muda o pedido', () => {
    assert.deepEqual(base().sessao, { percent: 37, tokens: 74000, window: 200000, h5: 11, d7: 9, x: 35, notificacao: null, pacote: null });
    assert.equal(base({ usage: { ...USO, context: { window: 1, percent: 2, tokens: 3 } } }).sessao.percent, 2);
    assert.equal(base({ usage: { ...USO, context: { window: 1, percent: 2, tokens: 3 } } }).sessao.tokens, 3);
    assert.equal(base({ usage: { ...USO, context: { window: 1, percent: 2, tokens: 3 } } }).sessao.window, 1);
    assert.equal(base({ usage: { ...USO, rateLimits: [{ kind: 'five_hour', percentUsed: 80 }, { kind: 'seven_day', percentUsed: 9 }] } }).sessao.h5, 80);
    assert.equal(base({ usage: { ...USO, rateLimits: [{ kind: 'five_hour', percentUsed: 11 }, { kind: 'seven_day', percentUsed: 64 }] } }).sessao.d7, 64);
    assert.equal(base({ x: 20 }).sessao.x, 20);
    assert.deepEqual(base({ notificacao: { ts: '2026-11-09T17:00:00.000Z' } }).sessao.notificacao, { ts: '2026-11-09T17:00:00.000Z' });
    assert.deepEqual(base({ notificacao: { motivo: 'no-channel' } }).sessao.notificacao, { motivo: 'no-channel' });
    assert.equal(base({ pacote: 'galaxia' }).sessao.pacote, 'galaxia');
  });

  test('h5/d7 ausentes ⇒ null, nunca 0; não finito ⇒ null; sem usage ⇒ tudo null', () => {
    const so7 = base({ usage: { ...USO, rateLimits: [{ kind: 'seven_day', percentUsed: 9 }] } }).sessao;
    assert.equal(so7.h5, null);
    assert.equal(so7.d7, 9);
    assert.equal(base({ usage: { ...USO, rateLimits: [] } }).sessao.d7, null);
    assert.equal(base({ usage: { ...USO, rateLimits: 'x' } }).sessao.h5, null);
    assert.equal(base({ usage: { ...USO, rateLimits: [{ kind: 'five_hour', percentUsed: 'muito' }] } }).sessao.h5, null);
    assert.equal(base({ usage: { context: { percent: Number.NaN, tokens: Infinity, window: '200' } } }).sessao.percent, null);
    assert.equal(base({ usage: { context: { percent: Number.NaN, tokens: Infinity, window: '200' } } }).sessao.tokens, null);
    assert.equal(base({ usage: { context: { percent: Number.NaN, tokens: Infinity, window: '200' } } }).sessao.window, null);
    for (const u of [null, undefined, 'x', 3]) assert.deepEqual(base({ usage: u }).sessao, { percent: null, tokens: null, window: null, h5: null, d7: null, x: 35, notificacao: null, pacote: null });
  });

  test('sem `modelo` no pedido (D-M3): a sessão só tem as 8 chaves', () => {
    assert.deepEqual(Object.keys(base().sessao).sort(), ['d7', 'h5', 'notificacao', 'pacote', 'percent', 'tokens', 'window', 'x']);
    assert.deepEqual(Object.keys(base()).sort(), ['agentes', 'sessao']);
  });

  test('agentes: campos mapeados, transcript do mapa por id, só objetos com id; lista inválida ⇒ null (nunca [])', () => {
    const lista = [{ id: 'a1', type: 'implementador', description: 'T2 implementador', status: 'running', parentId: 'zz' }, null, 'x', { id: 7 }, { id: 'a2', type: 'revisor', description: 'T2 revisor', status: 'idle' }];
    const p = base({ agentes: lista, transcripts: { a1: '/s/subagents/agent-a1.jsonl' } });
    assert.deepEqual(p.agentes, [
      { id: 'a1', type: 'implementador', description: 'T2 implementador', status: 'running', transcript: '/s/subagents/agent-a1.jsonl' },
      { id: 'a2', type: 'revisor', description: 'T2 revisor', status: 'idle', transcript: null },
    ]);
    assert.deepEqual(base({ agentes: [] }).agentes, []);
    for (const ruim of [null, undefined, 'não é lista', { id: 'a' }, 3]) assert.equal(base({ agentes: ruim }).agentes, null, `agentes ${JSON.stringify(ruim)} ⇒ null`);
    const herdado = base({ agentes: [{ id: 'constructor', type: 't', description: 'd', status: 's' }, { id: '__proto__', type: 't', description: 'd', status: 's' }], transcripts: {} });
    assert.deepEqual(herdado.agentes.map((a) => a.transcript), [null, null], 'chave herdada do protótipo não é caminho');
    assert.equal(base({ agentes: [{ id: 'a1', type: 1, description: 2, status: 3 }] }).agentes[0].type, '');
  });
});

// ─── interpretarSaida e classeDaFalha ───
describe('interpretarSaida / classeDaFalha / textoDaFalha', () => {
  const ESTADO = { id: 'GM-12', plano: { tasks: [], feitas: 0, total: 0 } };
  const sai = (stdout, exitCode = 0, extra = {}) => ({ exitCode, stdout, isStdoutTruncated: false, ...extra });

  test('ok só com exitCode 0 e ok:true; os avisos e o estado voltam lidos', () => {
    const r = interpretarSaida(sai(`${JSON.stringify({ ok: true, estado: ESTADO, avisos: ['a', 'b'] })}\n`));
    assert.equal(r.classe, 'ok');
    assert.equal(r.estado.id, 'GM-12');
    assert.deepEqual(r.avisos, ['a', 'b']);
    assert.equal(interpretarSaida(sai(JSON.stringify({ ok: true, estado: ESTADO }), 1)).classe, 'ilegivel', 'rc ≠ 0 com ok:true é incoerente');
    assert.equal(interpretarSaida(sai(JSON.stringify({ ok: true, estado: { sem: 'id' }, avisos: [] }))).classe, 'ilegivel', 'estado sem forma');
    assert.equal(interpretarSaida(sai(JSON.stringify({ ok: true, avisos: [] }))).classe, 'ilegivel', 'sem estado');
  });

  test('sem loop: os 3 códigos; qualquer outro erro é `erro` com código e mensagem', () => {
    for (const erro of ['plano_ausente', 'entrega_nao_inferida', 'fora_de_repo']) {
      assert.equal(interpretarSaida(sai(JSON.stringify({ ok: false, erro, mensagem: 'm' }), 1)).classe, 'sem_loop', erro);
    }
    const r = interpretarSaida(sai(JSON.stringify({ ok: false, erro: 'diario_em_escrita', mensagem: 'tente de novo' }), 1));
    assert.deepEqual([r.classe, r.erro, r.mensagem], ['erro', 'diario_em_escrita', 'tente de novo']);
    assert.equal(interpretarSaida(sai(JSON.stringify({ ok: false, erro: 'uso', mensagem: 'x' }), 2)).classe, 'erro');
  });

  test('ilegível: não JSON, JSON não objeto, vazio e stdout truncado (mesmo com JSON válido)', () => {
    for (const s of ['', 'não é json', '[1]', 'null', '"x"', '{"ok":"talvez"}', '{"ok":false}']) assert.equal(interpretarSaida(sai(s)).classe, 'ilegivel', JSON.stringify(s));
    assert.equal(interpretarSaida(sai(JSON.stringify({ ok: true, estado: ESTADO, avisos: [] }), 0, { isStdoutTruncated: true })).classe, 'ilegivel');
    assert.equal(interpretarSaida(undefined).classe, 'ilegivel');
    assert.equal(interpretarSaida(null).classe, 'ilegivel');
  });

  test('classeDaFalha: ≥ 5000 ms decorridos ⇒ timeout; antes ⇒ nao_iniciou', () => {
    assert.equal(classeDaFalha(5000), 'timeout');
    assert.equal(classeDaFalha(12000), 'timeout');
    assert.equal(classeDaFalha(4999), 'nao_iniciou');
    assert.equal(classeDaFalha(0), 'nao_iniciou');
    assert.equal(classeDaFalha(Number.NaN), 'nao_iniciou');
  });

  test('textoDaFalha: uma linha por classe, distintas entre si, mensagem cortada, sem controle', () => {
    const t = {
      timeout: textoDaFalha({ classe: 'timeout' }),
      nao: textoDaFalha({ classe: 'nao_iniciou' }),
      ileg: textoDaFalha({ classe: 'ilegivel' }),
      erro: textoDaFalha({ classe: 'erro', erro: 'diario_em_escrita', mensagem: 'x'.repeat(500) }),
    };
    assert.equal(t.timeout, 'painel: leitura passou de 5 s');
    assert.equal(t.nao, 'painel: node não iniciou');
    assert.equal(t.ileg, 'painel: resposta ilegível');
    assert.match(t.erro, /^painel: diario_em_escrita: x+…?$/);
    assert.ok(t.erro.length <= 160, `mensagem cortada: ${t.erro.length}`);
    assert.equal(new Set(Object.values(t)).size, 4);
    assert.doesNotMatch(textoDaFalha({ classe: 'erro', erro: 'e', mensagem: 'a\x1b[2Jb\nc' }), /[\x00-\x1f]/);
  });
});

// ─── chaveMod / comandoParaPrompt / textoDoAviso ───
describe('chaveMod, comandoParaPrompt, textoDoAviso', () => {
  const parou = (chave, id = 'GM-12') => ({ id, parar: { chave, texto: 'teto de rodadas de review em T2', hora: '14:05', acoes: [] } });

  test('chave-com-id-da-entrega: `<id>|<chave>`; sem Parar ⇒ null', () => {
    assert.equal(chaveMod(parou('parar:s1:7')), 'GM-12|parar:s1:7');
    assert.notEqual(chaveMod(parou('computado:diario_invalido', 'GM-12')), chaveMod(parou('computado:diario_invalido', 'GM-13')));
    assert.equal(chaveMod({ id: 'GM-12', parar: null }), null);
    assert.equal(chaveMod(null), null);
    assert.equal(chaveMod({ id: 'GM-12' }), null);
  });

  test('botao-comando-node-com-raiz: `/…` igual; `node <plugin>/…` ⇒ `! node "<raiz>/…"`; raiz ruim ⇒ null', () => {
    assert.equal(comandoParaPrompt('/gabarito-mestre:liberar T2', ROOT), '/gabarito-mestre:liberar T2');
    assert.equal(comandoParaPrompt('/gabarito-mestre:liberar T2', null), '/gabarito-mestre:liberar T2', '`/…` não depende da raiz');
    assert.equal(comandoParaPrompt('node <plugin>/gates/scripts/entrega.mjs executar --entrega GM-12', ROOT), `! node "${ROOT}/gates/scripts/entrega.mjs" executar --entrega GM-12`);
    for (const ruim of ['/opt/a"b', '/opt/a\nb', '/opt/a\x00b', '/opt/a$b', '/opt/a`b', '/opt/a\\b', '', null, undefined, 3]) {
      assert.equal(comandoParaPrompt('node <plugin>/gates/scripts/entrega.mjs executar --entrega GM-12', ruim), null, `raiz ${JSON.stringify(ruim)}`);
    }
    for (const ruim of [null, undefined, '', 'rm -rf /', 'node /etc/x', 'bash <plugin>/x', '/ok\nruim', 'node <plugin>/a.mjs; rm x', 'node <plugin>/a.mjs $(x)', 3]) {
      assert.equal(comandoParaPrompt(ruim, ROOT), null, `comando ${JSON.stringify(ruim)}`);
    }
  });

  test('textoDoAviso: `gabarito: PAROU <id> · <texto da tabela>`', () => {
    assert.equal(textoDoAviso(parou('c')), 'gabarito: PAROU GM-12 · teto de rodadas de review em T2');
    assert.equal(textoDoAviso({ id: 'GM-9', parar: { texto: 'diário fora da tabela de transições' } }), 'gabarito: PAROU GM-9 · diário fora da tabela de transições');
  });
});

// ─── faixaDe / linhasDaPane / faixaCortada ───
const acao = (rotulo, comando) => ({ rotulo, comando });
const est = (o = {}) => ({
  id: 'GM-12', titulo: 'E4 Painel', pacote: 'Terra Média',
  plano: { tasks: [{ id: 'T1', titulo: 'a', estado: 'integrada', glifo: '✓', deps: [] }, { id: 'T2', titulo: 'b', estado: 'pendente', glifo: '○', deps: ['T1'] }], feitas: 1, total: 2, pct: 50, eta: { hora: '17:42', restanteS: 3600, maisMenosS: 600, n: 3 }, rodadaMedia: null, medianaS: null },
  equipe: { lider: { nome: 'GANDALF', modelo: 'opus', ctx: 36, x: 50, tok: 412000, h5: null, d7: 18, narrativa: 'esperando o loop' }, agentes: [], vivos: 0, revisoresAguardando: [], sombra: { nome: 'ELROND', modelo: 'opus', decisoes: 0, ultima: null } },
  parado: false, parar: null, depende: [], atencao: [], historico: [], ocultos: 0,
  rodape: { ci: { verde: null, execucoesHoje: 0 }, prod: { leituras: 0, alteracoes: 0 }, politica: 'continua' },
  notificacao: null, qualidade: { rodadaMedia: null, mortas: null },
  ...o,
});
const PAROU = () => est({ parado: true, parar: { motivo: 'teto_rodadas', texto: 'teto de rodadas de review em T2', acoes: [acao('aprovar', '/gabarito-mestre:liberar T2'), acao('recusar', null)], hora: '14:05', chave: 'parar:s1:7', emVoo: [], alteracoes: 0 } });
const DEP = (...itens) => est({ depende: itens.map(([motivo, acoes]) => ({ nivel: 'dono', motivo, acoes })) });

describe('faixaDe', () => {
  test('PAROU: texto com hora e motivo, cor error, botão da 1ª ação COM comando; qualquer Pane', () => {
    for (const pane of [true, false]) {
      const f = faixaDe(PAROU(), pane, null, { root: ROOT });
      assert.deepEqual([f.texto, f.cor, f.comando, f.rotulo], ['■ PAROU 14:05 teto de rodadas de review em T2', 'error', '/gabarito-mestre:liberar T2', 'aprovar']);
    }
    const e = PAROU();
    e.parar.acoes = [acao('veja', null), acao('depois', '/x:y 1')];
    assert.equal(faixaDe(e, true, null, {}).comando, '/x:y 1', 'pula ação sem comando');
    e.parar.acoes = [acao('veja', null)];
    const f = faixaDe(e, true, null, {});
    assert.deepEqual([f.cor, f.comando, f.rotulo], ['error', null, null], 'sem comando ⇒ sem botão, o PAROU fica');
    e.parar.acoes = [acao('executar', 'node <plugin>/gates/scripts/entrega.mjs executar --entrega GM-12')];
    assert.equal(faixaDe(e, true, null, { root: '/a"b' }).comando, null, 'raiz inválida ⇒ sem botão (D-M4)');
    assert.equal(faixaDe(e, true, null, { root: ROOT }).comando, `! node "${ROOT}/gates/scripts/entrega.mjs" executar --entrega GM-12`);
  });

  test('PAROU com falha de leitura: continua `error` (um Parar visto não some por falha)', () => {
    assert.equal(faixaDe(PAROU(), false, { classe: 'timeout' }, {}).cor, 'error');
    assert.match(faixaDe(PAROU(), false, { classe: 'timeout' }, {}).texto, /^■ PAROU/);
  });

  test('depende de você: motivo do 1º, (+N) dos outros donos, warning, botão do 1º', () => {
    const f = faixaDe(DEP(['emenda #7 em REQ-PNL-4', [acao('aprovar', '/gabarito-mestre:emenda aprovar 7')]], ['loop pausado', [acao('retomar', '/gabarito retomar')]]), true, null, {});
    assert.deepEqual([f.texto, f.cor, f.comando, f.rotulo], ['depende de você: emenda #7 em REQ-PNL-4 (+1)', 'warning', '/gabarito-mestre:emenda aprovar 7', 'aprovar']);
    const um = faixaDe(DEP(['loop pausado', [acao('retomar', '/gabarito retomar')]]), true, null, {});
    assert.equal(um.texto, 'depende de você: loop pausado');
    const tres = faixaDe(DEP(['a', []], ['b', []], ['c', []]), true, null, {});
    assert.equal(tres.texto, 'depende de você: a (+2)');
    assert.deepEqual([tres.comando, tres.rotulo], [null, null]);
    const so = est({ depende: [{ nivel: 'parar', motivo: 'x', acoes: [] }] });
    assert.notEqual(faixaDe(so, true, null, {})?.cor, 'warning', 'item `parar` não é "depende de você"');
  });

  test('nada pendente: Pane visível ⇒ null; Pane fechada ⇒ `<id> N/M · ETA hh:mm` inactive (sem ETA ⇒ `<id> N/M`)', () => {
    assert.equal(faixaDe(est(), true, null, {}), null);
    const f = faixaDe(est(), false, null, {});
    assert.deepEqual([f.texto, f.cor, f.comando], ['GM-12 1/2 · ETA 17:42', 'inactive', null]);
    assert.equal(faixaDe(est({ plano: { ...est().plano, eta: null, feitas: 5, total: 9 } }), false, null, {}).texto, 'GM-12 5/9');
    assert.equal(faixaDe(est({ id: 'PBI-7' }), false, null, {}).texto, 'PBI-7 1/2 · ETA 17:42');
  });

  test('sem estado: falha ⇒ `painel: <falha curta>` warning só com a Pane fechada; sem falha ⇒ null', () => {
    assert.equal(faixaDe(null, false, null, {}), null);
    assert.equal(faixaDe(null, true, { classe: 'ilegivel' }, {}), null);
    const f = faixaDe(null, false, { classe: 'ilegivel' }, {});
    assert.deepEqual([f.texto, f.cor], ['painel: resposta ilegível', 'warning']);
  });

  test('prefs.ligado === false: só a linha de PAROU; o resto passa (Parar nunca em silêncio)', () => {
    assert.equal(faixaDe(PAROU(), true, null, { ligado: false }).cor, 'error');
    assert.equal(faixaDe(DEP(['x', []]), false, null, { ligado: false }), null);
    assert.equal(faixaDe(est(), false, null, { ligado: false }), null);
    assert.equal(faixaDe(DEP(['x', []]), false, null, { ligado: true }).cor, 'warning');
  });

  test('sem ESC no texto da faixa (limpar)', () => {
    const e = PAROU();
    e.parar.texto = 'x\x1b[2Jy\x07z';
    assert.doesNotMatch(faixaDe(e, true, null, {}).texto, /[\x00-\x1f\x7f]/);
    assert.doesNotMatch(faixaDe(est({ id: 'A\x1b[2J' }), false, null, {}).texto, /[\x00-\x1f\x7f]/);
  });
});

describe('faixaCortada', () => {
  test('texto cortado a bodyColumns − colunas(botão) − 1; botão nunca cortado; sem botão, a largura toda', () => {
    const longo = { texto: 'depende de você: ' + 'x'.repeat(100), cor: 'warning', comando: '/a:b', rotulo: 'aprovar' };
    const r = faixaCortada(longo, 60);
    assert.ok(r.texto.length + r.rotulo.length + 2 + 1 <= 60 + 1, `${r.texto.length}`);
    assert.equal(r.rotulo, 'aprovar');
    assert.ok(r.texto.length < longo.texto.length);
    const semBotao = faixaCortada({ ...longo, comando: null, rotulo: null }, 60);
    assert.equal(semBotao.texto.length, 60);
    assert.equal(faixaCortada({ texto: 'curto', cor: 'inactive', comando: null, rotulo: null }, 60).texto, 'curto');
    assert.ok(faixaCortada(longo, 1).texto.length >= 1 && faixaCortada(longo, 0).texto.length >= 1, 'largura inválida ⇒ pelo menos 1 coluna');
  });
});

describe('linhasDaPane', () => {
  const prefs = (o = {}) => ({ preset: 'esquadrao', tema: 'color', narracao: true, ligado: true, ...o });

  test('é o renderPainel do dist na largura pedida (o mod não projeta nada)', () => {
    const l = linhasDaPane(PAROU(), prefs(), 80);
    assert.match(texto(l), /PAROU/);
    assert.ok(l.every((x) => x.every((s) => typeof s.texto === 'string')));
    assert.notDeepEqual(linhasDaPane(PAROU(), prefs({ preset: 'executivo' }), 80).map((x) => x.map((s) => s.texto).join('')), l.map((x) => x.map((s) => s.texto).join('')), 'preset muda o desenho');
    const largura = linhasDaPane(PAROU(), prefs(), 60);
    assert.ok(largura.every((x) => x.reduce((n, s) => n + [...s.texto].length, 0) <= 60), 'respeita a largura');
  });

  test('mono: nenhum segmento com cor; color: com cor', () => {
    assert.deepEqual([...cores(linhasDaPane(PAROU(), prefs({ tema: 'mono' }), 80))], [null]);
    assert.ok(cores(linhasDaPane(PAROU(), prefs({ tema: 'color' }), 80)).has('error'));
  });

  test('largura inválida (0, negativa, NaN) vira 1: nunca lança, nunca devolve vazio sem aviso', () => {
    for (const larg of [0, -5, Number.NaN, undefined]) {
      const l = linhasDaPane(PAROU(), prefs(), larg);
      assert.ok(Array.isArray(l) && l.length > 0, `largura ${larg}`);
      assert.deepEqual(l.map((x) => x.map((s) => s.texto).join('')), linhasDaPane(PAROU(), prefs(), 1).map((x) => x.map((s) => s.texto).join('')), `largura ${larg} = largura 1`);
      assert.ok(linhasDaPane(PAROU(), prefs(), 3).map((x) => x.map((s) => s.texto).join('')).join('') !== l.map((x) => x.map((s) => s.texto).join('')).join(''), 'largura 1 ≠ largura 3');
    }
  });

  test('falha com estado anterior: linha de erro `warning` no topo; o resto `inactive`, menos os segmentos `error` do PAROU', () => {
    const l = linhasDaPane(PAROU(), prefs(), 80, { falha: { classe: 'timeout' } });
    assert.deepEqual(l[0], [{ texto: 'painel: leitura passou de 5 s', cor: 'warning' }]);
    const resto = l.slice(1).flat();
    assert.ok(resto.some((s) => s.cor === 'error'), 'o PAROU mantém `error`');
    assert.ok(resto.every((s) => s.cor === 'error' || s.cor === 'inactive'), `só error/inactive: ${[...new Set(resto.map((s) => s.cor))]}`);
    assert.ok(resto.filter((s) => s.cor === 'inactive').length > 3);
    const semParar = linhasDaPane(est(), prefs(), 80, { falha: { classe: 'ilegivel' } });
    assert.ok(semParar.slice(1).flat().every((s) => s.cor === 'inactive'), 'sem Parar: tudo inactive');
    assert.ok(!cores(semParar).has('error'));
    assert.ok(!semParar[0].some((s) => s.cor === 'error'), 'a linha de erro é warning (D6 reserva `error` ao Parar)');
  });

  test('falha sem estado anterior: só a linha de erro; sem loop: `sem loop nesta branch` inactive; nada ainda: lendo', () => {
    assert.deepEqual(linhasDaPane(null, prefs(), 80, { falha: { classe: 'nao_iniciou' } }), [[{ texto: 'painel: node não iniciou', cor: 'warning' }]]);
    assert.deepEqual(linhasDaPane(null, prefs(), 80, { semLoop: true }), [[{ texto: 'sem loop nesta branch', cor: 'inactive' }]]);
    assert.deepEqual(linhasDaPane(null, prefs({ tema: 'mono' }), 80, { semLoop: true }), [[{ texto: 'sem loop nesta branch' }]]);
    assert.match(texto(linhasDaPane(null, prefs(), 80, {})), /lendo/);
  });

  test('avisos: 1 linha `warning` no alto, `(+N)` com mais de um; a de erro vem antes', () => {
    const um = linhasDaPane(est(), prefs(), 80, { avisos: ['spec: ausente'] });
    assert.deepEqual(um[0], [{ texto: 'painel: aviso: spec: ausente', cor: 'warning' }]);
    const tres = linhasDaPane(est(), prefs(), 80, { avisos: ['a', 'b', 'c'] });
    assert.equal(tres[0][0].texto, 'painel: aviso: a (+2)');
    const ambos = linhasDaPane(est(), prefs(), 80, { avisos: ['a'], falha: { classe: 'timeout' } });
    assert.equal(ambos[0][0].texto, 'painel: leitura passou de 5 s');
    assert.equal(ambos[1][0].texto, 'painel: aviso: a');
    assert.equal(linhasDaPane(est(), prefs(), 80, { avisos: [] }).length, linhasDaPane(est(), prefs(), 80).length, 'sem avisos, sem linha extra');
  });

  test('sem-esc-no-text: ESC e controles nunca chegam ao texto (limpar), nem nas linhas de erro', () => {
    const e = est({ titulo: 'x\x1b[2Jy' });
    e.equipe.lider.narrativa = 'n\x1b[31mn';
    const l = linhasDaPane(e, prefs(), 80, { falha: { classe: 'erro', erro: 'e', mensagem: 'm\x1b[2J' }, avisos: ['a\x1b[2J'] });
    assert.doesNotMatch(texto(l), /[\x00-\x09\x0b-\x1f\x7f]/);
  });

  test('o limpar da Pane é defesa em profundidade: o renderPainel do dist já devolve texto sem controle (prova da mutação equivalente)', () => {
    const e = est({ titulo: 'x\x1b[2Jy' });
    e.equipe.lider.narrativa = 'n\x1b[31mn\x07';
    for (const preset of ['esquadrao', 'executivo']) {
      const cru = renderPainel(e, { preset, tema: 'color', narracao: true, largura: 80 });
      assert.doesNotMatch(cru.map((l) => l.map((s) => s.texto).join('')).join('\n'), /[\x00-\x09\x0b-\x1f\x7f]/, preset);
    }
  });

  test('estado torto ⇒ `painel: não consegui desenhar` em warning (nunca lança)', () => {
    const l = linhasDaPane({ id: 'x' }, prefs(), 80);
    assert.deepEqual(l, [[{ texto: 'painel: não consegui desenhar', cor: 'warning' }]]);
    assert.deepEqual(linhasDaPane({ id: 'x' }, prefs({ tema: 'mono' }), 80), [[{ texto: 'painel: não consegui desenhar' }]]);
  });
});

// ─── T11: comando, sorteio e transcripts (o que só o node prova) ───
describe('T11: pacotes de fábrica e funções puras do comando', () => {
  test('pacotes-fabrica-igual-ao-diretorio: PACOTES_FABRICA = mod/temas/nomes/*.json', () => {
    const dir = readdirSync(join(AQUI, '..', '..', 'mod', 'temas', 'nomes')).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort();
    assert.deepEqual([...PACOTES_FABRICA].sort(), dir);
  });

  test('caminhoDoTranscript: forma exata e recusa de dado torto', () => {
    const ok = { agent_id: 'ag-1', session_id: 'abc-123', transcript_path: '/h/proj/abc-123.jsonl' };
    assert.equal(caminhoDoTranscript(ok), '/h/proj/abc-123/subagents/agent-ag-1.jsonl');
    assert.equal(caminhoDoTranscript({ ...ok, transcript_path: '/x.jsonl' }), '/abc-123/subagents/agent-ag-1.jsonl');
    for (const torto of [{ agent_id: '../../x' }, { agent_id: 'a/b' }, { agent_id: '' }, { agent_id: 'x'.repeat(129) }, { agent_id: 5 }, { session_id: '../s' }, { session_id: 'a.b' }, { session_id: 's'.repeat(129) },
      { session_id: undefined }, { transcript_path: 'rel/x' }, { transcript_path: '' }, { transcript_path: null }, { transcript_path: 3 }, { transcript_path: undefined }]) {
      assert.equal(caminhoDoTranscript({ ...ok, ...torto }), null, JSON.stringify(torto));
    }
    assert.equal(caminhoDoTranscript(null), null);
    assert.equal(caminhoDoTranscript('x'), null);
    assert.equal(caminhoDoTranscript({ ...ok, agent_id: 'a.b_c-D9' }), '/h/proj/abc-123/subagents/agent-a.b_c-D9.jsonl');
  });

  test('inserirComTeto: teto de 64, sai o mais antigo, reinserir mantém a posição', () => {
    assert.equal(TETO_TRANSCRIPTS, 64);
    const m = new Map();
    for (let i = 0; i < 70; i++) inserirComTeto(m, `a${i}`, `/c${i}`);
    assert.equal(m.size, 64);
    assert.deepEqual([...m.keys()].slice(0, 2), ['a6', 'a7']);
    assert.equal([...m.keys()].at(-1), 'a69');
    inserirComTeto(m, 'a6', '/novo');
    assert.equal(m.get('a6'), '/novo');
    assert.equal([...m.keys()][0], 'a6');
    assert.equal(m.size, 64);
    const p = new Map([['x', '1'], ['y', '2']]);
    inserirComTeto(p, 'z', '3', 2);
    assert.deepEqual([...p.keys()], ['y', 'z']);
  });

  test('prefsValidas: ausente, corrompido e campo a campo', () => {
    assert.deepEqual(prefsValidas(undefined), { prefs: PREFS_PADRAO, estado: 'ausente' });
    for (const ruim of [7, 'x', null, [], true]) assert.deepEqual(prefsValidas(ruim), { prefs: PREFS_PADRAO, estado: 'corrompido' }, String(ruim));
    assert.deepEqual(prefsValidas({}), { prefs: PREFS_PADRAO, estado: 'ok' });
    const cheio = { preset: 'executivo', tema: 'mono', narracao: false, ligado: false, pacote: 'herois' };
    assert.deepEqual(prefsValidas(cheio), { prefs: cheio, estado: 'ok' });
    assert.deepEqual(prefsValidas({ ...cheio, preset: 'xx' }).prefs, { ...cheio, preset: 'esquadrao' });
    assert.deepEqual(prefsValidas({ ...cheio, tema: 'xx' }).prefs, { ...cheio, tema: 'color' });
    assert.deepEqual(prefsValidas({ ...cheio, narracao: 'sim' }).prefs, { ...cheio, narracao: true });
    assert.deepEqual(prefsValidas({ ...cheio, ligado: 0 }).prefs, { ...cheio, ligado: true });
    assert.deepEqual(prefsValidas({ ...cheio, pacote: '../x' }).prefs, { ...cheio, pacote: null });
    assert.deepEqual(prefsValidas({ ...cheio, pacote: 9 }).prefs, { ...cheio, pacote: null });
    assert.deepEqual(prefsValidas({ ...cheio, pacote: 'sortear' }).prefs, { ...cheio, pacote: null }, 'sortear é reservado (T22)');
  });

  test('umaLinha: sem controle nem quebra, ≤ 200 colunas', () => {
    assert.equal(umaLinha('a\nb').includes('\n'), false);
    assert.equal(/[\r\n\x1b\u2028\u2029]/.test(umaLinha('x\r\ny\u2028z\x1b[2Jw')), false);
    assert.ok([...umaLinha('z'.repeat(500))].length <= 200);
    assert.equal(umaLinha('painel: color'), 'painel: color');
  });

  test('ajuda-cobre-todos-os-ramos: toda palavra que o comando aceita (varrida do código de painel, chat e gabarito) aparece na USO_GABARITO', () => {
    const MOD = join(AQUI, '..', '..', 'mod');
    const lerMod = (n) => readFileSync(join(MOD, n), 'utf8');
    const corpo = (src, nome) => {
      const i = src.indexOf(`function ${nome}(`);
      assert.ok(i >= 0, `sem função ${nome}`);
      const j = src.indexOf('\n}\n', i);
      return src.slice(i, j);
    };
    const painel = lerMod('painel.mjs'), chat = lerMod('chat.mjs'), gab = lerMod('gabarito.mjs');
    const achadas = new Set();
    for (const m of corpo(painel, 'comandoPainelBruto').matchAll(/\b[ab] === '([a-z]+)'/g)) achadas.add(m[1]);
    for (const m of corpo(painel, 'nomesDoPainel').matchAll(/\bp === (?:'([a-z]+)'|(PACOTE_[A-Z]+))/g)) achadas.add(m[1] ?? painel.match(new RegExp(`const ${m[2]} = '([a-z]+)'`))?.[1]);
    for (const nome of ['PRESETS', 'TEMAS', 'LOCAIS']) for (const m of painel.match(new RegExp(`const ${nome} = (?:Object\\.freeze\\()?\\[([^\\]]*)\\]`))[1].matchAll(/'([a-z]+)'/g)) achadas.add(m[1]);
    for (const m of corpo(chat, 'comandoChat').matchAll(/modo [!=]== '([a-z]+)'/g)) achadas.add(m[1]);
    for (const m of gab.matchAll(/\bacao (?:===|!==) '([a-z]+)'|\bacao\.startsWith\('([a-z]+) '\)/g)) achadas.add(m[1] ?? m[2]);
    assert.ok(achadas.size >= 16, `a varredura achou pouco (${[...achadas].join(' ')})`);
    const faltam = [...achadas].filter((w) => !new RegExp(`(^|[^a-z])${w}([^a-z]|$)`).test(USO_GABARITO));
    assert.deepEqual(faltam, [], `ramos aceitos que a ajuda não cita: ${faltam.join(', ')}`);
  });

  test('USO_GABARITO: ajuda do adotante, cada opção explicada, ≤ 20 linhas de ≤ 80 colunas, sem jargão interno', () => {
    const linhas = USO_GABARITO.split('\n');
    assert.ok(linhas.length <= 20, `linhas: ${linhas.length}`);
    for (const l of linhas) assert.ok([...l].length <= 80, `larga (${[...l].length}): ${l}`);
    const achar = (re) => linhas.find((l) => re.test(l)) ?? assert.fail(`sem linha ${re}`);
    assert.match(`${linhas[0]} ${linhas[1]}`, /^Uso: o painel abre sozinho ao lado, em terminal largo, quando uma entrega começa\.$/);
    assert.match(achar(/^\/gabarito painel {12}/), /abre ou traz de volta; volta a abrir sozinho$/);
    assert.match(USO_GABARITO, /esquadrao {2}detalhado: plano, equipe \(contexto e tokens\n {28}de cada agente\) e histórico/);
    assert.match(achar(/painel executivo/), /executivo {2}resumido/);
    assert.match(achar(/painel color/), /color {6}com cores {2}\(ou: mono, sem cores\)/);
    assert.match(achar(/narracao/), /narracao on\|off {3}liga ou desliga a narração/);
    assert.match(achar(/painel nomes {6}/), /nomes {6}lista os pacotes de nomes; <pacote> troca/);
    assert.match(achar(/nomes sortear/), /nomes sortear {5}volta a sortear os nomes da equipe/);
    assert.match(achar(/painel lateral/), /lateral {4}painel ao lado {2}\(ou: acima, acima da conversa\)/);
    assert.match(achar(/painel ocultar/), /ocultar {4}esconde o painel; PAROU e perguntas ficam/);
    assert.match(achar(/painel mostrar/), /mostrar {4}traz o painel de volta/);
    assert.match(achar(/\/gabarito chat/), /chat cru\|natural {2}linhas de ferramenta cruas ou em linguagem natural/);
    assert.match(achar(/painel ligar/), /volta a abrir sozinho/);
    assert.match(USO_GABARITO, /desligar {3}fecha e não abre sozinho; só o aviso de PAROU\n {28}continua\n/);
    assert.match(achar(/\/gabarito pausar/), /para o trabalho automático da entrega/);
    assert.match(achar(/\/gabarito retomar/), /continua de onde parou/);
    assert.doesNotMatch(USO_GABARITO, new RegExp(['Pane', '\\bmod\\b', 'preset', 'Sombra', 'Workflow' + ' TRUE', 'loop'].join('|'), 'i'));
  });
});

// ─── GM-14 T18 (P1/P9): `painel.mjs estado|texto` pelo CLI REAL em cada fase da trilha (fixtures de `fixtures/trilha/`) ───
describe('costura T18: CLI real em toda fase', { timeout: 180_000 }, () => {
  const TRILHA = join(AQUI, 'fixtures', 'trilha');
  const sha = (b) => createHash('sha256').update(b).digest('hex');
  const INTEGRAR = (task) => [
    ['task.iniciada', { task, papel: 'implementador' }], ['task.concluida', { task, sha: 'a'.repeat(40) }],
    ['review.veredito', { task, veredito: 'APROVADO', rodada: 1, blocker: 0, major: 0 }], ['task.integrada', { task, sha: 'b'.repeat(40) }],
  ];
  /** Materializa a fixture em repo git real: branch, specs (sha REAL dos bytes no lugar do da fixture), plano.json, ledger, painel-medir.json, entregas de `ultimas`. */
  function materializar(fx, { semEventos = false } = {}) {
    const f = fx.fatos;
    const base = novoTmp('painel trilha ');
    const repo = join(base, 'repo');
    mkdirSync(repo);
    g(repo, 'init', '-q', '-b', f.branch);
    g(repo, 'config', 'user.email', 't@t'); g(repo, 'config', 'user.name', 't'); g(repo, 'config', 'commit.gpgsign', 'false');
    writeFileSync(join(repo, 'README.md'), 'x\n');
    const id = /([A-Z]+-\d+)/.exec(f.branch.split('/').pop())?.[1] ?? null;
    const troca = new Map();
    for (const s of f.specs) {
      mkdirSync(join(repo, dirname(s.caminho)), { recursive: true });
      const corpo = `# ${s.titulo}\n\nPBI: ${s.pbi}\n\n${'## seção\n\ntexto\n\n'.repeat(s.secoes)}`;
      writeFileSync(join(repo, s.caminho), corpo);
      troca.set(s.sha256, sha(Buffer.from(corpo)));
    }
    if (f.ledger) { mkdirSync(join(repo, 'docs', 'ledgers'), { recursive: true }); writeFileSync(join(repo, 'docs', 'ledgers', `${id}.md`), `# ${id}\n`); }
    g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'inicio');
    const dir = join(repo, '.harness', 'entregas', id ?? '_sem-id');
    mkdirSync(dir, { recursive: true });
    if (f.plano !== null) writeFileSync(join(dir, 'plano.json'), JSON.stringify({ entrega: id, tasks: f.plano.tasks.map((t) => ({ id: t, deps: [], arquivos: [`src/${t}.txt`] })) }));
    if (f.gh !== 'nunca' && id !== null) writeFileSync(join(repo, '.harness', 'painel-medir.json'), JSON.stringify({ [id]: { gh: f.gh, em: '2026-11-01T00:00:00.000Z' } }));
    for (const u of f.ultimas) {
      const r = diario.append(join(repo, '.harness', 'entregas', u.id), 'loop', { ts: u.data, autor: 't@t', sessao: 'loop', agente: 'orquestrador', tipo: 'fato.medido', dados: { chave: 'branch', fonte: 'git', valor: { nome: 'main' } } });
      assert.ok(r.ok, JSON.stringify(r));
    }
    let min = 0;
    const push = (tipo, dados, sessao = 'sessao-a') => {
      const d = JSON.parse(JSON.stringify(dados));
      if (typeof d.sha256 === 'string' && troca.has(d.sha256)) d.sha256 = troca.get(d.sha256);
      const r = diario.append(dir, sessao, { ts: new Date(Date.UTC(2026, 10, 1, 0, min++)).toISOString(), autor: 't@t', sessao, agente: 'orquestrador', tipo, dados: d });
      assert.ok(r.ok && r.gravado === 'evento', `${tipo}: ${JSON.stringify(r)}`);
    };
    if (!semEventos) for (const c of fx.eventos) { if (c.integradas) for (const t of c.integradas) for (const [tp, d] of INTEGRAR(t)) push(tp, d); else push(c.t, c.d, c.s); }
    return { repo, id };
  }
  const rodar = (repo, sub, sessao) => {
    const args = sessao ? [CLI, sub, '--agentes'] : [CLI, sub];
    const r = spawnSync(process.execPath, args, { cwd: repo, encoding: 'utf8', timeout: 60_000, input: sessao ? JSON.stringify({ session_id: sessao, sessao: {}, agentes: [] }) : undefined });
    assert.equal(r.status, 0, `${sub}: ${r.stdout}${r.stderr}`);
    return r.stdout;
  };

  for (const nome of readdirSync(TRILHA).filter((n) => /^fase-\d\.json$/.test(n)).sort()) {
    test(`costura-trilha-${nome}: o CLI real lê os mesmos fatos da fixture (marcas, fase, progresso) e o texto traz a linha FASE/PRONTO`, () => {
      const fx = JSON.parse(readFileSync(join(TRILHA, nome), 'utf8'));
      const { repo } = materializar(fx);
      const sessao = fx.fatos.sessao;
      const out = JSON.parse(rodar(repo, 'estado', sessao));
      const e = out.estado;
      const esp = fx.esperado;
      assert.deepEqual([e.trilha.marcas.join(''), e.trilha.identificada, e.trilha.entrega, e.trilha.fase, e.trilha.progresso, e.trilha.mudouDepois, e.trilha.ultimaConhecida],
        [esp.marcas, esp.identificada, esp.entrega, esp.fase, esp.progresso, esp.mudouDepois, esp.ultimaConhecida], `${fx.nome}\n${JSON.stringify(e.trilha)}`);
      assert.doesNotMatch(JSON.stringify(out), /sem_loop|plano_ausente/);
      const t = rodar(repo, 'texto', sessao);
      if (fx.fatos.plano === null && e.umaLinha !== null) {
        // GM-15 T35 (r.13): sem nada que trave o dono (as ideias da fixture são do orquestrador, lembrete dele), o painel fora de entrega é 1 linha
        assert.deepEqual(e.depende.map((d) => d.motivo), ['nada depende de você']);
        assert.match(t, /^GABARITO · sem entrega em curso/m, t);
      } else if (fx.fatos.plano === null) {
        assert.equal(e.pronto, null);
        assert.match(t, /^fase não medida · /m, t); // GM-15 T32 (emenda 4 item 4): sem plano.json a fase não é medida
      } else {
        assert.equal(e.fase, null);
        const n = fx.eventos.flatMap((c) => c.integradas ?? []).length;
        assert.match(t, new RegExp(`^PLANO {1,3}[▰▱]+ {1,2}\\d+% {1,2}${n}/${fx.fatos.plano.tasks.length} tasks`, 'm'), t); // GM-15 T29: PRONTO ⇒ PLANO do E4
      }
    });
  }

  test('costura-fora-de-entrega: fase 1 sem eventos ⇒ 1 linha com a última conhecida; com as ideias do orquestrador também (T35 r.13: lembrete dele não trava o dono)', () => {
    const fx = JSON.parse(readFileSync(join(TRILHA, 'fase-1.json'), 'utf8'));
    const vazio = materializar(fx, { semEventos: true });
    // GM-15 T32 (emenda 4): a linha única segue 1 linha e é a ÚLTIMA; o projeto (2 entregas no diário) vem acima
    const unica = (txt) => txt.trimEnd().split('\n').at(-1);
    assert.equal(unica(rodar(vazio.repo, 'texto')), 'GABARITO · sem entrega em curso · última: GM-19');
    const cheio = materializar(fx);
    const t = rodar(cheio.repo, 'texto');
    assert.equal(unica(t), 'GABARITO · sem entrega em curso · última: GM-19');
    assert.equal(t.split('\n').filter((l) => /^GABARITO/.test(l)).length, 1);
    assert.equal(JSON.parse(rodar(cheio.repo, 'estado')).estado.trilha.progresso, '2 ideias anotadas', 'as ideias seguem contadas na trilha');
  });

  /** Repo novo + `loop.mjs anotar --tipo pendencia` REAL; devolve o repo. GM-15 T35 (r.13): o CLI recusa (status 1) e nada é gravado. */
  const anotarReal = (texto, status = 1) => {
    const base = novoTmp('painel anotar ');
    const repo = join(base, 'repo');
    mkdirSync(repo);
    g(repo, 'init', '-q', '-b', 'main');
    g(repo, 'config', 'user.email', 't@t'); g(repo, 'config', 'user.name', 't'); g(repo, 'config', 'commit.gpgsign', 'false');
    writeFileSync(join(repo, 'README.md'), 'x\n'); g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'inicio');
    assert.equal(rodar(repo, 'texto'), 'GABARITO · sem entrega em curso\n');
    const a = spawnSync(process.execPath, [LOOP, 'anotar', '--tipo', 'pendencia', '--texto', texto], { cwd: repo, encoding: 'utf8' });
    assert.equal(a.status, status, a.stdout + a.stderr);
    if (status === 1) assert.match(a.stdout, /pendencia_do_orquestrador/);
    return repo;
  };

  // GM-15 T35 (r.13, D-G12 1) revoga "a pendência anotada pelo orquestrador aparece no DEPENDE": o CLI a recusa e o painel segue em 1 linha
  test('anotar-real-pendencia-recusa-e-painel-limpo (P9, T35 r.13): `loop.mjs anotar --tipo pendencia` real recusa ⇒ `estado` sem o item ⇒ o render segue 1 linha', () => {
    const repo = anotarReal('assinar o contrato do fornecedor');
    const e = JSON.parse(rodar(repo, 'estado')).estado;
    assert.equal(e.depende.some((i) => i.motivo === 'assinar o contrato do fornecedor'), false, JSON.stringify(e.depende));
    assert.equal(rodar(repo, 'texto'), 'GABARITO · sem entrega em curso\n');
  });

  test('anotar-real-aparece-com-origem (P9, REQ-LNG-1): a pendência anotada pelo orquestrador aparece no render com "(anotado pelo orquestrador)"',
    { todo: 'render da T17 sem origem — T37 (ajuste do render: origem)' }, () => {
      const repo = anotarReal('assinar o contrato do fornecedor');
      assert.match(rodar(repo, 'texto'), /^.*assinar o contrato do fornecedor.*\(anotado pelo orquestrador\).*$/m);
    });

  test('medir-real-avanca-fase (P9): `painel.mjs medir` real com `gh` de fixture ⇒ PR `?` com gh falho, depois `●` e "#7 aberto" com gh ok', () => {
    const base = novoTmp('painel medir ');
    const repo = join(base, 'repo');
    mkdirSync(repo);
    g(repo, 'init', '-q', '-b', 'feat/GM-12-medir');
    g(repo, 'config', 'user.email', 't@t'); g(repo, 'config', 'user.name', 't'); g(repo, 'config', 'commit.gpgsign', 'false');
    writeFileSync(join(repo, 'README.md'), 'x\n'); writeFileSync(join(repo, 'harness.config.json'), '{}\n'); /* T60 (emenda 71): o medir só grava com onboarding */ g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'inicio');
    const dir = join(repo, '.harness', 'entregas', 'GM-12');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'plano.json'), JSON.stringify({ entrega: 'GM-12', tasks: [{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }] }));
    let min = 0;
    for (const [tipo, dados] of INTEGRAR('T1')) {
      const r = diario.append(dir, 'loop', { ts: new Date(Date.UTC(2026, 10, 1, 0, min++)).toISOString(), autor: 't@t', sessao: 'loop', agente: 'orquestrador', tipo, dados });
      assert.ok(r.ok);
    }
    const bin = join(base, 'bin');
    mkdirSync(bin);
    const gh = join(bin, 'gh');
    const fakeGh = (falha) => { writeFileSync(gh, falha ? '#!/bin/sh\nexit 1\n' : '#!/bin/sh\ncase "$2" in list) ;; esac\nif [ "$1" = pr ]; then echo \'[{"number":7,"state":"OPEN"}]\'; else echo \'[]\'; fi\n'); chmodSync(gh, 0o755); };
    const medir = () => {
      const r = spawnSync(process.execPath, [CLI, 'medir', '--agentes'], { cwd: repo, encoding: 'utf8', input: JSON.stringify({ session_id: 's1', sessao: {}, agentes: [] }), env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
      return JSON.parse(r.stdout.trim());
    };
    fakeGh(true);
    assert.equal(medir().ok, false);
    const antes = JSON.parse(rodar(repo, 'estado')).estado;
    assert.deepEqual([antes.trilha.marcas[5], antes.fontesFalhas], ['?', ['o GitHub']]);
    fakeGh(false);
    const m = medir();
    assert.equal(m.ok, true, JSON.stringify(m));
    assert.ok(m.gravados.includes('pr'), JSON.stringify(m));
    const depois = JSON.parse(rodar(repo, 'estado')).estado;
    assert.deepEqual([depois.trilha.marcas[5], depois.trilha.progresso, depois.fontesFalhas], ['●', 'pedido de revisão #7 aberto', []]);
    assert.match(rodar(repo, 'texto'), /revisar e aceitar o pedido de revisão #7/);
  });
});

// ─── GM-27 T35 (P9): o painel e o `proxima` leem a mesma dona no mesmo diário, pelos dois CLIs reais ───
describe('T35: painel-igual-ao-proxima (CLI real do painel e do loop, o mesmo diário)', () => {
  const DONA = { sessao: 'sA', pid: null, inicio: null, config: '0123456789ab' };
  const montar = (dono) => {
    const base = novoTmp('painel dona costura ');
    const repo = join(base, 'repo');
    mkdirSync(repo);
    g(repo, 'init', '-q', '-b', 'feat/GM-12-costura');
    g(repo, 'config', 'user.email', 't@t'); g(repo, 'config', 'user.name', 't'); g(repo, 'config', 'commit.gpgsign', 'false');
    writeFileSync(join(repo, 'README.md'), 'x\n');
    g(repo, 'add', '-A');
    g(repo, 'commit', '-q', '-m', 'chore: base');
    const dir = join(repo, '.harness', 'entregas', 'GM-12');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'plano.json'), JSON.stringify({ entrega: 'GM-12', tasks: [{ id: 'T1', titulo: 'Primeira', deps: [], arquivos: ['src/t1.txt'] }] }));
    let seq = 0;
    for (const [tipo, dados] of [['task.iniciada', { task: 'T1', papel: 'implementador', ...(dono === null ? {} : { dono }) }], ['task.reaberta', { task: 'T1', origem: 'retomada' }],
      ['task.iniciada', { task: 'T1', papel: 'implementador', ...(dono === null ? {} : { dono }) }]]) {
      seq += 1;
      const r = diario.append(dir, 'loop', { ts: new Date(Date.UTC(2026, 10, 9, 12, 0, seq)).toISOString(), autor: 't@t', sessao: 'loop', agente: 'orquestrador', tipo, dados });
      assert.ok(r.ok, `preparo: ${tipo}: ${JSON.stringify(r)}`);
    }
    return repo;
  };
  const proxima = (repo, sessao) => {
    const r = spawnSync(process.execPath, [LOOP, 'proxima', '--sessao', sessao], { cwd: repo, encoding: 'utf8', timeout: 60_000 });
    return JSON.parse(r.stdout.split('\n').filter(Boolean)[0]);
  };
  const painel = (repo, sessao) => {
    const r = spawnSync(process.execPath, [CLI, 'estado', '--sessao', sessao], { cwd: repo, encoding: 'utf8', timeout: 60_000 });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout.split('\n').filter(Boolean)[0]);
  };
  const casos = [
    ['dona viva (outra sessão)', DONA, 'sB', { tipo: 'esperar', motivo: 'dono_vivo' }, false],
    ['dona minha, retomada gasta', DONA, 'sA', { tipo: 'parar', motivo: 'nao_conseguiu' }, true],
    ['sem dono no evento', null, 'sB', { tipo: 'assumir' }, false],
  ];
  for (const [nome, dono, sessao, acao, travado] of casos) {
    test(`painel-igual-ao-proxima: ${nome}`, () => {
      const repo = montar(dono);
      const p = proxima(repo, sessao);
      const a = p.acao ?? p;
      for (const [k, v] of Object.entries(acao)) assert.equal(a[k], v, `${k} de ${JSON.stringify(p)}`);
      const e = painel(repo, sessao);
      assert.equal(JSON.stringify(e.estado).includes('parado há'), travado, JSON.stringify(e.estado.depende));
      // a ação do loop que o painel vê (a do dist, o que o CLI importa) é a do `proxima`: mesmo tipo e mesmo motivo, no mesmo diário
      const lido = diario.lerEstrito(join(repo, '.harness', 'entregas', 'GM-12'));
      assert.equal(lido.ok, true);
      const plano = JSON.parse(readFileSync(join(repo, '.harness', 'entregas', 'GM-12', 'plano.json'), 'utf8'));
      const donos = { T1: { 'dona viva (outra sessão)': 'viva', 'dona minha, retomada gasta': 'minha', 'sem dono no evento': 'sem_dono' }[nome] };
      const vista = acaoDoLoopDoPainel(plano, lido.eventos, { donos, agoraMs: Date.now() }, false);
      assert.equal(vista.tipo, a.tipo, `${nome}: o tipo`);
      assert.equal(vista.motivo, a.motivo, `${nome}: o motivo`);
      // o painel trava se e só se o `proxima` manda parar
      assert.equal(JSON.stringify(e.estado).includes('parado há'), a.tipo === 'parar');
    });
  }
});
