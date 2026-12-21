/**
 * Mutações pelo CLI: `loop.mjs mutar <task> (<nome> | --arquivo <json>)` e `loop.mjs mutacoes <task> --de <arquivo>` (REQ-GRD-4, REQ-GRD-5).
 * Nasce só com a ligação ao despacho do `loop.mjs` (GM-27 T5): cada função responde `nao_implementado` (rc 1) sem ler nem gravar nada.
 * A T15 preenche o corpo sem tocar o `loop.mjs`. As dependências chegam injetadas em `deps` (`cwd`, `flags`, `Falha`, `gravar`, `gravarSemPlano`, `lerDiarioEstrito`, `contexto`,
 * `carregarPlano`, `raizDe`, `rodar`, `agora`, `env`: as 12 chaves que `comandoDeModulo` do `loop.mjs` injeta); este módulo não importa o `loop.mjs`.
 */

const vazio = (deps, comando) => { throw new deps.Falha('nao_implementado', `${comando}: ainda não implementado; nada foi lido nem gravado`, {}, 1); };

/** `loop.mjs mutar <task> (<nome> | --arquivo <json>)`. */
export async function mutar(deps, _pos, _flags) { return vazio(deps, 'mutar'); }

/** `loop.mjs mutacoes <task> --de <arquivo>`. */
export async function mutacoes(deps, _pos, _flags) { return vazio(deps, 'mutacoes'); }
