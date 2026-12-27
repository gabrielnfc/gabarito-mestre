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

// ---- reload-1-vez-com-modulo-novo: o mod real, instâncias novas do módulo, o mesmo store ----

import { pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MOD_URL = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'mod', 'gabarito.mjs')).href;
let instancias = 0;

/** Um `$` mínimo: sem repositório (sem loop), o store é o mapa recebido, o node da ponte responde o que `ponte()` manda. */
function mundo(store: Map<string, unknown>, ponte: () => unknown) {
  const e = { reloads: 0, toasts: [] as string[], lidas: 0 };
  const $: any = {
    plugin: { root: '/plugin' },
    session: { root: async () => '/repo', id: async () => 'sess-1', repo: async () => null }, // sem repositório: sem loop, nada em voo
    process: { run: async () => { e.lidas++; return { exitCode: 0, stdout: JSON.stringify(ponte()) + '\n' }; } },
    command: { run: async () => { e.reloads++; return { text: 'Reloaded: 1 plugin · 2 skills' }; } },
    clock: { now: async () => 1_800_000_000_000 },
    ui: { toast: async (t: string) => { e.toasts.push(t); }, log: () => {} },
    fs: { exists: async () => false },
    store: {
      get: async (k: string) => store.get(k),
      set: async (k: string, v: unknown) => { store.set(k, v); },
      delete: async (k: string) => { store.delete(k); },
      keys: async () => [...store.keys()],
    },
  };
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
