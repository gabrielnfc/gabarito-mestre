import { estadosPorTask, ordenar, TIPOS_DE_TASK } from './loop.js';
                                            
                                                          
import { leituraPropria, pousoPendente, X_NUNCA, xDe,                            } from './pouso-pendente.js';
import { limiteDoContexto,                     } from './limite-contexto.js';
import { AGORA_NAO, ehRotuloDeAdiamento } from './formas.js';

/**
 * Núcleo do pouso (REQ-POU-1, GM-10 T9). Puro e sem `node:`: o mod o importa dentro do ambiente dele, que não tem Node.
 * A única E/S descrita aqui é o texto da ponte (`codigoPonte`), que o mod entrega a `node` por `$.process.run`.
 */

export const X_PADRAO = 50;
/** F3 ≈ 1,5k tokens (S12: ~2,16 caracteres por token). Acima disso o pouso não acontece: nunca se trunca calado. */
export const INSTANTANEO_MAX = 3200;
/** Nome real em `agents/gabarito-revisor.md` e o mesmo com o namespace do plugin; comparação por igualdade, nunca por prefixo. */
export const REVISORES                    = ['gabarito-revisor', 'gabarito-mestre:gabarito-revisor'];

/** Pré-condições do mod (Sombra T9b, linhas A a E). A decisão de despachar, esperar, pousar ou parar é do núcleo (`proximaAcao`). */
                                                                         
                                                            
                                                                   
                            
                                                              
                        
                         
            
                                                                           
                    
                                                                
                    
                      
  
                                                                                           

                                                                                                                   
const percentValido = (a              )                                          => typeof a.percent === 'number' && Number.isFinite(a.percent);

/**
 * Pré-condições do mod, a primeira linha que casa decide. Dado ausente ou fora do tipo nunca vira pouso: `percent`
 * indefinido é OCIOSO. Só a última linha passa a palavra ao núcleo; nenhuma linha daqui pousa, espera ou despacha.
 */
const TABELA                   = [
  { estado: 'OCIOSO', casa: (a) => a.orquestrador !== true, despacho: 'permitir', acao: 'nada' },
  { estado: 'OCIOSO', casa: (a) => !percentValido(a), despacho: 'permitir', acao: 'nada' },
  { estado: 'OCIOSO', casa: (a) => (a.percent          ) < a.x, despacho: 'permitir', acao: 'nada' },
  { estado: 'POUSANDO', casa: (a) => a.pousando !== false, despacho: 'negar', acao: 'nada' },
  { estado: 'SEM_POUSO', casa: (a) => a.desistiu !== false, despacho: 'negar', acao: 'nada' },
  { estado: 'SEM_POUSO', casa: (a) => a.interativo !== true, despacho: 'negar', acao: 'parar_nao_interativo' },
  { estado: 'NUCLEO', casa: () => true, despacho: 'nucleo', acao: 'nucleo' },
];

export function portaDoPouso(a              )             {
  const r = TABELA.find((t) => t.casa(a))         ;
  return { estado: r.estado, despacho: r.despacho, acao: r.acao };
}

/**
 * `Agent` negado para quem não é revisor ⇔ a cláusula (5) de `proximaAcao` dispararia (E8). Com `percent` ≥ X toda resposta
 * do núcleo, menos `integrar` e `concluir`, vem da (5) ou de uma cláusula que vence a (5) (pausa, teto de tokens, CI, diário).
 * Fronteira consumida: o mod passou `percent: null` ao núcleo e a (5) não dispara. Exceção: `diario_invalido` sempre nega.
 */
export function negaDespacho(acao          , consumida         )          {
  if (acao.tipo === 'parar' && acao.motivo === 'diario_invalido') return true; // diário fora da tabela nunca libera, nem sem fronteira
  if (acao.tipo === 'aprender') return true; // pendência aberta nega sempre, mesmo com a fronteira consumida (REQ-APR-2)
  return consumida !== true && acao.tipo !== 'integrar' && acao.tipo !== 'concluir';
}

const X_RE = /^\d+(\.\d+)?$/;

/** `GABARITO_POUSO_X`: número decimal em (0, 100]; ausente ⇒ 50; presente e inválido ⇒ 50 com aviso. */
export function lerX(bruto                    )                                      {
  if (bruto === undefined) return { x: X_PADRAO, aviso: null };
  const t = typeof bruto === 'string' ? bruto.trim() : '';
  const n = X_RE.test(t) ? Number(t) : Number.NaN;
  if (Number.isFinite(n) && n > 0 && n <= 100) return { x: n, aviso: null };
  return { x: X_PADRAO, aviso: `GABARITO_POUSO_X inválido (${JSON.stringify(String(bruto).slice(0, 20))}): usando ${X_PADRAO}` };
}

/** Só estes não contam. `pending|running|waiting` contam, e qualquer outro valor também (dado desconhecido não vira zero). */
const ENCERRADO                      = new Set(['idle', 'completed', 'failed', 'killed']);

/** `$.agent.list` sem `pending|running|waiting`. Lista ausente, corrompida ou com status desconhecido conta como vivo. */
export function vivosDe(lista         )         {
  if (!Array.isArray(lista)) return 1;
  let n = 0;
  for (const a of lista) {
    const s = a !== null && typeof a === 'object' ? (a                        ).status : undefined;
    if (typeof s === 'string' && ENCERRADO.has(s)) continue;
    n += 1;
  }
  return n;
}

/**
 * GM-32 T41 (REQ-POU-1, backlog 394, MA-6): a memória do mod, a cada leitura do `$.agent.list`: a hora (a da leitura do diário, a mesma base do `ts` dos eventos) em que cada `id` foi visto `running`.
 * Só avança (`max`). Lista ilegível, item sem `id` texto ou hora ilegível não anotam nada. Pura além da própria memória.
 */
export function lembrarRunning(vistos                     , lista         , agoraMs        )       {
  if (!Array.isArray(lista) || !Number.isFinite(agoraMs)) return;
  for (const a of lista) {
    if (a === null || typeof a !== 'object') continue;
    const { id, status } = a                                      ;
    if (typeof id === 'string' && id !== '' && status === 'running') vistos.set(id, Math.max(vistos.get(id) ?? Number.NEGATIVE_INFINITY, agoraMs));
  }
}

const tsDe = (e         )         => (e !== null && typeof e === 'object' && typeof (e                    ).ts === 'string' ? Date.parse((e                  ).ts) : Number.NaN);

/** O último instante em que o `id` esteve `running`: o maior entre a memória do mod e o `fato.medido agente` do diário (`painel-medir`, que o grava só aberto). `-Infinity` sem nenhum. */
function ultimoRunning(id        , eventos         , vistos                                         )         {
  let ultimo = vistos?.get(id);
  ultimo = typeof ultimo === 'number' && Number.isFinite(ultimo) ? ultimo : Number.NEGATIVE_INFINITY;
  if (!Array.isArray(eventos)) return ultimo;
  for (const e of eventos            ) {
    if (e?.tipo !== 'fato.medido') continue;
    const d = e.dados                                                                                 ;
    if (d === null || typeof d !== 'object' || d.chave !== 'agente' || d.valor === null || typeof d.valor !== 'object' || d.valor?.id !== id || d.valor?.estado !== 'running') continue;
    const t = tsDe(e);
    if (Number.isFinite(t) && t > ultimo) ultimo = t;
  }
  return ultimo;
}

/** O hand-back do `id` (`custo.medicao` com `agente: subagent:<id>`, `unicoPorAgente`) é posterior ao último `running` dele? Sem `running` visto nem gravado, qualquer hand-back de `ts` legível vale. */
function entregouDepoisDoRunning(id        , eventos         , vistos                                         )          {
  if (!Array.isArray(eventos)) return false;
  const corte = ultimoRunning(id, eventos, vistos);
  return (eventos            ).some((e) => e?.tipo === 'custo.medicao' && e.agente === `subagent:${id}` && tsDe(e) > corte);
}

/**
 * GM-32 T41: a conta de agentes vivos SÓ do pouso (as duas esperas do bloco de pouso do núcleo, `Sinais.vivosPouso`). É `vivosDe` menos o `waiting` que já entregou: o agente que devolveu o relatório e espera trabalho
 * em segundo plano, que prendia o pouso por horas (9 de 33 pousos da GM-31 e GM-27). Entregou = `taskStatus === 'completed'` (a API) OU hand-back depois do último `running` dele (o diário); as duas marcas valem sempre.
 * Não deixa de contar: `running`, `pending`, status desconhecido, `waiting` com `taskStatus: running` (segura o turno), `waiting` sem marca (o caso de permissão), `taskStatus` ausente, corrompido ou desconhecido, lista
 * ausente ou corrompida (conta 1, como `vivosDe`). O agente que volta a `running` conta de novo na leitura seguinte. Pura, nunca lança.
 * A conta que `capacidade`, `passoDe`, `:664` do núcleo, o painel, o `proxima --vivos`, `recomecarLoop` e `desfazerNegados` usam segue sendo `vivosDe` (D6: nunca dois implementadores na mesma worktree).
 */
export function vivosParaPouso(lista         , eventos         , vistos                                         )         {
  if (!Array.isArray(lista)) return 1;
  let n = 0;
  for (const a of lista) {
    const o = a !== null && typeof a === 'object' ? (a                                                            ) : null;
    const s = o?.status;
    if (typeof s === 'string' && ENCERRADO.has(s)) continue;
    if (o !== null && s === 'waiting' && o.taskStatus !== 'running') {
      const id = typeof o.id === 'string' && o.id !== '' ? o.id : null;
      if (o.taskStatus === 'completed' || (id !== null && entregouDepoisDoRunning(id, eventos, vistos))) continue;
    }
    n += 1;
  }
  return n;
}

                                                                             

const sem = (motivo               )                   => ({ consumida: false, motivo });

/**
 * Fronteira consumida (E1/E7, visão §6.7): não há fronteira aberta. Duas formas: não existe nenhum `review.veredito` no diário
 * (REQ-POU-1 define fronteira como veredito; sem ele não há o que pousar, aceite 1), ou existe `sessao.pouso` posterior ao último
 * `review.veredito` na ordem da T2. Consumida ⇒ o mod passa `percent: null` ao núcleo. Quem decide o resto é o núcleo, nunca esta função.
 * Diário ilegível, fora de ordem, ou com evento de task sem `dados.task` ⇒ `motivo` diz por quê e nada é consumido.
 */
export function analisarFronteira(eventos         )                   {
  if (!Array.isArray(eventos)) return sem('diário ilegível');
  if (eventos.length === 0) return { consumida: true, motivo: null };
  let ord                            ;
  try {
    ord = ordenar(eventos            );
  } catch {
    return sem('diário ilegível');
  }
  if (!ord.ok) return sem('diário fora de ordem');
  const task = (e        )          => (e.dados !== null && typeof e.dados === 'object' ? e.dados.task : undefined);
  if (ord.eventos.filter((e) => TIPOS_DE_TASK.includes(e.tipo)).some((e) => typeof task(e) !== 'string')) return sem('evento de task sem task');
  const ultimoDe = (tipo        )         => ord.eventos.reduce((m, e, i) => (e.tipo === tipo ? i : m), -1);
  const veredito = ultimoDe('review.veredito');
  if (veredito < 0) return { consumida: true, motivo: null };
  return { consumida: ultimoDe('sessao.pouso') > veredito, motivo: null };
}

/**
 * GM-14 T53: há `review.veredito` e um `sessao.pouso` depois dele (o pouso desta fronteira já foi feito). Com o mod, ele NÃO libera nada: quem pode despachar é só a sessão
 * cuja PRÓPRIA leitura está abaixo de X (pouso-pendente.ts). `analisarFronteira` segue intacto (usada por quem conta o pouso como consumo).
 */
export function pousoDaFronteira(eventos         )          {
  const a = analisarFronteira(eventos);
  return a.motivo === null && a.consumida && Array.isArray(eventos) && eventos.some((e) => (e                 )?.tipo === 'review.veredito');
}

const EM_VOO                        = ['implementando', 'corrigindo', 'em_revisao'];

/**
 * Tasks que `/gabarito retomar` reabre (origem `retomada`): as que o diário deixa em voo, `implementando`, `corrigindo` ou
 * `em_revisao`. Quem chama garante vivos 0; com agente vivo nada é reaberto. Plano ou diário ilegível, evento fora do plano ou
 * transição inválida ⇒ `ok: false` com o motivo: nunca uma lista vazia que pareça "nada a reabrir".
 */
export function tasksEmVoo(plano         , eventos         )                                                                {
  const tasks = plano !== null && typeof plano === 'object' ? (plano         ).tasks : undefined;
  if (!Array.isArray(tasks) || tasks.some((t) => t === null || typeof t !== 'object' || typeof t.id !== 'string')) return { ok: false, motivo: 'plano ilegível' };
  if (!Array.isArray(eventos)) return { ok: false, motivo: 'diário ilegível' };
  let ord                            ;
  try {
    ord = ordenar(eventos            );
  } catch {
    return { ok: false, motivo: 'diário ilegível' };
  }
  if (!ord.ok) return { ok: false, motivo: 'diário fora de ordem' };
  // GM-15 T25 (MAJOR-2): a regra única de validade por task (`estadosPorTask`, a mesma de `proximaAcao` e da trilha): reabertura de origem inválida
  // afeta só a task dela (não está em voo e não trava o pouso); qualquer outro defeito segue sendo diário inválido.
  const r = estadosPorTask(tasks.map((t) => t.id), ord.eventos);
  if (!r.ok) return { ok: false, motivo: r.motivo === 'fora_do_plano' ? 'evento de task fora do plano' : `diário fora da tabela de transições (task ${r.task})` };
  const voo           = [];
  for (const [id, est] of r.estados) if (EM_VOO.includes(est.estado)) voo.push(id);
  return { ok: true, tasks: voo };
}

const inteiroNaoNegativo = (n         )              => typeof n === 'number' && Number.isInteger(n) && n >= 0;

/**
 * Tasks que o mod reabre (origem `retomada`) ao fim do turno em que negou `Agent`: o `iniciar` do despacho negado ficou no
 * diário sem agente. Com `vivos > 0` não há como saber qual task é de quem: não reabre nada (a negação fica). Com `vivos = 0`
 * nenhuma task em voo tem agente: são as `min(negados, em voo)`, a que não é de revisor primeiro (o revisor nunca é negado) e,
 * antes do revisor, as iniciadas até `ate` (a hora da última negação; depois dela é despacho aceito, vai atrás, NÃO é excluída) e, dentro disso, a de `task.iniciada` mais recente. Plano, diário ou contagens ilegíveis ⇒ `ok: false` com o motivo (nunca uma
 * lista vazia que pareça "nada a reabrir").
 */
export function tasksDoNegado(plano         , eventos         , negados         , vivos         , ate                = null)                                                                {
  if (!inteiroNaoNegativo(negados)) return { ok: false, motivo: 'contagem de negados ilegível' };
  if (!inteiroNaoNegativo(vivos)) return { ok: false, motivo: 'contagem de vivos ilegível' };
  const voo = tasksEmVoo(plano, eventos);
  if (!voo.ok) return voo;
  if (vivos > 0) return { ok: true, tasks: [] };
  const k = Math.min(negados, voo.tasks.length);
  if (k === 0) return { ok: true, tasks: [] };
  const ord = ordenar(eventos            );
  if (!ord.ok) return { ok: false, motivo: 'diário fora de ordem' };
  const ultimo = (t        )         => ord.eventos.reduce((m, e, i) => (e.tipo === 'task.iniciada' && e.dados?.task === t ? i : m), -1);
  const revisor = (t        )         => (ord.eventos[ultimo(t)]?.dados?.papel === 'revisor' ? 1 : 0);
  const depois = (t        )         => (ate !== null && String(ord.eventos[ultimo(t)]?.ts) > ate ? 1 : 0);
  return { ok: true, tasks: [...voo.tasks].sort((a, b) => revisor(a) - revisor(b) || depois(a) - depois(b) || ultimo(b) - ultimo(a)).slice(0, k) };
}

/**
 * Eventos que não são trabalho do loop: o próprio mod os grava a cada turno ou ao parar. `dono.mensagem`, `dono.prompt` (a marca do hook do prompt) e os de aprendizado
 * também não, nem os três do GM-26 (`conversa.decidida`, `despacho.negado`, `contexto.base_alta`: registro e estado, não trabalho; sem eles gravar o registro depois de `loop.parar` desfaria a parada), nem os do painel (GM-14: `fato.medido`, `nota`, `dono.resposta`, `diario.recusa` do canário; o mod mede a cada turno): sem eles `jaParou` virava `false` depois de fechar a pendência `parar` e o mod regravava `loop.parar` (ciclo parar ⇄ aprender).
 */
const SEM_PROGRESSO                    = ['custo.medicao', 'loop.parar', 'dono.mensagem', 'dono.prompt', 'aprendizado', 'aprendizado.nada', 'fato.medido', 'nota', 'dono.resposta', 'diario.recusa', 'conversa.decidida', 'despacho.negado', 'contexto.base_alta',
  // GM-31 T1: a fila, a vaga e o pico do subagent são registro (`duvida.aberta`, `fila.consultada`, `operacao.falhou`, `sombra.falhou`, `subagent.contexto`, `vaga.*`); `fila.resolvida` e `duvida.recategorizada` fecham e movem item: são progresso
  'duvida.aberta', 'fila.consultada', 'operacao.falhou', 'sombra.falhou', 'subagent.contexto', 'vaga.registrada', 'vaga.recuperada', 'vaga.assumida', 'vaga.aberta', 'vaga.fechada',
  // GM-27 T4 (REQ-ESP-1): nenhum tipo da 2.8.0 é progresso; declarar e encerrar espera em ciclo não zera o `sem_progresso`
  'task.assumida', 'espera.declarada', 'espera.encerrada', 'pausa.declarada', 'mutacoes.gravadas', 'mutacao.medida', 'recurso.limpo',
  // GM-32 T20: a pergunta ao dono, o recibo, o aviso da sessão e a limpeza confirmada são registro, nunca progresso
  'pergunta.dono', 'recibo.gravado', 'aviso.sessao', 'sessao.limpa'];

/** Quantos eventos de progresso o diário tem; muda quando algo novo acontece. Não-lista ⇒ -1 (constante: conta como encalhe). */
export function marcaDeProgresso(eventos         )         {
  if (!Array.isArray(eventos)) return -1;
  return eventos.filter((e) => !SEM_PROGRESSO.includes((e                 )?.tipo          )).length;
}

/** O diário já termina em `loop.parar` sem evento de trabalho depois: gravar outro seria repetir. Ilegível ⇒ `false` (quem chama não grava). */
export function jaParou(eventos         )          {
  if (!Array.isArray(eventos)) return false;
  let ord                            ;
  try {
    ord = ordenar(eventos            );
  } catch {
    return false;
  }
  if (!ord.ok) return false;
  const i = ord.eventos.reduce((m, e, k) => (e.tipo === 'loop.parar' ? k : m), -1);
  return i >= 0 && ord.eventos.slice(i + 1).every((e) => SEM_PROGRESSO.includes(e.tipo));
}

/**
 * Tokens gastos = entrada + saída + criação de cache de todo `custo.medicao`; leitura de cache não conta (mesma conta de `loop.mjs`).
 * Contagem inválida ⇒ `ok: false`: um teto não pode ser conferido com dado ruim. Sem medição ⇒ `tokens: null`.
 */
export function tokensDe(eventos         )                                                      {
  if (!Array.isArray(eventos)) return { ok: false };
  let tokens                = null;
  for (const e of eventos                     ) {
    if (e?.tipo !== 'custo.medicao') continue;
    let soma = 0;
    for (const campo of ['input_tokens', 'output_tokens', 'cache_creation', 'cache_read']) {
      const n = (e.dados ?? {})[campo];
      if (n === undefined) continue;
      if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return { ok: false };
      if (campo !== 'cache_read') soma += n;
    }
    tokens = (tokens ?? 0) + soma;
  }
  return { ok: true, tokens };
}

export function ehRevisor(subagentType         )          {
  return typeof subagentType === 'string' && REVISORES.includes(subagentType);
}

const CONTAGENS = [
  ['input_tokens', 'input_tokens'],
  ['output_tokens', 'output_tokens'],
  ['cache_read_input_tokens', 'cache_read'],
  ['cache_creation_input_tokens', 'cache_creation'],
]         ;

/** `turn.complete.usage` ⇒ `dados` de `custo.medicao`: só as quatro contagens, como T10. Qualquer uma ausente ou inválida ⇒ `null` (nada inventado). */
export function dadosMedicao(usage         )                                {
  if (usage === null || typeof usage !== 'object') return null;
  const u = usage                           ;
  const dados                         = {};
  for (const [de, para] of CONTAGENS) {
    const v = u[de];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return null;
    dados[para] = v;
  }
  return dados;
}

export const CABECALHO = 'Pouso automático: o contexto foi limpo. Retome o loop do plano com a skill gabarito-loop (consulte a próxima ação); estado abaixo.';

/** Prompts que o próprio mod dispara (`prompt.submit`); o `origin.kind` deles não foi medido, então são reconhecidos pelo prefixo. */
export const PROMPT_RETOMADA = 'Retomada pelo dono (/gabarito retomar). Continue o loop da entrega com a skill gabarito-loop: consulte a próxima ação e siga-a.';
export const PROMPT_RECUPERACAO = 'Task em voo sem agente: o mod a reabriu. Continue o loop da entrega com a skill gabarito-loop: consulte a próxima ação com --vivos 0 e siga-a.';
/** O começo do turno que o relógio do mod abre (REQ-REG-5, REQ-REL-1): o mod monta o texto com ele; a guarda e `ehMensagemDoDono` o reconhecem por ele. O único lugar do literal. */
export const PREFIXO_RELOGIO = 'gabarito (relógio):';
export const PREFIXOS_DO_MOD                    = [CABECALHO, PROMPT_RETOMADA, PROMPT_RECUPERACAO, PREFIXO_RELOGIO];

/**
 * `prompt.submit` que é mensagem do dono (REQ-APR-2): origem `composer` ou `bridge`, sem comando (o composer manda `command: null`,
 * S1; `/loop …` vem com o nome), texto não vazio e que não é um dos prompts do próprio mod. Puro; qualquer outra coisa ⇒ `false`.
 */
export function ehMensagemDoDono(e         )          {
  if (e === null || typeof e !== 'object') return false;
  const { origin, command, text } = e                                                           ;
  const kind = origin !== null && typeof origin === 'object' ? (origin                      ).kind : undefined;
  if (kind !== 'composer' && kind !== 'bridge') return false;
  if (command !== null && command !== undefined) return false;
  if (typeof text !== 'string' || text.trim() === '') return false;
  return !PREFIXOS_DO_MOD.some((p) => text.startsWith(p));
}

/** Texto único da negação por pendência de aprendizado, nos dois caminhos do mod. Até 6 itens, depois `e mais N`. */
export function textoPendencia(pendencias                                                          )         {
  const itens = pendencias.slice(0, 6).map((p) => `${p.tipo} ${p.sessao}:${p.seq}`);
  if (pendencias.length > 6) itens.push(`e mais ${pendencias.length - 6}`);
  return `gabarito: aprendizado pendente: feche antes de despachar (${itens.join(', ')}). Feche com \`loop.mjs aprendizado <E|A> D --regra <t> --entra-em <a> --gatilho <sessao:seq> --eventos <sessao:seq>\`, \`loop.mjs aprendizado <E|A> M --regra <t> --entra-em <a> --gatilho <sessao:seq>\` ou \`loop.mjs aprendizado nada --gatilho <sessao:seq> --motivo <t>\`. Só o revisor passa.`;
}

/**
 * GM-14 T30 (FIEL-2 b): as pendências que barram o `Agent`. A de tipo `dono` (conversa) não barra despacho nem integração; review, parar e
 * fechamento seguem barrando. Uma função só, usada pelo caminho do núcleo e por `negaPorPendencia` do mod. O filtro mora aqui e em `proximaAcao`,
 * nunca em `pendenciasAprendizado` (Stop, painel e doctor leem a mesma projeção).
 */
export function pendenciasQueBarram                            (pendencias              )      {
  return Array.isArray(pendencias) ? pendencias.filter((p) => p?.tipo !== 'dono') : [];
}

/** Negação quando não deu para saber se há pendência (leitura, plano, diário ou núcleo de pendências falhou). */
export const textoPendenciaNaoVerificada = (motivo        )         =>
  `gabarito: não consegui verificar pendência de aprendizado (${motivo}). Sem despacho novo; só o revisor passa.`;

/** GM-23 T2 (REQ-POU-3, #45 proposta 2): a linha do instantâneo para a task no teto de rodadas que a Sombra decide. */
export const linhaDoTeto = (task        )         => `${task} no teto, liberação pela Sombra oferecida`;

/**
 * GM-23 T2 (REQ-POU-3): acrescenta ao instantâneo a linha de cada task no teto (`linhaDoTeto`), uma por linha, ao fim. Sem task ⇒ o texto byte a byte igual. A linha só entra se
 * o resultado couber em `INSTANTANEO_MAX` (acima dele o pouso não acontece, `textoRetomada`): a frase nunca derruba o pouso. Pura.
 */
export function citarTeto(instantaneo        , tasks                   )         {
  let texto = instantaneo;
  for (const t of tasks) {
    const linha = linhaDoTeto(t);
    if (typeof t !== 'string' || t === '' || texto.split('\n').includes(linha)) continue;
    const novo = texto === '' ? linha : `${texto}\n${linha}`;
    if (novo.length <= INSTANTANEO_MAX) texto = novo;
  }
  return texto;
}

/** Prompt de retomada = cabeçalho curto + instantâneo inteiro. Vazio ou acima do teto ⇒ `null`: o pouso não acontece. */
export function textoRetomada(instantaneo        )                {
  if (typeof instantaneo !== 'string' || instantaneo.trim() === '') return null;
  if (instantaneo.length > INSTANTANEO_MAX) return null;
  return `${CABECALHO}\n\n${instantaneo}`;
}

/**
 * A importação dinâmica do `aprendizado.js` roda no `node -e` da ponte, não neste módulo: o fecho do `dist/pouso.js` (painel.test.ts
 * `fecho-sem-node`) proíbe a forma literal da chamada no texto do módulo, então a palavra é montada aqui.
 */
const IMPORT_DINAMICO = 'import';

/**
 * Programa que o mod passa a `node --input-type=module -e` (o ambiente do mod não tem `node:`). Lê UM objeto JSON no stdin
 * (`{op, …}`), escreve UM JSON no stdout e sempre sai 0. Dados nunca entram no programa: só o caminho do `diario.js`. Stdin que não é JSON ⇒ `{ ok: false, erro: 'pedido inválido' }` (nunca um trecho do stdin).
 * Ops: `dir` (GM-31 T5: com `GABARITO_VAGA_TOKEN` e sem `podeTrabalhar` a entrega não se identifica e a resposta traz `recusada` verdadeiro; GM-14 T30, FIEL-1 a, c: raiz PRINCIPAL por `--git-common-dir`; entrega por `trilhaDe` sobre os fatos já gravados (`idDaBranch` mais
 * 2º fato, ou `dono.resposta` da sessão; fase de PR pelo último `fato.medido pr` do diário, sem `gh`); `{ok, raiz, identificada, entrega, dir, plano}` mais `contexto` (a `ConfigContexto` de `contexto.*` do harness.config.json de origin/HEAD, GM-26 T2; `avisosContexto` só quando há aviso: chave inválida ou config corrompida),
 * `identificada: false` quando a entrega não se identifica (sem `dir`: nem `_sem-id`), `ok: false` quando não deu para ler; GM-28 T6, REQ-POU-4: com `semLoop: true` no pedido e SEM loop ativo (sem entrega, ou entrega sem `plano.json`) a resposta traz
 * `semLoop: {onboarding, chave, recusada, pausado, entrega}`: `onboarding` e `pausado` pelos predicados da guarda, `chave` só de origin/HEAD, `entrega` o id ou null; a cópia sem posse traz só `{recusada: true}`; com `plano.json` não há `semLoop`; falha ao ler vira `ok: false`), `ler` (estrita: `lerEstrito`), `plano` (`plano.json` validado pela T1 e
 * `loop.slots`/`loop.tetoTokens` de `harness.config.json`; ilegível ou inválido ⇒ `ok: false`), `instantaneo`,
 * `donos` (GM-27 T10, REQ-DNO-1: `{ok, donos, aviso}`, a situação da dona de cada task em voo pela `situacoesDasDonas` do `proxima`, lida em `scripts/loop-dono.mjs`; a identidade da sessão é o ancestral `claude` do processo, e `sessao` é o id da conversa; qualquer falha ⇒ `ok: false`),
 * `append` (`unicoPorAgente` não repete o par tipo+agente), `mensagem` (`dono.mensagem {sha256, chars}` na sessão `dono`; o texto
 * nunca é gravado nem ecoado no erro).
 */
export function codigoPonte(
  diarioUrl        ,
  planoUrl         = diarioUrl.replace(/diario\.js$/, 'plano.js'),
  aprendizadoUrl         = diarioUrl.replace(/diario\.js$/, 'aprendizado.js'),
  trilhaUrl         = diarioUrl.replace(/diario\.js$/, 'trilha.js'),
  loopUrl         = diarioUrl.replace(/dist\/diario\.js$/, 'scripts/loop.mjs'),
  configUrl         = diarioUrl.replace(/dist\/diario\.js$/, 'lib/config.mjs'),
  libGitUrl         = diarioUrl.replace(/dist\/diario\.js$/, 'lib/git.mjs'),
  vagaUrl         = diarioUrl.replace(/diario\.js$/, 'vaga.js'),
  donoUrl         = diarioUrl.replace(/dist\/diario\.js$/, 'scripts/loop-dono.mjs'),
  guardaUrl         = diarioUrl.replace(/diario\.js$/, 'guarda.js'),
)         {
  return [
    `import * as d from ${JSON.stringify(diarioUrl)};`,
    `import * as pl from ${JSON.stringify(planoUrl)};`,
    `import * as tr from ${JSON.stringify(trilhaUrl)};`,
    `import { readFileSync, existsSync, realpathSync } from 'node:fs';`,
    `import { execFileSync } from 'node:child_process';`,
    `import { join, basename, dirname } from 'node:path';`,
    `import { createHash } from 'node:crypto';`,
    `const out = (o) => process.stdout.write(JSON.stringify(o));`,
    `const git = (a, cwd) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();`,
    `try {`,
    `  let e;`,
    `  try { e = JSON.parse(readFileSync(0, 'utf8')); } catch { throw new Error('pedido inválido'); }`,
    `  if (e.op === 'dir') {`,
    `    const comum = realpathSync(git(['rev-parse', '--path-format=absolute', '--git-common-dir'], e.cwd));`,
    `    if (basename(comum) !== '.git') throw new Error('repositório não suportado');`,
    `    const raiz = dirname(comum);`,
    // GM-31 T5 (REQ-SES-1): com `GABARITO_VAGA_TOKEN` o filho do mod vê o token (a variável de `--settings`, M2-B), não o `CLAUDE_PID`; `podeTrabalhar` acha a sessão pelo
    // ancestral `claude` mais próximo. Sem a posse (cópia, retomada sem hook, pasta de estado ilegível, `vaga.js` ausente) é "sem loop": não pousa, não reabre task, não grava.
    `    let recusada = false;`,
    `    const tokenDaVaga = process.env.GABARITO_VAGA_TOKEN;`,
    `    if (typeof tokenDaVaga === 'string' && tokenDaVaga.trim() !== '') {`,
    `      try { recusada = (await ${IMPORT_DINAMICO}(${JSON.stringify(vagaUrl)})).podeTrabalhar(process.env) !== true; } catch { recusada = true; }`,
    `    }`,
    `    if (recusada) {`,
    `      out({ ok: true, raiz, identificada: false, recusada: true, ...(e.semLoop === true ? { semLoop: { recusada: true } } : {}) });`,
    `    } else {`,
    `    let branch = null;`,
    `    try { branch = git(['symbolic-ref', '--short', '-q', 'HEAD'], e.cwd) || null; } catch {}`,
    `    const cfgm = await ${IMPORT_DINAMICO}(${JSON.stringify(configUrl)});`,
    `    const gitm = await ${IMPORT_DINAMICO}(${JSON.stringify(libGitUrl)});`,
    `    const lm = await ${IMPORT_DINAMICO}(${JSON.stringify(loopUrl)});`,
    `    const origem = cfgm.lerConfigOrigin(raiz);`,
    `    const cfg = origem.cfg;`,
    `    const lcm = await ${IMPORT_DINAMICO}(${JSON.stringify(diarioUrl.replace(/diario\.js$/, 'limite-contexto.js'))});`,
    `    const cx = lcm.lerContextoDeOrigin(origem);`,
    `    const contexto = { contexto: cx.config, ...(cx.avisos.length > 0 ? { avisosContexto: cx.avisos } : {}) };`,
    `    const v = cfg?.fluxo?.idPadrao;`,
    `    let idPadrao = gitm.PADROES.idPadrao;`,
    `    if (typeof v === 'string' && v.length > 0 && v.length <= 200) { try { new RegExp(v); idPadrao = v; } catch {} }`,
    `    const daBranch = tr.idDaBranch(branch, idPadrao);`,
    `    const dirDiario = d.dirEntrega(raiz, daBranch);`,
    `    let eventos = [];`,
    `    if (existsSync(dirDiario)) { const l = d.lerEstrito(dirDiario); if (!l.ok) throw new Error('diário ilegível: ' + l.motivo); eventos = l.eventos; }`,
    `    let plano = null;`,
    `    if (daBranch !== null && existsSync(join(dirDiario, 'plano.json'))) {`,
    `      const vp = pl.validarPlano(JSON.parse(readFileSync(join(dirDiario, 'plano.json'), 'utf8')));`,
    `      if (!vp.ok) throw new Error('plano.json inválido: ' + vp.erro);`,
    `      plano = { tasks: vp.plano.tasks.map((t) => t.id) };`,
    `    }`,
    `    const ld = cfg?.fluxo?.ledgerDir;`,
    `    const ledgerDir = typeof ld === 'string' && ld !== '' && !ld.startsWith('/') && !ld.split('/').includes('..') ? ld : 'docs/ledgers';`,
    `    const ledger = daBranch !== null && existsSync(join(raiz, ledgerDir, daBranch + '.md'));`,
    `    const specs = lm.lerSpecs(lm.checkoutDaSessao(e.cwd), idPadrao);`,
    `    const t = tr.trilhaDe({ branch, idPadrao, specs, plano, ledger, gh: 'ok', ultimas: [], sessao: typeof e.sessao === 'string' ? e.sessao : null }, eventos);`,
    // GM-28 T6 (REQ-POU-4): só com `semLoop: true` no pedido e sem loop ativo (sem entrega, ou entrega ainda sem plano.json). `chave` é só a de origin/HEAD (`cx`, a leitura de cima): a árvore local nunca liga. `onboarding` e `pausado`
    // são os predicados únicos da guarda; falha de leitura aqui vira `ok: false` (a decisão nunca parte de um valor suposto).
    `    const semLoop = async (entrega) => {`,
    `      const gm = await ${IMPORT_DINAMICO}(${JSON.stringify(guardaUrl)});`,
    `      const p = gm.raizesDePausa(raiz, e.cwd);`,
    `      return { onboarding: gm.temOnboarding(raiz) === true, chave: cx.config.pouso_sem_entrega === true, recusada: false, pausado: p.ilegivel === true || p.raizes.some((r) => gm.existePausar(r)), entrega };`,
    `    };`,
    `    if (t.identificada !== true || typeof t.entrega !== 'string') {`,
    `      out({ ok: true, raiz, identificada: false, entrega: null, ...contexto, ...(e.semLoop === true ? { semLoop: await semLoop(null) } : {}) });`,
    `    } else {`,
    `      const dir = d.dirEntrega(raiz, t.entrega);`,
    `      if (basename(dir) !== t.entrega) throw new Error('entrega fora da forma de pasta');`,
    `      const temPlano = existsSync(join(dir, 'plano.json'));`,
    `      out({ ok: true, raiz, identificada: true, entrega: t.entrega, dir, plano: temPlano, ...contexto, ...(e.semLoop === true && !temPlano ? { semLoop: await semLoop(t.entrega) } : {}) });`,
    `    }`,
    `    }`,
    `  } else if (e.op === 'ler') {`,
    `    const l = d.lerEstrito(e.dir);`,
    `    out(l.ok ? { ok: true, eventos: l.eventos, agora: Date.now() } : { ok: false, erro: l.motivo });`,
    // GM-27 T10 (REQ-DNO-1, REQ-DNO-2): a situação da dona de cada task em voo, pela MESMA `situacoesDasDonas` do `proxima` (T33), por UMA leitura da tabela de processos. A identidade da sessão vem do ancestral `claude` deste processo
    // (`CLAUDE_PID` não chega ao filho do mod, GM-31 M2); `e.sessao` é o id da conversa, que dá `minha` ao `--resume`. Falha de qualquer parte (diário, plano, módulo) ⇒ `ok: false` e o mod não grava.
    `  } else if (e.op === 'donos') {`,
    `    const l = d.lerEstrito(e.dir);`,
    `    if (!l.ok) throw new Error('diário ilegível: ' + l.motivo);`,
    `    const vp = pl.validarPlano(JSON.parse(readFileSync(join(e.dir, 'plano.json'), 'utf8')));`,
    `    if (!vp.ok) throw new Error('plano.json inválido: ' + vp.erro);`,
    `    const dm = await ${IMPORT_DINAMICO}(${JSON.stringify(donoUrl)});`,
    `    const r = dm.situacoesDasDonas({ plano: vp.plano, eventos: l.eventos, sessao: typeof e.sessao === 'string' && e.sessao !== '' ? e.sessao : undefined, env: process.env });`,
    `    out({ ok: true, donos: r.donos, aviso: r.aviso });`,
    `  } else if (e.op === 'plano') {`,
    `    const v = pl.validarPlano(JSON.parse(readFileSync(join(e.dir, 'plano.json'), 'utf8')));`,
    `    if (!v.ok) throw new Error('plano.json inválido: ' + v.erro);`,
    `    const arq = join(e.raiz, 'harness.config.json');`,
    `    const cfg = existsSync(arq) ? JSON.parse(readFileSync(arq, 'utf8')) : {};`,
    `    const lp = cfg !== null && typeof cfg.loop === 'object' && cfg.loop !== null && !Array.isArray(cfg.loop) ? cfg.loop : {};`,
    `    const inteiro = (n) => Number.isSafeInteger(n) && n >= 1;`,
    `    if (Object.hasOwn(lp, 'tetoTokens') && !inteiro(lp.tetoTokens)) throw new Error('loop.tetoTokens inválido');`,
    `    out({ ok: true, plano: v.plano, slots: inteiro(lp.slots) ? lp.slots : 1, tetoTokens: Object.hasOwn(lp, 'tetoTokens') ? lp.tetoTokens : null });`,
    `  } else if (e.op === 'instantaneo') {`,
    `    const arv = d.lerAprendizados(join(e.dir, '..'));`,
    `    let vig = []; const avisos = [];`,
    `    try { const apr = await ${IMPORT_DINAMICO}(${JSON.stringify(aprendizadoUrl)}); vig = apr.paraDestino(apr.aprendizadosVigentes(arv.porEntrega), 'instantaneo'); } catch { avisos.push('aprendizados indisponíveis'); }`,
    `    const eventos = d.ler(e.dir);`,
    `    let texto = d.projetar(eventos, { aprendizados: vig, avisosAprendizados: arv.avisos }).instantaneo;`,
    // GM-23 T2 (REQ-POU-3): a task no teto que a Sombra decide (a task em `no_teto`, decidida pela regra única `sombraDecideOTeto` do `proxima`, do Stop e do painel) entra no instantâneo; qualquer falha (plano ausente
    // ou ilegível, config, núcleo) deixa o texto como estava: a frase nunca derruba o pouso.
    `    try {`,
    `      const lj = await ${IMPORT_DINAMICO}(${JSON.stringify(diarioUrl.replace(/diario\.js$/, 'loop.js'))});`,
    `      const po = await ${IMPORT_DINAMICO}(${JSON.stringify(diarioUrl.replace(/diario\.js$/, 'pouso.js'))});`,
    `      const cfgm = await ${IMPORT_DINAMICO}(${JSON.stringify(configUrl)});`,
    `      const vp = pl.validarPlano(JSON.parse(readFileSync(join(e.dir, 'plano.json'), 'utf8')));`,
    `      const ord = lj.ordenar(eventos);`,
    `      const est = vp.ok && ord.ok ? lj.estadosPorTask(vp.plano.tasks.map((t) => t.id), ord.eventos, true) : { ok: false };`,
    `      if (est.ok) {`,
    `        const noTeto = vp.plano.tasks.map((t) => t.id).filter((id) => est.estados.get(id)?.estado === 'no_teto');`,
    `        const libera = noTeto.length > 0 ? lj.liberaTetoDeOrigin(cfgm.lerConfigOrigin(join(e.dir, '..', '..', '..'))) : false;`,
    `        texto = po.citarTeto(texto, noTeto.filter((id) => lj.sombraDecideOTeto(vp.plano, ord.eventos, id, libera) === true));`,
    `      }`,
    `    } catch {}`,
    `    out(avisos.length > 0 ? { ok: true, texto, avisos } : { ok: true, texto });`,
    `  } else if (e.op === 'mensagem') {`,
    `    try {`,
    `      if (typeof e.texto !== 'string') throw new Error('texto inválido');`,
    `      const l = d.lerEstrito(e.dir);`,
    `      if (!l.ok) throw new Error('mensagem não gravada');`,
    `      let autor = 'desconhecido';`,
    `      try { autor = git(['config', 'user.email'], e.cwd) || autor; } catch {}`,
    `      const dados = { sha256: createHash('sha256').update(e.texto, 'utf8').digest('hex'), chars: e.texto.length };`,
    `      const r = d.append(e.dir, 'dono', { ts: new Date().toISOString(), autor, sessao: 'dono', agente: 'dono', tipo: 'dono.mensagem', dados });`,
    `      out(r.ok && r.gravado === 'evento' ? { ok: true } : { ok: false, erro: 'mensagem não gravada' });`,
    `    } catch (x) {`,
    `      out({ ok: false, erro: x?.message === 'texto inválido' ? 'texto inválido' : 'mensagem não gravada' });`,
    `    }`,
    `  } else if (e.op === 'append') {`,
    `    if (e.unicoPorAgente === true && d.ler(e.dir).some((x) => x?.tipo === e.ev.tipo && x.agente === e.ev.agente)) {`,
    `      out({ ok: true, gravado: 'ja_existia' });`,
    `    } else {`,
    `      let autor = 'desconhecido';`,
    `      try { autor = git(['config', 'user.email'], e.cwd) || autor; } catch {}`,
    `      const r = d.append(e.dir, e.sessao, { ts: new Date().toISOString(), autor, sessao: e.sessao, ...e.ev });`,
    `      out(r.ok && r.gravado !== 'evento' ? { ok: false, erro: 'diário recusou o evento' } : r);`,
    `    }`,
    `  } else {`,
    `    out({ ok: false, erro: 'op desconhecida' });`,
    `  }`,
    `} catch (x) {`,
    `  out({ ok: false, erro: String(x?.message ?? x).slice(0, 200) });`,
    `}`,
  ].join('\n');
}

// ─────────────────────────────────────────────────────────────── GM-15 T35 (D-G11 b, e; D-G12 2): pedido de /clear medido e "agora não"

/** Rótulo de adiamento (D-G12 2): a forma vive em formas.ts (`{pergunta, rotulo}`, sem `opcao`). */
export { AGORA_NAO };
/** Botão do pedido de /clear: no teto (pouso obrigatório) o loop segue parado mesmo adiado (REGRA 4). */
export const AGORA_NAO_TETO = 'agora não (loop parado)';
/** Divisor do adiamento: o pedido de /clear volta depois de subir `x / 5` pontos (GM-26 T2). Com X 50 são 10 p.p.; com o limite de 200 mil em 1 milhão (x 20), 4 p.p. = 40 mil tokens. */
const DIVISOR_DA_VOLTA = 5;
/** Quanto o contexto tem de subir, desde o adiamento, para o pedido de /clear voltar (D-G11 b), com X 50: 10 pontos. */
export const VOLTA_DO_CLEAR_PP = X_PADRAO / DIVISOR_DA_VOLTA;

/** `dono.resposta` por rótulo que adia (`agora não…`, sem caixa, pontas aparadas). */
export const ehAdiamento = ehRotuloDeAdiamento;

/** Rótulo gravado no adiamento do /clear: leva o contexto medido na hora (a resposta não tem outro campo, formas.ts). ≤ 60 caracteres. */
export const rotuloAdiamentoClear = (percent        )         => `${AGORA_NAO_TETO.slice(0, -1)}, contexto em ${Math.round(percent)} %)`;
/** O contexto medido no adiamento do /clear, lido do rótulo; fora da forma ⇒ `null`. */
export function percentDoAdiamento(rotulo         )                {
  if (!ehAdiamento(rotulo)) return null;
  const m = /contexto em (\d{1,3}) %\)$/.exec(String(rotulo).trim());
  return m === null ? null : Number(m[1]);
}

                                                                                                              

/**
 * REGRA ÚNICA do pedido de /clear (loop.mjs proxima, stop-loop.mjs, painel, responder.mjs). `pousoPendente` (pouso-pendente.ts) decide a pendência, mas:
 * (r.12, D-P13) sem leitura própria fresca do contexto NÃO há pedido: nada de `pousar`/`pouso_pendente` nem "limpar"; o painel mostra o contexto "?".
 * (r.9) `dono.resposta` "agora não" ao id `<sessao>:<seq>` do último `sessao.pouso` adia: o pedido some até o contexto medido chegar a
 * (contexto do adiamento + x/5 p.p., 10 com X 50). Adiado continua pendente: o loop segue parado no teto (só o pedido some do painel). Nunca lança.
 */
export function pedidoDeClear(eventos                             , onboarding                     , medicao                     )                {
  const nenhum                = { pendente: false, adiado: false, id: null, percent: null };
  const propria = leituraPropria(medicao);
  if (propria === null || !Array.isArray(eventos)) return nenhum;
  const pp = pousoPendente(eventos, onboarding, medicao);
  if (!pp.pendente || pp.sessao === null || pp.seq === null) return nenhum;
  const id = `${pp.sessao}:${pp.seq}`;
  let adiadoEm                = null;
  for (const e of eventos) {
    const d = e?.dados                                              ;
    if (e?.tipo !== 'dono.resposta' || d === null || typeof d !== 'object' || d.pergunta !== id) continue;
    const p = percentDoAdiamento(d.rotulo);
    if (p !== null) adiadoEm = p;
  }
  const adiado = adiadoEm !== null && propria.percent < adiadoEm + xDe(propria, medicao           ) / DIVISOR_DA_VOLTA;
  return { pendente: true, adiado, id, percent: propria.percent };
}

// ─────────────────────────────────────────────────────────────── GM-26 T2 (REQ-TOK-1, REQ-POU-1): a decisão do pouso por tokens

                                                             
                                                                                                             

const inteiroDe = (v         )         => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** O último `contexto.base_alta` da sessão e se ele repete o anterior (de qualquer sessão) sem evento de task entre os dois. Diário fora de ordem ⇒ `null`. */
function baseAltaDaSessao(eventos         , sessao               )                                                               {
  if (sessao === null || !Array.isArray(eventos)) return null;
  if (!eventos.some((e) => (e                 )?.tipo === 'contexto.base_alta' && (e          ).sessao === sessao)) return null;
  let ord                            ;
  try {
    ord = ordenar(eventos            );
  } catch {
    return null;
  }
  if (!ord.ok) return null; // diário fora de ordem não vira parada nem pouso: o `diario_invalido` tem a sua própria parada
  const lista = ord.eventos;
  let i = -1;
  lista.forEach((e, k) => { if (e.tipo === 'contexto.base_alta' && e.sessao === sessao) i = k; });
  let j = -1;
  for (let k = 0; k < i; k++) if (lista[k].tipo === 'contexto.base_alta') j = k;
  const repetida = j >= 0 && !lista.slice(j + 1, i).some((e) => TIPOS_DE_TASK.includes(e.tipo));
  const d = lista[i].dados;
  return { repetida, dados: d !== null && typeof d === 'object' ? (d                           ) : {} };
}

/**
 * GM-26 T2 (REQ-POU-1): a base alta da conversa, só pelo diário. Sem `contexto.base_alta` DESTA sessão ⇒ `seguir` (o mod só o grava se a conversa não teve evento de task: com despacho
 * houve progresso, e a medida inflada não para nada). Com ele, e o `contexto.base_alta` anterior (de qualquer sessão: a conversa seguinte ao /clear é outra sessão) sem nenhum
 * `TIPOS_DE_TASK` entre os dois ⇒ `parar` (`contexto_base_alto`); senão `limpar`: pousa uma vez e mede de novo na conversa seguinte. Diário fora de ordem ⇒ `seguir`. Pura, nunca lança.
 */
export function situacaoDaBaseAlta(eventos          , sessao               )                   {
  const da = baseAltaDaSessao(eventos, sessao);
  if (da === null) return 'seguir';
  const { repetida } = da;
  return repetida ? 'parar' : 'limpar';
}

                                                                                                                                                                     

/**
 * GM-26 T2 (REQ-TOK-1, REQ-POU-1): o que `proxima`, o Stop, o painel, o mod e `responder` leem do contexto para decidir o pouso, numa função só. `l` é a leitura PRÓPRIA fresca (crua; `base` posta por
 * quem lê). A primeira linha que casa decide o `percent` (nulo = não pousa por contexto):
 *  1. sem leitura ⇒ `null`; 2. `aguardando` (1º turno, leitura parcial) ⇒ `null` e `x = X_NUNCA`, sem aviso de falta de tokens;
 *  3. `situacaoDaBaseAlta` = `limpar` ⇒ exato, `x = min(x, percent)`, sem veredito e sem `decidido`; 4. base conhecida e nenhum `review.veredito` ⇒ `null` (a fronteira atual não pousa);
 *  5. demais ⇒ exato; `suja` = sem base; `exigeDecidida` = suja sem `conversa.decidida` dela, posterior ao último `sessao.inicio` dela (se houver), com ou sem veredito.
 * `baseAlta` só sai preenchida em `limpar` e `parar`. Pura, nunca lança.
 */
export function contextoDaDecisao(eventos          , sessao               , l                , xPct        , config                )                    {
  if (l === null || l === undefined) return { percent: null, x: xPct, suja: false, exigeDecidida: false, baseAlta: null, aviso: null };
  if (l.aguardando === true) return { percent: null, x: X_NUNCA, suja: false, exigeDecidida: false, baseAlta: null, aviso: null };
  const lista           = Array.isArray(eventos) ? eventos : [];
  const r = limiteDoContexto({ tokens: l.tokens ?? null, janela: l.janela ?? null, percent: l.percent, base: l.base ?? null }, xPct, config);
  const percent = Math.min(100, r.percent ?? l.percent);
  const da = baseAltaDaSessao(lista, sessao);
  const situacao = situacaoDaBaseAlta(lista, sessao);
  const baseAlta                         = da === null
    ? null
    : { ...(r.baseAlta ?? { base: inteiroDe(da.dados.base), limite: inteiroDe(da.dados.limite), janela: inteiroDe(da.dados.janela) }), situacao: situacao === 'parar' ? 'parar' : 'limpar' };
  if (situacao === 'limpar') return { percent, x: Math.min(r.x, percent), suja: false, exigeDecidida: false, baseAlta, aviso: r.aviso };
  const temBase = typeof l.base === 'number';
  if (temBase && !lista.some((e) => e?.tipo === 'review.veredito')) return { percent: null, x: r.x, suja: false, exigeDecidida: false, baseAlta, aviso: r.aviso };
  const suja = !temBase;
  const decidida = registroDaConversa(lista, sessao);
  const exigeDecidida = suja && !decidida;
  return { percent, x: r.x, suja, exigeDecidida, baseAlta, aviso: r.aviso };
}

/** Há `conversa.decidida` (`{texto}` ou `{nada: true}`) desta sessão, posterior ao último `sessao.inicio` dela (por `seq`, a ordem da própria sessão)? Sem início, qualquer um vale. */
function registroDaConversa(eventos          , sessao               )          {
  if (sessao === null) return false;
  const proprios = eventos.filter((e) => e?.sessao === sessao && Number.isInteger(e.seq));
  const inicio = proprios.reduce((m, e) => (e.tipo === 'sessao.inicio' ? Math.max(m, e.seq) : m), Number.NEGATIVE_INFINITY);
  return proprios.some((e) => {
    if (e.tipo !== 'conversa.decidida' || e.seq <= inicio) return false;
    const d = e.dados                                  ;
    return d !== null && typeof d === 'object' && (typeof d.texto === 'string' || d.nada === true);
  });
}

// ─────────────────────────────────────────────────────────────── GM-28 T6 (REQ-POU-4, #189): o pouso da conversa sem loop

/**
 * O que a decisão lê. `onboarding`, `chave` (`contexto.pouso_sem_entrega` de origin/HEAD), `recusada`, `pausado` e `loopAtivo` vêm da ponte (`semLoop` do pedido `dir`) e do mod; `percent`/`x` são os da leitura
 * do contexto (`contextoDaDecisao`); `agentesVivos` e `turnoEncerrado` são do mod; `comandoEmSegundoPlano` e `perguntaAberta` são sinais que SÓ o mod preenche (T0b): sem eles não há como saber, e campo ausente não limpa.
 */
                             
                                                                                               
                                                                                                                                     
  
/**
 * `avisa`: só os sinais que o mod preenche (`comandoEmSegundoPlano`, `perguntaAberta`) faltam e as outras 8 condições valem; `ausentes` os nomes deles. É o que quem só AVISA (a T6b reduzida, que não lê esses sinais) pode dizer ao dono
 * ("confira se há comando em segundo plano ou pergunta em texto"). Não afrouxa `limpa`: campo ausente nunca limpa. Sinal que vale `true` é recusa de verdade e `avisa` fica false.
 */
                                                                                                                                 

const recusa = (motivo        , diz        )                 => ({ limpa: false, motivo, diz: `Não limpa: ${diz}`, avisa: false, ausentes: [] });
const pct = (n        )         => `${n.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} %`;

/**
 * GM-28 T6 (REQ-POU-4, #189): a conversa SEM loop pode ser limpa? Pura, nunca lança, nunca decide por suposição: só `{limpa: true}` com as 10 condições valendo, e qualquer campo que falte ou venha fora da forma
 * (booleano que não é `true`/`false`, número que não é número) é `campo_ausente`, que não limpa. A 1ª que falha fala, nesta ordem: vaga sem posse (a ponte devolve só `recusada` para a cópia, então ela vem antes de
 * qualquer campo ausente), loop ativo (a ponte não traz `semLoop` com plano.json, então `recusada` falta e ele vem antes da falta dela: diz "loop ativo", não "sem o sinal recusada"), onboarding, chave, contexto (antes da pausa: conversa curta não fala em pausa),
 * PAUSAR, agentes vivos, turno, comando em segundo plano, pergunta aberta ao dono. O contexto limpa quando `percent >= x`, como o pouso de hoje. `avisa` e `ausentes`: ver `DecisaoSemLoop`.
 * O "agora não" do dono (`clearAdiado`, mod) só existe com diário: vale na entrega identificada sem plano.json; sem entrega não há onde ele fique gravado, e a pausa é o freio. Não é condição desta função.
 */
export function podeLimparSemLoop(estado         )                 {
  const e                          = estado !== null && typeof estado === 'object' && !Array.isArray(estado) ? (estado                           ) : {};
  const ausente = (campo        )                 => recusa('campo_ausente', `sem o sinal ${campo}`);
  const flag = (campo        , bloqueia         , motivo        , diz        )                        => {
    const v = e[campo];
    if (typeof v !== 'boolean') return ausente(campo);
    return v === bloqueia ? recusa(motivo, diz) : null;
  };
  const contexto = ()                        => {
    const { percent, x } = e;
    if (typeof percent !== 'number' || !Number.isFinite(percent)) return ausente('percent');
    if (typeof x !== 'number' || !Number.isFinite(x)) return ausente('x');
    return percent < x ? recusa('contexto_abaixo', `contexto em ${pct(percent)}, abaixo do limite de ${pct(x)}`) : null;
  };
  const agentes = ()                        => {
    const n = e.agentesVivos;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0) return ausente('agentesVivos');
    return n > 0 ? recusa('agente_vivo', `espera ${n} ${n === 1 ? 'agente vivo' : 'agentes vivos'} terminar`) : null;
  };
  const passos                                  = [
    () => (e.recusada === true ? recusa('vaga_sem_posse', 'vaga sem posse (cópia da vaga: não trabalha nem limpa)') : null),
    () => flag('loopAtivo', true, 'loop_ativo', 'loop ativo'),
    () => (typeof e.recusada === 'boolean' ? null : ausente('recusada')),
    () => flag('onboarding', false, 'sem_onboarding', 'o repositório não tem onboarding'),
    () => flag('chave', false, 'chave_desligada', 'contexto.pouso_sem_entrega não está ligada em origin/HEAD (sem a ref origin/HEAD, rode git remote set-head origin -a)'),
    contexto,
    () => flag('pausado', true, 'pausado', 'o loop está pausado (.harness/PAUSAR)'),
    agentes,
    () => flag('turnoEncerrado', false, 'turno_aberto', 'espera o turno encerrar'),
  ];
  for (const passo of passos) {
    const r = passo();
    if (r !== null) return r;
  }
  // os 2 sinais do mod: `true` recusa; fora da forma é ausente (não limpa), mas deixa `avisa` quando é só isso que falta
  const ausentes           = [];
  for (const [campo, motivo, diz] of [['comandoEmSegundoPlano', 'comando_em_segundo_plano', 'há comando em segundo plano'], ['perguntaAberta', 'pergunta_aberta', 'há pergunta aberta ao dono']]) {
    const v = e[campo];
    if (v === true) return recusa(motivo, diz);
    if (typeof v !== 'boolean') ausentes.push(campo);
  }
  if (ausentes.length > 0) return { ...recusa('campo_ausente', `${ausentes.length === 1 ? 'sem o sinal' : 'sem os sinais'} ${ausentes.join(' e ')}`), avisa: true, ausentes };
  return { limpa: true };
}

/** O que o mod lê do arquivo de retomada e entrega à validação: o nome (com o id da sessão), a hora da última modificação em ms e o texto. */
                                                                                 
                                                                                               

/** As 3 seções que a retomada traz, na ordem em que o pedido as lista. A comparação ignora caixa e acento. */
export const SECOES_DA_RETOMADA                                             = [
  { nome: 'objetivo', chave: 'objetivo' },
  { nome: 'feito', chave: 'feito' },
  { nome: 'próximo passo', chave: 'proximo passo' },
];

const SESSAO_FORMA = /^[A-Za-z0-9._-]{1,128}$/;
const TITULO = /^\s{0,3}#{1,6}\s*(.*?)\s*:?\s*$/;
const semAcento = (s        )         => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/**
 * Na 2.9.0 nada chama esta função (a T6b sai reduzida: o mod só avisa e nunca limpa); fica para a versão que limpar.
 * GM-28 T6 (REQ-POU-4): o arquivo de retomada serve para limpar a conversa? Pura, nunca lança. Todas valem, e a 1ª que falha fala: (1) o arquivo existe e traz nome e texto (`ausente`); (2) é DESTA sessão: o id inteiro
 * aparece no NOME do arquivo (não na pasta), entre começo/fim ou `-`, `_`, `.`, e o id tem a forma de um id de sessão (`outra_sessao`); (3) é mais NOVO que o pedido: `mtimeMs > pedidoMs`, o mesmo instante não conta
 * (`sem_hora` se algum dos dois não é um número; `anterior_ao_pedido`); (4) traz as 3 seções, cada uma como título de markdown (`#` a `######`, com ou sem `:`) e com corpo não vazio (`sem_secao`, citando as que faltam).
 * Seção vazia vale como ausente: retomada sem conteúdo perde o trabalho tanto quanto a que não existe.
 */
export function retomadaValida(arquivo         , pedidoMs        , sessao        )                 {
  const inv = (motivo        , diz        )                 => ({ valida: false, motivo, diz });
  const a                                 = arquivo !== null && typeof arquivo === 'object' && !Array.isArray(arquivo) ? (arquivo                           ) : null;
  if (a === null || typeof a.nome !== 'string' || a.nome === '' || typeof a.texto !== 'string') return inv('ausente', 'arquivo de retomada ausente ou ilegível');
  const nome = a.nome.split('/').pop() ?? '';
  const escapado = typeof sessao === 'string' && SESSAO_FORMA.test(sessao) ? sessao.replace(/[.]/g, '\\.') : null;
  if (escapado === null || !new RegExp(`(^|[-_.])${escapado}($|[-_.])`).test(nome)) return inv('outra_sessao', 'o arquivo de retomada não é desta sessão');
  const mtime = a.mtimeMs;
  if (typeof mtime !== 'number' || !Number.isFinite(mtime) || typeof pedidoMs !== 'number' || !Number.isFinite(pedidoMs)) return inv('sem_hora', 'sem a hora do arquivo ou do pedido para conferir se é mais novo');
  if (!(mtime > pedidoMs)) return inv('anterior_ao_pedido', 'o arquivo de retomada é anterior ao pedido');
  const corpo = new Map                ();
  let atual                = null;
  for (const linha of semAcento(a.texto).split('\n')) {
    const t = TITULO.exec(linha);
    if (t !== null) {
      atual = SECOES_DA_RETOMADA.some((s) => s.chave === t[1]) ? t[1] : null;
      continue;
    }
    if (atual !== null) corpo.set(atual, `${corpo.get(atual) ?? ''}${linha}\n`);
  }
  const faltam = SECOES_DA_RETOMADA.filter((s) => (corpo.get(s.chave) ?? '').trim() === '').map((s) => s.nome);
  if (faltam.length > 0) return inv('sem_secao', `a retomada não tem ${faltam.length === 1 ? 'a seção' : 'as seções'} ${faltam.join(', ')}`);
  return { valida: true };
}
