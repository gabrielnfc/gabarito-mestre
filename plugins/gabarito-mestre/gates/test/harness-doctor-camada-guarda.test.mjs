/** Testes do harness-doctor — T6 camada de guarda. Cabeçalho (mutações prescritas) e helpers em _doctor-helpers.mjs. */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, symlinkSync, utimesSync, copyFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import * as doctor from '../scripts/harness-doctor.mjs';
import * as onboarding from '../scripts/onboarding-config.mjs';
import { lerConfigOrigin } from '../lib/config.mjs';
import {
  textoDeRefsOrigem, AVISO_SEM_CONFIG_NA_ORIGEM, AVISO_CONFIG_INVALIDA_NA_ORIGEM, MOTIVO_SEM_CONFIG_NA_ORIGEM, avisoSemRemoto,
  NAO_CONFERIDO_GIT, NAO_CONFERIDO_SEM_FERRAMENTA, NAO_CONFERIDO_FERRAMENTA_FALHOU,
} from '../scripts/cartao-sessao.mjs';
const DENY_GUARDA = onboarding.DENY_GUARDA ?? [];
import { repo, agents, SCRIPT, git, repoComGit, AGORA, horasAtras, hb, CFG_GUARDA, camada, arq, repoComOrigin, ARQ_DIARIO, heartbeatLocal } from './_doctor-helpers.mjs';

describe('T6 doctor — camada de guarda (REQ-INF-2)', () => {
  const cfg = { 'harness.config.json': JSON.stringify(CFG_GUARDA) };

  test('doctor-camada-ativa: marcador local + linha do diário há 2 h ⇒ ativa, heartbeatHa 2, fonte local', () => {
    const dir = repo({ ...cfg });
    heartbeatLocal(dir, 2);
    const c = camada(dir);
    assert.equal(c.estado, 'ativa');
    assert.equal(c.heartbeatHa, 2);
    assert.equal(c.fonte, 'local');
    assert.equal(c.divergente, false);
  });

  test('doctor-camada-ativa: vale o ts do MARCADOR, não outro heartbeat qualquer do mesmo arquivo', () => {
    const dir = repo({ ...cfg });
    heartbeatLocal(dir, 3, { linhas: [hb(horasAtras(9)), hb(horasAtras(1), { sessao: 'outra' })] });
    assert.equal(camada(dir).heartbeatHa, 3);
  });

  test('doctor-heartbeat-25h: 24 h exatas ainda é ativa; 25 h é configurada com o heartbeatHa local', () => {
    const exato = repo({ ...cfg });
    heartbeatLocal(exato, 24);
    assert.equal(camada(exato).estado, 'ativa');
    const velho = repo({ ...cfg });
    heartbeatLocal(velho, 25);
    assert.equal(camada(velho).estado, 'configurada');
    assert.equal(camada(velho).heartbeatHa, 25);
    const dias = repo({ ...cfg });
    heartbeatLocal(dias, 24 * 8);
    assert.equal(camada(dias).estado, 'configurada');
    const sem = repo({ ...cfg });
    assert.equal(camada(sem).estado, 'configurada');
    assert.equal(camada(sem).heartbeatHa, null);
  });

  test('doctor-heartbeat-clonado-nao-ativa: diário versionado de outro autor há 20 h, sem marcador ⇒ configurada, com anotação', () => {
    const dir = repo({ ...cfg, [ARQ_DIARIO]: `${hb(horasAtras(20), { autor: 'outro@exemplo.com' })}\n` });
    const c = camada(dir);
    assert.equal(c.estado, 'configurada');
    assert.equal(c.heartbeatHa, null);
    assert.deepEqual(c.diario, { ha: 20, autor: 'outro@exemplo.com' });
    const antigo = repo({ ...cfg, [ARQ_DIARIO]: `${hb(horasAtras(24 * 8))}\n` });
    assert.equal(camada(antigo).diario, null, 'a anotação vale até 7 d');
  });

  test('doctor-heartbeat-clonado-nao-ativa: clone git real do repo com heartbeat commitado NÃO herda a camada ativa', () => {
    const origem = repoComGit({ ...cfg });
    heartbeatLocal(origem, 1, { marcador: {} });
    assert.equal(camada(origem).estado, 'ativa');
    git(origem, 'add', '-f', ARQ_DIARIO, 'harness.config.json');
    git(origem, 'commit', '-q', '-m', 'chore: diario');
    const clone = join(mkdtempSync(join(tmpdir(), 'doctor-clone-')), 'c');
    execFileSync('git', ['clone', '-q', origem, clone], { stdio: 'ignore' });
    const c = camada(clone);
    assert.equal(c.estado, 'configurada');
    assert.equal(c.heartbeatHa, null);
    assert.equal(c.diario.ha, 1);
  });

  test('doctor-marcador-sem-evento: marcador sem a linha correspondente no diário (arquivo, sessao ou ts) não vale', () => {
    const semArquivo = repo({ ...cfg });
    arq(semArquivo, '.harness/heartbeat.json', JSON.stringify({ ts: horasAtras(1), sessao: 's1', arquivo: ARQ_DIARIO }));
    assert.equal(camada(semArquivo).estado, 'configurada', 'arquivo apontado não existe');
    const outraSessao = repo({ ...cfg });
    heartbeatLocal(outraSessao, 1, { marcador: { sessao: 'zzz' } });
    assert.equal(camada(outraSessao).estado, 'configurada', 'sessao diferente');
    const outroTs = repo({ ...cfg });
    heartbeatLocal(outroTs, 1, { marcador: { ts: horasAtras(0.5) } });
    assert.equal(camada(outroTs).estado, 'configurada', 'ts diferente');
    const outroTipo = repo({ ...cfg });
    arq(outroTipo, ARQ_DIARIO, `${JSON.stringify({ tipo: 'sessao.inicio', sessao: 's1', ts: horasAtras(1) })}\n`);
    arq(outroTipo, '.harness/heartbeat.json', JSON.stringify({ ts: horasAtras(1), sessao: 's1', arquivo: ARQ_DIARIO }));
    assert.equal(camada(outroTipo).estado, 'configurada', 'outro tipo de evento com mesmo ts e sessao');
  });

  test('doctor-camada-configurada: sem heartbeat nenhum com ambientes declarados ⇒ configurada', () => {
    const sem = repo({ ...cfg });
    assert.equal(camada(sem).estado, 'configurada');
    assert.equal(camada(sem).heartbeatHa, null);
  });

  test('doctor-camada-divergente: árvore ≠ origin/HEAD ⇒ fonte origin, divergente true (a config do origin é a que vale)', () => {
    const dir = repoComOrigin({ origem: CFG_GUARDA, local: { guarda: { ambientes: { teste: { hosts: ['outro.local'] } } } } });
    const c = camada(dir);
    assert.equal(c.fonte, 'origin');
    assert.equal(c.divergente, true);
    assert.equal(c.estado, 'configurada');
    const igual = repoComOrigin({ origem: CFG_GUARDA, local: CFG_GUARDA });
    assert.equal(camada(igual).fonte, 'origin');
    assert.equal(camada(igual).divergente, false);
  });

  test('doctor-camada-config-local-invalida-origin-valida: lê o origin, marca divergente, não lança', () => {
    const dir = repoComOrigin({ origem: CFG_GUARDA, local: '{ isto não é json' });
    const c = camada(dir);
    assert.equal(c.fonte, 'origin');
    assert.equal(c.divergente, true);
    assert.equal(c.estado, 'configurada');
  });

  test('doctor-camada-nenhuma: sem config, sem deny, sem heartbeat ⇒ nenhuma, fonte null', () => {
    const c = camada(repo({ 'README.md': 'x' }));
    assert.deepEqual(c, { estado: 'nenhuma', heartbeatHa: null, fonte: null, divergente: false, diario: null });
  });

  test('doctor-camada-sem-git: dir sem .git nem origin ⇒ fonte local, sem exceção', () => {
    const c = camada(repo({ 'harness.config.json': JSON.stringify(CFG_GUARDA) }));
    assert.equal(c.fonte, 'local');
    assert.equal(c.divergente, false);
  });

  test('doctor-camada-worktree: cada árvore lê o PRÓPRIO marcador; o heartbeat de uma não ativa a outra', () => {
    const principal = repoComGit({ 'harness.config.json': JSON.stringify(CFG_GUARDA) });
    git(principal, 'add', 'harness.config.json');
    git(principal, 'commit', '-q', '-m', 'chore: config');
    const wt = join(mkdtempSync(join(tmpdir(), 'doctor-wt-')), 'wt');
    git(principal, 'worktree', 'add', '-q', '-b', 'wt/GM-9-1', wt);
    heartbeatLocal(wt, 1);
    assert.equal(camada(wt).estado, 'ativa');
    assert.equal(camada(principal).estado, 'configurada', 'o principal não enxerga o marcador do worktree');
    const principal2 = repoComGit({ 'harness.config.json': JSON.stringify(CFG_GUARDA) });
    git(principal2, 'add', 'harness.config.json');
    git(principal2, 'commit', '-q', '-m', 'chore: config');
    const wt2 = join(mkdtempSync(join(tmpdir(), 'doctor-wt-')), 'wt');
    git(principal2, 'worktree', 'add', '-q', '-b', 'wt/GM-9-2', wt2);
    heartbeatLocal(principal2, 2);
    assert.equal(camada(principal2).estado, 'ativa');
    assert.equal(camada(wt2).estado, 'configurada', 'o worktree não herda o marcador do principal');
  });

  test('doctor-camada-permissions-deny: .claude/settings.json com a lista do instalador ⇒ permissions.deny', () => {
    const dir = repo({ '.claude/settings.json': JSON.stringify({ permissions: { deny: DENY_GUARDA } }) });
    assert.equal(camada(dir).estado, 'permissions.deny');
    const alheio = repo({ '.claude/settings.json': JSON.stringify({ permissions: { deny: ['Bash(ls:*)'] } }) });
    assert.equal(camada(alheio).estado, 'nenhuma', 'deny próprio, sem nenhuma entrada da guarda, não é a camada');
    const quebrado = repo({ '.claude/settings.json': '{ // comentário\n}' });
    assert.equal(camada(quebrado).estado, 'nenhuma');
  });

  test('doctor-camada-permissions-deny-parcial (M7): UMA entrada da lista não é a camada; as 7 são', () => {
    const uma = repo({ '.claude/settings.json': JSON.stringify({ permissions: { deny: ['Read(.env*)'] } }) });
    assert.equal(camada(uma).estado, 'nenhuma');
    const seis = repo({ '.claude/settings.json': JSON.stringify({ permissions: { deny: DENY_GUARDA.slice(1) } }) });
    assert.equal(camada(seis).estado, 'nenhuma');
    const todas = repo({ '.claude/settings.json': JSON.stringify({ permissions: { deny: ['Bash(ls:*)', ...DENY_GUARDA] } }) });
    assert.equal(camada(todas).estado, 'permissions.deny', 'lista própria somada às 7');
  });

  test('doctor-ignora-git-dir-herdado (M10-O4): GIT_DIR/GIT_WORK_TREE do ambiente não fazem o doctor listar OUTRO repositório', () => {
    const outro = repoComGit({ 'x.txt': 'x' });
    const dir = repoComGit({ 'AGENTS.md': agents(0), 'src/guard.ts': 'assertNotProduction()' });
    const r = spawnSync(process.execPath, [SCRIPT, '--json'], { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_DIR: join(outro, '.git'), GIT_WORK_TREE: outro } });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).resultados.find((x) => x.id === 'R3-prod-guard').found, true);
  });

  test('doctor-camada-prioridade: ativa > configurada > permissions.deny', () => {
    const base = { '.claude/settings.json': JSON.stringify({ permissions: { deny: DENY_GUARDA } }) };
    assert.equal(camada(repo({ ...base, 'harness.config.json': JSON.stringify(CFG_GUARDA) })).estado, 'configurada');
    const ativa = repo({ ...base });
    heartbeatLocal(ativa, 1);
    assert.equal(camada(ativa).estado, 'ativa');
  });

  describe('ataques ao marcador (formato, caminho, tipo de arquivo, tamanho, git)', () => {
    const valido = (extra = {}) => ({ ts: horasAtras(1), sessao: 's1', arquivo: ARQ_DIARIO, ...extra });
    const comMarcador = (marcador, diario = `${hb(horasAtras(1))}\n`) => {
      const dir = repo({ ...cfg, [ARQ_DIARIO]: diario });
      arq(dir, '.harness/heartbeat.json', typeof marcador === 'string' ? marcador : JSON.stringify(marcador));
      return dir;
    };

    test('doctor-marcador-valido-base: o marcador mínimo do helper vale (controle dos ataques)', () => {
      assert.equal(camada(comMarcador(valido())).estado, 'ativa');
    });

    test('doctor-marcador-formato: JSON inválido, não-objeto, vazio e campos de tipo errado não valem', () => {
      for (const m of ['{ lixo', '', 'null', '[]', '"s"', '42', JSON.stringify(valido({ ts: 12345 })), JSON.stringify(valido({ sessao: 1 })), JSON.stringify(valido({ arquivo: ['x'] })), JSON.stringify({ sessao: 's1', arquivo: ARQ_DIARIO })]) {
        assert.equal(camada(comMarcador(m)).estado, 'configurada', m);
      }
    });

    test('doctor-marcador-ts: inválido, ausente, vazio e futuro (> 5 min) não valem; até 5 min à frente vale como 0 h', () => {
      for (const ts of ['ontem', '', '2026', '1', null]) {
        const dir = comMarcador(valido({ ts }), `${hb(ts)}\n`);
        assert.equal(camada(dir).estado, 'configurada', `ts=${JSON.stringify(ts)}`);
      }
      const futuro = new Date(AGORA + 3_600_000).toISOString();
      assert.equal(camada(comMarcador(valido({ ts: futuro }), `${hb(futuro)}\n`)).estado, 'configurada');
      const skew = new Date(AGORA + 60_000).toISOString();
      const c = camada(comMarcador(valido({ ts: skew }), `${hb(skew)}\n`));
      assert.equal(c.estado, 'ativa');
      assert.equal(c.heartbeatHa, 0);
    });

    test('doctor-marcador-arquivo-caminho: só .harness/entregas/<id>/events.*.jsonl; ../, absoluto, subpasta e outro nome não valem', () => {
      const fora = mkdtempSync(join(tmpdir(), 'doctor-fora-'));
      writeFileSync(join(fora, 'events.s1.jsonl'), `${hb(horasAtras(1))}\n`);
      for (const arquivo of ['../x/events.s1.jsonl', '.harness/entregas/../entregas/GM-9/events.s1.jsonl', '.harness/entregas/../../events.s1.jsonl', '.harness/entregas/../events.s1.jsonl', '.harness/entregas/./events.s1.jsonl', join(fora, 'events.s1.jsonl'), '/etc/passwd', '.harness/entregas/GM-9/outro.jsonl', '.harness/entregas/GM-9/sub/events.s1.jsonl', '.harness/events.s1.jsonl', '.harness/entregas/GM-9/events.s1.jsonl/', '.harness\\entregas\\GM-9\\events.s1.jsonl', '']) {
        const dir = repo({ ...cfg });
        arq(dir, '.harness/entregas/GM-9/outro.jsonl', `${hb(horasAtras(1))}\n`);
        arq(dir, '.harness/entregas/GM-9/sub/events.s1.jsonl', `${hb(horasAtras(1))}\n`);
        arq(dir, '.harness/events.s1.jsonl', `${hb(horasAtras(1))}\n`);
        arq(dir, ARQ_DIARIO, `${hb(horasAtras(1))}\n`);
        arq(dir, '.harness/heartbeat.json', JSON.stringify(valido({ arquivo })));
        assert.equal(camada(dir).estado, 'configurada', arquivo);
      }
    });

    test('doctor-marcador-nome-especial: id de entrega com espaço e não ASCII vale', () => {
      const dir = repo({ ...cfg });
      heartbeatLocal(dir, 1, { arquivo: '.harness/entregas/GM ação 9/events.s 1.jsonl', sessao: 's 1' });
      assert.equal(camada(dir).estado, 'ativa');
    });

    test('doctor-marcador-symlink: marcador, diário, entregas/<id> e entregas como symlink não valem', () => {
      const fora = mkdtempSync(join(tmpdir(), 'doctor-fora-'));
      const m = JSON.stringify(valido());
      writeFileSync(join(fora, 'm.json'), m);
      const a = repo({ ...cfg, [ARQ_DIARIO]: `${hb(horasAtras(1))}\n` });
      symlinkSync(join(fora, 'm.json'), join(a, '.harness/heartbeat.json'));
      assert.equal(camada(a).estado, 'configurada', 'marcador symlink');
      const b = repo({ ...cfg });
      writeFileSync(join(fora, 'ev.jsonl'), `${hb(horasAtras(1))}\n`);
      mkdirSync(join(b, '.harness/entregas/GM-9'), { recursive: true });
      symlinkSync(join(fora, 'ev.jsonl'), join(b, ARQ_DIARIO));
      arq(b, '.harness/heartbeat.json', m);
      assert.equal(camada(b).estado, 'configurada', 'diário symlink');
      const c = repo({ ...cfg });
      mkdirSync(join(c, '.harness/entregas'), { recursive: true });
      mkdirSync(join(fora, 'GM-9'));
      writeFileSync(join(fora, 'GM-9/events.s1.jsonl'), `${hb(horasAtras(1))}\n`);
      symlinkSync(join(fora, 'GM-9'), join(c, '.harness/entregas/GM-9'));
      arq(c, '.harness/heartbeat.json', m);
      assert.equal(camada(c).estado, 'configurada', 'diretório symlink');
      const d = repo({ ...cfg });
      mkdirSync(join(fora, 'e2/GM-9'), { recursive: true });
      writeFileSync(join(fora, 'e2/GM-9/events.s1.jsonl'), `${hb(horasAtras(1))}\n`);
      mkdirSync(join(d, '.harness'), { recursive: true });
      symlinkSync(join(fora, 'e2'), join(d, '.harness/entregas'));
      arq(d, '.harness/heartbeat.json', m);
      assert.equal(camada(d).estado, 'configurada', 'entregas symlink');
    });

    test('doctor-marcador-fifo: FIFO no lugar do marcador ou do diário não trava o doctor nem vale', () => {
      for (const alvo of ['.harness/heartbeat.json', ARQ_DIARIO]) {
        const dir = repo({ ...cfg });
        if (alvo === '.harness/heartbeat.json') arq(dir, ARQ_DIARIO, `${hb(horasAtras(1))}\n`);
        else arq(dir, '.harness/heartbeat.json', JSON.stringify(valido()));
        mkdirSync(dirname(join(dir, alvo)), { recursive: true });
        const mk = spawnSync('mkfifo', [join(dir, alvo)]);
        if (mk.status !== 0) return; // sem mkfifo na plataforma
        const r = spawnSync(process.execPath, [SCRIPT, '--json'], { cwd: dir, encoding: 'utf8', timeout: 5000 });
        assert.equal(r.status, 0, `${alvo}: ${r.error?.message ?? r.stderr}`);
        assert.notEqual(JSON.parse(r.stdout).camada.estado, 'ativa', alvo);
      }
    });

    test('doctor-marcador-gigante: marcador > 64 KiB não vale, sem exceção; diário grande com a linha no meio vale', () => {
      const dir = comMarcador(JSON.stringify(valido({ lixo: 'x'.repeat(200 * 1024) })));
      assert.equal(camada(dir).estado, 'configurada');
      const lixo = `${JSON.stringify({ tipo: 'outro', ts: horasAtras(1), x: 'y'.repeat(80) })}\n`;
      const grande = repo({ ...cfg });
      heartbeatLocal(grande, 6, { linhas: [lixo.repeat(Math.ceil((2 * 1024 * 1024) / lixo.length))] });
      arq(grande, ARQ_DIARIO, readFileSync(join(grande, ARQ_DIARIO), 'utf8') + lixo.repeat(Math.ceil((2 * 1024 * 1024) / lixo.length)));
      assert.equal(camada(grande).estado, 'ativa', 'mais de 1 MiB de eventos depois do heartbeat não o esconde (M1)');
    });

    test('doctor-marcador-rastreado-nao-vale: marcador versionado por engano (git add -f) não dá ativa', () => {
      const dir = repoComGit({ ...cfg, '.gitignore': '.harness/heartbeat.json\n' });
      heartbeatLocal(dir, 1);
      assert.equal(camada(dir).estado, 'ativa', 'controle: ignorado e local vale');
      git(dir, 'add', '-f', '.harness/heartbeat.json', ARQ_DIARIO);
      assert.equal(camada(dir).estado, 'configurada');
      assert.equal(camada(dir).diario.ha, 1);
    });

    test('doctor-marcador-copiado-de-outra-arvore: marcador sem o diário correspondente nesta árvore não vale', () => {
      const origem = repo({ ...cfg });
      heartbeatLocal(origem, 1);
      const destino = repo({ ...cfg });
      arq(destino, '.harness/heartbeat.json', readFileSync(join(origem, '.harness/heartbeat.json'), 'utf8'));
      assert.equal(camada(destino).estado, 'configurada');
    });
  });

  describe('anotação do diário versionado (ts, linhas, tamanho, symlink, FIFO)', () => {
    const comLinhas = (linhas) => repo({ ...cfg, [ARQ_DIARIO]: linhas.join('\n') });

    test('doctor-camada-heartbeat-ts-invalido: "ontem", número, vazio e data sem hora não geram anotação', () => {
      for (const ts of ['ontem', 12345, '', '2026', '1', null]) {
        const c = camada(comLinhas([hb(ts)]));
        assert.equal(c.estado, 'configurada', `ts=${JSON.stringify(ts)}`);
        assert.equal(c.diario, null, `ts=${JSON.stringify(ts)}`);
      }
      assert.equal(camada(comLinhas([JSON.stringify({ tipo: 'guarda.heartbeat', dados: { fonte: 'local' } })])).diario, null);
    });

    test('doctor-camada-heartbeat-futuro: ts além de 5 min no futuro não vale; dentro da tolerância é 0 h', () => {
      assert.equal(camada(comLinhas([hb(new Date(AGORA + 3_600_000).toISOString())])).diario, null);
      assert.equal(camada(comLinhas([hb(new Date(AGORA + 60_000).toISOString())])).diario.ha, 0);
    });

    test('doctor-camada-heartbeat-linhas-ruins: null, string, array, truncada e outro tipo são ignorados; a boa vale', () => {
      const c = camada(comLinhas(['null', '"str"', '[]', '42', '{"tipo":"guarda.heartbeat","ts":"2026-11-02T1', JSON.stringify({ tipo: 'sessao.inicio', ts: horasAtras(1) }), JSON.stringify({ tipo: 'outro', ts: horasAtras(1), dados: 'guarda.heartbeat' }), hb(horasAtras(4))]));
      assert.equal(c.estado, 'configurada');
      assert.equal(c.diario.ha, 4);
      assert.equal(camada(comLinhas(['null', 'lixo'])).diario, null);
    });

    test('doctor-camada-heartbeat-arquivo-enorme: heartbeat no fim de 4 MiB vale; uma linha gigante sem quebra não gera nada', () => {
      const lixo = `${JSON.stringify({ tipo: 'outro', ts: horasAtras(1), x: 'y'.repeat(80) })}\n`;
      const dir = repo({ ...cfg });
      arq(dir, ARQ_DIARIO, lixo.repeat(Math.ceil((4 * 1024 * 1024) / lixo.length)) + `${hb(horasAtras(6))}\n`);
      assert.equal(camada(dir).diario.ha, 6);
      const dir2 = repo({ ...cfg });
      arq(dir2, ARQ_DIARIO, 'z'.repeat(5 * 1024 * 1024));
      assert.equal(camada(dir2).diario, null);
    });

    test('doctor-camada-heartbeat-muitas-entregas: com 120 entregas velhas, o arquivo mais recentemente escrito é o que anota', () => {
      const dir = repo({ ...cfg });
      const velho = new Date(AGORA - 30 * 86_400_000);
      for (let i = 0; i < 120; i++) {
        arq(dir, `.harness/entregas/GM-${i}/events.s${i}.jsonl`, `${hb(horasAtras(24 * 3))}\n`);
        utimesSync(join(dir, `.harness/entregas/GM-${i}/events.s${i}.jsonl`), velho, velho);
      }
      arq(dir, '.harness/entregas/GM-999/events.nova.jsonl', `${hb(horasAtras(2))}\n`);
      utimesSync(join(dir, '.harness/entregas/GM-999/events.nova.jsonl'), new Date(AGORA), new Date(AGORA));
      assert.equal(camada(dir).diario.ha, 2);
    });

    test('doctor-camada-heartbeat-nome: só events.*.jsonl diretamente em entregas/<id>/ anota', () => {
      const dir = repo({ ...cfg, '.harness/entregas/GM-9/outro.jsonl': `${hb(horasAtras(1))}\n`, '.harness/entregas/GM-9/sub/events.s1.jsonl': `${hb(horasAtras(1))}\n`, '.harness/events.s1.jsonl': `${hb(horasAtras(1))}\n` });
      assert.equal(camada(dir).diario, null);
    });

    test('doctor-camada-heartbeat-symlink: events.*.jsonl, entregas/<id> e entregas como symlink não anotam', () => {
      const fora = mkdtempSync(join(tmpdir(), 'doctor-fora-'));
      writeFileSync(join(fora, 'ev.jsonl'), `${hb(horasAtras(1))}\n`);
      const a = repo({ ...cfg });
      mkdirSync(join(a, '.harness/entregas/GM-9'), { recursive: true });
      symlinkSync(join(fora, 'ev.jsonl'), join(a, ARQ_DIARIO));
      assert.equal(camada(a).diario, null, 'arquivo symlink');
      const c = repo({ ...cfg });
      mkdirSync(join(c, '.harness'), { recursive: true });
      symlinkSync(fora, join(c, '.harness/entregas'));
      mkdirSync(join(fora, 'GM-7'));
      writeFileSync(join(fora, 'GM-7/events.s1.jsonl'), `${hb(horasAtras(1))}\n`);
      assert.equal(camada(c).diario, null, 'entregas symlink');
    });
  });
});
describe('GM-27 T6 doctor — refs de origem (REQ-SEG-2, #83)', () => {
  const ORIGIN_HEAD = 'refs/remotes/origin/HEAD';
  const item = (out) => out.resultados.find((r) => r.id === 'refs-origem');
  const base = () => ({ 'AGENTS.md': agents(1), 'harness.config.json': JSON.stringify({}) });
  /** Remoto LOCAL (bare) com `main`, ligado como `origin`; nada é buscado. */
  function comRemoto(dir) {
    const bare = mkdtempSync(join(tmpdir(), 'doctor-refs-bare-'));
    git(bare, 'init', '-q', '--bare', '-b', 'main');
    git(dir, 'remote', 'add', 'origin', bare);
    return bare;
  }
  /** `origin/HEAD` ligado a `origin/main`. O commit leva (ou não) o harness.config.json; `conteudo` põe esse texto no arquivo DA REF e a config local segue `{}`. */
  function comARef(dir, { configNaRef, conteudo }) {
    comRemoto(dir);
    if (conteudo !== undefined) {
      writeFileSync(join(dir, 'harness.config.json'), conteudo);
      git(dir, 'add', 'harness.config.json');
      git(dir, 'commit', '-q', '-m', 'chore: config');
    } else if (configNaRef) {
      git(dir, 'add', 'harness.config.json');
      git(dir, 'commit', '-q', '-m', 'chore: config');
    }
    git(dir, 'push', '-q', 'origin', 'main');
    git(dir, 'fetch', '-q', 'origin');
    git(dir, 'symbolic-ref', ORIGIN_HEAD, 'refs/remotes/origin/main');
    if (conteudo !== undefined) writeFileSync(join(dir, 'harness.config.json'), JSON.stringify({}));
  }
  /** git de mentira (mesmo contrato do teste do cartão): `GATE_ONDE` falha rc 128 ou trava; o resto vai ao git real. */
  const FALSO = (() => {
    const real = spawnSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
    const dir = mkdtempSync(join(tmpdir(), 'doctor-git-falso-'));
    writeFileSync(join(dir, 'git'), `#!/bin/sh
sub=""
for a in "$@"; do case "$a" in -*) ;; *) sub="$a"; break;; esac; done
case "$sub" in
  show) case "$*" in *[0-9a-f][0-9a-f]:harness.config.json*) sub=show-origem;; esac;;
  for-each-ref) case "$*" in *refs/remotes/origin/HEAD*) sub=refs-origem;; esac;;
esac
case ",$GATE_ONDE," in
  *",$sub,"*) if [ "$GATE_MODO" = trava ]; then exec sleep 120; fi; exit 128;;
esac
exec "${real}" "$@"
`);
    chmodSync(join(dir, 'git'), 0o755);
    return dir;
  })();
  /** O doctor como processo (o git de mentira e o ambiente valem só para ele): o item e quanto levou. */
  function doctorCli(dir, env = {}, script = SCRIPT, limiteMs = 0) {
    const t0 = Date.now();
    const r = spawnSync(process.execPath, [script, '--json'], { cwd: dir, encoding: 'utf8', timeout: limiteMs ? limiteMs + 5_000 : 60_000, env: { ...process.env, ...env } });
    // com limite, a asserção de tempo vem antes do parse: o doctor cortado não vira SyntaxError
    if (limiteMs) assert.ok(Date.now() - t0 < limiteMs, `o doctor levou ${Date.now() - t0} ms (limite ${limiteMs} ms; saída ${r.stdout.length} bytes)`);
    return { item: item(JSON.parse(r.stdout)), ms: Date.now() - t0 };
  }
  const comFalso = (onde, modo) => ({ PATH: `${FALSO}:${process.env.PATH}`, GATE_ONDE: onde, GATE_MODO: modo });

  test('doctor-sem-origin-head: sem a ref e com remoto, 1 item de aviso diz o que fica desligado e o comando exato, e vai aos avisos', async () => {
    const { avisoSemOriginHead, comandoRefsPreparar } = await import('../scripts/loop-refs.mjs');
    const dir = repoComGit(base());
    comRemoto(dir);
    const out = doctor.run(dir);
    const r = item(out);
    assert.equal(r.found, false);
    assert.equal(r.level, 'warn');
    assert.equal(r.evidence, avisoSemOriginHead(comandoRefsPreparar()));
    for (const parte of [ORIGIN_HEAD, 'autonomia', 'permitidos', 'Sombra', 'loop.mjs refs preparar']) assert.ok(r.evidence.includes(parte), parte);
    assert.equal(r.evidence.includes('\n'), false, 'uma linha');
    assert.deepEqual(out.avisos.filter((a) => a.startsWith('refs-origem: ')), [`refs-origem: ${r.evidence}`]);
    // no CLI real, o texto sai na saída humana, 1 vez
    const cli = spawnSync(process.execPath, [SCRIPT], { cwd: dir, encoding: 'utf8' });
    assert.equal(cli.stdout.split('refs preparar').length - 1, 1, cli.stdout);
    // symref pendurado (a branch padrão não existe aqui) é a mesma ausência
    const pendurado = repoComGit(base());
    comRemoto(pendurado);
    git(pendurado, 'symbolic-ref', ORIGIN_HEAD, 'refs/remotes/origin/main');
    assert.equal(item(doctor.run(pendurado)).evidence, r.evidence);
  });

  test('doctor-sem-remoto: sem o remoto origin o item diz que falta o remoto (refs preparar sairia rc 1) e o que fazer', async () => {
    const { comandoRefsPreparar } = await import('../scripts/loop-refs.mjs');
    const out = doctor.run(repoComGit(base()));
    const r = item(out);
    assert.equal(r.found, false);
    assert.equal(r.evidence, avisoSemRemoto(comandoRefsPreparar()));
    for (const parte of ['não tem o remoto origin', 'git remote add origin', ORIGIN_HEAD, 'autonomia', 'permitidos', 'Sombra', 'loop.mjs refs preparar']) assert.ok(r.evidence.includes(parte), parte);
    assert.deepEqual(out.avisos.filter((a) => a.startsWith('refs-origem: ')), [`refs-origem: ${r.evidence}`]);
  });

  test('doctor-sem-origin-head: o item não nivela nem entra nas 8 novas da 1.1.0, e o texto não muda com o nível', () => {
    assert.equal(doctor.NOVAS_1_1_0.includes('refs-origem'), false);
    const c = doctor.CHECKS.find((x) => x.id === 'refs-origem');
    assert.equal(c.level, 'warn');
    assert.equal(typeof c.fix, 'string');
    assert.equal(/node |\.mjs/.test(`${c.fix}${c.label}`), false, 'fix e label não mandam colar comando; só a evidência cita o comando');
    // aviso não entra na conta do nível: o item ausente não muda o que o doctor mede
    const dir = repoComGit(base());
    const semOrigem = doctor.run(dir);
    assert.equal(item(semOrigem).found, false, 'premissa: o aviso está aceso');
    comARef(dir, { configNaRef: true });
    const comOrigem = doctor.run(dir);
    assert.equal(item(comOrigem).found, true, 'premissa: o aviso apagou');
    assert.equal(semOrigem.alcancado, comOrigem.alcancado);
    assert.deepEqual(semOrigem.novasFaltando, comOrigem.novasFaltando);
  });

  test('com-a-ref-nada-muda: com origin/HEAD e a config nela, o item passa e nenhum aviso novo aparece', () => {
    const dir = repoComOrigin({ origem: {} });
    const out = doctor.run(dir);
    assert.equal(item(out).found, true);
    assert.equal(item(out).evidence.includes('refs preparar'), false);
    assert.equal(out.avisos.some((a) => a.startsWith('refs-origem: ')), false);
    assert.equal(JSON.stringify(out).includes('refs preparar'), false, 'nenhum texto novo em lugar nenhum');
  });

  test('config-ausente-na-ref-e-outro-aviso: a ref existe sem o arquivo: outro texto, sem o comando que não repara', () => {
    const dir = repoComGit(base());
    comARef(dir, { configNaRef: false });
    const out = doctor.run(dir);
    const r = item(out);
    assert.equal(r.found, false);
    assert.equal(r.evidence, AVISO_SEM_CONFIG_NA_ORIGEM, 'o doctor e o cartão dizem a mesma frase');
    assert.equal(r.evidence.includes('refs preparar'), false);
    const sem = item(doctor.run(repoComGit(base()))).evidence;
    assert.notEqual(r.evidence, sem);
    // com o arquivo na ref, o aviso some
    const ok = repoComGit(base());
    comARef(ok, { configNaRef: true });
    assert.equal(item(doctor.run(ok)).found, true);
  });

  test('doctor-config-invalida-na-ref: JSON ilegível, array, escalar e null na ref têm texto próprio: nunca "presente", nunca "ausente"', () => {
    for (const [nome, conteudo] of [['JSON ilegível', '{ nao json'], ['array', '[1, 2]'], ['escalar', '7'], ['texto', '"x"'], ['null', 'null']]) {
      const dir = repoComGit(base());
      comARef(dir, { conteudo });
      assert.equal(lerConfigOrigin(dir).invalida, true, `${nome}: premissa, a lib marca inválida`);
      const out = doctor.run(dir);
      const r = item(out);
      assert.equal(r.found, false, nome);
      assert.equal(r.evidence, AVISO_CONFIG_INVALIDA_NA_ORIGEM, nome);
      assert.deepEqual(out.avisos.filter((a) => a.startsWith('refs-origem: ')), [`refs-origem: ${AVISO_CONFIG_INVALIDA_NA_ORIGEM}`], nome);
    }
    assert.equal(AVISO_CONFIG_INVALIDA_NA_ORIGEM.includes('refs preparar'), false, 'refs preparar não conserta o arquivo');
    assert.notEqual(AVISO_CONFIG_INVALIDA_NA_ORIGEM, AVISO_SEM_CONFIG_NA_ORIGEM);
  });

  test('doctor-git-falha-nao-conferido: git que não responde nunca vira "presente" nem acusa a ref ausente', () => {
    const semGit = repo(base());
    const r = item(doctor.run(semGit));
    assert.equal(r.found, true, 'não é aviso: o aviso afirmaria o que não se leu');
    assert.equal(r.evidence, NAO_CONFERIDO_GIT);
    assert.equal(r.evidence.includes('refs preparar'), false);
    // o git some do PATH: o doctor roda como processo, o git falha por ENOENT
    const dir = repoComGit(base());
    const vazio = mkdtempSync(join(tmpdir(), 'doctor-sem-git-'));
    const { item: i } = doctorCli(dir, { PATH: vazio });
    assert.equal(i.evidence, NAO_CONFERIDO_GIT);
    assert.equal(i.found, true);
  });

  test('doctor-leitura-do-git-falhou: com a ref e a config no lugar, git que falha em cada chamada diz "não conferido", nunca "ausente" nem "presente"', () => {
    for (const onde of ['refs-origem', 'show-origem', 'show-origem,ls-tree']) {
      const dir = repoComGit(base());
      comARef(dir, { configNaRef: true });
      assert.equal(doctorCli(dir).item.evidence, 'presente', `${onde}: controle, sem a falha a mesma ref passa`);
      const { item: i } = doctorCli(dir, comFalso(onde, 'falha'));
      assert.equal(i.found, true, `${onde}: não é aviso: o aviso afirmaria o que não se leu`);
      assert.equal(i.evidence, NAO_CONFERIDO_GIT, onde);
    }
  });

  test('doctor-git-travado-responde-no-prazo-curto: com o git travado, o item diz "não conferido" em segundos e a leitura da ref nem é chamada, mesmo com a ref lendo bem', () => {
    const dir = repoComGit(base());
    comARef(dir, { configNaRef: true });
    const { item: i, ms } = doctorCli(dir, comFalso('remote', 'trava'), SCRIPT, 15_000);
    assert.equal(i.found, true, 'não é aviso: o aviso afirmaria o que não se leu');
    assert.equal(i.evidence, NAO_CONFERIDO_GIT);
    assert.ok(ms < 15_000, `o doctor levou ${ms} ms com o git travado`);
  });

  test('doctor-refs-copia-sem-loop-refs: cópia do doctor sem a ferramenta de refs diz "ausente nesta cópia"; com o módulo que lança, "não carregou"; nunca acusa nem diz presente', () => {
    const copia = (loopRefs) => {
      const plug = mkdtempSync(join(tmpdir(), 'doctor-sem-refs-'));
      mkdirSync(join(plug, 'scripts'), { recursive: true });
      mkdirSync(join(plug, 'lib'), { recursive: true });
      for (const f of ['harness-doctor.mjs', 'versionamento-check.mjs', 'db-template.mjs']) copyFileSync(join(dirname(SCRIPT), f), join(plug, 'scripts', f));
      for (const f of ['cli', 'config', 'git', 'prazo-git', 'datas']) copyFileSync(join(dirname(SCRIPT), '..', 'lib', `${f}.mjs`), join(plug, 'lib', `${f}.mjs`));
      if (loopRefs === 'lanca') writeFileSync(join(plug, 'scripts', 'loop-refs.mjs'), 'throw new Error("falha de teste");\n');
      return join(plug, 'scripts', 'harness-doctor.mjs');
    };
    const dir = repoComGit(base());
    comRemoto(dir);
    const ausente = doctorCli(dir, {}, copia('ausente')).item;
    assert.equal(ausente.found, true);
    assert.equal(ausente.evidence, NAO_CONFERIDO_SEM_FERRAMENTA);
    const lanca = doctorCli(dir, {}, copia('lanca')).item;
    assert.equal(lanca.found, true);
    assert.equal(lanca.evidence, NAO_CONFERIDO_FERRAMENTA_FALHOU);
    assert.notEqual(NAO_CONFERIDO_FERRAMENTA_FALHOU, NAO_CONFERIDO_SEM_FERRAMENTA);
    // com a ref no lugar o módulo não faz falta
    const completo = repoComGit(base());
    comARef(completo, { configNaRef: true });
    assert.equal(doctorCli(completo, {}, copia('lanca')).item.evidence, 'presente');
  });

  test('doctor-refs-texto-igual-ao-cartao: o motivo da lib é o que o doctor compara, e os textos são os do cartão', () => {
    const dir = repoComGit(base());
    comARef(dir, { configNaRef: false });
    assert.equal(lerConfigOrigin(dir).motivo, MOTIVO_SEM_CONFIG_NA_ORIGEM);
    assert.equal(doctor.AVISO_SEM_CONFIG_NA_ORIGEM, AVISO_SEM_CONFIG_NA_ORIGEM);
    assert.equal(doctor.AVISO_CONFIG_INVALIDA_NA_ORIGEM, AVISO_CONFIG_INVALIDA_NA_ORIGEM);
    assert.equal(doctor.avisoSemRemoto('X'), avisoSemRemoto('X'));
    for (const k of ['NAO_CONFERIDO_GIT', 'NAO_CONFERIDO_SEM_FERRAMENTA', 'NAO_CONFERIDO_FERRAMENTA_FALHOU']) assert.equal(doctor[k], { NAO_CONFERIDO_GIT, NAO_CONFERIDO_SEM_FERRAMENTA, NAO_CONFERIDO_FERRAMENTA_FALHOU }[k], k);
  });

  test('refs-camadas-concordam: o cartão e o doctor dão o mesmo veredito em cada estado, também com GIT_DIR de outro repositório herdado', () => {
    const outro = repoComGit(base());
    comARef(outro, { configNaRef: true });
    const estados = {
      'sem ref e sem remoto': repoComGit(base()),
      'sem ref, com remoto': (() => { const d = repoComGit(base()); comRemoto(d); return d; })(),
      pendurado: (() => { const d = repoComGit(base()); comRemoto(d); git(d, 'symbolic-ref', ORIGIN_HEAD, 'refs/remotes/origin/main'); return d; })(),
      'config ausente na ref': (() => { const d = repoComGit(base()); comARef(d, { configNaRef: false }); return d; })(),
      'config ilegível na ref': (() => { const d = repoComGit(base()); comARef(d, { conteudo: '{ nao json' }); return d; })(),
      'config array na ref': (() => { const d = repoComGit(base()); comARef(d, { conteudo: '[]' }); return d; })(),
      completo: (() => { const d = repoComGit(base()); comARef(d, { configNaRef: true }); return d; })(),
    };
    /** O que o cartão diria: `null` = nada; o doctor diz `presente`. */
    const doCartao = (dir, gitDir) => {
      const ant = process.env.GIT_DIR;
      if (gitDir !== undefined) process.env.GIT_DIR = gitDir;
      try {
        return textoDeRefsOrigem(dir);
      } finally {
        if (ant === undefined) delete process.env.GIT_DIR; else process.env.GIT_DIR = ant;
      }
    };
    const doDoctor = (dir, gitDir) => {
      const { item: i } = doctorCli(dir, gitDir === undefined ? {} : { GIT_DIR: gitDir });
      return i.evidence === 'presente' ? null : i.evidence;
    };
    const esperado = {
      'sem ref e sem remoto': 'sem remoto',
      'sem ref, com remoto': 'sem ref',
      pendurado: 'sem ref',
      'config ausente na ref': AVISO_SEM_CONFIG_NA_ORIGEM,
      'config ilegível na ref': AVISO_CONFIG_INVALIDA_NA_ORIGEM,
      'config array na ref': AVISO_CONFIG_INVALIDA_NA_ORIGEM,
      completo: null,
    };
    const gitDirDeOutro = join(outro, '.git');
    for (const [nome, dir] of Object.entries(estados)) {
      const limpo = doCartao(dir);
      assert.equal(doDoctor(dir), limpo, `${nome}: o doctor diz o que o cartão diz`);
      const e = esperado[nome];
      if (e === 'sem remoto') assert.match(limpo, /não tem o remoto origin/, nome);
      else if (e === 'sem ref') assert.match(limpo, /ausente: a autonomia/, nome);
      else assert.equal(limpo, e, nome);
      // GIT_DIR herdado, de outro repositório (que tem a mesma forma): as duas camadas seguem lendo o repositório da pasta
      assert.equal(doCartao(dir, gitDirDeOutro), limpo, `${nome}: cartão com GIT_DIR herdado`);
      assert.equal(doDoctor(dir, gitDirDeOutro), limpo, `${nome}: doctor com GIT_DIR herdado`);
    }
  });
});
