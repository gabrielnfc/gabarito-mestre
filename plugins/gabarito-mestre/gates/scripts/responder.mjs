#!/usr/bin/env node
/**
 * Hook `UserPromptExpansion` do comando humano `/gabarito-mestre:responder <sessao>:<seq> <n>` (GM-14 T14, REQ-PRG-1): grava `dono.resposta`.
 *
 * É o único caminho que fecha uma pergunta do painel. O modelo não chega aqui: a skill tem `disable-model-invocation: true`. Adaptador
 * fino no desenho de `aprovar-spec.mjs`: a regra de "pergunta aberta" e de "resposta válida" é de `perguntas.ts` (`perguntasAbertas`,
 * `respostaValida`), importada de `dist/`, nunca copiada; este arquivo só lê o repositório, escolhe o diário e grava.
 *
 * Decisão, na ordem:
 *   stdin ausente, não JSON ou não objeto ... block
 *   `command_name` diferente do comando ..... sai 0 calado, sem efeito
 *   `agent_id` presente (subagent) ........... block
 *   sessão de vaga sem posse (a cópia) ...... block (GM-27 T3, REQ-SEG-1: `podeTrabalhar`; sem token nada muda)
 *   `command_args` não texto, vazio ou acima de 2000 caracteres ... block (o teto vale antes de qualquer regex)
 *   id `herdar:<hex>` ........................ block: a herança não é respondida por este comando (nunca aceita)
 *   args = `<id> <n>` (separadores: espaço, tab, quebra de linha; as pontas são aparadas, então "3:4  2\n" = "3:4 2") ⇒ resposta por botão
 *   qualquer coisa a mais (3+ palavras, ou a 2ª não é inteiro) ⇒ resposta digitada: só se o id é de pergunta ABERTA grava
 *       `dono.resposta {pergunta, sha256, chars}` dos args crus (o texto nunca entra no diário; essa forma não fecha pergunta) e devolve
 *       block "resposta não reconhecida"; id que não é de pergunta aberta ⇒ block sem gravar nada
 *   id só (sem número) ⇒ block, nada gravado
 * Onde procurar o id: no diário da entrega da branch (`idDaBranch`, se a pasta existe) e em `_sem-id`. Aberta nos dois ⇒ block
 * ("existe nos dois"); em nenhum ⇒ block `inexistente` ou `respondida`. Diário que existe e não passa em `lerEstrito` ⇒ block (ausente
 * não é corrompido; falha nunca vira sucesso). Contexto de `perguntasAbertas` = `{sessao: session_id do stdin, ultimas}` (1 ponto de
 * atividade `{id, data}` por evento, de cada entrega fora `_*`), o mesmo que o painel passa: as opções (e o rótulo gravado) saem da
 * MESMA lista que o dono viu. O rótulo vem SEMPRE da opção da pergunta, nunca do argumento.
 * A MESMA leitura do painel (GM-36 T7, REQ-DNO-4, #150): o padrão de id é o de `origin/HEAD` (`idPadraoDe`), a base da entrega vai à trilha em `baseEntrega` (`lerBaseDaEntrega`) e as
 * specs são as do checkout da sessão (`checkoutDaSessao` de `loop.mjs`, import tardio depois da posse), nunca as da raiz principal. O diário de OUTRA entrega que não lê não derruba a leitura.
 * Busca fora da branch (só o botão, nunca a sessão de vaga: a posse é da vaga, não da entrega): o id que não está aberto NEM respondido na entrega da branch e em `_sem-id`, e que ali não é
 * nem foi pergunta (`foiPergunta`: dúvida, operação, ou qualquer id com resposta), é procurado nas outras entregas em curso (encerrada vigente é pulada). Só se grava em dúvida ou item da fila (gatilho `d`);
 * mas toda pergunta com o id conta, aberta ou fechada, de qualquer gatilho: (a), (b), (c), pendência e ideia nunca são gravadas fora, `lote` e `agora` nunca olham fora.
 * Já respondida, fechada ou adiada (pelo dono, pela Sombra ou por `fila.resolvida`) em alguma ⇒ `respondida`; aberta em 2 ou mais (de qualquer gatilho) ⇒ `ambigua` com os nomes; algum diário que não leu ⇒
 * `diario_ilegivel` com o nome (não se prova que há só 1; link simbólico e o que não abre contam como não lido); exatamente 1 aberta `d` ⇒ grava nela e a mensagem diz a entrega e a pergunta; nenhuma ⇒ `inexistente`.
 * A resposta não tem desfazer: na dúvida, recusa sem gravar. A leitura (specs, plano, `ledgerDir`, base) é a do painel, sem cópia: `lerSpecs` e `carregarPlano` de `loop.mjs`, `baseDaTrilha` de `painel.mjs`.
 * Gravação: confere de novo logo antes do `append`, grava `{pergunta, opcao, rotulo}`, relê com `lerEstrito` e só então sai 0
 * (a pergunta tem de ter sumido das abertas e a resposta ser a única).
 *
 * Limite declarado (como `aprovarSpec`, `loop.mjs`): sem lock entre sessões, duas sessões que respondem no mesmo instante podem gravar 2
 * respostas; o hook detecta pela releitura e devolve block dizendo que há 2 (a primeira é a que `trilha.ts` usa para ligar a
 * entrega). Sob o mesmo usuário de SO, `node -e` com `diario.append` grava um evento válido; o núcleo não distingue (Q14).
 * O repositório vem do `cwd` do stdin, nunca de variável de ambiente.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ehEntrypoint } from '../lib/cli.mjs';
import { idPadraoDe as lerIdPadrao, lerConfigOrigin } from '../lib/config.mjs';
import * as diario from '../dist/diario.js';
import { ID_PERGUNTA_RE } from '../dist/formas.js';
import { adiamentoValido, impressaoDoLote, loteRecomendadas, perguntasAbertas, respostaValida, sessaoAuxiliarEm } from '../dist/perguntas.js';
import { lerX, pedidoDeClear, rotuloAdiamentoClear } from '../dist/pouso.js';
import { encerramentoDe, idDaBranch, trilhaDe } from '../dist/trilha.js';

/** Falha com código: o despachante a devolve como `{ok:false, erro, ...}` e rc 1. */
export class Falha extends Error {
  constructor(erro, mensagem) {
    super(mensagem);
    this.erro = erro;
  }
}

const COMANDO = 'gabarito-mestre:responder';
const SESSAO_RE = /^[A-Za-z0-9._-]{1,128}$/;
const SESSAO_PADRAO = 'dono';
const ARGS_MAX = 2000;
const OPCAO_RE = /^[1-9][0-9]{0,8}$/;

const bloquear = (reason, prefixo = 'Resposta recusada') => ({ decision: 'block', reason: `${prefixo}: ${reason}` });

/** GM-27 T3 (REQ-SEG-1): sessão de vaga sem posse (a cópia) não grava. Sem token `true`, sem tocar o disco; com token, `vaga.js` que não carrega ou que lança nega. */
async function podeTrabalharNaVaga() {
  const t = process.env.GABARITO_VAGA_TOKEN;
  if (typeof t !== 'string' || t.trim() === '') return true;
  try { return (await import('../dist/vaga.js')).podeTrabalhar(process.env) === true; } catch { return false; }
}
const SEM_POSSE = 'sessão de vaga sem posse: só a dona da vaga grava; nada foi gravado';
/** GM-36 T7: sessão de vaga (token de vaga no ambiente, o mesmo critério de `podeTrabalharNaVaga`): a posse é da vaga, não da entrega, então nunca se procura fora da branch. */
const sessaoDeVaga = () => typeof process.env.GABARITO_VAGA_TOKEN === 'string' && process.env.GABARITO_VAGA_TOKEN.trim() !== '';
const ONDE = 'abra a conversa no clone e na branch em que o painel mostrou a pergunta';
/**
 * GM-36 T7 (T8 r2 e emenda 3): o que a trilha do painel lê e o responder lê pelas MESMAS funções dele: `baseDaTrilha` (a base que vai à trilha) e `ghDe` (o `gh` da entrega, de `.harness/painel-medir.json`).
 * Import tardio, depois da posse, como o `loop.mjs`; sem carregar, `Falha` com a causa.
 */
async function leituraDoPainel() {
  try {
    const { baseDaTrilha, ghDe } = await import('./painel.mjs');
    return { baseDaTrilha, ghDe };
  } catch (e) {
    throw new Falha('painel_ilegivel', `não consegui carregar a leitura do painel (${e instanceof Error ? e.message : String(e)}); nada foi gravado`);
  }
}
/**
 * GM-36 T7 (REQ-DNO-4): o que o responder lê de `loop.mjs`, as MESMAS funções do painel, sem cópia: a raiz do checkout DA SESSÃO (`checkoutDaSessao`, de onde o painel lê as specs), `lerSpecs`
 * (a regra de cabeçalho e de padrão de id do painel) e `carregarPlano` (o plano que a trilha vê). Import tardio, depois da posse: `loop.mjs` puxa `vaga.js`, que pode faltar;
 * o que não carrega ou não resolve vira `Falha` com a causa, nunca uma lista de specs vazia calada.
 * GM-37 T8: a 1ª leitura do plano de cada entrega pergunta ao git em que checkout ele está; as outras da mesma resposta valem a escolha (ou a falha) guardada, sem git (`lembrar`), e todas gastam do mesmo orçamento.
 */
let orcamentoMs; // GM-37 T8: o teto da procura do plano nesta decisão; `decidir` o põe a cada chamada (`undefined` para quem importa)
let padrao; // GM-37 T8: `{id, ms}` do padrão de id de origin/HEAD, lido 1 vez por decisão (2 git a menos por releitura: paga a procura do plano); `ms`: quanto custou, para a procura saber se a mesma leitura cabe no orçamento
function idPadraoDe(raiz) {
  if (padrao === undefined) {
    const t0 = performance.now();
    const id = lerIdPadrao(raiz);
    padrao = { id, ms: performance.now() - t0 };
  }
  return padrao.id;
}
let avisoDoGit; // GM-37 T8: a causa do git que não disse em que checkout está a entrega (o plano saiu da raiz); `decidir` a zera no começo e a põe no fim do texto
async function carregarDoLoop(cwd) {
  try {
    const { checkoutDaSessao, lerSpecs, carregarPlano: lerDoLoop, falhaDoGit } = await import('./loop.mjs');
    let lembrar = false;
    const carregarPlano = (c) => {
      try { return lerDoLoop(c, { lembrar, orcamentoMs, origemMs: padrao.ms }); } finally { lembrar = true; avisoDoGit = falhaDoGit(c.raiz); }
    };
    return { checkout: checkoutDaSessao(cwd), lerSpecs, carregarPlano };
  } catch (e) {
    throw new Falha('checkout_ilegivel', `não consegui achar o checkout da sessão (${e instanceof Error ? e.message : String(e)}); nada foi gravado`);
  }
}
const ehObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const idDe = (e) => `${e.sessao}:${e.seq}`;
/**
 * O id é, ou foi, UMA pergunta neste diário, de qualquer tipo, aberta ou já fechada (spec REQ-DNO-4: "tem ou já teve uma pergunta com aquele id"): a âncora é uma nota de dúvida (que fecha sem
 * resposta quando a emenda é julgada), uma `duvida.aberta` (que a Sombra fecha) ou uma `operacao.falhou` (fechada por `fila.resolvida` ou por resposta, a âncora segue aqui), ou há `dono.resposta` a ele
 * (por botão, digitada ou adiada; é o que mostra fechada a pendência, a pergunta (a), (b) e (c) e a ideia). A resposta não tem desfazer: na dúvida, conta.
 */
const foiPergunta = (eventos, id) => eventos.some((x) => (idDe(x) === id && ((x.tipo === 'nota' && x.dados?.tipo === 'duvida') || x.tipo === 'duvida.aberta' || x.tipo === 'operacao.falhou'))
  || (x.tipo === 'dono.resposta' && x.dados?.pergunta === id));
const sha256 = (s) => createHash('sha256').update(s, 'utf8').digest('hex');
const ausente = (e) => e?.code === 'ENOENT' || e?.code === 'ENOTDIR';

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
}

/**
 * GM-28 T4 (REQ-MIU-1): a raiz principal pela regra ÚNICA do `loop.mjs` (`raizPrincipal`: pasta fora de repositório ⇒ `fora_de_repo`; git que não roda ⇒ `git_indisponivel`, com a causa), sem cópia.
 * Import tardio, depois da posse, como `carregarDoLoop`; sem carregar, `Falha` com a causa.
 */
async function raizPrincipal(cwd) {
  let loop;
  try {
    loop = await import('./loop.mjs');
  } catch (e) {
    throw new Falha('checkout_ilegivel', `não consegui achar o checkout da sessão (${e instanceof Error ? e.message : String(e)}); nada foi gravado`);
  }
  return loop.raizPrincipal(cwd);
}
/** A recusa quando a raiz não vem: o git que não roda diz a causa e a saída (`git_indisponivel`); o módulo que não carrega diz o que a 2.8.5 dizia (`checkout_ilegivel`, com a causa); o resto segue "não é um repositório git utilizável". */
const recusaDaRaiz = (e) => bloquear(e?.erro === 'git_indisponivel' || e?.erro === 'checkout_ilegivel' ? `${e.erro}: ${e.message}`
  : `não é um repositório git utilizável (${e instanceof Error ? e.message : String(e)}); nada foi gravado`);

/**
 * O plano que o painel vê (`carregarPlano` de `loop.mjs`, o mesmo, com a mesma validação): `{tasks: [ids]}`; ausente ou inválido ⇒ `null`, como o painel (sem plano a trilha não o conta).
 * Um `plano.json` que só tem `tasks` mas não passa na validação NÃO identifica a entrega aqui, como lá.
 */
function lerPlano(ctxHook, raiz, id) {
  try {
    const plano = ctxHook.carregarPlano({ raiz, entrega: id, dirEntrega: diario.dirEntrega(raiz, id) });
    return { tasks: plano.tasks.map((t) => t.id) };
  } catch {
    return null;
  }
}

function temLedger(raiz, id, ledgerDir) {
  const dir = typeof ledgerDir === 'string' && ledgerDir !== '' && !ledgerDir.startsWith('/') && !ledgerDir.split('/').includes('..') ? ledgerDir : 'docs/ledgers';
  try { return lstatSync(join(raiz, dir, `${id}.md`)).isFile(); } catch { return false; }
}

/**
 * Pontos de atividade `{id, data}`: 1 por evento de cada entrega (pastas `_*` fora, e o que não é pasta). Como o painel (`atividades` de `painel.mjs`): o diário de OUTRA entrega que não lê
 * não derruba a leitura, só fica fora da conta e entra em `ilegiveis` (o diário da entrega da branch e o `_sem-id` são lidos em `lerMundo` e esses, sim, recusam; GM-36 T7, REQ-DNO-4).
 * `{pontos, diarios, entregas, ilegiveis}`: `diarios` são os eventos de cada entrega lida (GM-33 T30 r1: a marca de sessão auxiliar vale em qualquer diário, sem reler o disco);
 * `entregas` os mesmos, com o nome e a pasta (a busca fora da branch); `ilegiveis` `[{id, motivo}]`. A pasta das entregas que não lista ⇒ lança.
 */
function atividades(raiz) {
  const base = join(raiz, '.harness', 'entregas');
  let nomes;
  try {
    nomes = readdirSync(base).filter((n) => !n.startsWith('_')).sort();
  } catch (e) {
    if (ausente(e)) return { pontos: [], diarios: [], entregas: [], ilegiveis: [] };
    throw new Falha('diario_ilegivel', `não consegui listar as entregas (${e.code ?? 'erro'})`);
  }
  const pontos = [];
  const diarios = [];
  const entregas = [];
  const ilegiveis = [];
  for (const id of nomes) {
    const dir = join(base, id);
    let st = null;
    try { st = lstatSync(dir); } catch { /* não abre: não é pasta nem arquivo comum, abaixo */ }
    // pasta é entrega; arquivo comum solto (LEIA-ME) não é nada; o resto (link simbólico, que o painel pula, ou o que não abre) pode ser uma entrega que não se lê: não prova que há só 1
    if (st?.isDirectory() !== true) {
      if (st?.isFile() !== true) ilegiveis.push({ id, motivo: 'não é pasta nem arquivo comum' });
      continue;
    }
    const lido = diario.lerEstrito(dir);
    if (!lido.ok) { ilegiveis.push({ id, motivo: lido.motivo }); continue; } // pasta sem diário (nem `events.*`) é só pasta: lerEstrito lista vazia como ok; erro de verdade fica fora
    diarios.push(lido.eventos);
    entregas.push({ id, dir, eventos: lido.eventos });
    const vistos = new Set();
    for (const e of lido.eventos) {
      if (typeof e?.ts !== 'string' || vistos.has(e.ts)) continue;
      vistos.add(e.ts);
      pontos.push({ id, data: e.ts });
    }
  }
  return { pontos, diarios, entregas, ilegiveis };
}

/** Diários onde a pergunta pode estar: o da entrega da branch (se a pasta existe) e `_sem-id`. */
function diarios(raiz, branch, idPadrao) {
  const out = [];
  const id = idDaBranch(branch, idPadrao);
  const dirEntrega = diario.dirEntrega(raiz, id);
  const semId = diario.dirEntrega(raiz, null);
  if (dirEntrega !== semId) out.push({ rotulo: id, dir: dirEntrega });
  out.push({ rotulo: '_sem-id', dir: semId });
  return out;
}

/**
 * Os diários onde a pergunta pode estar (`diarios`), cada um lido com `lerEstrito` e com as perguntas abertas pelo MESMO contexto do painel.
 * Pasta ausente não entra; diário ilegível lança `Falha` (ausente não é corrompido). `[{rotulo, dir, eventos, abertas}]`.
 */
function lerDiarios(raiz, ctxHook) {
  return lerMundo(raiz, ctxHook).lidos;
}

/**
 * A leitura do painel, para o responder (GM-36 T7, REQ-DNO-4): o padrão de id de `origin/HEAD` (`idPadraoDe`, nunca a config local), a base da entrega (`lerBaseDaEntrega`, passada
 * à trilha em `baseEntrega` como o painel faz) e as specs do CHECKOUT DA SESSÃO (`ctxHook.checkout`, de `carregarDoLoop`), nunca as da raiz principal. Cada campo que a trilha e as perguntas leem
 * (`branch`, `idPadrao`, `specs`, `baseEntrega`, `plano`, `ledger`, `gh`, `sessao` e o contexto `{sessao, ultimas, auxiliar}`) vem da mesma fonte do painel; tirar qualquer um derruba um teste que compara os dois.
 * Limite declarado: spec que não lê recusa com `specs_ilegiveis` mesmo para a dúvida da branch (que não depende de spec), enquanto o painel a mostra; nada é gravado e a causa sai no texto.
 * `lidos` = os diários da entrega da branch e `_sem-id` (como `lerDiarios`); `fora(id)` = a busca da dúvida `id` nas OUTRAS entregas (só chamada por `avaliar`, sob as travas dela).
 */
function lerMundo(raiz, ctxHook) {
  const cfg = lerConfigOrigin(raiz).cfg; // o `ledgerDir` de origin/HEAD, como o painel (nunca a config do disco)
  const idPadrao = idPadraoDe(raiz);
  const baseEntrega = ctxHook.baseDaTrilha(raiz); // a base DECLARADA ou `undefined`: a função do painel (T8 r2), a mesma decisão; teste `responder-base-igual-ao-painel`
  let branch = null;
  try { branch = git(ctxHook.cwd, 'rev-parse', '--abbrev-ref', 'HEAD') || null; } catch { /* sem branch: só `_sem-id` */ }
  const { pontos: ultimas, diarios: deEntregas, entregas, ilegiveis } = atividades(raiz);
  let specs;
  try { specs = ctxHook.lerSpecs(ctxHook.checkout, idPadrao); } catch (e) { throw new Falha('specs_ilegiveis', `não consegui ler as specs (${e instanceof Error ? e.message : String(e)}); nada foi gravado`); } // as do painel, e falha de leitura nunca vira "sem spec"
  const fatosDe = (idDir) => ({
    branch, idPadrao, specs, baseEntrega, plano: idDir === null ? null : lerPlano(ctxHook, raiz, idDir), ledger: idDir === null ? false : temLedger(raiz, idDir, cfg?.fluxo?.ledgerDir),
    // o `gh` do painel (`ghDe`, de `.harness/painel-medir.json`), com a mesma chave; a fonte que falhou só avisa lá, aqui não muda a leitura
    gh: ctxHook.ghDe(raiz, idDir ?? '_sem-id', []),
    // sem `ultimas` em `fatos`: só `trilha.ultimaConhecida` o lê, e `perguntas.ts` (:68-70) só usa essa quando `ctx.ultimas` não é lista; o `ctx` abaixo sempre a passa
    sessao: ctxHook.sessao ?? null, // a resposta da sessão à pergunta (b) liga a entrega (`ligadaPorResposta`, trilha.ts)
  });
  const lidos = [];
  for (const d of diarios(raiz, branch, idPadrao)) {
    try { lstatSync(d.dir); } catch (e) { if (ausente(e)) continue; throw new Falha('diario_ilegivel', `não consegui abrir o diário de ${d.rotulo} (${e.code ?? 'erro'}); nada foi gravado`); } // ausente ≠ corrompido
    const lido = diario.lerEstrito(d.dir);
    if (!lido.ok) {
      throw new Falha('diario_ilegivel', `o diário de ${d.rotulo} não passa na leitura estrita (${lido.motivo}); nada foi gravado`);
    }
    lidos.push({ ...d, eventos: lido.eventos, fatos: fatosDe(d.rotulo === '_sem-id' ? null : d.rotulo) });
  }
  // GM-33 T30 r1 (#99, emenda 18): a marca de sessão auxiliar vale para a sessão em QUALQUER diário (as entregas de `atividades` e `_sem-id`): a função única de `perguntas.ts`
  const sessao = typeof ctxHook.sessao === 'string' ? ctxHook.sessao : null;
  const auxiliar = sessao === null ? undefined : sessaoAuxiliarEm([...deEntregas, ...lidos.map((l) => l.eventos)], sessao);
  const ctx = { sessao: ctxHook.sessao, ultimas, ...(auxiliar === undefined ? {} : { auxiliar }) };
  const abertasDe = (eventos, fatos) => perguntasAbertas(eventos, trilhaDe(fatos, eventos), ctx);
  /**
   * O id `id` nas OUTRAS entregas em curso (a da branch já foi lida em `lidos`; só `avaliar` chama, depois das travas dela). Toda pergunta com esse id conta, de qualquer tipo (a resposta não tem desfazer):
   * `achadas` (aberta com `gatilho` `d`: dúvida ou item da fila, a única que se grava), `abertas` (os nomes das entregas em que está aberta, de qualquer gatilho: pendência, ideia, (a), (b), (c) também contam
   * para provar que há só 1), `fechadas` (o id é ou foi pergunta, `foiPergunta`, e já não está aberta: respondida pelo dono, fechada pela Sombra, por `fila.resolvida` ou adiada) e `ilegiveis` (o que não leu).
   * Entrega encerrada (vigente) é pulada. O `some` do id só poupa montar a trilha das entregas que nem têm o evento (não muda o resultado).
   */
  const fora = (id) => {
    const achadas = [];
    const abertas = [];
    const fechadas = [];
    for (const e of entregas) {
      if (encerramentoDe(e.eventos, e.id).encerrada || !e.eventos.some((x) => idDe(x) === id)) continue;
      const daEntrega = abertasDe(e.eventos, fatosDe(e.id)).filter((p) => p.id === id);
      const aberta = daEntrega.find((p) => p.gatilho === 'd');
      if (aberta !== undefined) achadas.push({ rotulo: e.id, dir: e.dir, eventos: e.eventos, abertas: [aberta] });
      if (daEntrega.length > 0) abertas.push(e.id);
      else if (foiPergunta(e.eventos, id)) fechadas.push(e.id);
    }
    return { achadas, abertas, fechadas, ilegiveis: ilegiveis.map((i) => i.id) };
  };
  return { lidos: lidos.map(({ fatos, ...l }) => ({ ...l, abertas: abertasDe(l.eventos, fatos) })), fora };
}

/** Procura a pergunta e valida a resposta. Devolve `{ok, ...}`; lança `Falha` quando uma fonte não lê. */
function avaliar(raiz, ctxHook, id, opcao) {
  const mundo = lerMundo(raiz, ctxHook);
  const achadas = [];
  let respondida = false;
  let jaFoiAqui = false;
  for (const l of mundo.lidos) {
    if (l.abertas.some((p) => p.id === id)) achadas.push(l);
    else {
      if (respostaValida(l.abertas, id, opcao ?? 1, l.eventos).erro === 'respondida') respondida = true;
      if (foiPergunta(l.eventos, id)) jaFoiAqui = true; // pergunta daqui fechada por outro caminho (a Sombra, `fila.resolvida`, adiada) ou de outro tipo: também não se procura fora
    }
  }
  if (achadas.length >= 2) {
    return { ok: false, erro: 'ambigua', mensagem: `a pergunta ${id} existe nos diários de ${achadas.map((a) => a.rotulo).join(' e ')}; nada foi gravado` };
  }
  let fora = false;
  if (achadas.length === 0) {
    if (respondida) return { ok: false, erro: 'respondida', mensagem: `a pergunta ${id} já foi respondida; nada foi gravado` };
    // GM-36 T7: só o botão (a digitada nunca grava em outra entrega), nunca a sessão de vaga (a posse é da vaga, não da entrega) e nunca o id que já foi pergunta daqui
    if (opcao === null || sessaoDeVaga() || jaFoiAqui) return { ok: false, erro: 'inexistente', mensagem: `não há pergunta aberta ${id} neste diário; ${ONDE}; nada foi gravado` };
    const f = mundo.fora(id);
    const nomes = (lista) => lista.join(' e ');
    if (f.fechadas.length >= 1) return { ok: false, erro: 'respondida', mensagem: `a pergunta ${id} já foi respondida, fechada ou adiada na entrega ${nomes(f.fechadas)}; nada foi gravado` };
    if (f.abertas.length >= 2) return { ok: false, erro: 'ambigua', mensagem: `a pergunta ${id} está aberta nas entregas ${nomes(f.abertas)}; ${ONDE}; nada foi gravado` };
    if (f.ilegiveis.length >= 1) return { ok: false, erro: 'diario_ilegivel', mensagem: `não consegui ler o diário de ${nomes(f.ilegiveis)}, então não provo onde a pergunta ${id} está; nada foi gravado` };
    if (f.achadas.length === 0) return { ok: false, erro: 'inexistente', mensagem: `não há pergunta aberta ${id} neste diário; ${ONDE}; nada foi gravado` }; // o mesmo texto de quem não procura fora: a sessão de vaga e a de fora dão a mesma saída
    achadas.push(f.achadas[0]);
    fora = true;
  }
  const [a] = achadas;
  if (opcao === null) return { ok: true, dir: a.dir, rotulo: a.rotulo, eventos: a.eventos, abertas: a.abertas };
  const v = respostaValida(a.abertas, id, opcao, a.eventos);
  if (!v.ok) {
    return { ok: false, erro: v.erro, mensagem: v.erro === 'opcao_fora' ? `a opção ${opcao} não existe na pergunta ${id} (há ${a.abertas.find((p) => p.id === id).opcoes.length}); nada foi gravado` : `pergunta ${id}: ${v.erro}; nada foi gravado` };
  }
  return { ok: true, dir: a.dir, entrega: a.rotulo, rotulo: v.rotulo, eventos: a.eventos, abertas: a.abertas, ...(fora ? { fora: true, texto: a.abertas.find((p) => p.id === id).texto } : {}) };
}

function gravar(raiz, dir, sessao, tipo, dados) {
  let autor = 'desconhecido';
  try { autor = git(raiz, 'config', 'user.email') || autor; } catch { /* sem user.email: o diário aceita "desconhecido" */ }
  const r = diario.append(dir, sessao, { ts: new Date().toISOString(), autor, sessao, agente: 'orquestrador', tipo, dados });
  if (!r.ok) throw new Falha('evento_nao_gravado', `${tipo} não gravado: ${r.erro}`);
  if (r.gravado !== 'evento') throw new Falha('evento_nao_gravado', `${tipo} recusado pelo diário (canário ou tamanho)`);
}

/**
 * GM-15 T35 (r.9, r.14): "agora não" para o id `<sessao>:<seq>`. Vale para pergunta ABERTA (`adiamentoValido`, rótulo "agora não") e para o pedido de
 * /clear em curso desta sessão (`pedidoDeClear` com a leitura própria de `medicaoDoPouso`, a mesma de `loop.mjs proxima`; rótulo com o contexto medido,
 * que a volta em +10 p.p. lê). Grava `{pergunta, rotulo}` (a forma própria do adiamento, formas.ts: sem `opcao`) e relê. `{ok, ...}` ou Falha.
 */
async function adiar(raiz, ctxHook, sessao, id) {
  const { medicaoDoPouso } = await import('./loop.mjs'); // depois da posse: loop.mjs puxa vaga.js, que pode faltar
  const x = lerX(process.env.GABARITO_POUSO_X).x;
  const medicao = medicaoDoPouso(raiz, ctxHook.sessao, x);
  const achadas = [];
  for (const l of lerDiarios(raiz, ctxHook)) {
    if (adiamentoValido(l.abertas, id).ok) achadas.push({ dir: l.dir, rotulo: l.rotulo, gravar: adiamentoValido(l.abertas, id).rotulo });
    const clear = pedidoDeClear(l.eventos, false, medicao);
    if (clear.pendente && !clear.adiado && clear.id === id) achadas.push({ dir: l.dir, rotulo: l.rotulo, gravar: rotuloAdiamentoClear(clear.percent) });
  }
  if (achadas.length === 0) return bloquear(`inexistente: não há pergunta aberta nem pedido de limpar a conversa ${id} para adiar; nada foi gravado`);
  if (achadas.length >= 2) return bloquear(`ambigua: ${id} existe nos diários de ${achadas.map((a) => a.rotulo).join(' e ')}; nada foi gravado`);
  const [a] = achadas;
  gravar(raiz, a.dir, sessao, 'dono.resposta', { pergunta: id, rotulo: a.gravar });
  const lido = diario.lerEstrito(a.dir);
  if (!lido.ok) throw new Falha('resposta_sem_efeito', `o adiamento foi gravado mas o diário não relê (${lido.motivo}); confira o diário`);
  const ultima = respostasDe(lido.eventos, id).pop();
  if (ultima?.dados?.rotulo !== a.gravar || ultima.sessao !== sessao) throw new Falha('resposta_sem_efeito', 'a releitura não mostra o adiamento gravado; confira o diário');
  return { systemMessage: `Resposta registrada: ${a.gravar}.` };
}

/** Itens do lote das recomendadas nos diários lidos (`loteRecomendadas`, perguntas.ts), cada um com o diário dele. */
const itensDoLote = (lidos) => lidos.flatMap((l) => loteRecomendadas(l.abertas).map((i) => ({ ...i, dir: l.dir })));

/**
 * GM-15 T35 (r.16, D-G12 4, C6): "aprovar todas as recomendadas". `lote` só mostra (quantas, 1 linha de cada, o comando com a impressão) e não grava;
 * `lote <impressão>` grava 1 `dono.resposta {pergunta, opcao, rotulo}` por item com o rótulo recomendado, só se o lote é o MESMO que o dono viu, e relê.
 */
function lote(raiz, ctxHook, sessao, impressao) {
  const itens = itensDoLote(lerDiarios(raiz, ctxHook));
  if (itens.length === 0) return bloquear('nenhuma pergunta aberta com opção recomendada; nada foi gravado');
  const imp = impressaoDoLote(itens);
  if (impressao === null) {
    const linhas = itens.map((i, k) => `${k + 1}) ${i.texto} ⇒ ${i.rotulo}`).join('; ');
    return bloquear(`${itens.length} ${itens.length === 1 ? 'pergunta' : 'perguntas'} com recomendação: ${linhas}. Para gravar ${itens.length === 1 ? 'esta resposta' : `as ${itens.length}`}, digite /${COMANDO} lote ${imp}; nada foi gravado`, 'Confirme o lote');
  }
  if (impressao !== imp) return bloquear(`o lote mudou desde que você o viu (outra pergunta abriu ou fechou); peça de novo com /${COMANDO} lote; nada foi gravado`);
  for (const i of itens) gravar(raiz, i.dir, sessao, 'dono.resposta', { pergunta: i.id, opcao: i.opcao, rotulo: i.rotulo });
  const depois = lerDiarios(raiz, ctxHook);
  const abertos = new Set(depois.flatMap((l) => l.abertas.map((p) => p.id)));
  const faltou = itens.filter((i) => abertos.has(i.id) || !depois.some((l) => respostasDe(l.eventos, i.id).some((r) => r.dados.rotulo === i.rotulo && r.sessao === sessao)));
  if (faltou.length > 0) throw new Falha('resposta_sem_efeito', `${faltou.length} do lote não aparecem fechadas na releitura (${faltou.map((i) => i.id).join(', ')}); confira o diário`);
  return { systemMessage: `Respostas registradas: ${itens.length} ${itens.length === 1 ? 'recomendada' : 'recomendadas'}.` };
}

const respostasDe = (eventos, id) => eventos.filter((e) => e.tipo === 'dono.resposta' && e.dados?.pergunta === id && 'rotulo' in e.dados);

/** Núcleo puro de decisão: devolve o objeto a imprimir, ou `null` para silêncio. Nunca lança. `opcoes.antes`/`depois`: só o teste usa; `opcoes.orcamentoMs`: o teto da procura do plano no git, só do processo do hook. GM-37 T8: a causa do git que não respondeu vai no fim do texto, 1 vez. */
export async function decidir(texto, cwdProcesso = process.cwd(), opcoes = {}) {
  avisoDoGit = undefined;
  padrao = undefined;
  orcamentoMs = opcoes.orcamentoMs;
  const saida = await decidirSemAviso(texto, cwdProcesso, opcoes);
  if (avisoDoGit === undefined) return saida;
  const campo = saida.systemMessage === undefined ? 'reason' : 'systemMessage';
  const { saidaDoAviso } = await import('./loop.mjs'); // já carregado: foi ele que deu o aviso
  return { ...saida, [campo]: `${saida[campo].replace(/\.$/, '')}. Aviso: ${avisoDoGit}; ${saidaDoAviso(campo === 'systemMessage')}.` };
}

async function decidirSemAviso(texto, cwdProcesso, opcoes) {
  try {
    if (texto === null || String(texto).trim() === '') return bloquear('stdin do hook ausente; nada foi gravado');
    let o;
    try { o = JSON.parse(texto); } catch { return bloquear('stdin do hook não é JSON; nada foi gravado'); }
    if (!ehObj(o)) return bloquear('stdin do hook não é um objeto JSON; nada foi gravado');
    if (o.command_name !== COMANDO) return null;
    if (Object.hasOwn(o, 'agent_id')) return bloquear('pedido de subagent (agent_id presente): só o dono responde, digitando o comando; nada foi gravado');
    if (!(await podeTrabalharNaVaga())) return bloquear(SEM_POSSE);
    const args = o.command_args;
    if (typeof args !== 'string') return bloquear(`argumento ${JSON.stringify(args ?? null)} inválido (uso: /${COMANDO} <pergunta> <n>); nada foi gravado`);
    if (args.length > ARGS_MAX) return bloquear(`argumento com ${args.length} caracteres, acima do limite de ${ARGS_MAX}; nada foi gravado`);
    const palavras = args.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, '').split(/[ \t\r\n]+/).filter((p) => p !== '');
    if (palavras.length === 0) return bloquear(`falta a pergunta e a opção (uso: /${COMANDO} <pergunta> <n>); nada foi gravado`);
    const id = palavras[0];
    // GM-15 T35 (r.16): `lote` e `lote <impressão>` (o resto do caminho é o mesmo: sessão, raiz, gravação e releitura)
    const ehLote = id === 'lote' && (palavras.length === 1 || (palavras.length === 2 && /^[0-9a-f]{12}$/.test(palavras[1])));
    const ehAdiar = palavras.length === 2 && palavras[1] === 'agora';
    if (ehLote || ehAdiar) {
      if (ehAdiar && (!ID_PERGUNTA_RE.test(id) || /^herdar:/.test(id))) return bloquear(`pergunta ${JSON.stringify(id.slice(0, 60))} fora da forma <sessao>:<seq>; nada foi gravado`);
      const sessaoStdin = typeof o.session_id === 'string' && SESSAO_RE.test(o.session_id) ? o.session_id : null;
      const cwd = typeof o.cwd === 'string' && o.cwd !== '' ? o.cwd : cwdProcesso;
      let raiz;
      try { raiz = await raizPrincipal(cwd); } catch (e) { return recusaDaRaiz(e); }
      const ctxHook = { sessao: sessaoStdin, cwd, ...(await carregarDoLoop(cwd)), ...(await leituraDoPainel()) };
      return ehLote ? lote(raiz, ctxHook, sessaoStdin ?? SESSAO_PADRAO, palavras.length === 2 ? palavras[1] : null) : await adiar(raiz, ctxHook, sessaoStdin ?? SESSAO_PADRAO, id);
    }
    if (/^herdar:/.test(id)) return bloquear('perguntas de herança não são respondidas por este comando; nada foi gravado');
    if (!ID_PERGUNTA_RE.test(id)) return bloquear(`pergunta ${JSON.stringify(id.slice(0, 60))} fora da forma <sessao>:<seq>; nada foi gravado`);
    if (palavras.length === 1) return bloquear(`falta a opção (uso: /${COMANDO} ${id} <n>); nada foi gravado`);
    const porBotao = palavras.length === 2 && OPCAO_RE.test(palavras[1]);

    const sessaoStdin = typeof o.session_id === 'string' && SESSAO_RE.test(o.session_id) ? o.session_id : null;
    const sessao = sessaoStdin ?? SESSAO_PADRAO;
    const cwd = typeof o.cwd === 'string' && o.cwd !== '' ? o.cwd : cwdProcesso;
    let raiz;
    try { raiz = await raizPrincipal(cwd); } catch (e) { return recusaDaRaiz(e); }
    const ctxHook = { sessao: sessaoStdin, cwd, ...(await carregarDoLoop(cwd)), ...(await leituraDoPainel()) };

    const opcao = porBotao ? Number(palavras[1]) : null;
    const a = avaliar(raiz, ctxHook, id, opcao);
    if (!a.ok) return bloquear(`${a.erro}: ${a.mensagem}`);

    if (!porBotao) {
      // resposta digitada: só {pergunta, sha256, chars}; o texto nunca entra no diário
      gravar(raiz, a.dir, sessao, 'dono.resposta', { pergunta: id, sha256: sha256(args), chars: [...args].length });
      return bloquear('resposta não reconhecida: o painel só aceita um dos botões da pergunta (nada do que você digitou foi guardado, só a impressão digital); use o botão');
    }

    opcoes.antes?.();
    const de_novo = avaliar(raiz, ctxHook, id, opcao);
    if (!de_novo.ok) return bloquear(`${de_novo.erro}: ${de_novo.mensagem}`);
    if (de_novo.dir !== a.dir || de_novo.rotulo !== a.rotulo) return bloquear(`a pergunta ${id} mudou de lugar entre a conferência e a gravação; responda de novo; nada foi gravado`);
    gravar(raiz, de_novo.dir, sessao, 'dono.resposta', { pergunta: id, opcao, rotulo: de_novo.rotulo });
    opcoes.depois?.();

    // O que só o disco revela: reler e conferir que a resposta subiu, é a única e a pergunta saiu das abertas.
    const lido = diario.lerEstrito(de_novo.dir);
    if (!lido.ok) throw new Falha('resposta_sem_efeito', `a resposta foi gravada mas o diário não relê (${lido.motivo}); confira o diário`);
    // ordem do diário (ts, sessao, seq): a mesma de `trilhaDe`, para "a primeira" daqui ser a que vale lá
    const minhas = respostasDe(lido.eventos, id).sort((x, y) => Date.parse(x.ts) - Date.parse(y.ts) || (x.sessao < y.sessao ? -1 : x.sessao > y.sessao ? 1 : 0) || x.seq - y.seq);
    if (minhas.length !== 1) {
      return bloquear(`a pergunta ${id} recebeu ${minhas.length} respostas ao mesmo tempo (outra sessão respondeu junto); a sua ficou no diário, mas vale a primeira (${minhas[0].dados.rotulo}) — confira o painel`, 'Resposta gravada');
    }
    if (avaliar(raiz, ctxHook, id, opcao).ok) throw new Falha('resposta_sem_efeito', `a pergunta ${id} continua aberta depois da resposta; confira o diário`);
    if (minhas[0].dados.opcao !== opcao || minhas[0].dados.rotulo !== de_novo.rotulo || minhas[0].sessao !== sessao) {
      throw new Falha('resposta_sem_efeito', 'a releitura não mostra a resposta gravada; confira o diário');
    }
    // GM-36 T7: a resposta que foi para outra entrega que não a da branch diz qual é e qual era a pergunta
    if (de_novo.fora === true) return { systemMessage: `Resposta registrada na ${de_novo.entrega}: ${de_novo.rotulo} (pergunta: ${JSON.stringify(String(de_novo.texto))}).` }; // sem corte próprio: a forma do diário já limita o texto (nota e `duvida.aberta` ≤ 160); o item da fila da operação junta comando (≤ 200), task e motivo (≤ 500), até cerca de 730, e o dono lê a pergunta inteira
    return { systemMessage: `Resposta registrada: ${de_novo.rotulo}.` };
  } catch (e) {
    if (e instanceof Falha) return bloquear(`${e.erro}: ${e.message}`);
    return bloquear(`o hook falhou (${e instanceof Error ? e.message : String(e)}); nada foi gravado`);
  }
}

/** GM-37 T8: o teto da soma de todo git da procura do plano, só no processo do hook (10 s para tudo): quem importa este módulo segue com o prazo por chamada. */
const ORCAMENTO_DA_PROCURA_MS = 1000;

async function principal() {
  let texto = null;
  try { texto = readFileSync(0, 'utf8'); } catch { /* stdin ausente */ }
  const saida = await decidir(texto, undefined, { orcamentoMs: ORCAMENTO_DA_PROCURA_MS });
  if (saida !== null) process.stdout.write(`${JSON.stringify(saida)}\n`);
  process.exitCode = 0;
}

if (ehEntrypoint(import.meta.url)) await principal();
