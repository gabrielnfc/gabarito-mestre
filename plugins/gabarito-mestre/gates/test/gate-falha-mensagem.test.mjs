/**
 * GM-37 T10 (REQ-GAT-6): o relato do gate guarda a mensagem da falha (não só o nome do teste que caiu).
 * Toda saída de suíte vem do `node --test` de verdade (spec e TAP), gerada aqui, numa pasta temporária fora do repo.
 * Nenhum caso decide por relógio de parede.
 *
 * MUTAÇÕES: ver mutacoes/gm37-t10.json (T10a mensagem fora do relato, T10b teto de falhas, T10c teto de linhas, T10d mensagem no nome errado).
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, cpSync, readFileSync } from 'node:fs';
import { generateKeyPairSync } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { avaliar, falhas, falhasParaExibir, detalheDaFalha, contagem, semPem } from '../scripts/gate-task.mjs';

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
  const cmd = `unset NODE_TEST_CONTEXT; node --test --test-reporter=${reporter} ${abs.map((f) => `'${f}'`).join(' ')} 2>&1`;
  return { cmd, ...rodarCmd(cmd), d, abs };
}
/** Roda o comando como o gate roda (stderr junto do stdout, na ordem em que chega) e devolve a saída real. */
function rodarCmd(cmd) {
  const { NODE_TEST_CONTEXT: _c, ...env } = process.env;
  const p = spawnSync('bash', ['-c', cmd], { encoding: 'utf8', env });
  return { out: `${p.stdout}${p.stderr}`, rc: p.status };
}
/** Um token que o canário do diário reconhece, montado aqui para o arquivo não ter segredo literal. */
const TOKEN = `${['gh', 'p_'].join('')}${'Q'.repeat(30)}`;
const caiCom = (nome, expr) => `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest(${JSON.stringify(nome)}, () => { ${expr} });\n`;
const msgDe = (linhas) => `throw new Error(${JSON.stringify(linhas.join('\n'))});`;
const bytes = (ls) => ls.reduce((t, l) => t + Buffer.byteLength(l) + 1, 0);
/** A linha final que diz só os números quando o resumo do runner conta mais falhas do que há trechos. */
const RESUMO = /^ {2}o resumo do runner conta (\d+) falha\(s\); (\d+) com mensagem acima \(teste pai com subteste também conta no resumo\)$/;
/** O que vem depois de cada cabeçalho `falha i de N: nome (local)`, até o próximo cabeçalho ou a linha de resto. */
function porCabecalho(linhas) {
  const r = [];
  for (const l of linhas) {
    if (/^ {2}falha \d+ de \d+: /.test(l)) r.push({ cab: l, corpo: [] });
    else if (r.length && !/^ {2}mais \d+ falha/.test(l) && !RESUMO.test(l)) r.at(-1).corpo.push(l);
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
    const f = falhasParaExibir(s.out);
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
    const sonda = falhasParaExibir(base).trechos[0].linhas.length; // corpo com 1 linha de mensagem
    // o corpo tem `sonda + (m - 1)` linhas com m linhas de mensagem; o bloco tem 1 (cabeçalho) + corpo
    const comLinhas = (total) => {
      const m = total - 1 - sonda + 1;
      const out = suiteNode({ 'f.test.mjs': caiCom('l', msgDe(Array.from({ length: m }, (_, i) => `m${i}`))) }).out;
      assert.equal(1 + falhasParaExibir(out).trechos[0].linhas.length, total, 'a sonda acertou o tamanho do bloco');
      return detalheDaFalha(out);
    };
    for (const rep of ['spec']) {
      const trinta = comLinhas(30);
      assert.equal(trinta.length, 30, rep);
      assert.ok(!trinta.some((l) => /cortad[ao]/.test(l)), '30 linhas cabem inteiras');
      const trintaeuma = comLinhas(31);
      assert.equal(trintaeuma.length, 30, '31 viram 29 + a linha que diz o corte');
      assert.equal(trintaeuma.at(-1), '  | ... cortado: mais 2 linha(s)');
      assert.deepEqual(trintaeuma.slice(1, 24), comLinhas(30).slice(1, 24), 'o começo da mensagem é o mesmo');
      assert.ok(!trintaeuma.some((l) => /cortada/.test(l)), '29 linhas inteiras: nenhuma pela metade');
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
      return { d, b: bytes(d), bruto: bytes([`  falha 1 de 1: b (${falhasParaExibir(out).trechos[0].local})`, ...falhasParaExibir(out).trechos[0].linhas.map((l) => `  | ${l}`)]) };
    };
    const zero = medir(0).bruto;
    const alvo = (T) => { const m = medir(T - zero); assert.equal(m.bruto, T, `a sonda montou um bloco de ${T} bytes`); assert.ok(m.d.length <= 30, 'e dentro das 30 linhas'); return m; };
    const cabe = alvo(2048);
    assert.equal(cabe.b, 2048);
    assert.ok(!cabe.d.some((l) => /cortad[ao]/.test(l)), '2048 bytes cabem inteiros');
    const passa = alvo(2049);
    assert.ok(passa.b <= 2048, `${passa.b} bytes`);
    assert.match(passa.d.at(-1), /\.\.\. (?:cortado: mais \d+ linha\(s\)|\[cortada: mais \d+ caractere\(s\)\])$/, '2049 corta e diz que cortou');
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

  test('gate-linha-longa-inteira-ate-o-teto: mensagem JSON de 1 linha de 1,6 KB (a causa no fim) entra inteira, em spec e em TAP, e no relato do gate', async () => {
    const { dir, base } = repo();
    const json = JSON.stringify({ ok: false, itens: Array.from({ length: 140 }, (_, i) => `item-${i}`), causa: 'CAUSA-NO-FIM-DA-LINHA' });
    assert.ok(json.length > 1400 && json.length < 1650, `a sonda mede ${json.length}`);
    for (const rep of ['spec', 'tap']) {
      const s = suiteNode({ 'j.test.mjs': caiCom('json', `assert.equal(false, true, ${JSON.stringify(json)});`) }, rep);
      const d = detalheDaFalha(s.out);
      const dela = d.find((l) => l.includes(json));
      assert.ok(dela, `${rep}: a linha inteira, com a causa depois do ponto 300`);
      assert.ok(!/\[cortada:/.test(dela), `${rep}: a linha da mensagem não é cortada (as da pilha, que vêm depois, podem ser: o caminho do TMPDIR muda o tamanho delas)`);
      assert.ok(bytes(d) <= 2048, `${rep}: ${bytes(d)} bytes`);
    }
    const s = suiteNode({ 'j.test.mjs': caiCom('json', `assert.equal(false, true, ${JSON.stringify(json)});`) });
    const r = await avaliar({ wt: dir, base, suites: [{ nome: 's', cmd: s.cmd }] });
    assert.ok(texto(r).includes('CAUSA-NO-FIM-DA-LINHA'), 'o relato leva a causa');
  });

  test('gate-linha-longa-cortada-diz-de-quanto: linha de 3 KB sai cortada em ponto de código, com o marcador e o número certo', () => {
    const E = '  Error: ';
    for (const emoji of ['', '😀']) {
      const carga = `${'x'.repeat(900)}${emoji}${'y'.repeat(2100)}${emoji}`;
      const out = suiteNode({ 'j.test.mjs': caiCom('b', msgDe([carga])) }).out;
      const d = detalheDaFalha(out);
      const l = d.find((x) => x.includes('xxxx'));
      const m = /^ {2}\| (.*)\.\.\. \[cortada: mais (\d+) caractere\(s\)\]$/.exec(l);
      assert.ok(m, `a linha diz que foi cortada: ${l.slice(-60)}`);
      assert.equal([...m[1]].length + Number(m[2]), [...`${E}${carga}`].length, 'o que ficou mais o que saiu é a linha inteira');
      assert.ok(`${E}${carga}`.startsWith(m[1]), 'o que ficou é o começo da linha');
      if (emoji === '') assert.equal(bytes(d), 2048, 'sem acento nem emoji o corte usa os 2048 bytes inteiros (nada sobra)');
      assert.ok(!l.includes('\uFFFD') && !/[\uD800-\uDBFF]$/.test(m[1]), 'sem meio par');
      assert.ok(bytes(d) <= 2048, `${bytes(d)} bytes`);
      assert.ok(d.length <= 30);
      const resto = /^ {2}\| \.\.\. cortado: mais (\d+) linha\(s\)$/.exec(d.at(-1));
      assert.ok(resto, 'a última linha diz quantas linhas ficaram de fora');
      assert.equal(Number(resto[1]), falhasParaExibir(out).trechos[0].linhas.length - (d.length - 2), 'e o número é o das linhas que não apareceram (a cortada pela metade conta como aparecida)');
    }
  });

  test('gate-sem-resumo-linha-longa-cortada-diz-de-quanto: nas últimas 40 linhas a linha de 300 pontos cabe; a de 301 sai com o marcador', () => {
    const out = [`${'a'.repeat(300)}`, `${'b'.repeat(299)}😀`, `${'c'.repeat(301)}`, `${'d'.repeat(300)}😀😀`, `${'e'.repeat(300)}\r`,`${'f'.repeat(3)}`].join('\n');
    assert.deepEqual(detalheDaFalha(out), [`  | ${'a'.repeat(300)}`, `  | ${'b'.repeat(299)}😀`, `  | ${'c'.repeat(300)}... [cortada: mais 1 caractere(s)]`, `  | ${'d'.repeat(300)}... [cortada: mais 2 caractere(s)]`, `  | ${'e'.repeat(300)}`, '  | fff']);
  });

  test('gate-nome-e-local-longos-cortados-no-cabecalho: 200 pontos cabem; 201 saem com o marcador', () => {
    const cab = (nome) => detalheDaFalha(suiteNode({ 'p.test.mjs': caiCom(nome, 'assert.equal(1, 2);') }).out)[0];
    const quando200 = cab('n'.repeat(200));
    assert.match(quando200, /^ {2}falha 1 de 1: n{200} \(/, '200 cabem');
    assert.ok(!quando200.includes('cortada'));
    assert.match(cab('n'.repeat(201)), /^ {2}falha 1 de 1: n{200}\.\.\. \[cortada: mais 1 caractere\(s\)\] \(/, '201 cortam');
    const longo = detalheDaFalha(suiteNode({ [`${'d'.repeat(200)}.test.mjs`]: caiCom('x', 'assert.equal(1, 2);') }).out)[0];
    assert.match(longo, /\.\.\. \[cortada: mais \d+ caractere\(s\)\]\)$/, 'o local longo também diz que cortou');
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
    assert.deepEqual(detalheDaFalha(''), [], 'saída vazia não dá linha nenhuma');
    assert.deepEqual(detalheDaFalha('\n \n\n'), [], 'só espaço em branco também não');
    assert.deepEqual(detalheDaFalha('a\n\nb'), ['  | a', '  |', '  | b'], 'linha em branco no meio sai sem espaço no fim');
  });

  test('gate-vazio-nao-poe-linha-no-relato: suíte que reprova com saída vazia (cena real do integrar) não ganha linha de detalhe e o relato não acaba em espaço', async () => {
    const { dir, base } = repo();
    const r = await avaliar({ wt: dir, base, suites: [{ nome: 's', cmd: 'test ! -f src/b.txt' }] });
    assert.equal(r.reprova, 1, texto(r));
    const i = r.relato.findIndex((l) => l.startsWith('FALHA '));
    assert.match(r.relato[i], /\[saída sem resumo de falhas\]$/);
    assert.ok(!r.relato.slice(i + 1).some((l) => /^ {2}\|/.test(l)), 'nenhuma linha de detalhe');
    assert.equal(texto(r), texto(r).trimEnd(), 'o relato não acaba em espaço (o arquivo do integrar guarda o relato aparado)');
  });

  test('gate-falha-sem-trecho-cai-nas-40-linhas: resumo node sem corpo de falha (saída só com o nome) também não perde a saída', () => {
    const out = ['✖ so nome (1ms)', 'ℹ tests 1', 'ℹ fail 1'].join('\n');
    assert.deepEqual(falhasParaExibir(out).trechos, []);
    assert.deepEqual(detalheDaFalha(out), ['  | ✖ so nome (1ms)', '  | ℹ tests 1', '  | ℹ fail 1']);
  });

  test('gate-trecho-sem-linha-vazia-no-fim: a linha em branco que separa as falhas do node não entra no trecho', () => {
    const fonte = `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('p', () => { assert.equal(1, 2); });\ntest('q', () => { assert.equal(3, 4); });\n`;
    for (const rep of ['spec', 'tap']) {
      const out = suiteNode({ 'o.test.mjs': fonte }, rep).out;
      const f = falhasParaExibir(out).trechos;
      assert.equal(f.length, 2, rep);
      for (const t of f) assert.notEqual(t.linhas.at(-1).trim(), '', `${rep}: ${t.nome} não termina em linha vazia`);
      for (const p of porCabecalho(detalheDaFalha(out))) assert.ok(p.corpo.length && !/^ {2}\| *$/.test(p.corpo.at(-1)), `${rep}: ${p.cab}`);
    }
  });

  test('gate-tap-sem-corpo-ou-cortado-nao-vira-trecho: not ok sem erro no YAML, ou YAML sem o fecho, cai nas 40 linhas', () => {
    const vazio = ['TAP version 13', 'not ok 1 - sem corpo', '  ---', '  duration_ms: 1', "  type: 'test'", "  location: '/x/y.test.mjs:1:1'", '  ...', '1..1', '# tests 1', '# fail 1'].join('\n');
    assert.deepEqual(falhasParaExibir(vazio).trechos, []);
    assert.equal(detalheDaFalha(vazio).length, 10, 'sem trecho: a saída inteira (até 40 linhas)');
    const cortado = ['TAP version 13', 'not ok 1 - cortada', '  ---', '  error: |-', '    boom', ''].join('\n');
    assert.deepEqual(falhasParaExibir(cortado).trechos, [], 'sem o fecho do YAML não há trecho');
    assert.deepEqual(detalheDaFalha(cortado), ['  | TAP version 13', '  | not ok 1 - cortada', '  |   ---', '  |   error: |-', '  |     boom']);
  });

  test('gate-spec-sem-linha-test-at: seção de falhas sem o `test at` (saída de outra versão do node) ainda separa uma falha da outra', () => {
    const out = ['ℹ tests 2', 'ℹ fail 2', '', '✖ failing tests:', '', '✖ a (1ms)', '  Error: boom a', '', '✖ b (2ms)', '  Error: boom b', '', 'test at c.test.mjs:9:9', 'ruído antes do nome', '✖ c (3ms)', '  Error: boom c', '', ''].join('\n');
    assert.deepEqual(falhasParaExibir(out).trechos, [{ nome: 'a', local: null, linhas: ['  Error: boom a'] }, { nome: 'b', local: null, linhas: ['  Error: boom b'] }, { nome: 'c', local: 'c.test.mjs:9:9', linhas: ['  Error: boom c'] }]);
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
    assert.ok(RESUMO.test('  o resumo do runner conta 2 falha(s); 1 com mensagem acima (teste pai com subteste também conta no resumo)'), 'antes: o padrão casa quando a linha existe');
    assert.ok(!r.relato.some((l) => RESUMO.test(l)), 'o RED declarado tem trecho, só não é mostrado: nada ficou sem trecho');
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

const OMITIDA = '[linha com possível segredo omitida]';
const CLI_GATE = join(dirname(new URL(import.meta.url).pathname), '../scripts/gate-task.mjs');

describe('gate-falha-mensagem r2: nó pai, limpeza do cabeçalho, segredo, duas corridas e arquivo que não carrega', () => {
  test('gate-pai-nao-e-falha: 8 testes que caem em describes aninhados ⇒ 8 falhas, "de 8", as 8 mensagens, nada de resto (spec e TAP)', async () => {
    const fonte = `import { test, describe } from 'node:test';\nimport assert from 'node:assert/strict';\n${Array.from({ length: 8 }, (_, i) => `describe('G${i}', () => { describe('H${i}', () => { test('f${i}', () => { assert.equal(${i}, -1); }); }); });`).join('\n')}\n`;
    for (const rep of ['spec', 'tap']) {
      const s = suiteNode({ 'q.test.mjs': fonte }, rep);
      const d = detalheDaFalha(s.out);
      const por = porCabecalho(d);
      assert.equal(por.length, 8, `${rep}: só os 8 testes, não as suítes pai:\n${d.join('\n')}`);
      assert.deepEqual(por.map((p) => p.cab.replace(/^ {2}falha (\d+) de (\d+): (\S+) .*$/, '$1/$2/$3')), Array.from({ length: 8 }, (_, i) => `${i + 1}/8/f${i}`), rep);
      for (const [i, p] of por.entries()) assert.ok(p.corpo.some((l) => l.includes(`${i} !== -1`)), `${rep}: a mensagem de f${i}`);
      assert.ok(!d.some((l) => /não mostrada/.test(l)), `${rep}: sem resto`);
    }
    const { dir, base } = repo();
    const s = suiteNode({ 'q.test.mjs': fonte }, 'tap');
    const r = await avaliar({ wt: dir, base, suites: [{ nome: 's', cmd: s.cmd }] });
    assert.equal(porCabecalho(r.relato).length, 8, 'pelo gate também');
  });

  test('gate-pai-misturado-com-folha: o pai de um teste que cai não ocupa vaga, mas a falha sem describe segue contada', () => {
    const fonte = `import { test, describe } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('solto', () => { assert.equal(9, 8); });\ndescribe('G', () => { test('dentro', () => { assert.equal(1, 0); }); });\n`;
    for (const rep of ['spec', 'tap']) {
      const por = porCabecalho(detalheDaFalha(suiteNode({ 'r.test.mjs': fonte }, rep).out));
      assert.equal(por.length, 2, rep);
      assert.ok(por.every((p) => /de 2: /.test(p.cab)), rep);
    }
  });

  test('gate-cabecalho-limpo: controle e bidi no NOME e no ARQUIVO do teste saem como espaço no cabeçalho', () => {
    const nome = 'forja\u202e\x1b[31m\u200b nome\u202e';
    for (const rep of ['spec', 'tap']) {
      const cab = detalheDaFalha(suiteNode({ 'a\u202eb.test.mjs': caiCom(nome, 'assert.equal(1, 2);') }, rep).out)[0];
      assert.ok(cab, rep);
      assert.ok(!/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\u202a-\u202e]/.test(cab), `${rep}: sem controle nem bidi: ${JSON.stringify(cab)}`);
      // o caminho do arquivo entra no cabeçalho; num TMPDIR longo ele passa de 200 pontos e sai cortado (com o marcador), nunca com controle
      assert.match(cab, /^ {2}falha 1 de 1: forja +\[31m +nome \((?:.*a +b\.test\.mjs:\d+:\d+|.*\.\.\. \[cortada: mais \d+ caractere\(s\)\])\)$/, rep);
    }
  });

  test('gate-segredo-na-linha-do-trecho: a linha que o canário acusa sai trocada; as vizinhas ficam; o segredo não aparece', () => {
    const d = detalheDaFalha(suiteNode({ 's.test.mjs': caiCom('segredo', msgDe(['antes', `tem ${TOKEN} aqui`, 'depois'])) }).out);
    assert.ok(!d.join('\n').includes(TOKEN), d.join('\n'));
    assert.ok(!d.join('\n').includes('tem '), 'a linha inteira sai, não só o token');
    assert.equal(d.filter((l) => l === `  | ${OMITIDA}`).length, 1);
    const i = d.indexOf(`  | ${OMITIDA}`);
    assert.match(d[i - 1], /antes$/);
    assert.match(d[i + 1], /depois$/);
  });

  test('gate-segredo-no-cabecalho: o nome com o segredo no começo, no meio ou no fim de 9 KB, ou cruzando o corte de 200, sai trocado', () => {
    const cab = (nome) => detalheDaFalha(suiteNode({ 't.test.mjs': caiCom(nome, 'assert.equal(1, 2);') }).out);
    const c = cab(`nome ${TOKEN}`);
    assert.equal(c[0], `  falha 1 de 1: ${OMITIDA}`);
    assert.ok(!c.join('\n').includes(TOKEN));
    assert.equal(cab(TOKEN)[0], `  falha 1 de 1: ${OMITIDA}`, 'o segredo logo no 1º caractere do nome');
    const fim = cab(`${'n'.repeat(9000)}${TOKEN}`);
    assert.equal(fim[0], `  falha 1 de 1: ${OMITIDA}`, 'o segredo no fim de um nome de 9 KB');
    const noArquivo = detalheDaFalha(suiteNode({ [`${TOKEN}.test.mjs`]: caiCom('nome limpo', 'assert.equal(1, 2);') }).out);
    assert.equal(noArquivo[0], `  falha 1 de 1: ${OMITIDA}`, 'o segredo no nome do arquivo (o local do cabeçalho)');
    const cruza = cab(`${'n'.repeat(190)}${TOKEN}`).join('\n');
    assert.ok(!cruza.includes(['gh', 'p_'].join('')), 'o segredo que começa antes do corte de 200 e termina depois não sai pela metade');
  });

  test('gate-segredo-no-nome-e-no-fallback: as 40 últimas linhas e a linha FALHA também não levam o segredo', async () => {
    assert.deepEqual(detalheDaFalha(`a\n${TOKEN}\nb`), ['  | a', `  | ${OMITIDA}`, '  | b']);
    const { dir, base } = repo();
    const r1 = await avaliar({ wt: dir, base, suites: [{ nome: 's', cmd: `echo um; echo ${TOKEN}; exit 1` }] });
    assert.equal(r1.reprova, 1);
    assert.ok(!texto(r1).includes(TOKEN), `a linha FALHA (6 últimas linhas): ${texto(r1)}`);
    assert.match(texto(r1), /FALHA +s rc=1 .*: um \/ \[linha com possível segredo omitida\]/);
    const s = suiteNode({ 'u.test.mjs': caiCom(`cai ${TOKEN}`, 'assert.equal(1, 2);') });
    const r2 = await avaliar({ wt: dir, base, suites: [{ nome: 's', cmd: s.cmd }] });
    assert.ok(!texto(r2).includes(TOKEN), `os nomes da linha FALHA: ${texto(r2)}`);
    assert.match(texto(r2), new RegExp(`FALHA +s rc=1 .*: ${OMITIDA.replace(/[[\]]/g, '\\$&')}`));
  });

  test('gate-segredo-na-ponta-do-corte: o token que começa antes do corte e termina depois não sai pela metade', () => {
    const carga = `${'x'.repeat(1950)}${TOKEN}${'y'.repeat(20)}`;
    const d = detalheDaFalha(suiteNode({ 'v.test.mjs': caiCom('b', msgDe([carga])) }).out);
    assert.ok(!d.join('\n').includes(['gh', 'p_'].join('')), `nem o começo do token: ${d.join('\n').slice(-200)}`);
    assert.ok(d.includes(`  | ${OMITIDA}`));
  });

  test('gate-sem-canario-nao-leva-linha-da-saida: dist/diario.js ausente, ou sem recusaCanario, ⇒ uma linha que diz por quê, e o veredito é o mesmo', () => {
    const { dir, base } = repo();
    const s = suiteNode({ 'w.test.mjs': caiCom('cai', msgDe([`segredo ${TOKEN}`])) });
    const semDist = (dist) => {
      const raiz = mkdtempSync(join(RAIZ, 'sem dist '));
      const gates = join(raiz, 'gates');
      cpSync(join(dirname(CLI_GATE), '..', 'lib'), join(gates, 'lib'), { recursive: true });
      mkdirSync(join(gates, 'scripts'), { recursive: true });
      cpSync(CLI_GATE, join(gates, 'scripts', 'gate-task.mjs'));
      if (dist !== undefined) { mkdirSync(join(gates, 'dist'), { recursive: true }); writeFileSync(join(gates, 'dist', 'diario.js'), dist); }
      return join(gates, 'scripts', 'gate-task.mjs');
    };
    const com = spawnSync(process.execPath, [CLI_GATE, dir, base, '--suite', s.cmd], { encoding: 'utf8' });
    assert.equal(com.status, 1);
    assert.match(com.stdout, /^ {2}falha 1 de 1: cai \(/m, 'com o canário, o detalhe vem');
    for (const dist of [undefined, 'export const lerEstrito = () => ({ ok: true });\n']) {
      const p = spawnSync(process.execPath, [semDist(dist), dir, base, '--suite', s.cmd], { encoding: 'utf8' });
      assert.equal(p.status, 1, p.stdout + p.stderr);
      assert.match(p.stdout, /^FALHA +suite-1 rc=1 /m, 'o veredito é o mesmo');
      assert.match(p.stdout, /^ {2}detalhe da falha omitido: o canário de segredo não carregou \(dist\/diario\.js ausente, ilegível ou sem recusaCanario; rode node gates\/scripts\/build\.mjs\)$/m);
      assert.ok(!p.stdout.includes(TOKEN), 'sem canário, nenhuma linha da saída entra');
      assert.ok(!/^ {2}falha \d/m.test(p.stdout) && !/^ {2}\|/m.test(p.stdout));
      assert.match(p.stdout, /^FALHA +suite-1 rc=1 \([\d.]+s\)$/m, 'a linha FALHA leva só rc e tempo (o nome do teste que caiu não sai)');
      assert.ok(!/segredo|cai\b/.test(p.stdout.split('\n').find((l) => l.startsWith('FALHA')) ?? ''), 'nenhum texto do teste na linha FALHA');
      const sem = spawnSync(process.execPath, [semDist(dist), dir, base, '--suite', `echo ${TOKEN}; echo ultima-linha; exit 1`], { encoding: 'utf8' });
      assert.match(sem.stdout, /^FALHA +suite-1 rc=1 \([\d.]+s\) \[saída sem resumo de falhas\]$/m, 'sem resumo: só rc, tempo e motivo, nenhuma das 6 últimas linhas');
      assert.ok(!sem.stdout.includes(TOKEN) && !sem.stdout.includes('ultima-linha'), 'a saída não sai');
    }
  });

  test('gate-rc0-com-fail-declarado-traz-o-trecho: a suíte que sai 0 mas declara fail N reprova com a mensagem', async () => {
    const { dir, base } = repo();
    const s = suiteNode({ 'x.test.mjs': caiCom('cai mas sai 0', 'assert.equal(2, 1);') });
    const r = await avaliar({ wt: dir, base, suites: [{ nome: 's', cmd: `${s.cmd}; exit 0` }] });
    assert.equal(r.reprova, 1, texto(r));
    const i = r.relato.findIndex((l) => l.startsWith('FALHA '));
    assert.match(r.relato[i], /rc=0 mas a saída declara fail 1/);
    assert.match(r.relato[i + 1], /^ {2}falha 1 de 1: cai mas sai 0 \(/);
    assert.ok(r.relato.slice(i + 1).some((l) => /^ {2}\| +2 !== 1$/.test(l)), texto(r));
  });

  test('gate-duas-corridas-no-mesmo-comando: 4 falhas em 2 `node --test` ⇒ 4 trechos, a árvore da 2ª corrida não vira trecho (spec e TAP)', () => {
    for (const rep of ['spec', 'tap']) {
      const um = suiteNode({ 'a.test.mjs': `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('a1', () => assert.equal(1, 2));\ntest('a2', () => assert.equal(3, 4));\n` }, rep);
      const dois = suiteNode({ 'b.test.mjs': `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('b1', () => assert.equal(5, 6));\ntest('b2', () => assert.equal(7, 8));\n` }, rep);
      const out = rodarCmd(`${um.cmd}; ${dois.cmd}`).out;
      const d = detalheDaFalha(out);
      const por = porCabecalho(d);
      assert.deepEqual(por.map((p) => p.cab.replace(/^ {2}falha (\d+) de (\d+): (\S+) .*$/, '$1/$2/$3')), ['1/4/a1', '2/4/a2', '3/4/b1', '4/4/b2'], `${rep}:\n${d.join('\n')}`);
      assert.deepEqual(por.map((p) => ['1 !== 2', '3 !== 4', '5 !== 6', '7 !== 8'].filter((m) => p.corpo.some((l) => l.includes(m))).length), [1, 1, 1, 1], rep);
      assert.ok(!d.some((l) => /ℹ|# (tests|pass|fail)|failing tests/.test(l)), `${rep}: o resumo não é mensagem`);
      assert.equal(falhasParaExibir(out).declaradas, 4, `${rep}: o resumo soma as duas corridas (2 e 2)`);
    }
    const aninhada = suiteNode({ 'c.test.mjs': `import { test, describe } from 'node:test';\nimport assert from 'node:assert/strict';\ndescribe('G', () => { test('f', () => assert.equal(9, 8)); });\n` });
    const so = suiteNode({ 'a.test.mjs': `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('a1', () => assert.equal(1, 2));\n` });
    const e = porCabecalho(detalheDaFalha(rodarCmd(`${so.cmd}; ${aninhada.cmd}`).out));
    assert.deepEqual(e.map((p) => p.cab.replace(/^ {2}falha (\d+) de (\d+): (\S+) .*$/, '$1/$2/$3')), ['1/2/a1', '2/2/f'], 'a árvore com describe da 2ª corrida não vira trecho');
    const falha = suiteNode({ 'a.test.mjs': `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('a1', () => assert.equal(1, 2));\n` });
    const verde = suiteNode({ 'b.test.mjs': `import { test } from 'node:test';\ntest('b1', () => {});\ntest('b2', () => {});\n` });
    const d = detalheDaFalha(rodarCmd(`${falha.cmd}; ${verde.cmd}`).out);
    assert.equal(porCabecalho(d).length, 1, d.join('\n'));
    assert.ok(!d.some((l) => /[✔ℹ]|\bb1\b|\bb2\b/.test(l)), `a corrida verde depois não entra: ${d.join('\n')}`);
  });

  test('gate-arquivo-que-nao-carrega: o trecho de `test failed` leva o que o arquivo imprimiu antes de cair (até 40 linhas), em spec e TAP', () => {
    for (const rep of ['spec', 'tap']) {
      const exit = suiteNode({ 'y.test.mjs': `console.error('CAUSA-IMPRESSA-ANTES');\nprocess.exit(3);\n` }, rep);
      const d = detalheDaFalha(exit.out);
      assert.match(d[0], /^ {2}falha 1 de 1: \S*y\.test\.mjs/, rep);
      assert.ok(d.some((l) => l.includes('CAUSA-IMPRESSA-ANTES')), `${rep}: a causa:\n${d.join('\n')}`);
      assert.ok(d.some((l) => l.includes("'test failed'")), `${rep}: e a frase do node`);
      const imp = suiteNode({ 'z.test.mjs': `import './nao-existe.mjs';\n` }, rep);
      assert.ok(detalheDaFalha(imp.out).some((l) => l.includes('ERR_MODULE_NOT_FOUND')), `${rep}: import que falha`);
      const muitas = suiteNode({ 'k.test.mjs': `for (let i = 0; i < 60; i++) console.error('l' + i);\nprocess.exit(3);\n` }, rep);
      const m = detalheDaFalha(muitas.out).join('\n');
      assert.ok(/ l20\n/.test(`${m}\n`) && !/ l19\n/.test(`${m}\n`), `${rep}: só as 40 últimas linhas do arquivo (l20 a l59)`);
    }
  });

  test('gate-falha-comum-nao-ganha-saida-anterior: o corpo que não é só `test failed` fica como está', () => {
    for (const rep of ['spec', 'tap']) {
      const s = suiteNode({ 'e.test.mjs': `import { test } from 'node:test';\nconsole.error('RUIDO-DE-OUTRO-TESTE');\ntest('real', () => { throw new Error('causa real'); });\n` }, rep);
      const d = detalheDaFalha(s.out);
      assert.ok(d.some((l) => l.includes('causa real')), `${rep}: ${d.join('\n')}`);
      assert.ok(!d.some((l) => l.includes('RUIDO-DE-OUTRO-TESTE')), `${rep}: o ruído não entra quando o trecho já tem a mensagem`);
    }
  });

  test('gate-saida-anterior-para-na-linha-da-arvore: o que o arquivo imprimiu vai só até a linha do teste anterior (spec e TAP)', () => {
    const spec = ['✔ outro (1ms)', 'RUIDO-DO-OUTRO', 'CAUSA-DESTE', '✖ x.test.mjs (2ms)', 'ℹ tests 2', 'ℹ fail 1', '', '✖ failing tests:', '', 'test at x.test.mjs:1:1', '✖ x.test.mjs (2ms)', "  'test failed'", ''].join('\n');
    assert.deepEqual(falhasParaExibir(spec).trechos, [{ nome: 'x.test.mjs', local: 'x.test.mjs:1:1', linhas: ['RUIDO-DO-OUTRO', 'CAUSA-DESTE', "  'test failed'"] }]);
    const dois = spec.replace("  'test failed'\n", "  'test failed'\n  mais uma linha de mensagem\n");
    assert.deepEqual(falhasParaExibir(dois).trechos[0].linhas, ["  'test failed'", '  mais uma linha de mensagem'], 'corpo com mais que a frase do node fica como está');
    const tap = ['TAP version 13', 'ok 1 - antes', '# Subtest: outro', '# CAUSA-TAP', '# Subtest: x.test.mjs', 'not ok 2 - x.test.mjs', '  ---', '  duration_ms: 1', "  type: 'test'", "  location: '/a/x.test.mjs:1:1'", "  error: 'test failed'", '  ...', '1..2', '# tests 2', '# fail 1'].join('\n');
    const t = falhasParaExibir(tap).trechos;
    assert.equal(t.length, 1);
    assert.deepEqual(t[0].linhas.slice(0, 1), ['CAUSA-TAP']);
    assert.ok(!t[0].linhas.some((l) => /outro/.test(l)), 'não passa da linha da árvore anterior');
  });
});

/** Saída de spec no formato real do node (resumo, seção de falhas, `test at`), com o corpo escolhido; sem árvore antes. */
const sintetica = (corpo, { nome = 'x', local = 'a.test.mjs:1:1' } = {}) => ['ℹ tests 1', 'ℹ fail 1', '', '✖ failing tests:', '', `test at ${local}`, `✖ ${nome} (1ms)`, ...corpo, ''].join('\n');

describe('gate-falha-mensagem r2: bordas do corte e da leitura (cada linha do código novo)', () => {
  test('gate-trinta-linhas-com-a-ultima-pela-metade: 30 linhas, a última maior que os 2 KB ⇒ entra pela metade, sem linha de resto', () => {
    const corpo = [...Array.from({ length: 28 }, (_, i) => `  m${i}`), `  ${'z'.repeat(3000)}`];
    const d = detalheDaFalha(sintetica(corpo));
    assert.equal(d.length, 30, 'cabeçalho + 29 linhas');
    assert.match(d.at(-1), /^ {2}\| {3}z+\.\.\. \[cortada: mais \d+ caractere\(s\)\]$/);
    assert.ok(!d.some((l) => /cortado: mais/.test(l)), 'nada ficou de fora: sem linha de resto');
    assert.equal(bytes(d), 2048, 'e usa os 2048 inteiros');
  });

  test('gate-corte-por-bytes-varrido: do vão de 1 byte em 1 byte, o corte é sempre o maior que cabe, e o resto diz a verdade', () => {
    let exatoSemMetade = 0; let umCaractere = 0; let comMetade = 0;
    for (let L = 1500; L <= 2045; L++) {
      const corpo = [`  ${'a'.repeat(L)}`, `  ${'b'.repeat(3000)}`, '  c', '  d'];
      const d = detalheDaFalha(sintetica(corpo));
      assert.ok(bytes(d) <= 2048 && d.length <= 30, `L=${L}: ${bytes(d)} bytes`);
      const meio = /^ {2}\| (.*?)\.\.\. \[cortada: mais (\d+) caractere\(s\)\]$/.exec(d.find((l) => /\[cortada:/.test(l)) ?? '');
      const resto = /^ {2}\| \.\.\. cortado: mais (\d+) linha\(s\)$/.exec(d.at(-1));
      const mostradas = d.length - 1 - (resto ? 1 : 0); // linhas do corpo que aparecem, a cortada pela metade incluída
      if (resto) assert.equal(Number(resto[1]), corpo.length - mostradas, `L=${L}: o resto conta o que não apareceu`);
      else assert.equal(mostradas, corpo.length, `L=${L}: sem resto, tudo apareceu`);
      if (meio) {
        comMetade++;
        assert.ok(bytes(d) === 2048 || meio[2] === '1', `L=${L}: pela metade só quando não cabe mais nada (${bytes(d)} bytes, mais ${meio[2]})`);
        if (meio[1].length === 1) umCaractere++;
      } else if (resto && bytes(d) === 2048) exatoSemMetade++;
    }
    assert.ok(comMetade > 100, `a varredura passou por linhas cortadas pela metade (${comMetade})`);
    assert.ok(umCaractere >= 1, 'houve corte pela metade com 1 caractere só');
    assert.ok(exatoSemMetade >= 1, 'houve corte por linha inteira fechando em 2048 bytes exatos');
  });

  test('gate-spec-bordas-da-leitura: seção na 1ª linha, `test at` colado ao título, `✖` sem árvore antes', () => {
    const linhas = ['✖ failing tests:', 'test at a.test.mjs:1:1', '✖ x (1ms)', '  Error: boom'];
    assert.deepEqual(falhasParaExibir(linhas.join('\n')).trechos, [{ nome: 'x', local: 'a.test.mjs:1:1', linhas: ['  Error: boom'] }], 'seção na linha 0, sem linha em branco depois do título');
    assert.deepEqual(falhasParaExibir(sintetica(["  'test failed'"])).trechos[0].linhas, ["  'test failed'"], 'sem a linha do arquivo na árvore não há saída anterior para juntar');
    const comArvore = ['✔ ok (1ms)', 'RUIDO', '✖ x (1ms)', 'ℹ tests 2', 'ℹ fail 1', '', '✖ failing tests:', '', 'test at a.test.mjs:1:1', '✖ x (1ms)', "  'test failed'", ''].join('\n');
    assert.deepEqual(falhasParaExibir(comArvore).trechos[0].linhas, ['RUIDO', "  'test failed'"], 'com a árvore, a saída anterior vem');
  });

  test('gate-tap-bordas-da-leitura: `not ok` na 1ª linha, YAML vazio seguido de outro, YAML que começa pela mensagem', () => {
    const primeira = ['not ok 1 - cheio', '  ---', '  error: na linha 0 da saída', '  ...', '1..1'].join('\n');
    assert.deepEqual(falhasParaExibir(primeira).trechos, [{ nome: 'cheio', local: null, linhas: ['error: na linha 0 da saída'] }], 'o `not ok` na 1ª linha da saída');
    const out = ['not ok 1 - vazio', '  ---', '  ...', 'not ok 2 - cheio', '  ---', '  error: primeira linha do YAML', '  ...', '1..2'].join('\n');
    const t = falhasParaExibir(out).trechos;
    assert.deepEqual(t, [{ nome: 'cheio', local: null, linhas: ['error: primeira linha do YAML'] }], 'o YAML vazio fecha no seu `...`, não no do vizinho');
  });

  test('gate-canario-le-a-linha-toda: o segredo que termina no ponto 8192, no 8193 ou no fim de uma linha de 9 KB troca a linha inteira', () => {
    const fim = `${['gh', 'p_'].join('')}${'Q'.repeat(20)}`; // 24 pontos: o mínimo que o canário reconhece
    for (const depois of [0, 1, 800]) {
      const d = detalheDaFalha(sintetica([`  ${'x'.repeat(8192 - 2 - fim.length + depois)}${fim}`]));
      assert.ok(d.includes(`  | ${OMITIDA}`), `termina ${depois} ponto(s) depois do 8192: a linha toda foi lida e sai trocada`);
    }
  });
});

const NOVE_KB = 'x'.repeat(9000);
const SEM_TOKEN = (d) => { assert.ok(!d.join('\n').includes(['gh', 'p_'].join('')), `o segredo não sai: ${d.join('\n').slice(0, 300)}`); return d; };

describe('gate-falha-mensagem r3: segredo no fim de uma linha de 9 KB, em cada lugar onde o gate escreve texto do teste', () => {
  test('gate-segredo-9kb-no-trecho: a linha da mensagem', () => {
    const d = SEM_TOKEN(detalheDaFalha(suiteNode({ 'a.test.mjs': caiCom('b', msgDe(['antes', `${NOVE_KB}${TOKEN}`, 'depois'])) }).out));
    const i = d.indexOf(`  | ${OMITIDA}`);
    assert.ok(i > 0, d.join('\n').slice(0, 300));
    assert.match(d[i - 1], /antes$/);
    assert.match(d[i + 1], /depois$/);
  });

  test('gate-segredo-9kb-na-saida-anterior: a linha que o arquivo que não carrega imprimiu antes de cair', () => {
    for (const rep of ['spec', 'tap']) {
      const s = suiteNode({ 'a.test.mjs': `console.error(${JSON.stringify(`${NOVE_KB}${TOKEN}`)});\nprocess.exit(3);\n` }, rep);
      const d = SEM_TOKEN(detalheDaFalha(s.out));
      assert.ok(d.includes(`  | ${OMITIDA}`), `${rep}: ${d.join('\n').slice(0, 300)}`);
    }
  });

  test('gate-segredo-9kb-nas-40-ultimas: o resumo ausente', () => {
    const d = SEM_TOKEN(detalheDaFalha(`um\n${NOVE_KB}${TOKEN}\ntres`));
    assert.deepEqual(d, ['  | um', `  | ${OMITIDA}`, '  | tres']);
  });

  test('gate-segredo-9kb-na-linha-falha-nomes: o nome do teste que caiu', async () => {
    const { dir, base } = repo();
    const s = suiteNode({ 'a.test.mjs': caiCom(`${NOVE_KB}${TOKEN}`, 'assert.equal(1, 2);') });
    const r = await avaliar({ wt: dir, base, suites: [{ nome: 's', cmd: s.cmd }] });
    assert.ok(!texto(r).includes(['gh', 'p_'].join('')), 'nenhum começo de segredo no relato');
    assert.match(texto(r), new RegExp(`FALHA +s rc=1 .*: ${OMITIDA.replace(/[[\]]/g, '\\$&')}`));
  });

  test('gate-segredo-9kb-na-linha-falha-ultimas: as 6 últimas linhas da saída sem resumo', async () => {
    const { dir, base } = repo();
    const f = join(mkdtempSync(join(RAIZ, 'nove-')), 'linha.txt');
    writeFileSync(f, `${NOVE_KB}${TOKEN}\n`);
    const r = await avaliar({ wt: dir, base, suites: [{ nome: 's', cmd: `echo um; cat '${f}'; exit 1` }] });
    assert.ok(!texto(r).includes(['gh', 'p_'].join('')), 'nenhum começo de segredo no relato');
    assert.match(texto(r), /FALHA +s rc=1 .*: um \/ \[linha com possível segredo omitida\]/);
    assert.ok(r.relato.includes(`  | ${OMITIDA}`), 'e as 40 últimas também trocam a linha');
  });
});

describe('gate-falha-mensagem r3: emoji no corte, rc 0 com RED, saída anterior, TODO e nome com quebra', () => {
  test('gate-corte-conta-pontos-de-codigo: emoji antes do ponto 300 (40 últimas) e antes do 200 (nome)', () => {
    const linha = `${'😀'.repeat(5)}${'x'.repeat(400)}`;
    assert.deepEqual(detalheDaFalha(linha), [`  | ${'😀'.repeat(5)}${'x'.repeat(295)}... [cortada: mais 105 caractere(s)]`]);
    const nome = `${'😀'.repeat(5)}${'n'.repeat(250)}`;
    const cab = detalheDaFalha(suiteNode({ 'e.test.mjs': caiCom(nome, 'assert.equal(1, 2);') }).out)[0];
    assert.ok(cab.startsWith(`  falha 1 de 1: ${'😀'.repeat(5)}${'n'.repeat(195)}... [cortada: mais 55 caractere(s)] (`), cab);
  });

  test('gate-rc0-com-red-conhecido-e-novo: rc=0 com fail 2, 1 RED declarado e 1 novo ⇒ só o novo ganha trecho', async () => {
    const { dir, base } = repo();
    const fonte = `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('esperado', () => { assert.equal(1, 2); });\ntest('novo', () => { assert.equal(5, 6); });\n`;
    const s = suiteNode({ 'l.test.mjs': fonte });
    const f = join(mkdtempSync(join(RAIZ, 'sh-')), 'suite.sh');
    writeFileSync(f, `${s.cmd}; exit 0\n`);
    const r = await avaliar({ wt: dir, base, red: ['esperado'], suites: [{ nome: 's', cmd: `bash ${f}` }] });
    assert.equal(r.reprova, 1, texto(r));
    assert.match(texto(r), /rc=0 mas a saída declara fail 2/);
    const por = porCabecalho(r.relato);
    assert.equal(por.length, 1, texto(r));
    assert.match(por[0].cab, /^ {2}falha 1 de 1: novo \(/);
    assert.ok(por[0].corpo.some((l) => l.includes('5 !== 6')));
    assert.ok(!texto(r).includes('1 !== 2'), 'a mensagem do RED declarado não entra');
  });

  test('gate-saida-anterior-para-no-grupo-aberto: a linha `▶` da árvore fecha a saída anterior (spec)', () => {
    const spec = ['▶ grupo', 'CAUSA-DESTE', '✖ x.test.mjs (2ms)', 'ℹ tests 2', 'ℹ fail 1', '', '✖ failing tests:', '', 'test at x.test.mjs:1:1', '✖ x.test.mjs (2ms)', "  'test failed'", ''].join('\n');
    assert.deepEqual(falhasParaExibir(spec).trechos[0].linhas, ['CAUSA-DESTE', "  'test failed'"]);
  });

  test('gate-saida-anterior-comeca-em-branco: a linha em branco no topo da saída anterior não entra (spec e TAP)', () => {
    const spec = ['✔ outro (1ms)', '', 'CAUSA-DESTE', '✖ x.test.mjs (2ms)', 'ℹ tests 2', 'ℹ fail 1', '', '✖ failing tests:', '', 'test at x.test.mjs:1:1', '✖ x.test.mjs (2ms)', "  'test failed'", ''].join('\n');
    assert.deepEqual(falhasParaExibir(spec).trechos[0].linhas, ['CAUSA-DESTE', "  'test failed'"]);
    const tap = ['TAP version 13', 'ok 1 - antes', '# Subtest: outro', '# ', '# CAUSA-TAP', '# Subtest: x.test.mjs', 'not ok 2 - x.test.mjs', '  ---', '  duration_ms: 1', "  location: '/a/x.test.mjs:1:1'", "  error: 'test failed'", '  ...', '1..2', '# tests 2', '# fail 1'].join('\n');
    assert.deepEqual(falhasParaExibir(tap).trechos[0].linhas, ['CAUSA-TAP', "error: 'test failed'"]);
  });

  test('gate-todo-do-tap-nao-ganha-trecho: `not ok N - nome # TODO` não conta em fail nem ocupa vaga do teto', () => {
    const fonte = `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('todo ruim', { todo: true }, () => assert.equal(3, 4));\ntest('normal', () => assert.equal(5, 6));\n`;
    const out = suiteNode({ 't.test.mjs': fonte }, 'tap').out;
    assert.equal(falhasParaExibir(out).declaradas, 1, 'o fail do node não conta o todo');
    const d = detalheDaFalha(out);
    const por = porCabecalho(d);
    assert.equal(por.length, 1, d.join('\n'));
    assert.match(por[0].cab, /^ {2}falha 1 de 1: normal \(/);
    assert.ok(!d.some((l) => l.includes('3 !== 4')), 'a mensagem do todo não entra');
    assert.ok(!d.some((l) => RESUMO.test(l)));
    const specDe = (marca) => [`${marca} todo ruim (0.6ms) # TODO`, '✖ normal (0.4ms)', 'ℹ tests 2', 'ℹ todo 1', 'ℹ fail 1', '', '✖ failing tests:', '', 'test at /x/t.test.mjs:3:1', `${marca} todo ruim (0.6ms) # TODO`, '  AssertionError: 3 !== 4', '', 'test at /x/t.test.mjs:4:1', '✖ normal (0.4ms)', '  AssertionError: 5 !== 6', ''].join('\n');
    const n24 = detalheDaFalha(specDe('⚠'));
    assert.equal(porCabecalho(n24).length, 1, `Node 24: o todo (⚠) não aparece: ${n24.join('\n')}`);
    assert.match(porCabecalho(n24)[0].cab, /^ {2}falha 1 de 1: normal \(/);
    const n22 = detalheDaFalha(specDe('✖'));
    const por22 = porCabecalho(n22);
    assert.equal(por22.length, 2, `Node 22: a falha certa e o duvidoso: ${n22.join('\n')}`);
    assert.match(por22[0].cab, /^ {2}falha 1 de 2: normal \(\/x\/t\.test\.mjs:4:1\)$/);
    assert.match(por22[1].cab, /^ {2}falha 2 de 2: todo ruim \(\/x\/t\.test\.mjs:3:1\) \(pode ser todo\)$/);
    assert.ok(por22[1].corpo.some((l) => l.includes('3 !== 4')), 'o duvidoso leva a mensagem');
  });

  test('gate-nome-com-quebra-diz-quantas-ficaram-sem-trecho: o spec parte o nome, a mensagem some e o relato diz só os números: 2 no resumo, 1 com mensagem', async () => {
    const fonte = `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('um\\ndois', () => assert.equal(1, 2));\ntest('normal', () => assert.equal(5, 6));\n`;
    const spec = suiteNode({ 'q.test.mjs': fonte }).out;
    const { dir, base } = repo();
    const r = await avaliar({ wt: dir, base, suites: [{ nome: 's', cmd: suiteNode({ 'q.test.mjs': fonte }).cmd }] });
    assert.equal(r.relato.filter((l) => RESUMO.test(l)).length, 1, texto(r));
    const d = detalheDaFalha(spec);
    assert.equal(porCabecalho(d).length, 1, d.join('\n'));
    assert.equal(d.filter((l) => RESUMO.test(l)).length, 1, `o aviso, uma vez:\n${d.join('\n')}`);
    assert.deepEqual(RESUMO.exec(d.at(-1))?.slice(1), ['2', '1'], 'depois das falhas, com os dois números');
    const tap = detalheDaFalha(suiteNode({ 'q.test.mjs': fonte }, 'tap').out);
    assert.equal(porCabecalho(tap).length, 2, 'no TAP a quebra vem escapada: as duas têm trecho');
    assert.ok(!tap.some((l) => RESUMO.test(l)), 'e o aviso não aparece quando todas têm trecho');
  });
});

const PAI_T = `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('pai', async (t) => { await t.test('filho', () => { assert.equal(1, 2); }); });\n`;
const PAI_D = `import { test, describe } from 'node:test';\nimport assert from 'node:assert/strict';\ndescribe('grupo', () => { test('dentro', () => { assert.equal(3, 4); }); });\n`;
const QUEBRA = `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('um\\ndois', () => assert.equal(5, 6));\n`;
const linhaResumo = (d) => d.filter((l) => RESUMO.test(l));
const numeros = (d) => RESUMO.exec(d.at(-1))?.slice(1).map(Number);

describe('gate-falha-mensagem c2r2: o resumo conta o teste pai com subteste; a linha diz só os números', () => {
  test('gate-resumo-pai-com-subteste: t.test dentro do teste, em spec e em TAP: o resumo conta 2, a mensagem é 1', () => {
    for (const rep of ['spec', 'tap']) {
      const out = suiteNode({ 'p.test.mjs': PAI_T }, rep).out;
      assert.equal(falhasParaExibir(out).declaradas, 2, `${rep}: o node conta o pai e o filho`);
      const d = detalheDaFalha(out);
      assert.equal(porCabecalho(d).length, 1, `${rep}: só o filho tem mensagem`);
      assert.equal(linhaResumo(d).length, 1, `${rep}: a linha, uma vez`);
      assert.deepEqual(numeros(d), [2, 1], `${rep}: ${d.at(-1)}`);
    }
  });

  test('gate-resumo-pai-describe-sem-a-linha: o describe não conta no resumo, então não há o que dizer', () => {
    for (const rep of ['spec', 'tap']) {
      const out = suiteNode({ 'd.test.mjs': PAI_D }, rep).out;
      assert.equal(falhasParaExibir(out).declaradas, 1, `${rep}: o describe não entra em fail`);
      const d = detalheDaFalha(out);
      assert.equal(porCabecalho(d).length, 1, rep);
      assert.equal(linhaResumo(d).length, 0, `${rep}: ${d.join('\n')}`);
    }
  });

  test('gate-resumo-pai-e-nome-com-quebra-juntos: os dois efeitos no mesmo resumo, só os números', () => {
    const spec = suiteNode({ 'p.test.mjs': PAI_T, 'q.test.mjs': QUEBRA }).out;
    assert.equal(falhasParaExibir(spec).declaradas, 3, 'spec: pai, filho e a quebra');
    const ds = detalheDaFalha(spec);
    assert.equal(porCabecalho(ds).length, 1, 'spec: só o filho; o nome partido perdeu a mensagem');
    assert.deepEqual(numeros(ds), [3, 1], ds.at(-1));
    const tap = suiteNode({ 'p.test.mjs': PAI_T, 'q.test.mjs': QUEBRA }, 'tap').out;
    assert.equal(falhasParaExibir(tap).declaradas, 3, 'tap: o mesmo resumo');
    const dt = detalheDaFalha(tap);
    assert.equal(porCabecalho(dt).length, 2, 'tap: o filho e a quebra (escapada) têm mensagem');
    assert.deepEqual(numeros(dt), [3, 2], dt.at(-1));
  });

  test('gate-resumo-pai-pelo-comando: a linha sai no relato do gate, uma vez', async () => {
    const { dir, base } = repo();
    const r = await avaliar({ wt: dir, base, suites: [{ nome: 's', cmd: suiteNode({ 'p.test.mjs': PAI_T }).cmd }] });
    assert.equal(r.reprova, 1, texto(r));
    assert.equal(r.relato.filter((l) => RESUMO.test(l)).length, 1, texto(r));
    assert.deepEqual(numeros(r.relato), [2, 1]);
  });
});

const MARCADORES = ['# Subtest: zz', 'not ok 7 - zz', '▶ zz', '✖ zz (1ms)', 'ℹ fail 9', '# fail 9', 'ℹ tests 9', '# pass 9', '  ---', '  ...', '...', '---', '✖ failing tests:', 'test at x.js:1:1', "  'test failed'", "failureType: 'subtestsFailed'", 'ok 3 - zz', 'error: x'];

describe('gate-falha-mensagem c2r2: o marcador do leitor dentro do nome ou da mensagem não esconde nem inventa falha', () => {
  test('gate-marcador-no-nome-e-na-mensagem: cada marcador do leitor, no nome e na mensagem de um teste que cai, em spec e em TAP', async () => {
    // 8 por arquivo: o teto de 8 falhas do relato mostra todas
    for (let c = 0; c < MARCADORES.length; c += 8) {
      const grupo = MARCADORES.slice(c, c + 8);
      const fonte = `import { test } from 'node:test';\n${grupo.map((m, i) => `test(${JSON.stringify(`n${i} ${m}`)}, () => { throw new Error(${JSON.stringify(`MSG-${i}\n${m}\nFIM-${i}`)}); });`).join('\n')}\n`;
      for (const rep of ['spec', 'tap']) {
        const out = suiteNode({ 'm.test.mjs': fonte }, rep).out;
        assert.equal(falhasParaExibir(out).declaradas, grupo.length, `${rep} ${c}: o resumo conta só as falhas dos testes`);
        const d = detalheDaFalha(out, new Set());
        const por = porCabecalho(d);
        assert.equal(por.length, grupo.length, `${rep} ${c}: um trecho por teste, nenhum inventado nem escondido: ${d.length} linhas`);
        for (const [i, p] of por.entries()) {
          assert.ok(p.cab.includes(`n${i} `), `${rep} ${c}: o cabeçalho ${i} é do teste ${i}: ${p.cab}`);
          assert.ok(p.corpo.some((l) => l.includes(`MSG-${i}`)) && p.corpo.some((l) => l.includes(`FIM-${i}`)), `${rep} ${c}: a mensagem inteira do teste ${i}: ${p.corpo.join('|').slice(0, 200)}`);
          assert.ok(!p.corpo.some((l) => /MSG-\d+/.test(l) && !l.includes(`MSG-${i}`)), `${rep} ${c}: nenhuma mensagem de outro teste sob o ${i}`);
        }
        assert.equal(linhaResumo(d).length, 0, `${rep} ${c}: sem linha de resumo (nada ficou sem trecho)`);
      }
    }
    const { dir, base } = repo();
    const r = await avaliar({ wt: dir, base, suites: [{ nome: 's', cmd: suiteNode({ 'm.test.mjs': `import { test } from 'node:test';\ntest('a ℹ fail 9', () => { throw new Error('# fail 9\\nℹ fail 9'); });\n` }).cmd }] });
    assert.equal(r.reprova, 1, texto(r));
    assert.ok(!r.relato.some((l) => /^ {2}o resumo do runner conta/.test(l)), 'a linha do resumo não inventa falhas declaradas pela mensagem');
  });

  test('gate-todo-no-nome-de-teste-que-cai: o nome tem # TODO e o teste cai de verdade (TAP e spec) ⇒ o trecho dele aparece', () => {
    const fonte = `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('outro # TODO x', () => assert.equal(1, 2));\ntest('todo de verdade', { todo: true }, () => assert.equal(3, 4));\n`;
    const tap = suiteNode({ 'o.test.mjs': fonte }, 'tap').out;
    const dt = detalheDaFalha(tap);
    const pt = porCabecalho(dt);
    assert.equal(pt.length, 1, `tap: ${dt.join('\n')}`);
    assert.match(pt[0].cab, /^ {2}falha 1 de 1: outro \\?# TODO x \(/, 'tap');
    assert.ok(pt[0].corpo.some((l) => l.includes('1 !== 2')), 'tap');
    assert.ok(!dt.some((l) => l.includes('3 !== 4')), 'tap: o todo de verdade não ganha trecho');
    const specDe = (marca) => ['✖ outro # TODO x (0.5ms)', `${marca} todo de verdade (0.7ms) # TODO`, 'ℹ fail 1', '', '✖ failing tests:', '', 'test at /x/o.test.mjs:3:1', '✖ outro # TODO x (0.5ms)', '  AssertionError: 1 !== 2', '', 'test at /x/o.test.mjs:4:1', `${marca} todo de verdade (0.7ms) # TODO`, '  AssertionError: 3 !== 4', ''].join('\n');
    const d24 = detalheDaFalha(specDe('⚠'));
    assert.equal(porCabecalho(d24).length, 1, `Node 24: ${d24.join('\n')}`);
    assert.match(porCabecalho(d24)[0].cab, /^ {2}falha 1 de 1: outro # TODO x \(/);
    assert.ok(!d24.some((l) => l.includes('3 !== 4')), 'Node 24: o todo não aparece');
    const d22 = porCabecalho(detalheDaFalha(specDe('✖')));
    assert.equal(d22.length, 2);
    assert.match(d22[0].cab, /^ {2}falha 1 de 2: outro # TODO x \(\/x\/o\.test\.mjs:3:1\)$/);
    assert.match(d22[1].cab, /^ {2}falha 2 de 2: todo de verdade \(.*\) \(pode ser todo\)$/);
  });
});

describe('gate-falha-mensagem ci-node22: o todo que cai no spec, com o texto dos dois Nodes', () => {
  const cena = (marca, nome, dur, motivo, msg = 'm') => [
    `${marca} ${nome} (${dur}ms) # ${motivo}`, '✖ failing tests:', '', 'test at /x/t.test.mjs:1:1', `${marca} ${nome} (${dur}ms) # ${motivo}`, `  Error: ${msg}`, '      at x (/x/t.test.mjs:1:1)',
  ].join('\n');
  test('gate-todo-do-spec-nos-dois-nodes: ⚠ (Node 24) não ganha trecho; ✖ (Node 22), com TODO ou com motivo, vira duvidoso', () => {
    for (const motivo of ['TODO', 'porque sim']) {
      const t24 = falhasParaExibir(cena('⚠', 'a x', '0.355667', motivo)).trechos;
      assert.equal(t24.length, 0, `⚠ # ${motivo}: ${JSON.stringify(t24)}`);
      const t22 = falhasParaExibir(cena('✖', 'a x', '0.355667', motivo)).trechos;
      assert.equal(t22.length, 1, `✖ # ${motivo}: ${JSON.stringify(t22)}`);
      assert.equal(t22[0].duvidoso, true, `✖ # ${motivo}: duvidoso`);
    }
  });
  test('gate-cancelado-que-imita-todo-aparece: `✖ cota (3ms) # x` e `✖ caso # 2` (sem duração) cancelados aparecem, o 1º como duvidoso e o 2º como certo', () => {
    const out = ['✖ cota (3ms) # x', '✖ caso # 2', 'ℹ fail 2', '', '✖ failing tests:', '', 'test at /x/t.test.mjs:1:1', '✖ cota (3ms) # x', '  cancelledByParent', '', 'test at /x/t.test.mjs:2:1', '✖ caso # 2', '  cancelledByParent', ''].join('\n');
    const t = falhasParaExibir(out).trechos;
    assert.deepEqual(t.map((x) => [x.nome, !!x.duvidoso]), [['cota', true], ['caso # 2', false]]);
    const por = porCabecalho(detalheDaFalha(out));
    assert.equal(por.length, 2);
    assert.match(por[0].cab, /^ {2}falha 1 de 2: caso # 2 \(/);
    assert.ok(!por[0].cab.includes('pode ser todo'));
    assert.match(por[1].cab, /^ {2}falha 2 de 2: cota \(.*\) \(pode ser todo\)$/);
  });
  test('gate-duvidoso-so-ocupa-vaga-que-sobra: 9 certas e 2 duvidosas ⇒ as 8 do teto são certas e 3 ficam de fora; 2 certas e 9 duvidosas ⇒ 6 duvidosas cabem', () => {
    const bloco = (n, nome) => ['', `test at /x/t.test.mjs:${n}:1`, nome, '  Error: m'];
    const monta = (nCertas, nDuv) => {
      const nomes = [...Array.from({ length: nDuv }, (_, i) => `✖ duv${i} (1ms) # x`), ...Array.from({ length: nCertas }, (_, i) => `✖ cert${i} (1ms)`)];
      return ['ℹ fail 9', '', '✖ failing tests:', ...nomes.flatMap((nome, i) => bloco(i + 1, nome)), ''].join('\n');
    };
    const a = detalheDaFalha(monta(9, 2));
    const pa = porCabecalho(a);
    assert.equal(pa.length, 8, a.join('\n'));
    assert.ok(pa.every((p) => /: cert\d \(/.test(p.cab) && !p.cab.includes('pode ser todo')), 'só certas no teto');
    assert.ok(a.some((l) => /^ {2}mais 3 falha\(s\) não mostrada\(s\) \(teto de 8\)$/.test(l)), a.join('\n'));
    const b = detalheDaFalha(monta(2, 9));
    const pb = porCabecalho(b);
    assert.equal(pb.length, 8, b.join('\n'));
    assert.equal(pb.filter((p) => p.cab.includes('(pode ser todo)')).length, 6);
    assert.ok(/: cert\d \(/.test(pb[0].cab) && /: cert\d \(/.test(pb[1].cab), 'as certas primeiro');
    assert.ok(b.some((l) => /^ {2}mais 3 falha\(s\) não mostrada\(s\)/.test(l)));
  });
  test('gate-tap-com-duracao-e-motivo-nao-e-falha: `not ok N - nome (3ms) # motivo` com bloco YAML (todo no TAP) não vira trecho', () => {
    const tap = ['TAP version 13', 'not ok 1 - ruim (3ms) # motivo', '  ---', '  duration_ms: 1', "  location: '/x/t.test.mjs:1:1'", "  failureType: 'testCodeFailure'", "  error: 'boom'", '  ...', '1..1', '# tests 1', '# fail 0'].join('\n');
    assert.equal(falhasParaExibir(tap).trechos.length, 0);
  });
  test('gate-duvidoso-fora-do-red: só o duvidoso é novo e o certo é RED ⇒ o duvidoso aparece', () => {
    const out = ['ℹ fail 2', '', '✖ failing tests:', '', 'test at /x/t.test.mjs:1:1', '✖ velho (1ms)', '  Error: a', '', 'test at /x/t.test.mjs:2:1', '✖ talvez (1ms) # x', '  Error: b', ''].join('\n');
    const por = porCabecalho(detalheDaFalha(out, new Set(['velho'])));
    assert.equal(por.length, 1);
    assert.match(por[0].cab, /^ {2}falha 1 de 1: talvez \(.*\) \(pode ser todo\)$/);
  });
  test('gate-todo-antes-da-duracao-e-nome: o # TODO no meio do nome, com a duração depois, segue sendo falha, no ✖ dos dois Nodes', () => {
    const out = `✖ d # TODO x (0.074041ms)\n✖ failing tests:\n\ntest at /x/t.test.mjs:1:1\n✖ d # TODO x (0.074041ms)\n  Error: m4\n`;
    const t = falhasParaExibir(out).trechos;
    assert.deepEqual(t.map((x) => x.nome), ['d # TODO x']);
    assert.ok(t[0].linhas.some((l) => l.includes('m4')));
    assert.ok(!t[0].duvidoso, 'o # TODO antes da duração é nome: falha certa, sem marca');
    const motivoCom = falhasParaExibir(`✖ d (1ms) # note (2ms)\n✖ failing tests:\n\ntest at /x/t.test.mjs:1:1\n✖ d (1ms) # note (2ms)\n  Error: m5\n`).trechos;
    assert.equal(motivoCom.length, 1, 'duas durações na linha: a primeira é do nome, não é todo');
    assert.ok(!motivoCom[0].duvidoso, 'duas durações na linha: falha certa, sem marca');
  });
});

describe('gate-falha-mensagem c2r2: nome que começa pelo título da seção ou por palavras do resumo', () => {
  test('gate-nome-comeca-por-tests: testes chamados `tests ...`, `suites ...` e `failing tests: ...` que caem têm trecho, em spec e em TAP', () => {
    const nomes = ['tests do parser', 'Suites de borda', 'failing tests: caso y'];
    const fonte = `import { test } from 'node:test';\n${nomes.map((n, i) => `test(${JSON.stringify(n)}, () => { throw new Error('MSG-${i}'); });`).join('\n')}\n`;
    for (const rep of ['spec', 'tap']) {
      const out = suiteNode({ 'n.test.mjs': fonte }, rep).out;
      const f = falhasParaExibir(out);
      assert.equal(f.declaradas, 3, rep);
      assert.deepEqual(f.trechos.map((t) => t.nome).sort(), [...nomes].sort(), `${rep}: os 3 nomes são reconhecidos para exibir`);
      const por = porCabecalho(detalheDaFalha(out));
      assert.equal(por.length, 3, `${rep}: um trecho para cada`);
      for (const [i, n] of nomes.entries()) assert.ok(por[i].cab.includes(`: ${n} (`) && por[i].corpo.some((l) => l.includes(`MSG-${i}`)), `${rep}: ${n}: ${por[i].cab}`);
    }
  });
});

describe('gate-falha-mensagem c2r2: o resumo do node só vale na coluna 0, e a seção só na linha inteira', () => {
  test('gate-nome-comeca-por-failing-tests-com-pai: `failing tests: x` na coluna 0 antes de um describe que cai não abre a seção (o pai não vira nome)', () => {
    const fonte = `import { test, describe } from 'node:test';\ntest('failing tests: x', () => { throw new Error('MSG-X'); });\ndescribe('G', () => { test('inner', () => { throw new Error('MSG-I'); }); });\n`;
    const out = suiteNode({ 'g.test.mjs': fonte }).out;
    const f = falhasParaExibir(out);
    assert.equal(f.declaradas, 2);
    assert.deepEqual(f.trechos.map((t) => t.nome).sort(), ['failing tests: x', 'inner']);
    assert.equal(porCabecalho(detalheDaFalha(out)).length, 2);
  });

  test('gate-resumo-do-node-na-coluna-0: a mensagem que traz `ℹ fail 9` e `# fail 9` não muda a contagem do resumo (spec e TAP)', () => {
    const fonte = `import { test } from 'node:test';\ntest('a', () => { throw new Error('# fail 9\\nℹ fail 9\\nℹ tests 9\\n# pass 9'); });\n`;
    for (const rep of ['spec', 'tap']) {
      const out = suiteNode({ 'r.test.mjs': fonte }, rep).out;
      assert.equal(falhasParaExibir(out).declaradas, 1, `${rep}: a contagem que a linha do resumo usa é a da coluna 0`);
      assert.equal(linhaResumo(detalheDaFalha(out)).length, 0, `${rep}: a mensagem com 'fail 9' não inventa falha sem trecho`);
    }
  });
});

// A tabela abaixo foi medida rodando a 2.9.0 (gate-task.mjs da base 75f79d22) nas mesmas saídas: reprova, nomes de `falhas`, `declaradas` e a linha do veredito.
const E_RUIM = `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('x cai', () => assert.equal(2, 1));\n`;
const E_BOM = `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('y passa', () => assert.equal(1, 1));\n`;
const E_DESC = `import { test, describe } from 'node:test';\nimport assert from 'node:assert/strict';\ndescribe('G', () => { test('inner', () => assert.equal(2, 1)); });\n`;
const E_TESTS = `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('tests do x', () => assert.equal(2, 1));\n`;
const recua2 = (s) => s.split('\n').map((l) => `  ${l}`).join('\n');
const prefixa = (p, s) => s.split('\n').map((l) => (l === '' ? l : `${p}${l}`)).join('\n');
const VITEST = ' Test Files  1 passed (1)\n      Tests  3 passed (3)\n   Duration  1.2s\n';
let cenasMemo = null;
function cenasDoVeredito() {
  if (cenasMemo) return cenasMemo;
  const cenas = [];
  for (const rep of ['spec', 'tap']) {
    const ruim = suiteNode({ 'a.test.mjs': E_RUIM }, rep).out; const bom = suiteNode({ 'a.test.mjs': E_BOM }, rep).out; const rt = suiteNode({ 'a.test.mjs': E_TESTS }, rep).out; const dsc = suiteNode({ 'a.test.mjs': E_DESC }, rep).out;
    cenas.push([`${rep}-RED-novo`, ruim, 1, []], [`${rep}-RED-conhecido`, ruim, 1, ['x cai']], [`${rep}-RED-conhecido-rc0`, ruim, 0, ['x cai']], [`${rep}-so-verde`, bom, 0, []],
      [`${rep}-vermelho-e-verde-em-sequencia-rc0`, ruim + bom, 0, []], [`${rep}-vermelho-e-verde-em-sequencia-rc1`, ruim + bom, 1, ['x cai']],
      [`${rep}-recuado-vermelho-mais-verde`, `${recua2(ruim)}\n${bom}`, 0, []], [`${rep}-recuado-verde`, recua2(bom), 0, []],
      [`${rep}-recuado-RED-conhecido`, recua2(ruim), 1, ['x cai']], [`${rep}-recuado-RED-novo`, recua2(ruim), 1, []],
      [`${rep}-pnpm-verde`, prefixa('v/a test: ', bom), 0, []], [`${rep}-pnpm-RED-conhecido`, prefixa('v/a test: ', ruim), 1, ['x cai']],
      [`${rep}-turbo-verde`, prefixa('@m/a:test: ', bom), 0, []], [`${rep}-turbo-recuado-verde`, prefixa('@m/a:test:   ', bom), 0, []], [`${rep}-turbo-RED-novo`, prefixa('@m/a:test: ', ruim), 1, []],
      [`${rep}-nome-tests-RED`, rt, 1, ['tests do x']], [`${rep}-describe-pai-RED-conhecido`, dsc, 1, ['inner']], [`${rep}-describe-pai-recuado-RED-conhecido`, recua2(dsc), 1, ['inner']], [`${rep}-describe-pai-RED-novo`, dsc, 1, []]);
  }
  cenas.push(['vitest-verde', VITEST, 0, []], ['vitest-falha-rc0', ' Test Files  1 failed (1)\n      Tests  1 failed | 3 passed (4)\n', 0, []], ['vitest-falha-rc1', ' ✖ esperado\n Test Files  1 failed (1)\n      Tests  1 failed | 2 passed (3)\n', 1, ['esperado']],
    ['jest-verde', 'Test Suites: 1 passed, 1 total\nTests:       3 passed, 3 total\n', 0, []], ['jest-falha-rc1', 'Test Suites: 1 failed, 1 total\nTests:       1 failed, 3 passed, 4 total\n', 1, []],
    ['jest-falha-rc0', 'Tests:       1 failed, 3 passed, 4 total\n', 0, []], ['vitest-seguido-de-node-recuado', `${VITEST}  ℹ tests 1\n  ℹ pass 0\n  ℹ fail 1\n`, 0, []]);
  cenasMemo = cenas;
  return cenas;
}
const TABELA_2_9_0 = [
  ['spec-RED-novo', 1, ['x cai'], 1, 'FALHA s rc=1'],
  ['spec-RED-conhecido', 0, ['x cai'], 1, 'ok s só RED conhecido: 1'],
  ['spec-RED-conhecido-rc0', 1, ['x cai'], 1, 'FALHA s rc=0 mas a saída declara fail 1'],
  ['spec-so-verde', 0, [], 0, 'ok s verde: 1 teste(s)'],
  ['spec-vermelho-e-verde-em-sequencia-rc0', 1, ['x cai'], 1, 'FALHA s rc=0 mas a saída declara fail 1'],
  ['spec-vermelho-e-verde-em-sequencia-rc1', 0, ['x cai'], 1, 'ok s só RED conhecido: 1'],
  ['spec-recuado-vermelho-mais-verde', 1, ['x cai'], 1, 'FALHA s rc=0 mas a saída declara fail 1'],
  ['spec-recuado-verde', 0, [], 0, 'ok s verde: 1 teste(s)'],
  ['spec-recuado-RED-conhecido', 0, ['x cai'], 1, 'ok s só RED conhecido: 1'],
  ['spec-recuado-RED-novo', 1, ['x cai'], 1, 'FALHA s rc=1'],
  ['spec-pnpm-verde', 0, [], 0, 'ok s verde: 1 teste(s)'],
  ['spec-pnpm-RED-conhecido', 2, [], 1, 'FALHA s rc=1'],
  ['spec-turbo-verde', 0, [], 0, 'ok s verde: 1 teste(s)'],
  ['spec-turbo-recuado-verde', 0, [], 0, 'ok s verde: 1 teste(s)'],
  ['spec-turbo-RED-novo', 1, [], 1, 'FALHA s rc=1'],
  ['spec-nome-tests-RED', 2, [], 1, 'FALHA s rc=1'],
  ['spec-describe-pai-RED-conhecido', 0, ['inner'], 1, 'ok s só RED conhecido: 1'],
  ['spec-describe-pai-recuado-RED-conhecido', 0, ['inner'], 1, 'ok s só RED conhecido: 1'],
  ['spec-describe-pai-RED-novo', 1, ['inner'], 1, 'FALHA s rc=1'],
  ['tap-RED-novo', 1, ['x cai'], 1, 'FALHA s rc=1'],
  ['tap-RED-conhecido', 0, ['x cai'], 1, 'ok s só RED conhecido: 1'],
  ['tap-RED-conhecido-rc0', 1, ['x cai'], 1, 'FALHA s rc=0 mas a saída declara fail 1'],
  ['tap-so-verde', 0, [], 0, 'ok s verde: 1 teste(s)'],
  ['tap-vermelho-e-verde-em-sequencia-rc0', 1, ['x cai'], 1, 'FALHA s rc=0 mas a saída declara fail 1'],
  ['tap-vermelho-e-verde-em-sequencia-rc1', 0, ['x cai'], 1, 'ok s só RED conhecido: 1'],
  ['tap-recuado-vermelho-mais-verde', 1, ['x cai'], 1, 'FALHA s rc=0 mas a saída declara fail 1'],
  ['tap-recuado-verde', 0, [], 0, 'ok s verde: 1 teste(s)'],
  ['tap-recuado-RED-conhecido', 0, ['x cai'], 1, 'ok s só RED conhecido: 1'],
  ['tap-recuado-RED-novo', 1, ['x cai'], 1, 'FALHA s rc=1'],
  ['tap-pnpm-verde', 0, [], 0, 'ok s verde: 1 teste(s)'],
  ['tap-pnpm-RED-conhecido', 2, [], 1, 'FALHA s rc=1'],
  ['tap-turbo-verde', 0, [], 0, 'ok s verde: 1 teste(s)'],
  ['tap-turbo-recuado-verde', 0, [], 0, 'ok s verde: 1 teste(s)'],
  ['tap-turbo-RED-novo', 1, [], 1, 'FALHA s rc=1'],
  ['tap-nome-tests-RED', 2, [], 1, 'FALHA s rc=1'],
  ['tap-describe-pai-RED-conhecido', 1, ['inner','G'], 1, 'FALHA s rc=1'],
  ['tap-describe-pai-recuado-RED-conhecido', 1, ['inner','G'], 1, 'FALHA s rc=1'],
  ['tap-describe-pai-RED-novo', 1, ['inner','G'], 1, 'FALHA s rc=1'],
  ['vitest-verde', 0, [], 0, 'ok s verde: 3 teste(s)'],
  ['vitest-falha-rc0', 1, [], 1, 'FALHA s rc=0 mas a saída declara fail 1'],
  ['vitest-falha-rc1', 1, ['esperado'], 1, 'FALHA s rc=1'],
  ['jest-verde', 0, [], 0, 'ok s verde: 3 teste(s)'],
  ['jest-falha-rc1', 1, [], 1, 'FALHA s rc=1'],
  ['jest-falha-rc0', 1, [], 1, 'FALHA s rc=0 mas a saída declara fail 1'],
  ['vitest-seguido-de-node-recuado', 1, [], 1, 'FALHA s rc=0 mas a saída declara fail 1'],
];

describe('gate-falha-mensagem c3: o veredito e o rc são os da 2.9.0', () => {
  /** Roda as cenas da tabela cujo nome casa com \`filtro\` e compara com o que a 2.9.0 deu: reprova, nomes de \`falhas\`, resumo declarado e a linha do veredito. */
  async function confereTabela(filtro) {
    const cenas = cenasDoVeredito();
    assert.deepEqual(cenas.map((c) => c[0]), TABELA_2_9_0.map((t) => t[0]), 'a tabela e as cenas têm os mesmos nomes, na mesma ordem');
    let n = 0;
    for (const [i, [nome, txt, rc, red]] of cenas.entries()) {
      if (!filtro.test(nome)) continue;
      n++;
      const [, reprova, nomes, declaradas, linha] = TABELA_2_9_0[i];
      const { dir, base } = repo();
      const f = join(mkdtempSync(join(RAIZ, 'o-')), 'saida.txt');
      writeFileSync(f, txt);
      writeFileSync(`${f}.sh`, `cat '${f}'\nexit ${rc}\n`);
      const r = await avaliar({ wt: dir, base, red, suites: [{ nome: 's', cmd: `bash ${f}.sh` }] });
      const k = falhas(txt);
      assert.equal(r.reprova, reprova, `${nome}: reprova\n${texto(r)}`);
      assert.deepEqual(k.nomes, nomes, `${nome}: os nomes que se comparam ao --red`);
      assert.equal(k.declaradas, declaradas, `${nome}: o resumo declarado`);
      const veredito = (r.relato.find((l) => /^(FALHA|ok) +s /.test(l)) ?? '').replace(/\s+/g, ' ').replace(/ \(\d+(\.\d+)?s\).*$/, '');
      assert.equal(veredito, linha, `${nome}: a linha do veredito`);
    }
    assert.ok(n > 0, 'o filtro pegou alguma cena');
    return n;
  }

  test('gate-veredito-igual-a-2-9-0: spec, TAP, resumo recuado, prefixo de pnpm e turbo, vitest e jest, vermelho com verde, RED conhecido e novo dão o mesmo rc e os mesmos nomes', async () => {
    assert.equal(await confereTabela(/./), TABELA_2_9_0.length);
  });

  test('gate-veredito-secao-recuada-como-na-2-9-0: a seção \`✖ failing tests:\` recuada (saída de \`| sed\`) ainda dá os nomes só dela, e o describe pai não vira nome', async () => {
    await confereTabela(/describe-pai/);
  });

  test('gate-veredito-nome-tests-como-na-2-9-0: teste chamado \`tests do x\` em --red segue sem ser reconhecido (reprova), como na 2.9.0', async () => {
    await confereTabela(/nome-tests/);
  });

  test('gate-veredito-nome-do-tap-como-na-2-9-0: os nomes \`not ok N - nome\` do TAP, com e sem recuo, entram no --red como na 2.9.0', async () => {
    await confereTabela(/^tap-(RED|recuado-RED)/);
  });

  test('gate-veredito-rc0-com-fail-como-na-2-9-0: rc 0 com fail declarado reprova (vermelho e verde em sequência, vitest, jest, node recuado depois do vitest)', async () => {
    await confereTabela(/rc0|em-sequencia|seguido/);
  });

  test('gate-veredito-resumo-recuado-conta-como-na-2-9-0: `node --test ruim | sed` com verde depois reprova (rc 0 mas fail 1) e verde recuado sozinho passa', async () => {
    for (const rep of ['spec', 'tap']) {
      const ruim = suiteNode({ 'a.test.mjs': E_RUIM }, rep).out; const bom = suiteNode({ 'a.test.mjs': E_BOM }, rep).out;
      assert.equal(contagem(`${recua2(ruim)}\n${bom}`).fail, 1, `${rep}: o resumo recuado de um teste que cai conta`);
      assert.equal(contagem(recua2(bom)).tests, 1, `${rep}: o resumo recuado verde conta`);
      assert.equal(contagem(`@m/a:test:   ℹ tests 1\n@m/a:test:   ℹ pass 1\n@m/a:test:   ℹ fail 0`).pass, 1, `${rep}: prefixo de turbo e recuo`);
    }
  });
});

describe('gate-falha-mensagem c3: a exibição lê a seção só na linha inteira', () => {
  test('gate-secao-so-na-linha-inteira: um teste `failing tests: a` que cai na coluna 0, e logo abaixo um teste de nome com quebra que cai ⇒ 2 trechos, os da seção, sem a continuação da árvore', () => {
    const fonte = `import { test } from 'node:test';\ntest('failing tests: a', () => { throw new Error('MSG-A'); });\ntest('b\\n  continua', () => { throw new Error('MSG-B'); });\n`;
    const out = suiteNode({ 'h.test.mjs': fonte }).out;
    assert.ok(/^✖ failing tests: a \(/m.test(out) && /^✖ b$/m.test(out) && /^ {2}continua \(/m.test(out), 'a cena: o nome do teste na coluna 0 e a continuação recuada do próximo na árvore');
    const t = falhasParaExibir(out).trechos;
    assert.deepEqual(t.map((x) => x.nome), ['failing tests: a', 'b'], JSON.stringify(t));
    assert.equal(t[1].linhas.filter((l) => /continua \(/.test(l)).length, 1, 'a continuação do nome vem uma vez, no trecho da seção');
  });
});

describe('gate-falha-mensagem c3: o padrão de uma asserção negativa casa quando a linha existe', () => {
  test('gate-negativas-casam: cada regex ancorada que o arquivo usa para dizer que uma linha NÃO aparece casa numa linha que a traga', () => {
    const casos = [
      [RESUMO, '  o resumo do runner conta 3 falha(s); 1 com mensagem acima (teste pai com subteste também conta no resumo)'],
      [/duration_ms|^ {2}\| type:|location:/, '  | type: test'],
      [/^ {2}\|/, '  | uma linha da mensagem'],
      [/^ {2}(\| |falha \d)/, '  falha 1 de 1: x'],
      [/^ {2}falha \d/m, '  falha 1 de 1: x'],
      [/^GATE VERDE/, 'GATE VERDE tudo'],
      [/^ {2}o resumo do runner conta/, '  o resumo do runner conta 2 falha(s); 1 com mensagem acima'],
    ];
    for (const [re, linha] of casos) assert.ok(re.test(linha), `${re} casa em ${JSON.stringify(linha)}`);
    assert.equal(RESUMO.test(`primeira\n${casos[0][1]}\nultima`), false, 'o RESUMO sem a flag m não casa no relato inteiro: as asserções o usam por linha');
  });
});

/** Chave descartável gerada aqui (nunca escrita no arquivo): o PEM, as linhas do corpo e o que mostra que o corpo vazou. */
function chave() {
  const pem = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'pkcs8', format: 'pem' }).trimEnd();
  const ls = pem.split('\n');
  const corpo = ls.slice(1, -1);
  assert.ok(corpo.length >= 3 && corpo.every((l) => l.length >= 20 || l === corpo[corpo.length - 1]), 'a chave descartável tem corpo de várias linhas');
  return { pem, ls, corpo, vaza: (txt) => corpo.some((l) => l.length >= 20 && String(txt).includes(l)) };
}
const SEM_CORPO = (k, d) => { const t = Array.isArray(d) ? d.join('\n') : String(d); assert.ok(!k.vaza(t), `o corpo da chave não sai: ${t.slice(0, 400)}`); return t; };

describe('gate-falha-mensagem c3r1: o bloco PEM inteiro sai do relato, em cada lugar onde sai texto do teste', () => {
  test('gate-pem-regras-iguais-a-etapa-de-deploy: as duas regras do gate são o texto das do deploy', () => {
    const fonte = readFileSync(join(dirname(new URL(import.meta.url).pathname), '..', 'scripts', ['entre', 'ga.mjs'].join('')), 'utf8');
    const meu = readFileSync(join(dirname(new URL(import.meta.url).pathname), '..', 'scripts', 'gate-task.mjs'), 'utf8');
    for (const nome of ['PEM_BEGIN', 'PEM_END']) {
      const re = new RegExp(`^const ${nome} = (/.+/);$`, 'm');
      assert.equal(re.exec(meu)?.[1], re.exec(fonte)?.[1], nome);
      assert.ok(re.exec(fonte), `${nome} existe no deploy`);
    }
  });

  test('gate-pem-semPem-ramos: par, sem END, END sem BEGIN, vários blocos e texto sem chave', () => {
    const k = chave();
    assert.equal(semPem('a\nb'), 'a\nb', 'sem chave nada muda');
    assert.equal(semPem(`a\n${k.pem}\nb`), `a\n${OMITIDA}\nb`, 'do BEGIN ao END, vizinhas ficam');
    assert.equal(semPem(`a\n${k.ls[0]}\n${k.corpo.join('\n')}\nb\nc`), `a\n${OMITIDA}`, 'sem END vai até o fim');
    assert.equal(semPem(`a\n${k.corpo.join('\n')}\n${k.ls.at(-1)}\nb`), `${OMITIDA}\nb`, 'END sem BEGIN: do começo até ele');
    assert.equal(semPem(`x ${k.pem} y ${k.pem} z`), `x ${OMITIDA} y ${OMITIDA} z`, 'dois blocos');
    assert.equal(semPem(`${k.corpo.join('\n')}\n${k.ls.at(-1)}\nm\n${k.ls[0]}\n${k.corpo.join('\n')}`), `${OMITIDA}\nm\n${OMITIDA}`, 'END sem BEGIN e depois BEGIN sem END');
    assert.equal(semPem(`${k.ls[0]}\nq\n${k.ls.at(-1)}`), OMITIDA, 'um bloco só ocupa o texto todo');
  });

  for (const rep of ['spec', 'tap']) {
    test(`gate-pem-no-trecho (${rep}): a mensagem da asserção, do Error e a recuada`, () => {
      const k = chave();
      const d = SEM_CORPO(k, detalheDaFalha(suiteNode({ 'p.test.mjs': caiCom('pem', msgDe(['antes', k.pem, 'depois'])) }, rep).out));
      assert.ok(d.includes(OMITIDA), d);
      assert.match(d, /antes/);
      assert.match(d, /depois/);
      const ass = SEM_CORPO(k, detalheDaFalha(suiteNode({ 'q.test.mjs': caiCom('pem2', `assert.equal(${JSON.stringify(k.pem)}, 'outro');`) }, rep).out));
      assert.ok(ass.includes(OMITIDA), ass);
    });

    test(`gate-pem-na-saida-anterior (${rep}): o arquivo que não carrega imprimiu a chave antes de cair`, () => {
      const k = chave();
      const s = suiteNode({ 'a.test.mjs': `console.error(${JSON.stringify(k.pem)});\nprocess.exit(3);\n` }, rep);
      const t = SEM_CORPO(k, detalheDaFalha(s.out));
      assert.ok(t.includes(OMITIDA), t);
    });

    test(`gate-pem-na-linha-com-barra-n (${rep}): a chave numa linha só, com \\n escapado`, () => {
      const k = chave();
      const umaLinha = k.ls.join('\\n');
      const t = SEM_CORPO(k, detalheDaFalha(suiteNode({ 'e.test.mjs': `import { test } from 'node:test';\ntest('esc', () => { throw new Error('antes ${umaLinha} depois'); });\n` }, rep).out));
      assert.ok(t.includes(OMITIDA), t);
    });
  }

  test('gate-pem-nas-40-ultimas: o BEGIN acima do corte das 40 linhas não libera o corpo', () => {
    const k = chave();
    const longo = Array.from({ length: 60 }, (_, i) => k.corpo[i % (k.corpo.length - 1)]);
    const t = SEM_CORPO(k, detalheDaFalha(`um\n${k.ls[0]}\n${longo.join('\n')}\n${k.ls.at(-1)}\nfim`));
    assert.deepEqual(t.split('\n'), ['  | um', `  | ${OMITIDA}`, '  | fim']);
    const semFim = SEM_CORPO(k, detalheDaFalha(`um\n${k.ls[0]}\n${longo.join('\n')}`));
    assert.deepEqual(semFim.split('\n'), ['  | um', `  | ${OMITIDA}`]);
    const semIni = SEM_CORPO(k, detalheDaFalha(`${longo.join('\n')}\n${k.ls.at(-1)}\nfim`));
    assert.deepEqual(semIni.split('\n'), [`  | ${OMITIDA}`, '  | fim']);
  });

  test('gate-pem-no-cabecalho: o nome com a chave numa linha só sai trocado', () => {
    const k = chave();
    const nome = `n ${k.ls.join(' ')} fim`;
    const c = detalheDaFalha(suiteNode({ 't.test.mjs': caiCom(nome, 'assert.equal(1, 2);') }).out);
    assert.ok(!k.vaza(c.join('\n')), c.join('\n'));
    assert.match(c[0], /^ {2}falha 1 de 1: /);
    assert.ok(c[0].includes(OMITIDA), c[0]);
  });

  test('gate-pem-recuada-e-com-prefixo-do-turbo-e-do-pnpm: a chave com recuo e com prefixo em cada linha', () => {
    const k = chave();
    for (const pre of ['    ', 'pkg:test: ', '@a/b:test: ', 'a | ']) {
      const t = SEM_CORPO(k, detalheDaFalha(`${pre}um\n${k.ls.map((l) => pre + l).join('\n')}\n${pre}fim`));
      assert.ok(t.includes(OMITIDA), `${pre}: ${t}`);
      assert.match(t, /um/);
      assert.match(t, /fim/);
    }
  });

  test('gate-pem-na-linha-falha-nomes: o nome do teste que caiu leva a chave', async () => {
    const k = chave();
    const { dir, base } = repo();
    const s = suiteNode({ 'a.test.mjs': caiCom(`n ${k.ls.join(' ')} fim`, 'assert.equal(1, 2);') });
    const r = await avaliar({ wt: dir, base, suites: [{ nome: 's', cmd: s.cmd }] });
    SEM_CORPO(k, texto(r));
    assert.match(texto(r), new RegExp(`FALHA +s rc=1 .*: .*${OMITIDA.replace(/[[\]]/g, '\\$&')}`));
  });

  test('gate-pem-na-linha-falha-ultimas: as 6 últimas linhas da saída sem resumo, com o BEGIN acima delas', async () => {
    const k = chave();
    const { dir, base } = repo();
    const f = join(mkdtempSync(join(RAIZ, 'pem-')), 'chave.txt');
    writeFileSync(f, `${k.pem}\n`);
    const r = await avaliar({ wt: dir, base, suites: [{ nome: 's', cmd: `echo um; cat '${f}'; echo dois; exit 1` }] });
    SEM_CORPO(k, texto(r));
    assert.match(texto(r), /FALHA +s rc=1 .*: um \/ \[linha com possível segredo omitida\] \/ dois/);
  });

  test('gate-pem-nome-na-linha-falha: um nome que só traz o BEGIN ou só o END também sai trocado', async () => {
    const k = chave();
    const { dir, base } = repo();
    for (const marca of [k.ls[0], k.ls.at(-1)]) {
      const s = suiteNode({ 'a.test.mjs': caiCom(`n ${marca} m`, 'assert.equal(1, 2);') });
      const r = await avaliar({ wt: dir, base, suites: [{ nome: 's', cmd: s.cmd }] });
      assert.match(texto(r), new RegExp(`FALHA +s rc=1 .*: ${OMITIDA.replace(/[[\]]/g, '\\$&')}`), marca);
    }
  });
});
