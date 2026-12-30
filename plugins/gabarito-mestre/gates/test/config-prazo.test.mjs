// GM-38 T6 (REQ-GIT-1): o git com prazo por chamada e orçamento do processo, e o config de origin/HEAD lido 1 vez. O número no nome é o da linha da tabela "Cenas da T6" do plano.
import { after, afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { comPrazoGit, definirOrcamentoGit, definirPrazoGit, PRAZO_GIT } from '../lib/prazo-git.mjs';
import * as base from '../lib/base-entrega.mjs';
import { gitSeguro, idPadraoDe, lerBaseDaEntrega, lerConfigHead, lerConfigOrigin, lerGuarda, MOTIVO_ORIGIN_CONFIG_NAO_LIDA, MOTIVO_ORIGIN_REFS_NAO_LIDAS } from '../lib/config.mjs';
import { branchAtual, git as gitDaLib, raizDoRepo } from '../lib/git.mjs';
import { raizPrincipal } from '../scripts/loop.mjs';
import * as entrega from '../dist/entrega.js';

const GATES = join(dirname(fileURLToPath(import.meta.url)), '..');
const PATH_REAL = process.env.PATH;
const execReal = cp.execFileSync;
const agoraReal = performance.now;
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'gm38-t6 ')));
let nPasta = 0;
const pasta = (nome) => { const p = join(tmp, `${nPasta += 1} ${nome}`); mkdirSync(p); return p; };
after(() => rmSync(tmp, { recursive: true, force: true }));

const sh = (cwd, ...args) => execReal('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
/** Repositório com 1 commit; `config`: o texto de harness.config.json nele (`undefined`: sem o arquivo); `ref`: origin/HEAD aponta para o commit. */
function repo(config, { ref = true } = {}) {
  const r = pasta('repo');
  sh(r, 'init', '-q', '-b', 'main');
  writeFileSync(join(r, 'x.txt'), 'x');
  if (config !== undefined) writeFileSync(join(r, 'harness.config.json'), config);
  sh(r, 'add', '-A');
  sh(r, 'commit', '-qm', 'base');
  if (ref) apontar(r);
  return r;
}
function apontar(r) {
  sh(r, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  sh(r, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
}
/** Troca o config e leva origin/HEAD ao commit novo. */
function trocar(r, config) {
  writeFileSync(join(r, 'harness.config.json'), JSON.stringify(config));
  sh(r, 'add', '-A');
  sh(r, 'commit', '-qm', 'troca');
  apontar(r);
}
const COM_ID = (id) => ({ fluxo: { idPadrao: id }, entrega: { base: 'trunk' } });

/**
 * O `git` falso, 1º do PATH: anota os argumentos e, na chamada que tem `trecho`, faz `acao` ('para' nunca responde; 'falha' sai com 3; `<n>` demora n segundos e responde).
 * `fim` só ganha linha quando a demora chega ao fim: git cortado não a escreve.
 */
function gitFalso(trecho = '', acao = '') {
  const p = pasta('bin');
  const [log, fim] = [join(p, 'log'), join(p, 'fim')];
  writeFileSync(log, '');
  const corpo = acao === '' ? ':' : acao === 'para' ? 'exec sleep 60' : acao === 'falha' ? 'exit 3' : `sleep ${acao}; echo fim >> '${fim}'`;
  writeFileSync(join(p, 'git'), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\ncase "$*" in *'${trecho}'*) ${corpo};; esac\nPATH='${PATH_REAL}' exec git "$@"\n`);
  chmodSync(join(p, 'git'), 0o755);
  const linhas = () => readFileSync(log, 'utf8').split('\n').filter(Boolean);
  return { PATH: `${p}:${PATH_REAL}`, fim: () => existsSync(fim), n: (t) => linhas().filter((l) => l.includes(t)).length, total: () => linhas().length };
}
const usar = (g) => { process.env.PATH = g.PATH; return g; };
const REFS = 'for-each-ref';
const SHOW = 'show ';
const SHOW_HEAD = 'show HEAD:';
const deOrigin = (g) => [g.n(REFS), g.n(SHOW) - g.n(SHOW_HEAD)];

/** O prazo que cada git recebeu (`null`: nenhum), na ordem. */
function espiar() {
  const prazos = [];
  cp.execFileSync = (cmd, args, o) => { if (cmd === 'git') prazos.push(o?.timeout ?? null); return execReal(cmd, args, o); };
  syncBuiltinESMExports();
  return prazos;
}
/** Prazo de 300 ms só no git que tem `trecho` (o parado); os outros rodam sem prazo: máquina carregada não corta o git bom. */
function cortarSo(trecho) {
  definirPrazoGit(300);
  cp.execFileSync = (cmd, args, o) => execReal(cmd, args, cmd === 'git' && !args.join(' ').includes(trecho) ? { ...o, timeout: undefined } : o);
  syncBuiltinESMExports();
}
/**
 * Relógio de mentira: cada git custa `custo` ms nele e o real roda sem prazo; o que custa mais que o prazo recebido é cortado de verdade (git parado, `ETIMEDOUT` do Node).
 * A máquina carregada não muda o resultado: quem decide é o prazo que a chamada recebeu.
 */
function relogio(custo) {
  let agora = 1000;
  const prazos = [];
  performance.now = () => agora;
  const parado = gitFalso('', 'para').PATH;
  cp.execFileSync = (cmd, args, o) => {
    if (cmd !== 'git') return execReal(cmd, args, o);
    const prazo = o?.timeout ?? null;
    prazos.push(prazo);
    const corta = prazo !== null && custo > prazo;
    agora += corta ? prazo : custo;
    return corta ? execReal(cmd, args, { ...o, timeout: 50, env: { ...(o.env ?? process.env), PATH: parado } }) : execReal(cmd, args, { ...o, timeout: undefined });
  };
  syncBuiltinESMExports();
  return { prazos, anda: (ms) => { agora += ms; } };
}

function limpar() {
  process.env.PATH = PATH_REAL;
  cp.execFileSync = execReal;
  syncBuiltinESMExports();
  performance.now = agoraReal;
  definirPrazoGit();
  definirOrcamentoGit();
  base.esquecerWorktrees();
}
beforeEach(limpar);
afterEach(limpar);

/** O `code` do erro de `f`; quem não lança devolve 'ok'. */
const codigo = (f) => { try { f(); return 'ok'; } catch (e) { return e.code; } };

describe('config-lido-uma-vez', () => {
  beforeEach(() => definirOrcamentoGit(600_000)); // só quem define orçamento (os hooks) guarda o config

  test('config-lido-uma-vez: sem orçamento nada fica guardado nem se usa o que ficou: no processo longo (o painel, no mod) a leitura seguinte vê a config nova', () => {
    const r = repo(JSON.stringify(COM_ID('^A-\\d+$')));
    assert.equal(idPadraoDe(r), '^A-\\d+$');
    definirOrcamentoGit();
    for (const id of ['^B-\\d+$', '^C-\\d+$']) {
      trocar(r, COM_ID(id));
      assert.equal(idPadraoDe(r), id);
    }
    definirOrcamentoGit(600_000);
    assert.equal(idPadraoDe(r), '^A-\\d+$', 'a leitura sem orçamento não entrou no guardado');
  });

  test('config-lido-uma-vez (cena 1): lerConfigOrigin, idPadraoDe e lerBaseDaEntrega em seguida ⇒ 1 for-each-ref e 1 show de origin, com o valor de cada uma', () => {
    const r = repo(JSON.stringify(COM_ID('^AB-\\d+$')));
    const g = usar(gitFalso());
    assert.deepEqual(lerConfigOrigin(r), { cfg: COM_ID('^AB-\\d+$'), fonte: 'origin', invalida: false, motivo: null });
    assert.equal(idPadraoDe(r), '^AB-\\d+$');
    assert.equal(lerBaseDaEntrega(r, entrega).resolvida.base, 'trunk');
    assert.deepEqual(deOrigin(g), [1, 1]);
    assert.equal(g.n(SHOW_HEAD), 1, 'o config do HEAD é outra leitura');
  });

  for (const [nome, config, opcoes] of [['sem a ref', '{}', { ref: false }], ['sem o arquivo na ref', undefined, {}], ['JSON ilegível', '{', {}]]) {
    test(`config-lido-uma-vez: não há config (${nome}) ⇒ nada fica guardado: quem o repara no mesmo processo o vê na leitura seguinte`, () => {
      const r = repo(config, opcoes);
      assert.equal(lerConfigOrigin(r).cfg, null);
      trocar(r, COM_ID('^AB-\\d+$'));
      assert.deepEqual(lerConfigOrigin(r).cfg, COM_ID('^AB-\\d+$'));
    });
  }

  for (const trecho of [REFS, SHOW]) {
    for (const acao of ['falha', 'para']) {
      test(`config-lido-uma-vez (cena 4): ${trecho.trim()} que ${acao} na 1ª leitura não fica guardado: com o git bom, a 2ª lê o config`, () => {
        const r = repo(JSON.stringify(COM_ID('^AB-\\d+$')));
        usar(gitFalso(trecho, acao));
        if (acao === 'para') cortarSo(trecho);
        assert.equal(lerConfigOrigin(r).motivo, trecho === REFS ? MOTIVO_ORIGIN_REFS_NAO_LIDAS : MOTIVO_ORIGIN_CONFIG_NAO_LIDA);
        definirPrazoGit();
        cp.execFileSync = execReal;
        syncBuiltinESMExports();
        const bom = usar(gitFalso());
        assert.equal(lerConfigOrigin(r).fonte, 'origin');
        assert.equal(idPadraoDe(r), '^AB-\\d+$');
        assert.deepEqual(deOrigin(bom), [1, 1]);
      });
    }
  }

  test('config-lido-uma-vez (cena 11): esquecerWorktrees(raiz) relê só o config dela; sem argumento, o de todas; sem esquecer, vale o lido', () => {
    const [a, b] = [repo(JSON.stringify(COM_ID('^A-\\d+$'))), repo(JSON.stringify(COM_ID('^B-\\d+$')))];
    const ids = () => [idPadraoDe(a), idPadraoDe(b)];
    assert.deepEqual(ids(), ['^A-\\d+$', '^B-\\d+$']);
    trocar(a, COM_ID('^A2-\\d+$'));
    trocar(b, COM_ID('^B2-\\d+$'));
    assert.deepEqual(ids(), ['^A-\\d+$', '^B-\\d+$']);
    base.esquecerWorktrees(a);
    assert.deepEqual(ids(), ['^A2-\\d+$', '^B-\\d+$']);
    base.esquecerWorktrees();
    assert.deepEqual(ids(), ['^A2-\\d+$', '^B2-\\d+$']);
  });

  test('config-lido-uma-vez: quem muda o objeto recebido não muda o da leitura seguinte, na 1ª leitura e na guardada', () => {
    const r = repo(JSON.stringify(COM_ID('^AB-\\d+$')));
    for (let i = 0; i < 3; i += 1) {
      const { cfg } = lerConfigOrigin(r);
      assert.deepEqual(cfg, COM_ID('^AB-\\d+$'), `leitura ${i + 1}`);
      cfg.fluxo.idPadrao = 'mudado';
    }
  });

  test('config-lido-uma-vez: raiz vazia não recebe o config guardado do cwd; a raiz por outro caminho (com /.) recebe o da mesma pasta', () => {
    const r = repo(JSON.stringify(COM_ID('^AB-\\d+$')));
    const antes = process.cwd();
    try {
      process.chdir(r);
      const vazia = lerConfigOrigin('');
      assert.equal(lerConfigOrigin(r).fonte, 'origin');
      assert.deepEqual([vazia.fonte, lerConfigOrigin('')], ['nenhuma', vazia]);
      const g = usar(gitFalso());
      assert.equal(lerConfigOrigin(`${r}/.`).fonte, 'origin');
      assert.equal(g.total(), 0);
    } finally { process.chdir(antes); }
  });

  test('config-lido-uma-vez (cena 12): 6 formas de config com o git bom ⇒ o valor de sempre, na 1ª leitura e na guardada', () => {
    const PADRAO = '^[A-Z]+-\\d+$';
    const nada = (motivo, invalida) => ({ cfg: null, fonte: 'nenhuma', invalida, motivo });
    const INV = 'harness.config.json de origin/HEAD inválido';
    const guarda = { producao: { permitidos: ['x'] } };
    for (const [texto, opcoes, origin, id, nomeDaBase, fonte] of [
      [JSON.stringify({ ...COM_ID('^AB-\\d+$'), guarda }), {}, { cfg: { ...COM_ID('^AB-\\d+$'), guarda }, fonte: 'origin', invalida: false, motivo: null }, '^AB-\\d+$', 'trunk', 'origin'],
      ['{}', { ref: false }, nada('sem refs/remotes/origin/HEAD', false), PADRAO, 'main', 'local'],
      [undefined, {}, nada('harness.config.json ausente em origin/HEAD', false), PADRAO, 'main', 'local'],
      ['{', {}, nada(`${INV} (JSON ilegível)`, true), PADRAO, 'main', 'local'],
      ['[1]', {}, nada(`${INV} (array, esperado objeto)`, true), PADRAO, 'main', 'origin'],
      ['5', {}, nada(`${INV} (não é objeto JSON)`, true), PADRAO, 'main', 'local'],
    ]) {
      const r = repo(texto, opcoes);
      for (const vez of ['1ª', 'guardada']) {
        const nome = `${texto} ${vez}`;
        assert.deepEqual(lerConfigOrigin(r), origin, nome);
        assert.equal(idPadraoDe(r), id, nome);
        assert.equal(lerBaseDaEntrega(r, entrega).resolvida.base, nomeDaBase, nome);
        const g = lerGuarda(r);
        assert.deepEqual([g.fonte, g.config?.permitidos ?? []], [fonte, texto?.includes('permitidos') ? ['x'] : []], nome);
      }
    }
  });
});

describe('config-git-parado-diz-o-motivo', () => {
  test('config-git-parado-diz-o-motivo (cena 2): for-each-ref que nunca responde ⇒ volta no prazo, com o motivo das refs, e não pergunta mais nada', () => {
    const r = repo(JSON.stringify(COM_ID('^AB-\\d+$')));
    const g = usar(gitFalso(REFS, 'para'));
    cortarSo(REFS);
    assert.deepEqual(lerConfigOrigin(r), { cfg: null, fonte: 'nenhuma', invalida: false, motivo: MOTIVO_ORIGIN_REFS_NAO_LIDAS });
    assert.equal(g.n(SHOW), 0);
  });

  test('config-git-parado-diz-o-motivo (cena 3): show que nunca responde ⇒ volta em 1 prazo, com o motivo do arquivo, sem gastar outro na listagem', () => {
    for (const config of [JSON.stringify(COM_ID('^AB-\\d+$')), undefined]) {
      const r = repo(config);
      const g = usar(gitFalso(SHOW, 'para'));
      cortarSo(SHOW);
      assert.deepEqual(lerConfigOrigin(r), { cfg: null, fonte: 'nenhuma', invalida: false, motivo: MOTIVO_ORIGIN_CONFIG_NAO_LIDA });
      assert.equal(g.n('ls-tree'), 0);
    }
  });

  test('config-git-parado-diz-o-motivo: o show do HEAD que não responde ⇒ aviso de que o git não leu, nunca "sem entrega.base"; o HEAD que respondeu e não tem o arquivo segue com o aviso de sempre', () => {
    const r = repo(undefined);
    const SEM_BASE = 'nenhuma base declarada (origin/HEAD e HEAD sem entrega.base): usa main';
    assert.deepEqual(lerBaseDaEntrega(r, entrega).avisos, [SEM_BASE]);
    usar(gitFalso(SHOW_HEAD, 'para'));
    cortarSo(SHOW_HEAD);
    assert.deepEqual(lerBaseDaEntrega(r, entrega).avisos, ['o git não leu harness.config.json do HEAD a tempo: a base não foi conferida com ele']);
    assert.equal(lerConfigHead(r), null);
    usar(gitFalso(SHOW_HEAD, 'falha'));
    assert.deepEqual(lerBaseDaEntrega(r, entrega).avisos, [SEM_BASE], 'falha que não é de prazo: como antes');
  });
});

describe('orcamento-do-processo', () => {
  test('orcamento-do-processo (cena 5): gitSeguro, 3 s e 4 chamadas de 1,2 s ⇒ a 3ª é cortada no que resta, a 4ª não abre processo, as duas com PRAZO_GIT', () => {
    const r = repo('{}');
    const { prazos } = relogio(1200);
    definirOrcamentoGit(3000);
    assert.deepEqual([1, 2, 3, 4].map(() => codigo(() => gitSeguro(['rev-parse', 'HEAD'], r))), ['ok', 'ok', PRAZO_GIT, PRAZO_GIT]);
    assert.deepEqual(prazos, [3000, 1800, 600]);
    assert.deepEqual(lerConfigOrigin(r).motivo, MOTIVO_ORIGIN_REFS_NAO_LIDAS, 'esgotado: nunca "sem refs"');
    assert.equal(prazos.length, 3);
  });

  test('orcamento-do-processo (cena 6): o git do CLI do loop, por raizPrincipal ⇒ o mesmo; a causa diz que o git não executou, e a sonda de "não é repositório" também não abre processo', () => {
    const r = repo('{}');
    const { prazos } = relogio(1200);
    definirOrcamentoGit(3000);
    assert.deepEqual([raizPrincipal(r), raizPrincipal(r)], [r, r]);
    for (const vez of ['3ª', '4ª']) {
      assert.throws(() => raizPrincipal(r), (e) => {
        assert.equal(e.erro, 'git_indisponivel', vez);
        assert.ok(e.message.includes(PRAZO_GIT), e.message);
        return true;
      });
    }
    assert.deepEqual(prazos, [3000, 1800, 600]);
  });

  test('orcamento-do-processo: a sonda de "não é repositório" recebe o que resta: git que falha rápido e depois para ⇒ git_indisponivel, sem ficar preso', () => {
    const r = repo('{}');
    const g = usar(gitFalso('--git-common-dir', 'falha'));
    const prazos = espiar();
    performance.now = () => 1000;
    definirOrcamentoGit(3000);
    assert.throws(() => raizPrincipal(r), (e) => e.erro === 'git_indisponivel');
    assert.deepEqual(prazos, [3000, 3000]);
    assert.equal(g.n('--git-dir'), 1);
  });

  test('orcamento-do-processo (cena 7): o git de lib/git.mjs ⇒ o mesmo; raizDoRepo e branchAtual não abrem processo depois de esgotado', () => {
    const r = repo('{}');
    const { prazos } = relogio(1200);
    definirOrcamentoGit(3000);
    assert.deepEqual([1, 2, 3, 4].map(() => codigo(() => gitDaLib(['rev-parse', '--show-toplevel'], r))), ['ok', 'ok', PRAZO_GIT, PRAZO_GIT]);
    assert.deepEqual([raizDoRepo(r), branchAtual(r)], [r, null]);
    assert.deepEqual(prazos, [3000, 1800, 600]);
  });

  test('orcamento-do-processo: worktree list e config também saem do orçamento, e o aviso da lista segue com ETIMEDOUT', () => {
    const r = repo('{}');
    const { prazos } = relogio(1200);
    definirOrcamentoGit(1000);
    const preso = base.checkoutParaLer(r, 'GM-1');
    assert.deepEqual([preso.motivo, preso.aviso], ['sem_git', 'git worktree list falhou (ETIMEDOUT): leio da raiz']);
    assert.equal(base.checkoutParaLer(r, 'GM-1').aviso, preso.aviso, 'esgotado: o mesmo texto');
    assert.deepEqual(prazos, [1000]);
  });

  test('orcamento-do-processo: vale o menor dos dois; conta o relógio desde a definição, também fora do git; menos de 1 ms é esgotado; sem argumento, acaba', () => {
    const { prazos, anda } = relogio(0);
    const r = repo('{}');
    const pede = () => codigo(() => gitSeguro(['rev-parse', 'HEAD'], r));
    definirOrcamentoGit(9000);
    assert.equal(pede(), 'ok');
    anda(6000);
    assert.equal(pede(), 'ok');
    definirPrazoGit(700);
    assert.equal(pede(), 'ok');
    definirPrazoGit();
    anda(2998.5);
    assert.equal(pede(), 'ok');
    anda(0.5);
    assert.equal(pede(), 'ok');
    assert.deepEqual(prazos, [5000, 3000, 700, 1, 1]);
    anda(0.5);
    assert.equal(pede(), PRAZO_GIT);
    assert.equal(prazos.length, 5);
    definirOrcamentoGit();
    assert.equal(pede(), 'ok');
    assert.equal(prazos.at(-1), 5000);
  });

  test('orcamento-do-processo: o texto do erro diz o tempo (o prazo da chamada, ou o orçamento inteiro), e erro que não é de prazo passa como veio', () => {
    const estoura = () => { throw Object.assign(new Error('x'), { code: 'ETIMEDOUT' }); };
    const { anda } = relogio(0);
    definirPrazoGit(1500);
    assert.throws(() => comPrazoGit(estoura), { code: PRAZO_GIT, message: 'o git não respondeu em 1,5 s' });
    const outro = Object.assign(new Error('y'), { code: 'ENOENT' });
    assert.throws(() => comPrazoGit(() => { throw outro; }), (e) => e === outro && e.code === 'ENOENT');
    definirOrcamentoGit(3000);
    anda(3000);
    assert.throws(() => comPrazoGit(estoura), { code: PRAZO_GIT, message: 'o orçamento de 3 s para o git acabou: esta chamada não foi feita' });
  });
});

describe('sem-orcamento-igual', () => {
  /** Roda `expr` num processo próprio, com o git falso: as 3 cenas de 7 s correm ao mesmo tempo. */
  const filho = (g, expr) => new Promise((resolve) => {
    const url = (rel) => JSON.stringify(new URL(rel, import.meta.url).href);
    const codigoDoFilho = `import { raizPrincipal } from ${url('../scripts/loop.mjs')}; import { git } from ${url('../lib/git.mjs')}; import { gitSeguro } from ${url('../lib/config.mjs')};
      let r; try { r = ${expr}; } catch (e) { r = [e.code, e.message]; } process.stdout.write(JSON.stringify(r));`;
    cp.execFile(process.execPath, ['--input-type=module', '-e', codigoDoFilho], { cwd: GATES, encoding: 'utf8', env: { ...process.env, PATH: g.PATH } }, (e, out, err) => resolve(e ? `${e.message} ${err}` : JSON.parse(out)));
  });

  test('sem-orcamento-igual (cenas 8 e 9): git de 7 s ⇒ o do CLI do loop e o de lib/git.mjs esperam até o fim; gitSeguro é cortado em 5 s', async () => {
    const r = repo('{}');
    const [a, b, c] = [1, 2, 3].map(() => gitFalso('rev-parse', '7'));
    const [doLoop, daLib, seguro] = await Promise.all([
      filho(a, `raizPrincipal(${JSON.stringify(r)})`),
      filho(b, `git(['rev-parse', '--show-toplevel'], ${JSON.stringify(r)})`),
      filho(c, `gitSeguro(['rev-parse', 'HEAD'], ${JSON.stringify(r)})`),
    ]);
    assert.deepEqual([doLoop, a.fim()], [r, true]);
    assert.deepEqual([daLib, b.fim()], [r, true]);
    assert.deepEqual(seguro, [PRAZO_GIT, 'o git não respondeu em 5 s']);
  });

  test('sem-orcamento-igual: o prazo por chamada não chega ao git do CLI do loop nem ao de lib/git.mjs, nem definido por alguém', () => {
    const r = repo('{}');
    const prazos = espiar();
    definirPrazoGit(1234);
    assert.equal(raizPrincipal(r), r);
    assert.equal(raizDoRepo(r), r);
    assert.equal(branchAtual(r), 'main');
    assert.deepEqual(prazos, [null, null, null]);
  });
});

describe('prazo-reexportado-igual', () => {
  test('prazo-reexportado-igual (cena 10): definirPrazoGit de base-entrega.mjs vale para worktree list e para o config; sem argumento volta a 5 s', () => {
    assert.equal(base.definirPrazoGit, definirPrazoGit);
    assert.equal(base.PRAZO_GIT_PADRAO_MS, 5000);
    const r = repo(JSON.stringify(COM_ID('^AB-\\d+$')));
    const prazos = espiar();
    base.definirPrazoGit(1000);
    assert.equal(base.checkoutParaLer(r, 'AB-1').motivo, 'nenhum');
    assert.deepEqual(prazos, [1000, 1000, 1000]);
    base.esquecerWorktrees();
    base.definirPrazoGit();
    base.checkoutParaLer(r, 'AB-1');
    assert.deepEqual(prazos.slice(3), [5000, 5000, 5000]);
  });
});
