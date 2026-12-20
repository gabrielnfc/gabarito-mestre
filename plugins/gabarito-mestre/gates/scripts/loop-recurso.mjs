/**
 * Recurso sujo do gate: `loop.mjs recurso limpar <nome>` (REQ-GAT-1).
 * Nasce só com a ligação ao despacho do `loop.mjs` (GM-27 T5): cada função responde `nao_implementado` (rc 1) sem ler nem gravar nada.
 * A T11 preenche o corpo sem tocar o `loop.mjs`. As dependências chegam injetadas em `deps` (`cwd`, `flags`, `Falha`, `gravar`, `gravarSemPlano`, `lerDiarioEstrito`, `contexto`,
 * `carregarPlano`, `raizDe`, `rodar`, `agora`, `env`: as 12 chaves que `comandoDeModulo` do `loop.mjs` injeta); este módulo não importa o `loop.mjs`.
 */

const vazio = (deps, comando) => { throw new deps.Falha('nao_implementado', `${comando}: ainda não implementado; nada foi lido nem gravado`, {}, 1); };

/** `loop.mjs recurso limpar <nome>`. */
export async function recurso(deps, _pos, _flags) { return vazio(deps, 'recurso'); }
