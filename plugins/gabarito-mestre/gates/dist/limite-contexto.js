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
