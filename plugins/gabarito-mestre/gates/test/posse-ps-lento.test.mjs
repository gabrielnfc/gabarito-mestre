// GM-35 T4 (REQ-SES-1): `ps` lento no hook de início da vaga e na regente. A tabela de processos que sai nula (o `ps` falha ou estoura os 1,5 s) é lida mais 1 vez,
// só em `tomarOuRenovarPosse` e `renovarRegente`; a leitura que julga a morte da dona também repete 1 vez, e se seguir nula o motivo é `processo_ilegivel`, nunca `copia`.
// O caminho da guarda (`situacaoDaVaga`) NÃO repete: ali o hook vence em 5 s. Tabela lida sem o pid não repete.
// SESSÃO REAL NUNCA: o `ps` é um script falso na frente do PATH, só durante cada caso; processo aberto aqui tem teto de vida e sai pelo pid.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const GATES = join(dirname(fileURLToPath(import.meta.url)), '..');
const V = await import(pathToFileURL(join(GATES, 'dist/vaga.js')).href);
const SCRIPT = join(GATES, 'scripts', 'cartao-sessao.mjs');
const AGORA = '2026-09-24T12:00:00Z';

const vivos = [];
after(() => { for (const p of vivos) { try { process.kill(p.pid, 'SIGKILL'); } catch { /* já saiu */ } } });

const dorminhoco = () => {
  const p = spawn(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], { stdio: 'ignore' });
  vivos.push(p);
  p.saiu = new Promise((ok) => p.on('exit', ok));
  return p;
};
const esperarAte = async (cond, ms = 15000) => { const fim = Date.now() + ms; while (Date.now() < fim) { const r = cond(); if (r) return r; await new Promise((x) => setTimeout(x, 25)); } throw new Error('esperarAte: tempo'); };
/** Um processo morto que tinha um início legível: serve de dona que já saiu. */
async function processoMorto() {
  const p = dorminhoco();
  const inicio = await esperarAte(() => V.inicioDoProcesso(p.pid));
  process.kill(p.pid, 'SIGKILL');
  await p.saiu;
  return { pid: p.pid, inicio };
}

/**
 * Um `ps` falso na frente do PATH, só durante `fn`. `passos`: o que cada chamada faz, na ordem (`real` = a tabela fixa abaixo, `falha` = rc 1, `trava` = `sleep 30`);
 * passada a lista, vale o último. Cada chamada vai para o `log`.
 * GM-37 T16 (REQ-GAT-5): `real` devolve uma tabela FIXA, lida 1 vez antes do caso (prazo de 30 s e até 10 tentativas, por contagem), e não o `ps` de verdade:
 * o `ps` real sob carga passava do corte de 1,5 s do produto e o caso contava 1 leitura a mais ou a menos. O produto segue com o corte dele.
 */
function tabelaFixa() {
  const meu = new RegExp(`^\\s*${process.pid}\\s`, 'm');
  for (let i = 0; i < 10; i++) {
    const r = spawnSync('ps', ['-A', '-o', 'pid=,ppid=,lstart=,comm='], { encoding: 'utf8', env: { PATH: process.env.PATH, LC_ALL: 'C', TZ: 'UTC', GM_T16_LEITURA_DA_CENA: '1' }, timeout: 30000, maxBuffer: 16 * 1024 * 1024 });
    if (r.status === 0 && meu.test(r.stdout)) return r.stdout;
  }
  throw new Error('tabelaFixa: o ps da cena não leu a tabela em 10 tentativas');
}
function comPs(passos, fn) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'gm35-t4-ps-')));
  writeFileSync(join(dir, 'passos'), `${passos.join('\n')}\n`);
  writeFileSync(join(dir, 'tabela'), tabelaFixa());
  writeFileSync(join(dir, 'ps'), `#!/bin/sh
D="${dir}"
echo "$*" >> "$D/log"
N=$(wc -l < "$D/log" | tr -d ' ')
P=$(sed -n "\${N}p" "$D/passos")
[ -z "$P" ] && P=$(tail -n 1 "$D/passos")
case "$P" in
  falha) exit 1 ;;
  trava) exec sleep 30 ;;
  *) exec cat "$D/tabela" ;;
esac
`);
  chmodSync(join(dir, 'ps'), 0o755);
  const chamadas = () => { try { return readFileSync(join(dir, 'log'), 'utf8').split('\n').filter(Boolean).length; } catch { return 0; } };
  const antes = process.env.PATH;
  process.env.PATH = `${dir}:${antes}`;
  try { return fn(chamadas, `${dir}:${antes}`); } finally { process.env.PATH = antes; }
}

/** A pasta de estado com a vaga registrada e a reserva ocupada (regente dada, ou este processo). */
function ambiente({ regente } = {}) {
  const estado = realpathSync(mkdtempSync(join(tmpdir(), 'gm35-t4-est-')));
  const token = randomBytes(24).toString('hex');
  assert.equal(V.criarExclusivo(V.arqRegistro(estado, 'vaga-a'), { apelido: 'vaga-a', raiz: '/x/clone', conta: '/x/conta', recursos: [], mcp: null, em: Date.now() }), true);
  const r = V.mudarReserva('vaga-a', { GABARITO_ESTADO_DIR: estado }, () => ({
    token, nome: 'GM-99 validação', entrega: 'GM-99', em: Date.now(), prazo: Date.now() + 600000, tentativas: 1, ids: [],
    regente: regente ?? { sessao: 'regente-1', pid: process.pid, inicio: V.inicioDoProcesso(process.pid), entrega: 'GM-99', repo: '/x/regente', conta: '/x/conta' },
  }));
  assert.equal(r.ok && r.mudou, true);
  const env = { GABARITO_ESTADO_DIR: estado, GABARITO_VAGA: 'vaga-a', GABARITO_VAGA_TOKEN: token };
  const arqPosse = V.arqPosse(estado, 'vaga-a', token);
  const posses = () => readdirSync(estado).filter((n) => /\.posse\./.test(n));
  const reservaBytes = () => readFileSync(join(estado, `vaga-a.reserva.${V.maiorGeracao(estado, 'vaga-a')}.json`), 'utf8');
  const arquivos = () => readdirSync(estado).sort();
  return { estado, token, env, arqPosse, posses, reservaBytes, arquivos };
}

/** Uma posse já gravada, de uma dona que é o processo `p` (viva ou morta), da conversa `sessao`. */
function gravarPosse(a, p, sessao) {
  assert.equal(V.criarExclusivo(a.arqPosse, { token: a.token, id: sessao.slice(0, 8), sessao, pid: p.pid, inicio: p.inicio }), true);
  return readFileSync(a.arqPosse, 'utf8');
}

const tomar = (a, extra = {}) => V.tomarOuRenovarPosse({ env: a.env, sessao: 'dona1111-aaaa', origem: 'startup', pid: process.pid, ...extra });

// ── a posse no hook de início: a 1ª leitura ────────────────────────────────────────────────────────────────────────────────────────

test('posse-ps-lento-repete: o `ps` que falha na 1ª chamada e responde na 2ª dá a posse, com 2 chamadas', () => {
  const a = ambiente();
  const { r, n } = comPs(['falha', 'real'], (chamadas) => ({ r: tomar(a), n: chamadas() }));
  assert.deepEqual(r, { posse: 'minha' });
  assert.equal(n, 2, 'a 1ª falhou, a 2ª leu: nenhuma terceira');
  assert.equal(V.lerPosseDoToken(a.estado, 'vaga-a', a.token).pid, process.pid);
});

test('posse-ps-travado-repete: o `ps` que trava na 1ª chamada (sleep 30) e responde na 2ª dá a posse', () => {
  const a = ambiente();
  const { r, n } = comPs(['trava', 'real'], (chamadas) => ({ r: tomar(a), n: chamadas() }));
  assert.deepEqual(r, { posse: 'minha' });
  assert.equal(n, 2);
  assert.equal(V.lerPosseDoToken(a.estado, 'vaga-a', a.token).pid, process.pid);
});

test('posse-ps-duas-falhas: o `ps` que falha sempre recusa com processo_ilegivel, em 2 chamadas e sem posse gravada (também o que trava nas 2)', () => {
  for (const passo of ['falha', 'trava']) {
    const a = ambiente();
    const { r, n } = comPs([passo], (chamadas) => ({ r: tomar(a), n: chamadas() }));
    assert.deepEqual(r, { posse: 'recusada', motivo: 'processo_ilegivel' }, passo);
    assert.equal(n, 2, `${passo}: 1 leitura e 1 repetição, nunca 3`);
    assert.deepEqual(a.posses(), [], `${passo}: nenhuma posse gravada`);
  }
});

test('posse-pid-ausente-nao-repete: a tabela lida sem o pid (ou sem pid nenhum) tem 1 chamada e dá processo_ilegivel', () => {
  for (const [rotulo, pid] of [['pid que não existe', 2147483000], ['sem pid', null], ['pid torto', 'abc']]) {
    const a = ambiente();
    const { r, n } = comPs(['real'], (chamadas) => ({ r: tomar(a, { pid }), n: chamadas() }));
    assert.deepEqual(r, { posse: 'recusada', motivo: 'processo_ilegivel' }, rotulo);
    assert.equal(n, 1, `${rotulo}: a tabela foi lida; repetir não acharia o pid`);
    assert.deepEqual(a.posses(), [], rotulo);
  }
});

test('posse-uma-leitura-quando-lida: a tabela lida de 1ª não é repetida (posse nova: 1 chamada; a mesma dona: 1 chamada)', () => {
  const a = ambiente();
  const novo = comPs(['real'], (chamadas) => ({ r: tomar(a), n: chamadas() }));
  assert.deepEqual(novo.r, { posse: 'minha' });
  assert.equal(novo.n, 1, 'posse nova: 1 `ps` só');
  const mesma = comPs(['real'], (chamadas) => ({ r: tomar(a, { sessao: 'dona2222-bbbb', origem: 'clear' }), n: chamadas() }));
  assert.deepEqual(mesma.r, { posse: 'minha' });
  assert.equal(mesma.n, 1, 'o mesmo processo (outra conversa): a morte não decide, 1 `ps` só');
});

// ── a posse no hook de início: a leitura que julga a morte da dona ─────────────────────────────────────────────────────────────────

test('posse-segunda-leitura: na retomada, a falha só na leitura que julga a morte repete e dá minha; se as 2 falham é processo_ilegivel e a posse de antes fica igual em bytes', async () => {
  const morta = await processoMorto();
  const a = ambiente();
  const antes = gravarPosse(a, morta, 'dona1111-aaaa');
  const retoma = (passos) => comPs(passos, (chamadas) => ({ r: tomar(a, { origem: 'resume' }), n: chamadas() }));

  const ok = retoma(['real', 'falha', 'real']);
  assert.deepEqual(ok.r, { posse: 'minha' }, 'a 2ª leitura falhou 1 vez: repete e vê a dona morta');
  assert.equal(ok.n, 3, 'tabela do início, a que falhou, e a repetição');
  assert.equal(V.lerPosseDoToken(a.estado, 'vaga-a', a.token).pid, process.pid, 'a posse passou a ser a minha');

  // as 2 falham: a posse de antes não muda
  writeFileSync(a.arqPosse, antes);
  const ruim = retoma(['real', 'falha']);
  assert.deepEqual(ruim.r, { posse: 'recusada', motivo: 'processo_ilegivel' }, 'sem ler a tabela não se sabe se a dona morreu: não é cópia');
  assert.equal(ruim.n, 3, 'a do início e as 2 da leitura que julga a morte');
  assert.equal(readFileSync(a.arqPosse, 'utf8'), antes, 'a posse de antes igual em bytes');
  const travada = retoma(['real', 'trava']);
  assert.deepEqual(travada.r, { posse: 'recusada', motivo: 'processo_ilegivel' }, 'o `ps` que trava nas 2 também');
  assert.equal(readFileSync(a.arqPosse, 'utf8'), antes);
});

test('posse-segunda-leitura: tabela lida de 1ª julga a morte com 1 chamada; dona viva segue sendo copia (com a leitura repetida também)', async () => {
  const viva = dorminhoco();
  const inicio = await esperarAte(() => V.inicioDoProcesso(viva.pid));
  const a = ambiente();
  const antes = gravarPosse(a, { pid: viva.pid, inicio }, 'dona1111-aaaa');
  const retoma = (passos) => comPs(passos, (chamadas) => ({ r: tomar(a, { origem: 'resume' }), n: chamadas() }));
  const lida = retoma(['real']);
  assert.deepEqual(lida.r, { posse: 'recusada', motivo: 'copia' }, 'a dona está viva');
  assert.equal(lida.n, 2, 'as 2 tabelas lidas: nenhuma repetição');
  const repetida = retoma(['real', 'falha', 'real']);
  assert.deepEqual(repetida.r, { posse: 'recusada', motivo: 'copia' }, 'a repetição leu a tabela e a dona está viva');
  assert.equal(repetida.n, 3);
  assert.equal(readFileSync(a.arqPosse, 'utf8'), antes);
  // outra conversa e outro processo: cópia sem ler a morte
  const outra = comPs(['real'], (chamadas) => ({ r: tomar(a, { sessao: 'outra333-cccc', origem: 'startup' }), n: chamadas() }));
  assert.deepEqual(outra.r, { posse: 'recusada', motivo: 'copia' });
  assert.equal(outra.n, 1, 'conversa outra: a morte não decide');
});

// ── o caminho da guarda não repete ─────────────────────────────────────────────────────────────────────────────────────────────────

test('guarda-nao-repete-o-ps: situacaoDaVaga e podeTrabalhar com o `ps` que falha fazem 1 chamada e dão ilegivel', () => {
  const a = ambiente();
  // a sessão é o `claude` mais próximo na cadeia (se este teste roda dentro de um) ou, sem ele, este processo pelo `CLAUDE_PID`
  const env = { ...a.env, CLAUDE_PID: String(process.pid) };
  gravarPosse(a, V.processoDaSessao(env), 'dona1111-aaaa');
  assert.equal(V.situacaoDaVaga({ env, sessao: 'dona1111-aaaa' }), 'dona', 'controle: com o ps de verdade é a dona');
  assert.equal(V.podeTrabalhar(env), true);
  const s = comPs(['falha'], (chamadas) => ({ r: V.situacaoDaVaga({ env, sessao: 'dona1111-aaaa' }), n: chamadas() }));
  assert.equal(s.r, 'ilegivel');
  assert.equal(s.n, 1, 'a guarda lê 1 vez: o hook dela vence em 5 s');
  const p = comPs(['falha'], (chamadas) => ({ r: V.podeTrabalhar(env), n: chamadas() }));
  assert.equal(p.r, false);
  assert.equal(p.n, 1);
});

// ── o cartão, pelo hook real ───────────────────────────────────────────────────────────────────────────────────────────────────────

function hook(dir, a, entrada, { path, pidRaiz = process.pid } = {}) {
  const e = { ...V.semVaga(process.env), GABARITO_INSTALLED_PLUGINS: '/nao/existe.json', ...a.env, GABARITO_PID_RAIZ: String(pidRaiz) };
  delete e.CLAUDE_PROJECT_DIR;
  if (path !== undefined) e.PATH = path;
  const r = spawnSync(process.execPath, [SCRIPT, '--hook', '--root', dir, '--plugin-root', join(GATES, '..'), '--agora', AGORA], { cwd: dir, input: JSON.stringify(entrada), encoding: 'utf8', env: e, timeout: 40000 });
  let j = null;
  try { j = JSON.parse(r.stdout); } catch { /* o teste assere */ }
  return { code: r.status, stderr: r.stderr, ctx: j?.hookSpecificOutput?.additionalContext, msg: j?.systemMessage };
}

test('cartao-diz-processo-ilegivel: pelo hook real, a 1ª linha diz que não deu para ler o processo e que a vaga não foi tomada, sem falar em dona; a cópia segue com "já tem dona"', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'gm35-t4-repo-')));
  const a = ambiente();
  const entrada = { session_id: 'dona1111-aaaa', source: 'startup' };
  const r = comPs(['falha'], (chamadas, path) => ({ ...hook(dir, a, entrada, { path }), n: chamadas() }));
  assert.equal(r.code, 0, r.stderr);
  const esperada = 'sessão recusada: não deu para ler o processo desta sessão; a vaga vaga-a não foi tomada; encerre';
  assert.equal(r.ctx.split('\n')[0], esperada);
  assert.equal(r.msg.split('\n')[0], esperada, 'a mensagem ao dono diz o mesmo');
  assert.doesNotMatch(r.ctx, /dona/, 'ninguém é dono de nada: o contexto não fala em dona');
  assert.doesNotMatch(r.msg, /dona/);
  assert.match(r.ctx.split('\n')[1], /^motivo: processo_ilegivel\. Não grave nada nesta sessão\.$/);
  assert.equal(r.n, 2, 'o hook repetiu o `ps` 1 vez');
  assert.deepEqual(a.posses(), [], 'a vaga não foi tomada');

  // a cópia: a dona está viva com outra conversa; a frase de sempre
  const viva = dorminhoco();
  const inicio = await esperarAte(() => V.inicioDoProcesso(viva.pid));
  const b = ambiente();
  gravarPosse(b, { pid: viva.pid, inicio }, 'dona1111-aaaa');
  const copia = hook(dir, b, { session_id: 'copia333-cccc', source: 'startup' });
  assert.equal(copia.code, 0, copia.stderr);
  assert.equal(copia.ctx.split('\n')[0], 'sessão recusada: a vaga vaga-a já tem dona; encerre');
  assert.match(copia.ctx.split('\n')[1], /^motivo: copia\./);
});

test('cartao-diz-processo-ilegivel: com o `ps` travado em toda chamada o hook inteiro sai dentro do limite dele (30 s), na vaga e na regente', () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'gm35-t4-repo-')));
  const a = ambiente();
  const vaga = comPs(['trava'], (chamadas, path) => {
    const t0 = Date.now();
    const r = hook(dir, a, { session_id: 'dona1111-aaaa', source: 'startup' }, { path });
    return { ...r, ms: Date.now() - t0, n: chamadas() };
  });
  assert.equal(vaga.code, 0, vaga.stderr);
  assert.match(vaga.ctx.split('\n')[0], /^sessão recusada: não deu para ler o processo/);
  assert.equal(vaga.n, 2, '1 leitura e 1 repetição, cada uma até 1,5 s');
  assert.ok(vaga.ms < 25000, `hook da vaga: ${vaga.ms} ms, o limite é 30 s`);
  // a regente (sem token): `renovarRegente` repete 1 vez e o cartão sai igual
  const regente = comPs(['trava'], (chamadas, path) => {
    const t0 = Date.now();
    const r = hook(dir, { env: { GABARITO_ESTADO_DIR: a.estado } }, { session_id: 'conv-777', source: 'clear' }, { path });
    return { ...r, ms: Date.now() - t0, n: chamadas() };
  });
  assert.equal(regente.code, 0, regente.stderr);
  assert.ok(typeof regente.ctx === 'string' && regente.ctx.length > 0, 'o cartão sai mesmo com o `ps` travado');
  assert.ok(regente.n >= 2, 'a regente repetiu a leitura');
  assert.ok(regente.ms < 25000, `hook da regente: ${regente.ms} ms, o limite é 30 s`);
});

test('cartao-diz-processo-ilegivel: os outros motivos de recusa ficam com a frase de hoje', () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'gm35-t4-repo-')));
  const a = ambiente();
  for (const [rotulo, entrada, extra] of [
    ['sem session_id', { source: 'startup' }, {}],
    ['resume sem posse', { session_id: 'aaaa1111-bbbb', source: 'resume' }, {}],
    ['token que não é o vigente', { session_id: 'aaaa1111-bbbb', source: 'startup' }, { GABARITO_VAGA_TOKEN: randomBytes(24).toString('hex') }],
  ]) {
    const b = { env: { ...a.env, ...extra } };
    const r = hook(dir, b, entrada);
    assert.equal(r.ctx.split('\n')[0], 'sessão recusada: a vaga vaga-a já tem dona; encerre', rotulo);
  }
});

// ── a regente ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Uma regente que já saiu (a reserva tem o processo antigo dela), da conversa `conv-777`. */
async function regenteMorta() {
  const m = await processoMorto();
  return ambiente({ regente: { sessao: 'conv-777', pid: m.pid, inicio: m.inicio, entrega: 'GM-99', repo: '/x/regente', conta: '/x/conta' } });
}
const renovar = (a, extra = {}) => V.renovarRegente({ env: { GABARITO_ESTADO_DIR: a.estado }, sessao: 'conv-777', pid: process.pid, ...extra });

test('regente-ps-lento-renova: o `ps` que falha 1 vez faz renovarRegente mudar a reserva; o que falha sempre dá 0, com a reserva igual em bytes e sem lançar', async () => {
  const a = await regenteMorta();
  const antes = a.reservaBytes();
  const arquivosAntes = a.arquivos();
  const ok = comPs(['falha', 'real'], (chamadas) => ({ r: renovar(a), n: chamadas() }));
  assert.equal(ok.r, 1, 'a 1ª leitura falhou 1 vez: repete, e a regente que fez /clear é renovada');
  assert.equal(ok.n, 3, 'a falha, a repetição e a leitura que julga a morte');
  assert.notEqual(a.reservaBytes(), antes, 'a reserva mudou');
  assert.equal(V.lerReserva(a.estado, 'vaga-a').reserva.regente.pid, process.pid);

  const b = await regenteMorta();
  const bAntes = b.reservaBytes();
  const bArquivos = b.arquivos();
  const ruim = comPs(['falha'], (chamadas) => ({ r: renovar(b), n: chamadas() }));
  assert.equal(ruim.r, 0);
  assert.equal(ruim.n, 2, '1 leitura e 1 repetição; sem tabela não há mais o que fazer');
  assert.equal(b.reservaBytes(), bAntes, 'a reserva igual em bytes');
  assert.deepEqual(b.arquivos(), bArquivos, 'nenhuma geração nova');
  assert.ok(arquivosAntes.length > 0);
});

test('regente-ps-lento-renova: a leitura que julga a morte da regente também repete 1 vez; se as 2 falham, a reserva fica igual', async () => {
  const a = await regenteMorta();
  const antes = a.reservaBytes();
  const ok = comPs(['real', 'falha', 'real'], (chamadas) => ({ r: renovar(a), n: chamadas() }));
  assert.equal(ok.r, 1, 'a 2ª leitura falhou 1 vez: repete e vê a regente antiga morta');
  assert.equal(ok.n, 3);
  assert.notEqual(a.reservaBytes(), antes);

  const b = await regenteMorta();
  const bAntes = b.reservaBytes();
  const bArquivos = b.arquivos();
  const ruim = comPs(['real', 'falha'], (chamadas) => ({ r: renovar(b), n: chamadas() }));
  assert.equal(ruim.r, 0);
  assert.equal(ruim.n, 3, 'a do início e as 2 da leitura que julga a morte');
  assert.equal(b.reservaBytes(), bAntes);
  assert.deepEqual(b.arquivos(), bArquivos);
});

test('regente-ps-lento-renova: a tabela lida de 1ª não repete (2 chamadas: o início e a morte); sem o pid na tabela, 1 chamada e 0', async () => {
  const a = await regenteMorta();
  const ok = comPs(['real'], (chamadas) => ({ r: renovar(a), n: chamadas() }));
  assert.equal(ok.r, 1);
  assert.equal(ok.n, 2, 'o início e a leitura que julga a morte, cada uma lida de 1ª');
  const b = await regenteMorta();
  const bAntes = b.reservaBytes();
  const sem = comPs(['real'], (chamadas) => ({ r: renovar(b, { pid: 2147483000 }), n: chamadas() }));
  assert.equal(sem.r, 0);
  assert.equal(sem.n, 1, 'tabela lida sem o pid: repetir não acharia');
  assert.equal(b.reservaBytes(), bAntes);
});
