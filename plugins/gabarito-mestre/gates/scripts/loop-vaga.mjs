/**
 * Subcomandos `vaga` e `sessao` de `loop.mjs` (GM-31 T4, REQ-SES-1). Sem entrypoint: a ligação ao `loop.mjs` é da T7.
 * As dependências vêm injetadas: `deps = { c, gravar, lerDiarioEstrito, Falha, rodar, agora, env }`, mais, só nos testes,
 * `prazoMorte`, `esperaPosse` e `passo` (ms). `rodar(cmd, args, { cwd, env })` devolve `{ rc, stdout, stderr }` e nunca rejeita. Este módulo não importa `loop.mjs`.
 *
 *   loop.mjs vaga registrar <apelido> --raiz <c> [--recursos a,b] [--mcp <arquivo>]
 *   loop.mjs vaga listar
 *   loop.mjs sessao abrir <apelido> --entrega <ID> --assunto <t>
 *   loop.mjs sessao recuperar|fechar|assumir <apelido>
 *   loop.mjs sessao mostrar <apelido>        (GM-33 T26) abre a aba do `claude attach` na janela da regente (só iTerm) ou imprime o comando; não grava nada
 *
 * A regente é a sessão do AMBIENTE (`CLAUDE_CODE_SESSION_ID`); `--sessao` é recusado (rc 2): com a regente morta, a flag faria `fechar` pular as condições de `assumir`.
 * Token, caminho de clone e conta nunca entram em evento nem em mensagem de erro. A abertura só vale pelo ESTADO em `claude agents --json --all`: rc 0 e `id` impresso não provam nada.
 */
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, closeSync, lstatSync, openSync, readdirSync, readFileSync, realpathSync, unlinkSync, writeSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { lerConta } from '../lib/agentes.mjs';
import { definirPrazoGit, dirDoPlano, worktreesDe } from '../lib/base-entrega.mjs';
import { dirConfigClaude, ehConfigPadrao } from '../lib/config-claude.mjs';
import { comandoAttach, mostrarSessao } from '../lib/terminal.mjs';
import { dirEntrega, recusaCanario } from '../dist/diario.js';
import { APELIDO_RE } from '../dist/formas.js';
import { tasksEmVoo } from '../dist/pouso.js';
import {
  ABERTURAS_POR_HORA, TENTATIVAS_MAX, apelidosRegistrados, arqAberturas, arqPosse, arqRegistro, arqSettings, criarExclusivo, dirDeEstado, esperarMorte, estadoDaVaga,
  garantirPasta, idsAnteriores, identidade, inicioDoProcesso, lerArquivo, lerPosseDoToken, lerReserva, mudarReserva, ocupada, podeTrabalhar, processoDaSessao, processoMorto, semVaga, tabelaDeProcessos,
} from '../dist/vaga.js';

const ENTREGA_RE = /^[A-Z]+-\d+$/;
const SESSAO_RE = /^[A-Za-z0-9._-]{1,128}$/;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;
const RECURSO_RE = /^[A-Za-z0-9._:-]{1,64}$/;
const NOME_MAX = 40;
const ESPERA_POSSE_MS = 60000;
const PRAZO_MORTE_MS = 5000;
const PASSO_MS = 250;
const HORA_MS = 3600 * 1000;
const AVISO_CONECTORES = 'a sessão desta vaga abre sem os conectores da conta, só com os que a vaga declara em --mcp; claude-in-chrome e easel continuam';

const instrucao = (entrega) => `Rode o loop da entrega ${entrega} com a skill gabarito-loop: consulte loop.mjs proxima e siga a ação. Plano: .harness/entregas/${entrega}/plano.json.`;

const uso = (Falha, msg) => new Falha('uso', msg, {}, 2);

/** Recusa `--sessao` em `vaga` e `sessao` (rc 2). */
function semFlagSessao(Falha, flags) {
  if (Object.hasOwn(flags, 'sessao')) throw uso(Falha, '`vaga` e `sessao` não aceitam --sessao: a regente é a sessão do ambiente');
}

/** O CLI nega todo comando que grava estado a quem não é a dona da vaga (cópia, sessão ainda sem posse, token que não vale): lança a `Falha` de quem chama. */
export function exigirPosse(env, Falha) {
  if (!podeTrabalhar(env)) throw new Falha('sessao_sem_posse', 'esta sessão não é a dona da vaga: ela não grava estado; a regente a para pelo id');
}

/** Sessão de uma vaga nunca abre, fecha nem assume vaga. */
function recusarSeDeVaga(deps) {
  exigirPosse(deps.env, deps.Falha);
  if (typeof deps.env.GABARITO_VAGA_TOKEN === 'string' && deps.env.GABARITO_VAGA_TOKEN !== '') throw new deps.Falha('sessao_de_vaga', 'quem roda dentro de uma vaga não abre, fecha, recupera nem assume vagas');
}

const real = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };

/** A pasta de topo do repositório git de `raiz` (por `realpath`), ou `null` se não é repositório. Sem shell, com o ambiente do git limpo de redirecionamento. */
function topoDoRepo(raiz) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^GIT_/.test(k)) delete env[k];
  try {
    return realpathSync(execFileSync('git', ['-C', raiz, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'ignore'], timeout: 10000 }).trim());
  } catch {
    return null;
  }
}

/** Roda `cmd` sem shell, com teto de tempo; nunca rejeita. `env` chega pronto de quem chama. */
export function rodarProcesso(cmd, args, { cwd, env, timeoutMs = 30000 } = {}) {
  return new Promise((ok) => {
    let stdout = '';
    let stderr = '';
    let feito = false;
    const fim = (rc) => { if (!feito) { feito = true; clearTimeout(t); ok({ rc, stdout, stderr }); } };
    let p;
    try {
      p = spawn(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      ok({ rc: -1, stdout: '', stderr: String(e.message) });
      return;
    }
    const t = setTimeout(() => { try { p.kill('SIGKILL'); } catch { /* já saiu */ } fim(-1); }, timeoutMs);
    p.stdout.on('data', (d) => { if (stdout.length < 1 << 20) stdout += d; });
    p.stderr.on('data', (d) => { if (stderr.length < 1 << 20) stderr += d; });
    p.on('error', (e) => { stderr += String(e.message); fim(-1); });
    p.on('close', (rc) => fim(rc ?? -1));
  });
}

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

// ── a pasta, o registro e a lista de sessões ─────────────────────────────────────────────────────────────────────────────────────

function pasta(deps) {
  try {
    return dirDeEstado(deps.env);
  } catch {
    throw new deps.Falha('estado_ilegivel', 'a pasta de estado das vagas não tem onde ficar (defina GABARITO_ESTADO_DIR ou HOME)');
  }
}

function apelidoDe(deps, pos) {
  const a = pos[1];
  if (pos.length !== 2 || typeof a !== 'string' || !APELIDO_RE.test(a)) throw uso(deps.Falha, 'apelido da vaga ausente ou fora da forma (a-z, 0-9 e -, até 32, sem começar por -)');
  return a;
}

function lerRegistro(deps, dir, apelido) {
  const l = lerArquivo(arqRegistro(dir, apelido));
  if (!l.ok) throw new deps.Falha(l.motivo === 'ausente' ? 'vaga_inexistente' : 'vaga_ilegivel', l.motivo === 'ausente' ? `a vaga ${apelido} não está registrada` : `o registro da vaga ${apelido} está ilegível`);
  const r = l.valor;
  const ok = r !== null && typeof r === 'object' && r.apelido === apelido && typeof r.raiz === 'string' && r.raiz.startsWith('/') && typeof r.conta === 'string' && r.conta.startsWith('/')
    && Array.isArray(r.recursos) && (r.mcp === null || (typeof r.mcp === 'string' && r.mcp.startsWith('/')));
  if (!ok) throw new deps.Falha('vaga_ilegivel', `o registro da vaga ${apelido} está ilegível`);
  return r;
}

/**
 * Uma só consulta por conta: `lerConta` de `lib/agentes.mjs`, a única leitura de `claude agents --json --all`. Viva = tem `pid`. Ilegível lança.
 * Por padrão devolve só as entradas com `id` (quem abre, fecha ou nomeia precisa dele); `{ todas: true }` devolve também as de terminal, sem `id`.
 */
async function listarSessoes(deps, reg, { todas = false } = {}) {
  const env = reg === undefined ? semVaga(deps.env) : envDoFilho(deps, reg);
  const l = await lerConta({ rodar: deps.rodar, conta: reg === undefined ? dirConfigClaude(deps.env).dir : reg.conta, cwd: reg === undefined ? deps.c.raiz : reg.raiz, env });
  if (!l.ok) throw new deps.Falha('agents_ilegivel', l.motivo === 'rc' ? 'não consegui ler a lista de sessões (claude agents): nada foi feito' : 'a lista de sessões (claude agents) veio ilegível: nada foi feito');
  return todas ? l.sessoes : l.sessoes.filter((e) => typeof e.id === 'string');
}

/**
 * As contas que a leitura de sessões consulta: a da sessão e a de cada vaga registrada, sem repetir (pelo caminho real).
 * `{ contas, ilegiveis }`: vaga registrada que não se lê (arquivo torto, sem `conta` ou `raiz` em caminho absoluto) e pasta de estado que não se lista
 * entram em `ilegiveis` (`{ apelido, motivo }`), nunca somem: com `ilegiveis` não vazio a lista de contas NÃO está completa, e quem exige "toda conta conhecida foi lida" recusa.
 * Pasta de estado que não existe é lista vazia de vagas (não há vaga registrada), não ilegível.
 */
export function contasConhecidas(deps) {
  const vistas = new Set();
  const contas = [];
  const ilegiveis = [];
  const poe = (conta, raiz) => {
    const k = real(conta);
    if (vistas.has(k)) return;
    vistas.add(k);
    contas.push({ conta, raiz });
  };
  poe(dirConfigClaude(deps.env).dir, deps.c.raiz);
  let dir;
  try { dir = dirDeEstado(deps.env); } catch { return { contas, ilegiveis: [{ apelido: null, motivo: 'pasta' }] }; }
  try { readdirSync(dir); } catch (e) { return { contas, ilegiveis: e?.code === 'ENOENT' ? [] : [{ apelido: null, motivo: 'pasta' }] }; }
  for (const apelido of apelidosRegistrados(dir)) {
    const l = lerArquivo(arqRegistro(dir, apelido));
    const v = l.ok ? l.valor : null;
    const ok = v !== null && typeof v === 'object' && typeof v.conta === 'string' && v.conta.startsWith('/') && typeof v.raiz === 'string' && v.raiz.startsWith('/');
    if (ok) poe(v.conta, v.raiz);
    else ilegiveis.push({ apelido, motivo: 'registro' });
  }
  return { contas, ilegiveis };
}

/**
 * O ambiente de um `claude` filho: sem as variáveis da vaga e com a conta da regente. `CLAUDE_CONFIG_DIR` só vai quando a regente o tem definido
 * ou a conta da vaga não é a padrão: na conta padrão a variável muda a pasta do `.claude.json` (onde mora a confiança da pasta) e a entrada do Keychain.
 */
function envDoFilho(deps, reg) {
  const env = semVaga(deps.env);
  if (dirConfigClaude(deps.env).certo || !ehConfigPadrao(reg.conta)) return { ...env, CLAUDE_CONFIG_DIR: reg.conta };
  const { CLAUDE_CONFIG_DIR: _c, ...resto } = env;
  return resto;
}

const viva = (a) => typeof a.pid === 'number';
const mesmoCwd = (a, reg) => a.cwd !== '' && real(a.cwd) === real(reg.raiz);
/** As sessões que podem ser desta abertura: as de `ids` e as com o nome e o `cwd` da vaga (a sessão que subiu sem o id ter sido guardado). */
const daAbertura = (reserva, agentes, reg) => agentes.filter((a) => reserva.ids.includes(a.id) || (a.name === reserva.nome && mesmoCwd(a, reg)));
/** As entradas da tentativa vigente: o `failed` da 1ª não prova nada da 2ª. */
const daTentativa = (reserva, deles) => deles.filter((a) => !idsAnteriores(reserva).includes(a.id));
/** A tentativa vigente falhou: há entrada dela e todas estão em `failed`. */
const tentativaFalhou = (reserva, deles) => {
  const atuais = daTentativa(reserva, deles);
  return atuais.length > 0 && atuais.every((a) => a.state === 'failed');
};

// ── vaga registrar | listar ──────────────────────────────────────────────────────────────────────────────────────────────────────

function registrar(deps, apelido, flags) {
  const { Falha, c, env } = deps;
  recusarSeDeVaga(deps);
  if (typeof flags.raiz !== 'string' || flags.raiz === '') throw uso(Falha, 'vaga registrar exige --raiz <caminho do clone>');
  const base = typeof c.cwd === 'string' ? c.cwd : process.cwd();
  const caminho = resolve(base, flags.raiz);
  let st;
  try { st = lstatSync(caminho); } catch { throw new Falha('raiz_inexistente', 'a raiz do clone não existe'); }
  if (st.isSymbolicLink()) throw new Falha('raiz_link', 'a raiz do clone não pode ser um link: aponte o caminho real');
  if (!st.isDirectory()) throw new Falha('raiz_inexistente', 'a raiz do clone não é uma pasta');
  const raiz = realpathSync(caminho);
  if (topoDoRepo(raiz) !== raiz) throw new Falha('raiz_sem_git', 'a raiz do clone não é a pasta de topo de um repositório git');
  const recursos = flags.recursos === undefined ? [] : String(flags.recursos).split(',');
  if (recursos.length > 8 || recursos.some((r) => !RECURSO_RE.test(r)) || new Set(recursos).size !== recursos.length) throw uso(Falha, '--recursos: até 8 nomes sem repetição (letras, dígitos, . _ : -), separados por vírgula');
  let mcp = null;
  if (flags.mcp !== undefined) {
    const arq = resolve(base, String(flags.mcp));
    let ms;
    try { ms = lstatSync(arq); } catch { throw new Falha('mcp_fora_da_raiz', 'o arquivo de MCP não existe'); }
    if (ms.isSymbolicLink() || !ms.isFile()) throw new Falha('mcp_fora_da_raiz', 'o arquivo de MCP tem de ser um arquivo regular da raiz da vaga, não um link');
    const dentro = real(arq);
    if (!dentro.startsWith(raiz + sep)) throw new Falha('mcp_fora_da_raiz', 'o arquivo de MCP tem de estar dentro da raiz da vaga');
    mcp = dentro;
  }
  const dir = pasta(deps);
  garantirPasta(dir);
  for (const outro of apelidosRegistrados(dir)) {
    if (outro === apelido) continue;
    const l = lerArquivo(arqRegistro(dir, outro));
    if (l.ok && l.valor !== null && typeof l.valor === 'object' && typeof l.valor.raiz === 'string' && real(l.valor.raiz) === raiz) {
      throw new Falha('raiz_ja_registrada', `este clone já é a vaga ${outro}: duas vagas no mesmo clone confundem as sessões uma da outra`);
    }
  }
  const registro = { apelido, raiz, conta: dirConfigClaude(env).dir, recursos, mcp, em: deps.agora() };
  if (!criarExclusivo(arqRegistro(dir, apelido), registro)) throw new Falha('vaga_ja_registrada', `a vaga ${apelido} já está registrada`);
  deps.gravar(c, null, 'vaga.registrada', { apelido });
  return { ok: true, apelido, recursos, mcp: mcp !== null, avisos: [AVISO_CONECTORES] };
}

async function listar(deps) {
  const dir = pasta(deps);
  let agentes = null;
  let aviso = null;
  const apelidos = apelidosRegistrados(dir);
  if (apelidos.length > 0) {
    try { agentes = await listarSessoes(deps); } catch (e) { aviso = e?.mensagem ?? e?.message ?? 'lista de sessões ilegível'; }
  }
  const tabela = apelidos.length > 0 ? tabelaDeProcessos() : null; // 1 `ps` para todas as donas
  const vagas = apelidos.map((apelido) => {
    const l = lerArquivo(arqRegistro(dir, apelido));
    const reg = l.ok ? l.valor : null;
    const v = lerReserva(dir, apelido);
    const r = v !== null && v !== 'ilegivel' && ocupada(v.reserva) ? v.reserva : null;
    return {
      apelido, estado: agentes === null ? 'desconhecido' : estadoDaVaga(apelido, agentes, { env: deps.env, agora: deps.agora(), tabela }),
      recursos: Array.isArray(reg?.recursos) ? reg.recursos : [], mcp: typeof reg?.mcp === 'string',
      ...(r === null ? {} : { nome: r.nome, entrega: r.entrega, tentativas: r.tentativas }),
    };
  });
  return { ok: true, vagas, ...(aviso === null ? {} : { aviso }) };
}

// ── sessao abrir ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** `permissions.defaultMode` do projeto, do local e do usuário: `bypassPermissions` ou arquivo ilegível recusa; ausente passa. */
function conferirPermissoes(deps, reg) {
  const arquivos = [`${reg.raiz}/.claude/settings.json`, `${reg.raiz}/.claude/settings.local.json`, `${reg.conta}/settings.json`];
  for (const arq of arquivos) {
    let texto;
    try {
      texto = readFileSync(arq, 'utf8');
    } catch (e) {
      if (e.code === 'ENOENT') continue;
      throw new deps.Falha('config_ilegivel', 'um arquivo de configuração do Claude (settings) não pôde ser lido: a sessão não abre sem conferir o modo de permissão');
    }
    let cfg;
    try { cfg = JSON.parse(texto); } catch { throw new deps.Falha('config_ilegivel', 'um arquivo de configuração do Claude (settings) não é JSON: a sessão não abre sem conferir o modo de permissão'); }
    const modo = cfg !== null && typeof cfg === 'object' ? cfg.permissions?.defaultMode : undefined;
    if (modo === 'bypassPermissions') throw new deps.Falha('abrir_bypass', 'a configuração pede bypassPermissions: o CLI nunca abre sessão ignorando permissões');
  }
}

/** A config de MCP da vaga ainda é um arquivo regular, sem link, dentro da raiz (o registro foi conferido ao gravar; aqui confere de novo antes de pôr o caminho no argv). */
function conferirMcp(deps, reg) {
  if (reg.mcp === null) return;
  let st;
  try { st = lstatSync(reg.mcp); } catch { throw new deps.Falha('mcp_fora_da_raiz', 'o arquivo de MCP da vaga sumiu: recoloque o arquivo no mesmo lugar, dentro da raiz da vaga, e repita'); }
  if (st.isSymbolicLink() || !st.isFile() || !real(reg.mcp).startsWith(real(reg.raiz) + sep)) throw new deps.Falha('mcp_fora_da_raiz', 'o arquivo de MCP da vaga não é mais um arquivo regular dentro da raiz');
}

const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)*/; // com o @ largo (U+FF20) já normalizado; domínio sem ponto (fulano@localhost) também
/** Sequência de 24 ou mais caracteres de token com letra E dígito (palavra comprida só de letras, como o assunto de 34 `x` do teste de limite, não é token). */
const TOKEN_LONGO_RE = /(?=[A-Za-z0-9+/_-]*\d)(?=[A-Za-z0-9+/_-]*[A-Za-z])[A-Za-z0-9+/_-]{24,}/;
const GUARDA_CHUVA_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,39}$/;
const TASK_RE = /^T\d+$/;
const PAPEL_RE = /^[a-z][a-z-]{1,39}$/;

const semAcento = (t) => t.normalize('NFKC').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const palavras = (t) => semAcento(t).split(/[^a-z0-9]+/).filter((p) => p.length >= 3);

/** Nome e e-mail do `git config --global`: as pessoas da config da máquina. Sem git, sem config ou erro: lista vazia. */
function nomesDePessoaDaConfig() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^GIT_/.test(k)) delete env[k];
  const le = (chave) => { try { return execFileSync('git', ['config', '--global', '--get', chave], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 }).trim(); } catch { return ''; } };
  return [le('user.name'), le('user.email').split('@')[0]].filter((x) => x !== '');
}

/**
 * O nome vai ao `--name` do claude, ao evento, ao painel e à aba: nunca leva segredo, e-mail nem nome de pessoa (REQ-SES-3).
 * `pessoas`: nomes (completos) de pessoas da config; cada palavra de 3 letras ou mais deles recusa a palavra igual no nome, sem acento e sem maiúscula.
 */
function recusarDadoSensivel(Falha, nome, pessoas) {
  // o nome vai ao evento `vaga.aberta`: um canário que o diário recusaria só seria visto depois de a sessão abrir
  if (recusaCanario(nome) !== null || TOKEN_LONGO_RE.test(nome)) throw new Falha('segredo_no_assunto', 'o assunto casa o canário de segredo: nada foi aberto');
  const proibidas = new Set(pessoas.flatMap((p) => (typeof p === 'string' ? palavras(p) : [])));
  // nome colado ("GabrielNascimento valida"): palavra de 6 letras ou mais da pessoa dentro do nome sem separadores; as curtas ("ana") só como palavra inteira, para não recusar "análise"
  const colado = semAcento(nome).replace(/[^a-z0-9]/g, '');
  const longas = [...proibidas].filter((p) => p.length >= 6);
  if (EMAIL_RE.test(nome.normalize('NFKC')) || palavras(nome).some((p) => proibidas.has(p)) || longas.some((p) => colado.includes(p))) throw new Falha('dado_pessoal_no_assunto', 'o nome leva e-mail ou nome de pessoa: nada foi aberto; use só o assunto da entrega');
}

function conferirTamanho(Falha, nome, quem) {
  if ([...nome].length > NOME_MAX) throw new Falha('nome_longo', `o nome "${quem}" passa de ${NOME_MAX} caracteres: encurte`);
  return nome;
}

/** Sessão da vaga: `<entrega> <assunto curto>` (REQ-SES-3). */
export function nomeDaSessao(Falha, entrega, assunto, pessoas = []) {
  if (typeof entrega !== 'string' || !ENTREGA_RE.test(entrega)) throw uso(Falha, 'sessao abrir exige --entrega <ID> (ex.: PBI-7)');
  if (typeof assunto !== 'string' || assunto.trim() === '' || assunto !== assunto.trim() || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(assunto)) throw uso(Falha, 'sessao abrir exige --assunto <texto> de uma linha, sem controle');
  const nome = `${entrega} ${assunto}`;
  conferirTamanho(Falha, nome, '<entrega> <assunto>');
  recusarDadoSensivel(Falha, nome, pessoas);
  return nome;
}

/** Regente: `<guarda-chuva> orquestrador`. */
export function nomeDaRegente(Falha, guardaChuva, pessoas = []) {
  if (typeof guardaChuva !== 'string' || !GUARDA_CHUVA_RE.test(guardaChuva)) throw uso(Falha, 'o guarda-chuva do nome da regente tem letras, dígitos e - (até 40)');
  const nome = `${guardaChuva} orquestrador`;
  conferirTamanho(Falha, nome, '<guarda-chuva> orquestrador');
  recusarDadoSensivel(Falha, nome, pessoas);
  return nome;
}

/** Subagent: `<entrega> <task> <papel>`, com ` r<n>` da 2ª rodada em diante (a 1ª não leva sufixo). */
export function nomeDoSubagent(Falha, entrega, task, papel, rodada = 1, pessoas = []) {
  if (typeof entrega !== 'string' || !ENTREGA_RE.test(entrega)) throw uso(Falha, 'o nome do subagent exige a entrega no formato GM-33');
  if (typeof task !== 'string' || !TASK_RE.test(task)) throw uso(Falha, 'o nome do subagent exige a task no formato T26');
  if (typeof papel !== 'string' || !PAPEL_RE.test(papel)) throw uso(Falha, 'o nome do subagent exige o papel em minúsculas (ex.: implementador)');
  if (!Number.isInteger(rodada) || rodada < 1) throw uso(Falha, 'a rodada do nome do subagent é um inteiro a partir de 1');
  const nome = `${entrega} ${task} ${papel}${rodada >= 2 ? ` r${rodada}` : ''}`;
  conferirTamanho(Falha, nome, '<entrega> <task> <papel>');
  recusarDadoSensivel(Falha, nome, pessoas);
  return nome;
}

/**
 * As aberturas da última hora, em ordem de arquivo. Linha `{em}` é uma abertura (formato antigo); `{em, id}` é uma reservada por este módulo;
 * `{desfaz: id}` é a que desistiu e não conta. Arquivo torto recusa (nunca vira 0).
 */
function aberturasNaHora(deps, dir) {
  let texto;
  try { texto = readFileSync(arqAberturas(dir), 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw new deps.Falha('aberturas_ilegivel', 'o registro de aberturas da máquina está ilegível: nada foi aberto');
  }
  const agora = deps.agora();
  const linhas = [];
  const desfeitas = new Set();
  for (const linha of texto.split('\n')) {
    if (linha === '') continue;
    let o;
    try { o = JSON.parse(linha); } catch { o = null; }
    if (o !== null && typeof o === 'object' && typeof o.desfaz === 'string') { desfeitas.add(o.desfaz); continue; }
    if (o === null || typeof o !== 'object' || !Number.isFinite(o.em) || (o.id !== undefined && typeof o.id !== 'string')) throw new deps.Falha('aberturas_ilegivel', 'o registro de aberturas da máquina está ilegível: nada foi aberto');
    linhas.push(o);
  }
  return linhas.filter((o) => !(o.id !== undefined && desfeitas.has(o.id)) && agora - o.em < HORA_MS);
}

/**
 * Reserva uma das 6 aberturas da hora sem exclusão entre processos: acrescenta a própria linha (a escrita em `O_APPEND` é atômica), relê e confere se
 * ficou entre as 6 primeiras do arquivo. Passou do teto ⇒ acrescenta `{desfaz}` e devolve `false`. A linha de quem morreu no meio fica e vale só pela hora.
 */
function reservarAbertura(deps, dir) {
  const id = randomBytes(8).toString('hex');
  appendFileSync(arqAberturas(dir), `${JSON.stringify({ em: deps.agora(), id })}\n`, { mode: 0o600 });
  let dentro = false;
  try {
    const pos = aberturasNaHora(deps, dir).findIndex((o) => o.id === id);
    dentro = pos >= 0 && pos < ABERTURAS_POR_HORA;
  } finally {
    if (!dentro) { try { appendFileSync(arqAberturas(dir), `${JSON.stringify({ desfaz: id })}\n`, { mode: 0o600 }); } catch { /* a linha fica contada: erra para o lado seguro */ } }
  }
  return dentro;
}

/** Acrescenta `novos` aos `ids` da reserva do token, sem apagar nada que outra mudança tenha gravado. Só roda DEPOIS do `--bg`: a reserva ilegível aqui deixa a sessão aberta e a vaga ocupada (`reserva_ilegivel`, com rastro). */
function guardarIds(deps, apelido, token, novos) {
  const r = mudarReserva(apelido, deps.env, (atual) => {
    if (!ocupada(atual) || atual.token !== token) return null;
    const faltam = novos.filter((i) => !atual.ids.includes(i));
    return faltam.length === 0 ? null : { ...atual, ids: [...atual.ids, ...faltam] };
  }, deps.agora);
  if (!r.ok) throw new deps.Falha('reserva_ilegivel', `a sessão abriu, mas a reserva da vaga ${apelido} ficou ilegível ou em disputa: confira com vaga listar antes de repetir`);
}

/**
 * Desfaz a reserva desta abertura se o token ainda é o dela (nunca apaga reserva de outro): na 1ª tentativa a vaga fica livre; na 2ª volta a reserva
 * anterior, com a contagem e os `ids` (a recusa não gasta a tentativa que já falhou). A regente é a VIGENTE: um `renovarRegente` (o `/clear` da regente)
 * no meio do `abrir` não se desfaz com a devolução.
 */
function soltarSeMinha(deps, apelido, token, anterior = null) {
  const r = mudarReserva(apelido, deps.env, (atual) => (ocupada(atual) && atual.token === token ? (anterior === null ? { livre: true } : { ...anterior, regente: atual.regente }) : null), deps.agora);
  if (r.ok && r.mudou) { try { unlinkSync(arqSettings(pasta(deps), apelido)); } catch { /* já saiu */ } }
}

function escreverSettings(deps, dir, apelido, token) {
  const arq = arqSettings(dir, apelido);
  try { unlinkSync(arq); } catch { /* primeira abertura */ }
  const conteudo = JSON.stringify({ env: { GABARITO_VAGA: apelido, GABARITO_VAGA_TOKEN: token }, worktree: { bgIsolation: 'none' } });
  const fd = openSync(arq, 'wx', 0o400);
  try { writeSync(fd, `${conteudo}\n`); } finally { closeSync(fd); }
  return arq;
}

async function abrir(deps, apelido, flags) {
  const { Falha, c, env } = deps;
  recusarSeDeVaga(deps);
  const nome = nomeDaSessao(Falha, flags.entrega, flags.assunto, deps.nomesDePessoa ?? nomesDePessoaDaConfig());
  const entrega = flags.entrega;
  const dir = pasta(deps);
  const reg = lerRegistro(deps, dir, apelido);
  const conta = dirConfigClaude(env).dir;
  if (real(conta) !== real(reg.conta)) throw new Falha('vaga_outra_conta', 'a vaga é de outra conta do Claude: nesta versão a vaga é sempre da conta da regente');
  conferirPermissoes(deps, reg);
  conferirMcp(deps, reg);
  const todasAsSessoes = await listarSessoes(deps, reg, { todas: true });
  const agentes = todasAsSessoes.filter((a) => typeof a.id === 'string'); // abrir, nome e cópias pedem `id`; só o processo da regente enxerga a sessão de terminal
  const sessaoRegente = env.CLAUDE_CODE_SESSION_ID;
  if (typeof sessaoRegente !== 'string' || !SESSAO_RE.test(sessaoRegente)) throw new Falha('sessao_ausente', 'a regente é a sessão do ambiente (CLAUDE_CODE_SESSION_ID) e ela não está definida');
  const tabela = tabelaDeProcessos();
  let proc = processoDaSessao(env, tabela);
  if (proc === null) {
    const dela = todasAsSessoes.find((a) => a.sessionId === sessaoRegente && viva(a));
    const inicio = dela === undefined ? null : inicioDoProcesso(dela.pid, tabela);
    proc = dela !== undefined && inicio !== null ? { pid: dela.pid, inicio } : null;
  }
  if (proc === null) throw new Falha('regente_sem_processo', 'não achei o processo da regente (nem pelo ambiente, nem em claude agents): a vaga não abre sem saber quem é a dona dela');
  const regente = { sessao: sessaoRegente, pid: proc.pid, inicio: proc.inicio, entrega: c.entrega, repo: real(c.raiz), conta: reg.conta };
  const vigente = lerReserva(dir, apelido);
  if (vigente === 'ilegivel') throw new Falha('vaga_ilegivel', `a reserva da vaga ${apelido} está ilegível: confira com vaga listar`);
  // vaga ocupada decide antes do nome: a sessão que a reserva vigente abre aparece na lista antes de a reserva ter o `id` dela (só entra depois do `--bg`)
  const nomeDeFora = (ids) => agentes.some((a) => a.name === nome && !ids.includes(a.id));
  const recusarNome = () => new Falha('nome_em_uso', 'já existe sessão com esse nome (viva ou parada): escolha outro assunto');
  if ((vigente === null || !ocupada(vigente.reserva)) && nomeDeFora([])) throw recusarNome();
  if (aberturasNaHora(deps, dir).length >= ABERTURAS_POR_HORA) throw new Falha('teto_de_aberturas', `${ABERTURAS_POR_HORA} aberturas na última hora nesta máquina: o teto vale; ponha o item na fila`);

  const token = randomBytes(24).toString('hex');
  const agora = deps.agora();
  const espera = deps.esperaPosse ?? ESPERA_POSSE_MS;
  let tentativa = 1;
  let anterior = null;
  const r = mudarReserva(apelido, env, (atual) => {
    tentativa = 1;
    anterior = null;
    const nova = { token, nome, entrega, regente, em: agora, prazo: agora + espera, tentativas: 1, ids: [], desde: 0 };
    if (!ocupada(atual)) {
      if (nomeDeFora([])) throw recusarNome();
      return nova;
    }
    const posse = lerPosseDoToken(dir, apelido, atual.token);
    if (posse === 'ilegivel') throw new Falha('vaga_ilegivel', `a posse da vaga ${apelido} está ilegível: confira com vaga listar`);
    const vencida = deps.agora() > atual.prazo;
    if (posse !== null) throw new Falha(vencida ? 'ja_aberta' : 'vaga_ocupada', `a vaga ${apelido} já tem a sessão "${atual.nome}"`);
    const deles = daAbertura(atual, agentes, reg);
    if (deles.some(viva)) throw new Falha('vaga_ocupada', `a vaga ${apelido} está com a sessão "${atual.nome}"`);
    if (!vencida && !tentativaFalhou(atual, deles)) throw new Falha('vaga_ocupada', `a vaga ${apelido} está abrindo a sessão "${atual.nome}"`);
    if (identidade(atual.regente, { sessao: sessaoRegente, pid: proc.pid, inicio: proc.inicio }) === 'outra') throw new Falha('so_a_regente', `a vaga ${apelido} é de outra regente: quem a abriu é quem a repete`);
    if (atual.tentativas >= TENTATIVAS_MAX) throw new Falha('teto_de_tentativas', `a vaga ${apelido} já gastou as ${TENTATIVAS_MAX} tentativas: solte com sessao recuperar ou sessao fechar`);
    if (nomeDeFora(atual.ids)) {
      // a sessão da própria vaga (nome e cwd dela) que ainda não está nos `ids` da reserva não é "de fora": a abertura anterior ainda a confere (backlog 391)
      const fora = agentes.filter((a) => a.name === nome && !atual.ids.includes(a.id));
      if (fora.every((a) => a.name === atual.nome && mesmoCwd(a, reg))) throw new Falha('vaga_ocupada', `a vaga ${apelido} tem a sessão "${atual.nome}", que a abertura anterior ainda não guardou: espere ou use sessao recuperar`);
      throw recusarNome();
    }
    tentativa = atual.tentativas + 1;
    anterior = atual;
    return { ...nova, regente: atual.regente, tentativas: tentativa, ids: atual.ids, desde: atual.ids.length };
  }, deps.agora);
  if (!r.ok) throw new Falha('vaga_ilegivel', `a reserva da vaga ${apelido} está ilegível ou em disputa: confira com vaga listar`);
  const reserva = r.reserva;
  const idsPrevios = new Set(reserva.ids);

  try {
    escreverSettings(deps, dir, apelido, token);
  } catch {
    soltarSeMinha(deps, apelido, token, anterior);
    throw new Falha('settings_nao_gravado', 'não consegui gravar o arquivo de settings da vaga: a reserva foi desfeita');
  }
  const argv = ['--bg', '--name', nome, '--strict-mcp-config', ...(reg.mcp === null ? [] : ['--mcp-config', reg.mcp]), '--settings', arqSettings(dir, apelido), instrucao(entrega)];
  let cabe;
  try {
    cabe = reservarAbertura(deps, dir);
  } catch {
    soltarSeMinha(deps, apelido, token, anterior);
    throw new Falha('aberturas_ilegivel', 'não consegui gravar o registro de aberturas da máquina: nada foi aberto e a reserva foi desfeita');
  }
  if (!cabe) {
    soltarSeMinha(deps, apelido, token, anterior);
    throw new Falha('teto_de_aberturas', `${ABERTURAS_POR_HORA} aberturas na última hora nesta máquina: o teto vale; ponha o item na fila`);
  }
  const aberta = await deps.rodar('claude', argv, { cwd: reg.raiz, env: envDoFilho(deps, reg) });
  if (aberta.rc > 0 && /not trusted/i.test(`${aberta.stdout}\n${aberta.stderr}`)) {
    // só a recusa provada desfaz a reserva: rc de saída, o texto medido ("not trusted") e a lista sem entrada nova com o nome e o cwd; lista ilegível não prova nada
    let abriu = true;
    try { abriu = (await listarSessoes(deps, reg)).some((a) => a.name === nome && mesmoCwd(a, reg) && !idsPrevios.has(a.id)); } catch (e) { if (e.erro !== 'agents_ilegivel') throw e; }
    if (!abriu) {
      soltarSeMinha(deps, apelido, token, anterior);
      throw new Falha('pasta_sem_confianca', 'a pasta da vaga ainda não é confiável para o Claude: abra a pasta uma vez e aceite a confiança; nada foi aberto e a reserva foi desfeita');
    }
  }

  for (;;) {
    const posse = lerPosseDoToken(dir, apelido, token);
    if (posse === 'ilegivel') throw new Falha('posse_ilegivel', `a sessão abriu, mas a posse da vaga ${apelido} está ilegível: confira com vaga listar antes de repetir`);
    // depois do `--bg` a sessão pode já existir: falha da lista não aborta (a vaga ficaria ocupada com "nada foi feito"); tolera até o prazo e termina incerta
    let lista = null;
    try { lista = await listarSessoes(deps, reg); } catch (e) { if (e.erro !== 'agents_ilegivel') throw e; }
    if (lista !== null) {
      const novas = lista.filter((a) => a.name === nome && mesmoCwd(a, reg) && !idsPrevios.has(a.id) && ID_RE.test(a.id));
      if (novas.length > 0) guardarIds(deps, apelido, token, novas.map((a) => a.id));
      if (posse !== null) {
        try { return await confirmar(deps, { apelido, reg, nome, entrega, tentativa, posse, token }); } catch (e) { if (e.erro !== 'agents_ilegivel') throw e; }
      } else {
        for (const entrada of novas) {
          if (entrada.state === 'failed') throw new Falha('abertura_falhou', `a sessão "${nome}" não abriu (state failed): conta como tentativa ${tentativa} de ${TENTATIVAS_MAX}; a vaga aceita a próxima agora`);
        }
      }
    }
    if (deps.agora() >= reserva.prazo) throw new Falha('abertura_incerta', `a sessão "${nome}" não confirmou até o prazo: a vaga fica incerta; confira com vaga listar antes de repetir`);
    await dormir(deps.passo ?? PASSO_MS);
  }
}

/** A posse apareceu: para pelo `id` toda outra sessão viva com o mesmo nome e `cwd` (a dona fica), guarda os `ids` e grava `vaga.aberta`. */
async function confirmar(deps, { apelido, reg, nome, entrega, tentativa, posse, token }) {
  const lista = await listarSessoes(deps, reg);
  const copias = lista.filter((a) => a.name === nome && mesmoCwd(a, reg) && viva(a) && a.id !== posse.id);
  const naoParadas = [];
  for (const copia of copias) {
    if (!ID_RE.test(copia.id)) { naoParadas.push('id'); continue; }
    const s = await deps.rodar('claude', ['stop', copia.id], { cwd: reg.raiz, env: envDoFilho(deps, reg) });
    if (s.rc !== 0) naoParadas.push(copia.id);
  }
  guardarIds(deps, apelido, token, [posse.id, ...copias.map((a) => a.id)]);
  deps.gravar(deps.c, null, 'vaga.aberta', { apelido, entrega, nome, id: posse.id, tentativa });
  return {
    ok: true, apelido, nome, id: posse.id, tentativa, copias_paradas: copias.length - naoParadas.length,
    ...(naoParadas.length === 0 ? {} : { avisos: [`${naoParadas.length} cópia(s) não pararam: elas não trabalham (sem posse), mas pare pelo id`] }),
  };
}

// ── sessao mostrar ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Ver a sessão da vaga (REQ-SES-2). Só lê: `claude agents` e, no iTerm com a janela da regente achada, 1 `osascript`. O estado nunca depende da aba. Sessão de fora do registro
 * (mesma entrega, id que a reserva não conhece) sai marcada `nao_e_minha`, só com o comando: nunca ganha aba nem ordem. A regente em `--bg` é a que tem `id` na lista.
 */
async function mostrar(deps, apelido) {
  const { Falha, env } = deps;
  recusarSeDeVaga(deps);
  const dir = pasta(deps);
  const reg = lerRegistro(deps, dir, apelido);
  const reserva = reservaOcupada(deps, dir, apelido);
  const todas = await listarSessoes(deps, reg, { todas: true });
  const agentes = todas.filter((a) => typeof a.id === 'string');
  const posse = lerPosseDoToken(dir, apelido, reserva.token);
  if (posse === 'ilegivel') throw new Falha('vaga_ilegivel', `a posse da vaga ${apelido} está ilegível: nada foi feito`);
  const deles = posse !== null ? agentes.filter((a) => a.id === posse.id) : daAbertura(reserva, agentes, reg);
  if (deles.length === 0) throw new Falha('sem_sessao', 'a vaga não tem sessão que eu consiga achar pelo id ou pelo nome: se ela morreu, use sessao recuperar');
  if (deles.length > 1) throw new Falha('sessao_ambigua', 'há mais de uma sessão com o nome da vaga e nenhuma posse: pare cada uma pelo id e use sessao recuperar');
  const alvo = deles[0];
  if (!ID_RE.test(alvo.id)) throw new Falha('id_invalido', 'o id da sessão não tem a forma esperada: nada foi aberto');
  const regente = todas.find((a) => a.sessionId === env.CLAUDE_CODE_SESSION_ID);
  const bg = regente !== undefined && typeof regente.id === 'string';
  const conhecidos = new Set([...reserva.ids, alvo.id]);
  const fora = agentes
    .filter((a) => !conhecidos.has(a.id) && ID_RE.test(a.id) && a.name.startsWith(`${reserva.entrega} `))
    .slice(0, 5)
    .map((a) => ({ id: a.id, nome: a.name, nao_e_minha: true, comando: comandoAttach(a.id) }));
  const v = viva(alvo)
    ? await mostrarSessao({ env, bg, id: alvo.id, rodar: deps.rodar, prazoMs: deps.prazoAba })
    : { aba: false, comando: comandoAttach(alvo.id), aviso: 'a sessão está parada: o comando só serve se o claude a retomar' };
  return {
    ok: true, apelido, nome: reserva.nome, id: alvo.id, estado: viva(alvo) ? 'viva' : 'parada', aba: v.aba, comando: v.comando,
    ...(v.aviso === undefined ? {} : { aviso: v.aviso }), ...(fora.length === 0 ? {} : { fora_do_registro: fora }),
  };
}

// ── sessao recuperar | fechar | assumir ──────────────────────────────────────────────────────────────────────────────────────────

function reservaOcupada(deps, dir, apelido) {
  const v = lerReserva(dir, apelido);
  if (v === 'ilegivel') throw new deps.Falha('vaga_ilegivel', `a reserva da vaga ${apelido} está ilegível: nada foi feito`);
  if (v === null || !ocupada(v.reserva)) throw new deps.Falha('vaga_livre', `a vaga ${apelido} já está livre`);
  return v.reserva;
}

function limparArquivos(dir, apelido, token) {
  for (const f of [arqSettings(dir, apelido), arqPosse(dir, apelido, token)]) { try { unlinkSync(f); } catch { /* já saiu */ } }
}

function liberar(deps, dir, apelido, reserva) {
  const r = mudarReserva(apelido, deps.env, (atual) => (ocupada(atual) && atual.token === reserva.token ? { livre: true } : null), deps.agora);
  if (!r.ok || !r.mudou) throw new deps.Falha('vaga_mudou', `a reserva da vaga ${apelido} mudou enquanto eu conferia: nada foi solto; repita`);
  limparArquivos(dir, apelido, reserva.token);
}

async function recuperar(deps, apelido) {
  const { Falha, c } = deps;
  recusarSeDeVaga(deps);
  const dir = pasta(deps);
  const reg = lerRegistro(deps, dir, apelido);
  const reserva = reservaOcupada(deps, dir, apelido);
  const agentes = await listarSessoes(deps, reg);
  const posse = lerPosseDoToken(dir, apelido, reserva.token);
  if (posse === 'ilegivel') throw new Falha('vaga_ilegivel', `a posse da vaga ${apelido} está ilegível: nada foi feito`);
  if (posse !== null) {
    if (agentes.some((a) => a.id === posse.id)) throw new Falha('sessao_listada', 'a sessão da vaga ainda aparece em claude agents --all (viva ou parada): quem a solta é sessao fechar');
    if (!processoMorto(posse)) throw new Falha('processo_vivo', 'o processo da dona não morreu, ou não deu para ler: a vaga segue ocupada');
  } else {
    const deles = daAbertura(reserva, agentes, reg);
    if (deles.some(viva)) throw new Falha('sessao_viva', 'há sessão viva com o id ou o nome da vaga: a vaga segue ocupada');
    if (deps.agora() <= reserva.prazo && !tentativaFalhou(reserva, deles)) throw new Falha('prazo_nao_vencido', 'a abertura ainda está no prazo e nenhuma tentativa falhou: espere o prazo');
  }
  liberar(deps, dir, apelido, reserva);
  deps.gravar(c, null, 'vaga.recuperada', { apelido });
  return { ok: true, apelido };
}

/** Tasks em voo no diário da entrega da vaga (no clone dela). Plano ou diário ilegível recusa: nunca vira lista vazia. */
function tasksDaVaga(deps, reg, entrega) {
  // GM-37 T9 (REQ-PAR-1): o diário é o da raiz PRINCIPAL do clone da vaga (se `reg.raiz` for um checkout secundário, o diário de lá está vazio e a vaga fecharia com task em voo);
  // o plano é o do checkout da entrega (`dirDoPlano`). Sem saber qual é a raiz principal, ou com um dos dois planos ilegível, recusa: nunca vira lista vazia.
  const recusa = (motivo) => new deps.Falha('diario_ilegivel', `o plano ou o diário da entrega da vaga está ilegível: a vaga não fecha sem saber se há task em voo (${motivo})`);
  // 1 s por git (e não os 5 s do padrão): a soma, com o git travado, cabe nos prazos de quem chama; o prazo volta ao padrão
  definirPrazoGit(1000);
  let wt;
  let onde = null;
  try {
    wt = worktreesDe(reg.raiz);
    if (wt.ok) onde = dirDoPlano(wt.principal.caminho, entrega);
  } finally { definirPrazoGit(); }
  if (!wt.ok) throw recusa(wt.motivo);
  const principal = wt.principal.caminho;
  deps.avisoPlano = onde.aviso; // o aviso do checkout sai na resposta do fechar e na recusa por task em voo
  if (onde.motivo === 'plano_ilegivel') throw recusa(onde.aviso);
  const dirE = dirEntrega(principal, entrega);
  // o aviso do checkout vai em TODA recusa de daqui em diante (diário, plano, tasks), não só na de task em voo
  const comAviso = (msg) => `${msg}${onde.aviso == null ? '' : ` (${onde.aviso})`}`;
  let eventos;
  try { eventos = deps.lerDiarioEstrito(dirE); } catch (e) {
    if (e instanceof deps.Falha) throw new deps.Falha(e.erro, comAviso(e.message)); // o diário só recusa com `diario_ilegivel`, sem extra e com o rc padrão
    throw e;
  }
  let plano;
  try {
    plano = JSON.parse(readFileSync(`${onde.dir}/plano.json`, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT' && eventos.length === 0) return [];
    throw new deps.Falha('diario_ilegivel', comAviso('o plano ou o diário da entrega da vaga está ilegível: a vaga não fecha sem saber se há task em voo'));
  }
  const r = tasksEmVoo(plano, eventos);
  if (!r.ok) throw new deps.Falha('diario_ilegivel', comAviso(`o diário da entrega da vaga está ilegível (${r.motivo}): a vaga não fecha sem saber se há task em voo`));
  return r.tasks;
}

async function fechar(deps, apelido) {
  const { Falha, c, env } = deps;
  recusarSeDeVaga(deps);
  const dir = pasta(deps);
  const reg = lerRegistro(deps, dir, apelido);
  const reserva = reservaOcupada(deps, dir, apelido);
  const sessao = env.CLAUDE_CODE_SESSION_ID;
  const proc = processoDaSessao(env);
  if (typeof sessao !== 'string' || !SESSAO_RE.test(sessao) || proc === null) throw new Falha('regente_sem_processo', 'não achei a sessão e o processo de quem pede: a vaga não fecha sem saber quem é');
  const atual = { sessao, pid: proc.pid, inicio: proc.inicio };
  if (identidade(reserva.regente, atual) === 'outra') {
    throw new Falha('so_a_regente', 'só a regente que abriu a vaga a fecha; se ela morreu sem sucessora, a sessão da mesma entrega usa sessao assumir');
  }
  const agentes = await listarSessoes(deps, reg);
  const posse = lerPosseDoToken(dir, apelido, reserva.token);
  if (posse === 'ilegivel') throw new Falha('vaga_ilegivel', `a posse da vaga ${apelido} está ilegível: nada foi feito`);
  const entradas = posse !== null ? agentes.filter((a) => a.id === posse.id) : daAbertura(reserva, agentes, reg);
  if (posse === null && entradas.length === 0) throw new Falha('sem_sessao', 'a vaga não tem sessão que eu consiga achar pelo id ou pelo nome: se ela morreu, use sessao recuperar');
  if (posse === null && reserva.ids.length === 0 && entradas.length > 1) throw new Falha('sessao_ambigua', 'há mais de uma sessão com o nome da vaga e nenhum id guardado: pare cada uma pelo id e use sessao recuperar');
  if (posse === null && deps.agora() <= reserva.prazo && daTentativa(reserva, entradas).length === 0) {
    throw new Falha('prazo_nao_vencido', 'a abertura ainda está no prazo e só há sessão de tentativa anterior: a sessão desta tentativa pode estar subindo; espere o prazo');
  }

  const voo = tasksDaVaga(deps, reg, reserva.entrega);
  if (voo.length > 0) {
    const parada = entradas.length > 0 && entradas.every((a) => !viva(a));
    const dica = parada && entradas[0] !== undefined && ID_RE.test(entradas[0].id) ? `; a sessão está parada: claude attach ${entradas[0].id} para terminar a task` : '';
    throw new Falha('task_em_voo', `a vaga tem task em voo (${voo.join(', ')}): ela não fecha${dica}${deps.avisoPlano == null ? '' : ` (${deps.avisoPlano})`}`);
  }

  const processos = [];
  const tabelaDosProcessos = tabelaDeProcessos();
  if (posse !== null) processos.push({ pid: posse.pid, inicio: posse.inicio });
  for (const e of entradas.filter(viva)) {
    if (posse !== null && e.pid === posse.pid) continue;
    const inicio = inicioDoProcesso(e.pid, tabelaDosProcessos);
    if (inicio === null) throw new Falha('sessao_ainda_viva', 'não deu para ler o processo da sessão: a vaga segue ocupada; repetir o comando é seguro');
    processos.push({ pid: e.pid, inicio });
  }
  for (const e of entradas.filter(viva)) {
    if (!ID_RE.test(e.id)) throw new Falha('id_invalido', 'o id da sessão não tem a forma esperada: nada foi parado');
    await deps.rodar('claude', ['stop', e.id], { cwd: reg.raiz, env: envDoFilho(deps, reg) });
  }
  const prazoMorte = deps.prazoMorte ?? PRAZO_MORTE_MS;
  for (const processo of processos) {
    if (!(await esperarMorte(processo, prazoMorte))) throw new Falha('sessao_ainda_viva', 'a sessão não morreu no prazo (ou não deu para ler o processo): a vaga segue ocupada; repetir o comando é seguro');
  }
  liberar(deps, dir, apelido, reserva);
  const id = posse !== null ? posse.id : (entradas[0]?.id ?? null);
  deps.gravar(c, null, 'vaga.fechada', { apelido, id });
  return { ok: true, apelido, id, ...(deps.avisoPlano == null ? {} : { aviso_plano: deps.avisoPlano }) };
}

/** A regente morreu: o processo dela sumiu (ou é outro) e a sessão dela não aparece com `pid` em `claude agents --all`. Não deu para ler ⇒ viva. */
function regenteMorta(regente, agentes) {
  if (!processoMorto(regente)) return false;
  return !agentes.some((a) => a.sessionId === regente.sessao && viva(a));
}

const mesmaOrigem = (regente, atual) => regente.entrega === atual.entrega && real(regente.repo) === real(atual.repo) && real(regente.conta) === real(atual.conta);

async function assumir(deps, apelido) {
  const { Falha, c, env } = deps;
  recusarSeDeVaga(deps);
  const dir = pasta(deps);
  const reg = lerRegistro(deps, dir, apelido);
  const reserva = reservaOcupada(deps, dir, apelido);
  const sessao = env.CLAUDE_CODE_SESSION_ID;
  const proc = processoDaSessao(env);
  if (typeof sessao !== 'string' || !SESSAO_RE.test(sessao) || proc === null) throw new Falha('regente_sem_processo', 'não achei a sessão e o processo de quem pede: nada foi assumido');
  const atual = { sessao, pid: proc.pid, inicio: proc.inicio, entrega: c.entrega, repo: real(c.raiz), conta: dirConfigClaude(env).dir };
  const agentes = await listarSessoes(deps, reg, { todas: true }); // sessão de terminal (sem `id`) viva também prova a regente viva
  if (!regenteMorta(reserva.regente, agentes)) throw new Falha('regente_viva', 'a regente da vaga não está comprovadamente morta (o processo existe, ou não deu para ler, ou a sessão dela segue viva): nada mudou');
  if (!mesmaOrigem(reserva.regente, atual)) throw new Falha('outra_origem', `a vaga é da entrega ${reserva.regente.entrega}: repita o comando na branch dela, na mesma conta e no mesmo repositório`);
  const nova = { sessao, pid: proc.pid, inicio: proc.inicio, entrega: reserva.regente.entrega, repo: reserva.regente.repo, conta: reserva.regente.conta };
  const r = mudarReserva(apelido, env, (vigente) => {
    if (!ocupada(vigente) || vigente.token !== reserva.token) throw new Falha('vaga_mudou', `a reserva da vaga ${apelido} mudou enquanto eu conferia: nada foi assumido; repita`);
    if (!regenteMorta(vigente.regente, agentes)) throw new Falha('regente_viva', 'outra sessão assumiu a vaga antes: a regente dela está viva');
    return { ...vigente, regente: nova };
  }, deps.agora);
  if (!r.ok || !r.mudou) throw new Falha('vaga_ilegivel', `a reserva da vaga ${apelido} está ilegível ou em disputa: nada foi assumido`);
  deps.gravar(c, null, 'vaga.assumida', { apelido });
  return { ok: true, apelido };
}

// ── entrada ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** `loop.mjs vaga registrar|listar`. */
export async function vaga(deps, pos, flags) {
  semFlagSessao(deps.Falha, flags);
  const sub = pos[0];
  if (sub === 'listar') {
    if (pos.length !== 1 || Object.keys(flags).length > 0) throw uso(deps.Falha, 'vaga listar não leva argumento');
    return await listar(deps);
  }
  if (sub === 'registrar') return registrar(deps, apelidoDe(deps, pos), flags);
  throw uso(deps.Falha, 'vaga espera `registrar <apelido> --raiz <c> [--recursos a,b] [--mcp <arquivo>]` ou `listar`');
}

/** `loop.mjs sessao abrir|recuperar|fechar|assumir`. */
export async function sessao(deps, pos, flags) {
  semFlagSessao(deps.Falha, flags);
  const sub = pos[0];
  if (sub === 'abrir') return await abrir(deps, apelidoDe(deps, pos), flags);
  // `--entrega` e `--assunto` são só do `abrir`: nos outros seriam aceitas e ignoradas (a vaga é da entrega da reserva, não da flag)
  if (sub !== 'abrir' && Object.keys(flags).length > 0) {
    recusarSeDeVaga(deps); // a sessão de vaga é recusada pelo que ela é antes de o uso ser conferido
    throw uso(deps.Falha, `sessao ${typeof sub === 'string' ? sub : ''} não leva flag (--entrega e --assunto são só do abrir)`);
  }
  if (sub === 'mostrar') return await mostrar(deps, apelidoDe(deps, pos));
  if (sub === 'recuperar') return await recuperar(deps, apelidoDe(deps, pos));
  if (sub === 'fechar') return await fechar(deps, apelidoDe(deps, pos));
  if (sub === 'assumir') return await assumir(deps, apelidoDe(deps, pos));
  throw uso(deps.Falha, 'sessao espera `abrir <apelido> --entrega <ID> --assunto <t>`, `mostrar`, `recuperar`, `fechar` ou `assumir <apelido>`');
}
