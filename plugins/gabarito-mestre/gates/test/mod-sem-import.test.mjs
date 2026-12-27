// GM-36 T3 (REQ-MIU-1, #165): nenhum arquivo que o mod carrega traz `import(`, nem em comentário nem em texto.
// Medido no Claude Code 2.1.358 em 2026-12-26 (.claude-tmp/gm36/reload/resultado.md): o texto, em qualquer arquivo do fecho de imports do mod, faz o módulo ser recriado em todo reload,
// a trava (variável do módulo) volta a nulo e o mod pede o reload de novo. Os scripts que o mod manda ao `node -e` escrevem o texto como `import\x28`: o node lê o mesmo script.
// Mutação (test/mutacoes/gm36-t3.json): T3e `import(` de volta no comentário de `mod/chat.mjs`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gravarSinalLoop, SCRIPT_ORIGEM, SCRIPT_REGRA_BASE_ALTA } from '../../mod/gabarito.mjs';

const PLUGIN = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ENTRADA = join(PLUGIN, 'mod', 'gabarito.mjs');

// `import ... from './x'`, `export ... from './x'` e `import './x'`, em várias linhas; só os relativos entram no fecho
const IMPORTA = /(?:^|[\s;}])(?:import|export)\b[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]|(?:^|[\s;}])import\s*['"]([^'"]+)['"]/g;
// `import` e o parêntese, com ou sem espaço, ou com um comentário de bloco no meio
const DINAMICO = /import\s*(?:\/\*[\s\S]*?\*\/\s*)*\(/g;

/** O fecho dos imports estáticos de `entrada` (caminhos absolutos, ordenados). Import relativo que não existe derruba o teste. */
function fecho(entrada) {
  const vistos = new Set();
  const fila = [entrada];
  while (fila.length > 0) {
    const f = fila.pop();
    if (vistos.has(f)) continue;
    assert.ok(existsSync(f), `import relativo que não existe: ${f}`);
    vistos.add(f);
    for (const m of readFileSync(f, 'utf8').matchAll(IMPORTA)) {
      const alvo = m[1] ?? m[2];
      if (alvo.startsWith('.')) fila.push(resolve(dirname(f), alvo));
    }
  }
  return [...vistos].sort();
}

/** `arquivo:linha` de cada ocorrência do texto proibido. */
function achados(arquivos, base) {
  const fora = [];
  for (const f of arquivos) {
    const t = readFileSync(f, 'utf8');
    for (const m of t.matchAll(DINAMICO)) fora.push(`${relative(base, f)}:${t.slice(0, m.index).split('\n').length}`);
  }
  return fora;
}

test('mod-sem-import: do fecho de imports estáticos de mod/gabarito.mjs, 0 arquivos têm `import` seguido de parêntese, em código, texto ou comentário (acusa arquivo e linha)', () => {
  const arquivos = fecho(ENTRADA);
  assert.ok(arquivos.length >= 28, `o fecho tem ${arquivos.length} arquivos (28 na 2.8.4, mais o núcleo da recarga)`);
  for (const esperado of ['mod/gabarito.mjs', 'mod/chat.mjs', 'mod/painel.mjs', 'gates/dist/recarga.js']) {
    assert.ok(arquivos.includes(join(PLUGIN, esperado)), `${esperado} está no fecho`);
  }
  assert.deepEqual(achados(arquivos, PLUGIN), [], 'arquivo:linha de cada ocorrência');
});

test('mod-sem-import (a prova acusa): cópia do fecho com o texto num comentário, numa string, com espaço e com comentário de bloco no meio derruba, com arquivo e linha', () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'gm36-t3-')));
  try {
    const copia = join(base, 'plugin');
    for (const f of fecho(ENTRADA)) {
      const alvo = join(copia, relative(PLUGIN, f));
      mkdirSync(dirname(alvo), { recursive: true });
      cpSync(f, alvo);
    }
    const arqs = () => fecho(join(copia, 'mod', 'gabarito.mjs'));
    assert.deepEqual(achados(arqs(), copia), [], 'a cópia limpa passa');
    const chat = join(copia, 'mod', 'chat.mjs');
    const original = readFileSync(chat, 'utf8');
    const casos = [
      ['comentário', '// sem import() aqui\n'], ['string', "const x = 'import(url)';\n"], ['com espaço', 'const y = import (u);\n'], ['comentário de bloco no meio', 'const z = import /* x */ (u);\n'],
    ];
    for (const [nome, linha] of casos) {
      writeFileSync(chat, original + linha);
      const total = original.split('\n').length; // a linha nova é a seguinte à última linha do original
      assert.deepEqual(achados(arqs(), copia), [`mod/chat.mjs:${total}`], nome);
    }
    // o texto num arquivo do fecho que não é do mod (o núcleo em gates/dist) também derruba
    writeFileSync(chat, original);
    const recarga = join(copia, 'gates', 'dist', 'recarga.js');
    writeFileSync(recarga, `${readFileSync(recarga, 'utf8')}\n/* import() */\n`);
    assert.equal(achados(arqs(), copia).length, 1);
    assert.match(achados(arqs(), copia)[0], /^gates\/dist\/recarga\.js:\d+$/);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('mod-sem-import (a escrita do texto): a forma `import\\x28` é a que o código usa, e o node a lê como a chamada', () => {
  for (const arq of ['gabarito.mjs']) {
    const t = readFileSync(join(PLUGIN, 'mod', arq), 'utf8');
    assert.ok((t.match(/import\\x28/g) ?? []).length >= 3, 'os 3 scripts de node escrevem import\\x28');
  }
  assert.equal(`import\x28url)`, 'import(url)');
});

// ---- mod-scripts-iguais: os 3 scripts trocados, rodados pelo node real, dão a mesma saída da base ----

const rodar = (script, entrada, cwd) => spawnSync(process.execPath, ['-e', script], { input: JSON.stringify(entrada), cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } });

function oficina() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'gm36-t3-scripts-')));
  const fixture = join(base, 'alvo.mjs');
  writeFileSync(fixture, `export const acaoDoContexto = (acao, ctx, semTeto) => ({ eco: acao.tipo, teto: semTeto(), ctx });
export const lerConfigOrigin = (raiz) => ({ fonte: 'origin/HEAD', cfg: { sombra: { libera_teto: true, outra: 1 }, contexto: { max_tokens: 5 }, resto: 1 }, raiz });
export const temOnboarding = (raiz) => raiz.length > 0;
`);
  return { base, url: pathToFileURL(fixture).href };
}

test('mod-scripts-iguais (regra da base alta): o script, com o texto trocado, ainda importa o módulo e devolve a saída de antes', () => {
  assert.ok(SCRIPT_REGRA_BASE_ALTA.includes('import(url)'), 'o node recebe a chamada de sempre');
  const { base, url } = oficina();
  try {
    const r = rodar(SCRIPT_REGRA_BASE_ALTA, { url, acao: { tipo: 'integrar' }, semTeto: { tipo: 'x' }, ctx: { baseAlta: 1 } }, base);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, `${JSON.stringify({ ok: true, acao: { eco: 'integrar', teto: { tipo: 'x' }, ctx: { baseAlta: 1 } } })}\n`);
    const falha = rodar(SCRIPT_REGRA_BASE_ALTA, { url: `${url}.nao-existe`, acao: { tipo: 'x' }, semTeto: {}, ctx: {} }, base);
    assert.equal(falha.status, 1, 'módulo que não carrega ⇒ rc 1, como antes');
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('mod-scripts-iguais (origem): o script, com o texto trocado, devolve a origem como antes', () => {
  assert.ok(SCRIPT_ORIGEM.includes('import(url)'));
  const { base, url } = oficina();
  try {
    const r = rodar(SCRIPT_ORIGEM, { url, raiz: '/x' }, base);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, JSON.stringify({ ok: true, origin: { fonte: 'origin/HEAD', cfg: { sombra: { libera_teto: true }, contexto: { max_tokens: 5 } } } }));
    assert.equal(rodar(SCRIPT_ORIGEM, { url: `${url}.nao-existe`, raiz: '/x' }, base).status, 1);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('mod-scripts-iguais (sinal do loop): o script gravador, com o texto trocado, grava o sinal na raiz principal e sai 0', () => {
  const { base, url } = oficina();
  try {
    const repo = join(base, 'repo');
    mkdirSync(repo);
    assert.equal(spawnSync('git', ['init', '-q'], { cwd: repo }).status, 0);
    const q = gravarSinalLoop({ pluginRoot: PLUGIN, estado: 'armado', intervalo: 1, dinamico: 0, sessao: 'sess-1', emMs: Date.UTC(2026, 11, 26) });
    assert.ok(q !== null && q.argv[2].includes('import(url)'));
    const entrada = { ...JSON.parse(q.stdin), url };
    const r = rodar(q.argv[2], entrada, repo);
    assert.equal(r.status, 0, r.stderr);
    const gravado = JSON.parse(readFileSync(join(repo, '.harness', entrada.arquivo), 'utf8'));
    assert.deepEqual(gravado, { estado: 'armado', intervalo: 1, dinamico: 0, sessao: 'sess-1', em: '2026-12-26T00:00:00.000Z' });
    assert.equal(rodar(q.argv[2], { ...entrada, url: `${url}.nao-existe` }, repo).status, 1);
  } finally { rmSync(base, { recursive: true, force: true }); }
});
