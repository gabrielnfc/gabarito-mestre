/**
 * Vaga (GM-31, REQ-SES-1): a pasta de estado, a reserva por gerações, a posse e a identidade de quem trabalha.
 * T1 entregou `dirDeEstado`; T4 entrega o resto. Não importa o loop nem o diário: só `node:` e a forma do apelido.
 *
 * A dona é um PROCESSO (`pid` + início), não uma conversa. A tabela de `identidade` e a de `situacaoDaVaga` são a única definição:
 * toda camada (hook de início, guarda, Stop, CLI, mod) lê por aqui. Token, caminho de clone e conta nunca saem daqui em texto de erro.
 */
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, constants, fstatSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeSync } from 'node:fs';
import { APELIDO_RE } from './formas.js';

export const TENTATIVAS_MAX = 2;
export const ABERTURAS_POR_HORA = 6;
/** Gerações velhas: só saem as com mais de 24 h e mais de 5 atrás da vigente. */
const GERACAO_IDADE_MS = 24 * 3600 * 1000;
const GERACAO_ATRAS = 5;
const MUDAR_TENTATIVAS = 5;
const LIMITE_ARQUIVO = 65536;
const TOKEN_RE = /^[0-9a-f]{48}$/;

                                              
                                                   
                                                                                                                    
/** `desde`: quantos dos `ids` (do começo) são de tentativas anteriores; o resto é da vigente. Ausente (formato antigo): ver `idsAnteriores`. */
                                                                                                                                                                              
                                                       
                                                                                               
                                                                                                                

const sobra = (v                    )                => (typeof v === 'string' && v.trim() !== '' ? v : null);

function absoluto(nome        , v        )         {
  if (!v.startsWith('/')) throw new Error(`${nome} precisa ser um caminho absoluto`);
  return v;
}

/**
 * Pasta de estado das vagas da máquina: `GABARITO_ESTADO_DIR`; senão `$XDG_STATE_HOME/gabarito-mestre/vagas`; senão `$HOME/.local/state/gabarito-mestre/vagas`.
 * Variável vazia não conta como definida. `XDG_STATE_HOME` relativo é ignorado (a especificação XDG manda ignorar) e cai no `HOME`.
 * `GABARITO_ESTADO_DIR` relativo, `HOME` relativo ou nenhuma das 3 não viram pasta: lança, e quem chama trata como pasta ilegível.
 */
export function dirDeEstado(env     )         {
  const dir = sobra(env.GABARITO_ESTADO_DIR);
  if (dir !== null) return absoluto('GABARITO_ESTADO_DIR', dir);
  const xdg = sobra(env.XDG_STATE_HOME);
  if (xdg !== null && xdg.startsWith('/')) return `${xdg.replace(/\/+$/, '')}/gabarito-mestre/vagas`;
  const home = sobra(env.HOME);
  if (home === null) throw new Error('sem GABARITO_ESTADO_DIR, XDG_STATE_HOME nem HOME: a pasta de estado das vagas não tem onde ficar');
  return `${absoluto('HOME', home).replace(/\/+$/, '')}/.local/state/gabarito-mestre/vagas`;
}

/** A cópia do ambiente sem as duas variáveis da vaga: a suíte, o gate e todo filho que não é a sessão da vaga. */
export function semVaga(env     )      {
  const { GABARITO_VAGA: _a, GABARITO_VAGA_TOKEN: _b, ...resto } = env;
  return resto;
}

const apelidoOk = (apelido        )         => {
  if (typeof apelido !== 'string' || !APELIDO_RE.test(apelido)) throw new Error('apelido de vaga inválido');
  return apelido;
};

// ── leitura e escrita de arquivo de estado ─────────────────────────────────────────────────────────────────────────────────────

                                                                                                

/**
 * Lê um JSON da pasta de estado sem seguir link: abre com `O_NOFOLLOW`, confere pelo descritor que é arquivo regular, do próprio usuário,
 * sem escrita de grupo nem de outros e até 64 KB. Ausente ≠ ilegível; link, dono estranho, modo aberto ou JSON torto é `ilegivel`.
 */
export function lerArquivo(caminho        )       {
  let fd = -1;
  try {
    fd = openSync(caminho, constants.O_RDONLY | constants.O_NOFOLLOW);
    const st = fstatSync(fd);
    if (!st.isFile() || st.size > LIMITE_ARQUIVO || (st.mode & 0o022) !== 0) return { ok: false, motivo: 'ilegivel' };
    if (typeof process.getuid === 'function' && st.uid !== process.getuid()) return { ok: false, motivo: 'ilegivel' };
    return { ok: true, valor: JSON.parse(readFileSync(fd, 'utf8')) };
  } catch (e) {
    return { ok: false, motivo: (e                         ).code === 'ENOENT' ? 'ausente' : 'ilegivel' };
  } finally {
    if (fd >= 0) closeSync(fd);
  }
}

/**
 * Cria `destino` com `dados` (JSON) só se não existir: grava um temporário e o liga com `linkSync`, que falha com `EEXIST` quando o destino já está lá.
 * `false` = alguém chegou antes. O destino nunca aparece pela metade.
 */
export function criarExclusivo(destino        , dados         , modo = 0o600)          {
  const tmp = `${destino}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  const fd = openSync(tmp, 'wx', modo);
  try {
    writeSync(fd, `${JSON.stringify(dados)}\n`);
  } finally {
    closeSync(fd);
  }
  try {
    linkSync(tmp, destino);
    return true;
  } catch (e) {
    if ((e                         ).code === 'EEXIST') return false;
    throw e;
  } finally {
    try { unlinkSync(tmp); } catch { /* o temporário já saiu */ }
  }
}

/** Troca `destino` por `dados` de uma vez (temporário + `renameSync`): quem lê vê o velho ou o novo. */
function substituir(destino        , dados         , modo = 0o600)       {
  const tmp = `${destino}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  const fd = openSync(tmp, 'wx', modo);
  try {
    writeSync(fd, `${JSON.stringify(dados)}\n`);
  } finally {
    closeSync(fd);
  }
  try {
    renameSync(tmp, destino);
  } catch (e) {
    try { unlinkSync(tmp); } catch { /* idem */ }
    throw e;
  }
}

const garantirPasta = (dir        )       => { mkdirSync(dir, { recursive: true, mode: 0o700 }); };

export const arqRegistro = (dir        , apelido        )         => `${dir}/${apelidoOk(apelido)}.json`;
export const arqSettings = (dir        , apelido        )         => `${dir}/${apelidoOk(apelido)}.settings.json`;
const sha12 = (token        )         => createHash('sha256').update(token).digest('hex').slice(0, 12);
export const arqPosse = (dir        , apelido        , token        )         => `${dir}/${apelidoOk(apelido)}.posse.${sha12(token)}.json`;
const arqReserva = (dir        , apelido        , n        )         => `${dir}/${apelidoOk(apelido)}.reserva.${n}.json`;
export const arqAberturas = (dir        )         => `${dir}/aberturas.jsonl`;
export { garantirPasta, substituir };

// ── reserva por gerações ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** As gerações da reserva que existem, em ordem crescente. Pasta ausente = nenhuma. */
export function geracoes(dir        , apelido        )           {
  const re = new RegExp(`^${apelidoOk(apelido)}\\.reserva\\.([1-9][0-9]{0,8})\\.json$`);
  let nomes          ;
  try { nomes = readdirSync(dir); } catch { return []; }
  const ns           = [];
  for (const nome of nomes) {
    const m = re.exec(nome);
    if (m !== null) ns.push(Number(m[1]));
  }
  return ns.sort((a, b) => a - b);
}

export function maiorGeracao(dir        , apelido        )         {
  const g = geracoes(dir, apelido);
  return g.length === 0 ? 0 : (g[g.length - 1]          );
}

const ehTexto = (v         )              => typeof v === 'string' && v !== '';
const ehInt = (v         )              => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const ehObj = (v         )                               => v !== null && typeof v === 'object' && !Array.isArray(v);

function regenteValido(r         )               {
  return ehObj(r) && ehTexto(r.sessao) && ehInt(r.pid) && r.pid > 0 && ehTexto(r.inicio) && ehTexto(r.entrega) && ehTexto(r.repo) && ehTexto(r.conta);
}

/** A forma de uma reserva: `{livre: true}` e nada mais, ou a ocupada completa. Qualquer outra coisa é ilegível. */
export function reservaValida(r         )               {
  if (!ehObj(r)) return false;
  if (Object.hasOwn(r, 'livre')) return r.livre === true && Object.keys(r).length === 1;
  return typeof r.token === 'string' && TOKEN_RE.test(r.token) && ehTexto(r.nome) && ehTexto(r.entrega) && regenteValido(r.regente)
    && ehInt(r.em) && ehInt(r.prazo) && ehInt(r.tentativas) && Array.isArray(r.ids) && r.ids.every((i) => typeof i === 'string' && /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/.test(i))
    && (r.desde === undefined || (ehInt(r.desde) && r.desde <= r.ids.length));
}

/**
 * Os `ids` de tentativas anteriores à vigente: prova nenhuma sobre a vigente (um `failed` da 1ª não diz nada da 2ª).
 * Reserva sem `desde` (formato antigo): na 1ª tentativa todos são da vigente; da 2ª em diante não dá para separar, e nenhum conta como dela.
 */
export function idsAnteriores(r                )           {
  return r.ids.slice(0, r.desde ?? (r.tentativas > 1 ? r.ids.length : 0));
}

export const ocupada = (r                )                      => r !== null && !Object.hasOwn(r, 'livre');

/** A reserva vigente (a de maior geração): `{n, reserva}`, `null` sem nenhuma, `'ilegivel'` se a vigente não passa na forma. */
export function lerReserva(dir        , apelido        )                                                      {
  const n = maiorGeracao(dir, apelido);
  if (n === 0) return null;
  const l = lerArquivo(arqReserva(dir, apelido, n));
  if (!l.ok) return 'ilegivel';
  return reservaValida(l.valor) ? { n, reserva: l.valor } : 'ilegivel';
}

                                                                                                                                     

function tentarMudar(dir        , apelido        , fn                                           )               {
  const vigente = lerReserva(dir, apelido);
  if (vigente === 'ilegivel') return { ok: false, motivo: 'ilegivel' };
  const atual = vigente === null ? null : vigente.reserva;
  const nova = fn(atual);
  if (nova === null) return { ok: true, n: vigente === null ? 0 : vigente.n, reserva: atual, mudou: false };
  const n = (vigente === null ? 0 : vigente.n) + 1;
  if (!criarExclusivo(arqReserva(dir, apelido, n), nova)) return null;
  if (maiorGeracao(dir, apelido) !== n) return null;
  return { ok: true, n, reserva: nova, mudou: true };
}

function podar(dir        , apelido        , vigente        , agora        )       {
  for (const n of geracoes(dir, apelido)) {
    if (vigente - n <= GERACAO_ATRAS) continue;
    const arq = arqReserva(dir, apelido, n);
    try {
      if (agora - statSync(arq).mtimeMs > GERACAO_IDADE_MS) unlinkSync(arq);
    } catch { /* já saiu ou ilegível: fica */ }
  }
}

/**
 * Toda mudança da reserva cria a geração seguinte (`n + 1`) por `criarExclusivo`; a vigente é a de maior `n`. `fn` recebe a vigente e devolve a nova,
 * ou `null` para não mudar; ela confere de novo as condições a cada tentativa. Perdeu a disputa (a geração já existe, ou outra maior apareceu)
 * ⇒ relê e repete, até 5 vezes. `fn` pode lançar: a exceção sobe sem gravar nada.
 */
export function mudarReserva(apelido        , env     , fn                                           , agora               = Date.now)        {
  const dir = dirDeEstado(env);
  garantirPasta(dir);
  for (let i = 0; i < MUDAR_TENTATIVAS; i++) {
    const r = tentarMudar(dir, apelido, fn);
    if (r === null) continue;
    if (r.ok && r.mudou) podar(dir, apelido, r.n, agora());
    return r;
  }
  return { ok: false, motivo: 'disputa' };
}

// ── processo ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** `LC_ALL=C` e `TZ=UTC`: sem isso o texto do início muda com o idioma e o fuso, e a dona seria recusada. */
const envPs = ()                         => ({ PATH: process.env.PATH ?? '/usr/bin:/bin', LC_ALL: 'C', TZ: 'UTC' });
/**
 * Limite de cada `ps`. O hook PreToolUse vence em 5 s e, vencido, NÃO bloqueia a chamada: o `deny` da guarda tem de sair antes. No caminho da guarda
 * é 1 `ps` só (a tabela, que já traz o início de todo processo): 1500 ms. `ps` que estoura vira `ilegivel`/`null`: nega, ou conta como vivo.
 */
const PS_LIMITE_MS = 1500;
const INICIO_RE = /^[A-Z][a-z]{2} [A-Z][a-z]{2} \d{1,2} \d\d:\d\d:\d\d \d{4}$/;
const LINHA_PS_RE = /^\s*(\d+)\s+(\d+)\s+([A-Z][a-z]{2}\s+[A-Z][a-z]{2}\s+\d{1,2}\s+\d\d:\d\d:\d\d\s+\d{4})(?:\s+(.*?))?\s*$/;

                                                                                                           
/** A tabela de processos: pid ⇒ pai, início (`lstart`, com os espaços normalizados) e `comm`. Linha com pid e pai mas o resto torto fica `ilegivel`: esse pid nunca é dado como morto. */
                                                                                                    

/**
 * UM `ps -A -o pid=,ppid=,lstart=,comm=` (com `LC_ALL=C` e `TZ=UTC`) dá a tabela inteira: quem precisa do início de N processos recebe a tabela pronta e não roda mais `ps`.
 * `ps` que estoura, sai com erro, devolve linha que não se lê inteira ou não traz o próprio processo (saída cortada) ⇒ `null` (ilegível): da tabela nula ninguém é dado como morto.
 */
export function tabelaDeProcessos()                  {
  let saida        ;
  try {
    saida = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,lstart=,comm='], { encoding: 'utf8', env: envPs(), timeout: PS_LIMITE_MS, maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return null;
  }
  const tabela           = new Map();
  for (const linha of saida.split('\n')) {
    if (linha.trim() === '') continue;
    const m = LINHA_PS_RE.exec(linha);
    if (m !== null && INICIO_RE.test((m[3]          ).replace(/\s+/g, ' '))) {
      tabela.set(Number(m[1]), { ppid: Number(m[2]), inicio: (m[3]          ).replace(/\s+/g, ' '), comm: m[4] ?? '' });
      continue;
    }
    const p = /^\s*(\d+)\s+(\d+)\s/.exec(linha);
    if (p === null) return null;
    tabela.set(Number(p[1]), { ppid: Number(p[2]), inicio: '', comm: '', ilegivel: true });
  }
  return tabela.has(process.pid) ? tabela : null; // `ps ... | head` com rc 0 dá tabela cortada: sem o próprio processo ela é incompleta, e dela ninguém é dado como morto
}

/**
 * A tabela para quem roda no hook de início (`tomarOuRenovarPosse`, `renovarRegente`), onde o hook tem 30 s: a tabela nula (o `ps` falhou ou estourou os 1,5 s)
 * é lida mais 1 vez, nunca 2. Tabela lida, mesmo sem o pid procurado, não se repete. A guarda (`situacaoDaVaga`) não usa isto: o hook dela vence em 5 s.
 */
export const tabelaDoInicio = ()                  => tabelaDeProcessos() ?? tabelaDeProcessos();

/** Lê o processo na tabela (a de `tabelaDeProcessos()` se não vier uma): `vivo` com o início, `morto` (a tabela foi lida e não o tem) ou `ilegivel`. Quem não consegue ler conta como vivo. */
export function lerProcesso(pid        , tabela                  = tabelaDeProcessos())             {
  if (!Number.isInteger(pid) || pid <= 0 || tabela === null) return { estado: 'ilegivel' };
  const e = tabela.get(pid);
  return e === undefined ? { estado: 'morto' } : e.ilegivel === true ? { estado: 'ilegivel' } : { estado: 'vivo', inicio: e.inicio };
}

/** O início do processo, ou `null` se ele não existe ou não deu para ler. */
export function inicioDoProcesso(pid        , tabela                  = tabelaDeProcessos())                {
  const p = lerProcesso(pid, tabela);
  return p.estado === 'vivo' ? p.inicio : null;
}

/** O processo do registro morreu: a tabela foi lida e não há o `pid`, ou há outro início. Não deu para ler ⇒ vivo. */
export function processoMorto(registro      , tabela                  = tabelaDeProcessos())          {
  const p = lerProcesso(registro.pid, tabela);
  return p.estado === 'morto' || (p.estado === 'vivo' && p.inicio !== registro.inicio);
}

/** Espera o processo morrer até `prazoMs`. Não dá para ler ⇒ `false` na hora (não prova morte). */
export async function esperarMorte(processo      , prazoMs        , passoMs = 100)                   {
  const fim = Date.now() + prazoMs;
  for (;;) {
    const p = lerProcesso(processo.pid);
    if (p.estado === 'ilegivel') return false;
    if (p.estado === 'morto' || p.inicio !== processo.inicio) return true;
    if (Date.now() >= fim) return false;
    await new Promise((r) => setTimeout(r, passoMs));
  }
}

/**
 * O nome de um processo `claude`, com a caixa exata: `claude`, `claude` seguido de espaço ou hífen (`claude-r1`), ou um nome que é só a versão (`2.1.352`).
 * `Claude`, `Claude Helper` (o app) e `iTermServer-3.7.7` não são.
 */
export const nomeDoClaude = (comm        )          => {
  const base = comm.split('/').pop() ?? '';
  return /^claude(?:[ -].*)?$/.test(base) || /^\d+\.\d+\.\d+$/.test(base);
};

/**
 * O processo da sessão: o ancestral MAIS PRÓXIMO cujo `comm` (só o nome do arquivo) é de `claude` (`nomeDoClaude`).
 * `CLAUDE_PID` só vale quando nenhum ancestral tem esse nome, e ainda assim só se for um ancestral: num `claude -p` aberto pelo Bash da dona,
 * a dona também é ancestral, e aceitar a variável herdada faria o filho passar por ela. Sem nenhum, `null`. A tabela vem pronta, ou é lida 1 vez.
 */
export function processoDaSessao(env     , tabela                  = tabelaDeProcessos())              {
  if (tabela === null) return null;
  const cadeia           = [];
  let atual = process.pid;
  for (let i = 0; i < 64 && tabela.has(atual) && !cadeia.includes(atual); i++) {
    cadeia.push(atual);
    atual = (tabela.get(atual)                    ).ppid;
    if (atual <= 1) break;
  }
  let pid                = null;
  for (const p of cadeia) {
    const e = tabela.get(p)                                     ;
    if (e.ilegivel === true) return null; // linha torta antes do 1º `claude`: não se sabe quem é, e subir até o `claude` de cima faria a cópia passar por dona
    if (nomeDoClaude(e.comm)) { pid = p; break; }
  }
  if (pid === null) {
    const v = env.CLAUDE_PID;
    if (typeof v === 'string' && /^[1-9]\d{0,9}$/.test(v) && cadeia.includes(Number(v))) pid = Number(v);
  }
  return pid === null ? null : { pid, inicio: (tabela.get(pid)                      ).inicio }; // pid vem da cadeia (toda ela lida, sem linha torta): está na tabela
}

/** `mesma` (o mesmo processo), `retomada` (mesma conversa, o processo antigo morreu) ou `outra`. A tabela de identidade é a única definição. `tabela` pronta, ou uma função que a lê (só chamada se a morte decide). */
export function identidade(registro                                                 , atual                                                  , tabela                                            )                                 {
  const mesmoProcesso = atual.pid === registro.pid && atual.inicio === registro.inicio;
  if (mesmoProcesso) return 'mesma';
  if (atual.sessao !== registro.sessao) return 'outra';
  // quem grava depois da foto não está nela: a tabela que julga a morte é lida DEPOIS do registro (função), nunca antes
  return processoMorto(registro, typeof tabela === 'function' ? tabela() : tabela) ? 'retomada' : 'outra';
}

// ── posse ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

function posseValida(p         , token        )             {
  return ehObj(p) && p.token === token && typeof p.id === 'string' && /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/.test(p.id)
    && typeof p.sessao === 'string' && /^[A-Za-z0-9._-]{1,128}$/.test(p.sessao) && ehInt(p.pid) && p.pid > 0 && ehTexto(p.inicio);
}

/** A posse do token na pasta: `Posse`, `null` se ainda não há, `'ilegivel'` (link, forma torta, token que não confere). */
export function lerPosseDoToken(dir        , apelido        , token        )                            {
  const l = lerArquivo(arqPosse(dir, apelido, token));
  if (!l.ok) return l.motivo === 'ausente' ? null : 'ilegivel';
  return posseValida(l.valor, token) ? l.valor : 'ilegivel';
}

                                                                

/** Token e apelido do ambiente: `null` sem token (sem vaga); `'ilegivel'` se há token e o resto não presta. */
function doAmbiente(env     )                               {
  const token = sobra(env.GABARITO_VAGA_TOKEN);
  if (token === null) return null;
  const apelido = sobra(env.GABARITO_VAGA);
  if (!TOKEN_RE.test(token) || apelido === null || !APELIDO_RE.test(apelido)) return 'ilegivel';
  try {
    return { dir: dirDeEstado(env), apelido, token };
  } catch {
    return 'ilegivel';
  }
}

/** A posse da vaga da sessão (pelo token do ambiente). */
export function lerPosse(env     )                            {
  const c = doAmbiente(env);
  if (c === null) return null;
  return c === 'ilegivel' ? 'ilegivel' : lerPosseDoToken(c.dir, c.apelido, c.token);
}

/** O token do ambiente é o da reserva vigente? Token de geração antiga, vaga livre ou arquivo ilegível ⇒ não. */
function tokenVigente(c          )          {
  const v = lerReserva(c.dir, c.apelido);
  return v !== null && v !== 'ilegivel' && ocupada(v.reserva) && v.reserva.token === c.token;
}

                                                                                             

/**
 * O que esta sessão é para a vaga. Sem token, `sem_vaga`, sem tocar o disco. Com token: a reserva vigente tem de ser a dele, a posse tem de existir
 * (antes do hook de início, `sem_posse`), e o processo decide: o mesmo processo é `dona`; outro com a mesma conversa e a dona morta é `retomada`
 * (só com `sessao`, que só o hook de início tem); o resto é `copia`. Processo que não se lê, com token, é `ilegivel`.
 */
export function situacaoDaVaga({ env, sessao }                               )           {
  const c = doAmbiente(env);
  if (c === null) return 'sem_vaga';
  if (c === 'ilegivel' || !tokenVigente(c)) return 'ilegivel';
  const posse = lerPosseDoToken(c.dir, c.apelido, c.token);
  if (posse === 'ilegivel') return 'ilegivel';
  if (posse === null) return 'sem_posse';
  const tabela = tabelaDeProcessos();
  const atual = processoDaSessao(env, tabela);
  if (atual === null) return 'ilegivel';
  const id = identidade(posse, { sessao, pid: atual.pid, inicio: atual.inicio }, tabela);
  return id === 'mesma' ? 'dona' : id === 'retomada' ? 'retomada' : 'copia';
}

/** Só `sem_vaga` e `dona` trabalham. */
export function podeTrabalhar(env     )          {
  const s = situacaoDaVaga({ env });
  return s === 'sem_vaga' || s === 'dona';
}

                                                                                           

/**
 * Hook de início: a única função que grava a identidade da dona. `startup` sem posse a cria (exclusiva: quem perde é cópia); posse que já existe
 * é renovada só quando `identidade` diz `mesma` (outra conversa no mesmo processo) ou `retomada` (a dona morreu); `outra` é cópia e não grava.
 */
export function tomarOuRenovarPosse({ env, sessao, origem, pid }                                                           )                 {
  const c = doAmbiente(env);
  if (c === null) return { posse: 'sem_vaga' };
  if (c === 'ilegivel') return { posse: 'recusada', motivo: 'vaga_ilegivel' };
  if (!tokenVigente(c)) return { posse: 'recusada', motivo: 'token_nao_vigente' };
  if (typeof sessao !== 'string' || !/^[A-Za-z0-9._-]{1,128}$/.test(sessao)) return { posse: 'recusada', motivo: 'sessao_ilegivel' };
  const tabela = tabelaDoInicio();
  const inicio = inicioDoProcesso(pid, tabela);
  if (inicio === null) return { posse: 'recusada', motivo: 'processo_ilegivel' };
  const arq = arqPosse(c.dir, c.apelido, c.token);
  const nova        = { token: c.token, id: sessao.slice(0, 8), sessao, pid, inicio };
  if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/.test(nova.id)) return { posse: 'recusada', motivo: 'sessao_ilegivel' };
  let atual = lerPosseDoToken(c.dir, c.apelido, c.token);
  if (atual === 'ilegivel') return { posse: 'recusada', motivo: 'posse_ilegivel' };
  if (atual === null) {
    if (origem !== 'startup') return { posse: 'recusada', motivo: 'sem_posse_no_startup' };
    if (criarExclusivo(arq, nova)) return { posse: 'minha' };
    atual = lerPosseDoToken(c.dir, c.apelido, c.token);
    if (atual === null || atual === 'ilegivel') return { posse: 'recusada', motivo: 'posse_ilegivel' };
  }
  let tabelaDaMorte = undefined                               ;
  const id = identidade(atual, { sessao, pid, inicio }, () => (tabelaDaMorte = tabelaDoInicio()));
  // a tabela que julgaria a morte da dona saiu nula nas 2 leituras: não se sabe se ela morreu, e isso não é cópia
  if (id === 'outra') return { posse: 'recusada', motivo: tabelaDaMorte === null ? 'processo_ilegivel' : 'copia' };
  substituir(arq, { ...nova, id: atual.id });
  const depois = lerPosseDoToken(c.dir, c.apelido, c.token);
  return depois !== null && depois !== 'ilegivel' && depois.pid === pid && depois.inicio === inicio ? { posse: 'minha' } : { posse: 'recusada', motivo: 'copia' };
}

/** Nomes (apelidos) das vagas registradas na pasta. */
export function apelidosRegistrados(dir        )           {
  let nomes          ;
  try { nomes = readdirSync(dir); } catch { return []; }
  const out           = [];
  for (const n of nomes) {
    const m = /^([a-z0-9][a-z0-9-]{0,31})\.json$/.exec(n);
    if (m !== null) out.push(m[1]          );
  }
  return out.sort();
}

/**
 * A regente fez `/clear` ou `--continue`: toda reserva cuja regente é `mesma` ou `retomada` recebe a `sessao`, o `pid` e o início novos.
 * Lê as reservas pela mesma regra (`mudarReserva`), então não apaga os `ids` que o `abrir` grava ao mesmo tempo. Devolve quantas mudou.
 */
export function renovarRegente({ env, sessao, pid }                                           )         {
  const tabela = tabelaDoInicio();
  const inicio = inicioDoProcesso(pid, tabela);
  if (inicio === null || typeof sessao !== 'string' || !/^[A-Za-z0-9._-]{1,128}$/.test(sessao)) return 0;
  let dir        ;
  try { dir = dirDeEstado(env); } catch { return 0; }
  let mudadas = 0;
  for (const apelido of apelidosRegistrados(dir)) {
    const r = mudarReserva(apelido, env, (atual) => {
      if (!ocupada(atual)) return null;
      const rg = atual.regente;
      if (identidade(rg, { sessao, pid, inicio }, tabelaDoInicio) === 'outra') return null;
      if (rg.sessao === sessao && rg.pid === pid && rg.inicio === inicio) return null;
      return { ...atual, regente: { ...rg, sessao, pid, inicio } };
    });
    if (r.ok && r.mudou) mudadas++;
  }
  return mudadas;
}

/** A leitura da reserva e da posse de uma vaga, para `vaga listar`: `livre`, `reservada`, `incerta`, `falhou`, `viva`, `parada`, `orfa` ou `ilegivel`. */
export function estadoDaVaga(apelido        , agentes          , { env, agora = Date.now(), tabela }                                                        )         {
  let dir        ;
  try { dir = dirDeEstado(env); } catch { return 'ilegivel'; }
  const v = lerReserva(dir, apelido);
  if (v === 'ilegivel') return 'ilegivel';
  if (v === null || !ocupada(v.reserva)) return 'livre';
  const r = v.reserva;
  const posse = lerPosseDoToken(dir, apelido, r.token);
  if (posse === 'ilegivel') return 'ilegivel';
  if (posse !== null) {
    const e = agentes.find((a) => a.id === posse.id);
    if (e !== undefined) return typeof e.pid === 'number' ? 'viva' : 'parada';
    return processoMorto(posse, tabela) ? 'orfa' : 'viva';
  }
  const deles = agentes.filter((a) => r.ids.includes(a.id) || a.name === r.nome);
  if (deles.some((a) => typeof a.pid === 'number')) return 'abrindo';
  const atuais = deles.filter((a) => !idsAnteriores(r).includes(a.id)); // o failed da tentativa anterior não prova nada da vigente
  if (atuais.length > 0 && atuais.every((a) => a.state === 'failed')) return 'falhou';
  return agora > r.prazo ? 'incerta' : 'reservada';
}
