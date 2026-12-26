// GM-35 T20 (REQ-GAT-5): o ajudante `_git-do-path.mjs` cria um `git` que chama o 1º git executável do PATH de quem roda a suíte.
// Mutações em test/mutacoes/gm35-t20.json: T20a aponta para /usr/bin/git · T20b usa o último git do PATH · T20c não confere a permissão de execução.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gitDoPath } from './_git-do-path.mjs';

const sh = (arquivo, corpo, modo = 0o755) => writeFileSync(arquivo, `#!/bin/sh\n${corpo}\n`, { mode: modo });

test('git-do-path-usa-o-1o: com um git de mentira na 1ª pasta do PATH e outro na 2ª, o `git` da pasta criada chama o 1º, com os argumentos e o rc dele; arquivo sem permissão de execução é pulado', () => {
  const raiz = mkdtempSync(join(realpathSync(tmpdir()), "git-do-path-d'aspas-"));
  try {
    const [semx, um, dois, pasta] = ['semx', 'um', 'dois', 'saida'].map((n) => join(raiz, n));
    for (const d of [semx, um, dois]) mkdirSync(d);
    sh(join(semx, 'git'), 'echo "sem-permissao"; exit 9', 0o644);
    sh(join(um, 'git'), 'echo "um:$#:$1:$2"; exit 7');
    sh(join(dois, 'git'), 'echo "dois"; exit 5');
    const achada = gitDoPath(pasta, `${semx}:${um}:${dois}`);
    assert.equal(achada, pasta);
    assert.equal(existsSync(join(pasta, 'git')), true);
    const r = spawnSync(join(pasta, 'git'), ['a b', "c'd"], { encoding: 'utf8' });
    assert.equal(r.stdout, "um:2:a b:c'd\n", 'chama o 1º git executável, com os argumentos intactos');
    assert.equal(r.status, 7, 'devolve o rc dele');
    // o ajudante não é um link simbólico: é um sh com exec do caminho inteiro entre aspas simples
    const texto = readFileSync(join(pasta, 'git'), 'utf8');
    assert.match(texto, /^#!\/bin\/sh\nexec '.*d'\\''aspas.*\/um\/git' "\$@"\n$/s);
    // sem o 1º executável, a 2ª pasta ganha; o arquivo sem permissão nunca é o escolhido
    const outra = gitDoPath(join(raiz, 'saida2'), `${semx}:${dois}`);
    const r2 = spawnSync(join(outra, 'git'), [], { encoding: 'utf8' });
    assert.equal(r2.stdout, 'dois\n');
    assert.equal(r2.status, 5);
  } finally {
    rmSync(raiz, { recursive: true, force: true });
  }
});

test('git-do-path-sem-git: PATH sem git ⇒ o ajudante lança com a mensagem que diz isso; nunca cria um git que não roda', () => {
  const raiz = mkdtempSync(join(realpathSync(tmpdir()), 'git-do-path-'));
  try {
    const vazia = join(raiz, 'vazia');
    const semx = join(raiz, 'semx');
    const pasta = join(raiz, 'saida');
    mkdirSync(vazia);
    mkdirSync(semx);
    sh(join(semx, 'git'), 'exit 0', 0o644);
    for (const path of ['', vazia, `${vazia}:${semx}`]) {
      assert.throws(() => gitDoPath(pasta, path), /nenhum git executável no PATH/, `PATH ${JSON.stringify(path)}`);
      assert.equal(existsSync(join(pasta, 'git')), false, 'nada criado');
    }
  } finally {
    rmSync(raiz, { recursive: true, force: true });
  }
});
