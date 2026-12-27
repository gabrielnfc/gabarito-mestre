/**
 * Testes de `recarga.ts` (GM-36 T3, REQ-MIU-1, #165): a decisão do reload do plugin, pura.
 * Mutações (test/mutacoes/gm36-t3.json): T3a compara por diferença; T3b chave sem o processo; T3c ordem por texto; T3d limpa a marca do próprio processo.
 * `reload-1-vez-com-modulo-novo` roda o mod real em instâncias novas do módulo, com o mesmo store.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chaveDaMarca, compararVersoes, estadoDaMarca, lerProcesso, marcaNova, marcasVelhas, PREFIXO_MARCA, proximoPasso, VALIDADE_MARCA_MS, versaoMaior,
} from '../src/recarga.ts';

const P = { ppid: 4242, inicio: 'Sat Dec 26 10:00:00 2026' };
const CHAVE = 'recarga:4242@Sat Dec 26 10:00:00 2026:2.8.3';
const DIA = 24 * 3600 * 1000;

test('reload-ordem-semver: 2.8.9 → 2.8.10 pede; 2.9.0-alpha.1 → 2.9.0 pede; 2.9.0 → 2.9.0-alpha.1 e 2.8.4+a → 2.8.4+b não; "2.8" e "latest" não', () => {
  assert.equal(versaoMaior('2.8.10', '2.8.9'), true, 'a ordem é numérica, não de texto');
  assert.equal(versaoMaior('2.9.0', '2.9.0-alpha.1'), true, 'a versão final é maior que a pré-versão');
  assert.equal(versaoMaior('2.9.0-alpha.1', '2.9.0'), false, 'a pré-versão é menor que a final');
  assert.equal(versaoMaior('2.8.4+b', '2.8.4+a'), false, 'o metadado de build não conta');
  assert.equal(versaoMaior('2.8.4+a', '2.8.4+b'), false);
  assert.equal(versaoMaior('2.8.4', '2.8.4'), false, 'igual não pede');
  assert.equal(versaoMaior('2.8.1', '2.8.2'), false, 'mais velha não pede');
  assert.equal(versaoMaior('2.8', '2.7.0'), false, 'fora da forma não pede');
  assert.equal(versaoMaior('2.8.0', '2.8'), false);
  assert.equal(versaoMaior('latest', '2.8.0'), false);
  assert.equal(versaoMaior('2.8.0', 'latest'), false);
  assert.equal(versaoMaior('2.8.0', null), false);
  assert.equal(versaoMaior(undefined, '2.8.0'), false);
  assert.equal(versaoMaior(281, '2.8.0'), false);
  assert.equal(versaoMaior('02.8.1', '2.8.0'), false, 'zero à esquerda está fora do SemVer');
});

test('reload-ordem-semver (cada campo): maior em cada posição, no limite exato, e o texto nunca decide', () => {
  assert.equal(versaoMaior('3.0.0', '2.99.99'), true);
  assert.equal(versaoMaior('2.10.0', '2.9.99'), true);
  assert.equal(versaoMaior('2.8.4', '2.8.3'), true);
  assert.equal(versaoMaior('2.8.3', '2.8.4'), false);
  assert.equal(versaoMaior('2.9.0', '2.10.0'), false, 'por texto "2.9.0" > "2.10.0"; pela ordem não');
  assert.equal(versaoMaior('10.0.0', '9.9.9'), true);
  assert.equal(versaoMaior('1.0.0', '1.0.0-rc.1'), true);
  assert.equal(versaoMaior('99999999999999999999.0.0', '99999999999999999998.0.0'), true, 'número maior que o inteiro seguro');
});

test('reload-ordem-semver (pré-versão, ordem do SemVer 2.0): 1.0.0-alpha < alpha.1 < alpha.beta < beta < beta.2 < beta.11 < rc.1 < 1.0.0', () => {
  const ordem = ['1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.beta', '1.0.0-beta', '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0-rc.1', '1.0.0'];
  for (let i = 0; i < ordem.length; i++) {
    for (let j = 0; j < ordem.length; j++) {
      const esperado = i === j ? 0 : i < j ? -1 : 1;
      assert.equal(compararVersoes(ordem[i], ordem[j]), esperado, `${ordem[i]} x ${ordem[j]}`);
    }
  }
  assert.equal(compararVersoes('1.0.0-1', '1.0.0-a'), -1, 'numérico é menor que alfanumérico');
  assert.equal(compararVersoes('1.0.0-a', '1.0.0-1'), 1);
  assert.equal(compararVersoes('1.0.0-alpha', '1.0.0-beta'), -1, 'alfanumérico pela ordem ASCII');
  assert.equal(compararVersoes('1.0.0-Beta', '1.0.0-alpha'), -1, 'maiúscula vem antes na ordem ASCII');
  assert.equal(compararVersoes('1.0.0-2', '1.0.0-10'), -1, 'numérico pela ordem numérica');
});

test('reload-ordem-semver (forma): o que está fora do SemVer 2.0 dá null, nunca uma ordem', () => {
  for (const ruim of ['2.8', 'latest', '', '2.8.0.1', 'v2.8.0', '2.8.0-', '2.8.0+', '2.8.0-01', '2.8.0 ', '2.8.1; rm', 1, null, undefined, {}]) {
    assert.equal(compararVersoes(ruim, '2.8.0'), null, String(ruim));
    assert.equal(compararVersoes('2.8.0', ruim), null, String(ruim));
  }
});

test('reload-ordem-semver (a forma por campo): zero, noves, números enormes em cada campo, identificadores com hífen e dígitos, metadado de build com zeros', () => {
  assert.equal(compararVersoes('0.0.0', '0.0.0'), 0);
  assert.equal(compararVersoes('0.8.10', '0.8.9'), 1);
  assert.equal(compararVersoes('0.0.1', '0.0.0'), 1);
  assert.equal(compararVersoes('9.9.9', '9.9.8'), 1);
  assert.equal(compararVersoes('9.9.8', '9.9.9'), -1);
  assert.equal(compararVersoes('99999999999999999999.0.0', '99999999999999999998.0.0'), 1);
  assert.equal(compararVersoes('1.99999999999999999999.0', '1.99999999999999999998.0'), 1, 'o minor enorme');
  assert.equal(compararVersoes('1.0.99999999999999999999', '1.0.99999999999999999998'), 1, 'o patch enorme');
  assert.equal(compararVersoes('1.0.0-99999999999999999999', '1.0.0-99999999999999999998'), 1, 'identificador numérico enorme');
  // cada campo, a diferença é para menos e para mais, e o valor devolvido é exatamente -1, 0 ou 1
  assert.equal(compararVersoes('1.0.0', '2.0.0'), -1);
  assert.equal(compararVersoes('2.0.0', '1.0.0'), 1);
  assert.equal(compararVersoes('1.1.0', '1.2.0'), -1);
  assert.equal(compararVersoes('1.2.0', '1.1.0'), 1);
  assert.equal(compararVersoes('1.1.1', '1.1.2'), -1);
  assert.equal(compararVersoes('1.1.2', '1.1.1'), 1);
  for (const [a, b] of [['2.0.0', '1.0.0'], ['1.2.0', '1.1.0'], ['1.1.2', '1.1.1']]) assert.ok(Object.is(compararVersoes(b, a), -1) && Object.is(compararVersoes(a, b), 1));
  for (const bom of ['1.0.0-0', '1.0.0-9', '1.0.0-a0', '1.0.0-0a', '1.0.0-a-b.c--d', '1.0.0-0.0', '1.0.0-x.9', '1.0.0+001', '1.0.0+a-0.9', '1.0.0-rc.1+build.5', '1.0.0-x.a0', '1.0.0-x.0a', '1.0.0+a.0', '1.0.0+0.0', '1.0.0-Z9z', '1.0.0--', '10.20.30']) assert.notEqual(compararVersoes(bom, '0.0.1'), null, bom);
  for (const ruim of ['1.0.0-', '1.0.0-.a', '1.0.0-a.', '1.0.0-a..b', '1.0.0+', '1.0.0+a.', '1.0.0+a..b', '1.0.0-a_b', '1.0.0+a_b', '1.0.0-é', '01.0.0', '1.01.0', '1.0.01', '1.0.0-00', '1.0.0-01.a', '1.0.0-a.01', '1.0.0-a.b.00', '-1.0.0', '1.0.-1', '1.0.0.0', 'a.b.c', '1.0.0\n', '\n1.0.0']) assert.equal(compararVersoes(ruim, '0.0.1'), null, JSON.stringify(ruim));
  assert.equal(compararVersoes('1.0.0-1', '1.0.0-1'), 0);
  assert.equal(compararVersoes('1.0.0-a', '1.0.0-a'), 0);
  assert.equal(compararVersoes('1.0.0-a.1', '1.0.0-a.2'), -1);
  assert.equal(compararVersoes('1.0.0-a.2', '1.0.0-a.1'), 1);
  assert.equal(compararVersoes('1.0.0-a.b', '1.0.0-a.c'), -1);
  assert.equal(compararVersoes('1.0.0-a', '1.0.0-a.0'), -1, 'o conjunto menor, com o prefixo igual, é o menor');
  assert.equal(compararVersoes('1.0.0-a.0', '1.0.0-a'), 1);
  assert.equal(compararVersoes('1.0.0-2', '1.0.0-1'), 1);
  assert.equal(compararVersoes('1.0.0-b', '1.0.0-a'), 1);
});

test('reload-ordem-semver (só texto): o que não é texto não vira versão por coerção (lista, objeto com toString, número)', () => {
  assert.equal(versaoMaior(['2.8.3'], '2.8.2'), false);
  assert.equal(versaoMaior('2.8.3', ['2.8.2']), false);
  assert.equal(versaoMaior({ toString: () => '2.8.3' }, '2.8.2'), false);
  assert.equal(versaoMaior(new String('2.8.3'), '2.8.2'), false);
  assert.equal(compararVersoes(['1.0.0'], '1.0.0'), null);
  assert.equal(chaveDaMarca(P, ['2.8.3']), null);
});

test('reload-por-processo (o início do processo, campo a campo): dia de 1 e 2 dígitos, ano de 4, dia da semana e mês de 3 letras', () => {
  const ok = (inicio: string) => lerProcesso({ ppid: 1, inicio });
  assert.deepEqual(ok('Sat Dec 6 10:00:00 2026'), { ppid: 1, inicio: 'Sat Dec 6 10:00:00 2026' }, 'dia de 1 dígito, pid 1');
  assert.notEqual(ok('Sat Dec 26 10:00:00 2026'), null);
  for (const ruim of ['Sat Dec 126 10:00:00 2026', 'Sat Dec  10:00:00 2026', 'Sat Dec 26 10:00:00 202', 'Sat Dec 26 10:00:00 20266', 'Satu Dec 26 10:00:00 2026', 'Sa Dec 26 10:00:00 2026', 'Sat De 26 10:00:00 2026', 'Sat Decc 26 10:00:00 2026',
    'sat Dec 26 10:00:00 2026', 'Sat dec 26 10:00:00 2026', 'Sat Dec 26 1:00:00 2026', 'Sat Dec 26 10:0:00 2026', 'Sat Dec 26 10:00:0 2026', 'Sat Dec 26 100:00:00 2026', ' Sat Dec 26 10:00:00 2026', 'Sat Dec 26 10:00:00 2026 ', 'Sat Dec 26 10:00:00  2026', 'Sat  Dec 26 10:00:00 2026']) {
    assert.equal(ok(ruim), null, ruim);
  }
});

test('reload-por-processo (chave): recarga:<ppid>@<início>:<versão instalada>; o início e a versão fazem parte da chave', () => {
  assert.equal(chaveDaMarca(P, '2.8.3'), CHAVE);
  assert.notEqual(chaveDaMarca({ ...P, ppid: 4243 }, '2.8.3'), CHAVE, 'outro pid é outro processo');
  assert.notEqual(chaveDaMarca({ ...P, inicio: 'Sat Dec 26 10:00:01 2026' }, '2.8.3'), CHAVE, 'o mesmo pid com outro início é outro processo');
  assert.notEqual(chaveDaMarca(P, '2.8.4'), CHAVE, 'outra versão instalada é outra marca');
  assert.ok((chaveDaMarca(P, '2.8.3') as string).startsWith(PREFIXO_MARCA));
});

test('reload-por-processo (sem processo legível não há chave): pid, início ou versão fora da forma ⇒ null', () => {
  for (const ruim of [null, undefined, 'x', [], {}, { ppid: 0, inicio: P.inicio }, { ppid: -1, inicio: P.inicio }, { ppid: 1.5, inicio: P.inicio }, { ppid: '4242', inicio: P.inicio },
    { ppid: 4242 }, { ppid: 4242, inicio: '' }, { ppid: 4242, inicio: 'ontem' }, { ppid: 4242, inicio: 'Sat Dec 26 10:00:00 2026\n' }, { ppid: 4242, inicio: 'sáb 26 dez 2026 10:00:00' }]) {
    assert.equal(lerProcesso(ruim), null, JSON.stringify(ruim));
    assert.equal(chaveDaMarca(ruim, '2.8.3'), null, JSON.stringify(ruim));
  }
  assert.deepEqual(lerProcesso(P), P);
  assert.deepEqual(lerProcesso({ ...P, extra: 1 }), P);
  for (const v of ['2.8', 'latest', '', null, 283]) assert.equal(chaveDaMarca(P, v), null, String(v));
  assert.deepEqual(lerProcesso({ ppid: 4242, inicio: 'Mon Dec  7 09:05:03 2026'.replace('  ', ' ') }), { ppid: 4242, inicio: 'Mon Dec 7 09:05:03 2026' });
});

test('reload-marca-falha (a marca): ausente, lida e ilegível são estados diferentes', () => {
  assert.equal(estadoDaMarca(undefined), 'ausente');
  assert.deepEqual(estadoDaMarca({ em: 10, sessaoNova: false }), { em: 10, sessaoNova: false });
  assert.deepEqual(estadoDaMarca({ em: 10, sessaoNova: true }), { em: 10, sessaoNova: true });
  for (const ruim of [null, 7, 'x', [], {}, { em: '10', sessaoNova: false }, { em: 10 }, { em: 10, sessaoNova: 'sim' }, { em: NaN, sessaoNova: false }, { em: Infinity, sessaoNova: false }, { estado: 'feito', versao: '2.8.1' }]) {
    assert.equal(estadoDaMarca(ruim), 'ilegivel', JSON.stringify(ruim));
  }
  assert.deepEqual(marcaNova(123), { em: 123, sessaoNova: false });
});

const E = (o: Record<string, unknown> = {}) => ({ carregada: '2.8.2', instalada: '2.8.3', processo: P, marca: 'ausente' as const, ...o });

test('reload-nunca-para-tras (o passo): instalada igual, menor ou fora da forma ⇒ nada, com qualquer marca e com ou sem processo', () => {
  for (const marca of ['ausente', 'ilegivel', { em: 1, sessaoNova: false }, { em: 1, sessaoNova: true }] as const) {
    for (const processo of [P, null]) {
      assert.deepEqual(proximoPasso(E({ carregada: '2.8.2', instalada: '2.8.1', marca, processo })), { acao: 'nada' });
      assert.deepEqual(proximoPasso(E({ carregada: '2.8.2', instalada: '2.8.2', marca, processo })), { acao: 'nada' });
      assert.deepEqual(proximoPasso(E({ instalada: 'latest', marca, processo })), { acao: 'nada' });
      assert.deepEqual(proximoPasso(E({ carregada: '2.8', marca, processo })), { acao: 'nada' });
    }
  }
});

test('reload-1-vez-por-versao (o passo): marca ausente ⇒ recarregar; marca gravada e a carregada ainda menor ⇒ 1 aviso de sessão nova; já avisada ⇒ nada', () => {
  assert.deepEqual(proximoPasso(E()), { acao: 'pedir_reload', chave: CHAVE });
  const m = { em: 5, sessaoNova: false };
  assert.deepEqual(proximoPasso(E({ marca: m })), { acao: 'avisar_sessao_nova', chave: CHAVE, marca: m });
  assert.deepEqual(proximoPasso(E({ marca: { em: 5, sessaoNova: true } })), { acao: 'nada' });
});

test('reload-marca-falha (o passo): sem processo ou com a marca ilegível ⇒ avisar sem marca; nunca recarregar', () => {
  assert.deepEqual(proximoPasso(E({ processo: null })), { acao: 'avisar_sem_marca' });
  assert.deepEqual(proximoPasso(E({ processo: { ppid: 0, inicio: P.inicio } })), { acao: 'avisar_sem_marca' });
  assert.deepEqual(proximoPasso(E({ marca: 'ilegivel' })), { acao: 'avisar_sem_marca' });
  assert.deepEqual(proximoPasso(E({ marca: 'ilegivel', processo: null })), { acao: 'avisar_sem_marca' });
});

test('reload-limpa-as-velhas: só chaves recarga: com a marca de mais de 30 dias; exatamente 30 dias fica; outro prefixo, valor sem em e marca de agora ficam', () => {
  const agora = 1_800_000_000_000;
  const entradas: [string, unknown][] = [
    ['recarga:1@Sat Dec 26 10:00:00 2026:2.8.0', { em: agora - 31 * DIA, sessaoNova: true }], // velha: sai
    ['recarga:2@Sat Dec 26 10:00:00 2026:2.8.1', { em: agora - VALIDADE_MARCA_MS - 1, sessaoNova: false }], // 1 ms além: sai
    ['recarga:3@Sat Dec 26 10:00:00 2026:2.8.2', { em: agora - VALIDADE_MARCA_MS, sessaoNova: false }], // exatamente 30 dias: fica
    [CHAVE, { em: agora, sessaoNova: false }], // a de agora (do próprio processo): fica
    ['recarga:4@Sat Dec 26 10:00:00 2026:2.8.2', { em: agora + DIA, sessaoNova: false }], // do futuro: fica
    ['pouso:/repo/.harness/entregas/PBI-7', { em: agora - 90 * DIA }], // outra chave, ainda que velha: não é nossa
    ['recargas:x', { em: agora - 90 * DIA }], // prefixo parecido: fica
    ['recarga:sess-1', { estado: 'feito', versao: '2.8.1' }], // marca de formato antigo, sem em: não se apaga
    ['recarga:sess-2', 'lixo'], ['recarga:sess-3', null], ['recarga:sess-4', { em: 'ontem' }], ['recarga:sess-5', { em: NaN }],
  ];
  assert.deepEqual(marcasVelhas(entradas, agora), ['recarga:1@Sat Dec 26 10:00:00 2026:2.8.0', 'recarga:2@Sat Dec 26 10:00:00 2026:2.8.1']);
  assert.deepEqual(marcasVelhas([], agora), []);
});

test('reload-limpa-as-velhas (o prazo é de 30 dias de verdade): 30 dias em ms por extenso, 1 ms de diferença, e `em` que não é número não conta', () => {
  assert.equal(VALIDADE_MARCA_MS, 2_592_000_000);
  const agora = 1_800_000_000_000;
  const k = (n: string) => `recarga:${n}@Sat Dec 26 10:00:00 2026:2.8.0`;
  assert.deepEqual(marcasVelhas([[k('1'), { em: agora - 2_592_000_000 - 1 }], [k('2'), { em: agora - 2_592_000_000 }], [k('3'), { em: agora - 2_592_000_000 + 1 }]], agora), [k('1')]);
  // `em` texto, lista ou objeto: a conta por coerção não pode apagar a marca
  for (const em of ['1', ['1'], { valueOf: () => 1 }, true, null, undefined, NaN, Infinity, -Infinity]) {
    const r = marcasVelhas([[k('x'), { em }]], agora);
    assert.deepEqual(r, [], String(em));
  }
  assert.deepEqual(marcasVelhas([[k('y'), { em: -1e18 }]], agora), [k('y')], 'número finito muito velho sai');
  for (const valor of [[], 'x', 7, null, undefined, true]) assert.deepEqual(marcasVelhas([[k('z'), valor]], agora), [], String(valor));
  assert.deepEqual(marcasVelhas([[7 as unknown as string, { em: 0 }]], agora), [], 'chave que não é texto');
});

// ---- reload-1-vez-com-modulo-novo: o mod real, instâncias novas do módulo, o mesmo store ----

import { pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MOD_URL = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'mod', 'gabarito.mjs')).href;
let instancias = 0;

/** Um `$` mínimo: sem repositório (sem loop), o store é o mapa recebido, o node da ponte responde o que `ponte()` manda. */
type Falhas = {
  setLanca?: boolean; setNaoGuarda?: boolean; setGuardaOutro?: boolean; getLanca?: boolean; deleteLanca?: boolean; keys?: 'lanca' | 'lixo' | 'ausente';
  reload?: 'lanca' | 'sem-texto' | 'zero' | 'ok'; reloadTexto?: string; agora?: unknown; getLancaNaChave?: string;
  runLanca?: boolean; lento?: boolean;
  setGuardaOutroValido?: 'em' | 'sessaoNova'; // o store devolve uma marca de forma válida, mas diferente da gravada
  loop?: boolean; pousando?: boolean; pendente?: boolean; // com entrega (plano.json), pouso em andamento no store ou pouso-pendente.json na raiz
};
const DIR_LOOP = '/repo/.harness/entregas/PBI-7';
function mundo(store: Map<string, unknown>, ponte: () => unknown, f: Falhas = {}) {
  const e = { reloads: 0, toasts: [] as string[], lidas: 0, log: [] as string[], deletes: [] as string[], gets: 0, efeitos: [] as string[], versoesInit: [] as { stdin: unknown; timeoutMs?: number }[] };
  const lento = async () => { if (f.lento) await new Promise<void>((r) => setImmediate(r)); }; // cada operação do store e cada aviso custa um turno do laço de eventos: o que a chamada não espera fica para depois dela
  const $: any = {
    plugin: { root: '/plugin' },
    session: { root: async () => '/repo', id: async () => 'sess-1', repo: async () => null }, // sem repositório: sem loop, nada em voo
    process: {
      run: async (argv: string[], init: { stdin?: string } = {}) => {
        e.lidas++;
        if (!String(argv[2]).startsWith('/*gabarito:versao*/')) { // a ponte do diário: `dir`, `ler` e `plano`
          const op = JSON.parse(init.stdin ?? '{}').op;
          const r = op === 'dir' ? (f.loop ? { ok: true, identificada: true, dir: DIR_LOOP, raiz: '/repo' } : { ok: true, identificada: false, raiz: '/repo' })
            : op === 'ler' ? { ok: true, eventos: [] } : op === 'plano' ? { ok: true, plano: { tasks: [{ id: 'a' }] } } : { ok: false };
          return { exitCode: 0, stdout: JSON.stringify(r) + '\n' };
        }
        e.versoesInit.push({ stdin: JSON.parse(init.stdin ?? 'null'), timeoutMs: (init as { timeoutMs?: number }).timeoutMs });
        if (f.runLanca) throw new Error('node não iniciou');
        const p = ponte() as { __bruto?: string; __exit?: number } | string | null;
        if (p !== null && typeof p === 'object' && typeof p.__bruto === 'string') return { exitCode: p.__exit ?? 0, stdout: p.__bruto }; // saída crua e código de saída à escolha
        return p === 'falha' ? { exitCode: 1, stdout: '' } : { exitCode: 0, stdout: JSON.stringify(p) + '\n' };
      },
    },
    command: {
      run: async () => {
        e.reloads++; e.log.push('reload');
        if (f.reload === 'lanca') throw new Error('sem reload');
        return { text: f.reloadTexto ?? (f.reload === 'sem-texto' ? 'ok' : f.reload === 'zero' ? 'Reloaded: 0 plugins' : 'Reloaded: 1 plugin · 2 skills') };
      },
    },
    clock: { now: async () => { if ('agora' in f) { if (f.agora === 'lanca') throw new Error('sem relógio'); return f.agora; } return 1_800_000_000_000; } },
    ui: { toast: async (t: string) => { await lento(); e.toasts.push(t); e.log.push('toast'); e.efeitos.push('toast'); }, log: () => {} },
    fs: { exists: async (p: string) => (p.endsWith('/plano.json') ? f.loop === true : p.endsWith('/pouso-pendente.json') ? f.pendente === true : false) },
    store: {
      get: async (k: string) => { e.gets++; if (f.getLanca || (f.getLancaNaChave !== undefined && k === f.getLancaNaChave)) throw new Error('store fora do ar'); return store.get(k); },
      set: async (k: string, v: unknown) => {
        e.log.push(`set:${k}`);
        if (f.setLanca) throw new Error('store fora do ar');
        await lento(); await lento(); // gravar custa mais que avisar: quem não espera a gravação vê o aviso sair antes
        const marca = v as { em: number; sessaoNova: boolean };
        if (f.setGuardaOutro) store.set(k, { estado: 'ocioso' });
        else if (f.setGuardaOutroValido === 'em') store.set(k, { ...marca, em: marca.em + 1 });
        else if (f.setGuardaOutroValido === 'sessaoNova') store.set(k, { ...marca, sessaoNova: !marca.sessaoNova });
        else if (!f.setNaoGuarda) store.set(k, v);
        e.efeitos.push('set');
      },
      delete: async (k: string) => { await lento(); e.deletes.push(k); e.log.push(`delete:${k}`); if (f.deleteLanca) throw new Error('sem delete'); store.delete(k); },
      keys: async () => { if (f.keys === 'lanca') throw new Error('sem keys'); if (f.keys === 'lixo') return 'não é lista' as unknown; return [...store.keys()]; },
    },
  };
  if (f.keys === 'ausente') delete $.store.keys;
  return { $, e };
}

test('reload-1-vez-com-modulo-novo: carregada 2.8.2, instalada 2.8.3 e o estado do módulo zerado entre os turnos, com o mesmo store ⇒ 1 reload em 10 turnos', async () => {
  const store = new Map<string, unknown>();
  let reloads = 0;
  const toasts: string[] = [];
  for (let turno = 0; turno < 10; turno++) {
    const mod = await import(`${MOD_URL}?instancia=${++instancias}`); // o módulo recriado, como o Claude Code o faz a cada reload
    const { $, e } = mundo(store, () => ({ carregada: '2.8.2', instalada: '2.8.3', processo: P }));
    await mod.recarregarPlugin($);
    reloads += e.reloads;
    toasts.push(...e.toasts);
  }
  assert.equal(reloads, 1, 'a marca está no store, não na memória do módulo');
  assert.equal([...store.keys()].filter((k) => k.startsWith('recarga:')).length, 1);
  assert.equal(toasts.filter((t) => /pedi o reload do plugin: instalada/.test(t)).length, 1);
  assert.equal(toasts.filter((t) => /sessão nova/.test(t)).length, 1, 'a carregada seguiu 2.8.2: 1 aviso de sessão nova, também com o módulo recriado');
});

test('reload-pede-sessao-nova (módulo recriado): marca gravada por outra instância do módulo e a carregada ainda menor ⇒ 0 reload e 1 aviso; depois, silêncio', async () => {
  const store = new Map<string, unknown>([[CHAVE, { em: 1_799_999_999_000, sessaoNova: false }]]);
  const toasts: string[] = [];
  let reloads = 0;
  for (let turno = 0; turno < 10; turno++) {
    const mod = await import(`${MOD_URL}?instancia=${++instancias}`);
    const { $, e } = mundo(store, () => ({ carregada: '2.8.2', instalada: '2.8.3', processo: P }));
    await mod.recarregarPlugin($);
    reloads += e.reloads; toasts.push(...e.toasts);
  }
  assert.equal(reloads, 0);
  assert.equal(toasts.length, 1, 'o aviso é 1 só em 10 turnos, mesmo com o módulo novo a cada turno: o "já avisei" está na marca');
  assert.match(toasts[0] as string, /sessão nova/);
  assert.equal((store.get(CHAVE) as { sessaoNova: boolean }).sessaoNova, true, 'gravado na própria marca');
});

// ---- build-cobre-recarga: o build gera e confere dist/recarga.js ----
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { MODULOS } from '../scripts/build.mjs';

const GATES = join(dirname(fileURLToPath(import.meta.url)), '..');

test('build-cobre-recarga: `recarga` está no MODULOS e `build.mjs --check` cai quando dist/recarga.js difere da fonte', () => {
  assert.ok(MODULOS.includes('recarga'), 'recarga está no MODULOS');
  const raiz = mkdtempSync(join(tmpdir(), 'gm36-t3-build-'));
  try {
    cpSync(join(GATES, 'src'), join(raiz, 'src'), { recursive: true });
    cpSync(join(GATES, 'dist'), join(raiz, 'dist'), { recursive: true });
    const check = () => spawnSync(process.execPath, [join(GATES, 'scripts', 'build.mjs'), '--check', '--raiz', raiz], { encoding: 'utf8' });
    assert.equal(check().status, 0, 'dist igual à fonte');
    const dist = join(raiz, 'dist', 'recarga.js');
    const original = readFileSync(dist, 'utf8');
    assert.equal(original, readFileSync(join(GATES, 'dist', 'recarga.js'), 'utf8'));
    writeFileSync(dist, `${original}\n// diferente`);
    const r = check();
    assert.equal(r.status, 1, 'dist diferente da fonte');
    assert.match(`${r.stdout}${r.stderr}`, /recarga/);
    writeFileSync(dist, original);
    rmSync(dist);
    assert.equal(check().status, 1, 'dist ausente');
  } finally { rmSync(raiz, { recursive: true, force: true }); }
});

// ---- reload-fluxo: o `recarregarPlugin` do mod real, ramo a ramo (a suíte do mod roda a mesma regra por dentro do motor; aqui cada ramo custa milissegundos) ----
const VER = { carregada: '2.8.2', instalada: '2.8.3', processo: P };
const AVISO_PEDIDO = 'gabarito: pedi o reload do plugin: instalada 2.8.3, carregada 2.8.2.';
const AVISO_SESSAO_NOVA = 'gabarito: o plugin foi atualizado (2.8.2 → 2.8.3), mas esta sessão segue na 2.8.2. Abra uma sessão nova.';
const AVISO_DIGITE = 'gabarito: o plugin foi atualizado (2.8.2 → 2.8.3) e a sessão não o recarregou sozinha. Digite /reload-plugins.';
const AVISO_SEM_CONFIRMAR = 'gabarito: pedi o reload do plugin (2.8.2 → 2.8.3), mas não consegui confirmar o recarregamento. Se o painel seguir atrás, digite /reload-plugins.';

/** Um módulo novo, `n` turnos (cada um chama `recarregarPlugin`); `ponte` recebe o número do turno. */
async function turnosDoMod(n: number, f: Falhas = {}, ponte: (i: number) => unknown = () => VER, store = new Map<string, unknown>()) {
  const mod = await import(`${MOD_URL}?instancia=${++instancias}`);
  let i = 0;
  const m = mundo(store, () => ponte(i), f);
  for (; i < n; i++) await mod.recarregarPlugin(m.$);
  return { ...m, store, mod };
}

test('reload-fluxo (o caminho certo): 1 reload, o aviso diz só o que foi feito, a marca é gravada e relida antes do reload, e o turno seguinte pede a sessão nova 1 vez', async () => {
  const r = await turnosDoMod(1);
  assert.equal(r.e.reloads, 1);
  assert.deepEqual(r.e.toasts, [AVISO_PEDIDO]);
  assert.deepEqual(r.e.log, [`set:${CHAVE}`, 'reload', 'toast'], 'a marca antes do reload, o aviso depois');
  assert.deepEqual(r.store.get(CHAVE), { em: 1_800_000_000_000, sessaoNova: false });
  const depois = await turnosDoMod(10, {}, () => VER, r.store);
  assert.equal(depois.e.reloads, 0);
  assert.deepEqual(depois.e.toasts, [AVISO_SESSAO_NOVA]);
  assert.deepEqual(depois.store.get(CHAVE), { em: 1_800_000_000_000, sessaoNova: true }, 'a marca guarda o "já avisei" e o `em` de quando o reload foi pedido');
});

test('reload-fluxo (nada a fazer): igual, mais velha e fora da forma não leem o store, não recarregam e não avisam; a ponte muda também não', async () => {
  for (const ponte of [{ ...VER, carregada: '2.8.3' }, { ...VER, instalada: '2.8.1' }, { ...VER, instalada: 'latest' }, { ...VER, carregada: 7 }, { ...VER, instalada: `2.8.3-${'a'.repeat(40)}` }, { ...VER, carregada: '2.8.2 ' }, 'falha', null, { ...VER, instalada: null }]) {
    const r = await turnosDoMod(3, {}, () => ponte);
    assert.equal(r.e.reloads, 0, JSON.stringify(ponte));
    assert.deepEqual(r.e.toasts, [], JSON.stringify(ponte));
    assert.equal(r.e.gets, 0, 'não lê o store');
    assert.equal(r.store.size, 0);
  }
});

test('reload-fluxo (marca que não grava): store que lança, que não guarda ou que guarda outra coisa ⇒ 0 reload e 1 aviso de digitar o /reload-plugins em 5 turnos; a marca que ficou sem releitura sai', async () => {
  for (const f of [{ setLanca: true }, { setNaoGuarda: true }, { setGuardaOutro: true }, { getLancaNaChave: CHAVE }] as Falhas[]) {
    const r = await turnosDoMod(5, f);
    assert.equal(r.e.reloads, 0, JSON.stringify(f));
    assert.deepEqual(r.e.toasts, [AVISO_DIGITE], JSON.stringify(f));
    assert.equal(r.store.has(CHAVE), false, `${JSON.stringify(f)}: nenhuma marca fica`);
  }
  const r = await turnosDoMod(2, { setGuardaOutro: true, deleteLanca: true });
  assert.deepEqual(r.e.toasts, [AVISO_DIGITE], 'o delete que falha também não derruba');
  assert.equal(r.e.deletes.length >= 1, true);
});

test('reload-fluxo (processo ilegível): sem processo legível na ponte ⇒ 0 reload, 1 aviso, store intocado', async () => {
  for (const processo of [null, undefined, { ppid: 0, inicio: P.inicio }, { ppid: 4242, inicio: 'ontem' }, 'x']) {
    const r = await turnosDoMod(5, {}, () => ({ ...VER, processo }));
    assert.equal(r.e.reloads, 0);
    assert.deepEqual(r.e.toasts, [AVISO_DIGITE]);
    assert.equal(r.store.size, 0);
  }
});

test('reload-fluxo (marca ilegível no store): corrompido ≠ ausente ⇒ 0 reload, 1 aviso, o valor segue como estava', async () => {
  const r = await turnosDoMod(4, {}, () => VER, new Map([[CHAVE, 'lixo']]));
  assert.equal(r.e.reloads, 0);
  assert.deepEqual(r.e.toasts, [AVISO_DIGITE]);
  assert.equal(r.store.get(CHAVE), 'lixo');
});

test('reload-fluxo (o reload lança): 1 reload, aviso de digitar o /reload-plugins, marca com sessaoNova true e nenhum aviso de sessão nova depois, nem noutro módulo', async () => {
  const r = await turnosDoMod(6, { reload: 'lanca' });
  assert.equal(r.e.reloads, 1);
  assert.deepEqual(r.e.toasts, [AVISO_DIGITE]);
  assert.deepEqual(r.store.get(CHAVE), { em: 1_800_000_000_000, sessaoNova: true });
  const outroModulo = await turnosDoMod(4, {}, () => VER, r.store);
  assert.deepEqual(outroModulo.e.toasts, [], 'outro módulo, a mesma marca: silêncio');
});

test('reload-fluxo (confirmação): texto sem "Reloaded", "Reloaded: 0" ou a instalada relida diferente ⇒ aviso de não confirmei; texto com N ≥ 1 e a mesma instalada ⇒ aviso do pedido', async () => {
  for (const f of [{ reload: 'sem-texto' }, { reload: 'zero' }] as Falhas[]) {
    const r = await turnosDoMod(1, f);
    assert.deepEqual(r.e.toasts, [AVISO_SEM_CONFIRMAR], JSON.stringify(f));
  }
  for (const relida of [{ ...VER, instalada: '2.8.4' }, 'falha', { ...VER, instalada: null }]) {
    let leituras = 0;
    const mod = await import(`${MOD_URL}?instancia=${++instancias}`);
    const m = mundo(new Map(), () => (leituras++ === 0 ? VER : relida));
    await mod.recarregarPlugin(m.$);
    assert.deepEqual(m.e.toasts, [AVISO_SEM_CONFIRMAR], JSON.stringify(relida));
  }
  const ok = await turnosDoMod(1, { reload: 'ok' });
  assert.deepEqual(ok.e.toasts, [AVISO_PEDIDO]);
});

/** O mesmo módulo, o mesmo pid e a mesma versão por `n` turnos; `depois(i, store)` mexe no mundo depois do turno `i`. */
async function mesmoModulo(n: number, ponte: (i: number) => unknown, depois: (i: number, store: Map<string, unknown>) => void = () => {}, f: Falhas = {}) {
  const mod = await import(`${MOD_URL}?instancia=${++instancias}`);
  const store = new Map<string, unknown>();
  let i = 0;
  const m = mundo(store, () => ponte(i), f);
  for (; i < n; i++) { await mod.recarregarPlugin(m.$); depois(i, store); }
  return { ...m, store, mod };
}
const inicioDe = (i: number) => `Sat Dec 26 10:00:${String(i).padStart(2, '0')} 2026`;

test('reload-fluxo (10 turnos, o mesmo módulo, o mesmo pid, a mesma versão): marca que some sempre, que some 1 vez, início com 10 valores e início que alterna ⇒ 1 reload e 1 aviso de sessão nova', async () => {
  const cenas: [string, (i: number) => unknown, (i: number, s: Map<string, unknown>) => void][] = [
    ['a marca some do store a cada turno', () => VER, (_i, s) => s.clear()],
    ['a marca some 1 vez', () => VER, (i, s) => { if (i === 0) s.clear(); }],
    ['o início do processo tem 10 valores', (i) => ({ ...VER, processo: { ppid: 4242, inicio: inicioDe(i) } }), () => {}],
    ['o início alterna entre 2 valores', (i) => ({ ...VER, processo: { ppid: 4242, inicio: inicioDe(i % 2) } }), () => {}],
    ['o início com 10 valores e a marca some a cada turno', (i) => ({ ...VER, processo: { ppid: 4242, inicio: inicioDe(i) } }), (_i, s) => s.clear()],
  ];
  for (const [nome, ponte, depois] of cenas) {
    const r = await mesmoModulo(10, ponte, depois);
    assert.equal(r.e.reloads, 1, nome);
    assert.deepEqual(r.e.toasts, [AVISO_PEDIDO, AVISO_SESSAO_NOVA], nome);
  }
});

test('reload-fluxo (outro processo com o mesmo pid é módulo novo): o mesmo pid com outro início e o mesmo store, em módulo novo ⇒ outro reload', async () => {
  const a = await mesmoModulo(3, () => VER);
  assert.equal(a.e.reloads, 1);
  const b = await turnosDoMod(3, {}, () => ({ ...VER, processo: { ppid: 4242, inicio: 'Sat Dec 26 10:00:01 2026' } }), a.store);
  assert.equal(b.e.reloads, 1, 'o pid reaproveitado, com outro início, é outro processo');
  const c = await turnosDoMod(3, {}, () => ({ ...VER, processo: { ppid: 4242, inicio: 'Sat Dec 26 10:00:01 2026' } }), a.store);
  assert.equal(c.e.reloads, 0, 'o mesmo início, em módulo novo (o reload recriou o módulo): a marca no store segura');
  assert.deepEqual(c.e.toasts, [], 'a marca de `b` já guarda o aviso de sessão nova');
  // a memória do módulo é por pid: dois pids no mesmo módulo (só num teste) recarregam 1 vez cada
  const doisPids = await mesmoModulo(6, (i) => ({ ...VER, processo: { ppid: i < 3 ? 4242 : 5151, inicio: P.inicio } }));
  assert.equal(doisPids.e.reloads, 2);
  assert.deepEqual(doisPids.e.toasts, [AVISO_PEDIDO, AVISO_SESSAO_NOVA, AVISO_PEDIDO]);
});

test('reload-fluxo (o reload que lança já avisou): o ps que falha ou o store que nega a leitura no turno seguinte não dão 2º aviso', async () => {
  const psFalha = await mesmoModulo(6, (i) => ({ ...VER, processo: i === 0 ? P : null }), () => {}, { reload: 'lanca' });
  assert.equal(psFalha.e.reloads, 1);
  assert.deepEqual(psFalha.e.toasts, [AVISO_DIGITE], 'ps ilegível depois do reload que lançou');
  const mod = await import(`${MOD_URL}?instancia=${++instancias}`);
  const f: Falhas = { reload: 'lanca' };
  const m = mundo(new Map(), () => VER, f);
  await mod.recarregarPlugin(m.$);
  f.getLanca = true;
  for (let i = 0; i < 5; i++) await mod.recarregarPlugin(m.$);
  assert.equal(m.e.reloads, 1);
  assert.deepEqual(m.e.toasts, [AVISO_DIGITE], 'store que nega a leitura depois do reload que lançou');
});

test('reload-fluxo (cada memória do módulo é por versão): ps ilegível, instalada 2.8.3 e depois 2.8.4 ⇒ 0 reload e 1 aviso de digitar por versão; com o ps legível, o reload e a sessão nova também valem por versão', async () => {
  // 2.8.3 por 3 turnos, 2.8.4 por 3 e a instalada VOLTA à 2.8.3 por 3: a 2.8.3 já foi avisada e não se avisa de novo (a memória guarda todas as versões, não só a última)
  const semProcesso = await mesmoModulo(9, (i) => ({ ...VER, instalada: i < 3 || i >= 6 ? '2.8.3' : '2.8.4', processo: null }));
  assert.equal(semProcesso.e.reloads, 0);
  assert.deepEqual(semProcesso.e.toasts, [AVISO_DIGITE, AVISO_DIGITE.replace('2.8.3', '2.8.4')], '1 aviso por versão, com cada versão no texto, também na volta à 2.8.3');
  // ps legível: 2.8.3 pede o reload e a sessão nova; a 2.8.4, no mesmo módulo e no mesmo pid, pede de novo (reload, marca, aviso) e avisa a sessão nova de novo
  const comProcesso = await mesmoModulo(8, (i) => ({ ...VER, instalada: i < 4 ? '2.8.3' : '2.8.4' }));
  assert.equal(comProcesso.e.reloads, 2);
  assert.deepEqual(comProcesso.e.toasts, [
    AVISO_PEDIDO, AVISO_SESSAO_NOVA, AVISO_PEDIDO.replace('2.8.3', '2.8.4'), AVISO_SESSAO_NOVA.replace('2.8.3', '2.8.4'),
  ]);
  // o reload que lança numa versão e a seguinte com o ps ilegível: cada versão com o seu aviso
  const lancaDepoisOutra = await mesmoModulo(6, (i) => ({ ...VER, instalada: i < 3 ? '2.8.3' : '2.8.4', processo: i < 3 ? P : null }), () => {}, { reload: 'lanca' });
  assert.deepEqual(lancaDepoisOutra.e.toasts, [AVISO_DIGITE, AVISO_DIGITE.replace('2.8.3', '2.8.4')]);
});

test('reload-fluxo (cada aviso tem a sua memória): o aviso de digitar (store que não grava) não cala o de sessão nova que vem depois, com o store de volta', async () => {
  const f: Falhas = { setNaoGuarda: true };
  const r = await mesmoModulo(5, () => VER, (i) => { if (i === 1) f.setNaoGuarda = false; }, f);
  assert.equal(r.e.reloads, 1);
  assert.deepEqual(r.e.toasts, [AVISO_DIGITE, AVISO_PEDIDO, AVISO_SESSAO_NOVA]);
});

test('reload-fluxo (a memória do reload pedido é da versão): reload pedido para a 2.8.3 e instalada que passa a 2.8.4 com o ps ilegível ⇒ o aviso de digitar vale para a 2.8.4', async () => {
  const r = await mesmoModulo(4, (i) => (i === 0 ? VER : { ...VER, instalada: '2.8.4', processo: null }));
  assert.equal(r.e.reloads, 1);
  assert.deepEqual(r.e.toasts, [AVISO_PEDIDO, 'gabarito: o plugin foi atualizado (2.8.2 → 2.8.4) e a sessão não o recarregou sozinha. Digite /reload-plugins.']);
});

test('reload-fluxo (a marca se perde): ps que falha depois do reload ⇒ 1 reload e 1 aviso de sessão nova em 10 turnos, nunca o de digitar; outro processo no mesmo store recarrega', async () => {
  const falha = await turnosDoMod(10, {}, (i) => ({ ...VER, processo: i === 0 ? P : null }));
  assert.equal(falha.e.reloads, 1);
  assert.deepEqual(falha.e.toasts, [AVISO_PEDIDO, AVISO_SESSAO_NOVA]);
  const outra = await turnosDoMod(1, {}, () => ({ ...VER, processo: { ppid: 77, inicio: P.inicio } }), falha.store);
  assert.equal(outra.e.reloads, 1);
});

test('reload-fluxo (o aviso de sessão nova grava a marca): o `em` da marca anterior segue', async () => {
  const mod = await import(`${MOD_URL}?instancia=${++instancias}`);
  const store = new Map<string, unknown>();
  const m = mundo(store, () => VER);
  await mod.recarregarPlugin(m.$);
  assert.deepEqual(store.get(CHAVE), { em: 1_800_000_000_000, sessaoNova: false });
  store.set(CHAVE, { em: 123, sessaoNova: false });
  await mod.recarregarPlugin(m.$);
  assert.deepEqual(store.get(CHAVE), { em: 123, sessaoNova: true }, 'o `em` da marca anterior segue');
});

test('reload-fluxo (o aviso de sessão nova com o store que não grava): 1 aviso mesmo assim, em 10 turnos, com a marca como estava', async () => {
  const store = new Map<string, unknown>([[CHAVE, { em: 5, sessaoNova: false }]]);
  const r = await turnosDoMod(10, { setLanca: true }, () => VER, store);
  assert.deepEqual(r.e.toasts, [AVISO_SESSAO_NOVA]);
  assert.deepEqual(store.get(CHAVE), { em: 5, sessaoNova: false });
});

test('reload-fluxo (a hora): relógio que lança, devolve texto solto ou NaN ⇒ a marca leva um `em` finito (Date.now); hora como texto numérico vale', async () => {
  for (const agora of ['lanca', 'texto', Number.NaN, undefined]) {
    const r = await turnosDoMod(1, { agora });
    const marca = r.store.get(CHAVE) as { em: number };
    assert.equal(r.e.reloads, 1, String(agora));
    assert.ok(Number.isFinite(marca.em) && Math.abs(marca.em - Date.now()) < 60_000, `${String(agora)}: em=${marca.em}`);
  }
  const texto = await turnosDoMod(1, { agora: '1800000000001' });
  assert.equal((texto.store.get(CHAVE) as { em: number }).em, 1_800_000_000_001);
});

test('reload-fluxo (a limpeza): ao gravar a marca saem as de mais de 30 dias e só as `recarga:`; a de agora fica; limpeza que falha não derruba o reload', async () => {
  const agora = 1_800_000_000_000;
  const dias = (n: number) => agora - n * DIA;
  const velha = 'recarga:1@Sat Dec 26 10:00:00 2026:2.7.0';
  const base = () => new Map<string, unknown>([
    [velha, { em: dias(31), sessaoNova: true }], ['recarga:2@Sat Dec 26 10:00:00 2026:2.7.1', { em: dias(30), sessaoNova: true }],
    ['recarga:3@Sat Dec 26 10:00:00 2026:2.7.2', { em: dias(1), sessaoNova: false }], ['painel:x', { em: dias(90) }], ['recarga:legado', { estado: 'feito' }],
  ]);
  const r = await turnosDoMod(1, {}, () => VER, base());
  assert.deepEqual(r.e.deletes, [velha]);
  for (const k of ['recarga:2@Sat Dec 26 10:00:00 2026:2.7.1', 'recarga:3@Sat Dec 26 10:00:00 2026:2.7.2', 'painel:x', 'recarga:legado', CHAVE]) assert.equal(r.store.has(k), true, k);
  for (const f of [{ keys: 'lanca' }, { keys: 'lixo' }, { keys: 'ausente' }, { deleteLanca: true }] as Falhas[]) {
    const s = await turnosDoMod(1, f, () => VER, base());
    assert.equal(s.e.reloads, 1, JSON.stringify(f));
    assert.equal(s.store.has(velha), true, `${JSON.stringify(f)}: sem limpar`);
  }
  const lanca = await turnosDoMod(1, { getLancaNaChave: 'recarga:3@Sat Dec 26 10:00:00 2026:2.7.2' }, () => VER, base());
  assert.equal(lanca.e.reloads, 1);
  assert.equal(lanca.store.has(velha), false, 'chave que não se lê não derruba a limpeza das outras');
  const lidas: string[] = [];
  const espiao = base();
  const origGet = espiao.get.bind(espiao);
  espiao.get = (k: string) => { lidas.push(k); return origGet(k); };
  await turnosDoMod(1, {}, () => VER, espiao);
  assert.equal(lidas.includes('painel:x'), false, 'só `recarga:` é lido');
  // a ordem: a marca, a limpeza, o reload, o aviso
  const ordem = await turnosDoMod(1, {}, () => VER, base());
  assert.deepEqual(ordem.e.log, [`set:${CHAVE}`, `delete:${velha}`, 'reload', 'toast']);
});

test('reload-fluxo (a marca que o store devolve de forma válida mas diferente): outro `em` ou outro sessaoNova ⇒ não é a marca gravada: 0 reload, 1 aviso, nenhuma marca fica', async () => {
  for (const f of [{ setGuardaOutroValido: 'em' }, { setGuardaOutroValido: 'sessaoNova' }] as Falhas[]) {
    const r = await turnosDoMod(4, f);
    assert.equal(r.e.reloads, 0, JSON.stringify(f));
    assert.deepEqual(r.e.toasts, [AVISO_DIGITE], JSON.stringify(f));
    assert.equal(r.store.has(CHAVE), false);
  }
});

test('reload-fluxo (a ordem das chamadas): sessão nova = marca e depois aviso; reload que lança = marca, reload, marca com sessaoNova e aviso; avisos de digitar saem depois de tentar a marca', async () => {
  const sessaoNova = await turnosDoMod(1, {}, () => VER, new Map([[CHAVE, { em: 5, sessaoNova: false }]]));
  assert.deepEqual(sessaoNova.e.log, [`set:${CHAVE}`, 'toast']);
  const lanca = await turnosDoMod(1, { reload: 'lanca' });
  assert.deepEqual(lanca.e.log, [`set:${CHAVE}`, 'reload', `set:${CHAVE}`, 'toast']);
  const semMarca = await turnosDoMod(1, { setNaoGuarda: true });
  assert.deepEqual(semMarca.e.log, [`set:${CHAVE}`, `delete:${CHAVE}`, 'toast']);
});

test('reload-fluxo (o aviso sai no mesmo turno): ao fim da chamada o aviso já saiu, em cada ramo que avisa', async () => {
  const semProcesso = await turnosDoMod(1, {}, () => ({ ...VER, processo: null }));
  assert.deepEqual(semProcesso.e.toasts, [AVISO_DIGITE]);
  assert.equal(semProcesso.e.gets, 0, 'sem processo não há chave para ler');
  assert.equal(semProcesso.e.log.includes('set:null'), false);
  const semMarca = await turnosDoMod(1, { setNaoGuarda: true });
  assert.deepEqual(semMarca.e.toasts, [AVISO_DIGITE]);
  const marcaPresente = await turnosDoMod(1, {}, () => VER, new Map([[CHAVE, { em: 5, sessaoNova: false }]]));
  assert.deepEqual(marcaPresente.e.toasts, [AVISO_SESSAO_NOVA]);
  // o reload pedido por este módulo e a marca perdida: o aviso de sessão nova sai na 2ª chamada, sem mexer no store com chave nula
  const perdida = await turnosDoMod(2, {}, (i) => ({ ...VER, processo: i === 0 ? P : null }));
  assert.deepEqual(perdida.e.toasts, [AVISO_PEDIDO, AVISO_SESSAO_NOVA]);
  assert.equal(perdida.e.log.includes('set:null'), false);
  const throwed = await turnosDoMod(1, { reload: 'lanca' });
  assert.deepEqual(throwed.e.toasts, [AVISO_DIGITE]);
  const naoConfirma = await turnosDoMod(1, { reload: 'zero' });
  assert.deepEqual(naoConfirma.e.toasts, [AVISO_SEM_CONFIRMAR]);
});

test('reload-fluxo (a chamada espera o que faz): quando `recarregarPlugin` devolve, a marca, o aviso e o reload já aconteceram, sem nenhum turno a mais', async () => {
  const chamar = async (f: Falhas, ponte: (i: number) => unknown, store = new Map<string, unknown>(), vezes = 1) => {
    const mod = await import(`${MOD_URL}?instancia=${++instancias}`);
    let i = 0;
    const m = mundo(store, () => ponte(i), { ...f, lento: true });
    for (; i < vezes; i++) await mod.recarregarPlugin(m.$);
    return { ...m, store };
  };
  const sessaoNova = await chamar({}, () => VER, new Map([[CHAVE, { em: 5, sessaoNova: false }]]));
  assert.deepEqual(sessaoNova.e.efeitos, ['set', 'toast'], 'a marca primeiro, o aviso depois');
  assert.deepEqual(sessaoNova.e.toasts, [AVISO_SESSAO_NOVA]);
  const pedido = await chamar({}, () => VER);
  assert.deepEqual(pedido.e.toasts, [AVISO_PEDIDO]);
  assert.deepEqual(pedido.e.efeitos, ['set', 'toast']);
  const naoConfirma = await chamar({ reload: 'zero' }, () => VER);
  assert.deepEqual(naoConfirma.e.toasts, [AVISO_SEM_CONFIRMAR]);
  assert.deepEqual(sessaoNova.store.get(CHAVE), { em: 5, sessaoNova: true }, 'a marca já guarda o "já avisei"');
  const semMarca = await chamar({ setNaoGuarda: true }, () => VER);
  assert.deepEqual(semMarca.e.toasts, [AVISO_DIGITE]);
  const semProcesso = await chamar({}, () => ({ ...VER, processo: null }));
  assert.deepEqual(semProcesso.e.toasts, [AVISO_DIGITE]);
  const perdida = await chamar({}, (i) => ({ ...VER, processo: i === 0 ? P : null }), new Map(), 2);
  assert.deepEqual(perdida.e.toasts, [AVISO_PEDIDO, AVISO_SESSAO_NOVA]);
  const marcaSumiu = await mesmoModulo(2, () => VER, (_i, s) => s.clear(), { lento: true });
  assert.deepEqual(marcaSumiu.e.toasts, [AVISO_PEDIDO, AVISO_SESSAO_NOVA], 'o aviso do pedido que se repetiria sai antes de a chamada devolver');
  const lanca = await chamar({ reload: 'lanca' }, () => VER);
  assert.deepEqual(lanca.e.toasts, [AVISO_DIGITE]);
  assert.deepEqual(lanca.e.efeitos, ['set', 'set', 'toast'], 'a marca com sessaoNova grava antes do aviso');
  assert.deepEqual(lanca.store.get(CHAVE), { em: 1_800_000_000_000, sessaoNova: true }, 'a marca já diz que o aviso saiu');
  const velha = 'recarga:1@Sat Dec 26 10:00:00 2026:2.7.0';
  const limpa = await chamar({}, () => VER, new Map([[velha, { em: 1, sessaoNova: true }]]));
  assert.equal(limpa.store.has(velha), false, 'a limpeza terminou antes de a chamada devolver');
});

test('reload-fluxo (a leitura das versões): o script recebe a raiz do plugin e a da sessão, com corte de 3000 ms; saída que não vale ⇒ nada a fazer, sem lançar', async () => {
  const r = await turnosDoMod(1);
  assert.deepEqual(r.e.versoesInit[0], { stdin: { raiz: '/plugin', cwd: '/repo' }, timeoutMs: 3000 });
  for (const ponte of [{ __bruto: JSON.stringify(VER), __exit: 1 }, { __bruto: 'não é json' }, { __bruto: '' }, { __bruto: 'null' }, { __bruto: '[]' }, { __bruto: JSON.stringify({ ...VER, instalada: undefined }) }]) {
    const s = await turnosDoMod(2, {}, () => ponte);
    assert.equal(s.e.reloads, 0, JSON.stringify(ponte));
    assert.deepEqual(s.e.toasts, [], JSON.stringify(ponte));
    assert.equal(s.store.size, 0);
  }
  const lanca = await turnosDoMod(2, { runLanca: true });
  assert.equal(lanca.e.reloads, 0);
  assert.deepEqual(lanca.e.toasts, []);
  const bom = await turnosDoMod(1, {}, () => ({ __bruto: JSON.stringify(VER) + '\n' }));
  assert.equal(bom.e.reloads, 1, 'a saída crua válida, com rc 0, vale');
});

test('reload-fluxo (o texto do reload): "Reloaded: N plugin" com N de 1 a 9, 10 e mais vale; sem número, com 0 ou com zero à esquerda não', async () => {
  for (const n of ['1', '2', '5', '9', '10', '12', '99']) {
    const r = await turnosDoMod(1, { reloadTexto: `Reloaded: ${n} plugins · 2 skills` });
    assert.deepEqual(r.e.toasts, [AVISO_PEDIDO], n);
  }
  for (const texto of ['Reloaded: 0 plugins', 'Reloaded: plugins', 'reloaded: 1 plugin', 'Reloaded:  1 plugin', 'Reloaded: 1plugin']) {
    const r = await turnosDoMod(1, { reloadTexto: texto });
    assert.deepEqual(r.e.toasts, [AVISO_SEM_CONFIRMAR], texto);
  }
});

test('reload-fluxo (entrega em curso): pouso em andamento ou pouso-pendente.json adia o reload e o aviso de digitar; entrega livre recarrega e avisa', async () => {
  for (const processo of [P, null]) {
    for (const f of [{ loop: true, pendente: true }] as Falhas[]) {
      const r = await turnosDoMod(4, f, () => ({ ...VER, processo }));
      assert.equal(r.e.reloads, 0);
      assert.deepEqual(r.e.toasts, [], `pouso pendente, processo ${processo === null ? 'ilegível' : 'lido'}`);
      assert.equal(r.store.size, 0);
    }
    const pousando = await turnosDoMod(4, { loop: true }, () => ({ ...VER, processo }), new Map([[`pouso:${DIR_LOOP}`, { estado: 'pousando', desde: 1 }]]));
    assert.equal(pousando.e.reloads, 0);
    assert.deepEqual(pousando.e.toasts, [], 'pouso em andamento');
    assert.equal(pousando.store.size, 1);
  }
  const livre = await turnosDoMod(1, { loop: true });
  assert.equal(livre.e.reloads, 1);
  assert.deepEqual(livre.e.toasts, [AVISO_PEDIDO]);
  const livreSemProcesso = await turnosDoMod(3, { loop: true }, () => ({ ...VER, processo: null }));
  assert.deepEqual(livreSemProcesso.e.toasts, [AVISO_DIGITE]);
  // a marca de sessão nova não espera a entrega: é só um aviso
  const marcada = await turnosDoMod(2, { loop: true, pendente: true }, () => VER, new Map([[CHAVE, { em: 5, sessaoNova: false }]]));
  assert.deepEqual(marcada.e.toasts, [AVISO_SESSAO_NOVA]);
});
