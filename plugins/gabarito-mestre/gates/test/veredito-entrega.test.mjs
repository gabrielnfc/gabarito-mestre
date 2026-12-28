// GM-28 T9 (REQ-REG-7, #116): `loop.mjs veredito-entrega APROVADO|REPROVADO --sha --rodada --blocker --major --relatorio` e a leitura que o `entrega.mjs decidir` faz dele.
// O comando pelo CLI real (`loop.mjs`, processo filho) sobre repositório descartável; a regra de leitura (`revisadoNoHead`) pela função, com eventos em ordem de tempo diferente da lista.
// O `decidir` (aviso, nunca recusa) é provado pelo CLI real do `entrega.mjs` em `entrega-cli.test.mjs`.
// MUTAÇÕES PRESCRITAS: `test/mutacoes/gm28-t9.json` (T9a a T9d do plano, mais uma por cláusula de cada regra nova), rodadas com `--test-name-pattern`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AVISO_SEM_REVIEW, avisoSemReview, revisadoNoHead, vereditoEntrega } from '../scripts/loop-veredito.mjs';
import { ambiente, bytesDoDiario, g, novoTmp, planoDe } from './_loop-cli-helpers.mjs';

const UM = planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }]);
const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);
const TEXTO = '# Review da entrega\n\nAPROVADO: nenhum BLOCKER nem MAJOR.\n';

const gravados = (amb) => amb.eventos().filter((e) => e.tipo === 'veredito.entrega');
const relatorio = (amb, nome = 'review.md', texto = TEXTO) => {
  const arq = join(amb.dir, nome);
  mkdirSync(join(arq, '..'), { recursive: true });
  writeFileSync(arq, texto);
  return arq;
};
/** Os argumentos do comando; `o` troca cada valor (um `undefined` explícito tira a flag). */
const args = (amb, veredito, o = {}) => {
  const v = { sha: 'sha' in o ? o.sha : amb.topo(), rodada: '1', blocker: '0', major: '0', relatorio: 'review.md', ...o };
  return ['veredito-entrega', veredito, ...Object.entries(v).filter(([, x]) => x !== undefined).flatMap(([k, x]) => [`--${k}`, String(x)])];
};
/** O comando, e a prova de que uma recusa nada gravou. */
const recusa = (amb, argv, erro, rc = 1, opcoes) => {
  const antes = bytesDoDiario(amb);
  const r = amb.cli(argv, opcoes);
  assert.deepEqual([r.rc, r.j?.erro], [rc, erro], `${argv.join(' ')}: ${r.out}${r.err}`);
  assert.equal(r.j.ok, false);
  assert.deepEqual(bytesDoDiario(amb), antes, `${erro}: nada foi gravado`);
  return r;
};

test('veredito-entrega-grava: APROVADO do HEAD com relatório ⇒ evento com sha, rodada e contagem; REPROVADO grava os achados; a saída diz o que gravou', () => {
  const amb = ambiente({ plano: UM });
  relatorio(amb);
  const head = amb.topo();
  const r = amb.cli(args(amb, 'APROVADO', { rodada: 2 }));
  assert.equal(r.rc, 0, r.out + r.err);
  assert.equal(r.j.ok, true);
  assert.deepEqual([r.j.entrega, r.j.veredito, r.j.sha, r.j.rodada, r.j.blocker, r.j.major, r.j.relatorio], ['GM-10', 'APROVADO', head, 2, 0, 0, 'review.md']);
  const [ev] = gravados(amb);
  assert.deepEqual(ev.dados, { veredito: 'APROVADO', sha: head, rodada: 2, blocker: 0, major: 0, relatorio: 'review.md' });
  assert.deepEqual([ev.sessao, ev.agente], ['loop', 'orquestrador']);
  // REPROVADO leva a contagem como veio (1 BLOCKER e 2 MAJOR) e grava; REPROVADO só com MINOR (0 e 0) também grava
  const rep = amb.cli(args(amb, 'REPROVADO', { rodada: 3, blocker: 1, major: 2 }));
  assert.equal(rep.rc, 0, rep.out + rep.err);
  assert.deepEqual(gravados(amb).at(-1).dados, { veredito: 'REPROVADO', sha: head, rodada: 3, blocker: 1, major: 2, relatorio: 'review.md' });
  assert.equal(amb.cli(args(amb, 'REPROVADO', { rodada: 4 })).rc, 0, 'REPROVADO com 0 BLOCKER e 0 MAJOR (só MINOR) grava');
  assert.equal(gravados(amb).length, 3);
  // `--sessao` vale como veio
  assert.equal(amb.cli([...args(amb, 'APROVADO', { rodada: 5 }), '--sessao', 'S2']).rc, 0);
  assert.deepEqual(gravados(amb).filter((e) => e.dados.rodada === 5).map((e) => e.sessao), ['S2']);
});

test('veredito-entrega-sha-errado: sha que não é o HEAD recusa, sem gravar (commit antigo, commit de outra branch, sha que não existe, 64 hex)', () => {
  const amb = ambiente({ plano: UM });
  relatorio(amb);
  const antigo = amb.topo();
  g(amb.dir, 'commit', '-q', '--allow-empty', '-m', 'feat: depois do review');
  const head = amb.topo();
  assert.notEqual(antigo, head);
  const lateral = join(novoTmp('wt-'), 'w');
  g(amb.dir, 'worktree', 'add', '-q', '-b', 'lateral', lateral);
  g(lateral, 'commit', '-q', '--allow-empty', '-m', 'feat: so na lateral');
  const naLateral = g(lateral, 'rev-parse', 'HEAD').trim();
  for (const sha of [antigo, naLateral, SHA_A, 'f'.repeat(64)]) {
    const r = recusa(amb, args(amb, 'APROVADO', { sha }), 'sha_nao_e_head');
    assert.match(r.j.mensagem, new RegExp(head.slice(0, 12)), 'a mensagem mostra o HEAD de verdade');
    assert.match(r.j.mensagem, /nada foi gravado/);
  }
  assert.equal(amb.cli(args(amb, 'APROVADO', { sha: head })).rc, 0, 'o HEAD de agora grava');
});

test('veredito-entrega-sha-forma: sha fora da forma (12 hex, maiúsculas, 41, 63 e 65 hex) é argumento inválido, antes de olhar o git, sem gravar', () => {
  const amb = ambiente({ plano: UM });
  relatorio(amb);
  const head = amb.topo();
  for (const sha of [head.slice(0, 12), head.toUpperCase(), `${head}0`, 'a'.repeat(63), 'a'.repeat(65)]) recusa(amb, args(amb, 'APROVADO', { sha }), 'argumento_invalido');
});

test('veredito-entrega-aprovado-com-major: APROVADO com BLOCKER ou MAJOR recusa, com o código próprio, sem gravar', () => {
  const amb = ambiente({ plano: UM });
  relatorio(amb);
  for (const [blocker, major] of [[1, 0], [0, 1], [2, 3]]) {
    const r = recusa(amb, args(amb, 'APROVADO', { blocker, major }), 'aprovado_com_grave');
    assert.match(r.j.mensagem, /APROVADO/);
    assert.match(r.j.mensagem, /nada foi gravado/);
  }
});

test('veredito-entrega-reprovado-com-grave-grava: o mesmo número que recusa o APROVADO grava no REPROVADO; APROVADO com 0 e 0 grava', () => {
  const amb = ambiente({ plano: UM });
  relatorio(amb);
  for (const [blocker, major] of [[1, 0], [0, 1], [2, 3]]) assert.equal(amb.cli(args(amb, 'REPROVADO', { blocker, major })).rc, 0, `REPROVADO ${blocker}/${major} grava`);
  assert.equal(gravados(amb).length, 3);
  assert.equal(amb.cli(args(amb, 'APROVADO')).rc, 0, 'APROVADO com 0 e 0 grava');
  assert.equal(gravados(amb).length, 4);
});

test('veredito-entrega-relatorio: ausente, vazio, só branco, pasta, grande, fora do repositório, por link (arquivo, pasta e link para fora) e nome acima de 200 ⇒ recusa; dentro grava o caminho relativo', () => {
  const amb = ambiente({ plano: UM });
  const fora = mkdtempSync(join(tmpdir(), 'rel-fora-'));
  writeFileSync(join(fora, 'r.md'), TEXTO);
  relatorio(amb, 'vazio.md', '');
  relatorio(amb, 'branco.md', ' \n\t\n');
  relatorio(amb, 'real/r.md');
  relatorio(amb, 'grande.md', 'x'.repeat(1024 * 1024 + 1));
  mkdirSync(join(amb.dir, 'pasta'));
  symlinkSync(join(amb.dir, 'real', 'r.md'), join(amb.dir, 'link-dentro.md'));
  symlinkSync(join(fora, 'r.md'), join(amb.dir, 'link-fora.md'));
  symlinkSync(join(amb.dir, 'real'), join(amb.dir, 'pasta-link'));
  symlinkSync(join(amb.dir, 'real', 'r.md'), join(amb.dir, 'real', 'link-no-fim.md')); // link só no último nome, em pasta funda
  relatorio(amb, 'fundo/a/r.md');
  symlinkSync(join(amb.dir, 'fundo', 'a'), join(amb.dir, 'fundo', 'ponte')); // link no meio do caminho
  const casos = [
    ['nao_existe.md', 'relatorio_ausente'], ['vazio.md', 'relatorio_vazio'], ['branco.md', 'relatorio_vazio'], ['pasta', 'relatorio_nao_e_arquivo'], ['grande.md', 'relatorio_grande'],
    [join(fora, 'r.md'), 'relatorio_fora_do_repositorio'], ['../fora.md', 'relatorio_fora_do_repositorio'], [fora, 'relatorio_fora_do_repositorio'],
    ['link-dentro.md', 'relatorio_por_link'], ['link-fora.md', 'relatorio_por_link'], ['pasta-link/r.md', 'relatorio_por_link'], ['real/link-no-fim.md', 'relatorio_por_link'], ['fundo/ponte/r.md', 'relatorio_por_link'],
    [`${'n'.repeat(201)}.md`, 'forma_invalida'],
    ['..', 'relatorio_fora_do_repositorio'], ['.', 'relatorio_nao_e_arquivo'], ['vazio.md/dentro', 'relatorio_ausente'],
  ];
  relatorio(amb, `${'n'.repeat(201)}.md`);
  // sem acesso (só como usuário comum: o root lê tudo): a pasta que não deixa olhar e o arquivo que não deixa ler
  if (process.getuid?.() !== 0) {
    relatorio(amb, 'fechada/r.md');
    relatorio(amb, 'sem-leitura.md');
    chmodSync(join(amb.dir, 'fechada'), 0o000);
    chmodSync(join(amb.dir, 'sem-leitura.md'), 0o000);
    casos.push(['fechada/r.md', 'relatorio_ilegivel'], ['sem-leitura.md', 'relatorio_ilegivel']);
  }
  for (const [rel, erro] of casos) {
    const r = recusa(amb, args(amb, 'APROVADO', { relatorio: rel }), erro);
    assert.match(r.j.mensagem, /nada foi gravado/, `${rel}: ${r.j.mensagem}`);
  }
  if (process.getuid?.() !== 0) { chmodSync(join(amb.dir, 'fechada'), 0o755); chmodSync(join(amb.dir, 'sem-leitura.md'), 0o644); }
  // o caminho absoluto de dentro, com `./` e com `a/../b`, grava o relativo normalizado
  for (const rel of [join(amb.dir, 'real', 'r.md'), './real/r.md', 'real/../real/r.md']) {
    const r = amb.cli(args(amb, 'APROVADO', { relatorio: rel }));
    assert.equal(r.rc, 0, `${rel}: ${r.out}${r.err}`);
    assert.equal(gravados(amb).at(-1).dados.relatorio, 'real/r.md', rel);
  }
  // o teto é de 1 MiB inclusive: exatamente 1 MiB passa
  relatorio(amb, 'exato.md', 'x'.repeat(1024 * 1024));
  assert.equal(amb.cli(args(amb, 'APROVADO', { relatorio: 'exato.md' })).rc, 0);
});

test('veredito-entrega-relatorio-de-subpasta-e-de-worktree: o relativo gravado parte da raiz do checkout onde o comando roda; o HEAD é o desse checkout', () => {
  const amb = ambiente({ plano: UM });
  // de uma subpasta: o relatório e o HEAD são os mesmos, e o caminho gravado parte do topo, não do cwd
  relatorio(amb, 'src/r.md');
  relatorio(amb, 'review.md');
  const sub = join(amb.dir, 'src');
  assert.equal(amb.cli(args(amb, 'APROVADO', { relatorio: 'r.md' }), { cwd: sub }).rc, 0);
  assert.equal(gravados(amb).at(-1).dados.relatorio, 'src/r.md');
  assert.equal(amb.cli(args(amb, 'APROVADO', { relatorio: '../review.md' }), { cwd: sub }).rc, 0);
  assert.equal(gravados(amb).at(-1).dados.relatorio, 'review.md');
  recusa(amb, args(amb, 'APROVADO', { relatorio: '../../fora.md' }), 'relatorio_fora_do_repositorio', 1, { cwd: sub });
  // de uma worktree com HEAD próprio: a raiz principal e o cwd dão respostas diferentes
  const wt = join(novoTmp('wt-'), 'w');
  g(amb.dir, 'worktree', 'add', '-q', '-b', 'enabler/GM-10-wt', wt);
  writeFileSync(join(wt, 'novo.txt'), 'x\n');
  g(wt, 'add', 'novo.txt');
  g(wt, 'commit', '-q', '-m', 'feat: so na worktree');
  const headWt = g(wt, 'rev-parse', 'HEAD').trim();
  const headRaiz = amb.topo();
  assert.notEqual(headWt, headRaiz);
  writeFileSync(join(wt, 'rel-wt.md'), TEXTO);
  recusa(amb, args(amb, 'APROVADO', { sha: headRaiz, relatorio: 'rel-wt.md' }), 'sha_nao_e_head', 1, { cwd: wt });
  recusa(amb, args(amb, 'APROVADO', { sha: headWt, relatorio: join(amb.dir, 'review.md') }), 'relatorio_fora_do_repositorio', 1, { cwd: wt });
  const ok = amb.cli(args(amb, 'APROVADO', { sha: headWt, relatorio: 'rel-wt.md' }), { cwd: wt });
  assert.equal(ok.rc, 0, ok.out + ok.err);
  assert.deepEqual([gravados(amb).at(-1).dados.sha, gravados(amb).at(-1).dados.relatorio], [headWt, 'rel-wt.md']);
  // e da raiz, o sha da worktree não vale
  recusa(amb, args(amb, 'APROVADO', { sha: headWt }), 'sha_nao_e_head');
});

test('veredito-entrega-head-ilegivel: sem commit no HEAD o git não responde ⇒ recusa com o código próprio, sem gravar', () => {
  const amb = ambiente({ plano: UM });
  relatorio(amb);
  g(amb.dir, 'checkout', '-q', '--orphan', 'sem-commit');
  const r = recusa(amb, [...args(amb, 'APROVADO', { sha: SHA_A }), '--entrega', 'GM-10'], 'head_ilegivel');
  assert.match(r.j.mensagem, /nada foi gravado/);
});

test('veredito-entrega-forma: veredito, flags e números fora da forma recusam antes de ler a entrega, sem gravar', () => {
  const amb = ambiente({ plano: UM });
  relatorio(amb);
  recusa(amb, args(amb, 'aprovado'), 'argumento_invalido');
  recusa(amb, args(amb, 'TALVEZ'), 'argumento_invalido');
  for (const falta of ['sha', 'rodada', 'blocker', 'major', 'relatorio']) {
    const r = recusa(amb, args(amb, 'APROVADO', { [falta]: undefined }), 'uso', 2);
    assert.match(r.j.mensagem, new RegExp(`--${falta}`), `a mensagem diz qual flag falta: ${r.j.mensagem}`);
  }
  for (const rodada of ['0', '-1', '1.5', 'x', '01', '1000000000000000']) recusa(amb, args(amb, 'REPROVADO', { rodada }), 'argumento_invalido');
  for (const campo of ['blocker', 'major']) for (const v of ['-1', '1.5', 'x', '01', '1000000000000000']) recusa(amb, args(amb, 'REPROVADO', { [campo]: v }), 'argumento_invalido');
  // o limite de cada número: 1 a 15 dígitos, rodada ≥ 1 e blocker e major ≥ 0
  assert.equal(amb.cli(args(amb, 'REPROVADO', { rodada: 1, blocker: 0, major: 0 })).rc, 0);
  assert.equal(amb.cli(args(amb, 'REPROVADO', { rodada: '999999999999999', blocker: '999999999999999', major: '999999999999999' })).rc, 0);
  assert.equal(gravados(amb).length, 2);
});

test('veredito-entrega-modulo-confere-a-forma-antes-de-tocar-em-deps: sem o despacho, posicional, flag, veredito, número e APROVADO com achado grave recusam sem ler a entrega nem o git', async () => {
  class Falha extends Error { constructor(erro, mensagem, extra, rc) { super(mensagem); this.erro = erro; this.extra = extra; this.rc = rc; } }
  const deps = new Proxy({ Falha }, { get(alvo, k) { if (k === 'Falha') return alvo.Falha; throw new Error(`o módulo leu deps.${String(k)} antes de conferir a forma`); } });
  const ok = { sha: SHA_A, rodada: '1', blocker: '0', major: '0', relatorio: 'r.md' };
  const casos = [
    [[], ok, 'uso', 2], [['APROVADO', 'REPROVADO'], ok, 'uso', 2],
    ...['sha', 'rodada', 'blocker', 'major', 'relatorio'].map((k) => [['APROVADO'], { ...ok, [k]: undefined }, 'uso', 2]),
    [['APROVADO'], { ...ok, sha: true }, 'uso', 2],
    [['aprovado'], ok, 'argumento_invalido', 1], [['APROVADO'], { ...ok, sha: 'abc' }, 'argumento_invalido', 1], [['APROVADO'], { ...ok, rodada: '0' }, 'argumento_invalido', 1],
    [['APROVADO'], { ...ok, blocker: '-1' }, 'argumento_invalido', 1], [['APROVADO'], { ...ok, major: '1.5' }, 'argumento_invalido', 1],
    ...['01', '1000000000000000', 'x'].flatMap((v) => [[['APROVADO'], { ...ok, rodada: v }, 'argumento_invalido', 1], [['APROVADO'], { ...ok, blocker: v }, 'argumento_invalido', 1], [['APROVADO'], { ...ok, major: v }, 'argumento_invalido', 1]]),
    [['APROVADO'], { ...ok, sha: 'f'.repeat(65) }, 'argumento_invalido', 1], [['APROVADO'], { ...ok, sha: 'f'.repeat(41) }, 'argumento_invalido', 1], [['APROVADO'], { ...ok, sha: SHA_A.toUpperCase() }, 'argumento_invalido', 1],
    [['APROVADO'], { ...ok, blocker: '1' }, 'aprovado_com_grave', 1], [['APROVADO'], { ...ok, major: '2' }, 'aprovado_com_grave', 1],
  ];
  for (const [pos, flags, erro, rc] of casos) {
    await assert.rejects(() => vereditoEntrega(deps, pos, flags), (e) => e instanceof Falha && e.erro === erro && e.rc === (rc === 1 ? undefined : rc), `${JSON.stringify([pos, flags])}`);
  }
});

test('veredito-entrega-head-ilegivel-do-git: git que sai com erro, sem as 2 linhas ou com o HEAD fora da forma ⇒ head_ilegivel, sem gravar; o git roda no cwd, com o ambiente injetado', async () => {
  class Falha extends Error { constructor(erro, mensagem, extra, rc) { super(mensagem); this.erro = erro; this.extra = extra; this.rc = rc; } }
  const dir = mkdtempSync(join(tmpdir(), 'gm28-t9-'));
  writeFileSync(join(dir, 'r.md'), TEXTO);
  const chamadas = [];
  const gravacoes = [];
  const com = (saida) => ({
    Falha, cwd: dir, env: { AMBIENTE: 'injetado' }, contexto: () => ({ entrega: 'GM-10' }), carregarPlano: () => ({}), gravar: (...a) => { gravacoes.push(a); return {}; },
    rodar: async (...a) => { chamadas.push(a); return saida; },
  });
  const flags = { sha: SHA_A, rodada: '1', blocker: '0', major: '0', relatorio: 'r.md' };
  for (const saida of [
    { rc: 128, stdout: `${dir}\n${SHA_A}\n`, stderr: 'fatal' }, // o git falhou, mesmo com texto na saída
    { rc: -1, stdout: '', stderr: '' }, // estourou o prazo
    { rc: 0, stdout: `${SHA_A}\n`, stderr: '' }, // só 1 linha
    { rc: 0, stdout: '', stderr: '' },
    { rc: 0, stdout: `${dir}\nnao-e-um-sha\n`, stderr: '' },
    { rc: 0, stdout: `${dir}\n${SHA_A.toUpperCase()}\n`, stderr: '' },
  ]) {
    await assert.rejects(() => vereditoEntrega(com(saida), ['APROVADO'], flags), (e) => e instanceof Falha && e.erro === 'head_ilegivel' && /nada foi gravado/.test(e.message), JSON.stringify(saida));
  }
  assert.equal(gravacoes.length, 0);
  // o git roda com o argv de leitura, no cwd, com o ambiente injetado e prazo
  const [cmd, argv, opcoes] = chamadas.at(-1);
  assert.deepEqual([cmd, argv, opcoes.env, typeof opcoes.timeoutMs], ['git', ['-C', dir, 'rev-parse', '--show-toplevel', 'HEAD'], { AMBIENTE: 'injetado' }, 'number']);
  // com a resposta boa, o relatório parte do `cwd` e a raiz é a linha anterior ao HEAD
  const boa = await vereditoEntrega(com({ rc: 0, stdout: `${dir}\n${SHA_A}\n`, stderr: '' }), ['APROVADO'], flags).catch((e) => ({ erro: e.erro }));
  assert.deepEqual([boa.erro, boa.relatorio, boa.sha, gravacoes.length], [undefined, 'r.md', SHA_A, 1]);
});

test('veredito-entrega-entrega-e-plano: sem plano a entrega não tem onde gravar; branch que não é de entrega e sem --entrega recusa', () => {
  const semPlano = ambiente({ plano: null });
  relatorio(semPlano);
  recusa(semPlano, args(semPlano, 'APROVADO'), 'plano_ausente');
  const fora = ambiente({ plano: UM, branch: 'main' });
  relatorio(fora);
  recusa(fora, args(fora, 'APROVADO'), 'entrega_nao_inferida');
  assert.equal(fora.cli([...args(fora, 'APROVADO'), '--entrega', 'GM-10']).rc, 0, '--entrega diz a entrega e o HEAD é o do checkout');
});

// ─────────────────────────────────────────────────────────────── a leitura: `revisadoNoHead` e o texto do aviso

const ev = (sessao, seq, ts, veredito, sha = SHA_A, extra = {}) => ({
  sessao, seq, ts, tipo: 'veredito.entrega', dados: { veredito, sha, rodada: 1, blocker: 0, major: 0, relatorio: 'r.md', ...extra },
});
const T = (s) => `2026-12-27T10:00:${String(s).padStart(2, '0')}.000Z`;
/** O que a função devolve, ou o que ela lançou como texto: a leitura nunca pode lançar, e a asserção é quem cai. */
const seguro = (f) => { try { return f(); } catch (e) { return `lançou ${e?.message}`; } };

test('revisadoNoHead: só o APROVADO do sha do HEAD vale; sha antigo, outro tipo e HEAD ilegível não', () => {
  assert.equal(revisadoNoHead([ev('S1', 1, T(1), 'APROVADO')], SHA_A), true);
  assert.equal(revisadoNoHead([], SHA_A), false, 'sem evento');
  assert.equal(revisadoNoHead([ev('S1', 1, T(1), 'APROVADO', SHA_B)], SHA_A), false, 'APROVADO de sha antigo');
  assert.equal(revisadoNoHead([ev('S1', 1, T(1), 'REPROVADO')], SHA_A), false, 'REPROVADO do HEAD');
  assert.equal(revisadoNoHead([{ ...ev('S1', 1, T(1), 'APROVADO'), tipo: 'review.veredito' }], SHA_A), false, 'o veredito de task não é o da entrega');
  assert.equal(revisadoNoHead([ev('S1', 1, T(1), 'APROVADO')], null), false, 'HEAD ilegível');
  assert.equal(revisadoNoHead([ev('S1', 1, T(1), 'APROVADO')], undefined), false);
  assert.equal(revisadoNoHead([ev('S1', 1, T(1), 'APROVADO')], ''), false);
  // evento fora da forma (APROVADO com MAJOR, relatório absoluto) não prova nada
  assert.equal(revisadoNoHead([ev('S1', 1, T(1), 'APROVADO', SHA_A, { major: 1 })], SHA_A), false);
  assert.equal(revisadoNoHead([ev('S1', 1, T(1), 'APROVADO', SHA_A, { blocker: 1 })], SHA_A), false);
  assert.equal(revisadoNoHead([ev('S1', 1, T(1), 'APROVADO', SHA_A, { relatorio: '/etc/passwd' })], SHA_A), false);
  // diário que não se ordena (evento sem instante) nunca prova revisão, e não lança
  assert.equal(seguro(() => revisadoNoHead([{ ...ev('S1', 1, T(1), 'APROVADO'), ts: undefined }], SHA_A)), false);
});

test('revisadoNoHead-ultimo: do mesmo sha vale o ÚLTIMO por tempo, nunca pela posição na lista nem pela sessão', () => {
  const aprova = (sessao, seq, s) => ev(sessao, seq, T(s), 'APROVADO');
  const reprova = (sessao, seq, s) => ev(sessao, seq, T(s), 'REPROVADO');
  // APROVADO e depois REPROVADO: o HEAD não está revisado; nas duas ordens da lista e nas duas sessões
  assert.equal(revisadoNoHead([aprova('S1', 1, 1), reprova('S2', 1, 2)], SHA_A), false);
  assert.equal(revisadoNoHead([reprova('S2', 1, 2), aprova('S1', 1, 1)], SHA_A), false);
  assert.equal(revisadoNoHead([aprova('S2', 1, 1), reprova('S1', 1, 2)], SHA_A), false);
  assert.equal(revisadoNoHead([reprova('S1', 1, 2), aprova('S2', 1, 1)], SHA_A), false);
  // REPROVADO e depois APROVADO: revisado
  assert.equal(revisadoNoHead([reprova('S1', 1, 1), aprova('S2', 1, 2)], SHA_A), true);
  assert.equal(revisadoNoHead([aprova('S2', 1, 2), reprova('S1', 1, 1)], SHA_A), true);
  assert.equal(revisadoNoHead([aprova('S1', 2, 2), reprova('S1', 1, 1)].sort((a, b) => a.seq - b.seq), SHA_A), true);
  // um evento de outro sha, mais novo, não muda o do HEAD
  assert.equal(revisadoNoHead([aprova('S1', 1, 1), ev('S1', 2, T(2), 'REPROVADO', SHA_B)], SHA_A), true);
  assert.equal(revisadoNoHead([reprova('S1', 1, 1), ev('S1', 2, T(2), 'APROVADO', SHA_B)], SHA_A), false);
});

test('veredito-entrega-texto-do-aviso: a frase da spec, com o HEAD (12 caracteres) quando se conhece; sem HEAD diz que não o leu', () => {
  assert.equal(AVISO_SEM_REVIEW, 'sem review de entrega registrado; vira bloqueio na versão seguinte');
  assert.equal(avisoSemReview(SHA_A), `${AVISO_SEM_REVIEW} (HEAD ${'a'.repeat(12)})`);
  for (const ruim of [null, undefined, '', 7]) assert.equal(seguro(() => avisoSemReview(ruim)), `${AVISO_SEM_REVIEW} (HEAD ilegível)`, String(ruim));
});
