#!/usr/bin/env node
/**
 * REQ-ENT-1 e REQ-ENT-2 pela borda: `entrega.mjs` decide e executa a entrega da PBI pela política declarada em `origin/HEAD`.
 *
 *   entrega.mjs decidir  [--entrega GM-10] [--sessao <id>]   a decisão (`subir|agendar|release_pr|esperar|entregue|parar`); só `agendar` grava
 *   entrega.mjs executar [--entrega GM-10] [--sessao <id>]   só roda com a decisão `subir`: deploy, smoke e, se falhar, rollback
 *   entrega.mjs devolver --motivo <texto> [--entrega GM-10] [--sessao <id>]   grava `entrega.devolvida {motivo}` (o dono pediu para devolver), só com a decisão `subir`; nunca roda comando
 *
 * REVIEW DA ENTREGA (GM-28 T9, REQ-REG-7, #116). `decidir` soma `aviso_review` à saída quando o último `veredito.entrega` do HEAD do checkout onde roda não é APROVADO (ou não há): "sem review de
 * entrega registrado; vira bloqueio na versão seguinte". Só avisa: a decisão, o rc e o `executar` são os de antes, e o aviso nada grava. O comando que registra é `loop.mjs veredito-entrega`
 * (`loop-veredito.mjs`, a mesma `revisadoNoHead` lê e decide). Limite declarado: o comando não prova quem fez o review (REQ-REG-11).
 *
 * CONTRATO DE FALHA. Saída é UMA linha de JSON em stdout, sempre com `ok`; falha traz `erro` (código) e `mensagem`. rc 0 só com o efeito feito
 * (`entrega.fim {ok:true}` gravado nesta execução, ou decisão `entregue` sem gravar nada); decisão que não é `subir` nem `entregue` ⇒ `nao_subiu`,
 * rc 1, nada gravado; falha de etapa ⇒ `etapa_falhou`, rc 1, com `etapas`; uso errado rc 2. `systemMessage` é campo da linha JSON (a skill repassa).
 * Dado ausente, corrompido ou ferramenta falhando nunca vira sucesso; ausente e corrompido são casos distintos.
 *
 * PRÉ-CONDIÇÕES de `executar`, na ordem, sem efeito até a decisão: uso · lock `<dirEntrega>/entrega.lock` (`wx`; órfão NÃO é quebrado: o estado de
 * produção é desconhecido) · `.harness/PAUSAR` · plano e diário legíveis · entrega completa (`proximaAcao` = `concluir` e nenhuma proposta de emenda
 * aberta, pelo núcleo) · política efetiva (o plano só aperta) · checkout principal sem mudança rastreada · decisão `subir` · as 3 perguntas da raiz.
 * `decidir` repete as de `PAUSAR` a política, sem lock e sem conferir o checkout nem a raiz.
 *
 * AS 3 PERGUNTAS DA RAIZ (GM-38 T1, REQ-ENT-3; `conferirRaiz`). O deploy roda no checkout principal: só com a decisão `subir`, e antes de qualquer evento ou comando, na ordem
 * R, P, C (R antes: a saída de P e de C manda fazer merge na raiz). R: a raiz está na branch de OUTRA entrega ⇒ `raiz_em_outra_entrega` (a base é conferida antes; HEAD solto e
 * branch sem id passam). P: o `decidir` leria o plano de outro checkout e ele difere ⇒ `plano_divergente`. C: a ponta de cada checkout secundário da entrega está contida no HEAD
 * da raiz; não ⇒ `entrega_fora_da_raiz`. Essas 3 seguem `FORMA_DA_RAIZ` (recusar, ou rodar com `aviso_raiz`). Não ter conseguido comparar recusa sempre: `plano_nao_conferido`, `git_falhou`;
 * raiz que mudou de branch ou de commit durante as perguntas também (`plano_nao_conferido`).
 * LEITURA QUE FALHA não vira resposta no `executar`: git com erro ou fora do prazo, e arquivo que existe e não se lê, recusam (`git_falhou`, `plano_nao_conferido`, `pausado`) com a causa; onde a
 * lib troca a falha por um padrão (data do plano, base do HEAD, checkout sem permissão), `conferirRaiz` relê. Só o `user.email` que falha segue: o autor do evento sai "desconhecido".
 * LIMITES: arquivo não rastreado na raiz vai junto; branch nascida da de outra entrega leva o código dela; sem checkout da entrega nada é comparado; checkout em HEAD solto ou em
 * rebase parado não é comparado, só citado em `aviso_plano`; mudança sem commit no checkout da entrega não barra; as leituras de antes das 3 perguntas e a do config de origin não têm prazo (git parado: espera, sem rodar nada).
 *
 * EXECUÇÃO. `producao.acesso` ANTES de `entrega.inicio` (falha de append antes do deploy aborta sem rodar nada e sem `inicio` órfão); depois do
 * `inicio` nenhuma falha de append interrompe deploy, smoke nem rollback: entra em `avisos` e o rc é 1. Cada etapa é um processo com o grupo dele
 * (`detached`): o fim é o `exit` do líder, e no prazo ou ao sair o líder o GRUPO inteiro morre com SIGKILL (spawnSync com `timeout` não mata neto
 * nem quem ignora SIGTERM). `comando` e `saida` só no stdout (a `saida`, últimos 2.000 caracteres, redigida por linha pelo canário do diário);
 * o diário nunca os recebe.
 *
 * ÂNCORA (REQ-ENT-2, emenda da Sombra). Cadeia de hash sem âncora externa não detecta truncamento no FIM: apagar `producao.acesso, entrega.inicio`
 * (ou repor um prefixo do diário) faria a decisão voltar a `subir` e o deploy rodar de novo sobre produção em estado desconhecido. Por isso,
 * depois do `append` de `entrega.inicio` e ANTES do deploy, `executar` grava `<dirEntrega>/entrega.ancora` = `{sessao, seq, hash}` (hash = sha256 da
 * linha do `inicio`; tmp `entrega.ancora.tmp` + rename, sobrescreve a anterior; fora do diário, não versionada). Falhou ⇒ o deploy NÃO roda
 * (`ancora_nao_gravada`, rc 1; o `inicio` fica sem `fim` e a próxima decisão é `parar`). `executar` e `decidir` conferem a âncora logo depois de
 * ler o diário: ela existe e a linha não está lá (ou o hash difere), ou ela não é arquivo regular com essa forma ⇒ `diario_ilegivel`. Ausente é ok
 * (entrega que nunca subiu). LIMITE DECLARADO: apagar a âncora JUNTO com a cauda não é detectado; isso pede escrita deliberada em `.harness/`
 * (o anel de integridade cobre o agente; humano e `git clean` ficam como limite).
 *
 * Relógio: `agoraMs` só entra por `opts`; o CLI usa `Date.now()` uma vez, no início. Tudo que toca git vai por `execFileSync` com argv, sem shell.
 */
import { execFileSync, spawn } from 'node:child_process';
import { closeSync, existsSync, fsyncSync, lstatSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeSync, constants } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { ehEntrypoint } from '../lib/cli.mjs';
import { lerBaseDaEntrega, lerConfigOrigin, MOTIVO_ORIGIN_CONFIG_NAO_LIDA, MOTIVO_ORIGIN_REFS_NAO_LIDAS } from '../lib/config.mjs';
import { PADROES } from '../lib/git.mjs';
import * as diario from '../dist/diario.js';
import { decidirEntrega, lerConfigEntrega, politicaEfetiva, resolverBaseEntrega } from '../dist/entrega.js';
import { ordenar, proximaAcao } from '../dist/loop.js';
import { validarPlano } from '../dist/plano.js';
import { idDaBranch } from '../dist/trilha.js';
import { checkoutParaLer, definirPrazoGit, dirDoPlano, esquecerWorktrees, PRAZO_GIT_PADRAO_MS, worktreesDe } from '../lib/base-entrega.mjs';
import { exigirPosse } from './loop-vaga.mjs';
import { comRecibo } from './loop-recibo.mjs';
import { avisoSemReview, revisadoNoHead } from './loop-veredito.mjs';

const ENTREGA_RE = /^[A-Z]+-\d+$/;
const SESSAO_RE = /^[A-Za-z0-9._-]{1,128}$/;
const ANEL_MAX = 2000;
const GRACA_MS = 500;
const GIT_REDIRECIONA = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_COMMON_DIR', 'GIT_NAMESPACE'];
const SINAIS_NEUTROS = { slots: 1, percent: null, x: 50, pausado: false, vivos: 0, tokens: null, tetoTokens: null, podePousar: false };
const USO = 'uso: entrega.mjs decidir|executar [--entrega GM-10] [--sessao <id>] | devolver --motivo <texto> [--entrega GM-10] [--sessao <id>]';
/**
 * O que o `executar` faz quando a raiz responde "não" a uma das 3 perguntas (`conferirRaiz`): 'recusa' (nada roda) ou 'avisa' (roda, com `aviso_raiz`).
 * Decisão do dono (D4 da GM-38): trocar a forma é trocar esta linha.
 */
const FORMA_DA_RAIZ = 'recusa';
const MOTIVO_MAX = 200; // code points, a mesma régua de `formas.ts` (`entrega.devolvida`)

/** Falha com código: vira `{ok:false, erro, mensagem, ...extra}` e rc 1 (ou 2 para uso). */
class Falha extends Error {
  constructor(erro, mensagem, extra = {}) {
    super(mensagem);
    this.erro = erro;
    this.extra = extra;
  }
}

/** rc do CLI para uma saída: 0 só com `ok`; uso errado 2; o resto 1. */
export function rcDe(saida) {
  if (saida?.ok === true) return 0;
  return saida?.erro === 'uso' ? 2 : 1;
}

const aSaida = (e) => (e instanceof Falha
  ? { ok: false, erro: e.erro, mensagem: e.message, ...e.extra }
  : { ok: false, erro: 'excecao', mensagem: e instanceof Error ? e.message : String(e) });

// ─────────────────────────────────────────────────────────────── git e contexto

function envDoGit() {
  const env = { ...process.env };
  for (const k of GIT_REDIRECIONA) delete env[k];
  return env;
}

function git(cwd, ...args) {
  const env = envDoGit();
  try {
    return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env, maxBuffer: 64 * 1024 * 1024 }).trim();
  } catch (e) {
    const texto = String(e.stderr ?? '').trim() || String(e.stdout ?? '').trim() || e.message;
    throw Object.assign(new Error(texto.split('\n').filter(Boolean).slice(-3).join(' / ')), { status: e.status }); // o rc separa o "não" do git (1) da falha dele
  }
}

/** Raiz da worktree PRINCIPAL, de qualquer worktree do repositório (`--git-common-dir`). */
function raizPrincipal(cwd) {
  let comum;
  try {
    comum = git(cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir');
  } catch (e) {
    throw new Falha('fora_de_repo', `o git não achou um repositório aqui (${e.message})`);
  }
  const real = realpathSync(comum);
  if (basename(real) !== '.git') throw new Falha('repo_nao_suportado', `git-common-dir inesperado (${real}): só repositório com worktree principal em <raiz>/.git`);
  return dirname(real);
}

function validarForma(flags) {
  if (flags.entrega !== undefined && !ENTREGA_RE.test(flags.entrega)) throw new Falha('entrega_invalida', `--entrega "${flags.entrega}" fora da forma ${ENTREGA_RE}`);
  if (flags.sessao !== undefined && !SESSAO_RE.test(flags.sessao)) throw new Falha('argumento_invalido', `--sessao fora da forma ${SESSAO_RE}`);
}

function contexto(cwd, flags) {
  const raiz = raizPrincipal(cwd);
  let entrega = flags.entrega;
  if (entrega === undefined) {
    let branch;
    try { branch = git(cwd, 'rev-parse', '--abbrev-ref', 'HEAD'); } catch (e) { throw new Falha('entrega_nao_inferida', `não li a branch daqui (${e.message}); passe --entrega <ID>`); }
    entrega = /[A-Z]+-\d+/.exec(branch)?.[0];
    if (entrega === undefined || !ENTREGA_RE.test(entrega)) throw new Falha('entrega_nao_inferida', `não achei a entrega na branch "${branch}"; passe --entrega <ID>`);
  }
  return { cwd, raiz, entrega, dirEntrega: diario.dirEntrega(raiz, entrega), sessao: flags.sessao ?? 'loop' };
}

/**
 * Prazo de cada git da procura do checkout (`worktree list`, `log`, `status`): 1 s, e não os 5 s do padrão do módulo. Com o git travado a soma (no máximo 5 chamadas, sem a leitura
 * do config de origin/HEAD) fica abaixo dos 10 s do hook que chama; o prazo volta ao padrão no fim, também em processo longo (o painel).
 */
const PRAZO_GIT_PLANO_MS = 1000;
function comPrazoCurto(fn) {
  definirPrazoGit(PRAZO_GIT_PLANO_MS);
  try { return fn(); } finally { definirPrazoGit(); }
}

/**
 * Onde ler o plano. `soRaiz` (o `executar`, que roda o deploy em `c.raiz`) segue lendo a raiz principal, como antes da GM-37; os outros leem de `dirDoPlano`
 * (a pasta da entrega no checkout dela, que nunca lança). `{ dir, checkout, aviso }`.
 */
function ondeLerPlano(c, soRaiz) {
  if (soRaiz) return { dir: c.dirEntrega, checkout: c.raiz, aviso: null };
  const d = comPrazoCurto(() => dirDoPlano(c.raiz, c.entrega));
  return { dir: d.dir, checkout: d.checkout, aviso: d.aviso };
}

/** Só o `executar`: a entrega está num checkout secundário e o plano nasceu lá? Diz onde, porque o deploy roda na raiz principal, que pode estar na branch de outra entrega. */
function maisDoCheckout(c) {
  const l = comPrazoCurto(() => checkoutParaLer(c.raiz, c.entrega));
  if (l.motivo !== 'secundario') return '';
  return `; a entrega ${c.entrega} está no checkout ${l.caminho} e o deploy roda em ${c.raiz}, que pode estar na branch de outra entrega: nada foi rodado`;
}

function carregarPlano(c, { soRaiz }) {
  const onde = ondeLerPlano(c, soRaiz);
  const arq = join(onde.dir, 'plano.json');
  const rel = relative(onde.checkout, arq);
  const nota = onde.aviso !== null ? ` (${onde.aviso})` : '';
  let texto;
  try {
    texto = readFileSync(arq, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') throw new Falha('plano_ausente', `${rel} não existe: sem plano.json não há entrega a decidir${soRaiz ? maisDoCheckout(c) : ''}${nota}`);
    throw new Falha('plano_invalido', `${rel} ilegível (${e.code ?? e.message})${nota}`);
  }
  let bruto;
  try { bruto = JSON.parse(texto); } catch (e) { throw new Falha('plano_invalido', `${rel} não é JSON (${String(e.message).split('\n')[0]})${nota}`); }
  const v = validarPlano(bruto);
  if (!v.ok) throw new Falha('plano_invalido', `${rel}: ${v.erro}${nota}`);
  if (v.plano.entrega !== c.entrega) throw new Falha('plano_invalido', `${rel}: entrega "${v.plano.entrega}" difere da pasta "${c.entrega}"${nota}`);
  return { plano: v.plano, aviso: onde.aviso, texto };
}

const sha = (s) => createHash('sha256').update(s).digest('hex');

/**
 * Leitura estrita: `diario.ler` descarta linha corrompida em silêncio, o que aqui viraria deploy sobre dado perdido. Pasta ausente é `[]`;
 * linha que não é objeto JSON, cadeia de hash quebrada e arquivo que não é regular ⇒ `diario_ilegivel`.
 */
function lerDiarioEstrito(dir, linhasPorArquivo = new Map()) {
  let nomes;
  try {
    nomes = readdirSync(dir);
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw new Falha('diario_ilegivel', `diário ilegível (${e.code ?? e.message})`);
  }
  const eventos = [];
  for (const nome of nomes.filter((n) => /^events\..+\.jsonl$/.test(n)).sort()) {
    const p = join(dir, nome);
    let texto;
    try {
      if (!lstatSync(p).isFile()) throw new Error('não é arquivo regular');
      texto = readFileSync(p, 'utf8');
    } catch (e) {
      throw new Falha('diario_ilegivel', `${nome}: ${e.message}`);
    }
    let anterior = null;
    const doArquivo = [];
    linhasPorArquivo.set(nome, doArquivo);
    for (const [i, linha] of texto.split('\n').entries()) {
      if (linha === '') continue;
      let o;
      try { o = JSON.parse(linha); } catch { throw new Falha('diario_ilegivel', `${nome}, linha ${i + 1}: não é JSON`); }
      if (o === null || typeof o !== 'object' || Array.isArray(o)) throw new Falha('diario_ilegivel', `${nome}, linha ${i + 1}: não é um objeto`);
      if (o.hash_anterior !== (anterior === null ? null : sha(anterior))) throw new Falha('diario_ilegivel', `${nome}, linha ${i + 1}: cadeia de hash quebrada`);
      anterior = linha;
      doArquivo.push(linha);
      eventos.push(o);
    }
  }
  return eventos;
}

// ─────────────────────────────────────────────────────────────── âncora do `entrega.inicio`

const ANCORA = 'entrega.ancora';
const ANCORA_TMP = 'entrega.ancora.tmp';
const SEM_ANCORA = (detalhe) => new Falha('diario_ilegivel', detalhe);

/** A âncora, se existir, tem que apontar para uma linha que está no diário (`linhasPorArquivo` vem de `lerDiarioEstrito`). Ausente é ok. */
function conferirAncora(c, linhasPorArquivo) {
  const arq = join(c.dirEntrega, ANCORA);
  let texto;
  try {
    if (!lstatSync(arq).isFile()) throw SEM_ANCORA(`${ANCORA} não é arquivo regular`);
    texto = readFileSync(arq, 'utf8');
  } catch (e) {
    if (e instanceof Falha) throw e;
    if (e.code === 'ENOENT') return;
    throw SEM_ANCORA(`${ANCORA} ilegível (${e.code ?? e.message})`);
  }
  let a;
  try { a = JSON.parse(texto); } catch { throw SEM_ANCORA(`${ANCORA} não é JSON`); }
  const forma = a !== null && typeof a === 'object' && !Array.isArray(a)
    && typeof a.sessao === 'string' && SESSAO_RE.test(a.sessao)
    && Number.isSafeInteger(a.seq) && a.seq >= 1
    && typeof a.hash === 'string' && /^[0-9a-f]{64}$/.test(a.hash);
  if (!forma) throw SEM_ANCORA(`${ANCORA} fora da forma {sessao, seq, hash}`);
  const achou = (linhasPorArquivo.get(`events.${a.sessao}.jsonl`) ?? []).some((l) => JSON.parse(l).seq === a.seq && sha(l) === a.hash);
  if (!achou) {
    throw SEM_ANCORA(`a âncora aponta para o entrega.inicio ${a.sessao}/${a.seq}, que não está no diário: cauda apagada ou diário trocado; nada foi feito`);
  }
}

/** Grava a âncora do `inicio` que acabou de entrar no diário da sessão: a última linha do arquivo. Atômica (tmp + rename); falha ⇒ `ancora_nao_gravada`. */
function gravarAncora(c) {
  const tmp = join(c.dirEntrega, ANCORA_TMP);
  let fd = null;
  try {
    const ls = readFileSync(join(c.dirEntrega, `events.${c.sessao}.jsonl`), 'utf8').split('\n').filter((l) => l !== '');
    const linha = ls.at(-1);
    const o = JSON.parse(linha);
    if (o.tipo !== 'entrega.inicio' || !Number.isSafeInteger(o.seq)) throw new Error('a última linha do diário não é o entrega.inicio');
    fd = openSync(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW, 0o644);
    writeSync(fd, `${JSON.stringify({ sessao: c.sessao, seq: o.seq, hash: sha(linha) })}\n`);
    fsyncSync(fd);
    closeSync(fd);
    fd = null;
    renameSync(tmp, join(c.dirEntrega, ANCORA));
  } catch (e) {
    if (fd !== null) try { closeSync(fd); } catch { /* já fechado */ }
    throw new Falha('ancora_nao_gravada', `${ANCORA} não gravada (${e.code ?? e.message}): o deploy NÃO rodou; o entrega.inicio ficou sem fim e a próxima decisão é parar`);
  }
}

// ─────────────────────────────────────────────────────────────── pré-condições comuns

/** `.harness/PAUSAR` na raiz principal ou no topo da worktree. Exportada para o painel (E4, T9): a mesma regra, sem 3ª cópia. */
export function pausado(c) {
  if (existsSync(join(c.raiz, '.harness', 'PAUSAR'))) return true;
  try {
    return existsSync(join(git(c.cwd, 'rev-parse', '--show-toplevel'), '.harness', 'PAUSAR'));
  } catch {
    return false; // o principal já foi conferido
  }
}

/** 'existe', 'ausente' (só ENOENT e ENOTDIR) ou o código do erro de quem não se deixa ler: ilegível nunca conta como ausente. */
function estadoDe(caminho) {
  try { lstatSync(caminho); return 'existe'; } catch (e) { return e.code === 'ENOENT' || e.code === 'ENOTDIR' ? 'ausente' : e.code; }
}

/** A pausa do `executar`: os lugares de `pausado`, mas não ter conseguido ler também para. */
function recusarSePausado(c) {
  const conferir = (topo) => {
    const estado = estadoDe(join(topo, '.harness', 'PAUSAR'));
    if (estado === 'existe') throw new Falha('pausado', '.harness/PAUSAR presente: nada roda');
    if (estado !== 'ausente') throw new Falha('pausado', `não consegui ler .harness/PAUSAR em ${topo} (${estado}): sem saber se há pausa, nada roda`);
  };
  conferir(c.raiz);
  let topo;
  try { topo = git(c.cwd, 'rev-parse', '--show-toplevel'); } catch (e) {
    throw new Falha('git_falhou', `não consegui conferir se há .harness/PAUSAR no checkout de ${c.cwd} (${e.message}): nada foi rodado nem gravado; repita`);
  }
  conferir(topo);
}

// ─────────────────────────────────────────────────────────────── a raiz e o checkout da entrega (só o `executar`)

/** Nome colado num comando do shell: aspas só quando ele tem algo além de letras, dígitos e `._/@%+=:,-`. */
const paraShell = (s) => (/^[\w./@%+=:,-]+$/.test(s) ? s : `'${s.replaceAll("'", "'\\''")}'`);
/** Os checkouts secundários que carregam a entrega; vazio com ela no principal, sem checkout ou sem git. */
const secundariosDe = (l) => (l.motivo === 'secundario' || l.motivo === 'varios' ? l.candidatos : []);
/** A branch da raiz principal, da lista de worktrees já lida; `null` em HEAD solto. */
const branchDaRaiz = (c) => worktreesDe(c.raiz).principal?.branch ?? null;
/**
 * Os comandos, na ordem e para rodar na raiz, que a levam à base com o merge de `cands` nela (sem `cands`, só levam à base): o merge entra na base, nunca num commit solto ou
 * noutra branch. A base aberta noutro checkout não abre também na raiz (`git switch` recusa): o merge vai lá e a raiz fica em HEAD solto na ponta da base; se a pasta desse
 * checkout sumiu, o registro dele sai antes. A base em rebase parado noutro checkout o git lista sem branch: esse rebase termina antes. Cada passo só vale se o anterior deu certo.
 */
function passosNaBase(c, branch, base, cands = []) {
  const outros = branch === base ? [] : worktreesDe(c.raiz).blocos ?? [];
  const aberto = outros.find((b) => b.branch === base);
  const noutro = aberto ?? outros.find((b) => branchDoRebase(b.caminho) === base);
  const viva = noutro !== undefined && estadoDe(join(noutro.caminho, '.git')) !== 'ausente';
  const merges = cands.map((b) => `\`git ${viva ? `-C ${paraShell(noutro.caminho)} ` : ''}merge ${paraShell(b.branch)}\``);
  const emOrdem = (passos) => passos.join(' e, só se der certo, ');
  if (viva) {
    const terminar = aberto === undefined ? [`\`git -C ${paraShell(noutro.caminho)} rebase --continue\``] : [];
    return `${emOrdem([...terminar, ...merges, `\`git switch --detach ${paraShell(base)}\``])} (a base ${base} está ${aberto === undefined ? 'num rebase parado' : 'aberta'} em ${noutro.caminho})`;
  }
  const soltar = noutro === undefined ? [] : [`\`git worktree remove ${paraShell(noutro.caminho)}\``];
  const ir = branch === base ? [] : [...soltar, `\`git switch ${paraShell(base)}\``];
  return emOrdem([...ir, ...merges]);
}

/** As 2 saídas de quem tem um checkout da entrega fora da raiz: o merge, ou remover o checkout. */
function saidasDoCheckout(c, cands, branch, base) {
  const remover = cands.map((b) => `\`git worktree remove ${paraShell(b.caminho)}\``).join(' e ');
  return `em ${c.raiz}, se falta o merge: ${passosNaBase(c, branch, base, cands)}; se a entrega já entrou por squash, rebase ou cherry-pick, ou se o checkout não será mesclado: ${remover}; depois repita`;
}

/**
 * `registro.md` fora do git da raiz com a entrega em checkout secundário: gerar de novo commitaria lá, em círculo; o que falta é a branch na raiz. Lança a recusa que diz isso
 * (e manda gerar antes, se nenhum checkout o tem commitado). Sem checkout secundário só volta, e vale a mensagem de sempre.
 */
function recusarRegistroNoSecundario(c, caminho) {
  const naoLi = (causa) => new Falha('git_falhou', `${caminho} não está no git da raiz ${c.raiz}, e não consegui conferir se está no checkout da entrega (${causa}): nada foi rodado nem gravado; repita`);
  const lido = checkoutParaLer(c.raiz, c.entrega);
  if (lido.motivo === 'sem_git') throw naoLi(semLeio(lido.aviso));
  const origin = lerConfigOrigin(c.raiz);
  if (originNaoLido(origin)) throw naoLi(origin.motivo);
  const trancado = checkoutIlegivel(c, lido, idPadraoDoConfig(origin.cfg));
  if (trancado !== undefined) throw naoLi(trancado);
  const cands = secundariosDe(lido);
  if (cands.length === 0) return;
  let com;
  let resolvida;
  try {
    com = cands.filter((b) => gitComPrazo(c.raiz, 'ls-tree', '--name-only', `refs/heads/${b.branch}`, '--', caminho) !== '');
    resolvida = lerBaseEstrita(c, origin);
  } catch (e) { throw naoLi(causaDoGit(e)); }
  const lista = com.length > 0 ? com : cands;
  const onde = lista.map((b) => `${b.caminho} (branch ${b.branch})`).join('; ');
  const estado = com.length > 0
    ? `está commitado no checkout ${onde}: traga a branch à raiz`
    : `nem no checkout da entrega, ${onde}: rode \`loop.mjs registro --entrega ${c.entrega}\` (gera e commita lá) e depois traga a branch à raiz`;
  throw new Falha('registro_nao_commitado', `${caminho} não está no git da raiz ${c.raiz}; ${estado}, em ${c.raiz}: ${passosNaBase(c, branchDaRaiz(c), resolvida.base, lista)}; depois repita. A entrega não sobe sem o registro no HEAD da raiz`);
}

/** A ponta de `branch` está contida no HEAD da raiz? `{ sim }`, ou `{ causa }` quando não se sabe: só o rc 1 do git é "não". */
function contidaNaRaiz(c, branch) {
  try {
    execFileSync('git', ['-C', c.raiz, 'merge-base', '--is-ancestor', `refs/heads/${branch}`, 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'ignore', 'pipe'], env: envDoGit(), timeout: PRAZO_GIT_PADRAO_MS });
    return { sim: true };
  } catch (e) {
    if (e.status === 1) return { sim: false };
    return { causa: String(e.stderr ?? '').trim().split('\n').at(-1) || e.code || e.message };
  }
}

/** O commit e a branch (`null` em HEAD solto) da raiz agora, pelo git e não pela lista guardada. Lança se o git falha ou vence o prazo. */
function fotoDaRaiz(c) {
  const saida = execFileSync('git', ['-C', c.raiz, 'rev-parse', 'HEAD', '--symbolic-full-name', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: PRAZO_GIT_PADRAO_MS, env: envDoGit() });
  const [head, ref] = saida.trim().split('\n');
  return { head, branch: ref === 'HEAD' ? null : ref.replace(/^refs\/heads\//, '') };
}

/** `fluxo.idPadrao` de um config já lido: ausente, não texto, vazio, longo (> 200) ou regex inválida ⇒ o padrão (a regra de `idPadraoDe`, que relê o git e esconde a falha dele). */
function idPadraoDoConfig(cfg) {
  const v = cfg?.fluxo?.idPadrao;
  if (typeof v !== 'string' || v.length === 0 || v.length > 200) return PADROES.idPadrao;
  try { new RegExp(v); } catch { return PADROES.idPadrao; }
  return v;
}

/** O config de origin que o git não leu (refs ou arquivo); ausente e inválido são resposta. */
const originNaoLido = (origin) => origin.motivo === MOTIVO_ORIGIN_REFS_NAO_LIDAS || origin.motivo === MOTIVO_ORIGIN_CONFIG_NAO_LIDA;
/** O aviso de `checkoutParaLer` ou `dirDoPlano` sem o fim que diz ter lido da raiz: aqui ele é causa de recusa. */
const semLeio = (aviso) => aviso.replace(/: leio da raiz( principal)?$/, '');
const causaDoGit = (e) => String(e.stderr ?? '').trim().split('\n').at(-1) || e.code || e.message;
/** Leitura que decide o deploy: com prazo, e lança em toda falha (saída vazia com rc 0 é resposta). */
const gitComPrazo = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: PRAZO_GIT_PADRAO_MS, env: envDoGit(), maxBuffer: 64 * 1024 * 1024 }).trim();

/** A base da entrega (`{ base, aviso? }`), pela regra de `lerBaseDaEntrega` e o `origin` já lido. Lança se o git não lê o config do HEAD: a lib o daria por ausente. */
function lerBaseEstrita(c, origin) {
  const nome = 'harness.config.json';
  let doHead = null;
  if (gitComPrazo(c.raiz, 'ls-tree', '--name-only', 'HEAD', '--', nome) !== '') {
    const texto = gitComPrazo(c.raiz, 'show', `HEAD:${nome}`);
    try { doHead = JSON.parse(texto); } catch { /* não é JSON: sem base declarada, como na lib */ }
  }
  return resolverBaseEntrega(lerConfigEntrega(origin.cfg), origin.cfg?.entrega?.base !== undefined, doHead);
}

/** O checkout secundário da entrega que existe e não se deixa ler (`<caminho> (<erro>)`): a lib o daria por apagado. `undefined` sem nenhum, ou com a entrega no principal (`lido`). */
function checkoutIlegivel(c, lido, idPadrao) {
  if (lido.motivo === 'principal') return undefined;
  for (const b of worktreesDe(c.raiz).blocos.slice(1)) {
    if (b.branch === null || b.branch.startsWith('wt/') || idDaBranch(b.branch, idPadrao) !== c.entrega) continue;
    const estado = estadoDe(join(b.caminho, '.git'));
    if (estado !== 'existe' && estado !== 'ausente') return `checkout ilegível: ${b.caminho} (${estado})`;
  }
  return undefined;
}

/**
 * O empate de `dirDoPlano` relido, porque lá a data que o git não leu também vira empate. Devolve o aviso do empate verdadeiro (mesma data, ou plano sem commit);
 * lança se o git não responde, ou se as 2 datas existem e diferem (a falha foi passageira).
 */
function relerEmpate(c, checkout) {
  const rel = join('.harness', 'entregas', c.entrega, 'plano.json');
  const [raiz, dele] = [c.raiz, checkout].map((onde) => {
    const data = gitComPrazo(onde, 'log', '-1', '--format=%ct', '--', rel);
    if (!/^\d*$/.test(data)) throw new Error(`data de commit estranha em ${onde}: ${data.slice(0, 80)}`);
    return data;
  });
  if (raiz !== '' && dele !== '' && raiz !== dele) throw new Error('as datas de commit dos 2 planos diferem, e a 1ª leitura não as viu');
  const sujo = gitComPrazo(checkout, 'status', '--porcelain', '--', rel) !== '';
  return `plano lido: o de ${c.raiz}; o plano.json de ${checkout} difere e ${sujo ? 'tem mudança sem commit' : 'tem a mesma data de commit (ou nenhuma)'}`;
}

/** A branch que o rebase parado em `caminho` está refazendo, lida da pasta do git desse checkout; `null` sem rebase ou se não deu para ler. */
function branchDoRebase(caminho) {
  try {
    const pastaGit = resolve(caminho, readFileSync(join(caminho, '.git'), 'utf8').replace(/^gitdir: /, '').trim());
    const nome = ['rebase-merge', 'rebase-apply'].map((d) => join(pastaGit, d, 'head-name')).find((f) => existsSync(f));
    return /^refs\/heads\/(.+)$/m.exec(readFileSync(nome, 'utf8'))?.[1] ?? null;
  } catch { return null; }
}

/**
 * Os checkouts secundários em HEAD solto que podem ser da entrega, e que por isso ninguém comparou com a raiz; '' sem nenhum. O rebase parado diz a branch dele, e a de outra
 * entrega ou de task fica fora; HEAD solto sem rebase não diz de quem é, e entra. Fora também as worktrees de task do loop e a pasta que sumiu.
 */
function soltosSemComparar(c, idPadrao) {
  const dasTasks = join(worktreesDe(c.raiz).principal.caminho, '.harness', 'worktrees') + sep;
  const ditos = [];
  for (const b of worktreesDe(c.raiz).blocos.slice(1)) {
    if (b.branch !== null || b.caminho.startsWith(dasTasks) || estadoDe(join(b.caminho, '.git')) === 'ausente') continue;
    const refaz = branchDoRebase(b.caminho);
    if (refaz === null) ditos.push(`${b.caminho} (em HEAD solto)`);
    else if (!refaz.startsWith('wt/') && idDaBranch(refaz, idPadrao) === c.entrega) ditos.push(`${b.caminho} (rebase parado de ${refaz})`);
  }
  return ditos.length === 0 ? '' : `não comparei com a raiz o checkout sem branch, que pode ter código ou plano da ${c.entrega}: ${ditos.join('; ')}`;
}

/**
 * As 3 perguntas da raiz (ver o cabeçalho), na ordem R, P, C. Só lê. `forma` 'avisa' troca as 3 recusas de regra por `aviso_raiz`; não ter comparado recusa nas duas formas,
 * e a raiz que mudou de branch ou de commit durante as perguntas também.
 * Devolve os campos a somar à saída (`aviso_plano`, `aviso_raiz`); a recusa leva o `aviso` da config e o `aviso_plano`.
 */
function conferirRaiz(c, p, forma) {
  const { base } = p.config;
  const campos = {};
  const recusa = (erro, texto) => new Falha(erro, texto, { ...(p.aviso !== undefined ? { aviso: p.aviso } : {}), ...campos });
  const naoConferido = (causa, oQue = `em que checkout está o plano da ${c.entrega}`) => recusa('plano_nao_conferido', `não consegui conferir ${oQue} (${causa}): nada foi rodado nem gravado; repita (se continuar, resolva antes essa causa)`);
  const avisos = [];
  const regra = (erro, texto) => {
    if (forma !== 'avisa') throw recusa(erro, `${texto}. Nada foi rodado nem gravado`);
    avisos.push(`${erro}: ${texto}`);
  };
  const foto = () => {
    try { return fotoDaRaiz(c); } catch (e) {
      throw recusa('git_falhou', `não consegui ler a branch e o commit da raiz ${c.raiz} (${String(e.stderr ?? '').trim().split('\n').at(-1) || e.code || e.message}): nada foi rodado nem gravado; repita`);
    }
  };
  const antes = foto();
  esquecerWorktrees(c.raiz); // processo longo: a repetição não decide pela lista de antes
  const d = dirDoPlano(c.raiz, c.entrega); // a mesma escolha do `decidir`
  const causa = () => semLeio(d.aviso);
  if (d.motivo === 'sem_git') throw naoConferido(causa());
  if (d.aviso !== null && d.motivo !== 'plano_ilegivel') campos.aviso_plano = d.aviso;
  // `dirDoPlano` respondeu: a lista de checkouts está guardada, e as 2 linhas abaixo leem a mesma. A forma do id não: o módulo dele não a devolve, e aqui o config é lido de novo
  const lido = checkoutParaLer(c.raiz, c.entrega);
  const cands = secundariosDe(lido);
  if (d.motivo === 'empate') {
    delete campos.aviso_plano; // a recusa não afirma um empate que não foi conferido
    try { campos.aviso_plano = relerEmpate(c, lido.caminho); } catch (e) { throw naoConferido(causaDoGit(e), `qual plano da ${c.entrega} é o mais novo`); }
  }
  const branch = branchDaRaiz(c);
  const origin = lerConfigOrigin(c.raiz);
  if (originNaoLido(origin)) throw naoConferido(origin.motivo, `de que entrega é a branch da raiz ${c.raiz}`);
  const idPadrao = idPadraoDoConfig(origin.cfg);
  let relida;
  try { relida = lerBaseEstrita(c, origin); } catch (e) { throw naoConferido(causaDoGit(e), 'qual é a base da entrega'); }
  if (relida.base !== base || relida.aviso !== p.avisoDaBase) throw naoConferido('a 1ª leitura do config deu outra resposta', 'qual é a base da entrega');
  const trancado = checkoutIlegivel(c, lido, idPadrao);
  if (trancado !== undefined) throw naoConferido(trancado);
  if (d.motivo === 'secundario_sem_plano') {
    const arq = join(lido.caminho, '.harness', 'entregas', c.entrega, 'plano.json');
    const estado = estadoDe(arq);
    if (estado !== 'ausente') throw naoConferido(`plano.json ilegível em ${arq} (${estado === 'existe' ? 'não é arquivo' : estado})`);
  }
  const soltos = lido.motivo === 'principal' ? '' : soltosSemComparar(c, idPadrao);
  if (soltos !== '') campos.aviso_plano = campos.aviso_plano === undefined ? soltos : `${campos.aviso_plano} | ${soltos}`;

  // R. A base antes: o nome dela pode ter a forma de um id. Branch de task (`wt/…`) de outra entrega também conta: traz o código dela pela metade
  const id = branch === base ? null : idDaBranch(branch, idPadrao);
  if (id !== null && id !== c.entrega) {
    regra('raiz_em_outra_entrega', `a raiz ${c.raiz} está na branch ${branch}, da entrega ${id}, e o deploy da ${c.entrega} levaria o código dela junto: em ${c.raiz}, rode ${passosNaBase(c, branch, base)} e repita`);
  }

  // P. O plano da raiz é o que o `decidir` leria?
  if (d.motivo === 'plano_ilegivel') throw naoConferido(causa());
  if (d.checkout !== c.raiz) {
    let dele;
    try { dele = readFileSync(join(d.dir, 'plano.json'), 'utf8'); } catch (e) { throw naoConferido(`plano.json ilegível em ${d.dir}: ${e.code ?? e.message}`); }
    if (dele !== p.textoDoPlano) {
      regra('plano_divergente', `o plano da ${c.entrega} na raiz não é o que o \`decidir\` lê: o de ${d.checkout} é mais novo e diferente; ${saidasDoCheckout(c, cands, branch, base)}`);
    }
  }

  // C. Todo checkout secundário da entrega, não só o do plano
  const fora = [];
  for (const b of cands) {
    const r = contidaNaRaiz(c, b.branch);
    if (r.causa !== undefined) throw recusa('git_falhou', `não consegui conferir se a raiz ${c.raiz} contém a branch ${b.branch} (${r.causa}): nada foi rodado nem gravado; repita`);
    if (!r.sim) fora.push(b);
  }
  if (fora.length > 0) {
    regra('entrega_fora_da_raiz', `a raiz ${c.raiz} (${branch === null ? 'em HEAD solto' : `na branch ${branch}`}) não contém o código da ${c.entrega} que está em ${fora.map((b) => `${b.caminho} (branch ${b.branch})`).join('; ')}: ${saidasDoCheckout(c, fora, branch, base)}`);
  }
  if (avisos.length > 0) campos.aviso_raiz = avisos.join(' | ');

  // Por último, colado no 1º evento: a raiz ainda é a que respondeu? A branch é a da lista, que decidiu R
  const agora = foto();
  if (agora.head !== antes.head || agora.branch !== branch) {
    const dita = (b, head) => `${b ?? 'HEAD solto'} em ${head.slice(0, 10)}`;
    throw recusa('plano_nao_conferido', `a raiz ${c.raiz} mudou durante a conferência (era ${dita(branch, antes.head)}, agora é ${dita(agora.branch, agora.head)}): nada foi rodado nem gravado; repita`);
  }
  return campos;
}

/** REQ-REG-1: `registro.md` rastreado e igual ao HEAD do checkout da entrega (`checkoutParaLer`, não a pasta do plano); senão `registro_nao_commitado` com o comando que o gera e commita. `soRaiz` (o `executar`): a raiz principal, como antes. */
function conferirRegistro(c, { soRaiz }) {
  const onde = soRaiz ? c.raiz : comPrazoCurto(() => checkoutParaLer(c.raiz, c.entrega)).caminho;
  const caminho = join('.harness', 'entregas', c.entrega, 'registro.md');
  const falha = (porque) => new Falha('registro_nao_commitado', `${caminho} ${porque}${onde !== c.raiz ? ` (em ${onde})` : ''}: rode \`loop.mjs registro --entrega ${c.entrega}\` (gera e commita só ele); a entrega não sobe sem o registro no HEAD`);
  /** O "não" destes 2 comandos é o rc 1; outro rc é o git que não respondeu, e não falta de commit. */
  const semResposta = (e) => { if (e.status !== 1) throw new Falha('git_falhou', `não consegui conferir se ${caminho} está commitado na raiz ${c.raiz} (${e.message}): nada foi rodado nem gravado; repita`); };
  try {
    git(onde, '--literal-pathspecs', 'ls-files', '--error-unmatch', '--', caminho);
  } catch (e) {
    if (soRaiz) { semResposta(e); recusarRegistroNoSecundario(c, caminho); }
    throw falha('não está no git');
  }
  try {
    git(onde, '--literal-pathspecs', 'diff', '--quiet', 'HEAD', '--', caminho);
  } catch (e) {
    if (soRaiz) semResposta(e);
    throw falha('tem mudança sem commit');
  }
}

/** P3 a P6: pausa, plano, diário, entrega completa e política efetiva. Nada gravado. */
function preparar(c, agoraMs, { conferirPausa = true, soRaiz = false } = {}) {
  if (soRaiz) recusarSePausado(c);
  else if (conferirPausa && pausado(c)) throw new Falha('pausado', '.harness/PAUSAR presente: nada roda');
  const { plano, aviso: avisoPlano, texto } = carregarPlano(c, { soRaiz });
  try {
    const p = prepararDepoisDoPlano(c, agoraMs, { soRaiz, plano, avisoPlano });
    return soRaiz ? { ...p, textoDoPlano: texto } : p; // o `executar` compara o texto que já leu, não uma 2ª leitura
  } catch (e) {
    // o aviso do checkout nunca se perde: a recusa de depois do plano (registro, entrega incompleta…) também o leva
    if (e instanceof Falha && avisoPlano !== null) e.extra = { ...e.extra, aviso_plano: avisoPlano };
    throw e;
  }
}

function prepararDepoisDoPlano(c, agoraMs, { soRaiz, plano, avisoPlano }) {
  const linhasPorArquivo = new Map();
  const eventos = lerDiarioEstrito(c.dirEntrega, linhasPorArquivo);
  conferirAncora(c, linhasPorArquivo);
  if (!ordenar(eventos).ok) throw new Falha('diario_invalido', 'o diário da entrega não pôde ser ordenado; nada foi feito');
  const acao = proximaAcao(plano, eventos, SINAIS_NEUTROS);
  if (acao.tipo === 'parar' && acao.motivo === 'diario_invalido') throw new Falha('diario_invalido', 'o diário da entrega não passa na tabela de transições; nada foi feito');
  if (acao.tipo !== 'concluir') {
    throw new Falha('entrega_incompleta', `a entrega só sobe com todas as tasks integradas (próxima ação do loop: ${acao.tipo}${acao.motivo ? ` — ${acao.motivo}` : ''})`, { acao });
  }
  conferirRegistro(c, { soRaiz });
  const { origin, config, resolvida, avisos } = lerBaseDaEntrega(c.raiz, { lerConfigEntrega, resolverBaseEntrega });
  config.base = resolvida.base;
  const efetiva = politicaEfetiva(config, plano.politica_entrega);
  // o `executar` não decide pelo padrão (`sob_demanda`, sem comandos) quando o git não leu o config; a já entregue não depende dele
  const semPolitica = soRaiz && originNaoLido(origin)
    ? new Falha('git_falhou', `não consegui ler a política da entrega (${origin.motivo}): nada foi rodado nem gravado; repita`)
    : undefined;
  if (!efetiva.ok) throw semPolitica ?? new Falha(efetiva.erro, efetiva.mensagem);
  return {
    plano, eventos, config, efetiva, agoraMs,
    ...(soRaiz ? { semPolitica, avisoDaBase: resolvida.aviso } : {}),
    ...(avisoPlano !== null ? { avisoPlano } : {}),
    ...(avisos.length > 0 ? { aviso: avisos.join(' | ') } : {}),
  };
}

export const decisaoDe = (p) => decidirEntrega({
  politica: p.efetiva.politica,
  janela: p.efetiva.janela,
  exigeProd: p.plano.politica_entrega?.exige_prod === true,
  base: p.config.base,
  comandos: p.config.comandos,
  eventos: p.eventos,
  agoraMs: p.agoraMs,
});

/** Grava um evento do contexto. `append` pode ser trocado por `opts.append` (falha injetada). Lança `Falha('evento_nao_gravado')`. */
function gravar(c, opts, tipo, dados, ts = new Date().toISOString()) {
  let autor = 'desconhecido';
  try { autor = git(c.raiz, 'config', 'user.email') || autor; } catch { /* sem user.email: o diário aceita "desconhecido" */ }
  let r;
  try {
    r = (opts.append ?? diario.append)(c.dirEntrega, c.sessao, { ts, autor, sessao: c.sessao, agente: 'orquestrador', tipo, dados });
  } catch (e) {
    throw new Falha('evento_nao_gravado', `${tipo} não gravado: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!r.ok) throw new Falha('evento_nao_gravado', `${tipo} não gravado: ${r.erro}`);
  if (r.gravado !== 'evento') throw new Falha('evento_nao_gravado', `${tipo} recusado pelo canário do diário`);
}

// ─────────────────────────────────────────────────────────────── decidir

/** `decidir` em processo: a decisão e, só para `agendar` com `quando` inédito, `entrega.agendada`. */
export function decidirAgora(cwd, opts = {}) {
  try {
    const agoraMs = opts.agoraMs ?? Date.now();
    validarForma({ entrega: opts.entrega, sessao: opts.sessao });
    const c = contexto(cwd, { entrega: opts.entrega, sessao: opts.sessao });
    const p = preparar(c, agoraMs);
    const decisao = decisaoDe(p);
    if (decisao.tipo === 'agendar' && !p.eventos.some((e) => e.tipo === 'entrega.agendada' && e.dados?.quando === decisao.quando)) {
      gravar(c, opts, 'entrega.agendada', { quando: decisao.quando });
    }
    // GM-28 T9 (REQ-REG-7, #116): sem APROVADO do HEAD do checkout onde o comando roda, a decisão é a de sempre MAIS o aviso (campo `aviso_review`, fora do `aviso` da config de origin); nesta versão nunca recusa.
    let head = null;
    try { head = (opts.head ?? headDe)(cwd); } catch { /* o git não respondeu: sem HEAD não há review que case */ }
    const semReview = !revisadoNoHead(p.eventos, head);
    return {
      ok: true, decisao, politica: p.efetiva.politica,
      ...(p.aviso !== undefined ? { aviso: p.aviso } : {}),
      ...(p.avisoPlano !== undefined ? { aviso_plano: p.avisoPlano } : {}),
      ...(semReview ? { aviso_review: avisoSemReview(head) } : {}),
    };
  } catch (e) {
    return aSaida(e);
  }
}

/** O HEAD do checkout do `cwd` (o mesmo que `veredito-entrega` confere). Lança se o git não responde (o `decidirAgora` trata como "sem HEAD"). */
const headDe = (cwd) => git(cwd, 'rev-parse', 'HEAD');

// ─────────────────────────────────────────────────────────────── leitura sem efeito (painel) e devolver

/**
 * O pid do `entrega.lock` está vivo? `process.kill(pid, 0)` sem erro, ou `EPERM` (existe, é de outro usuário). Lock sem pid legível, pasta no lugar do
 * arquivo ou ilegível ⇒ `false`: o painel segue para a decisão (lock órfão com `inicio` sem `fim` é produção em estado desconhecido: PAROU é a verdade).
 */
function lockVivo(dirEntrega) {
  let texto;
  try { texto = readFileSync(join(dirEntrega, 'entrega.lock'), 'utf8'); } catch { return false; }
  const m = /^(\d{1,10})(?:\s|$)/.exec(texto);
  const pid = m === null ? NaN : Number(m[1]);
  if (!Number.isSafeInteger(pid) || pid < 1) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e?.code === 'EPERM';
  }
}

/**
 * `preparar` SEM efeito, para quem só lê (o painel). Nunca lança e nunca escreve (sem lock, sem append, sem âncora): `{ok:true, p}` (o mesmo `p` de
 * `preparar`) ou `{ok:false, erro, mensagem}`. Difere de `preparar` em três pontos: `.harness/PAUSAR` é ignorado (o painel mostra a pausa à parte; pular a
 * decisão esconderia um `parar` enquanto o loop está pausado); `entrega.lock` com pid vivo ⇒ `entrega_em_curso` (durante o deploy o `inicio` ainda não tem
 * `fim` e a decisão seria `parar nao_conseguiu`: o painel não pode acusar PAROU no meio de um deploy saudável); `acao ≠ concluir` ⇒ `entrega_incompleta`.
 */
export function prepararLeitura(cwd, opts = {}) {
  try {
    const agoraMs = opts.agoraMs ?? Date.now();
    validarForma({ entrega: opts.entrega, sessao: opts.sessao });
    const c = contexto(cwd, { entrega: opts.entrega, sessao: opts.sessao });
    if (lockVivo(c.dirEntrega)) {
      return { ok: false, erro: 'entrega_em_curso', mensagem: 'entrega.lock com processo vivo: a entrega está em curso; nada a decidir agora' };
    }
    return { ok: true, p: preparar(c, agoraMs, { conferirPausa: false }) };
  } catch (e) {
    return aSaida(e);
  }
}

/** Texto do `--motivo` (sem tocar disco): a 1ª recusa decide. Mesma régua de `formas.ts` e do canário do diário. */
function conferirMotivo(motivo) {
  if (typeof motivo !== 'string' || motivo.trim() === '') throw new Falha('motivo_vazio', '--motivo vazio: diga por que a entrega volta');
  const n = [...motivo].length;
  if (n > MOTIVO_MAX) throw new Falha('motivo_longo', `--motivo com ${n} caracteres: máximo ${MOTIVO_MAX}`);
  if (/\p{Cc}/u.test(motivo)) throw new Falha('motivo_invalido', '--motivo com caractere de controle (quebra de linha, tab…): uma linha de texto');
  // sem este pré-teste, `append` gravaria um `diario.recusa` (o canário recusa o evento mas grava a recusa): aqui são 0 bytes
  if (diario.recusaCanario(motivo) !== null) throw new Falha('motivo_recusado', '--motivo parece conter segredo: nada foi gravado (e o texto não é repetido aqui)');
}

/**
 * `devolver` em processo: o dono mandou a entrega de volta (botão do painel). Grava `entrega.devolvida {motivo}` e NADA mais: não roda `config.comandos`,
 * não confere o checkout, nunca escreve `comando` (o comando é remontado pelo id da entrega). Só com a decisão `subir`: só o deploy que `executar` rodaria
 * vira botão. Mesmo motivo vigente (depois do último `entrega.inicio`) ⇒ `ok:true, gravado:false`. Recusa com `ok:false` e 0 bytes, na ordem: forma de
 * `--entrega`/`--sessao` · motivo (vazio, longo, controle, canário) · lock · erros de `preparar` · `nao_subiu` · relógio. `opts`: `{motivo, entrega, sessao, agoraMs, append}`.
 */
export function devolverEntrega(cwd, opts = {}) {
  let lock = null;
  try {
    const agoraMs = opts.agoraMs ?? Date.now();
    validarForma({ entrega: opts.entrega, sessao: opts.sessao });
    conferirMotivo(opts.motivo);
    const { motivo } = opts;
    const c = contexto(cwd, { entrega: opts.entrega, sessao: opts.sessao });
    lock = pegarLock(c.dirEntrega);
    const p = preparar(c, agoraMs);
    const decisao = decisaoDe(p);
    const base = { ...(p.aviso !== undefined ? { aviso: p.aviso } : {}), ...(p.avisoPlano !== undefined ? { aviso_plano: p.avisoPlano } : {}) };
    if (decisao.tipo !== 'subir') {
      return { ok: false, erro: 'nao_subiu', mensagem: `a decisão é "${decisao.tipo}", não "subir": só o deploy que \`executar\` rodaria pode ser devolvido; nada foi gravado`, decisao, ...base };
    }
    const ord = ordenar(p.eventos);
    if (!ord.ok) throw new Falha('diario_invalido', 'o diário da entrega não pôde ser ordenado; nada foi gravado');
    const iInicio = ord.eventos.reduce((a, e, i) => (e.tipo === 'entrega.inicio' ? i : a), -1);
    const ultima = ord.eventos.slice(iInicio + 1).filter((e) => e.tipo === 'entrega.devolvida').at(-1);
    if (ultima !== undefined && ultima.dados?.motivo === motivo) return { ok: true, gravado: false, ...base };
    // o candidato na ORDEM REAL do diário: relógio de outra sessão à frente o poria antes do `entrega.inicio`, e o pedido não valeria para a decisão de agora
    const ts = new Date().toISOString();
    const minhas = p.eventos.filter((e) => e.sessao === c.sessao).map((e) => e.seq);
    const candidato = { seq: (minhas.length > 0 ? Math.max(...minhas) : 0) + 1, ts, autor: 'x', sessao: c.sessao, agente: 'orquestrador', tipo: 'entrega.devolvida', dados: { motivo }, hash_anterior: null };
    const comCandidato = ordenar([...p.eventos, candidato]);
    if (!comCandidato.ok) throw new Falha('diario_invalido', 'o diário ficaria fora de ordem com o pedido; nada foi gravado');
    if (comCandidato.eventos.indexOf(candidato) < comCandidato.eventos.reduce((a, e, i) => (e.tipo === 'entrega.inicio' ? i : a), -1)) {
      throw new Falha('relogio_do_diario', 'um evento do diário tem relógio à frente do agora: na ordem do diário o pedido cairia antes do último entrega.inicio e não valeria; nada foi gravado');
    }
    gravar(c, opts, 'entrega.devolvida', { motivo }, ts);
    return { ok: true, gravado: true, evento: { tipo: 'entrega.devolvida', motivo }, ...base };
  } catch (e) {
    return aSaida(e);
  } finally {
    soltarLock(lock);
  }
}

// ─────────────────────────────────────────────────────────────── executar

function pegarLock(dir) {
  // sem a pasta da entrega não há plano nem o que travar: a recusa vem de `plano_ausente`, sem criar pasta
  if (!existsSync(dir)) return null;
  const arq = join(dir, 'entrega.lock');
  let fd;
  try {
    fd = openSync(arq, 'wx');
  } catch (e) {
    if (e.code === 'EEXIST') {
      throw new Falha('entrega_em_curso', `${arq} existe: outra execução da entrega está em curso, ou morreu no meio; o lock órfão não é quebrado (o estado de produção é desconhecido): confira e remova à mão`);
    }
    throw new Falha('lock_indisponivel', `não consegui criar ${arq} (${e.code ?? e.message}); nada foi feito`);
  }
  try { writeSync(fd, `${process.pid} ${new Date().toISOString()}\n`); } finally { closeSync(fd); }
  return arq;
}

function soltarLock(arq) {
  if (arq === null) return;
  try { unlinkSync(arq); } catch { /* o próximo `executar` verá o lock: lado seguro */ }
}

/** `git status` rastreado do principal, sem os arquivos do diário (`events.*.jsonl`: versionados na branch, mudam a cada evento); `plano.json` e o resto contam. */
function conferirCheckout(c) {
  let saida;
  try {
    saida = git(c.raiz, 'status', '--porcelain', '--untracked-files=no', '--', '.', ':(exclude,glob).harness/entregas/*/events.*.jsonl');
  } catch (e) {
    throw new Falha('git_falhou', `não consegui conferir o checkout principal (${e.message}); nada foi feito`);
  }
  if (saida !== '') {
    const linhas = saida.split('\n');
    throw new Falha('checkout_sujo', `o checkout principal tem mudança rastreada sem commit (${linhas.slice(0, 5).join('; ')}${linhas.length > 5 ? '; …' : ''}): o comando declarado vem de origin/HEAD e o arquivo que roda é o local; commite ou descarte antes`);
  }
}

const matarGrupo = (pid) => {
  if (!Number.isInteger(pid) || pid <= 1) return;
  try { process.kill(-pid, 'SIGKILL'); } catch { /* grupo já vazio */ }
};

/**
 * Uma etapa: processo líder `detached` (grupo próprio), sem shell. O fim é o `exit` do líder; no prazo, ou ao sair o líder, o grupo inteiro morre
 * com SIGKILL. Estouro, rc ≠ 0, sinal ou `error` (`ENOENT`, `EACCES`…) = falha. stdout e stderr num anel dos últimos 2.000 caracteres, sem `maxBuffer`.
 */
function rodarComando(argv, cwd, timeoutS) {
  return new Promise((resolve) => {
    let anel = '';
    let veredito = null;
    let estouro = false;
    let resolvido = false;
    let timer = null;
    let graca = null;
    let child = null;
    const concluir = () => {
      if (resolvido) return;
      resolvido = true;
      clearTimeout(timer);
      clearTimeout(graca);
      child?.stdout?.destroy();
      child?.stderr?.destroy();
      let saida = anel;
      // anel cheio: a 1ª linha pode ter perdido o começo (e o prefixo do segredo com ele); descarta o pedaço
      // sem `\n` (linha única gigante): descarta até o 1º espaço em branco; sem nenhum, nada do anel é confiável
      if (saida.length >= ANEL_MAX) {
        if (saida.includes('\n')) saida = saida.slice(saida.indexOf('\n') + 1);
        else {
          const ws = saida.search(/\s/);
          saida = ws === -1 ? '[cortado]' : saida.slice(ws + 1);
        }
      }
      resolve({ ok: veredito.falha === undefined, ...(veredito.falha === undefined ? {} : { falha: veredito.falha }), saida });
    };
    try {
      child = spawn(argv[0], argv.slice(1), { cwd, shell: false, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch {
      veredito = { falha: 'erro' };
      concluir();
      return;
    }
    const alimentar = (pedaco) => { anel = (anel + pedaco).slice(-ANEL_MAX); };
    for (const s of [child.stdout, child.stderr]) {
      s.setEncoding('utf8');
      s.on('data', alimentar);
      s.on('error', () => {});
    }
    child.on('error', () => {
      if (veredito === null) veredito = { falha: 'erro' };
      matarGrupo(child.pid);
      concluir();
    });
    child.on('exit', (codigo, sinal) => {
      if (veredito !== null) return;
      matarGrupo(child.pid);
      if (estouro) veredito = { falha: 'timeout' };
      else if (sinal !== null) veredito = { falha: 'sinal' };
      else if (codigo !== 0) veredito = { falha: 'rc' };
      else veredito = {};
      graca = setTimeout(concluir, GRACA_MS);
    });
    child.on('close', () => { if (veredito !== null) concluir(); });
    timer = setTimeout(() => {
      estouro = true;
      matarGrupo(child.pid);
    }, timeoutS * 1000);
  });
}

const PEM_BEGIN = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY[A-Z0-9 ]*-----/;
const PEM_END = /-----END [A-Z0-9 ]*PRIVATE KEY[A-Z0-9 ]*-----/;

/**
 * Redação por linha pelo canário do diário, mais o BLOCO de chave PEM inteiro: de `-----BEGIN ... PRIVATE KEY-----` até o `-----END`
 * (inclusive) as linhas são o corpo da chave e o canário não as reconhece. Sem `END` o bloco vai até o fim da saída; `END` sem `BEGIN`
 * (o anel cortou o começo) redige do início da saída até ele.
 */
const redigir = (texto) => {
  const linhas = texto.split('\n');
  const oculta = linhas.map(() => false);
  let dentro = false;
  linhas.forEach((l, i) => {
    if (!dentro && PEM_BEGIN.test(l)) {
      oculta[i] = true;
      dentro = !PEM_END.test(l);
    } else if (!dentro && PEM_END.test(l)) {
      for (let j = 0; j <= i; j++) oculta[j] = true;
    } else if (dentro) {
      oculta[i] = true;
      if (PEM_END.test(l)) dentro = false;
    }
  });
  return linhas.map((l, i) => ((l !== '' && oculta[i]) || diario.recusaCanario(l) !== null ? '[redigido]' : l)).join('\n');
};

/** `executar` em processo. `opts`: `{ entrega, sessao, agoraMs, append, formaDaRaiz }` (a última só em processo: o CLI não a aceita). Devolve a saída; nunca lança. */
export async function executarEntrega(cwd, opts = {}) {
  let lock = null;
  try {
    const agoraMs = opts.agoraMs ?? Date.now();
    validarForma({ entrega: opts.entrega, sessao: opts.sessao });
    const c = contexto(cwd, { entrega: opts.entrega, sessao: opts.sessao });
    lock = pegarLock(c.dirEntrega);
    const p = preparar(c, agoraMs, { soRaiz: true });
    conferirCheckout(c);
    const decisao = decisaoDe(p);
    const base = p.aviso !== undefined ? { aviso: p.aviso } : {};
    if (decisao.tipo === 'entregue') return { ok: true, decisao, ...base };
    if (p.semPolitica !== undefined) throw p.semPolitica;
    if (decisao.tipo !== 'subir') {
      return { ok: false, erro: 'nao_subiu', mensagem: `a decisão é "${decisao.tipo}", não "subir": nada foi rodado nem gravado`, decisao, ...base };
    }
    const daRaiz = conferirRaiz(c, p, opts.formaDaRaiz ?? FORMA_DA_RAIZ);
    try {
      return { ...(await subir(c, p, opts, decisao)), ...base, ...daRaiz };
    } catch (e) {
      if (e instanceof Falha) e.extra = { ...e.extra, ...daRaiz }; // o aviso não se perde na recusa de antes do deploy
      throw e;
    }
  } catch (e) {
    return aSaida(e);
  } finally {
    soltarLock(lock);
  }
}

async function subir(c, p, opts, decisao) {
  const { config } = p;
  // E0 e E1: antes do deploy. Falha de append aborta; nada rodou e não fica `inicio` órfão (a ordem é o contrato)
  gravar(c, opts, 'producao.acesso', { ambiente: 'prod', acao: 'escrita', alvo: 'entrega:deploy' });
  gravar(c, opts, 'entrega.inicio', { politica: p.efetiva.politica });
  gravarAncora(c); // falha ⇒ o deploy não roda; o `inicio` fica sem `fim` (próxima decisão: parar)
  // depois do `inicio` nenhuma falha de append interrompe a sequência de comandos
  const avisos = [];
  const reg = (tipo, dados) => {
    try { gravar(c, opts, tipo, dados); } catch (e) { avisos.push(e.message); }
  };
  const etapas = [];
  const etapa = async (nome) => {
    const cmd = config.comandos[nome];
    const r = await rodarComando(cmd.argv, c.raiz, cmd.timeout_s);
    const comando = cmd.argv.join(' ');
    etapas.push({
      etapa: nome, comando: diario.recusaCanario(comando) === null ? comando : '[redigido]', ok: r.ok, ...(r.ok ? {} : { falha: r.falha }), saida: redigir(r.saida),
    });
    return r.ok;
  };
  const resumo = () => etapas.map((e) => `${e.etapa}: ${e.comando} (${e.ok ? 'ok' : 'falhou'})`).join('; ');
  const avisosCampo = () => (avisos.length > 0 ? { avisos } : {});

  let origem;
  if (await etapa('deploy')) {
    const smokeOk = await etapa('smoke');
    reg('entrega.smoke', { ok: smokeOk });
    if (smokeOk) {
      reg('entrega.fim', { ok: true });
      if (avisos.length > 0) {
        return { ok: false, erro: 'evento_nao_gravado', mensagem: `a entrega rodou, mas ${avisos.length} evento(s) não foram gravados: a próxima decisão para (inicio sem fim)`, etapas, decisao, systemMessage: resumo(), avisos };
      }
      return { ok: true, etapas, decisao, systemMessage: resumo() };
    }
    origem = 'smoke';
  } else {
    origem = 'deploy';
  }
  // R0: deploy ou smoke falhou; prod em estado desconhecido, então o rollback roda
  reg('producao.acesso', { ambiente: 'prod', acao: 'escrita', alvo: 'entrega:rollback' });
  const rollbackOk = await etapa('rollback');
  reg('entrega.rollback', { ok: rollbackOk });
  if (rollbackOk) {
    reg('entrega.fim', { ok: false, motivo: origem });
    reg('loop.parar', { motivo: origem === 'smoke' ? 'smoke' : 'nao_conseguiu' });
  } else {
    reg('entrega.fim', { ok: false, motivo: 'rollback' });
    reg('loop.parar', { motivo: 'rollback' });
  }
  return {
    ok: false,
    erro: 'etapa_falhou',
    mensagem: `${origem === 'smoke' ? 'o smoke' : 'o deploy'} falhou; rollback ${rollbackOk ? 'feito' : 'FALHOU'}; a entrega parou`,
    etapas,
    decisao,
    systemMessage: resumo(),
    ...avisosCampo(),
  };
}

// ─────────────────────────────────────────────────────────────── CLI

function lerArgs(argv) {
  const [cmd, ...resto] = argv;
  if (cmd !== 'decidir' && cmd !== 'executar' && cmd !== 'devolver') throw new Falha('uso', `comando desconhecido ou ausente. ${USO}`);
  const flags = {};
  for (let i = 0; i < resto.length; i++) {
    const a = resto[i];
    if (!a.startsWith('--')) throw new Falha('uso', `${cmd} não aceita argumento posicional ("${a}"). ${USO}`);
    const nome = a.slice(2);
    if (nome !== 'entrega' && nome !== 'sessao' && !(cmd === 'devolver' && nome === 'motivo')) throw new Falha('uso', `argumento desconhecido para ${cmd}: ${a}. ${USO}`);
    const v = resto[i + 1];
    if (v === undefined || v.startsWith('--')) throw new Falha('uso', `${a} sem valor. ${USO}`);
    if (Object.hasOwn(flags, nome)) throw new Falha('uso', `${a} repetido. ${USO}`);
    flags[nome] = v;
    i++;
  }
  if (cmd === 'devolver' && !Object.hasOwn(flags, 'motivo')) throw new Falha('uso', `devolver exige --motivo. ${USO}`);
  return { cmd, flags };
}

export async function main(argv, cwd = process.cwd()) {
  let saida;
  try {
    // GM-31 T7: a sessão que não é a dona da vaga não grava estado. 1ª linha DENTRO do `try`: fora dele a recusa não sai em JSON.
    exigirPosse(process.env, Falha);
    const { cmd, flags } = lerArgs(argv);
    saida = cmd === 'decidir' ? decidirAgora(cwd, flags) : cmd === 'devolver' ? devolverEntrega(cwd, flags) : await executarEntrega(cwd, flags);
  } catch (e) {
    saida = aSaida(e);
  }
  // GM-33 T37 (REQ-CTX-1): toda saída leva o recibo {resultado, sha, bloqueia, proxima, relatorio} junto dos campos de sempre; o `sha` do `executar` é o commit que subiu
  let sha;
  if (argv[0] === 'executar' && saida?.ok === true) { try { sha = git(cwd, 'rev-parse', 'HEAD'); } catch { /* sem sha: o recibo diz null */ } }
  process.stdout.write(`${JSON.stringify(comRecibo(saida, { cli: 'entrega', argv, sha }))}\n`);
  return rcDe(saida);
}

if (ehEntrypoint(import.meta.url)) main(process.argv.slice(2)).then((rc) => { process.exitCode = rc; });
