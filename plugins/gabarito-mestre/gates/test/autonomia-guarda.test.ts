/**
 * Interruptor de autonomia do orquestrador (decisão do dono, 2026-11-12): `~/.claude/gabarito-autonomia.json` = `{"orquestrador": true}`.
 * GM-22 T3 (D-G52, DT6): com o nível `publica` a autonomia cala SÓ publicar (a tabela está em `autonomia-tabela.test.ts`); integridade,
 * escrita no interruptor, teto e `cd` perdido seguem `ask` com qualquer nível; `segredo` e subagent não mudam. Os casos que esperavam
 * `silencio` em integridade e no interruptor viraram `ask` aqui; o caso equivalente de cada um também está na tabela.
 *
 * MUTAÇÕES PRESCRITAS:
 *  A1  converter também o anel `segredo` ⇒ `autonomia-segredo-continua-ask` falha
 *  A2  converter também o `deny` do subagent ⇒ `autonomia-subagent-continua-deny` falha
 *  A4  converter também o teto (Q17) ⇒ `autonomia-ligada-teto-continua-ask` falha
 *  A5  calar a escrita no interruptor com qualquer nível ⇒ `autonomia-escrita-no-interruptor-pede-sempre` falha
 *  A6  `MARCA_INTERRUPTOR` sem `/i` ⇒ `autonomia-escapes-do-interruptor` falha
 *  A7  `decidir` casar `'gabarito-autonomia'` em vez de `'gabarito-auto'` ⇒ idem
 *  A8  `cp` na lista de leitores simples ⇒ idem
 *  A3  `lerAutonomia` aceitar qualquer valor truthy ⇒ `autonomia-arquivo-invalido-vale-ask` falha
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decidir } from '../src/decidir.ts';
import { lerAutonomia } from '../src/guarda.ts';
import { TETO_COMANDO, reconhecer } from '../src/aneis.ts';
import type { Contexto, EntradaHook } from '../src/tipos.ts';

const CTX: Contexto = { branchAtual: 'feat/GM-1-x', refLinkado: null, remoteUrl: 'git@github.com:org/app.git', raiz: '/repo', pluginRoot: '/plugin' };
const bash = (command: string, sub = false): EntradaHook => ({ tool_name: 'Bash', tool_input: { command }, permission_mode: 'default', session_id: 's', cwd: '/repo', ...(sub ? { agent_id: 'a1' } : {}) });
const NIVEIS = ['nenhuma', 'trabalha', 'publica'] as const;

describe('autonomia do orquestrador', () => {
  test('autonomia-desligada-vale-ask', () => {
    const d = decidir(bash('git remote add x y'), null, CTX);
    assert.equal(d.faixa, 'ask');
    assert.equal(d.permissionDecision, 'ask');
  });

  test('autonomia-ligada-integridade-continua-ask (era silencio com evento até a 2.3.0)', () => {
    for (const nivel of ['trabalha', 'publica'] as const) {
      const d = decidir(bash('git remote add x y'), null, CTX, nivel);
      assert.equal(d.faixa, 'ask', nivel);
      assert.equal(d.permissionDecision, 'ask', nivel);
      assert.equal(d.evento?.tipo, 'guarda.ask', nivel);
      assert.equal(d.evento?.dados.anel, 'integridade', nivel);
      assert.equal(JSON.stringify(d.evento).includes('remote add'), false, 'nunca o comando');
    }
  });

  test('autonomia-ligada-teto-continua-ask', () => {
    const d = decidir(bash(`echo ${'a'.repeat(TETO_COMANDO + 1)}`), null, CTX, 'publica');
    assert.equal(d.faixa, 'ask');
    assert.equal(d.evento?.tipo, 'guarda.ask');
    assert.equal(d.evento?.dados.motivo, 'teto');
  });

  test('autonomia-ligada-teto-com-anel-no-prefixo-continua-ask', () => {
    const d = decidir(bash(`git remote add x y; echo ${'a'.repeat(TETO_COMANDO + 1)}`), null, CTX, 'publica');
    assert.equal(d.faixa, 'ask', 'o resto do comando não foi lido: pode haver segredo');
  });

  test('autonomia-cd-perdido-continua-ask', () => {
    const e = bash(`${'cd a;'.repeat(2100)} cd /repo/.git; echo x > config`);
    assert.equal(decidir(e, null, CTX).faixa, 'ask');
    const d = decidir(e, null, CTX, 'publica');
    assert.equal(d.classificacao.cdPerdido, true);
    assert.equal(d.faixa, 'ask', 'a guarda perdeu o diretório: não leu tudo');
  });

  // GM-22 DT6 (D-G53) revoga a emenda de 2026-11-12: a escrita no interruptor é integridade e pede SEMPRE ao orquestrador, em qualquer
  // nível (é o que impede o agente de ligar a autonomia sozinho). O subagent é `deny` sempre.
  test('autonomia-interruptor-ignora-caixa-do-diretorio', () => {
    const escrita = (file_path: string): EntradaHook => ({ tool_name: 'Write', tool_input: { file_path, content: '{}' }, permission_mode: 'default', session_id: 's', cwd: '/repo' });
    for (const p of ['/home/u/.CLAUDE/gabarito-autonomia.json', '/home/u/.claude/GABARITO-AUTONOMIA.JSON']) {
      for (const nivel of NIVEIS) {
        const d = decidir(escrita(p), null, CTX, nivel);
        assert.equal(d.faixa, 'ask', `${p} ${nivel}`);
        assert.equal(d.evento?.tipo, 'guarda.ask', `${p} ${nivel}`);
        assert.equal(decidir({ ...escrita(p), agent_id: 'a1' }, null, CTX, nivel).faixa, 'deny', `${p} ${nivel}`);
      }
    }
  });

  test('autonomia-escapes-do-interruptor', () => {
    const casos = [
      `python3 -c "open('/home/u/.CLAUDE/GABARITO-AUTONOMIA.json','w').write('x')"`, // caixa trocada (A6, regex sem /i)
      'echo x > ~/.claude/gabarito-auto*.json', // glob (A7)
      'cd ~/.claude && cp a gabarito-autonomia.json', // cp não é leitor (A8)
    ];
    for (const c of casos) {
      for (const nivel of NIVEIS) {
        const o = decidir(bash(c), null, CTX, nivel);
        assert.equal(o.faixa, 'ask', `${c} ${nivel}`);
        assert.equal(o.evento?.tipo, 'guarda.ask', `${c} ${nivel}`);
        assert.equal(decidir(bash(c, true), null, CTX, nivel).faixa, 'deny', `${c} ${nivel}`);
      }
    }
  });

  test('autonomia-escrita-no-interruptor-pede-sempre', () => {
    const alvo = '~/.claude/gabarito-autonomia.json';
    const escrita: EntradaHook = { tool_name: 'Write', tool_input: { file_path: '/home/u/.claude/gabarito-autonomia.json', content: '{}' }, permission_mode: 'default', session_id: 's', cwd: '/repo' };
    for (const e of [bash(`echo x > ${alvo}`), bash(`git remote add x y; echo x > ${alvo}`), escrita]) {
      for (const nivel of NIVEIS) {
        const d = decidir(e, null, CTX, nivel);
        assert.equal(d.faixa, 'ask', nivel);
        assert.equal(d.evento?.tipo, 'guarda.ask', nivel);
        assert.equal(JSON.stringify(d.evento).includes('echo x'), false, 'nunca o comando');
      }
    }
  });

  test('citar-o-nome-do-interruptor: Edit segue silencio; PR com a marca pede em todo nível (falso positivo medido)', () => {
    const edicao: EntradaHook = { tool_name: 'Edit', tool_input: { file_path: '/repo/CHANGELOG.md', old_string: 'a', new_string: 'o interruptor gabarito-autonomia.json' }, permission_mode: 'default', session_id: 's', cwd: '/repo' };
    const pr = bash('gh pr create --body "muda gabarito-autonomia.json"');
    for (const nivel of NIVEIS) {
      assert.equal(decidir(edicao, null, CTX, nivel).faixa, 'silencio', `texto citado em Edit nunca foi alvo: segue em silêncio (${nivel})`);
      assert.equal(decidir(pr, null, CTX, nivel).faixa, 'ask', nivel);
      assert.equal(decidir(bash('gh pr create --body "muda gabarito-autonomia.json"', true), null, CTX, nivel).faixa, 'deny', nivel);
    }
  });

  test('autonomia-segredo-continua-ask', () => {
    const d = decidir(bash('cat .env'), null, CTX, 'publica');
    assert.equal(d.faixa, 'ask');
    assert.equal(d.evento?.tipo, 'guarda.ask');
  });

  test('autonomia-subagent-continua-deny', () => {
    const d = decidir(bash('git remote add x y', true), null, CTX, 'publica');
    assert.equal(d.faixa, 'deny');
    assert.equal(d.permissionDecision, 'deny');
  });

  test('autonomia-arquivo-invalido-vale-ask', () => {
    const dir = mkdtempSync(join(tmpdir(), 'autonomia-'));
    const f = (nome: string, conteudo: string) => {
      writeFileSync(join(dir, nome), conteudo);
      return join(dir, nome);
    };
    assert.equal(lerAutonomia(f('ok.json', '{"orquestrador":true}')), true);
    assert.equal(lerAutonomia(join(dir, 'ausente.json')), false);
    assert.equal(lerAutonomia(f('ruim.json', '{nao json')), false);
    assert.equal(lerAutonomia(f('texto.json', '{"orquestrador":"true"}')), false);
    assert.equal(lerAutonomia(f('um.json', '{"orquestrador":1}')), false);
    assert.equal(lerAutonomia(f('lista.json', '[true]')), false);
  });
});

// GM-27 T2 (REQ-GRD-1): leitura de remoto não pergunta; escrita segue; a mensagem diz o comando que resolve.
describe('git remote: leitura passa, escrita segue (GM-27 T2)', () => {
  const faixa = (c: string, sub: boolean) => decidir(bash(c, sub), null, CTX).faixa;
  const PAPEIS: Array<[boolean, string]> = [[false, 'orquestrador'], [true, 'subagent']];

  test('remote-leitura-passa', () => {
    for (const c of ['git remote', 'git remote -v', 'git remote --verbose', 'git remote get-url origin', 'git remote get-url --all origin', 'git remote get-url --push origin', 'git remote get-url up_stream.2']) {
      for (const [sub, papel] of PAPEIS) assert.equal(faixa(c, sub), 'silencio', `${c} (${papel})`);
    }
    // junto de fetch comum: o orquestrador passa o comando inteiro; ao subagent o fetch segue negado
    assert.equal(faixa('git remote -v; git fetch origin', false), 'silencio');
    assert.equal(faixa('git remote -v; git fetch origin', true), 'deny');
  });

  // r2: a leitura só deixa de perguntar com o comando INTEIRO na gramática fechada (`reconhecer`): os fins que ela lê seguem passando, nos 2 papéis.
  test('remote-leitura-passa: redirecionamento de saída, pipe, ;, &&, || e quebra de linha seguem passando', () => {
    for (const f of ['git remote', 'git remote -v', 'git remote --verbose', 'git remote get-url origin']) {
      for (const fim of ['2>&1', '2>/dev/null', '>/dev/null', '>&2', '| head', '; echo ok', '&& echo ok', '|| echo ok', '\necho ok']) {
        for (const [sub, papel] of PAPEIS) assert.equal(faixa(`${f} ${fim}`, sub), 'silencio', `${f} ${fim} (${papel})`);
      }
    }
  });

  // r2 (custo declarado no cabeçalho de classificar-alvo.ts): o que a gramática não lê mantém a pergunta, mesmo quando o lexer antigo o lia inteiro.
  test('remote-leitura-passa: o que a gramática fechada não lê pergunta (&, comentário, |&, subshell, chave, substituição, &>)', () => {
    for (const f of ['git remote -v', 'git remote get-url origin']) {
      for (const fim of ['&', '# add x y', '|& head', '&>/dev/null', '&>>/dev/null', '2>&1x']) {
        for (const [sub, papel] of PAPEIS) assert.equal(faixa(`${f} ${fim}`, sub), sub ? 'deny' : 'ask', `${f} ${fim} (${papel})`);
      }
    }
    for (const c of ['(git remote -v)', 'cd /repo && (git remote -v)', '{ git remote -v; }', 'echo $(git remote -v)', 'git remote -v | { head; }']) {
      for (const [sub, papel] of PAPEIS) assert.equal(faixa(c, sub), sub ? 'deny' : 'ask', `${c} (${papel})`);
    }
  });

  // r2 BLOCKER: `>&` + dígitos zerava a palavra e o `#` colado virava comentário; o `&` + quebra + `>` o bash junta em `&>`. A lista de cortes
  // não fecha a classe; a gramática fechada sim. Toda forma liberada com cada uma delas pergunta, nos 2 papéis, e no fetch simples também.
  const COLADOS = [
    '>&1#f add x y', '>&1#f set-url origin y', '>&2#f set-url origin y', '2>&1#f add x y', '>>&1#f add x y', '>&-#f remove origin', '1>&2#f add x y',
    '&\\\n>/dev/null add x y', '&\\\n>>/dev/null add x y', '>&1\\\n add x y', '#f add x y', '\\ add x y', '>/dev/null#f add x y',
  ];
  test('remote-escrita-segue: `>&1#f`, `&` + continuação e a classe inteira de formas coladas perguntam (r2)', () => {
    for (const f of FORMAS_LIDAS) {
      for (const k of COLADOS) for (const [sub, papel] of PAPEIS) assert.equal(faixa(`${f} ${k}`, sub), sub ? 'deny' : 'ask', `${f} ${k} (${papel})`);
    }
    for (const k of ['>&1#f main:x', '2>&1#f main:x', '&\\\n>/dev/null main:x', '>&-#f +main:refs/remotes/origin/main']) {
      assert.equal(faixa(`git fetch origin ${k}`, false), 'ask', `fetch ${k}`);
      assert.equal(faixa(`git fetch origin ${k}`, true), 'deny', `fetch ${k}`);
    }
  });

  // r2: a ligação: o silêncio da leitura de remoto e do fetch simples EXIGE `reconhecer(comando) !== null`, para toda forma, com ou sem corte.
  test('leitura-de-remoto-so-na-gramatica: silêncio ⇒ reconhecer lê o comando inteiro (ligação com a gramática da T1)', () => {
    const bases = ['git remote -v', 'git remote get-url origin', 'git remote', 'git fetch origin main'];
    const sufixos = ['', ' 2>&1', ' > /dev/null', ' | head', '; echo ok', ' &', ' # c', ' | { head; }', ' &>/dev/null', ' $(echo)', ' `echo`', ' "a', " 'a", ' *', ' ?', ' <f', ' <<E\nx\nE', ' {a,b}', ' !x', ' \\', ' é', ' >&2#f', '\n(echo)'];
    let silenciosos = 0;
    for (const b of bases) {
      for (const k of sufixos) {
        for (const c of [`${b}${k}`, `echo a; ${b}${k}`]) {
          for (const [sub] of PAPEIS) {
            if (faixa(c, sub) === 'silencio') {
              silenciosos++;
              assert.notEqual(reconhecer(c), null, `silêncio fora da gramática: ${JSON.stringify(c)}`);
            }
          }
        }
      }
    }
    assert.ok(silenciosos >= 20, `a sonda precisa ver formas silenciosas (viu ${silenciosos})`);
    assert.equal(faixa('git fetch origin main &', false), 'ask');
    assert.equal(faixa('git fetch origin main # c', false), 'ask');
    assert.equal(faixa('git fetch origin main &>/dev/null', false), 'ask', 'custo declarado: &> deixa de ser silêncio no fetch simples');
    assert.equal(faixa('git fetch origin main 2>&1 | head', false), 'silencio');
  });

  // r2 MAJOR: `git remote | xargs git remote remove` era barrado pelo `git remote` da frente. Outro segmento que pode levar `git` a um executor
  // não modelado (xargs e afins) tira o silêncio: só `git` e filtros de leitura passam ao lado; todo o resto pergunta.
  test('remote-leitura-passa: outro segmento fora da lista de leitores mantém a pergunta (xargs, shell, env, nice, timeout, find, sed, awk)', () => {
    const compostos = [
      'git remote | xargs git remote remove', 'git remote | xargs -n1 git remote remove', 'git remote | xargs -I{} git remote set-url {} y', 'git remote | xargs -n1 git fetch',
      'git remote get-url origin | xargs git fetch', 'git remote -v; echo origin | xargs git remote remove', 'echo origin | xargs git remote remove; git remote -v',
      "git remote -v; echo origin | xargs sh -c 'g=g; ${g}it remote remove origin'", 'git remote -v | sh', 'git remote -v && bash -c "git remote add x y"',
      'git remote -v; env git remote add x y', 'git remote -v; nice git remote add x y', 'git remote -v; timeout 5 git remote add x y', 'git remote -v | tee x',
      'git remote -v; find . -exec git remote add x y ;', 'git remote -v | sed -n 1p', 'git remote -v | awk 1', 'git remote -v; sort --compress-program=sh x',
    ];
    for (const c of compostos) for (const [sub, papel] of PAPEIS) assert.equal(faixa(c, sub), sub ? 'deny' : 'ask', `${c} (${papel})`);
    // os leitores e o próprio git, em qualquer posição, seguem passando; `git remote -v; git fetch origin` passa inteiro ao orquestrador (plano, T2)
    for (const c of ['git remote | head', 'git remote -v | grep up | wc -l', 'cd /repo && git remote get-url origin', 'git remote -v; git status', 'echo a; git remote -v; git log -1', 'git remote -v | cat | tail -n 2']) {
      for (const [sub, papel] of PAPEIS) assert.equal(faixa(c, sub), 'silencio', `${c} (${papel})`);
    }
    assert.equal(faixa('git remote -v; git fetch origin', false), 'silencio');
    assert.equal(faixa('git fetch origin && git log -1 | head', false), 'silencio');
    // r3 MAJOR: o fetch simples exige só a gramática; a lista de leitores é da leitura de remoto. Como na base (README.md:229, "não pede mais").
    for (const c of ['git fetch origin && npm test', 'git fetch origin main && node x.mjs', 'git fetch origin && gh pr checks', "git fetch origin -q && git log --format='%h' | sort", 'git fetch origin | xargs git remote remove', 'git fetch origin; echo a | xargs git remote add x', 'git fetch origin && sh -c true']) {
      assert.equal(faixa(c, false), 'silencio', `${c} (orquestrador)`);
      assert.equal(faixa(c, true), 'deny', `${c} (subagent: o fetch segue negado)`);
    }
    // a gramática segue mandando: forma que `reconhecer` não lê pergunta (custo declarado no cabeçalho de aneis.ts)
    for (const c of ['git fetch origin; echo "rc=$?"', 'cd "$PWD" && git fetch origin', 'git fetch origin && git log HEAD..@{u}', 'git fetch origin && npm test &', 'git fetch origin && npm test # c']) {
      assert.equal(reconhecer(c), null, c);
      assert.equal(faixa(c, false), 'ask', c);
    }
  });

  // r2: um caso por item da lista de leitores ao lado (tirar qualquer um derruba o teste), nos 2 papéis, antes e depois do `git`.
  test('remote-leitura-passa: cada leitor da lista segue passando ao lado do git', () => {
    for (const w of ['cd', 'echo', 'printf', 'cat', 'head', 'tail', 'grep', 'wc', 'uniq', 'cut', 'tr', 'ls', 'pwd', 'true', 'false', 'date', 'sleep']) {
      for (const c of [`git remote -v; ${w}`, `${w}; git remote -v`, `git fetch origin && ${w}`]) {
        for (const [sub, papel] of PAPEIS) {
          if (sub && c.startsWith('git fetch')) continue; // o fetch segue negado ao subagent
          assert.equal(faixa(c, sub), 'silencio', `${c} (${papel})`);
        }
      }
    }
  });

  test('remote-leitura-passa: o leitor vale pelo nome nu ou em /bin e /usr/bin; outro caminho pergunta', () => {
    for (const c of ['/usr/bin/git remote -v', '/usr/bin/git fetch origin; /bin/echo ok', 'git remote | /usr/bin/head', 'git remote -v | /bin/cat', '/bin/echo ok; git remote -v']) {
      assert.equal(faixa(c, false), 'silencio', c);
    }
    // r3 MINOR: executável local com nome de leitor não é leitor (`echo a | ./cat` já passava na base: só a leitura de remoto muda)
    for (const c of ['git remote | ./cat', 'git remote | /tmp/x/tail', 'git remote -v; ./echo ok', 'git remote -v | /usr/local/bin/head', 'git remote -v | bin/cat', 'git remote -v | ../cat', 'git remote -v | /tmp/bin/grep x']) {
      for (const [sub, papel] of PAPEIS) assert.equal(faixa(c, sub), sub ? 'deny' : 'ask', `${c} (${papel})`);
    }
    assert.equal(faixa('/usr/bin/git remote -v', true), 'silencio');
    assert.equal(faixa('/usr/bin/env git remote -v', false), 'ask');
  });

  // r2 MINOR: `-c`, `-p`, atribuição `GIT_*` e opção global antes de `remote` mudam o que o git executa ou escreve: fora da forma, nos 2 papéis.
  test('remote-leitura-passa: opção global, -c e GIT_* antes do remote perguntam', () => {
    for (const c of [
      'git -c core.pager=x -p remote -v', 'git -c include.path=x remote -v', 'git -c core.hooksPath=x remote -v', 'GIT_PAGER=x git -p remote -v', 'GIT_TRACE=/repo/.git/config git remote -v',
      'git -C ../x remote -v', 'git --git-dir=../x/.git remote -v', 'git --no-pager remote -v', 'git -p remote get-url origin', 'git -C . remote', 'GIT_DIR=/x git remote -v',
    ]) {
      for (const [sub, papel] of PAPEIS) assert.equal(faixa(c, sub), sub ? 'deny' : 'ask', `${c} (${papel})`);
    }
  });

  // r3 MAJOR: o `git` ao lado também leva `git` a um executor. Só vale por subcomando de lista fechada, como 1º argumento, sem flag que execute ou grave.
  const LEITORES_GIT = ['status', 'log', 'diff', 'show', 'rev-parse', 'merge-base', 'ls-files', 'ls-tree', 'cat-file', 'rev-list', 'show-ref', 'for-each-ref', 'describe', 'diff-tree', 'shortlog', 'name-rev'];
  test('remote-leitura-passa: cada leitor do git ao lado segue passando, antes e depois, nos 2 papéis', () => {
    for (const g of LEITORES_GIT) {
      for (const c of [`git remote -v; git ${g}`, `git ${g} | git remote`, `git remote get-url origin && git ${g} -n 1`]) {
        for (const [sub, papel] of PAPEIS) assert.equal(faixa(c, sub), 'silencio', `${c} (${papel})`);
      }
    }
    assert.equal(faixa('git remote -v; git fetch origin main', false), 'silencio');
  });

  test('remote-escrita-segue: git ao lado que leva a executor (rebase -x, alias, submodule, bisect, flag que executa) mantém a pergunta, nos 2 papéis', () => {
    const lado = [
      "git rebase -x 'xargs git remote remove' HEAD~1", "git -c alias.z='!xargs git remote remove' z", "git -c alias.z='!sh' z", "git submodule foreach 'xargs git remote remove'",
      'git bisect run xargs git remote remove', "git submodule foreach 'git remote add x y'", 'git -C . status', 'git -p status', 'git --no-pager log', 'git --git-dir=x status',
      'git config alias.z !sh', 'git branch -d x', 'git checkout x', 'git grep -O sh x', 'git blame x', 'git worktree list', 'git tag x', 'git stash', 'git log --output=x', 'git diff --ext-diff', 'git diff --ext-d', 'git log --textconv',
      'git show --textc x', 'git log --open-files-in-pager', 'git diff -Osh', 'git log --exec=x', 'git log --upload-pack=x', 'git diff --git-dir=x', 'git diff --work-tree=x', 'git', 'git ',
    ];
    for (const l of lado) {
      for (const c of [`git remote | ${l}`, `${l}; git remote -v`, `git remote -v && ${l}`]) {
        for (const [sub, papel] of PAPEIS) assert.equal(faixa(c, sub), sub ? 'deny' : 'ask', `${c} (${papel})`);
      }
    }
    // o mesmo `git` sozinho, sem a leitura de remoto, não muda: a base já calava os leitores e perguntava o resto
    assert.equal(faixa('git status; git log --oneline | head', false), 'silencio');
    assert.equal(faixa('git log --oneline -n 3 | git remote', false), 'silencio');
  });

  // r1 (BLOCKER): o lexer corta o segmento em `&>`, `&>>`, `<&`, crase e `(`; o shell entrega o resto ao mesmo comando.
  // Toda forma liberada, com cada corte no meio, nos 2 papéis: o que o lexer não leu inteiro mantém a pergunta (orquestrador) ou o deny (subagent).
  const FORMAS_LIDAS = ['git remote', 'git remote -v', 'git remote --verbose', 'git remote get-url origin', 'git remote get-url --all origin', 'git remote get-url --push origin'];
  const CORTES = [
    '&>/dev/null add x y', '&>>/dev/null add x y', '&> /dev/null add x y', '<&0 add x y', '<&- set-url origin y', '<&3 remove origin', '`echo add x y`', '&>/dev/null', '<&0', '(echo add)',
  ];
  test('remote-escrita-segue: cada forma de leitura com cada corte do lexer no meio (&>, &>>, <&, crase, parêntese) pergunta', () => {
    for (const f of FORMAS_LIDAS) {
      for (const k of CORTES) for (const [sub, papel] of PAPEIS) assert.equal(faixa(`${f} ${k}`, sub), sub ? 'deny' : 'ask', `${f} ${k} (${papel})`);
    }
    // o corte no meio do comando, antes de outro segmento que é só leitura, também pergunta; o segmento seguinte inteiro segue passando
    for (const [sub, papel] of PAPEIS) {
      assert.equal(faixa('git remote -v &>/dev/null; echo ok', sub), sub ? 'deny' : 'ask', papel);
      assert.equal(faixa('echo ok; git remote -v', sub), 'silencio', papel);
    }
  });

  // r1: a mesma regra vale para o fetch simples do orquestrador (também deixa de perguntar). `worktree list` e `hash-object` ficam como na T24.
  test('forma-liberada-corte-no-meio: o fetch simples também pergunta com o corte', () => {
    for (const k of ['&>/dev/null main:x', '<&0 main:x', '`echo main:x`', '&>>/dev/null +main:refs/remotes/origin/main']) {
      assert.equal(faixa(`git fetch origin ${k}`, false), 'ask', `fetch ${k}`);
      assert.equal(faixa(`git fetch origin ${k}`, true), 'deny', `fetch ${k}`);
    }
    assert.equal(faixa('git fetch origin main', false), 'silencio');
    assert.equal(faixa('git fetch origin main 2>&1 | head', false), 'silencio');
  });

  test('remote-leitura-no-teto: comando acima de 64 KB com a escrita depois do corte pergunta, nos 2 papéis', () => {
    for (const c of [`git remote -v${' '.repeat(TETO_COMANDO + 8)} add x y`, `git remote -v &>/dev/null${' '.repeat(TETO_COMANDO + 8)} add x y`]) {
      for (const [sub, papel] of PAPEIS) assert.equal(faixa(c, sub), sub ? 'deny' : 'ask', papel);
    }
  });

  test('remote-escrita-segue: add, set-url, remove, rename, set-head, prune, show, update e formas fora da leitura', () => {
    const fora = [
      'git remote add x y', 'git remote set-url origin y', 'git remote remove origin', 'git remote rm origin', 'git remote rename origin o2',
      'git remote set-head origin main', 'git remote prune origin', 'git remote show origin', 'git remote update', 'git remote set-branches origin x',
      // leitura só nas formas exatas: resto desconhecido, nome que não é de remoto, flags somadas, subcomando de escrita junto de -v
      'git remote get-url', 'git remote get-url a b', 'git remote get-url ../x', 'git remote get-url https://h/r.git', 'git remote get-url --foo origin',
      'git remote get-url --all --push origin', 'git remote -v show', 'git remote -v origin', 'git remote -v -v', 'git remote --foo', 'git remote -v add x y',
      'git remote get-url origin; git remote add x y',
    ];
    for (const c of fora) for (const [sub, papel] of PAPEIS) assert.equal(faixa(c, sub), sub ? 'deny' : 'ask', `${c} (${papel})`);
  });

  test('fetch-por-caminho-pergunta: fetch de caminho, URL ou refspec segue perguntando', () => {
    for (const c of ['git fetch /tmp/x', 'git fetch ../x main', 'git fetch ssh://h/r.git', 'git fetch origin main:x', 'git fetch origin +main']) {
      assert.equal(faixa(c, false), 'ask', c);
      assert.equal(faixa(c, true), 'deny', c);
    }
    assert.equal(faixa('git -C ../x fetch origin', false), 'ask');
  });

  test('mensagem-cita-o-comando: a pergunta de .git/config e de refs/remotes diz o comando do CLI, em forma condicional; o veredito não muda', () => {
    const TEXTO = '(para preparar a ref de origem, use o comando do CLI: loop.mjs refs preparar)';
    const casos: Array<[string, string[]]> = [
      ['.git/config', ['git remote add x y', 'git remote set-url origin y', 'git remote remove origin', 'git remote set-head origin main', 'git config user.name x', 'git -c remote.origin.url=x status', 'git -c core.hooksPath=x status']],
      // REQ-GRD-1, emenda 10: fetch por caminho ou refspec e os outros comandos com esse alvo
      ['refs/remotes', ['git fetch /tmp/x main', 'git fetch ../x', 'git fetch origin main:x', 'git update-ref HEAD x', 'git pull origin main', 'git symbolic-ref HEAD refs/heads/x', 'git branch -d -r origin/x']],
    ];
    for (const [alvo, cmds] of casos) {
      for (const c of cmds) {
        for (const [sub, papel] of PAPEIS) {
          const d = decidir(bash(c, sub), null, CTX);
          assert.equal(d.classificacao.alvo, alvo, `${c} (${papel})`);
          assert.ok((d.motivo ?? '').includes(TEXTO), `${c} (${papel})`);
          assert.equal(d.faixa, sub ? 'deny' : 'ask', `${c} (${papel})`);
        }
      }
    }
    // o texto condicional não diz que o comando substitui a operação pedida
    assert.doesNotMatch(decidir(bash('git fetch /tmp/x main'), null, CTX).motivo ?? '', /no lugar|em vez de|substitui/);
    // as outras perguntas (segredo, outro alvo de integridade) não ganham o comando
    for (const c of ['cat .env', 'git log --output=x']) {
      for (const [sub, papel] of PAPEIS) {
        const d = decidir(bash(c, sub), null, CTX);
        assert.ok(d.classificacao.anel !== null, `${c} (${papel})`);
        assert.doesNotMatch(d.motivo ?? '', /refs preparar/, `${c} (${papel})`);
      }
    }
  });
});
