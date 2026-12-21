/**
 * Classificador puro (REQ-GRD-2): entrada do hook + config + contexto ⇒ {ambiente, acao, alvo, …}.
 * Sem I/O, sem `process.env`, sem relógio. `alvo` é sempre host, ref, caminho ou nome de variável:
 * nunca comando cru nem URL com credencial.
 *
 * Escopo (Q26): só segurança de caminho e alvo declarado; não é barreira contra vazamento por composição. Passam, por
 * declaração: leitura de segredo por interpretador (`python -c`, `node -e`, heredoc de interpretador); caminho montado por
 * variável, substituição ou glob (`F=.env; cat $F`, `cat "$(echo .env)"`, `cat .en*`); `find … | xargs` e `$(find …)`;
 * `env`/`printenv`; `base64 | sh`; indireção que escreve em `.git/**` (`X=git; $X update-ref …`, interpretador).
 * Cobertos, não limite: `git push|fetch|update-ref|symbolic-ref|remote set-head` para `refs/remotes/*` (exceção do orquestrador: `git fetch [remoto] [branch…]` simples, sem `-C`);
 * redirecionamento, `cp` e `sed -i` em `.git/**`; `find` com `-exec|-execdir|-ok|-okdir|-delete` sobre padrão de segredo.
 * Produção (Q26): qualquer ação em `prod` (leitura, execução, escrita) pede ao orquestrador e nega ao subagent;
 * `segmentosProd` lista todo segmento `prod` para `permitidos` casar um a um.
 *
 * Limites declarados (sem tokenizador completo): `xargs`, `timeout`, `exec`, `rsync`, `find -delete`, `perl -i`,
 * `curl -o` (escrita por flag de saída), expansão de chaves (`{.env,x}`), heredoc (o corpo vira segmentos),
 * indireção (`X=rm; $X`, `base64 | sh`, `eval`), caminho com espaço em argumento de Bash, substituição fora de
 * aspas duplas além de um nível (inclui `vercel --scope $(…) promote x` e crase no lugar do valor), corte do lexer em `&>`, `&>>`, `<&`
 * e crase (`vercel &>/dev/null promote x`, `gh &>/dev/null pr merge 1`, `git &>/dev/null push`: o resto vira outro segmento), `cd` dentro de subshell (vale para o resto do comando), `$(pwd)` fora de aspas.
 * GM-27 T2: o silêncio de `git remote` (leitura) e do fetch simples não depende desses cortes: só vale com o comando inteiro na gramática fechada `reconhecer` (aneis.ts). A leitura de
 * remoto exige também `git` sem atribuição nem opção global antes do subcomando e todo outro segmento sendo leitor da lista (`LEITORES_AO_LADO`, nome nu ou em /bin e /usr/bin) ou `git` de
 * subcomando de lista fechada (`GIT_LEITORES_AO_LADO`, `fetch` simples, `remote` de leitura) sem flag que execute. Forma fora disso mantém a pergunta. Custo declarado: perguntam agora,
 * onde antes passavam, `git fetch origin &>/dev/null`, `git fetch origin &`, `git fetch origin # c`, `git fetch origin; echo "rc=$?"`, `cd "$PWD" && git fetch origin`,
 * `git fetch origin && git log HEAD..@{u}` (`$`, chaves, `&` e `#` ficam fora da gramática) e, só na leitura de remoto, o `git` ao lado que não seja leitor (`git remote | git rebase -x …`,
 * `-c alias.*`, `submodule`, `bisect run`) ou executável local com nome de leitor (`./cat`). O fetch simples colado a `npm test`, `node x.mjs`, `gh pr checks`, `sort`, `xargs` ou `sh` segue calado, como na base.
 * Flag desconhecida antes do subcomando de `vercel`/`gh`: `promote`/`rollback`/`pr … merge` valem em qualquer argumento, valor de flag conhecida incluso; custo declarado: perguntam também
 * `gh pr list --search merge`, `gh pr comment 1 --body merge`, `gh pr list --label merge`, `vercel logs x --since promote` (valor igual ao subcomando; sem como saber se a flag leva valor).
 * `git`: duas listas por papel (Q16). Subagent: fora da lista permitida de Q14 ⇒ `deny`. Orquestrador: só `remote`, `fetch` (salvo o
 * fetch simples acima), `pull`, `update-ref`, `symbolic-ref`, `config`, `-c remote.*|url.*|core.hooksPath`, `push` a `refs/remotes/*` e alvo em `.git/**`.
 *
 * Convenção de `ambiente`: `desconhecido` com `alvo` vazio = nada a declarar; `desconhecido` com `alvo`
 * preenchido = referência de produção que não dá para verificar (D3, push/merge sem base conhecida) ⇒ `mostrar`.
 */

import type { Ambiente, Classificacao, ConfigGuarda, Contexto, EntradaHook } from './tipos.ts';
import { anelDeBash, anelDeCaminho, MARCA_INTERRUPTOR, destinoDeRefspec, lerGit, posicionaisDePush, segmentar } from './aneis.ts';
import type { Segmento } from './aneis.ts';

type Declarado = 'prod' | 'homolog' | 'teste';
const ORDEM: Declarado[] = ['prod', 'homolog', 'teste'];

type Parcial = { ambiente: Ambiente; acao: Classificacao['acao']; alvo: string; destrutivo: boolean; prodEscrita: boolean; cru: string; publicar: boolean };

const NEUTRO: Classificacao = { ambiente: 'desconhecido', acao: 'leitura', alvo: '', destrutivo: false, anel: null, segmentosProd: [], publicar: false };

const REDE = new Set(['curl', 'wget', 'http', 'https', 'xh', 'ssh', 'scp', 'rsync', 'nc', 'telnet']);
const BANCO = new Set(['psql', 'pg_dump', 'pg_dumpall', 'pg_restore', 'mysql', 'mysqldump', 'mariadb', 'mariadb-dump', 'mongosh', 'mongo', 'redis-cli']);
// Clientes cujo SQL vem em `-e/--execute` (e não em `-c/--command`).
const SQL_POR_EXECUTE = new Set(['mysql', 'mariadb']);
const SUSPEITO = /(^|[.-])(prod|production|prd)([.-]|$)/i;
// DT1: só estas flags mantêm o `git push` na forma de publicar; qualquer outra (--force, --delete, --all, -o …) é terceiro.
// OID nulo (só zeros, 4+ dígitos: fail-closed para sha1 e sha256) como origem do refspec: o git trata como deleção da ref remota.
const origemNula = (r: string): boolean => /^0{4,}$/.test(r.includes(':') ? r.slice(0, r.indexOf(':')) : '');
const FLAGS_PUBLICAR = new Set(['-u', '--set-upstream', '-q', '--quiet', '-v', '--verbose', '--follow-tags', '--atomic', '--porcelain', '-n', '--dry-run']);
// DT1(b): flags do `gh pr merge` sem efeito de alvo nem de política (sem valor). Fora: --admin (fura proteção), -b/-t/-F/--match-head-commit (valor livre), -R/--repo, URL.
const FLAGS_GH_MERGE = new Set(['--merge', '-m', '--squash', '-s', '--rebase', '-r', '--auto', '--delete-branch', '-d']);
const SUB_VERCEL_PUBLICAR = new Set(['', 'deploy', 'redeploy', 'promote', 'rollback']);
// Forma fechada do vercel (DT1(c)): só estas flags (`--yes`/`-y` só confirmam, não escolhem projeto); `--cwd`, `--scope`, `--token`, `-A`, `-Q`, `-t`, `-S` e `--x=v` ficam fora.
const FLAGS_VERCEL_PUBLICAR = new Set(['--prod', '--production', '--yes', '-y']);
const SUB_VERCEL_COM_ID = new Set(['redeploy', 'promote', 'rollback']);
// Id de deploy sem `/`, `.` ou `:`: URL (outro time) ou caminho (outro projeto) não passam.
const ID_DEPLOY = /^[A-Za-z0-9_-]+$/;

// c4: portão positivo de `publicar`, um ponto só, antes das 3 formas (a lista de negação por construção de shell não convergiu).
// (1) o comando inteiro é 1 segmento; (2) o texto cru só tem caracteres da lista fechada (sem `$`, crase, aspas, `\`, `()`, `{}`, `<>`, `|`, `*?~!+;&`, tab, não-ASCII);
// (3) o segmento não começa por builtin de ambiente/definição nem tem `VAR=`; (3b) a 1ª palavra é o próprio comando (sem caminho, nice, timeout…). Excesso só custa um `false`.
const CARACTERES_PUBLICAR = /^[A-Za-z0-9 ._/@:,=-]*$/;
const BUILTIN_DE_AMBIENTE = new Set(['export', 'declare', 'typeset', 'local', 'readonly', 'set', 'unset', 'alias', 'function', 'source', '.', 'eval', 'exec', 'env', 'command', 'builtin', 'sudo', 'nohup', 'time']);
function portaoPublicar(comando: string, segmentos: Segmento[]): boolean {
  if (segmentos.length !== 1) return false;
  if (!CARACTERES_PUBLICAR.test(comando)) return false;
  const s = segmentos[0];
  const primeiro = comando.trim().split(/\s+/)[0] ?? '';
  if (BUILTIN_DE_AMBIENTE.has(primeiro) || s.atribs.length > 0) return false;
  return primeiro === s.cmd;
}

function formaFechadaVercel(s: Segmento): boolean {
  if (!s.args.every((a) => (!a.startsWith('-') || FLAGS_VERCEL_PUBLICAR.has(a)))) return false;
  const pos = s.args.filter((a) => !a.startsWith('-'));
  const sub = pos[0] ?? '';
  if (!SUB_VERCEL_PUBLICAR.has(sub)) return false;
  const resto = pos.slice(1);
  if (resto.length === 0) return true;
  return SUB_VERCEL_COM_ID.has(sub) && resto.length === 1 && ID_DEPLOY.test(resto[0]);
}
const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '0.0.0.0']);

// ---------------------------------------------------------------------------------------------------------------
// SQL

function semLiterais(sql: string): string {
  return sql.replace(/'(?:[^']|'')*'/g, "''").replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ');
}

const SQL_ESCRITA = /\b(insert|update|delete|drop|truncate|alter|create|grant|revoke|merge|copy|vacuum|reindex|comment|call|do|refresh|cluster)\b/i;

function sqlEscreve(sql: string): boolean {
  const s = semLiterais(sql).trim();
  if (s === '') return false;
  if (s.startsWith('\\')) return /^\\(copy|i|ir|!|lo_import)\b/i.test(s);
  const primeiro = /^\(*\s*([a-z]+)/i.exec(s)?.[1]?.toLowerCase() ?? '';
  if (!['select', 'explain', 'show', 'table', 'values'].includes(primeiro)) return true;
  return SQL_ESCRITA.test(s);
}

function sqlDestrutivo(sql: string): boolean {
  const s = semLiterais(sql);
  if (/\b(drop|truncate)\b/i.test(s)) return true;
  return /\bdelete\s+from\b/i.test(s) && !/\bwhere\b/i.test(s);
}

// ---------------------------------------------------------------------------------------------------------------
// Ambiente declarado

function declarado(cfg: ConfigGuarda, campo: 'hosts' | 'bancos' | 'projetos' | 'variaveis', valor: string): Declarado | null {
  const v = valor.toLowerCase();
  for (const e of ORDEM) {
    const lista = cfg.ambientes[e]?.[campo];
    if (lista?.some((x) => x.toLowerCase() === v)) return e;
  }
  return null;
}

function ambienteDeHost(cfg: ConfigGuarda, host: string): { ambiente: Ambiente; alvo: string } | null {
  const h = host.toLowerCase();
  const e = declarado(cfg, 'hosts', h) ?? declarado(cfg, 'bancos', h);
  if (e) return { ambiente: e, alvo: h };
  if (LOOPBACK.has(h)) return { ambiente: 'teste', alvo: h };
  if (SUSPEITO.test(h)) return { ambiente: 'desconhecido', alvo: h };
  return null;
}

function hostDeUrl(token: string): string | null {
  if (!token.includes('://')) return null;
  try {
    return new URL(token).hostname.toLowerCase() || null;
  } catch {
    return null;
  }
}

function valorDe(args: string[], longas: string[], curtas: string[]): string | null {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (longas.includes(a) || curtas.includes(a)) return args[i + 1] ?? null;
    for (const l of longas) if (a.startsWith(`${l}=`)) return a.slice(l.length + 1);
    for (const c of curtas) if (a.startsWith(c) && a.length > c.length && !a.startsWith('--')) return a.slice(c.length);
  }
  return null;
}

function todosValores(args: string[], longas: string[], curtas: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (longas.includes(a) || curtas.includes(a)) {
      if (args[i + 1] !== undefined) out.push(args[i + 1]);
      i++;
      continue;
    }
    for (const l of longas) if (a.startsWith(`${l}=`)) out.push(a.slice(l.length + 1));
    for (const c of curtas) if (a.startsWith(c) && a.length > c.length && !a.startsWith('--')) out.push(a.slice(c.length));
  }
  return out;
}

// Q24: opções curtas agrupadas (getopt): o valor de uma letra que leva valor é o resto do token ou o argumento seguinte.
const LETRAS_COM_VALOR: Record<string, string> = {
  psql: 'cdfFhLopPRTUv', pg_dump: 'dfFhjnNpStTUZ', pg_dumpall: 'fhlpSU', pg_restore: 'dfFhjLnNpPStTU',
  mysql: 'ehuPSDI', mysqldump: 'huPSr', mariadb: 'ehuPSDI', 'mariadb-dump': 'huPSr', mongosh: '', mongo: '', 'redis-cli': 'hpnaui',
};
const SO_COLADO: Record<string, string> = { mysql: 'p', mariadb: 'p', mysqldump: 'p', 'mariadb-dump': 'p' };
function valoresCurtos(cmd: string, args: string[], letra: string): string[] {
  const comValor = LETRAS_COM_VALOR[cmd] ?? '';
  const soColado = SO_COLADO[cmd] ?? '';
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.length < 2 || a[0] !== '-' || a[1] === '-') continue;
    for (let k = 1; k < a.length; k++) {
      const l = a[k];
      if (soColado.includes(l)) {
        if (l === letra && k + 1 < a.length) out.push(a.slice(k + 1));
        break;
      }
      if (comValor.includes(l)) {
        const v = k + 1 < a.length ? a.slice(k + 1) : args[++i];
        if (l === letra && v !== undefined) out.push(v);
        break;
      }
    }
  }
  return out;
}

// Abreviação de opção longa (`--exec=` por `--execute`, `--comm` por `--command`): prefixo de 3+ letras, como getopt_long/my_getopt aceitam.
function valoresAbreviados(args: string[], longa: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith('--')) continue;
    const eq = a.indexOf('=');
    const nome = eq > 0 ? a.slice(2, eq) : a.slice(2);
    if (nome.length < 3 || nome === longa || !longa.startsWith(nome)) continue;
    const v = eq > 0 ? a.slice(eq + 1) : args[++i];
    if (v !== undefined) out.push(v);
  }
  return out;
}

function sqlsDoSegmento(s: Segmento): string[] {
  return [...new Set([...(SQL_POR_EXECUTE.has(s.cmd) ? todosValores(s.args, ['--execute'], ['-e']) : todosValores(s.args, ['--command'], ['-c'])), ...valoresCurtos(s.cmd, s.args, SQL_POR_EXECUTE.has(s.cmd) ? 'e' : 'c'), ...valoresAbreviados(s.args, SQL_POR_EXECUTE.has(s.cmd) ? 'execute' : 'command')])];
}

const URL_EM_TEXTO = /[a-z][a-z0-9+.-]*:\/\/[^\s'"]+/i;
const CONNINFO_HOST = /(?:^|\s)host(?:addr)?=([^\s'"]+)/gi;

function hostsDoSegmento(s: Segmento, cfg: ConfigGuarda): string[] {
  const hosts: string[] = [];
  const rede = REDE.has(s.cmd);
  const banco = BANCO.has(s.cmd);
  if (rede || banco || s.cmd === 'supabase') {
    for (const a of s.args) {
      if (a.length > 2048) continue;
      const m = URL_EM_TEXTO.exec(a);
      const h = m ? hostDeUrl(m[0]) : null;
      if (h) hosts.push(h);
      else if (rede && /^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+/.test(a)) hosts.push(a.slice(a.indexOf('@') + 1).split(/[:/]/)[0].toLowerCase());
      else if ((s.cmd === 'curl' || s.cmd === 'wget') && /^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?(\/|$)/i.test(a)) hosts.push(a.split(/[:/]/)[0].toLowerCase());
      else if (rede && !a.startsWith('-')) {
        // R2: posicional `host`, `host:porta`, `host:/caminho`, `host/caminho` sem `user@`. Só conta host declarado em prod,
        // para `scp dump.sql x` não virar alvo desconhecido.
        const h2 = a.split(/[:/]/)[0].toLowerCase();
        if (h2 !== '' && (declarado(cfg, 'hosts', h2) ?? declarado(cfg, 'bancos', h2)) === 'prod') hosts.push(h2);
      }
      if (banco) for (const c of a.matchAll(CONNINFO_HOST)) hosts.push(c[1].toLowerCase());
    }
  }
  if (banco) {
    const h = valorDe(s.args, ['--host'], ['-h']);
    if (h) hosts.push(h.toLowerCase());
    for (const v of valoresCurtos(s.cmd, s.args, 'h')) hosts.push(v.toLowerCase());
    for (const at of s.atribs) if (at.startsWith('PGHOST=')) hosts.push(at.slice(7).toLowerCase());
  }
  return hosts;
}

function variaveisDoSegmento(s: Segmento): string[] {
  const nomes: string[] = [];
  const re = /\$\{?([A-Za-z_][A-Za-z0-9_]*)/g;
  for (const t of [...s.exp, ...s.atribs]) for (const m of t.matchAll(re)) nomes.push(m[1]);
  return nomes;
}

// ---------------------------------------------------------------------------------------------------------------
// Bash: um segmento

const SUPABASE_ESCRITA = /^(db (push|reset|remote)|migration (up|repair|squash)|functions (deploy|delete)|secrets (set|unset)|link|unlink|branches (create|delete|update)|projects (create|delete)|config push|storage (cp|mv|rm)|seed)\b/;
const SUPABASE_LINKADO_POR_PADRAO = /^(db push|functions (deploy|delete)|secrets (set|unset)|config push|migration repair)\b/;
const VERCEL_LEITURA = new Set(['ls', 'list', 'logs', 'inspect', 'pull', 'whoami']);
const SUPABASE_COM_VALOR = new Set(['--project-ref', '--workdir', '--db-url', '--password', '--schema', '--dns-resolver', '--network-id']);

function subSemFlags(args: string[], comValor: Set<string>): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (comValor.has(a)) i++;
    else if (!a.startsWith('-') && a !== '') out.push(a);
  }
  return out;
}

const DOCKER_GRUPOS = new Set(['volume', 'container', 'image', 'network']);

// GM-27 T2: o subcomando de vercel e gh vem depois de flags globais; o valor de uma flag de valor não é subcomando.
// `incerto`: há flag fora das duas listas (valor ou booleana, não dá para saber): o chamador procura o subcomando perigoso em qualquer posição.
const VERCEL_COM_VALOR = new Set(['--scope', '-S', '--token', '-t', '--cwd', '-A', '--local-config', '-Q', '--global-config']);
const VERCEL_SEM_VALOR = new Set([...FLAGS_VERCEL_PUBLICAR, '--debug', '-d', '--no-color', '--help', '-h', '--version', '-v']);
const GH_COM_VALOR = new Set(['-R', '--repo', '--hostname']);
// Globais do gh sem valor. As flags de `pr merge` (FLAGS_GH_MERGE) NÃO são globais: antes do `merge` o gh consome o argumento seguinte como valor delas.
const GH_SEM_VALOR = new Set(['--help', '-h']);
// `pos` pula o valor das flags das listas; `todos` não pula nada (é o `positionaisDe` da base). Flag desconhecida (`incerto`) ⇒ o chamador usa `todos`:
// o `-R` depois de uma flag que não conhecemos pode ser o valor dela, e o `merge` seguinte então é o subcomando (r2).
function subcomandoDe(args: string[], comValor: Set<string>, semValor: Set<string>): { pos: string[]; todos: string[]; incerto: boolean } {
  const pos: string[] = [];
  const todos: string[] = [];
  let incerto = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (comValor.has(a)) {
      const v = args[i + 1];
      if (v !== undefined && v !== '') todos.push(v);
      i++;
    } else if (a.startsWith('-')) {
      if (!a.includes('=') && !semValor.has(a)) incerto = true;
    } else if (a !== '') {
      pos.push(a);
      todos.push(a);
    }
  }
  return { pos, todos, incerto };
}
// vercel: o subcomando é o 1º posicional; com flag desconhecida, `promote`/`rollback` em qualquer argumento (valor de flag conhecida incluso) vale como o subcomando.
function subVercel(args: string[]): string {
  const { pos, todos, incerto } = subcomandoDe(args, VERCEL_COM_VALOR, VERCEL_SEM_VALOR);
  return incerto ? (todos.find((a) => a === 'promote' || a === 'rollback') ?? todos[0] ?? '') : (pos[0] ?? '');
}
// gh: `i` é a posição de `pr` nos posicionais e `m` a de `merge` (-1 se não há). Com flag fora das globais antes do `merge`, o valor dela
// fica entre os dois: basta `pr` seguido de `merge` em qualquer distância, e sem pular o valor de flag conhecida.
function ghPrMerge(args: string[]): { pos: string[]; i: number; m: number } {
  const { pos, todos, incerto } = subcomandoDe(args, GH_COM_VALOR, GH_SEM_VALOR);
  if (!incerto) return pos[0] === 'pr' && pos[1] === 'merge' ? { pos, i: 0, m: 1 } : { pos, i: -1, m: -1 };
  const i = todos.findIndex((a, k) => a === 'pr' && todos.indexOf('merge', k + 1) > k);
  return { pos: todos, i, m: i < 0 ? -1 : todos.indexOf('merge', i + 1) };
}

function positionaisDe(args: string[]): string[] {
  return args.filter((a) => a !== '' && !a.startsWith('-'));
}

function rank(p: Parcial): number {
  if (p.prodEscrita) return 4;
  // Em prod, execução vence leitura: o rótulo e o evento dizem o pior (a faixa é a mesma).
  if (p.ambiente === 'prod') return p.acao === 'execucao' ? 3.5 : 3;
  if (p.ambiente === 'homolog' || (p.ambiente === 'desconhecido' && p.alvo !== '')) return 2;
  if (p.destrutivo) return 1;
  return 0;
}

function nada(cru: string): Parcial {
  return { ambiente: 'desconhecido', acao: 'execucao', alvo: '', destrutivo: false, prodEscrita: false, cru, publicar: false };
}

function gravidade(a: Ambiente): number {
  return a === 'prod' ? 4 : a === 'homolog' ? 3 : a === 'desconhecido' ? 2 : 1;
}

function classificarSegmento(s: Segmento, cfg: ConfigGuarda | null, ctx: Contexto): Parcial {
  const p = nada(s.cru);
  const pos = positionaisDe(s.args);
  let sqls: string[] | null = null;

  // Destrutivo (REQ-GRD-6): olha o comando efetivo, nunca texto de menção.
  if (s.cmd === 'rm') {
    if (s.args.some((a) => /^-[a-zA-Z]*[rR]/.test(a) || a === '--recursive')) p.destrutivo = true;
  } else if (s.cmd === 'docker') {
    const [a, b] = [pos[0], pos[1]];
    if (a === 'rm' || a === 'rmi' || (a === 'system' && b === 'prune') || (DOCKER_GRUPOS.has(a) && (b === 'rm' || b === 'prune'))) p.destrutivo = true;
  } else if (s.cmd === 'git') {
    const g = lerGit(s.args);
    if (g.sub === 'reset' && g.resto.includes('--hard')) p.destrutivo = true;
    else if (g.sub === 'clean' && g.resto.some((a) => /^-[a-zA-Z]*f/.test(a) || a === '--force')) p.destrutivo = true;
    else if (g.sub === 'branch' && g.resto.includes('-D')) p.destrutivo = true;
    else if (g.sub === 'push' && g.resto.some((a) => a === '-f' || a === '--force' || a.startsWith('--force-with-lease') || a === '--mirror')) p.destrutivo = true;
  } else if (BANCO.has(s.cmd)) {
    // Flag que carrega o SQL, por cliente: `mysql`/`mariadb` usam `-e/--execute`; os demais, `-c/--command`.
    const todos = sqlsDoSegmento(s);
    sqls = todos.length ? todos : null;
    if (sqls !== null && sqls.some(sqlDestrutivo)) p.destrutivo = true;
  }

  // Sem seção de ambientes: só anéis (E1:56).
  if (cfg === null) return p;

  // Alvos candidatos; o mais grave vence.
  const candidatos: Array<{ ambiente: Ambiente; alvo: string }> = [];
  for (const h of hostsDoSegmento(s, cfg)) {
    const a = ambienteDeHost(cfg, h);
    if (a) candidatos.push(a);
  }
  for (const v of variaveisDoSegmento(s)) {
    const e = declarado(cfg, 'variaveis', v);
    if (e) candidatos.push({ ambiente: e, alvo: v });
  }

  let escritaD3 = false;
  let publicar = false;
  const branchesProd = cfg.ambientes.prod?.branches ?? [];

  const gh = s.cmd === 'gh' ? ghPrMerge(s.args) : { pos: [] as string[], i: -1, m: -1 };
  if (s.cmd === 'vercel' || s.cmd === 'vc') {
    const sub = subVercel(s.args);
    const alvoProd =
      s.args.some((a) => a === '--prod' || a === '--production' || a === '--target=production' || a === '--prod=true') ||
      valorDe(s.args, ['--target', '--environment'], []) === 'production' ||
      sub === 'promote' ||
      sub === 'rollback';
    if (alvoProd) {
      candidatos.push({ ambiente: 'prod', alvo: 'vercel' });
      if (!VERCEL_LEITURA.has(sub)) escritaD3 = true;
      if (formaFechadaVercel(s)) publicar = true;
    }
  } else if (s.cmd === 'supabase') {
    const sub = subSemFlags(s.args, SUPABASE_COM_VALOR).slice(0, 2).join(' ');
    let ref: string | null = valorDe(s.args, ['--project-ref'], []);
    if (ref === null && !s.args.includes('--local') && ctx.refLinkado && (s.args.includes('--linked') || SUPABASE_LINKADO_POR_PADRAO.test(sub))) ref = ctx.refLinkado;
    if (ref !== null) {
      const e = declarado(cfg, 'projetos', ref);
      if (e) {
        candidatos.push({ ambiente: e, alvo: ref });
        if (SUPABASE_ESCRITA.test(sub)) escritaD3 = true;
      }
    }
    // `--db-url` aponta o banco sem passar por `--project-ref`/`--linked`.
    if (SUPABASE_ESCRITA.test(sub) && candidatos.length > 0) escritaD3 = true;
    if (/^db reset\b/.test(sub)) p.destrutivo = true;
  } else if (s.cmd === 'git') {
    const g = lerGit(s.args);
    if (g.sub === 'push') {
      p.acao = 'escrita';
      const atual = ctx.branchAtual;
      const refspecs = posicionaisDePush(g.resto).slice(1);
      const posPush = posicionaisDePush(g.resto);
      // DT1(a): flags só da lista, remoto `origin` ou omitido, nenhum refspec com `+` ou `:` inicial.
      // Globais do git antes do push (`-C`, `--git-dir`, `--work-tree`, `-c`…) podem mudar o repositório alvo: fora da forma.
      const semGlobais = s.args[0] === 'push';
      const formaPublicar =
        semGlobais &&
        g.resto.every((a) => !a.startsWith('-') || FLAGS_PUBLICAR.has(a)) &&
        (posPush[0] === undefined || posPush[0] === 'origin') &&
        refspecs.every((r) => !r.startsWith('+') && !r.startsWith(':') && !origemNula(r)) &&
        refspecs.length <= 1;
      const todasAsBranches = g.resto.includes('--mirror') || g.resto.includes('--all');
      const implicito = (): void => {
        if (atual !== null && branchesProd.includes(atual)) {
          candidatos.push({ ambiente: 'prod', alvo: atual });
          escritaD3 = true;
          publicar = formaPublicar;
        } else candidatos.push({ ambiente: 'desconhecido', alvo: atual ?? 'HEAD' });
      };
      if (todasAsBranches && branchesProd.length > 0) {
        candidatos.push({ ambiente: 'prod', alvo: branchesProd[0] });
        escritaD3 = true;
      } else if (refspecs.length === 0) implicito();
      else {
        for (const r of refspecs) {
          // Origem de OID nulo (só zeros) é DELEÇÃO da ref remota no git: destrutivo, nunca publicar (DT3).
          if (origemNula(r)) p.destrutivo = true;
          const destino = destinoDeRefspec(r);
          if (destino === '' || /[$\u0001\u0000]/.test(destino) || destino.includes('`')) {
            // Destino que o shell resolve em tempo de execução: não dá para verificar.
            candidatos.push({ ambiente: 'desconhecido', alvo: atual ?? 'HEAD' });
            continue;
          }
          const nome = destino === 'HEAD' || destino === '@' ? atual : destino.replace(/^refs\/heads\//, '');
          if (nome === null) candidatos.push({ ambiente: 'desconhecido', alvo: 'HEAD' });
          else if (branchesProd.includes(nome)) {
            candidatos.push({ ambiente: 'prod', alvo: nome });
            escritaD3 = true;
            if (formaPublicar) publicar = true;
          }
        }
      }
    }
  } else if (s.cmd === 'gh' && gh.i >= 0) {
    p.acao = 'escrita';
    const n = /(\d+)\s*$/.exec(gh.pos[gh.m + 1] ?? '')?.[1];
    const alvo = n ? `pr#${n}` : 'pr';
    if (ctx.branchAtual !== null && branchesProd.includes(ctx.branchAtual)) {
      candidatos.push({ ambiente: 'prod', alvo });
      escritaD3 = true;
      // `-R`/`--repo` aponta outro repositório: produção de terceiro, fora da forma `gh pr merge <n>` (DT1(b)).
      // Forma fechada: `gh pr merge [<número>] [flags da lista]`; o prefixo de ambiente é barrado pelo portão (`portaoPublicar`); URL, owner/repo#n, branch, -R/--repo ficam fora.
      const resto = s.args.slice(2);
      publicar =
        resto.every((a) => /^\d+$/.test(a) || FLAGS_GH_MERGE.has(a)) &&
        resto.filter((a) => /^\d+$/.test(a)).length <= 1;
    } else candidatos.push({ ambiente: 'desconhecido', alvo });
  }

  if (sqls !== null && candidatos.length > 0 && sqls.some(sqlEscreve)) escritaD3 = true;
  if (candidatos.length === 0) return p;

  candidatos.sort((a, b) => gravidade(b.ambiente) - gravidade(a.ambiente));
  const escolhido = candidatos[0];
  p.ambiente = escolhido.ambiente;
  p.alvo = escolhido.alvo;

  if (escritaD3) p.acao = 'escrita';
  else if (p.acao !== 'escrita') {
    if (BANCO.has(s.cmd)) p.acao = sqls !== null ? 'leitura' : 'execucao';
    else if (s.cmd === 'curl' || s.cmd === 'wget') {
      const metodo = (valorDe(s.args, ['--request'], ['-X']) ?? '').toUpperCase();
      const corpo = s.args.some((a) => /^(-d|--data.*|-F|--form.*|-T|--upload-file|--json)$/.test(a));
      p.acao = (metodo === '' || metodo === 'GET' || metodo === 'HEAD') && !corpo ? 'leitura' : 'execucao';
    } else p.acao = 'execucao';
  }
  p.prodEscrita = escolhido.ambiente === 'prod' && escritaD3;
  // `publicar` vale só se o segmento é prod pela própria forma (DT3: destrutivo já fica fora pela lista de flags); o alvo prod único é garantido pelo portão (sem `$`, o destino é literal).
  p.publicar = publicar && escolhido.ambiente === 'prod';
  return p;
}

// `alvo` nunca é token cru: URL perde userinfo; texto livre (SQL, mensagem) vira `comando`.
function reduzirAlvo(alvo: string): string {
  if (alvo === '') return '';
  const m = URL_EM_TEXTO.exec(alvo);
  if (m) return hostDeUrl(m[0]) ?? 'comando';
  if (/\s/.test(alvo) || alvo.length > 256) return 'comando';
  return alvo;
}

function entradaSegura(entrada: EntradaHook): { nome: string; input: Record<string, unknown> } {
  const nome = typeof entrada?.tool_name === 'string' ? entrada.tool_name : '';
  const bruto: unknown = entrada?.tool_input;
  const input = typeof bruto === 'object' && bruto !== null && !Array.isArray(bruto) ? (bruto as Record<string, unknown>) : {};
  return { nome, input };
}

function classificarBash(entrada: EntradaHook, cfg: ConfigGuarda | null, ctx: Contexto): Classificacao {
  const { input } = entradaSegura(entrada);
  const comando = typeof input.command === 'string' ? input.command : '';
  const segmentos = segmentar(comando);

  // Pior segmento vence; em empate, o primeiro.
  const parciais = segmentos.map((s) => classificarSegmento(s, cfg, ctx));
  let topo: Parcial = nada('');
  let melhor = -1;
  for (const x of parciais) {
    const r = rank(x);
    if (r > melhor) {
      melhor = r;
      topo = x;
    }
  }
  const base: Classificacao = {
    ambiente: topo.ambiente,
    acao: topo.acao,
    alvo: reduzirAlvo(topo.alvo),
    destrutivo: topo.destrutivo,
    anel: null,
    segmentosProd: parciais.filter((x) => x.ambiente === 'prod').map((x) => x.cru),
    // O portão garante 1 segmento: `publicar` é o do único segmento (já exige ambiente prod).
    publicar: portaoPublicar(comando, segmentos) && parciais[0]?.publicar === true,
  };

  // O anel vem antes do ambiente.
  const cwd = typeof entrada.cwd === 'string' ? entrada.cwd : null;
  const subagent = entrada?.agent_id !== undefined && entrada?.agent_id !== '';
  const estado = { cdPerdido: false };
  // Kill switch (REQ-POU-2): só o anel de caminho protege `.harness/PAUSAR`; citar o caminho num texto não é alvo.
  const anel = anelDeBash(segmentos, ctx, cwd, subagent, estado, comando);
  const comEstado = estado.cdPerdido ? { ...base, cdPerdido: true } : base;
  if (anel) return { ...comEstado, ambiente: 'desconhecido', acao: anel.escrita ? 'escrita' : 'leitura', alvo: reduzirAlvo(anel.alvo), anel: anel.anel, publicar: false };
  return comEstado;
}

// ---------------------------------------------------------------------------------------------------------------
// MCP e ferramentas de caminho

function classificarMcp(entrada: EntradaHook, cfg: ConfigGuarda | null): Classificacao {
  if (cfg === null) return NEUTRO;
  const { nome, input } = entradaSegura(entrada);
  const ambiente = ORDEM.find((e) => cfg.ambientes[e]?.mcps?.some((p) => nome.startsWith(p)));
  if (!ambiente) return NEUTRO;
  const q = input.query ?? input.sql;
  const sql = typeof q === 'string' ? q : null;
  const sufixo = nome.split('__').slice(2).join('__');
  // Leitura se o nome diz leitura OU o SQL é de leitura (`search_docs {query:"auth"}` não é escrita).
  const leitura = /^(list|get|search|read|describe|fetch)_/.test(sufixo) || (sql !== null && !sqlEscreve(sql));
  return {
    ambiente,
    acao: leitura ? 'leitura' : 'escrita',
    alvo: nome.split('__')[1] ?? nome,
    destrutivo: sql !== null && sqlDestrutivo(sql),
    anel: null,
    segmentosProd: ambiente === 'prod' ? [nome] : [],
    publicar: false,
  };
}

const ESCREVE = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const LE = new Set(['Read', 'Grep', 'Glob']);

function classificarCaminho(entrada: EntradaHook, ctx: Contexto): Classificacao {
  const { nome, input: i } = entradaSegura(entrada);
  const cwd = typeof entrada.cwd === 'string' ? entrada.cwd : null;
  const escreve = ESCREVE.has(nome);
  // `Grep` filtra por `glob`; `Glob` busca por `pattern`: ambos apontam para arquivos.
  const candidatos = [i.file_path, i.path, i.notebook_path, i.glob, nome === 'Glob' ? i.pattern : undefined].filter((v): v is string => typeof v === 'string' && v !== '');
  for (const alvo of candidatos) {
    const anel = anelDeCaminho(alvo, ctx, cwd) ?? (escreve && MARCA_INTERRUPTOR.test(alvo) ? 'integridade' : null);
    if (anel === 'segredo' || (anel === 'integridade' && escreve)) return { ...NEUTRO, acao: escreve ? 'escrita' : 'leitura', alvo, anel };
  }
  return { ...NEUTRO, acao: escreve ? 'escrita' : 'leitura' };
}

export function classificar(entrada: EntradaHook, ambientes: ConfigGuarda | null, contexto: Contexto): Classificacao {
  const { nome } = entradaSegura(entrada);
  if (nome === 'Bash') return classificarBash(entrada, ambientes, contexto);
  if (nome.startsWith('mcp__')) return classificarMcp(entrada, ambientes);
  if (ESCREVE.has(nome) || LE.has(nome)) return classificarCaminho(entrada, contexto);
  return NEUTRO;
}

export function precisaContexto(entrada: EntradaHook): boolean {
  const { nome, input } = entradaSegura(entrada);
  if (nome !== 'Bash') return false;
  const comando = typeof input.command === 'string' ? input.command : '';
  return segmentar(comando).some((s) => s.cmd === 'git' || s.cmd === 'gh' || s.cmd === 'supabase');
}
