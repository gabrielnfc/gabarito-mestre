#!/usr/bin/env node
/**
 * GATE §0.2 — harness-doctor.
 *
 * Este é o gate que fecha a contradição central do harness: um documento que diz
 * "convenção escrita não sobrevive à pressa" (I12) e é inteiramente convenção escrita.
 *
 * O doctor varre o repositório procurando EVIDÊNCIA de cada gate, calcula o nível de
 * adoção REAL, lê o nível DECLARADO no `AGENTS.md §0.2` e **reprova quando o declarado
 * é maior que o alcançado**. É o que impede o documento de mentir sobre si mesmo.
 *
 * Ele não julga qualidade — julga existência. Um gate presente e mal escrito passa
 * aqui e é pego no review. O que ele mata é o nível inflado.
 *
 * Checagens que NENHUMA varredura pode provar (proteção de branch, backup testado)
 * vivem em `.harness/attest.json`: atestado nominal, com data e autor. Atestado é (c),
 * não (a) — mas datado e revisável vale muito mais que presumido.
 *
 * 1.1.0: oito checagens novas (fluxo, Iniciativa atestada, versionamento, changelog, tag,
 * tamanho do AGENTS.md, paralelismo calibrado) e um aviso (modelo resolvido, que NÃO entra
 * no nível). Config inválida é fail-open declarado: checagens de config ficam FALTA, nunca
 * stack trace.
 *
 * USO
 *   node harness-doctor.mjs            # tabela + veredito, sai !=0 se o nível mentir
 *   node harness-doctor.mjs --json     # saída para máquina
 *   node harness-doctor.mjs --explain  # inclui como consertar cada item faltante
 *   node harness-doctor.mjs --strict   # rc 1 também com card de status ou Epic inválido (fluxo-cards-validos; GM-23)
 *   node harness-doctor.mjs --cache    # grava .harness/doctor-cache.json { nivel, declarado, em } (lido pelo cartão de sessão)
 *
 * 2.0 (E1): reporta a CAMADA DE GUARDA (ativa · configurada · permissions.deny · nenhuma), com a fonte da
 * config (origin|local) e se a árvore diverge do origin/HEAD; lista os ambientes declarados; entende o
 * perfil `repo-sem-app` (só G3 e teardown viram n/a); varre por `git ls-files` (arquivo ignorado não é
 * evidência); G8 não aceita `.md`; avisa chaves removidas. Nada disso muda o nível além do perfil.
 */

import { readFileSync, existsSync, readdirSync, mkdirSync, writeFileSync, renameSync, lstatSync, realpathSync, openSync, fstatSync, readSync, closeSync, constants as fsConstants } from 'node:fs';
import { join, relative, sep, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { ehEntrypoint } from '../lib/cli.mjs';
import { lerGuarda, lerConfigOrigin, lerBaseDaEntrega, idPadraoDe, DENY_GUARDA, CHAVES_MORTAS, ORDEM_MODELO, PERFIS_MODELO, resolverPerfil, resolverModelo } from '../lib/config.mjs';
import { diasEntre } from '../lib/datas.mjs';
import { execFileSync } from 'node:child_process';
import { checar, validarBranch, DEFAULTS as VERSIONAMENTO_DEFAULTS } from './versionamento-check.mjs';

/** Igual a `MOTIVO_BRANCHPADRAO` de onboarding.mjs (D-1); cópia para o doctor não depender do onboarding (teste de igualdade em harness-doctor-loop). */
export const MOTIVO_BRANCHPADRAO = 'branchPadrao é nome de branch (guarda), não regex (R20)';

/**
 * Núcleo do aprendizado (dist/). Import dinâmico no topo: cópia do doctor sem `dist/` (plugin parcial) não derruba o doctor inteiro;
 * o check `aprendizado-sem-destino` avisa que não leu (ferramenta ausente nunca vira "tudo certo").
 */
let nucleo = null;
let nucleoErro = '';
try {
  const [diario, aprendizado, plano, loop] = await Promise.all([import('../dist/diario.js'), import('../dist/aprendizado.js'), import('../dist/plano.js'), import('../dist/loop.js')]);
  nucleo = {
    lerAprendizados: diario.lerAprendizados, aprendizadosNoInstantaneo: diario.aprendizadosNoInstantaneo, avisosAprendizado: aprendizado.avisosAprendizado,
    aprendizadosVigentes: aprendizado.aprendizadosVigentes, paraDestino: aprendizado.paraDestino, validarPlano: plano.validarPlano, PAPEIS: loop.PAPEIS,
  };
} catch (e) {
  nucleoErro = e instanceof Error ? e.message : 'erro desconhecido';
}

/**
 * `dist/projeto.js` (predicados do quadro FL1: `ehColunaFl1`, `ehFeito`, `cardDe`) e `dist/entrega.js` (`resolverBaseEntrega`, a regra da base da entrega),
 * cada um num import dinâmico PRÓPRIO, fora do `Promise.all` do núcleo (GM-16 T5, REQ-DCT-1 d): a falha deles deixa só os 2 checks de fluxo em
 * "não conferido" e o aprendizado segue lendo o núcleo. A regra mora no `dist/`, importada, nunca copiada aqui (aprendizado 172).
 */
const textoDoErro = (e) => (e instanceof Error ? e.message : 'erro desconhecido').replace(/\s+/g, ' ').slice(0, 120);
let projeto = null;
let projetoErro = '';
try {
  const m = await import('../dist/projeto.js');
  if (typeof m.ehColunaFl1 !== 'function' || typeof m.ehFeito !== 'function' || typeof m.cardDe !== 'function') throw new Error('exports ausentes');
  projeto = { ehColunaFl1: m.ehColunaFl1, ehFeito: m.ehFeito, cardDe: m.cardDe };
} catch (e) {
  projetoErro = textoDoErro(e);
}
let baseEntrega = null;
let baseEntregaErro = '';
try {
  const m = await import('../dist/entrega.js');
  if (typeof m.resolverBaseEntrega !== 'function' || typeof m.lerConfigEntrega !== 'function') throw new Error('exports ausentes');
  baseEntrega = { resolverBaseEntrega: m.resolverBaseEntrega, lerConfigEntrega: m.lerConfigEntrega };
} catch (e) {
  baseEntregaErro = textoDoErro(e);
}
/**
 * `lib/base-entrega.mjs` (GM-37 T7: onde está a worktree e o plano de uma entrega), em import dinâmico PRÓPRIO: sem ele (ou sem o `dist/trilha.js` que ele importa) o doctor segue,
 * e os dois checks que o usam dizem que não conferiram, nunca "tudo certo".
 */
let baseDaEntrega = null;
let baseDaEntregaErro = '';
try {
  const m = await import('../lib/base-entrega.mjs');
  if (typeof m.worktreesDe !== 'function' || typeof m.dirDoPlano !== 'function' || typeof m.definirPrazoGit !== 'function') throw new Error('exports ausentes');
  baseDaEntrega = { worktreesDe: m.worktreesDe, dirDoPlano: m.dirDoPlano, definirPrazoGit: m.definirPrazoGit };
} catch (e) {
  baseDaEntregaErro = textoDoErro(e);
}
import { validarDb } from './db-template.mjs';

const listasDoGit = new Map(); // raiz → resposta de `worktreesDe`, ok ou falha: o doctor pergunta a lista ao git 1 vez por rodada
function listaDoGit(root) {
  if (!listasDoGit.has(root)) listasDoGit.set(root, baseDaEntrega.worktreesDe(root));
  return listasDoGit.get(root);
}

/** A raiz PRINCIPAL do repositório: `root` como veio, se ela é o principal; senão o caminho que o git lista. Sem o módulo ou sem git: `root`. */
function raizPrincipalDe(root) {
  if (baseDaEntrega === null) return root;
  const l = listaDoGit(root);
  if (!l.ok) return root;
  let a = root;
  try { a = realpathSync(root); } catch { /* sem realpath: como veio */ }
  return a === l.principal.caminho ? root : l.principal.caminho;
}

/**
 * GM-23 T11 (REQ-WKT-1, S7 a): pacotes de `package.json#workspaces` de `wt` cujo `require.resolve`, a partir de `wt`, cai FORA de `wt`
 * (a worktree não tem `node_modules`: o resolver sobe até o do principal e acha o pacote lá). Só LÊ; nunca lança; nada é escrito nem linkado.
 * Aceita `workspaces` em lista ou `{ packages }`; padrão literal ou terminado em `/*`. Pacote que não resolve em lugar nenhum não conta.
 * Devolve linhas `workspaces: <nome> resolve fora da worktree (<caminho>)`.
 */
export function workspacesForaDaWorktree(wt) {
  try {
    const pj = JSON.parse(readFileSync(join(wt, 'package.json'), 'utf8'));
    const ws = Array.isArray(pj?.workspaces) ? pj.workspaces : Array.isArray(pj?.workspaces?.packages) ? pj.workspaces.packages : [];
    const dirs = [];
    for (const p of ws) {
      if (typeof p !== 'string' || p.startsWith('!')) continue;
      const limpo = p.replace(/^\.\//, '').replace(/\/+$/, '');
      if (limpo.endsWith('/*') && !limpo.slice(0, -2).includes('*')) {
        const pai = limpo.slice(0, -2);
        try { for (const n of readdirSync(join(wt, pai), { withFileTypes: true })) if (n.isDirectory()) dirs.push(join(pai, n.name)); } catch { /* pasta ausente */ }
      } else if (!limpo.includes('*')) dirs.push(limpo);
    }
    const dentro = realpathSync(wt);
    const req = createRequire(join(wt, 'package.json'));
    const linhas = [];
    for (const d of dirs) {
      let nome;
      try { nome = JSON.parse(readFileSync(join(wt, d, 'package.json'), 'utf8')).name; } catch { continue; }
      if (typeof nome !== 'string' || nome === '') continue;
      let achado = null;
      for (const alvo of [`${nome}/package.json`, nome]) { try { achado = req.resolve(alvo); break; } catch { /* tenta o próximo */ } }
      if (achado === null) continue;
      if (achado !== dentro && !achado.startsWith(dentro + sep)) linhas.push(`workspaces: ${nome} resolve fora da worktree (${achado.endsWith(`${sep}package.json`) ? dirname(achado) : achado})`);
    }
    return linhas;
  } catch { return []; }
}

/** Interruptor da máquina (`~/.claude/gabarito-autonomia.json`): a MESMA leitura da guarda (`lerAutonomia`), nunca uma cópia. `null` = guarda não carregou. */
let lerInterruptor = null;
try {
  lerInterruptor = (await import('../dist/guarda.js')).lerAutonomia;
} catch {
  lerInterruptor = null;
}

const SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', 'coverage', '.next', '.turbo',
  '.cache', 'out', 'vendor', '__pycache__', '.venv',
]);

const DEFAULTS = {
  agentsFile: 'AGENTS.md',
  docsDir: 'docs',
  ciDir: '.github/workflows',
  attestFile: '.harness/attest.json',
  sourceExts: ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'],
  /**
   * Caminhos invisíveis para a varredura de EVIDÊNCIA.
   *
   * O doctor precisa se excluir: o arquivo que define as checagens contém, por
   * construção, o texto de todos os padrões que ele procura — e sem esta exclusão ele
   * se detecta como evidência de gates que o repositório não tem. Foi um falso
   * positivo real, achado rodando o doctor sobre o próprio repositório do harness.
   *
   * Os TESTES dos gates também: uma suíte que exercita a guarda não prova que a guarda
   * está LIGADA no client da aplicação.
   */
  excludePaths: [
    'harness-gates/',
    // O pacote de gates inteiro, em qualquer local de instalação: `src/` e `eslint/` contêm
    // por construção os nomes que as checagens procuram (massMutationGuard, assertNotProduction…),
    // e a presença da BIBLIOTECA não prova que ela está LIGADA na aplicação.
    'gabarito-gates/', 'gabarito-mestre/gates/', 'gabarito-mestre/reference/',
    // RULING F3-R8: os hooks do plugin e seus testes citam commit, versão, produção etc.
    // por construção (é o vocabulário do próprio harness) — presença ali não prova nada
    // sobre a APLICAÇÃO que instalou o harness.
    'gabarito-mestre/hooks/',
    // RULING F4-R10: templates do plugin são o que ele INSTALA no repo do usuário; a
    // presença deles no próprio plugin não prova nada sobre a aplicação que os adotou.
    'gabarito-mestre/templates/',
  ],
};

// ────────────────────────────────────────────────────────────── varredura

function walk(root, onFile) {
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) stack.push(join(dir, e.name));
      } else if (e.isFile()) {
        onFile(join(dir, e.name));
      }
    }
  }
}

/** Sem redirecionamento herdado: GIT_DIR & cia apontariam o git para outro repositório. */
function envGit() {
  const env = { ...process.env };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY']) delete env[k];
  return env;
}

/**
 * Arquivos que o git enxerga (rastreados + novos não ignorados), relativos à raiz — ou null (sem git, ou `root` não é
 * a raiz do repo: aí o disco é a verdade e a varredura cai para o `walk`). Com `.git` presente mas o git ilegível
 * (índice corrompido, rc ≠ 0) devolve [] — nada vale como evidência; reabrir o disco reabriria o A2.
 * `-z`: caminho com espaço ou não ASCII chega cru, sem aspas.
 */
function arquivosDoGit(root) {
  try {
    const opts = { cwd: root, encoding: 'utf8', env: envGit(), stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256 * 1024 * 1024 };
    if (execFileSync('git', ['rev-parse', '--show-prefix'], opts).trim() !== '') return null;
    const lista = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], opts).split('\0').filter(Boolean);
    return [...new Set(lista)].filter((r) => {
      if (r.split('/').some((seg) => SKIP_DIRS.has(seg))) return false;
      try {
        return lstatSync(join(root, r)).isFile(); // symlink e submódulo ficam de fora, como no walk
      } catch {
        return false; // rastreado mas apagado do disco
      }
    });
  } catch {
    // marca `ilegivel`: o chamador distingue "não sei" de "não existe" (R2-1)
    return existsSync(join(root, '.git')) ? Object.assign([], { ilegivel: true }) : null;
  }
}

/** toplevel do repo de `cwd` — com `GIT_DIR` & cia do ambiente (hook do git, CI) limpos, ou o próprio `cwd`. */
function raizSemGitDirHerdado(cwd = process.cwd()) {
  try {
    return execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8', env: envGit(), stdio: ['ignore', 'pipe', 'ignore'] }).trim() || cwd;
  } catch {
    return cwd;
  }
}

/** O que conta como evidência neste repo: a lista do git, ou a varredura do disco quando não há git. */
function arquivosVisiveis(root) {
  const doGit = arquivosDoGit(root);
  if (doGit) return doGit;
  const files = [];
  walk(root, (f) => files.push(f));
  return files.map((f) => relative(root, f).split(sep).join('/'));
}

function createIndex(root, cfg, rel0 = arquivosVisiveis(root)) {
  // Evidência = o que o git enxerga (ou o disco, sem git). `has` e `read` obedecem ao MESMO conjunto, sem o filtro de
  // excludePaths: arquivo ignorado (.gitignore, .git/info/exclude) não existe para o doctor, em nenhum caminho.
  const visiveis = new Set(rel0);
  const excluir = cfg.excludePaths ?? [];
  const rel = rel0.filter((r) => !excluir.some((p) => r.includes(p)));
  const cache = new Map();

  const read = (r) => {
    if (!cache.has(r)) {
      if (!visiveis.has(r)) {
        cache.set(r, '');
        return '';
      }
      try {
        cache.set(r, readFileSync(join(root, r), 'utf8'));
      } catch {
        cache.set(r, '');
      }
    }
    return cache.get(r);
  };

  let guarda; // lerGuarda custa 2 spawns de git: uma vez por run()
  const lerGuardaUmaVez = () => (guarda ??= lerGuarda(root));

  const isSource = (r) => cfg.sourceExts.some((ext) => r.endsWith(ext));
  const isTest = (r) => /(\.|\/)(spec|test)\.[cm]?[jt]sx?$/.test(r) || r.includes('/test/') || r.includes('/__tests__/');

  return {
    root,
    gitIlegivel: rel0.ilegivel === true,
    files: rel,
    read,
    has: (r) => visiveis.has(r),
    guarda: lerGuardaUmaVez,
    /** Procura um padrão nos arquivos que casam o filtro. Devolve o primeiro caminho, ou null. */
    grep(pattern, filter = isSource) {
      const re = typeof pattern === 'string' ? new RegExp(pattern) : pattern;
      for (const r of rel) {
        if (!filter(r)) continue;
        if (re.test(read(r))) return r;
      }
      return null;
    },
    grepAll(pattern, filter = isSource) {
      const re = typeof pattern === 'string' ? new RegExp(pattern) : pattern;
      return rel.filter((r) => filter(r) && re.test(read(r)));
    },
    isSource,
    isTest,
  };
}

// ────────────────────────────────────────────────────────────── atestados

function loadAttest(ix, cfg) {
  if (!ix.has(cfg.attestFile)) return {};
  try {
    return JSON.parse(ix.read(cfg.attestFile));
  } catch {
    return {};
  }
}

/** Atestado vale por 180 dias — depois disso vira "não sei", que é "não". */
const ATTEST_TTL_DAYS = 180;

function attestOk(attest, id) {
  const a = attest[id];
  if (!a || a.confirmado !== true || !a.em || !a.por) return null;
  const dias = diasEntre(String(a.em), Date.now()); // String: `em` numérico no JSON continua inválido (Date.parse(String) → NaN)
  if (Number.isNaN(dias)) return null;
  if (dias > ATTEST_TTL_DAYS) return { stale: true, ...a, dias: Math.round(dias) };
  return { stale: false, ...a, dias: Math.round(dias) };
}

// ────────────────────────────────────────────────────────────── 1.1.0 — auxiliares

const ISO_DATA = /^\d{4}-\d{2}-\d{2}$/;
const diasDesde = (data) => {
  const d = diasEntre(String(data), Date.now());
  return Number.isNaN(d) ? null : d;
};

/** ids das checagens novas da 1.1.0 — a linha "rode o onboarding" só aparece por causa delas. */
export const NOVAS_1_1_0 = [
  'fluxo-configurado', 'iniciativa-resolvida', 'versionamento', 'changelog',
  'tag-semver', 'agents-tamanho', 'paralelismo-calibrado', 'modelo-resolvido',
];

/**
 * Bytes UTF-8 do núcleo (tudo antes do PRIMEIRO cabeçalho de linha que começa com `## Apêndice`,
 * inclusive a quebra de linha anterior) e do Apêndice. CRLF conta bytes reais. Sem Apêndice: 0.
 */
export function tamanhoAgents(texto) {
  const t = String(texto ?? '');
  const m = /(^|\r?\n)## Apêndice/.exec(t);
  const corte = m ? m.index + m[1].length : t.length;
  return { nucleo: Buffer.byteLength(t.slice(0, corte), 'utf8'), apendice: Buffer.byteLength(t.slice(corte), 'utf8') };
}

// ────────────────────────────────────────────────────────────── checagens

/**
 * level 1 = segurança · 2 = processo · 3 = completo
 * kind  'scan'   → provado por varredura (a)
 *       'attest' → atestado nominal e datado (c)
 */
/**
 * Lê a árvore `.harness/entregas/` para o aviso de aprendizado. Diário: `lerAprendizados` do núcleo (fonte única, só arquivo
 * regular, ausente calado, ilegível = aviso). `plano.json` de cada entrega lida: só arquivo REGULAR (lstat) e válido; sem plano
 * = sem âncora, calado; FIFO, symlink ou torto = aviso. Nunca lança.
 */
function lerArvoreDeAprendizados(root) {
  const dir = join(root, '.harness', 'entregas');
  const { porEntrega, avisos } = nucleo.lerAprendizados(dir);
  const planos = new Map();
  const principal = raizPrincipalDe(root);
  if (baseDaEntrega === null && porEntrega.size > 0) avisos.push(`aprendizados: o plano de cada entrega foi lido da raiz, sem conferir os outros checkouts (lib/base-entrega.mjs não carregou: ${baseDaEntregaErro})`);
  // git que não lista os checkouts: 1 aviso com a causa e os planos lidos da raiz, sem perguntar de novo por entrega (`dirDoPlano` pergunta ao git)
  const lista = baseDaEntrega === null || porEntrega.size === 0 ? null : listaDoGit(root);
  if (lista !== null && !lista.ok) avisos.push(`aprendizados: ${lista.motivo}: leio os planos da raiz`);
  let gitListou = baseDaEntrega !== null && (lista === null || lista.ok); // vira falso na 1ª entrega em que o módulo diz 'sem_git': as seguintes são lidas da raiz, sem perguntar de novo (1 aviso)
  for (const nome of porEntrega.keys()) {
    // o plano da entrega mora no checkout dela (`dirDoPlano`); sem checkout secundário, ou sem o plano nele, é o da raiz
    let dirDoPlano = join(dir, nome);
    if (gitListou) {
      const d = baseDaEntrega.dirDoPlano(principal, nome);
      dirDoPlano = d.dir;
      if (d.motivo === 'sem_git') gitListou = false;
      if (d.aviso !== null && d.aviso !== undefined) avisos.push(`aprendizados: ${nome}: ${d.aviso}`); // 2 ou mais checkouts, git com erro, empate de planos: o aviso do módulo chega ao dono
    }
    const arqPlano = join(dirDoPlano, 'plano.json');
    try {
      try { lstatSync(arqPlano); } catch { continue; } // sem plano: sem âncora, calado
      if (!lstatSync(arqPlano).isFile()) { avisos.push(`aprendizados: ${nome}/plano.json inválido (não é arquivo regular); pendências não conferidas`); continue; }
      let v;
      try { v = nucleo.validarPlano(JSON.parse(readFileSync(arqPlano, 'utf8'))); } catch (e) { v = { ok: false, erro: e instanceof Error ? e.message : 'ilegível' }; }
      if (v.ok) planos.set(nome, v.plano);
      else avisos.push(`aprendizados: ${nome}/plano.json inválido (${v.erro}); pendências não conferidas`);
    } catch (e) {
      avisos.push(`aprendizados: ${nome}/plano.json ilegível (${e instanceof Error ? e.message : 'erro desconhecido'})`);
    }
  }
  return { porEntrega, planos, avisos };
}

/**
 * REQ-APR-5 c (GM-14 T33): quantos D de `instantaneo` cabem nos 800 do instantâneo (N) de quantos há (M), pelo mesmo leitor e o mesmo bloco
 * do cartão (`lerAprendizados` + `aprendizadosNoInstantaneo`): o corte nunca é silencioso. `dist/` ausente ⇒ `null` (a linha diz que não conferiu).
 */
export function aprendizadosNoInstantaneo(root) {
  if (nucleo === null) return null;
  try {
    const { porEntrega, avisos } = nucleo.lerAprendizados(join(root, '.harness', 'entregas'));
    return nucleo.aprendizadosNoInstantaneo(nucleo.paraDestino(nucleo.aprendizadosVigentes(porEntrega), 'instantaneo'), avisos);
  } catch {
    return null;
  }
}

/**
 * D-1 (Sombra): `versionamento.branchPadrao` com valor que reprova uma branch de PBI no R20 (nome de branch da guarda, ou regex ilegível).
 * Sem `branchPadrao` (valem os DEFAULTS) ⇒ falso.
 */
function branchPadraoNaoEhRegex(cfg) {
  const bp = cfg.versionamento?.branchPadrao;
  if (bp === undefined) return false;
  try {
    return !validarBranch('feat/ABC-1-x', { branchPadrao: bp }).ok;
  } catch {
    return true;
  }
}

// ───────────────────────────────────────── fluxo FL1 × quadro e commits (GM-16 T5, REQ-DCT-1)

const FL1_TETO_CARD = 1024 * 1024;
const TIPOS_PBI = VERSIONAMENTO_DEFAULTS.tiposComEscopoDePbi;
/** `tipo(escopo)!: ` de um título de commit; o escopo não tem parêntese nem quebra de linha e o título é cortado antes da regex. */
const COMMIT_COM_ESCOPO = /^([a-z]+)\(([^()\r\n]{1,100})\)!?: /;

/** Texto de dado externo (status de card, nome de arquivo) para a linha de evidência: sem controle, uma linha, curto. */
const limpa = (s, n = 40) => String(s).replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

/** `fluxo.mapeamento.FL1` como caminho relativo seguro (sem barra inicial, sem `..`, sem vazio), sem barra final; senão `null`. */
function pastaFl1De(valor) {
  if (typeof valor !== 'string' || valor === '' || valor.length > 300 || valor.startsWith('/') || valor.includes('\0')) return null;
  const limpo = valor.replace(/\/+$/, '');
  return limpo === '' || limpo.split('/').includes('..') ? null : limpo;
}

/**
 * Cards da pasta FL1 como `{ id, status }`. `estado`: `na` (não se aplica: sem fluxo por arquivos ou pasta ausente) · `erro` (não conferido, com o motivo)
 * · `ok` (`cards`; `ilegiveis`, os arquivos que não deu para ler ou que passam do teto de FL1_TETO_CARD; `quebrados`, os de nome de ID válido
 * cujo frontmatter não dá `id`, REQ-DCT-1 f). Ausente e ilegível são casos distintos.
 */
function lerCardsFl1(ix, cfg) {
  const root = ix.root;
  if (ix.gitIlegivel) return { estado: 'erro', motivo: 'git ilegível: a config e os cards não valem como evidência' };
  if (cfg.configInvalido) return { estado: 'erro', motivo: 'harness.config.json inválido' };
  const fluxo = cfg.fluxo;
  if (fluxo === null || typeof fluxo !== 'object' || Array.isArray(fluxo)) return { estado: 'na', motivo: 'sem fluxo configurado' };
  if (fluxo.ferramenta !== undefined && fluxo.ferramenta !== 'arquivos') return { estado: 'na', motivo: `fluxo.ferramenta é ${limpa(fluxo.ferramenta)}, não arquivos` };
  const map = fluxo.mapeamento;
  if (map === null || typeof map !== 'object' || map.FL1 === undefined) return { estado: 'na', motivo: 'sem fluxo.mapeamento.FL1' };
  const pasta = pastaFl1De(map.FL1);
  if (pasta === null) return { estado: 'erro', motivo: 'fluxo.mapeamento.FL1 inválido' };
  let nomes;
  try {
    nomes = readdirSync(join(root, pasta)).filter((n) => n.endsWith('.md')).sort();
  } catch (e) {
    return e?.code === 'ENOENT' ? { estado: 'na', motivo: `pasta ${limpa(pasta, 80)} ausente` } : { estado: 'erro', motivo: `pasta ${limpa(pasta, 80)} ilegível (${limpa(e?.code ?? 'erro')})` };
  }
  if (projeto === null) return { estado: 'erro', motivo: `dist/projeto.js não carregou: ${projetoErro}; reconstrua o dist/ do plugin` };
  let idRe;
  try { idRe = new RegExp(idPadraoDe(root)); } catch { idRe = new RegExp(VERSIONAMENTO_DEFAULTS.idPadrao); }
  // GM-23 REQ-DOC-3: a chave de Epic do card, como o painel a lê (`chaveEpicDe`, `projeto.ts`): só `tipo: frontmatter`; `nome` válido ou `epic`.
  const vinc = fluxo.vinculoPbiEpic;
  const chaveEpic = vinc !== null && typeof vinc === 'object' && !Array.isArray(vinc) && vinc.tipo === 'frontmatter' ? (typeof vinc.nome === 'string' && /^[A-Za-z][A-Za-z0-9_-]*$/.test(vinc.nome) ? vinc.nome : 'epic') : null;
  const cards = [];
  const ilegiveis = [];
  const quebrados = [];
  for (const nome of nomes) {
    const arquivo = join(root, pasta, nome);
    let texto = null;
    try {
      const st = lstatSync(arquivo);
      if (st.isFile() && st.size <= FL1_TETO_CARD) texto = readFileSync(arquivo, 'utf8');
    } catch { texto = null; }
    if (texto === null) { ilegiveis.push(limpa(nome, 60)); continue; }
    const c = projeto.cardDe(nome, texto, idRe, chaveEpic);
    if (c !== null) cards.push({ id: limpa(c.id), status: c.status, epic: c.epic });
    else if (idRe.test(nome.replace(/\.md$/, ''))) quebrados.push(limpa(nome, 60));
  }
  return { estado: 'ok', cards, ilegiveis, quebrados, statusCfg: fluxo.status?.FL1, comEpic: chaveEpic !== null, pastaFl2: pastaFl1De(map.FL2) };
}

/** REQ-DCT-1 f: card de nome de ID válido e frontmatter sem id aparece, nunca some; o resto do aviso segue conferido. */
const linhaQuebrados = (l) => (l.quebrados.length === 0 ? [] : [`${l.quebrados.length} cards ilegíveis; 3 primeiros: ${l.quebrados.slice(0, 3).join(', ')}`]);
const linhaIlegiveis = (l) => (l.ilegiveis.length === 0 ? [] : [`não conferido (${l.ilegiveis.length} card(s) ilegível(is) ou acima de 1 MB: ${l.ilegiveis.slice(0, 3).join(', ')})`]);
/** O Epic `nome` tem `<pasta FL2>/<nome>.md` (arquivo comum)? O nome nunca sai da pasta: só letras, dígitos, `.`, `_` e `-` (sem barra, então sem `../`). */
function epicTemArquivo(root, pastaFl2, nome) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(nome)) return false;
  try {
    // `readdir` + nome exato: em FS que ignora caixa (macOS) `lstat` aceitaria `epic-1` para `EPIC-1.md` e o resultado divergiria do CI.
    if (!readdirSync(join(root, pastaFl2)).includes(`${nome}.md`)) return false;
    return lstatSync(join(root, pastaFl2, `${nome}.md`)).isFile();
  } catch { return false; }
}
const tres = (itens) => `${itens.slice(0, 3).join(', ')}${itens.length > 3 ? `, +${itens.length - 3}` : ''}`;

/** Existência EXATA de uma ref: `sim` · `nao` (o git respondeu que não há) · `erro` (git ilegível, ausente ou estourou o prazo). Nunca chuta. */
function refExiste(root, ref) {
  try {
    execFileSync('git', ['show-ref', '--verify', '--quiet', ref], { cwd: root, env: envGit(), stdio: 'ignore', timeout: 15_000 });
    return 'sim';
  } catch (e) {
    return e?.status === 1 ? 'nao' : 'erro';
  }
}

/** Escopos de PBI dos títulos de commit do 1º pai de `ref`, lidos por inteiro (sem teto de commits, I1); `null` se o git não leu. */
function escoposDePbiNoLog(root, ref) {
  let saida;
  try {
    saida = execFileSync('git', ['log', ref, '--first-parent', '--format=%s', '--'], { cwd: root, env: envGit(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 120_000, maxBuffer: 1024 * 1024 * 1024 });
  } catch {
    return null;
  }
  const linhas = saida.split('\n');
  const escopos = new Set();
  for (const s of linhas) {
    const m = COMMIT_COM_ESCOPO.exec(s.slice(0, 200));
    if (m !== null && TIPOS_PBI.includes(m[1])) escopos.add(m[2]);
  }
  return { escopos, linhas };
}

// ───────────────────────────────────────── plugin atrás da release (GM-24 T4, REQ-UPD-4)

/** Import dinâmico: cópia parcial do doctor (sem `aviso-update.mjs` ou `lib/config-claude.mjs`) não cai; o item vira "não conferido". */
let aviso = null;
let avisoErro = null; // null = ausente nesta cópia; string = a ferramenta existe mas não carregou
try { aviso = await import('./aviso-update.mjs'); } catch (e) {
  if (e?.code !== 'ERR_MODULE_NOT_FOUND') avisoErro = String(e?.code ?? e?.name ?? 'Error').slice(0, 60).replace(/[^\w .:-]/g, '?');
}

// ───────────────────────────────────────── refs de origem (GM-27 T6, REQ-SEG-2, #83)

/** Import dinâmico, como o de cima: cópia parcial sem `loop-refs.mjs` não cai; o item vira "não conferido", nunca "presente". `null` = ausente (ERR_MODULE_NOT_FOUND); `false` = existe e não carregou. */
let refsDoLoop = null;
try { refsDoLoop = await import('./loop-refs.mjs'); } catch (e) { refsDoLoop = e?.code === 'ERR_MODULE_NOT_FOUND' ? null : false; }

const REF_ORIGIN_HEAD = 'refs/remotes/origin/HEAD';
/** O motivo de `lerConfigOrigin` com a ref presente e o arquivo fora dela; a igualdade com a cópia do cartão e com a lib é testada. */
const MOTIVO_SEM_CONFIG_NA_ORIGEM = 'harness.config.json ausente em origin/HEAD';
const MOTIVO_SEM_ORIGEM = 'sem refs/remotes/origin/HEAD';
const PREFIXO_CONFIG_INVALIDA = 'harness.config.json de origin/HEAD inválido';
export const AVISO_SEM_CONFIG_NA_ORIGEM = `harness.config.json ausente em ${REF_ORIGIN_HEAD}: a autonomia, os permitidos e a Sombra ficam desligados em silêncio; leve o arquivo à branch padrão do remoto`;
/** Os textos abaixo são os do cartão (`cartao-sessao.mjs`); `refs-camadas-concordam` e `doctor-refs-texto-igual-ao-cartao` prendem a igualdade. */
export const AVISO_CONFIG_INVALIDA_NA_ORIGEM = `harness.config.json de ${REF_ORIGIN_HEAD} está ilegível ou não é um objeto JSON: a autonomia, os permitidos e a Sombra ficam desligados em silêncio; corrija o arquivo na branch padrão do remoto`;
export const avisoSemRemoto = (comando) => `${REF_ORIGIN_HEAD} ausente e o repositório não tem o remoto origin: a autonomia, os permitidos e a Sombra ficam desligados em silêncio; adicione o remoto (git remote add origin <url>) e rode: ${comando}`;
export const NAO_CONFERIDO_GIT = 'não conferido: o git não leu as refs de origem';
export const NAO_CONFERIDO_SEM_FERRAMENTA = 'não conferido: ferramenta de refs ausente nesta cópia';
export const NAO_CONFERIDO_FERRAMENTA_FALHOU = 'não conferido: a ferramenta de refs não carregou';

/** O repositório tem o remoto `origin`? `true`/`false`, ou `null` se o git não respondeu (travou ou falhou). Prazo curto, sem GIT_DIR e afins herdados (como a leitura da ref). */
function temRemotoOrigin(root) {
  try {
    return execFileSync('git', ['remote'], { cwd: root, env: envGit(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000 }).split('\n').includes('origin');
  } catch {
    return null;
  }
}

/**
 * Uma leitura só, `lerConfigOrigin` (lib/config.mjs, fonte única), e uma saída para cada motivo dela: ref ausente (com o remoto: o comando que repara; sem ele: o remoto
 * que falta), arquivo ausente na ref, config inválida na ref. Motivo que o git não leu, e qualquer motivo desconhecido, é "não conferido": nunca "presente".
 */
function detectarRefsDeOrigem(ix) {
  // Sonda curta: só mede se o git responde (não interpreta a ref, que tem fonte única na lib). Git travado: "não conferido", sem chamar a leitura.
  const remoto = temRemotoOrigin(ix.root);
  if (remoto === null) return { found: true, evidence: NAO_CONFERIDO_GIT };
  const o = lerConfigOrigin(ix.root);
  if (o.fonte === 'origin') return { found: true, evidence: 'presente' };
  if (o.motivo === MOTIVO_SEM_ORIGEM) {
    if (refsDoLoop === null) return { found: true, evidence: NAO_CONFERIDO_SEM_FERRAMENTA };
    if (refsDoLoop === false) return { found: true, evidence: NAO_CONFERIDO_FERRAMENTA_FALHOU };
    const comando = refsDoLoop.comandoRefsPreparar();
    return { found: false, evidence: remoto === false ? avisoSemRemoto(comando) : refsDoLoop.avisoSemOriginHead(comando) };
  }
  if (o.motivo === MOTIVO_SEM_CONFIG_NA_ORIGEM) return { found: false, evidence: AVISO_SEM_CONFIG_NA_ORIGEM };
  if (o.invalida === true && typeof o.motivo === 'string' && o.motivo.startsWith(PREFIXO_CONFIG_INVALIDA)) return { found: false, evidence: AVISO_CONFIG_INVALIDA_NA_ORIGEM };
  return { found: true, evidence: NAO_CONFERIDO_GIT };
}

/** Quantas outras instalações o item lista na evidência. */
const MAX_OUTRAS_INSTALACOES = 3;

/**
 * Estado do plugin em uso frente ao cache da última release. Sem rede (lê o cache que o cartão de sessão renova); `overrides.env`,
 * `overrides.pluginRoot` e `overrides.agora` existem para teste. Não conferir nunca acusa: `found: true` com o motivo.
 */
function detectarPluginAtras(ix, cfg) {
  if (aviso === null) {
    return { found: true, evidence: avisoErro === null ? 'não conferido: ferramenta de aviso ausente nesta cópia' : `não conferido: ferramenta de aviso com erro: ${avisoErro}` };
  }
  const { avaliarUpdate, instalacaoEmUso, instalacoesAtras, raizesDoProjeto } = aviso;
  const ov = cfg.avisoOverrides ?? {}; // só do `overrides` do run: chave homônima no harness.config.json do repo não vale
  const env = ov.env ?? process.env;
  const pluginRoot = ov.pluginRoot ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const agora = ov.agora ?? Date.now();
  const a = avaliarUpdate({ pluginRoot, cwd: ix.root, agora, env, renovar: false });
  if (a.estado === 'nao-conferido') return { found: true, evidence: `não conferido: ${a.motivo}` };
  if (a.estado === 'em-dia') return { found: true, evidence: `em uso ${a.emUso} · última ${a.ultima}` };
  let evidence = `em uso ${a.emUso} · última ${a.ultima} (cache de ${a.horasCache} h)`;
  if (!a.configIncerta) {
    const uso = instalacaoEmUso({ installed: a.installed, nome: a.chave.split('@')[0], pluginRoot, raizes: raizesDoProjeto(ix.root) });
    const outras = instalacoesAtras({
      installed: a.installed, nome: a.chave.split('@')[0], ultima: a.ultima, excluirChave: a.chave, excluirInstallPath: pluginRoot,
      excluirEscopo: a.escopo, excluirProjectPath: uso?.projectPath ?? null,
    });
    const existentes = outras.filter((o) => o.existe);
    const sumidas = outras.length - existentes.length;
    const ordem = (o) => (o.escopo === 'project' || o.escopo === 'local' ? 0 : 1); // lado conservador (Q1): as de projeto primeiro
    const listadas = existentes.map((o, i) => ({ o, i })).sort((x, y) => ordem(x.o) - ordem(y.o) || x.i - y.i).map((x) => x.o);
    if (existentes.length > 0) {
      const lista = listadas.slice(0, MAX_OUTRAS_INSTALACOES).map((o) => `${limpa(o.escopo, 10)}${o.projectPath === null ? '' : ` ${limpa(o.projectPath, 160)}`}`).join(', ');
      evidence += `; outras ${existentes.length} instalações nesta conta atrás da ${a.ultima}: ${lista}${existentes.length > MAX_OUTRAS_INSTALACOES ? ' …' : ''}`;
    }
    if (sumidas > 0) evidence += `; ${sumidas} com projectPath inexistente`;
  }
  const fix = `rode ${a.comando}${a.configIncerta ? ' na pasta de config em uso' : ''} — é aviso: não muda o nível nem quebra o CI`;
  return { found: false, evidence, fix };
}

export const CHECKS = [
  // ── Nível 1 — segurança
  {
    id: 'G3-mass-mutation',
    rule: 'R2 / G3',
    level: 1,
    kind: 'scan',
    label: 'guarda de mutação em massa instalada',
    fix: 'instale massMutationGuard() no client de banco e cubra com teste que reproduza o filtro vazio',
    detect: (ix) => {
      const f = ix.grep(/massMutationGuard|hasEffectiveFilter/);
      const wired = ix.grep(/\$extends\s*\(\s*[\s\S]{0,80}massMutationGuard/);
      if (!f) return { found: false };
      return { found: true, evidence: wired ?? f, warn: wired ? null : 'guarda existe mas não achei o ponto onde ela é ligada ao client' };
    },
  },
  {
    id: 'G3-strict-undefined',
    rule: 'R2 / G3',
    level: 1,
    kind: 'scan',
    label: 'checagem estrita de `undefined` no client de banco',
    fix: 'ligue a checagem estrita de undefined do seu ORM (a guarda de runtime sozinha é uma barreira só)',
    detect: (ix) => {
      const f = ix.grep(/strictUndefinedChecks|findUndefinedPath/);
      return f ? { found: true, evidence: f } : { found: false };
    },
  },
  {
    id: 'teardown-por-id',
    rule: 'R2 / R12',
    level: 1,
    kind: 'scan',
    label: 'nenhum teardown com filtro vazio nos testes',
    fix: 'todo teardown restringe ao que a própria suíte criou, com `if (!id) return`',
    detect: (ix) => {
      // Verde por vacuidade é verde mentindo (§9.5): um repo SEM testes não pode
      // alegar teardown seguro — ele não tem teardown nenhum para ser seguro.
      const testes = ix.files.filter(ix.isTest);
      if (testes.length === 0) {
        return { found: false, evidence: 'nenhum arquivo de teste — nada a atestar' };
      }
      const suspeitos = ix
        .grepAll(
          /(deleteMany|updateMany)\s*\(\s*\)|(deleteMany|updateMany)\s*\(\s*\{\s*\}\s*\)|where:\s*\{\s*\}/,
          ix.isTest,
        )
        .filter((r) => !/allowFullScan/.test(ix.read(r)));
      return suspeitos.length === 0
        ? { found: true, evidence: `${testes.length} arquivo(s) de teste, nenhum filtro vazio` }
        : { found: false, evidence: `${suspeitos.length} arquivo(s): ${suspeitos.slice(0, 3).join(', ')}` };
    },
  },
  {
    id: 'R3-prod-guard',
    rule: 'R3',
    level: 1,
    kind: 'scan',
    label: 'trava que impede a suíte de apontar para produção',
    fix: 'chame assertNotProduction() nos entrypoints do runner de testes',
    detect: (ix) => {
      const f = ix.grep(/assertNotProduction|ProductionAccessBlocked/);
      return f ? { found: true, evidence: f } : { found: false };
    },
  },
  {
    id: 'secrets-fora-do-repo',
    rule: 'R3',
    level: 1,
    kind: 'scan',
    label: 'segredo fora do repo (.env ignorado, exemplo com valores vazios)',
    fix: 'adicione .env ao .gitignore e deixe o .env.example com todos os valores de segredo vazios',
    detect: (ix) => {
      const gi = ix.has('.gitignore') ? ix.read('.gitignore') : '';
      const ignora = /^\s*\.env\b/m.test(gi) || /^\s*\*\.env/m.test(gi);
      const exemplo = ix.files.find((r) => /(^|\/)\.env\.example$/.test(r));
      if (!ignora) return { found: false, evidence: '.env não está no .gitignore' };
      if (!exemplo) return { found: true, evidence: '.gitignore ok', warn: 'sem .env.example' };
      const preenchido = ix
        .read(exemplo)
        .split('\n')
        .find((l) => /(SECRET|TOKEN|KEY|PASSWORD|CREDENTIAL)\s*=\s*\S/i.test(l) && !/=\s*(""|''|<|\$\{)/.test(l));
      return preenchido
        ? { found: false, evidence: `${exemplo} tem valor de segredo preenchido` }
        : { found: true, evidence: `${exemplo} com valores vazios` };
    },
  },
  {
    id: 'branch-protegida',
    rule: 'R1',
    level: 1,
    kind: 'attest',
    label: 'branch protegida — nada entra sem PR',
    fix: 'ative a proteção de branch e ateste em .harness/attest.json',
  },
  {
    id: 'backup-verificado',
    rule: 'R2',
    level: 1,
    kind: 'attest',
    label: 'backup verificado por read-back (censo de linhas, não só o arquivo)',
    fix: 'gere um backup, conte linhas no arquivo gerado e ateste em .harness/attest.json',
  },

  // ── Nível 2 — processo
  {
    id: 'docs-estrutura',
    rule: 'R17',
    level: 2,
    kind: 'scan',
    label: 'specs, plans e backlog versionados',
    fix: 'crie docs/specs/, docs/plans/ e docs/backlog.md',
    detect: (ix, cfg) => {
      const specs = ix.files.some((r) => r.startsWith(`${cfg.docsDir}/`) && /\/specs?\//.test(r));
      const plans = ix.files.some((r) => r.startsWith(`${cfg.docsDir}/`) && /\/plan(s|os)?\//.test(r));
      const backlog = ix.files.some((r) => /backlog\.md$/i.test(r));
      const faltando = [!specs && 'specs', !plans && 'plans', !backlog && 'backlog.md'].filter(Boolean);
      return faltando.length
        ? { found: false, evidence: `faltando: ${faltando.join(', ')}` }
        : { found: true, evidence: `${cfg.docsDir}/` };
    },
  },
  {
    id: 'ledger-versionado',
    rule: '§2.3',
    level: 2,
    kind: 'scan',
    label: 'ledger de execução versionado (não gitignored)',
    fix: 'versione o ledger — ledger gitignored morre com a máquina',
    detect: (ix) => {
      const l = ix.files.find((r) => /(progress|ledger)\.md$/i.test(r));
      if (!l) return { found: false, evidence: 'nenhum ledger encontrado' };
      const gi = ix.has('.gitignore') ? ix.read('.gitignore') : '';
      const ignorado = l.split('/').some((seg) => new RegExp(`^\\s*${seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/?\\s*$`, 'm').test(gi));
      return ignorado ? { found: false, evidence: `${l} parece gitignored` } : { found: true, evidence: l };
    },
  },
  {
    id: 'pr-template',
    rule: '§3.4',
    level: 2,
    kind: 'scan',
    label: 'template de PR com os itens obrigatórios',
    fix: 'crie o template com: requisito que fecha · migration compatível · plano de volta · janela de deploy · teardown',
    detect: (ix) => {
      const t = ix.files.find((r) => /pull_request_template\.md$/i.test(r) || /PULL_REQUEST_TEMPLATE/i.test(r));
      if (!t) return { found: false };
      const c = ix.read(t).toLowerCase();
      const itens = ['migration', 'requisito', 'teardown'];
      const faltando = itens.filter((i) => !c.includes(i));
      return faltando.length
        ? { found: true, evidence: t, warn: `sem menção a: ${faltando.join(', ')}` }
        : { found: true, evidence: t };
    },
  },
  {
    id: 'prompts-versionados',
    rule: '§6',
    level: 2,
    kind: 'scan',
    label: 'prompts de papel versionados',
    fix: 'versione os prompts — eles carregam regra de segurança e não podem viver em scratchpad',
    detect: (ix) => {
      const f = ix.files.find((r) => /prompts?\.md$/i.test(r) && /harness|agents?/i.test(r));
      return f ? { found: true, evidence: f } : { found: false };
    },
  },
  {
    id: 'ci-jobs',
    rule: '§10',
    level: 2,
    kind: 'scan',
    label: 'CI com unit, integração e qualidade',
    fix: 'declare os jobs no pipeline e marque-os obrigatórios no ruleset',
    detect: (ix, cfg) => {
      const wf = ix.files.filter((r) => r.startsWith(cfg.ciDir) && /\.ya?ml$/.test(r));
      if (!wf.length) return { found: false, evidence: 'nenhum workflow' };
      const todo = wf.map((r) => ix.read(r)).join('\n').toLowerCase();
      const faltando = ['unit', 'integration', 'quality'].filter((j) => !todo.includes(j));
      return faltando.length
        ? { found: false, evidence: `sem job: ${faltando.join(', ')}` }
        : { found: true, evidence: `${wf.length} workflow(s)` };
    },
  },
  {
    id: 'G8-migrations-guard',
    rule: 'G8',
    level: 2,
    kind: 'scan',
    label: 'guarda de migrations ligada no CI',
    fix: 'ligue a guarda de migrations (migrations-guard) num job obrigatório de PR',
    detect: (ix, cfg) => {
      // Só código é evidência: um `.md` que MENCIONA a guarda não a instala (T6, REQ-INF-2).
      const script = ix.grep(/DESTRUCTIVE_PATTERN|migrations-guard/, (r) => ix.isSource(r));
      const ci = ix.files
        .filter((r) => r.startsWith(cfg.ciDir))
        .find((r) => /migrations-guard|migrations_guard/.test(ix.read(r)));
      if (!script) return { found: false };
      return ci ? { found: true, evidence: ci } : { found: true, evidence: script, warn: 'guarda existe mas não achei no CI' };
    },
  },
  {
    id: 'ruleset-obrigatorio',
    rule: '§10',
    level: 2,
    kind: 'attest',
    label: 'jobs marcados obrigatórios no ruleset da branch',
    fix: 'marque os checks como obrigatórios e ateste em .harness/attest.json',
  },

  // ── Nível 2 — 1.1.0 (Fluxo Gabarito, versionamento, contexto)
  {
    id: 'fluxo-configurado',
    rule: 'R19 / FLX-2',
    level: 2,
    kind: 'scan',
    label: 'fluxo configurado (onboarding concluído)',
    fix: 'peça ao Claude gabarito-instalar (o onboarding nunca rodou aqui) — ele grava fluxo.resolvidoEm em harness.config.json',
    detect: (ix, cfg) => {
      const em = cfg.fluxo?.resolvidoEm;
      if (typeof em === 'string' && ISO_DATA.test(em)) return { found: true, evidence: `fluxo.resolvidoEm = ${em}` };
      return { found: false, evidence: cfg.configInvalido ? 'harness.config.json inválido' : 'sem fluxo.resolvidoEm (AAAA-MM-DD)' };
    },
  },
  {
    id: 'iniciativa-resolvida',
    rule: 'R19 / FLX-1',
    level: 2,
    kind: 'attest',
    label: 'Iniciativa confirmada na ferramenta — existe ≠ ativa (I10)',
    fix: 'a Iniciativa fica fora das perguntas do onboarding: peça ao Claude gabarito-instalar (trocar iniciativa), que lê a ferramenta com o seu ok, e ateste iniciativa-resolvida em .harness/attest.json',
  },
  {
    id: 'versionamento',
    rule: 'R20 / VER-3',
    level: 2,
    kind: 'scan',
    label: 'versionamento configurado e histórico recente conforme (20 commits de primeiro pai)',
    fix: 'peça ao Claude gabarito-instalar (trocar versionamento) e corrija os commits apontados pela checagem de versionamento',
    detect: (ix, cfg) => {
      const em = cfg.versionamento?.resolvidoEm;
      if (!em) return { found: false, evidence: cfg.configInvalido ? 'harness.config.json inválido' : 'sem versionamento.resolvidoEm' };
      // A config já veio do índice (visível ao git): `checar` não a relê do disco, onde poderia estar ignorada.
      const r = checar(ix.root, { max: 20, cfg: { ...cfg.versionamento, idPadrao: cfg.fluxo?.idPadrao ?? VERSIONAMENTO_DEFAULTS.idPadrao } });
      if (r.failOpen) return { found: false, evidence: r.failOpen };
      // F2-R7/G9: validação indisponível (git ilegível) nunca vale como validado — FALTA, não passa com aviso.
      if (r.aviso) return { found: false, evidence: `histórico não conferido (sem git legível)` };
      if (r.ok) return { found: true, evidence: `resolvido em ${em} · ${r.commits} commit(s) conformes` };
      return { found: false, evidence: `${r.achados.length} achado(s): ${r.achados.slice(0, 2).map((a) => `${a.sha} ${a.motivo}`).join('; ')}` };
    },
  },
  {
    id: 'changelog',
    rule: 'R20',
    level: 2,
    kind: 'scan',
    label: 'CHANGELOG com seção Unreleased (Keep a Changelog)',
    fix: 'crie o CHANGELOG.md com `## [Unreleased]` — a PR escreve a linha dela lá',
    detect: (ix, cfg) => {
      const f = cfg.versionamento?.changelog ?? 'CHANGELOG.md';
      if (!ix.has(f)) return { found: false, evidence: `${f} ausente` };
      return /^## \[?Unreleased\]?/m.test(ix.read(f)) ? { found: true, evidence: f } : { found: false, evidence: `${f} sem seção Unreleased` };
    },
  },
  {
    id: 'tag-semver',
    rule: 'R20',
    level: 2,
    kind: 'scan',
    opcional: true,
    label: 'ao menos uma tag SemVer (opcional em repo sem release)',
    fix: 'marque a release: git tag v1.0.0 — opcional até a primeira release',
    detect: (ix, cfg) => {
      let tags;
      try {
        tags = execFileSync('git', ['tag', '--list'], { cwd: ix.root, encoding: 'utf8', env: envGit(), stdio: ['ignore', 'pipe', 'ignore'] }).split('\n').filter(Boolean);
      } catch {
        return { found: false, evidence: '--' };
      }
      const re = new RegExp(cfg.versionamento?.tag ?? '^v\\d+\\.\\d+\\.\\d+$');
      const t = tags.find((x) => re.test(x));
      return t ? { found: true, evidence: t } : { found: false, evidence: 'nenhuma tag SemVer' };
    },
  },
  {
    id: 'agents-tamanho',
    rule: 'CTX-1',
    level: 2,
    kind: 'scan',
    label: 'AGENTS.md dentro do teto — núcleo e Apêndice medidos em bytes',
    fix: 'migre texto do núcleo para docs/harness/referencia.md — regra não some, texto migra (ADR-CTX-1)',
    detect: (ix, cfg) => {
      if (!ix.has(cfg.agentsFile)) return { found: false, evidence: `${cfg.agentsFile} ausente` };
      const { nucleo, apendice } = tamanhoAgents(ix.read(cfg.agentsFile));
      const maxN = Number(cfg.contexto?.nucleoMaxBytes ?? 17291);
      const maxA = Number(cfg.contexto?.apendiceMaxBytes ?? 4096);
      const evidence = `núcleo ${nucleo}/${maxN} B · apêndice ${apendice}/${maxA} B`;
      return { found: nucleo <= maxN && apendice <= maxA, evidence };
    },
  },

  // ── Nível 3 — completo
  {
    id: 'ordem-de-subida',
    rule: '§10',
    level: 3,
    kind: 'scan',
    label: 'ordem de subida travada por teste',
    fix: 'teste que falha se o pipeline inverter a ordem — não um teste que confere se o comentário existe',
    detect: (ix) => {
      const f = ix.grep(/deploy-?order|ordem de subida/i, (r) => ix.isSource(r));
      if (!f) return { found: false };
      const conteudo = ix.read(f);
      const soComentario = /assert\w*\.?match\([^)]*\/[^/]*(worker|consumidor)[^/]*\/i?\s*\)/i.test(conteudo)
        && !/for\s|sequence|indexOf/.test(conteudo);
      return soComentario
        ? { found: true, evidence: f, warn: 'o teste parece conferir só um comentário — isso é teatro documentado' }
        : { found: true, evidence: f };
    },
  },
  {
    id: 'ratchet',
    rule: 'R4 / §9.2',
    level: 3,
    kind: 'scan',
    label: 'ratchet de qualidade com baseline commitado',
    fix: 'baseline commitado + guarda fail-closed do universo de cobertura',
    detect: (ix, cfg) => {
      const b = ix.files.find((r) => /baseline\.json$/.test(r));
      if (!b) return { found: false, evidence: 'sem baseline commitado' };
      const noCi = ix.files
        .filter((r) => r.startsWith(cfg.ciDir))
        .some((r) => /quality|ratchet/i.test(ix.read(r)));
      return noCi
        ? { found: true, evidence: b }
        : { found: true, evidence: b, warn: 'baseline existe mas o ratchet não roda no CI' };
    },
  },
  {
    id: 'health-commit',
    rule: '§10',
    level: 3,
    kind: 'scan',
    label: 'endpoint de saúde devolve commit e versão',
    fix: 'exponha commit + versão no /health e meça no smoke pós-deploy',
    detect: (ix) => {
      const f = ix.grep(/health[\s\S]{0,400}commit|commit[\s\S]{0,200}version/i);
      return f ? { found: true, evidence: f } : { found: false };
    },
  },
  {
    id: 'rls-congelada',
    rule: '§11',
    level: 3,
    kind: 'scan',
    label: 'estado de RLS congelado por teste, com sweep dinâmico',
    fix: 'teste que pergunta ao catálogo quais tabelas existem AGORA e falha se alguma estiver desprotegida',
    detect: (ix) => {
      const f = ix.grep(/relrowsecurity|row level security|information_schema\.tables/i, (r) => ix.isSource(r));
      return f ? { found: true, evidence: f } : { found: false, evidence: 'inaplicável se o projeto não usa RLS' };
    },
    opcional: true,
  },
  {
    id: 'doctor-no-ci',
    rule: '§0.2',
    level: 3,
    kind: 'scan',
    label: 'o próprio doctor roda no CI',
    fix: 'rode harness-doctor num job obrigatório — senão o nível declarado envelhece sozinho',
    detect: (ix, cfg) => {
      const f = ix.files.filter((r) => r.startsWith(cfg.ciDir)).find((r) => /harness-doctor/.test(ix.read(r)));
      return f ? { found: true, evidence: f } : { found: false };
    },
  },
  {
    id: 'paralelismo-calibrado',
    rule: 'R21 / PAR-1',
    level: 3,
    kind: 'scan',
    label: 'paralelismo calibrado nesta máquina (≤ 180 d, teto ≥ simultaneos ≥ 1)',
    fix: 'peça ao Claude gabarito-instalar (trocar orquestracao) — ele calibra o paralelismo desta máquina (mostra o de hoje e o novo e só grava com o seu ok) e grava orquestracao.paralelismo.calibradoEm',
    detect: (ix, cfg) => {
      const p = cfg.orquestracao?.paralelismo;
      if (!p?.calibradoEm) return { found: false, evidence: 'sem orquestracao.paralelismo.calibradoEm' };
      const d = diasDesde(p.calibradoEm);
      if (d === null || d > ATTEST_TTL_DAYS) return { found: false, evidence: `calibração vencida ou inválida (${p.calibradoEm})` };
      const s = Number(p.simultaneos);
      const t = Number(p.teto);
      return t >= s && s >= 1
        ? { found: true, evidence: `simultaneos ${s} · teto ${t} · calibrado ${p.calibradoEm}` }
        : { found: false, evidence: `teto ${t} ≥ simultaneos ${s} ≥ 1 não vale` };
    },
  },

  // ── Avisos — não entram no nível (ORQ-5)
  {
    id: 'modelo-resolvido',
    rule: 'R21 / ORQ-5',
    level: 'warn',
    kind: 'scan',
    label: 'modelo do orquestrador resolvido há menos de validadeDias',
    fix: 'revalide o modelo com gabarito-instalar (trocar orquestracao) — é aviso: não muda o nível nem quebra o CI',
    detect: (ix, cfg) => {
      const m = cfg.orquestracao?.modelo;
      if (!m?.resolvidoEm) return { found: false, evidence: 'sem orquestracao.modelo.resolvidoEm' };
      const d = diasDesde(m.resolvidoEm);
      const v = Number(m.validadeDias ?? 90);
      if (d === null) return { found: false, evidence: `resolvidoEm inválido (${m.resolvidoEm})` };
      // GM-21 REQ-ORQ-1: o alias só muda quando o onboarding regrava; gravado antes do papel `orquestrador` pode divergir dele.
      const orq = cfg.orquestracao;
      const papel = typeof m.alias === 'string' && m.alias !== '' && orq !== null && typeof orq === 'object' && !Array.isArray(orq) ? resolverModelo(orq, 'orquestrador').modelo : undefined;
      const diverge = papel !== undefined && papel !== m.alias ? `modelo do orquestrador gravado ${m.alias} ≠ ${papel} do papel orquestrador: se foi escolha do projeto, declare orquestracao.modelos.orquestrador: ${JSON.stringify(m.alias)}; senão, rode o onboarding de novo` : undefined;
      if (d > v) return { found: false, evidence: `VENCIDO há ${Math.round(d - v)} d (${m.alias || '?'}, resolvido em ${m.resolvidoEm}) — revalide${diverge ? `; ${diverge}` : ''}` };
      return diverge ? { found: false, evidence: diverge } : { found: true, evidence: `${m.alias || '?'} resolvido em ${m.resolvidoEm} (${Math.round(v - d)} d restantes)` };
    },
  },
  {
    id: 'aprendizado-sem-destino',
    rule: 'REQ-APR-4',
    level: 'warn',
    kind: 'scan',
    label: 'aprendizado com destino: sem pendência esquecida, sem papel removido, sem M envelhecido',
    fix: 'resolva cada pendência que o aviso cita (ele diz como; fora da branch da entrega, peça ao orquestrador o aprendizado dessa entrega) — é aviso: não muda o nível nem quebra o CI',
    detect: (ix) => {
      // Diário gravado em disco pelo loop (R1 não se aplica: não é arquivo de projeto). Ausente = calado; ilegível = aviso, nunca "0 aprendizados".
      if (nucleo === null) return { found: false, evidence: `dist/ do núcleo não carregou (${nucleoErro}): aprendizado não conferido; reconstrua o dist/ do plugin` };
      const { porEntrega, planos, avisos } = lerArvoreDeAprendizados(ix.root);
      avisos.push(...nucleo.avisosAprendizado(porEntrega, planos, nucleo.PAPEIS));
      return avisos.length === 0
        ? { found: true, evidence: `${porEntrega.size} entrega(s) lida(s), nada sem destino` }
        : { found: false, evidence: avisos.map((a) => a.replace(/\s+/g, ' ')).join('\n') };
    },
  },
  {
    // Item próprio, fora de `aprendizado-sem-destino`: lá cada linha é uma pendência a fechar; aqui falta lição para um papel. Conta pelo que o brief de fato recebe (`paraDestino`).
    id: 'papel-sem-regra',
    rule: 'REQ-APR-6',
    level: 'warn',
    kind: 'scan',
    label: 'lições do loop: nenhum papel com zero regras vigentes enquanto outro tem',
    fix: 'peça ao orquestrador que a próxima lição que valer para o papel citado inclua o destino dele — é aviso: não muda o nível nem quebra o CI',
    detect: (ix) => {
      // núcleo ausente e diário ilegível já viram aviso em `aprendizado-sem-destino`; aqui não se repete.
      if (nucleo === null) return { found: true, evidence: 'não conferido: dist/ do núcleo não carregou' };
      const vigentes = nucleo.aprendizadosVigentes(nucleo.lerAprendizados(join(ix.root, '.harness', 'entregas')).porEntrega);
      const regras = nucleo.PAPEIS.map((papel) => ({ papel, n: nucleo.paraDestino(vigentes, `brief:${papel}`).length }));
      const conta = (lista) => lista.map((r) => `${r.papel}: ${r.n}`).join(', ');
      const vazios = regras.filter((r) => r.n === 0).map((r) => r.papel);
      if (vazios.length === 0 || vazios.length === regras.length) return { found: true, evidence: conta(regras) };
      const [quem, eles] = vazios.length === 1 ? ['o papel', 'ele'] : ['os papéis', 'eles'];
      return { found: false, evidence: `nenhuma regra vigente para ${quem} ${vazios.join(', ')} nos diários lidos (${conta(regras.filter((r) => r.n > 0))}); a próxima lição que valer para ${eles} leva ${vazios.map((p) => `brief:${p}`).join(', ')} em entra_em` };
    },
  },
  {
    id: 'onboarding-nao-detectado',
    rule: 'REQ-ONB-1',
    level: 'warn',
    kind: 'scan',
    label: 'itens do onboarding que a máquina não detectou nem o dono respondeu',
    fix: 'peça ao Claude gabarito-instalar com o item de cada linha citada (trocar <item>) — é aviso: não muda o nível nem quebra o CI',
    detect: (ix, cfg) => {
      if (cfg.configInvalido) return { found: false, evidence: 'harness.config.json inválido: não li onboarding.naoDetectado' };
      const ob = cfg.onboarding;
      if (ob === undefined) return { found: true, evidence: 'sem onboarding gravado' };
      if (ob === null || typeof ob !== 'object' || Array.isArray(ob)) return { found: false, evidence: 'onboarding ilegível (não é um objeto)' };
      const nd = ob.naoDetectado;
      if (nd === undefined) return { found: true, evidence: 'sem onboarding.naoDetectado' };
      if (!Array.isArray(nd) || nd.some((i) => typeof i !== 'string' || i === '')) {
        return { found: false, evidence: 'onboarding.naoDetectado ilegível (esperado lista de itens não vazios)' };
      }
      if (nd.length === 0) return { found: true, evidence: 'todos os itens detectados ou respondidos' };
      return { found: false, evidence: nd.map((item) => `${item}: gabarito-instalar (trocar ${item})${item === 'versionamento' && branchPadraoNaoEhRegex(cfg) ? ` — ${MOTIVO_BRANCHPADRAO}` : ''}`).join('\n') };
    },
  },
  {
    id: 'suites-declaradas',
    rule: 'REQ-MIG-2',
    level: 'warn',
    kind: 'scan',
    label: 'suítes de teste declaradas em gates.suites (o abrir do loop recusa sem elas)',
    fix: 'declare gates.suites em harness.config.json (ex.: [{"nome":"unit","cmd":"npm test"}]) ou rode o onboarding — é aviso: não muda o nível nem quebra o CI',
    detect: (ix, cfg) => {
      if (cfg.configInvalido) return { found: false, evidence: 'harness.config.json inválido: não li gates.suites' };
      const lista = cfg.gates !== null && typeof cfg.gates === 'object' ? cfg.gates.suites : undefined;
      // Só conta o que foi declarado (REQ-MIG-2); a régua do gate (entrada válida, comando simples) fica no conferirExecutavel da T3.
      return Array.isArray(lista) && lista.length > 0 ? { found: true, evidence: `${lista.length} suíte(s)` } : { found: false, evidence: 'o abrir recusa sem suíte: declare gates.suites' };
    },
  },
  {
    id: 'fluxo-status-fl1',
    rule: 'REQ-DCT-1',
    level: 'warn',
    kind: 'scan',
    label: 'cards do quadro FL1 com status que não é coluna do quadro',
    fix: 'ajuste o status do card para uma coluna de fluxo.status.FL1 — é aviso: não muda o nível nem quebra o CI',
    detect: (ix, cfg) => {
      const l = lerCardsFl1(ix, cfg);
      if (l.estado === 'na') return { found: true, evidence: `não se aplica: ${l.motivo}` };
      if (l.estado === 'erro') return { found: false, evidence: `não conferido (${l.motivo})` };
      const fora = l.cards.filter((c) => c.status !== null && !projeto.ehColunaFl1(c.status, l.statusCfg));
      const linhas = [];
      if (fora.length > 0) {
        const dica = cfg.painel?.projeto?.opcoesComoContagem === true ? '' : ' — com `painel.projeto.opcoesComoContagem: true` eles viram "N opções" no painel';
        linhas.push(`${fora.length} cards; 3 primeiros: ${fora.slice(0, 3).map((c) => `${c.id} (${limpa(c.status)})`).join(', ')}${dica}`);
      }
      linhas.push(...linhaIlegiveis(l), ...linhaQuebrados(l));
      return linhas.length === 0
        ? { found: true, evidence: `${l.cards.length} cards, todos com status do quadro ou sem status` }
        : { found: false, evidence: linhas.join('\n') };
    },
  },
  {
    id: 'suites-de-teste-do-plugin',
    rule: 'REQ-INS-1',
    level: 'warn',
    kind: 'scan',
    label: 'gates.suites que roda tools/gabarito-gates/test (o instalador não copia test/ desde a 2.0.0)',
    fix: 'remova a pasta test/ legada ou tire a suíte de gates.suites: a suíte dos gates vive no plugin e não é atualizada no seu repo — é aviso: não muda o nível nem quebra o CI',
    detect: (ix, cfg) => {
      if (cfg.configInvalido) return { found: false, evidence: 'harness.config.json inválido: não li gates.suites' };
      const lista = cfg.gates !== null && typeof cfg.gates === 'object' ? cfg.gates.suites : undefined;
      if (!Array.isArray(lista)) return { found: true, evidence: 'sem gates.suites' };
      // Só o comando vale (o nome da suíte é rótulo). Entrada em forma de string é o próprio comando.
      const legadas = lista.map((e) => (typeof e === 'string' ? { nome: null, cmd: e } : { nome: e?.nome, cmd: e?.cmd })).filter((e) => typeof e.cmd === 'string' && e.cmd.includes('tools/gabarito-gates/test'));
      if (legadas.length === 0) return { found: true, evidence: 'nenhuma suíte roda tools/gabarito-gates/test' };
      return { found: false, evidence: `${legadas.length} suíte(s) rodam tools/gabarito-gates/test, que o instalador não copia mais; ${tres(legadas.map((e) => `${typeof e.nome === 'string' && e.nome !== '' ? `${limpa(e.nome)}: ` : ''}${limpa(e.cmd, 80)}`))}; remova a pasta test/ legada ou tire a suíte de gates.suites` };
    },
  },
  {
    id: 'fluxo-cards-validos',
    rule: 'REQ-DOC-3',
    level: 'warn',
    kind: 'scan',
    label: 'cards PBI com status de coluna do quadro e, com vinculoPbiEpic, com Epic que tem arquivo em fluxo.mapeamento.FL2',
    fix: 'ajuste o status do card a uma coluna de fluxo.status.FL1 e a chave de Epic ao arquivo de um Epic em fluxo.mapeamento.FL2; com `--strict` o doctor sai com código ≠ 0 enquanto houver card assim — é aviso: não muda o nível nem quebra o CI sem `--strict`',
    detect: (ix, cfg) => {
      const l = lerCardsFl1(ix, cfg);
      if (l.estado === 'na') return { found: true, evidence: `não se aplica: ${l.motivo}` };
      if (l.estado === 'erro') return { found: false, evidence: `não conferido (${l.motivo})` };
      const linhas = [];
      const problemas = [];
      let epicSemPasta = false;
      for (const c of l.cards) {
        if (c.status !== null && !projeto.ehColunaFl1(c.status, l.statusCfg)) problemas.push(`${c.id} (${limpa(c.status)})`);
        if (!l.comEpic) continue;
        if (c.epic === null) problemas.push(`${c.id} (sem Epic)`);
        else if (l.pastaFl2 !== null && !epicTemArquivo(ix.root, l.pastaFl2, c.epic)) problemas.push(`${c.id} (Epic ${limpa(c.epic)} sem arquivo)`);
        else if (l.pastaFl2 === null) epicSemPasta = true;
      }
      if (problemas.length > 0) linhas.push(`${problemas.length} problema(s); ${tres(problemas)}`);
      if (epicSemPasta) linhas.push('Epic não conferido (FL2 sem pasta: fluxo.mapeamento.FL2 ausente ou inválido)');
      linhas.push(...linhaIlegiveis(l), ...linhaQuebrados(l));
      return linhas.length === 0 ? { found: true, evidence: `${l.cards.length} cards, todos com status do quadro${l.comEpic ? ' e Epic com arquivo' : ''}` } : { found: false, evidence: linhas.join('\n') };
    },
  },
  {
    id: 'pbi-mergeado-aberto',
    rule: 'REQ-DCT-1',
    level: 'warn',
    kind: 'scan',
    label: 'PBI em aberto no quadro que já tem commit de PBI na base da entrega',
    fix: 'confira o card: um PBI com commit de PBI no 1º pai da base normalmente já foi entregue, então mova o card para concluído — é aviso: não muda o nível nem quebra o CI',
    detect: (ix, cfg) => {
      const l = lerCardsFl1(ix, cfg);
      if (l.estado === 'na') return { found: true, evidence: `não se aplica: ${l.motivo}` };
      if (l.estado === 'erro') return { found: false, evidence: `não conferido (${l.motivo})` };
      const abertos = l.cards.filter((c) => !projeto.ehFeito(c.status, l.statusCfg));
      const ilegiveis = [...linhaIlegiveis(l), ...linhaQuebrados(l)];
      let baseUsada = '';
      const fecha = (linhas) => (linhas.length === 0 ? { found: true, evidence: `${abertos.length} PBI(s) em aberto, nenhum com commit de PBI na base${baseUsada}` } : { found: false, evidence: linhas.join('\n') });
      if (abertos.length === 0) return fecha(ilegiveis);
      if (baseEntrega === null) return { found: false, evidence: `não conferido (dist/entrega.js não carregou: ${baseEntregaErro}; reconstrua o dist/ do plugin)` };
      // A base é a da ENTREGA, pela mesma função da entrega (nunca `versionamento.branchPadrao`, que é a regex das branches de feature).
      const raiz = ix.root;
      let resolvida;
      try {
        // A MESMA função da entrega; o sinal de "inválida" de origin e os erros da base não somem: viram "não conferido", nunca a `main` calada.
        const lida = lerBaseDaEntrega(raiz, baseEntrega);
        const errosBase = lida.config.erros.filter((e) => /^(entrega\.base|entrega:|config:)/.test(e));
        if (lida.origin.invalida || errosBase.length > 0) {
          return { found: false, evidence: [`não conferido (config de origin inválida: ${lida.origin.invalida ? lida.origin.motivo : errosBase.join('; ')})`, ...ilegiveis].join('\n') };
        }
        resolvida = lida.resolvida;
      } catch (e) {
        return { found: false, evidence: [`não conferido (base da entrega ilegível: ${textoDoErro(e)})`, ...ilegiveis].join('\n') };
      }
      const base = resolvida.base;
      const origem = resolvida.aviso ?? 'entrega.base de origin/HEAD';
      if (typeof base !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._\/-]*$/.test(base) || base.includes('..')) {
        return { found: false, evidence: [`não conferido (base da entrega inválida; declare \`entrega.base\`)`, ...ilegiveis].join('\n') };
      }
      const existe = { remota: refExiste(raiz, `refs/remotes/origin/${base}`), local: 'nao' };
      if (existe.remota === 'nao') existe.local = refExiste(raiz, `refs/heads/${base}`);
      if (existe.remota === 'erro' || existe.local === 'erro') {
        return { found: false, evidence: [`não conferido (git ilegível ao procurar a base \`${base}\`)`, ...ilegiveis].join('\n') };
      }
      if (existe.remota === 'nao' && existe.local === 'nao') {
        return { found: false, evidence: [`não conferido (base \`${base}\` não existe; declare \`entrega.base\`) — ${origem}`, ...ilegiveis].join('\n') };
      }
      const ref = existe.remota === 'sim' ? `refs/remotes/origin/${base}` : `refs/heads/${base}`;
      baseUsada = ` \`${base}\` (${origem})`;
      const lido = escoposDePbiNoLog(raiz, ref);
      if (lido === null) return { found: false, evidence: [`não conferido (git ilegível ao ler o log de ${ref})`, ...ilegiveis].join('\n') };
      const mergeados = abertos.filter((c) => lido.escopos.has(c.id));
      const linhas = mergeados.length === 0 ? [] : [`${mergeados.length} PBI(s) em aberto já têm commit de PBI no 1º pai da base \`${base}\` (${origem}): ${tres(mergeados.map((c) => `${c.id} (${c.status === null ? 'sem status' : limpa(c.status)})`))}`];
      return fecha([...linhas, ...ilegiveis]);
    },
  },
  {
    id: 'modelos-por-papel',
    rule: 'REQ-MOD-1',
    level: 'warn',
    kind: 'scan',
    label: 'modelo de cada papel em orquestracao.modelos não está abaixo do recomendado',
    fix: 'ajuste orquestracao.modelos (ou orquestracao.perfil: economia, padrao, qualidade) em harness.config.json (haiku < sonnet < opus < fable) — é aviso: não muda o nível nem quebra o CI',
    detect: (ix, cfg) => {
      if (cfg.configInvalido) return { found: false, evidence: 'harness.config.json inválido: não li orquestracao.modelos' };
      const orq = cfg.orquestracao;
      if (orq === undefined) return { found: true, evidence: 'sem orquestracao.modelos: valem os padrões da visão' };
      if (orq === null || typeof orq !== 'object' || Array.isArray(orq)) return { found: false, evidence: 'orquestracao inválido (não é um objeto)' };
      // Perfil (E5a): o recomendado é a tabela do perfil escolhido; inválido ⇒ aviso e vale `padrao` (ausente não avisa).
      const avisos = [];
      const rp = resolverPerfil(orq);
      const perfil = rp.perfil;
      if (rp.aviso !== undefined) avisos.push(`${rp.aviso}; comparo com o padrão`);
      const valem = perfil === 'padrao' ? 'valem os padrões da visão' : `vale a tabela do perfil ${perfil}`;
      const tabela = PERFIS_MODELO[perfil];
      const info = perfil === 'economia' ? 'perfil economia: review de task e spike em sonnet, review final em opus' : null;
      const modelos = orq.modelos;
      if (modelos === undefined) return avisos.length ? { found: false, evidence: avisos.join('; ') } : { found: true, evidence: info ?? `sem orquestracao.modelos: ${valem}` };
      if (modelos === null || typeof modelos !== 'object' || Array.isArray(modelos)) return { found: false, evidence: [...avisos, 'orquestracao.modelos inválido (não é um objeto)'].join('; ') };
      for (const [papel, e] of Object.entries(modelos)) {
        if (!Object.hasOwn(tabela, papel)) { avisos.push(`${papel}: papel desconhecido (sem modelo recomendado)`); continue; }
        const nome = typeof e === 'string' ? e : e !== null && typeof e === 'object' && !Array.isArray(e) && typeof e.modelo === 'string' ? e.modelo : undefined;
        const familia = nome === undefined ? undefined : Object.keys(ORDEM_MODELO).find((f) => nome.toLowerCase().includes(f));
        if (familia === undefined) { avisos.push(`${papel}: desconhecido (${JSON.stringify(nome ?? e)}): não é haiku, sonnet, opus nem fable`); continue; }
        const recomendado = tabela[papel].modelo;
        if (ORDEM_MODELO[familia] < ORDEM_MODELO[recomendado]) avisos.push(`${papel}: declarado ${familia} < recomendado ${recomendado}`);
      }
      return avisos.length
        ? { found: false, evidence: avisos.join('; ') }
        : { found: true, evidence: info ?? (Object.keys(modelos).length ? 'nenhum papel abaixo do recomendado' : `orquestracao.modelos vazio: ${valem}`) };
    },
  },
  {
    id: 'workspaces-na-worktree',
    rule: 'REQ-WKT-1',
    level: 'warn',
    kind: 'scan',
    label: 'worktrees do loop resolvem os pacotes do workspace dentro delas',
    fix: 'a worktree não tem node_modules: o pacote do workspace resolve no do principal e o gate mede o código da base. Rode `npm install` na worktree ou use o contorno documentado — é aviso: não muda o nível nem quebra o CI',
    detect: (ix) => {
      // de dentro de uma worktree ou de um checkout secundário a pasta das worktrees é a do principal (`.git` arquivo = secundário)
      const pasta = join(raizPrincipalDe(ix.root), '.harness', 'worktrees');
      const gitEhArquivo = (() => { try { return lstatSync(join(ix.root, '.git')).isFile(); } catch { return false; } })();
      if (gitEhArquivo && baseDaEntrega !== null) {
        const l = listaDoGit(ix.root);
        if (!l.ok) return { found: false, evidence: `worktrees do loop não conferidas: este checkout é secundário e o git não listou o principal (${l.motivo})` };
      }
      const subpastas = (d) => { try { return readdirSync(d, { withFileTypes: true }).filter((n) => n.isDirectory()).map((n) => n.name).sort(); } catch { return []; } };
      const pastas = subpastas(pasta);
      let nomes = [];
      if (pastas.length > 0) {
        // worktree = pasta REGISTRADA no git: `worktrees/<task>` (antiga) ou `worktrees/<entrega>/<task>` (nova); a pasta da entrega sozinha não é worktree
        if (baseDaEntrega === null) return { found: false, evidence: `worktrees do loop não conferidas (lib/base-entrega.mjs não carregou: ${baseDaEntregaErro})` };
        const lista = listaDoGit(ix.root);
        if (!lista.ok) return { found: false, evidence: `worktrees do loop não conferidas: ${lista.motivo}` };
        const registradas = new Set(lista.blocos.slice(1).filter((b) => !b.prunable && !b.bare && existsSync(b.caminho)).map((b) => b.caminho));
        const registrada = (c) => { try { return registradas.has(realpathSync(c)); } catch { return false; } };
        for (const p of pastas) {
          if (registrada(join(pasta, p))) nomes.push(p);
          else for (const t of subpastas(join(pasta, p))) if (registrada(join(pasta, p, t))) nomes.push(`${p}/${t}`);
        }
      }
      const achados = [];
      for (const n of nomes) for (const l of workspacesForaDaWorktree(join(pasta, n))) achados.push(`${n}: ${limpa(l, 400)}`);
      return achados.length === 0
        ? { found: true, evidence: nomes.length === 0 ? 'sem worktrees do loop' : `${nomes.length} worktree(s), nenhum pacote do workspace fora delas` }
        : { found: false, evidence: achados.join('\n') };
    },
  },
  {
    id: 'guarda-ambientes',
    rule: 'GRD-1',
    level: 'warn',
    kind: 'scan',
    label: 'ambientes da guarda declarados (guarda.ambientes)',
    fix: 'declare guarda.ambientes.{teste,homolog,prod} em harness.config.json (hosts, projetos, bancos, mcps, variaveis) — é aviso: sem eles só os anéis de segredo e integridade agem, e nada é negado por ambiente',
    detect: (ix) => {
      const nomes = ambientesDeclarados(ix.guarda().config);
      return nomes.length
        ? { found: true, evidence: nomes.join(', ') }
        : { found: false, evidence: 'sem guarda.ambientes: só os anéis de segredo e integridade agem; nada é negado por ambiente' };
    },
  },
  {
    id: 'plugin-atras-da-release',
    rule: 'REQ-UPD-4',
    level: 'warn',
    kind: 'scan',
    label: 'plugin em uso na última release',
    fix: 'atualize o plugin com claude plugin update e o --scope da instalação — é aviso: não muda o nível nem quebra o CI',
    detect: (ix, cfg) => detectarPluginAtras(ix, cfg),
  },
  {
    id: 'guarda-divergente',
    rule: 'GRD-1 / D2',
    level: 'warn',
    kind: 'scan',
    label: 'config da guarda da árvore igual à de origin/HEAD',
    fix: 'a guarda lê origin/HEAD, não a árvore: mescle a mudança de guarda.* na branch padrão — até lá a árvore local é ignorada',
    detect: (ix) => {
      const g = ix.guarda();
      return g.divergente
        ? { found: false, evidence: 'guarda.* da árvore ≠ origin/HEAD — vale a do origin' }
        : { found: true, evidence: g.fonte === 'origin' ? 'iguais' : 'sem origin/HEAD (config local; permitidos ignorado)' };
    },
  },
  {
    id: 'refs-origem',
    rule: 'REQ-SEG-2',
    level: 'warn',
    kind: 'scan',
    label: 'refs de origem presentes (origin/HEAD com a config)',
    fix: 'sem origin/HEAD a autonomia, os permitidos e a Sombra ficam desligados em silêncio: a evidência diz o comando que cria a ref que falta — é aviso: não muda o nível nem quebra o CI',
    detect: (ix) => detectarRefsDeOrigem(ix),
  },
  {
    id: 'chaves-mortas',
    rule: 'INF-2',
    level: 'warn',
    kind: 'scan',
    label: 'sem chaves de config removidas na 2.0',
    fix: 'apague as chaves listadas de harness.config.json e .harness/attest.json — nenhum gate as lê mais',
    detect: (ix, cfg) => {
      const achadas = [];
      for (const caminho of CHAVES_MORTAS) {
        let v = cfg;
        for (const parte of caminho.split('.')) v = v && typeof v === 'object' && !Array.isArray(v) ? v[parte] : undefined;
        if (v !== undefined) achadas.push(caminho);
      }
      if (cfg.attestFile && ix.has(cfg.attestFile)) {
        try {
          const a = JSON.parse(ix.read(cfg.attestFile));
          if (a && typeof a === 'object' && 'squash-titulo-pr' in a) achadas.push('attest.squash-titulo-pr');
        } catch {
          /* atestado ilegível já é FALTA nos atestados */
        }
      }
      return achadas.length ? { found: false, evidence: `${achadas.join(', ')} — removida(s) na 2.0` } : { found: true, evidence: 'nenhuma' };
    },
  },
];

// ────────────────────────────────────────────────────────────── camada de guarda (REQ-INF-2)

/**
 * `ativa` descreve ESTA árvore, então só aceita evidência que não viaja pelo git: o marcador local
 * `.harness/heartbeat.json` (gitignored), gravado pelo SessionStart junto com a linha `guarda.heartbeat` do diário,
 * e CRUZADO com essa linha (mesmo `sessao` e `ts`). O diário é versionado (REQ-DIA-1): um clone o recebe de outro
 * autor, e por si só ele nunca dá `ativa` — vira anotação em `configurada` (sombra-heartbeat.md).
 */
const HEARTBEAT_ATIVA_H = 24;
/** O diário de outro autor/máquina some da anotação depois de 7 dias. */
const HEARTBEAT_DIARIO_H = 168;
/** Relógios diferem: até 5 min à frente ainda é "agora"; além disso o ts é forjado ou quebrado. */
const HEARTBEAT_SKEW_MS = 5 * 60_000;
const MARCADOR_ARQUIVO = '.harness/heartbeat.json';
const MARCADOR_MAX_BYTES = 64 * 1024;
/** Teto de leitura de UM diário: acima disso o arquivo não é lido (sem estourar memória). */
const DIARIO_MAX_BYTES = 32 * 1024 * 1024;
/** Anotação: só a cauda do jsonl, dos arquivos mais recentes. */
const HEARTBEAT_CAUDA_BYTES = 1024 * 1024;
const HEARTBEAT_MAX_ENTREGAS = 5000;
const HEARTBEAT_MAX_ARQUIVOS = 50;
const ISO_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
/** O único caminho que o marcador pode apontar: diário de uma entrega, relativo, sem `..`, sem barra extra. */
const ARQUIVO_DIARIO = /^\.harness\/entregas\/([^/\\]+)\/(events\.[^/\\]+\.jsonl)$/;
const ehDirReal = (p) => {
  try {
    return lstatSync(p).isDirectory(); // lstat: um symlink para diretório NÃO é diretório
  } catch {
    return false;
  }
};

/**
 * Lê um arquivo REGULAR (nunca symlink, nunca FIFO) por inteiro, ou só a cauda de `cauda` bytes (sem a 1ª linha, que
 * pode estar cortada). null = ilegível, não regular ou maior que `max`. `O_NONBLOCK`: abrir um FIFO não bloqueia.
 */
function lerSeguro(arquivo, { max, cauda } = {}) {
  let fd;
  try {
    fd = openSync(arquivo, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0) | (fsConstants.O_NONBLOCK ?? 0));
    const st = fstatSync(fd);
    if (!st.isFile()) return null;
    if (max !== undefined && st.size > max) return null;
    const inicio = cauda === undefined ? 0 : Math.max(0, st.size - cauda);
    const buf = Buffer.alloc(st.size - inicio);
    let lidos = 0;
    while (lidos < buf.length) {
      const n = readSync(fd, buf, lidos, buf.length - lidos, inicio + lidos);
      if (n === 0) break;
      lidos += n;
    }
    const texto = buf.subarray(0, lidos).toString('utf8');
    if (inicio === 0) return texto;
    const nl = texto.indexOf('\n');
    return nl === -1 ? '' : texto.slice(nl + 1);
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

const tsValido = (ts, agora) => {
  if (typeof ts !== 'string' || !ISO_TS.test(ts)) return null;
  const t = Date.parse(ts);
  return Number.isNaN(t) || t > agora + HEARTBEAT_SKEW_MS ? null : t; // futuro: forjado ou relógio quebrado
};

/** O git rastreia este caminho? (sem git ou fora de repo: não.) Marcador versionado por engano não é local. */
function rastreado(raiz, rel) {
  try {
    const out = execFileSync('git', ['ls-files', '-z', '--', rel], { cwd: raiz, encoding: 'utf8', env: envGit(), stdio: ['ignore', 'pipe', 'ignore'] });
    return out.length > 0;
  } catch {
    return false;
  }
}

/** Linhas de um diário parseadas como eventos `guarda.heartbeat` (objeto, `tipo` exato). */
function* heartbeatsDe(texto) {
  for (const linha of texto.split('\n')) {
    if (!linha.includes('guarda.heartbeat')) continue;
    let ev;
    try {
      ev = JSON.parse(linha);
    } catch {
      continue; // linha truncada
    }
    if (ev && typeof ev === 'object' && !Array.isArray(ev) && ev.tipo === 'guarda.heartbeat') yield ev;
  }
}

/**
 * Horas desde o heartbeat LOCAL desta árvore: marcador `.harness/heartbeat.json` válido, não rastreado, cujo `arquivo`
 * (só ele é aberto) tem a linha `guarda.heartbeat` de mesmo `sessao` e `ts`. null = sem evidência local.
 */
function horasDesdeHeartbeatLocal(raiz, agora) {
  return heartbeatLocalDe(raiz, agora)?.ha ?? null;
}

/** O mesmo, devolvendo também a `sessao` do marcador (o que liga o mod a esta árvore). null = sem evidência local. */
function heartbeatLocalDe(raiz, agora) {
  const harness = join(raiz, '.harness');
  if (!ehDirReal(harness)) return null;
  const texto = lerSeguro(join(raiz, MARCADOR_ARQUIVO), { max: MARCADOR_MAX_BYTES });
  if (texto === null) return null;
  let m;
  try {
    m = JSON.parse(texto);
  } catch {
    return null;
  }
  if (!m || typeof m !== 'object' || Array.isArray(m)) return null;
  const t = tsValido(m.ts, agora);
  if (t === null || typeof m.sessao !== 'string' || typeof m.arquivo !== 'string') return null;
  const alvo = ARQUIVO_DIARIO.exec(m.arquivo);
  if (!alvo || alvo[1] === '.' || alvo[1] === '..') return null;
  if (!ehDirReal(join(harness, 'entregas')) || !ehDirReal(join(harness, 'entregas', alvo[1]))) return null;
  if (rastreado(raiz, MARCADOR_ARQUIVO)) return null; // versionado por engano: viaja pelo git, não prova esta árvore
  const diario = lerSeguro(join(raiz, m.arquivo), { max: DIARIO_MAX_BYTES });
  if (diario === null) return null;
  for (const ev of heartbeatsDe(diario)) {
    if (ev.sessao === m.sessao && ev.ts === m.ts) return { ha: Math.max(0, (agora - t) / 3_600_000), sessao: m.sessao };
  }
  return null;
}

// ────────────────────────────────────────────────────────────── loop com mod (REQ-LOOP-2)

const SESSAO_SEGURA = /^[A-Za-z0-9._-]{1,128}$/;

/**
 * O mod do Gabarito carregou NESTA árvore e NESTA sessão? Prova positiva, sem a qual a resposta é `{ mod: false }`:
 * o marcador local do heartbeat (gitignored, não rastreado, cruzado com o diário) dá a `sessao` desta árvore, e algum
 * `.harness/entregas/<id>/events.<sessao>.jsonl` tem um `custo.medicao` de `agente: 'orquestrador'` DESSA sessão, de
 * ≤ 24 h e não do futuro. Só o mod grava esse evento (sem mod o orquestrador fica sem medição, REQ-OBS-1). O mod existir no
 * repo, um plano.json, um heartbeat da guarda ou um diário de outro autor não provam nada (I10). Limite declarado: o diário
 * é arquivo local e um processo com escrita nele o forja; a barreira é o anel de integridade da guarda, não este doctor.
 */
export function modDoLoop(raiz, agora = Date.now()) {
  const agoraMs = agora instanceof Date ? agora.getTime() : Number(agora);
  const hb = heartbeatLocalDe(raiz, agoraMs);
  if (hb === null || !SESSAO_SEGURA.test(hb.sessao) || hb.sessao === '.' || hb.sessao === '..') return { mod: false };
  const base = join(raiz, '.harness', 'entregas');
  if (!ehDirReal(join(raiz, '.harness')) || !ehDirReal(base)) return { mod: false };
  let entregas;
  try {
    entregas = readdirSync(base).slice(0, HEARTBEAT_MAX_ENTREGAS);
  } catch {
    return { mod: false };
  }
  let melhor = null;
  for (const id of entregas) {
    const dir = join(base, id);
    if (!ehDirReal(dir)) continue;
    const texto = lerSeguro(join(dir, `events.${hb.sessao}.jsonl`), { cauda: HEARTBEAT_CAUDA_BYTES });
    if (texto === null) continue;
    for (const linha of texto.split('\n')) {
      if (!linha.includes('custo.medicao')) continue;
      let ev;
      try {
        ev = JSON.parse(linha);
      } catch {
        continue; // linha truncada
      }
      if (!ev || typeof ev !== 'object' || Array.isArray(ev) || ev.tipo !== 'custo.medicao' || ev.agente !== 'orquestrador' || ev.sessao !== hb.sessao) continue;
      const t = tsValido(ev.ts, agoraMs);
      if (t === null || (agoraMs - t) / 3_600_000 > HEARTBEAT_ATIVA_H) continue;
      if (melhor === null || t > melhor) melhor = t;
    }
  }
  return melhor === null ? { mod: false } : { mod: true, ha: Math.max(0, (agoraMs - melhor) / 3_600_000) };
}

const PLUGIN_JSON_PADRAO = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '.claude-plugin', 'plugin.json');

/**
 * GM-15 T20 (REQ-POU-3): o mod do painel está carregado NESTA sessão e qual versão?
 * `mod` = a prova de `modDoLoop` (medição do orquestrador da sessão do marcador local, de hoje: ≤ 24 h). `versaoDisco` = a do
 * `plugin.json` ao lado deste script (ou `null`). `versaoCarregada` é SEMPRE `null` e `estado` SEMPRE `nao-conferivel`: o spike S4 (i)
 * refutou ler a versão que o Claude Code tem em memória (o mod só vê o próprio módulo, que o hot-reload recarrega do disco, então
 * a comparação daria "ok" por construção). Plano B da spec: "não conferível" e reabrir o CLI depois de atualizar; nunca "ok".
 */
export function painelCarregado(raiz, { agora = Date.now(), pluginJson = PLUGIN_JSON_PADRAO } = {}) {
  let versaoDisco = null;
  try {
    const v = JSON.parse(readFileSync(pluginJson, 'utf8'))?.version;
    if (typeof v === 'string' && v.length > 0 && v.length <= 64) versaoDisco = v;
  } catch {
    /* sem plugin.json (cópia instalada sem o plugin): "não lida" */
  }
  return { mod: modDoLoop(raiz, agora).mod === true, versaoDisco, versaoCarregada: null, estado: 'nao-conferivel' };
}

/**
 * GM-23 REQ-DOC-2 (#50): as causas de o mod não ter carregado, na ordem em que se conferem. As mensagens do engine do item 2 foram vistas
 * com plugin em `--plugin-dir` (T0, 2.1.339); a busca do item 3 e o mínimo do item 4 NÃO foram medidos com o mod do gabarito instalado
 * (hipóteses). Mesmo texto na linha `loop:` e na `painel:`; `reference/adocao.md`, "Como o mod é ligado", detalha.
 */
const CAUSAS_SEM_MOD = 'causas prováveis (lista não exaustiva): (1) (hipótese, não medida) sessão aberta antes de instalar ou atualizar: reabra o CLI; (2) mods desligados nesta sessão (--bare, --safe-mode, disableAllHooks ou allowManagedHooksOnly nas settings; razões vistas só com plugin em --plugin-dir): tire o que desliga e reabra; (3) erro de carga: rode `claude --debug` e procure `hooks module gabarito-mestre` (busca não medida com o mod instalado); (4) versão do Claude Code (hipótese: carregou em 2.1.325 e 2.1.339, o mínimo não foi medido); outras hipóteses, não provadas: rollout flag ainda sem resposta e nome repetido de plugin (um gerenciado ou outra fonte carrega primeiro)';

/** A linha `painel:` do relatório. */
export function linhaPainel(p) {
  const mod = p.mod ? 'mod carregado nesta sessão' : `mod não carregado nesta sessão (sem prova de hoje: reabra o CLI) · ${CAUSAS_SEM_MOD}`;
  return `painel: ${mod} · versão no disco: ${p.versaoDisco ?? 'não lida'} · versão do painel carregado: não conferível, reabra o CLI depois de atualizar`;
}

/** `db` do harness.config.json: `declarado` (válido) · `n/a` (sem bloco) · `inválido` (bloco que o loop recusaria) · `indisponível` (config ilegível). */
function estadoDb(fileCfg, configInvalido) {
  if (configInvalido) return { estado: 'indisponível', erro: 'harness.config.json inválido' };
  const v = validarDb(fileCfg);
  if (!v.ok) return { estado: 'inválido', erro: v.erro };
  return v.na ? { estado: 'n/a' } : { estado: 'declarado' };
}

/** O heartbeat mais recente dos diários `.harness/entregas/<id>/events.*.jsonl` (qualquer autor), ou null. Só anotação. */
function heartbeatDoDiario(raiz, agora) {
  const harness = join(raiz, '.harness');
  const base = join(harness, 'entregas');
  if (!ehDirReal(harness) || !ehDirReal(base)) return null;
  let entregas;
  try {
    entregas = readdirSync(base).slice(0, HEARTBEAT_MAX_ENTREGAS);
  } catch {
    return null;
  }
  // Os events.*.jsonl mais recentemente escritos primeiro: ler só os N mais novos limita o custo com milhares de entregas.
  const candidatos = [];
  for (const id of entregas) {
    const dir = join(base, id);
    if (!ehDirReal(dir)) continue;
    let nomes;
    try {
      nomes = readdirSync(dir).filter((n) => /^events\..+\.jsonl$/.test(n));
    } catch {
      continue;
    }
    for (const nome of nomes) {
      try {
        // O tipo NÃO é filtrado aqui: quem recusa symlink e não-arquivo é `lerSeguro` (O_NOFOLLOW + fstat), numa defesa só.
        candidatos.push({ arquivo: join(dir, nome), mtime: lstatSync(join(dir, nome)).mtimeMs });
      } catch {
        /* sumiu entre o readdir e o lstat */
      }
    }
  }
  candidatos.sort((a, b) => b.mtime - a.mtime);
  let melhor = null;
  for (const { arquivo } of candidatos.slice(0, HEARTBEAT_MAX_ARQUIVOS)) {
    const texto = lerSeguro(arquivo, { cauda: HEARTBEAT_CAUDA_BYTES });
    if (texto === null) continue;
    for (const ev of heartbeatsDe(texto)) {
      const t = tsValido(ev.ts, agora);
      if (t !== null && (melhor === null || t > melhor.t)) melhor = { t, autor: typeof ev.autor === 'string' ? ev.autor : 'desconhecido' };
    }
  }
  if (melhor === null) return null;
  const ha = Math.max(0, (agora - melhor.t) / 3_600_000);
  return ha > HEARTBEAT_DIARIO_H ? null : { ha, autor: melhor.autor };
}

/** Quantas entradas da lista da guarda `.claude/settings.json` do repo já tem em `permissions.deny`. */
function entradasDeny(raiz) {
  const f = join(raiz, '.claude', 'settings.json');
  try {
    const st = lstatSync(f);
    if (!st.isFile() || st.size > 1024 * 1024) return 0;
    const deny = JSON.parse(readFileSync(f, 'utf8'))?.permissions?.deny;
    return Array.isArray(deny) ? DENY_GUARDA.filter((e) => deny.includes(e)).length : 0; // a camada é a lista INTEIRA (ver camadaDe)
  } catch {
    return 0;
  }
}

const BLOCOS_AMBIENTE = ['hosts', 'projetos', 'bancos', 'mcps', 'variaveis'];
/** Ambientes com declaração real. `branches` sozinho não conta: `lerGuarda` o sintetiza de `branchPadrao`. */
function ambientesDeclarados(config) {
  const amb = config?.ambientes && typeof config.ambientes === 'object' ? config.ambientes : {};
  return ['teste', 'homolog', 'prod'].filter((n) => {
    const a = amb[n];
    return a && typeof a === 'object' && BLOCOS_AMBIENTE.some((b) => Array.isArray(a[b]) && a[b].length > 0);
  });
}

function camadaDe(raiz, agoraMs, g) {
  const ha = horasDesdeHeartbeatLocal(raiz, agoraMs);
  const ambientes = ambientesDeclarados(g.config);
  let estado = 'nenhuma';
  if (ha !== null && ha <= HEARTBEAT_ATIVA_H) estado = 'ativa';
  else if (ambientes.length) estado = 'configurada';
  else if (entradasDeny(raiz) === DENY_GUARDA.length) estado = 'permissions.deny'; // as 7: uma entrada solta não é a 2ª camada
  // 'mod' (guarda por mod, sem hook) fica no contrato, mas nenhum sinal em disco o prova: nunca é devolvido.
  // O diário versionado (de qualquer autor) só informa; não decide o estado. Com marcador local válido não precisa de anotação.
  const diario = estado === 'ativa' ? null : heartbeatDoDiario(raiz, agoraMs);
  return { estado, heartbeatHa: ha, fonte: g.config ? g.fonte : null, divergente: g.divergente, ambientes, diario };
}

/**
 * Camada de guarda deste repo (REQ-INF-2): `ativa` (heartbeat LOCAL — marcador gitignored cruzado com o diário — há ≤ 24 h) · `configurada`
 * (guarda.ambientes declarados) · `permissions.deny` (só a 2ª camada do instalador) · `nenhuma`.
 * `fonte`/`divergente` vêm de `lerGuarda` (origin/HEAD vale; árvore divergente só é reportada).
 */
export function camadaGuarda(raiz, agora = Date.now()) {
  const { estado, heartbeatHa, fonte, divergente, diario } = camadaDe(raiz, agora instanceof Date ? agora.getTime() : Number(agora), lerGuarda(raiz));
  return { estado, heartbeatHa, fonte, divergente, diario };
}

// ────────────────────────────────────────────────────────────── autonomia

/** As 3 respostas da pergunta de autonomia (T14), nas 4 chaves que andam juntas: [entrega.autonomia, guarda.autonomia, sombra.julga_emendas, sombra.libera_teto]. */
const RESPOSTAS_AUTONOMIA = [
  [1, 'espera o seu ok para tudo', [false, 'nenhuma', false, false]],
  [2, 'trabalha sozinha, espera o seu ok para publicar', [false, 'orquestrador', true, true]],
  [3, 'trabalha e publica sozinha', [true, 'orquestrador', true, true]],
];

/**
 * Autonomia deste projeto (REQ-AUT-2 b; condição 4): as 4 chaves, a resposta que elas formam (ou "mista"), o interruptor desta máquina e o descompasso
 * entre o que o projeto PEDE e o que a máquina LIGA. A guarda só passa com os dois (`guarda.autonomia` de origin/HEAD E o interruptor): descompasso
 * nos dois sentidos significa que ela segue pedindo. `guarda.autonomia` só vale lida de origin/HEAD; sem origin, a árvore local não conta (vale "nenhuma").
 * `interruptor` injetável para teste; o padrão é a leitura da guarda (`null` se a guarda não carregou).
 */
export function autonomiaDoProjeto(raiz, { interruptor } = {}) {
  const o = lerConfigOrigin(raiz);
  let base = o.cfg;
  if (base === null) {
    try {
      const lido = JSON.parse(readFileSync(join(raiz, 'harness.config.json'), 'utf8'));
      base = lido && typeof lido === 'object' && !Array.isArray(lido) ? lido : {};
    } catch {
      base = {};
    }
  }
  const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  const bool = (v) => v === true;
  const chaves = {
    'entrega.autonomia': bool(obj(base.entrega).autonomia),
    'guarda.autonomia': o.cfg !== null && obj(base.guarda).autonomia === 'orquestrador' ? 'orquestrador' : 'nenhuma',
    'sombra.julga_emendas': bool(obj(base.sombra).julga_emendas),
    'sombra.libera_teto': bool(obj(base.sombra).libera_teto),
  };
  const vals = Object.values(chaves);
  const achada = RESPOSTAS_AUTONOMIA.find(([, , v]) => v.every((x, i) => x === vals[i]));
  const ligado = interruptor !== undefined ? interruptor : lerInterruptor === null ? null : lerInterruptor();
  const pede = chaves['guarda.autonomia'] === 'orquestrador';
  let descompasso = null;
  if (ligado !== null) {
    if (pede && !ligado) descompasso = 'config-sem-maquina';
    else if (!pede && ligado) descompasso = 'maquina-sem-config';
  }
  return { chaves, resposta: achada ? achada[0] : null, rotulo: achada ? achada[1] : null, mista: !achada, interruptor: ligado, descompasso, fonte: o.cfg !== null ? 'origin' : 'local' };
}

// ────────────────────────────────────────────────────────────── nível

/** Perfil de repo sem aplicação (plugin, biblioteca de docs): G3 e teardown não se aplicam. */
const PERFIL_SEM_APP = 'repo-sem-app';
const PERFIL_NA = ['G3-mass-mutation', 'G3-strict-undefined', 'teardown-por-id'];

export function parseDeclaredLevel(agentsMd) {
  const m = /Nível de adoção declarado:\s*`?\s*([0-3])\s*`?/i.exec(agentsMd ?? '');
  return m ? Number(m[1]) : null;
}

export function run(root = process.cwd(), overrides = {}) {
  listasDoGit.clear(); // cada rodada pergunta de novo ao git (a resposta guardada vale só dentro dela)
  const cfgFile = join(root, 'harness.config.json');
  let fileCfg = {};
  let configInvalido = false;
  // A config decide perfil, atestado e checagens: vale o mesmo que o resto da evidência. Ignorada pelo git (ou rastreada e
  // apagada) = ausente, como seria no clone do commit. A camada de guarda a lê por outro caminho (lerGuarda), de propósito.
  const visiveis = arquivosVisiveis(root);
  if (visiveis.includes('harness.config.json') && existsSync(cfgFile)) {
    try {
      const lido = JSON.parse(readFileSync(cfgFile, 'utf8') || '{}');
      if (lido && typeof lido === 'object' && !Array.isArray(lido)) fileCfg = lido;
      else configInvalido = true;
    } catch {
      configInvalido = true; // fail-open declarado: checagens de config ficam FALTA, nunca stack trace
    }
  }
  const { env: ovEnv, pluginRoot: ovRaiz, agora: ovAgora } = overrides;
  const cfg = { ...DEFAULTS, ...fileCfg, ...overrides, configInvalido, avisoOverrides: { env: ovEnv, pluginRoot: ovRaiz, agora: ovAgora } };

  const ix = createIndex(root, cfg, visiveis);
  const attest = loadAttest(ix, cfg);

  // Perfil explícito (casamento exato): repo sem aplicação não tem client de banco nem teardown a proteger.
  // SÓ essas três checagens viram n/a — R3, segredo e atestados seguem valendo (perfil não rebaixa segurança).
  const perfil = cfg.perfil === PERFIL_SEM_APP ? PERFIL_SEM_APP : null;

  const resultados = CHECKS.map((c) => {
    if (perfil === PERFIL_SEM_APP && PERFIL_NA.includes(c.id)) {
      return { ...c, found: true, na: true, evidence: `n/a — perfil ${perfil} (sem aplicação nem banco)` };
    }
    if (c.kind === 'attest') {
      const a = attestOk(attest, c.id);
      if (!a) return { ...c, found: false, evidence: 'sem atestado em .harness/attest.json' };
      if (a.stale)
        return { ...c, found: false, evidence: `atestado vencido (${a.dias} dias, por ${a.por})` };
      return { ...c, found: true, evidence: `atestado por ${a.por} em ${a.em}` };
    }
    const r = c.detect(ix, cfg) ?? { found: false };
    return { ...c, ...r };
  });

  // Nível alcançado = maior N em que TODA checagem obrigatória de nível <= N passou.
  // `level: 'warn'` nunca é igual a 1, 2 ou 3: avisos não entram na conta por construção.
  let alcancado = 0;
  for (const nivel of [1, 2, 3]) {
    const obrigatorias = resultados.filter((r) => r.level === nivel && !r.opcional);
    if (obrigatorias.every((r) => r.found)) alcancado = nivel;
    else break;
  }

  // Git ilegível: nada vale como evidência, mas a DECLARAÇÃO do AGENTS.md vem do disco — ela só pode endurecer o gate
  // (declarado > medido ⇒ rc 1), nunca contar como evidência. Com o git legível, ignorado/apagado segue ausente (R1).
  const gitIlegivel = visiveis.ilegivel === true;
  let agents = ix.has(cfg.agentsFile) ? ix.read(cfg.agentsFile) : null;
  if (agents === null && gitIlegivel) {
    try {
      agents = readFileSync(join(root, cfg.agentsFile), 'utf8');
    } catch {
      agents = null;
    }
  }
  const declarado = parseDeclaredLevel(agents);

  const novasFaltando = resultados
    .filter((r) => NOVAS_1_1_0.includes(r.id) && r.level !== 'warn' && !r.opcional && !r.found)
    .map((r) => r.id);
  // Um aviso por linha de evidência (ex.: 1 por item de `onboarding.naoDetectado`).
  const avisos = resultados.filter((r) => r.level === 'warn' && !r.found).flatMap((r) => String(r.evidence ?? '').split('\n').map((l) => `${r.id}: ${l}`));

  const camada = camadaDe(root, Date.now(), ix.guarda());

  return {
    resultados,
    camada,
    autonomia: autonomiaDoProjeto(root),
    loop: modDoLoop(root),
    painel: painelCarregado(root),
    db: estadoDb(fileCfg, configInvalido),
    aprendizados: aprendizadosNoInstantaneo(root),
    perfil,
    alcancado,
    declarado,
    mentindo: declarado !== null && declarado > alcancado,
    semAgents: agents === null,
    gitIlegivel,
    semDeclaracao: agents !== null && declarado === null,
    novasFaltando,
    avisos,
    configInvalido,
  };
}

// ────────────────────────────────────────────────────────────── saída

function render(out, explain) {
  const linhas = [];
  linhas.push('harness-doctor — evidência de gates neste repositório', '');
  for (const nivel of [1, 2, 3]) {
    const rotulo = { 1: 'segurança', 2: 'processo', 3: 'completo' }[nivel];
    linhas.push(`── Nível ${nivel} — ${rotulo}`);
    for (const r of out.resultados.filter((x) => x.level === nivel)) {
      const marca = r.na ? ' n/a ' : r.found ? '  ok ' : r.opcional ? '  -- ' : ' FALTA';
      const tipo = r.kind === 'attest' ? ' (atestado)' : '';
      linhas.push(`${marca} ${r.rule.padEnd(10)} ${r.label}${tipo}`);
      if (r.evidence) linhas.push(`        ↳ ${r.evidence}`);
      if (r.warn) linhas.push(`        ⚠ ${r.warn}`);
      if (explain && !r.found) linhas.push(`        → ${r.fix}`);
    }
    linhas.push('');
  }
  const avisos = out.resultados.filter((x) => x.level === 'warn');
  if (avisos.length) {
    linhas.push('── Avisos (não contam no nível)');
    for (const r of avisos) {
      linhas.push(`${r.found ? '  ok ' : ' warn'} ${r.rule.padEnd(10)} ${r.label}`);
      if (r.evidence) for (const l of String(r.evidence).split('\n')) linhas.push(`        ↳ ${l}`);
      if (explain && !r.found) linhas.push(`        → ${r.fix}`);
    }
    linhas.push('');
  }
  const c = out.camada;
  const quente = c.heartbeatHa === null ? '' : ` (heartbeat há ${Math.round(c.heartbeatHa)} h)`;
  linhas.push(`Camada de guarda: ${c.estado}${c.estado === 'ativa' ? quente : ''}${c.estado !== 'ativa' && c.heartbeatHa !== null ? ` · último heartbeat local há ${Math.round(c.heartbeatHa)} h` : ''}${c.estado !== 'ativa' && c.diario ? ` · diário com heartbeat há ${Math.round(c.diario.ha)} h (${c.diario.autor})` : ''}${c.fonte ? ` · fonte ${c.fonte}` : ''}${c.divergente ? ' · DIVERGENTE (árvore ≠ origin/HEAD; vale o origin)' : ''}`);
  linhas.push(`Ambientes declarados: ${c.ambientes.length ? c.ambientes.join(', ') : '(nenhum)'}`);
  const au = out.autonomia;
  linhas.push(`Autonomia: ${au.mista ? 'autonomia mista (as chaves não combinam com nenhuma das 3 respostas; nada muda sem a sua escolha)' : au.rotulo}`);
  linhas.push(`  ${Object.entries(au.chaves).map(([k, v]) => `${k}=${v}`).join(' · ')}${au.fonte === 'origin' ? '' : ' (sem origin/HEAD: guarda.autonomia vale nenhuma)'}`);
  linhas.push(`  interruptor desta máquina: ${au.interruptor === null ? 'não lido (guarda não carregou)' : au.interruptor ? 'ligado' : 'desligado'}`);
  if (au.descompasso === 'config-sem-maquina') linhas.push('  DESCOMPASSO: o projeto pede autonomia, mas esta máquina não a liga (falta `{"orquestrador": true}` em ~/.claude/gabarito-autonomia.json): a guarda segue pedindo.');
  if (au.descompasso === 'maquina-sem-config') linhas.push('  DESCOMPASSO: esta máquina liga a autonomia, mas o projeto não a pede (guarda.autonomia != "orquestrador" em origin/HEAD): a guarda segue pedindo.');
  if (out.perfil) linhas.push(`Perfil: ${out.perfil}`);
  linhas.push(out.loop.mod ? `loop: mod ativo (custo.medicao do orquestrador há ${Math.round(out.loop.ha)} h)` : `loop: sem mod (sem pouso automático) · sem gatilho de mensagem do dono · ${CAUSAS_SEM_MOD}`);
  linhas.push(linhaPainel(out.painel));
  linhas.push(out.db.estado === 'declarado' || out.db.estado === 'n/a' ? `db: ${out.db.estado}` : `db: ${out.db.estado} (${out.db.erro})`);
  linhas.push(out.aprendizados === null ? 'aprendizados: não conferidos (dist/ do núcleo não carregou)' : `aprendizados: ${out.aprendizados.n} no instantâneo de ${out.aprendizados.m}`);
  linhas.push('');
  linhas.push(`Nível alcançado: ${out.alcancado}   ·   declarado no AGENTS.md: ${out.declarado ?? '(não declarado)'}`);
  if (out.configInvalido) linhas.push('AVISO: harness.config.json inválido — checagens de config ficam FALTA (fail-open declarado (G9)).');
  if (out.gitIlegivel) linhas.push('AVISO: git ilegível neste ambiente (dono diferente, índice corrompido, git fora do PATH…): nenhum arquivo vale como evidência; o nível declarado vem do disco.');
  if (out.semAgents) linhas.push('AVISO: AGENTS.md não encontrado na raiz.');
  else if (out.semDeclaracao) linhas.push('AVISO: o §0.2 não declara nível. Preencha — é a honestidade do documento sobre si mesmo.');
  if (out.mentindo) {
    linhas.push(
      '',
      `ERRO: o AGENTS.md declara nível ${out.declarado} e os gates sustentam ${out.alcancado}.`,
      'Um nível inflado é exatamente a mentira que o §0.2 existe para pegar.',
      'Conserto: implemente os gates que faltam, OU baixe o nível declarado.',
    );
    if (out.novasFaltando.length) linhas.push('checagens novas da 1.1.0: rode o onboarding ou declare o nível medido');
  }
  return linhas.join('\n');
}


/** Única escrita do doctor. `run()` continua puro; o cartão de sessão lê este arquivo (DOC-2, TTL 24 h). */
function gravarCache(root, out) {
  const f = join(root, '.harness', 'doctor-cache.json');
  mkdirSync(dirname(f), { recursive: true });
  // M5: tmp + rename — leitor concorrente (o cartão de sessão) nunca vê um arquivo pela metade.
  const tmp = `${f}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify({ nivel: out.alcancado, declarado: out.declarado, em: new Date().toISOString() }, null, 2)}\n`);
  renameSync(tmp, f);
}

function main(argv) {
  // 2 s por chamada de git do módulo, só no processo do doctor (nunca no import: o cartão e o `loop.mjs` importam este arquivo e o prazo do módulo é global); o doctor roda dentro do hook de início de sessão do cartão.
  baseDaEntrega?.definirPrazoGit(2000);
  const root = raizSemGitDirHerdado();
  const out = run(root);
  if (argv.includes('--cache')) gravarCache(root, out); // antes do exit: o cartão precisa do cache mesmo quando o repo mente
  // GM-23 REQ-DOC-3 (S10): `--strict` é a única coisa que faz o item `fluxo-cards-validos` mudar o rc; sem ele é aviso, como os outros.
  const estrito = argv.includes('--strict') && out.resultados.some((r) => r.id === 'fluxo-cards-validos' && !r.found);
  const rc = out.mentindo || estrito ? 1 : 0;
  if (argv.includes('--json')) {
    process.stdout.write(
      JSON.stringify(
        { ...out, resultados: out.resultados.map(({ detect, ...r }) => r) },
        null,
        2,
      ),
    );
    process.exit(rc);
  }
  console.log(render(out, argv.includes('--explain')));
  if (estrito && !out.mentindo) console.error('doctor --strict: fluxo-cards-validos tem cards com status ou Epic inválido (veja o aviso acima).');
  process.exit(rc);
}

if (ehEntrypoint(import.meta.url)) main(process.argv.slice(2));
