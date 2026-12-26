/**
 * GM-35 T17 (REQ-PNL-3, #169): o DESENHO do que a T16 calcula, e as duas correções da #169. O render é provado na saída desenhada
 * (`renderPainel` + `paraTexto`), com os totais montados à mão: o contrato com a T16 são os 2 campos opcionais `totais.semMedicao` e
 * `totais.previsao.semMedicao` (inteiros, só existem quando maiores que 0). Chave ausente ⇒ a saída da base, byte a byte.
 *
 * Mutações (gm35-t17.json): T17a a variante curta volta a mostrar só as medidas · T17b "sem medição" cortado por caractere ·
 * T17c a chave ausente desenha "0 tasks sem medição" · T17d a CI volta a "sem execução" (mais as de cláusula T17e a T17k).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { projetarPainel, renderPainel } from '../src/painel.ts';
import { paraTexto } from '../src/painel-texto.ts';
import { colunas } from '../src/painel-largura.ts';
import type { EstadoProjeto } from '../src/projeto.ts';
import type { EntradaPainel, EstadoPainel, Evento, OpcoesRender, Plano, TipoEvento } from '../src/tipos.ts';
import type { FatosTrilha } from '../src/trilha.ts';

const T0 = Date.parse('2026-11-11T12:00:00Z');
const iso = (min: number): string => new Date(T0 + min * 60_000).toISOString();
const AGORA = T0 + 3 * 3_600_000;
const IDS = ['T1', 'T2', 'T3', 'T4'];
const P = (...ids: string[]): Plano => ({ entrega: 'GM-14', tasks: ids.map((id) => ({ id, deps: [], arquivos: [] })) });
const D = (itens: Array<{ t: number; tipo: TipoEvento; dados?: unknown }>): Evento[] =>
  itens.map((x, i) => ({ seq: i + 1, ts: iso(x.t), autor: 't', sessao: 's1', agente: 'orquestrador', tipo: x.tipo, dados: x.dados ?? {}, hash_anterior: null }) as unknown as Evento);
const PACOTE = { nome: 'Terra Média', lider: 'GANDALF', sabio: 'ELROND', nomes: ['ARAGORN', 'LEGOLAS', 'GIMLI', 'FRODO'] };
const fatos = (): FatosTrilha => ({ branch: 'enabler/GM-14-clareza', idPadrao: '[A-Z]+-\\d+', specs: [], plano: { tasks: IDS }, ledger: false, gh: 'ok', ultimas: [], sessao: 's1' }) as FatosTrilha;
const entrada = (extra: Record<string, unknown> = {}): EntradaPainel & { fatos: FatosTrilha } => ({
  decisaoEntrega: null, pausado: false, contexto: { percent: 40, tokens: null, window: null }, limites: { h5: null, d7: null }, x: 50, agentes: [],
  pacote: PACOTE, notificacao: null, agoraMs: AGORA, fuso: 'UTC', titulo: null, politica: { politica: 'continua', dias: null },
  entregaId: 'GM-14', modeloSessao: null, specSha: null, tetoSombra: 26, fatos: fatos(), ...extra,
}) as unknown as EntradaPainel & { fatos: FatosTrilha };
const base = (extra: Record<string, unknown> = {}): EstadoPainel =>
  projetarPainel(P(...IDS), D([{ t: 0, tipo: 'task.iniciada', dados: { task: 'T1', papel: 'implementador' } }]), entrada(extra));

type Totais = EstadoProjeto['totais'] & { semMedicao?: unknown };
const linhaPbi = (id: string): EstadoProjeto['linhas'][number] => ({
  id, titulo: `PBI ${id}`, status: 'Em execução', feito: false, cardDesatualizado: null, epic: null, plano: 'json', semPlano: false,
  tasks: { total: 10, integradas: 4, estimadas: 0, restantes: 6, fora: 0 }, pct: 40, pctComEstimadas: 40, texto: '40 % (4 de 10)', motivo: null, fase: null, origem: '/r',
});
/** Os números do dono (#169): 327 medidas, 29 herdadas, 4 estimadas, 515 tasks ⇒ 70 % (360 de 515). */
const TOTAIS_DONO: Totais = {
  pbis: 2, feitos: 0, foraDaConta: 0, opcoes: 0, terminais: 0, tasks: 515, integradas: 327, herdadas: 29, estimadas: 4, restantes: 155, pct: 69, pctComEstimadas: 70,
  previsao: { ritmoS: 3200, medida: { restanteS: 3600, hora: '18:40' }, estimada: null, motivo: null },
};
const projeto = (totais: Partial<Totais> = {}, prev: Record<string, unknown> | null = null): EstadoProjeto => {
  const t = { ...TOTAIS_DONO, ...totais } as Totais;
  return { linhas: [linhaPbi('PBI-1'), linhaPbi('PBI-2')], grupos: [], avisos: [], totais: prev === null ? t : { ...t, previsao: { ...t.previsao, ...prev } } } as EstadoProjeto;
};
const comProjeto = (s: EstadoPainel, p: EstadoProjeto): EstadoPainel => ({ ...s, projeto: p }) as EstadoPainel;
const SEP = /^─+$/;
const linhas = (p: EstadoProjeto, largura: number, o: Partial<OpcoesRender> = {}): string[] =>
  paraTexto(renderPainel(comProjeto(base(), p), { preset: 'esquadrao', tema: 'mono', narracao: true, largura, ...o }), 'mono').split('\n').filter((l) => l !== '' && !SEP.test(l));
const topo = (ls: string[]): string => ls.find((l) => /^PROJETO|^PBIs /.test(l)) as string;
const prevLinha = (ls: string[]): string | undefined => ls.find((l) => /^ {2}previsão/.test(l));
const bloco = (ls: string[]): string => ls.filter((l) => /^PROJETO|^PBIs |^ {2}previsão/.test(l)).join('\n');
const LARGURAS = Array.from({ length: 121 }, (_, i) => 40 + i);

test('projeto-diz-sem-medicao: totais com semMedicao 88 ⇒ em 80, 100 e 140 colunas o bloco PROJETO traz "88 tasks sem medição" inteiro; em 72 e 60, inteiro ou ausente; com 1, o singular', () => {
  for (const w of [80, 100, 140]) assert.match(bloco(linhas(projeto({ semMedicao: 88 }), w)), /88 tasks sem medição/, `${w} colunas`);
  for (const w of [72, 60]) {
    const b = bloco(linhas(projeto({ semMedicao: 88 }), w));
    assert.ok(!/sem medi/.test(b) || /88 tasks sem medição/.test(b), `${w}: ${b}`);
  }
  // com os números dos 80 colunas o texto não cabe em 72 e 60 e fica ausente; com o que cabe, aparece de fato (o "ausente" é só para o que não cabe)
  assert.equal(prevLinha(linhas(projeto({ semMedicao: 88 }), 72)), '  previsão 18:40 (medida) · 88 tasks sem medição');
  assert.match(bloco(linhas(projeto({ semMedicao: 1, tasks: 15, integradas: 2, herdadas: undefined, estimadas: 0, pct: 13, pctComEstimadas: 13, restantes: 13 }), 72)), /1 task sem medição/);
  assert.match(topo(linhas(projeto({ semMedicao: 1 }), 60)), /^PROJETO 0\/2 PBIs · 70% · 18:40 medida · 1 task sem medição$/);
  assert.match(topo(linhas(projeto({ semMedicao: 88 }), 59)), /^PROJETO 0\/2 PBIs · 70% · 18:40 medida$/, '59: não coube: ausente, nunca cortado');
  // singular
  for (const w of [60, 72, 80, 100, 140]) {
    const b = bloco(linhas(projeto({ semMedicao: 1 }), w));
    assert.match(b, /1 task sem medição/, `${w}: singular`);
    assert.doesNotMatch(b, /1 tasks sem medição/, `${w}: nunca "1 tasks"`);
  }
  assert.match(bloco(linhas(projeto({ semMedicao: 2 }), 140)), /2 tasks sem medição/);
});

test('projeto-sem-medicao-nunca-cortado-nem-some: de 80 a 160 colunas, com tudo que disputa o topo, o texto aparece inteiro; em nenhuma largura há "sem medi" pela metade', () => {
  const guarnicao = { foraDaConta: 3, opcoes: 2, terminais: 4, deOutrasBranches: 1, restantes: 155 };
  for (const g of [{}, guarnicao]) {
    for (const w of LARGURAS) {
      const ls = linhas(projeto({ semMedicao: 88, ...g }), w);
      const b = bloco(ls);
      assert.ok(!/sem medi(?!ção)/.test(b), `${w}: cortado por caractere: ${b}`);
      if (w >= 80) assert.match(b, /88 tasks sem medição/, `${w}: sempre aparece\n${b}`);
      for (const l of ls) assert.ok(colunas(l) <= w, `${w}: linha larga (${colunas(l)}): ${l}`);
    }
  }
});

test('projeto-sem-medicao-vai-para-a-linha-da-previsao-quando-nao-cabe: onde a 1ª linha não comporta, a linha da previsão traz o texto inteiro', () => {
  // 80 colunas com "5 de outras branches" na 1ª linha (a variante mais curta já tem 79 colunas): o texto não cabe nela e vai para a da previsão
  const p = projeto({ semMedicao: 88, deOutrasBranches: 5 });
  const ls = linhas(p, 80);
  assert.ok(colunas(topo(ls)) > 57 && !/sem medição/.test(topo(ls)), `esperava a 1ª linha cheia: ${topo(ls)}`);
  assert.equal(prevLinha(ls), '  previsão 18:40 (medida) · 88 tasks sem medição', ls.join('\n'));
  // em 160 colunas cabe na 1ª e a da previsão não repete
  const larga = linhas(p, 160);
  assert.match(topo(larga), / · 88 tasks sem medição$/);
  assert.equal(prevLinha(larga), '  previsão 18:40 (medida)');
  // e onde cabe na 1ª, ela fica lá
  assert.match(topo(linhas(projeto({ semMedicao: 88 }), 140)), /88 tasks sem medição/);
});

test('projeto-sem-a-chave-igual: totais sem semMedicao ⇒ as linhas de hoje, iguais em todas as larguras de 40 a 160 (comparação com a saída da base)', () => {
  const variantes: Array<[Partial<Totais>, Record<string, unknown> | null]> = [
    [{ herdadas: undefined, estimadas: 0, pct: 63, pctComEstimadas: 63 }, null],
    [{ herdadas: undefined, estimadas: 0, pct: 63, pctComEstimadas: 63, foraDaConta: 3, opcoes: 2, terminais: 4, deOutrasBranches: 1 }, null],
    [{ herdadas: undefined, estimadas: 0, pct: 63, pctComEstimadas: 63 }, { medida: null, ritmoS: null }],
  ];
  const h = createHash('sha256');
  for (const [t, prev] of variantes) {
    for (const w of LARGURAS) {
      const ls = linhas(projeto(t, prev), w);
      assert.ok(!/sem medi/.test(bloco(ls)), `${w}: sem a chave não há "sem medição": ${bloco(ls)}`);
      // a linha da CI muda de texto de propósito (ci-nao-acompanhada): o resto do painel é o da base
      h.update(`${w}\n${ls.filter((l) => !/^CI ●/.test(l)).join('\n')}\n`);
    }
  }
  // sha256 da saída da base (HEAD d5035645) para as 3 variantes × 121 larguras
  assert.equal(h.digest('hex'), 'c17be262d2011b523efe7b7b01ede792587780db953c8b4d9d245950a673d55c');
});

test('projeto-sem-a-chave-valores-que-nao-contam: 0, negativo, NaN, texto, null, Infinity e objeto saem como a chave ausente', () => {
  for (const w of [60, 72, 80, 100, 140]) {
    const ref = linhas(projeto(), w);
    for (const v of [0, -3, Number.NaN, '88', null, Infinity, {}, true]) {
      assert.deepEqual(linhas(projeto({ semMedicao: v }), w), ref, `${w} colunas, semMedicao ${String(v)}`);
      assert.deepEqual(linhas(projeto({}, { semMedicao: v }), w), ref, `${w} colunas, previsao.semMedicao ${String(v)}`);
    }
  }
});

test('previsao-diz-o-que-ficou-de-fora: previsao.semMedicao 88 ⇒ a linha da previsão diz que 88 tasks sem medição não entram nela; sem a chave, a linha de hoje', () => {
  for (const w of [80, 100, 140]) {
    const ls = linhas(projeto({ semMedicao: 88 }, { semMedicao: 88 }), w);
    assert.match(prevLinha(ls) as string, /previsão .*88 tasks sem medição não entram nela/, `${w}: ${ls.join('\n')}`);
  }
  // a medida segue na linha (só se acrescenta)
  assert.match(prevLinha(linhas(projeto({ semMedicao: 88 }, { semMedicao: 88 }), 100)) as string, /^ {2}previsão 18:40 \(medida\) · 88 tasks sem medição não entram nela$/);
  // singular
  assert.match(prevLinha(linhas(projeto({ semMedicao: 1 }, { semMedicao: 1 }), 100)) as string, /1 task sem medição não entra nela/);
  // só a previsão leva a chave (T16 pode calcular um sem o outro): a linha da previsão diz, o topo não
  assert.match(prevLinha(linhas(projeto({}, { semMedicao: 88 }), 140)) as string, /88 tasks sem medição não entram nela/);
  // sem a chave: a linha de hoje
  assert.equal(prevLinha(linhas(projeto(), 100)), '  previsão 18:40 (medida)');
  assert.doesNotMatch(prevLinha(linhas(projeto({ semMedicao: 88 }), 140)) as string, /não entram nela/, 'só totais.semMedicao: a previsão não diz o que a T16 não mandou');
  // o texto nunca é cortado por caractere em nenhuma largura, e a linha nunca estoura a largura
  for (const w of LARGURAS) {
    for (const prev of [{ semMedicao: 88 }, { semMedicao: 88, medida: null }, { semMedicao: 88, estimada: { restanteS: 7200, hora: '20:10', pbisSemPlano: 3, tasksPorPbi: 4, tasks: 12, texto: 't' } }]) {
      const ls = linhas(projeto({ semMedicao: 88 }, prev), w);
      const pl = prevLinha(ls);
      if (pl === undefined) continue;
      assert.ok(!/sem medi(?!ção|da\))|não entr(?!am nela|a nela)/.test(pl), `${w}: ${pl}`);
      assert.ok(colunas(pl) <= w, `${w}: linha larga: ${pl}`);
      if (w >= 80) assert.match(pl, /88 tasks sem medição não entram nela/, `${w}: ${pl}`);
    }
  }
});

test('previsao-com-estimada-cede-o-parentese-antes-do-texto: a linha com as duas horas solta o parêntese, depois a 2ª hora, nunca o "sem medição"', () => {
  const prev = { semMedicao: 88, estimada: { restanteS: 7200, hora: '20:10', pbisSemPlano: 3, tasksPorPbi: 4, tasks: 12, texto: 't' } };
  const pl = (w: number): string => prevLinha(linhas(projeto({ semMedicao: 88 }, prev), w)) as string;
  assert.equal(pl(160), '  previsão com plano 18:40 · com estimativa do resto ~20:10 (~12 tasks em 3 PBIs sem medida) · 88 tasks sem medição não entram nela');
  assert.match(pl(120), /88 tasks sem medição não entram nela/);
  assert.match(pl(80), /88 tasks sem medição não entram nela/);
  assert.doesNotMatch(pl(80), /em 3 PBIs sem medida/, 'o parêntese saiu antes do texto');
});

test('pct-e-fracao-da-mesma-conta: 327 medidas, 29 herdadas, 4 estimadas e 515 tasks ⇒ de 44 a 160 colunas, o número antes de "de 515" mais os "+N" da linha dá o percentual mostrado (70 %); em 80 colunas, "(360 de 515)"', () => {
  let comFracao = 0;
  for (const w of LARGURAS) {
    const t = topo(linhas(projeto(), w));
    const m = /(\d+)% das tasks \((\d+) de 515((?:, \+\d+ \S+)*)\)/.exec(t);
    if (m === null) { assert.doesNotMatch(t, /de 515/, `${w}: ${t}`); continue; }
    comFracao++;
    const soma = Number(m[2]) + [...m[3].matchAll(/\+(\d+)/g)].reduce((a, x) => a + Number(x[1]), 0);
    assert.equal(Math.round((soma / 515) * 100), Number(m[1]), `${w}: ${t}`);
    assert.equal(m[1], '70', `${w}: o percentual não muda com a largura`);
  }
  assert.ok(comFracao > 0, 'a fração aparece em alguma largura');
  // 80 colunas: a variante curta soma as três
  assert.match(topo(linhas(projeto(), 80)), /70% das tasks \(360 de 515\)/);
  // largo: as 3 separadas, a mesma conta
  assert.match(topo(linhas(projeto(), 160)), /70% das tasks \(327 de 515, \+29 herdadas, \+4 estimadas\)/);
});

test('pct-e-fracao-so-herdadas-e-so-estimadas: cada parcela entra sozinha na soma da variante curta, e o singular da herdada não muda o número', () => {
  const estreito = (t: Partial<Totais>): string => topo(linhas(projeto({ tasks: 100, integradas: 10, herdadas: undefined, estimadas: 0, pct: 10, pctComEstimadas: 10, restantes: 90, ...t }), 80));
  // só herdadas
  assert.match(estreito({ herdadas: 5, pct: 15, pctComEstimadas: 15 }), /15% das tasks \((?:15 de 100|10 de 100, \+5 herdadas)/);
  // só estimadas
  assert.match(estreito({ estimadas: 7, pct: 10, pctComEstimadas: 17 }), /17% das tasks \((?:17 de 100|10 de 100, \+7 estimadas)/);
  // nenhuma: a fração é a das medidas
  assert.match(estreito({}), /10% das tasks \(10 de 100\)/);
  // os 3 em largura que só comporta a curta
  const t = estreito({ herdadas: 5, estimadas: 7, pct: 15, pctComEstimadas: 22 });
  assert.match(t, /22% das tasks \(22 de 100\)/, t);
  // medida desconhecida: "?" não vira número somado
  assert.match(estreito({ integradas: Number.NaN as unknown as number, herdadas: 5, estimadas: 7 }), /\(\? de 100\)/);
});

test('ci-nao-acompanhada: sem ci.resultado ⇒ "CI ● ? (CI não acompanhada por este painel)" com 100 colunas ou mais e só o "?" abaixo; pendente segue "CI pendente"', () => {
  const rod = (ci: unknown, largura: number): string => {
    const s = { ...base(), rodape: { ...base().rodape, ci } } as EstadoPainel;
    return paraTexto(renderPainel(s, { preset: 'esquadrao', tema: 'mono', narracao: true, largura }), 'mono');
  };
  for (const w of [100, 120, 160]) {
    assert.match(rod({ verde: null, execucoesHoje: 0 }, w), /^CI ● \? \(CI não acompanhada por este painel\) {3}/m, `${w}`);
    assert.doesNotMatch(rod({ verde: null, execucoesHoje: 0 }, w), /sem execução/);
  }
  for (const w of [60, 80, 99]) {
    assert.match(rod({ verde: null, execucoesHoje: 0 }, w), /^CI ● \? {3}/m, `${w}: só o "?"`);
    assert.doesNotMatch(rod({ verde: null, execucoesHoje: 0 }, w), /acompanhada|sem execução/, `${w}`);
  }
  assert.match(rod({ verde: null, pendente: true, execucoesHoje: 1 }, 120), /^CI ● \? \(CI pendente\) {3}/m);
  assert.match(rod({ verde: true, execucoesHoje: 1 }, 120), /^CI ● verde {3}/m);
  assert.match(rod({ verde: false, execucoesHoje: 1 }, 120), /^CI ● vermelho {3}/m);
  assert.doesNotMatch(rod({ verde: true, execucoesHoje: 1 }, 120), /acompanhada|pendente/);
});
