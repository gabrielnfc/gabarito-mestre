/**
 * Config do limite de contexto em tokens (GM-26 T1, REQ-TOK-1). Núcleo puro: sem I/O, sem relógio.
 * `lerConfigContexto` recebe o valor da chave `contexto` do `harness.config.json` (já lido por quem chama) e devolve a config completa:
 * chave ausente ⇒ padrão sem aviso; chave inválida ⇒ padrão COM aviso (a chave inválida nunca passa); chave de outro dono
 * (`nucleoMaxBytes`) é ignorada. `contexto` que existe mas não é objeto ⇒ padrão com aviso (corrompido ≠ ausente). Nunca lança.
 */

                                                                                                                     

/** Números de partida (REQ-POU-1): 200 mil de limite, 40 mil de folga, 60 mil de margem e 75 % da janela. */
export const CONTEXTO_PADRAO                 = Object.freeze({ max_tokens: 200_000, folga_min: 40_000, margem_base: 60_000, teto_janela_pct: 75 });

const CHAVES                                    = ['max_tokens', 'folga_min', 'margem_base', 'teto_janela_pct'];

/** Inteiro ≥ 1; `teto_janela_pct` também ≤ 100. */
function valido(nome                      , v         )              {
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
  for (const nome of CHAVES) {
    if (!Object.hasOwn(o, nome)) continue;
    const v = o[nome];
    if (!valido(nome, v)) {
      avisos.push(`contexto.${nome} inválido: esperado inteiro ${nome === 'teto_janela_pct' ? 'de 1 a 100' : '≥ 1'}; vale o padrão (${CONTEXTO_PADRAO[nome]})`);
      continue;
    }
    config[nome] = v;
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
  const aviso = baseAlta === null
    ? null
    : `base de ${milhar(baseAlta.base)} tokens deixa menos de ${milhar(config.folga_min)} de folga até o limite de ${milhar(baseAlta.limite)}: suba contexto.max_tokens ou tire conectores e skills do começo da conversa`;
  return { x: (limite * 100) / janela, percent: ((l.tokens          ) * 100) / janela, tokens: limite, baseAlta, aviso };
}
