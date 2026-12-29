/**
 * GM-28 T7 (REQ-FLX-1): a checagem rápida do `concluir`. Lê `gates.rapidos` (a forma de `gates.suites`, a mesma `normalizarSuites`) e roda cada comando na worktree da task,
 * em série, com teto por comando e no total. O processo que estoura o teto recebe SIGKILL com o grupo de processos dele, por PID guardado: nunca por nome.
 * Limite: quem sai do grupo (setsid, daemon) não é alcançado pelo kill; a resposta não espera por ele (ver GRACA_MS).
 * Este arquivo não grava nada e não conhece o diário: devolve o que viu e quem chama decide a recusa.
 */
import { spawn } from 'node:child_process';
import { normalizarSuites } from './suites.mjs';

/** Teto por comando e no total, abaixo dos 120 s da ferramenta de comando do agente. */
export const TETO_CMD_MS = 60_000;
export const TETO_TOTAL_MS = 90_000;
/** Linhas do fim da saída que a recusa mostra. */
export const LINHAS_DA_SAIDA = 40;
/** Do que a saída guarda na memória: o fim, nunca o que um comando falador despejou inteiro. */
const BYTES_MAX = 256 * 1024;
/** Do que a recusa mostra: o fim, até este tanto de bytes (uma linha única enorme, como código minificado, não vira 1 MB de recusa). */
export const BYTES_MOSTRADOS = 4096;
/** Depois do `exit` (ou do kill do teto) a resposta espera o `close` só por este tempo: quem herdou a saída e saiu do grupo (setsid) a segura aberta, e a checagem não espera por ele. */
export const GRACA_MS = 500;

/**
 * Os tetos efetivos. A variável de ambiente só os BAIXA (o teste não espera 60 s); valor maior que o teto, zero, negativo ou que não é inteiro positivo vale o teto.
 * Não há valor que desligue ou alargue a checagem.
 */
export function tetosDoAmbiente(env = process.env) {
  const baixa = (nome, teto) => {
    const v = env[nome];
    if (!/^[1-9][0-9]{0,9}$/.test(v)) return teto;
    return Math.min(Number(v), teto);
  };
  return { cmd: baixa('GABARITO_RAPIDOS_TETO_MS', TETO_CMD_MS), total: baixa('GABARITO_RAPIDOS_TETO_TOTAL_MS', TETO_TOTAL_MS) };
}

/**
 * `gates.rapidos` de uma config já lida. Ausente (`undefined`) e `[]` ⇒ nada a rodar, sem erro. Lista torta, item sem `cmd` ou item com `cwd` ⇒ `erros`: nunca vira "sem checagem".
 * `cwd` vale em gates.suites mas não aqui (a checagem roda na raiz da worktree): recusa em vez de descartar em silêncio.
 * @returns {{ rapidos: {nome: string, cmd: string}[], erros: string[] }}
 */
export function rapidosDaConfig(cfg) {
  const lista = cfg?.gates?.rapidos;
  if (lista === undefined) return { rapidos: [], erros: [] };
  const { suites, erros } = normalizarSuites(lista);
  const comCwd = (Array.isArray(lista) ? lista : [])
    .map((it, i) => ({ it, i }))
    .filter(({ it }) => it !== null && typeof it === 'object' && !Array.isArray(it) && 'cwd' in it)
    .map(({ it, i }) => `gates.rapidos "${typeof it.nome === 'string' && it.nome !== '' ? it.nome : `suite-${i + 1}`}": o campo cwd não vale na checagem rápida (ela roda na raiz da worktree); tire o campo`);
  return {
    rapidos: suites.map((s) => ({ nome: s.nome, cmd: s.cmd })),
    erros: [...erros.map((e) => e.replace(/^suíte /, 'gates.rapidos ').replace(/^suítes /, 'gates.rapidos ')), ...comCwd],
  };
}

/** As últimas `n` linhas não vazias do fim, sem códigos de cor, e no máximo BYTES_MOSTRADOS bytes do fim. */
export function fimDaSaida(texto, n = LINHAS_DA_SAIDA) {
  // eslint-disable-next-line no-control-regex
  const limpo = String(texto).replace(/\u001b\[[0-9;]*[A-Za-z]/g, '').replace(/\r/g, '');
  const linhas = limpo.split('\n').filter((l) => l.trim() !== '').slice(-n).join('\n');
  const bytes = Buffer.from(linhas, 'utf8');
  return bytes.length <= BYTES_MOSTRADOS ? linhas : bytes.subarray(-BYTES_MOSTRADOS).toString('utf8').replace(/^\uFFFD+/, '');
}

/** Mata o grupo do processo (o shell e tudo que ele criou). O PID é o que ESTE módulo iniciou; ausente ou já morto não é erro. */
function matarGrupo(pid) {
  try { process.kill(-pid, 'SIGKILL'); } catch { /* o grupo já acabou */ }
}

function rodarUm({ nome, cmd }, { cwd, env, limiteMs }) {
  return new Promise((resolve) => {
    let saida = '';
    let estourou = false;
    let feito = false;
    let fimDoProcesso = { code: null, sinal: null };
    let filho;
    const timers = [];
    const sinais = [];
    const finalizar = (r) => {
      if (feito) return;
      feito = true;
      for (const t of timers) clearTimeout(t);
      for (const [s, h] of sinais) process.off(s, h);
      // solta a referência: o pipe que um descendente fora do grupo mantém aberto não prende o processo nem a resposta
      try { filho?.stdout?.destroy(); filho?.stderr?.destroy(); } catch { /* já fechado */ }
      resolve(r);
    };
    // SIGINT/SIGTERM no `concluir`: o grupo guardado morre com ele (o comando é `detached` e não recebe o sinal sozinho); depois o sinal segue o curso normal.
    // Os ouvintes entram ANTES do spawn (um sinal no intervalo mataria o processo pelo padrão e deixaria o grupo vivo) e leem o pid na hora do sinal.
    const ligarSinais = () => {
      for (const s of ['SIGINT', 'SIGTERM']) {
        const h = () => {
          matarGrupo(filho?.pid);
          for (const [x, hh] of sinais) process.off(x, hh);
          process.kill(process.pid, s);
        };
        sinais.push([s, h]);
        process.on(s, h);
      }
    };
    ligarSinais();
    try {
      filho = spawn(cmd, { shell: true, detached: true, cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      finalizar({ ok: false, motivo: 'vermelho', nome, saida: `não executou: ${e.message}` });
      return;
    }
    const pid = filho.pid;
    const resultado = () => {
      const { code, sinal } = fimDoProcesso;
      if (estourou) return { ok: false, motivo: 'lento', nome, saida: fimDaSaida(saida) };
      if (code === 0) return { ok: true, nome };
      return { ok: false, motivo: 'vermelho', nome, saida: fimDaSaida(saida), ...(code === null ? { sinal } : { rc: code }) };
    };
    const junta = (b) => { saida = (saida + b.toString('utf8')).slice(-BYTES_MAX); };
    filho.stdout.on('data', junta);
    filho.stderr.on('data', junta);
    // estouro: o SIGKILL no grupo mata o shell, o `exit` dele chega e a resposta sai pela graça abaixo (sem esperar o `close`)
    const teto = setTimeout(() => { estourou = true; matarGrupo(pid); }, limiteMs);
    timers.push(teto);
    filho.on('error', (e) => { matarGrupo(pid); finalizar({ ok: false, motivo: 'vermelho', nome, saida: `não executou: ${e.message}` }); });
    // O comando acabou (`exit`): o grupo inteiro sai com ele, passe ou falhe. Filho em segundo plano que ficou com a saída aberta não segura a checagem até o teto nem fica vivo atrás dela.
    filho.on('exit', (code, sinal) => {
      fimDoProcesso = { code, sinal };
      matarGrupo(pid);
      // saiu a tempo: o teto não vale mais na graça (um descendente que segura a saída não faz dele um estouro)
      clearTimeout(teto);
      timers.push(setTimeout(() => finalizar(resultado()), GRACA_MS));
    });
    filho.on('close', () => finalizar(resultado()));
  });
}

/**
 * Roda os comandos em série na ordem da lista; o 1º que não passa encerra. Cada comando tem `min(teto por comando, o que resta do total)`; sem o que restar, o próximo nem começa (`lento`).
 * @returns {Promise<{ok: true, rodados: string[]} | {ok: false, motivo: 'vermelho'|'lento', nome: string, saida: string, rc?: number, sinal?: string, limite?: 'comando'|'total'}>}
 */
export async function rodarRapidos({ rapidos, cwd, env, tetos, agora = () => Date.now() }) {
  const inicio = agora();
  const rodados = [];
  for (const r of rapidos) {
    const resta = tetos.total - (agora() - inicio);
    if (resta <= 0) return { ok: false, motivo: 'lento', nome: r.nome, saida: '', limite: 'total' };
    const limiteMs = Math.min(tetos.cmd, resta);
    const res = await rodarUm(r, { cwd, env, limiteMs });
    if (!res.ok) return res.motivo === 'lento' ? { ...res, limite: limiteMs < tetos.cmd ? 'total' : 'comando' } : res;
    rodados.push(r.nome);
  }
  return { ok: true, rodados };
}
