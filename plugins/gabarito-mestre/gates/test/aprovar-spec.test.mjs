/**
 * REQ-PNL-8 (E4, GM-12, T8): a aprovação da spec é só do humano, por `/gabarito-mestre:aprovar`.
 * Skill com `disable-model-invocation: true` + hook `UserPromptExpansion` (`aprovar-spec.mjs`, adaptador fino) que chama `aprovarSpec`
 * de `loop.mjs` e grava `spec.aprovada {spec, sha256}`. Mesmo desenho de `liberar-teto.mjs` (liberar-teto.test.mjs): cada caso sobe um
 * repositório git descartável e roda o adaptador real com o stdin do TUI (medido no spike A1, 2.1.318).
 *
 * Um só sha: `shaDaSpec` (exportada de `loop.mjs`, T9 a importa) são os BYTES do arquivo na raiz principal. "Já aprovado" compara só o sha.
 *
 * Limite declarado (Q14): sob o mesmo usuário de SO, `node -e` com `diario.append` ou entrada falsa neste script gravam um evento válido;
 * o núcleo não distingue.
 *
 * MUTAÇÕES PRESCRITAS: task-8-mut.json da entrega.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { raizSegura } from './_raiz-segura.mjs';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, realpathSync, symlinkSync, cpSync, chmodSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as diario from '../dist/diario.js';
import { aprovarSpec, lerSpecs, shaDaSpec } from '../scripts/loop.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));
const GATES = join(AQUI, '..');
const PLUGIN = join(GATES, '..');
const HOOK = join(GATES, 'scripts', 'aprovar-spec.mjs');
const LOOP = join(GATES, 'scripts', 'loop.mjs');
const COMANDO = 'gabarito-mestre:aprovar';
const SPEC = 'docs/spec.md';
const SEM_ROOT = typeof process.getuid === 'function' && process.getuid() === 0;

const git = (cwd, ...a) => spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8' });
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const PLANO = (extra = {}) => ({ entrega: 'GM-10', spec: SPEC, tasks: [{ id: 'T1', deps: [], arquivos: ['a.ts'] }], ...extra });

let relogio = 0;
const agora = () => (relogio = Math.max(Date.now(), relogio + 1));

/** Repo descartável na branch da entrega, com plano, spec e diário semeado pelo núcleo (nunca à mão). */
function repo({ plano = PLANO(), spec = 'spec v1\n', semear = [], branch = 'enabler/GM-10-teste' } = {}) {
  const dir = raizSegura(realpathSync(mkdtempSync(join(tmpdir(), 'aprovar-'))));
  git(dir, 'init', '-q', '-b', branch);
  mkdirSync(join(dir, 'docs'), { recursive: true });
  if (spec !== null) writeFileSync(join(dir, SPEC), spec);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'chore: base');
  const entregas = join(dir, '.harness', 'entregas', 'GM-10');
  mkdirSync(entregas, { recursive: true });
  if (plano !== null) writeFileSync(join(entregas, 'plano.json'), typeof plano === 'string' ? plano : JSON.stringify(plano));
  const amb = {
    dir,
    entregas,
    spec: (conteudo, caminho = SPEC) => writeFileSync(join(dir, caminho), conteudo),
    semear(lista, sessao = 'loop') {
      for (const [tipo, dados] of lista) {
        const r = diario.append(entregas, sessao, { ts: new Date(agora()).toISOString(), autor: 't@t', sessao, agente: 'orquestrador', tipo, dados });
        assert.ok(r.ok && r.gravado === 'evento', JSON.stringify(r));
      }
    },
    eventos: () => diario.ler(entregas),
    bytes: () => Object.fromEntries(readdirSync(entregas).sort().map((n) => [n, readFileSync(join(entregas, n), 'utf8')])),
  };
  amb.semear(semear);
  return amb;
}
const aprovadas = (amb) => amb.eventos().filter((e) => e.tipo === 'spec.aprovada');

/** stdin do TUI (spike A1): command_name, command_args e command_source; `agent_id` só quando vem de subagent. */
const stdinTui = (dir, extra = {}) => ({
  session_id: 'S-dono', cwd: dir, hook_event_name: 'UserPromptExpansion', command_name: COMANDO, command_args: '', command_source: 'plugin', ...extra,
});

function hook(entrada, { cwd, script = HOOK } = {}) {
  const input = typeof entrada === 'string' ? entrada : JSON.stringify(entrada);
  const r = spawnSync(process.execPath, [script], { input, encoding: 'utf8', cwd });
  let j = null;
  try { j = r.stdout.trim() === '' ? null : JSON.parse(r.stdout); } catch { /* fica null */ }
  return { rc: r.status, j, out: r.stdout, err: r.stderr };
}
const loop = (dir, ...args) => {
  const r = spawnSync(process.execPath, [LOOP, ...args], { cwd: dir, encoding: 'utf8' });
  let j = null;
  try { j = JSON.parse(r.stdout.trim()); } catch { /* fica null */ }
  return { rc: r.status, j, out: r.stdout, err: r.stderr };
};
function bloqueou(r, causa) {
  assert.equal(r.rc, 0, `hook sai 0: ${r.err}`);
  assert.equal(r.j?.decision, 'block', `block esperado: ${r.out}`);
  assert.match(String(r.j.reason), causa);
}
/** Recusa pelo hook com 0 bytes novos no diário. */
function recusa(amb, entrada, causa) {
  const antes = amb.bytes();
  bloqueou(hook(entrada), causa);
  assert.deepEqual(amb.bytes(), antes, 'recusa não grava nada');
}

test('aprovar-grava-sha-atual: o comando digitado grava 1 spec.aprovada {spec, sha256 dos bytes}, relida; o loop segue válido (costura hook → loop → diário)', () => {
  const amb = repo({ spec: 'spec v1\n' });
  const r = hook(stdinTui(amb.dir));
  assert.equal(r.rc, 0, r.err);
  assert.notEqual(r.j?.decision, 'block', r.out);
  const a = aprovadas(amb);
  assert.equal(a.length, 1);
  assert.deepEqual(a[0].dados, { spec: SPEC, sha256: sha(Buffer.from('spec v1\n')) });
  assert.equal(a[0].sessao, 'S-dono');
  assert.equal(a[0].agente, 'orquestrador');
  assert.equal(r.j.systemMessage, `Spec ${SPEC} aprovada pelo dono (sha256 ${sha(Buffer.from('spec v1\n')).slice(0, 12)}…, entrega GM-10).`);
  // o diário com o evento novo continua válido para o loop: proxima não para por diario_invalido
  const p = loop(amb.dir, 'proxima', '--vivos', '0');
  assert.equal(p.rc, 0, p.err);
  assert.notEqual(p.j?.acao?.motivo, 'diario_invalido');
});

test('aprovar-sha-ja-aprovado-bloqueia: 2ª aprovação do mesmo conteúdo recusa com ja_aprovada e 0 bytes novos', () => {
  const amb = repo();
  assert.notEqual(hook(stdinTui(amb.dir)).j?.decision, 'block');
  recusa(amb, stdinTui(amb.dir), /ja_aprovada/);
  assert.equal(aprovadas(amb).length, 1);
});

test('aprovar-apos-mudanca-grava-de-novo: aprovar A, editar para B, aprovar B grava (2 eventos, shas distintos)', () => {
  const amb = repo({ spec: 'A\n' });
  assert.notEqual(hook(stdinTui(amb.dir)).j?.decision, 'block');
  amb.spec('B\n');
  const r = hook(stdinTui(amb.dir));
  assert.notEqual(r.j?.decision, 'block', r.out);
  assert.deepEqual(aprovadas(amb).map((e) => e.dados.sha256), [sha(Buffer.from('A\n')), sha(Buffer.from('B\n'))]);
});

test('aprovar-reverter-para-sha-antigo: A, B, voltar a A ⇒ aprova de novo (o aceito é o ÚLTIMO, T54 emenda 54); A de novo em seguida ⇒ ja_aprovada', () => {
  const amb = repo({ spec: 'A\n' });
  hook(stdinTui(amb.dir));
  amb.spec('B\n');
  hook(stdinTui(amb.dir));
  amb.spec('A\n');
  const r = hook(stdinTui(amb.dir));
  assert.notEqual(r.j?.decision, 'block', r.out);
  assert.equal(aprovadas(amb).length, 3);
  recusa(amb, stdinTui(amb.dir), /ja_aprovada/);
  assert.equal(aprovadas(amb).length, 3);
});

test('aprovar-outro-caminho-mesmo-conteudo-ja-aprovado: trocar plano.spec para outro arquivo com os mesmos bytes ⇒ ja_aprovada (não olha `spec`)', () => {
  const amb = repo({ spec: 'mesmo\n' });
  assert.notEqual(hook(stdinTui(amb.dir)).j?.decision, 'block');
  amb.spec('mesmo\n', 'docs/outra.md');
  writeFileSync(join(amb.entregas, 'plano.json'), JSON.stringify(PLANO({ spec: 'docs/outra.md' })));
  recusa(amb, stdinTui(amb.dir), /ja_aprovada/);
});

test('aprovar-sha-dos-bytes: spec com byte 0xff (UTF-8 inválido) ⇒ sha dos bytes, não do texto decodificado', () => {
  const bytes = Buffer.from([0x73, 0x70, 0x65, 0x63, 0xff, 0x0a]);
  const amb = repo({ spec: bytes });
  const r = hook(stdinTui(amb.dir));
  assert.notEqual(r.j?.decision, 'block', r.out);
  const dos_bytes = sha(bytes);
  assert.notEqual(dos_bytes, sha(Buffer.from(bytes.toString('utf8'))), 'o caso distingue bytes de texto');
  assert.equal(aprovadas(amb)[0].dados.sha256, dos_bytes);
});

test('aprovar-forma-antiga-maiuscula-nao-conta: spec.aprovada antigo com sha em maiúsculas ou com 63 caracteres não é aprovação (forma inválida)', () => {
  // sha certo mas `spec` ausente ou não texto também é forma inválida: não conta (o evento só vale inteiro)
  const casos = [(s) => ({ spec: SPEC, sha256: s.toUpperCase() }), (s) => ({ spec: SPEC, sha256: s.slice(0, 63) }), (s) => ({ sha256: s }), (s) => ({ spec: 42, sha256: s })];
  for (const dadosRuins of casos) {
    const amb = repo({ spec: 'v\n' });
    const s = sha(Buffer.from('v\n'));
    const linha = { seq: 1, ts: new Date(agora()).toISOString(), autor: 't@t', sessao: 'velha', agente: 'orquestrador', tipo: 'spec.aprovada', dados: dadosRuins(s), hash_anterior: null };
    writeFileSync(join(amb.entregas, 'events.velha.jsonl'), `${JSON.stringify(linha)}\n`);
    const r = hook(stdinTui(amb.dir));
    assert.notEqual(r.j?.decision, 'block', r.out);
    assert.equal(aprovadas(amb).filter((e) => e.sessao === 'S-dono' && e.dados.sha256 === s).length, 1, `gravou: o antigo não contou ${JSON.stringify(dadosRuins(s))}`);
  }
});

test('aprovar-subagent-bloqueia: agent_id presente, com qualquer valor (inclusive null), bloqueia e nada é gravado', () => {
  for (const agent_id of ['a1', null, '', 0]) {
    const amb = repo();
    recusa(amb, stdinTui(amb.dir, { agent_id }), /subagent/);
    assert.equal(aprovadas(amb).length, 0);
  }
});

test('aprovar-plano-sem-spec: plano.spec ausente, não texto ou vazio ⇒ sem_spec', () => {
  for (const spec of [undefined, 42, '', null, ['a']]) {
    const plano = { entrega: 'GM-10', tasks: [{ id: 'T1', deps: [], arquivos: ['a.ts'] }] };
    if (spec !== undefined) plano.spec = spec;
    const amb = repo({ plano });
    const antes = amb.bytes();
    const r = hook(stdinTui(amb.dir));
    // plano_invalido é a recusa do próprio plano (forma); sem_spec a do plano válido sem spec: as duas bloqueiam e não gravam
    assert.equal(r.j?.decision, 'block', `${JSON.stringify(spec)}: ${r.out}`);
    assert.match(String(r.j.reason), /sem_spec|plano_invalido/, JSON.stringify(spec));
    assert.deepEqual(amb.bytes(), antes);
  }
  const amb = repo({ plano: { entrega: 'GM-10', tasks: [{ id: 'T1', deps: [], arquivos: ['a.ts'] }] } });
  recusa(amb, stdinTui(amb.dir), /sem_spec/);
});

test('aprovar-arquivo-ausente: a spec do plano não existe ⇒ spec_ausente (e não spec_ilegivel)', () => {
  const amb = repo({ spec: null });
  recusa(amb, stdinTui(amb.dir), /spec_ausente/);
});

test('aprovar-spec-fora-da-raiz: `..`, absoluto fora e symlink dentro da raiz apontando para fora ⇒ spec_fora_da_raiz', () => {
  const fora = realpathSync(mkdtempSync(join(tmpdir(), 'aprovar-fora-')));
  writeFileSync(join(fora, 'fora.md'), 'x\n');
  for (const spec of ['../fora.md', join(fora, 'fora.md')]) {
    const amb = repo({ plano: PLANO({ spec }) });
    recusa(amb, stdinTui(amb.dir), /spec_fora_da_raiz/);
  }
  const amb = repo({ spec: null });
  symlinkSync(join(fora, 'fora.md'), join(amb.dir, SPEC));
  recusa(amb, stdinTui(amb.dir), /spec_fora_da_raiz/);
  assert.equal(shaDaSpec(amb.dir, PLANO()).erro, 'spec_fora_da_raiz');
});

test('aprovar-spec-diretorio-ilegivel: spec = diretório ⇒ spec_ilegivel; EACCES ⇒ spec_ilegivel', () => {
  const amb = repo({ spec: null });
  mkdirSync(join(amb.dir, SPEC));
  recusa(amb, stdinTui(amb.dir), /spec_ilegivel/);
  if (!SEM_ROOT) {
    const a2 = repo({ spec: 'x\n' });
    chmodSync(join(a2.dir, SPEC), 0o000);
    recusa(a2, stdinTui(a2.dir), /spec_ilegivel/);
    chmodSync(join(a2.dir, SPEC), 0o644);
  }
});

test('aprovar-spec-vazia: arquivo de 0 bytes ⇒ spec_vazia', () => {
  const amb = repo({ spec: '' });
  recusa(amb, stdinTui(amb.dir), /spec_vazia/);
});

test('aprovar-stdin-ausente-x-corrompido: vazio, não JSON e não objeto bloqueiam com motivos distintos; nada gravado', () => {
  const amb = repo();
  const vazio = hook('', { cwd: amb.dir });
  const lixo = hook('não é json', { cwd: amb.dir });
  const naoObjeto = hook('[]', { cwd: amb.dir });
  const nulo = hook('null', { cwd: amb.dir });
  bloqueou(vazio, /stdin do hook ausente/);
  bloqueou(hook('   \n', { cwd: amb.dir }), /stdin do hook ausente/);
  bloqueou(lixo, /stdin do hook não é JSON/);
  bloqueou(naoObjeto, /não é um objeto JSON/);
  bloqueou(nulo, /não é um objeto JSON/);
  assert.equal(new Set([vazio.j.reason, lixo.j.reason, naoObjeto.j.reason]).size, 3);
  assert.equal(aprovadas(amb).length, 0);
});

test('aprovar-outro-comando-silencio: outro command_name sai 0 sem stdout e sem gravar', () => {
  const amb = repo();
  for (const command_name of ['gabarito-mestre:aprovarx', 'gabarito-mestre:emenda', 'gabarito-mestre:liberar', '', 'aprovar']) {
    const r = hook(stdinTui(amb.dir, { command_name }));
    assert.equal(r.rc, 0);
    assert.equal(r.out, '', command_name);
  }
  assert.equal(hook({ cwd: amb.dir }).out, '', 'sem command_name');
  assert.equal(aprovadas(amb).length, 0);
});

test('aprovar-argumento-bloqueia: command_args fora da forma da entrega bloqueia (inclusive o 1º que pareceria um sha); nada gravado (issue #41: antes, todo argumento)', () => {
  for (const command_args of ['sim', 'T1', ' x ', 0, ['x'], { a: 1 }, 'a'.repeat(64)]) {
    const amb = repo();
    recusa(amb, stdinTui(amb.dir, { command_args }), /aceita só a entrega/);
    assert.equal(aprovadas(amb).length, 0);
  }
});

test('aprovar-sem-argumento-ou-espacos-segue: command_args ausente, null, vazio ou só espaços aprova', () => {
  const variantes = [{ command_args: '' }, { command_args: '   ' }, { command_args: null }, { command_args: undefined }, { command_args: '\t\n' }];
  for (const v of variantes) {
    const amb = repo();
    const r = hook(stdinTui(amb.dir, v));
    assert.notEqual(r.j?.decision, 'block', `${JSON.stringify(v)}: ${r.out}`);
    assert.equal(aprovadas(amb).length, 1, JSON.stringify(v));
  }
});

test('aprovar-sessao: session_id fora da forma grava como `dono`; cwd ausente usa o cwd do processo', () => {
  const amb = repo();
  const r = hook(stdinTui(amb.dir, { session_id: 'sessão inválida/..', cwd: undefined }), { cwd: amb.dir });
  assert.notEqual(r.j?.decision, 'block', r.out);
  assert.equal(aprovadas(amb)[0].sessao, 'dono');
});

test('aprovar-fora-de-repo-plano-ausente-plano-invalido: cada um bloqueia com a causa própria', () => {
  const fora = realpathSync(mkdtempSync(join(tmpdir(), 'aprovar-nrepo-')));
  bloqueou(hook(stdinTui(fora)), /fora_de_repo/);
  // T15 (REQ-TRI-1): sem plano.json a spec vem de docs/superpowers/specs; sem nenhuma da entrega ⇒ spec_ausente, nada gravado
  const sem = repo({ plano: null });
  recusa(sem, stdinTui(sem.dir), /spec_ausente/);
  const ruim = repo({ plano: '{' });
  recusa(ruim, stdinTui(ruim.dir), /plano_invalido/);
});

test('aprovar-de-dentro-da-worktree-spec-da-worktree: grava no diário da raiz principal, com o sha da spec da WORKTREE (T38, DP-3 aj. 4)', () => {
  const amb = repo({ spec: 'principal\n', branch: 'main' });
  const wt = join(amb.dir, '.harness', 'worktrees', 'T1');
  const r0 = git(amb.dir, 'worktree', 'add', '-q', '-b', 'wt/GM-10-T1', wt);
  assert.equal(r0.status, 0, r0.stderr);
  writeFileSync(join(wt, SPEC), 'da worktree\n');
  const r = hook(stdinTui(realpathSync(wt)));
  assert.notEqual(r.j?.decision, 'block', r.out);
  const a = aprovadas(amb);
  assert.equal(a.length, 1, 'no diário da principal');
  assert.equal(a[0].dados.sha256, sha(Buffer.from('da worktree\n')));
  assert.notEqual(a[0].dados.sha256, sha(Buffer.from('principal\n')));
  assert.equal(existsSync(join(wt, '.harness', 'entregas')), false, 'a worktree não ganhou diário');
});

test('aprovar-diario-invalido-bloqueia: task.iniciada de task fora do plano ⇒ diario_invalido, 0 bytes novos', () => {
  const amb = repo({ semear: [['task.iniciada', { task: 'T9', papel: 'implementador' }]] });
  recusa(amb, stdinTui(amb.dir), /diario_invalido/);
  const lixo = repo();
  writeFileSync(join(lixo.entregas, 'events.x.jsonl'), 'não é json\n');
  recusa(lixo, stdinTui(lixo.dir), /diario_ilegivel/);
});

test('aprovar-spec-mudou-no-antes: o arquivo mudou entre o hash e o append ⇒ spec_mudou, nada gravado', () => {
  const amb = repo({ spec: 'A\n' });
  const antes = amb.bytes();
  const r = aprovarSpec(amb.dir, 'S-dono', { antes: () => amb.spec('B\n') });
  assert.equal(r.ok, false);
  assert.equal(r.erro, 'spec_mudou');
  assert.deepEqual(amb.bytes(), antes);
  // sem a troca, o mesmo arquivo aprova
  assert.equal(aprovarSpec(amb.dir, 'S-dono').ok, true);
});

test('aprovar-antes-que-lanca-propaga-e-nao-grava: o que opcoes.antes lançar vira a recusa, sem evento', () => {
  const amb = repo();
  const antes = amb.bytes();
  const r = aprovarSpec(amb.dir, 'S-dono', { antes: () => { throw new Error('sombra'); } });
  assert.equal(r.ok, false);
  assert.match(r.mensagem, /sombra/);
  assert.deepEqual(amb.bytes(), antes);
});

test('aprovar-sem-efeito-reler: evento gravado que o diário relido não mostra ⇒ aprovacao_sem_efeito', () => {
  const amb = repo();
  const r = aprovarSpec(amb.dir, 'S-dono', {
    depois: () => { for (const n of readdirSync(amb.entregas)) if (n.startsWith('events.')) writeFileSync(join(amb.entregas, n), ''); },
  });
  assert.equal(r.ok, false);
  assert.equal(r.erro, 'aprovacao_sem_efeito');
});

test('aprovar-sessao-invalida: aprovarSpec com sessão fora da forma ⇒ argumento_invalido, nunca lança', () => {
  const amb = repo();
  for (const s of ['', 'a/b', 'x'.repeat(129), 42, null, undefined]) {
    const r = aprovarSpec(amb.dir, s);
    assert.equal(r.ok, false, String(s));
    assert.equal(r.erro, 'argumento_invalido', String(s));
  }
  assert.deepEqual(aprovadas(amb), []);
});

test('aprovar-ok-devolve-spec-sha-entrega: aprovarSpec ok traz plano.spec como está (não o absoluto), sha256 e entrega', () => {
  const amb = repo({ spec: 'v\n' });
  const r = aprovarSpec(amb.dir, 'S-dono');
  assert.deepEqual(r, { ok: true, spec: SPEC, sha256: sha(Buffer.from('v\n')), entrega: 'GM-10', checkout: amb.dir });
});

test('sha-da-spec: ok traz spec e sha256 dos bytes; cada recusa tem o seu erro; nunca lança', () => {
  const amb = repo({ spec: 'abc\n' });
  assert.deepEqual(shaDaSpec(amb.dir, PLANO()), { ok: true, spec: SPEC, sha256: sha(Buffer.from('abc\n')) });
  const erro = (plano, raiz = amb.dir) => shaDaSpec(raiz, plano).erro;
  assert.equal(erro({ tasks: [] }), 'sem_spec');
  assert.equal(erro(PLANO({ spec: '' })), 'sem_spec');
  assert.equal(erro(PLANO({ spec: 7 })), 'sem_spec');
  assert.equal(erro(null), 'sem_spec');
  assert.equal(erro(undefined), 'sem_spec');
  assert.equal(erro(PLANO({ spec: '../x.md' })), 'spec_fora_da_raiz');
  assert.equal(erro(PLANO({ spec: 'docs/nao-existe.md' })), 'spec_ausente');
  assert.equal(erro(PLANO({ spec: 'docs' })), 'spec_ilegivel');
  assert.equal(erro(PLANO(), join(amb.dir, 'nao-existe')), 'spec_ausente');
  for (const plano of [{ tasks: [] }, PLANO({ spec: '../x.md' }), PLANO({ spec: 'docs/nao-existe.md' })]) {
    const r = shaDaSpec(amb.dir, plano);
    assert.equal(r.ok, false);
    assert.equal(typeof r.mensagem, 'string');
    assert.notEqual(r.mensagem, '');
  }
});

test('sha-da-spec-igual-ao-do-painel: o sha gravado pelo hook é o de shaDaSpec (a costura de T9 importa esta função)', () => {
  const amb = repo({ spec: 'costura\n' });
  hook(stdinTui(amb.dir));
  assert.equal(aprovadas(amb)[0].dados.sha256, shaDaSpec(amb.dir, PLANO()).sha256);
});

test('aprovar-dist-ausente-bloqueia: sem dist/ o hook falha fechado (block "o hook falhou"), nunca silêncio nem sucesso', () => {
  const raiz = realpathSync(mkdtempSync(join(tmpdir(), 'aprovar-semdist-')));
  mkdirSync(join(raiz, 'gates'), { recursive: true });
  cpSync(join(GATES, 'scripts'), join(raiz, 'gates', 'scripts'), { recursive: true });
  cpSync(join(GATES, 'lib'), join(raiz, 'gates', 'lib'), { recursive: true });
  const amb = repo();
  const r = hook(stdinTui(amb.dir), { script: join(raiz, 'gates', 'scripts', 'aprovar-spec.mjs') });
  bloqueou(r, /o hook falhou/);
  assert.equal(aprovadas(amb).length, 0);
});

test('hooks-json-matcher-real: o matcher casa com gabarito-mestre:aprovar e com mais nada; onFailure block, timeout 10, comando existe', () => {
  const hooks = JSON.parse(readFileSync(join(PLUGIN, 'hooks', 'hooks.json'), 'utf8'));
  const g = hooks.hooks.UserPromptExpansion.find((x) => x.matcher.includes('aprovar'));
  const re = new RegExp(g.matcher);
  assert.equal(re.test('gabarito-mestre:aprovar'), true);
  for (const n of ['gabarito-mestre:aprovar2', 'gabarito-mestre:emenda', 'gabarito-mestre:liberar', 'gabarito-mestre:aprovar ']) assert.equal(re.test(n), false, n);
  assert.equal(g.hooks[0].onFailure, 'block');
  assert.equal(g.hooks[0].timeout, 10);
  assert.equal(g.hooks[0].command, 'node "${CLAUDE_PLUGIN_ROOT}/gates/scripts/aprovar-spec.mjs"');
  assert.equal(readFileSync(HOOK, 'utf8').length > 0, true);
});

test('skill-aprovar-frontmatter: só do dono, entrega opcional (issue #41), sem citar painel.mjs, não afirma que aprovou, manda seguir o loop', () => {
  const t = readFileSync(join(PLUGIN, 'skills', 'aprovar', 'SKILL.md'), 'utf8');
  const cab = /^---\n([\s\S]*?)\n---/.exec(t)?.[1] ?? '';
  assert.match(cab, /^name: aprovar$/m);
  assert.match(cab, /^disable-model-invocation: true$/m);
  assert.match(cab, /^argument-hint: "\[<entrega>\]"$/m);
  assert.match(cab, /^allowed-tools: Read, Bash\(node:\*\)$/m);
  assert.match(t, /\/gabarito-mestre:aprovar/);
  assert.match(t, /\/gabarito-mestre:aprovar <entrega>/);
  // D-23-7 (GM-23 T12): "Não afirme que aprovou nem que gravou" virou "não afirme sem o CLI"; o passo 1 relata a `aprovacao` do CLI.
  assert.match(t, /não afirme sem o CLI/i);
  assert.match(t, /gabarito-loop/);
  assert.match(t, /Não grave nem edite o diário/);
  assert.doesNotMatch(t, /painel\.mjs/);
});

// ─────────────────────────────────────────────────────────────── T15 (REQ-TRI-1): aprovar antes do plano

const DIR_SPECS = 'docs/superpowers/specs';
/** Spec em `docs/superpowers/specs/<nome>` com cabeçalho `PBI: <pbi>` (null = sem cabeçalho). */
function specPbi(amb, nome, pbi, corpo = '## Uma\n\n## Duas\n') {
  mkdirSync(join(amb.dir, DIR_SPECS), { recursive: true });
  const texto = `# Título ${nome}\n\n${pbi === null ? '' : `PBI: ${pbi}\n`}\n${corpo}`;
  writeFileSync(join(amb.dir, DIR_SPECS, nome), texto);
  return { caminho: `${DIR_SPECS}/${nome}`, bytes: Buffer.from(texto) };
}

test('aprovar-sem-plano-spec-unica-grava: sem plano.json, a única spec com PBI da entrega é aprovada (hook real → loop → diário)', () => {
  const amb = repo({ plano: null, spec: null });
  const alvo = specPbi(amb, 'a.md', 'GM-10');
  specPbi(amb, 'b.md', 'GM-11'); // outra entrega não conta
  specPbi(amb, 'c.md', null); // sem cabeçalho não conta
  const r = hook(stdinTui(amb.dir));
  assert.equal(r.rc, 0, r.err);
  assert.notEqual(r.j?.decision, 'block', r.out);
  const a = aprovadas(amb);
  assert.equal(a.length, 1);
  assert.deepEqual(a[0].dados, { spec: alvo.caminho, sha256: sha(alvo.bytes) });
  assert.equal(a[0].sessao, 'S-dono');
  assert.equal(r.j.systemMessage, `Spec ${alvo.caminho} aprovada pelo dono (sha256 ${sha(alvo.bytes).slice(0, 12)}…, entrega GM-10).`);
  assert.equal(existsSync(join(amb.entregas, 'plano.json')), false, 'aprovar não cria plano');
  // 2ª vez com o mesmo sha: ja_aprovada, nada gravado (a régua de sempre vale sem plano)
  recusa(amb, stdinTui(amb.dir), /ja_aprovada/);
  // a costura pela função: o mesmo resultado sem o hook, depois de editar a spec
  writeFileSync(join(amb.dir, alvo.caminho), 'mudou\nPBI: GM-10\n');
  assert.deepEqual(aprovarSpec(amb.dir, 'S-dono'), { ok: true, spec: alvo.caminho, sha256: sha(Buffer.from('mudou\nPBI: GM-10\n')), entrega: 'GM-10', checkout: amb.dir });
});

test('aprovar-sem-plano-duas-specs-recusa: 2 specs da entrega ⇒ spec_ambigua; 0 ⇒ spec_ausente; nada gravado em nenhum dos dois', () => {
  const duas = repo({ plano: null, spec: null });
  specPbi(duas, 'a.md', 'GM-10');
  specPbi(duas, 'b.md', 'GM-10');
  recusa(duas, stdinTui(duas.dir), /spec_ambigua/);
  assert.equal(aprovarSpec(duas.dir, 'S-dono').erro, 'spec_ambigua');
  assert.equal(aprovadas(duas).length, 0);
  assert.equal(existsSync(join(duas.entregas, 'plano.json')), false);
  const nenhuma = repo({ plano: null, spec: null });
  specPbi(nenhuma, 'b.md', 'GM-11');
  recusa(nenhuma, stdinTui(nenhuma.dir), /spec_ausente/);
  assert.equal(aprovarSpec(nenhuma.dir, 'S-dono').erro, 'spec_ausente');
  assert.equal(aprovadas(nenhuma).length, 0);
  // diretório de specs ausente também é 0 specs (não falha de leitura)
  const semDir = repo({ plano: null, spec: null });
  assert.equal(aprovarSpec(semDir.dir, 'S-dono').erro, 'spec_ausente');
});

test('aprovar-com-plano-inalterado: com plano.json vale plano.spec, mesmo com 2 specs da entrega em docs/superpowers/specs; plano.json intocado', () => {
  const amb = repo({ spec: 'do plano\n' });
  specPbi(amb, 'a.md', 'GM-10');
  specPbi(amb, 'b.md', 'GM-10');
  const planoAntes = readFileSync(join(amb.entregas, 'plano.json'), 'utf8');
  const r = hook(stdinTui(amb.dir));
  assert.notEqual(r.j?.decision, 'block', r.out);
  assert.deepEqual(aprovadas(amb).map((e) => e.dados), [{ spec: SPEC, sha256: sha(Buffer.from('do plano\n')) }]);
  assert.equal(readFileSync(join(amb.entregas, 'plano.json'), 'utf8'), planoAntes);
  // plano presente e inválido não cai no caminho sem plano: segue plano_invalido
  const ruim = repo({ plano: '{' });
  specPbi(ruim, 'a.md', 'GM-10');
  recusa(ruim, stdinTui(ruim.dir), /plano_invalido/);
});

test('ler-specs-ausente-x-ilegivel: diretório ausente ⇒ []; ilegível ⇒ lança specs_ilegiveis; cada campo vem do arquivo', () => {
  const amb = repo({ plano: null, spec: null });
  assert.deepEqual(lerSpecs(amb.dir), []);
  const a = specPbi(amb, 'a.md', 'GM-10', '## Uma\n\n## Duas\n\n## Três\n');
  specPbi(amb, 'z.md', null, '');
  writeFileSync(join(amb.dir, DIR_SPECS, 'nao-md.txt'), 'PBI: GM-10\n');
  mkdirSync(join(amb.dir, DIR_SPECS, 'pasta.md'));
  // PBI só nas 15 primeiras linhas
  writeFileSync(join(amb.dir, DIR_SPECS, 'tarde.md'), `# Tarde\n${'x\n'.repeat(15)}PBI: GM-10\n`);
  assert.deepEqual(lerSpecs(amb.dir), [
    { caminho: a.caminho, pbi: 'GM-10', sha256: sha(a.bytes), secoes: 3, titulo: 'Título a.md' },
    { caminho: `${DIR_SPECS}/tarde.md`, pbi: null, sha256: sha(Buffer.from(`# Tarde\n${'x\n'.repeat(15)}PBI: GM-10\n`)), secoes: 0, titulo: 'Tarde' },
    { caminho: `${DIR_SPECS}/z.md`, pbi: null, sha256: sha(Buffer.from('# Título z.md\n\n\n')), secoes: 0, titulo: 'Título z.md' },
  ]);
  if (!SEM_ROOT) {
    chmodSync(join(amb.dir, DIR_SPECS), 0o000);
    try {
      assert.throws(() => lerSpecs(amb.dir), (e) => e.erro === 'specs_ilegiveis');
      // e pela borda: ilegível não vira "sem spec" (spec_ausente), nada gravado
      const r = aprovarSpec(amb.dir, 'S-dono');
      assert.equal(r.erro, 'specs_ilegiveis');
      assert.equal(aprovadas(amb).length, 0);
    } finally {
      chmodSync(join(amb.dir, DIR_SPECS), 0o755);
    }
  }
});

// ─────────────────────────────────────────────────────────────── T15 r1: PBI só do cabeçalho (DP-3 aj. 1) e garantias sem plano (aj. 2)

/** As specs reais do repo, versionadas: as 6 com `PBI:` no meio da linha 3, entre `·`, e 3 sem PBI no cabeçalho; a da GM-14 cita `PBI: <ID>` também no corpo, que não conta. */
const SPECS_REAIS = join(PLUGIN, '..', '..', DIR_SPECS);
const REAIS = {
  '2026-10-31-e1-fundacao-design.md': 'GM-9',
  '2026-10-31-visao-2.0-design.md': null,
  '2026-11-03-e2-loop-pouso-design.md': 'GM-10',
  '2026-11-09-e3-sombra-emendas-entrega-design.md': 'GM-11',
  '2026-11-09-e4-painel-design.md': 'GM-12',
  '2026-11-10-e5-fluxo-gabarito-design.md': 'GM-13',
  '2026-11-11-gm14-clareza-anexos.md': null,
  '2026-11-11-gm14-clareza-design.md': 'GM-14',
  '2026-11-11-gm14-decisoes-dono.md': null,
};

test('ler-specs-pbi-so-do-cabecalho: as 6 specs reais dão o PBI do meio da linha 3; o corpo nunca conta; ID fora do idPadrao ancorado não conta', () => {
  const amb = repo({ plano: null, spec: null });
  mkdirSync(join(amb.dir, DIR_SPECS), { recursive: true });
  for (const nome of Object.keys(REAIS)) cpSync(join(SPECS_REAIS, nome), join(amb.dir, DIR_SPECS, nome));
  const porNome = (lista) => Object.fromEntries(lista.map((s) => [s.caminho.slice(DIR_SPECS.length + 1), s.pbi]));
  assert.deepEqual(porNome(lerSpecs(amb.dir)), REAIS);
  assert.equal(Object.values(REAIS).filter((p) => p !== null).length, 6);
  // casos sintéticos: cada um com o valor esperado
  const casos = {
    'corpo.md': ['# C\n\n## Notas\nVer PBI: GM-10\n', null], // depois do 1º `## ` nunca conta
    'meio.md': ['# M\n\nIniciativa: x · PBI: GM-10 · Data: hoje\n\n## A\n', 'GM-10'],
    'minusc.md': ['# m\nPBI: gm-10\n', null], // não casa o idPadrao padrão
    'cauda.md': ['# c\nPBI: GM-10x\n', null], // `GM-10x` não é `GM-10`
    'colado.md': ['# c\nXPBI: GM-10\n', null], // token precisa de início, espaço ou `·` antes
    'primeiro.md': ['# p\nPBI: GM-11 · PBI: GM-10\n', 'GM-11'], // o 1º token decide
    'ruim-primeiro.md': ['# r\nPBI: nada\nPBI: GM-10\n', null], // o 1º `PBI:` do cabeçalho decide, mesmo fora do padrão
  };
  for (const [nome, [texto]] of Object.entries(casos)) writeFileSync(join(amb.dir, DIR_SPECS, nome), texto);
  const lidos = porNome(lerSpecs(amb.dir));
  for (const [nome, [, esperado]] of Object.entries(casos)) assert.equal(lidos[nome], esperado, nome);
  // idPadrao explícito: `GM-10` não casa `PROJ-\d+`; `PROJ-3` casa
  writeFileSync(join(amb.dir, DIR_SPECS, 'proj.md'), '# P\nPBI: PROJ-3\n');
  const outro = porNome(lerSpecs(amb.dir, 'PROJ-\\d+'));
  assert.equal(outro['meio.md'], null);
  assert.equal(outro['proj.md'], 'PROJ-3');
  assert.equal(outro['2026-11-11-gm14-clareza-design.md'], null);
});

test('aprovar-sem-plano-corpo-nao-ambigua: cabeçalho de a.md + "## Notas / Ver PBI: GM-10" em c.md ⇒ a.md aprovada, nunca spec_ambigua', () => {
  const amb = repo({ plano: null, spec: null });
  const alvo = specPbi(amb, 'a.md', 'GM-10');
  specPbi(amb, 'c.md', null, '## Notas\nVer PBI: GM-10\n');
  assert.deepEqual(aprovarSpec(amb.dir, 'S-dono'), { ok: true, spec: alvo.caminho, sha256: sha(alvo.bytes), entrega: 'GM-10', checkout: amb.dir });
  assert.equal(aprovadas(amb).length, 1);
});

test('aprovar-sem-plano-spec-mudou: sem plano.json, a spec mudou entre o hash e o append ⇒ spec_mudou, 0 bytes novos', () => {
  const amb = repo({ plano: null, spec: null });
  const alvo = specPbi(amb, 'a.md', 'GM-10');
  const antes = amb.bytes();
  const r = aprovarSpec(amb.dir, 'S-dono', { antes: () => writeFileSync(join(amb.dir, alvo.caminho), 'outra\nPBI: GM-10\n') });
  assert.equal(r.ok, false);
  assert.equal(r.erro, 'spec_mudou');
  assert.deepEqual(amb.bytes(), antes);
  assert.equal(existsSync(join(amb.entregas, 'plano.json')), false);
  // sem a troca, a mesma spec aprova
  assert.equal(aprovarSpec(amb.dir, 'S-dono').ok, true);
});

test('aprovar-sem-plano-sem-efeito: sem plano.json, evento gravado que o diário relido não mostra ⇒ aprovacao_sem_efeito', () => {
  const amb = repo({ plano: null, spec: null });
  specPbi(amb, 'a.md', 'GM-10');
  const r = aprovarSpec(amb.dir, 'S-dono', {
    depois: () => { for (const n of readdirSync(amb.entregas)) if (n.startsWith('events.')) writeFileSync(join(amb.entregas, n), ''); },
  });
  assert.equal(r.ok, false);
  assert.equal(r.erro, 'aprovacao_sem_efeito');
});

test('spec-na-worktree-da-sessao-sem-plano: sem plano.json, a spec só na worktree REAL é aprovada; o medir da sessão dá o mesmo sha; garantias intactas', async () => {
  const { medir } = await import('../scripts/painel-medir.mjs');
  const amb = repo({ plano: null, spec: null, branch: 'main' });
  // T60 (emenda 71): o medir só grava com onboarding; a config entra só nesta fixture, commitada para valer também na worktree
  writeFileSync(join(amb.dir, 'harness.config.json'), '{}\n');
  git(amb.dir, 'add', 'harness.config.json'); git(amb.dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'chore: onboarding');
  const wtCru = join(amb.dir, '.harness', 'worktrees', 'S1');
  const r0 = git(amb.dir, 'worktree', 'add', '-q', '-b', 'wt/GM-10-S1', wtCru);
  assert.equal(r0.status, 0, r0.stderr);
  const wt = realpathSync(wtCru);
  // a spec da entrega SÓ na worktree; a principal tem outra spec da mesma entrega (lê-la daria outro sha ou spec_ambigua)
  const texto = '# GM-10\n\nIniciativa: X · PBI: GM-10 (Enabler) · Data: hoje\n\n## Uma\n';
  const caminho = `${DIR_SPECS}/gm10.md`;
  mkdirSync(join(wt, DIR_SPECS), { recursive: true });
  writeFileSync(join(wt, caminho), texto);
  specPbi(amb, 'outra.md', 'GM-10');
  // hook real de dentro da worktree
  const r = hook(stdinTui(wt));
  assert.equal(r.rc, 0, r.err);
  assert.notEqual(r.j?.decision, 'block', r.out);
  const a = aprovadas(amb);
  assert.deepEqual(a.map((e) => e.dados), [{ spec: caminho, sha256: sha(Buffer.from(texto)) }], 'no diário da principal, sha da worktree');
  assert.equal(existsSync(join(wt, '.harness', 'entregas')), false, 'a worktree não ganhou diário');
  assert.equal(existsSync(join(amb.entregas, 'plano.json')), false, 'aprovar não cria plano');
  // lerSpecs do checkout da sessão: o mesmo sha
  assert.deepEqual(lerSpecs(wt).filter((s) => s.pbi === 'GM-10').map((s) => [s.caminho, s.sha256]), [[caminho, sha(Buffer.from(texto))]]);
  // medir (painel-medir) da mesma sessão: o mesmo caminho e sha
  const rodar = (cmd, args, o) => (cmd === 'git' ? spawnSync('git', args, { cwd: o.cwd, encoding: 'utf8' }) : { status: 1, stdout: '', stderr: 'sem gh' });
  medir(wt, { rodar, agentes: { session_id: 'S-medir', agentes: [] }, agora: () => Date.parse('2026-11-12T20:00:00Z') });
  const medidos = amb.eventos().filter((e) => e.tipo === 'fato.medido' && e.dados.chave === 'spec').map((e) => [e.dados.valor.caminho, e.dados.valor.sha256]);
  assert.deepEqual(medidos, [[caminho, sha(Buffer.from(texto))]]);
  // garantias sem plano (DP-3 aj. 2) seguem do checkout da sessão: ja_aprovada, spec_mudou, aprovacao_sem_efeito
  const bytesAntes = amb.bytes();
  assert.equal(aprovarSpec(wt, 'S-dono').erro, 'ja_aprovada');
  writeFileSync(join(wt, caminho), `${texto}v2\n`);
  assert.equal(aprovarSpec(wt, 'S-dono', { antes: () => writeFileSync(join(wt, caminho), `${texto}v3\n`) }).erro, 'spec_mudou');
  assert.deepEqual(amb.bytes(), bytesAntes, 'recusas não gravam');
  const semEfeito = aprovarSpec(wt, 'S-dono', {
    depois: () => { for (const n of readdirSync(amb.entregas)) if (n.startsWith('events.')) writeFileSync(join(amb.entregas, n), ''); },
  });
  assert.equal(semEfeito.erro, 'aprovacao_sem_efeito');
});

// ─────────────────────────────────────────────────────────────── issue #41: `/gabarito-mestre:aprovar <ENTREGA>` (faixas paralelas)
// MUTAÇÕES PRESCRITAS (issue #41): (1) o hook ignorar `command_args` e chamar `aprovarSpec` sem a entrega ⇒ caem aprovar-arg-*;
// (2) `aprovarSpec` ler a spec do checkout da sessão em vez da worktree da entrega ⇒ cai aprovar-arg-worktree-propria;
// (3) a recusa do hook sem `[entrega … · spec …]` ⇒ caem aprovar-arg-worktree-propria e aprovar-arg-entrega-sem-plano; junto com a mensagem
// de `ja_aprovada` sem entrega e spec (a de antes) ⇒ caem também aprovar-arg-ja-aprovada-nomeia-entrega e aprovar-recusa-nomeia-entrega-spec-sha;
// (4) o hook aceitar qualquer token ⇒ caem aprovar-argumento-bloqueia e aprovar-arg-malformado-bloqueia;
// (5) `checkoutsDaEntrega` devolver sempre a raiz principal ⇒ caem aprovar-arg-worktree-propria e aprovar-spec-com-entrega;
// (6) `spec_ausente` sem os caminhos tentados ⇒ cai aprovar-arg-spec-ausente-em-todos.

/** Principal na branch de OUTRA entrega (GM-9, sem plano nem spec); GM-10 com plano na principal e a spec na worktree própria. */
function duasFaixas({ specWt = 'da faixa GM-10\n', plano = PLANO() } = {}) {
  const amb = repo({ spec: 'principal\n', branch: 'enabler/GM-9-produto', plano });
  const wtCru = join(amb.dir, '.harness', 'worktrees', 'faixa-gm10');
  const r0 = git(amb.dir, 'worktree', 'add', '-q', '-b', 'enabler/GM-10-eng', wtCru);
  assert.equal(r0.status, 0, r0.stderr);
  const wt = realpathSync(wtCru);
  if (specWt !== null) writeFileSync(join(wt, SPEC), specWt);
  return { ...amb, wt };
}

test('aprovar-arg-worktree-propria: da sessão na principal (branch de GM-9), `aprovar GM-10` lê a spec do plano na worktree de GM-10 e grava no diário de GM-10', () => {
  const amb = duasFaixas();
  // sem argumento: a entrega da branch (GM-9), com o texto de main (sem sufixo; REQ-APV-1)
  const semArg = hook(stdinTui(amb.dir));
  bloqueou(semArg, /spec_ausente/);
  assert.doesNotMatch(semArg.j.reason, /\[entrega|lida de/);
  const r = hook(stdinTui(amb.dir, { command_args: 'GM-10' }));
  assert.equal(r.rc, 0, r.err);
  assert.notEqual(r.j?.decision, 'block', r.out);
  const s = sha(Buffer.from('da faixa GM-10\n'));
  assert.deepEqual(aprovadas(amb).map((e) => e.dados), [{ spec: SPEC, sha256: s }], 'sha da worktree da entrega, não o da principal');
  assert.match(r.j.systemMessage, new RegExp(`entrega GM-10`));
  assert.match(r.j.systemMessage, new RegExp(`Spec ${SPEC}`));
  assert.match(r.j.systemMessage, new RegExp(s.slice(0, 12)));
  assert.equal(existsSync(join(amb.dir, '.harness', 'entregas', 'GM-9')), false, 'nada criado para GM-9');
  assert.equal(existsSync(join(amb.wt, '.harness', 'entregas')), false, 'a worktree não ganhou diário');
});

test('aprovar-arg-ja-aprovada-nomeia-entrega: 2ª aprovação por argumento recusa com ja_aprovada, nomeando entrega, spec e sha; 0 bytes novos', () => {
  const amb = duasFaixas();
  assert.notEqual(hook(stdinTui(amb.dir, { command_args: 'GM-10' })).j?.decision, 'block');
  const antes = amb.bytes();
  const r = hook(stdinTui(amb.dir, { command_args: ' GM-10 ' }));
  bloqueou(r, /ja_aprovada/);
  assert.match(r.j.reason, /entrega GM-10/);
  assert.match(r.j.reason, new RegExp(`spec ${SPEC}`));
  assert.match(r.j.reason, new RegExp(sha(Buffer.from('da faixa GM-10\n')).slice(0, 12)));
  assert.deepEqual(amb.bytes(), antes);
});

test('aprovar-recusa-sem-arg-texto-de-main: sem argumento, ja_aprovada tem o corpo de main, sem sufixo [entrega …] (MAJOR r2, REQ-APV-1)', () => {
  const amb = repo({ spec: 'v\n' });
  hook(stdinTui(amb.dir));
  const r = hook(stdinTui(amb.dir));
  bloqueou(r, /ja_aprovada/);
  assert.equal(r.j.reason, `Aprovação recusada: ja_aprovada: a spec com o sha256 ${sha(Buffer.from('v\n')).slice(0, 12)}… já foi aprovada; só uma spec que mudou se aprova de novo. Nada foi gravado`);
});

test('aprovar-arg-na-propria-branch: argumento igual à entrega da branch dá o mesmo resultado de sem argumento', () => {
  const amb = repo({ spec: 'igual\n' });
  const r = hook(stdinTui(amb.dir, { command_args: 'GM-10' }));
  assert.notEqual(r.j?.decision, 'block', r.out);
  assert.deepEqual(aprovadas(amb).map((e) => e.dados), [{ spec: SPEC, sha256: sha(Buffer.from('igual\n')) }]);
});

test('aprovar-arg-entrega-sem-plano: entrega sem plano e sem spec ⇒ spec_ausente nomeando a entrega e os caminhos tentados; nada criado', () => {
  const amb = repo();
  const antes = amb.bytes();
  const r = hook(stdinTui(amb.dir, { command_args: 'GM-77' }));
  bloqueou(r, /spec_ausente/);
  assert.match(r.j.reason, /entrega GM-77/);
  assert.match(r.j.reason, new RegExp(amb.dir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'cita o caminho tentado');
  assert.equal(existsSync(join(amb.dir, '.harness', 'entregas', 'GM-77')), false, 'nada criado');
  assert.deepEqual(amb.bytes(), antes);
});

test('aprovar-arg-sem-plano-spec-na-worktree: sem plano.json, a única spec `PBI: GM-10` da worktree de GM-10 é aprovada por argumento', () => {
  const amb = duasFaixas({ plano: null, specWt: null });
  const texto = '# GM-10\n\nPBI: GM-10\n\n## Uma\n';
  const caminho = `${DIR_SPECS}/gm10.md`;
  mkdirSync(join(amb.wt, DIR_SPECS), { recursive: true });
  writeFileSync(join(amb.wt, caminho), texto);
  const r = hook(stdinTui(amb.dir, { command_args: 'GM-10' }));
  assert.notEqual(r.j?.decision, 'block', r.out);
  assert.deepEqual(aprovadas(amb).map((e) => e.dados), [{ spec: caminho, sha256: sha(Buffer.from(texto)) }]);
});

test('aprovar-arg-spec-ausente-em-todos: plano aponta spec que nenhuma worktree da entrega tem ⇒ spec_ausente com os caminhos tentados', () => {
  const amb = duasFaixas({ specWt: null, plano: PLANO({ spec: 'docs/nao-existe.md' }) });
  const antes = amb.bytes();
  const r = hook(stdinTui(amb.dir, { command_args: 'GM-10' }));
  bloqueou(r, /spec_ausente/);
  assert.match(r.j.reason, /docs\/nao-existe\.md/);
  assert.match(r.j.reason, new RegExp(amb.wt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'cita a worktree tentada');
  assert.deepEqual(amb.bytes(), antes);
});

test('aprovar-arg-malformado-bloqueia: argumento fora da forma da entrega, ou mais de um token, bloqueia; nada gravado nem criado', () => {
  for (const command_args of ['sim', 'T1', ' x ', 'gm-10', 'GM10', 'GM-10 GM-11', 'GM-10 docs/spec.md', '../GM-10', 'GM-10;x', 'docs/spec.md', 0, ['GM-10'], { a: 1 }, 'a'.repeat(64)]) {
    const amb = repo();
    recusa(amb, stdinTui(amb.dir, { command_args }), /aceita só a entrega/);
    assert.equal(aprovadas(amb).length, 0, JSON.stringify(command_args));
    assert.deepEqual(readdirSync(join(amb.dir, '.harness', 'entregas')), ['GM-10'], JSON.stringify(command_args));
  }
});

test('aprovar-arg-subagent-bloqueia: agent_id presente bloqueia mesmo com entrega válida no argumento', () => {
  const amb = duasFaixas();
  recusa(amb, stdinTui(amb.dir, { command_args: 'GM-10', agent_id: 'a1' }), /subagent/);
  assert.equal(aprovadas(amb).length, 0);
});

test('aprovar-spec-com-entrega: aprovarSpec(cwd, sessao, {entrega}) ok devolve a forma de sempre; entrega fora da forma ⇒ id_invalido; recusa traz entrega e spec', () => {
  const amb = duasFaixas();
  assert.deepEqual(aprovarSpec(amb.dir, 'S-dono', { entrega: 'GM-10' }), { ok: true, spec: SPEC, sha256: sha(Buffer.from('da faixa GM-10\n')), entrega: 'GM-10', checkout: amb.wt });
  for (const entrega of ['gm-10', '../x', 'GM-10 GM-11', 7]) assert.equal(aprovarSpec(amb.dir, 'S-dono', { entrega }).erro, 'id_invalido', String(entrega));
  const de_novo = aprovarSpec(amb.dir, 'S-dono', { entrega: 'GM-10' });
  assert.equal(de_novo.erro, 'ja_aprovada');
  assert.equal(de_novo.entrega, 'GM-10');
  assert.equal(de_novo.spec, SPEC);
  assert.equal(de_novo.sha256, sha(Buffer.from('da faixa GM-10\n')));
});

// ─────────────────────────────────────────────────────────────── issue #41, review r1: precedência e origem dos bytes
// MUTAÇÕES PRESCRITAS (r1): (S1) aceitar worktree de task `wt/…` como candidata, em qualquer ordem ⇒ caem aprovar-arg-so-wt-recusa,
// aprovar-arg-entrega-antes-de-wt e aprovar-arg-entrega-sem-arquivo-nao-cai-na-wt; (S2) escolher a 1ª de duas branches da entrega ⇒ cai
// aprovar-arg-entrega-ambigua; (S3) mensagem sem `(lida de <checkout>)` ⇒ cai aprovar-mensagem-diz-checkout.

/** Worktree em `.harness/worktrees/<nome>` na branch dada, com a spec `conteudo` (null = sem arquivo). */
function worktree(amb, nome, branch, conteudo) {
  const cru = join(amb.dir, '.harness', 'worktrees', nome);
  const r0 = git(amb.dir, 'worktree', 'add', '-q', '-b', branch, cru);
  assert.equal(r0.status, 0, r0.stderr);
  const wt = realpathSync(cru);
  if (conteudo === null) {
    if (existsSync(join(wt, SPEC))) assert.equal(git(wt, 'rm', '-q', SPEC).status, 0);
  } else {
    mkdirSync(join(wt, 'docs'), { recursive: true });
    writeFileSync(join(wt, SPEC), conteudo);
  }
  assert.equal(existsSync(join(wt, SPEC)), conteudo !== null);
  return wt;
}
const re = (t) => new RegExp(t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

test('aprovar-arg-so-wt-recusa: só a worktree de TASK (`wt/GM-10-T1`) tem a spec ⇒ nunca a lê; sem a spec na principal, spec_ausente nomeando a principal', () => {
  const amb = repo({ spec: null, branch: 'enabler/GM-9-produto' });
  worktree(amb, 'a-task', 'wt/GM-10-T1', 'escrita por subagent\n');
  const antes = amb.bytes();
  const r = hook(stdinTui(amb.dir, { command_args: 'GM-10' }));
  bloqueou(r, /spec_ausente/);
  assert.match(r.j.reason, re(join(amb.dir, SPEC)));
  assert.deepEqual(amb.bytes(), antes);
  // com a spec na principal, aprova os bytes da principal, nunca os da wt/
  amb.spec('da principal\n');
  assert.notEqual(hook(stdinTui(amb.dir, { command_args: 'GM-10' })).j?.decision, 'block');
  assert.deepEqual(aprovadas(amb).map((e) => e.dados.sha256), [sha(Buffer.from('da principal\n'))]);
});

test('aprovar-arg-entrega-antes-de-wt: branch da entrega e worktree de task (listada antes pelo git) ⇒ lê da worktree da entrega', () => {
  const amb = repo({ spec: null, branch: 'enabler/GM-9-produto' });
  worktree(amb, 'a-task', 'wt/GM-10-T1', 'da task\n');
  const wtEnt = worktree(amb, 'z-faixa', 'enabler/GM-10-eng', 'da entrega\n');
  const r = hook(stdinTui(amb.dir, { command_args: 'GM-10' }));
  assert.notEqual(r.j?.decision, 'block', r.out);
  assert.deepEqual(aprovadas(amb).map((e) => e.dados.sha256), [sha(Buffer.from('da entrega\n'))]);
  assert.match(r.j.systemMessage, re(`(lida de ${wtEnt})`));
});

test('aprovar-arg-entrega-sem-arquivo-nao-cai-na-wt: worktree da entrega sem a spec e wt/ com ela ⇒ spec_ausente nomeando a worktree da entrega', () => {
  const amb = repo({ spec: 'da principal\n', branch: 'enabler/GM-9-produto' });
  git(amb.dir, 'add', '-A'); git(amb.dir, 'commit', '-q', '-m', 'spec');
  worktree(amb, 'a-task', 'wt/GM-10-T1', 'da task\n');
  const wtEnt = worktree(amb, 'z-faixa', 'enabler/GM-10-eng', null);
  const antes = amb.bytes();
  const r = hook(stdinTui(amb.dir, { command_args: 'GM-10' }));
  bloqueou(r, /spec_ausente/);
  assert.match(r.j.reason, re(join(wtEnt, SPEC)));
  assert.deepEqual(amb.bytes(), antes);
});

test('aprovar-arg-entrega-ambigua: duas branches comuns da mesma entrega em worktrees diferentes ⇒ entrega_ambigua listando as duas; nada gravado', () => {
  const amb = repo({ spec: null, branch: 'enabler/GM-9-produto' });
  const a = worktree(amb, 'b-um', 'feat/GM-10-b', 'b\n');
  const b = worktree(amb, 'a-dois', 'fix/GM-10-a', 'a\n');
  const antes = amb.bytes();
  const r = hook(stdinTui(amb.dir, { command_args: 'GM-10' }));
  bloqueou(r, /entrega_ambigua/);
  assert.match(r.j.reason, re(a));
  assert.match(r.j.reason, re(b));
  assert.deepEqual(amb.bytes(), antes);
});

test('aprovar-mensagem-diz-checkout: com argumento, ok e ja_aprovada dizem de qual checkout (absoluto) os bytes vieram, no formato [entrega · spec (lida de …) · sha256]', () => {
  const amb = duasFaixas();
  const s = sha(Buffer.from('da faixa GM-10\n')).slice(0, 12);
  const ok = hook(stdinTui(amb.dir, { command_args: 'GM-10' }));
  assert.match(ok.j.systemMessage, re(`[entrega GM-10 · spec ${SPEC} (lida de ${amb.wt}) · sha256 ${s}…]`));
  const de_novo = hook(stdinTui(amb.dir, { command_args: 'GM-10' }));
  bloqueou(de_novo, /ja_aprovada/);
  assert.match(de_novo.j.reason, re(`[entrega GM-10 · spec ${SPEC} (lida de ${amb.wt}) · sha256 ${s}…]`));
  // sem argumento: o texto de main, sem checkout (REQ-APV-1)
  const local = repo({ spec: 'v\n' });
  const r = hook(stdinTui(local.dir));
  assert.doesNotMatch(r.j.systemMessage, /lida de/);
});

test('aprovar-sem-arg-spec-ausente-texto-antigo: sem argumento, spec_ausente com plano é o texto de main, byte a byte', () => {
  const amb = repo({ spec: null });
  const r = hook(stdinTui(amb.dir));
  assert.equal(r.j.reason, 'Aprovação recusada: spec_ausente: a spec "docs/spec.md" não existe; nada foi gravado');
});

test('aprovar-sem-arg-5-cenarios-igual-a-main: ok, ja_aprovada, spec_ausente com plano, spec_ambigua e spec_ausente sem plano, sem argumento, são o texto de main byte a byte (probe-s4, MAJOR r2)', () => {
  // ok
  const a = repo({ spec: 'v\n' });
  const s12 = sha(Buffer.from('v\n')).slice(0, 12);
  assert.equal(hook(stdinTui(a.dir)).j.systemMessage, `Spec ${SPEC} aprovada pelo dono (sha256 ${s12}…, entrega GM-10).`);
  // ja_aprovada
  assert.equal(hook(stdinTui(a.dir)).j.reason, `Aprovação recusada: ja_aprovada: a spec com o sha256 ${s12}… já foi aprovada; só uma spec que mudou se aprova de novo. Nada foi gravado`);
  // spec_ausente com plano
  assert.equal(hook(stdinTui(repo({ spec: null }).dir)).j.reason, 'Aprovação recusada: spec_ausente: a spec "docs/spec.md" não existe; nada foi gravado');
  // spec_ambigua e spec_ausente sem plano
  const dup = repo({ plano: null, spec: null });
  specPbi(dup, 'a.md', 'GM-10');
  specPbi(dup, 'b.md', 'GM-10');
  assert.equal(hook(stdinTui(dup.dir)).j.reason, 'Aprovação recusada: spec_ambigua: sem plano.json e com 2 specs com `PBI: GM-10` (docs/superpowers/specs/a.md, docs/superpowers/specs/b.md); deixe uma só. Nada foi gravado');
  assert.equal(hook(stdinTui(repo({ plano: null, spec: null }).dir)).j.reason, 'Aprovação recusada: spec_ausente: sem plano.json e sem spec com `PBI: GM-10` em docs/superpowers/specs; nada foi gravado');
});

test('aprovar-arg-recusa-lista-so-com-argumento: o sufixo [entrega … · spec … (lida de …)] aparece em toda recusa COM argumento e em nenhuma sem', () => {
  const amb = repo({ spec: null });
  const com = hook(stdinTui(amb.dir, { command_args: 'GM-10' }));
  assert.match(com.j.reason, /\[entrega GM-10 · spec docs\/spec\.md \(lida de /);
  const sem = hook(stdinTui(amb.dir));
  assert.doesNotMatch(sem.j.reason, /\[entrega|lida de/);
});

test('aprovar-sem-arg-fora-de-entrega-lista-as-nao-aprovadas: branch sem entrega e 2 entregas sem spec aprovada ⇒ a recusa lista as 2 com o comando de cada uma; a já aprovada não entra; nada gravado (REQ-APV-1)', () => {
  const amb = repo({ branch: 'main' });
  for (const id of ['GM-11', 'GM-12']) mkdirSync(join(amb.dir, '.harness', 'entregas', id), { recursive: true });
  // GM-10 já aprovada: não é candidata
  amb.semear([['spec.aprovada', { spec: SPEC, sha256: sha(Buffer.from('spec v1\n')) }]]);
  const antes = amb.bytes();
  const r = hook(stdinTui(amb.dir));
  bloqueou(r, /entrega_nao_inferida/);
  assert.match(r.j.reason, re('/gabarito-mestre:aprovar GM-11'));
  assert.match(r.j.reason, re('/gabarito-mestre:aprovar GM-12'));
  assert.doesNotMatch(r.j.reason, re('/gabarito-mestre:aprovar GM-10'));
  assert.deepEqual(amb.bytes(), antes);
});

test('aprovar-sem-arg-fora-de-entrega-sem-candidata: branch sem entrega e nenhuma entrega sem aprovação ⇒ a recusa de sempre, sem lista', () => {
  const amb = repo({ branch: 'main' });
  amb.semear([['spec.aprovada', { spec: SPEC, sha256: sha(Buffer.from('spec v1\n')) }]]);
  const r = hook(stdinTui(amb.dir));
  bloqueou(r, /entrega_nao_inferida: não achei a entrega na branch "main"; passe --entrega <ID>$/);
});

// ── GM-36 T6 (REQ-DNO-4, #150): `/aprovar` sem argumento lista só as entregas em curso e diz quantas terminadas ficaram de fora ───────────────
// Cada caso monta as entregas na raiz de um repo descartável (branch `main`, sem entrega inferida) e roda o hook real; o diário sai de `diario.append`.

const planoDe = (id, tasks = ['T1', 'T2']) => ({ entrega: id, spec: SPEC, tasks: tasks.map((t, i) => ({ id: t, deps: i === 0 ? [] : [tasks[i - 1]], arquivos: [`${t.toLowerCase()}.ts`] })) });
const integrada = (t) => [
  ['task.iniciada', { task: t, papel: 'implementador' }],
  ['task.concluida', { task: t, sha: 'a'.repeat(40) }],
  ['review.veredito', { task: t, veredito: 'APROVADO', rodada: 1, blocker: 0, major: 0 }],
  ['task.integrada', { task: t, sha: 'b'.repeat(40) }],
];
const fora = (t, como) => [['task.fora', { task: t, como, motivo: 'fica para outra entrega', origem: 'dono' }]];
const reaberta = (id) => [['entrega.reaberta', { entrega: id, em: new Date(agora()).toISOString() }]];

/** Entrega extra na raiz do repo: `plano` objeto, texto cru ou `null` (sem plano.json); `registro` cria o registro.md; `eventos` vão ao diário pelo núcleo. */
function entregaExtra(amb, id, { plano = planoDe(id), registro = false, eventos = [], sessao = 'loop' } = {}) {
  const dir = join(amb.dir, '.harness', 'entregas', id);
  mkdirSync(dir, { recursive: true });
  if (plano !== null) writeFileSync(join(dir, 'plano.json'), typeof plano === 'string' ? plano : JSON.stringify(plano));
  if (registro) writeFileSync(join(dir, 'registro.md'), 'entrega encerrada\n');
  for (const [tipo, dados] of eventos) {
    const r = diario.append(dir, sessao, { ts: new Date(agora()).toISOString(), autor: 't@t', sessao, agente: 'orquestrador', tipo, dados });
    assert.ok(r.ok && r.gravado === 'evento', `${tipo}: ${JSON.stringify(r)}`);
  }
  return dir;
}
/** Repo na `main` com a GM-10 já aprovada (fora da lista): só as entregas extras decidem a mensagem. */
function reproSemEntrega() {
  const amb = repo({ branch: 'main' });
  amb.semear([['spec.aprovada', { spec: SPEC, sha256: sha(Buffer.from('spec v1\n')) }]]);
  return amb;
}
/** O texto da recusa sem argumento e a prova de que nada foi gravado na GM-10. */
function recusaSemArg(amb) {
  const antes = amb.bytes();
  const r = hook(stdinTui(amb.dir));
  bloqueou(r, /entrega_nao_inferida/);
  assert.deepEqual(amb.bytes(), antes, 'recusa não grava na GM-10');
  return String(r.j.reason);
}
const comando = (id) => `${id} (/gabarito-mestre:aprovar ${id})`;

test('aprovar-lista-so-as-em-curso: a cena 5 do spike (1 em curso, 1 com tudo integrado sem encerramento, 1 encerrada, 1 com PR medida, 1 sem começar) ⇒ lista a em curso e a sem começar, e "e mais 1 já terminada"; as já excluídas hoje não entram na conta', () => {
  const amb = reproSemEntrega();
  entregaExtra(amb, 'GM-41', { eventos: integrada('T1') });
  entregaExtra(amb, 'GM-42', { eventos: [...integrada('T1'), ...integrada('T2')] });
  entregaExtra(amb, 'GM-43', { eventos: [...integrada('T1'), ...integrada('T2'), ['entrega.encerrada', { entrega: 'GM-43', pr: 3, via: 'dono', mergeado_em: new Date(agora()).toISOString() }]] });
  entregaExtra(amb, 'GM-44', { eventos: [...integrada('T1'), ...integrada('T2'), ['fato.medido', { chave: 'pr', fonte: 'gh', valor: { numero: 4, estado: 'mergeado', branch: 'feat/GM-44-x', base: 'main', via: 'head' } }]], sessao: 's1' });
  entregaExtra(amb, 'GM-50');
  const reason = recusaSemArg(amb);
  assert.match(reason, re(`entregas sem spec aprovada: ${comando('GM-41')}, ${comando('GM-50')}, e mais 1 já terminada`));
  assert.match(reason, /e mais 1 já terminada$/);
  for (const id of ['GM-42', 'GM-43', 'GM-44', 'GM-10']) assert.doesNotMatch(reason, re(`aprovar ${id})`), `${id} fora da lista`);
});

test('aprovar-so-registro: pastas só com registro.md ⇒ fora da lista e na conta; só terminadas ⇒ "nenhuma em curso; 2 já terminadas"; com uma em curso, "e mais 2 já terminadas"', () => {
  const amb = reproSemEntrega();
  for (const id of ['GM-31', 'GM-32']) entregaExtra(amb, id, { plano: null, registro: true });
  const so = recusaSemArg(amb);
  assert.match(so, /entrega_nao_inferida: não achei a entrega na branch "main"; passe --entrega <ID>; nenhuma em curso; 2 já terminadas$/);
  assert.doesNotMatch(so, /aprovar GM-3[12]\)/);
  entregaExtra(amb, 'GM-33');
  const com = recusaSemArg(amb);
  assert.match(com, re(`entregas sem spec aprovada: ${comando('GM-33')}, e mais 2 já terminadas`));
  assert.match(com, /e mais 2 já terminadas$/);
  assert.doesNotMatch(com, /nenhuma em curso/);
});

test('aprovar-so-registro-uma: uma só terminada ⇒ "nenhuma em curso; 1 já terminada" (singular)', () => {
  const amb = reproSemEntrega();
  entregaExtra(amb, 'GM-31', { plano: null, registro: true });
  assert.match(recusaSemArg(amb), /nenhuma em curso; 1 já terminada$/);
});

test('aprovar-registro-sem-diario: plano válido, registro.md e diário ausente ou sem evento de task ⇒ fora da lista e na conta; a mesma pasta com task.iniciada ou com entrega.reaberta no diário ⇒ na lista', () => {
  const amb = reproSemEntrega();
  entregaExtra(amb, 'GM-31', { registro: true }); // diário ausente
  entregaExtra(amb, 'GM-32', { registro: true, eventos: [['spec.aprovada', { spec: SPEC, sha256: sha(Buffer.from('outra spec\n')) }]] }); // diário sem evento de task (aprovação velha)
  entregaExtra(amb, 'GM-33', { registro: true, eventos: [['task.iniciada', { task: 'T1', papel: 'implementador' }]] });
  entregaExtra(amb, 'GM-34', { registro: true, eventos: reaberta('GM-34') });
  const reason = recusaSemArg(amb);
  assert.match(reason, re(`entregas sem spec aprovada: ${comando('GM-33')}, ${comando('GM-34')}, e mais 2 já terminadas`));
  assert.doesNotMatch(reason, /aprovar GM-3[12]\)/);
});

test('aprovar-registro-vale-com-qualquer-plano: registro.md e diário sem evento de task ⇒ terminada com plano ilegível, inválido ou sem task; sem o registro.md o mesmo plano segue na lista', () => {
  const amb = reproSemEntrega();
  entregaExtra(amb, 'GM-31', { plano: '{não é json', registro: true });
  entregaExtra(amb, 'GM-32', { plano: { entrega: 'GM-99', spec: SPEC, tasks: [] }, registro: true });
  entregaExtra(amb, 'GM-33', { plano: { entrega: 'GM-33', spec: SPEC, tasks: [] }, registro: true });
  entregaExtra(amb, 'GM-34', { plano: { entrega: 'GM-34', spec: SPEC, tasks: [] } });
  mkdirSync(join(entregaExtra(amb, 'GM-35', { plano: null }), 'registro.md')); // registro.md que é pasta não é registro
  const reason = recusaSemArg(amb);
  assert.match(reason, re(`entregas sem spec aprovada: ${comando('GM-34')}, ${comando('GM-35')}, e mais 3 já terminadas`));
});

test('aprovar-na-duvida-lista: sem registro.md, plano ilegível, sem tasks, sem plano ou com 1 task pendente ⇒ segue na lista', () => {
  const amb = reproSemEntrega();
  entregaExtra(amb, 'GM-31', { plano: '{não é json' });
  entregaExtra(amb, 'GM-32', { plano: { entrega: 'GM-32', spec: SPEC, tasks: [] } });
  entregaExtra(amb, 'GM-33', { plano: null });
  entregaExtra(amb, 'GM-34', { eventos: integrada('T1') }); // T2 pendente
  entregaExtra(amb, 'GM-35', { plano: { entrega: 'GM-99', spec: SPEC, tasks: [] } }); // entrega do plano difere da pasta
  const reason = recusaSemArg(amb);
  assert.match(reason, re(`entregas sem spec aprovada: ${comando('GM-31')}, ${comando('GM-32')}, ${comando('GM-33')}, ${comando('GM-34')}, ${comando('GM-35')}`));
  assert.doesNotMatch(reason, /já terminada/);
});

test('aprovar-terminada-pelo-plano: toda task integrada, adiada ou cortada ⇒ terminada, uma por estado; 1 em voo ou diário fora da tabela ⇒ na lista', () => {
  const amb = reproSemEntrega();
  entregaExtra(amb, 'GM-31', { eventos: [...integrada('T1'), ...fora('T2', 'adiada')] });
  entregaExtra(amb, 'GM-32', { eventos: [...fora('T1', 'cortada'), ...fora('T2', 'cortada')] });
  entregaExtra(amb, 'GM-33', { eventos: [...integrada('T1'), ['task.iniciada', { task: 'T2', papel: 'implementador' }]] }); // T2 em voo
  entregaExtra(amb, 'GM-34', { eventos: [...integrada('T1'), ['task.integrada', { task: 'T2', sha: 'b'.repeat(40) }]] }); // T2 integrada sem passar pela tabela
  const reason = recusaSemArg(amb);
  assert.match(reason, re(`entregas sem spec aprovada: ${comando('GM-33')}, ${comando('GM-34')}, e mais 2 já terminadas`));
});

test('aprovar-diario-fora-de-ordem-lista: plano com toda task integrada, mas diário com seq repetido na sessão ⇒ não prova término e segue na lista (com ou sem registro.md)', () => {
  const amb = reproSemEntrega();
  for (const [id, registro] of [['GM-31', false], ['GM-32', true]]) {
    const dir = entregaExtra(amb, id, { registro });
    let anterior = null;
    const linhas = [...integrada('T1'), ...integrada('T2')].map(([tipo, dados]) => {
      const linha = JSON.stringify({ seq: 1, ts: new Date(agora()).toISOString(), autor: 't@t', sessao: 'loop', agente: 'orquestrador', tipo, dados, hash_anterior: anterior === null ? null : sha(anterior) });
      anterior = linha;
      return linha;
    });
    writeFileSync(join(dir, 'events.loop.jsonl'), `${linhas.join('\n')}\n`);
  }
  const reason = recusaSemArg(amb);
  assert.match(reason, re(`entregas sem spec aprovada: ${comando('GM-31')}, ${comando('GM-32')}`));
  assert.doesNotMatch(reason, /já terminada/);
});

test('aprovar-terminada-com-id:/aprovar <ID> de uma terminada grava como hoje (1 spec.aprovada, nenhum outro evento)', () => {
  const amb = reproSemEntrega();
  const dir = entregaExtra(amb, 'GM-42', { eventos: [...integrada('T1'), ...integrada('T2')] });
  assert.match(recusaSemArg(amb), /nenhuma em curso; 1 já terminada$/);
  const antes = diario.ler(dir).map((e) => e.tipo);
  const r = hook(stdinTui(amb.dir, { command_args: 'GM-42' }));
  assert.equal(r.rc, 0, r.err);
  assert.notEqual(r.j?.decision, 'block', r.out);
  const depois = diario.ler(dir);
  assert.equal(depois.length, antes.length + 1);
  const aprovacoes = depois.filter((e) => e.tipo === 'spec.aprovada');
  assert.equal(aprovacoes.length, 1);
  assert.deepEqual(aprovacoes[0].dados, { spec: SPEC, sha256: sha(Buffer.from('spec v1\n')) });
});
