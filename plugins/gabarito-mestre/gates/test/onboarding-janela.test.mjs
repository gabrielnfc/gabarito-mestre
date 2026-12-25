/**
 * GM-34 T3 (REQ-TOK-1): `onboarding.mjs janela --root <d> [--sim]`. Grava as duas chaves que só valem juntas:
 * `autoCompactWindow: 1000000` em `.claude/settings.json` e `contexto.max_tokens: 500000` em `harness.config.json`.
 * Tudo em mkdtemp, com HOME, CLAUDE_CONFIG_DIR e git isolados: nenhum teste lê nem escreve o settings de quem roda.
 * Mutações: test/mutacoes/gm34-t3.json.
 */
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, chmodSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import { lerConfigOrigin, oQueResulta } from '../lib/config.mjs';
import { ofertaJanela, gravarJanela as gravarNoProcesso } from '../scripts/onboarding-janela.mjs';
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
writeFileSync(ENV.GIT_CONFIG_GLOBAL, '');
// a tabela roda no processo do teste: o git e o HOME dela são os isolados
for (const k of ['HOME', 'CLAUDE_CONFIG_DIR', 'XDG_CONFIG_HOME', 'GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM']) process.env[k] = ENV[k];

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
      [{ [SETTINGS]: { modelSettings: { 'claude-sonnet-4-6': { autoCompactWindow: 'auto' } } } }, 'claude-sonnet-4-6', SETTINGS],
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
    // modelo que nunca tem 1M (Haiku 4.5) não segura nada
    const raiz = repo({ [CONFIG]: CFG_BASE, [SETTINGS]: { modelSettings: { 'claude-haiku-4-5': { autoCompactWindow: 100000 } } } });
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

// ───────────────────────────────────────────── a tabela: produto cartesiano, com oráculo próprio (GM-34 T3, correção r2)
// Uma linha é uma combinação de 6 eixos: topo do settings.json, topo do settings.local.json, modelSettings, max_tokens, estado do arquivo e git.
// O oráculo calcula o esperado a partir da COMBINAÇÃO, com os números da doc escritos à mão; nunca chama o código testado nem lê a saída dele.
// Em toda combinação, para a prévia, o --sim e o cartão:
//   I1 max_tokens só é gravado se a janela de 1M vale para quem clona;
//   I2 o que cada saída diz que resulta é o que o oráculo diz: limpa em N, compacta antes ou não dá para garantir;
//   I3 a prévia oferece, e o cartão manda rodar --atualizar, só quando o comando grava algo;
//   I4 o git add entregue roda com rc 0, põe no índice só o que cita, e o max_tokens nunca vai sem a janela.
const ROOT = typeof process.getuid === 'function' && process.getuid() === 0;
const EIXOS = {
  topo: [undefined, 1000000, 400000, 200000, 'auto'],
  local: [undefined, 1000000, 400000],
  modelos: [undefined, ['claude-opus-5-6', 400000], ['claude-sonnet-4-6', 'auto'], ['claude-opus-4-6', 400000], ['claude-haiku-4-5', 100000]],
  max: [undefined, 150000, 200000, 380000, 500000, 900000],
  estado: ['normal', 'settings-symlink', 'pasta-symlink', 'settings-sem-escrita', 'pasta-sem-escrita', 'settings-ilegivel', 'config-symlink', 'config-sem-escrita'],
  git: ['normal', 'ignorado', 'ignorado-rastreado', 'config-ignorada', 'sem-git'],
};
const PONTO = new Map([[undefined, 367000], ['auto', 367000], [1000000, 967000], [400000, 367000], [200000, 167000]]);

function esperado({ topo, local, modelos, max, estado, git }) {
  const daEntrada = modelos === undefined || modelos[0].includes('haiku') ? 1000000 : modelos[1];
  const semSettings = estado === 'settings-ilegivel';
  const recusaSettings = ['settings-symlink', 'pasta-symlink', 'settings-sem-escrita', 'settings-ilegivel'].includes(estado) || (estado === 'pasta-sem-escrita' && topo === undefined);
  const segura = [topo ?? 1000000, local ?? 1000000, daEntrada].some((v) => v !== 1000000);
  const gravaSettings = topo === undefined && !recusaSettings;
  const gravaMax = max === undefined && !segura && !recusaSettings && (git === 'normal' || git === 'ignorado-rastreado') && !estado.startsWith('config-');
  const responder = (janela, maximo, maxDuvidoso) => {
    const limite = maximo === undefined ? 200000 : Math.min(maximo, 500000);
    if (maxDuvidoso) return { tipo: 'incerto' };
    const tipoEm = (ponto) => (ponto - limite >= 50000 ? 'limpa' : limite - ponto >= 50000 ? 'compacta' : 'incerto');
    const pontos = [...(semSettings ? [] : [PONTO.get(janela), PONTO.get(daEntrada)]), PONTO.get(local ?? 1000000)];
    if (git === 'ignorado' && estado !== 'pasta-symlink') pontos.push(367000); // quem clona fica sem o arquivo
    const certo = tipoEm(Math.min(...pontos));
    if (certo === 'compacta') return { tipo: 'compacta' };
    if (semSettings) return { tipo: 'incerto' };
    const talvezSem = estado === 'settings-symlink' || estado === 'pasta-symlink' || git === 'sem-git';
    if (certo === 'limpa' && !(talvezSem && tipoEm(367000) !== 'limpa')) return { tipo: 'limpa', em: limite };
    return { tipo: 'incerto' };
  };
  const maxFinal = gravaMax ? 500000 : git === 'config-ignorada' ? undefined : max;
  return {
    gravaSettings,
    gravaMax,
    depois: responder(gravaSettings ? 1000000 : topo, maxFinal, git === 'sem-git' && max !== undefined),
    cartao: responder(topo, undefined, false), // sem origin/HEAD, vale o limite padrão, com o settings de hoje
  };
}

const settingsDa = ({ topo, modelos }) => ({ a: 1, ...(topo === undefined ? {} : { autoCompactWindow: topo }), ...(modelos === undefined ? {} : { modelSettings: { [modelos[0]]: { autoCompactWindow: modelos[1] } } }) });
function montarCombinacao(c, pasta = 'projeto') {
  const raiz = join(novoDir(), pasta);
  mkdirSync(raiz);
  const escrever = (rel, t) => { mkdirSync(dirname(join(raiz, rel)), { recursive: true }); writeFileSync(join(raiz, rel), typeof t === 'string' ? t : `${JSON.stringify(t, null, 2)}\n`); };
  if (c.git !== 'sem-git') G(raiz, ['init', '-q', '-b', 'main']);
  const cfg = { ...CFG_BASE, contexto: { ...CFG_BASE.contexto, ...(c.max === undefined ? {} : { max_tokens: c.max }) } };
  const pastaReal = c.estado === 'pasta-symlink' ? 'claude-real' : '.claude';
  const temArquivo = c.topo !== undefined || c.modelos !== undefined || c.estado !== 'normal' || c.git === 'ignorado-rastreado';
  if (c.estado === 'settings-symlink') { escrever('real.json', settingsDa(c)); mkdirSync(join(raiz, '.claude')); symlinkSync('../real.json', join(raiz, SETTINGS)); }
  else if (c.estado === 'pasta-sem-escrita' && c.topo === undefined && c.modelos === undefined) mkdirSync(join(raiz, '.claude'));
  else if (temArquivo) escrever(`${pastaReal}/settings.json`, c.estado === 'settings-ilegivel' ? '{ nao é json' : settingsDa(c));
  if (c.local !== undefined) escrever(`${pastaReal}/settings.local.json`, { autoCompactWindow: c.local });
  if (c.estado === 'pasta-symlink') symlinkSync('claude-real', join(raiz, '.claude'));
  if (c.estado === 'config-symlink') { escrever('cfg-real.json', cfg); symlinkSync('cfg-real.json', join(raiz, CONFIG)); } else escrever(CONFIG, cfg);
  if (c.git === 'ignorado-rastreado') { G(raiz, ['add', '-A']); G(raiz, ['commit', '-q', '-m', 'init']); }
  if (c.git.startsWith('ignorado')) escrever('.gitignore', '.claude/\n');
  if (c.git === 'config-ignorada') escrever('.gitignore', `${CONFIG}\n`);
  if (c.estado === 'settings-sem-escrita') chmodSync(join(raiz, SETTINGS), 0o444);
  if (c.estado === 'pasta-sem-escrita') chmodSync(join(raiz, '.claude'), 0o555);
  if (c.estado === 'config-sem-escrita') chmodSync(join(raiz, CONFIG), 0o444);
  return raiz;
}
/** Conteúdo dos arquivos que o comando pode tocar, pelo caminho (segue symlink): prova o que mudou. */
const foto = (raiz) => JSON.stringify([SETTINGS, LOCAL, CONFIG, 'real.json', 'cfg-real.json', 'claude-real/settings.json'].map((f) => (existsSync(join(raiz, f)) ? readFileSync(join(raiz, f), 'utf8') : null)));
const FRASES = [[/passa a ser limpa em (\d+) mil tokens/, 'limpa'], [/não chega a ser limpa em (\d+) mil tokens/, 'compacta'], [/Não dá para garantir/, 'incerto']];
/** O que um TEXTO diz que resulta: exatamente uma das 3 respostas. */
function oQueDiz(texto) {
  const ditas = FRASES.map(([re, tipo]) => [re.exec(texto), tipo]).filter(([m]) => m !== null);
  assert.equal(ditas.length, 1, `uma resposta, e só uma: ${texto}`);
  const [m, tipo] = ditas[0];
  return tipo === 'limpa' ? { tipo, em: Number(m[1]) * 1000 } : { tipo };
}

/** Roda prévia, cartão e --sim numa combinação e confere os 4 invariantes. → o que saiu, para as linhas nomeadas conferirem o texto. */
function conferir(c, pasta) {
  const nome = JSON.stringify(c);
  const e = esperado(c);
  const raiz = montarCombinacao(c, pasta);
  try {
    const antes = foto(raiz);
    const cartao = linhaDaJanela(raiz, 'claude-opus-5-6', {});
    const previa = ofertaJanela(raiz, { rodar: rodarReal });
    assert.equal(foto(raiz), antes, `cartão e prévia não gravam: ${nome}`);
    const j = gravarNoProcesso(raiz, { rodar: rodarReal });
    const mudou = foto(raiz) !== antes;
    const maxDepois = lerObj(raiz, CONFIG).contexto.max_tokens;
    // I1
    assert.equal(maxDepois, e.gravaMax ? 500000 : c.max, `I1 max_tokens: ${nome} ${j.frase}`);
    assert.equal(j.settings.acao === 'criado' || j.settings.acao === 'emendado', e.gravaSettings, `settings: ${nome} ${j.frase}`);
    // I2
    assert.deepEqual(oQueDiz(j.frase), e.depois, `I2 --sim: ${nome} ${j.frase}`);
    assert.deepEqual(oQueDiz(previa.texto), e.depois, `I2 prévia: ${nome} ${previa.texto}`);
    assert.equal(j.limpaEm, e.depois.em ?? null, `I2 limpaEm: ${nome}`);
    assert.ok(cartao, `o cartão tem a linha: ${nome}`);
    if (FRASES.some(([re]) => re.test(cartao))) assert.deepEqual(oQueDiz(cartao), e.cartao, `I2 cartão: ${nome} ${cartao}`);
    // I3
    assert.equal(mudou, e.gravaSettings || e.gravaMax, `o comando grava o esperado: ${nome}`);
    assert.equal(previa.oferecer, mudou, `I3 prévia: ${nome}`);
    if (/--atualizar/.test(cartao)) assert.ok(mudou, `I3 cartão: ${nome} ${cartao}`);
    if (e.gravaMax) assert.match(cartao, /--atualizar/, `o cartão manda rodar quando as duas entrariam: ${nome}`);
    assert.doesNotMatch(cartao + previa.texto + j.frase, /undefined|\[object/, nome);
    // I4
    if (e.gravaMax) assert.ok(j.gitAdd !== null, `gravou o par e não entregou o git add: ${nome}`);
    if (j.gitAdd !== null) {
      const args = j.gitAdd.split(' ').slice(1);
      const citados = args.filter((a) => a === SETTINGS || a === CONFIG);
      const base = c.git === 'ignorado-rastreado' ? 'HEAD' : null;
      assert.doesNotThrow(() => G(raiz, args), `I4 rc 0: ${nome} ${j.gitAdd}`);
      const noIndice = G(raiz, ['diff', '--cached', '--name-only', ...(base ? [base] : [])]).trim().split('\n').filter(Boolean);
      for (const f of noIndice) assert.ok(citados.includes(f), `I4 só o que cita: ${nome}`);
      if (base === null) assert.deepEqual(noIndice.sort(), [...citados].sort(), `I4 o que cita entra: ${nome}`);
      assert.ok(citados.includes(SETTINGS), `I4 nunca o max_tokens sem a janela: ${nome}`);
      if (citados.includes(CONFIG)) assert.match(j.frase, /uma sem a outra não vale/);
    }
    return { cartao, previa, j };
  } finally {
    if (c.estado === 'pasta-sem-escrita') chmodSync(join(raiz, '.claude'), 0o755);
  }
}

const BASE = { topo: undefined, local: undefined, modelos: undefined, max: undefined, estado: 'normal', git: 'normal' };
const SO_ROOT_IGNORA = (c) => ROOT && c.estado.endsWith('sem-escrita');

describe('janela de 1M: a tabela de casos', () => {
  const PRESA = (arquivo) => new RegExp(`presa por .*${arquivo.replace(/\./g, '\\.')}`);
  const PAR = `git add ${SETTINGS} ${CONFIG}`;
  /** Os casos citados nas reviews r1 e r2. `diz` = a resposta literal; `add`, `cartao`, `frase` e `fraseNao` conferem o texto. */
  const NOMEADOS = [
    { nome: 'tudo ausente', diz: 'limpa em 500 mil', add: PAR, cartao: /autoCompactWindow em \.claude\/settings\.json e contexto\.max_tokens.*--atualizar/ },
    { nome: 'projeto 400 mil e local 1M: o topo do local não esconde o do projeto', c: { topo: 400000, local: 1000000 }, diz: 'limpa em 200 mil', add: null, cartao: PRESA(SETTINGS), frase: /400 mil/ },
    { nome: 'projeto 1M e local 400 mil', c: { topo: 1000000, local: 400000 }, diz: 'limpa em 200 mil', add: null, cartao: PRESA(LOCAL) },
    { nome: 'só o local em 400 mil', c: { local: 400000 }, diz: 'limpa em 200 mil', add: null, cartao: PRESA(LOCAL) },
    { nome: 'modelSettings de OUTRO modelo de 1M', c: { modelos: ['claude-sonnet-5', 400000] }, diz: 'limpa em 200 mil', add: null, cartao: PRESA(SETTINGS), frase: /claude-sonnet-5/ },
    { nome: 'modelSettings pela chave opus', c: { modelos: ['opus', 400000] }, diz: 'limpa em 200 mil', add: null, cartao: PRESA(SETTINGS) },
    { nome: 'modelSettings com data no nome da entrada', c: { modelos: ['claude-opus-5-6-20261101', 400000] }, diz: 'limpa em 200 mil', add: null, cartao: PRESA(SETTINGS) },
    { nome: 'modelSettings de Sonnet 4.6 casa com a sessão em [1m]', c: { modelos: ['claude-sonnet-4-6', 400000] }, diz: 'limpa em 200 mil', add: null, cartao: PRESA(SETTINGS), frase: /claude-sonnet-4-6/ },
    { nome: 'modelSettings de Opus 4.6 com a janela já em 1M', c: { topo: 1000000, modelos: ['claude-opus-4-6', 400000] }, diz: 'limpa em 200 mil', add: null, cartao: PRESA(SETTINGS) },
    { nome: 'modelSettings de Haiku 4.5 não segura', c: { modelos: ['claude-haiku-4-5', 100000] }, diz: 'limpa em 500 mil', add: PAR, cartao: /--atualizar/ },
    { nome: 'topo 400 mil e max_tokens 500 mil', c: { topo: 400000, max: 500000 }, diz: 'não chega a ser limpa em 500 mil', add: null, cartao: PRESA(SETTINGS), frase: /por causa de \.claude\/settings\.json \(autoCompactWindow = 400 mil \(400000\)\)/, fraseNao: /já tinha a janela/ },
    { nome: 'modelSettings 400 mil e max_tokens 500 mil', c: { topo: 1000000, modelos: ['claude-opus-5-6', 400000], max: 500000 }, diz: 'não chega a ser limpa em 500 mil', add: null, cartao: PRESA(SETTINGS), frase: /por causa de .*modelSettings\.claude-opus-5-6\.autoCompactWindow/ },
    { nome: 'topo 400 mil e max_tokens 400 mil', c: { topo: 400000, max: 400000 }, diz: 'Não dá para garantir', add: null },
    { nome: 'topo 400 mil e max_tokens 380 mil', c: { topo: 400000, max: 380000 }, diz: 'Não dá para garantir', add: null },
    { nome: 'topo 400 mil e max_tokens 317 mil: folga de 50 mil exatos', c: { topo: 400000, max: 317000 }, diz: 'limpa em 317 mil', add: null },
    { nome: 'topo 400 mil e max_tokens 318 mil: folga de 49 mil', c: { topo: 400000, max: 318000 }, diz: 'Não dá para garantir', add: null },
    { nome: 'topo 400 mil e max_tokens 416 mil: passa por 49 mil', c: { topo: 400000, max: 416000 }, diz: 'Não dá para garantir', add: null },
    { nome: 'topo 400 mil e max_tokens 417 mil: passa por 50 mil exatos', c: { topo: 400000, max: 417000 }, diz: 'não chega a ser limpa em 417 mil', add: null },
    { nome: 'topo 200 mil sem max_tokens', c: { topo: 200000 }, diz: 'Não dá para garantir', add: null, cartao: PRESA(SETTINGS) },
    { nome: 'topo auto sem max_tokens', c: { topo: 'auto' }, diz: 'limpa em 200 mil', add: null, cartao: PRESA(SETTINGS) },
    { nome: 'settings symlink', c: { estado: 'settings-symlink' }, diz: 'limpa em 200 mil', add: null, cartao: /sem como gravar: .*settings\.json é um symlink/ },
    { nome: 'settings symlink com as 2 chaves', c: { estado: 'settings-symlink', topo: 1000000, max: 500000 }, diz: 'Não dá para garantir', add: null },
    { nome: '.claude symlink', c: { estado: 'pasta-symlink' }, diz: 'limpa em 200 mil', add: null, cartao: /sem como gravar: .*\.claude é um symlink/ },
    { nome: 'settings sem escrita', c: { estado: 'settings-sem-escrita' }, diz: 'limpa em 200 mil', add: null, cartao: /sem como gravar: .*sem permissão de escrita/ },
    { nome: 'settings sem escrita com as 2 já gravadas: não há o que gravar', c: { estado: 'settings-sem-escrita', topo: 1000000, max: 500000 }, diz: 'limpa em 500 mil', add: null, cartao: /só vale depois do merge/ },
    { nome: 'settings ilegível e max_tokens 500 mil: ilegível não é ausente', c: { estado: 'settings-ilegivel', max: 500000 }, diz: 'Não dá para garantir', add: null, cartao: /não conferida/ },
    { nome: 'modelSettings segura, a janela entra e o max_tokens já existe: só o settings', c: { modelos: ['claude-opus-5-6', 400000], max: 500000 }, diz: 'não chega a ser limpa em 500 mil', add: `git add ${SETTINGS}`, fraseNao: /Coloque os dois arquivos/ },
    { nome: 'pasta .claude sem escrita', c: { estado: 'pasta-sem-escrita' }, diz: 'limpa em 200 mil', add: null, cartao: /sem como gravar: .*não consegui escrever \(EACCES\)/ },
    { nome: 'harness.config.json symlink', c: { estado: 'config-symlink' }, diz: 'limpa em 200 mil', add: null, cartao: /sem como gravar: .*harness\.config\.json é um symlink/ },
    { nome: 'settings ignorado e max_tokens 500 mil', c: { git: 'ignorado', topo: 1000000, max: 500000 }, diz: 'não chega a ser limpa em 500 mil', add: null, cartao: /é ignorado pelo git/, frase: /ignorado pelo git/, fraseNao: /Coloque os dois arquivos/ },
    { nome: 'settings ignorado, janela a gravar e max_tokens 500 mil', c: { git: 'ignorado', max: 500000 }, diz: 'não chega a ser limpa em 500 mil', add: null, frase: /ignorado pelo git/, fraseNao: /Coloque os dois arquivos/ },
    { nome: 'settings ignorado e max_tokens 200 mil: a limpeza vem antes', c: { git: 'ignorado', topo: 1000000, max: 200000 }, diz: 'limpa em 200 mil', add: null, fraseNao: /compacta/ },
    { nome: 'settings ignorado e max_tokens ausente', c: { git: 'ignorado' }, diz: 'limpa em 200 mil', add: null, cartao: /é ignorado pelo git/ },
    { nome: 'settings rastreado dentro de .claude ignorada', c: { git: 'ignorado-rastreado' }, diz: 'limpa em 500 mil', add: `git add -f ${SETTINGS} ${CONFIG}`, cartao: /--atualizar/ },
    { nome: 'harness.config.json ignorado e max_tokens 500 mil: só o settings entra', c: { git: 'config-ignorada', max: 500000 }, diz: 'limpa em 200 mil', add: `git add ${SETTINGS}`, frase: /harness\.config\.json é ignorado pelo git/, fraseNao: /Coloque os dois arquivos/ },
    { nome: 'harness.config.json ignorado: o max_tokens não entra', c: { git: 'config-ignorada' }, diz: 'limpa em 200 mil', add: null, cartao: /harness\.config\.json é ignorado pelo git/ },
    { nome: 'janela já em 1M e max_tokens ausente', c: { topo: 1000000 }, diz: 'limpa em 500 mil', add: PAR, cartao: /--atualizar/ },
    { nome: 'as duas já gravadas', c: { topo: 1000000, max: 500000 }, diz: 'limpa em 500 mil', add: null, cartao: /só vale depois do merge/ },
    { nome: 'a pasta não é um repositório git', c: { git: 'sem-git' }, diz: 'limpa em 200 mil', add: null, cartao: /não conferid/ },
    { nome: 'caminho com espaço', pasta: 'meu projeto com espaço', diz: 'limpa em 500 mil', add: PAR, cartao: /--atualizar/ },
  ];
  // o oráculo só conhece os valores dos eixos: os vizinhos da borda entram à mão
  for (const n of NOMEADOS) {
    test(`tabela: ${n.nome}`, (t) => {
      const c = { ...BASE, ...n.c };
      if (SO_ROOT_IGNORA(c)) return t.skip('root ignora permissão');
      const { cartao, previa, j } = conferir(c, n.pasta);
      assert.ok(j.frase.includes(n.diz), `${n.diz}: ${j.frase}`);
      assert.ok(previa.texto.includes(n.diz), `prévia, ${n.diz}: ${previa.texto}`);
      assert.equal(j.gitAdd, n.add, j.frase);
      if (n.cartao) assert.match(cartao, n.cartao);
      if (n.cartao && !/--atualizar/.test(String(n.cartao))) assert.doesNotMatch(cartao, /--atualizar/);
      if (n.frase) assert.match(j.frase, n.frase);
      if (n.fraseNao) assert.doesNotMatch(j.frase, n.fraseNao);
    });
  }

  test('tabela: contexto que não é objeto é recusado sem gravar nada', () => {
    const raiz = repo({ [CONFIG]: { ...CFG_BASE, contexto: 7 } });
    const antes = arvore(raiz);
    const r = cli(raiz, '--sim');
    assert.equal(r.status, 1);
    assert.match(JSON.parse(r.stdout).motivo, /contexto/);
    assert.equal(prever(raiz).ok, false, 'a prévia recusa com o mesmo motivo');
    assert.deepEqual(arvore(raiz), antes);
    assert.match(linhaDaJanela(raiz, 'claude-opus-5-6', {}), /não conferida .*contexto/);
  });

  test('tabela-segurador-por-modelo: só o modelo que nunca tem 1M não segura', () => {
    for (const [modelo, segura] of [['claude-haiku-4-5', false], ['claude-haiku-4-5-20251001', false], ['us.anthropic.claude-haiku-4-5-v1:0', false], ['haiku', false], ['claude-3-5-haiku-20241022', false], ['claude-3-opus-20240229', false],
      ['claude-haiku-5', true], ['claude-haiku-4-6', true], ['claude-sonnet-4-6', true], ['claude-opus-4-6', true], ['claude-sonnet-4-5', true], ['sonnet', true], ['claude-haiku-4-5[1m]', true], ['modelo-novo', true]]) {
      const raiz = repo({ [CONFIG]: CFG_BASE, [SETTINGS]: { modelSettings: { [modelo]: { autoCompactWindow: 400000 } } } });
      assert.equal(ofertaJanela(raiz, { rodar: rodarReal }).seguradores.length, segura ? 1 : 0, modelo);
      if (segura) assert.doesNotMatch(linhaDaJanela(raiz, 'claude-opus-5-6', {}), /--atualizar/, modelo);
    }
  });

  test('resultado-puro: valor que não se reconhece, max_tokens inválido e leitura falha nunca viram promessa', () => {
    const j = (valor, extra = {}) => ({ arquivo: SETTINGS, chave: 'autoCompactWindow', valor, ...extra });
    assert.equal(oQueResulta({ max: 200000, janelas: [j('grande')] }).tipo, 'incerto');
    assert.equal(oQueResulta({ max: 200000, janelas: [j(1000000), j(-5)] }).tipo, 'incerto');
    // sem ler um dos arquivos, só a compactação certa se afirma
    assert.equal(oQueResulta({ max: 200000, janelas: [j(1000000)], duvidas: ['não li'] }).tipo, 'incerto');
    assert.equal(oQueResulta({ max: 500000, janelas: [j(400000)], duvidas: ['não li'] }).tipo, 'compacta');
    // sem saber o max_tokens, nem isso
    assert.equal(oQueResulta({ max: 500000, maxIncerto: 'não sei', janelas: [j(400000)] }).tipo, 'incerto');
    // max_tokens inválido: o harness usa o padrão, como lerConfigContexto
    for (const max of ['500000', 0, 1.5, null]) {
      const r = oQueResulta({ max, janelas: [j(1000000)] });
      assert.equal(r.em, limiteDoContexto({ tokens: 1, janela: 1000000, percent: null, base: null }, 50, lerContextoDeOrigin({ cfg: { contexto: { max_tokens: max } } }).config).tokens, JSON.stringify(max));
      assert.match(r.frase, /limite padrão: .*inválido/);
    }
    assert.equal(oQueResulta({ max: 900000, janelas: [j(1000000)] }).em, 500000, 'acima de 50 % da janela, os 50 % vêm antes');
    // a causa é a MENOR janela
    assert.deepEqual(oQueResulta({ max: 500000, janelas: [j(400000), j(200000, { chave: 'x' }), j(1000000)] }).por, { arquivo: SETTINGS, chave: 'x', valor: 200000 });
  });

  // o produto inteiro dos 6 eixos tem 18000 combinações: amostra com semente fixa, e os casos nomeados acima ficam sempre
  test('tabela-cartesiana: os 4 invariantes valem em toda combinação sorteada, e cada valor de cada eixo aparece', () => {
    let s = 20261225;
    const sorteio = (n) => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return Math.floor((s / 4294967296) * n); };
    const combinacoes = [];
    // todo par estado x git, e o resto sorteado
    for (const estado of EIXOS.estado) for (const git of EIXOS.git) {
      const c = { estado, git };
      for (const eixo of ['topo', 'local', 'modelos', 'max']) c[eixo] = EIXOS[eixo][sorteio(EIXOS[eixo].length)];
      combinacoes.push(c);
    }
    for (let i = 0; i < 20; i += 1) combinacoes.push({ ...BASE, topo: EIXOS.topo[sorteio(5)], local: EIXOS.local[sorteio(3)], modelos: EIXOS.modelos[sorteio(5)], max: EIXOS.max[sorteio(6)] });
    for (const [eixo, valores] of Object.entries(EIXOS)) for (const v of valores) assert.ok(combinacoes.some((c) => c[eixo] === v), `${eixo} ${v} aparece`);
    for (const c of combinacoes) if (!SO_ROOT_IGNORA(c)) conferir(c);
  });
});
