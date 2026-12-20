/**
 * A dona da task: `loop.mjs assumir <task>` (REQ-DNO-1, REQ-DNO-2).
 * Nasce só com a ligação ao despacho do `loop.mjs` (GM-27 T5): cada função responde `nao_implementado` (rc 1) sem ler nem gravar nada.
 * A T33 (e a T8, que grava a dona no `iniciar`) preenche o corpo sem tocar o `loop.mjs`. As dependências chegam injetadas em `deps` (`cwd`, `flags`, `Falha`, `gravar`, `gravarSemPlano`, `lerDiarioEstrito`, `contexto`,
 * `carregarPlano`, `raizDe`, `rodar`, `agora`, `env`: as 12 chaves que `comandoDeModulo` do `loop.mjs` injeta); este módulo não importa o `loop.mjs`.
 */

import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { processoDaSessao } from '../dist/vaga.js';
import { dirConfigClaude } from '../lib/config-claude.mjs';

const vazio = (deps, comando) => { throw new deps.Falha('nao_implementado', `${comando}: ainda não implementado; nada foi lido nem gravado`, {}, 1); };

/** `loop.mjs assumir <task> [--sessao <id>]`. */
export async function assumir(deps, _pos, _flags) { return vazio(deps, 'assumir'); }

/**
 * GM-27 T8 (REQ-DNO-1): a dona que o `iniciar` grava na `task.iniciada`: `{sessao, pid, inicio, config}`. O processo é o da sessão (`processoDaSessao`, de `vaga.ts`: a única leitura de identidade);
 * o que não se lê grava `pid` e `inicio` nulos JUNTOS (a dona sem processo legível conta como viva). `config` é o hash (12 hex) do caminho real da pasta de config: a conta e o caminho nunca entram no evento.
 */
export function donoDaSessao(sessao, env = process.env) {
  let proc = null;
  try { proc = processoDaSessao(env); } catch { /* ilegível */ }
  let pasta = dirConfigClaude(env).dir;
  try { pasta = realpathSync(pasta); } catch { pasta = resolve(pasta); }
  return { sessao, pid: proc?.pid ?? null, inicio: proc?.inicio ?? null, config: createHash('sha256').update(pasta).digest('hex').slice(0, 12) };
}

/** O ponto de aviso do `iniciar`: lista de avisos a juntar ao do comando. Vazio nesta task; a T28 o preenche sem tocar o `loop.mjs`. */
export function avisosDoIniciar(_c, _task, _papel) { return []; }
