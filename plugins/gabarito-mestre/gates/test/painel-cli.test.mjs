/**
 * Painel (E4, T9) pela borda: `painel.mjs estado|texto`. Cada caso monta um repositório descartável (`mkdtemp`, com ESPAÇO no caminho).
 * Em processo (`estadoDoPainel`, `main` com `io`) quando o relógio ou o stdin precisam ser fixados; pelo CLI real (`spawnSync`) nos casos de borda
 * (rc, uma linha, stdin que nunca fecha, só-lê). O núcleo tem teste próprio (`painel*.test.ts`); aqui só a E/S, a leitura estável e a forma do estado.
 *
 * MUTAÇÕES PRESCRITAS: task-9-mut.json da entrega.
 */
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { raizSegura } from './_raiz-segura.mjs';
import {
  mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, realpathSync, appendFileSync, copyFileSync, existsSync, symlinkSync, statSync, renameSync, utimesSync, chmodSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as diario from '../dist/diario.js';
import { renderPainel } from '../dist/painel.js';
import { paraTexto } from '../dist/painel-texto.js';
import { estadoDoPainel, pausaDoPainel, projetoDoRepo, lerArgs, lerCauda, lerDiarioEstavel, lerEntradaAgentes, main, sessaoDoMod } from '../scripts/painel.mjs';
import { aprovarSpec } from '../scripts/loop.mjs';
import { medir } from '../scripts/painel-medir.mjs';
import { prepararLeitura as prepararLeituraReal } from '../scripts/entrega.mjs';
import { fecharPendenciasNoDiario } from './_adaptador-helpers.mjs';
import { montarNoDisco } from './painel-fixtures/adotado.mjs';
import { estadoParaDesenho, linhasDaPane } from '../../mod/painel.mjs';
import { readFileSync as lerArqVersao } from 'node:fs';
const VERSAO_PLUGIN = JSON.parse(lerArqVersao(new URL('../package.json', import.meta.url), 'utf8')).version;

const AQUI = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(AQUI, '..', 'scripts', 'painel.mjs');
const LOOP = join(AQUI, '..', 'scripts', 'loop.mjs');
const FIXTURE = join(AQUI, 'fixtures', 'transcript-agente.jsonl');
const ENTREGA = 'GM-12';
const AGORA = Date.UTC(2026, 10, 9, 15, 0, 0);
const raizes = [];
/** Toda chamada em processo de `main` sem `--agentes` recebe um stdin que LANÇA: ler o stdin sem a flag falha em ms, nunca trava. */
const SEM_STDIN = () => { throw new Error('stdin lido sem --agentes'); };
const IO = (extra) => ({ aviso: () => {}, agoraMs: AGORA, stdin: SEM_STDIN, ...extra });
const novoTmp = (p) => { const d = raizSegura(realpathSync(mkdtempSync(join(tmpdir(), p)))); raizes.push(d); return d; };
after(() => { /* os temporários vivem no TMPDIR do sistema; nada a apagar daqui (R2) */ });

const g = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const sha256 = (b) => createHash('sha256').update(b).digest('hex');

/**
 * Repositório descartável com plano de 2 tasks (`T1`, `T2` dep T1), spec `docs/spec.md` com H1. `origem` (objeto) é o `harness.config.json` publicado
 * em origin/HEAD; sem ele não há remoto. `eventos`: lista de `[tipo, dados, extras?]` semeada no diário na ordem, com `ts` crescente.
 */
function montar({ origem, plano = {}, spec = '# Título da spec\n\ncorpo\n', semSpec = false, branch = 'feat/GM-12-painel', eventos = [] } = {}) {
  const base = novoTmp('painel cli ');
  const repo = join(base, 'repo com espaço');
  mkdirSync(repo);
  g(repo, 'init', '-q', '-b', branch);
  g(repo, 'config', 'user.email', 't@t.test');
  g(repo, 'config', 'user.name', 't');
  g(repo, 'config', 'commit.gpgsign', 'false');
  mkdirSync(join(repo, 'docs'));
  if (!semSpec) writeFileSync(join(repo, 'docs', 'spec.md'), spec);
  writeFileSync(join(repo, 'README.md'), 'x\n');
  if (origem !== undefined) writeFileSync(join(repo, 'harness.config.json'), JSON.stringify(origem));
  g(repo, 'add', '.');
  g(repo, 'commit', '-q', '-m', 'inicio');
  if (origem !== undefined) {
    const bare = join(base, 'origin.git');
    mkdirSync(bare);
    g(bare, 'init', '-q', '--bare', '-b', branch);
    g(repo, 'remote', 'add', 'origin', bare);
    g(repo, 'push', '-q', 'origin', branch);
    g(repo, 'remote', 'set-head', 'origin', branch);
  }
  const dir = join(repo, '.harness', 'entregas', ENTREGA);
  mkdirSync(dir, { recursive: true });
  const corpo = {
    entrega: ENTREGA,
    ...(semSpec ? {} : { spec: 'docs/spec.md' }),
    tasks: [
      { id: 'T1', titulo: 'Primeira task', deps: [], arquivos: ['src/t1.txt'] },
      { id: 'T2', titulo: 'Segunda task', deps: ['T1'], arquivos: ['src/t2.txt'] },
    ],
    ...plano,
  };
  writeFileSync(join(dir, 'plano.json'), JSON.stringify(corpo));
  const m = { base, repo, dir, seq: 0 };
  for (const [tipo, dados, extras] of eventos) ev(m, tipo, dados, extras);
  return m;
}
function ev(m, tipo, dados, { sessao = 'loop', agente = 'orquestrador', ts } = {}) {
  m.seq += 1;
  const r = diario.append(m.dir, sessao, { ts: ts ?? new Date(Date.UTC(2026, 10, 9, 12, 0, m.seq)).toISOString(), autor: 't@t.test', sessao, agente, tipo, dados });
  assert.ok(r.ok && r.gravado === 'evento', `preparo: ${tipo} não gravado: ${JSON.stringify(r)}`);
}
const INTEGRAR = (t) => [['task.iniciada', { task: t, papel: 'implementador' }], ['task.concluida', { task: t, sha: 'a'.repeat(40) }], ['review.veredito', { task: t, veredito: 'APROVADO', rodada: 1, blocker: 0, major: 0 }], ['task.integrada', { task: t, sha: 'b'.repeat(40), mutacoes: { total: 3, mortas: 3 } }]];
const comEventos = (lista) => ({ eventos: lista });
/** REQ-APR-2 muda a ordem: tudo integrado abre o fechamento; a decisão de entrega só nasce com `concluir`. Fecha só o que `pendenciasAprendizado` do `dist/` devolve. */
const fechar = (m) => {
  fecharPendenciasNoDiario(m.dir, JSON.parse(readFileSync(join(m.dir, 'plano.json'), 'utf8')));
  // REQ-REG-1: com `concluir`, a decisão de entrega exige o registro.md no HEAD (versionado: o `.gitignore` do fixture ignora só `entregas/` além dele)
  writeFileSync(join(m.dir, 'registro.md'), 'registro de fixture\n');
  g(m.repo, 'add', '-f', '--', `.harness/entregas/${ENTREGA}/registro.md`);
  g(m.repo, 'commit', '-q', '-m', 'docs: registro da entrega', '--', `.harness/entregas/${ENTREGA}/registro.md`);
};
const PARAR = ['loop.parar', { motivo: 'sem_progresso' }];

/** Roda o CLI de verdade. `input` ausente ⇒ stdin fechado. */
function cli(m, args, { input, env = {}, cwd = m.repo } = {}) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8', input, timeout: 60_000, env: { ...process.env, ...env } });
  const linhas = r.stdout.split('\n').filter(Boolean);
  return { rc: r.status, stdout: r.stdout, stderr: r.stderr, json: linhas.length === 1 && linhas[0].startsWith('{') ? JSON.parse(linhas[0]) : null };
}

const estado = (m, opts = {}) => {
  const r = estadoDoPainel(m.repo, { agoraMs: AGORA, ...opts });
  assert.equal(r.ok, true, JSON.stringify(r));
  return r;
};

/** Hash do conteúdo de uma árvore (nome + bytes), para provar que o painel só lê. */
function hashArvore(raiz) {
  const h = createHash('sha256');
  const anda = (d) => {
    if (!existsSync(d)) { h.update(`ausente:${d}`); return; }
    for (const n of readdirSync(d).sort()) {
      const p = join(d, n);
      const st = statSync(p);
      h.update(`${p}:${st.isDirectory() ? 'd' : st.size}\n`);
      if (st.isDirectory()) anda(p); else h.update(readFileSync(p));
    }
  };
  anda(raiz);
  return h.digest('hex');
}

describe('forma do estado e do texto', { timeout: 60_000 }, () => {
  test('estado-json-forma: uma linha, ok:true, e cada campo lido', () => {
    const m = montar({ ...comEventos([...INTEGRAR('T1'), ['task.iniciada', { task: 'T2', papel: 'implementador', modelo: 'sonnet' }]]) });
    const r = cli(m, ['estado']);
    assert.equal(r.rc, 0, r.stdout + r.stderr);
    assert.ok(r.json !== null, `stdout deve ser UMA linha JSON: ${r.stdout}`);
    assert.equal(r.json.ok, true);
    assert.ok(Array.isArray(r.json.avisos));
    const e = r.json.estado;
    assert.equal(e.id, 'GM-12');
    assert.equal(e.titulo, 'Título da spec');
    assert.equal(e.pacote, 'Terra Média');
    assert.equal(e.plano.total, 2);
    assert.equal(e.plano.feitas, 1);
    assert.deepEqual(e.plano.tasks.map((t) => [t.id, t.estado, t.titulo]), [['T1', 'integrada', 'Primeira task'], ['T2', 'implementando', 'Segunda task']]);
    assert.equal(e.plano.tasks[1].modelo, 'sonnet');
    assert.equal(e.qualidade.mortas, 3);
    assert.equal(e.parado, false);
    assert.equal(e.equipe.vivos, null, 'sem --agentes: sem mod');
    assert.equal(e.rodape.politica, 'sob_demanda');
    assert.equal(e.equipe.lider.nome, 'GANDALF');
  });

  test('texto-padrao-80-esquadrao-mono: o texto é paraTexto(renderPainel(estado)) com 80 colunas, esquadrao, mono, e PAROU vem do diário', () => {
    const m = montar({ ...comEventos([...INTEGRAR('T1'), PARAR]) });
    const saidas = [];
    const rc = main(['texto'], m.repo, IO({ saida: (t) => saidas.push(t) }));
    assert.equal(rc, 0);
    const e = estado(m).estado;
    const esperado = paraTexto(renderPainel(e, { preset: 'esquadrao', tema: 'mono', narracao: true, largura: 80 }), 'mono');
    assert.equal(saidas.join(''), `${esperado}\n`);
    assert.ok(!saidas.join('').includes('\x1b['), 'mono: sem SGR');
    assert.equal(e.parar.motivo, 'sem_progresso');
    assert.match(saidas.join(''), /PAROU/, 'Esquadrão: o PAROU vem do diário');
    const exe = [];
    assert.equal(main(['texto', '--preset', 'executivo'], m.repo, IO({ saida: (t) => exe.push(t) })), 0);
    assert.match(exe.join(''), /PAROU/);
  });

  test('texto-opcoes: --preset executivo --largura 60 --tema color chegam ao render (cada uma lida)', () => {
    const m = montar({ ...comEventos([...INTEGRAR('T1'), PARAR]) });
    const roda = (args) => { const s = []; assert.equal(main(['texto', ...args], m.repo, IO({ saida: (t) => s.push(t) })), 0); return s.join(''); };
    const e = estado(m).estado;
    const cor = roda(['--preset', 'executivo', '--largura', '60', '--tema', 'color']);
    assert.equal(cor, `${paraTexto(renderPainel(e, { preset: 'executivo', tema: 'color', narracao: true, largura: 60 }), 'color')}\n`);
    assert.ok(cor.includes('\x1b['), 'color: com SGR');
    assert.notEqual(cor, roda(['--preset', 'executivo', '--largura', '60', '--tema', 'mono']));
    assert.notEqual(roda(['--preset', 'executivo', '--largura', '30']), roda(['--preset', 'executivo', '--largura', '90']));
    // GM-14 T18 (FIEL-4/FIEL-12): sem --agentes os dois presets coincidem (nenhum nome sorteado); com a sessão, o esquadrão tem nomes
    // GM-15 T29 (D-G1c): o rótulo do preset à direita do cabeçalho do E4 é a única diferença sem a sessão
    const semRotulo = (t) => t.replace(/ {2,}(esquadrão( · [^\n]*)?|executivo)\n/, '\n');
    assert.equal(semRotulo(roda(['--preset', 'executivo'])), semRotulo(roda(['--preset', 'esquadrao'])));
    assert.notEqual(roda(['--preset', 'executivo']), roda(['--preset', 'esquadrao']), 'premissa: o rótulo do preset difere');
    const comSessao = (preset) => { const s = []; assert.equal(main(['texto', '--agentes', '--preset', preset], m.repo, IO({ saida: (t) => s.push(t), stdin: () => JSON.stringify({ sessao: {}, agentes: [] }) })), 0); return s.join(''); };
    assert.notEqual(comSessao('executivo'), comSessao('esquadrao'));
  });

  test('texto-falha-e-json: em falha o texto imprime a mesma linha JSON, rc 1', () => {
    // GM-15 T9 (REQ-ENT-2): plano.json inválido deixou de ser falha (vira "?" no estado); a falha aqui é o stdin de `--agentes` que não é JSON
    const m = montar();
    const r = cli(m, ['texto', '--agentes'], { input: '{ não é json' });
    assert.equal(r.rc, 1);
    assert.equal(r.json.ok, false);
    assert.equal(r.json.erro, 'stdin_invalido');
  });
});

describe('uso errado (rc 2) e falhas de contexto (rc 1)', { timeout: 60_000 }, () => {
  const USO_RUIM = [
    [[], 'sem subcomando'],
    [['xpto'], 'subcomando desconhecido'],
    [['estado', '--foo'], 'flag desconhecida'],
    [['estado', '--agentes', '--agentes'], 'flag repetida'],
    [['estado', '--pacote'], 'flag sem valor'],
    [['estado', '--pacote', '--agentes'], 'valor é outra flag'],
    [['estado', 'sobra'], 'posicional'],
    [['estado', '--largura', '80'], 'largura em estado'],
    [['estado', '--preset', 'executivo'], 'preset em estado'],
    [['estado', '--tema', 'mono'], 'tema em estado'],
    [['texto', '--largura', '0'], 'largura 0'],
    [['texto', '--largura', '3.5'], 'largura fracionária'],
    [['texto', '--largura', 'abc'], 'largura texto'],
    [['texto', '--preset', 'x'], 'preset inválido'],
    [['texto', '--tema', 'x'], 'tema inválido'],
    [['texto', '--pacote', '../../etc/x'], 'pacote traversal'],
    [['texto', '--pacote', 'ABC'], 'pacote maiúsculo'],
    [['texto', '--entrega', 'gm-12'], 'entrega minúscula'],
  ];
  for (const [args, nome] of USO_RUIM) {
    test(`uso: ${nome}`, () => {
      const m = montar();
      const r = cli(m, args);
      assert.equal(r.rc, 2, r.stdout);
      assert.equal(r.json.ok, false);
      assert.equal(r.json.erro, 'uso');
      assert.ok(r.json.mensagem.length > 0);
    });
  }

  test('largura-invalida-uso e pacote-traversal-uso: o rc é 2 e nada é lido', () => {
    assert.throws(() => lerArgs(['texto', '--largura', '0']), (e) => e.erro === 'uso' && e.rc === 2);
    assert.throws(() => lerArgs(['texto', '--pacote', '../../etc/x']), (e) => e.erro === 'uso' && e.rc === 2);
    assert.deepEqual(lerArgs(['texto', '--largura', '44', '--preset', 'executivo', '--tema', 'color', '--pacote', 'galaxia', '--agentes', '--entrega', 'GM-9']).flags,
      { largura: '44', preset: 'executivo', tema: 'color', pacote: 'galaxia', agentes: true, entrega: 'GM-9' });
  });

  test('branch sem ID (T18: modo projeto, não erro) e --entrega', () => {
    const m = montar({ branch: 'main' });
    const sem = cli(m, ['estado']);
    assert.equal(sem.rc, 0, sem.stdout);
    assert.deepEqual([sem.json.estado.modo, sem.json.estado.id], ['projeto', '']);
    const r = cli(m, ['estado', '--entrega', 'GM-12']);
    assert.equal(r.rc, 0);
    assert.deepEqual([r.json.estado.id, r.json.estado.modo, r.json.estado.plano.total], ['GM-12', 'entrega', 2]);
  });

  test('plano-ausente (T18): rc 0, estado pela trilha, sem `plano_ausente`, nada criado', () => {
    const m = montar();
    renameSync(join(m.dir, 'plano.json'), join(m.base, 'plano.fora'));
    const antes = hashArvore(join(m.repo, '.harness'));
    const r = cli(m, ['estado']);
    assert.equal(r.rc, 0, r.stdout);
    assert.deepEqual([r.json.ok, r.json.estado.pronto, r.json.estado.plano.total], [true, null, 0]);
    assert.doesNotMatch(r.stdout, /plano_ausente|sem_loop/);
    assert.equal(hashArvore(join(m.repo, '.harness')), antes);
  });

  test('plano-invalido: não JSON, forma errada e outra entrega são "plano inválido" (rc 0, GM-15 T9 REQ-ENT-2), distintos de ausente', () => {
    const ausente = montar();
    renameSync(join(ausente.dir, 'plano.json'), join(ausente.base, 'plano.fora'));
    const a = cli(ausente, ['estado']).json.estado;
    assert.equal(a.depende.some((d) => /não consegui ler o plano/.test(d.motivo)), false, 'ausente não é falha de leitura');
    assert.doesNotMatch(String(a.fase?.motivo), /plano inválido/);
    for (const corpo of ['{ não é json', '{"entrega":"GM-12","tasks":"x"}', JSON.stringify({ entrega: 'GM-99', tasks: [{ id: 'T1', deps: [], arquivos: ['a'] }] })]) {
      const m = montar();
      writeFileSync(join(m.dir, 'plano.json'), corpo);
      const r = cli(m, ['estado']);
      assert.equal(r.rc, 0, corpo);
      assert.match(r.json.estado.fase.motivo, /^plano inválido: /, corpo);
      assert.ok(r.json.estado.depende.some((d) => d.motivo === 'depende de você: ? (não consegui ler o plano)'), corpo);
    }
  });
});

describe('só lê', { timeout: 60_000 }, () => {
  test('cli-so-le: com janela fechada, política janela e o loop em `concluir`, .harness, todo events.*.jsonl e git status não mudam', () => {
    const fechada = new Date(Date.now() + 6 * 3600_000);
    const hh = (d) => `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
    const origem = {
      entrega: {
        politica: 'janela', base: 'main', janela: { dias: [0, 1, 2, 3, 4, 5, 6], inicio: hh(fechada), fim: hh(new Date(fechada.getTime() + 60_000)), fuso: 'UTC' },
        comandos: { deploy: { argv: ['true'], timeout_s: 5 }, smoke: { argv: ['true'], timeout_s: 5 }, rollback: { argv: ['true'], timeout_s: 5 } },
      },
    };
    const m = montar({ origem, branch: 'feat/GM-12-painel', ...comEventos([...INTEGRAR('T1'), ...INTEGRAR('T2'), ['ci.resultado', { verde: true, alvo: 'homolog' }]]) });
    const hashes = () => ({
      harness: hashArvore(join(m.repo, '.harness')),
      eventos: readdirSync(m.dir).filter((n) => /^events\..+\.jsonl$/.test(n)).sort().map((n) => sha256(readFileSync(join(m.dir, n)))).join(','),
      status: g(m.repo, 'status', '--porcelain'),
      git: ['HEAD', 'config'].map((f) => sha256(readFileSync(join(m.repo, '.git', f)))).join(','),
    });
    const antes = hashes();
    const r = cli(m, ['estado']);
    assert.equal(r.rc, 0, r.stdout + r.stderr);
    assert.deepEqual(hashes(), antes);
    for (const n of readdirSync(m.dir)) assert.ok(!/^entrega\.(lock|agendada)/.test(n) && n !== 'pouso-pendente.json', `o painel criou ${n}`);
    assert.ok(!readFileSync(join(m.dir, 'events.loop.jsonl'), 'utf8').includes('entrega.agendada'));
  });

  test('cli-so-le-sem-harness: repo sem .harness/ + `concluir` com `quando` inédito ⇒ .harness/ continua como estava (sem lock, âncora, agendada)', () => {
    // o diário vive em .harness/entregas: aqui o plano está lá, mas nenhuma outra pasta pode nascer
    const m = montar({ ...comEventos([...INTEGRAR('T1'), ...INTEGRAR('T2')]) });
    const lista = (d) => readdirSync(d, { recursive: true }).sort().join(',');
    const antes = lista(join(m.repo, '.harness'));
    assert.equal(cli(m, ['estado']).rc, 0);
    assert.equal(lista(join(m.repo, '.harness')), antes);
    assert.ok(!existsSync(join(m.repo, '.harness', 'pouso-pendente.json')));
    assert.ok(!existsSync(join(m.repo, '.harness', 'entregas', ENTREGA, 'entrega.lock')));
  });

  test('o CLI não importa nem chama decidirAgora (MUT-PNL-10)', () => {
    const fonte = readFileSync(SCRIPT, 'utf8');
    assert.ok(!/decidirAgora/.test(fonte.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')), 'painel.mjs não pode usar decidirAgora');
    assert.ok(/prepararLeitura/.test(fonte));
  });
});

describe('cauda do transcript', { timeout: 60_000 }, () => {
  const linhasDe = (n) => Array.from({ length: n }, (_, i) => `linha-${String(i).padStart(4, '0')}`);
  const arquivo = (texto) => { const d = novoTmp('painel cauda '); const p = join(d, 'agent-x.jsonl'); writeFileSync(p, texto); return p; };

  test('cauda-descarta-linha-partida: corte no meio de uma linha ⇒ a 1ª linha da janela (partida) sai; todas as devolvidas são inteiras', () => {
    const p = arquivo(`${linhasDe(50).join('\n')}\n`); // 11 bytes por linha
    const r = lerCauda(p, 11 * 10 + 4); // corta no meio de uma linha
    assert.deepEqual(r, linhasDe(50).slice(40));
    assert.ok(r.every((l) => /^linha-\d{4}$/.test(l)));
  });

  test('cauda-mantem-linha-no-limite: corte exatamente depois de `\\n` ⇒ a 1ª linha da janela fica (mata "sempre descarta" e o off-by-one)', () => {
    const p = arquivo(`${linhasDe(50).join('\n')}\n`);
    const r = lerCauda(p, 11 * 10);
    assert.equal(r.length, 10);
    assert.equal(r[0], 'linha-0040');
    assert.equal(r[9], 'linha-0049');
  });

  test('cauda-limite-com-usage: a única linha com usage está exatamente no começo da janela ⇒ o contexto dela vale', () => {
    const usage = JSON.stringify({ message: { id: 'm1', model: 'claude-haiku-5-5', usage: { input_tokens: 7, cache_read_input_tokens: 100, cache_creation_input_tokens: 3 } } });
    const resto = linhasDe(20).join('\n');
    const p = arquivo(`xxxxxxxxxx\n${usage}\n${resto}\n`);
    const r = lerCauda(p, Buffer.byteLength(`${usage}\n${resto}\n`));
    assert.equal(r[0], usage);
  });

  test('cauda-256k: arquivo de ~600 KB devolve só os últimos 256 KB (a 1ª linha da janela inteira, a última presente)', () => {
    const linha = (i) => `{"i":${i},"pad":"${'x'.repeat(90)}"}`;
    const todas = Array.from({ length: 6000 }, (_, i) => linha(i));
    const p = arquivo(`${todas.join('\n')}\n`);
    const r = lerCauda(p);
    const bytes = r.reduce((s, l) => s + Buffer.byteLength(l) + 1, 0);
    assert.ok(bytes <= 262144 && bytes > 262144 - 200, `bytes ${bytes}`);
    assert.equal(r.at(-1), todas.at(-1));
    assert.ok(r.every((l) => l.startsWith('{"i":') && l.endsWith('"}')), 'nenhuma linha partida');
    assert.equal(r[0], todas[todas.length - r.length]);
  });

  test('cauda: arquivo pequeno vem inteiro; vazio ⇒ []; ausente ⇒ null', () => {
    assert.deepEqual(lerCauda(arquivo('a\nb\nc\n')), ['a', 'b', 'c']);
    assert.deepEqual(lerCauda(arquivo('')), []);
    assert.equal(lerCauda(join(novoTmp('painel cauda '), 'nao-existe.jsonl')), null);
  });

  test('cauda: a linha final sem `\\n` (agente escrevendo) é devolvida e `usoDoTranscript` a ignora se for JSON partido', () => {
    const p = arquivo('{"ok":1}\n{"message":{"usa');
    assert.deepEqual(lerCauda(p), ['{"ok":1}', '{"message":{"usa']);
  });
});

describe('transcript e agentes (stdin)', { timeout: 60_000 }, () => {
  const comAgente = (m, caminho, extra = {}) => ({ sessao: { window: 200000 }, agentes: [{ id: 'aANON1', type: 'implementador', description: 'T1 implementador', status: 'running', transcript: caminho, ...extra }] });
  const copiaFixture = (id = 'aANON1') => {
    const d = join(novoTmp('painel tr '), 'sessao', 'subagents');
    mkdirSync(d, { recursive: true });
    const p = join(d, `agent-${id}.jsonl`);
    copyFileSync(FIXTURE, p);
    return p;
  };
  const doAgente = (r) => r.estado.equipe.agentes.find((a) => a.task === 'T1' && a.vivo);

  test('transcript-fixture-ctx-92762 (P9): o uso da fixture chega a `ctxTok` e `tok`, pelo caminho real', () => {
    const m = montar({ ...comEventos([['task.iniciada', { task: 'T1', papel: 'implementador' }]]) });
    const a = doAgente(estado(m, { agentes: comAgente(m, copiaFixture()) }));
    assert.equal(a.ctxTok, 92762);
    assert.equal(a.tok, 86900);
    assert.equal(a.modelo, 'haiku');
  });

  test('transcript-ausente-ctx-traco: arquivo inexistente ⇒ ctxTok null (nada inventado)', () => {
    const m = montar({ ...comEventos([['task.iniciada', { task: 'T1', papel: 'implementador' }]]) });
    const p = join(novoTmp('painel tr '), 'subagents', 'agent-aANON1.jsonl');
    const a = doAgente(estado(m, { agentes: comAgente(m, p) }));
    assert.equal(a.vivo, true);
    assert.equal(a.ctxTok, null);
    assert.equal(a.tok, null);
    const sem = doAgente(estado(m, { agentes: comAgente(m, undefined) }));
    assert.equal(sem.ctxTok, null);
  });

  test('transcript vazio e sem usage ⇒ ctxTok null', () => {
    const m = montar({ ...comEventos([['task.iniciada', { task: 'T1', papel: 'implementador' }]]) });
    const p = copiaFixture();
    writeFileSync(p, '');
    assert.equal(doAgente(estado(m, { agentes: comAgente(m, p) })).ctxTok, null);
    writeFileSync(p, '{"message":{"role":"user"}}\n');
    assert.equal(doAgente(estado(m, { agentes: comAgente(m, p) })).ctxTok, null);
  });

  test('transcript-fora-da-forma-nao-abre: outro id, pai errado, relativo, `..`, link e diretório ⇒ uso null, sem abrir', () => {
    const m = montar({ ...comEventos([['task.iniciada', { task: 'T1', papel: 'implementador' }]]) });
    const ok = copiaFixture('aANON1');
    const dirSub = dirname(ok);
    const outro = copiaFixture('aOUTRO');
    const forma = join(novoTmp('painel tr '), 'x'); mkdirSync(forma); const pai = join(forma, 'agent-aANON1.jsonl'); copyFileSync(FIXTURE, pai);
    const link = join(dirSub, 'agent-aLINK.jsonl'); symlinkSync(ok, link);
    const dirComoArquivo = join(dirSub, 'agent-aDIR.jsonl'); mkdirSync(dirComoArquivo);
    const casos = [
      [outro, 'aANON1', 'basename de outro id'],
      [pai, 'aANON1', 'pai não é subagents'],
      [`${dirSub}/../subagents/agent-aANON1.jsonl`, 'aANON1', 'segmento ..'],
      [link, 'aLINK', 'link simbólico'],
      [dirComoArquivo, 'aDIR', 'diretório'],
      ['/etc/passwd', 'aANON1', '/etc/passwd'],
    ];
    // relativo: o arquivo existe a partir do cwd do processo e a forma é a certa, menos por não ser absoluto
    const cwdAntes = process.cwd();
    try {
      process.chdir(dirname(dirname(ok)));
      const rel = estado(m, { agentes: { sessao: {}, agentes: [{ id: 'aANON1', type: 't', description: 'T1 implementador', status: 'running', transcript: 'subagents/agent-aANON1.jsonl' }] } });
      assert.equal(doAgente(rel).ctxTok, null, 'relativo');
    } finally { process.chdir(cwdAntes); }
    for (const [caminho, id, nome] of casos) {
      const a = doAgente(estado(m, { agentes: { sessao: {}, agentes: [{ id, type: 't', description: 'T1 implementador', status: 'running', transcript: caminho }] } }));
      assert.equal(a.ctxTok, null, nome);
    }
    assert.equal(doAgente(estado(m, { agentes: comAgente(m, ok) })).ctxTok, 92762, 'a forma certa abre');
  });

  test('transcript-fifo-nao-trava: um FIFO no lugar do arquivo ⇒ uso null em menos de 2 s, num processo filho morto por SIGKILL aos 5 s', () => {
    const m = montar({ ...comEventos([['task.iniciada', { task: 'T1', papel: 'implementador' }]]) });
    const d = join(novoTmp('painel fifo '), 'subagents');
    mkdirSync(d);
    const fifo = join(d, 'agent-aANON1.jsonl');
    execFileSync('mkfifo', [fifo]);
    // processo filho: se as defesas regredirem, o `open` bloqueia e o filho é morto (o teste falha em 5 s, nunca trava o runner)
    const codigo = `import { estadoDoPainel, lerCauda } from ${JSON.stringify(pathToFileURL(SCRIPT).href)};
      const fifo = ${JSON.stringify(fifo)};
      const r = estadoDoPainel(${JSON.stringify(m.repo)}, { agoraMs: ${AGORA}, agentes: { sessao: { window: 200000 }, agentes: [{ id: 'aANON1', type: 'implementador', description: 'T1 implementador', status: 'running', transcript: fifo }] } });
      process.stdout.write(JSON.stringify({ ok: r.ok, ctx: (r.estado.equipe.agentes.find((a) => a.task === 'T1' && a.vivo) ?? { ctxTok: 'sem' }).ctxTok, cauda: lerCauda(fifo) }));`;
    const t0 = performance.now();
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', codigo], { encoding: 'utf8', timeout: 5000, killSignal: 'SIGKILL' });
    const ms = performance.now() - t0;
    assert.equal(r.error, undefined, `o filho travou no FIFO (morto após ${Math.round(ms)} ms): ${r.error?.message}`);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(ms < 2000 + 1000, `demorou ${Math.round(ms)} ms`);
    const o = JSON.parse(r.stdout);
    assert.equal(o.ok, true);
    assert.equal(o.cauda, null);
    assert.equal(o.ctx, null);
  });

  test('modelo-sessao-do-diario-nao-do-stdin: o modelo da sessão é o do diário; `sessao.modelo` do stdin é ignorado (ctxPct só casa com o do diário)', () => {
    const m = montar({ ...comEventos([['task.iniciada', { task: 'T1', papel: 'implementador' }], ['custo.medicao', { input: 1, output: 1, cache_creation: 0, cache_read: 0, modelo: 'claude-haiku-5-5' }]]) });
    const entrada = comAgente(m, copiaFixture());
    entrada.sessao.modelo = 'claude-opus-5-5'; // armadilha: a fixture é haiku
    const r = estado(m, { agentes: entrada });
    assert.equal(doAgente(r).ctxPct, Math.round((92762 / 200000) * 100));
    assert.equal(r.estado.equipe.lider.modelo, 'haiku');
    const outroDiario = montar({ ...comEventos([['task.iniciada', { task: 'T1', papel: 'implementador' }], ['custo.medicao', { input: 1, output: 1, cache_creation: 0, cache_read: 0, modelo: 'claude-opus-5-5' }]]) });
    const r2 = estado(outroDiario, { agentes: { ...entrada, sessao: { ...entrada.sessao, modelo: 'claude-haiku-5-5' } } });
    assert.equal(r2.estado.equipe.lider.modelo, 'opus');
    assert.equal(doAgente(r2).ctxPct, null, 'o diário diz opus e a fixture é haiku: sem %');
  });

  test('modelo da sessão: sem custo.medicao do orquestrador ⇒ null; só vale o do orquestrador (não o de subagent)', () => {
    const m = montar({ ...comEventos([['custo.medicao', { input: 1, output: 1, cache_creation: 0, cache_read: 0, modelo: 'claude-opus-5-5' }, { agente: 'subagent:aX' }]]) });
    assert.equal(estado(m).estado.equipe.lider.modelo, null);
  });
});

describe('stdin (--agentes)', { timeout: 60_000 }, () => {
  test('stdin-forma-completa (P15): cada campo trocado muda o estado', () => {
    const m = montar({ ...comEventos([['task.iniciada', { task: 'T1', papel: 'implementador' }]]) });
    const base = { sessao: { percent: 40, tokens: 50000, window: 200000, h5: 10, d7: 20, x: 70, notificacao: { ts: new Date(AGORA - 60_000).toISOString() }, pacote: 'galaxia' }, agentes: [{ id: 'a1', type: 'implementador', description: 'T1 implementador', status: 'running' }] };
    const e = (o) => estado(m, { agentes: o }).estado;
    const L = (o) => e(o).equipe.lider;
    assert.equal(L(base).ctx, 40);
    assert.equal(L({ ...base, sessao: { ...base.sessao, percent: 41 } }).ctx, 41);
    assert.equal(L(base).h5, 10);
    assert.equal(L({ ...base, sessao: { ...base.sessao, h5: 11 } }).h5, 11);
    assert.equal(L(base).d7, 20);
    assert.equal(L({ ...base, sessao: { ...base.sessao, d7: 21 } }).d7, 21);
    assert.equal(L(base).x, 70);
    assert.equal(L({ ...base, sessao: { ...base.sessao, x: 55 } }).x, 55);
    assert.equal(e(base).pacote, 'Galáxia distante');
    assert.equal(e({ ...base, sessao: { ...base.sessao, pacote: 'herois' } }).pacote, 'Heróis');
    assert.equal(e(base).notificacao.hora !== undefined, true);
    assert.deepEqual(e({ ...base, sessao: { ...base.sessao, notificacao: { motivo: 'isSent=false' } } }).notificacao, { motivo: 'isSent=false' });
    assert.equal(e({ ...base, sessao: { ...base.sessao, notificacao: null } }).notificacao, null);
    assert.equal(e(base).equipe.vivos, 1);
    assert.equal(e({ ...base, agentes: [] }).equipe.vivos, 0);
    assert.equal(e({ ...base, agentes: [{ ...base.agentes[0], status: 'completed' }] }).equipe.vivos, 0, 'status lido');
    const ag = (o) => e(o).equipe.agentes.find((a) => a.vivo);
    assert.equal(ag(base).task, 'T1');
    assert.equal(ag({ ...base, agentes: [{ ...base.agentes[0], description: 'qualquer coisa' }] }).task, undefined, 'description lida (sem task)');
    assert.equal(ag({ ...base, agentes: [{ ...base.agentes[0], id: 'a1', description: 'T1 implementador' }] }).papel, 'implementador');
    assert.equal(e(base).plano.tasks[0].glifo, '●');
    assert.equal(e({ ...base, agentes: [] }).plano.tasks[0].glifo, '◐', 'sem agente casado a task em voo vira ◐');
    // window: lida pela %
    const comTr = (win) => ({ ...base, sessao: { ...base.sessao, window: win } });
    assert.equal(L(comTr(200000)).ctx, 40);
  });

  test('stdin-modelo-ignorado: `sessao.modelo` não entra no estado', () => {
    const m = montar();
    const a = estado(m, { agentes: { sessao: { modelo: 'claude-opus-5-5' }, agentes: [] } }).estado;
    assert.equal(a.equipe.lider.modelo, null);
  });

  test('stdin: campo numérico não finito ⇒ null; h5/d7 ausentes ⇒ null, nunca 0', () => {
    const m = montar();
    const e = estado(m, { agentes: { sessao: { percent: 'abc', tokens: null, window: Infinity, h5: undefined }, agentes: [] } }).estado;
    assert.equal(e.equipe.lider.ctx, null);
    assert.equal(e.equipe.lider.h5, null);
    assert.equal(e.equipe.lider.d7, null);
    assert.equal(estado(m, { agentes: { sessao: { h5: 0, d7: 0 }, agentes: [] } }).estado.equipe.lider.h5, 0, 'zero real fica zero');
  });

  test('agentes-null-x-vazio: `null` (ou não array) ⇒ vivos null; `[]` ⇒ 0', () => {
    const m = montar();
    assert.equal(estado(m, { agentes: { sessao: {}, agentes: null } }).estado.equipe.vivos, null);
    assert.equal(estado(m, { agentes: { sessao: {} } }).estado.equipe.vivos, null);
    assert.equal(estado(m, { agentes: { sessao: {}, agentes: 'x' } }).estado.equipe.vivos, null);
    assert.equal(estado(m, { agentes: { sessao: {}, agentes: [] } }).estado.equipe.vivos, 0);
    assert.equal(estado(m).estado.equipe.vivos, null, 'sem --agentes');
  });

  test('stdin: item sem id string ou não objeto é descartado; id repetido fica o 1º', () => {
    const m = montar({ ...comEventos([['task.iniciada', { task: 'T1', papel: 'implementador' }]]) });
    const e = estado(m, { agentes: { sessao: {}, agentes: [null, 7, { type: 'x' }, { id: 5 }, { id: 'a1', description: 'T1 implementador', status: 'running' }, { id: 'a1', description: 'sem task', status: 'running' }] } }).estado;
    assert.equal(e.equipe.vivos, 1);
    assert.equal(e.equipe.agentes.find((a) => a.vivo).task, 'T1');
  });

  test('stdin-ausente-x-invalido-x-nao-objeto: três erros distintos, rc 1', () => {
    const m = montar();
    const vazio = cli(m, ['estado', '--agentes'], { input: '' });
    assert.deepEqual([vazio.rc, vazio.json.erro], [1, 'stdin_ausente']);
    const torto = cli(m, ['estado', '--agentes'], { input: '{ não' });
    assert.deepEqual([torto.rc, torto.json.erro], [1, 'stdin_invalido']);
    const array = cli(m, ['estado', '--agentes'], { input: '[1]' });
    assert.deepEqual([array.rc, array.json.erro], [1, 'stdin_invalido']);
    assert.notEqual(torto.json.mensagem, array.json.mensagem);
    assert.throws(() => lerEntradaAgentes('  '), (e) => e.erro === 'stdin_ausente');
    assert.throws(() => lerEntradaAgentes('"x"'), (e) => e.erro === 'stdin_invalido');
  });

  test('sem-agentes-nao-le-stdin: stdin = pipe que nunca fecha, sem --agentes ⇒ termina em < 2 s', async () => {
    const m = montar();
    const t0 = performance.now();
    const p = spawn(process.execPath, [SCRIPT, 'estado'], { cwd: m.repo, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (b) => { out += b; });
    const rc = await new Promise((res) => { p.on('close', res); setTimeout(() => { p.kill('SIGKILL'); }, 8000); });
    p.stdin.destroy();
    assert.equal(rc, 0, out);
    assert.ok(performance.now() - t0 < 2000 + 1500, `demorou ${performance.now() - t0} ms`);
    assert.equal(JSON.parse(out).ok, true);
  });

  test('--agentes pelo CLI real: o JSON do stdin chega ao estado', () => {
    const m = montar({ ...comEventos([['task.iniciada', { task: 'T1', papel: 'implementador' }]]) });
    const r = cli(m, ['estado', '--agentes'], { input: JSON.stringify({ sessao: { percent: 33 }, agentes: [{ id: 'a1', description: 'T1 implementador', status: 'running' }] }) });
    assert.equal(r.rc, 0, r.stdout + r.stderr);
    assert.equal(r.json.estado.equipe.lider.ctx, 33);
    assert.equal(r.json.estado.equipe.vivos, 1);
  });

  test('stdin-agentes-ausente-x-corrompido: pelo CLI real, `nomes` chega ao nome do vivo; fora do contrato ⇒ stdin_invalido, nunca vazio calado (FIEL-3 d)', () => {
    const m = montar({ ...comEventos([['task.iniciada', { task: 'T1', papel: 'implementador' }]]) });
    const agentes = [{ id: 'a1', type: 'general-purpose', description: 'rascunho do plano', status: 'running' }];
    const nomeDe = (r) => r.json.estado.equipe.agentes.find((a) => a.vivo && a.task === undefined)?.nome;
    const sem = cli(m, ['estado', '--agentes'], { input: JSON.stringify({ sessao: {}, agentes }) });
    assert.equal(sem.rc, 0, sem.stdout + sem.stderr);
    const padrao = nomeDe(sem);
    assert.equal(typeof padrao, 'string');
    assert.notEqual(padrao, 'MERRY', 'sem `nomes` o nome vem do pacote, na ordem');
    const com = cli(m, ['estado', '--agentes'], { input: JSON.stringify({ sessao: {}, agentes, nomes: { a1: { nome: 'MERRY', vistoEm: 1 } } }) });
    assert.equal(com.rc, 0, com.stdout + com.stderr);
    assert.equal(nomeDe(com), 'MERRY', 'o nome recebido do mod é repassado ao núcleo');
    for (const ruim of [[], { a1: { nome: 'x minúsculo', vistoEm: 1 } }, { a1: 'MERRY' }]) {
      const r = cli(m, ['estado', '--agentes'], { input: JSON.stringify({ sessao: {}, agentes, nomes: ruim }) });
      assert.deepEqual([r.rc, r.json?.erro], [1, 'stdin_invalido'], JSON.stringify(ruim));
      assert.match(r.json.mensagem, /`nomes` corrompido/);
    }
  });

  test('acoes-e-segundo-plano-pelo-cli-real: a ação ao vivo e o segundo plano do stdin chegam ao AGORA (FIEL-11 b, c)', () => {
    const m = montar({ ...comEventos([['task.iniciada', { task: 'T1', papel: 'implementador' }]]) });
    const entrada = { sessao: {}, agentes: [{ id: 'a1', type: 'implementador', description: 'T1 implementador', status: 'running' }],
      acoes: { a1: { texto: 'lendo 3 arquivos', fonte: 'tool', em: Date.now() } }, /* T35 r.11: ação de 1970 seria agente sem sinal */ segundoPlano: [{ id: 'b1', dono: 'orquestrador', texto: 'build do plugin', desde: 1 }, { id: 'b2', dono: 'a1', texto: 'rodar a suíte', desde: 1, comando: 'npm test' }] };
    const r = cli(m, ['estado', '--agentes'], { input: JSON.stringify(entrada) });
    assert.equal(r.rc, 0, r.stdout + r.stderr);
    const agora = r.json.estado.agora;
    assert.equal(agora.agentes.find((a) => a.task === 'T1')?.acao, 'lendo 3 arquivos');
    // GM-15 T33 (g.11): o painel rotula o shell pelo comando (Teste, Integrando, Aguardando, Comando); `quem` = quem disparou, `task` = a do agente dono
    assert.deepEqual(agora.segundoPlano.map((x) => [x.quem.papel, x.task, x.acao]), [['orquestrador', null, 'Comando'], ['implementador', 'T1', 'Teste']]);
    const sem = cli(m, ['estado', '--agentes'], { input: JSON.stringify({ ...entrada, acoes: undefined, segundoPlano: undefined }) });
    assert.equal(sem.json.estado.agora.agentes.find((a) => a.task === 'T1')?.acao, 'implementando (registrado)');
    assert.deepEqual(sem.json.estado.agora.segundoPlano, []);
  });

  test('x-do-stdin-vence-env e x-env-sem-agentes; inválido ⇒ 50 + aviso', () => {
    const m = montar();
    const env = { GABARITO_POUSO_X: '80' };
    assert.equal(estado(m, { env, agentes: { sessao: { x: 65 }, agentes: [] } }).estado.equipe.lider.x, 65);
    assert.equal(estado(m, { env }).estado.equipe.lider.x, 80, 'sem --agentes o X vem do env');
    assert.equal(estado(m, { env, agentes: { sessao: {}, agentes: [] } }).estado.equipe.lider.x, 80, 'stdin sem x ⇒ env');
    const r = estado(m, { env, agentes: { sessao: { x: 'abc' }, agentes: [] } });
    assert.equal(r.estado.equipe.lider.x, 50);
    assert.ok(r.avisos.some((a) => /inválido/.test(a)));
    assert.equal(estado(m, { env: {} }).estado.equipe.lider.x, 50);
  });
});

describe('diário estável (D-M2)', { timeout: 60_000 }, () => {
  test('diario-vazio-x-ilegivel-x-em-escrita: sem events.* ⇒ estado vazio, rc 0; cadeia quebrada estável ⇒ PAROU diario_invalido, rc 0; instável 3× ⇒ diario_em_escrita rc 1', () => {
    const vazio = montar();
    const r0 = cli(vazio, ['estado']);
    assert.equal(r0.rc, 0);
    assert.equal(r0.json.estado.parar, null);
    assert.equal(r0.json.estado.parado, false);
    assert.deepEqual(r0.json.estado.plano.tasks.map((t) => t.estado), ['pendente', 'pendente']);

    const quebrado = montar({ ...comEventos([...INTEGRAR('T1')]) });
    const arq = join(quebrado.dir, 'events.loop.jsonl');
    const linhas = readFileSync(arq, 'utf8').split('\n').filter(Boolean);
    writeFileSync(arq, `${[linhas[0], linhas[2]].join('\n')}\n`); // pula uma linha: cadeia quebrada
    const r1 = cli(quebrado, ['estado']);
    assert.equal(r1.rc, 0);
    assert.equal(r1.json.estado.parar.motivo, 'diario_invalido');
    assert.equal(r1.json.estado.parado, true);

    let n = 0;
    assert.throws(() => lerDiarioEstavel(vazio.dir, { foto: () => `f${n++}`, dormir: () => {} }), (e) => e.erro === 'diario_em_escrita');
    const emEscrita = estadoDoPainel(vazio.repo, { diario: { foto: () => `f${n++}`, dormir: () => {} } });
    assert.deepEqual([emEscrita.ok, emEscrita.erro], [false, 'diario_em_escrita']);
  });

  test('diario-truncado-estavel-parou: linha final cortada sem \\n com tamanhos estáveis é corrupção real ⇒ PAROU', () => {
    const m = montar({ ...comEventos([...INTEGRAR('T1')]) });
    appendFileSync(join(m.dir, 'events.loop.jsonl'), '{"ts":"2026-11-09T12:00:');
    const r = cli(m, ['estado']);
    assert.equal(r.rc, 0);
    assert.equal(r.json.estado.parar.motivo, 'diario_invalido');
  });

  test('diario-instavel-relê: 1ª leitura "inválida" com o diário mudando ⇒ relê e o estado é normal, sem PAROU', () => {
    const m = montar({ ...comEventos([...INTEGRAR('T1')]) });
    let leituras = 0;
    let fotos = 0;
    let dormiu = 0;
    const diarioDeps = {
      ler: (dir) => {
        leituras++;
        if (leituras === 1) { const e = new Error('events.loop.jsonl, linha 9: não é JSON'); e.erro = 'diario_ilegivel'; throw e; } // linha em gravação
        return diario.ler(dir);
      },
      // 1ª tentativa: o tamanho muda entre antes e depois; as demais, estável
      foto: () => (fotos++ < 2 ? `f${fotos}` : 'estavel'),
      dormir: () => { dormiu++; },
    };
    const r = estadoDoPainel(m.repo, { agoraMs: AGORA, diario: diarioDeps });
    assert.equal(r.ok, true);
    assert.equal(r.estado.parar, null, 'a leitura instável não vira PAROU');
    assert.equal(leituras, 2);
    assert.equal(dormiu, 1);
    assert.equal(r.estado.plano.feitas, 1);
  });

  test('diario-instavel-3x-em-escrita: 3 tentativas, 50 ms entre elas, nenhum PAROU', () => {
    const m = montar({ ...comEventos([...INTEGRAR('T1')]) });
    let n = 0;
    const sonos = [];
    const r = estadoDoPainel(m.repo, { diario: { foto: () => `f${n++}`, dormir: (ms) => sonos.push(ms) } });
    assert.deepEqual([r.ok, r.erro], [false, 'diario_em_escrita']);
    assert.deepEqual(sonos, [50, 50]);
    assert.equal(n, 6, '2 fotos por tentativa, 3 tentativas');
  });

  test('foto real: um evento gravado no meio da leitura muda (nome, tamanho) e dispara a releitura', () => {
    const m = montar({ ...comEventos([...INTEGRAR('T1')]) });
    let primeira = true;
    const r = lerDiarioEstavel(m.dir, {
      dormir: () => {},
      ler: (dir) => {
        const v = diario.ler(dir);
        if (primeira) { primeira = false; ev(m, 'loop.parar', { motivo: 'sem_progresso' }); }
        return v;
      },
    });
    assert.equal(r.eventos.at(-1).tipo, 'loop.parar', 'a 2ª leitura viu o evento novo');
  });
});

/** GM-21 REQ-TIT-1 (DT13): cards em `fluxo.mapeamento.FL1` (origin/HEAD) lidos do checkout; o título do card vale antes do da spec. */
function comCards(cards) {
  const m = montar({ origem: { fluxo: { mapeamento: { FL1: 'docs/cards' } } }, spec: '# PBI-7 Implementation Plan\n\ncorpo\n' });
  mkdirSync(join(m.repo, 'docs', 'cards'), { recursive: true });
  for (const [nome, texto] of Object.entries(cards)) writeFileSync(join(m.repo, 'docs', 'cards', nome), texto);
  return m;
}
const CARD = (id, corpo) => `---\nid: ${id}\nstatus: Em andamento\n---\n\n${corpo}`;

describe('GM-21 T9 título pelo card', { timeout: 60_000 }, () => {
  test('titulo-do-card: o título é o `# ` do card da entrega, não o da spec', () => {
    const m = comCards({ 'a.md': CARD(ENTREGA, '# Login por e-mail\n\ntexto\n'), 'b.md': CARD('GM-99', '# Outro card\n') });
    assert.equal(estado(m).estado.titulo, 'Login por e-mail');
    const sem = montar({ origem: { fluxo: { mapeamento: { FL1: 'docs/cards' } } }, semSpec: true });
    mkdirSync(join(sem.repo, 'docs', 'cards'), { recursive: true });
    writeFileSync(join(sem.repo, 'docs', 'cards', 'a.md'), CARD(ENTREGA, '# Card sem plano\n'));
    assert.equal(estado(sem).estado.titulo, 'Card sem plano', 'vale também sem spec');
  });

  test('titulo-card-ambiguo: 2 cards com o mesmo id ⇒ título da spec e aviso', () => {
    const m = comCards({ 'a.md': CARD(ENTREGA, '# Primeiro\n'), 'b.md': CARD(ENTREGA, '# Segundo\n') });
    const r = estado(m);
    assert.equal(r.estado.titulo, 'PBI-7 Implementation Plan');
    assert.ok(r.avisos.some((a) => /card/.test(a) && a.includes(ENTREGA)), JSON.stringify(r.avisos));
  });

  test('titulo-sem-card-igual: sem card, card sem `# `, card de outro id ou FL1 ausente ⇒ título da spec, sem aviso de card', () => {
    const casos = [
      comCards({}),
      comCards({ 'a.md': CARD(ENTREGA, 'sem titulo\n') }),
      comCards({ 'a.md': CARD('GM-99', '# Outro\n') }),
      montar({ spec: '# PBI-7 Implementation Plan\n' }),
    ];
    for (const m of casos) {
      const r = estado(m);
      assert.equal(r.estado.titulo, 'PBI-7 Implementation Plan');
      assert.ok(!r.avisos.some((a) => /card/.test(a)), JSON.stringify(r.avisos));
    }
  });
});

describe('spec, título, pausa, teto e política', { timeout: 60_000 }, () => {
  test('titulo-do-h1-mesmos-bytes: título do 1º H1 e specSha do MESMO arquivo; H2 e sem H1 ⇒ título null', () => {
    const m = montar({ spec: 'preâmbulo\n\n## não é H1\n# Meu H1 real\n# outro\n' });
    const r = estado(m).estado;
    assert.equal(r.titulo, 'Meu H1 real');
    const sem = montar({ spec: '## só H2\ntexto\n' });
    assert.equal(estado(sem).estado.titulo, null);
  });

  test('specSha: a spec sem aprovação acende "spec aguardando"; com spec.aprovada do sha atual apaga (o sha é o dos bytes)', () => {
    const spec = '# Titulo\n\nbytes exatos\n';
    const m = montar({ spec });
    assert.ok(estado(m).estado.depende.some((d) => d.motivo === 'spec aguardando aprovação'));
    ev(m, 'spec.aprovada', { spec: 'docs/spec.md', sha256: sha256(Buffer.from(spec)) });
    assert.ok(!estado(m).estado.depende.some((d) => d.motivo === 'spec aguardando aprovação'));
    const outro = montar({ spec });
    ev(outro, 'spec.aprovada', { spec: 'docs/spec.md', sha256: sha256(Buffer.from('outra coisa')) });
    assert.ok(estado(outro).estado.depende.some((d) => d.motivo === 'spec aguardando aprovação'), 'sha antigo não aprova');
  });

  test('plano sem spec ⇒ specSha null e título null, sem aviso; spec ausente/fora da raiz ⇒ null com aviso', () => {
    const a = montar({ semSpec: true });
    const ra = estado(a);
    assert.equal(ra.estado.titulo, null);
    assert.ok(!ra.estado.depende.some((d) => /spec aguardando/.test(d.motivo)));
    assert.equal(ra.avisos.filter((x) => /spec/.test(x)).length, 0);
    const b = montar({ plano: { spec: 'docs/nao-existe.md' } });
    const rb = estado(b);
    assert.equal(rb.estado.titulo, null);
    assert.ok(rb.avisos.some((x) => /spec_ausente/.test(x)));
    assert.ok(!rb.estado.depende.some((d) => /spec aguardando/.test(d.motivo)), 'sem sha não acende');
  });

  test('spec-fora-da-raiz-sha-null: `../x.md` e link para fora ⇒ sha null, título null, aviso', () => {
    const m = montar({ plano: { spec: '../fora.md' } });
    writeFileSync(join(m.base, 'fora.md'), '# Fora\n');
    const r = estado(m);
    assert.equal(r.estado.titulo, null);
    assert.ok(r.avisos.some((x) => /spec_fora_da_raiz/.test(x)));
    const n = montar();
    writeFileSync(join(n.base, 'alvo.md'), '# Alvo\n');
    symlinkSync(join(n.base, 'alvo.md'), join(n.repo, 'docs', 'link.md'));
    writeFileSync(join(n.dir, 'plano.json'), JSON.stringify({ entrega: ENTREGA, spec: 'docs/link.md', tasks: [{ id: 'T1', deps: [], arquivos: ['a'] }] }));
    const rn = estado(n);
    assert.equal(rn.estado.titulo, null);
    assert.ok(rn.avisos.some((x) => /spec_fora_da_raiz/.test(x)));
  });

  test('spec vazia ⇒ título null e aviso `spec_vazia`', () => {
    const m = montar({ spec: '' });
    const r = estado(m);
    assert.equal(r.estado.titulo, null);
    assert.ok(r.avisos.some((x) => /spec_vazia/.test(x)));
  });

  test('pausado-no-topo-da-worktree: PAUSAR na raiz principal OU no topo da worktree acende "loop pausado"', () => {
    const m = montar();
    assert.ok(!estado(m).estado.depende.some((d) => d.motivo === 'loop pausado'));
    mkdirSync(join(m.repo, '.harness'), { recursive: true });
    writeFileSync(join(m.repo, '.harness', 'PAUSAR'), '');
    const r = estado(m).estado;
    assert.ok(r.depende.some((d) => d.motivo === 'loop pausado'));
    assert.equal(r.parado, true);
    // worktree: o PAUSAR só no topo dela
    const n = montar();
    const wt = join(n.base, 'wt');
    g(n.repo, 'worktree', 'add', '-q', '-b', 'wt/GM-12-9', wt);
    mkdirSync(join(wt, '.harness'), { recursive: true });
    writeFileSync(join(wt, '.harness', 'PAUSAR'), '');
    const rw = estadoDoPainel(wt, { agoraMs: AGORA });
    assert.equal(rw.ok, true, JSON.stringify(rw));
    assert.ok(rw.estado.depende.some((d) => d.motivo === 'loop pausado'));
    assert.ok(!estado(n).estado.depende.some((d) => d.motivo === 'loop pausado'), 'o principal não tem PAUSAR');
  });

  // GM-32 T18 (REQ-GRD-3, REQ-ESP-1): o CLI lê `.harness/PAUSAR` com a MESMA leitura da guarda (`lerPausa`, `autorDaPausa`) e o diário com `esperasVigentes`. Mutações: gm32-t18.json
  const pausarCom = (raiz, conteudo) => {
    mkdirSync(join(raiz, '.harness'), { recursive: true });
    writeFileSync(join(raiz, '.harness', 'PAUSAR'), typeof conteudo === 'string' ? conteudo : `${JSON.stringify(conteudo)}\n`);
  };
  const HA_10_MIN = '2026-11-09T14:50:00.000Z'; // AGORA = 15:00
  const doOrq = { autor: 'orquestrador', motivo: 'esperando a Sombra', em: HA_10_MIN };
  const ehItemPausa = (d) => d.motivo === 'loop pausado';

  test('pausa-do-orquestrador-nao-e-do-dono (pelo CLI): o arquivo do CLI de pausa (autor orquestrador) vira PAUSADO com quem, motivo e idade e não vai a "depende de você"; o do dono, o sem autor, o vazio e o ilegível vão', () => {
    const o = montar();
    pausarCom(o.repo, doOrq);
    const r = estado(o, { fuso: 'UTC' }).estado;
    assert.deepEqual(r.pausa, { autor: 'orquestrador', motivo: 'esperando a Sombra', idade: 'há 10 min' });
    assert.equal(r.depende.some(ehItemPausa), false);
    assert.equal(r.parado, true);
    for (const preset of ['esquadrao', 'executivo']) {
      assert.match(paraTexto(renderPainel(r, { preset, tema: 'mono', narracao: true, largura: 100 }), 'mono'), /^‖ PAUSADO · orquestrador · esperando a Sombra · há 10 min$/m, preset);
    }
    for (const [nome, conteudo] of [['dono', { ...doOrq, autor: 'dono' }], ['sem autor', { motivo: 'x', em: HA_10_MIN }], ['vazio', ''], ['lixo', '{nao é json'], ['autor torto', { ...doOrq, autor: 'Orquestrador' }], ['sem motivo', { autor: 'orquestrador', em: HA_10_MIN }]]) {
      const m = montar();
      pausarCom(m.repo, conteudo);
      const x = estado(m, { fuso: 'UTC' }).estado;
      assert.equal(x.pausa.autor, 'dono', nome);
      assert.equal(x.depende.some(ehItemPausa), true, nome);
    }
    // o arquivo vazio: PAUSADO do dono sem motivo e sem idade (nada inventado)
    const v = montar();
    pausarCom(v.repo, '');
    assert.deepEqual(estado(v, { fuso: 'UTC' }).estado.pausa, { autor: 'dono', motivo: null, idade: null });
    // sem PAUSAR: nenhum campo
    assert.equal(Object.hasOwn(estado(montar(), { fuso: 'UTC' }).estado, 'pausa'), false);
  });

  test('pausa-do-orquestrador-nao-e-do-dono (worktree e principal): uma pausa do dono em qualquer das duas raízes faz a pausa ser do dono; as duas do orquestrador, dele (a regra da guarda)', () => {
    const n = montar();
    const wt = join(n.base, 'wt');
    g(n.repo, 'worktree', 'add', '-q', '-b', 'wt/GM-12-9', wt);
    pausarCom(wt, doOrq);
    const so = estadoDoPainel(wt, { agoraMs: AGORA, fuso: 'UTC' });
    assert.equal(so.ok, true, JSON.stringify(so));
    assert.equal(so.estado.pausa.autor, 'orquestrador', 'só a da worktree, do orquestrador');
    pausarCom(n.repo, { ...doOrq, autor: 'dono', motivo: 'pausado pelo dono' });
    const dois = estadoDoPainel(wt, { agoraMs: AGORA, fuso: 'UTC' }).estado;
    assert.equal(dois.pausa.autor, 'dono', 'o principal é do dono: basta uma');
    assert.equal(dois.pausa.motivo, 'pausado pelo dono', 'o motivo é o da pausa que decide (a do dono)');
    assert.equal(dois.depende.some(ehItemPausa), true);
    const m = montar();
    const w2 = join(m.base, 'wt2');
    g(m.repo, 'worktree', 'add', '-q', '-b', 'wt/GM-12-8', w2);
    pausarCom(w2, doOrq);
    pausarCom(m.repo, doOrq);
    assert.equal(estadoDoPainel(w2, { agoraMs: AGORA, fuso: 'UTC' }).estado.pausa.autor, 'orquestrador');
    // a do dono na worktree e a do orquestrador no principal: do dono, com o motivo da do dono (a ordem das raízes não decide)
    const k = montar();
    const w3 = join(k.base, 'wt3');
    g(k.repo, 'worktree', 'add', '-q', '-b', 'wt/GM-12-7', w3);
    pausarCom(w3, { autor: 'dono', motivo: 'o dono pausou aqui', em: HA_10_MIN });
    pausarCom(k.repo, doOrq);
    const inv = estadoDoPainel(w3, { agoraMs: AGORA, fuso: 'UTC' }).estado;
    assert.equal(inv.pausa.autor, 'dono');
    assert.equal(inv.pausa.motivo, 'o dono pausou aqui');
    assert.equal(inv.depende.some(ehItemPausa), true);
  });

  test('pausa-ponteiro-ilegivel-e-do-dono-sem-motivo (pausaDoPainel): worktree cujo ponteiro não se lê (EACCES, não ENOENT) com PAUSAR do orquestrador ⇒ pausa do dono, sem motivo e sem instante (o que não se lê não herda o arquivo)', { skip: process.getuid?.() === 0 ? 'root lê qualquer arquivo' : false }, () => {
    // pelo CLI inteiro esse estado nem chega aqui (sem ler o ponteiro o repositório vira `fora`); a regra é da função, que a guarda também usa
    const base = novoTmp('painel pausa ilegivel ');
    const wt = join(base, 'wt');
    mkdirSync(wt, { recursive: true });
    writeFileSync(join(wt, '.git'), `gitdir: ${join(base, 'gitdir')}\n`);
    pausarCom(wt, doOrq);
    const c = { raiz: wt, cwd: wt };
    assert.deepEqual(pausaDoPainel(c), { autor: 'orquestrador', motivo: 'esperando a Sombra', em: HA_10_MIN }, 'premissa: com o ponteiro legível a pausa é a do arquivo (gitdir sem commondir = não é worktree)');
    chmodSync(join(wt, '.git'), 0o000);
    try {
      assert.deepEqual(pausaDoPainel(c), { autor: 'dono', motivo: null, em: null });
    } finally { chmodSync(join(wt, '.git'), 0o644); }
  });

  test('aguardando-com-prazo (pelo CLI): a espera declarada no diário aparece com motivo, ref e a hora do prazo; vencida some; o PAROU anterior a ela não aparece', () => {
    const m = montar({ ...comEventos([...INTEGRAR('T1'), PARAR]) });
    const comParar = estado(m, { fuso: 'UTC' }).estado;
    assert.notEqual(comParar.parar, null, 'premissa: o PAROU do diário aparece sem a espera');
    ev(m, 'espera.declarada', { motivo: 'recurso', ref: 'banco:piloto4', ate: '2026-11-09T15:30:00.000Z', renovacao: 0 });
    const r = estado(m, { fuso: 'UTC' }).estado;
    assert.deepEqual(r.esperas, [{ motivo: 'recurso', ref: 'banco:piloto4', ate: '15:30' }]);
    assert.equal(r.parar, null, 'o PAROU é anterior à espera');
    assert.equal(r.parado, false);
    assert.match(paraTexto(renderPainel(r, { preset: 'esquadrao', tema: 'mono', narracao: true, largura: 100 }), 'mono'), /^◷ AGUARDANDO · recurso · banco:piloto4 · até 15:30$/m);
    const depois = estadoDoPainel(m.repo, { agoraMs: Date.UTC(2026, 10, 9, 15, 30, 0), fuso: 'UTC' }).estado;
    assert.equal(Object.hasOwn(depois, 'esperas'), false, 'o prazo exato já venceu');
    assert.notEqual(depois.parar, null, 'vencida a espera, o PAROU volta');
  });

  test('atencao-sombra-sem-registro: com `fatos` a ATENÇÃO conta consultas sem decisão (FIEL-10 c), com ou sem teto em origin; `sombra.teto` inválido é ignorado sem aviso (GM-15 T36, emenda 22 l.5)', () => {
    const m = montar({ origem: { sombra: { teto: 3 } } });
    for (let i = 0; i < 4; i++) ev(m, 'sombra.consulta', { pergunta_hash: `${i}`.repeat(64).slice(0, 64), task: 'T1' });
    // GM-14 T18: o CLI passa `fatos` ⇒ ATENÇÃO é a da T17 (FIEL-10 c): consultas sem decisão registrada, não o teto (que a FIEL-10 c não lista)
    const r = estado(m).estado;
    assert.deepEqual(r.atencao, ['4 consultas à Sombra sem decisão registrada'], JSON.stringify(r.atencao));
    const sem = montar({ origem: {} });
    for (let i = 0; i < 4; i++) ev(sem, 'sombra.consulta', { pergunta_hash: `${i}`.repeat(64).slice(0, 64), task: 'T1' });
    assert.deepEqual(estado(sem).estado.atencao, ['4 consultas à Sombra sem decisão registrada']);
    const ruim = montar({ origem: { sombra: { teto: 0 } } });
    const rr = estado(ruim);
    assert.ok(!rr.avisos.some((a) => /sombra\.teto|teto/.test(a)), JSON.stringify(rr.avisos));
  });

  test('política e base da origem: rodape.politica e o merge da release usam entrega.politica e entrega.base', () => {
    const m = montar({ origem: { entrega: { politica: 'janela', autonomia: true, base: 'release-x', janela: { dias: [1, 3], inicio: '02:00', fim: '04:00', fuso: 'UTC' }, comandos: { deploy: { argv: ['true'], timeout_s: 5 } } } } });
    assert.equal(estado(m).estado.rodape.politica, 'janela [seg qua]');
    const sem = montar({ origem: {} });
    assert.equal(estado(sem).estado.rodape.politica, 'sob_demanda');
    const ruim = montar({ origem: { entrega: { politica: 'quando-der' } } });
    const rr = estado(ruim);
    assert.equal(rr.estado.rodape.politica, 'sob_demanda');
    assert.ok(rr.avisos.some((a) => /entrega\.politica/.test(a)));
  });

  test('origin ilegível ⇒ aviso (ausente ≠ corrompido)', () => {
    const m = montar({ origem: {} });
    assert.ok(!estado(m).avisos.some((a) => /origin/.test(a)));
    const base = novoTmp('painel orig ');
    const repo = join(base, 'r');
    mkdirSync(repo);
    g(repo, 'init', '-q', '-b', 'feat/GM-12-x');
    g(repo, 'config', 'user.email', 't@t'); g(repo, 'config', 'user.name', 't');
    writeFileSync(join(repo, 'harness.config.json'), '{ quebrado');
    g(repo, 'add', '.'); g(repo, 'commit', '-q', '-m', 'x');
    const bare = join(base, 'o.git'); mkdirSync(bare); g(bare, 'init', '-q', '--bare', '-b', 'feat/GM-12-x');
    g(repo, 'remote', 'add', 'origin', bare); g(repo, 'push', '-q', 'origin', 'feat/GM-12-x'); g(repo, 'remote', 'set-head', 'origin', 'feat/GM-12-x');
    const dir = join(repo, '.harness', 'entregas', 'GM-12');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'plano.json'), JSON.stringify({ entrega: 'GM-12', tasks: [{ id: 'T1', deps: [], arquivos: ['a'] }] }));
    const r = estadoDoPainel(repo, { agoraMs: AGORA });
    assert.equal(r.ok, true);
    assert.ok(r.avisos.some((a) => /origin\/HEAD inválida/.test(a)), JSON.stringify(r.avisos));
  });
});

describe('fuso e pacote', { timeout: 60_000 }, () => {
  test('fuso-invalido-utc-com-aviso: fuso inválido ou ausente ⇒ UTC + aviso; válido vale (a hora do PAROU muda)', () => {
    const m = montar({ ...comEventos([PARAR]) }); // ts 12:00:01 UTC
    const hora = (fuso) => estado(m, { fuso }).estado.parar.hora;
    assert.equal(hora('UTC'), '12:00');
    assert.equal(hora('Asia/Tokyo'), '09/11 21:00', 'Tóquio já está no dia seguinte de AGORA: com data');
    const ruim = estado(m, { fuso: 'Marte/Olimpo' });
    assert.equal(ruim.estado.parar.hora, '12:00');
    assert.ok(ruim.avisos.some((a) => /fuso.*UTC/.test(a)));
    const ausente = estado(m, { fuso: null });
    assert.ok(ausente.avisos.some((a) => /fuso.*UTC/.test(a)));
    assert.ok(!estado(m, { fuso: 'UTC' }).avisos.some((a) => /fuso/.test(a)));
  });

  test('fuso do processo: TZ inválida no CLI real ⇒ UTC + aviso no JSON', () => {
    const m = montar({ ...comEventos([PARAR]) });
    const r = cli(m, ['estado'], { env: { TZ: 'Marte/Olimpo' } });
    assert.equal(r.rc, 0);
    assert.match(r.json.estado.parar.hora, /12:00$/);
    assert.ok(r.json.avisos.some((a) => /fuso.*UTC/.test(a)));
    const tokyo = cli(m, ['estado'], { env: { TZ: 'Asia/Tokyo' } });
    assert.match(tokyo.json.estado.parar.hora, /21:00$/);
  });

  test('pacote: precedência flag > stdin > terra-media; cada um lido', () => {
    const m = montar();
    assert.equal(estado(m).estado.pacote, 'Terra Média');
    assert.equal(estado(m, { agentes: { sessao: { pacote: 'galaxia' }, agentes: [] } }).estado.pacote, 'Galáxia distante');
    assert.equal(estado(m, { pacote: 'herois', agentes: { sessao: { pacote: 'galaxia' }, agentes: [] } }).estado.pacote, 'Heróis');
    assert.equal(estado(m, { pacote: 'hogwarts' }).estado.equipe.lider.nome, 'MINERVA');
  });

  test('pacote-invalido-fabrica-com-aviso: inexistente, inválido e fora da forma ⇒ terra-media + aviso; do usuário em .harness/temas/nomes vale', () => {
    const m = montar();
    const inexistente = estado(m, { pacote: 'nao-existe' });
    assert.equal(inexistente.estado.pacote, 'Terra Média');
    assert.ok(inexistente.avisos.some((a) => /nao-existe.*não existe.*terra-media/.test(a)));
    mkdirSync(join(m.repo, '.harness', 'temas', 'nomes'), { recursive: true });
    writeFileSync(join(m.repo, '.harness', 'temas', 'nomes', 'torto.json'), '{ nao json');
    const torto = estado(m, { pacote: 'torto' });
    assert.equal(torto.estado.pacote, 'Terra Média');
    assert.ok(torto.avisos.some((a) => /torto.*inválido.*não é JSON/.test(a)), JSON.stringify(torto.avisos));
    writeFileSync(join(m.repo, '.harness', 'temas', 'nomes', 'curto.json'), JSON.stringify({ nome: 'Curto', lider: 'A', sabio: 'B', nomes: ['X'] }));
    assert.ok(estado(m, { pacote: 'curto' }).avisos.some((a) => /curto.*inválido/.test(a)));
    writeFileSync(join(m.repo, '.harness', 'temas', 'nomes', 'meu.json'), JSON.stringify({ nome: 'Meu', lider: 'ALFA', sabio: 'BETA', nomes: ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8'] }));
    const meu = estado(m, { pacote: 'meu' });
    assert.equal(meu.estado.pacote, 'Meu');
    assert.equal(meu.estado.equipe.lider.nome, 'ALFA');
    assert.ok(!meu.avisos.some((a) => /meu/.test(a)));
    const stdinRuim = estado(m, { agentes: { sessao: { pacote: '../../x' }, agentes: [] } });
    assert.equal(stdinRuim.estado.pacote, 'Terra Média');
    assert.ok(stdinRuim.avisos.some((a) => /sessao\.pacote/.test(a)));
  });
});

describe('decisão de entrega sem efeito (prepararLeitura)', { timeout: 60_000 }, () => {
  const origemContinua = { entrega: { politica: 'continua', base: 'main', comandos: { deploy: { argv: ['true'], timeout_s: 5 }, smoke: { argv: ['true'], timeout_s: 5 }, rollback: { argv: ['true'], timeout_s: 5 } } } };
  const concluido = [...INTEGRAR('T1'), ...INTEGRAR('T2'), ['ci.resultado', { verde: true, alvo: 'homolog' }]];

  test('preparar-leitura-em-curso-sem-parou: entrega.inicio sem fim + entrega.lock com pid vivo ⇒ sem PAROU; sem o lock ⇒ PAROU', () => {
    const m = montar({ origem: origemContinua, ...comEventos([...concluido, ['producao.acesso', { ambiente: 'prod', acao: 'escrita', alvo: 'entrega:deploy' }], ['entrega.inicio', { politica: 'continua' }]]) });
    fechar(m);
    const semLock = estado(m).estado;
    assert.equal(semLock.parar?.motivo, 'nao_conseguiu', 'lock órfão: produção em estado desconhecido é PAROU');
    writeFileSync(join(m.dir, 'entrega.lock'), `${process.pid} 2026-11-09T12:00:00.000Z\n`);
    const comLock = estado(m).estado;
    assert.equal(comLock.parar, null, 'deploy em curso (pid vivo) não é PAROU');
    assert.equal(comLock.parado, false);
    assert.ok(!estado(m).avisos.some((a) => /decisão de entrega/.test(a)), 'entrega em curso é esperado, não vira aviso');
  });

  test('decisaoEntrega só com `concluir`: tasks incompletas não chamam prepararLeitura (aviso nenhum); concluído com política inválida ⇒ aviso (10c) e sem PAROU', () => {
    const incompleto = montar({ origem: origemContinua, ...comEventos([...INTEGRAR('T1')]) });
    assert.equal(estado(incompleto).avisos.filter((a) => /decisão de entrega/.test(a)).length, 0);
    const afrouxada = montar({ origem: { entrega: { politica: 'janela', base: 'main', janela: { dias: [1], inicio: '02:00', fim: '04:00', fuso: 'UTC' }, comandos: { deploy: { argv: ['true'], timeout_s: 5 } } } }, plano: { politica_entrega: { politica: 'continua', exige_prod: false } }, ...comEventos(concluido) });
    fechar(afrouxada);
    const r = estado(afrouxada);
    assert.equal(r.estado.parar, null);
    assert.ok(r.avisos.some((a) => /decisão de entrega não lida: politica_afrouxada/.test(a)), JSON.stringify(r.avisos));
  });

  test('preparar-leitura-outro-erro-aviso: âncora ou config que impede a leitura ⇒ aviso com o erro, decisaoEntrega null', () => {
    const m = montar({ origem: {}, ...comEventos(concluido) }); // sem entrega.comandos: a decisão diz parar janela_ausente? (política padrão sob_demanda)
    const r = estado(m);
    // sob_demanda ⇒ `subir` não acende nada; o essencial é que a leitura rodou sem escrever
    assert.equal(r.estado.parar, null);
    const antes = hashArvore(join(m.repo, '.harness'));
    estado(m);
    assert.equal(hashArvore(join(m.repo, '.harness')), antes);
  });

  test('release_pr: a decisão da entrega vira "merge da release para <base>" (campo base lido)', () => {
    const m = montar({ origem: { entrega: { politica: 'continua', base: 'release-9', comandos: { deploy: { argv: ['true'], timeout_s: 5 } } } }, ...comEventos(concluido) });
    fechar(m);
    const item = estado(m).estado.depende.find((d) => /merge da release/.test(d.motivo));
    assert.ok(item !== undefined, 'faltam comandos ⇒ release_pr');
    assert.equal(item.motivo, 'merge da release para release-9');
    const sob = montar({ origem: { entrega: { politica: 'sob_demanda', base: 'trunk' } }, ...comEventos(concluido) });
    fechar(sob);
    assert.equal(estado(sob).estado.depende.find((d) => /merge da release/.test(d.motivo))?.motivo, 'merge da release para trunk');
  });

  test('prepararLeitura só com `concluir` (custo): tasks incompletas ⇒ 0 chamadas; concluído ⇒ 1; diário inválido ⇒ 0', () => {
    let chamadas = 0;
    const espia = (cwd, o) => { chamadas++; return prepararLeituraReal(cwd, o); };
    const incompleto = montar({ origem: origemContinua, ...comEventos([...INTEGRAR('T1')]) });
    estado(incompleto, { preparar: espia });
    assert.equal(chamadas, 0);
    const pronto = montar({ origem: origemContinua, ...comEventos(concluido) });
    fechar(pronto);
    estado(pronto, { preparar: espia });
    assert.equal(chamadas, 1);
    const quebrado = montar({ origem: origemContinua, ...comEventos(concluido) });
    fechar(quebrado);
    appendFileSync(join(quebrado.dir, 'events.loop.jsonl'), '{lixo\n');
    estado(quebrado, { preparar: espia });
    assert.equal(chamadas, 1, 'diário inválido não chama');
    const vazio = montar({ origem: origemContinua });
    estado(vazio, { preparar: espia });
    assert.equal(chamadas, 1, 'diário vazio não chama');
  });
});

describe('plano grande e tamanho da saída', { timeout: 60_000 }, () => {
  test('plano com 60 tasks e histórico: o stdout fica abaixo de 4 MiB', () => {
    const tasks = Array.from({ length: 60 }, (_, i) => ({ id: `T${i + 1}`, titulo: `Task número ${i + 1}`, deps: [], arquivos: [`src/t${i + 1}.txt`] }));
    const eventos = [];
    for (let i = 1; i <= 20; i++) eventos.push(...INTEGRAR(`T${i}`));
    const m = montar({ plano: { tasks }, ...comEventos(eventos) });
    const r = cli(m, ['estado']);
    assert.equal(r.rc, 0, r.stdout.slice(0, 300));
    assert.ok(Buffer.byteLength(r.stdout) < 4 * 1024 * 1024);
    assert.equal(r.json.estado.plano.feitas, 20);
  });
});

describe('costura: os CLIs reais do loop alimentam o painel', { timeout: 60_000 }, () => {
  test('costura-loop-modelo-mutacoes (P9): `loop.mjs iniciar` grava `modelo`, `integrar` grava `mutacoes`, e `painel.mjs estado` os mostra', () => {
    const base = novoTmp('painel costura ');
    const repo = join(base, 'repo');
    mkdirSync(repo);
    g(repo, 'init', '-q', '-b', 'feat/GM-12-costura');
    g(repo, 'config', 'user.email', 't@t'); g(repo, 'config', 'user.name', 't'); g(repo, 'config', 'commit.gpgsign', 'false');
    mkdirSync(join(repo, 'src'));
    writeFileSync(join(repo, 'src', 'a.txt'), 'ORIG\n');
    writeFileSync(join(repo, 'src', 't1.txt'), 'x\n');
    writeFileSync(join(repo, 'harness.config.json'), JSON.stringify({ gates: { suites: ["echo '# pass 1'"] }, loop: { slots: 2 } }));
    writeFileSync(join(repo, '.gitignore'), '.harness/entregas/\n.harness/worktrees/\n.harness/capacidade.json\n');
    g(repo, 'add', '-A');
    g(repo, 'commit', '-q', '-m', 'chore: base');
    const dir = join(repo, '.harness', 'entregas', 'GM-12');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'plano.json'), JSON.stringify({ entrega: 'GM-12', tasks: [{ id: 'T1', titulo: 'Primeira', deps: [], arquivos: ['src/t1.txt'], mutacoes: 'mut.json' }] }));
    writeFileSync(join(repo, 'mut.json'), JSON.stringify([{ nome: 'lenta', arquivo: 'src/t1.txt', de: 'x', para: 'y', teste: 'sleep 0.4; test "$(cat src/t1.txt)" = x' }]));
    writeFileSync(join(repo, '.harness', 'capacidade.json'), JSON.stringify({ hostname: 'host-teste', slots_max: 2, rss_pico_mb: 500, tmpdir_mb: 100, cpu_total: 100, load_medido: 1 }));
    const env = { ...process.env, GABARITO_CAP_HOSTNAME: 'host-teste', GABARITO_CAP_CORES: '8', GABARITO_CAP_LOAD1: '0.5', GABARITO_CAP_MEM_MB: '64000', GABARITO_CAP_DISCO_GB: '500', GABARITO_CAP_PESADOS: '0', CLAUDE_CODE_SESSION_ID: 'S1' }; // GM-27 T8: `iniciar` exige a sessão da dona
    delete env.GABARITO_POUSO_X;
    const loop = (args) => {
      const r = spawnSync(process.execPath, [LOOP, ...args], { cwd: repo, encoding: 'utf8', env });
      assert.equal(r.status, 0, `${args.join(' ')}: ${r.stdout}${r.stderr}`);
      return JSON.parse(r.stdout.trim());
    };
    loop(['abrir', 'T1']);
    loop(['iniciar', 'T1', 'implementador']);
    const wt = [join(repo, '.harness', 'worktrees', 'GM-12', 'T1'), join(repo, '.harness', 'worktrees', 'T1')].find((p) => existsSync(p));
    writeFileSync(join(wt, 'src', 't1.txt'), 'x\n');
    g(wt, 'add', 'src/t1.txt'); g(wt, 'commit', '-q', '--allow-empty', '-m', 'feat(GM-12): trabalho');
    loop(['concluir', 'T1']);
    loop(['iniciar', 'T1', 'revisor']);
    loop(['veredito', 'T1', 'APROVADO', '1', '0', '0']);
    const antesIntegrar = JSON.parse(cli({ repo }, ['estado']).stdout);
    assert.equal(antesIntegrar.estado.plano.tasks[0].modelo, 'opus', 'o modelo do revisor (última task.iniciada) sai de `loop.mjs iniciar`');
    loop(['integrar', 'T1']);
    const r = cli({ repo }, ['estado']);
    assert.equal(r.rc, 0, r.stdout + r.stderr);
    assert.equal(r.json.estado.plano.tasks[0].estado, 'integrada');
    assert.equal(r.json.estado.qualidade.mortas, 1, '`integrar` grava mutacoes {total:1, mortas:1}');
    assert.equal(r.json.estado.plano.feitas, 1);
  });
});

// ─────────────────────────────────────────────────────────────── GM-14 T18 (REQ-GLB-1, FIEL-10 b/e, D-P13)

/**
 * Repositório SEM plano por padrão: specs em `docs/superpowers/specs/<nome>` com `PBI:` no cabeçalho e `secoes` linhas `## `. `planos`: `{ID: [tasks]}`.
 * Eventos por `evEm(m, id|null, tipo, dados, extras)` (`null` = `_sem-id`).
 */
function repoT18({ branch = 'feat/GM-12-painel', specs = [], planos = {}, ledger = [], origem } = {}) {
  const base = novoTmp('painel t18 ');
  const repo = join(base, 'repo com espaço');
  mkdirSync(repo);
  g(repo, 'init', '-q', '-b', branch);
  g(repo, 'config', 'user.email', 't@t.test'); g(repo, 'config', 'user.name', 't'); g(repo, 'config', 'commit.gpgsign', 'false');
  writeFileSync(join(repo, 'README.md'), 'x\n');
  if (specs.length > 0) mkdirSync(join(repo, 'docs', 'superpowers', 'specs'), { recursive: true });
  for (const s of specs) {
    writeFileSync(join(repo, 'docs', 'superpowers', 'specs', s.nome), `# ${s.titulo}\n\n${s.pbi === null ? '' : `PBI: ${s.pbi}\n`}\n${'## seção\n\ntexto\n\n'.repeat(s.secoes)}`);
  }
  for (const id of ledger) { mkdirSync(join(repo, 'docs', 'ledgers'), { recursive: true }); writeFileSync(join(repo, 'docs', 'ledgers', `${id}.md`), `# ${id}\n`); }
  if (origem !== undefined) writeFileSync(join(repo, 'harness.config.json'), JSON.stringify(origem));
  g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'inicio');
  if (origem !== undefined) {
    const bare = join(base, 'origin.git');
    mkdirSync(bare);
    g(bare, 'init', '-q', '--bare', '-b', branch);
    g(repo, 'remote', 'add', 'origin', bare);
    g(repo, 'push', '-q', 'origin', branch);
    g(repo, 'remote', 'set-head', 'origin', branch);
  }
  for (const [id, tasks] of Object.entries(planos)) {
    mkdirSync(join(repo, '.harness', 'entregas', id), { recursive: true });
    writeFileSync(join(repo, '.harness', 'entregas', id, 'plano.json'), JSON.stringify({ entrega: id, tasks: tasks.map((t) => ({ id: t, deps: [], arquivos: [`src/${t}.txt`] })) }));
  }
  return { base, repo, seq: 0 };
}
const dirDe = (m, id) => join(m.repo, '.harness', 'entregas', id ?? '_sem-id');
function evEm(m, id, tipo, dados, { sessao = 'loop', ts, agente = 'orquestrador' } = {}) {
  m.seq += 1;
  const r = diario.append(dirDe(m, id), sessao, { ts: ts ?? new Date(Date.UTC(2026, 10, 9, 12, 0, m.seq)).toISOString(), autor: 't@t.test', sessao, agente, tipo, dados });
  assert.ok(r.ok && r.gravado === 'evento', `preparo: ${tipo} não gravado: ${JSON.stringify(r)}`);
}
const integrarEm = (m, id, t, extras) => { for (const [tipo, dados] of INTEGRAR(t)) evEm(m, id, tipo, dados, extras); };
const SPEC12 = { nome: '2026-11-12-gm12.md', pbi: 'GM-12', titulo: 'Painel da GM-12', secoes: 2 };
const medirJson = (m, corpo) => writeFileSync(join(m.repo, '.harness', 'painel-medir.json'), typeof corpo === 'string' ? corpo : JSON.stringify(corpo));
const textoDe = (m, args = []) => { const s = []; assert.equal(main(['texto', ...args], m.repo, IO({ saida: (t) => s.push(t) })), 0); return s.join(''); };
/** Caminhos e bytes de `.harness/` (o `find .harness` do plano): o painel nunca cria, apaga nem muda nada. */
function findHarness(m) {
  const out = [];
  const anda = (d) => { if (!existsSync(d)) return; for (const n of readdirSync(d).sort()) { const p = join(d, n); const st = statSync(p); out.push(`${p.slice(m.repo.length)}:${st.isDirectory() ? 'd' : sha256(readFileSync(p))}`); if (st.isDirectory()) anda(p); } };
  anda(join(m.repo, '.harness'));
  return out;
}

describe('T18: painel.mjs estado em toda fase, fora do loop', { timeout: 120_000 }, () => {
  test('sem-plano-fase-zero-sem-loop: spec com PBI e sem plano.json ⇒ rc 0, FASE 3 de 7 pela trilha; nunca `sem_loop` nem `plano_ausente` (M-T18a)', () => {
    const m = repoT18({ specs: [SPEC12] });
    const r = cli(m, ['estado']);
    assert.equal(r.rc, 0, r.stdout + r.stderr);
    assert.doesNotMatch(r.stdout, /sem_loop|plano_ausente|entrega_nao_inferida/);
    const e = r.json.estado;
    assert.deepEqual([e.modo, e.id, e.pronto, e.umaLinha, e.titulo], ['entrega', 'GM-12', null, null, 'Painel da GM-12']);
    assert.deepEqual([e.fase.numero, e.fase.marcas.join(''), e.fase.progresso], [3, '✓✓●○○○○', 'spec com 2 seções · falta aprovar']);
    assert.deepEqual(e.fontesFalhas, []);
    assert.ok(e.depende.some((i) => i.motivo === 'aprovar a spec da GM-12'), JSON.stringify(e.depende));
    const t = cli(m, ['texto']);
    assert.equal(t.rc, 0, t.stdout);
    assert.match(t.stdout, /^fase não medida · spec com 2 seções · falta aprovar · ✓ ideia › ✓ spec › ● /m);
    assert.match(textoDe(m, ['--largura', '200']), /^fase não medida · spec com 2 seções · falta aprovar · ✓ ideia › ✓ spec › ● aprovação › ○ plano › ○ execução › ○ PR › ○ uso$/m);
    assert.doesNotMatch(t.stdout, /sem loop|sem_loop/);
    // spec aprovada pelo sha REAL dos bytes ⇒ fase 4 (o sha vem de lerSpecs, não inventado)
    const bytes = readFileSync(join(m.repo, 'docs', 'superpowers', 'specs', SPEC12.nome));
    evEm(m, 'GM-12', 'spec.aprovada', { spec: `docs/superpowers/specs/${SPEC12.nome}`, sha256: sha256(bytes) });
    const e4 = cli(m, ['estado']).json.estado;
    assert.deepEqual([e4.fase.numero, e4.trilha.mudouDepois], [4, false]);
  });

  test('sem entrega e sem nada no diário: branch main ⇒ modo projeto e 1 linha `GABARITO · sem entrega em curso`', () => {
    const v = repoT18({ branch: 'main' });
    const r = cli(v, ['estado']);
    assert.equal(r.rc, 0, r.stdout);
    assert.deepEqual([r.json.estado.modo, r.json.estado.umaLinha], ['projeto', { ultima: null }]);
    assert.equal(cli(v, ['texto']).stdout, 'GABARITO · sem entrega em curso\n');
    assert.deepEqual(findHarness(v), [], 'nada criado em .harness/');
  });

  test('fora-de-repo: rc 0, modo fora, texto `GABARITO · fora de um projeto` em 1 linha; nada criado', () => {
    const d = novoTmp('painel fora ');
    const r = cli({ repo: d }, ['estado']);
    assert.equal(r.rc, 0, r.stdout + r.stderr);
    assert.equal(r.json.ok, true);
    assert.equal(r.json.estado.modo, 'fora');
    const t = cli({ repo: d }, ['texto']);
    assert.equal(t.rc, 0);
    assert.equal(t.stdout, 'GABARITO · fora de um projeto\n');
    assert.deepEqual(readdirSync(d), []);
  });

  // GM-28 T4 (REQ-MIU-1, `git-parado-no-painel`): com o git parado (licença do Xcode) o painel não cai: mostra o mesmo de antes da T4 (modo fora, 1 linha), com a causa no aviso.
  test('git-parado-no-painel: git falso da licença ⇒ estado rc 0, modo fora, a causa nos avisos; texto em 1 linha; nada criado', () => {
    const m = montar({});
    const bin = join(novoTmp('painel git parado '), 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'git'), `#!/bin/sh\nprintf '%s\\n' 'Agreeing to the Xcode/iOS license requires admin privileges, please run “sudo xcodebuild -license” and then retry this command.' >&2\nexit 69\n`, { mode: 0o755 });
    const env = { PATH: `${bin}:${process.env.PATH}` };
    const antes = hashArvore(m.repo);
    const r = cli(m, ['estado'], { env });
    assert.equal(r.rc, 0, r.stdout + r.stderr);
    assert.equal(r.json.ok, true);
    assert.equal(r.json.estado.modo, 'fora');
    assert.equal(r.json.avisos.length, 1, JSON.stringify(r.json.avisos));
    assert.match(r.json.avisos[0], /^o git não roda \(Agreeing to the Xcode\/iOS license requires admin privileges.*sudo xcodebuild -license.*; nada foi feito$/, 'o aviso leva a causa e a saída inteiras');
    const t = cli(m, ['texto'], { env });
    assert.equal(t.rc, 0, t.stdout + t.stderr);
    assert.equal(t.stdout, 'GABARITO · fora de um projeto\n');
    assert.equal(hashArvore(m.repo), antes, 'o painel só lê');
    // pasta que não é repositório: o mesmo modo, sem aviso de git
    const d = novoTmp('painel fora git ');
    const fora = cli({ repo: d }, ['estado']);
    assert.equal(fora.json.estado.modo, 'fora');
    assert.deepEqual(fora.json.avisos, []);
  });

  // GM-28 T4 r3 (REQ-MIU-1, 2º ponto de leitura do git, `checkoutDaSessao`): o git que roda e falha só em `--show-toplevel` (licença do Xcode) não derruba o painel:
  // diário e plano da raiz principal, causa no aviso, as specs como fonte não lida e NUNCA as da raiz principal no lugar. Outro erro recusa, como antes.
  const gitSoNoTopo = (rotulo, saidaDoTopo) => {
    const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
    const bin = join(novoTmp(rotulo), 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase "$*" in *--show-toplevel*) ${saidaDoTopo};; *) exec '${real}' "$@";; esac\n`, { mode: 0o755 });
    return { PATH: `${bin}:${process.env.PATH}` };
  };

  test('git-parado-so-no-checkout-painel-segue: git que falha só em --show-toplevel com a licença ⇒ ok, diário e plano da principal, causa em 1 linha no aviso, specs fora (fonte não lida, título null), nunca as da principal', () => {
    const m = repoT18({ branch: 'feat/GM-12-painel', specs: [SPEC12], planos: { 'GM-12': ['T1'] } });
    const com = cli(m, ['estado']);
    assert.equal(com.json.estado.titulo, SPEC12.titulo, 'preparo: com o git são, a spec da principal dá o título');
    assert.deepEqual(com.json.estado.fontesFalhas, []);
    const env = gitSoNoTopo('painel git so no topo ', `printf '%s\\n' 'Agreeing to the Xcode/iOS license requires admin privileges, please run “sudo xcodebuild -license” and then retry this command.' >&2; exit 69`);
    const antes = hashArvore(m.repo);
    const r = cli(m, ['estado'], { env });
    assert.equal(r.rc, 0, r.stdout + r.stderr);
    assert.equal(r.json.ok, true, r.stdout);
    assert.equal(r.json.estado.modo, 'entrega', 'o 1º ponto leu o git: o painel é o da entrega, não o `fora`');
    assert.equal(r.json.estado.id, 'GM-12');
    assert.deepEqual(r.json.estado.fontesFalhas, ['as specs']);
    assert.equal(r.json.estado.titulo, null, 'a spec da principal não entra no lugar da do checkout');
    assert.equal(r.json.avisos.length, 1, JSON.stringify(r.json.avisos));
    assert.match(r.json.avisos[0], /^o git não roda \(Agreeing to the Xcode\/iOS license requires admin privileges.*sudo xcodebuild -license.*; nada foi feito$/);
    assert.doesNotMatch(r.json.avisos[0], /\n/, 'a causa em 1 linha');
    assert.equal(hashArvore(m.repo), antes, 'o painel só lê');
  });

  test('git-parado-so-no-checkout-painel-com-plano: plano com `spec` e git parado só no checkout ⇒ a spec não se lê da principal: título null e nenhum aviso de spec além da causa do git', () => {
    const m = montar({ plano: { spec: 'docs/spec.md' } });
    assert.equal(cli(m, ['estado']).json.estado.titulo, 'Título da spec', 'preparo: com o git são a spec do plano dá o título');
    const r = cli(m, ['estado'], { env: gitSoNoTopo('painel git so no topo plano ', `printf '%s\\n' 'sudo xcodebuild -license' >&2; exit 69`) });
    assert.equal(r.rc, 0, r.stdout + r.stderr);
    assert.equal(r.json.ok, true, r.stdout);
    assert.equal(r.json.estado.titulo, null);
    assert.equal(r.json.avisos.length, 1, JSON.stringify(r.json.avisos));
    assert.match(r.json.avisos[0], /^o git não roda \(sudo xcodebuild -license\)/);
    assert.ok(r.json.estado.fontesFalhas.includes('as specs'), JSON.stringify(r.json.estado.fontesFalhas));
  });

  test('git-parado-so-no-checkout-painel-recusa-outro-erro: o git imprime pasta que não existe em --show-toplevel ⇒ recusa com o erro do fs (erro_interno), sem dizer git_indisponivel nem "não é um repositório"', () => {
    const m = repoT18({ branch: 'feat/GM-12-painel', specs: [SPEC12] });
    const r = cli(m, ['estado'], { env: gitSoNoTopo('painel checkout fantasma ', `echo '/nao/existe/checkout'`) });
    assert.equal(r.json?.ok, false, r.stdout + r.stderr);
    assert.equal(r.json.erro, 'erro_interno');
    assert.match(r.json.mensagem, /ENOENT.*'\/nao'/);
    assert.doesNotMatch(r.stdout, /git_indisponivel|o git não roda|o git recusou|não é um repositório/);
  });

  test('git-parado-so-no-checkout-painel-recusa-fora-de-repo: o git diz "não é um repositório" só em --show-toplevel ⇒ recusa com fora_de_repo, sem aviso de git parado', () => {
    const m = repoT18({ branch: 'feat/GM-12-painel', specs: [SPEC12] });
    const r = cli(m, ['estado'], { env: gitSoNoTopo('painel toplevel fora de repo ', `printf '%s\\n' 'fatal: not a git repository (or any of the parent directories): .git' >&2; exit 128`) });
    assert.equal(r.json?.ok, false, r.stdout + r.stderr);
    assert.equal(r.json.erro, 'fora_de_repo');
    assert.doesNotMatch(r.stdout, /git_indisponivel|o git não roda/);
  });

  test('git-parado-so-no-checkout-painel-cwd-em-dot-git: cwd dentro de .git (o git roda e recusa) ⇒ ok com o aviso "o git recusou" (1º ponto), nunca o da licença', () => {
    const m = repoT18({ branch: 'feat/GM-12-painel', specs: [SPEC12] });
    const r = cli(m, ['estado'], { cwd: join(m.repo, '.git') });
    assert.equal(r.rc, 0, r.stdout + r.stderr);
    assert.equal(r.json.ok, true, r.stdout);
    assert.equal(r.json.avisos.length, 1, JSON.stringify(r.json.avisos));
    assert.match(r.json.avisos[0], /^o git recusou \(fatal: this operation must be run in a work tree\); .*nada foi feito$/);
    assert.doesNotMatch(r.stdout, /o git não roda|sudo xcodebuild/, 'o git rodou: não é a licença');
  });

  test('head-destacado-uma-linha: HEAD solto, sem entrega ⇒ 1 linha com a última entrega (ts mais recente fora de `_*`) e o estado em palavras', () => {
    const m = repoT18({ branch: 'feat/GM-7-x', planos: { 'GM-7': ['T1', 'T2'], 'GM-5': ['T1'] } });
    evEm(m, 'GM-5', 'nota', { tipo: 'ideia', texto: 'antiga' }, { ts: '2026-11-01T10:00:00.000Z' });
    integrarEm(m, 'GM-7', 'T1');
    evEm(m, null, 'fato.medido', { chave: 'branch', fonte: 'git', valor: { nome: 'main' } }, { ts: '2026-11-30T10:00:00.000Z' }); // mais novo, mas em _sem-id
    g(m.repo, 'checkout', '-q', '--detach');
    const r = cli(m, ['estado']);
    assert.equal(r.rc, 0, r.stdout);
    const e = r.json.estado;
    assert.equal(e.modo, 'projeto');
    assert.deepEqual(e.umaLinha, { ultima: { id: 'GM-7', estado: '1 de 2 tasks integradas' } });
    assert.equal(e.trilha.ultimaConhecida, 'GM-7');
    // GM-15 T32 (emenda 4): a linha única segue 1 linha e é a ÚLTIMA; o projeto (GM-5 e GM-7, 2 entregas) vem acima dela
    const txt = cli(m, ['texto']).stdout.trimEnd().split('\n');
    assert.equal(txt.at(-1), 'GABARITO · sem entrega em curso · última: GM-7 (1 de 2 tasks integradas)');
    assert.match(txt[0], /^PROJETO /);
    assert.equal(txt.filter((l) => /^GABARITO/.test(l)).length, 1);
    // GM-5 passa a ser a mais recente ⇒ a linha muda (a regra é o ts, não a ordem das pastas)
    evEm(m, 'GM-5', 'nota', { tipo: 'ideia', texto: 'nova' }, { ts: '2026-11-20T10:00:00.000Z' });
    assert.deepEqual(cli(m, ['estado']).json.estado.umaLinha, { ultima: { id: 'GM-5', estado: '0 de 1 tasks integradas' } });
    integrarEm(m, 'GM-5', 'T1', { ts: '2026-11-21T10:00:00.000Z' });
    assert.deepEqual(cli(m, ['estado']).json.estado.umaLinha, { ultima: { id: 'GM-5', estado: 'tasks todas integradas' } });
  });

  test('estado-byte-a-byte-igual: 3 chamadas de estado e de texto dão os mesmos bytes; `.harness/` igual antes e depois (nem painel-medir.json)', () => {
    const m = repoT18({ specs: [SPEC12], planos: { 'GM-12': ['T1', 'T2'] } });
    integrarEm(m, 'GM-12', 'T1');
    evEm(m, null, 'nota', { tipo: 'ideia', texto: 'fora da entrega' });
    const antes = findHarness(m);
    const status = g(m.repo, 'status', '--porcelain');
    const estados = [1, 2, 3].map(() => { const s = []; assert.equal(main(['estado'], m.repo, IO({ saida: (t) => s.push(t) })), 0); return s.join(''); });
    const textos = [1, 2, 3].map(() => textoDe(m));
    assert.equal(new Set(estados).size, 1);
    assert.equal(new Set(textos).size, 1);
    for (let i = 0; i < 3; i++) assert.equal(cli(m, ['estado']).rc, 0);
    assert.deepEqual(findHarness(m), antes);
    assert.equal(existsSync(join(m.repo, '.harness', 'painel-medir.json')), false);
    assert.equal(g(m.repo, 'status', '--porcelain'), status);
    // DP-1 (sombra-dp.md:95 ataque 1): com um painel-medir.json VELHO presente, o estado o lê e não o reescreve (bytes e mtime iguais)
    const velho = '{"GM-12":{"gh":"ok","em":"2026-01-01T00:00:00.000Z"},"_sem-id":{"gh":"falhou","em":"2026-01-01T00:00:00.000Z"}}';
    medirJson(m, velho);
    const arq = join(m.repo, '.harness', 'painel-medir.json');
    const mtime = statSync(arq).mtimeMs;
    const antesV = findHarness(m);
    const statusV = g(m.repo, 'status', '--porcelain');
    const estadosV = [1, 2, 3].map(() => { const s = []; assert.equal(main(['estado'], m.repo, IO({ saida: (t) => s.push(t) })), 0); return s.join(''); });
    assert.equal(new Set(estadosV).size, 1);
    assert.equal(new Set([1, 2, 3].map(() => textoDe(m))).size, 1);
    for (let i = 0; i < 3; i++) assert.equal(cli(m, ['estado']).rc, 0);
    assert.deepEqual(findHarness(m), antesV);
    assert.equal(readFileSync(arq, 'utf8'), velho);
    assert.equal(statSync(arq).mtimeMs, mtime);
    assert.equal(g(m.repo, 'status', '--porcelain'), statusV);
  });

  test('medir-json-ausente-x-corrompido: ausente ⇒ gh nunca, sem falha; corrompido ⇒ fonte que falhou; `falhou` da entrega ⇒ PR `?` e "o GitHub"', () => {
    const m = repoT18({ specs: [SPEC12], planos: { 'GM-12': ['T1'] } });
    integrarEm(m, 'GM-12', 'T1');
    const ler = () => cli(m, ['estado']).json.estado;
    const nada = ler();
    assert.deepEqual([nada.trilha.marcas[5], nada.fontesFalhas], ['●', []]);
    assert.ok(!nada.depende.some((i) => /não consegui ler/.test(i.motivo)), JSON.stringify(nada.depende));
    medirJson(m, '{ corrompido');
    const c = ler();
    assert.deepEqual([c.trilha.marcas[5], c.fontesFalhas], ['●', ['o registro de medição do painel']]);
    assert.ok(c.depende.some((i) => i.motivo === 'depende de você: ? (não consegui ler o registro de medição do painel)'), JSON.stringify(c.depende));
    assert.ok(!c.depende.some((i) => i.motivo === 'nada depende de você'));
    medirJson(m, '[1,2]');
    assert.deepEqual(ler().fontesFalhas, ['o registro de medição do painel'], 'JSON que não é objeto também é corrompido');
    medirJson(m, { 'GM-12': { gh: 'falhou', em: '2026-11-09T12:00:00.000Z' } });
    const f = ler();
    assert.deepEqual([f.trilha.marcas[5], f.trilha.motivos[5], f.fontesFalhas], ['?', 'não consegui conferir o pedido de revisão', ['o GitHub']]);
    assert.match(textoDe(m), /não consegui ler o GitHub/);
    medirJson(m, { 'GM-12': { gh: 'ok', em: '2026-11-09T12:00:00.000Z' }, '_sem-id': { gh: 'falhou', em: '2026-11-09T12:00:00.000Z' } });
    const ok = ler();
    assert.deepEqual([ok.trilha.marcas[5], ok.fontesFalhas], ['●', []], 'a chave é a da entrega: `_sem-id` falho não contamina a GM-12');
    medirJson(m, { 'GM-12': { gh: 'talvez' } });
    assert.deepEqual(ler().fontesFalhas, ['o registro de medição do painel'], 'gh fora de ok|falhou é registro corrompido');
  });

  test('fontes-falhas-no-estado: specs ilegíveis e diário de outra entrega ilegível ⇒ nomes naturais em fontesFalhas, o DEPENDE nunca diz "nada"', () => {
    const m = repoT18({ branch: 'main', specs: [SPEC12], planos: { 'GM-5': ['T1'] } });
    evEm(m, 'GM-5', 'nota', { tipo: 'ideia', texto: 'x' });
    const dirSpecs = join(m.repo, 'docs', 'superpowers', 'specs');
    const base0 = cli(m, ['estado']).json.estado;
    assert.deepEqual(base0.fontesFalhas, []);
    execFileSync('chmod', ['000', dirSpecs]);
    try {
      const e = cli(m, ['estado']).json.estado;
      assert.deepEqual(e.fontesFalhas, ['as specs']);
      assert.ok(e.depende.some((i) => i.motivo === 'depende de você: ? (não consegui ler as specs)'), JSON.stringify(e.depende));
      assert.equal(e.umaLinha, null, 'com fonte que falhou não é "sem entrega em curso" em 1 linha: o DEPENDE mostra o ?');
      assert.match(textoDe(m), /não consegui ler as specs/);
      assert.doesNotMatch(textoDe(m), /specs ilegiveis|specs_ilegiveis|painel medir/);
    } finally { execFileSync('chmod', ['755', dirSpecs]); }
    // diário de outra entrega corrompido (ultimas): falha nomeada, nunca lista vazia
    appendFileSync(join(dirDe(m, 'GM-5'), 'events.loop.jsonl'), '{ linha quebrada\n');
    const d = cli(m, ['estado']).json.estado;
    assert.deepEqual(d.fontesFalhas, ['o diário da GM-5']);
    assert.ok(d.depende.some((i) => i.motivo === 'depende de você: ? (não consegui ler o diário da GM-5)'), JSON.stringify(d.depende));
  });

  test('ultimas-1-ponto-por-evento: `ultimas` dá a última conhecida pelo ts (fora de `_*`), igual ao `responder.mjs`', () => {
    const m = repoT18({ branch: 'main', planos: { 'GM-9': ['T1'] } });
    evEm(m, 'GM-9', 'nota', { tipo: 'ideia', texto: 'a' }, { ts: '2026-11-02T00:00:00.000Z' });
    evEm(m, 'GM-8', 'nota', { tipo: 'ideia', texto: 'b' }, { ts: '2026-11-05T00:00:00.000Z' });
    evEm(m, '_x', 'nota', { tipo: 'ideia', texto: 'c' }, { ts: '2026-11-09T00:00:00.000Z' });
    const e = cli(m, ['estado']).json.estado;
    assert.equal(e.trilha.ultimaConhecida, 'GM-8');
    assert.deepEqual(e.umaLinha, { ultima: { id: 'GM-8', estado: null } }, 'sem plano.json ⇒ estado null (não inventado)');
  });

  test('sessao-do-stdin-chega-a-trilha: a pergunta (b) só abre com o `session_id` do mod no stdin', () => {
    const m = repoT18({ branch: 'feat/GM-12-painel' });
    evEm(m, 'GM-12', 'fato.medido', { chave: 'branch', fonte: 'git', valor: { nome: 'feat/GM-12-painel' } }, { sessao: 's1' });
    const sem = cli(m, ['estado', '--agentes'], { input: JSON.stringify({ sessao: {}, agentes: [] }) }).json.estado;
    const com = cli(m, ['estado', '--agentes'], { input: JSON.stringify({ session_id: 's1', sessao: {}, agentes: [] }) }).json.estado;
    assert.equal(sem.pergunta, null);
    assert.equal(com.pergunta?.gatilho, 'b', JSON.stringify(com.pergunta));
    assert.match(com.pergunta.id, /^s1:/);
    const aninhado = cli(m, ['estado', '--agentes'], { input: JSON.stringify({ sessao: { session_id: 's1' }, agentes: [] }) }).json.estado;
    assert.equal(aninhado.pergunta?.id, com.pergunta.id, '`sessao.session_id` vale como no `medir`');
  });

  test('regex-sessao-painel: `sessaoDoMod` aceita a mesma forma do `medir` (SESSAO_RE): das 5 entradas do T0 só `abc-123` vale; `sessao.session_id` aninhado também', () => {
    const forma = /^[A-Za-z0-9._-]{1,128}$/;
    const entradas = ['abc-123', 'a b', '../x', 'x'.repeat(200), 'a:b'];
    assert.deepEqual(entradas.map((s) => sessaoDoMod({ session_id: s })), ['abc-123', null, null, null, null]);
    for (const s of entradas) assert.equal(sessaoDoMod({ session_id: s }) !== null, forma.test(s), `mesma decisão da forma do medir: ${s.slice(0, 12)}`);
    assert.equal(sessaoDoMod({ sessao: { session_id: 'abc-123' } }), 'abc-123');
    assert.equal(sessaoDoMod({ sessao: { session_id: 'a b' } }), null);
    for (const ruim of [undefined, null, {}, { session_id: 7 }, { session_id: '' }]) assert.equal(sessaoDoMod(ruim), null);
  });

  test('cli-sem-agentes-sem-nomes-nem-traco: `painel.mjs texto` real sem --agentes ⇒ AGORA em 1 linha e nenhum nome sorteado', () => {
    const m = repoT18({ specs: [SPEC12], planos: { 'GM-12': ['T1', 'T2'] } });
    integrarEm(m, 'GM-12', 'T1');
    evEm(m, 'GM-12', 'task.iniciada', { task: 'T2', papel: 'implementador' });
    const t = cli(m, ['texto']);
    assert.equal(t.rc, 0, t.stdout);
    // GM-15 T29 (desenho do E4): a seção EQUIPE é 1 linha só
    assert.match(t.stdout, /^EQUIPE · agentes e contexto: medidos só no painel da sessão$/m);
    assert.doesNotMatch(t.stdout, /GANDALF|ELROND|ARAGORN|LEGOLAS|agentes —|ctx|tok |\b5h\b|7d/);
    assert.match(t.stdout, /^PLANO {3}▰+▱+ {2}50% {2}1\/2 tasks/m);
  });

  test('spec-na-worktree-da-sessao (DP-3 aj. 4; sombra-dp.md:95 ataque 2): principal em outra branch sem a spec, spec só na worktree ⇒ a FASE do painel vê a spec do checkout da sessão, com o mesmo sha que o `medir` grava', () => {
    const m = repoT18({ branch: 'main', origem: {} }); // T60 (emenda 71): o medir só grava com onboarding
    const wt = join(m.base, 'wt da sessão');
    g(m.repo, 'worktree', 'add', '-q', '-b', 'feat/GM-12-painel', wt);
    mkdirSync(join(wt, 'docs', 'superpowers', 'specs'), { recursive: true });
    const arq = join(wt, 'docs', 'superpowers', 'specs', SPEC12.nome);
    writeFileSync(arq, `# ${SPEC12.titulo}\n\nPBI: GM-12\n\n${'## seção\n\ntexto\n\n'.repeat(2)}`);
    g(wt, 'add', '-A'); g(wt, 'commit', '-q', '-m', 'spec');
    assert.equal(existsSync(join(m.repo, 'docs', 'superpowers', 'specs', SPEC12.nome)), false, 'preparo: a principal não tem a spec');
    const r = estadoDoPainel(wt, { agoraMs: AGORA });
    assert.equal(r.ok, true, JSON.stringify(r));
    const e = r.estado;
    assert.deepEqual([e.modo, e.id, e.titulo, e.fase?.numero, e.fase?.progresso], ['entrega', 'GM-12', SPEC12.titulo, 3, 'spec com 2 seções · falta aprovar']);
    // o `medir` no mesmo checkout grava a spec com o sha dos MESMOS bytes; aprovado por esse sha ⇒ fase 4 sem "mudou depois"
    const rodar = (cmd, args, o) => (cmd === 'gh' ? { status: 4, stdout: '', stderr: '' } : spawnSync(cmd, args, { cwd: o?.cwd, encoding: 'utf8' }));
    const md = medir(wt, { rodar, agentes: { session_id: 'sess-wt', agentes: [] }, agora: () => AGORA });
    assert.ok(md.gravados?.includes('spec'), JSON.stringify(md)); // gh de fixture sem login: só os fatos de gh faltam
    const lidos = diario.lerEstrito(dirDe(m, 'GM-12'));
    assert.ok(lidos.ok, JSON.stringify(lidos));
    const fatoSpec = lidos.eventos.filter((x) => x.tipo === 'fato.medido' && x.dados.chave === 'spec').map((x) => x.dados.valor.sha256);
    assert.deepEqual(fatoSpec, [sha256(readFileSync(arq))], 'o medir leu a spec da worktree');
    evEm(m, 'GM-12', 'spec.aprovada', { spec: `docs/superpowers/specs/${SPEC12.nome}`, sha256: fatoSpec[0] });
    const e4 = estadoDoPainel(wt, { agoraMs: AGORA }).estado;
    assert.deepEqual([e4.fase?.numero, e4.trilha.mudouDepois], [4, false]);
    // e a principal (outra branch, sem a spec) não herda nada da worktree
    assert.equal(estado(m).estado.modo, 'projeto');
  });

  test('idpadrao-custom-de-origin (R3): `fluxo.idPadrao` de origin/HEAD vale no painel; o padrão não liga uma branch que o custom recusa', () => {
    const so = repoT18({ specs: [SPEC12], origem: { fluxo: { idPadrao: 'XY-\\d+' } } });
    const e = estado(so).estado;
    assert.equal(e.modo, 'projeto', JSON.stringify([e.modo, e.id]));
    assert.notEqual(e.id, 'GM-12');
    const xy = repoT18({ branch: 'feat/XY-3-painel', specs: [{ ...SPEC12, nome: 'xy.md', pbi: 'XY-3', titulo: 'Painel XY' }], origem: { fluxo: { idPadrao: 'XY-\\d+' } } });
    const ex = estado(xy).estado;
    assert.deepEqual([ex.modo, ex.id, ex.titulo, ex.fase?.numero], ['entrega', 'XY-3', 'Painel XY', 3]);
  });

  test('entregas-ilegivel-vira-interrogacao (R6): `.harness/entregas` ilegível ≠ ausente ⇒ "a lista de entregas" em fontesFalhas e o DEPENDE com "?"', () => {
    const m = repoT18({ branch: 'main' });
    assert.deepEqual(estado(m).estado.fontesFalhas, [], 'ausente não é falha');
    const base = join(m.repo, '.harness', 'entregas');
    mkdirSync(join(base, 'GM-5'), { recursive: true });
    execFileSync('chmod', ['000', base]);
    try {
      const e = estado(m).estado;
      assert.ok(e.fontesFalhas.includes('a lista de entregas'), JSON.stringify(e.fontesFalhas));
      assert.ok(e.depende.some((i) => /^depende de você: \? \(não consegui ler (.+ e )?a lista de entregas( e .+)?\)$/.test(i.motivo)), JSON.stringify(e.depende));
      assert.ok(!e.depende.some((i) => i.motivo === 'nada depende de você'));
    } finally { execFileSync('chmod', ['755', base]); }
  });

  test('t36-teto-da-sombra-de-origin-e-ignorado (GM-15 T36, emenda 22 l.5): `sombra.teto` não chega à projeção, não gera aviso nem linha de atenção', () => {
    for (const origem of [{ sombra: { teto: 3 } }, { sombra: { teto: 'muitos' } }, { sombra: { teto: 0 } }, {}]) {
      const m = repoT18({ specs: [SPEC12], origem });
      let visto = 'nao-chamou';
      const r = estadoDoPainel(m.repo, { agoraMs: AGORA, projetar: (p, ev, entrada) => { visto = Object.hasOwn(entrada, 'tetoSombra'); return {}; } });
      assert.equal(r.ok, true, JSON.stringify(r));
      assert.equal(visto, false, JSON.stringify(origem));
      assert.ok(!r.avisos.some((a) => /teto/i.test(a)), JSON.stringify(r.avisos));
    }
  });

  const DECISAO = ['decisao.sombra', { pergunta_hash: 'a'.repeat(64), req: 'REQ-A-1', resposta: 'seguir com a regra', arquivo: '.harness/entregas/GM-12/sombra/x.md', pergunta_enviesada: false, fontes: ['docs/spec.md:3'] }];

  test('t36-painel-lista-sombra-flag-real: `texto --sombra` pelo CLI real lista a decisão com o comando (rc 0); sem decisão a frase "nenhuma"; flag em `estado` é uso (rc 2); a linha N aparece nos 2 presets', () => {
    const m = montar({ eventos: [DECISAO] });
    const r = cli(m, ['texto', '--sombra']);
    assert.equal(r.rc, 0, r.stderr);
    assert.match(r.stdout, /^- loop:1 a Sombra decidiu sobre REQ-A-1: seguir com a regra — nada a reverter/m);
    for (const preset of ['esquadrao', 'executivo']) {
      const t = cli(m, ['texto', '--preset', preset]).stdout;
      assert.match(t, /1 decisão da Sombra desde a sua última resposta/, preset);
    }
    const e = cli(m, ['estado']).json.estado;
    assert.ok(e.atencao.includes('1 decisão da Sombra desde a sua última resposta'), JSON.stringify(e.atencao));
    assert.ok(!e.depende.some((i) => /Sombra/.test(i.motivo)), 'não entra no DEPENDE');
    const vazio = cli(montar({}), ['texto', '--sombra']);
    assert.equal(vazio.rc, 0);
    assert.match(vazio.stdout, /nenhuma decisão da Sombra desde a sua última resposta/);
    const uso = cli(m, ['estado', '--sombra']);
    assert.equal(uso.rc, 2);
  });

  test('pr-mergeado-sem-resposta-nao-liga (spec:53, FIEL-1 b): plano todo integrado + PR mergeado como fato ⇒ sem PRONTO e sem a entrega ligada; última conhecida é a GM-12', () => {
    const m = repoT18({ specs: [SPEC12], planos: { 'GM-12': ['T1', 'T2'] } });
    integrarEm(m, 'GM-12', 'T1'); integrarEm(m, 'GM-12', 'T2');
    evEm(m, 'GM-12', 'fato.medido', { chave: 'pr', fonte: 'gh', valor: { numero: 7, estado: 'mergeado', branch: 'feat/GM-12-painel' } });
    const e = cli(m, ['estado']).json.estado;
    assert.equal(e.trilha.identificada, false);
    assert.equal(e.pronto, null, JSON.stringify(e.pronto));
    assert.notEqual(e.modo, 'entrega');
    assert.notEqual(e.id, 'GM-12');
    assert.equal(e.trilha.ultimaConhecida, 'GM-12');
    const t = cli(m, ['texto']).stdout;
    assert.doesNotMatch(t, /^PLANO|2\/2 tasks/m, t); // GM-15 T29: PRONTO ⇒ PLANO do E4
    // a mesma branch com o PR ainda aberto segue ligada: o PRONTO volta (o corte é o fato, não a branch)
    const a = repoT18({ specs: [SPEC12], planos: { 'GM-12': ['T1', 'T2'] } });
    integrarEm(a, 'GM-12', 'T1'); integrarEm(a, 'GM-12', 'T2');
    evEm(a, 'GM-12', 'fato.medido', { chave: 'pr', fonte: 'gh', valor: { numero: 7, estado: 'aberto', branch: 'feat/GM-12-painel' } });
    assert.match(cli(a, ['texto']).stdout, /^PLANO {3}▰{21} {2}100% {2}2\/2 tasks +todas integradas$/m);
  });

  // T47 (emenda 43; ledger T25 item 2): a entrega publicada (PR mergeado, branch sozinha) descarta o plano da PROJEÇÃO (spec:53), mas o diário dela
  // tem eventos de task: o descarte não pode produzir PAROU `diario_invalido` nem zerar o casamento FIEL-3 a do vivo "T1 implementador"
  // GM-21 DT1 (emenda 5): "publicada" exige plano sem task aberta, então a entrega publicada do fixture tem T1 integrada e T2 cortada (`task.fora`); o vivo "T1 implementador" é o
  // de uma entrega com o plano fechado. A com PR aberto (identificada) tem o MESMO diário (só o estado do PR muda).
  const publicada = (extra = [], prEstado = 'mergeado') => {
    const m = repoT18({ specs: [SPEC12], planos: { 'GM-12': ['T1', 'T2'] } });
    integrarEm(m, 'GM-12', 'T1');
    evEm(m, 'GM-12', 'task.fora', { task: 'T2', como: 'cortada', motivo: 'fora do corte', origem: 'dono' });
    for (const [tipo, dados, agente] of extra) evEm(m, 'GM-12', tipo, dados, { agente });
    evEm(m, 'GM-12', 'fato.medido', { chave: 'pr', fonte: 'gh', valor: { numero: 7, estado: prEstado, branch: 'feat/GM-12-painel' } });
    return m;
  };
  const VIVO = { sessao: {}, agentes: [{ id: 'a1', type: 'implementador', description: 'T1 implementador', status: 'running' }] };
  test('publicada-sem-diario-invalido (T47): diário com task.iniciada de T1 + plano real, entrega publicada ⇒ sem PAROU diario_invalido, sem a entrega ligada e sem PRONTO', () => {
    const m = publicada();
    const e = estado(m).estado;
    assert.equal(e.trilha.identificada, false, 'preparo: publicada não identificada');
    assert.equal(e.parar, null, JSON.stringify(e.parar));
    assert.equal(e.parado, false);
    assert.equal(e.pronto, null);
    assert.notEqual(e.modo, 'entrega');
    assert.notEqual(e.id, 'GM-12');
    assert.doesNotMatch(cli(m, ['texto']).stdout, /diário fora da tabela|^PLANO/m);
  });
  test('publicada-vivo-com-task (T47): vivo "T1 implementador" na publicada casa T1 (task e papel), e o texto não vira PRONTO', () => {
    const m = publicada();
    const e = estado(m, { agentes: VIVO }).estado;
    assert.equal(e.trilha.identificada, false);
    // GM-21 (emenda 5): numa entrega com o plano fechado T1 está integrada, não em voo: o vivo não casa nenhuma task (AGORA vazio) e fica só na FASE, com o texto cru
    assert.deepEqual(e.agora.agentes, []);
    assert.deepEqual(e.fase.sufixo, ['1 agente trabalhando: T1 implementador']);
    assert.equal(e.pronto, null);
    assert.deepEqual(e.umaLinha, { ultima: { id: 'GM-12', estado: 'tasks todas integradas' } }, 'vivo sem task em voo não apaga a linha da última entrega');
    assert.equal(e.parar, null);
    assert.doesNotMatch(cli(m, ['texto', '--agentes'], { input: JSON.stringify(VIVO) }).stdout, /^PLANO/m);
    // o defeito por outro canal: o "depende de você" também vem do cálculo com o plano (sem a "diário fora da tabela" do plano ausente)
    assert.deepEqual(e.depende, [{ nivel: 'dono', motivo: 'nada depende de você', acoes: [] }]);
    assert.doesNotMatch(cli(m, ['texto', '--agentes'], { input: JSON.stringify(VIVO) }).stdout, /diário fora da tabela/);
  });
  test('publicada-campos-do-plano (T47): atenção, recente e AGORA da publicada são os da MESMA entrega com o PR aberto (identificada); PRONTO e plano saem', () => {
    for (const [nome, extra] of [['T1 integrada e T2 cortada', []]]) {
      const p = estado(publicada(extra), { agentes: VIVO }).estado;
      const i = estado(publicada(extra, 'aberto'), { agentes: VIVO }).estado;
      assert.deepEqual([p.trilha.identificada, i.trilha.identificada], [false, true], `${nome}: preparo`);
      for (const campo of ['atencao', 'recente', 'parar']) assert.deepEqual(p[campo], i[campo], `${nome}: ${campo}`);
      // MINOR-1 (r1): com o plano fechado não há task em voo para o vivo casar: AGORA vazio nas duas (um vivo que voltasse a casar T1 o tornaria não vazio)
      assert.deepEqual([p.agora.agentes, i.agora.agentes], [[], []], `${nome}: AGORA`);
      assert.doesNotMatch(JSON.stringify(p.depende), /diário fora da tabela/, nome);
      // o plano some da apresentação: a identificada o mostra, a publicada não (T47: o plano descartado só sai de PRONTO/modo/id/fase/plano)
      assert.equal(i.plano.total, 1, `${nome}: a identificada tem o plano (T2 cortada fora do total)`);
      assert.deepEqual([p.plano.total, p.plano.feitas, p.plano.tasks], [0, 0, []], `${nome}: plano vazio na publicada`);
    }
    const r = estado(publicada(), { agentes: VIVO }).estado;
    assert.ok(r.recente.some((x) => /integrou T1/.test(x.texto)), JSON.stringify(r.recente));
    assert.deepEqual(r.atencao, [], 'plano fechado: nenhuma task sem agente');
    // a task citada no RECENTE só se nomeia quando está no plano: o plano descartado segue sendo o que a casa
    const teto = estado(publicada([['loop.parar', { motivo: 'teto_rodadas', task: 'T1' }]])).estado;
    assert.match(teto.recente[0].texto, /teto de rodadas de review em T1/, JSON.stringify(teto.recente));
    assert.equal(teto.parar?.motivo, 'teto_rodadas');
  });
  test('publicada-fase-coerente-com-agora (T47): o sufixo da FASE diz o mesmo que a linha do AGORA (a ação casada, não a descrição crua do vivo)', () => {
    const e = estado(publicada(), { agentes: VIVO }).estado;
    // GM-21 (emenda 5): sem task em voo o AGORA é vazio; o sufixo da FASE segue com o texto do vivo
    assert.deepEqual(e.agora.agentes, []);
    assert.deepEqual(e.fase.sufixo, ['1 agente trabalhando: T1 implementador']);
  });
  test('publicada-uma-linha (T47): só sem nada pedindo o dono ou trabalhando a uma linha traz a última entrega conhecida, com o estado dela; cada pendência a apaga', () => {
    const sem = estado(publicada()).estado;
    assert.deepEqual(sem.umaLinha, { ultima: { id: 'GM-12', estado: 'tasks todas integradas' } });
    assert.equal(sem.modo, 'projeto');
    const comPergunta = publicada();
    evEm(comPergunta, 'GM-12', 'fato.medido', { chave: 'branch', fonte: 'git', valor: { nome: 'feat/GM-12-painel' } }, { sessao: 's1' });
    const casos = {
      parar: [estado(publicada([['loop.parar', { motivo: 'sem_progresso' }]])).estado, (e) => e.parar !== null],
      pergunta: [estado(comPergunta, { agentes: { session_id: 's1', sessao: {}, agentes: [] } }).estado, (e) => e.pergunta !== null],
      // GM-15 T35 (r.13): pendência de autoria do orquestrador é lembrete dele (fora do DEPENDE); a de outro autor apaga a linha
      depende: [estado(publicada([['nota', { tipo: 'pendencia', texto: 'a' }, 'dono']])).estado, (e) => e.depende.some((d) => d.motivo !== 'nada depende de você')],
      // GM-21 (emenda 5): o caso `vivo` saiu: com o plano fechado não há task em voo para o vivo casar, então ele não apaga a linha (coberto em publicada-vivo-com-task)
    };
    for (const [nome, [e, pede]] of Object.entries(casos)) {
      assert.ok(pede(e), `${nome}: preparo (a projeção tem o que pede o dono)`);
      assert.equal(e.modo, 'projeto', nome);
      assert.equal(e.umaLinha, null, nome);
    }
    const todas = publicada();
    assert.deepEqual(estado(todas).estado.umaLinha, { ultima: { id: 'GM-12', estado: 'tasks todas integradas' } });
    // r.13: o lembrete do orquestrador não apaga a linha
    assert.deepEqual(estado(publicada([['nota', { tipo: 'pendencia', texto: 'a' }]])).estado.umaLinha, { ultima: { id: 'GM-12', estado: 'tasks todas integradas' } });
  });
  test('publicada-vizinhos (T47): a mesma entrega com o PR aberto (identificada) segue igual; publicada com plano todo integrado segue sem PRONTO e sem PAROU', () => {
    const a = repoT18({ specs: [SPEC12], planos: { 'GM-12': ['T1', 'T2'] } });
    evEm(a, 'GM-12', 'task.iniciada', { task: 'T1', papel: 'implementador' });
    evEm(a, 'GM-12', 'fato.medido', { chave: 'pr', fonte: 'gh', valor: { numero: 7, estado: 'aberto', branch: 'feat/GM-12-painel' } });
    const ea = estado(a, { agentes: VIVO }).estado;
    assert.deepEqual([ea.trilha.identificada, ea.modo, ea.id, ea.parar, ea.agora.agentes[0].task], [true, 'entrega', 'GM-12', null, 'T1']);
    assert.deepEqual([ea.pronto.integradas, ea.pronto.total], [0, 2]);
    const t = publicada();
    const et = estado(t).estado;
    assert.deepEqual([et.trilha.identificada, et.pronto, et.parar, et.modo === 'entrega'], [false, null, null, false]);
    assert.deepEqual([et.modo, et.umaLinha?.ultima?.id, et.fase?.numero], ['projeto', 'GM-12', 1], 'sem pendência: a última entrega conhecida segue na uma linha');
  });

  const prMergeado = () => {
    const m = repoT18({ specs: [SPEC12], planos: { 'GM-12': ['T1', 'T2'] } });
    integrarEm(m, 'GM-12', 'T1'); integrarEm(m, 'GM-12', 'T2');
    evEm(m, 'GM-12', 'fato.medido', { chave: 'pr', fonte: 'gh', valor: { numero: 7, estado: 'mergeado', branch: 'feat/GM-12-painel' } });
    return cli(m, ['texto']).stdout;
  };
  test('pr-mergeado-texto-nao-identificada (spec:53): o render diz "entrega não identificada"', { todo: 'texto da spec:53 ausente do render da T17 — T37' }, () => {
    assert.match(prMergeado(), /entrega não identificada/);
  });
  test('pr-mergeado-texto-ultima-conhecida (spec:53): o render diz "última entrega conhecida: GM-12"', { todo: 'texto da spec:53 ausente do render da T17 — T37' }, () => {
    assert.match(prMergeado(), /última entrega conhecida: GM-12/);
  });

  test('spec-na-worktree-com-plano-painel-pede-botao-aprova (DP-3 aj. 4 com plano; P9): principal v1, worktree v2 e plano ⇒ painel pede aprovar, aprovarSpec do checkout da sessão aprova v2 e o painel não diz "mudou depois" nem "versão nova"', () => {
    const m = repoT18({ branch: 'main', specs: [SPEC12] });
    const rel = `docs/superpowers/specs/${SPEC12.nome}`;
    const wt = join(m.base, 'wt com plano');
    g(m.repo, 'worktree', 'add', '-q', '-b', 'feat/GM-12-painel', wt);
    const arq = join(wt, rel);
    writeFileSync(arq, `${readFileSync(arq, 'utf8')}\n## seção v2\n\nsó na worktree\n`);
    g(wt, 'add', '-A'); g(wt, 'commit', '-q', '-m', 'spec v2');
    const shaWt = sha256(readFileSync(arq));
    assert.notEqual(shaWt, sha256(readFileSync(join(m.repo, rel))), 'preparo: v1 na principal ≠ v2 na worktree');
    mkdirSync(dirDe(m, 'GM-12'), { recursive: true });
    writeFileSync(join(dirDe(m, 'GM-12'), 'plano.json'), JSON.stringify({ entrega: 'GM-12', spec: rel, tasks: [{ id: 'T1', deps: [], arquivos: ['src/T1.txt'] }] }));
    const antes = estadoDoPainel(wt, { agoraMs: AGORA });
    assert.equal(antes.ok, true, JSON.stringify(antes));
    const pede = antes.estado.depende.filter((i) => i.acoes?.some((a) => a.comando === '/gabarito-mestre:aprovar'));
    assert.equal(pede.length, 1, JSON.stringify(antes.estado.depende));
    // o botão: aprovarSpec do MESMO checkout aprova os bytes da worktree
    assert.deepEqual(aprovarSpec(wt, 'S-dono'), { ok: true, spec: rel, sha256: shaWt, entrega: 'GM-12', checkout: wt });
    const depois = estadoDoPainel(wt, { agoraMs: AGORA }).estado;
    assert.equal(depois.trilha.mudouDepois, false, JSON.stringify(depois.trilha));
    assert.equal(JSON.stringify(depois.depende).includes('versão nova'), false, JSON.stringify(depois.depende));
    assert.equal(depois.depende.some((i) => i.acoes?.some((a) => a.comando === '/gabarito-mestre:aprovar')), false, JSON.stringify(depois.depende));
  });
});

// ─────────────────────────────────────────────── GM-15 T9 (REQ-ENT-2): o alvo é só o que não foi feito; o plano é relido a cada leitura
describe('GM-15 T9: alvo sem fora, plano relido', { timeout: 60_000 }, () => {
  const FORA = (task, como = 'adiada') => ['task.fora', { task, como, motivo: 'fora do corte', origem: 'sombra', fonte: 'spec:35' }];
  const reescrever = (m, tasks, extra = {}) => writeFileSync(join(m.dir, 'plano.json'), JSON.stringify({ entrega: ENTREGA, spec: 'docs/spec.md', tasks, ...extra }));
  const TASK = (id, deps = []) => ({ id, titulo: `task ${id}`, deps, arquivos: [`src/${id}.txt`] });

  test('plano-mudou-painel-muda: plano, spec e `task.fora` relidos a cada leitura ⇒ PRONTO e DEPENDE mudam sem comando do dono', () => {
    const spec = '# Titulo\n\nv1\n';
    const m = montar({ spec, eventos: [...INTEGRAR('T1')] });
    ev(m, 'spec.aprovada', { spec: 'docs/spec.md', sha256: sha256(Buffer.from(spec)) });
    const a = estado(m).estado;
    assert.deepEqual([a.pronto.integradas, a.pronto.total], [1, 2]);
    assert.equal(a.depende.some((d) => d.motivo === 'spec aguardando aprovação'), false);
    // o plano ganha a T3 e passa a apontar outra spec (sha novo): a próxima leitura já vê os dois
    writeFileSync(join(m.repo, 'docs', 'spec2.md'), '# Titulo\n\nv2\n');
    reescrever(m, [TASK('T1'), TASK('T2', ['T1']), TASK('T3')], { spec: 'docs/spec2.md' });
    const b = estado(m).estado;
    assert.deepEqual([b.pronto.integradas, b.pronto.total], [1, 3]);
    assert.ok(b.depende.some((d) => d.motivo === 'spec aguardando aprovação'), JSON.stringify(b.depende));
    // a T3 é cortada pela Sombra (evento no diário): a próxima leitura tira a T3 do alvo
    ev(m, ...FORA('T3', 'cortada'));
    const c = estado(m).estado;
    assert.deepEqual([c.pronto.integradas, c.pronto.total, c.plano.total], [1, 2, 2]);
    assert.equal(c.plano.tasks.some((t) => t.id === 'T3'), false);
    assert.match(cli(m, ['texto']).stdout, /1\/2 tasks/);
    const pane = linhasDaPane(estadoParaDesenho(c), { preset: 'esquadrao' }, 120, {}).map((l) => l.map((x) => x.texto).join('')).join('\n');
    assert.match(pane, /1\/2 tasks/, 'o mod desenha o alvo sem a cortada');
    assert.doesNotMatch(pane, /\bT3\b/);
  });

  test('plano-invalido-mostra-interrogacao: plano.json inválido depois de um válido ⇒ rc 0, "?" com o motivo, nunca o plano velho', () => {
    for (const corpo of ['{ não é json', '{"entrega":"GM-12","tasks":"x"}', JSON.stringify({ entrega: 'GM-99', tasks: [{ id: 'T1', deps: [], arquivos: ['a'] }] })]) {
      const m = montar({ eventos: [...INTEGRAR('T1'), ['task.iniciada', { task: 'T2', papel: 'implementador' }]] });
      assert.deepEqual([estado(m).estado.pronto.integradas, estado(m).estado.pronto.total], [1, 2], corpo);
      writeFileSync(join(m.dir, 'plano.json'), corpo);
      const r = cli(m, ['estado']);
      assert.equal(r.rc, 0, `${corpo}: ${r.stdout}`);
      const e = r.json.estado;
      assert.equal(e.pronto, null, `${corpo}: sem PRONTO do plano velho`);
      assert.deepEqual([e.plano.total, e.plano.tasks], [0, []], corpo);
      assert.equal(e.parar, null, `${corpo}: plano ilegível não vira PAROU de diário`);
      assert.equal(e.fase.numero, null, corpo);
      assert.match(e.fase.motivo, /^plano inválido: /, corpo);
      assert.ok(e.depende.some((d) => d.motivo === 'depende de você: ? (não consegui ler o plano)'), `${corpo}: ${JSON.stringify(e.depende)}`);
      assert.ok(r.json.avisos.some((a) => /^plano: /.test(a)), `${corpo}: o motivo inteiro vai nos avisos`);
      const t = cli(m, ['texto']);
      assert.equal(t.rc, 0, corpo);
      assert.match(t.stdout, /FASE \? de 7 .*\? plano inválido: /, corpo);
      assert.doesNotMatch(t.stdout, /\d+\/2 tasks/, `${corpo}: nada do plano velho`);
      // o estado que o MOD desenha (funções puras reais de mod/painel.mjs): a Pane traz o "?" com o motivo e nada do plano velho
      const pane = linhasDaPane(estadoParaDesenho(e), { preset: 'esquadrao' }, 120, {}).map((l) => l.map((x) => x.texto).join('')).join('\n');
      assert.match(pane, /FASE \? de 7 .*\? plano inválido: /, `${corpo}: ${pane}`);
      assert.doesNotMatch(pane, /\d+\/2 tasks/, corpo);
      // corrigido o plano, a leitura seguinte volta ao PRONTO (nada guardado)
      reescrever(m, [TASK('T1'), TASK('T2', ['T1'])]);
      assert.deepEqual([estado(m).estado.pronto.integradas, estado(m).estado.pronto.total], [1, 2], corpo);
    }
  });

  test('ultima-em-palavras-sem-fora: a última entrega com a T2 cortada e a T1 integrada é "tasks todas integradas"', () => {
    const m = repoT18({ branch: 'feat/GM-7-x', planos: { 'GM-7': ['T1', 'T2'] } });
    integrarEm(m, 'GM-7', 'T1');
    evEm(m, 'GM-7', ...FORA('T2', 'cortada'));
    g(m.repo, 'checkout', '-q', '--detach');
    assert.deepEqual(cli(m, ['estado']).json.estado.umaLinha, { ultima: { id: 'GM-7', estado: 'tasks todas integradas' } });
  });
});

// GM-15 T13 (REQ-AUT-1): o lote do dono chega ao DEPENDE que o painel desenha, igual ao do `proxima` (mesma config da Sombra de origin/HEAD).
// Mutação: painel sem lote (não passa `configLote` / `dependeDe` sem o lote) ⇒ lote-igual-no-painel morre.
describe('GM-15 T13: lote do dono no painel', () => {
  const NO_TETO = (t) => [
    ['task.iniciada', { task: t, papel: 'implementador' }], ['task.concluida', { task: t, sha: 'a'.repeat(40) }],
    ['task.iniciada', { task: t, papel: 'revisor' }], ['review.veredito', { task: t, veredito: 'REPROVADO', rodada: 1, blocker: 0, major: 1 }],
    ['task.iniciada', { task: t, papel: 'correcao' }], ['task.concluida', { task: t, sha: 'b'.repeat(40) }],
    ['task.iniciada', { task: t, papel: 'revisor' }], ['review.veredito', { task: t, veredito: 'REPROVADO', rodada: 2, blocker: 0, major: 1 }],
  ];
  const PROP = { req: 'REQ-A-1', diff: '+ x', fato: 'f', alternativa: 'a', evidencia: 'e', causa: 'regra_negocio' };
  const montarLote = (origem) => {
    const m = montar({ origem, eventos: [...NO_TETO('T1'), ['evento.do.futuro', { x: 1 }]] });
    ev(m, 'emenda.proposta', PROP, { sessao: 'emendas' });
    return m;
  };
  const proximaDe = (m) => {
    const r = spawnSync(process.execPath, [LOOP, 'proxima'], { cwd: m.repo, encoding: 'utf8', timeout: 60_000 });
    const j = JSON.parse(r.stdout.trim().split('\n').at(-1));
    assert.equal(j.ok, true, r.stdout + r.stderr);
    return j.lote;
  };

  test('lote-igual-no-painel: o DEPENDE do painel (CLI) traz o lote do proxima inteiro, contíguo e na mesma ordem', () => {
    const m = montarLote({ entrega: { base: 'next', autonomia: false }, sombra: { julga_emendas: false, libera_teto: false } });
    const lote = proximaDe(m);
    assert.deepEqual(lote.map((i) => i.motivo), ['decidir a T1: chegou ao limite de revisões', 'decidir a emenda 1',
      `atualizar o plugin (instalado: ${VERSAO_PLUGIN}): o diário tem evento de uma versão mais nova`, 'no fim da entrega: levar next para main']);
    const r = cli(m, ['estado']);
    assert.equal(r.rc, 0, r.stdout + r.stderr);
    const dep = r.json.estado.depende;
    const i = dep.findIndex((d) => d.motivo === lote[0].motivo);
    assert.ok(i >= 0, JSON.stringify(dep.map((d) => d.motivo)));
    assert.deepEqual(dep.slice(i, i + lote.length), lote);
    assert.equal(dep.filter((d) => d.acoes.some((a) => a.comando === '/gabarito-mestre:liberar T1')).length, 1, 'liberar 1 vez');
  });

  test('lote-no-painel-segue-origin: com a Sombra e a autonomia ligadas em origin/HEAD, painel e proxima tiram teto, emenda e next ⇒ main juntos', () => {
    const m = montarLote({ entrega: { base: 'next', autonomia: true }, sombra: { julga_emendas: true, libera_teto: true } });
    assert.deepEqual(proximaDe(m).map((i) => i.motivo), [`atualizar o plugin (instalado: ${VERSAO_PLUGIN}): o diário tem evento de uma versão mais nova`]);
    const motivos = cli(m, ['estado']).json.estado.depende.map((d) => d.motivo);
    assert.ok(motivos.includes(`atualizar o plugin (instalado: ${VERSAO_PLUGIN}): o diário tem evento de uma versão mais nova`), JSON.stringify(motivos));
    assert.ok(!motivos.some((x) => /emenda 1|levar next/.test(x)), JSON.stringify(motivos));
  });
});

// ─────────────────────────────────────────────── GM-15 T19 (REQ-POU-4): o painel lê o sinal do loop da sessão (T17) com o leitor do mod e o frescor do Stop
// Mutações: M19-k sem o frescor (sinal velho vale) ⇒ painel-le-o-sinal-do-loop · M19-l sinal de outra sessão vale ⇒ painel-le-o-sinal-do-loop ·
// M19-m o sinal não chega à projeção ⇒ painel-cli-loop-desligado-avisa
import { SINAL_FRESCO_MS } from '../scripts/stop-loop.mjs';
import { loopDaSessao } from '../scripts/painel.mjs';
describe('GM-15 T19: sinal do loop no painel', { timeout: 60_000 }, () => {
  const sinal = (m, sessao, o) => {
    mkdirSync(join(m.repo, '.harness', 'contexto'), { recursive: true });
    writeFileSync(join(m.repo, '.harness', 'contexto', `loop-dinamico.${sessao}.json`), typeof o === 'string' ? o : `${JSON.stringify(o)}\n`);
  };
  const forma = (estado, sessao, emMs) => ({ estado, intervalo: 0, dinamico: estado === 'armado' ? 1 : 0, sessao, em: new Date(emMs).toISOString() });
  const visto = (m, opts) => {
    let e = null;
    const r = estadoDoPainel(m.repo, { agoraMs: AGORA, ...opts, projetar: (p, ev, entrada) => { e = entrada; return {}; } });
    assert.equal(r.ok, true, JSON.stringify(r));
    return e.loopDinamico ?? null;
  };

  test('painel-le-o-sinal-do-loop: só o sinal DESTA sessão, na forma do mod e fresco (o frescor do Stop) vale; o resto é não conferível', () => {
    const m = montar({ origem: {} });
    assert.equal(visto(m, { sessao: 'S1' }), null, 'sem arquivo');
    sinal(m, 'S1', forma('armado', 'S1', AGORA - 60_000));
    assert.equal(visto(m, { sessao: 'S1' }), 'armado');
    assert.equal(visto(m, {}), null, 'sem sessão não há sinal a ler');
    assert.equal(visto(m, { sessao: 'S2' }), null, 'o sinal de S1 não vale para S2');
    sinal(m, 'S1', forma('ausente', 'S1', AGORA - 60_000));
    assert.equal(visto(m, { sessao: 'S1' }), 'ausente');
    // o frescor é do consumidor (contrato do mod): o mesmo limite do Stop
    sinal(m, 'S1', forma('ausente', 'S1', AGORA - SINAL_FRESCO_MS));
    assert.equal(visto(m, { sessao: 'S1' }), 'ausente', 'no limite ainda vale');
    sinal(m, 'S1', forma('ausente', 'S1', AGORA - SINAL_FRESCO_MS - 1));
    assert.equal(visto(m, { sessao: 'S1' }), null, 'velho');
    sinal(m, 'S1', forma('armado', 'S1', AGORA + 10 * 60_000));
    assert.equal(visto(m, { sessao: 'S1' }), null, 'futuro');
    for (const [nome, o] of [['de outra sessão', forma('armado', 'S9', AGORA)], ['não conferível', forma('nao_conferivel', 'S1', AGORA)], ['corrompido', '{nao-json']]) {
      sinal(m, 'S1', o);
      assert.equal(visto(m, { sessao: 'S1' }), null, nome);
    }
    // a sessão do mod (stdin de --agentes) também serve
    sinal(m, 'S1', forma('armado', 'S1', AGORA));
    assert.equal(visto(m, { agentes: { session_id: 'S1', sessao: {}, agentes: [] } }), 'armado');
    // função pura exposta: mod ausente (cópia em tools/ sem o mod) ⇒ não conferível, nunca lança
    assert.equal(loopDaSessao(m.repo, 'S1', AGORA, null), null);
    assert.equal(loopDaSessao(m.repo, '../x', AGORA), null, 'id fora da forma');
  });

  test('painel-cli-loop-desligado-avisa: o painel real (texto) com o sinal "ausente" da sessão e trabalho a seguir diz "ligar o loop automático"; armado, não', () => {
    const m = montar({ origem: {} });
    const texto = () => { let out = ''; const rc = main(['texto', '--sessao', 'S1'], m.repo, IO({ saida: (t) => { out += t; } })); assert.equal(rc, 0, out); return out; };
    sinal(m, 'S1', forma('ausente', 'S1', AGORA - 60_000));
    assert.match(texto(), /ligar o loop automático/);
    sinal(m, 'S1', forma('armado', 'S1', AGORA - 60_000));
    assert.doesNotMatch(texto(), /ligar o loop automático/);
    // r1 MAJOR-1: a régua do Stop: tudo que não é armado (não conferível, velho, de outra sessão, sem arquivo) também avisa
    for (const [nome, o] of [['não conferível', forma('nao_conferivel', 'S1', AGORA - 60_000)], ['velho', forma('armado', 'S1', AGORA - SINAL_FRESCO_MS - 1)], ['de outra sessão', forma('armado', 'S9', AGORA - 60_000)]]) {
      sinal(m, 'S1', o);
      assert.match(texto(), /ligar o loop automático/, nome);
    }
    let out = ''; // sem arquivo: sessão que nunca gravou sinal
    assert.equal(main(['texto', '--sessao', 'S7'], m.repo, IO({ saida: (t) => { out += t; } })), 0, out);
    assert.match(out, /ligar o loop automático/, 'sem arquivo');
  });
});

// ───────────────────────────── GM-20 T2 (DT5, REQ-TER-1/2, P9): status terminal pelo CLI real, sobre a fixture comum em disco
// Mutações: MT1-a (sem o `continue`) ⇒ pbis 10 · MT2-a (mescla com o padrão) ⇒ "Arquivado" + Superado ⇒ terminais 3 · borda sem `terminais` ⇒ config ignorada ⇒ pbis 8
describe('status-terminal-cli: o painel real lê fluxo.status.terminais da config de origin/HEAD', () => {
  const projetoDe = async (opcoes) => {
    const dir = join(novoTmp('terminal-'), 'proj');
    await montarNoDisco(dir, opcoes);
    const r = spawnSync(process.execPath, [SCRIPT, 'estado'], { cwd: dir, encoding: 'utf8', timeout: 60_000 });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const j = JSON.parse(r.stdout);
    const t = spawnSync(process.execPath, [SCRIPT, 'texto', '--largura', '120'], { cwd: dir, encoding: 'utf8', timeout: 60_000 });
    assert.equal(t.status, 0, t.stdout + t.stderr);
    return { projeto: j.estado.projeto, avisos: j.avisos, texto: t.stdout };
  };

  test('sem config: Superado e Cancelado saem das contas e viram "2 encerrados sem entrega" na linha 1; sem linha deles', async () => {
    const { projeto, texto } = await projetoDe();
    assert.equal(projeto.totais.pbis, 8);
    assert.equal(projeto.totais.terminais, 2);
    assert.equal(projeto.totais.opcoes, 0);
    assert.deepEqual(projeto.linhas.filter((l) => l.id === 'PBI-4' || l.id === 'PBI-10'), []);
    assert.match(texto, /PROJETO .*8 PBIs.*2 encerrados sem entrega/, texto);
    assert.ok(!/PBI-4|PBI-10/.test(texto), texto);
  });

  test('com a lista na config: ["Arquivado"] substitui o padrão (Superado e Cancelado voltam); ["Cancelado"] tira só o PBI-10', async () => {
    const a = await projetoDe({ terminais: ['Arquivado'] });
    assert.equal(a.projeto.totais.terminais, 0);
    assert.equal(a.projeto.totais.pbis, 10);
    assert.deepEqual(a.avisos.filter((x) => /terminais/.test(x)), []);
    const c = await projetoDe({ terminais: ['Cancelado'] });
    assert.equal(c.projeto.totais.terminais, 1);
    assert.equal(c.projeto.totais.pbis, 9);
    assert.match(c.texto, /1 encerrado sem entrega/, c.texto);
  });

  test('lista inválida na config: vale o padrão e o painel avisa "fluxo.status.terminais inválido"', async () => {
    for (const ruim of ['Superado', [1, 2], null]) {
      const { projeto, avisos } = await projetoDe({ terminais: ruim });
      assert.equal(projeto.totais.terminais, 2, JSON.stringify(ruim));
      assert.equal(projeto.totais.pbis, 8);
      assert.ok(avisos.some((x) => x.startsWith('fluxo.status.terminais inválido')), `${JSON.stringify(ruim)}: ${avisos.join(' | ')}`);
    }
  });
});

// ───────────────────────────── GM-20 T3 (REQ-LEG-1/2/3): plano no formato anterior pelo CLI real, sobre a fixture comum em disco
// Mutações: ML1-a (borda sem o fallback) ⇒ PBI-3 "feito, sem plano" · ML3-b (ambíguo liga o 1º) ⇒ sem aviso e plano md · ML3-a (aceita `..`) ⇒ sem aviso de padrão inválido
describe('plano-legado-cli: o painel real lê fluxo.planosLegados e liga o plano antigo', () => {
  const PADRAO = 'docs/superpowers/plans/*-{PBI}-*.md';
  const projetoDe = async (opcoes, extra = () => {}) => {
    const dir = join(novoTmp('legado-'), 'proj');
    await montarNoDisco(dir, opcoes);
    extra(dir);
    const r = spawnSync(process.execPath, [SCRIPT, 'estado'], { cwd: dir, encoding: 'utf8', timeout: 60_000 });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const j = JSON.parse(r.stdout);
    return { projeto: j.estado.projeto, avisos: j.avisos };
  };
  const l = (p, id) => p.linhas.find((x) => x.id === id);

  test('sem a chave: PBI-3 segue "feito, sem plano"; com o padrão: plano md com 2 tasks estimadas, fora do %', async () => {
    const sem = await projetoDe();
    assert.equal(l(sem.projeto, 'PBI-3').texto, 'feito, sem plano');
    const com = await projetoDe({ planosLegados: [PADRAO] });
    const p3 = l(com.projeto, 'PBI-3');
    assert.equal(p3.plano, 'md');
    assert.deepEqual(p3.tasks, { total: 2, integradas: 0, estimadas: 2, restantes: 0, fora: 0 });
    assert.equal(com.projeto.totais.tasks, sem.projeto.totais.tasks, 'concluído .md não entra no %');
    assert.equal(l(com.projeto, 'PBI-9').texto, 'plano (formato anterior)');
    assert.deepEqual(com.avisos.filter((x) => /planosLegados|ambíguo/.test(x)), []);
  });

  test('padrões inseguros (.., absoluto, **, * em pasta) são ignorados com aviso; o válido da mesma lista vale', async () => {
    const ruins = ['../x/*-{PBI}.md', '/etc/{PBI}.md', 'docs/**/{PBI}.md', 'docs/*/{PBI}.md'];
    const { projeto, avisos } = await projetoDe({ planosLegados: [...ruins, PADRAO] });
    for (const r of ruins) assert.ok(avisos.includes(`planosLegados: padrão inválido "${r}"`), `${r}: ${avisos.join(' | ')}`);
    assert.equal(l(projeto, 'PBI-3').plano, 'md');
  });

  test('2 arquivos para o mesmo PBI: não liga e avisa "plano antigo ambíguo (2 arquivos)"; PBI-1 não casa PBI-10', async () => {
    // `{PBI}*` (sem literal depois do id): só a fronteira `(?!\d)` impede PBI-1 de casar PBI-10-b.md (ML3-c)
    const { projeto, avisos } = await projetoDe({ planosLegados: ['docs/superpowers/plans/*-{PBI}*.md'] }, (dir) => {
      writeFileSync(join(dir, 'docs/superpowers/plans/2026-11-03-PBI-3-copia.md'), '### Task 1: x\n');
      writeFileSync(join(dir, 'docs/superpowers/plans/2026-11-03-PBI-10-b.md'), '### Task 1: x\n');
    });
    assert.ok(avisos.includes('PBI-3: plano antigo ambíguo (2 arquivos)'), avisos.join(' | '));
    assert.equal(l(projeto, 'PBI-3').texto, 'feito, sem plano');
    assert.equal(l(projeto, 'PBI-1').plano, null, 'PBI-1 não casa PBI-10');
  });

  test('aviso repetido não duplica: padrão inválido 2x na lista e ambíguo em 2 worktrees saem uma vez só', async () => {
    const a = join(novoTmp('legado-'), 'a');
    const b = join(novoTmp('legado-'), 'b');
    for (const d of [a, b]) {
      await montarNoDisco(d, { planosLegados: [PADRAO] });
      writeFileSync(join(d, 'docs/superpowers/plans/2026-11-03-PBI-3-copia.md'), '### Task 1: x\n');
    }
    const cfg = { fluxo: { mapeamento: { FL1: 'cards/' }, planosLegados: ['../x/{PBI}.md', '../x/{PBI}.md', PADRAO] } };
    const lista = `worktree ${a}\n\nworktree ${b}\n`;
    const r = projetoDoRepo({ atual: a, cfg, idPadrao: '^PBI-\\d+$', agoraMs: Date.parse('2026-11-20T12:00:00Z'), fuso: 'UTC', deps: { worktreeList: () => ({ ok: true, saida: lista }) } });
    const conta = (t) => r.avisos.filter((x) => x === t).length;
    assert.equal(conta('PBI-3: plano antigo ambíguo (2 arquivos)'), 1, r.avisos.join(' | '));
    assert.equal(conta('planosLegados: padrão inválido "../x/{PBI}.md"'), 1, r.avisos.join(' | '));
  });

  test('PBI com plano.json na entrega: os 2 arquivos legados não geram aviso de ambíguo', async () => {
    const { avisos } = await projetoDe({ planosLegados: [PADRAO] }, (dir) => {
      writeFileSync(join(dir, 'docs/superpowers/plans/2026-11-03-PBI-5-a.md'), '### Task 1: x\n');
      writeFileSync(join(dir, 'docs/superpowers/plans/2026-11-03-PBI-5-b.md'), '### Task 1: x\n');
    });
    assert.deepEqual(avisos.filter((x) => /PBI-5.*ambíguo/.test(x)), []);
  });

  test('`{PBI}` na pasta é padrão inválido (aviso) e `*{PBI}` exige fronteira à esquerda (XPBI-3 não casa PBI-3)', async () => {
    const { avisos } = await projetoDe({ planosLegados: ['docs/{PBI}/plano.md', 'docs/superpowers/plans/*{PBI}-legado.md'] }, (dir) => {
      writeFileSync(join(dir, 'docs/superpowers/plans/XPBI-3-legado.md'), '### Task 1: x\n');
    });
    assert.ok(avisos.includes('planosLegados: padrão inválido "docs/{PBI}/plano.md"'), avisos.join(' | '));
    assert.deepEqual(avisos.filter((x) => /ambíguo/.test(x)), [], 'XPBI-3 não casa PBI-3: um único arquivo (o legado de 2026-11-02) liga');
  });
});

// ---- GM-20 T8 (REQ-FAN-1, 2): agente fantasma pelo CLI real; a fixture do spike B refeita aqui (repo-fantasma e repo-fantasma2) ----
describe('agente fantasma (GM-20)', { timeout: 120_000 }, () => {
  const T_HB = Date.UTC(2026, 10, 9, 13, 0, 0);
  const EM_REVISAO = [['task.iniciada', { task: 'T1', papel: 'implementador' }], ['task.concluida', { task: 'T1', sha: 'a'.repeat(40) }], ['task.iniciada', { task: 'T1', papel: 'revisor' }]];
  /** Hand-back do agente `ghost01` no diário de OUTRA entrega (`entrega`, ex.: `GM-11` ou `_sem-id`), no instante `T_HB`. */
  const handback = (m, entrega, id = 'ghost01', ts = new Date(T_HB).toISOString()) => {
    const dir = join(m.repo, '.harness', 'entregas', entrega);
    mkdirSync(dir, { recursive: true });
    const r = diario.append(dir, 'loop', { ts, autor: 't@t.test', sessao: 'loop', agente: `subagent:${id}`, tipo: 'custo.medicao', dados: { papel: 'revisor', modelo: 'claude-opus-4-8', input_tokens: 1, output_tokens: 1 } });
    assert.ok(r.ok, JSON.stringify(r));
  };
  const transcript = (m, id, mtimeMs) => {
    const d = join(novoTmp('painel fantasma '), 'sessao', 'subagents');
    mkdirSync(d, { recursive: true });
    const p = join(d, `agent-${id}.jsonl`);
    copyFileSync(FIXTURE, p);
    if (mtimeMs !== undefined) utimesSync(p, new Date(mtimeMs), new Date(mtimeMs));
    return p;
  };
  const agente = (extra = {}) => ({ id: 'ghost01', type: 'gabarito-mestre:gabarito-revisor', description: 'T1 revisor', status: 'running', ...extra });
  const quem = (m, agentes, agoraMs = AGORA) => estado(m, { agoraMs, agentes: { sessao: { window: 200000 }, agentes } }).estado.equipe.agentes;
  const dono = (lista) => lista.filter((a) => a.vivo);

  test('fantasma-handback-outra-entrega (CLI, repo-fantasma2): hand-back no diário de outra entrega tira o agente da EQUIPE e do texto', () => {
    const m = montar({ ...comEventos(EM_REVISAO) });
    assert.equal(dono(quem(m, [agente()])).length, 1, 'controle: sem hand-back o agente está na EQUIPE');
    handback(m, 'GM-11');
    assert.equal(dono(quem(m, [agente()])).length, 0);
    const r = cli(m, ['texto', '--agentes'], { input: JSON.stringify({ sessao: {}, agentes: [agente()] }) });
    assert.equal(r.rc, 0, r.stderr);
    assert.doesNotMatch(r.stdout, /fora do loop/);
    assert.doesNotMatch(r.stdout, /revisor/i);
  });

  test('fantasma-handback-sem-id (CLI, repo-fantasma): hand-back em `_sem-id` também tira', () => {
    const m = montar({ ...comEventos(EM_REVISAO) });
    handback(m, '_sem-id');
    assert.equal(dono(quem(m, [agente()])).length, 0);
    handback(m, 'GM-11', 'outro');
    assert.equal(dono(quem(m, [agente({ id: 'vivo02' })])).length, 1, 'hand-back de outro id não tira');
  });

  test('fantasma-retomado-volta (CLI): transcript mexido depois do hand-back devolve o agente; antes, não', () => {
    const m = montar({ ...comEventos(EM_REVISAO) });
    handback(m, 'GM-11');
    const agora = T_HB + 30 * 60_000;
    assert.equal(dono(quem(m, [agente({ transcript: transcript(m, 'ghost01', T_HB + 60_000) })], agora)).length, 1, 'mtime posterior: retomado');
    assert.equal(dono(quem(m, [agente({ transcript: transcript(m, 'ghost01', T_HB - 60_000) })], agora)).length, 0, 'mtime anterior: segue fora');
    assert.equal(dono(quem(m, [agente({ transcript: transcript(m, 'ghost01', T_HB) })], agora)).length, 0, 'mesmo instante: segue fora');
  });

  test('handback-ts-mais-100ms-segue-fora (CLI): margem de 1 s', () => {
    const m = montar({ ...comEventos(EM_REVISAO) });
    handback(m, 'GM-11');
    const agora = T_HB + 30 * 60_000;
    assert.equal(dono(quem(m, [agente({ transcript: transcript(m, 'ghost01', T_HB + 100) })], agora)).length, 0, '100 ms depois: segue fora');
    assert.equal(dono(quem(m, [agente({ transcript: transcript(m, 'ghost01', T_HB + 1001) })], agora)).length, 1, 'mais de 1 s: retomado');
  });

  test('handback-mais-novo-vale (CLI, regra única do núcleo): 2 hand-backs de ts legível em 2 entregas FORA da exibida e o transcript entre eles ⇒ segue fora (vale o mais novo, em qualquer ordem de gravação)', () => {
    const agora = T_HB + 30 * 60_000;
    const velho = new Date(T_HB).toISOString();
    const novo = new Date(T_HB + 10 * 60_000).toISOString();
    for (const [rotulo, [a, b]] of [['novo em GM-11', [['GM-10', velho], ['GM-11', novo]]], ['novo em GM-10', [['GM-10', novo], ['GM-11', velho]]]]) {
      for (const ordem of [[a, b], [b, a]]) {
        const m = montar({ ...comEventos(EM_REVISAO) });
        for (const [entrega] of ordem) assert.notEqual(entrega, ENTREGA, 'a fixture usa só entregas fora da exibida');
        for (const [entrega, ts] of ordem) handback(m, entrega, 'ghost01', ts);
        const ctx = `${rotulo}, gravado ${ordem.map((x) => x[0]).join('→')}`;
        assert.equal(dono(quem(m, [agente({ transcript: transcript(m, 'ghost01', T_HB + 5 * 60_000) })], agora)).length, 0, `${ctx}: entre os dois, o mais novo vale, segue fora`);
        assert.equal(dono(quem(m, [agente({ transcript: transcript(m, 'ghost01', T_HB + 10 * 60_000 + 2000) })], agora)).length, 1, `${ctx}: depois do mais novo, retomado`);
      }
    }
  });

  test('handback-mais-novo-vale-mesma-entrega (CLI): 2 hand-backs na mesma entrega, o mais novo gravado primeiro ⇒ a ordem do diário não decide', () => {
    const agora = T_HB + 30 * 60_000;
    const m = montar({ ...comEventos(EM_REVISAO) });
    handback(m, 'GM-11', 'ghost01', new Date(T_HB + 10 * 60_000).toISOString());
    handback(m, 'GM-11', 'ghost01', new Date(T_HB).toISOString());
    assert.equal(dono(quem(m, [agente({ transcript: transcript(m, 'ghost01', T_HB + 5 * 60_000) })], agora)).length, 0, 'ordem inversa: segue fora');
  });

  test('handback-ts-ilegivel (CLI, regra única do núcleo): hand-back de `ts` ilegível em outra entrega ⇒ o agente segue fora, mesmo com transcript novo e com outro hand-back legível antes ou depois', () => {
    const agora = T_HB + 30 * 60_000;
    const m = montar({ ...comEventos(EM_REVISAO) });
    handback(m, 'GM-11', 'ghost01', 'ontem-de-tarde');
    assert.equal(dono(quem(m, [agente({ transcript: transcript(m, 'ghost01', T_HB + 20 * 60_000) })], agora)).length, 0, 'ts ilegível: nunca cede');
    handback(m, 'GM-12', 'ghost01', new Date(T_HB).toISOString());
    assert.equal(dono(quem(m, [agente({ transcript: transcript(m, 'ghost01', T_HB + 20 * 60_000) })], agora)).length, 0, 'legível depois (outra entrega): segue fora');
    const m2 = montar({ ...comEventos(EM_REVISAO) });
    handback(m2, 'GM-10', 'ghost01', new Date(T_HB).toISOString());
    handback(m2, 'GM-11', 'ghost01', 'ontem-de-tarde');
    assert.equal(dono(quem(m2, [agente({ transcript: transcript(m2, 'ghost01', T_HB + 20 * 60_000) })], agora)).length, 0, 'legível antes (outra entrega): segue fora');
  });

  test('fantasma-silencio-60-min (CLI): o `mtime` do transcript legível decide; 60 exatos fica, 61 sai; sem transcript legível fica', () => {
    const m = montar({ ...comEventos(EM_REVISAO) });
    const min = (n) => AGORA - n * 60_000;
    assert.equal(dono(quem(m, [agente({ transcript: transcript(m, 'ghost01', min(59)) })])).length, 1);
    assert.equal(dono(quem(m, [agente({ transcript: transcript(m, 'ghost01', min(60)) })])).length, 1, '60 exatos fica');
    assert.equal(dono(quem(m, [agente({ transcript: transcript(m, 'ghost01', min(61)) })])).length, 0, '61 sai');
    assert.equal(dono(quem(m, [agente()])).length, 1, 'sem transcript: fica');
    assert.equal(dono(quem(m, [agente({ transcript: join(novoTmp('painel fantasma '), 'inexistente', 'subagents', 'agent-ghost01.jsonl') })])).length, 1, 'transcript ilegível: fica');
    // fora da forma (outro id): não é legível, a regra não vale
    const fora = transcript(m, 'outro', min(300));
    assert.equal(dono(quem(m, [agente({ transcript: fora })])).length, 1);
  });

  test('fantasma-nao-pendente (CLI): agente de task pendente não vira `● em curso` no PLANO', () => {
    const m = montar({});
    const e = estado(m, { agentes: { sessao: {}, agentes: [agente()] } }).estado;
    assert.equal(e.plano.tasks.find((t) => t.id === 'T1').glifo, '○');
    const com = estado(montar({ ...comEventos(EM_REVISAO) }), { agentes: { sessao: {}, agentes: [agente()] } }).estado;
    assert.equal(com.plano.tasks.find((t) => t.id === 'T1').glifo, '●');
  });
});

// ---- GM-31 T11 (REQ-FIL-1): o CLI passa a fila do orquestrador ao painel (`filaDaRaiz`, a conta do `proxima`); Mutações: test/mutacoes/gm31-t11.json ----
describe('fila do orquestrador no painel (GM-31 T11)', () => {
  const DUVIDA_DONO = ['duvida.aberta', { texto: 'pagar o plano maior?', categoria: 'custo', opcoes: ['sim (recomendado)', 'não'] }];
  const DUVIDA_SOMBRA = ['duvida.aberta', { texto: 'qual biblioteca de datas?', categoria: 'tecnica', opcoes: ['a', 'b'], task: 'T1' }];
  const texto = (m, args = [], io = {}) => { const s = []; assert.equal(main(['texto', ...args], m.repo, IO({ saida: (t) => s.push(t), ...io })), 0); return s.join(''); };

  test('painel-cli-fila: as duas contagens, a idade da pergunta pelo relógio injetado e a linha, nos dois presets', () => {
    const m = montar({ ...comEventos([DUVIDA_DONO, DUVIDA_SOMBRA]) });
    const e = estado(m).estado;
    // dono: a pergunta (custo) e a spec ainda sem aprovação, que é item do "depende de você"; orquestrador: a dúvida técnica, com a Sombra
    assert.deepEqual(e.fila, { orquestrador: 1, dono: 2 });
    assert.ok(e.depende.some((i) => i.motivo === 'spec aguardando aprovação'));
    assert.equal(e.pergunta.texto, 'pagar o plano maior?');
    // a dúvida foi gravada às 12:00:01 UTC e o relógio injetado é 15:00:00
    assert.equal(e.pergunta.idade, 'há 2 h');
    assert.equal(estado(m, { agoraMs: AGORA + 22 * 3_600_000 }).estado.pergunta.idade, 'há 1 d');
    for (const preset of ['esquadrao', 'executivo']) {
      const t = texto(m, ['--preset', preset]);
      assert.match(t, /^fila do orquestrador: 1 · só você decide: 2$/m, preset);
      assert.match(t, /^ {2}pagar o plano maior\? · 1 sim \(recomendado\) · 2 não \(há 2 h\)$/m, preset);
      assert.doesNotMatch(t, /qual biblioteca/, 'a dúvida técnica é da Sombra: não vai ao dono');
    }
    // o texto lê o relógio da execução (`agoraMs` único): 10 min depois a pergunta tem 3 h
    assert.match(texto(m, [], { agoraMs: AGORA + 10 * 60_000 }), /2 não \(há 3 h\)$/m);
  });

  test('painel-cli-sem-fila-igual: sem item na fila o estado não leva o campo e o texto não tem a linha, ainda com pergunta antiga e item do dono', () => {
    const vazio = montar({});
    assert.equal(Object.hasOwn(estado(vazio).estado, 'fila'), false);
    assert.doesNotMatch(texto(vazio), /fila do orquestrador/);
    // pendência do dono: é item do "depende de você", mas não é item da fila ⇒ o painel é o de antes
    const comItem = montar({ ...comEventos([['nota', { tipo: 'pendencia', texto: 'assinar o contrato do fornecedor' }, { agente: 'dono' }]]) });
    const e = estado(comItem).estado;
    assert.match(e.depende.map((i) => i.motivo).join('|'), /assinar o contrato do fornecedor/);
    assert.equal(Object.hasOwn(e, 'fila'), false);
    assert.doesNotMatch(texto(comItem), /fila do orquestrador|\(há /);
  });

  test('painel-cli-fila-que-lanca: a leitura da fila quebra ⇒ aviso com a causa e estado sem `fila`, nunca "fila vazia" (R5)', () => {
    const m = montar({ ...comEventos([DUVIDA_DONO, DUVIDA_SOMBRA]) });
    // o `loop.mjs` real, com `filaDaRaiz` trocada por uma que lança: o gancho de carga reescreve só essa função, no processo do CLI
    const gancho = `export async function load(url, ctx, next) {
      const r = await next(url, ctx);
      if (!url.endsWith('/scripts/loop.mjs')) return r;
      return { ...r, source: String(r.source).replace('export function filaDaRaiz(', 'export function filaDaRaiz() { throw new Error("a fila quebrou"); } function filaDaRaizOriginal(') };
    }`;
    const registro = `data:text/javascript,${encodeURIComponent(`import { register } from 'node:module'; register(${JSON.stringify(`data:text/javascript,${encodeURIComponent(gancho)}`)});`)}`;
    const r = spawnSync(process.execPath, ['--import', registro, SCRIPT, 'estado'], { cwd: m.repo, encoding: 'utf8', timeout: 60_000 });
    assert.equal(r.status, 0, r.stderr);
    const j = JSON.parse(r.stdout.split('\n').filter(Boolean)[0]);
    assert.ok(j.avisos.some((a) => /^fila do orquestrador não lida: a fila quebrou/.test(a)), JSON.stringify(j.avisos));
    assert.equal(Object.hasOwn(j.estado, 'fila'), false);
    // controle: sem o gancho a mesma raiz tem a fila
    const normal = cli(m, ['estado']);
    assert.ok(normal.json.estado.fila !== undefined && !normal.json.avisos.some((a) => /fila do orquestrador/.test(a)), JSON.stringify(normal.json.avisos));
  });

  test('painel-cli-fila-so-le: ler o painel com a fila não grava nada em .harness', () => {
    const m = montar({ ...comEventos([DUVIDA_DONO, DUVIDA_SOMBRA]) });
    const bytes = () => Object.fromEntries(readdirSync(m.dir).sort().map((n) => [n, statSync(join(m.dir, n)).isFile() ? readFileSync(join(m.dir, n), 'utf8') : '']));
    const contexto = join(m.repo, '.harness', 'contexto');
    const antes = [bytes(), existsSync(contexto) ? readdirSync(contexto) : null];
    estado(m); texto(m);
    assert.deepEqual([bytes(), existsSync(contexto) ? readdirSync(contexto) : null], antes);
  });
});

// ─── GM-27 T35 (REQ-DNO-1, REQ-DNO-2): o painel passa a dona e a hora ao núcleo ───
// Mutações: T35a a trava longa sem `donos` (dist) · T35b a ação do loop sem `donos` (dist) · T35c a leitura que falha vira `minha` (scripts/painel.mjs)
describe('T35: a dona de cada task em voo no painel (pelo estadoDoPainel real)', () => {
  const DONA = { sessao: 'sA', pid: null, inicio: null, config: '0123456789ab' };
  /** T1 em voo com a retomada já gasta; os eventos nascem às 12:00 e o relógio do teste é 15:00: 180 min parado. */
  const gasta = (dono = DONA, extra = {}) => comEventos([
    ['task.iniciada', { task: 'T1', papel: 'implementador', ...(dono === null ? {} : { dono }), ...extra }],
    ['task.reaberta', { task: 'T1', origem: 'retomada' }],
    ['task.iniciada', { task: 'T1', papel: 'implementador', ...(dono === null ? {} : { dono }), ...extra }],
  ]);
  const trava = (r) => JSON.stringify(r.estado).includes('parado há');
  const aviso = (r, re) => r.avisos.some((a) => re.test(a));

  test('trava-longa-com-dona-viva: dona de outra sessão (sem processo gravado ⇒ viva), retomada gasta e 180 min ⇒ sem trava; a própria dona vê a trava de sempre', () => {
    const m = montar(gasta());
    const alheia = estado(m, { sessao: 'sB' });
    assert.equal(trava(alheia), false, JSON.stringify(alheia.estado.depende));
    assert.equal(alheia.estado.parar, null);
    const propria = estado(m, { sessao: 'sA' });
    assert.equal(trava(propria), true, 'controle: a dona é a própria sessão, e a retomada gasta é nao_conseguiu');
    assert.match(JSON.stringify(propria.estado), /parado há 179 min: sem próxima ação e sem agente vivo/);
  });

  test('trava-longa-com-executor: executor orquestrador e a dona é a própria sessão, retomada gasta e 180 min ⇒ sem trava; com a dona de outra sessão morta, a trava volta', () => {
    const m = montar(gasta(DONA, { executor: 'orquestrador', motivo: 'negacao' }));
    assert.equal(trava(estado(m, { sessao: 'sA' })), false, 'a dona minha: o executor orquestrador segue (continuar)');
    // o processo que a dona gravou já acabou e a sessão que pergunta é outra: a dona está morta e a trava vale
    const morto = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' });
    const pid = Number(morto.stdout);
    assert.ok(Number.isInteger(pid) && pid > 0);
    const m2 = montar(gasta({ sessao: 'sA', pid, inicio: 'Mon Dec 21 10:00:00 2026', config: '0123456789ab' }, { executor: 'orquestrador', motivo: 'negacao' }));
    const r = estado(m2, { sessao: 'sB' });
    assert.equal(trava(r), true, JSON.stringify(r.estado.depende));
  });

  test('trava-longa-da-dona-igual: sem dona gravada o painel pede `assumir` e não trava; a dona viva também não; a minha e a morta travam, como o núcleo do `proxima`', () => {
    assert.equal(trava(estado(montar(gasta(null)), { sessao: 'sB' })), false, 'sem dono no evento ⇒ assumir, não trava');
    assert.equal(trava(estado(montar(gasta()), { sessao: 'sB' })), false, 'viva');
    assert.equal(trava(estado(montar(gasta()), { sessao: 'sA' })), true, 'minha');
  });

  test('painel-leitura-falha-sem-trava: a leitura das donas lança ⇒ toda task em voo conta como viva, sem trava e com aviso; nunca "minha"', () => {
    const m = montar(gasta());
    const r = estado(m, { sessao: 'sA', donas: () => { throw new Error('ps quebrou'); } });
    assert.equal(trava(r), false, JSON.stringify(r.estado.depende));
    assert.ok(aviso(r, /^dona da task não lida: ps quebrou/), JSON.stringify(r.avisos));
    // controle: sem a falha a própria dona vê a trava
    assert.equal(trava(estado(m, { sessao: 'sA' })), true);
  });

  test('painel-leitura-falha-sem-trava: a tabela de processos ilegível (`ps` rc 2) ⇒ a dona com processo gravado conta como viva, sem trava e com o aviso da leitura', () => {
    const m = montar(gasta({ sessao: 'sA', pid: 4242, inicio: 'Mon Dec 21 10:00:00 2026', config: '0123456789ab' }));
    const antes = process.env.PATH;
    process.env.PATH = `${join(AQUI, 'fixtures', 'gm27', 'ps-ilegivel')}:${antes}`;
    let r;
    try { r = estado(m, { sessao: 'sB' }); } finally { process.env.PATH = antes; }
    assert.equal(trava(r), false, JSON.stringify(r.estado.depende));
    assert.ok(aviso(r, /^dona da task: a tabela de processos não pôde ser lida/), JSON.stringify(r.avisos));
  });
});

// ─── GM-32 T44 (REQ-DNO-1): o item da dona ilegível no painel, pelo adaptador real (`estadoDoPainel`, `painel.mjs`) e por `fila listar` ───
// Mutações: gm32-t44.json (T44a o painel não passa a sessão à fila e ao lote · T44b o lote ignora a sessão)
describe('T44: a dona ilegível no painel e em fila listar', () => {
  const DONA = { sessao: 'sA', pid: null, inicio: null, config: '0123456789ab' };
  const TEXTO = 'T1: não dá para ler se a sessão que a iniciou ainda existe';
  const comDona = (extra = [], plano = {}) => montar({ plano, ...comEventos([['task.iniciada', { task: 'T1', papel: 'implementador', dono: DONA }], ...extra]) });
  const doItem = (r) => r.estado.depende.filter((i) => i.motivo === TEXTO);
  const texto = (m, args = [], io = {}) => { const s = []; assert.equal(main(['texto', ...args], m.repo, IO({ saida: (t) => s.push(t), ...io })), 0); return s.join(''); };
  const filaListar = (m, ...args) => {
    const env = { ...process.env, CLAUDE_CODE_SESSION_ID: undefined };
    const r = spawnSync(process.execPath, [LOOP, 'fila', 'listar', ...args], { cwd: m.repo, encoding: 'utf8', env, timeout: 60_000 });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    return JSON.parse(r.stdout.trim().split('\n').pop());
  };
  const daDona = (lista) => lista.filter((i) => i.tipo === 'dona_ilegivel');

  test('item-nao-aparece-para-a-dona: --sessao da dona, ou o session_id do mod dela, não o vê; outra sessão o vê; o mesmo em fila listar', () => {
    const m = comDona();
    // a dona: nem no depende, nem na fila, nem no texto
    for (const via of [{ sessao: 'sA' }, { agentes: { session_id: 'sA', sessao: {}, agentes: [] } }]) {
      const r = estado(m, via);
      assert.equal(doItem(r).length, 0, JSON.stringify(via));
      assert.equal(Object.hasOwn(r.estado, 'fila'), false, 'a fila do painel da dona não tem o item');
    }
    assert.doesNotMatch(texto(m, ['--sessao', 'sA']), /não dá para ler/);
    assert.equal(daDona(filaListar(m, '--sessao', 'sA').itens).length, 0, 'fila listar da dona');
    // outra sessão: vê, nos 2 lugares
    const outra = estado(m, { sessao: 'sB' });
    assert.equal(doItem(outra).length, 1);
    assert.deepEqual(outra.estado.fila, { orquestrador: 0, dono: 2 }); // a spec ainda sem aprovação (item do fixture) e o item da dona
    assert.equal(daDona(filaListar(m, '--sessao', 'sB').itens).length, 1, 'fila listar de outra sessão');
    assert.equal(doItem(estado(m, { agentes: { session_id: 'sB', sessao: {}, agentes: [] } })).length, 1, 'session_id do mod de outra sessão');
  });

  test('painel-sem-sessao-mostra-o-item: sem --sessao nem session_id do mod o painel o mostra, no estado e no texto; o ambiente não vale de sessão (o painel não o lê)', () => {
    const m = comDona();
    const sem = estado(m);
    assert.equal(doItem(sem).length, 1);
    assert.deepEqual(sem.estado.fila, { orquestrador: 0, dono: 2 }); // a spec ainda sem aprovação e o item da dona
    assert.match(texto(m), /^ {2}T1: não dá para ler se a sessão que a iniciou ainda existe/m);
    assert.match(texto(m), /^fila do orquestrador: 0 · só você decide: 2$/m);
    // pelo CLI real, com o ambiente da dona: o painel não lê o ambiente, e `--sessao` é o que o diz
    const viaCli = cli(m, ['estado'], { env: { CLAUDE_CODE_SESSION_ID: 'sA' } });
    assert.equal(viaCli.rc, 0, viaCli.stderr);
    assert.equal(doItem(viaCli.json).length, 1, 'sem --sessao, com o ambiente da dona');
    assert.equal(doItem(cli(m, ['estado', '--sessao', 'sA']).json).length, 0, 'pelo CLI real, --sessao da dona');
    assert.equal(doItem(cli(m, ['estado', '--sessao', 'sB']).json).length, 1, 'pelo CLI real, --sessao de outra');
  });

  test('item-igual-na-fila-e-no-painel (P9): o texto, a sessão da dona, a idade e as 2 opções na ordem de `fila listar` (a mesma sessão): a 1ª recomendada (voltar à sessão, instrução sem comando), a 2ª o `liberar`; some junto quando a dona retoma', () => {
    const m = comDona();
    const [daFila] = daDona(filaListar(m, '--sessao', 'sB').itens);
    const [noPainel] = doItem(estado(m, { sessao: 'sB' }));
    assert.equal(noPainel.motivo, daFila.texto);
    assert.equal(noPainel.nivel, 'dono');
    assert.equal(noPainel.acoes.length, daFila.opcoes.length, 'as 2 opções da fila');
    assert.equal(daFila.recomendada, 0, 'premissa: a fila recomenda a opção 1');
    // opção 1 (recomendada primeiro): a sessão da dona, a idade (`desde` da fila) e `claude --resume <id>`, como instrução (sem comando)
    assert.equal(daFila.sessao, 'sA');
    assert.equal(noPainel.acoes[0].comando, null);
    assert.ok(daFila.opcoes[0].includes('claude --resume sA'), 'a opção 1 da fila');
    assert.ok(noPainel.acoes[0].rotulo.includes('claude --resume sA'), noPainel.acoes[0].rotulo);
    assert.ok(noPainel.acoes[0].rotulo.includes('sessão sA'), noPainel.acoes[0].rotulo);
    assert.match(daFila.desde, /^\d{4}-\d\d-\d\dT/, 'premissa: a idade da fila é um instante');
    assert.ok(noPainel.acoes[0].rotulo.includes(daFila.desde), `a idade (desde ${daFila.desde}): ${noPainel.acoes[0].rotulo}`);
    assert.match(noPainel.acoes[0].rotulo, /recomendado/);
    // opção 2: o botão `liberar`, o comando da opção 2 da fila
    assert.deepEqual(noPainel.acoes[1], { rotulo: 'liberar a T1', comando: '/gabarito-mestre:liberar T1' });
    assert.ok(daFila.opcoes[1].includes(noPainel.acoes[1].comando), 'o botão é o comando da opção 2 da fila');
    // no texto, uma vez só, com a sessão, a idade e a recomendação (o `--` do comando é marca técnica que o texto do painel não leva: o comando exato está em `acoes`) e o botão da opção 2 depois
    const t = texto(m, ['--sessao', 'sB']);
    assert.equal(t.split(TEXTO).length - 1, 1);
    const linha = t.split('\n').filter((x) => /^ {2}T1: |^ {4}\S/.test(x)).join(' ').replace(/\s+/g, ' ');
    assert.match(linha, /voltar à sessão sA .*recomendado\).*\[liberar a T1\]/);
    assert.ok(linha.includes(daFila.desde), `a idade no texto: ${linha}`);
    // a dona retoma ⇒ nos dois lugares o item sai
    ev(m, 'task.reaberta', { task: 'T1', origem: 'retomada' });
    assert.equal(doItem(estado(m, { sessao: 'sB' })).length, 0, 'painel');
    assert.equal(daDona(filaListar(m, '--sessao', 'sB').itens).length, 0, 'fila listar');
  });

  test('lote-do-proxima-sem-o-item: o `proxima` não soma o item ao lote (ele já está na fila, com a sessão de quem pergunta): nem para a dona, nem para outra sessão', () => {
    const m = comDona();
    for (const args of [[], ['--sessao', 'sA'], ['--sessao', 'sB']]) {
      const env = { ...process.env, CLAUDE_CODE_SESSION_ID: undefined };
      const r = spawnSync(process.execPath, [LOOP, 'proxima', ...args], { cwd: m.repo, encoding: 'utf8', env, timeout: 60_000 });
      const j = JSON.parse(r.stdout.trim().split('\n').at(-1));
      assert.equal(j.ok, true, r.stdout + r.stderr);
      assert.equal(j.lote.some((i) => i.motivo === TEXTO), false, `proxima ${args.join(' ')}: ${JSON.stringify(j.lote)}`);
    }
    assert.equal(daDona(filaListar(m, '--sessao', 'sB').itens).length, 1, 'controle: o item está na fila');
  });

  test('item-nao-para-o-loop: com o item o PAROU do núcleo segue no estado e o painel só lê (nada gravado)', () => {
    const m = comDona([PARAR]);
    const antes = hashArvore(m.dir);
    const r = estado(m, { sessao: 'sB' });
    assert.equal(doItem(r).length, 1);
    assert.notEqual(r.estado.parar, null, 'o PAROU do núcleo continua');
    assert.equal(hashArvore(m.dir), antes);
  });

  // altura a altura (aprendizado: linha nova em painel com orçamento de altura): o item é do topo (prioridade 1) e a linha da fila é informativa (4,5); o resto do painel (cabeçalho, PLANO, agentes,
  // ATENÇÃO, decisão da Sombra, RECENTE) só cede por prioridade e nunca em silêncio. Pelo estado do adaptador real, com a MESMA conta: a dona (sem o item) contra outra sessão (com ele).
  const SEPARADOR = /^─+$/;
  const ehRecente = (x) => /^(\d\d:\d\d|\?) [✓✗●○?] /.test(x);
  const prioDe = (x) => {
    if (/^(GABARITO|PLANO|FASE|última entrega)/.test(x)) return 2;
    if (/^◆ DEPENDE DE VOCÊ|^EQUIPE {2,}|^\S+ {2}orquestra|^│ {1,1}(5h|7d|▸)|^│ {2}(5h|7d|▸)|^SEGUNDO PLANO|^segundo plano:|^CI ●|^ {2}[●○◐✓✗?] |^[●○◐✓✗?] T|^○ /.test(x)) return 6;
    if (/^│ {2}ctx |^\S+ ctx |^[├└]─? [●○]|^ {2}\d+ agentes:|^EQUIPE · /.test(x)) return 3;
    if (/^◆ ATENÇÃO|^ {11}\S/.test(x)) return 4;
    if (ehRecente(x)) return 5;
    return 1;
  };
  const semMais = (l) => l.replace(/ \(\+\d+\)$/, '');
  const norm = (x) => x.replace(/^(◆ DEPENDE DE VOCÊ) {2}\d+ (item|itens)$/, '$1').replace(/[█░]+/g, '#').replace(/^(│ {2}|\S+ )ctx /, 'ctx ').replace(/^◆ (?!ATENÇÃO|DEPENDE)/, '  ');
  // a linha nova é a do item (pode quebrar em linhas de continuação com 4 espaços de recuo, sem o texto do item) e a da fila; a continuação só é nova logo depois da linha do item ou de outra continuação dela
  const ehNova = (x) => /não dá para ler se a sessão|^fila do orquestrador:/.test(x);
  const marcarNovas = (xs) => { let dentro = false; return xs.map((x) => { dentro = ehNova(x) ? /não dá para ler se a sessão/.test(x) : dentro && /^ {4}\S/.test(x); return dentro || ehNova(x); }); };
  const novasDe = (xs) => xs.filter((_, i) => marcarNovas(xs)[i]);
  const semNovas = (xs) => xs.filter((_, i) => !marcarNovas(xs)[i]);
  const ehDoTopo = (x) => !SEPARADOR.test(x) && prioDe(x) === 1;
  const desenho = (estadoDoPainelRetornado, preset, largura, n) => paraTexto(renderPainel(estadoDoPainelRetornado, { preset, tema: 'mono', narracao: true, largura, orcamento: n, local: 'acima' }), 'mono').split('\n').filter((l) => l !== '');
  const DEC = ['decisao.sombra', { pergunta_hash: 'a'.repeat(64), task: 'T3', resposta: 'seguir com a T3', arquivo: 'sombra.md', pergunta_enviesada: false, fontes: ['spec:1'] }];

  test('altura-a-altura: com o item, a decisão da Sombra, o ATENÇÃO, o agente vivo e o RECENTE na tela, de 1 linha até sobrar, as linhas novas só tiram lugar pela prioridade e nada some quando há lugar', () => {
    const plano = { tasks: [{ id: 'T1', titulo: 'Primeira', deps: [], arquivos: ['a'] }, { id: 'T2', titulo: 'Segunda', deps: ['T1'], arquivos: ['b'] }, { id: 'T3', titulo: 'Terceira', deps: [], arquivos: ['c'] }, { id: 'T4', titulo: 'Quarta', deps: [], arquivos: ['d'] }] };
    const m = comDona([...INTEGRAR('T3'), DEC, ['task.iniciada', { task: 'T4', papel: 'implementador' }]], plano);
    const agentes = { sessao: {}, agentes: [{ id: 'aANON1', type: 't', description: 'T4 implementador', status: 'running', transcript: 'subagents/agent-aANON1.jsonl' }] };
    const com = estado(m, { sessao: 'sB', agentes }).estado;
    const sem = estado(m, { sessao: 'sA', agentes }).estado;
    assert.equal(com.depende.filter((i) => i.motivo === TEXTO).length, 1, 'premissa: o item está no estado de outra sessão');
    assert.equal(sem.depende.filter((i) => i.motivo === TEXTO).length, 0, 'premissa: e não no da dona');
    let alturas = 0;
    let comResto = 0;
    for (const preset of ['esquadrao', 'executivo']) for (const largura of [80, 120]) {
      const rotulo = `${preset} ${largura}`;
      const cheio = desenho(com, preset, largura, 300);
      const semCheio = desenho(sem, preset, largura, 300);
      assert.ok(cheio.some((x) => /não dá para ler se a sessão/.test(x)), `${rotulo}: premissa: o item na tela: ${cheio.join('|')}`);
      assert.ok(cheio.some((x) => /decidiu:/.test(x)) && cheio.some((x) => /sem agente trabalhando/.test(x)) && cheio.some(ehRecente) && cheio.some((x) => /^[├└]─? ● \S+ +T4 /.test(x) || /^● /.test(x)), `${rotulo}: premissa: o resto está todo na tela: ${cheio.join('|')}`);
      for (let n = 1; n <= cheio.length + 2; n++) {
        const a = desenho(com, preset, largura, n);
        const k = novasDe(a).length;
        const b = n - k >= 1 ? desenho(sem, preset, largura, n - k) : [];
        assert.ok(a.length <= n, `${rotulo} N=${n}: passou do orçamento: ${a.join('|')}`);
        // P3a: o que não é do topo (cabeçalho, PLANO, agentes, ATENÇÃO, decisão, RECENTE) é o da saída sem o item em `n - k`: só as k linhas novas tiraram lugar, por prioridade
        const fora = (xs) => semNovas(xs).filter((x) => !SEPARADOR.test(x) && !ehDoTopo(x)).map(semMais).map(norm);
        assert.deepEqual(fora(a), fora(b), `${rotulo} N=${n}: só as ${k} linhas novas tiraram lugar do que não é do topo\nA=${a.join('|')}\nB=${b.join('|')}`);
        // P3b: o topo não ganha linha que a saída sem o item não teria
        const topoB = b.filter(ehDoTopo).map(semMais).map(norm);
        for (const x of semNovas(a).filter((y) => ehDoTopo(y)).map(semMais).map(norm)) assert.ok(topoB.includes(x), `${rotulo} N=${n}: o topo ganhou "${x}"`);
        // com lugar sobrando nada some: toda linha da saída sem o item está na saída com ele
        if (n >= cheio.length) for (const x of semCheio) assert.ok(a.map(semMais).map(norm).includes(norm(semMais(x))), `${rotulo} N=${n}: "${x}" sumiu com lugar de sobra`);
        if (semNovas(a).some((x) => !SEPARADOR.test(x) && !ehDoTopo(x))) comResto++;
        alturas++;
      }
    }
    assert.ok(alturas >= 4 * 15, `premissa: muitas alturas provadas (${alturas})`);
    assert.ok(comResto >= 4 * 8, `premissa: em muitas alturas há linha de fora do topo para provar (${comResto})`);
  });
});
