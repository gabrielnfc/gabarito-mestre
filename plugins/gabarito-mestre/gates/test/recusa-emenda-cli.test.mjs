// GM-34 T2 (REQ-TET-1, #132 item 1): a recusa da Sombra no teto diz a saída (`liberacao.saida` e `aviso`); a recusa nunca libera.
// Tudo pelo CLI real (loop.mjs e sombra.mjs) sobre um repo temporário; nenhuma sessão real do `claude`.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { AQUI, ambiente, comOrigin, bytesDoDiario, proporArgs, escreve, IMPL_E, APROVA_E, INTEGRA_E } from './_loop-cli-helpers.mjs';
import { estadoDe as estadoNucleo, ordenar as ordenarNucleo } from '../dist/loop.js';

const SOMBRA = join(AQUI, '..', 'scripts', 'sombra.mjs');
const PLUGIN = join(AQUI, '..', '..');
const CFG = { sombra: { libera_teto: true, julga_emendas: true } };
const BOA = { resposta: 'não libera', texto: 'a spec não sustenta outro ciclo', pergunta_enviesada: false, fontes: ['docs/spec.md:3'] };
const REQ_DA = { T0: 'REQ-D-1', T1: 'REQ-A-1', T2: 'REQ-B-1', T3: 'REQ-C-1', T4: 'REQ-E-1', T5: 'REQ-B-1', T6: ['REQ-A-1', 'REQ-B-1'] };

/** Repo temporário com só as tasks pedidas (T5 divide o REQ-B-1 com a T2); a config de origin é a dada (`null` = sem origin). */
const ambNovo = (ids, cfg = CFG) => {
  const plano = { entrega: 'GM-10', spec: 'docs/spec.md', tasks: ids.map((id) => ({ id, deps: [], arquivos: [`src/${id.toLowerCase()}.txt`], ...(REQ_DA[id] === undefined ? {} : { reqs: [REQ_DA[id]].flat() }) })) };
  const amb = ambiente({ plano });
  mkdirSync(join(amb.dir, 'docs'), { recursive: true });
  writeFileSync(join(amb.dir, 'docs', 'spec.md'), '# Spec\n\n' + ['A', 'B', 'C', 'D', 'E'].map((x) => `**REQ-${x}-1** regra ${x}.\n`).join('\n'));
  if (cfg !== null) comOrigin(amb, cfg);
  return amb;
};
const ts = (s) => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString();
/** Task no teto (2 rodadas REPROVADAS) com o relógio dado, em segundos: cada passada leva 1 s (dentro do orçamento da T0) ou 30 s (`lento`: acima de 4,5× a mediana). */
function forjaTeto(amb, task, { desde, lento = false }) {
  const f = lento ? 30 : 1;
  const lista = [
    [desde, 'task.iniciada', { task, papel: 'implementador' }], [desde + f, 'task.concluida', { task, sha: 'a'.repeat(40) }],
    [desde + f + 1, 'review.veredito', { task, veredito: 'REPROVADO', rodada: 1, blocker: 0, major: 1 }],
    [desde + f + 2, 'task.iniciada', { task, papel: 'correcao' }], [desde + 2 * f + 2, 'task.concluida', { task, sha: 'b'.repeat(40) }],
    [desde + 2 * f + 3, 'review.veredito', { task, veredito: 'REPROVADO', rodada: 2, blocker: 0, major: 1 }],
  ];
  for (const [s, tipo, dados] of lista) escreve(amb, 'loop', tipo, dados, ts(s));
}
/** A task integrada em 1 s (a mediana do orçamento das outras). */
function forjaIntegrada(amb, task) {
  [...IMPL_E(task), APROVA_E(task), INTEGRA_E(task)].forEach(([tipo, dados], i) => escreve(amb, 'loop', tipo, dados, ts(1 + i)));
}
const sombra = (amb, args) => {
  const r = spawnSync(process.execPath, [SOMBRA, ...args], { cwd: amb.dir, encoding: 'utf8', env: amb.env });
  let j = null;
  try { j = JSON.parse(r.stdout.trim()); } catch { /* fica null */ }
  return { rc: r.status, j, out: r.stdout + r.stderr };
};
const respostaJson = (amb, obj) => {
  const f = join(amb.tmpSistema, `r-${Math.random().toString(16).slice(2)}.json`);
  writeFileSync(f, JSON.stringify(obj));
  return f;
};
/** A Sombra decide a liberação da task (pergunta e decisão pelo CLI real; `libera: false` por padrão). Devolve o hash. */
function decidir(amb, task, extra = {}) {
  const p = sombra(amb, ['perguntar', '--task', task, '--libera-teto']);
  assert.equal(p.rc, 0, p.out);
  const r = sombra(amb, ['registrar', p.j.hash, respostaJson(amb, { ...BOA, libera: false, ...extra })]);
  assert.equal(r.rc, 0, r.out);
  return p.j.hash;
}
const recusar = (amb, task, extra) => decidir(amb, task, extra);
const proxima = (amb, vivos = '0') => {
  const r = amb.cli(['proxima', '--vivos', vivos]);
  assert.equal(r.rc, 0, r.out + r.err);
  return r.j;
};
/** A oferta da liberação: em `acao.liberacao` (parar) ou no item de teto do `resolver` (a Sombra decide). */
const ofertaDe = (j) => j.acao.liberacao ?? j.acao.itens?.find((i) => i.tipo === 'teto')?.liberacao;
const todas = (j) => (j.aviso ?? []).filter((l) => /emenda propor/.test(l));
/** A linha do `aviso` que traz a saída da task (`<task>: ...`). */
const linhasDeSaida = (j, task) => todas(j).filter((l) => l.startsWith(`${task}: `));
/** T0 integrada (a mediana) e as tasks no teto; as `lentas` estouram o orçamento. */
function mundo(ids, { cfg = CFG, lentas = [] } = {}) {
  const amb = ambNovo(['T0', ...ids], cfg);
  forjaIntegrada(amb, 'T0');
  ids.forEach((t, i) => forjaTeto(amb, t, { desde: 100 * (i + 1), lento: lentas.includes(t) }));
  amb.fechar();
  return amb;
}
const propor = (amb, task, req, extra = {}) => { const r = amb.cli(proporArgs(amb, { req, task, ...extra })); assert.equal(r.rc, 0, r.out + r.err); return r.j.proposta_seq; };
const julgar = (amb, seq, d) => { const r = amb.cli(['emenda', 'julgar', String(seq), d]); assert.equal(r.rc, 0, r.out + r.err); };

describe('recusa da Sombra diz a saída (REQ-TET-1)', () => {
  test('recusa-diz-a-saida: sombra_recusou, julga_emendas em origin e nenhuma proposta aberta ⇒ liberacao.saida com emenda propor, --task e o --req da task; oferecer segue false', () => {
    const amb = mundo(['T2']);
    const antes = proxima(amb);
    assert.equal(ofertaDe(antes).oferecer, true, 'controle: antes da recusa a Sombra decide');
    assert.equal(ofertaDe(antes).saida, undefined);
    recusar(amb, 'T2');
    const j = proxima(amb);
    const lib = j.acao.liberacao;
    assert.equal(j.acao.motivo, 'teto_rodadas');
    assert.equal(j.acao.task, 'T2');
    assert.equal(lib.oferecer, false);
    assert.equal(lib.motivo, 'sombra_recusou');
    assert.equal(typeof lib.saida, 'string');
    assert.match(lib.saida, /emenda propor/);
    assert.match(lib.saida, /--task T2\b/);
    assert.match(lib.saida, /--req REQ-B-1\b/);
    assert.match(lib.saida, /--diff <arquivo>/);
    assert.match(lib.saida, /a recusa nunca libera/);
    assert.deepEqual(linhasDeSaida(j, 'T2'), [`T2: ${lib.saida}`], 'e a mesma saída vai em aviso, 1 linha');
  });

  test('recusa-diz-a-saida-sem-reqs: task sem `reqs` tem a âncora task:<id>: a saída traz --task e nunca --req, e a proposta que ela diz entra', () => {
    const amb = mundo(['T9']);
    recusar(amb, 'T9');
    const lib = ofertaDe(proxima(amb));
    assert.match(lib.saida, /emenda propor --task T9 --diff <arquivo>/);
    assert.doesNotMatch(lib.saida, /--req/);
    propor(amb, 'T9', undefined);
    assert.equal(todas(proxima(amb)).length, 0, 'aberta a proposta, a saída some');
  });

  describe('recusa-sem-saida: sem saida nem aviso, e a task é do dono, como hoje', () => {
    const semSaida = (amb, motivo = 'sombra_recusou', { esperaEmenda = false } = {}) => {
      const j = proxima(amb);
      if (esperaEmenda) {
        // com a proposta aberta a fila pede à Sombra o julgamento da emenda: não há parar nem oferta de liberação, e a saída (já seguida) não repete
        assert.deepEqual([j.acao.tipo, j.acao.itens.map((i) => i.tipo)], ['resolver', ['emenda']], JSON.stringify(j.acao));
      } else {
        assert.equal(j.acao.liberacao.oferecer, false);
        assert.equal(j.acao.liberacao.motivo, motivo);
        assert.equal(j.acao.liberacao.saida, undefined, JSON.stringify(j.acao.liberacao));
      }
      assert.equal(todas(j).length, 0, JSON.stringify(j.aviso));
      assert.match(JSON.stringify(j.lote), /\/gabarito-mestre:liberar T2/, 'a task segue no lote do dono');
    };
    test('julga_emendas desligada em origin', () => {
      const amb = mundo(['T2'], { cfg: { sombra: { libera_teto: true } } });
      recusar(amb, 'T2');
      semSaida(amb);
    });
    test('julga_emendas só no config local (origin a desliga)', () => {
      const amb = mundo(['T2'], { cfg: { sombra: { libera_teto: true } } });
      writeFileSync(join(amb.dir, 'harness.config.json'), JSON.stringify({ gates: { suites: ["echo '# pass 1'"] }, sombra: { libera_teto: true, julga_emendas: true } }));
      recusar(amb, 'T2');
      semSaida(amb);
    });
    test('proposta aberta da task', () => {
      const amb = mundo(['T2']);
      recusar(amb, 'T2');
      assert.equal(typeof proxima(amb).acao.liberacao.saida, 'string', 'controle: sem proposta a saída existe');
      propor(amb, 'T2', 'REQ-B-1');
      semSaida(amb, 'sombra_recusou', { esperaEmenda: true });
    });
    test('emenda da task aprovada depois de uma recusa deste teto, e nova recusa: a saída vale 1 vez por teto', () => {
      const amb = mundo(['T2']);
      recusar(amb, 'T2');
      assert.equal(typeof proxima(amb).acao.liberacao.saida, 'string', 'controle: a 1ª recusa traz a saída');
      julgar(amb, propor(amb, 'T2', 'REQ-B-1'), 'aprovar');
      assert.equal(ofertaDe(proxima(amb)).oferecer, true, 'aprovada a emenda, a Sombra é perguntada de novo');
      recusar(amb, 'T2', { texto: 'ainda não: o hash mudou com a emenda' });
      semSaida(amb);
    });
    test('âncora em que o orquestrador já não redige (2 propostas dele rejeitadas)', () => {
      const amb = mundo(['T2']);
      recusar(amb, 'T2');
      julgar(amb, propor(amb, 'T2', 'REQ-B-1', { fato: 'fato 1' }), 'rejeitar');
      assert.equal(typeof proxima(amb).acao.liberacao.saida, 'string', 'controle: com 1 rejeição ele ainda propõe');
      julgar(amb, propor(amb, 'T2', 'REQ-B-1', { fato: 'fato 2' }), 'rejeitar');
      semSaida(amb);
    });
    test('outro freio: 2 abordagens novas da Sombra já gastas (abordagens_esgotadas vem antes da recusa)', () => {
      const amb = ambNovo(['T0', 'T2']);
      forjaIntegrada(amb, 'T0');
      for (const [i, desde] of [100, 200, 300].entries()) {
        forjaTeto(amb, 'T2', { desde });
        if (i < 2) escreve(amb, 'loop', 'task.reaberta', { task: 'T2', origem: 'sombra', hash: `${i}`.repeat(64), abordagem_nova: `abordagem ${i}` }, ts(desde + 50));
      }
      amb.fechar();
      recusar(amb, 'T2');
      semSaida(amb, 'abordagens_esgotadas');
    });
    test('libera_teto desligada em origin (depois de uma recusa gravada): sem oferta nem saída', () => {
      const amb = mundo(['T2']);
      recusar(amb, 'T2');
      comOrigin(amb, { sombra: { julga_emendas: true } });
      const j = proxima(amb);
      assert.equal(j.acao.liberacao.motivo, 'libera_teto_desligado');
      assert.equal(j.acao.liberacao.saida, undefined);
      assert.equal(todas(j).length, 0);
    });
  });

  test('recusa-req-compartilhado: emenda de outra task no mesmo REQ, aprovada antes da recusa desta, não conta: a saída aparece 1 vez; o aviso de "sem mediana" sai no máximo 1 vez', () => {
    const amb = ambNovo(['T2', 'T5']);
    forjaTeto(amb, 'T2', { desde: 300 });
    forjaIntegrada(amb, 'T5');
    amb.fechar();
    julgar(amb, propor(amb, 'T5', 'REQ-B-1'), 'aprovar');
    recusar(amb, 'T2');
    const j = proxima(amb);
    assert.equal(j.acao.task, 'T2');
    assert.match(j.acao.liberacao.saida, /--req REQ-B-1\b/);
    assert.equal(linhasDeSaida(j, 'T2').length, 1, JSON.stringify(j.aviso));
    assert.ok((j.aviso ?? []).filter((l) => /sem mediana/.test(l)).length <= 1, JSON.stringify(j.aviso));
  });

  test('recusa-so-no-teto: task recusada e depois adiada ou cortada não tem linha em aviso', () => {
    for (const como of ['adiada', 'cortada']) {
      const amb = mundo(['T2']);
      recusar(amb, 'T2');
      assert.equal(linhasDeSaida(proxima(amb), 'T2').length, 1, 'controle: no teto a linha existe');
      amb.semear([['task.fora', { task: 'T2', como, motivo: 'm', origem: 'dono' }]]);
      assert.equal(linhasDeSaida(proxima(amb), 'T2').length, 0, como);
    }
  });

  test('recusa-saida-com-outra-no-teto: T1 no teto por orcamento_estourado e T2 recusada: o parar cita a T1 e aviso traz 1 linha com a saída da T2, e nenhuma da T1; com T2 e T3 recusadas, 2 linhas', () => {
    const amb = mundo(['T1', 'T2'], { lentas: ['T1'] });
    recusar(amb, 'T2');
    let j = proxima(amb);
    assert.equal(j.acao.task, 'T1', JSON.stringify(j.acao));
    assert.equal(j.acao.liberacao.motivo, 'orcamento_estourado');
    assert.equal(j.acao.liberacao.saida, undefined, 'a T1 não ganha saída');
    assert.equal(linhasDeSaida(j, 'T2').length, 1, JSON.stringify(j.aviso));
    assert.equal(linhasDeSaida(j, 'T1').length, 0);
    assert.equal(todas(j).length, 1);
    const dois = mundo(['T2', 'T3']);
    recusar(dois, 'T2');
    recusar(dois, 'T3');
    j = proxima(dois);
    assert.equal(linhasDeSaida(j, 'T2').length, 1, JSON.stringify(j.aviso));
    assert.equal(linhasDeSaida(j, 'T3').length, 1);
    assert.equal(todas(j).length, 2);
    assert.match(linhasDeSaida(j, 'T3')[0], /--req REQ-C-1\b/);
  });

  test('recusa-saida-em-qualquer-acao: T2 recusada e outra task andando: a linha da T2 sai em aviso também com despachar, integrar e esperar; o texto vem da mesma função que monta liberacao.saida', () => {
    const texto = (() => { const a = mundo(['T2']); recusar(a, 'T2'); return proxima(a).acao.liberacao.saida; })();
    assert.equal(typeof texto, 'string');
    const com = (preparar, tipo, vivos) => {
      const a = ambNovo(['T0', 'T2', 'T4']);
      forjaIntegrada(a, 'T0');
      forjaTeto(a, 'T2', { desde: 300 });
      preparar(a);
      a.fechar();
      recusar(a, 'T2');
      const j = proxima(a, vivos);
      assert.equal(j.acao.tipo, tipo, JSON.stringify(j.acao));
      assert.deepEqual(linhasDeSaida(j, 'T2'), [`T2: ${texto}`], tipo);
    };
    com(() => {}, 'despachar'); // a T4 pendente
    com((a) => { [...IMPL_E('T4'), APROVA_E('T4')].forEach(([tipo, dados], i) => escreve(a, 'loop', tipo, dados, ts(500 + i))); }, 'integrar');
    com((a) => escreve(a, 'loop', 'task.iniciada', { task: 'T4', papel: 'implementador' }, new Date().toISOString()), 'esperar', '1');
  });

  test('recusa-emenda-cli-segue-o-proxima: pelo CLI real, recusa, emenda propor, emenda julgar pela Sombra, pergunta nova com outro hash e liberar --origem sombra; a task volta a pendente sem /liberar, com o diário relido', () => {
    const amb = ambNovo(['T1']);
    const ok = (args) => { const r = amb.cli(args); assert.equal(r.rc, 0, `${args.join(' ')}: ${r.out}${r.err}`); return r; };
    ok(['abrir', 'T1']); ok(['iniciar', 'T1', 'implementador']);
    amb.commitNaWt('T1', 'src/t1.txt', 'a\n'); ok(['concluir', 'T1']); ok(['iniciar', 'T1', 'revisor']);
    const achado = (n) => { mkdirSync(join(amb.wt('T1'), '.tmp-gabarito'), { recursive: true }); writeFileSync(join(amb.wt('T1'), '.tmp-gabarito', `review-r${n}.md`), `achado r${n}\n`); };
    achado(1); ok(['veredito', 'T1', 'REPROVADO', '1', '1', '0']); ok(['iniciar', 'T1', 'correcao']);
    amb.commitNaWt('T1', 'src/t1.txt', 'b\n'); ok(['concluir', 'T1']); ok(['iniciar', 'T1', 'revisor']);
    achado(2); ok(['veredito', 'T1', 'REPROVADO', '2', '1', '0']);
    amb.fechar();
    const h1 = recusar(amb, 'T1');
    let j = proxima(amb);
    assert.equal(j.acao.liberacao.oferecer, false, JSON.stringify(j));
    assert.match(j.acao.liberacao.saida, /--task T1\b/);
    assert.match(j.acao.liberacao.saida, /--req REQ-A-1\b/);
    // a saída é seguida à risca: emenda propor com o --req e o --task que ela diz
    const seq = propor(amb, 'T1', 'REQ-A-1');
    assert.equal(todas(proxima(amb)).length, 0, 'com a proposta aberta a saída some');
    ok(['emenda', 'julgar', String(seq), 'aprovar']);
    j = proxima(amb);
    assert.equal(ofertaDe(j).oferecer, true, 'aprovada a emenda, a Sombra é perguntada de novo');
    assert.equal(ofertaDe(j).saida, undefined);
    assert.doesNotMatch(JSON.stringify(j.lote ?? {}), /\/gabarito-mestre:liberar T1/, 'o dono não é chamado');
    const h2 = decidir(amb, 'T1', { libera: true, texto: 'com a emenda a spec sustenta outro ciclo' });
    assert.notEqual(h2, h1, 'a pergunta nova tem outro hash (a emenda versiona o hash da liberação)');
    const r = amb.cli(['liberar', 'T1', '--origem', 'sombra', '--hash', h2]);
    assert.equal(r.rc, 0, r.out + r.err);
    const o = ordenarNucleo(amb.eventos());
    assert.ok(o.ok);
    const est = estadoNucleo(o.eventos.filter((e) => ['task.iniciada', 'task.concluida', 'review.veredito', 'task.integrada', 'task.reaberta'].includes(e.tipo) && e.dados?.task === 'T1'));
    assert.deepEqual(est, { estado: 'pendente', rodada: 0 });
    assert.equal(amb.eventos().filter((e) => e.tipo === 'task.reaberta' && e.dados.origem === 'sombra').length, 1);
    assert.equal(amb.eventos().filter((e) => e.tipo === 'task.reaberta' && e.dados.origem === 'dono').length, 0, 'sem /liberar do dono');
  });

  /** recusa, emenda aprovada, Sombra libera, task volta ao teto (2 rodadas REPROVADAS); `emendaNoTetoNovo`: uma emenda da task é aprovada no 2º teto, antes da nova recusa. */
  const tetoNovo = (emendaNoTetoNovo) => {
    const amb = ambNovo(['T1']);
    const ok = (args) => { const r = amb.cli(args); assert.equal(r.rc, 0, `${args.join(' ')}: ${r.out}${r.err}`); return r; };
    const achado = (n) => { mkdirSync(join(amb.wt('T1'), '.tmp-gabarito'), { recursive: true }); writeFileSync(join(amb.wt('T1'), '.tmp-gabarito', `review-r${n}.md`), `achado r${n}\n`); };
    const chegarAoTeto = (a, b) => {
      amb.commitNaWt('T1', 'src/t1.txt', a); ok(['concluir', 'T1']); ok(['iniciar', 'T1', 'revisor']);
      achado(1); ok(['veredito', 'T1', 'REPROVADO', '1', '1', '0']); ok(['iniciar', 'T1', 'correcao']);
      amb.commitNaWt('T1', 'src/t1.txt', b); ok(['concluir', 'T1']); ok(['iniciar', 'T1', 'revisor']);
      achado(2); ok(['veredito', 'T1', 'REPROVADO', '2', '1', '0']);
    };
    ok(['abrir', 'T1']); ok(['iniciar', 'T1', 'implementador']);
    chegarAoTeto('a\n', 'b\n');
    amb.fechar();
    recusar(amb, 'T1');
    assert.equal(typeof ofertaDe(proxima(amb)).saida, 'string', 'controle: a 1ª recusa traz a saída');
    ok(['emenda', 'julgar', String(propor(amb, 'T1', 'REQ-A-1')), 'aprovar']);
    const h2 = decidir(amb, 'T1', { libera: true, texto: 'com a emenda a spec sustenta outro ciclo' });
    ok(['liberar', 'T1', '--origem', 'sombra', '--hash', h2]);
    // o 2º teto: a task volta a pendente, refaz as 2 rodadas e a Sombra recusa de novo
    ok(['iniciar', 'T1', 'implementador']);
    chegarAoTeto('c\n', 'd\n');
    amb.fechar();
    if (emendaNoTetoNovo) ok(['emenda', 'julgar', String(propor(amb, 'T1', 'REQ-A-1', { fato: 'fato do teto novo' })), 'aprovar']);
    recusar(amb, 'T1', { texto: 'ainda não: teto novo' });
    const j = proxima(amb);
    assert.equal(j.acao.liberacao.oferecer, false, JSON.stringify(j.acao));
    assert.match(j.acao.liberacao.saida, /emenda propor --req REQ-A-1 --task T1 --diff <arquivo>/);
    assert.equal(linhasDeSaida(j, 'T1').length, 1, JSON.stringify(j.aviso));
  };
  test('recusa-teto-novo-volta-a-saida: recusa, emenda aprovada, Sombra libera, task volta ao teto (2 rodadas REPROVADAS) e é recusada de novo ⇒ a saída volta, em liberacao.saida e em 1 linha de aviso (a regra "1 vez" é por teto)', () => tetoNovo(false));
  test('recusa-teto-novo-com-emenda-nova: no 2º teto a emenda da task é aprovada antes da nova recusa ⇒ a saída volta (a recusa do teto velho não conta contra a emenda do teto novo)', () => tetoNovo(true));

  test('recusa-so-conta-recusa-de-verdade: decisão da Sombra com libera true, ou fora_da_regra, antes da emenda aprovada não é recusa: a recusa depois da emenda traz a saída', () => {
    for (const nome of ['libera true', 'fora_da_regra']) {
      const amb = mundo(['T2']);
      const seq = propor(amb, 'T2', 'REQ-B-1');
      // fora_da_regra cita a emenda que a cobre (a proposta aberta); libera true é a decisão da Sombra que ainda não foi executada
      decidir(amb, 'T2', nome === 'libera true' ? { libera: true, texto: 'libera' } : { fora_da_regra: true, emenda_seq: seq, fontes: undefined, texto: 'sem fonte' });
      julgar(amb, seq, 'aprovar');
      recusar(amb, 'T2', { texto: 'ainda não: depois da emenda' });
      const j = proxima(amb);
      assert.equal(typeof ofertaDe(j).saida, 'string', `${nome}: ${JSON.stringify(j.acao)}`);
      assert.equal(linhasDeSaida(j, 'T2').length, 1, nome);
    }
  });

  test('recusa-sem-reqs-ancora-esgotada: task sem `reqs` com 2 propostas do orquestrador rejeitadas em task:<id> ⇒ sem saida nem aviso, e a task é do dono', () => {
    const amb = mundo(['T9']);
    recusar(amb, 'T9');
    julgar(amb, propor(amb, 'T9', undefined, { fato: 'fato 1' }), 'rejeitar');
    assert.equal(typeof ofertaDe(proxima(amb)).saida, 'string', 'controle: com 1 rejeição ele ainda propõe');
    julgar(amb, propor(amb, 'T9', undefined, { fato: 'fato 2' }), 'rejeitar');
    const j = proxima(amb);
    assert.equal(ofertaDe(j).oferecer, false, JSON.stringify(j.acao));
    assert.equal(ofertaDe(j).saida, undefined);
    assert.equal(todas(j).length, 0, JSON.stringify(j.aviso));
  });

  test('recusa-varios-reqs: task com reqs [REQ-A-1, REQ-B-1] e 2 propostas rejeitadas no REQ-A-1 ⇒ a saída aponta o REQ-B-1, em que o orquestrador ainda redige, e o comando extraído do texto roda com rc 0', () => {
    const amb = mundo(['T6']);
    recusar(amb, 'T6');
    assert.match(ofertaDe(proxima(amb)).saida, /--req REQ-A-1\b/, 'controle: o 1º REQ é o da saída');
    julgar(amb, propor(amb, 'T6', 'REQ-A-1', { fato: 'fato 1' }), 'rejeitar');
    julgar(amb, propor(amb, 'T6', 'REQ-A-1', { fato: 'fato 2' }), 'rejeitar');
    const j = proxima(amb);
    const saida = ofertaDe(j).saida;
    assert.equal(typeof saida, 'string', JSON.stringify(j.acao));
    assert.match(saida, /--req REQ-B-1\b/);
    assert.doesNotMatch(saida, /--req REQ-A-1\b/);
    assert.equal(linhasDeSaida(j, 'T6').length, 1, JSON.stringify(j.aviso));
    // o comando do texto roda: --req e --task vêm da saída, o resto é a proposta de sempre
    const [, req, task] = saida.match(/emenda propor --req (\S+) --task (\S+) --diff/);
    const r = amb.cli(proporArgs(amb, { req, task }));
    assert.equal(r.rc, 0, r.out + r.err);
  });

  test('recusa-nunca-libera: com sombra_recusou, antes da emenda aprovada, liberar --origem sombra recusa e o lote traz o /liberar do dono, como hoje', () => {
    const amb = mundo(['T2']);
    const h = recusar(amb, 'T2');
    const antes = bytesDoDiario(amb);
    const r = amb.cli(['liberar', 'T2', '--origem', 'sombra', '--hash', h]);
    assert.equal(r.rc, 1, r.out);
    assert.equal(r.j.erro, 'sombra_recusou');
    assert.deepEqual(bytesDoDiario(amb), antes, 'nada gravado');
    // com a proposta aberta (a saída seguida), a recusa segue
    propor(amb, 'T2', 'REQ-B-1');
    const aberta = amb.cli(['liberar', 'T2', '--origem', 'sombra', '--hash', h]);
    assert.equal(aberta.j.erro, 'sombra_recusou');
    const j = proxima(amb);
    assert.match(JSON.stringify(j.lote), /\/gabarito-mestre:liberar T2/);
  });

  // GM-34 T2, ciclo 2 r4 (achado de classe): cada filtro de `saidaDaRecusa` tem um caso com a vizinha que só ele separa (outra task com o mesmo evento, outro REQ, outro tipo de evento).
  describe('filtros da saída: cada um separa a sua vizinha', () => {
    /** Grava, depois de tudo o que o diário já tem, 1 evento na sessão `loop` com o relógio de agora; `fechar` acerta as pendências de aprendizado que ele abre. */
    const depois = (amb, tipo, dados) => { escreve(amb, 'loop', tipo, dados, new Date().toISOString()); amb.fechar(); };
    const vereditoAvulso = (task) => ['review.veredito', { task, veredito: 'REPROVADO', rodada: 3, blocker: 0, major: 1 }];

    test('recusa-filtro-task-da-recusa: a recusa da T3 antes da emenda da T2 não é recusa da T2: a 1ª recusa da T2 depois da emenda traz a saída (e a T3 segue com a dela)', () => {
      const amb = mundo(['T2', 'T3']);
      recusar(amb, 'T3');
      julgar(amb, propor(amb, 'T2', 'REQ-B-1'), 'aprovar');
      recusar(amb, 'T2', { texto: 'ainda não: 1ª recusa da T2' });
      const j = proxima(amb);
      assert.equal(linhasDeSaida(j, 'T2').length, 1, JSON.stringify(j.aviso));
      assert.equal(linhasDeSaida(j, 'T3').length, 1, JSON.stringify(j.aviso));
    });

    test('recusa-filtro-task-do-veredito: o veredito de outra task depois da emenda da T2 não abre teto novo para a T2: a 2ª recusa vai ao dono, sem saída', () => {
      const amb = mundo(['T2', 'T3']);
      recusar(amb, 'T2');
      assert.equal(linhasDeSaida(proxima(amb), 'T2').length, 1, 'controle: a 1ª recusa traz a saída');
      julgar(amb, propor(amb, 'T2', 'REQ-B-1'), 'aprovar');
      depois(amb, ...vereditoAvulso('T3'));
      recusar(amb, 'T2', { texto: 'ainda não: depois do veredito da T3' });
      const j = proxima(amb);
      assert.equal(linhasDeSaida(j, 'T2').length, 0, JSON.stringify(j.aviso));
    });

    test('recusa-filtro-tipo-do-veredito: veredito avulso da própria T2 (no teto) depois da emenda abre teto novo: a recusa seguinte traz a saída', () => {
      const amb = mundo(['T2']);
      recusar(amb, 'T2');
      julgar(amb, propor(amb, 'T2', 'REQ-B-1'), 'aprovar');
      depois(amb, ...vereditoAvulso('T2'));
      recusar(amb, 'T2', { texto: 'ainda não: depois do veredito da T2' });
      const j = proxima(amb);
      assert.equal(linhasDeSaida(j, 'T2').length, 1, JSON.stringify(j.aviso));
    });

    test('recusa-filtro-tipo-da-reabertura: reabertura (retomada) da própria T2 no teto, depois da emenda, abre teto novo: a recusa seguinte traz a saída', () => {
      const amb = mundo(['T2']);
      recusar(amb, 'T2');
      julgar(amb, propor(amb, 'T2', 'REQ-B-1'), 'aprovar');
      depois(amb, 'task.reaberta', { task: 'T2', origem: 'retomada' });
      recusar(amb, 'T2', { texto: 'ainda não: depois da reabertura da T2' });
      const j = proxima(amb);
      assert.equal(linhasDeSaida(j, 'T2').length, 1, JSON.stringify(j.aviso));
    });

    test('recusa-filtro-tipo-da-recusa: evento que não é decisao.sombra, com a task e libera false, antes da emenda, não é recusa: a 1ª recusa depois da emenda traz a saída', () => {
      const amb = mundo(['T2']);
      depois(amb, 'desvio', { task: 'T2', req: 'REQ-B-1', evidencia: 'e', arquivos: [], causa: 'tecnica', libera: false });
      julgar(amb, propor(amb, 'T2', 'REQ-B-1'), 'aprovar');
      recusar(amb, 'T2', { texto: 'ainda não: depois da emenda' });
      const j = proxima(amb);
      assert.equal(linhasDeSaida(j, 'T2').length, 1, JSON.stringify(j.aviso));
    });

    test('recusa-filtro-proposta-aberta-so-da-ancora: proposta aberta de outra task em outro REQ não tira a saída da T2; a de outra task no REQ da T2 tira', () => {
      const outroReq = mundo(['T2', 'T4']);
      recusar(outroReq, 'T2');
      propor(outroReq, 'T4', 'REQ-E-1');
      assert.equal(linhasDeSaida(proxima(outroReq), 'T2').length, 1, 'outro REQ: a saída fica');
      const mesmoReq = mundo(['T2', 'T5']);
      recusar(mesmoReq, 'T2');
      propor(mesmoReq, 'T5', 'REQ-B-1');
      const j = proxima(mesmoReq);
      assert.equal(linhasDeSaida(j, 'T2').length, 0, `mesmo REQ: a emenda já vem: ${JSON.stringify(j.aviso)}`);
    });

    test('recusa-filtro-emenda-aprovada-so-da-ancora: emenda aprovada depois da recusa em outro REQ não conta (a saída fica); no REQ da T2, de outra task, conta (a 2ª recusa vai ao dono)', () => {
      const outroReq = mundo(['T2', 'T4']);
      recusar(outroReq, 'T2');
      julgar(outroReq, propor(outroReq, 'T4', 'REQ-E-1'), 'aprovar');
      assert.equal(linhasDeSaida(proxima(outroReq), 'T2').length, 1, 'outro REQ: a saída fica');
      const mesmoReq = mundo(['T2', 'T5']);
      recusar(mesmoReq, 'T2');
      julgar(mesmoReq, propor(mesmoReq, 'T5', 'REQ-B-1'), 'aprovar');
      recusar(mesmoReq, 'T2', { texto: 'ainda não: depois da emenda do REQ' });
      const j = proxima(mesmoReq);
      assert.equal(linhasDeSaida(j, 'T2').length, 0, `mesmo REQ: ${JSON.stringify(j.aviso)}`);
    });

    test('recusa-aviso-so-das-tasks-com-saida: com a T2 recusada e a T1 no teto sem recusa, o aviso traz 1 linha de task (a da T2), nunca "T1: null"', () => {
      const amb = mundo(['T1', 'T2']);
      recusar(amb, 'T2');
      const j = proxima(amb);
      const porTask = (j.aviso ?? []).filter((l) => /^T\d+: /.test(l));
      assert.equal(porTask.length, 1, JSON.stringify(j.aviso));
      assert.match(porTask[0], /^T2: .*emenda propor/);
      assert.doesNotMatch(JSON.stringify(j.aviso), /null/);
    });
  });
});

describe('os textos dizem a mesma saída (REQ-TET-1)', () => {
  const ler = (...p) => readFileSync(join(PLUGIN, ...p), 'utf8');
  test('revisor-diz-minor-aprova: agente revisor e prompts.md trazem a mesma frase: sem BLOCKER nem MAJOR o veredito é APROVADO, com os MINOR relatados', () => {
    const frase = 'Sem BLOCKER nem MAJOR o veredito é APROVADO, com os MINOR relatados.';
    const textos = [ler('agents', 'gabarito-revisor.md'), ler('reference', 'prompts.md')];
    for (const t of textos) assert.equal(t.split(frase).length - 1, 1, 'a frase aparece 1 vez em cada arquivo');
    const rodada = 'REPROVADO só com MINOR não vale da rodada 2 em diante: o CLI recusa o veredito sem gravar.';
    for (const t of textos) assert.ok(t.includes(rodada), 'e a regra da rodada 2 vai junto');
  });
  test('fila-e-vaga.md mantém a frase de sombra_recusou e ganha, depois dela, a saída pela emenda', () => {
    const t = ler('skills', 'gabarito-loop', 'fila-e-vaga.md');
    const frase = '`sombra_recusou`: a Sombra já recusou a liberação desta task e nada mudou depois (nenhum veredito, reabertura nem emenda da task): só um fato novo reabre a pergunta; até lá a task é do dono.';
    const i = t.indexOf(frase);
    assert.ok(i >= 0, 'a frase fixada pelo skills-shell.test.mjs segue inteira');
    const fim = t.indexOf('\n## ', i + frase.length);
    const resto = t.slice(i + frase.length, fim < 0 ? undefined : fim);
    assert.match(resto, /`acao\.liberacao\.saida`/);
    assert.match(resto, /`emenda propor`/);
    assert.match(resto, /a recusa nunca libera/);
    assert.match(resto, /`aviso`/);
  });
});
