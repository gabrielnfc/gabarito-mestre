/**
 * Review de entrega registrado: o comando `veredito-entrega APROVADO|REPROVADO` do CLI do loop e a leitura que o `entrega.mjs decidir` faz dele (GM-28 T9, REQ-REG-7, #116).
 * Nasceu na T1 só ligado ao despacho do `loop.mjs`; a T9 preenche o corpo sem tocar o `loop.mjs`. As dependências chegam injetadas em `deps` (as chaves que `comandoDeModulo` do `loop.mjs`
 * injeta); este módulo não importa o `loop.mjs` nem o `entrega.mjs` (o `entrega.mjs` é quem importa daqui a leitura).
 *
 * `loop.mjs veredito-entrega APROVADO|REPROVADO --sha <sha> --rodada <n> --blocker <n> --major <n> --relatorio <arquivo>` grava `veredito.entrega {veredito, sha, rodada, blocker, major, relatorio}`.
 * Recusa, sem gravar nada: flag que falta (`uso`, rc 2); veredito, sha (40 ou 64 hex minúsculos), rodada (inteiro de 1 a 15 dígitos, ≥ 1), blocker ou major (0 a 15 dígitos) fora da forma
 * (`argumento_invalido`); APROVADO com BLOCKER ou MAJOR acima de 0 (`aprovado_com_grave`: quem tem achado grave é REPROVADO); HEAD que o git não devolve (`head_ilegivel`); sha que não é o HEAD
 * (`sha_nao_e_head`); relatório que não vale (`relatorio_ausente`, `relatorio_vazio`, `relatorio_grande`, `relatorio_nao_e_arquivo`, `relatorio_fora_do_repositorio`, `relatorio_por_link`, `relatorio_ilegivel`)
 * ou que a forma do evento não aceita (`forma_invalida`, caminho acima de 200 caracteres). REPROVADO grava com qualquer contagem, inclusive 0 e 0 (só MINOR).
 *
 * O HEAD é o do checkout onde o comando roda (`git rev-parse HEAD` do `cwd`), o mesmo que o `decidir` lê; o relatório é conferido contra a raiz DESSE checkout (`--show-toplevel`, não a raiz principal) e o caminho
 * gravado parte dela. Dentro dele sem nenhum link no caminho (nem no arquivo nem em pasta): link que fica dentro também recusa. Arquivo comum, não vazio (só branco é vazio) e de até 1 MiB.
 *
 * `revisadoNoHead(eventos, head)`: o `decidir` considera o HEAD revisado quando o ÚLTIMO `veredito.entrega` DAQUELE sha, pela ordem por tempo do núcleo (`ordenar`, nunca a posição na lista), é APROVADO.
 * Evento fora da forma não conta; diário que não se ordena nunca prova revisão.
 *
 * LIMITES DECLARADOS. O comando não prova quem fez o review: a ligação com o agente revisor é do REQ-REG-11 (GM-29). O sha confere com o HEAD do checkout onde se roda, não com um nome de branch da entrega
 * (rodado de outra worktree, grava o HEAD dela). Entre a conferência do relatório e a gravação não há trava: o arquivo pode mudar depois, e o evento guarda o caminho, não o conteúdo.
 */
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { formaInvalida } from '../dist/formas.js';
import { ordenar } from '../dist/loop.js';

const USO = 'veredito-entrega APROVADO|REPROVADO --sha <sha> --rodada <n> --blocker <n> --major <n> --relatorio <arquivo>';
const VEREDITOS = ['APROVADO', 'REPROVADO'];
const SHA_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const RODADA_RE = /^[1-9]\d{0,14}$/;
const NUM_RE = /^(0|[1-9]\d{0,14})$/;
const RELATORIO_TETO = 1024 * 1024;

/** O aviso da decisão da entrega (spec REQ-REG-7): a frase fixa; `avisoSemReview` acrescenta o HEAD. */
export const AVISO_SEM_REVIEW = 'sem review de entrega registrado; vira bloqueio na versão seguinte';
export const avisoSemReview = (head) => `${AVISO_SEM_REVIEW} (HEAD ${typeof head === 'string' && head !== '' ? head.slice(0, 12) : 'ilegível'})`;

/**
 * O HEAD tem review? O ÚLTIMO `veredito.entrega` do sha do HEAD (em ordem por tempo) é APROVADO. A mesma função serve ao comando e ao `decidir`.
 * `head` nulo, vazio ou ilegível nunca casa com um sha de evento; evento fora da forma e diário que não se ordena não provam nada.
 */
export function revisadoNoHead(eventos, head) {
  const ord = ordenar(eventos);
  if (!ord.ok) return false;
  const doHead = ord.eventos.filter((e) => e.tipo === 'veredito.entrega' && formaInvalida(e.tipo, e.dados) === null && e.dados.sha === head);
  return doHead.at(-1)?.dados.veredito === 'APROVADO';
}

const uso = (Falha, msg) => new Falha('uso', msg, {}, 2);
const recusa = (Falha, erro, msg, extra = {}) => new Falha(erro, `${msg}; nada foi gravado`, extra);

/** O HEAD e a raiz do checkout do `cwd`, numa chamada do git só; falha ou saída fora da forma ⇒ `head_ilegivel`. */
async function lerCheckout(deps) {
  const { Falha } = deps;
  const r = await deps.rodar('git', ['-C', deps.cwd, 'rev-parse', '--show-toplevel', 'HEAD'], { env: deps.env, timeoutMs: 30000 });
  const linhas = r.rc === 0 ? r.stdout.split('\n').filter((l) => l !== '') : [];
  const head = linhas.at(-1);
  if (linhas.length < 2 || !SHA_RE.test(head)) {
    throw recusa(Falha, 'head_ilegivel', `não consegui ler o HEAD e a raiz do checkout (git rev-parse saiu ${r.rc}${r.rc === 0 ? ' com saída fora da forma' : ''}): o review é do HEAD`);
  }
  try {
    return { head, topo: realpathSync(linhas.slice(0, -1).join('\n')), cwdReal: realpathSync(deps.cwd) };
  } catch (e) {
    throw recusa(Falha, 'head_ilegivel', `não consegui resolver a raiz do checkout (${e?.code ?? 'erro'})`);
  }
}

/**
 * O relatório conferido: devolve o caminho relativo à raiz do checkout, com `/`. `bruto` é o que veio na flag (relativo ao `cwd` ou absoluto).
 * Fora da raiz (pelo caminho, antes de olhar o disco), cada parte do caminho sem link, arquivo comum, não vazio, até 1 MiB.
 */
function relatorioConferido(Falha, { topo, cwdReal }, bruto) {
  const alvo = resolve(cwdReal, bruto);
  const rel = relative(topo, alvo);
  if (rel === '..' || rel.startsWith(`..${sep}`)) {
    throw recusa(Falha, 'relatorio_fora_do_repositorio', `o relatório ${JSON.stringify(bruto)} resolve para fora da raiz do checkout (${topo}): grave-o dentro do repositório`);
  }
  const partes = rel === '' ? [] : rel.split(sep);
  let st = null;
  let atual = topo;
  for (const parte of partes) {
    atual = join(atual, parte);
    try {
      st = lstatSync(atual);
    } catch (e) {
      if (e?.code === 'ENOENT' || e?.code === 'ENOTDIR') throw recusa(Falha, 'relatorio_ausente', `o relatório ${JSON.stringify(rel)} não existe: grave o relatório do review e repita`);
      throw recusa(Falha, 'relatorio_ilegivel', `o relatório ${JSON.stringify(rel)} ilegível (${e?.code ?? 'erro'})`);
    }
    if (st.isSymbolicLink()) throw recusa(Falha, 'relatorio_por_link', `o relatório ${JSON.stringify(rel)} passa por link (${JSON.stringify(parte)}): passe o arquivo de verdade, sem link no caminho`);
  }
  if (st === null || !st.isFile()) throw recusa(Falha, 'relatorio_nao_e_arquivo', `o relatório ${JSON.stringify(rel)} não é arquivo comum`);
  if (st.size === 0) throw recusa(Falha, 'relatorio_vazio', `o relatório ${JSON.stringify(rel)} está vazio: o review sem texto não vale`);
  if (st.size > RELATORIO_TETO) throw recusa(Falha, 'relatorio_grande', `o relatório ${JSON.stringify(rel)} passa de ${RELATORIO_TETO} bytes`);
  let texto;
  try {
    texto = readFileSync(atual, 'utf8');
  } catch (e) {
    throw recusa(Falha, 'relatorio_ilegivel', `o relatório ${JSON.stringify(rel)} ilegível (${e?.code ?? 'erro'})`);
  }
  if (texto.trim() === '') throw recusa(Falha, 'relatorio_vazio', `o relatório ${JSON.stringify(rel)} só tem branco: o review sem texto não vale`);
  return partes.join('/');
}

/** `loop.mjs veredito-entrega APROVADO|REPROVADO --sha <sha> --rodada <n> --blocker <n> --major <n> --relatorio <arquivo>`. */
export async function vereditoEntrega(deps, pos, flags) {
  const { Falha } = deps;
  if (pos.length !== 1) throw uso(Falha, `uso: ${USO}`);
  const veredito = pos[0];
  for (const k of ['sha', 'rodada', 'blocker', 'major', 'relatorio']) {
    if (typeof flags[k] !== 'string') throw uso(Falha, `veredito-entrega exige --${k}: ${USO}`);
  }
  if (!VEREDITOS.includes(veredito)) throw recusa(Falha, 'argumento_invalido', `veredito ${JSON.stringify(veredito)}: esperado APROVADO ou REPROVADO`);
  if (!SHA_RE.test(flags.sha)) throw recusa(Falha, 'argumento_invalido', '--sha: esperado o sha do commit inteiro (40 ou 64 hex minúsculos)');
  if (!RODADA_RE.test(flags.rodada)) throw recusa(Falha, 'argumento_invalido', `--rodada ${JSON.stringify(flags.rodada)}: esperado inteiro >= 1`);
  for (const k of ['blocker', 'major']) {
    if (!NUM_RE.test(flags[k])) throw recusa(Falha, 'argumento_invalido', `--${k} ${JSON.stringify(flags[k])}: esperado inteiro >= 0`);
  }
  const [rodada, blocker, major] = [flags.rodada, flags.blocker, flags.major].map(Number);
  if (veredito === 'APROVADO' && (blocker > 0 || major > 0)) {
    throw recusa(Falha, 'aprovado_com_grave', `APROVADO não convive com BLOCKER nem MAJOR (blocker ${blocker}, major ${major}): o review com achado grave é REPROVADO`, { blocker, major });
  }
  const c = deps.contexto();
  const plano = deps.carregarPlano(c);
  const checkout = await lerCheckout(deps);
  if (flags.sha !== checkout.head) {
    throw recusa(Falha, 'sha_nao_e_head', `o sha ${flags.sha.slice(0, 12)} não é o HEAD do checkout (${checkout.head.slice(0, 12)}): o review vale para o commit que sobe; revise o HEAD ou passe o sha dele`, { head: checkout.head });
  }
  const relatorio = relatorioConferido(Falha, checkout, flags.relatorio);
  const dados = { veredito, sha: flags.sha, rodada, blocker, major, relatorio };
  const forma = formaInvalida('veredito.entrega', dados);
  if (forma !== null) throw recusa(Falha, 'forma_invalida', forma);
  const evento = deps.gravar(c, plano, 'veredito.entrega', dados);
  return { evento, entrega: c.entrega, ...dados };
}
