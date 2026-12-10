/**
 * Pasta de config do Claude Code (GM-24 T1, REQ-CFG-1, plano B da T0-Q5): onde mora `plugins/installed_plugins.json` e `projects/`.
 * Zero dependência. Nunca lança.
 *
 * Fonte, em ordem:
 *  1. `env.CLAUDE_CONFIG_DIR` absoluto e sem `\0` ⇒ ele, `certo: true`.
 *  2. `transcriptPath` (só os hooks têm: `transcript_path` / `agent_transcript_path` do stdin): o `realpath` dele tem um ancestral
 *     `projects` cuja pasta-mãe X tem `plugins/installed_plugins.json` ⇒ X, `certo: true`.
 *  3. senão `HOME/.claude`, `certo: false` (a conta é desconhecida; quem chama decide). As CLIs (doctor, onboarding) não passam transcript.
 */
import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';

const valido = (v) => typeof v === 'string' && !v.includes('\0') && isAbsolute(v);

/** X do `<X>/projects/...` que contém o transcript, conferido por realpath e por `plugins/installed_plugins.json`; ou null. */
function contaDoTranscript(transcriptPath) {
  try { // qualquer valor inválido (não-string, vazio, \0, ausente) faz realpathSync lançar ⇒ null

    let atual = dirname(realpathSync(transcriptPath));
    for (;;) {
      if (basename(atual) === 'projects') {
        const conta = dirname(atual);
        return existsSync(join(conta, 'plugins', 'installed_plugins.json')) ? conta : null;
      }
      const pai = dirname(atual);
      if (pai === atual) return null;
      atual = pai;
    }
  } catch {
    return null;
  }
}

/** `{ dir, certo }`: a pasta de config do Claude Code em uso e se há fonte que a prove. */
export function dirConfigClaude(env = process.env, { transcriptPath } = {}) {
  try {
    const e = env ?? {};
    if (valido(e.CLAUDE_CONFIG_DIR)) return { dir: e.CLAUDE_CONFIG_DIR, certo: true };
    const conta = contaDoTranscript(transcriptPath);
    if (conta !== null) return { dir: conta, certo: true };
  } catch {
    /* cai no padrão incerto */
  }
  return { dir: join(homedir(), '.claude'), certo: false };
}

/** `dir` é a pasta padrão `HOME/.claude`? `realpath` quando existe; senão compara `resolve` textual. */
export function ehConfigPadrao(dir, home = homedir()) {
  const padrao = join(home, '.claude');
  const real = (p) => {
    try { return realpathSync(p); } catch { return resolve(p); }
  };
  try {
    return real(dir) === real(padrao);
  } catch {
    return false;
  }
}
