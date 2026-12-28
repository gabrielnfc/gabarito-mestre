// GM-28 T1 (REQ-REG-7, REQ-FLX-2, REQ-MET-1): os contratos da 2.9.0 que as outras tasks leem, de uma vez: os 2 tipos de evento (forma e origem) e o esqueleto dos 2 comandos novos do CLI.
// Os tipos entram em TIPOS_EVENTO sem campo novo em tipo conhecido (spec, seção 8, Volta). Os 2 comandos nascem respondendo `nao_implementado`, como `mutar` e `esperar` nasceram na 2.8.0.
// Lê o `dist` (o gate de mutação troca o `dist/formas.js` e o `dist/origem.js`, nunca o `src`).
// MUTAÇÕES PRESCRITAS: `test/mutacoes/gm28-t1.json` (T1a a T1d do plano, mais uma por cláusula de cada regra nova).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import * as diario from '../dist/diario.js';
import * as formas from '../dist/formas.js';
import { origemDe } from '../dist/origem.js';
import { ESPEC_DO_CLI, main } from '../scripts/loop.mjs';
import * as loopMetricas from '../scripts/loop-metricas.mjs';
import * as loopVeredito from '../scripts/loop-veredito.mjs';

const { CATEGORIAS_DE_ACHADO, TIPOS_EVENTO, VIAS_ENCERRAMENTO, VIAS_PR, formaInvalida, formaNaGravacao } = formas;
const AQUI = dirname(fileURLToPath(import.meta.url));
const LOOP = join(AQUI, '..', 'scripts', 'loop.mjs');
const SHA = 'a'.repeat(40);
const SHA64 = 'b'.repeat(64);

/** Os comandos do ESPEC do CLI na 2.8.5, antes desta task (a T1 acrescenta só `veredito-entrega` e `metricas`). */
const COMANDOS_DA_2_8_5 = ['proxima', 'abrir', 'fechar', 'integrar', 'iniciar', 'concluir', 'bloqueio', 'reabrir', 'adiar', 'cortar', 'liberar', 'veredito', 'parar', 'ci', 'desvio', 'descoberta', 'aprendizado', 'aprendizados', 'pousar', 'decidido', 'registro', 'emenda', 'fila', 'vaga', 'sessao', 'refs', 'assumir', 'mutar', 'mutacoes', 'recurso', 'esperar', 'recibo'];
const CATEGORIAS = ['teste_ausente', 'teste_passa_por_acidente', 'regra_de_acesso', 'regra_de_negocio', 'contrato', 'concorrencia', 'escopo', 'documento', 'outro'];
const cat = (categorias, extra = {}) => ({ task: 'T1', rodada: 1, categorias, ...extra });
const ent = (extra = {}) => ({ veredito: 'REPROVADO', sha: SHA, rodada: 1, blocker: 1, major: 2, relatorio: '.tmp-gabarito/relatorio-revisor-r1.md', ...extra });
const semCampo = (o, k) => { const c = { ...o }; delete c[k]; return c; };
const ok = (tipo, dados, msg = tipo) => assert.equal(formaInvalida(tipo, dados), null, `${msg}: ${JSON.stringify(dados)}`);
const ruim = (tipo, dados, re, msg = tipo) => {
  const m = formaInvalida(tipo, dados);
  assert.notEqual(m, null, `${msg}: deveria recusar ${JSON.stringify(dados)}`);
  assert.match(m, re, `${msg}: ${m}`);
};

// ── review.categorias (REQ-FLX-2) ──────────────────────────────────────────────────────────────────────────────────────────

test('categorias-de-achado-lista-fechada: as 9 categorias da spec, na ordem dela, sem repetição e congeladas', () => {
  assert.deepEqual([...CATEGORIAS_DE_ACHADO], CATEGORIAS);
  assert.equal(new Set(CATEGORIAS_DE_ACHADO).size, 9);
  assert.equal(Object.isFrozen(CATEGORIAS_DE_ACHADO), true);
});

test('T1a-categoria-fora-da-lista-recusa: `review.categorias` recusa a categoria livre, em qualquer posição, de outra caixa e com valor que não é texto', () => {
  for (const c of CATEGORIAS) ok('review.categorias', cat([c]), `categoria ${c}`);
  ruim('review.categorias', cat(['livre']), /categorias/);
  ruim('review.categorias', cat(['outros']), /categorias/);
  ruim('review.categorias', cat(['Teste_ausente']), /categorias/, 'outra caixa');
  ruim('review.categorias', cat([' teste_ausente']), /categorias/, 'com espaço');
  ruim('review.categorias', cat(['teste_ausente', 'livre']), /categorias/, 'a livre em 2º');
  ruim('review.categorias', cat(['livre', 'teste_ausente']), /categorias/, 'a livre em 1º');
  ruim('review.categorias', cat(['constructor']), /categorias/, 'nome herdado do protótipo');
  ruim('review.categorias', cat(['__proto__']), /categorias/);
  for (const v of [1, null, true, {}, ['teste_ausente']]) ruim('review.categorias', cat([v]), /categorias/, `item ${JSON.stringify(v)}`);
});

test('T1b-lista-vazia-recusa: `review.categorias` recusa a lista vazia, mais de 5, o que não é lista, o furo e a repetição', () => {
  ruim('review.categorias', cat([]), /categorias.*vazia|categorias.*1 a 5/, 'lista vazia');
  // limite exato: 1 e 5 passam, 0 e 6 não
  ok('review.categorias', cat(CATEGORIAS.slice(0, 1)), '1 item');
  ok('review.categorias', cat(CATEGORIAS.slice(0, 5)), '5 itens');
  ruim('review.categorias', cat(CATEGORIAS.slice(0, 6)), /categorias.*1 a 5/, '6 itens');
  ruim('review.categorias', cat(CATEGORIAS), /categorias.*1 a 5/, '9 itens');
  // o que não é lista recusa pelo motivo certo (não por cair mais adiante no tamanho ou no laço)
  for (const v of ['teste_ausente', 'outro', null, 1, { 0: 'teste_ausente', length: 1 }, { [Symbol.iterator]: () => [][Symbol.iterator]() }]) {
    ruim('review.categorias', cat(v), /esperado lista de categorias/, `não é lista: ${JSON.stringify(v)}`);
  }
  ruim('review.categorias', semCampo(cat(['outro']), 'categorias'), /categorias.*ausente/, 'sem a lista');
  // o furo de uma lista esparsa não passa por item válido
  ruim('review.categorias', cat(new Array(1)), /categorias/, 'lista de 1 furo');
  const furada = ['teste_ausente', , 'outro']; // eslint-disable-line no-sparse-arrays
  ruim('review.categorias', cat(furada), /categorias/, 'furo no meio');
  // a mesma categoria 2 vezes contaria 2 na métrica por categoria
  ruim('review.categorias', cat(['outro', 'outro']), /categorias.*repet/, 'categoria repetida');
  ruim('review.categorias', cat(['teste_ausente', 'outro', 'teste_ausente']), /categorias.*repet/, 'repetida não vizinha');
});

test('review-categorias-campos: task e rodada obrigatórias na forma, nenhum campo a mais, `dados` ausente e corrompido são motivos distintos', () => {
  ok('review.categorias', cat(['outro'], { task: 'T12' }));
  ruim('review.categorias', semCampo(cat(['outro']), 'task'), /task.*ausente/);
  for (const t of ['', 'T 1', 'a/b', '-T1', 'T'.repeat(33), 1, null]) ruim('review.categorias', cat(['outro'], { task: t }), /task/, `task ${JSON.stringify(t)}`);
  ok('review.categorias', cat(['outro'], { task: 'T'.repeat(32) }), 'task de 32');
  ruim('review.categorias', semCampo(cat(['outro']), 'rodada'), /rodada.*ausente/);
  for (const r of [0, -1, 1.5, '1', null, NaN]) ruim('review.categorias', cat(['outro'], { rodada: r }), /rodada/, `rodada ${r}`);
  ok('review.categorias', cat(['outro'], { rodada: 3 }));
  ruim('review.categorias', cat(['outro'], { veredito: 'REPROVADO' }), /não permitido/, 'campo a mais');
  assert.match(formaInvalida('review.categorias', undefined), /ausente/);
  for (const v of [null, 'x', 3, ['outro']]) assert.match(formaInvalida('review.categorias', v), /corrompido/, JSON.stringify(v));
  assert.equal(formaInvalida('review.categorias', Object.create({ task: 'T1', rodada: 1, categorias: ['outro'] })) !== null, true, 'só vale propriedade própria');
});

// ── veredito.entrega (REQ-REG-7) ───────────────────────────────────────────────────────────────────────────────────────────

test('T1c-aprovado-com-major-recusa: `veredito.entrega` recusa APROVADO com blocker ou major acima de 0, nos dois lados do limite', () => {
  const aprovado = (extra = {}) => ent({ veredito: 'APROVADO', blocker: 0, major: 0, ...extra });
  ok('veredito.entrega', aprovado(), 'APROVADO sem achado');
  ruim('veredito.entrega', aprovado({ major: 1 }), /APROVADO.*major|major.*APROVADO/, 'APROVADO com 1 major');
  ruim('veredito.entrega', aprovado({ blocker: 1 }), /APROVADO.*blocker|blocker.*APROVADO/, 'APROVADO com 1 blocker');
  ruim('veredito.entrega', aprovado({ blocker: 3, major: 4 }), /APROVADO/, 'APROVADO com os dois');
  // o mesmo achado num REPROVADO é o caso de uso: passa; e REPROVADO sem blocker nem major também (a spec não o recusa)
  ok('veredito.entrega', ent({ blocker: 0, major: 1 }), 'REPROVADO com só major');
  ok('veredito.entrega', ent({ blocker: 1, major: 0 }), 'REPROVADO com só blocker');
  ok('veredito.entrega', ent({ blocker: 0, major: 0 }), 'REPROVADO sem achado');
});

test('veredito-entrega-campos: cada campo na forma, sha de 40 ou 64, inteiros nos limites, relatório relativo de até 200, nenhum campo a mais', () => {
  ok('veredito.entrega', ent());
  ok('veredito.entrega', ent({ sha: SHA64 }), 'sha de 64');
  for (const campo of ['veredito', 'sha', 'rodada', 'blocker', 'major', 'relatorio']) ruim('veredito.entrega', semCampo(ent(), campo), new RegExp(`${campo}.*ausente`), `sem ${campo}`);
  for (const v of ['aprovado', 'OK', '', 1, null, 'APROVADO ']) ruim('veredito.entrega', ent({ veredito: v }), /veredito/, `veredito ${JSON.stringify(v)}`);
  for (const s of ['a'.repeat(39), 'a'.repeat(41), 'A'.repeat(40), 'g'.repeat(40), '', 40, null]) ruim('veredito.entrega', ent({ sha: s }), /sha/, `sha ${JSON.stringify(s)}`);
  // limite do inteiro: rodada ≥ 1; blocker e major ≥ 0
  ok('veredito.entrega', ent({ rodada: 1 }));
  for (const r of [0, -1, 1.5, '1', null, NaN, Infinity]) ruim('veredito.entrega', ent({ rodada: r }), /rodada/, `rodada ${r}`);
  for (const campo of ['blocker', 'major']) {
    ok('veredito.entrega', ent({ [campo]: 0 }), `${campo} 0`);
    for (const v of [-1, 1.5, '0', null, NaN, Infinity]) ruim('veredito.entrega', ent({ [campo]: v }), new RegExp(campo), `${campo} ${v}`);
  }
  // o relatório: caminho relativo de 1 linha, sem `..`, até 200 caracteres
  ok('veredito.entrega', ent({ relatorio: 'r'.repeat(200) }), 'relatório de 200');
  ruim('veredito.entrega', ent({ relatorio: 'r'.repeat(201) }), /relatorio.*201|relatorio.*máximo 200/, 'relatório de 201');
  ok('veredito.entrega', ent({ relatorio: 'é'.repeat(200) }), '200 caracteres, mais de 200 bytes: conta caractere');
  ok('veredito.entrega', ent({ relatorio: '😀'.repeat(200) }), '200 caracteres, 400 unidades UTF-16: conta caractere, não unidade');
  ruim('veredito.entrega', ent({ relatorio: '😀'.repeat(201) }), /máximo 200/, '201 caracteres de 2 unidades');
  for (const r of ['/abs/r.md', '../r.md', 'a/../r.md', 'a//r.md', 'a\\r.md', 'C:r.md', '', '   ', 'a\nb.md', 'a\u2028b.md', 'a\u0085b.md', 1, null]) {
    ruim('veredito.entrega', ent({ relatorio: r }), /relatorio/, `relatório ${JSON.stringify(r)}`);
  }
  ruim('veredito.entrega', ent({ task: 'T1' }), /não permitido/, 'campo a mais');
  assert.match(formaInvalida('veredito.entrega', undefined), /ausente/);
  for (const v of [null, 'x', 3, [ent()]]) assert.match(formaInvalida('veredito.entrega', v), /corrompido/, JSON.stringify(v));
});

test('tipos-novos-na-forma: os 2 tipos entram em TIPOS_EVENTO, valem na gravação como na leitura, gravam e são lidos de volta; a forma recusada não toca o arquivo', () => {
  for (const t of ['review.categorias', 'veredito.entrega']) assert.ok(TIPOS_EVENTO.includes(t), `${t} em TIPOS_EVENTO`);
  assert.equal(new Set(TIPOS_EVENTO).size, TIPOS_EVENTO.length);
  // a gravação nova não exige mais do que a leitura (nenhum campo do `review.veredito` muda)
  for (const [t, d] of [['review.categorias', cat(['outro'])], ['veredito.entrega', ent()]]) assert.equal(formaNaGravacao(t, d), null, `${t} grava`);
  assert.equal(formaNaGravacao('review.categorias', cat(['livre'])), formaInvalida('review.categorias', cat(['livre'])));
  assert.equal(formaNaGravacao('veredito.entrega', ent({ veredito: 'APROVADO', blocker: 0, major: 1 })), formaInvalida('veredito.entrega', ent({ veredito: 'APROVADO', blocker: 0, major: 1 })));
  // `review.veredito` segue como era: nenhuma chave nova
  ok('review.veredito', { task: 'T1', veredito: 'REPROVADO', rodada: 1, blocker: 0, major: 1 });
  const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'gm28-t1-diario-'));
  try {
    const grava = (tipo, dados, sessao = 'loop') => diario.append(dir, sessao, { ts: new Date().toISOString(), autor: 't@exemplo.com', sessao, agente: 'orquestrador', tipo, dados });
    const a = grava('review.categorias', cat(['regra_de_acesso', 'escopo']));
    const b = grava('veredito.entrega', ent());
    assert.deepEqual([a.ok, b.ok], [true, true], JSON.stringify([a, b]));
    const lidos = diario.ler(dir);
    assert.deepEqual(lidos.map((e) => e.tipo), ['review.categorias', 'veredito.entrega']);
    assert.deepEqual(lidos[0].dados, cat(['regra_de_acesso', 'escopo']));
    assert.deepEqual(lidos[1].dados, ent());
    // a recusa não grava: o diário segue com 2 eventos
    const r1 = grava('review.categorias', cat(['livre']));
    const r2 = grava('veredito.entrega', ent({ veredito: 'APROVADO', blocker: 0, major: 2 }));
    assert.equal(r1.ok, false);
    assert.equal(r2.ok, false);
    assert.match(r1.erro, /forma_invalida/);
    assert.equal(diario.ler(dir).length, 2);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ── origem (a tabela fechada) ────────────────────────────────────────────────────────────────────────────────────────────

const evento = (tipo, dados) => ({ seq: 1, ts: '2026-12-27T10:00:00.000Z', autor: 't@exemplo.com', sessao: 'loop', agente: 'orquestrador', tipo, dados, hash_anterior: null });

test('T1d-origem-veredito-entrega: `review.categorias` sai (automático) e `veredito.entrega` (anotado pelo orquestrador), com dados válidos ou não', () => {
  for (const dados of [cat(['outro']), {}, null, 'x']) assert.equal(origemDe(evento('review.categorias', dados)), '(automático)', JSON.stringify(dados));
  for (const dados of [ent(), {}, null, 'x']) assert.equal(origemDe(evento('veredito.entrega', dados)), '(anotado pelo orquestrador)', JSON.stringify(dados));
});

test('origem-dos-tipos-novos: nenhuma outra origem muda (o vizinho de cada um segue como era)', () => {
  assert.equal(origemDe(evento('review.veredito', { task: 'T1', veredito: 'APROVADO', rodada: 1, blocker: 0, major: 0, sha: SHA })), '(automático)');
  for (const t of ['conversa.decidida', 'nota', 'recurso.limpo', 'pergunta.dono']) assert.equal(origemDe(evento(t, {})), '(anotado pelo orquestrador)', t);
  for (const t of ['task.integrada', 'mutacao.medida']) assert.equal(origemDe(evento(t, {})), '(automático)', t);
  assert.equal(origemDe(evento('spec.aprovada', {})), '(você)');
  assert.equal(origemDe(evento('dono.mensagem', {})), null);
  assert.equal(origemDe(evento('tipo.inventado', {})), null);
});

// ── os 2 comandos do CLI ─────────────────────────────────────────────────────────────────────────────────────────────────

/** O CLI real (processo filho) numa pasta vazia que nem é repositório: sem entrega, sem plano, sem diário. */
function cli(args, { sessao = 'S1' } = {}) {
  const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'gm28-t1-cli-'));
  try {
    // o ambiente de quem roda o teste (vaga, redirecionamento do git) não chega ao CLI: ele é uma sessão comum, `S1`, como nos outros testes do CLI
    const env = { ...process.env, CLAUDE_CODE_SESSION_ID: sessao };
    if (sessao === null) delete env.CLAUDE_CODE_SESSION_ID;
    for (const k of Object.keys(env)) if (/^GIT_/.test(k) || k === 'GABARITO_VAGA' || k === 'GABARITO_VAGA_TOKEN') delete env[k];
    const r = spawnSync(process.execPath, [LOOP, ...args], { cwd: dir, encoding: 'utf8', env });
    let j = null;
    try { j = JSON.parse(r.stdout); } catch { /* o teste diz o que veio */ }
    return { rc: r.status, j, out: r.stdout, err: r.stderr, dir, sobrou: readdirSync(dir) };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

class FalhaDeProva extends Error { constructor(erro, mensagem, extra, rc) { super(mensagem); this.erro = erro; this.extra = extra; this.rc = rc; } }
/** `deps` que lança em qualquer chave além de `Falha`: tocar `gravar`, `contexto`, `carregarPlano` ou `rodar` é achado. */
const depsQueNaoToca = () => new Proxy({ Falha: FalhaDeProva }, { get(alvo, k) { if (k === 'Falha') return alvo.Falha; throw new Error(`o esqueleto leu deps.${String(k)}`); } });
/**
 * O módulo ainda é o esqueleto? A marca é a recusa do próprio esqueleto (uma `Falha` que diz "ainda não implementado") sem tocar em `deps`; quem então confere o erro e o rc é o teste de cada estado:
 * esqueleto com o erro ou o rc trocado fica vazio e reprova, não vira "preenchido". A T9 e a T10 o preenchem: os testes abaixo valem para os dois estados, sem mudar de arquivo.
 */
async function ehVazio(corpo) {
  try { await corpo(depsQueNaoToca(), [], {}); return false; } catch (e) { return e instanceof FalhaDeProva && e.message.includes('ainda não implementado'); }
}
const CORPO_DE = { 'veredito-entrega': loopVeredito.vereditoEntrega, metricas: loopMetricas.metricas };

test('esqueleto-nao-implementado: pelo CLI real, `veredito-entrega` e `metricas` com o módulo vazio respondem nao_implementado (rc 1), sem gravar e sem pedir entrega nem plano; preenchido, deixam de responder nao_implementado', async () => {
  const formas = [
    ['veredito-entrega', 'APROVADO', '--sha', SHA, '--rodada', '1', '--blocker', '0', '--major', '0', '--relatorio', 'r.md'],
    ['veredito-entrega', 'REPROVADO', '--sha', SHA, '--rodada', '2', '--blocker', '1', '--major', '1', '--relatorio', 'r.md', '--entrega', 'GM-28', '--sessao', 'loop'],
    ['veredito-entrega', 'REPROVADO'],
    ['metricas'],
    ['metricas', '--json'],
    ['metricas', '--entrega', 'GM-28'],
    ['metricas', '--entrega', 'GM-28', '--json'],
  ];
  const vazios = { 'veredito-entrega': await ehVazio(CORPO_DE['veredito-entrega']), metricas: await ehVazio(CORPO_DE.metricas) };
  for (const args of formas) {
    const r = cli(args);
    if (vazios[args[0]]) {
      assert.equal(r.rc, 1, `${args.join(' ')}: ${r.out}${r.err}`);
      assert.equal(r.j?.ok, false);
      assert.equal(r.j?.erro, 'nao_implementado', `${args.join(' ')}: o erro é do esqueleto, não de entrega nem de plano que faltam: ${r.out}`);
      assert.match(r.j.mensagem, new RegExp(args[0]));
    } else {
      assert.notEqual(r.j?.erro, 'nao_implementado', `${args.join(' ')}: o módulo foi preenchido e o CLI ainda responde o esqueleto: ${r.out}`);
    }
    assert.deepEqual(r.sobrou, [], `${args.join(' ')}: nada gravado na pasta`);
  }
  // sem a variável da sessão (CI, shell comum) a resposta é a mesma
  for (const args of [['metricas'], ['veredito-entrega', 'APROVADO']]) {
    const r = cli(args, { sessao: null });
    if (vazios[args[0]]) assert.deepEqual([r.rc, r.j?.erro], [1, 'nao_implementado'], `${args.join(' ')} sem sessão: ${r.out}${r.err}`);
    else assert.notEqual(r.j?.erro, 'nao_implementado', `${args.join(' ')} sem sessão: ${r.out}`);
  }
});

/** O despacho pelo `main` do CLI, em processo (sem filho): a saída JSON é capturada, o ambiente de vaga fica de fora e a pasta é uma que nem é repositório. */
async function emProcesso(args) {
  const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'gm28-t1-main-'));
  const antes = {};
  for (const k of ['CLAUDE_CODE_SESSION_ID', 'GABARITO_VAGA', 'GABARITO_VAGA_TOKEN']) antes[k] = process.env[k];
  process.env.CLAUDE_CODE_SESSION_ID = 'S1';
  delete process.env.GABARITO_VAGA;
  delete process.env.GABARITO_VAGA_TOKEN;
  const escrever = process.stdout.write;
  const pedacos = [];
  process.stdout.write = (c, ...resto) => { pedacos.push(String(c)); const cb = resto.find((x) => typeof x === 'function'); if (cb) cb(); return true; };
  let rc;
  try { rc = await main(args, dir); } finally {
    process.stdout.write = escrever;
    for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
  const sobrou = readdirSync(dir);
  rmSync(dir, { recursive: true, force: true });
  const linha = pedacos.join('').split('\n').find((l) => l.startsWith('{"ok"'));
  return { rc, j: linha === undefined ? null : JSON.parse(linha), sobrou };
}

test('espec-dos-2-comandos: o ESPEC dos 2 comandos (flags, posicionais, `--json` sem valor) e o despacho de cada um ao módulo dele, em processo e sem filho', async () => {
  assert.deepEqual(ESPEC_DO_CLI['veredito-entrega'].flags, ['entrega', 'sessao', 'sha', 'rodada', 'blocker', 'major', 'relatorio']);
  assert.deepEqual(ESPEC_DO_CLI.metricas.flags, ['entrega', 'json']);
  assert.deepEqual(ESPEC_DO_CLI.metricas.semValor, ['json']);
  assert.equal(ESPEC_DO_CLI['veredito-entrega'].semValor, undefined, 'nenhuma flag de `veredito-entrega` é sem valor');
  assert.deepEqual([ESPEC_DO_CLI['veredito-entrega'].pos, ESPEC_DO_CLI.metricas.pos], [1, 0], 'o despacho confere os posicionais');
  // cada comando chega ao corpo DELE (o nome vem da mensagem do esqueleto) numa pasta que nem é repositório: sem entrega nem plano
  for (const [args, nome] of [[['veredito-entrega', 'REPROVADO'], 'veredito-entrega'], [['metricas'], 'metricas'], [['metricas', '--json'], 'metricas']]) {
    const r = await emProcesso(args);
    assert.notEqual(r.j, null, `${args.join(' ')}: sem saída JSON`);
    if (await ehVazio(CORPO_DE[nome])) {
      assert.deepEqual([r.rc, r.j.erro], [1, 'nao_implementado'], `${args.join(' ')}: ${JSON.stringify(r.j)}`);
      assert.ok(r.j.mensagem.startsWith(`${nome}: `), `${args.join(' ')}: o corpo que respondeu é o de ${nome}: ${r.j.mensagem}`);
    } else {
      assert.notEqual(r.j.erro, 'nao_implementado', `${args.join(' ')}: ${JSON.stringify(r.j)}`);
    }
    assert.deepEqual(r.sobrou, [], `${args.join(' ')}: nada gravado`);
  }
});

test('esqueleto-forma-do-despacho: pelo CLI real, posicional a mais ou a menos, flag fora da lista e flag repetida são uso (rc 2); o uso do CLI cita os 2 comandos', () => {
  for (const args of [['veredito-entrega'], ['veredito-entrega', 'APROVADO', 'REPROVADO'], ['metricas', 'GM-28'],['veredito-entrega', '--foo', 'x'], ['metricas', '--foo', 'x'], ['metricas', '--sha', SHA], ['metricas', '--json', '--json'], ['veredito-entrega', '--sha', SHA, '--sha', SHA], ['veredito-entrega', '--sha']]) {
    const r = cli(args);
    assert.deepEqual([r.rc, r.j?.erro], [2, 'uso'], `${args.join(' ')}: ${r.out}`);
  }
  const uso = cli(['comando-que-nao-existe']);
  assert.equal(uso.j?.erro, 'uso');
  assert.match(uso.j.mensagem, /veredito-entrega APROVADO\|REPROVADO --sha <sha> --rodada <n> --blocker <n> --major <n> --relatorio <arquivo>/);
  assert.match(uso.j.mensagem, /metricas \[--entrega <ID>\] \[--json\]/);
});

test('esqueleto-modulos: o módulo vazio responde nao_implementado sem tocar em `deps` (nem ler nem gravar), qualquer que seja a forma; o preenchido já não o responde', async () => {
  for (const [nome, fn] of Object.entries(CORPO_DE)) {
    if (!(await ehVazio(fn))) {
      // preenchido pela T9 ou pela T10: o corpo real não responde mais o esqueleto, com a forma de sempre
      await assert.rejects(() => fn(depsQueNaoToca(), [], {}), (e) => !(e instanceof FalhaDeProva && e.erro === 'nao_implementado'), `${nome} preenchido`);
      continue;
    }
    for (const [pos, flags] of [[[], {}], [['APROVADO'], { sha: SHA, rodada: '1' }], [['x', 'y'], { json: true }]]) {
      await assert.rejects(() => fn(depsQueNaoToca(), pos, flags), (e) => e instanceof FalhaDeProva && e.erro === 'nao_implementado' && e.rc === 1 && e.message.includes(nome), `${nome} ${JSON.stringify([pos, flags])}`);
    }
  }
});

test('encerrar-segue-fora-do-cli: nenhum comando novo é `encerrar`; `VIAS_ENCERRAMENTO` segue as vias do PR mais `dono`; o ESPEC não ganha chave de delegação', () => {
  assert.equal(Object.hasOwn(ESPEC_DO_CLI, 'encerrar'), false);
  assert.deepEqual([...VIAS_ENCERRAMENTO], [...VIAS_PR, 'dono']);
  for (const [nome, spec] of Object.entries(ESPEC_DO_CLI)) assert.equal(spec.flags.includes('delegacao'), false, `${nome} não tem --delegacao`);
  // a lista do ESPEC antes da T1 (2.8.5) mais os 2 comandos: nenhum outro comando entrou
  assert.deepEqual(Object.keys(ESPEC_DO_CLI).filter((c) => !COMANDOS_DA_2_8_5.includes(c)), ['veredito-entrega', 'metricas']);
  assert.deepEqual(COMANDOS_DA_2_8_5.filter((c) => !Object.hasOwn(ESPEC_DO_CLI, c)), [], 'nenhum comando de antes saiu');
});
