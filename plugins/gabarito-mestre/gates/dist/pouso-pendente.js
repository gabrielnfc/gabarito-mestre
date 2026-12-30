                                         
import { pousoDaFronteira } from './pouso.js';
import { limiteDoContexto,                     } from './limite-contexto.js';

/**
 * Pouso pendente (GM-14 FIEL-14 e): a ÚNICA definição. `loop.mjs proxima` (via `proximaAcao`), o hook Stop, o mod (a contagem de tentativas) e o painel
 * (via `dependeDe`) a importam; nenhuma outra regra decide se a conversa ainda precisa ser limpa. Pura e sem `node:` (o mod a importa). A fronteira é a de `pousoDaFronteira` (pouso.ts), a única.
 *
 * Só vale com onboarding (FIEL-14 h) no modo por evento: 2º argumento `onboarding === true`, senão `{pendente:false}`.
 *
 * GM-14 T53 (emendas 52 e 53), invariante POR SESSÃO. Quem decide é sempre a sessão que pergunta, pela PRÓPRIA leitura de contexto
 * (`.harness/contexto/<sessao>.json`, fonte `mod`, até 120 s); nenhuma sessão libera ou prende outra (nem sucessora, nem cache, nem janela):
 *  - leitura própria fresca ⇒ pendente = há `sessao.pouso` e a própria leitura segue em X ou acima (o /clear não a limpou); abaixo de X não há pendência;
 *  - sem leitura própria fresca (mod desligado, sessão sem mod) ⇒ a regra sem mod: `sessao.pouso` sem `sessao.inicio {origem: 'clear'}` posterior, de outra sessão OU
 *    da mesma (GM-23 T2, M5/#62: o id pode ser reaproveitado; sessão paralela, `startup` e `resume` não tiram; `ts` ilegível no início ⇒ ele não conta).
 *  - GM-15 T33 (emenda 12, g.18): ACRESCENTA um caminho de fechamento, sem tirar nenhum. Sem leitura própria, o pouso também fecha quando há `sessao.retomada`
 *    (ou `sessao.inicio` de origem diferente de `clear`) de sessão DIFERENTE da que pousou, posterior ao pouso, E a leitura medida DESSA sessão nova (a mesma
 *    fonte, validade e X de `leituraPropria`, em `medicao.leituras`) está abaixo de X; sem medição dela, esse caminho não fecha. `sessao.inicio {clear}` segue
 *    fechando como antes, sem leitura.
 * `sessao.pouso.tentativa {n}` (a repetição do pouso pelo mod) NÃO é `sessao.pouso`: não entra na procura do último pouso, portanto não muda `seq`
 * (a chave do push `chavePouso`, mod/painel.mjs). Só conta tentativas (`tentativasDoPouso`).
 */
                                                                                             

export const VALIDADE_LEITURA_MS = 120_000;
/** Tentativas do pouso por fronteira (por veredito): o 1º `sessao.pouso` mais as repetições. A 4ª não existe: `loop.parar {sem_pouso}`. */
export const MAX_TENTATIVAS = 3;
export const ESPERA_ENTRE_TENTATIVAS_MS = 60_000;

/**
 * `.harness/contexto/<sessao>.json` `{percent, fonte, em}`; `emMs` já em número. GM-26 T2 (REQ-TOK-1): `tokens` e `janela` (o mod grava a partir de `$.session.usage().context`),
 * `aguardando` (1º turno depois do /clear: a leitura é parcial, "medindo", nunca zero), `base` (a base da sessão, de `base.<sessao>.json`, posta por quem lê)
 * e `x` (o limite em % da janela, posto por `comLimite`; ausente ⇒ vale o `x` do chamador). Arquivo antigo, sem esses campos, segue valendo só pela porcentagem.
 */
                                                                                                                                                                          
                       
            
                  
                                                                                                                                   
                             
                                                                       
                      
  

/** `x` que nunca é atingido: a leitura `aguardando` (parcial) não é limite (a tabela de `contextoDaDecisao`). Acima de 100 %. */
export const X_NUNCA = 101;

/** O `x` desta leitura: o que `comLimite` pôs nela (o limite em tokens, em % da janela) ou, sem ele (leitura antiga), o do chamador. A ÚNICA comparação com o limite. */
export const xDe = (l         , med         )         => l.x ?? med.x;

/**
 * GM-26 T2 (REQ-TOK-1): põe em `l` o `x` e o `percent` exatos da regra única `limiteDoContexto` (limite-contexto.ts). `aguardando` ⇒ `x = X_NUNCA`, sem aviso de falta de tokens;
 * sem tokens ou janela ⇒ o `x` do chamador (`xPct`) e o `percent` da leitura. Quem lê o disco (loop.mjs, Stop, mod, painel, responder) a chama antes de montar a `Medicao`. Pura.
 */
export function comLimite(l         , xPct        , config                )          {
  if (l.aguardando === true) return { ...l, x: X_NUNCA };
  const r = limiteDoContexto({ tokens: l.tokens ?? null, janela: l.janela ?? null, percent: l.percent, base: l.base ?? null }, xPct, config);
  return { ...l, x: r.x, percent: r.percent === null ? l.percent : Math.min(100, r.percent) };
}

const msDe = (e        )         => (typeof e?.ts === 'string' ? Date.parse(e.ts) : Number.NaN);

/** Parse de um `contexto/<sessao>.json` (texto). Fora da forma, `percent` fora de [0,100] ou `em` ilegível ⇒ `null`. Nunca lança. */
export function lerLeitura(sessao        , texto        )                 {
  let j         ;
  try { j = JSON.parse(texto); } catch { return null; }
  if (j === null || typeof j !== 'object' || Array.isArray(j)) return null;
  const o = j                           ;
  // GM-26 T5 r1 (MAJOR 4): `aguardando: true` SEM `percent` é "medindo" (o mod ainda não tem a medida do 1º turno depois do /clear): é leitura, nunca "sem leitura" nem zero de verdade.
  // O `percent: 0` é só para a forma; quem decide lê `aguardando` (`comLimite` põe `X_NUNCA`). `percent` presente e fora da forma segue sendo arquivo corrompido. Regra ÚNICA: CLI, Stop e painel.
  const medindo = o.aguardando === true && !Object.hasOwn(o, 'percent');
  const percent = medindo ? 0 : o.percent;
  if (typeof percent !== 'number' || !Number.isFinite(percent) || percent < 0 || percent > 100) return null;
  if (typeof o.fonte !== 'string' || typeof o.em !== 'string') return null;
  const em = Date.parse(o.em);
  if (!Number.isFinite(em)) return null;
  const leitura          = { sessao, percent, fonte: o.fonte, emMs: em };
  // campos do GM-26: ausente é leitura antiga (vale); presente e fora da forma é arquivo corrompido (ausente ≠ corrompido): sem leitura
  for (const campo of ['tokens', 'janela']         ) {
    if (!Object.hasOwn(o, campo)) continue;
    const v = o[campo];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || (campo === 'janela' && v === 0)) return null;
    leitura[campo] = v;
  }
  if (Object.hasOwn(o, 'aguardando')) {
    if (typeof o.aguardando !== 'boolean') return null;
    leitura.aguardando = o.aguardando;
  }
  return leitura;
}

/** A leitura PRÓPRIA da sessão que pergunta, se fresca (`mod`, até 120 s, no máximo 5 s no futuro); senão `null`. */
export function leituraPropria(med                     )                 {
  if (med === undefined || med.sessaoAtual === null) return null;
  const l = med.leituras.find((x) => x.sessao === med.sessaoAtual);
  if (l === undefined || l.fonte !== 'mod' || !Number.isFinite(l.emMs) || !Number.isFinite(l.percent) || l.percent < 0 || l.percent > 100) return null;
  return med.agoraMs - l.emMs <= VALIDADE_LEITURA_MS && l.emMs - med.agoraMs <= 5_000 ? l : null;
}

/** `true` quando a leitura própria fresca está em X ou acima: a sessão não pode despachar. Desconhecido não é teto. */
export function noTeto(med         )          {
  const l = leituraPropria(med);
  return l !== null && l.percent >= xDe(l, med);
}

function ultimoPouso(eventos          )                                   {
  let ultimo                = null;
  let ms = Number.NEGATIVE_INFINITY;
  for (const e of eventos) {
    if (e?.tipo !== 'sessao.pouso') continue; // a tentativa (`sessao.pouso.tentativa`) NÃO é pouso: tipo diferente, igualdade estrita
    const t = msDe(e);
    const m = Number.isFinite(t) ? t : Number.NEGATIVE_INFINITY;
    if (ultimo === null || m >= ms) { ultimo = e; ms = m; }
  }
  return ultimo === null ? null : { e: ultimo, ms };
}

/** GM-38 T11 (#241): o `sessao.pouso` que o `pousar` do CLI grava (`via: 'dono'`): um PEDIDO de /clear, não uma tentativa. O do mod não leva `via`; dados ilegíveis ⇒ `false` (na dúvida, é tentativa). */
const pedidoDoCli = (e        )          => (e.dados                                  )?.via === 'dono';

/** O último `sessao.pouso` é um pedido do CLI (`pedidoDoCli`)? Sem pouso ⇒ `false`. */
export function ultimoPousoEhDoCli(eventos          )          {
  const p = ultimoPouso(eventos);
  return p !== null && pedidoDoCli(p.e);
}

/**
 * Tentativas do pouso desta fronteira (a do último `review.veredito`): `sessao.pouso` mais `sessao.pouso.tentativa` com `ts` depois dele, de QUALQUER sessão
 * (um laço de /clear não se desfaz por seq novo, por sessão nova nem por submit falho). `n` = quantas (depois da última `sessao.limpa` confirmada, GM-32 T41), `ultimoMs` = a mais recente, zerada ou não (ou `null`).
 * GM-26 T2: com `sessao`, só os gravados POR ELA (o limite por sessão tem um pouso só; três conversas de planejamento em dias diferentes não tiram a quarta); não depende de `sessao.inicio`.
 * GM-38 T11 (#241): o pedido do CLI (`pedidoDoCli`) fica fora de `n` e de `ultimoMs`: nenhum /clear foi tentado.
 */
export function tentativasDoPouso(eventos                             , sessao         )                                         {
  if (!Array.isArray(eventos)) return { n: 0, ultimoMs: null };
  let veredito = Number.NEGATIVE_INFINITY;
  for (const e of eventos) {
    if (e?.tipo !== 'review.veredito') continue;
    const t = msDe(e);
    if (Number.isFinite(t) && t > veredito) veredito = t;
  }
  // GM-32 T41 (REQ-POU-1): a limpa confirmada pela base zera a contagem; só contam os pousos e tentativas DEPOIS dela
  const corte = Math.max(veredito, ultimaLimpezaConfirmada(eventos));
  let n = 0;
  let ultimo                = null;
  for (const e of eventos) {
    if (e?.tipo !== 'sessao.pouso' && e?.tipo !== 'sessao.pouso.tentativa') continue;
    if (pedidoDoCli(e)) continue;
    if (sessao !== undefined && e.sessao !== sessao) continue;
    const t = msDe(e);
    if (!Number.isFinite(t) || t <= veredito) continue;
    if (ultimo === null || t > ultimo) ultimo = t; // a espera entre dois pousos segue contando do último, zerado ou não
    if (t > corte) n += 1;
  }
  return { n, ultimoMs: ultimo };
}

/**
 * GM-32 T41 (REQ-POU-1, spec :140-142): o `ts` da última `sessao.limpa {via: 'mod'}` CONFIRMADA, ou `-Infinity`. O mod a grava no `turn.complete` normal do 1º turno depois do /clear, só com a base medida abaixo do
 * `x` de `pousoPendente` e sem base alta (`limpezaConfirmada`); aqui vale só a de uma sessão que RETOMOU depois do último `sessao.pouso` anterior a ela (`sessao.retomada` ou `sessao.inicio` que não é `clear`, de
 * sessão diferente da que pousou: `retomaramDepoisDe`, a mesma regra de `sessoesDeRetomada`). A limpa de outra conversa do mesmo checkout, a da própria conversa que pousou e a de antes de qualquer pouso não valem.
 */
function ultimaLimpezaConfirmada(eventos          )         {
  let melhor = Number.NEGATIVE_INFINITY;
  for (const e of eventos) {
    if (e?.tipo !== 'sessao.limpa' || typeof e.sessao !== 'string') continue;
    if ((e.dados                                  )?.via !== 'mod') continue;
    const t = msDe(e);
    if (!Number.isFinite(t) || t <= melhor) continue;
    let p                                   = null;
    for (const x of eventos) {
      if (x?.tipo !== 'sessao.pouso') continue;
      const m = msDe(x);
      if (Number.isFinite(m) && m < t && (p === null || m >= p.ms)) p = { e: x, ms: m };
    }
    if (p !== null && retomaramDepoisDe(eventos, p).includes(e.sessao)) melhor = t;
  }
  return melhor;
}

/**
 * GM-32 T41 (REQ-POU-1): a conta de uma limpeza do /clear confirmada pela base, numa função só (o mod a chama antes de gravar `sessao.limpa`; é o MESMO `x` de `pousoPendente`, o de `comLimite`). `l` é a leitura da
 * conversa nova com a `base` medida. Confirmada = base medida (tokens, janela e base presentes, fora de `aguardando`), SEM base alta (a folga até o limite chega) e a leitura abaixo do `x` que `comLimite` põe nela.
 * O limite que a base alta sobe (de 50 % a 75 %) não confirma: uma conversa que o /clear não baixou segue contando as tentativas. Pura.
 */
export function limpezaConfirmada(l         , xPct        , config                )          {
  if (l.aguardando === true || typeof l.base !== 'number' || typeof l.tokens !== 'number' || typeof l.janela !== 'number') return false;
  if (limiteDoContexto({ tokens: l.tokens, janela: l.janela, percent: l.percent, base: l.base }, xPct, config).baseAlta !== null) return false;
  const c = comLimite(l, xPct, config);
  return c.percent < xDe(c, { x: xPct, agoraMs: 0, sessaoAtual: null, leituras: [] });
}

const origemDe = (e        )          => (e?.dados !== null && typeof e?.dados === 'object' ? (e.dados                           ).origem : undefined);

/**
 * As sessões que podem ter retomado o trabalho depois do último pouso (g.18): `sessao.retomada` ou `sessao.inicio` de origem diferente de `clear`, de sessão
 * DIFERENTE da que pousou, com `ts` legível e posterior ao pouso. Sem repetir, na ordem do diário. Quem lê o disco usa a lista para medir cada uma (`medicaoDoPouso`).
 */
export function sessoesDeRetomada(eventos                             )           {
  if (!Array.isArray(eventos)) return [];
  const p = ultimoPouso(eventos);
  return p === null ? [] : retomaramDepoisDe(eventos, p);
}

/** As sessões de `sessoesDeRetomada` para o pouso `p` dado (GM-32 T41: a limpa confirmada é julgada contra o pouso que a antecede, não contra o último). `ts` do pouso ilegível ⇒ nenhuma. */
function retomaramDepoisDe(eventos          , p                           )           {
  if (!Number.isFinite(p.ms)) return [];
  const ids           = [];
  for (const e of eventos) {
    const t = msDe(e);
    if (!Number.isFinite(t) || t <= p.ms || e.sessao === p.e.sessao || typeof e.sessao !== 'string' || ids.includes(e.sessao)) continue;
    if (e.tipo === 'sessao.retomada' || (e.tipo === 'sessao.inicio' && origemDe(e) !== 'clear')) ids.push(e.sessao);
  }
  return ids;
}

/**
 * GM-23 T2 (REQ-POU-1, M4/#62): descarta a leitura de contexto cujo `em` é ANTERIOR ao último `sessao.inicio {origem: 'clear'}` DA PRÓPRIA sessão dela:
 * o `/clear` esvaziou a conversa, e o `percent` medido antes dele descreve a conversa que já não existe (vale também com o id reaproveitado, M5). `em` igual ao `ts`
 * do clear fica; clear de outra sessão não apaga; `ts` ilegível não conta; vale o último clear (a ordem do array não manda). A regra única de `loop.mjs`
 * (`medicaoDoPouso`, `percentDaSessao`) e do Stop. Pura, nunca lança; diário ausente ⇒ nada some.
 */
export function leiturasDepoisDoClear(eventos                             , leituras           )            {
  if (!Array.isArray(eventos)) return leituras;
  const ultimoClear = new Map                ();
  for (const e of eventos) {
    if (e?.tipo !== 'sessao.inicio' || origemDe(e) !== 'clear' || typeof e.sessao !== 'string') continue;
    const t = msDe(e);
    if (!Number.isFinite(t)) continue;
    const antes = ultimoClear.get(e.sessao);
    if (antes === undefined || t > antes) ultimoClear.set(e.sessao, t);
  }
  return leituras.filter((l) => {
    const c = ultimoClear.get(l.sessao);
    return c === undefined || !(l.emMs < c);
  });
}

/**
 * GM-23 T2 (M5/#62): o "fechou" da regra SEM leitura própria, a ÚNICA definição (`pousoPendente` e `pousoAceitoSemMod` a chamam). Fecha o pouso `p`:
 *  - `sessao.inicio {origem: 'clear'}` posterior ao pouso, de OUTRA sessão (id novo) OU da MESMA (id reaproveitado, #62); `startup`/`resume` não; `ts` ilegível não conta;
 *  - g.18: `sessao.retomada` (ou início que não é clear) de sessão diferente com a leitura medida DELA abaixo de X (sem medição, não fecha).
 */
function fechouSemMod(eventos          , p                           , medicao                     )          {
  const limpou = eventos.some((e) => {
    const t = msDe(e);
    if (!Number.isFinite(t) || !Number.isFinite(p.ms) || t <= p.ms) return false;
    return e?.tipo === 'sessao.inicio' && origemDe(e) === 'clear';
  });
  if (limpou) return true;
  return medicao !== undefined && sessoesDeRetomada(eventos).some((id) => {
    const l = leituraPropria({ ...medicao, sessaoAtual: id });
    return l !== null && l.percent < xDe(l, medicao);
  });
}

/**
 * GM-23 T2 (REQ-POU-2, S2/DT7): o `loop.mjs pousar` aceito SEM o mod. `true` quando há `sessao.pouso` com `percent` nulo (o pouso do dono, sem leitura), com onboarding, sem
 * leitura própria fresca (com ela vale a regra da leitura), e o pouso ainda não fechou (`fechouSemMod`, o mesmo critério de `pousoPendente`). `proxima` e o Stop esperam
 * o `/clear` (nada novo despacha; `pousar` vira espera); o PEDIDO de `/clear` ao dono (`pedidoDeClear`) não muda (D-P13). Pura, nunca lança.
 */
export function pousoAceitoSemMod(eventos                             , onboarding          , medicao          )          {
  if (onboarding !== true || !Array.isArray(eventos) || leituraPropria(medicao) !== null) return false;
  const p = ultimoPouso(eventos);
  if (p === null) return false;
  const d = p.e?.dados                                              ;
  if (d === null || typeof d !== 'object' || d.percent !== null) return false;
  return !fechouSemMod(eventos, p, medicao);
}

export function pousoPendente(eventos                             , onboarding          , medicao          )                {
  const nenhum                = { pendente: false, sessao: null, seq: null };
  if (!Array.isArray(eventos)) return nenhum;
  const p = ultimoPouso(eventos);
  if (p === null) return nenhum;
  const propria = leituraPropria(medicao);
  if (propria !== null && medicao !== undefined) {
    // com o mod: a própria leitura decide, sem onboarding (não depende do diário de sessão). O pouso conta só se for o da fronteira ATUAL
    // (`pousoDaFronteira`, pouso.ts: a MESMA definição do mod): um pouso de fronteira anterior não manda o dono limpar nada.
    return propria.percent >= xDe(propria, medicao) && pousoDaFronteira(eventos) ? { pendente: true, sessao: p.e.sessao, seq: p.e.seq } : nenhum;
  }
  // sem leitura própria fresca: a regra sem mod. FIEL-14 h: sem onboarding o diário não registra `sessao.inicio` (Q20), então o pendente POR EVENTO nunca teria
  // saída; o fato vem de quem chama (`temOnboarding` de `cartao-sessao.mjs`).
  if (onboarding !== true) return nenhum;
  return fechouSemMod(eventos, p, medicao) ? nenhum : { pendente: true, sessao: p.e.sessao, seq: p.e.seq };
}
