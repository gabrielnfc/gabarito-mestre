// GM-28 T8 (REQ-FLX-2, #136 item 1): `veredito <task> REPROVADO <rodada> <blocker> <major> --categorias a,b` grava `review.categorias` logo depois do `review.veredito`.
// A lista fechada vem de `CATEGORIAS_DE_ACHADO` (formas.ts, T1); o texto do revisor e de prompts.md traz a mesma lista. Lê o `dist` (o gate de mutação troca o `dist`).
// MUTAÇÕES PRESCRITAS: `test/mutacoes/gm28-t8.json` (T8a a T8d do plano, mais uma por cláusula da regra).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CATEGORIAS_DE_ACHADO } from '../dist/formas.js';
import { ambiente } from './_loop-cli-helpers.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));
const PLUGIN = join(AQUI, '..', '..');
const LISTA = [...CATEGORIAS_DE_ACHADO];

/** abrir → implementador → commit → concluir → revisor, com os achados da rodada 1 no disco. Devolve o ambiente pronto para o veredito. */
function noRevisor(task = 'T1') {
  const amb = ambiente();
  for (const a of [['abrir', task], ['iniciar', task, 'implementador']]) assert.equal(amb.cli(a).rc, 0, a.join(' '));
  amb.commitNaWt(task, `src/${task.toLowerCase()}.txt`);
  for (const a of [['concluir', task], ['iniciar', task, 'revisor']]) assert.equal(amb.cli(a).rc, 0, a.join(' '));
  mkdirSync(join(amb.wt(task), '.tmp-gabarito'), { recursive: true });
  writeFileSync(join(amb.wt(task), '.tmp-gabarito', 'review-r1.md'), '1. MAJOR src/t1.txt:1 achado\n');
  return amb;
}
/** Os arquivos do diário, byte a byte (nome e conteúdo): o "igual em bytes" da recusa. */
const bytesDoDiario = (amb) => readdirSync(amb.entregas).sort().filter((n) => n.startsWith('events.')).map((n) => `${n}\n${readFileSync(join(amb.entregas, n), 'utf8')}`).join('\n---\n');
const tipos = (amb) => amb.tipos().filter((t) => t.startsWith('review.'));
const REPROVA = (r = 1, b = 0, m = 2) => ['veredito', 'T1', 'REPROVADO', String(r), String(b), String(m)];

test('veredito-com-categoria: REPROVADO com 2 MAJOR e 2 categorias grava 2 eventos, o veredito igual ao de hoje e review.categorias com a rodada', () => {
  const amb = noRevisor();
  const r = amb.cli([...REPROVA(), '--categorias', 'teste_ausente,contrato']);
  assert.equal(r.rc, 0, r.out);
  assert.deepEqual(tipos(amb), ['review.veredito', 'review.categorias']);
  const [v, c] = amb.eventos().filter((e) => e.tipo.startsWith('review.'));
  assert.deepEqual(v.dados, { task: 'T1', veredito: 'REPROVADO', rodada: 1, blocker: 0, major: 2 }, 'a forma do veredito não muda');
  assert.deepEqual(c.dados, { task: 'T1', rodada: 1, categorias: ['teste_ausente', 'contrato'] });
  assert.equal(r.j.aviso?.some((a) => /categoria/.test(a)) ?? false, false, 'com a flag não há aviso de categoria');
  assert.deepEqual(r.j.categorias, { tipo: 'review.categorias', ...c.dados }, 'o retorno do comando traz o evento review.categorias gravado');
});

test('veredito-categoria-na-rodada-do-veredito: review.categorias leva a rodada do veredito, não 1', () => {
  const amb = noRevisor();
  assert.equal(amb.cli(REPROVA(1, 0, 1)).rc, 0);
  // rodada 2: a correção conclui, o revisor volta e os achados da rodada 2 estão no disco
  for (const a of [['reabrir', 'T1']]) assert.equal(amb.cli(a).rc, 0, a.join(' '));
  assert.equal(amb.cli(['iniciar', 'T1', 'correcao']).rc, 0);
  amb.commitNaWt('T1', 'src/t1b.txt', 'b\n');
  for (const a of [['concluir', 'T1'], ['iniciar', 'T1', 'revisor']]) assert.equal(amb.cli(a).rc, 0, a.join(' '));
  writeFileSync(join(amb.wt('T1'), '.tmp-gabarito', 'review-r2.md'), '1. BLOCKER src/t1.txt:1 achado\n');
  const r = amb.cli(['veredito', 'T1', 'REPROVADO', '2', '1', '0', '--categorias', 'escopo']);
  assert.equal(r.rc, 0, r.out);
  const c = amb.eventos().filter((e) => e.tipo === 'review.categorias');
  assert.deepEqual(c.map((e) => e.dados), [{ task: 'T1', rodada: 2, categorias: ['escopo'] }], 'BLOCKER sozinho (major 0) também grava');
});

test('veredito-sem-categoria-avisa: REPROVADO com BLOCKER ou MAJOR e sem a flag grava o veredito, avisa e não grava review.categorias', () => {
  for (const [b, m] of [[0, 2], [1, 0], [1, 1]]) {
    const amb = noRevisor();
    const r = amb.cli(REPROVA(1, b, m));
    assert.equal(r.rc, 0, r.out);
    assert.deepEqual(tipos(amb), ['review.veredito'], `blocker ${b} major ${m}`);
    const aviso = (r.j.aviso ?? []).filter((a) => /--categorias/.test(a));
    assert.equal(aviso.length, 1, JSON.stringify(r.j.aviso));
    assert.match(aviso[0], /versão seguinte/);
    assert.match(aviso[0], new RegExp(LISTA[0]));
    assert.match(aviso[0], /não se repete/, 'o aviso diz que o veredito gravado não se repete');
    assert.doesNotMatch(aviso[0], /repita/i, 'o aviso nunca manda repetir o veredito');
    // os avisos que já existiam (relatório e recibo do revisor ausentes) seguem na saída junto do da categoria
    assert.ok((r.j.aviso ?? []).some((a) => /^relatório ausente/.test(a)), `aviso do relatório sumiu: ${JSON.stringify(r.j.aviso)}`);
    assert.ok((r.j.aviso ?? []).some((a) => /^recibo ausente/.test(a)), `aviso do recibo sumiu: ${JSON.stringify(r.j.aviso)}`);
  }
});

test('veredito-segue-o-aviso: sem a flag na rodada 1, a repetição recusa e o próximo REPROVADO com a flag grava sem duplicar o veredito', () => {
  const amb = noRevisor();
  assert.equal(amb.cli(REPROVA(1, 0, 1)).rc, 0);
  const antes = bytesDoDiario(amb);
  const rep = amb.cli([...REPROVA(1, 0, 1), '--categorias', 'contrato']);
  assert.equal(rep.rc, 1, 'repetir a rodada 1 é transição inválida: o aviso não pode mandar isso');
  assert.equal(bytesDoDiario(amb), antes, 'a repetição não grava nada');
  // o que o aviso manda: no próximo REPROVADO (rodada 2) passar a flag
  assert.equal(amb.cli(['reabrir', 'T1']).rc, 0);
  assert.equal(amb.cli(['iniciar', 'T1', 'correcao']).rc, 0);
  amb.commitNaWt('T1', 'src/t1b.txt', 'b\n');
  for (const a of [['concluir', 'T1'], ['iniciar', 'T1', 'revisor']]) assert.equal(amb.cli(a).rc, 0, a.join(' '));
  writeFileSync(join(amb.wt('T1'), '.tmp-gabarito', 'review-r2.md'), '1. MAJOR src/t1.txt:1 achado\n');
  const r2 = amb.cli([...REPROVA(2, 0, 1), '--categorias', 'contrato']);
  assert.equal(r2.rc, 0, r2.out);
  const vereditos = amb.eventos().filter((e) => e.tipo === 'review.veredito').map((e) => e.dados.rodada);
  assert.deepEqual(vereditos, [1, 2], 'um veredito por rodada, nenhum em dobro');
  assert.equal(amb.eventos().filter((e) => e.tipo === 'review.categorias').length, 1);
});

test('veredito-sem-grave-nao-avisa-nem-grava: REPROVADO com 0 BLOCKER e 0 MAJOR (rodada 1) não pede categoria; com a flag, grava só o veredito', () => {
  const sem = noRevisor();
  const r1 = sem.cli(REPROVA(1, 0, 0));
  assert.equal(r1.rc, 0, r1.out);
  assert.deepEqual(tipos(sem), ['review.veredito']);
  assert.equal((r1.j.aviso ?? []).some((a) => /categoria/.test(a)), false, 'sem achado grave não há o que categorizar');
  const com = noRevisor();
  const r2 = com.cli([...REPROVA(1, 0, 0), '--categorias', 'contrato']);
  assert.equal(r2.rc, 0, r2.out);
  assert.deepEqual(tipos(com), ['review.veredito'], 'sem BLOCKER nem MAJOR a flag não grava categoria');
});

test('veredito-categoria-invalida: recusa e o diário fica igual em bytes (nem o veredito entra)', () => {
  const casos = {
    'fora da lista': 'livre',
    'a livre em 2º': 'contrato,livre',
    'outra caixa': 'Contrato',
    'flag vazia': '',
    'flag só com espaço': ' ',
    'espaço no meio': 'contrato, escopo',
    'espaço antes': ' contrato',
    'vírgula sobrando no fim': 'contrato,',
    'vírgula sobrando no começo': ',contrato',
    'duas vírgulas seguidas': 'contrato,,escopo',
    'só a vírgula': ',',
    'repetida': 'contrato,contrato',
    'repetida não vizinha': 'contrato,escopo,contrato',
    'seis categorias': 'teste_ausente,teste_passa_por_acidente,regra_de_acesso,regra_de_negocio,contrato,concorrencia',
    'nome herdado do protótipo': 'constructor',
  };
  for (const [nome, valor] of Object.entries(casos)) {
    const amb = noRevisor();
    const antes = bytesDoDiario(amb);
    const r = amb.cli([...REPROVA(), '--categorias', valor]);
    assert.equal(r.rc, 1, `${nome}: ${r.out}`);
    assert.equal(r.j?.ok, false, nome);
    assert.equal(r.j.erro, 'argumento_invalido', `${nome}: ${r.out}`);
    assert.match(r.j.mensagem, /nada foi gravado/, nome);
    assert.equal(bytesDoDiario(amb), antes, `${nome}: o diário mudou`);
  }
});

test('veredito-categoria-fora-da-lista: uma categoria fora da lista recusa e nem o veredito entra (caso único, curto)', () => {
  const amb = noRevisor();
  const antes = bytesDoDiario(amb);
  const r = amb.cli([...REPROVA(), '--categorias', 'livre']);
  assert.equal(r.rc, 1, r.out);
  assert.equal(r.j.erro, 'argumento_invalido');
  assert.equal(bytesDoDiario(amb), antes, 'o diário mudou');
});

test('veredito-categoria-5-vale: as 5 categorias (o teto) gravam, e cada uma das 9 vale sozinha', () => {
  const amb = noRevisor();
  const cinco = LISTA.slice(0, 5);
  const r = amb.cli([...REPROVA(), '--categorias', cinco.join(',')]);
  assert.equal(r.rc, 0, r.out);
  assert.deepEqual(amb.eventos().find((e) => e.tipo === 'review.categorias').dados.categorias, cinco);
  for (const c of LISTA) {
    const a = noRevisor();
    assert.equal(a.cli([...REPROVA(), '--categorias', c]).rc, 0, c);
    assert.deepEqual(a.eventos().find((e) => e.tipo === 'review.categorias').dados.categorias, [c], c);
  }
});

test('veredito-categoria-e-achados: sem o arquivo de achados a recusa vem antes do 1º evento, com a flag certa', () => {
  const amb = ambiente();
  for (const a of [['abrir', 'T1'], ['iniciar', 'T1', 'implementador']]) assert.equal(amb.cli(a).rc, 0);
  amb.commitNaWt('T1', 'src/t1.txt');
  for (const a of [['concluir', 'T1'], ['iniciar', 'T1', 'revisor']]) assert.equal(amb.cli(a).rc, 0);
  const antes = bytesDoDiario(amb);
  const r = amb.cli([...REPROVA(), '--categorias', 'contrato']);
  assert.equal(r.j.erro, 'achados_ausentes');
  assert.equal(bytesDoDiario(amb), antes, 'nem o veredito nem a categoria entram');
});

test('veredito-aprovado-ignora: APROVADO com a flag não grava categoria, nem recusa a flag inválida', () => {
  for (const valor of ['contrato', 'livre', '']) {
    const amb = ambiente();
    for (const a of [['abrir', 'T1'], ['iniciar', 'T1', 'implementador']]) assert.equal(amb.cli(a).rc, 0);
    amb.commitNaWt('T1', 'src/t1.txt');
    for (const a of [['concluir', 'T1'], ['iniciar', 'T1', 'revisor']]) assert.equal(amb.cli(a).rc, 0);
    const r = amb.cli(['veredito', 'T1', 'APROVADO', '1', '0', '0', '--categorias', valor]);
    assert.equal(r.rc, 0, `${valor}: ${r.out}`);
    assert.deepEqual(tipos(amb), ['review.veredito'], valor);
    assert.equal((r.j.aviso ?? []).some((a) => /categoria/.test(a)), false, 'APROVADO não avisa de categoria');
  }
});

test('veredito-categoria-invalida-mensagem-curta: a flag enorme recusa e a mensagem não a repete inteira', () => {
  const amb = noRevisor();
  const r = amb.cli([...REPROVA(), '--categorias', 'x'.repeat(5000)]);
  assert.equal(r.j.erro, 'argumento_invalido');
  assert.ok(r.j.mensagem.length < 800, `mensagem de ${r.j.mensagem.length} caracteres`);
});

test('veredito-aprovado-sem-flag-nao-avisa: APROVADO sem a flag grava só o veredito e não fala de categoria', () => {
  const amb = ambiente();
  for (const a of [['abrir', 'T1'], ['iniciar', 'T1', 'implementador']]) assert.equal(amb.cli(a).rc, 0);
  amb.commitNaWt('T1', 'src/t1.txt');
  for (const a of [['concluir', 'T1'], ['iniciar', 'T1', 'revisor']]) assert.equal(amb.cli(a).rc, 0);
  const r = amb.cli(['veredito', 'T1', 'APROVADO', '1', '0', '0']);
  assert.equal(r.rc, 0, r.out);
  assert.deepEqual(tipos(amb), ['review.veredito']);
  assert.equal((r.j.aviso ?? []).some((a) => /categoria/.test(a)), false);
});

test('veredito-flag-repetida-ou-sem-valor-e-uso: --categorias duas vezes ou sem valor sai com rc 2 e nada gravado', () => {
  const amb = noRevisor();
  const antes = bytesDoDiario(amb);
  for (const a of [[...REPROVA(), '--categorias', 'contrato', '--categorias', 'escopo'], [...REPROVA(), '--categorias']]) {
    const r = amb.cli(a);
    assert.equal(r.rc, 2, a.join(' '));
  }
  assert.equal(bytesDoDiario(amb), antes);
});

test('revisor-pede-categoria: o texto do papel e o de prompts.md trazem a lista inteira, igual à de formas.ts, e a flag', () => {
  for (const arq of [join(PLUGIN, 'agents', 'gabarito-revisor.md'), join(PLUGIN, 'reference', 'prompts.md')]) {
    const t = readFileSync(arq, 'utf8');
    const linhas = t.split('\n').filter((l) => /--categorias/.test(l));
    assert.ok(linhas.length >= 1, `${arq}: sem a flag --categorias`);
    // a lista do papel, na ordem de formas.ts, numa linha só: `a | b | c`
    const lista = LISTA.map((c) => `\`${c}\``).join(', ');
    assert.ok(t.includes(lista), `${arq}: a lista do papel difere da de formas.ts (esperado: ${lista})`);
    assert.match(t, /cada BLOCKER e MAJOR/, `${arq}: pede a categoria de cada BLOCKER e MAJOR`);
    // nenhuma categoria a mais ou a menos na linha da lista: o que está entre crases na mesma linha é a lista
    const linhaDaLista = t.split('\n').find((l) => l.includes(lista));
    const nomes = [...linhaDaLista.matchAll(/`([a-z_]+)`/g)].map((m) => m[1]).filter((n) => LISTA.includes(n));
    assert.deepEqual(nomes, LISTA, `${arq}: a linha da lista traz outro conjunto`);
  }
});
