// GM-21 T3 (REQ-MIG-1, DT4): conferirExecutavel e a régua de suíte do gate. O CLI real está em loop-cli-5.test.mjs.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync, chmodSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { conferirExecutavel, escopo, dentroDoEscopo, problemasDeMutacoes } from '../scripts/plano-executavel.mjs';
import { normalizarSuites } from '../scripts/gate-task.mjs';
import { RECURSO_RE } from '../lib/suites.mjs';
import { validarPlano } from '../dist/plano.js';

const raizNova = () => {
  const r = mkdtempSync(join(tmpdir(), 'plano-exec-'));
  mkdirSync(join(r, 'src'));
  return r;
};
const CFG = { gates: { suites: ['npm test'] } };
const MUT_OK = [{ nome: 'm1', arquivo: 'src/a.txt', de: 'a', para: 'b', teste: 'npm test' }];
const plano = (task) => ({ entrega: 'GM-10', tasks: [{ id: 'T1', deps: [], arquivos: ['src/a.txt'], ...task }] });
const conferir = (raiz, task, extra = {}) => conferirExecutavel({ raiz, plano: plano(task), eventos: [], cfg: CFG, ...extra });
const motivos = (r) => r.problemas.map((p) => `${p.task ?? 'config'}|${p.campo}|${p.motivo}`);

describe('conferirExecutavel (pura sobre o disco)', () => {
  test('exporta normalizarSuites: a régua de suíte do gate, a mesma do conferir', () => {
    assert.equal(typeof normalizarSuites, 'function');
    assert.deepEqual(normalizarSuites(['npm test']).suites.map((s) => s.cmd), ['npm test']);
  });

  test('plano-sem-mutacoes-nem-teste-afetado-passa', () => {
    const r = conferir(raizNova(), {});
    assert.deepEqual(r.problemas, []);
    assert.equal(r.ok, true);
  });

  test('mutacoes-caminho-valido-passa: lista com cwd opcional em texto', () => {
    const raiz = raizNova();
    writeFileSync(join(raiz, 'mut.json'), JSON.stringify([{ ...MUT_OK[0], cwd: 'sub' }]));
    assert.deepEqual(conferir(raiz, { mutacoes: 'mut.json' }).problemas, []);
  });

  test('mutacoes-recusadas: texto livre, inexistente, fora da raiz, JSON inválido, vazia, sem para, cwd não texto, raiz da pasta', () => {
    const raiz = raizNova();
    writeFileSync(join(raiz, 'torto.json'), '{nao');
    writeFileSync(join(raiz, 'vazia.json'), '[]');
    writeFileSync(join(raiz, 'objeto.json'), '{}');
    writeFileSync(join(raiz, 'sem-para.json'), JSON.stringify([{ nome: 'm', arquivo: 'src/a.txt', de: 'a', teste: 't' }]));
    writeFileSync(join(raiz, 'cwd-num.json'), JSON.stringify([{ ...MUT_OK[0], cwd: 3 }]));
    const casos = {
      'mutar a função X e ver o teste cair': 'mutacoes_texto_livre',
      'nao-existe.json': 'mutacoes_inexistente',
      '../fora.json': 'mutacoes_fora_da_raiz',
      '/etc/hosts': 'mutacoes_fora_da_raiz',
      'torto.json': 'mutacoes_json',
      'vazia.json': 'mutacoes_vazia',
      'objeto.json': 'mutacoes_vazia',
      'sem-para.json': 'mutacoes_item',
      'cwd-num.json': 'mutacoes_item',
      src: 'mutacoes_nao_arquivo',
    };
    for (const [valor, rotulo] of Object.entries(casos)) {
      const r = conferir(raiz, { mutacoes: valor });
      assert.equal(r.ok, false, valor);
      assert.equal(r.problemas.length, 1, `${valor}: ${motivos(r)}`);
      assert.equal(r.problemas[0].task, 'T1');
      assert.equal(r.problemas[0].campo, 'mutacoes');
      assert.equal(r.problemas[0].codigo, rotulo, `${valor}: ${r.problemas[0].motivo}`);
    }
  });

  test('mutacoes-ausentes-no-escopo-passam (GM-23 T7): arquivo .json ainda inexistente dentro do escopo (exato, pasta, pasta que não existe) não recusa; fora do escopo, prefixo sem barra, ../ e texto livre seguem recusando', () => {
    const raiz = raizNova();
    mkdirSync(join(raiz, 'test'));
    const rot = (arquivos, mutacoes) => conferir(raiz, { arquivos, mutacoes }).problemas.map((p) => p.codigo);
    assert.deepEqual(rot(['src/a.txt', 'test/mutacoes/T1.json'], 'test/mutacoes/T1.json'), [], 'exato');
    assert.deepEqual(rot(['src/a.txt', 'test'], 'test/mutacoes/T1.json'), [], 'pasta existente');
    assert.deepEqual(rot(['src/a.txt', 'test/mutacoes'], 'test/mutacoes/T1.json'), [], 'pasta que a task cria');
    assert.deepEqual(rot(['src/a.txt', 'test/mutacoes'], './test/../test/mutacoes/T1.json'), [], 'caminho não normalizado');
    assert.deepEqual(rot(['src/a.txt'], 'test/mutacoes/T1.json'), ['mutacoes_inexistente'], 'fora do escopo');
    assert.deepEqual(rot(['src/a.txt', 'test/mutaco'], 'test/mutacoes/T1.json'), ['mutacoes_inexistente'], 'prefixo sem barra');
    assert.deepEqual(rot(['src/a.txt', 'test/mutacoes'], 'test/mutacoes/T1.txt'), ['mutacoes_texto_livre'], 'só .json nasce com a task');
    // GM-32 T12: `..` em arquivos agora é recusa do validarPlano (teste arquivo-fora-da-raiz-recusa-no-plano); a mutação fora da raiz segue recusada sozinha
    assert.deepEqual(rot(['src/a.txt'], '../fora.json'), ['mutacoes_fora_da_raiz'], 'fora da raiz nunca');
    // Existente no escopo: o conteúdo continua conferido.
    writeFileSync(join(raiz, 'test', 'm.json'), '[]');
    assert.deepEqual(rot(['src/a.txt', 'test/m.json'], 'test/m.json'), ['mutacoes_vazia']);
  });

  test('mutacoes-nao-texto: número, lista, vazio', () => {
    for (const v of [3, ['a.json'], '']) {
      const r = conferir(raizNova(), { mutacoes: v });
      assert.deepEqual(r.problemas.map((p) => p.codigo), ['mutacoes_tipo'], JSON.stringify(v));
    }
  });

  test('mutacoes-item-arquivo-fora-do-escopo: o motivo cita o item e o arquivo', () => {
    const raiz = raizNova();
    writeFileSync(join(raiz, 'mut.json'), JSON.stringify([MUT_OK[0], { ...MUT_OK[0], nome: 'm2', arquivo: 'src/outro.txt' }]));
    const r = conferir(raiz, { mutacoes: 'mut.json' });
    assert.equal(r.problemas.length, 1);
    assert.equal(r.problemas[0].codigo, 'mutacoes_escopo');
    assert.match(r.problemas[0].motivo, /m2.*src\/outro\.txt/);
  });

  test('mutacoes-item-cada-campo-texto: nome, arquivo, de e teste ausentes ou não texto, cada um um problema', () => {
    const raiz = raizNova();
    for (const campo of ['nome', 'arquivo', 'de', 'teste', 'para']) {
      writeFileSync(join(raiz, 'm.json'), JSON.stringify([{ ...MUT_OK[0], [campo]: 7 }]));
      const r = conferir(raiz, { mutacoes: 'm.json' });
      assert.ok(r.problemas.some((p) => p.codigo === 'mutacoes_item' && p.motivo.includes(campo)), `${campo}: ${motivos(r)}`);
    }
  });

  test('teste-afetado-caminho-sem-exec-recusa: arquivo existente sem bit de execução, com a sugestão fixa', () => {
    const raiz = raizNova();
    mkdirSync(join(raiz, 'tests'));
    writeFileSync(join(raiz, 'tests/a.test.ts'), 'x');
    const r = conferir(raiz, { teste_afetado: 'tests/a.test.ts' });
    assert.deepEqual(r.problemas.map((p) => [p.task, p.campo, p.codigo]), [['T1', 'teste_afetado', 'teste_afetado_caminho']]);
    assert.ok(r.problemas[0].motivo.includes('use o comando, ex.: "npx vitest run tests/a.test.ts"'), r.problemas[0].motivo);
  });

  test('teste-afetado-comando-ou-executavel-passa: comando de shell, caminho inexistente e arquivo com bit de execução', () => {
    const raiz = raizNova();
    writeFileSync(join(raiz, 'roda.sh'), '#!/bin/sh\n');
    chmodSync(join(raiz, 'roda.sh'), 0o755);
    for (const v of ['npx vitest run tests/a.test.ts', 'tests/nao-existe.test.ts', 'roda.sh']) {
      assert.deepEqual(conferir(raiz, { teste_afetado: v }).problemas, [], v);
    }
  });

  test('teste-afetado-nao-texto-ou-vazio: recusa', () => {
    for (const v of [5, '', '   ', ['npm test']]) {
      assert.deepEqual(conferir(raizNova(), { teste_afetado: v }).problemas.map((p) => p.codigo), ['teste_afetado_tipo'], JSON.stringify(v));
    }
  });

  test('suites-em-texto-aceitas: texto e objeto com cmd passam; é a régua do gate (normalizarSuites)', () => {
    const raiz = raizNova();
    for (const suites of [['npm test'], [{ nome: 'unit', cmd: 'npm test', cwd: 'x', serial: true }], ['a', { cmd: 'b' }]]) {
      assert.deepEqual(conferirExecutavel({ raiz, plano: plano({}), eventos: [], cfg: { gates: { suites } } }).problemas, [], JSON.stringify(suites));
    }
  });

  test('suites-recusadas-pela-regua-do-gate: ausente, vazia, sem cmd, objeto sem cmd (MINOR-2 da T2), não lista, config nula', () => {
    const raiz = raizNova();
    const casos = [[undefined, 'gates_suites_ausente'], [[], 'gates_suites_vazia'], [[{ nome: 'x' }], 'gates_suites_item'],
      [[{ nome: 'u', cmd: '  ' }], 'gates_suites_item'], [['ok', { nome: 'y' }], 'gates_suites_item'], ['npm test', 'gates_suites_item']];
    for (const [suites, codigo] of casos) {
      const r = conferirExecutavel({ raiz, plano: plano({}), eventos: [], cfg: suites === undefined ? { gates: {} } : { gates: { suites } } });
      assert.ok(r.problemas.length >= 1 && r.problemas.every((p) => p.task === null && p.campo === 'gates.suites'), `${JSON.stringify(suites)}: ${motivos(r)}`);
      assert.equal(r.problemas[0].codigo, codigo, JSON.stringify(suites));
    }
    const nula = conferirExecutavel({ raiz, plano: plano({}), eventos: [], cfg: null });
    assert.equal(nula.problemas[0].codigo, 'gates_suites_ausente');
  });

  test('config-vale-para-toda-task: cada task conferida lista o problema da config', () => {
    const raiz = raizNova();
    const p = { entrega: 'GM-10', tasks: [{ id: 'T1', deps: [], arquivos: ['a'] }, { id: 'T2', deps: [], arquivos: ['b'] }] };
    const r = conferirExecutavel({ raiz, plano: p, eventos: [], cfg: {} });
    assert.deepEqual(Object.keys(r.porTask).sort(), ['T1', 'T2']);
    for (const t of ['T1', 'T2']) assert.equal(r.porTask[t].some((x) => x.campo === 'gates.suites'), true);
  });

  test('escopo-por-emenda-e-diretorio (puro): diretório casa por prefixo; arquivo exato não casa irmão com mesmo prefixo', () => {
    const raiz = raizNova();
    const p = plano({ arquivos: ['src', 'doc/x.md'], mutacoes: 'm.json' });
    writeFileSync(join(raiz, 'm.json'), JSON.stringify([{ ...MUT_OK[0], arquivo: 'src/fundo/a.txt' }, { ...MUT_OK[0], nome: 'm2', arquivo: 'doc/x.md' }]));
    assert.deepEqual(conferirExecutavel({ raiz, plano: p, eventos: [], cfg: CFG }).problemas, []);
    writeFileSync(join(raiz, 'm.json'), JSON.stringify([{ ...MUT_OK[0], arquivo: 'doc/x.mdx' }]));
    assert.equal(conferirExecutavel({ raiz, plano: p, eventos: [], cfg: CFG }).problemas[0].codigo, 'mutacoes_escopo');
    assert.deepEqual(escopo(raiz, ['src', 'doc/x.md', 'novo']), ['src/', 'doc/x.md', 'novo']);
  });

  test('entrada-inexistente-casa-por-prefixo (r1 MAJOR-2): pasta que a task ainda vai criar casa por prefixo; arquivo exato e irmão com mesmo prefixo não', () => {
    const raiz = raizNova();
    const p = plano({ arquivos: ['src/novo', 'doc/y.md'], mutacoes: 'm.json' });
    writeFileSync(join(raiz, 'm.json'), JSON.stringify([{ ...MUT_OK[0], arquivo: 'src/novo/a.js' }, { ...MUT_OK[0], nome: 'm2', arquivo: 'src/novo' }, { ...MUT_OK[0], nome: 'm3', arquivo: 'doc/y.md' }]));
    assert.deepEqual(conferirExecutavel({ raiz, plano: p, eventos: [], cfg: CFG }).problemas, []);
    for (const a of ['src/novoX.js', 'doc/y.md/z']) {
      writeFileSync(join(raiz, 'm.json'), JSON.stringify([{ ...MUT_OK[0], arquivo: a }]));
      const r = conferirExecutavel({ raiz, plano: p, eventos: [], cfg: CFG });
      assert.equal(r.problemas[0]?.codigo === 'mutacoes_escopo', a === 'src/novoX.js', a);
    }
  });

  test('conferir-ignora-integrada-e-fora: só as tasks não integradas nem fora são conferidas', () => {
    const raiz = raizNova();
    // GM-32 T12: arquivos distintos, o validarPlano recusa colisão sem dependência
    const p = { entrega: 'GM-10', tasks: ['T1', 'T2', 'T3', 'T4'].map((id) => ({ id, deps: [], arquivos: [`src/${id}.txt`], mutacoes: 'texto livre' })) };
    const ev = (seq, tipo, dados) => ({ seq, ts: new Date(Date.UTC(2026, 1, 1, 0, 0, seq)).toISOString(), autor: 't', sessao: 'loop', agente: 'orquestrador', tipo, dados });
    const sha = 'a'.repeat(40);
    const eventos = [
      ev(1, 'task.iniciada', { task: 'T1', papel: 'implementador' }), ev(2, 'task.concluida', { task: 'T1', sha }),
      ev(3, 'review.veredito', { task: 'T1', veredito: 'APROVADO', rodada: 1, blocker: 0, major: 0 }), ev(4, 'task.integrada', { task: 'T1', sha }),
      ev(5, 'task.fora', { task: 'T2', como: 'cortada', motivo: 'x', origem: 'dono' }), ev(6, 'task.fora', { task: 'T3', como: 'adiada', motivo: 'x', origem: 'dono' }),
    ];
    const r = conferirExecutavel({ raiz, plano: p, eventos, cfg: CFG });
    assert.deepEqual(Object.keys(r.porTask), ['T4']);
    assert.deepEqual([...new Set(r.problemas.map((x) => x.task))], ['T4']);
  });

  test('mutacoes-symlink-para-fora-recusa: o caminho relativo que resolve para fora da raiz pelo symlink', () => {
    const raiz = raizNova();
    const fora = mkdtempSync(join(tmpdir(), 'plano-exec-fora-'));
    writeFileSync(join(fora, 'm.json'), JSON.stringify(MUT_OK));
    symlinkSync(join(fora, 'm.json'), join(raiz, 'link.json'));
    assert.equal(conferir(raiz, { mutacoes: 'link.json' }).problemas[0].codigo, 'mutacoes_fora_da_raiz');
  });
});

// GM-23 T9 (REQ-PLN-1, M16): o escopo compara texto; `[slug]` é um nome de pasta, não classe de caracteres.
test('escopo-colchete-literal: [slug] casa só o próprio nome', () => {
  const esc = escopo('/nao/existe', ['app/s/[slug]', 'app/t/[id]/page.tsx']);
  assert.equal(dentroDoEscopo(esc, 'app/s/[slug]/page.tsx'), true);
  assert.equal(dentroDoEscopo(esc, 'app/t/[id]/page.tsx'), true);
  assert.equal(dentroDoEscopo(esc, 'app/s/s/page.tsx'), false, 'a classe [slug] não casa a letra s');
  assert.equal(dentroDoEscopo(esc, 'app/t/i/page.tsx'), false);
});

// GM-32 T12 (REQ-GAT-1 #84, REQ-MIU-1): o plano passa pelo validarPlano e a mutação de banco exige restauro antes do abrir.
describe('conferirExecutavel: título, recursos e restauro (GM-32 T12)', () => {
  const planoDe = (...tasks) => ({ entrega: 'GM-10', tasks });
  const BANCO = { nome: 'b1', arquivo: 'src/a.db', de: 'x', para: 'y', teste: 'npm test' };
  const comMut = (raiz, lista, cfg, extra = {}) => {
    writeFileSync(join(raiz, 'mut.json'), JSON.stringify(lista));
    return conferirExecutavel({ raiz, plano: planoDe({ id: 'T1', deps: [], arquivos: ['src/a.txt', 'src/a.db', 'mut.json'], mutacoes: 'mut.json', ...extra }), eventos: [], cfg });
  };
  const cfg = (gates) => ({ gates: { suites: ['npm test'], ...gates } });
  const REST = { arquivo: 'src/*.db', recurso: 'banco', comando: 'cp bak src/a.db' };

  test('titulo-41-colunas-recusa: a recusa do validarPlano vira problema da task, com a mensagem dele; 40 passa', () => {
    const raiz = raizNova();
    const r = conferir(raiz, { titulo: 'x'.repeat(41) });
    assert.equal(r.ok, false);
    assert.equal(r.problemas.length, 1);
    assert.equal(r.problemas[0].task, 'T1');
    assert.equal(r.problemas[0].codigo, 'plano_invalido');
    assert.match(r.problemas[0].motivo, /titulo.*41 colunas, máximo 40/);
    assert.equal(r.porTask.T1.length, 1);
    assert.equal(conferir(raiz, { titulo: 'x'.repeat(40) }).ok, true);
    assert.equal(conferir(raiz, { titulo: '漢'.repeat(21) }).ok, false, 'coluna, não caractere');
  });

  test('titulo-41-colunas-so-da-task-conferida: task fora da conferência (tasks) ou integrada não trava as outras', () => {
    const raiz = raizNova();
    const dois = planoDe({ id: 'T1', deps: [], arquivos: ['src/a.txt'], titulo: 'x'.repeat(41) }, { id: 'T2', deps: [], arquivos: ['src/b.txt'] });
    const so2 = conferirExecutavel({ raiz, plano: dois, eventos: [], cfg: CFG, tasks: ['T2'] });
    assert.equal(so2.ok, true, motivos(so2).join(';'));
    const ambas = conferirExecutavel({ raiz, plano: dois, eventos: [], cfg: CFG });
    assert.equal(ambas.ok, false);
    assert.deepEqual(Object.keys(ambas.porTask).sort(), ['T1', 'T2']);
    assert.equal(ambas.porTask.T1.length, 1);
    assert.deepEqual(ambas.porTask.T2, [], 'o erro é da T1: a T2 segue despachável');
  });

  test('plano-invalido-sem-task-vai-para-todas: ciclo ou id repetido não tem dona e vale para cada task conferida', () => {
    const raiz = raizNova();
    const ciclo = planoDe({ id: 'T1', deps: ['T2'], arquivos: ['src/a.txt'] }, { id: 'T2', deps: ['T1'], arquivos: ['src/b.txt'] });
    const r = conferirExecutavel({ raiz, plano: ciclo, eventos: [], cfg: CFG });
    assert.equal(r.ok, false);
    assert.equal(r.problemas.length, 1);
    assert.equal(r.problemas[0].task, null);
    assert.match(r.problemas[0].motivo, /ciclo/);
    assert.equal(r.porTask.T1.length, 1);
    assert.equal(r.porTask.T2.length, 1);
  });

  test('arquivo-fora-da-raiz-recusa-no-plano: `..` em arquivos e colisão sem dependência são recusa do validarPlano, da task citada', () => {
    const raiz = raizNova();
    const r = conferir(raiz, { arquivos: ['src/a.txt', '..'] });
    assert.deepEqual(r.problemas.map((p) => [p.task, p.codigo]), [['T1', 'plano_invalido']]);
    assert.match(r.problemas[0].motivo, /caminho inválido/);
  });

  test('recursos-forma-igual-ao-gate: o validarPlano aceita e recusa o mesmo que RECURSO_RE do gate (a regra existe nos 2 lugares)', () => {
    for (const nome of ['banco', 'fila:1', 'a.b_c-d', 'A', '0x', 'x'.repeat(64), 'x'.repeat(65), '', ' a', 'a b', 'a..b', '.a', '-a', '_a', 'a/b', '../x', 'ç']) {
      const ok = validarPlano({ entrega: 'GM-10', tasks: [{ id: 'T1', deps: [], arquivos: ['a'], recursos: [nome] }] }).ok;
      assert.equal(ok, RECURSO_RE.test(nome), JSON.stringify(nome));
    }
  });

  test('recursos-preservados-no-conferir: plano com recursos válidos passa; torto recusa pela task; plano antigo segue igual', () => {
    const raiz = raizNova();
    assert.equal(conferir(raiz, { recursos: ['banco'] }).ok, true);
    assert.equal(conferir(raiz, {}).ok, true);
    const r = conferir(raiz, { recursos: ['a b'] });
    assert.equal(r.ok, false);
    assert.match(r.problemas[0].motivo, /recursos/);
  });

  test('mutacao-de-banco-sem-restauro-recusa: arquivo de gates.banco sem restauro nenhum', () => {
    const raiz = raizNova();
    const r = comMut(raiz, [BANCO], cfg({ banco: ['src/*.db'] }));
    assert.equal(r.ok, false);
    assert.equal(r.problemas.length, 1);
    assert.equal(r.problemas[0].codigo, 'mutacao_sem_restauro');
    assert.equal(r.problemas[0].task, 'T1');
    assert.equal(r.problemas[0].campo, 'mutacoes');
    assert.match(r.problemas[0].motivo, /b1.*src\/a\.db.*restauro/);
  });

  test('banco-com-restauro-passa: entrada de gates.restaurar que casa, ou restaurar+recurso na própria mutação', () => {
    const raiz = raizNova();
    assert.deepEqual(comMut(raiz, [BANCO], cfg({ banco: ['src/*.db'], restaurar: [REST] })).problemas, []);
    assert.deepEqual(comMut(raiz, [{ ...BANCO, recurso: 'banco', restaurar: 'cp bak src/a.db' }], cfg({ banco: ['src/*.db'] })).problemas, []);
  });

  test('banco-so-restaurar-sem-recurso-recusa: restaurar sem nome de recurso não vale como restauro', () => {
    const r = comMut(raizNova(), [{ ...BANCO, restaurar: 'cp bak src/a.db' }], cfg({ banco: ['src/*.db'] }));
    assert.equal(r.problemas.length, 1);
    assert.equal(r.problemas[0].codigo, 'mutacao_sem_restauro');
    assert.match(r.problemas[0].motivo, /recurso/);
  });

  test('banco-recurso-sem-comando-recusa: recurso nomeado e nenhum comando (nem na mutação nem na config)', () => {
    const r = comMut(raizNova(), [{ ...BANCO, recurso: 'banco' }], cfg({ banco: ['src/*.db'] }));
    assert.equal(r.problemas.length, 1);
    assert.equal(r.problemas[0].codigo, 'mutacao_sem_restauro');
    assert.match(r.problemas[0].motivo, /comando/);
  });

  test('arquivo-fora-de-banco-passa: sem gates.banco e sem entrada que case, a mutação segue sem restauro (plano antigo igual)', () => {
    const raiz = raizNova();
    assert.deepEqual(comMut(raiz, [BANCO], cfg({})).problemas, []);
    assert.deepEqual(comMut(raiz, [BANCO], cfg({ banco: ['outro/*.db'] })).problemas, []);
    assert.deepEqual(comMut(raiz, [BANCO], cfg({ restaurar: [{ ...REST, arquivo: 'outro/*.db' }] })).problemas, []);
  });

  test('restaurar-que-casa-sem-comando-recusa: entrada de gates.restaurar sem comando, no arquivo da mutação, recusa a mutação e a config', () => {
    const torta = { arquivo: 'src/*.db', recurso: 'banco' };
    const r = comMut(raizNova(), [BANCO], cfg({ restaurar: [torta] }));
    assert.equal(r.ok, false);
    const codigos = r.problemas.map((p) => p.codigo).sort();
    assert.deepEqual(codigos, ['gates_restaurar_torto', 'mutacao_sem_restauro']);
  });

  test('gates-restaurar-torto-recusa: config torta é 1 problema da config, mesmo com 2 tasks, e entra em porTask de cada uma', () => {
    const raiz = raizNova();
    const dois = planoDe({ id: 'T1', deps: [], arquivos: ['src/a.txt'] }, { id: 'T2', deps: [], arquivos: ['src/b.txt'] });
    for (const restaurar of ['texto', [3], [{ arquivo: '/abs', recurso: 'banco', comando: 'x' }], [{ arquivo: 'a', recurso: 'banco', comando: 'x', conferir: 'c' }, { arquivo: 'b', recurso: 'banco', comando: 'x', conferir: 'd' }]]) {
      const r = conferirExecutavel({ raiz, plano: dois, eventos: [], cfg: cfg({ restaurar }) });
      assert.equal(r.ok, false, JSON.stringify(restaurar));
      assert.equal(r.problemas.length, 1, JSON.stringify(restaurar));
      assert.equal(r.problemas[0].task, null);
      assert.equal(r.problemas[0].codigo, 'gates_restaurar_torto');
      assert.equal(r.problemas[0].campo, 'gates.restaurar');
      assert.equal(r.porTask.T1.length, 1);
      assert.equal(r.porTask.T2.length, 1);
    }
  });

  test('gates-banco-torto-recusa: não lista, item vazio, absoluto ou com .., 1 problema da config', () => {
    for (const banco of ['x', [3], [''], ['/abs/x.db'], ['../x.db']]) {
      const r = conferir(raizNova(), {}, { cfg: cfg({ banco }) });
      assert.equal(r.problemas.length, 1, JSON.stringify(banco));
      assert.equal(r.problemas[0].codigo, 'gates_banco_torto');
      assert.equal(r.problemas[0].campo, 'gates.banco');
    }
    assert.equal(conferir(raizNova(), {}, { cfg: cfg({ banco: [] }) }).ok, true, 'lista vazia é declaração válida');
  });

  test('banco-padrao-casa-como-o-gate: * não passa de /, ** passa; arquivo exato casa', () => {
    const raiz = raizNova();
    const unico = (banco, arquivo) => comMut(raiz, [{ ...BANCO, arquivo }], cfg({ banco }), { arquivos: ['src/a.txt', arquivo, 'mut.json'] }).problemas.map((p) => p.codigo);
    assert.deepEqual(unico(['src/*.db'], 'src/a.db'), ['mutacao_sem_restauro']);
    assert.deepEqual(unico(['src/*.db'], 'src/sub/a.db'), [], '* não passa de /');
    assert.deepEqual(unico(['src/**/*.db'], 'src/sub/a.db'), ['mutacao_sem_restauro']);
    assert.deepEqual(unico(['src/a.db'], 'src/a.db'), ['mutacao_sem_restauro']);
  });

  test('banco-arquivo-com-ponto-barra: ./src/a.db da mutação casa o padrão pelo caminho normalizado', () => {
    const raiz = raizNova();
    const r = comMut(raiz, [{ ...BANCO, arquivo: './src/a.db' }], cfg({ banco: ['src/*.db'] }));
    assert.deepEqual(r.problemas.map((p) => p.codigo), ['mutacao_sem_restauro']);
  });

  test('banco-so-o-item-que-casa: dois itens, só o de banco recusa, e o motivo cita o nome dele', () => {
    const r = comMut(raizNova(), [MUT_OK[0], BANCO], cfg({ banco: ['src/*.db'] }));
    assert.equal(r.problemas.length, 1);
    assert.match(r.problemas[0].motivo, /b1/);
    assert.doesNotMatch(r.problemas[0].motivo, /m1/);
  });

  test('problemasDeMutacoes-exportada-aceita-a-lista-ja-lida: o JSON que nasce com a task (inexistente no disco) é conferido pela lista', () => {
    const raiz = raizNova();
    const t = { id: 'T1', mutacoes: 'nasce/agora.json' };
    const dentro = () => true;
    assert.equal(typeof problemasDeMutacoes, 'function');
    assert.deepEqual(problemasDeMutacoes(raiz, t, dentro, { cfg: cfg({ banco: ['src/*.db'], restaurar: [REST] }), lista: [BANCO] }), []);
    const r = problemasDeMutacoes(raiz, t, dentro, { cfg: cfg({ banco: ['src/*.db'] }), lista: [BANCO] });
    assert.deepEqual(r.map((p) => p.codigo), ['mutacao_sem_restauro']);
    assert.equal(r[0].task, 'T1');
    assert.deepEqual(problemasDeMutacoes(raiz, t, dentro, { cfg: cfg({}), lista: [] }).map((p) => p.codigo), ['mutacoes_vazia']);
    assert.deepEqual(problemasDeMutacoes(raiz, t, dentro, { cfg: cfg({}), lista: {} }).map((p) => p.codigo), ['mutacoes_vazia']);
    const fora = problemasDeMutacoes(raiz, t, (a) => a !== 'src/a.db', { cfg: cfg({}), lista: [BANCO] });
    assert.deepEqual(fora.map((p) => p.codigo), ['mutacoes_escopo']);
    // sem a lista, lê do caminho como sempre
    assert.deepEqual(problemasDeMutacoes(raiz, t, () => false).map((p) => p.codigo), ['mutacoes_inexistente']);
  });

  test('problemasDeMutacoes-com-lista-devolve-config-torta: gates.banco e gates.restaurar tortos não calam (T14/T15 só chamam esta função)', () => {
    const raiz = raizNova();
    const t = { id: 'T1', mutacoes: 'nasce/agora.json' };
    const b = problemasDeMutacoes(raiz, t, () => true, { cfg: cfg({ banco: 'x' }), lista: [BANCO] });
    assert.ok(b.some((p) => p.codigo === 'gates_banco_torto' && p.task === null && p.campo === 'gates.banco'), JSON.stringify(b));
    const r = problemasDeMutacoes(raiz, t, () => true, { cfg: cfg({ restaurar: 'x' }), lista: [BANCO] });
    assert.ok(r.some((p) => p.codigo === 'gates_restaurar_torto'), JSON.stringify(r));
    assert.deepEqual(problemasDeMutacoes(raiz, t, () => true, { cfg: cfg({ banco: [] }), lista: [BANCO] }), []);
  });

  test('problemasDeMutacoes-sem-cfg-nao-lanca: sem config nenhuma regra de banco vale', () => {
    assert.deepEqual(problemasDeMutacoes(raizNova(), { id: 'T1', mutacoes: 'x.json' }, () => true, { lista: [BANCO] }), []);
  });
});
