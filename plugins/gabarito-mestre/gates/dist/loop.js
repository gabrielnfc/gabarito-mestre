/**
 * Núcleo puro do loop (REQ-LOOP-2): mesma entrada, mesma saída. Sem E/S e sem relógio.
 * A precedência de `proximaAcao` é o contrato da Task 2 do plano da E2; cada cláusula traz o número dela.
 */

// O mod carrega `dist/loop.js` como módulo de hook: só import relativo e, no fecho inteiro, nenhum módulo embutido do Node (por isso `plano.ts` normaliza caminho por conta própria).
// A projeção das propostas abertas é UMA só, a de `emenda.ts`; `emenda.ts` importa `ordenar` daqui (ciclo medido nos runners).
import { daAncora, escopoDaTask, fecharJulgamentos, projetarEmendas, rotuloDaAncora } from './emenda.js';
import { FALHAS_DA_SOMBRA_MAX, falhasDoTeto, foraDaRegraDoTeto, seguradas } from './fila.js';
import { formaInvalida, MOTIVOS_REENTREGA, PAPEIS } from './formas.js';
import { pendenciasAprendizado } from './pendencias.js';
                                                                                         

                                                                                         
// GM-31 T3 (REQ-FIL-1): a contagem de progresso do Stop e do mod; `TIPOS_DE_PROGRESSO` não muda (testes fixam a lista), a fila move linhas por fora dela.
export { linhasDeProgresso } from './fila.js';

const TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
/** Papéis de task do loop; a lista mora em `formas.ts` (a forma do aprendizado a usa e `loop.ts` já depende de `formas.ts` por `emenda.ts`). */
export { PAPEIS };
export const TIPOS_DE_TASK                    = ['task.iniciada', 'task.concluida', 'review.veredito', 'task.integrada', 'task.reaberta', 'task.fora', 'task.bloqueada'];
/**
 * Progresso (REQ-LOOP-5): os eventos que `proximaAcao` consome, TIPOS_DE_TASK, `ci.resultado` e o julgamento de emenda (descongela).
 * Fonte única: o hook Stop (contador de Stops) e o mod (marcador de pouso pendente) importam esta lista; guarda, sessão, custo,
 * pouso, pausa e a própria `emenda.proposta` (só um pedido) não contam.
 */
export const TIPOS_DE_PROGRESSO                    = [...TIPOS_DE_TASK, 'ci.resultado', 'spec.emendada', 'emenda.rejeitada', 'aprendizado', 'aprendizado.nada'];

/** Comparação por código, nunca por localidade: a ordem não pode depender da máquina. */
const cmp = (a        , b        )         => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Ordem só por `seq` dentro da sessão: a guarda carimba `ts` antes do lock, então `ts` contraditório na sessão
 * é esperado e não invalida. Entre sessões, intercala pelas cabeças em `(ts, sessao)`, sem reordenar nenhuma delas.
 */
export function ordenar(eventos          )                                                  {
  const sessoes = new Map                                     ();
  for (const e of eventos) {
    if (typeof e?.sessao !== 'string' || !Number.isInteger(e.seq) || typeof e.ts !== 'string' || !TS_RE.test(e.ts)) {
      return { ok: false };
    }
    const ms = Date.parse(e.ts);
    if (Number.isNaN(ms)) return { ok: false };
    const fila = sessoes.get(e.sessao) ?? [];
    const anterior = fila[fila.length - 1];
    if (anterior && e.seq <= anterior.e.seq) return { ok: false };
    fila.push({ e, ms });
    sessoes.set(e.sessao, fila);
  }
  const nomes = [...sessoes.keys()].sort(cmp);
  const cabeca = new Map(nomes.map((n) => [n, 0]));
  const saida           = [];
  while (saida.length < eventos.length) {
    let melhor                                      = null;
    for (const nome of nomes) {
      const prox = (sessoes.get(nome)                               )[cabeca.get(nome)          ];
      if (prox && (!melhor || prox.ms < melhor.ms)) melhor = { nome, ms: prox.ms };
    }
    const { nome } = melhor                    ;
    const i = cabeca.get(nome)          ;
    saida.push((sessoes.get(nome)                               )[i].e);
    cabeca.set(nome, i + 1);
  }
  return { ok: true, eventos: saida };
}

                        
                                                                                                                                                         

/** Eventos de task como a tabela os enxerga; o veredito já vem classificado pela rodada e pelos achados. */
export const CHAVES_DE_EVENTO = [
  'iniciada.implementador', 'iniciada.revisor', 'iniciada.correcao', 'task.concluida',
  'veredito.aprovado', 'veredito.aprovado.com_achado',
  'veredito.reprovado.r1', 'veredito.reprovado.teto', 'veredito.reprovado.sem_achado',
  'task.integrada', 'reaberta.retomada', 'reaberta.dono', 'reaberta.sombra', 'concluida.reentrega',
  'fora.adiada', 'fora.cortada', 'reaberta.fora', 'bloqueada',
]         ;
                                                            

const VEREDITOS = {
  'veredito.aprovado': 'aprovada',
  'veredito.reprovado.r1': 'reprovada',
  'veredito.reprovado.teto': 'no_teto',
  'veredito.reprovado.sem_achado': 'reprovada',
}         ;

/**
 * Única fonte do estado de uma task: estado → evento → próximo estado. Par ausente é diário inválido.
 * `veredito.aprovado.com_achado` não aparece em nenhum estado de propósito (A11).
 * `reaberta.retomada` fora de agente em voo não muda nada: quem decide reabrir é o orquestrador, não esta tabela.
 * `concluida.reentrega` (FIEL-8 b, `concluir --motivo`): commit novo depois do `concluir` só em `concluida` (b1, rodada igual) e em
 * `aprovada` (b2, rodada − 1: o APROVADO anulado não conta); em qualquer outro estado é par ausente (b3). O motivo não dá poder: não tira do teto, não pula review.
 * `reaberta.sombra` (GM-14 T36, FIEL-15): SÓ em `no_teto` (⇒ `pendente`, rodada 0); em qualquer outro estado é par ausente: a Sombra nunca grava
 * evento sem efeito que pareça liberação. Os limites da liberação (progresso medido, abordagens esgotadas, orçamento 4,5× o esperado pelo tamanho; sem limite numérico, GM-15 T36) são da borda e de `freioDaLiberacao`, que contam no diário.
 * GM-15 T5 (REQ-ENT-2): `fora.adiada` e `fora.cortada` (`task.fora`) levam a `adiada`/`cortada` SÓ de estado não integrado e sem agente em voo
 * (`pendente`, `concluida`, `reprovada`, `aprovada`, `no_teto`); de `implementando`, `corrigindo`, `em_revisao`, `integrada` ou de outro fora é par ausente.
 * `adiada` e `cortada` são terminais: só `reaberta.fora` (`task.reaberta {de:'fora'}`, dono ou Sombra) sai, para `pendente` com rodada 0 (aprendizado 142).
 * GM-23 T5 (REQ-TETO-4): `bloqueada` (`task.bloqueada`, a regra de segurança barrou o agente em voo) tira de voo SEM gastar a retomada: `implementando ⇒ pendente` e
 * `corrigindo ⇒ reprovada` (S17); em qualquer outro estado é par ausente. `reaberta.dono` em voo (S6, a liberação da órfã pelo dono) vai ao MESMO destino da
 * retomada nos 3 estados (`implementando ⇒ pendente`, `em_revisao ⇒ concluida`, `corrigindo ⇒ reprovada`, rodada mantida): a borda (`liberarTeto`) só a grava no teto ou na órfã.
 */
export const TRANSICOES                                                               = {
  pendente: { 'fora.adiada': 'adiada', 'fora.cortada': 'cortada', 'iniciada.implementador': 'implementando', 'reaberta.retomada': 'pendente', 'reaberta.dono': 'pendente' },
  implementando: { 'task.concluida': 'concluida', 'reaberta.retomada': 'pendente', 'reaberta.dono': 'pendente', bloqueada: 'pendente' },
  concluida: { 'fora.adiada': 'adiada', 'fora.cortada': 'cortada', 'iniciada.revisor': 'em_revisao', ...VEREDITOS, 'reaberta.retomada': 'concluida', 'reaberta.dono': 'concluida', 'concluida.reentrega': 'concluida' },
  em_revisao: { ...VEREDITOS, 'reaberta.retomada': 'concluida', 'reaberta.dono': 'concluida' },
  reprovada: { 'fora.adiada': 'adiada', 'fora.cortada': 'cortada', 'iniciada.correcao': 'corrigindo', 'reaberta.retomada': 'reprovada', 'reaberta.dono': 'reprovada' },
  corrigindo: { 'task.concluida': 'concluida', 'reaberta.retomada': 'reprovada', 'reaberta.dono': 'reprovada', bloqueada: 'reprovada' },
  aprovada: { 'fora.adiada': 'adiada', 'fora.cortada': 'cortada', 'task.integrada': 'integrada', 'reaberta.retomada': 'aprovada', 'reaberta.dono': 'aprovada', 'concluida.reentrega': 'concluida' },
  // Autotransição: só o dono (ou a Sombra, 1 vez, com o flag de origin: FIEL-15) tira do teto; evento avulso não tira nem quebra. `task.integrada` fica de fora: integrar sem liberação é fraude.
  no_teto: {
    'fora.adiada': 'adiada', 'fora.cortada': 'cortada',
    'iniciada.implementador': 'no_teto', 'iniciada.revisor': 'no_teto', 'iniciada.correcao': 'no_teto', 'task.concluida': 'no_teto',
    'veredito.aprovado': 'no_teto', 'veredito.aprovado.com_achado': 'no_teto', 'veredito.reprovado.r1': 'no_teto',
    'veredito.reprovado.teto': 'no_teto', 'veredito.reprovado.sem_achado': 'no_teto',
    'reaberta.retomada': 'no_teto', 'reaberta.dono': 'pendente', 'reaberta.sombra': 'pendente',
  },
  integrada: { 'reaberta.retomada': 'integrada', 'reaberta.dono': 'integrada' },
  adiada: { 'reaberta.fora': 'pendente' },
  cortada: { 'reaberta.fora': 'pendente' },
};

const contagem = (v         )          => Number.isInteger(v) && (v          ) >= 0;

/** Classifica um evento de task; `string` é o motivo de o `dados` não cumprir o contrato. */
function chaveDe(e        , rodada        , estado            )                                                         {
  const dados = e.dados ?? {};
  switch (e.tipo) {
    case 'task.iniciada':
      if (!(PAPEIS                      ).includes(dados.papel)) return 'papel inválido';
      return { chave: `iniciada.${dados.papel         }`               , rodada: null };
    case 'task.concluida':
      // Sem `motivo` é a entrega da 2.0.0 (chave `task.concluida`); com ele, a reentrega (b), e só os 3 literais valem (b6).
      if (dados.motivo === undefined) return { chave: 'task.concluida', rodada: null };
      if (!(MOTIVOS_REENTREGA                      ).includes(dados.motivo)) return 'motivo inválido';
      return { chave: 'concluida.reentrega', rodada: estado === 'aprovada' ? rodada - 1 : null };
    case 'task.integrada':
      return { chave: 'task.integrada', rodada: null };
    case 'task.bloqueada':
      return { chave: 'bloqueada', rodada: null };
    case 'task.fora':
      if (dados.como !== 'adiada' && dados.como !== 'cortada') return 'como inválido';
      return { chave: `fora.${dados.como}`               , rodada: null };
    case 'task.reaberta':
      // GM-15 T5: a volta de `fora` ({de:'fora'}) é do dono ou da Sombra, nunca `retomada`; outro valor de `de` não é lido como reabertura comum.
      if (dados.de !== undefined) {
        if (dados.de !== 'fora') return 'de inválido';
        if (dados.origem !== 'dono' && dados.origem !== 'sombra') return 'origem inválida';
        return { chave: 'reaberta.fora', rodada: null };
      }
      if (dados.origem !== 'dono' && dados.origem !== 'retomada' && dados.origem !== 'sombra') return 'origem inválida';
      return { chave: `reaberta.${dados.origem}`               , rodada: null };
    case 'review.veredito': {
      const { veredito, rodada: declarada, major, blocker } = dados;
      if (veredito !== 'APROVADO' && veredito !== 'REPROVADO') return 'veredito inválido';
      if (!contagem(declarada) || !contagem(major) || !contagem(blocker)) return 'contagem inválida';
      // Rodada é o nº de vereditos desde a última reabertura do dono; quem declara outra mente.
      // No teto o veredito é avulso: não conta rodada, e a duplicata não pode quebrar a saída do dono.
      const noTeto = estado === 'no_teto';
      if (!noTeto && declarada !== rodada + 1) return 'rodada fora de sequência';
      const n = noTeto ? (declarada          ) : rodada + 1;
      const novaRodada = noTeto ? null : n;
      const achados = (major          ) + (blocker          );
      if (veredito === 'APROVADO') return { chave: achados > 0 ? 'veredito.aprovado.com_achado' : 'veredito.aprovado', rodada: novaRodada };
      if (n === 1) return { chave: 'veredito.reprovado.r1', rodada: novaRodada };
      return { chave: achados > 0 ? 'veredito.reprovado.teto' : 'veredito.reprovado.sem_achado', rodada: novaRodada };
    }
    default:
      return 'tipo fora do contrato de task';
  }
}

/** Redutor único: eventos de UMA task, já ordenados, para o estado dela. Nada decide estado fora de `TRANSICOES`. */
export function estadoDe(eventosDaTask          )                                                                {
  let estado             = 'pendente';
  let rodada = 0;
  for (const e of eventosDaTask) {
    const c = chaveDe(e, rodada, estado);
    if (typeof c === 'string') return { invalido: c };
    const proximo = TRANSICOES[estado][c.chave];
    if (proximo === undefined) return { invalido: `${c.chave} em ${estado}` };
    estado = proximo;
    rodada = proximo === 'pendente' ? 0 : (c.rodada ?? rodada);
  }
  return { estado, rodada };
}

                                                           

/**
 * Causas de `estadoDe` que atingem só a task dela (GM-15 T25, REQ-HIG-1 D; aprendizado 585): `task.reaberta` com `origem` ou `de` fora da lista, já gravada.
 * O `append` a recusa (T1); o que já está no diário não invalida o diário inteiro. Qualquer outra causa segue derrubando a projeção.
 */
const CAUSAS_DA_TASK                    = ['origem inválida', 'de inválido'];

/**
 * A regra ÚNICA de validade por task (GM-15 T25 MAJOR-2): `proximaAcao`, `tasksEmVoo` (pouso, `loop.mjs pousar` e o mod) e a trilha usam esta função.
 * `eventos` já ordenados. Evento de task fora de `ids` ⇒ `fora_do_plano` (ou ignorado com `ignorarFora`, como a trilha faz); causa que atinge só a task
 * ⇒ `invalidas` (task → causa, sem estado); qualquer outro defeito ⇒ `tabela` com a task.
 */
                            
                                                                                    
                                          
                                                  
export function estadosPorTask(ids                   , eventosOrdenados          , ignorarFora = false)                 {
  const porTask = new Map                  (ids.map((id) => [id, []]));
  for (const e of eventosOrdenados) {
    if (!TIPOS_DE_TASK.includes(e.tipo)) continue;
    const t = e.dados !== null && typeof e.dados === 'object' ? (e.dados                           ).task : undefined;
    const fila = typeof t === 'string' ? porTask.get(t) : undefined;
    if (fila === undefined) {
      if (ignorarFora) continue;
      return { ok: false, motivo: 'fora_do_plano' };
    }
    fila.push(e);
  }
  const estados = new Map                      ();
  const invalidas = new Map                ();
  for (const [id, fila] of porTask) {
    const r = estadoDe(fila);
    if ('invalido' in r) {
      if (!CAUSAS_DA_TASK.includes(r.invalido)) return { ok: false, motivo: 'tabela', task: id };
      invalidas.set(id, r.invalido);
      continue;
    }
    estados.set(id, r);
  }
  return { ok: true, estados, invalidas };
}

/** Estado por task, ou `null` se algum evento sai do plano, do contrato de `dados` ou da tabela. A task com reabertura de origem inválida sai de `estados` e entra em `invalidas` com a causa. */
function projetar(plano       , eventos          )                                                                                                     {
  let ciVermelhos = 0;
  for (const e of eventos) {
    if (e.tipo === 'ci.resultado') {
      const dados = e.dados ?? {};
      if (typeof dados.verde !== 'boolean') return null;
      // CI de homolog é da entrega (T4/T8), não do loop: não soma nem zera os vermelhos. Só `homolog` exato sai da conta.
      if (dados.alvo === 'homolog') continue;
      ciVermelhos = dados.verde ? 0 : ciVermelhos + 1;
    }
  }
  const r = estadosPorTask(plano.tasks.map((t) => t.id), eventos);
  if (!r.ok) return null;
  return { estados: r.estados, ciVermelhos, invalidas: r.invalidas };
}

/** Tasks do plano cuja reabertura gravada tem `origem`/`de` fora da lista, com a causa (REQ-HIG-1 D). Diário que não projeta ⇒ vazio (quem decide é `proximaAcao`). */
export function tasksInvalidas(plano       , eventos          )                      {
  const ord = ordenar(eventos);
  const proj = ord.ok ? projetar(plano, ord.eventos) : null;
  return proj === null ? new Map() : proj.invalidas;
}

const de = (estados                           , id        )                         => estados.get(id)?.estado;

/** Ancestrais de `id`, com guarda contra ciclo: `validarPlano` barra ciclo, a função pura não presume. */
function ancestrais(plano       , id        )           {
  const porId = new Map(plano.tasks.map((t) => [t.id, t]));
  const vistos = new Set        ();
  const pilha = [...(porId.get(id)?.deps ?? [])];
  while (pilha.length > 0) {
    const d = pilha.pop()          ;
    if (vistos.has(d)) continue;
    vistos.add(d);
    pilha.push(...(porId.get(d)?.deps ?? []));
  }
  return [...vistos];
}

function integravel(plano       , estados                           , id        )          {
  return de(estados, id) === 'aprovada' && ancestrais(plano, id).every((a) => de(estados, a) === 'integrada');
}

/**
 * Congelamento mínimo (REQ-EME-2, GM-15 T10 REQ-EME-3 A). `congeladas`: task NÃO integrada que tem o REQ de uma proposta aberta (casamento exato, não por
 * prefixo, e nunca pela `task` citada) ou arquivo em comum com o `--arquivos` dela (escopo da task: `arquivos` do plano + os das aprovadas); e, só quando a
 * proposta cita `task` ou `arquivos`, as dependentes não integradas dessas. Sem `--task` e sem `--arquivos` congela só as diretas pelo REQ. Task integrada
 * nunca congela nem propaga. `abertas`: TODAS as propostas abertas válidas por `seq`, citem ou não uma task. Diário que não ordena, ou que não projeta
 * estado, ⇒ todas as tasks congeladas (falha fechada).
 */
function congelamento(plano       , eventos          )                                                         {
  const todas = new Set(plano.tasks.map((t) => t.id));
  const ord = ordenar(eventos);
  if (!ord.ok) return { congeladas: todas, abertas: [] };
  const emendas = projetarEmendas(eventos);
  const abertas = emendas.abertas.map((p) => ({ seq: p.seq, req: rotuloDaAncora(p) }));
  const proj = projetar(plano, ord.eventos);
  if (proj === null) return { congeladas: todas, abertas };
  const naoIntegrada = (id        )          => de(proj.estados, id) !== 'integrada';
  const diretas = new Set        ();
  const propagam = new Set        ();
  for (const p of emendas.abertas) {
    const arqs = new Set(p.arquivos);
    for (const t of plano.tasks) {
      if (!naoIntegrada(t.id)) continue;
      // GM-23 T6 (S3): a proposta `task:<id>` (sem `req`) casa pela própria task, mesmo sem `--arquivos`; a de REQ segue casando só pelos `reqs` (nunca pela `task` citada)
      const porReq = p.req === undefined ? p.task === t.id : Array.isArray(t.reqs) && t.reqs.includes(p.req);
      const porArquivo = arqs.size > 0 && escopoDaTask(plano, emendas, t.id).some((a) => arqs.has(a));
      if (!porReq && !porArquivo) continue;
      diretas.add(t.id);
      if (p.task !== undefined || arqs.size > 0) propagam.add(t.id);
    }
  }
  const congeladas = new Set(diretas);
  for (const t of plano.tasks) if (naoIntegrada(t.id) && ancestrais(plano, t.id).some((a) => propagam.has(a))) congeladas.add(t.id);
  return { congeladas, abertas };
}

/**
 * GM-23 T6 (emenda 4): ids das tasks cujo ESTADO DERIVADO (máquina `TRANSICOES`) é `integrada`. Diário que não ordena ou não projeta ⇒ vazio (ninguém é
 * pulado: a colisão de `validarProposta` fecha). Cortada, adiada, aprovada e as demais nunca entram.
 */
export function tasksIntegradas(plano       , eventos          )              {
  const ord = ordenar(eventos);
  const proj = ord.ok ? projetar(plano, ord.eventos) : null;
  return new Set(proj === null ? [] : plano.tasks.map((t) => t.id).filter((id) => de(proj.estados, id) === 'integrada'));
}

/** Tasks que uma proposta aberta congela (REQ-EME-2): pelo REQ e pelas dependências. Puro. */
export function tasksCongeladas(plano       , eventos          )              {
  return congelamento(plano, eventos).congeladas;
}

/** Aprovada, não integrada, com a cadeia inteira de dependências integrada e fora do congelamento. */
export function podeIntegrar(plano       , eventos          , id        )          {
  const ord = ordenar(eventos);
  if (!ord.ok) return false;
  const proj = projetar(plano, ord.eventos);
  // GM-31 T3: a task segurada por dúvida não integra; a segurada por operação integra (repetir `integrar` é o tratamento)
  return proj !== null && integravel(plano, proj.estados, id) && !tasksCongeladas(plano, eventos).has(id) && !seguradas(ord.eventos).porDuvida.has(id);
}

/** A9 (r13): dependente só despacha com a dependência integrada; `abrir` parte da integração, sem o código dela não há o que implementar. */
function depLiberada(estados                           , dep        )          {
  return de(estados, dep) === 'integrada';
}

/** Estados com agente em voo (a task só sai deles por evento: `task.concluida`, veredito, `reaberta` ou `bloqueada`). */
export const EM_VOO                        = ['implementando', 'corrigindo', 'em_revisao'];

/** GM-27 T7 (REQ-ESP-1): o prazo máximo de uma espera, contado do `ts` do evento que a declarou; o CLI recusa acima disso e o núcleo não a lê. */
const ESPERA_MAX_MS = 4 * 60 * 60 * 1000;
/** Instante de um texto no formato do diário (ISO 8601 com fuso), ou `NaN`: toda comparação de tempo deste módulo é por instante, nunca por texto. */
const instante = (v         )         => (typeof v === 'string' && TS_RE.test(v) ? Date.parse(v) : Number.NaN);
/** Declaração de espera que o núcleo lê: forma válida e `ate` depois do `ts` do evento e até 4 h dele. A torta é ignorada sozinha. */
function esperaLegivel(e        )          {
  if (e.tipo !== 'espera.declarada' || formaInvalida('espera.declarada', e.dados) !== null) return false;
  const ate = instante(e.dados.ate);
  const ts = instante(e.ts);
  return Number.isFinite(ate) && Number.isFinite(ts) && ate > ts && ate - ts <= ESPERA_MAX_MS; // `ate` não maior que o `ts` do evento nunca foi vigente: não perdoa retomada
}

/**
 * GM-23 T5 (REQ-TETO-4, N4): task ÓRFÃ = em voo (`EM_VOO`) com a retomada gasta (REQ-AUT-1 e REQ-TET-2: 1 vez por trecho sem progresso; só a origem `retomada` gasta, o dono, a Sombra e o `task.bloqueada` não; o `review.veredito`, o `task.concluida` sem motivo e a reentrega `gate` com sha novo, que o último revisor não recebeu, da task devolvem a vez).
 * A regra ÚNICA de `proximaAcao` (decide `retomar` ou `nao_conseguiu`) e de `liberarTeto` (aceita a órfã, recusa a em voo sem retomada gasta): lida só do diário, que não sabe dos agentes vivos.
 * Puro; diário que não ordena ou task que não projeta ⇒ `false` (quem recusa o diário inválido é a borda).
 * GM-27 T7 (REQ-ESP-1, devolução parcial): a retomada de um voo que teve uma `espera.declarada` legível (da task, ou da entrega sem `task`) também não gasta, no máximo 1 por voo
 * (o voo começa no `task.iniciada` da task). A regra não depende de `agora`: perdoa a espera já vencida e, por isso, também quem morreu por outro motivo durante a espera.
 */
export function orfaComRetomadaGasta(eventos          , task        )          {
  const ord = Array.isArray(eventos) ? ordenar(eventos) : { ok: false          };
  if (!ord.ok) return false;
  const r = estadoDe(ord.eventos.filter((e) => TIPOS_DE_TASK.includes(e.tipo) && e.dados?.task === task));
  if ('invalido' in r || !EM_VOO.includes(r.estado)) return false;
  // GM-26 T5 (REQ-POU-1, #92): `despacho.negado {task}` (o despacho barrado depois do `iniciar`; o agente nunca existiu) PERDOA a próxima retomada da task: a `task.reaberta` continua
  // gravada (a 2.7.0 lê o estado certo), só não gasta a vez. Em ordem do diário: cada negado soma 1 perdão e a retomada seguinte o consome.
  let perdoadas = 0;
  let esperaNoVoo = false;
  let gasta = false;
  // GM-35 T7 (REQ-TET-2): o `sha` que o ÚLTIMO `task.iniciada` do revisor da task recebeu; sem sha em texto nesse iniciar, não há o que comparar
  let shaDoRevisor                    ;
  for (const e of ord.eventos) {
    if (e.tipo === 'espera.declarada') {
      if ((e.dados?.task === undefined || e.dados.task === task) && esperaLegivel(e)) esperaNoVoo = true;
      continue;
    }
    if (e.dados?.task !== task) continue;
    if (e.tipo === 'task.iniciada') {
      esperaNoVoo = false;
      if (e.dados?.papel === 'revisor') shaDoRevisor = typeof e.dados.sha === 'string' ? e.dados.sha : undefined;
    }
    // GM-34 T1 (REQ-TET-2, #132): progresso da task devolve a vez: `review.veredito` e `task.concluida` SEM motivo. `task.iniciada` e a reentrega (`concluida` com `motivo`) não devolvem, salvo a exceção da linha seguinte.
    else if (e.tipo === 'review.veredito' || (e.tipo === 'task.concluida' && e.dados?.motivo === undefined)) gasta = false;
    // GM-35 T7 (REQ-TET-2): a reentrega por `gate` com sha em texto DIFERENTE do que o último revisor recebeu devolve a vez (há commit que ele não viu; é a saída do `sha_diferente`). Sem sha, com o mesmo sha ou com outro motivo, segue sem devolver.
    else if (e.tipo === 'task.concluida' && e.dados?.motivo === 'gate' && typeof e.dados.sha === 'string' && shaDoRevisor !== undefined && e.dados.sha !== shaDoRevisor) gasta = false;
    else if (e.tipo === 'despacho.negado') perdoadas += 1;
    else if (e.tipo === 'task.reaberta' && e.dados?.origem === 'retomada') {
      if (perdoadas > 0) { perdoadas -= 1; continue; }
      if (esperaNoVoo) { esperaNoVoo = false; continue; }
      gasta = true;
    }
  }
  return gasta;
}

// ───────────────────────────────────────────────────────────── GM-27 T7 (REQ-DNO-1, REQ-DNO-2, REQ-ESP-1): a dona da task em voo e a espera declarada

/** Situação da dona de uma task em voo, vista por quem pergunta (a sessão que roda `proxima`, o Stop ou o mod); quem calcula é o CLI (T33), o núcleo só confia no sinal. */
                                                                                      
export const SITUACOES_DA_DONA                          = Object.freeze(['minha', 'minha_de_antes', 'viva', 'morta', 'sem_dono']);
/**
 * Sinais da dona: `donos` (task ⇒ situação) e `agora` (ISO 8601 com fuso; compara-se por instante). Sem `donos`, nada muda: o núcleo age como antes da 2.8.0.
 * Moram aqui, e não em `Sinais`, para que o fecho de `loop.ts` não ganhe módulo novo (o mod carrega `dist/loop.js`).
 */
                                                                                    
/** `{sessao, pid, inicio, config}` gravado em `task.iniciada` e `task.assumida` (forma de `formas.ts`). */
                                                                                                       

/**
 * Situação da task em `donos`. `donos` ausente (`undefined`) é o único "sem o sinal" ⇒ `undefined`. Presente: chave ausente, valor desconhecido, nulo ou de outro tipo,
 * e `donos` que não é objeto contam como `viva` (D6: na dúvida a dona está viva). Só propriedade própria: `constructor` e afins não são dona.
 */
export function situacaoDaDona(donos         , task        )                           {
  if (donos === undefined) return undefined;
  if (donos === null || typeof donos !== 'object' || Array.isArray(donos) || !Object.hasOwn(donos, task)) return 'viva';
  const v = (donos                           )[task];
  return typeof v === 'string' && (SITUACOES_DA_DONA                     ).includes(v) ? (v                ) : 'viva';
}

/** A task está em voo e a dona é outra sessão e vive: ninguém a reabre, conclui nem para por ela. `situacao` é o que `situacaoDaDona` devolve; `undefined` (sem o sinal) nunca prende. */
export function presaPorOutra(estado            , situacao         )          {
  if (!EM_VOO.includes(estado) || situacao === undefined) return false;
  return !(typeof situacao === 'string' && (SITUACOES_DA_DONA                     ).includes(situacao)) || situacao === 'viva';
}

/**
 * Há task em voo `viva` e nenhuma em voo é `minha` ou `minha_de_antes` (definição literal: `viva` + `morta` também conta; o efeito, no Stop, é só avisar).
 * `donos` ausente (nenhuma situação), nada em voo ou diário que não ordena ou não projeta ⇒ `false`.
 */
export function soAlheia(plano       , eventos          , donos         )          {
  const ord = Array.isArray(eventos) ? ordenar(eventos) : { ok: false          };
  const proj = ord.ok ? projetar(plano, ord.eventos) : null;
  if (proj === null) return false;
  const situacoes = plano.tasks
    .filter((t) => EM_VOO.includes(proj.estados.get(t.id)?.estado              ))
    .map((t) => situacaoDaDona(donos, t.id));
  return situacoes.includes('viva') && !situacoes.some((x) => x === 'minha' || x === 'minha_de_antes');
}

/** A dona de `task`: o `dono` do ÚLTIMO `task.iniciada` ou `task.assumida` dela, na ordem do tempo (`ordenar`), nunca da posição na lista. Sem `dono` nesse evento ⇒ `null`: nunca herda a do voo anterior. */
export function donaDaTask(eventos          , task        )                    {
  const ord = Array.isArray(eventos) ? ordenar(eventos) : { ok: false          };
  if (!ord.ok) return null;
  let ultimo                    ;
  for (const e of ord.eventos) if ((e.tipo === 'task.iniciada' || e.tipo === 'task.assumida') && e.dados?.task === task) ultimo = e;
  const d = ultimo?.dados?.dono                                              ;
  return d !== null && typeof d === 'object' && typeof d.sessao === 'string' ? (d                         ) : null;
}

/** O executor vem do ÚLTIMO `task.iniciada` da task: `task.assumida` não o traz, e o de um voo anterior não vale. */
function executorOrquestrador(eventosOrdenados          , task        )          {
  let orquestrador = false;
  for (const e of eventosOrdenados) if (e.tipo === 'task.iniciada' && e.dados?.task === task) orquestrador = e.dados.executor === 'orquestrador';
  return orquestrador;
}

/** GM-27 T33 (REQ-POU-1): `despacho.negado` DEPOIS do último `task.iniciada` da task: o agente dela nunca existiu, então agente vivo no diário é de outra task. */
function despachoNegadoDepoisDoIniciar(eventosOrdenados          , task        )          {
  let negado = false;
  for (const e of eventosOrdenados) {
    if (e.dados?.task !== task) continue;
    if (e.tipo === 'task.iniciada') negado = false;
    else if (e.tipo === 'despacho.negado') negado = true;
  }
  return negado;
}

                                                                                                           
/**
 * As esperas declaradas que valem em `agora`, em CONJUNTO: cada chave (motivo, task ou nenhuma) vale pela última declaração legível dela; sai por `espera.encerrada` da mesma
 * chave ou por prazo vencido (`ate` <= `agora`, por instante), e nunca mexe nas outras chaves. A espera de uma sessão que morreu vale até vencer (o evento não guarda quem declarou).
 * `agora` ausente ou fora do formato ⇒ nenhuma; diário que não ordena ⇒ nenhuma; declaração torta ou com `ate` além de 4 h do `ts` do evento é ignorada sozinha.
 */
export function esperasVigentes(eventos          , agora         )                  {
  const t0 = instante(agora); // `agora` fora do formato é `NaN`: nenhuma comparação com ele é verdadeira, então nenhuma espera vale
  const ord = Array.isArray(eventos) ? ordenar(eventos) : { ok: false          };
  if (!ord.ok) return [];
  const porChave = new Map                       ();
  for (const e of ord.eventos) {
    if (e.tipo !== 'espera.declarada' && e.tipo !== 'espera.encerrada') continue;
    const chave = `${String(e.dados?.motivo)}\u0000${typeof e.dados?.task === 'string' ? e.dados.task : ''}`;
    if (e.tipo === 'espera.encerrada') {
      if (formaInvalida(e.tipo, e.dados) === null) porChave.delete(chave);
    } else if (esperaLegivel(e)) {
      const { motivo, ref, ate, renovacao, task } = e.dados                                                                                  ;
      porChave.set(chave, task === undefined ? { motivo, ref, ate, renovacao } : { motivo, ref, ate, renovacao, task });
    }
  }
  return [...porChave.values()].filter((v) => instante(v.ate) > t0);
}

const SEM_RESTO                        = ['integrada', 'no_teto', 'adiada', 'cortada'];
/** REQ-ENT-2: terminal que sai do alvo, do `parar teto_rodadas`, do `nao_conseguiu` e do `concluir`. */
const FORA                        = ['adiada', 'cortada'];
const FORA_PERMITIDO                        = ['pendente', 'concluida', 'reprovada', 'aprovada', 'no_teto'];

                           
                
                                                                                                  
                                                                

/**
 * REQ-ENT-2: `adiar`/`cortar` `task` é permitido? Só de estado não integrado e sem agente em voo; e só se todo dependente direto já está fora.
 * Puro: a borda (`loop.mjs`) chama antes de gravar `task.fora` e lista os `dependentes` na recusa.
 */
export function foraPermitido(plano       , eventos          , task        )                {
  const ord = ordenar(eventos);
  const proj = ord.ok ? projetar(plano, ord.eventos) : null;
  if (!proj) return { ok: false, motivo: 'diario_invalido' };
  if (proj.invalidas.has(task)) return { ok: false, motivo: 'diario_invalido' };
  const e = proj.estados.get(task);
  if (e === undefined) return { ok: false, motivo: 'task_desconhecida' };
  if (!FORA_PERMITIDO.includes(e.estado)) return { ok: false, motivo: 'estado', estado: e.estado };
  const dependentes = plano.tasks.filter((t) => t.deps.includes(task) && !FORA.includes(de(proj.estados, t.id)              )).map((t) => t.id);
  return dependentes.length > 0 ? { ok: false, motivo: 'dependentes', dependentes } : { ok: true };
}

export function proximaAcao(planoInteiro       , eventos          , sinais                                                     )           {
  // (1)
  const ord = ordenar(eventos);
  const proj = ord.ok ? projetar(planoInteiro, ord.eventos) : null;
  if (!proj) return { tipo: 'parar', motivo: 'diario_invalido' };
  // REQ-HIG-1 D: a task com reabertura de origem inválida não anda e não conta como feita; as demais seguem. Dependente dela nunca tem a dependência liberada.
  const { invalidas } = proj;
  const plano        = invalidas.size === 0 ? planoInteiro : { ...planoInteiro, tasks: planoInteiro.tasks.filter((t) => !invalidas.has(t.id)) };
  // (2)
  if (sinais.pausado) return { tipo: 'esperar', motivo: 'pausado' };
  // (3)
  if (sinais.tokens !== null && sinais.tetoTokens !== null && sinais.tokens >= sinais.tetoTokens) {
    return { tipo: 'parar', motivo: 'teto_tokens' };
  }
  // (4)
  if (proj.ciVermelhos >= 2) return { tipo: 'parar', motivo: 'ci_vermelho' };
  // (4b) Política `sob_demanda` com produção exigida não tem janela para subir. `politica` ausente = não avaliada: Stop e mod não a
  // passam e não podem parar por isto; só `loop.mjs proxima` a preenche (D6-1).
  if (plano.politica_entrega?.exige_prod === true && sinais.politica === 'sob_demanda') {
    return { tipo: 'parar', motivo: 'janela_ausente' };
  }
  // (4c) REQ-APR-2: pendência de aprendizado aberta vence tudo que vem depois (plano vazio, pouso, integração, despacho, concluir). A (1) já
  // barrou o diário fora da tabela: `pendenciasAprendizado` devolve `[]` nele e nunca é lido como "sem pendência".
  // GM-14 T27 (FIEL-2 b): a pendência `dono` (conversa) não trava despacho nem integração; só `pousar` e `concluir` a esperam, porque o diário
  // guarda hash e tamanho, nunca o texto, e depois do `/clear` ela só fecharia às cegas. O filtro mora aqui, nunca em `pendenciasAprendizado`.
  const pendencias = pendenciasAprendizado(planoInteiro, ord.eventos);
  const aprender = ()           => ({ tipo: 'aprender', pendencias });
  if (pendencias.some((p) => p.tipo !== 'dono')) return aprender();
  const donoAberto = pendencias.length > 0;
  // Plano vazio não é sucesso: nada foi entregue.
  if (planoInteiro.tasks.length === 0) return { tipo: 'parar', motivo: 'nao_conseguiu' };
  // REQ-ENT-2: o alvo é só o que não está fora; plano com tudo fora também não entregou nada.
  if (plano.tasks.length === 0) return { tipo: 'parar', motivo: 'nao_conseguiu', task: [...invalidas.keys()][0] }; // só sobrou task inválida (REQ-HIG-1 D)
  if (plano.tasks.every((t) => FORA.includes(de(proj.estados, t.id)              ))) return { tipo: 'parar', motivo: 'nao_conseguiu' };

  const { estados } = proj;
  const est = (id        )               => estados.get(id)                ;
  const ids = plano.tasks.map((t) => t.id);
  const { congeladas, abertas } = congelamento(planoInteiro, ord.eventos);
  // REQ-AUT-1 e REQ-TET-2: a retomada é de 1 vez por trecho sem progresso, contada no diário inteiro; só a origem `retomada` gasta (o dono, a Sombra e o bloqueio não): a regra é `orfaComRetomadaGasta`, a mesma do `/liberar`.
  // GM-27 T7 (REQ-DNO-1, REQ-DNO-2, REQ-ESP-1): a task em voo passa por UM passo, calculado por `passoDe` com a dona (`donos`), o executor, os agentes vivos e as esperas. Os passos andam em 4 grupos,
  // cada um na ordem do plano: 1 `continuar` ou `retomar`; 2 `assumir`; 3 `esperar` (`dono_vivo`, `espera_declarada`); 4 `nao_conseguiu`. Sem `donos` nada muda: só a primeira task em voo entra (o `ids.find` de antes)
  // e ela é tratada como `minha` com agente. `vivos` é um número só, sem task: não diz de qual task é o agente (limite declarado).
  const donos = sinais.donos;
  const esperas = esperasVigentes(ord.eventos, sinais.agora);
  const esperaDaEntrega = esperas.some((e) => e.task === undefined);
  const coberta = (id        )          => esperas.some((e) => e.task === id);
                                                                                                                                                                    
  const passoDe = (id        )        => {
    const situacao = situacaoDaDona(donos, id) ?? 'minha';
    if (situacao === 'viva') return 'dono_vivo'; // também coberta por espera e com a retomada gasta: nunca retomar nem parar (S:214)
    // coberta por espera: a minha e a morta seguram o pouso no limite; a `sem_dono` não (a tabela do plano manda pousar), mas fora dele a espera a cobre igual
    if (coberta(id)) return situacao === 'sem_dono' ? 'coberta_sem_dono' : 'coberta';
    if (situacao === 'sem_dono') return sinais.vivos > 0 ? 'agentes_vivos' : 'assumir';
    // REQ-DNO-2: o executor orquestrador só é órfão com a dona morta; a minha, ou a minha de antes do /clear, segue por `continuar`, mesmo com a retomada gasta
    if (donos !== undefined && (situacao === 'minha' || situacao === 'minha_de_antes')) {
      if (executorOrquestrador(ord.eventos, id)) return 'continuar';
      // com o despacho negado depois do `iniciar` o agente vivo é de OUTRA task: espera (`agentes_vivos`) e, sem vivos, `retomar` perdoado (REQ-POU-1)
      if (situacao === 'minha_de_antes' && sinais.vivos > 0 && !despachoNegadoDepoisDoIniciar(ord.eventos, id)) return 'continuar';
    }
    if (sinais.vivos > 0) return 'agentes_vivos';
    const gastaAqui = orfaComRetomadaGasta(ord.eventos, id);
    if (esperaDaEntrega) return gastaAqui ? 'entrega_gasta' : 'entrega_retomar';
    return gastaAqui ? 'gasta' : 'retomar';
  };
  const passos = ()                                 => {
    const emVoo = ids.filter((id) => EM_VOO.includes(est(id).estado));
    // sem `donos`, só a primeira em voo entra, como antes; se a espera a cobre, as demais também entram (a coberta não esconde a órfã que vem depois)
    const entram = donos === undefined && !(emVoo.length > 0 && coberta(emVoo[0]          )) ? emVoo.slice(0, 1) : emVoo;
    return entram.map((id) => ({ id, passo: passoDe(id) }));
  };
  const andar = (p                              )           => (p.passo === 'continuar' ? { tipo: 'continuar', task: p.id, ponteiro: `.harness/worktrees/${plano.entrega}/${p.id}` } : { tipo: 'retomar', task: p.id });
  const grupo1 = (ps                                )                       => {
    const p = ps.find((x) => x.passo === 'continuar' || x.passo === 'retomar');
    return p === undefined ? undefined : andar(p);
  };
  const esperaDeclarada = (ps                                , ...quais         )                       => (ps.some((x) => quais.includes(x.passo)) ? { tipo: 'esperar', motivo: 'espera_declarada' } : undefined);
  // GM-23 T5 (REQ-TETO-4, S17): task cujo ÚLTIMO evento de task é `task.bloqueada` (a regra de segurança barrou o agente) não é redespachada: o `parar bloqueio_guarda` vence o despacho das outras.
  const ultimoDeTask = new Map                ();
  for (const e of ord.eventos) if (TIPOS_DE_TASK.includes(e.tipo) && typeof e.dados?.task === 'string') ultimoDeTask.set(e.dados.task          , e.tipo);
  const bloqueada = (id        )          => ultimoDeTask.get(id) === 'task.bloqueada';
  // GM-31 T3 (REQ-FIL-1): a fila segura a task citada por dúvida aberta ou operação que falhou; ela e as que dependem dela esperam, o resto segue
  const sg = seguradas(ord.eventos);
  const presas = new Set        ([...sg.porDuvida, ...sg.porOperacao]);
  const livre = (id        )          => !congeladas.has(id) && !presas.has(id);
  const capacidade = Math.max(0, sinais.slots - sinais.vivos);
  const despachar = (itens                                  )           => ({ tipo: 'despachar', itens: itens.slice(0, capacidade) });
  // Congelada não ganha revisor, correção, integração nem despacho novo; em voo ela termina (a tabela segue aceitando o evento).
  const revisores = ids.filter((id) => est(id).estado === 'concluida' && livre(id)).map((task) => ({ task, papel: 'revisor'          }));

  // (5) `percent` nulo não satisfaz a comparação. GM-14 T34 (FIEL-14 e, f): pouso pendente entra aqui como se o contexto estivesse acima de `x`, mas NÃO
  // despacha revisor (revoga, só para o pendente, o despacho da 2.0): o que está em voo termina e nada novo começa. O sinal vem de quem lê o diário com a
  // regra única de `pouso-pendente.ts`: `loop.mjs proxima`, o hook Stop (`stop-loop.mjs`) e, desde a T59 (emenda 67), o mod o passam: com contexto >= X e o pouso da fronteira feito, task `concluida` à espera do revisor NÃO vence o pouso (0 vivos ⇒ `pousar`, com vivos ⇒ `esperar`).
  const pendente = sinais.pousoPendente === true;
  if (pendente || (sinais.percent !== null && sinais.percent >= sinais.x)) {
    if (!pendente && revisores.length > 0 && capacidade >= 1) return despachar(revisores);
    // GM-32 T41 (REQ-POU-1): só estas 2 esperas leem `vivosPouso` (o `waiting` que já entregou não prende o pouso); `capacidade`, `passoDe` e o `esperar 'agentes vivos'` do (9) seguem com `vivos`
    const vivosDoPouso = sinais.vivosPouso ?? sinais.vivos;
    if (pendente && vivosDoPouso > 0) return { tipo: 'esperar', motivo: 'pouso_pendente' };
    if (vivosDoPouso > 0) return { tipo: 'esperar', motivo: 'agentes vivos antes do pouso' };
    // (5b) Sem agente vivo, task em voo não é fronteira (REQ-POU-1 exige `review.veredito`): o agente morreu. Não pousa.
    // GM-27 T7: a mesma varredura. Pousar perderia o trabalho da minha (`continuar`, `retomar`), uma espera declarada a segura e a minha gasta é `nao_conseguiu` (nunca a alheia);
    // sobrando só `viva` e `sem_dono`, o trabalho não é desta conversa: segue ao pouso (5d).
    const varridas = passos();
    const andarOuEsperar = grupo1(varridas) ?? esperaDeclarada(varridas, 'coberta', 'entrega_retomar', 'entrega_gasta');
    if (andarOuEsperar !== undefined) return andarOuEsperar;
    const gastaNoLimite = varridas.find((x) => x.passo === 'gasta');
    if (gastaNoLimite !== undefined) return { tipo: 'parar', motivo: 'nao_conseguiu', task: gastaNoLimite.id };
    // (5d) Pousar só se resta trabalho que não espera um teto: task fora de {integrada, no_teto} e sem ancestral em `no_teto`.
    // Sem resto, o loop conclui (8) ou para no teto (9) antes de qualquer pouso.
    if (plano.tasks.some((t) => !SEM_RESTO.includes(est(t.id).estado) && !ancestrais(plano, t.id).some((a) => de(estados, a) === 'no_teto'))) {
      if (!sinais.podePousar) return { tipo: 'parar', motivo: 'sem_pouso' };
      return donoAberto ? aprender() : { tipo: 'pousar' };
    }
  }

  // (6)
  const integraveis = ids.filter((id) => livre(id) && integravel(plano, estados, id));
  if (integraveis.length > 0) return { tipo: 'integrar', tasks: integraveis };

  // (6b) GM-23 T5: bloqueio por regra (S17). Só o orquestrador executa a parte barrada; nada novo é despachado enquanto o bloqueio for o último evento da task.
  const barrada = ids.find((id) => livre(id) && bloqueada(id));
  if (barrada !== undefined) {
    // Emenda 8: em `corrigindo` (task volta a `reprovada`) não há `sugestao`: o `--executor` é só do `implementador` (D-G44, REQ-EXE-1) e a decisão é do dono.
    if (est(barrada).estado === 'reprovada') return { tipo: 'parar', motivo: 'bloqueio_guarda', task: barrada };
    return { tipo: 'parar', motivo: 'bloqueio_guarda', task: barrada, sugestao: `iniciar ${barrada} implementador --executor orquestrador --motivo <negacao>` };
  }

  // (7)
  const correcoes = ids
    .filter((id) => livre(id) && est(id).estado === 'reprovada' && est(id).rodada === 1)
    .map((task) => ({ task, papel: 'correcao'          }));
  const novas = plano.tasks
    .filter((t) => livre(t.id) && est(t.id).estado === 'pendente' && t.deps.every((d) => depLiberada(estados, d)))
    .map((t) => ({ task: t.id, papel: 'implementador'          }));
  const itens = [...correcoes, ...revisores, ...novas];
  if (itens.length > 0) {
    if (capacidade >= 1) return despachar(itens);
    // GM-27 T7: sem slot, `continuar` não gasta slot e sai quando a task o admite; `retomar` e `assumir` esperam, como hoje
    const seguir = passos().find((x) => x.passo === 'continuar');
    return seguir === undefined ? { tipo: 'esperar', motivo: 'sem slot livre' } : andar(seguir);
  }

  // (8) Tudo integrado: com proposta aberta a spec está em disputa, então nem `concluir` nem entrega (REQ-EME-2).
  const esperaEmenda = ()           => ({ tipo: 'esperar', motivo: 'emenda', propostas: abertas });
  if (ids.every((id) => est(id).estado === 'integrada' || FORA.includes(est(id).estado))) {
    if (abertas.length > 0) return esperaEmenda();
    // Com task inválida o resto está pronto, mas a entrega não: nunca `concluir`; cai no (9), que espera agente vivo e só para quando nada mais é acionável.
    if (invalidas.size === 0) return donoAberto ? aprender() : { tipo: 'concluir' };
  }

  // (9)
  // GM-27 T7: com `vivos` > 0 `continuar` ainda sai (a minha executora, a minha de antes); a espera por agente vive só quando alguma task é minha, morta ou sem dona, ou quando nada está em voo.
  const emVoo9 = passos();
  const seguir9 = grupo1(emVoo9);
  if (seguir9 !== undefined) return seguir9;
  if (emVoo9.length === 0 ? sinais.vivos > 0 : emVoo9.some((x) => x.passo === 'agentes_vivos')) return { tipo: 'esperar', motivo: 'agentes vivos' };
  const assumir = emVoo9.find((x) => x.passo === 'assumir');
  if (assumir !== undefined) return { tipo: 'assumir', task: assumir.id };
  if (emVoo9.some((x) => x.passo === 'dono_vivo')) return { tipo: 'esperar', motivo: 'dono_vivo' };
  const esperando = esperaDeclarada(emVoo9, 'coberta', 'coberta_sem_dono', 'entrega_retomar');
  if (esperando !== undefined) return esperando;
  const noLimite = ids.find((id) => est(id).estado === 'no_teto');
  if (noLimite !== undefined) return { tipo: 'parar', motivo: 'teto_rodadas', task: noLimite };
  // Task em voo sem agente vivo morreu, congelada ou não: a emenda não a explica. Só chega aqui a que gastou a retomada (passo 4).
  const morta = emVoo9.find((x) => x.passo === 'gasta');
  if (morta !== undefined) return { tipo: 'parar', motivo: 'nao_conseguiu', task: morta.id };
  const esperaFinal = esperaDeclarada(emVoo9, 'entrega_gasta');
  if (esperaFinal !== undefined) return esperaFinal;
  // Só espera o dono quando TUDO que falta está congelado; uma task fora do congelamento que ninguém despacha está presa.
  const faltam = ids.filter((id) => est(id).estado !== 'integrada' && !FORA.includes(est(id).estado));
  // REQ-HIG-1 D: nada mais a fazer além da task inválida (que não anda sozinha): para nomeando a task. Só aqui, depois de espera, retomada, teto e emenda.
  if (faltam.length === 0 && invalidas.size > 0) return { tipo: 'parar', motivo: 'nao_conseguiu', task: [...invalidas.keys()][0] };
  // GM-31 T3: parada = não integrada e segurada ou congelada; quem depende dela também espera. Nunca `nao_conseguiu` por isso.
  const parada = (id        )          => de(estados, id) !== 'integrada' && (congeladas.has(id) || presas.has(id));
  const espera = (id        )          => parada(id) || ancestrais(plano, id).some(parada);
  if (faltam.every(espera)) return faltam.some((id) => presas.has(id)) ? { tipo: 'esperar', motivo: 'fila' } : esperaEmenda();
  // O que resta só espera a task inválida (dependentes dela): a causa é ela, não o dependente.
  if (invalidas.size > 0) return { tipo: 'parar', motivo: 'nao_conseguiu', task: [...invalidas.keys()][0] };
  // Sem agente vivo e sem próxima ação (ex.: task iniciada cujo agente morreu): para, nunca em silêncio.
  return { tipo: 'parar', motivo: 'nao_conseguiu', task: faltam.find(livre)           };
}

// ───────────────────────────────────────────────────────────── GM-15 T36 (REQ-AUT-1, emendas 22 e 24): progresso medido e freios da liberação da Sombra

                                                                                                               

/** Janela de "mesmo trecho" (emenda 24 m.1): o mesmo arquivo a até 10 linhas de distância. */
export const TRECHO_LINHAS = 10;
/** Orçamento (REQ-SOM-2, #87, D-G22): tempo ou tokens da task acima de 4,5 vezes o esperado pelo tamanho: mediana das integradas medidas × raiz(arquivos da task ÷ mediana de arquivos dessas integradas). */
export const FATOR_ORCAMENTO = 4.5;
/** GM-38 T2 (REQ-SOM-2): silêncio do diário acima disto (estrito) sai do tempo medido das passadas. LIMITE: trabalho real por mais tempo sem nenhum evento da entrega também sai. */
const VAO_DO_DIARIO_MS = 60 * 60_000;
/** Liberações da Sombra com `abordagem_nova` que esgotam a task (emenda 22 l.3). */
export const ABORDAGENS_MAX = 2;

// A extensão começa por LETRA: versão ("2.1.0", "v2.1.0-alpha.2") não é arquivo (T36 r1 MINOR-6).
const LOCAL_RE = /([A-Za-z0-9_./@-]+\.[A-Za-z][A-Za-z0-9]*)(?::(\d+))?/;

/** Caminho do achado na forma relativa à raiz do repo: tira `./`, a raiz e o `.harness/worktrees/<entrega>/<task>/` ou o antigo `.harness/worktrees/<task>/` (o mesmo arquivo citado absoluto num ciclo e relativo no outro é UM achado). */
function relativoARaiz(arquivo        , raiz         )         {
  let n = arquivo;
  if (typeof raiz === 'string' && raiz !== '') {
    const base = `${raiz.replace(/\/+$/, '')}/`;
    // Novo = entrega (`[A-Z]+-\d+`) + id de task (forma de ID_RE do CLI) + `/`; o resto é o antigo (1 nível). Limite: antigo cuja task tem forma de entrega (`GM-2/src/a.ts`) lê-se como novo; só pelo texto não se distingue.
    if (n.startsWith(base)) n = n.slice(base.length).replace(/^\.harness\/worktrees\/(?:[A-Z]+-\d+\/[A-Za-z0-9][A-Za-z0-9_-]{0,31}\/|[^/]+\/)/, '');
  }
  return n.replace(/^(?:\.\/)+/, '');
}

/**
 * Os achados BLOCKER/MAJOR de um `review-r<n>.md` (o revisor grava um por linha, `agents/gabarito-revisor.md`): a 1ª severidade da linha e o 1º
 * `arquivo[:linha]` (nome com extensão) dela; sem arquivo ⇒ `arquivo: null`. MINOR e linha sem severidade não entram. Total: nunca lança.
 */
export function achadosDeReview(texto        , raiz         )                   {
  const saida                   = [];
  if (typeof texto !== 'string') return saida;
  for (const l of texto.split(/\r?\n/)) {
    const sev = /\b(BLOCKER|MAJOR)\b/.exec(l);
    if (sev === null) continue;
    const loc = LOCAL_RE.exec(l.slice(sev.index + sev[0].length));
    saida.push({ severidade: sev[1]                       , arquivo: loc === null ? null : relativoARaiz(loc[1], raiz), linha: loc === null || loc[2] === undefined ? null : Number(loc[2]) });
  }
  return saida;
}

                                                                            

/**
 * A régua ÚNICA do progresso (emenda 24 m.1), pura sobre os textos dos reviews do ÚLTIMO e do ciclo ANTERIOR: progresso = nenhum BLOCKER/MAJOR do último com o
 * mesmo arquivo e trecho (±`TRECHO_LINHAS` linhas; achado com arquivo e sem linha casa o arquivo todo) de um do anterior E total BLOCKER+MAJOR não maior.
 * Review ausente, vazio ou sem nenhum BLOCKER/MAJOR legível ⇒ `progresso: null` com motivo (conta como sem progresso: falha não vira sucesso).
 */
export function progressoMedido(ultimo                           , anterior                           , raiz         )                  {
  const quem = (t                           , nome        )                            => {
    if (typeof t !== 'string' || t.trim() === '') return `review do ${nome} ciclo ausente ou vazio`;
    const a = achadosDeReview(t, raiz);
    return a.length === 0 ? `review do ${nome} ciclo sem nenhum BLOCKER/MAJOR legível` : a;
  };
  const u = quem(ultimo, 'último');
  if (typeof u === 'string') return { progresso: null, motivo: u };
  const a = quem(anterior, 'anterior');
  if (typeof a === 'string') return { progresso: null, motivo: a };
  for (const x of u) {
    if (x.arquivo === null) continue;
    const igual = a.find((y) => y.arquivo === x.arquivo && (x.linha === null || y.linha === null || Math.abs(x.linha - y.linha) <= TRECHO_LINHAS));
    if (igual !== undefined) return { progresso: false, motivo: `o achado ${x.arquivo}${x.linha === null ? '' : `:${x.linha}`} reapareceu do ciclo anterior (${igual.arquivo}${igual.linha === null ? '' : `:${igual.linha}`})` };
  }
  if (u.length > a.length) return { progresso: false, motivo: `${u.length} BLOCKER/MAJOR no último ciclo contra ${a.length} no anterior` };
  return { progresso: true, motivo: `${u.length} BLOCKER/MAJOR no último ciclo contra ${a.length} no anterior, nenhum no mesmo trecho` };
}

const medianaDe = (v          )                => {
  if (v.length === 0) return null;
  const o = [...v].sort((x, y) => x - y);
  const m = o.length >> 1;
  return o.length % 2 === 1 ? o[m] : (o[m - 1] + o[m]) / 2;
};

/** Arquivos da task no plano (REQ-SOM-2), no mínimo 1: task sem arquivos, ou fora do plano, pesa como 1. */
function arquivosDaTask(plano       , id        )         {
  const t = (plano?.tasks ?? []).find((x) => x.id === id);
  return Math.max(1, Array.isArray(t?.arquivos) ? t.arquivos.length : 0);
}

/** Limite do orçamento: `FATOR_ORCAMENTO` × mediana × raiz(arquivos da task ÷ mediana de arquivos das mesmas integradas). Com arquivos iguais a raiz é 1 (limite exato = 4,5 × mediana). */
const limiteDoOrcamento = (mediana        , arquivos        , medianaDeArquivos        )         => FATOR_ORCAMENTO * mediana * Math.sqrt(arquivos / medianaDeArquivos);

                                          

/**
 * Vãos do diário da entrega (REQ-SOM-2): trechos de mais de `VAO_DO_DIARIO_MS` entre dois eventos seguidos, de qualquer tipo, na ordem de `ordenar`. Espera e pausa declaradas
 * não entram. Um `ts` contraditório na sessão pode sobrepor dois vãos: a sobreposição fica só no primeiro, para nenhum minuto ser descontado 2 vezes.
 */
function vaosDoDiario(evs          )           {
  const vaos           = [];
  for (let i = 1; i < evs.length; i++) {
    const v = { de: Date.parse(evs[i - 1].ts), ate: Date.parse(evs[i].ts) };
    if (v.ate - v.de > VAO_DO_DIARIO_MS) vaos.push(v);
  }
  vaos.sort((a, b) => a.de - b.de);
  let coberto = -Infinity;
  for (const v of vaos) {
    v.de = Math.max(v.de, coberto);
    coberto = Math.max(coberto, v.ate);
  }
  return vaos;
}

/** Tempo medido da task (ms): soma, em ordem, de cada `task.iniciada` até o 1º `task.concluida` (implementador e correção) ou `review.veredito` (revisor) seguinte, menos a parte coberta por `vaos`; início sem fim não conta. */
function tempoDaTask(eventos          , task        , vaos          )         {
  let total = 0;
  let aberto                                       = null;
  for (const e of eventos) {
    if (e.dados?.task !== task || !TIPOS_DE_TASK.includes(e.tipo)) continue;
    if (e.tipo === 'task.iniciada') {
      aberto = { ms: Date.parse(e.ts), fecha: e.dados?.papel === 'revisor' ? 'review.veredito' : 'task.concluida' };
    } else if (aberto !== null && e.tipo === aberto.fecha) {
      const de = aberto.ms;
      const ate = Date.parse(e.ts);
      const d = vaos.reduce((resto, v) => resto - Math.max(0, Math.min(ate, v.ate) - Math.max(de, v.de)), ate - de);
      if (Number.isFinite(d) && d > 0) total += d;
      aberto = null;
    } else if (e.tipo === 'task.reaberta') aberto = null;
  }
  return total;
}

/**
 * Tokens medidos da task: entrada + saída + criação de cache dos `custo.medicao` que citam `task` (leitura de cache não conta, a régua do teto de tokens); nenhum ⇒ `null`.
 * LIMITE DECLARADO (T36 r1 MINOR-1, D-G18 "tokens quando medidos"): hoje NENHUM produtor grava `custo.medicao` com `task` (o `uso-subagent.mjs` grava o agente, não a task),
 * então esta fonte fica inerte e só o TEMPO freia o orçamento; quando um produtor passar a gravar `task`, os tokens entram sem mudar esta regra. Não há produtor novo aqui.
 */
function tokensDaTask(eventos          , task        )                {
  let total                = null;
  for (const e of eventos) {
    if (e.tipo !== 'custo.medicao' || e.dados?.task !== task) continue;
    let soma = 0;
    for (const c of ['input_tokens', 'output_tokens', 'cache_creation']) {
      const n = e.dados?.[c];
      if (typeof n === 'number' && Number.isFinite(n) && n >= 0) soma += n;
    }
    total = (total ?? 0) + soma;
  }
  return total;
}

/**
 * Vigência da `decisao.sombra` numa função só (GM-23 T3, emenda 6): `vigentes` (diario-puro.ts) e `sombraRecusou` chamam esta. Puro sobre a lista de eventos.
 * Entre as decisões de forma válida do mesmo hash: `substitui {sessao, seq}` que aponta uma decisão do MESMO hash tira o alvo da disputa (em cadeia: A<-B<-C vence C;
 * alvo inexistente, de outro hash ou a própria decisão é ignorado); das que sobraram vence a mais recente na ordem do diário; se todas foram substituídas (ciclo),
 * vale a mais recente de todas. Diário fora de ordem ou ilegível ⇒ mapa vazio. `pos` é a posição na ordem do diário.
 */
export function vigenciaDaSombra(eventos          )                                          {
  const saida = new Map                                    ();
  if (!Array.isArray(eventos)) return saida;
  const o = ordenar(eventos);
  if (!o.ok) return saida;
  const porHash = new Map                                      ();
  o.eventos.forEach((e, pos) => {
    if (e.tipo !== 'decisao.sombra' || formaInvalida(e.tipo, e.dados) !== null) return;
    const h = (e.dados                             ).pergunta_hash;
    porHash.set(h, [...(porHash.get(h) ?? []), { e, pos }]);
  });
  for (const [h, lista] of porHash) {
    const substituidas = new Set        ();
    for (const { e } of lista) {
      const s = (e.dados                                                   ).substitui;
      if (s === undefined) continue;
      const alvo = lista.find((c) => c.e.sessao === s.sessao && c.e.seq === s.seq);
      if (alvo !== undefined && alvo.e !== e) substituidas.add(alvo.e);
    }
    const livres = lista.filter((c) => !substituidas.has(c.e));
    saida.set(h, (livres.length > 0 ? livres : lista).at(-1)                              );
  }
  return saida;
}

/**
 * GM-23 T3 (REQ-TETO-1, DT2, S16): a Sombra recusou a liberação da task e nada mudou depois. A recusa é uma `decisao.sombra` VIGENTE (a substituída não conta) com `libera: false`,
 * da task, sem `fora_da_regra`, de um hash que tem `sombra.consulta` da task. Ela vale até o próximo `review.veredito` ou `task.reaberta` da task, ou `spec.emendada` de proposta da task
 * (`daAncora` sobre os `reqs` dela), na ordem do diário. Puro sobre `evs` (já ordenados); a vigência é a de `vigenciaDaSombra`, a mesma que `vigentes` (diario-puro.ts) usa.
 */
function sombraRecusou(plano       , evs          , task        )          {
  const reqs = (plano?.tasks ?? []).find((t) => t.id === task)?.reqs ?? [];
  const ehObj = (x         )                               => x !== null && typeof x === 'object' && !Array.isArray(x);
  const consultados = new Set        ();
  let reabre = -1;
  evs.forEach((e, pos) => {
    if (!ehObj(e) || !ehObj(e.dados)) return;
    if (e.tipo === 'sombra.consulta' && e.dados.task === task && formaInvalida(e.tipo, e.dados) === null) consultados.add(e.dados.pergunta_hash          );
    else if ((e.tipo === 'review.veredito' || e.tipo === 'task.reaberta') && e.dados.task === task) reabre = pos;
  });
  const aprovadas = new Map(projetarEmendas(evs).aprovadas.map((p) => [p.seq, p]));
  for (const [seq, f] of fecharJulgamentos(evs)) {
    const p = aprovadas.get(seq);
    if (f.aprova && p !== undefined && daAncora(p, task, reqs)) reabre = Math.max(reabre, evs.indexOf(f.evento));
  }
  for (const [h, v] of vigenciaDaSombra(evs)) {
    if (!consultados.has(h)) continue;
    const d = v.e.dados                           ;
    if (d.task === task && d.libera === false && d.fora_da_regra !== true && v.pos > reabre) return true;
  }
  return false;
}

                                                                                                                                                                 

/**
 * Os freios da liberação pela Sombra, a regra ÚNICA do `liberar --origem sombra`, do `proxima` e do lote do dono (emendas 22 l.3 e 24 m.2), puros sobre o diário:
 * (1) `abordagens_esgotadas`: `ABORDAGENS_MAX` liberações da Sombra desta task com `abordagem_nova` (texto não vazio); as do dono não contam nem zeram;
 * (2) `orcamento_estourado` (REQ-SOM-2): tempo da task OU tokens medidos acima de `FATOR_ORCAMENTO` × a mediana das tasks integradas do plano (só as com medida > 0
 * entram) × raiz(arquivos da task ÷ mediana de arquivos dessas mesmas integradas); arquivos são os do plano, no mínimo 1. O tempo, na task e nas integradas, é sem os vãos do diário (`vaosDoDiario`). `semMediana`: nenhuma mediana (nem de tempo nem de tokens) ⇒ sem freio por orçamento e o `proxima` avisa. Diário que não ordena ⇒ sem freio.
 */
export function freioDaLiberacao(plano       , eventos          , task        )                                                          {
  const ord = Array.isArray(eventos) ? ordenar(eventos) : { ok: false          };
  if (!ord.ok) return { freio: null, semMediana: false };
  const evs = ord.eventos;
  const abordagens = evs.filter((e) => e.tipo === 'task.reaberta' && e.dados?.task === task && e.dados?.origem === 'sombra' && typeof e.dados?.abordagem_nova === 'string' && e.dados.abordagem_nova.trim() !== '').length;
  const integradas = (plano?.tasks ?? []).map((t) => t.id).filter((id) => {
    const r = estadoDe(evs.filter((e) => TIPOS_DE_TASK.includes(e.tipo) && e.dados?.task === id));
    return !('invalido' in r) && r.estado === 'integrada';
  });
  // REQ-SOM-2: a mediana de arquivos olha SÓ as integradas que entraram na mediana de tempo (e, nos tokens, as da mediana de tokens)
  const vaos = vaosDoDiario(evs);
  const comTempo = integradas.map((id) => ({ id, v: tempoDaTask(evs, id, vaos) })).filter((x) => x.v > 0);
  const comTokens = integradas.flatMap((id) => { const v = tokensDaTask(evs, id); return v !== null && v > 0 ? [{ id, v }] : []; });
  const medT = medianaDe(comTempo.map((x) => x.v));
  const medK = medianaDe(comTokens.map((x) => x.v));
  const arquivosMedT = medianaDe(comTempo.map((x) => arquivosDaTask(plano, x.id)));
  const arquivosMedK = medianaDe(comTokens.map((x) => arquivosDaTask(plano, x.id)));
  const arquivos = arquivosDaTask(plano, task);
  const semMediana = medT === null && medK === null;
  if (abordagens >= ABORDAGENS_MAX) {
    return { freio: { motivo: 'abordagens_esgotadas', resumo: `${abordagens} abordagens novas da Sombra e a task voltou ao teto sem convergir` }, semMediana };
  }
  // GM-31 T3: a Sombra falhou 2 vezes na pergunta deste teto: a oferta encerra e o teto vai ao dono (sombraDecideOTeto, lote, painel, Stop e mod leem este freio)
  if (falhasDoTeto(evs, task) >= FALHAS_DA_SOMBRA_MAX) {
    return { freio: { motivo: 'sombra_falhou', resumo: `a Sombra falhou ${FALHAS_DA_SOMBRA_MAX} vezes na pergunta desta liberação: só o dono decide` }, semMediana };
  }
  // GM-31 T3 r1: a Sombra respondeu fora da regra à pergunta deste teto: a oferta encerra e o teto vai ao dono com a resposta dela (a mesma vigência da recusa)
  const fora = foraDaRegraDoTeto(plano, evs, task);
  if (fora !== null) {
    const linha = fora.resposta.replace(/\s+/g, ' ').trim();
    return { freio: { motivo: 'fora_da_regra', resumo: `a Sombra respondeu fora da regra à pergunta desta liberação${linha === '' ? '' : `: ${linha.length > 160 ? `${linha.slice(0, 159)}…` : linha}`}` }, semMediana };
  }
  if (sombraRecusou(plano, evs, task)) {
    return { freio: { motivo: 'sombra_recusou', resumo: 'a Sombra recusou a liberação e não há veredito, reabertura nem emenda da task depois da recusa' }, semMediana };
  }
  const min = (ms        )         => Math.round((ms / 60_000) * 10) / 10;
  const tempo = tempoDaTask(evs, task, vaos);
  const fator = String(FATOR_ORCAMENTO).replace('.', ',');
  if (medT !== null && arquivosMedT !== null) {
    const limite = limiteDoOrcamento(medT, arquivos, arquivosMedT);
    if (tempo > limite) {
      return { freio: { motivo: 'orcamento_estourado', resumo: `gastou ${min(tempo)} min contra a mediana de ${min(medT)} min das integradas (arquivos: ${arquivos} na task, ${arquivosMedT} na mediana); limite ${min(limite)} min (${fator}× o esperado pelo tamanho)` }, semMediana };
    }
  }
  const tokens = tokensDaTask(evs, task);
  if (medK !== null && arquivosMedK !== null && tokens !== null) {
    const limite = limiteDoOrcamento(medK, arquivos, arquivosMedK);
    if (tokens > limite) {
      return { freio: { motivo: 'orcamento_estourado', resumo: `gastou ${tokens} tokens contra a mediana de ${medK} das integradas (arquivos: ${arquivos} na task, ${arquivosMedK} na mediana); limite ${Math.round(limite)} tokens (${fator}× o esperado pelo tamanho)` }, semMediana };
    }
  }
  return { freio: null, semMediana };
}

/**
 * GM-15 T36 r1 (MAJOR-2): QUEM decide a task no teto, a regra ÚNICA do `proxima` (oferta da pergunta), do lote do dono e do painel (PAROU, trava longa e DEPENDE):
 * a Sombra decide (`true`) com `sombra.libera_teto` ligado em origin e nenhum freio (`freioDaLiberacao`); com a flag desligada ou um freio, é o dono (`false`). Puro, nunca lança.
 */
export function sombraDecideOTeto(plano       , eventos          , task        , liberaTeto         )          {
  if (liberaTeto !== true) return false;
  try { return freioDaLiberacao(plano, eventos, task).freio === null; } catch { return false; }
}

/**
 * GM-15 T39 (MAJOR-1 do review final): `sombra.libera_teto` lido de `lerConfigOrigin` (`{fonte, cfg}`), a leitura usada pelo Stop e pelo mod (`configDoLote` e `liberarComoSombra` em loop.mjs mantêm leitura própria, de mesma semântica): só vale a config de
 * `origin/HEAD` (`fonte: 'origin'`; a local não conta) com `sombra.libera_teto === true`. Qualquer outra forma ⇒ `false` (desligado). Puro, nunca lança.
 */
export function liberaTetoDeOrigin(origin         )          {
  const o = origin                                                                                                      ;
  const s = o?.fonte === 'origin' ? o.cfg?.sombra : undefined;
  return s !== null && typeof s === 'object' && s.libera_teto === true;
}

/** GM-36 T4: a frase do total, a MESMA em todo lugar que o mostra (`4 reprovações no total`; `1 reprovação no total`). */
export const fraseDoTotal = (n        )         => `${n} ${n === 1 ? 'reprovação' : 'reprovações'} no total`;

/**
 * GM-36 T4 (REQ-TET-3, #135 itens 1 e 3): o total de reprovações da task na vida inteira dela, a conta ÚNICA do `proxima`, do lote, do DEPENDE, da ATENÇÃO, do liberar e do brief da Sombra.
 * Conta os `review.veredito` REPROVADO na ordem do diário, só os dados FORA de `no_teto` (ali o veredito é avulso, `chaveDe`). Liberação, retomada e volta de fora não zeram.
 * Só devolve número com reprovação em ciclo ANTERIOR: a task voltou a `pendente` (rodada 0) saindo do teto ou de fora (`adiada`, `cortada`); no 1º teto o total repetiria a rodada e é `null`.
 * Liberar uma órfã mantém a rodada (ou volta de `implementando`, sem veredito) e não é ciclo novo. Diário que não ordena, ou task que não projeta ⇒ `null`: nunca um número inventado. Só informação:
 * nada decide por ele (D-G17). Puro, nunca lança.
 */
export function reprovacoesDaTask(eventos          , task        )                {
  try {
    const ord = ordenar(eventos); // não é lista ⇒ lança ⇒ `null` (o `catch` abaixo)
    if (!ord.ok) return null;
    let estado             = 'pendente';
    let rodada = 0;
    let total = 0;
    let anteriores = 0;
    for (const e of ord.eventos) {
      if (!TIPOS_DE_TASK.includes(e.tipo) || e.dados?.task !== task) continue;
      const c = chaveDe(e, rodada, estado);
      if (typeof c === 'string') return null;
      const proximo = TRANSICOES[estado][c.chave];
      if (proximo === undefined) return null;
      if (e.tipo === 'review.veredito' && e.dados?.veredito === 'REPROVADO' && estado !== 'no_teto') total += 1;
      // o ciclo que acaba é o anterior: saída do teto ou de fora para `pendente`
      if (proximo === 'pendente' && (estado === 'no_teto' || estado === 'adiada' || estado === 'cortada')) anteriores = total;
      rodada = proximo === 'pendente' ? 0 : (c.rodada ?? rodada);
      estado = proximo;
    }
    return anteriores > 0 ? total : null;
  } catch { return null; }
}
