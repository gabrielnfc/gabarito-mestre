/**
 * Config do limite de contexto em tokens (GM-26 T1, REQ-TOK-1). Núcleo puro: sem I/O, sem relógio.
 * `lerConfigContexto` recebe o valor da chave `contexto` do `harness.config.json` (já lido por quem chama) e devolve a config completa:
 * chave ausente ⇒ padrão sem aviso; chave inválida ⇒ padrão COM aviso (a chave inválida nunca passa); chave de outro dono
 * (`nucleoMaxBytes`) é ignorada. `contexto` que existe mas não é objeto ⇒ padrão com aviso (corrompido ≠ ausente). Nunca lança.
 */

/** `aviso_subagent` (GM-31 T1, REQ-TOK-1): contexto do implementador acima do qual o pico gera aviso. O subagent não pousa; a medição guia o corte da task no plano seguinte. */
                                                                                                                                                                         
                                                                        

/**
 * Números de partida (REQ-POU-1): 200 mil de limite, 40 mil de folga, 60 mil de margem, 75 % da janela e 250 mil de aviso do subagent (GM-31).
 * `pouso_sem_entrega` (GM-28 T6, REQ-POU-4, #189): booleano, desligado por padrão; liga, na conversa sem loop, 1 aviso por conversa com o motivo e o comando para o dono limpar (o mod não limpa). Só vale lido de origin/HEAD (`lerContextoDeOrigin`).
 */
export const CONTEXTO_PADRAO                 = Object.freeze({ max_tokens: 200_000, folga_min: 40_000, margem_base: 60_000, teto_janela_pct: 75, aviso_subagent: 250_000, pouso_sem_entrega: false });

const CHAVES                           = ['max_tokens', 'folga_min', 'margem_base', 'teto_janela_pct', 'aviso_subagent'];

/** Inteiro ≥ 1; `teto_janela_pct` também ≤ 100. */
function valido(nome               , v         )              {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) return false;
  return nome !== 'teto_janela_pct' || v <= 100;
}

export function lerConfigContexto(cfg         )                                               {
  const config                 = { ...CONTEXTO_PADRAO };
  const avisos           = [];
  if (cfg === undefined) return { config, avisos };
  if (cfg === null || typeof cfg !== 'object' || Array.isArray(cfg)) {
    avisos.push(`contexto inválido: esperado um objeto; vale o padrão (${JSON.stringify(CONTEXTO_PADRAO)})`);
    return { config, avisos };
  }
  const o = cfg                           ;
  // GM-31 T1: a config INTEIRA onde devia vir o valor de `contexto` (chave `contexto` dentro dela) nunca é lida calada: vale o padrão, com aviso
  if (Object.hasOwn(o, 'contexto')) {
    avisos.push(`contexto inválido: recebi a config inteira, esperado o valor da chave contexto; vale o padrão (${JSON.stringify(CONTEXTO_PADRAO)})`);
    return { config, avisos };
  }
  for (const nome of CHAVES) {
    if (!Object.hasOwn(o, nome)) continue;
    const v = o[nome];
    if (!valido(nome, v)) {
      avisos.push(`contexto.${nome} inválido: esperado inteiro ${nome === 'teto_janela_pct' ? 'de 1 a 100' : '≥ 1'}; vale o padrão (${CONTEXTO_PADRAO[nome]})`);
      continue;
    }
    config[nome] = v;
  }
  // GM-28 T6: a única chave booleana; só `true` ou `false` valem (o texto "true", 1 e null caem no padrão, com aviso)
  if (Object.hasOwn(o, 'pouso_sem_entrega')) {
    const v = o.pouso_sem_entrega;
    if (typeof v === 'boolean') config.pouso_sem_entrega = v;
    else avisos.push(`contexto.pouso_sem_entrega inválido: esperado booleano (true ou false); vale o padrão (${CONTEXTO_PADRAO.pouso_sem_entrega})`);
  }
  return { config, avisos };
}

/**
 * GM-26 T2 (REQ-TOK-1): a config `contexto` a partir do que `lerConfigOrigin` (lib/config.mjs) devolve: `{cfg, invalida, motivo}`.
 * Config de origin AUSENTE (sem origin/HEAD, sem o arquivo) ⇒ padrão sem aviso; config ILEGÍVEL ou que não é objeto ⇒ padrão COM aviso (corrompido ≠ ausente);
 * senão vale `lerConfigContexto(cfg.contexto)`. Pura; entrada fora da forma ⇒ padrão sem aviso, nunca lança.
 */
export function lerContextoDeOrigin(origin                                                                            )                                               {
  if (origin === null || typeof origin !== 'object') return lerConfigContexto(undefined);
  if (origin.invalida === true) {
    const motivo = typeof origin.motivo === 'string' && origin.motivo !== '' ? origin.motivo : 'config ilegível';
    return { config: { ...CONTEXTO_PADRAO }, avisos: [`contexto: config de origin inválida (${motivo}); valem os padrões (${JSON.stringify(CONTEXTO_PADRAO)})`] };
  }
  const cfg = origin.cfg;
  if (cfg === null || cfg === undefined || typeof cfg !== 'object' || Array.isArray(cfg)) return lerConfigContexto(undefined);
  return lerConfigContexto((cfg                           ).contexto);
}

/** O que a leitura de contexto traz: tokens e janela (ausentes em leitura antiga ou no desktop), o percent do motor e a base da sessão. */
                                                                                                                            
                                                                        
                                                                                                                                             

const naoNegativo = (n         )              => typeof n === 'number' && Number.isFinite(n) && n >= 0;
const milhar = (n        )         => Math.round(n).toLocaleString('pt-BR');

/** O que, na config, segura a base alta (`null` = esta chave já basta); `possivel: false` = nem teto de 100 % comporta a base mais a folga; `baseMaxima` = a base que cabe com a config de hoje (`null` = a margem a impede). */
                                                                                                                                                               

/**
 * GM-26 T5 r1 (MAJOR 3, REQ-POU-1): o que destrava a base alta, pelo MESMO algoritmo de `limiteDoContexto`: o limite ajustado é `min(base + margem_base, max_tokens, teto_janela_pct % da janela)` e
 * precisa ficar `folga_min` acima da base. Cada exigência abaixo é necessária e, juntas, suficientes: `max_tokens ≥ base + folga_min`, teto de `ceil((base + folga_min) / janela)` % (até 100) e
 * `margem_base ≥ folga_min`. `baseMaxima` é a maior base que a config de hoje comporta (reduzir a base, tirando conectores e skills, é a outra saída). Pura.
 */
export function destravaBaseAlta(b          , config                )           {
  const preciso = b.base + config.folga_min;
  const pct = Math.ceil((preciso * 100) / b.janela);
  const tetoTokens = Math.round((config.teto_janela_pct / 100) * b.janela);
  const margemOk = config.margem_base >= config.folga_min;
  const base = Math.min(config.max_tokens, tetoTokens) - config.folga_min;
  return {
    max_tokens: config.max_tokens < preciso ? preciso : null,
    teto_janela_pct: pct <= 100 && config.teto_janela_pct < pct ? pct : null,
    margem_base: margemOk ? null : config.folga_min,
    possivel: pct <= 100,
    baseMaxima: margemOk && base > 0 ? base : null,
  };
}

/**
 * GM-26 T5 r1 (MAJOR 3): O texto da base alta, em UM lugar: o aviso de `limiteDoContexto`, o `parar contexto_base_alto` e a recusa do `iniciar` (loop.mjs) o usam. Diz o que de fato destrava
 * (`destravaBaseAlta`: só as chaves que seguram, com o valor que basta) e que a decisão é da conversa: depois de mudar, limpe a conversa, porque a base só é medida de novo na conversa nova.
 */
export function textoBaseAlta(b          , config                )         {
  const d = destravaBaseAlta(b, config);
  const pedidos           = [];
  if (d.max_tokens !== null) pedidos.push(`contexto.max_tokens de ${milhar(config.max_tokens)} para pelo menos ${milhar(d.max_tokens)}`);
  if (d.teto_janela_pct !== null) pedidos.push(`contexto.teto_janela_pct de ${config.teto_janela_pct} para pelo menos ${d.teto_janela_pct}`);
  if (d.margem_base !== null) pedidos.push(`contexto.margem_base de ${milhar(config.margem_base)} para pelo menos ${milhar(d.margem_base)}`);
  const saidas           = [];
  if (!d.possivel) saidas.push(`nenhum teto_janela_pct basta numa janela de ${milhar(b.janela)} tokens: use uma janela maior`);
  if (pedidos.length > 0) saidas.push(`suba ${pedidos.join(' e ')}`);
  if (d.baseMaxima !== null) saidas.push(`ou reduza a base (tire conectores e skills do começo da conversa) até no máximo ${milhar(d.baseMaxima)} tokens`);
  else saidas.push('reduza a base tirando conectores e skills do começo da conversa');
  return `base de ${milhar(b.base)} tokens deixa menos de ${milhar(config.folga_min)} de folga até o limite de ${milhar(b.limite)}: ${saidas.join('; ')}. Depois limpe a conversa (/clear): a base só é medida de novo na conversa nova`;
}

/**
 * GM-26 T2 (REQ-TOK-1, REQ-POU-1): A regra única do limite de contexto; o mod, `proxima`, o Stop, o painel e `responder` a chamam (por `comLimite`),
 * nenhuma tem cópia. O pouso dispara em `config.max_tokens` OU em `xPct` % da janela, o que vier primeiro: o limite NUNCA passa de `max_tokens`, com ou sem base.
 * Com base conhecida e folga (`bruto - base`) menor que `folga_min`, o limite vira `base + margem_base`, até `teto_janela_pct` % da janela e nunca acima de `max_tokens`;
 * se nem assim a folga chega, a base é alta (`baseAlta`). `x` e `percent` saem em % EXATA da janela (`n * 100 / janela`, uma só divisão), nunca o `percent` arredondado do motor.
 * Sem tokens ou sem janela (leitura antiga, desktop): só a porcentagem, com aviso; `tokens` (o limite) fica nulo. Pura, nunca lança.
 */
export function limiteDoContexto(l                 , xPct        , config                 = CONTEXTO_PADRAO)                   {
  const percentDoMotor = naoNegativo(l?.percent) ? l.percent : null;
  const janela = l?.janela;
  const temJanela = typeof janela === 'number' && Number.isFinite(janela) && janela > 0;
  const temTokens = naoNegativo(l?.tokens);
  if (!temJanela || !temTokens) {
    const falta = !temTokens ? 'sem tokens na leitura do contexto' : 'sem a janela do modelo na leitura do contexto';
    return { x: xPct, percent: percentDoMotor, tokens: null, baseAlta: null, aviso: `${falta}: vale só a porcentagem (${xPct} %)` };
  }
  const base = naoNegativo(l.base) ? l.base : null;
  const porPct = Math.round((xPct / 100) * janela);
  const bruto = Math.min(config.max_tokens, porPct);
  let limite = bruto;
  let baseAlta                  = null;
  if (base !== null && !(bruto - base >= config.folga_min)) {
    const ajustado = Math.min(base + config.margem_base, config.max_tokens, Math.round((config.teto_janela_pct / 100) * janela));
    limite = ajustado;
    if (ajustado - base < config.folga_min) baseAlta = { base, limite: ajustado, janela };
  }
  const aviso = baseAlta === null ? null : textoBaseAlta(baseAlta, config);
  return { x: (limite * 100) / janela, percent: ((l.tokens          ) * 100) / janela, tokens: limite, baseAlta, aviso };
}
