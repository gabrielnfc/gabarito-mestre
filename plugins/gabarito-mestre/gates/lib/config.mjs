/** Leitura de JSON e de harness.config.json. Zero dependência. */
import { readFileSync, writeFileSync, existsSync, mkdirSync, realpathSync, renameSync, unlinkSync, lstatSync, accessSync, constants as fsConstants } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { execFileSync } from 'node:child_process';
import { PADROES } from './git.mjs';
import { comPrazoGit, PRAZO_GIT, temOrcamentoGit } from './prazo-git.mjs';

/** null = ausente · undefined = JSON inválido/ilegível · {} = arquivo vazio (quem chama decide o que fazer com cada um). */
export function lerJson(caminho) {
  if (!existsSync(caminho)) return null;
  try {
    const t = readFileSync(caminho, 'utf8');
    return t.trim() === '' ? {} : JSON.parse(t);
  } catch {
    return undefined;
  }
}

/**
 * `harness.config.json` da raiz, sobre `defaults` (merge raso). Ausente/inválido → `cfg: null` + `failOpen`
 * com o motivo (fail-open declarado, G9); nunca lança.
 */
export function lerConfig(raiz, defaults = {}) {
  const f = join(raiz, 'harness.config.json');
  if (!existsSync(f)) return { cfg: null, failOpen: 'harness.config.json ausente' };
  let raw;
  try {
    raw = JSON.parse(readFileSync(f, 'utf8') || '{}');
  } catch (e) {
    return { cfg: null, failOpen: `harness.config.json inválido (${String(e.message).split('\n')[0]})` };
  }
  return { cfg: { ...defaults, ...(raw && typeof raw === 'object' ? raw : {}) }, failOpen: null };
}

/** Ref remota fixa. Resolvida por casamento EXATO (`for-each-ref`), nunca por `git show <nome>`: o DWIM do git cairia em `refs/heads/…`/`refs/tags/…` homônimos (forjáveis por `git branch|tag`). */
const REF_ORIGIN = 'refs/remotes/origin/HEAD';

/** Variáveis que redirecionam o git para outro repositório/objetos — nunca herdadas pela leitura da guarda. */
const GIT_ENV_PROIBIDO = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_COMMON_DIR',
  'GIT_NAMESPACE',
];

/** `git --no-replace-objects <args>` (ignora `refs/replace`), ambiente sem redirecionamento, com o prazo por chamada e o orçamento de lib/prazo-git.mjs; lança em erro (`code` `PRAZO_GIT` se o tempo acabou). */
export function gitSeguro(args, cwd) {
  const env = { ...process.env };
  for (const k of GIT_ENV_PROIBIDO) delete env[k];
  const abrir = (prazo) => execFileSync('git', ['--no-replace-objects', ...args], {
    ...prazo,
    cwd,
    env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  return comPrazoGit(abrir);
}

/** Cópia de `v` sem nenhuma chave `permitidos` em qualquer aninhamento (fonte local não concede permissão). */
function semPermitidos(v) {
  if (Array.isArray(v)) return v.map(semPermitidos);
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'permitidos').map(([k, x]) => [k, semPermitidos(x)]));
  }
  return v;
}

/** `harness.config.json` parseado → { config: ConfigGuarda, branchPadrao } (ou null). `permitidos` vem só de `guarda.producao.permitidos`. */
function paraGuarda(raw, { zerarPermitidos }) {
  if (!raw || typeof raw !== 'object') return null;
  const g = raw.guarda && typeof raw.guarda === 'object' ? raw.guarda : {};
  const branchPadrao = typeof raw.versionamento?.branchPadrao === 'string' ? raw.versionamento.branchPadrao : null;
  let ambientes = g.ambientes && typeof g.ambientes === 'object' ? g.ambientes : {};
  if (zerarPermitidos) ambientes = semPermitidos(ambientes);
  ambientes = { ...ambientes };
  if (branchPadrao || ambientes.prod) {
    // default de `branches` do ambiente de produção = branchPadrao da MESMA fonte
    const atual = ambientes.prod && typeof ambientes.prod === 'object' && !Array.isArray(ambientes.prod) ? ambientes.prod : {};
    ambientes.prod = { ...atual, branches: Array.isArray(atual.branches) ? atual.branches : branchPadrao ? [branchPadrao] : [] };
  }
  const lista = g.producao?.permitidos;
  const permitidos = zerarPermitidos || !Array.isArray(lista) ? [] : lista.filter((p) => typeof p === 'string');
  return { config: { ambientes, permitidos }, branchPadrao };
}

/** GM-27 T6: o git não leu as refs (falhou, travou ou não há git). Nunca vira "ref ausente": quem lê diz "não conferido". */
export const MOTIVO_ORIGIN_REFS_NAO_LIDAS = 'git não leu refs/remotes/origin/HEAD';
/** GM-27 T6: a ref existe e o git não leu o arquivo dela (listagem ou blob falhou ou travou). Nunca vira "harness.config.json ausente". */
export const MOTIVO_ORIGIN_CONFIG_NAO_LIDA = 'git não leu harness.config.json de origin/HEAD';

/**
 * `harness.config.json` de `refs/remotes/origin/HEAD` parseado, ou `raw: null` com o `motivo` — 2 chamadas de git no sucesso: (1) objeto da ref por casamento
 * exato; (2) blob pelo SHA; só se (2) falhar, (3) listagem do arquivo na árvore (ausência real = listagem sem o nome; nada lê o texto de erro do git). Fonte única da resolução de `REF_ORIGIN` (D2): `lerGuarda` e `lerConfigOrigin` passam por aqui, nenhuma lê a ref por conta
 * própria. Nunca lança. `raw` é o que o JSON for (objeto ou array): quem chama decide o que aceita.
 * GM-27 T6: git que falha ou trava tem motivo próprio (`MOTIVO_ORIGIN_*_NAO_LID*`), separado de ref ausente, de arquivo ausente na ref e de JSON inválido;
 * `invalida` segue `false` nesse caso. */
function lerOriginDoGit(raiz) {
  // raiz que não é caminho: nunca cai no cwd do processo (o repo de quem roda não é o repo consultado)
  if (typeof raiz !== 'string') return { raw: null, invalida: false, motivo: 'sem refs/remotes/origin/HEAD' };
  let sha;
  try {
    const linhas = gitSeguro(['for-each-ref', '--format=%(refname) %(objectname)', REF_ORIGIN], raiz)
      .split('\n')
      .filter(Boolean);
    const [nome, objeto] = (linhas[0] ?? '').split(' ');
    if (linhas.length !== 1 || nome !== REF_ORIGIN || !/^[0-9a-f]{40,64}$/.test(objeto ?? '')) return { raw: null, invalida: false, motivo: 'sem refs/remotes/origin/HEAD' };
    sha = objeto;
  } catch {
    return { raw: null, invalida: false, motivo: MOTIVO_ORIGIN_REFS_NAO_LIDAS };
  }
  let blob;
  try {
    blob = gitSeguro(['show', `${sha}:harness.config.json`], raiz);
  } catch (e) {
    if (e?.code === PRAZO_GIT) return { raw: null, invalida: false, motivo: MOTIVO_ORIGIN_CONFIG_NAO_LIDA }; // sem resposta: não se gasta outro prazo na listagem
    // só depois da falha do show: separa arquivo ausente (listagem sem o nome; nada lê o texto de erro do git) de leitura que falhou. No sucesso: 2 chamadas, como na base.
    try {
      const nomes = gitSeguro(['ls-tree', '-z', '--name-only', sha, '--', 'harness.config.json'], raiz).split('\0');
      if (!nomes.includes('harness.config.json')) return { raw: null, invalida: false, motivo: 'harness.config.json ausente em origin/HEAD' };
    } catch {
      /* listagem também falhou: cai no motivo de leitura não feita */
    }
    return { raw: null, invalida: false, motivo: MOTIVO_ORIGIN_CONFIG_NAO_LIDA };
  }
  try {
    const raw = JSON.parse(blob);
    return raw && typeof raw === 'object'
      ? { raw, invalida: false, motivo: null }
      : { raw: null, invalida: true, motivo: 'harness.config.json de origin/HEAD inválido (não é objeto JSON)' };
  } catch {
    return { raw: null, invalida: true, motivo: 'harness.config.json de origin/HEAD inválido (JSON ilegível)' };
  }
}

const origens = new Map(); // realpath(raiz) → retorno de `lerOriginDoGit`, só com o config lido
const chaveDaRaiz = (raiz) => { try { return realpathSync(raiz); } catch { return raiz; } };

/**
 * GM-38 T6 (REQ-GIT-1): `lerOriginDoGit` 1 vez por processo e raiz, só com orçamento definido (lib/prazo-git.mjs). Sem ele relê sempre: o painel vive horas
 * no processo do mod, e o guardado esconderia dele a config nova. Só o config lido fica guardado: leitura que falhou ou estourou o prazo, e ref ou arquivo
 * ausente ou inválido, que alguém pode reparar no mesmo processo, a próxima pergunta tenta de novo. Sai sempre uma cópia: quem recebe pode mudar o objeto. `esquecerConfigOrigin` (por `esquecerWorktrees`) apaga o guardado.
 */
function lerRawOrigin(raiz) {
  if (!temOrcamentoGit() || typeof raiz !== 'string' || raiz === '') return lerOriginDoGit(raiz); // o realpath de '' é o cwd, que não é a raiz consultada
  const chave = chaveDaRaiz(raiz);
  const guardado = origens.get(chave);
  if (guardado !== undefined) return structuredClone(guardado);
  const lido = lerOriginDoGit(raiz);
  if (lido.raw !== null) origens.set(chave, structuredClone(lido));
  return lido;
}

/** Esquece o config de origin/HEAD lido (de uma raiz, ou de todas). */
export function esquecerConfigOrigin(raiz) {
  if (raiz === undefined) origens.clear(); else origens.delete(chaveDaRaiz(raiz));
}

/**
 * Config da guarda lida de `refs/remotes/origin/HEAD:harness.config.json` (D2). Sem remoto / symref pendurado / arquivo ausente
 * ou inválido na ref ⇒ `fonte: 'local'`, `permitidos` vazio. `divergente`: `guarda` local ≠ a da ref (deep equal).
 */
export function lerGuarda(raiz) {
  const local = lerJson(join(raiz, 'harness.config.json'));
  const localRaw = local && typeof local === 'object' ? local : null;
  const { raw: origin } = lerRawOrigin(raiz);
  if (origin) {
    const { config, branchPadrao } = paraGuarda(origin, { zerarPermitidos: false });
    const divergente = !isDeepStrictEqual(localRaw?.guarda ?? null, origin.guarda ?? null);
    return { config, fonte: 'origin', divergente, branchPadrao };
  }
  const l = paraGuarda(localRaw, { zerarPermitidos: true });
  return { config: l?.config ?? null, fonte: 'local', divergente: false, branchPadrao: l?.branchPadrao ?? null };
}

/**
 * `harness.config.json` de `refs/remotes/origin/HEAD` por inteiro (E3: `entrega.*`, `sombra.*`), mesma resolução de `lerGuarda`: ref de nome completo,
 * nunca a árvore local nem uma branch homônima. Nunca lança. `{ cfg, fonte: 'origin', motivo: null }` só com objeto JSON; senão `{ cfg: null, fonte: 'nenhuma',
 * motivo }` com motivos distintos para ausente (sem remoto, sem ref, sem arquivo) e corrompido (JSON ilegível, array, escalar): ausente não vira corrompido.
 * Quem lê `fonte: 'nenhuma'` aplica o default seguro (`sob_demanda`, sem comandos); nada vira sucesso por faltar config.
 */
export function lerConfigOrigin(raiz) {
  try {
    const { raw, invalida, motivo } = lerRawOrigin(raiz);
    if (raw === null) return { cfg: null, fonte: 'nenhuma', invalida, motivo };
    if (Array.isArray(raw)) return { cfg: null, fonte: 'nenhuma', invalida: true, motivo: 'harness.config.json de origin/HEAD inválido (array, esperado objeto)' };
    return { cfg: raw, fonte: 'origin', invalida: false, motivo: null };
  } catch (e) {
    return { cfg: null, fonte: 'nenhuma', invalida: true, motivo: `origin/HEAD ilegível (${e instanceof Error ? e.message.split('\n')[0] : 'erro desconhecido'})` };
  }
}

/**
 * `harness.config.json` COMMITADO no HEAD (objeto do git, nunca a worktree); `null` se ausente, ilegível ou não objeto. Fonte única (GM-16 T5, emenda
 * r4.1): a entrega e o doctor leem a base da entrega por aqui, ambos entregues a `resolverBaseEntrega`; nenhuma das duas camadas tem cópia.
 */
export function lerConfigHead(cwd) {
  return lerHead(cwd).cfg;
}

/** O de `lerConfigHead`, com `vencido`: o git não respondeu a tempo, e `cfg: null` não quer dizer que falta o arquivo. */
function lerHead(cwd) {
  try {
    const raw = JSON.parse(gitSeguro(['show', 'HEAD:harness.config.json'], cwd));
    return { cfg: raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null, vencido: false };
  } catch (e) {
    return { cfg: null, vencido: e?.code === PRAZO_GIT };
  }
}

/**
 * A regra da base da entrega, num lugar só (GM-16 T5, r2): a entrega e o doctor chamam esta função, nenhuma tem cópia. Lê origin/HEAD e o HEAD,
 * valida `entrega` e resolve a base por `entrega` (`{ lerConfigEntrega, resolverBaseEntrega }` de dist/entrega.js, passadas por quem importa o dist).
 * `avisos`: config de origin inválida (com o motivo), os `erros` de `entrega` e o aviso do resolvedor, nessa ordem. Nunca lança por config ruim.
 * Git que não leu o HEAD a tempo tem aviso próprio, no lugar do aviso do resolvedor, que diria "HEAD sem entrega.base" sem ter lido.
 */
export function lerBaseDaEntrega(raiz, entrega) {
  const origin = lerConfigOrigin(raiz);
  const config = entrega.lerConfigEntrega(origin.cfg);
  const avisos = [];
  if (origin.invalida) avisos.push(`config de origin inválida: ${origin.motivo}`);
  avisos.push(...config.erros);
  const origemDeclarou = origin.cfg?.entrega?.base !== undefined;
  const head = lerHead(raiz);
  const resolvida = entrega.resolverBaseEntrega(config, origemDeclarou, head.cfg);
  if (head.vencido) avisos.push('o git não leu harness.config.json do HEAD a tempo: a base não foi conferida com ele');
  else if (resolvida.aviso !== undefined) avisos.push(resolvida.aviso);
  return { origin, config, resolvida, avisos };
}

/**
 * `fluxo.idPadrao` de `origin/HEAD`, a chave que a guarda, o painel, o loop e o cartão leem (GM-14 T15, REQ-TRI-1; GM-15 hotfix: movida de
 * `loop.mjs` para ser a fonte única): ausente, não texto, longo ou regex inválida ⇒ o padrão de `lib/git.mjs`. Nunca lança.
 */
export function idPadraoDe(raiz) {
  const v = lerConfigOrigin(raiz)?.cfg?.fluxo?.idPadrao;
  if (typeof v !== 'string' || v.length === 0 || v.length > 200) return PADROES.idPadrao;
  try { new RegExp(v); } catch { return PADROES.idPadrao; }
  return v;
}

/** Perfil de modelo por papel (REQ-MOD-1). O doctor avisa abaixo do recomendado; nunca bloqueia. */
export const MODELOS_PADRAO = Object.freeze({
  implementador: Object.freeze({ modelo: 'sonnet', esforco: 'high' }),
  revisor: Object.freeze({ modelo: 'opus' }),
  sombra: Object.freeze({ modelo: 'opus' }),
  revisor_final: Object.freeze({ modelo: 'fable' }),
  spike: Object.freeze({ modelo: 'opus' }),
  basico: Object.freeze({ modelo: 'haiku' }),
  orquestrador: Object.freeze({ modelo: 'opus' }),
});

/** Ordem das famílias de modelo; o esforço não entra na comparação (Sombra D5). */
export const ORDEM_MODELO = Object.freeze({ haiku: 0, sonnet: 1, opus: 2, fable: 3 });

const congela = (t) => Object.freeze(Object.fromEntries(Object.entries(t).map(([k, v]) => [k, Object.freeze({ ...v })])));

/**
 * Perfis de modelo (E5a, Sombra r3): `orquestracao.perfil` escolhe a tabela por papel. `padrao` é `MODELOS_PADRAO`; Fable só no review final em todo perfil
 * (`qualidade`). `orquestracao.modelos.<papel>` explícito vence o perfil (`resolverModelo`).
 */
export const PERFIS_MODELO = Object.freeze({
  economia: congela({
    implementador: { modelo: 'sonnet', esforco: 'medium' },
    revisor: { modelo: 'sonnet' },
    sombra: { modelo: 'opus' },
    revisor_final: { modelo: 'opus' },
    spike: { modelo: 'sonnet' },
    basico: { modelo: 'haiku' },
    orquestrador: { modelo: 'opus' },
  }),
  padrao: MODELOS_PADRAO,
  qualidade: congela({
    implementador: { modelo: 'opus', esforco: 'high' },
    revisor: { modelo: 'opus' },
    sombra: { modelo: 'opus' },
    revisor_final: { modelo: 'fable' },
    spike: { modelo: 'opus' },
    basico: { modelo: 'sonnet' },
    orquestrador: { modelo: 'opus' },
  }),
});

/** Perfil de `orquestracao` (objeto): `{perfil}` válido ou ausente (`padrao`, sem aviso); inválido ⇒ `padrao` com `aviso`. Fonte única (config + doctor). */
export function resolverPerfil(orq) {
  if (!Object.hasOwn(orq, 'perfil')) return { perfil: 'padrao' };
  if (typeof orq.perfil === 'string' && Object.hasOwn(PERFIS_MODELO, orq.perfil)) return { perfil: orq.perfil };
  return { perfil: 'padrao', aviso: `orquestracao.perfil inválido (${JSON.stringify(orq.perfil)}): esperado economia, padrao ou qualidade` };
}

/**
 * Modelo de um papel: `orquestracao.modelos.<papel>` (texto ou `{modelo, esforco?}`; família = 1ª de haiku|sonnet|opus|fable contida no nome em caixa baixa)
 * > tabela do `orquestracao.perfil` > `MODELOS_PADRAO`. `fonte`: `explicito`, `perfil` (economia|qualidade) ou `padrao`. Ausente ≠ corrompido: `orquestracao`,
 * `perfil` ou `modelos` ausentes ⇒ padrão sem aviso; presentes e que não se entendem ⇒ o valor do perfil (ou padrão) com `aviso`. Papel fora da tabela lança.
 */
export function resolverModelo(orquestracao, papel) {
  if (!Object.hasOwn(MODELOS_PADRAO, papel)) throw new TypeError(`papel desconhecido: ${JSON.stringify(papel)}`);
  const familias = Object.keys(ORDEM_MODELO);
  const avisos = [];
  let perfil = 'padrao';
  const orq = orquestracao;
  const orqOk = orq !== null && typeof orq === 'object' && !Array.isArray(orq);
  if (orq !== undefined && !orqOk) avisos.push('`orquestracao` em harness.config.json não é um objeto');
  if (orqOk) {
    const r = resolverPerfil(orq);
    perfil = r.perfil;
    if (r.aviso !== undefined) avisos.push(r.aviso);
  }
  const base = () => {
    const t = PERFIS_MODELO[perfil][papel];
    const fonte = perfil === 'padrao' ? 'padrao' : 'perfil';
    return { modelo: t.modelo, ...(t.esforco !== undefined ? { esforco: t.esforco } : {}), fonte, nome: perfil === 'padrao' ? `o padrão ${t.modelo}` : `o do perfil ${perfil} (${t.modelo})` };
  };
  const saida = (r) => {
    const { nome, ...resto } = r;
    const aviso = avisos.length ? avisos.map((a) => (a.includes('usei') ? a : `${a}; usei ${nome}`)).join('; ') : undefined;
    return { ...resto, ...(aviso !== undefined ? { aviso } : {}) };
  };
  const cai = (m) => { avisos.push(m); return saida(base()); };
  if (!orqOk) return saida(base());
  const modelos = orq.modelos;
  if (modelos === undefined) return saida(base());
  if (modelos === null || typeof modelos !== 'object' || Array.isArray(modelos)) return cai('orquestracao.modelos inválido (não é um objeto)');
  if (!Object.hasOwn(modelos, papel)) return saida(base());
  const e = modelos[papel];
  let nome;
  let esforco;
  if (typeof e === 'string') nome = e;
  else if (e !== null && typeof e === 'object' && !Array.isArray(e) && typeof e.modelo === 'string' && (e.esforco === undefined || (typeof e.esforco === 'string' && e.esforco !== ''))) {
    nome = e.modelo;
    esforco = e.esforco;
  } else return cai(`orquestracao.modelos.${papel} inválido (esperado texto ou {modelo, esforco?})`);
  const familia = familias.find((f) => nome.toLowerCase().includes(f));
  if (familia === undefined) return cai(`orquestracao.modelos.${papel} ${JSON.stringify(nome)} não é haiku, sonnet, opus nem fable`);
  return saida({ modelo: familia, ...(esforco !== undefined ? { esforco } : {}), fonte: 'explicito', nome: `o explícito ${familia}` });
}

/** `permissions.deny` da 2ª camada da guarda (REQ-GRD-5). Sem `./` (profundidade qualquer) e nunca `Write(…)`. */
export const DENY_GUARDA = [
  'Read(.env*)',
  'Read(!.env.example)',
  'Edit(.env*)',
  'Read(**/*.pem)',
  'Edit(**/*.pem)',
  'Read(**/*.key)',
  'Edit(**/*.key)',
];

/** Chaves de `harness.config.json` que nenhum gate lê mais (REQ-INF-2). `attest.squash-titulo-pr` é tratada à parte (é atestado). */
export const CHAVES_MORTAS = [
  'migrationsDir',
  'versionamento.modelo',
  'versionamento.commit',
  'orquestracao.sempreSubagente',
  'orquestracao.paralelismo.modo',
];

// ───────────────────────────────────────────────────────── janela de 1M (GM-34 T3, REQ-TOK-1)

/** A janela de 1 milhão e o limite que ela comporta com a limpeza em 50 %: as duas chaves só valem juntas. */
export const JANELA_1M = 1_000_000;
export const MAX_TOKENS_1M = 500_000;
export const ARQUIVOS_JANELA = Object.freeze({ projeto: '.claude/settings.json', local: '.claude/settings.local.json' });

/**
 * O modelo tem janela de 1 milhão? `[1m]` no nome vale. Haiku e Opus/Sonnet até a 4.6 sem `[1m]` não têm; o resto, inclusive o nome
 * que não se reconhece (modelo novo), conta como de 1 milhão, para o aviso valer para modelo novo. Pura; nunca lança.
 */
export function ehModeloDe1M(modelo) {
  if (typeof modelo !== 'string' || modelo.trim() === '') return false;
  const m = modelo.toLowerCase();
  if (m.includes('[1m]')) return true;
  if (m.includes('haiku')) return false;
  const v = /claude-(\d{1,2})(?:-(\d{1,2})(?!\d))?-(?:opus|sonnet)/.exec(m) ?? /(?:opus|sonnet)[-\s]?(\d{1,2})(?!\d)(?:[-.](\d{1,2})(?!\d))?/.exec(m);
  if (v === null) return true;
  const maior = Number(v[1]);
  const menor = v[2] === undefined ? 0 : Number(v[2]);
  return !(maior < 4 || (maior === 4 && menor <= 6));
}

/**
 * Modelo que NUNCA tem janela de 1 milhão: Haiku até a 4.5 (a chave curta `haiku` é a 4.5) e a geração 3. A entrada dele em `modelSettings` não segura nada;
 * a de qualquer outro modelo segura, porque Opus e Sonnet têm a variante `[1m]` e a entrada canônica casa com ela. Na dúvida, segura.
 */
function nuncaTem1M(modelo) {
  const m = modelo.toLowerCase();
  if (m.includes('[1m]')) return false;
  if (/claude-3(?!\d)/.test(m)) return true;
  if (!m.includes('haiku')) return false;
  const v = /haiku-(\d{1,2})(?!\d)(?:[-.](\d{1,2})(?!\d))?/.exec(m);
  return v === null || Number(v[1]) < 4 || (Number(v[1]) === 4 && Number(v[2] ?? 0) <= 5);
}

const janelaBaixa = (v) => !(typeof v === 'number' && Number.isFinite(v) && v >= JANELA_1M);
const PRAZO_CHECK_IGNORE_MS = 3000;
const ehObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const CONFIG_REL = 'harness.config.json';
/** `500000` → `500 mil`; o resto, como vem. */
export const mil = (n) => (Number.isInteger(n) && n >= 1000 && n % 1000 === 0 ? `${n / 1000} mil` : String(n));
const descreveValor = (v) => (v === undefined ? 'ausente' : typeof v === 'number' ? `${mil(v)} (${v})` : JSON.stringify(v));
const descreve = (s) => `${s.arquivo} (${s.chave} = ${descreveValor(s.valor)}${s.nota ? `; ${s.nota}` : ''})`;

/** `'ignorado' | 'nao_ignorado' | { erro }`: o git ignora `rel`? (arquivo rastreado nunca é ignorado). `rodar(cmd, args, {timeoutMs})` → `{rc, motivo}` é opcional (o comando injeta o dele). */
function ignoradoPeloGit(raiz, rel, rodar) {
  const args = ['-C', raiz, 'check-ignore', '-q', '--', rel];
  let rc;
  let motivo = null;
  if (typeof rodar === 'function') {
    const r = rodar('git', args, { timeoutMs: PRAZO_CHECK_IGNORE_MS });
    rc = r?.rc;
    motivo = r?.motivo ?? null;
  } else {
    const env = { ...process.env };
    for (const k of GIT_ENV_PROIBIDO) delete env[k];
    try {
      execFileSync('git', args, { env, stdio: 'ignore', timeout: PRAZO_CHECK_IGNORE_MS });
      rc = 0;
    } catch (e) {
      rc = typeof e?.status === 'number' ? e.status : null;
      if (rc === null) motivo = e?.code === 'ETIMEDOUT' ? 'timeout' : String(e?.code ?? e?.message ?? 'falhou').split('\n')[0];
    }
  }
  if (motivo || (rc !== 0 && rc !== 1)) return { erro: motivo ?? `código ${rc}` };
  return rc === 0 ? 'ignorado' : 'nao_ignorado';
}

const lstatOuNull = (caminho) => {
  try {
    return lstatSync(caminho);
  } catch {
    return null;
  }
};

/**
 * A escrita de um JSON do PROJETO (`.claude/settings.json`, `harness.config.json`), num lugar só (GM-34 T3): a guarda (`aplicarDenyGuarda`) e a janela de 1M a usam.
 * `calcular(atual)` recebe o objeto lido (`null` com o arquivo ausente) e devolve `{ alvo, ...extra }` (o objeto novo), `{ igual: true, ...extra }`
 * (nada a mudar) ou `{ recusa: motivo }`. → `{ acao: 'criado' | 'emendado' | 'igual' | 'recusado', motivo?, ...extra, dryRun? }`.
 * `dryRun` é o ENSAIO: as mesmas recusas, inclusive a de pasta sem escrita, sem gravar. Quem precisa saber se "gravaria algo" lê o ensaio, nunca uma cópia das condições.
 * Nunca lança. Em dúvida recusa e não toca (R2): symlink, não arquivo, sem escrita, não JSON puro, raiz que não é objeto. Escrita tmp + rename na mesma pasta.
 */
export function emendarJsonDoProjeto(root, rel, calcular, { dryRun = false } = {}) {
  const arquivo = join(root, rel);
  const dir = dirname(arquivo);
  const nome = basename(rel);
  const recusa = (motivo) => ({ acao: 'recusado', motivo });
  const stDir = dirname(rel) === '.' ? null : lstatOuNull(dir);
  if (stDir && !stDir.isDirectory()) return recusa(stDir.isSymbolicLink() ? `${dirname(rel)} é um symlink` : `${dirname(rel)} não é um diretório`);
  const st = lstatOuNull(arquivo);
  const tmp = `${arquivo}.tmp-${process.pid}`;
  let indent = 2;
  let fim = '\n';
  let acao = 'criado';
  let atual = null;
  if (st) {
    if (st.isSymbolicLink()) return recusa(`${nome} é um symlink`);
    if (!st.isFile()) return recusa(`${nome} não é um arquivo comum`);
    try {
      accessSync(arquivo, fsConstants.W_OK);
    } catch {
      return recusa(`${nome} sem permissão de escrita`);
    }
    let texto;
    try {
      texto = readFileSync(arquivo, 'utf8');
      atual = texto.trim() === '' ? {} : JSON.parse(texto);
    } catch (e) {
      return recusa(`${nome} não é JSON puro (inválido ou com comentário: ${String(e.message).split('\n')[0]})`);
    }
    if (!ehObj(atual)) return recusa(`a raiz de ${nome} não é um objeto`);
    const m = /^([ \t]+)"/m.exec(texto);
    if (m) indent = m[1];
    if (texto.length > 0 && !texto.endsWith('\n')) fim = '';
    acao = 'emendado';
  }
  const { alvo, igual, recusa: motivo, ...extra } = calcular(atual);
  if (motivo !== undefined) return recusa(motivo);
  if (igual === true) return { acao: 'igual', ...extra };
  let criouTmp = false;
  try {
    accessSync(existsSync(dir) ? dir : root, fsConstants.W_OK | fsConstants.X_OK);
    if (dryRun) return { acao, ...extra, dryRun: true };
    mkdirSync(dir, { recursive: true });
    writeFileSync(tmp, `${JSON.stringify(alvo, null, indent)}${fim}`, { flag: 'wx', mode: st ? st.mode & 0o777 : 0o644 });
    criouTmp = true;
    renameSync(tmp, arquivo);
  } catch (e) {
    if (criouTmp) {
      try {
        unlinkSync(tmp); // só o .tmp que ESTA chamada criou
      } catch {
        /* já foi embora */
      }
    }
    return recusa(`não consegui escrever (${e.code ?? e.message})`);
  }
  return { acao, ...extra };
}

/** As duas escritas da janela, pela mesma função da guarda; com `dryRun`, o ensaio delas. Valor que já existe nunca é trocado. */
export const escreverJanela = (raiz, opts) => emendarJsonDoProjeto(raiz, ARQUIVOS_JANELA.projeto, (atual) => {
  if (atual !== null && Object.hasOwn(atual, 'autoCompactWindow')) return { igual: true };
  return { alvo: { ...(atual ?? {}), autoCompactWindow: JANELA_1M } };
}, opts);
export const escreverMaxTokens = (raiz, opts) => emendarJsonDoProjeto(raiz, CONFIG_REL, (atual) => {
  const contexto = atual?.contexto;
  if (contexto !== undefined && !ehObj(contexto)) return { recusa: '`contexto` em harness.config.json não é um objeto' };
  if (contexto !== undefined && Object.hasOwn(contexto, 'max_tokens')) return { igual: true };
  return { alvo: { ...(atual ?? {}), contexto: { ...(contexto ?? {}), max_tokens: MAX_TOKENS_1M } } };
}, opts);

/** O limite sem `max_tokens` válido (`CONTEXTO_PADRAO`, limite-contexto.ts). */
const LIMITE_PADRAO = 200_000;
/** Sem a chave, ou com `auto`, conta como 400 mil. O Claude Code compacta 33 mil antes do fim da janela: 1M perto de 967 mil, 400 mil perto de 367 mil (doc model-config). */
const JANELA_AUTO = 400_000;
const RESERVA_COMPACTACAO = 33_000;
/** Os pontos de compactação são aproximados: mais perto que isto, para qualquer lado, não dá para garantir quem vem antes. */
const FOLGA_MINIMA = 50_000;
/** Tamanho em tokens de um valor de `autoCompactWindow`; null = valor que não se reconhece. */
const tamanhoDaJanela = (v) => (v === undefined || v === 'auto' ? JANELA_AUTO : typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(v, JANELA_1M) : null);

/**
 * O QUE RESULTA, numa resposta só (GM-34 T3): a conversa é limpa em N, o Claude Code compacta antes, ou não dá para garantir. Prévia, `--sim` e cartão mostram `frase` como vem;
 * nenhuma frase sobre o resultado é montada fora daqui. Compara o limite de limpeza com o ponto de compactação da MENOR janela que vale. Pura.
 * `max` = o `contexto.max_tokens` em vigor (ausente ou inválido ⇒ 200 mil, como em `lerConfigContexto`); acima de 500 mil, os 50 % da janela vêm antes.
 * `maxIncerto` = motivo pelo qual não se sabe se esse max vale. `janelas` = `[{arquivo, chave, valor, nota?, talvez?}]`; `talvez` = motivo pelo qual não se sabe se aquela vale.
 * `duvidas` = o que não se conseguiu ler.
 * → `{ tipo: 'limpa', em, frase } | { tipo: 'compacta', por: {arquivo, chave, valor}, frase } | { tipo: 'incerto', frase }`.
 */
export function oQueResulta({ max, maxIncerto, janelas, duvidas = [] }) {
  const valido = Number.isInteger(max) && max >= 1;
  const limite = valido ? Math.min(max, MAX_TOKENS_1M) : LIMITE_PADRAO;
  const incerto = (motivo) => ({ tipo: 'incerto', frase: `Não dá para garantir em quantos tokens a conversa é limpa: ${motivo}.` });
  const avaliar = (lista) => {
    const pior = lista.reduce((a, b) => (tamanhoDaJanela(b.valor) < tamanhoDaJanela(a.valor) ? b : a));
    const ponto = tamanhoDaJanela(pior.valor) - RESERVA_COMPACTACAO;
    if (Math.abs(ponto - limite) < FOLGA_MINIMA) return incerto(`o limite de ${mil(limite)} fica perto demais do ponto em que o Claude Code compacta, por causa de ${descreve(pior)}`);
    if (ponto > limite) {
      let origem = '';
      if (!valido) origem = max === undefined ? ' (o limite padrão)' : ` (o limite padrão: contexto.max_tokens ${JSON.stringify(max)} é inválido)`;
      else if (max > limite) origem = ' (50 % da janela)';
      return { tipo: 'limpa', em: limite, frase: `A conversa passa a ser limpa em ${mil(limite)} tokens${origem}.` };
    }
    const { arquivo, chave, valor } = pior;
    return { tipo: 'compacta', por: { arquivo, chave, valor }, frase: `A conversa não chega a ser limpa em ${mil(limite)} tokens: o Claude Code compacta antes, por causa de ${descreve(pior)}.` };
  };
  if (maxIncerto !== undefined) return incerto(maxIncerto);
  const conhecidas = janelas.filter((j) => tamanhoDaJanela(j.valor) !== null);
  const certas = conhecidas.filter((j) => j.talvez === undefined);
  const r = certas.length > 0 ? avaliar(certas) : null;
  if (r?.tipo === 'compacta') return r; // o que falta saber só baixaria mais o ponto
  if (duvidas.length > 0) return incerto(duvidas[0]);
  if (conhecidas.length < janelas.length) return incerto(`não reconheço o valor de ${descreve(janelas.find((j) => tamanhoDaJanela(j.valor) === null))}`);
  if (r.tipo === 'limpa' && avaliar(conhecidas).tipo !== 'limpa') return incerto(conhecidas.find((j) => j.talvez !== undefined).talvez);
  return r;
}

/**
 * A resposta ÚNICA sobre a janela de 1M (GM-34 T3, REQ-TOK-1). A prévia e o `--sim` do comando `onboarding.mjs janela` e o cartão da sessão só formatam o que vem
 * daqui; nenhum decide por si se a janela vale. Lê `.claude/settings.json`, `.claude/settings.local.json` (o settings do usuário nunca é lido), o
 * `harness.config.json` local, o `git check-ignore` dos dois arquivos que o comando grava e o ENSAIO das duas escritas. Nunca lança.
 *
 * Segura a janela, em qualquer dos 2 settings: o topo `autoCompactWindow` abaixo de 1000000 (ou `auto`) e qualquer entrada `modelSettings.<modelo>` abaixo disso, seja de que
 * modelo for, salvo o que nunca tem 1M (`nuncaTem1M`). Settings ignorado pelo git não chega a quem clona: para ele a janela conta como ausente.
 * → `{ ok, erros, seguradores: [{arquivo, chave, valor}], janelaNoProjeto, doProjeto, projetoVale, config: {max, recusa}, bloqueio, gravaria: {settings, max}, resultado, previsto }`.
 * `janelaNoProjeto` = o topo existe em settings.json (qualquer valor). `projetoVale` = nada do settings.json do projeto segura (se o git o aceita, quem monta o `git add` confere).
 * `bloqueio` = por que o `max_tokens` NÃO entra (`{tipo: 'ilegivel'|'config'|'seguradores'|'escrita'|'ignorado', motivo}`), ou null. `gravaria` = o que o comando gravaria agora.
 * `resultado` = `oQueResulta` com o que está gravado (`maxEmVigor`, se passado, é o max_tokens que vale: o cartão passa o de origin/HEAD); `previsto` = com o que o comando gravaria.
 */
export function estadoDaJanela(raiz, { rodar, ...opts } = {}) {
  const { projeto: SETTINGS, local: LOCAL } = ARQUIVOS_JANELA;
  const erros = [];
  const lidos = {};
  for (const rel of [SETTINGS, LOCAL]) {
    let texto;
    try {
      texto = readFileSync(join(raiz, rel), 'utf8');
    } catch (e) {
      if (e?.code !== 'ENOENT') erros.push({ arquivo: rel, motivo: String(e?.message ?? e).split('\n')[0] });
      continue;
    }
    try {
      const obj = texto.trim() === '' ? {} : JSON.parse(texto);
      if (!ehObj(obj)) throw new Error('não é um objeto JSON');
      lidos[rel] = obj;
    } catch (e) {
      erros.push({ arquivo: rel, motivo: String(e?.message ?? e).split('\n')[0] });
    }
  }
  const tem = (o) => ehObj(o) && Object.hasOwn(o, 'autoCompactWindow');
  const seguradores = [];
  for (const [arquivo, obj] of Object.entries(lidos)) {
    if (tem(obj) && janelaBaixa(obj.autoCompactWindow)) seguradores.push({ arquivo, chave: 'autoCompactWindow', valor: obj.autoCompactWindow });
    for (const [nome, entrada] of Object.entries(ehObj(obj.modelSettings) ? obj.modelSettings : {})) {
      if (!tem(entrada) || nuncaTem1M(nome)) continue;
      if (janelaBaixa(entrada.autoCompactWindow)) seguradores.push({ arquivo, chave: `modelSettings.${nome}.autoCompactWindow`, valor: entrada.autoCompactWindow });
    }
  }
  const ok = erros.length === 0;
  const janelaNoProjeto = tem(lidos[SETTINGS]);
  const doProjeto = lidos[SETTINGS]?.autoCompactWindow;

  // harness.config.json local: o max_tokens que existe, ou o motivo de o comando recusar mexer nele
  const cfg = lerJson(join(raiz, CONFIG_REL));
  const config = { max: undefined, recusa: null };
  if (cfg === undefined || (cfg !== null && !ehObj(cfg))) config.recusa = 'harness.config.json ilegível ou não é um objeto JSON';
  else if (cfg !== null && cfg.contexto !== undefined && !ehObj(cfg.contexto)) config.recusa = 'harness.config.json tem `contexto` que não é um objeto';
  else if (cfg?.contexto !== undefined && Object.hasOwn(cfg.contexto, 'max_tokens')) config.max = cfg.contexto.max_tokens;

  const ensaio = { settings: escreverJanela(raiz, { dryRun: true }), config: escreverMaxTokens(raiz, { dryRun: true }) };
  const git = { settings: ignoradoPeloGit(raiz, SETTINGS, rodar), config: ignoradoPeloGit(raiz, CONFIG_REL, rodar) };
  const naoConferido = (rel, g) => (typeof g === 'object' ? `não consegui conferir se ${rel} é ignorado pelo git (${g.erro})` : undefined);
  const duvidaGit = { settings: naoConferido(SETTINGS, git.settings), config: naoConferido(CONFIG_REL, git.config) };

  let bloqueio = null;
  if (!ok) bloqueio = { tipo: 'ilegivel', motivo: `não consegui ler ${erros.map((x) => x.arquivo).join(' e ')} (${erros[0].motivo}); sem saber se a janela de 1 milhão vale, o max_tokens não entra` };
  else if (config.recusa !== null) bloqueio = { tipo: 'config', motivo: `${config.recusa}; o max_tokens não entra` };
  else if (seguradores.length > 0) bloqueio = { tipo: 'seguradores', motivo: `a janela de 1 milhão não vale: ${seguradores.map(descreve).join(' e ')} segura${seguradores.length > 1 ? 'm' : ''} a janela abaixo de 1000000` };
  else if (ensaio.settings.acao === 'recusado' && !(janelaNoProjeto && config.max !== undefined)) bloqueio = { tipo: 'escrita', motivo: `${SETTINGS} não pode ser gravado (${ensaio.settings.motivo}); sem a janela de 1 milhão garantida, o max_tokens não entra` };
  else if (git.settings === 'ignorado') bloqueio = { tipo: 'ignorado', motivo: `${SETTINGS} é ignorado pelo git: a janela de 1 milhão não iria para o repositório, e o max_tokens de ${mil(MAX_TOKENS_1M)} ficaria sem ela` };
  else if (git.config === 'ignorado') bloqueio = { tipo: 'ignorado', motivo: `${CONFIG_REL} é ignorado pelo git: o max_tokens só vale em origin/HEAD, e nunca chegaria lá` };
  else if (duvidaGit.settings ?? duvidaGit.config) bloqueio = { tipo: 'ilegivel', motivo: `${duvidaGit.settings ?? duvidaGit.config}; o max_tokens não entra` };
  else if (ensaio.config.acao === 'recusado' && config.max === undefined) bloqueio = { tipo: 'escrita', motivo: `${CONFIG_REL} não pode ser gravado (${ensaio.config.motivo}); o max_tokens não entra` };

  const grava = (e) => e.acao === 'criado' || e.acao === 'emendado';
  const gravaria = { settings: grava(ensaio.settings), max: bloqueio === null && grava(ensaio.config) };

  // o que resulta: as janelas que valem aqui e para quem clona, e o max_tokens em vigor (o de um harness.config.json ignorado nunca chega a origin/HEAD, onde é lido)
  const symlink = [dirname(SETTINGS), SETTINGS].find((rel) => lstatOuNull(join(raiz, rel))?.isSymbolicLink());
  const duvidas = erros.map((x) => `não consegui ler ${x.arquivo} (${x.motivo})`);
  const resulta = (janela, maxLocal) => {
    const topo = { arquivo: SETTINGS, chave: 'autoCompactWindow' };
    // empate: o valor escrito por alguém é a causa, antes da ausência; settings.json ilegível não conta como ausente
    const janelas = [...seguradores, ...(erros.some((x) => x.arquivo === SETTINGS) ? [] : [{ ...topo, valor: janela }])];
    if (git.settings === 'ignorado') janelas.push({ ...topo, valor: undefined, nota: 'para quem clona, porque o arquivo é ignorado pelo git' });
    else if (symlink) janelas.push({ ...topo, valor: undefined, talvez: `${symlink} é um symlink, e quem clona pode ficar sem a janela` });
    else if (duvidaGit.settings) janelas.push({ ...topo, valor: undefined, talvez: duvidaGit.settings });
    if (Object.hasOwn(opts, 'maxEmVigor')) return oQueResulta({ max: opts.maxEmVigor, janelas, duvidas });
    const maxIncerto = config.recusa ?? (maxLocal === undefined ? undefined : duvidaGit.config);
    return oQueResulta({ max: git.config === 'ignorado' ? undefined : maxLocal, maxIncerto, janelas, duvidas });
  };
  return {
    ok,
    erros,
    seguradores,
    janelaNoProjeto,
    doProjeto,
    projetoVale: !seguradores.some((s) => s.arquivo === SETTINGS),
    config,
    bloqueio,
    gravaria,
    resultado: resulta(doProjeto, config.max),
    previsto: resulta(gravaria.settings ? JANELA_1M : doProjeto, gravaria.max ? MAX_TOKENS_1M : config.max),
  };
}

