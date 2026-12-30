/**
 * Mod do gabarito-mestre (E2 Task 9, REQ-POU-1, REQ-POU-2, REQ-OBS-1): pouso automático, trava de despacho acima de X,
 * `/gabarito pausar|retomar` e medição de tokens por subagent. Adaptador fino: a decisão está em `gates/dist/pouso.js`.
 *
 * Decisão (E8): uma só, no núcleo. O mod lê o mundo (percent, vivos, pausa, diário, plano, config), chama `proximaAcao` com
 * sinais reais e executa a resposta; só as pré-condições (`portaDoPouso`: A a E da Sombra T9b) são dele.
 * `Agent` nega para quem não é revisor ⇔ a cláusula (5) de `proximaAcao` dispararia (`negaDespacho`).
 * Passos do pouso, em `$.store['pouso:<pasta da entrega>']` (`$.state` zera no /clear, o store não: M2):
 *   ocioso (sem chave) -> pousando (gravado ANTES do /clear) -> retomando -> ocioso.
 * GM-14 T53 (emendas 52 e 53), invariantes POR SESSÃO. (I1) Uma sessão só despacha Agent com a PRÓPRIA leitura (`usage.context.percent`) abaixo de X; depois de um
 * pouso desta fronteira e ainda em X ou acima, TODO Agent é negado, revisor incluído. Nenhuma outra sessão, pouso, cache ou janela libera ou prende esta. (I2) Cada sessão
 * em X ou acima com 0 vivos pousa A SI MESMA. (I3) As tentativas se contam no diário por fronteira (`sessao.pouso` mais `sessao.pouso.tentativa {n}`, de qualquer
 * sessão, ~60 s entre elas, nunca um push): a 4ª não existe, `loop.parar {sem_pouso}` uma vez. Uma vigia (timer) repete dentro do limite sem depender de turno.
 * Com `dono.mensagem` aberta e 0 vivos o mod pousa mesmo assim; a pendência é herdada pela sessão nova (o diário a guarda), nunca fechada.
 * Diário lido sem tolerância (`lerEstrito`); dado ausente, corrompido ou API lançando nunca vira pouso.
 * Falha em passo do pouso (diário, instantâneo, store, o /clear que lança): `loop.parar {sem_pouso}` + aviso visível + ocioso, sem repetir o /clear.
 * Entrega, trava e medição são resolvidas a cada disparo: nada de pasta guardada entre turnos.
 * Sem mod, loop e kill switch seguem (D1): nada aqui é pré-requisito dos hooks clássicos.
 */
import { proximaAcao, TIPOS_DE_TASK } from '../gates/dist/loop.js';
import { pendenciasAprendizado } from '../gates/dist/pendencias.js';
import * as nucleo from '../gates/dist/loop.js'; // `nucleo.linhasDeProgresso`: a contagem única do Stop e do mod, com a fila (GM-31 T3; lida só em marcarPousoPendente)
import {
  analisarFronteira, codigoPonte, contextoDaDecisao, dadosMedicao, ehMensagemDoDono, ehRevisor, jaParou, lerX, marcaDeProgresso, negaDespacho, pendenciasQueBarram, portaDoPouso, PROMPT_RECUPERACAO, PROMPT_RETOMADA,
  pedidoDeClear, podeLimparSemLoop, PREFIXO_RELOGIO, pousoDaFronteira, tasksDoNegado, tasksEmVoo, textoPendencia, textoPendenciaNaoVerificada, textoRetomada, tokensDe, vivosDe, vivosParaPouso, lembrarRunning,
} from '../gates/dist/pouso.js';
import { ESPERA_ENTRE_TENTATIVAS_MS, leiturasDepoisDoClear, limpezaConfirmada, MAX_TENTATIVAS, tentativasDoPouso, ultimoPousoEhDoCli } from '../gates/dist/pouso-pendente.js'; // GM-14 T53: a ÚNICA definição da contagem de tentativas
import { reciboInvalido, RECIBO_TETO } from '../gates/dist/formas.js'; // GM-33 T24 (REQ-CTX-1): a forma do recibo da 2.8.1 (`reciboInvalido`), válida sem esperar a T23
import { CONTEXTO_PADRAO, limiteDoContexto, lerContextoDeOrigin } from '../gates/dist/limite-contexto.js'; // GM-26 T7: a regra do limite em tokens e a config `contexto` (a mesma do CLI, do Stop e do painel)
import { comandoPainel, iniciarPainel, lerBaseDaSessao, marcarAguardando, publicarBase, publicarLeitura, registrarPainel, turnoDoPainel, USO_GABARITO } from './painel.mjs'; // E4 T10: Pane, faixa, atualização e aviso do PAROU (nada do pouso depende dele)
import { chaveDaMarca, estadoDaMarca, lerProcesso, marcaNova, marcasVelhas, PREFIXO_MARCA, proximoPasso, versaoMaior } from '../gates/dist/recarga.js'; // GM-36 T3 (REQ-MIU-1, #165): a decisão do reload, pura e testada em gates
import { comandoChat, registrarChat } from './chat.mjs'; // GM-14 T5: linha de ferramenta em linguagem natural (`ToolGroup`) e `/gabarito chat cru|natural`

const ID_RE = /^[A-Za-z0-9._-]{1,128}$/;

// Variáveis do módulo recomeçam num reload; o que precisa sobreviver está no store.
let interativo = true;
let ocupado = false; // um turn.complete decide por vez; fica preso até o pouso terminar
let desistiu = false; // um pouso falhou: só tenta de novo depois que o percent cair abaixo de X
let xAvisado = null;
let diarioAvisado = null; // motivo do último aviso de diário ilegível (não repete a cada turno)
let negados = 0; // Agent de despacho negado neste turno: o `iniciar` dele ficou no diário sem agente
let negadoAte = null; // hora (relógio de parede, como o diário) da última negação; null ⇒ sem ordenar por ela
let espera = null; // { dir, marca, n }: turnos seguidos sem evento novo com o núcleo respondendo `nao_conseguiu`
let terminados = 0; // `turn.complete` de subagent: cada um traz um hand-back (`prompt.submit` peer) a caminho
let recebidos = 0; // `prompt.submit` com `origin.kind === 'peer'`; `terminados > recebidos` ⇒ hand-back ainda a caminho
const TURNOS_ESPERA = 3; // alinhado a REQ-LOOP-5: o hand-back pode ainda não ter chegado

const chaveDe = (dir) => `pouso:${dir}`;

// GM-32 T41 (REQ-POU-1, MA-6): a hora (a do diário) em que cada agente foi visto `running` na última leitura do `$.agent.list`; a regra do pouso (`vivosParaPouso`) a lê junto do hand-back. Memória do módulo:
// os ids de agente são únicos e nada daqui é gravado; num reload ela recomeça vazia, e o hand-back vale (sem `running` visto, qualquer hand-back do id basta).
const runningVisto = new Map();

// ─────────────────────────────────────────────────────────────── GM-26 T7 (REQ-TOK-1, REQ-POU-1): a conversa, a base e o limite em tokens
// Estado da CONVERSA desta sessão (memória do módulo; recomeça num reload, que vale como retomada). Chaveado pelo id da sessão: outra sessão do repositório nunca o herda.
//  - `aguardando`: 1o turno depois do /clear (ou início sem conversa anterior): a leitura é parcial ("medindo", F42), nunca limpa nem zero;
//  - `viuProxima`: o orquestrador rodou `loop.mjs proxima` neste turno: só então o fim do turno é uma base;
//  - `tasksAntes`: quantos eventos de task o diário tinha quando a conversa chamou `proxima` (a base alta só vale sem evento de task depois disso);
//  - `base`: tokens da base medida (ou lida de `base.<sessao>.json` numa retomada); `baseLida`: o arquivo já foi consultado;
//  - `limpouAgora`: o próprio mod acabou de rodar o /clear (o id novo é de uma conversa limpa).
const conversa = { id: null, aguardando: false, viuProxima: false, tasksAntes: null, base: null, baseLida: false, limpouAgora: false };
const avisadosDoContexto = new Set(); // aviso de contexto (sem tokens, base alta, config) já dado: 1 vez por texto; recomeça em cada `session.start` (como todo estado do módulo num reload)

function novaConversa(id, limpa) {
  conversa.id = id;
  conversa.aguardando = limpa;
  conversa.viuProxima = false;
  conversa.tasksAntes = null;
  conversa.base = null;
  conversa.baseLida = limpa; // conversa limpa não tem base de antes: o arquivo que existir é de outra conversa
  conversa.limpouAgora = false;
  marcarAguardando(id, limpa);
}

const SOMBRA_TIPO_RE = /(^|:)gabarito-sombra$/i; // o mesmo `subagent_type` que a guarda reconhece (guarda.ts)
const ehSombra = (tipo) => typeof tipo === 'string' && SOMBRA_TIPO_RE.test(tipo);
const ehProxima = (comando) => typeof comando === 'string' && /loop\.mjs["']?\s+proxima(?=[\s;|&)]|$)/.test(comando); // o subcomando (com espaço, `;`, `|`, `&` ou `)` depois), não a palavra num texto (`decidido --texto "a proxima fase"`)
const numeroOuNulo = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const contaTasks = (eventos) => (Array.isArray(eventos) ? eventos.filter((e) => TIPOS_DE_TASK.includes(e?.tipo)).length : 0);

// ─────────────────────────────────────────────────────────────── GM-15 T17 (REQ-POU-4): o sinal do loop automático
// Medido na T0b (S4 ii, `.superpowers/sdd/2026-11-15-2-1-1/t0b-relatorio.md`): o `/loop` real arma um item em `Stop.session_crons`
// (`recurring:true` = intervalo, `recurring:false` = wakeup dinâmico). Nada armado ⇒ lista vazia. A sentinela `<<autonomous-loop-dynamic>>`
// NUNCA aparece ali: não se casa o prompt. Campo ausente ou fora da forma ⇒ "não conferível", nunca "ausente" nem "armado".
// Forma publicada (a T18 e a T19 leem): `.harness/contexto/loop-dinamico.<session_id do hook>.json` = `{estado: 'armado'|'ausente'|'nao_conferivel', intervalo, dinamico, sessao, em}`.
// Fica em `.harness/contexto/` (já ignorado em .gitignore e emendado por scripts/instalar.sh): estado de sessão nunca entra em commit. O frescor de `em` é do consumidor (T18/T19): o leitor só confere forma e sessão.
// Um arquivo POR SESSÃO (aprendizado D: estado de hook do mod é chaveado pelo session_id do hook): sessões no checkout e nas worktrees partilham a raiz
// principal e não se sobrescrevem. O leitor é `interpretarSinalLoop(texto, sessao)`: só aceita o arquivo da sessão pedida; o resto é `nao_conferivel`.
// Id fora de `[A-Za-z0-9-]{1,128}` (path traversal) ⇒ não grava e não lê. Arquivos de sessões antigas se acumulam: limpeza fica para quem for dono (não é trivial sem apagar).
const ID_SESSAO = /^[A-Za-z0-9-]{1,128}$/;
/** Nome do arquivo do sinal da sessão (relativo a `.harness/`), ou `null` se o id não serve de chave. Pura. */
export const arquivoSinalLoop = (sessao) => (typeof sessao === 'string' && ID_SESSAO.test(sessao) ? `contexto/loop-dinamico.${sessao}.json` : null);

/** Texto do arquivo da sessão `sessao` ⇒ sinal. Ausente (`null`/`undefined`), corrompido, fora da forma ou de OUTRA sessão ⇒ `nao_conferivel`; nunca "armado" por engano. Pura. */
export function interpretarSinalLoop(texto, sessao) {
  const nc = { estado: 'nao_conferivel', intervalo: 0, dinamico: 0, sessao: null, em: null };
  if (arquivoSinalLoop(sessao) === null || typeof texto !== 'string') return nc;
  let o;
  try { o = JSON.parse(texto); } catch { return nc; }
  if (o === null || typeof o !== 'object' || Array.isArray(o) || o.sessao !== sessao) return nc;
  if (!['armado', 'ausente', 'nao_conferivel'].includes(o.estado) || !Number.isSafeInteger(o.intervalo) || !Number.isSafeInteger(o.dinamico) || typeof o.em !== 'string') return nc;
  return { estado: o.estado, intervalo: o.intervalo, dinamico: o.dinamico, sessao: o.sessao, em: o.em, ...(typeof o.origem === 'string' ? { origem: o.origem } : {}) }; // a origem só existe no sinal que o relógio gravou (GM-35 T6)
}

/** `session_crons` do Stop ⇒ `{estado, intervalo, dinamico}`. Pura. */
export function sinalDoLoop(e) {
  const l = e?.session_crons;
  if (!Array.isArray(l)) return { estado: 'nao_conferivel', intervalo: 0, dinamico: 0 };
  if (l.length === 0) return { estado: 'ausente', intervalo: 0, dinamico: 0 };
  if (!l.every((c) => c !== null && typeof c === 'object' && !Array.isArray(c) && typeof c.recurring === 'boolean')) return { estado: 'nao_conferivel', intervalo: 0, dinamico: 0 };
  const intervalo = l.filter((c) => c.recurring === true).length;
  return { estado: 'armado', intervalo, dinamico: l.length - intervalo };
}

const ORIGEM_RELOGIO = 'relogio'; // o sinal gravado pelo relógio leva esta origem (GM-35 T6); o disco não diz quem armou sem ela: um /loop com intervalo grava o mesmo {armado, 1, 0}

const SCRIPT_SINAL_LOOP = `/*gabarito:loop*/
const fs = require('node:fs'), path = require('node:path'), cp = require('node:child_process');
const { url, sinal, arquivo } = JSON.parse(fs.readFileSync(0, 'utf8'));
const comum = cp.execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' }).trim();
const raiz = path.dirname(comum);
import\x28url).then((m) => {
  if (m.temOnboarding(raiz) !== true) return;
  const fim = path.join(raiz, '.harness', arquivo); fs.mkdirSync(path.dirname(fim), { recursive: true });
  const tmp = fim + '.' + process.pid + '.tmp';
  try { fs.writeFileSync(tmp, JSON.stringify(sinal) + '\\n'); fs.renameSync(tmp, fim); } catch (e) { try { fs.unlinkSync(tmp); } catch {} throw e; }
}).catch(() => process.exit(1));`;

/** `{argv, stdin}` para `$.process.run` (cwd = a raiz da sessão): grava o sinal da sessão na raiz PRINCIPAL, só em repo com onboarding. Dado fora da forma ⇒ `null`. */
export function gravarSinalLoop({ pluginRoot, estado, intervalo, dinamico, sessao, emMs, origem } = {}) {
  if (typeof pluginRoot !== 'string' || pluginRoot === '' || !['armado', 'ausente', 'nao_conferivel'].includes(estado)) return null;
  if (!Number.isSafeInteger(intervalo) || !Number.isSafeInteger(dinamico) || !Number.isFinite(emMs)) return null;
  if (origem !== undefined && origem !== ORIGEM_RELOGIO) return null; // a única origem que existe é a do relógio; o /loop e o Stop gravam sem o campo
  const url = ('file://' + encodeURI(`${pluginRoot}/gates/dist/guarda.js`)).replace(/#/g, '%23').replace(/\?/g, '%3F');
  const arquivo = arquivoSinalLoop(sessao);
  if (arquivo === null) return null; // sem id do hook não há chave: não grava (arquivo único por repo foi o MAJOR do review r1)
  return { argv: ['node', '-e', SCRIPT_SINAL_LOOP], stdin: JSON.stringify({ url, arquivo, sinal: { estado, intervalo, dinamico, sessao, em: new Date(emMs).toISOString(), ...(origem === undefined ? {} : { origem }) } }) };
}

const SCRIPT_LER_SINAL = `/*gabarito:lersinal*/
const fs = require('node:fs'), path = require('node:path'), cp = require('node:child_process');
const { arquivo } = JSON.parse(fs.readFileSync(0, 'utf8'));
let comum = null;
try { comum = cp.execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch (e) { if (e.status !== 128) process.exit(1); } // 128 é qualquer erro fatal do git, não só "fora de repositório" (também repositório ilegível ou de outro dono): todos valem arquivo ausente, e fora de repositório o gravador não grava, então não há sinal a ler
let texto = null;
if (comum !== null) { try { texto = fs.readFileSync(path.join(path.dirname(comum), '.harness', arquivo), 'utf8'); } catch (e) { if (e.code !== 'ENOENT') process.exit(1); } }
process.stdout.write(JSON.stringify({ ok: true, texto }) + '\\n');`;

/** `{argv, stdin}` para `$.process.run` (cwd = a raiz da sessão): lê o arquivo do sinal da sessão na raiz PRINCIPAL; arquivo ausente ou pasta fora de repositório git ⇒ `{ok: true, texto: null}`, outro erro de leitura ou do git ⇒ rc 1. Sessão sem chave ⇒ `null`. */
export function lerSinalGravado({ sessao } = {}) {
  const arquivo = arquivoSinalLoop(sessao);
  return arquivo === null ? null : { argv: ['node', '-e', SCRIPT_LER_SINAL], stdin: JSON.stringify({ arquivo }) };
}

/** Grava o sinal da sessão `e.session_id`: `armado` quando o relógio fala (`ativo`), senão o que os `session_crons` do Stop dizem. Devolve o instante gravado (ms), ou `null` se não gravou. */
async function publicarSinalLoop($, e, armado = relogioFala) {
  let cwd;
  try { cwd = await $.session.root(); } catch { return null; }
  const emMs = await agoraDoMod($);
  const q = gravarSinalLoop({ pluginRoot: $.plugin.root, ...sinalComRelogio(e, armado), sessao: e?.session_id, emMs, origem: armado === true ? ORIGEM_RELOGIO : undefined });
  if (q === null) return null;
  let r;
  try { r = await $.process.run(q.argv, { cwd, stdin: q.stdin, timeoutMs: 5000 }); } catch { return null; /* sem ponte: o sinal fica velho, o leitor trata como não conferível */ }
  if (r?.exitCode !== 0) return null; // o gravador que sai com erro não gravou: nada fica marcado, e a volta seguinte tenta de novo (GM-34 T6, review r1)
  discoConhecido = e?.session_id; // gravou: o arquivo desta sessão é o que o mod escreveu, não há o que ler do disco antigo (GM-35 T6)
  // `armadoGravado` espelha o que o mod gravou no disco para a sessão: o armado marca (o Stop e a volta contam a hora do mesmo `armado`; a renovação de 1 h parte da última gravação); outro estado gravado o desmarca
  if (armado === true) armadoGravado = { sessao: e.session_id, ms: emMs };
  else if (armadoGravado !== null && armadoGravado.sessao === e?.session_id) armadoGravado = null;
  return emMs;
}

/** O instante do relógio do mod (ms): o `$.clock.now()`, e o do sistema se ele falha. */
async function agoraDoMod($) {
  try { return Number(await $.clock.now()); } catch { return Date.now(); }
}

// ─────────────────────────────────────────────────────────────── GM-34 T6 (REQ-REL-1): o relógio sem modelo
// A cada minuto o mod roda `gates/scripts/relogio.mjs volta` e faz o que a saída manda; QUEM DECIDE é o script (quem fala, o que dizer, o prazo entre turnos). O mod só entrega os fatos que só ele tem:
// a lista de agentes, a sessão, se há turno em curso, pouso ou fechamento de turno (`ocupada`) e o fim do último turno do principal (`fim`). Nenhuma volta chama o modelo.
// Com o relógio ativo e falando, o mod grava `armado` no sinal do loop da sessão (no Stop, quando muda e a cada 1 h, nunca a cada volta): o Stop (`sinalArmado`) e o painel (`loopDaSessao`) leem o mesmo
// arquivo e não pedem o /loop. Relógio que cala, falha ou para devolve o sinal NA MESMA VOLTA, pelos últimos `session_crons` vistos (`calarRelogio`).
const INTERVALO_RELOGIO_MS = 60_000;
const ARMADO_RENOVA_MS = 60 * 60_000;
let relogioLigado = false; // o `$.clock.every` do relógio já foi criado (um só)
let relogioEmVolta = false; // uma volta por vez: a anterior ainda no `node` não ganha outra em cima
let relogioFala = false; // a última volta respondeu ativo e fala: o Stop e a mudança gravam `armado`
let armadoGravado = null; // { sessao, ms } do `armado` que o mod gravou no disco; `null` quando não há armado seu lá (devolvido, nunca gravado ou o gravador falhou): a próxima volta que fala conta como mudança
let turnoEmCurso = null; // o `turnId` do turno do PRINCIPAL em curso: do `turn.start` (sem `agentId`) ao `turn.complete` do MESMO `turnId`. O prompt.submit não marca: só o turn.start prova que o prompt virou turno
let turnoFechado = null; // o `turnId` do último turno do principal que acabou: o `turn.start` dele que chegue depois do fim (fora de ordem) não reabre nada
let cronsVistos = null; // { sessao, lista } os `session_crons` do último Stop: o sinal que a volta devolve quando o relógio cala é o que eles diziam
let fimDoTurno = null; // { ms, falhou } do último turno do PRINCIPAL; `null` vale como "não falhou"

/** O sinal do loop com o relógio: falando vale como `armado` (intervalo de 1 min); senão vale o que os `session_crons` do Stop dizem. Pura. */
export const sinalComRelogio = (e, armado) => (armado === true ? { estado: 'armado', intervalo: 1, dinamico: 0 } : sinalDoLoop(e));

/** O fim do turno do principal: Esc e fim normal não falham; erro de API e recusa, sim. Motivo desconhecido vale como "não falhou". Pura. */
export const turnoFalhou = (e) => e?.isAborted !== true && (e?.reason === 'error' || e?.reason === 'refusal');

/** O texto do turno que o relógio abre: 1 linha por item, sem quebra dentro da linha. `null` sem nenhuma linha em texto. Pura. */
export function textoDoRelogio(linhas) {
  const l = (Array.isArray(linhas) ? linhas : []).filter((x) => typeof x === 'string' && x.trim() !== '').map((x) => `- ${x.replace(/[\r\n]+/g, ' ')}`);
  return l.length === 0 ? null : `${PREFIXO_RELOGIO}\n${l.join('\n')}`;
}

/** Grava `armado` quando a volta fala e é hora: sessão nova, relógio que voltou a falar ou 1 h desde a última gravação. Nunca a cada volta. */
async function armarSinalDoRelogio($, propria, agoraMs) {
  if (armadoGravado !== null && armadoGravado.sessao === propria && agoraMs - armadoGravado.ms < ARMADO_RENOVA_MS) return;
  await publicarSinalLoop($, { session_id: propria }, true);
}

let discoConhecido = null; // o id da sessão cujo arquivo de sinal esta carga do mod já leu ou gravou: a leitura da recarga acontece 1 vez por sessão (GM-35 T6)

/** GM-35 T6: o mod recarregou e perdeu `armadoGravado`. Na 1ª volta que cala (a que chegar aqui sem `armadoGravado`) lê o sinal da PRÓPRIA sessão no disco, 1 vez. Só o `armado` com a origem do relógio vira `armadoGravado`
 * (a devolução de `calarRelogio` segue por ele); o de um /loop (sem origem, mesmo com intervalo), ausente, ilegível ou de outra sessão fica como está. O disco sem origem não diz quem armou: com /loop e relógio ligados
 * juntos vale o último que gravou, e a recarga pode perder o do /loop. Leitura que falha (não inicia, rc, saída torta) não derruba a volta e não conta como feita: a volta seguinte tenta. */
async function lerArmadoDaRecarga($, propria) {
  if (discoConhecido === propria) return;
  const q = lerSinalGravado({ sessao: propria });
  if (q === null) return; // sem id da sessão não há arquivo: a volta seguinte tenta
  try {
    const r = await $.process.run(q.argv, { cwd: await $.session.root(), stdin: q.stdin, timeoutMs: 5000 });
    if (r?.exitCode !== 0) return;
    const j = JSON.parse(r.stdout);
    if (j?.ok !== true) return;
    discoConhecido = propria;
    const s = interpretarSinalLoop(j.texto, propria);
    if (s.estado === 'armado' && s.origem === ORIGEM_RELOGIO) armadoGravado = { sessao: propria, ms: Number.NEGATIVE_INFINITY }; // idade desconhecida: o relógio que voltar a falar grava armado na hora
  } catch { /* sem leitura: tenta na volta seguinte */ }
}

/** O relógio parou de falar (falhou, passou do prazo, fala false ou ativo false): devolve o sinal NA HORA, sem esperar o Stop do mod, que grava num timer depois do evento Stop e depois do Stop real.
 * Só quando há `armado` do mod no disco para a sessão. O sinal é o que os últimos `session_crons` vistos dizem (do Stop da MESMA sessão); nenhum visto ⇒ `nao_conferivel`, que o Stop e o painel leem como desligado.
 * O gravador que falha deixa o `armado` marcado: a volta seguinte tenta de novo. Sessão que mudou (/clear): o armado antigo é de uma sessão que já foi, não há o que devolver na nova. */
async function calarRelogio($, propria) {
  relogioFala = false; // o relógio parou de falar: o Stop também deixa de gravar armado
  if (armadoGravado === null) await lerArmadoDaRecarga($, propria); // GM-35 T6: mod recém-carregado, o armado do relógio anterior pode estar no disco
  if (armadoGravado === null) return;
  if (propria === null || armadoGravado.sessao !== propria) { armadoGravado = null; return; }
  const vistos = cronsVistos !== null && cronsVistos.sessao === propria ? cronsVistos.lista : undefined;
  await publicarSinalLoop($, { session_id: propria, session_crons: vistos }, false);
}

/** Abre o turno do relógio fora da volta (a volta não espera o turno). Confere o turno em curso e o pouso de novo no último instante (o dono pode ter começado um turno, ou o pouso, durante a volta): ocupado ⇒ não abre,
 * e a ficha que o script já criou fica como está, com o prazo dela valendo (o próximo turno do relógio é o da ficha seguinte). Recusado ou lançando ⇒ o fim do turno vale como falha, e a próxima ficha usa o prazo curto. */
function abrirTurnoDoRelogio($, texto) {
  try {
    $.clock.after(0, () => {
      if (ocupado || turnoEmCurso !== null) return;
      Promise.resolve($.prompt.submit({ text: texto }))
        .then((s) => { if (s === null || typeof s !== 'object' || s.drop !== undefined) throw new Error('recusado'); })
        .catch(async () => { fimDoTurno = { ms: await agoraDoMod($), falhou: true }; });
    });
  } catch { /* sem relógio de timers: a próxima volta tenta de novo, pelo prazo da ficha */ }
}

/** O aviso do esgotamento (a 3ª ficha do mesmo estado): a tela e o `$.ui.notify`, como o PAROU. Falha de um não impede o outro. */
async function avisarEsgotamento($, linhas) {
  const primeira = (Array.isArray(linhas) ? linhas : []).find((x) => typeof x === 'string' && x.trim() !== '') ?? '';
  const texto = `gabarito: o relógio abriu 3 turnos para o mesmo estado e ele não andou. ${primeira.replace(/[\r\n]+/g, ' ').slice(0, 300)}`;
  await avisar($, texto);
  try { await $.ui.notify(texto); } catch { /* sem canal de aviso: a tela já mostrou */ }
}

/** Uma volta: roda o script e faz o que ele manda. Total: nunca lança, nunca mexe no pouso e nunca prende o turno. */
export async function voltaDoRelogio($) {
  if (relogioEmVolta) return;
  relogioEmVolta = true;
  try {
    const propria = await sessaoDoMod($);
    let cwd;
    try { cwd = await $.session.root(); } catch { await calarRelogio($, propria); return; }
    let agentes = null; // a lista que não se leu vai `null`, e o script a conta como 1 vivo: o relógio não abre turno sobre agente que não se conhece
    try { agentes = await $.agent.list(); } catch { agentes = null; }
    let j = null;
    try {
      const r = await $.process.run(['node', `${$.plugin.root}/gates/scripts/relogio.mjs`, 'volta'], {
        cwd, stdin: JSON.stringify({ agentes, propria, ocupada: ocupado || turnoEmCurso !== null, fim: fimDoTurno }), timeoutMs: 20000,
      });
      if (r.exitCode === 0) j = JSON.parse(r.stdout);
    } catch { j = null; }
    if (j === null || typeof j !== 'object' || j.ok !== true) { await calarRelogio($, propria); return; }
    relogioFala = j.ativo === true && j.fala === true;
    if (!relogioFala) { await calarRelogio($, propria); return; }
    await armarSinalDoRelogio($, propria, await agoraDoMod($));
    const texto = j.abrir === true ? textoDoRelogio(j.linhas) : null;
    if (texto !== null) abrirTurnoDoRelogio($, texto);
    if (j.avisar === true) await avisarEsgotamento($, j.linhas);
  } catch { /* o relógio nunca derruba o mod */ } finally { relogioEmVolta = false; }
}

/** Liga o relógio uma só vez (idempotente) e agenda a 1ª volta já: o sinal `armado` nasce sem esperar o minuto. */
export function garantirRelogioDoGabarito($) {
  if (relogioLigado) return;
  try {
    $.clock.every(INTERVALO_RELOGIO_MS, () => { voltaDoRelogio($).catch(() => {}); });
    relogioLigado = true;
    $.clock.after(0, () => { voltaDoRelogio($).catch(() => {}); });
  } catch { /* sem relógio de timers: o /loop segue valendo, e o próximo session.start tenta de novo */ }
}

/**
 * GM-26 T10 c2 (emenda 11, REQ-POU-1, spec:139 e :142): a regra de "base alta repetida" mora no `loop.mjs` (`acaoDoContexto`, `baseNoLimite`, `itensComBaseAlta`); o mod só importa arquivo relativo e a importação dinâmica não roda nele,
 * então a consulta vai por um processo node (o padrão do sinal do loop acima), nunca por cópia da regra. Entra `{url do loop.mjs, acao do núcleo, semTeto, ctx {baseAlta, exigeDecidida, config}}`; sai `{ok, acao}`.
 */
export const SCRIPT_REGRA_BASE_ALTA = `/*gabarito:basealta*/
const fs = require('node:fs');
const { url, acao, semTeto, ctx } = JSON.parse(fs.readFileSync(0, 'utf8'));
import\x28url).then((m) => { process.stdout.write(JSON.stringify({ ok: true, acao: m.acaoDoContexto(acao, ctx, () => semTeto) }) + '\\n'); }).catch(() => process.exit(1));`;

/** `{argv, stdin}` da consulta da regra (`acaoDoContexto` do `loop.mjs`) para o `$.process.run`. Dado fora da forma ⇒ `null`. */
export function consultarRegraBaseAlta({ pluginRoot, acao, semTeto, baseAlta, config } = {}) {
  if (typeof pluginRoot !== 'string' || pluginRoot === '' || typeof acao?.tipo !== 'string' || typeof semTeto?.tipo !== 'string' || typeof baseAlta?.situacao !== 'string') return null;
  const url = ('file://' + encodeURI(`${pluginRoot}/gates/scripts/loop.mjs`)).replace(/#/g, '%23').replace(/\?/g, '%3F');
  return { argv: ['node', '-e', SCRIPT_REGRA_BASE_ALTA], stdin: JSON.stringify({ url, acao, semTeto, ctx: { baseAlta, exigeDecidida: false, config: config ?? null } }) };
}

/** O que o dono lê quando o mod NÃO limpa de novo: a ação do núcleo com a base alta repetida (integrar, correção, revisão ou a parada). */
export function textoDaBaseAltaRepetida(acao, baseAlta) {
  const base = `a conversa seguinte repetiu a base alta (${baseAlta?.base} tokens, limite ${baseAlta?.limite}): o mod não limpa de novo`;
  if (acao?.tipo === 'integrar') return `gabarito: ${base}; integrar ${(acao.tasks ?? []).join(', ')} (loop.mjs integrar), a base alta não impede.`;
  if (acao?.tipo === 'despachar') return `gabarito: ${base}; seguem ${(acao.itens ?? []).map((i) => `${i.task} (${i.papel})`).join(', ')}, a task nova espera.`;
  if (acao?.tipo === 'parar' && acao.motivo === 'contexto_base_alto') return `gabarito: contexto_base_alto: ${base}; ${acao.saida ?? 'nenhuma task nova até reduzir a base ou subir o limite'}`;
  return `gabarito: ${base}; ação do núcleo: ${acao?.tipo ?? 'desconhecida'}.`;
}

async function avisar($, texto) {
  try { await $.ui.toast(texto, { timeoutMs: 20000 }); } catch { /* sem tela */ }
  try { $.ui.log(texto, { to: 'transcript' }); } catch { /* sem transcript */ }
}

/** Uma chamada à ponte (node). Qualquer falha vira `{ ok: false }`. */
async function ponte($, pedido) {
  try {
    const url = ('file://' + encodeURI(`${$.plugin.root}/gates/dist/diario.js`)).replace(/#/g, '%23').replace(/\?/g, '%3F');
    const r = await $.process.run(['node', '--input-type=module', '-e', codigoPonte(url)], {
      cwd: pedido.cwd, stdin: JSON.stringify(pedido), timeoutMs: 5000,
    });
    if (r.exitCode !== 0) return { ok: false };
    const o = JSON.parse(r.stdout);
    return o !== null && typeof o === 'object' ? o : { ok: false };
  } catch {
    return { ok: false };
  }
}

/**
 * GM-31 T10 (REQ-SES-1): a marca de pouso interrompido (`pouso:<pasta da entrega>` no store) de uma sessão que morreu no meio do /clear. O `session.start` a confere, mas numa vaga a ponte pode responder
 * `recusada` antes de a posse existir (a op `dir` não identifica a entrega) e a marca ficaria presa, negando o despacho (`POUSANDO`). `marcaPendente` fica ligado desde o `session.start` e desliga na 1ª leitura identificada:
 * a limpeza roda uma vez só por conversa, nunca em cima do pouso de agora (que só começa depois de uma leitura identificada).
 */
let marcaPendente = false;
async function limparMarcaDoPouso($, c) {
  try {
    const v = await $.store.get(chaveDe(c.dir));
    if (v === undefined) return;
    await $.store.delete(chaveDe(c.dir));
    const estado = typeof v?.estado === 'string' ? v.estado : 'desconhecido';
    await avisar($, `gabarito: a sessão anterior parou no meio do pouso (${estado}). Estado voltou a ocioso; nenhum /clear será repetido. Retome pelo diário.`);
  } catch { /* sem store: o pouso também não acontece */ }
}

/**
 * Raiz PRINCIPAL e pasta da entrega, resolvidas a CADA disparo pela ponte (GM-14 T30, FIEL-1: `--git-common-dir`, `idDaBranch` com 2º fato ou
 * `dono.resposta` da sessão; nunca o estado do painel). `{ c, falha }`: `c` com a entrega; `c: null, falha: null` quando não há repositório ou a
 * entrega não se identifica (lida sem falha: sem loop, sem negação, sem pouso, sem `dono.mensagem`); `falha` com a causa quando não deu para ler.
 * Resposta `ok` sem o flag `identificada` é falha: nunca vira entrega nem "sem entrega".
 */
async function lerContexto($) {
  let cwd;
  try { cwd = await $.session.root(); } catch { return { c: null, falha: 'sessão sem raiz' }; }
  let sessao;
  try { sessao = await $.session.id(); } catch { sessao = undefined; }
  const r = await ponte($, { op: 'dir', cwd, semLoop: true, ...(typeof sessao === 'string' ? { sessao } : {}) }); // GM-28 T6b: `semLoop` só volta quando não há loop ativo (com plano.json a ponte o ignora)
  if (r.ok === true && r.identificada === false && typeof r.raiz === 'string') return { c: null, falha: null, semLoop: r.semLoop, contexto: r.contexto };
  if (r.ok === true && r.identificada === true && typeof r.dir === 'string' && typeof r.raiz === 'string') {
    const c = { cwd, raiz: r.raiz, dir: r.dir };
    if (marcaPendente) { marcaPendente = false; await limparMarcaDoPouso($, c); } // GM-31 T10: a 1ª leitura identificada da conversa confere a marca que o `session.start` não pôde ver
    return { c, falha: null, semLoop: r.semLoop, contexto: r.contexto };
  }
  let repo;
  try { repo = await $.session.repo(); } catch { return { c: null, falha: 'ponte do diário falhou' }; }
  return repo === null || repo === undefined ? { c: null, falha: null } : { c: null, falha: typeof r.erro === 'string' ? r.erro : 'ponte do diário falhou' };
}

async function contexto($) {
  return (await lerContexto($)).c;
}

/**
 * Loop ativo = a pasta da entrega tem plano.json. `{ c: null, falha: null }` é "sem loop" de verdade (sem repositório ou sem plano);
 * `falha` é "não consegui ler" (ponte ou `fs.exists` falhando) e NUNCA se confunde com ausência.
 */
async function loopAtivo($) {
  const k = await lerContexto($);
  if (k.c === null) return k;
  try {
    return (await $.fs.exists(`${k.c.dir}/plano.json`)) === true ? { c: k.c, falha: null } : { c: null, falha: null, semLoop: k.semLoop, contexto: k.contexto };
  } catch {
    return { c: null, falha: 'não consegui confirmar se há plano.json' };
  }
}

let leituraAvisada = null; // causa do último aviso de "não consegui ler" (não repete a cada turno)
/** Falha de leitura em caminho de pouso, despacho ou medição: avisa uma vez por causa; nunca pousa. */
async function avisarLeitura($, falha) {
  if (falha === undefined) return;
  if (falha === null) { leituraAvisada = null; return; }
  if (leituraAvisada === falha) return;
  leituraAvisada = falha;
  await avisar($, `gabarito: não consegui ler se há loop nesta entrega (${falha}). Nenhum pouso e nenhuma medição até voltar a ler.`);
}

async function gravar($, c, ev, extra = {}) {
  try {
    const sessao = await $.session.id();
    const r = await ponte($, { op: 'append', dir: c.dir, cwd: c.cwd, sessao, ev, ...extra });
    return r.ok === true;
  } catch {
    return false;
  }
}

async function xAtual($) {
  let bruto;
  try { bruto = await $.env.get('GABARITO_POUSO_X'); } catch { bruto = undefined; }
  const { x, aviso } = lerX(bruto);
  if (aviso !== null && xAvisado !== bruto) {
    xAvisado = bruto;
    await avisar($, aviso);
  }
  return x;
}

/** O contexto que o motor dá agora (`$.session.usage().context`): `percent`, `tokens` e `janela` (`window`), cada um `null` quando ausente ou fora da forma. Nunca lança. */
async function usoAtual($) {
  try {
    const ctx = (await $.session.usage()).context;
    const janela = numeroOuNulo(ctx?.window);
    const tokens = numeroOuNulo(ctx?.tokens);
    return { percent: numeroOuNulo(ctx?.percent), tokens: tokens !== null && tokens >= 0 ? tokens : null, janela: janela !== null && janela > 0 ? janela : null };
  } catch {
    return { percent: null, tokens: null, janela: null };
  }
}

/** A leitura própria que a regra única (`contextoDaDecisao`) pede, do que o motor deu agora. Sem `percent` nem tokens com janela ⇒ `null` (sem leitura). `aguardando` NÃO entra: é do `conversa`. */
function leituraDoMod(sessao, uso, base) {
  const temTokens = uso.tokens !== null && uso.janela !== null;
  if (uso.percent === null && !temTokens) return null;
  const percent = uso.percent ?? Math.min(100, ((uso.tokens ?? 0) * 100) / (uso.janela ?? 1));
  return { sessao: sessao ?? '', percent, fonte: 'mod', emMs: Date.now(), ...(temTokens ? { tokens: uso.tokens, janela: uso.janela } : {}), ...(temTokens && base !== null ? { base } : {}) };
}

/**
 * GM-26 T7: a decisão do contexto desta sessão, pela regra ÚNICA `contextoDaDecisao` (a mesma de `proxima`, Stop, painel e `responder`). `conversa.aguardando` (leitura parcial) nunca decide. Sem tokens no motor
 * (desktop não medido) não há base nem conversa suja: vale a porcentagem.
 */
function decisaoDoContexto(eventos, sessao, uso, xPct, config) {
  const l = leituraDoMod(sessao, uso, conversa.base);
  const d = contextoDaDecisao(eventos ?? [], sessao, l, xPct, config);
  if (l === null || l.tokens === undefined) {
    // sem tokens não há base nem conversa suja: vale a porcentagem e a fronteira de sempre (sem `review.veredito` não há o que pousar)
    const fronteira = eventos === null || eventos.some((e) => e?.tipo === 'review.veredito'); // diário ilegível: a leitura do mundo avisa e nega, nunca "sem fronteira"
    return { ...d, percent: fronteira ? d.percent : null, percentBruto: l?.percent ?? null, suja: false, exigeDecidida: false };
  }
  if (conversa.aguardando) return { ...d, percent: null };
  if (eventos === null) return { ...d, percent: d.percent ?? l.percent, percentBruto: l.percent }; // diário ilegível: sem ele não há base alta nem fronteira a conferir; vale a leitura e o mundo avisa e nega
  return { ...d, percentBruto: l.percent };
}

async function sessaoDoMod($) {
  try { const id = await $.session.id(); return typeof id === 'string' && id !== '' ? id : null; } catch { return null; }
}

/** `true` quando o ÚLTIMO `sessao.inicio` da sessão `id` no diário é de origem `clear` (a conversa que o /clear do dono ou do mod começou). Sem início ou diário ilegível ⇒ `false`. */
function iniciadaPorClear(eventos, id) {
  if (!Array.isArray(eventos)) return false;
  let ultimo = null;
  for (const e of eventos) if (e?.tipo === 'sessao.inicio' && e.sessao === id) ultimo = e;
  return ultimo !== null && ultimo.dados?.origem === 'clear';
}

/**
 * GM-26 T7: a conversa muda quando o id da sessão muda (o /clear troca o id e não dispara `session.start`). Id novo + último `sessao.inicio` dele `clear`, ou o próprio mod acabou de limpar ⇒ conversa limpa
 * (`aguardando`). Id novo por outro motivo, ou o 1o id que o mod vê depois de um reload ⇒ conversa suja, salvo a base que ela já gravou. `compact` mantém o id: nada muda e a base continua.
 */
async function atualizarConversa($, eventos) {
  const id = await sessaoDoMod($);
  if (id === null || id === conversa.id) return;
  const primeira = conversa.id === null;
  let limpa = false;
  if (!primeira) limpa = conversa.limpouAgora || iniciadaPorClear(eventos, id);
  novaConversa(id, limpa);
}

/** Retomada (ou reload): a base é a do `base.<sessao>.json` desta sessão, se ela é posterior ao último /clear dela (regra única `leiturasDepoisDoClear`). Sem ela, a conversa é suja. 1 consulta por conversa. */
async function carregarBaseGravada($, eventos) {
  if (conversa.aguardando || conversa.base !== null || conversa.baseLida || conversa.id === null) return;
  conversa.baseLida = true;
  const b = await lerBaseDaSessao($, conversa.id);
  if (b === null) return;
  if (leiturasDepoisDoClear(eventos, [{ sessao: conversa.id, percent: 0, fonte: 'mod', emMs: b.emMs }]).length === 1) conversa.base = b.tokens;
}

async function falharPouso($, c, causa) {
  desistiu = true;
  try { await $.store.delete(chaveDe(c.dir)); } catch { /* o aviso abaixo diz o resto */ }
  await gravar($, c, { agente: 'orquestrador', tipo: 'loop.parar', dados: { motivo: 'sem_pouso', causa } });
  await avisar($, `gabarito: pouso automático falhou (${causa}) — loop parado, motivo sem_pouso. Nenhum segundo /clear será tentado.`);
}

/**
 * T53 (emenda 53 e, I3): as tentativas do pouso desta fronteira acabaram (3, contadas no diário por QUALQUER sessão) e a conversa segue em X ou acima.
 * `loop.parar {sem_pouso}` UMA vez (`jaParou`) e o aviso visível; o PAROU do painel (mod/painel.mjs, `$.ui.notify`) é o push ao dono, pelo caminho que
 * já existe. Nenhuma 4ª tentativa: `desistiu` segura o mod até o percent cair.
 */
async function pousoSemConfirmacao($, c, tentativas) {
  desistiu = true;
  await gravar($, c, { agente: 'orquestrador', tipo: 'loop.parar', dados: { motivo: 'sem_pouso', causa: 'sem_confirmacao' } });
  await avisar($, `gabarito: o pouso não limpou a conversa depois de ${tentativas} tentativas — loop parado, motivo sem_pouso. Limpe a conversa com /clear e retome pelo diário.`);
}

/**
 * Passos do pouso depois do `clock.after(0)`: evento, instantâneo, /clear, retomada. `tentativa` (2 ou 3, T53) grava `sessao.pouso.tentativa {n}`
 * no lugar de `sessao.pouso`: a repetição NÃO é um pouso novo (não muda o `seq` do push nem a fronteira).
 */
async function executarPouso($, c, percent, x, tentativa) {
  const chave = chaveDe(c.dir);
  try {
    const ev = tentativa === undefined ? { agente: 'orquestrador', tipo: 'sessao.pouso', dados: { percent, x } } : { agente: 'orquestrador', tipo: 'sessao.pouso.tentativa', dados: { n: tentativa } };
    if (!(await gravar($, c, ev))) return await falharPouso($, c, 'diario');
    const inst = await ponte($, { op: 'instantaneo', dir: c.dir, cwd: c.cwd });
    const texto = inst.ok === true ? textoRetomada(inst.texto) : null;
    if (texto === null) return await falharPouso($, c, 'instantaneo');
    if (Array.isArray(inst.avisos) && inst.avisos.length > 0) await avisarAprendizados($); // só o bloco de aprendizados some; o pouso segue
    try {
      await $.command.run({ command: 'clear' }); // fora de sessão (`-p`) lança (S7 P1); lançar é a única forma de falha
    } catch {
      return await falharPouso($, c, 'clear');
    }
    conversa.limpouAgora = true; // GM-26 T7: o id novo é de uma conversa limpa (o /clear não dispara `session.start`): ela espera a base
    try { await $.store.set(chave, { estado: 'retomando', desde: await $.clock.now() }); } catch { /* o /clear já aconteceu: segue */ }
    let enviado = false;
    try {
      const r = await $.prompt.submit({ text: texto });
      enviado = r !== null && typeof r === 'object' && r.drop === undefined;
    } catch { /* cai abaixo */ }
    if (!enviado) {
      // REQ-POU-3: depois do /clear o contexto já está limpo e a fronteira consumida; o submit falho NÃO é `sem_pouso`. Sem `loop.parar`,
      // `desistiu` intocado e nenhum segundo /clear; o relógio (ou o wakeup do /loop, sem relógio) ou a próxima mensagem do dono reabre o turno.
      try { await $.store.delete(chave); } catch { /* sessão seguinte reinicia o estado */ }
      fimDoTurno = { ms: await agoraDoMod($), falhou: true }; // GM-35 T6: o turno da retomada que o motor não abriu falhou, como o do relógio (abrirTurnoDoRelogio): a ficha seguinte sai no prazo curto
      await avisar($, 'gabarito: retomada pelo contexto; o relógio ou sua próxima mensagem reabre o turno');
      return;
    }
    const gravou = await gravar($, c, { agente: 'orquestrador', tipo: 'sessao.retomada', dados: { via: 'mod', chars: texto.length } });
    try { await $.store.delete(chave); } catch { /* sessão seguinte reinicia o estado */ }
    if (!gravou) await avisar($, 'gabarito: retomada aconteceu mas sessao.retomada não gravou; o próximo cartão pode repetir a linha de pouso.');
  } finally {
    ocupado = false;
    armarVigia($); // a vigia olha de novo; abaixo de X ela mesma para
  }
}

let aprendizadosAvisado = false;
async function avisarAprendizados($) {
  if (aprendizadosAvisado) return;
  aprendizadosAvisado = true;
  await avisar($, 'gabarito: aprendizados indisponíveis; o instantâneo do pouso segue sem o bloco de aprendizados.');
}

async function iniciarPouso($, c, percent, x, tentativa) {
  const chave = chaveDe(c.dir);
  try {
    await $.store.set(chave, { estado: 'pousando', desde: await $.clock.now() });
    const lido = await $.store.get(chave);
    if (lido === null || typeof lido !== 'object' || lido.estado !== 'pousando') throw new Error('store não gravou');
  } catch {
    await falharPouso($, c, 'store');
    return false;
  }
  // `ocupado` segue preso até `executarPouso` terminar.
  try {
    $.clock.after(0, () => { executarPouso($, c, percent, x, tentativa).catch(() => { ocupado = false; }); });
  } catch {
    await falharPouso($, c, 'clock');
    return false;
  }
  return true;
}

async function avisarDiario($, motivo) {
  if (diarioAvisado === motivo) return;
  diarioAvisado = motivo;
  await avisar($, `gabarito: diário ou plano não puderam ser lidos com segurança (${motivo}). Nenhum pouso até voltarem a ser íntegros.`);
}

async function pausadoAgora($) {
  try { return (await $.fs.exists(await pausar($))) !== false; } catch { return true; } // não saber é pausar: nunca pousa
}

const inteiroPositivo = (n) => Number.isSafeInteger(n) && n >= 1;

/**
 * GM-26 T7: a config `contexto` de origin/HEAD (`lerContextoDeOrigin`, a mesma do CLI): chave ausente ⇒ padrão sem aviso; config ilegível ou chave inválida ⇒ padrão COM aviso (1 vez por texto). A ponte que não responde
 * não prova config corrompida: vale o padrão, sem aviso.
 */
async function configDoContexto($, cwd, raiz) {
  let origin = null;
  try {
    const url = ('file://' + encodeURI(`${$.plugin.root}/gates/lib/config.mjs`)).replace(/#/g, '%23').replace(/\?/g, '%3F');
    const r = await $.process.run(['node', '-e', SCRIPT_ORIGEM], { cwd, stdin: JSON.stringify({ url, raiz }), timeoutMs: 5000 });
    const o = r.exitCode === 0 ? JSON.parse(r.stdout) : null;
    origin = o?.ok === true ? o.origin : null;
  } catch { origin = null; }
  const { config, avisos } = lerContextoDeOrigin(origin);
  for (const a of avisos) await avisarUmaVez($, a);
  return config;
}

async function avisarUmaVez($, texto) {
  if (avisadosDoContexto.has(texto)) return;
  avisadosDoContexto.add(texto);
  await avisar($, /^gabarito:/.test(texto) ? texto : `gabarito: ${texto}`); // GM-31 T10: texto que já abre com o prefixo não ganha outro
}

/** As situações da dona com que o mod grava: a task é dele (`minha`, `minha_de_antes` depois do /clear) ou a dona morreu (`morta`). `viva`, `sem_dono` e task que o mod não leu não são dele (REQ-DNO-1). */
const DONA_QUE_AGE = ['minha', 'minha_de_antes', 'morta'];
const TEXTO_DONOS_FALHOU = 'não consegui ler quem é a dona das tasks em voo (a ponte falhou): o mod não reabre nem para por task nenhuma até ler. O loop segue pelo `proxima`.';

/**
 * GM-27 T10 (REQ-DNO-1, REQ-DNO-2): a situação da dona de cada task EM VOO (`task` ⇒ `minha`, `minha_de_antes`, `viva`, `morta` ou `sem_dono`), pela op `donos` da ponte (a `situacoesDasDonas` do `proxima`: a identidade é do ancestral `claude`
 * do processo da ponte, nunca de `isInteractive`). Sem task em voo não há o que ler: `{}` sem processo. Ponte que falha, resposta fora da forma ou plano e diário que a regra não lê ⇒ `null` e 1 aviso: quem recebe `null` não grava.
 */
async function lerDonos($, c, plano, eventos) {
  const voo = tasksEmVoo(plano, eventos);
  if (voo.ok && voo.tasks.length === 0) return {};
  const sessao = await sessaoDoMod($);
  const r = await ponte($, { op: 'donos', dir: c.dir, cwd: c.cwd, ...(sessao !== null ? { sessao } : {}) });
  if (r.ok === true && r.donos !== null && typeof r.donos === 'object' && !Array.isArray(r.donos)) return r.donos;
  await avisarUmaVez($, TEXTO_DONOS_FALHOU);
  return null;
}

/** O mod só grava por uma task em voo se a dona é ele ou morreu. `donos` nulo (não se leu) nunca autoriza; task em voo ausente de `donos` não foi lida e conta como viva (D6, como no núcleo): não grava. */
function podeGravarPor(donos, task) {
  if (donos === null || donos === undefined) return false;
  return Object.hasOwn(donos, task) && DONA_QUE_AGE.includes(donos[task]);
}

/** O que o núcleo recebe da dona: a situação de cada task em voo e a hora (ISO) da MESMA leitura. Sem leitura (`null`), `{}`: toda task em voo conta como `viva` e nada é reaberto (D6). */
function sinaisDaDona(m) {
  const ms = Number.isFinite(m.agora) ? m.agora : Date.now();
  return { donos: m.donos ?? {}, agora: new Date(ms).toISOString() };
}

/**
 * O que o núcleo pede, lido agora, sem tolerância. Qualquer dúvida (diário, plano, config ou teto ilegíveis) ⇒ `null` com aviso:
 * nunca pouso e nunca "tudo certo". Lista de agentes que falha conta como vivo (`vivosDe`); pausa que não se confirma conta como pausa.
 */
async function lerMundo($, c, pre = null) {
  const l = pre ?? await ponte($, { op: 'ler', dir: c.dir, cwd: c.cwd }); // `pre`: a leitura do diário que `avaliar` já fez (uma só por decisão)
  if (l.ok !== true || !Array.isArray(l.eventos)) { await avisarDiario($, typeof l.erro === 'string' ? l.erro : 'leitura falhou'); return null; }
  const a = analisarFronteira(l.eventos);
  if (a.motivo !== null) { await avisarDiario($, a.motivo); return null; }
  const t = tokensDe(l.eventos);
  if (!t.ok) { await avisarDiario($, 'custo.medicao com contagem inválida'); return null; }
  const p = await ponte($, { op: 'plano', dir: c.dir, raiz: c.raiz, cwd: c.cwd });
  const tetoOk = p.tetoTokens === null || inteiroPositivo(p.tetoTokens);
  if (p.ok !== true || p.plano === null || typeof p.plano !== 'object' || !inteiroPositivo(p.slots) || !tetoOk) {
    await avisarDiario($, typeof p.erro === 'string' ? p.erro : 'plano ilegível');
    return null;
  }
  let lista = null;
  try { lista = await $.agent.list(); } catch { lista = null; }
  lembrarRunning(runningVisto, lista, agoraDe(l));
  return {
    eventos: l.eventos, agora: agoraDe(l), plano: p.plano, slots: p.slots, tetoTokens: p.tetoTokens, tokens: t.tokens,
    vivos: vivosDe(lista), vivosPouso: vivosParaPouso(lista, l.eventos, runningVisto), pausado: await pausadoAgora($), consumida: a.consumida, marca: marcaDeProgresso(l.eventos), donos: await lerDonos($, c, p.plano, l.eventos),
  };
}

/** GM-26 T7 (REQ-POU-1): a conversa suja (sem base medida) pousa DEPOIS de registrar o que decidiu e ainda não está em arquivo: o orquestrador roda o comando, o mod não o inventa. */
const TEXTO_DECIDIDO = 'conversa sem base medida pede o registro antes do /clear: rode `loop.mjs decidido --texto <o que esta conversa decidiu e ainda não está em arquivo>` (ou `--nada`, se não há o que guardar) e encerre o turno';

function descrever(r) {
  if (r.porta.estado !== 'NUCLEO') return `estado ${r.porta.estado}`;
  if (r.mundo === null) return 'diário ou plano ilegíveis';
  if (r.acao === null) return 'núcleo sem resposta';
  const a = r.acao;
  if (a.tipo === 'aprender' && pendenciasQueBarram(a.pendencias).length === 0) return 'pouso pendente (conversa do dono aberta)';
  if (a.tipo === 'aprender') return 'aprendizado pendente: feche antes de despachar'; // nunca `aprender` cru (Sombra 2d.4)
  if (a.tipo === 'pousar' && r.exigeDecidida) return TEXTO_DECIDIDO;
  if (a.tipo === 'pousar') return 'pouso pendente';
  if (a.tipo === 'esperar') return `esperar (${a.motivo})`;
  if (a.tipo === 'parar') return `loop parado (${a.motivo})`;
  if (a.tipo === 'retomar') return `task ${a.task} em voo sem agente: reabra antes de despachar (sem reabrir, nao_conseguiu)`;
  return a.tipo === 'despachar' ? 'revisão pendente' : a.tipo;
}

/**
 * Hora da confirmação: a que a PONTE devolve em `ler` (`Date.now()` do node que escreve o `ts` do diário: a mesma base, sem depender do relógio do motor,
 * que conta desde 0). Sem ela (ponte antiga), a de parede. Os testes dão à ponte o relógio deles (T53): a espera nunca depende do dia em que rodam.
 */
const agoraDe = (l) => (typeof l?.agora === 'number' && Number.isFinite(l.agora) ? l.agora : Date.now());

/**
 * A decisão de um disparo: pré-condições do mod, depois o núcleo. Fora de `NUCLEO` a ação é `null`.
 * `negar` = `Agent` não revisor negado. Consumida ⇒ `percent: null` ao núcleo (E1); `proximaAcao` lançando ⇒ sem ação e nega.
 */
async function avaliar($, c) {
  const xPct = await xAtual($);
  // GM-26 T7: o diário primeiro (uma leitura por decisão): a regra única do contexto precisa dele (base alta, registro da conversa) para dizer `percent` e `x`.
  const lido = await ponte($, { op: 'ler', dir: c.dir, cwd: c.cwd });
  const eventosLidos = lido.ok === true && Array.isArray(lido.eventos) ? lido.eventos : null;
  await atualizarConversa($, eventosLidos);
  await carregarBaseGravada($, eventosLidos);
  const sessao = await sessaoDoMod($);
  const config = await configDoContexto($, c.cwd, c.raiz);
  const d = decisaoDoContexto(eventosLidos, sessao, await usoAtual($), xPct, config);
  // "sem tokens" ou base alta: 1 aviso por texto. Base alta repetida (`parar`): nenhum pouso por isso, e só task nova espera (o `iniciar` a recusa); revisão, correção e integração seguem.
  if (d.baseAlta?.situacao === 'parar') {
    await avisarUmaVez($, `contexto_base_alto: a conversa seguinte repetiu a base alta (${d.baseAlta.base} tokens, limite ${d.baseAlta.limite}); nenhuma task nova até reduzir a base ou subir o limite. ${d.aviso ?? ''}`.trim());
  } else if (d.aviso !== null && (d.baseAlta !== null || d.percent !== null)) await avisarUmaVez($, d.aviso);
  const { percent, x } = d;
  // `percentPorta`: a porta (e a entrada no núcleo) vê a leitura mesmo quando a fronteira ainda não existe (sem veredito o núcleo recebe `percent` nulo, mas os `parar` dele valem): como sempre foi
  const percentPorta = percent ?? d.percentBruto ?? null;
  if (percentPorta !== null && percentPorta < x) desistiu = false;
  let pousando = false;
  try { pousando = (await $.store.get(chaveDe(c.dir))) !== undefined; } catch { pousando = true; }
  const porta = portaDoPouso({ orquestrador: true, percent: percentPorta, x, pousando, desistiu, interativo });
  // `pousoPendente` (I1): esta sessão, pela PRÓPRIA leitura (`usage.context`), segue no limite ou acima depois de um pouso desta fronteira: o /clear não a
  // limpou. Todo Agent é negado, o revisor também. Nenhuma outra sessão, pouso, cache ou janela libera ou prende esta (nem o contrário).
  const r = {
    porta, percent: percentPorta, x, mundo: null, acao: null, negar: porta.despacho === 'negar', eventos: null, agora: Date.now(), pousoPendente: false, pousarComDono: false,
    exigeDecidida: d.exigeDecidida, suja: d.suja, porSessao: d.suja || d.baseAlta !== null, sessao,
    baseAlta: d.baseAlta, config, semTeto: null,
  };
  if (porta.estado === 'POUSANDO') return r; // um pouso em andamento (store): o /clear dele ainda não terminou
  let eventos = null;
  if (porta.estado !== 'NUCLEO') {
    if (eventosLidos !== null) { eventos = eventosLidos; r.agora = agoraDe(lido); }
  } else {
    r.negar = true;
    r.mundo = await lerMundo($, c, lido);
    if (r.mundo === null) return r;
    eventos = r.mundo.eventos;
    r.agora = r.mundo.agora;
  }
  if (eventos !== null) {
    r.eventos = eventos;
    // `jaParou` (`sem_pouso`): não há o que aguardar, o SEM_POUSO e o `parar` falam
    r.pousoPendente = percent !== null && percent >= x && pousoDaFronteira(eventos) && !jaParou(eventos);
    if (r.pousoPendente) { r.negar = true; armarVigia($); }
  }
  if (porta.estado !== 'NUCLEO') return r;
  const m = r.mundo;
  // GM-14 T53: o pouso NÃO consome a fronteira (o `loop.mjs pousar` do dono também o grava, sem /clear). Só não há fronteira sem `review.veredito` (aceite 1);
  // com veredito, acima de X a sessão não despacha e, com 0 vivos, pousa a si mesma (I2), até 3 tentativas por fronteira (I3).
  // GM-26 T7: a fronteira (veredito, base conhecida, base alta, conversa suja) é da regra única `contextoDaDecisao`: `percent` nulo = nada a pousar por contexto.
  m.consumida = percent === null;
  try {
    r.sinais = {
      slots: m.slots, percent, x, pausado: m.pausado, vivos: m.vivos, vivosPouso: m.vivosPouso, // GM-32 T41: só o pouso lê `vivosPouso` (o `waiting` que já entregou não o prende)
      tokens: m.tokens, tetoTokens: m.tetoTokens, podePousar: true, ...sinaisDaDona(m),
      // T59 (emenda 67, FIEL-14 f): depois do pouso desta fronteira, em X ou acima, o núcleo não prioriza o revisor (impasse com a task `concluida` à espera):
      // 0 vivos ⇒ `pousar`, com vivos ⇒ `esperar`. O mesmo sinal que o Stop e o `loop.mjs proxima` já passam.
      pousoPendente: r.pousoPendente,
    };
    r.acao = proximaAcao(m.plano, m.eventos, r.sinais);
  } catch {
    await avisarDiario($, 'o núcleo do loop falhou');
    return r;
  }
  if (!(r.acao.tipo === 'parar' && r.acao.motivo === 'diario_invalido')) diarioAvisado = null;
  // Base alta repetida (`parar`): o que o núcleo faria SEM a leitura no limite (integrar, correção, revisão), para a regra do `loop.mjs` dizer se o pouso resolve (decidir). Só nesse caso; nenhum custo fora dele.
  if (d.baseAlta?.situacao === 'parar' && (r.acao.tipo === 'pousar' || r.acao.tipo === 'aprender' || r.pousoPendente)) {
    try {
      r.semTeto = proximaAcao(m.plano, m.eventos, { slots: m.slots, percent: null, x, pausado: m.pausado, vivos: m.vivos, vivosPouso: m.vivosPouso, tokens: m.tokens, tetoTokens: m.tetoTokens, podePousar: true, pousoPendente: false, ...sinaisDaDona(m) });
    } catch { r.semTeto = null; }
  }
  // FIEL-2 b: o núcleo (loop.ts:269-302) já devolve `aprender` no lugar de `pousar` quando só a `dono` (conversa) está aberta. O mod não troca
  // essa ação por `pousar`: iniciarPouso e /clear com a conversa aberta cortariam o dono. Acima de X o Agent segue negado pela regra de contexto
  // (texto de pouso), abaixo de X a `dono` não nega nada; fechada a conversa, o núcleo devolve `pousar` e o pouso corre normal.
  const soDono = r.acao.tipo === 'aprender' && pendenciasQueBarram(r.acao.pendencias).length === 0;
  let pousariaSemDono = false; // só decide a negação do Agent; a ação do mod continua a do núcleo
  if (soDono && !m.consumida && percent !== null && percent >= x && !d.suja) { // conversa suja: com mensagem do dono aberta, o `aprender` vem antes do pouso (REQ-POU-1)
    try {
      pousariaSemDono = proximaAcao(m.plano, m.eventos.filter((e) => e?.tipo !== 'dono.mensagem'), {
        slots: m.slots, percent, x, pausado: m.pausado, vivos: m.vivos, vivosPouso: m.vivosPouso, tokens: m.tokens, tetoTokens: m.tetoTokens, podePousar: true, pousoPendente: r.pousoPendente, ...sinaisDaDona(m),
      }).tipo === 'pousar';
    } catch { /* sem resposta: não nega por isto */ }
  }
  r.pousarComDono = pousariaSemDono; // T53 (52 c): 0 vivos e >= X pousa mesmo com a conversa do dono aberta (herdada pela sessão nova)
  r.negar = r.pousoPendente || (soDono ? pousariaSemDono : negaDespacho(r.acao, m.consumida));
  return r;
}

/** GM-15 T35 (r.9): o pedido de /clear deste pouso está adiado pelo dono, pela leitura do próprio mod (`r.percent`). Sem leitura ou sem eventos ⇒ não. */
function clearAdiado(r) {
  if (r.percent === null || !Array.isArray(r.eventos)) return false;
  const agora = Number.isFinite(r.agora) ? r.agora : Date.now();
  try {
    return pedidoDeClear(r.eventos, true, { x: r.x, agoraMs: agora, sessaoAtual: 'mod', leituras: [{ sessao: 'mod', percent: r.percent, fonte: 'mod', emMs: agora }] }).adiado === true;
  } catch { return false; }
}

export const SCRIPT_ORIGEM = `/*gabarito:origem*/
const fs = require('node:fs');
const { url, raiz } = JSON.parse(fs.readFileSync(0, 'utf8'));
import\x28url).then((m) => {
  const o = m.lerConfigOrigin(raiz);
  const s = o?.cfg?.sombra;
  const cfg = { ...(s !== null && typeof s === 'object' ? { sombra: { libera_teto: s.libera_teto } } : {}), ...(o?.cfg !== null && typeof o?.cfg === 'object' && Object.hasOwn(o.cfg, 'contexto') ? { contexto: o.cfg.contexto } : {}) };
  process.stdout.write(JSON.stringify({ ok: true, origin: { fonte: o?.fonte ?? 'nenhuma', cfg: Object.keys(cfg).length > 0 ? cfg : null, ...(o?.invalida === true ? { invalida: true, motivo: String(o.motivo ?? '') } : {}) } }));
}).catch(() => process.exit(1));`;

/**
 * GM-15 T39 (MAJOR-1 do review final, REQ-AUT-1, emendas 22 e 24): a Sombra decide o teto desta task? A MESMA `sombraDecideOTeto` do núcleo (dist/loop.js, a do `proxima`, do lote, do painel e do Stop)
 * com `sombra.libera_teto` lido só de `origin/HEAD` (`lerConfigOrigin` pela ponte, `liberaTetoDeOrigin` no núcleo). Ponte que falha ou responde fora da forma ⇒ `false`: o dono decide, nunca por palpite.
 */
async function sombraDecideNoMod($, c, acao, m) {
  if (acao.motivo !== 'teto_rodadas' || typeof acao.task !== 'string') return false;
  try {
    const url = ('file://' + encodeURI(`${$.plugin.root}/gates/lib/config.mjs`)).replace(/#/g, '%23').replace(/\?/g, '%3F');
    const r = await $.process.run(['node', '-e', SCRIPT_ORIGEM], { cwd: c.cwd, stdin: JSON.stringify({ url, raiz: c.raiz }), timeoutMs: 5000 });
    if (r.exitCode !== 0) return false;
    const o = JSON.parse(r.stdout);
    if (o?.ok !== true) return false;
    const ord = nucleo.ordenar(m.eventos);
    return nucleo.sombraDecideOTeto(m.plano, ord.ok ? ord.eventos : m.eventos, acao.task, nucleo.liberaTetoDeOrigin(o.origin)) === true;
  } catch { return false; }
}

/** `parar` do núcleo (teto de rodadas, CI, teto de tokens, `nao_conseguiu`): grava `loop.parar` uma vez, com aviso. Sem pouso. */
async function pararDoNucleo($, c, acao, m) {
  if (acao.motivo === 'diario_invalido') { await avisarDiario($, 'sequência de eventos fora da tabela de transições'); return; }
  if (jaParou(m.eventos)) return;
  // GM-27 T10 (REQ-DNO-1): o `parar nao_conseguiu` (o órfão) chega aqui só pela ação do núcleo, que recebe `donos` e só a devolve para task `minha`, `minha_de_antes` ou `morta`; de outra dona viva, sem dona ou com a dona que não se leu (`donos` `{}`) o núcleo diz `esperar` ou `assumir`
  if (await sombraDecideNoMod($, c, acao, m)) return; // a pergunta à Sombra é ação permitida: o loop NÃO para (o Stop pede a pergunta)
  if (acao.motivo === 'nao_conseguiu') {
    // task em voo sem agente: o hand-back pode ainda não ter chegado; só para depois de N turnos sem evento novo
    espera = espera !== null && espera.dir === c.dir && espera.marca === m.marca ? { ...espera, n: espera.n + 1 } : { dir: c.dir, marca: m.marca, n: 1 };
    if (espera.n < TURNOS_ESPERA) return;
    espera = null;
  }
  const dados = acao.task === undefined ? { motivo: acao.motivo } : { motivo: acao.motivo, task: acao.task };
  await gravar($, c, { agente: 'orquestrador', tipo: 'loop.parar', dados });
  await avisar($, `gabarito: loop parado (${acao.motivo}${acao.task === undefined ? '' : `, task ${acao.task}`}). Nenhum pouso automático; veja o diário da entrega.`);
}

/**
 * T53, vigia: o pouso não pode depender de um `turn.complete` que talvez nunca venha (o turno acaba, a retomada termina antes dos 60 s e ninguém mais fala). O
 * runtime do mod TEM timer (`$.clock.after`/`every`, o mesmo do painel): enquanto ESTA sessão estiver em X ou acima com fronteira (veredito), a vigia reavalia a cada
 * 30 s com a MESMA decisão do fim de turno (`avaliar` + `decidir`): repete o pouso dentro do limite (I3) ou desiste. Para sozinha quando a sessão cai abaixo de X, ao
 * parar (`sem_pouso`) ou sem entrega. Só leitura/decisão que FALHA 20 vezes seguidas a derruba.
 */
const VIGIA_MS = 30_000;
let vigia = false;
let vigiaFalhas = 0;
function armarVigia($) {
  if (vigia) return;
  vigia = true;
  try {
    $.clock.after(VIGIA_MS, () => {
      vigia = false;
      vigiar($).then(() => { vigiaFalhas = 0; }).catch(() => { ocupado = false; vigiaFalhas += 1; if (vigiaFalhas < 20) armarVigia($); });
    });
  } catch { vigia = false; }
}
async function vigiar($) {
  if (ocupado) { armarVigia($); return; } // um pouso ou uma decisão em curso: olha de novo depois
  const { c } = await loopAtivo($);
  if (c === null) return;
  ocupado = true;
  let agendado = false;
  try {
    const r = await avaliar($, c);
    r.turnoAberto = turnoEmCurso !== null; // GM-38 T11: só a vigia decide no meio de um turno; o fim de turno decide com ele acabado
    agendado = await decidir($, c, r); // o `avaliar` arma a próxima vigia enquanto houver pouso pendente
  } finally {
    if (!agendado) ocupado = false;
  }
}

/**
 * I2 e I3: esta sessão, em X ou acima com 0 vivos, pousa A SI MESMA. As tentativas se contam no diário por fronteira, de qualquer sessão: a 4ª não existe
 * (`loop.parar {sem_pouso}` uma vez); a repetição espera 60 s da anterior (a vigia volta). `true` = um pouso foi agendado.
 * GM-38 T11 (#241): o pedido do CLI não conta nem espera; o /clear dele sai no fim do turno, nunca pela vigia no meio de um turno aberto (o orquestrador ainda escreve ou pergunta ao dono).
 */
async function pousarSeguro($, c, r) {
  if (r.eventos === null) return false;
  if (r.turnoAberto && ultimoPousoEhDoCli(r.eventos)) return false;
  // GM-26 T7: o pouso por conversa (suja ou base alta) conta SÓ os da própria sessão: três conversas de planejamento em dias diferentes não tiram a quarta
  const t = tentativasDoPouso(r.eventos, r.porSessao && r.sessao !== null ? r.sessao : undefined);
  if (t.n >= MAX_TENTATIVAS) { await pousoSemConfirmacao($, c, t.n); return false; } // depois do `loop.parar` o núcleo devolve `aprender` (pendência `parar`): não chega aqui de novo
  if (t.ultimoMs !== null && r.agora - t.ultimoMs < ESPERA_ENTRE_TENTATIVAS_MS) return false; // GM-32 T41: com a contagem zerada pela limpa confirmada (n = 0) a espera de 60 s entre dois pousos segue valendo
  return await iniciarPouso($, c, r.percent, r.x, t.n === 0 ? undefined : t.n + 1);
}

/**
 * `true` quando o pouso pode seguir com a base alta repetida: a regra do `loop.mjs` (`acaoDoContexto`) devolve `pousar` (base < limite: a conversa nova nasce abaixo do limite). Qualquer outra ação (integrar,
 * correção, revisão, `parar contexto_base_alto`) é o que o dono lê e o mod não limpa de novo. A regra não carregar NÃO vira pouso nem silêncio: 1 aviso com a causa e nenhum /clear.
 */
async function baseAltaDeixaPousar($, c, r) {
  const { acao, causa } = await acaoDaBaseAltaRepetida($, c, r);
  if (acao === null) {
    await avisarUmaVez($, `gabarito: não consegui conferir a regra da base alta (${causa}); o mod não limpa de novo por base alta repetida. Consulte \`proxima\` pelo loop.mjs.`);
    return false;
  }
  if (acao.tipo === 'pousar') return true;
  await avisarUmaVez($, textoDaBaseAltaRepetida(acao, r.baseAlta));
  return false;
}

/** A ação que a regra do `loop.mjs` (`acaoDoContexto`) dá com a base alta repetida (a MESMA do `proxima`, do `iniciar` e do Stop), pelo processo node. Falha de qualquer parte ⇒ `{acao: null, causa}`. */
async function acaoDaBaseAltaRepetida($, c, r) {
  if (r.regraDaBaseAlta !== undefined) return r.regraDaBaseAlta; // 1 processo por decisão: o gate, o texto da negação e o pouso leem a mesma resposta
  const q = r.semTeto === null ? null : consultarRegraBaseAlta({ pluginRoot: $.plugin.root, acao: { tipo: 'pousar' }, semTeto: r.semTeto, baseAlta: r.baseAlta, config: r.config });
  let v = null;
  let causa = q === null ? 'a ação do núcleo sem a leitura no limite não foi calculada' : 'o processo que lê gates/scripts/loop.mjs falhou';
  if (q !== null) {
    try {
      const p = await $.process.run(q.argv, { cwd: c.cwd, stdin: q.stdin, timeoutMs: 5000 });
      if (p.exitCode === 0) v = JSON.parse(p.stdout);
    } catch { /* a causa acima fica */ }
  }
  r.regraDaBaseAlta = v?.ok !== true || typeof v.acao?.tipo !== 'string' ? { acao: null, causa } : { acao: v.acao, causa: '' };
  return r.regraDaBaseAlta;
}

/**
 * GM-26 T10 c3 (emenda 12, review r2 MAJOR 1, spec:134 e :142): com a base alta repetida em `parar` e base >= limite (a regra do `loop.mjs` devolve algo que não é `pousar`), o pouso da conversa anterior, da MESMA
 * fronteira, não nega o Agent que o `proxima` manda despachar: o revisor passa sempre (termina o que está em andamento) e o resto só quando a regra manda despachar (correção); task nova (`parar contexto_base_alto`) segue negada.
 * Base < limite ou a regra que não carrega: nada muda (o pouso pendente nega, como sempre).
 */
async function agenteLivreComBaseAltaRepetida($, c, r, revisor, sombra = false) {
  if (r.baseAlta?.situacao !== 'parar') return false;
  const { acao } = await acaoDaBaseAltaRepetida($, c, r);
  if (acao === null || acao.tipo === 'pousar') return false;
  // MINOR da GM-26: o despachar da regra pode trazer só o revisor; o implementador só passa com item `correcao` (task nova segue esperando)
  if (!sombra && !revisor && acao.tipo === 'despachar' && !(acao.itens ?? []).some((i) => i?.papel === 'correcao')) return false;
  return sombra || revisor || acao.tipo === 'despachar'; // a Sombra (GM-31 T10) passa sempre que a regra não manda pousar: nenhum pouso vem antes da pergunta
}

/**
 * GM-31 T10 (REQ-FIL-1, spec:166): o Agent da Sombra passa acima do limite de contexto só quando não há pouso possível: nenhum pouso desta fronteira por limpar (`pousoPendente`) e a ação do núcleo não é `pousar`, `esperar`, `retomar` nem `aprender`
 * (a pendência de aprendizado barra, e fechada ela o pouso vem; o pouso com a conversa do dono só existe com a ação `aprender`, que já nega aqui). Ação ausente (porta fechada, diário ilegível, núcleo sem resposta) é negada. Quem chega a este gate
 * por aqui, acima do limite e sem base alta repetida, é `despachar` e `parar` (o núcleo manda `integrar` e `concluir` sem negar o Agent: `negaDespacho`, pouso.ts:66); a base alta repetida passa por `agenteLivreComBaseAltaRepetida`.
 * Quem chama confere a pendência de aprendizado e o diário (`negaPorPendencia`) antes de soltar a Sombra. A pergunta que a Sombra ia responder não se perde: o item volta em `resolver` depois do pouso.
 */
function sombraPassa(r) {
  if (r.pousoPendente || r.acao === null) return false;
  const tipo = r.acao.tipo;
  return tipo !== 'pousar' && tipo !== 'esperar' && tipo !== 'retomar' && tipo !== 'aprender';
}

const TEXTO_SOMBRA_VOLTA = ' A pergunta à Sombra volta em `resolver` depois do /clear.';
const TEXTO_SOMBRA_VOLTA_SEM_CLEAR = ' A pergunta à Sombra volta em `resolver` quando a base alta se resolver.';
/** A negação do Agent; a da Sombra diz para onde a pergunta vai (`semClear`: o mod não vai limpar de novo, então não promete o /clear). */
const negacao = (texto, sombra, semClear) => ({ deny: texto + (!sombra ? '' : semClear ? TEXTO_SOMBRA_VOLTA_SEM_CLEAR : TEXTO_SOMBRA_VOLTA) });

/**
 * GM-31 T10 (MINOR da GM-26): com a base alta repetida e a regra do `loop.mjs` não mandando pousar (ou não carregando), o mod não limpa de novo: a negação não pode prometer o /clear. Só vale onde o texto
 * falaria em pouso: a ação `pousar` ou o pouso desta fronteira por limpar.
 */
async function semPousoPorBaseAlta($, c, r) {
  if (r.baseAlta?.situacao !== 'parar') return false;
  const { acao } = await acaoDaBaseAltaRepetida($, c, r);
  return acao === null || acao.tipo !== 'pousar';
}
const textoBaseAltaSemClear = (r) => `pouso: contexto em ${r.percent}% (X=${r.x}%), a conversa seguinte repetiu a base alta (${r.baseAlta.base} tokens, limite ${r.baseAlta.limite}): o mod não limpa de novo e nenhuma task nova sai até reduzir a base ou subir o limite. Não tente de novo: encerre o turno.`;

/**
 * GM-38 T11 (#241, REQ-POU-1): com a task no teto que a Sombra decide o núcleo responde `parar teto_rodadas`, nunca `pousar`. Com o pouso desta fronteira já pedido e a conversa ainda no limite (`pousoPendente`)
 * a limpeza acontece, e a pergunta à Sombra volta pelo `proxima` da conversa nova. `false` = segue `pararDoNucleo`, como antes. Pausa, agente vivo e task em voo não chegam aqui: o núcleo responde outra ação antes do teto.
 * O que o caminho do `pousar` confere em `decidir` ou recebe do núcleo é conferido aqui, na mesma ordem: mensagem do dono aberta na conversa suja (`aprender` antes, mesmo com o `decidido`), "agora não" do dono,
 * `decidido` ausente e base alta repetida.
 * O agente que já entregou e segue `waiting` na lista não prende o `pousar`, mas o núcleo responde `esperar` por ele antes do teto (o passo 9 conta `vivos`). Por isso o `esperar` é perguntado de novo só com os agentes
 * que prendem o pouso (`vivosPouso`). A 2ª resposta só diz se a limpeza cabe: `decidir` segue com a 1ª, e nenhum despacho, `loop.parar` ou aviso de parada sai dela.
 */
async function tetoDaSombraPousa($, c, acao, r) {
  if (!r.pousoPendente || r.turnoAberto) return false;
  if (r.suja && pendenciasAprendizado(r.mundo.plano, r.eventos).length > 0) return false;
  if (clearAdiado(r)) return false;
  const teto = acao.tipo === 'esperar' ? proximaAcao(r.mundo.plano, r.mundo.eventos, { ...r.sinais, vivos: r.sinais.vivosPouso }) : acao;
  if (!(await sombraDecideNoMod($, c, teto, r.mundo))) return false; // o teto do dono e qualquer outro motivo de `parar` não limpam
  if (r.exigeDecidida) { await avisarUmaVez($, TEXTO_DECIDIDO); return false; }
  return r.baseAlta?.situacao !== 'parar' || await baseAltaDeixaPousar($, c, r);
}

/** A decisão do fim de turno e da vigia, a mesma. `true` quando um pouso foi agendado (o `ocupado` fica preso até ele terminar). */
async function decidir($, c, r) {
  if (r.porta.acao === 'parar_nao_interativo') {
    // F1: `-p` não tem sessão onde rodar /clear nem `$.agent.list`; sem_pouso, nunca pousa.
    espera = null;
    await falharPouso($, c, 'nao_interativo');
    return false;
  }
  // GM-15 T12 (REQ-AUT-1): `retomar` é a task em voo sem agente. A reabertura do mod é a de `recuperarOrfas`; se ela não reabriu
  // (hand-back a caminho, negação pendente, `task.reaberta` que não grava), vale a regra de antes: N turnos sem evento novo ⇒ `nao_conseguiu`.
  const acao = r.acao?.tipo === 'retomar' ? { tipo: 'parar', motivo: 'nao_conseguiu', task: r.acao.task } : r.acao;
  if (acao === null || acao.tipo !== 'parar' || acao.motivo !== 'nao_conseguiu') espera = null;
  if (acao === null) return false;
  // GM-15 T35 (r.9): o dono disse "agora não" ao pedido de /clear deste pouso ⇒ o mod não repete o /clear até o contexto subir 10 p.p. (a regra única
  // `pedidoDeClear`, medida pela PRÓPRIA leitura do mod); o Agent segue negado pelo pouso pendente: o loop fica parado no teto
  if ((acao.tipo === 'pousar' || (acao.tipo === 'aprender' && r.pousarComDono)) && clearAdiado(r)) return false;
  if (acao.tipo === 'pousar' && r.exigeDecidida) { await avisarUmaVez($, TEXTO_DECIDIDO); return false; } // GM-26 T7: sem `conversa.decidida` o pouso da conversa suja não acontece
  // GM-26 T10 c2 (emenda 11, spec:139 e :142): base alta REPETIDA (`parar`, sem task entre as duas conversas): a regra do `loop.mjs` diz se o pouso resolve. Base >= limite: o mod não limpa de novo e mostra a ação do núcleo.
  if ((acao.tipo === 'pousar' || (acao.tipo === 'aprender' && r.pousarComDono)) && r.baseAlta?.situacao === 'parar' && !(await baseAltaDeixaPousar($, c, r))) return false;
  if (acao.tipo === 'pousar') return await pousarSeguro($, c, r);
  if (acao.tipo === 'aprender' && r.pousarComDono) return await pousarSeguro($, c, r); // T53 (52 c): a conversa do dono não segura o /clear
  if ((acao.tipo === 'parar' || acao.tipo === 'esperar') && await tetoDaSombraPousa($, c, acao, r)) return await pousarSeguro($, c, r);
  if (acao.tipo === 'parar') await pararDoNucleo($, c, acao, r.mundo);
  return false;
}

// ─────────────────────────────────────────────────────────────── GM-28 T6b (REQ-POU-4, #189): a conversa SEM loop, forma REDUZIDA
// A T0b mediu que o mod não enxerga comando em segundo plano nem pergunta aberta, então não limpa: só AVISA, com o motivo e o comando (`/clear`) para o dono. Nunca abre turno, limpa nem submete.
// A decisão é da T6 (`podeLimparSemLoop`); aqui só se lê o mundo e se fala. Cada conta (o aviso de limpar e o aviso de cada motivo que impede) vale 1 vez por conversa: a marca fica no store, chaveada
// pelo id da sessão (sobrevive a um reload do mod; o /clear troca o id e é outra conversa).
const MOTIVOS_QUE_FALAM = new Set(['agente_vivo', 'pausado', 'comando_em_segundo_plano', 'pergunta_aberta']);
const avisadosSemLoop = new Set();

/** O estado que `podeLimparSemLoop` lê: o que a ponte entregou (`semLoop`) mais os sinais do turno. `comandoEmSegundoPlano` e `perguntaAberta` o mod não lê (T0b): ficam ausentes e a decisão sai com `avisa`. */
export function estadoSemLoop(semLoop, sinais) {
  const s = semLoop !== null && typeof semLoop === 'object' ? semLoop : {};
  return { onboarding: s.onboarding, chave: s.chave, recusada: s.recusada, pausado: s.pausado, loopAtivo: false, ...sinais };
}

/** `true` se esta conta já foi dita nesta conversa (memória do módulo ou marca no store). Marca antes de falar: aviso que falha não se repete. Store fora do ar ⇒ vale a memória do módulo. */
async function jaAvisouSemLoop($, sessao, conta) {
  const chave = `semloop:${sessao}:${conta}`;
  if (avisadosSemLoop.has(chave)) return true;
  avisadosSemLoop.add(chave);
  try { if ((await $.store.get(chave)) !== undefined) return true; } catch { /* sem store: só a memória do módulo */ }
  try { await $.store.set(chave, true); } catch { /* idem */ }
  return false;
}

const pctTexto = (n) => n.toLocaleString('pt-BR', { maximumFractionDigits: 1 });

/** Há onde o dono digitar? Sessão interativa, ou o app desktop (o SDK começa não interativo e a tela aparece em `session.attach`: `$.session.surfaces()`, como o painel). Nunca lança. */
async function haOndeDigitar($) {
  if (interativo) return true;
  try { const l = await $.session.surfaces(); return Array.isArray(l) && l.length > 0; } catch { return false; }
}

async function avisarSemLoop($, semLoop, config) {
  try {
    if (semLoop === null || typeof semLoop !== 'object') return;
    if (!(await haOndeDigitar($))) return; // `-p`: ninguém digita /clear ali
    const sessao = await sessaoDoMod($);
    if (sessao === null) return;
    const l = leituraDoMod(sessao, await usoAtual($), conversa.base); // o percent CRU da leitura (sem veredito `contextoDaDecisao` o devolveria null) e a base já conhecida da conversa (REQ-TOK-1)
    if (l === null) return;
    const d = contextoDaDecisao([], sessao, l, await xAtual($), config !== null && typeof config === 'object' ? config : CONTEXTO_PADRAO);
    let lista;
    try { lista = await $.agent.list(); } catch { return; }
    if (!Array.isArray(lista)) return; // não saber quantos agentes vivem não é "0 vivos"
    const dec = podeLimparSemLoop(estadoSemLoop(semLoop, { percent: l.percent, x: d.x, agentesVivos: vivosDe(lista), turnoEncerrado: true }));
    const limpar = dec.limpa === true || dec.avisa === true; // só `limpa` nunca avisaria: faltam os 2 sinais do mod
    const conta = limpar ? 'limpar' : MOTIVOS_QUE_FALAM.has(dec.motivo) ? `motivo:${dec.motivo}` : null;
    if (conta === null || await jaAvisouSemLoop($, sessao, conta)) return;
    const cabeca = `gabarito: esta conversa não tem loop e o contexto está em ${pctTexto(l.percent)} % (limite ${pctTexto(d.x)} %).`;
    await avisar($, limpar
      ? `${cabeca} O gabarito não limpa sem loop. Confira se há comando em segundo plano ou pergunta em aberto; se não houver, guarde antes o que precisar continuar (a conversa se perde) e digite /clear para seguir numa conversa nova.`
      : `${cabeca} ${dec.motivo === 'pausado' ? 'Não limpa: há pausa (.harness/PAUSAR)' : dec.diz}.`);
  } catch { /* o aviso nunca derruba o turno */ }
}

/** `true` quando um pouso foi agendado (o `ocupado` fica preso até ele terminar). */
async function aoCompletarTurno($) {
  const { c, falha, semLoop, contexto: cfg } = await loopAtivo($);
  await avisarLeitura($, falha);
  if (c === null) {
    espera = null;
    await avisarSemLoop($, semLoop, cfg); // GM-28 T6b: sem loop o mod só avisa; nunca abre turno, limpa nem submete (leitura que falhou não traz `semLoop`: nada a dizer)
    return false;
  }
  return await decidir($, c, await avaliar($, c));
}

/**
 * D1: `Agent` negado não pode deixar `task.iniciada` para trás. No fim normal do turno, ANTES de decidir, com vivos = 0 reabre
 * (origem `retomada`) as `min(negados, em voo)` tasks: a que não é de revisor primeiro, a iniciada por último. Com agente vivo
 * não há como saber qual task é de quem, então a negação FICA (inclusive em Esc, erro e `/clear`; `session.start` não zera).
 * Só zera depois de `tasksDoNegado` dar ok (diário, plano e lista legíveis) com vivos = 0. As iniciadas depois da última
 * negação (`negadoAte`) vão atrás na ordem: são despachos aceitos, não a negada. Reabertura que falha avisa e não insiste. Núcleo intacto.
 */
async function desfazerNegados($) {
  if (negados === 0) return;
  const { c } = await loopAtivo($);
  if (c === null) return;
  const l = await ponte($, { op: 'ler', dir: c.dir, cwd: c.cwd });
  const p = await ponte($, { op: 'plano', dir: c.dir, raiz: c.raiz, cwd: c.cwd });
  if (l.ok !== true || p.ok !== true) return;
  let lista = null;
  try { lista = await $.agent.list(); } catch { return; }
  lembrarRunning(runningVisto, lista, agoraDe(l));
  if (!Array.isArray(lista) || vivosDe(lista) > 0) return;
  const r = tasksDoNegado(p.plano, l.eventos, negados, 0, negadoAte);
  if (!r.ok) return; // plano ou diário ilegível para a regra: a negação FICA
  // GM-27 T10 (REQ-DNO-1): só as tasks de que o mod é dona (ou cuja dona morreu); sem ler a dona a negação FICA
  const donos = r.tasks.length === 0 ? {} : await lerDonos($, c, p.plano, l.eventos);
  if (donos === null) return;
  negados = 0;
  for (const task of r.tasks.filter((t) => podeGravarPor(donos, t))) {
    // GM-26 T7 (REQ-POU-1): `despacho.negado` ANTES da `task.reaberta` que ele perdoa (com o `ts` depois, a retomada gasta e o loop para em `nao_conseguiu`): o agente dessa task nunca existiu.
    if (!(await gravar($, c, { agente: 'orquestrador', tipo: 'despacho.negado', dados: { task } }))) {
      await avisar($, `gabarito: não consegui gravar despacho.negado da task ${task}; o pouso não acontece. Rode reabrir ${task} pelo loop.mjs.`);
      return;
    }
    if (!(await gravar($, c, { agente: 'orquestrador', tipo: 'task.reaberta', dados: { task, origem: 'retomada' } }))) {
      await avisar($, `gabarito: não consegui gravar task.reaberta da task ${task}; o pouso não acontece. Rode reabrir ${task} pelo loop.mjs.`);
      return;
    }
  }
}

/**
 * REQ-LOOP-5, task em voo sem agente (Q-T13F D1): `iniciar` sem `Agent` (um hand-back entrou entre os dois). No fim normal do turno, com
 * vivos = 0, sem hand-back a caminho, sem pausa e sem `parar`, pergunta ao núcleo (Q-T13G) e segue a resposta dele, sem conta própria:
 * - `retomar` ⇒ reabre a task que o núcleo nomeou (origem `retomada`) e abre um turno, sem pousar nele. GM-15 T12 (REQ-AUT-1) e GM-34 T1 (REQ-TET-2): a retomada
 *   é de 1 vez por trecho sem progresso, contada pelo núcleo no diário inteiro (`orfaComRetomadaGasta`): `task.concluida` sem motivo, `review.veredito` da task e a reentrega (`concluir --motivo`) por `gate` com sha diferente do que o último revisor recebeu (há commit que ele não viu; GM-35 T7, REQ-TET-2) devolvem a vez; `liberar`, `task.iniciada` e a reentrega nas outras formas não a devolvem.
 * - `parar nao_conseguiu` de uma task em voo (a 2ª órfã) ⇒ grava `loop.parar {nao_conseguiu, task}` e avisa; nunca reabre de novo.
 * - `parar` com outro motivo ⇒ grava esse `parar` e não reabre nem abre turno.
 * Qualquer outra ação, leitura ruim ou `task.reaberta` que não grava: não reabre e devolve `false` (o núcleo decide, como antes).
 * `true` = o mod agiu e o turno não decide mais nada.
 */
async function recuperarOrfas($) {
  const { c } = await loopAtivo($);
  if (c === null || terminados > recebidos) return false;
  const m = await lerMundo($, c); // diário, plano, config, teto, vivos e pausa; qualquer dúvida ⇒ `null`
  if (m === null || m.pausado || m.vivos > 0 || jaParou(m.eventos)) return false;
  const voo = tasksEmVoo(m.plano, m.eventos);
  if (!voo.ok || voo.tasks.length === 0) return false;
  // Q-T13G: o núcleo manda. `percent: null` (sem o (5b), que trocaria o motivo por `nao_conseguiu`), vivos 0, tokens e teto reais.
  // `parar` com motivo diferente de `nao_conseguiu` ⇒ grava esse `parar` e não reabre nem abre turno. Núcleo que lança ⇒ não reabre.
  let acao = null;
  try {
    acao = proximaAcao(m.plano, m.eventos, {
      slots: m.slots, percent: null, x: await xAtual($), pausado: false, vivos: 0, tokens: m.tokens, tetoTokens: m.tetoTokens, podePousar: true, ...sinaisDaDona(m),
    });
  } catch {
    await avisarDiario($, 'o núcleo do loop falhou');
    return false;
  }
  if (acao.tipo === 'parar' && acao.motivo !== 'nao_conseguiu') {
    espera = null;
    await pararDoNucleo($, c, acao, m);
    return true;
  }
  if (acao.tipo === 'parar' && voo.tasks.includes(acao.task)) {
    // REQ-AUT-1 e REQ-TET-2: a retomada deste trecho sem progresso já foi gasta (o núcleo conta); a 2ª morte no mesmo trecho para, sem reabrir.
    const gravou = await gravar($, c, { agente: 'orquestrador', tipo: 'loop.parar', dados: { motivo: 'nao_conseguiu', task: acao.task } });
    espera = null;
    await avisar($, gravou
      ? `gabarito: loop parado (nao_conseguiu, task ${acao.task}): em voo sem agente de novo depois da retomada. Nenhum pouso automático; veja o diário da entrega.`
      : `gabarito: a task ${acao.task} ficou em voo sem agente de novo depois da retomada e não consegui gravar loop.parar. O loop não segue sozinho; veja o diário da entrega.`);
    return false;
  }
  if (acao.tipo !== 'retomar' || !voo.tasks.includes(acao.task)) return false;
  if (!(await gravar($, c, { agente: 'orquestrador', tipo: 'task.reaberta', dados: { task: acao.task, origem: 'retomada' } }))) {
    await avisar($, `gabarito: não consegui gravar task.reaberta da task ${acao.task}; nenhum turno aberto. Rode reabrir ${acao.task} pelo loop.mjs.`);
    return false;
  }
  espera = null;
  if (!abrirTurno($, PROMPT_RECUPERACAO)) await avisar($, `gabarito: ${acao.task} reaberta, mas não consegui agendar o turno do loop. Digite uma mensagem para continuar.`);
  return true;
}

/**
 * GM-26 T7 (REQ-POU-1): o fim normal do 1o turno depois de um /clear (ou de um início sem conversa anterior). Com `proxima` rodado nele e tokens lidos, esse contexto é a BASE: grava `base.<sessao>.json` (e reescreve a leitura
 * sem `aguardando`, nessa ordem) e a espera. Sem `proxima`, a conversa é suja (a medida não é base). Nos dois casos `aguardando` acaba; sem tokens no motor (desktop) não há base nem conversa suja.
 * Base alta (a folga até o limite não chega) numa conversa sem evento de task: grava 1 `contexto.base_alta`; com task, a medida sai inflada pelo trabalho e vale o limite.
 */
async function fecharPrimeiroTurno($) {
  await atualizarConversa($, null);
  if (!conversa.aguardando) return;
  const uso = await usoAtual($);
  const medida = uso.tokens !== null && uso.janela !== null;
  let base = null;
  if (conversa.aguardando && conversa.viuProxima) {
    if (medida) {
      base = uso.tokens;
      conversa.base = base;
      await publicarBase($, { tokens: uso.tokens, janela: uso.janela, percent: uso.percent ?? undefined });
    }
  }
  conversa.aguardando = false;
  marcarAguardando(conversa.id, false);
  if (base === null) await publicarLeitura($); // sem base a leitura segue sem `aguardando`: quem a lê deixa de ver "medindo"
  if (base !== null) await registrarBaseAlta($, uso, base);
  if (base !== null) await registrarLimpeza($, uso, base);
}

const TEXTO_LIMPA_NAO_GRAVOU = 'gabarito: a conversa nova mediu uma base abaixo do limite, mas não consegui gravar sessao.limpa; as tentativas do pouso seguem contando como antes.';

/**
 * GM-32 T41 (REQ-POU-1, spec :140-142): o /clear só está confirmado pela BASE, medida no fim normal do 1º turno depois dele (`fecharPrimeiroTurno`: Esc, erro e recusa não medem, e a leitura do meio do turno é parcial).
 * Base abaixo do mesmo `x` que `pousoPendente` usa e sem base alta (`limpezaConfirmada`, `pouso-pendente.ts`) ⇒ grava `sessao.limpa {via: 'mod'}`, que zera as tentativas do pouso (`tentativasDoPouso`). Base alta não grava: o laço
 * de /clear com a conversa ainda alta segue contando e para em `sem_pouso`. Não gravou: avisa e segue (as tentativas contam como antes).
 */
async function registrarLimpeza($, uso, base) {
  const { c } = await loopAtivo($);
  if (c === null) return;
  const xPct = await xAtual($);
  const config = await configDoContexto($, c.cwd, c.raiz);
  const percent = uso.percent ?? Math.min(100, ((uso.tokens ?? 0) * 100) / (uso.janela ?? 1));
  const leitura = { sessao: conversa.id ?? '', percent, fonte: 'mod', emMs: Date.now(), tokens: uso.tokens, janela: uso.janela, base };
  if (!limpezaConfirmada(leitura, xPct, config)) return;
  if (!(await gravar($, c, { agente: 'orquestrador', tipo: 'sessao.limpa', dados: { via: 'mod' } }))) await avisarUmaVez($, TEXTO_LIMPA_NAO_GRAVOU);
}

async function registrarBaseAlta($, uso, base) {
  const { c } = await loopAtivo($);
  if (c === null || conversa.tasksAntes === null) return;
  const l = await ponte($, { op: 'ler', dir: c.dir, cwd: c.cwd });
  if (l.ok !== true || !Array.isArray(l.eventos)) return;
  if (contaTasks(l.eventos) > conversa.tasksAntes) return; // houve trabalho nesta conversa: a medida inclui o trabalho, vale o limite
  if (l.eventos.some((e) => e?.tipo === 'contexto.base_alta' && e.sessao === conversa.id)) return;
  const xPct = await xAtual($);
  const config = await configDoContexto($, c.cwd, c.raiz);
  const alta = limiteDoContexto({ tokens: uso.tokens, janela: uso.janela, percent: uso.percent, base }, xPct, config).baseAlta;
  if (alta === null) return;
  await gravar($, c, { agente: 'orquestrador', tipo: 'contexto.base_alta', dados: { base: alta.base, limite: alta.limite, janela: alta.janela } });
}

/** `proxima` rodado pelo orquestrador (Bash sem `agentId`, `loop.mjs` e `proxima` no comando): marca o turno (nunca mede: a leitura de agora é parcial, F42) e, em conversa `aguardando`, grava a leitura `aguardando` e ESPERA a escrita (N2). */
async function aoChamarProxima($) {
  const { c } = await loopAtivo($);
  if (c === null) return;
  const l = await ponte($, { op: 'ler', dir: c.dir, cwd: c.cwd });
  await atualizarConversa($, l.ok === true && Array.isArray(l.eventos) ? l.eventos : null);
  if (!conversa.aguardando) { await publicarLeitura($); return; } // GM-31 T10 (REQ-SES-1): a leitura vence em 120 s; todo `proxima` do orquestrador a regrava, não só o do 1o turno
  conversa.viuProxima = true;
  if (conversa.tasksAntes === null && l.ok === true && Array.isArray(l.eventos)) conversa.tasksAntes = contaTasks(l.eventos);
  await publicarLeitura($);
}

/** GM-11 T9: modelo que respondeu o turno (`usage.model`); vazio, `<synthetic>` ou fora do padrão ⇒ `null`. A chave sempre vai. */
const modeloDe = (usage) => (typeof usage?.model === 'string' && usage.model !== '' && !usage.model.startsWith('<') ? usage.model : null);

async function medir($, e) {
  if (typeof e.agentId !== 'string' || !ID_RE.test(e.agentId)) return;
  const base = dadosMedicao(e.usage);
  if (base === null) return;
  const dados = { ...base, modelo: modeloDe(e.usage) };
  const { c, falha } = await loopAtivo($);
  await avisarLeitura($, falha);
  if (c === null) return;
  await gravar($, c, { agente: `subagent:${e.agentId}`, tipo: 'custo.medicao', dados }, { unicoPorAgente: true });
}

/** REQ-OBS-1: com mod o orquestrador é medido, um `custo.medicao` por turno (o `usage()` zera no /clear; o total vive no diário). */
async function medirOrquestrador($, e) {
  const base = dadosMedicao(e.usage);
  if (base === null) return;
  const dados = { ...base, modelo: modeloDe(e.usage) };
  const { c, falha } = await loopAtivo($);
  await avisarLeitura($, falha);
  if (c === null) return;
  await gravar($, c, { agente: 'orquestrador', tipo: 'custo.medicao', dados });
}

/**
 * Pouso pendente (REQ-LOOP-5): o Stop não pode bloquear o turno que vai pousar. Grava `.harness/pouso-pendente.json {entrega, linhas}`,
 * `linhas` = eventos de progresso, a mesma contagem do contador do Stop. Falhar em gravar não muda o deny (o Stop cai na regra normal).
 */
async function marcarPousoPendente($, c, eventos) {
  try {
    // Fonte única com o Stop (gates/src/fila.ts): a lista de progresso mais o que a fila move. Função ausente ou que lança: o `catch` abaixo não grava (contagem falsa liberaria parada indevida); o deny segue.
    const entrega = c.dir.split('/').filter(Boolean).at(-1);
    const linhas = nucleo.linhasDeProgresso(eventos);
    await $.fs.write(`${c.raiz}/.harness/pouso-pendente.json`, JSON.stringify({ entrega, linhas }) + '\n');
  } catch { /* o deny segue */ }
}

async function pausar($) {
  const repo = await $.session.repo();
  const raiz = repo?.root ?? (await $.session.root());
  return `${raiz}/.harness/PAUSAR`;
}

async function comandoPausa($, acao) {
  const c = await contexto($);
  const registrar = async (estado) => (c !== null && (await gravar($, c, { agente: 'orquestrador', tipo: 'loop.pausa', dados: { estado } })));
  let arquivo;
  try { arquivo = await pausar($); } catch { return { text: 'Falhou: não achei a raiz do repositório. Nada foi alterado.' }; }
  if (acao === 'pausar') {
    try {
      // GM-32 T16 (REQ-GRD-3): o mod é o dono pausando; a guarda lê `{autor, motivo, em}` e só a pausa do orquestrador deixa a Sombra rodar
      await $.fs.write(arquivo, `${JSON.stringify({ autor: 'dono', motivo: 'pausado pelo dono', em: new Date(await $.clock.now()).toISOString() })}\n`);
      if ((await $.fs.exists(arquivo)) !== true) throw new Error('não apareceu');
    } catch {
      return { text: `Falhou: não consegui gravar ${arquivo}. O loop NÃO está pausado.` };
    }
    const gravou = await registrar('pausado');
    return { text: `Pausado: ${arquivo} gravado; nenhum despacho novo. /gabarito retomar continua.${gravou ? '' : ' O diário não gravou loop.pausa.'}` };
  }
  try {
    if ((await $.fs.exists(arquivo)) !== true) return { text: 'Não estava pausado: .harness/PAUSAR não existe. Nada foi alterado.' };
    const r = await $.process.run(['node', '-e', 'require("node:fs").unlinkSync(process.argv[1])', arquivo]);
    if (r.exitCode !== 0 || (await $.fs.exists(arquivo)) === true) throw new Error('continua');
  } catch {
    return { text: `Falhou: não consegui remover ${arquivo}. O loop continua pausado.` };
  }
  const { c: loop, falha } = await loopAtivo($); // sem entrega com plano não há loop a recomeçar; não conseguir ler NÃO é isso
  const r = falha !== null
    ? { abrir: false, texto: `Não reabri nada nem abri turno: não consegui ler se há loop (${falha}). O loop não recomeça sozinho.` }
    : loop === null ? { texto: '', abrir: false } : await recomecarLoop($, loop);
  const gravou = await registrar('retomado');
  const aviso = gravou ? '' : ' O diário não gravou loop.pausa.';
  let texto = `Retomado: ${arquivo} removido.${aviso} ${r.texto}`.trim();
  if (r.abrir && !abrirTurno($)) texto += ' Não consegui agendar o turno: o loop não voltou sozinho.';
  return { text: texto };
}

/**
 * Depois de remover PAUSAR (tabela de transições de `/gabarito retomar`, T15): com vivos 0 reabre cada task em voo (origem
 * `retomada`, o que `proxima` não faz sozinho) e abre um turno. Vivos > 0, vivos não medidos, plano ou diário ilegível, ou
 * reabertura que falhou: não reabre mais nada e não abre turno (nunca dois implementadores na mesma worktree); a causa vai no texto.
 */
async function recomecarLoop($, c) {
  let lista = null;
  try { lista = await $.agent.list(); } catch { lista = null; }
  if (!Array.isArray(lista)) return { abrir: false, texto: 'Não reabri nada nem abri turno: agentes vivos não medidos (agent.list falhou). O loop não recomeça sozinho.' };
  const l = await ponte($, { op: 'ler', dir: c.dir, cwd: c.cwd });
  if (l.ok !== true || !Array.isArray(l.eventos)) {
    return { abrir: false, texto: `Não reabri nada nem abri turno: diário ilegível (${typeof l.erro === 'string' ? l.erro : 'leitura falhou'}). O loop não recomeça sozinho.` };
  }
  const p = await ponte($, { op: 'plano', dir: c.dir, raiz: c.raiz, cwd: c.cwd });
  if (p.ok !== true || p.plano === null || typeof p.plano !== 'object') {
    return { abrir: false, texto: `Não reabri nada nem abri turno: plano ilegível (${typeof p.erro === 'string' ? p.erro : 'leitura falhou'}). O loop não recomeça sozinho.` };
  }
  lembrarRunning(runningVisto, lista, agoraDe(l));
  if (vivosDe(lista) > 0) return { abrir: false, texto: 'Agentes vivos terminam o que fazem; a notificação deles retoma o loop. Nada foi reaberto e nenhum turno foi aberto.' };
  const voo = tasksEmVoo(p.plano, l.eventos);
  if (!voo.ok) return { abrir: false, texto: `Não reabri nada nem abri turno: ${voo.motivo}. O loop não recomeça sozinho.` };
  // GM-27 T10 (REQ-DNO-1): reabre só a task de que esta sessão é dona (ou cuja dona morreu); a de outra dona viva e a sem dona ficam como estão (o `proxima` diz o que fazer)
  const donos = voo.tasks.length === 0 ? {} : await lerDonos($, c, p.plano, l.eventos);
  if (donos === null) return { abrir: false, texto: `Não reabri nada nem abri turno: ${TEXTO_DONOS_FALHOU}` };
  const minhas = voo.tasks.filter((t) => podeGravarPor(donos, t));
  const alheias = voo.tasks.filter((t) => !minhas.includes(t));
  for (const task of minhas) {
    if (!(await gravar($, c, { agente: 'orquestrador', tipo: 'task.reaberta', dados: { task, origem: 'retomada' } }))) {
      return { abrir: false, texto: `Não consegui gravar task.reaberta da task ${task}: parei sem abrir turno. Rode reabrir ${task} pelo loop.mjs.` };
    }
  }
  const n = minhas.length;
  const deOutra = alheias.length === 0 ? '' : ` Ficaram como estão ${alheias.join(', ')}: a dona é de outra sessão ou não há dona (veja o \`proxima\`).`;
  if (n === 0 && alheias.length > 0) return { abrir: false, texto: `Não reabri nada nem abri turno.${deOutra}` };
  return { abrir: true, texto: (n === 0 ? 'Nenhuma task em voo; abrindo o turno do loop.' : `${n} task(s) reaberta(s) (${minhas.join(', ')}); abrindo o turno do loop.`) + deOutra };
}

/** Agenda o `prompt.submit` fora do handler do comando (mesmo padrão do pouso, S7). `false` se não deu para agendar; falha do envio vai à tela. */
function abrirTurno($, texto = PROMPT_RETOMADA) {
  try {
    $.clock.after(0, () => {
      Promise.resolve($.prompt.submit({ text: texto }))
        .then((s) => { if (s === null || typeof s !== 'object' || s.drop !== undefined) throw new Error('recusado'); })
        .catch(() => avisar($, 'gabarito: o turno da retomada não abriu; o loop não voltou sozinho. Digite uma mensagem para continuar.'));
    });
    return true;
  } catch {
    return false;
  }
}

// FIEL-2 a, plano B do S8 (não medido): o mesmo texto dentro de 120 s é a mesma mensagem, haja ou não `turn.complete` no meio (a fila do
// motor pode disparar `prompt.submit` de novo depois dele). Só em memória; o texto nunca é gravado. Passou de 120 s ⇒ grava de novo.
const JANELA_MENSAGEM_MS = 120_000;
const mensagensVistas = new Map(); // texto -> instante do último registro
const MAX_MENSAGENS_VISTAS = 64;
/** `true` quando o texto não foi visto nos últimos 120 s (não marca: quem grava confirma com `marcarMensagem`). */
function primeiraDaJanela(texto, agora) {
  const t = mensagensVistas.get(texto);
  return t === undefined || !(agora - t < JANELA_MENSAGEM_MS);
}
function marcarMensagem(texto, agora) {
  if (mensagensVistas.size >= MAX_MENSAGENS_VISTAS && !mensagensVistas.has(texto)) {
    for (const [k, t] of mensagensVistas) if (!(agora - t < JANELA_MENSAGEM_MS)) mensagensVistas.delete(k);
    if (mensagensVistas.size >= MAX_MENSAGENS_VISTAS) mensagensVistas.clear();
  }
  mensagensVistas.set(texto, agora);
}

let mensagemAvisada = null; // causa do último aviso de mensagem do dono não registrada (não repete)
async function avisarMensagem($, causa) {
  if (mensagemAvisada === causa) return;
  mensagemAvisada = causa;
  await avisar($, `gabarito: mensagem do dono não registrada (${causa}); o gatilho de aprendizado desta mensagem não abre.`);
}

/** REQ-APR-2: grava `dono.mensagem` (só hash e tamanho; a ponte calcula). Nunca bloqueia nem altera o prompt; falha avisa. */
async function registrarMensagemDoDono($, texto) {
  let causa = null;
  let gravou = false;
  try {
    const { c, falha } = await loopAtivo($);
    await avisarLeitura($, falha);
    if (c === null) { mensagensVistas.delete(texto); return; }
    const r = await ponte($, { op: 'mensagem', dir: c.dir, cwd: c.cwd, texto });
    if (r.ok !== true) causa = typeof r.erro === 'string' ? r.erro : 'ponte falhou';
    else gravou = true;
  } catch {
    causa = 'erro inesperado';
  }
  if (!gravou) mensagensVistas.delete(texto); // a reserva só vale com a gravação feita: o mesmo texto digitado de novo é tentado de novo
  if (causa !== null) await avisarMensagem($, causa);
}

/**
 * Porta `permitir` (inclui `percent` ausente): o núcleo não roda, então a pendência de aprendizado é lida aqui. Texto de negação, ou `null`
 * quando não há pendência. Dúvida (leitura, plano, ordem do diário ou núcleo de pendências) NEGA: com loop ativo o mod não presume que está tudo certo.
 */
async function negaPorPendencia($, c) {
  const l = await ponte($, { op: 'ler', dir: c.dir, cwd: c.cwd });
  if (l.ok !== true || !Array.isArray(l.eventos)) return textoPendenciaNaoVerificada(typeof l.erro === 'string' ? l.erro : 'leitura falhou');
  const p = await ponte($, { op: 'plano', dir: c.dir, raiz: c.raiz, cwd: c.cwd });
  if (p.ok !== true || p.plano === null || typeof p.plano !== 'object') return textoPendenciaNaoVerificada(typeof p.erro === 'string' ? p.erro : 'plano ilegível');
  const voo = tasksEmVoo(p.plano, l.eventos); // diário fora de ordem, fora da tabela ou task fora do plano: `pendenciasAprendizado` devolveria [] e passaria
  if (!voo.ok) return textoPendenciaNaoVerificada(voo.motivo);
  let pendencias;
  try { pendencias = pendenciasAprendizado(p.plano, l.eventos); } catch { return textoPendenciaNaoVerificada('núcleo de pendências falhou'); }
  const barram = pendenciasQueBarram(pendencias); // FIEL-2 b: a conversa (`dono`) não barra o despacho
  return barram.length > 0 ? textoPendencia(barram) : null;
}

// ─────────────────────────────────────────────────────────────── GM-32 T46 (REQ-POU-1, emenda 8): recarregar o plugin depois de um update
// Depois de `claude plugin update` a sessão segue com o plugin ANTIGO até o dono digitar /reload-plugins. Medido (docs/aprendizados/gm32-spike-reload.md): `$.command.run({ command: 'reload-plugins' })` não lança,
// recarrega skills, agents e hooks, e o store persiste. O código do PRÓPRIO mod pode não recarregar por ele (módulo "unchanged"): a carregada segue velha e o mod pede uma sessão nova (GM-36 T3).
// Medido na #165 (2.1.358, 2026-12-26): quando algum arquivo do mod tem o texto de importação dinâmica, até em comentário, o módulo é recriado em TODO reload e a memória dele zera:
// por isso a marca da recarga mora no `$.store` (por processo e por versão, em gates/src/recarga.ts) e nenhum arquivo do fecho do mod traz esse texto (gates/test/mod-sem-import.test.mjs).
// A versão carregada é a do `plugin.json` na raiz que a sessão carregou (`$.plugin.root`); a instalada, a do `installed_plugins.json` do Claude (a mesma pasta de cache da raiz carregada). Fora do cache (`--plugin-dir`) não há o que comparar.
const VERSAO_RE = /^[0-9A-Za-z.+-]{1,40}$/;
export const SCRIPT_VERSOES = `/*gabarito:versao*/
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { raiz, cwd } = JSON.parse(fs.readFileSync(0, 'utf8'));
const ler = (d) => { try { const v = JSON.parse(fs.readFileSync(path.join(d, '.claude-plugin', 'plugin.json'), 'utf8')).version; return typeof v === 'string' ? v : null; } catch { return null; } };
const real = (d) => { try { return fs.realpathSync(d); } catch { return null; } };
let instalada = null;
try {
  const reg = JSON.parse(fs.readFileSync(path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'plugins', 'installed_plugins.json'), 'utf8')).plugins ?? {};
  const minha = real(cwd), doProjeto = [], doUsuario = [];
  for (const [k, lista] of Object.entries(reg)) {
    if (!k.startsWith('gabarito-mestre@') || !Array.isArray(lista)) continue;
    for (const e of lista) {
      if (typeof e?.installPath !== 'string' || path.dirname(e.installPath) !== path.dirname(raiz)) continue;
      if (e.scope === 'project') { if (minha !== null && typeof e.projectPath === 'string' && real(e.projectPath) === minha) doProjeto.push(e); }
      else if (e.scope === 'user') doUsuario.push(e);
      else doUsuario.push(null);
    }
  }
  const vale = doProjeto.length > 0 ? doProjeto : doUsuario;
  if (vale.length === 1 && vale[0] !== null) instalada = ler(vale[0].installPath) ?? (typeof vale[0].version === 'string' ? vale[0].version : null);
} catch {}
const carregada = ler(raiz);
// O processo (GM-36 T3): o pai deste node é o Claude Code (medido: 1 por processo, com 3 sessões). Só quando as versões diferem: é a única hora em que a marca da recarga precisa dele.
// O texto do início depende do idioma e do fuso do ambiente: o \`ps\` roda com LC_ALL=C e TZ=UTC, como em gates/src/vaga.ts. Sem processo legível, \`processo\` fica nulo.
let processo = null;
if (carregada !== null && instalada !== null && carregada !== instalada) {
  try {
    const inicio = require('node:child_process').execFileSync('ps', ['-o', 'lstart=', '-p', String(process.ppid)], { encoding: 'utf8', env: { PATH: process.env.PATH || '/usr/bin:/bin', LC_ALL: 'C', TZ: 'UTC' }, timeout: 1500, stdio: ['ignore', 'pipe', 'ignore'] }).trim().replace(/\\s+/g, ' ');
    if (/^[A-Z][a-z]{2} [A-Z][a-z]{2} \\d{1,2} \\d\\d:\\d\\d:\\d\\d \\d{4}$/.test(inicio)) processo = { ppid: process.ppid, inicio };
  } catch {}
}
process.stdout.write(JSON.stringify({ carregada, instalada, processo }) + '\\n');`;

/** `{ carregada, instalada, processo }` quando as duas versões são legíveis e na forma (o processo, nulo se não leu); senão `null` (ponte muda, forma estranha, entrada ambígua). */
async function lerVersoes($) {
  try {
    const r = await $.process.run(['node', '-e', SCRIPT_VERSOES], { stdin: JSON.stringify({ raiz: $.plugin.root, cwd: await $.session.root() }), timeoutMs: 3000 });
    if (r.exitCode !== 0) return null;
    const o = JSON.parse(r.stdout);
    if (typeof o?.carregada !== 'string' || typeof o?.instalada !== 'string') return null;
    if (!VERSAO_RE.test(o.carregada) || !VERSAO_RE.test(o.instalada)) return null;
    return { carregada: o.carregada, instalada: o.instalada, processo: lerProcesso(o.processo) };
  } catch { return null; }
}

/** Livre para recarregar: nada em voo e nenhum pouso pendente. Sem entrega (sem loop) não há o que prender; dúvida de leitura (diário, plano, store, fs) ADIA. */
async function livreParaRecarregar($, c) {
  if (c === null) return true;
  try {
    if ((await $.store.get(chaveDe(c.dir))) !== undefined) return false; // pouso em andamento
    if ((await $.fs.exists(`${c.raiz}/.harness/pouso-pendente.json`)) !== false) return false; // pouso pedido ao orquestrador e ainda não feito
    const l = await ponte($, { op: 'ler', dir: c.dir, cwd: c.cwd });
    const p = await ponte($, { op: 'plano', dir: c.dir, raiz: c.raiz, cwd: c.cwd });
    if (l.ok !== true || !Array.isArray(l.eventos) || p.ok !== true) return false;
    const voo = tasksEmVoo(p.plano, l.eventos);
    return voo.ok && voo.tasks.length === 0;
  } catch { return false; }
}

// GM-36 T3 (REQ-MIU-1, #165): a decisão mora em `gates/src/recarga.ts` (puro, testado em gates); aqui só se lê o mundo (versões, processo, store, hora) e se executa o passo.
// A marca (`recarga:<ppid>@<início do processo>:<versão instalada>`) é gravada no `$.store` ANTES do reload e relida: o store é o único estado que atravessa o módulo recriado
// (a memória do mod zera a cada reload enquanto o texto de importação dinâmica estiver em algum arquivo dele). Não gravou, ou não há processo legível ⇒ 0 reload e 1 aviso que pede /reload-plugins.
// Dentro do mesmo módulo (= o mesmo processo; o pid não muda) o reload de uma versão sai 1 vez, mesmo que a marca suma do store ou que o início do processo (`ps lstart`) mude: vale a memória do módulo, `pedida:<ppid>:<versão>`.
// Limites declarados: (1) a marca vale 30 dias (ao gravar uma marca nova saem as mais velhas); sessão aberta há mais tempo pode perder a marca e, se o módulo for recriado, pedir 1 reload a mais; o mesmo se a marca sumir do store ou o início do processo mudar e DEPOIS o módulo for recriado (o aviso pela memória do módulo não regrava a marca: 2 reloads e até 4 avisos).
// (2) Módulo recriado depois de um reload que não pegou, com o `ps` ilegível nesse turno: a memória zerou e sai o aviso de digitar `/reload-plugins` depois do "pedi o reload". (3) Outro processo com o mesmo pid é módulo novo e recarrega (a marca leva o início).
const avisosDaRecarga = new Set(); // o que ESTE módulo já fez e já disse: `pedida:<ppid>:<versão>` e `pedida:<versão>` (o reload foi pedido; a 2ª vale para quando o processo não se lê), `sessao-nova:<versão>` e `sem-marca:<versão>` (o aviso saiu). O que vale entre módulos é a marca no store

/** Grava a marca e a relê: `true` só se o store devolve o que foi gravado. Store que nega, que não guarda ou que devolve outra coisa ⇒ `false`. */
async function gravarMarca($, chave, marca) {
  try {
    await $.store.set(chave, marca);
    const lida = estadoDaMarca(await $.store.get(chave));
    return typeof lida === 'object' && lida.em === marca.em && lida.sessaoNova === marca.sessaoNova;
  } catch { return false; }
}

/** Só ao gravar uma marca nova: sai do store a marca `recarga:` com mais de 30 dias. Store sem `keys`, que nega ou que devolve outra forma ⇒ segue sem limpar. */
async function limparMarcasVelhas($, agora) {
  try {
    const chaves = await $.store.keys();
    if (!Array.isArray(chaves)) return;
    const entradas = [];
    for (const k of chaves) {
      if (typeof k !== 'string' || !k.startsWith(PREFIXO_MARCA)) continue; // só as nossas: o resto do store nunca é lido
      try { entradas.push([k, await $.store.get(k)]); } catch { /* ilegível: fica */ }
    }
    for (const k of marcasVelhas(entradas, agora)) { try { await $.store.delete(k); } catch { /* fica para a próxima */ } }
  } catch { /* sem limpeza: a marca nova já está gravada */ }
}

/** Sem marca, nada de reload: 1 aviso por versão instalada neste módulo, pedindo ao dono o `/reload-plugins`. */
async function avisarSemMarca($, v) {
  const chave = `sem-marca:${v.instalada}`;
  if (avisosDaRecarga.has(chave)) return;
  avisosDaRecarga.add(chave);
  await avisar($, `gabarito: o plugin foi atualizado (${v.carregada} → ${v.instalada}) e a sessão não o recarregou sozinha. Digite /reload-plugins.`);
}

/** O reload já foi pedido para esta versão e a carregada segue menor: 1 aviso que pede uma sessão nova, gravado na própria marca (`marca` nula = sem marca legível para gravar). Depois, silêncio. */
async function avisarSessaoNova($, v, marca) {
  const k = `sessao-nova:${v.instalada}`;
  if (avisosDaRecarga.has(k)) return; // a marca não gravou o "já avisei": a memória segura neste módulo
  avisosDaRecarga.add(k);
  if (marca !== null) await gravarMarca($, marca.chave, { em: marca.em, sessaoNova: true });
  await avisar($, `gabarito: o plugin foi atualizado (${v.carregada} → ${v.instalada}), mas esta sessão segue na ${v.carregada}. Abra uma sessão nova.`);
}

/** No fim normal de turno: instalada MAIOR que a carregada (SemVer), livre, interativo ⇒ UM `reload-plugins` por versão instalada e por PROCESSO (a marca). Marcada ANTES do reload: lançar nunca repete. */
export async function recarregarPlugin($) {
  if (!interativo) return;
  const v = await lerVersoes($);
  if (v === null || !versaoMaior(v.instalada, v.carregada)) return; // igual, mais velha ou fora da forma: nunca pede
  const chave = chaveDaMarca(v.processo, v.instalada);
  let marca = 'ilegivel';
  if (chave !== null) { try { marca = estadoDaMarca(await $.store.get(chave)); } catch { /* store que nega: marca ilegível */ } }
  const passo = proximoPasso({ carregada: v.carregada, instalada: v.instalada, processo: v.processo, marca });
  if (passo.acao === 'avisar_sessao_nova') { await avisarSessaoNova($, v, { chave: passo.chave, em: passo.marca.em }); return; }
  if (passo.acao !== 'pedir_reload' && passo.acao !== 'avisar_sem_marca') return;
  if (passo.acao === 'pedir_reload' && avisosDaRecarga.has(`pedida:${v.processo.ppid}:${v.instalada}`)) { await avisarSessaoNova($, v, null); return; } // este módulo (= este processo) já pediu o reload desta versão e a marca sumiu ou o início do processo mudou: o pedido não se repete
  if (passo.acao === 'avisar_sem_marca' && avisosDaRecarga.has(`pedida:${v.instalada}`)) { await avisarSessaoNova($, v, null); return; } // este módulo já pediu o reload desta versão e agora o processo ou a marca não se leem: não é "digite /reload-plugins", é a sessão nova
  try {
    if (!(await livreParaRecarregar($, (await loopAtivo($)).c))) return; // task em voo ou pouso pendente adia o pedido e também o aviso que manda digitar o /reload-plugins
  } catch { return; }
  if (passo.acao === 'avisar_sem_marca') { await avisarSemMarca($, v); return; }
  let agora = await agoraDoMod($);
  if (!Number.isFinite(agora)) agora = Date.now();
  const nova = marcaNova(agora);
  if (!(await gravarMarca($, passo.chave, nova))) { // sem marca gravada o reload não se pede: não haveria como não repetir
    try { await $.store.delete(passo.chave); } catch { /* a marca que ficou sem releitura não pode virar aviso de sessão nova sem pedido */ }
    await avisarSemMarca($, v);
    return;
  }
  await limparMarcasVelhas($, agora);
  avisosDaRecarga.add(`pedida:${v.processo.ppid}:${v.instalada}`);
  avisosDaRecarga.add(`pedida:${v.instalada}`);
  let retorno;
  try {
    retorno = await $.command.run({ command: 'reload-plugins' });
  } catch {
    avisosDaRecarga.add(`sessao-nova:${v.instalada}`); // o aviso abaixo já pede o /reload-plugins
    await gravarMarca($, passo.chave, { ...nova, sessaoNova: true }); // o aviso abaixo já pede o /reload-plugins: o do turno seguinte (sessão nova) não se repete
    await avisar($, `gabarito: o plugin foi atualizado (${v.carregada} → ${v.instalada}) e a sessão não o recarregou sozinha. Digite /reload-plugins.`);
    return;
  }
  // Confirmação: o comando devolveu "Reloaded: N plugin" com N ≥ 1 E a instalada relida segue sendo a nova. A carregada pode seguir velha (o código do mod não recarrega): o turno seguinte avisa a sessão nova.
  const depois = await lerVersoes($);
  if (typeof retorno?.text !== 'string' || !/Reloaded: [1-9]\d* plugin/.test(retorno.text) || depois === null || depois.instalada !== v.instalada) {
    await avisar($, `gabarito: pedi o reload do plugin (${v.carregada} → ${v.instalada}), mas não consegui confirmar o recarregamento. Se o painel seguir atrás, digite /reload-plugins.`);
    return;
  }
  await avisar($, `gabarito: pedi o reload do plugin: instalada ${v.instalada}, carregada ${v.carregada}.`); // só o que foi feito: a carregada pode seguir velha (o turno seguinte avisa a sessão nova)
}

// ─────────────────────────────────────────────────────────────── GM-33 T24 (REQ-CTX-1, MA-3): o retorno do agente vira recibo
// Em `agent.report` (o hook `PostToolUse` não serve em segundo plano: 0 de 6, S10) o texto INTEIRO vai para `<entrega>/relatorios/<agente>.md`; o principal recebe só o recibo.
// A troca só acontece DEPOIS de gravar e reler; falha, segredo no texto ou agente fora do loop ⇒ o texto original segue, intacto.
const ID_AGENTE = /^[A-Za-z0-9._-]{1,128}$/;
// os mesmos canários do diário (gates/src/diario.ts, CANARIO): texto com segredo nunca vai para arquivo da entrega
const SEGREDO_NO_TEXTO = [/ghp_[A-Za-z0-9]{20,}/, /gho_[A-Za-z0-9]{20,}/, /\bgh[sur]_[A-Za-z0-9]{20,}/, /github_pat_[A-Za-z0-9_]{40,}/, /\bAKIA[A-Z0-9]{12,}/, /\bASIA[A-Z0-9]{12,}/, /-----BEGIN/,
  /\bsk-(?:ant|proj|svcacct|admin)-[A-Za-z0-9_-]{32,}/, /\bsk-[A-Za-z0-9]{16,}/, /xox[bp]-[A-Za-z0-9-]{10,}/, /:\/\/[^/\s]+:[^@\s]+@/, /Bearer\s+[A-Za-z0-9._-]{16,}/, /eyJ[\w-]{20,}\.eyJ[\w-]{20,}/];
export const temSegredo = (t) => SEGREDO_NO_TEXTO.some((re) => re.test(t));

/** Grava `texto` em `<dir>/relatorios/<nome>[-n].md` (cria, nunca sobrescreve), relê e confere; imprime `{ok, arquivo}`. */
export const SCRIPT_RELATORIO = `/*gabarito:relatorio*/
const fs = require('node:fs'), path = require('node:path');
const { dir, nome, texto } = JSON.parse(fs.readFileSync(0, 'utf8'));
const sai = (o) => { process.stdout.write(JSON.stringify(o) + '\\n'); process.exit(0); };
if (typeof dir !== 'string' || typeof texto !== 'string' || !/^[A-Za-z0-9._-]{1,128}$/.test(nome) || !path.isAbsolute(dir)) sai({ ok: false });
let real; try { real = fs.realpathSync(dir); } catch { sai({ ok: false }); }
const partes = real.split(path.sep);
const i = partes.lastIndexOf('entregas');
if (i < 1 || partes[i - 1] !== '.harness' || i === partes.length - 1) sai({ ok: false });
const pasta = path.join(real, 'relatorios');
fs.mkdirSync(pasta, { recursive: true });
if (fs.realpathSync(pasta) !== pasta) sai({ ok: false });
for (let n = 1; n <= 99; n++) {
  const arq = path.join(pasta, n === 1 ? nome + '.md' : nome + '-' + n + '.md');
  let fd;
  try { fd = fs.openSync(arq, 'wx'); } catch (e) { if (e && e.code === 'EEXIST') continue; sai({ ok: false }); }
  try { fs.writeSync(fd, texto); } finally { fs.closeSync(fd); }
  sai({ ok: fs.readFileSync(arq, 'utf8') === texto, arquivo: arq });
}
sai({ ok: false });`;

const linhaDeAchado = (l) => /\b(BLOCKER|MAJOR)\b/.test(l);
/** O recibo que o texto traz: o texto inteiro como objeto JSON, ou o ÚLTIMO bloco ```json válido. `{recibo: null}` quando não há. */
function reciboDoTexto(texto) {
  const t = texto.trim();
  const tenta = (s) => { try { const o = JSON.parse(s); return o !== null && typeof o === 'object' && !Array.isArray(o) ? o : null; } catch { return null; } };
  const inteiro = tenta(t);
  if (inteiro !== null) return { recibo: inteiro, inteiro: true };
  const blocos = [...t.matchAll(/```(?:json)?\s*\n([\s\S]*?)\n```/g)];
  for (let i = blocos.length - 1; i >= 0; i--) { const o = tenta(blocos[i][1]); if (o !== null && reciboInvalido(o) === null) return { recibo: o, inteiro: false }; }
  return { recibo: null, inteiro: false };
}
/** O recibo válido no texto fixo: resultado, sha, o que bloqueia, próxima ação e os caminhos. */
export function textoDoRecibo(r, arquivo) {
  const achados = r.bloqueia.map((a) => `- ${a.nivel}: ${a.texto} (${a.arquivo})`);
  return ['Recibo do agente:', `resultado: ${r.resultado}`, `sha: ${r.sha}`, `bloqueia:${achados.length === 0 ? ' nada' : `\n${achados.join('\n')}`}`, `proxima: ${r.proxima}`,
    `relatorio: ${r.relatorio}`, `faltou: ${r.faltou.length === 0 ? 'nada' : r.faltou.join('; ')}`, `texto inteiro do retorno: ${arquivo}`].join('\n');
}
/** Sem recibo válido: o 1º parágrafo (cortado), as linhas BLOCKER e MAJOR INTEIRAS e o caminho do texto inteiro. */
export function reciboMontado(texto, arquivo) {
  const achados = texto.split('\n').filter(linhaDeAchado);
  const primeiro = texto.trim().split(/\n\s*\n/)[0] ?? '';
  const corte = Math.max(200, RECIBO_TETO - 300);
  const resumo = primeiro.length > corte ? `${primeiro.slice(0, corte)}…` : primeiro;
  return ['Recibo montado (o agente não entregou recibo válido):', resumo, ...(achados.length === 0 ? [] : ['Achados:', ...achados]), `texto inteiro do retorno: ${arquivo}`].join('\n');
}

/** O caminho do arquivo gravado e relido, ou `null` (a ponte não iniciou, saiu ≠ 0, falou fora da forma ou a releitura não confere). */
async function gravarRelatorio($, c, agentId, texto) {
  try {
    const r = await $.process.run(['node', '-e', SCRIPT_RELATORIO], { stdin: JSON.stringify({ dir: c.dir, nome: agentId, texto }), timeoutMs: 4000 });
    if (r.exitCode !== 0) return null;
    const o = JSON.parse(r.stdout);
    return o?.ok === true && typeof o.arquivo === 'string' ? o.arquivo : null;
  } catch { return null; }
}

/** `{ text }` com o recibo no lugar do retorno, ou `null` (nada a trocar: o texto original segue). Total: nunca lança. */
async function trocarPorRecibo($, e, texto) {
  try {
    if (typeof texto !== 'string' || texto.trim() === '' || typeof e?.agentId !== 'string' || !ID_AGENTE.test(e.agentId)) return null;
    const { c } = await loopAtivo($);
    if (c === null) return null; // agente fora do loop: intacto
    const { recibo, inteiro } = reciboDoTexto(texto);
    const valido = recibo !== null && reciboInvalido(recibo) === null;
    if (valido && inteiro) return null; // o retorno já é o recibo válido: passa intacto
    if (temSegredo(texto)) return null; // segredo nunca vai para arquivo da entrega
    const arquivo = await gravarRelatorio($, c, e.agentId, texto);
    if (arquivo === null) return null; // só troca depois de gravar e reler
    return { text: valido ? textoDoRecibo(recibo, arquivo) : reciboMontado(texto, arquivo) };
  } catch { return null; }
}

export const register = (on) => {
  registrarPainel(on);
  registrarChat(on);
  // REQ-POU-4: a cada Stop o mod publica se o loop automático está armado; agenda e volta (o Stop nunca espera o node).
  on('classic.Stop', { hook_event_name: 'Stop' }, async ($, e, next) => {
    cronsVistos = { sessao: e?.session_id, lista: e?.session_crons }; // o que o Stop viu: é o que a volta devolve quando o relógio cala (GM-34 T6)
    if (interativo) { try { $.clock.after(0, () => { publicarSinalLoop($, e).catch(() => {}); }); } catch { /* sem relógio */ } }
    return next(e);
  });
  on('session.start', async ($, e, next) => {
    interativo = e.isInteractive === true;
    avisadosDoContexto.clear();
    marcaPendente = true; // GM-31 T10: a marca do pouso interrompido é conferida na 1ª leitura identificada (agora, ou no turno em que a posse da vaga existir)
    // GM-26 T7 (F40, F45): `context.tokens` AUSENTE no início = conversa sem anterior (nova ou depois do /clear): ela espera a base. `tokens` preenchido = retomada ou recarga do módulo: nunca limpa.
    try {
      const tokensNoInicio = (await usoAtual($)).tokens;
      const conversaNova = tokensNoInicio === null;
      novaConversa(await sessaoDoMod($), conversaNova);
    } catch { /* sem leitura: a conversa se resolve na 1a decisão */ }
    await iniciarPainel($, e);
    try {
      await $.command.register({
        name: 'gabarito', description: 'Painel, pausa e retomada do loop', argumentHint: 'painel …|pausar|retomar', immediate: true,
      });
    } catch { /* sem comando: o caminho sem mod (/<plugin>:gabarito) segue valendo */ }
    try { await contexto($); } catch { /* sem leitura: a marca é conferida na próxima leitura identificada */ }
    if (interativo) garantirRelogioDoGabarito($); // GM-34 T6 (REQ-REL-1): o relógio sem modelo, um só, a cada minuto; `-p` não tem sessão onde abrir turno
    return next(e);
  });

  // hand-back de subagent (S7): chega como `prompt.submit` de origem `peer`. Só contado, nunca alterado.
  on('prompt.submit', async ($, e, next) => {
    if (e?.origin?.kind === 'peer') recebidos += 1;
    // GM-34 T6: o prompt NÃO marca o turno em curso (comando de barra que vai ao modelo, mensagem na fila e hand-back só viram turno no `turn.start`, que traz o `turnId`)
    const seguir = () => next(e);
    if (ehMensagemDoDono(e)) {
      // a ponte custa 2 `node` (até 5 s cada): o prompt do dono nunca espera por ela
      const texto = e.text;
      let agora = 0;
      try { agora = Number(await $.clock.now()); } catch { agora = Date.now(); }
      if (!primeiraDaJanela(texto, agora)) return seguir();
      marcarMensagem(texto, agora); // reserva já: a fila do motor pode repetir antes de a ponte (2 `node`) terminar
      try { $.clock.after(0, () => { registrarMensagemDoDono($, texto).catch(() => {}); }); } catch { avisarMensagem($, 'clock').catch(() => {}); }
    }
    return seguir();
  });

  // GM-34 T6: o turno do principal em curso (`TurnStartInput`: `turnId`, e `agentId` só no turno de agente). O início repetido do mesmo turno não soma; o que chega depois do fim do próprio turno (fora de ordem) não reabre nada;
  // o início do turno seguinte substitui um turno cujo fim se perdeu.
  on('turn.start', async ($, e, next) => {
    const r = await next(e);
    if (e.agentId === undefined && e.turnId !== turnoFechado) turnoEmCurso = e.turnId; // o motor recusa o `turn.start` sem `turnId` (HooksError): o campo sempre chega
    return r;
  });

  on('turn.complete', async ($, e, next) => {
    await turnoDoPainel($); // agenda e volta: o turno nunca espera a ponte do painel
    const r = await next(e);
    try {
      if (e.agentId !== undefined) { terminados += 1; await medir($, e); }
      else {
        // GM-34 T6: o fim do turno do principal (o do subagent não conta) vai ao relógio; o turno só deixa de estar em curso depois da decisão do fim de turno (`ocupado` a cobre depois disso)
        fimDoTurno = { ms: await agoraDoMod($), falhou: turnoFalhou(e) };
        // um turn.complete decide por vez (`ocupado`); a medição não espera nem depende disso
        const dono = !ocupado;
        if (dono) ocupado = true;
        let agendado = false;
        try {
          await medirOrquestrador($, e);
          // GM-26 T7: só o fim NORMAL do turno mede a base (Esc, erro e recusa não): a leitura do meio do turno é parcial (F42). Esperada ANTES de `avaliar`.
          if (e.reason === 'answer' && e.isAborted === false) await fecharPrimeiroTurno($);
          // lista permitida: só o fim normal decide. Esc do dono, erro de API, recusa ou reason desconhecido nunca pousam (E4).
          if (dono && e.reason === 'answer' && e.isAborted === false) {
            const tinhaNegado = negados > 0; // negação pendente: o núcleo decide (pouso ou nao_conseguiu); recuperar junto reabriria a task aceita
            await desfazerNegados($);
            if (tinhaNegado || !(await recuperarOrfas($))) agendado = await aoCompletarTurno($);
          }
        } finally {
          if (dono && !agendado) ocupado = false;
        }
        // GM-32 T46: depois do pouso e da decisão do turno, com o fim NORMAL e sem pouso agendado, o plugin atualizado é recarregado (uma vez por versão em cada sessão)
        if (dono && !agendado && e.reason === 'answer' && e.isAborted === false) await recarregarPlugin($);
      }
    } catch { /* falha do mod não derruba o turno */ } finally {
      // o fim fecha só o turno do MESMO `turnId`: o `turn.start` do turno seguinte pode ter chegado durante a decisão acima, e o fim repetido do turno anterior não o fecha
      if (e.agentId === undefined) { if (turnoEmCurso === e.turnId) turnoEmCurso = null; turnoFechado = e.turnId; }
    }
    return r;
  });

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    try { if (e.agentId === undefined && ehProxima(e.command)) await aoChamarProxima($); } catch { /* o mod não prende a sessão */ }
    return next(e);
  });

  on('tool.call', { tool: 'Agent' }, async ($, e, next) => {
    try {
      const revisor = ehRevisor(e.subagent_type);
      const { c, falha } = await loopAtivo($);
      if (!revisor) await avisarLeitura($, falha);
      if (c !== null) {
        const r = await avaliar($, c);
        const negou = () => {
          if (!ehSombra(e.subagent_type)) negados += 1;
          if (ehSombra(e.subagent_type)) return; // a Sombra negada (pergunta de regra de negócio) nunca fez `task.iniciada`: nenhuma task a reabrir, e a hora da última negação não anda (GM-26 T7)
          try { negadoAte = new Date().toISOString(); } catch { negadoAte = null; } // parede: o diário grava `new Date()`, o `$.clock` dos testes não
        };
        // GM-31 T10 (REQ-FIL-1, decisão da Sombra): a Sombra que passaria acima do limite só passa sem pendência que barre e com o diário válido (spec GM-14:94, pouso.ts:64): a mesma checagem do ramo da base alta repetida e do abaixo do limite
        if (ehSombra(e.subagent_type) && sombraPassa(r)) { const motivo = await negaPorPendencia($, c); if (motivo !== null) { negou(); return { deny: motivo }; } }
        if (ehSombra(e.subagent_type) && sombraPassa(r)) return next(e); // GM-31 T10 (REQ-FIL-1): sem pouso possível a Sombra passa, acima do limite também
        const sombra = ehSombra(e.subagent_type);
        // T53 (52 b, 53 d, I1): depois do pouso desta fronteira, esta sessão ainda em X ou acima (a PRÓPRIA leitura) nega todo Agent, o revisor também, com 0 ou mais vivos
        // review final (REQ-POU-1 spec:142): a mesma regra vale com o veredito posterior ao pouso (fronteira nova) ou sem `sessao.pouso` na fronteira: `r.negar` (leitura >= X) sem `pousoPendente`
        if ((r.pousoPendente || r.negar) && await agenteLivreComBaseAltaRepetida($, c, r, revisor, sombra)) {
          // emenda 12: a base alta repetida >= limite não esconde revisão nem correção atrás do pouso já gravado; a pendência de aprendizado ainda vale para o que não é revisor
          if (!revisor) { const motivo = await negaPorPendencia($, c); if (motivo !== null) { negou(); return { deny: motivo }; } }
          return next(e);
        }
        if (r.pousoPendente) {
          negou();
          const sem = await semPousoPorBaseAlta($, c, r);
          return negacao(sem ? textoBaseAltaSemClear(r) : `pouso: contexto em ${r.percent}% (X=${r.x}%), aguardando o /clear do pouso. Nenhum despacho novo, nem revisor. Não tente de novo: encerre o turno.`, sombra, sem);
        }
        if (revisor) return next(e); // fora do pouso pendente o revisor passa como sempre
        if (r.negar) {
          negou();
          if (r.acao?.tipo === 'pousar' && r.mundo !== null) await marcarPousoPendente($, c, r.mundo.eventos);
          if (r.acao?.tipo === 'aprender' && pendenciasQueBarram(r.acao.pendencias).length > 0) return { deny: textoPendencia(pendenciasQueBarram(r.acao.pendencias)) }; // texto único: nunca `aprender` cru nem "encerre o turno"
          const sem = r.acao?.tipo === 'pousar' && await semPousoPorBaseAlta($, c, r);
          return negacao(sem ? textoBaseAltaSemClear(r) : `pouso: contexto em ${r.percent}% (X=${r.x}%), ${descrever(r)}. Sem despacho novo; só o revisor passa. Não tente de novo: encerre o turno.`, sombra, sem);
        }
        if (r.porta.despacho === 'permitir') {
          const motivo = await negaPorPendencia($, c);
          if (motivo !== null) { negou(); return { deny: motivo }; }
        }
      }
    } catch { /* o mod não prende a sessão */ }
    return next(e);
  });

  // GM-33 T24 (REQ-CTX-1): o texto inteiro do agente vai para o arquivo da entrega e o principal recebe o recibo
  on('agent.report', async ($, e, next) => {
    const r = await next(e);
    try {
      const troca = await trocarPorRecibo($, e, typeof r?.text === 'string' ? r.text : e?.text);
      return troca === null ? r : { ...r, text: troca.text };
    } catch { return r; }
  });

  on('command.run', { command: 'gabarito' }, async ($, e) => {
    const acao = typeof e.args === 'string' ? e.args.trim().replace(/\s+/g, ' ') : '';
    if (acao === 'painel' || acao.startsWith('painel ')) return { text: await comandoPainel($, acao.split(' ').slice(1)) };
    if (acao === 'chat' || acao.startsWith('chat ')) return { text: await comandoChat($, acao.split(' ').slice(1)) };
    if (acao !== 'pausar' && acao !== 'retomar') return { text: USO_GABARITO };
    try {
      return await comandoPausa($, acao);
    } catch {
      return { text: 'Falhou: erro inesperado. O estado de pausa não foi confirmado.' };
    }
  });
};
