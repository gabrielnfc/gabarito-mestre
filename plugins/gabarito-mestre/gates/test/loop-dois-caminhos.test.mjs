// GM-37 T5 (REQ-PAR-1, a metade do CLI da #108): todo leitor do CLI acha a worktree da task no caminho novo `.harness/worktrees/<entrega>/<task>` e no antigo `.harness/worktrees/<task>`.
// O `abrir` ainda cria no antigo: aqui a worktree nova é posta à mão (`git worktree add` no caminho `<entrega>/<task>`, com a branch `wt/<entrega>-<task>`). Tudo pelo `loop.mjs` real (processo filho),
// menos as cenas que dependem do módulo guardar a lista do git por processo (em processo, com `main`) e os leitores exportados.
// MUTAÇÕES PRESCRITAS: `test/mutacoes/gm37-t5.json` (T5a a T5f do plano, mais uma por cláusula).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync, lstatSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { achadosDoCiclo, hashDaLiberacao, liberarTeto, main, progressoDaTask } from '../scripts/loop.mjs';
import { esquecerWorktrees } from '../lib/base-entrega.mjs';
import { SCRIPT, ambiente, comOrigin, g, planoDe } from './_loop-cli-helpers.mjs';

const PLANO = planoDe([
  { id: 'T1', deps: [], arquivos: ['src/t1.txt', 'src/t1-mut.json', 'node_modules'], mutacoes: 'src/t1-mut.json' },
  { id: 'T2', deps: [], arquivos: ['src/t2.txt', 'src/t2-mut.json'], mutacoes: 'src/t2-mut.json' },
  { id: 'T3', deps: [], arquivos: ['src/t3.txt'], mutacoes: '.harness/mut-T3.json' },
]);
/** O mesmo plano sem `mutacoes`: o `iniciar revisor` não exige o arquivo. */
const PLANO_LIVRE = planoDe(PLANO.tasks.map(({ mutacoes, ...t }) => t));
const GITIGNORE = '.harness/entregas/\n.harness/worktrees/\nnode_modules\n';

/** Repositório da entrega GM-10 com o plano de 2 tasks (sem `mutacoes`; `amb2(PLANO)` as traz). */
function amb2(plano = PLANO_LIVRE) {
  const amb = ambiente({ plano });
  writeFileSync(join(amb.dir, '.gitignore'), GITIGNORE);
  g(amb.dir, 'add', '.gitignore');
  g(amb.dir, 'commit', '-q', '-m', 'chore: ignorados');
  return amb;
}
const novo = (amb, t, entrega = 'GM-10') => join(amb.dir, '.harness', 'worktrees', entrega, t);
const antigo = (amb, t) => join(amb.dir, '.harness', 'worktrees', t);
const ok = (r, rotulo = '') => { assert.equal(r.rc, 0, `${rotulo} ${r.out}${r.err}`); return r; };

/** `abrir` (que ainda cria no antigo) e a worktree vai para o caminho novo, com o git: a mesma worktree, a mesma branch `wt/GM-10-<t>`, registrada no caminho novo. */
function abrirNaNova(amb, t) {
  ok(amb.cli(['abrir', t]), `abrir ${t}`);
  mkdirSync(dirname(novo(amb, t)), { recursive: true });
  g(amb.dir, 'worktree', 'move', antigo(amb, t), novo(amb, t));
  assert.equal(existsSync(antigo(amb, t)), false, 'o caminho antigo ficou vazio');
  return novo(amb, t);
}
function commitEm(wt, arquivo, conteudo = 'x\n') {
  mkdirSync(dirname(join(wt, arquivo)), { recursive: true });
  writeFileSync(join(wt, arquivo), conteudo);
  g(wt, 'add', arquivo);
  g(wt, 'commit', '-q', '-m', 'feat(GM-10): trabalho');
}
/** abrir na nova → iniciar → commit → concluir (a task fica em `concluida`). */
function concluidaNaNova(amb, t = 'T1', extras = []) {
  const wt = abrirNaNova(amb, t);
  ok(amb.cli(['iniciar', t, 'implementador']), 'iniciar');
  commitEm(wt, `src/${t.toLowerCase()}.txt`, 'ORIG\n');
  for (const [a, c] of extras) commitEm(wt, a, c);
  ok(amb.cli(['concluir', t]), 'concluir');
  return wt;
}
const bytesDoDiario = (amb) => Object.fromEntries(readdirSync(amb.entregas).filter((n) => n.startsWith('events.')).sort().map((n) => [n, readFileSync(join(amb.entregas, n), 'utf8')]));
/** Árvore da worktree sem o `.git`: caminho → bytes. */
function arvore(dir) {
  const r = {};
  const anda = (rel) => {
    for (const n of readdirSync(join(dir, rel)).sort()) {
      if (n === '.git' && rel === '') continue;
      const p = join(rel, n);
      const st = lstatSync(join(dir, p));
      if (st.isDirectory()) anda(p); else r[p] = readFileSync(join(dir, p), 'utf8');
    }
  };
  anda('');
  return r;
}
/** Roda `main` neste processo (a lista do git que o módulo guarda só se vê no mesmo processo). Só a saída JSON do CLI é capturada. */
async function emProcesso(amb, argv, cwd = amb.dir) {
  const antes = { ...process.env };
  Object.assign(process.env, amb.env);
  const escrito = [];
  const w = process.stdout.write.bind(process.stdout);
  process.stdout.write = (s, ...r) => { if (typeof s === 'string' && s.startsWith('{"ok"')) { escrito.push(s); return true; } return w(s, ...r); };
  try {
    const rc = await main(argv, cwd);
    return { rc, j: JSON.parse(escrito.join('').trim().split('\n').at(-1)) };
  } finally {
    process.stdout.write = w;
    for (const k of Object.keys(process.env)) if (!(k in antes)) delete process.env[k];
    Object.assign(process.env, antes);
  }
}

describe('worktree no caminho novo', () => {
  test('nova-a-mao-conclui-e-fecha: worktree posta à mão em GM-10/T1 (branch wt/GM-10-T1): iniciar, concluir e fechar a acham', () => {
    const amb = amb2();
    const wt = concluidaNaNova(amb);
    assert.equal(amb.tipos().at(-1), 'task.concluida');
    assert.equal(amb.eventos().at(-1).dados.sha, g(wt, 'rev-parse', 'HEAD').trim(), 'o concluir leu o HEAD da worktree nova');
    const f = ok(amb.cli(['fechar', 'T1']), 'fechar');
    assert.equal(realpathSync(dirname(f.j.worktree)) + '/T1', realpathSync(dirname(novo(amb, 'T1'))) + '/T1');
    assert.equal(f.j.removida, true);
    assert.equal(existsSync(novo(amb, 'T1')), false);
    assert.equal(g(amb.dir, 'worktree', 'list', '--porcelain').includes('GM-10/T1'), false, 'o git a soltou');
  });

  test('nova-a-mao-veredito-e-integra: o revisor, o veredito e o integrar (que fecha a worktree) acham a nova', () => {
    const amb = amb2();
    concluidaNaNova(amb);
    ok(amb.cli(['iniciar', 'T1', 'revisor']), 'iniciar revisor');
    ok(amb.cli(['veredito', 'T1', 'APROVADO', '1', '0', '0']), 'veredito');
    const i = ok(amb.cli(['integrar', 'T1']), 'integrar');
    assert.equal(i.j.fechada, true, 'o integrar fechou a worktree nova');
    assert.ok(existsSync(join(amb.dir, 'src', 't1.txt')), 'o merge entrou na linha principal');
    assert.equal(existsSync(novo(amb, 'T1')), false);
  });

  test('veredito-copia-o-relatorio-da-nova: o relatório e o recibo do revisor lidos de GM-10/T1/.tmp-gabarito vão para a entrega; com o git falhando o veredito grava e avisa', () => {
    const amb = amb2();
    const wt = concluidaNaNova(amb);
    ok(amb.cli(['iniciar', 'T1', 'revisor']), 'iniciar revisor');
    const sha = g(wt, 'rev-parse', 'HEAD').trim();
    const recibo = (resultado) => JSON.stringify({ resultado, sha, bloqueia: [], proxima: 'rodar o integrar', relatorio: '.tmp-gabarito/relatorio.md', faltou: [] });
    mkdirSync(join(wt, '.tmp-gabarito'), { recursive: true });
    writeFileSync(join(wt, '.tmp-gabarito', 'relatorio-revisor-r1.md'), '# review\nnada a apontar\n');
    writeFileSync(join(wt, '.tmp-gabarito', 'recibo-revisor-r1.json'), recibo('APROVADO'));
    const r = ok(amb.cli(['veredito', 'T1', 'APROVADO', '1', '0', '0']), 'veredito');
    assert.equal(r.j.relatorio, 'relatorios/T1-revisor-r1.md');
    assert.equal(r.j.aviso, undefined, JSON.stringify(r.j.aviso));
    assert.equal(readFileSync(join(amb.entregas, 'relatorios', 'T1-revisor-r1.md'), 'utf8'), '# review\nnada a apontar\n');
    const sem = amb2();
    concluidaNaNova(sem);
    ok(sem.cli(['iniciar', 'T1', 'revisor']));
    const f = ok(sem.cli(['veredito', 'T1', 'APROVADO', '1', '0', '0'], { extra: { GIT_FALHAR: 'worktree list' } }), 'veredito com o git falhando');
    assert.ok((f.j.aviso ?? []).some((a) => /não achei a worktree de T1 \(.*worktree list/.test(a)), JSON.stringify(f.j.aviso));
    assert.equal(sem.tipos().at(-1) === 'review.veredito' || sem.tipos().includes('review.veredito'), true, 'o veredito foi gravado');
  });

  test('nova-a-mao-fechar-limpa-so-a-nova: com a antiga também registrada (HEAD solto), a nova é a que vale e a antiga fica', () => {
    const amb = amb2();
    ok(amb.cli(['abrir', 'T1']));
    const a = antigo(amb, 'T1');
    g(a, 'checkout', '-q', '--detach'); // a antiga em HEAD solto, a branch livre para a nova
    g(amb.dir, 'branch', '-f', 'wt/GM-10-T1', 'HEAD');
    mkdirSync(dirname(novo(amb, 'T1')), { recursive: true });
    g(amb.dir, 'worktree', 'add', novo(amb, 'T1'), 'wt/GM-10-T1');
    const f = amb.cli(['fechar', 'T1']);
    assert.equal(f.rc, 0, f.out + f.err);
    assert.equal(existsSync(novo(amb, 'T1')), false, 'fechou a nova');
    assert.equal(existsSync(a), true, 'a antiga em HEAD solto ficou');
  });

  test('nova-a-mao-head-solto-diz-a-causa: HEAD solto na worktree nova recusa head_solto, nunca worktree_ausente', () => {
    const amb = amb2();
    const wt = abrirNaNova(amb, 'T1');
    g(wt, 'checkout', '-q', '--detach');
    const r = amb.cli(['fechar', 'T1']);
    assert.deepEqual([r.rc, r.j.erro], [1, 'head_solto'], r.out);
    assert.equal(existsSync(wt), true);
  });

  test('antiga-em-head-solto-diz-a-causa: a antiga em HEAD solto é achada (head_solto, não worktree_ausente)', () => {
    const amb = amb2();
    ok(amb.cli(['abrir', 'T1']));
    g(antigo(amb, 'T1'), 'checkout', '-q', '--detach');
    const r = amb.cli(['fechar', 'T1']);
    assert.deepEqual([r.rc, r.j.erro], [1, 'head_solto'], r.out);
  });

  test('antiga-de-outra-entrega-e-ausente: a antiga na branch wt/<outra entrega>-T1 não é desta entrega (worktree_ausente, dizendo de quem é)', () => {
    const amb = amb2();
    mkdirSync(join(amb.dir, '.harness', 'worktrees'), { recursive: true });
    g(amb.dir, 'worktree', 'add', '-b', 'wt/GM-77-T1', antigo(amb, 'T1'), 'HEAD');
    for (const cmd of [['fechar', 'T1'], ['concluir', 'T1'], ['iniciar', 'T1', 'implementador']]) {
      const r = amb.cli(cmd);
      assert.deepEqual([r.rc, r.j.erro], [1, 'worktree_ausente'], `${cmd.join(' ')} ${r.out}`);
      assert.match(r.j.mensagem, /outra entrega.*wt\/GM-77-T1/, 'diz de quem é');
    }
    assert.equal(existsSync(antigo(amb, 'T1')), true, 'nada foi removido');
  });

  test('pasta-sem-registro-e-ausente: GM-10/T1 no disco sem registro no git é worktree_ausente, com a causa de hoje', () => {
    const amb = amb2();
    mkdirSync(novo(amb, 'T1'), { recursive: true });
    const r = amb.cli(['fechar', 'T1']);
    assert.deepEqual([r.rc, r.j.erro], [1, 'worktree_ausente'], r.out);
    assert.match(r.j.mensagem, /GM-10\/T1 existe mas o git não a conhece como worktree/);
    const sem = amb2();
    const s = sem.cli(['fechar', 'T1']);
    assert.match(s.j.mensagem, /não há worktree em \.harness\/worktrees\/T1; rode abrir T1/, 'sem nenhuma pasta: a mensagem de sempre');
    const duas = amb2();
    mkdirSync(novo(duas, 'T1'), { recursive: true });
    mkdirSync(antigo(duas, 'T1'), { recursive: true });
    const d = duas.cli(['fechar', 'T1']);
    assert.match(d.j.mensagem, /GM-10\/T1 existe mas o git não a conhece/, 'com as duas pastas soltas, a nova é a que a mensagem cita');
    const so = amb2();
    mkdirSync(antigo(so, 'T1'), { recursive: true });
    assert.match(so.cli(['fechar', 'T1']).j.mensagem, /\.harness\/worktrees\/T1 existe mas o git não a conhece/, 'só a antiga solta: a de sempre');
  });

  test('pasta-apagada-a-mao-e-ausente: o registro prunable (pasta apagada) é worktree_ausente', () => {
    const amb = amb2();
    const wt = abrirNaNova(amb, 'T1');
    spawnSync('rm', ['-rf', wt]);
    const r = amb.cli(['fechar', 'T1']);
    assert.deepEqual([r.rc, r.j.erro], [1, 'worktree_ausente'], r.out);
    assert.match(r.j.mensagem, /não há worktree em/);
  });

  test('git-falhou-nao-vira-ausente: o git que falha ao listar as worktrees diz a causa e o código de hoje (excecao), nunca worktree_ausente', () => {
    const amb = amb2();
    abrirNaNova(amb, 'T1');
    for (const cmd of [['fechar', 'T1'], ['concluir', 'T1'], ['iniciar', 'T1', 'implementador']]) {
      const r = amb.cli(cmd, { extra: { GIT_FALHAR: 'worktree list' } });
      assert.deepEqual([r.rc, r.j.erro], [1, 'excecao'], `${cmd.join(' ')} ${r.out}`);
      assert.match(r.j.mensagem, /não consegui ver as worktrees do git para achar a de T1 \(.*worktree list/);
    }
    assert.equal(existsSync(novo(amb, 'T1')), true, 'nada foi removido');
  });

  test('abrir-repetido-ve-a-nova: a worktree nova da task, na branch dela, é a que o abrir devolve como ja_aberta', () => {
    const amb = amb2();
    const wt = abrirNaNova(amb, 'T1');
    const r = ok(amb.cli(['abrir', 'T1']));
    assert.equal(r.j.ja_aberta, true);
    assert.equal(realpathSync(r.j.worktree), realpathSync(wt));
    const sem = amb2();
    ok(sem.cli(['abrir', 'T1']));
    g(antigo(sem, 'T1'), 'checkout', '-q', '--detach');
    const b = sem.cli(['abrir', 'T1']);
    assert.equal(b.j.erro, 'branch_existe', 'HEAD solto não é a nossa: recusa como antes');
  });
});

describe('a lista do git é lida 1 vez por processo (esquecer depois de criar)', () => {
  test('esquecer-depois-de-criar: fechar (ausente), abrir, fechar e fechar de novo, no mesmo processo', async () => {
    const amb = amb2();
    esquecerWorktrees();
    const antes = await emProcesso(amb, ['fechar', 'T1']);
    assert.equal(antes.j.erro, 'worktree_ausente', JSON.stringify(antes.j));
    const abre = await emProcesso(amb, ['abrir', 'T1']);
    assert.equal(abre.rc, 0, JSON.stringify(abre.j));
    const fecha = await emProcesso(amb, ['fechar', 'T1']);
    assert.equal(fecha.rc, 0, `depois de criar a lista foi relida: ${JSON.stringify(fecha.j)}`);
    const outra = await emProcesso(amb, ['fechar', 'T1']);
    assert.equal(outra.j.erro, 'worktree_ausente', `a worktree fechada não volta (a pasta some, a lista velha não a devolve): ${JSON.stringify(outra.j)}`);
  });
});

/** O diário com uma liberação do dono depois do último evento (o 1º teto dispensa a medição; a liberação a liga). Só o `progressoDaTask` lê isto: nada é gravado. */
const comLiberacao = (eventos) => [...eventos, { ...eventos.at(-1), sessao: 'dono-teste', seq: 1, ts: '2999-01-01T00:00:00.000Z', tipo: 'task.reaberta', dados: { task: 'T1', origem: 'dono' } }];

describe('achados do revisor', () => {
  /** REPROVADO da rodada 1 com os achados na worktree NOVA; devolve a worktree. */
  function reprovadaNaNova(amb) {
    const wt = concluidaNaNova(amb);
    ok(amb.cli(['iniciar', 'T1', 'revisor']), 'iniciar revisor');
    const achados = join(wt, '.tmp-gabarito', 'review-r1.md');
    writeFileSync(achados, '1. MAJOR src/t1.txt:1 achado da rodada 1\n');
    ok(amb.cli(['veredito', 'T1', 'REPROVADO', '1', '0', '1']), 'veredito');
    amb.fechar(); // o MAJOR do REPROVADO abre pendência antes da correção (REQ-APR-2)
    return wt;
  }

  test('review-caminho-novo: REPROVADO com achados em GM-10/T1/.tmp-gabarito: o veredito registra e os achados voltam depois de limpar a conversa', () => {
    const amb = amb2();
    const wt = reprovadaNaNova(amb);
    assert.equal(amb.tipos().at(-1), 'review.veredito');
    const p = ok(amb.cli(['proxima', '--vivos', '0']), 'proxima');
    const item = p.j.acao.itens.find((i) => i.task === 'T1');
    assert.equal(item.papel, 'correcao');
    assert.equal(realpathSync(item.achados), realpathSync(join(wt, '.tmp-gabarito', 'review-r1.md')));
    assert.match(readFileSync(item.achados, 'utf8'), /achado da rodada 1/);
  });

  test('proxima-correcao-git-falhou: com o git falhando ao listar as worktrees, a correção segue sem achados e o aviso diz que a worktree não foi achada', () => {
    const amb = amb2();
    reprovadaNaNova(amb);
    const p = ok(amb.cli(['proxima', '--vivos', '0'], { extra: { GIT_FALHAR: 'worktree list' } }), 'proxima');
    assert.equal(p.j.acao.itens.find((i) => i.task === 'T1').achados, null);
    assert.ok((p.j.aviso ?? []).some((a) => /não achei a worktree de T1 \(.*worktree list/.test(a)), JSON.stringify(p.j.aviso));
  });

  test('review-caminho-novo-sem-achados-recusa: REPROVADO sem o arquivo na worktree nova segue recusando (achados_ausentes), nada gravado', () => {
    const amb = amb2();
    concluidaNaNova(amb);
    ok(amb.cli(['iniciar', 'T1', 'revisor']));
    const antes = amb.eventos().length;
    const r = amb.cli(['veredito', 'T1', 'REPROVADO', '1', '0', '1']);
    assert.deepEqual([r.rc, r.j.erro], [1, 'achados_ausentes'], r.out);
    assert.match(r.j.mensagem, /\.harness\/worktrees\/GM-10\/T1\/\.tmp-gabarito\/review-r1\.md/);
    assert.equal(amb.eventos().length, antes);
  });

  test('achados-do-ciclo-leem-a-nova: achadosDoCiclo com a entrega acha o arquivo na nova; sem a entrega lê só a antiga, como sempre', () => {
    const amb = amb2();
    const wt = reprovadaNaNova(amb);
    const eventos = amb.eventos();
    esquecerWorktrees();
    const [a] = achadosDoCiclo(amb.dir, eventos, 'T1', 'GM-10');
    assert.equal(a.estado, 'integro');
    assert.equal(a.arquivo, '.harness/worktrees/GM-10/T1/.tmp-gabarito/review-r1.md');
    assert.match(a.conteudo, /achado da rodada 1/);
    assert.equal(realpathSync(join(amb.dir, a.arquivo)), realpathSync(join(wt, '.tmp-gabarito', 'review-r1.md')));
    const [sem] = achadosDoCiclo(amb.dir, eventos, 'T1');
    assert.equal(sem.estado, 'ausente', 'sem a entrega só a antiga');
    assert.equal(sem.arquivo, '.harness/worktrees/T1/.tmp-gabarito/review-r1.md');
    // sem worktree registrada em nenhum dos dois caminhos, com a entrega: lê a pasta antiga, como sempre (fixtures de pasta comum)
    const solta = amb2();
    mkdirSync(join(antigo(solta, 'T1'), '.tmp-gabarito'), { recursive: true });
    writeFileSync(join(antigo(solta, 'T1'), '.tmp-gabarito', 'review-r1.md'), '1. MAJOR src/t1.txt:1 achado solto\n');
    esquecerWorktrees();
    const [s] = achadosDoCiclo(solta.dir, eventos, 'T1', 'GM-10');
    assert.equal(s.estado, 'integro');
    assert.match(s.conteudo, /achado solto/);
  });

  test('achados-do-ciclo-git-falhou: o git que falha deixa cada rodada ilegivel com a causa, nunca ausente', () => {
    const amb = amb2();
    reprovadaNaNova(amb);
    const eventos = amb.eventos();
    const guardado = { PATH: process.env.PATH, GIT_FALHAR: process.env.GIT_FALHAR, GIT_LOG: process.env.GIT_LOG };
    Object.assign(process.env, { PATH: amb.env.PATH, GIT_FALHAR: 'worktree list', GIT_LOG: amb.env.GIT_LOG });
    try {
      esquecerWorktrees();
      const [a] = achadosDoCiclo(amb.dir, eventos, 'T1', 'GM-10');
      assert.equal(a.estado, 'ilegivel');
      assert.match(a.motivo, /não achei a worktree de T1 \(.*worktree list/);
      const p = progressoDaTask(amb.dir, comLiberacao(eventos), 'T1', 'GM-10');
      assert.equal(p.progresso, null);
      assert.match(p.motivo, /não achei a worktree de T1 \(.*worktree list/);
    } finally {
      for (const [k, v] of Object.entries(guardado)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
      esquecerWorktrees();
    }
  });

  test('hash-da-liberacao-le-a-nova: o achado que muda na worktree nova muda o hash da pergunta de liberação (a entrega vem do plano)', () => {
    const amb = amb2();
    const wt = reprovadaNaNova(amb);
    const eventos = amb.eventos();
    esquecerWorktrees();
    const a = hashDaLiberacao(PLANO_LIVRE, eventos, 'T1', amb.dir);
    assert.match(a, /^[0-9a-f]{64}$/);
    writeFileSync(join(wt, '.tmp-gabarito', 'review-r1.md'), '1. MAJOR src/t1.txt:1 outro achado\n');
    assert.notEqual(hashDaLiberacao(PLANO_LIVRE, eventos, 'T1', amb.dir), a);
  });

  test('progresso-da-task-le-a-nova: com liberação anterior, o review da worktree nova entra na medição', () => {
    const amb = amb2();
    const wt = reprovadaNaNova(amb);
    const eventos = comLiberacao(amb.eventos());
    esquecerWorktrees();
    const nova = progressoDaTask(amb.dir, eventos, 'T1', 'GM-10');
    assert.doesNotMatch(nova.motivo, /ausente ou não é um diretório comum/, 'achou a .tmp-gabarito da nova');
    const antiga = progressoDaTask(amb.dir, eventos, 'T1');
    assert.match(antiga.motivo, /ausente ou não é um diretório comum/, 'sem a entrega, só a antiga: não há');
    assert.ok(existsSync(join(wt, '.tmp-gabarito')));
  });
});

describe('teto de rodadas com a worktree nova', () => {
  /** Um ciclo até o teto (REPROVADO r1, correção, REPROVADO r2) com a worktree nova e os dois achados escritos nela; a 1ª vez a posta no caminho novo. */
  function ciclo(amb, texto1, texto2 = texto1) {
    const primeira = !amb.eventos().some((e) => e.tipo === 'task.iniciada');
    if (primeira) abrirNaNova(amb, 'T1');
    const wt = novo(amb, 'T1');
    const passo = (a) => ok(amb.cli(a), a.join(' '));
    passo(['iniciar', 'T1', 'implementador']);
    commitEm(wt, 'src/t1.txt', `${texto1}a\n`);
    passo(['concluir', 'T1']);
    passo(['iniciar', 'T1', 'revisor']);
    mkdirSync(join(wt, '.tmp-gabarito'), { recursive: true });
    writeFileSync(join(wt, '.tmp-gabarito', 'review-r1.md'), texto1);
    passo(['veredito', 'T1', 'REPROVADO', '1', '1', '0']);
    amb.fechar();
    passo(['iniciar', 'T1', 'correcao']);
    commitEm(wt, 'src/t1.txt', `${texto1}b\n`);
    passo(['concluir', 'T1']);
    passo(['iniciar', 'T1', 'revisor']);
    writeFileSync(join(wt, '.tmp-gabarito', 'review-r2.md'), texto2);
    passo(['veredito', 'T1', 'REPROVADO', '2', '1', '0']);
    amb.fechar();
    return wt;
  }

  test('liberar-o-teto-arquiva-os-achados-da-nova: o dono libera o teto e os review-r*.md da worktree nova vão para ciclo-1, sem sobrar nenhum', () => {
    const amb = amb2();
    const wt = ciclo(amb, 'MAJOR src/t1.txt:10 achado\n');
    assert.deepEqual(readdirSync(join(wt, '.tmp-gabarito')).filter((n) => /^review-r\d+\.md$/.test(n)).sort(), ['review-r1.md', 'review-r2.md']);
    const r = liberarTeto(amb.dir, 'T1', 'S-dono');
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(readdirSync(join(wt, '.tmp-gabarito')).filter((n) => /^review-r\d+\.md$/.test(n)), [], 'nenhum achado velho no lugar');
    assert.deepEqual(readdirSync(join(wt, '.tmp-gabarito', 'ciclo-1')).sort(), ['review-r1.md', 'review-r2.md']);
  });

  test('liberar-o-teto-git-falhou-nao-move-nada: o git que falha ao achar a worktree recusa achados_nao_movidos, nada gravado e os achados no lugar', () => {
    const amb = amb2();
    const wt = ciclo(amb, 'MAJOR src/t1.txt:10 achado\n');
    const antes = bytesDoDiario(amb);
    const guardado = { PATH: process.env.PATH, GIT_FALHAR: process.env.GIT_FALHAR, GIT_LOG: process.env.GIT_LOG };
    Object.assign(process.env, { PATH: amb.env.PATH, GIT_FALHAR: 'worktree list', GIT_LOG: amb.env.GIT_LOG });
    let r;
    try {
      esquecerWorktrees();
      r = liberarTeto(amb.dir, 'T1', 'S-dono');
    } finally {
      for (const [k, v] of Object.entries(guardado)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
      esquecerWorktrees();
    }
    assert.deepEqual([r.ok, r.erro], [false, 'achados_nao_movidos'], JSON.stringify(r));
    assert.match(r.mensagem, /não achei a worktree de T1 para mover os achados.*worktree list/);
    assert.deepEqual(bytesDoDiario(amb), antes);
    assert.ok(existsSync(join(wt, '.tmp-gabarito', 'review-r2.md')));
  });

  test('proxima-oferece-com-o-progresso-da-nova: no 2º teto, a liberação oferecida mede os reviews da worktree nova (não "ausente")', () => {
    const amb = amb2();
    comOrigin(amb, { sombra: { libera_teto: true } });
    ciclo(amb, 'MAJOR src/t1.txt:10 achado\n');
    assert.equal(liberarTeto(amb.dir, 'T1', 'S-dono').ok, true);
    ciclo(amb, 'MAJOR src/t1.txt:10 achado\n');
    const p = ok(amb.cli(['proxima', '--vivos', '0']));
    const lib = p.j.acao.itens?.[0]?.liberacao ?? p.j.acao.liberacao;
    assert.notEqual(lib, undefined, JSON.stringify(p.j.acao));
    assert.equal(lib.oferecer, true, JSON.stringify(p.j.acao));
    assert.equal(lib.dispensado, false, 'depois de uma liberação o progresso é medido');
    assert.doesNotMatch(lib.motivo, /ausente ou não é um diretório comum/, lib.motivo);
  });
});

describe('mutacoes e mutar', () => {
  const lista = (extra = {}) => [{ nome: 'm1', arquivo: 'src/t1.txt', de: 'ORIG', para: 'MUT', teste: 'grep -q ORIG src/t1.txt', ...extra }];
  const arquivoDe = (amb, nome, conteudo) => { const p = join(amb.tmpSistema, nome); writeFileSync(p, JSON.stringify(conteudo)); return p; };
  const gravadas = (amb) => amb.eventos().filter((e) => e.tipo === 'mutacoes.gravadas').map((e) => e.dados);

  test('mutacoes-caminho-novo: de dentro de GM-10/T1, mutacoes T1 grava na worktree nova; mutacoes T2 dá outra_task', () => {
    const amb = amb2(PLANO);
    const wt = abrirNaNova(amb, 'T1');
    ok(amb.cli(['abrir', 'T2']));
    ok(amb.cli(['iniciar', 'T1', 'implementador']));
    const de = arquivoDe(amb, 'de.json', lista());
    const certo = amb.cli(['mutacoes', 'T1', '--de', de], { cwd: wt });
    assert.equal(certo.rc, 0, certo.out + certo.err);
    assert.deepEqual(JSON.parse(readFileSync(join(wt, 'src', 't1-mut.json'), 'utf8')), lista());
    assert.equal(gravadas(amb).length, 1);
    const sub = amb.cli(['mutacoes', 'T1', '--de', de], { cwd: join(wt, 'src') });
    assert.equal(sub.rc, 0, 'de uma pasta dentro da própria worktree nova vale');
    const errada = amb.cli(['mutacoes', 'T2', '--de', arquivoDe(amb, 'de2.json', lista({ arquivo: 'src/t2.txt' }))], { cwd: wt });
    assert.deepEqual([errada.rc, errada.j.erro], [1, 'outra_task'], errada.out);
    assert.match(errada.j.mensagem, /você está na de T1, não na de T2/);
    assert.equal(existsSync(join(antigo(amb, 'T2'), 'src', 't2-mut.json')), false, 'nada gravado na T2');
  });

  test('mutacoes-de-fora-grava-na-nova: do checkout principal, a task com worktree nova grava nela', () => {
    const amb = amb2(PLANO);
    const wt = abrirNaNova(amb, 'T1');
    ok(amb.cli(['iniciar', 'T1', 'implementador']));
    const r = amb.cli(['mutacoes', 'T1', '--de', arquivoDe(amb, 'de.json', lista())], { cwd: amb.dir });
    assert.equal(r.rc, 0, r.out + r.err);
    assert.ok(existsSync(join(wt, 'src', 't1-mut.json')));
    const sem = amb2(PLANO);
    const x = sem.cli(['mutacoes', 'T1', '--de', arquivoDe(sem, 'de.json', lista())], { cwd: sem.dir });
    assert.deepEqual([x.rc, x.j.erro], [1, 'worktree_ausente'], 'sem worktree em nenhum dos dois caminhos');
  });

  test('mutacoes-git-falhou-nao-vira-ausente: o git que falha diz a causa (código de hoje worktree_ausente) e nada é gravado', () => {
    const amb = amb2(PLANO);
    const wt = abrirNaNova(amb, 'T1');
    ok(amb.cli(['iniciar', 'T1', 'implementador']));
    const r = amb.cli(['mutacoes', 'T1', '--de', arquivoDe(amb, 'de.json', lista())], { cwd: amb.dir, extra: { GIT_FALHAR: 'worktree list' } });
    assert.deepEqual([r.rc, r.j.erro], [1, 'worktree_ausente'], r.out);
    assert.match(r.j.mensagem, /não consegui ver as worktrees do git para achar a dela \(.*worktree list/);
    assert.equal(existsSync(join(wt, 'src', 't1-mut.json')), false);
    assert.equal(gravadas(amb).length, 0);
  });

  test('mutacoes-fora-do-escopo-nao-pergunta-ao-git: o arquivo que não é do escopo da task grava na raiz mesmo com o git falhando ao listar as worktrees', () => {
    const amb = amb2(PLANO);
    const r = amb.cli(['mutacoes', 'T3', '--de', arquivoDe(amb, 'de3.json', lista({ arquivo: 'src/t3.txt' }))], { cwd: amb.dir, extra: { GIT_FALHAR: 'worktree list' } });
    assert.equal(r.rc, 0, r.out + r.err);
    assert.ok(existsSync(join(amb.dir, '.harness', 'mut-T3.json')), 'gravou na raiz principal');
  });

  test('mutacoes-outra-entrega-recusa: de dentro de GM-11/T1, mutacoes T1 --entrega GM-10 recusa outra_entrega citando as duas, e a worktree e o diário de GM-10 ficam iguais em bytes', () => {
    const amb = amb2(PLANO);
    const wt10 = abrirNaNova(amb, 'T1');
    ok(amb.cli(['iniciar', 'T1', 'implementador']));
    mkdirSync(join(amb.dir, '.harness', 'entregas', 'GM-11'), { recursive: true });
    writeFileSync(join(amb.dir, '.harness', 'entregas', 'GM-11', 'plano.json'), JSON.stringify(planoDe(PLANO.tasks, 'GM-11')));
    const wt11 = novo(amb, 'T1', 'GM-11');
    g(amb.dir, 'worktree', 'add', '-b', 'wt/GM-11-T1', wt11, 'HEAD');
    const fotoWt = arvore(wt10);
    const fotoDiario = bytesDoDiario(amb);
    const de = arquivoDe(amb, 'de.json', lista());
    const r = amb.cli(['mutacoes', 'T1', '--entrega', 'GM-10', '--de', de], { cwd: wt11 });
    assert.deepEqual([r.rc, r.j.erro], [1, 'outra_entrega'], r.out);
    assert.match(r.j.mensagem, /GM-11/);
    assert.match(r.j.mensagem, /GM-10/);
    assert.deepEqual(arvore(wt10), fotoWt);
    assert.deepEqual(bytesDoDiario(amb), fotoDiario);
    assert.equal(existsSync(join(wt11, 'src', 't1-mut.json')), false, 'nem na worktree de onde veio o comando');
    const mesma = amb.cli(['mutacoes', 'T1', '--entrega', 'GM-11', '--de', de], { cwd: wt11 });
    assert.notEqual(mesma.j.erro, 'outra_entrega', 'a entrega do comando é a do caminho: passa pela conferência');
    const outraTaskEEntrega = amb.cli(['mutacoes', 'T2', '--entrega', 'GM-10', '--de', arquivoDe(amb, 'de2.json', lista({ arquivo: 'src/t2.txt' }))], { cwd: wt11 });
    assert.equal(outraTaskEEntrega.j.erro, 'outra_entrega', 'a entrega vem antes da task');
  });

  test('mutar-espelho-da-nova: o espelho é montado a partir de GM-10/T1 (copia o ignorado da worktree nova)', () => {
    const amb = amb2(PLANO);
    const wt = abrirNaNova(amb, 'T1');
    ok(amb.cli(['iniciar', 'T1', 'implementador']));
    mkdirSync(join(wt, 'node_modules'));
    writeFileSync(join(wt, 'node_modules', 'marca.txt'), 'so na worktree\n');
    const mut = lista({ teste: 'grep -q ORIG src/t1.txt && test -f node_modules/marca.txt' });
    commitEm(wt, 'src/t1.txt', 'ORIG\n');
    commitEm(wt, 'src/t1-mut.json', `${JSON.stringify(mut)}\n`);
    ok(amb.cli(['concluir', 'T1']));
    const r = amb.cli(['mutar', 'T1', 'm1']);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.equal(r.j.resultados[0].resultado, 'morta', 'o basal só passa se o espelho recebeu o node_modules da worktree nova');
  });

  test('mutar-git-falhou-recusa: o git que falha ao achar a worktree da task recusa espelho_falhou com a causa, sem aplicar nada', () => {
    const amb = amb2(PLANO);
    const wt = abrirNaNova(amb, 'T1');
    ok(amb.cli(['iniciar', 'T1', 'implementador']));
    commitEm(wt, 'src/t1.txt', 'ORIG\n');
    commitEm(wt, 'src/t1-mut.json', `${JSON.stringify(lista())}\n`);
    ok(amb.cli(['concluir', 'T1']));
    const r = amb.cli(['mutar', 'T1', 'm1'], { extra: { GIT_FALHAR: 'worktree list' } });
    assert.deepEqual([r.rc, r.j.erro], [1, 'espelho_falhou'], r.out);
    assert.match(r.j.mensagem, /não consegui ver as worktrees do git para copiar o ambiente da task T1 \(.*worktree list/);
    assert.equal(readFileSync(join(wt, 'src', 't1.txt'), 'utf8'), 'ORIG\n', 'nada aplicado');
  });
});

describe('cwd apagado', () => {
  test('cwd-apagado-diz-a-pasta: comando rodado de uma worktree já fechada responde que a pasta não existe, sem mandar rodar comando', () => {
    const amb = amb2();
    const wt = abrirNaNova(amb, 'T1');
    const r = spawnSync('sh', ['-c', 'cd "$1" && git -C "$2" worktree remove --force "$1" && exec node "$3" proxima', 'sh', wt, amb.dir, SCRIPT], { encoding: 'utf8', env: amb.env });
    assert.notEqual(r.stdout.trim(), '', `sem resposta do CLI (rc ${r.status}): ${r.stderr}`);
    const j = JSON.parse(r.stdout.trim().split('\n').at(-1));
    assert.equal(j.ok, false);
    assert.notEqual(j.erro, 'git_indisponivel');
    assert.match(j.mensagem, /a pasta .* não existe/);
    assert.doesNotMatch(j.mensagem, /rode o comando que a causa indica/);
  });

  test('cwd-apagado-pasta-passada: a pasta que main recebe e não existe diz o caminho, sem mandar rodar comando (a falha do git não vira git_indisponivel)', async () => {
    const amb = amb2();
    const apagada = join(amb.dir, 'apagada');
    const r = await emProcesso(amb, ['proxima'], apagada);
    assert.equal(r.rc, 1);
    assert.equal(r.j.erro, 'fora_de_repo');
    assert.ok(r.j.mensagem.includes(`a pasta ${apagada} não existe`), r.j.mensagem);
    assert.doesNotMatch(r.j.mensagem, /rode o comando que a causa indica/);
    const existe = await emProcesso(amb, ['proxima'], amb.dir);
    assert.equal(existe.rc, 0, 'a pasta que existe segue como sempre');
  });
});
