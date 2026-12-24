#!/usr/bin/env node
/**
 * Relógio sem modelo (GM-33 T25, REQ-REL-1): a cada minuto o mod roda `relogio.mjs volta` e só abre turno da regente quando há AÇÃO NOVA.
 * Nenhuma volta chama o modelo: lê o diário da entrega da branch, a pausa, os agentes vivos e as sessões de cada conta, e decide em código.
 *
 *   relogio.mjs volta      stdin (JSON, opcional) `{agentes, propria, nativo}`; stdout `{ok, ativo, abrir, chave, linhas, avisos, escalar}`; grava `.harness/contexto/relogio.json`
 *
 * Regras (`decidirVolta`, pura):
 *   - Parada do núcleo (`loop.parar` aberto no diário, ou `parar` do núcleo) FURA a espera, a pausa, o agente vivo e o teste em curso: cada parada é 1 chave e abre turno na volta seguinte.
 *   - Ação do núcleo (despachar, integrar, resolver, pousar...) só vale com OCIOSIDADE: sem pausa (a espera declarada é do núcleo: cobre o que está em voo, e despachar/integrar com nada em voo seguem valendo, como no Stop), sem agente vivo (`vivosDe` do núcleo, sem a regra do pouso:
 *     `waiting` entregue conta como vivo) e sem teste em curso (recurso serial com marca viva). Espera e pausa calam só isto.
 *   - 1 turno por chave nova: o que já foi dito e segue igual não reabre (60 voltas sem mudança: 0 turnos). Vários avisos da mesma volta viram um turno só.
 *   - Sessão ociosa (`idle`) que não é a da regente, com ação pronta: 1 aviso por 5 min, 3 seguidos sem progresso, depois `escalar` (item para a fila do orquestrador). `waiting` (permissão) nunca recebe mensagem.
 *     Com o aviso nativo de ociosidade (`nativo`), o relógio não manda mensagem à sessão.
 *   - A consulta de sessões usa a conta de cada vaga (`contasConhecidas`): 1 leitura por conta, cada uma com a sua.
 * Limites declarados: a entrega de aviso direto a outra sessão e o aviso nativo dependem da MA-4 (não medida); aqui só se decide a quem avisar e o que dizer (`avisos`), o envio é do mod.
 * O estado é gravado na volta, antes de o mod abrir o turno: turno que o mod não conseguiu abrir não se repete (o Stop e o cartão ainda dizem a ação).
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { ehEntrypoint } from '../lib/cli.mjs';
import { lerConta, viva } from '../lib/agentes.mjs';
import { branchAtual, git, inferirPbi } from '../lib/git.mjs';
import { estadoDaPausa } from '../lib/pausa.mjs';
import { donoDaMarca, euMesmo, lerMarca, projetoDe, usarVaga } from '../lib/restauro.mjs';
import { dirEntrega, lerEstrito } from '../dist/diario.js';
import { temOnboarding } from '../dist/guarda.js';
import { TIPOS_DE_TASK, ordenar, proximaAcao } from '../dist/loop.js';
import { vivosDe } from '../dist/pouso.js';
import { contasConhecidas, rodarProcesso } from './loop-vaga.mjs';
import { situacoesDasDonas } from './loop-dono.mjs';
import { ARQUIVO_RELOGIO, PARADO_MS, relogioParado } from './cartao-sessao.mjs';

export const INTERVALO_MS = 60_000;
export const JANELA_AVISO_MS = 5 * 60_000;
export const SEM_PROGRESSO_MAX = 3;
export const REPETE_ESCALAR_MS = 15 * 60_000;
const ARQUIVO_ESTADO = ARQUIVO_RELOGIO;
const CHAVES_MAX = 200;
const ACOES_CALADAS = new Set(['esperar', 'concluir']);

const ehObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const hash = (partes) => createHash('sha256').update(partes.join('\n')).digest('hex').slice(0, 16);
const ate = (s, n = 160) => String(s).replace(/[\r\n\t]+/g, ' ').slice(0, n);

/** Estado anterior em forma fixa; qualquer defeito vira estado vazio (a volta recomeça, nunca lança). */
export function estadoInicial(bruto) {
  const o = ehObj(bruto) ? bruto : {};
  const notificadas = Array.isArray(o.notificadas) ? o.notificadas.filter((k) => typeof k === 'string').slice(-CHAVES_MAX) : [];
  const avisos = {};
  if (ehObj(o.avisos)) {
    for (const [k, v] of Object.entries(o.avisos)) {
      if (ehObj(v) && typeof v.chave === 'string' && Number.isSafeInteger(v.n) && Number.isFinite(v.ultimoMs)) avisos[k] = { chave: v.chave, n: v.n, ultimoMs: v.ultimoMs, escalado: v.escalado === true };
    }
  }
  return { notificadas, avisos };
}

/** O que uma ação do núcleo diz em uma linha (sem o texto livre do plano). */
function linhaDaAcao(id, a) {
  const alvo = Array.isArray(a.itens) ? a.itens.map((i) => `${i?.task ?? '?'}${i?.papel ? ` (${i.papel})` : ''}`).join(', ') : Array.isArray(a.tasks) ? a.tasks.join(', ') : typeof a.task === 'string' ? a.task : '';
  return `${id}: ${a.tipo}${a.motivo ? ` ${a.motivo}` : ''}${alvo ? ` ${alvo}` : ''}`;
}
const detalheDaAcao = (a) => hash([a.tipo, a.motivo ?? '', JSON.stringify(a.itens ?? a.tasks ?? a.task ?? '')]);

/**
 * A decisão de UMA volta. Pura: tudo que ela lê vem em `f`.
 * `f`: `{agoraMs, entregas: [{id, acao, parada}], pausa, vivos, testeEmCurso, sessoes: [{conta, ok, sessoes}], propria, nativo}`.
 * `estado`: o da volta anterior (`estadoInicial`). Devolve `{abrir, chave, linhas, avisos, escalar, estado}`.
 */
export function decidirVolta(f, estadoAnterior) {
  const ant = estadoInicial(estadoAnterior);
  const agoraMs = f.agoraMs;
  const parou = []; // furam espera, pausa, agente vivo e teste
  const acoes = []; // só com ociosidade
  for (const e of f.entregas ?? []) {
    const motivosDoDiario = new Set();
    if (e.parada) {
      motivosDoDiario.add(e.parada.motivo);
      parou.push({ chave: `parada:${e.id}:${e.parada.motivo}:${e.parada.id}`, linha: `${e.id}: parada ${e.parada.motivo}${e.parada.task ? ` ${e.parada.task}` : ''}` });
    }
    const a = e.acao;
    if (!ehObj(a) || typeof a.tipo !== 'string') continue;
    if (a.tipo === 'parar') {
      if (!motivosDoDiario.has(a.motivo)) parou.push({ chave: `parada:${e.id}:${a.motivo ?? '?'}:nucleo`, linha: linhaDaAcao(e.id, a) });
    } else if (!ACOES_CALADAS.has(a.tipo)) {
      acoes.push({ chave: `acao:${e.id}:${a.tipo}:${detalheDaAcao(a)}`, linha: linhaDaAcao(e.id, a) });
    }
  }
  const ocioso = f.pausa !== true && !(f.vivos > 0) && f.testeEmCurso !== true;
  const valem = ocioso ? [...parou, ...acoes] : parou;
  const presentes = new Set([...parou, ...acoes].map((c) => c.chave));
  const jaDitas = new Set(ant.notificadas.filter((k) => presentes.has(k)));
  const novas = valem.filter((c) => !jaDitas.has(c.chave));
  const abrir = novas.length > 0;
  const chave = abrir ? hash(novas.map((c) => c.chave).sort()) : null;

  // aviso direto às outras sessões ociosas, só com ação pronta (as da regente seguem pelo turno)
  const avisos = [];
  const escalar = [];
  const avisosNovos = {};
  const prontas = ocioso ? acoes : [];
  const chaveDasAcoes = prontas.length > 0 ? hash(prontas.map((c) => c.chave).sort()) : null;
  if (chaveDasAcoes !== null && f.nativo !== true) {
    const texto = `gabarito: há ação pronta no loop (${prontas.map((c) => ate(c.linha, 80)).join('; ')}); siga o loop da entrega.`;
    for (const l of f.sessoes ?? []) {
      if (!ehObj(l) || l.ok !== true) continue;
      for (const s of l.sessoes ?? []) {
        if (!viva(s) || s.state !== 'idle') continue; // `waiting` (permissão) nunca recebe mensagem
        if (typeof f.propria === 'string' && (s.sessionId === f.propria || s.id === f.propria)) continue;
        const k = `${l.conta}|${s.sessionId ?? s.id ?? s.pid}`;
        const a = ant.avisos[k];
        if (a !== undefined && a.chave === chaveDasAcoes) {
          // o item da fila não abriu (a sessão segue ociosa com a mesma ação): o pedido se repete a cada REPETE_ESCALAR_MS, nunca a cada volta
          if (a.escalado && agoraMs - a.ultimoMs >= REPETE_ESCALAR_MS) {
            escalar.push({ conta: l.conta, sessionId: s.sessionId ?? s.id ?? null, pid: s.pid, avisos: a.n, linhas: prontas.map((c) => c.linha) });
            avisosNovos[k] = { ...a, ultimoMs: agoraMs };
            continue;
          }
          if (a.escalado || agoraMs - a.ultimoMs < JANELA_AVISO_MS) { avisosNovos[k] = a; continue; }
          if (a.n >= SEM_PROGRESSO_MAX) {
            escalar.push({ conta: l.conta, sessionId: s.sessionId ?? s.id ?? null, pid: s.pid, avisos: a.n, linhas: prontas.map((c) => c.linha) });
            avisosNovos[k] = { ...a, escalado: true, ultimoMs: agoraMs };
            continue;
          }
          avisos.push({ conta: l.conta, sessionId: s.sessionId ?? s.id ?? null, pid: s.pid, texto });
          avisosNovos[k] = { chave: chaveDasAcoes, n: a.n + 1, ultimoMs: agoraMs, escalado: false };
        } else {
          avisos.push({ conta: l.conta, sessionId: s.sessionId ?? s.id ?? null, pid: s.pid, texto });
          avisosNovos[k] = { chave: chaveDasAcoes, n: 1, ultimoMs: agoraMs, escalado: false };
        }
      }
    }
  }
  return {
    abrir,
    chave,
    linhas: novas.map((c) => c.linha),
    avisos,
    escalar,
    estado: { notificadas: [...jaDitas, ...novas.map((c) => c.chave)].slice(-CHAVES_MAX), avisos: avisosNovos },
  };
}

// ─────────────────────────────────────────────────────────────── leitura dos fatos

const ENV_DA_VAGA = ['GABARITO_VAGA_TOKEN'];

/** O ambiente da leitura de UMA conta: a própria (1ª) segue como está; as outras levam `CLAUDE_CONFIG_DIR` da sua conta. */
export function envDaConta(env, conta, propria) {
  const base = { ...env };
  for (const k of ENV_DA_VAGA) delete base[k];
  return propria ? base : { ...base, CLAUDE_CONFIG_DIR: conta };
}

/** Uma leitura (`claude agents`) por conta conhecida, cada uma com a sua conta. `contas`: `[{conta, raiz}]`, a 1ª é a da sessão. Conta ilegível é `ok: false`, nunca vazia. */
export async function sessoesPorConta({ rodar, contas, env }) {
  const out = [];
  for (let i = 0; i < contas.length; i++) {
    const c = contas[i];
    out.push(await lerConta({ rodar, conta: c.conta, cwd: c.raiz, env: envDaConta(env, c.conta, i === 0) }));
  }
  return out;
}

const raizPrincipalDe = (raiz) => {
  try { return dirname(resolve(raiz, git(['rev-parse', '--git-common-dir'], raiz))); } catch { return raiz; }
};

/** A última `loop.parar` do diário sem evento de task depois dela (a parada aberta), ou `null`. */
export function paradaAberta(eventos) {
  const ord = ordenar(eventos);
  if (!ord.ok) return null;
  const i = ord.eventos.map((e) => e.tipo).lastIndexOf('loop.parar');
  if (i < 0 || ord.eventos.slice(i + 1).some((e) => TIPOS_DE_TASK.includes(e.tipo))) return null;
  const e = ord.eventos[i];
  const motivo = typeof e.dados?.motivo === 'string' ? e.dados.motivo : '?';
  return { motivo, id: `${e.sessao}:${e.seq}`, ...(typeof e.dados?.task === 'string' ? { task: e.dados.task } : {}) };
}

/**
 * Teste em curso = gate com a marca de recurso serial VIVA para este projeto (`<estado>/sujo/<projeto>.<recurso>.json`, `lib/restauro.mjs`): lida, nunca criada nem retirada.
 * Marca de gate morto não conta (já não corre nada); marca ilegível não conta (é do `recurso limpar`). Qualquer falha ⇒ `false`.
 */
export function testeEmCurso(raiz, env = process.env) {
  try {
    const v = usarVaga();
    if (v.erro) return false;
    const pj = projetoDe(raiz);
    if (pj.erro) return false;
    const dir = join(v.vaga.dirDeEstado(env), 'sujo');
    const eu = euMesmo() ?? { pid: -1, inicio: '' };
    for (const n of readdirSync(dir)) {
      const m = /^([0-9a-f]{12})\.(.+)\.json$/.exec(n);
      if (m === null || m[1] !== pj.projeto) continue;
      const l = lerMarca(dir, pj.projeto, m[2]);
      if (l.estado === 'ok' && donoDaMarca(l.marca, eu) === 'vivo') return true;
    }
    return false;
  } catch { return false; }
}

/** Os fatos de UMA volta, lidos do disco e das contas. Nunca lança: o que não se lê vira fato neutro (a ação some, a parada some), e o Stop segue valendo. */
export async function lerFatos(raiz, { agoraMs = Date.now(), agentes = [], propria = null, nativo = false, rodar = rodarProcesso, env = process.env, contas = undefined } = {}) {
  const entregas = [];
  let pbi = null;
  try { pbi = inferirPbi(branchAtual(raiz))?.pbi ?? null; } catch { pbi = null; }
  const pausa = (() => { try { return estadoDaPausa(raiz, raiz).existentes.length > 0; } catch { return false; } })();
  const vivos = vivosDe(agentes);
  if (pbi !== null) {
    const dir = dirEntrega(raiz, pbi);
    const l = lerEstrito(dir);
    if (l.ok) {
      let acao = null;
      try {
        const plano = JSON.parse(readFileSync(join(dir, 'plano.json'), 'utf8'));
        // os mesmos argumentos do Stop (stop-loop.mjs:636): `sessao` (a task da PRÓPRIA regente, com pid nulo ou processo antigo, não é dona viva de outra sessão), `eventos`, `env`; nos sinais, `agora` (sem ele `esperasVigentes` devolve [] e a espera declarada nunca vale) e `donos` (task com dona viva em outra sessão não é retomada)
        const donos = situacoesDasDonas({ plano, eventos: l.eventos, sessao: propria ?? undefined, env }).donos;
        const sinais = { slots: 1, percent: null, x: 50, pausado: pausa, vivos, tokens: null, tetoTokens: null, podePousar: false, donos, agora: new Date(agoraMs).toISOString() };
        acao = proximaAcao(plano, l.eventos, sinais);
        // a pausa e o agente vivo vêm ANTES da parada no núcleo (`esperar` mascara `ci_vermelho`, `teto_rodadas`...): a parada se lê na mesma função, sem espera, e fura a espera
        if (pausa || vivos > 0) {
          const livre = proximaAcao(plano, l.eventos, { ...sinais, pausado: false, vivos: 0 });
          if (livre?.tipo === 'parar') acao = livre;
        }
      } catch { acao = null; }
      entregas.push({ id: pbi, acao, parada: paradaAberta(l.eventos) });
    }
  }
  let sessoes = [];
  try {
    const cs = contas ?? contasConhecidas({ env, c: { raiz } }).contas;
    sessoes = await sessoesPorConta({ rodar, contas: cs, env });
  } catch { sessoes = []; }
  return { agoraMs, entregas, pausa, vivos, testeEmCurso: testeEmCurso(raiz, env), sessoes, propria, nativo };
}

// ─────────────────────────────────────────────────────────────── estado em disco e cartão

const arquivoDe = (raiz) => join(raizPrincipalDe(raiz), '.harness', 'contexto', ARQUIVO_ESTADO);

function lerEstadoGravado(raiz) {
  try { return JSON.parse(readFileSync(arquivoDe(raiz), 'utf8')); } catch { return null; }
}

function gravarEstado(raiz, estado, agoraMs) {
  const fim = arquivoDe(raiz);
  mkdirSync(dirname(fim), { recursive: true });
  const tmp = `${fim}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify({ ativo: true, em: new Date(agoraMs).toISOString(), ...estado })}\n`);
  renameSync(tmp, fim);
}

/** Uma volta inteira: lê os fatos, decide, grava o estado. */
export async function volta(raiz, opcoes = {}) {
  // sem onboarding nada grava em `.harness/` (a regra do sinal do loop): o relógio não liga, e o mod volta a gravar o que os `session_crons` dizem
  if (!temOnboarding(raiz)) return { ativo: false, abrir: false, chave: null, linhas: [], avisos: [], escalar: [], estado: estadoInicial(null) };
  const f = await lerFatos(raiz, opcoes);
  const r = decidirVolta(f, lerEstadoGravado(raiz));
  gravarEstado(raiz, r.estado, f.agoraMs);
  return r;
}

// O leitor do relógio parado mora no `cartao-sessao.mjs` (o cartão é quem o mostra e não importa este módulo: nenhuma volta de import).
export { PARADO_MS, relogioParado };

async function lerStdin() {
  if (process.stdin.isTTY) return {};
  const partes = [];
  for await (const p of process.stdin) partes.push(p);
  try { const o = JSON.parse(Buffer.concat(partes).toString('utf8') || '{}'); return ehObj(o) ? o : {}; } catch { return {}; }
}

export async function main(argv) {
  if (argv[0] !== 'volta' || argv.length !== 1) {
    process.stderr.write('uso: relogio.mjs volta  (stdin opcional: {agentes, propria, nativo})\n');
    return 2;
  }
  const raiz = process.cwd();
  const e = await lerStdin();
  try {
    // `agentes` ausente = nenhum agente; presente e fora da forma (o mod não leu a lista) conta 1 vivo, como o `vivosDe` do núcleo
    const r = await volta(raiz, { agentes: Object.hasOwn(e, 'agentes') ? e.agentes : [], propria: typeof e.propria === 'string' ? e.propria : null, nativo: e.nativo === true });
    process.stdout.write(`${JSON.stringify({ ok: true, ativo: r.ativo !== false, abrir: r.abrir, chave: r.chave, linhas: r.linhas, avisos: r.avisos, escalar: r.escalar })}\n`);
    return 0;
  } catch (err) {
    process.stdout.write(`${JSON.stringify({ ok: false, erro: ate(err?.message ?? 'erro', 120) })}\n`);
    return 1;
  }
}

if (ehEntrypoint(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
