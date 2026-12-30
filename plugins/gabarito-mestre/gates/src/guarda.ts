/**
 * Hook único da guarda (REQ-GRD-3): `PreToolUse` → stdin JSON → decisão por faixa → stdout. Sempre exit 0.
 *
 * Fluxo: stdin → JSON → raiz por fs → config de origin/HEAD (só com raiz) → contexto (só se `precisaContexto`)
 * → `decidir` → stdout → diário. A decisão sai ANTES do `append` (que pode esperar até 3 s por lock): o
 * `timeout: 5` do hook nunca derruba um `ask`/`deny` já decidido.
 *
 * Nunca devolve `allow` (D1). Envelope ilegível não é decidível: aviso em stderr e exit 0 (fail-open declarado,
 * G9). Envelope lido + QUALQUER exceção depois (Q21): o que a guarda não conseguiu classificar, ela pede, em toda
 * chamada (`ask` ao orquestrador, `deny` ao subagent), com saída constante que não depende do caminho que falhou.
 * Nenhuma variável de ambiente muda o veredito: não existe escape hatch.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { accessSync, closeSync, constants, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, statSync, writeSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, posix, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reconhecer, TETO_COMANDO, type SegG } from './aneis.ts';
import { precisaContexto } from './classificar-alvo.ts';
import { decidir, type NivelAutonomia } from './decidir.ts';
import { append, dirEntrega, lerEstrito } from './diario.ts';
import { CATEGORIAS, formaInvalida } from './formas.ts';
import { validarPlano } from './plano.ts';
import { marcaDeProgresso, PREFIXOS_DO_MOD } from './pouso.ts';
import { consultasAbertas, diarioEmOrdem, promptSombra } from './sombra.ts';
import { encerramentoDe, idDaBranch, tasksAbertas, trilhaDe } from './trilha.ts';
import type { AmbienteDecl, ConfigGuarda, Contexto, Decisao, EntradaHook, Evento, TipoEvento } from './tipos.ts';

const GIT_TIMEOUT_MS = 2000;
const CONFIG_MAX = 1 << 20;
const SESSAO_RE = /^[A-Za-z0-9._-]{1,128}$/;
const ID_PADRAO = '[A-Z]+-\\d+';
const CHAVES_AMBIENTE: Array<keyof AmbienteDecl> = ['hosts', 'projetos', 'bancos', 'mcps', 'variaveis', 'branches'];

type Fonte = 'origin' | 'local' | 'nenhuma';
type Guarda = { config: ConfigGuarda | null; fonte: Fonte; divergente: boolean; localIgnorada: boolean; onboarding: boolean; idPadrao: string; autonomia: boolean; entregaAutonomia: boolean };

// ---------------------------------------------------------------------------------------------------------------
// fs e git

/** Raiz do repo por fs (sem spawn): sobe até achar `.git` (diretório, ou arquivo de worktree). */
export function raizPorFs(inicio: unknown): string | null {
  if (typeof inicio !== 'string' || inicio === '') return null;
  let d = resolve(inicio);
  for (let i = 0; i < 64; i++) {
    if (existsSync(join(d, '.git'))) return d;
    const pai = dirname(d);
    if (pai === d) return null;
    d = pai;
  }
  return null;
}

function git(cwd: string, args: string[]): string | null {
  try {
    const r = spawnSync('git', args, { cwd, encoding: 'utf8', timeout: GIT_TIMEOUT_MS, maxBuffer: CONFIG_MAX, stdio: ['ignore', 'pipe', 'ignore'] });
    return r.status === 0 ? r.stdout : null;
  } catch {
    return null;
  }
}

const lista = (v: unknown): string[] | undefined => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined);
const objeto = (v: unknown): Record<string, unknown> | null => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

function parseJson(texto: string | null): Record<string, unknown> | null {
  if (texto === null) return null;
  try {
    return objeto(JSON.parse(texto));
  } catch {
    return null;
  }
}

function lerLocal(raiz: string): string | null {
  try {
    const arq = join(raiz, 'harness.config.json');
    return statSync(arq).size <= CONFIG_MAX ? readFileSync(arq, 'utf8') : null;
  } catch {
    return null;
  }
}

/** Recorte que vale para a guarda: `guarda.*`, `versionamento.branchPadrao`, `fluxo.idPadrao`. */
function normalizar(raw: Record<string, unknown>, fonte: 'origin' | 'local'): { config: ConfigGuarda | null; idPadrao: string; assinatura: string } {
  const guarda = objeto(raw.guarda);
  const branchPadrao = objeto(raw.versionamento)?.branchPadrao;
  const idPadrao = objeto(raw.fluxo)?.idPadrao;
  const assinatura = JSON.stringify({ g: guarda, b: branchPadrao ?? null });
  const idOk = typeof idPadrao === 'string' && idPadrao.length <= 200 ? idPadrao : ID_PADRAO;
  const amb = objeto(guarda?.ambientes);
  if (amb === null) return { config: null, idPadrao: idOk, assinatura };

  const ambientes: ConfigGuarda['ambientes'] = {};
  for (const nome of ['teste', 'homolog', 'prod'] as const) {
    const decl = objeto(amb[nome]);
    if (decl === null) continue;
    const e: AmbienteDecl = {};
    for (const k of CHAVES_AMBIENTE) {
      const l = lista(decl[k]);
      if (l !== undefined) e[k] = l;
    }
    // prod default = branch padrão (REQ-GRD-1), lida da mesma fonte da config.
    if (nome === 'prod' && e.branches === undefined && typeof branchPadrao === 'string' && branchPadrao !== '') e.branches = [branchPadrao];
    ambientes[nome] = e;
  }
  // Fonte local: `permitidos` é tratado como vazio (D2) — a árvore é forjável pelo subagent.
  const permitidos = fonte === 'origin' ? (lista(objeto(guarda?.producao)?.permitidos) ?? []) : [];
  return { config: { ambientes, permitidos }, idPadrao: idOk, assinatura };
}

/** D2: config de `refs/remotes/origin/HEAD` (nome completo, Q4); sem ela, árvore local com `permitidos` vazio. */
function lerGuarda(raiz: string): Guarda {
  const local = parseJson(lerLocal(raiz));
  const origem = parseJson(git(raiz, ['show', 'refs/remotes/origin/HEAD:harness.config.json']));
  if (origem !== null) {
    const o = normalizar(origem, 'origin');
    const l = local === null ? null : normalizar(local, 'local');
    const divergente = l !== null && l.assinatura !== o.assinatura;
    // D2: origin sem seção `guarda` vence mesmo que a árvore local a tenha; a árvore local é ignorada, e isso se avisa.
    const localIgnorada = o.config === null && l !== null && l.config !== null;
    // Autonomia por projeto (REQ-AUT-2 b): metade da regra, só a config de origin/HEAD (mudada por merge) vale; a árvore local nunca liga.
    // Só o valor exato liga, e a passagem ainda exige o interruptor (`principal`: config E interruptor).
    const autonomia = objeto(origem.guarda)?.autonomia === 'orquestrador';
    // GM-22 DT2: `entrega.autonomia` (a resposta `publica`) também só vale lida de origin/HEAD; a árvore local nunca liga.
    const entregaAutonomia = objeto(origem.entrega)?.autonomia === true;
    return { config: o.config, fonte: 'origin', divergente, localIgnorada, onboarding: true, idPadrao: o.idPadrao, autonomia, entregaAutonomia };
  }
  if (local !== null) {
    const l = normalizar(local, 'local');
    return { config: l.config, fonte: 'local', divergente: false, localIgnorada: false, onboarding: true, idPadrao: l.idPadrao, autonomia: false, entregaAutonomia: false };
  }
  return { config: null, fonte: 'nenhuma', divergente: false, localIgnorada: false, onboarding: false, idPadrao: ID_PADRAO, autonomia: false, entregaAutonomia: false };
}

/**
 * Predicado ÚNICO de onboarding (Q20; GM-14 T60, emenda 68): `harness.config.json` em `refs/remotes/origin/HEAD` ou na árvore local de `raiz`.
 * A guarda (diário), o mod do painel e `painel-medir.mjs` perguntam aqui: sem onboarding nada grava em `.harness/` e nada chama `gh`.
 */
export function temOnboarding(raiz: string): boolean {
  return lerGuarda(raiz).onboarding;
}

function linhaDe(texto: string | null): string | null {
  const t = texto?.trim() ?? '';
  return t === '' ? null : t.split('\n')[0];
}

function montarContexto(entrada: EntradaHook, raiz: string | null, cwd: string, pluginRoot: string | null, raizes: string[], ancora: string | null): Contexto {
  // `raizes`: as raízes da pausa, para o anel (`aneis.ts`); `raiz` segue sendo a do cwd (Q14).
  const anel = raizesDeAnel(raizes, ancora);
  const nulos: Contexto & { raizes: string[]; raizesDeAnel: string[]; raizesIsentas: string[]; ancora: string | null } = { branchAtual: null, refLinkado: null, remoteUrl: null, raiz, pluginRoot, raizes, raizesDeAnel: anel.todas, raizesIsentas: anel.isentas, ancora };
  if (!precisaContexto(entrada)) return nulos;
  const base = raiz ?? cwd;
  let refLinkado: string | null = null;
  for (const dir of [cwd, base]) {
    try {
      refLinkado = linhaDe(readFileSync(join(dir, 'supabase', '.temp', 'project-ref'), 'utf8'));
      if (refLinkado) break;
    } catch { /* sem projeto linkado */ }
  }
  return {
    ...nulos,
    branchAtual: linhaDe(git(base, ['symbolic-ref', '--short', 'HEAD'])),
    refLinkado,
    remoteUrl: linhaDe(git(base, ['remote', 'get-url', 'origin'])),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// mensagens, marcador e diário

/** Q7: uma vez por sessão. O marcador é só `wx` em `os.tmpdir()`; não altera o veredito. */
function primeiraVez(sessao: string | null): boolean {
  if (sessao === null) return true;
  try {
    closeSync(openSync(join(tmpdir(), `gm-guarda-${sessao}`), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600));
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== 'EEXIST';
  }
}

function idDaEntrega(branch: string | null, idPadrao: string): string | null {
  if (branch === null) return null;
  try {
    const m = new RegExp(idPadrao).exec(branch);
    return m ? (m[1] ?? m[0]) : null;
  } catch {
    return /[A-Z]+-\d+/.exec(branch)?.[0] ?? null;
  }
}

/** `fluxo.ledgerDir` da config (origin/HEAD, senão a árvore local): relativo e sem `..`; senão `docs/ledgers`. */
function ledgerDirDe(raiz: string): string {
  const cfg = parseJson(git(raiz, ['show', 'refs/remotes/origin/HEAD:harness.config.json'])) ?? parseJson(lerLocal(raiz));
  const v = objeto(cfg?.fluxo)?.ledgerDir;
  return typeof v === 'string' && v !== '' && !v.startsWith('/') && !v.split('/').includes('..') ? v : 'docs/ledgers';
}

/**
 * Regra ÚNICA de "entrega publicada" (GM-14 T48, emenda 43; FIEL-1 b/c, REQ-DIA-1; a mesma de `painel-medir.mjs`, T43): a trilha (`trilhaDe`) lê o diário
 * da entrega e, com o PR mergeado, nenhum aberto e sem `dono.resposta` que ligue a sessão, DEIXA de identificá-la; com o PR como `?` (gh falhou) a
 * mesma trilha a identificaria por 2º fato. Só então ela está publicada. Branch sozinha (sem 2º fato: `plano.json`, spec do ID, `ledger`) nunca
 * é publicada. Diário ilegível ou ausente ⇒ `false` (não afirma). Quem grava evento de sessão, guarda ou loop consulta ISTO; nenhum gravador
 * tem critério próprio. Os fatos vêm do próprio diário (`fato.medido spec|plano|pr`), de `plano.json` e do ledger; nunca roda `gh`.
 * Consumidores: o medir (`painel-medir.mjs`), `loop.mjs`, o cartão de sessão, o Stop e esta guarda; o teste de equivalência passa por todos no mesmo diário.
 * `sessao` = a conversa que consulta (só a resposta do dono à pergunta (b) DELA a liga à entrega). `SESSAO_QUALQUER` (o `loop.mjs` sem `--sessao`, que
 * grava como `loop` e não sabe qual conversa o dono ligou): a entrega deixa de ser publicada se QUALQUER sessão com `dono.resposta` no diário a liga.
 */
export const SESSAO_QUALQUER = '*';

const PRE_VERSAO_RE = /(?<![\d.])\d+\.\d+\.\d+-(?:alpha|beta|rc)(?:\.[0-9A-Za-z-]+)*/gi;
const SPEC_ALVO_MAX = 1024 * 1024;

/** GM-15 T34 (REQ-ENT-1 r.13p): as pré-versões semver (`X.Y.Z-alpha|beta|rc[.n]`) citadas nos textos (título, head, `pre_versao` do fato). */
export function preVersoesDe(...textos: unknown[]): string[] {
  return textos.flatMap((t) => (typeof t === 'string' ? [...t.matchAll(PRE_VERSAO_RE)].map((m) => m[0]) : []));
}

/**
 * UMA função de "PR de virada de pré-versão" (REQ-ENT-1 r.13p): título, head ou `pre_versao` do fato com semver `-alpha|-beta|-rc`, a menos que a versão-alvo da spec SEJA essa
 * pré-versão. Quem decide encerrar (o `medir`) e quem decide publicada (`entregaPublicada`) chamam esta, nunca uma cópia. `release` prerelease não é medido (só `tagName`).
 */
export function ehViradaDePreVersao(pr: { titulo?: unknown; branch?: unknown; pre_versao?: unknown }, alvo: string | null): boolean {
  const versoes = preVersoesDe(pr.titulo, pr.branch, pr.pre_versao).map((v) => v.toLowerCase());
  if (versoes.length === 0) return false;
  return !(typeof alvo === 'string' && versoes.includes(alvo.toLowerCase()));
}

/** O `plano.json` de um lugar: `ausente`; `ilegivel` (o caminho não se confere: sem permissão, elo em laço); `invalido` (existe e não abre como arquivo, não é JSON ou não passa em `validarPlano`); `valido`, com os ids das tasks. Nunca lança. */
type PlanoClassificado = { estado: 'ausente' | 'ilegivel' | 'invalido' | 'valido'; tasks: string[] };
function classificarPlano(dir: string): PlanoClassificado {
  const arquivo = join(dir, 'plano.json');
  const p = presenca(arquivo);
  if (p !== 'existe') return { estado: p, tasks: [] };
  try {
    const v = validarPlano(JSON.parse(readFileSync(arquivo, 'utf8')));
    if (v.ok) return { estado: 'valido', tasks: v.plano.tasks.map((t) => t.id) };
  } catch { /* não abre ou não é JSON: inválido */ }
  return { estado: 'invalido', tasks: [] };
}

/**
 * GM-37 T13 (emenda 11), a prova ÚNICA de "publicada" pelos planos: lê por arquivo o `plano.json` da raiz principal, do checkout da sessão e de cada checkout registrado (`lugaresDaEntrega`), e não o de um plano escolhido.
 * `impede`: plano inválido ou ilegível fora da raiz, ou ilegível nela. Na raiz, ausente ou inválido vale como lista vazia (DT1 da GM-21).
 * `tasks`: as de TODOS os planos válidos; a fase PR de `trilhaDe` só publica sem nenhuma aberta. `algum`: há `plano.json` em algum lugar.
 * `semProva` (só pesa sem plano em lugar nenhum): há registro não conferido ou outro lugar com a pasta da entrega.
 * Limite, registro não conferido: com plano lido em algum lugar, o checkout que o registro não deixa achar (sem `gitdir`, registro sem permissão) não barra: decidem os planos que se leram.
 * Limite, checkout movido à mão: visto de outra sessão a pasta do registro sumiu, e o plano que só ele tem não se lê (`git worktree repair` conserta o registro).
 * Limite, repositório nu com worktrees: o `.git` de cada uma não leva a uma raiz principal com `.git/worktrees`; só o plano do checkout da sessão se lê, como na 2.9.0.
 * Limite, cópia velha do plano: um checkout de OUTRA entrega ou uma worktree de task que ficou com um `plano.json` antigo, com uma task depois tirada do plano (sem evento dela no diário), conta como aberto e a entrega mesclada segue
 * não publicada; a 2.9.0, que só lia a raiz, a dava por publicada. A saída: encerrar a entrega (`entrega.encerrada` decide antes desta prova) ou tirar o checkout velho.
 */
function provaDosPlanos(principal: string, entrega: string, raizSessao: string): { impede: boolean; algum: boolean; semProva: boolean; tasks: string[] } {
  const raiz = classificarPlano(dirEntrega(principal, entrega));
  const { lugares, naoConferido } = lugaresDaEntrega(principal, entrega, raizSessao);
  const fora = lugares.map((l) => classificarPlano(dirEntrega(l.caminho, entrega)));
  return {
    impede: raiz.estado === 'ilegivel' || fora.some((p) => p.estado === 'invalido' || p.estado === 'ilegivel'),
    algum: [raiz, ...fora].some((p) => p.estado !== 'ausente'),
    semProva: naoConferido || lugares.some((l) => l.pasta !== 'ausente'),
    tasks: [raiz, ...fora].flatMap((p) => p.tasks),
  };
}

/** Outro lugar da entrega com plano que ainda conta: `aberto` (com as tasks abertas), `invalido` ou `ilegivel`. `naRaiz`: é a raiz principal. */
export type OutroPlano = { caminho: string; branch: string | null; naRaiz: boolean; estado: 'aberto' | 'invalido' | 'ilegivel'; abertas: string[] };

/**
 * GM-37 T13 (c3 r1): com o plano LIDO (o de `dirLido`) válido e sem task aberta, os outros lugares cujo plano ainda conta, pela conta da prova da publicada: task aberta (`tasksAbertas`, a mesma da fase PR de `trilhaDe`), ilegível, ou
 * inválido fora da raiz (na raiz vale como lista vazia, DT1 da GM-21). O lugar do plano lido nunca entra: ele está fechado. Plano lido inválido ou com task aberta, ou diário que não se lê ⇒ `[]`: quem os leu já fala deles. Só arquivo, sem git.
 */
export function outrosPlanosQueContam(principal: string, entrega: string, raizSessao: string, dirLido: string, dirDiario: string): OutroPlano[] {
  const lido = classificarPlano(dirLido);
  if (lido.estado !== 'valido') return [];
  const eventos = eventosDaEntrega(dirDiario);
  if (eventos === null || tasksAbertas(lido.tasks, eventos).length > 0) return [];
  const fora = lugaresDaEntrega(principal, entrega, raizSessao).lugares.map((l) => ({ caminho: l.caminho, branch: l.branch, naRaiz: false }));
  return [{ caminho: principal, branch: null, naRaiz: true }, ...fora].flatMap((l): OutroPlano[] => {
    const p = classificarPlano(dirEntrega(l.caminho, entrega));
    if (p.estado === 'ilegivel' || (p.estado === 'invalido' && !l.naRaiz)) return [{ ...l, estado: p.estado, abertas: [] }];
    const abertas = tasksAbertas(p.tasks, eventos);
    return abertas.length === 0 ? [] : [{ ...l, estado: 'aberto', abertas }];
  });
}

/** Os eventos do diário em `dir`; `null` se a pasta não existe, se algum `events.*.jsonl` não é arquivo regular (FIFO trava a leitura, symlink traz texto de fora: não se abre) ou se o diário não confere. */
function eventosDaEntrega(dir: string): Evento[] | null {
  if (!existsSync(dir)) return null;
  for (const nome of readdirSync(dir)) {
    if (/^events\..+\.jsonl$/.test(nome) && !lstatSync(join(dir, nome)).isFile()) return null;
  }
  const lido = lerEstrito(dir);
  return lido.ok ? lido.eventos : null;
}

/** A versão-alvo da entrega: `Versão: X.Y.Z[-pre]` no cabeçalho da spec que o `plano.json` aponta (`spec`, relativo à raiz). Qualquer falha ⇒ `null` (alvo desconhecido). */
export function versaoAlvo(raiz: string, dirAlvo: string): string | null {
  try {
    const plano = objeto(JSON.parse(readFileSync(join(dirAlvo, 'plano.json'), 'utf8')));
    const spec = plano?.spec;
    if (typeof spec !== 'string' || spec === '' || isAbsolute(spec)) return null;
    const arq = resolve(raiz, spec);
    const rel = relative(raiz, arq);
    if (rel === '' || rel.startsWith('..') || isAbsolute(rel) || statSync(arq).size > SPEC_ALVO_MAX) return null;
    for (const l of readFileSync(arq, 'utf8').split('\n').slice(0, 30)) {
      const m = /(?:^|[\s·])Vers[ãa]o:\s*(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/.exec(l);
      if (m !== null) return m[1];
    }
  } catch { /* alvo desconhecido */ }
  return null;
}

const SESSOES_LIGADAS_MAX = 64;
export function entregaPublicada(raiz: string, entrega: string | null, sessao: string | null = null): boolean {
  if (entrega === null || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(entrega)) return false;
  try {
    // GM-37 T13: o diário é o da raiz principal (sem a pasta da entrega lá, o do checkout da sessão); o que não se lê nunca dá a entrega por publicada
    const rd = raizDoDiario(raiz, entrega);
    if (rd.ilegivel) return false;
    const dir = dirEntrega(rd.raiz, entrega);
    const todos = eventosDaEntrega(dir);
    if (todos === null) return false;
    // GM-15 T3 (REQ-ENT-1 c): com `entrega.encerrada` no diário o estado é só ele (sem `entrega.reaberta` posterior); a ligação por sessão (`dono.resposta`,
    // inclusive o "feito" de pendência) não vence o encerramento nem o reabre. A regra antiga (abaixo) vale só para entrega sem `entrega.encerrada`.
    if (todos.some((e) => e.tipo === 'entrega.encerrada' && objeto(e.dados)?.entrega === entrega)) return encerramentoDe(todos, entrega).encerrada;
    // GM-37 T13 (emenda 11): só com a prova dos planos de todos os lugares. Sem plano em lugar nenhum vale a dúvida: 2 ou mais checkouts da entrega, registro não conferido ou a pasta dela em outro lugar ⇒ false
    const prova = provaDosPlanos(rd.principal, entrega, raiz);
    if (prova.impede) return false;
    const pl = dirDoPlanoPorArquivo(rd.principal, entrega, false, raiz);
    if (!prova.algum && (pl.duvida || prova.semProva)) return false;
    // GM-15 T34 (MAJOR-1 da review r1): o fato `pr` de um PR de VIRADA DE PRÉ-VERSÃO não publica (a mesma função do `medir`, `ehViradaDePreVersao`); o resto do diário segue.
    const alvoVersao = versaoAlvo(pl.raiz, pl.dir);
    const eventos = todos.filter((e) => {
      const d = objeto(e.dados);
      const v = e.tipo === 'fato.medido' && d?.chave === 'pr' ? objeto(d.valor) : null;
      return v === null || !ehViradaDePreVersao(v, alvoVersao);
    });
    const medido =(chave: string): Array<Record<string, unknown>> =>
      eventos.flatMap((e) => {
        const d = objeto(e.dados);
        const v = d !== null && e.tipo === 'fato.medido' && d.chave === chave ? objeto(d.valor) : null;
        return v === null ? [] : [v];
      });
    const porCaminho = new Map<string, Record<string, unknown>>();
    for (const v of medido('spec')) if (typeof v.caminho === 'string') porCaminho.set(v.caminho, v);
    const specs = [...porCaminho.values()].map((v) => ({ caminho: v.caminho as string, pbi: entrega, sha256: typeof v.sha256 === 'string' ? v.sha256 : '', secoes: typeof v.secoes === 'number' ? v.secoes : 0, titulo: '' }));
    let ledger = false;
    try { ledger = lstatSync(join(raiz, ledgerDirDe(raiz), `${entrega}.md`)).isFile(); } catch { /* sem ledger */ }
    const temPlano = prova.algum || medido('plano').length > 0;
    // O ID entra como a própria branch e como o padrão (escapado): a identificação não depende da branch atual nem da config.
    const base = { branch: entrega, idPadrao: entrega.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&'), specs, plano: temPlano ? { tasks: prova.tasks } : null, ledger, ultimas: [] };
    const qualquer = sessao === SESSAO_QUALQUER;
    // "Qualquer sessão" vale só para a ligação POSTERIOR ao último PR mergeado da entrega: resposta anterior à publicação atual não destrava,
    // e uma republicação (PR novo mergeado) exige nova resposta do dono. ts ilegível não é "posterior" (recusa).
    const tsMs = (ts: unknown): number => (typeof ts === 'string' ? Date.parse(ts) : NaN);
    // Corte = o instante em que a PUBLICAÇÃO atual apareceu: por número de PR, o 1º ts em que ele consta mergeado (re-medir o mesmo PR, em outra sessão, não o move);
    // entre os PRs, o mais tardio (PR novo mergeado = republicação). PR não mergeado não conta.
    const primeiroMerge = new Map<unknown, number>();
    for (const e of eventos) {
      const d = objeto(e.dados);
      const v = e.tipo === 'fato.medido' && d?.chave === 'pr' ? objeto(d.valor) : null;
      const t = tsMs(e.ts);
      if (v === null || v.estado !== 'mergeado' || Number.isNaN(t)) continue;
      const antes = primeiroMerge.get(v.numero);
      if (antes === undefined || t < antes) primeiroMerge.set(v.numero, t);
    }
    const mergeadoEm = Math.max(-Infinity, ...primeiroMerge.values());
    const donas = qualquer ? [...new Set(eventos.filter((e) => e.tipo === 'dono.resposta' && typeof e.sessao === 'string' && tsMs(e.ts) > mergeadoEm).map((e) => e.sessao as string))].slice(0, SESSOES_LIGADAS_MAX) : [];
    const sessoes: Array<string | null> = qualquer ? [null, ...donas] : [sessao];
    for (const s of sessoes) if (trilhaDe({ ...base, sessao: s, gh: 'ok' }, eventos).identificada === true) return false;
    return trilhaDe({ ...base, sessao: qualquer ? null : sessao, gh: 'falhou' }, eventos).entrega === entrega;
  } catch {
    return false;
  }
}

/** Diretório que recebe o evento de sessão, guarda ou loop: o da entrega, ou `_sem-id` quando ela já está publicada (REQ-DIA-1). */
function dirDeEvento(raiz: string, id: string | null, sessao: string | null): string {
  return dirEntrega(raiz, id !== null && entregaPublicada(raiz, id, sessao) ? null : id);
}

/** Diretório do diário gravável? Checado ANTES de escrever a decisão, para o aviso entrar na mesma saída. */
function diarioGravavel(dir: string): boolean {
  try {
    mkdirSync(dir, { recursive: true });
    accessSync(dir, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/** Autonomia do orquestrador: só `{"orquestrador": true}` (booleano) liga. Ausente, ilegível, JSON inválido ou outro valor ⇒ `false` (fail-closed). */
export function lerAutonomia(caminho: string = join(homedir(), '.claude', 'gabarito-autonomia.json')): boolean {
  try {
    const j: unknown = JSON.parse(readFileSync(caminho, 'utf8'));
    return typeof j === 'object' && j !== null && !Array.isArray(j) && (j as Record<string, unknown>).orquestrador === true;
  } catch {
    return false;
  }
}

/** GM-22 DT2: `publica` = guarda + `entrega.autonomia` de origin/HEAD + interruptor; `trabalha` = guarda + interruptor; o resto `nenhuma`. */
function nivelDeAutonomia(guarda: Guarda | null): NivelAutonomia {
  if (guarda?.autonomia !== true || !lerAutonomia()) return 'nenhuma';
  return guarda.entregaAutonomia ? 'publica' : 'trabalha';
}

function aviso(msg: string): void {
  process.stderr.write(`gabarito-mestre: ${msg} (guarda sem decisão, fail-open declarado)\n`);
}

// ---------------------------------------------------------------------------------------------------------------
// saída e último recurso (Q21)

// Constantes: o pedido de último recurso não passa por JSON.stringify, por montagem de texto nem por dado da entrada.
const PEDIDO_ORQ = Buffer.from(
  '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"ask","permissionDecisionReason":"a guarda falhou ao classificar esta chamada e não sabe se ela toca segredo, integridade ou produção: confirme ou reduza o comando"}}\n',
);
const PEDIDO_SUB = Buffer.from(
  '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"a guarda falhou ao classificar esta chamada e não sabe se ela toca segredo, integridade ou produção: só o orquestrador pode pedir"}}\n',
);

const TENTATIVAS_ESCRITA = 100;

// Estado do último recurso: só a entrada lida e quanto da saída já foi para o stdout.
let atual: EntradaHook | null = null;
let pendente: Buffer | null = null;
let escritos = 0;
let jaEscreveu = false;

const ehSubagent = (entrada: EntradaHook | null): boolean => typeof entrada?.agent_id === 'string' && entrada.agent_id !== '';

/** Escreve o buffer inteiro (writeSync pode escrever menos). `jaEscreveu` só vira `true` depois de o último byte sair. */
function emitir(buf: Buffer): void {
  pendente = buf;
  for (let tentativas = 0; escritos < buf.length; ) {
    try {
      escritos += writeSync(1, buf, escritos);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EAGAIN' || ++tentativas >= TENTATIVAS_ESCRITA) throw e;
    }
  }
  jaEscreveu = true;
}

function saidaDe(r: Decisao, extras: string[]): Buffer | null {
  const saida: Record<string, unknown> = {};
  if (r.permissionDecision === 'ask' || r.permissionDecision === 'deny') {
    saida.hookSpecificOutput = { hookEventName: 'PreToolUse', permissionDecision: r.permissionDecision, permissionDecisionReason: r.motivo ?? 'a guarda pede confirmação' };
  }
  const msgs = r.systemMessage ? [r.systemMessage, ...extras] : extras;
  if (msgs.length > 0) saida.systemMessage = msgs.join(' · ');
  return Object.keys(saida).length > 0 ? Buffer.from(`${JSON.stringify(saida)}\n`) : null;
}

/** Mensagem do erro sem o que veio da entrada (comando, caminho, URL com credencial): vai ao stderr e ao diário. */
function limparErro(e: unknown, entrada: EntradaHook | null): string {
  let t = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  const folhas: string[] = [];
  const colher = (v: unknown, nivel: number): void => {
    if (typeof v === 'string') { if (v.length >= 3) folhas.push(v); } else if (nivel < 4 && v !== null && typeof v === 'object') for (const x of Object.values(v)) colher(x, nivel + 1);
  };
  colher(entrada?.tool_input, 0);
  for (const f of folhas.sort((a, b) => b.length - a.length)) t = t.split(f).join('[entrada]');
  return t.replace(/\s+/g, ' ').slice(0, 160);
}

/** Q21: evento `guarda.ask|deny` com `motivo: "excecao"`, só se o diário estiver são; qualquer falha aqui é silenciosa. */
function registrarExcecao(entrada: EntradaHook, erro: string): void {
  try {
    const cwd = typeof entrada.cwd === 'string' && entrada.cwd !== '' ? entrada.cwd : process.cwd();
    const raiz = raizPorFs(process.env.CLAUDE_PROJECT_DIR) ?? raizPorFs(cwd);
    const sessao = typeof entrada.session_id === 'string' && SESSAO_RE.test(entrada.session_id) ? entrada.session_id : null;
    if (raiz === null || sessao === null) return;
    const guarda = lerGuarda(raiz);
    if (!guarda.onboarding) return;
    const dir = dirDeEvento(raiz, idDaEntrega(linhaDe(git(raiz, ['symbolic-ref', '--short', 'HEAD'])), guarda.idPadrao), sessao);
    if (!diarioGravavel(dir)) return;
    const sub = ehSubagent(entrada);
    const autor = linhaDe(git(raiz, ['config', 'user.email'])) ?? 'desconhecido';
    append(dir, sessao, {
      ts: new Date().toISOString(),
      autor,
      sessao,
      agente: sub ? `subagent:${entrada.agent_id}` : 'orquestrador',
      tipo: sub ? 'guarda.deny' : 'guarda.ask',
      dados: { motivo: 'excecao', erro },
    });
  } catch { /* diário doente: a decisão já saiu */ }
}

/**
 * Último recurso: a guarda lançou depois de o envelope ser lido. Se a decisão já saiu inteira, nada a fazer; se saiu
 * pela metade, termina a MESMA saída (não mistura com outra); senão, pede com a saída constante.
 */
function pedirPorExcecao(e: unknown): void {
  const entrada = atual;
  if (entrada === null || jaEscreveu) return;
  const erro = limparErro(e, entrada);
  process.stderr.write(`gabarito-mestre: guarda falhou depois de ler a chamada (${erro}); pedindo\n`);
  try {
    emitir(escritos > 0 && pendente !== null ? pendente : ehSubagent(entrada) ? PEDIDO_SUB : PEDIDO_ORQ);
  } catch (e2) {
    process.stderr.write(`gabarito-mestre: não consegui escrever a decisão (${limparErro(e2, entrada)})\n`);
    return;
  }
  registrarExcecao(entrada, erro);
}


// ---------------------------------------------------------------------------------------------------------------
// kill switch (GM-10, REQ-POU-2)

const MSG_PAUSA = 'pausado: /gabarito retomar';

/** Erro de leitura ao descobrir o checkout principal: não é "sem principal", é "não sei" (a pausa vale). */
const ILEGIVEL = Symbol('ponteiro-ilegivel');

/** Raiz do checkout principal quando `raiz` é worktree (`.git` é arquivo): `commondir` por fs, sem spawn. `null` = não é worktree. */
export function raizPrincipal(raiz: string): string | null | typeof ILEGIVEL {
  try {
    const ponteiro = join(raiz, '.git');
    if (!lstatSync(ponteiro).isFile()) return null;
    const m = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(ponteiro, 'utf8'));
    if (m === null) return null;
    const gitdir = isAbsolute(m[1]) ? m[1] : resolve(raiz, m[1]);
    const comum = resolve(gitdir, readFileSync(join(gitdir, 'commondir'), 'utf8').trim());
    return basename(comum) === '.git' ? dirname(comum) : null;
  } catch (e) {
    // Só ENOENT é "não é worktree" (sem `.git`, submódulo sem `commondir`); qualquer outro erro de leitura não libera.
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? null : ILEGIVEL;
  }
}

/** Existência vale (arquivo, diretório, symlink quebrado). Só `ENOENT` é "ausente": outro erro de stat conta como pausa. */
export function existePausar(raiz: string): boolean {
  try {
    lstatSync(join(raiz, '.harness', 'PAUSAR'));
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== 'ENOENT';
  }
}

/**
 * As raízes onde a pausa vale: a da sessão, a do cwd e o checkout principal de cada uma (worktree de task obedece o principal).
 * A mesma lista decide a leitura (`pausado`) e a proteção (anel de `.harness/PAUSAR`, `.harness` e a própria raiz).
 * `ilegivel`: o ponteiro de uma worktree não pôde ser lido; o principal é desconhecido e a pausa vale.
 */
export function raizesDePausa(raizSessao: string | null, raizCwd: string | null): { raizes: string[]; ilegivel: boolean } {
  const raizes: string[] = [];
  let ilegivel = false;
  for (const r of [raizSessao, raizCwd]) {
    if (r === null) continue;
    const p = raizPrincipal(r);
    if (p === ILEGIVEL) ilegivel = true;
    for (const c of [r, p]) if (typeof c === 'string' && !raizes.includes(c)) raizes.push(c);
  }
  return { raizes, ilegivel };
}

/**
 * Raízes do anel (REQ-POU-2). Toda raiz só ACRESCENTA anel: `aneis.ts` testa o caminho contra todas as que o contêm.
 * `todas`: as da pausa mais as worktrees que o git registra em cada uma. `isentas`: só o que tira `.harness/worktrees/<n>` do anel
 * do principal: registro lido de `<ancora>/.git/worktrees` (área do anel), ponteiro em `.git` arquivo, filho direto (GM-37: ou neto, `<entrega>/<task>`), caixa exata.
 * A âncora vem de CLAUDE_PROJECT_DIR, nunca do cwd. Só fs, sem spawn. Qualquer falha de leitura: não entra (nega).
 */
export function raizesDeAnel(raizes: string[], ancora: string | null): { todas: string[]; isentas: string[] } {
  const todas = [...raizes];
  const isentas: string[] = [];
  const fontes = ancora !== null && !raizes.includes(ancora) ? [...raizes, ancora] : raizes;
  const doAncora = ancora === null ? [] : worktreesRegistradas(ancora);
  for (const r of fontes) {
    for (const wt of r === ancora ? doAncora : worktreesRegistradas(r)) {
      if (!todas.includes(wt)) todas.push(wt);
      if (r === ancora && ehIsenta(wt, ancora, doAncora)) isentas.push(wt);
    }
  }
  return { todas, isentas };
}

const NOME_DE_PASTA_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
/** As formas que o CLI do loop aceita: a entrega (`ENTREGA_RE`) e o id de task (`ID_RE`). */
const ENTREGA_DO_CLI_RE = /^[A-Z]+-\d+$/;
const TASK_DO_CLI_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;

/** As worktrees que o git registra em `<raiz>/.git/worktrees`, pelo ponteiro `gitdir` de cada uma (o nome da pasta do registro não conta). Só fs; entrada ilegível não entra. */
function worktreesRegistradas(raiz: string): string[] {
  const achadas: string[] = [];
  let nomes: string[];
  try { nomes = readdirSync(join(raiz, '.git', 'worktrees')); } catch { return achadas; }
  for (const n of nomes) {
    try {
      const dir = join(raiz, '.git', 'worktrees', n);
      const ptr = resolve(dir, readFileSync(join(dir, 'gitdir'), 'utf8').trim());
      if (basename(ptr) !== '.git' || !lstatSync(ptr).isFile()) continue;
      achadas.push(dirname(ptr));
    } catch { /* ponteiro ilegível: fica no anel do principal */ }
  }
  return achadas;
}

// ── GM-37 T13 (REQ-PAR-1): onde está o diário e onde está o plano de uma entrega que vive num checkout secundário ─────────────────────────
// Tudo por leitura de arquivo (nenhum processo do git). Ausente é só ENOENT ou ENOTDIR; qualquer outro erro é ilegível e nunca libera.
const REGISTRO_DE_WORKTREE_MAX = 4096;
type Presenca = 'existe' | 'ausente' | 'ilegivel';
function presenca(caminho: string): Presenca {
  try {
    statSync(caminho);
    return 'existe';
  } catch (e) {
    const c = (e as NodeJS.ErrnoException).code;
    return c === 'ENOENT' || c === 'ENOTDIR' ? 'ausente' : 'ilegivel';
  }
}
const idPadraoDaEntrega = (entrega: string): string => entrega.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&');

/**
 * Onde está o diário da entrega para quem parte da raiz da SESSÃO: o da raiz principal; sem a pasta da entrega lá, o do checkout da sessão (como antes).
 * `principal`: onde procurar o plano (a raiz principal, ou a da sessão se ela não é worktree). `ilegivel`: o ponteiro da worktree ou a pasta da entrega
 * não se leu (nunca vira "ausente"): quem chama não decide nada com isso.
 */
export function raizDoDiario(raizSessao: string, entrega: string | null): { raiz: string; principal: string; ilegivel: boolean } {
  const p = raizPrincipal(raizSessao);
  if (p === ILEGIVEL) return { raiz: raizSessao, principal: raizSessao, ilegivel: true };
  const principal = p ?? raizSessao;
  if (entrega === null || principal === raizSessao) return { raiz: raizSessao, principal, ilegivel: false };
  const f = presenca(dirEntrega(principal, entrega));
  return { raiz: f === 'existe' ? principal : raizSessao, principal, ilegivel: f === 'ilegivel' };
}

/** A pasta do registro (`<principal>/.git/worktrees/<nome>`) da própria sessão, lida do ponteiro `gitdir:` do `.git` dela; `null` se a raiz da sessão não é checkout secundário ou o ponteiro não se lê. */
function registroDaSessao(raizSessao: string): string | null {
  try {
    const ponteiro = join(raizSessao, '.git');
    if (!lstatSync(ponteiro).isFile()) return null;
    const m = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(ponteiro, 'utf8'));
    return m === null ? null : resolve(raizSessao, m[1]);
  } catch {
    return null;
  }
}
const mesmoCaminho = (a: string, b: string): boolean => resolve(a) === resolve(b);

/** O que o `HEAD` de um registro traz num repositório reftable: o arquivo não diz a branch. */
const BRANCH_DO_REFTABLE = '.invalid';
/** Um checkout secundário que carrega a entrega: onde ele está e a branch lida (`null` quando só se sabe pela sessão: reftable). */
export type CheckoutDaEntrega = { caminho: string; branch: string | null };

/**
 * Os checkouts secundários registrados em `<principal>/.git/worktrees` cuja branch carrega a entrega (não conta branch de task `wt/…`).
 * `ilegivel`: algum registro não se leu. `inconferidos`: registros em que o arquivo não diz a branch (repositório reftable: o `HEAD` do registro traz `refs/heads/.invalid`), então não se sabe se carregam a entrega.
 * O checkout da PRÓPRIA sessão (`raizSessao`, achado pelo ponteiro do `.git` dela e não pelo caminho que o registro guarda, que um checkout movido à mão desatualiza) conta como o que carrega a entrega quando o registro não diz a branch
 * ou quando a diz: a entrega que quem chama passa vem da branch dessa sessão. Checkout cuja pasta sumiu não conta (o git o chama de `prunable`: apagado e movido à mão não se distinguem), salvo o da própria sessão.
 */
function checkoutsDaEntrega(principal: string, entrega: string, raizSessao: string | null): { achados: CheckoutDaEntrega[]; inconferidos: number; ilegivel: boolean } {
  const achados: CheckoutDaEntrega[] = [];
  const registros = join(principal, '.git', 'worktrees');
  let nomes: string[];
  try {
    nomes = readdirSync(registros);
  } catch (e) {
    const c = (e as NodeJS.ErrnoException).code;
    return { achados, inconferidos: 0, ilegivel: c !== 'ENOENT' && c !== 'ENOTDIR' };
  }
  let ilegivel = false;
  let inconferidos = 0;
  const lerPequeno = (arquivo: string): string | null => {
    try {
      if (statSync(arquivo).size > REGISTRO_DE_WORKTREE_MAX) { ilegivel = true; return null; }
      return readFileSync(arquivo, 'utf8');
    } catch (e) {
      const c = (e as NodeJS.ErrnoException).code;
      if (c !== 'ENOENT' && c !== 'ENOTDIR') ilegivel = true;
      return null;
    }
  };
  const propria = raizSessao === null ? null : registroDaSessao(raizSessao);
  for (const n of nomes) {
    const dir = join(registros, n);
    const ponteiro = lerPequeno(join(dir, 'gitdir'));
    const head = lerPequeno(join(dir, 'HEAD'));
    if (head === null) continue;
    const minha = raizSessao !== null && propria !== null && mesmoCaminho(dir, propria) ? raizSessao : null;
    const branch = /^ref: refs\/heads\/(.+)$/m.exec(head)?.[1]?.trim() ?? null;
    if (branch === BRANCH_DO_REFTABLE) {
      if (minha !== null) achados.push({ caminho: minha, branch: null });
      else inconferidos += 1;
      continue;
    }
    // o checkout da própria sessão em HEAD solto (rebase parado) não diz a branch: conta como não conferido, nunca como ausente (o de outra sessão em HEAD solto não carrega nada)
    if (branch === null && minha !== null) inconferidos += 1;
    if (branch === null || branch.startsWith('wt/') || idDaBranch(branch, idPadraoDaEntrega(entrega)) !== entrega) continue;
    if (minha !== null) { achados.push({ caminho: minha, branch }); continue; }
    if (ponteiro === null) continue;
    const checkout = dirname(resolve(dir, ponteiro.trim()));
    if (presenca(checkout) === 'existe') achados.push({ caminho: checkout, branch });
  }
  return { achados, inconferidos, ilegivel };
}

/** Um checkout registrado (de qualquer branch) e o que ele tem da entrega: a pasta e o `plano.json`. */
export type LugarDaEntrega = { caminho: string; branch: string | null; pasta: Presenca; plano: Presenca };

/**
 * TODOS os lugares que podem ter a entrega, lidos por arquivo (sem git): cada checkout registrado em `<principal>/.git/worktrees`, de qualquer branch (a worktree de uma task `wt/…` também), e o checkout da sessão.
 * `naoConferido`: algum registro não prova o que há no checkout: `HEAD` solto (rebase parado: o que o rebase deixou na pasta não diz o que a branch tem), `refs/heads/.invalid` (reftable), `gitdir` ou `HEAD` ausente, ou a pasta que o `gitdir`
 * aponta não existe (movida ou apagada: não se distingue). Registro ou ponteiro que não se leu (ou grande demais) também é `naoConferido`, nunca "ausente". Nunca lança.
 */
export function lugaresDaEntrega(principal: string, entrega: string, raizSessao: string | null = null): { lugares: LugarDaEntrega[]; naoConferido: boolean } {
  const lugares: LugarDaEntrega[] = [];
  let naoConferido = false;
  const noCheckout = (caminho: string, branch: string | null): void => {
    const pasta = dirEntrega(caminho, entrega);
    lugares.push({ caminho, branch, pasta: presenca(pasta), plano: presenca(join(pasta, 'plano.json')) });
  };
  const sessao = raizSessao !== null && resolve(raizSessao) !== resolve(principal) ? raizSessao : null;
  const propria = sessao === null ? null : registroDaSessao(sessao);
  let sessaoVista = false;
  const registros = join(principal, '.git', 'worktrees');
  let nomes: string[] = [];
  try {
    nomes = readdirSync(registros);
  } catch (e) {
    const c = (e as NodeJS.ErrnoException).code;
    if (c !== 'ENOENT' && c !== 'ENOTDIR') naoConferido = true;
  }
  // arquivo que não abre, não existe ou passa do limite vale `null`: quem lê o trata como registro não conferido
  const lerPequeno = (arquivo: string): string | null => {
    try {
      return statSync(arquivo).size > REGISTRO_DE_WORKTREE_MAX ? null : readFileSync(arquivo, 'utf8');
    } catch {
      return null;
    }
  };
  for (const n of nomes) {
    const dir = join(registros, n);
    const ponteiro = lerPequeno(join(dir, 'gitdir'));
    const head = lerPequeno(join(dir, 'HEAD'));
    const minha = sessao !== null && propria !== null && mesmoCaminho(dir, propria) ? sessao : null;
    if (ponteiro === null) { naoConferido = true; continue; }
    // sem `HEAD`, com o `HEAD` solto (rebase parado) ou em reftable o registro não diz a branch: o que há na pasta não se prova
    const branch = /^ref: refs\/heads\/(.+)$/m.exec(head ?? '')?.[1]?.trim() ?? null;
    if (branch === null || branch === BRANCH_DO_REFTABLE) naoConferido = true;
    const checkout = minha ?? dirname(resolve(dir, ponteiro.trim()));
    if (minha === null && presenca(checkout) !== 'existe') { naoConferido = true; continue; }
    if (minha !== null) sessaoVista = true;
    noCheckout(checkout, branch === BRANCH_DO_REFTABLE ? null : branch);
  }
  if (sessao !== null && !sessaoVista) { naoConferido = true; noCheckout(sessao, null); }
  return { lugares, naoConferido };
}

/** O que o arquivo prova da branch do checkout principal: 'sim' carrega a entrega, 'nao' não carrega, 'nao_provado' o arquivo não diz a branch (reftable) ou não se lê. */
export type PrincipalCarrega = 'sim' | 'nao' | 'nao_provado';
const SHA_SOLTO_RE = /^[0-9a-f]{40,64}\s*$/;

/**
 * O checkout PRINCIPAL carrega a entrega? Lido do `HEAD` dele, sem git (a linha 1 do contrato: se carrega, o plano é o da raiz, sem escolha por data nem aviso).
 * `raizSessao` é o principal: a entrega de quem chama vem da branch dessa sessão, então carrega ('sim', sem ler). Branch de task (`wt/…`) e HEAD solto: 'nao'.
 * Repositório reftable (`refs/heads/.invalid`), `HEAD` que não abre, grande demais ou fora da forma: 'nao_provado' (nunca 'nao'): só o git diz.
 */
export function principalCarregaEntrega(principal: string, entrega: string, raizSessao: string | null = null): PrincipalCarrega {
  if (raizSessao !== null && resolve(raizSessao) === resolve(principal)) return 'sim';
  try {
    const arquivo = join(principal, '.git', 'HEAD');
    if (statSync(arquivo).size > REGISTRO_DE_WORKTREE_MAX) return 'nao_provado';
    const head = readFileSync(arquivo, 'utf8');
    const branch = /^ref: refs\/heads\/(.+)$/m.exec(head)?.[1]?.trim() ?? null;
    if (branch === null) return SHA_SOLTO_RE.test(head) ? 'nao' : 'nao_provado';
    if (branch === BRANCH_DO_REFTABLE) return 'nao_provado';
    return !branch.startsWith('wt/') && idDaBranch(branch, idPadraoDaEntrega(entrega)) === entrega ? 'sim' : 'nao';
  } catch {
    return 'nao_provado';
  }
}

/** O que `dirDoPlanoPorArquivo` diz de onde está o plano da entrega. */
export type PlanoPorArquivo = {
  /** onde o plano está (para a spec que ele aponta) e a pasta da entrega nela */
  raiz: string;
  dir: string;
  /** o `plano.json` escolhido existe e não se leu */
  planoIlegivel: boolean;
  /** sem plano na raiz, o registro das worktrees não se leu: não se sabe onde o plano está */
  registroIlegivel: boolean;
  /** os checkouts secundários que carregam a entrega, e quantos */
  secundarios: number;
  checkouts: CheckoutDaEntrega[];
  /** registros em que o arquivo não diz a branch (reftable) */
  inconferidos: number;
  /** a raiz e o único secundário têm `plano.json` */
  nosDois: boolean;
  /** o `plano.json` da raiz principal */
  naRaiz: Presenca;
  /** sem plano na raiz, não se prova de qual checkout é o plano: 2 ou mais carregam a entrega, ou há registro que o arquivo não confere */
  duvida: boolean;
};

/**
 * De onde ler o plano da entrega: o da raiz principal se ela tem `plano.json`; senão o do ÚNICO checkout secundário que carrega a entrega (a #112). Com os dois, o da raiz
 * (a escolha por data é dos scripts que podem pagar o git: limite declarado, a guarda roda a cada chamada de ferramenta e não abre processo).
 * `duvida` (só sem plano na raiz): 2 ou mais checkouts carregam a entrega, ou algum registro não diz a branch (reftable) e a própria sessão não prova que o único é o dela. Aí nenhum plano se lê (REQ-PAR-1:
 * "com 2 ou mais secundários lê da raiz principal e avisa") e quem decide por ele dá a entrega por não publicada.
 * Limite em reftable: com uma worktree de task registrada (a branch `wt/…` também sai `.invalid`) o único checkout não se prova pelo arquivo; a pergunta ao dono e a marca do dono passam avisando
 * (T12) e o Stop e o relógio acham o plano pelo git (`dirDoPlano`). `raizSessao`: a raiz do checkout da sessão, que prova o próprio registro.
 */
export function dirDoPlanoPorArquivo(principal: string, entrega: string, completo = false, raizSessao: string | null = null): PlanoPorArquivo {
  const dirP = dirEntrega(principal, entrega);
  const naRaiz = presenca(join(dirP, 'plano.json'));
  const sessao = raizSessao !== null && resolve(raizSessao) !== resolve(principal) ? raizSessao : null;
  // com o plano na raiz o registro do git só se lê a pedido (`completo`: o Stop e o relógio contam os checkouts); a guarda roda a cada chamada de ferramenta e não paga a leitura
  if (naRaiz !== 'ausente' && !completo) return { raiz: principal, dir: dirP, planoIlegivel: naRaiz === 'ilegivel', registroIlegivel: false, secundarios: 0, checkouts: [], inconferidos: 0, nosDois: false, naRaiz, duvida: false };
  const c = checkoutsDaEntrega(principal, entrega, sessao);
  const secundarios = c.ilegivel ? 0 : c.achados.length;
  const base = { planoIlegivel: false, registroIlegivel: false, secundarios, checkouts: c.ilegivel ? [] : c.achados, inconferidos: c.inconferidos, nosDois: false, naRaiz, duvida: false };
  const noUnico = c.ilegivel || c.achados.length !== 1 ? 'ausente' : presenca(join(dirEntrega(c.achados[0].caminho, entrega), 'plano.json'));
  if (naRaiz !== 'ausente') return { ...base, raiz: principal, dir: dirP, planoIlegivel: naRaiz === 'ilegivel', nosDois: noUnico !== 'ausente' };
  if (c.ilegivel) return { ...base, raiz: principal, dir: dirP, registroIlegivel: true };
  if (c.achados.length >= 2 || c.inconferidos > 0) return { ...base, raiz: principal, dir: dirP, duvida: true };
  if (c.achados.length !== 1 || noUnico === 'ausente') return { ...base, raiz: principal, dir: dirP };
  return { ...base, raiz: c.achados[0].caminho, dir: dirEntrega(c.achados[0].caminho, entrega), planoIlegivel: noUnico === 'ilegivel' };
}

/**
 * GM-37 T3 (REQ-PAR-1): a `wt` registrada sai do anel do principal quando é filho direto de `<ancora>/.harness/worktrees` (caminho antigo) ou neto dele,
 * `<entrega>/<task>`. No neto, a pasta da entrega não é worktree registrada, o 1º nome tem a forma de entrega do CLI e o 2º a de id de task, a caixa é a exata
 * do registro e nenhum link do caminho sai dele. O ramo não conta: qualquer branch, HEAD solto e rebase parado são isentos (quem corrige um conflito escreve ali).
 */
function ehIsenta(wt: string, ancora: string, registradas: string[]): boolean {
  const wts = `${ancora}/.harness/worktrees`;
  if (dirname(wt) === wts) return true;
  const entrega = dirname(wt);
  if (dirname(entrega) !== wts || !ENTREGA_DO_CLI_RE.test(basename(entrega)) || !TASK_DO_CLI_RE.test(basename(wt))) return false;
  if (registradas.includes(entrega)) return false;
  try {
    return realpathSync(wt) === wt;
  } catch {
    return false;
  }
}

/** O checkout principal da sessão, só por CLAUDE_PROJECT_DIR. Sem a variável, ou com ponteiro ilegível: null, nada é isento. */
export function ancoraDaSessao(projeto: unknown): string | null {
  const s = raizPorFs(projeto);
  if (s === null) return null;
  const p = raizPrincipal(s);
  return p === ILEGIVEL ? null : (p as string | null) ?? s;
}

const pausado = (p: { raizes: string[]; ilegivel: boolean }): boolean => p.ilegivel || p.raizes.some(existePausar);

/** GM-32 T16 (REQ-GRD-3): o conteúdo de `.harness/PAUSAR` e quem a pôs. `orquestrador` só com JSON de arquivo comum (não link) com os 3 campos; o resto é do dono. */
export type AutorDaPausa = 'orquestrador' | 'dono';
export type ConteudoDaPausa = { autor: AutorDaPausa; motivo: string | null; em: string | null };
const PAUSA_MAX = 4096;

/** Lê o arquivo da pausa de UMA raiz. Qualquer coisa que não seja JSON `{autor: 'orquestrador', motivo, em}` em arquivo comum de até 4 KB (ausente de autor, link, diretório, ilegível, formato antigo, grande) é do dono. */
export function lerPausa(raiz: string): ConteudoDaPausa {
  const dono: ConteudoDaPausa = { autor: 'dono', motivo: null, em: null };
  try {
    const caminho = join(raiz, '.harness', 'PAUSAR');
    const st = lstatSync(caminho);
    if (!st.isFile() || st.size > PAUSA_MAX) return dono;
    const o = JSON.parse(readFileSync(caminho, 'utf8')) as unknown;
    if (o === null || typeof o !== 'object' || Array.isArray(o)) return dono;
    const { autor, motivo, em } = o as Record<string, unknown>;
    if (typeof motivo !== 'string' || typeof em !== 'string') return dono;
    return { autor: autor === 'orquestrador' ? 'orquestrador' : 'dono', motivo, em };
  } catch {
    return dono;
  }
}

/**
 * De quem é a pausa que vale: `orquestrador` só se TODA pausa existente nas raízes é dele e nenhum ponteiro ficou ilegível; uma do dono, ilegível
 * ou que não se lê barra tudo. `null` = não há pausa.
 */
export function autorDaPausa(p: { raizes: string[]; ilegivel: boolean }): AutorDaPausa | null {
  const existentes = p.raizes.filter(existePausar);
  if (!p.ilegivel && existentes.length === 0) return null;
  return !p.ilegivel && existentes.every((r) => lerPausa(r).autor === 'orquestrador') ? 'orquestrador' : 'dono';
}

/** A única ferramenta que o subagent ainda usa sob pausa: devolver o relatório (nome exato). */
const HANDBACK = 'SubagentHandback';
const SOMBRA_AGENTE = 'gabarito-mestre:gabarito-sombra';

/** Sob pausa: `Agent`/`Task` a todos; qualquer ferramenta a subagent, salvo a de devolver o relatório. O orquestrador segue a guarda normal nas outras. */
const negaPorPausa = (entrada: EntradaHook): boolean =>
  entrada.tool_name === 'Agent' || entrada.tool_name === 'Task' || (ehSubagent(entrada) && entrada.tool_name !== HANDBACK);

/**
 * Na pausa do orquestrador (e só nela) a Sombra roda e lê: o `Agent`/`Task` da Sombra pedido pelo orquestrador (o resto do despacho segue para `negaSombra`)
 * e `Read`, `Grep` e `Glob` do subagent de tipo exato `gabarito-mestre:gabarito-sombra`, as 3 ferramentas dela. Nada mais passa, e os anéis de segredo valem.
 */
function sombraPassaNaPausa(entrada: EntradaHook, autor: AutorDaPausa | null): boolean {
  if (autor !== 'orquestrador') return false;
  if (entrada.tool_name === 'Agent' || entrada.tool_name === 'Task') {
    const tipo = (entrada.tool_input as Record<string, unknown>).subagent_type;
    return !ehSubagent(entrada) && typeof tipo === 'string' && SOMBRA_TIPO_RE.test(tipo);
  }
  return (entrada.tool_name === 'Read' || entrada.tool_name === 'Grep' || entrada.tool_name === 'Glob') && ehSubagent(entrada) && entrada.agent_type === SOMBRA_AGENTE;
}

// ---------------------------------------------------------------------------------------------------------------
// sessão de vaga sem posse só lê (GM-31 T5, REQ-SES-1)

/**
 * Com `GABARITO_VAGA_TOKEN` a sessão é de uma vaga e só trabalha quando `podeTrabalhar` (a tabela de identidade de `vaga.ts`: a dona, pelo
 * processo). Cópia, filho com o token, sessão ainda sem confirmação e posse ilegível (inclusive pasta de estado que não se lê) só leem: `Read`,
 * `Grep`, `Glob` e `Bash` que seja EXATAMENTE `pwd`, `ls [caminho]`, `git status` ou `git branch --show-current`, sem nada além de letras, dígitos
 * e `._/@+-` no caminho (nenhum `; & | < > $ ( )`, crase, aspas, quebra de linha nem flag). O resto é negado: escrita, `Agent`, `Monitor`, `mcp__*` e
 * ferramenta desconhecida. Sem token `podeTrabalhar` devolve `true` sem tocar o disco (T4), então nada muda. A mensagem nunca cita o token nem a pasta de estado.
 */
const MSG_VAGA = 'sessão de vaga sem posse confirmada: só leitura (Read, Grep, Glob, pwd, ls, git status, git branch --show-current). Vaga presa ou ilegível: a regente a solta com `sessao recuperar <apelido>`';
const FERRAMENTAS_DE_LEITURA = new Set(['Read', 'Grep', 'Glob']);
const BASH_DE_LEITURA_RE = /^(?:pwd|git status|git branch --show-current|ls(?: [A-Za-z0-9._/@+][A-Za-z0-9._/@+-]*)?)$/;
const BASH_DE_LEITURA_MAX = 1024;

function leituraDeVaga(entrada: EntradaHook): boolean {
  if (FERRAMENTAS_DE_LEITURA.has(entrada.tool_name)) return true;
  if (entrada.tool_name !== 'Bash') return false;
  const comando = (entrada.tool_input as Record<string, unknown>).command;
  return typeof comando === 'string' && comando.length <= BASH_DE_LEITURA_MAX && BASH_DE_LEITURA_RE.test(comando);
}

const COM_TOKEN_DE_VAGA = (): boolean => typeof process.env.GABARITO_VAGA_TOKEN === 'string' && process.env.GABARITO_VAGA_TOKEN.trim() !== '';

/**
 * `vaga.js` só é carregado com token (carga preguiçosa): sem token a guarda nem o abre, então um `vaga.js` ausente ou que lança na carga não derruba quem
 * não usa vaga. Com token, carga que falha é recusa (`false`): a guarda nunca sai sem decisão por causa dele. Dentro de `src/` o módulo é `.ts`, no `dist` é `.js`.
 */
async function podeTrabalharNaVaga(): Promise<boolean> {
  if (!COM_TOKEN_DE_VAGA()) return true;
  try {
    const ext = import.meta.url.endsWith('.ts') ? 'ts' : 'js';
    const v = (await import(`./vaga.${ext}`)) as { podeTrabalhar: (env: NodeJS.ProcessEnv) => boolean };
    return v.podeTrabalhar(process.env) === true;
  } catch {
    return false;
  }
}

async function negaVaga(entrada: EntradaHook): Promise<string | null> {
  if (leituraDeVaga(entrada)) return null;
  if (!(await podeTrabalharNaVaga())) return MSG_VAGA;
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// entrega só pelo orquestrador e prompt da Sombra (GM-11 T12, REQ-ENT-2, REQ-SOM-4)

/**
 * Posição: depois da pausa, ANTES do `return` de `classificavel` (`Monitor` e qualquer ferramenta com `command` rodam shell sem passar
 * pela classificação). Ordem: entrega, registro da conversa, depois Sombra. "Passa" = segue o fluxo normal (`decidir`); esta guarda nunca devolve `allow`.
 *
 * LIMITES DECLARADOS. (1) Entrega: `agent_id` presente + qualquer ferramenta com `tool_input.command` em texto cujo valor, em caixa baixa e
 * sem `'`, `"`, `\` e `` ` ``, contém `entrega.mjs` ⇒ `deny`, salvo a CITAÇÃO (REQ-SEG-1, spec :205, citação passa, execução nega): o comando inteiro é
 * leitura (`leituraPura`: `cat`, `grep`, `sed -n`, `wc`, `git add`…, filtro depois de `|`, sem redirecionar para arquivo) e passa. Rodar o script, em qualquer forma,
 * e a leitura ligada a shell ou a arquivo seguem negados. Nome montado por glob, variável ou em tempo de execução (`entr*.mjs`, `$X`,
 * `'entrega'+'.mjs'`) não casa. (2) Sombra: `SendMessage` a um agente Sombra vivo e agente de outro tipo com o brief e a hipótese passam (a guarda não sabe o tipo
 * do agente pelo id); `registrar` confia na transcrição do orquestrador (P1b D7-8). (3) Corrida: `registrar` entre o `perguntar` e o `Agent`
 * fecha a consulta e a guarda nega o despacho: lado seguro.
 */
const MSG_ENTREGA = 'entrega só pelo orquestrador';
const MSG_ESTADO = 'registro da conversa só pelo orquestrador (vale também para fila, vaga e sessão: os comandos decidido, fila, vaga e sessao são do orquestrador)';
const MSG_PROMPT = 'Sombra só com o prompt devolvido por sombra.mjs perguntar';
const MSG_MODELO = 'Sombra só em Opus (D3)';
const MSG_SEM_CONSULTA = 'Sombra: sem consulta aberta para este prompt (rode sombra.mjs perguntar)';
const MSG_ILEGIVEL = 'Sombra: diário ilegível; nada conferido';
const MSG_FORA_DE_ORDEM = 'Sombra: diário fora de ordem; nada conferido';
const SOMBRA_TIPO_RE = /(^|:)gabarito-sombra$/i;
const CAMINHO_SOMBRA_RE = /\.harness\/entregas\/([A-Z]+-\d+)\/sombra\/([0-9a-f]{64})\.md/;
const FAMILIAS_MODELO = ['haiku', 'sonnet', 'opus', 'fable'] as const;
const NIVEL_OPUS = 2;

/** Família = 1ª de `haiku|sonnet|opus|fable` contida no nome em caixa baixa; desconhecida (ou não texto) conta como abaixo de opus. */
function modeloAbaixoDeOpus(m: unknown): boolean {
  if (typeof m !== 'string') return true;
  const baixo = m.toLowerCase();
  const i = FAMILIAS_MODELO.findIndex((f) => baixo.includes(f));
  return i < NIVEL_OPUS;
}

/**
 * Normalização única das duas regras de shell (script de entrega e comandos de estado do loop): tira a continuação (`\` + quebra de linha),
 * o `$` antes de aspas (`$'x'`), as aspas, a barra invertida e a crase, e baixa a caixa. A continuação sai ANTES da barra, senão `fi\` + quebra
 * + `la` ficaria partido.
 */
export function normalizarComando(comando: string): string {
  return comando
    .replace(/\\\r?\n/g, '')
    .replace(/\$(?=['"])/g, '')
    .replace(/['"\\`]/g, '')
    .toLowerCase();
}

function negaEntrega(entrada: EntradaHook): string | null {
  if (!ehSubagent(entrada)) return null;
  const comando = (entrada.tool_input as Record<string, unknown>).command;
  if (typeof comando !== 'string') return null;
  if (!normalizarComando(comando).includes('entrega.mjs')) return null;
  return leituraPura(comando, true) ? null : MSG_ENTREGA;
}

/**
 * GM-26 T6 (REQ-POU-1) e GM-31 T2 (REQ-SEG-1): `loop.mjs decidido` e a família `loop.mjs fila|vaga|sessao` gravam estado da conversa, da fila
 * ou da vaga; só o orquestrador os roda. Mesma normalização de `negaEntrega` (`normalizarComando`), depois `loop.mjs` (sem letra, dígito, `_`
 * nem `-` antes: `fumaca-loop.mjs` não casa), espaço em branco (tab e quebra de linha incluídos) e o subcomando como palavra inteira.
 * A regra nega a família e libera só a leitura (`fila listar`, `vaga listar`). Listar os subcomandos negados não basta: `lerArgs` aceita flag
 * antes do posicional e `loop.mjs sessao --assunto x abrir a` escaparia; subcomando novo já nasce negado. `--sessao` de `proxima` não casa
 * (a regra exige `sessao` logo depois de `loop.mjs`).
 * Acima de `TETO_COMANDO` não há regex: o veredito é por presença de `loop.mjs` e de uma das palavras como palavra inteira, em qualquer
 * posição (o corte não esconde o comando); `fila.ts` e `--sessao` não contam.
 * A barra invertida vale de duas formas e o comando é negado se qualquer uma casa: apagada, como o shell faz (`lo\op.mjs decidido`), e como
 * separador de caminho (`scripts\loop.mjs decidido`, onde apagar a barra colaria `scripts` em `loop.mjs`). `fumaca-loop.mjs` não casa em nenhuma.
 * Limite declarado: nome montado por glob, variável ou em tempo de execução, e forma com algo entre `loop.mjs` e o subcomando (um
 * redirecionamento como `loop.mjs 2>/dev/null fila resolver`), não casam. Também não casam as chaves (`loop.mjs {fila,x} resolver`), o `xargs`
 * (`echo fila resolver | xargs node loop.mjs`) e os argumentos em lista (`set -- fila resolver; node loop.mjs "$@"`, `"${args[@]}"`): o
 * subcomando só aparece depois da expansão do shell, que a guarda não faz. Citação (REQ-SEG-1, spec :205): `pisoNega` deixa passar as 3 formas de leitura e
 * nega o resto; o que o piso nega fica negado a subagent (limite declarado: `export`, atribuição, `time`, `timeout`, `find`, `$VAR`, `$(…)` e heredoc junto
 * da citação). `proxima`, `anotar` e a leitura não entram.
 */
const COMANDO_DE_ESTADO_RE = /(?<![\w-])loop\.mjs\s+(?:decidido(?![\w-])|(?:fila|vaga|sessao)(?![\w.-])(?!\s+listar(?![\w-])))/;
const PALAVRA_DE_ESTADO_RE = /(?<![\w-])(?:decidido(?![\w-])|(?:fila|vaga|sessao)(?![\w.-]))/;

export function comandoDeEstado(comando: string): boolean {
  const t = normalizarComando(comando);
  if (comando.length > TETO_COMANDO) return t.includes('loop.mjs') && PALAVRA_DE_ESTADO_RE.test(t);
  if (COMANDO_DE_ESTADO_RE.test(t)) return true;
  // 2ª leitura: a barra invertida como separador de caminho (a continuação de linha já saiu antes)
  return COMANDO_DE_ESTADO_RE.test(normalizarComando(comando.replace(/\\\r?\n/g, '').replace(/\\/g, '/')));
}

// ---------------------------------------------------------------------------------------------------------------
// lista fechada por papel (GM-27 T1, REQ-SEG-1)

/**
 * Subagent só roda dos scripts de estado o que a lista do papel diz; tudo fora dela nasce negado. Vale para toda ferramenta com `command` cujo texto CRU INTEIRO cita
 * um script coberto (nunca só os segmentos: um comentário falso esconderia a citação). Ordem:
 * 1) o piso da 2.7.2 (`comandoDeEstado` e a menção ao script de entrega) nega, e só as 3 formas de citação saem dele;
 * 2) o comando cabe na GRAMÁTICA FECHADA de `aneis.ts` (`reconhecer`), com 1ª palavra numa lista de nomes sem caminho: o que está fora dela (`$`, crase, parênteses,
 *    chaves, glob, `#`, heredoc, `&`, redirecionamento no meio…) é negado, em vez de a guarda interpretar shell;
 * 3) por pipeline (`|`): o segmento que cita está na lista de LEITURA (`cat`, `git add`…) ou passa pelo papel (`loop.mjs fila listar`…). Com leitura, o pipeline inteiro
 *    precisa estar na lista; com papel, o resto do pipeline só precisa do nome em A ou B (`painel estado | jq .`). Se o pipeline que cita redireciona para algo que não
 *    seja `/dev/null`, todos os segmentos do comando precisam estar na lista (`cd <literal>` é neutro).
 * A leitura nunca vence o piso. GM-33 T47 (REQ-SEG-1, spec :205, citação passa, execução nega): `cut`, `sort`, `uniq`, `tr` e `jq` passam como filtro depois do `|` (lista fechada em
 * `filtroOk`), `git grep` e `git ls-files` entram na leitura (sem `-O`, nem agrupado, nem `--open-files-in-pager`), e a gramática de LEITURA de `reconhecer` (`{ leitura: true }`) aceita o
 * glob nu em `cat`, `head`, `tail`, `wc`, `ls` e `grep` e, em aspas duplas, o `$` que não inicia expansão e `\"`, só quando todo segmento é leitura (`soLeitura`). LIMITE DECLARADO:
 * `export`, atribuição, `time`, `timeout`, `find`, `echo`, `$VAR`, `${…}`, `$(…)`, crase e heredoc junto da citação seguem negados (a MA-5 mediu 62 comandos só por eles); o redirecionamento de
 * uma leitura para arquivo de texto (`.txt`, `.patch`, `.md`, `.json`, `.log`), sem filtro no pipeline, segue como era (a regra b só olha o pipeline que cita), salvo `git grep` e `git ls-files`, que a regra b não aceita com redirecionamento para arquivo. GM-34 T7: o alvo que o node roda (`.js`, `.mjs`, `.cjs`, `.ts`, `.mts`, `.cts`) ou sem extensão nega no pipeline que cita; o `.txt` com o script copiado dentro (renomeado em OUTRA chamada) segue fora. Outro LIMITE DECLARADO: copiar o script para outro nome e rodá-lo em OUTRA chamada, alias ou `PATH` trocado antes continuam fora da guarda.
 */
const MSG_PAPEL = 'comando fora da lista do papel: subagent só lê (consulta); `mutar` é do revisor, `mutacoes` do implementador e `recibo --de` dos dois, só na própria worktree; o resto é do orquestrador. A cópia do CLI em desenvolvimento roda só por `node --test`. Fora da gramática da guarda ($, crase, parênteses, chaves, glob, #, heredoc, & de segundo plano) nada passa junto da citação: use aspas simples, vários `-m` na mensagem de commit (nunca heredoc nem $(…)) ou dois comandos';
const MSG_RETOMAR = 'abrir outro claude para retomar (/gabarito retomar) só pelo orquestrador, com a confirmação do dono';
const NOMES_COBERTOS = ['pausa-dono', 'comando-dono', 'aprovar-spec', 'emenda-dono', 'liberar-teto', 'uso-subagent', 'cartao-sessao', 'painel-medir', 'stop-loop', 'responder', 'relogio', 'painel', 'pausa', 'sombra', 'loop'];
const COBERTO_RE = new RegExp(`(?<![\\w-])(?:${NOMES_COBERTOS.join('|')})\\.mjs(?![\\w-]|\\.\\w)`);
const COBERTO_BASE_RE = new RegExp(`^(${NOMES_COBERTOS.join('|')})\\.mjs$`);

/** O texto cita um script coberto? Duas leituras, como `comandoDeEstado`: a barra invertida apagada e a barra como separador de caminho. */
function citaCoberto(texto: string): boolean {
  return COBERTO_RE.test(normalizarComando(texto)) || COBERTO_RE.test(normalizarComando(texto.replace(/\\\r?\n/g, '').replace(/\\/g, '/')));
}

const SEGURO_RE = /^[A-Za-z0-9._/:@=+,-]+$/;
/** Nomes que o piso trata como interpretador: com a citação, o comando não é uma das 3 formas. */
const INTERPRETES = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'csh', 'tcsh', 'node', 'nodejs', 'bun', 'deno', 'python', 'python2', 'python3', 'perl', 'ruby', 'php', 'lua', 'osascript', 'eval', 'exec', 'source', '.', 'xargs', 'env', 'awk', 'gawk', 'nice', 'timeout', 'sudo', 'npx', 'tsx']);
/** A: leitura (com os limites de `ehLeitura`). B: vizinhos que não mudam o estado do shell. Nome novo entra por emenda, com caso no corpus. */
const NOMES_A = new Set(['git', 'node', 'cat', 'head', 'tail', 'wc', 'nl', 'ls', 'diff', 'cmp', 'grep', 'rg', 'sed']);
const NOMES_B = new Set(['cd', 'pwd', 'echo', 'true', 'false', 'node', 'npm', 'git', 'mkdir', 'sleep', 'jq', 'sort', 'uniq', 'cut', 'tr']);

const baseDe = (t: string): string => t.slice(t.lastIndexOf('/') + 1);
const nomeDoScript = (t: string): string | null => {
  const b = normalizarComando(t.replace(/\\/g, '/'));
  const m = COBERTO_BASE_RE.exec(baseDe(b));
  return m ? m[1] : null;
};
/** Na posição do NOME do comando: `X=/loop.mjs aprendizados` atribui `X` e executa `aprendizados`; um nome com `=` nunca é o script nem um nome da lista. */
const scriptNoNome = (t: string): string | null => (t.includes('=') ? null : nomeDoScript(t));
/** O nome (sem caminho) está em A ou B, ou é o próprio script coberto executado direto. */
const nomeOk = (s: SegG): boolean => NOMES_A.has(s.nome) || NOMES_B.has(s.nome) || scriptNoNome(s.nome) !== null;
const citaSeg = (s: SegG): boolean => citaCoberto(s.cru);
const redirArquivo = (s: SegG): boolean => s.redirs.some((r) => r.alvo !== null && r.alvo !== '/dev/null');
/** GM-34 T7 (REQ-SEG-1): extensão que o `node` roda (`.js`, `.mjs`, `.cjs`, `.ts`, `.mts`, `.cts`, em qualquer caixa) ou nenhuma (nome sem extensão, nome oculto, `x.`): `.txt`, `.patch`, `.md`, `.json` e `.log` são texto, e leitura passa (spec :204). */
const NODE_RODA_RE = /^(?:\.?|\.[cm]?[jt]s)$/i;
/** Redireciona para arquivo (não `/dev/null`) que o node roda ou que não diz o que é: sobrescrever o script coberto ou criar a cópia executável prepara a execução. */
const redirNodeRoda = (s: SegG): boolean => s.redirs.some((r) => typeof r.alvo === 'string' && r.alvo !== '/dev/null' && NODE_RODA_RE.test(posix.extname(r.alvo)));

/** As 3 formas de citação que saem do piso (cada uma, isolada): `git commit -m <texto>`, `ls <caminho>` + quebra de linha, `grep`/`rg` sem `--pre`. */
function formaDeCitacao(s: SegG): boolean {
  if (s.atribuicao) return false;
  if (s.nome === 'git') return s.args.length === 3 && s.args[0] === 'commit' && s.args[1] === '-m';
  if (s.nome === 'ls') return s.args.length === 1;
  if (s.nome === 'grep' || s.nome === 'rg') return !flagDeLeituraProibida(s);
  return false;
}
const flagDeLeituraProibida = (s: SegG): boolean => s.args.some((a) => a.startsWith('--pre') || a.startsWith('--hostname-bin') || (s.nome === 'rg' && (a === '--search-zip' || /^-[a-zA-Z]*z/.test(a))));

/** `true` = o piso nega. A leitura de citação só vale com o comando inteiro simples: dentro da gramática (sem `$`, `<`, `&` de segundo plano…), sem `|` nem `>` e sem interpretador em segmento nenhum. */
function pisoNega(comando: string): boolean {
  if (!comandoDeEstado(comando)) return false;
  if (/[|>]/.test(comando)) return true;
  const segs = reconhecer(comando);
  if (segs === null) return true;
  if (segs.some((t) => !t.atribuicao && (!nomeOk(t) || INTERPRETES.has(baseDe(t.nome))))) return true;
  const resto = segs.filter((t) => !formaDeCitacao(t)).map((t) => t.cru).join('\n');
  return segs.every((t) => !formaDeCitacao(t)) || comandoDeEstado(resto);
}

/** `cd -`, `cd -P`, `cd +0`: o shell entende opção ou pilha de diretórios, não um caminho; fora do literal. */
const ehOpcaoDeCd = (a: string): boolean => a.startsWith('-') || a.startsWith('+');

/** `grep` e `ls-files` só leem; `grep -O`/`--open-files-in-pager` chama programa e `flagGitProibida` o nega. */
const GIT_LEITURA = new Set(['add', 'diff', 'log', 'show', 'status', 'grep', 'ls-files']);
const GIT_LITERAL_RE = /^[^$*?[\]{}`\u0001~-][^$*?[\]{}`\u0001]*$/;

/** Flag de `git` que chama programa (`--ext-diff`, `--textconv`, `-O`) ou escreve arquivo (`--output`); o git aceita prefixo único de opção longa, então o prefixo conta. */
function flagGitProibida(a: string, grep: boolean): boolean {
  // `git grep`: `-O` sozinho, colado ao pager (`-Ovim`) ou agrupado (`-nO`) chama programa. Nos outros subcomandos `-O` é só a flag inicial (`-O<arquivo-de-ordem>`) e o `O` dentro do
  // texto de `-SFOO` ou `-GTODO` é padrão de busca, não flag: o agrupado só vale para o grep
  if (grep ? /^-(?!-)[^=]*O/.test(a) : /^-O/.test(a)) return true;
  if (!a.startsWith('--') || a === '--') return false;
  const f = a.split('=')[0];
  return f.length >= 3 && ('--ext-diff'.startsWith(f) || '--textconv'.startsWith(f) || '--output'.startsWith(f) || '--open-files-in-pager'.startsWith(f));
}

/** `git grep` ou `git ls-files`, com ou sem `-C <dir>`: os dois nomes que a T47 pôs na leitura. */
function ehGitDeBusca(s: SegG): boolean {
  if (s.nome !== 'git') return false;
  const sub = s.args[0] === '-C' ? s.args[2] : s.args[0];
  return sub === 'grep' || sub === 'ls-files';
}

const SED_FAIXA_RE = /^(?:\d+|\$)(?:,(?:\d+|\$))?p$/;

/** O segmento está na lista fechada de leitura? (Os redirecionamentos são julgados pelo pipeline, não aqui.) */
function ehLeitura(s: SegG): boolean {
  if (s.atribuicao) return false;
  const args = s.args;
  switch (s.nome) {
    case 'cat': case 'head': case 'tail': case 'wc': case 'nl': case 'ls': case 'diff': case 'cmp':
      return true;
    case 'grep': case 'rg':
      return !flagDeLeituraProibida(s);
    case 'sed':
      return args[0] === '-n' && args.length >= 2 && SED_FAIXA_RE.test(args[1]) && args.slice(2).every((a) => !a.startsWith('-'));
    case 'node':
      return args[0] === '--check' && args.slice(1).every((a) => !a.startsWith('-'));
    case 'git': {
      let i = 0;
      if (args[0] === '-C') {
        if (args.length < 3 || !GIT_LITERAL_RE.test(args[1])) return false;
        i = 2;
      }
      const sub = args[i];
      const resto = args.slice(i + 1);
      if (sub === 'commit') return resto.length >= 2 && resto.every((a, k) => (k % 2 === 0 ? a === '-m' : true));
      if (!GIT_LEITURA.has(sub)) return false;
      return !resto.some((a) => flagGitProibida(a, sub === 'grep'));
    }
    default:
      return false;
  }
}

type Papel = 'revisor' | 'implementador' | 'outro';
const papelDe = (e: EntradaHook): Papel => (e.agent_type === 'gabarito-mestre:gabarito-revisor' ? 'revisor' : e.agent_type === 'gabarito-mestre:gabarito-implementador' ? 'implementador' : 'outro');

const realOu = (c: string): string => {
  try {
    return realpathSync(c);
  } catch {
    return c;
  }
};

/** Onde o cwd está: a raiz da worktree, a task e, no caminho `<entrega>/<task>`, a entrega. */
type LocalDaWorktree = { raiz: string; tarefa: string; entrega: string | null };

/**
 * GM-37 T3: a worktree em que o `cwd` está (já com os links resolvidos), achada pelo registro do git (ponteiro `gitdir`), nunca pelo nome da pasta.
 * `<wts>/<x>` registrada: a antiga, task `<x>` (um id de task pode ter a forma de entrega). Senão `<wts>/<x>/<y>` registrada: a da entrega `<x>`, task `<y>`.
 * `<wts>/<x>` sem registro e sem worktree registrada dentro: pasta comum, como hoje (task `<x>`). Pasta de entrega, com worktree registrada dentro,
 * nunca vale como worktree antiga.
 */
function localDaWorktree(c: string, ancora: string): LocalDaWorktree | null {
  const wts = `${realOu(ancora)}/.harness/worktrees`;
  if (!c.startsWith(`${wts}/`)) return null;
  const [x, y] = c.slice(wts.length + 1).split('/');
  if (!NOME_DE_PASTA_RE.test(x)) return null;
  const registradas = worktreesRegistradas(ancora);
  const antiga = `${wts}/${x}`;
  if (registradas.includes(antiga)) return { raiz: antiga, tarefa: x, entrega: null };
  if (y !== undefined && NOME_DE_PASTA_RE.test(y) && registradas.includes(`${antiga}/${y}`)) return { raiz: `${antiga}/${y}`, tarefa: y, entrega: x };
  // pasta de entrega (ou o mesmo nome em outra caixa: disco que não separa caixa): nunca é a worktree antiga de uma task
  const baixo = antiga.toLowerCase();
  if (registradas.some((r) => r.toLowerCase() === baixo || r.toLowerCase().startsWith(`${baixo}/`))) return null;
  return { raiz: antiga, tarefa: x, entrega: null };
}

/**
 * O ramo em que o checkout `raiz` está (`.git` arquivo, `HEAD` do `gitdir`), ou `null`. Com HEAD solto por rebase parado (conflito), o ramo que o rebase
 * refaz: `rebase-merge/head-name` ou `rebase-apply/head-name` do `gitdir`. HEAD solto sem rebase: `null`.
 */
function ramoDaWorktree(raiz: string): string | null {
  try {
    const m = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(join(raiz, '.git'), 'utf8'));
    if (m === null) return null;
    const gitdir = isAbsolute(m[1]) ? m[1] : resolve(raiz, m[1]);
    const h = /^ref:\s*refs\/heads\/(.+?)\s*$/m.exec(readFileSync(join(gitdir, 'HEAD'), 'utf8'));
    if (h !== null) return h[1];
    for (const d of ['rebase-merge', 'rebase-apply']) {
      let nome: string;
      try { nome = readFileSync(join(gitdir, d, 'head-name'), 'utf8'); } catch { continue; }
      const r = /^refs\/heads\/(.+?)\s*$/.exec(nome.trim());
      if (r !== null) return r[1];
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Só no caminho `<entrega>/<task>`: a entrega do caminho tem de ser a do comando. `--entrega <e>` ou `--entrega=<e>` (1 vez); sem a flag, a entrega do
 * ramo `wt/<entrega>-<task>` da worktree. Qualquer dúvida (flag repetida ou sem valor, ramo de outra forma, HEAD solto) não é a mesma.
 */
function entregaDoComando(l: LocalDaWorktree, extras: string[]): boolean {
  if (l.entrega === null) return true;
  const flags = extras.map((a, i) => ({ a, i })).filter(({ a }) => a === '--entrega' || a.startsWith('--entrega='));
  if (flags.length > 1) return false;
  if (flags.length === 1) {
    const { a, i } = flags[0];
    const valor = a === '--entrega' ? extras[i + 1] : a.slice('--entrega='.length);
    return valor === l.entrega;
  }
  return ramoDaWorktree(l.raiz) === `wt/${l.entrega}-${l.tarefa}`;
}

/** `loop mutacoes <T>`: só de dentro da worktree da task, `<raiz>/.harness/worktrees/<T>` ou `<raiz>/.harness/worktrees/<entrega>/<T>` (o `cwd` da chamada, ou o de um `cd` literal antes). */
function worktreeDaTask(cwd: string | null, ancoraDe: () => string | null, tarefa: string | undefined, extras: string[]): boolean {
  const ancora = ancoraDe();
  if (cwd === null || ancora === null || tarefa === undefined || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(tarefa)) return false;
  const c = realOu(cwd);
  const l = localDaWorktree(c, ancora);
  if (l === null || l.tarefa !== tarefa) return false;
  return entregaDoComando(l, extras);
}

/**
 * GM-33 T23 (REQ-CTX-1): `loop recibo --de <json>` é do implementador e do revisor, só com o caminho DENTRO da worktree em que a chamada roda (o `cwd`, ou o de um `cd` literal antes):
 * o caminho, normalizado e depois de seguir os links, fica sob a worktree do `cwd` (`<raiz>/.harness/worktrees/<T>` ou, GM-37, `<entrega>/<T>` com a entrega do ramo). Forma única: `recibo --de <caminho>`; `--mensagem` (do orquestrador),
 * `--de=…`, outro argumento e a falta do caminho não passam. O comando só lê e imprime: não grava nada.
 */
function reciboDaPropriaWorktree(cwd: string | null, ancoraDe: () => string | null, args: string[]): boolean {
  if (args.length !== 2 || args[0] !== '--de') return false;
  const ancora = ancoraDe();
  if (cwd === null || ancora === null) return false;
  const c = realOu(cwd);
  const l = localDaWorktree(c, ancora);
  if (l === null || !entregaDoComando(l, [])) return false;
  const base = l.raiz;
  const alvo = args[1].startsWith('/') ? posix.normalize(args[1]) : posix.resolve(c, args[1]);
  const dentro = (p: string): boolean => p.startsWith(`${base}/`);
  return dentro(alvo) && dentro(realDoMaisFundo(alvo));
}

/** `realpath` do caminho, mesmo que o arquivo ainda não exista: resolve os links do ancestral mais fundo que existe e põe o resto de volta. */
function realDoMaisFundo(p: string): string {
  let atual = p;
  const resto: string[] = [];
  while (atual !== '/' && atual !== '.') {
    try {
      return posix.join(realpathSync(atual), ...resto);
    } catch {
      try {
        lstatSync(atual);
        return '/?link-que-nao-resolve'; // existe e não resolve (link pendurado): o alvo dele pode aparecer depois, fora da worktree
      } catch { /* não existe: sobe um nível */ }
      resto.unshift(posix.basename(atual));
      atual = posix.dirname(atual);
    }
  }
  return p;
}

/** O segmento cita um script coberto e o token logo depois dele está na lista do papel? */
function papelPermite(s: SegG, papel: Papel, cwd: string | null, ancora: () => string | null): boolean {
  // atribuição e redirecionamento para arquivo não chegam aqui como permitidos: a regra b de `negaLista` (todos os segmentos na lista de leitura) e `scriptNoNome` os negam
  let script: string | null;
  let resto: string[];
  if (s.nome === 'node') {
    script = s.args.length > 0 ? nomeDoScript(s.args[0]) : null;
    resto = s.args.slice(1);
  } else {
    script = scriptNoNome(s.nome);
    resto = s.args;
  }
  if (script === null || resto.some((a) => nomeDoScript(a) !== null || !SEGURO_RE.test(a))) return false;
  const [sub, ...mais] = resto;
  if (script === 'pausa') return resto.length === 0;
  if (script === 'painel') return sub === 'texto' || sub === 'estado';
  if (script !== 'loop') return false;
  if (sub === 'aprendizados') return !mais.some((a) => a.startsWith('--exportar'));
  if (sub === 'fila' || sub === 'vaga') return mais[0] === 'listar';
  if (sub === 'mutar') return papel === 'revisor';
  if (sub === 'mutacoes') return papel === 'implementador' && worktreeDaTask(cwd, ancora, mais[0], mais.slice(1));
  if (sub === 'recibo') return papel !== 'outro' && reciboDaPropriaWorktree(cwd, ancora, mais);
  return false;
}

const ehDir = (p: string): boolean => {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
};

/**
 * Diretório corrente de cada segmento. Só se segue UM `cd` literal e existente, que seja o 1º segmento e esteja ligado por `&&` ao que vem depois; o que vem
 * ligado por `&&` ou `|` continua nele, e um `;`, `||` ou quebra de linha (o `cd` pode ter falhado) ou qualquer outro `cd` deixam o diretório DESCONHECIDO (`null`).
 */
function cwdsDe(segs: SegG[], inicial: string | null): Array<string | null> {
  const out: Array<string | null> = [];
  let atual = inicial;
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    out.push(atual);
    if (s.nome === 'cd') {
      const d = s.args.length === 1 && !ehOpcaoDeCd(s.args[0]) ? s.args[0] : null;
      const alvo = d === null ? null : d.startsWith('/') ? posix.normalize(d) : atual === null ? null : posix.resolve(atual, d);
      atual = i === 0 && s.sep === '&&' && alvo !== null && ehDir(alvo) ? alvo : null;
    } else if (s.sep !== '&&' && s.sep !== '|') {
      atual = null;
    }
  }
  return out;
}

/** `cd <caminho literal>` solto: neutro na leitura do comando inteiro. */
const ehCdLiteral = (s: SegG): boolean => s.nome === 'cd' && s.args.length === 1 && !ehOpcaoDeCd(s.args[0]) && s.redirs.length === 0;

/**
 * Filtro de leitura depois do `|` (GM-33 T47, REQ-SEG-1): `cut`, `sort`, `uniq`, `tr` e `jq` só transformam o que recebem. Cada nome tem uma lista fechada do que não escreve nem executa;
 * o que fica fora dela nega, e redirecionar para arquivo nega em qualquer um. `sort`: só flags de ordem em grupo (`-nr`, `-u`, `-k2`, `-t:`; `-k 2` e `-t :` com o argumento solto), as formas longas inócuas por EXTENSO (`--reverse`,
 * `--numeric-sort`…) e nenhuma outra: nunca `-o`, `--output`, `--compress-program`, `-T`, nem opção longa abreviada (o prefixo `--out` ou `--comp` também escreve ou executa, e
 * `--rev` fica negado: limite declarado, a lista é fechada). `uniq`: sem operando (o 2º posicional é o arquivo de saída), flags curtas e `--count`, `--repeated`, `--unique`,
 * `--ignore-case`. `jq`: sem `env`/`ENV` como nome solto (despeja o ambiente; `.env` é campo e passa), `include`/`import`/`modulemeta` (carregam módulo), `--rawfile`, `--slurpfile`,
 * `--from-file`, `--library-path` (nome inteiro ou prefixo), `-f` e `-L` (leem ou carregam arquivo à escolha).
 */
const FILTROS = new Set(['cut', 'sort', 'uniq', 'tr', 'jq']);
const SORT_FLAGS_RE = /^-(?:[nrufbdgMhVsz]+|k[0-9][0-9.,]*[nrbfdghMV]*|t[:,./])$/;
const SORT_LONGAS = new Set(['--reverse', '--numeric-sort', '--general-numeric-sort', '--human-numeric-sort', '--month-sort', '--version-sort', '--unique', '--ignore-case', '--ignore-leading-blanks', '--dictionary-order', '--ignore-nonprinting', '--stable', '--zero-terminated']);
const SORT_CHAVE_RE = /^[0-9][0-9.,]*[nrbfdghMV]*$/;
const UNIQ_FLAGS_RE = /^(?:-(?:[cdiu]+|[fsw][0-9]+)|--(?:count|repeated|unique|ignore-case))$/;
/** O nome inteiro, ou um prefixo de pelo menos 3 caracteres (`--l`), de uma opção longa do `jq` que carrega arquivo. */
const jqLongaProibida = (a: string): boolean => {
  if (!a.startsWith('--')) return false;
  const f = a.split('=')[0];
  return f.length >= 3 && ['--rawfile', '--slurpfile', '--from-file', '--library-path'].some((n) => n.startsWith(f));
};
const JQ_PROIBIDO_RE = /^-[A-Za-z]*[fL]|(?<![\w]|(?<!\.)\.)(?:env|ENV|include|import|modulemeta)(?![\w])/;
/** `sort`: só flags de ordem; `-k` e `-t` aceitam o argumento solto (`-k 2`, `-t :`). */
function sortOk(args: string[]): boolean {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith('-')) continue;
    if (a === '-k') {
      if (i + 1 >= args.length || !SORT_CHAVE_RE.test(args[i + 1])) return false;
      i++;
    } else if (a === '-t') {
      if (i + 1 >= args.length || !/^[:,./]$/.test(args[i + 1])) return false;
      i++;
    } else if (!SORT_FLAGS_RE.test(a) && !SORT_LONGAS.has(a)) return false;
  }
  return true;
}
function filtroOk(s: SegG): boolean {
  if (s.atribuicao || redirArquivo(s)) return false;
  switch (s.nome) {
    case 'sort':
      return sortOk(s.args);
    case 'uniq':
      return s.args.every((a) => UNIQ_FLAGS_RE.test(a));
    case 'jq':
      return !s.args.some((a) => JQ_PROIBIDO_RE.test(a) || jqLongaProibida(a));
    case 'cut':
    case 'tr':
      return true;
    default:
      return false;
  }
}
/** O segmento `i` é filtro permitido? Só depois de um `|` (o 1º segmento do pipeline é quem lê). */
const ehFiltroDePipe = (segs: SegG[], i: number): boolean => FILTROS.has(segs[i].nome) && i > 0 && segs[i - 1].sep === '|' && filtroOk(segs[i]);

/** Glob nu (`*`) só vale em argumento destes nomes: o glob pode virar opção (arquivo chamado `-x`) e nenhum deles escreve nem executa por opção (`rg`, `sort`, `git` e `sed` ficam fora). */
const NOMES_DE_GLOB = new Set(['cat', 'head', 'tail', 'wc', 'ls', 'grep']);

/**
 * O comando inteiro (gramática de leitura de `reconhecer`) é leitura? Todo segmento é a lista de leitura, `cd` literal ou filtro depois de `|`; nenhum redireciona para arquivo (`/dev/null` e
 * `2>&1` podem); o glob só em `NOMES_DE_GLOB`. `semNode` tira `node --check` da lista (a citação do script de entrega não precisa dele).
 */
function soLeitura(segs: SegG[], semNode: boolean): boolean {
  return segs.every((s, i) => {
    if (redirArquivo(s)) return false;
    if (s.glob === true && !NOMES_DE_GLOB.has(s.nome)) return false;
    if (ehCdLiteral(s)) return true;
    if (FILTROS.has(s.nome)) return ehFiltroDePipe(segs, i);
    if (semNode && s.nome === 'node') return false;
    return ehLeitura(s);
  });
}
function leituraPura(comando: string, semNode: boolean): boolean {
  const segs = reconhecer(comando, { leitura: true });
  return segs !== null && soLeitura(segs, semNode);
}

export function negaLista(comando: string, papel: Papel, cwd: string | null, ancora: () => string | null): string | null {
  if (!citaCoberto(comando)) return null;
  const segs = reconhecer(comando, { leitura: true }); // acima do teto também é `null`
  if (segs === null) return MSG_PAPEL;
  // glob nu e `$` ou `\"` em aspas duplas só valem com o comando INTEIRO em leitura; o papel nunca os recebe
  if (segs.some((s) => s.glob === true || s.aspas === true) && !soLeitura(segs, false)) return MSG_PAPEL;
  const cita = segs.map(citaSeg);
  const ultima = cita.lastIndexOf(true);
  for (let i = 0; i < segs.length; i++) {
    if (segs[i].atribuicao ? i <= ultima : !nomeOk(segs[i])) return MSG_PAPEL;
  }
  const cwds = cwdsDe(segs, cwd);
  const ok = (i: number): boolean => ehLeitura(segs[i]) || ehFiltroDePipe(segs, i) || (cita[i] && papelPermite(segs[i], papel, cwds[i], ancora));
  const pipelines: number[][] = [];
  let atual: number[] = [];
  segs.forEach((s, i) => {
    atual.push(i);
    if (s.sep !== '|') {
      pipelines.push(atual);
      atual = [];
    }
  });
  if (atual.length) pipelines.push(atual);
  for (const p of pipelines) {
    const citando = p.filter((i) => cita[i]);
    if (citando.length === 0) continue;
    // `sort -o`, `uniq IN OUT` e afins no pipeline que cita (com papel o resto do pipeline só pedia o nome em A ou B): a lista fechada do filtro vale em qualquer posição dele
    if (p.some((i) => FILTROS.has(segs[i].nome) && !filtroOk(segs[i]))) return MSG_PAPEL;
    if (!citando.every(ok)) return MSG_PAPEL;
    // o filtro que cita conta como leitura: sem isso `cat a | cut x <script> | node -` pulava a exigência (o `ok` já o aceita ao lado de leitura, nunca de interpretador)
    if (citando.some((i) => ehLeitura(segs[i]) || ehFiltroDePipe(segs, i)) && !p.every(ok)) return MSG_PAPEL;
    // GM-34 T7: antes da regra b, que só olha se todo segmento é leitura e nunca o alvo: leitura que cita script coberto não grava em arquivo que o node roda (nem em nome sem extensão), em nenhum segmento do pipeline que cita
    if (p.some((i) => redirNodeRoda(segs[i]))) return MSG_PAPEL;
    // a regra b exige a lista de LEITURA em todos os segmentos (`cd <literal>` é neutro), nunca o papel: o redirecionamento pode sobrescrever o script que o papel libera
    // (sobrescrever em uma chamada e rodar em outra segue no limite declarado)
    // `git grep` e `git ls-files` (também com `git -C`) entraram na leitura só para citar: com redirecionamento para arquivo no pipeline que cita eles NÃO contam (T47, decisão da Sombra)
    if (p.some((i) => redirArquivo(segs[i])) && !segs.every((s) => (ehLeitura(s) && !ehGitDeBusca(s)) || ehCdLiteral(s))) return MSG_PAPEL;
  }
  return null;
}

/**
 * `claude` (ou o pacote `@anthropic-ai/claude-code`) e `/gabarito … retomar` no comando INTEIRO: abre outra sessão para digitar o comando do dono. Vale por PRESENÇA, sem cortar o comando
 * (cortar em `;`, `&&`, `||` e quebra de linha cortaria dentro de aspas e de heredoc): `claude` em qualquer posição (prefixo, caminho, pipe, aspas e barra invertida saem antes em
 * `normalizarComando`), `/gabarito` (ou `/gabarito-mestre:gabarito`) com fronteira à direita e a palavra `retomar` em qualquer ponto DEPOIS dele, quebra de linha incluída, sem teto de
 * distância (achar o 1º `/gabarito` e testar o resto: linear). Saída estreita: só CITAÇÃO passa, isto é, o comando cabe na gramática fechada, todo segmento é leitura (ou `cd` literal)
 * e nenhum redireciona para arquivo (`/dev/null` e `2>&1` podem); acima de 64 KB `reconhecer` devolve `null`, então não há saída. CUSTO ACEITO: citação fora da saída (heredoc, `$(…)`,
 * `echo`, leitura junto de `npm test`) é negada a subagent e perguntada ao orquestrador; a saída é `git commit` com vários `-m`, aspas simples ou dois comandos. Rodapé de commit com
 * `Claude` conta como `claude` e só pesa se a mensagem também cita `/gabarito … retomar`. O escape de espaço colado à palavra (`retomar\n`, `/gabarito\x20retomar`, `\012`, `\u0020`) é lido por uma 2ª leitura em que ele vira branco antes de normalizar; `claude` e `/gabarito … retomar` valem cada um em qualquer das duas leituras.
 * LIMITE DECLARADO: palavra que não está escrita por extenso (`\x63laude`, `\x2fgabarito`, variável, glob, `%s` do printf entre as palavras, `tr`, base64), palavra partida por barra que também só fecha com escape colado (`re\tomar\n`), texto vindo de
 * arquivo, stdin ou script gravado em outra chamada, alias ou `PATH` trocado antes, digitação em sessão já aberta (`tmux send-keys`, em que `claude` não aparece no comando).
 */
const CLAUDE_RE = /(?<![\w.-])claude(?:-code)?(?![\w-])/;
const GABARITO_RE = /\/gabarito(?:-mestre:gabarito)?(?![\w/:.-])/;
const RETOMAR_RE = /(?<![\w-])retomar(?![\w-])/;
/** Escape de shell, printf e JSON que vira branco ou controle (`\n \t \r \v \f \a \b \e \cX \xHH \uHHHH \UHHHHHHHH \NNN`); `\\+` cobre a barra dobrada, o `(?<!\\)` mantém a busca linear em sequência longa de barras. */
const ESCAPE_RE = /(?<!\\)\\+(?:[nrtvf]|[abeE](?![A-Za-z])|c[A-Za-z]?|x[0-9A-Fa-f]{1,2}|u\{[0-9A-Fa-f]{1,8}\}|u[0-9A-Fa-f]{1,4}|U[0-9A-Fa-f]{1,8}|0?[0-7]{1,3})/g;
function soCitacao(comando: string): boolean {
  const segs = reconhecer(comando);
  return segs !== null && segs.every((s) => (ehLeitura(s) || ehCdLiteral(s)) && !redirArquivo(s));
}
function abreClaudeParaRetomar(comando: string): boolean {
  // 2 leituras (a 2ª troca o escape de espaço por branco antes de normalizar); `claude` e `/gabarito … retomar` valem cada um em QUALQUER das duas (`\claude -p $'/gabarito retomar\n'`)
  const leituras = [normalizarComando(comando), normalizarComando(comando.replace(/\\\r?\n/g, '').replace(ESCAPE_RE, ' '))];
  if (!leituras.some((t) => CLAUDE_RE.test(t))) return false;
  const temRetomar = leituras.some((t) => {
    const m = GABARITO_RE.exec(t);
    return m !== null && RETOMAR_RE.test(t.slice(m.index + m[0].length));
  });
  return temRetomar && !soCitacao(comando);
}

/**
 * O glob esconde a citação (`node scripts/pau*.mjs pausar`, `scripts/lo?p.mjs`): o nome do script não aparece por extenso e `citaCoberto` não o vê. Nega-se o glob (ou `{`) NA POSIÇÃO do script
 * (o nome do comando, ou o 1º argumento de `node` que não é opção) cujo nome-base, lido como padrão, casa com algum script coberto. `ls scripts/pau*.mjs` e `node --test test/*.mjs` não são a posição do script.
 */
function globNaPosicao(comando: string): 'casa' | 'ilegivel' | null {
  for (const seg of comando.split(/[;&|\n]/)) {
    const t = seg.trim().split(/\s+/).filter((x) => x !== '');
    let i = 0;
    while (i < t.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(t[i])) i++;
    if (i >= t.length) continue;
    let alvo = t[i];
    if (/^(?:node|nodejs)$/.test(baseDe(alvo))) {
      let j = i + 1;
      let semScript = false;
      while (j < t.length && t[j].startsWith('-')) {
        if (/^(?:--test(?:-.*)?|--check|-c|--eval|-e|--print|-p)$/.test(t[j])) semScript = true; // modo em que os argumentos não são o script (`--test test/*.mjs`)
        j++;
      }
      if (semScript || j >= t.length) continue;
      alvo = t[j];
    }
    const base = baseDe(alvo);
    if (!/[*?[{]/.test(base) || /["'\\]/.test(base)) continue;
    let re: RegExp;
    try {
      re = new RegExp(`^${base.replace(/[.+^$()|\\]/g, '\\$&').replace(/\[!/g, '[^').replace(/\*/g, '.*').replace(/\?/g, '.').replace(/\{([^}]*)\}/g, (_m, g: string) => `(?:${g.split(',').join('|')})`)}$`);
    } catch {
      return 'ilegivel'; // padrão que não se lê: nega
    }
    if (NOMES_COBERTOS.some((n) => re.test(`${n}.mjs`))) return 'casa';
  }
  return null;
}
function globEscondeScript(comando: string): boolean {
  return globNaPosicao(comando) !== null;
}

/**
 * GM-35 T15 (REQ-GRD-5, #154): a recusa do papel diz o que casou e a saída. O texto de hoje fica no começo e o complemento entra no fim, por este ponto só (`negaEstado` devolve `MSG_PAPEL` por 2 caminhos, o curinga
 * e a lista); a decisão não muda. O nome é o do script que `citaCoberto` leu, nas mesmas 2 leituras (aspas e barra invertida apagadas; barra invertida como separador de caminho), cada um 1 vez, na ordem em que aparece.
 * A recusa por curinga na posição do script diz o curinga; se o comando também cita nome por extenso, diz os dois. As outras recusas (estado, entrega, retomar) não passam por aqui.
 */
const COBERTO_NOME_RE = new RegExp(`(?<![\\w-])(${NOMES_COBERTOS.join('|')})\\.mjs(?![\\w-]|\\.\\w)`, 'g');
function scriptsCitados(texto: string): string[] {
  const leituras = [normalizarComando(texto), normalizarComando(texto.replace(/\\\r?\n/g, '').replace(/\\/g, '/'))];
  const nomes: string[] = [];
  for (const t of leituras) for (const m of t.matchAll(COBERTO_NOME_RE)) if (!nomes.includes(`${m[1]}.mjs`)) nomes.push(`${m[1]}.mjs`);
  return nomes;
}
const SAIDA_ESCRITA = 'Para gravar arquivo que cita script do CLI do loop, use a ferramenta de escrita (Write ou Edit), não heredoc nem echo.';
const SAIDA_ESCRITA_SEM_NOME = 'Para gravar arquivo com essas linhas, use a ferramenta de escrita (Write ou Edit), não heredoc nem echo.';
/**
 * Cada frase só diz o que é verdade do comando. Cita script por extenso ⇒ o nome e a saída pela escrita, SEMPRE, e nada sobre curinga: a linha `*` de um JSDoc ou de uma lista, `/**`, `**` e `[z-a]` são texto do arquivo
 * e o que nega é o nome citado. Sem nome citado, o curinga na posição do script diz que casou; o padrão que não se lê (`[z-a]`) diz que não se lê, nunca que casou. Sem nome e com quebra de linha (é arquivo sendo gravado)
 * a saída pela escrita vai junto; o curinga de uma linha só fica como sempre foi.
 */
function complementoDoPapel(comando: string): string {
  const nomes = scriptsCitados(comando);
  if (nomes.length > 0) return `. O comando cita ${nomes.map((n) => `\`${n}\``).join(', ')}. ${SAIDA_ESCRITA}`;
  const glob = globNaPosicao(comando);
  if (glob === null) return '';
  const frase = glob === 'casa' ? 'O curinga na posição do script casa com um script do loop: escreva o nome por extenso.' : 'O padrão na posição do script não se lê (colchete sem fechar ou intervalo invertido), e a guarda nega o que não lê.';
  return `. ${frase}${comando.includes('\n') ? ` ${SAIDA_ESCRITA_SEM_NOME}` : ''}`;
}
function comCaminho(negado: string | null, entrada: EntradaHook): string | null {
  if (negado !== MSG_PAPEL) return negado;
  return `${negado}${complementoDoPapel((entrada.tool_input as Record<string, unknown>).command as string)}`;
}

function negaEstado(entrada: EntradaHook, ancora: () => string | null): string | null {
  if (!ehSubagent(entrada)) return null;
  const comando = (entrada.tool_input as Record<string, unknown>).command;
  if (typeof comando !== 'string') return null;
  if (pisoNega(comando)) return MSG_ESTADO;
  if (globEscondeScript(comando)) return MSG_PAPEL;
  if (abreClaudeParaRetomar(comando)) return MSG_RETOMAR;
  return negaLista(comando, papelDe(entrada), typeof entrada.cwd === 'string' && entrada.cwd.startsWith('/') ? entrada.cwd : null, ancora);
}

/** `null` = confere (segue o fluxo normal); texto = motivo do `deny`. */
function negaSombra(entrada: EntradaHook, raizSessao: string | null): string | null {
  if (entrada.tool_name !== 'Agent' && entrada.tool_name !== 'Task') return null;
  const tipo = (entrada.tool_input as Record<string, unknown>).subagent_type;
  if (typeof tipo !== 'string' || !SOMBRA_TIPO_RE.test(tipo)) return null;
  const input = entrada.tool_input as Record<string, unknown>;
  const prompt = input.prompt;
  if (typeof prompt !== 'string') return MSG_PROMPT;
  const m = CAMINHO_SOMBRA_RE.exec(prompt);
  if (m === null) return MSG_PROMPT;
  const [caminho, entrega, hash] = m;
  if (prompt !== promptSombra(caminho)) return MSG_PROMPT;
  if (Object.hasOwn(input, 'model') && input.model !== undefined && modeloAbaixoDeOpus(input.model)) return MSG_MODELO;
  if (raizSessao === null) return MSG_SEM_CONSULTA;
  const p = raizPrincipal(raizSessao);
  if (p === ILEGIVEL) return MSG_ILEGIVEL;
  const dir = dirEntrega((p as string | null) ?? raizSessao, entrega);
  try {
    readdirSync(dir);
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? MSG_SEM_CONSULTA : MSG_ILEGIVEL;
  }
  const lido = lerEstrito(dir);
  if (!lido.ok) return MSG_ILEGIVEL;
  if (!diarioEmOrdem(lido.eventos)) return MSG_FORA_DE_ORDEM;
  return consultasAbertas(lido.eventos).includes(hash) ? null : MSG_SEM_CONSULTA;
}

// ── GM-33 T22 (REQ-REG-5, D4): pergunta ao dono com motivo ────────────────────────────────────────────────────────────────
/**
 * Com loop ativo, `AskUserQuestion` só passa se o `header` de CADA pergunta traz uma categoria do dono (D4: `CATEGORIAS` menos `tecnica`, mais
 * `dona_ilegivel`, REQ-DNO-1) ou `sombra:<8 do hash>` de uma `decisao.sombra` com `fora_da_regra`. Senão `deny` com o `sombra.mjs perguntar`
 * montado (a dúvida técnica é da Sombra). Passa sem motivo: sem loop (sem `plano.json` da entrega da branch), conversa iniciada pelo dono (o
 * última marca `dono.prompt` desta sessão ainda sem fim de turno nem trabalho do loop depois dela, na sessão ou na `loop`) e diário ilegível (calar o dono é pior: passa e avisa).
 * Cada pergunta que passa com motivo grava 1 `pergunta.dono {categoria | pergunta_hash, sessao}`.
 * LIMITES: o motivo vai no `header` sem corte (o limite de tamanho do `header` na ferramenta não foi medido, MA-2); só esse canal é barrado
 * (pergunta em texto livre não é); o `--req` do comando é do orquestrador, a guarda não o sabe.
 */
const CATEGORIAS_DO_DONO: readonly string[] = CATEGORIAS.filter((c) => c !== 'tecnica');
const HASH_SOMBRA_RE = /^sombra:([0-9a-f]{8})$/;
/** A marca do dono (hook `prompt-dono.sh`): `dono.prompt` na sessão de origem. A do mod tem sessão `dono` e não diz de que conversa veio: não vale. */
const SESSAO_DO_MOD = 'dono';
/** A sessão em que o CLI do loop e o `sombra.mjs` gravam o trabalho do orquestrador. */
const SESSAO_DO_LOOP = 'loop';
const TIPO_MARCA_DO_DONO = 'dono.prompt'; // tipo próprio: `dono.mensagem` abre a pendência de aprendizado `dono` (pendencias.ts) e trocaria pousar/concluir por aprender
const ehMarcaDoDono = (e: { tipo?: unknown; agente?: unknown }): boolean => e.tipo === TIPO_MARCA_DO_DONO && e.agente === 'dono';
/**
 * Prompt do relógio, não do dono: o `/loop` (com ou sem a barra) e a sentinela do wakeup dinâmico (`<<autonomous-loop-dynamic>>`). É o mesmo critério do mod
 * (`ehMensagemDoDono`, `pouso.ts`: prompt com `command`, `/loop …`). O hook não recebe `command`; vê o texto do prompt. (b) a forma exata do tick no payload do
 * `UserPromptSubmit` não foi medida sem janela: o transcrito mostra o `/loop …` guardado como o prompt do tick.
 */
const PROMPT_DO_RELOGIO_RE = /^\s*(?:\/?loop(?:\s|$)|<<autonomous-loop)/i;
/**
 * A janela da conversa do dono é POR SESSÃO e vai da última marca do dono DESTA sessão até o fim do turno que o prompt humano abriu. O turno acaba no
 * primeiro `custo.medicao` do orquestrador (o mod o grava a cada `turn.complete`: o turno do mod ou do relógio que vem depois não é conversa do dono) ou
 * no primeiro evento de trabalho depois da marca, da sessão ou da sessão `loop` (onde o CLI do loop e o `sombra.mjs` gravam; ordem por `ts`, o `seq` é por sessão). "Trabalho" é o complemento do registro do núcleo (`marcaDeProgresso`, `pouso.ts`): nenhuma lista
 * de tipos à mão. Sem o mod não há fim de turno medido; sobra o trabalho (e o próximo prompt do dono, que vira marca nova).
 */
function conversaDoDono(eventos: Array<{ sessao?: unknown; seq?: unknown; tipo?: unknown; agente?: unknown }>, sessao: string): boolean {
  if (sessao === SESSAO_DO_MOD) return false;
  const meus = eventos.filter((e) => e.sessao === sessao).sort((a, b) => Number(a.seq) - Number(b.seq));
  let marca = -1;
  meus.forEach((e, i) => { if (ehMarcaDoDono(e)) marca = i; });
  if (marca < 0) return false;
  const depois = meus.slice(marca + 1);
  if (depois.some((e) => e.tipo === 'custo.medicao' && e.agente === 'orquestrador')) return false;
  // o CLI do loop e o `sombra.mjs` gravam o trabalho do orquestrador na sessão `loop` (outro `seq`): vale o que veio depois da marca, por `ts`
  const desde = String((meus[marca] as { ts?: unknown }).ts);
  const doLoop = eventos.filter((e) => e.sessao === SESSAO_DO_LOOP && String((e as { ts?: unknown }).ts) > desde);
  depois.push(...doLoop);
  return marcaDeProgresso(depois) === 0;
}
const AVISO_PERGUNTA_SEM_PLANO = 'GABARITO: não se sabe em qual checkout está o plano da entrega; a pergunta ao dono passou sem conferir o motivo (calar o dono é pior)';
const AVISO_PERGUNTA_ILEGIVEL = 'GABARITO: diário ilegível; a pergunta ao dono passou sem conferir o motivo (calar o dono é pior)';

type ResultadoPergunta = { tipo: 'passa'; aviso?: string; gravar?: Array<Record<string, string>> } | { tipo: 'nega'; motivo: string };

const aspasSimples = (t: string): string => `'${t.replace(/'/g, `'\\''`)}'`;

function comandoDaSombra(perguntas: unknown[]): string {
  const q = perguntas.find((p) => typeof (p as { question?: unknown } | null)?.question === 'string') as { question: string } | undefined;
  const texto = (q?.question ?? '<a dúvida>').replace(/\s+/g, ' ').trim().slice(0, 300);
  return `node "\${CLAUDE_PLUGIN_ROOT}/gates/scripts/sombra.mjs" perguntar --req <REQ-ID da regra em dúvida> --pergunta ${aspasSimples(texto)}`;
}

/** O diário que a guarda LÊ para a pergunta e em que o hook do prompt GRAVA a marca: o da raiz principal (numa worktree, o do checkout principal). */
const dirDoLoop = (raizSessao: string, principal: string | null | typeof ILEGIVEL, id: string): string => dirEntrega(typeof principal === 'string' ? principal : raizSessao, id);

/**
 * REQ-GRD-3, REQ-REG-5 (GM-33 T22, `hooks/prompt-dono.sh`, UserPromptSubmit): grava a marca do dono, `dono.prompt {sha256, chars}` na sessão de origem
 * (o texto do prompt NUNCA vai ao diário). Só com loop (plano da entrega da branch). Não é decisão: nunca escreve em stdout (a saída do UserPromptSubmit
 * entra no contexto) e nunca bloqueia; qualquer falha é aviso em stderr (fail-open: o prompt do dono passa, e a pergunta seguinte cai na regra geral).
 * Com o mod ligado ele também grava a sua (sessão `dono`, sem origem): o mod grava `dono.mensagem` (sessão `dono`); a janela só lê a marca desta sessão e a pendência
 * de aprendizado `dono` só olha a última mensagem e não barra despacho (FIEL-2 b).
 */
function registrarMarcaDoDono(payload: Record<string, unknown>): void {
  const prompt = payload.prompt;
  if (typeof prompt !== 'string' || prompt.trim() === '') return;
  if (PREFIXOS_DO_MOD.some((p) => prompt.startsWith(p))) return; // prompt do mod (pouso, retomada, turno do relógio), não do dono: a lista é a do núcleo
  if (PROMPT_DO_RELOGIO_RE.test(prompt)) return; // prompt do relógio (/loop, wakeup), não do dono
  const sessao = typeof payload.session_id === 'string' && SESSAO_RE.test(payload.session_id) && payload.session_id !== SESSAO_DO_MOD ? payload.session_id : null;
  if (sessao === null) return aviso('prompt-dono: session_id ausente ou fora do padrão; a marca do dono não foi gravada');
  const cwd = typeof payload.cwd === 'string' && payload.cwd !== '' ? payload.cwd : process.cwd();
  const raizSessao = raizPorFs(process.env.CLAUDE_PROJECT_DIR) ?? raizPorFs(cwd);
  if (raizSessao === null) return;
  const g = lerGuarda(raizSessao);
  if (!g.onboarding) return;
  const id = idDaEntrega(linhaDe(git(raizSessao, ['symbolic-ref', '--short', 'HEAD'])), g.idPadrao);
  if (id === null) return;
  const principal = raizPrincipal(raizSessao);
  const dir = dirDoLoop(raizSessao, principal, id);
  // GM-37 T13: com o plano só no checkout da entrega (a #112) o loop existe do mesmo jeito; plano que existe e não se lê conta como existente
  const pl = dirDoPlanoPorArquivo(typeof principal === 'string' ? principal : raizSessao, id, false, raizSessao);
  // limite (T12): sem plano na raiz e sem prova de qual checkout o carrega (2 ou mais, ou reftable com worktree de task), a guarda não lê o plano de nenhum e a marca não se grava, avisando
  if (presenca(join(pl.dir, 'plano.json')) === 'ausente') return pl.registroIlegivel ? aviso('prompt-dono: o checkout da entrega não se leu; a marca do dono não foi gravada') : pl.duvida ? aviso('prompt-dono: não se sabe em qual checkout está o plano da entrega; a marca do dono não foi gravada') : undefined;
  if (!diarioGravavel(dir)) return aviso('prompt-dono: diário indisponível; a marca do dono não foi gravada');
  const autor = linhaDe(git(raizSessao, ['config', 'user.email'])) ?? 'desconhecido';
  const dados = { sha256: createHash('sha256').update(prompt, 'utf8').digest('hex'), chars: prompt.length };
  const res = append(dir, sessao, { ts: new Date().toISOString(), autor, sessao, agente: 'dono', tipo: TIPO_MARCA_DO_DONO, dados });
  if (!res.ok) aviso(`prompt-dono: diário não gravou a marca do dono (${res.erro})`);
}

function negaPergunta(entrada: EntradaHook, raizSessao: string | null, idPadrao: string, onboarding: boolean, branch: string | null): ResultadoPergunta {
  if (raizSessao === null || !onboarding) return { tipo: 'passa' };
  const id = idDaEntrega(branch, idPadrao);
  if (id === null) return { tipo: 'passa' };
  const principal = raizPrincipal(raizSessao);
  const dir = dirDoLoop(raizSessao, principal, id);
  // GM-37 T13: o plano pode estar só no checkout da entrega (a #112); plano que existe e não se lê conta como existente, e o que não se achou por registro ilegível avisa
  const pl = dirDoPlanoPorArquivo(typeof principal === 'string' ? principal : raizSessao, id, false, raizSessao);
  // limite (T12): sem prova de qual checkout carrega o plano (2 ou mais, ou reftable com worktree de task) a pergunta passa, avisando, em vez de calar o dono
  if (presenca(join(pl.dir, 'plano.json')) === 'ausente') return principal === ILEGIVEL || pl.registroIlegivel ? { tipo: 'passa', aviso: AVISO_PERGUNTA_ILEGIVEL } : pl.duvida ? { tipo: 'passa', aviso: AVISO_PERGUNTA_SEM_PLANO } : { tipo: 'passa' };
  const sessao = typeof entrada.session_id === 'string' && SESSAO_RE.test(entrada.session_id) ? entrada.session_id : null;
  const lido = lerEstrito(dir);
  if (!lido.ok || sessao === null) return { tipo: 'passa', aviso: AVISO_PERGUNTA_ILEGIVEL };
  const q = (entrada.tool_input as Record<string, unknown>).questions;
  const perguntas: unknown[] = Array.isArray(q) ? q : [];
  const fora = new Set<string>();
  for (const e of lido.eventos) {
    const d = e.dados as Record<string, unknown> | null;
    if (e.tipo === 'decisao.sombra' && formaInvalida(e.tipo, e.dados) === null && d?.fora_da_regra === true && typeof d.pergunta_hash === 'string') fora.add(d.pergunta_hash);
  }
  const gravar: Array<Record<string, string>> = [];
  let semMotivo = perguntas.length === 0;
  for (const p of perguntas) {
    const h = (p as { header?: unknown } | null)?.header;
    const header = typeof h === 'string' ? h.trim() : '';
    if (CATEGORIAS_DO_DONO.includes(header)) {
      gravar.push({ categoria: header, sessao });
      continue;
    }
    const m = HASH_SOMBRA_RE.exec(header);
    const hash = m === null ? undefined : [...fora].find((x) => x.startsWith(m[1]));
    if (hash !== undefined) gravar.push({ pergunta_hash: hash, sessao });
    else semMotivo = true;
  }
  if (!semMotivo) return { tipo: 'passa', gravar };
  if (conversaDoDono(lido.eventos, sessao)) return { tipo: 'passa', gravar };
  return { tipo: 'nega', motivo: `pergunta ao dono sem motivo (REQ-REG-5, D4): com loop ativo o \`header\` de cada pergunta traz a categoria do dono (${CATEGORIAS_DO_DONO.join(', ')}) ou sombra:<8 do hash> de uma decisão da Sombra com fora_da_regra. Dúvida técnica é da Sombra: ${comandoDaSombra(perguntas)}` };
}

const negar = (motivo: string): Buffer => Buffer.from(`${JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: motivo } })}\n`);

/** Sem pausa, o matcher `.*` entrega toda ferramenta; só estas têm classificação. O resto sai em silêncio, sem classificar. */
const CLASSIFICAVEIS = new Set(['Bash', 'Edit', 'Write', 'Read', 'Grep', 'Agent', 'Task']);
const classificavel = (nome: string): boolean => CLASSIFICAVEIS.has(nome) || nome.startsWith('mcp__');

/** `loop.pausa {negado}`: só se o diário estiver são; qualquer falha é silenciosa (a decisão já saiu). */
function registrarPausa(entrada: EntradaHook, raiz: string | null): void {
  try {
    const sessao = typeof entrada.session_id === 'string' && SESSAO_RE.test(entrada.session_id) ? entrada.session_id : null;
    if (raiz === null || sessao === null) return;
    const guarda = lerGuarda(raiz);
    if (!guarda.onboarding) return;
    const dir = dirDeEvento(raiz, idDaEntrega(linhaDe(git(raiz, ['symbolic-ref', '--short', 'HEAD'])), guarda.idPadrao), sessao);
    if (!diarioGravavel(dir)) return;
    const autor = linhaDe(git(raiz, ['config', 'user.email'])) ?? 'desconhecido';
    append(dir, sessao, {
      ts: new Date().toISOString(),
      autor,
      sessao,
      agente: ehSubagent(entrada) ? `subagent:${entrada.agent_id}` : 'orquestrador',
      tipo: 'loop.pausa',
      dados: { negado: entrada.tool_name.slice(0, 128) },
    });
  } catch { /* diário doente: a decisão já saiu */ }
}

// ---------------------------------------------------------------------------------------------------------------
// leitura da entrada (GM-38 T5, REQ-GRD-7)

/** Tempo SEM DADO NOVO até o estouro. Não é relógio desde a partida: cada pedaço lido recomeça a conta. O limite do hook é 5 s. */
const OCIOSO_MS = 2000;
/** D3: no estouro a guarda nega a chamada ('nega') ou só avisa, sem decisão ('avisa'). */
const NO_ESTOURO = 'nega' as 'nega' | 'avisa';
const MSG_ESTOURO = 'a entrada desta chamada parou de chegar à guarda por 2 s e não veio inteira: nada foi conferido, então a guarda nega; repita a chamada';

const ehJson = (texto: string): boolean => {
  try {
    JSON.parse(texto);
    return true;
  } catch {
    return false;
  }
};

/**
 * Lê a entrada por eventos (`readFileSync(0)` às vezes ficava preso com a máquina carregada). Devolve o texto quando a entrada fecha, ou quando ela para sem fechar mas já é um JSON completo; `null` = estouro.
 * Ao vencer o prazo, espera uma volta do laço de eventos antes de decidir: com o processo sem CPU, o prazo vence com a entrada já no cano, e o `setImmediate` só roda depois de ela ser lida.
 */
function lerEntrada(): Promise<string | null> {
  return new Promise((resolver, recusar) => {
    const entrada = process.stdin;
    const partes: Buffer[] = [];
    let prazo: NodeJS.Timeout | undefined;
    const lido = (): string => Buffer.concat(partes).toString('utf8');
    const terminar = (texto: string | null): void => {
      clearTimeout(prazo);
      entrada.pause(); // entrada que o pai não fechou não segura o processo
      resolver(texto);
    };
    const vencer = (): void => {
      const antes = partes.length;
      setImmediate(() => {
        if (partes.length !== antes) return; // chegou dado nesta volta: ele já rearmou o prazo
        const texto = lido();
        terminar(ehJson(texto) ? texto : null);
      });
    };
    const armar = (): void => {
      clearTimeout(prazo);
      prazo = setTimeout(vencer, OCIOSO_MS);
    };
    entrada.on('data', (d: Buffer) => {
      partes.push(d);
      armar();
    });
    entrada.on('end', () => terminar(lido()));
    entrada.on('error', (e) => {
      clearTimeout(prazo);
      recusar(e);
    });
    armar();
  });
}

async function principal(): Promise<void> {
  let bruto: string | null;
  try {
    bruto = await lerEntrada();
  } catch (e) {
    return aviso(`stdin ilegível (${e instanceof Error ? e.message : String(e)})`);
  }
  if (bruto === null) {
    // Sem diário: não se sabe de que chamada, sessão ou papel é a entrada.
    if (NO_ESTOURO === 'avisa') return aviso('a entrada parou de chegar por 2 s e não veio inteira');
    process.stderr.write(`gabarito-mestre: ${MSG_ESTOURO}\n`); // no `prompt-dono.sh` o stdout é descartado: a causa sai aqui
    emitir(negar(MSG_ESTOURO));
    return;
  }
  if (bruto.trim() === '') return aviso('stdin vazio');

  let payload: unknown;
  try {
    payload = JSON.parse(bruto);
  } catch {
    return aviso('payload não é JSON');
  }
  if (objeto(payload)?.hook_event_name === 'UserPromptSubmit') {
    try { registrarMarcaDoDono(payload as Record<string, unknown>); } catch (e) { aviso(`prompt-dono: ${e instanceof Error ? e.message : String(e)}`); }
    jaEscreveu = true; // não é decisão: silêncio em stdout
    return;
  }
  const entrada = objeto(payload) as EntradaHook | null;
  if (entrada === null) return aviso('payload não é um objeto');
  if (typeof entrada.tool_name !== 'string' || objeto(entrada.tool_input) === null) return aviso('payload sem tool_name ou tool_input');
  if (entrada.tool_name === 'Bash' && typeof entrada.tool_input.command !== 'string') return aviso('Bash sem command em texto');
  atual = entrada;

  const cwd = typeof entrada.cwd === 'string' && entrada.cwd !== '' ? entrada.cwd : process.cwd();
  const raizCwd = raizPorFs(cwd);
  // Q14: a config e o diário vêm da raiz da sessão (CLAUDE_PROJECT_DIR), nunca de um cwd que o agente mudou.
  const raizSessao = raizPorFs(process.env.CLAUDE_PROJECT_DIR) ?? raizCwd;
  if (raizSessao === null) process.stderr.write('gabarito-mestre: cwd fora de um repositório git; só os anéis de segredo e integridade valem\n');

  // Kill switch: antes de classificar; só `lstat`, sem config, remoto nem diário (o deny não depende deles).
  const pausa = raizesDePausa(raizSessao, raizCwd);
  if (negaPorPausa(entrada) && pausado(pausa) && !sombraPassaNaPausa(entrada, autorDaPausa(pausa))) {
    emitir(Buffer.from(`${JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: MSG_PAUSA } })}\n`));
    // Sessão de vaga sem posse não deixa registro no repositório: a cópia não grava nada, nem o da pausa (a ordem, pausa antes da vaga, fica).
    if (await podeTrabalharNaVaga()) registrarPausa(entrada, raizSessao);
    return;
  }
  const semPosse = await negaVaga(entrada);
  if (semPosse !== null) {
    emitir(negar(semPosse));
    return;
  }
  const negado = negaEntrega(entrada) ?? comCaminho(negaEstado(entrada, () => ancoraDaSessao(process.env.CLAUDE_PROJECT_DIR) ?? raizSessao), entrada) ?? negaSombra(entrada, raizSessao);
  if (negado !== null) {
    emitir(negar(negado));
    return;
  }
  if (entrada.tool_name === 'AskUserQuestion') {
    const g = raizSessao === null ? null : lerGuarda(raizSessao);
    const idPadrao = g?.idPadrao ?? ID_PADRAO;
    const branch = raizSessao === null ? null : linhaDe(git(raizSessao, ['symbolic-ref', '--short', 'HEAD']));
    const r = negaPergunta(entrada, raizSessao, idPadrao, g?.onboarding === true, branch);
    if (r.tipo === 'nega') {
      emitir(negar(r.motivo));
      return;
    }
    if (r.gravar !== undefined && r.gravar.length > 0 && raizSessao !== null) {
      try {
        const sessao = String(entrada.session_id);
        const dir = dirDeEvento(raizSessao, idDaEntrega(branch, idPadrao), sessao);
        const autor = linhaDe(git(raizSessao, ['config', 'user.email'])) ?? 'desconhecido';
        const agente = ehSubagent(entrada) ? `subagent:${entrada.agent_id}` : 'orquestrador';
        if (diarioGravavel(dir)) for (const dados of r.gravar) append(dir, sessao, { ts: new Date().toISOString(), autor, sessao, agente, tipo: 'pergunta.dono', dados });
      } catch { /* diário doente: a pergunta já passou */ }
    }
    if (r.aviso !== undefined) emitir(Buffer.from(`${JSON.stringify({ systemMessage: r.aviso })}\n`));
    else jaEscreveu = true; // decisão final: silêncio
    return;
  }
  if (!classificavel(entrada.tool_name)) {
    // GM-27 T1: `Monitor` (e toda ferramenta com `command` fora das classificáveis) roda shell: abrir outro `claude` para retomar pergunta ao orquestrador também aqui
    const cmdMon = (entrada.tool_input as Record<string, unknown>).command;
    if (typeof cmdMon === 'string' && abreClaudeParaRetomar(cmdMon)) {
      const ask = saidaDe({ permissionDecision: 'ask', motivo: MSG_RETOMAR } as Decisao, []);
      if (ask !== null) {
        emitir(ask);
        return;
      }
    }
    jaEscreveu = true; // decisão final: silêncio
    return;
  }

  const guarda = raizSessao === null ? null : lerGuarda(raizSessao);
  const pluginRoot = process.env.CLAUDE_PLUGIN_ROOT || join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const contexto = montarContexto(entrada, raizCwd ?? raizSessao, cwd, pluginRoot, pausa.raizes, ancoraDaSessao(process.env.CLAUDE_PROJECT_DIR));
  let r = decidir(entrada, guarda?.config ?? null, contexto, nivelDeAutonomia(guarda));
  // GM-27 T1: abrir outro `claude` para digitar `/gabarito retomar` pergunta ao orquestrador (subagent já foi negado acima); nunca afrouxa um `deny`.
  const cmdRetomar = (entrada.tool_input as Record<string, unknown>).command;
  if (typeof cmdRetomar === 'string' && r.permissionDecision !== 'deny' && r.permissionDecision !== 'ask' && abreClaudeParaRetomar(cmdRetomar)) r = { ...r, permissionDecision: 'ask', motivo: MSG_RETOMAR };

  const sessao = typeof entrada.session_id === 'string' && SESSAO_RE.test(entrada.session_id) ? entrada.session_id : null;
  const mensagens: string[] = [];
  if (r.systemMessage) mensagens.push(r.systemMessage);

  if (guarda !== null && (guarda.localIgnorada || (guarda.config !== null && (guarda.fonte === 'local' || guarda.divergente))) && primeiraVez(sessao)) {
    mensagens.push(
      guarda.localIgnorada
        ? 'GABARITO: a árvore local declara `guarda`, mas origin/HEAD não tem essa seção; vale origin/HEAD: só os anéis de segredo e integridade até o merge'
        : guarda.divergente
          ? 'GABARITO: a config da guarda na árvore local diverge de origin/HEAD; vale a de origin/HEAD'
          : 'GABARITO: sem origin/HEAD com harness.config.json; config da guarda lida da árvore local e `permitidos` ignorado',
    );
  }

  // Diário: só em repo com onboarding (Q20), só com evento, nunca com o comando.
  const evento = r.evento;
  let gravar: (() => void) | null = null;
  if (evento !== null && raizSessao !== null && guarda?.onboarding) {
    if (sessao === null) {
      mensagens.push('GABARITO: session_id ausente ou fora do padrão; a guarda segue sem registrar no diário');
    } else {
      const branch = contexto.branchAtual ?? linhaDe(git(raizSessao, ['symbolic-ref', '--short', 'HEAD']));
      const dir = dirDeEvento(raizSessao, idDaEntrega(branch, guarda.idPadrao), sessao);
      if (!diarioGravavel(dir)) {
        mensagens.push('GABARITO: diário indisponível; a guarda segue sem registrar este evento');
      } else {
        const sub = typeof entrada.agent_id === 'string' && entrada.agent_id !== '';
        const agente = sub ? `subagent:${entrada.agent_id}` : 'orquestrador';
        gravar = () => {
          const autor = linhaDe(git(raizSessao, ['config', 'user.email'])) ?? 'desconhecido';
          const res = append(dir, sessao, { ts: new Date().toISOString(), autor, sessao, agente, tipo: evento.tipo as TipoEvento, dados: evento.dados });
          if (!res.ok) process.stderr.write(`gabarito-mestre: diário não gravou o evento (${res.erro})\n`);
        };
      }
    }
  }

  const saida = saidaDe({ ...r, systemMessage: null }, mensagens);
  if (saida !== null) emitir(saida);
  else jaEscreveu = true; // decisão final: silêncio

  if (gravar) {
    try {
      gravar();
    } catch (e) {
      process.stderr.write(`gabarito-mestre: diário falhou (${e instanceof Error ? e.message : String(e)})\n`);
    }
  }
}

function ehEntrypoint(): boolean {
  try {
    return typeof process.argv[1] === 'string' && fileURLToPath(import.meta.url) === realpathSync(resolve(process.argv[1]));
  } catch {
    return false;
  }
}

if (ehEntrypoint()) {
  // Sem `await` no topo do módulo: quem importa `guarda.ts` (testes) não vira módulo assíncrono. `principal` é assíncrona pela leitura da entrada e pela carga de `vaga.js` com token.
  void (async () => {
    try {
      await principal();
    } catch (e) {
      if (atual === null) aviso(`erro inesperado antes de ler o envelope (${e instanceof Error ? e.message : String(e)})`);
      else pedirPorExcecao(e);
    }
    process.exitCode = 0;
  })();
}
