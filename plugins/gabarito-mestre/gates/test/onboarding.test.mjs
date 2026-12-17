/**
 * T6a (GM-13, E5a, ONB-1): coleta e detecção do onboarding.
 *
 * Fixtures guardam SÓ arquivos; o git (init, remoto bare, `remote set-head`, commits datados) é montado em mkdtemp,
 * nunca commitado dentro do repo (repo aninhado). `hoje` é fixo no passado e os commits levam datas explícitas: a
 * janela de 60 d nunca depende do relógio. `claude mcp list` é sempre injetado (`rodar`): o resultado real depende da
 * conta e da rede. Costura (P9): o CLI `detectar` atravessa `rodarReal` → `claude` (falso, no PATH) → git real →
 * coletarFatos → detectar.
 *
 * MUTAÇÕES (task-6a-mut.json, sobre scripts/onboarding.mjs): M-ONB2, M-ONB8 … M-ONB14 e as do arquivo.
 */

import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, cpSync, realpathSync, rmSync, chmodSync } from 'node:fs';
import { tmpdir, homedir, availableParallelism } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { execFileSync, spawnSync } from 'node:child_process';
import { CHAVES_AUTONOMIA, ORDEM_ITENS, coletarFatos, detectar, detectarSuites, itensDaPrevia, rodarReal, lerWorkflow, TIMEOUT_MCP_MS, perguntas, previa, configDasRespostas, gravar, MOTIVO_BRANCHPADRAO, MAX_PERGUNTAS, conectoresDePlanejamento } from '../scripts/onboarding.mjs';
import { coletar as coletarCartao } from '../scripts/cartao-sessao.mjs';
import { lerConfigEntrega, politicaEfetiva } from '../dist/entrega.js';
import { PERFIS_MODELO } from '../lib/config.mjs';
import { acharProibidos } from '../lib/glossario.mjs';
import { conferirExecutavel } from '../scripts/plano-executavel.mjs';
import * as capacidade from '../scripts/capacidade.mjs';

const require = createRequire(import.meta.url);
const AQUI = dirname(fileURLToPath(import.meta.url));
const CLI = join(AQUI, '..', 'scripts', 'onboarding.mjs');
const FIX = join(AQUI, 'fixtures', 'onboarding');
const HOJE = '2025-06-30'; // janela: 2025-05-01T00:00:00Z em diante
const CLICKUP = 'claude.ai ClickUp: https://mcp.clickup.com/mcp - ✔ Connected\n';
const limpar = [];
after(() => { for (const d of limpar) rmSync(d, { recursive: true, force: true }); });

const novoDir = (prefixo = 'gm-onb-') => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), prefixo)));
  limpar.push(d);
  return d;
};

/** Escreve `arquivos` ({caminho: texto}) numa pasta nova (sem git). */
function raizCom(arquivos = {}) {
  const d = novoDir();
  for (const [c, t] of Object.entries(arquivos)) {
    mkdirSync(dirname(join(d, c)), { recursive: true });
    writeFileSync(join(d, c), t);
  }
  return d;
}

const ok = (stdout) => ({ rc: 0, stdout, stderr: '', motivo: null });
/** `rodar` com o `claude` falso; todo o resto (git) é real. */
const rodarCom = (claude, extra) => (cmd, args, opts) => {
  if (extra) {
    const r = extra(cmd, args, opts);
    if (r) return r;
  }
  if (cmd === 'claude') return typeof claude === 'function' ? claude(args, opts) : typeof claude === 'string' ? ok(claude) : claude;
  return rodarReal(cmd, args, opts);
};
const fatosDe = (raiz, { claude = CLICKUP, hoje = HOJE, extra } = {}) => coletarFatos(raiz, { rodar: rodarCom(claude, extra), hoje });
const itensDe = (raiz, opts) => Object.fromEntries(detectar(fatosDe(raiz, opts)).map((i) => [i.item, i]));

// ────────────────────────────────────────────────────────────── git em mkdtemp

const quando = (dia, hora = '12:00:00') => ({ GIT_AUTHOR_DATE: `${dia}T${hora}Z`, GIT_COMMITTER_DATE: `${dia}T${hora}Z` });
function G(dir, args, env = {}) {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}
let contador = 0;

/** Repo com remoto bare, trunk `trunk`, `origin/HEAD` ⇒ trunk. Commit inicial em 2025-01-01 (fora da janela). */
function montarRepo(dir, trunk = 'main') {
  G(dir, ['init', '-q', '-b', trunk]);
  G(dir, ['add', '-A']);
  G(dir, ['commit', '-q', '--allow-empty', '-m', 'init'], quando('2025-01-01'));
  const bare = novoDir('gm-onb-bare-');
  G(bare, ['init', '-q', '--bare', '-b', trunk]);
  G(dir, ['remote', 'add', 'origin', bare]);
  G(dir, ['push', '-q', 'origin', trunk]);
  G(dir, ['remote', 'set-head', 'origin', trunk]);
  return dir;
}
/** Nova branch remota a partir de `de`. */
function criarBase(dir, nome, de) {
  G(dir, ['checkout', '-q', '-b', nome, de]);
  G(dir, ['push', '-q', 'origin', nome]);
}
/** Merge de PR (--no-ff) em `base`, na `data`. */
function mergear(dir, base, data) {
  contador += 1;
  const ramo = `f${contador}`;
  G(dir, ['checkout', '-q', '-b', ramo, base]);
  writeFileSync(join(dir, `${ramo}.txt`), ramo);
  G(dir, ['add', '-A']);
  G(dir, ['commit', '-q', '-m', `feat: ${ramo}`], quando(data));
  G(dir, ['checkout', '-q', base]);
  G(dir, ['merge', '-q', '--no-ff', '-m', `Merge ${ramo}`, ramo], quando(data));
  G(dir, ['push', '-q', 'origin', base]);
}
/** Commit simples (1 pai) em `base`, com `assunto`. */
function commitar(dir, base, assunto, data, hora = '12:00:00') {
  contador += 1;
  G(dir, ['checkout', '-q', base]);
  writeFileSync(join(dir, `c${contador}.txt`), assunto);
  G(dir, ['add', '-A']);
  G(dir, ['commit', '-q', '-m', assunto], quando(data, hora));
  G(dir, ['push', '-q', 'origin', base]);
}
function fixtureComGit(nome, trunk = 'main') {
  const d = novoDir();
  cpSync(join(FIX, nome), d, { recursive: true });
  return montarRepo(d, trunk);
}
const repoVazio = (trunk = 'main') => montarRepo(raizCom({ 'package.json': '{"name":"x"}' }), trunk);

// ────────────────────────────────────────────────────────────── fixtures completa e monorepo

describe('fixtures', () => {
  test('fixture-completa-tudo-detectado', () => {
    const raiz = fixtureComGit('completa', 'trunk');
    const itens = detectar(fatosDe(raiz));
    assert.deepEqual(itens.map((i) => i.item), ORDEM_ITENS);
    for (const i of itens) {
      assert.equal(i.estado, 'detectado', `${i.item}: ${i.motivo ?? ''}`);
      assert.ok(i.fonte.length > 0, `${i.item} sem fonte`);
      assert.deepEqual(i.candidatos, []);
    }
    const por = Object.fromEntries(itens.map((i) => [i.item, i]));
    assert.equal(por.tipo_repo.valor, 'app');
    assert.deepEqual(por.ambientes.valor, { producao: 'production', outros: ['staging'] });
    // REQ-ONB-1: o conector da conta não é adotado; só aparece na fonte
    assert.deepEqual(por.planejamento.valor, { ferramenta: 'arquivos', mcp: null });
    assert.match(por.planejamento.fonte, /conector disponível, não adotado: claude\.ai ClickUp/);
    assert.equal(por.versionamento.valor, 'trunk');
    assert.deepEqual(por.orquestracao.valor, { simultaneos: 2, teto: 4 });
    // .env.example: só o NOME da chave; o valor nunca aparece
    const tudo = JSON.stringify({ fatos: fatosDe(raiz), itens });
    assert.ok(!tudo.includes('SEGREDO-NAO-LER') && !tudo.includes('postgres://'), 'valor do .env.example vazou');
  });

  test('fixture-monorepo-tres-nao-resolvidos', () => {
    const raiz = fixtureComGit('monorepo', 'main');
    const itens = Object.fromEntries(detectar(fatosDe(raiz, { claude: 'No MCP servers configured.\n' })).map((i) => [i.item, i]));
    assert.deepEqual(Object.values(itens).map((i) => i.estado), ['ambiguo', 'nao_detectado', 'detectado', 'detectado', 'detectado']);
    assert.equal(itens.tipo_repo.valor, 'app');
    assert.deepEqual(itens.tipo_repo.candidatos, ['app', 'repo-sem-app']);
    assert.match(itens.tipo_repo.fonte, /workspaces/);
    assert.match(itens.tipo_repo.fonte, /turbo\.json/);
    assert.equal(itens.ambientes.motivo, 'CI sem deploy');
    assert.deepEqual(itens.planejamento.valor, { ferramenta: 'arquivos', mcp: null }, 'REQ-ONB-1: sem conector, o planejamento é arquivos');
    assert.equal(itens.versionamento.valor, 'main');
  });
});

// ────────────────────────────────────────────────────────────── claude mcp list

describe('coletar claude mcp list', () => {
  test('coletar-mcp-falha-x-saida-torta', () => {
    const casos = [
      [{ rc: 1, stdout: '', stderr: 'boom', motivo: null }, 'claude mcp list falhou (rc 1)'],
      [{ rc: null, stdout: '', stderr: '', motivo: 'timeout' }, 'claude mcp list falhou (timeout)'],
      [{ rc: null, stdout: '', stderr: '', motivo: 'ausente' }, 'claude mcp list falhou (ausente)'],
      [ok('isto nao e a lista de servidores\noutra linha qualquer\n'), 'saída ilegível'],
      [ok(''), 'saída ilegível'],
    ];
    const motivos = new Set();
    for (const [claude, motivo] of casos) {
      const f = fatosDe(raizCom(), { claude });
      assert.equal(f.mcps, null, motivo);
      assert.equal(f.motivos.mcps, motivo);
      motivos.add(f.motivos.mcps);
      const p = detectar(f).find((i) => i.item === 'planejamento');
      // REQ-ONB-1: `claude mcp list` falhando não gera pergunta nem muda o valor
      assert.equal(p.estado, 'detectado');
      assert.deepEqual(p.valor, { ferramenta: 'arquivos', mcp: null });
    }
    assert.equal(motivos.size, casos.length - 1, 'ausente, timeout, rc e saída torta têm motivos distintos (saída vazia e torta são ambas ilegíveis)');
  });

  test('coletar-sem-servidores-lista-vazia', () => {
    const f = fatosDe(raizCom(), { claude: 'No MCP servers configured. Use `claude mcp add` to add a server.\n' });
    assert.deepEqual(f.mcps, []);
    assert.equal(f.motivos.mcps, undefined);
    const p = detectar(f).find((i) => i.item === 'planejamento');
    assert.deepEqual([p.estado, p.valor], ['detectado', { ferramenta: 'arquivos', mcp: null }]);
    assert.doesNotMatch(p.fonte, /conector disponível/);
  });

  test('coletar-mcp-nao-conectado-nao-conta', () => {
    const saida = [
      'Checking MCP server health...',
      '',
      'claude.ai ClickUp: https://mcp.clickup.com/mcp - ✔ Connected',
      'claude.ai Notion: https://mcp.notion.com/mcp - ⚠ Needs authentication',
      'plugin:design:linear: https://mcp.linear.app/mcp - ✗ Failed to connect',
      'plugin_design_atlassian: https://mcp.atlassian.com/v1/sse - ✗ Not Connected',
      '',
    ].join('\n');
    const f = fatosDe(raizCom(), { claude: saida });
    assert.deepEqual(f.mcps, ['claude.ai ClickUp']);
    const p = detectar(f).find((i) => i.item === 'planejamento');
    assert.equal(p.estado, 'detectado');
    assert.deepEqual(p.valor, { ferramenta: 'arquivos', mcp: null });
    assert.match(p.fonte, /claude\.ai ClickUp/);
    assert.doesNotMatch(p.fonte, /Notion|linear|atlassian/, 'o conector que não conectou não é citado');
  });

  test('fonte-sem-url-de-mcp', () => {
    const saida = [
      'claude.ai ClickUp: https://mcp.clickup.com/mcp?token=SEGREDO123 - ✔ Connected',
      'supabase: npx -y @supabase/mcp --access-token=SEGREDO456 - ✔ Connected',
      '',
    ].join('\n');
    const f = fatosDe(raizCom(), { claude: saida });
    assert.deepEqual(f.mcps, ['claude.ai ClickUp', 'supabase']);
    const tudo = JSON.stringify({ f, itens: detectar(f) });
    for (const proibido of ['SEGREDO123', 'SEGREDO456', 'https://', 'mcp.clickup.com', '--access-token']) {
      assert.ok(!tudo.includes(proibido), `vazou ${proibido}`);
    }
  });

  test('coletar-claude-roda-em-pasta-vazia-com-timeout', () => {
    const raiz = raizCom({ '.mcp.json': '{"mcpServers":{"x":{"command":"nao-sobe"}}}', 'package.json': '{"name":"y"}' });
    let visto = null;
    const claude = (args, opts) => {
      visto = { args, cwd: opts.cwd, timeoutMs: opts.timeoutMs, conteudo: readdirSync(opts.cwd) };
      return ok(CLICKUP);
    };
    fatosDe(raiz, { claude });
    assert.deepEqual(visto.args, ['mcp', 'list']);
    assert.notEqual(visto.cwd, raiz);
    assert.deepEqual(visto.conteudo, [], 'o claude roda numa pasta vazia, nunca no repo (o health check sobe os MCP do .mcp.json)');
    assert.equal(visto.timeoutMs, 30_000);
    assert.equal(TIMEOUT_MCP_MS, 30_000);
    assert.ok(!existsSync(visto.cwd), 'a pasta temporária é removida');
  });

  test('rodarReal-ausente-timeout-e-ok', () => {
    assert.equal(rodarReal('comando-que-nao-existe-gm-onb', []).motivo, 'ausente');
    const t = rodarReal('sleep', ['5'], { timeoutMs: 150 });
    assert.equal(t.motivo, 'timeout');
    assert.equal(t.rc, null);
    const g = rodarReal('git', ['--version']);
    assert.equal(g.rc, 0);
    assert.equal(g.motivo, null);
    assert.match(g.stdout, /git version/);
  });
});

// ────────────────────────────────────────────────────────────── arquivos: ausente × corrompido

describe('ausente x corrompido', () => {
  test('package-json-ausente-x-corrompido', () => {
    const ausente = fatosDe(raizCom());
    const torto = fatosDe(raizCom({ 'package.json': '{ nao e json' }));
    assert.equal(ausente.packageJson, null);
    assert.equal(torto.packageJson, null);
    assert.equal(ausente.motivos.packageJson, 'sem package.json');
    assert.equal(torto.motivos.packageJson, 'package.json ilegível');
    for (const f of [ausente, torto]) {
      const t = detectar(f)[0];
      assert.equal(t.estado, 'ambiguo');
      assert.equal(t.valor, 'app');
      assert.deepEqual(t.candidatos, ['app', 'repo-sem-app']);
    }
    assert.equal(detectar(ausente)[0].motivo, 'sem package.json');
    assert.equal(detectar(torto)[0].motivo, 'package.json ilegível');
  });

  test('mcp-json-ausente-x-corrompido', () => {
    const ausente = fatosDe(raizCom());
    const torto = fatosDe(raizCom({ '.mcp.json': '{' }));
    assert.deepEqual(ausente.mcpRepo, []);
    assert.equal(torto.mcpRepo, null);
    assert.equal(torto.motivos.mcpRepo, '.mcp.json ilegível');
    assert.equal(ausente.motivos.mcpRepo, undefined);
    const p = detectar(torto).find((i) => i.item === 'planejamento');
    assert.equal(p.estado, 'detectado', 'o planejamento não depende do .mcp.json');
    assert.equal(p.valor.ferramenta, 'arquivos');
    const doRepo = fatosDe(raizCom({ '.mcp.json': '{"mcpServers":{"plugin_design_notion":{}}}' }), { claude: 'No MCP servers configured.\n' });
    assert.deepEqual(doRepo.mcpRepo, ['plugin_design_notion']);
    const dr = detectar(doRepo).find((i) => i.item === 'planejamento');
    assert.deepEqual(dr.valor, { ferramenta: 'arquivos', mcp: null }, 'REQ-ONB-1: conector do .mcp.json também não é adotado');
    assert.match(dr.fonte, /plugin_design_notion/);
  });

  test('config-corrompida-marca-tres-itens-e-detectar-falha', () => {
    const raiz = raizCom({ 'harness.config.json': '{', 'package.json': '{"name":"x"}' });
    const f = fatosDe(raiz);
    assert.equal(typeof f.configExistente.erro, 'string');
    const por = Object.fromEntries(detectar(f).map((i) => [i.item, i]));
    for (const k of ['planejamento', 'versionamento', 'orquestracao']) {
      assert.equal(por[k].estado, 'nao_detectado', k);
      assert.equal(por[k].motivo, 'harness.config.json ilegível', k);
    }
    const ausente = fatosDe(raizCom());
    assert.equal(ausente.configExistente, null, 'ausente é diferente de corrompido');
  });

  test('config-corrompida-detectar-falha', () => {
    const bin = novoDir('gm-onb-bin-');
    const marca = join(bin, 'chamou');
    writeFileSync(join(bin, 'claude'), `#!/bin/sh\necho x > '${marca}'\necho 'claude.ai ClickUp: https://x.test - ✔ Connected'\n`);
    chmodSync(join(bin, 'claude'), 0o755);
    const raiz = raizCom({ 'harness.config.json': '{ torto' });
    const r = spawnSync(process.execPath, [CLI, 'detectar', '--root', raiz, '--hoje', HOJE], { encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
    assert.equal(r.status, 1, r.stderr);
    const saida = JSON.parse(r.stdout);
    assert.equal(saida.ok, false);
    assert.equal(saida.erro, 'config_invalida');
    assert.match(saida.motivo, /harness\.config\.json ilegível/);
    assert.ok(!existsSync(marca), 'sem coletar nada mais: o claude nem roda');
    assert.equal(readFileSync(join(raiz, 'harness.config.json'), 'utf8'), '{ torto', 'nada escrito');
  });

  test('tipo-repo-perfil-da-config', () => {
    const raiz = raizCom({ 'harness.config.json': '{\n  "perfil": "repo-sem-app"\n}', 'package.json': '{"name":"x","workspaces":["a"]}' });
    const t = detectar(fatosDe(raiz))[0];
    assert.equal(t.estado, 'detectado');
    assert.equal(t.valor, 'repo-sem-app');
    assert.match(t.fonte, /harness\.config\.json:2/);
    assert.deepEqual(t.candidatos, []);
  });
});

// ────────────────────────────────────────────────────────────── ambientes

const WF_PROD = 'name: deploy-producao\non:\n  push:\n    branches: [main]\njobs:\n  deploy:\n    environment: deploy-producao\n    runs-on: x\n';
const WF_STG = 'name: deploy-staging\non:\n  push:\n    # só a staging\n    branches: [staging]\n  workflow_dispatch:\njobs:\n  deploy:\n    runs-on: x\n';
const wf = (nome, texto) => ({ [`.github/workflows/${nome}`]: texto });

describe('ambientes', () => {
  test('ambientes-deploy-sem-environment', () => {
    const raiz = raizCom({ ...wf('deploy-producao.yml', WF_PROD), ...wf('deploy-staging.yml', WF_STG) });
    const a = itensDe(raiz).ambientes;
    assert.equal(a.estado, 'detectado');
    assert.deepEqual(a.valor, { producao: 'deploy-producao', outros: ['staging'] });
    assert.match(a.fonte, /deploy-producao\.yml:7/);
    assert.match(a.fonte, /deploy-staging\.yml:5/);
  });

  test('ambientes-ci-sem-deploy-nao-detectado', () => {
    const ci = 'name: CI\non:\n  push:\n    branches: [main]\njobs:\n  t:\n    runs-on: x\n';
    const a = itensDe(raizCom(wf('ci.yml', ci))).ambientes;
    assert.equal(a.estado, 'nao_detectado');
    assert.equal(a.motivo, 'CI sem deploy');
    assert.equal(a.valor, null);
    const sem = itensDe(raizCom()).ambientes;
    assert.equal(sem.estado, 'nao_detectado');
    assert.equal(sem.motivo, 'sem CI');
  });

  test('ambientes-mesmo-environment-dois-jobs', () => {
    const dois = 'name: deploy\non: push\njobs:\n  api:\n    environment: production\n    runs-on: x\n  web:\n    environment: production\n    runs-on: x\n';
    const a = itensDe(raizCom({ ...wf('deploy.yml', dois), ...wf('outro.yml', 'name: o\non: push\njobs:\n  j:\n    environment: production\n') })).ambientes;
    assert.equal(a.estado, 'detectado');
    assert.deepEqual(a.valor, { producao: 'production', outros: [] });
  });

  test('ambientes-env-example-nao-cria-segunda-producao', () => {
    const base = { ...wf('deploy.yml', 'name: deploy\non: push\njobs:\n  j:\n    environment: production\n') };
    const com = itensDe(raizCom({ ...base, '.env.example': 'PROD_DB_URL=x\nPRODUCTION_KEY=y\n' })).ambientes;
    assert.equal(com.estado, 'detectado');
    assert.deepEqual(com.valor, { producao: 'production', outros: [] });
    // classe que o CI não tem: soma, uma vez (STG_ e STAGING_ são a mesma classe)
    const soma = itensDe(raizCom({ ...base, '.env.example': 'STAGING_URL=x\nSTG_KEY=y\nHML_X=z\n' })).ambientes;
    assert.deepEqual(soma.valor, { producao: 'production', outros: ['staging', 'homolog'] });
    // classe que o CI já tem (staging por branch): não duplica
    const ja = itensDe(raizCom({ ...base, ...wf('deploy-staging.yml', WF_STG), '.env.example': 'STAGING_URL=x\n' })).ambientes;
    assert.deepEqual(ja.valor, { producao: 'production', outros: ['staging'] });
    // sem CI, ou CI sem deploy: o .env não muda o estado
    assert.equal(itensDe(raizCom({ '.env.example': 'PROD_X=1\n' })).ambientes.motivo, 'sem CI');
    const ci = wf('ci.yml', 'name: CI\non: push\njobs:\n  t:\n    runs-on: x\n');
    assert.equal(itensDe(raizCom({ ...ci, '.env.example': 'PROD_X=1\nSTAGING_X=1\n' })).ambientes.motivo, 'CI sem deploy');
  });

  test('ambientes-environment-objeto-e-expressao', () => {
    const texto = [
      'name: multi',
      'on: workflow_dispatch',
      'jobs:',
      '  a:',
      '    environment:',
      '      name: production',
      '      url: https://x.test',
      '    runs-on: x',
      '  b:',
      '    environment: "staging"   # comentário',
      '    runs-on: x',
      '  c:',
      '    environment: ${{ inputs.alvo }}',
      '    runs-on: x',
      '  d:',
      '    # environment: qa',
      '    runs-on: x',
      '  e:',
      '    environment: { name: homolog, url: https://h.test }',
      '    runs-on: x',
      '',
    ].join('\n');
    const w = lerWorkflow(texto, 'x.yml');
    assert.deepEqual(w.envs.map((e) => e.nome), ['production', 'staging', 'homolog']);
    assert.deepEqual(w.envs.map((e) => e.fonte), ['x.yml:6', 'x.yml:10', 'x.yml:19']);
    assert.deepEqual(w.ignorados, ['x.yml:13']);
    const a = itensDe(raizCom(wf('multi.yml', texto))).ambientes;
    assert.deepEqual(a.valor, { producao: 'production', outros: ['staging', 'homolog'] });
    assert.match(a.fonte, /multi\.yml:13 \(expressão/);
    assert.ok(!a.fonte.includes('qa'), 'linha comentada nunca conta');
  });

  test('ambientes-branches-em-lista-de-fluxo-e-em-bloco', () => {
    const bloco = 'name: deploy-hml\non:\n  push:\n    branches:\n      - hml   # só a hml\n  pull_request:\n    branches: [outra]\n';
    const fluxo = 'name: deploy-edge\non:\n  push:\n    branches: ["a", \'b\']\n';
    const semBranches = 'name: deploy-nada\non: push\n';
    assert.deepEqual(lerWorkflow(bloco, 'b.yml').branches, ['hml']);
    assert.equal(lerWorkflow(bloco, 'b.yml').branchesLinha, 4);
    assert.deepEqual(lerWorkflow(fluxo, 'f.yml').branches, ['a', 'b']);
    assert.deepEqual(lerWorkflow(semBranches, 's.yml').branches, []);
    const prod = wf('p.yml', 'name: p\non: push\njobs:\n  j:\n    environment: production\n');
    const a = itensDe(raizCom({ ...prod, ...wf('deploy-hml.yml', bloco), ...wf('deploy-edge.yml', fluxo), ...wf('deploy-nada.yml', semBranches) })).ambientes;
    // 1 branch ⇒ o branch; 2 ⇒ o name: sem "deploy-"; sem branches ⇒ não é candidato
    assert.deepEqual(a.valor, { producao: 'production', outros: ['edge', 'hml'] });
  });

  test('ambientes-workflow-ilegivel-fica-fora-e-a-fonte-cita', () => {
    const raiz = raizCom({ ...wf('ok.yml', 'name: o\non: push\njobs:\n  j:\n    environment: production\n') });
    mkdirSync(join(raiz, '.github', 'workflows', 'quebrado.yml')); // existe e não lê
    const f = fatosDe(raiz);
    assert.deepEqual(f.workflowsIlegiveis, ['.github/workflows/quebrado.yml']);
    const a = detectar(f).find((i) => i.item === 'ambientes');
    assert.equal(a.estado, 'detectado');
    assert.match(a.fonte, /quebrado\.yml ilegível/);
    // só ilegível ⇒ não detectado, citando o arquivo
    const so = raizCom();
    mkdirSync(join(so, '.github', 'workflows', 'so.yml'), { recursive: true });
    const n = itensDe(so).ambientes;
    assert.equal(n.estado, 'nao_detectado');
    assert.match(n.fonte, /so\.yml ilegível/);
  });

  test('ambientes-sem-producao-ou-duas-producoes-ambiguo', () => {
    const zero = itensDe(raizCom({ ...wf('deploy-staging.yml', WF_STG) })).ambientes;
    assert.equal(zero.estado, 'ambiguo');
    assert.deepEqual(zero.candidatos, ['staging']);
    assert.equal(zero.valor, 'staging');
    const duas = itensDe(raizCom({ ...wf('a.yml', 'name: a\non: push\njobs:\n  j:\n    environment: production\n'), ...wf('b.yml', 'name: b\non: push\njobs:\n  j:\n    environment: prod-eu\n'), ...wf('c.yml', 'name: c\non: push\njobs:\n  j:\n    environment: staging\n') })).ambientes;
    assert.equal(duas.estado, 'ambiguo');
    assert.deepEqual(duas.candidatos, ['production', 'prod-eu']);
    assert.equal(duas.valor, 'production');
  });
});

// ────────────────────────────────────────────────────────────── planejamento

describe('planejamento', () => {
  test('planejamento-config-vence-conectores', () => {
    const raiz = raizCom({ 'harness.config.json': '{\n  "fluxo": {\n    "ferramenta": "jira",\n    "mcp": "plugin_design_atlassian"\n  }\n}' });
    const p = itensDe(raiz).planejamento;
    assert.equal(p.estado, 'detectado');
    assert.deepEqual(p.valor, { ferramenta: 'jira', mcp: 'plugin_design_atlassian' });
    assert.match(p.fonte, /harness\.config\.json:3 \(fluxo\.ferramenta\)/);
    // sem fluxo.mcp (ausente ou null): o gravado não muda e o conector da conta nunca é adotado (REQ-ONB-1)
    const sem = itensDe(raizCom({ 'harness.config.json': '{"fluxo":{"ferramenta":"clickup"}}' })).planejamento;
    assert.deepEqual(sem.valor, { ferramenta: 'clickup', mcp: null });
    const nulo = itensDe(raizCom({ 'harness.config.json': '{"fluxo":{"ferramenta":"clickup","mcp":null}}' })).planejamento;
    assert.deepEqual(nulo.valor, { ferramenta: 'clickup', mcp: null });
    const nenhum = itensDe(raizCom({ 'harness.config.json': '{"fluxo":{"ferramenta":"jira"}}' })).planejamento;
    assert.deepEqual(nenhum.valor, { ferramenta: 'jira', mcp: null });
  });

  test('planejamento-ferramenta-vazia-ou-invalida-segue-para-conectores', () => {
    for (const v of ['""', '3', 'null', '"  "']) {
      const p = itensDe(raizCom({ 'harness.config.json': `{"fluxo":{"ferramenta":${v}}}` })).planejamento;
      assert.equal(p.estado, 'detectado', v);
      assert.equal(p.valor.ferramenta, 'arquivos', v);
      assert.match(p.fonte, /fluxo\.ferramenta vazio ou inválido/, v);
    }
  });

  test('planejamento-sempre-arquivos', () => {
    // REQ-ONB-1: 0, 1 ou 2 conectores, `.mcp.json`, tabela ilegível e `claude mcp list` falhando: sempre arquivos, nunca pergunta
    const AR = { ferramenta: 'arquivos', mcp: null };
    const duas = `${CLICKUP}claude.ai Notion: https://mcp.notion.com/mcp - ✔ Connected\n`;
    const casos = [
      ['zero', raizCom(), { claude: SEM_MCP }],
      ['um', raizCom(), { claude: CLICKUP }],
      ['dois', raizCom(), { claude: duas }],
      ['mcp.json', raizCom({ '.mcp.json': '{"mcpServers":{"notion-repo":{}}}' }), { claude: duas }],
      ['mcp list falhou com ferramenta no repo', raizCom({ '.mcp.json': '{"mcpServers":{"linear":{}}}' }), { claude: { rc: 1, stdout: '', stderr: '', motivo: null } }],
    ];
    for (const [nome, raiz, opts] of casos) {
      const p = itensDe(raiz, opts).planejamento;
      assert.equal(p.estado, 'detectado', nome);
      assert.deepEqual(p.valor, AR, nome);
      assert.deepEqual(p.candidatos, [], nome);
      assert.equal(perguntas(detectar(fatosDe(raiz, opts)), null).some((q) => q.id === 'planejamento'), false, `${nome}: fora de perguntas`);
    }
    // tabela ilegível: o valor não muda
    const fatos = fatosDe(raizCom(), { claude: duas });
    const semTabela = detectar({ ...fatos, ferramentas: null }).find((i) => i.item === 'planejamento');
    assert.deepEqual([semTabela.estado, semTabela.valor], ['detectado', AR]);
  });

  test('previa-diz-conector-disponivel', () => {
    const duas = `${CLICKUP}claude.ai Notion: https://mcp.notion.com/mcp - ✔ Connected\n`;
    const com = detectar(fatosDe(raizCom(), { claude: duas }));
    const linhas = previa(com, perguntas(com, null)).split('\n').filter((l) => l.startsWith('- planejamento:'));
    assert.equal(linhas.length, 1, 'uma linha');
    assert.match(linhas[0], /conector disponível, não adotado: claude\.ai ClickUp, claude\.ai Notion/);
    assert.match(linhas[0], /trocar planejamento/);
    const sem = detectar(fatosDe(raizCom(), { claude: SEM_MCP }));
    assert.doesNotMatch(previa(sem, perguntas(sem, null)), /conector disponível/);
  });

  test('planejamento-gravado-nao-muda', () => {
    const raiz = raizCom({ 'harness.config.json': '{\n  "fluxo": {\n    "ferramenta": "clickup",\n    "mcp": "claude.ai ClickUp"\n  }\n}' });
    const duas = `${CLICKUP}claude.ai Notion: https://mcp.notion.com/mcp - ✔ Connected\n`;
    for (const claude of [SEM_MCP, CLICKUP, duas]) {
      const p = itensDe(raiz, { claude }).planejamento;
      assert.deepEqual(p.valor, { ferramenta: 'clickup', mcp: 'claude.ai ClickUp' });
      assert.equal(perguntas(detectar(fatosDe(raiz, { claude })), fatosDe(raiz, { claude }).configExistente).some((q) => q.id === 'planejamento'), false);
    }
  });
});

// ────────────────────────────────────────────────────────────── versionamento (git real em mkdtemp)

describe('versionamento', () => {
  test('versionamento-base-integracao-ambiguo', () => {
    const raiz = repoVazio('main');
    criarBase(raiz, 'staging', 'main');
    mergear(raiz, 'main', '2025-06-10');
    for (const d of ['2025-06-05', '2025-06-12', '2025-06-20']) mergear(raiz, 'staging', d);
    const f = fatosDe(raiz);
    assert.deepEqual(f.integracao, { main: 1, staging: 3 });
    const v = detectar(f)[3];
    assert.equal(v.estado, 'ambiguo');
    assert.deepEqual(v.candidatos, ['staging', 'main']);
    assert.equal(v.valor, 'staging');
    assert.match(v.fonte, /origin\/staging 3, origin\/main 1/);
    assert.ok(v.candidatos.every((c) => !c.startsWith('origin/')) && !v.valor.startsWith('origin/'), 'valor e candidatos sem origin/');
  });

  test('versionamento-so-head-detectado', () => {
    const raiz = repoVazio('main');
    criarBase(raiz, 'staging', 'main'); // nasce antes dos merges da main: não herda
    mergear(raiz, 'main', '2025-06-10');
    mergear(raiz, 'main', '2025-06-11');
    const f = fatosDe(raiz);
    assert.deepEqual(f.integracao, { main: 2, staging: 0 });
    const v = detectar(f)[3];
    assert.equal(v.estado, 'detectado');
    assert.equal(v.valor, 'main');
    assert.match(v.fonte, /origin\/main 2/);
  });

  test('versionamento-feature-nao-e-candidata', () => {
    const raiz = repoVazio('main');
    criarBase(raiz, 'feat/muitos', 'main');
    for (const d of ['2025-06-01', '2025-06-02', '2025-06-03', '2025-06-04', '2025-06-05']) mergear(raiz, 'feat/muitos', d);
    mergear(raiz, 'main', '2025-06-10');
    const f = fatosDe(raiz);
    assert.deepEqual(Object.keys(f.integracao), ['main']);
    const v = detectar(f)[3];
    assert.equal(v.estado, 'detectado');
    assert.equal(v.valor, 'main');
  });

  test('versionamento-head-e-integracao-mesma-ref', () => {
    const raiz = repoVazio('next');
    mergear(raiz, 'next', '2025-06-10');
    const f = fatosDe(raiz);
    assert.equal(f.originHead, 'next');
    assert.deepEqual(Object.keys(f.integracao), ['next'], 'contado uma vez');
    const v = detectar(f)[3];
    assert.equal(v.estado, 'detectado');
    assert.equal(v.valor, 'next');
    assert.deepEqual(v.candidatos, []);
  });

  test('versionamento-empate-com-head-ambiguo-e-head-primeiro', () => {
    const raiz = repoVazio('main');
    criarBase(raiz, 'staging', 'main');
    mergear(raiz, 'main', '2025-06-10');
    mergear(raiz, 'staging', '2025-06-11');
    const v = detectar(fatosDe(raiz))[3];
    assert.equal(v.estado, 'ambiguo');
    assert.deepEqual(v.candidatos, ['main', 'staging']);
    assert.equal(v.valor, 'main');
  });

  test('versionamento-sem-merges-detecta-head', () => {
    const raiz = repoVazio('main');
    criarBase(raiz, 'staging', 'main');
    const v = detectar(fatosDe(raiz))[3];
    assert.equal(v.estado, 'detectado');
    assert.equal(v.valor, 'main');
    assert.match(v.fonte, /sem merges em 60 d/);
  });

  test('versionamento-janela-de-60-dias-e-squash', () => {
    const raiz = repoVazio('main');
    commitar(raiz, 'main', 'feat: fora da janela (#1)', '2025-04-30', '23:59:00'); // 61 d antes: fora
    commitar(raiz, 'main', 'feat: dentro (#2)', '2025-05-01', '12:00:00'); // 60 d antes: dentro
    commitar(raiz, 'main', 'chore: sem numero', '2025-06-01');
    commitar(raiz, 'main', 'fix: numero no meio (#3) e mais texto', '2025-06-02');
    mergear(raiz, 'main', '2025-06-03');
    const f = fatosDe(raiz);
    assert.equal(f.integracao.main, 2, 'só o squash (#2) e o merge de 2 pais; (#N) fora do fim e commit simples não contam');
    // hoje manda: um dia depois a janela perde o (#2)
    assert.equal(fatosDe(raiz, { hoje: '2025-07-02' }).integracao.main, 1);
  });

  test('versionamento-git-log-falha-nao-detectado', () => {
    const raiz = repoVazio('main');
    criarBase(raiz, 'staging', 'main');
    mergear(raiz, 'staging', '2025-06-10');
    const falha = (cmd, args) => (cmd === 'git' && args.includes('log') ? { rc: 128, stdout: '', stderr: 'fatal', motivo: null } : null);
    const f = fatosDe(raiz, { extra: falha });
    assert.equal(f.integracao, null);
    assert.equal(f.originHead, 'main');
    const v = detectar(f)[3];
    assert.equal(v.estado, 'nao_detectado');
    assert.equal(v.motivo, 'git log falhou');
    assert.equal(v.valor, null);
    // falha só no candidato de integração: ainda assim nada de "detectado HEAD" com dado parcial
    const so2 = (cmd, args) => (cmd === 'git' && args.includes('log') && args.at(-1).endsWith('/staging') ? { rc: 1, stdout: '', stderr: '', motivo: null } : null);
    assert.equal(detectar(fatosDe(raiz, { extra: so2 }))[3].estado, 'nao_detectado');
  });

  test('versionamento-sem-git-x-sem-origin-head', () => {
    const semGit = fatosDe(raizCom());
    assert.equal(semGit.originHead, null);
    assert.equal(semGit.motivos.originHead, 'sem git');
    const raiz = raizCom({ 'package.json': '{"name":"x"}' });
    G(raiz, ['init', '-q', '-b', 'main']);
    const semOrigin = fatosDe(raiz);
    assert.equal(semOrigin.originHead, null);
    assert.equal(semOrigin.motivos.originHead, 'sem origin/HEAD');
    assert.equal(detectar(semGit)[3].motivo, 'sem git');
    assert.equal(detectar(semOrigin)[3].motivo, 'sem origin/HEAD');
    assert.equal(detectar(semOrigin)[3].estado, 'nao_detectado');
  });

  test('branchpadrao-nome-de-branch-nao-resolve', () => {
    const raiz = repoVazio('main');
    criarBase(raiz, 'staging', 'main');
    mergear(raiz, 'staging', '2025-06-10');
    mergear(raiz, 'main', '2025-06-11');
    mergear(raiz, 'main', '2025-06-12');
    writeFileSync(join(raiz, 'harness.config.json'), '{\n  "versionamento": {\n    "branchPadrao": "main"\n  }\n}');
    const v = detectar(fatosDe(raiz))[3];
    assert.equal(v.estado, 'nao_detectado');
    assert.equal(v.valor, null);
    assert.match(v.motivo, /branchPadrao é nome de branch \(guarda\), não regex \(R20\)/);
    assert.deepEqual(v.candidatos, ['main', 'staging'], 'os candidatos de base ainda são calculados');
    assert.match(v.fonte, /harness\.config\.json:3/);
  });

  test('branchpadrao-regex-real-preservado', () => {
    const raiz = repoVazio('main');
    criarBase(raiz, 'staging', 'main');
    mergear(raiz, 'staging', '2025-06-10');
    mergear(raiz, 'staging', '2025-06-11');
    mergear(raiz, 'main', '2025-06-12');
    const config = '{\n  "versionamento": {\n    "branchPadrao": "^(feat|fix)/[0-9a-z]{9,11}-.+$"\n  }\n}\n';
    writeFileSync(join(raiz, 'harness.config.json'), config);
    const v = detectar(fatosDe(raiz))[3];
    assert.equal(v.estado, 'ambiguo', 'o estado vem da base, não do branchPadrao com regex');
    assert.equal(v.valor, 'staging');
    assert.equal(readFileSync(join(raiz, 'harness.config.json'), 'utf8'), config, 'a regex do dono não é reescrita');
    // regex que o teste por amostra feat/ABC-1-1-x reprovaria, e regex que casa: o mesmo estado
    writeFileSync(join(raiz, 'harness.config.json'), '{"versionamento":{"branchPadrao":"^feat/[A-Z]+-\\\\d+-\\\\d+-.+$"}}');
    assert.equal(detectar(fatosDe(raiz))[3].estado, 'ambiguo');
    const so = repoVazio('main');
    writeFileSync(join(so, 'harness.config.json'), config);
    assert.equal(detectar(fatosDe(so))[3].estado, 'detectado');
  });

  test('hoje-invalido-lanca', () => {
    for (const h of ['ontem', '2025-13-40', '', 20250630]) assert.throws(() => coletarFatos(raizCom(), { rodar: rodarCom(CLICKUP), hoje: h }), RangeError, String(h));
  });
});

// ────────────────────────────────────────────────────────────── orquestração

describe('orquestracao', () => {
  test('orquestracao-config-detectada-com-linha', () => {
    const cfg = '{\n  "orquestracao": {\n    "paralelismo": {\n      "modo": "auto",\n      "simultaneos": 3,\n      "teto": 8\n    }\n  }\n}';
    const o = itensDe(raizCom({ 'harness.config.json': cfg })).orquestracao;
    assert.equal(o.estado, 'detectado');
    assert.deepEqual(o.valor, { simultaneos: 3, teto: 8 });
    assert.match(o.fonte, /simultaneos config:5/);
    assert.match(o.fonte, /teto config:6/);
  });

  test('orquestracao-ignora-carga', () => {
    const antes = { p: process.env.GABARITO_CAP_PESADOS, l: process.env.GABARITO_CAP_LOAD1, c: process.env.GABARITO_CAP_CORES };
    process.env.GABARITO_CAP_PESADOS = '10';
    process.env.GABARITO_CAP_LOAD1 = '60';
    process.env.GABARITO_CAP_CORES = '2';
    try {
      const o = itensDe(raizCom()).orquestracao;
      assert.equal(o.estado, 'detectado');
      assert.deepEqual(o.valor, { simultaneos: 2, teto: 4 });
      assert.equal(o.fonte, 'DEFAULTS de capacidade.mjs (sem config)');
      const sem = itensDe(raizCom({ 'harness.config.json': '{"perfil":"app"}' })).orquestracao;
      assert.deepEqual(sem.valor, { simultaneos: 2, teto: 4 });
      assert.equal(sem.fonte, 'DEFAULTS de capacidade.mjs (sem orquestracao.paralelismo)');
    } finally {
      for (const [k, v] of [['GABARITO_CAP_PESADOS', antes.p], ['GABARITO_CAP_LOAD1', antes.l], ['GABARITO_CAP_CORES', antes.c]]) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  // T6a MINOR-1 (review): a detecção usa a MESMA régua do runtime (`calcularSlots`), caso a caso.
  test('orquestracao-mesma-regua-do-calcularSlots', () => {
    const casos = [
      // [simultaneos, teto (JSON), simultaneos efetivo, teto efetivo]
      ['"3"', '8', 3, 8],
      ['0.5', '4', 1, 4],
      ['-1', '4', 1, 4],
      ['10', '4', 4, 4],
      ['3.9', '8', 3, 8],
      ['"abc"', '8', 2, 8],
      ['true', '8', 2, 8],
      ['null', '8', 2, 8],
      ['2', '"5"', 2, 5],
      ['2', '0.5', 1, 1],
      ['2', 'null', 2, 4],
    ];
    for (const [s, t, esperadoS, esperadoT] of casos) {
      const cfg = `{"orquestracao":{"paralelismo":{"simultaneos":${s},"teto":${t}}}}`;
      const o = itensDe(raizCom({ 'harness.config.json': cfg })).orquestracao;
      assert.deepEqual(o.valor, { simultaneos: esperadoS, teto: esperadoT }, `${s}/${t}`);
      const runtime = capacidade.calcularSlots(JSON.parse(cfg).orquestracao.paralelismo, {}, {});
      assert.equal(o.valor.simultaneos, runtime.slots, `${s}/${t}: igual ao calcularSlots`);
    }
  });

  test('orquestracao-fonte-diz-o-efetivo', () => {
    const cfg = '{\n  "orquestracao": {\n    "paralelismo": {\n      "simultaneos": 10,\n      "teto": 4\n    }\n  }\n}';
    assert.equal(itensDe(raizCom({ 'harness.config.json': cfg })).orquestracao.fonte, 'simultaneos config:4 (efetivo 4); teto config:5');
    const so = '{\n  "orquestracao": {\n    "paralelismo": {\n      "teto": 8\n    }\n  }\n}';
    const o = itensDe(raizCom({ 'harness.config.json': so })).orquestracao;
    assert.deepEqual(o.valor, { simultaneos: 2, teto: 8 });
    assert.equal(o.fonte, 'simultaneos DEFAULTS; teto config:4');
  });
});

// ────────────────────────────────────────────────────────────── costura: CLI → rodarReal → claude → git → detectar

describe('costura', () => {
  test('cli-detectar-atravessa-adaptador-real', () => {
    const bin = novoDir('gm-onb-bin-');
    const log = join(bin, 'argv');
    writeFileSync(join(bin, 'claude'), `#!/bin/sh\npwd > '${log}'\necho "$@" >> '${log}'\necho 'claude.ai ClickUp: https://x.test/mcp?t=SEGREDO - ✔ Connected'\n`);
    chmodSync(join(bin, 'claude'), 0o755);
    const raiz = fixtureComGit('completa', 'trunk');
    const r = spawnSync(process.execPath, [CLI, 'detectar', '--root', raiz, '--hoje', HOJE], { encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
    assert.equal(r.status, 0, r.stderr);
    const saida = JSON.parse(r.stdout);
    assert.equal(saida.ok, true);
    assert.deepEqual(saida.itens.map((i) => i.item), ORDEM_ITENS);
    assert.deepEqual(saida.itens.map((i) => i.estado), Array(5).fill('detectado'));
    assert.deepEqual(saida.itens[2].valor, { ferramenta: 'arquivos', mcp: null }, 'REQ-ONB-1: o conector da conta não é adotado');
    assert.match(saida.itens[2].fonte, /conector disponível, não adotado: claude\.ai ClickUp/);
    assert.equal(saida.itens[3].valor, 'trunk');
    assert.ok(!r.stdout.includes('SEGREDO'));
    const [cwd, args] = readFileSync(log, 'utf8').split('\n');
    assert.equal(args, 'mcp list');
    assert.match(cwd, /gm-onb-mcp-/);
    assert.ok(!cwd.startsWith(raiz), 'o claude real do adaptador roda fora do repo');
    const cmd = spawnSync(process.execPath, [CLI, 'nada'], { encoding: 'utf8' });
    assert.equal(cmd.status, 2);
    const ruim = spawnSync(process.execPath, [CLI, 'detectar', '--root', raiz, '--hoje', 'ontem'], { encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
    assert.equal(ruim.status, 1);
    assert.equal(JSON.parse(ruim.stdout).ok, false);
  });
});

// ────────────────────────────────────────────────────────────── T6b: perguntas, prévia e gravação

/** As 4 chaves da resposta 3, como o onboarding as grava (config que o `perguntas` lê de volta como `publica`). */
const PUBLICA_CFG = { guarda: { autonomia: 'orquestrador' }, sombra: { julga_emendas: true, libera_teto: true } };
const FIXAS = { politica: 'sob_demanda', autonomia: 'espera', perfil: 'padrao' };
const SEM_MCP = 'No MCP servers configured.\n';
const FUSO = 'America/Sao_Paulo';
const cfgDe = (raiz) => JSON.parse(readFileSync(join(raiz, 'harness.config.json'), 'utf8'));
const textoCfg = (raiz) => readFileSync(join(raiz, 'harness.config.json'), 'utf8');
const temCfg = (raiz) => existsSync(join(raiz, 'harness.config.json'));
const repoCom = (arquivos, trunk = 'main') => montarRepo(raizCom(arquivos), trunk);
const comConfig = (raiz, cfg) => {
  writeFileSync(join(raiz, 'harness.config.json'), typeof cfg === 'string' ? cfg : JSON.stringify(cfg, null, 2));
  return raiz;
};
const arquivoResp = (conteudo) => {
  const f = join(novoDir('gm-onb-resp-'), 'respostas.json');
  if (conteudo !== undefined) writeFileSync(f, typeof conteudo === 'string' ? conteudo : JSON.stringify(conteudo));
  return f;
};
/** `gravar` pelo núcleo, com o `claude` falso e o git real. */
const gravarCom = (raiz, respostas, { claude = CLICKUP, previaClaude = claude, hoje = HOJE, fuso = FUSO, dryRun = false, bruto, semPrevia = false, trocar } = {}) => {
  // `_previa` = `itens` de `detectar` como o dono os viu (o `claude` da prévia pode diferir do do gravar).
  const com = semPrevia || respostas === null ? respostas : { ...respostas, _previa: JSON.parse(JSON.stringify(itensDaPrevia(fatosDe(raiz, { claude: previaClaude })))) };
  return gravar(raiz, arquivoResp(bruto ?? com), { rodar: rodarCom(claude), hoje, fuso, dryRun, trocar });
};
const itensLista = (raiz, opts) => detectar(fatosDe(raiz, opts));
const idsDe = (ps) => ps.map((p) => p.id);
/** Duas produções nos workflows: `ambientes` vira ambíguo (pergunta com 2 opções). Troca o fato que antes era o `planejamento` nos testes do teto. */
function comDuasProducoes(raiz) {
  mkdirSync(join(raiz, '.github', 'workflows'), { recursive: true });
  for (const [n, e] of [['a', 'production'], ['b', 'prod-eu']]) writeFileSync(join(raiz, '.github', 'workflows', `${n}.yml`), `name: ${n}\non: push\njobs:\n  j:\n    environment: ${e}\n`);
  return raiz;
}
const existenteDe = (raiz, opts) => fatosDe(raiz, opts).configExistente;

describe('perguntas', () => {
  test('fixa-ordem-e-defaults', () => {
    const raiz = fixtureComGit('completa', 'trunk');
    const ps = perguntas(itensLista(raiz), existenteDe(raiz));
    assert.deepEqual(idsDe(ps), ['politica', 'autonomia', 'perfil']);
    assert.deepEqual(ps.map((p) => p.default), [FIXAS.politica, FIXAS.autonomia, FIXAS.perfil]);
    // D-T14-1: o default vem primeiro; as demais opções ficam na ordem original
    assert.deepEqual(ps[0].opcoes.map((o) => o.valor), ['sob_demanda', 'continua', 'janela']);
    assert.deepEqual(ps[1].opcoes.map((o) => o.valor), ['espera', 'trabalha', 'publica']);
    assert.deepEqual(ps[2].opcoes.map((o) => o.valor), ['padrao', 'economia', 'qualidade']);
    for (const p of ps) {
      assert.ok(p.texto.length > 0 && p.opcoes.every((o) => o.rotulo.length > 0), p.id);
      assert.ok(p.opcoes.some((o) => o.valor === p.default), `${p.id}: o default é uma das opções`);
      assert.equal('aviso' in p, false, `${p.id}: config ausente não gera aviso`);
    }
    // GM-14 T7: o texto é pela consequência (detalhe em onboarding-texto.test.mjs); aqui só o que ancora a pergunta ao valor
    assert.match(ps[0].texto, /entrega pronta/);
    assert.match(ps[1].texto, /publicar/);
    assert.match(ps[2].texto, /gastar menos/);
    assert.match(ps[0].opcoes.find((o) => o.valor === 'sob_demanda').rotulo, /pedido de revisão/);
    assert.match(ps[0].opcoes.find((o) => o.valor === 'janela').rotulo, /horário/);
    assert.match(ps[1].opcoes.find((o) => o.valor === 'publica').rotulo, /^Pode publicar sozinha/);
    // os valores de cada perfil vêm de PERFIS_MODELO, não de outra tabela
    assert.deepEqual(ps[2].opcoes.map((o) => o.valor).sort(), Object.keys(PERFIS_MODELO).sort());
  });

  test('perguntas-default-primeiro', () => {
    // Enter no AskUserQuestion escolhe a 1ª opção: ela TEM de ser o default (autonomia `sim` liberaria deploy sem pedido)
    const raiz = fixtureComGit('completa', 'trunk');
    const sem = perguntas(itensLista(raiz), existenteDe(raiz));
    assert.deepEqual(sem.map((p) => p.opcoes[0].valor), ['sob_demanda', 'espera', 'padrao']);
    for (const p of sem) assert.equal(p.opcoes[0].valor, p.default, p.id);
    const cont = perguntas(itensLista(raiz), { entrega: { politica: 'continua' }, orquestracao: { perfil: 'qualidade' } });
    assert.deepEqual(cont.map((p) => p.opcoes[0].valor), ['continua', 'espera', 'qualidade'], 'legada sem autonomia: sem default, a ordem do script não promove nenhuma');
    assert.equal(cont[1].default, null);
    assert.deepEqual(cont[0].opcoes.map((o) => o.valor), ['continua', 'janela', 'sob_demanda'], 'o resto na ordem original');
    // condicionais: o default também vai primeiro
    const wf = (nome) => `name: deploy-${nome}\non:\n  push:\n    branches: [main]\njobs:\n  d:\n    environment: ${nome}\n`;
    const r2 = repoCom({ 'package.json': '{"name":"x"}', '.github/workflows/a.yml': wf('staging'), '.github/workflows/b.yml': wf('homolog') });
    const amb = perguntas(itensLista(r2), { onboarding: { fatos: { ambientes: { producao: 'homolog', outros: ['staging'] } } } }).find((q) => q.id === 'ambientes');
    assert.deepEqual(amb.opcoes.map((o) => o.valor), ['homolog', 'staging']);
    assert.equal(amb.default, 'homolog');
  });

  test('trocar-preserva-resposta-condicional', () => {
    // versionamento ambíguo: 2ª execução (trocar perfil) não pode voltar a `candidatos[0]` e regravar entrega.base
    const raiz = repoCom({ 'package.json': '{"name":"x"}', '.github/workflows/d.yml': 'name: deploy-producao\non:\n  push:\n    branches: [main]\njobs:\n  d:\n    environment: producao\n' });
    criarBase(raiz, 'staging', 'main');
    mergear(raiz, 'main', '2025-06-10');
    for (const d of ['2025-06-05', '2025-06-12', '2025-06-20']) mergear(raiz, 'staging', d);
    assert.equal(perguntas(itensLista(raiz), null).find((q) => q.id === 'versionamento').default, 'staging', 'sem resposta gravada: candidatos[0]');
    assert.equal(gravarCom(raiz, { ...FIXAS, versionamento: 'main' }).ok, true);
    assert.equal(cfgDe(raiz).entrega.base, 'main');
    const ps = perguntas(itensLista(raiz), existenteDe(raiz));
    const v = ps.find((q) => q.id === 'versionamento');
    assert.equal(v.default, 'main', 'o valor gravado vira o default');
    assert.equal(v.opcoes[0].valor, 'main');
    const resp = Object.fromEntries(ps.map((p) => [p.id, p.default]));
    const r = gravarCom(raiz, { ...resp, perfil: 'qualidade' });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(cfgDe(raiz).entrega.base, 'main', 'trocar perfil não regrava entrega.base');
    assert.equal(cfgDe(raiz).orquestracao.perfil, 'qualidade');
    // valor gravado que não está entre os candidatos não vence a detecção
    assert.equal(perguntas(itensLista(raiz), { entrega: { base: 'inexistente' } }).find((q) => q.id === 'versionamento').default, 'staging');
    // ambientes
    const wf = (nome) => `name: deploy-${nome}\non:\n  push:\n    branches: [main]\njobs:\n  d:\n    environment: ${nome}\n`;
    const r2 = repoCom({ 'package.json': '{"name":"x"}', '.github/workflows/a.yml': wf('staging'), '.github/workflows/b.yml': wf('homolog') });
    assert.equal(gravarCom(r2, { ...FIXAS, ambientes: 'homolog' }).ok, true);
    const a = perguntas(itensLista(r2), existenteDe(r2)).find((q) => q.id === 'ambientes');
    assert.equal(a.default, 'homolog');
    // tipo_repo: monorepo respondido `app` volta `app`; sem onboarding gravado, nada muda
    const mono = fixtureComGit('monorepo', 'main');
    const tipo = (cfg) => perguntas(itensLista(mono, { claude: SEM_MCP }), cfg).find((q) => q.id === 'tipo_repo');
    assert.equal(tipo({ onboarding: { resolvidoEm: HOJE } }).default, 'app');
    assert.equal(tipo(null).default, 'app');
  });

  test('trocar-respeita-nao-detectado', () => {
    // MAJOR-1 (r2): "deixar não detectado" (null) é resposta. "trocar perfil" com os demais no default não a desfaz.
    // REQ-ONB-1: o planejamento não é mais pergunta; o fato aberto com `null` é o versionamento (sem origin/HEAD, base entre as branches locais).
    const opts = { claude: SEM_MCP };
    const semOrigin = () => {
      const d = raizCom({ 'package.json': '{"name":"x"}' });
      G(d, ['init', '-q', '-b', 'main']);
      G(d, ['add', '-A']);
      G(d, ['commit', '-q', '-m', 'init'], quando('2025-01-01'));
      G(d, ['branch', 'staging']);
      return d;
    };
    const raiz = semOrigin();
    const ps0 = perguntas(itensLista(raiz, opts), null);
    const defaults0 = Object.fromEntries(ps0.map((p) => [p.id, p.default]));
    const antes = ps0.find((q) => q.id === 'versionamento');
    assert.deepEqual(antes.opcoes.map((o) => o.valor), ['main', null], 'sem resposta gravada: o 1º candidato primeiro');
    assert.equal(antes.default, 'main');
    assert.equal(ps0.some((q) => q.id === 'planejamento'), false);
    const r1 = gravarCom(raiz, { ...defaults0, versionamento: null }, opts);
    assert.equal(r1.ok, true, JSON.stringify(r1));
    assert.ok(cfgDe(raiz).onboarding.naoDetectado.includes('versionamento'), 'a recusa fica em onboarding.naoDetectado');
    assert.equal(cfgDe(raiz).entrega?.base, undefined, 'recusado: nada gravado em entrega.base');
    const ps = perguntas(itensLista(raiz, opts), existenteDe(raiz, opts));
    const pl = ps.find((q) => q.id === 'versionamento');
    assert.equal(pl.default, null, 'o default é a recusa anterior');
    assert.equal(pl.opcoes[0].valor, null, 'default primeiro: Enter mantém a recusa');
    assert.deepEqual(pl.opcoes.map((o) => o.valor), [null, 'main']);
    const resp = Object.fromEntries(ps.map((p) => [p.id, p.default]));
    const r2 = gravarCom(raiz, { ...resp, perfil: 'qualidade' }, opts);
    assert.equal(r2.ok, true, JSON.stringify(r2));
    const c = cfgDe(raiz);
    assert.equal(c.orquestracao.perfil, 'qualidade', 'trocar perfil gravou o perfil');
    assert.equal(c.entrega?.base, undefined, 'trocar perfil não regrava entrega.base');
    assert.ok(c.onboarding.naoDetectado.includes('versionamento'), 'versionamento continua não detectado');
    assert.ok(r2.naoDetectado.includes('versionamento'));
    // quem tinha escolhido `main` continua com `main`; só a recusa vira null
    const raiz2 = semOrigin();
    assert.equal(gravarCom(raiz2, { ...defaults0, versionamento: 'main' }, opts).ok, true);
    const pl2 = perguntas(itensLista(raiz2, opts), existenteDe(raiz2, opts)).find((q) => q.id === 'versionamento');
    assert.equal(pl2.default, 'main');
    // naoDetectado só de OUTRO item não muda o default do versionamento
    assert.equal(perguntas(itensLista(semOrigin(), opts), { onboarding: { naoDetectado: ['ambientes'] } }).find((q) => q.id === 'versionamento').default, 'main');
  });

  test('default-de-config-110', () => {
    const ps = perguntas(itensLista(repoVazio()), { entrega: { politica: 'janela' }, orquestracao: { perfil: 'qualidade' } });
    assert.deepEqual(ps.slice(0, 3).map((p) => p.default), ['janela', null, 'qualidade'], 'janela legada sem autonomia: sem default (mista)');
    assert.equal(ps[1].mista, true);
    const ps2 = perguntas(itensLista(repoVazio()), { entrega: { politica: 'continua', autonomia: true }, ...PUBLICA_CFG, orquestracao: { perfil: 'economia' } });
    assert.deepEqual(ps2.slice(0, 3).map((p) => p.default), ['continua', 'publica', 'economia']);
  });

  test('autonomia-default-pelas-quatro-chaves-e-legada-sem-default', () => {
    const it = itensLista(repoVazio());
    const aut = (cfg) => perguntas(it, cfg)[1];
    // as 4 chaves, cada uma por si, batendo EXATAMENTE com uma resposta ⇒ é o default; chave ausente = a mais contida
    assert.equal(aut({ entrega: { politica: 'sob_demanda' } }).default, 'espera');
    assert.equal(aut({ entrega: { autonomia: false }, guarda: { autonomia: 'nenhuma' }, sombra: { julga_emendas: false, libera_teto: false } }).default, 'espera');
    assert.equal(aut({ entrega: { autonomia: false }, ...PUBLICA_CFG }).default, 'trabalha');
    assert.equal(aut({ entrega: { autonomia: true }, ...PUBLICA_CFG }).default, 'publica');
    assert.equal(aut(undefined).default, 'espera');
    // config mista ou legada (:615): SEM default, marcada, nada é herdado como "sim"
    const mistas = {
      'continua legada sem autonomia': { entrega: { politica: 'continua' } },
      'janela legada sem autonomia': { entrega: { politica: 'janela' } },
      'só entrega.autonomia true': { entrega: { autonomia: true } },
      'só a guarda ligada': { guarda: { autonomia: 'orquestrador' } },
      'só a Sombra liga': { sombra: { julga_emendas: true } },
      'só libera_teto': { sombra: { libera_teto: true } },
      'guarda valor estranho': { guarda: { autonomia: true } },
      'publica sem a Sombra': { entrega: { autonomia: true }, guarda: { autonomia: 'orquestrador' } },
    };
    for (const [nome, cfg] of Object.entries(mistas)) {
      const p = aut(cfg);
      assert.equal(p.default, null, `${nome}: sem default`);
      assert.equal(p.mista, true, `${nome}: marcada mista`);
      assert.match(p.texto, /mista/);
      assert.deepEqual(p.opcoes.map((o) => o.valor), ['espera', 'trabalha', 'publica'], `${nome}: ordem do script, nenhuma promovida`);
    }
    assert.equal('mista' in aut({ entrega: { autonomia: false } }), false, 'config sã não marca mista');
    // `entrega.autonomia: false` explícito com continua NÃO é legado (o não explícito vale)
    assert.equal(aut({ entrega: { politica: 'continua', autonomia: false } }).default, 'espera');
  });

  test('onboarding-pergunta-autonomia-diz-o-que-cala', () => {
    const FRASE = 'Sempre pergunto antes de tocar dados no ar, apagar em massa, mexer ou pular travas.';
    const raiz = fixtureComGit('completa', 'trunk');
    const normal = perguntas(itensLista(raiz), null).find((q) => q.id === 'autonomia');
    assert.equal(normal.texto, `Posso trabalhar e publicar (colocar no ar para as pessoas usarem) sozinha? ${FRASE}`);
    const mistaRaiz = comConfig(fixtureComGit('completa', 'trunk'), { entrega: { autonomia: true } });
    const mista = perguntas(itensLista(mistaRaiz), existenteDe(mistaRaiz)).find((q) => q.id === 'autonomia');
    assert.equal(mista.mista, true);
    assert.equal(mista.texto, `A autonomia está mista: como devo trabalhar? Nada muda sem a sua escolha. ${FRASE}`);
    for (const q of [normal, mista]) {
      assert.ok([...q.texto].length <= 160, `${q.texto.length} > 160`);
      assert.deepEqual(acharProibidos(q.texto), []);
      assert.ok(q.texto.endsWith(FRASE));
    }
  });

  test('rotulo-nao-com-continua', () => {
    const it = itensLista(repoVazio());
    const nao = (entrega) => perguntas(it, { entrega })[1].opcoes.find((o) => o.valor === 'espera').rotulo;
    const FRASE = 'Espere o meu "pode": só abra o pedido de revisão';
    assert.equal(nao({ politica: 'continua' }), FRASE);
    assert.equal(nao({ politica: 'janela' }), FRASE);
    assert.notEqual(nao({ politica: 'sob_demanda' }), FRASE);
    assert.notEqual(nao(undefined), FRASE);
  });

  test('default-invalido-na-config-cai-no-produto', () => {
    const it = itensLista(repoVazio());
    const ruim = { entrega: { politica: 'rapida', autonomia: 'sim' }, orquestracao: { perfil: 'turbo' } };
    const ps = perguntas(it, ruim);
    assert.deepEqual(ps.slice(0, 3).map((p) => p.default), ['sob_demanda', 'espera', 'padrao']);
    assert.match(ps[0].aviso, /config tinha "rapida" inválido/);
    assert.match(ps[1].aviso, /config tinha "sim" inválido/);
    assert.match(ps[2].aviso, /config tinha "turbo" inválido/);
    const p = previa(it, ps, { fuso: FUSO });
    for (const v of ['"rapida"', '"sim"', '"turbo"']) assert.ok(p.includes(`config tinha ${v} inválido`), `a prévia cita ${v}`);
    // config sã: nenhum aviso em lugar nenhum
    const sa = perguntas(it, { entrega: { politica: 'continua', autonomia: true }, ...PUBLICA_CFG, orquestracao: { perfil: 'qualidade' } });
    assert.ok(sa.every((q) => !('aviso' in q)));
    assert.ok(!previa(it, sa, { fuso: FUSO }).includes('inválido'));
  });

  test('config-corrompida-nao-vira-default-silencioso', () => {
    const it = itensLista(repoVazio());
    // `{erro}` é o formato de configExistente corrompido: perguntas não tira default de dado ilegível
    assert.deepEqual(perguntas(it, { erro: 'x' }).slice(0, 3).map((p) => p.default), ['sob_demanda', 'espera', 'padrao']);
    assert.deepEqual(perguntas(it, null).slice(0, 3).map((p) => p.default), ['sob_demanda', 'espera', 'padrao']);
  });

  test('fixture-completa-tudo-detectado-3-perguntas', () => {
    const raiz = fixtureComGit('completa', 'trunk');
    comConfig(raiz, { perfil: 'app', $schema: 'x' });
    const ps = perguntas(itensLista(raiz), existenteDe(raiz));
    assert.equal(ps.length, 3, 'tudo detectado: só as 3 fixas');
    const r = gravarCom(raiz, FIXAS);
    assert.equal(r.ok, true, JSON.stringify(r));
    const cfg = cfgDe(raiz);
    assert.equal(cfg.entrega.base, 'trunk');
    assert.equal(cfg.versionamento.branchPadrao, undefined, 'D-1: branchPadrao nunca é escrito');
    assert.equal('branchPadrao' in cfg.versionamento, false);
    assert.equal(cfg.versionamento.resolvidoEm, HOJE);
    assert.deepEqual(cfg.entrega, { politica: 'sob_demanda', autonomia: false, base: 'trunk' });
    assert.equal(cfg.perfil, 'app', 'chaves do dono ficam');
    assert.equal(cfg.orquestracao.perfil, 'padrao', 'grava a escolhida, inclusive padrao (o doctor compara com o escolhido)');
    assert.equal(cfg.$schema, 'x');
    assert.deepEqual(r.naoDetectado, []);
    assert.equal('dryRun' in r, false);
    assert.deepEqual(cfg.fluxo, { ferramenta: 'arquivos', mcp: null, resolvidoEm: HOJE }, 'REQ-ONB-1: o conector da conta não é adotado');
  });

  test('fixture-monorepo-teto-sexta-pergunta: a fixture monorepo com base ambígua teria 6 perguntas; o teto de 5 corta a 6ª (versionamento) e ela vira nao_detectado', () => {
    // âncora da spec ONB-1 (:104) que EXERCITA o teto: 3 fixas + tipo_repo + ambientes (duas produções) + versionamento = 6 potenciais.
    // REQ-ONB-1: o planejamento saiu das perguntas; quem ocupa a vaga é o `ambientes` ambíguo.
    const raiz = fixtureComGit('monorepo', 'main');
    criarBase(raiz, 'staging', 'main');
    mergear(raiz, 'main', '2025-06-10');
    for (const d of ['2025-06-05', '2025-06-12', '2025-06-20']) mergear(raiz, 'staging', d);
    comDuasProducoes(raiz); // depois do git: o checkout entre branches tiraria os arquivos soltos
    const it = itensLista(raiz, { claude: SEM_MCP });
    const por = Object.fromEntries(it.map((i) => [i.item, i]));
    assert.deepEqual(it.map((i) => i.estado), ['ambiguo', 'ambiguo', 'detectado', 'ambiguo', 'detectado']);
    assert.ok(por.tipo_repo.candidatos.length >= 2 && por.ambientes.candidatos.length >= 2 && por.versionamento.candidatos.length >= 2, 'três fatos com escolha real');
    const ps = perguntas(it, null);
    assert.equal(ps.length, MAX_PERGUNTAS);
    assert.equal(MAX_PERGUNTAS, 5);
    assert.deepEqual(idsDe(ps), ['politica', 'autonomia', 'perfil', 'tipo_repo', 'ambientes'], 'a 6ª potencial (versionamento) não é perguntada');
    const r = gravarCom(raiz, { ...FIXAS, tipo_repo: 'app', ambientes: 'production' }, { claude: SEM_MCP });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.ok(r.naoDetectado.includes('versionamento'), 'a pergunta cortada fica nao_detectado');
    assert.equal('versionamento' in cfgDe(raiz), false);
  });

  test('fixture-monorepo-5-perguntas', () => {
    const raiz = fixtureComGit('monorepo', 'main');
    const it = itensLista(raiz, { claude: SEM_MCP });
    const ps = perguntas(it, existenteDe(raiz, { claude: SEM_MCP }));
    assert.deepEqual(idsDe(ps), ['politica', 'autonomia', 'perfil', 'tipo_repo'], 'ambientes não tem opção (fato, FX4 D1) e o planejamento não é pergunta (REQ-ONB-1)');
    assert.equal(ps.length, 4);
    const tipo = ps[3];
    assert.deepEqual(tipo.opcoes.map((o) => o.valor), ['app', 'repo-sem-app']);
    assert.equal(tipo.default, 'app');
    // GM-14 T7: a pergunta fala do projeto, sem a fonte (que fica na prévia técnica)
    const fonteTipo = it.find((i) => i.item === 'tipo_repo').fonte;
    assert.ok(/aplicativo ou site/.test(tipo.texto) && !tipo.texto.includes(fonteTipo), tipo.texto);
    assert.deepEqual(tipo.opcoes.map((o) => o.rotulo), ['Tem um aplicativo ou site', 'Não, só código de apoio e documentos']);
    const r = gravarCom(raiz, { ...FIXAS, tipo_repo: 'app' }, { claude: SEM_MCP });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(r.naoDetectado, ['ambientes'], 'ambientes (sem opção) fica não detectado; o planejamento é arquivos');
    const cfg = cfgDe(raiz);
    assert.deepEqual(cfg.fluxo, { ferramenta: 'arquivos', mcp: null, resolvidoEm: HOJE }, 'gravar-arquivos-mcp-null: a chave mcp sai null, não ausente');
    assert.ok('mcp' in cfg.fluxo && cfg.fluxo.mcp === null);
    assert.deepEqual(cfg.onboarding.naoDetectado, ['ambientes']);
    assert.equal('fatos' in cfg.onboarding, false, 'ambientes não resolvido não vira fato; planejamento só vira fato pelo trocar');
    assert.equal('perfil' in cfg, false);
  });

  test('pergunta-nao-detectado-sem-candidato', () => {
    const raiz = repoVazio('main'); // sem CI e sem conector
    const it = itensLista(raiz, { claude: SEM_MCP });
    const ps = perguntas(it, null);
    // FX4 D1: `ambientes` sem candidato teria 1 opção (o AskUserQuestion a rejeita): é fato, não pergunta. REQ-ONB-1: o planejamento também não.
    assert.deepEqual(idsDe(ps), ['politica', 'autonomia', 'perfil']);
    for (const p of ps) assert.ok(p.opcoes.length >= 2, `${p.id} com ${p.opcoes.length} opção`);
    const a = gravarCom(raiz, { ...FIXAS }, { claude: SEM_MCP });
    assert.deepEqual(a.naoDetectado, ['ambientes']);
    assert.equal(cfgDe(raiz).fluxo.ferramenta, 'arquivos');
    assert.equal(cfgDe(raiz).fluxo.mcp, null);
  });

  test('planejamento-sem-conector-do-repo-nao-pergunta', () => {
    // REQ-ONB-1: `claude mcp list` falhou e o .mcp.json do repo cita a ferramenta: nem candidato nem pergunta
    const raiz = repoCom({ 'package.json': '{"name":"x"}', '.mcp.json': '{"mcpServers":{"linear":{"command":"x"}}}', '.github/workflows/d.yml': 'name: deploy\non:\n  push:\n    branches: [main]\n' });
    const it = itensLista(raiz, { claude: { rc: 1, stdout: '', stderr: '', motivo: null } });
    assert.equal(perguntas(it, null).some((q) => q.id === 'planejamento'), false);
    assert.deepEqual(it.find((i) => i.item === 'planejamento').valor, { ferramenta: 'arquivos', mcp: null });
  });

  // GM-22 T4 (REQ-TXT-1): a pergunta diz o que a autonomia cala; texto inteiro, nas duas variantes
  const PUBLICA_CFG_222 = { entrega: { politica: 'sob_demanda', autonomia: true }, guarda: { autonomia: 'orquestrador' }, sombra: { julga_emendas: true, libera_teto: true } };
  const TRABALHA_CFG_222 = { entrega: { politica: 'sob_demanda', autonomia: false }, guarda: { autonomia: 'orquestrador' }, sombra: { julga_emendas: true, libera_teto: true } };
  const ESPERA_CFG_222 = { entrega: { politica: 'sob_demanda', autonomia: false }, guarda: { autonomia: 'nenhuma' }, sombra: { julga_emendas: false, libera_teto: false } };

  test('rotulos-autonomia-iguais: os 3 valor e rotulo, byte a byte os da 2.3.0 (cláusula negativa)', () => {
    const raiz = fixtureComGit('completa', 'trunk');
    const p = perguntas(itensLista(raiz), null).find((q) => q.id === 'autonomia');
    assert.deepEqual(p.opcoes, [
      { valor: 'espera', rotulo: 'Espere o meu "pode" para tudo, inclusive antes de publicar' },
      { valor: 'trabalha', rotulo: 'Trabalhe sozinha, mas espere o meu "pode" para publicar' },
      { valor: 'publica', rotulo: 'Pode publicar sozinha, dentro da regra escolhida' },
    ]);
    const frouxa = comConfig(fixtureComGit('completa', 'trunk'), { entrega: { politica: 'continua' } });
    const pf = perguntas(itensLista(frouxa), existenteDe(frouxa)).find((q) => q.id === 'autonomia');
    assert.equal(pf.opcoes[0].rotulo, 'Espere o meu "pode": só abra o pedido de revisão');
  });

  test('config-222-segue-valida: as 3 configs de CHAVES_AUTONOMIA dão a mesma resposta, sem mista', () => {
    assert.deepEqual(CHAVES_AUTONOMIA, {
      espera: { entrega: false, guarda: 'nenhuma', julga_emendas: false, libera_teto: false },
      trabalha: { entrega: false, guarda: 'orquestrador', julga_emendas: true, libera_teto: true },
      publica: { entrega: true, guarda: 'orquestrador', julga_emendas: true, libera_teto: true },
    });
    for (const [cfg, esperado] of [[ESPERA_CFG_222, 'espera'], [TRABALHA_CFG_222, 'trabalha'], [PUBLICA_CFG_222, 'publica']]) {
      const raiz = comConfig(fixtureComGit('completa', 'trunk'), cfg);
      const p = perguntas(itensLista(raiz), existenteDe(raiz)).find((q) => q.id === 'autonomia');
      assert.equal(p.default, esperado, JSON.stringify(cfg));
      assert.equal('mista' in p, false, JSON.stringify(cfg));
    }
  });
});

describe('previa', () => {
  test('previa-todo-item-tem-fonte', () => {
    for (const [nome, trunk, claude] of [['completa', 'trunk', CLICKUP], ['monorepo', 'main', SEM_MCP]]) {
      const raiz = fixtureComGit(nome, trunk);
      const it = itensLista(raiz, { claude });
      const texto = previa(it, perguntas(it, null), { fuso: FUSO });
      const linhas = texto.split('\n');
      for (const i of it) {
        const linha = linhas.find((l) => l.startsWith(`- ${i.item}:`));
        assert.ok(linha, `${nome}/${i.item}: sem linha`);
        assert.ok(linha.includes(i.fonte), `${nome}/${i.item}: a linha não cita a fonte (${i.fonte})`);
        assert.ok(linha.includes(i.estado), `${nome}/${i.item}: a linha não diz o estado`);
      }
      assert.ok(texto.startsWith('detectei:'));
      assert.match(texto, /trocar <item>|trocar tipo_repo/);
    }
  });

  test('previa-ambientes-e-informativo', () => {
    const raiz = fixtureComGit('completa', 'trunk');
    const it = itensLista(raiz);
    const linha = previa(it, perguntas(it, null), { fuso: FUSO }).split('\n').find((l) => l.startsWith('- ambientes:'));
    assert.ok(linha.includes('ambientes: informativo; a guarda usa guarda.ambientes'), linha);
    const outra = previa(it, perguntas(it, null), { fuso: FUSO }).split('\n').find((l) => l.startsWith('- tipo_repo:'));
    assert.ok(!outra.includes('informativo'));
  });

  test('previa-mostra-efetiva', () => {
    const it = itensLista(repoVazio());
    const com = previa(it, perguntas(it, { entrega: { politica: 'continua', autonomia: false } }), { fuso: FUSO });
    assert.match(com, /política efetiva: sob_demanda/);
    assert.match(com, /continua/);
    const igual = previa(it, perguntas(it, { entrega: { politica: 'continua', autonomia: true }, ...PUBLICA_CFG }), { fuso: FUSO });
    assert.ok(!igual.includes('política efetiva'), 'sem divergência, sem a linha');
    const nada = previa(it, perguntas(it, null), { fuso: FUSO });
    assert.ok(!nada.includes('política efetiva'));
    // as 3 decisões com default, e a janela padrão com o fuso recebido
    assert.match(nada, /política de entrega: sob_demanda/);
    assert.match(nada, /autonomia para publicar: não\n/, 'a resposta 1 mantém o texto da prévia da 2.0.0');
    const cfgA = (a, g, j, l) => ({ entrega: { politica: 'sob_demanda', autonomia: a }, guarda: { autonomia: g }, sombra: { julga_emendas: j, libera_teto: l } });
    const pub = previa(it, perguntas(it, cfgA(true, 'orquestrador', true, true)), { fuso: FUSO });
    assert.match(pub, /autonomia para publicar: sim\n/);
    const trab = previa(it, perguntas(it, cfgA(false, 'orquestrador', true, true)), { fuso: FUSO });
    assert.match(trab, /autonomia para publicar: trabalha sozinha, espera o seu ok para publicar\n/);
    const mista = previa(it, perguntas(it, cfgA(false, 'nenhuma', true, false)), { fuso: FUSO });
    assert.match(mista, /autonomia para publicar: autonomia mista: preciso da sua escolha\n/);
    assert.match(nada, /perfil de modelos: padrao/);
    assert.ok(nada.includes(FUSO) && nada.includes('09:00') && nada.includes('17:00'));
  });

  test('previa-fato-acima-do-teto-fica-nao-detectado', () => {
    const raiz = fixtureComGit('monorepo', 'main');
    criarBase(raiz, 'staging', 'main');
    mergear(raiz, 'main', '2025-06-10');
    for (const d of ['2025-06-05', '2025-06-12', '2025-06-20']) mergear(raiz, 'staging', d);
    comDuasProducoes(raiz); // depois do git: o checkout entre branches tiraria os arquivos soltos
    const it = itensLista(raiz, { claude: SEM_MCP });
    const texto = previa(it, perguntas(it, null), { fuso: FUSO });
    assert.match(texto, /- versionamento: .*fica nao_detectado \(acima do teto de 5 perguntas\)/);
    assert.ok(!/- ambientes: .*acima do teto/.test(texto), 'ambientes cabe no teto');
    assert.match(texto, /- ambientes: pergunto/);
  });
});

describe('gravar', () => {
  test('gravar-dry-run-nao-escreve', () => {
    const raiz = fixtureComGit('completa', 'trunk');
    const antes = readdirSync(raiz).sort();
    const r = gravarCom(raiz, FIXAS, { dryRun: true });
    assert.equal(r.ok, true);
    assert.ok(r.diff.length > 0 && r.diff.join('\n').includes('"base":"trunk"'), 'o diff mostra o que gravaria');
    assert.equal(r.dryRun, true);
    assert.equal(temCfg(raiz), false, '0 bytes escritos');
    assert.deepEqual(readdirSync(raiz).sort(), antes);
    // com config existente, os bytes ficam iguais
    comConfig(raiz, '{"fluxo": {"x":   1}}\n');
    const b = textoCfg(raiz);
    gravarCom(raiz, FIXAS, { dryRun: true });
    assert.equal(textoCfg(raiz), b);
  });

  test('gravar-resolvidoEm-uma-execucao', () => {
    const raiz = fixtureComGit('completa', 'trunk');
    const r = gravarCom(raiz, { ...FIXAS, perfil: 'economia' }, { hoje: '2025-06-30' });
    assert.equal(r.ok, true, JSON.stringify(r));
    const cfg = cfgDe(raiz);
    const datas = [cfg.fluxo.resolvidoEm, cfg.versionamento.resolvidoEm, cfg.orquestracao.modelo.resolvidoEm, cfg.onboarding.resolvidoEm];
    assert.deepEqual(datas, Array(4).fill('2025-06-30'));
    assert.equal(cfg.orquestracao.modelo.alias, 'opus', 'papel orquestrador do perfil economia');
    assert.equal(cfg.orquestracao.modelo.politica, 'mais-potente');
    assert.equal(cfg.orquestracao.modelo.validadeDias, 90);
    assert.equal(cfg.orquestracao.perfil, 'economia');
    // outra data ⇒ as 4 mudam juntas
    const r2 = gravarCom(raiz, { ...FIXAS, perfil: 'qualidade' }, { hoje: '2025-07-01' });
    assert.equal(r2.ok, true);
    const c2 = cfgDe(raiz);
    assert.deepEqual([c2.fluxo.resolvidoEm, c2.versionamento.resolvidoEm, c2.orquestracao.modelo.resolvidoEm, c2.onboarding.resolvidoEm], Array(4).fill('2025-07-01'));
    assert.equal(c2.orquestracao.modelo.alias, 'opus', 'qualidade: opus no orquestrador (DT3), Fable só no review final');
  });

  test('gravar-alias-explicito-e-modelo-existente-ficam', () => {
    const raiz = comConfig(fixtureComGit('completa', 'trunk'), { orquestracao: { modelos: { revisor_final: 'claude-opus-9' }, modelo: { politica: 'fixo', validadeDias: 30 } } });
    const r = gravarCom(raiz, { ...FIXAS, perfil: 'qualidade' });
    assert.equal(r.ok, true, JSON.stringify(r));
    const m = cfgDe(raiz).orquestracao;
    assert.equal(m.modelo.alias, 'opus', 'o explícito vence o perfil (resolverModelo)');
    assert.equal(m.modelo.politica, 'fixo');
    assert.equal(m.modelo.validadeDias, 30);
    assert.deepEqual(m.modelos, { revisor_final: 'claude-opus-9' });
  });

  test('alias-orquestrador-por-papel: alias = papel orquestrador (opus nos 3 perfis); explícito do orquestrador vence; revisor_final não manda', () => {
    for (const perfil of ['economia', 'padrao', 'qualidade']) {
      const raiz = fixtureComGit('completa', 'trunk');
      assert.equal(gravarCom(raiz, { ...FIXAS, perfil }).ok, true, perfil);
      assert.equal(cfgDe(raiz).orquestracao.modelo.alias, 'opus', perfil);
    }
    const so = comConfig(fixtureComGit('completa', 'trunk'), { orquestracao: { modelos: { orquestrador: 'sonnet' } } });
    assert.equal(gravarCom(so, { ...FIXAS, perfil: 'padrao' }).ok, true);
    assert.equal(cfgDe(so).orquestracao.modelo.alias, 'sonnet', 'modelos.orquestrador explícito');
    const rf = comConfig(fixtureComGit('completa', 'trunk'), { orquestracao: { modelos: { revisor_final: 'sonnet' } } });
    assert.equal(gravarCom(rf, { ...FIXAS, perfil: 'qualidade' }).ok, true);
    assert.equal(cfgDe(rf).orquestracao.modelo.alias, 'opus', 'modelos.revisor_final não muda o alias do orquestrador');
  });

  test('previa-troca-de-alias-cita-modelos-orquestrador: a dica de manter o alias aponta modelos.orquestrador', () => {
    const itens = [{ item: 'tipo_repo', estado: 'detectado', valor: 'app', fonte: 'x', candidatos: [] }];
    const perg = (perfil) => [{ id: 'politica', opcoes: [], default: 'sob_demanda' }, { id: 'autonomia', opcoes: [], default: false }, { id: 'perfil', opcoes: [], default: perfil }];
    const t = previa(itens, perg('padrao'), { fuso: 'UTC', existente: { orquestracao: { modelo: { alias: 'sonnet' } } } });
    assert.match(t, /modelo do orquestrador: sonnet ⇒ opus \(vem do perfil padrao; para manter sonnet: modelos\.orquestrador\)/);
    assert.doesNotMatch(t, /modelos\.revisor_final/);
    const fable = previa(itens, perg('padrao'), { fuso: 'UTC', existente: { orquestracao: { modelo: { alias: 'fable' } } } });
    assert.match(fable, /modelo do orquestrador: fable ⇒ opus/);
    const igual = previa(itens, perg('padrao'), { fuso: 'UTC', existente: { orquestracao: { modelo: { alias: 'opus' } } } });
    assert.doesNotMatch(igual, /modelo do orquestrador/);
  });

  test('gravar-cartao-sai-do-sem-onboarding', () => {
    const raiz = fixtureComGit('completa', 'trunk');
    const plugin = raizCom({ '.claude-plugin/plugin.json': '{"name":"gabarito-mestre","version":"2.0.0"}' });
    const opts = { agora: '2025-06-30T12:00:00Z', installedPlugins: join(novoDir(), 'instalados.json') };
    assert.equal(coletarCartao(raiz, plugin, opts).semOnboarding, true, 'antes do gravar, sem onboarding');
    const r = gravarCom(raiz, FIXAS);
    assert.equal(r.ok, true, JSON.stringify(r));
    const depois = coletarCartao(raiz, plugin, opts);
    assert.equal(depois.semOnboarding, false);
    assert.equal(depois.config.fluxo.ferramenta, 'arquivos');
  });

  test('gravar-nunca-toca-guarda', () => {
    const guarda = { ambientes: { prod: { branches: ['main'], rotulo: 'x' } }, outra: [1, 2] };
    const raiz = comConfig(fixtureComGit('completa', 'trunk'), { guarda, perfil: 'app' });
    const antes = JSON.stringify(cfgDe(raiz).guarda);
    const r = gravarCom(raiz, FIXAS);
    assert.equal(r.ok, true, JSON.stringify(r));
    // GM-15 T14: o onboarding grava só `guarda.autonomia` (uma das 4 chaves); `ambientes` e o resto ficam como o dono deixou
    const { autonomia: gravadaNaGuarda, ...restoDaGuarda } = cfgDe(raiz).guarda;
    assert.equal(gravadaNaGuarda, 'nenhuma');
    assert.equal(JSON.stringify(restoDaGuarda), antes, 'guarda igual pelo objeto, fora da chave de autonomia');
    assert.deepEqual(cfgDe(raiz).onboarding.fatos.ambientes, { producao: 'production', outros: ['staging'] }, 'ambientes só informativo');
    // sem guarda no config, nenhuma é criada
    const so = fixtureComGit('completa', 'trunk');
    gravarCom(so, FIXAS);
    assert.deepEqual(cfgDe(so).guarda, { autonomia: 'nenhuma' }, 'só a chave de autonomia; nunca `ambientes`');
  });

  test('gravar-perfil-so-repo-sem-app', () => {
    const raiz = fixtureComGit('monorepo', 'main');
    const r = gravarCom(raiz, { ...FIXAS, tipo_repo: 'repo-sem-app' }, { claude: SEM_MCP });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(cfgDe(raiz).perfil, 'repo-sem-app');
    assert.ok(!r.naoDetectado.includes('tipo_repo'));
  });

  test('gravar-app-nao-grava-perfil', () => {
    const raiz = fixtureComGit('monorepo', 'main');
    const r = gravarCom(raiz, { ...FIXAS, tipo_repo: 'app' }, { claude: SEM_MCP });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal('perfil' in cfgDe(raiz), false, 'nada na raiz para `app`');
    assert.ok(!r.naoDetectado.includes('tipo_repo'));
    // tipo_repo detectado como app (sem monorepo) também não grava
    const so = fixtureComGit('completa', 'trunk');
    gravarCom(so, FIXAS);
    assert.equal('perfil' in cfgDe(so), false);
  });

  test('gravar-respostas-ausente-x-corrompidas', () => {
    const raiz = fixtureComGit('completa', 'trunk');
    const ausente = gravar(raiz, join(novoDir(), 'nao-existe.json'), { rodar: rodarCom(CLICKUP), hoje: HOJE, fuso: FUSO });
    assert.deepEqual([ausente.ok, ausente.erro], [false, 'respostas_ausentes']);
    const semFlag = gravar(raiz, undefined, { rodar: rodarCom(CLICKUP), hoje: HOJE, fuso: FUSO });
    assert.equal(semFlag.erro, 'respostas_ausentes');
    for (const torto of ['', 'não é json', '[1,2]', '"x"', 'null', '42', '{"politica":']) {
      const r = gravarCom(raiz, null, { bruto: torto });
      assert.deepEqual([r.ok, r.erro], [false, 'respostas_invalidas'], JSON.stringify(torto));
    }
    assert.notEqual(ausente.erro, 'respostas_invalidas');
    assert.ok(typeof ausente.motivo === 'string' && typeof gravarCom(raiz, null, { bruto: '[1]' }).motivo === 'string');
    assert.equal(temCfg(raiz), false, 'nada escrito em nenhum caso');
  });

  test('gravar-respostas-fora-das-opcoes', () => {
    const raiz = fixtureComGit('monorepo', 'main');
    const boas = { ...FIXAS, tipo_repo: 'app' };
    const ruins = [
      { politica: 'rapida' }, { politica: null }, { politica: 1 }, { perfil: 'turbo' }, { perfil: 'Padrao' },
      { autonomia: 'sim' }, { autonomia: 'não' }, { autonomia: 'true' }, { autonomia: 'false' }, { autonomia: true }, { autonomia: false }, { autonomia: 1 }, { autonomia: null }, { tipo_repo: 'outro' },
    ];
    for (const r of ruins) {
      const out = gravarCom(raiz, { ...boas, ...r }, { claude: SEM_MCP });
      assert.deepEqual([out.ok, out.erro], [false, 'resposta_fora_das_opcoes'], JSON.stringify(r));
      assert.ok(out.motivo.includes(Object.keys(r)[0]), 'o motivo cita a pergunta');
    }
    assert.equal(temCfg(raiz), false);
    assert.equal(gravarCom(raiz, boas, { claude: SEM_MCP }).ok, true, 'as boas passam');
  });

  test('gravar-deteccao-mudou-nao-escreve', () => {
    const raiz = fixtureComGit('completa', 'trunk');
    // (1) resposta para fato detectado
    const a = gravarCom(raiz, { ...FIXAS, versionamento: 'main' });
    assert.deepEqual([a.ok, a.erro], [false, 'deteccao_mudou']);
    assert.match(a.motivo, /versionamento/);
    const b = gravarCom(raiz, { ...FIXAS, planejamento: 'jira' });
    assert.equal(b.erro, 'deteccao_mudou');
    // (2) `claude mcp list` falha só no gravar: REQ-ONB-1, o planejamento não depende do conector, então nada mudou e grava
    const c = gravarCom(raiz, FIXAS, { claude: { rc: 1, stdout: '', stderr: '', motivo: null }, previaClaude: CLICKUP });
    assert.deepEqual([c.ok], [true], JSON.stringify(c));
    assert.equal(cfgDe(raiz).fluxo.ferramenta, 'arquivos');
    rmSync(join(raiz, 'harness.config.json'));
    // (3) pergunta sem resposta (fixa e condicional)
    const mono = fixtureComGit('monorepo', 'main');
    const d = gravarCom(mono, FIXAS, { claude: SEM_MCP });
    assert.deepEqual([d.ok, d.erro], [false, 'deteccao_mudou']);
    assert.match(d.motivo, /tipo_repo/);
    const { perfil: _, ...semPerfil } = FIXAS;
    const e = gravarCom(raiz, semPerfil);
    assert.equal(e.erro, 'deteccao_mudou');
    assert.match(e.motivo, /perfil/);
    assert.equal(temCfg(mono), false);
  });

  test('gravar-deteccao-mudou-acima-do-teto-nao-escreve', () => {
    // monorepo: tipo_repo ambíguo + versionamento ambíguo (staging 3 × main 1); com UMA produção o ambientes é detectado.
    // REQ-ONB-1: o planejamento saiu das perguntas; quem empurra o versionamento para acima do teto é o `ambientes` que vira ambíguo.
    const monta = () => {
      const d = fixtureComGit('monorepo', 'main');
      criarBase(d, 'staging', 'main');
      mergear(d, 'main', '2025-06-10');
      for (const dia of ['2025-06-05', '2025-06-12', '2025-06-20']) mergear(d, 'staging', dia);
      return d;
    };
    const umaProducao = (d) => {
      mkdirSync(join(d, '.github', 'workflows'), { recursive: true });
      writeFileSync(join(d, '.github', 'workflows', 'a.yml'), 'name: a\non: push\njobs:\n  j:\n    environment: production\n');
    };
    const raiz = monta();
    umaProducao(raiz);
    const previaPs = perguntas(itensLista(raiz, { claude: SEM_MCP }), existenteDe(raiz, { claude: SEM_MCP }));
    assert.deepEqual(idsDe(previaPs), ['politica', 'autonomia', 'perfil', 'tipo_repo', 'versionamento']);
    assert.equal(itensDe(raiz, { claude: SEM_MCP }).ambientes.estado, 'detectado', 'a prévia viu uma produção');
    const previaAntes = JSON.parse(JSON.stringify(itensDaPrevia(fatosDe(raiz, { claude: SEM_MCP }))));
    comDuasProducoes(raiz); // entre a prévia e o gravar, o ambientes vira ambíguo e empurra o versionamento
    const r = gravarCom(raiz, { ...FIXAS, tipo_repo: 'app', versionamento: 'main' }, { claude: SEM_MCP, bruto: { ...FIXAS, tipo_repo: 'app', versionamento: 'main', _previa: previaAntes } });
    assert.deepEqual([r.ok, r.erro], [false, 'deteccao_mudou']);
    assert.match(r.motivo, /ambientes/);
    assert.equal(temCfg(raiz), false, 'nada escrito');
    // controle: a mesma resposta com a prévia igual grava (a mudança de ambientes é o único defeito)
    const igual = gravarCom(raiz, { ...FIXAS, tipo_repo: 'app', ambientes: 'production' }, { claude: SEM_MCP });
    assert.equal(igual.ok, true, JSON.stringify(igual));
    // o fato ABERTO acima do teto muda de valor e as perguntas são as MESMAS antes e depois (FX4 r2, MAJOR-1; MUT-fx4-r2-teto):
    // tipo_repo e ambientes ocupam as 2 vagas e o versionamento (ambíguo) fica acima do teto.
    const acima = comDuasProducoes(monta());
    const antes = itensLista(acima, { claude: SEM_MCP });
    const psAntes = perguntas(antes, existenteDe(acima, { claude: SEM_MCP }));
    assert.deepEqual(idsDe(psAntes), ['politica', 'autonomia', 'perfil', 'tipo_repo', 'ambientes']);
    const verAntes = antes.find((i) => i.item === 'versionamento');
    assert.equal(verAntes.estado, 'ambiguo', 'o versionamento é fato aberto acima do teto');
    for (const dia of ['2025-06-21', '2025-06-22']) mergear(acima, 'main', dia); // main empata com staging (3): segue ambíguo, o valor passa de staging a main
    const depois = itensLista(acima, { claude: SEM_MCP });
    assert.deepEqual(idsDe(perguntas(depois, existenteDe(acima, { claude: SEM_MCP }))), idsDe(psAntes), 'as perguntas não mudaram');
    const verDepois = depois.find((i) => i.item === 'versionamento');
    assert.equal(verDepois.estado, 'ambiguo', 'segue aberto');
    assert.notDeepEqual(verDepois.valor, verAntes.valor, 'o valor do fato acima do teto mudou');
    const resp = { ...FIXAS, tipo_repo: 'app', ambientes: 'production' };
    const v = gravarCom(acima, resp, { claude: SEM_MCP, bruto: { ...resp, _previa: JSON.parse(JSON.stringify([...antes, ...itensDaPrevia(fatosDe(acima, { claude: SEM_MCP })).slice(-1)])) } });
    assert.deepEqual([v.ok, v.erro], [false, 'deteccao_mudou']);
    assert.match(v.motivo, /versionamento/);
    assert.equal(temCfg(acima), false, 'nada escrito');
  });

  test('gravar-deteccao-mudou-valor-abaixo-do-teto', () => {
    const raiz = fixtureComGit('completa', 'trunk');
    // mesmo estado (detectado), outro valor: a prévia dizia clickup, hoje é arquivos (REQ-ONB-1)
    const velha = JSON.parse(JSON.stringify(detectar(fatosDe(raiz))));
    velha.find((i) => i.item === 'planejamento').valor = { ferramenta: 'clickup', mcp: 'claude.ai ClickUp' };
    const r = gravarCom(raiz, { ...FIXAS, _previa: velha }, { semPrevia: true });
    assert.deepEqual([r.ok, r.erro], [false, 'deteccao_mudou']);
    assert.match(r.motivo, /planejamento/);
    assert.equal(temCfg(raiz), false);
    // mesmo valor, outro estado (a prévia dizia ambiguo, hoje é detectado): também é mudança
    const viu = JSON.parse(JSON.stringify(detectar(fatosDe(raiz))));
    viu.find((i) => i.item === 'versionamento').estado = 'ambiguo';
    const e = gravarCom(raiz, { ...FIXAS, _previa: viu }, { semPrevia: true });
    assert.deepEqual([e.ok, e.erro], [false, 'deteccao_mudou']);
    assert.match(e.motivo, /versionamento/);
    // prévia ausente ou torta: falha fechado, distinta
    const sem = gravarCom(raiz, FIXAS, { semPrevia: true });
    assert.deepEqual([sem.ok, sem.erro], [false, 'previa_ausente']);
    const torta = gravarCom(raiz, { ...FIXAS, _previa: [1] }, { semPrevia: true });
    assert.deepEqual([torta.ok, torta.erro], [false, 'respostas_invalidas']);
    assert.equal(temCfg(raiz), false);
  });

  test('gravar-escreve-1-vez-por-arquivo', () => {
    // conta as escritas de verdade: 1 write do tmp + 1 rename para o destino (S: "1 escrita por arquivo, tmp + rename")
    const fs = require('node:fs');
    const { syncBuiltinESMExports } = require('node:module');
    const escritas = [];
    const renames = [];
    const w = fs.writeFileSync;
    const rn = fs.renameSync;
    const raiz = fixtureComGit('completa', 'trunk');
    const respostas = arquivoResp({ ...FIXAS, _previa: JSON.parse(JSON.stringify(itensDaPrevia(fatosDe(raiz)))) });
    fs.writeFileSync = (c, ...r) => { if (String(c).startsWith(raiz)) escritas.push(String(c)); return w(c, ...r); };
    fs.renameSync = (a, b) => { if (String(a).startsWith(raiz)) renames.push([String(a), String(b)]); return rn(a, b); };
    syncBuiltinESMExports();
    let r;
    try {
      r = gravar(raiz, respostas, { rodar: rodarCom(CLICKUP), hoje: HOJE, fuso: FUSO });
    } finally {
      fs.writeFileSync = w;
      fs.renameSync = rn;
      syncBuiltinESMExports();
    }
    assert.equal(r.ok, true);
    assert.equal(escritas.length, 1, `1 escrita, houve: ${escritas.join(' | ')}`);
    assert.equal(renames.length, 1);
    assert.equal(renames[0][1], join(raiz, 'harness.config.json'));
    assert.equal(escritas[0], renames[0][0], 'o rename promove o tmp escrito');
    assert.ok(!existsSync(renames[0][0]), 'tmp não sobra');
    assert.equal(cfgDe(raiz).entrega.politica, 'sob_demanda');
  });

  test('detectar-orquestracao-ignora-env-do-ambiente', () => {
    // GABARITO_PARALELISMO no shell do dono nunca vira o "valor da config" na prévia
    const cfg = '{"orquestracao":{"paralelismo":{"simultaneos":3,"teto":6}}}';
    const antes = process.env.GABARITO_PARALELISMO;
    process.env.GABARITO_PARALELISMO = '1';
    try {
      const o = itensDe(raizCom({ 'harness.config.json': cfg })).orquestracao;
      assert.deepEqual(o.valor, { simultaneos: 3, teto: 6 });
      assert.equal(capacidade.calcularSlots({ simultaneos: 3, teto: 6 }, {}).slots, 1, 'controle: o runtime com o env do ambiente daria 1');
    } finally {
      if (antes === undefined) delete process.env.GABARITO_PARALELISMO;
      else process.env.GABARITO_PARALELISMO = antes;
    }
  });

  test('gravar-config-corrompida-nao-escreve', () => {
    for (const ruim of ['{"entrega":', '[]', '"x"', '{"a":1}}']) {
      const raiz = comConfig(fixtureComGit('completa', 'trunk'), ruim);
      const antes = textoCfg(raiz);
      const r = gravarCom(raiz, FIXAS);
      assert.deepEqual([r.ok, r.erro], [false, 'config_invalida'], ruim);
      assert.match(r.motivo, /harness\.config\.json ilegível/);
      assert.equal(textoCfg(raiz), antes, 'byte a byte igual');
    }
  });

  test('gravar-acima-do-teto-nao-grava-base', () => {
    // monorepo (tipo_repo ambíguo), duas produções (ambientes ambíguo) e versionamento ambíguo (staging 3 × main 1): 3 fatos, 2 vagas
    const raiz = fixtureComGit('monorepo', 'main');
    criarBase(raiz, 'staging', 'main');
    mergear(raiz, 'main', '2025-06-10');
    for (const d of ['2025-06-05', '2025-06-12', '2025-06-20']) mergear(raiz, 'staging', d);
    comDuasProducoes(raiz); // depois do git: o checkout entre branches tiraria os arquivos soltos
    const it = itensLista(raiz, { claude: SEM_MCP });
    assert.deepEqual(it.map((i) => i.estado), ['ambiguo', 'ambiguo', 'detectado', 'ambiguo', 'detectado']);
    assert.deepEqual(idsDe(perguntas(it, null)), ['politica', 'autonomia', 'perfil', 'tipo_repo', 'ambientes']);
    const r = gravarCom(raiz, { ...FIXAS, tipo_repo: 'app', ambientes: 'production' }, { claude: SEM_MCP });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(r.naoDetectado, ['versionamento']);
    const cfg = cfgDe(raiz);
    assert.equal('base' in cfg.entrega, false, 'nem o default (staging) é gravado acima do teto');
    assert.equal('versionamento' in cfg, false);
    assert.equal(cfg.fluxo.ferramenta, 'arquivos');
  });

  test('gravar-versionamento-ambiguo-resposta-vira-base', () => {
    const raiz = repoCom({ 'package.json': '{"name":"x"}', '.github/workflows/d.yml': 'name: deploy-producao\non:\n  push:\n    branches: [main]\njobs:\n  d:\n    environment: producao\n' });
    criarBase(raiz, 'staging', 'main');
    mergear(raiz, 'main', '2025-06-10');
    for (const d of ['2025-06-05', '2025-06-12', '2025-06-20']) mergear(raiz, 'staging', d);
    const ps = perguntas(itensLista(raiz), null);
    assert.deepEqual(idsDe(ps), ['politica', 'autonomia', 'perfil', 'versionamento']);
    assert.deepEqual(ps[3].opcoes.map((o) => o.valor), ['staging', 'main'], 'ambíguo: candidatos, sem opção null');
    assert.equal(ps[3].default, 'staging');
    const r = gravarCom(raiz, { ...FIXAS, versionamento: 'main' });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(cfgDe(raiz).entrega.base, 'main');
    assert.equal(cfgDe(raiz).versionamento.resolvidoEm, HOJE);
    assert.deepEqual(r.naoDetectado, []);
  });

  test('gravar-nao-detectado-lista-vazia-explicita', () => {
    const raiz = repoVazio('main'); // sem CI: ambientes fica não detectado
    const a = gravarCom(raiz, { ...FIXAS }, { claude: SEM_MCP });
    assert.equal(a.ok, true, JSON.stringify(a));
    assert.deepEqual(cfgDe(raiz).onboarding.naoDetectado, ['ambientes']);
    mkdirSync(join(raiz, '.github', 'workflows'), { recursive: true });
    writeFileSync(join(raiz, '.github', 'workflows', 'a.yml'), 'name: a\non: push\njobs:\n  j:\n    environment: production\n'); // agora o CI aparece: tudo detectado
    const b = gravarCom(raiz, FIXAS);
    assert.equal(b.ok, true, JSON.stringify(b));
    assert.deepEqual(b.naoDetectado, []);
    assert.ok('naoDetectado' in cfgDe(raiz).onboarding, 'a chave existe');
    assert.deepEqual(cfgDe(raiz).onboarding.naoDetectado, [], 'a lista velha some');
  });

  test('branchpadrao-literal-resposta-so-base', () => {
    const raiz = comConfig(fixtureComGit('completa', 'trunk'), { versionamento: { branchPadrao: 'trunk' } });
    const it = itensLista(raiz);
    assert.equal(it[3].estado, 'nao_detectado');
    assert.equal(it[3].motivo, MOTIVO_BRANCHPADRAO);
    const ps = perguntas(it, existenteDe(raiz));
    assert.deepEqual(idsDe(ps), ['politica', 'autonomia', 'perfil', 'versionamento'], 'perguntado como não detectado');
    assert.deepEqual(ps[3].opcoes.map((o) => o.valor), ['trunk', null]);
    const r = gravarCom(raiz, { ...FIXAS, versionamento: 'trunk' });
    assert.equal(r.ok, true, JSON.stringify(r));
    const cfg = cfgDe(raiz);
    assert.equal(cfg.entrega.base, 'trunk', 'a resposta grava entrega.base');
    assert.equal('resolvidoEm' in cfg.versionamento, false, 'nunca versionamento.resolvidoEm');
    assert.equal(cfg.versionamento.branchPadrao, 'trunk', 'o branchPadrao do dono fica');
    assert.deepEqual(r.naoDetectado, ['versionamento'], 'o item segue não detectado');
    // resposta `null`: nada de base
    const raiz2 = comConfig(fixtureComGit('completa', 'trunk'), { versionamento: { branchPadrao: 'trunk' } });
    const r2 = gravarCom(raiz2, { ...FIXAS, versionamento: null });
    assert.equal(r2.ok, true);
    assert.equal('base' in cfgDe(raiz2).entrega, false);
    assert.deepEqual(r2.naoDetectado, ['versionamento']);
  });

  test('gravar-preserva-branchpadrao-regex', () => {
    const regex = '^feat/[a-z0-9]{9,11}-\\d+-.+$';
    const raiz = comConfig(fixtureComGit('completa', 'trunk'), { versionamento: { branchPadrao: regex, tiposComEscopoDePbi: ['feat'] } });
    const r = gravarCom(raiz, FIXAS);
    assert.equal(r.ok, true, JSON.stringify(r));
    const v = cfgDe(raiz).versionamento;
    assert.equal(v.branchPadrao, regex, 'a regex do dono não é reescrita');
    assert.deepEqual(v.tiposComEscopoDePbi, ['feat']);
    assert.equal(v.resolvidoEm, HOJE);
    assert.equal(cfgDe(raiz).entrega.base, 'trunk');
  });

  test('gravar-versionamento-sem-chave-morta', () => {
    const raiz = fixtureComGit('completa', 'trunk');
    const r = gravarCom(raiz, FIXAS);
    assert.equal(r.ok, true);
    assert.deepEqual(r.removidas, [], 'nenhuma chave morta enviada ao aplicar');
    assert.deepEqual(Object.keys(cfgDe(raiz).versionamento), ['resolvidoEm']);
    assert.ok(!r.diff.some((l) => l.includes('versionamento.modelo')));
  });

  test('gravar-ambientes-ambiguo-resposta-vira-fato-informativo', () => {
    const wf = (nome) => `name: deploy-${nome}\non:\n  push:\n    branches: [main]\njobs:\n  d:\n    environment: ${nome}\n`;
    const raiz = repoCom({ 'package.json': '{"name":"x"}', '.github/workflows/a.yml': wf('staging'), '.github/workflows/b.yml': wf('homolog') });
    const it = itensLista(raiz);
    assert.equal(it[1].estado, 'ambiguo');
    const ps = perguntas(it, null);
    const p = ps.find((q) => q.id === 'ambientes');
    assert.deepEqual(p.opcoes.map((o) => o.valor), ['staging', 'homolog']);
    assert.equal(p.default, 'staging');
    const r = gravarCom(raiz, { ...FIXAS, ambientes: 'homolog' });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(cfgDe(raiz).onboarding.fatos, { ambientes: { producao: 'homolog', outros: ['staging'] } });
    assert.ok(!r.naoDetectado.includes('ambientes'));
    assert.equal('ambientes' in (cfgDe(raiz).guarda ?? {}), false, 'a resposta de ambientes é só informativa: não vira guarda.ambientes');
  });

  const conectoresDe = (raiz, opts) => conectoresDePlanejamento(fatosDe(raiz, opts));

  test('trocar-planejamento', () => {
    // REQ-ONB-1: único caminho para uma ferramenta externa. ClickUp na conta + Linear no repo.
    const raiz = repoCom({ 'package.json': '{"name":"x"}', '.mcp.json': '{"mcpServers":{"linear":{"command":"x"}}}' });
    const it = itensLista(raiz);
    assert.equal(it[2].estado, 'detectado');
    assert.equal(perguntas(it, null).some((q) => q.id === 'planejamento'), false, 'sem trocar, nunca pergunta');
    const con = conectoresDe(raiz);
    assert.deepEqual(con.map((c) => [c.nome, c.ferramenta]), [['linear', 'linear'], ['claude.ai ClickUp', 'clickup']]);
    const p = perguntas(it, null, { trocar: 'planejamento', conectores: con }).find((q) => q.id === 'planejamento');
    assert.deepEqual(p.opcoes.map((o) => o.valor), ['arquivos', 'linear', 'claude.ai ClickUp'], 'no próprio repositório primeiro, depois os conectores');
    assert.match(p.opcoes[0].rotulo, /próprio repositório/);
    assert.equal(p.default, 'arquivos');
    const r = gravarCom(raiz, { ...FIXAS, planejamento: 'claude.ai ClickUp' }, { trocar: 'planejamento' });
    assert.equal(r.ok, true, JSON.stringify(r));
    const c1 = cfgDe(raiz);
    assert.deepEqual(c1.fluxo, { resolvidoEm: HOJE, ferramenta: 'clickup', mcp: 'claude.ai ClickUp' });
    assert.deepEqual(c1.onboarding.fatos.planejamento, { origem: 'dono' });
    // gravado vence: sem `trocar`, a detecção devolve o que o dono escolheu; com `trocar`, o default é a escolha gravada
    assert.equal(itensDe(raiz).planejamento.valor.ferramenta, 'clickup');
    const p2 = perguntas(itensLista(raiz), existenteDe(raiz), { trocar: 'planejamento', conectores: conectoresDe(raiz) }).find((q) => q.id === 'planejamento');
    assert.equal(p2.default, 'claude.ai ClickUp');
    // e voltar ao repositório grava mcp null (chave presente)
    const volta = gravarCom(raiz, { ...FIXAS, planejamento: 'arquivos' }, { trocar: 'planejamento' });
    assert.equal(volta.ok, true, JSON.stringify(volta));
    assert.deepEqual(cfgDe(raiz).fluxo, { resolvidoEm: HOJE, ferramenta: 'arquivos', mcp: null });
  });

  test('gravar-nao-adota-conector-com-ferramenta-gravada-sem-mcp', () => {
    // REQ-ONB-1: a 2.7.0 gravava `ferramenta` sem `mcp`; ClickUp na conta não completa a config no `gravar` sem --trocar
    for (const [nome, fluxo] of [['mcp ausente', { ferramenta: 'clickup' }], ['mcp null', { ferramenta: 'clickup', mcp: null }]]) {
      const raiz = comConfig(fixtureComGit('completa', 'trunk'), { fluxo });
      const r = gravarCom(raiz, FIXAS, { claude: CLICKUP });
      assert.equal(r.ok, true, `${nome}: ${JSON.stringify(r)}`);
      const f = cfgDe(raiz).fluxo;
      assert.equal(f.ferramenta, 'clickup', nome);
      assert.equal(f.mcp ?? null, null, `${nome}: o conector da conta foi adotado`);
      assert.equal(Object.hasOwn(f, 'mcp'), Object.hasOwn(fluxo, 'mcp'), `${nome}: a chave mcp mudou de presença`);
      assert.equal(cfgDe(raiz).onboarding?.fatos?.planejamento, undefined, `${nome}: sem trocar não há marca do dono`);
    }
  });

  test('trocar-arquivos-sempre-primeiro-mesmo-com-conector-gravado', () => {
    const raiz = comConfig(repoCom({ 'package.json': '{"name":"x"}' }), { fluxo: { ferramenta: 'clickup', mcp: 'claude.ai ClickUp' } });
    const p = perguntas(itensLista(raiz), existenteDe(raiz), { trocar: 'planejamento', conectores: conectoresDe(raiz) }).find((q) => q.id === 'planejamento');
    assert.deepEqual(p.opcoes.map((o) => o.valor), ['arquivos', 'claude.ai ClickUp'], 'no próprio repositório é a 1ª');
    assert.equal(p.default, 'claude.ai ClickUp', 'o default segue sendo o gravado');
  });

  test('trocar-ferramenta-gravada-sem-conector-pode-ser-mantida', () => {
    // ciclo: ferramenta gravada pela 2.7.0 (sem mcp), nenhum conector ⇒ aparece na lista ⇒ manter ⇒ origem dono ⇒ o AVISO do --atualizar para
    const INSTALAR = join(AQUI, '..', '..', 'scripts', 'instalar.sh');
    for (const [nome, fluxo] of [['sem mcp', { ferramenta: 'shortcut' }], ['mcp que sumiu', { ferramenta: 'shortcut', mcp: 'shortcut-mcp' }]]) {
      const raiz = comConfig(repoCom({ 'package.json': '{"name":"x"}' }), { fluxo });
      const ps = perguntas(itensLista(raiz, { claude: SEM_MCP }), existenteDe(raiz, { claude: SEM_MCP }), { trocar: 'planejamento', conectores: [] }).find((q) => q.id === 'planejamento');
      assert.deepEqual(ps.opcoes.map((o) => o.valor), ['arquivos', 'shortcut'], nome);
      assert.equal(ps.default, 'shortcut', nome);
      const aviso = () => spawnSync('bash', [INSTALAR, raiz, '--atualizar'], { encoding: 'utf8', env: { ...process.env, GABARITO_AVISO_UPDATE: '0' } }).stdout;
      assert.match(aviso(), /AVISO: o planejamento deste repositório/, `${nome}: antes, avisa`);
      const r = gravarCom(raiz, { ...FIXAS, planejamento: 'shortcut' }, { trocar: 'planejamento', claude: SEM_MCP });
      assert.equal(r.ok, true, `${nome}: ${JSON.stringify(r)}`);
      const c = cfgDe(raiz);
      assert.equal(c.fluxo.ferramenta, 'shortcut', nome);
      assert.equal(c.fluxo.mcp, fluxo.mcp, `${nome}: a ferramenta mantida não muda o mcp`);
      assert.deepEqual(c.onboarding.fatos.planejamento, { origem: 'dono' }, nome);
      assert.doesNotMatch(aviso(), /AVISO: o planejamento deste repositório/, `${nome}: depois, o AVISO para`);
      // e voltar a `arquivos` continua possível sem conector nenhum
      const volta = gravarCom(raiz, { ...FIXAS, planejamento: 'arquivos' }, { trocar: 'planejamento', claude: SEM_MCP });
      assert.equal(volta.ok, true, `${nome}: ${JSON.stringify(volta)}`);
      assert.deepEqual([cfgDe(raiz).fluxo.ferramenta, cfgDe(raiz).fluxo.mcp], ['arquivos', null], nome);
    }
    // sem ferramenta externa gravada e sem conector: uma opção só (a skill diz que fica no repositório)
    const limpo = repoCom({ 'package.json': '{"name":"x"}' });
    const p0 = perguntas(itensLista(limpo, { claude: SEM_MCP }), null, { trocar: 'planejamento', conectores: [] }).find((q) => q.id === 'planejamento');
    assert.deepEqual(p0.opcoes.map((o) => o.valor), ['arquivos']);
  });

  test('trocar-conector-sumiu-recusa', () => {
    const raiz = repoCom({ 'package.json': '{"name":"x"}' });
    // o dono viu o Notion na lista; no gravar ele não está mais conectado
    const r = gravarCom(raiz, { ...FIXAS, planejamento: 'claude.ai Notion' }, { trocar: 'planejamento', claude: CLICKUP });
    assert.deepEqual([r.ok, r.erro], [false, 'resposta_fora_das_opcoes']);
    assert.match(r.motivo, /planejamento/);
    assert.equal(temCfg(raiz), false, 'nada escrito');
    // sem `--trocar`, a resposta de planejamento não tem pergunta
    const sem = gravarCom(raiz, { ...FIXAS, planejamento: 'arquivos' });
    assert.equal(sem.erro, 'deteccao_mudou');
  });

  test('trocar-planejamento-cli', () => {
    const bin = novoDir('gm-onb-bin-');
    writeFileSync(join(bin, 'claude'), `#!/bin/sh\necho 'claude.ai ClickUp: https://x.test/mcp - ✔ Connected'\n`);
    chmodSync(join(bin, 'claude'), 0o755);
    const raiz = repoCom({ 'package.json': '{"name":"x"}' });
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
    const d = spawnSync(process.execPath, [CLI, 'detectar', '--trocar', 'planejamento', '--root', raiz, '--hoje', HOJE], { encoding: 'utf8', env });
    assert.equal(d.status, 0, d.stderr);
    const saida = JSON.parse(d.stdout);
    assert.deepEqual(saida.perguntas.map((q) => q.id), ['politica', 'autonomia', 'perfil', 'planejamento']);
    assert.deepEqual(saida.perguntas.at(-1).opcoes.map((o) => o.valor), ['arquivos', 'claude.ai ClickUp']);
    const resp = arquivoResp({ ...FIXAS, planejamento: 'claude.ai ClickUp', _previa: saida.itens });
    const g = spawnSync(process.execPath, [CLI, 'gravar', '--trocar', 'planejamento', '--respostas', resp, '--root', raiz, '--hoje', HOJE], { encoding: 'utf8', env });
    assert.equal(g.status, 0, g.stdout + g.stderr);
    assert.equal(cfgDe(raiz).fluxo.ferramenta, 'clickup');
    const ruim = spawnSync(process.execPath, [CLI, 'detectar', '--trocar', 'ambientes', '--root', raiz], { encoding: 'utf8', env });
    assert.equal(ruim.status, 1);
    assert.equal(JSON.parse(ruim.stdout).erro, 'trocar_invalido');
  });

  test('gravar-planejamento-da-config-sem-mcp-nao-grava-mcp-vazio', () => {
    const raiz = comConfig(fixtureComGit('completa', 'trunk'), { fluxo: { ferramenta: 'jira' } });
    const r = gravarCom(raiz, FIXAS, { claude: SEM_MCP });
    assert.equal(r.ok, true, JSON.stringify(r));
    const f = cfgDe(raiz).fluxo;
    assert.equal(f.ferramenta, 'jira');
    assert.equal('mcp' in f, false, 'sem servidor conhecido, nenhum fluxo.mcp (nem null)');
    assert.equal(f.resolvidoEm, HOJE);
  });

  test('gravar-escrita-falha-nao-vira-sucesso', { skip: process.getuid?.() === 0 ? 'root escreve em pasta read-only' : false }, () => {
    const raiz = fixtureComGit('completa', 'trunk');
    chmodSync(raiz, 0o555);
    try {
      const r = gravarCom(raiz, FIXAS);
      assert.deepEqual([r.ok, r.erro], [false, 'falha']);
      assert.ok(r.motivo.length > 0);
      assert.equal('diff' in r, false);
    } finally {
      chmodSync(raiz, 0o755);
    }
    assert.equal(temCfg(raiz), false, 'nada escrito');
    assert.deepEqual(readdirSync(raiz).filter((f) => f.includes('.tmp')), []);
  });

  test('gravar-orquestracao-defaults-nao-fixa', () => {
    // FX3 (GM-13): o default 2/4 continua não congelado, mas o gravar CALIBRA por núcleos (capacidade.calibrar) e carimba `calibradoEm`:
    // é o que faz o PAR-1 do doctor passar sem o usuário colar comando. 16 núcleos ⇒ 3/8; 4 núcleos ⇒ 1/2 (a conta é a de --sugerir).
    const antes = process.env.GABARITO_CAP_CORES;
    try {
      process.env.GABARITO_CAP_CORES = '16';
      const raiz = fixtureComGit('completa', 'trunk');
      const r = gravarCom(raiz, FIXAS);
      assert.equal(r.ok, true);
      const par = cfgDe(raiz).orquestracao.paralelismo;
      assert.deepEqual([par.simultaneos, par.teto, par.calibradoEm], [3, 8, HOJE]);
      assert.notDeepEqual([par.simultaneos, par.teto], [2, 4], 'não é o default 2/4 congelado');
      process.env.GABARITO_CAP_CORES = '4';
      const raiz4 = fixtureComGit('completa', 'trunk');
      assert.equal(gravarCom(raiz4, FIXAS).ok, true);
      assert.deepEqual([cfgDe(raiz4).orquestracao.paralelismo.simultaneos, cfgDe(raiz4).orquestracao.paralelismo.teto], [1, 2]);
      // com paralelismo do dono sem data, fica como está (nunca vira "calibrado" sem medição)
      const raiz2 = comConfig(fixtureComGit('completa', 'trunk'), { orquestracao: { paralelismo: { simultaneos: 3, teto: 6, modo: 'auto' } } });
      const r2 = gravarCom(raiz2, FIXAS);
      assert.equal(r2.ok, true);
      assert.deepEqual(cfgDe(raiz2).orquestracao.paralelismo, { simultaneos: 3, teto: 6, modo: 'auto' });
      // calibração em dia fica como está
      const emDia = comConfig(fixtureComGit('completa', 'trunk'), { orquestracao: { paralelismo: { simultaneos: 1, teto: 5, calibradoEm: '2025-01-01' } } });
      assert.equal(gravarCom(emDia, FIXAS).ok, true);
      assert.deepEqual(cfgDe(emDia).orquestracao.paralelismo, { simultaneos: 1, teto: 5, calibradoEm: '2025-01-01' });
      // FX3 r2 (MAJOR-1): vencida (181 d), futura e inválida do dono NUNCA são sobrescritas por um `gravar` comum (onboarding repetido, trocar perfil):
      // valores E `limites` ficam; só o doctor avisa. A sonda do revisor: 1/2 vencido + trocar perfil ⇒ 1/2 e limites intactos.
      const limites = { loadPorCoreMax: 0.8, memDisponivelMinMB: 8192, discoLivreMinGB: 20 };
      for (const cal of ['2024-12-31', '2099-01-01', 'ontem', '2026-02-30']) {
        const dono = comConfig(fixtureComGit('completa', 'trunk'), { orquestracao: { paralelismo: { simultaneos: 1, teto: 2, limites, calibradoEm: cal } } });
        assert.equal(gravarCom(dono, { ...FIXAS, perfil: 'economia' }).ok, true);
        assert.deepEqual(cfgDe(dono).orquestracao.paralelismo, { simultaneos: 1, teto: 2, limites, calibradoEm: cal }, `calibradoEm ${cal}: o gravar comum não toca no paralelismo do dono`);
        assert.equal(cfgDe(dono).orquestracao.perfil, 'economia', 'o perfil trocou');
      }
      // em dia mas teto < simultaneos também fica (o doctor avisa; só `trocar orquestracao` conserta)
      const inv = comConfig(fixtureComGit('completa', 'trunk'), { orquestracao: { paralelismo: { simultaneos: 5, teto: 4, calibradoEm: '2025-06-01' } } });
      assert.equal(gravarCom(inv, FIXAS).ok, true);
      assert.deepEqual(cfgDe(inv).orquestracao.paralelismo, { simultaneos: 5, teto: 4, calibradoEm: '2025-06-01' });
      // só um dos campos à mão (teto sem simultaneos, sem data): é do dono, `gravar` comum não toca (MINOR-4 R2)
      const soTeto = comConfig(fixtureComGit('completa', 'trunk'), { orquestracao: { paralelismo: { teto: 6 } } });
      assert.equal(gravarCom(soTeto, FIXAS).ok, true);
      assert.deepEqual(cfgDe(soTeto).orquestracao.paralelismo, { teto: 6 });
      // calibrado hoje e em dia: um `gravar` comum não refaz (R3)
      const hojeOk = comConfig(fixtureComGit('completa', 'trunk'), { orquestracao: { paralelismo: { simultaneos: 1, teto: 3, calibradoEm: HOJE } } });
      assert.equal(gravarCom(hojeOk, FIXAS).ok, true);
      assert.deepEqual(cfgDe(hojeOk).orquestracao.paralelismo, { simultaneos: 1, teto: 3, calibradoEm: HOJE });
      // só `arquivosDeContenda` (sem nenhum campo de calibração) conta como ausente: calibra e preserva a lista
      const so = comConfig(fixtureComGit('completa', 'trunk'), { orquestracao: { paralelismo: { arquivosDeContenda: ['x.lock'] } } });
      assert.equal(gravarCom(so, FIXAS).ok, true);
      assert.deepEqual([cfgDe(so).orquestracao.paralelismo.teto, cfgDe(so).orquestracao.paralelismo.calibradoEm, cfgDe(so).orquestracao.paralelismo.arquivosDeContenda], [2, HOJE, ['x.lock']]); // 4 núcleos ⇒ teto 2
      // núcleos reais sem GABARITO_CAP_CORES (MINOR-4 R1): a conta usa os do SO
      delete process.env.GABARITO_CAP_CORES;
      const real = fixtureComGit('completa', 'trunk');
      assert.equal(gravarCom(real, FIXAS).ok, true);
      const nuc = availableParallelism();
      assert.deepEqual([cfgDe(real).orquestracao.paralelismo.simultaneos, cfgDe(real).orquestracao.paralelismo.teto], [Math.min(3, Math.max(1, Math.floor(nuc / 4))), Math.min(8, Math.max(2, Math.floor(nuc / 2)))]);
    } finally {
      if (antes === undefined) delete process.env.GABARITO_CAP_CORES; else process.env.GABARITO_CAP_CORES = antes;
    }
  });

  test('trocar-orquestracao-recalibra-com-previa (FX3 r2)', () => {
    const antes = process.env.GABARITO_CAP_CORES;
    try {
      process.env.GABARITO_CAP_CORES = '16';
      const limites = { loadPorCoreMax: 0.8, memDisponivelMinMB: 8192, discoLivreMinGB: 20 };
      const estados = {
        vencido: { simultaneos: 1, teto: 2, limites, calibradoEm: '2024-12-31' },
        invalido: { simultaneos: 1, teto: 2, limites, calibradoEm: 'ontem' },
        futuro: { simultaneos: 1, teto: 2, limites, calibradoEm: '2099-01-01' },
        'teto<simultaneos': { simultaneos: 5, teto: 4, limites, calibradoEm: '2025-06-01' },
        'a mão': { simultaneos: 1, teto: 2, limites },
      };
      for (const [nome, par] of Object.entries(estados)) {
        const raiz = comConfig(fixtureComGit('completa', 'trunk'), { orquestracao: { paralelismo: { ...par, arquivosDeContenda: ['x.lock'] } } });
        // a prévia (CLI real) mostra antes ⇒ depois e não escreve
        const cli = spawnSync(process.execPath, [join(AQUI, '../scripts/onboarding.mjs'), 'detectar', '--recalibrar', '--root', raiz, '--hoje', HOJE], { encoding: 'utf8', env: { ...process.env, GABARITO_CAP_CORES: '16' } });
        const j = JSON.parse(cli.stdout);
        assert.deepEqual(j.recalibrar.antes, JSON.parse(JSON.stringify({ simultaneos: par.simultaneos, teto: par.teto, limites, calibradoEm: par.calibradoEm })), nome);
        assert.deepEqual([j.recalibrar.depois.simultaneos, j.recalibrar.depois.teto, j.recalibrar.depois.calibradoEm, j.recalibrar.cores], [3, 8, HOJE, 16]);
        assert.match(j.previa, /calibração do paralelismo:\n- recalibrar o paralelismo desta máquina \(16 núcleos\):/);
        assert.ok(j.previa.includes(`simultaneos ${par.simultaneos}, teto ${par.teto}, limites carga 0.8/memória 8192 MB/disco 20 GB ⇒ simultaneos 3, teto 8, limites carga 1.5/memória 2048 MB/disco 5 GB`), j.previa);
        assert.equal(cfgDe(raiz).orquestracao.paralelismo.simultaneos, par.simultaneos, 'a prévia não grava');
        // sem o ok (`_recalibrar`) nada muda; com ele, recalibra e mantém o resto do paralelismo
        assert.equal(gravarCom(raiz, FIXAS).ok, true);
        assert.deepEqual(cfgDe(raiz).orquestracao.paralelismo.limites, limites, `${nome}: sem confirmação, limites intactos`);
        assert.equal(gravarCom(raiz, FIXAS, { dryRun: true }).ok, true);
        assert.equal(gravarCom(raiz, { ...FIXAS, _recalibrar: true }).ok, true);
        const par2 = cfgDe(raiz).orquestracao.paralelismo;
        assert.deepEqual([par2.simultaneos, par2.teto, par2.calibradoEm, par2.limites, par2.arquivosDeContenda], [3, 8, HOJE, { loadPorCoreMax: 1.5, memDisponivelMinMB: 2048, discoLivreMinGB: 5 }, ['x.lock']], nome);
      }
      // `_recalibrar` só vale `true`
      const raiz = fixtureComGit('completa', 'trunk');
      for (const ruim of [false, 'sim', 1, null]) {
        const r = gravarCom(raiz, { ...FIXAS, _recalibrar: ruim });
        assert.equal(r.ok, false);
        assert.equal(r.erro, 'respostas_invalidas');
      }
      // onboarding de 1ª vez: a prévia já diz o que será gravado
      const nova = spawnSync(process.execPath, [join(AQUI, '../scripts/onboarding.mjs'), 'detectar', '--root', raiz, '--hoje', HOJE], { encoding: 'utf8', env: { ...process.env, GABARITO_CAP_CORES: '16' } });
      assert.match(JSON.parse(nova.stdout).previa, /o paralelismo será calibrado para esta máquina \(16 núcleos\): simultaneos 3, teto 8/);
      // com paralelismo do dono, o `detectar` comum não promete calibração
      const dono = comConfig(fixtureComGit('completa', 'trunk'), { orquestracao: { paralelismo: estados.vencido } });
      const c2 = spawnSync(process.execPath, [join(AQUI, '../scripts/onboarding.mjs'), 'detectar', '--root', dono, '--hoje', HOJE], { encoding: 'utf8' });
      assert.doesNotMatch(JSON.parse(c2.stdout).previa, /calibra/);
    } finally {
      if (antes === undefined) delete process.env.GABARITO_CAP_CORES; else process.env.GABARITO_CAP_CORES = antes;
    }
  });

  test('gravar-efetiva-quando-difere', () => {
    const raiz = fixtureComGit('completa', 'trunk');
    const a = gravarCom(raiz, { politica: 'continua', autonomia: 'espera', perfil: 'padrao' });
    assert.equal(a.ok, true, JSON.stringify(a));
    assert.equal(a.efetiva, 'sob_demanda');
    assert.equal(cfgDe(raiz).entrega.politica, 'continua', 'grava a escolhida');
    assert.equal(cfgDe(raiz).entrega.autonomia, false);
    // a efetiva vem da função do produto sobre o config gravado
    const ef = politicaEfetiva(lerConfigEntrega(cfgDe(raiz)));
    assert.equal(ef.politica, a.efetiva);
    const b = gravarCom(raiz, { politica: 'continua', autonomia: 'publica', perfil: 'padrao' });
    assert.equal('efetiva' in b, false, 'igual à escolhida: sem efetiva');
    const c = gravarCom(raiz, { politica: 'sob_demanda', autonomia: 'publica', perfil: 'padrao' });
    assert.equal('efetiva' in c, false);
    const d = gravarCom(raiz, { politica: 'janela', autonomia: 'espera', perfil: 'padrao' }, { dryRun: true });
    assert.equal(d.efetiva, 'sob_demanda', 'dry-run também diz a efetiva');
  });

  test('janela-padrao-valida', () => {
    const raiz = fixtureComGit('completa', 'trunk');
    const r = gravarCom(raiz, { politica: 'janela', autonomia: 'publica', perfil: 'padrao' });
    assert.equal(r.ok, true, JSON.stringify(r));
    const cfg = cfgDe(raiz);
    assert.deepEqual(cfg.entrega.janela, { dias: [1, 2, 3, 4, 5], inicio: '09:00', fim: '17:00', fuso: FUSO });
    assert.equal(cfg.entrega.autonomia, true);
    assert.equal(typeof cfg.entrega.autonomia, 'boolean');
    const lido = lerConfigEntrega(cfg);
    assert.deepEqual(lido.erros, []);
    assert.equal(lido.politica, 'janela');
    assert.deepEqual(lido.janela, cfg.entrega.janela);
    assert.equal(r.efetiva, undefined);
    // janela do dono não é trocada; política que não é janela não grava janela
    const dono = { dias: [6], inicio: '02:00', fim: '04:00', fuso: 'UTC' };
    const raiz2 = comConfig(fixtureComGit('completa', 'trunk'), { entrega: { janela: dono } });
    gravarCom(raiz2, { politica: 'janela', autonomia: 'publica', perfil: 'padrao' });
    assert.deepEqual(cfgDe(raiz2).entrega.janela, dono);
    const raiz3 = fixtureComGit('completa', 'trunk');
    gravarCom(raiz3, { politica: 'continua', autonomia: 'publica', perfil: 'padrao' });
    assert.equal('janela' in cfgDe(raiz3).entrega, false);
    // janela do dono inválida com política janela: troca pela padrão (senão a entrega cairia em sob_demanda)
    const raiz4 = comConfig(fixtureComGit('completa', 'trunk'), { entrega: { janela: { dias: [] } } });
    gravarCom(raiz4, { politica: 'janela', autonomia: 'publica', perfil: 'padrao' });
    assert.deepEqual(lerConfigEntrega(cfgDe(raiz4)).erros, []);
  });

  test('configDasRespostas-pura-nao-escreve-nem-muta', () => {
    const raiz = fixtureComGit('completa', 'trunk');
    const it = itensLista(raiz);
    const existente = { entrega: { politica: 'continua' }, fluxo: { idPadrao: 'x' } };
    const copia = structuredClone(existente);
    const r = configDasRespostas(it, FIXAS, existente, HOJE, { fuso: FUSO });
    assert.deepEqual(existente, copia, 'não muta o existente');
    assert.deepEqual(Object.keys(r.patches).sort(), ['entrega', 'fluxo', 'guarda', 'onboarding', 'orquestracao', 'sombra', 'versionamento']);
    assert.equal(r.perfil, undefined);
    assert.deepEqual(r.naoDetectado, []);
    assert.deepEqual(r.patches.onboarding, { resolvidoEm: HOJE, naoDetectado: [], fatos: { ambientes: { producao: 'production', outros: ['staging'] } } });
  });

  // ────────────────────────────────────────────────────────── GM-15 T14 (AUT-2 a): 1 pergunta de autonomia, 3 respostas, 4 chaves
  const QUATRO = (raiz) => {
    const c = cfgDe(raiz);
    return { entrega: c.entrega?.autonomia, guarda: c.guarda?.autonomia, julga_emendas: c.sombra?.julga_emendas, libera_teto: c.sombra?.libera_teto };
  };
  const ESPERADO = {
    espera: { entrega: false, guarda: 'nenhuma', julga_emendas: false, libera_teto: false },
    trabalha: { entrega: false, guarda: 'orquestrador', julga_emendas: true, libera_teto: true },
    publica: { entrega: true, guarda: 'orquestrador', julga_emendas: true, libera_teto: true },
  };

  test('onboarding-autonomia-uma-pergunta', () => {
    const raiz = fixtureComGit('completa', 'trunk');
    const ps = perguntas(itensLista(raiz), null);
    assert.equal(ps.filter((p) => /autonomia|guarda|sombra/i.test(p.id)).length, 1, 'um id só de autonomia; nada de pergunta separada da guarda');
    assert.deepEqual(idsDe(ps), ['politica', 'autonomia', 'perfil']);
    const a = ps[1];
    assert.deepEqual(a.opcoes.map((o) => o.valor), ['espera', 'trabalha', 'publica']);
    assert.equal(a.default, 'espera', 'o padrão é a mais contida');
    assert.equal(a.opcoes[0].valor, 'espera', 'Enter escolhe a mais contida');
    // cada resposta grava as 4 chaves, por valor, e só elas
    for (const r of ['espera', 'trabalha', 'publica']) {
      const alvo = fixtureComGit('completa', 'trunk');
      const out = gravarCom(alvo, { ...FIXAS, autonomia: r });
      assert.equal(out.ok, true, JSON.stringify(out));
      assert.deepEqual(QUATRO(alvo), ESPERADO[r], `resposta ${r}`);
    }
  });

  test('autonomia-resposta-1-nao-liga-nada-e-2-nao-liga-entrega', () => {
    // M14a: a resposta 1 ligando a Sombra ou a guarda; M14b: a resposta 2 ligando `entrega.autonomia`
    const um = fixtureComGit('completa', 'trunk');
    gravarCom(um, { ...FIXAS, autonomia: 'espera' });
    const c1 = cfgDe(um);
    assert.equal(c1.entrega.autonomia, false);
    assert.equal(c1.guarda.autonomia, 'nenhuma');
    assert.equal(c1.sombra.julga_emendas, false);
    assert.equal(c1.sombra.libera_teto, false);
    const dois = fixtureComGit('completa', 'trunk');
    gravarCom(dois, { ...FIXAS, autonomia: 'trabalha' });
    const c2 = cfgDe(dois);
    assert.equal(c2.entrega.autonomia, false, 'a resposta 2 espera o ok para publicar');
    assert.equal(c2.guarda.autonomia, 'orquestrador');
    assert.equal(c2.sombra.julga_emendas, true);
    assert.equal(c2.sombra.libera_teto, true);
  });

  test('trocar-autonomia-troca-as-quatro', () => {
    // "as-tres" da spec vira "as-quatro" (condição 4): trocar de 3 para 1, e de 1 para 2, move as 4 chaves juntas
    const raiz = fixtureComGit('completa', 'trunk');
    assert.equal(gravarCom(raiz, { ...FIXAS, autonomia: 'publica' }).ok, true);
    assert.deepEqual(QUATRO(raiz), ESPERADO.publica);
    // o "trocar" relê a config: o default da pergunta é a resposta gravada
    assert.equal(perguntas(itensLista(raiz), existenteDe(raiz))[1].default, 'publica');
    assert.equal(gravarCom(raiz, { ...FIXAS, autonomia: 'espera' }).ok, true);
    assert.deepEqual(QUATRO(raiz), ESPERADO.espera, 'as 4 rebaixam juntas');
    assert.equal(gravarCom(raiz, { ...FIXAS, autonomia: 'trabalha' }).ok, true);
    assert.deepEqual(QUATRO(raiz), ESPERADO.trabalha, 'as 4 sobem juntas');
    // chaves vizinhas da guarda e da Sombra que o dono tem ficam como estão
    const viz = comConfig(fixtureComGit('completa', 'trunk'), { guarda: { ambientes: { prod: { branches: ['main'] } } }, sombra: { outra: 7 } });
    gravarCom(viz, { ...FIXAS, autonomia: 'publica' });
    assert.deepEqual(cfgDe(viz).guarda.ambientes, { prod: { branches: ['main'] } });
    assert.equal(cfgDe(viz).sombra.outra, 7);
  });

  test('trocar-autonomia-config-mista-nao-promove', () => {
    // condição 5: config mista e legado E3 não ganham default; sem escolha, nada muda (nem promove, nem rebaixa)
    const mistas = [
      { entrega: { politica: 'continua' } }, // legado E3: subia sozinha
      { entrega: { autonomia: true } },
      { guarda: { autonomia: 'orquestrador' }, sombra: { julga_emendas: true } },
    ];
    for (const cfg of mistas) {
      const raiz = comConfig(fixtureComGit('completa', 'trunk'), cfg);
      const it = itensLista(raiz);
      const p = perguntas(it, existenteDe(raiz))[1];
      assert.equal(p.default, null, JSON.stringify(cfg));
      assert.equal(p.mista, true);
      // a prévia fala em "autonomia mista" e não escolhe por ele
      assert.match(previa(it, perguntas(it, existenteDe(raiz)), { fuso: FUSO }), /autonomia para publicar: autonomia mista/);
      // pura, sem resposta: as 4 chaves não entram no patch
      const pura = configDasRespostas(it, { politica: 'sob_demanda', perfil: 'padrao' }, existenteDe(raiz), HOJE, { fuso: FUSO });
      assert.equal('guarda' in pura.patches, false, 'não rebaixa/promove a guarda');
      assert.equal('sombra' in pura.patches, false, 'não rebaixa/promove a Sombra');
      assert.equal('autonomia' in pura.patches.entrega, false, 'não toca entrega.autonomia');
      // pelo `gravar`: sem escolha explícita (nula ou ausente) falha fechado e a config fica byte a byte igual
      const antes = readFileSync(join(raiz, 'harness.config.json'), 'utf8');
      for (const ruim of [{ ...FIXAS, autonomia: null }, { politica: 'sob_demanda', perfil: 'padrao' }]) {
        const r = gravarCom(raiz, ruim);
        assert.equal(r.ok, false, JSON.stringify(ruim));
        assert.equal(readFileSync(join(raiz, 'harness.config.json'), 'utf8'), antes, 'nada gravado sem escolha');
      }
      // com a escolha, grava as 4 chaves
      assert.equal(gravarCom(raiz, { ...FIXAS, autonomia: 'espera' }).ok, true);
      assert.deepEqual(QUATRO(raiz), ESPERADO.espera);
    }
    // config sã (as 4 chaves de uma resposta): default dela, sem marca de mista
    const sa = comConfig(fixtureComGit('completa', 'trunk'), { entrega: { autonomia: true }, ...PUBLICA_CFG });
    assert.equal(perguntas(itensLista(sa), existenteDe(sa))[1].default, 'publica');
    // ausente (sem config) x corrompido são coisas diferentes: corrompido não vira mista nem sucesso
    const quebrada = fixtureComGit('completa', 'trunk');
    writeFileSync(join(quebrada, 'harness.config.json'), '{ nao e json');
    const rq = gravarCom(quebrada, { ...FIXAS, autonomia: 'publica' });
    assert.deepEqual([rq.ok, rq.erro], [false, 'config_invalida']);
    assert.equal(readFileSync(join(quebrada, 'harness.config.json'), 'utf8'), '{ nao e json');
    assert.equal(perguntas(itensLista(quebrada), { erro: 'x' })[1].default, 'espera', 'ilegível: default do produto, sem herdar sim');
  });

  test('resposta-3-respeita-politica', () => {
    // condição 3: a resposta 3 libera a autonomia DENTRO da regra escolhida; não troca a política e não toca o config deste repo
    const raiz = fixtureComGit('completa', 'trunk');
    const a = gravarCom(raiz, { politica: 'sob_demanda', autonomia: 'publica', perfil: 'padrao' });
    assert.equal(a.ok, true);
    assert.equal(cfgDe(raiz).entrega.politica, 'sob_demanda', 'a política escolhida fica');
    assert.equal(politicaEfetiva(lerConfigEntrega(cfgDe(raiz))).politica, 'sob_demanda', 'publica + sob_demanda continua pedindo o ok para publicar');
    assert.equal('efetiva' in a, false);
    const b = gravarCom(raiz, { politica: 'continua', autonomia: 'publica', perfil: 'padrao' });
    assert.equal(cfgDe(raiz).entrega.politica, 'continua');
    assert.equal(politicaEfetiva(lerConfigEntrega(cfgDe(raiz))).politica, 'continua', 'só com a resposta 3 a política frouxa vale');
    assert.equal('efetiva' in b, false);
    // M14c: as respostas 1 e 2 NÃO liberam a política frouxa (autonomia de entrega desligada)
    for (const r of ['espera', 'trabalha']) {
      const x = fixtureComGit('completa', 'trunk');
      const out = gravarCom(x, { politica: 'continua', autonomia: r, perfil: 'padrao' });
      assert.equal(out.efetiva, 'sob_demanda', r);
    }
    // o rótulo mantém "dentro da regra escolhida" (a regra de operação não vira sinônimo de publicar sempre)
    const p3 = perguntas(itensLista(raiz), null)[1].opcoes.find((o) => o.valor === 'publica');
    assert.match(p3.rotulo, /dentro da regra escolhida/);
    // a prévia só cita "política efetiva" pelo que a resposta de verdade libera
    const it = itensLista(raiz);
    const pv = (aut) => previa(it, perguntas(it, { entrega: { politica: 'continua', autonomia: aut === 'publica' }, ...(aut === 'espera' ? {} : PUBLICA_CFG) }), { fuso: FUSO });
    assert.match(pv('trabalha'), /política efetiva: sob_demanda/);
    assert.doesNotMatch(pv('publica'), /política efetiva/);
  });

  test('teto-5-perguntas-e-ordem', () => {
    // a pergunta única não gasta pergunta a mais: o teto e a ordem seguem os da 2.1.0-alpha
    const raiz = fixtureComGit('monorepo', 'main');
    const ps = perguntas(itensLista(raiz, { claude: SEM_MCP }), null);
    assert.ok(ps.length <= MAX_PERGUNTAS);
    assert.deepEqual(idsDe(ps).slice(0, 3), ['politica', 'autonomia', 'perfil']);
    assert.equal(idsDe(ps).filter((i) => i === 'autonomia').length, 1);
    assert.equal(MAX_PERGUNTAS, 5);
  });
});

describe('gravar costura', () => {
  test('cli-gravar-atravessa-adaptador-real', () => {
    const bin = novoDir('gm-onb-bin-');
    writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho \'claude.ai ClickUp: https://x.test/mcp?t=SEGREDO - ✔ Connected\'\n');
    chmodSync(join(bin, 'claude'), 0o755);
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
    const raiz = fixtureComGit('completa', 'trunk');
    const det = spawnSync(process.execPath, [CLI, 'detectar', '--root', raiz, '--hoje', HOJE, '--fuso', FUSO], { encoding: 'utf8', env });
    assert.equal(det.status, 0, det.stderr);
    const saida = JSON.parse(det.stdout);
    assert.equal(saida.ok, true);
    assert.deepEqual(idsDe(saida.perguntas), ['politica', 'autonomia', 'perfil']);
    assert.ok(typeof saida.previa === 'string' && saida.previa.startsWith('detectei:'));
    assert.ok(!det.stdout.includes('SEGREDO'));
    const resp = arquivoResp({ ...FIXAS, _previa: saida.itens }); // a skill copia `itens` da saída de `detectar`
    const seco = spawnSync(process.execPath, [CLI, 'gravar', '--root', raiz, '--respostas', resp, '--hoje', HOJE, '--fuso', FUSO, '--dry-run'], { encoding: 'utf8', env });
    assert.equal(seco.status, 0, seco.stderr);
    assert.equal(JSON.parse(seco.stdout).ok, true);
    assert.equal(temCfg(raiz), false);
    const g = spawnSync(process.execPath, [CLI, 'gravar', '--root', raiz, '--respostas', resp, '--hoje', HOJE, '--fuso', FUSO], { encoding: 'utf8', env });
    assert.equal(g.status, 0, g.stderr);
    const out = JSON.parse(g.stdout);
    assert.equal(out.ok, true);
    assert.deepEqual(out.naoDetectado, []);
    assert.ok(out.diff.join('\n').includes('"base":"trunk"'));
    assert.equal(cfgDe(raiz).entrega.base, 'trunk');
    assert.ok(!g.stdout.includes('SEGREDO') && !textoCfg(raiz).includes('SEGREDO'));
    assert.deepEqual(readdirSync(raiz).filter((f) => f.includes('.tmp')), []);
    // erros: exit 1, JSON no stdout, nada escrito
    const raiz2 = fixtureComGit('completa', 'trunk');
    for (const [args, erro] of [[['--respostas', join(novoDir(), 'x.json')], 'respostas_ausentes'], [[], 'respostas_ausentes'], [['--respostas', arquivoResp('[1]')], 'respostas_invalidas'], [['--respostas', arquivoResp({ ...FIXAS, perfil: 'turbo', _previa: saida.itens })], 'resposta_fora_das_opcoes'], [['--respostas', arquivoResp(FIXAS)], 'previa_ausente']]) {
      const e = spawnSync(process.execPath, [CLI, 'gravar', '--root', raiz2, ...args, '--hoje', HOJE], { encoding: 'utf8', env });
      assert.equal(e.status, 1, erro);
      assert.deepEqual([JSON.parse(e.stdout).ok, JSON.parse(e.stdout).erro], [false, erro]);
    }
    assert.equal(temCfg(raiz2), false);
    const ruim = spawnSync(process.execPath, [CLI, 'gravar', '--root', raiz2, '--respostas', resp, '--hoje', 'ontem'], { encoding: 'utf8', env });
    assert.equal(ruim.status, 1);
    assert.equal(JSON.parse(ruim.stdout).ok, false);
    assert.equal(temCfg(raiz2), false);
  });
});

// ────────────────────────────────────────────────────────────── S6: os 3 repos reais, só leitura

/** Motivo de pular o golden S6 (ou `false`): repo ausente, ou HEAD diferente do sha em que o golden foi medido, ou árvore de trabalho suja. Exportada no teste para a prova de mutação. */
export function skipS6(raiz, shaGolden) {
  if (!existsSync(join(raiz, '.git'))) return `sem ${raiz}/.git (defina S6_REPOS_DIR)`;
  if (typeof shaGolden === 'string') {
    let head = '';
    try { head = execFileSync('git', ['-C', raiz, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return `sem HEAD legível em ${raiz}`; }
    if (head !== shaGolden) return `${raiz} está em ${head.slice(0, 8)}, o golden foi medido em ${shaGolden.slice(0, 8)}: remedir o golden`;
  }
  // O golden foi medido na árvore limpa: arquivo rastreado modificado ou não rastreado (não ignorado) muda a detecção.
  let sujo = '';
  try { sujo = execFileSync('git', ['-C', raiz, 'status', '--porcelain'], { encoding: 'utf8' }); } catch { return `sem status legível em ${raiz} (git status falhou)`; }
  const n = sujo.split('\n').filter(Boolean).length;
  return n === 0 ? false : `${raiz} tem ${n} mudança(s) fora do commit do golden (git status): golden só vale na árvore limpa`;
}

describe('s6', () => {
  const dirRepos = process.env.S6_REPOS_DIR ?? join(homedir(), 'projetos-true');
  const gabarito = JSON.parse(readFileSync(join(FIX, 's6-gabarito.json'), 'utf8'));
  for (const repo of [...new Set(gabarito.map((g) => g.repo))]) {
    const raiz = join(dirRepos, repo);
    // GM-15 T34 (r.6): o golden de um repo real vale para o sha em que foi medido; HEAD diferente ⇒ o teste pula com o motivo (repo evoluiu, golden a remedir).
    const shaGolden = gabarito.find((g) => g.repo === repo && typeof g.sha === 'string')?.sha;
    test(`s6-gabarito-zero-errado: ${repo}`, { skip: skipS6(raiz, shaGolden) }, () => {
      const itens = Object.fromEntries(detectar(coletarFatos(raiz, { rodar: rodarCom(CLICKUP), hoje: new Date().toISOString().slice(0, 10) })).map((i) => [i.item, i]));
      for (const g of gabarito.filter((x) => x.repo === repo)) {
        const i = itens[g.item];
        assert.equal(i.estado, g.estado, `${repo}/${g.item}: estado (${i.motivo ?? ''})`);
        if (g.estado === 'ambiguo') {
          assert.deepEqual(i.candidatos, g.valor, `${repo}/${g.item}: candidatos`);
          assert.equal(i.valor, g.valor[0], `${repo}/${g.item}: default`);
        } else if (g.estado === 'detectado') {
          assert.deepEqual(i.valor, g.valor, `${repo}/${g.item}: valor`);
        } else {
          assert.equal(i.valor, null, `${repo}/${g.item}: valor`);
        }
      }
    });
  }
  test('s6-golden-pula-com-motivo-se-o-sha-diverge', () => {
    const d = mkdtempSync(join(tmpdir(), 's6-sha '));
    G(d, ['init', '-q', '-b', 'main']);
    G(d, ['commit', '-q', '--allow-empty', '-m', 'a']);
    const head = G(d, ['rev-parse', 'HEAD']).trim();
    assert.equal(skipS6(d, head), false, 'mesmo sha: roda');
    assert.equal(skipS6(d, undefined), false, 'sem sha no golden: roda');
    assert.match(skipS6(d, 'b'.repeat(40)), /golden foi medido em bbbbbbbb/, 'sha diferente: pula com motivo');
    assert.match(skipS6(join(d, 'nao-existe'), head), /sem .*\.git/);
    assert.ok(gabarito.filter((g) => g.repo === 'true_force').every((g) => /^[0-9a-f]{40}$/.test(g.sha)), 'o golden do true_force traz o sha medido');
  });
  test('s6-golden-pula-com-motivo-se-a-arvore-esta-suja', () => {
    const d = mkdtempSync(join(tmpdir(), 's6-suja '));
    writeFileSync(join(d, '.gitignore'), 'ignorado.txt\n');
    writeFileSync(join(d, 'a.txt'), 'a\n');
    G(d, ['init', '-q', '-b', 'main']);
    G(d, ['add', '.']);
    G(d, ['commit', '-q', '-m', 'a']);
    const head = G(d, ['rev-parse', 'HEAD']).trim();
    assert.equal(skipS6(d, head), false, 'árvore limpa no sha: roda');
    assert.match(skipS6(d, 'b'.repeat(40)), /golden foi medido em bbbbbbbb/, 'sha diferente: motivo de sha');
    writeFileSync(join(d, 'ignorado.txt'), 'x\n');
    assert.equal(skipS6(d, head), false, 'só arquivo ignorado: roda');
    writeFileSync(join(d, 'a.txt'), 'mudou\n');
    assert.match(skipS6(d, head), /1 mudança\(s\) fora do commit do golden .*árvore limpa/, 'rastreado modificado: pula');
    G(d, ['checkout', '--', 'a.txt']);
    assert.equal(skipS6(d, head), false, 'voltou a limpo: roda');
    writeFileSync(join(d, 'novo.txt'), 'n\n');
    assert.match(skipS6(d, head), /1 mudança\(s\) fora do commit do golden/, 'não rastreado: pula');
  });
});

// ────────────────────────────────────────────────────────────── GM-21 T2: suítes de teste (REQ-MIG-2, DT5)

describe('suites (gates.suites)', () => {
  const PLACEHOLDER = 'echo "Error: no test specified" && exit 1';
  /** Fixture `completa` (tudo detectado) com o package.json trocado ANTES do commit. */
  const comPackage = (pkg, cfg) => {
    const d = novoDir();
    cpSync(join(FIX, 'completa'), d, { recursive: true });
    writeFileSync(join(d, 'package.json'), typeof pkg === 'string' ? pkg : JSON.stringify(pkg));
    if (cfg !== undefined) writeFileSync(join(d, 'harness.config.json'), JSON.stringify(cfg, null, 2));
    return montarRepo(d, 'trunk');
  };
  const pkgTeste = (test) => ({ name: 'app-completo', version: '1.0.0', scripts: { test } });
  const detectarCli = (raiz) => {
    const bin = novoDir('gm-onb-bin-');
    writeFileSync(join(bin, 'claude'), '#!/bin/sh\nprintf "No MCP servers configured.\\n"\n');
    chmodSync(join(bin, 'claude'), 0o755);
    const r = spawnSync(process.execPath, [CLI, 'detectar', '--root', raiz, '--hoje', HOJE, '--fuso', FUSO], { encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  // Valor literal esperado (nada de comparar com a mesma detecção): fixture `completa` sem script test pergunta só as 3 fixas (REQ-ONB-1: o planejamento não é pergunta), com ou sem script test.
  const IDS_ESPERADOS = ['politica', 'autonomia', 'perfil'];

  test('onboarding-detecta-suites: scripts.test ⇒ prévia, config gravada, nenhuma pergunta nova (CLI real)', () => {
    const raiz = comPackage(pkgTeste('vitest run'));
    assert.deepEqual(detectarSuites(fatosDe(raiz)).suites, [{ nome: 'unit', cmd: 'npm test' }]);
    assert.match(detectarSuites(fatosDe(raiz)).fonte, /^package\.json:\d+ \(scripts\.test\)$/);
    const s = detectarCli(raiz);
    assert.deepEqual(s.suites, [{ nome: 'unit', cmd: 'npm test' }]);
    assert.match(s.previa, /^- suítes de teste: npm test \(fonte: package\.json:\d+ \(scripts\.test\)\)$/m);
    assert.deepEqual(s.perguntas.map((p) => p.id), IDS_ESPERADOS, 'nenhuma pergunta nova');
    assert.deepEqual(detectar(fatosDe(raiz)).map((i) => i.item), ORDEM_ITENS, 'a detecção dos 5 itens não ganha item');
    assert.deepEqual(s.itens.map((i) => i.item), [...ORDEM_ITENS, 'suites'], 'a prévia (`itens`) leva a suíte detectada para o deteccao_mudou cobri-la');
    assert.deepEqual(s.itens.at(-1).valor, [{ nome: 'unit', cmd: 'npm test' }]);
    assert.deepEqual(detectarCli(comPackage(pkgTeste(PLACEHOLDER))).itens.map((i) => i.item), ORDEM_ITENS, 'sem suíte detectada, `itens` segue com os 5');
    // gravar: UMA escrita com as seções do onboarding e gates.suites juntas
    const seco = gravarCom(raiz, FIXAS, { dryRun: true });
    assert.equal(seco.ok, true, JSON.stringify(seco));
    assert.ok(seco.diff.includes('+ gates = {"suites":[{"nome":"unit","cmd":"npm test"}]}'), seco.diff.join('\n'));
    assert.equal(temCfg(raiz), false, 'dry-run não escreve');
    const r = gravarCom(raiz, FIXAS);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.ok(r.diff.includes('+ gates = {"suites":[{"nome":"unit","cmd":"npm test"}]}'));
    const cfg = cfgDe(raiz);
    assert.deepEqual(cfg.gates, { suites: [{ nome: 'unit', cmd: 'npm test' }] });
    assert.equal(cfg.fluxo.resolvidoEm, HOJE, 'as seções do onboarding seguem gravadas');
    assert.equal(cfg.onboarding.resolvidoEm, HOJE);
    assert.equal(readdirSync(raiz).filter((f) => f.includes('.tmp-')).length, 0, 'sem resíduo da escrita atômica');
  });

  test('onboarding-nao-sobrescreve-suites: gates.suites existente (inclusive lista vazia) e as outras chaves de gates ficam', () => {
    for (const suites of [[{ nome: 'meu', cmd: 'make teste' }], ['make teste'], []]) {
      const raiz = comPackage(pkgTeste('vitest run'), { gates: { suites, proibidos: ['x'] } });
      const f = fatosDe(raiz);
      assert.equal(detectarSuites(f), null, JSON.stringify(suites));
      assert.doesNotMatch(detectarCli(raiz).previa, /suítes de teste/);
      const r = gravarCom(raiz, FIXAS);
      assert.equal(r.ok, true, JSON.stringify(r));
      assert.equal(r.diff.some((l) => l.includes('gates')), false, 'o diff não toca gates');
      assert.deepEqual(cfgDe(raiz).gates, { suites, proibidos: ['x'] });
    }
    // `gates` que não é objeto: não é do onboarding trocar por um objeto (o dono escreveu outra coisa)
    for (const gates of ['x', null, 5, ['npm test']]) {
      const r0 = comPackage(pkgTeste('vitest run'), { gates });
      assert.equal(detectarSuites(fatosDe(r0)), null, JSON.stringify(gates));
      assert.equal(gravarCom(r0, FIXAS).ok, true);
      assert.deepEqual(cfgDe(r0).gates, gates);
    }
    // `gates` presente com outra chave e SEM suites: grava só suites e preserva a outra (merge, não troca de seção)
    const raiz = comPackage(pkgTeste('vitest run'), { gates: { proibidos: ['x'] } });
    assert.equal(gravarCom(raiz, FIXAS).ok, true);
    assert.deepEqual(cfgDe(raiz).gates, { proibidos: ['x'], suites: [{ nome: 'unit', cmd: 'npm test' }] });
  });

  test('onboarding-sem-script-test-nao-pergunta: sem scripts.test (ausente, vazio, não texto) nada é gravado, nada é perguntado', () => {
    const casos = [
      { name: 'a' },
      { name: 'a', scripts: {} },
      { name: 'a', scripts: { build: 'tsc' } },
      { name: 'a', scripts: { test: '' } },
      { name: 'a', scripts: { test: '   ' } },
      { name: 'a', scripts: { test: 5 } },
      { name: 'a', scripts: { test: null } },
      { name: 'a', scripts: 'texto' },
    ];
    for (const pkg of casos) {
      const raiz = comPackage(pkg);
      assert.equal(detectarSuites(fatosDe(raiz)), null, JSON.stringify(pkg));
      const s = detectarCli(raiz);
      assert.equal(s.suites, null);
      assert.doesNotMatch(s.previa, /suítes de teste/);
      assert.deepEqual(s.perguntas.map((p) => p.id), IDS_ESPERADOS, 'nenhuma pergunta nova');
      assert.equal(gravarCom(raiz, FIXAS).ok, true);
      assert.equal('gates' in cfgDe(raiz), false, JSON.stringify(pkg));
    }
    // package.json ausente ou ilegível: o mesmo (ausente ≠ erro, mas nunca inventa suíte)
    const sem = repoCom({ 'README.md': 'x' });
    assert.equal(detectarSuites(fatosDe(sem)), null);
    const torto = repoCom({ 'package.json': '{"scripts": ' });
    assert.equal(detectarSuites(fatosDe(torto)), null);
  });

  test('onboarding-placeholder-nao-grava: o `test` do npm init não vira suíte, em qualquer forma de escrever', () => {
    const formas = [PLACEHOLDER, "echo 'Error: no test specified' && exit 1", `  ${PLACEHOLDER}  `, 'echo Error: no test specified && exit 1', 'echo "Error: no test specified"&&exit 1', 'echo "Error: no test specified"; exit 1', 'echo "Error: no test specified" || exit 1', 'echo no test specified'];
    for (const t of formas) {
      const raiz = comPackage(pkgTeste(t));
      assert.equal(detectarSuites(fatosDe(raiz)), null, t);
      assert.doesNotMatch(detectarCli(raiz).previa, /suítes de teste/, t);
      assert.equal(gravarCom(raiz, FIXAS).ok, true);
      assert.equal('gates' in cfgDe(raiz), false, t);
    }
    // vizinho: teste de verdade que apenas menciona `echo` não é o placeholder
    assert.deepEqual(detectarSuites(fatosDe(comPackage(pkgTeste('echo ok && node --test')))).suites, [{ nome: 'unit', cmd: 'npm test' }]);
  });

  test('onboarding-previa-suites-deteccao-mudou: suítes entram na _previa; divergência da detecção falha fechado (nos dois sentidos)', () => {
    // prévia SEM suíte (placeholder); dono troca scripts.test; gravar não pode gravar o que ele nunca viu
    const raiz = comPackage(pkgTeste(PLACEHOLDER));
    const viu = JSON.parse(JSON.stringify(itensDaPrevia(fatosDe(raiz))));
    assert.equal(viu.some((i) => i.item === 'suites'), false, 'nada detectado: a prévia não mostrou suíte');
    writeFileSync(join(raiz, 'package.json'), JSON.stringify(pkgTeste('vitest run')));
    const r = gravarCom(raiz, FIXAS, { bruto: { ...FIXAS, _previa: viu } });
    assert.deepEqual([r.ok, r.erro], [false, 'deteccao_mudou']);
    assert.match(r.motivo, /suites/);
    assert.equal(temCfg(raiz), false, 'nada escrito');
    // inverso: prévia mostrou a suíte, o script sumiu antes do gravar
    const raiz2 = comPackage(pkgTeste('vitest run'));
    const viu2 = JSON.parse(JSON.stringify(itensDaPrevia(fatosDe(raiz2))));
    assert.equal(viu2.find((i) => i.item === 'suites').estado, 'detectado');
    writeFileSync(join(raiz2, 'package.json'), JSON.stringify({ name: 'app-completo', version: '1.0.0' }));
    const r2 = gravarCom(raiz2, FIXAS, { bruto: { ...FIXAS, _previa: viu2 } });
    assert.deepEqual([r2.ok, r2.erro], [false, 'deteccao_mudou']);
    assert.match(r2.motivo, /suites/);
    // sem divergência: grava
    assert.equal(gravarCom(comPackage(pkgTeste('vitest run')), FIXAS).ok, true);
  });

  test('onboarding-suites-passa-no-conferir: o que o onboarding GRAVA em gates.suites passa no conferirExecutavel (P9); lista vazia derruba', () => {
    const raiz = comPackage(pkgTeste('vitest run'));
    assert.equal(gravarCom(raiz, FIXAS).ok, true);
    const cfg = cfgDe(raiz);
    const plano = { entrega: 'GM-1', tasks: [{ id: 'T1', deps: [], arquivos: ['src/a.txt'] }] };
    const conf = (c) => conferirExecutavel({ raiz, plano, eventos: [], cfg: c });
    const r = conf(cfg);
    assert.deepEqual(r.problemas, []);
    assert.equal(r.ok, true);
    // o gravado é exatamente o que o doctor conta como declarado e o gate normaliza
    assert.deepEqual(cfg.gates.suites, [{ nome: 'unit', cmd: 'npm test' }]);
    // controle: a mesma config sem a suíte gravada é recusada pelo conferir
    for (const suites of [[], undefined, [{ nome: 'x' }]]) {
      const sem = conf({ ...cfg, gates: { ...cfg.gates, suites } });
      assert.equal(sem.ok, false, JSON.stringify(suites));
    }
  });

  test('onboarding-suites-config-corrompida: config ilegível não vira gates.suites (a falha segue a de hoje)', () => {
    const raiz = comPackage(pkgTeste('vitest run'));
    writeFileSync(join(raiz, 'harness.config.json'), '{"gates": ');
    assert.equal(detectarSuites(fatosDe(raiz)), null);
    const r = gravarCom(raiz, FIXAS);
    assert.deepEqual([r.ok, r.erro], [false, 'config_invalida']);
    assert.equal(textoCfg(raiz), '{"gates": ', 'bytes intactos');
  });
});
