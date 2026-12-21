/**
 * Caminhada sem LLM da 2.8.0 (GM-27 T19, REQ-DNO-1, REQ-DNO-2, REQ-GAT-1): duas "sessões claude" (processos node de nome `claude-*`, sessão real nunca) e os ADAPTADORES REAIS:
 * `loop.mjs`, `stop-loop.mjs` e o `claude` FALSO (`test/fixtures/gm31/claude`, sempre o primeiro do PATH, que só lista sessões). Nenhum passo monta o diário à mão: cada evento sai de um comando.
 *
 * Passos:
 *  1. A (`claude-a`) abre e inicia T1; a T2, livre, não é de ninguém;
 *  2. (controle: o Stop de A, a dona, grava o contador.) B (`claude-b`, a sessão auxiliar do mesmo clone) roda `proxima` e o Stop: nada se grava (nenhum byte de `.harness` fora das worktrees muda) e o Stop só avisa;
 *  3. com A viva, `assumir T1` de B é recusado (`dono_vivo`); A morre (SIGKILL) e o `assumir T1` de B grava `task.assumida {prova: processo_morto}`;
 *  4. B conclui, inicia o revisor, aprova e integra T1 com 2 mutações de BANCO FALSO (um arquivo): o teste de cada uma suja o banco, e o gate o restaura, uma vez pela entrada de
 *     `gates.restaurar` (casada pelo arquivo) e outra pelo `restaurar` da própria mutação (que vale sobre a da config).
 * NÃO COBRE: o mod desenhando o texto, o `/clear` real, `claude` real, o `restaurar` por `recursos` da task no `integrar` (2.8.1) e a conta de outro usuário.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ordenar, estadosPorTask, TIPOS_DE_PROGRESSO } from '../../dist/loop.js';
import { inicioDoProcesso } from '../../dist/vaga.js';
import { ambiente, novoTmp, planoDe } from '../_loop-cli-helpers.mjs';
import { Pai, FAKE_BIN, TIPOS_2_8_0 } from '../fumaca-gm31/caminhada.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));
const GATES = join(AQUI, '..', '..');
const LOOP = join(GATES, 'scripts', 'loop.mjs');
const STOP = join(GATES, 'scripts', 'stop-loop.mjs');

/** Tudo o que há em `.harness` fora das worktrees (caminho relativo → bytes), mais a pasta de estado: o que `proxima` e o Stop de uma sessão auxiliar não podem mudar. */
function fotografia(raiz, estado) {
  const out = {};
  const anda = (d, base) => {
    if (!existsSync(d)) return;
    for (const nome of readdirSync(d)) {
      const p = join(d, nome);
      if (base === raiz && nome === 'worktrees') continue;
      if (statSync(p).isDirectory()) anda(p, p);
      else out[p] = readFileSync(p, 'utf8');
    }
  };
  anda(join(raiz, '.harness'), join(raiz, '.harness'));
  anda(estado, estado);
  return out;
}

export async function caminhar() {
  const base = novoTmp('gm27-t19-');
  const dir = (n) => { const p = join(base, n); mkdirSync(p, { recursive: true }); return p; };
  const [estado, fake, conta, home, bin] = ['estado', 'fake', 'conta', 'home', 'bin'].map(dir);
  const banco = join(base, 'banco.txt');
  const seed = join(base, 'seed.txt');
  const log = join(base, 'log.txt');
  writeFileSync(banco, 'LIMPO\n');
  writeFileSync(seed, 'LIMPO\n');
  writeFileSync(log, '');
  writeFileSync(join(fake, 'modo'), 'normal');

  const config = {
    gates: {
      suites: ["echo '# pass 1'"],
      restaurar: [{ arquivo: 'src/t1.txt', recurso: 'banco', comando: `echo restauro-config >> ${log}; cp ${seed} ${banco}`, conferir: `grep -q LIMPO ${banco}` }],
    },
    loop: { slots: 2 },
    fluxo: { resolvidoEm: '2026-11-01T00:00:00Z' },
  };
  const plano = planoDe([
    { id: 'T1', deps: [], arquivos: ['src/t1.txt'], mutacoes: 'mut.json' },
    { id: 'T2', deps: [], arquivos: ['src/t2.txt'] },
  ]);
  const amb = ambiente({ config, plano });
  const teste = `sleep 0.4; if grep -q y src/t1.txt; then echo SUJO > ${banco}; fi; test "$(cat src/t1.txt)" = x`;
  writeFileSync(join(amb.dir, 'mut.json'), JSON.stringify([
    { nome: 'banco-pela-config', arquivo: 'src/t1.txt', de: 'x', para: 'y', teste },
    { nome: 'banco-pela-mutacao', arquivo: 'src/t1.txt', de: 'x', para: 'y', teste, recurso: 'banco', restaurar: `echo restauro-mutacao >> ${log}; cp ${seed} ${banco}` },
  ]));

  const a = { base, bin };
  const env = (sessao) => {
    const PATH = `${FAKE_BIN}:${amb.env.PATH}`;
    if (PATH.split(':').map((d) => join(d, 'claude')).find((f) => { try { return statSync(f).isFile(); } catch { return false; } }) !== join(FAKE_BIN, 'claude')) {
      throw new Error('o primeiro claude do PATH tem de ser o falso: sessão real nunca em teste');
    }
    return { ...amb.env, PATH, HOME: home, GABARITO_ESTADO_DIR: estado, FAKE_CLAUDE_DIR: fake, CLAUDE_CONFIG_DIR: conta, CLAUDE_PROJECT_DIR: amb.dir, CLAUDE_CODE_SESSION_ID: sessao };
  };
  const cli = (pai, sessao, args) => pai.rodar(LOOP, args, env(sessao), amb.dir);
  const stop = (pai, sessao) => pai.rodar(STOP, [], env(sessao), amb.dir, JSON.stringify({ session_id: sessao, cwd: amb.dir, background_tasks: [] }));
  const A = new Pai(a, 'claude-a');
  const B = new Pai(a, 'claude-b');
  const o = { pids: { a: A.pid, b: B.pid } };
  try {
    // 1. A inicia T1
    o.abrir = (await cli(A, 'SA', ['abrir', 'T1'])).rc;
    o.iniciar = (await cli(A, 'SA', ['iniciar', 'T1', 'implementador'])).rc;
    o.donaGravada = amb.eventos().find((e) => e.tipo === 'task.iniciada')?.dados.dono;

    // 2. controle: o Stop da própria dona (que cobra o despacho da T2) grava (contador do Stop), e a fotografia vê; depois B, a sessão auxiliar: proxima e Stop sem gravar nada
    const ctlAntes = fotografia(amb.dir, estado);
    const sa = await stop(A, 'SA');
    const ctlDepois = fotografia(amb.dir, estado);
    o.controle = { stop: sa.j, mudou: Object.keys({ ...ctlAntes, ...ctlDepois }).filter((k) => ctlAntes[k] !== ctlDepois[k]).map((k) => k.slice(amb.dir.length)) };
    const antes = fotografia(amb.dir, estado);
    const nEventos = amb.eventos().length;
    const p = await cli(B, 'SB', ['proxima', '--vivos', '0']);
    const s = await stop(B, 'SB');
    const depois = fotografia(amb.dir, estado);
    o.auxiliar = { proxima: p.j?.acao, stop: s.j, stopRc: s.rc, mudou: Object.keys({ ...antes, ...depois }).filter((k) => antes[k] !== depois[k]).map((k) => k.slice(amb.dir.length)), eventos: amb.eventos().length - nEventos };

    // 3. com A viva, B não assume (nada gravado); A morre e B assume
    const viva = await cli(B, 'SB', ['assumir', 'T1']);
    o.assumirComAViva = { rc: viva.rc, erro: viva.j?.erro, eventos: amb.eventos().length - nEventos };
    await A.matar();
    const ass = await cli(B, 'SB', ['assumir', 'T1']);
    o.assumir = { rc: ass.rc, j: ass.j };
    const assumida = amb.eventos().filter((e) => e.tipo === 'task.assumida').at(-1);
    o.assumida = assumida === undefined ? null : { dados: assumida.dados, pidDeB: B.pid, inicioDeB: inicioDoProcesso(B.pid) };

    // 4. B conclui, revisa, aprova e integra com o banco falso
    amb.commitNaWt('T1', 'src/t1.txt');
    o.concluir = (await cli(B, 'SB', ['concluir', 'T1'])).rc;
    o.revisor = (await cli(B, 'SB', ['iniciar', 'T1', 'revisor'])).rc;
    o.veredito = (await cli(B, 'SB', ['veredito', 'T1', 'APROVADO', '1', '0', '0'])).rc;
    const integ = await cli(B, 'SB', ['integrar', 'T1']);
    o.integrar = { rc: integ.rc, mutacoes: integ.j?.mutacoes, erro: integ.j?.erro, mensagem: integ.j?.mensagem };
    o.banco = readFileSync(banco, 'utf8');
    o.log = readFileSync(log, 'utf8').split('\n').filter(Boolean);
    o.marcas = existsSync(join(estado, 'sujo')) ? readdirSync(join(estado, 'sujo')).filter((n) => !n.endsWith('.tmp')) : [];
    o.tipos = amb.eventos().map((e) => e.tipo);
    o.integrada = amb.eventos().filter((e) => e.tipo === 'task.integrada').at(-1)?.dados;

    // o diário real da caminhada, lido com e sem os tipos da 2.8.0 e sem o campo `dono` (a volta para a 2.7.2)
    const eventos = amb.eventos();
    const semNovos = eventos.filter((e) => !TIPOS_2_8_0.includes(e.tipo)).map((e) => {
      if (e.tipo !== 'task.iniciada' || e.dados.dono === undefined) return e;
      const { dono: _dono, ...resto } = e.dados;
      return { ...e, dados: resto };
    });
    const estados = (lista) => {
      const ord = ordenar(lista);
      if (!ord.ok) return `fora_de_ordem:${JSON.stringify(ord)}`;
      const e = estadosPorTask(plano.tasks.map((x) => x.id), ord.eventos);
      return e.ok ? JSON.stringify([...e.estados].sort(([x], [y]) => x.localeCompare(y))) : `estadosPorTask:${JSON.stringify(e)}`;
    };
    o.diarioNovo = {
      tiposNovosNoDiario: [...new Set(eventos.map((e) => e.tipo).filter((t) => TIPOS_2_8_0.includes(t)))],
      comDono: eventos.filter((e) => e.tipo === 'task.iniciada' && e.dados.dono !== undefined).length,
      eventos: [eventos.length, semNovos.length],
      progresso: [eventos.filter((e) => TIPOS_DE_PROGRESSO.includes(e.tipo)).length, semNovos.filter((e) => TIPOS_DE_PROGRESSO.includes(e.tipo)).length],
      progressoNovos: TIPOS_2_8_0.filter((x) => TIPOS_DE_PROGRESSO.includes(x)),
      comOsNovos: estados(eventos),
      semOsNovos: estados(semNovos),
    };
  } finally {
    await A.matar();
    await B.matar();
  }
  return o;
}
