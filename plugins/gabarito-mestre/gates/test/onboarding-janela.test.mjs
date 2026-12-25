/**
 * GM-34 T3 (REQ-TOK-1): `onboarding.mjs janela --root <d> [--sim]`. Grava as duas chaves que só valem juntas:
 * `autoCompactWindow: 1000000` em `.claude/settings.json` e `contexto.max_tokens: 500000` em `harness.config.json`.
 * Tudo em mkdtemp, com HOME, CLAUDE_CONFIG_DIR e git isolados: nenhum teste lê nem escreve o settings de quem roda.
 * Mutações: test/mutacoes/gm34-t3.json (T3a a T3e, T3h).
 */
import { test, describe, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, chmodSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import { lerConfigOrigin } from '../lib/config.mjs';
import { linhaDaJanela } from '../scripts/cartao-sessao.mjs';
import { CONTEXTO_PADRAO, lerContextoDeOrigin, limiteDoContexto } from '../dist/limite-contexto.js';
import { coletarFatos, itensDaPrevia, gravar, rodarReal } from '../scripts/onboarding.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));
const CLI = join(AQUI, '..', 'scripts', 'onboarding.mjs');
const FIX = join(AQUI, 'fixtures', 'onboarding');
const limpar = [];
after(() => { for (const d of limpar) rmSync(d, { recursive: true, force: true }); });
const novoDir = (prefixo = 'gm-jan-') => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), prefixo)));
  limpar.push(d);
  return d;
};

const HOME_FALSO = novoDir('gm-jan-home-');
mkdirSync(join(HOME_FALSO, '.claude'), { recursive: true });
const SENTINELA_USUARIO = JSON.stringify({ modelSettings: { 'claude-opus-5-6': { autoCompactWindow: 400000 } } });
writeFileSync(join(HOME_FALSO, '.claude', 'settings.json'), SENTINELA_USUARIO);
const ENV = { ...process.env, HOME: HOME_FALSO, CLAUDE_CONFIG_DIR: join(HOME_FALSO, '.claude'), XDG_CONFIG_HOME: join(HOME_FALSO, 'xdg'), GIT_CONFIG_GLOBAL: join(HOME_FALSO, 'gitconfig-vazio'), GIT_CONFIG_NOSYSTEM: '1' };
before(() => writeFileSync(ENV.GIT_CONFIG_GLOBAL, ''));

const G = (dir, args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8', env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
const SETTINGS = '.claude/settings.json';
const LOCAL = '.claude/settings.local.json';
const CONFIG = 'harness.config.json';

/** Repo git novo; `arquivos` = {caminho: texto|objeto}. */
function repo(arquivos = {}) {
  const d = join(novoDir(), 'projeto');
  mkdirSync(d, { recursive: true });
  G(d, ['init', '-q', '-b', 'main']);
  for (const [c, t] of Object.entries(arquivos)) {
    mkdirSync(dirname(join(d, c)), { recursive: true });
    writeFileSync(join(d, c), typeof t === 'string' ? t : `${JSON.stringify(t, null, 2)}\n`);
  }
  return d;
}
const lerObj = (raiz, rel) => JSON.parse(readFileSync(join(raiz, rel), 'utf8'));
const CFG_BASE = { fluxo: { ferramenta: 'arquivos' }, contexto: { folga_min: 40000 } };

const cli = (raiz, ...extra) => spawnSync(process.execPath, [CLI, 'janela', '--root', raiz, ...extra], { encoding: 'utf8', env: ENV });
const prever = (raiz) => JSON.parse(cli(raiz).stdout);
const gravarJanela = (raiz) => JSON.parse(cli(raiz, '--sim').stdout);

/** Árvore inteira (caminho → conteúdo), sem `.git`: prova "nenhum byte muda". */
function arvore(raiz, rel = '') {
  const saida = {};
  for (const e of readdirSync(join(raiz, rel), { withFileTypes: true })) {
    if (e.name === '.git') continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) { saida[`${r}/`] = null; Object.assign(saida, arvore(raiz, r)); } else saida[r] = readFileSync(join(raiz, r)).toString('base64');
  }
  return saida;
}

describe('janela de 1M', () => {
  test('janela-so-le-sem-sim: a prévia diz os 2 arquivos, as 2 chaves, os valores e que só valem juntas; nenhum byte muda', () => {
    const raiz = repo({ [CONFIG]: CFG_BASE, [SETTINGS]: { permissions: { deny: ['x'] } } });
    const antes = arvore(raiz);
    const r = cli(raiz);
    assert.equal(r.status, 0, r.stderr);
    const j = JSON.parse(r.stdout);
    assert.equal(j.ok, true);
    assert.equal(j.oferecer, true);
    for (const t of [SETTINGS, CONFIG, 'autoCompactWindow', '1000000', 'contexto.max_tokens', '500000']) assert.ok(j.texto.includes(t), `a prévia cita ${t}: ${j.texto}`);
    assert.match(j.texto, /só valem juntas/);
    assert.deepEqual(arvore(raiz), antes, 'sem --sim nenhum byte muda');
    // sem settings nem config: também só lê
    const vazio = repo();
    const antesVazio = arvore(vazio);
    assert.equal(prever(vazio).oferecer, true);
    assert.deepEqual(arvore(vazio), antesVazio);
  });

  test('janela-grava-as-duas: com --sim grava as 2, mantém o resto e a ordem; na 2ª vez nada muda', () => {
    const raiz = repo({ [CONFIG]: CFG_BASE, [SETTINGS]: '{\n\t"permissions": { "deny": ["x"] },\n\t"model": "opus"\n}\n' });
    const j = gravarJanela(raiz);
    assert.equal(j.ok, true, JSON.stringify(j));
    const s = lerObj(raiz, SETTINGS);
    assert.deepEqual(Object.keys(s), ['permissions', 'model', 'autoCompactWindow'], 'o resto e a ordem ficam; a chave nova entra no fim');
    assert.equal(s.autoCompactWindow, 1000000);
    assert.deepEqual(s.permissions, { deny: ['x'] });
    assert.match(readFileSync(join(raiz, SETTINGS), 'utf8'), /^\{\n\t"permissions"/, 'a indentação do arquivo fica');
    const c = lerObj(raiz, CONFIG);
    assert.equal(c.contexto.max_tokens, 500000);
    assert.equal(c.contexto.folga_min, 40000, 'o resto da config fica');
    assert.equal(c.fluxo.ferramenta, 'arquivos');
    const depois = arvore(raiz);
    const j2 = gravarJanela(raiz);
    assert.equal(j2.ok, true);
    assert.deepEqual(arvore(raiz), depois, 'na 2ª vez nada muda');
    // settings ausente: criado só com a janela
    const novo = repo({ [CONFIG]: CFG_BASE });
    assert.equal(gravarJanela(novo).ok, true);
    assert.deepEqual(lerObj(novo, SETTINGS), { autoCompactWindow: 1000000 });
    assert.equal(lerObj(novo, CONFIG).contexto.max_tokens, 500000);
  });

  test('janela-ordem-segura: o settings é gravado primeiro; se ele recusa ou é ignorado pelo git, max_tokens não é gravado e a saída diz o motivo', () => {
    const casos = {
      symlink: () => {
        const raiz = repo({ [CONFIG]: CFG_BASE, 'real.json': {} });
        mkdirSync(join(raiz, '.claude'));
        symlinkSync(join(raiz, 'real.json'), join(raiz, SETTINGS));
        return raiz;
      },
      comentario: () => repo({ [CONFIG]: CFG_BASE, [SETTINGS]: '{\n // oi\n "a": 1\n}\n' }),
      'não objeto': () => repo({ [CONFIG]: CFG_BASE, [SETTINGS]: '[1,2]\n' }),
      'sem escrita': () => {
        const raiz = repo({ [CONFIG]: CFG_BASE, [SETTINGS]: { a: 1 } });
        chmodSync(join(raiz, SETTINGS), 0o444);
        return raiz;
      },
      'ignorado pelo git': () => repo({ [CONFIG]: CFG_BASE, '.gitignore': '.claude/\n', [SETTINGS]: { a: 1 } }),
    };
    for (const [nome, montar] of Object.entries(casos)) {
      if (nome === 'sem escrita' && typeof process.getuid === 'function' && process.getuid() === 0) continue;
      const raiz = montar();
      const antesConfig = readFileSync(join(raiz, CONFIG), 'utf8');
      const j = gravarJanela(raiz);
      assert.equal(j.ok, true, `${nome}: ${JSON.stringify(j)}`);
      assert.equal(readFileSync(join(raiz, CONFIG), 'utf8'), antesConfig, `${nome}: max_tokens não é gravado`);
      assert.equal(j.config.acao, 'nao_gravado', nome);
      assert.ok(typeof j.config.motivo === 'string' && j.config.motivo.length > 10, `${nome}: a saída diz o motivo`);
      if (nome === 'ignorado pelo git') {
        assert.match(j.config.motivo, /é ignorado pelo git: a janela de 1 milhão não iria para o repositório/);
        assert.doesNotMatch(j.config.motivo, /não consegui conferir/, 'ignorado é um achado, não uma falha de leitura');
        assert.equal(lerObj(raiz, SETTINGS).autoCompactWindow, 1000000, 'a janela entra: o arquivo é local, mas não vale sozinha a 500 mil');
      } else {
        assert.equal(j.settings.acao, 'recusado', nome);
      }
    }
  });

  test('janela-valor-existente-fica: max_tokens já gravado não muda; autoCompactWindow menor não muda e max_tokens não entra; a saída diz o que resulta', () => {
    const a = repo({ [CONFIG]: { contexto: { max_tokens: 300000 } } });
    const ja = gravarJanela(a);
    assert.equal(lerObj(a, CONFIG).contexto.max_tokens, 300000, 'max_tokens existente fica');
    assert.equal(lerObj(a, SETTINGS).autoCompactWindow, 1000000, 'só entra a janela');
    assert.equal(ja.config.acao, 'ja_existia');
    assert.equal(ja.limpaEm, 300000);
    assert.match(ja.frase, /300 mil/);

    const b = repo({ [CONFIG]: CFG_BASE, [SETTINGS]: { autoCompactWindow: 400000 } });
    const jb = gravarJanela(b);
    assert.equal(lerObj(b, SETTINGS).autoCompactWindow, 400000, 'a janela menor não muda');
    assert.equal(lerObj(b, CONFIG).contexto.max_tokens, undefined, 'max_tokens não entra');
    assert.equal(jb.config.acao, 'nao_gravado');
    assert.equal(jb.limpaEm, 200000);
    assert.match(jb.frase, /200 mil/);
    assert.match(jb.frase, /400 mil|400\.000/);

    // janela menor + max_tokens já gravado: limpa no max_tokens, e a saída diz
    const c = repo({ [CONFIG]: { contexto: { max_tokens: 150000 } }, [SETTINGS]: { autoCompactWindow: 400000 } });
    assert.equal(gravarJanela(c).limpaEm, 150000);
    // janela já em 1000000 e max_tokens ausente: entra só o max_tokens
    const d = repo({ [CONFIG]: CFG_BASE, [SETTINGS]: { autoCompactWindow: 1000000 } });
    const jd = gravarJanela(d);
    assert.equal(jd.settings.acao, 'igual');
    assert.equal(lerObj(d, CONFIG).contexto.max_tokens, 500000);
  });

  test('janela-model-settings-segura: modelSettings do projeto abaixo de 1M ou auto em modelo de 1M segura: max_tokens não entra e a saída diz modelo, arquivo e porquê', () => {
    const casos = [
      [{ [SETTINGS]: { modelSettings: { 'claude-opus-5-6': { autoCompactWindow: 400000 } } } }, 'claude-opus-5-6', SETTINGS],
      [{ [SETTINGS]: { autoCompactWindow: 1000000, modelSettings: { 'claude-opus-5-6': { autoCompactWindow: 'auto' } } } }, 'claude-opus-5-6', SETTINGS],
      [{ [LOCAL]: { modelSettings: { 'sonnet[1m]': { autoCompactWindow: 400000 } } } }, 'sonnet[1m]', LOCAL],
      [{ [LOCAL]: { autoCompactWindow: 400000 } }, null, LOCAL],
    ];
    for (const [arquivos, modelo, arquivo] of casos) {
      const raiz = repo({ [CONFIG]: CFG_BASE, ...arquivos });
      const j = gravarJanela(raiz);
      assert.equal(j.ok, true, JSON.stringify(j));
      assert.equal(lerObj(raiz, CONFIG).contexto.max_tokens, undefined, `${arquivo}: max_tokens não entra`);
      assert.equal(j.config.acao, 'nao_gravado');
      assert.ok(j.config.motivo.includes(arquivo), `o motivo cita o arquivo ${arquivo}: ${j.config.motivo}`);
      if (modelo !== null) assert.ok(j.config.motivo.includes(modelo), `o motivo cita o modelo ${modelo}: ${j.config.motivo}`);
      for (const [rel, antes] of Object.entries(arquivos)) {
        const depois = lerObj(raiz, rel);
        for (const [k, v] of Object.entries(antes)) if (k !== 'autoCompactWindow' || rel !== SETTINGS) assert.deepEqual(depois[k], v, `${rel}.${k} não é trocado`);
      }
    }
    // modelo que não tem 1M (haiku, Sonnet 4.6 sem [1m]) não segura nada
    const raiz = repo({ [CONFIG]: CFG_BASE, [SETTINGS]: { modelSettings: { 'claude-haiku-4-5': { autoCompactWindow: 100000 }, 'claude-sonnet-4-6': { autoCompactWindow: 'auto' } } } });
    assert.equal(gravarJanela(raiz).config.acao, 'gravado');
    assert.equal(lerObj(raiz, CONFIG).contexto.max_tokens, 500000);
    // settings.local.json ilegível: não dá para saber, então max_tokens não entra
    const ilegivel = repo({ [CONFIG]: CFG_BASE, [LOCAL]: '{ nao é json' });
    const ji = gravarJanela(ilegivel);
    assert.equal(ji.config.acao, 'nao_gravado');
    assert.ok(ji.config.motivo.includes(LOCAL));
  });

  test('janela-manda-commitar-as-duas: o --sim traz o git add pronto com os 2 arquivos juntos e diz que uma sem a outra não vale', () => {
    const raiz = repo({ [CONFIG]: CFG_BASE });
    const j = gravarJanela(raiz);
    assert.equal(j.gitAdd, `git add ${SETTINGS} ${CONFIG}`);
    assert.match(j.frase, /uma sem a outra não vale/);
    assert.match(j.frase, /mesmo commit/);
    // siga a saída até o fim: o comando que ela manda rodar roda, e deixa os 2 arquivos juntos no índice
    G(raiz, ['add', ...j.gitAdd.split(' ').slice(2)]);
    assert.deepEqual(G(raiz, ['diff', '--cached', '--name-only']).trim().split('\n').sort(), [SETTINGS, CONFIG]);
  });

  test('janela-limpa-em-50-por-cento: com as 2 chaves em origin/HEAD, a leitura real dá 500 mil em 1M e 100 mil em 200 mil, como na 2.8.2', () => {
    const raiz = repo({ [CONFIG]: CFG_BASE });
    G(raiz, ['add', '-A']);
    G(raiz, ['commit', '-q', '-m', 'init']);
    assert.equal(gravarJanela(raiz).ok, true);
    G(raiz, ['add', '-A']);
    G(raiz, ['commit', '-q', '-m', 'janela']);
    const bare = novoDir('gm-jan-bare-');
    G(bare, ['init', '-q', '--bare', '-b', 'main']);
    G(raiz, ['remote', 'add', 'origin', bare]);
    G(raiz, ['push', '-q', 'origin', 'main']);
    G(raiz, ['remote', 'set-head', 'origin', 'main']);
    const { config } = lerContextoDeOrigin(lerConfigOrigin(raiz));
    assert.equal(config.max_tokens, 500000);
    assert.equal(lerObj(raiz, SETTINGS).autoCompactWindow, 1000000);
    const L = (janela, base = null) => ({ tokens: 10000, janela, percent: null, base });
    assert.equal(limiteDoContexto(L(1_000_000), 50, config).tokens, 500000);
    assert.equal(limiteDoContexto(L(1_000_000), 65, config).tokens, 500000, 'com GABARITO_POUSO_X 65 segue 500 mil em 1M');
    assert.equal(limiteDoContexto(L(200_000), 50, config).tokens, 100000);
    assert.equal(limiteDoContexto(L(200_000, 107_000), 50, config).tokens, 150000, 'janela de 200 mil não muda: 150 mil com base de 107 mil');
    // o padrão do código segue em 200 mil
    assert.equal(lerContextoDeOrigin(null).config.max_tokens, 200000);
  });

  test('gravar-nao-escreve-a-janela: gravar comum, com --trocar planejamento e com _recalibrar não tocam as 2 chaves', () => {
    const montar = () => {
      const d = novoDir();
      mkdirSync(join(FIX, 'completa'), { recursive: true });
      execFileSync('cp', ['-R', `${join(FIX, 'completa')}/.`, d]);
      G(d, ['init', '-q', '-b', 'trunk']);
      G(d, ['add', '-A']);
      G(d, ['commit', '-q', '--allow-empty', '-m', 'init']);
      const bare = novoDir('gm-jan-bare-');
      G(bare, ['init', '-q', '--bare', '-b', 'trunk']);
      G(d, ['remote', 'add', 'origin', bare]);
      G(d, ['push', '-q', 'origin', 'trunk']);
      G(d, ['remote', 'set-head', 'origin', 'trunk']);
      return d;
    };
    const raiz = montar();
    const rodar = (cmd, args, o) => (cmd === 'claude' ? { rc: 0, stdout: '', stderr: '', motivo: null } : rodarReal(cmd, args, o));
    const resp = (extra) => {
      const itens = JSON.parse(JSON.stringify(itensDaPrevia(coletarFatos(raiz, { rodar, hoje: '2025-06-30' }))));
      const f = join(novoDir('gm-jan-resp-'), 'r.json');
      writeFileSync(f, JSON.stringify({ politica: 'sob_demanda', autonomia: 'espera', perfil: 'padrao', _previa: itens, ...extra }));
      return f;
    };
    for (const [nome, extra, trocar] of [['comum', {}, undefined], ['trocar planejamento', { planejamento: 'arquivos' }, 'planejamento'], ['recalibrar', { _recalibrar: true }, undefined]]) {
      const r = gravar(raiz, resp(extra), { rodar, hoje: '2025-06-30', fuso: 'UTC', trocar });
      assert.equal(r.ok, true, `${nome}: ${JSON.stringify(r)}`);
      assert.equal(existsSync(join(raiz, SETTINGS)), false, `${nome}: não cria o settings do projeto`);
      assert.equal(lerObj(raiz, CONFIG).contexto?.max_tokens, undefined, `${nome}: não grava max_tokens`);
    }
  });

  test('adocao-explica-o-par-e-o-limite: o padrão do código segue em 200 mil e adocao.md diz o par e que CLAUDE_CODE_AUTO_COMPACT_WINDOW vence o settings', () => {
    assert.equal(CONTEXTO_PADRAO.max_tokens, 200000);
    const adocao = readFileSync(join(AQUI, '..', '..', 'reference', 'adocao.md'), 'utf8');
    for (const t of ['autoCompactWindow: 1000000', 'contexto.max_tokens: 500000', 'só valem juntas', 'CLAUDE_CODE_AUTO_COMPACT_WINDOW', 'vence o settings', 'janela --sim'.replace('janela --sim', 'onboarding.mjs janela')]) assert.ok(adocao.includes(t), `adocao.md diz: ${t}`);
  });

  test('settings-do-usuario-intacto: nenhum comando lê nem escreve o settings do usuário', () => {
    assert.equal(readFileSync(join(HOME_FALSO, '.claude', 'settings.json'), 'utf8'), SENTINELA_USUARIO);
  });
});

// ───────────────────────────────────────────── a tabela: os 4 leitores respondem a mesma coisa (GM-34 T3, correção r1)
// Prévia, `--sim`, cartão e git add leem a MESMA resposta (`estadoDaJanela`). Cada linha diz o que cada leitor deve dizer; as invariantes valem em todas,
// contra um oráculo escrito aqui, que lê os arquivos por conta própria:
//   I1 nenhum caso grava max_tokens sem a janela valer para quem clona (settings.json do projeto sozinho, nada segurando, não ignorado pelo git);
//   I2 nenhuma saída promete "limpa em 500 mil" onde a janela não alcança;
//   I3 o cartão só manda rodar --atualizar quando o comando gravaria algo;
//   I4 o git add entregue funciona.
describe('janela de 1M: a tabela de casos', () => {
  const M = 'claude-opus-5-6';
  const abaixo = (v) => !(typeof v === 'number' && v >= 1000000);
  /** Oráculo: a janela vale para quem clona? Lê os arquivos sozinho, sem `estadoDaJanela`. */
  function oraculo(raiz) {
    const ler = (rel) => (existsSync(join(raiz, rel)) ? JSON.parse(readFileSync(join(raiz, rel), 'utf8')) : {});
    const p = ler(SETTINGS);
    const l = ler(LOCAL);
    const segura = (o) => (Object.hasOwn(o, 'autoCompactWindow') && abaixo(o.autoCompactWindow))
      || Object.entries(o.modelSettings ?? {}).some(([n, e]) => Object.hasOwn(e, 'autoCompactWindow') && abaixo(e.autoCompactWindow) && !/haiku|claude-(sonnet|opus)-4-[0-6]\b|claude-3/.test(n));
    let ignorado = true;
    try { G(raiz, ['check-ignore', '-q', '--', SETTINGS]); } catch { ignorado = false; }
    return { clona: Object.hasOwn(p, 'autoCompactWindow') && !segura(p) && !ignorado, tudo: Object.hasOwn(p, 'autoCompactWindow') && !segura(p) && !segura(l) && !ignorado };
  }
  const maxDe = (raiz) => (existsSync(join(raiz, CONFIG)) ? JSON.parse(readFileSync(join(raiz, CONFIG), 'utf8')).contexto?.max_tokens : undefined);
  const ADD_PAR = `git add ${SETTINGS} ${CONFIG}`;
  const PRESA = (arquivo) => new RegExp(`presa por .*${arquivo.replace(/\./g, '\\.')}`);
  const base = { cfg: {}, arq: {} };
  /** esperado: `max` 'grava' | 'ja' | 'nao'; `cartao` regex da linha (null = cala); `semAtualizar` = a linha não manda rodar --atualizar. */
  const TABELA = [
    { nome: 'tudo ausente', ...base, max: 'grava', add: ADD_PAR, cartao: /autoCompactWindow em \.claude\/settings\.json e contexto\.max_tokens.*--atualizar/ },
    { nome: 'projeto 400 mil e local 1M: o topo do local não esconde o do projeto', ...base, arq: { [SETTINGS]: { autoCompactWindow: 400000 }, [LOCAL]: { autoCompactWindow: 1000000 } }, max: 'nao', add: null, cartao: PRESA(SETTINGS), frase: [/400 mil/], fraseNao: [/já tinha a janela/, /limpa em 500 mil/] },
    { nome: 'projeto 1M e local 400 mil', ...base, arq: { [SETTINGS]: { autoCompactWindow: 1000000 }, [LOCAL]: { autoCompactWindow: 400000 } }, max: 'nao', add: null, cartao: PRESA(LOCAL) },
    { nome: 'só o local em 400 mil', ...base, arq: { [LOCAL]: { autoCompactWindow: 400000 } }, max: 'nao', add: null, cartao: PRESA(LOCAL) },
    { nome: 'modelSettings de OUTRO modelo de 1M (sonnet-5) com a sessão em opus', ...base, arq: { [SETTINGS]: { modelSettings: { 'claude-sonnet-5': { autoCompactWindow: 400000 } } } }, max: 'nao', add: null, cartao: PRESA(SETTINGS), frase: [/claude-sonnet-5/] },
    { nome: 'modelSettings pela chave opus, no local', ...base, arq: { [LOCAL]: { modelSettings: { opus: { autoCompactWindow: 400000 } } } }, max: 'nao', add: null, cartao: PRESA(LOCAL) },
    { nome: 'modelSettings com data no nome da entrada', ...base, arq: { [SETTINGS]: { modelSettings: { 'claude-opus-5-6-20261101': { autoCompactWindow: 400000 } } } }, max: 'nao', add: null, cartao: PRESA(SETTINGS) },
    { nome: 'topo 400 mil e max_tokens já gravado', ...base, cfg: { contexto: { max_tokens: 500000 } }, arq: { [SETTINGS]: { autoCompactWindow: 400000 } }, max: 'ja', add: null, cartao: PRESA(SETTINGS), frase: [/não chega a ser limpa em 500 mil/], fraseNao: [/passa a ser limpa em 500 mil/, /já tinha a janela/] },
    { nome: 'modelSettings 400 mil e max_tokens já gravado', ...base, cfg: { contexto: { max_tokens: 500000 } }, arq: { [SETTINGS]: { autoCompactWindow: 1000000, modelSettings: { [M]: { autoCompactWindow: 400000 } } } }, max: 'ja', add: null, cartao: PRESA(SETTINGS), frase: [/não chega a ser limpa em 500 mil/, new RegExp(M)], fraseNao: [/passa a ser limpa em 500 mil/] },
    { nome: 'settings ignorado pelo git e max_tokens já gravado', ...base, cfg: { contexto: { max_tokens: 500000 } }, ignora: true, arq: { [SETTINGS]: { autoCompactWindow: 1000000 } }, max: 'ja', add: null, cartao: /é ignorado pelo git/, frase: [/ignorado pelo git/], fraseNao: [/limpa em 500 mil/, /Coloque os dois arquivos/] },
    { nome: 'settings ignorado pelo git, janela a gravar e max_tokens já gravado', ...base, cfg: { contexto: { max_tokens: 500000 } }, ignora: true, arq: {}, max: 'ja', add: null, frase: [/ignorado pelo git/], fraseNao: [/Coloque os dois arquivos/] },
    { nome: 'settings ignorado pelo git e max_tokens ausente', ...base, ignora: true, arq: {}, max: 'nao', add: null, cartao: /é ignorado pelo git/, frase: [/ignorado pelo git/] },
    { nome: 'contexto que não é objeto', ...base, cfg: { contexto: 7 }, arq: {}, max: 'recusa', add: null, cartao: /não conferida .*contexto/ },
    { nome: 'janela já em 1M e max_tokens ausente', ...base, arq: { [SETTINGS]: { autoCompactWindow: 1000000 } }, max: 'grava', add: ADD_PAR },
    { nome: 'as duas já gravadas', ...base, cfg: { contexto: { max_tokens: 500000 } }, arq: { [SETTINGS]: { autoCompactWindow: 1000000 } }, max: 'ja', add: null, cartao: /vale depois do merge/, semAtualizar: true, frase: [/limpa em 500 mil/] },
    { nome: 'a pasta não é um repositório git', ...base, semGit: true, arq: {}, max: 'nao', add: null, cartao: /não conferid/ },
    { nome: 'caminho com espaço', ...base, pasta: 'meu projeto com espaço', arq: {}, max: 'grava', add: ADD_PAR, cartao: /--atualizar/ },
  ];
  for (const linha of TABELA) {
    test(`tabela: ${linha.nome}`, () => {
      const arquivos = { [CONFIG]: { ...CFG_BASE, ...linha.cfg }, ...(linha.ignora ? { '.gitignore': '.claude/\n' } : {}), ...linha.arq };
      let raiz;
      if (linha.semGit) {
        raiz = join(novoDir(), 'sem-git');
        for (const [c, t] of Object.entries(arquivos)) { mkdirSync(dirname(join(raiz, c)), { recursive: true }); writeFileSync(join(raiz, c), `${JSON.stringify(t)}\n`); }
      } else if (linha.pasta) {
        const pai = novoDir();
        raiz = join(pai, linha.pasta);
        mkdirSync(raiz);
        G(raiz, ['init', '-q', '-b', 'main']);
        for (const [c, t] of Object.entries(arquivos)) { mkdirSync(dirname(join(raiz, c)), { recursive: true }); writeFileSync(join(raiz, c), `${JSON.stringify(t)}\n`); }
      } else raiz = repo(arquivos);

      // os 3 leitores de antes da gravação: cartão e prévia só leem
      const cartao = linhaDaJanela(raiz, M, {});
      const antes = arvore(raiz);
      const previa = cli(raiz);
      assert.deepEqual(arvore(raiz), antes, 'a prévia não muda nenhum byte');
      const maxAntes = maxDe(raiz);
      const r = cli(raiz, '--sim');
      const j = JSON.parse(r.stdout);
      const depois = arvore(raiz);

      if (linha.max === 'recusa') {
        assert.equal(r.status, 1);
        assert.equal(j.ok, false);
        assert.match(j.motivo, /contexto/);
        assert.deepEqual(depois, antes, 'recusa com motivo: nada é gravado');
        assert.equal(JSON.parse(previa.stdout).ok, false, 'a prévia recusa com o mesmo motivo');
      } else {
        assert.equal(r.status, 0, r.stderr + r.stdout);
        assert.equal(j.ok, true, JSON.stringify(j));
        const gravouMax = maxAntes === undefined && maxDe(raiz) !== undefined;
        assert.equal(gravouMax, linha.max === 'grava', `max_tokens: ${JSON.stringify(j)}`);
        if (linha.max === 'ja') assert.equal(j.config.acao, 'ja_existia');
        if (linha.max === 'nao') assert.equal(j.config.acao, 'nao_gravado');
        // I1: o max_tokens só entra se a janela vale para quem clona
        if (gravouMax) assert.equal(oraculo(raiz).tudo, true, 'I1: gravou max_tokens sem a janela valer para quem clona');
        // I2: nenhuma frase promete 500 mil onde a janela não alcança
        if (/limpa em 500 mil/.test(j.frase) && !/não chega/.test(j.frase)) assert.equal(oraculo(raiz).tudo, true, `I2: a frase promete 500 mil sem a janela valer: ${j.frase}`);
        for (const re of linha.frase ?? []) assert.match(j.frase, re);
        for (const re of linha.fraseNao ?? []) assert.doesNotMatch(j.frase, re);
        // I4: o git add entregue funciona
        assert.equal(j.gitAdd, linha.add, `git add: ${j.frase}`);
        if (j.gitAdd !== null) {
          G(raiz, ['add', ...j.gitAdd.split(' ').slice(2)]);
          assert.deepEqual(G(raiz, ['diff', '--cached', '--name-only']).trim().split('\n').sort(), j.gitAdd.split(' ').slice(2).sort());
        }
        // a prévia oferece exatamente o que o comando gravaria
        const p = JSON.parse(previa.stdout);
        assert.equal(p.oferecer, JSON.stringify(depois) !== JSON.stringify(antes), 'a prévia só oferece o que o comando grava');
      }

      // o cartão
      if (linha.cartao === undefined) return;
      assert.ok(cartao, 'o cartão tem a linha');
      assert.match(cartao, linha.cartao);
      // I3: só manda rodar --atualizar quando o comando gravaria algo
      if (/--atualizar/.test(cartao)) assert.notDeepEqual(depois, antes, 'I3: o cartão mandou rodar --atualizar e o comando não gravou nada');
      if (linha.semAtualizar || linha.max === 'nao' || linha.max === 'ja') assert.doesNotMatch(cartao, /--atualizar/);
    });
  }
});
