/**
 * Review de entrega registrado: o comando `veredito-entrega APROVADO|REPROVADO` do CLI do loop (GM-28, REQ-REG-7).
 * Nasce só com a ligação ao despacho do `loop.mjs` (GM-28 T1): a função responde `nao_implementado` (rc 1) sem ler nem gravar nada.
 * A T9 preenche o corpo sem tocar o `loop.mjs`. As dependências chegam injetadas em `deps` (as chaves que `comandoDeModulo` do `loop.mjs` injeta); este módulo não importa o `loop.mjs`.
 * A forma do comando é a do módulo (`validarForma` não a confere): `pos` e `flags` chegam como o despacho os leu. O tipo de evento que a T9 grava (`veredito.entrega`) já tem a forma em `formas.ts`.
 */

const vazio = (deps, comando) => { throw new deps.Falha('nao_implementado', `${comando}: ainda não implementado; nada foi lido nem gravado`, {}, 1); };

/** `loop.mjs veredito-entrega APROVADO|REPROVADO --sha <sha> --rodada <n> --blocker <n> --major <n> --relatorio <arquivo>`. */
export async function vereditoEntrega(deps, _pos, _flags) { return vazio(deps, 'veredito-entrega'); }
export const AVISO_SEM_REVIEW = '';
export const avisoSemReview = () => '';
export const revisadoNoHead = () => false;
