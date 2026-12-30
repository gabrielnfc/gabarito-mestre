// GM-28 T7 (REQ-FLX-1): a checagem rápida (`gates.rapidos`) roda no `concluir`, antes de gravar; sem a chave nada muda.
// Os testes de CLI usam o ambiente de loop-cli (repositório e worktree reais, em pasta temporária); o processo filho é um shell de verdade.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, readdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { ambiente, g, tmpDaTask, CONFIG_PADRAO } from './_loop-cli-helpers.mjs';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { rapidosDaConfig, rodarRapidos, fimDaSaida, tetosDoAmbiente, TETO_CMD_MS, TETO_TOTAL_MS, LINHAS_DA_SAIDA, BYTES_MOSTRADOS } from '../lib/rapidos.mjs';

/** O comando que cria um descendente em OUTRO grupo (detached = setsid) que herda a saída e dorme 20 s: o kill do grupo não o alcança. O PID dele vai para `pidArq`. */
const comHolder = (pidArq) => `"${process.execPath}" -e "const c=require('child_process').spawn(process.execPath,['-e','setTimeout(()=>{},20000)'],{detached:true,stdio:['ignore','inherit','inherit']});require('fs').writeFileSync('${pidArq}',String(c.pid));c.unref()"`;
const matarHolder = (pidArq) => { try { process.kill(Number(readFileSync(pidArq, 'utf8')), 'SIGKILL'); } catch { /* já morreu ou nunca nasceu */ } };

/** Bytes de todo o diário da entrega: recusa = nada gravado, byte a byte. */
const foto = (amb) => readdirSync(amb.entregas).filter((f) => f.endsWith('.jsonl')).sort().map((f) => `${f}\n${readFileSync(join(amb.entregas, f), 'utf8')}`).join('\n');
const LINT = { nome: 'lint', cmd: 'if grep -q ERRO src/t1.txt; then echo "src/t1.txt:1:1 erro de lint"; exit 1; fi' };
const comRapidos = (rapidos) => ({ ...CONFIG_PADRAO, gates: { ...CONFIG_PADRAO.gates, rapidos } });
/** O comando que deixa um rastro no TMPDIR da task: prova que rodou (ou que nunca rodou). */
const MARCA = { nome: 'marca', cmd: 'echo rodou >> "$TMPDIR/rodou.log"' };
const rodou = (amb, t) => existsSync(join(tmpDaTask(amb, t), 'rodou.log'));
const abrirT1 = (amb) => { for (const a of [['abrir', 'T1'], ['iniciar', 'T1', 'implementador']]) assert.equal(amb.cli(a).rc, 0, a.join(' ')); };
const vivo = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** O estado do processo para a mensagem da asserção (uma queda no CI diz se ele está vivo, zumbi ou ausente): /proc no Linux, ps onde não há. */
const estadoDoProcesso = (pid) => {
  try { return `/proc/${pid}/stat: ${readFileSync(`/proc/${pid}/stat`, 'utf8').replace(/^\d+ \(.*\) (\S).*$/s, '$1')}`; } catch { /* sem /proc */ }
  const r = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' });
  return `ps: ${String(r.stdout).trim() || 'ausente'}`;
};
const espera = async (cond, ms = 4000) => { const fim = Date.now() + ms; while (Date.now() < fim) { if (cond()) return true; await new Promise((r) => setTimeout(r, 25)); } return cond(); };

describe('concluir com gates.rapidos', () => {
  test('concluir-rapido-vermelho: lint que sai 1 ⇒ rapido_vermelho com as linhas do erro; diário igual em bytes; o concluir seguinte, com o lint verde, grava', () => {
    const amb = ambiente({ config: comRapidos([LINT]) });
    abrirT1(amb);
    amb.commitNaWt('T1', 'src/t1.txt', 'ERRO\n');
    const antes = foto(amb);
    const r = amb.cli(['concluir', 'T1']);
    assert.equal(r.rc, 1, r.out + r.err);
    assert.equal(r.j.erro, 'rapido_vermelho');
    assert.match(r.j.mensagem, /lint/);
    assert.match(r.j.mensagem, /src\/t1\.txt:1:1 erro de lint/);
    assert.equal(r.j.nome, 'lint');
    assert.equal(foto(amb), antes, 'nada gravado');
    assert.ok(!amb.tipos().includes('task.concluida'));
    amb.commitNaWt('T1', 'src/t1.txt', 'limpo\n', 'fix(GM-10): lint');
    const ok = amb.cli(['concluir', 'T1']);
    assert.equal(ok.rc, 0, ok.out + ok.err);
    assert.equal(amb.eventos().at(-1).tipo, 'task.concluida');
    assert.equal(amb.eventos().at(-1).dados.sha, amb.topo('wt/GM-10-T1'));
  });

  test('concluir-rapido-vermelho-so-as-ultimas-40-linhas: 100 linhas ⇒ a 61ª a 100ª, e nunca a 60ª', () => {
    const amb = ambiente({ config: comRapidos([{ nome: 'cem', cmd: 'i=1; while [ $i -le 100 ]; do echo "linha-$i"; i=$((i+1)); done; exit 3' }]) });
    abrirT1(amb);
    amb.commitNaWt('T1', 'src/t1.txt');
    const r = amb.cli(['concluir', 'T1']);
    assert.equal(r.j.erro, 'rapido_vermelho');
    const linhas = r.j.saida.split('\n');
    assert.equal(linhas.length, LINHAS_DA_SAIDA);
    assert.equal(linhas[0], 'linha-61');
    assert.equal(linhas.at(-1), 'linha-100');
    assert.ok(!r.j.mensagem.includes('linha-60\n') && !/linha-60(?!\d)/.test(r.j.mensagem));
    assert.match(r.j.mensagem, /3/, 'o código de saída aparece');
  });

  test('concluir-rapido-vermelho-stderr-conta: o erro que sai por stderr também chega à recusa', () => {
    const amb = ambiente({ config: comRapidos([{ nome: 'tsc', cmd: 'echo "TS2322 tipo errado" >&2; exit 2' }]) });
    abrirT1(amb);
    amb.commitNaWt('T1', 'src/t1.txt');
    const r = amb.cli(['concluir', 'T1']);
    assert.equal(r.j.erro, 'rapido_vermelho');
    assert.match(r.j.saida, /TS2322 tipo errado/);
  });

  test('concluir-rapido-vermelho-por-sinal: o comando morto por sinal também recusa, com o sinal e sem código de saída', () => {
    const amb = ambiente({ config: comRapidos([{ nome: 'morto', cmd: 'kill -9 $$' }]) });
    abrirT1(amb);
    amb.commitNaWt('T1', 'src/t1.txt');
    const antes = foto(amb);
    const r = amb.cli(['concluir', 'T1']);
    assert.equal(r.j.erro, 'rapido_vermelho', r.out);
    assert.equal(r.j.sinal, 'SIGKILL');
    assert.ok(!('rc' in r.j));
    assert.match(r.j.mensagem, /sinal \(SIGKILL\)/);
    assert.equal(foto(amb), antes);
  });

  test('concluir-rapido-roda-na-worktree-com-o-tmpdir-dela: cwd é a worktree da task e TMPDIR é o da task', () => {
    const amb = ambiente({ config: comRapidos([{ nome: 'onde', cmd: 'pwd > "$TMPDIR/cwd.txt"; echo "$TMPDIR" > "$TMPDIR/tmp.txt"' }]) });
    abrirT1(amb);
    amb.commitNaWt('T1', 'src/t1.txt');
    assert.equal(amb.cli(['concluir', 'T1']).rc, 0);
    const tmp = tmpDaTask(amb, 'T1');
    assert.equal(realpathSync(readFileSync(join(tmp, 'cwd.txt'), 'utf8').trim()), realpathSync(amb.wt('T1')));
    assert.equal(readFileSync(join(tmp, 'tmp.txt'), 'utf8').trim(), tmp);
  });

  test('concluir-rapidos-em-ordem-e-o-1o-vermelho-para: o 2º comando não roda depois do vermelho do 1º; o 3º roda no verde', () => {
    const amb = ambiente({ config: comRapidos([{ nome: 'primeiro', cmd: 'echo p >> "$TMPDIR/ordem.log"; exit 1' }, { nome: 'segundo', cmd: 'echo s >> "$TMPDIR/ordem.log"' }]) });
    abrirT1(amb);
    amb.commitNaWt('T1', 'src/t1.txt');
    const r = amb.cli(['concluir', 'T1']);
    assert.equal(r.j.erro, 'rapido_vermelho');
    assert.equal(r.j.nome, 'primeiro');
    assert.equal(readFileSync(join(tmpDaTask(amb, 'T1'), 'ordem.log'), 'utf8'), 'p\n');
    const verde = ambiente({ config: comRapidos([{ nome: 'a', cmd: 'echo a >> "$TMPDIR/ordem.log"' }, { nome: 'b', cmd: 'echo b >> "$TMPDIR/ordem.log"' }]) });
    abrirT1(verde);
    verde.commitNaWt('T1', 'src/t1.txt');
    assert.equal(verde.cli(['concluir', 'T1']).rc, 0);
    assert.equal(readFileSync(join(tmpDaTask(verde, 'T1'), 'ordem.log'), 'utf8'), 'a\nb\n');
  });

  test('concluir-arvore-suja (M8): arquivo rastreado modificado sem commit ⇒ arvore_suja antes de rodar qualquer comando; arquivo não rastreado não recusa', () => {
    const amb = ambiente({ config: comRapidos([MARCA]) });
    abrirT1(amb);
    amb.commitNaWt('T1', 'src/t1.txt');
    // modificado e não commitado
    writeFileSync(join(amb.wt('T1'), 'src', 'a.txt'), 'MUDOU\n');
    const antes = foto(amb);
    const r = amb.cli(['concluir', 'T1']);
    assert.equal(r.rc, 1, r.out + r.err);
    assert.equal(r.j.erro, 'arvore_suja');
    assert.match(r.j.mensagem, /src\/a\.txt/);
    assert.equal(foto(amb), antes);
    assert.ok(!rodou(amb, 'T1'), 'nenhum comando rodou');
    // já no índice (staged) e ainda sem commit: também suja
    g(amb.wt('T1'), 'add', 'src/a.txt');
    assert.equal(amb.cli(['concluir', 'T1']).j.erro, 'arvore_suja');
    assert.ok(!rodou(amb, 'T1'));
    // desfeito + arquivo NÃO rastreado: segue e roda
    g(amb.wt('T1'), 'checkout', '-q', 'HEAD', '--', 'src/a.txt');
    writeFileSync(join(amb.wt('T1'), 'solto.txt'), 'novo\n');
    const ok = amb.cli(['concluir', 'T1']);
    assert.equal(ok.rc, 0, ok.out + ok.err);
    assert.ok(rodou(amb, 'T1'));
  });

  test('concluir-arvore-suja-arquivo-apagado: rastreado apagado sem commit também é sujo', () => {
    const amb = ambiente({ config: comRapidos([MARCA]) });
    abrirT1(amb);
    amb.commitNaWt('T1', 'src/t1.txt');
    spawnSync('rm', [join(amb.wt('T1'), 'src', 'a.txt')]);
    const r = amb.cli(['concluir', 'T1']);
    assert.equal(r.j.erro, 'arvore_suja');
    assert.ok(!rodou(amb, 'T1'));
  });

  test('concluir-arvore-suja-lista-os-arquivos: até 5 nomes e quantos faltam', () => {
    const amb = ambiente({ config: comRapidos([MARCA]) });
    abrirT1(amb);
    for (let i = 0; i < 7; i++) amb.commitNaWt('T1', `src/m${i}.txt`, 'a\n');
    for (let i = 0; i < 7; i++) writeFileSync(join(amb.wt('T1'), 'src', `m${i}.txt`), 'b\n');
    const r = amb.cli(['concluir', 'T1']);
    assert.equal(r.j.erro, 'arvore_suja');
    assert.equal(r.j.arquivos.length, 7);
    assert.match(r.j.mensagem, /src\/m0\.txt/);
    assert.match(r.j.mensagem, /src\/m4\.txt/);
    assert.ok(!r.j.mensagem.includes('src/m5.txt'));
    assert.match(r.j.mensagem, /mais 2/);
  });

  test('concluir-arvore-suja-5-e-6-arquivos: com 5 lista os 5 sem "e mais"; com 6 lista 5 e diz "e mais 1"', () => {
    const amb = ambiente({ config: comRapidos([MARCA]) });
    abrirT1(amb);
    for (let i = 0; i < 6; i++) amb.commitNaWt('T1', `src/m${i}.txt`, 'a\n');
    for (let i = 0; i < 5; i++) writeFileSync(join(amb.wt('T1'), 'src', `m${i}.txt`), 'b\n');
    const cinco = amb.cli(['concluir', 'T1']);
    assert.equal(cinco.j.erro, 'arvore_suja');
    assert.match(cinco.j.mensagem, /src\/m4\.txt/);
    assert.ok(!/e mais/.test(cinco.j.mensagem), cinco.j.mensagem);
    writeFileSync(join(amb.wt('T1'), 'src', 'm5.txt'), 'b\n');
    const seis = amb.cli(['concluir', 'T1']);
    assert.match(seis.j.mensagem, /e mais 1\b/);
    assert.ok(!seis.j.mensagem.includes('src/m5.txt'));
    assert.match(seis.j.mensagem, /6 arquivo\(s\)/);
  });

  test('concluir-arvore-suja-so-com-a-chave: sem gates.rapidos (ou com a lista vazia) o concluir com árvore suja segue como hoje', () => {
    for (const config of [CONFIG_PADRAO, comRapidos([])]) {
      const amb = ambiente({ config });
      abrirT1(amb);
      amb.commitNaWt('T1', 'src/t1.txt');
      writeFileSync(join(amb.wt('T1'), 'src', 'a.txt'), 'MUDOU\n');
      const r = amb.cli(['concluir', 'T1']);
      assert.equal(r.rc, 0, r.out + r.err);
      assert.ok(!('rapidos' in r.j) && !('aviso' in r.j && JSON.stringify(r.j.aviso).includes('rapido')), JSON.stringify(r.j));
    }
  });

  test('concluir-rapido-lento: comando que dorme além do teto ⇒ rapido_lento, e o processo filho morre', async () => {
    const amb = ambiente({ config: comRapidos([{ nome: 'dorme', cmd: 'echo preparando; sleep 30 & echo $! > "$TMPDIR/neto.pid"; echo $$ > "$TMPDIR/shell.pid"; wait' }]) });
    abrirT1(amb);
    amb.commitNaWt('T1', 'src/t1.txt');
    const antes = foto(amb);
    const t0 = Date.now();
    const r = amb.cli(['concluir', 'T1'], { extra: { GABARITO_RAPIDOS_TETO_MS: '700' } });
    assert.ok(Date.now() - t0 < 20000, 'não esperou o comando inteiro');
    assert.equal(r.rc, 1, r.out + r.err);
    assert.equal(r.j.erro, 'rapido_lento');
    assert.equal(r.j.nome, 'dorme');
    assert.match(r.j.mensagem, /dorme/);
    assert.match(r.j.mensagem, /passou de 0\.7 s/);
    assert.equal(r.j.limite, 'comando');
    assert.equal(r.j.saida, 'preparando');
    assert.match(r.j.mensagem, /\npreparando$/);
    assert.equal(foto(amb), antes);
    assert.ok(!amb.tipos().includes('task.concluida'));
    const tmp = tmpDaTask(amb, 'T1');
    const neto = Number(readFileSync(join(tmp, 'neto.pid'), 'utf8'));
    const shell = Number(readFileSync(join(tmp, 'shell.pid'), 'utf8'));
    assert.ok(await espera(() => !vivo(neto) && !vivo(shell)), 'o shell e o filho dele morreram');
  });

  test('concluir-rapido-lento-no-total: dois comandos abaixo do teto de cada um que somam mais que o total ⇒ rapido_lento no que não coube', () => {
    const amb = ambiente({ config: comRapidos([{ nome: 'um', cmd: 'sleep 0.7' }, { nome: 'dois', cmd: 'sleep 30' }]) });
    abrirT1(amb);
    amb.commitNaWt('T1', 'src/t1.txt');
    const r = amb.cli(['concluir', 'T1'], { extra: { GABARITO_RAPIDOS_TETO_MS: '3000', GABARITO_RAPIDOS_TETO_TOTAL_MS: '1500' } });
    assert.equal(r.j.erro, 'rapido_lento', r.out);
    assert.equal(r.j.nome, 'dois');
    assert.equal(r.j.limite, 'total');
    assert.match(r.j.mensagem, /passou do total de 1\.5 s/);
  });

  test('concluir-rapido-lento-com-setsid (MAJOR 1): descendente fora do grupo com a saída aberta (20 s) ⇒ a recusa sai bem antes dele, e a mensagem não afirma o que não provou', () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'rapidos-setsid-')));
    const pidArq = join(base, 'holder.pid');
    const amb = ambiente({ config: comRapidos([{ nome: 'daemon', cmd: `${comHolder(pidArq)}; echo comecou; sleep 30` }]) });
    abrirT1(amb);
    amb.commitNaWt('T1', 'src/t1.txt');
    const antes = foto(amb);
    try {
      const t0 = Date.now();
      const r = amb.cli(['concluir', 'T1'], { extra: { GABARITO_RAPIDOS_TETO_MS: '1000' } });
      assert.ok(Date.now() - t0 < 12000, `levou ${Date.now() - t0} ms`);
      assert.equal(r.j.erro, 'rapido_lento', r.out + r.err);
      assert.equal(r.j.saida, 'comecou');
      assert.ok(!/encerrado com os filhos/.test(r.j.mensagem), r.j.mensagem);
      assert.match(r.j.mensagem, /setsid/);
      assert.equal(foto(amb), antes);
    } finally { matarHolder(pidArq); }
  });

  test('concluir-sem-rapidos-igual: sem a chave, a saída do concluir é a de hoje em bytes (e igual à da lista vazia)', () => {
    const forma = (config) => {
      const amb = ambiente({ config });
      abrirT1(amb);
      amb.commitNaWt('T1', 'src/t1.txt');
      const r = amb.cli(['concluir', 'T1']);
      assert.equal(r.rc, 0, r.out + r.err);
      return { chaves: Object.keys(r.j), evento: Object.keys(r.j.evento), tipos: amb.tipos() };
    };
    const sem = forma(CONFIG_PADRAO);
    assert.deepEqual(sem.chaves, ['ok', 'evento', 'aviso', 'resultado', 'sha', 'bloqueia', 'proxima', 'relatorio'], 'a saída de hoje');
    assert.deepEqual(sem.evento, ['tipo', 'task', 'sha']);
    assert.deepEqual(forma(comRapidos([])), sem);
  });

  test('concluir-rapido-na-reentrega: --motivo gate também roda', () => {
    const amb = ambiente({ config: comRapidos([LINT]) });
    abrirT1(amb);
    amb.commitNaWt('T1', 'src/t1.txt', 'limpo\n');
    assert.equal(amb.cli(['concluir', 'T1']).rc, 0);
    amb.commitNaWt('T1', 'src/t1.txt', 'ERRO\n', 'fix(GM-10): depois do gate');
    for (const m of ['gate', 'sombra', 'dono']) {
      const antes = foto(amb);
      const r = amb.cli(['concluir', 'T1', '--motivo', m]);
      assert.equal(r.j.erro, 'rapido_vermelho', `${m}: ${r.out}`);
      assert.equal(foto(amb), antes);
    }
    amb.commitNaWt('T1', 'src/t1.txt', 'limpo de novo\n', 'fix(GM-10): lint');
    const ok = amb.cli(['concluir', 'T1', '--motivo', 'gate']);
    assert.equal(ok.rc, 0, ok.out + ok.err);
    assert.equal(amb.eventos().at(-1).dados.motivo, 'gate');
  });

  test('rapidos-do-commit-base: a chave só na árvore de trabalho não roda; a que está no commit roda mesmo apagada da árvore (a fonte é a de gates.suites)', () => {
    const so = ambiente();
    abrirT1(so);
    so.commitNaWt('T1', 'src/t1.txt');
    writeFileSync(join(so.dir, 'harness.config.json'), JSON.stringify(comRapidos([MARCA])));
    assert.equal(so.cli(['concluir', 'T1']).rc, 0);
    assert.ok(!rodou(so, 'T1'), 'a chave que só existe na árvore de trabalho não roda');
    const noCommit = ambiente({ config: comRapidos([MARCA]) });
    abrirT1(noCommit);
    noCommit.commitNaWt('T1', 'src/t1.txt');
    writeFileSync(join(noCommit.dir, 'harness.config.json'), JSON.stringify(CONFIG_PADRAO));
    assert.equal(noCommit.cli(['concluir', 'T1']).rc, 0);
    assert.ok(rodou(noCommit, 'T1'), 'a do commit base roda');
  });

  test('concluir-rapidos-invalidos: lista torta, item sem cmd ou comando vazio ⇒ rapidos_invalidos, nada gravado e nenhum comando roda', () => {
    for (const rapidos of ['lint', { nome: 'x', cmd: 'true' }, [{ nome: 'sem' }], [{ nome: 'vazio', cmd: '  ' }], [MARCA, { nome: 'torto' }], null]) {
      const amb = ambiente({ config: comRapidos(rapidos) });
      abrirT1(amb);
      amb.commitNaWt('T1', 'src/t1.txt');
      const antes = foto(amb);
      const r = amb.cli(['concluir', 'T1']);
      assert.equal(r.rc, 1, `${JSON.stringify(rapidos)} ${r.out}`);
      assert.equal(r.j.erro, 'rapidos_invalidos', JSON.stringify(rapidos));
      assert.match(r.j.mensagem, /gates\.rapidos/);
      assert.equal(foto(amb), antes);
      assert.ok(!rodou(amb, 'T1'));
    }
  });

  test('concluir-rapido-ambiente-sem-redirecao-do-git: o comando não herda GIT_DIR, GIT_WORK_TREE nem GIT_INDEX_FILE do ambiente do concluir', () => {
    const amb = ambiente({ config: comRapidos([{ nome: 'env', cmd: 'echo "${GIT_DIR-ausente}/${GIT_WORK_TREE-ausente}/${GIT_INDEX_FILE-ausente}/${GIT_COMMON_DIR-ausente}" > "$TMPDIR/git-env.txt"' }]) });
    abrirT1(amb);
    amb.commitNaWt('T1', 'src/t1.txt');
    const r = amb.cli(['concluir', 'T1'], { extra: { GIT_DIR: '/nao/existe/.git', GIT_WORK_TREE: '/nao/existe', GIT_INDEX_FILE: '/nao/existe/index', GIT_COMMON_DIR: '/nao/existe/comum' } });
    assert.equal(r.rc, 0, r.out + r.err);
    assert.equal(readFileSync(join(tmpDaTask(amb, 'T1'), 'git-env.txt'), 'utf8').trim(), 'ausente/ausente/ausente/ausente');
  });

  test('concluir-rapido-config-do-commit-base-mesmo-com-commit-da-task: a task que apaga a chave no commit dela não se livra da checagem; a que a acrescenta não a liga', () => {
    const apaga = ambiente({ config: comRapidos([LINT]) });
    abrirT1(apaga);
    apaga.commitNaWt('T1', 'src/t1.txt', 'ERRO\n');
    apaga.commitNaWt('T1', 'harness.config.json', JSON.stringify(CONFIG_PADRAO), 'chore(GM-10): tira o lint');
    assert.equal(apaga.cli(['concluir', 'T1']).j.erro, 'rapido_vermelho', 'a chave do commit base vale');
    const acrescenta = ambiente();
    abrirT1(acrescenta);
    acrescenta.commitNaWt('T1', 'harness.config.json', JSON.stringify(comRapidos([MARCA])), 'chore(GM-10): poe a checagem');
    assert.equal(acrescenta.cli(['concluir', 'T1']).rc, 0);
    assert.ok(!rodou(acrescenta, 'T1'), 'a chave que só existe no commit da task não liga a checagem');
  });

  test('concluir-git-que-falha-nao-vira-limpo: o git do status que falha recusa com a causa, nada grava e nenhum comando roda', () => {
    const amb = ambiente({ config: comRapidos([MARCA]) });
    abrirT1(amb);
    amb.commitNaWt('T1', 'src/t1.txt');
    const antes = foto(amb);
    const r = amb.cli(['concluir', 'T1'], { extra: { GIT_FALHAR: 'diff --name-only' } });
    assert.equal(r.rc, 1, r.out + r.err);
    assert.ok(['git_indisponivel', 'fora_de_repo'].includes(r.j.erro), r.out);
    assert.equal(foto(amb), antes);
    assert.ok(!rodou(amb, 'T1'));
  });

  test('concluir-rapido-que-conserta-o-arquivo (MAJOR 2a): comando que sai 0 mas muda arquivo rastreado ⇒ rapido_mudou_arvore com o nome do arquivo; nada gravado', () => {
    const amb = ambiente({ config: comRapidos([{ nome: 'fix', cmd: 'echo CONSERTADO > src/t1.txt' }]) });
    abrirT1(amb);
    amb.commitNaWt('T1', 'src/t1.txt', 'ERRO\n');
    const antes = foto(amb);
    const r = amb.cli(['concluir', 'T1']);
    assert.equal(r.rc, 1, r.out + r.err);
    assert.equal(r.j.erro, 'rapido_mudou_arvore');
    assert.match(r.j.mensagem, /a checagem mudou arquivo: src\/t1\.txt/);
    assert.match(r.j.mensagem, /faça o commit e repita/);
    assert.deepEqual(r.j.arquivos, ['src/t1.txt']);
    assert.equal(foto(amb), antes);
    assert.ok(!amb.tipos().includes('task.concluida'));
    // com o conserto commitado a mesma checagem passa e grava o sha que ela conferiu
    amb.commitNaWt('T1', 'src/t1.txt', 'CONSERTADO\n', 'fix(GM-10): conserto');
    const ok = amb.cli(['concluir', 'T1']);
    assert.equal(ok.rc, 0, ok.out + ok.err);
    assert.equal(amb.eventos().at(-1).dados.sha, amb.topo('wt/GM-10-T1'));
  });

  test('concluir-head-fora-da-branch (MAJOR 2b): worktree com HEAD destacado em outro commit ⇒ head_fora_da_branch antes de rodar; sem gates.rapidos segue igual', () => {
    const amb = ambiente({ config: comRapidos([MARCA]) });
    abrirT1(amb);
    amb.commitNaWt('T1', 'src/t1.txt', 'ERRO\n');
    amb.commitNaWt('T1', 'src/t1.txt', 'limpo\n', 'fix(GM-10): limpo');
    g(amb.wt('T1'), 'checkout', '-q', '--detach', 'HEAD~1');
    const antes = foto(amb);
    const r = amb.cli(['concluir', 'T1']);
    assert.equal(r.rc, 1, r.out + r.err);
    assert.equal(r.j.erro, 'head_fora_da_branch');
    assert.match(r.j.mensagem, /não é o commit da branch/);
    assert.equal(foto(amb), antes);
    assert.ok(!rodou(amb, 'T1'));
    // sem a chave o concluir de hoje: HEAD destacado não recusa
    const sem = ambiente();
    abrirT1(sem);
    sem.commitNaWt('T1', 'src/t1.txt', 'ERRO\n');
    sem.commitNaWt('T1', 'src/t1.txt', 'limpo\n', 'fix(GM-10): limpo');
    g(sem.wt('T1'), 'checkout', '-q', '--detach', 'HEAD~1');
    writeFileSync(join(sem.wt('T1'), 'src', 'a.txt'), 'SUJO\n');
    const ok = sem.cli(['concluir', 'T1']);
    assert.equal(ok.rc, 0, ok.out + ok.err);
    assert.equal(sem.eventos().at(-1).dados.sha, sem.topo('wt/GM-10-T1'));
  });

  test('concluir-rapido-move-o-commit (MAJOR 2c): comando que commita, destaca o HEAD ou move a branch ⇒ rapido_mudou_arvore; nada gravado', () => {
    for (const [nome, cmd] of [
      ['commita', 'git commit -q --allow-empty -m "feito pela checagem"'],
      ['destaca', 'git checkout -q --detach HEAD~1'],
      ['move-so-a-branch', 'git checkout -q --detach && git update-ref refs/heads/wt/GM-10-T1 HEAD~1'],
    ]) {
      const amb = ambiente({ config: comRapidos([{ nome, cmd }]) });
      abrirT1(amb);
      amb.commitNaWt('T1', 'src/t1.txt', 'a\n');
      amb.commitNaWt('T1', 'src/t1.txt', 'b\n', 'fix(GM-10): b');
      const antes = foto(amb);
      const r = amb.cli(['concluir', 'T1']);
      assert.equal(r.j?.erro, 'rapido_mudou_arvore', `${nome}: ${r.out}${r.err}`);
      assert.match(r.j.mensagem, /a checagem mudou o commit de T1/);
      assert.equal(foto(amb), antes, nome);
    }
  });

  test('concluir-rapidos-config-ilegivel (MINOR): JSON quebrado no commit base ou git que falha ao lê-lo recusa com a causa; arquivo ausente no commit segue sem checagem', () => {
    const quebrado = ambiente({ config: comRapidos([MARCA]) });
    abrirT1(quebrado);
    quebrado.commitNaWt('T1', 'src/t1.txt');
    writeFileSync(join(quebrado.dir, 'harness.config.json'), '{ quebrado');
    g(quebrado.dir, 'add', 'harness.config.json');
    g(quebrado.dir, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'chore: config quebrada');
    const antes = foto(quebrado);
    const r = quebrado.cli(['concluir', 'T1']);
    assert.equal(r.rc, 1, r.out + r.err);
    assert.equal(r.j.erro, 'config_ilegivel');
    assert.match(r.j.mensagem, /não é JSON válido/);
    assert.equal(foto(quebrado), antes);
    assert.ok(!rodou(quebrado, 'T1'));
    // JSON que não é objeto
    writeFileSync(join(quebrado.dir, 'harness.config.json'), '[1]');
    g(quebrado.dir, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-am', 'chore: config lista');
    const lista = quebrado.cli(['concluir', 'T1']);
    assert.equal(lista.j.erro, 'config_ilegivel');
    assert.match(lista.j.mensagem, /não é um objeto/);
    // arquivo ausente no commit: sem checagem (não é falha)
    const ausente = ambiente({ config: comRapidos([MARCA]) });
    abrirT1(ausente);
    ausente.commitNaWt('T1', 'src/t1.txt');
    g(ausente.dir, 'rm', '-q', 'harness.config.json');
    g(ausente.dir, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'chore: sem config');
    const sem = ausente.cli(['concluir', 'T1']);
    assert.equal(sem.rc, 0, sem.out + sem.err);
    assert.ok(!rodou(ausente, 'T1'));
    // git que falha em cada leitura
    for (const falhar of ['ls-tree', 'show HEAD:harness.config.json']) {
      const amb = ambiente({ config: comRapidos([MARCA]) });
      abrirT1(amb);
      amb.commitNaWt('T1', 'src/t1.txt');
      const f = amb.cli(['concluir', 'T1'], { extra: { GIT_FALHAR: falhar } });
      assert.ok(['git_indisponivel', 'fora_de_repo'].includes(f.j?.erro), `${falhar}: ${f.out}${f.err}`);
      assert.ok(!rodou(amb, 'T1'));
    }
  });

  test('concluir-recusas-do-diario-antes-de-rodar (MINOR): concluir sem iniciar ⇒ transicao_invalida e sha_igual ⇒ sha_igual, sem rodar a checagem (nem o lint vermelho mascara o motivo)', () => {
    const sem = ambiente({ config: comRapidos([LINT, MARCA]) });
    for (const a of [['abrir', 'T1']]) assert.equal(sem.cli(a).rc, 0);
    sem.commitNaWt('T1', 'src/t1.txt', 'ERRO\n');
    const r = sem.cli(['concluir', 'T1']);
    assert.equal(r.j.erro, 'transicao_invalida', r.out);
    assert.ok(!rodou(sem, 'T1'));
    const amb = ambiente({ config: comRapidos([MARCA]) });
    abrirT1(amb);
    amb.commitNaWt('T1', 'src/t1.txt');
    assert.equal(amb.cli(['concluir', 'T1']).rc, 0);
    assert.equal(readFileSync(join(tmpDaTask(amb, 'T1'), 'rodou.log'), 'utf8'), 'rodou\n');
    assert.equal(amb.cli(['iniciar', 'T1', 'revisor']).rc, 0);
    writeFileSync(join(amb.wt('T1'), '.tmp-gabarito', 'review-r1.md'), '- MAJOR 1: x\n');
    assert.equal(amb.cli(['veredito', 'T1', 'REPROVADO', '1', '0', '1']).rc, 0);
    assert.equal(amb.cli(['iniciar', 'T1', 'correcao']).rc, 0);
    const igual = amb.cli(['concluir', 'T1']);
    assert.equal(igual.j.erro, 'sha_igual', igual.out);
    assert.equal(readFileSync(join(tmpDaTask(amb, 'T1'), 'rodou.log'), 'utf8'), 'rodou\n', 'a checagem não rodou de novo');
  });

  test('concluir-arvore-suja-submodulo-nao-rastreado (MINOR): arquivo não rastreado dentro de submódulo não recusa', () => {
    const amb = ambiente({ config: comRapidos([MARCA]) });
    abrirT1(amb);
    const sub = realpathSync(mkdtempSync(join(tmpdir(), 'rapidos-sub-')));
    g(sub, 'init', '-q');
    writeFileSync(join(sub, 'f.txt'), 'x\n');
    g(sub, 'add', 'f.txt');
    g(sub, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'sub');
    g(amb.wt('T1'), '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub, 'modsub');
    g(amb.wt('T1'), '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'feat(GM-10): submodulo');
    writeFileSync(join(amb.wt('T1'), 'modsub', 'solto.txt'), 'novo\n');
    const r = amb.cli(['concluir', 'T1']);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.ok(rodou(amb, 'T1'));
  });

  test('concluir-rapido-uma-linha-enorme (MINOR): 1 linha de 500 KB ⇒ a recusa mostra só o fim, em até 4 KB, e a saída do concluir é pequena', () => {
    const amb = ambiente({ config: comRapidos([{ nome: 'min', cmd: 'head -c 500000 /dev/zero | tr "\\0" x; printf FIM; exit 1' }]) });
    abrirT1(amb);
    amb.commitNaWt('T1', 'src/t1.txt');
    const r = amb.cli(['concluir', 'T1']);
    assert.equal(r.j.erro, 'rapido_vermelho', r.out.slice(0, 200));
    assert.ok(r.j.saida.endsWith('xxxFIM'));
    assert.ok(Buffer.byteLength(r.j.saida) <= BYTES_MOSTRADOS, String(r.j.saida.length));
    assert.ok(r.out.length < 3 * (BYTES_MOSTRADOS + 1000), `saída do concluir: ${r.out.length}`);
  });

  test('concluir-rapidos-cwd-no-item (MINOR): item com cwd ⇒ rapidos_invalidos com o nome do item; nada roda nem grava', () => {
    const amb = ambiente({ config: comRapidos([{ nome: 'lint', cmd: 'true', cwd: 'sub' }]) });
    abrirT1(amb);
    amb.commitNaWt('T1', 'src/t1.txt');
    const antes = foto(amb);
    const r = amb.cli(['concluir', 'T1']);
    assert.equal(r.j.erro, 'rapidos_invalidos', r.out);
    assert.match(r.j.mensagem, /gates\.rapidos "lint": o campo cwd não vale/);
    assert.equal(foto(amb), antes);
  });

  test('issue-153-lint-antes-do-review: o relato (1 erro de lint de 1 linha) ⇒ o concluir recusa e o revisor não é despachado', () => {
    const amb = ambiente({ config: comRapidos([LINT]) });
    abrirT1(amb);
    amb.commitNaWt('T1', 'src/t1.txt', 'ERRO\n');
    assert.equal(amb.cli(['concluir', 'T1']).j.erro, 'rapido_vermelho');
    const antes = foto(amb);
    const rev = amb.cli(['iniciar', 'T1', 'revisor']);
    assert.notEqual(rev.rc, 0, 'sem task.concluida o revisor não abre');
    assert.equal(foto(amb), antes);
    assert.ok(!amb.eventos().some((e) => e.tipo === 'task.iniciada' && e.dados?.papel === 'revisor'));
    const prox = amb.cli(['proxima']);
    assert.equal(prox.rc, 0, prox.out + prox.err);
    assert.ok(!(prox.j.acao.itens ?? []).some((i) => i.papel === 'revisor'), `o revisor da T1 não é despachado: ${JSON.stringify(prox.j.acao)}`);
    // controle: com o lint verde e o commit feito, o mesmo `proxima` despacha o revisor da T1
    amb.commitNaWt('T1', 'src/t1.txt', 'limpo\n', 'fix(GM-10): lint');
    assert.equal(amb.cli(['concluir', 'T1']).rc, 0);
    const depois = amb.cli(['proxima']);
    assert.ok((depois.j.acao.itens ?? []).some((i) => i.task === 'T1' && i.papel === 'revisor'), JSON.stringify(depois.j.acao));
  });
});

describe('lib/rapidos', () => {
  const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), 'rapidos-')));
  const env = () => ({ PATH: process.env.PATH });

  test('tetos: 60 s por comando e 90 s no total; a variável só baixa', () => {
    assert.equal(TETO_CMD_MS, 60000);
    assert.equal(TETO_TOTAL_MS, 90000);
    assert.deepEqual(tetosDoAmbiente({}), { cmd: 60000, total: 90000 });
    assert.deepEqual(tetosDoAmbiente({ GABARITO_RAPIDOS_TETO_MS: '500', GABARITO_RAPIDOS_TETO_TOTAL_MS: '800' }), { cmd: 500, total: 800 });
    for (const v of ['0', '-5', 'abc', '', '1.5', '1e9', '999999', '0500']) {
      assert.deepEqual(tetosDoAmbiente({ GABARITO_RAPIDOS_TETO_MS: v, GABARITO_RAPIDOS_TETO_TOTAL_MS: v }), { cmd: 60000, total: 90000 }, `valor ${v}`);
    }
    assert.deepEqual(tetosDoAmbiente({ GABARITO_RAPIDOS_TETO_MS: '60001', GABARITO_RAPIDOS_TETO_TOTAL_MS: '60001' }), { cmd: 60000, total: 60001 });
    assert.equal(tetosDoAmbiente({ GABARITO_RAPIDOS_TETO_MS: '60000' }).cmd, 60000);
    assert.equal(tetosDoAmbiente({ GABARITO_RAPIDOS_TETO_TOTAL_MS: '90000' }).total, 90000);
    assert.equal(tetosDoAmbiente({ GABARITO_RAPIDOS_TETO_TOTAL_MS: '90001' }).total, 90000);
  });

  test('rapidosDaConfig: ausente e vazia não rodam nada; lista torta e item sem cmd dão erro; o resto da suíte (cwd, recursos) não entra', () => {
    assert.deepEqual(rapidosDaConfig({}), { rapidos: [], erros: [] });
    assert.deepEqual(rapidosDaConfig(undefined), { rapidos: [], erros: [] });
    assert.deepEqual(rapidosDaConfig({ gates: {} }), { rapidos: [], erros: [] });
    assert.deepEqual(rapidosDaConfig({ gates: { rapidos: [] } }), { rapidos: [], erros: [] });
    assert.deepEqual(rapidosDaConfig({ gates: { rapidos: [{ nome: 'a', cmd: 'x', recursos: [] }] } }), { rapidos: [{ nome: 'a', cmd: 'x' }], erros: [] });
    const comCwd = rapidosDaConfig({ gates: { rapidos: [{ nome: 'a', cmd: 'x' }, { nome: 'b', cmd: 'y', cwd: 'sub' }, { cmd: 'z', cwd: '.' }] } });
    assert.equal(comCwd.erros.length, 2, comCwd.erros.join('|'));
    assert.match(comCwd.erros[0], /^gates\.rapidos "b": o campo cwd não vale/);
    assert.match(comCwd.erros[1], /^gates\.rapidos "suite-3": o campo cwd não vale/);
    assert.deepEqual(rapidosDaConfig({ gates: { rapidos: ['y'] } }).rapidos, [{ nome: 'suite-1', cmd: 'y' }]);
    for (const torta of ['x', {}, null, 0, [{ nome: 'a' }], [{ cmd: '' }]]) {
      const r = rapidosDaConfig({ gates: { rapidos: torta } });
      assert.ok(r.erros.length > 0, JSON.stringify(torta));
      assert.ok(r.erros.every((e) => e.startsWith('gates.rapidos')), r.erros.join('|'));
    }
  });

  test('fimDaSaida: as últimas n linhas não vazias, sem cor', () => {
    assert.equal(fimDaSaida('a\n\nb\n\n'), 'a\nb');
    assert.equal(fimDaSaida('1\n2\n3\n4', 2), '3\n4');
    assert.equal(fimDaSaida('\u001b[31mvermelho\u001b[0m\r\nfim\r\n'), 'vermelho\nfim');
    const cem = Array.from({ length: 100 }, (_, i) => `l${i + 1}`).join('\n');
    assert.equal(fimDaSaida(cem).split('\n').length, 40);
  });

  test('rodarRapidos: vermelho com o rc, verde com a lista, e o grupo morre no tempo estourado', async () => {
    const cwd = tmp();
    assert.deepEqual(await rodarRapidos({ rapidos: [], cwd, env: env() }), { ok: true, rodados: [] });
    const v = await rodarRapidos({ rapidos: [{ nome: 'a', cmd: 'true' }, { nome: 'b', cmd: 'echo oi; exit 7' }, { nome: 'c', cmd: 'true' }], cwd, env: env(), tetos: { cmd: 5000, total: 5000 } });
    assert.equal(v.ok, false);
    assert.equal(v.motivo, 'vermelho');
    assert.equal(v.nome, 'b');
    assert.equal(v.rc, 7);
    assert.equal(v.saida, 'oi');
    const verde = await rodarRapidos({ rapidos: [{ nome: 'a', cmd: 'true' }, { nome: 'b', cmd: 'true' }], cwd, env: env(), tetos: { cmd: 5000, total: 5000 } });
    assert.deepEqual(verde, { ok: true, rodados: ['a', 'b'] });
    // o comando que sobra em segundo plano depois de sair verde não fica vivo
    const pidArq = join(cwd, 'solto.pid');
    const solto = await rodarRapidos({ rapidos: [{ nome: 's', cmd: `sleep 30 & echo $! > ${pidArq}` }], cwd, env: env(), tetos: { cmd: 3000, total: 3000 } });
    assert.equal(solto.ok, true, JSON.stringify(solto));
    assert.ok(await espera(() => !vivo(Number(readFileSync(pidArq, 'utf8')))));
    const lento = await rodarRapidos({ rapidos: [{ nome: 'l', cmd: 'echo antes; sleep 30' }], cwd, env: env(), tetos: { cmd: 300, total: 5000 } });
    assert.equal(lento.motivo, 'lento');
    assert.equal(lento.limite, 'comando');
    assert.equal(lento.saida, 'antes');
  });

  test('rodarRapidos: a saída acima de 256 KB guarda o FIM (onde o erro está), nunca o começo', async () => {
    const r = await rodarRapidos({ rapidos: [{ nome: 'g', cmd: 'i=1; while [ $i -le 60000 ]; do echo "linha-numero-$i"; i=$((i+1)); done; exit 1' }], cwd: tmp(), env: env(), tetos: { cmd: 20000, total: 20000 } });
    assert.equal(r.motivo, 'vermelho');
    const linhas = r.saida.split('\n');
    assert.equal(linhas.at(-1), 'linha-numero-60000');
    assert.equal(linhas.length, 40);
  });

  test('rodarRapidos: o teto vale o que diz (morre entre o teto e o dobro dele; o que cabe no teto e passa da metade dele passa)', async () => {
    const r = await rodarRapidos({ rapidos: [{ nome: 'meio', cmd: 'sleep 0.3' }], cwd: tmp(), env: env(), tetos: { cmd: 200, total: 5000 } });
    assert.equal(r.motivo, 'lento');
    assert.equal(r.limite, 'comando');
    const cabe = await rodarRapidos({ rapidos: [{ nome: 'cabe', cmd: 'sleep 0.6' }], cwd: tmp(), env: env(), tetos: { cmd: 1000, total: 5000 } });
    assert.equal(cabe.ok, true);
  });

  test('rodarRapidos: pasta que não existe não vira verde: vermelho com a causa', async () => {
    const r = await rodarRapidos({ rapidos: [{ nome: 'x', cmd: 'true' }], cwd: join(tmp(), 'nao-existe'), env: env(), tetos: { cmd: 5000, total: 5000 } });
    assert.equal(r.ok, false);
    assert.equal(r.motivo, 'vermelho');
    assert.match(r.saida, /não executou/);
  });

  test('rodarRapidos: o total é o que resta, e sem sobra o próximo nem começa', async () => {
    const cwd = tmp();
    let t = 0;
    const marca = join(cwd, 'rodou-b');
    const r = await rodarRapidos({ rapidos: [{ nome: 'a', cmd: 'true' }, { nome: 'b', cmd: `touch ${marca}` }], cwd, env: env(), tetos: { cmd: 1000, total: 1000 }, agora: () => (t += 600) });
    // 1ª leitura: início; 2ª: resta 400 para o 1º (cabe); 3ª: resta -200 ⇒ o 2º nem começa
    assert.equal(r.ok, false);
    assert.equal(r.motivo, 'lento');
    assert.equal(r.nome, 'b');
    assert.equal(r.limite, 'total');
    assert.ok(!existsSync(marca));
    // resta exatamente 0 também não começa: numa pasta que não existe, o comando que começasse daria `vermelho` (não executou), e o que nem começa dá `lento`
    let u = 0;
    const zero = await rodarRapidos({ rapidos: [{ nome: 'a', cmd: 'true' }], cwd: join(cwd, 'nao-existe'), env: env(), tetos: { cmd: 1000, total: 500 }, agora: () => (u += 500) });
    assert.equal(zero.motivo, 'lento');
    assert.equal(zero.limite, 'total');
    // a janela do 1º vale o que resta quando é menor que o teto do comando
    let w = 0;
    const apertado = await rodarRapidos({ rapidos: [{ nome: 'a', cmd: 'sleep 30' }], cwd, env: env(), tetos: { cmd: 20000, total: 20000 }, agora: () => { w += 19700; return w; } });
    assert.equal(apertado.motivo, 'lento');
    assert.equal(apertado.limite, 'total');
  });

  test('rodarRapidos: o descendente fora do grupo (setsid) que segura a saída não segura a resposta (MAJOR 1): exit 0, exit 3 e estouro respondem bem antes dos 20 s dele', async () => {
    const cwd = tmp();
    const pidArq = join(cwd, 'holder.pid');
    try {
      let t0 = Date.now();
      const ok = await rodarRapidos({ rapidos: [{ nome: 'h', cmd: `${comHolder(pidArq)}; echo verde` }], cwd, env: env(), tetos: { cmd: 30000, total: 30000 } });
      assert.equal(ok.ok, true, JSON.stringify(ok));
      assert.ok(Date.now() - t0 < 10000, `exit 0: ${Date.now() - t0} ms`);
      matarHolder(pidArq);
      t0 = Date.now();
      const verm = await rodarRapidos({ rapidos: [{ nome: 'h', cmd: `${comHolder(pidArq)}; echo fim-que-chegou; exit 3` }], cwd, env: env(), tetos: { cmd: 30000, total: 30000 } });
      assert.equal(verm.motivo, 'vermelho');
      assert.equal(verm.rc, 3);
      assert.equal(verm.saida, 'fim-que-chegou', 'o fim da saída que já chegou não se perde');
      assert.ok(Date.now() - t0 < 10000, `exit 3: ${Date.now() - t0} ms`);
      matarHolder(pidArq);
      t0 = Date.now();
      const lento = await rodarRapidos({ rapidos: [{ nome: 'h', cmd: `${comHolder(pidArq)}; echo comecou; sleep 30` }], cwd, env: env(), tetos: { cmd: 500, total: 30000 } });
      assert.equal(lento.motivo, 'lento');
      assert.equal(lento.limite, 'comando');
      assert.equal(lento.saida, 'comecou');
      assert.ok(Date.now() - t0 < 10000, `estouro: ${Date.now() - t0} ms`);
    } finally { matarHolder(pidArq); }
  });

  test('rodarRapidos: SIGTERM e SIGINT no processo que chama matam o grupo do comando (MINOR) e o processo sai pelo sinal; os ouvintes não ficam depois de uma checagem normal', async () => {
    const base = tmp();
    const lib = pathToFileURL(join(import.meta.dirname, '..', 'lib', 'rapidos.mjs')).href;
    for (const sinal of ['SIGTERM', 'SIGINT']) {
      const pidArq = join(base, `${sinal}.pid`);
      const script = join(base, `${sinal}.mjs`);
      writeFileSync(script, `import { rodarRapidos } from '${lib}';\nawait rodarRapidos({ rapidos: [{ nome: 'x', cmd: 'echo $$ > ${pidArq}; sleep 30' }], cwd: '${base}', env: { PATH: process.env.PATH }, tetos: { cmd: 60000, total: 60000 } });\n`);
      const proc = spawn(process.execPath, [script], { stdio: 'ignore' });
      const saiu = new Promise((resolve) => proc.on('exit', (code, s) => resolve({ code, s })));
      try {
        assert.ok(await espera(() => existsSync(pidArq) && readFileSync(pidArq, 'utf8').trim() !== ''), 'o comando começou');
        const shell = Number(readFileSync(pidArq, 'utf8'));
        proc.kill(sinal);
        const r = await Promise.race([saiu, new Promise((resolve) => setTimeout(() => resolve({ s: 'sem-saida-em-8-s' }), 8000))]);
        assert.equal(r.s, sinal, 'o processo sai pelo sinal');
        assert.ok(await espera(() => !vivo(shell)), `o grupo do comando morreu (${sinal}); processo ${shell}, ${estadoDoProcesso(shell)}`);
      } finally { proc.kill('SIGKILL'); try { process.kill(-Number(readFileSync(pidArq, 'utf8')), 'SIGKILL'); } catch { /* já morreu */ } }
    }
    const antes = [process.listenerCount('SIGTERM'), process.listenerCount('SIGINT')];
    await rodarRapidos({ rapidos: [{ nome: 'a', cmd: 'true' }, { nome: 'b', cmd: 'exit 2' }], cwd: base, env: env(), tetos: { cmd: 5000, total: 5000 } });
    assert.deepEqual([process.listenerCount('SIGTERM'), process.listenerCount('SIGINT')], antes, 'nenhum ouvinte de sinal sobra');
  });

  // GM-37 T11 (REQ-GAT-5): o relógio do teto e os sinais. Nada aqui espera por prazo de parede: o teto corre em relógio controlado (só `setTimeout` é simulado) e os eventos têm ordem fixa.
  const proximo = () => new Promise((resolve) => setImmediate(resolve));
  const ate = async (cond) => { while (!cond()) await proximo(); };
  const lerPid = (arq) => { try { return readFileSync(arq, 'utf8').trim(); } catch { return ''; } };

  for (const [nome, fim, confere] of [
    ['rc 0 passa', 'exit 0', (r) => r.ok === true],
    ['rc 3 é vermelho com o rc', 'exit 3', (r) => r.ok === false && r.motivo === 'vermelho' && r.rc === 3],
    ['morto por sinal é vermelho com o sinal', 'kill -TERM $$', (r) => r.ok === false && r.motivo === 'vermelho' && r.sinal === 'SIGTERM' && r.rc === undefined],
  ]) {
    test(`rapido-que-saiu-a-tempo-nao-e-lento: ${nome} mesmo com o teto vencendo na graça, com descendente segurando a saída`, async (t) => {
      const pidArq = join(tmp(), 'holder.pid');
      const matou = [];
      const real = process.kill;
      t.mock.method(process, 'kill', (pid, sinal) => { matou.push(pid); return real.call(process, pid, sinal); });
      t.mock.timers.enable({ apis: ['setTimeout'] });
      try {
        // teto de 300 ms (relógio simulado); o exit arma a graça de 500 ms depois do instante simulado 0: o teto cai DENTRO da graça
        const p = rodarRapidos({ rapidos: [{ nome: 'h', cmd: `${comHolder(pidArq)}; ${fim}` }], cwd: tmp(), env: env(), tetos: { cmd: 300, total: 100000 } });
        await ate(() => matou.some((x) => x < 0)); // o `exit` do comando já foi tratado (o kill do grupo é a 1ª coisa dele)
        t.mock.timers.tick(300);
        t.mock.timers.tick(200);
        const r = await p;
        assert.ok(confere(r), `o comando saiu antes do teto e a resposta devia ser a dele; veio ${JSON.stringify(r)}`);
      } finally { t.mock.timers.reset(); matarHolder(pidArq); }
    });
  }

  test('rapido-que-estourou-segue-lento: o teto vence antes do exit ⇒ lento, com o limite do comando e o fim da saída', async (t) => {
    const base = tmp();
    const pidArq = join(base, 'cmd.pid');
    t.mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const p = rodarRapidos({ rapidos: [{ nome: 'l', cmd: `echo $$ > ${pidArq}; echo comecou; sleep 5` }], cwd: base, env: env(), tetos: { cmd: 300, total: 100000 } });
      await ate(() => lerPid(pidArq) !== '');
      t.mock.timers.tick(300);
      const r = await p;
      assert.equal(r.motivo, 'lento', `o teto venceu com o comando ainda rodando; veio ${JSON.stringify(r)}`);
      assert.equal(r.limite, 'comando');
    } finally { t.mock.timers.reset(); try { process.kill(-Number(lerPid(pidArq)), 'SIGKILL'); } catch { /* já morreu */ } }
  });

  for (const sinal of ['SIGINT', 'SIGTERM']) {
    test(`rapido-sinal-logo-depois-do-spawn: ${sinal} com process.on atrasado por --import ⇒ o processo sai pelo sinal e o grupo morre`, async () => {
      const base = tmp();
      const pidArq = join(base, `${sinal}.pid`);
      const lib = pathToFileURL(join(import.meta.dirname, '..', 'lib', 'rapidos.mjs')).href;
      const atraso = join(base, 'atraso.mjs');
      const script = join(base, 'chama.mjs');
      // registrar ouvinte de sinal é lento (400 ms de bloqueio ANTES de valer): quem registra depois do spawn deixa o processo sem ouvinte enquanto o comando já roda
      writeFileSync(atraso, "const on = process.on;\nprocess.on = function (ev, ...a) { if (ev === 'SIGINT' || ev === 'SIGTERM') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400); return on.call(this, ev, ...a); };\n");
      writeFileSync(script, `import { rodarRapidos } from '${lib}';\nawait rodarRapidos({ rapidos: [{ nome: 'x', cmd: 'echo $$ > ${pidArq}; sleep 30' }], cwd: '${base}', env: { PATH: process.env.PATH }, tetos: { cmd: 60000, total: 60000 } });\n`);
      let corte;
      const proc = spawn(process.execPath, ['--import', pathToFileURL(atraso).href, script], { stdio: 'ignore' });
      const saiu = new Promise((resolve) => proc.on('exit', (code, s) => resolve({ code, s })));
      try {
        assert.ok(await espera(() => lerPid(pidArq) !== '', 15000), 'o comando começou');
        const shell = Number(lerPid(pidArq));
        proc.kill(sinal);
        const r = await Promise.race([saiu, new Promise((resolve) => { corte = setTimeout(() => resolve({ s: 'sem-saida-em-15-s' }), 15000); })]);
        assert.equal(r.s, sinal, `o processo sai pelo sinal (saiu com ${JSON.stringify(r)})`);
        assert.ok(await espera(() => !vivo(shell)), `o grupo do comando morreu (${sinal}); processo ${shell}, ${estadoDoProcesso(shell)}`);
      } finally { clearTimeout(corte); proc.kill('SIGKILL'); try { process.kill(-Number(lerPid(pidArq)), 'SIGKILL'); } catch { /* já morreu */ } }
    });
  }

  const ouvintes = () => [process.listenerCount('SIGINT'), process.listenerCount('SIGTERM')];
  test('rapido-ouvinte-nao-sobra: spawn que lança (comando com NUL) não deixa ouvinte de sinal', async () => {
    const antes = ouvintes();
    const r = await rodarRapidos({ rapidos: [{ nome: 'nul', cmd: 'echo a\0b' }], cwd: tmp(), env: env(), tetos: { cmd: 5000, total: 5000 } });
    assert.equal(r.motivo, 'vermelho');
    assert.match(r.saida, /não executou/);
    assert.deepEqual(ouvintes(), antes, 'nenhum ouvinte de SIGINT/SIGTERM sobra depois do spawn que lança');
  });
  test('rapido-ouvinte-nao-sobra: pasta inexistente (evento error, sem pid) não deixa ouvinte de sinal', async () => {
    const antes = ouvintes();
    const r = await rodarRapidos({ rapidos: [{ nome: 'x', cmd: 'true' }], cwd: join(tmp(), 'nao-existe'), env: env(), tetos: { cmd: 5000, total: 5000 } });
    assert.equal(r.motivo, 'vermelho');
    assert.match(r.saida, /não executou/);
    assert.deepEqual(ouvintes(), antes, 'nenhum ouvinte de SIGINT/SIGTERM sobra depois do evento error');
  });
  test('rapido-teto-nao-sobra: depois da resposta (verde e vermelho) o relógio do teto não fica armado', async () => {
    const armados = () => process.getActiveResourcesInfo().filter((x) => x === 'Timeout').length;
    const antes = armados();
    for (const [cmd, cwd] of [['true', tmp()], ['exit 3', tmp()], ['true', join(tmp(), 'nao-existe')]]) {
      await rodarRapidos({ rapidos: [{ nome: 'v', cmd }], cwd, env: env(), tetos: { cmd: 50000, total: 50000 } });
      assert.equal(armados(), antes, `${cmd} em ${cwd.endsWith('nao-existe') ? 'pasta inexistente' : 'pasta normal'}: sobrou relógio armado depois da resposta`);
    }
  });
  test('rapido-ouvinte-nao-sobra: checagem normal (verde) não deixa ouvinte de sinal', async () => {
    const antes = ouvintes();
    const r = await rodarRapidos({ rapidos: [{ nome: 'v', cmd: 'true' }], cwd: tmp(), env: env(), tetos: { cmd: 5000, total: 5000 } });
    assert.equal(r.ok, true);
    assert.deepEqual(ouvintes(), antes, 'nenhum ouvinte de SIGINT/SIGTERM sobra depois da checagem normal');
  });

  test('fimDaSaida: no máximo 4 KB do fim, mesmo numa linha só, sem cortar acento ao meio', () => {
    assert.equal(BYTES_MOSTRADOS, 4096);
    const f = fimDaSaida(`${'x'.repeat(100000)}FIM`);
    assert.equal(f.length, BYTES_MOSTRADOS);
    assert.ok(f.endsWith('xFIM'));
    const acento = fimDaSaida(`${'é'.repeat(5000)}FIM`);
    assert.ok(Buffer.byteLength(acento) <= BYTES_MOSTRADOS);
    assert.ok(!acento.includes('\uFFFD'));
    assert.ok(acento.endsWith('éFIM'));
    assert.equal(fimDaSaida('x'.repeat(BYTES_MOSTRADOS)).length, BYTES_MOSTRADOS, 'no limite não corta');
  });
});
