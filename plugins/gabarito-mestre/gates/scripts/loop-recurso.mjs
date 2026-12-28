/**
 * Recurso sujo do gate: `loop.mjs recurso limpar <nome>` (REQ-GAT-1).
 * Nasceu na GM-27 T5 só ligado ao despacho do `loop.mjs` (`nao_implementado`); a T11 preenche o corpo sem tocar o `loop.mjs`. As dependências chegam injetadas em `deps` (`cwd`, `flags`, `Falha`, `gravar`, `gravarSemPlano`, `lerDiarioEstrito`, `contexto`,
 * `carregarPlano`, `raizDe`, `rodar`, `agora`, `env`: as 12 chaves que `comandoDeModulo` do `loop.mjs` injeta); este módulo não importa o `loop.mjs`.
 *
 * `limpar` lê a config da raiz do checkout em que roda (`gates.restaurar`), nunca a da marca. Sem marca: recusa `sem_marca` (rc 1), nada roda nem grava. Marca de gate vivo:
 * `recurso_em_uso`. Com a conferência declarada e verde toma a trava da retirada, grava `recurso.limpo` e DEPOIS tira a marca (trava de outro gate vivo: `recurso_em_uso`, nada gravado; se a marca não sair, o evento fica e repetir é seguro).
 * Exceção que não é `Falha` sobe como veio: o `loop.mjs` a troca por `excecao` sem o texto, que pode citar caminho.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PRAZO_RESTAURO_S, RECURSO_RE, arqMarca, donoDaMarca, euMesmo, impressao, lerMarca, normalizarRestaurar, pastaDasMarcas, projetoDe, retirarMarca, tomarTrava, usarVaga } from '../lib/restauro.mjs';

const uso = (deps, msg) => new deps.Falha('uso', msg, {}, 2);

/** `loop.mjs recurso limpar <nome>`. */
export async function recurso(deps, pos, _flags) {
  if (pos[0] !== 'limpar' || pos.length !== 2) throw uso(deps, 'uso: recurso limpar <nome>');
  const nome = pos[1];
  if (typeof nome !== 'string' || !RECURSO_RE.test(nome)) throw uso(deps, `recurso ${JSON.stringify(nome)} fora da forma ${RECURSO_RE}`);

  const top = await deps.rodar('git', ['-C', deps.cwd, 'rev-parse', '--show-toplevel'], { env: deps.env, timeoutMs: 10000 });
  const raiz = top.rc === 0 ? top.stdout.trim() : '';
  if (!raiz.startsWith('/')) throw new deps.Falha('fora_de_repositorio', 'recurso limpar roda dentro de um checkout git');

  // config da raiz do checkout em que roda: entrada torta ou ilegível recusa
  const arqCfg = join(raiz, 'harness.config.json');
  let cfg = {};
  if (existsSync(arqCfg)) {
    try { cfg = JSON.parse(readFileSync(arqCfg, 'utf8')); } catch { throw new deps.Falha('config_ilegivel', 'harness.config.json ilegível: nada rodou nem foi gravado'); }
  }
  const { entradas, erros } = normalizarRestaurar(cfg?.gates?.restaurar);
  if (erros.length) throw new deps.Falha('config_torta', `gates.restaurar torta: ${erros[0]}`);

  const pj = projetoDe(raiz);
  if (pj.erro) throw new deps.Falha('projeto_ilegivel', `${pj.motivo}`);
  const pd = pastaDasMarcas(deps.env);
  if (pd.erro) throw new deps.Falha('estado_ilegivel', pd.erro);

  const l = lerMarca(pd.dir, pj.projeto, nome);
  if (l.estado === 'ausente') throw new deps.Falha('sem_marca', `o recurso ${nome} não tem marca de sujo neste projeto; nada rodou nem foi gravado`, {}, 1);
  if (l.estado === 'ok' && donoDaMarca(l.marca, euMesmo() ?? { pid: -1, inicio: '' }) === 'vivo') {
    throw new deps.Falha('recurso_em_uso', `o recurso ${nome} está em uso pelo gate de pid ${l.marca.pid}; nada foi tirado`, { pid: l.marca.pid }, 1);
  }

  const entrada = entradas.find((e) => e.recurso.toLowerCase() === nome.toLowerCase() && e.conferir !== undefined);
  if (entrada === undefined) throw new deps.Falha('sem_conferencia', `o recurso ${nome} não declara conferir em gates.restaurar: sem conferência a marca não sai; nada rodou nem foi gravado`, {}, 1);

  const c = deps.contexto(); // a entrega precisa existir ANTES de rodar a conferência
  const v = usarVaga();
  const semToken = v.erro ? (env) => env : v.vaga.semVaga;
  const r = await deps.rodar('bash', ['-o', 'pipefail', '-c', entrada.conferir], { cwd: raiz, env: semToken(deps.env), timeoutMs: PRAZO_RESTAURO_S * 1000 });
  if (r.rc !== 0) throw new deps.Falha('conferencia_falhou', `a conferência do recurso ${nome} não deu verde (rc ${r.rc}); a marca fica, nada foi gravado`, {}, 1);

  const arq = arqMarca(pd.dir, pj.projeto, nome);
  if (impressao(arq) !== l.impressao) throw new deps.Falha('marca_mudou', `a marca do recurso ${nome} mudou durante a conferência; nada foi gravado, repita`, {}, 1);
  // a trava da retirada vem ANTES do evento: com a trava na mão de outro gate vivo o diário nunca diz "limpo" para uma marca que não sai (GM-37 T1)
  let t;
  try { t = tomarTrava(arq, l.impressao); } catch {
    // a pasta de estado recusou a trava (erro de disco): a mesma recusa vai valer na retirada abaixo, como antes: o evento sai e a marca que não sai vira exceção; repetir é seguro
    const gravado = deps.gravarSemPlano(c, 'recurso.limpo', { recurso: nome });
    retirarMarca(arq, l.impressao);
    return { ...gravado, recurso: nome, limpo: true };
  }
  if (t.ausente === true) throw new deps.Falha('marca_mudou', `a marca do recurso ${nome} mudou durante a conferência; nada foi gravado, repita`, {}, 1);
  if (t.retirar === undefined) throw new deps.Falha('recurso_em_uso', `o recurso ${nome} está em uso pelo gate de pid ${t.pid}; nada foi tirado nem gravado`, { pid: t.pid }, 1);
  try {
    const gravado = deps.gravarSemPlano(c, 'recurso.limpo', { recurso: nome });
    t.retirar();
    return { ...gravado, recurso: nome, limpo: true };
  } finally {
    t.soltar();
  }
}
