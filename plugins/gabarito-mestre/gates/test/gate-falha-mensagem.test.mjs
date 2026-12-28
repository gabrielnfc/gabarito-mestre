/**
 * GM-37 T10 (REQ-GAT-6): o relato do gate guarda a mensagem da falha (não só o nome do teste que caiu).
 * Toda saída de suíte vem do `node --test` de verdade (spec e TAP), gerada aqui, numa pasta temporária fora do repo.
 * Nenhum caso decide por relógio de parede.
 *
 * MUTAÇÕES: ver mutacoes/gm37-t10.json (T10a mensagem fora do relato, T10b teto de falhas, T10c teto de linhas, T10d mensagem no nome errado).
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { avaliar, falhas, detalheDaFalha } from '../scripts/gate-task.mjs';

const g = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
const RAIZ = mkdtempSync(join(tmpdir(), 'gate-falha-'));
const texto = (r) => r.relato.join('\n');

function repo() {
  const dir = mkdtempSync(join(RAIZ, 'repo-'));
  g(dir, 'init', '-q', '-b', 'main');
  g(dir, 'config', 'user.email', 't@t');
  g(dir, 'config', 'user.name', 't');
  g(dir, 'config', 'commit.gpgsign', 'false');
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'src/a.txt'), 'ORIG\n');
  g(dir, 'add', 'src/a.txt');
  g(dir, 'commit', '-q', '-m', 'chore: base');
  const base = g(dir, 'rev-parse', 'HEAD').trim();
  g(dir, 'checkout', '-q', '-b', 'wt/GM-10-3');
  writeFileSync(join(dir, 'src/b.txt'), 'b\n');
  g(dir, 'add', 'src/b.txt');
  g(dir, 'commit', '-q', '-m', 'feat(GM-10): x');
  return { dir, base };
}

let n = 0;
/** Escreve os arquivos de teste numa pasta nova e devolve o comando do node (sem o NODE_TEST_CONTEXT deste processo) e a saída real dele. */
function suiteNode(arquivos, reporter = 'spec') {
  const d = join(RAIZ, `s${++n}`);
  mkdirSync(d);
  const abs = Object.entries(arquivos).map(([nome, c]) => { writeFileSync(join(d, nome), c); return join(d, nome); });
  const cmd = `unset NODE_TEST_CONTEXT; node --test --test-reporter=${reporter} ${abs.map((f) => `'${f}'`).join(' ')}`;
  const { NODE_TEST_CONTEXT: _c, ...env } = process.env;
  const p = spawnSync('bash', ['-c', cmd], { encoding: 'utf8', env });
  return { cmd, out: `${p.stdout}${p.stderr}`, rc: p.status, d, abs };
}
const caiCom = (nome, expr) => `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest(${JSON.stringify(nome)}, () => { ${expr} });\n`;
const msgDe = (linhas) => `throw new Error(${JSON.stringify(linhas.join('\n'))});`;
const bytes = (ls) => ls.reduce((t, l) => t + Buffer.byteLength(l) + 1, 0);
/** O que vem depois de cada cabeçalho `falha i de N: nome (local)`, até o próximo cabeçalho ou a linha de resto. */
function porCabecalho(linhas) {
  const r = [];
  for (const l of linhas) {
    if (/^ {2}falha \d+ de \d+: /.test(l)) r.push({ cab: l, corpo: [] });
    else if (r.length && !/^ {2}mais \d+ falha/.test(l)) r.at(-1).corpo.push(l);
  }
  return r;
}

describe('gate-falha-mensagem', () => {
  test('gate-vermelho-traz-a-mensagem: node real (spec), 1 teste cai por assert.equal(2, 1) ⇒ nome, mensagem e arquivo:linha', async () => {
    const { dir, base } = repo();
    const s = suiteNode({ 'a.test.mjs': caiCom('x cai', 'assert.equal(2, 1);') });
    assert.equal(s.rc, 1);
    const r = await avaliar({ wt: dir, base, suites: [{ nome: 's', cmd: s.cmd }] });
    const t = texto(r);
    assert.equal(r.reprova, 1, t);
    assert.equal(r.relato.filter((l) => l.startsWith('FALHA ')).length, 1, 'uma linha FALHA, como hoje');
    assert.match(t, /FALHA +s rc=1 \([\d.]+s\): x cai$/m, 'a linha FALHA segue igual');
    const i = r.relato.findIndex((l) => l.startsWith('FALHA '));
    assert.match(r.relato[i + 1], /^ {2}falha 1 de 1: x cai \(.*a\.test\.mjs:3:\d+\)$/, 'o detalhe vem logo abaixo da linha FALHA');
    assert.ok(r.relato.slice(i + 1).some((l) => /^ {2}\| +2 !== 1$/.test(l)), `a mensagem da asserção: ${t}`);
  });

  test('gate-vermelho-tap-traz-a-mensagem: o mesmo em TAP, com o local vindo de location', () => {
    const s = suiteNode({ 'a.test.mjs': caiCom('x cai', 'assert.equal(2, 1);') }, 'tap');
    const f = falhas(s.out);
    assert.equal(f.trechos.length, 1);
    assert.equal(f.trechos[0].nome, 'x cai');
    assert.match(f.trechos[0].local, /a\.test\.mjs:3:\d+$/);
    const d = detalheDaFalha(s.out);
    assert.match(d[0], /^ {2}falha 1 de 1: x cai \(.*a\.test\.mjs:3:\d+\)$/);
    assert.ok(d.some((l) => /^ {2}\| +2 !== 1$/.test(l)), d.join('\n'));
    assert.ok(!d.some((l) => /duration_ms|^ {2}\| type:|location:/.test(l)), 'o ruído do YAML não entra');
  });

  test('gate-vermelho-aninhado-traz-a-mensagem: teste dentro de describe, em spec e em TAP, e o texto com acento inteiro', () => {
    const fonte = `import { test, describe } from 'node:test';\nimport assert from 'node:assert/strict';\ndescribe('grupo', () => { test('dentro', () => { assert.equal('ação', 'b'); }); });\n`;
    for (const rep of ['spec', 'tap']) {
      const s = suiteNode({ 'b.test.mjs': fonte }, rep);
      const d = detalheDaFalha(s.out);
      const por = porCabecalho(d);
      const dentro = por.find((x) => /: dentro \(/.test(x.cab));
      assert.ok(dentro, `${rep}: o teste aninhado tem cabeçalho:\n${d.join('\n')}`);
      assert.ok(dentro.corpo.some((l) => l.includes("'ação' !== 'b'")), `${rep}: ${dentro.corpo.join('\n')}`);
      if (rep === 'spec') assert.equal(por.length, 1, 'no spec só a folha entra (a suíte pai não é falha)');
    }
  });

  test('gate-vermelho-mesmo-nome-em-dois-arquivos: cada arquivo mostra a sua mensagem e o seu local', async () => {
    const { dir, base } = repo();
    const s = suiteNode({ 'um.test.mjs': caiCom('repetido', 'assert.equal(1, 2);'), 'dois.test.mjs': caiCom('repetido', 'assert.equal(3, 4);') });
    for (const rep of ['spec', 'tap']) {
      const x = suiteNode({ 'um.test.mjs': caiCom('repetido', 'assert.equal(1, 2);'), 'dois.test.mjs': caiCom('repetido', 'assert.equal(3, 4);') }, rep);
      const por = porCabecalho(detalheDaFalha(x.out));
      assert.equal(por.length, 2, `${rep}: duas falhas, mesmo nome`);
      const um = por.find((p) => /um\.test\.mjs/.test(p.cab));
      const dois = por.find((p) => /dois\.test\.mjs/.test(p.cab));
      assert.ok(um && dois, `${rep}: um local para cada arquivo`);
      assert.ok(um.corpo.some((l) => l.includes('1 !== 2')) && !um.corpo.some((l) => l.includes('3 !== 4')), `${rep} um`);
      assert.ok(dois.corpo.some((l) => l.includes('3 !== 4')) && !dois.corpo.some((l) => l.includes('1 !== 2')), `${rep} dois`);
    }
    const r = await avaliar({ wt: dir, base, suites: [{ nome: 's', cmd: s.cmd }] });
    assert.equal(r.reprova, 1);
    assert.equal(porCabecalho(r.relato).length, 2);
  });

  test('gate-mensagem-no-nome-certo: cada mensagem fica sob o nome do próprio teste (T10d)', () => {
    const fonte = `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\n`
      + `test('alfa', () => { assert.equal(1, 2); });\ntest('beta', () => { assert.equal('BBB', 'CCC'); });\ntest('gama', () => { assert.equal(7, 8); });\n`;
    for (const rep of ['spec', 'tap']) {
      const por = porCabecalho(detalheDaFalha(suiteNode({ 'c.test.mjs': fonte }, rep).out));
      assert.deepEqual(por.map((p) => p.cab.replace(/^ {2}falha \d+ de \d+: (\S+) .*$/, '$1')), ['alfa', 'beta', 'gama'], rep);
      const tem = (nome, txt) => por.find((p) => p.cab.includes(`: ${nome} (`)).corpo.some((l) => l.includes(txt));
      assert.ok(tem('alfa', '1 !== 2') && !tem('alfa', 'BBB') && !tem('alfa', '7 !== 8'), `${rep} alfa`);
      assert.ok(tem('beta', "'BBB' !== 'CCC'") && !tem('beta', '1 !== 2') && !tem('beta', '7 !== 8'), `${rep} beta`);
      assert.ok(tem('gama', '7 !== 8') && !tem('gama', '1 !== 2') && !tem('gama', 'BBB'), `${rep} gama`);
    }
  });

  test('gate-vermelho-corta-no-teto: 12 falhas com mensagem de 200 linhas ⇒ 8 no relato, cada uma com até 30 linhas e 2 KB, e uma linha com as de fora', async () => {
    const { dir, base } = repo();
    const longa = Array.from({ length: 200 }, (_, i) => `linha ${i}`);
    const fonte = `import { test } from 'node:test';\n${Array.from({ length: 12 }, (_, i) => `test('cai ${i}', () => { ${msgDe(longa)} });`).join('\n')}\n`;
    const s = suiteNode({ 'd.test.mjs': fonte });
    const r = await avaliar({ wt: dir, base, suites: [{ nome: 's', cmd: s.cmd }] });
    assert.equal(r.reprova, 1);
    const i = r.relato.findIndex((l) => l.startsWith('FALHA '));
    const detalhe = r.relato.slice(i + 1);
    const por = porCabecalho(detalhe);
    assert.equal(por.length, 8, 'só 8 falhas');
    assert.deepEqual(por.map((p) => p.cab.replace(/^ {2}falha (\d+) de (\d+): cai (\d+) .*$/, '$1/$2/$3')), ['1/12/0', '2/12/1', '3/12/2', '4/12/3', '5/12/4', '6/12/5', '7/12/6', '8/12/7']);
    for (const p of por) {
      const bloco = [p.cab, ...p.corpo];
      assert.ok(bloco.length <= 30, `${bloco.length} linhas`);
      assert.ok(bytes(bloco) <= 2048, `${bytes(bloco)} bytes`);
      assert.match(p.corpo.at(-1), /^ {2}\| \.\.\. cortado: mais \d+ linha\(s\)$/, 'a última linha diz que cortou');
    }
    assert.equal(detalhe.filter((l) => /^ {2}mais 4 falha\(s\) não mostrada\(s\) \(teto de 8\)$/.test(l)).length, 1, '4 ficaram de fora');
    assert.match(r.relato[i], /FALHA +s rc=1 .*: cai 0 \| cai 1 \| cai 2 \| cai 3 \| cai 4 \| cai 5 \| cai 6 \| cai 7$/, 'a linha FALHA segue com os 8 nomes');
  });

  test('gate-teto-de-falhas-no-limite: 8 falhas não dizem que ficou nada de fora; 9 deixam 1', () => {
    const uma = (i) => `test('cai ${i}', () => { assert.equal(${i}, -1); });`;
    const com = (k) => `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\n${Array.from({ length: k }, (_, i) => uma(i)).join('\n')}\n`;
    for (const rep of ['spec', 'tap']) {
      const oito = detalheDaFalha(suiteNode({ 'e.test.mjs': com(8) }, rep).out);
      assert.equal(porCabecalho(oito).length, 8, rep);
      assert.ok(!oito.some((l) => /não mostrada/.test(l)), `${rep}: 8 cabem inteiras`);
      const nove = detalheDaFalha(suiteNode({ 'e.test.mjs': com(9) }, rep).out);
      assert.equal(porCabecalho(nove).length, 8, rep);
      assert.equal(nove.filter((l) => l === '  mais 1 falha(s) não mostrada(s) (teto de 8)').length, 1, rep);
      assert.ok(nove.some((l) => l.includes('7 !== -1')) && !nove.some((l) => l.includes('8 !== -1')), `${rep}: as 8 primeiras, na ordem`);
    }
  });

  test('gate-teto-de-linhas-no-limite: bloco de 30 linhas inteiro; 31 corta e diz quantas ficaram', () => {
    const base = suiteNode({ 'f.test.mjs': caiCom('l', msgDe(['m0'])) }).out;
    const sonda = falhas(base).trechos[0].linhas.length; // corpo com 1 linha de mensagem
    // o corpo tem `sonda + (m - 1)` linhas com m linhas de mensagem; o bloco tem 1 (cabeçalho) + corpo
    const comLinhas = (total) => {
      const m = total - 1 - sonda + 1;
      const out = suiteNode({ 'f.test.mjs': caiCom('l', msgDe(Array.from({ length: m }, (_, i) => `m${i}`))) }).out;
      assert.equal(1 + falhas(out).trechos[0].linhas.length, total, 'a sonda acertou o tamanho do bloco');
      return detalheDaFalha(out);
    };
    for (const rep of ['spec']) {
      const trinta = comLinhas(30);
      assert.equal(trinta.length, 30, rep);
      assert.ok(!trinta.some((l) => /cortado/.test(l)), '30 linhas cabem inteiras');
      const trintaeuma = comLinhas(31);
      assert.equal(trintaeuma.length, 30, '31 viram 29 + a linha que diz o corte');
      assert.equal(trintaeuma.at(-1), '  | ... cortado: mais 2 linha(s)');
      assert.deepEqual(trintaeuma.slice(1, 24), comLinhas(30).slice(1, 24), 'o começo da mensagem é o mesmo');
    }
  });

  test('gate-teto-de-bytes-no-limite: 2048 bytes inteiros; 2049 cortam por linha inteira, sem quebrar acento', () => {
    const msg = (extra) => {
      // `extra` bytes de mensagem a mais, em linhas ascii de 200 e uma de resto; cada linha de continuação pesa len + 2 (recuo do node) + 4 (margem) + 1 (quebra)
      const ls = ['p'];
      let falta = extra;
      while (falta >= 207) { ls.push('a'.repeat(200)); falta -= 207; }
      if (falta >= 8) ls.push('b'.repeat(falta - 7));
      else if (falta > 0) { ls[ls.length - 1] += 'c'.repeat(falta); }
      return ls;
    };
    const medir = (extra) => {
      const out = suiteNode({ 'h.test.mjs': caiCom('b', msgDe(msg(extra))) }).out;
      const d = detalheDaFalha(out);
      return { d, b: bytes(d), bruto: bytes([`  falha 1 de 1: b (${falhas(out).trechos[0].local})`, ...falhas(out).trechos[0].linhas.map((l) => `  | ${l}`)]) };
    };
    const zero = medir(0).bruto;
    const alvo = (T) => { const m = medir(T - zero); assert.equal(m.bruto, T, `a sonda montou um bloco de ${T} bytes`); assert.ok(m.d.length <= 30, 'e dentro das 30 linhas'); return m; };
    const cabe = alvo(2048);
    assert.equal(cabe.b, 2048);
    assert.ok(!cabe.d.some((l) => /cortado/.test(l)), '2048 bytes cabem inteiros');
    const passa = alvo(2049);
    assert.ok(passa.b <= 2048, `${passa.b} bytes`);
    assert.match(passa.d.at(-1), /^ {2}\| \.\.\. cortado: mais \d+ linha\(s\)$/, '2049 corta');
    // acento: linhas só com 'é' (2 bytes cada) passam do teto; nada fica pela metade
    const acentos = Array.from({ length: 12 }, () => 'é'.repeat(150));
    const out = suiteNode({ 'i.test.mjs': caiCom('b', msgDe(acentos)) }).out;
    const d = detalheDaFalha(out);
    const texto2 = d.join('\n');
    assert.ok(!texto2.includes('\uFFFD'), 'nenhum caractere quebrado');
    assert.equal(Buffer.from(texto2, 'utf8').toString('utf8'), texto2);
    assert.ok(bytes(d) <= 2048, `${bytes(d)} bytes`);
    assert.ok(d.some((l) => l === `  |   ${'é'.repeat(150)}`), 'a linha com acento entra inteira');
    assert.ok(d.every((l) => !/^ {2}\| +é+$/.test(l) || l === `  |   ${'é'.repeat(150)}`), 'nenhuma linha de acento pela metade');
  });

  test('gate-linha-longa-corta-em-300-pontos-de-codigo: sem partir o par de um emoji', () => {
    const E = '  Error: '; // o node recua a mensagem e antepõe o tipo: a linha inteira é que tem 300 pontos
    const linhaDe = (carga) => detalheDaFalha(suiteNode({ 'j.test.mjs': caiCom('b', msgDe([carga])) }).out).find((x) => x.includes('xxxx'));
    assert.equal(linhaDe(`${'x'.repeat(300 - E.length - 1)}😀${'y'.repeat(50)}`), `  | ${E}${'x'.repeat(300 - E.length - 1)}😀`, 'o emoji é o ponto 300: entra inteiro');
    assert.equal(linhaDe(`${'x'.repeat(300 - E.length - 1)}z`), `  | ${E}${'x'.repeat(300 - E.length - 1)}z`, '300 pontos cabem');
    assert.equal(linhaDe(`${'x'.repeat(300 - E.length)}😀`), `  | ${E}${'x'.repeat(300 - E.length)}`, 'o emoji é o ponto 301: sai inteiro, sem meio par');
  });

  test('gate-sem-resumo-traz-40-linhas: a saída morre sem resumo ⇒ as últimas 40 linhas', async () => {
    const { dir, base } = repo();
    const r = await avaliar({ wt: dir, base, suites: [{ nome: 's', cmd: "i=1; while [ $i -le 100 ]; do echo \"saida $i\"; i=$((i+1)); done; exit 1" }] });
    assert.equal(r.reprova, 1);
    const i = r.relato.findIndex((l) => l.startsWith('FALHA '));
    assert.match(r.relato[i], /\[saída sem resumo de falhas\]$/);
    assert.match(r.relato[i], /: saida 96 \/ saida 97 \/ saida 98 \/ saida 99 \/ saida 100 \/ +\[/, 'a linha FALHA segue com as 6 de hoje');
    const detalhe = r.relato.slice(i + 1);
    assert.deepEqual(detalhe, Array.from({ length: 40 }, (_, k) => `  | saida ${61 + k}`), 'as 40 últimas, na ordem, e só elas');
  });

  test('gate-sem-resumo-limite-de-40: com 40 linhas vêm as 40; com 41, sem a primeira; saída vazia não traz detalhe', () => {
    const num = (k) => Array.from({ length: k }, (_, i) => `n${i + 1}`).join('\n');
    assert.deepEqual(detalheDaFalha(num(40)), Array.from({ length: 40 }, (_, i) => `  | n${i + 1}`));
    assert.deepEqual(detalheDaFalha(`${num(41)}\n`), Array.from({ length: 40 }, (_, i) => `  | n${i + 2}`));
    assert.deepEqual(detalheDaFalha(num(3)), ['  | n1', '  | n2', '  | n3']);
    assert.deepEqual(detalheDaFalha(''), ['  | ']);
  });

  test('gate-falha-sem-trecho-cai-nas-40-linhas: resumo node sem corpo de falha (saída só com o nome) também não perde a saída', () => {
    const out = ['✖ so nome (1ms)', 'ℹ tests 1', 'ℹ fail 1'].join('\n');
    assert.deepEqual(falhas(out).trechos, []);
    assert.deepEqual(detalheDaFalha(out), ['  | ✖ so nome (1ms)', '  | ℹ tests 1', '  | ℹ fail 1']);
  });

  test('gate-trecho-sem-linha-vazia-no-fim: a linha em branco que separa as falhas do node não entra no trecho', () => {
    const fonte = `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('p', () => { assert.equal(1, 2); });\ntest('q', () => { assert.equal(3, 4); });\n`;
    for (const rep of ['spec', 'tap']) {
      const out = suiteNode({ 'o.test.mjs': fonte }, rep).out;
      const f = falhas(out).trechos;
      assert.equal(f.length, 2, rep);
      for (const t of f) assert.notEqual(t.linhas.at(-1).trim(), '', `${rep}: ${t.nome} não termina em linha vazia`);
      for (const p of porCabecalho(detalheDaFalha(out))) assert.ok(p.corpo.length && !/^ {2}\| *$/.test(p.corpo.at(-1)), `${rep}: ${p.cab}`);
    }
  });

  test('gate-tap-sem-corpo-ou-cortado-nao-vira-trecho: not ok sem erro no YAML, ou YAML sem o fecho, cai nas 40 linhas', () => {
    const vazio = ['TAP version 13', 'not ok 1 - sem corpo', '  ---', '  duration_ms: 1', "  type: 'test'", "  location: '/x/y.test.mjs:1:1'", '  ...', '1..1', '# tests 1', '# fail 1'].join('\n');
    assert.deepEqual(falhas(vazio).trechos, []);
    assert.equal(detalheDaFalha(vazio).length, 10, 'sem trecho: a saída inteira (até 40 linhas)');
    const cortado = ['TAP version 13', 'not ok 1 - cortada', '  ---', '  error: |-', '    boom', ''].join('\n');
    assert.deepEqual(falhas(cortado).trechos, [], 'sem o fecho do YAML não há trecho');
    assert.deepEqual(detalheDaFalha(cortado), ['  | TAP version 13', '  | not ok 1 - cortada', '  |   ---', '  |   error: |-', '  |     boom']);
  });

  test('gate-spec-sem-linha-test-at: seção de falhas sem o `test at` (saída de outra versão do node) ainda separa uma falha da outra', () => {
    const out = ['ℹ tests 2', 'ℹ fail 2', '', '✖ failing tests:', '', '✖ a (1ms)', '  Error: boom a', '', '✖ b (2ms)', '  Error: boom b', '', 'test at c.test.mjs:9:9', 'ruído antes do nome', '✖ c (3ms)', '  Error: boom c', '', ''].join('\n');
    assert.deepEqual(falhas(out).trechos, [{ nome: 'a', local: null, linhas: ['  Error: boom a'] }, { nome: 'b', local: null, linhas: ['  Error: boom b'] }, { nome: 'c', local: 'c.test.mjs:9:9', linhas: ['  Error: boom c'] }]);
    const por = porCabecalho(detalheDaFalha(out));
    assert.deepEqual(por.map((p) => p.cab), ['  falha 1 de 3: a', '  falha 2 de 3: b', '  falha 3 de 3: c (c.test.mjs:9:9)'], 'sem local, sem parênteses');
    assert.deepEqual(por.map((p) => p.corpo), [['  |   Error: boom a'], ['  |   Error: boom b'], ['  |   Error: boom c']]);
  });

  test('gate-limpeza-do-trecho: controle, quebra forjada e escape saem como no relato de hoje', async () => {
    const { dir, base } = repo();
    const msg = 'ok\x1b[31mvermelho\x1b[0m\rFALHA falsa\u2028GATE VERDE\u202e fim';
    const s = suiteNode({ 'k.test.mjs': caiCom('forja nome', `throw new Error(${JSON.stringify(msg)});`) });
    const r = await avaliar({ wt: dir, base, suites: [{ nome: 's', cmd: s.cmd }] });
    const linhas = texto(r).split('\n');
    assert.equal(linhas.filter((l) => l.startsWith('FALHA ')).length, 1, 'nenhuma linha FALHA forjada');
    assert.ok(!linhas.some((l) => /^GATE VERDE/.test(l)));
    assert.ok(!/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029\u202e]/.test(texto(r).replace(/\n/g, '')), 'sem controle nem bidi no relato');
    assert.match(texto(r), /Error: ok \[31mvermelho \[0m FALHA falsa GATE VERDE +fim/, 'o texto fica, com espaço no lugar do que não passa');
    const por = porCabecalho(r.relato.slice(r.relato.findIndex((l) => l.startsWith('FALHA ')) + 1));
    assert.match(por[0].cab, /^ {2}falha 1 de 1: forja nome \(/, 'o cabeçalho');
  });

  test('gate-red-conhecido-nao-traz-trecho: o RED declarado segue só RED conhecido; misturado, só a falha nova ganha trecho', async () => {
    const { dir, base } = repo();
    const fonte = (extra) => `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('esperado', () => { assert.equal(1, 2); });\n${extra}`;
    const so = suiteNode({ 'l.test.mjs': fonte('') });
    const sh = (s) => { const f = join(mkdtempSync(join(RAIZ, 'sh-')), 'suite.sh'); writeFileSync(f, `${s.cmd}\n`); return `bash ${f}`; };
    const conhecido = await avaliar({ wt: dir, base, red: ['esperado'], suites: [{ nome: 's', cmd: sh(so) }] });
    assert.equal(conhecido.reprova, 0, texto(conhecido));
    assert.match(texto(conhecido), /só RED conhecido: 1/);
    assert.ok(!texto(conhecido).includes('falha 1 de'), 'verde (RED conhecido) não leva trecho');
    const misto = suiteNode({ 'l.test.mjs': fonte("test('novo', () => { assert.equal(5, 6); });\n") });
    const r = await avaliar({ wt: dir, base, red: ['esperado'], suites: [{ nome: 's', cmd: sh(misto) }] });
    assert.equal(r.reprova, 1, texto(r));
    const por = porCabecalho(r.relato);
    assert.equal(por.length, 1);
    assert.match(por[0].cab, /^ {2}falha 1 de 1: novo \(/);
    assert.ok(por[0].corpo.some((l) => l.includes('5 !== 6')));
    assert.ok(!texto(r).includes('1 !== 2'), 'a mensagem do RED declarado não entra');
  });

  test('gate-sem-novo-so-red-mostra-todas: se toda falha está em red mas o gate reprova, o trecho mostra as que existem', () => {
    const s = suiteNode({ 'm.test.mjs': caiCom('esperado', 'assert.equal(1, 2);') });
    const d = detalheDaFalha(s.out, new Set(['esperado']));
    assert.equal(porCabecalho(d).length, 1);
    assert.ok(d.some((l) => l.includes('1 !== 2')));
  });

  test('gate-sem-detalhe-fora-de-reprovacao: suíte verde não leva trecho nem 40 linhas', async () => {
    const { dir, base } = repo();
    const r = await avaliar({ wt: dir, base, suites: [{ nome: 'ok', cmd: "echo 'ℹ tests 3'; echo 'ℹ pass 3'; echo 'ℹ fail 0'" }] });
    assert.equal(r.reprova, 0, texto(r));
    assert.ok(!r.relato.some((l) => /^ {2}(\| |falha \d)/.test(l)));
  });
});

describe('gate-falha-mensagem: o relato é uma lista de linhas, como o loop o lê', () => {
  test('gate-direto-imprime-o-detalhe: o CLI do gate imprime as linhas do trecho depois da FALHA', () => {
    const { dir, base } = repo();
    const s = suiteNode({ 'n.test.mjs': caiCom('cli cai', 'assert.equal(2, 1);') });
    const CLI = join(dirname(new URL(import.meta.url).pathname), '../scripts/gate-task.mjs');
    const p = spawnSync('node', [CLI, dir, base, '--suite', s.cmd], { encoding: 'utf8' });
    assert.notEqual(p.status, 0);
    const linhas = p.stdout.split('\n');
    const i = linhas.findIndex((l) => l.startsWith('FALHA '));
    assert.match(linhas[i + 1], /^ {2}falha 1 de 1: cli cai \(/);
    assert.ok(linhas.some((l) => /^ {2}\| +2 !== 1$/.test(l)), p.stdout);
  });
});
