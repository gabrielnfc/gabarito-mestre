// GM-37 T2 (REQ-PAR-1): checkout, caminho e plano da entrega. Tudo em repositório git temporário real, com espaço no caminho.
import { describe, it, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync, rmSync, chmodSync, existsSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkoutParaLer, checkoutParaEscrever, dirDoPlano, acharWorktree, esquecerWorktrees, lerBlocos } from '../lib/base-entrega.mjs';
import { escolherPlanoJson } from '../dist/projeto.js';

const bases = [];
after(() => { for (const b of bases) rmSync(b, { recursive: true, force: true }); });
beforeEach(() => esquecerWorktrees());

const D1 = '2026-01-01T00:00:00Z';
const D2 = '2026-02-01T00:00:00Z';
const D3 = '2026-03-01T00:00:00Z';

const sh = (cwd, args, data) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], {
  cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, ...(data ? { GIT_COMMITTER_DATE: data, GIT_AUTHOR_DATE: data } : {}) },
}).trim();

/** Repositório com espaço no caminho, branch main e 1 commit. */
function novoRepo() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'gm37-t2-')));
  bases.push(base);
  const repo = join(base, 'meu repo');
  mkdirSync(repo);
  sh(repo, ['init', '-q', '-b', 'main']);
  writeFileSync(join(repo, 'README.md'), 'x\n');
  sh(repo, ['add', 'README.md']);
  sh(repo, ['commit', '-q', '-m', 'base'], D1);
  return { base, repo };
}
const wt = (repo, caminho, ...resto) => { mkdirSync(join(caminho, '..'), { recursive: true }); sh(repo, ['worktree', 'add', '-q', ...resto.slice(0, -1), caminho, resto.at(-1)]); return caminho; };
const planoEm = (dir, entrega, texto) => {
  const d = join(dir, '.harness', 'entregas', entrega);
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, 'plano.json'), texto);
  return join('.harness', 'entregas', entrega, 'plano.json');
};
const comita = (dir, rel, msg, data) => { sh(dir, ['add', rel]); sh(dir, ['commit', '-q', '-m', msg], data); };
const planoDir = (dir, entrega) => join(dir, '.harness', 'entregas', entrega);

describe('lerBlocos', () => {
  it('lê branch, HEAD solto, prunable e bare do git worktree list --porcelain', () => {
    const saida = 'worktree /a b\nHEAD 1\nbranch refs/heads/main\n\nworktree /c\nHEAD 2\ndetached\n\nworktree /d\nHEAD 3\nbranch refs/heads/x\nprunable gitdir file points to non-existent location\n';
    const b = lerBlocos(saida);
    assert.deepEqual(b.map((x) => [x.branch, x.prunable]), [['main', false], [null, false], ['x', true]]);
    assert.equal(b[0].caminho.endsWith('a b'), true);
  });
});

describe('contrato: onde se lê e onde se escreve', () => {
  it('principal-ganha: a entrega no principal e outra branch com o mesmo id numa worktree auxiliar ⇒ leitura e escrita no principal', () => {
    const { base, repo } = novoRepo();
    sh(repo, ['checkout', '-q', '-b', 'feat/GM-1-a']);
    const aux = wt(repo, join(base, 'aux dir'), '-b', 'fix/GM-1-b', 'main');
    const l = checkoutParaLer(repo, 'GM-1');
    assert.equal(l.motivo, 'principal');
    assert.equal(l.caminho, repo);
    assert.equal(l.aviso, null);
    const e = checkoutParaEscrever(repo, 'GM-1');
    assert.deepEqual([e.ok, e.caminho, e.motivo], [true, repo, 'principal']);
    assert.equal(dirDoPlano(repo, 'GM-1').dir, planoDir(repo, 'GM-1'));
    assert.notEqual(l.caminho, aux);
  });

  it('2a: só 1 secundário carrega e o plano.json só está nele ⇒ leitura e escrita nele', () => {
    const { base, repo } = novoRepo();
    const sec = wt(repo, join(base, 'sec dir'), '-b', 'feat/GM-5-x', 'main');
    comita(sec, planoEm(sec, 'GM-5', '{"v":1}'), 'plano', D2);
    const l = checkoutParaLer(repo, 'GM-5');
    assert.deepEqual([l.motivo, l.caminho, l.aviso], ['secundario', sec, null]);
    const e = checkoutParaEscrever(repo, 'GM-5');
    assert.deepEqual([e.ok, e.caminho, e.motivo], [true, sec, 'secundario']);
    const d = dirDoPlano(repo, 'GM-5');
    assert.deepEqual([d.dir, d.checkout, d.aviso], [planoDir(sec, 'GM-5'), sec, null]);
  });

  it('plano-so-na-raiz-com-secundario: entrega num secundário sem plano.json e plano só na raiz ⇒ dirDoPlano devolve a raiz, sem aviso e sem lançar', () => {
    const { base, repo } = novoRepo();
    const sec = wt(repo, join(base, 'sec dir'), '-b', 'feat/GM-5-x', 'main');
    comita(repo, planoEm(repo, 'GM-5', '{"v":1}'), 'plano na raiz', D2);
    const d = dirDoPlano(repo, 'GM-5');
    assert.deepEqual([d.dir, d.checkout, d.aviso, d.motivo], [planoDir(repo, 'GM-5'), repo, null, 'secundario_sem_plano']);
    assert.equal(checkoutParaEscrever(repo, 'GM-5').caminho, sec);
  });

  describe('plano-nos-dois-vale-o-mais-recente', () => {
    // raiz em main com o plano v1 (D1); o secundário nasce dali e muda para v2.
    function cena(dataSec, dataRaiz) {
      const { base, repo } = novoRepo();
      const rel = planoEm(repo, 'GM-5', '{"v":1}');
      comita(repo, rel, 'v1', D1);
      const sec = wt(repo, join(base, 'sec dir'), '-b', 'feat/GM-5-x', 'main');
      planoEm(sec, 'GM-5', '{"v":2}');
      if (dataSec !== null) comita(sec, rel, 'v2 no secundário', dataSec);
      if (dataRaiz !== null) { planoEm(repo, 'GM-5', '{"v":3}'); comita(repo, rel, 'v3 na raiz', dataRaiz); }
      return { repo, sec, rel };
    }
    const oraculo = (repo, sec, rel) => {
      const ms = (cwd) => { const t = sh(cwd, ['log', '-1', '--format=%ct', '--', rel]); return t === '' ? null : Number(t) * 1000; };
      const ents = [{ caminho: repo, plano: {}, planoCommitMs: ms(repo) }, { caminho: sec, plano: {}, planoCommitMs: ms(sec) }];
      return escolherPlanoJson(ents).caminho;
    };

    it('o do secundário é mais recente ⇒ o do secundário, sem aviso', () => {
      const { repo, sec, rel } = cena(D3, D2);
      const d = dirDoPlano(repo, 'GM-5');
      assert.deepEqual([d.checkout, d.motivo, d.aviso], [sec, 'mais_recente', null]);
      assert.equal(d.checkout, oraculo(repo, sec, rel));
    });

    it('o da raiz é mais recente ⇒ o da raiz, sem aviso', () => {
      const { repo, sec, rel } = cena(D2, D3);
      const d = dirDoPlano(repo, 'GM-5');
      assert.deepEqual([d.checkout, d.motivo, d.aviso], [repo, 'mais_recente', null]);
      assert.equal(d.checkout, oraculo(repo, sec, rel));
    });

    it('empate de data com commit nos dois ⇒ a raiz, e o aviso diz qual foi lida e que a data é a mesma', () => {
      const { repo, sec, rel } = cena(D2, D2);
      const d = dirDoPlano(repo, 'GM-5');
      assert.deepEqual([d.checkout, d.motivo], [repo, 'empate']);
      assert.match(d.aviso, new RegExp(`plano lido: o de ${repo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
      assert.ok(d.aviso.includes(sec));
      assert.match(d.aviso, /mesma data de commit/);
      assert.equal(d.checkout, oraculo(repo, sec, rel));
    });

    it('plano corrigido no secundário e ainda sem commit ⇒ a raiz, e o aviso diz que o outro tem mudança sem commit', () => {
      const { repo, sec, rel } = cena(null, null);
      const d = dirDoPlano(repo, 'GM-5');
      assert.deepEqual([d.checkout, d.motivo], [repo, 'empate']);
      assert.ok(d.aviso.includes(`plano lido: o de ${repo}`));
      assert.ok(d.aviso.includes(`o plano.json de ${sec} difere e tem mudança sem commit`));
      assert.equal(d.checkout, oraculo(repo, sec, rel));
    });

    it('sem data de commit na raiz (plano nunca commitado) ⇒ a raiz, mesma resposta do painel', () => {
      const { base, repo } = novoRepo();
      const rel = planoEm(repo, 'GM-5', '{"v":3}');
      const sec = wt(repo, join(base, 'sec dir'), '-b', 'feat/GM-5-x', 'main');
      planoEm(sec, 'GM-5', '{"v":2}');
      comita(sec, rel, 'v2', D3);
      const d = dirDoPlano(repo, 'GM-5');
      assert.equal(d.checkout, repo);
      assert.equal(d.motivo, 'empate');
      assert.ok(d.aviso.includes(`plano lido: o de ${repo}`) && d.aviso.includes(sec));
      assert.equal(d.checkout, oraculo(repo, sec, rel));
    });

    it('sem data de commit no secundário (plano só no disco dele, a raiz com commit) ⇒ a raiz, com aviso de mudança sem commit', () => {
      const { base, repo } = novoRepo();
      const sec = wt(repo, join(base, 'sec dir'), '-b', 'feat/GM-5-x', 'main');
      const rel = planoEm(repo, 'GM-5', '{"v":1}');
      comita(repo, rel, 'v1', D2);
      planoEm(sec, 'GM-5', '{"v":2}');
      const d = dirDoPlano(repo, 'GM-5');
      assert.deepEqual([d.checkout, d.motivo], [repo, 'empate']);
      assert.ok(d.aviso.includes(`o plano.json de ${sec} difere e tem mudança sem commit`));
      assert.equal(d.checkout, oraculo(repo, sec, rel));
    });

    it('bytes iguais nos dois ⇒ o do secundário, sem aviso', () => {
      const { base, repo } = novoRepo();
      const rel = planoEm(repo, 'GM-5', '{"v":1}');
      comita(repo, rel, 'v1', D1);
      const sec = wt(repo, join(base, 'sec dir'), '-b', 'feat/GM-5-x', 'main');
      const d = dirDoPlano(repo, 'GM-5');
      assert.deepEqual([d.checkout, d.aviso, d.motivo], [sec, null, 'secundario']);
    });
  });

  it('dirDoPlano-sem-checkout: nenhuma branch carrega a entrega ⇒ a raiz principal, sem aviso e sem lançar; escrever recusa com o estado do principal', () => {
    const { repo } = novoRepo();
    sh(repo, ['branch', 'feat/GM-9-mesclada']);
    const d = dirDoPlano(repo, 'GM-9');
    assert.deepEqual([d.dir, d.checkout, d.aviso, d.motivo], [planoDir(repo, 'GM-9'), repo, null, 'nenhum']);
    const l = checkoutParaLer(repo, 'GM-9');
    assert.deepEqual([l.motivo, l.caminho, l.aviso], ['nenhum', repo, null]);
    const e = checkoutParaEscrever(repo, 'GM-9');
    assert.equal(e.ok, false);
    assert.equal(e.motivo, 'nenhum');
    assert.equal(e.caminho, repo);
    assert.equal(e.principalBranch, 'main');
    assert.match(e.detalhe, /nenhum checkout tem a branch da entrega GM-9 \(o principal está em main\)/);
  });

  it('principal em HEAD solto e nenhum secundário ⇒ ler na raiz; escrever recusa com principalBranch nulo', () => {
    const { repo } = novoRepo();
    sh(repo, ['checkout', '-q', '--detach']);
    assert.equal(checkoutParaLer(repo, 'GM-9').caminho, repo);
    const e = checkoutParaEscrever(repo, 'GM-9');
    assert.deepEqual([e.ok, e.motivo, e.principalBranch], [false, 'nenhum', null]);
    assert.match(e.detalhe, /o principal está em HEAD solto/);
  });

  it('dirDoPlano-dois-secundarios: a raiz principal, sem lançar, com aviso com a lista; escrever recusa com a lista', () => {
    const { base, repo } = novoRepo();
    const s1 = wt(repo, join(base, 'um dir'), '-b', 'feat/GM-5-a', 'main');
    const s2 = wt(repo, join(base, 'dois dir'), '-b', 'feat/GM-5-b', 'main');
    const d = dirDoPlano(repo, 'GM-5');
    assert.deepEqual([d.dir, d.checkout, d.motivo], [planoDir(repo, 'GM-5'), repo, 'varios']);
    assert.ok(d.aviso.includes(s1) && d.aviso.includes(s2) && d.aviso.includes('feat/GM-5-a') && d.aviso.includes('feat/GM-5-b'));
    const l = checkoutParaLer(repo, 'GM-5');
    assert.deepEqual([l.motivo, l.caminho], ['varios', repo]);
    assert.equal(l.candidatos.length, 2);
    const e = checkoutParaEscrever(repo, 'GM-5');
    assert.deepEqual([e.ok, e.motivo, e.caminho], [false, 'varios', repo]);
    assert.ok(e.detalhe.includes(s1) && e.detalhe.includes(s2));
    assert.ok(!e.detalhe.includes('leio da raiz'), 'o detalhe é da recusa, não o aviso de leitura');
    assert.deepEqual(e.candidatos.map((c) => c.branch).sort(), ['feat/GM-5-a', 'feat/GM-5-b']);
  });

  it('o principal carrega e 2 secundários também ⇒ ainda o principal, sem aviso (linha 1 vale antes da 4)', () => {
    const { base, repo } = novoRepo();
    sh(repo, ['checkout', '-q', '-b', 'feat/GM-5-p']);
    wt(repo, join(base, 'um dir'), '-b', 'feat/GM-5-a', 'main');
    wt(repo, join(base, 'dois dir'), '-b', 'feat/GM-5-b', 'main');
    const l = checkoutParaLer(repo, 'GM-5');
    assert.deepEqual([l.motivo, l.aviso], ['principal', null]);
  });

  it('branch de task (wt/…) da entrega não é checkout da entrega', () => {
    const { base, repo } = novoRepo();
    wt(repo, join(base, 'task dir'), '-b', 'wt/GM-5-T1', 'main');
    const l = checkoutParaLer(repo, 'GM-5');
    assert.deepEqual([l.motivo, l.caminho, l.aviso], ['nenhum', repo, null]);
    assert.equal(checkoutParaEscrever(repo, 'GM-5').ok, false);
  });

  it('worktree-podre-nao-conta (checkout): secundário apagado à mão, ainda registrado ⇒ não é checkout da entrega', () => {
    const { base, repo } = novoRepo();
    const sec = wt(repo, join(base, 'sec dir'), '-b', 'feat/GM-5-x', 'main');
    rmSync(sec, { recursive: true, force: true });
    assert.match(sh(repo, ['worktree', 'list', '--porcelain']), /prunable/);
    const l = checkoutParaLer(repo, 'GM-5');
    assert.deepEqual([l.motivo, l.caminho, l.aviso], ['nenhum', repo, null]);
    assert.equal(checkoutParaEscrever(repo, 'GM-5').motivo, 'nenhum');
  });

  it('de subpasta do principal e de dentro de um secundário ⇒ a mesma resposta que da raiz', () => {
    const { base, repo } = novoRepo();
    const sec = wt(repo, join(base, 'sec dir'), '-b', 'feat/GM-5-x', 'main');
    comita(sec, planoEm(sec, 'GM-5', '{"v":1}'), 'plano', D2);
    mkdirSync(join(repo, 'sub pasta', 'fundo'), { recursive: true });
    for (const de of [join(repo, 'sub pasta', 'fundo'), sec, join(sec, '.harness')]) {
      assert.deepEqual(checkoutParaLer(de, 'GM-5').caminho, sec, de);
      assert.equal(checkoutParaEscrever(de, 'GM-5').caminho, sec, de);
    }
    // sem checkout da entrega: a raiz devolvida é a PRINCIPAL, mesmo perguntando de fora dela
    assert.equal(checkoutParaLer(join(repo, 'sub pasta'), 'GM-9').caminho, repo);
    assert.equal(checkoutParaLer(sec, 'GM-9').caminho, repo);
    assert.equal(dirDoPlano(sec, 'GM-9').dir, planoDir(repo, 'GM-9'));
    // e o plano só na raiz é achado de dentro do secundário
    const { base: b2, repo: r2 } = novoRepo();
    const s2 = wt(r2, join(b2, 'sec dir'), '-b', 'feat/GM-5-x', 'main');
    comita(r2, planoEm(r2, 'GM-5', '{"v":1}'), 'plano', D2);
    assert.equal(dirDoPlano(s2, 'GM-5').dir, planoDir(r2, 'GM-5'));
  });

  it('nunca lançam: pasta que não é repositório e pasta que não existe', () => {
    const fora = realpathSync(mkdtempSync(join(tmpdir(), 'gm37-t2-fora-')));
    bases.push(fora);
    for (const raiz of [fora, join(fora, 'nao existe')]) {
      const l = checkoutParaLer(raiz, 'GM-5');
      assert.deepEqual([l.caminho, l.motivo], [raiz, 'sem_git']);
      assert.ok(typeof l.aviso === 'string' && l.aviso.length > 0);
      const e = checkoutParaEscrever(raiz, 'GM-5');
      assert.deepEqual([e.ok, e.motivo, e.caminho], [false, 'sem_git', raiz]);
      const d = dirDoPlano(raiz, 'GM-5');
      assert.deepEqual([d.dir, d.motivo], [planoDir(raiz, 'GM-5'), 'sem_git']);
      assert.equal(acharWorktree(raiz, 'GM-5', 'T1'), null);
    }
  });
});

describe('acharWorktree', () => {
  it('caminho novo: registrado ⇒ achado com a branch dele (qualquer uma, HEAD solto: nula)', () => {
    const { repo } = novoRepo();
    const a = wt(repo, join(repo, '.harness', 'worktrees', 'GM-5', 'T1'), '-b', 'qualquer/coisa', 'main');
    const b = wt(repo, join(repo, '.harness', 'worktrees', 'GM-5', 'T2'), '--detach', 'main');
    assert.deepEqual(acharWorktree(repo, 'GM-5', 'T1'), { caminho: a, branch: 'qualquer/coisa', antiga: false });
    assert.deepEqual(acharWorktree(repo, 'GM-5', 'T2'), { caminho: b, branch: null, antiga: false });
  });

  it('antiga-de-head-solto-e-achada: worktree antiga em HEAD solto ⇒ achada', () => {
    const { repo } = novoRepo();
    const p = wt(repo, join(repo, '.harness', 'worktrees', 'T1'), '--detach', 'main');
    assert.deepEqual(acharWorktree(repo, 'GM-5', 'T1'), { caminho: p, branch: null, antiga: true });
  });

  it('antiga-de-head-solto-e-achada: worktree antiga em outra branch que não é de task ⇒ achada', () => {
    const { repo } = novoRepo();
    const p = wt(repo, join(repo, '.harness', 'worktrees', 'T1'), '-b', 'feature/outra', 'main');
    assert.deepEqual(acharWorktree(repo, 'GM-5', 'T1'), { caminho: p, branch: 'feature/outra', antiga: true });
  });

  it('antiga da própria entrega (wt/<entrega>-<task>) ⇒ achada', () => {
    const { repo } = novoRepo();
    const p = wt(repo, join(repo, '.harness', 'worktrees', 'T1'), '-b', 'wt/GM-5-T1', 'main');
    assert.deepEqual(acharWorktree(repo, 'GM-5', 'T1'), { caminho: p, branch: 'wt/GM-5-T1', antiga: true });
  });

  it('antiga-de-outra-entrega-nao: worktree antiga na branch wt/<outra>-<task> ⇒ nulo para esta entrega, achada pela outra', () => {
    const { repo } = novoRepo();
    const p = wt(repo, join(repo, '.harness', 'worktrees', 'T1'), '-b', 'wt/GM-6-T1', 'main');
    assert.equal(acharWorktree(repo, 'GM-5', 'T1'), null);
    assert.deepEqual(acharWorktree(repo, 'GM-6', 'T1'), { caminho: p, branch: 'wt/GM-6-T1', antiga: true });
  });

  it('antiga-de-outra-entrega-nao: wt/<entrega>-<outra task> na pasta de T1 não é "de outra entrega" para esta task', () => {
    const { repo } = novoRepo();
    const p = wt(repo, join(repo, '.harness', 'worktrees', 'T1'), '-b', 'wt/GM-5-T11', 'main');
    assert.deepEqual(acharWorktree(repo, 'GM-5', 'T1'), { caminho: p, branch: 'wt/GM-5-T11', antiga: true });
  });

  it('antiga-de-outra-entrega-nao: pasta sem registro no git ⇒ nulo (a antiga e a nova)', () => {
    const { repo } = novoRepo();
    mkdirSync(join(repo, '.harness', 'worktrees', 'T1'), { recursive: true });
    mkdirSync(join(repo, '.harness', 'worktrees', 'GM-5', 'T1'), { recursive: true });
    // uma worktree registrada com o mesmo nome de pasta em outro lugar não empresta o registro
    wt(repo, join(repo, '.harness', 'worktrees', 'GM-6', 'T1'), '-b', 'feat/x', 'main');
    assert.equal(acharWorktree(repo, 'GM-5', 'T1'), null);
  });

  it('a nova é achada com qualquer branch, inclusive a de task de outra entrega', () => {
    const { repo } = novoRepo();
    const p = wt(repo, join(repo, '.harness', 'worktrees', 'GM-5', 'T1'), '-b', 'wt/GM-6-T1', 'main');
    assert.deepEqual(acharWorktree(repo, 'GM-5', 'T1'), { caminho: p, branch: 'wt/GM-6-T1', antiga: false });
  });

  it('a nova vale antes da antiga quando as duas existem', () => {
    const { repo } = novoRepo();
    wt(repo, join(repo, '.harness', 'worktrees', 'T1'), '-b', 'feature/velha', 'main');
    const nova = wt(repo, join(repo, '.harness', 'worktrees', 'GM-5', 'T1'), '-b', 'feature/nova', 'main');
    assert.deepEqual(acharWorktree(repo, 'GM-5', 'T1'), { caminho: nova, branch: 'feature/nova', antiga: false });
  });

  it('nome-t11-nao-confunde: a entrega A tem T1 e T11 e a B tem T1 ⇒ as 3 achadas pela entrega e pela task certas', () => {
    const { repo } = novoRepo();
    const a1 = wt(repo, join(repo, '.harness', 'worktrees', 'A-1', 'T1'), '-b', 'wt/A-1-T1', 'main');
    const b1 = wt(repo, join(repo, '.harness', 'worktrees', 'B-2', 'T1'), '-b', 'wt/B-2-T1', 'main');
    const a11 = wt(repo, join(repo, '.harness', 'worktrees', 'A-1', 'T11'), '-b', 'wt/A-1-T11', 'main');
    // o git nomeia a 2ª T1 como T11: a prova de que o nome em .git/worktrees não serve
    assert.ok(existsSync(join(repo, '.git', 'worktrees', 'T11')));
    assert.deepEqual(acharWorktree(repo, 'A-1', 'T1'), { caminho: a1, branch: 'wt/A-1-T1', antiga: false });
    assert.deepEqual(acharWorktree(repo, 'B-2', 'T1'), { caminho: b1, branch: 'wt/B-2-T1', antiga: false });
    assert.deepEqual(acharWorktree(repo, 'A-1', 'T11'), { caminho: a11, branch: 'wt/A-1-T11', antiga: false });
    assert.equal(acharWorktree(repo, 'B-2', 'T11'), null);
  });

  it('task-com-forma-de-entrega: task antiga de id GM-9 é achada pelo registro; a pasta dela não é pasta de entrega', () => {
    const { repo } = novoRepo();
    const p = wt(repo, join(repo, '.harness', 'worktrees', 'GM-9'), '-b', 'wt/GM-5-GM-9', 'main');
    assert.deepEqual(acharWorktree(repo, 'GM-5', 'GM-9'), { caminho: p, branch: 'wt/GM-5-GM-9', antiga: true });
    // perguntar pela entrega GM-9: a pasta é worktree, não pasta de entrega, e não há worktree antiga "T1"
    assert.equal(acharWorktree(repo, 'GM-9', 'T1'), null);
  });

  it('worktree-podre-nao-conta: worktree apagada à mão, ainda no git worktree list, não é achada (nova e antiga)', () => {
    const { repo } = novoRepo();
    const n = wt(repo, join(repo, '.harness', 'worktrees', 'GM-5', 'T1'), '-b', 'wt/GM-5-T1', 'main');
    const a = wt(repo, join(repo, '.harness', 'worktrees', 'T2'), '-b', 'wt/GM-5-T2', 'main');
    rmSync(n, { recursive: true, force: true });
    rmSync(a, { recursive: true, force: true });
    assert.match(sh(repo, ['worktree', 'list', '--porcelain']), /prunable/);
    assert.equal(acharWorktree(repo, 'GM-5', 'T1'), null);
    assert.equal(acharWorktree(repo, 'GM-5', 'T2'), null);
  });

  it('pasta recriada sem registro depois de apagar à mão ⇒ nulo', () => {
    const { repo } = novoRepo();
    const n = wt(repo, join(repo, '.harness', 'worktrees', 'GM-5', 'T1'), '-b', 'wt/GM-5-T1', 'main');
    rmSync(n, { recursive: true, force: true });
    mkdirSync(n, { recursive: true });
    assert.equal(acharWorktree(repo, 'GM-5', 'T1'), null);
  });

  it('o principal não é worktree de task: a pasta da raiz nunca é achada', () => {
    const { repo } = novoRepo();
    assert.equal(acharWorktree(repo, '.', '.'), null);
  });

  it('de subpasta e de dentro de um secundário ⇒ acha a worktree sob a raiz principal', () => {
    const { base, repo } = novoRepo();
    const p = wt(repo, join(repo, '.harness', 'worktrees', 'GM-5', 'T1'), '-b', 'wt/GM-5-T1', 'main');
    const sec = wt(repo, join(base, 'sec dir'), '-b', 'feat/GM-5-x', 'main');
    mkdirSync(join(repo, 'sub'), { recursive: true });
    for (const de of [join(repo, 'sub'), sec, p]) {
      assert.deepEqual(acharWorktree(de, 'GM-5', 'T1'), { caminho: p, branch: 'wt/GM-5-T1', antiga: false }, de);
    }
  });
});

describe('a lista do git', () => {
  function gitFalso(base) {
    const real = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
    const pasta = join(base, 'bin falso');
    const log = join(base, 'git.log');
    mkdirSync(pasta, { recursive: true });
    writeFileSync(join(pasta, 'git'), `#!/bin/sh\necho "$@" >> '${log}'\nexec '${real}' "$@"\n`);
    chmodSync(join(pasta, 'git'), 0o755);
    return { pasta, contar: (re) => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter((l) => re.test(l)).length : 0) };
  }
  const comPath = (pasta, f) => {
    const antes = process.env.PATH;
    process.env.PATH = `${pasta}:${antes}`;
    try { return f(); } finally { process.env.PATH = antes; }
  };

  it('lista-lida-uma-vez: 21 chamadas de dirDoPlano no mesmo processo ⇒ 1 git worktree list', () => {
    const { base, repo } = novoRepo();
    wt(repo, join(base, 'sec dir'), '-b', 'feat/GM-5-x', 'main');
    const { pasta, contar } = gitFalso(base);
    comPath(pasta, () => {
      for (let i = 0; i < 21; i++) dirDoPlano(repo, 'GM-5');
      assert.equal(contar(/^worktree list/), 1);
      // outra raiz (outro repositório) é outra leitura
      const outro = novoRepo();
      dirDoPlano(outro.repo, 'GM-5');
      assert.equal(contar(/^worktree list/), 2);
      // as outras funções dividem a mesma leitura
      checkoutParaLer(repo, 'GM-5'); checkoutParaEscrever(repo, 'GM-5'); acharWorktree(repo, 'GM-5', 'T1');
      assert.equal(contar(/^worktree list/), 2);
    });
  });

  it('esquecerWorktrees(raiz): a leitura seguinte vê a worktree criada depois; sem esquecer, o processo segue com a lista antiga', () => {
    const { base, repo } = novoRepo();
    assert.equal(checkoutParaLer(repo, 'GM-5').motivo, 'nenhum');
    const sec = wt(repo, join(base, 'sec dir'), '-b', 'feat/GM-5-x', 'main');
    assert.equal(checkoutParaLer(repo, 'GM-5').motivo, 'nenhum');
    esquecerWorktrees(repo);
    assert.deepEqual([checkoutParaLer(repo, 'GM-5').motivo, checkoutParaLer(repo, 'GM-5').caminho], ['secundario', sec]);
    // esquecer outra raiz não toca esta
    const outro = novoRepo();
    wt(repo, join(base, 'sec2 dir'), '-b', 'feat/GM-5-y', 'main');
    esquecerWorktrees(outro.repo);
    assert.equal(checkoutParaLer(repo, 'GM-5').motivo, 'secundario');
    esquecerWorktrees();
    assert.equal(checkoutParaLer(repo, 'GM-5').motivo, 'varios');
  });

  it('o idPadrao também é lido 1 vez por raiz (o config de origin/HEAD não vai ao git a cada chamada)', () => {
    const { base, repo } = novoRepo();
    wt(repo, join(base, 'sec dir'), '-b', 'feat/GM-5-x', 'main');
    const { pasta, contar } = gitFalso(base);
    comPath(pasta, () => {
      checkoutParaLer(repo, 'GM-5');
      const depoisDa1 = contar(/for-each-ref/);
      for (let i = 0; i < 10; i++) checkoutParaLer(repo, 'GM-5');
      assert.equal(contar(/for-each-ref/), depoisDa1);
    });
  });

  it('git que falha ⇒ nada lança: ler na raiz com aviso, escrever recusa, worktree nula', () => {
    const { base, repo } = novoRepo();
    const pasta = join(base, 'bin ruim');
    mkdirSync(pasta);
    writeFileSync(join(pasta, 'git'), '#!/bin/sh\nexit 3\n');
    chmodSync(join(pasta, 'git'), 0o755);
    comPath(pasta, () => {
      const l = checkoutParaLer(repo, 'GM-5');
      assert.deepEqual([l.caminho, l.motivo], [repo, 'sem_git']);
      assert.match(l.aviso, /git worktree list falhou/);
      assert.equal(checkoutParaEscrever(repo, 'GM-5').ok, false);
      assert.equal(acharWorktree(repo, 'GM-5', 'T1'), null);
    });
  });
});

describe('bordas', () => {
  it('lerBlocos: a linha prunable sem motivo e o bloco bare são lidos', () => {
    const b = lerBlocos('worktree /a\nbare\n\nworktree /b\nHEAD 2\nbranch refs/heads/x\nprunable\n');
    assert.deepEqual(b.map((x) => [x.bare, x.prunable]), [[true, false], [false, true]]);
  });

  it('raiz por link simbólico: devolve a raiz como veio quando é o principal, e acha as worktrees', () => {
    const { base, repo } = novoRepo();
    const elo = join(base, 'elo');
    symlinkSync(repo, elo);
    sh(repo, ['checkout', '-q', '-b', 'feat/GM-1-a']);
    assert.equal(checkoutParaLer(elo, 'GM-1').caminho, elo);
    wt(repo, join(repo, '.harness', 'worktrees', 'GM-1', 'T1'), '-b', 'wt/GM-1-T1', 'main');
    esquecerWorktrees();
    assert.equal(acharWorktree(elo, 'GM-1', 'T1').caminho, join(elo, '.harness', 'worktrees', 'GM-1', 'T1'));
  });

  it('git que sai 0 sem imprimir worktree ⇒ sem_git com aviso, sem lançar', () => {
    const { base, repo } = novoRepo();
    const pasta = join(base, 'bin vazio');
    mkdirSync(pasta);
    writeFileSync(join(pasta, 'git'), '#!/bin/sh\nexit 0\n');
    chmodSync(join(pasta, 'git'), 0o755);
    const antes = process.env.PATH;
    process.env.PATH = `${pasta}:${antes}`;
    try {
      const l = checkoutParaLer(repo, 'GM-5');
      assert.deepEqual([l.motivo, l.caminho], ['sem_git', repo]);
      assert.match(l.aviso, /sem worktree na saída/);
    } finally { process.env.PATH = antes; }
  });

  it('worktree-podre-nao-conta: pasta apagada de worktree travada (lock não é prunable) também não é achada', () => {
    const { repo } = novoRepo();
    const p = wt(repo, join(repo, '.harness', 'worktrees', 'GM-5', 'T1'), '-b', 'wt/GM-5-T1', 'main');
    sh(repo, ['worktree', 'lock', p]);
    rmSync(p, { recursive: true, force: true });
    assert.doesNotMatch(sh(repo, ['worktree', 'list', '--porcelain']), /prunable/);
    assert.equal(acharWorktree(repo, 'GM-5', 'T1'), null);
  });

  it('antiga em branch que termina com -<task> mas não é de task (feature/foo-T1) ⇒ achada', () => {
    const { repo } = novoRepo();
    const p = wt(repo, join(repo, '.harness', 'worktrees', 'T1'), '-b', 'feature/foo-T1', 'main');
    assert.deepEqual(acharWorktree(repo, 'GM-5', 'T1'), { caminho: p, branch: 'feature/foo-T1', antiga: true });
  });

  it('idPadrao do repositório (origin/HEAD) manda, e esquecerWorktrees o relê', () => {
    const { base, repo } = novoRepo();
    const sec = wt(repo, join(base, 'sec dir'), '-b', 'feat/ABC1-x', 'main');
    const config = (idPadrao) => {
      writeFileSync(join(base, 'cfg.json'), JSON.stringify({ fluxo: { idPadrao } }));
      const blob = sh(repo, ['hash-object', '-w', join(base, 'cfg.json')]);
      const arv = execFileSync('git', ['mktree'], { cwd: repo, input: `100644 blob ${blob}\tharness.config.json\n`, encoding: 'utf8' }).trim();
      const c = sh(repo, ['commit-tree', arv, '-m', 'cfg']);
      sh(repo, ['update-ref', 'refs/remotes/origin/main', c]);
    };
    config('^[A-Z]{3}\\d$');
    sh(repo, ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main']);
    assert.deepEqual([checkoutParaLer(repo, 'ABC1').motivo, checkoutParaLer(repo, 'ABC1').caminho], ['secundario', sec]);
    config('^[A-Z]{4}\\d$');
    assert.equal(checkoutParaLer(repo, 'ABC1').motivo, 'secundario'); // lido 1 vez
    esquecerWorktrees(repo);
    assert.equal(checkoutParaLer(repo, 'ABC1').motivo, 'nenhum');
    config('^[A-Z]{3}\\d$');
    esquecerWorktrees();
    assert.equal(checkoutParaLer(repo, 'ABC1').motivo, 'secundario');
  });
});
