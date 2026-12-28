// GM-26 T7 (REQ-TOK-1, REQ-POU-1, P9): a costura entre o mod e o CLI. Os arquivos que o mod grava (`gravarContexto`, `gravarBase`, os `{argv, stdin}` REAIS de mod/painel.mjs,
// executados por `spawnSync` num repositório temporário) são os que o `loop.mjs proxima`, `iniciar` e `decidido` REAIS leem. Nenhum teste monta a leitura à mão: se o mod gravar um campo
// que o CLI não entende (ou deixar de gravar um que ele pede), é aqui que cai.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { gravarContexto, gravarBase } from '../../mod/painel.mjs';
import { codigoPonte } from '../dist/pouso.js';
import { ambiente, novoTmp, planoDe } from './_loop-cli-helpers.mjs';
import { FAKE_BIN, Pai } from './fumaca-gm31/caminhada.mjs';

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

// GM-32 T40 (backlog 395, review T33 r2 MINOR 1): Esc + /clear com agente vivo de outra task. O mod grava `despacho.negado` pela ponte (`op: 'append'`, o pedido que `desfazerNegados` faz) e o `proxima` REAL
// lê o diário: a mesma conversa (o mesmo processo `claude`) em outra sessão depois do /clear é a dona `minha_de_antes`, e a regra do núcleo (`dist/loop.js`) decide entre `continuar` e `esperar agentes vivos`.
describe('Esc e /clear com agente vivo: o que o mod grava é o que o `proxima` lê', () => {
  const GATES = join(dirname(fileURLToPath(import.meta.url)), '..');
  const LOOP = join(GATES, 'scripts', 'loop.mjs');
  const URL_DIARIO = pathToFileURL(join(GATES, 'dist', 'diario.js')).href;
  const UMA_E_DEPENDENTE = [{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }, { id: 'T2', deps: ['T1'], arquivos: ['src/t2.txt'] }];

  /** `negado`: quando o mod gravou o `despacho.negado` da T1: `depois` do `iniciar` (Agent negado), `antes` dele (de um despacho anterior) ou `nunca` (o Esc cortou o turno antes do mod gravar). */
  async function cenario(negado, quem) {
    const amb = ambiente({ plano: planoDe(UMA_E_DEPENDENTE) });
    const base = novoTmp('gm32-t40e-');
    const [estado, fake, conta, home, bin] = ['estado', 'fake', 'conta', 'home', 'bin'].map((n) => { const d = join(base, n); mkdirSync(d, { recursive: true }); return d; });
    writeFileSync(join(fake, 'modo'), 'normal');
    const PATH = `${FAKE_BIN}:${amb.env.PATH}`;
    assert.equal(PATH.split(':').find((d) => existsSync(join(d, 'claude'))), FAKE_BIN, 'o primeiro claude do PATH é o falso: sessão real nunca em teste');
    const env = (sessao) => ({ ...amb.env, PATH, HOME: home, GABARITO_ESTADO_DIR: estado, FAKE_CLAUDE_DIR: fake, CLAUDE_CONFIG_DIR: conta, CLAUDE_PROJECT_DIR: amb.dir, CLAUDE_CODE_SESSION_ID: sessao });
    const A = new Pai({ base, bin }, 'claude-a');
    const cli = (sessao, args) => A.rodar(LOOP, args, env(sessao), amb.dir);
    // o que o mod pede à ponte quando um `Agent` é negado (`gravar($, c, { agente: 'orquestrador', tipo: 'despacho.negado', dados: { task } })`), rodado como o host o roda
    const modGrava = async () => A.rodar('--input-type=module', ['-e', codigoPonte(URL_DIARIO)], env('S1'), amb.dir, JSON.stringify({ op: 'append', dir: amb.entregas, cwd: amb.dir, sessao: 'S1', ev: { agente: 'orquestrador', tipo: 'despacho.negado', dados: { task: 'T1' } } }));
    try {
      if (negado === 'antes') assert.equal((await modGrava()).j?.ok, true);
      assert.equal((await cli('S1', ['abrir', 'T1'])).rc, 0);
      assert.equal((await cli('S1', ['iniciar', 'T1', 'implementador'])).rc, 0);
      if (negado === 'depois') {
        const g = await modGrava();
        assert.equal(g.j?.ok, true, `o mod grava o despacho.negado: ${g.out}${g.err}`);
      }
      // /clear: a sessão muda, o processo é o mesmo
      return await quem(cli, amb);
    } finally {
      await A.matar();
    }
  }
  const acaoDe = async (cli, vivos) => (await cli('S2', ['proxima', '--sessao', 'S2', '--vivos', String(vivos)])).j.acao;

  test('costura-esc-clear-vivos-de-outra-task: com o `despacho.negado` do mod depois do `iniciar`, `proxima --vivos 1` devolve `esperar` por agentes vivos; sem ele, ou com ele antes do `iniciar`, o agente vivo é o da task: `continuar`', async () => {
    const depois = await cenario('depois', (cli) => acaoDe(cli, 1));
    assert.deepEqual(depois, { tipo: 'esperar', motivo: 'agentes vivos' }, 'o agente vivo é de outra task: espera, não segue a T1');
    const nunca = await cenario('nunca', (cli) => acaoDe(cli, 1));
    assert.deepEqual([nunca.tipo, nunca.task], ['continuar', 'T1'], 'sem a negação o agente vivo é o da T1 (a regra `minha_de_antes`)');
    const antes = await cenario('antes', (cli) => acaoDe(cli, 1));
    assert.deepEqual([antes.tipo, antes.task], ['continuar', 'T1'], 'a negação de antes do `iniciar` não vale para ele');
  });

  test('costura-esc-clear-sem-vivos: com o `despacho.negado` do mod e 0 agentes vivos a T1 é retomada (o despacho negado nunca existiu como agente) pela dona `minha_de_antes`', async () => {
    const r = await cenario('depois', (cli) => acaoDe(cli, 0));
    assert.deepEqual(r, { tipo: 'retomar', task: 'T1' });
  });
});

// GM-28 T6b (REQ-POU-4): o `semLoop` que a ponte REAL devolve é o que o mod entrega à decisão da T6. Se a ponte renomear um campo (ou o mod ler outro), `podeLimparSemLoop` cai em `campo_ausente` aqui.
describe('costura da conversa sem loop (T6b)', () => {
  const GATES = join(dirname(fileURLToPath(import.meta.url)), '..');
  const repo = ({ chave, pausar }) => {
    const d = novoTmp('gm28-t6b-');
    const git = (...a) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.local', ...a], { cwd: d, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); };
    git('init', '-q');
    git('symbolic-ref', 'HEAD', 'refs/heads/feat/PBI-7-x');
    writeFileSync(join(d, 'harness.config.json'), JSON.stringify({ contexto: { pouso_sem_entrega: chave } }));
    git('add', '.'); git('commit', '-qm', 'i');
    git('update-ref', 'refs/remotes/origin/HEAD', 'HEAD');
    if (pausar) { mkdirSync(join(d, '.harness'), { recursive: true }); writeFileSync(join(d, '.harness', 'PAUSAR'), ''); }
    return d;
  };
  const ponteReal = (d) => {
    const url = 'file://' + encodeURI(join(GATES, 'dist', 'diario.js'));
    const r = spawnSync('node', ['--input-type=module', '-e', codigoPonte(url)], { input: JSON.stringify({ op: 'dir', cwd: d, sessao: 's1', semLoop: true }), encoding: 'utf8', cwd: d, env: { PATH: process.env.PATH ?? '', HOME: d } });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  test('costura-semloop-campos: a resposta real da ponte alimenta a decisão sem campo ausente: a chave e a pausa que ela lê chegam como o mod as passa', async () => {
    const { estadoSemLoop } = await import('../../mod/gabarito.mjs');
    const { podeLimparSemLoop } = await import('../dist/pouso.js');
    for (const [chave, pausar, motivo] of [[true, false, 'campo_ausente'], [true, true, 'pausado'], [false, false, 'chave_desligada']]) {
      const r = ponteReal(repo({ chave, pausar }));
      assert.equal(r.ok, true);
      const estado = estadoSemLoop(r.semLoop, { percent: 60, x: 50, agentesVivos: 0, turnoEncerrado: true });
      assert.equal(estado.chave, chave, 'a chave lida de origin/HEAD');
      assert.equal(estado.pausado, pausar, 'o PAUSAR do repositório');
      assert.equal(estado.recusada, false);
      assert.equal(estado.loopAtivo, false);
      for (const campo of ['onboarding', 'chave', 'recusada', 'pausado']) assert.equal(typeof estado[campo], 'boolean', campo);
      const dec = podeLimparSemLoop(estado);
      assert.equal(dec.limpa, false);
      assert.equal(dec.motivo, motivo);
      // tudo valendo: só faltam os 2 sinais que o mod não lê, e a decisão manda avisar (não é campo da ponte que falta)
      if (motivo === 'campo_ausente') assert.deepEqual([dec.avisa, dec.ausentes], [true, ['comandoEmSegundoPlano', 'perguntaAberta']]);
    }
  });
});
