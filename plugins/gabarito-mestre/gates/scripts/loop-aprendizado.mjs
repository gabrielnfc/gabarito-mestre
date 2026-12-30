/**
 * Subcomandos do aprendizado, do pouso e do registro de `loop.mjs` (GM-13). T8 entrega `aprendizado` e `aprendizados`;
 * `registro` é da T11; `pousar` é da T12 (sem mod).
 * As dependências vêm injetadas por `loop.mjs` (`{ c, plano, gravar, lerDiarioEstrito, Falha, git, raizPrincipal, cwd, pronto }`): este módulo não importa `loop.mjs`.
 *
 *   loop.mjs aprendizado <E|A> <D|M> --regra <t> --entra-em <a,b> [--gatilho <sessao:seq>] [--eventos <s:q,…>] [--fonte <f> --numero <n>] [--substitui [<entrega>/]<sessao:seq>]
 *   loop.mjs aprendizado nada --gatilho <sessao:seq> --motivo <t>
 *   loop.mjs aprendizados [--para <instantaneo|spec|brief:<papel>>]      (não exige entrega na branch nem plano: lê a árvore da raiz principal)
 *   loop.mjs aprendizados --exportar      (GM-14 T33: regrava `.harness/aprendizados.jsonl` da junção árvore + extrato, sem gravar evento)
 *
 * EXTRATO (GM-14 T33, REQ-APR-5 a). Depois do `append` de um `aprendizado`, `exportarAprendizados` regrava o extrato versionado (tmp + rename).
 * O evento já está no diário: falha na regravação (ou extrato corrompido, que nunca é sobrescrito) vira `aviso` com rc 0 e `extrato.ok: false`;
 * nunca some calada e nunca desfaz o evento.
 *
 * ORDEM DO `aprendizado` (cada passo recusa sem gravar; só o 1º é rc 2):
 *   1 uso → 2 conversão (`argumento_invalido`) → 3 canário em todo texto digitado (`segredo_no_aprendizado`: `append` com canário GRAVA `diario.recusa`,
 *   por isso vem antes de qualquer outra coisa) → 4 forma (`forma_invalida`) → 5 `ls-files` literal da fonte (`fonte_nao_versionada`) →
 *   6 leitura da árvore (`diario_ilegivel` se `substitui` aponta para entrega ilegível) → 7 `gravar(…, antes)`, em que `antes(candidato, eventos)` valida
 *   as referências (e a pendência do `nada`) sobre os MESMOS eventos que o `gravar` leu: sem 2ª leitura, sem janela entre validar e gravar.
 * CONTRATO DE FALHA. Ausente (diário sem eventos, árvore sem a pasta) ≠ corrompido (linha torta, cadeia quebrada); nunca vira "0" calado.
 */
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, unlinkSync, writeSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { aprendizadosVigentes, paraDestino, validarAprendizado } from '../dist/aprendizado.js';
import { exportarAprendizados, lerAprendizados, projetar, recusaCanario } from '../dist/diario.js';
import { formaInvalida, PAPEIS } from '../dist/formas.js';
import { pendenciasAprendizado } from '../dist/pendencias.js';
import { montarRegistro } from '../dist/registro.js';
import { lerX, tasksEmVoo } from '../dist/pouso.js';
import { idDaBranch } from '../dist/trilha.js';
import { checkoutParaEscrever, provarCheckout } from '../lib/base-entrega.mjs';
import { lerConfigOrigin, MOTIVO_ORIGIN_CONFIG_NAO_LIDA, MOTIVO_ORIGIN_REFS_NAO_LIDAS } from '../lib/config.mjs';
import { PADROES } from '../lib/git.mjs';

const USO = 'uso: loop.mjs aprendizado <E|A> <D|M> --regra <t> --entra-em <a,b> [--gatilho <sessao:seq>] [--eventos <s:q,…>] [--fonte <f> --numero <n>] [--substitui [<entrega>/]<sessao:seq>] [--entrega GM-10] [--sessao <id>] | aprendizado nada --gatilho <sessao:seq> --motivo <t> | aprendizados [--para <instantaneo|spec|brief:<papel>>] | aprendizados --exportar';
const SESSAO_RE = /^[A-Za-z0-9._-]{1,128}$/;
const SEQ_RE = /^[1-9]\d{0,8}$/;
const ENTREGA_RE = /^[A-Z]+-\d+$/;
const NUMERO_RE = /^-?(0|[1-9]\d*)(\.\d+)?$/;
const CODIGOS_DE_REFERENCIA = ['gatilho_inexistente', 'evento_inexistente', 'substitui_inexistente'];
const DESTINOS = ['instantaneo', 'spec', ...PAPEIS.map((p) => `brief:${p}`)];
const FLAGS_NADA = ['gatilho', 'motivo', 'entrega', 'sessao'];

const uso = (Falha, msg) => new Falha('uso', `${msg}. ${USO}`, {}, 2);
const invalido = (Falha, msg) => new Falha('argumento_invalido', msg);

/** `<sessao>:<seq>` (separa no ÚLTIMO `:`); nunca ecoa o valor digitado. */
function refDe(Falha, nome, texto) {
  const i = texto.lastIndexOf(':');
  const sessao = i < 0 ? '' : texto.slice(0, i);
  const seq = i < 0 ? '' : texto.slice(i + 1);
  if (!SESSAO_RE.test(sessao) || !SEQ_RE.test(seq)) {
    throw invalido(Falha, `${nome}: esperado <sessao>:<seq> (sessao de letras, dígitos, ., _ ou -; seq inteiro >= 1 sem zeros à esquerda)`);
  }
  return { sessao, seq: Number(seq) };
}

function listaDeRefs(Falha, nome, texto) {
  return texto.split(',').map((item) => {
    if (item === '') throw invalido(Falha, `${nome}: item vazio na lista (esperado <sessao>:<seq>,<sessao>:<seq>)`);
    return refDe(Falha, nome, item);
  });
}

function substituiDe(Falha, texto) {
  const i = texto.indexOf('/');
  if (i < 0) return refDe(Falha, '--substitui', texto);
  const entrega = texto.slice(0, i);
  if (!ENTREGA_RE.test(entrega)) throw invalido(Falha, `--substitui: entrega fora da forma ${ENTREGA_RE} (esperado [<entrega>/]<sessao:seq>)`);
  return { ...refDe(Falha, '--substitui', texto.slice(i + 1)), entrega };
}

/** `--numero` só decimal estrito: `''`, `" 12 "`, `0x10`, `1e3`, `NaN` não passam pela conversão de `Number`. */
function numeroDe(Falha, texto) {
  const n = NUMERO_RE.test(texto) ? Number(texto) : Number.NaN;
  if (!Number.isFinite(n)) throw invalido(Falha, '--numero: esperado número decimal (ex.: 3, -1, 2.5), sem espaço, expoente nem prefixo');
  return n;
}

/** Passos 1 a 3 (uso, conversão e canário): só dependem dos argumentos, então rodam antes de abrir entrega, plano e diário. */
export function preparar(Falha, pos, flags) {
  const eNada = pos[0] === 'nada';
  let dados;
  if (eNada) {
    if (pos.length !== 1) throw uso(Falha, 'aprendizado nada não tem posicionais além de `nada`');
    const fora = Object.keys(flags).find((n) => !FLAGS_NADA.includes(n));
    if (fora !== undefined) throw uso(Falha, `--${fora} não vale para aprendizado nada`);
    for (const n of ['gatilho', 'motivo']) if (!Object.hasOwn(flags, n)) throw uso(Falha, `aprendizado nada exige --${n}`);
  } else {
    if (pos.length !== 2 || !['E', 'A'].includes(pos[0]) || !['D', 'M'].includes(pos[1])) throw uso(Falha, 'aprendizado espera `<E|A> <D|M>` ou `nada`');
    for (const n of ['regra', 'entra-em']) if (!Object.hasOwn(flags, n)) throw uso(Falha, `aprendizado ${pos[0]} ${pos[1]} exige --${n}`);
    if (Object.hasOwn(flags, 'motivo')) throw uso(Falha, '--motivo só vale para aprendizado nada');
    if (Object.hasOwn(flags, 'fonte') !== Object.hasOwn(flags, 'numero')) throw uso(Falha, '--fonte e --numero andam juntos (a medição é {fonte, numero})');
  }
  if (eNada) {
    dados = { gatilho: refDe(Falha, '--gatilho', flags.gatilho), motivo: flags.motivo };
  } else {
    const evidencia = {};
    if (flags.eventos !== undefined) evidencia.eventos = listaDeRefs(Falha, '--eventos', flags.eventos);
    if (flags.fonte !== undefined) evidencia.medicao = { fonte: flags.fonte, numero: numeroDe(Falha, flags.numero) };
    dados = {
      tipo: pos[0], status: pos[1], gatilho: flags.gatilho === undefined ? null : refDe(Falha, '--gatilho', flags.gatilho), evidencia,
      regra: flags.regra, entra_em: flags['entra-em'].split(','),
      ...(flags.substitui !== undefined ? { substitui: substituiDe(Falha, flags.substitui) } : {}),
    };
  }
  // Canário em TODO texto digitado, antes de qualquer leitura: `append` com canário grava `diario.recusa` e só depois falha.
  for (const [nome, valor] of Object.entries(flags)) {
    const padrao = recusaCanario(valor);
    if (padrao !== null) throw new Falha('segredo_no_aprendizado', `--${nome} casa o canário de segredo (${padrao}); nada foi gravado`);
  }
  return { tipo: eNada ? 'aprendizado.nada' : 'aprendizado', dados };
}

/** Fonte de arquivo: `ls-files` LITERAL na raiz principal, e a saída tem de ser exatamente a fonte (diretório e glob não são arquivo versionado). */
function versionada(deps, fonte) {
  let saida;
  try {
    saida = deps.git(deps.c.raiz, '--literal-pathspecs', 'ls-files', '-z', '--error-unmatch', '--', fonte);
  } catch {
    return false;
  }
  return saida === `${fonte}\0`;
}

const codigoDe = (motivo) => {
  const prefixo = motivo.split(': ')[0];
  return CODIGOS_DE_REFERENCIA.includes(prefixo) ? prefixo : 'forma_invalida';
};

/** Regravação ok com aviso da leitura (entrega ilegível, linha fora, canário): o aviso sobe ao topo da saída; nunca sucesso calado. */
const comAviso = (extrato) => (extrato.avisos.length > 0 ? { aviso: extrato.avisos } : {});

export function aprendizado(deps, pos, flags) {
  const { c, plano, gravar, Falha } = deps;
  const { tipo, dados } = deps.pronto ?? preparar(Falha, pos, flags);
  const forma = formaInvalida(tipo, dados);
  if (forma !== null) throw new Falha('forma_invalida', `${forma}; nada foi gravado`);
  const fonte = dados.evidencia?.medicao?.fonte;
  if (typeof fonte === 'string' && !fonte.startsWith('evento:') && !versionada(deps, fonte)) {
    throw new Falha('fonte_nao_versionada', `fonte ${fonte} não é arquivo versionado no git (ls-files literal na raiz principal): grave como M; nada foi gravado`);
  }
  const { porEntrega, avisos } = lerAprendizados(join(c.raiz, '.harness', 'entregas'));
  const alvo = dados.substitui?.entrega;
  if (alvo !== undefined && alvo !== c.entrega) {
    const aviso = avisos.find((a) => a.startsWith(`aprendizados: ${alvo} ilegível`) || a.includes('pasta das entregas não lista'));
    if (aviso !== undefined) throw new Falha('diario_ilegivel', `--substitui aponta para a entrega ${alvo}, cuja árvore não lê (${aviso}); nada foi gravado`);
  }
  const antes = (candidato, eventos) => {
    if (tipo === 'aprendizado.nada') {
      const abertas = pendenciasAprendizado(plano, eventos);
      if (!abertas.some((p) => p.sessao === dados.gatilho.sessao && p.seq === dados.gatilho.seq)) {
        const lista = abertas.length === 0 ? 'nenhuma' : abertas.map((p) => `${p.sessao}:${p.seq}`).join(', ');
        throw new Falha('pendencia_inexistente', `${dados.gatilho.sessao}:${dados.gatilho.seq} não é pendência aberta de aprendizado (abertas: ${lista}); nada foi gravado`);
      }
      return;
    }
    const motivo = validarAprendizado(eventos, dados, c.entrega, porEntrega);
    if (motivo !== null) throw new Falha(codigoDe(motivo), `${motivo}; nada foi gravado`);
  };
  // `gravar` devolve `{tipo, ...dados}` e o `tipo` E|A do aprendizado cobre o tipo do evento: `tipo_evento` diz qual evento foi gravado.
  const evento = { ...gravar(c, plano, tipo, dados, antes), tipo_evento: tipo };
  if (tipo !== 'aprendizado') return { evento };
  const extrato = exportarAprendizados(c.raiz);
  if (extrato.ok) return { evento, extrato, ...comAviso(extrato) };
  // o que fazer depende da falha: extrato corrompido nunca é sobrescrito (exportar também recusa); falha de escrita passa com o exportar
  const passo = extrato.motivo.startsWith('extrato corrompido')
    ? 'confira .harness/aprendizados.jsonl (loop.mjs aprendizados diz o motivo) e, corrigido, rode loop.mjs aprendizados --exportar'
    : 'rode loop.mjs aprendizados --exportar';
  return { evento, extrato, aviso: [`${extrato.motivo}; o evento está no diário: ${passo}`] };
}

/** Não abre entrega nem plano: só `raizPrincipal(cwd)` (injetada). Árvore ilegível vira aviso; nunca "0" calado. */
export function aprendizados(deps, pos, flags) {
  const { Falha } = deps;
  if (pos.length !== 0) throw uso(Falha, 'aprendizados não tem posicionais');
  if (flags.para !== undefined && !DESTINOS.includes(flags.para)) throw invalido(Falha, `--para: esperado ${DESTINOS.join(' | ')}`);
  if (flags.exportar !== undefined && flags.para !== undefined) throw uso(Falha, '--exportar não lista: não vale com --para');
  const raiz = deps.raizPrincipal(deps.cwd);
  if (flags.exportar !== undefined) {
    const extrato = exportarAprendizados(raiz);
    if (!extrato.ok) {
      const codigo = extrato.motivo.startsWith('extrato corrompido') ? 'extrato_corrompido' : 'extrato_nao_gravado';
      throw new Falha(codigo, `${extrato.motivo}; nenhum evento gravado${extrato.avisos.length > 0 ? ` (${extrato.avisos.join('; ')})` : ''}`);
    }
    return { extrato, ...comAviso(extrato) };
  }
  const { porEntrega, avisos } = lerAprendizados(join(raiz, '.harness', 'entregas'));
  const vigentes = aprendizadosVigentes(porEntrega);
  const lista = flags.para === undefined ? vigentes.filter((a) => a.status === 'D') : paraDestino(vigentes, flags.para);
  return {
    aprendizados: lista.map((a) => ({ entrega: a.entrega, sessao: a.sessao, seq: a.seq, ts: a.ts, tipo: a.tipo, regra: a.regra, entra_em: a.entra_em })),
    avisos,
  };
}

/** GM-26 T5 (REQ-TOK-1): o prompt recorrente do `/loop` é um ponteiro de até 300 caracteres; o estado vem do `proxima`, nunca do prompt (F19: ~7.500 a 8.900 caracteres por prompt). */
export const PROMPT_LOOP_MAX = 300;

/** O ponteiro do `/loop`: a entrega e o comando `proxima`; nunca o instantâneo. Sempre dentro de `PROMPT_LOOP_MAX`, mesmo com id de entrega comprido. */
export function promptDoLoop(entrega) {
  const texto = `Retome a entrega ${entrega} com a skill gabarito-loop: rode loop.mjs proxima --vivos 0 --sessao <id da sessão> e siga a ação. O estado vem do proxima.`;
  return texto.length <= PROMPT_LOOP_MAX ? texto : texto.slice(0, PROMPT_LOOP_MAX);
}

/**
 * `loop.mjs pousar` (REQ-POU-3, sem mod; GM-13 T12): grava `sessao.pouso {percent: null, x, via: 'dono'}` só na fronteira, isto é, com 0 tasks em
 * `implementando|corrigindo|em_revisao` (`tasksEmVoo`, núcleo). A conferência roda DENTRO do `antes` do `gravar`, sobre os eventos que ele leu:
 * sem 2ª leitura. Diário ausente (sem eventos) não tem task em voo ⇒ grava; ilegível, fora de ordem ou fora da tabela ⇒ erro e nada gravado.
 * `x` vem só de `GABARITO_POUSO_X`, pelo `lerX` do mod (inválido ⇒ 50 com `aviso`). Não grava `sessao.retomada` nem `loop.parar`.
 * Devolve o instantâneo que o `SessionStart` mostra agora (mesmas opções do cartão: aprendizados D de `instantaneo`, REQ-APR-3).
 */
export function pousar(deps, pos, flags) {
  const { c, plano, gravar, Falha, conversaSuja, seguramOPouso } = deps;
  if (pos.length !== 0) throw new Falha('uso', 'pousar não tem posicionais; nada foi gravado', {}, 2);
  const { x, aviso } = lerX(process.env.GABARITO_POUSO_X);
  let lidos = null;
  let candidato = null;
  const antes = (cand, eventos) => {
    lidos = eventos;
    candidato = cand;
    const voo = tasksEmVoo(plano, eventos);
    if (!voo.ok) {
      const codigo = voo.motivo === 'plano ilegível' ? 'plano_ilegivel' : 'diario_ilegivel';
      throw new Falha(codigo, `${voo.motivo}; nada foi gravado`);
    }
    // GM-27 T33 (REQ-DNO-1): a task em voo de OUTRA dona viva e a sem dona não seguram o pouso (o trabalho delas não está nesta conversa); a regra é a da T7, injetada pelo `loop.mjs`
    const seguram = typeof seguramOPouso === 'function' ? seguramOPouso(eventos, voo.tasks) : voo.tasks;
    if (seguram.length > 0) {
      throw new Falha('task_em_voo', `task em voo: ${seguram.join(', ')} (implementando, corrigindo ou em revisão); pouse depois que ela sair de voo; nada foi gravado`);
    }
    // GM-26 T5 r1 (MAJOR 2, REQ-POU-1): conversa suja (sem base) sem `conversa.decidida` da sessão: o pouso espera o registro, como o `proxima` (`antes: decidido`). Sem sessão, não há como saber.
    if (typeof conversaSuja === 'function' && conversaSuja(eventos) === true) {
      throw new Falha('decidido_pendente', 'esta conversa é suja (sem base medida): registre antes o que ela decidiu e ainda não está em arquivo: `loop.mjs decidido --texto <o que a conversa decidiu>` (ou `loop.mjs decidido --nada`, se não há o que guardar), depois pouse; nada foi gravado');
    }
  };
  const evento = gravar(c, plano, 'sessao.pouso', { percent: null, x, via: 'dono' }, antes);
  const arvore = lerAprendizados(join(c.raiz, '.harness', 'entregas'));
  const aprendizados = paraDestino(aprendizadosVigentes(arvore.porEntrega), 'instantaneo');
  const { instantaneo } = projetar([...lidos, candidato], { aprendizados, avisosAprendizados: arvore.avisos });
  return { evento, instantaneo, prompt_loop: promptDoLoop(c.entrega), ...(aviso !== null ? { aviso: [aviso] } : {}) };
}
/** Canário em cada string folha dos eventos, sem corte nem limpeza (chave de objeto não vai ao registro). Nome do padrão, ou `null`. */
function canarioNasFolhas(eventos) {
  const pilha = [eventos];
  while (pilha.length > 0) {
    const x = pilha.pop();
    if (typeof x === 'string') {
      const r = recusaCanario(x);
      if (r !== null) return r;
    } else if (Array.isArray(x)) {
      for (const y of x) pilha.push(y);
    } else if (x !== null && typeof x === 'object') {
      for (const y of Object.values(x)) pilha.push(y);
    }
  }
  return null;
}

/**
 * `fluxo.idPadrao` de origin/HEAD para decidir um COMMIT: `{ id }`, ou `{ id: null, motivo }` se o git não leu as refs ou o arquivo. `idPadraoDe` não serve:
 * devolve o padrão também quando a leitura falha, e com o padrão errado a branch de outra entrega passaria por branch de nenhuma. Config ausente ou
 * inválido vale o padrão, como lá.
 */
function idPadraoProvado(raiz) {
  const { cfg, motivo } = lerConfigOrigin(raiz);
  if (motivo === MOTIVO_ORIGIN_REFS_NAO_LIDAS || motivo === MOTIVO_ORIGIN_CONFIG_NAO_LIDA) return { id: null, motivo };
  const v = cfg?.fluxo?.idPadrao;
  if (typeof v !== 'string' || v.length === 0 || v.length > 200) return { id: PADROES.idPadrao };
  try { new RegExp(v); } catch { return { id: PADROES.idPadrao }; }
  return { id: v };
}

/** Branches locais e remotas fora de `wt/`: `{ ref, nome, id }`, com `nome` sem o remoto e `id` = a entrega que a branch carrega (`null`: nenhuma). Lança se o git falha. */
function branchesDoRepo(git, raiz, idPadrao) {
  const remotos = git(raiz, 'remote').split('\n').filter(Boolean); // o nome do remoto pode ter barra
  const semRemoto = (ref) => {
    const r = remotos.find((x) => ref.startsWith(`refs/remotes/${x}/`));
    return r === undefined ? ref.replace(/^refs\/(heads|remotes\/[^/]+)\//, '') : ref.slice(`refs/remotes/${r}/`.length);
  };
  return git(raiz, 'for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes').split('\n').filter(Boolean)
    .map((ref) => ({ ref, nome: semRemoto(ref) }))
    .filter((b) => !b.nome.startsWith('wt/'))
    .map((b) => ({ ...b, id: idDaBranch(b.nome, idPadrao) }));
}

/** Texto de um arquivo do git; ausente ⇒ ''. Outro erro (EACCES) lança. */
function lerSeHouver(p) {
  try { return readFileSync(p, 'utf8').trim(); } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return '';
    throw e;
  }
}
/** Palavra pronta para o shell: aspas simples só quando o texto precisa. */
const noShell = (s) => (/^[\w./@%+=:,-]+$/.test(s) ? s : `'${s.replaceAll("'", "'\\''")}'`);

/** `<comum>` do git e as pastas de registro das worktrees (`<comum>/worktrees/*`). */
function registrosDoGit(git, raiz) {
  const comum = resolve(raiz, git(raiz, 'rev-parse', '--git-common-dir'));
  const pasta = join(comum, 'worktrees');
  return { comum, registros: existsSync(pasta) ? readdirSync(pasta).map((n) => join(pasta, n)) : [] };
}
/** O `.git` da worktree que o registro `r` diz ter. */
const ponteiroDe = (r) => resolve(r, lerSeHouver(join(r, 'gitdir')));
/** Solta a branch presa pela pasta que o git ainda registra e a põe noutra; `onde` já pronto para o shell. */
const podar = (travada, onde, add) => `${travada ? `git worktree unlock ${onde} && ` : ''}git worktree prune && ${add}`;

/**
 * O que faz o git recusar `worktree add` de uma branch que nenhum checkout vivo mostra: `{ como, caminho, travada }`, ou `null` (branch livre).
 * `como`: 'sumiu' (o registro da worktree existe, a pasta não: apagada ou movida à mão), 'rebase' ou 'bisect' (parado em `caminho`, com HEAD solto).
 * Só serve à mensagem; não decide commit. Lê os registros do git (`<comum>` e `<comum>/worktrees/*`): `worktree list` não diz de que branch é o HEAD solto.
 */
function quemPrende(git, raiz, ramo) {
  const { comum, registros } = registrosDoGit(git, raiz);
  const ref =`refs/heads/${ramo}`;
  for (const r of [comum, ...registros]) {
    const ponteiro = r === comum ? null : ponteiroDe(r);
    const caminho = ponteiro === null ? raiz : dirname(ponteiro);
    let como = null;
    if (['rebase-merge', 'rebase-apply'].some((d) => lerSeHouver(join(r, d, 'head-name')) === ref)) como = 'rebase';
    else if (lerSeHouver(join(r, 'BISECT_START')) === ramo) como = 'bisect';
    const sumiu = ponteiro !== null && !existsSync(ponteiro);
    if (sumiu && (como !== null || lerSeHouver(join(r, 'HEAD')) === `ref: ${ref}`)) como = 'sumiu';
    if (como !== null) return { como, caminho, travada: existsSync(join(r, 'locked')) };
  }
  return null;
}

/** A saída que leva `ramo` a um checkout, conforme o que o prende. `refs`: as refs com esse nome (a local, ou só as remotas). */
function saidaDaBranch(git, raiz, entrega, ramo, refs) {
  const b = noShell(ramo);
  const local = refs.includes(`refs/heads/${ramo}`);
  const add = local ? `git worktree add <pasta> ${b}`
    : refs.map((r) => `git worktree add -b ${b} <pasta> ${noShell(r.replace('refs/remotes/', ''))}`).join(' ou ');
  const preso = quemPrende(git, raiz, ramo);
  if (preso === null) return `ponha a branch de ${entrega} num checkout (${add})`;
  const { como, caminho, travada } = preso;
  const onde = noShell(caminho);
  if (como === 'rebase') return `conclua o rebase de ${ramo} parado em ${caminho} (git -C ${onde} rebase --continue)`;
  if (como === 'bisect') return `termine o bisect de ${ramo} em ${caminho} (git -C ${onde} bisect reset)`;
  return `a pasta ${caminho}, que prende ${ramo}, foi apagada ou movida à mão: se foi movida, rode git worktree repair <pasta nova>; `
    + `se foi apagada, rode ${podar(travada, onde, add)}`;
}

/**
 * A saída quando `provarCheckout` não provou `checkout`, pelo que há no disco. Só serve à mensagem.
 * Principal, ou worktree que é mesmo a registrada ali (a branch mudou no meio) ⇒ repetir basta: a decisão se refaz.
 */
function saidaSemProva(git, raiz, checkout) {
  const pastas = registrosDoGit(git, raiz).registros.map((r) => ({ r, pasta: dirname(ponteiroDe(r)) }));
  const meu = pastas.find((x) => x.pasta === checkout)?.r;
  if (meu === undefined) return 'repita';
  const ramo = lerSeHouver(join(meu, 'HEAD')).replace('ref: refs/heads/', '');
  const refazer = podar(existsSync(join(meu, 'locked')), noShell(checkout), `git worktree add <pasta> ${noShell(ramo)}`);
  const ehPasta = (p) => lstatSync(p, { throwIfNoEntry: false })?.isDirectory() === true;
  /** O que o `.git` de `p` diz: o registro (existente) para onde aponta, ou `null`. */
  const apontado = (p) => {
    if (ehPasta(join(p, '.git'))) return null;
    const alvo = /^gitdir: (.+)$/.exec(lerSeHouver(join(p, '.git')))?.[1];
    return alvo !== undefined && existsSync(resolve(p, alvo)) ? resolve(p, alvo) : null;
  };
  if (readdirSync(checkout).length === 0) return `a pasta está vazia: rode ${refazer} e repita`;
  if (!ehPasta(join(checkout, '.git')) && apontado(checkout) === null) return 'rode git worktree repair e repita';
  const vistas = [checkout];
  for (;;) {
    const ultima = vistas.at(-1);
    const registrada = pastas.find((x) => x.r === apontado(ultima))?.pasta;
    if (registrada === checkout) return vistas.length === 1 ? 'repita' : `as pastas foram trocadas à mão: rode git worktree repair ${vistas.map(noShell).join(' ')} e repita`;
    if (registrada === undefined || vistas.includes(registrada)) break;
    if (!existsSync(registrada)) return `a pasta ${ultima} é a worktree registrada em ${registrada}: rode mv ${noShell(ultima)} ${noShell(registrada)} e repita`;
    vistas.push(registrada);
  }
  return `o que está em ${checkout} não é a worktree de ${ramo}: tire essa pasta do lugar, rode ${refazer} e repita`;
}

/** O git não respondeu a uma pergunta que decide onde commitar. */
const gitMudo = ({ c, Falha }, causa) => new Falha('registro_nao_gravado', `o git não respondeu (${causa}): não sei em que branch o registro da ${c.entrega} pode ser commitado; nada foi gravado nem commitado; repita`);

/** Prova o destino nele mesmo, na hora de gravar; sem prova lança `registro_nao_gravado`, com a causa e a saída. */
function provarDestino(deps, alvo) {
  const { c, Falha, git } = deps;
  const p = provarCheckout(alvo.checkout, c.entrega, { raiz: c.raiz, branch: alvo.branch });
  if (p.ok) return;
  let saida;
  try { saida = saidaSemProva(git, c.raiz, alvo.checkout); } catch (e) { throw gitMudo(deps, `${p.causa}; ${e.message}`); }
  if (p.motivo === 'sem_git' && saida === 'repita') throw gitMudo(deps, p.causa);
  throw new Falha('registro_nao_gravado', `${p.causa}; nada foi gravado nem commitado; ${saida}`);
}

/**
 * Onde o `registro.md` é gravado e se é commitado (GM-37 T15, REQ-PAR-1). Retorno `{ checkout, secundario, aviso, recusa }`; `recusa` = texto do
 * `registro_nao_commitado` (grava e não commita) ou `null` (grava e commita). `branch` = a do principal ao decidir (`null`: HEAD solto), que `provarDestino`
 * exige igual na hora de gravar; ausente quando o checkout foi escolhido por carregar a entrega. Lança `registro_nao_gravado` antes de qualquer gravação.
 *  - o principal carrega a entrega, ou só 1 secundário a carrega ⇒ lá;
 *  - nenhum checkout, ou 2 ou mais ⇒ a raiz principal; commita só com a prova de que a branch dela é de nenhuma entrega ou da própria, com aviso;
 *  - principal na branch de outra entrega ou em HEAD solto ⇒ não commita. Nem grava se o arquivo já está no HEAD da raiz ou na branch para onde a saída
 *    manda ir (a da entrega; sem nenhuma, as que não são de entrega): solto na raiz, ele impediria a troca de branch. Não deu para saber ⇒ também não grava;
 *  - git sem resposta não é "sem checkout" ⇒ nada gravado.
 */
function destinoDoRegistro(deps, rel) {
  const { c, Falha, git } = deps;
  const semGit = (causa) => gitMudo(deps, causa);
  const d = checkoutParaEscrever(c.raiz, c.entrega);
  if (d.ok) return { checkout: d.caminho, secundario: d.motivo === 'secundario', aviso: null, recusa: null };
  if (d.motivo !== 'nenhum' && d.motivo !== 'varios') throw semGit(d.detalhe.replace(/: leio da raiz$/, ''));
  const padrao = idPadraoProvado(c.raiz);
  if (padrao.id === null) throw semGit(padrao.motivo);
  const branch = d.principalBranch;
  const naRaiz = { checkout: c.raiz, secundario: false, aviso: null, recusa: null, branch };
  const dona = idDaBranch(branch, padrao.id);
  if (branch !== null && (dona === null || dona === c.entrega)) {
    return { ...naRaiz, aviso: `o registro.md fica commitado em ${branch}, a branch do checkout principal: ${d.detalhe}` };
  }

  const varios = d.motivo === 'varios';
  let nomes;
  let saidas;
  let commitadoEm;
  try {
    const todas = branchesDoRepo(git, c.raiz, padrao.id);
    const daEntrega = todas.filter((b) => b.id === c.entrega);
    nomes = [...new Set(daEntrega.map((b) => b.nome))];
    saidas = nomes.map((n) => saidaDaBranch(git, c.raiz, c.entrega, n, daEntrega.filter((b) => b.nome === n).map((b) => b.ref)));
    const destinos = daEntrega.length > 0 ? daEntrega : todas.filter((b) => b.id === null);
    const tem = (ref) => git(c.raiz, '--literal-pathspecs', 'ls-tree', '--full-tree', '--name-only', ref, '--', rel) !== '';
    commitadoEm = tem('HEAD') ? 'no HEAD do checkout principal' : destinos.find((b) => tem(b.ref))?.nome;
  } catch (e) {
    throw semGit(String(e.message ?? e));
  }
  const onde = branch === null ? 'o checkout principal está em HEAD solto' : `o checkout principal está em ${branch}, a branch da ${dona}`;
  const rebase = branch === null ? 'se há um rebase parado, conclua-o; ' : '';
  let saida = `não achei branch de ${c.entrega}: deixe o checkout principal numa branch que não seja de entrega e repita`;
  if (varios) saida = `deixe a branch de ${c.entrega} em um checkout só e repita`;
  else if (saidas.length > 0) saida = `${saidas.join('; ou ')} e repita`;
  if (commitadoEm !== undefined) {
    throw new Falha('registro_nao_gravado', `${onde}, e o registro.md já está commitado (${commitadoEm}); nada foi gravado: o texto se refaz do diário; ${rebase}${saida} (${d.detalhe})`);
  }
  const limpeza = nomes.length === 0 ? '' : `; depois de commitar em ${nomes.join(' ou ')}, apague o ${rel} que ficou em ${c.raiz} (só se o commit saiu em outro checkout)`;
  return { ...naRaiz, recusa: `registro.md gravado na raiz principal, mas não commitado: ${onde}; ${rebase}${saida}${limpeza} (${d.detalhe})` };
}

/**
 * `loop.mjs registro` (REQ-REG-1): `registro.md` a partir do diário da raiz principal, determinístico (mesmo diário ⇒ mesmo byte), gravado na pasta da
 * entrega do checkout que `destinoDoRegistro` decide. `arquivo` sai relativo a esse checkout; `checkout` só aparece quando ele não é o principal.
 * Diário AUSENTE (sem eventos) ⇒ registro com as seções em `- nenhum`; ILEGÍVEL (linha torta, cadeia quebrada, fora de ordem, evento fora
 * da forma) ⇒ `diario_ilegivel` e nada gravado, nem arquivo temporário. Segredo no texto renderizado ⇒ `segredo_no_registro`, nada gravado.
 * Escrita por tmp no mesmo diretório + rename, e releitura do arquivo: o `sha256` devolvido é o dos bytes que estão no disco.
 * Depois de gravar, commita só o `registro.md` (`commit:<sha>`; `null` se o HEAD já o tem igual).
 */
export function registro(deps, pos, flags) {
  const { c, plano, lerDiarioEstrito, Falha } = deps;
  if (pos.length !== 0) throw uso(Falha, 'registro não tem posicionais');
  const eventos = lerDiarioEstrito(c.dirEntrega);
  const spec = deps.shaDaSpec(c.raiz, plano);
  let texto;
  try {
    texto = montarRegistro(c.entrega, eventos, spec.ok ? spec.sha256 : null);
  } catch (e) {
    throw new Falha('diario_ilegivel', `${e instanceof Error ? e.message : String(e)}; nada foi gravado`);
  }
  // O canário roda sobre o texto INTEIRO de cada campo do diário (o corte de 240 do registro poderia partir um segredo e escondê-lo) e, por segurança, sobre o resultado.
  const padrao = canarioNasFolhas(eventos) ?? recusaCanario(texto);
  if (padrao !== null) throw new Falha('segredo_no_registro', `o registro casaria o canário de segredo (${padrao}); nada foi gravado`);
  const arquivo = relative(c.raiz, join(c.dirEntrega, 'registro.md'));
  const alvo = destinoDoRegistro(deps, arquivo);
  const destino = join(alvo.checkout, arquivo);
  const tmp = join(dirname(destino), `.registro.md.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);
  provarDestino(deps, alvo);
  try {
    mkdirSync(dirname(destino), { recursive: true });
    const fd = openSync(tmp, 'wx', 0o644);
    try { writeSync(fd, texto); } finally { closeSync(fd); }
    renameSync(tmp, destino);
  } catch (e) {
    try { unlinkSync(tmp); } catch { /* nunca chegou a existir */ }
    throw new Falha('registro_nao_gravado', `registro.md não foi gravado (${e.code ?? e.message})`);
  }
  const sha256 = createHash('sha256').update(texto).digest('hex');
  const lido = createHash('sha256').update(readFileSync(destino)).digest('hex');
  if (lido !== sha256) throw new Falha('registro_sem_efeito', 'o registro.md relido não tem os bytes gerados: confira o disco');
  if (alvo.recusa !== null) throw new Falha('registro_nao_commitado', alvo.recusa);
  const commit = commitarRegistro(deps, alvo.checkout, arquivo);
  return { arquivo, sha256, commit, ...(alvo.secundario ? { checkout: alvo.checkout } : {}), ...(alvo.aviso !== null ? { aviso: [alvo.aviso] } : {}) };
}

/**
 * Commita SÓ o `registro.md` em `checkout` (REQ-REG-1, REQ-PAR-1): `git add -- <caminho>` + `git commit -m … -- <caminho>` (semântica `--only`: nada mais
 * do índice entra). Idempotente: rastreado e igual ao HEAD ⇒ não commita e devolve `null`. Commit que falha (hook do adotante) ⇒ `registro_nao_commitado`
 * com o stderr cortado; o arquivo fica gravado. Nunca `-a`, `add -A` nem `--no-verify`.
 */
function commitarRegistro(deps, checkout, arquivo) {
  const { c, Falha, git } = deps;
  const falha = (e) => new Falha('registro_nao_commitado', `registro.md gravado, mas não commitado (${String(e.message ?? e).slice(0, 300)}); resolva e rode loop.mjs registro de novo`);
  try {
    let rastreado = true;
    try { git(checkout, '--literal-pathspecs', 'ls-files', '--error-unmatch', '--', arquivo); } catch { rastreado = false; }
    if (rastreado) {
      let igual = true;
      try { git(checkout, '--literal-pathspecs', 'diff', '--quiet', 'HEAD', '--', arquivo); } catch { igual = false; }
      if (igual) return null;
    }
    git(checkout, '--literal-pathspecs', 'add', '--', arquivo);
    git(checkout, '--literal-pathspecs', 'commit', '-q', '-m', `docs(${c.entrega}): registro da entrega`, '--', arquivo);
    return git(checkout, 'rev-parse', 'HEAD');
  } catch (e) {
    throw falha(e);
  }
}
