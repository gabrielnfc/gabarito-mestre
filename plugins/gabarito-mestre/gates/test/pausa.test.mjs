/**
 * `scripts/pausa.mjs` (GM-10, REQ-POU-2): CLI só de leitura que diz ao comando `/gabarito pausar|retomar` o estado da pausa
 * e o `alvo` onde gravar, com as MESMAS funções da guarda (`dist/guarda.js`). Medido: `CLAUDE_PROJECT_DIR` não chega ao Bash,
 * então o CLI parte do cwd; a guarda real é a prova de que os dois concordam.
 *
 * MUTAÇÕES PRESCRITAS (task-12-r2-mut.json):
 *  M7  CLI usa `process.cwd()` em vez da raiz do repo ⇒ `pausa-mesma-raiz` falha
 *  M8  `alvo` = raiz do cwd em vez do principal ⇒ `pausa-mesma-raiz` falha (worktree)
 *  M9  CLI ignora `ilegivel` ⇒ `pausa-ilegivel` falha
 *  M10 sem raiz, rc 0 ⇒ `pausa-fora-de-repo` falha
 *  M11 `existentes` só com `alvo` ⇒ `pausa-so-na-worktree` falha
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { git, rodar } from './_adaptador-helpers.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'pausa.mjs');

/** Roda o CLI como o Bash da sessão o roda: sem `CLAUDE_PROJECT_DIR`. */
function cli(cwd) {
  const env = { ...process.env };
  delete env.CLAUDE_PROJECT_DIR;
  const r = spawnSync(process.execPath, [CLI], { cwd, env, encoding: 'utf8' });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* sem JSON */ }
  return { rc: r.status, json, stdout: r.stdout, stderr: r.stderr };
}

/** Repo (com ou sem espaço no caminho) + worktree de task + subdiretórios. */
function cenario({ espaco }) {
  const pai = realpathSync(mkdtempSync(join(tmpdir(), 'gm-pausa-')));
  const repo = join(pai, espaco ? 'meu repo' : 'repo');
  mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'README.md'), 'x\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'inicio');
  const wt = join(pai, espaco ? 'minha wt' : 'wt');
  git(repo, 'worktree', 'add', '-q', '-b', 'wt/GM-9-1', wt);
  for (const raiz of [repo, wt]) mkdirSync(join(raiz, 'sub', 'dir'), { recursive: true });
  return { pai, repo, wt };
}
const pausar = (raiz) => {
  mkdirSync(join(raiz, '.harness'), { recursive: true });
  writeFileSync(join(raiz, '.harness', 'PAUSAR'), 'pausado\n');
};
const arvore = (raiz) => readdirSync(raiz, { recursive: true }).sort().join('\n');

describe('pausa.mjs', () => {
  for (const espaco of [false, true]) {
    test(`pausa-mesma-raiz: alvo é o principal e o CLI concorda com a guarda real, de qualquer cwd (espaço no caminho: ${espaco})`, () => {
      const { repo, wt } = cenario({ espaco });
      for (const cwd of [repo, join(repo, 'sub', 'dir'), wt, join(wt, 'sub', 'dir')]) {
        const antes = cli(cwd);
        assert.equal(antes.rc, 0, `${cwd}: ${antes.stderr}`);
        assert.deepEqual(antes.json, { pausado: false, ilegivel: false, alvo: repo, existentes: [] }, cwd);
      }
      pausar(repo);
      for (const cwd of [repo, join(repo, 'sub', 'dir'), wt, join(wt, 'sub', 'dir')]) {
        const depois = cli(cwd);
        assert.equal(depois.json.pausado, true, cwd);
        assert.equal(depois.json.alvo, repo, cwd);
        assert.deepEqual(depois.json.existentes, [repo], cwd);
        const guarda = rodar(repo, 'Agent', { description: 'x', prompt: 'y' }, { cwd });
        assert.equal(guarda.decisao, 'deny', `a guarda nega em ${cwd}: o CLI não pode dizer outra coisa`);
      }
    });
  }

  test('pausa-so-na-worktree: arquivo só na worktree, cwd nela: existentes lista a worktree e alvo continua o principal', () => {
    const { repo, wt } = cenario({ espaco: false });
    pausar(wt);
    const r = cli(wt);
    assert.equal(r.json.pausado, true);
    assert.equal(r.json.alvo, repo);
    assert.deepEqual(r.json.existentes, [wt]);
  });

  test('pausa-ilegivel: ponteiro da worktree ilegível ⇒ pausado, ilegivel, sem alvo (nunca libera)', () => {
    const { wt } = cenario({ espaco: false });
    chmodSync(join(wt, '.git'), 0o000);
    try {
      const r = cli(wt);
      assert.equal(r.rc, 0, r.stderr);
      assert.deepEqual(r.json, { pausado: true, ilegivel: true, alvo: null, existentes: [] });
    } finally {
      chmodSync(join(wt, '.git'), 0o644);
    }
  });

  test('pausa-diretorio: .harness/PAUSAR que é diretório conta como pausado', () => {
    const { repo } = cenario({ espaco: false });
    mkdirSync(join(repo, '.harness', 'PAUSAR'), { recursive: true });
    const r = cli(repo);
    assert.equal(r.json.pausado, true);
    assert.deepEqual(r.json.existentes, [repo]);
  });

  test('pausa-fora-de-repo: sem repositório, rc 2 e nada de alvo (nunca rc 0)', () => {
    const fora = realpathSync(mkdtempSync(join(tmpdir(), 'gm-pausa-fora-')));
    const r = cli(fora);
    assert.equal(r.rc, 2, r.stderr);
    assert.deepEqual(r.json, { pausado: false, ilegivel: false, alvo: null, existentes: [] });
  });

  test('pausa-so-le: o CLI não grava nem remove nada, nos dois estados', () => {
    const { pai, repo } = cenario({ espaco: false });
    const antes = arvore(pai);
    assert.notEqual(cli(repo).json, null, 'o CLI rodou');
    assert.equal(arvore(pai), antes, 'não pausado: nada criado');
    pausar(repo);
    const comPausa = arvore(pai);
    assert.equal(cli(repo).json.pausado, true);
    assert.equal(arvore(pai), comPausa, 'pausado: nada removido');
    assert.equal(readFileSync(join(repo, '.harness', 'PAUSAR'), 'utf8'), 'pausado\n');
    assert.equal(existsSync(join(repo, '.harness', 'PAUSAR')), true);
  });

  test('pausa-sem-verbo-de-escrita: o fonte da entrada não importa nem chama escrita ou remoção (GM-32 T16: os verbos vivem em lib/pausa.mjs, só por `pausar` e `retomar`)', () => {
    const fonte = readFileSync(CLI, 'utf8');
    assert.doesNotMatch(fonte, /writeFile|appendFile|mkdirSync|rmSync|unlinkSync|renameSync|copyFile|rmdirSync|symlinkSync|openSync/);
  });

  test('pausa-falha-nunca-sucesso: guarda.js ausente ⇒ erro, sem JSON de sucesso', () => {
    const pai = realpathSync(mkdtempSync(join(tmpdir(), 'gm-pausa-sem-dist-')));
    mkdirSync(join(pai, 'scripts'));
    writeFileSync(join(pai, 'scripts', 'pausa.mjs'), readFileSync(CLI, 'utf8'));
    const r = spawnSync(process.execPath, [join(pai, 'scripts', 'pausa.mjs')], { cwd: pai, encoding: 'utf8' });
    assert.notEqual(r.status, 0);
    assert.notEqual(r.status, 2);
    assert.equal(r.stdout.trim(), '');
  });
});

// ── GM-32 T16 (REQ-GRD-3, REQ-SEG-1): `pausar` e `retomar` pelo CLI, sempre com o autor `orquestrador` ─────────────────────────
const em = '2026-12-22T10:00:00.000Z';
const DONO = JSON.stringify({ autor: 'dono', motivo: 'o dono parou', em });
const FORMAS_DE_FORA = {
  'do dono': () => DONO,
  'sem autor': () => JSON.stringify({ motivo: 'sem autor', em }),
  'ilegível': () => '{"autor":"orquestrador",',
  'formato antigo': () => 'pausado\n',
};

/** Roda o CLI com argumentos; `cwd` e variáveis como o Bash da sessão (sem `CLAUDE_PROJECT_DIR`). */
function cliV(cwd, args) {
  const env = { ...process.env };
  delete env.CLAUDE_PROJECT_DIR;
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd, env, encoding: 'utf8' });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* sem JSON */ }
  return { rc: r.status, json, stdout: r.stdout, stderr: r.stderr };
}
/** Como `cenario`, com a pasta da entrega GM-9 (o CLI só grava no diário de entrega que já existe). */
function cenarioV() {
  const c = cenario({ espaco: false });
  mkdirSync(join(c.repo, '.harness', 'entregas', 'GM-9'), { recursive: true });
  return c;
}
const arquivoDa = (raiz) => join(raiz, '.harness', 'PAUSAR');
const grava = (raiz, texto) => { mkdirSync(join(raiz, '.harness'), { recursive: true }); writeFileSync(arquivoDa(raiz), texto); };
const eventosPausa = (raiz, entrega = 'GM-9') => {
  const dir = join(raiz, '.harness', 'entregas', entrega);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => /^events\..+\.jsonl$/.test(f))
    .flatMap((f) => readFileSync(join(dir, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)))
    .filter((e) => e.tipo === 'pausa.declarada');
};

describe('pausa.mjs pausar e retomar (REQ-GRD-3)', () => {
  test('cli-pausa-e-retoma-a-propria: grava {autor, motivo, em} do orquestrador, a guarda real nega, e só o autor orquestrador retoma', () => {
    const { repo, wt } = cenarioV();
    const p = cliV(wt, ['pausar', '--motivo', 'esperando o dono', '--entrega', 'GM-9']);
    assert.equal(p.rc, 0, p.stderr + p.stdout);
    assert.equal(p.json.ok, true);
    assert.equal(p.json.pausado, true);
    assert.equal(p.json.autor, 'orquestrador');
    assert.equal(p.json.alvo, repo);
    const gravado = JSON.parse(readFileSync(arquivoDa(repo), 'utf8'));
    assert.deepEqual(Object.keys(gravado).sort(), ['autor', 'em', 'motivo']);
    assert.equal(gravado.autor, 'orquestrador');
    assert.equal(gravado.motivo, 'esperando o dono');
    assert.equal(Number.isNaN(Date.parse(gravado.em)), false);
    assert.equal(existsSync(arquivoDa(wt)), false, 'grava no principal, nunca na worktree');
    assert.equal(rodar(repo, 'Agent', { description: 'x', prompt: 'y' }, { cwd: wt }).decisao, 'deny', 'a guarda real concorda com o CLI');
    assert.equal(cliV(repo, []).json.pausado, true);
    const eventos = eventosPausa(repo);
    assert.equal(eventos.length, 1);
    assert.deepEqual(eventos[0].dados, { estado: 'pausado', motivo: 'esperando o dono' });
    assert.equal(eventos[0].agente, 'orquestrador');

    const r = cliV(wt, ['retomar', '--motivo', 'o dono respondeu', '--entrega', 'GM-9']);
    assert.equal(r.rc, 0, r.stderr + r.stdout);
    assert.equal(r.json.ok, true);
    assert.equal(r.json.pausado, false);
    assert.equal(existsSync(arquivoDa(repo)), false);
    assert.equal(rodar(repo, 'Agent', { description: 'x', prompt: 'y' }, { cwd: wt }).decisao, undefined, 'sem a pausa a guarda libera');
    assert.deepEqual(eventosPausa(repo).map((e) => e.dados.estado), ['pausado', 'retomado']);
    assert.equal(eventosPausa(repo)[1].dados.motivo, 'o dono respondeu');
  });

  test('cli-nao-desfaz-a-do-dono: retomar recusa pausa_do_dono nas 4 formas, e também link e diretório; o arquivo fica byte a byte', () => {
    for (const [nome, texto] of Object.entries(FORMAS_DE_FORA)) {
      const { repo } = cenarioV();
      grava(repo, texto());
      const antes = readFileSync(arquivoDa(repo));
      const r = cliV(repo, ['retomar', '--motivo', 'x', '--entrega', 'GM-9']);
      assert.equal(r.rc, 1, `${nome}: ${r.stdout}`);
      assert.equal(r.json.ok, false, nome);
      assert.equal(r.json.erro, 'pausa_do_dono', nome);
      assert.equal(r.json.pausado, true, nome);
      assert.deepEqual(readFileSync(arquivoDa(repo)), antes, nome);
      assert.deepEqual(eventosPausa(repo), [], `${nome}: nada gravado no diário`);
    }
    const { repo } = cenarioV();
    mkdirSync(arquivoDa(repo), { recursive: true });
    const d = cliV(repo, ['retomar', '--motivo', 'x']);
    assert.equal(d.rc, 1);
    assert.equal(d.json.erro, 'pausa_do_dono');
    assert.equal(existsSync(arquivoDa(repo)), true);
    const outro = cenarioV().repo;
    const valida = join(outro, 'valida.json');
    writeFileSync(valida, JSON.stringify({ autor: 'orquestrador', motivo: 'm', em }));
    mkdirSync(join(outro, '.harness'), { recursive: true });
    symlinkSync(valida, arquivoDa(outro));
    const l = cliV(outro, ['retomar', '--motivo', 'x']);
    assert.equal(l.rc, 1);
    assert.equal(l.json.erro, 'pausa_do_dono', 'link para um arquivo válido ainda é do dono');
    assert.equal(existsSync(valida), true);
  });

  test('cli-pausar-nao-troca-o-autor-do-dono: nas 4 formas o arquivo não é reescrito, rc 0 "já pausado pelo dono", e `retomar` seguinte recusa', () => {
    for (const [nome, texto] of Object.entries(FORMAS_DE_FORA)) {
      const { repo, wt } = cenarioV();
      grava(repo, texto());
      const antes = readFileSync(arquivoDa(repo));
      const antesMs = statSync(arquivoDa(repo)).mtimeMs;
      const p = cliV(wt, ['pausar', '--motivo', 'tentando assumir', '--entrega', 'GM-9']);
      assert.equal(p.rc, 0, `${nome}: ${p.stdout}`);
      assert.equal(p.json.ok, true, nome);
      assert.equal(p.json.pausado, true, nome);
      assert.equal(p.json.autor, 'dono', nome);
      assert.match(p.json.mensagem, /já pausado pelo dono/, nome);
      assert.deepEqual(readFileSync(arquivoDa(repo)), antes, `${nome}: o arquivo não muda`);
      assert.equal(statSync(arquivoDa(repo)).mtimeMs, antesMs, `${nome}: nem é tocado`);
      assert.deepEqual(eventosPausa(repo), [], `${nome}: nada gravado no diário`);
      const r = cliV(wt, ['retomar', '--motivo', 'x', '--entrega', 'GM-9']);
      assert.equal(r.rc, 1, nome);
      assert.equal(r.json.erro, 'pausa_do_dono', nome);
      assert.deepEqual(readFileSync(arquivoDa(repo)), antes, nome);
    }
  });

  test('cli-pausar-de-novo-na-propria-nao-reescreve: a 2ª chamada diz já pausado e o `em` fica', () => {
    const { repo } = cenarioV();
    assert.equal(cliV(repo, ['pausar', '--motivo', 'um', '--entrega', 'GM-9']).rc, 0);
    const antes = readFileSync(arquivoDa(repo), 'utf8');
    const b = cliV(repo, ['pausar', '--motivo', 'dois', '--entrega', 'GM-9']);
    assert.equal(b.rc, 0, b.stdout);
    assert.equal(b.json.autor, 'orquestrador');
    assert.match(b.json.mensagem, /já pausado/);
    assert.equal(readFileSync(arquivoDa(repo), 'utf8'), antes);
    assert.equal(eventosPausa(repo).length, 1, 'um só evento');
  });

  test('cli-duas-raizes-uma-do-dono-nao-retoma-nada: com a worktree do orquestrador e o principal do dono, as duas ficam', () => {
    const { repo, wt } = cenarioV();
    grava(repo, DONO);
    grava(wt, JSON.stringify({ autor: 'orquestrador', motivo: 'm', em }));
    const r = cliV(wt, ['retomar', '--motivo', 'x']);
    assert.equal(r.rc, 1);
    assert.equal(r.json.erro, 'pausa_do_dono');
    assert.equal(existsSync(arquivoDa(repo)), true);
    assert.equal(existsSync(arquivoDa(wt)), true, 'nenhuma é removida: tudo ou nada');
  });

  test('cli-retoma-as-duas-do-orquestrador: a do principal e a da worktree somem', () => {
    const { repo, wt } = cenarioV();
    const minha = JSON.stringify({ autor: 'orquestrador', motivo: 'm', em });
    grava(repo, minha);
    grava(wt, minha);
    const r = cliV(wt, ['retomar', '--motivo', 'x']);
    assert.equal(r.rc, 0, r.stdout);
    assert.equal(existsSync(arquivoDa(repo)), false);
    assert.equal(existsSync(arquivoDa(wt)), false);
    assert.equal(cliV(wt, []).json.pausado, false);
  });

  test('cli-retomar-sem-pausa: rc 0, não estava pausado, nada gravado', () => {
    const { repo } = cenarioV();
    const r = cliV(repo, ['retomar', '--motivo', 'x', '--entrega', 'GM-9']);
    assert.equal(r.rc, 0);
    assert.equal(r.json.pausado, false);
    assert.match(r.json.mensagem, /não estava pausado/);
    assert.deepEqual(eventosPausa(repo), []);
  });

  test('cli-ponteiro-ilegivel-nao-pausa-nem-retoma: o principal é desconhecido, rc 1 e nada é gravado nem removido', () => {
    const { repo, wt } = cenarioV();
    const minha = JSON.stringify({ autor: 'orquestrador', motivo: 'm', em });
    grava(repo, minha);
    chmodSync(join(wt, '.git'), 0o000);
    try {
      const r = cliV(wt, ['retomar', '--motivo', 'x']);
      assert.equal(r.rc, 1, r.stdout);
      assert.equal(r.json.ok, false);
      assert.equal(r.json.erro, 'principal_desconhecido', 'a causa é o ponteiro, não o autor');
      assert.equal(r.json.pausado, true);
      assert.equal(existsSync(arquivoDa(repo)), true);
      const p = cliV(wt, ['pausar', '--motivo', 'x']);
      assert.equal(p.rc, 1, p.stdout);
      assert.equal(p.json.ok, false);
      assert.equal(p.json.erro, 'principal_desconhecido');
      assert.equal(existsSync(arquivoDa(wt)), false);
    } finally {
      chmodSync(join(wt, '.git'), 0o644);
    }
  });

  test('cli-pausar-motivo: obrigatório, uma linha, até 300; recusa sem gravar', () => {
    const { repo } = cenarioV();
    for (const args of [['pausar'], ['pausar', '--motivo', ''], ['pausar', '--motivo', 'a\nb'], ['pausar', '--motivo', 'x'.repeat(301)], ['pausar', '--motivo']]) {
      const r = cliV(repo, args);
      assert.equal(r.rc, 1, JSON.stringify(args));
      assert.equal(r.json.ok, false, JSON.stringify(args));
      assert.equal(r.json.erro, 'motivo_invalido', JSON.stringify(args));
      assert.equal(existsSync(arquivoDa(repo)), false, JSON.stringify(args));
    }
    assert.equal(cliV(repo, ['pausar', '--motivo', 'x'.repeat(300), '--entrega', 'GM-9']).rc, 0);
  });

  test('cli-verbo-desconhecido-e-argumento-sobrando: rc 1 sem tocar nada', () => {
    const { repo } = cenarioV();
    for (const args of [['pausa', '--motivo', 'x'], ['pausar', 'extra', '--motivo', 'x'], ['retomar', '--motivo', 'x', '--nada', '1'], ['--motivo', 'x'], ['PAUSAR', '--motivo', 'x']]) {
      const r = cliV(repo, args);
      assert.equal(r.rc, 1, JSON.stringify(args));
      assert.equal(r.json.ok, false, JSON.stringify(args));
      assert.equal(existsSync(arquivoDa(repo)), false);
    }
  });

  test('cli-fora-de-repo: rc 2, nada gravado', () => {
    const fora = realpathSync(mkdtempSync(join(tmpdir(), 'gm-pausa-fora-')));
    const r = cliV(fora, ['pausar', '--motivo', 'x']);
    assert.equal(r.rc, 2, r.stdout);
    assert.equal(r.json.ok, false);
    assert.equal(existsSync(join(fora, '.harness')), false);
  });

  test('cli-escrita-que-nao-se-confirma-e-rc-1: `.harness` sem permissão ⇒ "não está pausado"', { skip: process.getuid?.() === 0 }, () => {
    const { repo } = cenarioV();
    mkdirSync(join(repo, '.harness'), { recursive: true });
    chmodSync(join(repo, '.harness'), 0o555);
    try {
      const r = cliV(repo, ['pausar', '--motivo', 'x']);
      assert.equal(r.rc, 1, r.stdout);
      assert.equal(r.json.ok, false);
      assert.equal(r.json.pausado, false);
      assert.match(r.json.mensagem, /não está pausado/);
      assert.equal(cliV(repo, []).json.pausado, false);
    } finally {
      chmodSync(join(repo, '.harness'), 0o755);
    }
  });

  test('cli-escrita-que-nao-aparece-e-rc-1: a gravação some depois do wx ⇒ nao_confirmou, não "já pausado pelo null"', () => {
    const { repo } = cenarioV();
    const dir = mkdtempSync(join(tmpdir(), 'gm-t16-pre-'));
    const pre = join(dir, 'some.mjs');
    writeFileSync(pre, `import fs from 'node:fs';\nimport { syncBuiltinESMExports } from 'node:module';\nconst w = fs.writeFileSync;\nfs.writeFileSync = (p, ...a) => { w(p, ...a); if (String(p).endsWith('PAUSAR')) fs.unlinkSync(p); };\nsyncBuiltinESMExports();\n`);
    const env = { ...process.env };
    delete env.CLAUDE_PROJECT_DIR;
    const r = spawnSync(process.execPath, ['--import', pre, CLI, 'pausar', '--motivo', 'x'], { cwd: repo, env, encoding: 'utf8' });
    const json = JSON.parse(r.stdout);
    assert.equal(r.status, 1, r.stdout);
    assert.equal(json.erro, 'nao_confirmou');
    assert.equal(json.pausado, false);
    assert.match(json.mensagem, /não apareceu/);
    assert.equal(existsSync(arquivoDa(repo)), false);
  });

  test('cli-retirada-que-nao-se-confirma-e-rc-1: o arquivo da pausa não sai ⇒ "continua pausado"', { skip: process.getuid?.() === 0 }, () => {
    const { repo } = cenarioV();
    grava(repo, JSON.stringify({ autor: 'orquestrador', motivo: 'm', em }));
    chmodSync(join(repo, '.harness'), 0o555);
    try {
      const r = cliV(repo, ['retomar', '--motivo', 'x']);
      assert.equal(r.rc, 1, r.stdout);
      assert.equal(r.json.ok, false);
      assert.equal(r.json.pausado, true);
      assert.match(r.json.mensagem, /continua pausado/);
    } finally {
      chmodSync(join(repo, '.harness'), 0o755);
    }
  });

  test('cli-sem-entrega-pausa-assim-mesmo: a pausa vale e o aviso diz que o diário não gravou', () => {
    const { repo } = cenarioV();
    const r = cliV(repo, ['pausar', '--motivo', 'x']);
    assert.equal(r.rc, 0, r.stdout);
    assert.equal(r.json.ok, true);
    assert.equal(r.json.diario, false);
    assert.match(r.json.aviso, /diário/);
    assert.equal(cliV(repo, []).json.pausado, true);
  });

  test('criarPausa-nao-troca-o-que-apareceu: o arquivo criado no meio do caminho fica (wx), nos 4 formatos de fora', async () => {
    const { criarPausa } = await import('../lib/pausa.mjs');
    for (const [nome, texto] of Object.entries(FORMAS_DE_FORA)) {
      const { repo } = cenarioV();
      grava(repo, texto());
      const antes = readFileSync(arquivoDa(repo));
      assert.deepEqual(criarPausa(repo, { autor: 'orquestrador', motivo: 'x' }), { criado: false }, nome);
      assert.deepEqual(readFileSync(arquivoDa(repo)), antes, nome);
    }
    const { repo } = cenarioV();
    assert.deepEqual(criarPausa(repo, { autor: 'orquestrador', motivo: 'x', agora: () => em }), { criado: true });
    assert.deepEqual(JSON.parse(readFileSync(arquivoDa(repo), 'utf8')), { autor: 'orquestrador', motivo: 'x', em });
  });

  test('cli-entrega-sem-pasta-nao-cria-nem-grava: --entrega GM-77 sem pasta ⇒ a pausa vale, o diário não, e a pasta não nasce', () => {
    const { repo } = cenarioV();
    const r = cliV(repo, ['pausar', '--motivo', 'x', '--entrega', 'GM-77']);
    assert.equal(r.rc, 0, r.stdout);
    assert.equal(r.json.diario, false);
    assert.match(r.json.aviso, /GM-77/);
    assert.equal(existsSync(join(repo, '.harness', 'entregas', 'GM-77')), false);
    assert.equal(cliV(repo, []).json.pausado, true);
  });

  test('cli-sessao-do-diario: --sessao escolhe o arquivo do evento; sem ela é `loop`; forma inválida recusa sem gravar', () => {
    const { repo } = cenarioV();
    assert.equal(cliV(repo, ['pausar', '--motivo', 'x', '--entrega', 'GM-9', '--sessao', 's-9']).rc, 0);
    assert.equal(existsSync(join(repo, '.harness', 'entregas', 'GM-9', 'events.s-9.jsonl')), true);
    assert.equal(cliV(repo, ['retomar', '--entrega', 'GM-9']).rc, 0);
    assert.equal(existsSync(join(repo, '.harness', 'entregas', 'GM-9', 'events.loop.jsonl')), true, 'sem --sessao: `loop`');
    const ruim = cliV(repo, ['pausar', '--motivo', 'x', '--sessao', '../x']);
    assert.equal(ruim.rc, 1);
    assert.equal(existsSync(arquivoDa(repo)), false);
    const ruimEntrega = cliV(repo, ['pausar', '--motivo', 'x', '--entrega', 'gm9']);
    assert.equal(ruimEntrega.rc, 1);
    assert.equal(ruimEntrega.json.erro, 'entrega_invalida');
  });

  test('cli-retomar-sem-motivo-grava-o-motivo-padrao: o diário diz quem retomou', () => {
    const { repo } = cenarioV();
    assert.equal(cliV(repo, ['pausar', '--motivo', 'x', '--entrega', 'GM-9']).rc, 0);
    assert.equal(cliV(repo, ['retomar', '--entrega', 'GM-9']).rc, 0);
    assert.equal(eventosPausa(repo)[1].dados.motivo, 'retomado pelo orquestrador');
  });

  test('cli-pausa-gravada-e-lida-pelo-leitor-da-guarda: o que o CLI grava o `lerPausa` do dist devolve como orquestrador', async () => {
    const { repo } = cenarioV();
    assert.equal(cliV(repo, ['pausar', '--motivo', 'x']).rc, 0);
    const { lerPausa, autorDaPausa, raizesDePausa } = await import('../dist/guarda.js');
    assert.equal(lerPausa(repo).autor, 'orquestrador');
    assert.equal(autorDaPausa(raizesDePausa(repo, repo)), 'orquestrador');
  });
});
