/**
 * REQ-SOM-1 a SOM-4 pela borda: `sombra.mjs` (perguntar / registrar). Repositório git temporário por caso, CLI real, núcleo pelo `dist/`.
 * Costura (P9): `consulta-decisao-cache-atravessa-as-camadas` vai do CLI ao diário em disco e volta pelo CLI.
 *
 * MUTAÇÕES PRESCRITAS (cada uma tem que derrubar a suíte): task-7-mut.json da entrega.
 */
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, realpathSync, readdirSync, symlinkSync, renameSync, chmodSync, rmSync, appendFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as diario from '../dist/diario.js';
import { formaInvalida } from '../dist/formas.js';
import { promptSombra } from '../dist/sombra.js';
import { quemRedigeNaAncora, projetarEmendas, validarProposta } from '../dist/emenda.js';
import { ambReq, comOrigin } from './_loop-cli-helpers.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(AQUI, '..', 'scripts', 'sombra.mjs');
const AGENTE = join(AQUI, '..', '..', 'agents', 'gabarito-sombra.md');

const raizes = [];
const novoTmp = (prefixo) => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), prefixo)));
  raizes.push(d);
  return d;
};
after(() => {
  for (const d of raizes) {
    try { chmodSync(join(d, '.harness', 'entregas', 'GM-10'), 0o755); } catch { /* nada */ }
  }
});

const g = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const sha256 = (s) => createHash('sha256').update(s).digest('hex');

const SPEC = [
  '# Spec', '',
  '**REQ-A-1 Limite.** texto do REQ A1', 'segunda linha do A1', '',
  '**REQ-A-2 Outro.** texto do REQ A2', '',
  '**REQ-A-10 Dez.** texto do REQ A10', '',
].join('\n');

const PLANO = {
  entrega: 'GM-10',
  spec: 'docs/spec.md',
  tasks: [
    { id: 'T1', deps: [], arquivos: ['src/a.txt'], reqs: ['REQ-A-1', 'REQ-A-2'], mutacoes: 'MUT-NAO-VAZA', teste_afetado: 'TESTE-NAO-VAZA' },
    { id: 'T2', deps: [], arquivos: ['src/b.txt'] },
    { id: 'T3', titulo: 'Terceira', deps: [], arquivos: ['src/c.txt'], reqs: ['REQ-Z-1'] },
  ],
};

/** Repo temporário com spec e plano; `plano`/`spec` sobrescrevem; `spec: null` não cria o arquivo. */
function novoRepo({ plano = PLANO, spec = SPEC, planoTexto } = {}) {
  const raiz = novoTmp('sombra-cli-');
  g(raiz, 'init', '-q', '-b', 'main');
  g(raiz, 'config', 'user.email', 'dev@example.com');
  g(raiz, 'config', 'user.name', 'dev');
  if (spec !== null) {
    mkdirSync(join(raiz, 'docs'), { recursive: true });
    writeFileSync(join(raiz, 'docs', 'spec.md'), spec);
  }
  const dir = join(raiz, '.harness', 'entregas', 'GM-10');
  mkdirSync(dir, { recursive: true });
  if (planoTexto !== null) writeFileSync(join(dir, 'plano.json'), planoTexto ?? JSON.stringify(plano));
  writeFileSync(join(raiz, 'README.md'), 'x');
  g(raiz, 'add', 'README.md');
  g(raiz, 'commit', '-q', '-m', 'init');
  return { raiz, dir, sombra: join(dir, 'sombra') };
}

const rodar = (cwd, args) => {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8' });
  const linhas = r.stdout.trim().split('\n');
  assert.equal(linhas.length, 1, `uma linha de JSON em stdout, veio: ${r.stdout} / stderr: ${r.stderr}`);
  return { rc: r.status, out: JSON.parse(linhas[0]) };
};
const perguntar = (cwd, pergunta, ancora = ['--req', 'REQ-A-1'], extra = ['--entrega', 'GM-10']) => rodar(cwd, ['perguntar', ...ancora, '--pergunta', pergunta, ...extra]);

// GM-28 T4 (REQ-MIU-1, `git-parado-nos-irmaos`): git que não roda ⇒ `git_indisponivel` com a causa e a saída; pasta fora de repositório segue `fora_de_repo`. Nada é gravado.
describe('GM-28 T4: git parado', () => {
  test('git-parado-nos-irmaos-sombra: git falso da licença ⇒ git_indisponivel (rc 1) com a causa; fora de repositório segue fora_de_repo; nada gravado', () => {
    const r = novoRepo();
    const bin = join(novoTmp('sombra-git-parado-'), 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'git'), `#!/bin/sh\nprintf '%s\\n' 'Agreeing to the Xcode/iOS license requires admin privileges, please run “sudo xcodebuild -license” and then retry this command.' >&2\nexit 69\n`, { mode: 0o755 });
    const antes = readdirSync(r.dir).sort();
    const p = spawnSync(process.execPath, [SCRIPT, 'perguntar', '--req', 'REQ-A-1', '--pergunta', 'x?', '--entrega', 'GM-10'], { cwd: r.raiz, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
    const out = JSON.parse(p.stdout.trim());
    assert.equal(p.status, 1);
    assert.equal(out.ok, false);
    assert.equal(out.erro, 'git_indisponivel');
    assert.match(out.mensagem, /^o git não roda \(Agreeing to the Xcode\/iOS license requires admin privileges.*sudo xcodebuild -license.*saída: rode "sudo xcodebuild -license" num terminal/);
    assert.deepEqual(readdirSync(r.dir).sort(), antes, 'nada gravado na pasta da entrega');
    const fora = perguntar(novoTmp('sombra-fora-repo-'), 'x?');
    assert.equal(fora.rc, 1);
    assert.equal(fora.out.erro, 'fora_de_repo');
    assert.match(fora.out.mensagem, /^não é um repositório git \(/);
  });
});

let relogio = 0;
const ts = () => new Date(Date.UTC(2026, 10, 9, 10, 0, relogio++)).toISOString();
const evento = (r, sessao, tipo, dados) => {
  const res = diario.append(join(r.raiz, '.harness', 'entregas', 'GM-10'), sessao, { ts: ts(), autor: 'x', sessao, agente: 'orquestrador', tipo, dados });
  assert.equal(res.ok, true, JSON.stringify(res));
  return res;
};
const proposta = (r, req, sessao = 'emendas') => evento(r, sessao, 'emenda.proposta', { req, diff: 'd', fato: 'f', alternativa: 'a', evidencia: 'e', causa: 'regra_negocio' });
const julgar = (r, proposta_seq) => evento(r, 'loop', 'spec.emendada', { proposta_seq, origem: 'dono' });

const eventosDe = (r) => {
  const out = [];
  for (const n of existsSync(r.dir) ? readdirSync(r.dir).filter((x) => /^events\..+\.jsonl$/.test(x)).sort() : []) {
    for (const l of readFileSync(join(r.dir, n), 'utf8').split('\n')) if (l !== '') out.push(JSON.parse(l));
  }
  return out;
};
const dosTipo = (r, tipo) => eventosDe(r).filter((e) => e.tipo === tipo);
const arquivosSombra = (r) => (existsSync(r.sombra) ? readdirSync(r.sombra).sort() : []);

let n = 0;
const respostaJson = (r, obj) => {
  const arq = join(r.raiz, `resposta-${n++}.json`);
  writeFileSync(arq, typeof obj === 'string' ? obj : JSON.stringify(obj));
  return arq;
};
const registrar = (r, hash, obj, extra = ['--entrega', 'GM-10']) => rodar(r.raiz, ['registrar', hash, respostaJson(r, obj), ...extra]);
const BOA = { resposta: 'R curta', texto: 'texto inteiro da resposta', pergunta_enviesada: false, fontes: ['docs/spec.md:3'] };

const segredo = (prefixo, resto) => `${prefixo}${resto}`;

describe('perguntar', () => {
  test('perguntar-grava-consulta-e-brief', () => {
    const r = novoRepo();
    const { rc, out } = perguntar(r.raiz, 'Qual o limite?');
    assert.equal(rc, 0);
    assert.equal(out.ok, true);
    assert.equal(out.hash, sha256('REQ-A-1\n0\nqual o limite?'));
    assert.equal(out.brief, `.harness/entregas/GM-10/sombra/${out.hash}.md`);
    assert.equal(out.consultas, 1);
    assert.equal(Object.hasOwn(out, 'teto'), false, 'GM-15 T36: sai o teto de consultas');
    assert.equal(out.aviso, undefined);
    assert.equal(out.cache, undefined);
    assert.equal(out.pendente, undefined);
    const consultas = dosTipo(r, 'sombra.consulta');
    assert.equal(consultas.length, 1);
    assert.deepEqual(consultas[0].dados, { pergunta_hash: out.hash, req: 'REQ-A-1' });
    const brief = readFileSync(join(r.raiz, out.brief), 'utf8');
    assert.ok(brief.includes('> Qual o limite?'));
    assert.ok(brief.includes('texto do REQ A1') && brief.includes('segunda linha do A1'));
    assert.ok(!brief.includes('texto do REQ A2') && !brief.includes('REQ A10'), 'só o trecho do REQ perguntado');
    assert.ok(brief.includes('docs/spec.md'));
  });

  test('prompt-igual-a-promptSombra', () => {
    const r = novoRepo();
    const { out } = perguntar(r.raiz, 'Qual o limite?');
    assert.equal(out.prompt, promptSombra(`.harness/entregas/GM-10/sombra/${out.hash}.md`));
    assert.equal(out.prompt, `Leia o brief em .harness/entregas/GM-10/sombra/${out.hash}.md e responda só pelo que ele manda, no formato de resposta.json do seu papel. Nada além do brief.`);
  });

  test('brief-sem-hipotese', () => {
    const r = novoRepo();
    const { out } = perguntar(r.raiz, 'acho que é X. qual o limite?', ['--task', 'T1']);
    const brief = readFileSync(join(r.raiz, out.brief), 'utf8');
    assert.equal(brief.split('acho que é X').length - 1, 1, 'a hipótese aparece uma vez, como pergunta, e só nela');
    assert.ok(brief.includes('## Task do plano') && brief.includes('- id: T1'));
    assert.ok(brief.includes('texto do REQ A1') && brief.includes('texto do REQ A2'));
    assert.ok(!brief.includes('MUT-NAO-VAZA') && !brief.includes('TESTE-NAO-VAZA'), 'campos livres da task não entram');
    assert.ok(!/transcript|diff/iu.test(brief.replace(/Instrução[\s\S]*$/u, '')), 'nada de transcript nem diff antes da instrução');
  });

  test('perguntar-task-sem-req', () => {
    const r = novoRepo();
    const { rc, out } = perguntar(r.raiz, 'e agora?', ['--task', 'T2']);
    assert.equal(rc, 0);
    assert.equal(out.hash, sha256('task:T2\n0\ne agora?'));
    assert.deepEqual(dosTipo(r, 'sombra.consulta')[0].dados, { pergunta_hash: out.hash, task: 'T2' });
    assert.ok(readFileSync(join(r.raiz, out.brief), 'utf8').includes('- id: T2'));
  });

  test('perguntar-segunda-vez-pendente', () => {
    const r = novoRepo();
    const a = perguntar(r.raiz, 'Qual o limite?').out;
    const b = perguntar(r.raiz, '  QUAL o   limite?\n');
    assert.equal(b.rc, 0);
    assert.equal(b.out.pendente, true);
    assert.equal(b.out.hash, a.hash);
    assert.equal(b.out.consultas, undefined, 'pendente não conta consulta nova');
    assert.equal(dosTipo(r, 'sombra.consulta').length, 1, 'nenhum evento novo');
  });

  test('pendente-devolve-prompt', () => {
    const r = novoRepo();
    const a = perguntar(r.raiz, 'Qual o limite?').out;
    const b = perguntar(r.raiz, 'Qual o limite?').out;
    assert.equal(b.prompt, a.prompt);
    assert.equal(b.prompt, promptSombra(`.harness/entregas/GM-10/sombra/${a.hash}.md`));
    assert.equal(b.brief, a.brief);
  });

  test('pendente-reescreve-brief-ausente', () => {
    const r = novoRepo();
    const a = perguntar(r.raiz, 'Qual o limite?').out;
    const antes = readFileSync(join(r.raiz, a.brief), 'utf8');
    rmSync(join(r.raiz, a.brief));
    const b = perguntar(r.raiz, 'Qual o limite?');
    assert.equal(b.out.pendente, true);
    assert.equal(readFileSync(join(r.raiz, b.out.brief), 'utf8'), antes, 'mesmo conteúdo');
    assert.equal(dosTipo(r, 'sombra.consulta').length, 1);
  });

  test('pendente-nao-sobrescreve-brief-existente', () => {
    const r = novoRepo();
    const a = perguntar(r.raiz, 'Qual o limite?').out;
    appendFileSync(join(r.raiz, a.brief), '\nMARCA-DO-TESTE\n');
    assert.equal(perguntar(r.raiz, 'Qual o limite?').out.pendente, true);
    assert.ok(readFileSync(join(r.raiz, a.brief), 'utf8').includes('MARCA-DO-TESTE'), 'brief presente não é reescrito');
  });

  test('sessao-padrao-loop-e-flag-sessao', () => {
    const r = novoRepo();
    perguntar(r.raiz, 'padrão?');
    perguntar(r.raiz, 'outra?', ['--req', 'REQ-A-1'], ['--entrega', 'GM-10', '--sessao', 'minha']);
    assert.ok(existsSync(join(r.dir, 'events.loop.jsonl')));
    assert.ok(existsSync(join(r.dir, 'events.minha.jsonl')));
    assert.equal(eventosDe(r).filter((e) => e.sessao === 'minha').length, 1);
    assert.equal(eventosDe(r).filter((e) => e.sessao === 'loop').length, 1);
  });

  test('brief-falha-depois-da-consulta-recupera', () => {
    const r = novoRepo();
    writeFileSync(r.sombra, 'arquivo no lugar da pasta'); // mkdir da pasta do brief falha
    const a = perguntar(r.raiz, 'Qual o limite?');
    assert.equal(a.rc, 1);
    assert.equal(a.out.erro, 'brief_nao_gravado');
    assert.equal(dosTipo(r, 'sombra.consulta').length, 1, 'a consulta ficou gravada');
    rmSync(r.sombra);
    const b = perguntar(r.raiz, 'Qual o limite?');
    assert.equal(b.rc, 0);
    assert.equal(b.out.pendente, true);
    assert.ok(existsSync(join(r.raiz, b.out.brief)), 'brief reescrito');
    assert.equal(dosTipo(r, 'sombra.consulta').length, 1);
  });

  test('perguntar-append-falho-nao-deixa-brief', { skip: process.getuid?.() === 0 }, () => {
    const r = novoRepo();
    mkdirSync(r.sombra); // a pasta do brief é gravável; o diário (pasta da entrega) não
    chmodSync(r.dir, 0o555);
    try {
      const a = perguntar(r.raiz, 'Qual o limite?');
      assert.equal(a.rc, 1);
      assert.equal(a.out.erro, 'evento_nao_gravado');
      assert.doesNotMatch(a.out.mensagem, /canário/, 'falha de gravação não é recusa de canário');
      assert.deepEqual(arquivosSombra(r), [], 'consulta não gravada ⇒ nenhum brief');
    } finally {
      chmodSync(r.dir, 0o755);
    }
    assert.equal(dosTipo(r, 'sombra.consulta').length, 0);
  });

  test('perguntar-vazia-recusa', () => {
    const r = novoRepo();
    const a = perguntar(r.raiz, ' \n\t ');
    assert.equal(a.rc, 1);
    assert.equal(a.out.erro, 'pergunta_vazia');
    assert.deepEqual(eventosDe(r), []);
    assert.deepEqual(arquivosSombra(r), []);
  });

  test('normaliza-caixa-espaco-quebra-nfc', () => {
    const r = novoRepo();
    const a = perguntar(r.raiz, 'Ação é isso?').out.hash;
    for (const variante of ['AÇÃO É ISSO?', 'Ação   é\tisso?', '  ação\né isso?  '.normalize('NFD')]) {
      assert.equal(perguntar(r.raiz, variante).out.hash, a, JSON.stringify(variante));
    }
    assert.notEqual(perguntar(r.raiz, 'Ação é isso??').out.hash, a);
    assert.equal(dosTipo(r, 'sombra.consulta').length, 2);
  });

  test('perguntar-segredo-recusa', () => {
    const r = novoRepo();
    const tok = segredo('gh', 'p_') + 'a'.repeat(36);
    const a = perguntar(r.raiz, `qual a regra? ${tok}`);
    assert.equal(a.rc, 1);
    assert.equal(a.out.erro, 'segredo_na_pergunta');
    assert.ok(!JSON.stringify(a.out).includes(tok), 'o segredo não é ecoado');
    assert.deepEqual(eventosDe(r), []);
    assert.deepEqual(arquivosSombra(r), [], 'nenhum brief');
  });

  test('req-fora-da-spec-recusa', () => {
    const r = novoRepo();
    const a = perguntar(r.raiz, 'x?', ['--req', 'REQ-A-9']);
    assert.equal(a.out.erro, 'req_fora_da_spec');
    assert.ok(a.out.mensagem.includes('REQ-A-9'));
    const b = perguntar(r.raiz, 'x?', ['--task', 'T3']); // GM-26 T3 (REQ-SOM-1): task sem trecho avisa em vez de recusar
    assert.equal(b.out.erro, undefined);
    assert.deepEqual(b.out.aviso, ['REQ-Z-1']);
    const c = perguntar(r.raiz, 'x?', ['--task', 'T9']);
    assert.equal(c.out.erro, 'task_fora_do_plano');
    assert.equal(a.rc + b.rc + c.rc, 2);
    assert.equal(dosTipo(r, 'sombra.consulta').length, 1, 'só a task grava consulta');
  });

  test('req-a-1-nao-casa-req-a-10', () => {
    const r = novoRepo();
    const { out } = perguntar(r.raiz, 'x?', ['--req', 'REQ-A-10']);
    const brief = readFileSync(join(r.raiz, out.brief), 'utf8');
    assert.ok(brief.includes('texto do REQ A10') && !brief.includes('texto do REQ A1\n'));
  });

  test('plano-sem-spec-recusa', () => {
    const { spec, ...semSpec } = PLANO;
    const r = novoRepo({ plano: semSpec });
    const a = perguntar(r.raiz, 'x?');
    assert.equal(a.rc, 1);
    assert.equal(a.out.erro, 'plano_sem_spec');
    // GM-31 T8: o erro por spec deixa o rastro de `operacao.falhou`, e nada mais
    assert.deepEqual(eventosDe(r).map((e) => [e.tipo, e.dados.comando, e.dados.task, e.dados.motivo.split(':')[0]]), [['operacao.falhou', 'sombra perguntar', undefined, 'plano_sem_spec']]);
    assert.deepEqual(dosTipo(r, 'sombra.consulta'), []);
  });

  test('plano-ausente-x-invalido-x-entrega-nao-inferida', () => {
    assert.equal(perguntar(novoRepo({ planoTexto: null }).raiz, 'x?').out.erro, 'plano_ausente');
    assert.equal(perguntar(novoRepo({ planoTexto: '{nao é json' }).raiz, 'x?').out.erro, 'plano_invalido');
    assert.equal(perguntar(novoRepo({ plano: { entrega: 'GM-99', tasks: [] } }).raiz, 'x?').out.erro, 'plano_invalido');
    const r = novoRepo();
    assert.equal(perguntar(r.raiz, 'x?', ['--req', 'REQ-A-1'], []).out.erro, 'entrega_nao_inferida', 'branch main não traz a entrega');
  });

  test('spec-ausente-x-ilegivel', () => {
    const ausente = perguntar(novoRepo({ spec: null }).raiz, 'x?');
    assert.equal(ausente.out.erro, 'spec_ausente');
    const dir = novoRepo({ spec: null });
    mkdirSync(join(dir.raiz, 'docs', 'spec.md'), { recursive: true }); // é uma pasta: existe, mas não lê
    const ilegivel = perguntar(dir.raiz, 'x?');
    assert.equal(ilegivel.out.erro, 'spec_ilegivel');
    const fora = perguntar(novoRepo({ plano: { ...PLANO, spec: '../../x.md' } }).raiz, 'x?');
    assert.equal(fora.out.erro, 'spec_fora_da_raiz');
    assert.deepEqual([ausente.rc, ilegivel.rc, fora.rc], [1, 1, 1]);
    // GM-31 T8: cada erro por spec grava 1 `operacao.falhou`, e nenhuma consulta
    assert.deepEqual(eventosDe(dir).map((e) => [e.tipo, e.dados.motivo.split(':')[0]]), [['operacao.falhou', 'spec_ilegivel']]);
    assert.deepEqual(dosTipo(dir, 'sombra.consulta'), []);
  });

  test('spec-symlink-para-fora-da-raiz-recusada-sem-ler', () => {
    const r = novoRepo({ spec: null });
    const fora = novoTmp('sombra-fora-');
    const alvo = join(fora, 'externa.md');
    writeFileSync(alvo, '**REQ-A-1 L.** SEGREDO_DE_FORA_DA_RAIZ\n');
    mkdirSync(join(r.raiz, 'docs'), { recursive: true });
    symlinkSync(alvo, join(r.raiz, 'docs', 'spec.md'));
    const a = perguntar(r.raiz, 'x?');
    assert.equal(a.rc, 1);
    assert.equal(a.out.erro, 'spec_fora_da_raiz');
    assert.ok(!JSON.stringify(a.out).includes('SEGREDO_DE_FORA_DA_RAIZ'), 'o conteúdo de fora não vaza na saída');
    assert.ok(!JSON.stringify(eventosDe(r)).includes('SEGREDO_DE_FORA_DA_RAIZ'), 'nem no rastro do diário');
    assert.deepEqual(eventosDe(r).map((e) => [e.tipo, e.dados.motivo.split(':')[0]]), [['operacao.falhou', 'spec_fora_da_raiz']]);
    assert.deepEqual(arquivosSombra(r), [], 'nenhum brief gravado');
  });

  test('diario-ausente-x-corrompido', () => {
    const limpo = novoRepo();
    assert.equal(perguntar(limpo.raiz, 'x?').rc, 0, 'sem eventos ⇒ grava');
    const r = novoRepo();
    const a = perguntar(r.raiz, 'Qual o limite?').out;
    const arq = join(r.dir, 'events.loop.jsonl');
    const linhas = readFileSync(arq, 'utf8').split('\n').filter(Boolean);
    const adulterada = JSON.parse(linhas[0]);
    adulterada.hash_anterior = 'f'.repeat(64);
    writeFileSync(arq, `${JSON.stringify(adulterada)}\n`);
    const antes = readFileSync(arq, 'utf8');
    const b = perguntar(r.raiz, 'Outra dúvida?');
    assert.equal(b.rc, 1);
    assert.equal(b.out.erro, 'diario_ilegivel');
    assert.equal(readFileSync(arq, 'utf8'), antes, 'nada gravado');
    assert.deepEqual(arquivosSombra(r), [`${a.hash}.md`], 'nenhum brief novo');
    const c = registrar(r, a.hash, BOA);
    assert.equal(c.out.erro, 'diario_ilegivel');
    appendFileSync(arq, 'não é json\n');
    assert.equal(perguntar(r.raiz, 'Outra dúvida?').out.erro, 'diario_ilegivel');
  });

  test('diario-linha-nao-json-recusa', () => {
    const r = novoRepo();
    perguntar(r.raiz, 'Qual o limite?');
    appendFileSync(join(r.dir, 'events.loop.jsonl'), 'não é json\n');
    const b = perguntar(r.raiz, 'Outra dúvida?');
    assert.equal(b.rc, 1);
    assert.equal(b.out.erro, 'diario_ilegivel');
    assert.match(b.out.mensagem, /não é JSON/);
    assert.deepEqual(arquivosSombra(r).length, 1, 'nenhum brief novo');
  });

  test('diario-ordenar-falho-recusa', () => {
    const r = novoRepo();
    // seq 2 e depois 1 na mesma sessão, com a cadeia de hash íntegra: lê, mas não ordena
    const l1 = JSON.stringify({ seq: 2, ts: '2026-11-09T10:00:00.000Z', autor: 'x', sessao: 'loop', agente: 'o', tipo: 'ci.resultado', dados: { verde: true }, hash_anterior: null });
    const l2 = JSON.stringify({ seq: 1, ts: '2026-11-09T10:00:01.000Z', autor: 'x', sessao: 'loop', agente: 'o', tipo: 'ci.resultado', dados: { verde: true }, hash_anterior: sha256(l1) });
    writeFileSync(join(r.dir, 'events.loop.jsonl'), `${l1}\n${l2}\n`);
    const a = perguntar(r.raiz, 'x?');
    assert.equal(a.rc, 1);
    assert.equal(a.out.erro, 'diario_invalido');
    assert.deepEqual(arquivosSombra(r), []);
    assert.equal(readFileSync(join(r.dir, 'events.loop.jsonl'), 'utf8'), `${l1}\n${l2}\n`);
    const hash = sha256('qualquer');
    assert.equal(registrar(r, hash, BOA).out.erro, 'diario_invalido');
  });

  test('versao-task-ultima-aprovada-nao-maior', () => {
    const r = novoRepo();
    for (const req of ['REQ-A-2', 'REQ-A-2', 'REQ-A-2', 'REQ-A-1', 'REQ-A-1']) proposta(r, req); // seq 1..5
    julgar(r, 5); // A-1 aprovada com seq 5
    const a = perguntar(r.raiz, 'x?', ['--task', 'T1']).out;
    assert.equal(a.hash, sha256('task:T1\n5\nx?'));
    assert.equal(registrar(r, a.hash, BOA).rc, 0);
    assert.equal(perguntar(r.raiz, 'x?', ['--task', 'T1']).out.cache, true);
    julgar(r, 3); // A-2 aprovada depois, com proposta mais antiga: a última julgada é 3, o máximo continua 5
    const b = perguntar(r.raiz, 'x?', ['--task', 'T1']);
    assert.equal(b.out.cache, undefined, 'sem cache velho');
    assert.equal(b.out.hash, sha256('task:T1\n3\nx?'));
    assert.notEqual(b.out.hash, a.hash);
  });

  test('cache-invalida-apos-spec-emendada', () => {
    const r = novoRepo();
    const a = perguntar(r.raiz, 'Qual o limite?').out;
    registrar(r, a.hash, BOA);
    assert.equal(perguntar(r.raiz, 'Qual o limite?').out.cache, true);
    proposta(r, 'REQ-A-1');
    julgar(r, 1);
    const b = perguntar(r.raiz, 'Qual o limite?');
    assert.equal(b.out.cache, undefined);
    assert.equal(b.out.hash, sha256('REQ-A-1\n1\nqual o limite?'));
    assert.equal(b.out.consultas, 2);
    assert.ok(readFileSync(join(r.raiz, b.out.brief), 'utf8').includes('Emenda aprovada #1 (REQ-A-1)'), 'a emenda aprovada entra no brief');
    // emenda de outro REQ não invalida
    proposta(r, 'REQ-A-2');
    julgar(r, 2);
    assert.equal(perguntar(r.raiz, 'Qual o limite?').out.hash, b.out.hash);
  });

  test('perguntar-de-worktree-grava-no-principal', () => {
    const r = novoRepo();
    const wt = join(r.raiz, '.harness', 'worktrees', 'T1');
    g(r.raiz, 'worktree', 'add', '-q', '-b', 'wt/GM-10-T1', wt);
    const { rc, out } = rodar(wt, ['perguntar', '--req', 'REQ-A-1', '--pergunta', 'Qual o limite?']);
    assert.equal(rc, 0, JSON.stringify(out));
    assert.equal(dosTipo(r, 'sombra.consulta').length, 1, 'diário da raiz principal');
    assert.ok(existsSync(join(r.raiz, out.brief)));
    assert.ok(!existsSync(join(wt, '.harness', 'entregas')), 'nada na worktree');
  });

  test('prompt-caminho-literal-sob-symlink', () => {
    const r = novoRepo();
    // (a) raiz alcançada por symlink (macOS: /var → /private/var)
    const elo = join(novoTmp('sombra-elo-'), 'elo');
    symlinkSync(r.raiz, elo);
    const a = perguntar(elo, 'Qual o limite?');
    assert.equal(a.out.prompt, promptSombra(`.harness/entregas/GM-10/sombra/${a.out.hash}.md`));
    // (b) `.harness` é um symlink para outra pasta: o caminho continua o literal, nunca o `relative` do realpath
    const r2 = novoRepo();
    const real = join(novoTmp('sombra-real-'), 'h');
    renameSync(join(r2.raiz, '.harness'), real);
    symlinkSync(real, join(r2.raiz, '.harness'));
    const b = perguntar(r2.raiz, 'Qual o limite?');
    assert.equal(b.rc, 0, JSON.stringify(b.out));
    assert.equal(b.out.brief, `.harness/entregas/GM-10/sombra/${b.out.hash}.md`);
    assert.equal(b.out.prompt, promptSombra(`.harness/entregas/GM-10/sombra/${b.out.hash}.md`));
    const c = perguntar(r2.raiz, 'Qual o limite?');
    assert.equal(c.out.brief, b.out.brief, 'o pendente também devolve o literal');
    assert.equal(c.out.prompt, b.out.prompt);
  });

  test('pergunta-que-comeca-com-dois-hifens', () => {
    const r = novoRepo();
    const a = perguntar(r.raiz, '--e se for zero?');
    assert.equal(a.rc, 0);
    assert.equal(a.out.hash, sha256('REQ-A-1\n0\n--e se for zero?'));
  });

  test('sem-aviso-de-teto-de-consultas (GM-15 T36, emenda 22 l.5): sombra.teto no origin (válido, inválido, 0, JSON corrompido) é ignorado sem erro e sem aviso; muitas consultas não avisam e não trazem `teto`', () => {
    const comOrigin = (cfg) => {
      const r = novoRepo();
      writeFileSync(join(r.raiz, 'harness.config.json'), cfg);
      g(r.raiz, 'add', 'harness.config.json');
      g(r.raiz, 'commit', '-q', '-m', 'cfg');
      const bare = join(novoTmp('sombra-bare-'), 'o.git');
      execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare]);
      g(r.raiz, 'remote', 'add', 'origin', bare);
      g(r.raiz, 'push', '-q', 'origin', 'main');
      g(r.raiz, 'remote', 'set-head', 'origin', 'main');
      return r;
    };
    for (const cfg of ['{"sombra":{"teto":1}}', '{"sombra":{"teto":"muitos"}}', '{"sombra":{"teto":0}}', '{"sombra":{}}']) {
      const r = comOrigin(cfg);
      for (let k = 0; k < 3; k++) {
        const x = perguntar(r.raiz, `pergunta ${k}?`);
        assert.equal(x.rc, 0, cfg);
        assert.equal(x.out.aviso, undefined, `${cfg}: sem aviso na consulta ${k + 1}`);
        assert.equal(Object.hasOwn(x.out, 'teto'), false, cfg);
        assert.equal(x.out.consultas, k + 1);
      }
    }
    // config corrompida em origin não vira aviso de TETO (o assunto saiu): a consulta segue
    const q = perguntar(comOrigin('{nao json').raiz, 'x?');
    assert.equal(q.rc, 0);
    assert.ok(!/teto/i.test(q.out.aviso ?? ''), q.out.aviso);
  });

  test('uso-e-argumento-invalido', () => {
    const r = novoRepo();
    const u = (args) => rodar(r.raiz, args);
    for (const args of [
      [], ['x'], ['perguntar', '--pergunta', 'x?'], ['perguntar', '--req', 'REQ-A-1', '--task', 'T1', '--pergunta', 'x?'], ['perguntar', '--req', 'REQ-A-1'],
      ['perguntar', '--req', 'REQ-A-1', '--pergunta', 'x?', '--flag', 'y'], ['perguntar', '--req', 'REQ-A-1', '--req', 'REQ-A-2', '--pergunta', 'x?'],
      ['perguntar', '--req'], ['registrar', 'so-um'], ['registrar', 'a', 'b', 'c'], ['perguntar', 'sobra', '--req', 'REQ-A-1', '--pergunta', 'x?'],
    ]) {
      const a = u(args);
      assert.equal(a.rc, 2, JSON.stringify(args));
      assert.equal(a.out.erro, 'uso', JSON.stringify(args));
    }
    for (const args of [
      ['perguntar', '--req', 'req-a-1', '--pergunta', 'x?'], ['perguntar', '--req', 'REQ-A-1x', '--pergunta', 'x?'], ['perguntar', '--task', '../x', '--pergunta', 'x?'],
      ['perguntar', '--req', 'REQ-A-1', '--pergunta', 'x?', '--sessao', 'a/b'], ['perguntar', '--req', 'REQ-A-1', '--pergunta', 'x?', '--entrega', 'gm-10'],
      ['registrar', 'zz', 'r.json'], ['registrar', 'A'.repeat(64), 'r.json'],
    ]) {
      const a = u(args);
      assert.equal(a.rc, 2, JSON.stringify(args));
      assert.equal(a.out.erro, 'argumento_invalido', JSON.stringify(args));
    }
    assert.deepEqual(eventosDe(r), []);
  });
});

describe('registrar', () => {
  const consulta = (r, pergunta = 'Qual o limite?', ancora) => perguntar(r.raiz, pergunta, ancora).out.hash;

  test('consulta-decisao-cache-atravessa-as-camadas', () => {
    const r = novoRepo();
    const hash = consulta(r);
    const reg = registrar(r, hash, { ...BOA, resposta: 'Limite é 10', texto: 'Limite é 10 conforme A1.\nDetalhe.', fontes: ['docs/spec.md:3', 'docs/spec.md:4'] });
    assert.equal(reg.rc, 0, JSON.stringify(reg.out));
    const evs = dosTipo(r, 'decisao.sombra');
    assert.equal(evs.length, 1);
    // o diário em disco, lido pelo núcleo real, projeta a decisão que o CLI devolve em cache
    const c = perguntar(r.raiz, 'qual o limite?');
    assert.equal(c.rc, 0);
    assert.equal(c.out.cache, true);
    assert.equal(c.out.hash, hash);
    assert.equal(c.out.decisao.resposta, 'Limite é 10');
    assert.deepEqual(c.out.decisao.fontes, ['docs/spec.md:3', 'docs/spec.md:4']);
    assert.equal(c.out.decisao.arquivo, evs[0].dados.arquivo);
    assert.equal(readFileSync(join(r.raiz, c.out.decisao.arquivo), 'utf8'), 'Limite é 10 conforme A1.\nDetalhe.');
    assert.equal(dosTipo(r, 'sombra.consulta').length, 1, 'cache não grava consulta');
    assert.equal(c.out.consultas, undefined);
  });

  test('registrar-grava-todos-os-campos', () => {
    const r = novoRepo();
    const hash = consulta(r);
    const texto = 'texto longo da decisão';
    const reg = registrar(r, hash, { resposta: 'resumo', texto, pergunta_enviesada: true, fontes: ['f1', 'f2'], medicao: 'medi 42' });
    assert.equal(reg.rc, 0);
    const arquivo = `.harness/entregas/GM-10/sombra/${hash}.${sha256(texto).slice(0, 12)}.resposta.md`;
    const esperado = { pergunta_hash: hash, req: 'REQ-A-1', resposta: 'resumo', arquivo, pergunta_enviesada: true, fontes: ['f1', 'f2'], medicao: 'medi 42' };
    assert.deepEqual(dosTipo(r, 'decisao.sombra')[0].dados, esperado);
    assert.deepEqual(reg.out.evento, { tipo: 'decisao.sombra', ...esperado });
    assert.equal(readFileSync(join(r.raiz, arquivo), 'utf8'), texto);
    assert.equal(formaInvalida('decisao.sombra', esperado), null);
  });

  test('registrar-por-task-guarda-task-nao-req', () => {
    const r = novoRepo();
    const hash = consulta(r, 'x?', ['--task', 'T1']);
    assert.equal(registrar(r, hash, BOA).rc, 0);
    const d = dosTipo(r, 'decisao.sombra')[0].dados;
    assert.equal(d.task, 'T1');
    assert.equal(d.req, undefined);
  });

  test('registrar-sem-consulta', () => {
    const r = novoRepo();
    const a = registrar(r, sha256('nunca perguntado'), BOA);
    assert.equal(a.rc, 1);
    assert.equal(a.out.erro, 'sem_consulta');
    assert.deepEqual(dosTipo(r, 'decisao.sombra'), []);
    assert.deepEqual(arquivosSombra(r), []);
  });

  test('registrar-hash-nunca-perguntado-com-outra-consulta-aberta', () => {
    const r = novoRepo();
    const outra = consulta(r, 'pergunta real?');
    const nunca = sha256('nunca perguntado');
    assert.notEqual(outra, nunca);
    const antes = eventosDe(r).length;
    const arquivosAntes = arquivosSombra(r);
    const a = registrar(r, nunca, BOA);
    assert.equal(a.rc, 1);
    assert.equal(a.out.erro, 'sem_consulta');
    assert.deepEqual(dosTipo(r, 'decisao.sombra'), []);
    assert.equal(eventosDe(r).length, antes, 'nenhum evento novo');
    assert.deepEqual(arquivosSombra(r), arquivosAntes, 'nenhum arquivo novo');
    assert.equal(registrar(r, outra, BOA).rc, 0, 'o hash perguntado de fato segue aceito');
  });

  test('registrar-sem-fontes-nem-medicao-recusa', () => {
    const r = novoRepo();
    const hash = consulta(r);
    const { fontes, ...semFonte } = BOA;
    for (const extra of [{}, { fontes: [] }, { fontes: [''] }, { fontes: ['ok', '  '] }, { fontes: 'texto' }, { medicao: '  ' }, { medicao: 7 }, { fontes: [''], medicao: 'm' }]) {
      const a = registrar(r, hash, { ...semFonte, ...extra });
      assert.equal(a.rc, 1, JSON.stringify(extra));
      assert.equal(a.out.erro, 'sem_fonte', JSON.stringify(extra));
    }
    assert.deepEqual(dosTipo(r, 'decisao.sombra'), []);
    assert.deepEqual(arquivosSombra(r), [`${hash}.md`], 'nenhum arquivo de resposta');
  });

  test('registrar-resposta-longa-nada-gravado', () => {
    const r = novoRepo();
    const hash = consulta(r);
    const a = registrar(r, hash, { ...BOA, resposta: 'a'.repeat(1001) });
    assert.equal(a.rc, 1);
    assert.equal(a.out.erro, 'resposta_longa');
    assert.deepEqual(dosTipo(r, 'decisao.sombra'), []);
    assert.deepEqual(arquivosSombra(r), [`${hash}.md`]);
  });

  test('resposta-1000-utf16-concorda-com-forma', () => {
    const r = novoRepo();
    const hash = consulta(r);
    const casos = [
      ['a'.repeat(1000), true], ['a'.repeat(1001), false],
      ['😀'.repeat(500), true], // 1.000 unidades UTF-16
      ['😀'.repeat(1000), true], // 2.000 unidades UTF-16, 1.000 caracteres: a medida é a de formaInvalida
      ['😀'.repeat(1001), false],
    ];
    for (const [resposta, cabe] of casos) {
      const forma = formaInvalida('decisao.sombra', { pergunta_hash: hash, req: 'REQ-A-1', resposta, arquivo: 'x', pergunta_enviesada: false, fontes: ['f'] });
      assert.equal(forma === null, cabe, `forma: ${forma}`);
      const a = registrar(r, hash, { ...BOA, resposta, texto: `t${[...resposta].length}` });
      assert.equal(a.rc === 0, cabe, `${[...resposta].length} caracteres`);
      if (!cabe) assert.equal(a.out.erro, 'resposta_longa');
    }
  });

  test('registrar-fora-da-regra-exige-emenda', () => {
    const r = novoRepo();
    const hash = consulta(r);
    const fora = { resposta: 'sem fonte', texto: 'não está na spec', pergunta_enviesada: false, fora_da_regra: true };
    const recusa = (extra, msg) => {
      const a = registrar(r, hash, { ...fora, ...extra });
      assert.equal(a.rc, 1, msg);
      assert.equal(a.out.erro, 'emenda_seq_inexistente', msg);
    };
    recusa({}, 'sem emenda_seq');
    recusa({ emenda_seq: 1 }, 'proposta inexistente');
    proposta(r, 'REQ-A-2'); // seq 1, de outro REQ
    recusa({ emenda_seq: 1 }, 'proposta de outro REQ');
    proposta(r, 'REQ-A-1', 'outra-sessao'); // gravada fora da sessão `emendas`
    recusa({ emenda_seq: 1 }, 'proposta fora da sessão emendas (seq 1 da outra sessão)');
    recusa({ emenda_seq: '2' }, 'emenda_seq que não é número');
    assert.deepEqual(dosTipo(r, 'decisao.sombra'), []);
    proposta(r, 'REQ-A-1'); // seq 2 na sessão emendas
    const ok = registrar(r, hash, { ...fora, emenda_seq: 2 });
    assert.equal(ok.rc, 0, JSON.stringify(ok.out));
    const d = dosTipo(r, 'decisao.sombra')[0].dados;
    assert.equal(d.fora_da_regra, true);
    assert.equal(d.emenda_seq, 2);
    assert.equal(d.fontes, undefined);
  });

  test('registrar-fora-da-regra-aceita-proposta-ja-julgada', () => {
    const r = novoRepo();
    const hash = consulta(r);
    proposta(r, 'REQ-A-1'); // seq 1: aprovada
    proposta(r, 'REQ-A-1'); // seq 2: rejeitada
    julgar(r, 1);
    evento(r, 'loop', 'emenda.rejeitada', { proposta_seq: 2, origem: 'dono' });
    const fora = { resposta: 'sem fonte', texto: 'fora', pergunta_enviesada: false, fora_da_regra: true };
    assert.equal(registrar(r, hash, { ...fora, emenda_seq: 1 }).rc, 0, 'aprovada');
    assert.equal(registrar(r, hash, { ...fora, emenda_seq: 2, texto: 'fora2' }).rc, 0, 'rejeitada');
  });

  test('registrar-fora-da-regra-por-task-usa-reqs-da-task', () => {
    const r = novoRepo();
    const hash = consulta(r, 'x?', ['--task', 'T1']);
    const fora = { resposta: 'sem fonte', texto: 'fora', pergunta_enviesada: false, fora_da_regra: true };
    proposta(r, 'REQ-Z-1'); // req de T3, não de T1
    assert.equal(registrar(r, hash, { ...fora, emenda_seq: 1 }).out.erro, 'emenda_seq_inexistente');
    proposta(r, 'REQ-A-2'); // req de T1
    assert.equal(registrar(r, hash, { ...fora, emenda_seq: 2 }).rc, 0);
  });

  test('registrar-fora-da-regra-false-omitido', () => {
    const r = novoRepo();
    const hash = consulta(r);
    const a = registrar(r, hash, { ...BOA, fora_da_regra: false, emenda_seq: 9, extra: 'x', req: 'REQ-A-2' });
    assert.equal(a.rc, 0, JSON.stringify(a.out));
    const d = dosTipo(r, 'decisao.sombra')[0].dados;
    assert.equal(Object.hasOwn(d, 'fora_da_regra'), false);
    assert.equal(Object.hasOwn(d, 'emenda_seq'), false);
    assert.equal(Object.hasOwn(d, 'extra'), false);
  });

  test('registrar-ancora-vem-da-consulta', () => {
    const r = novoRepo();
    const hash = consulta(r);
    assert.equal(registrar(r, hash, { ...BOA, req: 'REQ-OUTRO-1', task: 'T9' }).rc, 0);
    const d = dosTipo(r, 'decisao.sombra')[0].dados;
    assert.equal(d.req, 'REQ-A-1');
    assert.equal(Object.hasOwn(d, 'task'), false);
  });

  test('registrar-substitui-inexistente', () => {
    const r = novoRepo();
    const hash = consulta(r);
    const outro = consulta(r, 'outra pergunta?');
    assert.equal(registrar(r, outro, BOA).rc, 0); // decisão de OUTRO hash: loop seq 3
    const decisaoDoOutro = dosTipo(r, 'decisao.sombra')[0];
    for (const substitui of [{ sessao: 'loop', seq: 99 }, { sessao: decisaoDoOutro.sessao, seq: 1 }, { sessao: decisaoDoOutro.sessao, seq: decisaoDoOutro.seq }, 'x', { sessao: 'loop' }]) {
      const a = registrar(r, hash, { ...BOA, substitui });
      assert.equal(a.rc, 1, JSON.stringify(substitui));
      assert.equal(a.out.erro, 'substitui_inexistente', JSON.stringify(substitui));
    }
    assert.equal(dosTipo(r, 'decisao.sombra').length, 1);
  });

  test('registrar-substitui-preserva-texto-anterior', () => {
    const r = novoRepo();
    const hash = consulta(r);
    assert.equal(registrar(r, hash, { ...BOA, resposta: 'primeira', texto: 'TEXTO UM' }).rc, 0);
    const [d1] = dosTipo(r, 'decisao.sombra');
    const e1 = eventosDe(r).find((e) => e.tipo === 'decisao.sombra');
    const b = registrar(r, hash, { ...BOA, resposta: 'segunda', texto: 'TEXTO DOIS', substitui: { sessao: e1.sessao, seq: e1.seq } });
    assert.equal(b.rc, 0, JSON.stringify(b.out));
    const [, d2] = dosTipo(r, 'decisao.sombra');
    assert.notEqual(d1.dados.arquivo, d2.dados.arquivo);
    assert.ok(d2.dados.arquivo.endsWith(`.${sha256('TEXTO DOIS').slice(0, 12)}.resposta.md`));
    assert.deepEqual(d2.dados.substitui, { sessao: e1.sessao, seq: e1.seq });
    assert.equal(readFileSync(join(r.raiz, d1.dados.arquivo), 'utf8'), 'TEXTO UM', 'o texto da 1ª decisão continua lá');
    assert.equal(readFileSync(join(r.raiz, d2.dados.arquivo), 'utf8'), 'TEXTO DOIS');
    assert.equal(perguntar(r.raiz, 'Qual o limite?').out.decisao.resposta, 'segunda');
    // o mesmo texto de novo (retentativa) é aceito: o arquivo é o mesmo e não é sobrescrito com outro conteúdo
    assert.equal(registrar(r, hash, { ...BOA, resposta: 'terceira', texto: 'TEXTO DOIS' }).rc, 0);
    assert.equal(readFileSync(join(r.raiz, d2.dados.arquivo), 'utf8'), 'TEXTO DOIS');
  });

  test('registrar-segredo-nada-escrito', () => {
    const r = novoRepo();
    const hash = consulta(r);
    const antes = arquivosSombra(r);
    const tok = segredo('gh', 'p_') + 'b'.repeat(36);
    for (const parte of [{ texto: `veja ${'-----'}BEGIN chave` }, { resposta: `x ${tok}` }, { texto: `veja ${tok}` }]) {
      const a = registrar(r, hash, { ...BOA, ...parte });
      assert.equal(a.rc, 1, JSON.stringify(parte));
      assert.equal(a.out.erro, 'segredo_na_resposta', JSON.stringify(parte));
      assert.ok(!JSON.stringify(a.out).includes(tok));
    }
    assert.deepEqual(arquivosSombra(r), antes, 'nenhum arquivo de resposta');
    assert.deepEqual(dosTipo(r, 'decisao.sombra'), []);
  });

  test('registrar-resposta-ausente-x-invalida', () => {
    const r = novoRepo();
    const hash = consulta(r);
    const a = rodar(r.raiz, ['registrar', hash, join(r.raiz, 'nao-existe.json'), '--entrega', 'GM-10']);
    assert.equal(a.out.erro, 'resposta_ausente');
    assert.equal(registrar(r, hash, '{nao json').out.erro, 'resposta_invalida');
    assert.equal(registrar(r, hash, '[1]').out.erro, 'resposta_invalida');
    assert.equal(registrar(r, hash, 'null').out.erro, 'resposta_invalida');
    const dir = join(r.raiz, 'pasta.json');
    mkdirSync(dir);
    assert.equal(rodar(r.raiz, ['registrar', hash, dir, '--entrega', 'GM-10']).out.erro, 'resposta_invalida', 'ilegível ≠ ausente');
    for (const [campo, valor] of [['resposta', ''], ['resposta', 7], ['texto', '  '], ['texto', undefined], ['pergunta_enviesada', 'sim'], ['pergunta_enviesada', undefined], ['fora_da_regra', 'true']]) {
      const x = registrar(r, hash, { ...BOA, [campo]: valor });
      assert.equal(x.rc, 1, campo);
      assert.equal(x.out.erro, 'resposta_invalida', campo);
      assert.ok(x.out.mensagem.includes(campo), `cita o campo ${campo}: ${x.out.mensagem}`);
    }
    assert.deepEqual(dosTipo(r, 'decisao.sombra'), []);
  });

  test('registrar-nao-sobrescreve-arquivo-com-outro-conteudo', () => {
    const r = novoRepo();
    const hash = consulta(r);
    const texto = 'TEXTO NOVO';
    mkdirSync(r.sombra, { recursive: true });
    const alvo = join(r.sombra, `${hash}.${sha256(texto).slice(0, 12)}.resposta.md`);
    writeFileSync(alvo, 'OUTRO CONTEÚDO, NÃO PODE SER PERDIDO');
    const a = registrar(r, hash, { ...BOA, texto });
    assert.equal(a.rc, 1);
    assert.equal(a.out.erro, 'resposta_nao_gravada');
    assert.equal(readFileSync(alvo, 'utf8'), 'OUTRO CONTEÚDO, NÃO PODE SER PERDIDO');
    assert.deepEqual(dosTipo(r, 'decisao.sombra'), [], 'sem arquivo íntegro não há decisão');
  });

  test('registrar-append-falho-deixa-arquivo-sem-decisao', { skip: process.getuid?.() === 0 }, () => {
    const r = novoRepo();
    const hash = consulta(r);
    chmodSync(r.dir, 0o555); // o diário não grava; a pasta sombra (subpasta) continua gravável
    try {
      const a = registrar(r, hash, BOA);
      assert.equal(a.rc, 1);
      assert.equal(a.out.erro, 'evento_nao_gravado');
      assert.doesNotMatch(a.out.mensagem, /canário/, 'falha de gravação não é recusa de canário');
    } finally {
      chmodSync(r.dir, 0o755);
    }
    assert.deepEqual(dosTipo(r, 'decisao.sombra'), []);
    assert.equal(arquivosSombra(r).filter((f) => f.endsWith('.resposta.md')).length, 1, 'o arquivo fica, a decisão não');
  });
});

// ─────────────────────────────────────────────────────────────── GM-14 T39 (emenda 16, FIEL-15 e): brief e critério da liberação do teto

describe('T39: brief da liberação', () => {
  const liberacao = (r, task = 'T1') => rodar(r.raiz, ['perguntar', '--task', task, '--libera-teto', '--entrega', 'GM-10']);
  const veredito = (r, rodada, veredito = 'REPROVADO', task = 'T1', contagem = { blocker: 1, major: 0 }) => evento(r, 'loop', 'review.veredito', { task, veredito, rodada, ...contagem });
  const inicia = (r, papel, task = 'T1') => evento(r, 'loop', 'task.iniciada', { task, papel });
  const conclui = (r, task = 'T1') => evento(r, 'loop', 'task.concluida', { task });
  /** r1 REPROVADO; `noMeio` roda em `reprovada` (antes da correção). */
  const ateR1 = (r, task = 'T1') => { inicia(r, 'implementador', task); conclui(r, task); veredito(r, 1, 'REPROVADO', task); };
  /** Da r1 ao teto: correção e r2 REPROVADO com achado (a tabela de `src/loop.ts` põe a task em `no_teto`). */
  const r1AoTeto = (r, task = 'T1') => { inicia(r, 'correcao', task); conclui(r, task); veredito(r, 2, 'REPROVADO', task); };
  const aoTeto = (r, task = 'T1') => { ateR1(r, task); r1AoTeto(r, task); };
  const tmpDe = (r, task = 'T1') => join(r.raiz, '.harness', 'worktrees', task, '.tmp-gabarito');
  const achado = (r, rodada, texto, task = 'T1') => {
    mkdirSync(tmpDe(r, task), { recursive: true });
    writeFileSync(join(tmpDe(r, task), `review-r${rodada}.md`), texto);
  };
  const briefDe = (r, out) => readFileSync(join(r.raiz, out.brief), 'utf8');
  /** O trecho do brief de uma rodada: do cabeçalho dela até o próximo cabeçalho de rodada ou de seção. */
  const secaoDa = (brief, rodada) => {
    const i = brief.indexOf(`### Rodada ${rodada} `);
    assert.ok(i >= 0, `rodada ${rodada} no brief`);
    const resto = brief.slice(i + 1);
    const fim = resto.search(/\n(### Rodada |## )/u);
    return fim < 0 ? resto : resto.slice(0, fim);
  };

  // ── GM-15 T36 (emenda 24 m.1): o brief traz o progresso MEDIDO pelo CLI; a Sombra não o declara ─────────────────────────────────────────────────
  const anterior = (r, texto, task = 'T1') => {
    mkdirSync(join(tmpDe(r, task), 'ciclo-1'), { recursive: true });
    writeFileSync(join(tmpDe(r, task), 'ciclo-1', 'review-r2.md'), texto);
  };
  const segundoTeto = (r) => { aoTeto(r); evento(r, 'loop', 'task.reaberta', { task: 'T1', origem: 'dono' }); aoTeto(r); };
  const secaoProgresso = (brief) => { const i = brief.indexOf('## Progresso medido'); assert.ok(i >= 0, 'seção do progresso no brief'); return brief.slice(i, brief.indexOf('\n## ', i + 5) < 0 ? undefined : brief.indexOf('\n## ', i + 5)); };

  test('t36-brief-progresso-medido: 1º teto dispensa; mesmo trecho ⇒ sem progresso e só com --abordagem-nova; outro trecho ⇒ progresso; review do ciclo anterior ausente ⇒ sem progresso com o motivo', () => {
    const r1 = novoRepo();
    aoTeto(r1);
    achado(r1, 2, 'MAJOR a.ts:10 x\n');
    assert.match(secaoProgresso(briefDe(r1, liberacao(r1).out)), /dispensado/i, '1º teto');

    const r2 = novoRepo();
    segundoTeto(r2);
    anterior(r2, 'MAJOR a.ts:100 x\n');
    achado(r2, 2, 'MAJOR a.ts:108 y\n');
    const sem = secaoProgresso(briefDe(r2, liberacao(r2).out));
    assert.match(sem, /sem progresso/i);
    assert.match(sem, /a\.ts:108/, 'diz o achado que reapareceu');
    assert.match(sem, /--abordagem-nova/, 'sem progresso, só libera com abordagem_nova');

    const r3 = novoRepo();
    segundoTeto(r3);
    anterior(r3, 'MAJOR a.ts:100 x\n');
    achado(r3, 2, 'MAJOR a.ts:500 y\n');
    const com = secaoProgresso(briefDe(r3, liberacao(r3).out));
    assert.match(com, /progresso: sim/i);
    assert.doesNotMatch(com, /--abordagem-nova/);

    const r4 = novoRepo();
    segundoTeto(r4);
    achado(r4, 2, 'MAJOR a.ts:500 y\n');
    const aus = secaoProgresso(briefDe(r4, liberacao(r4).out));
    assert.match(aus, /sem progresso/i);
    assert.match(aus, /ausente|vazio/);
    assert.match(aus, /--abordagem-nova/);
  });

  test('t36-pergunta-sem-limite-de-liberacoes: o texto fixo da pergunta não diz mais "1 vez por task"', () => {
    const r = novoRepo();
    aoTeto(r);
    achado(r, 2, 'MAJOR a.ts:1 x\n');
    const brief = briefDe(r, liberacao(r).out);
    assert.doesNotMatch(brief, /1 vez por task/);
    assert.match(brief, /sem limite numérico/);
  });

  test('brief-liberacao-traz-fiel15-sem-req-dia2-na-task', () => {
    const r = novoRepo();
    // a FIEL-15 mora em REQ-DIA-2, que a T1 não lista: a emenda aprovada vai ao brief mesmo assim, ao lado das dos REQ da task
    evento(r, 'emendas', 'emenda.proposta', { req: 'REQ-DIA-2', diff: '+ FIEL-15 (e) critério da liberação', fato: 'f', alternativa: 'a', evidencia: 'e', causa: 'regra_negocio' });
    julgar(r, 1);
    evento(r, 'emendas', 'emenda.proposta', { req: 'REQ-A-1', diff: '+ emenda do A1', fato: 'f', alternativa: 'a', evidencia: 'e', causa: 'regra_negocio' });
    julgar(r, 2);
    evento(r, 'emendas', 'emenda.proposta', { req: 'REQ-Z-9', diff: '+ emenda de outro REQ', fato: 'f', alternativa: 'a', evidencia: 'e', causa: 'regra_negocio' });
    julgar(r, 3);
    aoTeto(r);
    achado(r, 1, 'BLOCKER: x\n');
    const { rc, out } = liberacao(r);
    assert.equal(rc, 0, JSON.stringify(out));
    const brief = briefDe(r, out);
    assert.ok(brief.includes('+ FIEL-15 (e) critério da liberação'), 'emenda aprovada de REQ-DIA-2 no brief');
    assert.ok(brief.includes('Emenda aprovada #1 (REQ-DIA-2)'));
    assert.ok(brief.includes('+ emenda do A1'), 'e as dos REQ da task');
    assert.ok(!brief.includes('emenda de outro REQ'), 'emenda de REQ fora da task e fora de REQ-DIA-2 não entra');
    // o critério está no texto fixo da pergunta, com cada caso de libera:false
    const pergunta = brief.slice(brief.indexOf('## Pergunta'), brief.indexOf('## Âncora'));
    for (const caso of ['libera: true quando', 'correção dentro da spec vigente', 'desvio/task de ajuste já registrados', 'libera: false quando',
      'mudança de spec ou de desenho', 'abordagem da task está errada', 'falta, está ilegível ou foi cortado', 'nenhum BLOCKER/MAJOR legível']) {
      assert.ok(pergunta.includes(caso), `critério na pergunta: ${caso}`);
    }
  });

  test('brief-liberacao-traz-achados-com-sha', () => {
    const r = novoRepo();
    // ciclo anterior: r1 antes da última task.reaberta; o arquivo ficou no lugar e NÃO é do ciclo corrente
    ateR1(r);
    achado(r, 1, 'ACHADO VELHO do ciclo anterior\n');
    evento(r, 'loop', 'task.reaberta', { task: 'T1', origem: 'retomada' });
    r1AoTeto(r);
    veredito(r, 3);
    veredito(r, 2, 'REPROVADO', 'T2'); // outra task não conta
    const r2 = 'MAJOR: falta o caso vazio\n';
    const r3 = 'BLOCKER: ```bloco``` com crase\n';
    achado(r, 2, r2);
    achado(r, 3, r3);
    const { rc, out } = liberacao(r);
    assert.equal(rc, 0, JSON.stringify(out));
    const brief = briefDe(r, out);
    assert.ok(brief.includes('## Achados do ciclo corrente'));
    assert.ok(!brief.includes('ACHADO VELHO'), 'rodada antes da última task.reaberta fica fora');
    assert.ok(!brief.includes('### Rodada 1 '), 'r1 não é do ciclo corrente');
    const s2 = secaoDa(brief, 2);
    const s3 = secaoDa(brief, 3);
    assert.ok(s2.includes(r2.trim()) && s2.includes(`sha256: ${sha256(r2)}`), s2);
    assert.ok(s3.includes(r3.trim()) && s3.includes(`sha256: ${sha256(r3)}`), s3);
    assert.ok(s2.includes('.harness/worktrees/T1/.tmp-gabarito/review-r2.md'));
    assert.ok(s2.startsWith('## Rodada 2 (REPROVADO, blocker 1, major 0)'), s2.slice(0, 80));
    assert.match(s2, /estado: íntegro \(\d+ bytes\)/);
    assert.match(s3, /última rodada/i);
    assert.doesNotMatch(s2, /última rodada/i);
    assert.ok(brief.indexOf('### Rodada 2 ') < brief.indexOf('### Rodada 3 '), 'na ordem do diário');
    assert.ok(brief.indexOf('## Achados do ciclo corrente') < brief.indexOf('## Instrução'), 'a instrução segue no fim');
    // sem task.reaberta: desde o começo da task
    const s = novoRepo();
    aoTeto(s);
    achado(s, 1, 'achado r1\n');
    const b = briefDe(s, liberacao(s).out);
    assert.ok(secaoDa(b, 1).includes('achado r1'));
  });

  test('achado-cortado-marcado', () => {
    const r = novoRepo();
    aoTeto(r);
    const grande = `${'A'.repeat(40 * 1024)}FIM-QUE-NAO-ENTRA${'B'.repeat(10 * 1024)}`;
    achado(r, 1, grande);
    const brief = briefDe(r, liberacao(r).out);
    const s = secaoDa(brief, 1);
    assert.match(s, /CORTADO/);
    assert.ok(s.includes(`sha256: ${sha256(grande)}`), 'sha do arquivo inteiro');
    assert.ok(s.includes('A'.repeat(40 * 1024)), 'os primeiros 40 KB entram');
    assert.ok(!s.includes('FIM-QUE-NAO-ENTRA'), 'o que passa de 40 KB não entra');
    // exatamente 40 KB não é cortado
    const r2 = novoRepo();
    aoTeto(r2);
    achado(r2, 1, 'C'.repeat(40 * 1024));
    assert.doesNotMatch(secaoDa(briefDe(r2, liberacao(r2).out), 1), /CORTADO/);
  });

  test('ultima-rodada-ausente-marcada', () => {
    const r = novoRepo();
    aoTeto(r);
    achado(r, 1, 'achado r1\n');
    const brief = briefDe(r, liberacao(r).out);
    const s2 = secaoDa(brief, 2);
    assert.match(s2, /AUSENTE/);
    assert.match(s2, /última rodada/i);
    assert.doesNotMatch(secaoDa(brief, 1), /AUSENTE/);
    // ilegível: diretório no lugar do arquivo e `.tmp-gabarito` symlink
    const q = novoRepo();
    aoTeto(q);
    mkdirSync(join(tmpDe(q), 'review-r1.md'), { recursive: true });
    assert.match(secaoDa(briefDe(q, liberacao(q).out), 1), /ILEGÍVEL/);
    const l = novoRepo();
    aoTeto(l);
    const fora = novoTmp('sombra-fora-');
    writeFileSync(join(fora, 'review-r1.md'), 'achado de fora\n');
    mkdirSync(join(l.raiz, '.harness', 'worktrees', 'T1'), { recursive: true });
    symlinkSync(fora, tmpDe(l));
    const bl = briefDe(l, liberacao(l).out);
    assert.match(secaoDa(bl, 1), /ILEGÍVEL/);
    assert.ok(!bl.includes('achado de fora'), 'symlink não é seguido');
  });

  // GM-23 T4 (REQ-TETO-2, P9): a spec com `### REQ-X-n` em cabeçalho dá trecho ao brief da liberação
  test('sombra-perguntar-libera-teto-cabecalho: trecho do REQ em cabeçalho entra no brief', () => {
    const spec = ['# Spec', '', '### REQ-A-1 — Limite', 'texto-do-cabecalho-A1', '', '### REQ-A-2 — Outro', 'texto-do-cabecalho-A2', '', '### REQ-A-10 — Dez', 'texto-do-cabecalho-A10', ''].join('\n');
    const r = novoRepo({ spec });
    aoTeto(r);
    const { rc, out } = liberacao(r);
    assert.equal(rc, 0, JSON.stringify(out));
    const b = briefDe(r, out);
    assert.match(b, /texto-do-cabecalho-A1/u);
    assert.ok(!b.includes('texto-do-cabecalho-A10'), 'REQ-A-10 não entra no trecho de REQ-A-1');
  });

  // T39 r1 (MAJOR 1): fora do teto não há liberação a perguntar; recusa clara e NADA gravado (consulta nem brief)
  test('libera-teto-exige-no-teto', () => {
    const r = novoRepo();
    const recusa = () => {
      const { rc, out } = liberacao(r);
      assert.equal(rc, 1, JSON.stringify(out));
      assert.equal(out.ok, false);
      assert.equal(out.erro, 'fora_do_teto', JSON.stringify(out));
      assert.match(out.mensagem, /no_teto|teto de rodadas/u);
      assert.match(out.mensagem, /nada foi gravado/iu);
      assert.deepEqual(dosTipo(r, 'sombra.consulta'), []);
      assert.deepEqual(arquivosSombra(r), []);
    };
    recusa(); // pendente
    ateR1(r);
    achado(r, 1, 'BLOCKER: r1\n');
    recusa(); // reprovada na r1
    r1AoTeto(r);
    const { rc, out } = liberacao(r);
    assert.equal(rc, 0, JSON.stringify(out));
    assert.equal(dosTipo(r, 'sombra.consulta').length, 1);
  });

  // T39 r1 (MAJOR 1, a sonda do revisor): veredito novo ou achado novo ⇒ hash novo ⇒ brief novo, com a rodada nova marcada ÚLTIMA
  test('brief-liberacao-acompanha-o-insumo', () => {
    const r = novoRepo();
    ateR1(r);
    achado(r, 1, 'BLOCKER: r1\n');
    assert.equal(liberacao(r).rc, 1, 'na r1 não pergunta (fora do teto)');
    r1AoTeto(r);
    achado(r, 2, 'MAJOR: r2\n');
    const a = liberacao(r);
    assert.equal(a.rc, 0, JSON.stringify(a.out));
    assert.match(secaoDa(briefDe(r, a.out), 2), /última rodada/iu);
    // mesma entrada ⇒ mesmo hash (consulta aberta, brief não muda)
    const a2 = liberacao(r);
    assert.equal(a2.out.hash, a.out.hash);
    assert.equal(a2.out.pendente, true);
    // só o achado muda (mesmas rodadas) ⇒ hash novo, brief com o texto novo
    achado(r, 2, 'MAJOR: r2 reescrito\n');
    const b = liberacao(r);
    assert.equal(b.rc, 0, JSON.stringify(b.out));
    assert.notEqual(b.out.hash, a.out.hash, 'achado novo muda o hash');
    assert.ok(secaoDa(briefDe(r, b.out), 2).includes('r2 reescrito'));
    assert.ok(!b.out.pendente, 'consulta nova, não a aberta');
    // só o veredito muda (r2 repetida no teto com outras contagens, mesmo arquivo) ⇒ hash novo, brief com as contagens novas
    veredito(r, 2, 'REPROVADO', 'T1', { blocker: 0, major: 3 });
    const b2 = liberacao(r);
    assert.equal(b2.rc, 0, JSON.stringify(b2.out));
    assert.notEqual(b2.out.hash, b.out.hash, 'veredito novo sem achado novo muda o hash');
    assert.match(secaoDa(briefDe(r, b2.out), 2), /^## Rodada 2 \(REPROVADO, blocker 0, major 3\)/u);
    // veredito novo (r3 no teto) com achado novo ⇒ hash novo, r3 ÚLTIMA e r2 não
    veredito(r, 3);
    achado(r, 3, 'BLOCKER: r3 novo\n');
    const c = liberacao(r);
    assert.equal(c.rc, 0, JSON.stringify(c.out));
    assert.notEqual(c.out.hash, b2.out.hash, 'veredito novo muda o hash');
    const brief = briefDe(r, c.out);
    assert.ok(secaoDa(brief, 3).includes('BLOCKER: r3 novo'));
    assert.match(secaoDa(brief, 3), /última rodada/iu);
    assert.doesNotMatch(secaoDa(brief, 2), /última rodada/iu);
    // o brief velho segue no disco com o que a Sombra leu naquela hora: nada é reescrito por cima
    assert.ok(!briefDe(r, a.out).includes('r3 novo'));
    // GM-31 T8: o hash velho segue sendo a pergunta de liberação do teto (a `fila.consultada` do item o prova): sem `libera` recusa antes de gravar; com ele grava,
    // e `loop.mjs liberar` é quem recusa o hash que não é o de hoje
    const semLibera = registrar(r, a.out.hash, BOA);
    assert.equal(semLibera.rc, 1, JSON.stringify(semLibera.out));
    assert.equal(semLibera.out.erro, 'resposta_invalida');
    assert.match(semLibera.out.mensagem, /libera/u);
    assert.deepEqual(dosTipo(r, 'decisao.sombra'), [], 'nada gravado');
    const velha = registrar(r, a.out.hash, { ...BOA, libera: true });
    assert.equal(velha.rc, 0, JSON.stringify(velha.out));
    assert.equal(registrar(r, c.out.hash, { ...BOA, libera: true }).rc, 0, 'a do hash de hoje grava');
  });

  // T39 r1 (MAJOR 2): arquivo vazio (ou só espaço) é ILEGÍVEL no brief, nunca "íntegro" sem conteúdo
  test('achado-vazio-ilegivel', () => {
    for (const vazio of ['', ' \n\t\n']) {
      const r = novoRepo();
      aoTeto(r);
      achado(r, 1, 'BLOCKER: r1\n');
      achado(r, 2, vazio);
      const s2 = secaoDa(briefDe(r, liberacao(r).out), 2);
      assert.match(s2, /ILEGÍVEL: arquivo vazio/u, JSON.stringify(vazio));
      assert.doesNotMatch(s2, /íntegro/u);
      assert.ok(s2.includes(`sha256: ${sha256(vazio)}`));
      assert.match(s2, /última rodada/iu);
    }
  });

  // T39 r1 (MINOR R7): o corte nunca parte um caractere UTF-8 ao meio
  test('achado-cortado-em-fronteira-utf8', () => {
    const r = novoRepo();
    aoTeto(r);
    const limite = 40 * 1024;
    const texto = `${'A'.repeat(limite - 1)}é${'B'.repeat(100)}`; // 'é' = 0xC3 0xA9 nos bytes limite-1 e limite
    achado(r, 1, texto);
    const s1 = secaoDa(briefDe(r, liberacao(r).out), 1);
    assert.ok(!s1.includes('�'), 'sem caractere partido');
    assert.ok(s1.includes(`[CORTADO em ${limite - 1} de ${Buffer.byteLength(texto)} bytes]`), s1.slice(-200));
    assert.ok(s1.includes(`${'A'.repeat(limite - 1)}\n`), 'o conteúdo para antes do é');
  });

  // T39 r1 (MINOR): task que já lista REQ-DIA-2 recebe a emenda dele e o trecho dele uma vez só
  test('liberacao-task-com-req-dia2-sem-repetir', () => {
    const spec = `${SPEC}\n**REQ-DIA-2 Diário.** texto do REQ DIA2\n`;
    const plano = { ...PLANO, tasks: [...PLANO.tasks, { id: 'T4', deps: [], arquivos: ['src/d.txt'], reqs: ['REQ-DIA-2', 'REQ-A-1'] }] };
    const r = novoRepo({ plano, spec });
    evento(r, 'emendas', 'emenda.proposta', { req: 'REQ-DIA-2', diff: '+ FIEL-15 critério', fato: 'f', alternativa: 'a', evidencia: 'e', causa: 'regra_negocio' });
    julgar(r, 1);
    aoTeto(r, 'T4');
    achado(r, 2, 'BLOCKER: x\n', 'T4');
    const { rc, out } = liberacao(r, 'T4');
    assert.equal(rc, 0, JSON.stringify(out));
    const brief = briefDe(r, out);
    const conta = (agulha) => brief.split(agulha).length - 1;
    assert.equal(conta('Emenda aprovada #1 (REQ-DIA-2)'), 1);
    assert.equal(conta('texto do REQ DIA2'), 1);
  });

  // T39 r1 (MINOR R10): rodada repetida no teto (veredito avulso) vai para o fim: a última do diário é a ÚLTIMA RODADA
  test('rodada-repetida-no-teto-vira-a-ultima', () => {
    const r = novoRepo();
    aoTeto(r);
    achado(r, 1, 'BLOCKER: r1\n');
    achado(r, 2, 'BLOCKER: r2\n');
    veredito(r, 1, 'REPROVADO', 'T1', { blocker: 0, major: 2 });
    const brief = briefDe(r, liberacao(r).out);
    assert.ok(brief.indexOf('### Rodada 2 ') < brief.indexOf('### Rodada 1 '), 'r1 de novo vem depois da r2');
    assert.match(secaoDa(brief, 1), /^## Rodada 1 \(REPROVADO, blocker 0, major 2\) · ÚLTIMA RODADA/u);
    assert.doesNotMatch(secaoDa(brief, 2), /última rodada/iu);
    assert.equal(brief.split('### Rodada 1 ').length - 1, 1, 'uma entrada por rodada');
  });
});

describe('agente', () => {
  test('agente-sombra-frontmatter', () => {
    const texto = readFileSync(AGENTE, 'utf8');
    const m = /^---\n([\s\S]*?)\n---\n/u.exec(texto);
    assert.ok(m, 'frontmatter');
    const fm = Object.fromEntries(m[1].split('\n').map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1).trim()]));
    assert.equal(fm.name, 'gabarito-sombra');
    assert.equal(fm.model, 'opus');
    const ferramentas = fm.tools.split(',').map((t) => t.trim());
    assert.deepEqual(ferramentas, ['Read', 'Glob', 'Grep']);
    for (const proibida of ['Write', 'Edit', 'Bash', 'NotebookEdit']) assert.ok(!ferramentas.includes(proibida), proibida);
    assert.match(texto, /`env`/);
    assert.match(texto, /\.env/);
    assert.match(texto, /fora_da_regra/);
  });
});

// ───────────────────────────────────────────────────────────── GM-15 T11 (REQ-EME-3 B): o brief sobre uma proposta leva o diff

describe('GM-15 T11: perguntar --proposta', () => {
  const dadosDe = (req, extra = {}) => ({ req, diff: 'DIFF-DA-PROPOSTA-linha1\n+ regra nova', fato: 'FATO-XYZ-medido', alternativa: 'ALT-QRS-descartada', evidencia: 'e', causa: 'regra_negocio', ...extra });
  const propostaCom = (r, req, extra) => evento(r, 'emendas', 'emenda.proposta', dadosDe(req, extra));
  const rejeitar = (r, proposta_seq) => evento(r, 'loop', 'emenda.rejeitada', { proposta_seq, origem: 'sombra' });
  const sobre = (r, seq, pergunta = 'A emenda cabe?', ancora = ['--req', 'REQ-A-1']) => perguntar(r.raiz, pergunta, [...ancora, '--proposta', String(seq)]);

  test('brief-com-diff-da-proposta: diff, fato e alternativa entram no brief, com o estado da proposta', () => {
    const r = novoRepo();
    propostaCom(r, 'REQ-A-1');
    const { rc, out } = sobre(r, 1);
    assert.equal(rc, 0, JSON.stringify(out));
    const brief = readFileSync(join(r.raiz, out.brief), 'utf8');
    assert.ok(brief.includes('DIFF-DA-PROPOSTA-linha1') && brief.includes('+ regra nova'), 'o diff');
    assert.ok(brief.includes('FATO-XYZ-medido'), 'o fato');
    assert.ok(brief.includes('ALT-QRS-descartada'), 'a alternativa');
    assert.match(brief, /Proposta de emenda #1 \(REQ-A-1\)[^\n]*aberta/);
    assert.ok(brief.indexOf('DIFF-DA-PROPOSTA') < brief.indexOf('## Instrução'), 'antes da instrução, que segue no fim');
    assert.ok(!brief.includes('redija'), 'sem 2ª rejeição não pede redação');
  });

  test('brief-sem-proposta-nao-leva-secao: sem --proposta o brief é o de antes', () => {
    const r = novoRepo();
    propostaCom(r, 'REQ-A-1');
    const out = perguntar(r.raiz, 'A emenda cabe?').out;
    assert.ok(!readFileSync(join(r.raiz, out.brief), 'utf8').includes('DIFF-DA-PROPOSTA'));
    assert.equal(out.hash, sha256('REQ-A-1\n0\na emenda cabe?'), 'o hash de antes não muda');
  });

  test('proposta-distinta-hash-distinto: a mesma pergunta sobre outra proposta é outra consulta', () => {
    const r = novoRepo();
    propostaCom(r, 'REQ-A-1');
    propostaCom(r, 'REQ-A-1', { diff: 'OUTRO-DIFF' });
    const a = sobre(r, 1).out;
    const b = sobre(r, 2).out;
    assert.notEqual(a.hash, b.hash);
    assert.notEqual(a.hash, perguntar(r.raiz, 'A emenda cabe?').out.hash);
    assert.ok(readFileSync(join(r.raiz, b.brief), 'utf8').includes('OUTRO-DIFF'));
  });

  test('proposta-por-task: --task com a proposta da task', () => {
    const r = novoRepo();
    propostaCom(r, 'REQ-A-1', { task: 'T1' });
    const { rc, out } = sobre(r, 1, 'cabe?', ['--task', 'T1']);
    assert.equal(rc, 0, JSON.stringify(out));
    assert.ok(readFileSync(join(r.raiz, out.brief), 'utf8').includes('DIFF-DA-PROPOSTA'));
  });

  test('proposta-inexistente-ou-fora-da-ancora-recusa: nada gravado', () => {
    const r = novoRepo();
    propostaCom(r, 'REQ-A-2');
    const antes = eventosDe(r).length;
    assert.equal(sobre(r, 9).out.erro, 'proposta_inexistente');
    const fora = sobre(r, 1);
    assert.equal(fora.rc, 1);
    assert.equal(fora.out.erro, 'proposta_fora_da_ancora');
    assert.equal(eventosDe(r).length, antes);
    assert.deepEqual(arquivosSombra(r), []);
  });

  test('proposta-uso: seq torta e com --libera-teto são uso (rc 2)', () => {
    const r = novoRepo();
    for (const seq of ['0', 'x', '-1', '1.5']) assert.equal(rodar(r.raiz, ['perguntar', '--req', 'REQ-A-1', '--proposta', seq, '--pergunta', 'q?', '--entrega', 'GM-10']).rc, 2, seq);
    assert.equal(rodar(r.raiz, ['perguntar', '--task', 'T1', '--libera-teto', '--proposta', '1', '--entrega', 'GM-10']).rc, 2);
  });

  test('segunda-rejeicao-sombra-redige: com 2 rejeições do orquestrador na âncora o brief manda redigir o texto da emenda', () => {
    const r = novoRepo();
    propostaCom(r, 'REQ-A-1'); // 1
    propostaCom(r, 'REQ-A-1'); // 2
    rejeitar(r, 1);
    const uma = readFileSync(join(r.raiz, sobre(r, 2, 'q1?').out.brief), 'utf8');
    assert.ok(!uma.includes('redija'), 'com 1 rejeição não pede redação');
    rejeitar(r, 2);
    const duas = readFileSync(join(r.raiz, sobre(r, 2, 'q2?').out.brief), 'utf8');
    assert.match(duas, /2ª rejeição/);
    assert.ok(duas.includes('redija o texto da emenda'), 'pede o texto');
    assert.ok(duas.includes('emenda propor --origem sombra'), 'diz como o orquestrador grava');
    assert.ok(duas.includes('`--task <id>`'), 'sem --req, grava com --task <id>');
    assert.ok(duas.indexOf('redija o texto da emenda') < duas.indexOf('## Instrução'));
    // proposta de outra âncora não conta
    propostaCom(r, 'REQ-A-2'); // 3
    assert.ok(!readFileSync(join(r.raiz, sobre(r, 3, 'q3?', ['--req', 'REQ-A-2']).out.brief), 'utf8').includes('redija'));
  });

  test('t11-ancora-da-redacao-e-so-req: task não separa âncora; rejeição da própria Sombra não conta nem pede nova redação', () => {
    const r = novoRepo();
    propostaCom(r, 'REQ-A-1', { task: 'T1' }); // 1
    propostaCom(r, 'REQ-A-1'); // 2, sem task: mesma âncora (REQ)
    propostaCom(r, 'REQ-A-1', { task: 'T2' }); // 3, outra task: mesma âncora
    propostaCom(r, 'REQ-A-1', { task: 'T1', origem: 'sombra' }); // 4, da Sombra
    rejeitar(r, 1);
    const brief = (seq, q, ancora) => readFileSync(join(r.raiz, sobre(r, seq, q, ancora).out.brief), 'utf8');
    assert.ok(!brief(3, 'a?', ['--task', 'T2']).includes('redija'), '1 do orquestrador = 1');
    rejeitar(r, 2);
    assert.ok(brief(3, 'b?', ['--task', 'T2']).includes('redija'), 'caso misto (com e sem task) soma 2 por REQ');
    rejeitar(r, 4); // a redação da Sombra rejeitada ⇒ dono (T26): nem a proposta 3, do orquestrador, pede redação
    assert.ok(!brief(3, 'b2?', ['--task', 'T2']).includes('redija'), 'após a Sombra rejeitada, não pede redação');
    rejeitar(r, 3);
    assert.ok(!brief(4, 'c?', ['--task', 'T1']).includes('redija'), 'proposta da Sombra já rejeitada não pede redação');
  });

  test('t26-duas-camadas: após rejeição da redação da Sombra no REQ, o CLI não pede redação, o item vai ao dono e validarProposta concorda', () => {
    const r = novoRepo();
    propostaCom(r, 'REQ-A-1'); // 1
    propostaCom(r, 'REQ-A-1'); // 2
    propostaCom(r, 'REQ-A-1', { origem: 'sombra' }); // 3: redação da Sombra
    propostaCom(r, 'REQ-A-1', { task: 'T1' }); // 4: do orquestrador, mesmo REQ, aberta
    rejeitar(r, 1);
    rejeitar(r, 2);
    rejeitar(r, 3);
    const { rc, out } = sobre(r, 4);
    assert.equal(rc, 0, JSON.stringify(out));
    const brief = readFileSync(join(r.raiz, out.brief), 'utf8');
    assert.ok(!brief.includes('redija'), 'CLI: não pede redação');
    assert.ok(brief.includes('o item vai ao dono'), 'CLI: diz que vai ao dono');
    const eventos = eventosDe(r);
    const est = projetarEmendas(eventos);
    assert.equal(quemRedigeNaAncora(est, 'REQ-A-1').quem, 'dono', 'núcleo: a mesma função');
    const dados = { req: 'REQ-A-1', diff: 'd', fato: 'f', alternativa: 'a', evidencia: 'e', causa: 'regra_negocio' };
    const plano = { entrega: 'GM-10', tasks: [] };
    assert.match(validarProposta(plano, est, dados) ?? '', /^terceira proposta do orquestrador/, 'validarProposta: orquestrador no mesmo REQ não grava');
    assert.match(validarProposta(plano, est, { ...dados, origem: 'sombra' }) ?? '', /vai ao dono/, 'validarProposta: Sombra não repropõe');
  });

  test('t26-proposta-da-sombra-aberta-nao-pede-redacao: 2 rejeições do orquestrador e a proposta 3 de origem sombra aberta', () => {
    const r = novoRepo();
    propostaCom(r, 'REQ-A-1'); // 1
    propostaCom(r, 'REQ-A-1'); // 2
    propostaCom(r, 'REQ-A-1', { origem: 'sombra' }); // 3, aberta
    rejeitar(r, 1);
    rejeitar(r, 2);
    const { rc, out } = sobre(r, 3);
    assert.equal(rc, 0, JSON.stringify(out));
    const brief = readFileSync(join(r.raiz, out.brief), 'utf8');
    assert.match(brief, /Proposta de emenda #3 \(REQ-A-1\)[^\n]*redigida pela Sombra/);
    assert.ok(!brief.includes('redija'), 'proposta da própria Sombra não pede redação');
  });

  test('t26-sombra-rejeitada-em-outro-req-nao-prende-esta-ancora: o brief do REQ-A-1 ainda pede redação', () => {
    const r = novoRepo();
    propostaCom(r, 'REQ-A-2'); // 1
    propostaCom(r, 'REQ-A-2', { origem: 'sombra' }); // 2
    propostaCom(r, 'REQ-A-1'); // 3
    propostaCom(r, 'REQ-A-1'); // 4
    propostaCom(r, 'REQ-A-1'); // 5, aberta
    for (const n of [2, 3, 4]) rejeitar(r, n); // Sombra rejeitada no REQ-A-2; 2 do orquestrador no REQ-A-1
    const { rc, out } = sobre(r, 5);
    assert.equal(rc, 0, JSON.stringify(out));
    assert.ok(readFileSync(join(r.raiz, out.brief), 'utf8').includes('redija'), 'REQ-A-1 segue com a Sombra redigindo');
  });

  test('t26-numero-de-rejeicoes-do-brief-vem-da-contagem: 3 rejeições do orquestrador ⇒ "3 propostas" e "3ª rejeição"', () => {
    const r = novoRepo();
    for (let i = 0; i < 4; i++) propostaCom(r, 'REQ-A-1'); // 1..4
    for (const n of [1, 2, 3]) rejeitar(r, n);
    const brief = readFileSync(join(r.raiz, sobre(r, 4).out.brief), 'utf8');
    assert.match(brief, /já teve 3 propostas do orquestrador rejeitadas: esta é a 3ª rejeição/);
    assert.ok(brief.includes('redija'));
  });
});

// ───────────────────────────────────────────────────────────── GM-23 T6 (REQ-EME-1, S3, N2): âncora `task:<id>` sem REQ

describe('GM-23 T6: âncora task:<id> (task T2 do PLANO não tem `reqs`)', () => {
  const doTask = (r, task, extra = {}) => evento(r, 'emendas', 'emenda.proposta', { task, diff: 'DIFF-DA-TASK\n+ regra', fato: 'FATO-T', alternativa: 'ALT-T', evidencia: 'e', causa: 'regra_negocio', ...extra });
  const rejeitarSombra = (r, seq) => evento(r, 'loop', 'emenda.rejeitada', { proposta_seq: seq, origem: 'sombra' });
  const FORA = { resposta: 'sem fonte', texto: 'não está na spec', pergunta_enviesada: false, fora_da_regra: true };
  const pergunta = (r, task = 'T2', q = 'Qual a regra?') => perguntar(r.raiz, q, ['--task', task]).out;

  test('sombra-fora-da-regra-sem-proposta: consulta task:T2 sem proposta aberta grava a decisão sem emenda_seq, fecha a consulta e aponta emenda propor --task', () => {
    const r = novoRepo();
    const { hash } = pergunta(r);
    const a = registrar(r, hash, FORA);
    assert.equal(a.rc, 0, JSON.stringify(a.out));
    assert.equal(a.out.proximo, 'emenda propor --task T2 --diff <arquivo> --fato <texto> --alternativa <texto> --evidencia <texto> --causa <causa>');
    const d = dosTipo(r, 'decisao.sombra');
    assert.equal(d.length, 1);
    assert.equal(d[0].dados.fora_da_regra, true);
    assert.equal(Object.hasOwn(d[0].dados, 'emenda_seq'), false, 'sem emenda_seq gravado');
    assert.equal(d[0].dados.task, 'T2');
    assert.equal(d[0].dados.req, undefined);
    assert.equal(formaInvalida('decisao.sombra', d[0].dados), null, 'a forma aceita');
    const de = perguntar(r.raiz, 'Qual a regra?', ['--task', 'T2']);
    assert.equal(de.out.cache, true, 'a consulta fechou: a mesma pergunta volta do cache');
    assert.equal(de.out.pendente, undefined);
  });

  test('fora-da-regra-com-proposta-exige-seq (ME1-b): com proposta aberta da âncora, emenda_seq segue obrigatório; de outra task não conta', () => {
    const r = novoRepo();
    const { hash } = pergunta(r);
    doTask(r, 'T2', {}); // seq 1: aberta da âncora task:T2
    const sem = registrar(r, hash, FORA);
    assert.equal(sem.rc, 1, JSON.stringify(sem.out));
    assert.equal(sem.out.erro, 'emenda_seq_inexistente');
    assert.match(sem.out.mensagem, /emenda aberta/);
    assert.deepEqual(dosTipo(r, 'decisao.sombra'), []);
    assert.equal(registrar(r, hash, { ...FORA, emenda_seq: 1 }).rc, 0, 'com o seq da proposta, grava');
    assert.equal(Object.hasOwn(dosTipo(r, 'decisao.sombra')[0].dados, 'emenda_seq'), true);
  });

  test('fora-da-regra-sem-seq-so-na-ancora-de-task-sem-reqs: REQ e task com reqs seguem exigindo emenda_seq; proposta julgada não é "aberta"', () => {
    const r = novoRepo();
    const doReq = pergunta(r, 'T2', 'outra?'); // controle de que T2 aceita
    assert.equal(registrar(r, doReq.hash, FORA).rc, 0);
    const reqA = perguntar(r.raiz, 'q do REQ?', ['--req', 'REQ-A-1']).out.hash;
    assert.equal(registrar(r, reqA, FORA).out.erro, 'emenda_seq_inexistente', 'âncora de REQ: segue exigindo');
    const t1 = pergunta(r, 'T1', 'q da T1?');
    assert.equal(registrar(r, t1.hash, FORA).out.erro, 'emenda_seq_inexistente', 'task COM reqs: segue exigindo');
    // proposta já julgada da âncora não segura: a regra é "proposta ABERTA"
    const r2 = novoRepo();
    const h2 = pergunta(r2).hash;
    doTask(r2, 'T2');
    rejeitarSombra(r2, 1);
    assert.equal(registrar(r2, h2, FORA).rc, 0, 'rejeitada não é aberta');
  });

  test('sombra-versao-ancora-task: a emenda aprovada da âncora muda a versão (hash novo) e entra no brief como task:T2; emenda de outra task não muda', () => {
    const r = novoRepo();
    const antes = pergunta(r);
    doTask(r, 'T1', { req: 'REQ-A-1' }); // seq 1: de outra âncora (REQ da T1)
    evento(r, 'loop', 'spec.emendada', { proposta_seq: 1, origem: 'dono' });
    assert.equal(pergunta(r).hash, antes.hash, 'a emenda de REQ-A-1 não mexe na âncora task:T2');
    doTask(r, 'T2'); // seq 2
    evento(r, 'loop', 'spec.emendada', { proposta_seq: 2, origem: 'dono' });
    const depois = pergunta(r);
    assert.notEqual(depois.hash, antes.hash, 'versão nova depois da emenda aplicada da âncora');
    const brief = readFileSync(join(r.raiz, depois.brief), 'utf8');
    assert.match(brief, /### Emenda aprovada #2 \(task:T2\)/);
    assert.ok(brief.includes('DIFF-DA-TASK'));
    assert.equal(brief.includes('undefined'), false);
  });

  test('brief-sombra-emenda-task: o brief sobre a proposta da âncora de task diz task:T2 e, na 2ª rejeição, pede a redação da Sombra', () => {
    const r = novoRepo();
    doTask(r, 'T2'); rejeitarSombra(r, 1);
    doTask(r, 'T2'); rejeitarSombra(r, 2);
    doTask(r, 'T2'); // seq 3
    const out = perguntar(r.raiz, 'A emenda cabe?', ['--task', 'T2', '--proposta', '3']).out;
    const brief = readFileSync(join(r.raiz, out.brief), 'utf8');
    assert.match(brief, /Proposta de emenda #3 \(task:T2\)/);
    assert.match(brief, /Esta âncora \(task:T2\) já teve 2 propostas do orquestrador rejeitadas/);
    assert.equal(brief.includes('undefined'), false);
    assert.deepEqual(quemRedigeNaAncora(projetarEmendas(eventosDe(r)), 'task:T2'), { quem: 'sombra', rejeicoes: 2 });
  });
});

// ───────────────────────────────────────────────────────────── GM-26 T3 (REQ-SOM-1): Sombra sem beco

describe('GM-26 T3: sem beco', () => {
  const SPEC_LISTA = ['# Spec', '', '- **REQ-A-1 Limite.** texto do REQ A1 em lista', '  - subitem', '', '- **REQ-A-2 Outro.** texto do REQ A2', ''].join('\n');
  const liberacao = (r, task = 'T1') => rodar(r.raiz, ['perguntar', '--task', task, '--libera-teto', '--entrega', 'GM-10']);
  const aoTeto = (r, task = 'T1') => {
    evento(r, 'loop', 'task.iniciada', { task, papel: 'implementador' });
    evento(r, 'loop', 'task.concluida', { task });
    evento(r, 'loop', 'review.veredito', { task, veredito: 'REPROVADO', rodada: 1, blocker: 1, major: 0 });
    evento(r, 'loop', 'task.iniciada', { task, papel: 'correcao' });
    evento(r, 'loop', 'task.concluida', { task });
    evento(r, 'loop', 'review.veredito', { task, veredito: 'REPROVADO', rodada: 2, blocker: 1, major: 0 });
  };

  test('trecho-item-de-lista-no-brief', () => {
    const r = novoRepo({ spec: SPEC_LISTA });
    const { rc, out } = perguntar(r.raiz, 'Qual o limite?');
    assert.equal(rc, 0, JSON.stringify(out));
    const brief = readFileSync(join(r.raiz, out.brief), 'utf8');
    assert.ok(brief.includes('texto do REQ A1 em lista') && brief.includes('subitem'));
    assert.ok(!brief.includes('texto do REQ A2'));
  });

  test('registrar-exige-libera', () => {
    const r = novoRepo();
    aoTeto(r);
    const p = liberacao(r);
    assert.equal(p.rc, 0, JSON.stringify(p.out));
    const antes = eventosDe(r).length;
    const arquivosAntes = arquivosSombra(r);
    const a = registrar(r, p.out.hash, BOA);
    assert.equal(a.rc, 1, JSON.stringify(a.out));
    assert.equal(a.out.erro, 'resposta_invalida');
    assert.match(a.out.mensagem, /libera/u);
    // GM-31 T8: a recusa não escreve arquivo nem decisão; o único evento novo é a falha da Sombra (a pergunta é do item do teto)
    assert.deepEqual(arquivosSombra(r), arquivosAntes, 'nenhum arquivo escrito');
    assert.deepEqual(eventosDe(r).slice(antes).map((e) => e.tipo), ['sombra.falhou']);
    assert.deepEqual(dosTipo(r, 'decisao.sombra'), []);
    // pergunta comum segue sem libera
    const q = perguntar(r.raiz, 'Qual o limite?');
    assert.equal(registrar(r, q.out.hash, BOA).rc, 0);
  });

  // GM-26 T3 r2 (MINOR 2): decisão de liberação gravada na 2.7.0 sem `libera` volta do cache COM o aviso da falta e da saída; com `libera` não avisa
  test('cache-liberacao-sem-libera-avisa', () => {
    const r = novoRepo();
    aoTeto(r);
    const p = liberacao(r);
    assert.equal(p.rc, 0, JSON.stringify(p.out));
    // a decisão forjada é de agora (depois da consulta que o CLI acabou de gravar), como a de uma resposta de verdade
    const forja = diario.append(join(r.raiz, '.harness', 'entregas', 'GM-10'), 'forja', { ts: new Date().toISOString(), autor: 'x', sessao: 'forja', agente: 'orquestrador', tipo: 'decisao.sombra', dados: { pergunta_hash: p.out.hash, task: 'T1', resposta: 'r', arquivo: '.harness/entregas/GM-10/sombra/x.resposta.md', pergunta_enviesada: false, fontes: ['s:1'] } });
    assert.equal(forja.ok, true, JSON.stringify(forja));
    const antes = eventosDe(r).length;
    const c = liberacao(r);
    assert.equal(c.rc, 0, JSON.stringify(c.out));
    assert.equal(c.out.cache, true);
    assert.match(c.out.aviso_libera, /não tem `libera`/u);
    assert.match(c.out.aviso_libera, /registrar/u);
    assert.match(c.out.aviso_libera, /o dono libera/u);
    assert.deepEqual(eventosDe(r).slice(antes).map((e) => e.tipo), ['fila.consultada'], 'o aviso não grava nada; a consulta de item liga a decisão ao teto');
    // a saída dita no aviso funciona: novo registrar com libera (`substitui` a antiga) e o aviso some
    const forjada = dosTipo(r, 'decisao.sombra')[0];
    assert.equal(registrar(r, p.out.hash, { ...BOA, libera: true, substitui: { sessao: forjada.sessao, seq: forjada.seq } }).rc, 0);
    const d = liberacao(r);
    assert.equal(d.out.cache, true);
    assert.equal(d.out.aviso_libera, undefined);
    // pergunta que não é de liberação nunca recebe o aviso (decisão sem `libera` é o normal dela)
    const q = perguntar(r.raiz, 'Qual o limite?');
    assert.equal(registrar(r, q.out.hash, BOA).rc, 0);
    const qc = perguntar(r.raiz, 'Qual o limite?');
    assert.equal(qc.out.cache, true);
    assert.equal(qc.out.aviso_libera, undefined);
  });

  // GM-26 T3 r2 (MINOR 3): o aviso de REQ sem trecho também sai nos retornos `pendente` e `cache`, na pergunta de task e na de liberação
  test('aviso-sem-trecho-nos-retornos-pendente-e-cache', () => {
    const r = novoRepo();
    const a = perguntar(r.raiz, 'x?', ['--task', 'T3']);
    assert.deepEqual(a.out.aviso, ['REQ-Z-1']);
    const b = perguntar(r.raiz, 'x?', ['--task', 'T3']);
    assert.equal(b.out.pendente, true);
    assert.deepEqual(b.out.aviso, ['REQ-Z-1']);
    assert.equal(registrar(r, a.out.hash, BOA).rc, 0);
    const c = perguntar(r.raiz, 'x?', ['--task', 'T3']);
    assert.equal(c.out.cache, true);
    assert.deepEqual(c.out.aviso, ['REQ-Z-1']);
    // liberação da task com REQ sem trecho
    aoTeto(r, 'T3');
    const l1 = liberacao(r, 'T3');
    assert.deepEqual(l1.out.aviso, ['REQ-Z-1']);
    const l2 = liberacao(r, 'T3');
    assert.equal(l2.out.pendente, true);
    assert.deepEqual(l2.out.aviso, ['REQ-Z-1']);
    assert.equal(registrar(r, l1.out.hash, { ...BOA, libera: true }).rc, 0);
    const l3 = liberacao(r, 'T3');
    assert.equal(l3.out.cache, true);
    assert.deepEqual(l3.out.aviso, ['REQ-Z-1']);
  });

  test('registrar-libera-false-aceita', () => {
    const r = novoRepo();
    aoTeto(r);
    const p = liberacao(r);
    const a = registrar(r, p.out.hash, { ...BOA, libera: false });
    assert.equal(a.rc, 0, JSON.stringify(a.out));
    assert.equal(dosTipo(r, 'decisao.sombra')[0].dados.libera, false);
  });

  test('liberacao-sem-req-na-spec', () => {
    const r = novoRepo();
    aoTeto(r, 'T3'); // REQ-Z-1 não está na spec
    const { rc, out } = liberacao(r, 'T3');
    assert.equal(rc, 0, JSON.stringify(out));
    assert.deepEqual(out.aviso, ['REQ-Z-1']);
    assert.match(readFileSync(join(r.raiz, out.brief), 'utf8'), /## Sem trecho na spec\n[\s\S]*REQ-Z-1/u);
  });

  test('pergunta-de-task-sem-req-na-spec', () => {
    const r = novoRepo();
    const { rc, out } = perguntar(r.raiz, 'x?', ['--task', 'T3']);
    assert.equal(rc, 0, JSON.stringify(out));
    assert.deepEqual(out.aviso, ['REQ-Z-1']);
    const brief = readFileSync(join(r.raiz, out.brief), 'utf8');
    assert.match(brief, /- id: T3/u);
    assert.match(brief, /- titulo: Terceira/u);
    assert.match(brief, /- deps: \(nenhuma\)/u);
    assert.match(brief, /- arquivos: src\/c\.txt/u);
    assert.match(brief, /- reqs: REQ-Z-1/u);
    assert.match(brief, /## Sem trecho na spec\n\n- REQ-Z-1/u);
    // task com todos os REQ achados: sem aviso
    const ok = perguntar(r.raiz, 'y?', ['--task', 'T1']);
    assert.equal(ok.out.aviso, undefined);
  });

  test('agente-exige-libera', () => {
    assert.match(readFileSync(AGENTE, 'utf8'), /pergunta de liberação de teto, `libera` \(true ou false\) é obrigatório/u);
  });
});

// ───────────────────────────────────────────────────────────── GM-31 T8 (REQ-SOM-1): `libera` e o papel da Sombra

describe('GM-31 T8: libera e o agente', () => {
  const liberacao = (r, task = 'T1') => rodar(r.raiz, ['perguntar', '--task', task, '--libera-teto', '--entrega', 'GM-10']);
  const aoTeto = (r, task = 'T1') => {
    evento(r, 'loop', 'task.iniciada', { task, papel: 'implementador' });
    evento(r, 'loop', 'task.concluida', { task });
    evento(r, 'loop', 'review.veredito', { task, veredito: 'REPROVADO', rodada: 1, blocker: 1, major: 0 });
    evento(r, 'loop', 'task.iniciada', { task, papel: 'correcao' });
    evento(r, 'loop', 'task.concluida', { task });
    evento(r, 'loop', 'review.veredito', { task, veredito: 'REPROVADO', rodada: 2, blocker: 1, major: 0 });
  };

  test('libera-obrigatorio-mesmo-fora-da-regra: a pergunta de liberação sem `libera` é recusada também com fora_da_regra; nada é escrito', () => {
    const r = novoRepo();
    aoTeto(r);
    const p = liberacao(r);
    assert.equal(p.rc, 0, JSON.stringify(p.out));
    const arquivosAntes = arquivosSombra(r);
    const fora = { resposta: 'sem fonte', texto: 't', pergunta_enviesada: false, fora_da_regra: true, emenda_seq: 1 };
    proposta(r, 'REQ-A-1');
    const a = registrar(r, p.out.hash, fora);
    assert.equal(a.rc, 1, JSON.stringify(a.out));
    assert.equal(a.out.erro, 'resposta_invalida');
    assert.match(a.out.mensagem, /libera/u);
    assert.deepEqual(arquivosSombra(r), arquivosAntes, 'nenhum arquivo escrito');
    assert.deepEqual(dosTipo(r, 'decisao.sombra'), []);
    // com `libera` (e a emenda que a cobre) a decisão fora da regra grava
    assert.equal(registrar(r, p.out.hash, { ...fora, libera: false }).rc, 0);
  });

  test('libera-fora-da-liberacao: `libera` na pergunta comum (avulsa ou de dúvida) é recusado antes de gravar', () => {
    const r = novoRepo();
    const q = perguntar(r.raiz, 'Qual o limite?');
    const arquivosAntes = arquivosSombra(r);
    const a = registrar(r, q.out.hash, { ...BOA, libera: true });
    assert.deepEqual([a.rc, a.out.erro], [1, 'libera_fora_da_liberacao']);
    assert.deepEqual(arquivosSombra(r), arquivosAntes);
    assert.deepEqual(dosTipo(r, 'decisao.sombra'), []);
    // de um item de dúvida também
    evento(r, 'loop', 'duvida.aberta', { texto: 'qual?', categoria: 'tecnica', opcoes: ['a', 'b'], task: 'T1' });
    const duv = dosTipo(r, 'duvida.aberta')[0];
    const d = rodar(r.raiz, ['perguntar', '--duvida', `${duv.sessao}:${duv.seq}`, '--entrega', 'GM-10']);
    assert.equal(d.rc, 0, JSON.stringify(d.out));
    assert.equal(registrar(r, d.out.hash, { ...BOA, libera: false }).out.erro, 'libera_fora_da_liberacao');
    assert.deepEqual(dosTipo(r, 'decisao.sombra'), []);
  });

  test('liberacao-hash-velho-exige-libera: a pergunta de liberação com hash que mudou segue sendo a do item do teto; sem `libera` recusa, com `libera` grava', () => {
    const r = novoRepo();
    aoTeto(r);
    const velha = liberacao(r);
    assert.equal(velha.rc, 0, JSON.stringify(velha.out));
    // o insumo muda (veredito novo no teto): o hash de hoje é outro, e a pergunta velha continua ligada ao item do veredito dela
    evento(r, 'loop', 'review.veredito', { task: 'T1', veredito: 'REPROVADO', rodada: 2, blocker: 0, major: 3 });
    const nova = liberacao(r);
    assert.notEqual(nova.out.hash, velha.out.hash);
    const sem = registrar(r, velha.out.hash, BOA);
    assert.deepEqual([sem.rc, sem.out.erro], [1, 'resposta_invalida']);
    assert.match(sem.out.mensagem, /libera/u);
    assert.deepEqual(dosTipo(r, 'decisao.sombra'), []);
    assert.equal(registrar(r, velha.out.hash, { ...BOA, libera: true }).rc, 0);
  });

  test('agente-julgamento-e-categoria: o papel da Sombra diz que `julgamento` é obrigatório na pergunta de emenda e `categoria_errada` na de categoria', () => {
    const t = readFileSync(AGENTE, 'utf8');
    assert.match(t, /pergunta de emenda, `julgamento` \(`aprovar` ou `rejeitar`\) é obrigatório/u);
    assert.match(t, /o comando sai desse campo, nunca do texto/u);
    assert.match(t, /pergunta de categoria da dúvida, `categoria_errada` \(true ou false\) é obrigatório/u);
    assert.match(t, /dúvida fora da regra não leva `emenda_seq`/u);
    assert.match(t, /"julgamento": "aprovar"/u);
    assert.match(t, /"categoria_errada": false/u);
  });
});

// ───────────────────────────────────────────────────────────── GM-32 T43: consulta do cache e emenda que cria o REQ

describe('GM-32 T43: a resposta do cache não é falha, e a emenda que cria o REQ pergunta por --task', () => {
  const dosFalhou = (r) => dosTipo(r, 'sombra.falhou').length;
  const EMENDA = ['--req', 'REQ-A-1', '--proposta', '1'];
  const PROPOSTA_Z = { req: 'REQ-Z-1', task: 'T3', diff: 'NOVO REQ', fato: 'f', alternativa: 'a', evidencia: 'e', causa: 'regra_negocio' };

  test('perguntar-depois-da-decisao-nao-grava-falha: pergunta A, decisão A, pergunta A (cache) e pergunta B nova não gravam sombra.falhou, nas 3 voltas (backlog 381)', () => {
    const r = novoRepo();
    proposta(r, 'REQ-A-1');
    const a = perguntar(r.raiz, 'A emenda cabe?', EMENDA);
    assert.equal(a.rc, 0, JSON.stringify(a.out));
    const dec = registrar(r, a.out.hash, { ...BOA, julgamento: 'aprovar' });
    assert.equal(dec.rc, 0, JSON.stringify(dec.out));
    assert.equal(dosTipo(r, 'decisao.sombra').length, 1);
    // a repetição do mesmo texto, 3 voltas: a consulta do cache vem depois da decisão
    for (let i = 0; i < 3; i++) {
      const c = perguntar(r.raiz, 'A emenda cabe?', EMENDA);
      assert.equal(c.rc, 0, JSON.stringify(c.out));
      assert.equal(c.out.hash, a.out.hash, 'o mesmo texto, o mesmo hash');
      assert.equal(dosFalhou(r), 0, `volta ${i + 1}: a consulta depois da decisão não é pergunta aberta`);
    }
    const b = perguntar(r.raiz, 'Outra pergunta sobre a emenda?', EMENDA);
    assert.equal(b.rc, 0, JSON.stringify(b.out));
    assert.notEqual(b.out.hash, a.out.hash);
    assert.equal(dosFalhou(r), 0, 'o hash novo não herda a consulta decidida como pergunta aberta');
  });

  test('perguntar-sem-decisao-grava-falha: controle: a pergunta A sem decisão e a repergunta B gravam 1 sombra.falhou (a regra que a correção não tira)', () => {
    const r = novoRepo();
    proposta(r, 'REQ-A-1');
    assert.equal(perguntar(r.raiz, 'A emenda cabe?', EMENDA).rc, 0);
    assert.equal(perguntar(r.raiz, 'Outra pergunta sobre a emenda?', EMENDA).rc, 0);
    assert.equal(dosFalhou(r), 1);
  });

  test('emenda-que-cria-o-req-pergunta-por-task: o comando da fila usa --task e a Sombra o aceita; o --req da mesma proposta recusa req_fora_da_spec (#124)', async () => {
    const { contexto, filaDaRaiz } = await import('../scripts/loop.mjs');
    const r = novoRepo();
    // T3 tem `reqs: [REQ-Z-1]` e a spec não tem REQ-Z-1: a emenda é a que cria o REQ
    evento(r, 'emendas', 'emenda.proposta', PROPOSTA_Z);
    const itemDaFila = () => {
      const c = contexto(r.raiz, { entrega: 'GM-10' });
      const plano = JSON.parse(readFileSync(join(r.dir, 'plano.json'), 'utf8'));
      return filaDaRaiz({ c, plano, eventos: diario.ler(r.dir), cfgLote: { liberaTeto: false, julgaEmendas: true }, vivos: 0 }).itens.find((i) => i.tipo === 'emenda');
    };
    const item = itemDaFila();
    assert.equal(item.comando, 'sombra.mjs perguntar --task T3 --proposta 1 --pergunta "Julgar a emenda 1: aprovar ou rejeitar?"');
    // o comando montado roda como está, pela Sombra real
    const ok = rodar(r.raiz, ['perguntar', '--task', 'T3', '--proposta', '1', '--pergunta', 'Julgar a emenda 1: aprovar ou rejeitar?', '--entrega', 'GM-10']);
    assert.equal(ok.rc, 0, JSON.stringify(ok.out));
    // controle: o --req antigo recusa, e é por isso que o comando muda
    const velho = rodar(r.raiz, ['perguntar', '--req', 'REQ-Z-1', '--proposta', '1', '--pergunta', 'Julgar a emenda 1: aprovar ou rejeitar?', '--entrega', 'GM-10']);
    assert.equal(velho.out.erro, 'req_fora_da_spec');
    // com a consulta feita, a etapa registrar leva o mesmo --task na alternativa e nenhum --req
    const depois = itemDaFila();
    const textos = [depois.comando, ...(depois.alternativas ?? [])].filter((s) => typeof s === 'string');
    assert.equal(depois.etapa, 'registrar');
    assert.ok(textos.some((s) => s.includes('--task T3 --proposta 1')), textos.join(' | '));
    assert.equal(textos.some((s) => s.includes('--req REQ-Z-1')), false);
  });

  test('emenda-com-req-na-spec-segue-por-req: REQ que a spec tem, proposta sem task e spec ausente deixam o --req de hoje (#124)', async () => {
    const { contexto, filaDaRaiz } = await import('../scripts/loop.mjs');
    const cmd = (r) => {
      const c = contexto(r.raiz, { entrega: 'GM-10' });
      const plano = JSON.parse(readFileSync(join(r.dir, 'plano.json'), 'utf8'));
      return filaDaRaiz({ c, plano, eventos: diario.ler(r.dir), cfgLote: { liberaTeto: false, julgaEmendas: true }, vivos: 0 }).itens.find((i) => i.tipo === 'emenda').comando;
    };
    // REQ-A-1 está na spec, mesmo com task na proposta
    const na = novoRepo();
    evento(na, 'emendas', 'emenda.proposta', { ...PROPOSTA_Z, req: 'REQ-A-1', task: 'T1' });
    assert.match(cmd(na), /perguntar --req REQ-A-1 --proposta 1 /);
    // REQ fora da spec, mas a proposta não tem task
    const sem = novoRepo({ plano: { ...PLANO, tasks: [{ id: 'T3', deps: [], arquivos: ['src/c.txt'], reqs: ['REQ-Z-1'] }] } });
    evento(sem, 'emendas', 'emenda.proposta', { ...PROPOSTA_Z, task: undefined });
    assert.match(cmd(sem), /perguntar --req REQ-Z-1 --proposta 1 /);
    // spec ausente: sem como saber, a saída é a de hoje
    const nada = novoRepo({ spec: null });
    evento(nada, 'emendas', 'emenda.proposta', PROPOSTA_Z);
    assert.match(cmd(nada), /perguntar --req REQ-Z-1 --proposta 1 /);
  });
});

// ───────────────────────────────────────────────────────────── GM-37 T6 (REQ-PAR-1): a pergunta de liberação lê a worktree da entrega
describe('GM-37 T6: sombra-libera-no-caminho-novo', () => {
  const ciclo = [
    ['task.iniciada', { task: 'T1', papel: 'implementador' }], ['task.concluida', { task: 'T1', sha: 'a'.repeat(40) }], ['review.veredito', { task: 'T1', veredito: 'REPROVADO', rodada: 1, blocker: 0, major: 1 }],
    ['task.iniciada', { task: 'T1', papel: 'correcao' }], ['task.concluida', { task: 'T1', sha: 'b'.repeat(40) }], ['review.veredito', { task: 'T1', veredito: 'REPROVADO', rodada: 2, blocker: 0, major: 1 }],
  ];
  const DONO_LIBEROU = ['task.reaberta', { task: 'T1', origem: 'dono' }];
  const sombra = (amb, args) => {
    const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: amb.dir, encoding: 'utf8', env: amb.env });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    return JSON.parse(r.stdout.trim());
  };
  const perguntaDoTeto = (amb) => {
    const p = sombra(amb, ['perguntar', '--task', 'T1', '--libera-teto']);
    return { hash: p.hash, brief: readFileSync(join(amb.dir, p.brief), 'utf8') };
  };
  /** A Sombra decide `libera: true` e o `liberar` do CLI recebe o hash da pergunta. */
  const liberar = (amb, hash, extra = []) => {
    const f = join(amb.tmpSistema, `resposta-${extra.length}.json`);
    writeFileSync(f, JSON.stringify({ ...BOA, libera: true }));
    sombra(amb, ['registrar', hash, f]);
    return amb.cli(['liberar', 'T1', '--origem', 'sombra', '--hash', hash, ...extra]);
  };
  const noTeto = (eventos, prepara) => {
    const amb = ambReq();
    comOrigin(amb, { sombra: { libera_teto: true } });
    prepara(amb);
    amb.semear(eventos);
    return amb;
  };
  const escreve = (wt, nome, texto) => {
    mkdirSync(dirname(join(wt, '.tmp-gabarito', nome)), { recursive: true });
    writeFileSync(join(wt, '.tmp-gabarito', nome), texto);
  };
  const reviews = (wt, marca) => {
    escreve(wt, 'ciclo-1/review-r2.md', `MAJOR src/t1.txt:100 anterior ${marca}\n`);
    escreve(wt, 'review-r1.md', `MAJOR src/t1.txt:500 primeiro ${marca}\n`);
    escreve(wt, 'review-r2.md', `MAJOR src/t1.txt:900 segundo ${marca}\n`);
  };
  /** Só a worktree antiga da T1 de OUTRA entrega (GM-9), com reviews dela. */
  const soADaOutra = (amb) => {
    const antiga = join(amb.dir, '.harness', 'worktrees', 'T1');
    mkdirSync(dirname(antiga), { recursive: true });
    g(amb.dir, 'worktree', 'add', '-q', '-b', 'wt/GM-9-T1', antiga, 'HEAD');
    reviews(antiga, 'DA-GM-9');
  };
  const reviewsDaOutra = (amb) => ['ciclo-1/review-r2.md', 'review-r1.md', 'review-r2.md'].map((n) => readFileSync(join(amb.dir, '.harness', 'worktrees', 'T1', '.tmp-gabarito', n), 'utf8'));

  test('sombra-libera-no-caminho-novo: com a worktree do abrir real, a pergunta traz os achados e o progresso dela, e o liberar aceita o hash sem abordagem nova', () => {
    const amb = noTeto([...ciclo, DONO_LIBEROU, ...ciclo], (a) => {
      const r = a.cli(['abrir', 'T1']);
      assert.equal(r.rc, 0, r.out + r.err);
      assert.equal(r.j.worktree, join(a.dir, '.harness', 'worktrees', 'GM-10', 'T1'));
      reviews(r.j.worktree, 'DA-GM-10');
    });
    const { hash, brief } = perguntaDoTeto(amb);
    assert.ok(brief.includes('.harness/worktrees/GM-10/T1/.tmp-gabarito/review-r2.md'), brief);
    assert.ok(brief.includes('segundo DA-GM-10') && brief.includes('primeiro DA-GM-10'), 'os achados do ciclo');
    assert.match(brief, /progresso: sim/i);
    const r = liberar(amb, hash);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.deepEqual(amb.eventos().filter((e) => e.tipo === 'task.reaberta').at(-1).dados, { task: 'T1', origem: 'sombra', hash });
  });

  test('sombra-libera-no-caminho-novo-1o-teto-so-a-de-outra: as rodadas saem ilegíveis com a causa, nada da outra entrega entra no brief, e o liberar aceita o mesmo hash', () => {
    const amb = noTeto(ciclo, soADaOutra);
    const antes = reviewsDaOutra(amb);
    const { hash, brief } = perguntaDoTeto(amb);
    assert.equal(brief.match(/ILEGÍVEL.*não achei a worktree de T1 \(.*outra entrega \(branch wt\/GM-9-T1\)/g)?.length, 2, brief);
    assert.ok(!brief.includes('DA-GM-9'), 'nenhum texto da outra');
    const r = liberar(amb, hash);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.deepEqual(reviewsDaOutra(amb), antes);
  });

  test('sombra-libera-no-caminho-novo-2o-teto-so-a-de-outra: sem progresso medido o brief diz a causa e o mesmo hash só libera com --abordagem-nova', () => {
    const amb = noTeto([...ciclo, DONO_LIBEROU, ...ciclo], soADaOutra);
    const antes = reviewsDaOutra(amb);
    const { hash, brief } = perguntaDoTeto(amb);
    const progresso = brief.slice(brief.indexOf('## Progresso medido'));
    assert.match(progresso, /sem progresso/i);
    assert.match(progresso, /não achei a worktree de T1 \(.*outra entrega \(branch wt\/GM-9-T1\)/);
    assert.ok(!brief.includes('DA-GM-9') && !brief.includes('src/t1.txt:900'), 'nenhum texto da outra');
    const sem = liberar(amb, hash);
    assert.deepEqual([sem.rc, sem.j.erro], [1, 'sem_progresso_sem_abordagem'], sem.out);
    const com = amb.cli(['liberar', 'T1', '--origem', 'sombra', '--hash', hash, '--abordagem-nova', 'dividir a task']);
    assert.equal(com.rc, 0, com.out + com.err);
    assert.deepEqual(reviewsDaOutra(amb), antes);
  });
});
