/**
 * Mutações pelo CLI: `loop.mjs mutar <task> (<nome> | --arquivo <json>)` e `loop.mjs mutacoes <task> --de <arquivo>` (REQ-GRD-4, REQ-GRD-5).
 * Nasceu na GM-27 T5 só ligado ao despacho do `loop.mjs` (`nao_implementado`); a GM-32 T15 preenche o corpo sem tocar o `loop.mjs`. As dependências chegam injetadas em `deps` (`cwd`, `flags`, `Falha`, `gravar`, `gravarSemPlano`,
 * `lerDiarioEstrito`, `contexto`, `carregarPlano`, `raizDe`, `rodar`, `agora`, `env`: as 12 chaves que `comandoDeModulo` do `loop.mjs` injeta); este módulo não importa o `loop.mjs`.
 * Só para teste, `deps.rodarTeste` troca o executor da mutação e do basal (o padrão é o do gate, `rodarShell`).
 *
 * `mutar`: roda a mutação num ESPELHO descartável (worktree destacada, 0700, no sha do último `task.concluida`) e nunca escreve na worktree da task. O espelho recebe os arquivos ignorados da worktree da task
 * (`node_modules`, `.env`) por clonagem do sistema de arquivos, mantendo os links relativos; link (absoluto, ou relativo que sai do espelho) que cai na worktree recusa (`espelho_compartilhado`). O basal (o mesmo teste sem mutação) roda antes;
 * vermelho ⇒ `basal_vermelho`, com a saída em arquivo. `aplicarMutacao` (gate-task.mjs) é quem aplica e restaura; só `morta` conta como prova, o resto sai com rc 1. Mutação de banco sem restauro recusa
 * antes de aplicar, pela mesma `problemasDeMutacoes` do `integrar`. Limite declarado: a marca do recurso guarda o espelho como raiz do restauro; se este processo morrer no meio, o espelho já não existe e o
 * `loop.mjs recurso limpar` é a saída.
 *
 * `mutacoes`: recebe a lista INTEIRA que a task passa a ter; só cria ou acrescenta (item a menos, ou mesmo nome com conteúdo diferente, é emenda: `mutacoes_so_acrescenta`). Grava no caminho do plano, na worktree da task se o arquivo
 * está no escopo, senão na raiz principal, com o caminho resolvido pasta por pasta (link que sai da raiz recusa). Grava `mutacoes.gravadas {task, sha256, total, acrescentadas}` DEPOIS do arquivo; repetir depois de evento
 * que falhou grava só o evento. Nenhuma recusa grava, e quem falha no evento diz que o arquivo já mudou.
 * Limite declarado: sem trava entre a leitura e a gravação do arquivo; duas chamadas simultâneas sobre a mesma task podem passar juntas pela conferência. Depois de gravar, a releitura confere que todo item desta chamada está no arquivo
 * (senão `arquivo_mudou`, sem evento) e o evento confere de novo o diário e o arquivo; o que outra chamada sobrescrever DEPOIS do evento desta não é visto aqui (o orquestrador serializa os comandos da mesma task).
 */
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { escopoDaTask, projetarEmendas } from '../dist/emenda.js';
import { formaInvalida } from '../dist/formas.js';
import { TIPOS_DE_TASK, estadoDe, ordenar } from '../dist/loop.js';
import { normalizarCaminho } from '../dist/plano.js';
import { acharWorktree, checkoutParaLer, worktreesDe } from '../lib/base-entrega.mjs';
import { PRAZO_RESTAURO_S, abrirMarca, apontaLimpar, avisoDaRetirada, emUsoPor, euMesmo, impressao, normalizarRestaurar, pastaDasMarcas, prepararRecurso, projetoDe, resolverRecurso, retirarMarca } from '../lib/restauro.mjs';
import { aplicarMutacao, rodarShell } from './gate-task.mjs';
import { dentroDoEscopo, escopo, problemasDeMutacoes } from './plano-executavel.mjs';

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
const SHA_COMMIT_RE = /^[0-9a-f]{40,64}$/;
/** Estados em que a task já foi entregue ao review: as mutações dela só mudam por emenda. */
const FECHADAS = ['concluida', 'em_revisao', 'aprovada', 'integrada'];
const PRAZO_CP_MS = 10 * 60 * 1000;

/** A causa de `git_falhou` como o comando que RECUSA por ela a mostra: estouro do prazo do módulo diz que o git demorou e que é para repetir. */
export const causaDoGit = (causa) => (/ETIMEDOUT/.test(String(causa)) ? `${causa}; o git demorou mais que o prazo para listar as worktrees: repita o comando` : String(causa));

/**
 * A branch da worktree REGISTRADA no caminho antigo `<raiz>/.harness/worktrees/<task>` (pasta que existe, listada pelo git e sem registro prunable); `null` se não há, se o git não listou
 * ou se a worktree está em HEAD solto. Só para explicar a recusa do `acharWorktree`, que já deixou a antiga de lado: chame depois dele, com o git respondendo.
 */
export function antigaDeOutraEntrega(raiz, task) {
  try {
    const lista = worktreesDe(raiz);
    const antigo = join(raiz, '.harness', 'worktrees', task);
    const rp = realpathSync(antigo);
    return lista.blocos.find((b) => b.caminho === rp && !b.prunable)?.branch ?? null;
  } catch { return null; }
}

const uso = (Falha, msg) => new Falha('uso', msg, {}, 2);
const sha256 = (b) => createHash('sha256').update(b).digest('hex');
const primeiraLinha = (s) => String(s).split('\n').find((l) => l.trim() !== '') ?? '';
const dentroDe = (base, alvo) => { const r = relative(base, alvo); return r === '' || (!r.startsWith('..') && !isAbsolute(r)); };

// ── o diário e a task ──────────────────────────────────────────────────────────────────────────────────────────────────────────

function ordenado(Falha, eventos) {
  const ord = ordenar(eventos);
  if (!ord.ok) throw new Falha('diario_invalido', 'o diário da entrega não está em ordem; nada foi gravado');
  return ord.eventos;
}

function estadoDaTask(Falha, eventos, task) {
  const r = estadoDe(ordenado(Falha, eventos).filter((e) => TIPOS_DE_TASK.includes(e.tipo) && e.dados?.task === task));
  if ('invalido' in r) throw new Falha('diario_invalido', `diário da task ${task} fora da tabela de transições: ${r.invalido}; nada foi gravado`);
  return r.estado;
}

const ultimoDaTask = (Falha, eventos, task, tipo) => ordenado(Falha, eventos).filter((e) => e.tipo === tipo && e.dados?.task === task && formaInvalida(e.tipo, e.dados) === null).at(-1);

function tarefaDoPlano(Falha, plano, task) {
  if (typeof task !== 'string' || !ID_RE.test(task)) throw new Falha('id_invalido', `task ${JSON.stringify(task)} fora da forma ${ID_RE}`);
  const t = (plano?.tasks ?? []).find((x) => x.id === task);
  if (t === undefined) throw new Falha('task_fora_do_plano', `a task ${task} não está no plano da entrega ${plano?.entrega ?? '?'}`);
  return t;
}

/** O escopo efetivo da task (plano mais emendas aplicadas) como a função `dentro` que `problemasDeMutacoes` pede. */
function escopoDe(plano, eventos, raiz, task) {
  const esc = escopo(raiz, escopoDaTask(plano, projetarEmendas(eventos), task));
  return (a) => dentroDoEscopo(esc, a);
}

/**
 * GM-37 T8 (REQ-PAR-1): o checkout da entrega, de onde o `integrar` lê a config, o escopo e o arquivo de mutações FORA do escopo: o comando que grava e o que muta usam o mesmo. O principal sem checkout único dela, ou com o git sem resposta.
 */
const checkoutDe = (c) => checkoutParaLer(c.raiz, c.entrega).caminho;
/** ` no checkout <caminho>` quando ele não é a raiz principal, para a mensagem; senão ''. */
const noCheckout = (c, checkout) => (checkout === c.raiz ? '' : ` no checkout ${checkout}`);

/** `a/b.json` relativo à raiz, normalizado, ou recusa: o caminho do campo `mutacoes` do plano. */
function caminhoDasMutacoes(Falha, raiz, t) {
  const arq = resolve(raiz, t.mutacoes);
  const rel = relative(raiz, arq);
  const norm = rel === '' || rel.startsWith('..') || isAbsolute(rel) ? null : normalizarCaminho(rel);
  if (norm === null) throw new Falha('mutacoes_invalidas', `mutacoes "${t.mutacoes}" aponta para fora da raiz do repositório`);
  return { arq, norm };
}

async function git(deps, cwd, args) {
  return deps.rodar('git', ['-C', cwd, ...args], { env: deps.env, timeoutMs: 60000 });
}

/** A config do commit: ausente é `{}`; ilegível ou de forma errada recusa (ausente ≠ corrompido). `sha` ausente lê o arquivo da raiz. */
async function lerConfig(deps, raiz, sha) {
  const { Falha } = deps;
  let texto;
  if (sha === undefined) {
    const arq = join(raiz, 'harness.config.json');
    if (!existsSync(arq)) return {};
    try { texto = readFileSync(arq, 'utf8'); } catch { throw new Falha('config_ilegivel', 'harness.config.json ilegível; nada foi gravado'); }
  } else {
    const existe = await git(deps, raiz, ['cat-file', '-e', `${sha}:harness.config.json`]);
    if (existe.rc !== 0) return {};
    const lido = await git(deps, raiz, ['show', `${sha}:harness.config.json`]);
    if (lido.rc !== 0) throw new Falha('config_ilegivel', 'harness.config.json ilegível no commit; nada foi aplicado');
    texto = lido.stdout;
  }
  let cfg;
  try { cfg = JSON.parse(texto); } catch { throw new Falha('config_ilegivel', 'harness.config.json não é JSON; nada foi gravado'); }
  if (cfg === null || typeof cfg !== 'object' || Array.isArray(cfg)) throw new Falha('config_ilegivel', 'harness.config.json: a raiz não é um objeto; nada foi gravado');
  return cfg;
}

/** Confere cada mutação com a MESMA regra do `integrar` (`problemasDeMutacoes`): a que não passa recusa antes de aplicar ou gravar. */
function conferirLista(deps, raiz, t, dentro, cfg, lista, verbo) {
  const problemas = problemasDeMutacoes(raiz, t, dentro, { cfg, lista });
  if (problemas.length === 0) return;
  const resumo = problemas.slice(0, 5).map((p) => `${p.codigo}: ${p.motivo}`).join(' | ');
  throw new deps.Falha('mutacoes_invalidas', `${problemas.length} problema(s) nas mutações: ${resumo}; nada foi ${verbo}`, { problemas: problemas.slice(0, 20) });
}

function lerListaDoArquivo(Falha, arq, rotulo, verbo = 'gravado') {
  let lista;
  try {
    if (!statSync(arq).isFile()) throw new Error('não é arquivo');
    lista = JSON.parse(readFileSync(arq, 'utf8'));
  } catch (e) {
    throw new Falha('mutacoes_invalidas', `${rotulo}: ${e.code ?? primeiraLinha(e.message)}; nada foi ${verbo}`);
  }
  if (!Array.isArray(lista) || lista.length === 0) throw new Falha('mutacoes_invalidas', `${rotulo}: esperado lista não vazia de {nome, arquivo, de, para, teste, cwd?}; nada foi ${verbo}`);
  return lista;
}

// ── mutar ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Os arquivos ignorados da worktree da task, sem `.tmp-gabarito/`, como caminhos relativos (diretório sem a barra final). */
async function ignoradosDa(deps, wt) {
  const r = await git(deps, wt, ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z']);
  if (r.rc !== 0) throw new deps.Falha('espelho_falhou', 'não consegui listar os arquivos ignorados da worktree da task; nada foi aplicado');
  return r.stdout.split('\0').filter((p) => p !== '' && p !== '.tmp-gabarito/').map((p) => p.replace(/\/$/, ''));
}

/**
 * Link dos ignorados que, visto de DENTRO do espelho, cai na worktree da task (o espelho o seguiria de volta ao código dela). Vale para o link absoluto e para o relativo que sobe até a raiz e desce à worktree:
 * o que conta é onde o link cai a partir do espelho, não a forma do texto. O relativo que fica dentro do espelho (monorepo) vale. Devolve o caminho relativo do link, ou `null`.
 */
function linkParaAWorktree(wt, wtReal, esp, rel) {
  const pilha = [join(wt, rel)];
  while (pilha.length > 0) {
    const p = pilha.pop();
    let st;
    try { st = lstatSync(p); } catch { continue; }
    if (st.isSymbolicLink()) {
      let alvo;
      try { alvo = readlinkSync(p); } catch { continue; }
      const queda = resolve(join(esp, dirname(relative(wt, p))), alvo);
      if (dentroDe(esp, queda)) continue;
      let real = queda;
      try { real = realpathSync(queda); } catch { /* alvo que não existe: vale o texto */ }
      if ([wt, wtReal].some((r) => dentroDe(r, queda) || dentroDe(r, real))) return relative(wt, p);
    } else if (st.isDirectory()) {
      for (const d of readdirSync(p)) pilha.push(join(p, d));
    }
  }
  return null;
}

/** Copia os ignorados da worktree da task para o espelho por clonagem do sistema de arquivos (`cp -c` no macOS, `--reflink=auto` no Linux), links relativos mantidos. Não imprime nada. */
async function copiarAmbiente(deps, wt, esp) {
  const { Falha } = deps;
  const ignorados = await ignoradosDa(deps, wt);
  const wtReal = realpathSync(wt);
  for (const rel of ignorados) {
    const link = linkParaAWorktree(wt, wtReal, esp, rel);
    if (link !== null) throw new Falha('espelho_compartilhado', 'um link dos arquivos ignorados da worktree cai dentro dela: o teste voltaria ao código da worktree; nada foi aplicado', { link });
  }
  for (const rel of ignorados) {
    const dst = join(esp, rel);
    try { lstatSync(dst); continue; } catch { /* não existe: copia */ }
    mkdirSync(dirname(dst), { recursive: true });
    const tentativas = process.platform === 'darwin' ? [['-cRp'], ['-Rp']] : [['-a', '--reflink=auto'], ['-a']];
    let rc = -1;
    for (const flags of tentativas) {
      rc = (await deps.rodar('cp', [...flags, join(wt, rel), dst], { env: deps.env, timeoutMs: PRAZO_CP_MS })).rc;
      if (rc === 0) break;
      rmSync(dst, { recursive: true, force: true });
    }
    if (rc !== 0) throw new Falha('espelho_falhou', 'não consegui copiar o ambiente da worktree para o espelho; nada foi aplicado');
  }
}

/** O espelho sai com tudo o que ele recebeu: a pasta temporária inteira, depois o registro da worktree destacada. Devolve o aviso quando não se remove, nunca lança. */
async function descartar(deps, raiz, tmp) {
  try { rmSync(tmp, { recursive: true, force: true }); } catch { /* a conferência abaixo diz */ }
  try { await git(deps, raiz, ['worktree', 'prune']); } catch { /* o prune é higiene */ }
  return existsSync(tmp) ? `o espelho não foi removido: ${tmp}` : null;
}

async function itensDaMutacao(deps, c, plano, eventos, t, task, sha, flags, nome) {
  const { Falha } = deps;
  if (flags.arquivo !== undefined) return lerListaDoArquivo(Falha, resolve(deps.cwd, flags.arquivo), `--arquivo ${JSON.stringify(flags.arquivo)}`, 'aplicado');
  if (t.mutacoes === undefined) throw new Falha('sem_mutacoes_na_task', `a task ${task} não declara \`mutacoes\` no plano: dê o arquivo de mutações com --arquivo <json>`);
  const checkout = checkoutDe(c);
  const { arq, norm } = caminhoDasMutacoes(Falha, checkout, t);
  let lista;
  if (escopoDe(plano, eventos, checkout, task)(norm)) {
    const lido = await git(deps, c.raiz, ['show', `${sha}:${norm}`]);
    try { if (lido.rc !== 0) throw new Error('ausente'); lista = JSON.parse(lido.stdout); } catch { throw new Falha('mutacoes_invalidas', `mutacoes ${t.mutacoes} em ${sha.slice(0, 12)}: ilegível ou ausente`); }
  } else {
    lista = lerListaDoArquivo(Falha, arq, `mutacoes ${t.mutacoes}${noCheckout(c, checkout)}`, 'aplicado');
  }
  if (!Array.isArray(lista)) throw new Falha('mutacoes_invalidas', `mutacoes ${t.mutacoes}: esperado lista`);
  const item = lista.find((m) => m !== null && typeof m === 'object' && m.nome === nome);
  if (item === undefined) throw new Falha('mutacao_inexistente', `a mutação ${JSON.stringify(nome)} não está em ${t.mutacoes}; use --arquivo <json> para uma mutação própria`);
  return [item];
}

/** `loop.mjs mutar <task> (<nome> | --arquivo <json>)`. */
export async function mutar(deps, pos, flags) {
  const { Falha } = deps;
  const comArquivo = flags.arquivo !== undefined;
  if (pos.length !== (comArquivo ? 1 : 2)) throw uso(Falha, 'uso: mutar <task> <nome> | mutar <task> --arquivo <json> (o nome, ou o arquivo, nunca os dois)');
  const [task, nome] = pos;
  const c = deps.contexto();
  const plano = deps.carregarPlano(c);
  const t = tarefaDoPlano(Falha, plano, task);
  const eventos = deps.lerDiarioEstrito(c.dirEntrega);
  const concluida = ultimoDaTask(Falha, eventos, task, 'task.concluida');
  const sha = concluida?.dados?.sha;
  if (typeof sha !== 'string' || !SHA_COMMIT_RE.test(sha)) throw new Falha('sem_conclusao', `a task ${task} não tem task.concluida com o commit: não há o que mutar; nada foi aplicado`);

  const cfg = await lerConfig(deps, c.raiz, sha);
  const itens = await itensDaMutacao(deps, c, plano, eventos, t, task, sha, flags, nome);
  const checkout = checkoutDe(c);
  conferirLista(deps, checkout, t, escopoDe(plano, eventos, checkout, task), cfg, itens, 'aplicado');

  const rodarTeste = deps.rodarTeste ?? rodarShell;
  const tmp = mkdtempSync(join(tmpdir(), 'gabarito-mutar-'));
  chmodSync(tmp, 0o700);
  const esp = join(tmp, 'espelho');
  let resultados = [];
  let erro;
  try {
    const criado = await git(deps, c.raiz, ['worktree', 'add', '--detach', esp, sha]);
    if (criado.rc !== 0) throw new Falha('espelho_falhou', `não consegui criar o espelho no commit ${sha.slice(0, 12)}: ${primeiraLinha(criado.stderr)}; nada foi aplicado`);
    const achada = acharWorktree(c.raiz, c.entrega, task);
    if (achada.estado === 'git_falhou') throw new Falha('espelho_falhou', `não consegui ver as worktrees do git para copiar o ambiente da task ${task} (${causaDoGit(achada.causa)}); nada foi aplicado`);
    if (achada.estado === 'achada') await copiarAmbiente(deps, achada.caminho, esp);
    resultados = await medirTodas({ deps, c, task, itens, esp, cfg, rodarTeste });
  } catch (e) {
    erro = e;
  }
  const aviso = await descartar(deps, c.raiz, tmp);
  if (erro !== undefined) {
    if (erro instanceof Falha && aviso !== null) erro.extra = { ...erro.extra, aviso: [...(erro.extra?.aviso ?? []), aviso] };
    throw erro;
  }
  const ruim = resultados.find((r) => r.resultado !== 'morta');
  const base = { task, sha, resultados, mortas: resultados.filter((r) => r.resultado === 'morta').length, ...(aviso === null ? {} : { aviso: [aviso] }) };
  if (ruim !== undefined) {
    throw new Falha(ruim.resultado, `a mutação ${ruim.nome} saiu ${ruim.resultado}: só \`morta\` conta como prova${ruim.log === undefined ? '' : `; a saída do teste sem mutação está em ${ruim.log}`}`, base);
  }
  return base;
}

/** Cada mutação, em série, no mesmo espelho; o basal do mesmo teste (cwd e comando) roda uma vez. */
async function medirTodas({ deps, c, task, itens, esp, cfg, rodarTeste }) {
  const { Falha } = deps;
  const basais = new Map();
  const resultados = [];
  const basalDe = async (m, cwd) => {
    const chave = `${cwd}\0${m.teste}`;
    if (!basais.has(chave)) {
      const r = await rodarTeste(`${m.nome} sem mutação`, m.teste, cwd);
      let log;
      if (r.rc !== 0) {
        log = join(tmpdir(), `gabarito-mutar-${task}-${String(m.nome).replace(/[^\w.-]/g, '_').slice(0, 60)}-${deps.agora()}.log`);
        writeFileSync(log, r.out ?? '', { mode: 0o600 });
      }
      basais.set(chave, { rc: r.rc, ms: r.ms, log });
    }
    return basais.get(chave);
  };
  // só `true` é "a marca saiu": `false` (outro a trocou) e `{ pid }` (a retirada está com outro gate, ou a trava está ilegível) a deixam; o texto vai no resultado
  const tirar = (marca, recurso) => {
    return avisoDaRetirada(retirarMarca(marca.arq, marca.impressao), recurso);
  };
  const { entradas } = normalizarRestaurar(cfg?.gates?.restaurar);
  let ctxRec;
  const contextoDoRecurso = () => {
    if (ctxRec !== undefined) return ctxRec;
    const pj = projetoDe(c.raiz);
    if (pj.erro) throw new Falha('projeto_ilegivel', pj.motivo);
    const pd = pastaDasMarcas(deps.env);
    if (pd.erro) throw new Falha('estado_ilegivel', pd.erro);
    const eu = euMesmo();
    if (eu === null) throw new Falha('estado_ilegivel', 'não consegui ler o início deste processo para gravar a marca do recurso');
    return (ctxRec = { projeto: pj.projeto, dir: pd.dir, eu });
  };
  const cwdDe = (m) => {
    const cwd = m.cwd ? resolve(esp, m.cwd) : esp;
    if (!dentroDe(esp, cwd)) throw new Falha('mutacoes_invalidas', `mutação ${m.nome}: cwd fora do espelho; nada foi aplicado`);
    return cwd;
  };
  for (const m of itens) cwdDe(m); // nenhum comando roda com um cwd fora do espelho, nem o basal da mutação que vem antes
  for (const m of itens) {
    const cwd = cwdDe(m);
    const arquivo = normalizarCaminho(m.arquivo);
    const rr = resolverRecurso({ m, entradas, arquivo });
    if (rr.erro !== undefined) throw new Falha('mutacoes_invalidas', `mutação ${m.nome}: ${rr.erro}; nada foi aplicado`);
    // a mesma ordem do gate (gate-task.mjs): a marca do recurso é conferida ANTES de qualquer execução que o toque, o basal inclusive
    let marca;
    if (rr.recurso !== undefined) {
      const ctx = contextoDoRecurso();
      try {
        const prep = await prepararRecurso({ recurso: rr.recurso, ...ctx, raizAtual: esp, rodar: rodarTeste, prazoS: PRAZO_RESTAURO_S });
        if (!prep.ok) throw new Falha('recurso_sujo', `${prep.motivo}; nada foi aplicado`);
        const dados = { comando: rr.comando, ...(rr.conferir === undefined ? {} : { conferir: rr.conferir }), arquivo, raiz: esp, sha256: sha256(readFileSync(join(esp, arquivo))) };
        const a = await abrirMarca({ recurso: rr.recurso, ...ctx, raizAtual: esp, rodar: rodarTeste, prazoS: PRAZO_RESTAURO_S, dados });
        if (!a.ok) throw new Falha('recurso_sujo', `${a.motivo}; nada foi aplicado`);
        marca = a;
      } catch (e) {
        if (e?.codigo === 'recurso_em_uso') throw new Falha('recurso_em_uso', `o recurso ${rr.recurso} ${emUsoPor(e.pid, rr.recurso)}; nada foi aplicado`, { pid: e.pid });
        throw e;
      }
    }
    let avisoMarca;
    const b = await basalDe(m, cwd);
    if (marca !== undefined && b.rc !== 0) { avisoMarca = tirar(marca, rr.recurso); marca = undefined; }
    let a;
    try {
      a = await aplicarMutacao({
        wt: esp, m, basal: { rc: b.rc, ms: b.ms }, rodar: rodarTeste,
        restaurar: rr.recurso === undefined ? undefined : { recurso: rr.recurso, comando: rr.comando, conferir: rr.conferir, prazoS: PRAZO_RESTAURO_S },
      });
    } catch (e) {
      // sem `restauro` o erro veio antes de mexer no arquivo; com ele, só tira a marca quem restaurou
      let av = null;
      if (marca !== undefined && (e?.restauro === undefined || e.restauro.ok === true)) {
        av = tirar(marca, rr.recurso);
      }
      if (!(e instanceof Falha) && e?.restauro === undefined && /^mutação /.test(String(e?.message))) throw new Falha('mutacao_invalida', `${primeiraLinha(e.message)}; nada foi aplicado`, { resultados, ...(av === null ? {} : { aviso: [av] }) });
      // erro de disco e afins: o texto original fica fora da saída (como em `comandoDeModulo`), mas o aviso da marca que ficou não se perde
      if (av !== null) throw new Falha('excecao', `mutar ${task}: erro inesperado (o texto original pode citar caminho e fica fora da saída)`, { resultados, aviso: [av] });
      throw e;
    }
    if (marca !== undefined) {
      if (!a.restauro.ok) throw new Falha('restauro_falhou', `o restauro do recurso ${rr.recurso} falhou (${a.restauro.motivo}); recurso sujo, marca mantida; ${apontaLimpar(rr.recurso)}`, { resultados });
      const fim = await rodarTeste(`${m.nome} repetição final`, m.teste, cwd);
      if (fim.rc !== 0) throw new Falha('recurso_sujo', `a repetição final do teste da mutação ${m.nome} falhou depois do restauro; recurso sujo, marca mantida; ${apontaLimpar(rr.recurso)}`, { resultados });
      avisoMarca = tirar(marca, rr.recurso);
    }
    resultados.push({ nome: m.nome, resultado: a.resultado, ...(avisoMarca == null ? {} : { aviso: avisoMarca }), ...(a.rc === undefined ? {} : { rc: a.rc }), ...(a.resultado === 'basal_vermelho' && b.log !== undefined ? { log: b.log } : {}) });
  }
  return resultados;
}

// ── mutacoes ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** O caminho que o plano manda, resolvido pasta por pasta: link que sai da raiz recusa. Devolve o caminho a gravar (o real, se o link fica dentro). */
function resolverCaminho(Falha, raizReal, base, rel) {
  const partes = rel.split('/');
  let atual = base;
  for (const [i, parte] of partes.entries()) {
    const proximo = join(atual, parte);
    let st;
    try { st = lstatSync(proximo); } catch { return join(atual, ...partes.slice(i)); }
    atual = proximo;
    if (st.isSymbolicLink()) {
      let real;
      try { real = realpathSync(atual); } catch { throw new Falha('caminho_fora_da_raiz', `o caminho ${rel} passa por um link que não resolve; nada foi gravado`); }
      if (!dentroDe(raizReal, real)) throw new Falha('caminho_fora_da_raiz', `o caminho ${rel} passa por um link simbólico que sai da raiz do repositório; nada foi gravado`);
      atual = real;
    }
  }
  return atual;
}

/** Conteúdo igual, não importa a ordem das chaves. */
const estavel = (v) => JSON.stringify(v, (_k, x) => (x !== null && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x));

/**
 * A worktree em que o comando roda é a da task e da entrega pedidas. O caminho novo `<entrega>/<task>` diz as duas; o antigo `<task>` só diz a task, e a entrega dele sai da branch da worktree
 * em que o comando roda (`wt/<entrega>-<task>`; HEAD solto, git que falha ou outro nome de branch não dizem de quem é e passam).
 * Entrega diferente recusa `outra_entrega` (citando as duas) antes de olhar a task.
 */
async function conferirOutraTask(deps, raiz, entrega, task) {
  const top = await git(deps, deps.cwd, ['rev-parse', '--show-toplevel']);
  if (top.rc !== 0) return;
  let real;
  try { real = realpathSync(top.stdout.trim()); } catch { return; }
  const wts = join(realpathSync(raiz), '.harness', 'worktrees');
  if (real === wts || !dentroDe(wts, real)) return;
  const partes = relative(wts, real).split(sep);
  const [daPasta, dona] = partes.length >= 2 ? partes : [undefined, partes[0]];
  let daEntrega = daPasta;
  if (daEntrega === undefined) {
    const branch = (await git(deps, real, ['symbolic-ref', '--short', 'HEAD'])).stdout.trim(); // git que falha ou HEAD solto: sem stdout, branch vazia
    if (branch.startsWith('wt/') && branch.endsWith(`-${dona}`)) daEntrega = branch.slice('wt/'.length, branch.length - dona.length - 1);
  }
  if (daEntrega !== undefined && daEntrega !== entrega) throw new deps.Falha('outra_entrega', `este comando roda na worktree da própria entrega: você está na de ${daEntrega} (task ${dona}), não na de ${entrega}; nada foi gravado`);
  if (dona !== task) throw new deps.Falha('outra_task', `este comando roda na worktree da própria task: você está na de ${dona}, não na de ${task}; nada foi gravado`);
}

/** `loop.mjs mutacoes <task> --de <arquivo>`. */
export async function mutacoes(deps, pos, flags) {
  const { Falha } = deps;
  if (pos.length !== 1 || flags.de === undefined) throw uso(Falha, 'uso: mutacoes <task> --de <arquivo>');
  const task = pos[0];
  const c = deps.contexto();
  const plano = deps.carregarPlano(c);
  const t = tarefaDoPlano(Falha, plano, task);
  if (t.mutacoes === undefined) throw new Falha('sem_campo_mutacoes', `a task ${task} não declara \`mutacoes\` no plano: o caminho do arquivo é do plano (REQ-PLN-1), não deste comando; nada foi gravado`);
  await conferirOutraTask(deps, c.raiz, c.entrega, task);
  const eventos = deps.lerDiarioEstrito(c.dirEntrega);
  const fechada = (lidos) => { const e = estadoDaTask(Falha, lidos, task); if (FECHADAS.includes(e)) throw new Falha('task_fechada', `a task ${task} está em ${e}: as mutações dela só mudam por emenda; nada foi gravado`, { task, estado: e }); };
  fechada(eventos);

  const nova = lerListaDoArquivo(Falha, resolve(deps.cwd, flags.de), `--de ${JSON.stringify(flags.de)}`);
  const nomes = nova.filter((m) => m !== null && typeof m === 'object').map((m) => m.nome);
  const repetido = nomes.find((n, i) => nomes.indexOf(n) !== i);
  if (repetido !== undefined) throw new Falha('mutacoes_invalidas', `o nome ${JSON.stringify(repetido)} aparece mais de uma vez em --de; nada foi gravado`);

  const checkout = checkoutDe(c);
  const cfg = await lerConfig(deps, checkout, undefined);
  conferirLista(deps, checkout, t, escopoDe(plano, eventos, checkout, task), cfg, nova, 'gravado');

  const { norm } = caminhoDasMutacoes(Falha, checkout, t);
  const noEscopo = escopoDe(plano, eventos, checkout, task)(norm);
  const raizReal = realpathSync(noEscopo ? c.raiz : checkout); // a pasta que contém o destino: a worktree da task fica sob a raiz principal; o arquivo fora do escopo, no checkout da entrega
  const achada = acharWorktree(c.raiz, c.entrega, task);
  if (noEscopo && achada.estado === 'git_falhou') throw new Falha('worktree_ausente', `o arquivo ${t.mutacoes} é da task (no escopo) e não consegui ver as worktrees do git para achar a dela (${causaDoGit(achada.causa)}); nada foi gravado`);
  if (noEscopo && achada.estado !== 'achada') {
    const dOutra = antigaDeOutraEntrega(raizReal, task);
    throw new Falha('worktree_ausente', `o arquivo ${t.mutacoes} é da task (no escopo) e a worktree dela não existe${dOutra === null ? `: rode abrir ${task}` : `; a pasta .harness/worktrees/${task} é a da task de outra entrega (branch ${dOutra}): rode abrir ${task}`}; nada foi gravado`);
  }
  const destino = resolverCaminho(Falha, raizReal, noEscopo ? achada.caminho : checkout, norm);
  if (!dentroDe(raizReal, destino)) throw new Falha('caminho_fora_da_raiz', `o caminho ${t.mutacoes} resolve para fora da raiz do repositório; nada foi gravado`);

  let atual = [];
  let bytes = null;
  if (existsSync(destino)) {
    try { if (!statSync(destino).isFile()) throw new Error('não é arquivo'); bytes = readFileSync(destino); atual = JSON.parse(bytes.toString('utf8')); } catch { throw new Falha('mutacoes_invalidas', `${t.mutacoes} existe e não é uma lista JSON legível; nada foi gravado`); }
    if (!Array.isArray(atual)) throw new Falha('mutacoes_invalidas', `${t.mutacoes} existe e não é uma lista; nada foi gravado`);
  }
  const emenda = `trocar ou remover mutação é emenda do plano, não deste comando: loop.mjs emenda propor --task ${task} --diff <o que muda> --fato <por quê> --alternativa <o que mais se tentou> --evidencia <a medição> --causa tecnica`;
  const trocadas = atual.filter((a) => nova.some((n) => n?.nome === a?.nome && estavel(n) !== estavel(a))).map((a) => a?.nome);
  if (trocadas.length > 0) throw new Falha('mutacoes_so_acrescenta', `a mutação ${trocadas.map((n) => JSON.stringify(n)).join(', ')} já existe com outro conteúdo; ${emenda}; nada foi gravado`, { trocadas, emenda });
  const removidas = atual.filter((a) => !nova.some((n) => n?.nome === a?.nome)).map((a) => a?.nome);
  if (removidas.length > 0) throw new Falha('mutacoes_so_acrescenta', `--de não traz ${removidas.map((n) => JSON.stringify(n)).join(', ')}, que já está em ${t.mutacoes}: a lista é a inteira da task, e item a menos é remoção; ${emenda}; nada foi gravado`, { removidas, emenda });

  const mudou = nova.length !== atual.length;
  if (mudou) {
    const lista = [...atual, ...nova.filter((n) => !atual.some((a) => a?.nome === n?.nome))];
    mkdirSync(dirname(destino), { recursive: true });
    const tmp = `${destino}.tmp-${process.pid}`;
    writeFileSync(tmp, `${JSON.stringify(lista, null, 2)}\n`);
    renameSync(tmp, destino);
  }
  deps.aposGravarArquivo?.(destino); // só para teste: o que outra chamada faria entre a gravação e a releitura
  const agoraBytes = readFileSync(destino);
  let noArquivo;
  try { noArquivo = JSON.parse(agoraBytes.toString('utf8')); } catch { noArquivo = null; }
  if (!Array.isArray(noArquivo) || nova.some((n) => !noArquivo.some((a) => estavel(a) === estavel(n)))) throw new Falha('arquivo_mudou', `o arquivo ${t.mutacoes} mudou depois da gravação e já não traz todos os itens desta chamada; nada foi registrado, repita o comando`);
  const total = noArquivo.length;
  const hash = sha256(agoraBytes);
  const ultimo = ultimoDaTask(Falha, eventos, task, 'mutacoes.gravadas');
  if (ultimo !== undefined && ultimo.dados.sha256 === hash) return { task, arquivo: t.mutacoes, total, acrescentadas: 0, sha256: hash, evento: null, igual: true };
  const acrescentadas = Math.max(0, total - (ultimo?.dados?.total ?? 0));
  const dados = { task, sha256: hash, total, acrescentadas };

  // a releitura de dentro do `gravar`, sobre o diário que ele leu: a task pode ter fechado, outra chamada pode ter gravado, e o arquivo pode ter mudado depois da conta
  const antes = (_candidato, lidos) => {
    fechada(lidos);
    const agora = ultimoDaTask(Falha, lidos, task, 'mutacoes.gravadas');
    if (agora?.dados?.sha256 !== ultimo?.dados?.sha256 || agora?.dados?.total !== ultimo?.dados?.total) throw new Falha('diario_mudou', 'outra gravação de mutações da task entrou durante a conferência; repita o comando');
    let lido = null;
    try { lido = sha256(readFileSync(destino)); } catch { /* arquivo sumiu: difere */ }
    if (lido !== hash) throw new Falha('arquivo_mudou', `o arquivo ${t.mutacoes} mudou durante a conferência; repita o comando`);
  };
  let evento;
  try {
    evento = deps.gravar(c, plano, 'mutacoes.gravadas', dados, antes);
  } catch (e) {
    if (!(e instanceof Falha)) throw e;
    throw new Falha(e.erro, `o evento mutacoes.gravadas não foi gravado (${e.erro}), mas o arquivo ${t.mutacoes} já mudou: repita o comando para gravar só o evento`, { ...e.extra, arquivo_mudou: true });
  }
  return { evento, task, arquivo: t.mutacoes, gravado_em: noEscopo ? 'worktree' : checkout === c.raiz ? 'raiz' : 'checkout', ...(noEscopo || checkout === c.raiz ? {} : { checkout }), ...dados };
}
