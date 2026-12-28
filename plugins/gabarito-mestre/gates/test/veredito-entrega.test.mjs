// GM-28 T9 (REQ-REG-7, #116): `loop.mjs veredito-entrega APROVADO|REPROVADO --sha --rodada --blocker --major --relatorio` e a leitura que o `entrega.mjs decidir` faz dele.
// Dois níveis, de propósito. O comando pelo CLI real (`loop.mjs`, processo filho) sobre repositório descartável, com poucos disparos por teste; o corpo do módulo EM PROCESSO (git falso que responde com a
// raiz e o HEAD dados, pasta de verdade para o relatório) onde há muitos casos pequenos, para a mutação morrer em fração grande do tempo do teste. A regra de leitura (`revisadoNoHead`) pela função, com eventos
// em ordem de tempo diferente da lista. O `decidir` (aviso, nunca recusa) é provado pelo CLI real do `entrega.mjs` em `entrega-cli.test.mjs`.
// MUTAÇÕES PRESCRITAS: `test/mutacoes/gm28-t9.json` (T9a a T9d do plano, mais uma por cláusula de cada regra nova), rodadas com `--test-name-pattern`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AVISO_SEM_REVIEW, avisoSemReview, revisadoNoHead, vereditoEntrega } from '../scripts/loop-veredito.mjs';
import { ambiente, bytesDoDiario, g, novoTmp, planoDe } from './_loop-cli-helpers.mjs';

const UM = planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }]);
const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);
const TEXTO = '# Review da entrega\n\nAPROVADO: nenhum BLOCKER nem MAJOR.\n';
const MIB = 1024 * 1024;
const ROOT = process.getuid?.() === 0; // o root lê tudo: o caso de arquivo sem acesso não existe para ele

// ─────────────────────────────────────────────────────────────── pelo CLI real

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

test('veredito-entrega-sha-errado: com git de verdade, o sha de antes do commit novo e o de outra branch recusam, sem gravar; o HEAD de agora grava', () => {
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
  for (const sha of [antigo, naLateral]) {
    const r = recusa(amb, args(amb, 'APROVADO', { sha }), 'sha_nao_e_head');
    assert.equal(r.j.head, head, 'a saída traz o HEAD de verdade');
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
    assert.match(r.j.mensagem, new RegExp(`blocker ${blocker}, major ${major}`), 'a mensagem diz a contagem');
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

test('veredito-entrega-relatorio-pelo-cli: ausente, por link, fora do repositório e nome acima de 200 recusam pelo CLI real, sem gravar; o caminho absoluto de dentro grava o relativo', () => {
  const amb = ambiente({ plano: UM });
  const fora = mkdtempSync(join(tmpdir(), 'rel-fora-'));
  writeFileSync(join(fora, 'r.md'), TEXTO);
  relatorio(amb, 'real/r.md');
  symlinkSync(join(amb.dir, 'real', 'r.md'), join(amb.dir, 'link.md'));
  relatorio(amb, `${'n'.repeat(201)}.md`);
  for (const [rel, erro] of [['nao_existe.md', 'relatorio_ausente'], ['link.md', 'relatorio_por_link'], [join(fora, 'r.md'), 'relatorio_fora_do_repositorio'], [`${'n'.repeat(201)}.md`, 'forma_invalida']]) {
    const r = recusa(amb, args(amb, 'APROVADO', { relatorio: rel }), erro);
    assert.match(r.j.mensagem, /nada foi gravado/, `${rel}: ${r.j.mensagem}`);
  }
  const ok = amb.cli(args(amb, 'APROVADO', { relatorio: join(amb.dir, 'real', 'r.md') }));
  assert.equal(ok.rc, 0, ok.out + ok.err);
  assert.equal(gravados(amb).at(-1).dados.relatorio, 'real/r.md');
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

test('veredito-entrega-entrega-e-plano: sem plano a entrega não tem onde gravar; branch que não é de entrega e sem --entrega recusa', () => {
  const semPlano = ambiente({ plano: null });
  relatorio(semPlano);
  recusa(semPlano, args(semPlano, 'APROVADO'), 'plano_ausente');
  const fora = ambiente({ plano: UM, branch: 'main' });
  relatorio(fora);
  recusa(fora, args(fora, 'APROVADO'), 'entrega_nao_inferida');
  assert.equal(fora.cli([...args(fora, 'APROVADO'), '--entrega', 'GM-10']).rc, 0, '--entrega diz a entrega e o HEAD é o do checkout');
});

// ─────────────────────────────────────────────────────────────── o corpo do módulo, em processo

class Falha extends Error { constructor(erro, mensagem, extra, rc) { super(mensagem); this.erro = erro; this.extra = extra; this.rc = rc; } }
const FLAGS = { sha: SHA_A, rodada: '1', blocker: '0', major: '0', relatorio: 'r.md' };
/** `deps` sobre uma pasta real: o git falso responde `topo` e `head`; `gravar` guarda o que o módulo gravaria. */
const emProcesso = (topo, { cwd = topo, head = SHA_A, saida } = {}) => {
  const gravacoes = [];
  const chamadas = [];
  const deps = {
    Falha, cwd, env: { AMBIENTE: 'injetado' }, contexto: () => ({ entrega: 'GM-10' }), carregarPlano: () => ({}),
    gravar: (c, plano, tipo, dados) => { gravacoes.push([tipo, dados]); return { tipo, ...dados }; },
    rodar: async (...a) => { chamadas.push(a); return saida ?? { rc: 0, stdout: `${topo}\n${head}\n`, stderr: '' }; },
  };
  return { deps, gravacoes, chamadas };
};
const pasta = () => realpathSync(mkdtempSync(join(tmpdir(), 'gm28-t9-')));
const arquivo = (topo, nome, texto = TEXTO) => { mkdirSync(join(topo, nome, '..'), { recursive: true }); writeFileSync(join(topo, nome), texto); };
/** O relatório pedido, pelo módulo: o que devolveu ou o código da recusa, e o que gravou. */
const tentar = async (topo, relatorioFlag, opcoes) => {
  const { deps, gravacoes } = emProcesso(topo, opcoes);
  try { return { feito: await vereditoEntrega(deps, ['APROVADO'], { ...FLAGS, relatorio: relatorioFlag }), gravacoes }; } catch (e) { return { erro: e.erro, mensagem: e.message, gravacoes }; }
};
const recusado = async (topo, relatorioFlag, erro, opcoes) => {
  const r = await tentar(topo, relatorioFlag, opcoes);
  assert.equal(r.erro, erro, `${relatorioFlag}: ${r.erro ?? 'gravou'} ${r.mensagem ?? ''}`);
  assert.match(r.mensagem, /nada foi gravado/, relatorioFlag);
  assert.equal(r.gravacoes.length, 0, `${relatorioFlag}: nada gravado`);
};
const aceito = async (topo, relatorioFlag, esperado, opcoes) => {
  const r = await tentar(topo, relatorioFlag, opcoes);
  assert.equal(r.erro, undefined, `${relatorioFlag}: ${r.erro} ${r.mensagem}`);
  assert.equal(r.feito.relatorio, esperado, relatorioFlag);
  assert.deepEqual(r.gravacoes.map(([t, d]) => [t, d.relatorio]), [['veredito.entrega', esperado]], 'grava o relativo');
};

test('veredito-entrega-sha-diferente-do-head: o sha só vale se for exatamente o HEAD que o git respondeu (40 e 64 hex); o erro diz os dois e traz o HEAD', async () => {
  const topo = pasta();
  arquivo(topo, 'r.md');
  for (const [sha, head] of [[SHA_A, SHA_B], [SHA_B, SHA_A], ['e'.repeat(64), 'f'.repeat(64)], [SHA_A, 'a'.repeat(64)], ['a'.repeat(64), SHA_A]]) {
    const { deps, gravacoes } = emProcesso(topo, { head });
    await assert.rejects(() => vereditoEntrega(deps, ['APROVADO'], { ...FLAGS, sha }), (e) => {
      assert.equal(e.erro, 'sha_nao_e_head');
      assert.ok(e.message.includes(`o sha ${sha.slice(0, 12)} não é o HEAD do checkout (${head.slice(0, 12)})`), e.message);
      assert.match(e.message, /nada foi gravado/);
      assert.equal(e.extra.head, head);
      return true;
    }, `${sha} contra ${head}`);
    assert.equal(gravacoes.length, 0);
  }
  for (const sha of [SHA_A, 'f'.repeat(64)]) {
    const { deps, gravacoes } = emProcesso(topo, { head: sha });
    await vereditoEntrega(deps, ['APROVADO'], { ...FLAGS, sha });
    assert.deepEqual(gravacoes.map(([t, d]) => [t, d.sha]), [['veredito.entrega', sha]]);
  }
});

test('veredito-entrega-relatorio-ausente-e-vazio: arquivo que não existe (no fim, no meio ou sob um arquivo), vazio ou só branco recusa; com texto passa', async () => {
  const topo = pasta();
  arquivo(topo, 'vazio.md', '');
  arquivo(topo, 'branco.md', ' \n\t\r\n ');
  arquivo(topo, 'ok.md', 'x');
  for (const [rel, erro] of [['nao_existe.md', 'relatorio_ausente'], ['pasta/nao/existe.md', 'relatorio_ausente'], ['vazio.md/dentro', 'relatorio_ausente'], ['vazio.md', 'relatorio_vazio'], ['branco.md', 'relatorio_vazio']]) await recusado(topo, rel, erro);
  await aceito(topo, 'ok.md', 'ok.md');
});

test('veredito-entrega-relatorio-tipo-e-tamanho: pasta e a raiz do checkout não são arquivo; o teto é 1 MiB inclusive', async () => {
  const topo = pasta();
  mkdirSync(join(topo, 'pasta'));
  arquivo(topo, 'grande.md', 'x'.repeat(MIB + 1));
  arquivo(topo, 'exato.md', 'x'.repeat(MIB));
  for (const [rel, erro] of [['pasta', 'relatorio_nao_e_arquivo'], ['.', 'relatorio_nao_e_arquivo'], ['grande.md', 'relatorio_grande']]) await recusado(topo, rel, erro);
  await aceito(topo, 'exato.md', 'exato.md');
});

test('veredito-entrega-relatorio-fora-e-link: fora da raiz do checkout (absoluto, ../, a própria pasta de cima) e qualquer link no caminho (último nome, meio, primeiro, para dentro ou para fora) recusam; `..nome` dentro passa', async () => {
  const topo = pasta();
  const fora = pasta();
  arquivo(fora, 'r.md');
  arquivo(topo, 'real/r.md');
  arquivo(topo, 'fundo/a/r.md');
  arquivo(topo, '..oculto/r.md');
  symlinkSync(join(topo, 'real', 'r.md'), join(topo, 'link-dentro.md'));
  symlinkSync(join(fora, 'r.md'), join(topo, 'link-fora.md'));
  symlinkSync(join(topo, 'real'), join(topo, 'pasta-link'));
  symlinkSync(join(topo, 'real', 'r.md'), join(topo, 'real', 'link-no-fim.md'));
  symlinkSync(join(topo, 'fundo', 'a'), join(topo, 'fundo', 'ponte'));
  for (const rel of [join(fora, 'r.md'), '../fora.md', fora, '..', '../..']) await recusado(topo, rel, 'relatorio_fora_do_repositorio');
  for (const rel of ['link-dentro.md', 'link-fora.md', 'pasta-link/r.md', 'real/link-no-fim.md', 'fundo/ponte/r.md']) await recusado(topo, rel, 'relatorio_por_link');
  await aceito(topo, '..oculto/r.md', '..oculto/r.md');
});

test('veredito-entrega-relatorio-sem-acesso: pasta que não deixa olhar e arquivo que não deixa ler recusam com o código próprio', { skip: ROOT }, async () => {
  const topo = pasta();
  arquivo(topo, 'fechada/r.md');
  arquivo(topo, 'sem-leitura.md');
  chmodSync(join(topo, 'fechada'), 0o000);
  chmodSync(join(topo, 'sem-leitura.md'), 0o000);
  try {
    await recusado(topo, 'fechada/r.md', 'relatorio_ilegivel');
    await recusado(topo, 'sem-leitura.md', 'relatorio_ilegivel');
  } finally {
    chmodSync(join(topo, 'fechada'), 0o755);
    chmodSync(join(topo, 'sem-leitura.md'), 0o644);
  }
});

test('veredito-entrega-relatorio-caminho-gravado: o relativo gravado parte da raiz do checkout, com `/`, venha o caminho absoluto, com `./`, com `a/../b` ou de uma subpasta', async () => {
  const topo = pasta();
  arquivo(topo, 'real/r.md');
  arquivo(topo, 'src/r.md');
  arquivo(topo, 'review.md');
  for (const rel of [join(topo, 'real', 'r.md'), './real/r.md', 'real/../real/r.md', 'real//r.md']) await aceito(topo, rel, 'real/r.md');
  // de uma subpasta: o relatório é buscado a partir do cwd e o caminho gravado parte do topo
  const sub = join(topo, 'src');
  await aceito(topo, 'r.md', 'src/r.md', { cwd: sub });
  await aceito(topo, '../review.md', 'review.md', { cwd: sub });
  await aceito(topo, '../real/r.md', 'real/r.md', { cwd: sub });
  await recusado(topo, '../../fora.md', 'relatorio_fora_do_repositorio', { cwd: sub });
  await recusado(topo, 'real/r.md', 'relatorio_ausente', { cwd: sub }); // o relativo é do cwd, não do topo
  // raiz de checkout com quebra de linha no nome: o git a imprime inteira, e o HEAD é só a última linha
  const comQuebra = join(pasta(), 'a\nb');
  arquivo(comQuebra, 'r.md');
  await aceito(comQuebra, 'r.md', 'r.md');
});

test('veredito-entrega-head-ilegivel-do-git: git que sai com erro, sem as 2 linhas ou com o HEAD fora da forma ⇒ head_ilegivel, sem gravar; o git roda no cwd, com o ambiente injetado', async () => {
  const topo = pasta();
  arquivo(topo, 'r.md');
  let ultimo;
  for (const saida of [
    { rc: 128, stdout: `${topo}\n${SHA_A}\n`, stderr: 'fatal' }, // o git falhou, mesmo com texto na saída
    { rc: -1, stdout: '', stderr: '' }, // estourou o prazo
    { rc: 0, stdout: `${SHA_A}\n`, stderr: '' }, // só 1 linha
    { rc: 0, stdout: '', stderr: '' },
    { rc: 0, stdout: `${topo}\nnao-e-um-sha\n`, stderr: '' },
    { rc: 0, stdout: `${topo}\n${SHA_A.toUpperCase()}\n`, stderr: '' },
  ]) {
    const { deps, gravacoes, chamadas } = emProcesso(topo, { saida });
    await assert.rejects(() => vereditoEntrega(deps, ['APROVADO'], FLAGS), (e) => e instanceof Falha && e.erro === 'head_ilegivel' && /nada foi gravado/.test(e.message), JSON.stringify(saida));
    assert.equal(gravacoes.length, 0);
    ultimo = chamadas.at(-1);
  }
  // o git roda com o argv de leitura, no cwd, com o ambiente injetado e prazo
  const [cmd, argv, opcoes] = ultimo;
  assert.deepEqual([cmd, argv, opcoes.env, typeof opcoes.timeoutMs], ['git', ['-C', topo, 'rev-parse', '--show-toplevel', 'HEAD'], { AMBIENTE: 'injetado' }, 'number']);
  // com a resposta boa, a raiz é a linha anterior ao HEAD
  await aceito(topo, 'r.md', 'r.md');
});

test('veredito-entrega-modulo-confere-a-forma-antes-de-tocar-em-deps: sem o despacho, posicional, flag, veredito, número e APROVADO com achado grave recusam sem ler a entrega nem o git', async () => {
  const deps = new Proxy({ Falha }, { get(alvo, k) { if (k === 'Falha') return alvo.Falha; throw new Error(`o módulo leu deps.${String(k)} antes de conferir a forma`); } });
  const ok = FLAGS;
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
