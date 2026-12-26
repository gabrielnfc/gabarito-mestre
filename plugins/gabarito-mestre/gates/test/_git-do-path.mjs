// GM-35 T20 (REQ-GAT-5): ajudante de teste. Teste que fixa o PATH em /usr/bin:/bin cai onde o git do sistema não roda
// (macOS com o atalho do Xcode parado até a licença ser aceita) e há outro git bom no PATH de quem roda a suíte.
// `gitDoPath(pasta)` cria em `pasta` um `git` de sh que chama, pelo caminho inteiro, o 1º git executável do PATH de quem roda.
// Sem link simbólico (o git do Xcode se perde por link). A pasta guarda só o git: o PATH do caso não ganha mais nada do usuário.
import { accessSync, chmodSync, constants, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const executavel = (f) => {
  try { accessSync(f, constants.X_OK); return statSync(f).isFile(); } catch { return false; }
};

export function gitDoPath(pasta, path = process.env.PATH ?? '') {
  const real = path.split(':').filter(Boolean).map((d) => join(d, 'git')).find(executavel);
  if (real === undefined) throw new Error('nenhum git executável no PATH: não há git para o teste usar');
  mkdirSync(pasta, { recursive: true });
  const aspas = `'${real.replace(/'/g, `'\\''`)}'`;
  const alvo = join(pasta, 'git');
  writeFileSync(alvo, `#!/bin/sh\nexec ${aspas} "$@"\n`);
  chmodSync(alvo, 0o755);
  return pasta;
}
