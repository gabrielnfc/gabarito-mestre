/**
 * Métricas do diário: o comando `metricas [--entrega <ID>] [--json]` do CLI do loop, só leitura (GM-28, REQ-MET-1).
 * Nasce só com a ligação ao despacho do `loop.mjs` (GM-28 T1): a função responde `nao_implementado` (rc 1) sem ler nem gravar nada.
 * A T10 preenche o corpo sem tocar o `loop.mjs`. As dependências chegam injetadas em `deps` (as chaves que `comandoDeModulo` do `loop.mjs` injeta); este módulo não importa o `loop.mjs`.
 * A forma do comando é a do módulo (`validarForma` não a confere): `pos` e `flags` chegam como o despacho os leu.
 */

const vazio = (deps, comando) => { throw new deps.Falha('nao_implementado', `${comando}: ainda não implementado; nada foi lido nem gravado`, {}, 1); };

/** `loop.mjs metricas [--entrega <ID>] [--json]`. */
export async function metricas(deps, _pos, _flags) { return vazio(deps, 'metricas'); }
