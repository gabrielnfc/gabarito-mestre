/**
 * Testes de `perguntas.ts` (GM-14 T12, REQ-PRG-1 núcleo; DP-2 ajustes 1–4 e DP-4 de `sombra-dp.md`).
 * Mutações (.superpowers/sdd/2026-11-11-proxima/task-12-mut.json):
 *  M-T12a  candidato sem 2º fato conta como ligado (não pergunta)     ⇒ gatilho-b-id-sem-segundo-fato
 *  M5      a mais nova primeiro                                       ⇒ duas-abertas-mais-antiga-primeiro
 *  M-T12b  âncora (b) do repositório, não da sessão                   ⇒ b-nova-sessao-em-main-volta-a-perguntar
 *  M-T12c  opções de (b) sem congelar pela âncora                      ⇒ b-opcoes-congeladas-pela-ancora
 *  M-T12d  âncora (c) = último `fato.medido spec` (reabre a cada edição) ⇒ c-nao-reabre-com-edicao-de-spec
 *  M-T12e  resposta `{sha256, chars}` fecha                            ⇒ resposta-hash-nao-fecha
 *  T13b (task-13b-mut.json): ideia abre pergunta "visto" pela `ideiasAbertas` do depende ⇒ ideias-abrem-pergunta-visto-e-responder-aceita
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { perguntasAbertas, respostaValida, sessaoAuxiliarEm } from '../src/perguntas.ts';
import type { Pergunta } from '../src/perguntas.ts';
import { ancoraDaPerguntaB, ancoraDaPerguntaC, trilhaDe } from '../src/trilha.ts';
import { ideiasAbertas, pendenciaAberta } from '../src/depende.ts';
import type { FatosTrilha, SpecFato, Trilha } from '../src/trilha.ts';
import { formaInvalida } from '../src/formas.ts';
import type { Evento, TipoEvento } from '../src/tipos.ts';

type Compacto = { t: TipoEvento; d: Record<string, unknown>; s?: string };

/** `seq` por sessão, `ts` crescente de minuto em minuto a partir de 2026-11-01T00:00Z (índice i ⇒ minuto i). */
function expandir(compactos: Compacto[]): Evento[] {
  const seqs = new Map<string, number>();
  return compactos.map((c, i) => {
    const sessao = c.s ?? 'sessao-a';
    const seq = (seqs.get(sessao) ?? 0) + 1;
    seqs.set(sessao, seq);
    const ts = new Date(Date.UTC(2026, 10, 1, 0, i)).toISOString();
    return { seq, ts, autor: 'teste', sessao, agente: 'orquestrador', tipo: c.t, dados: c.d, hash_anterior: null };
  });
}
const minuto = (i: number) => new Date(Date.UTC(2026, 10, 1, 0, i)).toISOString();

const trilha = (extra: Partial<Trilha> = {}): Trilha => ({
  entrega: null, identificada: false, candidato: null, marcas: ['●', '○', '○', '○', '○', '○', '○'], motivos: Array(7).fill(null),
  fase: 1, progresso: '0 ideias anotadas', mudouDepois: false, ultimaConhecida: null, ambigua: [], ...extra,
});
const identificada = (extra: Partial<Trilha> = {}) => trilha({ entrega: 'GM-20', identificada: true, candidato: 'GM-20', ...extra });

const inicio = (s: string): Compacto => ({ t: 'sessao.inicio', d: { origem: 'startup' }, s });
const branch = (s: string, nome = 'main'): Compacto => ({ t: 'fato.medido', d: { chave: 'branch', fonte: 'git', valor: { nome } }, s });
const notaDe = (tipo: string, texto: string, s = 'sessao-a', opcoes?: string[]): Compacto =>
  ({ t: 'nota', d: opcoes ? { tipo, texto, opcoes } : { tipo, texto }, s });
const resp = (pergunta: string, opcao: number, rotulo: string, s = 'sessao-dono'): Compacto =>
  ({ t: 'dono.resposta', d: { pergunta, opcao, rotulo }, s });
const respHash = (pergunta: string, s = 'sessao-dono'): Compacto =>
  ({ t: 'dono.resposta', d: { pergunta, sha256: 'c'.repeat(64), chars: 7 }, s });
const specMedida = (caminho: string, sha: string, s = 'sessao-a'): Compacto =>
  ({ t: 'fato.medido', d: { chave: 'spec', fonte: 'arquivo', valor: { caminho, sha256: sha, secoes: 5 } }, s });

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const C = 'c'.repeat(64);
const SPEC1 = 'docs/superpowers/specs/2026-11-20-gm20-design.md';
const SPEC2 = 'docs/superpowers/specs/2026-11-21-gm20-painel.md';
const SPEC3 = 'docs/superpowers/specs/2026-11-22-gm20-extra.md';
const spec = (caminho: string, titulo: string, sha = A): SpecFato => ({ caminho, pbi: 'GM-20', sha256: sha, secoes: 5, titulo });

/** Asserção por campo produzido (P15): id, gatilho, texto e opções, cada um lido. */
function confere(p: Pergunta, esperado: Pergunta) {
  assert.equal(p.id, esperado.id);
  assert.equal(p.gatilho, esperado.gatilho);
  assert.equal(p.texto, esperado.texto);
  assert.deepEqual(p.opcoes, esperado.opcoes);
  assert.deepEqual(Object.keys(p).sort(), ['gatilho', 'id', 'opcoes', 'texto']);
}

/** Toda resposta por opção que o hook gravaria com estas perguntas passa a forma do diário (rótulo ≤ 60, 1 linha). */
function rotulosGravaveis(ps: Pergunta[]) {
  for (const p of ps) {
    assert.ok(p.texto.length <= 160, `texto ≤ 160: ${p.texto}`);
    p.opcoes.forEach((rotulo, i) =>
      assert.equal(formaInvalida('dono.resposta', { pergunta: p.id, opcao: i + 1, rotulo }), null, `${p.id} opção ${i + 1}`));
  }
}

// ── (a) nota assunto sem entrega ─────────────────────────────────────────────────────────────────────────────────────────────

test('gatilho-a', () => {
  const evs = expandir([inicio('sessao-a'), notaDe('assunto', 'a conversa foi para o deploy do site')]);
  const ps = perguntasAbertas(evs, trilha({ ultimaConhecida: 'GM-13' }), { sessao: 'sessao-x', ultimas: [{ id: 'GM-13', data: '2026-10-30' }] });
  assert.equal(ps.length, 1);
  confere(ps[0], {
    id: 'sessao-a:2', gatilho: 'a',
    texto: 'A conversa mudou de assunto. Isto é parte da GM-13, ideia para a próxima ou conversa avulsa?',
    opcoes: ['GM-13', 'ideia para a próxima', 'conversa avulsa'],
  });
  rotulosGravaveis(ps);
  // Sem `ultimas` no contexto: cai na última conhecida da trilha (mesmo texto).
  confere(perguntasAbertas(evs, trilha({ ultimaConhecida: 'GM-13' }), { sessao: 'sessao-x' })[0], ps[0]);
  // Sem nenhuma entrega conhecida: não há "parte da".
  confere(perguntasAbertas(evs, trilha(), { sessao: 'sessao-x' })[0], {
    id: 'sessao-a:2', gatilho: 'a', texto: 'A conversa mudou de assunto. Isto é ideia para a próxima ou conversa avulsa?',
    opcoes: ['ideia para a próxima', 'conversa avulsa'],
  });
  // Com entrega identificada não é "sem entrega": (a) não abre.
  assert.deepEqual(perguntasAbertas(evs, identificada(), { sessao: 'sessao-x' }), []);
  // Outros tipos de nota não são (a).
  const ideia = expandir([inicio('sessao-a'), notaDe('desvio', 'painel com cores')]);
  assert.deepEqual(perguntasAbertas(ideia, trilha(), { sessao: 'sessao-x' }), []);
});

test('gatilho-a-ultima-entrega-congelada-na-nota', () => {
  const evs = expandir([inicio('sessao-a'), notaDe('assunto', 'mudou')]); // nota em minuto 1
  const ultimas = [{ id: 'GM-13', data: minuto(0) }, { id: 'GM-21', data: minuto(5) }];
  const [p] = perguntasAbertas(evs, trilha({ ultimaConhecida: 'GM-21' }), { sessao: 'sessao-x', ultimas });
  assert.deepEqual(p.opcoes, ['GM-13', 'ideia para a próxima', 'conversa avulsa']);
});

// ── (b) sessão com trabalho sem entrega identificada ───────────────────────────────────────────────────────────────────────

test('gatilho-b-duas-ultimas-uma-nova-avulsa', () => {
  const evs = expandir([inicio('s1'), branch('s1')]);
  const ultimas = [{ id: 'GM-11', data: '2026-10-20' }, { id: 'GM-13', data: '2026-10-30' }, { id: 'GM-12', data: '2026-10-25' }];
  const ps = perguntasAbertas(evs, trilha({ ultimaConhecida: 'GM-13' }), { sessao: 's1', ultimas });
  assert.equal(ps.length, 1);
  confere(ps[0], { id: 's1:2', gatilho: 'b', texto: 'De que entrega é esta conversa?', opcoes: ['GM-13', 'GM-12', 'uma nova', 'conversa avulsa'] });
  rotulosGravaveis(ps);
  // ID cru (DP-4): nunca "GM 13".
  assert.ok(!ps[0].opcoes.some((o) => /GM \d/.test(o)));
  // Uma só entrega conhecida ⇒ 3 opções; nenhuma ⇒ só "uma nova" e "conversa avulsa".
  assert.deepEqual(perguntasAbertas(evs, trilha(), { sessao: 's1', ultimas: [{ id: 'GM-13', data: '2026-10-30' }] })[0].opcoes,
    ['GM-13', 'uma nova', 'conversa avulsa']);
  assert.deepEqual(perguntasAbertas(evs, trilha(), { sessao: 's1', ultimas: [] })[0].opcoes, ['uma nova', 'conversa avulsa']);
  // Pastas internas (`_sem-id`, `_onboarding`) e id repetido não viram opção.
  assert.deepEqual(perguntasAbertas(evs, trilha(), {
    sessao: 's1', ultimas: [{ id: '_sem-id', data: '2026-10-31' }, { id: 'GM-13', data: '2026-10-30' }, { id: 'GM-13', data: '2026-10-29' }],
  })[0].opcoes, ['GM-13', 'uma nova', 'conversa avulsa']);
});

test('gatilho-b-id-sem-segundo-fato', () => {
  const evs = expandir([inicio('s1'), branch('s1', 'feat/GM-20-x')]);
  const ps = perguntasAbertas(evs, trilha({ candidato: 'GM-20' }), { sessao: 's1', ultimas: [{ id: 'GM-13', data: '2026-10-30' }] });
  assert.equal(ps.length, 1);
  confere(ps[0], { id: 's1:2', gatilho: 'b', texto: 'Esta conversa é da entrega GM-20?', opcoes: ['GM-20', 'uma nova', 'conversa avulsa'] });
  rotulosGravaveis(ps);
  // "sim" não liga (T3 só liga com rótulo = ID cru): nenhuma opção é "sim".
  assert.ok(!ps[0].opcoes.map((o) => o.toLowerCase()).includes('sim'));
  // Entrega identificada ⇒ (b) não abre (nem com candidato).
  assert.deepEqual(perguntasAbertas(evs, identificada(), { sessao: 's1' }), []);
});

test('b-sessao-sem-trabalho-nao-pergunta', () => {
  const evs = expandir([inicio('s1'), { t: 'guarda.heartbeat', d: { fonte: 'origin', divergente: false }, s: 's1' }]);
  assert.deepEqual(perguntasAbertas(evs, trilha(), { sessao: 's1' }), []);
  // Trabalho só de OUTRA sessão não abre (b) para esta.
  const outra = expandir([inicio('s1'), inicio('s2'), branch('s2')]);
  assert.deepEqual(perguntasAbertas(outra, trilha(), { sessao: 's1' }), []);
  // Nota também é trabalho.
  const nota = expandir([inicio('s1'), notaDe('desvio', 'x', 's1')]);
  assert.equal(perguntasAbertas(nota, trilha(), { sessao: 's1' })[0].id, 's1:2');
});

test('b-nova-sessao-em-main-volta-a-perguntar', () => {
  // s1 em main: perguntou, dono respondeu "conversa avulsa". s2 (nova sessão, mesma branch, `medir` não regrava branch) volta a perguntar.
  const evs = expandir([inicio('s1'), branch('s1'), resp('s1:2', 2, 'conversa avulsa'), inicio('s2'), notaDe('desvio', 'outra coisa', 's2')]);
  assert.deepEqual(perguntasAbertas(evs, trilha(), { sessao: 's1' }), []);
  const ps = perguntasAbertas(evs, trilha(), { sessao: 's2' });
  assert.equal(ps.length, 1);
  assert.equal(ps[0].id, 's2:2');
  assert.equal(ps[0].gatilho, 'b');
  // Seqs diferentes nas duas sessões (s1 retomada antes do 1º trabalho): a âncora é o 1º trabalho DA s2, não o seq do 1º da s1.
  const desalinhado = expandir([inicio('s1'), inicio('s1'), branch('s1'), resp('s1:3', 2, 'conversa avulsa'), inicio('s2'), notaDe('desvio', 'outra', 's2')]);
  assert.deepEqual(perguntasAbertas(desalinhado, trilha(), { sessao: 's2' }).map((p) => [p.gatilho, p.id]), [['b', 's2:2']]);
});

test('b-sessao-padrao-e-a-do-ultimo-inicio', () => {
  const evs = expandir([inicio('s1'), branch('s1'), inicio('s2'), branch('s2')]);
  assert.equal(perguntasAbertas(evs, trilha()).find((p) => p.gatilho === 'b')?.id, 's2:2');
  assert.equal(perguntasAbertas(evs, trilha(), {}).find((p) => p.gatilho === 'b')?.id, 's2:2');
  // Sem `sessao.inicio` e sem sessão no contexto, ninguém é "a sessão atual": (b) não abre.
  assert.deepEqual(perguntasAbertas(expandir([branch('s1')]), trilha()), []);
});

test('b-ancora-no-primeiro-trabalho-da-sessao-retomada-nao-reabre', () => {
  // A sessão retomada grava outro `sessao.inicio` com o mesmo id; a âncora segue no 1º trabalho, já respondido.
  const evs = expandir([inicio('s1'), branch('s1'), resp('s1:2', 1, 'uma nova'), inicio('s1'), notaDe('desvio', 'x', 's1')]);
  assert.deepEqual(perguntasAbertas(evs, trilha(), { sessao: 's1' }), []);
});

test('b-opcoes-congeladas-pela-ancora', () => {
  // Âncora em minuto 1. GM-21 nasce no minuto 3 (entre o render e o hook): não muda a lista nem o mapeamento.
  const evs = expandir([inicio('s1'), branch('s1')]);
  const antes = [{ id: 'GM-13', data: minuto(0) }, { id: 'GM-12', data: '2026-10-25' }];
  const depois = [...antes, { id: 'GM-21', data: minuto(3) }];
  const render = perguntasAbertas(evs, trilha(), { sessao: 's1', ultimas: antes });
  const hook = perguntasAbertas(evs, trilha(), { sessao: 's1', ultimas: depois });
  assert.deepEqual(hook, render);
  assert.deepEqual(hook[0].opcoes, ['GM-13', 'GM-12', 'uma nova', 'conversa avulsa']);
  assert.deepEqual(respostaValida(hook, 's1:2', 1), { ok: true, rotulo: 'GM-13' });
  // Atividade posterior de entrega já existente: só os pontos ≤ âncora contam (lista de pontos, id pode repetir).
  const comAtividade = [...antes, { id: 'GM-12', data: minuto(4) }];
  assert.deepEqual(perguntasAbertas(evs, trilha(), { sessao: 's1', ultimas: comAtividade })[0].opcoes, ['GM-13', 'GM-12', 'uma nova', 'conversa avulsa']);
});

test('b-resposta-com-id-liga-a-trilha-e-avulsa-nao', () => {
  // Atravessa T3: o rótulo que (b) grava é o que `trilhaDe` lê para ligar a sessão.
  const fatos: FatosTrilha = { sessao: 's1', branch: 'main', idPadrao: '[A-Z]+-\\d+', specs: [], plano: null, ledger: false, gh: 'ok', ultimas: [{ id: 'GM-13', data: '2026-10-30' }] };
  const base = expandir([inicio('s1'), branch('s1')]);
  const t0 = trilhaDe(fatos, base);
  assert.equal(t0.identificada, false);
  const [p] = perguntasAbertas(base, t0, { sessao: 's1', ultimas: fatos.ultimas });
  assert.equal(p.gatilho, 'b');
  const r = respostaValida([p], p.id, 1);
  assert.deepEqual(r, { ok: true, rotulo: 'GM-13' });
  const ligado = expandir([inicio('s1'), branch('s1'), resp(p.id, 1, 'GM-13')]);
  const t1 = trilhaDe(fatos, ligado);
  assert.equal(t1.identificada, true);
  assert.equal(t1.entrega, 'GM-13');
  assert.deepEqual(perguntasAbertas(ligado, t1, { sessao: 's1', ultimas: fatos.ultimas }), []);
  const avulsa = expandir([inicio('s1'), branch('s1'), resp(p.id, 3, 'conversa avulsa')]);
  const t2 = trilhaDe(fatos, avulsa);
  assert.equal(t2.identificada, false);
  assert.deepEqual(perguntasAbertas(avulsa, t2, { sessao: 's1', ultimas: fatos.ultimas }), []);
});

// ── (c) spec ambígua ────────────────────────────────────────────────────────────────────────────────────────────────────────

test('gatilho-c', () => {
  const evs = expandir([inicio('s1'), specMedida(SPEC1, A, 's1'), specMedida(SPEC2, B, 's1')]);
  const t = identificada({ ambigua: [spec(SPEC1, 'Trilha da GM-20'), spec(SPEC2, 'Painel da GM-20', B)] });
  const ps = perguntasAbertas(evs, t, { sessao: 's1' });
  assert.equal(ps.length, 1);
  confere(ps[0], { id: 's1:3', gatilho: 'c', texto: 'Qual destas é a spec da GM-20?', opcoes: ['Trilha da GM-20', 'Painel da GM-20'] });
  rotulosGravaveis(ps);
  // Sem ambiguidade, (c) não abre.
  assert.deepEqual(perguntasAbertas(evs, identificada(), { sessao: 's1' }), []);
});

test('c-titulo-repetido-ou-longo-usa-o-caminho', () => {
  const evs = expandir([inicio('s1'), specMedida(SPEC1, A, 's1'), specMedida(SPEC2, B, 's1'), specMedida(SPEC3, C, 's1')]);
  const longo = 'T'.repeat(61);
  // Caixa diferente ainda é o mesmo título para a escolha (T3 compara sem caixa): os dois usam o caminho.
  const t = identificada({ ambigua: [spec(SPEC1, 'Trilha'), spec(SPEC2, 'TRILHA', B), spec(SPEC3, longo, C)] });
  const [p] = perguntasAbertas(evs, t, { sessao: 's1' });
  assert.deepEqual(p.opcoes, [SPEC1, SPEC2, SPEC3]);
  rotulosGravaveis([p]);
  // Caixa mista distinta não colide: "Trilha" × "Painel" seguem como títulos.
  const t2 = identificada({ ambigua: [spec(SPEC1, 'Trilha'), spec(SPEC2, 'pAINEL', B)] });
  assert.deepEqual(perguntasAbertas(evs, t2, { sessao: 's1' })[0].opcoes, ['Trilha', 'pAINEL']);
});

/** Atravessa T3: abre (c) com `trilhaDe` real, responde a opção `n` e confere que a trilha acata (1 spec escolhida, sem ambiguidade). */
function cResolve(titulos: string[], caminhos: string[], escolhida: number) {
  const specs = caminhos.map((c, i) => spec(c, titulos[i], String.fromCharCode(97 + i).repeat(64)));
  const fatos: FatosTrilha = { branch: 'feat/GM-20-x', idPadrao: '[A-Z]+-\\d+', specs, plano: null, ledger: false, gh: 'ok', ultimas: [] };
  const medidas = caminhos.map((c, i) => specMedida(c, String.fromCharCode(97 + i).repeat(64), 's1'));
  const base = expandir([inicio('s1'), ...medidas]);
  const t0 = trilhaDe(fatos, base);
  assert.equal(t0.ambigua.length, caminhos.length);
  const ps = perguntasAbertas(base, t0, { sessao: 's1' });
  assert.equal(ps.length, 1, 'a pergunta (c) abre');
  rotulosGravaveis(ps);
  assert.ok(ps[0].opcoes.length >= 2);
  const r = respostaValida(ps, ps[0].id, escolhida);
  assert.ok(r.ok);
  const depois = expandir([inicio('s1'), ...medidas, resp(ps[0].id, escolhida, r.ok ? r.rotulo : '')]);
  const t1 = trilhaDe(fatos, depois);
  assert.deepEqual(t1.ambigua, [], `o rótulo ${r.ok ? r.rotulo : ''} resolve a spec`);
  assert.equal(t1.marcas[1], '✓');
  return ps[0];
}

test('c-sempre-abre-titulo-repetido-e-caminho-longo', () => {
  // Medido pelo revisor: 'Design'/'design' (mesmo título sem caixa) com caminhos de 69 e 70 caracteres.
  const P1 = 'docs/superpowers/specs/2026-11-09-e3-sombra-emendas-entrega-design.md';
  const P2 = 'docs/superpowers/specs/2026-11-10-e5-fluxo-gabarito-design-parte-2.md';
  assert.ok([...P1].length > 60 && [...P2].length > 60);
  for (const n of [1, 2]) cResolve(['Design', 'design'], [P1, P2], n);
  // Caminho > 60 com nome de arquivo curto: o rótulo é o nome do arquivo (antes do `…`+final do caminho).
  const pn = cResolve(['Design', 'design'], [P1, P2], 1);
  assert.deepEqual(pn.opcoes, ['2026-11-09-e3-sombra-emendas-entrega-design.md', '2026-11-10-e5-fluxo-gabarito-design-parte-2.md']);
  // Título de 70 caracteres + 'Outra': a 1ª opção não é o título (não cabe) e ainda resolve.
  for (const n of [1, 2]) cResolve(['T'.repeat(70), 'Outra'], [P1, P2], n);
  // Até o nome do arquivo passa de 60 e só o fim difere: sobra o final do caminho com reticências.
  const longo = 'z'.repeat(70);
  const p = cResolve(['Design', 'design'], [`docs/a/${longo}-a.md`, `docs/b/${longo}-b.md`], 1);
  assert.ok(p.opcoes.every((o) => [...o].length <= 60));
});

test('c-com-uma-so-opcao-que-resolve-nao-abre', () => {
  // Limite conhecido: duas specs cujos caminhos acabam igual (59+ caracteres) e só uma tem título usável ⇒ 1 rótulo só; pergunta
  // de 1 opção não decide nada e `formas.ts` a recusaria (2 a 4 opções).
  const cauda = `${'y'.repeat(60)}.md`;
  const [a, b] = [`docs/a/${cauda}`, `docs/b/${cauda}`];
  const evs = expandir([inicio('s1'), specMedida(a, A, 's1'), specMedida(b, B, 's1')]);
  const t = identificada({ ambigua: [spec(a, 'Alpha'), spec(b, 'T'.repeat(70), B)] });
  assert.deepEqual(perguntasAbertas(evs, t, { sessao: 's1' }), []);
});

test('c-mais-de-4-specs-so-4-opcoes', () => {
  const caminhos = [1, 2, 3, 4, 5, 6].map((n) => `docs/superpowers/specs/2026-11-2${n}-gm20-parte-${n}.md`);
  const evs = expandir([inicio('s1'), ...caminhos.map((c, i) => specMedida(c, String.fromCharCode(97 + i).repeat(64), 's1'))]);
  const t = identificada({ ambigua: caminhos.map((c, i) => spec(c, `Parte ${i + 1}`, String.fromCharCode(97 + i).repeat(64))) });
  const [p] = perguntasAbertas(evs, t, { sessao: 's1' });
  assert.deepEqual(p.opcoes, ['Parte 1', 'Parte 2', 'Parte 3', 'Parte 4']);
  rotulosGravaveis([p]);
});

test('c-nao-reabre-com-edicao-de-spec', () => {
  // Âncora = entrada da última spec do conjunto (s1:3). Editar a spec (novo `fato.medido spec`) não reabre.
  const evs = expandir([
    inicio('s1'), specMedida(SPEC1, A, 's1'), specMedida(SPEC2, B, 's1'), resp('s1:3', 2, 'Painel da GM-20'),
    specMedida(SPEC2, C, 's1'), specMedida(SPEC1, B, 's1'),
  ]);
  const t = identificada({ ambigua: [spec(SPEC1, 'Trilha da GM-20', B), spec(SPEC2, 'Painel da GM-20', C)] });
  assert.deepEqual(perguntasAbertas(evs, t, { sessao: 's1' }), []);
  // O conjunto muda (3ª spec entra): âncora nova, pergunta reabre.
  const tres = [...evs, ...expandir([specMedida(SPEC3, C, 's9')])].map((e, i) => (e.sessao === 's9' ? { ...e, ts: minuto(20 + i) } : e));
  const t3 = identificada({ ambigua: [...t.ambigua, spec(SPEC3, 'Extra da GM-20', C)] });
  const ps = perguntasAbertas(tres, t3, { sessao: 's1' });
  assert.equal(ps.length, 1);
  assert.equal(ps[0].id, 's9:1');
  assert.deepEqual(ps[0].opcoes, ['Trilha da GM-20', 'Painel da GM-20', 'Extra da GM-20']);
});

test('c-resposta-resolve-a-trilha', () => {
  // Atravessa T3: o rótulo de (c) é o que `trilhaDe` aceita como "a spec".
  const specs = [spec(SPEC1, 'Trilha da GM-20'), spec(SPEC2, 'Painel da GM-20', B)];
  const fatos: FatosTrilha = { branch: 'feat/GM-20-x', idPadrao: '[A-Z]+-\\d+', specs, plano: null, ledger: false, gh: 'ok', ultimas: [] };
  const base = expandir([inicio('s1'), specMedida(SPEC1, A, 's1'), specMedida(SPEC2, B, 's1')]);
  const t0 = trilhaDe(fatos, base);
  assert.equal(t0.ambigua.length, 2);
  const [p] = perguntasAbertas(base, t0, { sessao: 's1' });
  const r = respostaValida([p], p.id, 2);
  assert.ok(r.ok);
  const depois = expandir([inicio('s1'), specMedida(SPEC1, A, 's1'), specMedida(SPEC2, B, 's1'), resp(p.id, 2, r.ok ? r.rotulo : '')]);
  const t1 = trilhaDe(fatos, depois);
  assert.deepEqual(t1.ambigua, []);
  assert.equal(t1.marcas[1], '✓');
  assert.deepEqual(perguntasAbertas(depois, t1, { sessao: 's1' }), []);
  // Com o caminho (título repetido) também resolve.
  const repetidos = [spec(SPEC1, 'Igual'), spec(SPEC2, 'igual', B)];
  const f2 = { ...fatos, specs: repetidos };
  const [p2] = perguntasAbertas(base, trilhaDe(f2, base), { sessao: 's1' });
  const r2 = respostaValida([p2], p2.id, 1);
  const d2 = expandir([inicio('s1'), specMedida(SPEC1, A, 's1'), specMedida(SPEC2, B, 's1'), resp(p2.id, 1, r2.ok ? r2.rotulo : '')]);
  assert.deepEqual(trilhaDe(f2, d2).ambigua, []);
});

test('c-resposta-a-outra-pergunta-nao-resolve-a-ambiguidade', () => {
  // Sonda do review: (d) com opções = nomes das specs; a resposta a (d) não é a escolha da spec (resposta só fecha a pergunta cujo id cita).
  const specs = [spec(SPEC1, 'Trilha'), spec(SPEC2, 'Painel', B)];
  const fatos: FatosTrilha = { branch: 'feat/GM-20-x', idPadrao: '[A-Z]+-\\d+', specs, plano: null, ledger: false, gh: 'ok', ultimas: [] };
  const base = expandir([inicio('s1'), specMedida(SPEC1, A, 's1'), specMedida(SPEC2, B, 's1'),
    notaDe('duvida', 'Começo por qual?', 's1', ['2026-11-21-gm20-painel.md', '2026-11-20-gm20-design.md'])]);
  const t0 = trilhaDe(fatos, base);
  const abertas0 = perguntasAbertas(base, t0, { sessao: 's1' });
  assert.deepEqual(abertas0.map((p) => [p.gatilho, p.id]), [['c', 's1:3'], ['d', 's1:4']]);
  const depois = expandir([inicio('s1'), specMedida(SPEC1, A, 's1'), specMedida(SPEC2, B, 's1'),
    notaDe('duvida', 'Começo por qual?', 's1', ['2026-11-21-gm20-painel.md', '2026-11-20-gm20-design.md']),
    resp('s1:4', 1, '2026-11-21-gm20-painel.md')]);
  const t1 = trilhaDe(fatos, depois);
  assert.equal(t1.ambigua.length, 2, 'resposta a (d) não resolve (c)');
  assert.deepEqual(perguntasAbertas(depois, t1, { sessao: 's1' }).map((p) => [p.gatilho, p.id]), [['c', 's1:3']]);
  // Resposta à âncora de (c) com o mesmo rótulo resolve.
  const certa = expandir([inicio('s1'), specMedida(SPEC1, A, 's1'), specMedida(SPEC2, B, 's1'),
    notaDe('duvida', 'Começo por qual?', 's1', ['2026-11-21-gm20-painel.md', '2026-11-20-gm20-design.md']),
    resp('s1:3', 1, '2026-11-21-gm20-painel.md')]);
  assert.deepEqual(trilhaDe(fatos, certa).ambigua, []);
});

test('c-ancora-vem-da-regra-unica-de-trilha', () => {
  // `ancoraDaPerguntaC` (trilha.ts) é a âncora que `perguntasAbertas` usa e a que `trilhaDe` exige: o id da pergunta aberta é o dela.
  const specs = [spec(SPEC1, 'Trilha'), spec(SPEC2, 'Painel', B)];
  const evs = expandir([inicio('s1'), specMedida(SPEC1, A, 's1'), notaDe('desvio', 'x', 's1'), specMedida(SPEC2, B, 's1'), specMedida(SPEC1, C, 's1')]);
  const fatos: FatosTrilha = { branch: 'feat/GM-20-x', idPadrao: '[A-Z]+-\\d+', specs, plano: null, ledger: false, gh: 'ok', ultimas: [] };
  const a = ancoraDaPerguntaC(evs, specs.map((s) => s.caminho));
  assert.equal(a, 's1:4');
  assert.equal(perguntasAbertas(evs, trilhaDe(fatos, evs), { sessao: 's1' })[0].id, a);
  assert.equal(ancoraDaPerguntaC(evs, [SPEC1, SPEC3]), null, 'sem medição de todos ⇒ null');
});

test('c-sem-fato-medido-da-spec-nao-abre', () => {
  // Sem o evento que criou a ambiguidade não há âncora (id) possível.
  const t = identificada({ ambigua: [spec(SPEC1, 'Trilha'), spec(SPEC2, 'Painel', B)] });
  assert.deepEqual(perguntasAbertas(expandir([inicio('s1')]), t, { sessao: 's1' }).filter((p) => p.gatilho === 'c'), []);
});

test('b-nao-se-ancora-em-assunto-nem-pendencia', () => {
  // Cada nota com pergunta própria (a)/(d) é âncora só dela: (b) pula para o 1º trabalho seguinte e os ids nunca se repetem.
  const assunto = expandir([inicio('s1'), notaDe('assunto', 'x', 's1'), branch('s1')]);
  assert.deepEqual(perguntasAbertas(assunto, trilha(), { sessao: 's1' }).map((p) => [p.gatilho, p.id]), [['a', 's1:2'], ['b', 's1:3']]);
  const pendencia = expandir([inicio('s1'), notaDe('pendencia', 'y', 's1'), branch('s1')]);
  assert.deepEqual(perguntasAbertas(pendencia, trilha(), { sessao: 's1' }).map((p) => [p.gatilho, p.id]), [['pendencia', 's1:2'], ['b', 's1:3']]);
  for (const evs of [assunto, pendencia]) {
    const ids = perguntasAbertas(evs, trilha(), { sessao: 's1' }).map((p) => p.id);
    assert.equal(new Set(ids).size, ids.length);
  }
});

test('perguntas-usa-a-ancora-da-trilha', () => {
  // P9 (MAJOR r3): atravessa as duas camadas. Sessão cuja 1ª nota é pergunta própria: o id de (b) é o de `ancoraDaPerguntaB` real,
  // não o da nota, e responder (b) liga a trilha (a resposta não é aceita e descartada em silêncio).
  const fatos: FatosTrilha = { sessao: 's1', branch: 'main', idPadrao: '[A-Z]+-\\d+', specs: [], plano: null, ledger: false, gh: 'ok', ultimas: [{ id: 'GM-13', data: '2026-10-30' }] };
  const variantes: Compacto[] = [notaDe('duvida', 'qual?', 's1', ['x', 'y']), notaDe('assunto', 'outro', 's1'), notaDe('pendencia', 'token', 's1')];
  for (const nota of variantes) {
    const base: Compacto[] = [inicio('s1'), nota, branch('s1')];
    const evs = expandir(base);
    const t0 = trilhaDe(fatos, evs);
    assert.equal(t0.identificada, false);
    const b = perguntasAbertas(evs, t0, { sessao: 's1', ultimas: fatos.ultimas }).find((p) => p.gatilho === 'b');
    assert.ok(b !== undefined, String(nota.d.tipo));
    assert.equal(b.id, ancoraDaPerguntaB(evs, 's1'));
    assert.equal(b.id, 's1:3');
    assert.deepEqual(respostaValida([b], b.id, 1), { ok: true, rotulo: 'GM-13' });
    const ligado = expandir([...base, resp(b.id, 1, 'GM-13')]);
    const t1 = trilhaDe(fatos, ligado);
    assert.equal(t1.identificada, true, String(nota.d.tipo));
    assert.equal(t1.entrega, 'GM-13');
    assert.equal(perguntasAbertas(ligado, t1, { sessao: 's1', ultimas: fatos.ultimas }).some((p) => p.gatilho === 'b'), false);
  }
});

test('b-e-d-nunca-mesmo-id', () => {
  // Propriedade (Sombra 7c74258a): toda sequência de até 4 eventos de trabalho numa sessão ⇒ ids de `perguntasAbertas` distintos
  // entre TODOS os gatilhos, incluindo (c). A trilha é a real (`trilhaDe`), sem ID na branch: (b) abre enquanto não há resposta,
  // e com as 2 specs medidas a trilha fica ambígua; a trilha "identificada com ambígua" força (c) a disputar id com (b)/(d)/pendência.
  const fatos: FatosTrilha = { sessao: 's1', branch: 'main', idPadrao: '[A-Z]+-\\d+', specs: [spec(SPEC1, 'Trilha', A), spec(SPEC2, 'Painel', B)],
    plano: null, ledger: false, gh: 'ok', ultimas: [{ id: 'GM-20', data: '2026-10-31T00:00:00Z' }] };
  const comC = identificada({ ambigua: [{ caminho: SPEC1, titulo: 'Trilha' }, { caminho: SPEC2, titulo: 'Painel' }] } as Partial<Trilha>);
  const pecas: Compacto[] = [notaDe('duvida', 'qual?', 's1', ['x', 'y']), notaDe('pendencia', 'p', 's1'), notaDe('assunto', 'a', 's1'),
    notaDe('desvio', 'i', 's1'), branch('s1'), specMedida(SPEC1, A, 's1'), specMedida(SPEC2, B, 's1')];
  let casos = 0;
  const por: Record<string, number> = { b: 0, c: 0, bc: 0 };
  // Sessão anterior com ou sem a SPEC1 medida: com ela, a SPEC2 da sessão atual pode ser ao mesmo tempo o 1º trabalho e a âncora de (c).
  const anteriores: Compacto[][] = [[], [inicio('s0'), specMedida(SPEC1, A, 's0')]];
  const gerar = (prefixo: Compacto[]): void => {
    if (prefixo.length > 0) for (const antes of anteriores) {
      const evs = expandir([...antes, inicio('s1'), ...prefixo]);
      // (b) só abre sem entrega e (c) só com entrega: o id é o mesmo gatilho nas duas leituras, nunca de 2 gatilhos (senão a
      // resposta a um fecharia o outro).
      const gatilhoDe = new Map<string, string>();
      for (const t of [trilhaDe(fatos, evs), comC]) {
        const ps = perguntasAbertas(evs, t, { sessao: 's1', ultimas: fatos.ultimas });
        const ids = ps.map((p) => p.id);
        assert.equal(new Set(ids).size, ids.length, JSON.stringify(ps.map((p) => [p.gatilho, p.id])));
        for (const p of ps) {
          assert.equal(gatilhoDe.get(p.id) ?? p.gatilho, p.gatilho, `${p.id}: ${gatilhoDe.get(p.id)} × ${p.gatilho}`);
          gatilhoDe.set(p.id, p.gatilho);
        }
      }
      const gs = [...gatilhoDe.values()];
      if (gs.includes('b')) por.b++;
      if (gs.includes('c')) por.c++;
      if (gs.includes('b') && gs.includes('c')) por.bc++;
      casos++;
    }
    if (prefixo.length < 4) for (const p of pecas) gerar([...prefixo, p]);
  };
  gerar([]);
  assert.equal(casos, 2 * (7 + 49 + 343 + 2401));
  assert.ok(por.b > 0 && por.c > 0 && por.bc > 0, JSON.stringify(por));
});

test('b-e-c-nunca-mesmo-id', () => {
  // MAJOR 1 da r2 (sonda .claude-tmp/rev-t12-r2/sonda-colisao.ts): o 1º `fato.medido` da sessão é a spec que completa o conjunto
  // ambíguo. (b) não se ancora nela (é âncora de (c)): ids diferentes, e responder (b) deixa (c) aberta.
  const fatos: FatosTrilha = { sessao: 's1', branch: 'main', idPadrao: '[A-Z]+-\\d+', specs: [spec(SPEC1, 'Trilha', A), spec(SPEC2, 'Painel', B)],
    plano: null, ledger: false, gh: 'ok', ultimas: [{ id: 'GM-20', data: '2026-10-31T00:00:00Z' }] };
  const ctx = { sessao: 's1', ultimas: fatos.ultimas };
  const base: Compacto[] = [inicio('s0'), specMedida(SPEC1, A, 's0'), inicio('s1'), specMedida(SPEC2, B, 's1'), branch('s1')];
  const evs = expandir(base);
  assert.equal(ancoraDaPerguntaC(evs, [SPEC1, SPEC2]), 's1:2');
  assert.equal(ancoraDaPerguntaB(evs, 's1'), 's1:3', '(b) pula o fato.medido spec');
  const t0 = trilhaDe(fatos, evs);
  assert.equal(t0.identificada, false);
  const b = perguntasAbertas(evs, t0, ctx).find((p) => p.gatilho === 'b');
  assert.ok(b !== undefined);
  assert.equal(b.id, 's1:3');
  const k = b.opcoes.indexOf('GM-20') + 1;
  assert.ok(k > 0);
  const ligado = expandir([...base, resp(b.id, k, 'GM-20')]);
  const t1 = trilhaDe(fatos, ligado);
  assert.equal(t1.identificada, true);
  assert.equal(t1.entrega, 'GM-20');
  assert.equal(t1.ambigua.length, 2);
  const p1 = perguntasAbertas(ligado, t1, ctx);
  assert.deepEqual(p1.map((p) => [p.gatilho, p.id]), [['c', 's1:2']], '(c) segue aberta depois de responder (b)');
  // Sessão só com spec medida: (b) fica sem âncora e não abre (falha fechada); (c) não é afetada.
  const soSpec = expandir([inicio('s1'), specMedida(SPEC1, A, 's1'), specMedida(SPEC2, B, 's1')]);
  assert.equal(ancoraDaPerguntaB(soSpec, 's1'), null);
  assert.equal(perguntasAbertas(soSpec, trilhaDe(fatos, soSpec), ctx).some((p) => p.gatilho === 'b'), false);
});

test('perguntas-usa-a-pendencia-do-depende', () => {
  // Regra única (Sombra 4ad3f283): a pendência do painel é a `pendenciaAberta` de depende.ts. Cada cláusula com caso:
  const casos: { nome: string; evs: Compacto[]; abre: boolean }[] = [
    { nome: 'aberta', evs: [inicio('s1'), notaDe('pendencia', 'criar o token', 's1')], abre: true },
    { nome: 'forma inválida (opções em pendência)', evs: [inicio('s1'), notaDe('pendencia', 'criar o token', 's1', ['a', 'b'])], abre: false },
    { nome: 'texto acima de 160', evs: [inicio('s1'), notaDe('pendencia', 'x'.repeat(161), 's1')], abre: false },
    { nome: 'fechada por rótulo', evs: [inicio('s1'), notaDe('pendencia', 'criar o token', 's1'), resp('s1:2', 1, 'feito')], abre: false },
    { nome: 'hash não fecha', evs: [inicio('s1'), notaDe('pendencia', 'criar o token', 's1'), respHash('s1:2')], abre: true },
  ];
  for (const c of casos) {
    const evs = expandir(c.evs);
    const ps = perguntasAbertas(evs, identificada(), { sessao: 's1' }).filter((p) => p.gatilho === 'pendencia');
    const nota = evs.find((e) => e.tipo === 'nota') as Evento;
    assert.equal(ps.length, c.abre ? 1 : 0, c.nome);
    assert.equal(pendenciaAberta(evs, nota) !== null, c.abre, `depende concorda: ${c.nome}`);
    if (c.abre) confere(ps[0], { id: 's1:2', gatilho: 'pendencia', texto: 'criar o token', opcoes: ['feito'] });
  }
  // Resposta com timestamp anterior à nota não fecha (o depende exige a resposta depois da nota).
  const evs = expandir([inicio('s1'), notaDe('pendencia', 'criar o token', 's1')]);
  const antes: Evento = { ...expandir([resp('s1:2', 1, 'feito')])[0], ts: '2026-10-31T00:00:00.000Z' };
  assert.equal(perguntasAbertas([antes, ...evs], identificada(), { sessao: 's1' }).filter((p) => p.gatilho === 'pendencia').length, 1);
});

// ── (d) nota duvida e pendência ─────────────────────────────────────────────────────────────────────────────────────────────

test('perguntas-duvida-do-dono: a dúvida de outra categoria e a operação do dono abrem a pergunta d com a idade e o motivo; a técnica com a Sombra não', () => {
  const duvida = (texto: string, categoria: string, s = 's1', task?: string): Compacto =>
    ({ t: 'duvida.aberta', d: { texto, categoria, opcoes: ['sim', 'não'], ...(task === undefined ? {} : { task }) }, s });
  const evs = expandir([inicio('s1'), duvida('qual a regra?', 'regra_negocio', 's1', 'T3'), duvida('qual o limite?', 'tecnica', 's1', 'T3')]);
  const ps = perguntasAbertas(evs, identificada(), { sessao: 's1' });
  assert.equal(ps.length, 1, 'a técnica fica com a Sombra');
  assert.deepEqual(ps[0], { id: 's1:2', gatilho: 'd', texto: 'qual a regra?', opcoes: ['sim', 'não'], desde: minuto(1), motivo: 'regra_negocio' });
  rotulosGravaveis(ps);
  // a técnica com a Sombra sem resposta (fora_da_regra) vai ao dono, com o motivo
  const fora = expandir([
    inicio('s1'), duvida('qual o limite?', 'tecnica', 's1', 'T3'), { t: 'fila.consultada', d: { item: 's1:2', pergunta_hash: A }, s: 's1' },
    { t: 'decisao.sombra', d: { pergunta_hash: A, task: 'T3', resposta: 'a spec não diz', arquivo: 'a.md', pergunta_enviesada: false, fora_da_regra: true }, s: 's1' },
  ]);
  const pf = perguntasAbertas(fora, identificada(), { sessao: 's1' });
  assert.deepEqual(pf.map((p) => [p.id, p.gatilho, p.motivo]), [['s1:2', 'd', 'fora_da_regra']]);
  // a operação que a Sombra não destravou: 2 falhas do sombra perguntar
  const op = expandir([
    inicio('s1'), { t: 'operacao.falhou', d: { comando: 'sombra perguntar', motivo: 'sem REQ', task: 'T3' }, s: 's1' }, { t: 'operacao.falhou', d: { comando: 'sombra perguntar', motivo: 'sem REQ', task: 'T3' }, s: 's1' },
  ]);
  const po = perguntasAbertas(op, identificada(), { sessao: 's1' });
  assert.deepEqual(po.map((p) => [p.id, p.gatilho, p.motivo, p.opcoes, p.desde]), [['s1:2', 'd', 'comando_falhou', ['tentar de novo', 'seguir sem a Sombra'], minuto(1)]]);
  assert.match(po[0].texto, /sombra perguntar \(T3\) falhou 2x/);
  // 1 falha só é do orquestrador: não é pergunta
  assert.deepEqual(perguntasAbertas(expandir([inicio('s1'), { t: 'operacao.falhou', d: { comando: 'sombra perguntar', motivo: 'x', task: 'T3' }, s: 's1' }]), identificada(), { sessao: 's1' }), []);
  // responder fecha, e "agora não" esconde sem fechar
  const respondida = [...op, ...expandir([resp('s1:2', 1, 'tentar de novo')]).map((e) => ({ ...e, seq: 1, ts: minuto(10) }))];
  assert.deepEqual(perguntasAbertas(respondida, identificada(), { sessao: 's1' }), []);
  // a nota antiga não abre 2 vezes (a fila a traz como item do dono, a pergunta já existia)
  const nota = expandir([inicio('s1'), notaDe('duvida', 'devo seguir?', 's1', ['sim', 'não'])]);
  assert.deepEqual(perguntasAbertas(nota, identificada(), { sessao: 's1' }).map((p) => p.id), ['s1:2']);
});

test('gatilho-d', () => {
  const evs = expandir([inicio('s1'), notaDe('duvida', 'O painel mostra a hora?', 's1', ['sim', 'não', 'só em tela cheia'])]);
  const ps = perguntasAbertas(evs, identificada(), { sessao: 's1' });
  assert.equal(ps.length, 1);
  confere(ps[0], { id: 's1:2', gatilho: 'd', texto: 'O painel mostra a hora?', opcoes: ['sim', 'não', 'só em tela cheia'] });
  rotulosGravaveis(ps);
  // Sem entrega também pergunta (d); (b) não se ancora na nota que já é pergunta (ids nunca colidem).
  assert.deepEqual(perguntasAbertas(evs, trilha(), { sessao: 's1' }).map((p) => p.gatilho), ['d']);
  const comTrabalho = expandir([inicio('s1'), notaDe('duvida', 'O painel mostra a hora?', 's1', ['sim', 'não']), branch('s1')]);
  const ps2 = perguntasAbertas(comTrabalho, trilha(), { sessao: 's1' });
  assert.deepEqual(ps2.map((p) => [p.gatilho, p.id]), [['d', 's1:2'], ['b', 's1:3']]);
  // Responder (d) não fecha (b), e vice-versa.
  const respD = expandir([inicio('s1'), notaDe('duvida', 'O painel mostra a hora?', 's1', ['sim', 'não']), branch('s1'), resp('s1:2', 1, 'sim')]);
  assert.deepEqual(perguntasAbertas(respD, trilha(), { sessao: 's1' }).map((p) => p.id), ['s1:3']);
});

test('pendencia-opcao-unica-feito', () => {
  const evs = expandir([inicio('s1'), notaDe('pendencia', 'criar o token do serviço de e-mail', 's1')]);
  const ps = perguntasAbertas(evs, identificada(), { sessao: 's1' });
  confere(ps[0], { id: 's1:2', gatilho: 'pendencia', texto: 'criar o token do serviço de e-mail', opcoes: ['feito'] });
  rotulosGravaveis(ps);
  // Só `dono.resposta` fecha: nota do modelo dizendo "feito" e `aprendizado.nada` não fecham.
  const naoFecha = expandir([inicio('s1'), notaDe('pendencia', 'criar o token', 's1'), notaDe('desvio', 'feito', 's1'),
    { t: 'aprendizado.nada', d: { motivo: 'feito' }, s: 's1' }]);
  assert.deepEqual(perguntasAbertas(naoFecha, identificada(), { sessao: 's1' }).map((p) => p.id), ['s1:2']);
  const fecha = expandir([inicio('s1'), notaDe('pendencia', 'criar o token', 's1'), resp('s1:2', 1, 'feito')]);
  assert.deepEqual(perguntasAbertas(fecha, identificada(), { sessao: 's1' }), []);
});

// ── ordem, fechamento e validação ───────────────────────────────────────────────────────────────────────────────────────────

test('duas-abertas-mais-antiga-primeiro', () => {
  // Sessões diferentes, ordem por tempo (não por nome de sessão nem por posição no arquivo).
  const evs = expandir([
    inicio('z9'), notaDe('duvida', 'primeira?', 'z9', ['a', 'b']),
    inicio('a1'), notaDe('pendencia', 'segunda', 'a1'),
    notaDe('duvida', 'terceira?', 'z9', ['c', 'd']),
  ]);
  // Arquivo com a sessão a1 antes da z9 (ordem por sessão preservada): a ordem é a do tempo.
  const arquivo = [...evs.filter((e) => e.sessao === 'a1'), ...evs.filter((e) => e.sessao === 'z9')];
  const ps = perguntasAbertas(arquivo, identificada(), { sessao: 'z9' });
  assert.deepEqual(ps.map((p) => p.id), ['z9:2', 'a1:2', 'z9:3']);
  assert.deepEqual(ps.map((p) => p.texto), ['primeira?', 'segunda', 'terceira?']);
  // Respondida a mais antiga, a seguinte sobe.
  const r = expandir([...evs.map((e) => ({ t: e.tipo, d: e.dados, s: e.sessao })), resp('z9:2', 1, 'a')]);
  assert.deepEqual(perguntasAbertas(r, identificada(), { sessao: 'z9' }).map((p) => p.id), ['a1:2', 'z9:3']);
});

test('resposta-hash-nao-fecha', () => {
  const evs = expandir([inicio('s1'), notaDe('duvida', 'qual?', 's1', ['x', 'y']), respHash('s1:2')]);
  const ps = perguntasAbertas(evs, identificada(), { sessao: 's1' });
  assert.deepEqual(ps.map((p) => p.id), ['s1:2']);
  assert.deepEqual(respostaValida(ps, 's1:2', 2, evs), { ok: true, rotulo: 'y' });
  // Resposta a OUTRA pergunta não fecha esta.
  const outra = expandir([inicio('s1'), notaDe('duvida', 'qual?', 's1', ['x', 'y']), resp('s1:9', 1, 'x')]);
  assert.deepEqual(perguntasAbertas(outra, identificada(), { sessao: 's1' }).map((p) => p.id), ['s1:2']);
});

test('respondida-x-inexistente-x-opcao-fora', () => {
  const evs = expandir([inicio('s1'), notaDe('duvida', 'qual?', 's1', ['x', 'y', 'z']), notaDe('duvida', 'outra?', 's1', ['m', 'n']),
    resp('s1:2', 1, 'x')]);
  const ps = perguntasAbertas(evs, identificada(), { sessao: 's1' });
  assert.deepEqual(ps.map((p) => p.id), ['s1:3']);
  assert.deepEqual(respostaValida(ps, 's1:2', 1, evs), { ok: false, erro: 'respondida' });
  assert.deepEqual(respostaValida(ps, 's1:2', 1), { ok: false, erro: 'inexistente' }); // sem eventos não há como saber
  assert.deepEqual(respostaValida(ps, 's1:7', 1, evs), { ok: false, erro: 'inexistente' });
  assert.deepEqual(respostaValida(ps, 'lixo', 1, evs), { ok: false, erro: 'inexistente' });
  for (const n of [0, 3, -1, 1.5, Number.NaN]) assert.deepEqual(respostaValida(ps, 's1:3', n, evs), { ok: false, erro: 'opcao_fora' }, String(n));
  assert.deepEqual(respostaValida(ps, 's1:3', 1, evs), { ok: true, rotulo: 'm' });
  assert.deepEqual(respostaValida(ps, 's1:3', 2, evs), { ok: true, rotulo: 'n' });
  // Resposta digitada (hash) não conta como respondida.
  const hash = expandir([inicio('s1'), notaDe('duvida', 'qual?', 's1', ['x', 'y']), respHash('s1:2')]);
  assert.deepEqual(respostaValida([], 's1:2', 1, hash), { ok: false, erro: 'inexistente' });
});

test('perguntas-diario-ausente-x-corrompido', () => {
  // Ausente: nada aberto, sem lançar.
  assert.deepEqual(perguntasAbertas([], trilha(), { sessao: 's1' }), []);
  assert.deepEqual(perguntasAbertas(undefined as unknown as Evento[], trilha(), { sessao: 's1' }), []);
  assert.deepEqual(perguntasAbertas(null as unknown as Evento[], trilha()), []);
  // Corrompido (ts inválido, `seq` fora de ordem, lixo): não ordena; segue a ordem do arquivo, a resposta gravada continua fechando
  // e nenhuma pergunta respondida volta.
  const evs = expandir([inicio('s1'), notaDe('duvida', 'qual?', 's1', ['x', 'y']), resp('s1:2', 1, 'x'), notaDe('pendencia', 'p', 's1')]);
  const corrompido = [...evs, { ...evs[0], ts: 'ontem' }, null as unknown as Evento, 'lixo' as unknown as Evento];
  const ps = perguntasAbertas(corrompido, identificada(), { sessao: 's1' });
  assert.deepEqual(ps.map((p) => p.id), ['s1:3']);
  assert.notDeepEqual(ps, perguntasAbertas([], identificada(), { sessao: 's1' }));
  assert.deepEqual(respostaValida(ps, 's1:2', 1, corrompido), { ok: false, erro: 'respondida' });
  // Trilha ausente ou malformada não lança.
  assert.doesNotThrow(() => perguntasAbertas(evs, null as unknown as Trilha));
});

test('sessao-fora-do-id-de-pergunta-nao-vira-pergunta-irrespondivel', () => {
  // `SESSAO_RE` do diário aceita `.` e `_`; `ID_PERGUNTA_RE` não: a pergunta seria irrespondível pelo hook.
  const evs = expandir([inicio('a_b'), notaDe('duvida', 'qual?', 'a_b', ['x', 'y']), notaDe('pendencia', 'p', 'a.b')]);
  assert.deepEqual(perguntasAbertas(evs, identificada(), { sessao: 'a_b' }), []);
  assert.deepEqual(perguntasAbertas(evs, trilha(), { sessao: 'a_b' }), []);
});

test('tipos-de-nota-em-caixa-diferente-nao-abrem', () => {
  // Classificação de tipo é exata: o diário só aceita minúsculas; "Duvida"/"ASSUNTO" não são gatilho.
  const evs = expandir([inicio('s1'), notaDe('Duvida', 'x?', 's1', ['a', 'b']), notaDe('ASSUNTO', 'y', 's1'), notaDe('Pendencia', 'z', 's1')]);
  assert.deepEqual(perguntasAbertas(evs, identificada(), { sessao: 's1' }), []);
});

test('textos-fixos-sem-linha-tecnica-nem-palavra-tipo', async () => {
  // Pendência T12/T17: o render não pode casar a regex técnica (LNG-1) nem trazer palavra que é tipo de evento ou motivo de parada.
  const { REGEX_TECNICA } = await import('../src/origem.ts');
  const { TIPOS_EVENTO, MOTIVOS_PARAR } = await import('../src/formas.ts');
  const palavras = [...TIPOS_EVENTO, ...MOTIVOS_PARAR].filter((t) => /^[a-z]+$/.test(t));
  assert.ok(palavras.includes('nota') && palavras.includes('smoke'));
  const evs = expandir([inicio('s1'), notaDe('assunto', 'x', 's1'), branch('s1'), specMedida(SPEC1, A, 's1'), specMedida(SPEC2, B, 's1')]);
  const textos = [
    ...perguntasAbertas(evs, trilha({ ultimaConhecida: 'GM-13' }), { sessao: 's1' }),
    ...perguntasAbertas(evs, trilha(), { sessao: 's1' }),
    ...perguntasAbertas(evs, trilha({ candidato: 'GM-20' }), { sessao: 's1' }),
    ...perguntasAbertas(evs, identificada({ ambigua: [spec(SPEC1, 'Trilha'), spec(SPEC2, 'Painel', B)] }), { sessao: 's1' }),
    ...perguntasAbertas(expandir([inicio('s1'), notaDe('pendencia', 'x', 's1')]), identificada(), { sessao: 's1' }),
  ].flatMap((p) => [p.texto, ...p.opcoes]).filter((t) => t !== 'x');
  assert.ok(textos.length >= 15);
  for (const t of textos) {
    assert.ok(!REGEX_TECNICA.test(t), `técnica: ${t}`);
    for (const w of palavras) assert.ok(!new RegExp(`\\b${w}\\b`, 'i').test(t), `palavra-tipo ${w}: ${t}`);
  }
});

// ── ideias com botão "visto" (T13b, REQ-DEP-1 item 4) ───────────────────────────────────────────────────────────────────────

test('ideias-abrem-pergunta-visto-e-responder-aceita', () => {
  const evs = expandir([inicio('s1'), notaDe('desvio', 'x', 's1'), notaDe('ideia', 'a', 's1'), notaDe('ideia', 'b', 's1')]);
  const ps = perguntasAbertas(evs, identificada(), { sessao: 's1' });
  assert.equal(ps.length, 1);
  confere(ps[0], { id: 's1:4', gatilho: 'ideia', texto: 'decidir se as 2 ideias viram a próxima entrega', opcoes: ['visto'] });
  rotulosGravaveis(ps);
  assert.deepEqual(respostaValida(ps, 's1:4', 1), { ok: true, rotulo: 'visto' });
  assert.deepEqual(respostaValida(ps, 's1:4', 2), { ok: false, erro: 'opcao_fora' });
  assert.deepEqual(respostaValida(ps, 's1:3', 1), { ok: false, erro: 'inexistente' }, 'só a última ideia é a âncora');
  // `ideiasAbertas` é a regra única: o painel e a pergunta concordam (mesmo id, mesma contagem).
  assert.deepEqual(ideiasAbertas(evs), { id: 's1:4', n: 2 });
  // visto fecha; ideia nova reabre contando só as novas, com o id da nova.
  const fechada = expandir([inicio('s1'), notaDe('desvio', 'x', 's1'), notaDe('ideia', 'a', 's1'), notaDe('ideia', 'b', 's1'), resp('s1:4', 1, 'visto')]);
  assert.deepEqual(perguntasAbertas(fechada, identificada(), { sessao: 's1' }), []);
  assert.deepEqual(respostaValida([], 's1:4', 1, fechada), { ok: false, erro: 'respondida' });
  const nova = expandir([inicio('s1'), notaDe('desvio', 'x', 's1'), notaDe('ideia', 'a', 's1'), resp('s1:3', 1, 'visto'), notaDe('ideia', 'b', 's1')]);
  const [p] = perguntasAbertas(nova, identificada(), { sessao: 's1' });
  confere(p, { id: 's1:4', gatilho: 'ideia', texto: 'decidir se a ideia vira a próxima entrega', opcoes: ['visto'] });
});

test('ideia-nao-divide-id-com-a-pergunta-b: sessão cuja 1ª nota é ideia, depois outro trabalho', () => {
  // Atravessa trilha (âncora de (b)), perguntas e depende: a ideia tem pergunta própria e (b) ancora no trabalho seguinte.
  const evs = expandir([inicio('s1'), notaDe('ideia', 'a', 's1'), branch('s1')]);
  const t = trilhaDe({ branch: 'main', idPadrao: '[A-Z]+-\\d+', specs: [], plano: null, ledger: false, gh: 'nunca', ultimas: [{ id: 'GM-9', data: minuto(0) }], sessao: 's1' }, evs);
  const ps = perguntasAbertas(evs, t, { sessao: 's1', ultimas: [{ id: 'GM-9', data: minuto(0) }] });
  assert.deepEqual(ps.map((p) => [p.gatilho, p.id]), [['ideia', 's1:2'], ['b', 's1:3']]);
  assert.equal(new Set(ps.map((p) => p.id)).size, 2, 'ids distintos');
  assert.deepEqual(ideiasAbertas(evs), { id: 's1:2', n: 1 }, 'item 4 com o id da ideia (botão)');
  assert.equal(ancoraDaPerguntaB(evs, 's1'), 's1:3');
  // "visto" fecha a ideia e NÃO liga a sessão a uma entrega (rótulo "visto" não é ID de entrega); (b) segue aberta.
  const visto = expandir([inicio('s1'), notaDe('ideia', 'a', 's1'), branch('s1'), resp('s1:2', 1, 'visto')]);
  const t2 = trilhaDe({ branch: 'main', idPadrao: '[A-Z]+-\\d+', specs: [], plano: null, ledger: false, gh: 'nunca', ultimas: [], sessao: 's1' }, visto);
  assert.equal(t2.identificada, false);
  assert.deepEqual(perguntasAbertas(visto, t2, { sessao: 's1' }).map((p) => [p.gatilho, p.id]), [['b', 's1:3']]);
});

// ---- GM-15 T35 (D-G12 2, 3, 4): "agora não" em toda pergunta, obsolescência com prova, lote das recomendadas ----
import { adiamentoValido, impressaoDoLote, loteRecomendadas } from '../src/perguntas.ts';
const adia = (pergunta: string, s = 'sessao-dono'): Compacto => ({ t: 'dono.resposta', d: { pergunta, rotulo: 'agora não' }, s });

test('agora-nao-forma-propria (r.14, formas.ts): {pergunta, rotulo "agora não…"} sem opcao vale; rótulo comum sem opcao e adiamento com chave a mais recusam; e não fecha', () => {
  assert.equal(formaInvalida('dono.resposta', { pergunta: 's:1', rotulo: 'agora não' }), null);
  assert.equal(formaInvalida('dono.resposta', { pergunta: 's:1', rotulo: 'agora não (loop parado, contexto em 55 %)' }), null);
  assert.match(String(formaInvalida('dono.resposta', { pergunta: 's:1', rotulo: 'feito' })), /`opcao` ausente/);
  assert.notEqual(formaInvalida('dono.resposta', { pergunta: 's:1', rotulo: 'agora não', texto: 'x' }), null);
  const evs = expandir([notaDe('duvida', 'qual?', 'sessao-a', ['x', 'y']), adia('sessao-a:1')]);
  assert.equal(respostaValida([], 'sessao-a:1', 1, evs).erro, 'inexistente', 'adiada não conta como respondida');
});

test('agora-nao-em-toda-pergunta (r.14): toda pergunta aberta (a, b, d, pendência, ideia) aceita "agora não", que a esconde sem fechar as outras', () => {
  const base: Compacto[] = [inicio('sessao-a'), branch('sessao-a'), notaDe('assunto', 'mudou'), notaDe('duvida', 'qual caminho?', 'sessao-a', ['por A', 'por B']),
    notaDe('pendencia', 'renovar o domínio'), notaDe('ideia', 'painel com cores')];
  const abertas = perguntasAbertas(expandir(base), trilha(), { sessao: 'sessao-a' });
  assert.deepEqual(abertas.map((p) => p.gatilho).sort(), ['a', 'b', 'd', 'ideia', 'pendencia']);
  for (const p of abertas) {
    assert.deepEqual(adiamentoValido(abertas, p.id), { ok: true, rotulo: 'agora não' }, p.gatilho);
    const depois = perguntasAbertas(expandir([...base, adia(p.id)]), trilha(), { sessao: 'sessao-a' });
    assert.equal(depois.some((q) => q.id === p.id), false, `${p.gatilho} adiada some`);
    assert.equal(depois.length, abertas.length - 1, `${p.gatilho}: só ela sai`);
  }
  assert.deepEqual(adiamentoValido(abertas, 'sessao-z:9'), { ok: false, erro: 'inexistente' });
});

test('adiada-volta-quando-gatilho-muda (r.14): ideia adiada volta com a ideia nova (âncora nova); dúvida adiada fica escondida sem evento novo', () => {
  const ideia1 = [notaDe('ideia', 'cores')];
  const abertas1 = perguntasAbertas(expandir(ideia1), identificada());
  assert.equal(abertas1.length, 1);
  const adiada = [...ideia1, adia(abertas1[0].id)];
  assert.deepEqual(perguntasAbertas(expandir(adiada), identificada()), []);
  const volta = perguntasAbertas(expandir([...adiada, notaDe('ideia', 'sons')]), identificada());
  assert.equal(volta.length, 1);
  assert.notEqual(volta[0].id, abertas1[0].id);
  assert.match(volta[0].texto, /as 2 ideias/);
  // dúvida adiada: sem evento novo da âncora, segue escondida; a resposta de verdade depois fecha
  const duvida = [notaDe('duvida', 'qual?', 'sessao-a', ['x', 'y']), adia('sessao-a:1'), notaDe('desvio', 'outra coisa')];
  assert.deepEqual(perguntasAbertas(expandir(duvida), identificada()), []);
});

test('duvida-de-emenda-julgada-some (r.15): dúvida "Emenda N" some com spec.emendada ou emenda.rejeitada da proposta N posterior a ela', () => {
  const nota = notaDe('duvida', 'Emenda 13 (REQ-EME-3): âncora por REQ; redação da Sombra rejeitada vai ao dono', 'loop', ['aprovar (recomendado)', 'rejeitar']);
  assert.equal(perguntasAbertas(expandir([nota]), identificada()).length, 1);
  for (const tipo of ['spec.emendada', 'emenda.rejeitada'] as const) {
    const evs = expandir([nota, { t: tipo, d: { proposta_seq: 13, origem: 'sombra' }, s: 'loop' }]);
    assert.deepEqual(perguntasAbertas(evs, identificada()), [], tipo);
  }
});

test('sem-prova-de-obsolescencia-fica (r.15): julgamento de outra emenda, julgamento anterior à dúvida e dúvida sem emenda não somem', () => {
  const nota = notaDe('duvida', 'Emenda 13: congela só T26?', 'loop', ['sim', 'não']);
  const outra: Compacto = { t: 'spec.emendada', d: { proposta_seq: 12, origem: 'sombra' }, s: 'loop' };
  const antes: Compacto = { t: 'spec.emendada', d: { proposta_seq: 13, origem: 'sombra' }, s: 'loop' };
  assert.equal(perguntasAbertas(expandir([nota, outra]), identificada()).length, 1);
  assert.equal(perguntasAbertas(expandir([antes, nota]), identificada()).length, 1);
  const semEmenda = notaDe('duvida', 'Meta D-G2 inalcançável: revisar?', 'loop', ['sim', 'não']);
  assert.equal(perguntasAbertas(expandir([semEmenda, antes]), identificada()).length, 1);
});

test('lote-so-recomendadas (r.16): só pergunta com exatamente 1 opção "(recomendado)" entra, com o número e o rótulo dela; sem recomendação fica fora', () => {
  const evs = expandir([
    notaDe('duvida', 'Emenda 13: aprovar?', 'loop', ['aprovar (recomendado)', 'rejeitar']),
    notaDe('duvida', 'Meta: qual?', 'loop', ['manter 15 %', 'meta ≤ 30 % (Recomendado)']),
    notaDe('duvida', 'sem recomendação?', 'loop', ['a', 'b']),
    notaDe('duvida', 'duas recomendadas?', 'loop', ['a (recomendado)', 'b (recomendado)']),
  ]);
  const lote = loteRecomendadas(perguntasAbertas(evs, identificada()));
  assert.deepEqual(lote, [
    { id: 'loop:1', opcao: 1, rotulo: 'aprovar (recomendado)', texto: 'Emenda 13: aprovar?' },
    { id: 'loop:2', opcao: 2, rotulo: 'meta ≤ 30 % (Recomendado)', texto: 'Meta: qual?' },
  ]);
  assert.match(impressaoDoLote(lote), /^[0-9a-f]{12}$/);
  assert.notEqual(impressaoDoLote(lote), impressaoDoLote(lote.slice(0, 1)));
  assert.deepEqual(loteRecomendadas([]), []);
});

test('opcao-que-comeca-por-agora-nao-responde (review r1 MINOR-2): opção legítima "agora não…" escolhida pelo botão ({pergunta, opcao, rotulo}) FECHA a dúvida; só a forma sem `opcao` adia', () => {
  const opcoes = ['agora não, depois do deploy', 'já'];
  const base: Compacto[] = [notaDe('duvida', 'quando subir?', 'sessao-a', opcoes)];
  assert.equal(perguntasAbertas(expandir(base), identificada()).length, 1);
  const escolhida = [...base, { t: 'dono.resposta', d: { pergunta: 'sessao-a:1', opcao: 1, rotulo: opcoes[0] }, s: 'sessao-dono' } as Compacto];
  assert.equal(formaInvalida('dono.resposta', escolhida[1].d), null);
  assert.deepEqual(perguntasAbertas(expandir(escolhida), identificada()), [], 'a escolha da opção 1 responde (nunca adia)');
  assert.equal(respostaValida([], 'sessao-a:1', 1, expandir(escolhida)).erro, 'respondida', 'fechada, não adiada');
  // controle: o adiamento de verdade (sem `opcao`) segue escondendo sem fechar
  assert.deepEqual(perguntasAbertas(expandir([...base, adia('sessao-a:1')]), identificada()), []);
  assert.equal(respostaValida([], 'sessao-a:1', 1, expandir([...base, adia('sessao-a:1')])).erro, 'inexistente');
});

// ── GM-33 T30 (#99, REQ-MIU-1): sessão auxiliar não recebe a pergunta (b) ──────────────────────────────────────────────────

const inicioAux = (s: string, auxiliar: unknown): Compacto => ({ t: 'sessao.inicio', d: { origem: 'startup', auxiliar }, s });
const bDe = (evs: Evento[], sessao: string) => perguntasAbertas(evs, trilha(), { sessao }).filter((p) => p.gatilho === 'b').map((p) => p.id);

test('auxiliar-sem-pergunta: sessao.inicio com auxiliar true cala a pergunta (b) da própria sessão', () => {
  const evs = expandir([inicioAux('s1', true), branch('s1')]);
  assert.deepEqual(bDe(evs, 's1'), []);
  // sem `sessao` no contexto, a atual é a do último início: o mesmo silêncio
  assert.deepEqual(perguntasAbertas(evs, trilha()), []);
  // nota também é trabalho: continua calada
  assert.deepEqual(bDe(expandir([inicioAux('s1', true), notaDe('desvio', 'x', 's1')]), 's1'), []);
});

test('sem-a-chave-igual: sessao.inicio sem a marca (ou com auxiliar false) mantém a pergunta (b) de hoje', () => {
  assert.deepEqual(bDe(expandir([inicio('s1'), branch('s1')]), 's1'), ['s1:2']);
  assert.deepEqual(bDe(expandir([inicioAux('s1', false), branch('s1')]), 's1'), ['s1:2']);
});

test('auxiliar-torta-nao-cala: só o booleano true cala; string, número, objeto, lista e nulo não', () => {
  for (const torta of ['true', '1', 1, 0, {}, { auxiliar: true }, [true], null, 'sim']) {
    assert.deepEqual(bDe(expandir([inicioAux('s1', torta), branch('s1')]), 's1'), ['s1:2'], `auxiliar ${JSON.stringify(torta)} não cala`);
  }
});

test('auxiliar-de-outra-sessao-nao-cala: a marca da s2 não cala a (b) da s1, nem o contrário', () => {
  const evs = expandir([inicio('s1'), inicioAux('s2', true), branch('s1'), branch('s2')]);
  assert.deepEqual(bDe(evs, 's1'), ['s1:2']);
  assert.deepEqual(bDe(evs, 's2'), []);
  // o início auxiliar de OUTRA sessão posterior ao da s1 não vira a marca da s1
  const depois = expandir([inicio('s1'), branch('s1'), inicioAux('s2', true)]);
  assert.deepEqual(bDe(depois, 's1'), ['s1:2']);
});

test('auxiliar-vale-o-ultimo-inicio-por-ordenar: dois inícios da mesma sessão, vale o último (não o primeiro), nos dois sentidos e com os arquivos em outra ordem', () => {
  const auxDepois = expandir([inicio('s1'), inicioAux('s1', true), branch('s1')]);
  assert.deepEqual(bDe(auxDepois, 's1'), [], 'o último é auxiliar ⇒ cala');
  const auxAntes = expandir([inicioAux('s1', true), inicio('s1'), branch('s1')]);
  assert.deepEqual(bDe(auxAntes, 's1'), ['s1:3'], 'o último não é auxiliar ⇒ pergunta');
  // o diário é lido por nome de arquivo (uma sessão por vez): os arquivos da s2 antes dos da s1 não mudam o último início da s1
  const porArquivo = (evs: Evento[]) => [...evs.filter((e) => e.sessao === 's2'), ...evs.filter((e) => e.sessao === 's1')];
  const aux2 = expandir([inicio('s1'), inicio('s2'), inicioAux('s1', true), inicio('s2'), branch('s1')]);
  assert.deepEqual(bDe(porArquivo(aux2), 's1'), [], 'arquivos em outra ordem: o último início da s1 é auxiliar ⇒ cala');
  const aux3 = expandir([inicioAux('s1', true), inicioAux('s2', true), inicio('s1'), branch('s1')]);
  assert.deepEqual(bDe(porArquivo(aux3), 's1'), ['s1:3'], 'arquivos em outra ordem: o último início da s1 não é auxiliar ⇒ pergunta');
});

// ── GM-33 T30 r1 (emenda 18): a marca vale para a sessão em QUALQUER diário ─────────────────────────────────────────────────
// cada diário é uma lista; o `ts` decide entre diários (a mesma sessão pode ter início em main e outro na entrega).

const iniEm = (sessao: string, ts: string, auxiliar?: unknown): Evento => ({
  seq: 1, ts, autor: 'teste', sessao, agente: 'orquestrador', tipo: 'sessao.inicio',
  dados: auxiliar === undefined ? { origem: 'startup' } : { origem: 'startup', auxiliar }, hash_anterior: null,
});

test('auxiliar-entre-diarios-vale-o-mais-recente: o início de maior ts entre os diários decide, em qualquer ordem das listas', () => {
  const aux = [iniEm('s1', minuto(1), true)];
  const plena = [iniEm('s1', minuto(2))];
  assert.equal(sessaoAuxiliarEm([plena, aux], 's1'), false, 'o início mais recente (sem marca) está no outro diário');
  assert.equal(sessaoAuxiliarEm([aux, plena], 's1'), false, 'a ordem das listas não importa');
  const auxDepois = [iniEm('s1', minuto(3), true)];
  assert.equal(sessaoAuxiliarEm([plena, auxDepois], 's1'), true, 'o mais recente é auxiliar');
  assert.equal(sessaoAuxiliarEm([auxDepois, plena], 's1'), true);
  // dentro de um diário continua valendo o último
  assert.equal(sessaoAuxiliarEm([[iniEm('s1', minuto(1), true), iniEm('s1', minuto(2))], []], 's1'), false);
});

test('auxiliar-entre-diarios-outra-sessao-nao-cala: marca de outra sessão em outro diário não vale; sessão sem início, listas vazias ou tortas ⇒ false', () => {
  assert.equal(sessaoAuxiliarEm([[iniEm('s1', minuto(1))], [iniEm('s2', minuto(5), true)]], 's1'), false);
  assert.equal(sessaoAuxiliarEm([[iniEm('s2', minuto(5), true)]], 's1'), false);
  assert.equal(sessaoAuxiliarEm([], 's1'), false);
  assert.equal(sessaoAuxiliarEm([[], []], 's1'), false);
  assert.equal(sessaoAuxiliarEm(null as unknown as Evento[][], 's1'), false);
  for (const torta of ['true', 1, {}, [true], null]) assert.equal(sessaoAuxiliarEm([[iniEm('s1', minuto(1), torta)], []], 's1'), false, JSON.stringify(torta));
});

test('auxiliar-entre-diarios-empate: mesmo ts em dois diários só cala se TODOS os empatados são auxiliares', () => {
  const t = minuto(4);
  assert.equal(sessaoAuxiliarEm([[iniEm('s1', t, true)], [iniEm('s1', t)]], 's1'), false);
  assert.equal(sessaoAuxiliarEm([[iniEm('s1', t)], [iniEm('s1', t, true)]], 's1'), false);
  assert.equal(sessaoAuxiliarEm([[iniEm('s1', t, true)], [iniEm('s1', t, true)]], 's1'), true);
  // o empate é só no ts mais recente: um início anterior não entra
  assert.equal(sessaoAuxiliarEm([[iniEm('s1', t, true)], [iniEm('s1', minuto(1))]], 's1'), true);
});

test('auxiliar-no-contexto: com sessao e auxiliar booleano no ctx, o ctx decide; sem um dos dois vale o último início do próprio diário', () => {
  const plena = expandir([inicio('s1'), branch('s1')]);
  const marcada = expandir([inicioAux('s1', true), branch('s1')]);
  const b = (evs: Evento[], ctx: Record<string, unknown>) => perguntasAbertas(evs, trilha(), ctx).filter((p) => p.gatilho === 'b').map((p) => p.id);
  assert.deepEqual(b(plena, { sessao: 's1', auxiliar: true }), [], 'o ctx diz auxiliar (marca em outro diário): cala');
  assert.deepEqual(b(marcada, { sessao: 's1', auxiliar: false }), ['s1:2'], 'o ctx diz que o início mais recente não é auxiliar: pergunta, mesmo com a marca neste diário');
  assert.deepEqual(b(marcada, { sessao: 's1' }), [], 'sem o campo: a leitura de hoje, do próprio diário');
  assert.deepEqual(b(plena, { sessao: 's1' }), ['s1:2']);
  assert.deepEqual(b(plena, { auxiliar: true }), ['s1:2'], 'sem ctx.sessao o campo não vale (a sessão é a do último início deste diário)');
  for (const torto of ['true', 1, null, {}]) assert.deepEqual(b(plena, { sessao: 's1', auxiliar: torto }), ['s1:2'], `auxiliar torto ${JSON.stringify(torto)} é ignorado`);
});
