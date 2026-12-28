/**
 * Métricas do diário: o comando `metricas [--entrega <ID>] [--json]` do CLI do loop, só leitura (GM-28 T10, REQ-MET-1, #134 item 1).
 * Nasceu na GM-28 T1 só com a ligação ao despacho do `loop.mjs`; a T10 preenche o corpo sem tocar o `loop.mjs`. As dependências chegam injetadas em `deps` (`cwd`, `flags`, `Falha`, `lerDiarioEstrito`, `raizDe`, ...: as chaves que
 * `comandoDeModulo` do `loop.mjs` injeta); este módulo não importa o `loop.mjs`. A forma do comando é a do módulo e do despacho: nenhum posicional, flags `entrega` e `json`.
 *
 * Lê `<raiz principal>/.harness/entregas/<ID>/events.*.jsonl` e entrega cada diário ao núcleo (`dist/metricas.js`, que tem toda a regra). Não grava nada: nem diário, nem arquivo, nem marca.
 *   - `--entrega <ID>`: só essa. Sem diário (pasta ausente ou sem `events.*`) ⇒ `entrega_sem_diario` (rc 1); ID fora da forma `AAA-123` ⇒ `entrega_invalida` (rc 1; o despacho já a recusa antes, e o módulo a recusa de novo para o ID nunca virar caminho se for chamado sem ele).
 *   - sem `--entrega`: toda entrega com diário (nome na forma `AAA-123`, pasta com `events.*`), em ordem de nome. `_sem-id` e qualquer outra pasta ficam fora: não são entregas.
 *   - Diário que a leitura estrita recusa (linha ilegível, cadeia de hash quebrada, arquivo que não é regular) vira "não sei" (rc 0); o motivo nunca cita o arquivo nem a sessão.
 *   - Saída: `{entregas: [...]}` com `--json`; sem ele, `{texto, entregas}` (o texto é o que o dono lê).
 */

import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { metricasDaEntrega, textoDasMetricas } from '../dist/metricas.js';

/** O ID de entrega do `loop.mjs` (`ENTREGA_RE`, `formas.ts:74`: nenhum dos dois o exporta); nunca caminho. */
const ENTREGA_RE = /^[A-Z]+-\d+$/;
const ARQUIVO_DO_DIARIO = /^events\..+\.jsonl$/;

const temDiario = (dir) => {
  try { return readdirSync(dir).some((n) => ARQUIVO_DO_DIARIO.test(n)); } catch { return false; }
};

/** Dos nomes de pasta, as entregas: forma `AAA-123` e diário na pasta (`tem`), em ordem de nome (a ordem do sistema de arquivos não vale: no Linux é outra). */
export function entregasDe(nomes, tem) {
  return nomes.filter((n) => ENTREGA_RE.test(n) && tem(n)).sort();
}

/** As entregas com diário em `base`. Pasta que não lista ⇒ nenhuma; só pasta conta (arquivo com nome de entrega não é entrega). */
function entregasComDiario(base) {
  let nomes;
  try { nomes = readdirSync(base, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch { return []; }
  return entregasDe(nomes, (n) => temDiario(join(base, n)));
}

/** `loop.mjs metricas [--entrega <ID>] [--json]`. Só lê. */
export async function metricas(deps, _pos, flags) {
  const { Falha } = deps;
  const explicita = flags.entrega;
  if (explicita !== undefined && (typeof explicita !== 'string' || !ENTREGA_RE.test(explicita))) {
    throw new Falha('entrega_invalida', `--entrega ${JSON.stringify(explicita)} fora da forma ${ENTREGA_RE}; nada foi lido`);
  }
  const base = join(deps.raizDe(), '.harness', 'entregas');
  if (explicita !== undefined && !temDiario(join(base, explicita))) {
    throw new Falha('entrega_sem_diario', `a entrega ${explicita} não tem diário (pasta ausente ou sem events.*); nada foi lido`);
  }
  const lista = [];
  for (const id of explicita !== undefined ? [explicita] : entregasComDiario(base)) {
    let eventos = null;
    try {
      eventos = deps.lerDiarioEstrito(join(base, id));
    } catch (e) {
      // só o diário que a leitura estrita recusa vira "não sei"; qualquer outra falha do módulo segue para o despacho
      if (!(e instanceof Falha) || e.erro !== 'diario_ilegivel') throw e;
    }
    lista.push(metricasDaEntrega(id, eventos));
  }
  return flags.json === true ? { entregas: lista } : { texto: textoDasMetricas(lista), entregas: lista };
}
