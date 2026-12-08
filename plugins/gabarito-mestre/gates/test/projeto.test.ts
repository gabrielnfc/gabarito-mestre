/**
 * Testes de `projeto.ts` (GM-15 T31, REQ-ENT-2 emenda 4, decisão do dono D-G3): núcleo PURO da visão de projeto (uma linha por PBI/entrega,
 * em todas as worktrees). O render e o CLI são da T32. Fixture sintética em `test/fixtures/projeto/` (LEIAME.md); nada do diário real.
 *
 * Mutações nomeadas (cada uma mata ao menos o teste indicado):
 *  M1  PBI sem plano entra com 0 % (pct 0, não null)                          ⇒ pbi-sem-plano-fora-da-conta
 *  M2  total do projeto não conta os PBIs fora da conta                        ⇒ pbi-sem-plano-fora-da-conta
 *  M3  card "Concluído" não faz o PBI feito                                    ⇒ projeto-n-pbis-feitas-total
 *  M4  task cortada/adiada fica no denominador                                 ⇒ projeto-n-pbis-feitas-total
 *  M5  card que não casa o idPadrao (PBI-EXEMPLO) vira linha                   ⇒ projeto-n-pbis-feitas-total
 *  M6  `entrega.encerrada` não faz o PBI feito                                 ⇒ pbi-concluido-por-card-ou-encerrada
 *  M7  só a árvore atual é lida (porcelana ignorada)                           ⇒ worktrees-varridas
 *  M8  vale o card da 1ª árvore, não o mais novo (atualizadoEm)                ⇒ card-mais-novo-vence
 *  M9  evento repetido em 2 árvores entra 2 vezes                              ⇒ diario-uniao-sem-repetir
 *  M10 worktree `prunable` vira árvore a ler                                   ⇒ worktrees-varridas
 *  M11 falha do `git worktree list` sem aviso (ou sem a árvore atual)          ⇒ git-worktree-falha-avisa
 *  M12 sem plano.json escreve "FASE n de 7"                                    ⇒ entrega-sem-plano-fase-nao-medida
 *  M13 agente sem `loop.mjs iniciar` fica "sem task"                           ⇒ agente-fora-do-loop
 *  M14 plano.json inválido cai no plano .md / conta 0                          ⇒ plano-json-invalido-interroga
 *  M15 a parte estimada (sem plano) soma na previsão medida                    ⇒ previsao-medida-e-estimada
 *  M16 "### Task" de nível errado (####) conta como task do plano .md          ⇒ plano-md-conta-tasks
 *  M17 as estimadas somem dos totais                                           ⇒ pbi-concluido-por-card-ou-encerrada
 *  M18 id numérico do diário ("1") não casa a "### Task 1:" do plano .md       ⇒ plano-md-casa-id-numerico
 *  M19 PBI feito sem plano entra na previsão estimada                          ⇒ feito-sem-plano-e-diario-ilegivel
 *  M20 diário ilegível some sem aviso                                          ⇒ feito-sem-plano-e-diario-ilegivel
 * Emenda 18 (aprovada, .claude-tmp/gm15r/emenda-t31b.md):
 *  M21 tasks de PBI concluído sem diário contam como integradas medidas         ⇒ concluido-sem-diario-e-estimado
 *  M22 Sombra sem task devolve null (exceção)                                  ⇒ sombra-sem-task-fora-do-loop
 *  M23 empate de atualizadoEm vence a outra árvore, não a atual                ⇒ card-mais-novo-vence
 *  M24 diário só da 1ª árvore (sem união)                                      ⇒ diario-uniao-sem-repetir
 * Emenda 19 (aprovada, D-G13, .claude-tmp/gm15r/emenda-t31c.md):
 *  M25 plano.json da 1ª árvore, sem olhar o commit                             ⇒ plano-vigente-e-o-de-commit-mais-recente
 *  M26 empate de commit vence a outra árvore                                   ⇒ plano-vigente-e-o-de-commit-mais-recente
 *  M27 árvore sem git perde para a de commit                                   ⇒ plano-vigente-e-o-de-commit-mais-recente
 *  M28 tasks estimadas dos PBIs sem plano entram no total do %                 ⇒ pbi-sem-plano-fora-do-pct
 *  M29 número estimado sem "~"                                                 ⇒ previsao-estima-pbi-sem-plano-com-til
 * Variantes a/b/c (M11, M12, M13, M14) e o roteiro: .claude-tmp/t31/mut.mjs (fora do repo).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AMOSTRA_MINIMA_PROJETO, branchesDe, cardDe, cardDesatualizado, colunasFl1, ehColunaFl1, ehFeito, ehTerminal, planoMdDoCard, projetarProjeto, padraoLegadoValido, planoLegadoDe, ROTULO_FASE_NAO_MEDIDA, ROTULO_FORA_DO_LOOP, rotuloAgente, rotuloFase, tasksDoPlanoMd, terminaisValidos, worktreesDe,
} from '../src/projeto.ts';
import type { ArvoreLida, EstadoProjeto, LinhaProjeto } from '../src/projeto.ts';
import type { Evento } from '../src/tipos.ts';
import { ritmoDasAnteriores } from '../src/painel.ts';
import { arvore as arvoreAdotado } from './painel-fixtures/adotado.mjs';

const FIX = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'projeto');
const AGORA = Date.parse('2026-11-10T15:00:00.000Z');
const OPC = { agoraMs: AGORA, fuso: 'America/Sao_Paulo' };

/** Borda de E/S só do teste (a da T32 vive no CLI): lê uma árvore da fixture no formato `ArvoreLida`. */
function lerArvore(nome: string): ArvoreLida {
  const raiz = join(FIX, nome);
  const cards = existsSync(join(raiz, 'cards'))
    ? readdirSync(join(raiz, 'cards')).sort().map((arquivo) => {
      const texto = readFileSync(join(raiz, 'cards', arquivo), 'utf8');
      const md = planoMdDoCard(texto);
      const planoMd = md !== null && existsSync(join(raiz, md)) ? readFileSync(join(raiz, md), 'utf8') : null;
      return { arquivo, texto, planoMd };
    })
    : [];
  const entregas = existsSync(join(raiz, 'entregas'))
    ? readdirSync(join(raiz, 'entregas')).sort().map((id) => {
      const dir = join(raiz, 'entregas', id);
      let plano: ArvoreLida['entregas'][number]['plano'] = null;
      if (existsSync(join(dir, 'plano.json'))) {
        try { plano = { ok: true, bruto: JSON.parse(readFileSync(join(dir, 'plano.json'), 'utf8')) }; } catch (e) { plano = { ok: false, motivo: `plano.json ilegível: ${(e as Error).message}` }; }
      }
      const eventos: Evento[] = [];
      for (const f of readdirSync(dir).filter((x) => x.startsWith('events.')).sort()) {
        for (const l of readFileSync(join(dir, f), 'utf8').split('\n')) if (l.trim() !== '') eventos.push(JSON.parse(l));
      }
      return { id, plano, eventos };
    })
    : [];
  return { caminho: `/FIX/${nome}`, cards, entregas };
}

const PORCELANA = readFileSync(join(FIX, 'worktrees.txt'), 'utf8');
/**
 * GM-21 DT11: a fixture tem 3 tasks integradas e a previsão do projeto agora pede `AMOSTRA_MINIMA_PROJETO` (5). Para as asserções da conta (a)/(b) seguirem sobre
 * a fixture sem mexer nela, a borda do teste soma 2 integradas de tasks FORA de qualquer plano (X1, X2) ao diário do PBI-4, esticando o fim para que o ritmo
 * continue 3200 s: (6600 + 3000 + 6400) ÷ 5 = 3200. Nenhuma linha muda (só as tasks do plano contam nelas).
 */
const comAmostra = (a: ArvoreLida): ArvoreLida => {
  const e = a.entregas.find((x) => x.id === 'PBI-4' && x.eventos !== null);
  if (e === undefined || e.eventos === null) return a;
  const ev = (seq: number, hms: string): Evento => ({ seq, ts: `2026-11-10T${hms}.000Z`, autor: 'a', sessao: 'amostra', agente: 'orquestrador', tipo: 'task.integrada', dados: { task: `X${seq - 9000}` }, hash_anterior: null }) as Evento;
  return { ...a, entregas: a.entregas.map((x) => (x === e ? { ...x, eventos: [...(x.eventos ?? []), ev(9001, '13:36:39'), ev(9002, '13:36:40')] } : x)) };
};
const ler = (caminhos: string[]): ArvoreLida[] => caminhos.map((c) => comAmostra(lerArvore(c.replace('/FIX/', ''))));
/** GM-23 REQ-PNL-2: a fixture tem o PBI-6 com `plano.json` ilegível, que agora avisa; os testes que conferem os OUTROS avisos tiram esse. */
const semPbi6 = (avisos: string[]): string[] => avisos.filter((a) => !a.startsWith('PBI-6: plano ilegível: plano.json ilegível'));
const linha = (e: EstadoProjeto, id: string): LinhaProjeto => {
  const l = e.linhas.find((x) => x.id === id);
  assert.ok(l, `linha ${id} ausente`);
  return l;
};
function projetoCompleto(extra: Record<string, unknown> = {}): EstadoProjeto {
  const wt = worktreesDe({ ok: true, saida: PORCELANA }, '/FIX/principal');
  return projetarProjeto(ler(wt.caminhos), { ...OPC, ...extra, avisos: wt.aviso === null ? [] : [wt.aviso] });
}

test('projeto-n-pbis-feitas-total: uma linha por PBI, feitos pelo card, cortada fora do denominador, modelo de card fora', () => {
  const e = projetoCompleto();
  assert.deepEqual(e.linhas.map((l) => l.id), ['PBI-1', 'PBI-2', 'PBI-3', 'PBI-4', 'PBI-5', 'PBI-6']);
  assert.equal(e.totais.pbis, 6);
  assert.equal(e.totais.feitos, 1);
  assert.equal(linha(e, 'PBI-1').feito, true);
  // PBI-4: plano .md de 4 tasks, T1 e T2 integradas, T3 cortada ⇒ 2 de 3
  assert.deepEqual(linha(e, 'PBI-4').tasks, { total: 3, integradas: 2, estimadas: 0, restantes: 1, fora: 1 });
  assert.equal(linha(e, 'PBI-4').pct, 67);
  assert.equal(linha(e, 'PBI-4').feito, false);
  // totais (GM-20 D-G42): PBI-1 (feito, plano .md, 3 estimadas) sai das duas pontas; sobram PBI-2 (1 de 3) + PBI-4 (2 de 3): 3 medidas de 6
  assert.equal(e.totais.tasks, 6);
  assert.equal(e.totais.integradas, 3);
  assert.equal(e.totais.estimadas, 0);
  assert.equal(e.totais.restantes, 3);
  assert.equal(e.totais.pct, 50);
  assert.equal(e.totais.pctComEstimadas, 50);
});

test('concluido-sem-diario-e-estimado: tasks de PBI concluído sem registro no diário são estimadas e sinalizadas, nunca integradas medidas', () => {
  const l = linha(projetoCompleto(), 'PBI-1');
  assert.deepEqual(l.tasks, { total: 3, integradas: 0, estimadas: 3, restantes: 0, fora: 0 });
  assert.equal(l.pct, 0);
  assert.equal(l.pctComEstimadas, 100);
  assert.equal(l.texto, 'feito (3 tasks estimadas)');
});

test('pbi-concluido-por-card-ou-encerrada: card "Concluído" OU `entrega.encerrada` sem reabertura depois; reaberta depois desfaz', () => {
  assert.equal(linha(projetoCompleto(), 'PBI-1').feito, true); // pelo card
  assert.equal(linha(projetoCompleto(), 'PBI-4').feito, false); // card "Em execução", sem encerrada
  const ev = (seq: number, hm: string, tipo: string, dados: Record<string, unknown>): Evento =>
    ({ seq, ts: `2026-11-10T${hm}:00.000Z`, autor: 'a', sessao: 's', agente: 'orquestrador', tipo, dados, hash_anterior: null }) as Evento;
  const plano = { ok: true as const, bruto: { entrega: 'GM-9', tasks: [{ id: 'T1', titulo: 'a', deps: [], arquivos: ['a.ts'] }, { id: 'T2', titulo: 'b', deps: [], arquivos: ['b.ts'] }] } };
  const base = [ev(1, '10', 'task.iniciada', { task: 'T1', papel: 'implementador' })];
  const encerrada = ev(2, '11', 'entrega.encerrada', { entrega: 'GM-9', pr: 1, via: 'gh', mergeado_em: '2026-11-10T11:00:00.000Z' });
  const arv = (eventos: Evento[]): ArvoreLida[] => [{ caminho: '/r', cards: [], entregas: [{ id: 'GM-9', plano, eventos }] }];
  const fechado = projetarProjeto(arv([...base, encerrada]), OPC);
  assert.equal(linha(fechado, 'GM-9').feito, true);
  assert.equal(fechado.totais.feitos, 1);
  assert.equal(fechado.totais.restantes, 0);
  assert.equal(fechado.totais.integradas, 0);
  assert.equal(fechado.totais.estimadas, 2);
  const reaberto = projetarProjeto(arv([...base, encerrada, ev(3, '12', 'entrega.reaberta', { entrega: 'GM-9', em: '2026-11-10T12:00:00.000Z' })]), OPC);
  assert.equal(linha(reaberto, 'GM-9').feito, false);
  assert.equal(reaberto.totais.restantes, 2);
});

test('pbi-sem-plano-fora-da-conta: "sem plano", nunca 0 %; o total diz quantos PBIs ficam fora', () => {
  const e = projetoCompleto();
  for (const id of ['PBI-3', 'PBI-5']) {
    const l = linha(e, id);
    assert.equal(l.semPlano, true);
    assert.equal(l.pct, null);
    assert.equal(l.tasks, null);
    assert.equal(l.texto, 'sem plano');
  }
  assert.equal(e.totais.foraDaConta, 3); // PBI-3, PBI-5 e PBI-6 (plano.json inválido)
  assert.equal(linha(e, 'PBI-2').semPlano, false);
});

test('plano-json-invalido-interroga: plano.json inválido mostra "?" com o motivo, nunca plano velho nem 0', () => {
  const l = linha(projetoCompleto(), 'PBI-6');
  assert.equal(l.pct, null);
  assert.equal(l.tasks, null);
  assert.equal(l.semPlano, true);
  assert.equal(l.texto, '? plano ilegível'); // GM-23 REQ-PNL-2 (S18): texto do render sem nome técnico (REQ-LNG-1); o motivo vai à parte
  assert.match(String(l.motivo), /plano\.json ilegível/);
  // inválido pelo contrato (JSON lido, plano recusado) também
  const r = projetarProjeto([{ caminho: '/r', cards: [{ arquivo: 'PBI-7.md', texto: '---\nid: "PBI-7"\nstatus: Backlog\n---\n# X\nPlano: `p.md`\n', planoMd: '### Task 1: a\n' }],
    entregas: [{ id: 'PBI-7', plano: { ok: true, bruto: { entrega: 'PBI-7', tasks: 'x' } }, eventos: [] }] }], OPC);
  assert.equal(linha(r, 'PBI-7').tasks, null, 'plano.json recusado não cai no plano .md');
  assert.equal(linha(r, 'PBI-7').texto, '? plano ilegível');
  assert.match(String(linha(r, 'PBI-7').motivo), /tasks/);
});

test('plano-md-conta-tasks: só "### Task N:" conta; card aponta o plano', () => {
  assert.deepEqual(tasksDoPlanoMd('# P\n### Task 1: a\n### Task 2: b\n#### Task 9: não\n ### Task 3: indentado não\n### Task 10: c\n'), ['T1', 'T2', 'T10']);
  assert.equal(planoMdDoCard('Plano: `docs/plans/x.md` (em main) · Ledger: `l.md`'), 'docs/plans/x.md');
  assert.equal(planoMdDoCard('Plano: a escrever · Ledger: `l.md`'), null);
  const c = cardDe('PBI-4.md', readFileSync(join(FIX, 'principal', 'cards', 'PBI-4.md'), 'utf8'));
  assert.deepEqual(c, { id: 'PBI-4', status: 'Em execução', titulo: 'Hoje', atualizadoEm: '2026-11-03', planoMd: 'planos/pbi-4.md', epic: null });
  assert.equal(cardDe('PBI-EXEMPLO.md', readFileSync(join(FIX, 'principal', 'cards', 'PBI-EXEMPLO.md'), 'utf8')), null);
});

test('worktrees-varridas: as 2 worktrees entram; card mais novo vence; evento repetido conta 1 vez; prunable fica fora', () => {
  const wt = worktreesDe({ ok: true, saida: PORCELANA }, '/FIX/principal');
  assert.deepEqual(wt.caminhos, ['/FIX/principal', '/FIX/wt-pbi-2']);
  assert.equal(wt.aviso, null);
  const e = projetoCompleto();
  // PBI-5 só existe na worktree; o plano.json do PBI-2 também
  assert.equal(linha(e, 'PBI-5').status, 'Backlog');
  assert.equal(linha(e, 'PBI-2').plano, 'json');
  assert.deepEqual(semPbi6(e.avisos), []);
  // a árvore atual vem primeiro mesmo fora da ordem do git
  assert.deepEqual(worktreesDe({ ok: true, saida: PORCELANA }, '/FIX/wt-pbi-2').caminhos, ['/FIX/wt-pbi-2', '/FIX/principal']);
});

test('card-mais-novo-vence: entre worktrees vale o atualizadoEm mais novo; empate ⇒ o da árvore atual', () => {
  assert.equal(linha(projetoCompleto(), 'PBI-2').status, 'Revisão e teste'); // 2026-11-05 na worktree > 2026-11-02 na atual
  const card = (status: string): { arquivo: string; texto: string; planoMd: null } =>
    ({ arquivo: 'PBI-7.md', texto: `---\nid: "PBI-7"\nstatus: ${status}\natualizadoEm: "2026-11-05"\n---\n# X\n`, planoMd: null });
  const r = projetarProjeto([{ caminho: '/atual', cards: [card('Em execução')], entregas: [] }, { caminho: '/outra', cards: [card('Backlog')], entregas: [] }], OPC);
  assert.equal(linha(r, 'PBI-7').status, 'Em execução');
});

test('diario-uniao-sem-repetir: diário = união das worktrees, evento repetido conta 1 vez', () => {
  // o diário do PBI-2 está nas 2 árvores: duplicado, a T1 integrada 2 vezes seria estado inválido
  const e = projetoCompleto();
  assert.deepEqual(linha(e, 'PBI-2').tasks, { total: 3, integradas: 1, estimadas: 0, restantes: 2, fora: 0 });
  assert.deepEqual(semPbi6(e.avisos), []);
  // eventos diferentes em árvores diferentes somam: T1 integrada numa, T2 noutra
  const ev = (sessao: string, seq: number, mm: string, tipo: string, dados: Record<string, unknown>): Evento =>
    ({ seq, ts: `2026-11-10T10:${mm}:00.000Z`, autor: 'a', sessao, agente: 'orquestrador', tipo, dados, hash_anterior: null }) as Evento;
  const ciclo = (s: string, t: string, m: number): Evento[] => [ev(s, 1, String(m).padStart(2, '0'), 'task.iniciada', { task: t, papel: 'implementador' }),
    ev(s, 2, String(m + 1).padStart(2, '0'), 'task.concluida', { task: t }), ev(s, 3, String(m + 2).padStart(2, '0'), 'review.veredito', { task: t, veredito: 'APROVADO', rodada: 1, blocker: 0, major: 0 }),
    ev(s, 4, String(m + 3).padStart(2, '0'), 'task.integrada', { task: t })];
  const plano = { ok: true as const, bruto: { entrega: 'GM-9', tasks: [{ id: 'T1', titulo: 'a', deps: [], arquivos: ['a.ts'] }, { id: 'T2', titulo: 'b', deps: [], arquivos: ['b.ts'] }] } };
  const r = projetarProjeto([{ caminho: '/a', cards: [], entregas: [{ id: 'GM-9', plano, eventos: ciclo('sa', 'T1', 0) }] },
    { caminho: '/b', cards: [], entregas: [{ id: 'GM-9', plano: null, eventos: [...ciclo('sa', 'T1', 0), ...ciclo('sb', 'T2', 10)] }] }], OPC);
  assert.deepEqual(linha(r, 'GM-9').tasks, { total: 2, integradas: 2, estimadas: 0, restantes: 0, fora: 0 });
});

test('git-worktree-falha-avisa: falha do git ⇒ só a árvore atual e um aviso', () => {
  const wt = worktreesDe({ ok: false, motivo: 'git saiu 128' }, '/FIX/principal');
  assert.deepEqual(wt.caminhos, ['/FIX/principal']);
  assert.ok(wt.aviso !== null);
  assert.match(wt.aviso, /git worktree list/);
  assert.match(wt.aviso, /git saiu 128/);
  assert.match(wt.aviso, /só a árvore atual/);
  const e = projetarProjeto(ler(wt.caminhos), { ...OPC, avisos: [wt.aviso] });
  assert.deepEqual(semPbi6(e.avisos), [wt.aviso]);
  assert.equal(e.linhas.some((l) => l.id === 'PBI-5'), false);
  assert.equal(linha(e, 'PBI-2').status, 'Em execução');
  // saída que não é porcelana (sem nenhuma linha `worktree`) também avisa
  const vazio = worktreesDe({ ok: true, saida: 'lixo\n' }, '/FIX/principal');
  assert.deepEqual(vazio.caminhos, ['/FIX/principal']);
  assert.ok(vazio.aviso !== null);
});

test('entrega-sem-plano-fase-nao-medida: sem plano.json a fase diz "fase não medida", nunca "FASE n de 7"', () => {
  assert.equal(ROTULO_FASE_NAO_MEDIDA, 'fase não medida');
  assert.equal(rotuloFase(false, 5), 'fase não medida');
  assert.equal(rotuloFase(false, null), 'fase não medida');
  assert.equal(rotuloFase(true, 5), 'FASE 5 de 7');
  assert.equal(rotuloFase(true, null), 'FASE ? de 7');
  const e = projetoCompleto();
  assert.equal(linha(e, 'PBI-4').fase, 'fase não medida'); // plano .md, sem plano.json
  assert.equal(linha(e, 'PBI-3').fase, 'fase não medida');
  assert.equal(linha(e, 'PBI-2').fase, null); // com plano.json, a fase é a da trilha (render)
});

test('agente-fora-do-loop: agente sem `loop.mjs iniciar` ⇒ "agente fora do loop", nunca "sem task"', () => {
  assert.equal(ROTULO_FORA_DO_LOOP, 'agente fora do loop');
  const estados = new Map([['T1', 'implementando' as const], ['T2', 'pendente' as const]]);
  assert.equal(rotuloAgente({ task: null, papelExibido: 'implementador' }, estados), 'agente fora do loop');
  assert.equal(rotuloAgente({ task: null, papelExibido: null }, estados), 'agente fora do loop');
  assert.equal(rotuloAgente({ task: 'T2', papelExibido: 'implementador' }, estados), 'agente fora do loop'); // casou a task, mas ninguém iniciou
  assert.equal(rotuloAgente({ task: 'T9', papelExibido: 'implementador' }, estados), 'agente fora do loop'); // task sem estado
  assert.equal(rotuloAgente({ task: 'T1', papelExibido: 'implementador' }, estados), 'T1');
});

test('sombra-sem-task-fora-do-loop: a Sombra sem task também é "agente fora do loop" (emenda 4 item 5, sem exceção)', () => {
  assert.equal(rotuloAgente({ task: null, papelExibido: 'sombra' }, new Map()), 'agente fora do loop');
});

test('previsao-medida-e-estimada: ritmo medido × restantes (a); sem plano entra só na estimada (b), sinalizada', () => {
  const p = projetoCompleto().totais.previsao;
  // ritmo: PBI-4 10:00→11:50 (2 integradas) + PBI-2 13:00→13:50 (1) + 2 da `comAmostra` = 16000 s ÷ 5 = 3200 s
  assert.equal(p.ritmoS, 3200);
  assert.ok(p.medida !== null);
  assert.equal(p.medida.restanteS, 3 * 3200);
  assert.equal(typeof p.medida.hora, 'string');
  assert.ok(p.estimada !== null);
  // 3 PBIs sem plano (não feitos) × mediana de 3 tasks por PBI com plano
  assert.equal(p.estimada.pbisSemPlano, 3);
  assert.equal(p.estimada.tasksPorPbi, 3);
  assert.equal(p.estimada.restanteS, 3 * 3200 + 3 * 3 * 3200);
  assert.equal(p.motivo, null);
});

test('previsao-sem-ritmo: sem task integrada no repo não há previsão (? com motivo), nunca palpite', () => {
  const r = projetarProjeto([{ caminho: '/r', cards: [{ arquivo: 'PBI-1.md', texto: '---\nid: "PBI-1"\nstatus: Backlog\n---\n# X\nPlano: a escrever\n', planoMd: null }], entregas: [] }], OPC);
  assert.equal(r.totais.previsao.ritmoS, null);
  assert.equal(r.totais.previsao.medida, null);
  assert.equal(r.totais.previsao.estimada, null);
  assert.match(String(r.totais.previsao.motivo), /ritmo/);
  assert.equal(r.totais.pct, null); // nenhum PBI na conta: "?" e não 0 %
});

test('plano-md-casa-id-numerico: no plano .md, a task "1" do diário é a "### Task 1:" (T1)', () => {
  const ev = (seq: number, mm: string, tipo: string, dados: Record<string, unknown>): Evento =>
    ({ seq, ts: `2026-11-10T10:${mm}:00.000Z`, autor: 'a', sessao: 's', agente: 'orquestrador', tipo, dados, hash_anterior: null }) as Evento;
  const eventos = [ev(1, '00', 'task.iniciada', { task: '1', papel: 'implementador' }), ev(2, '10', 'task.concluida', { task: '1' }),
    ev(3, '20', 'review.veredito', { task: '1', veredito: 'APROVADO', rodada: 1, blocker: 0, major: 0 }), ev(4, '30', 'task.integrada', { task: '1' })];
  const r = projetarProjeto([{ caminho: '/r', cards: [{ arquivo: 'PBI-8.md', texto: '---\nid: "PBI-8"\nstatus: Em execução\n---\n# X\nPlano: `p.md`\n', planoMd: '### Task 1: a\n### Task 2: b\n' }],
    entregas: [{ id: 'PBI-8', plano: null, eventos }] }], OPC);
  assert.deepEqual(linha(r, 'PBI-8').tasks, { total: 2, integradas: 1, estimadas: 0, restantes: 1, fora: 0 });
});

test('plano-md-formatos-aceitos: 2 níveis x separadores, espaço antes, id com letra, T<id>, anotação', () => {
  for (const h of ['##', '###']) {
    for (const sep of [':', ' :', '—', ' —', '–', ' –', ' - ']) {
      assert.deepEqual(tasksDoPlanoMd(`${h} Task 1${sep} a\n${h} Task 0b${sep} b\n`), ['T1', 'T0b'], `${h} Task N${JSON.stringify(sep)}`);
    }
    for (const sep of [':', ' —', '–', ' - ']) assert.deepEqual(tasksDoPlanoMd(`${h} T3${sep} a\n${h} T0b${sep} b\n`), ['T3', 'T0b'], `${h} T<id>${JSON.stringify(sep)}`);
  }
  assert.deepEqual(tasksDoPlanoMd('## Task 4 (x) — a\n## Task 5 _(y)_ — b\n### Task 6 *(z)* : c\n### Task 7 (w): d\n'), ['T4', 'T5', 'T6', 'T7']);
});

test('plano-md-nao-casa: cada caso de (b)', () => {
  const nao = ['# Task 1: a', '#### Task 1: a', '  ### Task 1: a', '## Tasks', '### Task Breakdown', '### Task 1.1: a', '### T1.1: a', '### Task 1 a', '### Task 1',
    '### Task 1 (x)', '### T', '### T: a', '## Task 1 depende da Task 2 — x', '## T1 depende — x', '## 3. Visão', '## 3.', '### T3 (x) — a', '### T3 _(x)_: a',
    '### Task 4 (x) (y) — a', '### Task 4 texto (x) — a', '### Task 1.1 — a', '###Task 1: a', '###  Task 1: a', '### Task 1  : a', '### task 1: a', '### t1: a', '### Task 1-: a'];
  for (const l of nao) assert.deepEqual(tasksDoPlanoMd(`${l}\n`), [], JSON.stringify(l));
  assert.deepEqual(tasksDoPlanoMd('#### Task 9: não\n'), []);
});

test('plano-md-bloco-cercado: ``` e ~~~; ~~~ não fecha ```', () => {
  assert.deepEqual(tasksDoPlanoMd('### Task 1: a\n```\n### Task 2: x\n```\n### Task 3: b\n'), ['T1', 'T3']);
  assert.deepEqual(tasksDoPlanoMd('### Task 1: a\n~~~\n### Task 2: x\n~~~\n### Task 3: b\n'), ['T1', 'T3']);
  assert.deepEqual(tasksDoPlanoMd('### Task 1: a\n```\n### Task 2: x\n~~~\n### Task 4: y\n```\n### Task 3: b\n'), ['T1', 'T3']);
  assert.deepEqual(tasksDoPlanoMd('### Task 1: a\n~~~\n### Task 2: x\n```\n### Task 4: y\n~~~\n### Task 3: b\n'), ['T1', 'T3']);
  assert.deepEqual(tasksDoPlanoMd('```md\n### Task 2: x\n```\n### Task 3: b\n'), ['T3']);
});

test('plano-md-id-repetido-conta-1: vale a 1ª; T<id> e Task <id> são o mesmo id', () => {
  assert.deepEqual(tasksDoPlanoMd('### Task 1: a\n### Task 2: b\n### Task 1: c\n## T2 — d\n'), ['T1', 'T2']);
});

test('plano-md-diario-casa-id-com-letra: diário com task "T0b" integra a linha', () => {
  const ev = (seq: number, mm: string, tipo: string, dados: Record<string, unknown>): Evento =>
    ({ seq, ts: `2026-11-10T10:${mm}:00.000Z`, autor: 'a', sessao: 's', agente: 'orquestrador', tipo, dados, hash_anterior: null }) as Evento;
  const eventos = [ev(1, '00', 'task.iniciada', { task: 'T0b', papel: 'implementador' }), ev(2, '10', 'task.concluida', { task: 'T0b' }),
    ev(3, '20', 'review.veredito', { task: 'T0b', veredito: 'APROVADO', rodada: 1, blocker: 0, major: 0 }), ev(4, '30', 'task.integrada', { task: 'T0b' })];
  const r = projetarProjeto([{ caminho: '/r', cards: [{ arquivo: 'PBI-8.md', texto: '---\nid: "PBI-8"\nstatus: Em execução\n---\n# X\nPlano: `p.md`\n', planoMd: '## Task 0b — a\n## Task 1 — b\n' }],
    entregas: [{ id: 'PBI-8', plano: null, eventos }] }], OPC);
  assert.deepEqual(linha(r, 'PBI-8').tasks, { total: 2, integradas: 1, estimadas: 0, restantes: 1, fora: 0 });
  // id do diário sem o T ("0b"), como o numérico "1", também casa (norm aceita a letra)
  const semT = eventos.map((e) => ({ ...e, dados: { ...(e.dados ?? {}), task: 'task' in (e.dados ?? {}) ? '0b' : undefined } }) as Evento);
  const r2 = projetarProjeto([{ caminho: '/r', cards: [{ arquivo: 'PBI-8.md', texto: '---\nid: "PBI-8"\nstatus: Em execução\n---\n# X\nPlano: `p.md`\n', planoMd: '## Task 0b — a\n## Task 1 — b\n' }],
    entregas: [{ id: 'PBI-8', plano: null, eventos: semT }] }], OPC);
  assert.equal(linha(r2, 'PBI-8').tasks?.integradas, 1);
});

test('feito-sem-plano-e-diario-ilegivel: PBI feito sem plano não entra na estimada; diário ilegível vira aviso', () => {
  const e = projetoCompleto();
  const arvores = ler(['/FIX/principal', '/FIX/wt-pbi-2']);
  arvores[0].cards.push({ arquivo: 'PBI-9.md', texto: '---\nid: "PBI-9"\nstatus: Concluído\n---\n# Antigo\nPlano: a escrever\n', planoMd: null });
  arvores[1].entregas.push({ id: 'PBI-3', plano: null, eventos: null });
  const r = projetarProjeto(arvores, OPC);
  assert.equal(linha(r, 'PBI-9').texto, 'feito, sem plano');
  assert.equal(r.totais.foraDaConta, e.totais.foraDaConta, 'GM-20 REQ-PCT-3: o feito sem plano (PBI-9) não entra em foraDaConta, só os abertos');
  assert.equal(r.totais.previsao.estimada?.pbisSemPlano, 3, 'o feito sem plano não é trabalho a estimar');
  assert.deepEqual(semPbi6(r.avisos), ['PBI-3: diário ilegível em /FIX/wt-pbi-2']);
});

test('plano-vigente-e-o-de-commit-mais-recente: entre worktrees vale o plano.json de commit mais recente; empate ou sem git ⇒ árvore atual', () => {
  const pl = (ids: string[]): { ok: true; bruto: unknown } => ({ ok: true, bruto: { entrega: 'GM-9', tasks: ids.map((id) => ({ id, titulo: id, deps: [], arquivos: [`${id}.ts`] })) } });
  const arv = (cAtual: number | null, cOutra: number | null): ArvoreLida[] => [
    { caminho: '/atual', cards: [], entregas: [{ id: 'GM-9', plano: pl(['T1']), planoCommitMs: cAtual, eventos: [] }] },
    { caminho: '/outra', cards: [], entregas: [{ id: 'GM-9', plano: pl(['T1', 'T2', 'T3']), planoCommitMs: cOutra, eventos: [] }] }];
  const total = (a: ArvoreLida[]): number | undefined => linha(projetarProjeto(a, OPC), 'GM-9').tasks?.total;
  assert.equal(total(arv(1000, 2000)), 3, 'commit mais recente na outra árvore vence');
  assert.equal(linha(projetarProjeto(arv(1000, 2000), OPC), 'GM-9').origem, '/outra');
  assert.equal(total(arv(3000, 2000)), 1);
  assert.equal(total(arv(2000, 2000)), 1, 'empate ⇒ árvore atual');
  assert.equal(total(arv(null, 2000)), 1, 'sem git ⇒ árvore atual');
  assert.equal(total(arv(1000, null)), 1, 'sem git ⇒ árvore atual');
});

test('pbi-sem-plano-fora-do-pct: as tasks estimadas dos PBIs sem plano não entram no % nem no total de tasks', () => {
  const e = projetoCompleto();
  assert.ok(e.totais.previsao.estimada !== null); // há estimativa (3 PBIs sem plano)…
  assert.equal(e.totais.tasks, 6); // …mas o % é só dos PBIs com plano (GM-20: o .md concluído de PBI-1 também sai)
  assert.equal(e.totais.restantes, 3);
  assert.equal(e.totais.pct, 50);
  assert.equal(e.totais.pctComEstimadas, 50);
});

test('previsao-estima-pbi-sem-plano-com-til: tasks estimadas = mediana × PBIs sem plano não concluídos; número com "~" e rotulado estimado', () => {
  const est = projetoCompleto().totais.previsao.estimada;
  assert.ok(est !== null);
  assert.equal(est.tasks, 9); // mediana 3 × 3 PBIs sem plano abertos
  assert.match(est.texto, /^~9 tasks estimadas/);
  assert.match(est.texto, /estimad/);
  assert.match(est.texto, new RegExp(`~${est.hora}`));
  assert.doesNotMatch(est.texto, /[`]|--|\/[a-z]|\bnode\b|\.(json|mjs|md)\b|[a-z]+_[a-z_]+|[a-z]+\.[a-z]+\b/); // REQ-LNG-1
});

// ---------- REQ-PRJ-2: status fora do quadro FL1 é opção (só com a chave ligada, D-G27) ----------

const LIGA = { opcoesComoContagem: true };
const cartao = (id: string, status: string | null, plano = 'a escrever'): { arquivo: string; texto: string; planoMd: string | null } =>
  ({ arquivo: `${id}.md`, texto: `---\nid: "${id}"\n${status === null ? '' : `status: ${status}\n`}---\n# Sintético ${id}\nPlano: ${plano}\n`, planoMd: null });
const soCards = (...cards: Array<ReturnType<typeof cartao>>): ArvoreLida[] => [{ caminho: '/r', cards, entregas: [] }];
const evTask = (seq: number, tipo: string, dados: Record<string, unknown>): Evento =>
  ({ seq, ts: `2026-11-10T10:0${seq}:00.000Z`, autor: 'a', sessao: 's', agente: 'orquestrador', tipo, dados, hash_anterior: null }) as Evento;

test('opcao-nao-vira-linha: chave ligada, status "Backlog" ⇒ 0 linhas, opcoes 1, fora de pbis/feitos/foraDaConta', () => {
  const e = projetarProjeto(soCards(cartao('PBI-1', 'Backlog')), { ...OPC, ...LIGA });
  assert.deepEqual(e.linhas, []);
  assert.equal(e.totais.opcoes, 1);
  assert.equal(e.totais.pbis, 0);
  assert.equal(e.totais.feitos, 0);
  assert.equal(e.totais.foraDaConta, 0);
  const duas = projetarProjeto(soCards(cartao('PBI-1', 'Backlog'), cartao('PBI-2', 'Ideia'), cartao('PBI-3', 'Em execução')), { ...OPC, ...LIGA });
  assert.deepEqual(duas.linhas.map((l) => l.id), ['PBI-3']);
  assert.equal(duas.totais.opcoes, 2);
  assert.equal(duas.totais.pbis, 1);
});

test('diario-ilegivel-nao-esconde-opcao: chave ligada, {plano:null, eventos:null} ⇒ o card segue linha, com aviso de diário ilegível', () => {
  const arv: ArvoreLida[] = [{ caminho: '/r', cards: [cartao('PBI-1', 'Backlog')], entregas: [{ id: 'PBI-1', plano: null, eventos: null }] }];
  const e = projetarProjeto(arv, { ...OPC, ...LIGA });
  assert.deepEqual(e.linhas.map((l) => l.id), ['PBI-1']);
  assert.equal(e.totais.opcoes, 0);
  assert.equal(e.totais.pbis, 1);
  assert.ok(e.avisos.some((a) => /PBI-1.*diário ilegível/.test(a)), JSON.stringify(e.avisos));
});

test('chave-desligada-backlog-e-linha: mesmo card, chave ausente ou false ⇒ 1 linha, opcoes 0', () => {
  for (const opc of [OPC, { ...OPC, opcoesComoContagem: false }]) {
    const e = projetarProjeto(soCards(cartao('PBI-1', 'Backlog')), opc);
    assert.deepEqual(e.linhas.map((l) => l.id), ['PBI-1']);
    assert.equal(e.linhas[0].status, 'Backlog');
    assert.equal(e.totais.opcoes, 0);
    assert.equal(e.totais.pbis, 1);
    assert.equal(e.totais.foraDaConta, 1);
  }
});

test('chave-so-true-liga: "true", 1, null, undefined, "" ⇒ desligada', () => {
  for (const v of ['true', 1, null, undefined, '', 'sim', {}, [true]]) {
    const e = projetarProjeto(soCards(cartao('PBI-1', 'Backlog')), { ...OPC, opcoesComoContagem: v as unknown as boolean });
    assert.equal(e.linhas.length, 1, JSON.stringify(v));
    assert.equal(e.totais.opcoes, 0, JSON.stringify(v));
  }
  assert.equal(projetarProjeto(soCards(cartao('PBI-1', 'Backlog')), { ...OPC, opcoesComoContagem: true }).totais.opcoes, 1);
});

test('opcao-fora-do-pct: a opção não entra em pbis, feitos, tasks nem %; os totais são os de quando o card não existe', () => {
  const comPlano = { arquivo: 'PBI-1.md', texto: '---\nid: "PBI-1"\nstatus: Em execução\n---\n# X\nPlano: `p.md`\n', planoMd: '### Task 1: a\n### Task 2: b\n' };
  const sem = projetarProjeto([{ caminho: '/r', cards: [comPlano], entregas: [{ id: 'PBI-1', plano: null, eventos: [evTask(1, 'task.iniciada', { task: '1', papel: 'implementador' })] }] }], { ...OPC, ...LIGA });
  const com = projetarProjeto([{ caminho: '/r', cards: [comPlano, cartao('PBI-2', 'Backlog', '`q.md`'), cartao('PBI-3', 'Concluído')], entregas: [{ id: 'PBI-1', plano: null, eventos: [evTask(1, 'task.iniciada', { task: '1', papel: 'implementador' })] }] }], { ...OPC, ...LIGA });
  assert.equal(com.totais.opcoes, 1);
  assert.equal(com.totais.pbis, sem.totais.pbis + 1); // só o PBI-3 "Concluído" (coluna) a mais
  assert.equal(com.totais.feitos, 1);
  assert.equal(com.totais.tasks, sem.totais.tasks);
  assert.equal(com.totais.integradas, sem.totais.integradas);
  assert.equal(com.totais.restantes, sem.totais.restantes);
  assert.equal(com.totais.pct, sem.totais.pct);
  assert.deepEqual(com.linhas.map((l) => l.id), ['PBI-1', 'PBI-3']);
});

test('status-da-config-vale: chave ligada, config Jira: "To Do" e "Done" são colunas; o padrão "Preparado" vira opção', () => {
  const cfg = { preparado: 'To Do', em_execucao: 'In Progress', concluido: 'Done' };
  const e = projetarProjeto(soCards(cartao('PBI-1', 'To Do'), cartao('PBI-2', ' in progress '), cartao('PBI-3', 'Done'), cartao('PBI-4', 'Pronto para liberar'), cartao('PBI-5', 'preparado')),
    { ...OPC, ...LIGA, statusFl1: cfg });
  assert.deepEqual(e.linhas.map((l) => l.id), ['PBI-1', 'PBI-2', 'PBI-3', 'PBI-5']); // a chave `preparado` também é coluna
  assert.equal(e.totais.opcoes, 1); // PBI-4 "Pronto para liberar": o nome padrão não vale com a config (nem a chave `pronto` está nela)
  assert.equal(linha(e, 'PBI-3').status, 'Done');
});

test('sem-config-usa-fluxo-md: sem fluxo.status.FL1 legível valem os 5 nomes e as 5 chaves; sem acento, caixa nem espaço nas pontas', () => {
  const ok = ['Preparado', 'Em execução', 'Revisão e teste', 'Pronto para liberar', 'Concluído', 'preparado', 'em_execucao', 'revisao', 'pronto', 'concluido', '  EM EXECUCAO ', 'concluído'];
  for (const cfg of [undefined, null, {}, 'x', [], { a: 1, b: null }, { a: '  ' }]) {
    const cards = ok.map((st, i) => cartao(`PBI-${i + 1}`, st));
    const e = projetarProjeto(soCards(...cards, cartao('PBI-90', 'Backlog')), { ...OPC, ...LIGA, statusFl1: cfg });
    assert.equal(e.linhas.length, ok.length, JSON.stringify(cfg));
    assert.equal(e.totais.opcoes, 1, JSON.stringify(cfg));
  }
  assert.equal(ehColunaFl1('Backlog'), false);
  assert.equal(ehColunaFl1('Concluído'), true);
  assert.equal(ehColunaFl1('Done', { concluido: 'Done' }), true);
  assert.equal(ehColunaFl1('Pronto para liberar', { concluido: 'Done' }), false);
  assert.equal(ehColunaFl1('Concluído', { concluido: 'Done' }), true); // a chave também é coluna
  assert.deepEqual([...colunasFl1({ concluido: 'Done', x: 3 })].sort(), ['concluido', 'done']);
});

test('opcao-com-diario-vira-linha: status de opção com plano.json OU evento de task vira linha (a medição vence o card); evento sem task não', () => {
  const plano = { ok: true as const, bruto: { entrega: 'PBI-1', tasks: [{ id: 'T1', titulo: 'a', deps: [], arquivos: ['a.ts'] }] } };
  const arv: ArvoreLida[] = [{ caminho: '/r', cards: [cartao('PBI-1', 'Backlog'), cartao('PBI-2', 'Backlog'), cartao('PBI-3', 'Backlog'), cartao('PBI-4', 'Backlog')], entregas: [
    { id: 'PBI-1', plano, eventos: [] },
    { id: 'PBI-2', plano: null, eventos: [evTask(1, 'task.iniciada', { task: 'T1', papel: 'implementador' })] },
    { id: 'PBI-3', plano: null, eventos: [evTask(1, 'entrega.iniciada', {})] },
  ] }];
  const e = projetarProjeto(arv, { ...OPC, ...LIGA });
  assert.deepEqual(e.linhas.map((l) => l.id), ['PBI-1', 'PBI-2']);
  assert.equal(e.totais.opcoes, 2); // PBI-3 (diário sem task) e PBI-4 (sem entrega)
  assert.equal(linha(e, 'PBI-1').plano, 'json');
  assert.equal(linha(e, 'PBI-1').status, 'Backlog');
});

test('card-sem-status-nunca-e-opcao: com a chave ligada e desligada o card sem status segue linha', () => {
  for (const opc of [OPC, { ...OPC, ...LIGA }]) {
    const e = projetarProjeto(soCards(cartao('PBI-1', null)), opc);
    assert.deepEqual(e.linhas.map((l) => l.id), ['PBI-1']);
    assert.equal(linha(e, 'PBI-1').status, null);
    assert.equal(e.totais.opcoes, 0);
    assert.equal(e.totais.pbis, 1);
  }
});

test('fixture-gm15-com-chave: chave ligada sobre a fixture da GM-15 ⇒ PBI-1, 2, 4 e 6 linhas; PBI-3 e PBI-5 opções; só o PBI-6 fora da conta e da estimada', () => {
  const e = projetoCompleto(LIGA);
  assert.deepEqual(e.linhas.map((l) => l.id), ['PBI-1', 'PBI-2', 'PBI-4', 'PBI-6']);
  assert.equal(e.totais.opcoes, 2);
  assert.equal(e.totais.pbis, 4);
  assert.equal(e.totais.foraDaConta, 1);
  assert.deepEqual(e.linhas.filter((l) => l.semPlano).map((l) => l.id), ['PBI-6']);
  assert.equal(e.totais.previsao.estimada?.pbisSemPlano, 1);
  // desligada: a fixture segue igual (regressão)
  const off = projetoCompleto();
  assert.equal(off.totais.opcoes, 0);
  assert.equal(off.linhas.length, 6);
  assert.equal(off.totais.previsao.estimada?.pbisSemPlano, 3);
});

test('opcao-fora-da-previsao-estimada: com a chave ligada a opção sem plano não entra na estimada; desligada vale a D-G13 literal', () => {
  const wt = worktreesDe({ ok: true, saida: PORCELANA }, '/FIX/principal');
  const comExtra = (): ArvoreLida[] => { const a = ler(wt.caminhos); a[0].cards.push(cartao('PBI-7', 'Backlog')); return a; };
  const base = projetoCompleto(LIGA).totais.previsao.estimada;
  assert.ok(base !== null);
  const ligada = projetarProjeto(comExtra(), { ...OPC, ...LIGA }).totais.previsao.estimada;
  assert.ok(ligada !== null);
  assert.equal(ligada.pbisSemPlano, 1);
  assert.equal(ligada.tasks, base.tasks);
  assert.equal(ligada.restanteS, base.restanteS);
  assert.equal(ligada.texto, base.texto);
  const desligada = projetarProjeto(comExtra(), OPC).totais.previsao.estimada;
  assert.ok(desligada !== null);
  assert.equal(desligada.pbisSemPlano, 4); // PBI-3, PBI-5, PBI-6 e o PBI-7 "Backlog"
  assert.ok(desligada.restanteS > ligada.restanteS);
});

// ---------- REQ-PRJ-3 (a, b, c, f): núcleo dos feitos e do Epic (T3) ----------

const FM = { tipo: 'frontmatter', nome: 'epic' };
const cardEpic = (id: string, status: string, epic: string | null, chave = 'epic'): { arquivo: string; texto: string; planoMd: string | null } =>
  ({ arquivo: `${id}.md`, texto: `---\nid: "${id}"\nstatus: ${status}\n${epic === null ? '' : `${chave}: ${epic}\n`}---\n# Sintético ${id}\nPlano: a escrever\n`, planoMd: null });
const comEpics = (cards: Array<ReturnType<typeof cartao>>, extra: Record<string, unknown> = {}): EstadoProjeto =>
  projetarProjeto(soCards(...cards), { ...OPC, vinculo: FM, ...extra } as Parameters<typeof projetarProjeto>[1]);
const idsDe = (e: EstadoProjeto): string[][] => e.grupos.map((g) => g.ids);

test('carde-epic: Card.epic lê a chave do frontmatter; sem chave é null; chave com dígito, hífen e _', () => {
  const t = (extra: string): string => `---\nid: "PBI-1"\nstatus: Backlog\n${extra}---\n# X\n`;
  assert.equal(cardDe('a.md', t('epic: "EPIC-2"\n'))?.epic, 'EPIC-2');
  assert.equal(cardDe('a.md', t(''))?.epic, null);
  assert.equal(cardDe('a.md', t('epic:\n'))?.epic, null);
  assert.equal(cardDe('a.md', t('epico_2-x: EPIC-9\n'), undefined, 'epico_2-x')?.epic, 'EPIC-9');
  assert.equal(cardDe('a.md', t('epic: EPIC-2\n'), undefined, 'outra')?.epic, null);
  assert.equal(cardDe('a.md', t('epic: EPIC-2\n'), undefined, null)?.epic, null);
});

test('agrupa-com-2-epics: abertos em 2 Epics ⇒ 2 grupos, ordem pelo menor ID aberto; LinhaProjeto.epic lido', () => {
  const e = comEpics([cardEpic('PBI-1', 'Em execução', 'EPIC-B'), cardEpic('PBI-2', 'Em execução', 'EPIC-A'), cardEpic('PBI-3', 'Backlog', 'EPIC-B')]);
  assert.deepEqual(e.grupos.map((g) => g.epic), ['EPIC-B', 'EPIC-A']);
  assert.deepEqual(idsDe(e), [['PBI-1', 'PBI-3'], ['PBI-2']]);
  assert.deepEqual(e.grupos.map((g) => g.abertos), [2, 1]);
  assert.deepEqual(e.linhas.map((l) => l.epic), ['EPIC-B', 'EPIC-A', 'EPIC-B']);
});

test('um-epic-nao-agrupa: 1 Epic, ou 1 Epic + feitos de outro Epic, ou só "sem Epic" ⇒ grupos vazio', () => {
  assert.deepEqual(comEpics([cardEpic('PBI-1', 'Em execução', 'EPIC-A'), cardEpic('PBI-2', 'Backlog', 'EPIC-A')]).grupos, []);
  assert.deepEqual(comEpics([cardEpic('PBI-1', 'Em execução', 'EPIC-A'), cardEpic('PBI-2', 'Concluído', 'EPIC-B')]).grupos, []);
  assert.deepEqual(comEpics([cardEpic('PBI-1', 'Em execução', null), cardEpic('PBI-2', 'Backlog', null)]).grupos, []);
  assert.deepEqual(comEpics([]).grupos, []);
  assert.equal(comEpics([cardEpic('PBI-1', 'Em execução', 'EPIC-A')]).linhas[0].epic, 'EPIC-A');
});

test('vinculo-mcp-nao-agrupa: vínculo MCP, ausente ou inválido ⇒ sem grupos e epic null, mesmo com a chave no card', () => {
  const cards = [cardEpic('PBI-1', 'Em execução', 'EPIC-A'), cardEpic('PBI-2', 'Em execução', 'EPIC-B')];
  for (const vinculo of [{ tipo: 'mcp', nome: 'epic' }, undefined, null, 'frontmatter', { nome: 'epic' }]) {
    const e = projetarProjeto(soCards(...cards), { ...OPC, vinculo } as Parameters<typeof projetarProjeto>[1]);
    assert.deepEqual(e.grupos, [], JSON.stringify(vinculo));
    assert.deepEqual(e.linhas.map((l) => l.epic), [null, null], JSON.stringify(vinculo));
  }
  assert.equal(comEpics(cards).grupos.length, 2);
});

test('epic-chave-da-config: `nome` do vínculo escolhe a chave; nome ausente ou inválido ⇒ "epic"; a chave "epic" some quando nome é outro', () => {
  const cards = [cardEpic('PBI-1', 'Em execução', 'E-1', 'pai'), cardEpic('PBI-2', 'Em execução', 'E-2', 'pai')];
  const e = comEpics(cards, { vinculo: { tipo: 'frontmatter', nome: 'pai' } });
  assert.deepEqual(e.grupos.map((g) => g.epic), ['E-1', 'E-2']);
  assert.deepEqual(comEpics(cards).grupos, []); // nome padrão "epic": os cards usam "pai"
  const pad = [cardEpic('PBI-1', 'Em execução', 'E-1'), cardEpic('PBI-2', 'Em execução', 'E-2')];
  for (const nome of [undefined, '', 7, '9x', 'a b']) {
    assert.equal(comEpics(pad, { vinculo: { tipo: 'frontmatter', nome } }).grupos.length, 2, String(nome));
  }
});

test('sem-epic-por-ultimo: o grupo "sem Epic" fica no fim, mesmo com o menor ID; títulos vêm de titulosEpic', () => {
  const e = comEpics([cardEpic('PBI-1', 'Em execução', null), cardEpic('PBI-2', 'Em execução', 'EPIC-1'), cardEpic('PBI-3', 'Backlog', 'EPIC-2')],
    { titulosEpic: { 'EPIC-1': 'Primeiro' } });
  assert.deepEqual(e.grupos.map((g) => g.epic), ['EPIC-1', 'EPIC-2', null]);
  assert.deepEqual(e.grupos.map((g) => g.titulo), ['Primeiro', null, null]);
  assert.deepEqual(idsDe(e), [['PBI-2'], ['PBI-3'], ['PBI-1']]);
});

test('feitos-contados-para-recolher: o núcleo mantém a linha do feito (feito true) e conta; feito fica fora dos grupos', () => {
  const e = comEpics([cardEpic('PBI-1', 'Concluído', 'EPIC-A'), cardEpic('PBI-2', 'Em execução', 'EPIC-A'), cardEpic('PBI-3', 'Concluído', null), cardEpic('PBI-4', 'Backlog', 'EPIC-B')]);
  assert.equal(e.totais.feitos, 2);
  assert.deepEqual(e.linhas.map((l) => [l.id, l.feito]), [['PBI-1', true], ['PBI-2', false], ['PBI-3', true], ['PBI-4', false]]);
  assert.deepEqual(idsDe(e), [['PBI-2'], ['PBI-4']]);
  assert.deepEqual(e.grupos.map((g) => g.abertos), [1, 1]);
  assert.equal(projetoCompleto().totais.feitos, 1);
});

test('feito-pela-config: config Jira "Done" e card "Concluído": os dois feitos, chave ausente; status aberto segue aberto', () => {
  const statusFl1 = { preparado: 'To Do', em_execucao: 'In Progress', concluido: 'Done' };
  const e = projetarProjeto(soCards(cartao('PBI-1', 'Done'), cartao('PBI-2', 'Concluído'), cartao('PBI-3', 'In Progress'), cartao('PBI-4', 'done '), cartao('PBI-5', null)), { ...OPC, statusFl1 });
  assert.deepEqual(e.linhas.map((l) => [l.id, l.feito]), [['PBI-1', true], ['PBI-2', true], ['PBI-3', false], ['PBI-4', true], ['PBI-5', false]]);
  assert.equal(e.totais.feitos, 3);
  assert.equal(e.totais.opcoes, 0);
  const sem = projetarProjeto(soCards(cartao('PBI-1', 'Done'), cartao('PBI-2', 'Concluído')), OPC);
  assert.deepEqual(sem.linhas.map((l) => l.feito), [false, true]); // sem config, só o fixo
});

test('ehfeito: concluido da config OU o fixo, sem acento nem caixa; nulo, vazio e config ilegível não são feito', () => {
  assert.equal(ehFeito('Done', { concluido: 'Done' }), true);
  assert.equal(ehFeito('DONE ', { concluido: 'done' }), true);
  assert.equal(ehFeito('Concluído', { concluido: 'Done' }), true);
  assert.equal(ehFeito('concluido', undefined), true);
  assert.equal(ehFeito('Concluído', null), true);
  assert.equal(ehFeito('Done', undefined), false);
  assert.equal(ehFeito('Done', { concluido: 7 }), false);
  assert.equal(ehFeito('Done', { concluido: '' }), false);
  assert.equal(ehFeito('', { concluido: '' }), false);
  assert.equal(ehFeito(null, { concluido: 'Done' }), false);
  assert.equal(ehFeito('In Progress', { concluido: 'Done' }), false);
  assert.equal(ehFeito('Done', ['Done']), false);
});

test('feito-por-encerrada-com-config: entrega.encerrada segue fazendo o PBI feito com statusFl1 presente', () => {
  const ev = (seq: number, tipo: string): Evento => evTask(seq, tipo, { entrega: 'PBI-1' });
  const e = projetarProjeto([{ caminho: '/r', cards: [cartao('PBI-1', 'In Progress')], entregas: [{ id: 'PBI-1', plano: null, eventos: [ev(1, 'entrega.encerrada')] }] }],
    { ...OPC, statusFl1: { concluido: 'Done' } });
  assert.equal(e.linhas[0].feito, true);
});

test('epic-e-feito-entre-arvores: vale o card mais novo (Epic e status); diário ilegível na secundária não desfaz o feito da principal', () => {
  const c = (id: string, status: string, epic: string, em: string): { arquivo: string; texto: string; planoMd: string | null } =>
    ({ arquivo: `${id}.md`, texto: `---\nid: "${id}"\nstatus: ${status}\nepic: ${epic}\natualizadoEm: "${em}"\n---\n# S\n`, planoMd: null });
  const e = projetarProjeto([
    { caminho: '/a', cards: [c('PBI-1', 'Em execução', 'EPIC-A', '2026-11-01'), c('PBI-2', 'Em execução', 'EPIC-A', '2026-11-01')], entregas: [] },
    { caminho: '/b', cards: [c('PBI-1', 'Em execução', 'EPIC-B', '2026-11-05')], entregas: [] },
  ], { ...OPC, vinculo: FM });
  assert.deepEqual(e.linhas.map((l) => l.epic), ['EPIC-B', 'EPIC-A']);
  assert.deepEqual(idsDe(e), [['PBI-1'], ['PBI-2']]);
  const enc: Evento = evTask(1, 'entrega.encerrada', { entrega: 'PBI-3' });
  const f = projetarProjeto([
    { caminho: '/a', cards: [cartao('PBI-3', 'Em execução')], entregas: [{ id: 'PBI-3', plano: null, eventos: [enc] }] },
    { caminho: '/b', cards: [], entregas: [{ id: 'PBI-3', plano: null, eventos: null }] },
  ], OPC);
  assert.equal(f.linhas[0].feito, true);
  assert.equal(f.totais.feitos, 1);
  assert.ok(f.avisos.some((a) => /PBI-3.*ilegível.*\/b/.test(a)));
});

// ───────────────────────────── GM-20 T1 (D-G42, DT1, DT2): % do projeto sem misturar denominadores. Fixture comum: painel-fixtures/adotado.mjs
// Mutações: MP1-a voltar a somar o .md concluído nos totais ⇒ tasks 11 em vez de 8 (pct-concluido-sem-plano-json-fora-das-duas-pontas);
//           MP3-a tirar `&& !feito` de foraDaConta ⇒ sem-plano-conta-so-abertos.

/** A fixture adotada MAIS um PBI concluído com `plano.json` (2 tasks) e sem registro no diário: o caminho das estimadas (spec REQ-PCT-1, 2º Dado). */
function adotadoComEstimadas(): ArvoreLida {
  const a = arvoreAdotado() as ArvoreLida;
  a.cards.push({ arquivo: 'PBI-11.md', texto: '---\nid: "PBI-11"\ntipo: US\nstatus: Concluído\natualizadoEm: "2026-11-06"\n---\n# Concluído com plano.json\n', planoMd: null });
  a.entregas.push({ id: 'PBI-11', plano: { ok: true, bruto: { entrega: 'PBI-11', tasks: [{ id: 'T1', deps: [], arquivos: [] }, { id: 'T2', deps: [], arquivos: [] }] } }, eventos: [] });
  return a;
}

test('pct-concluido-sem-plano-json-fora-das-duas-pontas: concluído com plano .md fica fora de tasks, integradas e estimadas; a linha dele segue igual', () => {
  const e = projetarProjeto([arvoreAdotado() as ArvoreLida], OPC);
  const t = e.totais;
  assert.equal(t.tasks, 8, 'PBI-5 (4) + PBI-7 (2) + PBI-8 (2); os 3 do .md concluído de PBI-2 saem');
  assert.equal(t.integradas, 6);
  assert.equal(t.estimadas, 0);
  assert.equal(t.restantes, 2);
  assert.equal(t.pct, 75);
  assert.equal(t.pctComEstimadas, 75);
  const l2 = e.linhas.find((l) => l.id === 'PBI-2') as LinhaProjeto;
  assert.equal(l2.texto, 'feito (3 tasks estimadas)');
  assert.equal(l2.plano, 'md');
  assert.deepEqual(l2.tasks, { total: 3, integradas: 0, estimadas: 3, restantes: 0, fora: 0 });
  // concluído com plano.json sem registro no diário continua estimado (o caminho de hoje)
  const c = projetarProjeto([adotadoComEstimadas()], OPC).totais;
  assert.equal(c.tasks, 10);
  assert.equal(c.integradas, 6);
  assert.equal(c.estimadas, 2);
  assert.equal(c.pct, 60);
  assert.equal(c.pctComEstimadas, 80);
  // PBI-7 (concluído, plano.json, diário completo) segue medido
  assert.deepEqual((e.linhas.find((l) => l.id === 'PBI-7') as LinhaProjeto).tasks, { total: 2, integradas: 2, estimadas: 0, restantes: 0, fora: 0 });
  // a previsão não muda com o .md concluído: restantes 2 (só as tasks abertas)
  assert.equal(t.restantes, e.linhas.reduce((n, l) => n + (l.feito ? 0 : (l.tasks?.restantes ?? 0)), 0));
});

test('sem-plano-conta-so-abertos: foraDaConta são os abertos sem plano; os feitos sem plano saem dela; os terminais (PBI-4, PBI-10) nem são linha (T2)', () => {
  const e = projetarProjeto([arvoreAdotado() as ArvoreLida], OPC);
  const semPlano = e.linhas.filter((l) => l.semPlano);
  assert.deepEqual(semPlano.filter((l) => l.feito).map((l) => l.id), ['PBI-1', 'PBI-3'], 'a fixture tem 2 feitos sem plano');
  assert.deepEqual(semPlano.filter((l) => !l.feito).map((l) => l.id), ['PBI-6'], 'PBI-9 é plano no formato anterior (GM-20 T3), não sem plano');
  assert.equal(e.totais.foraDaConta, 1);
  assert.equal(e.totais.feitos, 4);
  assert.equal(e.totais.pbis, 8);
});

// ───────────────────────────── GM-20 T2 (DT5, REQ-TER-1/2, M8, M9): status terminal fora das contas. Fixture comum: painel-fixtures/adotado.mjs
// Mutações: MT1-a tirar o `continue` ⇒ status-terminal-fora · MT1-b testar a opção antes do terminal ⇒ status-terminal-fora · MT1-c terminal vence a medição ⇒ status-terminal-fora
//           MT2-a mesclar a config com o padrão ⇒ status-terminal-config · MT2-b igualdade exata em vez do 1º termo ⇒ status-terminal-config · MT2-c prefixo sem fronteira ⇒ status-terminal-config

const TOT_SEM_TERMINAIS = (a: ArvoreLida, opc: Record<string, unknown> = {}) => projetarProjeto([a], { ...OPC, ...opc });
const semCards = (a: ArvoreLida, ids: string[]): ArvoreLida => ({ ...a, cards: a.cards.filter((c) => !ids.some((i) => c.arquivo === `${i}.md`)) });
const evT = (seq: number, tipo: string, dados: Record<string, unknown>) => ({ seq, sessao: 's', hash_anterior: null, ts: `2026-11-09T10:0${seq}:00.000Z`, autor: 'x', agente: 'orquestrador', tipo, dados });

test('status-terminal-fora: Superado e Cancelado saem de linhas, pbis, %, restantes e previsão, com a chave de opções ligada ou não', () => {
  for (const opcoesComoContagem of [false, true]) {
    const e = TOT_SEM_TERMINAIS(arvoreAdotado() as ArvoreLida, { opcoesComoContagem });
    assert.equal(e.totais.pbis, 8, `opcoes=${opcoesComoContagem}`);
    assert.equal(e.totais.terminais, 2, `opcoes=${opcoesComoContagem}`);
    assert.equal(e.totais.opcoes, 0, 'terminal nunca é "opção" (M9)');
    assert.deepEqual(e.linhas.filter((l) => l.id === 'PBI-4' || l.id === 'PBI-10'), []);
    // igual a um projeto em que os 2 cards nem existem: % , restantes, previsão e foraDaConta não mudam
    const sem = TOT_SEM_TERMINAIS(semCards(arvoreAdotado() as ArvoreLida, ['PBI-4', 'PBI-10']), { opcoesComoContagem });
    assert.deepEqual({ ...e.totais, terminais: 0 }, sem.totais);
    assert.deepEqual(e.linhas, sem.linhas);
  }
  // o card que sai do terminal volta às contas pela regra comum (aberto sem plano), e o diário não o põe nem o tira
  const a = arvoreAdotado() as ArvoreLida;
  a.cards = a.cards.map((c) => (c.arquivo === 'PBI-4.md' ? { ...c, texto: c.texto.replace('Superado — dividido em PBI-5 e PBI-6', 'Em execução') } : c));
  const volta = projetarProjeto([a], OPC);
  assert.equal(volta.totais.pbis, 9);
  assert.equal(volta.totais.terminais, 1);
  assert.equal(volta.linhas.find((l) => l.id === 'PBI-4')?.texto, 'sem plano');
  const b = arvoreAdotado() as ArvoreLida;
  b.entregas.push({ id: 'PBI-10', plano: null, eventos: [evT(1, 'entrega.encerrada', { entrega: 'PBI-10', pr: 10, via: 'head' }), evT(2, 'entrega.reaberta', { entrega: 'PBI-10' })] });
  assert.equal(projetarProjeto([b], OPC).totais.terminais, 2, 'entrega.encerrada/reaberta não tiram do terminal');
});

test('status-terminal-fora: terminal com plano.json ou evento de task segue linha e avisa; só avisa quando medido', () => {
  for (const medicao of ['plano', 'task'] as const) {
    const a = arvoreAdotado() as ArvoreLida;
    const ent = medicao === 'plano'
      ? { id: 'PBI-4', plano: { ok: true as const, bruto: { entrega: 'PBI-4', tasks: [{ id: 'T1', deps: [], arquivos: [] }] } }, eventos: [] }
      : { id: 'PBI-4', plano: null, eventos: [evT(1, 'task.iniciada', { task: 'T1', papel: 'implementador' })] };
    a.entregas.push(ent as ArvoreLida['entregas'][number]);
    for (const opcoesComoContagem of [false, true]) {
      const e = projetarProjeto([a], { ...OPC, opcoesComoContagem });
      assert.ok(e.linhas.some((l) => l.id === 'PBI-4'), `${medicao}: segue linha`);
      assert.equal(e.totais.terminais, 1, `${medicao}: só o PBI-10 fica de fora`);
      assert.equal(e.totais.pbis, 9);
      assert.deepEqual(e.avisos.filter((x) => /terminal/.test(x)), ['PBI-4: status terminal com trabalho medido']);
    }
  }
  const sem = projetarProjeto([arvoreAdotado() as ArvoreLida], OPC).avisos;
  assert.deepEqual(sem.filter((x) => /terminal/.test(x)), [], 'sem medição não avisa');
});

test('status-terminal-config: a lista da config SUBSTITUI o padrão; inválida cai no padrão; casa o 1º termo, sem acento, caixa nem espaços', () => {
  const a = arvoreAdotado() as ArvoreLida;
  const so = projetarProjeto([a], { ...OPC, terminais: ['Arquivado'] });
  assert.equal(so.totais.terminais, 0, 'Superado e Cancelado voltam a ser abertos');
  assert.equal(so.totais.pbis, 10);
  const cancel = projetarProjeto([a], { ...OPC, terminais: ['cancelado'] });
  assert.equal(cancel.totais.terminais, 1);
  assert.ok(cancel.linhas.some((l) => l.id === 'PBI-4') && !cancel.linhas.some((l) => l.id === 'PBI-10'));
  assert.equal(projetarProjeto([a], { ...OPC, terminais: [] }).totais.terminais, 0, 'lista vazia vale e não deixa nada terminal');
  for (const ruim of ['Superado', 7, null, { a: 1 }, [1], ['ok', ''], ['  ']]) {
    assert.equal(projetarProjeto([a], { ...OPC, terminais: ruim }).totais.terminais, 2, `inválida ${JSON.stringify(ruim)} ⇒ padrão`);
    assert.equal(terminaisValidos(ruim), null);
  }
  assert.deepEqual(terminaisValidos(['A', 'b']), ['A', 'b']);
  for (const s of ['Superado', 'Superado (ver PBI-5)', 'superado: x', ' SUPERADO ', 'Superado — dividido', 'Superado – x', 'Superado - x', 'Cancelado', 'Descartado', 'Descartádo']) assert.equal(ehTerminal(s), true, s);
  for (const s of ['Superadoria', 'Pré-superado', 'Em execução', 'Não superado', '', '   ', null, 'Superado—x']) assert.equal(ehTerminal(s), false, String(s));
  assert.equal(ehTerminal('Arquivado: obsoleto', ['arquivado']), true);
  assert.equal(ehTerminal('Superado', ['Arquivado']), false);
  assert.equal(ehTerminal('Superado', 'inválido'), true, 'config inválida ⇒ padrão');
});

// ───────────────────────────── GM-20 T3 (REQ-LEG-1/2/3, DT3, DT4): plano no formato anterior
// Mutações: ML1-a tirar o fallback do padrão (campo `planoLegado` ignorado) · ML1-b padrão antes do ponteiro · ML2-a marcar `semPlano` no .md sem task
//           ML2-b aceitar `## Task 1` sem separador (cai plano-md-nao-casa) · ML3-a aceitar `..` · ML3-b ligar o 1º do ambíguo (borda) · ML3-c `{PBI}` sem fronteira

const CARD_LEG = (id: string, status: string, plano = 'a escrever'): string => `---\nid: "${id}"\nstatus: ${status}\natualizadoEm: "2026-11-02"\n---\n# Legado\nPlano: ${plano}.\n`;

test('plano-legado-por-padrao: card sem ponteiro com planoLegado vira plano md; ponteiro vale mais; json vale mais', () => {
  const md = '# P\n\n### Task 1: a\n\n### Task 2: b\n';
  const outro = '### Task 1: x\n';
  const leg = { caminho: 'docs/plans/2026-11-02-PBI-3-x.md', texto: md };
  const sem = projetarProjeto([{ caminho: '/r', cards: [{ arquivo: 'PBI-3.md', texto: CARD_LEG('PBI-3', 'Concluído'), planoMd: null, planoLegado: leg }], entregas: [] }], OPC);
  assert.equal(linha(sem, 'PBI-3').plano, 'md');
  assert.equal(linha(sem, 'PBI-3').semPlano, false);
  assert.deepEqual(linha(sem, 'PBI-3').tasks, { total: 2, integradas: 0, estimadas: 2, restantes: 0, fora: 0 });
  // chave ausente: nada muda
  const nada = projetarProjeto([{ caminho: '/r', cards: [{ arquivo: 'PBI-3.md', texto: CARD_LEG('PBI-3', 'Concluído'), planoMd: null }], entregas: [] }], OPC);
  assert.equal(linha(nada, 'PBI-3').texto, 'feito, sem plano');
  // ponteiro vence o padrão
  const pont = projetarProjeto([{ caminho: '/r', cards: [{ arquivo: 'PBI-3.md', texto: CARD_LEG('PBI-3', 'Preparado', '`p.md`'), planoMd: outro, planoLegado: leg }], entregas: [] }], OPC);
  assert.equal(linha(pont, 'PBI-3').tasks?.total, 1);
  // ponteiro para arquivo ausente não cai no padrão
  const aus = projetarProjeto([{ caminho: '/r', cards: [{ arquivo: 'PBI-3.md', texto: CARD_LEG('PBI-3', 'Preparado', '`p.md`'), planoMd: null, planoLegado: leg }], entregas: [] }], OPC);
  assert.match(linha(aus, 'PBI-3').motivo ?? '', /não encontrado/);
  // plano.json vence os dois
  const js = projetarProjeto([{ caminho: '/r', cards: [{ arquivo: 'PBI-3.md', texto: CARD_LEG('PBI-3', 'Preparado'), planoMd: null, planoLegado: leg }],
    entregas: [{ id: 'PBI-3', plano: { ok: true, bruto: { entrega: 'PBI-3', tasks: [{ id: 'T1', deps: [], arquivos: [] }] } }, eventos: [] }] }], OPC);
  assert.equal(linha(js, 'PBI-3').plano, 'json');
});

test('plano-antigo-sem-task-rotulado: .md sem task contável diz "plano (formato anterior)", fora do % e da medida, dentro da estimada', () => {
  const r = projetarProjeto([arvoreAdotado() as ArvoreLida], OPC);
  const l = linha(r, 'PBI-9');
  assert.equal(l.texto, 'plano (formato anterior)');
  assert.equal(l.semPlano, false);
  assert.equal(l.tasks, null);
  assert.equal(l.plano, 'md');
  assert.equal(l.motivo, null);
  assert.equal(r.totais.tasks, 8, 'fora da conta do %');
  assert.equal(r.totais.foraDaConta, 1, 'só PBI-6');
  // aberto entra na estimada como hoje: PBI-6 + PBI-9
  assert.equal(r.totais.previsao.estimada?.pbisSemPlano, 2);
  // concluído com formato anterior
  const f = projetarProjeto([{ caminho: '/r', cards: [{ arquivo: 'PBI-3.md', texto: CARD_LEG('PBI-3', 'Concluído', '`p.md`'), planoMd: '## Task 1\n' }], entregas: [] }], OPC);
  assert.equal(linha(f, 'PBI-3').texto, 'feito, plano (formato anterior)');
  assert.equal(f.totais.foraDaConta, 0);
  // a regra (b) da GM-16 segue: "## Task 1" sem separador não conta task
  assert.deepEqual(tasksDoPlanoMd('## Task 1\n'), []);
});

test('plano-legado-padrao-seguro: pura, cada condição do padrão e do casamento', () => {
  const nomes = ['2026-11-02-PBI-1-a.md', '2026-11-02-PBI-10-b.md', 'x-PBI-2.md', 'x-PBI-2-y.md', 'notas.txt'];
  assert.deepEqual(planoLegadoDe(nomes, 'docs/p/*-{PBI}-*.md', 'PBI-1'), ['2026-11-02-PBI-1-a.md'], '{PBI} com fronteira de dígito');
  assert.deepEqual(planoLegadoDe(nomes, 'docs/p/*-{PBI}-*.md', 'PBI-10'), ['2026-11-02-PBI-10-b.md']);
  assert.deepEqual(planoLegadoDe(['PBI-1-a.md', 'PBI-10-b.md', 'PBI-1.md'], 'd/{PBI}*.md', 'PBI-1'), ['PBI-1-a.md', 'PBI-1.md'], 'sem literal depois do {PBI}, só o (?!\\d) separa PBI-1 de PBI-10');
  assert.deepEqual(planoLegadoDe(nomes, 'docs/p/*-{PBI}.md', 'PBI-2'), ['x-PBI-2.md'], 'fim do nome vale como não-dígito');
  assert.deepEqual(planoLegadoDe(nomes, 'docs/p/x-{PBI}*', 'PBI-2'), ['x-PBI-2.md', 'x-PBI-2-y.md'], 'o núcleo devolve todos; a borda decide o ambíguo');
  assert.deepEqual(planoLegadoDe(['a.b-PBI-1.md', 'aXb-PBI-1.md'], 'd/a.b-{PBI}.md', 'PBI-1'), ['a.b-PBI-1.md'], 'ponto literal');
  for (const ruim of ['../p/*-{PBI}.md', 'docs/../p/{PBI}.md', '/abs/{PBI}.md', 'docs/**/{PBI}.md', 'docs/*/{PBI}.md', 'docs/p/', '', 42, null, './{PBI}.md', 'docs//{PBI}.md', 'docs/p/**.md', 'docs/p/a**{PBI}.md']) {
    assert.equal(planoLegadoDe(nomes, ruim, 'PBI-1'), null, JSON.stringify(ruim));
    assert.equal(padraoLegadoValido(ruim), null, JSON.stringify(ruim));
  }
  assert.deepEqual(padraoLegadoValido('docs/superpowers/plans/*-{PBI}-*.md'), { dir: 'docs/superpowers/plans', nome: '*-{PBI}-*.md' });
  assert.deepEqual(padraoLegadoValido('{PBI}.md'), { dir: '', nome: '{PBI}.md' });
});

// ───────────────────────────── GM-20 T11 (REQ-CRD-1, D-G43, D-G46, M10): card desatualizado. O painel conta feito e avisa; nunca escreve no card.
// MUTAÇÕES: MC1-a tirar o aviso ⇒ card-desatualizado-conta-feito-e-avisa; MC1-b só `!ehFeito` (sem `encerrada`) ⇒ PBI-8 avisa ⇒ cai;
//           MC1-c ignorar `entrega.reaberta` ⇒ card-desatualizado-reaberta-nao-avisa; MC1-d (escrita no card) ⇒ card-desatualizado.test.mjs e herdar-nao-escreve-card.
const AVISO_PBI7 = 'PBI-7: card "Em execução" desatualizado (entrega encerrada)';

test('card-desatualizado-conta-feito-e-avisa: PBI-7 (card aberto + encerrada) é feito, leva o status e o aviso; PBI-8, card Concluído e sem card não avisam', () => {
  const e = projetarProjeto([arvoreAdotado() as ArvoreLida], OPC);
  const p7 = linha(e, 'PBI-7');
  assert.equal(p7.feito, true, 'M10: já contava feito');
  assert.equal(p7.cardDesatualizado, 'Em execução');
  assert.ok(e.avisos.includes(AVISO_PBI7), e.avisos.join('|'));
  const p8 = linha(e, 'PBI-8');
  assert.equal(p8.feito, false);
  assert.equal(p8.cardDesatualizado, null);
  assert.ok(e.avisos.every((a) => !a.startsWith('PBI-8')), e.avisos.join('|'));
  assert.equal(e.linhas.filter((l) => l.cardDesatualizado !== null).length, 1, 'só PBI-7 na fixture comum');
  assert.equal(e.avisos.filter((a) => /desatualizado/.test(a)).length, 1);
  // card já Concluído + encerrada: sem aviso; sem card (só diário) + encerrada: sem aviso
  const a = arvoreAdotado() as ArvoreLida;
  a.cards = a.cards.map((c) => (c.arquivo === 'PBI-7.md' ? { ...c, texto: c.texto.replace('status: Em execução', 'status: Concluído') } : c));
  const concl = projetarProjeto([a], OPC);
  assert.equal(linha(concl, 'PBI-7').cardDesatualizado, null);
  assert.ok(concl.avisos.every((x) => !/desatualizado/.test(x)), concl.avisos.join('|'));
  const b = arvoreAdotado() as ArvoreLida;
  b.cards = b.cards.filter((c) => c.arquivo !== 'PBI-7.md');
  const sem = projetarProjeto([b], OPC);
  assert.equal(linha(sem, 'PBI-7').feito, true);
  assert.equal(linha(sem, 'PBI-7').cardDesatualizado, null);
  assert.ok(sem.avisos.every((x) => !/desatualizado/.test(x)), sem.avisos.join('|'));
});

test('card-desatualizado-reaberta-nao-avisa: entrega.reaberta depois da encerrada ⇒ nem feito nem aviso', () => {
  const a = arvoreAdotado() as ArvoreLida;
  const ent = a.entregas.find((x) => x.id === 'PBI-7');
  assert.ok(ent !== undefined && ent.eventos !== null);
  const ult = ent.eventos[ent.eventos.length - 1];
  assert.equal(ult.tipo, 'entrega.encerrada', 'a fixture termina na encerrada');
  ent.eventos.push({ ...ult, seq: ult.seq + 1, ts: new Date(Date.parse(String(ult.ts)) + 60_000).toISOString(), tipo: 'entrega.reaberta', dados: { entrega: 'PBI-7' } } as Evento);
  const e = projetarProjeto([a], OPC);
  assert.equal(linha(e, 'PBI-7').feito, false);
  assert.equal(linha(e, 'PBI-7').cardDesatualizado, null);
  assert.ok(e.avisos.every((x) => !/desatualizado/.test(x)), e.avisos.join('|'));
});

test('card-desatualizado-regra: cada condição da função (card, encerrada, !ehFeito, reaberta) sozinha derruba o resultado', () => {
  const ev = (seq: number, tipo: string): Evento => ({ seq, ts: `2026-11-10T10:0${seq}:00.000Z`, autor: 'a', sessao: 's', agente: 'orquestrador', tipo, dados: {}, hash_anterior: null }) as Evento;
  const card = (status: string | null) => ({ id: 'X-1', status, titulo: null, atualizadoEm: null, planoMd: null, epic: null });
  const enc = [ev(1, 'entrega.encerrada')];
  assert.equal(cardDesatualizado(card('Em execução'), enc, undefined), true);
  assert.equal(cardDesatualizado(card(null), enc, undefined), true, 'card sem status também está aberto');
  assert.equal(cardDesatualizado(null, enc, undefined), false, 'sem card');
  assert.equal(cardDesatualizado(card('Em execução'), [], undefined), false, 'sem encerrada (só !ehFeito)');
  assert.equal(cardDesatualizado(card('Em execução'), [ev(1, 'ci.resultado')], undefined), false);
  assert.equal(cardDesatualizado(card('Concluído'), enc, undefined), false, 'já feito');
  assert.equal(cardDesatualizado(card('Done'), enc, { concluido: 'Done' }), false, 'feito pela config');
  assert.equal(cardDesatualizado(card('Done'), enc, undefined), true, 'sem a config, Done é aberto');
  assert.equal(cardDesatualizado(card('Em execução'), [...enc, ev(2, 'entrega.reaberta')], undefined), false, 'reaberta depois');
  assert.equal(cardDesatualizado(card('Em execução'), [...enc, ev(2, 'entrega.reaberta'), ev(3, 'entrega.encerrada')], undefined), true, 'encerrada de novo');
});

// ── GM-21 T7 (REQ-HER-3 DT10, REQ-PRV-1 DT11): herdado separado de medido; previsão do projeto pede amostra ───────────────────────────────────────────────
// Mutações: MH3-a herdada como integrada ⇒ projeto-conta-herdadas · MH3-b contar 2 vezes ⇒ herdada-e-integrada-conta-uma · MH3-c totais sem herdadas ⇒ totais-com-herdadas ·
// MH3-d estimadas sem descontar herdadas ⇒ feito-nao-estima-herdada · MP1-a piso 1 ⇒ previsao-projeto-pede-5 · MP1-b piso no fallback da entrega ⇒ fallback-entrega-igual.
const evh = (seq: number, min: number, tipo: string, dados: Record<string, unknown>): Evento =>
  ({ seq, ts: new Date(Date.parse('2026-11-10T10:00:00.000Z') + min * 60_000).toISOString(), autor: 'a', sessao: 's', agente: 'orquestrador', tipo, dados, hash_anterior: null }) as Evento;
/** ciclo completo de uma task até a integração (implementador, revisor, veredito, integrada), a partir do minuto `m`; 5 eventos, seq a partir de `seq`. */
const cicloH = (seq: number, m: number, task: string): Evento[] => [
  evh(seq, m, 'task.iniciada', { task, papel: 'implementador' }), evh(seq + 1, m + 1, 'task.concluida', { task }), evh(seq + 2, m + 2, 'task.iniciada', { task, papel: 'revisor' }),
  evh(seq + 3, m + 5, 'review.veredito', { task, veredito: 'APROVADO', rodada: 1, major: 0, blocker: 0 }), evh(seq + 4, m + 6, 'task.integrada', { task }),
];
const planoDe = (...ids: string[]) => ({ ok: true as const, bruto: { entrega: 'PBI-7', tasks: ids.map((id) => ({ id, titulo: id, deps: [], arquivos: [`${id}.ts`] })) } });
const herdadas = (ids: string[], seq0: number): Evento[] => ids.map((id, i) => evh(seq0 + i, 30 + i, 'task.herdada', { task: id, origem: { tipo: 'pr', ref: '10' } }));
const T1A11 = Array.from({ length: 11 }, (_, i) => `T${i + 1}`);
const arvPbi7 = (eventos: Evento[], ids = ['T12', 'T13'], extra: Evento[] = []): ArvoreLida[] =>
  [{ caminho: '/r', cards: [], entregas: [{ id: 'PBI-7', plano: planoDe(...ids), eventos: [...eventos, ...extra] }] }];
const ENCERRADA = evh(99, 120, 'entrega.encerrada', { entrega: 'PBI-7', pr: 1, via: 'gh', mergeado_em: '2026-11-10T12:00:00.000Z' });

test('projeto-conta-herdadas: T12 integrada, T13 aberta, T1 a T11 herdadas fora do plano ⇒ 13 / 92 % / "12 feitas: 11 herdadas, 1 medida"', () => {
  const l = linha(projetarProjeto(arvPbi7([...cicloH(1, 0, 'T12'), ...herdadas(T1A11, 6)]), OPC), 'PBI-7');
  assert.deepEqual(l.tasks, { total: 13, integradas: 1, herdadas: 11, estimadas: 0, restantes: 1, fora: 0 });
  assert.equal(l.pct, 92);
  assert.equal(l.pctComEstimadas, 92);
  assert.equal(l.texto, '92 % (12 feitas: 11 herdadas, 1 medida)');
  // plural de "medida" e singular de "herdada"
  const dois = linha(projetarProjeto(arvPbi7([...cicloH(1, 0, 'T12'), ...cicloH(6, 10, 'T13'), ...herdadas(['T1'], 11)], ['T12', 'T13', 'T14']), OPC), 'PBI-7');
  assert.equal(dois.texto, '75 % (3 feitas: 1 herdada, 2 medidas)');
});

test('totais-com-herdadas: os totais carregam herdadas; o % do topo conta as herdadas como feitas; restantes as desconta', () => {
  const t = projetarProjeto(arvPbi7([...cicloH(1, 0, 'T12'), ...herdadas(T1A11, 6)]), OPC).totais;
  assert.equal(t.tasks, 13);
  assert.equal(t.integradas, 1);
  assert.equal(t.herdadas, 11);
  assert.equal(t.estimadas, 0);
  assert.equal(t.restantes, 1);
  assert.equal(t.pct, 92);
  assert.equal(t.pctComEstimadas, 92);
});

test('feito-nao-estima-herdada: PBI feito com 11 herdadas estima só a T13, nunca 12; as herdadas seguem herdadas', () => {
  const e = projetarProjeto(arvPbi7([...cicloH(1, 0, 'T12'), ...herdadas(T1A11, 6), ENCERRADA]), OPC);
  const l = linha(e, 'PBI-7');
  assert.equal(l.feito, true);
  assert.deepEqual(l.tasks, { total: 13, integradas: 1, herdadas: 11, estimadas: 1, restantes: 0, fora: 0 });
  assert.equal(l.pct, 92);
  assert.equal(l.pctComEstimadas, 100);
  assert.equal(l.texto, 'feito (1 tasks estimadas)');
  assert.equal(e.totais.estimadas, 1);
  assert.equal(e.totais.herdadas, 11);
  assert.equal(e.totais.restantes, 0);
  assert.equal(e.totais.pctComEstimadas, 100);
});

test('herdada-e-integrada-conta-uma: a herdada de task do plano que o diário também integrou conta 1 vez, como medida', () => {
  const l = linha(projetarProjeto(arvPbi7([...cicloH(1, 0, 'T12'), ...herdadas(['T12', 'T1'], 6)]), OPC), 'PBI-7');
  assert.deepEqual(l.tasks, { total: 3, integradas: 1, herdadas: 1, estimadas: 0, restantes: 1, fora: 0 });
  assert.equal(l.texto, '67 % (2 feitas: 1 herdada, 1 medida)');
  // a herdada repetida (mesma task, 2 eventos) também conta 1 vez
  const rep = linha(projetarProjeto(arvPbi7([...herdadas(['T1', 'T1'], 1)]), OPC), 'PBI-7');
  assert.equal(rep.tasks?.herdadas, 1);
  assert.equal(rep.tasks?.total, 3);
});

test('projeto-sem-herdada-igual: sem task.herdada o estado é o de antes, byte a byte (nem a chave herdadas aparece)', () => {
  const e = projetarProjeto(arvPbi7([...cicloH(1, 0, 'T12')]), OPC);
  const l = linha(e, 'PBI-7');
  assert.equal(JSON.stringify(l.tasks), '{"total":2,"integradas":1,"estimadas":0,"restantes":1,"fora":0}');
  assert.equal(l.texto, '50 % (1 de 2)');
  assert.equal(l.pct, 50);
  assert.equal(JSON.stringify(Object.keys(e.totais)), '["pbis","opcoes","terminais","feitos","foraDaConta","tasks","integradas","estimadas","restantes","pct","pctComEstimadas","previsao"]');
});

test('ritmo-ignora-herdada: a herdada não tem duração; o ritmo e a previsão são os mesmos com ou sem ela', () => {
  const base = [...cicloH(1, 0, 'T12'), ...cicloH(6, 10, 'T13'), ...cicloH(11, 20, 'T14'), ...cicloH(16, 30, 'T15'), ...cicloH(21, 40, 'T16')];
  const ids = ['T12', 'T13', 'T14', 'T15', 'T16', 'T17'];
  const sem = projetarProjeto(arvPbi7(base, ids), OPC).totais.previsao;
  const com = projetarProjeto(arvPbi7(base, ids, herdadas(['T1', 'T2', 'T3'], 26)), OPC).totais.previsao;
  assert.equal(com.ritmoS, sem.ritmoS);
  assert.equal(com.ritmoS, (46 * 60) / 5);
  assert.equal(com.medida?.restanteS, sem.medida?.restanteS);
});

test('previsao-projeto-pede-5: com 1 a 4 tasks integradas no projeto a previsão não sai ("sem ritmo: N de 5 tasks medidas"); com 5, sai', () => {
  assert.equal(AMOSTRA_MINIMA_PROJETO, 5);
  const ids = ['T1', 'T2', 'T3', 'T4', 'T5', 'T6'];
  const com = (n: number): EstadoProjeto['totais']['previsao'] =>
    projetarProjeto(arvPbi7(ids.slice(0, n).flatMap((t, i) => cicloH(1 + 5 * i, 10 * i, t)), ids), OPC).totais.previsao;
  for (const n of [1, 2, 3, 4]) {
    const p = com(n);
    assert.equal(p.medida, null, `n=${n}`);
    assert.equal(p.estimada, null, `n=${n}`);
    assert.equal(p.motivo, `sem ritmo: ${n} de 5 tasks medidas`, `n=${n}`);
  }
  const cinco = com(5);
  assert.notEqual(cinco.medida, null);
  assert.equal(cinco.motivo, null);
});

test('previsao-projeto-amostra-e-a-do-ritmo: integrada sem task.iniciada ou sem ts válido não entra na amostra (o piso conta o que o ritmo usa)', () => {
  const ev = (seq: number, min: number, tipo: string, task: string, ts?: string): Evento =>
    ({ seq, ts: ts ?? new Date(Date.parse('2026-11-10T10:00:00Z') + min * 60000).toISOString(), autor: 'a', sessao: 's', agente: 'o', tipo, dados: { task }, hash_anterior: null }) as Evento;
  const plano = (id: string, ids: string[]) => ({ ok: true, bruto: { entrega: id, tasks: ids.map((t) => ({ id: t, titulo: t, deps: [], arquivos: [`${t}.ts`] })) } });
  const A = [ev(1, 0, 'task.iniciada', 'T1'), ev(2, 60, 'task.integrada', 'T1')];
  const B = ['T1', 'T2', 'T3', 'T4'].map((t, i) => ev(i + 1, 10 + i, 'task.integrada', t)); // sem task.iniciada: o ritmo ignora o diário
  const arv = [{ caminho: '/r', cards: [], entregas: [{ id: 'PBI-1', plano: plano('PBI-1', ['T1', 'T2']), eventos: A }, { id: 'PBI-2', plano: plano('PBI-2', ['T1', 'T2', 'T3', 'T4', 'T5']), eventos: B }] }] as unknown as ArvoreLida[];
  const p = projetarProjeto(arv, OPC).totais.previsao;
  assert.equal(p.medida, null);
  assert.equal(p.motivo, 'sem ritmo: 1 de 5 tasks medidas');
});

test('previsao-projeto-com-5-igual: com 5 integradas a previsão é a de hoje (ritmo × restantes)', () => {
  const ids = ['T1', 'T2', 'T3', 'T4', 'T5', 'T6'];
  const p = projetarProjeto(arvPbi7(ids.slice(0, 5).flatMap((t, i) => cicloH(1 + 5 * i, 10 * i, t)), ids), OPC).totais.previsao;
  // 1ª iniciada 10:00, última integrada 10:46 ⇒ 2760 s ÷ 5 tasks; 1 restante
  assert.equal(p.ritmoS, 552);
  assert.equal(p.medida?.restanteS, 552);
  assert.equal(typeof p.medida?.hora, 'string');
  assert.equal(p.estimada, null);
  assert.equal(p.motivo, null);
});

test('fallback-entrega-igual: o piso é só da visão de projeto; o ritmo do fallback da entrega segue valendo com 1 task integrada (M17)', () => {
  const um = [{ id: 'GM-1', eventos: [evh(1, 0, 'task.iniciada', { task: 'T1', papel: 'implementador' }), evh(2, 60, 'task.integrada', { task: 'T1' })] }];
  assert.equal(ritmoDasAnteriores(um, null), 3600);
  assert.equal(ritmoDasAnteriores(um, 'GM-1'), null);
});

// ── GM-23 T15 (REQ-PNL-2 a PNL-5; S18, S12, S13, S14): painel do projeto diz o motivo, avisa 0 % sem herdar, conta a herdada do plano .md, marca a Epic de outra worktree ──
// Mutações: MPN2-a rótulo único ⇒ linha-plano-nao-encontrado/ilegivel · MPN2-b aviso sem o caminho ⇒ linha-plano-nao-encontrado · MPN3-a aviso também na 1ª coluna ⇒ sem-aviso-primeira-coluna ·
// MPN3-b aviso com plano.json ⇒ sem-aviso-plano-json · MPN4-a somar as herdadas do plano ao total ⇒ herdada-do-plano-md-conta (total 27) · MPN4-b herdada do plano.json conta ⇒ herdada-plano-json-igual ·
// MPN5-a sem marca ⇒ pbi-so-em-branch-marcado · MPN5-b totais sem a parte à parte ⇒ totais-separam-outras-branches
const cardMd = (id: string, status: string, plano = 'p.md', epic = ''): { arquivo: string; texto: string } =>
  ({ arquivo: `${id}.md`, texto: `---\nid: "${id}"\nstatus: ${status}\natualizadoEm: "2026-11-05"\n${epic === '' ? '' : `epic: ${epic}\n`}---\n# ${id}\nPlano: \`${plano}\`\n` });
const MD13 = Array.from({ length: 13 }, (_, i) => `### Task ${i}: t${i}\n`).join('');
const arvMd = (status: string, md: string | null, eventos: Evento[] = [], plano = 'docs/x/plano.md'): ArvoreLida[] =>
  [{ caminho: '/r', cards: [{ ...cardMd('PBI-7', status, plano), planoMd: md }], entregas: eventos.length > 0 ? [{ id: 'PBI-7', plano: null, eventos }] : [] }];
const herdMd = (ids: string[], seq0 = 1): Evento[] => ids.map((id, i) => evh(seq0 + i, i, 'task.herdada', { task: id, origem: { tipo: 'pr', ref: '10' } }));

test('linha-plano-nao-encontrado: card com plano ausente ⇒ "? plano não encontrado", motivo igual, caminho no aviso', () => {
  const e = projetarProjeto(arvMd('Em execução', null), OPC);
  const l = linha(e, 'PBI-7');
  assert.equal(l.texto, '? plano não encontrado');
  assert.equal(l.motivo, 'plano docs/x/plano.md não encontrado');
  assert.deepEqual(e.avisos, ['PBI-7: plano docs/x/plano.md não encontrado']);
});

test('linha-plano-ilegivel: plano.json ilegível ou recusado ⇒ "? plano ilegível" e o aviso leva o motivo', () => {
  const e = projetarProjeto([{ caminho: '/r', cards: [], entregas: [{ id: 'PBI-7', plano: { ok: false, motivo: 'plano.json ilegível: x' }, eventos: [] }, { id: 'PBI-8', plano: { ok: true, bruto: { entrega: 'PBI-8', tasks: 'x' } }, eventos: [] }] }], OPC);
  for (const id of ['PBI-7', 'PBI-8']) {
    assert.equal(linha(e, id).texto, '? plano ilegível', id);
    assert.ok(e.avisos.some((a) => a === `${id}: plano ilegível: ${linha(e, id).motivo}`), e.avisos.join('|'));
  }
  assert.match(String(linha(e, 'PBI-8').motivo), /tasks/);
});

test('render-sem-nome-tecnico: os dois rótulos novos não casam o padrão da REQ-LNG-1 (nome de arquivo técnico)', () => {
  const a = projetarProjeto(arvMd('Em execução', null), OPC);
  const b = projetarProjeto([{ caminho: '/r', cards: [], entregas: [{ id: 'PBI-7', plano: { ok: false, motivo: 'plano.json ilegível: x' }, eventos: [] }] }], OPC);
  for (const t of [linha(a, 'PBI-7').texto, linha(b, 'PBI-7').texto]) assert.doesNotMatch(t, /\.(json|mjs|md)\b/);
  assert.notEqual(linha(a, 'PBI-7').texto, linha(b, 'PBI-7').texto);
});

test('motivo-no-estado-igual: o `motivo` técnico segue o mesmo nos 2 casos (regressão)', () => {
  const l = linha(projetarProjeto(arvMd('Em execução', null), OPC), 'PBI-7');
  assert.equal(l.motivo, 'plano docs/x/plano.md não encontrado');
  assert.equal(l.semPlano, true);
});

const AVISO0 = (st: string): string => `PBI-7: 0 % com status "${st}": tasks de antes do loop? herde com onboarding.mjs herdar --tasks --entrega PBI-7`;
test('aviso-pbi-md-zero-em-execucao: plano .md, 0 feitas, status de execução ou adiante ⇒ aviso com o comando', () => {
  for (const st of ['Em execução', 'Revisão e teste', 'Pronto para liberar']) assert.deepEqual(projetarProjeto(arvMd(st, MD13), OPC).avisos, [AVISO0(st)], st);
  // coluna renomeada na config: a 1ª do `fluxo.status.FL1` é a de entrada, as outras avisam
  const cfg = { a: 'Triagem', b: 'Fazendo', concluido: 'Fim' };
  assert.deepEqual(projetarProjeto(arvMd('Fazendo', MD13), { ...OPC, statusFl1: cfg }).avisos, [AVISO0('Fazendo')]);
});

test('sem-aviso-primeira-coluna: status de entrada (1ª coluna, padrão ou da config) e feito não avisam', () => {
  assert.deepEqual(projetarProjeto(arvMd('Preparado', MD13), OPC).avisos, []);
  assert.deepEqual(projetarProjeto(arvMd('Triagem', MD13), { ...OPC, statusFl1: { a: 'Triagem', b: 'Fazendo', concluido: 'Fim' } }).avisos, []);
  assert.deepEqual(projetarProjeto(arvMd('Concluído', MD13), OPC).avisos, []);
  assert.deepEqual(projetarProjeto(arvMd('Backlog', MD13), OPC).avisos, [], 'status fora do quadro FL1 não é execução');
});

test('sem-aviso-com-integrada: 1 integrada ou 1 herdada tira o aviso', () => {
  assert.deepEqual(projetarProjeto(arvMd('Em execução', MD13, cicloH(1, 0, 'T0')), OPC).avisos, []);
  assert.deepEqual(projetarProjeto(arvMd('Em execução', MD13, herdMd(['T0'])), OPC).avisos, []);
});

test('sem-aviso-plano-json: com plano.json (o loop mede) o 0 % em execução não avisa', () => {
  const arv: ArvoreLida[] = [{ caminho: '/r', cards: [{ ...cardMd('PBI-7', 'Em execução'), planoMd: MD13 }], entregas: [{ id: 'PBI-7', plano: planoDe('T1', 'T2'), eventos: [] }] }];
  assert.deepEqual(projetarProjeto(arv, OPC).avisos, []);
});

test('herdada-do-plano-md-conta: plano .md T0 a T12 e 14 herdadas T0 a T13 ⇒ 14 / 14 herdadas / 100 %, totais iguais', () => {
  const e = projetarProjeto(arvMd('Em execução', MD13, herdMd(Array.from({ length: 14 }, (_, i) => `T${i}`))), OPC);
  const l = linha(e, 'PBI-7');
  assert.deepEqual(l.tasks, { total: 14, integradas: 0, herdadas: 14, estimadas: 0, restantes: 0, fora: 0 });
  assert.equal(l.pct, 100);
  assert.equal(l.texto, '100 % (14 feitas: 14 herdadas, 0 medidas)');
  assert.equal(e.avisos.length, 0, 'com herdada não avisa');
});

test('totais-herdada-do-plano-md: os totais do topo contam cada task 1 vez (14), não 27', () => {
  const t = projetarProjeto(arvMd('Em execução', MD13, herdMd(Array.from({ length: 14 }, (_, i) => `T${i}`))), OPC).totais;
  assert.equal(t.tasks, 14);
  assert.equal(t.herdadas, 14);
  assert.equal(t.restantes, 0);
  assert.equal(t.pct, 100);
});

test('herdada-md-e-integrada-conta-uma: task do plano .md herdada e integrada conta 1 vez, como medida', () => {
  const l = linha(projetarProjeto(arvMd('Em execução', MD13, [...cicloH(1, 0, 'T0'), ...herdMd(['T0', 'T1'], 6)]), OPC), 'PBI-7');
  assert.deepEqual(l.tasks, { total: 13, integradas: 1, herdadas: 1, estimadas: 0, restantes: 11, fora: 0 });
});

test('herdada-plano-json-igual: no plano.json a herdada de task do plano continua de fora (o loop mede)', () => {
  const arv: ArvoreLida[] = [{ caminho: '/r', cards: [], entregas: [{ id: 'PBI-7', plano: planoDe('T1', 'T2'), eventos: herdMd(['T1']) }] }];
  assert.deepEqual(linha(projetarProjeto(arv, OPC), 'PBI-7').tasks, { total: 2, integradas: 0, estimadas: 0, restantes: 2, fora: 0 });
});

const wtArv = (branch: string | null, cards: ReturnType<typeof cardMd>[]): ArvoreLida =>
  ({ caminho: `/wt/${branch ?? 'x'}`, branch, cards: cards.map((c) => ({ ...c, planoMd: null })), entregas: [] });
const atual = (cards: ReturnType<typeof cardMd>[]): ArvoreLida => ({ caminho: '/r', branch: 'main', cards: cards.map((c) => ({ ...c, planoMd: null })), entregas: [] });
const VINC = { tipo: 'frontmatter', nome: 'epic' };

test('titulo-epic-de-outra-worktree: Epic só numa worktree de outra branch ganha título e "(só em <branch>)"; a árvore atual vence', () => {
  const abertos = [cardMd('PBI-1', 'Em execução', 'a.md', 'EPIC-8'), cardMd('PBI-2', 'Em execução', 'a.md', 'EPIC-9')];
  const e = projetarProjeto([atual(abertos), wtArv('feat/x', [])], { ...OPC, vinculo: VINC, titulosEpic: { 'EPIC-8': 'Oito', 'EPIC-9': 'Nove' }, epicSoEm: { 'EPIC-8': 'feat/x' } });
  assert.deepEqual(e.grupos.map((g) => [g.epic, g.titulo, g.soEm]), [['EPIC-8', 'Oito (só em feat/x)', 'feat/x'], ['EPIC-9', 'Nove', undefined]]);
});

test('pbi-so-em-branch-marcado: PBI cujo card só existe em worktree de outra branch leva a marca; na atual, não', () => {
  const so = cardMd('PBI-5', 'Em execução', 'a.md');
  const e = projetarProjeto([atual([cardMd('PBI-1', 'Em execução', 'a.md')]), wtArv('feat/x', [so])], OPC);
  assert.equal(linha(e, 'PBI-5').soEm, 'feat/x');
  assert.match(linha(e, 'PBI-5').texto, / \(só em feat\/x\)$/);
  assert.equal(linha(e, 'PBI-1').soEm, undefined);
  // o card também na atual: sem marca
  const ambas = projetarProjeto([atual([so]), wtArv('feat/x', [so])], OPC);
  assert.equal(linha(ambas, 'PBI-5').soEm, undefined);
  // branch desconhecida (HEAD solto) nunca marca
  assert.equal(linha(projetarProjeto([atual([]), wtArv(null, [so])], OPC), 'PBI-5').soEm, undefined);
});

test('so-em-exige-todas-as-copias-fora-da-atual: card numa branch E numa worktree de HEAD solto (sem a atual) não é "só em" (MPN5-r1: every ⇒ some)', () => {
  const so = cardMd('PBI-5', 'Em execução', 'a.md');
  const e = projetarProjeto([atual([]), wtArv('feat/x', [so]), wtArv(null, [so])], OPC);
  assert.equal(linha(e, 'PBI-5').soEm, undefined);
  assert.doesNotMatch(linha(e, 'PBI-5').texto, /só em/);
  assert.equal(e.totais.deOutrasBranches, undefined);
  // contrafactual: sem a cópia solta, a marca volta
  assert.equal(linha(projetarProjeto([atual([]), wtArv('feat/x', [so])], OPC), 'PBI-5').soEm, 'feat/x');
});

test('totais-separam-outras-branches: os totais mostram à parte "N de outras branches" (só quando há)', () => {
  const e = projetarProjeto([atual([cardMd('PBI-1', 'Em execução', 'a.md')]), wtArv('feat/x', [cardMd('PBI-5', 'Em execução', 'a.md'), cardMd('PBI-6', 'Em execução', 'a.md')])], OPC);
  assert.equal(e.totais.deOutrasBranches, 2);
  assert.equal(e.totais.pbis, 3);
  assert.equal('deOutrasBranches' in projetarProjeto([atual([cardMd('PBI-1', 'Em execução', 'a.md')])], OPC).totais, false);
});

test('titulos-epic-arvore-atual-igual: sem worktree externa o estado é o de antes (grupos sem marca, totais sem a chave)', () => {
  const e = projetarProjeto([atual([cardMd('PBI-1', 'Em execução', 'a.md', 'EPIC-8'), cardMd('PBI-2', 'Em execução', 'a.md')])], { ...OPC, vinculo: VINC, titulosEpic: { 'EPIC-8': 'Oito' } });
  assert.deepEqual(e.grupos, [{ epic: 'EPIC-8', titulo: 'Oito', abertos: 1, ids: ['PBI-1'] }, { epic: null, titulo: null, abertos: 1, ids: ['PBI-2'] }]);
});

test('branchesDe: lê `branch refs/heads/x` do porcelain; HEAD solto fica fora', () => {
  const m = branchesDe('worktree /a\nHEAD abc\nbranch refs/heads/main\n\nworktree /b\nHEAD def\ndetached\n\nworktree /c\nHEAD 123\nbranch refs/heads/wt/GM-23-T15\n');
  assert.deepEqual([...m], [['/a', 'main'], ['/c', 'wt/GM-23-T15']]);
});
