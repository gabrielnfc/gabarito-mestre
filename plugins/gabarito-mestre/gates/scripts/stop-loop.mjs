#!/usr/bin/env node
/**
 * Hook `Stop` do loop (E2 Task 8, REQ-LOOP-5): o orquestrador não para em silêncio enquanto há ação.
 *
 * Decisão, na ordem (a primeira que casa):
 *   stdin ausente/inválido ........ systemMessage com a causa
 *   sessão de vaga sem posse ...... systemMessage e nada mais (GM-31 T5): não conta, não grava `loop.parar`, não bloqueia
 *   sem card, sem git, sem plano ... silêncio (fora de loop nada muda)
 *   plano ilegível/inválido ........ systemMessage, nunca block
 *   subagent vivo ................. silêncio (shell em background não conta)
 *   .harness/PAUSAR ............... silêncio (na raiz ou no checkout principal)
 *   diário ilegível ............... systemMessage, nunca vira `concluir`
 *   proximaAcao parar diario_invalido ... systemMessage (não consulta pendência: o CLI do aprendizado não fecharia nada)
 *   aprendizado pendente (T7b, REQ-APR-2) ... calculado à parte (`pendenciasAprendizado`, nunca de acao.tipo === 'aprender': ci_vermelho,
 *                                  teto_rodadas e nao_conseguiu vencem o `aprender`): não avisada ⇒ block uma vez por gatilho, só se houver pendência não-`dono` nova (GM-23 S15: `dono` sozinha só avisa); já avisada ⇒ systemMessage
 *   GM-23 T1 (`dist/stop.js`, `stopPodeBloquear`): despachar/integrar viram aviso com dúvida aberta (STP-2) e com a mesma ação já bloqueada sem progresso (S1; o contador anda nos dois
 *                                   caminhos e guarda a chave da ação bloqueada em `acao`); a pergunta à Sombra do teto vira aviso com pouso pendente ou contexto no teto (STP-3)
 *   GM-31 T9 (REQ-FIL-1): a fila do orquestrador (`filaDaRaiz` do `loop.mjs`, a conta do `proxima`) entra pela MESMA `comFila` (`dist/fila.js`) depois do núcleo e do contexto: item do orquestrador ou da Sombra ⇒ `resolver`,
 *                                   1 `block` por (item, etapa) com o comando de cada um, e aviso no 2º Stop sem progresso; com pouso pendente ou no teto só avisa. `linhasDeProgresso` conta o progresso (o mesmo número do mod);
 *                                   todo Stop com o loop de pé soma 1 turno ao estado da fila (`marcarTurno`). No limite de contexto a ação é a do núcleo com o `percent` real, passada por `acaoDoContexto` (a do `proxima`).
 *   loop.parar sem task depois .... silêncio, salvo item do orquestrador ou da Sombra aberto depois do `parar` (ou o teto que a Sombra decide)
 *   proximaAcao: esperar ......... silêncio (exceto `emenda`: systemMessage com as propostas abertas, sem block e sem contador); parar: systemMessage; despachar/integrar: block
 *   concluir ...................... silêncio, ou systemMessage listando as liberações do teto (`task.reaberta` origem `dono`, REQ-LOOP-2, e
 *                                   origem `sombra` como "a Sombra liberou a <task>", GM-14 T36 FIEL-15 c)
 * Avisos de GM-15 T18 (REQ-AUT-2 c, REQ-POU-3, REQ-POU-4), todos `systemMessage`, nunca `block`, só depois de o loop estar de pé (plano válido, sem agente vivo, sem pausa, sem entrega publicada):
 *   - `parar` há mais de 30 min (idade = o último evento de progresso ou `loop.parar` do diário): texto com o comando, 1 vez por trava (chave = motivo + início, `.harness/contexto/stop-avisos.<sessao>.json`);
 *   - contexto próprio (mod, fresco) >= X sem `sessao.pouso` DESTA sessão na fronteira atual: "limpar a conversa", dito que quem limpa é o mod;
 *   - sem o sinal do loop (T17, `contexto/loop-dinamico.<sessao>.json` da raiz principal, só o `armado` da PRÓPRIA sessão, escrito há até 2 h): "ligar o loop automático" 1 vez por sessão,
 *     e nunca `/clear` nem "limpar a conversa" enquanto o loop não está armado (aprendizado 185). Só com onboarding: sem ele o mod não grava o sinal.
 * Pouso pendente (T18): `.harness/pouso-pendente.json {entrega, linhas}`, gravado pelo mod ao negar `Agent` porque a ação é `pousar`.
 * Marcador válido (mesma entrega e mesma contagem de progresso) ⇒ apaga marcador e contador, avisa e NÃO bloqueia, para o turno
 * terminar e o `turn.complete` pousar. Ausente, de outra contagem, ilegível ou que não apaga: regra normal, nunca silencia duas vezes.
 * Entrega publicada (T48: `entregaPublicada` de dist/guarda.js, a regra única) ⇒ silêncio: o Stop não conta nem grava nela.
 * O terceiro Stop sem evento de progresso (tipos que `proximaAcao` consome) no diário da entrega grava `loop.parar {sem_progresso}` e deixa parar com aviso.
 * Falha de dado ou de ferramenta dentro de loop vira systemMessage com a causa, nunca block que prenda a sessão.
 * Sai sempre 0. Núcleo em dist/ (loop.js, plano.js, diario.js): ausente ⇒ aviso, nunca exceção.
 */

import { readFileSync, readdirSync, existsSync, mkdirSync, writeFileSync, renameSync, unlinkSync, statSync, lstatSync, realpathSync } from 'node:fs';
import { basename, join, dirname, resolve, relative } from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { ehEntrypoint } from '../lib/cli.mjs';
import { idPadraoDe, lerConfigOrigin } from '../lib/config.mjs';
import { raizPorFs, inferirPbi, PADROES } from '../lib/git.mjs';
import { temOnboarding } from './cartao-sessao.mjs';

export const LIMITE_SEM_PROGRESSO = 3;
const X_PADRAO = 50;
const SESSAO_RE = /^[A-Za-z0-9._-]{1,128}$/;
const SESSAO_DO_HOOK = 'stop-loop';
const PLANO_MAX = 1024 * 1024;
/** O limite do hook Stop (hooks.json, `timeout: 5`). */
const HOOK_MS = 5000;
/**
 * GM-37 T13: o que o Stop ainda gasta depois de achar o plano, como múltiplo do que já gastou desde a partida do processo, e uma margem fixa para o que não é git. Contado em chamadas: sem origin/HEAD, 3 até o plano e até 5 depois
 * (1,67); com ele, 4 e até 7 (1,75).
 */
const FATOR_DO_RESTO_DO_STOP = 1.8;
const MARGEM_DO_STOP_MS = 400;
/** GM-37 T13: o prazo de uma pergunta de git ao plano nunca passa disto nem cai abaixo do mínimo (abaixo dele a pergunta não se faz: sem folga, um git lento só a estouraria). */
const PRAZO_MAX_DO_GIT_MS = 1500;
const PRAZO_MIN_DO_GIT_MS = 300;
const GIT_ENV_REDIRECIONA = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_COMMON_DIR', 'GIT_NAMESPACE'];
const STOPS_MAX = 1_000_000;
const ITENS_NO_MOTIVO = 6;
const PENDENCIAS_NO_MOTIVO = 6;
const COMANDO_APRENDIZADO = 'Feche com `loop.mjs aprendizado <E|A> D --regra <t> --entra-em <a> --gatilho <sessao:seq> --eventos <sessao:seq>` (D também aceita `--fonte <arquivo> --numero <n>`, arquivo versionado, no lugar de --eventos), `loop.mjs aprendizado <E|A> M --regra <t> --entra-em <a> --gatilho <sessao:seq>` (M não leva evidência) ou `loop.mjs aprendizado nada --gatilho <sessao:seq> --motivo <t>`.';
/** GM-23 REQ-DOC-2 (T0, DOC-2): 1 linha, só o que foi medido com plugin em `--plugin-dir`; a busca do nome no debug ainda é hipótese. */
const COMO_LIGAR_O_MOD = 'Para ligar o mod: tire `disableAllHooks` e `allowManagedHooksOnly` das settings, saia de `--bare` e `--safe-mode`, reabra o CLI depois de instalar ou atualizar e confira com `claude --debug` (procure `hooks module gabarito-mestre`; a busca ainda não foi medida com o mod instalado).';
const PAPEL = { implementador: 'implementador', revisor: 'revisor', correcao: 'correção' };
const MOTIVO = {
  teto_rodadas: 'teto de rodadas de review',
  ci_vermelho: 'CI vermelho duas vezes',
  teto_tokens: 'teto de tokens',
  sem_pouso: 'sem como pousar',
  sem_progresso: 'sem progresso',
  diario_invalido: 'diário inválido',
  nao_conseguiu: 'sem próxima ação e sem agente vivo',
  // GM-23 T5 (REQ-TETO-4, S17, MINOR 1 da Sombra): não é agente morto; a regra de segurança barrou o agente e o orquestrador assume a parte
  bloqueio_guarda: 'a regra de segurança barrou o agente (não é agente morto)',
};
export const TRAVA_LONGA_MS = 30 * 60_000;
/** O mod regrava o sinal a cada Stop; um `armado` mais velho que isto (turno enorme, mod parado) não prova wakeup: vira "não conferível". Futuro > 5 min também. */
export const SINAL_FRESCO_MS = 2 * 60 * 60_000;
const AVISOS_MAX = 50;
const DIST = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');

const aviso = (systemMessage) => ({ systemMessage });
const curto = (s, n = 200) => String(s).replace(/[\r\n\t]+/g, ' ').slice(0, n);
/** Id vindo do plano entra em texto de aviso: só letras, números e pontuação mansa, tamanho limitado. */
const limpo = (s) => String(s).replace(/[^\p{L}\p{N}._:/\- ]/gu, '?').slice(0, 60);

function git(cwd, args) {
  try {
    const r = spawnSync('git', args, { cwd, encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] });
    const t = r.status === 0 ? r.stdout.trim() : '';
    return t === '' ? null : t.split('\n')[0];
  } catch {
    return null;
  }
}

/** Pasta da task lida do registro do git, no texto do motivo: sem controle nem caractere estranho, mas SEM o corte de 60 de `limpo` (a pasta da task cabe inteira). */
const limpoCaminho = (s) => String(s).replace(/[^\p{L}\p{N}._:/\- ]/gu, '?').slice(0, 200);

/**
 * A pasta git do checkout lida por ARQUIVO, sem rodar o git: `.git` pasta é ela mesma; `.git` arquivo traz `gitdir: <caminho>`, absoluto ou relativo (`worktree.useRelativePaths`), resolvido a partir da raiz do checkout.
 * `null` se `.git` não existe, não dá para ler ou o arquivo não traz `gitdir:`. Nunca lança. É o único leitor do ponteiro `gitdir:` do checkout: `principalPorArquivo` e `branchPorArquivo` usam só ele.
 */
function gitDirPorArquivo(raiz) {
  try {
    const pontoGit = join(raiz, '.git');
    if (!statSync(pontoGit).isFile()) return pontoGit;
    const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(pontoGit, 'utf8'));
    return m === null ? null : resolve(raiz, m[1].trim());
  } catch {
    return null;
  }
}

/**
 * A raiz do checkout PRINCIPAL lida por arquivo: `raiz` com `.git` pasta é ela mesma; com `.git` arquivo (worktree ou checkout secundário) é a pasta de cima do `commondir` do gitdir dele.
 * Sem rodar o git (o `raizPrincipal` roda); `.git` ausente ou ilegível ⇒ `raiz`.
 */
function principalPorArquivo(raiz) {
  try {
    const gitDir = gitDirPorArquivo(raiz);
    if (gitDir === null) return raiz; // `.git` ausente, ilegível ou sem `gitdir:`
    return dirname(resolve(gitDir, readFileSync(join(gitDir, 'commondir'), 'utf8').trim()));
  } catch {
    return raiz; // `.git` é pasta (o próprio principal, sem `commondir`) ou o `commondir` não dá para ler
  }
}

/**
 * Onde a worktree da task está, lido por ARQUIVO do registro do git (`<raiz principal>/.git/worktrees/*\/gitdir` e o `HEAD` de cada registro), sem rodar o git.
 * Mesma escolha de `acharWorktree` (lib/base-entrega.mjs, que lê `git worktree list`): o caminho novo `.harness/worktrees/<entrega>/<task>` registrado, com qualquer branch; senão o antigo
 * `.harness/worktrees/<task>` registrado, salvo se a branch dele é `wt/<outra>-<task>` (task de outra entrega); pasta apagada ou sem registro é ausente.
 * Devolve `{ estado: 'achada', caminho }` com o caminho RELATIVO à raiz principal (o texto do Stop corta em 60 caracteres, e o absoluto sairia truncado) ou `{ estado: 'ausente' }`;
 * leitura que falha também é `ausente` (o texto cita o ponteiro do núcleo). Recebe a raiz PRINCIPAL. Nunca lança.
 * Limites: registro sem `gitdir` legível não conta; registro sem `HEAD` vale como sem branch (a antiga é achada); repositório reftable (o `HEAD` do registro traz `.invalid`) com a antiga e sem a nova ⇒ `ausente`, mesmo se ela for desta entrega.
 */
export function ondeEstaATask(raizDoPrincipal, entrega, task) {
  const real = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
  const ausente = { estado: 'ausente' };
  try {
    const registros = join(raizDoPrincipal, '.git', 'worktrees');
    const lidos = [];
    for (const nome of readdirSync(registros)) {
      try {
        // o ponteiro `gitdir` pode ser relativo (`worktree.useRelativePaths`): resolve a partir da pasta do registro
        const alvo = resolve(join(registros, nome), readFileSync(join(registros, nome, 'gitdir'), 'utf8').trim());
        let branch = null; // HEAD solto ou sem o arquivo: sem branch
        try { branch = /^ref: refs\/heads\/(.+)$/m.exec(readFileSync(join(registros, nome, 'HEAD'), 'utf8'))?.[1] ?? null; } catch { /* sem HEAD no registro: sem branch */ }
        lidos.push({ pasta: dirname(alvo), apagada: !existsSync(alvo), branch });
      } catch { /* registro sem gitdir legível: não conta */ }
    }
    const registrada = (caminho) => lidos.find((l) => !l.apagada && real(l.pasta) === real(caminho)) ?? null;
    const novo = join(raizDoPrincipal, '.harness', 'worktrees', entrega, task);
    const antigo = join(raizDoPrincipal, '.harness', 'worktrees', task);
    let achada = registrada(novo) === null ? null : novo;
    if (achada === null) {
      const ba = registrada(antigo);
      if (ba !== null && ba.branch === '.invalid') return ausente; // repositório reftable: o HEAD do registro não diz a branch, então não se sabe se a antiga é desta entrega
      const deOutra = ba !== null && ba.branch !== null && ba.branch.startsWith('wt/') && ba.branch.endsWith(`-${task}`) && ba.branch !== `wt/${entrega}-${task}`;
      if (ba !== null && !deOutra) achada = antigo;
    }
    return achada === null ? ausente : { estado: 'achada', caminho: relative(raizDoPrincipal, achada) };
  } catch {
    return ausente;
  }
}

/** Texto do motivo de um `block` ou de um aviso, a partir da ação. `null` = silêncio. Puro. `onde` (opcional): o resultado de `ondeEstaATask` da task do `continuar`. */
export function saidaParaAcao(acao, entrega, onde = undefined) {
  const e = limpo(entrega);
  switch (acao?.tipo) {
    case 'despachar': {
      const itens = Array.isArray(acao.itens) ? acao.itens : [];
      if (itens.length === 0) return null;
      const lista = itens.slice(0, ITENS_NO_MOTIVO).map((i) => `${limpo(i.task)} (${PAPEL[i.papel] ?? limpo(i.papel)})`);
      const resto = itens.length - lista.length;
      return { decision: 'block', reason: `Loop da entrega ${e} segue: despache ${lista.join(', ')}${resto > 0 ? ` e mais ${resto}` : ''}.` };
    }
    case 'integrar': {
      const tasks = Array.isArray(acao.tasks) ? acao.tasks : [];
      if (tasks.length === 0) return null;
      const lista = tasks.slice(0, ITENS_NO_MOTIVO).map(limpo);
      const resto = tasks.length - lista.length;
      return { decision: 'block', reason: `Loop da entrega ${e} segue: integre ${lista.join(', ')}${resto > 0 ? ` e mais ${resto}` : ''}.` };
    }
    case 'resolver': {
      // GM-31 T9 (REQ-FIL-1): a fila do orquestrador. Cada item traz a etapa e o comando exato (ou as alternativas, quando há mais de um caminho): decisão já dada não volta como pergunta.
      // A decisão da Sombra sobre o teto também passa por aqui (o item `teto`): o texto mantém `sombra.mjs perguntar --task <T> --libera-teto`, sem "parou".
      const itens = Array.isArray(acao.itens) ? acao.itens.filter((i) => i !== null && typeof i === 'object') : [];
      if (itens.length === 0) return null;
      const comando = (i) => (typeof i.comando === 'string' && i.comando !== '' ? curto(i.comando, 300)
        : Array.isArray(i.alternativas) && i.alternativas.length > 0 ? i.alternativas.slice(0, 3).map((a) => curto(a, 300)).join(' ou ') : '?');
      const lista = itens.slice(0, ITENS_NO_MOTIVO).map((i) => `${limpo(i.id)} (${limpo(i.tipo)}${Array.isArray(i.tasks) && i.tasks.length > 0 ? ` ${i.tasks.slice(0, 3).map(limpo).join(', ')}` : ''}, ${limpo(i.etapa)}): ${comando(i)}`);
      const resto = itens.length - lista.length;
      // O `retomar` que vem em `junto` (task em voo cujo agente morreu) não some por haver item na fila: o texto é o do `retomar` de sempre (GM-31 T9 r1).
      const junto = acao.junto?.tipo === 'retomar' && typeof acao.junto.task === 'string' && acao.junto.task !== ''
        ? ` Depois: o agente da task ${limpo(acao.junto.task)} morreu; reabra a task ${limpo(acao.junto.task)} (loop.mjs reabrir ${limpo(acao.junto.task)}) e despache de novo (com o mod, ele reabre no fim do turno).` : '';
      return { decision: 'block', reason: `Loop da entrega ${e} segue: trate a fila do orquestrador: ${lista.join(' | ')}${resto > 0 ? ` e mais ${resto}` : ''}.${junto}` };
    }
    case 'assumir': {
      // GM-27 T9 (REQ-DNO-1): task em voo sem dona gravada (evento antigo): ninguém a reabre sozinho; o comando grava a dona. 1 `block` por ação (`dist/stop.js`).
      if (typeof acao.task !== 'string' || acao.task === '') return null;
      const t = limpo(acao.task);
      return { decision: 'block', reason: `Loop da entrega ${e} segue: a task ${t} está em voo e o evento dela não traz dona; assuma-a com \`loop.mjs assumir ${t}\` (a ação já diz se a regra deixa) e siga o loop.` };
    }
    case 'continuar': {
      // GM-27 T9 (REQ-DNO-1, REQ-DNO-2): task em voo que é desta sessão (depois do /clear) ou do orquestrador executor: segue de onde está, sem reabrir. 1 `block` por ação.
      if (typeof acao.task !== 'string' || acao.task === '') return null;
      const t = limpo(acao.task);
      // a pasta que o git registra (nova ou antiga); sem worktree, o ponteiro do núcleo, e sem ele o texto de reserva
      const ponteiro = typeof acao.ponteiro === 'string' && acao.ponteiro !== '' ? limpo(acao.ponteiro) : `.harness/worktrees/${t}`;
      const ondeFica = onde?.estado === 'achada' ? limpoCaminho(onde.caminho) : ponteiro;
      return { decision: 'block', reason: `Loop da entrega ${e} segue: a task ${t} é desta sessão e continua em ${ondeFica}; siga nela, sem reabrir.` };
    }
    case 'retomar': {
      // GM-15 T12: task em voo cujo agente morreu; 1 reabertura por task (a 2ª morte vira nao_conseguiu no núcleo).
      // Aviso, nunca block: quem reabre com o mod é ele, no FIM do turno (D1, REQ-LOOP-5); um block prenderia o turno e o mod nunca reabriria
      // (correção do integrar da T12: a fumaça do loop ficava em `retomar` até o teto de ciclos).
      if (typeof acao.task !== 'string' || acao.task === '') return null;
      const t = limpo(acao.task);
      return aviso(`Loop da entrega ${e}: o agente da task ${t} morreu; reabra a task ${t} (loop.mjs reabrir ${t}) e despache de novo (com o mod, ele reabre no fim do turno).`);
    }
    case 'parar': {
      const id = typeof acao.motivo === 'string' ? limpo(acao.motivo) : '?';
      const task = acao.task !== undefined ? ` (task ${limpo(acao.task)})` : '';
      // GM-23 T5 (REQ-TETO-4, S17): o dono não tem comando aqui; quem age é o orquestrador, com o comando que o núcleo sugeriu (marca `<negacao>` fixa, nunca texto do diário).
      if (acao.motivo === 'bloqueio_guarda') {
        const sug = typeof acao.sugestao === 'string' && acao.sugestao !== '' ? ` Assuma a parte barrada: loop.mjs ${curto(acao.sugestao)}.` : ' A regra barrou a correção desta task: a decisão é do dono (reescrever o comando, adiar ou cortar a task).';
        return aviso(`Loop da entrega ${e} parou: ${MOTIVO.bloqueio_guarda} [${id}]${task}. Nada foi gravado.${sug}`);
      }
      return aviso(`Loop da entrega ${e} parou: ${MOTIVO[acao.motivo] ?? id} [${id}]${task}. Nada foi gravado; veja o diário e retome pelo comando do dono.`);
    }
    case 'esperar': {
      // Só `emenda` fala: espera por julgamento do dono. Aviso, nunca block (o dono não é um agente que o hook possa acionar).
      if (acao.motivo !== 'emenda') return null;
      const propostas = Array.isArray(acao.propostas) ? acao.propostas : [];
      if (propostas.length === 0) return null;
      const lista = propostas.slice(0, ITENS_NO_MOTIVO).map((p) => `#${limpo(p?.seq)} ${limpo(p?.req)}`);
      const resto = propostas.length - lista.length;
      return aviso(`Loop da entrega ${e} espera julgamento de emenda: ${lista.join(', ')}${resto > 0 ? ` e mais ${resto}` : ''}. Julgue com /gabarito-mestre:emenda aprovar|rejeitar <seq>.`);
    }
    default:
      return null; // concluir e pousar: o hook não tem o que dizer
  }
}

/** GM-15 T39: a Sombra decide o teto desta task? A MESMA `sombraDecideOTeto` do núcleo (dist/loop.js) com `sombra.libera_teto` lido só de origin/HEAD (`liberaTetoDeOrigin`). Nunca lança. */
function sombraDecideTeto(nucleo, plano, eventos, task, raiz) {
  try {
    return nucleo.sombraDecideOTeto(plano, eventos, task, nucleo.liberaTetoDeOrigin(lerConfigOrigin(raiz))) === true;
  } catch { return false; }
}

async function carregar(nome) {
  try {
    return { ok: true, mod: await import(pathToFileURL(join(DIST, `${nome}.js`)).href) };
  } catch (e) {
    return { ok: false, aviso: aviso(`Loop: dist/${nome}.js ausente ou inválido (${curto(e?.code ?? e?.name ?? 'erro', 60)}); rode node gates/scripts/build.mjs`) };
  }
}

/** Todas as linhas dos `events.*.jsonl` da entrega, ou o motivo de não poder lê-las. Linha torta invalida o diário. */
function lerDiario(dir) {
  let nomes;
  try {
    nomes = readdirSync(dir).filter((n) => /^events\..+\.jsonl$/.test(n)).sort();
  } catch (e) {
    return { erro: `diretório da entrega (${e?.code ?? 'erro'})` };
  }
  const eventos = [];
  for (const nome of nomes) {
    let bruto;
    try {
      bruto = readFileSync(join(dir, nome), 'utf8');
    } catch (e) {
      return { erro: `${limpo(nome)} (${e?.code ?? 'erro'})` };
    }
    for (const l of bruto.split('\n')) {
      if (l === '') continue;
      let o;
      try {
        o = JSON.parse(l);
      } catch {
        return { erro: `${limpo(nome)} tem linha que não é JSON` };
      }
      if (o === null || typeof o !== 'object' || Array.isArray(o)) return { erro: `${limpo(nome)} tem linha que não é objeto` };
      eventos.push(o);
    }
  }
  return { eventos };
}

const inteiro = (v, max) => Number.isInteger(v) && v >= 0 && v <= max;

/** Contador `{entrega, linhas, stops}`. Ausente ou de outra entrega ⇒ recomeça calado; corrompido ⇒ recomeça com causa. */
function lerContador(caminho, entrega) {
  let bruto;
  try {
    bruto = readFileSync(caminho, 'utf8');
  } catch (e) {
    if (e?.code === 'ENOENT') return { anterior: null, causa: null };
    return { anterior: null, causa: `contador ilegível (${e?.code ?? 'erro'}); recomeçou do zero` };
  }
  let o;
  try {
    o = JSON.parse(bruto);
  } catch {
    return { anterior: null, causa: 'contador corrompido (não é JSON); recomeçou do zero' };
  }
  if (o === null || typeof o !== 'object' || typeof o.entrega !== 'string' || !inteiro(o.linhas, Number.MAX_SAFE_INTEGER) || !inteiro(o.stops, STOPS_MAX)) {
    return { anterior: null, causa: 'contador corrompido (formato); recomeçou do zero' };
  }
  if (o.acao !== undefined && typeof o.acao !== 'string') return { anterior: null, causa: 'contador corrompido (formato); recomeçou do zero' };
  return o.entrega === entrega ? { anterior: o, causa: null } : { anterior: null, causa: null };
}

/** Grava por arquivo temporário + rename: dois processos nunca deixam JSON pela metade. */
function gravarContador(caminho, valor) {
  const tmp = `${caminho}.${process.pid}.tmp`;
  try {
    mkdirSync(dirname(caminho), { recursive: true });
    writeFileSync(tmp, JSON.stringify(valor) + '\n');
    renameSync(tmp, caminho);
    return null;
  } catch (e) {
    try { unlinkSync(tmp); } catch { /* nada a limpar */ }
    return e?.code ?? 'erro';
  }
}

/**
 * Marcador de pouso pendente. `{ valido: true }` só se leu, bateu entrega e contagem E apagou: sem apagar, avisar de novo a cada Stop
 * silenciaria o loop para sempre. Qualquer outra coisa: `{ valido: false, causa }`, com `causa` só quando o arquivo existe e não se lê.
 */
function lerMarcador(caminho, entrega, linhas) {
  let bruto;
  try {
    bruto = readFileSync(caminho, 'utf8');
  } catch (e) {
    if (e?.code === 'ENOENT') return { valido: false, causa: null };
    tentarApagar(caminho);
    return { valido: false, causa: `marcador de pouso pendente ilegível (${e?.code ?? 'erro'}); ignorei` };
  }
  let o;
  try {
    o = JSON.parse(bruto);
  } catch {
    tentarApagar(caminho);
    return { valido: false, causa: 'marcador de pouso pendente corrompido (não é JSON); ignorei' };
  }
  if (o === null || typeof o !== 'object' || typeof o.entrega !== 'string' || !inteiro(o.linhas, Number.MAX_SAFE_INTEGER)) {
    tentarApagar(caminho);
    return { valido: false, causa: 'marcador de pouso pendente corrompido (formato); ignorei' };
  }
  const apagou = tentarApagar(caminho);
  return { valido: apagou && o.entrega === entrega && o.linhas === linhas, causa: null };
}

function tentarApagar(caminho) {
  try {
    unlinkSync(caminho);
    return true;
  } catch {
    return false;
  }
}

/**
 * Estado `{entrega, avisados: string[]}` (`"sessao:seq"`). Ausente ou de outra entrega ⇒ vazio e calado; ilegível, não JSON ou de forma
 * errada ⇒ vazio com `causa`. A forma é validada: `avisados` de texto faria `.includes` casar substring.
 */
function lerAvisados(caminho, entrega) {
  let bruto;
  try {
    bruto = readFileSync(caminho, 'utf8');
  } catch (e) {
    if (e?.code === 'ENOENT') return { avisados: new Set(), causa: null };
    return { avisados: new Set(), causa: `Loop: estado do aviso de aprendizado ilegível (${e?.code ?? 'erro'}); recomeçou` };
  }
  const corrompido = { avisados: new Set(), causa: 'Loop: estado do aviso de aprendizado corrompido; recomeçou' };
  let o;
  try {
    o = JSON.parse(bruto);
  } catch {
    return corrompido;
  }
  if (o === null || typeof o !== 'object' || Array.isArray(o) || typeof o.entrega !== 'string'
    || !Array.isArray(o.avisados) || !o.avisados.every((c) => typeof c === 'string')) return corrompido;
  return { avisados: o.entrega === entrega ? new Set(o.avisados) : new Set(), causa: null };
}

/** Aviso de aprendizado pendente. Todas já avisadas ⇒ só systemMessage; alguma nova ⇒ block, depois de gravar o estado (block sem estado seria infinito). */
function avisoAprendizado(raiz, entrega, abertas, stopPodeBloquear) {
  const caminho = join(raiz, '.harness', 'stop-aprender.json');
  const chaves = abertas.map((p) => `${p.sessao}:${p.seq}`);
  const { avisados, causa } = lerAvisados(caminho, entrega);
  // REQ-STP-1 (S15): só pendência nova que não seja `dono` bloqueia; a `dono` sozinha avisa (a cobrança segue no `aprender` do núcleo e em "depende de você").
  const novas = stopPodeBloquear({ tipo: 'aprendizado', novas: abertas.filter((p) => !avisados.has(`${p.sessao}:${p.seq}`)).map((p) => p.tipo) }).tipo === 'block';
  const lista = abertas.slice(0, PENDENCIAS_NO_MOTIVO).map((p) => `${limpo(p.tipo)} ${limpo(p.sessao)}:${limpo(p.seq)}`);
  const resto = abertas.length - lista.length;
  const texto = `Loop da entrega ${limpo(entrega)} tem aprendizado pendente: ${lista.join(', ')}${resto > 0 ? ` e mais ${resto}` : ''}. ${COMANDO_APRENDIZADO}`;
  const igual = causa === null && chaves.length === avisados.size && chaves.every((c) => avisados.has(c));
  const falha = igual ? null : gravarContador(caminho, { entrega, avisados: chaves }); // poda: fica só o que ainda está aberto
  if (falha !== null) return aviso(`${texto} O estado do aviso não grava (${falha}); sem ele o bloqueio não teria fim, então não bloqueio.`);
  if (!novas) return aviso(texto);
  return causa === null ? { decision: 'block', reason: texto } : { decision: 'block', reason: texto, systemMessage: causa };
}

/** O `rev-parse --git-common-dir` de cada raiz, perguntado 1 vez por processo (o Stop o usa em 4 lugares). A falha (`null`) se pergunta de novo. */
const comumDe = new Map();
function pastaComum(raiz) {
  const comum = comumDe.get(raiz) ?? git(raiz, ['rev-parse', '--git-common-dir']);
  comumDe.set(raiz, comum);
  return comum;
}

function pausado(raiz) {
  if (existsSync(join(raiz, '.harness', 'PAUSAR'))) return true;
  const comum = pastaComum(raiz);
  if (comum === null) return false;
  const principal = dirname(resolve(raiz, comum));
  return principal !== raiz && existsSync(join(principal, '.harness', 'PAUSAR'));
}

function lerEntrada(texto) {
  if (texto === null || texto.trim() === '') return { aviso: aviso('Loop: stdin do hook Stop ausente; nada decidido') };
  let o;
  try {
    o = JSON.parse(texto);
  } catch {
    return { aviso: aviso('Loop: stdin do hook Stop não é JSON válido; nada decidido') };
  }
  if (o === null || typeof o !== 'object' || Array.isArray(o)) return { aviso: aviso('Loop: stdin do hook Stop não é um objeto JSON; nada decidido') };
  return { entrada: o };
}

/**
 * A branch do checkout, pelo git: `{ branch }` ou `{ parado }` com a causa quando o git NÃO devolveu a branch (ausente, estourou o prazo, saiu com erro).
 * HEAD solto também sai sem branch (rc 128) e cai em `parado`: quem decide se isso é falha é `avisoGitParado`, que lê o arquivo HEAD e cala o HEAD solto.
 */
function branchDoGit(raiz) {
  const prazo = 2000; // o prazo do `git()` da 2.9.0; é a 1ª chamada do Stop, e com o git parado aqui a decisão acaba na hora (nada mais roda git)
  const r = spawnSync('git', ['symbolic-ref', '--short', 'HEAD'], { cwd: raiz, encoding: 'utf8', timeout: prazo, stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.error) return { parado: r.error.code === 'ETIMEDOUT' ? `o git não respondeu em ${Math.ceil(prazo / 100) / 10} s` : `o git não rodou (${curto(r.error.code ?? r.error.message, 60)})` };
  if (r.status === 0) return { branch: r.stdout.trim().split('\n')[0] };
  const texto = String(r.stderr ?? '').trim().split('\n')[0];
  return { parado: `o git saiu com ${r.status ?? r.signal}${texto === '' ? '' : `: ${curto(texto, 80)}`}` };
}

/**
 * A branch do checkout lida do arquivo `HEAD` da pasta git (`gitDirPorArquivo`), sem rodar o git; `null` se não der para ler ou se o HEAD está solto.
 * Limite: repositório reftable (o `HEAD` traz `ref: refs/heads/.invalid`) não casa nenhuma entrega, e com o git parado o Stop sai mudo (no formato files ele avisa a causa).
 */
function branchPorArquivo(raiz) {
  try {
    const gitDir = gitDirPorArquivo(raiz);
    if (gitDir === null) return null;
    const h = /^ref: refs\/heads\/(.+)$/m.exec(readFileSync(join(gitDir, 'HEAD'), 'utf8'));
    return h === null ? null : h[1].trim();
  } catch {
    return null;
  }
}

/**
 * A entrega está encerrada pelo diário, lido por arquivo e sem rodar o git: a regra de `entregaPublicada` (dist/guarda.js) só decide sem git quando o diário traz `entrega.encerrada`
 * (o resto dela lê o ledger, que o git localiza). Limite: entrega publicada sem `entrega.encerrada` no diário NÃO sai em silêncio no Stop com o git parado, ele avisa a causa.
 * Diário que não é cadeia válida (`lerEstrito`), arquivo de evento que não é regular ou módulo que não carrega (o `.mod` ausente lança) ⇒ `false`. Nunca lança.
 */
async function encerradaPorArquivo(raiz, entrega) {
  try {
    // GM-37 T13: o diário é o da raiz principal (sem a pasta da entrega lá, o do checkout da sessão), lido do ponteiro `gitdir:` sem git; o que não se lê fica na raiz da sessão (não encerrada)
    const principal = principalPorArquivo(raiz);
    let base = raiz;
    try { if (principal !== raiz && statSync(join(principal, '.harness', 'entregas', entrega)).isDirectory()) base = principal; } catch { /* sem a pasta no principal */ }
    const dir = join(base, '.harness', 'entregas', entrega);
    for (const nome of readdirSync(dir)) if (/^events\..+\.jsonl$/.test(nome) && !lstatSync(join(dir, nome)).isFile()) return false;
    const lido = (await carregar('diario')).mod.lerEstrito(dir);
    return lido.ok && (await carregar('trilha')).mod.encerramentoDe(lido.eventos, entrega).encerrada === true;
  } catch {
    return false;
  }
}

/**
 * Há plano da entrega em algum lugar que o arquivo mostra, sem rodar o git: o checkout da sessão, a raiz principal ou o único checkout secundário da entrega (`dirDoPlanoPorArquivo`), ou 2 ou mais checkouts da entrega
 * (aí há loop, ainda que a raiz não tenha o plano). Sem dist/guarda.js só o checkout da sessão, como antes. Plano que não é arquivo regular não conta. Nunca lança.
 */
async function haPlanoPorArquivo(raiz, entrega) {
  const existe = (dir) => { try { return statSync(join(dir, 'plano.json')).isFile(); } catch { return false; } };
  const pasta = (r) => join(r, '.harness', 'entregas', entrega);
  if (existe(pasta(raiz))) return true;
  const dg = await carregar('guarda');
  if (!dg.ok) return false;
  try {
    const pa = dg.mod.dirDoPlanoPorArquivo(principalPorArquivo(raiz), entrega, false, raiz);
    return existe(pa.dir) || pa.secundarios >= 2;
  } catch {
    return false;
  }
}

/**
 * O git não rodou: sem ele não se sabe a branch, então "há loop" sai dos arquivos (a branch do `HEAD` e o `plano.json` da entrega, com o padrão de id de fábrica). Com loop, `systemMessage` com a causa, nunca `block`;
 * sem loop (HEAD solto, fora de repositório, sem plano, id que não é de entrega) segue em silêncio, como sempre.
 */
async function avisoGitParado(raiz, causa, entrada) {
  const branch = branchPorArquivo(raiz); // HEAD solto ou ilegível: `null`, e `entregaDaBranch` não acha entrega nele
  const entrega = await entregaDaBranch(raiz, branch, PADROES.idPadrao);
  if (entrega === null) return null;
  // os mesmos silêncios do Stop com o git bom: entrega encerrada, plano ausente, subagente vivo e PAUSAR; todos por arquivo, sem rodar o git de novo
  if (await encerradaPorArquivo(raiz, entrega)) return null;
  if (!(await haPlanoPorArquivo(raiz, entrega))) return null;
  if (temTrabalhoVivo(entrada.background_tasks)) return null;
  if (existsSync(join(raiz, '.harness', 'PAUSAR'))) return null;
  return aviso(`Loop da entrega ${entrega}: ${causa}; não consegui conferir se há ação pendente, então o Stop não decide nada desta vez (não bloqueia).`);
}

/**
 * Entrega da branch pela MESMA regra do `loop.mjs` e do cartão (`idDaBranch` com `idPadraoDe`, GM-15 hotfix): `hotfix/GM-15-alpha2` ⇒ GM-15.
 * `dist/trilha.js` ausente ⇒ cai em `inferirPbi` (o aviso de dist ausente vem dos outros módulos, mais adiante). Nunca lança.
 */
async function entregaDaBranch(raiz, branch, idPadrao = undefined) {
  try {
    const dt = await carregar('trilha');
    if (dt.ok) return dt.mod.idDaBranch(branch, idPadrao ?? idPadraoDe(raiz));
    let cfg;
    try { cfg = JSON.parse(readFileSync(join(raiz, 'harness.config.json'), 'utf8')); } catch { /* sem config: padrões */ }
    return inferirPbi(branch, cfg)?.pbi ?? null;
  } catch {
    return null;
  }
}

/**
 * `concluir` com liberação do teto no diário: lista task, hora e sessão (a forja pelo mesmo usuário de SO não é evitável, só visível). Nunca bloqueia.
 * GM-14 T36 (FIEL-15 c): a liberação da Sombra entra na mesma lista como "a Sombra liberou a <task>"; a do dono segue como antes (só a task).
 */
function avisoLiberacoes(eventos, entrega) {
  const liberacoes = eventos.filter((e) => e?.tipo === 'task.reaberta' && (e.dados?.origem === 'dono' || e.dados?.origem === 'sombra'));
  if (liberacoes.length === 0) return null;
  const lista = liberacoes.slice(0, ITENS_NO_MOTIVO).map((e) => `${e.dados.origem === 'sombra' ? 'a Sombra liberou a ' : ''}${limpo(e.dados.task)} (${limpo(e.ts)}, ${limpo(e.sessao)})`);
  const resto = liberacoes.length - lista.length;
  return aviso(`Loop da entrega ${limpo(entrega)} concluído. Liberações do teto: ${lista.join(', ')}${resto > 0 ? ` e mais ${resto}` : ''}. Se não foi você, confira o diário.`);
}

const SHELL_INTEGRANDO = /\b(integrar|gate-task)\b/;
const SHELL_ENCERRADO = new Set(['idle', 'completed', 'failed', 'killed']);

/**
 * Trabalho vivo em segundo plano: subagent (qualquer status) ou shell de fundo do orquestrador que integra (GM-15 STP-1, forma medida no S5:
 * `{type:'shell', status:'running', description, command}`). A `description` vem do modelo, então `command` também vale. Outro shell não conta;
 * shell já encerrado também não.
 */
function temTrabalhoVivo(tarefas) {
  if (!Array.isArray(tarefas)) return false;
  return tarefas.some((t) => {
    if (t === null || typeof t !== 'object') return false;
    if (t.type === 'subagent') return true;
    if (t.type !== 'shell' || (typeof t.status === 'string' && SHELL_ENCERRADO.has(t.status))) return false;
    return [t.description, t.command].some((c) => typeof c === 'string' && c.length <= 2000 && SHELL_INTEGRANDO.test(c));
  });
}

/** Comando de quem destrava: o teto de rodadas é do dono (`/gabarito-mestre:liberar <task>`), o resto se retoma pelo `/gabarito retomar`. Id fora do padrão cai no genérico. */
function comandoDaTrava(acao) {
  // GM-23 T5 (REQ-TETO-4): o bloqueio por regra é do orquestrador, com o comando que o núcleo sugeriu (marca `<negacao>` fixa); o `/gabarito retomar` reabriria a task a ser barrada de novo. Sem sugestão (correção) `textoTravaLonga` nem chama esta função: não há comando
  if (acao?.motivo === 'bloqueio_guarda' && typeof acao.sugestao === 'string' && acao.sugestao !== '') return `loop.mjs ${curto(acao.sugestao).replaceAll('`', '')}`;
  if (acao?.motivo === 'teto_rodadas' && typeof acao.task === 'string') {
    const t = limpo(acao.task);
    if (/^[\p{L}\p{N}._-]+$/u.test(t)) return `/gabarito-mestre:liberar ${t}`;
  }
  return '/gabarito retomar';
}

/** Texto longo de uma trava com `minutos` de idade: motivo e comando. Puro. */
export function textoTravaLonga(acao, minutos) {
  const motivo = MOTIVO[acao?.motivo] ?? (typeof acao?.motivo === 'string' ? limpo(acao.motivo) : '?');
  // GM-23 T5 (emenda 8): bloqueio por regra sem sugestão (task em correção) é decisão do dono; nenhum comando é oferecido
  if (acao?.motivo === 'bloqueio_guarda' && !(typeof acao.sugestao === 'string' && acao.sugestao !== '')) {
    return `Parado há ${minutos} min: ${motivo}. A decisão é do dono: reescrever o comando, adiar ou cortar a task.`;
  }
  return `Parado há ${minutos} min: ${motivo}. Para destravar: \`${comandoDaTrava(acao)}\`.`;
}

/** Id de sessão aceito no nome do arquivo de avisos (a mesma forma do mod/gabarito.mjs). */
const ID_AVISOS = /^[A-Za-z0-9-]{1,128}$/;

/**
 * `.harness/contexto/stop-avisos.<sessao>.json {entrega, trava: string[], loop: string[]}`: o que já foi dito (chaves de trava e sessões já avisadas de loop desligado).
 * Ausente, ilegível, de outra entrega ou fora da forma ⇒ vazio (só repetiria um aviso, nunca prende nada).
 */
function lerAvisos(caminho, entrega) {
  const vazio = { trava: [], loop: [] };
  try {
    const o = JSON.parse(readFileSync(caminho, 'utf8'));
    const lista = (v) => Array.isArray(v) && v.every((c) => typeof c === 'string');
    if (o === null || typeof o !== 'object' || o.entrega !== entrega || !lista(o.trava) || !lista(o.loop)) return vazio;
    return { trava: o.trava, loop: o.loop };
  } catch {
    return vazio;
  }
}

/** `true` se `chave` já constava em `campo`; senão grava (poda nas últimas 50) e devolve `false`. Gravar falhou ⇒ `false` (o aviso sai; nunca bloqueia, só pode repetir). */
function jaAvisou(raiz, sessao, entrega, campo, chave) {
  if (typeof sessao !== 'string' || !ID_AVISOS.test(sessao)) return false; // sem id utilizável não há chave: não grava (o aviso sai)
  const caminho = join(raiz, '.harness', 'contexto', `stop-avisos.${sessao}.json`);
  const estado = lerAvisos(caminho, entrega);
  if (estado[campo].includes(chave)) return true;
  estado[campo] = [...estado[campo], chave].slice(-AVISOS_MAX);
  gravarContador(caminho, { entrega, ...estado });
  return false;
}

/** Raiz do checkout principal (onde o mod grava `.harness/contexto/`), mesma conta do `pausado`. */
function raizPrincipal(raiz) {
  const comum = pastaComum(raiz);
  return comum === null ? raiz : dirname(resolve(raiz, comum));
}

/** O sinal do loop da T17 para ESTA sessão: `true` só com `armado`, da própria sessão e fresco. Qualquer outra coisa (ausente, corrompido, velho, de outra sessão, mod fora do lugar) ⇒ `false`. */
async function sinalArmado(raiz, sessao, agoraMs) {
  if (sessao === null) return false;
  try {
    const mod = await import(pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'mod', 'gabarito.mjs')).href);
    const arquivo = mod.arquivoSinalLoop(sessao);
    if (arquivo === null) return false;
    const s = mod.interpretarSinalLoop(readFileSync(join(raizPrincipal(raiz), '.harness', arquivo), 'utf8'), sessao);
    if (s.estado !== 'armado') return false;
    const em = Date.parse(s.em);
    return Number.isFinite(em) && agoraMs - em <= SINAL_FRESCO_MS && em - agoraMs <= 5 * 60_000;
  } catch {
    return false;
  }
}

/** Percentual da leitura própria; `leituraPropria` ausente ou falhando perde só o aviso de contexto (0), nunca o Stop. */
function percentePropria(dpp, medicao) {
  try { return dpp.mod.leituraPropria(medicao)?.percent ?? 0; } catch { return 0; }
}

/** Há `sessao.pouso` DESTA sessão depois do último `review.veredito` (a fronteira atual)? */
function pousouNaFronteira(eventos, sessao) {
  if (sessao === null) return false;
  let veredito = Number.NEGATIVE_INFINITY;
  for (const e of eventos) {
    const t = e?.tipo === 'review.veredito' ? Date.parse(e.ts) : Number.NaN;
    if (Number.isFinite(t) && t > veredito) veredito = t;
  }
  return eventos.some((e) => e?.tipo === 'sessao.pouso' && e.sessao === sessao && Date.parse(e.ts) > veredito);
}

/** `parar`: o aviso de sempre; com a trava há mais de 30 min, e ainda não dita (motivo + início), o texto longo com o comando. */
function avisoParar(raiz, sessao, entrega, acao, eventos, tiposDeProgresso, agoraMs) {
  const saida = saidaParaAcao(acao, entrega);
  const inicio = eventos
    .filter((e) => tiposDeProgresso.includes(e.tipo) || e.tipo === 'loop.parar')
    .reduce((m, e) => Math.max(m, Date.parse(e.ts)), Number.NEGATIVE_INFINITY);
  if (!Number.isFinite(inicio) || agoraMs - inicio <= TRAVA_LONGA_MS) return saida;
  if (jaAvisou(raiz, sessao, entrega, 'trava', `${typeof acao.motivo === 'string' ? limpo(acao.motivo) : '?'}@${new Date(inicio).toISOString()}`)) return saida;
  return aviso(`${saida.systemMessage} ${textoTravaLonga(acao, Math.floor((agoraMs - inicio) / 60_000))}`);
}

/** Junta ao que o hook decidiu os avisos de contexto e de loop desligado (nunca muda `decision`). `ctx.p` só existe com o loop de pé. */
function acrescentarAvisos(saida, ctx) {
  const p = ctx.p;
  if (p === undefined || p.acao === undefined || p.acao.tipo === 'concluir') return saida;
  const msgs = [];
  if (p.noTeto && !p.pousou && p.armado) {
    msgs.push(`Loop da entrega ${limpo(p.entrega)}: contexto em ${Math.round(p.percent)} % (teto ${Number(p.x.toFixed(1))} %), é hora de limpar a conversa. Quem limpa é o mod (pouso automático), não o agente: nenhum comando seu é preciso.`);
  }
  const precisaDoLoop = p.pendente || p.noTeto || ['despachar', 'integrar', 'pousar', 'resolver'].includes(p.acao.tipo);
  if (p.onboarding && !p.armado && precisaDoLoop && !p.falouLoop
    && !jaAvisou(p.raiz, p.sessao, p.entrega, 'loop', p.sessao ?? 'sem-sessao')) {
    msgs.push(`Loop da entrega ${limpo(p.entrega)}: ligar o loop automático (um /loop sem intervalo, com a tarefa de seguir o loop da entrega): sem o sinal dele nesta sessão nada retoma o trabalho depois do pouso.`);
  }
  if (msgs.length === 0) return saida;
  const base = saida?.systemMessage;
  return { ...(saida ?? {}), systemMessage: [base, ...msgs].filter((m) => typeof m === 'string' && m !== '').join(' ') };
}

/** Núcleo do hook. Devolve o objeto a imprimir, ou `null` para silêncio. `inicioMs`: de quando conta o prazo do hook; o script passa a partida do processo, porque o limite do hook já corre enquanto o node sobe. */
export async function executar(texto, ambiente = process.env, cwdProcesso = process.cwd(), inicioMs = Date.now()) {
  const ctx = {};
  const saida = acrescentarAvisos(await decidir(texto, ambiente, cwdProcesso, ctx, inicioMs), ctx);
  if (typeof ctx.avisoDoPlano !== 'string' || ctx.avisoDoPlano === '') return saida;
  const base = saida?.systemMessage;
  return { ...(saida ?? {}), systemMessage: [base, curto(ctx.avisoDoPlano, 600)].filter((m) => typeof m === 'string' && m !== '').join(' ') };
}

/**
 * GM-37 T13 (REQ-PAR-1): de onde o Stop e o relógio leem a entrega quando a sessão está num checkout que pode não ser o da entrega.
 * Diário: o da raiz principal (`raizDoDiario` de dist/guarda.js); sem a pasta da entrega lá, o do checkout da sessão, como antes.
 * Plano, na ordem da tabela "Contrato" do plano da entrega, tudo por arquivo (`dirDoPlanoPorArquivo` lê o registro do git sem rodar o git) e o git só onde o arquivo não responde:
 *  - linha 1: a branch do principal (o `HEAD` dele, `principalCarregaEntrega`) carrega a entrega ⇒ a raiz, sem pergunta de data nem aviso, com 1 ou mais secundários dela. Branch que o arquivo não prova (reftable) e uma resposta que muda
 *    (plano nos dois, registro sem branch, raiz sem plano): o `dirDoPlano` do git 1 vez, com o que resta do prazo; sem resposta, a raiz com o aviso;
 *  - o plano em 1 lugar só (raiz ou o único secundário): o dele, sem git;
 *  - nos dois: bytes iguais não pedem escolha; diferentes, 2 perguntas de data (`git log -1`, uma por checkout, sem `worktree list` nem config), o de commit mais recente, e sem data o da raiz, com o aviso;
 *  - 2 ou mais secundários com a entrega: a raiz com o aviso da lista dos checkouts; se a raiz não tem plano, `ambiguo` (nenhum plano se lê: quem chama avisa, nunca fica mudo);
 *  - raiz sem plano e registro que o arquivo não confere (reftable): o `dirDoPlano` do git, que sabe as branches; sem prazo para ele, `ambiguo` com o aviso.
 * O prazo de cada pergunta é o que resta dos 5 s do hook, contados da partida do processo (`prazoDoGit`), nunca um corte fixo; git que não responde dentro dele vale como "sem data" e a pergunta seguinte não se faz.
 * Devolve `{dirDiario, dirPlano, principal, aviso, ambiguo, ilegivel}`; `ilegivel`: o ponteiro da worktree, a pasta da entrega ou o registro do git não se leu (nunca vira "sem loop").
 * Branch de task (`wt/…`) e dist/guarda.js ausente leem da raiz da sessão, como antes. Nunca lança.
 * Limite (vai à T12): o `rev-parse --git-common-dir` (`pausado`, `raizPrincipal`) e o `for-each-ref` da leitura do config de origin/HEAD (`idPadraoDe`, em `entregaDaBranch`) são anteriores à T13, o 1º com prazo de 2 s e o 2º (`gitSeguro` de lib/config.mjs, compartilhado) sem prazo
 * nenhum: dar prazo ao 2º muda o que o config de origin/HEAD decide em todo leitor dele. Com um deles parado o Stop passa dos 5 s do hook e sai mudo, como a 2.9.0 (que o fazia também com o plano em B). Esta função não os usa e nada aqui muda o que eles decidem.
 */
async function ondeLerEscolhido(raiz, entrega, branch, inicioMs) {
  const daRaiz = join(raiz, '.harness', 'entregas', entrega);
  const velho = { dirDiario: daRaiz, dirPlano: daRaiz, principal: raiz, aviso: null, ambiguo: false, ilegivel: false };
  if (typeof branch === 'string' && branch.startsWith('wt/')) return velho;
  const dg = await carregar('guarda');
  if (!dg.ok) return velho;
  try {
    const rd = dg.mod.raizDoDiario(raiz, entrega);
    if (rd.ilegivel) return { ...velho, ilegivel: true };
    const dirDiario = join(rd.raiz, '.harness', 'entregas', entrega);
    // linha 1 da tabela do contrato: o principal carrega a entrega (a branch dele, lida do HEAD) ⇒ o plano da raiz, sem pergunta de data nem aviso, com 1 ou mais secundários dela
    const carrega = dg.mod.principalCarregaEntrega(rd.principal, entrega, raiz);
    if (carrega === 'sim') return { dirDiario, dirPlano: join(rd.principal, '.harness', 'entregas', entrega), principal: rd.principal, aviso: null, ambiguo: false, ilegivel: false };
    const pa = dg.mod.dirDoPlanoPorArquivo(rd.principal, entrega, true, raiz);
    if (pa.registroIlegivel) return { ...velho, ilegivel: true };
    const achado = { dirDiario, dirPlano: pa.dir, principal: rd.principal, aviso: null, ambiguo: false, ilegivel: false };
    // a branch do principal não se prova por arquivo (reftable): só o git diz se ele carrega a entrega, e só se pergunta onde a resposta muda (plano nos dois, algum registro sem branch, raiz sem plano)
    if (carrega === 'nao_provado' && (pa.naRaiz === 'ausente' || pa.nosDois || pa.inconferidos > 0)) {
      return await planoPeloGit(rd.principal, entrega, achado, Date.now() - inicioMs, pa.naRaiz);
    }
    // 2 ou mais secundários com a entrega: a raiz, e a lista dos checkouts no aviso; sem plano na raiz não há o que ler
    if (pa.secundarios >= 2) return { ...achado, aviso: avisoDeVarios(entrega, pa.checkouts), ambiguo: pa.naRaiz === 'ausente' };
    // o plano em 1 lugar só é achado por arquivo; sem plano na raiz e o registro sem a branch (2 ou mais, ou 1 que a sessão não prova) só o git responde
    if (pa.duvida) return await planoPeloGit(rd.principal, entrega, achado, Date.now() - inicioMs, pa.naRaiz);
    if (!pa.nosDois) return achado;
    const sec = pa.checkouts[0].caminho;
    return { ...achado, ...(await escolherPlanoPorData(rd.principal, sec, entrega, Date.now() - inicioMs)) };
  } catch (e) {
    return { ...velho, ilegivel: true, aviso: `a leitura do checkout da entrega falhou (${curto(e?.code ?? e?.name ?? 'erro', 60)})` };
  }
}

/**
 * A invariante do Stop e do relógio (GM-37 T13): com a branch da sessão de uma entrega, nunca mudos se o `plano.json` dela existe em algum checkout que não é o escolhido. A pasta escolhida (`ondeLerEscolhido`) segue a do REQ-PAR-1;
 * se ela não tem plano e outro lugar registrado (de qualquer branch, ou o checkout da sessão) tem, o resultado é `ambiguo` com o aviso de qual foi lido (nenhum), onde está o outro e o que fazer.
 * Se ela tem plano válido e sem task aberta e outro lugar da entrega tem plano com task aberta, inválido ou ilegível (`outrosPlanosQueContam` de dist/guarda.js), o plano lido segue o mesmo e o aviso diz onde está o outro, por que ele
 * conta, o que fazer e qual foi lido; `outroConta` diz ao relógio que a entrega não acabou. Com task aberta no plano lido nada muda: o Stop já fala dele.
 * A leitura é por arquivo, sem git. O aviso começa pelo que fazer e onde o plano está: o corte do texto só come o resto.
 * Limite, registro não conferido e checkout movido à mão: o plano que só está num checkout que o registro não deixa achar não aparece aqui, e o Stop de outra sessão segue mudo, como na 2.9.0.
 */
export async function ondeLerAEntrega(raiz, entrega, branch, inicioMs = Date.now()) {
  const r = await ondeLerEscolhido(raiz, entrega, branch, inicioMs);
  // a sessão de worktree de task (`wt/…`) e o resultado ilegível partem do próprio checkout da sessão, que não tem registro de worktrees (a principal que carrega a entrega responde antes de ler o registro):
  // `lugaresDaEntrega` não acha lugar nenhum e nada muda, nem a causa que o resultado ilegível já diz
  let temPlano = true;
  try {
    statSync(join(r.dirPlano, 'plano.json'));
  } catch (e) {
    if (e?.code !== 'ENOENT' && e?.code !== 'ENOTDIR') return r;
    temPlano = false;
  }
  const dg = await carregar('guarda');
  try {
    // `dist/guarda.js` ausente: `dg.mod` não existe, a chamada lança e vale o resultado de antes
    if (temPlano) return comOutrosPlanos(r, entrega, dg.mod.outrosPlanosQueContam(r.principal, entrega, raiz, r.dirPlano, r.dirDiario));
    const onde = dg.mod.lugaresDaEntrega(r.principal, entrega, raiz).lugares.filter((l) => l.plano !== 'ausente');
    if (onde.length === 0) return r;
    const lista = onde.map((l) => `${l.caminho}${l.branch === null ? '' : ` em ${l.branch}`}`).join('; ');
    const dito = `o plano da entrega ${entrega} não está na raiz principal: nenhum plano lido; abra a sessão nesse checkout ou leve o plano à raiz principal (está em ${lista})`;
    return { ...r, aviso: r.aviso === null ? dito : `${dito}; ${r.aviso}`, ambiguo: true };
  } catch {
    return r;
  }
}

/** O resultado com o aviso dos outros planos que ainda contam na frente do que já houver (data, vários checkouts), sem repetir caminho já dito; sem nenhum, `r` como veio. */
function comOutrosPlanos(r, entrega, outros) {
  if (outros.length === 0) return r;
  const lido = resolve(r.dirPlano, '..', '..', '..');
  const lista = outros.map((o) => `${o.caminho}${o.naRaiz ? ' (raiz principal)' : o.branch === null ? '' : ` em ${o.branch}`}: ${porqueConta(o)}`).join('; ');
  const dito = `há outro plano da entrega ${entrega} que ainda conta: traga as tasks dele para o plano lido ou conserte-o; se é cópia velha, tire-a ou encerre a entrega (está em ${lista}); plano lido, sem task aberta: o de ${lido}`;
  return { ...r, aviso: r.aviso === null ? dito : `${dito}; ${encurtarCaminhos(r.aviso, [lido, ...outros.map((o) => o.caminho)])}`, outroConta: true };
}

function porqueConta({ estado, abertas }) {
  if (estado !== 'aberto') return estado === 'invalido' ? 'plano inválido' : 'plano ilegível';
  const resto = abertas.length - ITENS_NO_MOTIVO;
  return `task aberta ${abertas.slice(0, ITENS_NO_MOTIVO).join(', ')}${resto > 0 ? ` e mais ${resto}` : ''}`;
}

/** `texto` com cada um dos `caminhos` (já ditos por inteiro) trocado por `…/<último nome>`. O mais longo primeiro: um checkout pode estar dentro de outro. */
function encurtarCaminhos(texto, caminhos) {
  return [...caminhos].sort((a, b) => b.length - a.length).reduce((t, c) => t.replaceAll(c, `…/${basename(c)}`), texto);
}

/** O texto de `checkoutParaLer` (lib/base-entrega.mjs) para a entrega em 2 ou mais checkouts, com a lista lida por arquivo. */
function avisoDeVarios(entrega, checkouts) {
  const lista = checkouts.map((c) => `${c.caminho}${c.branch === null ? '' : ` em ${c.branch}`}`).join('; ');
  return `a entrega ${entrega} está em ${checkouts.length} checkouts (${lista}): leio da raiz principal; deixe a branch dela em um só`;
}

/**
 * O prazo de cada uma de `perguntas` chamadas do git ao plano: o que resta dos 5 s do hook depois do que já se gastou (`gastoMs`, desde a partida do processo), do que o Stop ainda gasta (`fator` vezes o gasto) e da margem, dividido pelas perguntas.
 * Com o git lento o gasto cresce e o prazo some: abaixo do mínimo devolve 0 (a pergunta não se faz). Puro.
 */
export function prazoDoGit(gastoMs, perguntas, { hookMs = HOOK_MS, fator = FATOR_DO_RESTO_DO_STOP, margemMs = MARGEM_DO_STOP_MS } = {}) {
  const por = Math.floor((hookMs - gastoMs - Math.ceil(fator * gastoMs) - margemMs) / perguntas);
  return por < PRAZO_MIN_DO_GIT_MS ? 0 : Math.min(por, PRAZO_MAX_DO_GIT_MS);
}

/** `git <args>` num checkout, sem as variáveis que redirecionam o repositório, com prazo: `{ok, saida}`; prazo estourado, rc diferente de 0 ou git ausente ⇒ `{ok: false}`. */
function gitComPrazo(cwd, args, prazoMs) {
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0' };
  for (const k of GIT_ENV_REDIRECIONA) delete env[k];
  const r = spawnSync('git', args, { cwd, env, encoding: 'utf8', timeout: prazoMs, stdio: ['ignore', 'pipe', 'ignore'] });
  return r.error || r.status !== 0 ? { ok: false, saida: '' } : { ok: true, saida: String(r.stdout).trim() };
}

/** A data (ms) do último commit que tocou o plano no checkout: `{falhou, ms}`; sem commit (plano só no disco) `ms` é `null` e não é falha. */
function dataDoPlano(cwd, rel, prazoMs) {
  const r = gitComPrazo(cwd, ['log', '-1', '--format=%ct', '--', rel], prazoMs);
  return { falhou: !r.ok, ms: /^\d{1,12}$/.test(r.saida) ? Number(r.saida) * 1000 : null };
}

/**
 * O plano nos dois (raiz e único secundário): bytes iguais ⇒ o do secundário, sem git; diferentes ⇒ o de commit mais recente (`escolherPlanoJson` de dist/projeto.js, a regra do painel; a mesma data ou sem data ⇒ a raiz, dito no aviso).
 * Plano que existe e não abre ⇒ a raiz principal com o aviso (a mesma saída do `dirDoPlano`). A 2ª data só se pergunta se a 1ª respondeu.
 */
async function escolherPlanoPorData(principal, secundario, entrega, gastoMs) {
  const rel = join('.harness', 'entregas', entrega, 'plano.json');
  const dirDe = (c) => join(c, '.harness', 'entregas', entrega);
  let tRaiz;
  let tSec;
  let lendo = join(principal, rel);
  try { tRaiz = readFileSync(lendo, 'utf8'); lendo = join(secundario, rel); tSec = readFileSync(lendo, 'utf8'); } catch (e) {
    return { dirPlano: dirDe(principal), aviso: `plano.json ilegível em ${lendo} (${String(e?.code ?? e?.message ?? e)}): leio da raiz principal` };
  }
  if (tRaiz === tSec) return { dirPlano: dirDe(secundario), aviso: null };
  const prazo = prazoDoGit(gastoMs, 2);
  let falhou = prazo === 0;
  let dRaiz = null;
  let dSec = null;
  if (!falhou) { const a = dataDoPlano(principal, rel, prazo); falhou = a.falhou; dRaiz = a.ms; }
  if (!falhou) { const b = dataDoPlano(secundario, rel, prazo); falhou = b.falhou; dSec = b.ms; }
  const dp = await carregar('projeto');
  const escolhida = dp.ok ? dp.mod.escolherPlanoJson([{ caminho: principal, plano: true, planoCommitMs: dRaiz }, { caminho: secundario, plano: true, planoCommitMs: dSec }]) : undefined;
  if (escolhida !== undefined && dRaiz !== null && dSec !== null && dRaiz !== dSec) return { dirPlano: dirDe(escolhida.caminho), aviso: null };
  const causa = falhou ? 'a data de commit não se leu a tempo (o git está lento ou parado)' : 'tem a mesma data de commit (ou nenhuma)';
  return { dirPlano: dirDe(principal), aviso: `plano lido: o de ${principal}; o plano.json de ${secundario} difere e ${causa}` };
}

/**
 * Raiz sem plano e registro que o arquivo não confere (reftable): o `dirDoPlano` do git (lib/base-entrega.mjs) diz em que checkout está o plano; o prazo é o do que resta do hook, e o do `worktree list` volta ao padrão no fim.
 * Sem prazo, ou o git que não responde ou diz 2 ou mais checkouts: `ambiguo` com o aviso, nunca calado.
 */
async function planoPeloGit(principal, entrega, achado, gastoMs, naRaiz = 'ausente') {
  // as perguntas que o estado ainda pode fazer: com a raiz sem plano o `dirDoPlano` só lista as worktrees (1); com plano na raiz, a lista e as 2 datas e o `status` do empate (4)
  const prazo = prazoDoGit(gastoMs, naRaiz === 'ausente' ? 1 : 4);
  // sem prazo: com plano na raiz vale a raiz (como a 2.9.0), com o aviso; sem plano nela nada se lê (`ambiguo` só pesa quando o plano da pasta escolhida não existe)
  if (prazo === 0) return { ...achado, aviso: `o git está lento: não consegui ${naRaiz === 'ausente' ? 'achar o plano da entrega' : 'conferir em que checkout está o plano da entrega, leio o da raiz'} (o registro das worktrees não diz as branches)`, ambiguo: true };
  const be = await import(pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), '..', 'lib', 'base-entrega.mjs')).href);
  be.definirPrazoGit(prazo);
  try {
    const p = be.dirDoPlano(principal, entrega);
    // a raiz não tem plano (é a razão de estar aqui): "varios" (2 ou mais checkouts) e "sem_git" (o git não respondeu) são causas ditas e deixam o plano ambíguo; o resto é só "sem plano"
    const ambiguo = ['varios', 'sem_git'].includes(p.motivo);
    return { ...achado, dirPlano: p.dir, aviso: p.aviso ?? (ambiguo ? 'o git não disse em qual checkout está o plano da entrega' : null), ambiguo };
  } finally {
    be.definirPrazoGit();
  }
}

/**
 * GM-31 T5 (REQ-SES-1): o Stop de uma sessão de vaga sem posse (cópia, retomada que o hook de início ainda não confirmou, posse ou pasta de estado ilegível) avisa e
 * nada mais: não conta, não grava `loop.parar`, não bloqueia. `dist/vaga.js` só é carregado com `GABARITO_VAGA_TOKEN` (import estático derrubaria os testes que copiam
 * só parte do dist); com token e módulo ausente ou que lança, vale sem posse. Sem token, `() => true` e nada é lido.
 */
const TEXTO_SEM_POSSE = 'Loop: esta sessão é de uma vaga e está sem posse (cópia, retomada ainda não confirmada ou vaga ilegível): o Stop não conta, não grava e não bloqueia por ela.';

async function carregarPodeTrabalhar(ambiente) {
  const token = ambiente.GABARITO_VAGA_TOKEN;
  if (typeof token !== 'string' || token.trim() === '') return () => true;
  const dv = await carregar('vaga');
  if (!dv.ok) return () => false;
  return (env) => dv.mod.podeTrabalhar(env) === true; // se lançar, o `principal` avisa "o hook Stop falhou" e não grava nada
}

async function decidir(texto, ambiente, cwdProcesso, ctx, inicioMs) {
  const { entrada, aviso: erroEntrada } = lerEntrada(texto);
  if (erroEntrada) return erroEntrada;
  const podeTrabalhar = await carregarPodeTrabalhar(ambiente);
  if (!podeTrabalhar(ambiente)) return aviso(TEXTO_SEM_POSSE);

  const raiz = [ambiente.CLAUDE_PROJECT_DIR, entrada.cwd, cwdProcesso]
    .map((c) => (typeof c === 'string' && c !== '' ? raizPorFs(resolve(c)) : null))
    .find((r) => r !== null) ?? null;
  if (raiz === null) return null;
  const lida = branchDoGit(raiz);
  if (lida.parado !== undefined) return avisoGitParado(raiz, lida.parado, entrada);
  const branch = lida.branch;
  if (branch === null) return null;
  const entrega = await entregaDaBranch(raiz, branch);
  if (entrega === null) return null;

  // GM-14 T48 (emenda 43): entrega publicada (a regra única de `dist/guarda.js`, a mesma do painel e dos gravadores) não é loop: nem contador nem `loop.parar`.
  const dg = await carregar('guarda');
  if (dg.ok && dg.mod.entregaPublicada(raiz, entrega, typeof entrada.session_id === 'string' && SESSAO_RE.test(entrada.session_id) ? entrada.session_id : null)) return null;

  const onde = await ondeLerAEntrega(raiz, entrega, branch, inicioMs);
  if (onde.ilegivel) return aviso(`Loop: o checkout da entrega ${limpo(entrega)} não se leu (${onde.aviso === null ? 'o ponteiro da worktree ou o registro do git está ilegível' : curto(onde.aviso, 120)}); nada decidido`);
  const dir = onde.dirDiario;
  const arquivoPlano = join(onde.dirPlano, 'plano.json');
  let brutoPlano;
  try {
    if (statSync(arquivoPlano).size > PLANO_MAX) return aviso(`Loop: plano.json da entrega ${limpo(entrega)} grande demais; nada decidido`);
    brutoPlano = readFileSync(arquivoPlano, 'utf8');
  } catch (e) {
    if (e?.code === 'ENOENT' || e?.code === 'ENOTDIR') {
      // 2 ou mais checkouts da entrega (ou o git sem dizer onde está o plano) e a raiz sem plano: nenhum plano se lê, e o Stop diz por quê, nunca fica mudo; os silêncios de sempre (agente vivo, pausa) valem
      if (!onde.ambiguo || temTrabalhoVivo(entrada.background_tasks) || pausado(raiz)) return null;
      return aviso(`Loop: ${curto(onde.aviso, 600)}; nenhum plano lido, nada decidido`);
    }
    return aviso(`Loop: plano.json da entrega ${limpo(entrega)} ilegível (${e?.code ?? 'erro'}); nada decidido`);
  }

  const dp = await carregar('plano');
  if (!dp.ok) return dp.aviso;
  let bruto;
  try {
    bruto = JSON.parse(brutoPlano);
  } catch {
    return aviso(`Loop: plano.json da entrega ${limpo(entrega)} não é JSON válido; nada decidido`);
  }
  const v = dp.mod.validarPlano(bruto);
  if (!v.ok) return aviso(`Loop: plano.json da entrega ${limpo(entrega)} inválido: ${curto(v.erro)}; nada decidido`);
  const plano = v.plano;
  ctx.avisoDoPlano = onde.aviso; // o que o `dirDoPlano` disse (plano escolhido, 2 ou mais checkouts): sai junto da decisão, qualquer que ela seja

  if (temTrabalhoVivo(entrada.background_tasks)) return null;
  if (pausado(raiz)) return null;

  const sessaoAtual = typeof entrada.session_id === 'string' && SESSAO_RE.test(entrada.session_id) ? entrada.session_id : null;
  const s = await situacaoDoStop({ raiz, entrega, dir, plano, sessaoAtual, raizDasOutras: onde.principal }, ctx, { marcarTurno: true });
  // O aprendizado pendente é cobrado pelo Stop antes de qualquer outra saída que a situação já calculou (`aprender` só vem depois das saídas que a precedem).
  if (s.aprender !== undefined) return avisoAprendizado(raiz, entrega, s.aprender, s.dst.mod.stopPodeBloquear);
  if (s.fim) {
    if (s.parar === true) return avisoParar(raiz, sessaoAtual, entrega, s.acao, s.ord.ok ? s.ord.eventos : [], s.TIPOS_DE_PROGRESSO, Date.now());
    return s.saida;
  }
  return contarDoStop(s, { raiz, entrega, dir, entrada });
}

/**
 * GM-34 T5 (REQ-REL-1): a ação que o Stop considera e se ela está calada, SEM efeito colateral: a MESMA conta que o `decidir` fazia (contexto, pouso, donas, espera da entrega, núcleo com a contenda, limite do contexto, base alta, fila, dúvida aberta),
 * extraída para o relógio a importar em vez de recopiar. `p`: `{raiz, entrega, dir, plano, sessaoAtual}`. `opcoes.marcarTurno`: só o Stop o liga (soma 1 turno à fila, no ponto de sempre); sem ele nada se grava.
 * Devolve `{fim: true, saida, acao, calada}` (o Stop diz `saida` e termina; `acao` é a ação já calculada ou `null`; `calada`: o Stop não a cobra) ou `{fim: false, ..., calada}` com o que falta para o contador do Stop.
 * `calada` nunca vale para o que o Stop cobra ou diz por outro caminho (`aprender`, a `parar` do núcleo, `concluir`, `diario_invalido`) nem para a parada do núcleo com task só de outra dona viva; a dúvida aberta do dono cala `despachar` e `integrar`.
 * A EXCEÇÃO é a `parar contexto_base_alto` (a base alta já no limite): o Stop só a diz e o agente não a resolve, então ela sai calada (linha 8 do desenho do relógio), com ou sem `loop.parar` antes dela.
 * Depois do `loop.parar`, a `aprender` ou a `parar` do núcleo que um item novo da fila troca por `resolver` leva a cobrança junto: a saída nunca é calada.
 * `aprender` (as pendências abertas) vem junto de qualquer devolução calculada depois delas: é o que o Stop cobra, antes do resto. Nada aqui grava `loop.parar`, contador, aviso ou turno: `avisoParar` e `avisoAprendizado` (que gravam) ficam com o `decidir`.
 */
export async function situacaoDoStop(p, ctx = {}, opcoes = {}) {
  const { raiz, entrega, dir, plano, sessaoAtual } = p;
  const raizDasOutras = p.raizDasOutras ?? raiz; // GM-37 T13: o diário das OUTRAS entregas (a contenda `serial_com`) é o da raiz principal, como no `proxima`; sem o dado, a da sessão
  let aprendizado; // as pendências abertas, quando há (a partir daí toda devolução as leva)
  let dst; // dist/stop.js, para o `decidir` falar o aprendizado
  let cobrar = false; // a ação do núcleo que o Stop cobra foi trocada por item novo da fila (depois do `loop.parar`): daí em diante nenhuma saída é calada
  const sai = (saida, acao = null, calada = true) => ({ fim: true, saida, acao, calada: calada && !cobrar, ...(aprendizado === undefined ? {} : { aprender: aprendizado, dst }) });
  const dl = await carregar('loop');
  if (!dl.ok) return sai(dl.aviso);
  const dd = await carregar('diario');
  if (!dd.ok) return sai(dd.aviso);
  const dstCarga = await carregar('stop');
  if (!dstCarga.ok) return sai(dstCarga.aviso);
  dst = dstCarga;
  const dfila = await carregar('fila');
  if (!dfila.ok) return sai(dfila.aviso);
  const dpc = await carregar('painel');
  // Fonte única dos tipos (loop.ts). Lista ausente ou vazia nunca vira "0 progresso": sem ela não há como contar, então só avisa.
  const listaOk = (l) => Array.isArray(l) && l.length > 0 && l.every((t) => typeof t === 'string');
  if (!listaOk(dl.mod.TIPOS_DE_TASK) || !listaOk(dl.mod.TIPOS_DE_PROGRESSO) || typeof dl.mod.linhasDeProgresso !== 'function') {
    return sai(aviso('Loop: dist/loop.js sem TIPOS_DE_PROGRESSO ou linhasDeProgresso; nada decidido; rode node gates/scripts/build.mjs'));
  }
  const TIPOS_DE_TASK = dl.mod.TIPOS_DE_TASK;
  const TIPOS_DE_PROGRESSO = dl.mod.TIPOS_DE_PROGRESSO;

  const lido = lerDiario(dir);
  if (lido.erro) return sai(aviso(`Loop: diário da entrega ${limpo(entrega)} ilegível: ${lido.erro}; nada decidido`));
  const { eventos } = lido;

  const ord = dl.mod.ordenar(eventos);
  // GM-14 FIEL-14 (f), emenda 29: a MESMA `pousoPendente` do `loop.mjs proxima` (dist/pouso-pendente.js, sem 2ª definição) e o MESMO fato de
  // onboarding (`temOnboarding`, config local). Sem onboarding nunca é pendente: o Stop segue como na 2.0.
  const dpp = await carregar('pouso-pendente');
  if (!dpp.ok) return sai(dpp.aviso);
  // GM-14 T53 (emendas 52 e 53, I1): com o mod medindo ESTA sessão só a leitura dela (`.harness/contexto/<sessao>.json`, fonte `mod`, `em` <= 120 s) decide; nenhuma outra
  // sessão libera ou prende esta. A regra é a mesma `pousoPendente` (nenhuma 2ª definição). Arquivo ausente/ilegível ⇒ sem leitura ⇒ a regra sem mod.
  // GM-15 T16 (HIG-1): o mesmo `lerX` do mod e do `pouso.mjs` (decimal em (0, 100], inválido ⇒ 50); dist/pouso.js ausente ⇒ X padrão, sem lançar.
  const dpx = await carregar('pouso');
  const xTeto = dpx.ok && typeof dpx.mod.lerX === 'function' ? dpx.mod.lerX(process.env.GABARITO_POUSO_X).x : X_PADRAO;
  const onboarding = temOnboarding(raiz);
  const armado = await sinalArmado(raiz, sessaoAtual, Date.now());
  let medicao;
  let pendente = false;
  let adiado = false; // GM-31 T9: o dono adiou o pedido de /clear ("agora não"): o `proxima` diz `esperar pouso_adiado`, e o Stop também
  let soAceito = false; // GM-23 T2: pendente só porque o `pousar` foi aceito sem mod (nenhum pedido de /clear medido, D-P13)
  // GM-26 T8 (REQ-TOK-1, REQ-POU-1): o contexto da sessão vem da MESMA leitura do `loop.mjs` (`contextoDaSessao`: limite em tokens, base, conversa suja, base alta); o Stop não lê o arquivo cru.
  // Import ou leitura que falha NUNCA vira estado neutro calado (o `carregar` faz o mesmo com dist/*): o Stop avisa a causa e não pede despacho (sem o contexto não se sabe se está no teto).
  let ctxSessao;
  let loopMjs;
  let marcarTurno;
  try {
    loopMjs = await import(pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), 'loop.mjs')).href);
    ({ marcarTurno } = await import(pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), 'loop-fila.mjs')).href));
    ctxSessao = loopMjs.contextoDaSessao(raiz, sessaoAtual, eventos, Date.now(), xTeto);
  } catch (e) {
    return sai(aviso(`Loop: scripts/loop.mjs ausente ou inválido (${curto(e?.code ?? e?.name ?? 'erro', 60)}); o contexto da conversa não foi conferido e nada foi decidido`));
  }
  // GM-27 T9 (REQ-DNO-1, REQ-DNO-2): a situação da dona de cada task em voo, pela MESMA função do `proxima` (`situacoesDasDonas`, de `loop-dono.mjs`), com UM `ps` (limite de 1,5 s) para todas as donas.
  // Import ou leitura que falha nunca vira "sem dona" calado: o Stop diz a causa e não decide.
  let dona;
  try {
    const loopDono = await import(pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), 'loop-dono.mjs')).href);
    dona = loopDono.situacoesDasDonas({ plano, eventos, sessao: sessaoAtual ?? undefined, env: process.env });
  } catch (e) {
    return sai(aviso(`Loop: a dona das tasks em voo não pôde ser lida (${curto(e?.code ?? e?.name ?? 'erro', 60)}); nada decidido`));
  }
  if (typeof dl.mod.soAlheia !== 'function') return sai(aviso('Loop: dist/loop.js sem soAlheia; nada decidido; rode node gates/scripts/build.mjs'));
  if (typeof dl.mod.esperasVigentes !== 'function') return sai(aviso('Loop: dist/loop.js sem esperasVigentes; nada decidido; rode node gates/scripts/build.mjs'));
  const agoraISO = new Date().toISOString();
  // GM-37 T13: a contenda `serial_com` lê o diário das OUTRAS entregas na raiz principal (o do `proxima`), nos 3 lugares que a usam (o aviso de task alheia, a ação do núcleo e a do núcleo no limite do contexto): UMA leitura, para a raiz não divergir entre eles
  const leituraDasOutras = () => loopMjs.leiturasOutras(raizDasOutras, plano);
  // GM-32 T17 (REQ-ESP-1): espera declarada VIGENTE da ENTREGA (a sem `task`; a regra única `esperasVigentes` do núcleo, a mesma do `proxima`): o Stop não bloqueia nem conta. A espera de uma task não entra aqui:
  // ela cobre só a task dela, no núcleo (`esperar espera_declarada`), e o resto do plano segue cobrado. Leitura que lança não cala o Stop: segue como sempre.
  let esperaDaEntrega = false;
  try { esperaDaEntrega = dl.mod.esperasVigentes(eventos, agoraISO).some((e) => e.task === undefined); } catch { esperaDaEntrega = false; }
  // UMA regra: só há task em voo de outra dona viva e nenhuma é desta sessão (uma sessão auxiliar, como um `claude -p` aberto no clone da dona): o Stop só avisa, ANTES de `marcarTurno`
  // (que soma 1 turno ao estado da fila e suspenderia as tasks novas da dona), sem contar `sem_progresso` e sem gravar nada. Sem nada em voo, ou com task desta sessão, segue como sempre.
  if (dl.mod.soAlheia(plano, eventos, dona.donos) === true) {
    // GM-34 T5: o Stop só avisa (a saída é a de sempre), mas a ação é a do núcleo, e só a PARADA dele (`ci_vermelho`, `teto_tokens`...) não é calada: a sessão dona tem a ação dela, a parada é de quem sobra.
    let a = null;
    try { a = dl.mod.proximaAcao(plano, eventos, { slots: 1, percent: null, x: X_PADRAO, pausado: false, vivos: 0, tokens: null, tetoTokens: null, podePousar: false, pousoPendente: false, donos: dona.donos, agora: agoraISO }); } catch { a = null; }
    return sai(avisoSoAlheia(entrega, dona, plano, eventos, { dl, dpc, leituraDasOutras, agoraISO }), a, a?.tipo !== 'parar');
  }
  // GM-31 T9 (REQ-FIL-1): todo Stop com o loop de pé soma 1 turno ao estado da fila, também quando só avisa; é o que faz a suspensão das tasks novas disparar em produção. Nunca derruba o hook.
  if (opcoes.marcarTurno === true) marcarTurno(raizPrincipal(raiz), entrega);
  try {
    medicao = { x: xTeto, agoraMs: Date.now(), sessaoAtual, leituras: ctxSessao.leituras };
    // GM-15 T35 (r.12, r.9): a regra única `pedidoDeClear` (dist/pouso.js): sem leitura própria não há pedido de /clear (D-P13); o adiado segue pendente.
    const clear = dpx.ok && typeof dpx.mod.pedidoDeClear === 'function' ? dpx.mod.pedidoDeClear(eventos, onboarding, medicao) : null;
    pendente = clear?.pendente === true;
    adiado = clear?.adiado === true;
    // GM-23 T2 (REQ-POU-2, S2/N1, nota A): o `pousar` aceito sem mod também é pendente (a MESMA `pousoAceitoSemMod` do `loop.mjs proxima`). Com ele e 0 vivos o Stop vê
    // `parar sem_pouso` (`podePousar: false`): o ramo de `pendente` abaixo o trata como espera do /clear, sem `block` e sem gravar `loop.parar`.
    if (typeof dpp.mod.pousoAceitoSemMod === 'function' && dpp.mod.pousoAceitoSemMod(eventos, onboarding, medicao) === true) { pendente = true; soAceito = true; }
  } catch { pendente = false; adiado = false; soAceito = false; }
  // O pouso pendente como o `proxima` o passa ao núcleo (`pendente`, `adiado` ou aceito sem o mod), antes de a base alta o desfazer abaixo.
  const pousoPendenteDoProxima = pendente || adiado || soAceito;
  // Base alta em `parar` com base >= limite (a MESMA `baseNoLimite` do `proxima` e do `iniciar`): o pouso não resolve a base, e o já gravado da conversa anterior (a leitura segue no limite) não esconde integrar, correção nem revisão (spec:142).
  if (ctxSessao.baseAlta?.situacao === 'parar' && loopMjs.baseNoLimite(ctxSessao.baseAlta)) { pendente = false; soAceito = false; }
  // `percent` é nulo sem leitura própria fresca (120 s), medindo (`aguardando`) e base sem veredito: desconhecido não é teto (a mesma regra do `proxima`).
  const noTeto = ctxSessao.percent !== null && ctxSessao.percent >= ctxSessao.x;
  // "Aguardando o pouso do mod" só é verdade com o mod medindo AGORA (leitura fresca: a mesma situação da regra única), com veredito (há fronteira) e sem o mod já
  // ter desistido (`sem_pouso`): fora disso o dono é quem limpa, e a instrução "digite /clear" é a certa.
  let modAtivo = false;
  try {
    const dpo = await carregar('pouso');
    modAtivo = medicao !== undefined && dpo.ok && dpp.mod.leituraPropria(medicao) !== null
      && dpo.mod.pousoDaFronteira(eventos) === true && dpo.mod.jaParou(eventos) !== true;
  } catch { modAtivo = false; }
  let acao;
  let falhaAcao = null;
  // O Stop despacha 1 item por vez (a regra de sempre do Stop): 1 slot, 0 vivos.
  const sinaisStop = { slots: 1, percent: null, x: X_PADRAO, pausado: false, vivos: 0, tokens: null, tetoTokens: null, podePousar: false, pousoPendente: pendente, donos: dona.donos, agora: agoraISO };
  try {
    acao = dl.mod.proximaAcao(plano, eventos, sinaisStop);
  } catch (e) {
    falhaAcao = aviso(`Loop: proximaAcao falhou (${curto(e?.name ?? 'erro', 60)}); nada decidido`);
  }
  // GM-23 T9 (emenda 9, REQ-PLN-2) + review final r1 MAJOR-1: a MESMA contenda `serial_com` do `loop.mjs proxima` e do painel (`acaoDespachavel`, dist/painel.js):
  // calcula sem corte, tira a segurada e só então corta ao slot. Task segurada por outra entrega não é despachável: `esperar contenda_externa` não dá `block` e não conta `sem_progresso`.
  if (acao?.tipo === 'despachar') {
    if (dpc.ok) {
      // A leitura é a do `proxima` (`leiturasOutras` do loop.mjs, `lerDiarioEstrito`): hash quebrado ⇒ ilegível ⇒ segura (falha fechada).
      try {
        acao = dpc.mod.acaoDespachavel(plano, eventos, sinaisStop, leituraDasOutras(), []);
      } catch { /* falha aberta deliberada do Stop: erro interno não bloqueia a sessão; a ação de sempre */ }
    }
  }
  // Diário que a `proximaAcao` recusa: aviso de sempre, sem pendência (calculada sobre ele, o CLI do aprendizado não a fecharia).
  if (acao?.tipo === 'parar' && acao.motivo === 'diario_invalido') return sai(saidaParaAcao(acao, entrega), acao, false);

  // GM-31 T9 (REQ-FIL-1, REQ-TOK-1): no limite de contexto o Stop pede a ação que o núcleo dá com o `percent` real, e não a de `percent: null`: a MESMA ordem do `proxima`
  // (núcleo com a contenda, o pouso que o dono adiou ou aceitou sem mod, `acaoDoContexto`). Fora do limite a ação é a de sempre. Nenhuma regra é copiada: `acaoDoContexto` e `baseNoLimite` são as do `loop.mjs`.
  const nucleoCom = (sinais) => {
    const a = dl.mod.proximaAcao(plano, eventos, sinais);
    if (a?.tipo !== 'despachar' || !dpc.ok) return a;
    try { return dpc.mod.acaoDespachavel(plano, eventos, sinais, leituraDasOutras(), []); } catch { return a; } // a mesma falha aberta deliberada do Stop
  };
  let falhaLimite = null;
  const acaoComPercentReal = () => {
    if (falhaAcao !== null) return acao;
    try {
      const reais = { ...sinaisStop, percent: ctxSessao.percent, x: ctxSessao.x, podePousar: true, pousoPendente: pousoPendenteDoProxima };
      const nucleo = nucleoCom(reais);
      const doPouso = (adiado || soAceito) && nucleo.tipo === 'pousar' ? { tipo: 'esperar', motivo: adiado ? 'pouso_adiado' : 'pouso_pendente' } : nucleo;
      const semTeto = () => nucleoCom({ ...sinaisStop, percent: null, pousoPendente: false });
      const baseParada = ctxSessao.baseAlta?.situacao === 'parar' && loopMjs.baseNoLimite(ctxSessao.baseAlta);
      return loopMjs.acaoDoContexto(baseParada ? nucleo : doPouso, ctxSessao, semTeto);
    } catch (e) {
      // A conta no limite que lança nunca vira, calada, a ação de `percent: null` (a divergência que esta task fecha): o Stop diz a causa e não decide.
      falhaLimite = aviso(`Loop: a conta no limite de contexto falhou (${curto(e?.name ?? 'erro', 60)}); nada decidido`);
      return acao;
    }
  };
  const acaoNoLimite = noTeto ? acaoComPercentReal() : null;
  if (acaoNoLimite !== null) acao = acaoNoLimite;

  ctx.p = {
    raiz, entrega, sessao: sessaoAtual, acao, pendente, noTeto, onboarding, armado, x: ctxSessao.x,
    percent: percentePropria(dpp, medicao), pousou: pousouNaFronteira(eventos, sessaoAtual), falouLoop: false,
  };
  // GM-31 T9 (REQ-FIL-1): a fila do orquestrador é a MESMA conta do `proxima` (`filaDaRaiz` do `loop.mjs`: item, suspensão e turno), lida sem anotar nada (quem anota é o `proxima`).
  // Falha aqui nunca vira "fila vazia" calada: o Stop diz a causa e não decide.
  let fila;
  try {
    const c = { raiz: raizPrincipal(raiz), entrega, dirEntrega: dir, sessaoDoContexto: sessaoAtual };
    fila = loopMjs.filaDaRaiz({ c, plano, eventos, cfgLote: loopMjs.configDoLote(lerConfigOrigin(raiz)), vivos: 0 });
  } catch (e) {
    return sai(aviso(`Loop: a fila do orquestrador falhou (${curto(e?.name ?? 'erro', 60)}); nada decidido`));
  }
  const doOrquestrador = (i) => i?.tipo !== 'mensagem' && (i?.responsavel === 'orquestrador' || i?.responsavel === 'sombra');
  // A parada do núcleo (e o aprendizado, que o relógio vê pela ação do núcleo) nunca some no silêncio de "já dita" depois do `loop.parar`. A `parar contexto_base_alto` não é dessas: o agente não a resolve, ela sai calada.
  const baseAltaParada = (a) => a?.tipo === 'parar' && a.motivo === 'contexto_base_alto';
  const naoCala = (a) => (a?.tipo === 'parar' && !baseAltaParada(a)) || a?.tipo === 'aprender';
  let posParar = false;
  let itensDepoisDoParar = [];
  // O `ctx.p` do Stop com aprendizado pendente é o de ANTES das contas abaixo (o Stop encerra no aprendizado): o que elas marcam vai para um objeto à parte.
  let cp = ctx.p;
  // Pendência à parte: `parar` por ci_vermelho/teto_rodadas/nao_conseguiu vence o `aprender`, e o `loop.parar` do mod abre pendência `parar`.
  if (ord.ok) {
    const dpend = await carregar('pendencias');
    if (!dpend.ok) return sai(dpend.aviso);
    let abertas;
    try {
      abertas = dpend.mod.pendenciasAprendizado(plano, eventos);
    } catch (e) {
      return sai(aviso(`Loop: pendenciasAprendizado falhou (${curto(e?.name ?? 'erro', 60)}); nada decidido`));
    }
    // O Stop cobra o aprendizado (fala por outro caminho: `avisoAprendizado`), então NÃO é ação calada; a conta segue adiante com a ação do núcleo (que já é a `aprender` com pendência não-`dono`, a `parar` que a vence
    // e a ação normal com só `dono` aberto, loop.ts passo 4c) e as caladas de sempre, para o relógio, sem repetir a regra aqui.
    if (Array.isArray(abertas) && abertas.length > 0) { aprendizado = abertas; cp = {}; }
  }
  // O que segue só calcula a ação para o relógio quando o Stop já cobra o aprendizado: o que ali lançar não derruba o hook, que encerra no aprendizado como sempre (o corpo não é reindentado, para o diff da extração ficar legível).
  const resto = async () => {
  if (ord.ok) {
    const iParar = ord.eventos.map((e) => e.tipo).lastIndexOf('loop.parar');
    if (iParar >= 0 && !ord.eventos.slice(iParar + 1).some((e) => TIPOS_DE_TASK.includes(e.tipo))) {
      // GM-15 T39 r1 (MAJOR-1): `loop.parar {teto_rodadas, task}` (ponte do mod que falhou, mod antigo) NÃO silencia o Stop quando a Sombra decide o teto dessa task: a pergunta à Sombra é ação permitida.
      const dp = ord.eventos[iParar]?.dados;
      const sombraDevia = acao.tipo === 'parar' && acao.motivo === 'teto_rodadas' && typeof acao.task === 'string'
        && dp?.motivo === 'teto_rodadas' && dp?.task === acao.task && sombraDecideTeto(dl.mod, plano, ord.eventos, acao.task, raiz);
      // GM-31 T9: item do orquestrador ou da Sombra aberto DEPOIS do `parar` também fala (a fila abriu depois de a parada ser dita).
      // "Depois" é a ordem do diário (`ordenar`), nunca o relógio: o `id` do item é o do evento que o abriu.
      const abertosDepois = new Set(ord.eventos.slice(iParar + 1).map((e) => `${e.sessao}:${e.seq}`));
      itensDepoisDoParar = fila.itens.filter((i) => doOrquestrador(i) && abertosDepois.has(i.id));
      if (!sombraDevia && itensDepoisDoParar.length === 0) return sai(null, acao, !naoCala(acao));
      posParar = !sombraDevia; // só o item novo fala: a ação anterior à parada (integrar, despachar) não volta
    }
  }
  if (falhaAcao !== null) return sai(falhaAcao);
  if (falhaLimite !== null) return sai(falhaLimite);
  // GM-31 T9: a fila entra pela MESMA `comFila` do `proxima`, depois do núcleo e do contexto: o que vence a fila segue, o resto vira `resolver` com os itens e o despacho em `junto`.
  // GM-32 T17 (backlog M2, equivalente): `fila.suspender` só tira o implementador do `junto` despachar, e nem o texto nem a chave do Stop dizem esse `junto` (stop-fila.test.mjs `stop-ignora-o-despacho-de-junto`).
  acao = dfila.mod.comFila(acao, fila.itens, fila.suspender);
  if (posParar) {
    // Depois do `loop.parar` só o item aberto depois dele fala: a ação de antes da parada (integrar, despachar) não volta. O pouso que o `proxima` dá (e a espera) segue calado: o item volta depois dele.
    const novos = itensDepoisDoParar.filter((i) => !i.aguardando);
    if (novos.length === 0 || acao.tipo === 'pousar' || acao.tipo === 'esperar') return sai(null, acao, !naoCala(acao));
    cobrar = naoCala(acao); // o item novo troca a ação; a parada ou o aprendizado do núcleo que ela cobria segue cobrado
    acao = { tipo: 'resolver', itens: novos, junto: null };
  }
  cp.acao = acao;
  if (acao.tipo === 'concluir') return sai(avisoLiberacoes(eventos, entrega), acao, false);
  // Pouso pendente: nada novo começa e o Stop não conta "sem progresso" (a conversa precisa de /clear, não de despacho).
  if (pendente && (acao.tipo === 'despachar' || acao.tipo === 'integrar' || acao.tipo === 'pousar' || (acao.tipo === 'parar' && acao.motivo === 'sem_pouso'))) {
    // com o mod ativo quem limpa é ele (T53): o Stop nunca pede despacho e não manda o dono digitar /clear
    // aprendizado 185 (REQ-POU-4): sem o wakeup armado nunca se pede /clear; manda ligar o loop primeiro
    // GM-23 T2 (D-P13): pouso só aceito sem mod não é pedido de /clear medido; o Stop espera (sem block, sem loop.parar) e não manda o dono limpar; antes, sem o wakeup armado, manda ligar o loop
    if (!modAtivo && !armado) {
      cp.falouLoop = true;
      return sai(aviso(`Loop da entrega ${limpo(entrega)}: pouso pendente; ligar o loop automático (um /loop sem intervalo, com a tarefa de seguir o loop da entrega) antes de limpar a conversa, porque sem ele nada retoma depois (nada novo é despachado antes)`), acao);
    }
    if (soAceito) return sai(aviso(`Loop da entrega ${limpo(entrega)}: pouso pendente sem o mod; aguardando a conversa ser limpa para retomar (nada novo é despachado antes)`), acao);
    return sai(aviso(modAtivo
      ? `Loop da entrega ${limpo(entrega)}: aguardando o pouso do mod (a conversa precisa ser limpa e medida; nada novo é despachado antes)`
      : `Loop da entrega ${limpo(entrega)}: pouso pendente; digite /clear para retomar em conversa limpa (nada novo é despachado antes). ${COMO_LIGAR_O_MOD}`), acao);
  }
  const avisoBaseAlta = async () => {
    const dlc = await carregar('limite-contexto');
    const motivo = dlc.ok && ctxSessao.config !== null ? dlc.mod.textoBaseAlta(ctxSessao.baseAlta, ctxSessao.config) : 'a base da conversa é alta demais para o limite';
    return aviso(`Loop da entrega ${limpo(entrega)}: parado por base alta, nenhuma task nova começa (revisão, correção e integração seguem): ${motivo}`);
  };
  // No limite o `acaoDoContexto` já deu a parada por base alta (a ação do `proxima`): o Stop só a diz, depois da fila (o item da Sombra vem antes do aviso, mais acima).
  // Sai calada (GM-34 T5, linha 8 do desenho do relógio): nada que o agente faça resolve a base, e o aviso é o mesmo da base alta que ainda não chegou ao limite (abaixo), que já sai calada.
  if (baseAltaParada(acao)) return sai(await avisoBaseAlta(), acao, true);
  // GM-26 T8 (REQ-POU-1): base alta em `parar` (a conversa seguinte repetiu a base alta, sem task entre elas): só task nova espera; revisor e correção seguem (a regra de papéis do `proxima`).
  // Sem eles, o Stop avisa (nunca `block`: não há o que o agente faça agora) com o texto ÚNICO `textoBaseAlta`, o mesmo do `proxima` e do `iniciar`.
  if (acao.tipo === 'despachar' && ctxSessao.baseAlta?.situacao === 'parar') {
    const itens = loopMjs.itensComBaseAlta(acao.itens); // a MESMA regra do `proxima` (loop.mjs, uma função só)
    // Base < limite com a leitura no limite: o `proxima` diz `pousar` (a conversa nova nasce abaixo do limite), então o Stop segue para o aviso do teto, não para a parada (`loopMjs.baseNoLimite`, a mesma regra).
    const pousaEmVezDeParar = itens.length === 0 && noTeto && !loopMjs.baseNoLimite(ctxSessao.baseAlta);
    if (itens.length === 0 && !pousaEmVezDeParar) return sai(await avisoBaseAlta(), acao);
    if (!pousaEmVezDeParar) { acao = { ...acao, itens }; cp.acao = acao; }
  }
  // GM-26 T8 (REQ-POU-1): conversa suja (sem base medida) no limite e sem `conversa.decidida`: o mod só pousa depois do registro, então "aguardando o pouso do mod" seria falso. O comando é o do `pousar`.
  // O revisor que fecha a fronteira segue sendo pedido (cai no `block` de sempre).
  if (ctxSessao.exigeDecidida) {
    const semRevisor = acao.tipo === 'pousar' || (acao.tipo === 'despachar' && !acao.itens.some((i) => i?.papel === 'revisor'));
    if (noTeto && semRevisor) {
      return sai(aviso(`Loop da entrega ${limpo(entrega)}: contexto no teto numa conversa suja (sem base medida): antes do pouso, registre o que ela decidiu e ainda não está em arquivo: \`loop.mjs decidido --texto <o que a conversa decidiu>\` (ou \`loop.mjs decidido --nada\`, se não há o que guardar); só depois a conversa é limpa (nada novo é despachado antes)`), acao);
    }
  }
  // T53 (52 b): no teto de contexto o Stop também não pede despacho novo (revisor segue valendo: ele fecha a fronteira que o pouso espera)
  // Base alta em `parar` com base >= limite: o pouso não resolve, então a correção que já corre segue (a regra do `iniciar` e do `proxima`, `baseNoLimite`).
  const baseAltaSegue = ctxSessao.baseAlta?.situacao === 'parar' && loopMjs.baseNoLimite(ctxSessao.baseAlta);
  if (noTeto && !baseAltaSegue && (acao.tipo === 'pousar' || (acao.tipo === 'despachar' && !acao.itens.some((i) => i?.papel === 'revisor')))) {
    return sai(aviso(`Loop da entrega ${limpo(entrega)}: contexto no teto, aguardando o pouso do mod (nada novo é despachado antes)`), acao);
  }
  // GM-15 T39 (MAJOR-1 do review final) + GM-31 T9: a task no teto que a SOMBRA decide (`sombra.libera_teto` ligado em origin e sem freio) não é parada do dono: ela vem como item `teto` da fila
  // (`resolver`), com o comando `sombra.mjs perguntar --task <T> --libera-teto`, sem "parou" e sem /liberar. Freio ou flag desligada ⇒ item do dono, e a parada de sempre (abaixo).
  if (acao.tipo === 'parar') return { ...sai(null, acao, false), parar: true, ord, TIPOS_DE_PROGRESSO }; // quem fala (e grava o aviso da trava) é o `decidir`
  // `esperar` (espera de task, pouso adiado, contenda `serial_com`...) é a ação que o Stop cala; o resto (`aprender`, `pousar`, `retomar`...) ele diz por outro caminho.
  if (!['despachar', 'integrar', 'resolver', 'assumir', 'continuar'].includes(acao.tipo)) return sai(saidaParaAcao(acao, entrega), acao, acao.tipo === 'esperar');
  // GM-32 T17 (REQ-ESP-1): é a espera da entrega que cala o que bloqueia e conta; o `esperar` do núcleo já passa mudo por `saidaParaAcao` (acima).
  if (esperaDaEntrega) return sai(null, acao);

  // `continuar` cita a pasta que existe (nova ou antiga), lida por arquivo; sem worktree ou com leitura que falha, o ponteiro do núcleo (só o `continuar` usa o resultado)
  const onde = ondeEstaATask(principalPorArquivo(raiz), entrega, acao.task);
  const saida = saidaParaAcao(acao, entrega, onde);
  if (saida === null) return sai(null, acao);

  // REQ-STP-3 (#45): com pouso pendente ou contexto no teto o Stop não pede a Sombra (o mod nega o `Agent`); aviso, sem contador (a conversa precisa de /clear, não de despacho).
  const semProgressoSoAviso = (d) => d.tipo === 'aviso' && (d.motivo === 'pouso_pendente' || d.motivo === 'no_teto');
  const decisaoDoPouso = dst.mod.stopPodeBloquear(acao, { pendente, noTeto: noTeto && !baseAltaSegue });
  if (semProgressoSoAviso(decisaoDoPouso)) {
    return sai(aviso(decisaoDoPouso.motivo === 'pouso_pendente'
      ? `Loop da entrega ${limpo(entrega)}: pouso pendente; a fila do orquestrador e da Sombra fica para depois do /clear (nada novo é despachado antes)`
      : `Loop da entrega ${limpo(entrega)}: contexto no teto, aguardando o pouso do mod; a fila do orquestrador e da Sombra fica para depois (nada novo é despachado antes)`), acao);
  }
  // REQ-STP-2 (S1) + GM-34 T5: a dúvida do dono aberta SEM task cala `despachar` e `integrar` (a decisão do contador, `duvida_aberta`); `resolver`, `aprender`, `parar`, `assumir` e `continuar` seguem cobrados.
  const duvida = await duvidaAberta(ord.ok ? ord.eventos : eventos, fila.itens);
  return { fim: false, dl, dd, dst, eventos, ord, acao, saida, fila, pendente, noTeto, baseAltaSegue, duvida, calada: dst.mod.stopPodeBloquear(acao, { duvidaAberta: duvida }).motivo === 'duvida_aberta', ...(aprendizado === undefined ? {} : { aprender: aprendizado }) };
  };
  if (aprendizado === undefined) return resto();
  try { return await resto(); } catch { return sai(null, acao, false); }
}

/**
 * O contador do Stop (REQ-STP-2): 1 `block` por (ação, nº de eventos de progresso); depois, aviso. Só o `decidir` chama, com o que a `situacaoDoStop` deixou para ele; é aqui que se grava (contador, `loop.parar` do `sem_progresso`).
 */
async function contarDoStop(s, { raiz, entrega, dir, entrada }) {
  const { dl, dd, dst, eventos, ord, acao, saida, fila } = s;

  // Há ação: o `block` só vale se houver contador que o termine.
  const caminho = join(raiz, '.harness', 'stop-contador.json');
  const linhas = dl.mod.linhasDeProgresso(eventos); // campo `linhas` do contador = o progresso do `loop.mjs` e do mod (TIPOS_DE_PROGRESSO mais o que a fila move)
  const marcador = lerMarcador(join(raiz, '.harness', 'pouso-pendente.json'), entrega, linhas);
  if (marcador.valido) {
    tentarApagar(caminho); // contador recomeça: o pouso é progresso
    return aviso('Loop: pouso pendente; se a sessão não retomar, digite uma mensagem');
  }
  const { anterior, causa: causaContador } = lerContador(caminho, entrega);
  const causa = [marcador.causa, causaContador].filter((c) => c !== null).join('; ') || null;
  // GM-27 T9 r1 (REQ-DNO-2): `continuar` (a dona é esta sessão, a task segue na worktree sem evento até concluir) leva 1 `block` e depois aviso, mas nunca conta para `loop.parar`:
  // parar por `sem_progresso` quem está trabalhando seria parada falsa. O `assumir` segue contando (a saída de quando o assumir recusa).
  const contaParaParar = acao.tipo !== 'continuar';
  const stops = anterior !== null && anterior.linhas === linhas ? anterior.stops + (contaParaParar ? 1 : 0) : 0;
  // REQ-STP-2 (S1): 1 `block` por (ação, nº de eventos de progresso); depois, aviso. Dúvida aberta: aviso. O contador anda nos dois caminhos.
  const mesmaContagem = anterior !== null && anterior.linhas === linhas;
  const decisao = dst.mod.stopPodeBloquear(acao, {
    duvidaAberta: s.duvida,
    anterior: mesmaContagem ? { acao: anterior.acao } : null,
  });

  if (stops >= LIMITE_SEM_PROGRESSO) {
    const sessao = typeof entrada.session_id === 'string' && SESSAO_RE.test(entrada.session_id) ? entrada.session_id : SESSAO_DO_HOOK;
    let res;
    try {
      res = dd.mod.append(dir, sessao, {
        ts: new Date().toISOString(),
        autor: git(raiz, ['config', 'user.email']) ?? 'desconhecido',
        sessao,
        agente: 'orquestrador',
        tipo: 'loop.parar',
        dados: { motivo: 'sem_progresso', stops },
      });
    } catch (e) {
      res = { ok: false, erro: curto(e?.name ?? 'erro', 60) };
    }
    if (res.ok && res.gravado === 'evento') {
      return aviso(`Loop da entrega ${limpo(entrega)} parou: ${LIMITE_SEM_PROGRESSO} Stops sem evento de progresso no diário [sem_progresso]. Gravei loop.parar; retome pelo comando do dono.`);
    }
    return aviso(`Loop da entrega ${limpo(entrega)}: ${LIMITE_SEM_PROGRESSO} Stops sem evento de progresso [sem_progresso], mas NÃO consegui gravar loop.parar (${curto(res.erro ?? res.gravado, 80)}); deixo parar sem bloquear.`);
  }

  // `acao` = a ação já bloqueada nesta contagem de progresso: só o `block` a grava; o aviso a conserva.
  const bloqueou = decisao.tipo === 'block';
  const chave = bloqueou ? dst.mod.chaveDaAcao(acao) : (mesmaContagem ? anterior.acao : undefined);
  const falha = gravarContador(caminho, { entrega, linhas, stops, ...(typeof chave === 'string' ? { acao: chave } : {}) });
  if (falha !== null) {
    return aviso(`Loop da entrega ${limpo(entrega)} tem ação pendente, mas o contador não grava (${falha}); sem contador o bloqueio não teria fim, então não bloqueio.`);
  }
  if (!bloqueou) {
    const resto = String(saida.reason).replace(/^Loop da entrega [^:]*segue: /, '');
    return aviso(decisao.motivo === 'duvida_aberta'
      ? `Loop da entrega ${limpo(entrega)}: aguardando o dono (dúvida aberta); ação pendente: ${resto}`
      : `Loop da entrega ${limpo(entrega)}: a ação já foi pedida e nada andou desde então; não bloqueio de novo: ${resto}`);
  }
  return causa === null ? saida : { ...saida, systemMessage: `Loop: ${causa}` };
}

/**
 * GM-27 T9: o aviso de quem só tem, em voo, task de outra dona viva. Cita a ação livre que o núcleo daria (despachar ou integrar, com a contenda do `proxima`), que é de quem a tem: este Stop não a cobra.
 * Nunca grava, nunca conta e nunca bloqueia. A leitura que falha só tira a ação do texto.
 */
function avisoSoAlheia(entrega, dona, plano, eventos, { dl, dpc, leituraDasOutras, agoraISO }) {
  const emVoo = Object.keys(dona.leituras).filter((t) => dona.leituras[t].situacao === 'viva').slice(0, ITENS_NO_MOTIVO).map(limpo);
  let livre = '';
  try {
    const sinais = { slots: 1, percent: null, x: X_PADRAO, pausado: false, vivos: 0, tokens: null, tetoTokens: null, podePousar: false, pousoPendente: false, donos: dona.donos, agora: agoraISO };
    let a = dl.mod.proximaAcao(plano, eventos, sinais);
    if (a?.tipo === 'despachar' && dpc.ok) a = dpc.mod.acaoDespachavel(plano, eventos, sinais, leituraDasOutras(), []);
    if (a?.tipo === 'despachar' && Array.isArray(a.itens) && a.itens.length > 0) {
      livre = ` Há ação livre, de quem tem a task em voo: despache ${a.itens.slice(0, ITENS_NO_MOTIVO).map((i) => `${limpo(i.task)} (${PAPEL[i.papel] ?? limpo(i.papel)})`).join(', ')}.`;
    } else if (a?.tipo === 'integrar' && Array.isArray(a.tasks) && a.tasks.length > 0) {
      livre = ` Há ação livre, de quem tem a task em voo: integre ${a.tasks.slice(0, ITENS_NO_MOTIVO).map(limpo).join(', ')}.`;
    }
  } catch { /* só tira a ação do texto */ }
  const tabela = dona.aviso.length > 0 ? ' (a tabela de processos não pôde ser lida: toda dona com processo gravado conta como viva)' : '';
  // GM-32 T39 (REQ-DNO-1, backlog 407): a dona gravada SEM processo (pid nulo) não se lê nunca: o aviso manda voltar à sessão dela com o id e, se ela acabou, diz o que o dono digita. Com pid gravado segue como antes.
  const semProcesso = Object.keys(dona.leituras).filter((t) => dona.leituras[t].situacao === 'viva' && dona.leituras[t].dona?.pid === null).slice(0, ITENS_NO_MOTIVO).map((t) => {
    const sessaoDela = dona.leituras[t].dona.sessao;
    const volta = SESSAO_RE.test(String(sessaoDela)) ? `volte à sessão dela com \`claude --resume ${sessaoDela}\`` : 'volte à sessão dela (o id dela não tem a forma de uma sessão)';
    return `${limpo(t)}: a dona não tem processo legível: ${volta}; se ela acabou e há certeza, o dono digita \`/gabarito-mestre:liberar ${limpo(t)}\` num terminal.`;
  });
  const ilegivel = semProcesso.length > 0 ? ` ${semProcesso.join(' ')}` : '';
  return aviso(`Loop da entrega ${limpo(entrega)}: a task ${emVoo.join(', ')} está em voo e a dona dela é outra sessão viva${tabela}; este Stop só avisa (não bloqueia, não conta e não grava nada).${livre}${ilegivel}`);
}

/**
 * REQ-STP-2: há dúvida do dono aberta SEM task (a regra única `perguntasAbertas`, gatilho `d`)? A que cita uma task já segura a task dela (a fila) e não cala o resto (GM-31 T9).
 * Falha de carga ou de regra ⇒ não (nunca esconde o `block`).
 */
async function duvidaAberta(eventos, itensDaFila) {
  try {
    const comTask = new Set((Array.isArray(itensDaFila) ? itensDaFila : []).filter((i) => Array.isArray(i?.tasks) && i.tasks.length > 0).map((i) => i.id));
    const dpe = await carregar('perguntas');
    return dpe.ok && dpe.mod.perguntasAbertas(eventos, {}, {}).some((p) => p.gatilho === 'd' && !comTask.has(p.id));
  } catch { return false; }
}

async function principal() {
  let texto = null;
  try {
    texto = readFileSync(0, 'utf8');
  } catch { /* stdin ausente */ }
  let saida;
  try {
    saida = await executar(texto, process.env, process.cwd(), performance.timeOrigin);
  } catch (e) {
    saida = aviso(`Loop: o hook Stop falhou (${curto(e?.name ?? 'erro', 60)}); nada decidido`);
  }
  if (saida !== null) process.stdout.write(JSON.stringify(saida) + '\n');
  process.exitCode = 0;
}

if (ehEntrypoint(import.meta.url)) await principal();
