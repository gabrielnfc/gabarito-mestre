#!/usr/bin/env node
/**
 * REQ-LOOP-4 — gate mecânico de task.
 *
 * Roda antes de todo review: árvore limpa, commits contra a base (0 commits reprova),
 * escopo de arquivos, segredo, hatch, suítes e mutações declaradas. Nada deste repo é
 * fixo: o card vem da branch (`[A-Z]+-[0-9]+`) ou de `--card`; as suítes vêm de `--suite`
 * ou de `gates.suites` no harness.config.json da worktree.
 *
 * PRINCÍPIO: VERDE exige prova positiva. Argumento inválido, config ilegível, suíte sem
 * teste contado, RED sem medição, lista vazia: tudo reprova com a causa. Nada rodou ≠ passou.
 *
 * USO
 *   node gate-task.mjs <worktree> <base> [--card ID] [--red <arq>] [--files <arq>]
 *        [--mut <json>] [--suite <cmd>]… [--suite-sem-contagem <cmd>]…
 *   --red    arquivo com nomes de teste em RED conhecido DESTA task (um por linha; `#` comenta).
 *            Cada nome é medido falhando na base (A4), em worktree detached temporária
 *   --files  arquivo com escopo: `dir/` (barra final) = diretório; sem barra = arquivo exato
 *   --mut    JSON [{nome, arquivo, de, para, teste, cwd?}]; `teste` roda na raiz da worktree
 *   --suite  comando de suíte; só é verde com rc 0 e ao menos 1 teste contado (`tests N`/`pass N`)
 *   --suite-sem-contagem  comando que não é node --test: verde só com rc 0, marcador relatado
 * Sai 0 verde, 1 reprovado (inclui argumento inválido), 2 uso (sem worktree/base), 3 recurso em uso por outro gate (nem verde nem reprovado).
 */
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute, dirname } from 'node:path';
import { performance } from 'node:perf_hooks';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { ehEntrypoint } from '../lib/cli.mjs';
import { normalizarSuites } from '../lib/suites.mjs';
import { abrirCache, fotoDosIgnorados, guardar, procurar } from '../lib/cache-suite.mjs';
import {
  PRAZO_RESTAURO_S, RECURSO_RE, abrirMarca, apontaLimpar, emUsoPor, euMesmo, impressao, normalizarRestaurar, pastaDasMarcas, prepararRecurso, projetoDe, resolverRecurso, retirarMarca, rodarRestauro, trocarMarca,
} from '../lib/restauro.mjs';
import { createHash } from 'node:crypto';

// Padrões nomeados: a mensagem diz o tipo e a coluna, nunca o valor. Na URL com credencial, `"` não
// entra nas classes (o `'` é legal na userinfo e continua acusando; emenda 2 da SEG-1): em JSON minificado (uma URL e um e-mail em campos vizinhos) o `:` e o `@` são de campos diferentes.
const PADROES_SEGREDO = [
  ['token-github', /ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}/],
  ['chave-aws', /\bAKIA[A-Z0-9]{12,}|\bASIA[A-Z0-9]{12,}/],
  ['chave-privada', /-----BEGIN [A-Z ]*PRIVATE/],
  ['chave-sk', /\bsk-[A-Za-z0-9]{16,}/],
  ['token-slack', /xox[bp]-[A-Za-z0-9-]{10,}/],
  ['url-com-credencial', /:\/\/[^/\s:"]+:[^@\s"]+@/],
  ['bearer', /Bearer\s+[A-Za-z0-9._-]{16,}/],
  ['jwt', /eyJ[\w-]{20,}\.eyJ[\w-]{20,}/],
];
const SEGREDO = new RegExp(PADROES_SEGREDO.map(([, r]) => r.source).join('|'));
/** `{ tipo, coluna }` (1-based) do primeiro padrão que casa na linha, ou null. Nunca devolve o trecho. */
const achaSegredo = (linha) => {
  let melhor = null;
  for (const [tipo, r] of PADROES_SEGREDO) {
    const m = r.exec(linha);
    if (m && (!melhor || m.index < melhor.coluna - 1)) melhor = { tipo, coluna: m.index + 1 };
  }
  return melhor;
};
// Literais montados: o gate não pode acusar o próprio código-fonte (hatch e allow).
const HATCH = ['GABARITO', 'ALLOW'].join('_');
const ALLOW_ADD = new RegExp(`permissionDecision["': ]+["']${['al', 'low'].join('')}`);
const FRACAO_ZERO = 0.25; // mutação "morta" em menos que isto do tempo do MESMO comando sem mutação não mediu nada (E19, relativo: aprendizado 136)

// GM-31 T4: a suíte que o gate roda não herda o token da vaga. `dist/vaga.js` ausente não derruba o gate (como `dist/diario.js` abaixo): a cópia local tira as mesmas 2 variáveis.
let semVaga = (env) => { const { GABARITO_VAGA: _a, GABARITO_VAGA_TOKEN: _b, ...resto } = env; return resto; };
try {
  semVaga = (await import(pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'vaga.js')).href)).semVaga ?? semVaga;
} catch { /* sem dist: a cópia local */ }

// Leitor estrito do diário (dist/diario.js). Ausente ⇒ `desviosDaTask` avisa; o resto do gate não depende dele.
let lerEstrito = null;
let recusaCanario = null; // o canário de segredo do diário: o trecho de falha só entra no relato por ele (GM-37 T10)
let erroDiario = 'dist/diario.js ausente; rode node gates/scripts/build.mjs';
try {
  const m = await import(pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'diario.js')).href);
  if (typeof m.lerEstrito === 'function') lerEstrito = m.lerEstrito;
  else erroDiario = 'dist/diario.js sem lerEstrito; rode node gates/scripts/build.mjs';
  if (typeof m.recusaCanario === 'function') recusaCanario = m.recusaCanario;
} catch { /* fica o motivo acima */ }

/**
 * Texto vindo do diário entra no relato por lista de PERMITIDOS (como `limpo` de stop-loop.mjs): letra, marca, número,
 * pontuação, símbolo e espaço comum. Todo o resto (LF, CR, VT, FF, NEL, U+2028/2029, controles C0/C1, NBSP, invisíveis,
 * bidi) vira espaço: nenhuma quebra de linha que um leitor reconheça forja `GATE VERDE`. Tamanho limitado.
 */
const limpoTxt = (v, n = 120) => String(v).replace(/[^\p{L}\p{M}\p{N}\p{P}\p{S} ]+/gu, ' ').slice(0, n);

/**
 * Desvios (evento `desvio`) que a task desta worktree gravou no diário da entrega (GM-11 T13). Entrega e task vêm da branch
 * `wt/<entrega>-<task>`; o diário fica na raiz do checkout PRINCIPAL (`git rev-parse --git-common-dir`), também de dentro da worktree.
 * Fora de worktree de task, ou sem pasta de diário da entrega: `{ desvios: [] }` (silêncio). Diário ilegível ou de cadeia
 * quebrada: `{ aviso }`, nunca lista vazia: ausente ≠ corrompido. Nunca lança.
 */
export function desviosDaTask(worktree) {
  const git = (...a) => execFileSync('git', ['-C', worktree, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  let branch;
  try { branch = git('rev-parse', '--abbrev-ref', 'HEAD'); } catch { return { desvios: [] }; }
  const m = /^wt\/([A-Z]+-\d+)-(.+)$/.exec(branch);
  if (!m) return { desvios: [] };
  const [, entrega, task] = m;
  let dir;
  try {
    dir = join(dirname(resolve(worktree, git('rev-parse', '--git-common-dir'))), '.harness', 'entregas', entrega);
  } catch (e) {
    return { aviso: `desvios não lidos (raiz do checkout principal: ${limpoTxt(String(e.stderr ?? e.message).trim().split('\n')[0])})` };
  }
  try {
    statSync(dir);
  } catch (e) {
    return e?.code === 'ENOENT' ? { desvios: [] } : { aviso: `desvios não lidos (diário da entrega ${entrega}: ${e?.code ?? 'erro'})` };
  }
  if (lerEstrito === null) return { aviso: `desvios não lidos (${erroDiario})` };
  let lido;
  try { lido = lerEstrito(dir); } catch (e) { return { aviso: `desvios não lidos (${limpoTxt(e?.name ?? 'erro', 60)})` }; }
  if (!lido.ok) return { aviso: `desvios não lidos (${limpoTxt(lido.motivo)})` };
  return { desvios: lido.eventos.filter((e) => e?.tipo === 'desvio' && e.dados?.task === task).map((e) => e.dados) };
}

/**
 * Roda `cmd` no bash com pipefail; nunca rejeita: falha ao iniciar ou morte por sinal vira rc -1. Com `{ prazoS }`, o processo e os filhos dele (grupo próprio) morrem
 * ao fim do prazo e o resultado sai com `prazo: true` e rc -1 (só o restauro e a conferência de recurso usam; as suítes seguem sem prazo, como hoje).
 */
export function rodarShell(nome, cmd, cwd, { prazoS, env } = {}) {
  return new Promise((ok) => {
    const t0 = performance.now();
    let out = '';
    let feito = false;
    let relogio = null;
    const fim = (rc, sinal, prazo = false) => { if (!feito) { feito = true; clearTimeout(relogio); ok({ nome, rc, sinal, out, ms: performance.now() - t0, ...(prazo ? { prazo: true } : {}) }); } };
    // GM-31 T4: o gate pode rodar dentro de uma vaga; a suíte não herda o token (o CLI dos testes recusaria tudo)
    const p = spawn('bash', ['-o', 'pipefail', '-c', cmd], { cwd, env: semVaga(env ?? process.env), stdio: ['ignore', 'pipe', 'pipe'], detached: prazoS !== undefined });
    if (prazoS !== undefined) {
      relogio = setTimeout(() => {
        try { process.kill(-p.pid, 'SIGKILL'); } catch { try { p.kill('SIGKILL'); } catch { /* já saiu */ } }
        fim(-1, 'SIGKILL', true);
      }, prazoS * 1000);
    }
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('error', (e) => { out += `erro ao iniciar: ${e.message}`; fim(-1); });
    p.on('close', (rc, sinal) => fim(rc ?? -1, sinal));
  });
}

/**
 * Nomes de teste que falharam + total de falhas declarado (soma dos `fail N` do node/TAP ou dos
 * resumos `Tests` do vitest/jest; null se não há resumo; `node` = leu contagem node/TAP). Com a seção "failing tests" do node, só ela dá os nomes: a suíte pai também
 * sai com ✖ mas não conta em `fail`.
 */
export function falhas(out) {
  const linhas = out.split('\n');
  const sec = linhas.findIndex((l) => /^\s*✖ failing tests:/.test(l));
  const nomes = new Set();
  for (const l of sec >= 0 ? linhas.slice(sec + 1) : linhas) {
    const m = /^\s*(?:✖|not ok \d+ - )\s*(.+?)(?:\s+\(\d|$)/.exec(l) ?? /^\s*(?:FALHA|falhou)[: ]+(.+)$/.exec(l);
    if (m && !/^(failing tests|tests|suites)/i.test(m[1])) nomes.add(m[1].trim());
  }
  const c = contagem(out);
  return { nomes: [...nomes], declaradas: c.fail, node: c.node };
}

/**
 * GM-37 T10: a leitura para EXIBIR (os trechos da mensagem e a contagem da linha do resumo). Só alimenta `detalheDaFalha`; o veredito e o rc saem de
 * `falhas`, `contagem` e `somar`, que seguem como na 2.9.0. Aqui a seção é só `✖ failing tests:` na coluna 0 e linha inteira, um nome que começa por
 * "tests" ou "suites" é um nome como outro, e o resumo do node só vale na coluna 0 (a mensagem indentada de um teste pode conter o mesmo texto).
 */
export function falhasParaExibir(out) {
  const linhas = out.split('\n');
  const sec = linhas.findIndex((l) => /^✖ failing tests:\s*$/.test(l));
  let declaradas = 0;
  for (const m of out.matchAll(/^(?:ℹ|#) fail (\d+)/gm)) declaradas += Number(m[1]);
  return { declaradas, trechos: trechosDeFalha(linhas, sec) };
}

/** O título da seção do node (`✖ failing tests:`) não é nome de teste; um teste cujo nome COMEÇA por "tests" ou "suites" é um nome como outro qualquer. */
const CABECALHO_SECAO = /^failing tests:?$/i;
const NOME_FALHA = /^\s*(?:✖|not ok \d+ - )\s*(.+?)(?:\s+\(\d|$)/;
/**
 * O todo que cai no spec leva `# <motivo>` DEPOIS da duração, no fim da linha: `⚠` no Node 24 (não é lido como falha) e `✖` no 22. O texto não separa
 * com certeza esse todo de uma falha cancelada cujo nome imita isso (`✖ cota (3ms) # x`), então no `✖` ele é DUVIDOSO: aparece depois das falhas certas,
 * marcado, e só ocupa vaga do teto que sobrar. Sem duração (`✖ caso # 2`) é falha certa. Um `# TODO` antes da duração é parte do nome.
 */
const TODO_NO_FIM = /\(\d[\d.]*ms\) # (?!.*\(\d[\d.]*ms\)).*$/;
const nomeReal = (l) => { const m = NOME_FALHA.exec(l); return m && !CABECALHO_SECAO.test(m[1]) ? m[1].trim() : null; };
const ULTIMAS_ANTES = 40;
const SO_TEST_FAILED = /^\s*(?:error: )?'test failed'$/;

/**
 * Arquivo que quebra ao carregar (import que falha, process.exit): o node só diz `'test failed'` no trecho e imprime a causa ANTES da
 * linha do arquivo na árvore. `fim` é o índice dessa linha; sobem até 40 linhas, até a linha anterior da árvore (`para` diz onde parar).
 * `tira` tira o prefixo de cada linha (`# ` no TAP, onde o stderr vira comentário).
 */
function saidaAntes(linhas, fim, para, tira = (l) => l) {
  const r = [];
  for (let j = fim - 1; j >= 0 && r.length < ULTIMAS_ANTES && para(linhas[j]) === false; j--) r.unshift(tira(linhas[j]));
  while (r.length && r[0].trim() === '') r.shift();
  return r;
}

/**
 * GM-37 T10 (REQ-GAT-6): o trecho de cada falha, na ordem da saída: `{ nome, local, linhas }`, onde `linhas` traz a mensagem da asserção.
 * Com a seção "failing tests" do node (spec): um trecho por `test at <arquivo:linha>` (o `✖ nome` da linha seguinte é o nome). Dois `node --test`
 * no mesmo comando dão duas seções: a árvore da 2ª corrida (`✔`, `▶`, `ℹ` ou texto solto na coluna 0) fecha o trecho aberto, e um `✖ nome` sem
 * linha de corpo depois não vira trecho; só um `test at` abre trecho com local. Sem a seção, TAP: cada `not ok N - nome` com o bloco YAML (`---` ... `...`) logo abaixo, a posição vem de
 * `location:`; a suíte pai (`failureType: 'subtestsFailed'`) e o `not ok N - nome # TODO` (que o node não conta em `fail`) não são falha e não viram trecho. Falha sem corpo não vira trecho. Se o corpo é só
 * `'test failed'`, o trecho leva a saída que o arquivo imprimiu antes de cair. Nome repetido em arquivos diferentes dá um trecho para cada.
 */
function trechosDeFalha(linhas, sec) {
  const trechos = [];
  const aparar = (a) => { while (a.length && a[a.length - 1].trim() === '') a.pop(); return a; };
  if (sec >= 0) {
    let atual = null;
    const fecha = () => {
      if (atual?.nome && aparar(atual.linhas).length) {
        if (atual.linhas.length === 1 && SO_TEST_FAILED.test(atual.linhas[0])) {
          const i = linhas.findIndex((x, j) => j < sec && x.startsWith(`✖ ${atual.nome} (`));
          if (i >= 0) atual.linhas.unshift(...saidaAntes(linhas, i, (x) => /^(?:✔|✖|▶|ℹ|﹣) /.test(x)));
        }
        trechos.push(atual);
      }
      atual = null;
    };
    for (const l of linhas.slice(sec + 1)) {
      const loc = /^test at (.+)$/.exec(l);
      if (loc) { fecha(); atual = { nome: null, local: loc[1].trim(), linhas: [] }; }
      else if (/^\S/.test(l) && !/^✖ /.test(l) && atual?.nome) fecha();
      else {
        const nome = /^✖ /.test(l) ? nomeReal(l) : null;
        if (nome !== null) {
          if (atual?.nome) fecha();
          atual ??= { nome: null, local: null, linhas: [] };
          atual.nome = nome;
          if (TODO_NO_FIM.test(l)) atual.duvidoso = true;
        } else if (atual?.nome) atual.linhas.push(l);
      }
    }
    fecha();
    return trechos;
  }
  for (let i = 0; i < linhas.length; i++) {
    const m = /^(\s*)not ok \d+ - /.exec(linhas[i]);
    const nome = m && !TODO_NO_FIM.test(linhas[i]) ? nomeReal(linhas[i]) : null;
    if (nome === null || / # TODO\b/.test(linhas[i]) || linhas[i + 1] !== `${m[1]}  ---`) continue;
    const fim = linhas.findIndex((l, j) => j > i + 1 && l === `${m[1]}  ...`);
    if (fim < 0) continue;
    const corpo = linhas.slice(i + 2, fim).map((l) => l.slice(m[1].length + 2));
    i = fim;
    if (corpo.includes("failureType: 'subtestsFailed'")) continue;
    const loc = corpo.map((l) => /^location: '(.*)'$/.exec(l)).find(Boolean);
    const util = aparar(corpo.filter((l) => !/^(?:duration_ms|type|location): /.test(l)));
    if (!util.length) continue;
    if (corpo.some((l) => SO_TEST_FAILED.test(l))) {
      const sub = linhas.lastIndexOf(`${m[1]}# Subtest: ${nome}`, fim);
      if (sub >= 0) util.unshift(...saidaAntes(linhas, sub, (x) => !x.startsWith(`${m[1]}# `) || x.startsWith(`${m[1]}# Subtest: `), (x) => x.slice(m[1].length + 2)));
    }
    trechos.push({ nome, local: loc ? loc[1] : null, linhas: util });
  }
  return trechos;
}

const TETO_FALHAS = 8; const TETO_LINHAS = 30; const TETO_BYTES = 2048; const ULTIMAS_LINHAS = 40; const TETO_LINHA = 300; const TETO_NOME = 200;
const MARGEM = '  | ';
const OMITIDA = '[linha com possível segredo omitida]';
const margem = (s) => (MARGEM + s).trimEnd();
/** As duas regras da chave privada PEM, as mesmas da etapa de deploy (scripts/entrega.mjs); um teste confere a igualdade do texto. */
const PEM_BEGIN = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY[A-Z0-9 ]*-----/;
const PEM_END = /-----END [A-Z0-9 ]*PRIVATE KEY[A-Z0-9 ]*-----/;
/**
 * O bloco PEM inteiro sai trocado por `OMITIDA`, decidido sobre a saída COMPLETA (antes de qualquer corte ou recuo): do BEGIN ao END; BEGIN sem END vai até o fim;
 * END sem BEGIN, do começo até ele. Assim um corte que perca o BEGIN não libera o corpo da chave.
 */
export function semPem(txt) {
  let s = String(txt); let r = '';
  for (;;) {
    const b = PEM_BEGIN.exec(s); const e0 = PEM_END.exec(s);
    if (e0 && (!b || e0.index < b.index)) { r += OMITIDA; s = s.slice(e0.index + e0[0].length); continue; }
    if (!b) return r + s;
    const ini = b.index + b[0].length;
    const e = PEM_END.exec(s.slice(ini));
    r += s.slice(0, b.index) + OMITIDA;
    if (!e) return r;
    s = s.slice(ini + e.index + e[0].length);
  }
}
const bytesDe = (linhas) => linhas.reduce((t, l) => t + Buffer.byteLength(l) + 1, 0);
/** A linha da FALHA (nomes e as 6 últimas linhas) também passa pelo canário e só se chama com ele carregado (sem ele a linha não leva nenhuma linha da saída): o que o trecho esconde não pode sair por aqui. */
const semSegredo = (l) => (recusaCanario(l) === null && !PEM_END.test(l) ? l : OMITIDA);
const pontos = (s) => { let n = 0; for (const _ of s) n++; return n; };
/** Limpeza do relato (limpoTxt: controles, quebras e invisíveis viram espaço, sem limite aqui); a linha que o canário do diário acusa sai trocada por `OMITIDA` (o canário lê a linha toda, antes de qualquer corte). */
const linhaLimpa = (v) => { const t = limpoTxt(v, Infinity).trimEnd(); return recusaCanario(t) === null ? t : OMITIDA; };
/** Corte por ponto de código (nunca no meio de um caractere): o que passa de `n` sai e a linha diz de quanto (`... [cortada: mais N caractere(s)]`). */
const cortarLinha = (t, n) => (pontos(t) <= n ? t : `${[...t.slice(0, n * 2)].slice(0, n).join('')}... [cortada: mais ${pontos(t) - n} caractere(s)]`);

/**
 * Cabe em 30 linhas e 2 KB (cabeçalho, margem e quebra contam). Passando, corta por linha inteira e a última linha diz quantas ficaram de fora;
 * se sobra espaço, a primeira linha que não coube entra pela metade, com o marcador de quanto foi cortado. `corpo` são as linhas brutas da mensagem.
 */
function caber(cab, corpo) {
  const total = 1 + corpo.length;
  const cheias = [cab, ...corpo.slice(0, TETO_LINHAS).map((l) => margem(linhaLimpa(l)))];
  if (total <= TETO_LINHAS && bytesDe(cheias) <= TETO_BYTES) return cheias;
  const aviso = (n) => `${MARGEM}... cortado: mais ${n} linha(s)`;
  let k = Math.min(TETO_LINHAS - 1, total - 1);
  while (k > 1 && bytesDe([...cheias.slice(0, k), aviso(total - k)]) > TETO_BYTES) k--;
  const base = cheias.slice(0, k);
  const resto = total - k;
  const depois = resto > 1 ? [aviso(resto - 1)] : [];
  const texto = cheias[k].slice(MARGEM.length);
  if (k + 1 + depois.length <= TETO_LINHAS) {
    const n = pontos(texto);
    const cabeca = [...texto.slice(0, TETO_BYTES * 2)];
    for (let h = cabeca.length; h >= 1; h--) {
      const parte = `${MARGEM}${cabeca.slice(0, h).join('')}... [cortada: mais ${n - h} caractere(s)]`;
      if (bytesDe([...base, parte, ...depois]) <= TETO_BYTES) return [...base, parte, ...depois];
    }
  }
  return [...base, aviso(resto)];
}

/**
 * GM-37 T10 (REQ-GAT-6): as linhas que o relato leva logo abaixo da linha FALHA de uma suíte: até 8 falhas (as que não estão em `red`; se todas
 * estão, todas), cada uma com cabeçalho (nome e arquivo:linha) e a mensagem, até 30 linhas e 2 KB, e uma linha com quantas ficaram de fora.
 * Sem trecho nenhum (a saída morreu sem resumo, runner sem seção de falhas): as últimas 40 linhas da saída (saída vazia não dá linha nenhuma).
 * Se o resumo declara mais falhas do que há trechos, uma linha final diz só os dois números (declaradas e com mensagem), sem afirmar a causa: o node conta no
 * resumo o teste pai que tem subteste (`t.test` dentro do teste; `describe` não conta) e o spec parte o nome que tem quebra de linha, e as duas coisas podem vir juntas.
 * Toda linha passa pela limpeza e pelo canário de segredo do diário; sem o canário carregado, nenhuma linha da saída entra e o relato diz por quê.
 */
export function detalheDaFalha(out, red = new Set()) {
  if (recusaCanario === null) return ['  detalhe da falha omitido: o canário de segredo não carregou (dist/diario.js ausente, ilegível ou sem recusaCanario; rode node gates/scripts/build.mjs)'];
  out = semPem(out);
  const { trechos: todos, declaradas } = falhasParaExibir(out);
  const novos = todos.filter((t) => !red.has(t.nome));
  const base = novos.length ? novos : todos;
  const mostrar = [...base.filter((t) => !t.duvidoso), ...base.filter((t) => t.duvidoso)];
  if (!mostrar.length) {
    const fim = String(out).trimEnd();
    return fim === '' ? [] : fim.split('\n').slice(-ULTIMAS_LINHAS).map((l) => margem(cortarLinha(linhaLimpa(l), TETO_LINHA)));
  }
  const r = [];
  for (const [i, t] of mostrar.slice(0, TETO_FALHAS).entries()) {
    const nomeCheio = limpoTxt(t.nome, Infinity).trimEnd();
    const localCheio = t.local ? limpoTxt(t.local, Infinity) : '';
    const nome = cortarLinha(nomeCheio, TETO_NOME);
    const local = t.local ? ` (${cortarLinha(localCheio, TETO_NOME)})` : '';
    const cab = `  falha ${i + 1} de ${mostrar.length}: ${recusaCanario(`${nomeCheio} ${localCheio}`) === null ? `${nome}${local}` : OMITIDA}${t.duvidoso ? ' (pode ser todo)' : ''}`;
    r.push(...caber(cab, t.linhas));
  }
  if (mostrar.length > TETO_FALHAS) r.push(`  mais ${mostrar.length - TETO_FALHAS} falha(s) não mostrada(s) (teto de ${TETO_FALHAS})`);
  if (declaradas > todos.length) r.push(`  o resumo do runner conta ${declaradas} falha(s); ${todos.length} com mensagem acima (teste pai com subteste também conta no resumo)`);
  return r;
}

/** Soma de `ℹ|# <chave> N` nas linhas (node --test, spec ou TAP); null se nenhuma linha. */
function somar(out, chave) {
  let t = null;
  for (const m of out.matchAll(new RegExp(`^\\s*(?:ℹ|#) ${chave} (\\d+)`, 'gm'))) t = (t ?? 0) + Number(m[1]);
  return t;
}

const soma = (a, b) => (a === null && b === null ? null : (a ?? 0) + (b ?? 0));

/** GM-32 T13 (REQ-GAT-2, S5): prefixo de monorepo do pnpm (`v/a test: `) e do turbo (`pkg:test: `); só script que começa por `test` (`Tests:` do jest não é prefixo). */
const PREFIXO = /^\s*(?:[^\s:]+ test[\w:.-]*|[^\s:]+:test[\w:.-]*): /;
/** Cabeçalho que a ferramenta imprime logo antes do `Tests` do resumo: `Test Files` (vitest) ou `Test Suites:` (jest). */
const CABECALHO_RESUMO = /^\s*Test (?:Files|Suites:?)\s+\d/;
const LINHA_TESTS = /^\s*Tests:?\s+\d+ (?:failed|passed|skipped|todo)\b.*$/;
const PW_CABECALHO = /^\s*Running \d+ tests? using \d+ workers?\s*$/;
const PW_RESUMO = /^\s*(\d+) (passed|failed|flaky|skipped)(?: \([^)]*\))?\s*$/;

/** As linhas separadas por fluxo: cada prefixo de monorepo é um fluxo, sem o prefixo; o que não tem prefixo é um só. Linhas de pacotes diferentes se entrelaçam em `--stream`. */
function porFluxo(out) {
  const fluxos = new Map();
  for (const l of out.split('\n')) {
    const m = PREFIXO.exec(l);
    const k = m ? m[0].trim() : '';
    if (!fluxos.has(k)) fluxos.set(k, []);
    fluxos.get(k).push(m ? l.slice(m[0].length) : l);
  }
  return [...fluxos.values()];
}

/** Contagem de um fluxo: node/TAP (`ℹ|# tests|pass|fail N`), vitest/jest (resumo `Tests`) e Playwright (`N passed|failed|flaky|skipped` depois de `Running N tests using`). */
function contarFluxo(linhas) {
  const out = linhas.join('\n');
  const nodeTests = somar(out, 'tests'); const nodePass = somar(out, 'pass'); const nodeFail = somar(out, 'fail');
  const node = nodeTests !== null || nodePass !== null || nodeFail !== null;
  // vitest/jest: com contagem node/TAP, uma linha `Tests ...` solta é texto de fixture; só vale a que vem logo depois do `Test Files`/`Test Suites:` da própria ferramenta
  let total = null; let passou = null; let falhou = null;
  linhas.forEach((l, i) => {
    if (!LINHA_TESTS.test(l)) return;
    const anterior = linhas.slice(0, i).reverse().find((x) => x.trim() !== '');
    if (node && !(anterior !== undefined && CABECALHO_RESUMO.test(anterior))) return;
    const t = /\((\d+)\)\s*$/.exec(l) ?? /(\d+) total\s*$/.exec(l);
    total = (total ?? 0) + (t ? Number(t[1]) : 0);
    passou = (passou ?? 0) + Number(/(\d+) passed\b/.exec(l)?.[1] ?? 0);
    falhou = (falhou ?? 0) + Number(/(\d+) failed\b/.exec(l)?.[1] ?? 0);
  });
  // Playwright: só depois do cabeçalho `Running N tests using N workers`; "N passed" solto é texto
  let pw = null;
  const iRun = linhas.findIndex((l) => PW_CABECALHO.test(l));
  for (const l of iRun >= 0 ? linhas.slice(iRun + 1) : []) {
    const m = PW_RESUMO.exec(l);
    if (!m) continue;
    pw ??= { passed: 0, failed: 0, flaky: 0, skipped: 0 };
    pw[m[2]] += Number(m[1]);
  }
  return {
    tests: soma(soma(nodeTests, total), pw && pw.passed + pw.failed + pw.flaky + pw.skipped),
    pass: soma(soma(nodePass, passou), pw && pw.passed + pw.flaky),
    fail: soma(soma(nodeFail, falhou), pw && pw.failed),
    node,
  };
}

/**
 * Contagem da saída de uma suíte, sem cores ANSI: `{tests, pass, fail, node}` (null = sem resumo; `node` = leu node/TAP).
 * Lê `ℹ|# tests|pass|fail N` (node), o resumo `Tests` do vitest (`N failed | N passed | N skipped (N)`) e do jest (`N failed, N passed, N total`),
 * cada parte opcional e em qualquer ordem, e o do Playwright (`N passed`, `N failed`, `N flaky`, `N skipped`; flaky conta como passou). Tira o prefixo de
 * monorepo, lê cada fluxo (pacote) sozinho e SOMA as cadeias mistas. Pulados e todo não são prova. Reporters sem resumo (json, junit, tap, github-actions do vitest) seguem sem contar.
 */
export function contagem(saida) {
  const out = saida.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
  const r = { tests: null, pass: null, fail: null, node: false };
  for (const linhas of porFluxo(out)) {
    const c = contarFluxo(linhas);
    r.tests = soma(r.tests, c.tests); r.pass = soma(r.pass, c.pass); r.fail = soma(r.fail, c.fail);
    r.node ||= c.node;
  }
  return r;
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Só a ausência do arquivo vale como config vazia; ilegível ou de forma errada vira `erro`. */
function lerConfig(wt) {
  const f = join(wt, 'harness.config.json');
  if (!existsSync(f)) return { cfg: {} };
  try {
    const cfg = JSON.parse(readFileSync(f, 'utf8'));
    if (cfg === null || typeof cfg !== 'object' || Array.isArray(cfg)) return { cfg: {}, erro: 'a raiz não é um objeto' };
    return { cfg };
  } catch (e) {
    return { cfg: {}, erro: e.message };
  }
}

const eMod = (x) => /mod-test\.sh/.test(x.cmd);

/** Paralelas juntas; depois cada `serial` sozinha, na ordem declarada; por fim a do mod. Devolve os resultados na ordem declarada (a mesma regra no passo 5 e na A4). */
async function rodarEmOrdem(suites, exec) {
  const rs = new Array(suites.length);
  const paralela = (x) => !x.serial && !eMod(x);
  await Promise.all(suites.map(async (x, i) => { if (paralela(x)) rs[i] = await exec(x); }));
  for (const [i, x] of suites.entries()) if (x.serial && !eMod(x)) rs[i] = await exec(x);
  for (const [i, x] of suites.entries()) if (eMod(x)) rs[i] = await exec(x);
  return rs;
}

export { normalizarSuites };

/**
 * A ÚNICA função que aplica uma mutação (o gate e `mutar`, T15). `basal` é `{ rc, ms }` do MESMO teste sem mutação; sem ele, ou com rc != 0, ms que não seja número >= 0,
 * a mutação NÃO é aplicada (`basal_vermelho`) e o arquivo nem é lido. Quatro resultados: `basal_vermelho`, `viva` (rc 0), `nao_provada` (rc != 0 em menos de 25 % do tempo do
 * basal, ou `minMs`) e `morta` (o resto, a única que conta como prova).
 * `restaurar` = `{ recurso, comando, conferir?, cwd?, prazoS? }`: no `finally`, regrava o arquivo (bytes originais) e SÓ DEPOIS roda o restauro e a conferência. Falha ao regravar
 * não roda o comando (bytes diferentes). O restauro volta em `restauro: { feito, ok, motivo? }`, nunca como quinto resultado; teste que lança sobe o erro com `.restauro`.
 */
export async function aplicarMutacao({ wt, m, basal, restaurar, rodar = rodarShell, minMs }) {
  if (basal === null || typeof basal !== 'object' || basal.rc !== 0 || !(typeof basal.ms === 'number' && basal.ms >= 0)) return { resultado: 'basal_vermelho' };
  const cwd = m.cwd ? resolve(wt, m.cwd) : wt;
  const alvo = resolve(wt, m.arquivo);
  const rel = relative(resolve(wt), alvo);
  if (rel.startsWith('..') || isAbsolute(rel)) throw new Error(`mutação ${m.nome}: arquivo fora da worktree`);
  const bytes = readFileSync(alvo);
  const orig = bytes.toString('utf8');
  const n = m.de ? orig.split(m.de).length - 1 : 0;
  if (n !== 1 || m.de === m.para) throw new Error(`mutação ${m.nome}: o trecho "de" precisa aparecer 1 vez e "para" precisa alterar o código`);
  const restauro = { feito: false, ok: true };
  const desfazer = async () => {
    try {
      writeFileSync(alvo, bytes);
    } catch {
      Object.assign(restauro, { ok: false, motivo: 'o arquivo original não foi regravado; o restauro não rodou com bytes diferentes' });
      return;
    }
    if (!restaurar) return;
    restauro.feito = true;
    const r = await rodarRestauro({ recurso: restaurar.recurso, comando: restaurar.comando, conferir: restaurar.conferir, cwd: restaurar.cwd ?? wt, rodar, prazoS: restaurar.prazoS });
    Object.assign(restauro, r);
  };
  let r;
  try {
    writeFileSync(alvo, orig.replace(m.de, () => m.para));
    r = await rodar(m.nome, m.teste, cwd);
  } catch (e) {
    try { e.restauro = restauro; } catch { /* erro congelado */ }
    throw e;
  } finally {
    await desfazer();
  }
  const piso = minMs ?? FRACAO_ZERO * basal.ms;
  const resultado = r.rc === 0 ? 'viva' : r.ms < piso ? 'nao_provada' : 'morta';
  return { resultado, rc: r.rc, ms: r.ms, restauro };
}

/**
 * opts: { wt, base, card?, red?: string[], files?: string[], mutacoes?: [],
 *         suites?: (string|{nome,cmd,cwd?,semContagem?,serial?,recursos?})[], proibidos?: string[] (regex), rodar?: fn,
 *         linhaPrincipal?: string (ref cujos commits saem do padrão, do escopo e da varredura; só task com merge), recursos?: string[] (da task), env?: ambiente que dá a pasta de estado das marcas, prazoRestauroS?: number }
 * GM-27 T11: recurso em uso por gate vivo LANÇA `recurso_em_uso` (nem VERDE nem REPROVADO: a task segue aprovada).
 * Devolve { reprova, alertas, relato, suites, testes, mutacoes, semContagem } (os quatro últimos
 * contam o que rodou e provou: VERDE sem nenhum é impossível).
 */
export async function avaliar(opts) {
  const { wt, base } = opts;
  const rodar = opts.rodar ?? rodarShell;
  const relato = [];
  let reprova = 0;
  let alertas = 0;
  let nSuites = 0;
  let nTestes = 0;
  let nSemContagem = 0;
  let nMortas = 0;
  const falhar = (m) => { reprova++; relato.push(`FALHA  ${m}`); };
  const ok = (m) => relato.push(`ok     ${m}`);
  const alerta = (m) => { alertas++; relato.push(`ALERTA ${m}`); };
  const aviso = (m) => relato.push(`AVISO  ${m}`);
  const resultado = () => ({ reprova, alertas, relato, suites: nSuites, testes: nTestes, mutacoes: nMortas, semContagem: nSemContagem });
  const git = (...a) => execFileSync('git', ['-C', wt, '-c', 'core.quotePath=off', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024 });

  try {
    git('rev-parse', '--verify', '--quiet', `${base}^{commit}`);
  } catch {
    falhar(`base inexistente: "${base}" não resolve para um commit em ${wt}`);
    return resultado();
  }

  const { cfg, erro: erroCfg } = lerConfig(wt);
  if (erroCfg) falhar(`harness.config.json ilegível: ${erroCfg}`);
  const red = new Set(opts.red ?? []);
  let proibidosRaw = opts.proibidos ?? cfg.gates?.proibidos ?? [];
  if (!Array.isArray(proibidosRaw)) { falhar('gates.proibidos deve ser uma lista de regex'); proibidosRaw = []; }
  const proibidos = [];
  for (const r of proibidosRaw) {
    try { proibidos.push(new RegExp(r)); } catch { falhar(`regex proibida inválida: ${JSON.stringify(r)}`); }
  }

  // Card: --card ou a branch. Sem card o padrão de commit não tem como ser conferido.
  let card = opts.card;
  if (!card) {
    let branch = '';
    try { branch = git('rev-parse', '--abbrev-ref', 'HEAD').trim(); } catch { /* sem branch */ }
    card = /[A-Z]+-[0-9]+/.exec(branch)?.[0];
  }
  if (!card) {
    falhar('sem card: a branch não tem [A-Z]+-[0-9]+ e --card não foi dado; commits não podem ser conferidos');
    return resultado();
  }

  // 1. Árvore limpa, uma regra só nas três fases (início, depois das suítes, depois das mutações): rastreado alterado ou
  // não rastreado novo reprova; ignorado (`!!`) nunca reprova e é relatado. A forma é fixa e igual à de `loop.mjs`
  // (STATUS_SUJEIRA): a config local do git (status.showUntrackedFiles=no, status.branch=true) não esconde arquivo novo nem
  // inventa linha. Ignorado não reprova porque execução que falha gera artefato próprio (`test-results/` só existe quando o
  // teste falha) e porque node_modules da worktree é legítimo (`loop.mjs integrar` o relata e remove). Única exceção:
  // `.tmp-gabarito/`, o TMPDIR que o loop dá à worktree (ignora a si mesmo; o `fechar` o confere e remove).
  const status = () => git('status', '--porcelain', '--untracked-files=normal', '--ignored', '--ignore-submodules=none').split('\n').filter((l) => l !== '' && l !== '!! .tmp-gabarito/');
  const limpo = (linhas) => linhas.filter((l) => !l.startsWith('!! '));
  const lista = (linhas) => linhas.slice(0, 10).join(', ') + (linhas.length > 10 ? `, … (+${linhas.length - 10})` : '');
  const inicial = status();
  const sujo = limpo(inicial).join('\n').trim();
  const ignorados = inicial.filter((l) => l.startsWith('!! '));
  sujo ? falhar(`árvore suja: ${sujo.split('\n').length} arquivo(s)`) : ok('árvore limpa');
  if (ignorados.length) aviso(`${ignorados.length} ignorado(s) na worktree: ${ignorados.map((l) => l.slice(3)).join(', ')}`);

  // 2. Conventional Commits com o card
  // GM-32 T14 (REQ-GAT-3): numa task com merge, o que a linha principal alcança sai do padrão de commit, do escopo e da varredura de segredo (o merge em si é conferido pelo CLI com `merge-tree`).
  // `--cherry-pick --right-only` tira também a CÓPIA que o `rebase --rebase-merges` faz de um commit da linha (mesmo patch, outro sha): o rebase de um merge não preserva o commit da main.
  const faixa = opts.linhaPrincipal === undefined ? [`${base}..HEAD`] : ['--cherry-pick', '--right-only', `${opts.linhaPrincipal}...HEAD`, `^${base}`];
  const commits = git('log', '--format=%s', ...faixa).trim().split('\n').filter(Boolean);
  const c = esc(card);
  const padrao = new RegExp(`^(feat|fix|enabler|debt|spike|task|perf|refactor)\\(${c}\\): |^(docs|test|chore|ci|build)(\\(${c}\\))?: `);
  const ruins = commits.filter((s) => !padrao.test(s));
  if (!commits.length) falhar('0 commits contra a base: base errada, checagens de diff seriam vazias');
  ruins.length ? falhar(`commit fora do padrão: ${ruins.join(' | ')}`) : commits.length && ok(`${commits.length} commit(s) no padrão`);

  // 3. Escopo: `dir/` é prefixo; sem barra final é arquivo exato. --no-renames: os dois lados contam.
  const arquivos = [...new Set((opts.linhaPrincipal === undefined
    ? git('diff', '--name-only', '--no-renames', `${base}..HEAD`)
    : git('log', '--no-merges', '--name-only', '--no-renames', '--format=', ...faixa)).trim().split('\n').filter(Boolean))];
  if (opts.files === undefined) {
    aviso('escopo não verificado: sem --files');
  } else if (!Array.isArray(opts.files) || !opts.files.length || opts.files.some((p) => typeof p !== 'string' || !p.trim())) {
    falhar('escopo vazio ou malformado: lista de --files sem entradas válidas (escopo "nada" não é escopo "tudo")');
  } else {
    const dentro = (a) => opts.files.some((p) => (p.endsWith('/') ? a.startsWith(p) : a === p));
    const fora = arquivos.filter((a) => !dentro(a));
    fora.length ? falhar(`fora do escopo: ${fora.join(', ')}`) : ok(`${arquivos.length} arquivo(s) dentro do escopo`);
  }
  const proib = arquivos.filter((a) => proibidos.some((r) => r.test(a)));
  proib.length ? falhar(`arquivo proibido no diff: ${proib.join(', ')}`) : ok('sem arquivo proibido');

  // 4. Segredo (por arquivo: teste só lista, produto reprova), hatch e allow
  const doTeste = (f) => /(^|\/)test(s)?\//.test(f) || /\.test\.[mc]?[jt]s$/.test(f);
  const adicionadas = [];
  let atual = '';
  for (const l of (opts.linhaPrincipal === undefined ? git('diff', '-U0', `${base}..HEAD`) : git('log', '-p', '-U0', '--no-merges', '--no-renames', '--format=', ...faixa)).split('\n')) {
    if (l.startsWith('+++ ')) atual = l.slice(4).replace(/^b\//, '');
    else if (l.startsWith('+')) adicionadas.push({ f: atual, l: l.slice(1) });
  }
  const seg = adicionadas.filter((a) => SEGREDO.test(a.l));
  const segProduto = seg.filter((a) => !doTeste(a.f));
  if (segProduto.length) falhar(`possível segredo: ${segProduto.length} linha(s) em ${[...new Set(segProduto.map((a) => a.f))].join(', ')} (${segProduto.slice(0, 5).map((a) => { const h = achaSegredo(a.l); return `${a.f}: ${h.tipo}, coluna ${h.coluna}`; }).join('; ')})`);
  else ok(seg.length ? `segredo: ${seg.length} linha(s) só em arquivo de teste, revisor confere` : 'sem segredo no diff');
  const contaHatch = (ref) => {
    try {
      return git('grep', '-c', HATCH, ref, '--', '.', ':(exclude)*/test/*', ':(exclude)*.test.*')
        .trim().split('\n').filter(Boolean).reduce((n, l) => n + Number(l.split(':').pop()), 0);
    } catch {
      return 0; // git grep sai 1 sem ocorrência
    }
  };
  const hatchAntes = contaHatch(base);
  const hatchDepois = contaHatch('HEAD');
  hatchDepois > hatchAntes ? falhar(`${HATCH} aumentou: ${hatchAntes} -> ${hatchDepois}`) : ok(`hatch não aumentou (${hatchAntes} -> ${hatchDepois})`);
  adicionadas.some((a) => ALLOW_ADD.test(a.l)) ? falhar('allow adicionado') : ok('sem allow adicionado');

  // 4b. Desvios que a task registrou (GM-11 T13): só relato, nunca reprova. Não ler ≠ não haver: vira aviso.
  const dv = desviosDaTask(wt);
  if (dv.aviso) relato.push(`aviso: ${dv.aviso}`);
  for (const d of dv.desvios ?? []) {
    const arqs = Array.isArray(d.arquivos) ? d.arquivos.map((a) => limpoTxt(a, 200)).join(', ') : '';
    relato.push(`desvio: ${[limpoTxt(d.req, 60), arqs].filter(Boolean).join(' ')} (${limpoTxt(d.causa, 20)})`);
  }

  // 5. Suítes: as paralelas juntas, depois as serial, depois a do mod. Verde = rc 0 + teste contado (ou marcador declarado); nada menos.
  const { suites, erros: errosSuites } = normalizarSuites(opts.suites ?? cfg.gates?.suites ?? [], red.size > 0);
  errosSuites.forEach((e) => falhar(e));
  if (!suites.length && !errosSuites.length) falhar('nenhuma suíte declarada (--suite, --suite-sem-contagem ou gates.suites): nada foi executado');

  // 4c. GM-27 T11 (REQ-GAT-1): recurso restaurado. A config torta reprova com o motivo; recurso declarado pela task ou pela suíte tem a marca conferida ANTES da 1ª suíte
  // (marca de gate morto: restaura antes de medir; de gate vivo: `recurso_em_uso`, o `avaliar` lança); o citado só na mutação é conferido antes do basal dela.
  const env = opts.env ?? process.env;
  const prazoS = opts.prazoRestauroS ?? PRAZO_RESTAURO_S;
  const { entradas: restaurarCfg, erros: errosRestaurar } = normalizarRestaurar(cfg.gates?.restaurar);
  errosRestaurar.forEach((e) => falhar(e));
  if (opts.recursos !== undefined && (!Array.isArray(opts.recursos) || opts.recursos.some((r) => typeof r !== 'string' || !RECURSO_RE.test(r)))) falhar(`recursos da task deve ser uma lista de nomes na forma ${RECURSO_RE}`);
  let ctxRec;
  const contextoDoRecurso = () => {
    if (ctxRec) return ctxRec;
    const pj = projetoDe(wt);
    if (pj.erro) return (ctxRec = { erro: `${pj.erro}: ${pj.motivo}` });
    const pd = pastaDasMarcas(env);
    if (pd.erro) return (ctxRec = { erro: pd.erro });
    const eu = euMesmo();
    if (eu === null) return (ctxRec = { erro: 'não consegui ler o início deste processo para gravar a marca' });
    return (ctxRec = { projeto: pj.projeto, dir: pd.dir, eu });
  };
  const preparados = new Set();
  const prepararMarca = async (recurso) => {
    const k = recurso.toLowerCase();
    if (preparados.has(k)) return true;
    const c = contextoDoRecurso();
    if (c.erro) { falhar(`recurso ${recurso}: ${c.erro}`); return false; }
    const p = await prepararRecurso({ recurso, ...c, raizAtual: resolve(wt), rodar, prazoS });
    if (!p.ok) { falhar(`recurso ${recurso}: ${p.motivo}`); return false; }
    if (p.restaurado) ok(`recurso ${recurso} estava sujo e foi restaurado antes de medir`);
    preparados.add(k);
    return true;
  };
  const declarados = [...new Set([...(Array.isArray(opts.recursos) ? opts.recursos : []), ...suites.flatMap((x) => x.recursos ?? [])].filter((r) => typeof r === 'string' && RECURSO_RE.test(r)))];
  for (const r of declarados) {
    if (!(await prepararMarca(r))) return resultado();
  }
  // GM-15 T34 (emenda 7 r.7, review r1 MAJOR-2): a suíte do mod (`mod-test.sh`, 37 s isolada e >= 120 s ao lado dos gates, medido) roda DEPOIS das demais, nunca junto: a disputa de CPU
  // era o que estourava o teto. GM-21 T5 (REQ-SUI-1): `serial: true` (e o `teste_afetado` do plano) roda sozinha depois das paralelas, na ordem declarada, antes da do mod.
  // As outras seguem em paralelo entre si; o resultado volta na ordem declarada. A medição A4 usa a mesma função.
  // GM-32 T13 (REQ-GAT-2): só a suíte que declara `recursos: []` (e numa task sem recurso) pode ser reaproveitada; a saída guardada de uma execução verde é recontada abaixo, não o veredito
  const taskSemRecurso = opts.recursos === undefined || (Array.isArray(opts.recursos) && opts.recursos.length === 0);
  const guardavel = (x) => taskSemRecurso && Array.isArray(x.recursos) && x.recursos.length === 0;
  const cache = suites.some(guardavel) ? abrirCache({ wt, env }) : null;
  const guardadas = new Map();
  for (const x of cache ? suites.filter(guardavel) : []) {
    const e = procurar(cache, { cmd: x.cmd, cwd: x.cwd, recursos: [] });
    if (e) guardadas.set(x, e);
  }
  const rs = await rodarEmOrdem(suites, async (x) => {
    const e = guardadas.get(x);
    return e ? { nome: x.nome, rc: 0, out: e.out, ms: e.ms, guardada: true } : rodar(x.nome, x.cmd, x.cwd ? resolve(wt, x.cwd) : wt, { env });
  });
  for (const [i, s] of rs.entries()) {
    const seg = (s.ms / 1000).toFixed(1);
    const { nomes, declaradas, node } = falhas(s.out);
    const c = contagem(s.out);
    if (s.guardada) aviso(`${s.nome}: saída guardada de uma execução verde com a mesma árvore, o mesmo comando e o mesmo ambiente; não rodou de novo`);
    const novas = nomes.filter((n) => !red.has(n));
    const anormal = s.rc < 0 || s.rc > 128 || Boolean(s.sinal);
    if (s.rc === 0) {
      const n = c.pass ?? c.tests;
      if (declaradas > 0) { falhar(`${s.nome} rc=0 mas a saída declara fail ${declaradas} (${seg}s)`); relato.push(...detalheDaFalha(s.out, red)); }
      else if (suites[i].semContagem) {
        ok(`${s.nome} verde sem contagem de testes, marcador declarado (${seg}s)`);
        nSuites++; nSemContagem++;
      } else if (!n) falhar(`${s.nome} rc=0 sem prova: nenhum teste contado na saída (precisa de "tests N"/"pass N" com N>=1, ou --suite-sem-contagem). Reporter json, junit, tap e github-actions não trazem resumo: use um que traga (vitest: default, verbose, dot ou agent; Playwright: list, line, dot ou github; node: spec) (${seg}s)`);
      else { ok(`${s.nome} verde: ${n} teste(s) (${seg}s)`); nSuites++; nTestes += n; }
    } else if (!anormal && s.rc === 1 && !suites[i].semContagem && node && declaradas > 0 && nomes.length === declaradas && !novas.length) {
      ok(`${s.nome} só RED conhecido: ${nomes.length} (${seg}s)`);
      nSuites++; nTestes += c.tests ?? 0;
    } else {
      const motivo = anormal ? ' [rc anormal ou morte por sinal: nunca é RED]'
        : declaradas === null ? ' [saída sem resumo de falhas]'
          : !node && declaradas > 0 ? ` [fail ${declaradas} declarado pelo resumo; RED conhecido só vale para node/TAP]`
          : declaradas !== nomes.length ? ` [${declaradas} falha(s) declarada(s), ${nomes.length} nome(s) reconhecido(s)]` : '';
      const saida = recusaCanario === null ? '' : `: ${novas.slice(0, 8).map(semSegredo).join(' | ') || semPem(s.out).split('\n').slice(-6).map(semSegredo).join(' / ')}`;
      falhar(`${s.nome} rc=${s.rc} (${seg}s)${saida}${motivo}`);
      relato.push(...detalheDaFalha(s.out, red));
    }
  }

  // 5a. A suíte não pode deixar rastreado alterado nem não rastreado novo (o `fechar` recusaria depois com worktree_suja).
  const posSuites = status();
  const mudouSuites = limpo(posSuites).filter((l) => !limpo(inicial).includes(l));
  if (mudouSuites.length) falhar(`suíte alterou a árvore: ${lista(mudouSuites)}`);
  if (cache && !mudouSuites.length) {
    // guarda a que rodou verde: rc 0, sem morte por sinal nem prazo; o que a suíte escreveu em ignorados fica na entrada, fora da chave
    let depois = null;
    try { depois = fotoDosIgnorados(wt); } catch { /* sem foto, nada é guardado */ }
    for (const [i, s] of rs.entries()) {
      if (depois && guardavel(suites[i]) && !s.guardada && s.rc === 0 && !s.sinal && !s.prazo) guardar(cache, { cmd: suites[i].cmd, cwd: suites[i].cwd, recursos: [], out: s.out, ms: s.ms }, depois);
    }
  }

  // 5b. A4: nome em --red só vale se falha na base (medido em worktree detached temporária)
  if (red.size && suites.length) await medirBase({ red, suites, base, git, rodar, ok, falhar, alerta });

  // 6. Mutações declaradas, em série na mesma árvore. `aplicarMutacao` regrava o arquivo e roda o restauro no `finally`; o recurso tem marca até a repetição final verde
  const mutacoes = opts.mutacoes ?? [];
  if (opts.mutacoes !== undefined && (!Array.isArray(opts.mutacoes) || !opts.mutacoes.length)) {
    falhar('mutações deve ser uma lista não vazia de objetos {nome, arquivo, de, para, teste}');
  } else if (mutacoes.length) {
    const basal = new Map();
    const sessoes = new Map();
    for (const m of mutacoes) {
      const bem = m && typeof m === 'object' && ['nome', 'arquivo', 'de', 'para', 'teste'].every((k) => typeof m[k] === 'string')
        && m.nome && m.arquivo && m.de && m.teste.trim();
      if (!bem) {
        const falta = m && typeof m === 'object' ? ['nome', 'arquivo', 'de', 'para', 'teste'].filter((k) => typeof m[k] !== 'string' || (k !== 'para' && !m[k])) : ['objeto'];
        falhar(`mutação ${m?.nome ?? '?'}: campo(s) ausente(s) ou não texto: ${falta.map((k) => `"${k}"`).join(', ')}`);
        continue;
      }
      const cwd = m.cwd ? resolve(wt, m.cwd) : wt;
      const chave = `${cwd}\0${m.teste}`;
      const alvo = resolve(wt, m.arquivo);
      const rel = relative(resolve(wt), alvo);
      // nome do recurso: o da mutação ou o da entrada de gates.restaurar que casa com o arquivo; sem nenhum dos dois e com `restaurar`, reprova ANTES de mutar
      const rr = errosRestaurar.length ? { erro: 'gates.restaurar está torta (veja a falha acima); nenhuma mutação roda sem o restauro' }
        : resolverRecurso({ m, entradas: restaurarCfg, arquivo: rel });
      if (rr.erro) { falhar(`mutação ${m.nome}: ${rr.erro}`); continue; }
      if (rr.recurso && !(await prepararMarca(rr.recurso))) continue;
      if (!basal.has(chave)) {
        const r0 = await rodar(`${m.nome} sem mutação`, m.teste, cwd);
        basal.set(chave, { rc: r0.rc, ms: r0.ms });
        if (r0.rc !== 0) falhar(`teste da mutação ${m.nome} já falha sem mutação: morte seria falsa`);
      }
      if (basal.get(chave).rc !== 0) continue;
      if (rel.startsWith('..') || isAbsolute(rel)) { falhar(`mutação ${m.nome}: arquivo fora da worktree (${m.arquivo})`); continue; }
      if (!existsSync(alvo)) { falhar(`mutação ${m.nome}: arquivo não existe (${m.arquivo})`); continue; }
      const origBytes = readFileSync(alvo);
      const orig = origBytes.toString('utf8');
      const n = m.de ? orig.split(m.de).length - 1 : 0;
      if (n === 0) { falhar(`mutação ${m.nome}: trecho não encontrado`); continue; }
      if (n > 1) { falhar(`mutação ${m.nome}: trecho "de" aparece ${n} vezes em ${m.arquivo}; use um trecho único`); continue; }
      if (m.de === m.para) { falhar(`mutação ${m.nome}: "para" não altera o código`); continue; }
      let sessao;
      if (rr.recurso) {
        const k = rr.recurso.toLowerCase();
        sessao = sessoes.get(k);
        if (sessao?.sujo) { aviso(`mutação ${m.nome} não rodou: o recurso ${rr.recurso} ficou sujo numa mutação anterior deste gate`); continue; }
        const c = contextoDoRecurso();
        const dados = { comando: rr.comando, ...(rr.conferir === undefined ? {} : { conferir: rr.conferir }), arquivo: rel, raiz: resolve(wt), sha256: createHash('sha256').update(origBytes).digest('hex') };
        if (!sessao) {
          const a = await abrirMarca({ recurso: rr.recurso, ...c, raizAtual: resolve(wt), rodar, prazoS, dados });
          if (!a.ok) { falhar(`mutação ${m.nome}: ${a.motivo}`); continue; }
          sessao = { recurso: rr.recurso, arq: a.arq, impressao: a.impressao, dados, pares: new Map(), sujo: false };
          sessoes.set(k, sessao);
        } else if (sessao.dados.arquivo !== rel) {
          // outro arquivo do mesmo recurso: a marca passa a descrever o que vai ser mutado agora
          const nova = { projeto: c.projeto, recurso: sessao.recurso, ...dados, pid: c.eu.pid, inicio: c.eu.inicio, em: Date.now() };
          if (!trocarMarca(sessao.arq, sessao.impressao, nova)) { falhar(`mutação ${m.nome}: a marca do recurso ${rr.recurso} foi trocada por outro gate; nada foi mutado`); continue; }
          sessao.impressao = impressao(sessao.arq);
          sessao.dados = dados;
        }
        sessao.pares.set(chave, { nome: m.nome, teste: m.teste, cwd });
      }
      const a = await aplicarMutacao({
        wt, m, basal: basal.get(chave), rodar, minMs: opts.minMs,
        restaurar: rr.recurso ? { recurso: rr.recurso, comando: rr.comando, conferir: rr.conferir, prazoS } : undefined,
      });
      if (a.resultado === 'basal_vermelho') { falhar(`mutação ${m.nome}: o teste sem mutação não tem medida válida (rc e tempo); nada foi mutado`); continue; }
      if (sessao && !a.restauro.ok) {
        sessao.sujo = true;
        falhar(`mutação ${m.nome}: o restauro do recurso ${rr.recurso} falhou (${a.restauro.motivo}); recurso sujo, marca mantida; ${apontaLimpar(rr.recurso)}`);
      }
      const seg = (a.ms / 1000).toFixed(2);
      if (a.resultado === 'viva') falhar(`mutação ${m.nome} VIVA (${seg}s)`);
      else if (a.resultado === 'nao_provada') alerta(`mutação ${m.nome} falhou em ${seg}s (tempo ~zero): o teste provavelmente não rodou; morte não provada`);
      else { ok(`mutação ${m.nome} morta (${seg}s)`); nMortas++; }
    }
    // O recurso sai da marca só depois da repetição final verde, por par de teste e recurso; restauro que falhou deixa a marca
    for (const sessao of sessoes.values()) {
      if (sessao.sujo) continue;
      let verde = true;
      for (const par of sessao.pares.values()) {
        const r = await rodar(`${par.nome} repetição final`, par.teste, par.cwd);
        if (r.rc !== 0) { verde = false; falhar(`recurso ${sessao.recurso}: a repetição final do teste da mutação ${par.nome} falhou depois do restauro; recurso sujo, marca mantida; ${apontaLimpar(sessao.recurso)}`); }
      }
      if (!verde) continue;
      let tirou = false;
      try { tirou = retirarMarca(sessao.arq, sessao.impressao); } catch { falhar(`recurso ${sessao.recurso}: restaurado, mas a marca não saiu (a pasta de estado recusou); ${apontaLimpar(sessao.recurso)}`); continue; }
      // só `true` é "tirou": `{ pid }` (a retirada está com outro gate vivo) é objeto e contaria como verdadeiro
      if (tirou === true) ok(`recurso ${sessao.recurso} restaurado e conferido`);
      else if (tirou === false) aviso(`recurso ${sessao.recurso} restaurado; a marca foi trocada por outro gate e fica`);
      else aviso(`recurso ${sessao.recurso} restaurado; a retirada da marca ${emUsoPor(tirou.pid, sessao.recurso)}${tirou.pid > 0 ? ' e a marca fica' : ''}`);
    }
    limpo(status()).join('\n') !== limpo(posSuites).join('\n') ? falhar('mutação deixou árvore alterada') : ok('árvore restaurada após mutações');
  }

  // Ignorado novo (gerado pela suíte ou pelas mutações) é relatado, nunca reprova.
  const novosIgnorados = status().filter((l) => l.startsWith('!! ') && !inicial.includes(l));
  if (novosIgnorados.length) aviso(`${novosIgnorados.length} ignorado(s) gerado(s) no gate: ${lista(novosIgnorados.map((l) => l.slice(3)))}`);

  // Relato limpo sem nenhuma suíte provada não existe (cinto sobre os suspensórios acima).
  if (!reprova && !nSuites) falhar('nada foi executado: nenhuma suíte provada');
  return resultado();
}

/**
 * A4: mede, numa worktree detached temporária da base e com as mesmas suítes, quais testes falham;
 * todo nome de `red` precisa estar entre eles. Remove a worktree sem --force; se não sair, relata.
 */
async function medirBase({ red, suites, base, git, rodar, ok, falhar, alerta }) {
  const dir = mkdtempSync(join(tmpdir(), 'gate-base-'));
  let criada = false;
  try {
    try {
      git('worktree', 'add', '--detach', dir, base);
      criada = true;
    } catch (e) {
      falhar(`A4: não consegui criar a worktree da base ${base}: ${String(e.stderr ?? e.message).trim().split('\n')[0]}`);
      alerta(`diretório temporário vazio restante: ${dir}`);
      return;
    }
    const rs = await rodarEmOrdem(suites, (s) => rodar(`${s.nome} @base`, s.cmd, s.cwd ? resolve(dir, s.cwd) : dir));
    const naBase = new Set(rs.flatMap((r) => falhas(r.out).nomes));
    for (const n of red) {
      naBase.has(n) ? ok(`RED "${n}" medido na base (A4)`) : falhar(`RED "${n}" não falha na base ${base} (A4): alegação de falha pré-existente sem medição`);
    }
  } finally {
    if (criada) {
      try {
        git('worktree', 'remove', dir);
      } catch (e) {
        alerta(`worktree temporária restante: ${dir} (git worktree remove, sem --force, recusou: ${String(e.stderr ?? e.message).trim().split('\n')[0]})`);
      }
    }
  }
}

const FLAGS = ['--card', '--red', '--files', '--mut', '--suite', '--suite-sem-contagem'];
const UNICAS = ['--card', '--red', '--files', '--mut'];

/** Lê uma lista de arquivo (`#` comenta). Devolve { lista } ou { erro }. */
function lerLista(flag, f) {
  let txt;
  try { txt = readFileSync(f, 'utf8'); } catch (e) { return { erro: `${flag}: não consegui ler ${f} (${e.code ?? e.message})` }; }
  const lista = txt.split('\n').map((s) => s.trim()).filter((s) => s && !s.startsWith('#'));
  return lista.length ? { lista } : { erro: `${flag}: ${f} sem entradas (vazio ou só comentários)` };
}

/** Argumentos estritos: flag desconhecida, sem valor, repetida ou arquivo ruim vira erro com a causa. */
export function lerArgs(argv) {
  const erros = [];
  const v = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!FLAGS.includes(a)) { erros.push(`argumento desconhecido: ${a}`); continue; }
    const val = argv[i + 1];
    if (val === undefined || val.startsWith('--')) { erros.push(`${a} sem valor`); continue; }
    (v[a] ??= []).push(val);
    i++;
  }
  for (const f of UNICAS) if (v[f]?.length > 1) erros.push(`${f} repetido`);
  const opts = { card: v['--card']?.[0] };
  for (const [flag, campo] of [['--red', 'red'], ['--files', 'files']]) {
    if (!v[flag]) continue;
    const r = lerLista(flag, v[flag][0]);
    r.erro ? erros.push(r.erro) : (opts[campo] = r.lista);
  }
  if (v['--mut']) {
    try {
      const m = JSON.parse(readFileSync(v['--mut'][0], 'utf8'));
      if (!Array.isArray(m) || !m.length) erros.push('--mut: o JSON deve ser uma lista não vazia de mutações');
      else opts.mutacoes = m;
    } catch (e) {
      erros.push(e instanceof SyntaxError ? `--mut: JSON inválido em ${v['--mut'][0]} (${e.message})` : `--mut: não consegui ler ${v['--mut'][0]} (${e.code ?? e.message})`);
    }
  }
  const suites = [
    ...(v['--suite'] ?? []).map((cmd) => ({ cmd })),
    ...(v['--suite-sem-contagem'] ?? []).map((cmd) => ({ cmd, semContagem: true })),
  ];
  if (suites.length) opts.suites = suites.map((s, i) => ({ nome: `suite-${i + 1}`, ...s }));
  return { opts, erros };
}

async function main(argv) {
  const [wt, base, ...resto] = argv;
  if (!wt || !base || wt.startsWith('--') || base.startsWith('--')) {
    process.stderr.write('uso: gate-task.mjs <worktree> <base> [--card ID] [--red arq] [--files arq] [--mut json] [--suite cmd]… [--suite-sem-contagem cmd]…\n');
    process.exit(2);
  }
  const t0 = Date.now();
  const { opts, erros } = lerArgs(resto);
  let r;
  if (erros.length) {
    r = { reprova: erros.length, alertas: 0, relato: erros.map((e) => `FALHA  argumento: ${e}`) };
  } else {
    try {
      r = await avaliar({ wt, base, ...opts });
    } catch (e) {
      if (e?.codigo !== 'recurso_em_uso') throw e;
      console.log(`GATE RECURSO_EM_USO: ${e.message}`);
      process.exit(3);
    }
  }
  const contagem = r.reprova ? '' : ` (${r.suites} suítes, ${r.testes} testes, ${r.mutacoes} mutações)${r.semContagem ? ` com ${r.semContagem} suíte(s) sem contagem` : ''}`;
  console.log(r.relato.join('\n'));
  console.log(`\nGATE ${r.reprova ? `REPROVADO (${r.reprova})` : `VERDE${contagem}`}${r.alertas ? ` com ${r.alertas} alerta(s)` : ''} em ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  process.exit(r.reprova ? 1 : 0);
}

if (ehEntrypoint(import.meta.url)) main(process.argv.slice(2));
