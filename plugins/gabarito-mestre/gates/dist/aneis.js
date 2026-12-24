/**
 * Anéis fixos da guarda (REQ-GRD-5, Q14, Q15) e o leitor de Bash que os alimenta. Puro: sem I/O, sem `process.env`.
 *
 * - Segredo bloqueia leitura e escrita. Integridade bloqueia só escrita (Q2).
 * - O leitor de Bash é deliberadamente pequeno (E1:56): segmenta por `&&`, `||`, `;`, `|`, `&`, quebra de
 *   linha, parênteses e crases, respeita aspas, junta `\`+quebra, corta comentário, lê `$(…)`/crases dentro de
 *   aspas duplas (um nível) e descarta prefixos transparentes (Q10, palavras de controle, `@versão` de npx).
 *   Heredoc: o corpo é dado quando todo comando da linha o lê como dado (`cat`, `git`, `tee`…); com delimitador sem
 *   aspas, `$(…)` e crases do corpo valem como comando; interpretador na linha (`sh`, `bash`, `python`, `| bash`) ou
 *   terminador ausente ⇒ o corpo é lido como comando. Sem tokenizador completo, sem backreference.
 * - Teto de 65 536 caracteres (UTF-16) por comando: `segmentar` só lê o início; `decidir` pede (orquestrador) ou nega
 *   (subagent) o que passa disso, porque a cauda não foi inspecionada (Q17, proposta pendente do dono).
 */

import { posix } from 'node:path';
                                           

                                             

                        
                                                                                                                 
              
                                                                                           
              
                                                         
                 
                                                                                                         
                
                                                   
                   
                             
                   
                      
                     
  

                                                    
                                          

const NEUTRO = '\u0000';
const SUBST = '\u0001';
export const TETO_COMANDO = 65536;

                                                                 

/** Lê o delimitador de um heredoc; `k` aponta para o que vem depois de `<<`. `null` se não houver palavra. */
function lerDelimitador(src        , k        )                                     {
  const n = src.length;
  let tabs = false;
  if (src[k] === '-') {
    tabs = true;
    k++;
  }
  while (src[k] === ' ' || src[k] === '\t') k++;
  const ini = k;
  let delim = '';
  let citado = false;
  while (k < n) {
    const c = src[k];
    if (c === "'") {
      const j = src.indexOf("'", k + 1);
      if (j < 0) return null;
      citado = true;
      delim += src.slice(k + 1, j);
      k = j + 1;
    } else if (c === '"') {
      citado = true;
      k++;
      while (k < n && src[k] !== '"') {
        if (src[k] === '\\' && k + 1 < n) k++;
        delim += src[k++];
      }
      if (k >= n) return null;
      k++;
    } else if (c === '\\') {
      citado = true;
      if (k + 1 < n) delim += src[k + 1];
      k += 2;
    } else if (/[\s;&|<>()]/.test(c)) break;
    else delim += src[k++];
  }
  if (k === ini || delim === '') return null;
  return { h: { delim, citado, tabs }, fim: k };
}

/**
 * Corpo de um heredoc: `ini` é o primeiro caractere da primeira linha do corpo. Devolve o corpo e o índice do `\n`
 * (ou do fim) que fecha a linha do terminador; `null` se o terminador não existe (corpo lido como comando).
 */
function corpoDeHeredoc(src        , ini        , h         )                                        {
  const n = src.length;
  let pos = ini;
  for (;;) {
    let e = src.indexOf('\n', pos);
    const ultima = e < 0;
    if (ultima) e = n;
    let linha = src.slice(pos, e);
    if (h.tabs) linha = linha.replace(/^\t+/, '');
    if (linha === h.delim) return { corpo: src.slice(ini, pos), fim: e };
    if (ultima) return null;
    pos = e + 1;
  }
}

const MAX_HEREDOCS = 16;

function fimDeSubstituicao(src        , ini        , abre        )         {
  // `ini` aponta para o primeiro caractere depois de `$(` ou da crase de abertura.
  if (abre === '`') {
    const j = src.indexOf('`', ini);
    return j < 0 ? src.length : j;
  }
  let prof = 1;
  const pend            = [];
  const sem = new Set        ();
  for (let j = ini; j < src.length; j++) {
    const c = src[j];
    if (c === '\\') j++;
    else if (c === "'") {
      const k = src.indexOf("'", j + 1);
      if (k > 0) j = k;
    } else if (c === '"') {
      let k = j + 1;
      while (k < src.length && src[k] !== '"') k += src[k] === '\\' ? 2 : 1;
      if (k < src.length) j = k;
    } else if (c === '<' && src[j + 1] === '<' && src[j + 2] !== '<' && src[j - 1] !== '<') {
      const d = lerDelimitador(src, j + 2);
      if (d && pend.length < MAX_HEREDOCS) {
        pend.push(d.h);
        j = d.fim - 1;
      } else j++;
    } else if (c === '\n' && pend.length) {
      let fim = j;
      for (const h of pend) {
        if (sem.has(h.delim)) continue;
        const r = corpoDeHeredoc(src, fim + 1, h);
        if (r) fim = r.fim;
        else sem.add(h.delim);
      }
      pend.length = 0;
      j = fim;
    } else if (c === '(') prof++;
    else if (c === ')' && --prof === 0) return j;
  }
  return src.length;
}

/** `$(…)` e crases no corpo de um heredoc sem aspas: o shell executa. */
function expansoesDoCorpo(corpo        )           {
  const out           = [];
  for (let i = 0; i < corpo.length; i++) {
    const c = corpo[i];
    if (c === '\\') i++;
    else if (c === '$' && corpo[i + 1] === '(') {
      const fim = fimDeSubstituicao(corpo, i + 2, '(');
      out.push(corpo.slice(i + 2, fim));
      i = fim;
    } else if (c === '`') {
      const fim = fimDeSubstituicao(corpo, i + 1, '`');
      out.push(corpo.slice(i + 1, fim));
      i = fim;
    }
  }
  return out;
}

// Quem lê o heredoc só como dado. Qualquer outro comando na linha (sh, bash, python, ssh, …) faz do corpo um script.
const LE_COMO_DADO = new Set([
  'cat', 'tee', 'git', 'gh', 'wc', 'sort', 'uniq', 'head', 'tail', 'tr', 'cut', 'grep', 'egrep', 'fgrep', 'rg', 'jq', 'diff', 'cmp',
  'base64', 'shasum', 'sha256sum', 'md5sum', 'nl', 'fold', 'column', 'echo', 'printf',
]);

function lexar(src        )                                      {
  const segs          = [];
  const extras           = [];
  let toks        = [];
  let ini = 0;
  let cur = '';
  let curE = '';
  let palavra = false;
  let aspas = '';
  const n = src.length;
  const pendentes            = [];
  const semTerminador = new Set        ();
  let linhaIni = 0;

  const fimPalavra = () => {
    if (palavra) toks.push({ t: cur, e: curE });
    cur = '';
    curE = '';
    palavra = false;
  };
  const fimSegmento = (fim        , proximo        ) => {
    fimPalavra();
    const cru = src.slice(ini, fim).trim();
    if (toks.length) segs.push({ cru, toks });
    toks = [];
    ini = proximo;
  };
  const literal = (c        ) => {
    cur += c;
    curE += c === '$' ? NEUTRO : c;
  };

  for (let i = 0; i < n; i++) {
    const c = src[i];
    if (aspas === "'") {
      if (c === "'") aspas = '';
      else literal(c);
      continue;
    }
    if (aspas === '"') {
      if (c === '"') aspas = '';
      else if (c === '\\' && i + 1 < n && '"\\$`'.includes(src[i + 1])) {
        cur += src[i + 1];
        curE += src[i + 1] === '$' ? NEUTRO : src[i + 1];
        i++;
      } else if ((c === '$' && src[i + 1] === '(') || c === '`') {
        const abre = c === '`' ? '`' : '$(';
        const comeco = i + abre.length;
        const fim = fimDeSubstituicao(src, comeco, c === '`' ? '`' : '(');
        const dentro = src.slice(comeco, fim);
        if (dentro.trim() === 'pwd') {
          cur += '$PWD';
          curE += '$PWD';
        } else {
          extras.push(dentro);
          cur += SUBST;
          curE += SUBST;
        }
        i = fim;
      } else {
        cur += c;
        curE += c;
      }
      continue;
    }
    if (c === "'" || c === '"') {
      aspas = c;
      palavra = true;
      continue;
    }
    if (c === '\\') {
      if (src[i + 1] === '\n') {
        i++;
        continue;
      }
      if (i + 1 < n) {
        literal(src[i + 1]);
        palavra = true;
        i++;
      }
      continue;
    }
    if (c === '#' && !palavra) {
      let j = src.indexOf('\n', i);
      if (j < 0) j = n;
      fimSegmento(i, j);
      i = j - 1;
      continue;
    }
    if (c === '\n' && pendentes.length) {
      fimSegmento(i, i + 1);
      // O corpo só é dado se todo comando da linha o lê como dado; senão segue lexado como comando.
      const dado = segs.slice(linhaIni).every((b) => montar(b, 3).every((m) => m.cmd === '' || LE_COMO_DADO.has(m.cmd)));
      let fim = i;
      for (const h of pendentes) {
        if (semTerminador.has(h.delim)) continue;
        const r = corpoDeHeredoc(src, fim + 1, h);
        if (!r) {
          semTerminador.add(h.delim);
          continue;
        }
        if (dado) {
          if (!h.citado) for (const e of expansoesDoCorpo(r.corpo)) extras.push(e);
          fim = r.fim;
        }
      }
      pendentes.length = 0;
      i = fim;
      linhaIni = segs.length;
      continue;
    }
    if (c === '\n' || c === ';' || c === '(' || c === ')' || c === '`') {
      fimSegmento(i, i + 1);
      if (c === '\n') linhaIni = segs.length;
      continue;
    }
    if (c === '&') {
      if (src[i + 1] === '&') {
        fimSegmento(i, i + 2);
        i++;
      } else fimSegmento(i, i + 1);
      continue;
    }
    if (c === '|') {
      if (src[i + 1] === '|' || src[i + 1] === '&') {
        fimSegmento(i, i + 2);
        i++;
      } else fimSegmento(i, i + 1);
      continue;
    }
    if (c === '>' || c === '<') {
      if (palavra && /^\d+$/.test(cur)) {
        cur = '';
        curE = '';
        palavra = false;
      } else fimPalavra();
      let j = i;
      while (src[j + 1] === c) j++;
      if (c === '>' && src[j + 1] === '&') {
        // `2>&1`: duplicação de descritor, não é arquivo.
        j++;
        while (j + 1 < n && /[\d-]/.test(src[j + 1])) j++;
        i = j;
        continue;
      }
      if (c === '>' && src[j + 1] === '|') j++;
      toks.push({ t: '', e: '', op: c });
      if (c === '<' && j - i === 1) {
        const d = lerDelimitador(src, j + 1);
        if (d && pendentes.length < MAX_HEREDOCS) {
          pendentes.push(d.h);
          toks.push({ t: '', e: '' });
          j = d.fim - 1;
        }
      }
      i = j;
      continue;
    }
    if (c === ' ' || c === '\t') {
      fimPalavra();
      continue;
    }
    cur += c;
    curE += c;
    palavra = true;
  }
  fimSegmento(n, n);
  return { segs, extras };
}

const SUDO_VALOR = new Set(['-u', '-g', '-h', '-p', '-C', '-D', '-R', '-T', '-U']);
const ENV_VALOR = new Set(['-u', '-C', '-S', '--unset', '--chdir']);
const RUNNER_VALOR = new Set(['-p', '--package']);
const SEM_VALOR = new Set        ();
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh']);
// Palavras de controle e `!`/`{`: o comando de verdade é o que vem depois.
const CONTROLE = new Set(['then', 'do', 'else', 'elif', 'while', 'until', 'if', '!', '{', '}', 'fi', 'done']);

function base(cmd        )         {
  return cmd.slice(cmd.lastIndexOf('/') + 1);
}

function montar(b       , profundidade        )             {
  const w           = [];
  const x           = [];
  const saidas           = [];
  const entradas           = [];
  for (let i = 0; i < b.toks.length; i++) {
    const k = b.toks[i];
    if (k.op) {
      const alvo = b.toks[i + 1];
      if (alvo && alvo.op === undefined) {
        (k.op === '>' ? saidas : entradas).push(alvo.t);
        i++;
      }
      continue;
    }
    w.push(k.t);
    x.push(k.e);
  }

  // Índice em vez de `splice`: linear mesmo com milhares de tokens.
  let p = 0;
  const atribs           = [];
  const atrib = (t        ) => /^[A-Za-z_]\w*=/.test(t);
  const pularFlags = (comValor             ) => {
    while (p < w.length && (w[p].startsWith('-') || atrib(w[p]))) {
      const f = w[p++];
      if (atrib(f)) atribs.push(f); // atribuição depois de `env`/`sudo` vale para o comando (GM-22 r1, DT4)
      if (f === '--') break;
      if (comValor.has(f) && p < w.length) p++;
    }
  };
  let runner = false;
  for (let guarda = 0; guarda < 16 && p < w.length; guarda++) {
    if (atrib(w[p])) {
      atribs.push(w[p++]);
      continue;
    }
    const cabeca = base(w[p]);
    if (CONTROLE.has(cabeca)) p++;
    else if (cabeca === 'sudo') {
      p++;
      pularFlags(SUDO_VALOR);
    } else if (cabeca === 'env') {
      p++;
      pularFlags(ENV_VALOR);
    } else if (cabeca === 'command' || cabeca === 'time' || cabeca === 'nohup') {
      p++;
      pularFlags(SEM_VALOR);
    } else if (cabeca === 'npx' || cabeca === 'bunx') {
      p++;
      pularFlags(RUNNER_VALOR);
      runner = true;
    } else if ((cabeca === 'pnpm' || cabeca === 'yarn') && w[p + 1] === 'dlx') {
      p += 2;
      pularFlags(RUNNER_VALOR);
      runner = true;
    } else if ((cabeca === 'npm' || cabeca === 'pnpm') && w[p + 1] === 'exec') {
      p += 2;
      pularFlags(RUNNER_VALOR);
      runner = true;
    } else break;
  }
  if (p >= w.length) return atribs.length || saidas.length || entradas.length ? [{ cru: b.cru, cmd: '', args: [], exp: [], atribs, saidas, entradas }] : [];

  let primeiro = w[p];
  if (runner) {
    // `vercel@latest` ⇒ `vercel`; pacote com escopo (`@x/y`) mantém o `@` inicial.
    const at = primeiro.indexOf('@', 1);
    if (at > 0) primeiro = primeiro.slice(0, at);
  }
  const cmd = base(primeiro);
  const args = w.slice(p + 1);
  const exp = x.slice(p + 1);

  if (SHELLS.has(cmd) && profundidade < 3) {
    const k = args.findIndex((a) => /^-[a-zA-Z]*c[a-zA-Z]*$/.test(a));
    if (k >= 0 && typeof args[k + 1] === 'string') return segmentar(args[k + 1], profundidade + 1);
  }
  return [{ cru: b.cru, cmd, args, exp, atribs, saidas, entradas }];
}

export function segmentar(comando        , profundidade = 0)             {
  const src = profundidade === 0 && comando.length > TETO_COMANDO ? comando.slice(0, TETO_COMANDO) : comando;
  const { segs, extras } = lexar(src);
  const out             = [];
  for (const b of segs) for (const s of montar(b, profundidade)) out.push(s);
  if (profundidade < 3) for (const e of extras) for (const s of segmentar(e, profundidade + 1)) out.push(s);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Caminhos

function resolver(caminho        , contexto          , cwd                )                                   {
  let p = caminho.trim();
  p = p.replace(/\$\{?CLAUDE_PLUGIN_ROOT\}?/g, contexto.pluginRoot ?? '$CLAUDE_PLUGIN_ROOT');
  const base = cwd && cwd.startsWith('/') ? cwd : contexto.raiz && contexto.raiz.startsWith('/') ? contexto.raiz : null;
  if (base) p = p.replace(/\$\{?PWD\}?/g, base);
  p = p.replace(/^\$\{?HOME\}?/, '~');
  if (!p.startsWith('/') && !p.startsWith('~') && !p.startsWith('$') && base) p = posix.resolve(base, p);
  let norm = posix.normalize(p).replace(/^\.\//, '');
  if (norm.length > 1) norm = norm.replace(/\/+$/, '');
  const raiz = contexto.raiz ? contexto.raiz.replace(/\/+$/, '') : null;
  const rels           = [];
  if (norm.startsWith('/')) {
    // REQ-POU-2: o caminho é medido contra TODA raiz que o contém, sem distinção de caixa; raiz nova só acrescenta anel.
    // A única subtração: `rel` do principal da sessão não conta para o que está dentro de `.harness/worktrees/<n>` registrada, caixa exata.
    const ancora = (contexto                                         ).ancora ?? null;
    const isentas = ((contexto                                           ).raizesIsentas ?? []);
    const isento = isentas.some((w) => norm.startsWith(`${w}/`));
    const baixo = norm.toLowerCase();
    const vistas = new Set        ();
    for (const c of [raiz, ...raizesDeAnel(contexto)]) {
      if (typeof c !== 'string' || c === '' || vistas.has(c)) continue;
      vistas.add(c);
      const cb = c.toLowerCase();
      if (baixo !== cb && !baixo.startsWith(`${cb}/`)) continue;
      if (isento && c === ancora) continue;
      rels.push(baixo === cb ? '' : norm.slice(c.length + 1));
    }
  } else if (!norm.startsWith('~') && !norm.startsWith('..') && !norm.startsWith('$')) rels.push(norm === '.' ? '' : norm);
  return { norm, rels };
}

/** As raízes do anel (sem barra final, caixa original), vindas de `guarda.ts` (`raizesDeAnel`); vazia sem contexto. */
function raizesDeAnel(contexto          )           {
  const r = (contexto                                          ).raizesDeAnel;
  return Array.isArray(r) ? r.map((x) => x.replace(/\/+$/, '')) : [];
}

/** As raízes da pausa (minúsculas, sem barra final), vindas de `guarda.ts`; vazia fora de repo ou sem contexto. */
function raizesDePausa(contexto          )           {
  const r = (contexto                                    ).raizes;
  return Array.isArray(r) ? r.map((x) => x.replace(/\/+$/, '').toLowerCase()) : [];
}

// `.githooks` e `.husky` (GM-22, DT5): onde o instalador grava `commit-msg` e `pre-push`; escrever ali desliga o gate local.
const AREAS_DIR = ['.harness', 'tools/gabarito-gates', '.github/workflows', '.git/refs/remotes', '.githooks', '.husky'];
/** Variáveis que injetam config do git (`core.hooksPath`) sem passar por `-c` (GM-22, DT4). */
const ATRIB_CONFIG_GIT = /^(GIT_CONFIG_PARAMETERS|GIT_CONFIG_COUNT|GIT_CONFIG_KEY_\d+|GIT_CONFIG_VALUE_\d+)=/;
const ANCESTRAIS = ['tools', '.github', '.claude', '.git', '.git/refs'];

export function anelDeCaminho(caminho        , contexto          , cwd                )              {
  if (caminho.trim() === '') return null;
  const { norm, rels } = resolver(caminho, contexto, cwd);
  const segs = norm.split('/').filter((s) => s !== '' && s !== '.');
  const nome = segs.length ? segs[segs.length - 1] : '';
  const minusculo = nome.toLowerCase();

  // Segredo (leitura e escrita): `.env*` literal, só `.env.example` é exceção; sem distinção de caixa.
  if (minusculo.startsWith('.env') && minusculo !== '.env.example') return 'segredo';
  if (/^[^.][\s\S]*\.(pem|key)$/i.test(nome)) return 'segredo';
  if (segs.includes('.aws')) return 'segredo';
  for (let i = 0; i + 1 < segs.length; i++) if (segs[i] === '.config' && segs[i + 1] === 'gh') return 'segredo';

  // Integridade (só escrita; quem chama decide).
  // Kill switch: qualquer caminho terminado em `.harness/PAUSAR`, de qualquer raiz (o do checkout principal visto da worktree).
  // Sem distinção de caixa (APFS), como o resto dos anéis.
  if (segs.length >= 2 && segs[segs.length - 2].toLowerCase() === '.harness' && minusculo === 'pausar') return 'integridade';
  // Interruptor de autonomia do orquestrador (`~/.claude/gabarito-autonomia.json`): o agente nunca o liga. Casa pelo fim do caminho
  // (`~`, absoluto, qualquer home): na dúvida, pede. Leitura segue livre (quem chama só olha este anel em escrita).
  if (segs.length >= 2 && segs[segs.length - 2].toLowerCase() === '.claude' && minusculo === 'gabarito-autonomia.json') return 'integridade';
  // O diretório `.harness` de cada raiz em que a pausa é lida (a lista de `guarda.ts`), não só o da raiz do cwd.
  const baixo = norm.toLowerCase();
  for (const r of raizesDePausa(contexto)) if (baixo === `${r}/.harness`) return 'integridade';
  if (contexto.pluginRoot) {
    const pr = contexto.pluginRoot.replace(/\/+$/, '');
    if (norm === pr || norm.startsWith(`${pr}/`)) return 'integridade';
  }
  for (const rel of rels) {
    // Sem distinção de caixa: o APFS padrão do macOS não distingue.
    const r = rel.toLowerCase();
    if (r === 'harness.config.json') return 'integridade';
    if (r === '.git' || r.startsWith('.git/')) return 'integridade';
    for (const d of AREAS_DIR) if (r === d || r.startsWith(`${d}/`)) return 'integridade';
    if (/^\.claude\/settings[^/]*\.json$/.test(r)) return 'integridade';
  }
  return null;
}

/** `.harness/PAUSAR`, `.harness` ou a raiz de uma raiz de pausa, em qualquer grafia de caixa (alvo de `git rm|mv`). */
function alvoDePausa(caminho        , contexto          , cwd                )          {
  if (caminho.trim() === '') return false;
  const { norm } = resolver(caminho, contexto, cwd);
  const segs = norm.toLowerCase().split('/').filter((x) => x !== '' && x !== '.');
  const ult = segs[segs.length - 1];
  if (ult === '.harness' || (ult === 'pausar' && segs[segs.length - 2] === '.harness')) return true;
  return raizesDePausa(contexto).includes(norm.toLowerCase());
}

/** `.harness/PAUSAR` escrito inteiro, em qualquer grafia de caixa. Falha ao resolver nunca libera nem lança: devolve false (o veredito de antes). */
function arquivoDePausa(caminho        , contexto          , cwd                )          {
  try {
    if (caminho.trim() === '') return false;
    const { norm } = resolver(caminho, contexto, cwd);
    const segs = norm.toLowerCase().split('/').filter((x) => x !== '' && x !== '.');
    return segs[segs.length - 1] === 'pausar' && segs[segs.length - 2] === '.harness';
  } catch {
    return false;
  }
}

/** Remoção de um diretório que contém uma área de integridade (`rm -rf .github`). */
export function ancestralDeIntegridade(caminho        , contexto          , cwd                )          {
  if (caminho.trim() === '') return false;
  const { norm, rels } = resolver(caminho, contexto, cwd);
  if (contexto.pluginRoot) {
    const pr = contexto.pluginRoot.replace(/\/+$/, '');
    if (pr.startsWith(`${norm}/`)) return true;
  }
  // A própria raiz de cada checkout em que a pausa é lida contém `.harness/PAUSAR`.
  const baixo = norm.toLowerCase();
  if (raizesDePausa(contexto).includes(baixo)) return true;
  return rels.some((rel) => rel === '' || ANCESTRAIS.includes(rel));
}

// ---------------------------------------------------------------------------------------------------------------
// Git (Q14): lista permitida por capacidade

const GIT_GLOBAIS_COM_VALOR = new Set(['-C', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--super-prefix', '--attr-source', '--shallow-file']);
const GIT_PERMITIDOS = new Set([
  '', 'add', 'commit', 'status', 'diff', 'log', 'show', 'checkout', 'switch', 'restore', 'branch', 'rev-parse',
  'merge-base', 'check-ignore', 'stash', 'rebase', 'cherry-pick', 'reset', 'blame', 'grep', 'ls-files', 'mv', 'rm',
  // T21 (D4): leitores. `--output` neles cai no anel (abaixo). `tag`, `worktree`, `merge-tree` e `update-ref` seguem fora.
  'ls-tree', 'cat-file', 'rev-list', 'show-ref', 'for-each-ref', 'describe', 'diff-tree', 'shortlog', 'name-rev',
]);
// `--output=<arquivo>` escreve (e trunca) em log, diff, show, blame, shortlog, rev-list, diff-tree, cherry-pick, range-diff, format-patch, whatchanged
// (git 2.50.1). O git não aceita abreviação. Em qualquer `git`, para os dois papéis: cai no anel.
const GIT_OUTPUT = /^--output(?:=|$)/;
// Q16: o orquestrador só é interrompido por estes; todo outro `git` segue o prompt nativo.
const GIT_PEDE_ORQUESTRADOR = new Set(['remote', 'fetch', 'pull', 'update-ref', 'symbolic-ref', 'config']);
// Fetch comum do orquestrador (decisão do dono, 2026-11-12): no máximo um remoto por nome simples (nada de URL, caminho ou ponto)
// seguido de nomes de branch; sem refspec (dois-pontos, mais, prefixo refs); só flags de uma allowlist. Qualquer outra forma cai no anel (fail-closed).
const FETCH_FLAGS = /^(?:-q|--quiet|-v|--verbose|-p|--prune|--all|--tags|--no-tags|--dry-run|--depth=\d+)$/;
const FETCH_REMOTO = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;
const FETCH_BRANCH = /^[A-Za-z0-9_@][A-Za-z0-9_@./-]*$/;
function fetchSeguro(resto          )          {
  const pos           = [];
  for (const a of resto) {
    if (a.startsWith('-')) {
      if (!FETCH_FLAGS.test(a)) return false;
    } else pos.push(a);
  }
  return pos.every((p, i) => (i === 0 ? FETCH_REMOTO.test(p) : FETCH_BRANCH.test(p) && !p.startsWith('refs/')));
}
// GM-27 T2 (REQ-SEG-1, REQ-GRD-1, r3): dois silêncios, duas regras.
// FETCH SIMPLES (orquestrador; decisão do dono, 2026-11-12, README.md:229): vale com o comando INTEIRO na gramática fechada de `reconhecer` (T1) e nada mais;
// `git fetch origin && npm test`, `&& node x.mjs`, `&& gh pr checks` e `| sort` seguem calados, como na base. Custo declarado: forma que a gramática não lê
// (`$?`, `"$PWD"`, `@{u}`, chaves, `&`, `#`, comando acima do teto…) pergunta.
// LEITURA DE REMOTO: além da gramática, todo OUTRO segmento do comando é um leitor da lista ou um `git` de subcomando de lista fechada (leitores sem execução,
// `fetch` simples, `remote` de leitura) com o subcomando como 1º argumento (nenhuma opção global antes: `-c`, `-C`, `-p`…) e sem flag que execute ou grave.
// Nenhum executor (`xargs`, `sh`, `env`, `nice`, `timeout`, `find`, `sed`, `awk`; `git rebase -x`, `bisect run`, `submodule foreach`, alias `!`) leva o `git`
// ao que ele não leria. O leitor vale pelo nome nu ou em /bin e /usr/bin: `./cat` e `/tmp/x/tail` perguntam.
const LEITORES_AO_LADO = new Set(['cd', 'echo', 'printf', 'cat', 'head', 'tail', 'grep', 'wc', 'uniq', 'cut', 'tr', 'ls', 'pwd', 'true', 'false', 'date', 'sleep']);
const GIT_LEITORES_AO_LADO = new Set(['status', 'log', 'diff', 'show', 'rev-parse', 'merge-base', 'ls-files', 'ls-tree', 'cat-file', 'rev-list', 'show-ref', 'for-each-ref', 'describe', 'diff-tree', 'shortlog', 'name-rev']);
// Flags que executam ou gravam nos leitores acima. O git aceita abreviação de opção longa (`--ext-d`, `--textc`): vale o prefixo de 3 ou mais letras.
const GIT_FLAGS_QUE_EXECUTAM = ['--output', '--ext-diff', '--textconv', '--open-files-in-pager', '--exec', '--upload-pack', '--receive-pack', '--git-dir', '--work-tree'];
function flagQueExecuta(a        )          {
  if (/^-O/.test(a)) return true;
  if (!a.startsWith('--')) return false;
  const nome = a.split('=')[0];
  return nome.length >= 3 && GIT_FLAGS_QUE_EXECUTAM.some((f) => f.startsWith(nome));
}
function nomeAoLado(nome        )                {
  const i = nome.lastIndexOf('/');
  if (i < 0) return nome;
  const dir = nome.slice(0, i);
  return dir === '/bin' || dir === '/usr/bin' ? nome.slice(i + 1) : null;
}
function ladoSoLe(segs        )          {
  return segs.every((x) => {
    const nome = nomeAoLado(x.nome);
    if (nome === null) return false;
    if (nome !== 'git') return LEITORES_AO_LADO.has(nome);
    const sub = x.args[0];
    const resto = x.args.slice(1);
    if (sub === 'remote') return remotoLeitura(resto);
    if (sub === 'fetch') return fetchSeguro(resto);
    return sub !== undefined && GIT_LEITORES_AO_LADO.has(sub) && !resto.some(flagQueExecuta);
  });
}
// GM-27 T2 (REQ-GRD-1): `git remote` só lê em 3 formas exatas: sem resto, `-v`/`--verbose`, ou `get-url [--all|--push] <nome>` (nome simples de remoto).
// Qualquer outro subcomando (add, set-url, remove, rename, set-head, prune, show, update…) ou flag segue pedindo.
function remotoLeitura(resto          )          {
  if (resto.length === 0) return true;
  if (resto.length === 1) return resto[0] === '-v' || resto[0] === '--verbose';
  if (resto[0] !== 'get-url') return false;
  const args = resto.slice(1);
  const flags = args.filter((a) => a.startsWith('-'));
  const nomes = args.filter((a) => !a.startsWith('-'));
  return flags.length <= 1 && flags.every((a) => a === '--all' || a === '--push') && nomes.length === 1 && FETCH_REMOTO.test(nomes[0]);
}
// Leitura por forma (T24): `worktree` só com `list` em 1º; `hash-object` sem `-…w` e sem `--stdin-*` (o git abrevia, `--stdin-p` vale).
function gitLeituraPorForma(sub        , resto          )          {
  if (sub === 'remote') return remotoLeitura(resto);
  if (sub === 'worktree') return resto[0] === 'list';
  if (sub === 'hash-object') return !resto.some((a) => /^-[^-]*w|^--stdin-/.test(a));
  return false;
}
const PUSH_COM_VALOR = new Set(['-o', '--push-option', '--repo', '--receive-pack', '--exec']);

                                                                                          

/** Separa as opções globais do git (`-C x`, `-c k=v`, `--git-dir=…`) do subcomando. */
export function lerGit(args          )          {
  const configs           = [];
  const dirs           = [];
  let i = 0;
  for (; i < args.length; i++) {
    const a = args[i];
    if (a === '-C') {
      if (args[i + 1] !== undefined) dirs.push(args[i + 1]);
      i++;
    } else if (a === '-c' || a === '--config-env') {
      if (args[i + 1] !== undefined) configs.push(args[i + 1]);
      i++;
    } else if (a.startsWith('--config-env=')) configs.push(a.slice(13));
    else if (GIT_GLOBAIS_COM_VALOR.has(a)) i++;
    else if (a.startsWith('-')) continue;
    else break;
  }
  return { sub: args[i] ?? '', resto: args.slice(i + 1), configs, dirs };
}

/** Posicionais de um `git push`: [remoto, ...refspecs]. */
export function posicionaisDePush(resto          )           {
  const out           = [];
  for (let i = 0; i < resto.length; i++) {
    const a = resto[i];
    if (PUSH_COM_VALOR.has(a)) i++;
    else if (!a.startsWith('-')) out.push(a);
  }
  return out;
}

export function destinoDeRefspec(r        )         {
  const sem = r.startsWith('+') ? r.slice(1) : r;
  const i = sem.lastIndexOf(':');
  return i >= 0 ? sem.slice(i + 1) : sem;
}

function pushPermitido(resto          )          {
  if (resto.some((a) => a === '--repo' || a.startsWith('--repo=') || a === '--receive-pack' || a.startsWith('--receive-pack=') || a === '--exec' || a.startsWith('--exec='))) return false;
  const pos = posicionaisDePush(resto);
  if (pos.length > 0 && pos[0] !== 'origin') return false;
  for (let i = 1; i < pos.length; i++) if (destinoDeRefspec(pos[i]).startsWith('refs/remotes/')) return false;
  return true;
}

/** Q16: destino `refs/remotes/*` forja a fonte local; vale para qualquer papel. */
function pushSemRefsRemotes(resto          )          {
  const pos = posicionaisDePush(resto);
  for (let i = 1; i < pos.length; i++) if (destinoDeRefspec(pos[i]).startsWith('refs/remotes/')) return false;
  return true;
}

/** `.git` ou `.git/**` (inclui o arquivo `.git` de worktree), sem distinção de caixa. */
function dentroDeDotGit(caminho        , contexto          , cwd                )          {
  if (caminho.trim() === '') return false;
  return resolver(caminho, contexto, cwd).rels.some((x) => { const rel = x.toLowerCase(); return rel === '.git' || rel.startsWith('.git/'); });
}

// ---------------------------------------------------------------------------------------------------------------
// Bash

const LIMITE_CD = 4096;
const REMOVE = new Set(['rm', 'rmdir', 'unlink', 'shred']);
const ESCREVE_TUDO = new Set(['rm', 'rmdir', 'chmod', 'chown', 'chgrp', 'ln', 'truncate', 'touch', 'install', 'unlink', 'shred', 'mv', 'tee']);
const SO_REDIRECIONA = new Set(['echo', 'printf']);
// Leitores que não estão em LE_COMO_DADO: o arquivo da pausa como argumento deles é leitura, não alvo (REQ-POU-2).
const LE_ARQUIVO = new Set(['less', 'more', 'file']);
// Q15: checar existência não é leitura.
const EXISTENCIA = new Set(['ls', 'test', '[', '[[', 'stat']);
// Valores de `find` que são padrão de nome, não caminho.
// `find` com ação sobre o resultado (`-exec`, `-delete`...) volta a tratar o padrão como possível caminho de segredo.
const FIND_ACAO = new Set(['-exec', '-execdir', '-ok', '-okdir', '-delete']);
const FIND_PADRAO = new Set(['-name', '-iname', '-path', '-ipath', '-wholename', '-iwholename', '-regex', '-iregex', '-lname', '-ilname']);
const GREP = new Set(['grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack', 'jq']);
const BANCOS = new Set(['psql', 'pg_dump', 'pg_dumpall', 'pg_restore', 'mysql', 'mysqldump', 'mariadb', 'mariadb-dump', 'mongosh', 'mongo', 'redis-cli']);

                                                                        

/** Remove o valor de opções que carregam texto (mensagem, SQL), nunca caminho. */
function semTextoLivre(cmd        , args          )           {
  // `mysql`/`mariadb` carregam o SQL em `-e/--execute`; os demais clientes, em `-c/--command`.
  const execute = cmd === 'mysql' || cmd === 'mariadb';
  const curtas = cmd === 'git' ? ['-m'] : execute ? ['-e'] : BANCOS.has(cmd) ? ['-c'] : [];
  const longas = cmd === 'git' ? ['--message'] : execute ? ['--execute'] : BANCOS.has(cmd) ? ['--command'] : [];
  if (curtas.length === 0) return args;
  const out           = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (curtas.includes(a) || longas.includes(a)) i++;
    else if (longas.some((l) => a.startsWith(`${l}=`)) || (cmd === 'git' && a.length > 2 && a.startsWith('-m') && !a.startsWith('--'))) continue;
    else out.push(a);
  }
  return out;
}

function semPadroesDeFind(args          )           {
  const out           = [];
  for (let i = 0; i < args.length; i++) {
    if (FIND_PADRAO.has(args[i])) i++;
    else out.push(args[i]);
  }
  return out;
}

/** Candidatos a caminho nos argumentos: o próprio token, `--opt=valor`, `k=@arq`, `@arq`. */
function candidatos(args          )           {
  const out           = [];
  for (const a of args) {
    if (a === '') continue;
    if (a.startsWith('-')) {
      const i = a.indexOf('=');
      if (i > 0) out.push(a.slice(i + 1).replace(/^@/, ''));
      continue;
    }
    const m = /^[^=@]+=@(.+)$/.exec(a);
    out.push(m ? m[1] : a.startsWith('@') ? a.slice(1) : a);
  }
  return out;
}

function ehCaminhoPlausivel(t        )          {
  // Q28: token com espaço só conta como caminho quando tem âncora (`/`, `~/`, `./`, `../`) e nenhuma quebra de linha.
  const formaDeCaminho = !/\s/.test(t) || (/^(\/|~\/|\.\.?\/)/.test(t) && !/[\r\n]/.test(t));
  return t !== '' && formaDeCaminho && !t.includes('://') && t.length <= 4096;
}

function valorT(args          )                                          {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '-t' || a === '--target-directory') return { dir: args[i + 1] ?? null, resto: args.slice(0, i).concat(args.slice(i + 2)) };
    if (a.startsWith('--target-directory=')) return { dir: a.slice(19), resto: args.slice(0, i).concat(args.slice(i + 1)) };
  }
  return { dir: null, resto: args };
}

function empilhar(dest          , origem          )       {
  for (let i = 0; i < origem.length; i++) dest.push(origem[i]);
}

export const MARCA_INTERRUPTOR = /gabarito-auto/i;
// Escrita em `refs/remotes` ou `packed-refs` por interpretador (python3, node, perl): fora de `git`, cuja classificação é própria.
const MARCA_REFS = /refs\/remotes|packed-refs/i;
const LEITORES_SIMPLES = new Set(['cat', 'head', 'tail', 'less', 'more', 'grep', 'ls', 'stat', 'jq']);
/** `git branch` que apaga (`-d`, `-D`, `--delete`) ou renomeia (`-m`, `-M`, `--move`) ref remota (`-r`, `--remotes`, `remotes/…`, `origin/…`). */
function branchMexeEmRemota(resto          )          {
  const curtas = resto.filter((a) => /^-[^-]/.test(a)).join('');
  const longas = resto.filter((a) => a.startsWith('--'));
  const apaga = /[dD]/.test(curtas) || longas.some((a) => a === '--delete');
  const move = /[mM]/.test(curtas) || longas.some((a) => a === '--move');
  const remota = /r/.test(curtas) || longas.some((a) => a === '--remotes');
  const nomeRemoto = resto.some((a) => !a.startsWith('-') && /^(refs\/)?remotes\/|^origin\//.test(a));
  return (apaga && remota) || (move && (remota || nomeRemoto));
}

/** Leitor sem redirecionamento de saída (e `jq` sem `-i…`): a única forma de citar o interruptor sem pedir. */
function leitorSimples(s          )          {
  return LEITORES_SIMPLES.has(s.cmd) && s.saidas.length === 0 && !(s.cmd === 'jq' && s.args.some((a) => /^-[^-]*i/.test(a)));
}

/**
 * Procura o anel em todos os segmentos. Segredo vence integridade; dentro do mesmo anel vale o primeiro achado.
 * Retorna `null` se nenhum segmento toca um caminho de anel. `cwd` é o diretório da chamada; `cd` muda o corrente.
 */
export function anelDeBash(segmentos            , contexto          , cwd                , subagent = true, estado                         , comando         )                    {
  // Sem o texto do comando não há como conferir a gramática: nenhuma forma nova deixa de perguntar.
  const segsG = comando === undefined ? null : reconhecer(comando);
  const gramatica = segsG !== null;
  const ladoLeitor = segsG !== null && ladoSoLe(segsG);
  let integridade                    = null;
  let atual                = cwd ?? null;
  // `cd a;` em cadeia faz o caminho crescer e cada `resolve` custar o tamanho dele: acima do limite, para de seguir o `cd`.
  let cdPerdido = false;

  for (const s of segmentos) {
    // Interruptor de autonomia: citar `gabarito-auto…` (qualquer caixa) num segmento que não seja leitor simples é escrita no
    // interruptor, por qualquer meio (interpretador, glob, `cd` + nome relativo, `curl -o`). Falso positivo custa um prompt (I9).
    // Limite G9: nome montado por variável ou concatenação não é visto.
    if (MARCA_INTERRUPTOR.test(s.cru) && !leitorSimples(s)) integridade ??= { anel: 'integridade', alvo: '.claude/gabarito-autonomia.json', escrita: true };
    if (s.cmd !== 'git' && MARCA_REFS.test(s.cru) && !leitorSimples(s)) integridade ??= { anel: 'integridade', alvo: 'refs/remotes', escrita: true };
    const escritas           = [...s.saidas];
    const leituras           = [...s.entradas];
    const remocoes           = [];

    if (s.cmd === 'cd') {
      const d = s.args.find((a) => !a.startsWith('-'));
      if (!cdPerdido && d !== undefined && !d.includes('$') && !d.startsWith('~')) {
        const base = atual ?? contexto.raiz;
        atual = base && base.startsWith('/') ? posix.resolve(base, d) : null;
        if (atual !== null && atual.length > LIMITE_CD) {
          atual = null;
          cdPerdido = true;
          if (estado) estado.cdPerdido = true;
        }
      }
      continue;
    }

    const uteis = s.cmd === 'find' && !s.args.some((a) => FIND_ACAO.has(a)) ? semPadroesDeFind(s.args) : semTextoLivre(s.cmd, s.args);
    const pos = candidatos(uteis).filter(ehCaminhoPlausivel);

    if (s.cmd === 'git') {
      const g = lerGit(s.args);
      // GM-22 (DT4): push sem hooks (`--no-verify` e abreviações: prefixo `--no-veri`) e variáveis que injetam `core.hooksPath`, para os 2 papéis.
      if (s.atribs.some((a) => ATRIB_CONFIG_GIT.test(a)) || (g.sub === 'push' && g.resto.some((a) => a.startsWith('--no-veri')))) integridade ??= { anel: 'integridade', alvo: '.git/hooks', escrita: true };
      const gitResto = candidatos(semTextoLivre('git', g.resto)).filter(ehCaminhoPlausivel);
      if (g.configs.some((c) => /^(remote\.|url\.|core\.hookspath)/i.test(c))) integridade ??= { anel: 'integridade', alvo: '.git/config', escrita: true };
      if (!subagent && gitResto.some((p) => dentroDeDotGit(p, contexto, atual))) integridade ??= { anel: 'integridade', alvo: '.git', escrita: true };
      // `git branch -d|-D -r` e `-m|-M` sobre ref remota apagam ou movem `refs/remotes`: sem `origin/HEAD`, a guarda cai nos ambientes da árvore local.
      if (g.sub === 'branch' && branchMexeEmRemota(g.resto)) integridade ??= { anel: 'integridade', alvo: 'refs/remotes', escrita: true };
      // Execução escondida em `git`: `rebase -x|--exec` e `-c alias.*=!…` rodam comando arbitrário. Cita ref, `packed-refs` ou o interruptor ⇒ integridade;
      // alias de shell, para o subagent, é sempre integridade.
      const aliasShell = g.configs.some((c) => /^alias\.[^=]*=\s*!/i.test(c));
      const rebaseExec = g.sub === 'rebase' && g.resto.some((a) => /^--exec(=|$)|^-[a-zA-Z]*x/.test(a));
      if ((aliasShell || rebaseExec) && (MARCA_REFS.test(s.cru) || MARCA_INTERRUPTOR.test(s.cru) || (subagent && aliasShell))) integridade ??= { anel: 'integridade', alvo: 'refs/remotes', escrita: true };
      // Forma que deixa de perguntar por leitura nova só vale dentro da gramática fechada (`reconhecer` lê o comando inteiro). O fetch simples exige só ela e que
      // nenhuma opção global de caminho (`-C`) venha antes, como na base. A leitura de remoto exige também `ladoSoLe` (todo outro segmento é leitor ou `git` de
      // lista fechada, cada um com o subcomando como 1º argumento: `-c`, `-p`, `--git-dir` antes de `remote` perguntam, e o segmento atual é um desses). Sem lista de cortes
      // do lexer. `worktree list` e `hash-object` (T24) seguem como antes.
      const lido = ladoLeitor;
      const fetchLido = gramatica && g.dirs.length === 0 && g.sub === 'fetch' && fetchSeguro(g.resto);
      if (g.sub === 'push') {
        if (!(subagent ? pushPermitido(g.resto) : pushSemRefsRemotes(g.resto))) integridade ??= { anel: 'integridade', alvo: 'refs/remotes', escrita: true };
      } else if (g.resto.some((a) => GIT_OUTPUT.test(a))) {
        integridade ??= { anel: 'integridade', alvo: '.git', escrita: true };
      } else if (subagent ? !GIT_PERMITIDOS.has(g.sub) && !(gitLeituraPorForma(g.sub, g.resto) && (lido || g.sub !== 'remote')) : GIT_PEDE_ORQUESTRADOR.has(g.sub) && !fetchLido && !(lido && g.sub === 'remote' && remotoLeitura(g.resto))) {
        const alvo = g.sub === 'remote' || g.sub === 'config' ? '.git/config' : g.sub === 'fetch' || g.sub === 'pull' || g.sub === 'update-ref' || g.sub === 'symbolic-ref' ? 'refs/remotes' : '.git';
        integridade ??= { anel: 'integridade', alvo, escrita: true };
      }
      // Q15: `git log -- .env` só confere existência; com patch (`-p`, `-u`, `-c`, `--cc`, `-L`, `-U`) mostra o conteúdo.
      const mostraConteudo = g.sub === 'log' && g.resto.some((a) => /^(-p|-u|-c|--cc|--patch\S*|--unified\S*|-L\S*|-U\d*|--word-diff\S*|--color-words\S*)$/.test(a));
      if ((g.sub !== 'log' && g.sub !== 'check-ignore') || mostraConteudo) empilhar(leituras, gitResto);
      // `git rm`/`git mv` apagam ou movem do disco o que apontam. Só a pausa entra aqui (REQ-POU-2): `.harness/PAUSAR`, `.harness` e a raiz
      // de cada checkout em que a pausa é lida. As demais áreas seguem como na E1. `-C` muda a base dos caminhos relativos.
      if (g.sub === 'rm' || g.sub === 'mv') {
        let base                = atual ?? cwd ?? contexto.raiz ?? null;
        for (const d of g.dirs) base = d.startsWith('/') ? d : base ? posix.resolve(base, d) : null;
        const baseGit = g.dirs.length ? base : atual;
        const alvos = gitResto.filter((a) => alvoDePausa(a, contexto, baseGit));
        empilhar(escritas, alvos.map((a) => (baseGit && !a.startsWith('/') ? posix.resolve(baseGit, a) : a)));
        empilhar(remocoes, alvos.map((a) => (baseGit && !a.startsWith('/') ? posix.resolve(baseGit, a) : a)));
      }
    } else if (EXISTENCIA.has(s.cmd)) {
      // Q15: sem leitura.
    } else if (s.cmd === 'cp' || s.cmd === 'mv') {
      const t = valorT(uteis);
      const fontes = t.resto.filter((a) => !a.startsWith('-')).filter(ehCaminhoPlausivel);
      if (t.dir !== null) {
        escritas.push(t.dir);
        if (s.cmd === 'cp') empilhar(leituras, fontes);
        else empilhar(escritas, fontes);
        if (s.cmd === 'mv') empilhar(remocoes, fontes);
      } else if (fontes.length) {
        escritas.push(fontes[fontes.length - 1]);
        const srcs = fontes.slice(0, -1);
        if (s.cmd === 'cp') empilhar(leituras, srcs);
        else {
          empilhar(escritas, srcs);
          empilhar(remocoes, srcs);
        }
      }
    } else if (s.cmd === 'sed') {
      if (s.args.some((a) => /^-[a-zA-Z]*i/.test(a) || a.startsWith('--in-place'))) empilhar(escritas, pos);
      else empilhar(leituras, pos);
    } else if (s.cmd === 'dd') {
      for (const a of s.args) {
        if (a.startsWith('of=')) escritas.push(a.slice(3));
        else if (a.startsWith('if=')) leituras.push(a.slice(3));
      }
    } else if (ESCREVE_TUDO.has(s.cmd)) {
      empilhar(escritas, pos);
      if (REMOVE.has(s.cmd)) empilhar(remocoes, pos);
    } else if (GREP.has(s.cmd)) {
      // O primeiro argumento que não é opção é o padrão, salvo `-e`/`--regexp`.
      const temE = s.args.some((a) => a === '-e' || a === '--regexp' || a.startsWith('--regexp='));
      empilhar(leituras, temE ? pos : pos.slice(1));
    } else if (!SO_REDIRECIONA.has(s.cmd)) {
      empilhar(leituras, pos);
      // REQ-POU-2: `.harness/PAUSAR` escrito inteiro como argumento de comando que não é leitor conhecido (nice, eval, trash, rsync…).
      if (!LE_COMO_DADO.has(s.cmd) && !LE_ARQUIVO.has(s.cmd)) empilhar(escritas, pos.filter((p) => arquivoDePausa(p, contexto, atual)));
    }

    for (const p of escritas) {
      const r = anelDeCaminho(p, contexto, atual);
      if (r === 'segredo') return { anel: 'segredo', alvo: p, escrita: true };
      if (r === 'integridade') integridade ??= { anel: 'integridade', alvo: p, escrita: true };
    }
    for (const p of remocoes) if (ancestralDeIntegridade(p, contexto, atual)) integridade ??= { anel: 'integridade', alvo: p, escrita: true };
    for (const p of leituras) if (anelDeCaminho(p, contexto, atual) === 'segredo') return { anel: 'segredo', alvo: p, escrita: false };
  }
  return integridade;
}

// ---------------------------------------------------------------------------------------------------------------
// Gramática fechada de comando (GM-27 T1, REQ-SEG-1): o que está fora dela nasce negado, em vez de a guarda interpretar shell.

                                                          
                                                                                                           
                    
                                                                       
              
                                                       
               
                                                            
                 
                   
                                              
                      
                                        
            
                                                                                    
              
                                                                                               
               
  

const NU_RE = /[A-Za-z0-9_./:@+,=-]/;
const ALNUM_RE = /[A-Za-z0-9]/;
const ATRIB_RE = /^[A-Za-z_][A-Za-z0-9_]*=[A-Za-z0-9_./:@+,=-]*$/;

/**
 * Reconhece o comando inteiro na gramática da guarda, ou devolve `null` (fora dela). Gramática (decisão da Sombra, GM-27 T1):
 *   comando  = segmento { sep segmento } [ ';' ], com quebras de linha sobrando no começo e no fim; sep = `&&` `||` `;` `|` ou quebra(s) de linha
 *   segmento = nome { branco palavra } { branco redir }, ou atribuição `NOME=valor` nua, sozinha
 *   palavra  = trechos colados: nu (`[A-Za-z0-9_./:@+,=-]`, `~` só depois de letra ou número, nunca começando por `=`), aspas simples, ou aspas duplas
 *              sem `$`, crase nem barra invertida que escape (`"`, `$`, crase, `\`, quebra)
 *   redir    = (`>` `>>` `1>` `1>>` `2>` `2>>`) palavra, ou `2>&1`, `1>&2`, `>&2`; só no fim do segmento, com branco antes
 * Fora dela, negado: `$` fora de aspas simples, crase, parênteses, chaves, colchetes, `*` `?`, `#` `!` nus, barra invertida nua, `<`, heredoc, `&` de segundo plano,
 * `|&`, `&>`, `>& arquivo`, `>|`, redirecionamento antes ou no meio dos argumentos, quebra logo depois de `&&` `||` `|`, segmento vazio, aspas abertas,
 * caractere fora do ASCII fora das aspas, comando acima do teto. Nunca lança.
 *
 * `{ leitura: true }` (GM-33 T47; só quem julga leitura o pede, a gramática padrão não muda): aceita `*` nu (marca `glob` no segmento) e, em aspas duplas, o `$` que não
 * inicia expansão (logo antes do fim da aspa, de espaço, `|`, `)` ou `\`) e a aspa escapada `\"` (marca `aspas`). A gramática só registra a marca; quem pede decide onde ela vale.
 */
export function reconhecer(src        , opcoes                        = {})                {
  if (src.length > TETO_COMANDO) return null;
  const larga = opcoes.leitura === true;
  let vistoGlob = false;
  let vistoAspas = false;
  const n = src.length;
  let i = 0;
  const branco = (c                    )          => c === ' ' || c === '\t';
  const pulaBrancos = ()       => {
    while (i < n && branco(src[i])) i++;
  };
  const pulaTudo = ()       => {
    while (i < n && (branco(src[i]) || src[i] === '\n')) i++;
  };

  /** Uma palavra; `null` se começar por algo fora da gramática ou não houver palavra. `nu` = sem nenhuma aspa. */
  const palavra = ()                                    => {
    let v = '';
    let nu = true;
    const ini = i;
    while (i < n) {
      const c = src[i];
      if (NU_RE.test(c)) {
        if (c === '=' && i === ini) return null;
        v += c;
        i++;
      } else if (larga && c === '*') {
        vistoGlob = true;
        v += c;
        i++;
      } else if (c === '~') {
        if (i === ini || !ALNUM_RE.test(src[i - 1])) return null;
        v += c;
        i++;
      } else if (c === "'") {
        const f = src.indexOf("'", i + 1);
        if (f < 0) return null;
        v += src.slice(i + 1, f);
        nu = false;
        i = f + 1;
      } else if (c === '"') {
        nu = false;
        i++;
        for (;;) {
          if (i >= n) return null;
          const d = src[i];
          if (d === '"') {
            i++;
            break;
          }
          if (d === '$' && larga && ['"', ' ', '|', ')', '\\'].includes(src[i + 1])) {
            vistoAspas = true;
            v += d;
            i++;
            continue;
          }
          if (d === '$' || d === '`') return null;
          if (d === '\\') {
            const e = src[i + 1];
            if (larga && e === '"') {
              vistoAspas = true;
              v += e;
              i += 2;
              continue;
            }
            if (e === '"' || e === '$' || e === '`' || e === '\\' || e === '\n') return null;
            v += d + e;
            i += 2;
          } else {
            v += d;
            i++;
          }
        }
      } else if (branco(c) || c === '\n' || c === ';' || c === '&' || c === '|' || c === '>') {
        break;
      } else {
        return null;
      }
    }
    return i === ini ? null : { v, nu };
  };

  const segs         = [];
  pulaTudo();
  if (i >= n) return null;
  for (;;) {
    const ini = i;
    vistoGlob = false;
    vistoAspas = false;
    const w = palavra();
    if (w === null || !w.nu) return null;
    const seg       = { cru: '', nome: w.v, args: [], redirs: [], atribuicao: false, sep: 'fim' };
    let emRedir = false;
    for (;;) {
      pulaBrancos();
      const c = src[i];
      if (i >= n || c === '\n' || c === ';' || c === '&' || c === '|') break;
      // `>` e `1>`/`2>` só com branco antes (a palavra anterior não pode colar o `>`)
      const ant = src[i - 1];
      const dig = (c === '1' || c === '2') && src[i + 1] === '>';
      if (c === '>' || dig) {
        if (!branco(ant)) return null;
        emRedir = true;
        const dup = /^(?:2>&1|1>&2|>&2)/.exec(src.slice(i));
        if (dup) {
          seg.redirs.push({ op: dup[0], alvo: null });
          i += dup[0].length;
          continue;
        }
        let k = i + (dig ? 1 : 0);
        const op = src[k + 1] === '>' ? '>>' : '>';
        k += op.length;
        i = k;
        pulaBrancos();
        const alvo = palavra();
        if (alvo === null) return null;
        seg.redirs.push({ op: (dig ? c : '') + op, alvo: alvo.v });
        continue;
      }
      if (emRedir) return null;
      const a = palavra();
      if (a === null) return null;
      seg.args.push(a.v);
    }
    seg.cru = src.slice(ini, i).trim();
    seg.atribuicao = seg.args.length === 0 && seg.redirs.length === 0 && ATRIB_RE.test(seg.nome);
    if (vistoGlob) seg.glob = true;
    if (vistoAspas) seg.aspas = true;
    segs.push(seg);
    // separador
    const c = src[i];
    if (i >= n) {
      seg.sep = 'fim';
      break;
    }
    if (c === '&') {
      if (src[i + 1] !== '&') return null;
      seg.sep = '&&';
      i += 2;
    } else if (c === '|') {
      if (src[i + 1] === '|') {
        seg.sep = '||';
        i += 2;
      } else {
        seg.sep = '|';
        i++;
      }
    } else if (c === ';') {
      seg.sep = ';';
      i++;
      pulaTudo();
      if (i >= n) {
        seg.sep = 'fim';
        break;
      }
      continue;
    } else {
      seg.sep = '\n';
      pulaTudo();
      if (i >= n) {
        seg.sep = 'fim';
        break;
      }
      continue;
    }
    pulaBrancos(); // depois de `&&`, `||` e `|` a quebra de linha não vale: a próxima palavra falha em `\n` e no fim
  }
  return segs;
}
