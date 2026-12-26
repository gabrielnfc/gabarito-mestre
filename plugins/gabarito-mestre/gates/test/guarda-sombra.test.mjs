/**
 * Guarda da Sombra e da entrega (GM-11 T12, REQ-SOM-4, REQ-ENT-2): hook real (`dist/guarda.js`) em repo git temporário.
 * Costura (P9): `guarda-aceita-prompt-devolvido-por-perguntar` roda `sombra.mjs perguntar` real e entrega o `prompt` devolvido à guarda.
 *
 * MUTAÇÕES PRESCRITAS: task-12-mut.json da entrega (comparar por prefixo; entrega pela branch; raiz do cwd; casar só no início; só Bash;
 * checagem depois de `classificavel`; sem caixa baixa; sem tirar aspas; "toda consulta"; ignorar model; `allow` no conferido; regex sem `i`).
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, realpathSync, chmodSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { montar, git, rodar, rodarBruto } from './_adaptador-helpers.mjs';
import { promptSombra } from '../dist/sombra.js';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'sombra.mjs');
const TIPO = 'gabarito-mestre:gabarito-sombra';
const sha256 = (s) => createHash('sha256').update(s).digest('hex');

const SPEC = ['# Spec', '', '**REQ-A-1 Limite.** texto do REQ A1', ''].join('\n');
const PLANO = (entrega) => ({ entrega, spec: 'docs/spec.md', tasks: [{ id: 'T1', deps: [], arquivos: ['a.txt'], reqs: ['REQ-A-1'] }] });

/** Repo na branch GM-10 com spec e plano das entregas GM-10 e GM-77. */
function novo({ branch = 'feat/GM-10-x' } = {}) {
  const repo = montar({ branch });
  mkdirSync(join(repo, 'docs'), { recursive: true });
  writeFileSync(join(repo, 'docs', 'spec.md'), SPEC);
  for (const e of ['GM-10', 'GM-77']) {
    mkdirSync(join(repo, '.harness', 'entregas', e), { recursive: true });
    writeFileSync(join(repo, '.harness', 'entregas', e, 'plano.json'), JSON.stringify(PLANO(e)));
  }
  return repo;
}

const sombraCli = (cwd, args) => {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8' });
  assert.equal(r.stdout.trim().split('\n').length, 1, `uma linha de JSON: ${r.stdout} / ${r.stderr}`);
  return JSON.parse(r.stdout);
};
const perguntar = (cwd, pergunta = 'qual o limite?', extra = []) => {
  const o = sombraCli(cwd, ['perguntar', '--req', 'REQ-A-1', '--pergunta', pergunta, ...extra]);
  assert.equal(o.ok, true, JSON.stringify(o));
  return o;
};
const decidirConsulta = (cwd, repo, hash, extra = []) => {
  const arq = join(repo, `resp-${hash.slice(0, 6)}.json`);
  writeFileSync(arq, JSON.stringify({ resposta: 'r', texto: 'texto da resposta', pergunta_enviesada: false, fontes: ['docs/spec.md:3'] }));
  const o = sombraCli(cwd, ['registrar', hash, arq, ...extra]);
  assert.equal(o.ok, true, JSON.stringify(o));
};
const agente = (repo, input, extra = {}, opcoes = {}) => rodar(repo, 'Agent', input, extra, opcoes);
const sombra = (repo, prompt, extra = {}, outros = {}) => agente(repo, { subagent_type: TIPO, prompt, ...outros }, extra);
const entregaDe = (repo, e = 'GM-10') => join(repo, '.harness', 'entregas', e);

describe('Sombra: prompt e consulta aberta', () => {
  test('sombra-prompt-igual-passa: prompt devolvido, consulta aberta ⇒ segue (sem veredito, nunca allow)', () => {
    const repo = novo();
    const o = perguntar(repo);
    const r = sombra(repo, o.prompt);
    assert.equal(r.status, 0);
    assert.equal(r.decisao, undefined, r.stdout);
    assert.doesNotMatch(r.stdout, /allow/);
  });

  test('sombra-conferida-segue-decidir: nenhuma saída `allow` e o orquestrador não ganha liberação por conferir', () => {
    const repo = novo();
    const o = perguntar(repo);
    for (const extra of [{}, { agent_id: 'x1' }]) {
      const r = sombra(repo, o.prompt, extra);
      assert.notEqual(r.decisao, 'allow');
      assert.equal(r.stdout, '', 'segue o fluxo normal: sem decisão própria');
    }
  });

  test('guarda-aceita-prompt-devolvido-por-perguntar (P9): perguntar real, hash do brief no disco, depois a guarda real', () => {
    const repo = novo();
    const o = perguntar(repo);
    assert.equal(o.prompt, promptSombra(`.harness/entregas/GM-10/sombra/${o.hash}.md`));
    assert.ok(readdirSync(join(entregaDe(repo), 'sombra')).includes(`${o.hash}.md`));
    assert.equal(sombra(repo, o.prompt).decisao, undefined);
    assert.equal(sombra(repo, `${o.prompt}\nacho que é X`).decisao, 'deny');
  });

  test('sombra-prompt-com-hipotese-nega', () => {
    const repo = novo();
    const o = perguntar(repo);
    for (const p of [`${o.prompt}\nacho que é X`, `acho que é X\n${o.prompt}`, `${o.prompt} `, ` ${o.prompt}`]) {
      const r = sombra(repo, p);
      assert.equal(r.decisao, 'deny', p);
      assert.match(r.motivo, /só com o prompt devolvido por sombra\.mjs perguntar/);
    }
  });

  test('sombra-prompt-prefixo-nega (M-SOM4b)', () => {
    const repo = novo();
    const o = perguntar(repo);
    for (const p of [o.prompt.slice(0, -10), o.prompt.slice(0, o.prompt.indexOf('.harness') + 20), promptSombra('.harness/entregas/GM-10/sombra/abc.md')]) {
      const r = sombra(repo, p);
      assert.equal(r.decisao, 'deny');
      assert.match(r.motivo, /só com o prompt devolvido/);
    }
  });

  test('sombra-prompt-nao-texto-nega: ausente, número, lista, objeto', () => {
    const repo = novo();
    perguntar(repo);
    for (const p of [undefined, 7, ['x'], { a: 1 }, null, '']) {
      const r = agente(repo, { subagent_type: TIPO, ...(p === undefined ? {} : { prompt: p }) });
      assert.equal(r.decisao, 'deny', String(JSON.stringify(p)));
      assert.match(r.motivo, /só com o prompt devolvido/);
    }
  });

  test('sombra-prompt-caminho-fora-do-molde-nega: entrega minúscula, hash curto, .. no caminho', () => {
    const repo = novo();
    const o = perguntar(repo);
    for (const c of [`.harness/entregas/gm-10/sombra/${o.hash}.md`, `.harness/entregas/GM-10/sombra/${o.hash.slice(1)}.md`, `.harness/entregas/GM-10/../GM-10/sombra/${o.hash}.md`, `.harness/entregas/GM-10/sombra/${o.hash.toUpperCase()}.md`]) {
      assert.equal(sombra(repo, promptSombra(c)).decisao, 'deny', c);
    }
  });

  test('sombra-sem-consulta-aberta-nega: hash nunca consultado, com pasta da entrega existente', () => {
    const repo = novo();
    perguntar(repo, 'outra pergunta');
    const r = sombra(repo, promptSombra(`.harness/entregas/GM-10/sombra/${sha256('nunca')}.md`));
    assert.equal(r.decisao, 'deny');
    assert.match(r.motivo, /sem consulta aberta/);
  });

  test('sombra-consulta-ja-decidida-nega', () => {
    const repo = novo();
    const o = perguntar(repo);
    assert.equal(sombra(repo, o.prompt).decisao, undefined);
    decidirConsulta(repo, repo, o.hash);
    const r = sombra(repo, o.prompt);
    assert.equal(r.decisao, 'deny');
    assert.match(r.motivo, /sem consulta aberta/);
  });

  test('sombra-diario-ausente-x-ilegivel-x-fora-de-ordem: três motivos distintos', () => {
    const hash = sha256('qualquer');
    const caminho = (e) => `.harness/entregas/${e}/sombra/${hash}.md`;
    // ausente: pasta da entrega não existe
    const a = novo();
    const ra = sombra(a, promptSombra(caminho('GM-99')));
    assert.equal(ra.decisao, 'deny');
    assert.match(ra.motivo, /sem consulta aberta/);
    assert.doesNotMatch(ra.motivo, /ilegível|fora de ordem/);
    // ilegível: cadeia de hash quebrada
    const i = novo();
    const oi = perguntar(i);
    const arq = join(entregaDe(i), readdirSync(entregaDe(i)).find((n) => /^events\..+\.jsonl$/.test(n)));
    writeFileSync(arq, `${JSON.stringify({ seq: 1, ts: '2026-11-09T10:00:00.000Z', sessao: 'loop', tipo: 'x', dados: {}, hash_anterior: 'adulterado' })}\n`);
    const ri = sombra(i, oi.prompt);
    assert.equal(ri.decisao, 'deny');
    assert.match(ri.motivo, /diário ilegível/);
    assert.doesNotMatch(ri.motivo, /sem consulta aberta|fora de ordem/);
    // fora de ordem: cadeia íntegra, mas a mesma sessão repete `seq` em dois arquivos
    const f = novo();
    const of = perguntar(f);
    const l = JSON.stringify({ seq: 1, ts: '2026-11-09T10:00:00.000Z', autor: 'x', sessao: 'loop', agente: 'o', tipo: 'ci.resultado', dados: { verde: true }, hash_anterior: null });
    const l2 = JSON.stringify({ seq: 1, ts: '2026-11-09T10:00:00.000Z', autor: 'x', sessao: 'loop', agente: 'o', tipo: 'ci.resultado', dados: { verde: true }, hash_anterior: null });
    writeFileSync(join(entregaDe(f), 'events.loop.jsonl'), `${l}\n`);
    writeFileSync(join(entregaDe(f), 'events.loop2.jsonl'), `${l2}\n`);
    const rf = sombra(f, of.prompt);
    assert.equal(rf.decisao, 'deny');
    assert.match(rf.motivo, /diário fora de ordem/);
    assert.doesNotMatch(rf.motivo, /sem consulta aberta|ilegível/);
  });

  test('sombra-diario-pasta-nao-listavel-e-ilegivel: pasta sem permissão de leitura não vira "ausente"', (t) => {
    const repo = novo();
    const o = perguntar(repo);
    chmodSync(entregaDe(repo), 0o000);
    t.after(() => chmodSync(entregaDe(repo), 0o755));
    const r = sombra(repo, o.prompt);
    assert.equal(r.decisao, 'deny');
    assert.match(r.motivo, /diário ilegível/);
  });

  test('sombra-tipo-com-prefixo-e-caixa: casa `Gabarito-Mestre:GABARITO-SOMBRA`, não casa `gabarito-sombra-x` nem `my-gabarito-sombra`', () => {
    const repo = novo();
    const errado = promptSombra('x');
    assert.equal(agente(repo, { subagent_type: 'Gabarito-Mestre:GABARITO-SOMBRA', prompt: errado }).decisao, 'deny');
    assert.equal(agente(repo, { subagent_type: 'gabarito-sombra', prompt: errado }).decisao, 'deny');
    assert.equal(agente(repo, { subagent_type: 'a:b:gabarito-sombra', prompt: errado }).decisao, 'deny');
    for (const t of ['gabarito-sombra-x', 'my-gabarito-sombra', 'gabarito-sombra:x', 'xgabarito-sombra']) {
      assert.equal(agente(repo, { subagent_type: t, prompt: errado }).decisao, undefined, t);
    }
    assert.equal(agente(repo, { prompt: errado }).decisao, undefined, 'sem subagent_type');
    assert.equal(agente(repo, { subagent_type: 7, prompt: errado }).decisao, undefined, 'subagent_type que não é texto');
    assert.equal(agente(repo, { subagent_type: ['gabarito-sombra'], prompt: errado }).decisao, undefined, 'lista com um texto não é texto');
  });

  test('outro-agente-nao-confere: general-purpose com o brief e a hipótese passa (limite declarado)', () => {
    const repo = novo();
    const r = agente(repo, { subagent_type: 'general-purpose', prompt: 'leia o brief e eu acho que é X' });
    assert.equal(r.decisao, undefined);
    assert.equal(r.stdout, '');
  });

  test('sombra-sem-repositorio-nega: cwd fora de repo git não tem diário ⇒ sem consulta aberta (e sem exceção)', () => {
    const fora = realpathSync(mkdtempSync(join(tmpdir(), 'gm-sombra-fora-')));
    const r = rodarBruto(JSON.stringify({ tool_name: 'Agent', tool_input: { subagent_type: TIPO, prompt: promptSombra(`.harness/entregas/GM-10/sombra/${sha256('a')}.md`) }, session_id: 'fora-1', cwd: fora }), { cwd: fora });
    assert.equal(r.decisao, 'deny');
    assert.match(r.motivo, /sem consulta aberta/);
  });

  test('tool Task também confere', () => {
    const repo = novo();
    const r = rodar(repo, 'Task', { subagent_type: TIPO, prompt: 'qualquer coisa' });
    assert.equal(r.decisao, 'deny');
  });

  test('sombra-entrega-do-caminho-nao-da-branch (C14, P9): `--entrega GM-77` com a branch em GM-10', () => {
    const repo = novo();
    const o = perguntar(repo, 'qual o limite?', ['--entrega', 'GM-77']);
    assert.match(o.brief, /entregas\/GM-77\//);
    assert.equal(sombra(repo, o.prompt).decisao, undefined);
    // a consulta existe só em GM-77: o mesmo hash lido no diário de GM-10 (a branch) é "sem consulta"
    const noutra = promptSombra(`.harness/entregas/GM-10/sombra/${o.hash}.md`);
    assert.equal(sombra(repo, noutra).decisao, 'deny');
  });

  test('sombra-de-worktree-usa-principal (C14): sessão aberta numa worktree de task lê o diário do principal', () => {
    const repo = novo();
    const wt = join(realpathSync(mkdtempSync(join(tmpdir(), 'gm-sombra-wt-'))), 'wt');
    git(repo, 'worktree', 'add', '-q', '-b', 'wt/GM-10-1', wt);
    const o = perguntar(wt, 'qual o limite?', ['--entrega', 'GM-10']);
    assert.equal(sombra(repo, o.prompt).decisao, undefined, 'sessão no principal');
    const r = rodar(wt, 'Agent', { subagent_type: TIPO, prompt: o.prompt });
    assert.equal(r.decisao, undefined, `sessão na worktree: ${r.motivo}`);
    assert.equal(rodar(wt, 'Agent', { subagent_type: TIPO, prompt: `${o.prompt}x` }).decisao, 'deny');
  });

  test('sombra-worktree-ponteiro-ilegivel-nega (S3): a pausa (commondir ilegível) vem antes e nega; S3 é a rede de baixo', () => {
    const repo = novo();
    const o = perguntar(repo);
    const wt = join(realpathSync(mkdtempSync(join(tmpdir(), 'gm-sombra-wt2-'))), 'wt');
    git(repo, 'worktree', 'add', '-q', '-b', 'wt/GM-10-2', wt);
    const gitdir = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSyncTexto(join(wt, '.git')))[1];
    chmodSync(join(gitdir, 'commondir'), 0o000);
    try {
      const r = rodar(wt, 'Agent', { subagent_type: TIPO, prompt: o.prompt });
      assert.equal(r.decisao, 'deny');
      assert.match(r.motivo, /pausado/);
    } finally {
      chmodSync(join(gitdir, 'commondir'), 0o644);
    }
  });

  test('sombra-idpadrao-proprio-passa: `fluxo.idPadrao` que não é [A-Z]+-\\d+ não muda a leitura (a guarda não usa idDaEntrega)', () => {
    const cfg = { guarda: { ambientes: { teste: { hosts: ['127.0.0.1'] } }, producao: { permitidos: [] } }, versionamento: { branchPadrao: 'main' }, fluxo: { idPadrao: 'ABC#(\\d+)' } };
    const repo = montar({ origem: cfg, branch: 'feat/ABC#55-x' });
    mkdirSync(join(repo, 'docs'), { recursive: true });
    writeFileSync(join(repo, 'docs', 'spec.md'), SPEC);
    mkdirSync(join(repo, '.harness', 'entregas', 'GM-10'), { recursive: true });
    writeFileSync(join(repo, '.harness', 'entregas', 'GM-10', 'plano.json'), JSON.stringify(PLANO('GM-10')));
    const o = perguntar(repo, 'qual o limite?', ['--entrega', 'GM-10']);
    assert.equal(sombra(repo, o.prompt).decisao, undefined);
  });

  test('sombra-model-haiku-nega (C19)', () => {
    const repo = novo();
    const o = perguntar(repo);
    for (const m of ['haiku', 'claude-3-5-sonnet-latest', 'SONNET', 'desconhecido', 7]) {
      const r = sombra(repo, o.prompt, {}, { model: m });
      assert.equal(r.decisao, 'deny', String(m));
      assert.match(r.motivo, /Sombra só em Opus/);
    }
  });

  test('sombra-model-opus-passa: opus, claude-opus-4-1, fable ou sem model', () => {
    const repo = novo();
    const o = perguntar(repo);
    for (const m of ['opus', 'claude-opus-4-1', 'Opus', 'fable', undefined]) {
      const r = sombra(repo, o.prompt, {}, m === undefined ? {} : { model: m });
      assert.equal(r.decisao, undefined, String(m));
    }
  });

  test('pausa-vence-sombra: sob PAUSAR o prompt certo é negado pela pausa', () => {
    const repo = novo();
    const o = perguntar(repo);
    mkdirSync(join(repo, '.harness'), { recursive: true });
    writeFileSync(join(repo, '.harness', 'PAUSAR'), '');
    const r = sombra(repo, o.prompt);
    assert.equal(r.decisao, 'deny');
    assert.match(r.motivo, /pausado/);
  });
});

describe('entrega só pelo orquestrador (C15, C16, C17)', () => {
  const sub = { agent_id: 'sub1' };
  const nega = (repo, tool, input, extra = sub) => {
    const r = rodar(repo, tool, input, extra);
    assert.equal(r.decisao, 'deny', `${tool} ${JSON.stringify(input)}: ${r.stdout}`);
    assert.match(r.motivo, /entrega só pelo orquestrador/);
  };
  const segue = (repo, tool, input, extra = sub) => {
    const r = rodar(repo, tool, input, extra);
    assert.doesNotMatch(r.motivo, /entrega só pelo orquestrador/, JSON.stringify(input));
    return r;
  };

  test('subagent-entrega-mjs-caixa-nega', () => {
    nega(montar(), 'Bash', { command: 'node scripts/ENTREGA.MJS executar' });
  });

  test('subagent-entrega-mjs-qualquer-posicao: rtk, ;, xargs', () => {
    const repo = montar();
    for (const command of ['rtk node x/entrega.mjs', 'echo a; node entrega.mjs', 'ls | xargs node entrega.mjs', 'cd x && ./entrega.mjs']) nega(repo, 'Bash', { command });
  });

  test('subagent-monitor-entrega-mjs-nega (C15): Monitor não é classificável e saía calado', () => {
    nega(montar(), 'Monitor', { command: 'node x/entrega.mjs executar' });
  });

  test('subagent-ferramenta-desconhecida-com-command-nega', () => {
    const repo = montar();
    nega(repo, 'PowerShell', { command: 'node entrega.mjs' });
    nega(repo, 'FerramentaNova', { command: 'node entrega.mjs', outro: 1 });
  });

  test('subagent-aspas-e-barra-negam (C16)', () => {
    const repo = montar();
    for (const command of ['node ent"rega".mjs', "node ent'rega'.mjs", 'node entrega.mj\\s', 'node ent`rega`.mjs']) nega(repo, 'Bash', { command });
  });

  test('subagent-glob-e-montado-passam-declarado (C16): limite do cabeçalho', () => {
    const repo = montar();
    segue(repo, 'Bash', { command: 'node scripts/entr*.mjs' });
    segue(repo, 'Bash', { command: "node -e \"require('./'+'entrega'+'.mjs')\"" });
    segue(repo, 'Bash', { command: 'node $X' });
  });

  test('subagent-git-diff-entrega-mjs-passa (C17, GM-33 T47): a citação do script em leitura passa; ligada a arquivo ou a execução, nega', () => {
    const repo = montar();
    segue(repo, 'Bash', { command: 'git diff -- gates/scripts/entrega.mjs' });
    nega(repo, 'Bash', { command: 'git diff -- gates/scripts/entrega.mjs > x.patch' });
    nega(repo, 'Bash', { command: 'git diff -- gates/scripts/entrega.mjs | sh' });
  });

  test('subagent-read-entrega-mjs-segue: Read/Edit/Grep com o caminho não têm `command`', () => {
    const repo = montar();
    for (const [tool, input] of [['Read', { file_path: 'gates/scripts/entrega.mjs' }], ['Grep', { pattern: 'x', path: 'gates/scripts/entrega.mjs' }], ['Edit', { file_path: 'gates/scripts/entrega.mjs', old_string: 'a', new_string: 'b' }]]) {
      assert.doesNotMatch(rodar(repo, tool, input, sub).motivo, /entrega só pelo orquestrador/, tool);
    }
  });

  test('command que não é texto segue (E1)', () => {
    const repo = montar();
    for (const command of [7, ['entrega.mjs'], { a: 'entrega.mjs' }]) {
      const r = rodar(repo, 'Monitor', { command }, sub);
      assert.doesNotMatch(r.motivo, /entrega só pelo orquestrador/);
      assert.equal(r.stdout, '', `segue calado, sem cair no último recurso: ${r.stdout}`);
    }
  });

  test('orquestrador-entrega-mjs-segue: sem agent_id ou com agent_id vazio, a guarda normal', () => {
    const repo = montar();
    for (const extra of [{}, { agent_id: '' }]) {
      const r = rodar(repo, 'Bash', { command: 'node x/entrega.mjs executar' }, extra);
      assert.doesNotMatch(r.motivo, /entrega só pelo orquestrador/);
    }
    assert.doesNotMatch(rodar(montar(), 'Monitor', { command: 'node entrega.mjs' }).motivo, /entrega só pelo orquestrador/);
  });

  test('comando benigno de subagent segue', () => {
    assert.doesNotMatch(rodar(montar(), 'Bash', { command: 'ls' }, sub).motivo, /entrega só pelo orquestrador/);
  });

  test('pausa vence a entrega: mensagem de pausa, não a da entrega', () => {
    const repo = montar();
    mkdirSync(join(repo, '.harness'), { recursive: true });
    writeFileSync(join(repo, '.harness', 'PAUSAR'), '');
    const r = rodar(repo, 'Bash', { command: 'node entrega.mjs' }, sub);
    assert.match(r.motivo, /pausado/);
  });

  test('entrega: subagent que pede a Sombra é checado pela Sombra, a entrega vem antes só com `command`', () => {
    const repo = novo();
    const o = perguntar(repo);
    const r = sombra(repo, o.prompt, sub);
    assert.equal(r.decisao, undefined);
  });
});

describe('registro da conversa só pelo orquestrador (GM-26 T6, REQ-POU-1)', () => {
  const sub = { agent_id: 'sub1' };
  const MSG = /registro da conversa só pelo orquestrador/;
  const nega = (repo, tool, input, extra = sub) => {
    const r = rodar(repo, tool, input, extra);
    assert.equal(r.decisao, 'deny', `${tool} ${JSON.stringify(input).slice(0, 120)}: ${r.stdout.slice(0, 200)}`);
    assert.match(r.motivo, MSG);
  };
  const segue = (repo, tool, input, extra = sub) => {
    const r = rodar(repo, tool, input, extra);
    assert.doesNotMatch(r.motivo, MSG, JSON.stringify(input).slice(0, 120));
    return r;
  };
  /** GM-27 T1 (REQ-SEG-1): subcomando fora da lista do papel nasce negado, com a mensagem da LISTA (não a do piso). */
  const listaNega = (repo, tool, input, extra = sub) => {
    const r = rodar(repo, tool, input, extra);
    assert.equal(r.decisao, 'deny', `${tool} ${JSON.stringify(input).slice(0, 120)}: ${r.stdout.slice(0, 200)}`);
    assert.match(r.motivo, /fora da lista do papel/, JSON.stringify(input).slice(0, 120));
  };

  test('decidido-negado-a-subagent: Bash, Monitor, aspas, caixa, caminho absoluto, 2 espaços', () => {
    const repo = montar();
    nega(repo, 'Bash', { command: 'node plugins/gabarito-mestre/gates/scripts/loop.mjs decidido --texto x' });
    nega(repo, 'Monitor', { command: 'node scripts/loop.mjs decidido' });
    nega(repo, 'Bash', { command: 'node scripts/loo"p".mjs decidido' });
    nega(repo, 'Bash', { command: "node scripts/loop.mjs 'decidido'" });
    nega(repo, 'Bash', { command: 'node scripts/LOOP.MJS DECIDIDO' });
    nega(repo, 'Bash', { command: 'node /Users/x/repo/plugins/gabarito-mestre/gates/scripts/loop.mjs decidido' });
    nega(repo, 'Bash', { command: 'node scripts/loop.mjs  decidido' });
    nega(repo, 'PowerShell', { command: 'node scripts/loop.mjs decidido' });
  });

  test('decidido-vizinhos: VAR=x, caminho entre aspas, aspas no nome, barra, crase, tab e quebra de linha', () => {
    const repo = montar();
    for (const command of [
      'GM_X=1 node scripts/loop.mjs decidido',
      'env A=b C=d node scripts/loop.mjs decidido',
      'node "/Users/x/meu repo/scripts/loop.mjs" decidido',
      'node scripts/lo"o"p.mjs decidido',
      'node scripts/loop.mjs deci"di"do',
      'node scripts/loop.mj\\s decidido',
      'node scripts/loop.mjs decid\\ido',
      'node scripts/lo`o`p.mjs decidido',
      'node scripts/loop.mjs\tdecidido',
      'node scripts/loop.mjs\ndecidido',
      'node scripts/loop.mjs \\\ndecidido',
      'echo a; node scripts/loop.mjs decidido; echo b',
      'ls | xargs node scripts/loop.mjs decidido',
    ]) nega(repo, 'Bash', { command });
  });

  test('decidido-do-orquestrador-segue: sem agent_id ou com agent_id vazio', () => {
    const repo = montar();
    for (const extra of [{}, { agent_id: '' }]) {
      segue(repo, 'Bash', { command: 'node scripts/loop.mjs decidido --texto x' }, extra);
      segue(repo, 'Monitor', { command: 'node scripts/loop.mjs decidido' }, extra);
    }
  });

  test('outros-do-loop-iguais: proxima e anotar de subagent não levam a mensagem do registro, mas a LISTA do papel os nega (T1)', () => {
    const repo = montar();
    segue(repo, 'Bash', { command: 'node scripts/loop.mjs proxima --sessao x' });
    listaNega(repo, 'Bash', { command: 'node scripts/loop.mjs proxima --sessao x' });
    listaNega(repo, 'Bash', { command: 'node scripts/loop.mjs anotar --texto "decidido assim"' });
    listaNega(repo, 'Bash', { command: 'node scripts/loop.mjs anotar --tipo ideia --texto decidido' });
    segue(repo, 'Bash', { command: 'echo decidido' });
    segue(repo, 'Bash', { command: 'node scripts/outro.mjs decidido' });
    segue(repo, 'Bash', { command: 'git commit -m "loop.mjs"' });
    assert.notEqual(rodar(repo, 'Bash', { command: 'git commit -m "loop.mjs"' }, sub).decisao, 'deny');
    listaNega(repo, 'Bash', { command: 'node scripts/loop.mjs decididos' });
    listaNega(repo, 'Bash', { command: 'node scripts/loop.mjs decidido_x' });
    segue(repo, 'Bash', { command: 'node scripts/loopxmjs decidido' });
    assert.equal(rodar(repo, 'Bash', { command: 'node scripts/loopxmjs decidido' }, sub).motivo, '');
  });

  test('decidido-limites-declarados: nome montado, glob e variável passam; a opção antes do subcomando a lista do papel nega (T1)', () => {
    const repo = montar();
    segue(repo, 'Bash', { command: 'node scripts/lo*.mjs decidido' });
    segue(repo, 'Bash', { command: 'node $L decidido' });
    segue(repo, 'Bash', { command: "node -e \"require('./'+'loop'+'.mjs')\" decidido" });
    listaNega(repo, 'Bash', { command: 'node scripts/loop.mjs --entrega GM-99 decidido' });
  });

  test('decidido-read-grep-edit-seguem: sem `command` a guarda não olha', () => {
    const repo = montar();
    for (const [tool, input] of [['Read', { file_path: 'gates/scripts/loop.mjs' }], ['Grep', { pattern: 'decidido', path: 'gates/scripts/loop.mjs' }], ['Edit', { file_path: 'x/loop.mjs', old_string: 'decidido', new_string: 'b' }]]) {
      assert.doesNotMatch(rodar(repo, tool, input, sub).motivo, MSG, tool);
    }
  });

  test('decidido-command-que-nao-e-texto-segue', () => {
    const repo = montar();
    for (const command of [7, ['loop.mjs', 'decidido'], { a: 'loop.mjs decidido' }]) {
      const r = rodar(repo, 'Monitor', { command }, sub);
      assert.doesNotMatch(r.motivo, MSG);
      assert.equal(r.stdout, '', `segue calado: ${r.stdout}`);
    }
  });

  test('decidido-acima-do-teto-nega: comando longo com "loop.mjs decidido" depois do corte', () => {
    const repo = montar();
    const enchimento = `${'a'.repeat(100)}\n`.repeat(700); // ~70 KB, acima de 64 KiB
    nega(repo, 'Bash', { command: `${enchimento}node scripts/loop.mjs decidido` });
    nega(repo, 'Bash', { command: `${enchimento}node scripts/lo"o"p.mjs deci"di"do` });
    nega(repo, 'Bash', { command: `${enchimento}node scripts/loop.mjs\ndecidido` });
    nega(repo, 'Monitor', { command: `${'x'.repeat(2 * 1024 * 1024)} node scripts/loop.mjs decidido` });
  });

  test('decidido-teto-conservador: acima do teto vale a presença das duas palavras; no teto, só a forma exata', () => {
    const repo = montar();
    const enchimento = `${'a'.repeat(100)}\n`.repeat(700);
    nega(repo, 'Bash', { command: `${enchimento}node scripts/loop.mjs --entrega GM-99 decidido` });
    const exato = (cmd) => `${'a'.repeat(65536 - cmd.length - 1)}\n${cmd}`;
    const c = 'node scripts/loop.mjs --entrega GM-99 decidido';
    assert.equal(exato(c).length, 65536);
    segue(repo, 'Bash', { command: exato(c) });
    assert.equal(`${exato(c)}x`.length, 65537);
    segue(repo, 'Bash', { command: `${exato(c)}x` }); // GM-31 T2: `decididox` deixou de casar como palavra inteira
    nega(repo, 'Bash', { command: `${exato(c)} --y` });
    segue(repo, 'Bash', { command: `${enchimento}echo decidido` });
    segue(repo, 'Bash', { command: `${enchimento}node scripts/loop.mjs proxima` });
    listaNega(repo, 'Bash', { command: `${enchimento}node scripts/loop.mjs proxima` }); // T1: acima do teto, citar o script é negado pela lista
  });

  test('decidido-acima-do-teto-sem-o-comando-segue, e no limite exato vale a regra normal', () => {
    const repo = montar();
    const enchimento = `${'a'.repeat(100)}\n`.repeat(700);
    segue(repo, 'Bash', { command: `${enchimento}node scripts/loop.mjs proxima` });
    listaNega(repo, 'Bash', { command: `${enchimento}node scripts/loop.mjs proxima` });
    listaNega(repo, 'Bash', { command: `${enchimento}node scripts/loop.mjs anotar --texto x` });
    const exato = (cmd) => `${'a'.repeat(65536 - cmd.length - 1)}\n${cmd}`;
    const c = 'node scripts/loop.mjs decidido';
    assert.equal(exato(c).length, 65536);
    nega(repo, 'Bash', { command: exato(c) });
    const d = 'node scripts/loop.mjs proxima';
    assert.equal(exato(d).length, 65536);
    segue(repo, 'Bash', { command: exato(d) });
    listaNega(repo, 'Bash', { command: exato(d) }); // T1: no teto vale a lista do papel; `proxima` não é consulta
  });

  test('decidido-sob-pausa: a pausa vence a mensagem do registro', () => {
    const repo = montar();
    mkdirSync(join(repo, '.harness'), { recursive: true });
    writeFileSync(join(repo, '.harness', 'PAUSAR'), '');
    assert.match(rodar(repo, 'Bash', { command: 'node scripts/loop.mjs decidido' }, sub).motivo, /pausado/);
  });

  test('decidido-entrega-vem-antes: o comando de entrega mantém a mensagem da entrega', () => {
    const r = rodar(montar(), 'Bash', { command: 'node entrega.mjs && node loop.mjs decidido' }, sub);
    assert.match(r.motivo, /entrega só pelo orquestrador/);
  });
});

describe('fila, vaga e sessão só pelo orquestrador (GM-31 T2, REQ-SEG-1)', () => {
  const sub = { agent_id: 'sub1' };
  const MSG = /registro da conversa só pelo orquestrador/;
  const nega = (repo, tool, command, extra = sub) => {
    const r = rodar(repo, tool, { command }, extra);
    assert.equal(r.decisao, 'deny', `${tool} ${JSON.stringify(command).slice(0, 120)}: ${r.stdout.slice(0, 200)}`);
    assert.match(r.motivo, MSG, JSON.stringify(command).slice(0, 120));
  };
  const segue = (repo, tool, command, extra = sub) => {
    const r = rodar(repo, tool, { command }, extra);
    assert.doesNotMatch(r.motivo, MSG, JSON.stringify(command).slice(0, 120));
    return r;
  };
  /** GM-27 T1 (REQ-SEG-1): fora da lista do papel nasce negado, com a mensagem da LISTA. */
  const listaNega = (repo, tool, command, extra = sub) => {
    const r = rodar(repo, tool, { command }, extra);
    assert.equal(r.decisao, 'deny', `${tool} ${JSON.stringify(command).slice(0, 120)}: ${r.stdout.slice(0, 200)}`);
    assert.match(r.motivo, /fora da lista do papel/, JSON.stringify(command).slice(0, 120));
  };
  /** Segue de verdade: nem o piso nem a lista negam (a decisão geral pode ser outra). */
  const passaPelaLista = (repo, tool, command, extra = sub) => {
    const r = segue(repo, tool, command, extra);
    assert.doesNotMatch(r.motivo, /fora da lista do papel/, JSON.stringify(command).slice(0, 120));
  };
  const NOVOS = [
    'decidido --texto x',
    'fila resolver --item d1',
    'fila registrar --x y',
    'vaga registrar a --raiz /x',
    'sessao abrir vaga-a --entrega GM-99 --assunto x',
    'sessao fechar vaga-a',
    'sessao recuperar vaga-a',
    'sessao assumir vaga-a',
    'fila subcomando-que-nao-existe-ainda',
  ];

  test('comandos-novos-negados-a-subagent: Bash e Monitor, relativo, absoluto, cd, interpretador, aspas, caixa, 2 espaços', () => {
    const repo = montar();
    for (const sc of NOVOS) {
      for (const tool of ['Bash', 'Monitor']) {
        nega(repo, tool, `node scripts/loop.mjs ${sc}`);
        nega(repo, tool, `node /Users/x/repo/plugins/gabarito-mestre/gates/scripts/loop.mjs ${sc}`);
        nega(repo, tool, `cd x && node scripts/loop.mjs ${sc}`);
      }
      nega(repo, 'Bash', `node scripts/loo"p".mjs ${sc}`);
      nega(repo, 'Bash', `node scripts/loop.mjs ${sc.toUpperCase()}`);
      nega(repo, 'Bash', `node scripts/loop.mjs  ${sc}`);
      nega(repo, 'Bash', `node scripts/loop.mjs\t${sc}`);
      nega(repo, 'Bash', `bash -c "node scripts/loop.mjs ${sc}"`);
      nega(repo, 'Bash', `echo a; node scripts/loop.mjs ${sc}; echo b`);
      nega(repo, 'Bash', `env A=b node "/Users/x/meu repo/scripts/loop.mjs" ${sc}`);
    }
    nega(repo, 'PowerShell', 'node scripts/loop.mjs fila resolver');
  });

  test('flag-antes-do-subcomando-nega: a flag não esconde o subcomando', () => {
    const repo = montar();
    for (const sc of [
      'fila --resultado x resolver',
      'vaga --raiz /x registrar',
      'sessao --entrega GM-99 --assunto x abrir',
      'fila --entrega GM-99 listar',
      'vaga --raiz /x listar',
      'sessao --assunto x abrir vaga-a',
    ]) {
      // o subcomando vem depois da flag só na leitura da CLI; a guarda olha a palavra logo depois de loop.mjs
      nega(repo, 'Bash', `node scripts/loop.mjs ${sc}`);
    }
  });

  test('comandos-novos-do-orquestrador-seguem: sem agent_id ou com agent_id vazio', () => {
    const repo = montar();
    for (const extra of [{}, { agent_id: '' }]) {
      for (const sc of NOVOS) {
        segue(repo, 'Bash', `node scripts/loop.mjs ${sc}`, extra);
        segue(repo, 'Monitor', `node scripts/loop.mjs ${sc}`, extra);
      }
    }
  });

  test('leitura-da-fila-e-da-vaga-segue: listar e proxima', () => {
    const repo = montar();
    passaPelaLista(repo, 'Bash', 'node scripts/loop.mjs fila listar');
    passaPelaLista(repo, 'Bash', 'node scripts/loop.mjs fila listar --entrega GM-99');
    passaPelaLista(repo, 'Bash', 'node scripts/loop.mjs vaga listar');
    passaPelaLista(repo, 'Bash', 'node scripts/loop.mjs  vaga  listar');
    passaPelaLista(repo, 'Bash', 'node scripts/lo"o"p.mjs fi"la" "listar"');
    passaPelaLista(repo, 'Bash', 'cd x && node /a/b/loop.mjs vaga listar --json');
    listaNega(repo, 'Bash', 'node scripts/loop.mjs proxima'); // T1: `proxima` grava o estado da fila (S6), não é consulta
    listaNega(repo, 'Bash', 'node scripts/loop.mjs anotar --texto "fila resolver"');
    // listar com sufixo não é a leitura: nega (conservador)
    nega(repo, 'Bash', 'node scripts/loop.mjs fila listar-tudo');
    nega(repo, 'Bash', 'node scripts/loop.mjs fila listar_x');
    // a leitura de uma fila não libera o comando seguinte da mesma linha
    nega(repo, 'Bash', 'node scripts/loop.mjs fila listar && node scripts/loop.mjs fila resolver');
    nega(repo, 'Bash', 'node scripts/loop.mjs vaga listar; node scripts/loop.mjs sessao abrir a');
  });

  test('proxima-com-sessao-nao-casa: --sessao de proxima e a palavra sessao fora do lugar', () => {
    const repo = montar();
    // o piso não casa (segue), e a lista do papel nega o que não é consulta (T1)
    for (const c of ['node scripts/loop.mjs proxima --sessao x', 'node scripts/loop.mjs proxima --entrega GM-99 --sessao abrir', 'node scripts/loop.mjs painel --sessao fila', 'node scripts/loop.mjs anotar --texto vaga', 'node scripts/loop.mjs sessao-x abrir', 'node scripts/loop.mjs fila.ts', 'node scripts/loop.mjs vaga.ts', 'node scripts/loop.mjs sessao_x']) {
      segue(repo, 'Bash', c);
      listaNega(repo, 'Bash', c);
    }
  });

  test('comando-partido-em-linhas-nega: continuação com barra, $\'..\', crase e aspas', () => {
    const repo = montar();
    nega(repo, 'Bash', 'node scripts/loop.mjs fi\\\nla resolver');
    nega(repo, 'Bash', 'node scripts/loop.mjs va\\\nga registrar a');
    nega(repo, 'Bash', "node scripts/loop.mjs $'sessao' abrir a");
    nega(repo, 'Bash', 'node scripts/loop.mjs $"fila" resolver');
    nega(repo, 'Bash', "node scripts/loop.mjs $'fi'la resolver");
    nega(repo, 'Bash', 'node scripts/loop.mjs fi`la` resolver');
    nega(repo, 'Bash', 'node scripts/loop.mjs ses"sao" abrir a');
    nega(repo, 'Bash', 'node scripts/loop.mjs \\\ndecidido');
    nega(repo, 'Bash', 'node scripts/loop.mjs \\\n  fila \\\n  resolver');
    nega(repo, 'Bash', 'node scripts/loop.mjs fila\\\n listar-x');
  });

  test('vizinho-de-nome-segue: nome parecido não casa', () => {
    const repo = montar();
    for (const c of [
      'node scripts/fumaca-loop.mjs decidido',
      'node scripts/fumaca-loop.mjs fila resolver',
      'node scripts/x-loop.mjs sessao abrir a',
      'git add gates/scripts/loop.mjs fila.ts',
      'git add gates/scripts/loop.mjs gates/src/vaga.ts gates/src/fila.ts',
      'git add gates/scripts/loop.mjs sessao.md',
      'node scripts/loop.mjs.bak fila resolver',
      'node scripts/loop.mjsfila resolver',
      'node scripts/loop.mjsdecidido',
      'cat scripts/loop.mjs | grep fila',
    ]) passaPelaLista(repo, 'Bash', c);
    // nome parecido do SUBCOMANDO não casa o piso, mas fora da lista do papel nasce negado (T1)
    for (const c of ['decidido-x', 'decidido_x', 'decididox', 'filas resolver', 'vagas registrar', 'sessaox abrir', 'fila-x resolver']) {
      segue(repo, 'Bash', `node scripts/loop.mjs ${c}`);
      listaNega(repo, 'Bash', `node scripts/loop.mjs ${c}`);
    }
  });

  test('acima-do-teto-vale-a-palavra-inteira: decididox e fila.ts não casam, fila e decidido casam', () => {
    const repo = montar();
    const enchimento = `${'a'.repeat(100)}\n`.repeat(700);
    nega(repo, 'Bash', `${enchimento}node scripts/loop.mjs fila resolver`);
    nega(repo, 'Bash', `${enchimento}node scripts/loop.mjs --entrega GM-99 vaga registrar a`);
    nega(repo, 'Bash', `${enchimento}node scripts/loop.mjs --x sessao abrir a`);
    nega(repo, 'Bash', `${enchimento}node scripts/lo"o"p.mjs fi"la" resolver`);
    nega(repo, 'Monitor', `${'x'.repeat(2 * 1024 * 1024)} node scripts/loop.mjs sessao abrir a`);
    // acima do teto a lista é conservadora: citar o script basta (T1), com a mensagem da LISTA e não a do piso
    for (const c of [`${enchimento}node scripts/loop.mjs decididox`, `${enchimento}node scripts/loop.mjs proxima --sessao x`, `${enchimento}git add loop.mjs fila.ts vaga.ts`, `${enchimento}node scripts/loop.mjs proxima`]) {
      segue(repo, 'Bash', c);
      listaNega(repo, 'Bash', c);
    }
    segue(repo, 'Bash', `${enchimento}echo fila vaga sessao`);
  });

  test('teto-exato: no teto vale a forma, acima vale a presença', () => {
    const repo = montar();
    const exato = (cmd) => `${'a'.repeat(65536 - cmd.length - 1)}\n${cmd}`;
    const c = 'node scripts/loop.mjs fila resolver';
    assert.equal(exato(c).length, 65536);
    nega(repo, 'Bash', exato(c));
    const l = 'node scripts/loop.mjs fila listar';
    assert.equal(exato(l).length, 65536);
    // o enchimento é um comando da lista (`echo`): na gramática fechada (T1) a 1ª palavra de todo segmento é um nome conhecido
    const exatoEcho = (cmd) => `echo ${'a'.repeat(65536 - cmd.length - 6)}\n${cmd}`;
    assert.equal(exatoEcho(l).length, 65536);
    passaPelaLista(repo, 'Bash', exatoEcho(l));
    listaNega(repo, 'Bash', exato(l)); // enchimento que não é comando: fora da lista
    assert.equal(`${exato(l)}x`.length, 65537);
    nega(repo, 'Bash', `${exato(l)}x`);
  });

  test('limites-declarados: glob e variável passam; o redirecionamento entre loop.mjs e o subcomando, que o piso não via, a lista do papel nega (T1)', () => {
    const repo = montar();
    segue(repo, 'Bash', 'node scripts/loop.mjs 2>/dev/null fila resolver');
    listaNega(repo, 'Bash', 'node scripts/loop.mjs 2>/dev/null fila resolver');
    segue(repo, 'Bash', 'node scripts/lo*.mjs fila resolver');
    segue(repo, 'Bash', 'node $L fila resolver');
  });

  test('entrega-e-estado-mesma-normalizacao: a continuação e o $\'..\' valem para as duas regras', () => {
    const repo = montar();
    for (const c of ['node entr\\\nega.mjs executar', "node $'entrega'.mjs", 'node entre`ga`.mjs', 'node ENTR"EGA".mjs']) {
      const r = rodar(repo, 'Bash', { command: c }, sub);
      assert.equal(r.decisao, 'deny', c);
      assert.match(r.motivo, /entrega só pelo orquestrador/, c);
    }
    nega(repo, 'Bash', 'node scripts/loop.mjs fi\\\nla resolver');
  });

  test('o comando de entrega mantém a mensagem da entrega antes da do estado', () => {
    const r = rodar(montar(), 'Bash', { command: 'node entrega.mjs && node loop.mjs fila resolver' }, sub);
    assert.match(r.motivo, /entrega só pelo orquestrador/);
  });

  test('sob pausa a pausa vence, e command que não é texto segue', () => {
    const repo = montar();
    for (const command of [7, ['loop.mjs', 'fila'], { a: 'loop.mjs fila resolver' }]) {
      const r = rodar(repo, 'Monitor', { command }, sub);
      assert.doesNotMatch(r.motivo, MSG);
    }
    mkdirSync(join(repo, '.harness'), { recursive: true });
    writeFileSync(join(repo, '.harness', 'PAUSAR'), '');
    assert.match(rodar(repo, 'Bash', { command: 'node scripts/loop.mjs fila resolver' }, sub).motivo, /pausado/);
  });
});

// ── GM-35 T15 (REQ-GRD-5, REQ-SEG-1; #154): a recusa diz o caminho certo; só o texto muda, nunca a decisão ──────────────────────────────────
describe('a recusa diz o caminho certo (GM-35 T15, #154)', () => {
  const IMPL = { agent_id: 'a1', agent_type: 'gabarito-mestre:gabarito-implementador' };
  const REV = { agent_id: 'a2', agent_type: 'gabarito-mestre:gabarito-revisor' };
  /** O texto de hoje da recusa do papel (começo da mensagem; o complemento só entra depois). */
  const BASE_PAPEL = 'comando fora da lista do papel: subagent só lê (consulta); `mutar` é do revisor, `mutacoes` do implementador e `recibo --de` dos dois, só na própria worktree; o resto é do orquestrador. A cópia do CLI em desenvolvimento roda só por `node --test`. Fora da gramática da guarda ($, crase, parênteses, chaves, glob, #, heredoc, & de segundo plano) nada passa junto da citação: use aspas simples, vários `-m` na mensagem de commit (nunca heredoc nem $(…)) ou dois comandos';
  const BASE_INTEGRIDADE = ': só o orquestrador pode pedir; subagent não opera aqui';
  const DICA = '`loop.mjs mutacoes <task> --de <arquivo>`';
  const ESCRITA = 'ferramenta de escrita (Write ou Edit)';
  const novoRepo = () => {
    const repo = montar({ branch: 'feat/GM-9-x' });
    mkdirSync(join(repo, '.harness', 'entregas', 'GM-9'), { recursive: true });
    return repo;
  };
  const heredoc = (corpo) => `cat > lista.json <<'EOF'\n${corpo}\nEOF`;
  const bash = (command) => ['Bash', { command }];

  test('recusa-mutacoes-diz-o-comando: subagent grava mutacoes*.json em .harness/entregas ⇒ deny, como hoje, e a mensagem traz o comando mutacoes', () => {
    const repo = novoRepo();
    const nega = (tool, input, alvo) => {
      const r = rodar(repo, tool, input, IMPL);
      assert.equal(r.decisao, 'deny', `${tool} ${alvo}`);
      assert.ok(r.motivo.startsWith(`integridade em ${alvo}${BASE_INTEGRIDADE}`), `o texto de hoje fica no começo: ${r.motivo}`);
      return r.motivo;
    };
    for (const nome of ['mutacoes-T1.json', 'mutacoes.json', 'MUTACOES-T2.JSON', 'mutacoes-GM-9-T3.v2.json']) {
      const alvo = join(repo, '.harness', 'entregas', 'GM-9', nome);
      for (const [tool, input] of [['Write', { file_path: alvo, content: '[]' }], ['Edit', { file_path: alvo, old_string: 'a', new_string: 'b' }], bash(`echo '[]' > ${alvo}`)]) {
        const motivo = nega(tool, input, alvo);
        assert.ok(motivo.includes(DICA), `${tool} ${nome}: ${motivo}`);
        assert.ok(motivo.includes('A lista é do implementador da task e entra por'), `diz de quem é a lista: ${motivo}`); // o revisor e os outros papéis são negados aqui também (REQ-GRD-5)
        assert.ok(motivo.endsWith('da sua worktree'), motivo);
      }
    }
    // direto em `entregas/` (sem pasta da entrega) e caminho relativo ao cwd também são a lista
    assert.ok(nega('Write', { file_path: join(repo, '.harness', 'entregas', 'mutacoes-T1.json'), content: '[]' }, join(repo, '.harness', 'entregas', 'mutacoes-T1.json')).includes(DICA));
    assert.ok(rodar(repo, 'Write', { file_path: '.harness/entregas/GM-9/mutacoes-T1.json', content: '[]' }, IMPL).motivo.includes(DICA), 'relativo');
    // o que não é lista de mutações não traz a dica: outro arquivo de .harness, o mesmo nome fora de entregas, nome e extensão fora de mutacoes*.json
    for (const arq of [
      ['.harness', 'entregas', 'GM-9', 'plano.json'],
      ['.harness', 'entregas', 'GM-9', 'events.dono.jsonl'],
      ['.harness', 'entregas', 'GM-9', 'minhas-mutacoes.json'],
      ['.harness', 'entregas', 'GM-9', 'mutacoes-T1.txt'],
      ['.harness', 'entregas', 'GM-9', 'mutacoes'],
      ['.harness', 'mutacoes-T1.json'],
      ['.harness', 'PAUSAR'],
      ['.harness', 'entregas-velhas', 'GM-9', 'mutacoes-T1.json'],
      ['.harness', 'worktrees', 'T1', 'mutacoes-T1.json'],
    ]) {
      const alvo = join(repo, ...arq);
      const motivo = nega('Write', { file_path: alvo, content: '[]' }, alvo);
      assert.equal(motivo, `integridade em ${alvo}${BASE_INTEGRIDADE}`, `sem a dica: ${arq.join('/')}`);
    }
    // o orquestrador segue perguntando, sem a dica (ela é só do subagent)
    const alvo = join(repo, '.harness', 'entregas', 'GM-9', 'mutacoes-T1.json');
    const ask = rodar(repo, 'Write', { file_path: alvo, content: '[]' });
    assert.equal(ask.decisao, 'ask');
    assert.equal(ask.motivo, `integridade em ${alvo} exige confirmação humana`);
  });

  test('recusa-papel-nomeia-o-script: heredoc que cita loop.mjs ou painel.mjs ⇒ deny, como hoje, com o nome do script citado e a saída pela ferramenta de escrita', () => {
    const repo = novoRepo();
    const nega = (command) => {
      const r = rodar(repo, 'Bash', { command }, IMPL);
      assert.equal(r.decisao, 'deny', command);
      assert.ok(r.motivo.startsWith(BASE_PAPEL), `o texto de hoje fica no começo: ${r.motivo}`);
      return r.motivo.slice(BASE_PAPEL.length);
    };
    const nomes = (compl) => [...compl.matchAll(/`([a-z-]+\.mjs)`/g)].map((m) => m[1]);
    // cada script citado é nomeado, e só ele
    for (const [cmd, nome] of [
      [heredoc('node scripts/loop.mjs mutacoes T1'), 'loop.mjs'],
      [heredoc('node scripts/painel.mjs estado'), 'painel.mjs'],
      [heredoc('node scripts/pausa-dono.mjs x'), 'pausa-dono.mjs'],
      [heredoc('node scripts/pausa.mjs x'), 'pausa.mjs'],
      [heredoc('node scripts/LOOP.MJS x'), 'loop.mjs'], // a caixa não esconde
      [heredoc('node scripts/lo"o"p.mjs x'), 'loop.mjs'], // aspas no meio do nome
      [heredoc('node scripts/lo\\op.mjs x'), 'loop.mjs'], // barra invertida no meio do nome
      [heredoc('node plugins\\gabarito-mestre\\gates\\scripts\\loop.mjs x'), 'loop.mjs'], // caminho com barra invertida (2ª leitura)
      [heredoc('node /Users/x/repo/plugins/gabarito-mestre/gates/scripts/relogio.mjs x'), 'relogio.mjs'], // caminho absoluto
    ]) {
      const compl = nega(cmd);
      assert.ok(compl.startsWith('. O comando cita '), `a frase nova entra depois de um ponto, sem colar no texto de hoje: ${compl}`);
      assert.deepEqual(nomes(compl), [nome], cmd);
      assert.ok(compl.includes(ESCRITA), `a saída pela ferramenta de escrita: ${compl}`);
      assert.match(compl, /não heredoc/, compl);
    }
    // a classe do curinga que NÃO é script (r2): a linha `*` de um JSDoc ou de uma lista, `/**`, `**` e o padrão que não se lê dentro do heredoc NÃO trocam a mensagem: quem cita o script por extenso
    // recebe SEMPRE o nome e a saída pela escrita (a nova versão não deixa o subagent sem saída)
    for (const [cmd, nome] of [
      [heredoc('/**\n * node scripts/loop.mjs mutacoes T1\n */'), 'loop.mjs'], // JSDoc
      [heredoc('/** node scripts/painel.mjs estado */'), 'painel.mjs'], // JSDoc de uma linha
      [heredoc('* item\n  node scripts/loop.mjs x'), 'loop.mjs'], // item `*` de lista
      [heredoc('** negrito\nnode scripts/loop.mjs x'), 'loop.mjs'], // `**`
      [heredoc('node scripts/relogio.mjs x\n* depois'), 'relogio.mjs'], // o curinga vem depois do nome
      [heredoc('[z-a]\nnode scripts/loop.mjs x'), 'loop.mjs'], // padrão que não se lê
      [heredoc('[l\nnode scripts/painel.mjs x'), 'painel.mjs'], // colchete sem fechar
      [heredoc('lo?p.mjs x\nnode scripts/loop.mjs y'), 'loop.mjs'], // o curinga que casa de verdade e o nome
      ["echo ' * x\n * node scripts/loop.mjs' > a.txt", 'loop.mjs'], // echo com quebra de linha em aspas
    ]) {
      const compl = nega(cmd);
      assert.ok(compl.startsWith('. O comando cita '), `o nome vem primeiro: ${compl}`);
      assert.deepEqual(nomes(compl), [nome], cmd);
      assert.ok(compl.includes(ESCRITA), `a saída pela ferramenta de escrita: ${compl}`);
      assert.match(compl, /não heredoc/, compl);
      assert.doesNotMatch(compl, /curinga|padrão|escreva o nome por extenso/, `o nome JÁ está por extenso e o que nega é ele, não o curinga: ${compl}`);
    }
    // dois scripts: os dois, cada um 1 vez, na ordem em que aparecem
    assert.deepEqual(nomes(nega(heredoc('node scripts/painel.mjs x && node scripts/loop.mjs y && node scripts/painel.mjs z'))), ['painel.mjs', 'loop.mjs']);
    // nome que não casa (fumaca-loop.mjs, loop.ts) não é nomeado: o que não é coberto não chega aqui
    assert.equal(rodar(repo, 'Bash', bash(heredoc('node scripts/fumaca-loop.mjs x'))[1], IMPL).decisao, undefined);
    // a leitura que o papel faz segue passando (decisão igual); só o texto das recusas muda
    assert.equal(rodar(repo, 'Bash', { command: 'git grep -n loop.mjs -- plugins' }, IMPL).decisao, undefined);
  });

  test('recusa-papel-curinga: o curinga no lugar do script é recusado como hoje, e a mensagem diz o curinga (não nomeia script)', () => {
    const repo = novoRepo();
    for (const command of ['node scripts/lo?p.mjs mutacoes T1', 'node scripts/pau*.mjs pausar', 'node scripts/{loop,painel}.mjs x']) {
      const r = rodar(repo, 'Bash', { command }, IMPL);
      assert.equal(r.decisao, 'deny', command);
      assert.ok(r.motivo.startsWith(BASE_PAPEL), r.motivo);
      const compl = r.motivo.slice(BASE_PAPEL.length);
      assert.ok(compl.startsWith('. O curinga '), `a frase nova entra depois de um ponto: ${compl}`);
      assert.match(compl, /curinga/, command);
      assert.match(compl, /nome por extenso/, command);
      assert.doesNotMatch(compl, /`[a-z-]+\.mjs`/, `não nomeia script: ${command}`);
      assert.doesNotMatch(compl, /ferramenta de escrita/, command);
    }
    // r2: o curinga que casa E o nome por extenso no mesmo comando: o nome e a saída pela escrita, como em qualquer comando que cita script
    const junto = rodar(repo, 'Bash', { command: 'node scripts/lo?p.mjs fila && cat loop.mjs' }, IMPL);
    assert.equal(junto.decisao, 'deny');
    assert.ok(junto.motivo.startsWith(BASE_PAPEL), junto.motivo);
    assert.ok(junto.motivo.slice(BASE_PAPEL.length).startsWith('. O comando cita `loop.mjs`. '), junto.motivo);
    assert.ok(junto.motivo.includes(ESCRITA), junto.motivo);
  });

  test('recusa-curinga-sem-nome-no-heredoc: linha `*`, `/**`, `**`, colchete sem fechar e intervalo invertido, sem citar script ⇒ deny, como hoje; diz o que é verdade e a saída pela escrita quando há quebra de linha', () => {
    const repo = novoRepo();
    const nega = (command) => {
      const r = rodar(repo, 'Bash', { command }, IMPL);
      assert.equal(r.decisao, 'deny', command);
      assert.ok(r.motivo.startsWith(BASE_PAPEL), `o texto de hoje fica no começo: ${r.motivo}`);
      return r.motivo.slice(BASE_PAPEL.length);
    };
    // o curinga que casa: diz que casou; com quebra de linha (heredoc, echo com aspas abertas) a saída pela escrita vai junto
    for (const cmd of [heredoc('/**\n * x\n */'), heredoc('/** x */'), heredoc('* item\n* outro'), heredoc('** x'), "echo ' * x\n * y' > a.txt"]) {
      const compl = nega(cmd);
      assert.ok(compl.startsWith('. O curinga na posição do script casa com um script do loop: escreva o nome por extenso. '), compl);
      assert.ok(compl.endsWith('Para gravar arquivo com essas linhas, use a ferramenta de escrita (Write ou Edit), não heredoc nem echo.'), compl);
      assert.doesNotMatch(compl, /`[a-z-]+\.mjs`/, `não nomeia script: ${cmd}`);
    }
    // o padrão que não se lê NUNCA é dado como casou; com quebra de linha traz a saída pela escrita, de uma linha só não
    for (const cmd of [heredoc('[z-a]'), heredoc('[l\nx'), 'node scripts/[z-a].mjs x', 'node scripts/[l.mjs x']) {
      const compl = nega(cmd);
      assert.ok(compl.startsWith('. O padrão na posição do script não se lê'), compl);
      assert.doesNotMatch(compl, /casa|curinga/, `não afirma que casou: ${cmd}`);
      assert.equal(compl.includes(ESCRITA), cmd.includes('\n'), `a saída pela escrita só com quebra de linha: ${cmd}`);
    }
    // o curinga de uma linha só (o caso de hoje) segue sem a saída pela escrita
    assert.doesNotMatch(nega('node scripts/lo?p.mjs fila'), /ferramenta de escrita/);
  });

  test('recusa-so-do-papel: as outras recusas (estado, entrega, retomar, pausa) não ganham o complemento', () => {
    const repo = novoRepo();
    for (const command of ['node scripts/loop.mjs decidido x', 'node scripts/loop.mjs fila resolver', 'node entrega.mjs executar', 'claude -p "/gabarito retomar"']) {
      const r = rodar(repo, 'Bash', { command }, IMPL);
      assert.equal(r.decisao, 'deny', command);
      assert.doesNotMatch(r.motivo, /ferramenta de escrita|curinga|cita `/, command);
      assert.doesNotMatch(r.motivo, /comando fora da lista do papel/, command);
    }
  });

  test('recusa-decisao-igual: as 12 cenas de papel, ferramenta e comando dão a mesma decisão da base, pelo guarda.js real', () => {
    const repo = novoRepo();
    const M = join(repo, '.harness', 'entregas', 'GM-9', 'mutacoes-T1.json');
    const P = join(repo, '.harness', 'entregas', 'GM-9', 'plano.json');
    // decisões medidas no guarda.js da base (7d24aecd) com este mesmo repositório; `undefined` = a guarda não opina
    const cenas = [
      ['impl Write mutacoes*.json', IMPL, 'Write', { file_path: M, content: '[]' }, 'deny'],
      ['impl Edit mutacoes*.json', IMPL, 'Edit', { file_path: M, old_string: 'a', new_string: 'b' }, 'deny'],
      ['impl Write plano.json', IMPL, 'Write', { file_path: P, content: '{}' }, 'deny'],
      ['orquestrador Write mutacoes*.json', {}, 'Write', { file_path: M, content: '[]' }, 'ask'],
      ['impl heredoc cita loop.mjs', IMPL, ...bash(heredoc('node scripts/loop.mjs mutacoes T1')), 'deny'],
      ['impl heredoc cita painel.mjs', IMPL, ...bash(heredoc('node scripts/painel.mjs estado')), 'deny'],
      ['impl loop.mjs mutacoes (repo principal)', IMPL, ...bash('node plugins/gabarito-mestre/gates/scripts/loop.mjs mutacoes T1 --de lista.json'), 'deny'],
      ['impl heredoc sem script', IMPL, ...bash(heredoc('mutacoes("T1")')), undefined],
      ['impl Write que cita loop.mjs', IMPL, 'Write', { file_path: join(repo, 'lista.json'), content: 'node scripts/loop.mjs mutacoes T1' }, undefined],
      ['impl curinga no script', IMPL, ...bash('node scripts/lo?p.mjs fila'), 'deny'],
      ['revisor loop.mjs fila abrir', REV, ...bash('node scripts/loop.mjs fila abrir'), 'deny'],
      ['impl loop.mjs decidido', IMPL, ...bash('node scripts/loop.mjs decidido x'), 'deny'],
    ];
    assert.equal(cenas.length, 12);
    for (const [nome, papel, tool, input, esperada] of cenas) assert.equal(rodar(repo, tool, input, papel).decisao, esperada, nome);
  });

  test('recusa-decisao-igual-classe: JSDoc, `/**`, `*` de lista, `**`, colchetes e curinga, com e sem citar script, dão a mesma decisão da base nos 3 papéis, pelo guarda.js real', () => {
    const repo = novoRepo();
    // decisões medidas no guarda.js da base (7d24aecd): [impl, revisor, orquestrador]; `-` = a guarda não opina
    const D = ['deny', 'deny', undefined];
    const NADA = [undefined, undefined, undefined];
    const cmds = [
      [heredoc('/**\n * node scripts/loop.mjs mutacoes T1\n */'), D],
      [heredoc('/** node scripts/painel.mjs estado */'), D],
      [heredoc('* item\n  node scripts/loop.mjs x'), D],
      [heredoc('** x\nnode scripts/loop.mjs x'), D],
      [heredoc('[z-a]\nnode scripts/loop.mjs x'), D],
      [heredoc('[l\nnode scripts/painel.mjs x'), D],
      [heredoc('/**\n * x\n */'), D],
      [heredoc('/** x */'), D],
      [heredoc('* item\n* outro'), D],
      [heredoc('** x'), D],
      [heredoc('[z-a]'), D],
      [heredoc('[l\nx'), D],
      [heredoc('lo?p.mjs x\nnode scripts/loop.mjs y'), D],
      ['node scripts/lo?p.mjs fila && cat loop.mjs', D],
      ['node scripts/pau*.mjs pausar', D],
      ['node scripts/{loop,painel}.mjs x', D],
      ['node scripts/lo?p.mjs mutacoes T1', D],
      ['node scripts/[z-a].mjs x', D],
      ['node scripts/[l.mjs x', D],
      [heredoc('node scripts/painel.mjs x\n[z-a]'), D],
      ["echo ' * x\n * node scripts/loop.mjs' > a.txt", D],
      ['node scripts/loop.mjs mutacoes T1 --de x.json', D],
      ['ls scripts/pau*.mjs', NADA],
      ['node --test test/*.mjs', NADA],
      ['git grep -n loop.mjs -- plugins', NADA],
      ['cat scripts/loop.mjs', NADA],
    ];
    const papeis = [IMPL, REV, {}];
    for (const [cmd, esperadas] of cmds) papeis.forEach((papel, i) => assert.equal(rodar(repo, 'Bash', { command: cmd }, papel).decisao, esperadas[i], `${['impl', 'revisor', 'orquestrador'][i]}: ${cmd}`));
  });

  test('brief-lint-antes: o texto do implementador manda rodar lint e tipos do projeto na worktree antes de devolver, e traz as duas saídas da recusa', () => {
    const brief = readFileSyncTexto(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'agents', 'gabarito-implementador.md'));
    assert.ok(brief.includes('Antes de devolver, rode na worktree o lint e a checagem de tipos do projeto'), 'lint e tipos antes de devolver');
    // as duas saídas: a lista de mutações entra pelo comando, e arquivo que cita script do CLI se grava pela ferramenta de escrita
    assert.ok(brief.includes('A lista de mutações nunca se grava em `.harness/entregas/`: entra só pelo `mutacoes`.'), 'saída 1');
    assert.ok(brief.includes('Gravar por heredoc ou echo arquivo que cita o nome de um script do CLI do loop (`loop.mjs`, `painel.mjs` e outros) é recusado: grave esse arquivo pela ferramenta de escrita (Write ou Edit).'), 'saída 2');
    // r2: a frase não diz que todo comando que cita o script é recusado (a leitura e o próprio `mutacoes` passam)
    assert.ok(!brief.includes('Comando que cita o nome de um script'), 'a frase só vale para gravar arquivo');
    // a frase de hoje do `mutacoes` segue inteira (outro teste a fixa nos 4 arquivos)
    assert.ok(brief.includes('de dentro da sua worktree e enquanto a task não concluiu.'));
  });
});

import { readFileSync } from 'node:fs';
function readFileSyncTexto(p) { return readFileSync(p, 'utf8'); }
