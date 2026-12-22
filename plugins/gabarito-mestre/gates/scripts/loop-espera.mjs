/**
 * Espera declarada: `loop.mjs esperar --motivo --ref --ate [--task] [--decisao]` e `esperar --encerrar <motivo> [--task]` (REQ-ESP-1).
 * Nasceu na GM-27 T5 só com a ligação ao despacho do `loop.mjs`; a GM-32 T17 preenche o corpo sem tocar o `loop.mjs`. As dependências chegam injetadas em `deps` (`cwd`, `flags`, `Falha`, `gravar`, `gravarSemPlano`,
 * `lerDiarioEstrito`, `contexto`, `carregarPlano`, `raizDe`, `rodar`, `agora`, `env`: as 12 chaves que `comandoDeModulo` do `loop.mjs` injeta); este módulo não importa o `loop.mjs`.
 *
 * Chave, vigência e cobertura são as do núcleo (`esperasVigentes`, `dist/loop.js`, GM-27 T7): a chave é o motivo mais a task (ou nenhuma, a espera da entrega); o `ref` não é parte dela.
 * `declarar` grava `espera.declarada {motivo, ref, ate, renovacao, task?, decisao?}`:
 *   - `ate` é `HH:MM` (a próxima ocorrência da hora LOCAL: a que já passou hoje vale amanhã, só se couber em 4 h) ou um instante ISO com fuso; vai gravado em UTC. Já passado (ou a menos de 1 s do relógio) ⇒ `prazo_no_passado`;
 *     acima de 4 h do relógio ⇒ `prazo_acima_de_4h`. O `ts` do evento sai um pouco depois do relógio: a folga de 1 s garante `ate` > `ts`, que é o que o núcleo exige.
 *   - `--task` só de task em voo (implementando, corrigindo, em revisão) do plano da entrega.
 *   - A conta é UMA por motivo na entrega: o número de declarações válidas do motivo, somando tasks, refs e a entrega, e sem recomeçar com progresso, encerramento ou troca de ref. A declaração `n` (de 0) grava `renovacao: n` até 2;
 *     a seguinte (3ª renovação) recusa `renovacao_esgotada` com o `sombra.mjs perguntar` montado. Com a decisão dela, `--decisao <hash>` aceita UMA renovação, gravada com `renovacao: 2` e `decisao`: o contrato de 0 a 2 segue.
 *     A decisão vale se: é o hash da pergunta DESTA conta (âncora REQ-ESP-1, a versão das emendas e a pergunta com o motivo e a conta), tem `sombra.consulta` e `decisao.sombra` vigente, não é `fora_da_regra` e nunca foi usada.
 *     A conta nova (a declaração que a decisão liberou conta) muda a pergunta e o hash: a mesma decisão não serve duas vezes.
 *   - Tudo é conferido antes e de novo DENTRO do `gravar`, sobre o diário que ele leu: outra sessão pode ter declarado, usado a decisão ou encerrado no meio (`diario_mudou`).
 * `encerrar` grava `espera.encerrada {motivo, task?}` da chave que vale agora; sem ela ⇒ `sem_espera_vigente`. Encerrar não zera a conta.
 * Limite declarado: a decisão da Sombra é aceita pelo que o diário guarda (consulta e decisão vigente); o arquivo da resposta em disco não é relido aqui (a `liberar` do teto o relê). A pergunta é ancorada na REQ-ESP-1: a spec
 * da entrega precisa citá-la para o `sombra.mjs perguntar` responder.
 * Nenhuma recusa grava; tudo que falha diz "nada foi gravado".
 */

import { fileURLToPath } from 'node:url';
import { EM_VOO, TIPOS_DE_TASK, esperasVigentes, estadoDe, ordenar } from '../dist/loop.js';
import { MOTIVOS_ESPERA, formaInvalida } from '../dist/formas.js';
import { hashPergunta, projetarDecisoes } from '../dist/sombra.js';
import { daAncora, projetarEmendas } from '../dist/emenda.js';

/** O prazo máximo de uma espera, contado do relógio; o núcleo confere a mesma conta contra o `ts` do evento. */
export const ESPERA_MAX_MS = 4 * 60 * 60 * 1000;
/** `ate` a menos disto do relógio já é passado: o evento sai com `ts` depois do relógio, e o núcleo só lê `ate` > `ts`. */
const FOLGA_MS = 1000;
/** A âncora da pergunta à Sombra. */
export const REQ_DA_ESPERA = 'REQ-ESP-1';
/** O motivo renova no máximo 2 vezes (a declaração é a 1ª, as duas seguintes são as renovações). */
export const RENOVACOES_MAX = 2;

const HASH_RE = /^[0-9a-f]{64}$/;
const HORA_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;
const ATE_DE_FORMA = '2030-01-01T00:00:00.000Z';

const uso = (Falha, msg) => new Falha('uso', msg, {}, 2);
const recusa = (Falha, erro, msg, extra = {}) => new Falha(erro, `${msg}; nada foi gravado`, extra);
const citado = (s) => (/^[\w./@:+-]+$/.test(s) ? s : `'${s.replaceAll("'", "'\\''")}'`);

/** A pergunta fechada à Sombra para a renovação além do teto; leva o motivo e a conta, então cada conta tem o próprio hash. Sem aspa simples: vai inteira entre aspas simples no comando. */
export function perguntaDaEspera(motivo, declaracoes) {
  return `A espera por ${motivo} já foi declarada ${declaracoes} vezes nesta entrega (a regra deixa 1 declaração e 2 renovações, REQ-ESP-1). Pode declarar mais uma, de até 4 horas, ou o motivo não se resolve esperando mais?`;
}

const declaracoesDoMotivo = (eventos, motivo) => eventos.filter((e) => e.tipo === 'espera.declarada' && e.dados?.motivo === motivo && formaInvalida(e.tipo, e.dados) === null);

/** O hash da pergunta da conta `declaracoes` do motivo: o que o `sombra.mjs perguntar --req REQ-ESP-1` calcula. `null` se as emendas do diário não projetam. */
export function hashDaEspera(eventos, motivo, declaracoes) {
  const ord = ordenar(eventos);
  if (!ord.ok) return null;
  const est = projetarEmendas(ord.eventos);
  if (est.invalido !== undefined) return null;
  const aprovadas = est.aprovadas.filter((p) => daAncora(p, '', [REQ_DA_ESPERA]));
  const versao = aprovadas.length === 0 ? 0 : aprovadas[aprovadas.length - 1].seq;
  return hashPergunta(REQ_DA_ESPERA, versao, perguntaDaEspera(motivo, declaracoes));
}

/** O `ate` em UTC (ISO com ms): `HH:MM` local ou instante ISO com fuso. */
function prazoDe(Falha, ate, agoraMs) {
  let alvo;
  const hora = HORA_RE.exec(ate);
  if (hora !== null) {
    const d = new Date(agoraMs);
    d.setHours(Number(hora[1]), Number(hora[2]), 0, 0);
    if (d.getTime() <= agoraMs) d.setDate(d.getDate() + 1);
    alvo = d.getTime();
  } else if (ISO_RE.test(ate)) {
    alvo = Date.parse(ate);
  } else {
    throw recusa(Falha, 'argumento_invalido', `--ate ${JSON.stringify(ate)}: esperado HH:MM (hora local) ou um instante ISO com fuso (2026-12-22T15:30:00-03:00)`);
  }
  if (!Number.isFinite(alvo)) throw recusa(Falha, 'argumento_invalido', `--ate ${JSON.stringify(ate)} não é um instante válido`);
  if (alvo - agoraMs < FOLGA_MS) throw recusa(Falha, 'prazo_no_passado', `--ate ${ate} já passou (ou passa em menos de 1 s)`);
  if (alvo - agoraMs > ESPERA_MAX_MS) throw recusa(Falha, 'prazo_acima_de_4h', `--ate ${ate} fica a mais de 4 horas daqui: a espera vai até 4 h; para esperar mais, declare de novo quando ela vencer (cada motivo renova no máximo 2 vezes)`);
  return new Date(alvo).toISOString();
}

/** A task é do plano e está em voo no diário? Diário que não ordena ou task que não projeta ⇒ `diario_invalido`. */
function conferirTask(Falha, plano, eventos, task) {
  if (!(plano?.tasks ?? []).some((t) => t.id === task)) throw recusa(Falha, 'task_fora_do_plano', `a task ${task} não está no plano da entrega ${plano?.entrega ?? '?'}`);
  const ord = ordenar(eventos);
  if (!ord.ok) throw recusa(Falha, 'diario_invalido', 'o diário da entrega não está em ordem');
  const r = estadoDe(ord.eventos.filter((e) => TIPOS_DE_TASK.includes(e.tipo) && e.dados?.task === task));
  if ('invalido' in r) throw recusa(Falha, 'diario_invalido', `diário da task ${task} fora da tabela de transições: ${r.invalido}`);
  if (!EM_VOO.includes(r.estado)) throw recusa(Falha, 'task_fora_de_voo', `a task ${task} está em ${r.estado}: só task em voo (${EM_VOO.join(', ')}) tem espera própria; para esperar pela entrega inteira, tire o --task`, { task });
}

/** A recusa da 3ª renovação: o comando exato da Sombra e o que fazer com a decisão dela. */
function esgotada(Falha, c, motivo, declaracoes) {
  const pergunta = perguntaDaEspera(motivo, declaracoes);
  const sombra = fileURLToPath(new URL('./sombra.mjs', import.meta.url));
  const comando = `node ${citado(sombra)} perguntar --req ${REQ_DA_ESPERA} --pergunta '${pergunta}' --entrega ${c.entrega}`;
  return recusa(Falha, 'renovacao_esgotada',
    `o motivo ${motivo} já foi declarado ${declaracoes} vezes nesta entrega (1 declaração e ${RENOVACOES_MAX} renovações, o teto de ${REQ_DA_ESPERA}, somando tasks e refs): a próxima vai à Sombra. Rode: ${comando} ; depois da resposta, \`sombra.mjs registrar <hash> <resposta.json>\` e repita este comando com --decisao <hash>; a decisão libera UMA renovação`,
    { motivo, declaracoes, comando });
}

/** A decisão da Sombra serve a esta conta? Lança a recusa com o motivo; `lista` é o diário ordenado. */
function conferirDecisao(Falha, lista, motivo, declaracoes, decisao) {
  const invalida = (porque) => recusa(Falha, 'decisao_invalida', `a decisão ${decisao.slice(0, 12)}… não libera a renovação do motivo ${motivo}: ${porque}`, { motivo, declaracoes });
  const esperado = hashDaEspera(lista, motivo, declaracoes);
  if (esperado === null) throw invalida('as emendas do diário não projetam, então a pergunta desta conta não tem hash');
  if (decisao !== esperado) throw invalida(`não é o hash da pergunta desta conta (${declaracoes} declarações de ${motivo}); rode o comando da recusa de novo`);
  const consulta = lista.some((e) => e.tipo === 'sombra.consulta' && formaInvalida(e.tipo, e.dados) === null && e.dados.pergunta_hash === decisao && e.dados.req === REQ_DA_ESPERA);
  if (!consulta) throw invalida(`sem a sombra.consulta da pergunta de ${REQ_DA_ESPERA} no diário`);
  const d = projetarDecisoes(lista).get(decisao);
  if (d === undefined) throw invalida('a Sombra ainda não registrou a decisão dessa pergunta (sombra.mjs registrar)');
  if (d.fora_da_regra === true) throw invalida('a decisão está fora da regra (fora_da_regra): sem fonte na spec, a Sombra não autoriza; a próxima é do dono');
}

/**
 * A declaração que o diário `eventos` permite agora: `{ renovacao, decisao? }`, ou a recusa. É a MESMA conta antes e dentro do `gravar`.
 * Ordem: a decisão sem precisar dela, a conta esgotada, a decisão já usada (antes de qualquer outra conferência dela), a decisão que não vale.
 */
function contaDaDeclaracao(Falha, c, eventos, motivo, decisao) {
  const ord = ordenar(eventos);
  if (!ord.ok) throw recusa(Falha, 'diario_invalido', 'o diário da entrega não está em ordem');
  const declaracoes = declaracoesDoMotivo(ord.eventos, motivo);
  const n = declaracoes.length;
  if (n < 1 + RENOVACOES_MAX) {
    if (decisao !== undefined) throw recusa(Falha, 'decisao_desnecessaria', `o motivo ${motivo} tem ${n} declaração(ões): ainda cabe sem decisão da Sombra; não gaste uma`, { motivo, declaracoes: n });
    return { renovacao: n };
  }
  if (decisao === undefined) throw esgotada(Falha, c, motivo, n);
  if (declaracoes.some((e) => e.dados.decisao === decisao)) throw recusa(Falha, 'decisao_usada', `a decisão ${decisao.slice(0, 12)}… já liberou uma renovação: cada decisão vale uma vez; pergunte à Sombra de novo`, { motivo, declaracoes: n });
  conferirDecisao(Falha, ord.eventos, motivo, n, decisao);
  return { renovacao: RENOVACOES_MAX, decisao };
}

const agoraISO = (deps) => new Date(deps.agora()).toISOString();

async function declarar(deps, flags) {
  const { Falha } = deps;
  const { motivo, ref, ate, task, decisao } = flags;
  if (!MOTIVOS_ESPERA.includes(motivo)) throw recusa(Falha, 'argumento_invalido', `--motivo ${JSON.stringify(motivo)}: esperado um de ${MOTIVOS_ESPERA.join(' | ')}`);
  if (decisao !== undefined && !HASH_RE.test(decisao)) throw recusa(Falha, 'argumento_invalido', '--decisao: esperado o hash da decisão da Sombra (sha256 em hex minúsculo, 64)');
  // a forma inteira do evento (ref, task, decisão) antes de ler a entrega; o prazo e a renovação reais entram depois
  const forma = formaInvalida('espera.declarada', { motivo, ref, ate: ATE_DE_FORMA, renovacao: decisao === undefined ? 0 : RENOVACOES_MAX, ...(task === undefined ? {} : { task }), ...(decisao === undefined ? {} : { decisao }) });
  if (forma !== null) throw recusa(Falha, 'forma_invalida', forma);
  const prazo = prazoDe(Falha, ate, deps.agora());
  const c = deps.contexto();
  const plano = deps.carregarPlano(c);
  const eventos = deps.lerDiarioEstrito(c.dirEntrega);
  if (task !== undefined) conferirTask(Falha, plano, eventos, task);
  const conta = contaDaDeclaracao(Falha, c, eventos, motivo, decisao);
  const dados = { motivo, ref, ate: prazo, renovacao: conta.renovacao, ...(task === undefined ? {} : { task }), ...(conta.decisao === undefined ? {} : { decisao: conta.decisao }) };
  const completa = formaInvalida('espera.declarada', dados);
  if (completa !== null) throw recusa(Falha, 'forma_invalida', completa);
  // a releitura de dentro do `gravar`: outra sessão pode ter declarado, usado a decisão ou esgotado a conta depois da conferência acima
  const antes = (_candidato, lidos) => {
    const agora = contaDaDeclaracao(Falha, c, lidos, motivo, decisao);
    if (agora.renovacao !== dados.renovacao || agora.decisao !== dados.decisao) {
      throw recusa(Falha, 'diario_mudou', `o diário mudou durante a conferência (outra declaração do motivo ${motivo} entrou); repita o comando`, { motivo });
    }
  };
  const evento = deps.gravar(c, plano, 'espera.declarada', dados, antes);
  return { evento, entrega: c.entrega, ...dados };
}

async function encerrar(deps, flags) {
  const { Falha } = deps;
  const { encerrar: motivo, task } = flags;
  if (!MOTIVOS_ESPERA.includes(motivo)) throw recusa(Falha, 'argumento_invalido', `--encerrar ${JSON.stringify(motivo)}: esperado um de ${MOTIVOS_ESPERA.join(' | ')}`);
  const dados = { motivo, ...(task === undefined ? {} : { task }) };
  const forma = formaInvalida('espera.encerrada', dados);
  if (forma !== null) throw recusa(Falha, 'forma_invalida', forma);
  const c = deps.contexto();
  const plano = deps.carregarPlano(c);
  const vale = (eventos) => esperasVigentes(eventos, agoraISO(deps)).some((e) => e.motivo === motivo && e.task === task);
  const semEspera = () => recusa(Falha, 'sem_espera_vigente', `não há espera vigente do motivo ${motivo}${task === undefined ? ' na entrega' : ` na task ${task}`}: nada a encerrar`, { motivo, ...(task === undefined ? {} : { task }) });
  // a conferência é uma só, DENTRO do `gravar`, sobre o diário que ele leu (estrito) e antes de gravar: uma 1ª leitura aqui seria redundante (mutação provada viva)
  const evento = deps.gravar(c, plano, 'espera.encerrada', dados, (_candidato, lidos) => { if (!vale(lidos)) throw semEspera(); });
  return { evento, entrega: c.entrega, ...dados };
}

/** `loop.mjs esperar ...`. */
export async function esperar(deps, pos, flags) {
  const { Falha } = deps;
  if (pos.length > 0) throw uso(Falha, 'esperar não leva argumento posicional: esperar --motivo <m> --ref <r> --ate <HH:MM|ISO> [--task <T>] [--decisao <hash>] | esperar --encerrar <motivo> [--task <T>]');
  if (flags.encerrar !== undefined) {
    const sobra = ['motivo', 'ref', 'ate', 'decisao'].find((k) => flags[k] !== undefined);
    if (sobra !== undefined) throw uso(Falha, `esperar --encerrar <motivo> [--task <T>] não aceita --${sobra}`);
    return await encerrar(deps, flags);
  }
  const falta = ['motivo', 'ref', 'ate'].find((k) => flags[k] === undefined);
  if (falta !== undefined) throw uso(Falha, `esperar exige --${falta}: esperar --motivo <m> --ref <r> --ate <HH:MM|ISO> [--task <T>] [--decisao <hash>] | esperar --encerrar <motivo> [--task <T>]`);
  return await declarar(deps, flags);
}
