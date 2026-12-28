/**
 * GM-28 T4 (REQ-MIU-1, "Git que não roda"): o dono digitou `liberar` 7 vezes e a recusa dizia "não é um repositório" com o git parado pela licença do Xcode.
 * `raizPrincipal` e `checkoutDaSessao` (as 2 leituras do repositório de `loop.mjs`) separam:
 *   - git que não executa (executável ausente) ou que sai sem "not a git repository" (licença, dono suspeito) ⇒ `git_indisponivel`, com a causa lida do stderr em 1 linha e a saída;
 *   - pasta que não é repositório (a mensagem do git, também traduzida) ⇒ `fora_de_repo`, como antes.
 * O `git` é falso (um script no PATH do processo filho) ou o real; cada caso roda as 2 funções num processo à parte, e o hook `liberar-teto.mjs` pelo stdin do TUI.
 *
 * MUTAÇÕES (gm28-t4.json): T4c licença sai como fora_de_repo · T4d pasta fora de repositório sai como git_indisponivel.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { raizSegura } from './_raiz-segura.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));
const LOOP = join(AQUI, '..', 'scripts', 'loop.mjs');
const HOOK = join(AQUI, '..', 'scripts', 'liberar-teto.mjs');
const LICENCA = 'Agreeing to the Xcode/iOS license requires admin privileges, please run “sudo xcodebuild -license” and then retry this command.';

const novo = (prefixo) => join(raizSegura(realpathSync(mkdtempSync(join(tmpdir(), prefixo)))), 'r');
/** Pasta com um `git` falso: o script recebe `corpo` (sh). Devolve o PATH que o filho usa (só essa pasta: o `node` vai por caminho absoluto). */
function gitFalso(corpo) {
  const bin = novo('git-falso-');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'git'), `#!/bin/sh\n${corpo}\n`);
  chmodSync(join(bin, 'git'), 0o755);
  return `${bin}:/usr/bin:/bin`;
}
const stderrDoGit = (texto, rc) => gitFalso(`printf '%s\\n' '${texto}' >&2\nexit ${rc}`);
const SEM_GIT = () => { const vazio = novo('sem-git-'); mkdirSync(vazio, { recursive: true }); return vazio; };

/** Uma pasta qualquer que existe (o cwd da chamada); o `git` falso ou ausente é que decide. */
const pasta = () => { const d = novo('git-pasta-'); mkdirSync(d, { recursive: true }); return d; };

/** Roda `contexto` (a raiz principal) e `checkoutDaSessao` num processo à parte, com o PATH dado; devolve `{contexto, checkout}` = `{erro, mensagem}` ou `null` se não falhou. */
function leituras(cwd, path, extra = {}) {
  const codigo = `
    import { contexto, checkoutDaSessao } from ${JSON.stringify(LOOP)};
    const f = (fn) => { try { fn(); return null; } catch (e) { return { erro: e.erro ?? null, mensagem: e.message }; } };
    const cwd = process.argv[1];
    process.stdout.write(JSON.stringify({ contexto: f(() => contexto(cwd, { entrega: 'GM-10' })), checkout: f(() => checkoutDaSessao(cwd)) }));
  `;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', codigo, cwd], { encoding: 'utf8', env: { PATH: path, HOME: tmpdir(), GIT_CEILING_DIRECTORIES: dirname(cwd), ...extra }, timeout: 60_000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return JSON.parse(r.stdout);
}

test('git-indisponivel-diz-a-causa: git falso que sai com a mensagem da licença ⇒ git_indisponivel citando a licença e o comando, nas 2 leituras', () => {
  const r = leituras(pasta(), stderrDoGit(LICENCA, 69));
  for (const fn of ['contexto', 'checkout']) {
    assert.equal(r[fn]?.erro, 'git_indisponivel', `${fn}: ${JSON.stringify(r[fn])}`);
    assert.match(r[fn].mensagem, /Xcode\/iOS license requires admin privileges/, `${fn}: a causa vem do stderr do git`);
    assert.match(r[fn].mensagem, /sudo xcodebuild -license/, `${fn}: o comando que conserta`);
    assert.match(r[fn].mensagem, /saída: rode "sudo xcodebuild -license" num terminal e aceite a licença, ou ponha no PATH um git que rode; nada foi feito$/, `${fn}: a saída repete o comando`);
    assert.doesNotMatch(r[fn].mensagem, /não é um (repositório|checkout) git/, `${fn}: nunca a mensagem de pasta fora de repositório`);
    assert.equal(r[fn].mensagem.includes('\n'), false, `${fn}: a causa vai em 1 linha`);
  }
});

test('git-indisponivel-causa-em-1-linha-e-curta: stderr de várias linhas e longo vira 1 linha com teto', () => {
  const longo = `linha um\nlinha dois ${'x'.repeat(2000)}`;
  const r = leituras(pasta(), gitFalso(`cat >&2 <<'FIM'\n${longo}\nFIM\nexit 70`));
  for (const fn of ['contexto', 'checkout']) {
    assert.equal(r[fn]?.erro, 'git_indisponivel');
    assert.equal(r[fn].mensagem.includes('\n'), false);
    assert.match(r[fn].mensagem, /linha um linha dois x/, 'as linhas do stderr se juntam por espaço');
    assert.ok(r[fn].mensagem.length < 700, `a mensagem tem teto (${r[fn].mensagem.length})`);
  }
});

test('git-indisponivel-ausente-do-path: git fora do PATH ⇒ git_indisponivel com a saída (instalar o git ou pô-lo no PATH), nas 2 leituras', () => {
  const r = leituras(pasta(), SEM_GIT());
  for (const fn of ['contexto', 'checkout']) {
    assert.equal(r[fn]?.erro, 'git_indisponivel', `${fn}: ${JSON.stringify(r[fn])}`);
    assert.match(r[fn].mensagem, /^o git não roda \(o git não está no PATH\); saída: /);
    assert.match(r[fn].mensagem, /instale o git ou ponha/i);
  }
});

test('git-indisponivel-sem-permissao-de-execucao: o arquivo git sem o bit de execução (EACCES, o git não executou) ⇒ git_indisponivel com o código, nas 2 leituras', () => {
  const bin = novo('git-sem-x-');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'git'), '#!/bin/sh\nexit 0\n');
  chmodSync(join(bin, 'git'), 0o644);
  const r = leituras(pasta(), bin);
  for (const fn of ['contexto', 'checkout']) {
    assert.equal(r[fn]?.erro, 'git_indisponivel', `${fn}: ${JSON.stringify(r[fn])}`);
    assert.match(r[fn].mensagem, /^o git não roda \(o git não executou \(EACCES\)\); saída: /);
  }
});

test('git-indisponivel-causa-no-limite-do-teto: 240 caracteres de stderr passam inteiros; 241 saem cortados em 240 com reticências', () => {
  const dentro = leituras(pasta(), stderrDoGit('a'.repeat(240), 70));
  const fora = leituras(pasta(), stderrDoGit('a'.repeat(241), 70));
  for (const fn of ['contexto', 'checkout']) {
    assert.ok(dentro[fn].mensagem.includes(`(${'a'.repeat(240)});`), `${fn}: 240 inteiros, sem reticências`);
    assert.ok(fora[fn].mensagem.includes(`(${'a'.repeat(240)}…);`), `${fn}: 241 cortam em 240 e marcam o corte`);
    assert.equal(fora[fn].mensagem.includes('a'.repeat(241)), false, `${fn}: o 241º não passa`);
  }
});

test('git-indisponivel-sai-sem-a-mensagem-de-repositorio: o git roda mas recusa por outro motivo (dono suspeito) ⇒ git_indisponivel, não fora_de_repo', () => {
  const r = leituras(pasta(), stderrDoGit("fatal: detected dubious ownership in repository at '/x'", 128));
  for (const fn of ['contexto', 'checkout']) {
    assert.equal(r[fn]?.erro, 'git_indisponivel', `${fn}: ${JSON.stringify(r[fn])}`);
    assert.match(r[fn].mensagem, /dubious ownership/);
    assert.match(r[fn].mensagem, /^o git recusou \(fatal: detected dubious ownership.*\); saída: rode o comando que a causa indica; nada foi feito$/, `${fn}: o git rodou e recusou: a frase não manda pôr no PATH "um git que rode"`);
    assert.doesNotMatch(r[fn].mensagem, /não roda|que rode/, `${fn}: nem "o git não roda" nem "um git que rode"`);
  }
});

test('git-indisponivel-licenca-depois-de-aviso-longo: o comando da licença vem depois de 300 caracteres de aviso ⇒ a saída ainda manda rodá-lo (o comando se procura na linha inteira, não na causa cortada)', () => {
  const aviso = `warning: ${'x'.repeat(300)} `;
  const r = leituras(pasta(), stderrDoGit(`${aviso}${LICENCA}`, 69));
  for (const fn of ['contexto', 'checkout']) {
    assert.equal(r[fn]?.erro, 'git_indisponivel', `${fn}: ${JSON.stringify(r[fn])}`);
    assert.match(r[fn].mensagem, /^o git não roda \(warning: x+…\)/, `${fn}: a causa sai cortada em 240`);
    assert.equal(r[fn].mensagem.split('; saída:')[0].includes('sudo xcodebuild'), false, `${fn}: o corte da causa está antes do comando`);
    assert.match(r[fn].mensagem, /; saída: rode "sudo xcodebuild -license" num terminal e aceite a licença, ou ponha no PATH um git que rode; nada foi feito$/, `${fn}: a saída é a da licença, não a genérica`);
  }
});

test('git-indisponivel-fora-de-repositorio: pasta que não é repositório (git real) ⇒ fora_de_repo, como antes', () => {
  const r = leituras(pasta(), process.env.PATH);
  assert.equal(r.contexto?.erro, 'fora_de_repo', JSON.stringify(r));
  assert.match(r.contexto.mensagem, /^não é um repositório git \(fatal: not a git repository/);
  assert.equal(r.checkout?.erro, 'fora_de_repo', JSON.stringify(r));
  assert.match(r.checkout.mensagem, /^não é um checkout git \(fatal: not a git repository/);
});

test('git-indisponivel-fora-de-repositorio-traduzido: o git diz "não é um repositório" em português e inglês só com LC_ALL=C ⇒ fora_de_repo (a sonda em inglês)', () => {
  // A sonda só diz "não é repositório" para a MESMA pasta (`-C <pasta>`) e sem o GIT_DIR que o ambiente do dono possa ter (o `ambienteGit` do CLI o tira): qualquer outro caso sai 0 (um repositório).
  const d = pasta();
  const traduzido = gitFalso([
    'if [ -n "$GIT_DIR" ]; then exit 0; fi',
    `if [ "$LC_ALL" = "C" ]; then if [ "$1" = "-C" ] && [ "$2" = "${d}" ]; then echo 'fatal: not a git repository (or any of the parent directories): .git' >&2; exit 128; fi; exit 0; fi`,
    "echo 'fatal: não é um repositório git (ou qualquer um dos diretórios pai): .git' >&2",
    'exit 128',
  ].join('\n'));
  const r = leituras(d, traduzido, { LC_ALL: 'pt_BR.UTF-8', GIT_DIR: '/nao/importa/.git' });
  assert.equal(r.contexto?.erro, 'fora_de_repo', JSON.stringify(r));
  assert.match(r.contexto.mensagem, /^não é um repositório git \(fatal: não é um repositório git/, 'a mensagem é a de sempre, com o que o git disse');
  assert.equal(r.checkout?.erro, 'fora_de_repo', JSON.stringify(r));
  assert.match(r.checkout.mensagem, /^não é um checkout git \(fatal: não é um repositório git/);
});

test('git-indisponivel-mensagem-em-ingles-basta-sem-sonda: com "not a git repository" na 1ª resposta, 1 chamada por leitura (a sonda em inglês só roda quando a frase falta)', () => {
  const log = join(novo('git-log-'), 'chamadas.log');
  mkdirSync(dirname(log), { recursive: true });
  const r = leituras(pasta(), gitFalso(`echo x >> "$LOG_DO_GIT"\necho 'fatal: not a git repository (or any of the parent directories): .git' >&2\nexit 128`), { LOG_DO_GIT: log });
  assert.equal(r.contexto?.erro, 'fora_de_repo');
  assert.equal(r.checkout?.erro, 'fora_de_repo');
  assert.equal(readFileSync(log, 'utf8').trim().split('\n').length, 2, 'contexto e checkout: 1 chamada cada, sem sonda');
});

test('git-indisponivel-sonda-que-passa-nao-vira-fora-de-repo: a 1ª chamada falha sem a mensagem e a sonda em inglês roda ⇒ continua git_indisponivel', () => {
  const instavel = gitFalso(`if [ "$LC_ALL" = "C" ]; then echo ok; exit 0; fi\necho 'fatal: unable to read config' >&2\nexit 128`);
  const r = leituras(pasta(), instavel);
  assert.equal(r.contexto?.erro, 'git_indisponivel', JSON.stringify(r));
  assert.equal(r.checkout?.erro, 'git_indisponivel', JSON.stringify(r));
});

test('git-indisponivel-checkout-inexistente: o git sai 0 e imprime uma pasta que não existe ⇒ o erro do fs passa como é (ENOENT), nem git_indisponivel nem fora_de_repo', () => {
  const codigo = `
    import { checkoutDaSessao } from ${JSON.stringify(LOOP)};
    try { checkoutDaSessao(process.argv[1]); process.stdout.write('{}'); } catch (e) { process.stdout.write(JSON.stringify({ erro: e.erro ?? null, code: e.code ?? null, mensagem: e.message })); }
  `;
  const cwd = pasta();
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', codigo, cwd], { encoding: 'utf8', env: { PATH: gitFalso("echo '/nao/existe/checkout'"), HOME: tmpdir() }, timeout: 60_000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const o = JSON.parse(r.stdout);
  assert.equal(o.erro, null, JSON.stringify(o));
  assert.equal(o.code, 'ENOENT', JSON.stringify(o));
  assert.match(o.mensagem, /ENOENT.*'\/nao'/);
});

test('git-indisponivel-dentro-de-repositorio-nada-muda: repositório real ⇒ nenhuma das 2 leituras falha', () => {
  const d = pasta();
  const real = spawnSync('git', ['init', '-q', '-b', 'main', d], { encoding: 'utf8' });
  assert.equal(real.status, 0, real.stderr);
  const r = leituras(d, process.env.PATH);
  assert.deepEqual(r, { contexto: null, checkout: null });
});

// ── o hook do dono repassa a mensagem sem mudar ──────────────────────────────────────────────────────────────────────────────────────────────
function hookLiberar(cwd, path) {
  const entrada = JSON.stringify({ command_name: 'gabarito-mestre:liberar', command_args: 'T1', session_id: 'dono-1', cwd });
  const r = spawnSync(process.execPath, [HOOK], { input: entrada, encoding: 'utf8', env: { PATH: path, HOME: tmpdir(), GIT_CEILING_DIRECTORIES: dirname(cwd) }, timeout: 60_000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return JSON.parse(r.stdout);
}

test('liberar-do-dono-com-git-parado: pelo hook liberar-teto, a recusa traz git_indisponivel e a causa, não fora_de_repo', () => {
  const o = hookLiberar(pasta(), stderrDoGit(LICENCA, 69));
  assert.equal(o.decision, 'block');
  assert.match(o.reason, /^Liberação recusada: git_indisponivel: /);
  assert.match(o.reason, /Xcode\/iOS license requires admin privileges/);
  assert.match(o.reason, /sudo xcodebuild -license/);
  assert.doesNotMatch(o.reason, /fora_de_repo|não é um repositório/);
});

test('liberar-do-dono-fora-de-repositorio: pelo hook, pasta que não é repositório segue fora_de_repo', () => {
  const o = hookLiberar(pasta(), process.env.PATH);
  assert.equal(o.decision, 'block');
  assert.match(o.reason, /^Liberação recusada: fora_de_repo: não é um repositório git/);
});
