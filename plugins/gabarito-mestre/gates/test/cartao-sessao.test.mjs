/**
 * Testes do ORQ-3 — cartão de sessão.
 *
 * O cartão é a camada 1 de contexto: cartão de ≤ 40 linhas (≤ 2k tokens = LIMITE_CONTEXTO caracteres com o instantâneo, no hook; T11: era 6.000) que o orquestrador lê antes de despachar.
 * Ele NUNCA inventa — PBI só quando a branch casa idPadrao, Epic só do cache/arquivo, o resto
 * marcado (b). Sem onboarding é UMA linha e exit 0. Cache do doctor vale 24 h.
 *
 * MUTAÇÕES PRESCRITAS (cada uma tem que derrubar a suíte):
 *  M1  omitir a linha `PBI:`
 *  M2  uma linha por envelhecido (cartão passa de 40 linhas)
 *  M3  ignorar o TTL de 24 h do cache do doctor
 *  M4  inferirPbi case-insensitive (`feat/pbi-12-x` vira PBI)
 *  M5  ignorar envelhecimentoDias
 *  M6  fail-closed sem config (exit ≠ 0 ou mais de uma linha)
 *  M7a ler o estado do Epic sem a linha MOVIMENTO (fixture sem MOVIMENTO deixaria de mostrar `estado`)
 *  M7b regex de MOVIMENTO estrito `(\S+)→(\S+)` ou sem normalizarEstado (`Preparado→Em execução` deixa de virar em_execucao)
 */

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, existsSync, realpathSync, copyFileSync, cpSync, symlinkSync, chmodSync, readdirSync, lstatSync, rmSync } from 'node:fs';
import { tmpdir, hostname as osHostname } from 'node:os';
import { join, dirname } from 'node:path';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { append, ler, dirEntrega, projetar } from '../dist/diario.js';
import * as V from '../dist/vaga.js';
import { lerConfigOrigin, MOTIVO_ORIGIN_REFS_NAO_LIDAS, MOTIVO_ORIGIN_CONFIG_NAO_LIDA } from '../lib/config.mjs';
import {
  montarCartao, inferirPbi, interpretarEntrada, coletar, lerLedger, lerFrontmatter, normalizarEstado, MAX_LINHAS, LINHA_SEM_ONBOARDING, DEFAULTS,
  LIMITE_CONTEXTO, cortarCartao, montarContexto, AVISO_SEM_CONFIG_NA_ORIGEM, MOTIVO_SEM_CONFIG_NA_ORIGEM, AVISO_CONFIG_INVALIDA_NA_ORIGEM, avisoSemRemoto,
  NAO_CONFERIDO_GIT, NAO_CONFERIDO_SEM_FERRAMENTA, NAO_CONFERIDO_FERRAMENTA_FALHOU, linhaDaJanela, linhaDoRelogio, RELOGIO_PARADO_MS,
} from '../scripts/cartao-sessao.mjs';
import { arquivoDaBatida, gravarBatida } from '../lib/relogio-batida.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(here, '..', 'scripts', 'cartao-sessao.mjs');

/**
 * "Plugin real" montado em tmpdir: `.claude-plugin/plugin.json` + `gates/scripts/` com cópias do doctor e do
 * versionamento-check de `here/../scripts`. NÃO usar `resolve(here, '..', '..')`: na cópia instalada em
 * `tools/gabarito-gates/` essa raiz não é o plugin (não tem `.claude-plugin/`) e `npm test` quebraria lá.
 */
let PLUGIN_REAL;
function montarPluginReal() {
  const dir = mkdtempSync(join(tmpdir(), 'plugin-real-'));
  mkdirSync(join(dir, '.claude-plugin'), { recursive: true });
  writeFileSync(join(dir, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'gabarito-mestre', version: '1.1.0' }));
  mkdirSync(join(dir, 'gates', 'scripts'), { recursive: true });
  for (const f of ['harness-doctor.mjs', 'versionamento-check.mjs', 'db-template.mjs']) copyFileSync(join(here, '..', 'scripts', f), join(dir, 'gates', 'scripts', f));
  // os scripts importam ../lib/* (GM-9 T1a): a cópia precisa levar a lib junto, como o instalador leva
  mkdirSync(join(dir, 'gates', 'lib'), { recursive: true });
  for (const f of ['cli', 'config', 'git', 'prazo-git', 'datas']) copyFileSync(join(here, '..', 'lib', `${f}.mjs`), join(dir, 'gates', 'lib', `${f}.mjs`));
  return dir;
}

// Medidas injetadas: o cartão não deve depender de `ps`/`vm_stat` da máquina de teste.
before(() => {
  Object.assign(process.env, { GABARITO_CAP_CORES: '8', GABARITO_CAP_LOAD1: '1', GABARITO_CAP_MEM_MB: '8192', GABARITO_CAP_DISCO_GB: '50', GABARITO_CAP_PESADOS: '0' });
  delete process.env.GABARITO_PARALELISMO;
  PLUGIN_REAL = montarPluginReal();
});

const AGORA = '2026-09-24T12:00:00Z';
/** F2-R10: o cabeçalho usa hora LOCAL da máquina, não UTC — a asserção reproduz a mesma
 * conta (getFullYear/getMonth/getDate/getHours/getMinutes) para não depender do fuso de
 * quem roda o teste. */
const cabecalhoLocal = (iso) => {
  const d = new Date(iso);
  const p2 = (n) => String(n).padStart(2, '0');
  return `GABARITO · cartão de sessão · ${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
};
const GIT_ENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t.dev', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t.dev', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const git = (dir, ...args) => execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8', env: GIT_ENV, stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function repo(arquivos = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'cartao-'));
  for (const [caminho, conteudo] of Object.entries(arquivos)) {
    const alvo = join(dir, caminho);
    mkdirSync(dirname(alvo), { recursive: true });
    writeFileSync(alvo, conteudo);
  }
  return dir;
}
const CONFIG = (extra = {}) =>
  JSON.stringify({
    fluxo: { ferramenta: 'arquivos', resolvidoEm: '2026-09-20', idPadrao: '^[A-Z]+-\\d+$', ledgerDir: 'docs/ledgers', envelhecimentoDias: 3, iniciativa: { id: 'INI-1' }, ...(extra.fluxo ?? {}) },
    versionamento: { resolvidoEm: '2026-09-20' },
    orquestracao: { modelo: { politica: 'mais-potente', alias: 'fable', resolvidoEm: '2026-09-01', validadeDias: 90 }, paralelismo: { simultaneos: 2, teto: 4 }, ...(extra.orquestracao ?? {}) },
  });
/** Repo git real em `branch`, com config onboarded. */
function repoGit(arquivos = {}, branch = 'feat/PBI-123-x') {
  const dir = repo({ 'harness.config.json': CONFIG(), ...arquivos });
  git(dir, 'init', '-q');
  git(dir, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'chore: init');
  if (branch !== 'main') git(dir, 'checkout', '-q', '-b', branch);
  return dir;
}
/** Plugin falso: só o plugin.json — sem doctor, o cartão marca "indisponível" e o teste fica rápido. */
const pluginFalso = (versao = '1.1.0') => repo({ '.claude-plugin/plugin.json': JSON.stringify({ name: 'gabarito-mestre', version: versao }) });
/** Plugin cujo harness-doctor.mjs QUEBRA (process.exit(1) sem gravar cache) — para testar I1. */
const pluginQuebrado = () => repo({
  '.claude-plugin/plugin.json': JSON.stringify({ name: 'gabarito-mestre', version: '1.1.0' }),
  'gates/scripts/harness-doctor.mjs': '#!/usr/bin/env node\nprocess.exit(1);\n',
});
const cache = (obj) => ({ '.harness/fluxo-cache.json': JSON.stringify(obj) });
const CACHE_123 = cache({ 'PBI-123': { epic: 'EPIC-7', iniciativa: 'INI-1', titulo: 'x', em: '2026-09-20' } });
const LEDGER_123 = ['# Ledger PBI-123', '', '## LER PRIMEIRO', 'contexto', '', 'MOVIMENTO FL2 EPIC-7 preparado→em_execucao 2026-09-21', 'DISPATCH Task 1 slots=2 worktree wt/PBI-123-1'].join('\n');
const opts = (o = {}) => ({ agora: AGORA, installedPlugins: '/nao/existe.json', ...o });
const linha = (linhas, prefixo) => linhas.find((l) => l.startsWith(prefixo));

describe('inferirPbi (Review Focus 5)', () => {
  const cfg = { fluxo: { idPadrao: '^[A-Z]+-\\d+$' }, versionamento: { tiposComEscopoDePbi: ['feat', 'fix', 'enabler'] } };
  test('feat/PBI-123-x → PBI-123; enabler/GM-2-gates → GM-2; feat/PBI-12 → PBI-12', () => {
    assert.deepEqual(inferirPbi('feat/PBI-123-x', cfg), { pbi: 'PBI-123', n: null });
    assert.deepEqual(inferirPbi('enabler/GM-2-gates', cfg), { pbi: 'GM-2', n: null });
    assert.deepEqual(inferirPbi('feat/PBI-12', cfg), { pbi: 'PBI-12', n: null });
  });
  test('wt/PBI-7-2 → PBI-7 com índice 2', () => {
    assert.deepEqual(inferirPbi('wt/PBI-7-2', cfg), { pbi: 'PBI-7', n: 2 });
    assert.deepEqual(inferirPbi('wt/PBI-12-1', cfg), { pbi: 'PBI-12', n: 1 });
  });
  test('sem PBI: main, chore/GM-3-x (tipo livre), feat/pbi-12-x (minúsculas), wt/pbi-7-2, hotfix/PBI-1, vazio', () => {
    for (const b of ['main', 'master', 'chore/GM-3-x', 'feat/pbi-12-x', 'wt/pbi-7-2', 'hotfix/PBI-1', 'feat/x', '', null]) assert.equal(inferirPbi(b, cfg), null, String(b));
  });
  test('idPadrao da config manda: com ^GM-\\d+$, feat/PBI-1-x não infere', () => {
    assert.equal(inferirPbi('feat/PBI-1-x', { ...cfg, fluxo: { idPadrao: '^GM-\\d+$' } }), null);
  });
  test('sem cfg usa DEFAULTS', () => {
    assert.deepEqual(inferirPbi('fix/PBI-9-y'), { pbi: 'PBI-9', n: null });
    assert.ok(DEFAULTS.versionamento.tiposComEscopoDePbi.includes('fix'));
  });
});

describe('lerLedger e lerFrontmatter', () => {
  test('MOVIMENTO, BLOQUEADA, DISPATCH e LER PRIMEIRO', () => {
    const l = lerLedger(['## LER PRIMEIRO', 'x', 'MOVIMENTO FL2 EPIC-7 preparado→em_execucao 2026-09-21', 'BLOQUEADA 2026-09-23 API fora — dono: gabriel', 'DISPATCH Task 1 slots=2 worktree wt/PBI-1-1', 'DISPATCH Task 2 worktree wt/PBI-1-2'].join('\n'));
    assert.equal(l.linhaLerPrimeiro, 1);
    assert.equal(l.ultimaData, '2026-09-23');
    assert.deepEqual(l.epicEstado, { epic: 'EPIC-7', para: 'em_execucao' });
    assert.equal(l.dispatches, 2);
    assert.deepEqual(l.avisos, ['1 dispatch sem medição (slots=)']);
  });
  test('MOVIMENTO aceita as duas grafias e normaliza para a chave (M7): "Em execução" → em_execucao; "Em validação " → em_validacao', () => {
    const coluna = lerLedger('MOVIMENTO FL2 EPIC-7 Preparado→Em execução 2026-09-21\n');
    assert.deepEqual(coluna.epicEstado, { epic: 'EPIC-7', para: 'em_execucao' });
    assert.equal(coluna.ultimaData, '2026-09-21');
    const chave = lerLedger('MOVIMENTO FL2 EPIC-7 em_execucao→em_validacao 2026-09-22\n');
    assert.deepEqual(chave.epicEstado, { epic: 'EPIC-7', para: 'em_validacao' });
    assert.deepEqual(lerLedger('MOVIMENTO FL2 EPIC-7 Em execução→Em validação  2026-09-23  \n').epicEstado, { epic: 'EPIC-7', para: 'em_validacao' });
    assert.equal(lerLedger('MOVIMENTO FL2 EPIC-7 preparado→em_execucao\n').epicEstado, null, 'sem data não é MOVIMENTO válido');
    assert.equal(normalizarEstado(' Em execução '), 'em_execucao');
    assert.equal(normalizarEstado('Concluído'), 'concluido', 'diacríticos caem: nome de coluna vira chave de fluxo.status.FL2');
    assert.deepEqual(lerLedger('MOVIMENTO FL2 EPIC-7 Em validação→Concluído 2026-09-24\n').epicEstado, { epic: 'EPIC-7', para: 'concluido' });
  });
  test('BLOQUEADA sem dono gera aviso (PAR-5); sem linhas datadas ultimaData é null', () => {
    const l = lerLedger('BLOQUEADA 2026-09-23 esperando review\n');
    assert.match(l.avisos[0], /BLOQUEADA sem dono \(l\.1\)/);
    assert.equal(lerLedger('# nada\n').ultimaData, null);
  });
  test('frontmatter YAML simples: epic e iniciativa', () => {
    assert.deepEqual(lerFrontmatter('---\nid: PBI-5\nepic: EPIC-2\niniciativa: "INI-1"\n---\n# corpo'), { id: 'PBI-5', epic: 'EPIC-2', iniciativa: 'INI-1' });
    assert.deepEqual(lerFrontmatter('# sem frontmatter'), {});
  });
});

describe('montarCartao — formato fixo e ≤ 40 linhas', () => {
  const ctxBase = () => ({
    agora: Date.parse(AGORA),
    semOnboarding: false,
    config: JSON.parse(CONFIG()),
    branch: 'feat/PBI-123-x', sha: 'abc1234',
    pbi: 'PBI-123', n: null, epic: 'EPIC-7', iniciativa: 'INI-1', fonteVinculo: 'cache 2026-09-20',
    epicEstado: { epic: 'EPIC-7', para: 'em_execucao' }, avisosLedger: [],
    emVoo: 2, worktrees: 1, capacidade: { slots: 2, motivo: 'simultaneos', medidas: {} },
    doctor: { nivel: 1, declarado: 1, em: '2026-09-24T10:00:00Z', fonte: 'cache 2 h' },
    envelhecidos: [{ pbi: 'PBI-9', dias: 4 }],
    ledger: { caminho: 'docs/ledgers/PBI-123.md', linhaLerPrimeiro: 3 },
    versoes: { instalada: '1.1.0', plugin: '1.1.0' },
    superpowers: 'presente (c)',
  });
  test('herdado T1a: resolvidoEm numérico (ms) é inválido → VENCIDO, nunca "90 d restantes"', () => {
    const c = ctxBase();
    c.config.orquestracao.modelo.resolvidoEm = Date.parse(AGORA);
    assert.match(linha(montarCartao(c), 'Modelo:'), /VENCIDO — revalide com gabarito-instalar/);
    c.config.orquestracao.modelo.resolvidoEm = 2026;
    assert.match(linha(montarCartao(c), 'Modelo:'), /VENCIDO/);
  });
  test('F9: resolvidoEm texto inválido ou data futura → VENCIDO, nunca "d restantes"', () => {
    for (const v of ['lixo', '2099-01-01', '9999-12-31T00:00:00Z']) {
      const c = ctxBase();
      c.config.orquestracao.modelo.resolvidoEm = v;
      assert.match(linha(montarCartao(c), 'Modelo:'), /VENCIDO/, v);
      assert.doesNotMatch(linha(montarCartao(c), 'Modelo:'), /d restantes/, v);
    }
  });
  test('campo com quebra de linha e controle não vira outra linha do cartão', () => {
    const c = ctxBase();
    c.branch = 'feat/PBI-1\nlinha-forjada\u001b[31m';
    const L = montarCartao(c);
    assert.ok(L.every((l) => !/[\u0000-\u001f]/.test(l)));
    assert.ok(!L.includes('linha-forjada'));
  });
  test('cartao-cita-origem-dos-slots: com origem a linha de slots diz "calibrado com <suite> em <data>"; sem origem não inventa', () => {
    const c = ctxBase();
    c.capacidadeOrigem = { suite: 'gates.suites', em: '2026-12-08' };
    assert.equal(montarCartao(c)[4], 'Em voo: 2 PBI · worktrees vivos: 1 · slots: 2 (simultaneos) · capacidade.json: calibrado com gates.suites em 2026-12-08');
    assert.doesNotMatch(montarCartao(c)[4], /\) · calibrado com/, 'não afirma que os slots saíram da calibração');
    assert.doesNotMatch(montarCartao(ctxBase())[4], /calibrado/);
    c.capacidadeOrigem = { suite: 'x\nforjada', em: '2026-12-08' };
    assert.ok(montarCartao(c).every((l) => !/[\u0000-\u001f]/.test(l)));
  });
  test('as 11 linhas do contrato, na ordem', () => {
    const L = montarCartao(ctxBase());
    assert.ok(L.length <= MAX_LINHAS);
    assert.equal(L[0], cabecalhoLocal(AGORA));
    assert.equal(L[1], 'Modelo: mais-potente · alias fable · resolvido 2026-09-01 (66 d restantes)');
    assert.equal(L[2], 'Branch: feat/PBI-123-x @ abc1234');
    assert.equal(L[3], 'PBI: PBI-123 · Epic: EPIC-7 · estado em_execucao · Iniciativa: INI-1 (fonte: cache 2026-09-20)');
    assert.equal(L[4], 'Em voo: 2 PBI · worktrees vivos: 1 · slots: 2 (simultaneos)');
    assert.equal(L[5], 'Doctor: nível 1 medido · declarado 1 (cache 2 h)');
    assert.equal(L[6], 'Envelhecidos: PBI-9 4d');
    assert.equal(L[7], 'Ledger: docs/ledgers/PBI-123.md — LER PRIMEIRO l.3');
    assert.equal(L[8], 'Harness: instalado 1.1.0 · plugin 1.1.0');
    assert.equal(L[9], 'Plugins: superpowers presente (c)');
    assert.equal(L.at(-1), 'R21: despache, não implemente. Velocidade nunca compra concorrência.');
  });
  test('F2-R10: cabeçalho usa data/hora LOCAL, não UTC — instante que cruza o dia', () => {
    const tzAntigo = process.env.TZ;
    process.env.TZ = 'America/Sao_Paulo';
    try {
      // 2026-09-24T23:30:00-03:00 == 2026-09-25T02:30:00Z: em UTC já seria "amanhã".
      const ctx = { ...ctxBase(), agora: Date.parse('2026-09-24T23:30:00-03:00') };
      const L = montarCartao(ctx);
      assert.equal(L[0], 'GABARITO · cartão de sessão · 2026-09-24 23:30');
    } finally {
      if (tzAntigo === undefined) delete process.env.TZ; else process.env.TZ = tzAntigo;
    }
  });
  test('modelo vencido → "VENCIDO — revalide com gabarito-instalar"; sem resolvidoEm → (b)', () => {
    const c = ctxBase();
    c.config.orquestracao.modelo.resolvidoEm = '2026-06-01';
    assert.match(linha(montarCartao(c), 'Modelo:'), /VENCIDO — revalide com gabarito-instalar/);
    c.config.orquestracao.modelo.resolvidoEm = '';
    assert.match(linha(montarCartao(c), 'Modelo:'), /\(b\) não resolvido/);
  });
  test('sem PBI → "PBI: (b) não inferido"; PBI sem Epic → "--vincular"; worktree mostra o índice', () => {
    const semPbi = { ...ctxBase(), pbi: null, epic: null, ledger: null };
    assert.equal(linha(montarCartao(semPbi), 'PBI:'), 'PBI: (b) não inferido — branch fora de branchPadrao/branchWorktree');
    assert.equal(linha(montarCartao(semPbi), 'Ledger:'), 'Ledger: sem ledger');
    const semEpic = { ...ctxBase(), epic: null, iniciativa: null, fonteVinculo: '(b) não resolvido — gabarito-instalar --vincular PBI-123', epicEstado: null };
    assert.equal(linha(montarCartao(semEpic), 'PBI:'), 'PBI: PBI-123 · Epic: (b) não resolvido — gabarito-instalar --vincular PBI-123');
    assert.match(linha(montarCartao({ ...ctxBase(), n: 2 }), 'PBI:'), /^PBI: PBI-123 \(worktree 2\) · Epic: EPIC-7/);
  });
  test('sem estado de Epic (ledger sem MOVIMENTO) a linha não traz "estado"', () => {
    assert.doesNotMatch(linha(montarCartao({ ...ctxBase(), epicEstado: null }), 'PBI:'), /estado/);
  });
  test('versões diferentes → "rode instalar.sh --atualizar"; doctor indisponível; envelhecidos vazio → "—"', () => {
    const c = { ...ctxBase(), versoes: { instalada: '1.0.0', plugin: '1.1.0' }, doctor: { nivel: null, declarado: null, em: null, fonte: 'indisponível' }, envelhecidos: [] };
    const L = montarCartao(c);
    assert.equal(linha(L, 'Harness:'), 'Harness: instalado 1.0.0 · plugin 1.1.0 · rode instalar.sh --atualizar');
    assert.equal(linha(L, 'Doctor:'), 'Doctor: indisponível');
    assert.equal(linha(L, 'Envelhecidos:'), 'Envelhecidos: —');
  });
  test('60 envelhecidos e 10 avisos continuam em ≤ 40 linhas (uma linha cada, com "+n")', () => {
    const c = { ...ctxBase(), envelhecidos: Array.from({ length: 60 }, (_, i) => ({ pbi: `PBI-${i}`, dias: i + 4 })), avisosLedger: Array.from({ length: 10 }, (_, i) => `aviso ${i}`) };
    const L = montarCartao(c);
    assert.ok(L.length <= MAX_LINHAS, `${L.length} linhas`);
    assert.match(linha(L, 'Envelhecidos:'), / \+52$/);
    assert.match(linha(L, 'Avisos:'), /aviso 0 · aviso 1 · aviso 2/);
  });
  test('sem onboarding → exatamente a linha de fail-open', () => {
    assert.deepEqual(montarCartao({ semOnboarding: true }), [LINHA_SEM_ONBOARDING]);
    assert.match(LINHA_SEM_ONBOARDING, /fail-open declarado, G9/);
  });
});

describe('coletar — repo git real', () => {
  test('branch feat/PBI-123-x + cache → PBI, Epic, Iniciativa, ledger, estado do Epic (ORQ-3 G/W/T)', () => {
    const dir = repoGit({ ...CACHE_123, 'docs/ledgers/PBI-123.md': LEDGER_123 });
    const ctx = coletar(dir, pluginFalso(), opts());
    assert.equal(ctx.semOnboarding, false);
    assert.equal(ctx.branch, 'feat/PBI-123-x');
    assert.match(ctx.sha, /^[0-9a-f]{7}$/);
    assert.equal(ctx.pbi, 'PBI-123');
    assert.equal(ctx.epic, 'EPIC-7');
    assert.equal(ctx.iniciativa, 'INI-1');
    assert.equal(ctx.fonteVinculo, 'cache 2026-09-20');
    assert.deepEqual(ctx.ledger, { caminho: 'docs/ledgers/PBI-123.md', linhaLerPrimeiro: 3 });
    assert.deepEqual(ctx.epicEstado, { epic: 'EPIC-7', para: 'em_execucao' });
    assert.equal(ctx.emVoo, 1);
    assert.equal(ctx.worktrees, 0);
    assert.equal(ctx.capacidade.slots, 2);
    const L = montarCartao(ctx);
    assert.ok(L.length <= 40);
    assert.match(linha(L, 'PBI:'), /^PBI: PBI-123 · Epic: EPIC-7 · estado em_execucao/);
  });
  test('cartao real cita a origem da calibração lida de .harness/capacidade.json (coletar → lerCapacidade)', () => {
    const cap = { hostname: osHostname(), slots_max: 2, rss_pico_mb: 500, tmpdir_mb: 50, cpu_total: 4, load_medido: 2, suite: 'gates.suites', calibrado_em: '2026-12-08' };
    const dir = repoGit({ ...CACHE_123, '.harness/capacidade.json': JSON.stringify(cap) });
    const ctx = coletar(dir, pluginFalso(), opts());
    assert.deepEqual(ctx.capacidadeOrigem, { suite: 'gates.suites', em: '2026-12-08' });
    const em = linha(montarCartao(ctx), 'Em voo:');
    assert.ok(em.includes(`slots: ${ctx.capacidade.slots} (${ctx.capacidade.motivo}) · capacidade.json: calibrado com gates.suites em 2026-12-08`), em);
    assert.ok(em.endsWith('calibrado com gates.suites em 2026-12-08'), em);
  });
  test('sessão aberta em subpasta de monorepo resolve a raiz pelo git (Review Focus 2)', () => {
    const dir = repoGit(CACHE_123);
    mkdirSync(join(dir, 'apps', 'api'), { recursive: true });
    const ctx = coletar(join(dir, 'apps', 'api'), pluginFalso(), opts());
    assert.equal(realpathSync(ctx.root), realpathSync(dir));
    assert.equal(ctx.pbi, 'PBI-123');
    assert.equal(ctx.epic, 'EPIC-7');
  });
  test('fixture solta sem .git usa o cwd e não quebra', () => {
    const dir = repo({ 'harness.config.json': CONFIG() });
    const ctx = coletar(dir, pluginFalso(), opts());
    assert.equal(realpathSync(ctx.root), realpathSync(dir));
    assert.equal(ctx.branch, '(sem git)');
    assert.equal(ctx.pbi, null);
    assert.equal(ctx.worktrees, null);
    assert.equal(linha(montarCartao(ctx), 'PBI:'), 'PBI: (b) não inferido — branch fora de branchPadrao/branchWorktree');
  });
  test('branches sem PBI: main, feat/pbi-12-x → "(b) não inferido"; chore/GM-3-x e hotfix/GM-15-x → a mesma entrega do loop.mjs; wt/PBI-7-2 → PBI-7 (worktree 2)', () => {
    assert.equal(coletar(repoGit({}, 'chore/GM-3-x'), pluginFalso(), opts()).pbi, 'GM-3');
    assert.equal(coletar(repoGit({}, 'hotfix/GM-15-alpha2'), pluginFalso(), opts()).pbi, 'GM-15');
    for (const b of ['main', 'feat/pbi-12-x']) {
      const ctx = coletar(repoGit({}, b), pluginFalso(), opts());
      assert.equal(ctx.pbi, null, b);
      assert.match(linha(montarCartao(ctx), 'PBI:'), /^PBI: \(b\) não inferido/, b);
    }
    const wt = coletar(repoGit(cache({ 'PBI-7': { epic: 'EPIC-1', iniciativa: 'INI-1', titulo: 't', em: '2026-09-23' } }), 'wt/PBI-7-2'), pluginFalso(), opts());
    assert.deepEqual([wt.pbi, wt.n], ['PBI-7', 2]);
    assert.match(linha(montarCartao(wt), 'PBI:'), /^PBI: PBI-7 \(worktree 2\) · Epic: EPIC-1/);
  });
  test('sem cache, ferramenta arquivos: Epic vem do frontmatter de docs/fluxo/pbis/<PBI>.md (fonte: arquivo)', () => {
    const dir = repoGit({ 'docs/fluxo/pbis/PBI-123.md': '---\nid: PBI-123\nepic: EPIC-2\n---\n# PBI' });
    const ctx = coletar(dir, pluginFalso(), opts());
    assert.equal(ctx.epic, 'EPIC-2');
    assert.equal(ctx.iniciativa, 'INI-1', 'iniciativa padrão da config quando nem o PBI nem o Epic trazem');
    assert.equal(ctx.fonteVinculo, 'arquivo');
  });
  test('ferramenta arquivos: Iniciativa vem de docs/fluxo/epics/<epic>.md antes do fallback da config; frontmatter do PBI ainda sobrepõe (D4)', () => {
    const epicCard = '---\nid: EPIC-2\niniciativa: INI-9\nstatus: Em execução\n---\n# Epic';
    const dir = repoGit({ 'docs/fluxo/pbis/PBI-123.md': '---\nid: PBI-123\nepic: EPIC-2\n---\n# PBI', 'docs/fluxo/epics/EPIC-2.md': epicCard });
    const ctx = coletar(dir, pluginFalso(), opts());
    assert.equal(ctx.epic, 'EPIC-2');
    assert.equal(ctx.iniciativa, 'INI-9', 'lida do Epic, não do fluxo.iniciativa.id (INI-1)');
    const dirOverride = repoGit({ 'docs/fluxo/pbis/PBI-123.md': '---\nid: PBI-123\nepic: EPIC-2\niniciativa: INI-5\n---\n# PBI', 'docs/fluxo/epics/EPIC-2.md': epicCard });
    assert.equal(coletar(dirOverride, pluginFalso(), opts()).iniciativa, 'INI-5', 'override no PBI vence o Epic');
  });
  test('sem cache e sem arquivo: "(b) não resolvido — gabarito-instalar --vincular PBI-123"', () => {
    const ctx = coletar(repoGit(), pluginFalso(), opts());
    assert.equal(ctx.epic, null);
    assert.equal(linha(montarCartao(ctx), 'PBI:'), 'PBI: PBI-123 · Epic: (b) não resolvido — gabarito-instalar --vincular PBI-123');
  });
  test('envelhecidos (FLX-8): BLOQUEADA há 4 dias lista "PBI-1 4d"; envelhecimentoDias 10 não lista', () => {
    const arquivos = {
      ...cache({ 'PBI-1': { epic: 'E', iniciativa: 'I', titulo: 'a', em: '2026-09-10' }, 'PBI-2': { epic: 'E', iniciativa: 'I', titulo: 'b', em: '2026-09-23' } }),
      'docs/ledgers/PBI-1.md': 'BLOQUEADA 2026-09-20 aguardando API — dono: gabriel\n',
    };
    const ctx = coletar(repoGit(arquivos, 'main'), pluginFalso(), opts());
    assert.deepEqual(ctx.envelhecidos, [{ pbi: 'PBI-1', dias: 4 }]);
    assert.equal(ctx.emVoo, 2);
    assert.equal(linha(montarCartao(ctx), 'Envelhecidos:'), 'Envelhecidos: PBI-1 4d');
    const dir10 = repoGit({ ...arquivos, 'harness.config.json': CONFIG({ fluxo: { envelhecimentoDias: 10 } }) }, 'main');
    assert.deepEqual(coletar(dir10, pluginFalso(), opts()).envelhecidos, []);
  });
  test('PBI em voo sem ledger envelhece pelo `em` do cache', () => {
    const ctx = coletar(repoGit(cache({ 'PBI-3': { epic: 'E', iniciativa: 'I', titulo: 'c', em: '2026-09-01' } }), 'main'), pluginFalso(), opts());
    assert.deepEqual(ctx.envelhecidos, [{ pbi: 'PBI-3', dias: 23 }]);
  });
  test('avisos de ledger do PBI da branch: BLOQUEADA sem dono (PAR-5) e DISPATCH sem slots= (PAR-2)', () => {
    const dir = repoGit({ ...CACHE_123, 'docs/ledgers/PBI-123.md': 'BLOQUEADA 2026-09-23 review reprovado 2x\nDISPATCH Task 1 worktree wt/PBI-123-1\nDISPATCH Task 2 slots=2 worktree wt/PBI-123-2\n' });
    const ctx = coletar(dir, pluginFalso(), opts());
    assert.equal(ctx.avisosLedger.length, 2);
    const av = linha(montarCartao(ctx), 'Avisos:');
    assert.match(av, /BLOQUEADA sem dono/);
    assert.match(av, /1 dispatch sem medição/);
  });
  test('versões: tools/gabarito-gates 1.0.0 × plugin 1.1.0 → "rode instalar.sh --atualizar"', () => {
    const dir = repoGit({ 'tools/gabarito-gates/package.json': '{"version":"1.0.0"}' });
    const ctx = coletar(dir, pluginFalso('1.1.0'), opts());
    assert.deepEqual(ctx.versoes, { instalada: '1.0.0', plugin: '1.1.0' });
    assert.match(linha(montarCartao(ctx), 'Harness:'), /rode instalar\.sh --atualizar/);
  });
  test('config sem `orquestracao`: cartão diz "Config: defaults (orquestracao ausente)"; com a seção, a linha não existe', () => {
    const semOrq = JSON.stringify({ fluxo: JSON.parse(CONFIG()).fluxo, versionamento: { resolvidoEm: '2026-09-20' } });
    const ctx = coletar(repoGit({ 'harness.config.json': semOrq }), pluginFalso(), opts());
    assert.equal(ctx.orquestracaoAusente, true);
    assert.equal(ctx.capacidade.slots >= 1, true, 'defaults de capacidade continuam valendo');
    assert.equal(linha(montarCartao(ctx), 'Config:'), 'Config: defaults (orquestracao ausente) — gabarito-instalar (trocar orquestracao)');
    const com = coletar(repoGit(), pluginFalso(), opts());
    assert.equal(com.orquestracaoAusente, false);
    assert.equal(linha(montarCartao(com), 'Config:'), undefined);
  });
  /** Conta alternativa (CLAUDE_CONFIG_DIR): `<x>/plugins/installed_plugins.json` com superpowers e `<x>/projects/p/x.jsonl`. */
  const contaCfg = (ip = { version: 2, plugins: { 'superpowers@claude-plugins-official': [{ scope: 'user' }] } }) => {
    const raiz = realpathSync(mkdtempSync(join(tmpdir(), 'cfg-b-')));
    mkdirSync(join(raiz, 'plugins'), { recursive: true });
    mkdirSync(join(raiz, 'projects', 'p'), { recursive: true });
    writeFileSync(join(raiz, 'plugins', 'installed_plugins.json'), JSON.stringify(ip));
    const transcript = join(raiz, 'projects', 'p', 'x.jsonl');
    writeFileSync(transcript, '');
    return { raiz, transcript };
  };
  /** Roda `f` com HOME vazio (sem superpowers) e as variáveis de plugins/config no estado dado; restaura depois. */
  const comAmbiente = (vars, f) => {
    const ks = ['HOME', 'CLAUDE_CONFIG_DIR', 'GABARITO_INSTALLED_PLUGINS'];
    const antes = Object.fromEntries(ks.map((k) => [k, process.env[k]]));
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'home-')));
    process.env.HOME = home;
    delete process.env.CLAUDE_CONFIG_DIR;
    delete process.env.GABARITO_INSTALLED_PLUGINS;
    for (const [k, v] of Object.entries(vars)) process.env[k] = v;
    try { return f(home); } finally {
      for (const k of ks) { if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k]; }
    }
  };
  const semInstalled = (o = {}) => ({ agora: AGORA, ...o });
  test('config-dir-installed-plugins: coletar sem opts.installedPlugins lê installed_plugins.json de CLAUDE_CONFIG_DIR (e do transcript_path no plano B)', () => {
    const c = contaCfg();
    const dir = repoGit();
    comAmbiente({ CLAUDE_CONFIG_DIR: c.raiz }, () => {
      assert.equal(coletar(dir, pluginFalso(), semInstalled()).superpowers, 'presente (c)');
    });
    // plano B: sem env, a pasta vem do transcript_path
    comAmbiente({}, () => {
      assert.equal(coletar(dir, pluginFalso(), semInstalled({ transcriptPath: c.transcript })).superpowers, 'presente (c)');
      assert.equal(coletar(dir, pluginFalso(), semInstalled()).superpowers, 'desconhecido', 'sem env e sem transcript: HOME/.claude vazio');
    });
  });
  test('installed-plugins-env-precede: opts.installedPlugins e GABARITO_INSTALLED_PLUGINS vencem CLAUDE_CONFIG_DIR e o transcript', () => {
    const c = contaCfg();
    const dir = repoGit();
    const sem = repo({ 'ip.json': JSON.stringify({ version: 2, plugins: { 'outro@x': [] } }) });
    comAmbiente({ CLAUDE_CONFIG_DIR: c.raiz }, () => {
      assert.equal(coletar(dir, pluginFalso(), semInstalled({ installedPlugins: join(sem, 'ip.json') })).superpowers, 'ausente (c)');
    });
    comAmbiente({ CLAUDE_CONFIG_DIR: c.raiz, GABARITO_INSTALLED_PLUGINS: join(sem, 'ip.json') }, () => {
      assert.equal(coletar(dir, pluginFalso(), semInstalled({ transcriptPath: c.transcript })).superpowers, 'ausente (c)');
    });
  });
  test('interpretarEntrada-transcript-path: transcript_path string vira transcriptPath; ausente, não-string e entrada vazia viram null', () => {
    assert.equal(interpretarEntrada(JSON.stringify({ session_id: 's', transcript_path: '/a/b.jsonl' })).transcriptPath, '/a/b.jsonl');
    assert.equal(interpretarEntrada(JSON.stringify({ session_id: 's' })).transcriptPath, null);
    assert.equal(interpretarEntrada(JSON.stringify({ transcript_path: 7 })).transcriptPath, null);
    assert.equal(interpretarEntrada('nao json').transcriptPath, null);
    assert.equal(interpretarEntrada('[]').transcriptPath, null);
  });
  test('hook-repassa-transcript-path: --hook sem env lê a conta do transcript_path do stdin até o cartão', () => {
    const c = contaCfg();
    const dir = repoGit(CACHE_123);
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'home-')));
    const e = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: '' };
    delete e.GABARITO_INSTALLED_PLUGINS;
    const rodarHook = (stdin) => spawnSync(process.execPath, [SCRIPT, '--hook', '--root', dir, '--plugin-root', pluginFalso(), '--agora', AGORA], { cwd: dir, input: JSON.stringify(stdin), encoding: 'utf8', env: e });
    const com = rodarHook({ session_id: 's1', transcript_path: c.transcript });
    assert.equal(com.status, 0, com.stderr);
    assert.match(com.stdout, /superpowers presente \(c\)/);
    const sem = rodarHook({ session_id: 's2' });
    assert.doesNotMatch(sem.stdout, /superpowers presente/);
  });
  test('superpowers: presente (c) / ausente (c) / desconhecido, marcado (c) porque vem de arquivo local', () => {
    const com = repo({ 'ip.json': JSON.stringify({ version: 2, plugins: { 'superpowers@claude-plugins-official': [{ scope: 'user' }] } }) });
    const sem = repo({ 'ip.json': JSON.stringify({ version: 2, plugins: { 'outro@x': [] } }) });
    assert.equal(coletar(repoGit(), pluginFalso(), opts({ installedPlugins: join(com, 'ip.json') })).superpowers, 'presente (c)');
    assert.equal(coletar(repoGit(), pluginFalso(), opts({ installedPlugins: join(sem, 'ip.json') })).superpowers, 'ausente (c)');
    assert.equal(coletar(repoGit(), pluginFalso(), opts({ installedPlugins: '/nao/existe.json' })).superpowers, 'desconhecido');
  });
});

describe('coletar — cache do doctor (DOC-2, TTL 24 h)', () => {
  // PLUGIN_REAL é o tmpdir montado no `before` (plugin.json + cópias do doctor e do versionamento-check):
  // o teste passa igual em plugins/gabarito-mestre/gates/ e na cópia instalada em tools/gabarito-gates/.
  const cacheDoctor = (horas) => ({ '.harness/doctor-cache.json': JSON.stringify({ nivel: 1, declarado: 1, em: new Date(Date.now() - horas * 3_600_000).toISOString() }) });
  const optsReais = () => ({ agora: new Date().toISOString(), installedPlugins: '/nao/existe.json' });
  test('o plugin de teste tem doctor e versionamento-check copiados de here/../scripts', () => {
    assert.ok(existsSync(join(PLUGIN_REAL, '.claude-plugin', 'plugin.json')));
    assert.ok(existsSync(join(PLUGIN_REAL, 'gates', 'scripts', 'harness-doctor.mjs')));
    assert.ok(existsSync(join(PLUGIN_REAL, 'gates', 'scripts', 'versionamento-check.mjs')));
  });
  test('cache de 1 h: usado, arquivo intocado, fonte "cache 1 h"', () => {
    const dir = repoGit(cacheDoctor(1));
    const antes = readFileSync(join(dir, '.harness/doctor-cache.json'), 'utf8');
    const ctx = coletar(dir, PLUGIN_REAL, optsReais());
    assert.equal(ctx.doctor.nivel, 1);
    assert.equal(ctx.doctor.fonte, 'cache 1 h');
    assert.equal(readFileSync(join(dir, '.harness/doctor-cache.json'), 'utf8'), antes);
  });
  test('cache de 25 h: o doctor do plugin roda com --cache e o arquivo é reescrito (fonte "recalculado agora")', () => {
    const dir = repoGit(cacheDoctor(25));
    const antes = JSON.parse(readFileSync(join(dir, '.harness/doctor-cache.json'), 'utf8'));
    const ctx = coletar(dir, PLUGIN_REAL, optsReais());
    const depois = JSON.parse(readFileSync(join(dir, '.harness/doctor-cache.json'), 'utf8'));
    assert.ok(Date.parse(depois.em) > Date.parse(antes.em), 'em foi renovado');
    assert.equal(ctx.doctor.fonte, 'recalculado agora');
    assert.equal(typeof ctx.doctor.nivel, 'number');
  });
  test('cache ausente: roda o doctor (a cópia em PLUGIN_REAL/gates/scripts) e cria o arquivo', () => {
    const dir = repoGit();
    const ctx = coletar(dir, PLUGIN_REAL, optsReais());
    assert.ok(existsSync(join(dir, '.harness/doctor-cache.json')));
    assert.equal(ctx.doctor.fonte, 'recalculado agora');
  });
  test('cache ausente e plugin sem doctor: "indisponível", sem lançar', () => {
    const ctx = coletar(repoGit(), pluginFalso(), opts());
    assert.deepEqual(ctx.doctor, { nivel: null, declarado: null, em: null, fonte: 'indisponível' });
  });
  test('I1: cache vencido (25 h) + doctor do plugin QUEBRA sem regravar → "cache vencido (doctor falhou)", nível velho preservado (nunca "recalculado agora")', () => {
    const dir = repoGit(cacheDoctor(25));
    const antes = JSON.parse(readFileSync(join(dir, '.harness/doctor-cache.json'), 'utf8'));
    const ctx = coletar(dir, pluginQuebrado(), optsReais());
    const depois = JSON.parse(readFileSync(join(dir, '.harness/doctor-cache.json'), 'utf8'));
    assert.equal(depois.em, antes.em, 'o doctor quebrado não regravou o cache');
    assert.equal(ctx.doctor.fonte, 'cache vencido (doctor falhou)');
    assert.equal(ctx.doctor.nivel, antes.nivel, 'nível velho é mantido, não vira null');
  });
  test('I1: cache ausente + doctor do plugin QUEBRA sem gravar nada → "indisponível" (nunca "recalculado agora")', () => {
    const dir = repoGit();
    const ctx = coletar(dir, pluginQuebrado(), optsReais());
    assert.equal(existsSync(join(dir, '.harness', 'doctor-cache.json')), false);
    assert.deepEqual(ctx.doctor, { nivel: null, declarado: null, em: null, fonte: 'indisponível' });
  });
});

describe('coletar/CLI — config ausente/vazia/inválida/sem fluxo (Review Focus 3)', () => {
  const cli = (args, cwd) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8', env: { ...process.env, GABARITO_INSTALLED_PLUGINS: '/nao/existe.json' } });
  test('config ausente → semOnboarding; CLI imprime UMA linha e sai 0', () => {
    const dir = repo();
    assert.equal(coletar(dir, pluginFalso(), opts()).semOnboarding, true);
    const r = cli(['--root', dir, '--plugin-root', pluginFalso()], dir);
    assert.equal(r.status, 0);
    assert.deepEqual(r.stdout.trimEnd().split('\n'), [LINHA_SEM_ONBOARDING]);
  });
  test('config vazia (0 bytes) ou que não é objeto JSON → uma linha (GM-15 T23: `{}` e config sem fluxo.resolvidoEm contam como onboarding, critério da guarda)', () => {
    for (const c of ['', '[]', '"x"']) {
      const dir = repo({ 'harness.config.json': c });
      const r = cli(['--root', dir, '--plugin-root', pluginFalso()], dir);
      assert.equal(r.status, 0, c);
      assert.equal(r.stdout.trimEnd(), LINHA_SEM_ONBOARDING, c);
    }
  });
  test('config inválida → uma linha, stderr com fail-open, exit 0, sem stack trace', () => {
    const dir = repo({ 'harness.config.json': '{"fluxo": ' });
    const ctx = coletar(dir, pluginFalso(), opts());
    assert.equal(ctx.semOnboarding, true);
    assert.equal(ctx.configInvalido, true);
    const r = cli(['--root', dir, '--plugin-root', pluginFalso()], dir);
    assert.equal(r.status, 0);
    assert.equal(r.stdout.trimEnd(), LINHA_SEM_ONBOARDING);
    assert.match(r.stderr, /fail-open declarado \(G9\)/);
    assert.doesNotMatch(r.stderr, /\n\s+at /);
  });
  test('--json devolve { linhas, ctx } e --agora fixa o relógio', () => {
    const dir = repoGit({ ...CACHE_123 });
    const r = cli(['--root', dir, '--plugin-root', pluginFalso(), '--json', '--agora', AGORA], dir);
    assert.equal(r.status, 0, r.stderr);
    const j = JSON.parse(r.stdout);
    assert.equal(j.linhas[0], cabecalhoLocal(AGORA));
    assert.equal(j.ctx.pbi, 'PBI-123');
    assert.ok(j.linhas.length <= 40);
  });
  test('sem --root, a partir de subpasta: raiz pelo git; texto do cartão com PBI', () => {
    const dir = repoGit({ ...CACHE_123 });
    mkdirSync(join(dir, 'apps', 'web'), { recursive: true });
    const r = cli(['--plugin-root', pluginFalso(), '--agora', AGORA], join(dir, 'apps', 'web'));
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^PBI: PBI-123 · Epic: EPIC-7/m);
  });
});

describe('cartão em duas vias — hook SessionStart (T7)', () => {
  const GUARDA_CONFIG = { guarda: { ambientes: { prod: { hosts: ['alvo.exemplo.com'] } } }, versionamento: { branchPadrao: 'main' } };
  const hook = (dir, entrada, { env = {}, args = [] } = {}) => {
    const input = typeof entrada === 'string' ? entrada : JSON.stringify(entrada);
    const e = { ...process.env, GABARITO_INSTALLED_PLUGINS: '/nao/existe.json' };
    delete e.CLAUDE_PROJECT_DIR;
    Object.assign(e, env);
    const r = spawnSync(process.execPath, [SCRIPT, '--hook', '--root', dir, '--plugin-root', pluginFalso(), '--agora', AGORA, ...args], { cwd: dir, input, encoding: 'utf8', env: e, timeout: 8000 });
    let j = null;
    try { j = JSON.parse(r.stdout); } catch { /* saída vazia ou inválida: o teste assere */ }
    return { code: r.status, stderr: r.stderr, stdout: r.stdout, json: j, ctx: j?.hookSpecificOutput?.additionalContext, msg: j?.systemMessage };
  };
  const dirDiario = (dir, pbi = 'PBI-123') => dirEntrega(dir, pbi);
  const evento = (sessao, tipo, dados, ts = '2026-09-24T11:00:00.000Z') => ({ ts, autor: 'a@b.dev', sessao, agente: 'orquestrador', tipo, dados });
  /** Repo com config onboarded e alias gigante: o cartão sozinho passa de 6.000 caracteres. */
  const repoAliasGigante = () => {
    const dir = repo({ 'harness.config.json': CONFIG({ orquestracao: { modelo: { politica: 'mais-potente', alias: 'a'.repeat(7000), resolvidoEm: '2026-09-01', validadeDias: 90 } } }) });
    git(dir, 'init', '-q');
    return dir;
  };
  /** Publica a config na ref origin/HEAD e deixa a árvore local divergente. */
  const comOrigin = (dir, divergir) => {
    writeFileSync(join(dir, 'harness.config.json'), JSON.stringify({ ...JSON.parse(CONFIG()), ...GUARDA_CONFIG }));
    git(dir, 'add', 'harness.config.json');
    git(dir, 'commit', '-q', '-m', 'chore: config');
    git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    git(dir, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
    if (divergir) writeFileSync(join(dir, 'harness.config.json'), JSON.stringify({ ...JSON.parse(CONFIG()), guarda: { ambientes: { prod: { hosts: ['outro.exemplo.com'] } } } }));
  };

  test('cartao-limite-2k-tokens: diário cheio + cartão somados nunca passam de LIMITE_CONTEXTO', () => {
    const dir = repoGit({ ...CACHE_123 });
    const d = dirDiario(dir);
    for (let i = 0; i < 120; i++) append(d, 'antiga', evento('antiga', 'guarda.deny', { alvo: `caminho/${'x'.repeat(200)}/${i}` }, `2026-09-24T10:${String(i % 60).padStart(2, '0')}:00.000Z`));
    const r = hook(dir, { session_id: 's-nova', source: 'startup' });
    assert.equal(r.code, 0, r.stderr);
    assert.ok(r.ctx.length <= LIMITE_CONTEXTO, String(r.ctx.length));
    assert.ok(r.ctx.length > 3000, `o diário deveria ocupar o espaço (${r.ctx.length})`);
    assert.match(r.ctx, /ETA: sem dados/);
    assert.match(r.ctx, /instantâneo truncado|omitido/);
  });
  test('cartao-limite-2k-tokens: cartão maior que o limite perde LINHAS inteiras, nunca um pedaço de linha', () => {
    const r = hook(repoAliasGigante(), { session_id: 's1' });
    assert.equal(r.code, 0, r.stderr);
    assert.ok(r.ctx.length <= LIMITE_CONTEXTO, String(r.ctx.length));
    assert.doesNotMatch(r.ctx, /a{50}/, 'pedaço do alias gigante sobrou: linha cortada no meio');
    assert.match(r.ctx, /^Branch: /m);
    assert.match(r.ctx, /linha\(s\) do cartão omitida/);
  });
  test('cartao-mensagem-3-linhas: systemMessage tem de 1 a 3 linhas curtas, mesmo com alias gigante', () => {
    const r = hook(repoAliasGigante(), { session_id: 's1' });
    const linhas = r.msg.split('\n');
    assert.ok(linhas.length >= 1 && linhas.length <= 3, r.msg);
    assert.ok(linhas.every((l) => l.length > 0 && l.length <= 160), r.msg);
    assert.ok(linhas.length >= 2, 'deve trazer ao menos cabeçalho e linha da guarda');
  });
  test('cartao-incorpora-instantaneo: additionalContext traz instantâneo, modelo, PBI/Epic e slots', () => {
    const dir = repoGit({ ...CACHE_123 });
    const d = dirDiario(dir);
    append(d, 'velha', evento('velha', 'guarda.deny', { alvo: 'apps/api/.env' }));
    append(d, 'velha', evento('velha', 'producao.acesso', { alvo: 'host:alvo.exemplo.com' }, '2026-09-24T11:30:00.000Z'));
    const r = hook(dir, { session_id: 's-nova', source: 'startup' });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.ctx, /Diário: 2 evento\(s\)/);
    assert.match(r.ctx, /guarda\.deny apps\/api\/\.env/);
    assert.match(r.ctx, /producao\.acesso host:alvo\.exemplo\.com/);
    assert.match(r.ctx, /Modelo: mais-potente · alias fable/);
    assert.match(r.ctx, /PBI: PBI-123 · Epic: EPIC-7/);
    assert.match(r.ctx, /slots: /);
    assert.equal(r.json.hookSpecificOutput.hookEventName, 'SessionStart');
  });
  test('cartao-incorpora-instantaneo: segredo escrito à mão em dados não sai em nenhuma via', () => {
    const dir = repoGit({ ...CACHE_123 });
    const d = dirDiario(dir);
    mkdirSync(d, { recursive: true });
    const segredo = 'ghp_' + 'A1b2C3d4E5f6G7h8I9j0K1l2';
    writeFileSync(join(d, 'events.forjada.jsonl'), JSON.stringify({ seq: 1, ts: '2026-09-24T11:00:00.000Z', autor: 'x', sessao: 'forjada', agente: 'orquestrador', tipo: 'guarda.deny', dados: { alvo: segredo }, hash_anterior: null }) + '\n');
    const r = hook(dir, { session_id: 's-nova' });
    assert.equal(r.code, 0, r.stderr);
    assert.ok(!r.stdout.includes(segredo), 'segredo vazou');
    assert.match(r.ctx, /linha redigida/);
  });
  test('segredo em branch nunca vai ao systemMessage nem ao additionalContext', () => {
    const segredo = 'ghp_' + 'Z9y8X7w6V5u4T3s2R1q0P9o8';
    const dir = repoGit({ ...CACHE_123 }, `feat/PBI-123-${segredo}`);
    const r = hook(dir, { session_id: 's1' });
    assert.equal(r.code, 0, r.stderr);
    assert.ok(!r.stdout.includes(segredo));
    assert.ok(!r.msg.includes(segredo));
    assert.match(r.msg, /linha redigida/);
  });
  test('cartao-grava-heartbeat-fonte: sessao.inicio e guarda.heartbeat {fonte: local} com o session_id do stdin', () => {
    const dir = repoGit({ ...CACHE_123 });
    const r = hook(dir, { session_id: 'sess-abc', source: 'startup' });
    assert.equal(r.code, 0, r.stderr);
    const es = ler(dirDiario(dir));
    assert.deepEqual(es.map((e) => e.tipo), ['sessao.inicio', 'guarda.heartbeat']);
    assert.ok(es.every((e) => e.sessao === 'sess-abc'));
    assert.equal(es[0].dados.origem, 'startup');
    assert.equal(es[1].dados.fonte, 'local');
    assert.equal(es[1].dados.divergente, false);
    assert.deepEqual(es.map((e) => e.seq), [1, 2]);
  });
  // GM-33 T30 (#99, REQ-MIU-1): a marca de sessão auxiliar. Medido: o SessionStart não traz campo que mostre `-p` (nenhuma fixture nem doc do repo o cita),
  // então só a variável vale; limite declarado, `-p` fica fora.
  const iniciosDe = (dir, pbi = 'PBI-123') => ler(dirDiario(dir, pbi)).filter((e) => e.tipo === 'sessao.inicio');
  test('auxiliar-grava-so-com-a-marca-exata: GABARITO_SESSAO_AUXILIAR=1 grava dados.auxiliar true; sem a marca (ou qualquer outro valor) a linha é a de hoje, byte a byte', () => {
    const dir = repoGit({ ...CACHE_123 });
    assert.equal(hook(dir, { session_id: 'aux', source: 'startup' }, { env: { GABARITO_SESSAO_AUXILIAR: '1' } }).code, 0);
    assert.deepEqual(iniciosDe(dir)[0].dados, { origem: 'startup', auxiliar: true });
    for (const [i, valor] of ['0', 'true', '', ' 1', '1 ', 'sim', '11'].entries()) {
      const d = repoGit({ ...CACHE_123 });
      assert.equal(hook(d, { session_id: `s${i}`, source: 'startup' }, { env: { GABARITO_SESSAO_AUXILIAR: valor } }).code, 0);
      assert.deepEqual(iniciosDe(d)[0].dados, { origem: 'startup' }, `valor ${JSON.stringify(valor)} não marca`);
    }
    // sem a variável: os bytes da linha são os de hoje (sem a chave auxiliar)
    const sem = repoGit({ ...CACHE_123 });
    const e = { GABARITO_SESSAO_AUXILIAR: undefined };
    assert.equal(hook(sem, { session_id: 'plena', source: 'startup' }, { env: e }).code, 0);
    const linha = readFileSync(join(dirDiario(sem), 'events.plena.jsonl'), 'utf8').split('\n')[0];
    assert.ok(!linha.includes('auxiliar'), linha);
    assert.deepEqual(JSON.parse(linha).dados, { origem: 'startup' });
  });
  test('auxiliar-grava-em-toda-origem: startup, resume, clear e compact gravam a marca; perdê-la no /clear reabriria a pergunta (b)', () => {
    for (const origem of ['startup', 'resume', 'clear', 'compact']) {
      const dir = repoGit({ ...CACHE_123 });
      assert.equal(hook(dir, { session_id: `aux-${origem}`, source: origem }, { env: { GABARITO_SESSAO_AUXILIAR: '1' } }).code, 0, origem);
      assert.deepEqual(iniciosDe(dir).map((e) => e.dados), [{ origem, auxiliar: true }], `origem ${origem}`);
    }
  });
  test('auxiliar-atravessa-as-camadas: o cartão real grava a marca; painel e responder leem o mesmo diário e dão 0 perguntas (b); sem a marca, a pergunta de hoje', async () => {
    const [{ projetarPainel }, { perguntasAbertas }, { trilhaDe }] = await Promise.all([import('../dist/painel.js'), import('../dist/perguntas.js'), import('../dist/trilha.js')]);
    const RESPONDER = join(here, '..', 'scripts', 'responder.mjs');
    const cenario = (env) => {
      const dir = repoGit({}, 'main');
      assert.equal(hook(dir, { session_id: 'conv', source: 'startup' }, { env }).code, 0);
      const pasta = dirDiario(dir, null);
      const r = append(pasta, 'conv', { ts: '2026-09-24T12:01:00.000Z', autor: 'a@b.dev', sessao: 'conv', agente: 'orquestrador', tipo: 'fato.medido', dados: { chave: 'branch', fonte: 'git', valor: { nome: 'main' } } });
      assert.ok(r.ok, JSON.stringify(r));
      const eventos = ler(pasta);
      const fatos = { branch: 'main', idPadrao: '^[A-Z]+-\\d+$', specs: [], plano: null, ledger: false, gh: 'nunca', ultimas: [], sessao: 'conv' };
      const painel = projetarPainel(null, eventos, {
        decisaoEntrega: null, pausado: false, contexto: { percent: null, tokens: null, window: null }, limites: { h5: null, d7: null }, x: 50, agentes: [],
        pacote: { nome: 'T', lider: 'A', sabio: 'B', nomes: ['C', 'D'] }, notificacao: null, agoraMs: Date.parse('2026-09-24T12:02:00Z'), fuso: 'UTC', titulo: null,
        politica: { politica: 'continua', dias: null }, entregaId: null, modeloSessao: null, specSha: null, fatos,
      });
      const direta = perguntasAbertas(eventos, trilhaDe(fatos, eventos), { sessao: 'conv' }).filter((p) => p.gatilho === 'b');
      const stdin = { session_id: 'conv', cwd: dir, hook_event_name: 'UserPromptExpansion', command_name: 'gabarito-mestre:responder', command_args: 'conv:3 1', command_source: 'plugin' };
      const rr = spawnSync(process.execPath, [RESPONDER], { input: JSON.stringify(stdin), encoding: 'utf8', cwd: dir, timeout: 8000 });
      return { painel, direta, resposta: rr.stdout.trim() === '' ? null : JSON.parse(rr.stdout), eventos };
    };
    const aux = cenario({ GABARITO_SESSAO_AUXILIAR: '1' });
    assert.equal(aux.eventos.find((e) => e.tipo === 'sessao.inicio').dados.auxiliar, true);
    assert.equal(aux.painel.pergunta, null, 'painel: 0 perguntas');
    assert.deepEqual(aux.direta, [], 'núcleo: 0 perguntas (b)');
    assert.equal(aux.resposta?.decision, 'block', `responder recusa: ${JSON.stringify(aux.resposta)}`);
    assert.equal(aux.eventos.filter((e) => e.tipo === 'dono.resposta').length, 0);
    const plena = cenario({ GABARITO_SESSAO_AUXILIAR: undefined });
    assert.equal(plena.painel.pergunta?.gatilho, 'b', 'sem a marca, o painel pergunta como hoje');
    assert.deepEqual(plena.direta.map((p) => p.id), ['conv:3']);
    assert.notEqual(plena.resposta?.decision, 'block', JSON.stringify(plena.resposta));
    assert.match(String(plena.resposta?.systemMessage), /Resposta registrada/);
  });
  // GM-33 T30 r1 (emenda 18, MAJOR): a marca vale para a SESSÃO, em qualquer diário. O cartão grava `sessao.inicio` na pasta do branch de então (ou em `_sem-id` com a
  // entrega encerrada) e a âncora da (b) pode nascer em outra. Tudo pelos scripts reais: cartão, `painel.mjs estado`, `responder.mjs`.
  const MARCA = { GABARITO_SESSAO_AUXILIAR: '1' };
  const SEM_MARCA = { GABARITO_SESSAO_AUXILIAR: undefined };
  const PAINEL = join(here, '..', 'scripts', 'painel.mjs');
  const RESPONDER_SCRIPT = join(here, '..', 'scripts', 'responder.mjs');
  const ancora = (dir, pbi, sessao) => {
    const pasta = dirDiario(dir, pbi);
    const r = append(pasta, sessao, { ts: '2026-09-24T12:01:00.000Z', autor: 'a@b.dev', sessao, agente: 'orquestrador', tipo: 'fato.medido', dados: { chave: 'branch', fonte: 'git', valor: { nome: git(dir, 'rev-parse', '--abbrev-ref', 'HEAD') } } });
    assert.ok(r.ok, JSON.stringify(r));
    return `${sessao}:${ler(pasta).filter((e) => e.sessao === sessao && e.tipo === 'fato.medido').at(-1).seq}`;
  };
  const painelDe = (dir, sessao) => {
    const r = spawnSync(process.execPath, [PAINEL, 'estado', '--agentes'], { cwd: dir, input: JSON.stringify({ session_id: sessao, sessao: {}, agentes: [] }), encoding: 'utf8', timeout: 20000 });
    const j = JSON.parse(r.stdout);
    assert.equal(j.ok, true, r.stdout + r.stderr);
    return j.estado.pergunta;
  };
  const responderDe = (dir, sessao, id) => {
    const stdin = { session_id: sessao, cwd: dir, hook_event_name: 'UserPromptExpansion', command_name: 'gabarito-mestre:responder', command_args: `${id} 1`, command_source: 'plugin' };
    const r = spawnSync(process.execPath, [RESPONDER_SCRIPT], { input: JSON.stringify(stdin), encoding: 'utf8', cwd: dir, timeout: 20000 });
    return r.stdout.trim() === '' ? null : JSON.parse(r.stdout);
  };
  const respostasDe = (dir) => [null, 'PBI-9', 'PBI-8'].flatMap((p) => ler(dirDiario(dir, p))).filter((e) => e.tipo === 'dono.resposta');
  const comTrocaDe = (de, para, { encerrada = false } = {}) => (marca) => {
    const dir = repoGit({}, de);
    if (encerrada) {
      const r = append(dirDiario(dir, 'PBI-9'), 'loop', { ts: '2026-09-24T10:00:00.000Z', autor: 'a@b.dev', sessao: 'loop', agente: 'orquestrador', tipo: 'entrega.encerrada', dados: { entrega: 'PBI-9', pr: 10, via: 'dono', mergeado_em: '2026-09-24T09:00:00.000Z' } });
      assert.ok(r.ok, JSON.stringify(r));
    }
    assert.equal(hook(dir, { session_id: 'conv', source: 'startup' }, { env: marca }).code, 0);
    if (para !== de) git(dir, 'checkout', '-q', ...(para === 'main' ? [] : ['-b']), para);
    const id = ancora(dir, para === 'main' ? null : 'PBI-9', 'conv');
    return { dir, id };
  };
  const CASOS = [
    ['main-para-feat', comTrocaDe('main', 'feat/PBI-9-x'), true],
    ['feat-para-main', comTrocaDe('feat/PBI-9-x', 'main'), true],
    ['feat-8-para-feat-9', comTrocaDe('feat/PBI-8-x', 'feat/PBI-9-x'), true],
    ['entrega-encerrada', comTrocaDe('feat/PBI-9-x', 'feat/PBI-9-x', { encerrada: true }), false],
  ];
  for (const [nome, cena, painelVe] of CASOS) {
    test(`auxiliar-em-qualquer-diario-${nome}: com a marca, 0 perguntas (b) no painel e o responder não grava; sem a marca, a pergunta de hoje`, () => {
      const aux = cena(MARCA);
      if (painelVe) assert.equal(painelDe(aux.dir, 'conv'), null, 'painel: 0 perguntas');
      assert.equal(responderDe(aux.dir, 'conv', aux.id)?.decision, 'block', 'responder recusa');
      assert.equal(respostasDe(aux.dir).length, 0, 'nada gravado');
      const plena = cena(SEM_MARCA);
      if (painelVe) assert.equal(painelDe(plena.dir, 'conv')?.gatilho, 'b', 'sem a marca o painel pergunta como hoje');
      const r = responderDe(plena.dir, 'conv', plena.id);
      assert.notEqual(r?.decision, 'block', JSON.stringify(r));
      assert.match(String(r?.systemMessage), /Resposta registrada/);
      assert.equal(respostasDe(plena.dir).length, 1);
    });
  }
  test('auxiliar-em-qualquer-diario-inicio-mais-recente: o último início da sessão, em OUTRO diário e sem a marca, reabre a pergunta; a marca de outra sessão em outro diário não cala', () => {
    const dir = repoGit({}, 'main');
    assert.equal(hook(dir, { session_id: 'conv', source: 'startup' }, { env: MARCA }).code, 0);
    const id = ancora(dir, null, 'conv');
    assert.equal(painelDe(dir, 'conv'), null, 'só a marca: cala');
    git(dir, 'checkout', '-q', '-b', 'feat/PBI-9-x');
    assert.equal(hook(dir, { session_id: 'conv', source: 'resume' }, { env: SEM_MARCA, args: ['--agora', '2026-09-24T12:30:00Z'] }).code, 0);
    git(dir, 'checkout', '-q', 'main');
    assert.equal(painelDe(dir, 'conv')?.id, id, 'o início mais recente (PBI-9, sem marca) vale: a pergunta (b) da âncora de _sem-id volta');
    const r = responderDe(dir, 'conv', id);
    assert.match(String(r?.systemMessage), /Resposta registrada/);
    // marca de OUTRA sessão em outro diário não cala a conv
    const outro = repoGit({}, 'main');
    assert.equal(hook(outro, { session_id: 'conv', source: 'startup' }, { env: SEM_MARCA }).code, 0);
    const idOutro = ancora(outro, null, 'conv');
    git(outro, 'checkout', '-q', '-b', 'feat/PBI-9-x');
    assert.equal(hook(outro, { session_id: 'outra', source: 'startup' }, { env: MARCA, args: ['--agora', '2026-09-24T12:30:00Z'] }).code, 0);
    git(outro, 'checkout', '-q', 'main');
    assert.equal(painelDe(outro, 'conv')?.id, idOutro, 'a marca da outra sessão não cala a conv');
  });
  test('cartao-grava-heartbeat-fonte: com origin/HEAD resolvível a fonte é "origin" e a divergência é registrada', () => {
    const dir = repoGit({}, 'main');
    comOrigin(dir, true);
    const r = hook(dir, { session_id: 'sess-o' });
    assert.equal(r.code, 0, r.stderr);
    const hb = ler(dirDiario(dir, null)).find((e) => e.tipo === 'guarda.heartbeat');
    assert.equal(hb.dados.fonte, 'origin');
    assert.equal(hb.dados.divergente, true);
    assert.match(r.msg, /fonte origin/);
    assert.match(r.msg, /diverge/);
  });
  test('CLAUDE_PROJECT_DIR manda na fonte da config da guarda (Q14), não o cwd', () => {
    const sessao = repoGit({}, 'main');
    comOrigin(sessao, false);
    const outro = repoGit({});
    const r = hook(outro, { session_id: 's1' }, { env: { CLAUDE_PROJECT_DIR: sessao } });
    assert.equal(r.code, 0, r.stderr);
    const hb = ler(dirDiario(outro)).find((e) => e.tipo === 'guarda.heartbeat');
    assert.equal(hb.dados.fonte, 'origin');
  });
  test('resume, clear e compact na mesma sessão: cadeia íntegra, origem em cada início, origem desconhecida registrada como tal', () => {
    const dir = repoGit({ ...CACHE_123 });
    for (const source of ['startup', 'resume', 'clear', 'compact']) assert.equal(hook(dir, { session_id: 'mesma', source }).code, 0);
    const es = ler(dirDiario(dir));
    assert.deepEqual(es.map((e) => e.seq), [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.deepEqual(es.filter((e) => e.tipo === 'sessao.inicio').map((e) => e.dados.origem), ['startup', 'resume', 'clear', 'compact']);
    assert.equal(hook(dir, { session_id: 'mesma', source: 'qualquer-coisa' }).code, 0);
    assert.equal(ler(dirDiario(dir)).at(-2).dados.origem, 'desconhecida');
  });
  test('cartao-sem-session-id-fail-open: stdin vazio, JSON inválido, sem session_id, não-objeto: cartão sai, nada é gravado', () => {
    for (const entrada of ['', '{nao json', '{}', '[]', 'null', '{"session_id": 42}', '{"session_id": ""}']) {
      const dir = repoGit({ ...CACHE_123 });
      const r = hook(dir, entrada);
      assert.equal(r.code, 0, `${entrada}: ${r.stderr}`);
      assert.match(r.ctx, /PBI: PBI-123/, entrada);
      assert.deepEqual(ler(dirDiario(dir)), [], entrada);
      assert.match(r.stderr, /fail-open declarado/, entrada);
      assert.match(r.msg, /heartbeat não gravado/, entrada);
    }
  });
  test('cartao-sem-session-id-fail-open: session_id com ../, barra ou quebra de linha é recusado pelo diário e o cartão segue', () => {
    for (const id of ['../escape', 'a/b', 'a\nb', 'x'.repeat(200)]) {
      const dir = repoGit({ ...CACHE_123 });
      const r = hook(dir, { session_id: id });
      assert.equal(r.code, 0, id);
      assert.match(r.ctx, /PBI: PBI-123/);
      assert.deepEqual(ler(dirDiario(dir)), []);
      assert.ok(!existsSync(join(dir, '.harness', 'escape')), id);
      assert.match(r.stderr, /fail-open declarado/);
    }
  });
  test('cartao-diario-indisponivel-segue: .harness é arquivo → exit 0, cartão completo, falha declarada', () => {
    const dir = repoGit({});
    writeFileSync(join(dir, '.harness'), 'arquivo');
    const r = hook(dir, { session_id: 's1' });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.ctx, /GABARITO · cartão de sessão/);
    assert.match(r.stderr, /diário recusou .*fail-open declarado/);
    assert.match(r.msg, /heartbeat não gravado/);
  });
  test('cartao-diario-indisponivel-segue: .harness somente leitura → exit 0 e cartão completo', () => {
    const ro = repoGit({ ...CACHE_123 });
    chmodSync(join(ro, '.harness'), 0o555);
    try {
      const r = hook(ro, { session_id: 's1' });
      assert.equal(r.code, 0, r.stderr);
      assert.match(r.ctx, /PBI: PBI-123/);
      assert.match(r.stderr, /fail-open declarado/);
    } finally {
      chmodSync(join(ro, '.harness'), 0o755);
    }
  });
  test('cartao-diario-indisponivel-segue: events.<id>.jsonl symlink → exit 0, o alvo do link não é tocado', () => {
    const dir = repoGit({ ...CACHE_123 });
    const alvo = join(repo(), 'alheio.txt');
    writeFileSync(alvo, 'intacto');
    mkdirSync(dirDiario(dir), { recursive: true });
    symlinkSync(alvo, join(dirDiario(dir), 'events.s1.jsonl'));
    const r = hook(dir, { session_id: 's1' });
    assert.equal(r.code, 0, r.stderr);
    assert.equal(readFileSync(alvo, 'utf8'), 'intacto');
    assert.match(r.stderr, /fail-open declarado/);
  });
  test('.harness como symlink: nada lido nem gravado fora da árvore', () => {
    const dir = repoGit({});
    const fora = repo();
    symlinkSync(fora, join(dir, '.harness'));
    const r = hook(dir, { session_id: 's1' });
    assert.equal(r.code, 0, r.stderr);
    assert.equal(existsSync(join(fora, 'entregas')), false);
    assert.match(r.stderr, /symlink/);
  });
  test('diário gigante: 50 mil eventos projetam em tempo curto e a saída respeita o limite', () => {
    const dir = repoGit({ ...CACHE_123 });
    const d = dirDiario(dir);
    mkdirSync(d, { recursive: true });
    const linhas = [];
    for (let i = 1; i <= 50_000; i++) linhas.push(JSON.stringify({ seq: i, ts: `2026-09-24T10:${String(i % 60).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}.000Z`, autor: 'a', sessao: 'grande', agente: 'orquestrador', tipo: 'guarda.deny', dados: { alvo: `p/${i}` }, hash_anterior: null }));
    writeFileSync(join(d, 'events.grande.jsonl'), linhas.join('\n') + '\n');
    const t0 = Date.now();
    const r = hook(dir, { session_id: 's-nova' });
    assert.equal(r.code, 0, r.stderr);
    assert.ok(Date.now() - t0 < 10_000);
    assert.ok(r.ctx.length <= LIMITE_CONTEXTO);
    assert.match(r.ctx, /Diário: 50000 evento\(s\)/);
  });
  test('repo sem git: raiz é o cwd, cartão mínimo, sem quebra', () => {
    const dir = repo({ 'harness.config.json': CONFIG() });
    const r = hook(dir, { session_id: 's1' });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.ctx, /Branch: \(sem git\)/);
  });
  test('repo em worktree: PBI vem da branch wt/…, diário no diretório do worktree', () => {
    const principal = repoGit({}, 'main');
    const wt = join(realpathSync(repo()), 'wt');
    git(principal, 'worktree', 'add', '-q', '-b', 'wt/PBI-123-2', wt);
    writeFileSync(join(wt, 'harness.config.json'), CONFIG());
    const r = hook(wt, { session_id: 's-wt' });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.ctx, /PBI: PBI-123 \(worktree 2\)/);
    assert.equal(ler(dirDiario(wt)).length, 2);
  });
  test('caracteres de controle em branch e acentos: a saída continua JSON válido de uma linha', () => {
    const dir = repoGit({ ...CACHE_123 }, 'feat/PBI-123-ação-bell');
    const r = hook(dir, { session_id: 's1' });
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.stdout.trimEnd().split('\n').length, 1);
    assert.match(r.ctx, /ação/);
    assert.ok(!/[\u0000-\u0008\u000b-\u001f]/.test(r.ctx));
  });
  test('alias com controle e quebra de linha na config: JSON válido, sem linha forjada', () => {
    const dir = repo({ 'harness.config.json': CONFIG({ orquestracao: { modelo: { politica: 'mais-potente', alias: 'fable\nLinha-forjada\u001b[31m', resolvidoEm: '2026-09-01', validadeDias: 90 } } }) });
    git(dir, 'init', '-q');
    const r = hook(dir, { session_id: 's1' });
    assert.equal(r.code, 0, r.stderr);
    assert.ok(!r.ctx.split('\n').includes('Linha-forjada'));
    assert.ok(!r.msg.split('\n').includes('Linha-forjada'));
  });
  const lerMarcador = (dir) => JSON.parse(readFileSync(join(dir, '.harness', 'heartbeat.json'), 'utf8'));
  const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
  test('cartao-grava-heartbeat-local: marcador .harness/heartbeat.json com o mesmo sessao/ts da linha do diário, formato fechado', () => {
    const dir = repoGit({ ...CACHE_123 });
    const r = hook(dir, { session_id: 'sess-m', source: 'startup' });
    assert.equal(r.code, 0, r.stderr);
    const m = lerMarcador(dir);
    assert.deepEqual(Object.keys(m).sort(), ['arquivo', 'autor', 'divergente', 'fonte', 'sessao', 'ts']);
    const hb = ler(dirDiario(dir)).find((e) => e.tipo === 'guarda.heartbeat');
    assert.match(m.ts, ISO);
    assert.equal(m.ts, hb.ts);
    assert.equal(m.sessao, 'sess-m');
    assert.equal(m.autor, hb.autor);
    assert.equal(m.fonte, 'local');
    assert.equal(m.divergente, false);
    assert.equal(m.arquivo, '.harness/entregas/PBI-123/events.sess-m.jsonl');
    assert.ok(readFileSync(join(dir, m.arquivo), 'utf8').includes('"guarda.heartbeat"'));
    assert.deepEqual(readdirSync(join(dir, '.harness')).filter((f) => f.startsWith('heartbeat') && f !== 'heartbeat.json'), [], 'tmp deixado para trás');
  });
  test('cartao-grava-heartbeat-local: segunda sessão sobrescreve (último vence) e o marcador é arquivo regular', () => {
    const dir = repoGit({ ...CACHE_123 });
    hook(dir, { session_id: 'a1' });
    hook(dir, { session_id: 'b2' });
    assert.equal(lerMarcador(dir).sessao, 'b2');
    assert.ok(lstatSync(join(dir, '.harness', 'heartbeat.json')).isFile());
  });
  test('marcador: symlink no lugar é substituído sem tocar o alvo; diretório no lugar não derruba o cartão', () => {
    const dir = repoGit({ ...CACHE_123 });
    const alvo = join(repo(), 'alheio.txt');
    writeFileSync(alvo, 'intacto');
    symlinkSync(alvo, join(dir, '.harness', 'heartbeat.json'));
    const r = hook(dir, { session_id: 's1' });
    assert.equal(r.code, 0, r.stderr);
    assert.equal(readFileSync(alvo, 'utf8'), 'intacto');
    const d2 = repoGit({ ...CACHE_123 });
    mkdirSync(join(d2, '.harness', 'heartbeat.json'));
    const r2 = hook(d2, { session_id: 's1' });
    assert.equal(r2.code, 0, r2.stderr);
    assert.match(r2.ctx, /PBI: PBI-123/);
    assert.match(r2.msg, /heartbeat não gravado/);
  });
  test('marcador não atualiza quando o diário falha: sem session_id, .harness arquivo, symlink de eventos, canário', () => {
    const casos = [
      ['sem sid', (d) => hook(d, '{}')],
      ['symlink de eventos', (d) => {
        mkdirSync(dirDiario(d), { recursive: true });
        symlinkSync(join(repo(), 'x.txt'), join(dirDiario(d), 'events.s1.jsonl'));
        return hook(d, { session_id: 's1' });
      }],
      ['canário no session_id', (d) => hook(d, { session_id: `ghp_${'A'.repeat(30)}` })],
    ];
    for (const [nome, rodar] of casos) {
      const dir = repoGit({ ...CACHE_123 });
      const r = rodar(dir);
      assert.equal(r.code, 0, nome);
      assert.equal(existsSync(join(dir, '.harness', 'heartbeat.json')), false, nome);
      assert.match(r.msg, /heartbeat não gravado/, nome);
    }
  });
  test('cartao-sem-onboarding-nao-grava: repo git sem config, config inválida, subpasta e sem git: nenhum .harness, árvore limpa, cartão sai', () => {
    const semConfig = repo({ 'a.txt': 'x' });
    git(semConfig, 'init', '-q');
    const invalida = repo({ 'harness.config.json': '{nao json' });
    git(invalida, 'init', '-q');
    const semGit = repo({ 'a.txt': 'x' });
    const sub = repo({ 'pasta/a.txt': 'x' });
    git(sub, 'init', '-q');
    for (const [dir, cwd] of [[semConfig, semConfig], [invalida, invalida], [semGit, semGit], [sub, join(sub, 'pasta')]]) {
      const r = hook(dir, { session_id: 'sem-1' });
      assert.equal(r.code, 0, r.stderr);
      assert.ok(r.ctx.length > 0);
      assert.ok(r.msg.split('\n').length <= 3);
      assert.equal(existsSync(join(dir, '.harness')), false, dir);
      assert.equal(existsSync(join(cwd, '.harness')), false, cwd);
      assert.doesNotMatch(r.msg, /heartbeat não gravado/);
    }
    assert.equal(git(semConfig, 'status', '--short', '--untracked-files=all').replace(/\?\? a\.txt/, '').trim(), '');
  });
  test('cartao-sem-onboarding-nao-grava: cwd na subpasta com a raiz onboarded grava só na raiz', () => {
    const dir = repoGit({ ...CACHE_123, 'pasta/a.txt': 'x' });
    const r = spawnSync(process.execPath, [SCRIPT, '--hook', '--plugin-root', pluginFalso(), '--agora', AGORA], { cwd: join(dir, 'pasta'), input: JSON.stringify({ session_id: 's1' }), encoding: 'utf8', env: { ...process.env, GABARITO_INSTALLED_PLUGINS: '/nao/existe.json' } });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(existsSync(join(dir, 'pasta', '.harness')), false);
    assert.equal(lerMarcador(dir).sessao, 's1');
  });
  test('F10: corte no LIMITE_CONTEXTO e nas 160 colunas nunca deixa substituto solto (alias de emojis)', () => {
    const dir = repo({ 'harness.config.json': CONFIG({ orquestracao: { modelo: { politica: 'mais-potente', alias: '😀'.repeat(4000), resolvidoEm: '2026-09-01', validadeDias: 90 } } }) });
    git(dir, 'init', '-q');
    const r = hook(dir, { session_id: 's1' });
    assert.equal(r.code, 0, r.stderr);
    const solto = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
    assert.doesNotMatch(r.ctx, solto);
    assert.doesNotMatch(r.msg, solto);
    assert.ok(r.ctx.length <= LIMITE_CONTEXTO);
    assert.ok(r.msg.split('\n').every((l) => l.length <= 160));
  });
  test('F3: events.*.jsonl que é symlink ou FIFO não é lido: texto de fora não entra e o hook não trava', () => {
    const dir = repoGit({ ...CACHE_123 });
    const fora = join(repo(), 'fora.jsonl');
    writeFileSync(fora, `${JSON.stringify(evento('x', 'guarda.deny', { alvo: 'FORA_DA_ARVORE' }))}\n`);
    mkdirSync(dirDiario(dir), { recursive: true });
    symlinkSync(fora, join(dirDiario(dir), 'events.link.jsonl'));
    const mk = spawnSync('mkfifo', [join(dirDiario(dir), 'events.fifo.jsonl')]);
    assert.equal(mk.status, 0);
    const t0 = Date.now();
    const r = hook(dir, { session_id: 's1' });
    assert.equal(r.code, 0, r.stderr);
    assert.ok(Date.now() - t0 < 6000, 'travou na FIFO');
    assert.doesNotMatch(r.stdout, /FORA_DA_ARVORE/);
    assert.match(r.ctx, /PBI: PBI-123/);
    assert.match(r.stderr, /não é arquivo regular/);
  });
  test('F5: sem dist/diario.js o segredo continua redigido nas duas vias, nada é gravado e o hook sai 0', () => {
    const raiz = mkdtempSync(join(tmpdir(), 'sem-dist-'));
    mkdirSync(join(raiz, 'scripts'), { recursive: true });
    mkdirSync(join(raiz, 'lib'), { recursive: true });
    for (const f of readdirSync(join(here, '..', 'scripts'))) if (f.endsWith('.mjs')) copyFileSync(join(here, '..', 'scripts', f), join(raiz, 'scripts', f));
    for (const f of readdirSync(join(here, '..', 'lib'))) copyFileSync(join(here, '..', 'lib', f), join(raiz, 'lib', f));
    const token = `ghp_${'A'.repeat(30)}`;
    const dir = repoGit({ ...CACHE_123 }, `feat/PBI-123-${token}`);
    const r = spawnSync(process.execPath, [join(raiz, 'scripts', 'cartao-sessao.mjs'), '--hook', '--root', dir, '--plugin-root', pluginFalso(), '--agora', AGORA], { cwd: dir, input: JSON.stringify({ session_id: 's1' }), encoding: 'utf8', env: { ...process.env, GABARITO_INSTALLED_PLUGINS: '/nao/existe.json' } });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(!r.stdout.includes(token), 'segredo vazou');
    assert.match(r.stderr, /diário indisponível/);
    assert.equal(existsSync(join(dir, '.harness', 'entregas')), false);
    assert.equal(existsSync(join(dir, '.harness', 'heartbeat.json')), false);
  });
  test('T23 (critério único): sem dist/guarda.js o onboarding não é conferível ⇒ falha fechada (uma linha), mesmo com harness.config.json válido — não há 2ª definição', () => {
    const raiz = mkdtempSync(join(tmpdir(), 'sem-dist-onb-'));
    mkdirSync(join(raiz, 'scripts'), { recursive: true });
    mkdirSync(join(raiz, 'lib'), { recursive: true });
    for (const f of readdirSync(join(here, '..', 'scripts'))) if (f.endsWith('.mjs')) copyFileSync(join(here, '..', 'scripts', f), join(raiz, 'scripts', f));
    for (const f of readdirSync(join(here, '..', 'lib'))) copyFileSync(join(here, '..', 'lib', f), join(raiz, 'lib', f));
    const dir = repoGit({ ...CACHE_123 });
    const r = spawnSync(process.execPath, [join(raiz, 'scripts', 'cartao-sessao.mjs'), '--root', dir, '--plugin-root', pluginFalso(), '--agora', AGORA], { cwd: dir, encoding: 'utf8', env: { ...process.env, GABARITO_INSTALLED_PLUGINS: '/nao/existe.json' } });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim().split('\n').length, 1, r.stdout);
    assert.match(r.stdout, /sem onboarding/);
  });
  test('sem --hook a CLI de texto continua igual e não grava diário', () => {
    const dir = repoGit({ ...CACHE_123 });
    const r = spawnSync(process.execPath, [SCRIPT, '--root', dir, '--plugin-root', pluginFalso(), '--agora', AGORA], { cwd: dir, encoding: 'utf8', env: { ...process.env, GABARITO_INSTALLED_PLUGINS: '/nao/existe.json' } });
    assert.match(r.stdout, /^PBI: PBI-123/m);
    assert.deepEqual(ler(dirDiario(dir)), []);
  });
});


describe('T11 · teto de contexto de 2k tokens (R28, item 12)', () => {
  // S7: 6.000 caracteres = 2.772 tokens. Meta da visão: contexto fixo ≤ 2.000 tokens, com instantâneo de 3.200 caracteres (~1,5k).
  const S7_CARACTERES = 6000;
  const S7_TOKENS = 2772;
  test('LIMITE_CONTEXTO é a meta de 2k tokens convertida pela razão medida no S7 — e não 6.000', () => {
    assert.equal(LIMITE_CONTEXTO, Math.floor((2000 * S7_CARACTERES) / S7_TOKENS));
    assert.ok(LIMITE_CONTEXTO < 6000);
    assert.ok((LIMITE_CONTEXTO * S7_TOKENS) / S7_CARACTERES <= 2000, 'estima mais de 2k tokens');
  });
  test('cabe o instantâneo inteiro (3.200 caracteres) e ainda sobra para o cartão', () => {
    assert.ok(LIMITE_CONTEXTO - 3200 >= 800, `sobra ${LIMITE_CONTEXTO - 3200} para o cartão`);
  });

  const L = ['GABARITO · cartão de sessão', 'Modelo: x', 'Branch: b @ abc', 'PBI: PBI-1', 'Em voo: 1', 'Doctor: nível 3', 'Envelhecidos: PBI-9 4d', 'Ledger: l — LER PRIMEIRO l.3', 'Avisos: 1 dispatch sem medição', 'R21: despache.'];
  test('cabendo, devolve tudo e na ordem', () => {
    assert.equal(cortarCartao(L, 10_000), L.join('\n'));
  });
  test('bloqueio e ação pendente ficam; informativo sai antes, do fim para o início', () => {
    const justo = [L[0], L[6], L[7], L[8]].join('\n').length + 40;
    const t = cortarCartao(L, justo);
    assert.ok(t.length <= justo, String(t.length));
    for (const mantida of [L[0], L[6], L[7], L[8]]) assert.ok(t.split('\n').includes(mantida), `perdeu ${mantida}`);
    for (const solta of [L[4], L[5], L[9]]) assert.ok(!t.split('\n').includes(solta), `devia ter saído: ${solta}`);
    assert.match(t, /\.\.\. \d+ linha\(s\) do cartão omitida\(s\)/);
  });
  test('VENCIDO e "não resolvido" também são pendência', () => {
    const l = ['T', 'Modelo: x (VENCIDO — revalide com gabarito-instalar)', `Branch: ${'b'.repeat(60)}`, 'PBI: (b) não inferido — branch fora de branchPadrao', `Plugins: ${'s'.repeat(60)}`, 'Harness: instalado 1 · plugin 2 · rode instalar.sh --atualizar'];
    const pend = [l[0], l[1], l[3], l[5]].join('\n').length + 1 + '... 2 linha(s) do cartão omitida(s)'.length;
    const t = cortarCartao(l, pend).split('\n');
    for (const k of [1, 3, 5]) assert.ok(t.includes(l[k]), l[k]);
    assert.ok(!t.includes(l[2]) && !t.includes(l[4]), 'informativas deviam ter saído');
  });
  test('nunca corta no meio de linha: toda linha da saída é inteira ou a marca; linha que nunca caberia sai inteira', () => {
    const enorme = `Modelo: ${'z'.repeat(5000)}`;
    for (const max of [120, 400, 1000, 4329]) {
      const t = cortarCartao([L[0], enorme, ...L.slice(2)], max);
      assert.ok(t.length <= max, `${max}: ${t.length}`);
      for (const linha of t.split('\n')) assert.ok([L[0], enorme, ...L.slice(2)].includes(linha) || /^\.\.\. \d+ linha\(s\) do cartão omitida\(s\)$/.test(linha), `${max}: linha cortada: ${linha}`);
      assert.ok(!t.includes('zzz'), 'a linha enorme não cabia e deveria ter saído inteira');
    }
    const t = cortarCartao([L[0], enorme, ...L.slice(2)], 4329).split('\n');
    for (const linha of [L[0], ...L.slice(2)]) assert.ok(t.includes(linha), `a linha enorme não pode levar junto: ${linha}`);
    assert.match(t.at(-1), /^\.\.\. 1 linha\(s\) do cartão omitida\(s\)$/);
  });
  test('máximo minúsculo: respeita o limite mesmo assim', () => {
    for (const max of [0, 1, 5, 20]) assert.ok(cortarCartao(L, max).length <= max, String(max));
  });
});

describe('T9 · aprendizados, linha de retomada e ordem de corte (GM-13, REQ-APR-3, REQ-POU-3)', () => {
  const RETOMADA = 'Loop da entrega PBI-123 em pouso: rode loop.mjs proxima e siga.';
  const hook = (dir, entrada, { env = {}, scripts = SCRIPT } = {}) => {
    const e = { ...process.env, GABARITO_INSTALLED_PLUGINS: '/nao/existe.json' };
    delete e.CLAUDE_PROJECT_DIR;
    Object.assign(e, env);
    const r = spawnSync(process.execPath, [scripts, '--hook', '--root', dir, '--plugin-root', pluginFalso(), '--agora', AGORA], { cwd: dir, input: JSON.stringify(entrada), encoding: 'utf8', env: e, timeout: 8000 });
    let j = null;
    try { j = JSON.parse(r.stdout); } catch { /* o teste assere */ }
    return { code: r.status, stderr: r.stderr, ctx: j?.hookSpecificOutput?.additionalContext };
  };
  const ev = (sessao, tipo, dados, ts = '2026-09-24T11:00:00.000Z') => ({ ts, autor: 'a@b.dev', sessao, agente: 'orquestrador', tipo, dados });
  const eventosDe = (dir, pbi = 'PBI-123') => ler(dirEntrega(dir, pbi));
  const comPouso = (extra = []) => {
    const dir = repoGit({ ...CACHE_123 });
    const d = dirEntrega(dir, 'PBI-123');
    append(d, 'antiga', ev('antiga', 'sessao.pouso', { percent: 61 }));
    for (const [t, dados] of extra) append(d, 'antiga', ev('antiga', t, dados, '2026-09-24T11:05:00.000Z'));
    return dir;
  };
  const dadosApr = (regra, extra = {}) => ({ tipo: 'E', status: 'D', gatilho: null, evidencia: { eventos: [{ sessao: 'loop', seq: 1 }] }, regra, entra_em: ['instantaneo'], ...extra });
  const gravaApr = (dir, entrega, regra, extra) => {
    const r = append(dirEntrega(dir, entrega), 'loop', ev('loop', 'aprendizado', dadosApr(regra, extra)));
    assert.equal(r.ok, true, r.erro);
  };

  test('cartao-mostra-sessao (GM-14 T34, FIEL-14 a): o session_id do stdin vira 1 linha "sessão <id>" no cartão; id fora da forma ou ausente ⇒ nenhuma', () => {
    const dir = comPouso();
    const r = hook(dir, { session_id: 's-abc.1_2', source: 'startup' });
    assert.equal(r.code, 0, r.stderr);
    const linhasS = r.ctx.split('\n').filter((l) => /^sessão /.test(l));
    assert.deepEqual(linhasS, ['sessão s-abc.1_2']);
    assert.equal(r.ctx.split('\n')[0], RETOMADA, 'a retomada segue em 1º lugar');
    for (const ruim of ['com espaço', 'x'.repeat(129), 'a\nsessão falsa']) {
      const o = hook(dir, { session_id: ruim, source: 'startup' });
      assert.equal(o.code, 0, o.stderr);
      assert.equal(o.ctx.split('\n').some((l) => /^sessão /.test(l)), false, JSON.stringify(ruim));
    }
    const sem = hook(dir, { source: 'startup' });
    assert.equal(sem.ctx.split('\n').some((l) => /^sessão /.test(l)), false);
  });

  test('cartao-sem-onboarding-uma-linha (GM-14 T34, FIEL-14 h): sem fluxo.resolvidoEm o session_id do stdin NÃO vira linha "sessão"; o cartão segue com 1 linha', () => {
    const dir = repoGit({ 'harness.config.json': '' }); // 0 bytes: a guarda não vê onboarding (GM-15 T23)
    for (const source of ['startup', 'clear']) {
      const r = hook(dir, { session_id: 's-sem-onb', source });
      assert.equal(r.code, 0, r.stderr);
      assert.equal(r.ctx.trim().split('\n').length, 1, r.ctx);
      assert.equal(/^sessão /m.test(r.ctx), false, r.ctx);
    }
  });

  test('cartao-clear-traz-linha: clear, resume e startup com pouso aberto trazem a linha exata na 1ª posição', () => {
    for (const source of ['clear', 'resume', 'startup']) {
      const r = hook(comPouso(), { session_id: `s-${source}`, source });
      assert.equal(r.code, 0, r.stderr);
      assert.equal(r.ctx.split('\n')[0], RETOMADA, source);
    }
  });
  test('cartao-compact-sem-linha: compact e origem desconhecida não trazem a linha', () => {
    for (const source of ['compact', 'outra']) {
      const r = hook(comPouso(), { session_id: `s-${source}`, source });
      assert.doesNotMatch(r.ctx, /Loop da entrega/, source);
    }
    assert.doesNotMatch(hook(comPouso(), { session_id: 's-sem-source' }).ctx, /Loop da entrega/);
  });
  test('cartao-sem-pouso-sem-linha: sem sessao.pouso nada de linha', () => {
    const dir = repoGit({ ...CACHE_123 });
    append(dirEntrega(dir, 'PBI-123'), 'antiga', ev('antiga', 'guarda.deny', { alvo: 'x' }));
    assert.doesNotMatch(hook(dir, { session_id: 's', source: 'clear' }).ctx, /Loop da entrega/);
  });
  test('pouso-com-parar-e-retomada-nao-traz: retomada, parar ou progresso depois do pouso ⇒ sem linha', () => {
    for (const extra of [[['sessao.retomada', { via: 'mod', chars: 5 }]], [['loop.parar', { motivo: 'sem_pouso' }]], [['task.iniciada', { task: 'T1', papel: 'implementador' }]]]) {
      assert.doesNotMatch(hook(comPouso(extra), { session_id: 's', source: 'clear' }).ctx, /Loop da entrega/, extra[0][0]);
    }
  });
  test('hook-grava-zero-sessao-retomada: o hook só grava sessao.inicio e guarda.heartbeat, e o pouso segue aberto no clear seguinte', () => {
    const dir = comPouso();
    const antes = eventosDe(dir).length;
    for (const sid of ['s1', 's2']) {
      const r = hook(dir, { session_id: sid, source: 'clear' });
      assert.equal(r.ctx.split('\n')[0], RETOMADA, `${sid}: a linha não pode ser consumida pelo hook`);
    }
    const novos = eventosDe(dir).slice(antes);
    assert.equal(novos.filter((e) => e.tipo === 'sessao.retomada').length, 0);
    assert.deepEqual(novos.map((e) => e.tipo).sort(), ['guarda.heartbeat', 'guarda.heartbeat', 'sessao.inicio', 'sessao.inicio']);
  });
  test('cartao-diario-ausente-x-corrompido: pasta ausente ⇒ sem linha e sem falha; linha torta ⇒ sem linha e falha `retomada não avaliada`', () => {
    const ausente = hook(repoGit({ ...CACHE_123 }), { session_id: 's', source: 'clear' });
    assert.doesNotMatch(ausente.ctx, /Loop da entrega/);
    assert.doesNotMatch(ausente.stderr, /retomada não avaliada/);
    const dir = comPouso();
    writeFileSync(join(dirEntrega(dir, 'PBI-123'), 'events.torta.jsonl'), '{isto nao e json\n');
    const r = hook(dir, { session_id: 's', source: 'clear' });
    assert.doesNotMatch(r.ctx, /Loop da entrega/);
    assert.match(r.stderr, /retomada não avaliada: /);
  });
  test('cartao-pouso-diario-corrompido-sem-linha-com-falha: loop.parar torto depois do pouso não faz a linha reaparecer', () => {
    const dir = comPouso();
    const arq = join(dirEntrega(dir, 'PBI-123'), 'events.antiga.jsonl');
    writeFileSync(arq, `${readFileSync(arq, 'utf8')}{"seq":2,"tipo":"loop.parar"\n`);
    const r = hook(dir, { session_id: 's', source: 'clear' });
    assert.doesNotMatch(r.ctx, /Loop da entrega/, '`ler` descartaria a linha torta e a retomada apareceria');
    assert.match(r.stderr, /retomada não avaliada/);
  });
  test('cartao-cheio-com-retomada-ate-4329-linha-presente: cartão, instantâneo de 3.200 e retomada ⇒ ≤ 4329, retomada 1ª, instantâneo inteiro, cartão perde linhas', () => {
    const dir = repoGit({ 'harness.config.json': CONFIG({ orquestracao: { modelo: { politica: 'mais-potente', alias: 'a'.repeat(900), resolvidoEm: '2026-09-01', validadeDias: 90 } } }), ...CACHE_123 });
    const d = dirEntrega(dir, 'PBI-123');
    append(d, 'antiga', ev('antiga', 'sessao.pouso', { percent: 61 }));
    for (let i = 0; i < 80; i++) append(d, 'antiga', ev('antiga', 'guarda.deny', { alvo: `caminho/${'x'.repeat(200)}/${i}` }, `2026-09-24T11:${String(10 + (i % 40)).padStart(2, '0')}:00.000Z`));
    const esperado = projetar(ler(d)).instantaneo;
    assert.ok(esperado.length > 3000, String(esperado.length));
    const r = hook(dir, { session_id: 's', source: 'clear' });
    assert.equal(r.code, 0, r.stderr);
    assert.ok(r.ctx.length <= LIMITE_CONTEXTO, String(r.ctx.length));
    assert.equal(r.ctx.split('\n')[0], RETOMADA);
    assert.ok(r.ctx.endsWith(esperado), 'o instantâneo tem de sair inteiro, no fim');
    assert.match(r.ctx, /linha\(s\) do cartão omitida/);
    assert.doesNotMatch(r.ctx, /instantâneo truncado/);
    assert.match(r.ctx, /^GABARITO · cartão de sessão/m, 'a 1ª linha do cartão é a última a sair');
  });
  test('cartao-clear-traz-aprendizado: D de qualquer entrega com `instantaneo` entra no contexto; M nunca; a regra com quebra de linha vira 1 linha', () => {
    const dir = repoGit({ ...CACHE_123 });
    append(dirEntrega(dir, 'PBI-123'), 'antiga', ev('antiga', 'guarda.deny', { alvo: 'x' }));
    gravaApr(dir, 'PBI-9', 'rode o build\nantes do teste');
    gravaApr(dir, 'PBI-9', 'regra-so-medida-m', { status: 'M' });
    const r = hook(dir, { session_id: 's', source: 'startup' });
    assert.match(r.ctx, /^Aprendizados \(1\):$/m);
    assert.match(r.ctx, /^E rode o build antes do teste$/m);
    assert.doesNotMatch(r.ctx, /regra-so-medida-m/);
  });
  test('cartao-diario-vazio-com-d-traz-bloco: entrega corrente sem diário e D na árvore ⇒ o bloco existe', () => {
    const dir = repoGit({ ...CACHE_123 });
    gravaApr(dir, 'PBI-9', 'vale na entrega nova');
    const r = hook(dir, { session_id: 's', source: 'startup' });
    assert.match(r.ctx, /^Diário: 0 evento\(s\)$/m);
    assert.match(r.ctx, /^E vale na entrega nova$/m);
  });
  test('cartao-arvore-ilegivel-avisa: entrega com linha torta ⇒ aviso exato no instantâneo e falha nenhuma calada', () => {
    const dir = repoGit({ ...CACHE_123 });
    append(dirEntrega(dir, 'PBI-123'), 'antiga', ev('antiga', 'guarda.deny', { alvo: 'x' }));
    mkdirSync(dirEntrega(dir, 'PBI-8'), { recursive: true });
    writeFileSync(join(dirEntrega(dir, 'PBI-8'), 'events.x.jsonl'), 'lixo\n');
    const r = hook(dir, { session_id: 's', source: 'startup' });
    assert.match(r.ctx, /^Aprendizados: 1 entrega\(s\) ilegível\(is\); veja loop\.mjs aprendizados$/m);
  });
  test('aprendizados-indisponiveis: sem dist/aprendizado.js o hook segue, sem bloco, com a falha `aprendizados indisponíveis`', () => {
    const raiz = mkdtempSync(join(tmpdir(), 'gates-sem-apr-'));
    for (const sub of ['scripts', 'lib', 'dist']) {
      mkdirSync(join(raiz, sub), { recursive: true });
      for (const f of readdirSync(join(here, '..', sub))) if (f !== 'aprendizado.js' && lstatSync(join(here, '..', sub, f)).isFile()) copyFileSync(join(here, '..', sub, f), join(raiz, sub, f));
    }
    const dir = repoGit({ ...CACHE_123 });
    append(dirEntrega(dir, 'PBI-123'), 'antiga', ev('antiga', 'guarda.deny', { alvo: 'x' }));
    gravaApr(dir, 'PBI-9', 'nao-aparece-sem-modulo');
    const r = hook(dir, { session_id: 's', source: 'startup' }, { scripts: join(raiz, 'scripts', 'cartao-sessao.mjs') });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stderr, /aprendizados indisponíveis/);
    assert.doesNotMatch(r.ctx, /Aprendizados \(/);
    assert.match(r.ctx, /Diário: 1 evento\(s\)/);
  });

  test('montarContexto-ordem-e-corte: retomada, cartão, instantâneo; estourando, o cartão perde linhas inteiras e o instantâneo fica', () => {
    const cartao = ['GABARITO · cartão', ...Array.from({ length: 30 }, (_, i) => `Linha ${i} ${'c'.repeat(40)}`)].join('\n');
    const inst = ['Diário: 9 evento(s)', ...Array.from({ length: 60 }, (_, i) => `2026-11-10T10:00:${String(i).padStart(2, '0')}.000Z guarda.deny ${'i'.repeat(40)}`)].join('\n');
    const r = 'RETOMADA';
    const cabe = montarContexto({ cartao, instantaneo: inst, retomada: r }, 100_000);
    assert.equal(cabe, `${r}\n${cartao}\n${inst}`);
    const limite = r.length + 1 + 300 + 1 + inst.length;
    const cortado = montarContexto({ cartao, instantaneo: inst, retomada: r }, limite);
    assert.ok(cortado.length <= limite);
    assert.ok(cortado.startsWith(`${r}\nGABARITO · cartão\n`));
    assert.ok(cortado.endsWith(inst), 'instantâneo inteiro');
    assert.match(cortado, /linha\(s\) do cartão omitida/);
    assert.deepEqual(montarContexto({ cartao, instantaneo: '', retomada: null }, 100_000), cartao);
  });
  test('montarContexto-sem-retomada-cabendo-igual-e4: sem retomada e cabendo, só o cartão e o instantâneo, na ordem da E4', () => {
    assert.equal(montarContexto({ cartao: 'A\nB', instantaneo: 'I', retomada: null }, 4329), 'A\nB\nI');
  });
  test('montarContexto-cartao-zera-depois-instantaneo: com o instantâneo maior que o espaço, o cartão sai e o instantâneo perde linhas do fim; retomada nunca', () => {
    const inst = ['Diário: 9 evento(s)', ...Array.from({ length: 40 }, (_, i) => `linha-${i}-${'i'.repeat(60)}`)].join('\n');
    const r = 'Loop da entrega X-1 em pouso: rode loop.mjs proxima e siga.';
    const out = montarContexto({ cartao: 'GABARITO\nModelo: x', instantaneo: inst, retomada: r }, 500);
    assert.ok(out.length <= 500, String(out.length));
    assert.ok(out.startsWith(`${r}\n`));
    assert.match(out, /instantâneo truncado$/);
    assert.doesNotMatch(out, /^GABARITO$/m);
  });
  test('montarContexto-retomada-maior-que-o-limite: único caso em que a retomada é cortada', () => {
    const out = montarContexto({ cartao: 'A', instantaneo: 'I', retomada: 'R'.repeat(200) }, 50);
    assert.equal(out, 'R'.repeat(50));
  });
});

describe('T9 · texto "fase N" do cartão (Sombra 2d.2)', () => {
  test('modelo sem resolvidoEm: "(b) não resolvido — gabarito-instalar (trocar orquestracao)" e ainda casa PENDENTE', () => {
    const cfg = JSON.parse(CONFIG());
    delete cfg.orquestracao.modelo.resolvidoEm;
    const ctx = coletar(repoGit({ 'harness.config.json': JSON.stringify(cfg) }), pluginFalso(), opts());
    const l = linha(montarCartao(ctx), 'Modelo:');
    assert.equal(l, 'Modelo: (b) não resolvido — gabarito-instalar (trocar orquestracao)');
    const cortado = cortarCartao(['T', 'Branch: b', `Plugins: ${'s'.repeat(60)}`, l], l.length + 'T'.length + 70);
    assert.ok(cortado.split('\n').includes(l), 'linha pendente sobrevive ao corte');
  });
});

describe('sessão de vaga no cartão (GM-31 T5, REQ-SES-1)', () => {
  const vivos = [];
  after(() => { for (const p of vivos) { try { process.kill(p.pid, 'SIGKILL'); } catch { /* já saiu */ } } });
  /** Um processo vivo de teto curto, para ter um pid real: o hook recebe o pid do `claude` em GABARITO_PID_RAIZ. */
  const processo = () => {
    const p = spawn(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], { stdio: 'ignore' });
    vivos.push(p);
    p.saiu = new Promise((ok) => p.on('exit', ok));
    return p;
  };
  const morrer = async (p) => { process.kill(p.pid, 'SIGKILL'); await p.saiu; };
  const novoEstado = () => realpathSync(mkdtempSync(join(tmpdir(), 'gm31-t5c-')));
  const novoToken = () => randomBytes(24).toString('hex');
  const reservar = (estado, token, regente) => {
    const r = V.mudarReserva('vaga-a', { GABARITO_ESTADO_DIR: estado }, () => ({
      token, nome: 'GM-99 validação', entrega: 'GM-99', em: Date.now(), prazo: Date.now() + 600000, tentativas: 1, ids: [],
      regente: regente ?? { sessao: 'regente-1', pid: process.pid, inicio: V.inicioDoProcesso(process.pid), entrega: 'GM-99', repo: '/x/regente', conta: '/x/conta' },
    }));
    assert.equal(r.ok && r.mudou, true);
  };
  const hook = (dir, entrada, env = {}) => {
    const e = { ...V.semVaga(process.env), GABARITO_INSTALLED_PLUGINS: '/nao/existe.json', ...env };
    delete e.CLAUDE_PROJECT_DIR;
    delete e.GABARITO_ESTADO_DIR;
    delete e.GABARITO_PID_RAIZ;
    Object.assign(e, env);
    const r = spawnSync(process.execPath, [SCRIPT, '--hook', '--root', dir, '--plugin-root', pluginFalso(), '--agora', AGORA], { cwd: dir, input: typeof entrada === 'string' ? entrada : JSON.stringify(entrada), encoding: 'utf8', env: e, timeout: 15000 });
    let j = null;
    try { j = JSON.parse(r.stdout); } catch { /* o teste assere */ }
    return { code: r.status, stderr: r.stderr, stdout: r.stdout, json: j, ctx: j?.hookSpecificOutput?.additionalContext, msg: j?.systemMessage };
  };
  const arvore = (raiz) => {
    const out = {};
    const anda = (d) => {
      for (const nome of readdirSync(d)) {
        const p = join(d, nome);
        if (lstatSync(p).isDirectory()) anda(p);
        else out[p.slice(raiz.length)] = readFileSync(p, 'utf8');
      }
    };
    if (existsSync(join(raiz, '.harness'))) anda(join(raiz, '.harness'));
    return out;
  };
  const eventosDe = (dir, tipo) => ler(dirEntrega(dir, 'PBI-123')).filter((e) => e.tipo === tipo);
  const PRIMEIRA = 'sessão recusada: a vaga vaga-a já tem dona; encerre';

  test('cartao-recusado-nao-grava: a cópia recebe só a recusa; sessao.inicio, guarda.heartbeat e o marcador não são gravados e o repositório não é lido', () => {
    const dir = repoGit({ ...CACHE_123 });
    const estado = novoEstado();
    const token = novoToken();
    reservar(estado, token);
    const vaga = { GABARITO_VAGA: 'vaga-a', GABARITO_VAGA_TOKEN: token, GABARITO_ESTADO_DIR: estado };
    // a dona: a 1ª sessão a iniciar cria a posse e recebe o cartão de sempre, com o diário gravado
    const D = processo();
    const d = hook(dir, { session_id: 'dona1111-aaaa', source: 'startup' }, { ...vaga, GABARITO_PID_RAIZ: String(D.pid) });
    assert.equal(d.code, 0, d.stderr);
    assert.match(d.ctx.split('\n')[0], /^GABARITO/);
    assert.equal(eventosDe(dir, 'sessao.inicio').length, 1, 'a dona grava sessao.inicio');
    assert.equal(eventosDe(dir, 'guarda.heartbeat').length, 1);
    assert.equal(existsSync(join(dir, '.harness', 'heartbeat.json')), true);
    const posse = readFileSync(join(estado, readdirSync(estado).find((n) => /\.posse\./.test(n))), 'utf8');
    const antes = arvore(dir);
    // a cópia: outro processo, mesmo token
    const C = processo();
    for (const [entrada, origem] of [[{ session_id: 'copia333-cccc', source: 'startup' }, 'startup'], [{ session_id: 'dona1111-aaaa', source: 'resume' }, 'resume'], [{ session_id: 'copia333-cccc', source: 'clear' }, 'clear'], [{ session_id: 'copia333-cccc', source: 'compact' }, 'compact']]) {
      const r = hook(dir, entrada, { ...vaga, GABARITO_PID_RAIZ: String(C.pid) });
      assert.equal(r.code, 0, r.stderr);
      assert.equal(r.ctx.split('\n')[0], PRIMEIRA, origem);
      assert.equal(r.msg.split('\n')[0], PRIMEIRA, origem);
      assert.doesNotMatch(r.stdout, new RegExp(token), 'o token nunca sai');
      assert.doesNotMatch(r.stdout, new RegExp(estado.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'o caminho da pasta de estado nunca sai');
      assert.doesNotMatch(r.ctx, /PBI:|Branch:|Modelo:|Diário:/, `${origem}: o repositório não é lido`);
      assert.deepEqual(arvore(dir), antes, `${origem}: nada gravado no repositório`);
      assert.equal(existsSync(join(dir, '.harness', 'entregas', 'PBI-123', 'events.copia333-cccc.jsonl')), false, origem);
    }
    assert.equal(readFileSync(join(estado, readdirSync(estado).find((n) => /\.posse\./.test(n))), 'utf8'), posse, 'a posse da dona não mudou');
    assert.equal(eventosDe(dir, 'sessao.inicio').length, 1);
  });

  test('cartao-recusado-nao-grava: sem confirmar a posse (sessão sem id, sem pid da raiz, pasta de estado torta, token que não é o vigente) a sessão de vaga é recusada, nunca ganha o cartão', () => {
    const dir = repoGit({ ...CACHE_123 });
    const estado = novoEstado();
    const token = novoToken();
    reservar(estado, token);
    const P = processo();
    const base = { GABARITO_VAGA: 'vaga-a', GABARITO_VAGA_TOKEN: token, GABARITO_ESTADO_DIR: estado, GABARITO_PID_RAIZ: String(P.pid) };
    const antes = arvore(dir);
    const casos = [
      ['sem session_id', {}, { source: 'startup' }],
      ['sem GABARITO_PID_RAIZ', { GABARITO_PID_RAIZ: '' }, { session_id: 'aaaa1111-bbbb', source: 'startup' }, true],
      ['GABARITO_PID_RAIZ torto', { GABARITO_PID_RAIZ: 'abc' }, { session_id: 'aaaa1111-bbbb', source: 'startup' }, true],
      ['pid que não existe', { GABARITO_PID_RAIZ: '2147483000' }, { session_id: 'aaaa1111-bbbb', source: 'startup' }, true],
      ['pasta de estado relativa', { GABARITO_ESTADO_DIR: 'rel/estado' }, { session_id: 'aaaa1111-bbbb', source: 'startup' }],
      ['sem pasta de estado nem HOME', { GABARITO_ESTADO_DIR: '', HOME: '' }, { session_id: 'aaaa1111-bbbb', source: 'startup' }],
      ['token que não é o vigente', { GABARITO_VAGA_TOKEN: novoToken() }, { session_id: 'aaaa1111-bbbb', source: 'startup' }],
      ['token torto', { GABARITO_VAGA_TOKEN: 'curto' }, { session_id: 'aaaa1111-bbbb', source: 'startup' }],
      ['sem apelido', { GABARITO_VAGA: '' }, { session_id: 'aaaa1111-bbbb', source: 'startup' }],
      ['resume sem posse', {}, { session_id: 'aaaa1111-bbbb', source: 'resume' }],
    ];
    for (const [rotulo, extra, entrada, semProcesso] of casos) {
      const r = hook(dir, entrada, { ...base, ...extra });
      assert.equal(r.code, 0, `${rotulo}: ${r.stderr}`);
      // GM-35 T4: sem o processo da sessão a vaga não foi tomada por ninguém, e a 1ª linha não fala em dona; os outros motivos ficam com a frase de sempre
      assert.match(r.ctx.split('\n')[0], semProcesso === true ? /^sessão recusada: não deu para ler o processo desta sessão; a vaga \S+ não foi tomada; encerre$/ : /^sessão recusada: a vaga \S+ já tem dona; encerre$/, rotulo);
      assert.doesNotMatch(r.ctx, /PBI:|Branch:/, rotulo);
      assert.deepEqual(arvore(dir), antes, `${rotulo}: nada gravado`);
    }
    assert.deepEqual(readdirSync(estado).filter((n) => /\.posse\./.test(n)), [], 'nenhuma posse criada pelas recusas');
    // o apelido que sai na mensagem é o da forma; fora dela vira `?`, nunca o texto do ambiente
    for (const torto of ['../x', 'a b', 'A', 'x'.repeat(40), '']) {
      const r = hook(dir, { session_id: 'aaaa1111-bbbb', source: 'startup' }, { ...base, GABARITO_VAGA: torto });
      assert.equal(r.ctx.split('\n')[0], 'sessão recusada: a vaga ? já tem dona; encerre', JSON.stringify(torto));
    }
  });

  test('cartao-recusado-nao-grava: posse que não grava (pasta de estado só de leitura) recusa a sessão, em vez de deixá-la com o cartão', { skip: typeof process.getuid === 'function' && process.getuid() === 0 ? 'root escreve em pasta sem permissão' : false }, () => {
    const dir = repoGit({ ...CACHE_123 });
    const estado = novoEstado();
    const token = novoToken();
    reservar(estado, token);
    const vaga = { GABARITO_VAGA: 'vaga-a', GABARITO_VAGA_TOKEN: token, GABARITO_ESTADO_DIR: estado };
    const D = processo();
    const d = hook(dir, { session_id: 'dona1111-aaaa', source: 'startup' }, { ...vaga, GABARITO_PID_RAIZ: String(D.pid) });
    assert.match(d.ctx.split('\n')[0], /^GABARITO/);
    const antes = arvore(dir);
    chmodSync(estado, 0o500);
    try {
      const r = hook(dir, { session_id: 'clear2222-bbbb', source: 'clear' }, { ...vaga, GABARITO_PID_RAIZ: String(D.pid) });
      assert.equal(r.code, 0, r.stderr);
      assert.equal(r.ctx.split('\n')[0], PRIMEIRA);
      assert.match(r.ctx, /motivo: posse_nao_gravada/);
      assert.deepEqual(arvore(dir), antes, 'nada gravado no repositório');
    } finally {
      chmodSync(estado, 0o700);
    }
  });

  test('cartao-recusado-nao-grava: sem token a sessão não é de vaga, não lê a posse e recebe o cartão de sempre', () => {
    const dir = repoGit({ ...CACHE_123 });
    const estado = novoEstado();
    reservar(estado, novoToken());
    const P = processo();
    const r = hook(dir, { session_id: 's-livre-1', source: 'startup' }, { GABARITO_ESTADO_DIR: estado, GABARITO_PID_RAIZ: String(P.pid) });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.ctx.split('\n')[0], /^GABARITO/);
    assert.equal(eventosDe(dir, 'sessao.inicio').length, 1);
    assert.deepEqual(readdirSync(estado).filter((n) => /\.posse\./.test(n)), []);
  });

  test('cartao-renova-a-regente: /clear e retomada da regente atualizam a reserva pelo hook real; sessão estranha e pasta torta não mudam nada nem derrubam o cartão', async () => {
    const dir = repoGit({ ...CACHE_123 });
    const estado = novoEstado();
    const token = novoToken();
    const R1 = processo();
    // a vaga registrada (sem o CLI): `renovarRegente` só olha as vagas que estão no registro da máquina
    assert.equal(V.criarExclusivo(V.arqRegistro(estado, 'vaga-a'), { apelido: 'vaga-a', raiz: dir, conta: '/x/conta', recursos: [], mcp: null, em: Date.now() }), true);
    reservar(estado, token, { sessao: 'reg-1', pid: R1.pid, inicio: V.inicioDoProcesso(R1.pid), entrega: 'GM-99', repo: '/x/regente', conta: '/x/conta' });
    const vigente = () => V.lerReserva(estado, 'vaga-a');
    const comEstado = { GABARITO_ESTADO_DIR: estado };
    assert.equal(vigente().n, 1);
    // /clear: a mesma regente (mesmo processo), conversa nova
    const c1 = hook(dir, { session_id: 'reg-2', source: 'clear' }, { ...comEstado, GABARITO_VAGA_TOKEN: '  ', GABARITO_PID_RAIZ: String(R1.pid) }); // token só de espaços não faz da regente uma sessão de vaga
    assert.equal(c1.code, 0, c1.stderr);
    assert.match(c1.ctx.split('\n')[0], /^GABARITO/);
    let v = vigente();
    assert.equal(v.n, 2, 'uma geração nova');
    assert.deepEqual([v.reserva.regente.sessao, v.reserva.regente.pid, v.reserva.regente.inicio], ['reg-2', R1.pid, V.inicioDoProcesso(R1.pid)]);
    assert.equal(v.reserva.token, token, 'o resto da reserva fica');
    assert.deepEqual(v.reserva.ids, []);
    // sessão estranha (outro processo, outra conversa): não muda
    const E = processo();
    const bytes = readFileSync(join(estado, 'vaga-a.reserva.2.json'), 'utf8');
    const e1 = hook(dir, { session_id: 'estranha-9', source: 'startup' }, { ...comEstado, GABARITO_PID_RAIZ: String(E.pid) });
    assert.equal(e1.code, 0, e1.stderr);
    assert.match(e1.ctx.split('\n')[0], /^GABARITO/, 'a sessão estranha recebe o cartão (não é de vaga)');
    assert.equal(vigente().n, 2);
    assert.equal(readFileSync(join(estado, 'vaga-a.reserva.2.json'), 'utf8'), bytes);
    // a regente morre e volta (--continue): mesma conversa, processo novo
    await morrer(R1);
    const R2 = processo();
    const r2 = hook(dir, { session_id: 'reg-2', source: 'resume' }, { ...comEstado, GABARITO_PID_RAIZ: String(R2.pid) });
    assert.equal(r2.code, 0, r2.stderr);
    v = vigente();
    assert.equal(v.n, 3);
    assert.deepEqual([v.reserva.regente.sessao, v.reserva.regente.pid, v.reserva.regente.inicio], ['reg-2', R2.pid, V.inicioDoProcesso(R2.pid)]);
    // pasta de estado torta: o cartão sai igual, sem derrubar o hook
    for (const torta of [{ GABARITO_ESTADO_DIR: 'rel/estado' }, { GABARITO_ESTADO_DIR: '', HOME: '' }]) {
      const t = hook(dir, { session_id: 'reg-2', source: 'clear' }, { ...torta, GABARITO_PID_RAIZ: String(R2.pid) });
      assert.equal(t.code, 0, t.stderr);
      assert.match(t.ctx.split('\n')[0], /^GABARITO/, JSON.stringify(torta));
    }
    assert.equal(vigente().n, 3);
  });
});

// ────────────────────────────────────────────────────────────── GM-27 T6 (REQ-SEG-2, #83): refs de origem no cartão

describe('GM-27 T6 · refs de origem no cartão', () => {
  const ORIGIN_HEAD = 'refs/remotes/origin/HEAD';
  const linhasDe = (dir) => montarCartao(coletar(dir, pluginFalso(), opts()));
  const dasRefs = (linhas) => linhas.filter((l) => l.startsWith('Refs: '));
  /** Remoto LOCAL (bare) com `main`, ligado como `origin` de `dir`; nada é buscado. */
  function ligarRemoto(dir) {
    const base = mkdtempSync(join(tmpdir(), 'cartao-remoto-'));
    const semente = join(base, 'semente');
    mkdirSync(semente);
    git(semente, 'init', '-q', '-b', 'main');
    writeFileSync(join(semente, 'a.txt'), 'x\n');
    git(semente, 'add', '-A');
    git(semente, 'commit', '-q', '-m', 'chore: semente');
    const bare = join(base, 'remoto.git');
    git(base, 'init', '-q', '--bare', '-b', 'main', bare);
    git(semente, 'push', '-q', bare, 'main');
    git(dir, 'remote', 'add', 'origin', bare);
    return bare;
  }
  /**
   * `origin/HEAD` ligado a `origin/main`, cujo commit tem (ou não) o harness.config.json. `conteudo` põe esse texto no arquivo DA REF;
   * a config local segue válida (o onboarding vem dela).
   */
  function comARef(dir, { configNaRef, conteudo }) {
    ligarRemoto(dir);
    if (conteudo !== undefined) {
      writeFileSync(join(dir, 'harness.config.json'), conteudo);
      git(dir, 'add', 'harness.config.json');
      git(dir, 'commit', '-q', '-m', 'chore: config');
      writeFileSync(join(dir, 'harness.config.json'), CONFIG());
    } else if (configNaRef) {
      git(dir, 'add', 'harness.config.json');
      git(dir, 'commit', '-q', '-m', 'chore: config');
    }
    git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    git(dir, 'symbolic-ref', ORIGIN_HEAD, 'refs/remotes/origin/main');
  }
  /**
   * git de mentira em primeiro no PATH: o que `GATE_ONDE` (lista) nomeia falha com rc 128 ou trava (`GATE_MODO`); o resto vai ao git real.
   * Nomes: `refs-origem` (for-each-ref da ref de origem), `ls-tree`, `show-origem` (o blob da ref, nunca o `HEAD:`), `remote`.
   */
  const FALSO = (() => {
    const real = spawnSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
    const dir = mkdtempSync(join(tmpdir(), 'git-falso-'));
    writeFileSync(join(dir, 'git'), `#!/bin/sh
sub=""
for a in "$@"; do case "$a" in -*) ;; *) sub="$a"; break;; esac; done
case "$sub" in
  show) case "$*" in *[0-9a-f][0-9a-f]:harness.config.json*) sub=show-origem;; esac;;
  for-each-ref) case "$*" in *refs/remotes/origin/HEAD*) sub=refs-origem;; esac;;
esac
case ",$GATE_ONDE," in
  *",$sub,"*) if [ "$GATE_MODO" = trava ]; then exec sleep 120; fi; exit 128;;
esac
if [ -n "$GATE_ATRASO" ]; then
  if [ -z "$GATE_UMA_VEZ" ]; then sleep "$GATE_ATRASO"; elif [ ! -e "$GATE_UMA_VEZ" ]; then : > "$GATE_UMA_VEZ"; sleep "$GATE_ATRASO"; fi
fi
exec "${real}" "$@"
`);
    chmodSync(join(dir, 'git'), 0o755);
    return dir;
  })();
  /** Roda `fn` com o git de mentira: `onde` falha (`modo` 'falha') ou trava ('trava'). Restaura o ambiente. */
  function comGitFalso(onde, modo, fn, extra = {}) {
    const ant = { PATH: process.env.PATH, GATE_ONDE: process.env.GATE_ONDE, GATE_MODO: process.env.GATE_MODO, GATE_ATRASO: process.env.GATE_ATRASO, GATE_UMA_VEZ: process.env.GATE_UMA_VEZ };
    Object.assign(process.env, { PATH: `${FALSO}:${ant.PATH}`, GATE_ONDE: onde, GATE_MODO: modo, ...extra });
    try {
      return fn();
    } finally {
      for (const [k, v] of Object.entries(ant)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  }
  const NENHUMA = (invalida, motivo) => ({ cfg: null, fonte: 'nenhuma', invalida, motivo });

  test('cartao-sem-origin-head: sem a ref e com remoto, 1 linha diz o que fica desligado e o comando exato; o comando repara e a linha some', async () => {
    const { avisoSemOriginHead, comandoRefsPreparar } = await import('../scripts/loop-refs.mjs');
    const dir = repoGit();
    ligarRemoto(dir);
    const refs = dasRefs(linhasDe(dir));
    assert.equal(refs.length, 1, refs.join('\n'));
    assert.equal(refs[0], `Refs: ${avisoSemOriginHead(comandoRefsPreparar())}`);
    for (const parte of [ORIGIN_HEAD, 'autonomia', 'permitidos', 'Sombra', 'loop.mjs refs preparar']) assert.ok(refs[0].includes(parte), parte);
    // o CLI real do cartão imprime a mesma linha, 1 vez
    const cli = spawnSync(process.execPath, [SCRIPT, '--root', dir, '--plugin-root', pluginFalso()], { encoding: 'utf8' });
    assert.equal(cli.stdout.split('\n').filter((l) => l.startsWith('Refs: ')).length, 1, cli.stdout);
    // o comando que a linha manda rodar repara o repositório temporário (com remoto local) e a linha some
    const comando = refs[0].split('rode: ')[1];
    const rodou = spawnSync('/bin/sh', ['-c', comando], { cwd: dir, encoding: 'utf8' });
    assert.equal(rodou.status, 0, `${comando}\n${rodou.stdout}${rodou.stderr}`);
    const depois = dasRefs(linhasDe(dir));
    assert.equal(depois.some((l) => l.includes('refs preparar')), false, 'depois do reparo o aviso que mandou rodá-lo some');
    // a ref veio do remoto, que não tem a config deste repositório: sobra o outro defeito, dito como outro
    assert.deepEqual(depois, [`Refs: ${AVISO_SEM_CONFIG_NA_ORIGEM}`]);
  });

  test('cartao-sem-remoto: sem o remoto origin a linha diz que falta o remoto (refs preparar sairia rc 1) e o que fazer; seguir a linha repara', async () => {
    const { comandoRefsPreparar } = await import('../scripts/loop-refs.mjs');
    const dir = repoGit();
    const refs = dasRefs(linhasDe(dir));
    assert.deepEqual(refs, [`Refs: ${avisoSemRemoto(comandoRefsPreparar())}`]);
    for (const parte of ['não tem o remoto origin', 'git remote add origin', ORIGIN_HEAD, 'autonomia', 'permitidos', 'Sombra', 'loop.mjs refs preparar']) assert.ok(refs[0].includes(parte), parte);
    // premissa: o comando sozinho, sem o remoto, é o que sai rc 1 e deixaria o aviso voltar a cada sessão
    const comando = refs[0].split('rode: ')[1];
    const sozinho = spawnSync('/bin/sh', ['-c', comando], { cwd: dir, encoding: 'utf8' });
    assert.notEqual(sozinho.status, 0, 'sem o remoto o comando recusa');
    // seguir a linha: adicionar o remoto e rodar o comando
    const bare = ligarRemoto(dir);
    assert.ok(bare.endsWith('remoto.git'));
    assert.equal(spawnSync('/bin/sh', ['-c', comando], { cwd: dir, encoding: 'utf8' }).status, 0);
    assert.equal(dasRefs(linhasDe(dir)).some((l) => l.includes('refs preparar')), false);
  });

  test('cartao-sem-origin-head: symref pendurado (a branch não existe aqui) também é ausente', () => {
    const dir = repoGit();
    git(dir, 'symbolic-ref', ORIGIN_HEAD, 'refs/remotes/origin/main');
    assert.equal(dasRefs(linhasDe(dir)).length, 1);
  });

  test('com-a-ref-nada-muda: com origin/HEAD e a config nela, o cartão não ganha linha nenhuma sobre refs', () => {
    const dir = repoGit();
    const antes = linhasDe(dir).filter((l) => !l.startsWith('Refs: '));
    comARef(dir, { configNaRef: true });
    const linhas = linhasDe(dir);
    assert.deepEqual(dasRefs(linhas), []);
    assert.equal(linhas.some((l) => l.includes('refs preparar') || l.includes(ORIGIN_HEAD)), false);
    assert.equal(linhas.length, antes.length, 'o mesmo número de linhas de antes da linha nova');
  });

  test('config-ausente-na-ref-e-outro-aviso: a ref existe e o arquivo não está nela: outra linha, sem o comando que não repara', () => {
    const dir = repoGit();
    comARef(dir, { configNaRef: false });
    const refs = dasRefs(linhasDe(dir));
    assert.equal(refs.length, 1, refs.join('\n'));
    assert.ok(refs[0].includes('harness.config.json ausente em refs/remotes/origin/HEAD'), refs[0]);
    assert.equal(refs[0].includes('refs preparar'), false, 'refs preparar não cria o arquivo');
    for (const parte of ['autonomia', 'permitidos', 'Sombra']) assert.ok(refs[0].includes(parte), parte);
    // outra mensagem que a da ref ausente
    assert.notEqual(refs[0], dasRefs(linhasDe(repoGit()))[0]);
    assert.equal(refs[0], `Refs: ${AVISO_SEM_CONFIG_NA_ORIGEM}`);
  });

  test('config-invalida-na-ref: JSON ilegível, array, escalar e null na ref têm texto próprio: nunca calado, nunca "ausente"', () => {
    for (const [nome, conteudo] of [['JSON ilegível', '{ nao json'], ['array', '[1, 2]'], ['escalar', '7'], ['texto', '"x"'], ['null', 'null']]) {
      const dir = repoGit();
      comARef(dir, { conteudo });
      assert.equal(lerConfigOrigin(dir).invalida, true, `${nome}: premissa, a lib marca inválida`);
      assert.deepEqual(dasRefs(linhasDe(dir)), [`Refs: ${AVISO_CONFIG_INVALIDA_NA_ORIGEM}`], nome);
    }
    for (const parte of [ORIGIN_HEAD, 'ilegível', 'autonomia', 'permitidos', 'Sombra']) assert.ok(AVISO_CONFIG_INVALIDA_NA_ORIGEM.includes(parte), parte);
    assert.equal(AVISO_CONFIG_INVALIDA_NA_ORIGEM.includes('refs preparar'), false, 'refs preparar não conserta o arquivo');
    assert.notEqual(AVISO_CONFIG_INVALIDA_NA_ORIGEM, AVISO_SEM_CONFIG_NA_ORIGEM);
  });

  test('leitura-do-git-falhou-nao-e-ausencia: com a ref e a config no lugar, git que falha em cada chamada diz "não conferido", nunca "ausente" nem calado', () => {
    // `ls-tree` só roda depois da falha do `show`: sozinho, a falha dele não muda a leitura (as 2 chamadas da base); com o `show`, a listagem falha também
    for (const [onde, motivo] of [['refs-origem', MOTIVO_ORIGIN_REFS_NAO_LIDAS], ['show-origem', MOTIVO_ORIGIN_CONFIG_NAO_LIDA], ['show-origem,ls-tree', MOTIVO_ORIGIN_CONFIG_NAO_LIDA]]) {
      const dir = repoGit();
      comARef(dir, { configNaRef: true });
      assert.deepEqual(dasRefs(linhasDe(dir)), [], `${onde}: controle, sem a falha a mesma ref passa calada`);
      assert.deepEqual(dasRefs(comGitFalso(onde, 'falha', () => linhasDe(dir))), [`Refs: ${NAO_CONFERIDO_GIT}`], onde);
      // a lib: motivo próprio da falha, sem invalidar a config e sem se confundir com as duas ausências
      assert.deepEqual(comGitFalso(onde, 'falha', () => lerConfigOrigin(dir)), NENHUMA(false, motivo), onde);
    }
    const dir = repoGit();
    comARef(dir, { configNaRef: true });
    assert.equal(comGitFalso('ls-tree', 'falha', () => lerConfigOrigin(dir)).fonte, 'origin', 'a listagem só entra depois da falha do show');
  });

  test('git-lento-que-responde-le-como-a-base: com 1 s e 4 s por chamada de git, cfg, fonte e invalida são os mesmos do git rápido (sem prazo na leitura)', () => {
    const dir = repoGit();
    comARef(dir, { configNaRef: true });
    const base = lerConfigOrigin(dir);
    assert.equal(base.fonte, 'origin');
    assert.notDeepEqual(base.cfg, null);
    for (const atraso of ['1', '4']) {
      const lido = comGitFalso('', 'falha', () => lerConfigOrigin(dir), { GATE_ATRASO: atraso, GATE_UMA_VEZ: '' });
      assert.deepEqual(lido, base, `${atraso} s por chamada`);
    }
  });

  test('git-lento-so-na-primeira-chamada: a 1ª e a 2ª leitura são iguais às do git rápido; um atraso não vira "nenhuma" nas seguintes', () => {
    const dir = repoGit();
    comARef(dir, { configNaRef: true });
    const base = lerConfigOrigin(dir);
    const marca = join(mkdtempSync(join(tmpdir(), 'git-uma-vez-')), 'ja-atrasou');
    const primeira = comGitFalso('', 'falha', () => lerConfigOrigin(dir), { GATE_ATRASO: '4', GATE_UMA_VEZ: marca });
    assert.ok(existsSync(marca), 'premissa: o git falso atrasou a 1ª chamada');
    const segunda = comGitFalso('', 'falha', () => lerConfigOrigin(dir), { GATE_ATRASO: '4', GATE_UMA_VEZ: marca });
    assert.deepEqual(primeira, base, '1ª leitura');
    assert.deepEqual(segunda, base, '2ª leitura');
  });

  test('git-travado-responde-no-prazo-curto: com o git travado, a linha do cartão diz "não conferido" em segundos e a leitura da ref nem é chamada, mesmo com a ref lendo bem', () => {
    const dir = repoGit();
    comARef(dir, { configNaRef: true });
    const t0 = Date.now();
    const linhas = comGitFalso('remote', 'trava', () => dasRefs(linhasDe(dir)));
    assert.deepEqual(linhas, [`Refs: ${NAO_CONFERIDO_GIT}`]);
    assert.ok(Date.now() - t0 < 8000, `a linha levou ${Date.now() - t0} ms`);
  });

  test('origin-um-motivo-por-caso: cada resultado de lerConfigOrigin tem motivo próprio, cfg, fonte e invalida fixos, em qualquer idioma do git', async () => {
    const ausente = repoGit();
    const pendurado = repoGit();
    git(pendurado, 'symbolic-ref', ORIGIN_HEAD, 'refs/remotes/origin/main');
    const semConfig = repoGit();
    comARef(semConfig, { configNaRef: false });
    const completo = repoGit();
    comARef(completo, { configNaRef: true });
    const invalidas = Object.fromEntries([['ilegivel', '{ nao json'], ['array', '[1]'], ['escalar', '7'], ['nulo', 'null']].map(([k, c]) => {
      const d = repoGit();
      comARef(d, { conteudo: c });
      return [k, d];
    }));
    const SEM_REF = 'sem refs/remotes/origin/HEAD';
    const SEM_ARQUIVO = 'harness.config.json ausente em origin/HEAD';
    const tabela = () => ({
      semRef: lerConfigOrigin(ausente),
      pendurado: lerConfigOrigin(pendurado),
      semConfig: lerConfigOrigin(semConfig),
      raizSemTexto: lerConfigOrigin(undefined),
      ilegivel: lerConfigOrigin(invalidas.ilegivel),
      array: lerConfigOrigin(invalidas.array),
      escalar: lerConfigOrigin(invalidas.escalar),
      nulo: lerConfigOrigin(invalidas.nulo),
    });
    const esperado = {
      semRef: NENHUMA(false, SEM_REF),
      pendurado: NENHUMA(false, SEM_REF),
      semConfig: NENHUMA(false, SEM_ARQUIVO),
      raizSemTexto: NENHUMA(false, SEM_REF),
      ilegivel: NENHUMA(true, 'harness.config.json de origin/HEAD inválido (JSON ilegível)'),
      array: NENHUMA(true, 'harness.config.json de origin/HEAD inválido (array, esperado objeto)'),
      escalar: NENHUMA(true, 'harness.config.json de origin/HEAD inválido (não é objeto JSON)'),
      nulo: NENHUMA(true, 'harness.config.json de origin/HEAD inválido (não é objeto JSON)'),
    };
    assert.deepEqual(tabela(), esperado);
    // o idioma do git não entra: nada aqui lê texto de erro dele
    const ant = process.env.LC_ALL;
    try {
      for (const idioma of ['C', 'pt_BR.UTF-8', 'de_DE.UTF-8']) {
        process.env.LC_ALL = idioma;
        assert.deepEqual(tabela(), esperado, idioma);
      }
    } finally {
      if (ant === undefined) delete process.env.LC_ALL; else process.env.LC_ALL = ant;
    }
    assert.deepEqual(lerConfigOrigin(completo), { cfg: JSON.parse(CONFIG()), fonte: 'origin', invalida: false, motivo: null });
    // as 3 falhas de leitura: motivos distintos entre si e das ausências
    const motivos = new Set([SEM_REF, SEM_ARQUIVO, MOTIVO_ORIGIN_REFS_NAO_LIDAS, MOTIVO_ORIGIN_CONFIG_NAO_LIDA]);
    assert.equal(motivos.size, 4);
    assert.equal(MOTIVO_SEM_CONFIG_NA_ORIGEM, SEM_ARQUIVO, 'o cartão compara o texto que a lib dá');
    // o `abrir` (loop.mjs) só sugere `refs preparar` quando o motivo é igual a este: ref ausente sim; git que não leu, nunca
    const { MOTIVO_SEM_ORIGIN_HEAD } = await import('../scripts/loop-refs.mjs');
    assert.equal(MOTIVO_SEM_ORIGIN_HEAD, SEM_REF);
    for (const m of [MOTIVO_ORIGIN_REFS_NAO_LIDAS, MOTIVO_ORIGIN_CONFIG_NAO_LIDA, SEM_ARQUIVO]) assert.notEqual(m, MOTIVO_SEM_ORIGIN_HEAD, m);
  });

  test('cartao-git-falha-nao-conferido: git que não responde nunca vira "presente" nem "ausente"', () => {
    const dir = repo({ 'harness.config.json': CONFIG() });
    const refs = dasRefs(linhasDe(dir));
    assert.deepEqual(refs, [`Refs: ${NAO_CONFERIDO_GIT}`]);
    assert.equal(refs[0].includes('refs preparar'), false);
  });

  describe('o módulo de refs do loop (import dinâmico)', () => {
    /** Cópia do cartão com o loop-refs ausente, que lança, ou igual; dist junto, senão o onboarding falha fechado e o cartão vira 1 linha. */
    function copiaDoCartao(loopRefs) {
      const raiz = mkdtempSync(join(tmpdir(), 'cartao-copia-'));
      for (const sub of ['scripts', 'lib', 'dist']) {
        mkdirSync(join(raiz, sub), { recursive: true });
        for (const f of readdirSync(join(here, '..', sub))) {
          if (sub === 'scripts' && f === 'loop-refs.mjs' && loopRefs !== 'igual') continue;
          if (lstatSync(join(here, '..', sub, f)).isFile()) copyFileSync(join(here, '..', sub, f), join(raiz, sub, f));
        }
      }
      if (loopRefs === 'lanca') writeFileSync(join(raiz, 'scripts', 'loop-refs.mjs'), 'throw new Error("falha de teste");\n');
      return join(raiz, 'scripts', 'cartao-sessao.mjs');
    }
    const refsDaCopia = (script, dir) => {
      const r = spawnSync(process.execPath, [script, '--root', dir, '--plugin-root', pluginFalso(), '--agora', AGORA], { cwd: dir, encoding: 'utf8', env: { ...process.env, GABARITO_INSTALLED_PLUGINS: '/nao/existe.json' } });
      assert.equal(r.status, 0, r.stderr);
      return r.stdout.split('\n').filter((l) => l.startsWith('Refs: '));
    };

    test('cartao-sem-loop-refs: cópia sem o módulo diz "ausente nesta cópia", nunca "presente" nem calada', () => {
      const refs = refsDaCopia(copiaDoCartao('ausente'), repoGit());
      assert.deepEqual(refs, [`Refs: ${NAO_CONFERIDO_SEM_FERRAMENTA}`]);
      assert.equal(refs[0].includes('refs preparar'), false);
    });

    test('cartao-loop-refs-lanca: módulo que existe e lança diz "não carregou", não "ausente nesta cópia"', () => {
      const refs = refsDaCopia(copiaDoCartao('lanca'), repoGit());
      assert.deepEqual(refs, [`Refs: ${NAO_CONFERIDO_FERRAMENTA_FALHOU}`]);
      assert.equal(refs[0].includes('ausente nesta cópia'), false);
      assert.equal(refs[0].includes('refs preparar'), false);
      assert.notEqual(NAO_CONFERIDO_FERRAMENTA_FALHOU, NAO_CONFERIDO_SEM_FERRAMENTA);
    });

    test('cartao-loop-refs-ok: a cópia com o módulo acusa a ref ausente (controle) e, com a ref no lugar, não precisa do módulo', () => {
      const igual = copiaDoCartao('igual');
      const semRemoto = refsDaCopia(igual, repoGit());
      assert.equal(semRemoto.length, 1);
      assert.match(semRemoto[0], /refs preparar$/);
      const completo = repoGit();
      comARef(completo, { configNaRef: true });
      assert.deepEqual(refsDaCopia(copiaDoCartao('lanca'), completo), []);
    });
  });

  test('refs-no-corte: a linha das refs conta como pendente: sai depois das informativas, nunca antes', () => {
    const info = (n) => `Modelo: ${'x'.repeat(40)} ${n}`;
    const refs = `Refs: ${AVISO_SEM_CONFIG_NA_ORIGEM}`;
    const linhas = ['GABARITO · cabeçalho', info(1), info(2), info(3), refs, info(4), info(5), info(6), 'R21: fim'];
    const cheio = linhas.join('\n').length;
    let comInformativa = 0;
    // do cheio até o menor limite em que a linha das refs ainda cabe sozinha (senão o corte a solta primeiro, por regra anterior a esta)
    for (let max = cheio - 1; max > refs.length + 90; max--) {
      const t = cortarCartao(linhas, max);
      if (t.includes('Modelo: ')) {
        comInformativa++;
        assert.ok(t.includes('Refs: '), `max ${max}: a linha das refs saiu antes de uma informativa\n${t}`);
      }
    }
    assert.ok(comInformativa > 0, 'premissa: o corte passou por estados com informativa e sem a última linha');
  });
});

describe('GM-27 T6 · git travado não derruba o hook do cartão (limite de 30 s)', () => {
  const ORIGIN_HEAD = 'refs/remotes/origin/HEAD';
  const HOOK_SH = join(here, '..', '..', 'hooks', 'session-card.sh');
  const RAIZ_PLUGIN = join(here, '..', '..');
  const instalado = existsSync(HOOK_SH) && existsSync(join(RAIZ_PLUGIN, '.claude-plugin', 'plugin.json'));
  const real = spawnSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  /** O mesmo git de mentira do bloco acima, com o mesmo contrato (`GATE_ONDE`, `GATE_MODO`). */
  const falso = () => {
    const dir = mkdtempSync(join(tmpdir(), 'git-trava-'));
    writeFileSync(join(dir, 'git'), `#!/bin/sh
sub=""
for a in "$@"; do case "$a" in -*) ;; *) sub="$a"; break;; esac; done
case "$sub" in
  show) case "$*" in *[0-9a-f][0-9a-f]:harness.config.json*) sub=show-origem;; esac;;
  for-each-ref) case "$*" in *refs/remotes/origin/HEAD*) sub=refs-origem;; esac;;
esac
case ",$GATE_ONDE," in
  *",$sub,"*) exec sleep 120;;
esac
exec "${real}" "$@"
`);
    chmodSync(join(dir, 'git'), 0o755);
    return dir;
  };
  function dirComARef() {
    const dir = repoGit();
    const base = mkdtempSync(join(tmpdir(), 'trava-remoto-'));
    const bare = join(base, 'remoto.git');
    git(base, 'init', '-q', '--bare', '-b', 'main', bare);
    git(dir, 'remote', 'add', 'origin', bare);
    git(dir, 'add', 'harness.config.json');
    git(dir, 'commit', '-q', '-m', 'chore: config');
    git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    git(dir, 'symbolic-ref', ORIGIN_HEAD, 'refs/remotes/origin/main');
    return dir;
  }
  const hookInteiro = (dir, onde, bin) => new Promise((resolve) => {
    const t0 = Date.now();
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, GATE_ONDE: onde, CLAUDE_PLUGIN_ROOT: RAIZ_PLUGIN, GABARITO_AVISO_UPDATE: '0', GABARITO_INSTALLED_PLUGINS: '/nao/existe.json' };
    delete env.CLAUDE_PROJECT_DIR;
    const p = spawn('bash', [HOOK_SH], { cwd: dir, env, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    const corte = setTimeout(() => p.kill('SIGKILL'), 40_000);
    p.on('close', (code) => {
      clearTimeout(corte);
      resolve({ code, out, err, ms: Date.now() - t0 });
    });
    p.stdin.end(JSON.stringify({ session_id: 's-travado', source: 'startup', hook_event_name: 'SessionStart', cwd: dir }));
  });

  test('hook-com-git-travado: com a sonda (git remote) travada, o session-card.sh termina com folga, com o resto do cartão e o doctor rodando sem cache', { skip: instalado ? false : 'cópia instalada: sem hooks/ do plugin' }, async () => {
    const bin = falso();
    const casos = [
      ['remote', dirComARef(), /^Refs: não conferido/m],
      ['remote', repoGit(), /^Refs: não conferido/m],
    ];
    for (const [onde, dir] of casos) assert.equal(existsSync(join(dir, '.harness', 'doctor-cache.json')), false, `${onde}: premissa, sem cache do doctor`);
    const rodadas = await Promise.all(casos.map(([onde, dir]) => hookInteiro(dir, onde, bin)));
    casos.forEach(([onde, dir, padrao], i) => {
      const r = rodadas[i];
      assert.equal(r.code, 0, `${onde}: ${r.err}`);
      assert.ok(r.ms < 20_000, `${onde}: o hook levou ${r.ms} ms (limite do hook: 30 s; folga de 10 s)`);
      const ctx = JSON.parse(r.out).hookSpecificOutput.additionalContext;
      assert.match(ctx, padrao, `${onde}\n${ctx}`);
      assert.match(ctx, /^R21: despache/m, `${onde}: o resto do cartão segue presente`);
      assert.match(ctx, /^PBI: PBI-123/m, `${onde}: o resto do cartão segue presente`);
      assert.equal(existsSync(join(dir, '.harness', 'doctor-cache.json')), true, `${onde}: o doctor filho terminou e gravou o cache`);
    });
  });
});

// ─────────────────────────────────────────────── GM-34 T3 (REQ-TOK-1): a janela de 1M no cartão da sessão
describe('janela de 1M no cartão (GM-34 T3)', () => {
  const ORIGIN_HEAD_REF = 'refs/remotes/origin/HEAD';
  const M1 = 'claude-opus-5-6';
  /** Repo onboarded com remoto: `contextoNaOrigem` (ou nada) vai para origin/HEAD; `extras` ficam só na árvore local. */
  function repoComOrigem({ contextoNaOrigem, configNaOrigem, extras = {} } = {}) {
    const dir = repoGit();
    const cfg = JSON.parse(CONFIG());
    if (contextoNaOrigem !== undefined) cfg.contexto = contextoNaOrigem;
    writeFileSync(join(dir, 'harness.config.json'), configNaOrigem ?? JSON.stringify(cfg));
    git(dir, 'add', 'harness.config.json');
    git(dir, 'commit', '-q', '-m', 'chore: config');
    const base = mkdtempSync(join(tmpdir(), 'janela-remoto-'));
    const bare = join(base, 'remoto.git');
    git(base, 'init', '-q', '--bare', '-b', 'main', bare);
    git(dir, 'remote', 'add', 'origin', bare);
    git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    git(dir, 'symbolic-ref', ORIGIN_HEAD_REF, 'refs/remotes/origin/main');
    if (configNaOrigem !== undefined) writeFileSync(join(dir, 'harness.config.json'), JSON.stringify(cfg));
    for (const [c, t] of Object.entries(extras)) {
      mkdirSync(dirname(join(dir, c)), { recursive: true });
      writeFileSync(join(dir, c), typeof t === 'string' ? t : JSON.stringify(t));
    }
    return dir;
  }
  const hookJanela = (dir, entrada, env = {}) => {
    const e = { ...process.env, GABARITO_INSTALLED_PLUGINS: '/nao/existe.json', GABARITO_AVISO_UPDATE: '0' };
    delete e.CLAUDE_CODE_DISABLE_1M_CONTEXT;
    Object.assign(e, env);
    const r = spawnSync(process.execPath, [SCRIPT, '--hook', '--root', dir, '--plugin-root', pluginFalso(), '--agora', AGORA], { cwd: dir, input: JSON.stringify(entrada), encoding: 'utf8', env: e, timeout: 15000 });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
  };
  const linhaJanela = (ctx) => ctx.split('\n').find((l) => /^GABARITO: janela de 1M/.test(l));
  const SO_JANELA = { '.claude/settings.json': { autoCompactWindow: 1000000 } };

  test('cartao-falta-chave-avisa: modelo de 1M e falta uma das 2: 1 linha com a que falta e o comando --atualizar; gravada aqui e ausente em origin/HEAD, vale depois do merge', () => {
    const entrada = { session_id: 'sj1', source: 'startup', model: M1 };
    // faltam as duas
    const a = linhaJanela(hookJanela(repoComOrigem(), entrada));
    assert.ok(a, 'há a linha');
    assert.match(a, /autoCompactWindow/);
    assert.match(a, /contexto\.max_tokens/);
    assert.match(a, /gabarito-instalar --atualizar/);
    // falta só o max_tokens
    const b = linhaJanela(hookJanela(repoComOrigem({ extras: SO_JANELA }), entrada));
    assert.match(b, /contexto\.max_tokens/);
    assert.doesNotMatch(b, /autoCompactWindow/);
    assert.match(b, /--atualizar/);
    // falta só a janela
    const c = linhaJanela(hookJanela(repoComOrigem({ contextoNaOrigem: { max_tokens: 500000 } }), entrada));
    assert.match(c, /autoCompactWindow/);
    assert.doesNotMatch(c, /contexto\.max_tokens/);
    assert.match(c, /--atualizar/);
    // [1m] no nome vale, mesmo em Sonnet 4.6
    assert.ok(linhaJanela(hookJanela(repoComOrigem(), { ...entrada, model: 'claude-sonnet-4-6[1m]' })));
    // gravada aqui (árvore local), ausente em origin/HEAD: vale depois do merge
    const dir = repoComOrigem({ extras: SO_JANELA });
    writeFileSync(join(dir, 'harness.config.json'), JSON.stringify({ ...JSON.parse(CONFIG()), contexto: { max_tokens: 500000 } }));
    const d = linhaJanela(hookJanela(dir, entrada));
    assert.match(d, /gravad[oa] aqui/);
    assert.match(d, /depois do merge/);
    assert.doesNotMatch(d, /--atualizar/);
  });

  test('cartao-diz-o-que-segura: janela presa por valor menor no topo ou no modelSettings do projeto: a linha diz o arquivo e a chave, e não manda rodar --atualizar', () => {
    const entrada = { session_id: 'sj2', source: 'startup', model: M1 };
    const casos = [
      [{ '.claude/settings.json': { modelSettings: { [M1]: { autoCompactWindow: 400000 } } } }, '.claude/settings.json', `modelSettings.${M1}.autoCompactWindow`],
      [{ '.claude/settings.local.json': { autoCompactWindow: 400000 } }, '.claude/settings.local.json', 'autoCompactWindow'],
      [{ '.claude/settings.json': { autoCompactWindow: 1000000, modelSettings: { [M1]: { autoCompactWindow: 'auto' } } } }, '.claude/settings.json', `modelSettings.${M1}.autoCompactWindow`],
    ];
    for (const [extras, arquivo, chave] of casos) {
      const l = linhaJanela(hookJanela(repoComOrigem({ extras }), entrada));
      assert.ok(l, JSON.stringify(extras));
      assert.ok(l.includes(arquivo), l);
      assert.ok(l.includes(chave), l);
      assert.doesNotMatch(l, /--atualizar/);
    }
    // entrada de OUTRO modelo não segura este
    const outro = linhaJanela(hookJanela(repoComOrigem({ extras: { '.claude/settings.json': { modelSettings: { 'claude-haiku-4-5': { autoCompactWindow: 100000 } } } } }), entrada));
    assert.match(outro, /--atualizar/, 'a entrada de outro modelo não segura; falta tudo e o comando vale');
  });

  test('cartao-cala: as 2 presentes com qualquer valor; modelo sem 1M; CLAUDE_CODE_DISABLE_1M_CONTEXT; modelo ausente; sem onboarding', () => {
    const entrada = { session_id: 'sj3', source: 'startup', model: M1 };
    const dois = () => repoComOrigem({ contextoNaOrigem: { max_tokens: 123 }, extras: { '.claude/settings.json': { autoCompactWindow: 400000 } } });
    assert.equal(linhaJanela(hookJanela(dois(), entrada)), undefined, 'as 2 presentes, com qualquer valor');
    for (const m of ['claude-sonnet-4-6', 'claude-opus-4-6', 'claude-haiku-4-5', 'claude-sonnet-4-5-20250929', 'claude-opus-4-1-20250805', 'claude-3-5-sonnet-20241022']) {
      assert.equal(linhaJanela(hookJanela(repoComOrigem(), { ...entrada, model: m })), undefined, `modelo sem 1M: ${m}`);
    }
    assert.equal(linhaJanela(hookJanela(repoComOrigem(), entrada, { CLAUDE_CODE_DISABLE_1M_CONTEXT: '1' })), undefined, 'CLAUDE_CODE_DISABLE_1M_CONTEXT');
    const { model: _sem, ...semModelo } = entrada;
    assert.equal(linhaJanela(hookJanela(repoComOrigem(), semModelo)), undefined, 'modelo ausente na entrada');
    assert.equal(linhaJanela(hookJanela(repoComOrigem(), { ...entrada, model: 7 })), undefined, 'modelo que não é texto');
    assert.equal(linhaJanela(hookJanela(repo(), entrada)), undefined, 'sem onboarding');
    // o mesmo repo sem as chaves avisa: o silêncio acima vem da regra, não do cenário
    assert.ok(linhaJanela(hookJanela(repoComOrigem(), entrada)));
  });

  test('cartao-janela-ilegivel: settings ou origin que não se lê: a linha diz não conferido e o cartão não lança', () => {
    const entrada = { session_id: 'sj4', source: 'startup', model: M1 };
    const a = linhaJanela(hookJanela(repoComOrigem({ extras: { '.claude/settings.json': '{ nao é json' } }), entrada));
    assert.match(a, /não conferid/);
    assert.ok(a.includes('.claude/settings.json'), a);
    const b = linhaJanela(hookJanela(repoComOrigem({ configNaOrigem: '{ nao é json' }), entrada));
    assert.match(b, /não conferid/);
    assert.doesNotMatch(b, /--atualizar/);
    assert.doesNotThrow(() => coletar(repoComOrigem(), pluginFalso(), opts({ modelo: { x: 1 } })));
  });

  test('cartao-janela-ilegivel-origin: o git não leu as refs ou o arquivo de origin/HEAD: "não conferida", nunca "vale depois do merge"; ref ou arquivo ausente segue como falta', () => {
    const comMaxLocal = () => {
      const dir = repoComOrigem({ contextoNaOrigem: { max_tokens: 500000 }, extras: SO_JANELA });
      writeFileSync(join(dir, 'harness.config.json'), JSON.stringify({ ...JSON.parse(CONFIG()), contexto: { max_tokens: 500000 } }));
      return dir;
    };
    // controle: o git lê tudo, as 2 chaves estão em origin/HEAD e no projeto: cala
    assert.equal(linhaDaJanela(comMaxLocal(), M1, {}), null);
    // as refs não se leem (a pasta .git quebrada): o git falha em tudo
    const a = comMaxLocal();
    writeFileSync(join(a, '.git', 'HEAD'), 'lixo\n');
    assert.match(linhaDaJanela(a, M1, {}), /não conferid.*git não leu refs\/remotes\/origin\/HEAD/);
    assert.doesNotMatch(linhaDaJanela(a, M1, {}), /depois do merge|--atualizar/);
    // a ref existe e o blob do harness.config.json de origin/HEAD sumiu: o git não leu o arquivo
    const b = comMaxLocal();
    const sha = git(b, 'rev-parse', 'HEAD:harness.config.json');
    rmSync(join(b, '.git', 'objects', sha.slice(0, 2), sha.slice(2)), { force: true });
    assert.equal(lerConfigOrigin(b).motivo, MOTIVO_ORIGIN_CONFIG_NAO_LIDA, 'premissa: o motivo é o do arquivo não lido');
    assert.match(linhaDaJanela(b, M1, {}), /não conferid.*git não leu harness\.config\.json de origin\/HEAD/);
    assert.doesNotMatch(linhaDaJanela(b, M1, {}), /depois do merge|--atualizar/);
    // ref ausente (sem origin) segue como falta
    assert.match(linhaDaJanela(repoGit({ '.claude/settings.json': JSON.stringify({ autoCompactWindow: 1000000 }) }), M1, {}), /contexto\.max_tokens.*--atualizar/);
    assert.equal(lerConfigOrigin(repoGit()).motivo.includes('sem refs/remotes/origin/HEAD'), true);
  });

  test('cartao-segura-qualquer-modelo-de-1m: o cartão usa o mesmo critério do comando: entrada de OUTRO modelo de 1M, por chave curta e por nome com data, segura e não manda rodar --atualizar', () => {
    const casos = [
      ['claude-opus-5-6', { 'claude-sonnet-5': { autoCompactWindow: 400000 } }, 'claude-sonnet-5'],
      ['claude-opus-5-6', { opus: { autoCompactWindow: 400000 } }, 'opus'],
      ['claude-opus-5-6-20261101', { 'claude-opus-5-6': { autoCompactWindow: 400000 } }, 'claude-opus-5-6'],
      ['us.anthropic.claude-opus-5-6-v1:0', { 'claude-opus-5-6': { autoCompactWindow: 400000 } }, 'claude-opus-5-6'],
      ['claude-sonnet-4-6[1m]', { 'claude-sonnet-4-6': { autoCompactWindow: 400000 } }, 'claude-sonnet-4-6'],
      ['claude-opus-4-6[1m]', { 'claude-opus-4-6': { autoCompactWindow: 'auto' } }, 'claude-opus-4-6'],
    ];
    for (const [sessao, modelSettings, chave] of casos) {
      const l = linhaDaJanela(repoComOrigem({ extras: { '.claude/settings.json': { modelSettings } } }), sessao, {});
      assert.ok(l && l.includes(`modelSettings.${chave}.autoCompactWindow`) && !/--atualizar/.test(l), `${sessao} / ${chave}: ${l}`);
    }
  });

  test('cartao-settings-ignorado-diz: settings do projeto ignorado pelo git: a linha diz que é ignorado e não manda rodar --atualizar, que não gravaria nada que chegue a quem clona', () => {
    const l = linhaDaJanela(repoComOrigem({ extras: { '.gitignore': '.claude/\n' } }), M1, {});
    assert.match(l, /não chega a quem clona: .*é ignorado pelo git/);
    assert.doesNotMatch(l, /não conferid|undefined/);
    assert.doesNotMatch(l, /--atualizar/);
    // contexto que não é objeto: o comando recusa, então o cartão não manda rodá-lo
    const dir = repoComOrigem();
    writeFileSync(join(dir, 'harness.config.json'), JSON.stringify({ ...JSON.parse(CONFIG()), contexto: 7 }));
    const c = linhaDaJanela(dir, M1, {});
    assert.match(c, /não conferid/);
    assert.doesNotMatch(c, /--atualizar/);
  });

  test('cartao-resultado-usa-origin: o que resulta sai do max_tokens de origin/HEAD, não do gravado só aqui', () => {
    const local400 = { '.claude/settings.local.json': { autoCompactWindow: 400000 } };
    // origin/HEAD tem 500 mil: compacta antes, por causa do arquivo e da chave
    const a = linhaDaJanela(repoComOrigem({ contextoNaOrigem: { max_tokens: 500000 }, extras: local400 }), M1, {});
    assert.match(a, /não chega a ser limpa em 500 mil tokens: .*por causa de \.claude\/settings\.local\.json \(autoCompactWindow/);
    // só aqui: ainda vale o padrão de 200 mil
    const dir = repoComOrigem({ extras: local400 });
    writeFileSync(join(dir, 'harness.config.json'), JSON.stringify({ ...JSON.parse(CONFIG()), contexto: { max_tokens: 500000 } }));
    assert.match(linhaDaJanela(dir, M1, {}), /passa a ser limpa em 200 mil tokens \(o limite padrão\)/);
  });

  test('cartao-nao-conferida-com-origin-lida: origin/HEAD se lê, mas o settings local ou o check-ignore não: "não conferida", mesmo com as 2 chaves no projeto', () => {
    const local = linhaDaJanela(repoComOrigem({ contextoNaOrigem: { max_tokens: 500000 }, extras: { ...SO_JANELA, '.claude/settings.local.json': '{ nao é json' } }), M1, {});
    assert.match(local ?? 'calou', /janela de 1M não conferida \(\.claude\/settings\.local\.json: /);
    // índice corrompido: as refs e a config se leem, o check-ignore não
    const dir = repoComOrigem();
    writeFileSync(join(dir, '.git', 'index'), 'lixo');
    assert.equal(lerConfigOrigin(dir).motivo, null, 'premissa: origin/HEAD se lê');
    const l = linhaDaJanela(dir, M1, {});
    assert.match(l, /janela de 1M não conferida \(não consegui conferir se .* é ignorado pelo git/);
    assert.doesNotMatch(l, /--atualizar/);
  });

  test('cartao-so-manda-o-que-grava:settings ou .claude em symlink e arquivo sem escrita: o cartão diz o motivo do ensaio e não manda rodar --atualizar', () => {
    const symlink = repoComOrigem({ extras: { 'real.json': {} } });
    mkdirSync(join(symlink, '.claude'));
    symlinkSync('../real.json', join(symlink, '.claude', 'settings.json'));
    const pasta = repoComOrigem({ extras: { 'claude-real/settings.json': {} } });
    symlinkSync('claude-real', join(pasta, '.claude'));
    const casos = [[symlink, /settings\.json é um symlink/], [pasta, /\.claude é um symlink/]];
    if (process.getuid?.() !== 0) {
      const ro = repoComOrigem({ extras: { '.claude/settings.json': {} } });
      chmodSync(join(ro, '.claude', 'settings.json'), 0o444);
      casos.push([ro, /sem permissão de escrita/]);
    }
    for (const [dir, motivo] of casos) {
      const l = linhaDaJanela(dir, M1, {});
      assert.match(l, motivo);
      assert.doesNotMatch(l, /--atualizar|não conferid/);
    }
  });

  test('cartao-sem-1m-nao-avisa:modelo sem janela de 1M não recebe a linha, mesmo com as 2 chaves ausentes', () => {
    assert.ok(linhaDaJanela(repoComOrigem(), M1, {}), 'controle: modelo de 1M recebe');
    for (const m of ['claude-haiku-4-5', 'claude-sonnet-4-6', 'claude-opus-4-1-20250805']) assert.equal(linhaDaJanela(repoComOrigem(), m, {}), null, m);
  });
});

describe('relogio parado no cartão (GM-34 T6, REQ-REL-1)', () => {
  const MS = Date.parse(AGORA);
  const MINUTO = 60_000;
  const HORA_MS = 60 * MINUTO;
  const PBI = 'PBI-123';
  const horaLocal = (ms) => {
    const d = new Date(ms);
    const p2 = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
  };
  /** O hook real do cartão (`--hook`) sobre `dir`, com o script dado: o texto que a sessão recebe. */
  const hookRelogio = (dir, script = SCRIPT) => {
    const e = { ...process.env, GABARITO_INSTALLED_PLUGINS: '/nao/existe.json', GABARITO_AVISO_UPDATE: '0' };
    delete e.CLAUDE_PROJECT_DIR;
    const r = spawnSync(process.execPath, [script, '--hook', '--root', dir, '--plugin-root', pluginFalso(), '--agora', AGORA], { cwd: dir, input: JSON.stringify({ session_id: 's-rel', source: 'startup' }), encoding: 'utf8', env: e, timeout: 15000 });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
  };
  const doRelogio = (ctx) => ctx.split('\n').filter((l) => /^GABARITO: relógio/.test(l));
  const comBatida = (atrasoMs, branch = 'feat/PBI-123-x') => {
    const dir = repoGit({ ...CACHE_123 }, branch);
    gravarBatida(dir, PBI, MS - atrasoMs);
    return dir;
  };
  const ESCRITA = (dir, texto) => { mkdirSync(dirname(arquivoDaBatida(dir, PBI)), { recursive: true }); writeFileSync(arquivoDaBatida(dir, PBI), texto); };

  test('relogio-parado-no-cartao: batida da entrega com mais de 5 min ⇒ 1 linha com a hora da última volta, e só 1', () => {
    const ctx = hookRelogio(comBatida(6 * MINUTO));
    assert.deepEqual(doRelogio(ctx), [`GABARITO: relógio do loop parado desde ${horaLocal(MS - 6 * MINUTO)} (entrega ${PBI})`]);
    assert.match(ctx, /^Branch: /m, 'o resto do cartão segue');
  });
  test('relogio-parado-no-cartao (limite): 5 min exatos ainda não é parado; 1 ms a mais é', () => {
    assert.equal(RELOGIO_PARADO_MS, 5 * MINUTO);
    assert.deepEqual(doRelogio(hookRelogio(comBatida(5 * MINUTO))), []);
    assert.equal(doRelogio(hookRelogio(comBatida(5 * MINUTO + 1))).length, 1);
  });
  test('relogio-parado-no-cartao (recente, ausente ou do futuro): batida de 1 min, entrega sem batida e batida adiante da hora do cartão não dão linha', () => {
    assert.deepEqual(doRelogio(hookRelogio(comBatida(MINUTO))), []);
    assert.deepEqual(doRelogio(hookRelogio(comBatida(-HORA_MS))), []);
    assert.deepEqual(doRelogio(hookRelogio(repoGit({ ...CACHE_123 }))), [], 'o relógio nunca correu aqui');
  });
  test('relogio-parado-no-cartao (entrega publicada): batida velha de entrega encerrada não dá linha', () => {
    const dir = comBatida(2 * HORA_MS);
    assert.equal(doRelogio(hookRelogio(dir)).length, 1, 'controle: a mesma batida, entrega em andamento');
    append(dirEntrega(dir, PBI), 's-enc', { ts: '2026-09-24T11:00:00.000Z', autor: 'a@b.dev', sessao: 's-enc', agente: 'orquestrador', tipo: 'entrega.encerrada', dados: { entrega: PBI, pr: 5, via: 'head', mergeado_em: '2026-09-24T10:59:00.000Z' } });
    assert.deepEqual(doRelogio(hookRelogio(dir)), []);
  });
  test('relogio-parado-no-cartao (ilegível): batida que não se lê vira "não conferido", nunca parado nem em dia', () => {
    for (const texto of ['{nao-json', '[]', JSON.stringify({ em: 'ontem' }), JSON.stringify({})]) {
      const dir = repoGit({ ...CACHE_123 });
      ESCRITA(dir, texto);
      assert.deepEqual(doRelogio(hookRelogio(dir)), [`GABARITO: relógio não conferido (a batida da entrega ${PBI} está ilegível)`], texto);
    }
  });
  test('relogio-parado-no-cartao (sem entrega ou sem onboarding): branch fora do padrão e repo sem onboarding não leem a batida', () => {
    assert.deepEqual(doRelogio(hookRelogio(comBatida(HORA_MS, 'main'))), []);
    const dir = repo({});
    git(dir, 'init', '-q');
    git(dir, 'symbolic-ref', 'HEAD', 'refs/heads/main');
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'chore: init');
    git(dir, 'checkout', '-q', '-b', 'feat/PBI-123-x');
    gravarBatida(dir, PBI, MS - HORA_MS);
    assert.deepEqual(hookRelogio(dir).split('\n').filter((l) => /relógio/.test(l)), []);
  });
  test('relogio-parado-no-cartao (cópia sem a lib): a cópia do cartão sem lib/relogio-batida.mjs sai com o mesmo cartão e sem a linha, mesmo com batida velha', () => {
    const gates = join(here, '..');
    const copia = mkdtempSync(join(tmpdir(), 'cartao-sem-lib-'));
    cpSync(gates, copia, { recursive: true, filter: (src) => !/[\\/](node_modules|test|src)([\\/]|$)/.test(src.slice(gates.length)) && !src.endsWith('relogio-batida.mjs') });
    assert.equal(existsSync(join(copia, 'lib', 'relogio-batida.mjs')), false, 'preparo: a cópia não tem a lib');
    assert.ok(existsSync(join(copia, 'scripts', 'cartao-sessao.mjs')));
    const dir = comBatida(HORA_MS);
    const original = hookRelogio(dir);
    const copiado = hookRelogio(dir, join(copia, 'scripts', 'cartao-sessao.mjs'));
    assert.equal(doRelogio(original).length, 1, 'controle: o original tem a linha');
    assert.deepEqual(doRelogio(copiado), []);
    const cartao = (ctx) => ctx.split('\n').filter((l) => /^(GABARITO ·|Modelo:|Branch:|PBI:|Em voo:|Doctor:|Envelhecidos:|Ledger:|Harness:|Plugins:|R21)/.test(l));
    assert.deepEqual(cartao(copiado), cartao(original));
  });
  test('relogio-parado-no-cartao (pura): linhaDoRelogio sem lib, sem entrega ou com lib que lança devolve null; cada estado da lib tem a sua saída', () => {
    const lib = (r) => ({ lerBatida: () => r });
    assert.equal(linhaDoRelogio('/r', PBI, MS, null), null);
    assert.equal(linhaDoRelogio('/r', null, MS, lib({ estado: 'ok', ms: 0 })), null);
    assert.equal(linhaDoRelogio('/r', 7, MS, lib({ estado: 'ok', ms: 0 })), null);
    assert.equal(linhaDoRelogio('/r', PBI, MS, { lerBatida: () => { throw new Error('x'); } }), null);
    assert.equal(linhaDoRelogio('/r', PBI, MS, lib({ estado: 'ausente' })), null);
    assert.match(linhaDoRelogio('/r', PBI, MS, lib({ estado: 'ilegivel' })), /não conferido/);
    assert.match(linhaDoRelogio('/r', PBI, MS, lib({ estado: 'ok', ms: MS - 6 * MINUTO })), /parado desde/);
    assert.equal(linhaDoRelogio('/r', PBI, MS, lib({ estado: 'ok', ms: MS - 5 * MINUTO })), null);
    assert.equal(linhaDoRelogio('/r', PBI, MS, lib({ estado: 'ok', ms: Number.NaN })), null);
  });
});
