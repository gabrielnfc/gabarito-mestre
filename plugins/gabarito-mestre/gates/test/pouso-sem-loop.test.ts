/**
 * GM-28 T6 (REQ-POU-4, #189): o pouso da conversa SEM loop, a parte que decide. Sem mod: `podeLimparSemLoop` e `retomadaValida` são funções puras, e a ponte
 * (`codigoPonte`, node real, dist real) devolve os campos de `semLoop` quando o pedido `dir` os pede.
 * Cenas: tabela "Cenas da T6" do plano 2026-12-27-gm28-autonomia.md. Mutações T6a a T6f: test/mutacoes/gm28-t6.json.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { codigoPonte, podeLimparSemLoop, retomadaValida } from '../src/pouso.ts';
import type { EstadoSemLoop } from '../src/pouso.ts';
import { CONTEXTO_PADRAO, lerConfigContexto, lerContextoDeOrigin } from '../src/limite-contexto.ts';
import { lerConfigOrigin } from '../lib/config.mjs';

const GATES = join(dirname(fileURLToPath(import.meta.url)), '..');

// ---- a decisão pura ----
/** As 10 condições valendo: onboarding, chave, sem vaga recusada, sem PAUSAR, sem loop ativo, contexto no limite, 0 agentes, turno encerrado, sem comando em 2º plano, sem pergunta aberta. */
const BOM: EstadoSemLoop = {
  onboarding: true, chave: true, recusada: false, pausado: false, loopAtivo: false,
  percent: 60, x: 50, agentesVivos: 0, turnoEncerrado: true, comandoEmSegundoPlano: false, perguntaAberta: false,
};
const naoLimpa = (e: unknown) => {
  const r = podeLimparSemLoop(e);
  assert.equal(r.limpa, false, JSON.stringify(e));
  assert.ok(!r.limpa);
  assert.equal(typeof r.motivo, 'string');
  assert.match(r.diz, /^Não limpa: /);
  return r;
};

test('pode-limpar-tudo-certo: as 10 condições valendo ⇒ limpa; cada uma faltando, 1 por vez ⇒ não limpa, com o motivo dela', () => {
  assert.deepEqual(podeLimparSemLoop(BOM), { limpa: true });
  const falta: [string, Partial<EstadoSemLoop>, string][] = [
    ['onboarding', { onboarding: false }, 'sem_onboarding'],
    ['chave', { chave: false }, 'chave_desligada'],
    ['recusada', { recusada: true }, 'vaga_sem_posse'],
    ['pausado', { pausado: true }, 'pausado'],
    ['loopAtivo', { loopAtivo: true }, 'loop_ativo'],
    ['contexto', { percent: 49.9 }, 'contexto_abaixo'],
    ['agentes', { agentesVivos: 1 }, 'agente_vivo'],
    ['turno', { turnoEncerrado: false }, 'turno_aberto'],
    ['segundo plano', { comandoEmSegundoPlano: true }, 'comando_em_segundo_plano'],
    ['pergunta', { perguntaAberta: true }, 'pergunta_aberta'],
  ];
  assert.equal(falta.length, 10);
  const motivos = new Set<string>();
  for (const [nome, troca, motivo] of falta) {
    const r = naoLimpa({ ...BOM, ...troca });
    assert.equal(r.motivo, motivo, nome);
    motivos.add(r.motivo);
  }
  assert.equal(motivos.size, 10, 'cada condição tem o seu motivo');
  // todas faltando ao mesmo tempo: ainda não limpa (a 1ª que falta fala)
  assert.equal(podeLimparSemLoop({ ...BOM, ...Object.assign({}, ...falta.map((f) => f[1])) }).limpa, false);
});

test('pode-limpar-contexto-no-limite-exato: percent igual a x limpa (como o pouso de hoje: percent >= x); um centésimo abaixo não', () => {
  assert.equal(podeLimparSemLoop({ ...BOM, percent: 50, x: 50 }).limpa, true);
  assert.equal(podeLimparSemLoop({ ...BOM, percent: 49.99, x: 50 }).limpa, false);
  assert.equal(podeLimparSemLoop({ ...BOM, percent: 100, x: 50 }).limpa, true);
  assert.equal(podeLimparSemLoop({ ...BOM, percent: 30, x: 20 }).limpa, true, 'x é o limite em % da leitura, não o 50 fixo');
  assert.equal(podeLimparSemLoop({ ...BOM, percent: 30, x: 31 }).limpa, false);
});

test('pode-limpar-ordem: a vaga sem posse fala antes de qualquer campo ausente; o que sobra de espera diz o que espera', () => {
  // a ponte devolve só { recusada: true } para a cópia sem posse: o motivo é a posse, não "campo ausente"
  const r = podeLimparSemLoop({ recusada: true });
  assert.equal(r.limpa, false);
  assert.ok(!r.limpa);
  assert.equal(r.motivo, 'vaga_sem_posse');
  assert.match(r.diz, /vaga sem posse/);
});

test('ordem-contexto-antes-da-pausa: conversa curta com PAUSAR diz o contexto; acima do limite diz a pausa', () => {
  const curta = naoLimpa({ ...BOM, pausado: true, percent: 5, x: 50 });
  assert.equal(curta.motivo, 'contexto_abaixo');
  assert.equal(naoLimpa({ ...BOM, pausado: true, percent: 50, x: 50 }).motivo, 'pausado');
  // contexto também vem antes de agente vivo e de turno aberto
  assert.equal(naoLimpa({ ...BOM, agentesVivos: 2, turnoEncerrado: false, percent: 5 }).motivo, 'contexto_abaixo');
  // agente vivo vem antes de turno aberto; pausa antes de agente vivo
  assert.equal(naoLimpa({ ...BOM, agentesVivos: 2, turnoEncerrado: false }).motivo, 'agente_vivo');
  assert.equal(naoLimpa({ ...BOM, pausado: true, agentesVivos: 2 }).motivo, 'pausado');
  // a chave e o onboarding vêm antes do contexto
  assert.equal(naoLimpa({ ...BOM, chave: false, percent: 5 }).motivo, 'chave_desligada');
  assert.equal(naoLimpa({ ...BOM, onboarding: false, chave: false }).motivo, 'sem_onboarding');
});

test('loop-ativo-logo-depois-da-vaga: com plano.json a ponte não traz semLoop; os campos que faltam não escondem "loop ativo"', () => {
  assert.equal(naoLimpa({ loopAtivo: true }).diz, 'Não limpa: loop ativo');
  assert.equal(naoLimpa({ loopAtivo: true, recusada: false }).motivo, 'loop_ativo');
  assert.equal(naoLimpa({ ...BOM, loopAtivo: true, onboarding: false, chave: false, pausado: true, percent: 1 }).motivo, 'loop_ativo');
  // a vaga sem posse segue antes de tudo; sem o campo loopAtivo o que falta é ele
  assert.equal(naoLimpa({ recusada: true, loopAtivo: true }).motivo, 'vaga_sem_posse');
  assert.equal(naoLimpa({ recusada: false }).diz, 'Não limpa: sem o sinal loopAtivo');
  // loop não ativo e sem o campo recusada: a falta dela é dita
  assert.equal(naoLimpa({ loopAtivo: false }).diz, 'Não limpa: sem o sinal recusada');
  assert.equal(naoLimpa({ loopAtivo: false, recusada: 'x' }).motivo, 'campo_ausente');
});

test('chave-desligada-diz-como-ligar: o texto fala de origin/HEAD ausente e do comando que a cria', () => {
  const r = naoLimpa({ ...BOM, chave: false });
  assert.match(r.diz, /não está ligada em origin\/HEAD/);
  assert.match(r.diz, /git remote set-head origin -a/);
  assert.doesNotMatch(r.diz, /desligada/);
});

test('avisa-so-falta-o-sinal-do-mod: sem os 2 sinais do mod nunca limpa, mas diz que só eles faltam; tudo o mais faltando, ou sinal true, não avisa', () => {
  const sem = (...campos: string[]) => { const e: Record<string, unknown> = { ...BOM }; for (const c of campos) delete e[c]; return e; };
  let r = naoLimpa(sem('comandoEmSegundoPlano'));
  assert.equal(r.motivo, 'campo_ausente');
  assert.equal(r.avisa, true);
  assert.deepEqual(r.ausentes, ['comandoEmSegundoPlano']);
  r = naoLimpa(sem('perguntaAberta'));
  assert.equal(r.avisa, true);
  assert.deepEqual(r.ausentes, ['perguntaAberta']);
  r = naoLimpa(sem('comandoEmSegundoPlano', 'perguntaAberta'));
  assert.equal(r.avisa, true);
  assert.deepEqual(r.ausentes, ['comandoEmSegundoPlano', 'perguntaAberta']);
  assert.equal(r.diz, 'Não limpa: sem os sinais comandoEmSegundoPlano e perguntaAberta');
  // fora da forma conta como ausente
  for (const ruim of [null, 'false', 0, {}]) assert.deepEqual(naoLimpa({ ...BOM, comandoEmSegundoPlano: ruim, perguntaAberta: ruim }).ausentes, ['comandoEmSegundoPlano', 'perguntaAberta']);
  // um sinal true é recusa de verdade, com o outro ausente ou não
  r = naoLimpa({ ...sem('perguntaAberta'), comandoEmSegundoPlano: true });
  assert.equal(r.motivo, 'comando_em_segundo_plano');
  assert.equal(r.avisa, false);
  assert.deepEqual(r.ausentes, []);
  r = naoLimpa({ ...sem('comandoEmSegundoPlano'), perguntaAberta: true });
  assert.equal(r.motivo, 'pergunta_aberta');
  assert.equal(r.avisa, false);
  // cada uma das outras condições faltando, com os 2 sinais ausentes: não avisa
  const falta: Partial<EstadoSemLoop>[] = [
    { onboarding: false }, { chave: false }, { recusada: true }, { pausado: true }, { loopAtivo: true },
    { percent: 49 }, { agentesVivos: 1 }, { turnoEncerrado: false },
  ];
  for (const troca of falta) {
    const e = { ...sem('comandoEmSegundoPlano', 'perguntaAberta'), ...troca };
    const x = naoLimpa(e);
    assert.equal(x.avisa, false, JSON.stringify(troca));
    assert.deepEqual(x.ausentes, [], JSON.stringify(troca));
    assert.notEqual(x.motivo, 'campo_ausente', JSON.stringify(troca));
  }
  // e cada uma delas ausente (não só falsa), com os 2 sinais ausentes: não avisa
  for (const campo of ['onboarding', 'chave', 'recusada', 'pausado', 'loopAtivo', 'percent', 'x', 'agentesVivos', 'turnoEncerrado']) {
    const x = naoLimpa(sem('comandoEmSegundoPlano', 'perguntaAberta', campo));
    assert.equal(x.avisa, false, campo);
    assert.deepEqual(x.ausentes, [], campo);
  }
  // toda recusa comum traz avisa false e ausentes vazio; o limpa não leva os campos
  assert.deepEqual(podeLimparSemLoop(BOM), { limpa: true });
  for (const troca of [{ comandoEmSegundoPlano: true }, { perguntaAberta: true }, ...falta]) {
    const x = naoLimpa({ ...BOM, ...troca });
    assert.equal(x.avisa, false);
    assert.deepEqual(x.ausentes, []);
  }
});

test('espera-diz-o-que-espera: 1 agente vivo; turno aberto; abaixo do limite (cena 6)', () => {
  let r = naoLimpa({ ...BOM, agentesVivos: 1 });
  assert.equal(r.motivo, 'agente_vivo');
  assert.match(r.diz, /1 agente vivo/);
  r = naoLimpa({ ...BOM, agentesVivos: 3 });
  assert.match(r.diz, /3 agentes vivos/);
  r = naoLimpa({ ...BOM, turnoEncerrado: false });
  assert.equal(r.motivo, 'turno_aberto');
  assert.match(r.diz, /turno/);
  r = naoLimpa({ ...BOM, percent: 40, x: 50 });
  assert.equal(r.motivo, 'contexto_abaixo');
  assert.match(r.diz, /40 %/);
  assert.match(r.diz, /50 %/);
  // a fração aparece: 49,5 % não vira "50 %" (parece já no limite)
  assert.match(naoLimpa({ ...BOM, percent: 49.5, x: 50 }).diz, /49,5 %/);
});

test('comando-em-segundo-plano-e-pergunta-aberta-nao-limpam (cena 7)', () => {
  let r = naoLimpa({ ...BOM, comandoEmSegundoPlano: true });
  assert.equal(r.motivo, 'comando_em_segundo_plano');
  assert.match(r.diz, /segundo plano/);
  r = naoLimpa({ ...BOM, perguntaAberta: true });
  assert.equal(r.motivo, 'pergunta_aberta');
  assert.match(r.diz, /pergunta/);
});

test('campo-ausente-nao-limpa: sem o campo de comando em segundo plano ou de pergunta aberta ⇒ não limpa; e todo campo, um a um', () => {
  for (const campo of ['comandoEmSegundoPlano', 'perguntaAberta'] as const) {
    const sem: Record<string, unknown> = { ...BOM };
    delete sem[campo];
    const r = naoLimpa(sem);
    assert.equal(r.motivo, 'campo_ausente', campo);
    assert.ok(r.diz.includes(campo), `o aviso cita o campo ${campo}: ${r.diz}`);
    // valor fora da forma conta como ausente
    for (const ruim of [null, undefined, 'false', 0, 1, {}]) assert.equal(podeLimparSemLoop({ ...BOM, [campo]: ruim }).limpa, false, `${campo}=${String(ruim)}`);
  }
  for (const campo of Object.keys(BOM) as (keyof EstadoSemLoop)[]) {
    const sem: Record<string, unknown> = { ...BOM };
    delete sem[campo];
    const r = naoLimpa(sem);
    assert.equal(r.motivo, 'campo_ausente', `sem ${campo}`);
    assert.ok(r.diz.includes(`sinal ${campo}`), `o aviso cita o campo ${campo}: ${r.diz}`);
  }
  // número onde devia vir booleano e booleano onde devia vir número também não limpam
  assert.equal(podeLimparSemLoop({ ...BOM, onboarding: 1 }).limpa, false);
  assert.equal(podeLimparSemLoop({ ...BOM, agentesVivos: false }).limpa, false);
  assert.equal(naoLimpa({ ...BOM, agentesVivos: -1 }).motivo, 'campo_ausente');
  assert.equal(naoLimpa({ ...BOM, agentesVivos: 0.5 }).motivo, 'campo_ausente', 'meio agente não é contagem');
  assert.equal(naoLimpa({ ...BOM, agentesVivos: Number.NaN }).motivo, 'campo_ausente');
  assert.equal(naoLimpa({ ...BOM, percent: Number.POSITIVE_INFINITY }).motivo, 'campo_ausente', 'leitura infinita não é leitura');
  assert.equal(naoLimpa({ ...BOM, x: Number.NEGATIVE_INFINITY }).motivo, 'campo_ausente', 'limite infinito não é limite');
  assert.equal(naoLimpa({ ...BOM, percent: '60' }).motivo, 'campo_ausente', 'número em texto não é número');
  assert.equal(naoLimpa({ ...BOM, x: '50' }).motivo, 'campo_ausente');
  assert.equal(podeLimparSemLoop({ ...BOM, percent: null }).limpa, false, 'sem leitura de contexto não limpa');
  assert.equal(podeLimparSemLoop({ ...BOM, percent: Number.NaN }).limpa, false);
  assert.equal(podeLimparSemLoop({ ...BOM, x: Number.NaN }).limpa, false);
  // estado que não é objeto: nunca lança
  for (const lixo of [null, undefined, 7, 'x', []]) assert.equal(naoLimpa(lixo).motivo, 'campo_ausente');
});

test('loop-ativo: não limpa, e o texto é o do plano (cena 10)', () => {
  const r = naoLimpa({ ...BOM, loopAtivo: true });
  assert.equal(r.motivo, 'loop_ativo');
  assert.equal(r.diz, 'Não limpa: loop ativo');
});

test('campo-booleano-so-vale-true-ou-false: "true" em texto e 1 não ligam a chave nem o onboarding; false em pausado e em recusada são o valor certo', () => {
  assert.equal(podeLimparSemLoop({ ...BOM, chave: 'true' }).limpa, false);
  assert.equal(podeLimparSemLoop({ ...BOM, chave: 1 }).limpa, false);
  assert.equal(podeLimparSemLoop({ ...BOM, onboarding: 'true' }).limpa, false);
  assert.equal(podeLimparSemLoop({ ...BOM, pausado: 0 }).limpa, false, 'pausado 0 não é false');
  assert.equal(podeLimparSemLoop({ ...BOM, recusada: 0 }).limpa, false, 'recusada 0 não é false');
  assert.equal(podeLimparSemLoop({ ...BOM, turnoEncerrado: 'true' }).limpa, false);
});

// ---- a retomada ----
const SESSAO = 'f3a9c1d2-0b7e-4c55-9a10-6e2d4b8c7f01';
const PEDIDO = 1_000_000;
const TEXTO = '# Retomada\n\n## Objetivo\nterminar o parser\n\n## Feito\nlexer pronto e testado\n\n## Próximo passo\nescrever o gerador\n';
const ARQ = { nome: `/repo/.harness/retomada-${SESSAO}.md`, mtimeMs: PEDIDO + 1, texto: TEXTO };

test('retomada-valida: ausente ⇒ inválida, com o motivo', () => {
  for (const a of [null, undefined, 'x', 7, [], Object.assign([], ARQ)]) {
    const r = retomadaValida(a, PEDIDO, SESSAO);
    assert.equal(r.valida, false);
    assert.ok(!r.valida);
    assert.equal(r.motivo, 'ausente');
  }
  // arquivo sem texto legível (não é string) também é ausente, nunca "completo"
  assert.equal(retomadaValida({ ...ARQ, texto: null }, PEDIDO, SESSAO).valida, false);
  assert.equal(retomadaValida({ ...ARQ, texto: 5 }, PEDIDO, SESSAO).valida, false);
  assert.equal(retomadaValida({ ...ARQ, nome: undefined }, PEDIDO, SESSAO).valida, false);
  assert.equal(retomadaValida({ ...ARQ, nome: '' }, PEDIDO, SESSAO).motivo, 'ausente', 'nome vazio é arquivo ausente, não outra sessão');
  assert.equal(retomadaValida({ ...ARQ, texto: undefined }, PEDIDO, SESSAO).motivo, 'ausente');
});

test('retomada-valida: anterior ao pedido ⇒ inválida; igual ao pedido também (precisa ser mais novo)', () => {
  let r = retomadaValida({ ...ARQ, mtimeMs: PEDIDO - 1 }, PEDIDO, SESSAO);
  assert.equal(r.valida, false);
  assert.ok(!r.valida);
  assert.equal(r.motivo, 'anterior_ao_pedido');
  assert.equal(retomadaValida({ ...ARQ, mtimeMs: PEDIDO }, PEDIDO, SESSAO).valida, false, 'mesmo instante não é mais novo');
  assert.equal(retomadaValida({ ...ARQ, mtimeMs: PEDIDO + 1 }, PEDIDO, SESSAO).valida, true);
  r = retomadaValida({ ...ARQ, mtimeMs: Number.NaN }, PEDIDO, SESSAO);
  assert.equal(r.valida, false);
  assert.equal(retomadaValida(ARQ, Number.NaN, SESSAO).valida, false, 'pedido sem hora não valida');
  assert.equal(retomadaValida(ARQ, undefined as never, SESSAO).valida, false);
  // hora em texto não é hora: nem a do arquivo, nem a do pedido
  assert.equal(retomadaValida({ ...ARQ, mtimeMs: String(PEDIDO + 5) }, PEDIDO, SESSAO).motivo, 'sem_hora');
  assert.equal(retomadaValida(ARQ, String(PEDIDO - 5) as never, SESSAO).motivo, 'sem_hora');
  assert.equal(retomadaValida({ ...ARQ, mtimeMs: Number.POSITIVE_INFINITY }, PEDIDO, SESSAO).motivo, 'sem_hora');
  assert.equal(retomadaValida(ARQ, Number.NEGATIVE_INFINITY, SESSAO).motivo, 'sem_hora');
});

test('retomada-valida: de outra sessão ⇒ inválida; o id da sessão tem de ser inteiro no nome', () => {
  let r = retomadaValida({ ...ARQ, nome: '/repo/.harness/retomada-outra-sessao.md' }, PEDIDO, SESSAO);
  assert.equal(r.valida, false);
  assert.ok(!r.valida);
  assert.equal(r.motivo, 'outra_sessao');
  // a pasta com o id não vale: só o nome do arquivo (mesmo com separador de cada lado do id)
  assert.equal(retomadaValida({ ...ARQ, nome: `/repo/x-${SESSAO}-y/retomada.md` }, PEDIDO, SESSAO).valida, false);
  assert.equal(retomadaValida({ ...ARQ, nome: `/repo/${SESSAO}.d/retomada.md` }, PEDIDO, SESSAO).valida, false);
  assert.equal(retomadaValida({ ...ARQ, nome: `/repo/${SESSAO}/retomada.md` }, PEDIDO, SESSAO).valida, false);
  // id que contém o outro (prefixo ou sufixo colado) não é o mesmo
  assert.equal(retomadaValida({ ...ARQ, nome: 'retomada-s10.md' }, PEDIDO, 's1').valida, false);
  assert.equal(retomadaValida({ ...ARQ, nome: 'retomada-xs1.md' }, PEDIDO, 's1').valida, false);
  assert.equal(retomadaValida({ ...ARQ, nome: 'retomada-s1.md' }, PEDIDO, 's1').valida, true);
  assert.equal(retomadaValida({ ...ARQ, nome: 's1.md' }, PEDIDO, 's1').valida, true);
  // sessão vazia, ausente ou fora da forma do id: nunca vale
  for (const s of ['', undefined, null, 7, 'a b', 'a/b']) {
    r = retomadaValida({ ...ARQ, nome: `retomada-${String(s)}.md` }, PEDIDO, s as never);
    assert.equal(r.valida, false, String(s));
  }
  // o id vale entre `-`, `_` e `.` (começo e fim do nome também)
  for (const nome of ['retomada_s1.md', 'retomada.s1.md', 'retomada-s1_x.md', 'retomada-s1-x.md', 'retomada-s1']) assert.equal(retomadaValida({ ...ARQ, nome }, PEDIDO, 's1').valida, true, nome);
  assert.equal(retomadaValida({ ...ARQ, nome: 'retomada+s1.md' }, PEDIDO, 's1').valida, false, 'outro separador não vale');
  // caracteres do regex no id não casam por curinga
  assert.equal(retomadaValida({ ...ARQ, nome: 'retomada-sXY.md' }, PEDIDO, 's.Y').valida, false);
});

test('retomada-valida: sem 1 das 3 seções ⇒ inválida, e o motivo diz qual', () => {
  const sem = (padrao: RegExp) => TEXTO.replace(padrao, '');
  const casos: [string, string][] = [
    ['objetivo', sem(/## Objetivo\nterminar o parser\n\n/)],
    ['feito', sem(/## Feito\nlexer pronto e testado\n\n/)],
    ['próximo passo', sem(/## Próximo passo\nescrever o gerador\n/)],
  ];
  for (const [secao, texto] of casos) {
    const r = retomadaValida({ ...ARQ, texto }, PEDIDO, SESSAO);
    assert.equal(r.valida, false, secao);
    assert.ok(!r.valida);
    assert.equal(r.motivo, 'sem_secao', secao);
    assert.ok(r.diz.toLowerCase().includes(secao), `o motivo cita ${secao}: ${r.diz}`);
  }
  // título sem corpo não conta: seção vazia perde o trabalho tanto quanto a ausente
  const vazia = retomadaValida({ ...ARQ, texto: '## Objetivo\nx\n\n## Feito\n\n## Próximo passo\ny\n' }, PEDIDO, SESSAO);
  assert.equal(vazia.valida, false);
  assert.ok(!vazia.valida);
  assert.match(vazia.diz, /feito/i);
  // duas faltando: o motivo cita as duas, no plural
  const duas = retomadaValida({ ...ARQ, texto: '## Objetivo\nx\n' }, PEDIDO, SESSAO);
  assert.ok(!duas.valida);
  assert.match(duas.diz, /as seções feito, próximo passo/);
  // o corpo de OUTRO título não é o da seção: "Notas" depois do objetivo vazio não o preenche
  assert.equal(retomadaValida({ ...ARQ, texto: '## Objetivo\n## Notas\ntexto\n## Feito\nb\n## Próximo passo\nc\n' }, PEDIDO, SESSAO).valida, false);
  // título repetido: vale o que tiver corpo em qualquer das ocorrências
  assert.equal(retomadaValida({ ...ARQ, texto: '## Objetivo\na\n## Objetivo\n## Feito\nb\n## Próximo passo\nc\n' }, PEDIDO, SESSAO).valida, true);
  // título recuado de até 3 espaços vale (markdown); 4 espaços é código, não título
  assert.equal(retomadaValida({ ...ARQ, texto: '   ## Objetivo\na\n ## Feito\nb\n## Próximo passo\nc\n' }, PEDIDO, SESSAO).valida, true);
  assert.equal(retomadaValida({ ...ARQ, texto: '    ## Objetivo\na\n## Feito\nb\n## Próximo passo\nc\n' }, PEDIDO, SESSAO).valida, false);
  // 7 `#` não é título
  assert.equal(retomadaValida({ ...ARQ, texto: '####### Objetivo\na\n## Feito\nb\n## Próximo passo\nc\n' }, PEDIDO, SESSAO).valida, false);
  // a palavra solta no meio de uma frase não é título
  assert.equal(retomadaValida({ ...ARQ, texto: 'o objetivo é X. o que foi feito: Y. próximo passo: Z.' }, PEDIDO, SESSAO).valida, false);
});

test('retomada-valida: completa ⇒ válida (títulos de 1 a 6 #, dois-pontos, caixa e acento livres)', () => {
  assert.deepEqual(retomadaValida(ARQ, PEDIDO, SESSAO), { valida: true });
  assert.deepEqual(retomadaValida({ ...ARQ, texto: '### OBJETIVO:\na\n### feito\nb\n### Proximo passo\nc' }, PEDIDO, SESSAO), { valida: true });
  // o nome que a T0b mediu: .harness/contexto/retomada.<sessão>.md (a sessão entre pontos); de outra sessão não vale
  assert.deepEqual(retomadaValida({ ...ARQ, nome: `/repo/.harness/contexto/retomada.${SESSAO}.md` }, PEDIDO, SESSAO), { valida: true });
  assert.deepEqual(retomadaValida({ ...ARQ, nome: `.harness/contexto/retomada.${SESSAO}.md` }, PEDIDO, SESSAO), { valida: true });
  assert.equal(retomadaValida({ ...ARQ, nome: '/repo/.harness/contexto/retomada.outra-sessao.md' }, PEDIDO, SESSAO).valida, false);
  assert.equal(retomadaValida({ ...ARQ, nome: `/repo/.harness/contexto/retomada.${SESSAO}0.md` }, PEDIDO, SESSAO).valida, false);
  // a ordem das seções não importa
  assert.deepEqual(retomadaValida({ ...ARQ, texto: '## Próximo passo\nc\n## Feito\nb\n## Objetivo\na\n' }, PEDIDO, SESSAO), { valida: true });
  // o texto decomposto (NFD) vale como o composto
  assert.equal(retomadaValida({ ...ARQ, texto: TEXTO.normalize('NFD') }, PEDIDO, SESSAO).valida, true);
});

// ---- a chave na leitura da config ----
test('chave-na-leitura: pouso_sem_entrega é false por padrão, só booleano vale e o valor inválido cai no padrão com aviso', () => {
  assert.equal(CONTEXTO_PADRAO.pouso_sem_entrega, false);
  assert.equal(lerConfigContexto(undefined).config.pouso_sem_entrega, false);
  assert.equal(lerConfigContexto({}).config.pouso_sem_entrega, false);
  assert.deepEqual(lerConfigContexto({ pouso_sem_entrega: true }), { config: { ...CONTEXTO_PADRAO, pouso_sem_entrega: true }, avisos: [] });
  assert.deepEqual(lerConfigContexto({ pouso_sem_entrega: false }), { config: CONTEXTO_PADRAO, avisos: [] });
  for (const ruim of ['true', 'false', 1, 0, null, {}, [], 'sim']) {
    const r = lerConfigContexto({ pouso_sem_entrega: ruim });
    assert.equal(r.config.pouso_sem_entrega, false, `${JSON.stringify(ruim)} cai no padrão`);
    assert.equal(r.avisos.length, 1, JSON.stringify(ruim));
    assert.match(r.avisos[0], /contexto\.pouso_sem_entrega/);
    assert.match(r.avisos[0], /booleano/);
  }
  // as outras chaves não mexem nela, nem ela nas outras
  const junto = lerConfigContexto({ pouso_sem_entrega: true, max_tokens: 300_000 });
  assert.equal(junto.config.pouso_sem_entrega, true);
  assert.equal(junto.config.max_tokens, 300_000);
  const ruimMaisBoa = lerConfigContexto({ pouso_sem_entrega: 'x', max_tokens: 300_000 });
  assert.equal(ruimMaisBoa.config.max_tokens, 300_000);
  assert.equal(ruimMaisBoa.config.pouso_sem_entrega, false);
  // só propriedade própria: a chave herdada do prototype não liga
  assert.equal(lerConfigContexto(Object.create({ pouso_sem_entrega: true })).config.pouso_sem_entrega, false);
  assert.deepEqual(lerConfigContexto(Object.create({ pouso_sem_entrega: 'x' })), { config: CONTEXTO_PADRAO, avisos: [] });
  // o padrão devolvido é cópia: ligar a saída não liga o padrão
  const r = lerConfigContexto({});
  r.config.pouso_sem_entrega = true;
  assert.equal(CONTEXTO_PADRAO.pouso_sem_entrega, false);
  assert.equal(lerConfigContexto({}).config.pouso_sem_entrega, false);
  // a config inteira de origin/HEAD até a chave
  const d = repoTemp({ origin: JSON.stringify({ contexto: { pouso_sem_entrega: true } }) });
  assert.equal(lerContextoDeOrigin(lerConfigOrigin(d)).config.pouso_sem_entrega, true);
  assert.equal(lerContextoDeOrigin(lerConfigOrigin(repoTemp({ origin: JSON.stringify({ contexto: { pouso_sem_entrega: 'true' } }) }))).config.pouso_sem_entrega, false);
});

// ---- a ponte: o que o mod recebe quando não há loop ativo ----
type Opcoes = { origin?: string; local?: string; pausar?: boolean; plano?: boolean; spec?: boolean };
function repoTemp(o: Opcoes = {}, branch = 'feat/PBI-7-x'): string {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'gm28-t6-')));
  const git = (...a: string[]) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.local', ...a], { cwd: d, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); };
  git('init', '-q');
  git('symbolic-ref', 'HEAD', `refs/heads/${branch}`);
  writeFileSync(join(d, 'a'), '1');
  if (o.origin !== undefined) writeFileSync(join(d, 'harness.config.json'), o.origin);
  git('add', '.'); git('commit', '-qm', 'i');
  if (o.origin !== undefined) git('update-ref', 'refs/remotes/origin/HEAD', 'HEAD');
  if (o.local !== undefined) writeFileSync(join(d, 'harness.config.json'), o.local);
  if (o.spec === true || o.plano === true) {
    mkdirSync(join(d, 'docs', 'superpowers', 'specs'), { recursive: true });
    writeFileSync(join(d, 'docs', 'superpowers', 'specs', 'x.md'), '# Spec\nPBI: PBI-7\n\n## Seção\n');
  }
  if (o.plano === true) {
    const dir = join(d, '.harness', 'entregas', 'PBI-7');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'plano.json'), JSON.stringify({ entrega: 'PBI-7', tasks: [{ id: 'T1', deps: [], arquivos: ['a.ts'] }] }));
  }
  if (o.pausar === true) {
    mkdirSync(join(d, '.harness'), { recursive: true });
    writeFileSync(join(d, '.harness', 'PAUSAR'), '');
  }
  return d;
}
function ponte(d: string, pedido: Record<string, unknown> = {}, env: Record<string, string> = {}) {
  const url = 'file://' + encodeURI(join(GATES, 'dist', 'diario.js'));
  const base: Record<string, string> = { PATH: process.env.PATH ?? '', HOME: d };
  const r = spawnSync('node', ['--input-type=module', '-e', codigoPonte(url)], { input: JSON.stringify({ op: 'dir', cwd: d, sessao: 's1', ...pedido }), encoding: 'utf8', cwd: d, env: { ...base, ...env } });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}
const CHAVE_LIGADA = JSON.stringify({ contexto: { pouso_sem_entrega: true } });
/** A decisão como o mod a toma: o que a ponte entregou mais os sinais do turno. */
const decide = (semLoop: Record<string, unknown>, resto: Record<string, unknown> = {}) =>
  podeLimparSemLoop({ loopAtivo: false, percent: 60, x: 50, agentesVivos: 0, turnoEncerrado: true, comandoEmSegundoPlano: false, perguntaAberta: false, ...semLoop, ...resto });

test('ponte-sem-pedido-nao-muda: sem `semLoop` no pedido a resposta é a de sempre, sem o campo', () => {
  const d = repoTemp({ origin: CHAVE_LIGADA });
  const r = ponte(d);
  assert.equal(r.ok, true);
  assert.equal('semLoop' in r, false);
  assert.equal(r.identificada, false);
  for (const falso of [false, 'true', 1, null]) assert.equal('semLoop' in ponte(d, { semLoop: falso }), false, JSON.stringify(falso));
  // as 3 saídas (sem entrega, entrega sem plano, cópia sem posse) só trazem o campo com `semLoop: true`
  const comEntrega = repoTemp({ origin: CHAVE_LIGADA, spec: true });
  assert.equal(ponte(comEntrega).identificada, true);
  const estado = join(d, 'estado-vagas');
  mkdirSync(estado);
  const copia = { GABARITO_VAGA_TOKEN: 'a'.repeat(48), GABARITO_VAGA: 'vaga-a', GABARITO_ESTADO_DIR: estado };
  assert.equal(ponte(d, {}, copia).recusada, true);
  for (const falso of [undefined, false, 'true', 1, null]) {
    const pedido = falso === undefined ? {} : { semLoop: falso };
    assert.equal('semLoop' in ponte(comEntrega, pedido), false, `entrega sem plano, ${JSON.stringify(falso)}`);
    assert.equal('semLoop' in ponte(d, pedido, copia), false, `cópia sem posse, ${JSON.stringify(falso)}`);
  }
});

test('alcance-tudo-certo: onboarding e chave de origin/HEAD, sem vaga, sem PAUSAR e sem entrega ⇒ a ponte entrega o que a decisão pede e ela limpa', () => {
  const d = repoTemp({ origin: CHAVE_LIGADA });
  const r = ponte(d, { semLoop: true });
  assert.equal(r.ok, true);
  assert.deepEqual(r.semLoop, { onboarding: true, chave: true, recusada: false, pausado: false, entrega: null });
  assert.deepEqual(decide(r.semLoop), { limpa: true });
});

test('alcance-sem-onboarding: sem harness.config.json em origin/HEAD nem na árvore ⇒ não limpa, com o motivo', () => {
  const d = repoTemp();
  const r = ponte(d, { semLoop: true });
  assert.equal(r.semLoop.onboarding, false);
  assert.equal(r.semLoop.chave, false);
  const x = decide(r.semLoop);
  assert.equal(x.limpa, false);
  assert.ok(!x.limpa);
  assert.equal(x.motivo, 'sem_onboarding');
});

test('alcance-chave-desligada: a chave ausente, false ou inválida em origin/HEAD ⇒ não limpa', () => {
  for (const origin of [JSON.stringify({ fluxo: {} }), JSON.stringify({ contexto: { pouso_sem_entrega: false } }), JSON.stringify({ contexto: { pouso_sem_entrega: 'true' } }), JSON.stringify({ contexto: { max_tokens: 100_000 } })]) {
    const r = ponte(repoTemp({ origin }), { semLoop: true });
    assert.equal(r.semLoop.onboarding, true, origin);
    assert.equal(r.semLoop.chave, false, origin);
    const x = decide(r.semLoop);
    assert.equal(x.limpa, false);
    assert.ok(!x.limpa);
    assert.equal(x.motivo, 'chave_desligada', origin);
  }
});

test('alcance-chave-so-na-config-local: a árvore local não liga a chave (só origin/HEAD vale), com ou sem origin', () => {
  // origin sem a chave e árvore local com ela
  let r = ponte(repoTemp({ origin: JSON.stringify({ fluxo: {} }), local: CHAVE_LIGADA }), { semLoop: true });
  assert.equal(r.semLoop.chave, false, 'local com origin que não liga');
  assert.equal(decide(r.semLoop).limpa, false);
  // sem origin/HEAD: a árvore local dá o onboarding, mas não liga a chave
  r = ponte(repoTemp({ local: CHAVE_LIGADA }), { semLoop: true });
  assert.equal(r.semLoop.onboarding, true, 'a árvore local conta para o onboarding');
  assert.equal(r.semLoop.chave, false, 'e não liga a chave');
  const x = decide(r.semLoop);
  assert.equal(x.limpa, false);
  assert.ok(!x.limpa);
  assert.equal(x.motivo, 'chave_desligada');
  // origin liga e a árvore local desliga: vale o origin
  r = ponte(repoTemp({ origin: CHAVE_LIGADA, local: JSON.stringify({ contexto: { pouso_sem_entrega: false } }) }), { semLoop: true });
  assert.equal(r.semLoop.chave, true);
});

test('alcance-vaga-sem-posse: cópia de vaga sem posse ⇒ a ponte devolve recusada e a decisão não limpa', () => {
  const d = repoTemp({ origin: CHAVE_LIGADA });
  const estado = join(d, 'estado-vagas');
  mkdirSync(estado);
  const r = ponte(d, { semLoop: true }, { GABARITO_VAGA_TOKEN: 'a'.repeat(48), GABARITO_VAGA: 'vaga-a', GABARITO_ESTADO_DIR: estado });
  assert.equal(r.ok, true);
  assert.equal(r.recusada, true);
  assert.equal(r.semLoop.recusada, true);
  const x = decide(r.semLoop);
  assert.equal(x.limpa, false);
  assert.ok(!x.limpa);
  assert.equal(x.motivo, 'vaga_sem_posse');
  // sem o token da vaga o mesmo repo não é recusado
  assert.equal(ponte(d, { semLoop: true }).semLoop.recusada, false);
  // token em branco não conta como vaga
  assert.equal(ponte(d, { semLoop: true }, { GABARITO_VAGA_TOKEN: '  ' }).semLoop.recusada, false);
});

test('alcance-pausar: .harness/PAUSAR na raiz ⇒ a ponte devolve pausado e a decisão não limpa; de dentro de uma worktree vale o PAUSAR do principal', () => {
  const d = repoTemp({ origin: CHAVE_LIGADA, pausar: true });
  const r = ponte(d, { semLoop: true });
  assert.equal(r.semLoop.pausado, true);
  const x = decide(r.semLoop);
  assert.equal(x.limpa, false);
  assert.ok(!x.limpa);
  assert.equal(x.motivo, 'pausado');
  assert.equal(ponte(repoTemp({ origin: CHAVE_LIGADA }), { semLoop: true }).semLoop.pausado, false);
  // worktree: a raiz da sessão é a da worktree e o PAUSAR está só no principal
  const limpo = repoTemp({ origin: CHAVE_LIGADA });
  const wt = join(limpo, 'wt');
  const g = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.local', 'worktree', 'add', '-q', '-b', 'feat/PBI-8-y', wt], { cwd: limpo, encoding: 'utf8' });
  assert.equal(g.status, 0, g.stderr);
  assert.equal(ponte(wt, { semLoop: true }).semLoop.pausado, false, 'controle: sem PAUSAR em lugar nenhum');
  mkdirSync(join(limpo, '.harness'), { recursive: true });
  writeFileSync(join(limpo, '.harness', 'PAUSAR'), '');
  assert.equal(ponte(wt, { semLoop: true }).semLoop.pausado, true, 'PAUSAR do principal vale na worktree');
  // o cwd da sessão pode ser uma subpasta: o PAUSAR da raiz principal vale do mesmo jeito
  mkdirSync(join(limpo, 'sub'));
  assert.equal(ponte(limpo, { semLoop: true, cwd: join(limpo, 'sub') }).semLoop.pausado, true, 'PAUSAR da raiz vale numa subpasta');
  // só na worktree (o principal sem PAUSAR): a raiz do cwd também conta
  const outro = repoTemp({ origin: CHAVE_LIGADA });
  const wt2 = join(outro, 'wt');
  const g2 = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.local', 'worktree', 'add', '-q', '-b', 'feat/PBI-9-z', wt2], { cwd: outro, encoding: 'utf8' });
  assert.equal(g2.status, 0, g2.stderr);
  mkdirSync(join(wt2, '.harness'), { recursive: true });
  writeFileSync(join(wt2, '.harness', 'PAUSAR'), '');
  assert.equal(ponte(wt2, { semLoop: true }).semLoop.pausado, true, 'PAUSAR da worktree vale');
  // PAUSAR que é diretório ou link quebrado também pausa (existência vale, como na guarda)
  const dirPausa = repoTemp({ origin: CHAVE_LIGADA });
  mkdirSync(join(dirPausa, '.harness', 'PAUSAR'), { recursive: true });
  assert.equal(ponte(dirPausa, { semLoop: true }).semLoop.pausado, true, 'PAUSAR diretório');
});

test('ponte-entrega-sem-plano: entrega identificada sem plano.json devolve a entrega; com plano.json é loop ativo e não há semLoop', () => {
  const sem = ponte(repoTemp({ origin: CHAVE_LIGADA, spec: true }), { semLoop: true });
  assert.equal(sem.identificada, true);
  assert.equal(sem.plano, false);
  assert.deepEqual(sem.semLoop, { onboarding: true, chave: true, recusada: false, pausado: false, entrega: 'PBI-7' });
  assert.deepEqual(decide(sem.semLoop), { limpa: true });
  const com = ponte(repoTemp({ origin: CHAVE_LIGADA, plano: true }), { semLoop: true });
  assert.equal(com.identificada, true);
  assert.equal(com.plano, true);
  assert.equal('semLoop' in com, false, 'com plano.json há loop ativo: nada de semLoop');
});

test('ponte-falha-nao-vira-sucesso: o pedido semLoop com o módulo da guarda ausente falha (ok:false), nunca devolve onboarding por suposição', () => {
  const d = repoTemp({ origin: CHAVE_LIGADA });
  const url = 'file://' + encodeURI(join(GATES, 'dist', 'diario.js'));
  const quebrado = 'file:///nao/existe/guarda.js';
  const args = [url, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, quebrado] as const;
  const com = spawnSync('node', ['--input-type=module', '-e', codigoPonte(...args)], { input: JSON.stringify({ op: 'dir', cwd: d, sessao: 's1', semLoop: true }), encoding: 'utf8', cwd: d, env: { PATH: process.env.PATH ?? '', HOME: d } });
  assert.equal(com.status, 0, com.stderr);
  const r = JSON.parse(com.stdout);
  assert.equal(r.ok, false);
  assert.equal('semLoop' in r, false);
  // o pedido de sempre não depende do módulo da guarda
  const sem = spawnSync('node', ['--input-type=module', '-e', codigoPonte(...args)], { input: JSON.stringify({ op: 'dir', cwd: d, sessao: 's1' }), encoding: 'utf8', cwd: d, env: { PATH: process.env.PATH ?? '', HOME: d } });
  assert.equal(JSON.parse(sem.stdout).ok, true);
});

test('ponte-pausa-ponteiro-ilegivel: worktree cujo ponteiro não se lê nunca devolve pausado false com ok (lido é pausa ou é falha)', () => {
  const principal = repoTemp({ origin: CHAVE_LIGADA });
  const wt = join(principal, 'wt');
  const g = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.local', 'worktree', 'add', '-q', '-b', 'feat/PBI-8-y', wt], { cwd: principal, encoding: 'utf8' });
  assert.equal(g.status, 0, g.stderr);
  assert.equal(ponte(wt, { semLoop: true }).semLoop.pausado, false, 'controle: ponteiro legível, sem PAUSAR');
  chmodSync(join(principal, '.git', 'worktrees', 'wt', 'commondir'), 0o000);
  try {
    const r = ponte(wt, { semLoop: true });
    assert.ok(r.ok === false || r.semLoop.pausado === true, JSON.stringify(r));
  } finally {
    chmodSync(join(principal, '.git', 'worktrees', 'wt', 'commondir'), 0o644);
  }
});
