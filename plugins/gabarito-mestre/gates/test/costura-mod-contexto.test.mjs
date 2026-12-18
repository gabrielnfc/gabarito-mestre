// GM-26 T7 (REQ-TOK-1, REQ-POU-1, P9): a costura entre o mod e o CLI. Os arquivos que o mod grava (`gravarContexto`, `gravarBase`, os `{argv, stdin}` REAIS de mod/painel.mjs,
// executados por `spawnSync` num repositório temporário) são os que o `loop.mjs proxima`, `iniciar` e `decidido` REAIS leem. Nenhum teste monta a leitura à mão: se o mod gravar um campo
// que o CLI não entende (ou deixar de gravar um que ele pede), é aqui que cai.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { gravarContexto, gravarBase } from '../../mod/painel.mjs';
import { ambiente, planoDe } from './_loop-cli-helpers.mjs';

const M = 1_000_000;
const TRES = [{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }, { id: 'T2', deps: [], arquivos: ['src/t2.txt'] }, { id: 'T3', deps: [], arquivos: ['src/t3.txt'] }];
const plano = () => ambiente({ plano: planoDe(TRES) });

/** Executa o `{argv, stdin}` do mod como o host o executaria: `$.process.run(argv, { cwd, stdin })`. */
const executar = (amb, q) => {
  assert.ok(q !== null, 'o mod devolveu null: a forma está fora do contrato');
  const r = spawnSync(q.argv[0], q.argv.slice(1), { cwd: amb.dir, input: q.stdin, encoding: 'utf8' });
  assert.equal(r.status, 0, `${q.argv[2].slice(0, 30)}: ${r.stderr}`);
};
const contexto = (amb, sessao, campos) => executar(amb, gravarContexto({ sessao, fonte: 'mod', emMs: Date.now(), ...campos }));
const base = (amb, sessao, campos) => executar(amb, gravarBase({ sessao, emMs: Date.now(), ...campos }));
const lerJson = (amb, nome) => JSON.parse(readFileSync(join(amb.dir, '.harness', 'contexto', nome), 'utf8'));
const proxima = (amb, sessao = 'S1') => {
  const r = amb.cli(['proxima', '--sessao', sessao, '--vivos', '0']);
  assert.equal(r.rc, 0, r.out + r.err);
  return r;
};
const ok = (amb, args) => {
  const r = amb.cli(args);
  assert.equal(r.rc, 0, `${args.join(' ')}: ${r.out}${r.err}`);
  return r;
};

describe('o que o mod grava é o que o CLI lê', () => {
  test('costura-primeiro-turno: 107 mil com `aguardando` (com e sem percent), janela de 200 mil ⇒ `proxima` despacha, nada pousa e o `iniciar` aceita', () => {
    const amb = plano();
    contexto(amb, 'S1', { percent: 53.5, tokens: 107_000, janela: 200_000, aguardando: true });
    const arq = lerJson(amb, 'S1.json');
    assert.equal(arq.aguardando, true, 'o arquivo do mod leva a marca "medindo"');
    assert.equal(arq.tokens, 107_000);
    assert.equal(arq.janela, 200_000);
    const r = proxima(amb);
    assert.equal(r.j.acao.tipo, 'despachar', JSON.stringify(r.j.acao));
    assert.equal(r.j.sinais.percent, null, 'medindo não é zero nem limite');
    assert.equal(r.j.sinais.x, 101, 'X nunca é atingido enquanto mede');
    // 1o turno logo depois do /clear: o motor ainda não deu percent. O gravador aceita só a marca e o CLI a lê como "medindo", nunca "sem leitura"
    contexto(amb, 'S1', { percent: undefined, tokens: 107_000, janela: 200_000, aguardando: true });
    assert.equal('percent' in lerJson(amb, 'S1.json'), false);
    assert.equal(proxima(amb).j.acao.tipo, 'despachar');
    ok(amb, ['abrir', 'T1']);
    ok(amb, ['iniciar', 'T1', 'implementador']);
  });

  test('costura-base-e-limite: `gravarBase` grava a base e reescreve a leitura sem `aguardando`; 149.999 segue, 150.000 ⇒ `pousar` e o `iniciar` recusa', () => {
    const amb = plano();
    contexto(amb, 'S1', { percent: 20, tokens: 40_000, janela: 200_000, aguardando: true });
    base(amb, 'S1', { tokens: 107_000, janela: 200_000, percent: 53.5 });
    assert.deepEqual(Object.keys(lerJson(amb, 'base.S1.json')).sort(), ['em', 'janela', 'tokens']);
    assert.equal(lerJson(amb, 'base.S1.json').tokens, 107_000);
    const leitura = lerJson(amb, 'S1.json');
    assert.equal('aguardando' in leitura, false, 'a leitura volta sem a marca: a base já existe');
    assert.equal(leitura.tokens, 107_000);
    // a task aprovada: há fronteira (veredito), então o limite decide
    amb.aprovar('T1');
    ok(amb, ['abrir', 'T2']);
    ok(amb, ['abrir', 'T3']);
    contexto(amb, 'S1', { percent: 74.9995, tokens: 149_999, janela: 200_000 });
    const abaixo = proxima(amb);
    assert.equal(abaixo.j.sinais.x, 75, 'base 107 mil: limite 150 mil de 200 mil');
    assert.deepEqual(abaixo.j.acao, { tipo: 'integrar', tasks: ['T1'] }, 'abaixo do limite o loop segue (não pousa)');
    contexto(amb, 'S1', { percent: 75, tokens: 150_000, janela: 200_000 });
    assert.deepEqual(proxima(amb).j.acao, { tipo: 'pousar' }, 'a conversa não é suja: a base está no arquivo (sem `antes`)');
    const recusa = amb.cli(['iniciar', 'T3', 'implementador', '--sessao', 'S1']);
    assert.notEqual(recusa.rc, 0, 'no limite o `iniciar` recusa');
    assert.match(recusa.j?.erro ?? recusa.out + recusa.err, /pouso_pendente|contexto_acima_do_limite/);
  });

  test('costura-suja: sem base a conversa é suja ⇒ `pousar` com `antes: decidido`; depois do `decidido` real, sem `antes`; o registro de outra sessão não vale', () => {
    const amb = plano();
    contexto(amb, 'S1', { percent: 40, tokens: 400_000, janela: M });
    assert.deepEqual(proxima(amb).j.acao, { tipo: 'pousar', antes: 'decidido' });
    ok(amb, ['decidido', '--nada', '--sessao', 'S2']);
    assert.deepEqual(proxima(amb).j.acao, { tipo: 'pousar', antes: 'decidido' });
    ok(amb, ['decidido', '--texto', 'usar a fila X', '--sessao', 'S1']);
    assert.deepEqual(proxima(amb).j.acao, { tipo: 'pousar' });
  });

  test('costura-sem-tokens: leitura só com `percent` (motor sem tokens) ⇒ vale a porcentagem, com aviso, e a conversa não é suja', () => {
    const amb = plano();
    contexto(amb, 'S1', { percent: 10 });
    const r = proxima(amb);
    assert.equal(r.j.acao.tipo, 'despachar');
    assert.equal(r.j.sinais.percent, 10);
    assert.ok(r.j.aviso.some((a) => /sem tokens na leitura do contexto: vale só a porcentagem/.test(a)), JSON.stringify(r.j.aviso));
  });

  test('costura-duas-sessoes: cada sessão tem o seu par de arquivos; a marca e a base de uma nunca aparecem na outra', () => {
    const amb = plano();
    contexto(amb, 'S1', { percent: 20, tokens: 40_000, janela: 200_000, aguardando: true });
    contexto(amb, 'S2', { percent: 20, tokens: 40_000, janela: 200_000 });
    base(amb, 'S2', { tokens: 40_000, janela: 200_000 });
    assert.equal(existsSync(join(amb.dir, '.harness', 'contexto', 'base.S1.json')), false);
    assert.equal(lerJson(amb, 'S1.json').aguardando, true);
    assert.equal('aguardando' in lerJson(amb, 'S2.json'), false);
    assert.equal(proxima(amb, 'S1').j.sinais.x, 101);
    assert.notEqual(proxima(amb, 'S2').j.sinais.x, 101);
  });

  test('costura-worktree: o mod grava de dentro da worktree da task e o CLI da raiz principal lê o mesmo par de arquivos (a raiz é a do `--git-common-dir`)', () => {
    const amb = plano();
    const wt = amb.aprovar('T1'); // com veredito há fronteira: o limite decide
    const deDentro = (q) => { const r = spawnSync(q.argv[0], q.argv.slice(1), { cwd: wt, input: q.stdin, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); };
    deDentro(gravarBase({ sessao: 'S1', tokens: 60_000, janela: M, emMs: Date.now() }));
    deDentro(gravarContexto({ sessao: 'S1', fonte: 'mod', emMs: Date.now(), percent: 40, tokens: 400_000, janela: M }));
    assert.equal(existsSync(join(wt, '.harness', 'contexto')), false, 'nada fica dentro da worktree');
    assert.equal(lerJson(amb, 'base.S1.json').tokens, 60_000);
    assert.deepEqual(proxima(amb).j.acao, { tipo: 'pousar' }, 'com a base gravada a conversa não é suja');
  });

  test('gravadores-recusam-forma-torta: sem tokens/janela válidos a base não é gravada; sem percent e sem `aguardando` a leitura não é gravada; nada vira zero', () => {
    assert.equal(gravarBase({ sessao: 'S1', tokens: -1, janela: 200_000, emMs: 1 }), null);
    assert.equal(gravarBase({ sessao: 'S1', tokens: 10, janela: 0, emMs: 1 }), null);
    assert.equal(gravarBase({ sessao: '../x', tokens: 10, janela: 100, emMs: 1 }), null);
    assert.equal(gravarContexto({ sessao: 'S1', fonte: 'mod', emMs: 1, tokens: 10, janela: 100 }), null);
    assert.equal(gravarContexto({ sessao: 'S1', fonte: 'mod', emMs: 1, percent: 'x' }), null);
    const so = JSON.parse(gravarContexto({ sessao: 'S1', fonte: 'mod', emMs: 1, percent: 5, tokens: -3, janela: 0 }).stdin);
    assert.equal('tokens' in so, false, 'token inválido não vai');
    assert.equal('janela' in so, false, 'janela zero não vai');
  });
});
