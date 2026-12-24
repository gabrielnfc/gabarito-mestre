// GM-33 T23 (REQ-CTX-1): `recibo --de <json>` e `recibo --de <json> --mensagem` (a forma e o corte). A cópia para a entrega e os avisos de `concluir` e `veredito`
// estão em loop-cli.test.mjs (pelo CLI real, com o diário relido); a guarda, em guarda-comandos.test.mjs. Mutações prescritas: test/mutacoes/gm33-t23.json.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync, readdirSync, symlinkSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ambiente, novoTmp } from './_loop-cli-helpers.mjs';
import { mensagemDoRecibo, textoDoRecibo, TETO_MENSAGEM } from '../scripts/loop-recibo.mjs';

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const RECIBO = { resultado: 'entregue', sha: 'a'.repeat(40), bloqueia: [], proxima: 'rodar o integrar da T3', relatorio: '.tmp-gabarito/relatorio-implementador-r1.md', faltou: ['a suíte não rodou'] };
const ACHADO = (nivel, texto = 'o gate cai com 2 tasks', arquivo = 'loop.mjs:12') => ({ nivel, texto, arquivo });

/** Pasta com o recibo gravado: devolve `{ amb, arq, r }` e o `r` do CLI. */
function comRecibo(recibo, args = []) {
  const amb = ambiente();
  const dir = novoTmp('recibo-');
  const arq = join(dir, 'recibo.json');
  writeFileSync(arq, typeof recibo === 'string' ? recibo : JSON.stringify(recibo));
  const antes = arvore(amb);
  const r = amb.cli(['recibo', '--de', arq, ...args], { cwd: dir });
  return { amb, dir, arq, r, antes };
}
/** O que há de arquivo e de evento: o `recibo` nunca muda nada disso. */
const arvore = (amb) => ({ eventos: amb.eventos().length, entrega: readdirSync(amb.entregas).sort().join(','), wts: existsSync(join(amb.dir, '.harness', 'worktrees')) ? readdirSync(join(amb.dir, '.harness', 'worktrees')).join(',') : '' });

describe('recibo --de: valida e devolve o texto', () => {
  test('recibo-de-nao-grava: o recibo válido devolve o texto e não grava evento, arquivo nem pasta', () => {
    const { amb, dir, r, antes } = comRecibo(RECIBO);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.equal(r.j.ok, true);
    assert.match(r.j.texto, /^resultado: entregue\nsha: a{40}\nproxima: rodar o integrar da T3\nrelatorio: \.tmp-gabarito\/relatorio-implementador-r1\.md\nfaltou: a suíte não rodou$/);
    assert.equal(r.j.bloqueia_total, 0);
    assert.deepEqual(arvore(amb), antes, 'nenhum evento, nenhum arquivo na entrega');
    assert.deepEqual(readdirSync(dir), ['recibo.json'], 'nada novo ao lado do recibo');
    // repetir dá o mesmo texto: não há efeito
    assert.equal(amb.cli(['recibo', '--de', join(dir, 'recibo.json')], { cwd: dir }).j.texto, r.j.texto);
  });

  test('recibo-uma-acao-por-linha: `proxima` com 2 linhas recusa, e cada campo fora da forma recusa por nome, sem gravar', () => {
    for (const proxima of ['rodar o integrar\nrodar o veredito', 'a\r\nb', 'a\u2028b']) {
      const { amb, r, antes } = comRecibo({ ...RECIBO, proxima });
      assert.equal(r.rc, 1, JSON.stringify(proxima));
      assert.equal(r.j.erro, 'recibo_invalido');
      assert.match(r.j.mensagem, /proxima/);
      assert.deepEqual(arvore(amb), antes);
    }
    for (const k of Object.keys(RECIBO)) {
      const { [k]: _fora, ...sem } = RECIBO;
      const { r } = comRecibo(sem);
      assert.equal(r.j.erro, 'recibo_invalido', `sem ${k}`);
      assert.match(r.j.mensagem, new RegExp(k));
    }
    assert.match(comRecibo({ ...RECIBO, token: 'x' }).r.j.mensagem, /token/);
  });

  test('recibo-invalido-recusa: o recibo válido passa e, em seguida, o recibo fora da forma recusa com rc 1 e a árvore intacta', () => {
    const { amb, dir, r: valido } = comRecibo(RECIBO);
    assert.equal(valido.rc, 0, valido.out + valido.err);
    const antes = arvore(amb);
    writeFileSync(join(dir, 'ruim.json'), JSON.stringify({ ...RECIBO, proxima: 'a\nb' }));
    const r = amb.cli(['recibo', '--de', join(dir, 'ruim.json')], { cwd: dir });
    assert.equal(r.rc, 1, r.out + r.err);
    assert.equal(r.j.erro, 'recibo_invalido');
    assert.deepEqual(arvore(amb), antes);
  });

  test('recibo-ausente-ilegivel-e-link: arquivo ausente, não JSON e link recusam com o erro de cada um', () => {
    const amb = ambiente();
    const dir = novoTmp('recibo-');
    assert.equal(amb.cli(['recibo', '--de', join(dir, 'nao-existe.json')], { cwd: dir }).j.erro, 'recibo_ausente');
    writeFileSync(join(dir, 'x.json'), '{"resultado":');
    assert.equal(amb.cli(['recibo', '--de', join(dir, 'x.json')], { cwd: dir }).j.erro, 'recibo_ilegivel');
    writeFileSync(join(dir, 'real.json'), JSON.stringify(RECIBO));
    symlinkSync(join(dir, 'real.json'), join(dir, 'link.json'));
    assert.equal(amb.cli(['recibo', '--de', join(dir, 'link.json')], { cwd: dir }).j.erro, 'recibo_ilegivel', 'o link não é arquivo comum');
    // forma do comando: sem --de, com posicional e --de vazio são uso (rc 2)
    for (const a of [['recibo'], ['recibo', 'T1', '--de', join(dir, 'real.json')], ['recibo', '--mensagem']]) assert.equal(amb.cli(a, { cwd: dir }).rc, 2, a.join(' '));
  });

  test('recibo-nao-corta-major: BLOCKER e MAJOR vão por inteiro no texto e na mensagem, mesmo acima do teto', () => {
    const achados = [ACHADO('BLOCKER', 'b'.repeat(300), 'a'.repeat(200)), ACHADO('MAJOR', 'm'.repeat(300), 'c'.repeat(200))];
    const longo = { ...RECIBO, bloqueia: achados, faltou: Array.from({ length: 8 }, (_, i) => `${i}`.repeat(200)) };
    const { r } = comRecibo(longo);
    assert.equal(r.rc, 0, r.out);
    for (const a of achados) assert.ok(r.j.texto.includes(`- ${a.nivel} ${a.texto} (${a.arquivo})`), `${a.nivel} inteiro no texto`);
    assert.equal(r.j.bloqueia_total, 2);
    const m = comRecibo(longo, ['--mensagem']).r;
    assert.equal(m.rc, 0, m.out);
    for (const a of achados) assert.ok(m.j.mensagem.includes(`${a.nivel} ${a.texto} (${a.arquivo})`), `${a.nivel} inteiro na mensagem`);
    // sem achado o mesmo tamanho é recusado: o teto vale
    const sem = comRecibo({ ...longo, bloqueia: [] }).r;
    assert.equal(sem.rc, 1);
    assert.equal(sem.j.erro, 'recibo_invalido');
  });

  test('recibo-bloqueia-inteiro: a linha de cada BLOCKER e MAJOR em `bloqueia` (texto 300, arquivo 200) vai inteira, com o arquivo, com e sem --mensagem', () => {
    const achados = [ACHADO('BLOCKER', 'b'.repeat(300), 'a'.repeat(200)), ACHADO('MAJOR', 'm'.repeat(300), 'c'.repeat(200))];
    for (const args of [[], ['--mensagem']]) {
      const { r } = comRecibo({ ...RECIBO, bloqueia: achados }, args);
      assert.equal(r.rc, 0, r.out);
      assert.deepEqual(r.j.bloqueia, achados.map((a) => `${a.nivel} ${a.texto} (${a.arquivo})`), `bloqueia inteiro ${args.join(' ')}`);
      for (const l of r.j.bloqueia) assert.ok(!l.includes('…') && l.endsWith(')'), 'sem corte e com o arquivo');
    }
  });

  test('recibo-teto-do-texto: o teto de 1.200 conta o texto devolvido, com os rótulos; só BLOCKER e MAJOR passam dele', () => {
    const cheio = { ...RECIBO, faltou: Array.from({ length: 5 }, () => 'f'.repeat(200)), proxima: 'p'.repeat(60) };
    // 1.200 de conteúdo cabe na forma, mas o texto devolvido leva os rótulos: o CLI recusa o que passa do teto no texto
    const limite = comRecibo(cheio).r;
    assert.equal(limite.j.erro, 'recibo_acima_do_teto', limite.out);
    const ok = comRecibo({ ...cheio, faltou: ['f'.repeat(200), 'f'.repeat(200)] }).r;
    assert.equal(ok.rc, 0, ok.out);
    assert.ok(ok.j.caracteres <= 1200);
    // com achado o texto passa do teto e não é cortado
    const comAchado = comRecibo({ ...cheio, bloqueia: [ACHADO('MAJOR')] }).r;
    assert.equal(comAchado.rc, 0, comAchado.out);
    assert.ok(comAchado.j.caracteres > 1200 || comAchado.j.texto.includes('- MAJOR '));
  });
});

describe('recibo --mensagem: até 400 caracteres', () => {
  test('mensagem-ate-400: a mensagem com os campos no máximo cabe em 400, com a `proxima` encurtada e o caminho do relatório inteiro', () => {
    const maximo = { ...RECIBO, resultado: 'r'.repeat(60), proxima: 'p'.repeat(300), relatorio: 'x'.repeat(200) };
    const { r } = comRecibo(maximo, ['--mensagem']);
    assert.equal(r.rc, 0, r.out);
    assert.ok(r.j.caracteres <= TETO_MENSAGEM, `${r.j.caracteres} caracteres`);
    assert.equal(Array.from(r.j.mensagem).length, r.j.caracteres);
    assert.ok(r.j.mensagem.includes('x'.repeat(200)), 'o caminho do relatório nunca é cortado');
    assert.ok(r.j.mensagem.includes(`sha ${'a'.repeat(12)}`));
    assert.ok(r.j.mensagem.endsWith('…'), 'a `proxima` é o que encurta');
    assert.ok(!r.j.mensagem.includes('\n'), 'uma linha só');
    // o que cabe não é encurtado
    const curta = comRecibo(RECIBO, ['--mensagem']).r;
    assert.ok(curta.j.mensagem.includes(RECIBO.proxima) && !curta.j.mensagem.includes('…'));
    assert.equal(curta.j.mensagem, 'entregue | sha aaaaaaaaaaaa | relatório .tmp-gabarito/relatorio-implementador-r1.md | próxima: rodar o integrar da T3');
  });

  test('mensagem-nao-grava-e-valida-a-forma: o comando só lê; recibo inválido recusa também com --mensagem', () => {
    const ruim = comRecibo({ ...RECIBO, proxima: 'a\nb' }, ['--mensagem']);
    assert.equal(ruim.r.j.erro, 'recibo_invalido');
    assert.deepEqual(arvore(ruim.amb), ruim.antes);
    const bom = comRecibo(RECIBO, ['--mensagem']);
    assert.deepEqual(arvore(bom.amb), bom.antes);
  });

  test('mensagem-pura: mensagemDoRecibo e textoDoRecibo são as funções que o CLI usa', () => {
    assert.equal(mensagemDoRecibo(RECIBO), 'entregue | sha aaaaaaaaaaaa | relatório .tmp-gabarito/relatorio-implementador-r1.md | próxima: rodar o integrar da T3');
    assert.match(textoDoRecibo({ ...RECIBO, bloqueia: [ACHADO('BLOCKER')] }), /bloqueia:\n- BLOCKER o gate cai com 2 tasks \(loop\.mjs:12\)\nproxima:/);
  });
});

describe('os papéis pedem o recibo', () => {
  const ler = (...p) => readFileSync(join(PLUGIN, ...p), 'utf8');
  const PEDIDO = 'Relatório e recibo: grave o relatório em `.tmp-gabarito/relatorio-<papel>-r<n>.md` e o recibo em `.tmp-gabarito/recibo-<papel>-r<n>.json` na sua worktree (`{resultado, sha, bloqueia, proxima, relatorio, faltou}`, `proxima` com UMA ação por linha), rode `recibo --de <o json>` do CLI do loop e devolva só o texto que ele imprime, no lugar do relatório de 25 linhas; `concluir` e `veredito` copiam os dois para a entrega e avisam o que faltar.';

  const NOTA = {
    implementador: '`<n>` é a entrega da task: 1 no primeiro `concluir`, 2 no seguinte.',
    revisor: '`<n>` é a rodada do veredito.',
  };

  test('papeis-pedem-recibo: implementador e revisor pedem o recibo em agents/ e em reference/prompts.md, com o mesmo texto; o spike roda como implementador', () => {
    const prompts = ler('reference', 'prompts.md');
    for (const papel of ['implementador', 'revisor']) {
      const pedido = `${PEDIDO.replaceAll('<papel>', papel)} ${NOTA[papel]}`;
      assert.ok(ler('agents', `gabarito-${papel}.md`).includes(pedido), `agents/gabarito-${papel}.md pede o recibo`);
      assert.equal(prompts.split(pedido).length - 1, 1, `reference/prompts.md pede o recibo do ${papel}, 1 vez`);
    }
    // o spike não tem comando próprio: na task do loop ele é despachado como implementador e entrega o recibo como ele
    const spike = 'Na task do loop o spike é despachado como implementador e entrega o relatório e o recibo como ele (`recibo --de` do CLI do loop); fora do loop vale a entrega acima.';
    assert.ok(ler('agents', 'gabarito-spike.md').includes(spike), 'agents/gabarito-spike.md');
    assert.equal(prompts.split(spike).length - 1, 1, 'reference/prompts.md: o spike, 1 vez');
    // o texto que manda rodar o `recibo` cita o comando na forma da linha de uso do CLI
    assert.ok(readFileSync(join(PLUGIN, 'gates', 'scripts', 'loop.mjs'), 'utf8').includes('recibo --de <json> [--mensagem]'), 'a linha de uso do CLI traz o `recibo`');
  });

  test('sombra-so-leitura-nao-grava: a Sombra continua só de leitura (Read, Glob, Grep) e não ganha pedido de recibo; o arquivo dela é o `.resposta.md` do `registrar`', () => {
    const sombra = ler('agents', 'gabarito-sombra.md');
    assert.match(sombra, /^tools: Read, Glob, Grep$/m, 'sem Write, Edit nem Bash');
    assert.doesNotMatch(sombra, /recibo|\.tmp-gabarito/i);
  });
});
