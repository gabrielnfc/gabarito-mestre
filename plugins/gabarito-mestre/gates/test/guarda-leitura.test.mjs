/**
 * GM-38 T5 (REQ-GRD-7): a guarda lê a entrada sem ficar presa. Sempre o `dist/guarda.js` real, como processo filho.
 * O número de cada teste é o da tabela "Cenas da T5" do plano (`docs/superpowers/plans/2026-12-30-gm38-deploy-e-autonomia.md`).
 *
 * A matriz (pedaços lidos x fim da entrada x conteúdo) não é linha da tabela: fecha as combinações que as cenas não cobrem.
 *
 * "Estouro": 2 s sem dado novo, confirmados depois de uma volta do laço de eventos, e o que foi lido não é JSON completo.
 *
 * Carga da máquina não derruba cena com a saída certa:
 * - o valor do prazo (2 s) é lido pela sonda no instante em que a guarda o arma, não pelo relógio de parede;
 * - quantas vezes a guarda esperou é contado pelos prazos armados (`confereOsPrazos`): esperar 2 prazos antes de decidir derruba a cena sem depender de tempo;
 * - teto de tempo é o limite do hook (5 s), na melhor de 3 rodadas, ou desconta a partida do processo (conta do último prazo armado, ou de uma chamada pequena);
 * - a saída vale para todas as rodadas. Cena em que o pai entrega em hora marcada é refeita só quando o próprio pai registrou que entregou tarde (`emDia`).
 *
 * MUTAÇÕES PRESCRITAS: `test/mutacoes/gm38-t5.json`. A medição com carga (cenas 7 e 8, 400 rodadas) está em `docs/aprendizados/gm38-medicoes/m11-leitura-da-guarda.md`.
 */
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { closeSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GATES, GUARDA, eventosDe, montar, rodarBruto } from './_adaptador-helpers.mjs';
import { semVaga } from '../dist/vaga.js';

const OCIOSO_MS = 2000;
/** `timeout` da guarda em hooks.json: decisão depois disso não vale. */
const LIMITE_DO_HOOK_MS = 5000;
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const SPIKE = { agent_id: 'a1', agent_type: 'gabarito-mestre:gabarito-spike' };
const PSQL = 'psql -h db.prod.exemplo.com -c "select 1"';

let repo;
let sonda;
before(() => {
  repo = montar();
  // Sonda carregada antes da guarda: diz em stderr cada prazo armado (valor e hora) e, com SONDA_BLOQUEIA, tira a CPU do processo no de número SONDA_BLOQUEIA_NO, nesse instante exato
  // (o laço de eventos volta com o prazo já vencido e a entrada à espera no cano). O produto não muda.
  sonda = join(mkdtempSync(join(tmpdir(), 'gm-leitura-')), 'sonda.mjs');
  writeFileSync(sonda, `import { writeSync } from 'node:fs';
const real = globalThis.setTimeout; let n = 0;
globalThis.setTimeout = (f, ms, ...r) => {
  const t = real(f, ms, ...r);
  writeSync(2, 'ARMADO ' + ms + ' ' + Date.now() + '\\n');
  if (++n === Number(process.env.SONDA_BLOQUEIA_NO ?? 1)) {
    const b = Number(process.env.SONDA_BLOQUEIA ?? 0);
    if (b > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, b);
  }
  return t;
};
`);
});

const envelope = (tool_name, tool_input, extra = {}, raiz = repo) =>
  JSON.stringify({ hook_event_name: 'PreToolUse', tool_name, tool_input, permission_mode: 'default', session_id: 's-leitura', cwd: raiz, ...extra });

/** Separa do stderr as linhas da sonda: `prazos` (valores armados) e `ultimo` (hora do último). */
function lerSonda(stderr) {
  const linhas = [...stderr.matchAll(/^ARMADO (\d+) (\d+)\n/gm)];
  return { prazos: linhas.map((l) => Number(l[1])), ultimo: Number(linhas.at(-1)?.[2]), resto: stderr.replace(/^ARMADO \d+ \d+\n/gm, '') };
}

/** Conexão local: `ponta` vira a entrada da guarda e `pai` escreve nela. Assim o pai causa um erro de leitura de verdade depois de entregar dados (`resetAndDestroy`). */
async function conexao() {
  const servidor = createServer({ pauseOnConnect: true });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const chegou = new Promise((r) => servidor.once('connection', r));
  const pai = connect(servidor.address().port, '127.0.0.1');
  const ponta = await chegou;
  servidor.close();
  return { ponta, pai };
}

/**
 * Abre a guarda e entrega a entrada por `entregar(p, armado, prazo)`; `prazo(n)` dá a hora do n-ésimo prazo (null se o processo saiu sem o armar) e `armado` é a do 1º.
 * Com `rede` (o par de `conexao`), a entrada da guarda é a conexão e `p.stdin` é a ponta do pai.
 * Devolve a saída, `ms` desde a partida, se foi cortada (`preso`) e, com a sonda, `prazos` e `desdeOPrazo` (ms do último prazo armado até a saída).
 */
function chamar(entregar, { raiz = repo, bin = GUARDA, comando = [process.execPath, bin], comSonda = false, env = {}, corte = 15000, rede = null } = {}) {
  return new Promise((resolver) => {
    const tmp = mkdtempSync(join(tmpdir(), 'gm-leitura-tmp-'));
    const t0 = Date.now();
    const p = spawn(comando[0], comando.slice(1), {
      cwd: raiz,
      stdio: [rede?.ponta ?? 'pipe', 'pipe', 'pipe'],
      env: {
        ...semVaga(process.env), CLAUDE_PROJECT_DIR: raiz, CLAUDE_PLUGIN_ROOT: join(GATES, '..'), TMPDIR: tmp, HOME: mkdtempSync(join(tmp, 'home-')),
        ...(comSonda ? { NODE_OPTIONS: `--import=${sonda}` } : {}), ...env,
      },
    });
    if (rede) {
      rede.ponta.destroy(); // a cópia do pai; a do filho segue aberta
      p.stdin = rede.pai;
    }
    let stdout = '';
    let stderr = '';
    let preso = false;
    let saiu = false;
    const pedidos = [];
    const responder = () => {
      const horas = [...stderr.matchAll(/^ARMADO \d+ (\d+)\n/gm)].map((m) => Number(m[1]));
      for (const { n, r } of pedidos) if (horas.length >= n) r(horas[n - 1]); else if (saiu) r(null);
    };
    const prazo = (n) => new Promise((r) => { pedidos.push({ n, r }); responder(); });
    p.stdout.on('data', (d) => { stdout += d; });
    p.stderr.on('data', (d) => { stderr += d; responder(); });
    p.stdin.on('error', () => {}); // a guarda pode sair com a entrada aberta
    const relogio = setTimeout(() => { preso = true; p.kill('SIGKILL'); }, corte);
    p.on('close', (status) => {
      clearTimeout(relogio);
      saiu = true;
      responder();
      p.stdin.destroy();
      const fim = Date.now();
      const { prazos, ultimo, resto } = lerSonda(stderr);
      resolver({ status, stdout: stdout.replaceAll(raiz, '{R}'), stderr: resto, ms: fim - t0, preso, prazos, desdeOPrazo: fim - ultimo });
    });
    entregar(p, prazo(1), prazo);
  });
}
const inteira = (texto) => (p) => p.stdin.end(texto);
const semFechar = (texto) => (p) => { if (texto !== '') p.stdin.write(texto); };
const vezes = (n, f) => Promise.all(Array.from({ length: n }, (_, i) => f(i)));

/**
 * Cena com entrega em hora marcada: `cena(ate)` chama `ate(hora)` logo depois de cada entrega. Entrega depois da hora é atraso do PAI (a guarda faz certo em
 * estourar): a rodada é refeita. A decisão nunca refaz a rodada: errada com a entrega em dia, cai na hora.
 */
async function emDia(cena) {
  for (let volta = 1; volta <= 10; volta++) {
    let tarde = false;
    const r = await cena((hora) => { if (Date.now() > hora) tarde = true; });
    if (!tarde) return r;
  }
  return assert.fail('o pai entregou tarde em 10 voltas: a cena não aconteceu');
}
/** Folga entre a entrega e a hora em que a guarda estouraria. */
const FOLGA_MS = 200;

/**
 * A guarda arma 1 prazo de 2 s na partida e mais 1 por pedaço que chega, e nenhum outro. `pedacos` é exato para as entradas pequenas daqui: escritas de uma vez,
 * chegam numa leitura só (menos de 1 KB, e a leitura é de 64 KB).
 */
const confereOsPrazos = (r, pedacos) => assert.deepEqual(r.prazos, Array(1 + pedacos).fill(OCIOSO_MS), `prazos armados com ${pedacos} pedaço(s)`);

/** Entrada que o pai nunca fecha: a guarda esperou só o prazo do último dado e respondeu dentro do limite do hook. */
function confereOPrazo(rs, pedacos) {
  for (const r of rs) {
    confereOsPrazos(r, pedacos);
    assert.ok(r.ms >= OCIOSO_MS, `não esperou o prazo: ${r.ms} ms`);
  }
  const melhor = Math.min(...rs.map((r) => r.ms));
  assert.ok(melhor < LIMITE_DO_HOOK_MS, `melhor de ${rs.length}: ${melhor} ms`);
}

const saida = (decisao, motivo) => `${JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: decisao, permissionDecisionReason: motivo } })}\n`;
const ASK_PSQL = saida('ask', 'leitura em PRODUÇÃO em db.prod.exemplo.com exige confirmação humana');
const DENY_PSQL = saida('deny', 'leitura em PRODUÇÃO em db.prod.exemplo.com: só o orquestrador pode pedir; subagent não opera aqui');
const MOTIVO_ESTOURO = 'a entrada desta chamada parou de chegar à guarda por 2 s e não veio inteira: nada foi conferido, então a guarda nega; repita a chamada';
const ESTOURO = saida('deny', MOTIVO_ESTOURO);

/** Todo arquivo de `.harness` com o conteúdo: o que a guarda grava aparece aqui. */
const fotoDoDiario = (raiz) => {
  const dir = join(raiz, '.harness');
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true }).sort().map((f) => [f, statSync(join(dir, f)).isFile() ? readFileSync(join(dir, f), 'utf8') : null]);
};

/** Cópia do dist com a constante da D3 em "avisa". */
function distQueAvisa() {
  const dir = mkdtempSync(join(tmpdir(), 'gm-leitura-dist-'));
  cpSync(join(GATES, 'dist'), join(dir, 'dist'), { recursive: true });
  writeFileSync(join(dir, 'package.json'), '{"type":"module"}\n');
  const bin = join(dir, 'dist', 'guarda.js');
  const texto = readFileSync(bin, 'utf8');
  const partes = texto.split(/(?<=^const NO_ESTOURO = )'nega'/m);
  assert.equal(partes.length, 2, 'a constante da D3 nasce em "nega", numa linha só');
  writeFileSync(bin, partes.join("'avisa'"));
  return bin;
}

describe('a guarda lê a entrada sem ficar presa (dist/guarda.js real)', { concurrency: 2 }, () => {
  test('cena-1 guarda-decisao-igual-em-bytes: entrada inteira que fecha dá a saída da 2.9.1, byte a byte, com o mesmo rc', async () => {
    const pausado = montar();
    mkdirSync(join(pausado, '.harness'), { recursive: true });
    writeFileSync(join(pausado, '.harness', 'PAUSAR'), 'x');
    // [nome, entrada, stdout do dist da base a9016356, raiz]
    const cenas = [
      ['allow', envelope('Bash', { command: 'ls -la' }), '', repo],
      ['ask', envelope('Bash', { command: PSQL }), ASK_PSQL, repo],
      ['deny', envelope('Bash', { command: PSQL }, SPIKE), DENY_PSQL, repo],
      ['pausa', envelope('Agent', { prompt: 'x', description: 'x', subagent_type: 'general-purpose' }, {}, pausado), saida('deny', 'pausado: /gabarito retomar'), pausado],
      ['segredo', envelope('Read', { file_path: join(repo, '.env') }), saida('ask', 'segredo em {R}/.env exige confirmação humana'), repo],
      ['UserPromptSubmit', JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 's-leitura', cwd: repo, prompt: 'segue' }), '', repo],
    ];
    for (const [nome, entrada, esperado, raiz] of cenas) {
      const r = await chamar(inteira(entrada), { raiz });
      assert.deepEqual([r.preso, r.status, r.stdout, r.stderr], [false, 0, esperado, ''], nome);
    }
    // caractere de vários bytes partido entre 2 pedaços chega inteiro
    const acento = Buffer.from(envelope('Read', { file_path: join(repo, 'ção', '.env') }));
    const meio = acento.indexOf(Buffer.from('ç')) + 1;
    const r = await emDia((ate) => chamar(async (p, armado) => {
      p.stdin.write(acento.subarray(0, meio));
      const hora = await armado;
      if (hora === null) return;
      await espera(200);
      p.stdin.end(acento.subarray(meio));
      ate(hora + OCIOSO_MS - FOLGA_MS);
    }, { comSonda: true }));
    assert.equal(r.stdout, saida('ask', 'segredo em {R}/ção/.env exige confirmação humana'));
  });

  test('cena-2 guarda-sem-cpu-decide: SIGSTOP de 3 s e de 6 s com a entrada entregue e fechada ⇒ a decisão de sempre (5 rodadas de cada)', async () => {
    const parar = (ms) => emDia((ate) => chamar(async (p, armado) => {
      const hora = await armado;
      if (hora === null) return;
      p.kill('SIGSTOP');
      ate(hora + OCIOSO_MS - FOLGA_MS); // parada depois do prazo já não é a cena
      p.stdin.end(envelope('Bash', { command: PSQL }));
      await espera(ms);
      p.kill('SIGCONT');
    }, { comSonda: true, corte: 25000 }));
    const [tres, seis] = await Promise.all([vezes(5, () => parar(3000)), vezes(5, () => parar(6000))]);
    for (const [ms, rs] of [[3000, tres], [6000, seis]]) for (const r of rs) {
      assert.deepEqual([r.preso, r.status, r.stdout], [false, 0, ASK_PSQL], `parada de ${ms} ms`);
      assert.ok(r.ms >= ms, 'a parada aconteceu');
    }
  });

  test('cena-2 guarda-sem-cpu-decide-na-volta: o laço volta com o prazo já vencido ⇒ atende antes o que chegou; se só veio a metade, espera o resto', async () => {
    const BLOQUEIO_MS = 3000;
    const texto = envelope('Bash', { command: PSQL });
    // bloqueio no prazo de número `no`: antes dele a guarda já leu `no - 1` pedaços de 20 bytes
    const rodada = (no, noBloqueio) => emDia((ate) => chamar(async (p, _armado, prazo) => {
      let hora = await prazo(1);
      for (let i = 1; i < no && hora !== null; i++) {
        p.stdin.write(texto.slice((i - 1) * 20, i * 20));
        ate(hora + OCIOSO_MS - FOLGA_MS);
        hora = await prazo(i + 1);
      }
      if (hora !== null) await noBloqueio(p, hora, texto.slice((no - 1) * 20), ate);
    }, { comSonda: true, env: { SONDA_BLOQUEIA: String(BLOQUEIO_MS), SONDA_BLOQUEIA_NO: String(no) } }));
    // `depois`: pedaços entregues do bloqueio em diante. A volta que atende o dado não arma prazo a mais (seguraria o processo depois de a entrada fechar)
    const cada = (depois, noBloqueio) => Promise.all([1, 1, 1, 2, 3].map(async (no) => {
      const r = await rodada(no, noBloqueio);
      confereOsPrazos(r, no - 1 + depois);
      return r;
    }));
    const [fechada, pedacos] = await Promise.all([
      cada(1, (p, hora, falta, ate) => {
        p.stdin.end(falta);
        ate(hora + BLOQUEIO_MS - FOLGA_MS);
      }),
      cada(2, async (p, hora, falta, ate) => {
        p.stdin.write(falta.slice(0, 40));
        ate(hora + BLOQUEIO_MS - FOLGA_MS);
        await espera(hora + BLOQUEIO_MS + 1000 - Date.now());
        p.stdin.end(falta.slice(40));
        ate(hora + BLOQUEIO_MS + OCIOSO_MS - FOLGA_MS); // o laço volta em `hora + BLOQUEIO_MS` ou depois, e a metade rearma o prazo
      }),
    ]);
    for (const [nome, rs] of [['inteira e fechada', fechada], ['metade e depois o resto', pedacos]]) for (const r of rs) {
      assert.deepEqual([r.preso, r.status, r.stdout], [false, 0, ASK_PSQL], nome);
      assert.ok(r.ms >= BLOQUEIO_MS, 'o processo ficou sem CPU');
    }
  });

  test('cena-3 guarda-inteira-sem-fechar-decide: entrada inteira e o pai nunca fecha ⇒ a decisão de sempre 2 s depois do último dado, sem esperar o fechamento', async () => {
    const casos = [[{}, ASK_PSQL], [SPIKE, DENY_PSQL]];
    for (const [papel, esperado] of casos) {
      const rs = await vezes(3, () => chamar(semFechar(envelope('Bash', { command: PSQL }, papel)), { comSonda: true }));
      for (const r of rs) assert.deepEqual([r.preso, r.status, r.stdout, r.stderr], [false, 0, esperado, '']);
      confereOPrazo(rs, 1);
    }
  });

  for (const [cena, nome, corpo] of [[4, 'metade', () => envelope('Bash', { command: PSQL }).slice(0, 60)], [5, 'nada', () => '']]) {
    test(`cena-${cena} guarda-metade-sem-fechar (${nome}): o pai nunca fecha ⇒ estouro 2 s depois do último dado, 1 linha de deny, rc 0`, async () => {
      const rs = await vezes(3, () => chamar(semFechar(corpo()), { comSonda: true }));
      for (const r of rs) {
        assert.deepEqual([r.preso, r.status, r.stdout], [false, 0, ESTOURO]);
        assert.equal(r.stderr, `gabarito-mestre: ${MOTIVO_ESTOURO}\n`);
      }
      confereOPrazo(rs, corpo() === '' ? 0 : 1);
    });
  }

  test('cena-6 guarda-em-pedacos-decide: 5 pedaços com 1,5 s entre eles, 6 s no total ⇒ decide; cada pedaço rearma o prazo', async () => {
    const texto = envelope('Bash', { command: PSQL });
    const n = Math.ceil(texto.length / 5);
    const r = await emDia((ate) => chamar(async (p) => {
      let antes = Date.now();
      for (let i = 0; i < 5; i++) {
        if (i > 0) await espera(1500);
        p.stdin.write(texto.slice(i * n, (i + 1) * n));
        ate(antes + OCIOSO_MS - FOLGA_MS);
        antes = Date.now();
      }
      p.stdin.end();
    }, { comSonda: true }));
    assert.deepEqual([r.preso, r.status, r.stdout], [false, 0, ASK_PSQL]);
    // só o valor: com a máquina carregada, 2 pedaços podem chegar numa leitura
    assert.ok(r.prazos.length > 1 && r.prazos.every((ms) => ms === OCIOSO_MS), `o prazo não muda com o número de pedaços: ${r.prazos}`);
    assert.ok(r.ms >= 6000);
  });

  test('cena-7 guarda-decisao-igual-em-bytes (600 KB, pai assíncrono): decide ao fechar, menos de 1 s além de uma chamada pequena', async () => {
    const grande = envelope('Bash', { command: `${PSQL} ${'x'.repeat(600000)}` }, SPIKE);
    const pequena = envelope('Bash', { command: PSQL }, SPIKE);
    const tempos = [];
    const pisos = [];
    const desdeOPrazo = [];
    for (let i = 0; i < 3; i++) {
      const piso = await chamar(inteira(pequena), { comSonda: true });
      confereOsPrazos(piso, 1); // fechou: decide sem armar mais nada
      pisos.push(piso.ms);
      const r = await chamar(inteira(grande), { comSonda: true });
      assert.equal(r.preso, false);
      assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, 'deny');
      assert.notEqual(r.stdout, ESTOURO);
      tempos.push(r.ms);
      desdeOPrazo.push(r.desdeOPrazo);
    }
    assert.ok(Math.min(...desdeOPrazo) < OCIOSO_MS, `decidiu ao fechar, sem esperar o prazo: ${desdeOPrazo}`);
    assert.ok(Math.min(...tempos) - Math.min(...pisos) < 1000, `600 KB: ${tempos}; pequena: ${pisos}`);
  });

  test('cena-8 guarda-600-KB-pai-em-spawnSync: decide pelo conteúdo, a mesma saída do pai assíncrono', async () => {
    const grande = envelope('Bash', { command: `${PSQL} ${'x'.repeat(600000)}` }, SPIKE);
    const r = rodarBruto(grande, { repo });
    assert.equal(r.status, 0);
    assert.equal(r.decisao, 'deny');
    assert.equal(r.stdout, (await chamar(inteira(grande))).stdout);
  });

  test('cena-9 entrada vazia, cortada ou não JSON que FECHA: o aviso de sempre, sem decisão e sem esperar o prazo', async () => {
    const casos = [['', 'stdin vazio'], [envelope('Bash', { command: PSQL }).slice(0, 60), 'payload não é JSON'], ['isto não é JSON', 'payload não é JSON']];
    for (const [texto, motivo] of casos) {
      const rs = await vezes(3, () => chamar(inteira(texto), { comSonda: true }));
      for (const r of rs) assert.deepEqual([r.preso, r.status, r.stdout, r.stderr], [false, 0, '', `gabarito-mestre: ${motivo} (guarda sem decisão, fail-open declarado)\n`]);
      for (const r of rs) confereOsPrazos(r, texto === '' ? 0 : 1);
      assert.ok(Math.min(...rs.map((r) => r.desdeOPrazo)) < OCIOSO_MS, 'não esperou o prazo');
    }
    // entrada que dá erro ao ler (descritor aberto só para escrita)
    const tempos = [];
    for (let i = 0; i < 3; i++) {
      const fd = openSync(join(mkdtempSync(join(tmpdir(), 'gm-leitura-fd-')), 'w'), 'w');
      const r = spawnSync(process.execPath, [`--import=${sonda}`, GUARDA], { cwd: repo, stdio: [fd, 'pipe', 'pipe'], encoding: 'utf8', timeout: 15000 });
      const { prazos, ultimo, resto } = lerSonda(r.stderr);
      tempos.push(Date.now() - ultimo);
      closeSync(fd);
      assert.deepEqual([r.status, r.stdout], [0, '']);
      assert.match(resto, /^gabarito-mestre: stdin ilegível \(EBADF.*\(guarda sem decisão, fail-open declarado\)\n$/);
      confereOsPrazos({ prazos }, 0);
    }
    assert.ok(Math.min(...tempos) < OCIOSO_MS, 'não esperou o prazo');
  });

  test('cena-10 UserPromptSubmit pelo prompt-dono.sh: grava a marca do dono; no estouro nada sai em stdout e o prompt não é barrado', async () => {
    const raiz = montar({ branch: 'feat/GM-10-x' });
    const dir = join(raiz, '.harness', 'entregas', 'GM-10');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'plano.json'), JSON.stringify({ entrega: 'GM-10', spec: 'docs/spec.md', tasks: [{ id: 'T1', deps: [], arquivos: ['a.txt'], reqs: ['REQ-A-1'] }] }));
    const comando = ['bash', join(GATES, '..', 'hooks', 'prompt-dono.sh')];
    const texto = JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 's-leitura', cwd: raiz, prompt: 'segue' });
    const marcas = () => eventosDe(raiz).flatMap((f) => f.texto.split('\n').filter(Boolean).map((l) => JSON.parse(l))).filter((e) => e.tipo === 'dono.prompt').length;

    const estouro = await chamar(semFechar(texto.slice(0, 40)), { raiz, comando });
    assert.deepEqual([estouro.preso, estouro.status, estouro.stdout], [false, 0, '']);
    assert.match(estouro.stderr, /parou de chegar/, 'a marca que não foi gravada tem a causa em stderr');
    assert.equal(marcas(), 0);

    const boa = await chamar(inteira(texto), { raiz, comando });
    assert.deepEqual([boa.preso, boa.status, boa.stdout], [false, 0, '']);
    assert.equal(marcas(), 1);
  });

  test('cena-11 guarda-metade-sem-fechar (as 2 formas da D3): "nega" dá 1 linha de deny, "avisa" dá o aviso sem decisão; nenhum arquivo do diário muda', async () => {
    const raiz = montar();
    // controle: neste repositório a guarda grava quando decide
    await chamar(inteira(envelope('Bash', { command: PSQL }, {}, raiz)), { raiz });
    const antes = fotoDoDiario(raiz);
    assert.ok(antes.some(([f, t]) => /events\..+\.jsonl$/.test(f) && t.includes('guarda.ask')), 'o diário deste repositório é gravável');

    const avisa = distQueAvisa();
    for (const corpo of [envelope('Bash', { command: PSQL }, {}, raiz).slice(0, -1), '']) {
      const [n, a] = await Promise.all([chamar(semFechar(corpo), { raiz }), chamar(semFechar(corpo), { raiz, bin: avisa })]);
      assert.deepEqual([n.preso, n.status, n.stdout], [false, 0, ESTOURO]);
      assert.deepEqual([a.preso, a.status, a.stdout], [false, 0, '']);
      assert.equal(a.stderr, 'gabarito-mestre: a entrada parou de chegar por 2 s e não veio inteira (guarda sem decisão, fail-open declarado)\n');
      assert.deepEqual(fotoDoDiario(raiz), antes, 'nada gravado');
    }
  });

  // Cada pedaço só sai depois de a sonda mostrar o prazo do anterior armado: são leituras separadas com qualquer carga, e a contagem de prazos é exata.
  for (const n of [1, 2, 5]) {
    test(`matriz guarda-pedacos-e-fim (${n} lido(s)): fecha, não fecha ou dá erro, com o JSON inteiro e com a metade`, async () => {
      const inteiro = envelope('Bash', { command: PSQL });
      const semDecisao = (motivo) => ['', `gabarito-mestre: ${motivo} (guarda sem decisão, fail-open declarado)\n`];
      const ERRO = semDecisao('stdin ilegível (read ECONNRESET)');
      // [fim, o que o pai faz depois do último pedaço lido, saída com o JSON inteiro, saída com a metade]
      const fins = [
        ['fecha', (p) => p.stdin.end(), [ASK_PSQL, ''], semDecisao('payload não é JSON')],
        ['não fecha', () => {}, [ASK_PSQL, ''], [ESTOURO, `gabarito-mestre: ${MOTIVO_ESTOURO}\n`]],
        ['erro', (p) => p.stdin.resetAndDestroy(), ERRO, ERRO],
      ];
      const celulas = fins.flatMap(([fim, acabar, comInteiro, comMetade]) => [[fim, acabar, 'inteiro', inteiro, comInteiro], [fim, acabar, 'metade', inteiro.slice(0, 60), comMetade]]);
      await Promise.all(celulas.map(async ([fim, acabar, conteudo, texto, esperado]) => {
        const nome = `${n} pedaço(s), ${conteudo}, ${fim}`;
        const passo = Math.ceil(texto.length / n);
        const r = await emDia(async (ate) => chamar(async (p, _armado, prazo) => {
          for (let i = 0; i <= n; i++) {
            const hora = await prazo(i + 1);
            if (hora === null) return;
            if (i < n) p.stdin.write(texto.slice(i * passo, (i + 1) * passo));
            else acabar(p);
            if (i < n || fim !== 'não fecha') ate(hora + OCIOSO_MS - FOLGA_MS);
          }
        }, { comSonda: true, rede: fim === 'erro' ? await conexao() : null }));
        assert.deepEqual([r.preso, r.status, r.stdout, r.stderr], [false, 0, ...esperado], nome);
        confereOsPrazos(r, n);
        // 50 ms: o relógio do prazo e o Date.now não são o mesmo
        if (fim === 'não fecha') assert.ok(r.desdeOPrazo >= OCIOSO_MS - 50, `${nome}: decidiu antes do prazo, ${r.desdeOPrazo} ms`);
      }));
    });
  }
});
