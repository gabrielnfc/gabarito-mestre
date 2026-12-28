/**
 * Caminhada sem LLM da 2.7.2 (GM-31 T13): a fila, o pouso, a vaga e a troca de regente, pelos ADAPTADORES REAIS: `loop.mjs`, `sombra.mjs` e `cartao-sessao.mjs` por processo filho,
 * os gravadores do mod (`mod/painel.mjs`) por `spawnSync`, e o `claude` FALSO (`test/fixtures/gm31/claude`, sempre o primeiro do PATH). Sessão real e LLM nunca.
 * Nenhum passo monta o diário à mão onde há um comando que o grava; cada passo confere o estado gravado.
 *
 * Passos (REQ-FIL-1, REQ-SES-1):
 *  1. `anotar --tipo duvida --categoria tecnica --task T3` ⇒ `proxima` traz `resolver` com a dúvida e a T1/T2 em `junto` ⇒ `sombra.mjs perguntar --duvida` e `registrar` ⇒ o item fecha e a T3 volta ao despacho;
 *  2. contexto no limite com a dúvida aberta ⇒ `proxima` pede `pousar` antes da fila ⇒ `pousar` ⇒ `/clear` SIMULADO (`sessao.inicio {clear}` de outra sessão; o real não roda no CI, S8 REFUTADA)
 *     ⇒ o mesmo item volta em `resolver`;
 *  3. 3 `sessao abrir` ao mesmo tempo, da mesma regente ⇒ 1 só `--bg` e 1 só sessão viva;
 *  4. a regente faz `/clear` (sessão nova, mesmo processo) e depois `--continue` (mesma conversa, processo novo), cada um pelo cartão REAL ⇒ `sessao fechar` fecha a vaga;
 *     sem o cartão da retomada, a mesma conversa em processo novo é recusada (`so_a_regente`).
 * NÃO COBRE: o mod desenhando o texto, o `/clear` real, o `claude` real e a vaga de outra conta.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as diario from '../../dist/diario.js';
import { ordenar, estadosPorTask } from '../../dist/loop.js';
import { TIPOS_EVENTO } from '../../dist/formas.js';
import { lerReserva } from '../../dist/vaga.js';
import { gravarContexto as modContexto, gravarBase as modBase } from '../../../mod/painel.mjs';
import { ambiente, g, novoTmp, planoDe, IMPL_E, APROVA_E, INTEGRA_E } from '../_loop-cli-helpers.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));
const GATES = join(AQUI, '..', '..');
const PLUGIN = join(GATES, '..');
const LOOP = join(GATES, 'scripts', 'loop.mjs');
const SOMBRA = join(GATES, 'scripts', 'sombra.mjs');
const CARTAO = join(GATES, 'scripts', 'cartao-sessao.mjs');
const VAGA_JS = join(GATES, 'dist', 'vaga.js');
export const FAKE_BIN = join(GATES, 'test', 'fixtures', 'gm31');
const MILHAO = 1_000_000;
const ASSUNTO = 'validação';
const SPEC = '# Spec\n\n**REQ-A-1** a.\n\n**REQ-B-1** b.\n\n**REQ-C-1** c.\n';
const PLANO = {
  entrega: 'GM-10', spec: 'docs/spec.md',
  tasks: [
    { id: 'T1', deps: [], arquivos: ['src/t1.txt'], reqs: ['REQ-A-1'] },
    { id: 'T2', deps: [], arquivos: ['src/t2.txt'], reqs: ['REQ-B-1'] },
    { id: 'T3', deps: [], arquivos: ['src/t3.txt'], reqs: ['REQ-C-1'] },
  ],
};
/** O onboarding do repo (o pouso por evento só vale com ele). */
const CONFIG = { gates: { suites: ["echo '# pass 1'"] }, loop: { slots: 4 }, fluxo: { resolvidoEm: '2026-11-01T00:00:00Z' } };
const CAPACIDADE = { hostname: 'host-teste', slots_max: 4, rss_pico_mb: 500, tmpdir_mb: 100, cpu_total: 100, load_medido: 1 };
const RESPOSTA = { resposta: 'usar a biblioteca A', texto: 'a spec sustenta a biblioteca A', pergunta_enviesada: false, fontes: ['docs/spec.md:3'] };
/** Os tipos de evento que a 2.7.1 não conhece (a volta para ela): o estado por task não pode depender deles. */
export const TIPOS_NOVOS = ['duvida.aberta', 'duvida.recategorizada', 'fila.consultada', 'fila.resolvida', 'operacao.falhou', 'sombra.falhou', 'subagent.contexto', 'vaga.registrada', 'vaga.recuperada', 'vaga.assumida', 'vaga.aberta', 'vaga.fechada'];
/** GM-27 T4: os 7 tipos que a 2.7.2 não conhece (a dona assumida, a espera, a pausa do orquestrador, as mutações e o recurso); fora da conta dos "50 da 2.7.1". */
export const TIPOS_2_8_0 = ['task.assumida', 'espera.declarada', 'espera.encerrada', 'pausa.declarada', 'mutacoes.gravadas', 'mutacao.medida', 'recurso.limpo'];
/** GM-32 T20: os 4 tipos que a 2.8.0 não conhece (a pergunta ao dono, o recibo, o aviso da sessão e a limpeza confirmada); fora da conta dos "50 da 2.7.1". */
export const TIPOS_2_8_1 = ['pergunta.dono', 'recibo.gravado', 'aviso.sessao', 'sessao.limpa'];
/** GM-28 T1: os 2 tipos que a 2.8.5 não conhece (as categorias do achado e o veredito da entrega); fora da conta dos "50 da 2.7.1", pelo nome: um 3º tipo novo sem nome aqui derruba o teste. */
export const TIPOS_2_9_0 = ['review.categorias', 'veredito.entrega'];

function primeiroNoPath(nome, path) {
  for (const d of path.split(':')) {
    const p = join(d, nome);
    try { if (statSync(p).isFile()) return p; } catch { /* próximo */ }
  }
  return null;
}

/** O ambiente do `loop.mjs` com a spec e o `claude` falso na frente do PATH; a pasta de estado das vagas e a do falso são temporárias. */
function montar({ config = CONFIG } = {}) {
  const amb = ambiente({ config, plano: PLANO, capacidade: CAPACIDADE });
  mkdirSync(join(amb.dir, 'docs'), { recursive: true });
  writeFileSync(join(amb.dir, 'docs', 'spec.md'), SPEC);
  const base = novoTmp('gm31-t13f-');
  const a = { amb, base, estado: join(base, 'estado'), fake: join(base, 'fake'), conta: join(base, 'conta'), home: join(base, 'home'), bin: join(base, 'bin'), clone: join(base, 'clone') };
  for (const d of [a.estado, a.fake, a.conta, a.home, a.bin, a.clone]) mkdirSync(d, { recursive: true });
  g(a.clone, 'init', '-q', '-b', 'main');
  writeFileSync(join(a.fake, 'modo'), 'normal');
  a.env = (extra = {}) => {
    const PATH = `${FAKE_BIN}:${amb.env.PATH}`;
    if (primeiroNoPath('claude', PATH) !== join(FAKE_BIN, 'claude')) throw new Error('o primeiro claude do PATH tem de ser o falso: sessão real nunca em teste');
    return { ...amb.env, PATH, HOME: a.home, GABARITO_ESTADO_DIR: a.estado, FAKE_CLAUDE_DIR: a.fake, FAKE_VAGA_JS: VAGA_JS, FAKE_TTL_MS: '60000', CLAUDE_CONFIG_DIR: a.conta, ...extra };
  };
  a.rodar = (script, args, extra = {}, input = '') => {
    const r = spawnSync(process.execPath, [script, ...args], { cwd: amb.dir, encoding: 'utf8', env: a.env(extra), input });
    let j = null;
    try { j = JSON.parse(r.stdout.trim().split('\n').at(-1)); } catch { /* fica null */ }
    return { rc: r.status, j, out: r.stdout, err: r.stderr };
  };
  a.loop = (args, extra) => a.rodar(LOOP, args, extra);
  a.sombra = (args, extra) => a.rodar(SOMBRA, args, extra);
  a.chamadas = () => { try { return readFileSync(join(a.fake, 'argv.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
  a.bgs = () => a.chamadas().filter((x) => x.argv.includes('--bg'));
  a.sessoes = () => { try { return JSON.parse(readFileSync(join(a.fake, 'sessoes.json'), 'utf8')); } catch { return []; } };
  a.limpar = () => {
    for (const s of a.sessoes()) if (Number.isInteger(s.pid) && s.pid > 1 && s.pid !== process.pid) { try { process.kill(s.pid, 'SIGKILL'); } catch { /* já morreu */ } }
  };
  return a;
}

// ── processos `claude-*` que rodam o que a regente roda (o ancestral que `processoDaSessao` procura) ────────────────────────────

const SERVIDOR = `
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
setTimeout(() => process.exit(0), 150000);
const rl = createInterface({ input: process.stdin });
rl.on('close', () => process.exit(0));
rl.on('line', (l) => {
  const req = JSON.parse(l);
  const p = spawn(process.execPath, [req.script, ...req.args], { cwd: req.cwd, env: req.env, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = ''; let err = '';
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { err += d; });
  p.on('close', (rc) => process.stdout.write(JSON.stringify({ rid: req.rid, rc, out, err }) + '\\n'));
  p.stdin.end(req.input ?? '');
});
`;

export class Pai {
  constructor(a, nome) {
    const link = join(a.bin, nome);
    if (!existsSync(link)) symlinkSync(process.execPath, link);
    const servidor = join(a.base, 'servidor.mjs');
    if (!existsSync(servidor)) writeFileSync(servidor, SERVIDOR);
    this.p = spawn(link, [servidor], { stdio: ['pipe', 'pipe', 'inherit'], env: { PATH: process.env.PATH } });
    this.pid = this.p.pid;
    this.vivo = true;
    this.pendentes = new Map();
    this.n = 0;
    this.saiu = new Promise((resolve) => this.p.on('exit', () => { this.vivo = false; resolve(); }));
    createInterface({ input: this.p.stdout }).on('line', (l) => {
      const r = JSON.parse(l);
      this.pendentes.get(r.rid)?.(r);
      this.pendentes.delete(r.rid);
    });
  }

  /** Roda `node <script> <args>` como filho deste processo; devolve `{rc, j, out, err}` (j = o JSON da última linha, ou null). */
  async rodar(script, args, env, cwd, input = '') {
    const rid = ++this.n;
    const r = await new Promise((resolve, falha) => {
      const t = setTimeout(() => falha(new Error(`sem resposta: ${args.join(' ').slice(0, 120)}`)), 90000);
      this.pendentes.set(rid, (x) => { clearTimeout(t); resolve(x); });
      this.p.stdin.write(`${JSON.stringify({ rid, script, args, env, cwd, input })}\n`);
    });
    let j = null;
    try { j = JSON.parse(r.out.trim().split('\n').at(-1)); } catch { /* fica null */ }
    return { rc: r.rc, j, out: r.out, err: r.err };
  }

  async matar() {
    if (!this.vivo) return;
    try { process.kill(this.pid, 'SIGKILL'); } catch { /* já saiu */ }
    await this.saiu;
  }
}

// ── os adaptadores do mod ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** Executa o `{argv, stdin}` do mod como o host o executaria. */
function executar(amb, q) {
  if (q === null) throw new Error('o gravador do mod devolveu null: forma fora do contrato');
  const r = spawnSync(q.argv[0], q.argv.slice(1), { cwd: amb.dir, input: q.stdin, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`gravador do mod falhou: ${r.stderr}`);
}
const gravadoresDoMod = (amb) => ({
  contexto: (sessao, campos) => executar(amb, modContexto({ sessao, fonte: 'mod', emMs: Date.now() + 1000, ...campos })),
  base: (sessao, campos) => executar(amb, modBase({ sessao, emMs: Date.now() + 1000, ...campos })),
});
const tipos = (amb) => amb.eventos().map((e) => e.tipo);
const gravaSemear = (amb, sessao, tipo, dados, ts) => {
  const r = diario.append(amb.entregas, sessao, { ts, autor: 't@t', sessao, agente: 'orquestrador', tipo, dados });
  if (!r.ok) throw new Error(JSON.stringify(r));
};
const resumo = (it) => ({ id: it.id, tipo: it.tipo, responsavel: it.responsavel, etapa: it.etapa, tasks: it.tasks, comando: it.comando });

export async function caminhar() {
  const o = {};
  const limpezas = [];
  try {
    // ═══ 1. a dúvida técnica da T3: resolver com `junto`, a Sombra, o item fecha ═══
    {
      const a = montar();
      limpezas.push(() => a.limpar());
      const anotou = a.loop(['anotar', '--tipo', 'duvida', '--categoria', 'tecnica', '--task', 'T3', '--texto', 'qual biblioteca de datas?', '--opcao', 'A (recomendado)', '--opcao', 'B', '--sessao', 'S1']);
      const p1 = a.loop(['proxima', '--sessao', 'S1', '--vivos', '0']).j;
      const item = p1.acao.itens?.[0];
      const perguntou = a.sombra(['perguntar', '--duvida', item.id]);
      const arq = join(a.amb.tmpSistema, 'resposta.json');
      writeFileSync(arq, JSON.stringify(RESPOSTA));
      const registrou = a.sombra(['registrar', perguntou.j.hash, arq]);
      const p2 = a.loop(['proxima', '--sessao', 'S1', '--vivos', '0']).j;
      o.fila = {
        anotou: { rc: anotou.rc, evento: anotou.j?.evento?.tipo, categoria: anotou.j?.evento?.dados?.categoria },
        antes: { tipo: p1.acao.tipo, itens: (p1.acao.itens ?? []).map(resumo), junto: (p1.acao.junto?.itens ?? []).map((i) => `${i.task}:${i.papel}`) },
        perguntou: { rc: perguntou.rc, comandoDoItem: item.comando, hash: typeof perguntou.j?.hash === 'string' && /^[0-9a-f]{64}$/.test(perguntou.j.hash) },
        registrou: { rc: registrou.rc, tipos: tipos(a.amb).filter((t) => ['fila.consultada', 'decisao.sombra'].includes(t)) },
        depois: { tipo: p2.acao.tipo, itens: (p2.acao.itens ?? []).map((i) => `${i.task}:${i.papel}`), resolver: p2.acao.tipo === 'resolver' },
      };
      // 5) o diário da caminhada: com e sem os tipos novos o estado por task é o mesmo (a 2.7.1 não os conhece e os ignora)
      const ids = PLANO.tasks.map((t) => t.id);
      const estados = (evs) => {
        const ord = ordenar(evs);
        if (!ord.ok) return `fora_de_ordem:${JSON.stringify(ord)}`; // o erro vira texto: quem compara é a asserção do teste, não um throw da caminhada
        const e = estadosPorTask(ids, ord.eventos);
        if (!e.ok) return `estadosPorTask:${JSON.stringify(e)}`;
        return JSON.stringify([...e.estados].sort(([x], [y]) => x.localeCompare(y)));
      };
      o.fila.todosConhecidos = TIPOS_NOVOS.every((t) => TIPOS_EVENTO.includes(t));
      o.fila.diarioTipos = tipos(a.amb);
      // o diário reunido com os 12 tipos novos (cada um com a `task` onde a forma a aceita): é ele que a 2.7.1 ignoraria. Um diário à parte, porque o `claude` falso não grava
      // `vaga.recuperada`, `fila.resolvida` nem `subagent.contexto` na caminhada. O estado por task com e sem os novos tem de ser o mesmo.
      const r = montar();
      limpezas.push(() => r.limpar());
      const hash = 'a'.repeat(64);
      r.amb.semear([...IMPL_E('T1'), APROVA_E('T1'), INTEGRA_E('T1'),
        ['duvida.aberta', { texto: 'qual biblioteca de datas?', categoria: 'tecnica', opcoes: ['A', 'B'], task: 'T3' }],
        ['fila.consultada', { item: 'loop:1', pergunta_hash: hash }],
        ['sombra.falhou', { pergunta_hash: hash, motivo: 'sem resposta' }],
        ['duvida.recategorizada', { duvida: 'loop:1', pergunta_hash: hash, categoria: 'tecnica' }],
        ['operacao.falhou', { comando: 'abrir T3', motivo: 'worktree_falhou: x', task: 'T3' }],
        ['subagent.contexto', { papel: 'implementador', pico: 300000, limite: 250000, task: 'T3' }],
        ['fila.resolvida', { item: 'loop:1', resultado: 'feito' }],
        ['vaga.registrada', { apelido: 'vaga-a' }],
        ['vaga.aberta', { apelido: 'vaga-a', entrega: 'GM-10', nome: 'validação', id: 'abc12345', tentativa: 1 }],
        ['vaga.recuperada', { apelido: 'vaga-a' }],
        ['vaga.assumida', { apelido: 'vaga-a' }],
        ['vaga.fechada', { apelido: 'vaga-a', id: 'abc12345' }]]);
      const todos = r.amb.eventos();
      const semNovos = todos.filter((e) => !TIPOS_NOVOS.includes(e.tipo));
      o.fila.reunido = {
        tipos: [...new Set(todos.map((e) => e.tipo))].filter((t) => TIPOS_NOVOS.includes(t)).sort(),
        // tipo de TIPOS_EVENTO que nem a lista dos novos nem os 50 da 2.7.1 cobrem: tipo novo sem caso derruba o teste
        antigos: TIPOS_EVENTO.filter((t) => !TIPOS_NOVOS.includes(t) && !TIPOS_2_8_0.includes(t) && !TIPOS_2_8_1.includes(t) && !TIPOS_2_9_0.includes(t)).length,
        todos2_8_0: TIPOS_2_8_0.every((t) => TIPOS_EVENTO.includes(t)),
        todos2_8_1: TIPOS_2_8_1.every((t) => TIPOS_EVENTO.includes(t)),
        nEventos: [semNovos.length, todos.length],
        comOsNovos: estados(todos), semOsNovos: estados(semNovos),
      };
    }

    // ═══ 2. pouso e volta: contexto no limite com a dúvida aberta ═══
    {
      const a = montar();
      limpezas.push(() => a.limpar());
      const mod = gravadoresDoMod(a.amb);
      a.amb.semear([...IMPL_E('T1'), APROVA_E('T1'), INTEGRA_E('T1')]);
      const anotou = a.loop(['anotar', '--tipo', 'duvida', '--categoria', 'tecnica', '--task', 'T3', '--texto', 'qual biblioteca de datas?', '--opcao', 'A', '--opcao', 'B', '--sessao', 'S1']);
      const idDoItem = a.loop(['proxima', '--sessao', 'S1', '--vivos', '0']).j.acao.itens?.[0]?.id ?? null;
      // a conversa S1 mediu a base (100 mil) e chegou a 210 mil: o limite é 200 mil
      mod.base('S1', { tokens: 100_000, janela: MILHAO });
      mod.contexto('S1', { percent: 21, tokens: 210_000, janela: MILHAO });
      const noLimite = a.loop(['proxima', '--sessao', 'S1', '--vivos', '0']).j;
      const pousou = a.loop(['pousar', '--sessao', 'S1']);
      const pendente = a.loop(['proxima', '--sessao', 'S1', '--vivos', '0']).j;
      // o /clear (simulado): `sessao.inicio {origem: 'clear'}` de outra sessão, depois do pouso
      const ultimo = Math.max(...a.amb.eventos().map((e) => Date.parse(e.ts)));
      gravaSemear(a.amb, 'S2', 'sessao.inicio', { origem: 'clear' }, new Date(ultimo + 1).toISOString());
      mod.contexto('S2', { tokens: 40_000, janela: MILHAO, aguardando: true });
      const volta = a.loop(['proxima', '--sessao', 'S2', '--vivos', '0']).j;
      o.pouso = {
        anotouRc: anotou.rc, idDoItem,
        noLimite: { tipo: noLimite.acao.tipo },
        pousouRc: pousou.rc,
        pendente: { tipo: pendente.acao.tipo, motivo: pendente.acao.motivo },
        tipos: tipos(a.amb).filter((t) => t === 'sessao.pouso' || t === 'sessao.inicio'),
        volta: { tipo: volta.acao.tipo, itens: (volta.acao.itens ?? []).map(resumo), junto: (volta.acao.junto?.itens ?? []).map((i) => `${i.task}:${i.papel}`) },
      };
    }

    // ═══ 3. três pedidos de `sessao abrir` ao mesmo tempo: 1 só sessão ═══
    {
      const a = montar({ config: { gates: { suites: ["echo '# pass 1'"] }, loop: { slots: 4 } } });
      limpezas.push(() => a.limpar());
      const pai = new Pai(a, 'claude-r1');
      limpezas.push(() => pai.matar());
      const regente = { CLAUDE_CODE_SESSION_ID: 'regente-1' };
      const roda = (args, extra = {}) => pai.rodar(LOOP, args, a.env({ ...regente, ...extra }), a.amb.dir);
      const registrou = await roda(['vaga', 'registrar', 'vaga-a', '--raiz', a.clone]);
      const ABRIR = ['sessao', 'abrir', 'vaga-a', '--entrega', 'GM-99', '--assunto', ASSUNTO];
      const tres = await Promise.all([roda(ABRIR), roda(ABRIR), roda(ABRIR)]);
      const listou = await roda(['vaga', 'listar']);
      o.tresPedidos = {
        registrouRc: registrou.rc,
        rcs: tres.map((r) => r.rc).sort(),
        abriram: tres.filter((r) => r.rc === 0 && r.j?.ok === true).length,
        recusas: tres.filter((r) => r.rc !== 0).map((r) => r.j?.erro).sort(),
        bgs: a.bgs().length,
        sessoesAbertas: a.sessoes().length,
        vivas: a.sessoes().filter((s) => !s.parada && !s.falhou).length,
        eventosAbertas: a.amb.eventos().filter((e) => e.tipo === 'vaga.aberta').length,
        vagas: listou.j?.vagas?.map((v) => [v.apelido, v.estado]),
      };
    }

    // ═══ 4. a regente troca de sessão e de processo, pelo cartão real, e fecha a vaga ═══
    {
      const a = montar({ config: { gates: { suites: ["echo '# pass 1'"] }, loop: { slots: 4 } } });
      limpezas.push(() => a.limpar());
      const r1 = new Pai(a, 'claude-r1');
      limpezas.push(() => r1.matar());
      const ABRIR = ['sessao', 'abrir', 'vaga-a', '--entrega', 'GM-99', '--assunto', ASSUNTO];
      const com = (pai, sessao) => (args) => pai.rodar(LOOP, args, a.env({ CLAUDE_CODE_SESSION_ID: sessao }), a.amb.dir);
      const cartao = (pai, sessao, origem) => pai.rodar(CARTAO, ['--hook', '--root', a.amb.dir, '--plugin-root', PLUGIN, '--agora', '2026-12-18T12:00:00Z'],
        a.env({ CLAUDE_CODE_SESSION_ID: sessao, GABARITO_PID_RAIZ: String(pai.pid) }), a.amb.dir, JSON.stringify({ session_id: sessao, source: origem }));
      const regenteNaReserva = () => { const v = lerReserva(a.estado, 'vaga-a'); return { sessao: v.reserva.regente.sessao, pid: v.reserva.regente.pid }; };
      const registrou = await com(r1, 'regente-1')(['vaga', 'registrar', 'vaga-a', '--raiz', a.clone]);
      const abriu = await com(r1, 'regente-1')(ABRIR);
      const antes = regenteNaReserva();
      // a) `/clear` na regente: a conversa é outra, o processo é o mesmo; o cartão do SessionStart a põe na reserva
      const clear = await cartao(r1, 'regente-2', 'clear');
      const depoisDoClear = regenteNaReserva();
      // b) o terminal fecha; a regente volta (`--continue`, a mesma conversa, outro processo) e faz `/clear` de novo: o processo e a conversa são outros em relação ao 1º registro
      await r1.matar();
      const r2 = new Pai(a, 'claude-r2');
      limpezas.push(() => r2.matar());
      const semCartao = await com(r2, 'regente-3')(['sessao', 'fechar', 'vaga-a']);
      const retomada = await cartao(r2, 'regente-2', 'resume');
      const depoisDaRetomada = regenteNaReserva();
      const clear2 = await cartao(r2, 'regente-3', 'clear');
      const depoisDoClear2 = regenteNaReserva();
      const fechou = await com(r2, 'regente-3')(['sessao', 'fechar', 'vaga-a']);
      const listou = await com(r2, 'regente-3')(['vaga', 'listar']);
      o.troca = {
        registrouRc: registrou.rc, abriuRc: abriu.rc,
        antes, clear: { rc: clear.rc, ...depoisDoClear },
        processoNovo: r2.pid !== r1.pid,
        semCartao: { rc: semCartao.rc, erro: semCartao.j?.erro },
        retomada: { rc: retomada.rc, ...depoisDaRetomada },
        clear2: { rc: clear2.rc, ...depoisDoClear2 },
        fechou: { rc: fechou.rc, ok: fechou.j?.ok, apelido: fechou.j?.apelido },
        vaga: listou.j?.vagas?.map((v) => [v.apelido, v.estado]),
        eventos: a.amb.eventos().filter((e) => e.tipo.startsWith('vaga.')).map((e) => e.tipo),
        r1: r1.pid, r2: r2.pid,
      };
    }
    return o;
  } finally {
    for (const l of limpezas.reverse()) { try { await l(); } catch { /* já limpo */ } }
  }
}

