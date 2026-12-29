#!/usr/bin/env node
/**
 * Hook `UserPromptExpansion` dos comandos humanos do dono da GM-15 (REQ-ENT-1 c, REQ-ENT-2; regra transversal "comando humano"):
 *   /gabarito-mestre:reabrir-entrega <ID>        grava `entrega.reaberta {entrega, em}` (a ÚNICA gravação, `reabrirEntrega` abaixo)
 *   /gabarito-mestre:adiar [<entrega>] <task> <motivo>   `foraDono(..., 'adiada', ...)`  (loop.mjs, T6; GM-18: `<entrega>` opcional, 1º token que casa ENTREGA_RE)
 *   /gabarito-mestre:cortar [<entrega>] <task> <motivo>  `foraDono(..., 'cortada', ...)` (loop.mjs, T6; idem)
 *   /gabarito-mestre:reabrir [<entrega>] <task>          `reabrirDono(...)`              (loop.mjs, T6; devolve a task de `fora` a `pendente`; idem)
 *   /gabarito-mestre:encerrar <entrega> <PR> [<versão>|parcial]  (`parcial`, GM-23 T14: grava `pr.parcial {entrega, pr}` e não encerra) grava `entrega.encerrada {entrega, pr, via:"dono", mergeado_em, versao?}` (GM-18, `encerrarEntrega` abaixo; o `gh` confere o PR)
 *
 * GM-35 T18 (REQ-PNL-3, #164): `encerrar` também ACERTA entrega com `plano.json` e sem nenhum diário (grava o MESMO `entrega.encerrada`, o diário nasce com ele) e
 * encerra em LOTE (`<entrega>[,<entrega>…] <PR>`, 2 a 20 ids, tudo ou nada, `parcial` só com 1). Nos 2 casos a PR é provada (`provarPr`): MERGED na base da entrega, commit do
 * merge ancestral da base no git local, e ≥1 arquivo do plano (ou o plano.json) na PR. A entrega com diário, 1 por comando, segue pelo caminho de antes, sem essa prova.
 * GM-36 T9 (D-G28): com a base reescrita depois do release (o commit do merge saiu dela) a prova é pelo CONTEÚDO (`provarPeloConteudo`): o plano.json da entrega ou 1 arquivo dela que nenhum outro plano cita,
 * com o mesmo blob na linha principal da base depois do merge; commit ausente do clone pede `git fetch origin <sha>`. A resposta diz o arquivo que provou cada entrega (só texto: o evento não ganha campo).
 *
 * Mesmo padrão e contrato de falha de `liberar-teto.mjs`: o modelo não chega aqui (cada skill tem `disable-model-invocation: true`, e a chamada via `Skill`
 * não dispara este hook); nenhum argumento do `loop.mjs` grava estes eventos com origem `dono` (as funções vivem FORA de `ESPEC`); o evento é gravado
 * ANTES do texto da skill (`onFailure: block` em hooks.json) e recusa vira `block` com a causa, nada gravado. Adaptador fino: a regra das tasks é de
 * `foraDono`/`reabrirDono`; a da entrega é de `reabrirEntrega` (só entrega com `entrega.encerrada` vigente, e só vale com o `entregaPublicada` relido `false`) e de
 * `encerrarEntrega` (só entrega ainda não encerrada, com o PR mergeado segundo o `gh`, e só vale com o `entregaPublicada` relido `true`).
 *
 * Decisão, na ordem:
 *   stdin ausente, não JSON ou não objeto ... block
 *   `command_name` que não é de nenhum dos 5 ... sai 0 calado
 *   `agent_id` presente (subagent) ........... block
 *   sessão de vaga sem posse (a cópia) ...... block (GM-27 T3, REQ-SEG-1: `podeTrabalhar`; sem token nada muda)
 *   argumento fora da forma do comando ....... block (vazio, espaço a mais, caminho, metacaractere, texto grande demais)
 *   a função com ok:false .................... block com `erro` e `mensagem`
 *   a função com ok:true ..................... sai 0 com `systemMessage`; só com o evento gravado e relido
 * Falha do próprio hook também vira block. Sai sempre 0. O repositório vem do `cwd` do stdin, nunca de variável de ambiente.
 * Limite declarado (Q14): sob o mesmo usuário de SO, `node -e` com `diario.append` ou JSON falso neste script gravam um evento válido; o núcleo não distingue.
 */
import { spawnSync } from 'node:child_process';
import { accessSync, constants as fsConstants, lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { ehEntrypoint } from '../lib/cli.mjs';
import { checkoutParaLer, definirPrazoGit, dirDoPlano } from '../lib/base-entrega.mjs';
import * as diario from '../dist/diario.js';
import { entregaPublicada, SESSAO_QUALQUER } from '../dist/guarda.js';
import { normalizarCaminho } from '../dist/plano.js';
import { encerramentoDe } from '../dist/trilha.js';

const PREFIXO = 'gabarito-mestre:';
export const COMANDOS = ['reabrir-entrega', 'adiar', 'cortar', 'reabrir', 'encerrar'];
const ID_TASK_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
const ID_ENTREGA_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
/** Mesma forma de `ENTREGA_RE` e `SEMVER_RE` de `formas.ts` e de `loop.mjs` (lá não exportadas): o ID vira diretório, a versão vem sem o `v`. */
const ENTREGA_RE = /^[A-Z]+-\d+$/;
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
/** O que o hook aceita de `encerrar`: `<entrega>[,<entrega>…] <PR> [<versão>]`, 1 espaço entre eles, PR com `#` opcional, até 9 dígitos. A lista (GM-35 T18) é o 1º token, sem espaço. */
const ARGS_ENCERRAR_RE = /^(\S+) #?(\d{1,9})(?: (\S+))?$/;
/** GM-35 T18: o lote tem de 2 a 20 entregas distintas. */
const LOTE_MAX = 20;
/** sha1 ou sha256 de objeto git: o que vem do `gh` só vira argumento de git depois desta forma. */
const OID_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
/** O que o `gh pr view` precisa dar para a prova (GM-35 T18); o `gh` lista no máximo 100 `files`. */
const GH_PROVA_CAMPOS = 'number,state,mergedAt,baseRefName,mergeCommit,changedFiles,files,commits';
const GH_LISTA_MAX = 100;
const PROVA_SAIDA_MAX = 8 * 1024 * 1024;
/** GM-36 T9 (D-G28): a prova pelo conteúdo olha a base desde `mergedAt` menos esta folga (o relógio do merge e o do commit não são o mesmo). */
const FOLGA_DO_MERGE_MS = 5 * 60 * 1000;
/** Blob vazio (sha1 e sha256): arquivo vazio igual em qualquer lugar não prova nada. */
const BLOBS_VAZIOS = new Set(['e69de29bb2d1d6434b8b29ae775ad8c2e48c5391', '473a0f4c3be8a93681a267e3b1e9a7dcda1185436fe141f7749120a303721813']);
const PLANO_JSON_RE = /^\.harness\/entregas\/([^/]+)\/plano\.json$/;
/** GM-23 T14 (S11): o 3º argumento `parcial` (nunca é versão: `SEMVER_RE` exige X.Y.Z) reconhece o PR como parcial, sem encerrar. */
const PARCIAL = 'parcial';
const GH_TIMEOUT_MS = 5000; // F13 (medido 2026-11-21): `gh pr view` leva ~0,5 s; o hook tem 10 s
const GH_SAIDA_MAX = 65536;
/**
 * GM-35 T18: limites das chamadas externas da PROVA do acerto e do lote, em ms. O hook tem 10 s (hooks.json); a soma de TODAS as chamadas em série (1 gh + até 6 git: cat-file, 2 merge-base e até 2 diff; com o commit fora da base, no lugar dos diff: 1 rev-parse do clone raso, 1 diff --raw e 1 log; commit ausente: cat-file e 1 rev-parse)
 * fica sob `total_ms`, e cada chamada recebe `min(seu limite, o que resta do orçamento)`: gh ou git travado nunca passa de `total_ms`, com 3 s de folga para carregar o loop, ler os diários e gravar.
 */
export const LIMITES_DA_PROVA = Object.freeze({ gh_ms: 3000, git_ms: 1000, total_ms: 6000 });
const SESSAO_RE = /^[A-Za-z0-9._-]{1,128}$/;
const SESSAO_PADRAO = 'dono';
const ARGS_MAX = 2000;
const MOTIVO_MAX = 1000;

const bloquear = (nome, reason) => ({ decision: 'block', reason: `Comando ${nome} recusado: ${reason}` });

/** GM-27 T3 (REQ-SEG-1): sessão de vaga sem posse (a cópia) não grava. Sem token `true`, sem tocar o disco; com token, `vaga.js` que não carrega ou que lança nega. */
async function podeTrabalharNaVaga() {
  const t = process.env.GABARITO_VAGA_TOKEN;
  if (typeof t !== 'string' || t.trim() === '') return true;
  try { return (await import('../dist/vaga.js')).podeTrabalhar(process.env) === true; } catch { return false; }
}
const SEM_POSSE = 'sessão de vaga sem posse: só a dona da vaga grava; nada foi gravado';

/**
 * REQ-ENT-1 (c): a ÚNICA gravação de `entrega.reaberta`. Fora de `ESPEC` de propósito: nenhum argumento do CLI chega aqui, só o hook do comando que o dono
 * digita. Exige `entrega.encerrada` vigente (reabrir o que não está encerrado seria evento sem efeito que parece reabertura) e relê: o `entregaPublicada` da
 * entrega tem de voltar a `false`. Nunca lança: `{ok:true, entrega, em}` ou `{ok:false, erro, mensagem}`.
 */
export async function reabrirEntrega(cwd, id, sessao) {
  try {
    if (typeof id !== 'string' || !ID_ENTREGA_RE.test(id)) return { ok: false, erro: 'id_invalido', mensagem: `entrega ${JSON.stringify(id)} fora da forma ${ID_ENTREGA_RE}` };
    if (typeof sessao !== 'string' || !SESSAO_RE.test(sessao)) return { ok: false, erro: 'argumento_invalido', mensagem: `sessão fora da forma ${SESSAO_RE}` };
    const { contexto } = await import('./loop.mjs');
    const c = contexto(cwd, { entrega: id, sessao });
    const lido = diario.lerEstrito(c.dirEntrega);
    if (!lido.ok) return { ok: false, erro: 'diario_invalido', mensagem: `o diário da entrega ${id} não está legível (ausente ou corrompido); nada foi gravado` };
    // GM-33 T31 (#97): entrega dada como publicada sem `entrega.encerrada` (o PR da branch dela, mergeado) também se reabre; a releitura abaixo confere que deixou de estar publicada.
    if (!encerramentoDe(lido.eventos, id).encerrada && !entregaPublicada(c.raiz, id, SESSAO_QUALQUER)) {
      return { ok: false, erro: 'entrega_nao_encerrada', mensagem: `a entrega ${id} não está encerrada nem publicada (sem entrega.encerrada vigente nem PR da branch dela mergeado no diário): não há o que reabrir; nada foi gravado` };
    }
    const em = new Date().toISOString();
    let autor = 'desconhecido';
    try { autor = (await import('node:child_process')).execFileSync('git', ['config', 'user.email'], { cwd: c.raiz, encoding: 'utf8' }).trim() || autor; } catch { /* sem user.email */ }
    const r = diario.append(c.dirEntrega, sessao, { ts: em, autor, sessao, agente: 'orquestrador', tipo: 'entrega.reaberta', dados: { entrega: id, em } });
    if (!r.ok || r.gravado !== 'evento') return { ok: false, erro: 'gravacao_recusada', mensagem: `o diário recusou o evento (${r.ok ? r.gravado : r.erro}); nada foi gravado` };
    if (entregaPublicada(c.raiz, id, SESSAO_QUALQUER)) {
      return { ok: false, erro: 'reabertura_sem_efeito', mensagem: `o evento de ${id} foi gravado mas a entrega segue publicada no diário relido; confira o diário` };
    }
    return { ok: true, entrega: id, em };
  } catch (e) {
    return { ok: false, erro: e?.erro ?? 'excecao', mensagem: e instanceof Error ? e.message : String(e) };
  }
}

/** Executor padrão do `gh` (só leitura): o `gh` do `PATH`, no repositório; os testes do hook põem um `gh` falso no `PATH` do subprocesso. */
function ghPadrao(numero, cwd, timeoutMs) {
  return spawnSync('gh', ['pr', 'view', String(numero), '--json', 'number,state,mergedAt'], { cwd, encoding: 'utf8', timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: GH_SAIDA_MAX });
}

/** Confere o PR pelo `gh`: `{ok:true, mergeado_em}` ou `{ok:false, erro, mensagem}` (`pr_nao_conferido` | `pr_nao_mergeado`). Falha de qualquer tipo nunca vira "mergeado". */
function conferirPr(numero, cwd, opcoes) {
  const naoConferido = (m) => ({ ok: false, erro: 'pr_nao_conferido', mensagem: `${m}; nada foi gravado` });
  const timeoutMs = opcoes.timeoutMs ?? GH_TIMEOUT_MS;
  let r;
  try { r = (opcoes.gh ?? ghPadrao)(numero, cwd, timeoutMs); } catch (e) { return naoConferido(`o gh falhou (${e instanceof Error ? e.message : String(e)})`); }
  if (r?.error?.code === 'ENOENT') return naoConferido('gh não encontrado no PATH (não consigo conferir o PR)');
  if (r?.error?.code === 'ETIMEDOUT' || r?.signal === 'SIGKILL' || r?.signal === 'SIGTERM') return naoConferido(`o gh expirou em ${timeoutMs / 1000} s`);
  if (r?.error) return naoConferido(`o gh não rodou (${r.error.code ?? r.error.message})`);
  if (r?.status !== 0) return naoConferido(`o gh saiu com rc ${r?.status}: ${String(r?.stderr ?? '').trim().slice(0, 200) || 'sem mensagem'}`);
  let j;
  try { j = JSON.parse(String(r.stdout)); } catch { return naoConferido('a saída do gh não é JSON'); }
  const mergedAt = j?.mergedAt;
  const forma = j !== null && typeof j === 'object' && !Array.isArray(j) && j.number === numero && typeof j.state === 'string' && (mergedAt === null || typeof mergedAt === 'string');
  if (!forma) return naoConferido('a saída do gh está fora da forma {number, state, mergedAt} do PR pedido');
  if (j.state !== 'MERGED' || mergedAt === null) return { ok: false, erro: 'pr_nao_mergeado', mensagem: `o PR #${numero} não está mergeado (state ${j.state}, mergedAt ${mergedAt === null ? 'ausente' : mergedAt}); nada foi gravado` };
  if (Number.isNaN(Date.parse(mergedAt))) return naoConferido(`mergedAt ${JSON.stringify(mergedAt)} não é uma data`);
  return { ok: true, mergeado_em: mergedAt };
}

// ───────────── GM-35 T18 (REQ-PNL-3, #164): a PROVA do acerto sem diário e do lote ─────────────

const naoConferido = (m) => ({ ok: false, erro: 'pr_nao_conferido', mensagem: `${m}; nada foi gravado` });
const lista = (ids) => ids.join(', ');

/** `gh pr view` com os campos da prova (1 chamada por PR, nunca por entrega). Padrão: o `gh` do `PATH`, só leitura; os testes põem um `gh` falso no `PATH` do subprocesso. */
function ghProvaPadrao(numero, cwd, timeoutMs) {
  return spawnSync('gh', ['pr', 'view', String(numero), '--json', GH_PROVA_CAMPOS], { cwd, encoding: 'utf8', timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: PROVA_SAIDA_MAX });
}
function gitPadrao(args, cwd, timeoutMs) {
  return spawnSync('git', args, { cwd, encoding: 'utf8', timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: PROVA_SAIDA_MAX });
}

/** O processo externo que não terminou (não achado, estourou, morto por sinal, erro de spawn) vira `pr_nao_conferido`; o rc ≠ 0 de quem terminou é do chamador. */
function falhaDoProcesso(r, nome, timeoutMs) {
  if (r?.error?.code === 'ENOENT') return naoConferido(`${nome} não encontrado no PATH (não consigo conferir o PR)`);
  if (r?.error?.code === 'ETIMEDOUT' || r?.signal === 'SIGKILL' || r?.signal === 'SIGTERM') return naoConferido(`o ${nome} expirou em ${timeoutMs / 1000} s`);
  if (r?.error) return naoConferido(`o ${nome} não rodou (${r.error.code ?? r.error.message})`);
  if (r === null || typeof r !== 'object' || typeof r.status !== 'number') return naoConferido(`o ${nome} terminou sem código de saída`);
  return null;
}

/**
 * Orçamento TOTAL das chamadas externas da prova: o `gh` e todo `git` em série cabem em `total_ms`. Cada chamada recebe `min(seu limite, o que resta)`;
 * sem nada a restar, a prova recusa em vez de esperar mais. O hook vencido não bloqueia: sem este corte, `gh` ou `git` travado deixaria o dono sem resposta.
 */
function orcamentoDaProva(opcoes) {
  const agora = opcoes.agora ?? Date.now; // relógio injetável: o teste mede o prazo recebido por contagem, sem dormir perto dele
  const fim = agora() + (opcoes.orcamentoMs ?? LIMITES_DA_PROVA.total_ms);
  const fatia = (limite) => Math.min(limite, fim - agora());
  const esgotado = () => naoConferido('o orçamento de tempo da prova (gh e git) acabou antes de conferir tudo');
  return {
    gh(numero, cwd) {
      const t = fatia(opcoes.ghMs ?? LIMITES_DA_PROVA.gh_ms);
      if (t <= 0) return esgotado();
      let r;
      try { r = (opcoes.ghProva ?? ghProvaPadrao)(numero, cwd, t); } catch (e) { return naoConferido(`o gh falhou (${e instanceof Error ? e.message : String(e)})`); }
      return falhaDoProcesso(r, 'gh', t) ?? { ok: true, r };
    },
    git(args, cwd) {
      const t = fatia(opcoes.gitMs ?? LIMITES_DA_PROVA.git_ms);
      if (t <= 0) return esgotado();
      let r;
      try { r = (opcoes.git ?? gitPadrao)(args, cwd, t); } catch (e) { return naoConferido(`o git falhou (${e instanceof Error ? e.message : String(e)})`); }
      return falhaDoProcesso(r, 'git', t) ?? { ok: true, r };
    },
  };
}

/** O plano da entrega como a prova o lê: `ausente`, `ilegivel` (com o motivo) ou `ok` com os caminhos de `arquivos` das tasks, normalizados como `validarPlano` (o título longo não impede acertar). */
function lerPlanoDaProva(dirEntrega) {
  const arq = `${dirEntrega}/plano.json`;
  // GM-36 T9 r2: só "não existe" (ENOENT, ENOTDIR) é plano ausente; o que existe e não se lê (sem permissão, é pasta) é ilegível: na dúvida o arquivo não prova
  let texto;
  try { texto = readFileSync(arq, 'utf8'); } catch (e) {
    if (e?.code === 'ENOENT' || e?.code === 'ENOTDIR') {
      // link simbólico quebrado: o plano existe como link e não se lê; só o que não existe de fato é ausente
      try { lstatSync(arq); return { estado: 'ilegivel', motivo: 'o plano.json é um link simbólico que não se lê' }; } catch { return { estado: 'ausente' }; }
    }
    return { estado: 'ilegivel', motivo: `não leu o plano.json (${e?.code ?? 'erro'})` };
  }
  try {
    const p = JSON.parse(texto);
    if (p === null || typeof p !== 'object' || Array.isArray(p) || !Array.isArray(p.tasks)) return { estado: 'ilegivel', motivo: '`tasks` não é uma lista' };
    // GM-36 T9: plano copiado para a pasta de outra entrega não vale como plano de nenhuma das duas
    if (p.entrega !== basename(dirEntrega)) return { estado: 'ilegivel', motivo: `\`entrega\` do plano.json (${JSON.stringify(p.entrega) ?? 'ausente'}) é diferente da pasta (${basename(dirEntrega)})`.slice(0, 160) };
    const arquivos = new Set();
    for (const t of p.tasks) {
      if (t === null || typeof t !== 'object' || !Array.isArray(t.arquivos) || !t.arquivos.every((a) => typeof a === 'string')) return { estado: 'ilegivel', motivo: 'task sem `arquivos` em lista de caminhos' };
      for (const a of t.arquivos) {
        const n = normalizarCaminho(a);
        if (n === null) return { estado: 'ilegivel', motivo: `caminho inválido em \`arquivos\`: ${a.slice(0, 80)}` };
        arquivos.add(n);
      }
    }
    return { estado: 'ok', arquivos };
  } catch (e) {
    return { estado: 'ilegivel', motivo: String(e instanceof Error ? e.message : e).split('\n')[0].slice(0, 120) };
  }
}

/** Os arquivos da PR com 100 ou mais: o `git diff` do commit do merge, contra o pai (squash e merge commit) ou contra o início dos `commits` reaplicados (rebase). Só vale o intervalo cujo total bate com o `changedFiles` do gh. */
function arquivosPeloGit(orc, raiz, oid, commits, changedFiles) {
  const inicios = [`${oid}^`, ...(commits > 1 ? [`${oid}~${commits}`] : [])];
  for (const inicio of inicios) {
    const d = orc.git(['diff', '--name-only', '-z', '-M', inicio, oid], raiz);
    if (!d.ok) return d;
    if (d.r.status !== 0) continue;
    const nomes = String(d.r.stdout).split('\0').filter((n) => n !== '');
    if (nomes.length === changedFiles) return { ok: true, arquivos: nomes };
  }
  return naoConferido(`a PR tem ${changedFiles} arquivos (o gh lista só ${GH_LISTA_MAX}) e o git diff do commit do merge não os reproduz; rode git fetch e repita`);
}

/** O caminho `f` está no plano? Casa o caminho exato e, para pasta declarada (`x/` vira `x` ao normalizar), o que está dentro dela; `xy/a.ts` não casa com `x/`. */
function casaComOPlano(plano, f) {
  return [...plano].some((p) => f === p || f.startsWith(`${p}/`));
}

/**
 * A saída de `git diff --raw -z --no-abbrev --no-renames` ou de `git log … --raw -z`: caminho ⇒ blobs que ele ganhou. Apagado (oid nulo) e vazio não entram: nenhum dos dois prova nada.
 * Sem detecção de renomeação (`--no-renames`) cada entrada tem 1 só caminho; o caminho é sempre o novo.
 */
function blobsDoRaw(texto) {
  const porCaminho = new Map();
  const partes = texto.split('\0');
  for (let i = 0; i < partes.length; i++) {
    const c = /^\s*:\d+ \d+ [0-9a-f]+ ([0-9a-f]+) [A-Z]$/.exec(partes[i]);
    if (c === null) continue;
    const nome = partes[++i];
    if (nome === undefined || nome === '' || /^0+$/.test(c[1]) || BLOBS_VAZIOS.has(c[1])) continue;
    if (!porCaminho.has(nome)) porCaminho.set(nome, new Set());
    porCaminho.get(nome).add(c[1]);
  }
  return porCaminho;
}

/** O clone é raso? `git rev-parse --is-shallow-repository` (no orçamento). Num clone raso o histórico cortado não deixa saber se o commit do merge chegou à base nem o que entrou nela depois: a prova recusa antes de olhar o conteúdo. `{ok:true, raso}` ou o erro de `pr_nao_conferido`. */
function cloneRaso(orc, raiz) {
  const s = orc.git(['rev-parse', '--is-shallow-repository'], raiz);
  if (!s.ok) return s;
  if (s.r.status !== 0) return naoConferido(`o git rev-parse --is-shallow-repository saiu com rc ${s.r.status}: ${String(s.r.stderr ?? '').trim().slice(0, 200) || 'sem mensagem'}`);
  const saida = String(s.r.stdout).trim();
  // só `true` e `false` são resposta; vazio ou outra coisa é não saber (ausente não é "não raso")
  if (saida !== 'true' && saida !== 'false') return naoConferido(`o git rev-parse --is-shallow-repository não disse true nem false (saída ${JSON.stringify(saida.slice(0, 40))})`);
  return { ok: true, raso: saida === 'true' };
}

/**
 * GM-36 T9 (D-G28): a base foi reescrita depois do release e o commit do merge não é ancestral dela. A prova passa a ser o CONTEÚDO: os arquivos que a PR deixou (`git diff --raw` do commit do merge
 * contra o 1º pai) com o MESMO blob, no mesmo caminho, na linha principal da base (1º pai, `git log --first-parent --diff-merges=first-parent`) desde o merge menos 5 min. Com `-m` um hotfix que já
 * estava na base provaria uma PR perdida. A base lida é UMA (`refs` chega com 1 ref: a origin se existe, a local só sem origin). Limites: PR por rebase só mostra o último commit; commit refeito por rebase ganha data nova
 * e passa pelo `--since`; a prova olha se o conteúdo ENTROU na base depois do merge, não se ainda está (release revertida depois segue provando; e arquivo de PR perdida que volta ao mesmo blob por revert de outra mudança também).
 * `{ok:true, provados:[caminhos], daPr:[caminhos]}` ou o erro de `pr_nao_conferido`.
 */
function provarPeloConteudo(orc, raiz, oid, mergedAt, refs) {
  const d = orc.git(['diff', '--raw', '-z', '--no-abbrev', '--no-renames', `${oid}^`, oid], raiz);
  if (!d.ok) return d;
  if (d.r.status !== 0) return naoConferido(`o git diff do commit do merge ${oid.slice(0, 12)} saiu com rc ${d.r.status}: ${String(d.r.stderr ?? '').trim().slice(0, 200) || 'sem mensagem'}`);
  const daPr = blobsDoRaw(String(d.r.stdout));
  const desde = new Date(Date.parse(mergedAt) - FOLGA_DO_MERGE_MS).toISOString();
  const naBase = new Map();
  for (const ref of refs) {
    const l = orc.git(['log', '--first-parent', '--diff-merges=first-parent', '--raw', '-z', '--no-abbrev', '--no-renames', '--format=', `--since=${desde}`, ref], raiz);
    if (!l.ok) return l;
    if (l.r.status !== 0) return naoConferido(`o git log da base ${ref} saiu com rc ${l.r.status}: ${String(l.r.stderr ?? '').trim().slice(0, 200) || 'sem mensagem'}`);
    for (const [nome, blobs] of blobsDoRaw(String(l.r.stdout))) {
      if (!naBase.has(nome)) naBase.set(nome, new Set());
      for (const b of blobs) naBase.get(nome).add(b);
    }
  }
  const provados = [...daPr].filter(([nome, blobs]) => [...blobs].some((b) => naBase.get(nome)?.has(b))).map(([nome]) => nome);
  return { ok: true, provados, daPr: [...daPr.keys()] };
}

/**
 * A prova da PR, 1 vez por comando: o gh diz MERGED na base da entrega; o commit do merge está no git local e é ancestral da base (origin/<base> ou <base>);
 * e a lista de arquivos da PR (gh; com 100 ou mais, junto com o git diff). Falha de gh ou de git é `pr_nao_conferido`, nunca prova.
 * Com o commit fora da base (base reescrita, D-G28) a prova é pelo conteúdo (`provarPeloConteudo`): `modo: 'conteudo'`, e `arquivos` traz só os provados.
 * `{ok:true, mergeado_em, modo, arquivos:[caminhos], daPr:[caminhos]}` ou `{ok:false, erro, mensagem}`.
 * `contexto.comDiario` (ids que o lote tem com diário) e `contexto.versao` só entram no texto da recusa do commit ausente.
 */
async function provarPr(raiz, pr, opcoes, contexto = { comDiario: [] }) {
  const orc = orcamentoDaProva(opcoes);
  const { lerBaseDaEntrega } = await import('../lib/config.mjs');
  const { lerConfigEntrega, resolverBaseEntrega } = await import('../dist/entrega.js');
  const base = lerBaseDaEntrega(raiz, { lerConfigEntrega, resolverBaseEntrega }).resolvida.base;
  const lido = orc.gh(pr, raiz);
  if (!lido.ok) return lido;
  if (lido.r.status !== 0) return naoConferido(`o gh saiu com rc ${lido.r.status}: ${String(lido.r.stderr ?? '').trim().slice(0, 200) || 'sem mensagem'}`);
  let j;
  try { j = JSON.parse(String(lido.r.stdout)); } catch { return naoConferido('a saída do gh não é JSON'); }
  const objeto = j !== null && typeof j === 'object' && !Array.isArray(j);
  if (!objeto || j.number !== pr || typeof j.state !== 'string' || !(j.mergedAt === null || typeof j.mergedAt === 'string')) return naoConferido('a saída do gh está fora da forma do PR pedido');
  if (j.state !== 'MERGED' || j.mergedAt === null) return { ok: false, erro: 'pr_nao_mergeado', mensagem: `o PR #${pr} não está mergeado (state ${j.state}, mergedAt ${j.mergedAt === null ? 'ausente' : j.mergedAt}); nada foi gravado` };
  if (Number.isNaN(Date.parse(j.mergedAt))) return naoConferido(`mergedAt ${JSON.stringify(j.mergedAt)} não é uma data`);
  if (j.baseRefName !== base) return { ok: false, erro: 'pr_base_diferente', mensagem: `o PR #${pr} foi mesclado em ${JSON.stringify(j.baseRefName)}, e a base da entrega é ${JSON.stringify(base)}; nada foi gravado` };
  const oid = j.mergeCommit?.oid;
  const arquivosDoGh = Array.isArray(j.files) && j.files.every((f) => f !== null && typeof f === 'object' && typeof f.path === 'string') ? j.files.map((f) => f.path) : null;
  if (typeof oid !== 'string' || !OID_RE.test(oid) || arquivosDoGh === null || !Number.isInteger(j.changedFiles) || j.changedFiles < 0 || !Array.isArray(j.commits)) {
    return naoConferido(`a saída do gh não traz o commit do merge e a lista de arquivos do PR #${pr}`);
  }
  const existe = orc.git(['cat-file', '-e', `${oid}^{commit}`], raiz);
  if (!existe.ok) return existe;
  if (existe.r.status !== 0) {
    // GM-36 T9: o commit que saiu da base ainda vem do remoto por sha; o hook não roda o fetch (rede, orçamento). A entrega com diário também se encerra pelo caminho de 1 entrega, que não pede o commit.
    const sozinha = contexto.comDiario.map((id) => `/${PREFIXO}encerrar ${id} ${pr}${contexto.versao === undefined ? '' : ` ${contexto.versao}`}`);
    const aviso = sozinha.length === 0 ? '' : `; a entrega com diário também se encerra sozinha, sem esta prova: ${sozinha.join(' ; ')}`;
    // clone raso: o fetch do sha traz o commit e deixa o clone raso, e a prova seguinte não vale; o comando que completa o histórico vem primeiro
    const raso = cloneRaso(orc, raiz);
    if (!raso.ok) return raso;
    if (raso.raso) return naoConferido(`o commit do merge ${oid.slice(0, 12)} do PR #${pr} não está no git local e o clone é raso: rode \`git fetch --unshallow\` e repita o comando${aviso}`);
    return naoConferido(`o commit do merge ${oid.slice(0, 12)} do PR #${pr} não está no git local: rode \`git fetch origin ${oid}\` e repita o comando${aviso}`);
  }
  let dentro = false;
  const foras = [];
  for (const ref of [`refs/remotes/origin/${base}`, `refs/heads/${base}`]) {
    const a = orc.git(['merge-base', '--is-ancestor', oid, ref], raiz);
    if (!a.ok) return a;
    if (a.r.status === 0) { dentro = true; break; }
    if (a.r.status === 1) foras.push(ref);
  }
  if (!dentro) {
    if (foras.length === 0) return naoConferido(`a base ${JSON.stringify(base)} não existe no git local (nem origin/${base}): rode git fetch e repita`);
    // GM-36 T9 r3: clone raso ⇒ recusa ANTES do conteúdo. No clone raso o commit do corte sai no `git log` como raiz, com todos os arquivos da árvore e a data dele, e o `git fetch origin <sha>` traz o pai do merge:
    // o diff sairia com rc 0 e provaria com conteúdo que já estava na base antes do merge. O comando que completa o histórico vai na recusa; depois dele o resultado é o do clone completo.
    const raso = cloneRaso(orc, raiz);
    if (!raso.ok) return raso;
    if (raso.raso) return naoConferido(`o commit do merge ${oid.slice(0, 12)} do PR #${pr} não é ancestral da base ${JSON.stringify(base)} no git local, e o clone é raso (o histórico cortado não deixa dizer se ele chegou à base): rode \`git fetch --unshallow\` e repita o comando`);
    // GM-36 T9 r2: o conteúdo é lido numa base só, a 1ª da lista: `origin/<base>` quando ela existe, a local só quando a origin não existe. Um commit local não publicado nunca prova a PR perdida da origin.
    const c = provarPeloConteudo(orc, raiz, oid, j.mergedAt, foras.slice(0, 1));
    if (!c.ok) return c;
    if (c.provados.length === 0) {
      return { ok: false, erro: 'pr_fora_da_base', mensagem: `o commit do merge ${oid.slice(0, 12)} do PR #${pr} não é ancestral da base ${JSON.stringify(base)} no git local e nenhum arquivo da PR entrou nela, depois do merge, com o mesmo conteúdo (rode git fetch e repita, ou confira a base); nada foi gravado` };
    }
    return { ok: true, mergeado_em: j.mergedAt, modo: 'conteudo', arquivos: c.provados, daPr: c.daPr };
  }
  const arquivos = new Set(arquivosDoGh);
  if (j.changedFiles >= GH_LISTA_MAX || arquivosDoGh.length < j.changedFiles) {
    const g = arquivosPeloGit(orc, raiz, oid, j.commits.length, j.changedFiles);
    if (!g.ok) return g;
    for (const n of g.arquivos) arquivos.add(n);
  }
  return { ok: true, mergeado_em: j.mergedAt, modo: 'caminho', arquivos: [...arquivos], daPr: [...arquivos] };
}

// ───────────── GM-37 T9 (REQ-PAR-1): o plano da entrega vive no checkout dela; o diário, sempre na raiz principal ─────────────

/**
 * O comando tem 1 PRAZO ABSOLUTO (`PRAZO_COMANDO_MS`, contado da entrada de `encerrarEntrega`): a procura do checkout da entrega, a prova da PR e o autor tiram dele o que resta; o hook tem 10 s (hooks.json),
 * e os 1,5 s que sobram cobrem carregar o node e gravar. A procura (git) para antes de `fim - RESERVA_DA_PROVA_MS` (o que a prova, o autor e a gravação precisam) e o prazo de cada git dela é
 * `min(1 s, o que resta / GITS_POR_PROCURA)`: 1 procura faz no máximo 4 git sob prazo (worktree list, 2 log e 1 status), então nunca passa do que resta. Prazo esgotado recusa `pr_nao_conferido` com a causa, sem gravar.
 * Sem plano.json na raiz a procura roda 1 vez por entrega (o plano achado fica guardado); com plano.json na raiz (2.9.0) ela NÃO roda: nenhum git a mais do que a 2.9.0 faz.
 * Limite: as 2 leituras do config de origin/HEAD (`for-each-ref`, `show`) dentro de `checkoutParaLer` não têm prazo (lib/config.mjs não o recebe); git travado ali morre no limite do hook, nada gravado.
 */
const PRAZO_GIT_PLANO_MS = 1000;
export const PRAZO_COMANDO_MS = 8500;
export const RESERVA_DA_PROVA_MS = 3500;
export const RESERVA_DE_GRAVAR_MS = 1500;
const GITS_POR_PROCURA = 4;
/** Ausente é só ENOENT ou ENOTDIR; qualquer outro erro (EACCES, link) significa que o caminho existe e está ilegível, e nunca libera. */
const existe = (p) => { try { lstatSync(p); return true; } catch (e) { return !(e?.code === 'ENOENT' || e?.code === 'ENOTDIR'); } };
const ehPasta = (p) => { try { return statSync(p).isDirectory(); } catch { return false; } };

/** Estouro do prazo da procura dos planos: sobe até a prova, que recusa com `pr_nao_conferido`. */
class SemOrcamento extends Error {}

/** O prazo absoluto do comando e o que a procura guardou: `fim` (ms), a reserva que ela deixa, o plano e a pasta já achados por entrega e se algum git da procura rodou. */
const novaBusca = (opcoes) => ({ agora: opcoes.agora ?? Date.now, fim: (opcoes.agora ?? Date.now)() + (opcoes.prazoMs ?? PRAZO_COMANDO_MS), reservaMs: opcoes.reservaProvaMs ?? RESERVA_DA_PROVA_MS, planos: new Map(), pastas: new Map(), buscou: false });

/**
 * Roda a procura `fn` (git) com prazo por chamada `min(1 s, resta / 4)`; sem nada a restar antes da reserva, lança `SemOrcamento`. O git que falhou ou estourou o prazo na procura
 * (`motivo` 'sem_git') vale para o comando todo: a causa é guardada e as outras entregas não o perguntam de novo; a procura lança `SemOrcamento` com ela, e a prova recusa `pr_nao_conferido`.
 */
function buscando(busca, fn) {
  if (busca.semGit !== undefined) throw new SemOrcamento(busca.semGit);
  const resta = busca.fim - busca.agora() - busca.reservaMs;
  if (resta <= 0) throw new SemOrcamento('o prazo do comando acabou na procura do plano (git) do checkout da entrega');
  busca.buscou = true;
  definirPrazoGit(Math.max(1, Math.min(PRAZO_GIT_PLANO_MS, Math.floor(resta / GITS_POR_PROCURA))));
  const r = fn();
  if (r.motivo === 'sem_git') { busca.semGit = `o git não achou o checkout da entrega (${r.aviso ?? 'sem aviso'})`; throw new SemOrcamento(busca.semGit); }
  return r;
}

/**
 * A raiz principal tem 1 só worktree? Lido por arquivo, sem git: `<raiz>/.git/worktrees` não existe (ENOENT) ou está vazia. Qualquer outra coisa (`.git` que é arquivo, ENOTDIR;
 * pasta que não se lê) ⇒ false, e quem chama pergunta ao git. Sem secundário não há outro checkout que possa carregar a entrega: nenhum git, nenhuma leitura de config.
 * (O hook só chega aqui com a raiz que o `contexto` achou pelo git: `.git` sempre existe.)
 */
function semSecundarios(raiz) {
  try { return readdirSync(join(raiz, '.git', 'worktrees')).length === 0; } catch (e) { return e?.code === 'ENOENT'; }
}

/**
 * Os checkouts secundários da raiz lidos por ARQUIVO (`<raiz>/.git/worktrees/<nome>/gitdir`, que guarda `<checkout>/.git`; caminho relativo vale a partir da pasta do registro), sem `worktree list`.
 * `{ caminhos, ilegiveis }`: o registro que não se lê (a pasta ou o `gitdir`) fica em `ilegiveis`, e quem chama trata como "não sei o que há lá".
 */
function secundariosPorArquivo(raiz) {
  const reg = join(raiz, '.git', 'worktrees');
  let nomes;
  try { nomes = readdirSync(reg); } catch (e) { return { caminhos: [], ilegiveis: e?.code === 'ENOENT' ? [] : ['.git/worktrees'] }; }
  const caminhos = [];
  const ilegiveis = [];
  for (const n of nomes) {
    try { caminhos.push(dirname(resolve(join(reg, n), readFileSync(join(reg, n, 'gitdir'), 'utf8').trim()))); } catch { ilegiveis.push(`.git/worktrees/${n}`); }
  }
  return { caminhos, ilegiveis };
}

/**
 * O plano da entrega como a prova o lê. Com `plano.json` na raiz (legível ou não) vale o da raiz, sem git, como na 2.9.0: o que existe e não se lê fica `ilegivel` e NUNCA cede ao secundário (GM-36 T9 r2).
 * Só sem `plano.json` na raiz, e com secundário, a procura (`dirDoPlano`, git) acha o checkout da entrega: 1 vez por entrega e comando (`busca.planos`). Sem prazo (`novaBusca`), lança `SemOrcamento`.
 * `{ estado, arquivos?, motivo?, dir, aviso }`.
 */
function planoDaEntrega(raiz, id, busca) {
  const guardado = busca.planos.get(id);
  if (guardado !== undefined) return guardado;
  const dirRaiz = diario.dirEntrega(raiz, id);
  let r;
  if (existe(`${dirRaiz}/plano.json`) || semSecundarios(raiz)) r = { ...lerPlanoDaProva(dirRaiz), dir: dirRaiz, aviso: null };
  else {
    const d = buscando(busca, () => dirDoPlano(raiz, id));
    r = { ...lerPlanoDaProva(d.dir), dir: d.dir, aviso: d.aviso };
  }
  busca.planos.set(id, r);
  return r;
}

/**
 * A pasta da entrega existe? Na raiz principal, como hoje (existe e é pasta; link quebrado e arquivo NÃO: `entrega_inexistente`). Só se o caminho da raiz não existe de fato,
 * vale a pasta que o checkout da entrega tem (o plano nasceu lá). `busca` como em `planoDaEntrega`. `{ ok, aviso }`: o aviso é o do git, quando ele falhou e a pasta não foi achada.
 */
function pastaDaEntrega(raiz, id, busca) {
  const guardada = busca.pastas.get(id);
  if (guardada !== undefined) return guardada;
  const dir = diario.dirEntrega(raiz, id);
  let r;
  if (existe(dir)) r = { ok: ehPasta(dir), aviso: null };
  else if (semSecundarios(raiz)) r = { ok: false, aviso: null };
  else {
    const l = buscando(busca, () => checkoutParaLer(raiz, id));
    const ok = l.motivo === 'secundario' && ehPasta(join(l.caminho, '.harness', 'entregas', id));
    r = { ok, aviso: ok ? null : l.aviso };
  }
  busca.pastas.set(id, r);
  return r;
}

/** O diário da raiz principal; pasta que ainda não nasceu é diário sem eventos (a pasta nasce no `append`, depois de tudo passar). */
const lerDiarioDaEntrega = (dir) => (existe(dir) ? diario.lerEstrito(dir) : { ok: true, eventos: [] });

/** A pasta (ou, se ela não existe, o ancestral mais próximo que existe) aceita gravação? Recusa não cria pasta. */
function aceitaGravar(dir) {
  let p = dir;
  while (!existe(p) && dirname(p) !== p) p = dirname(p);
  try { accessSync(p, fsConstants.W_OK); return true; } catch { return false; }
}

/** Os planos de TODAS as outras pastas de `.harness/entregas` (checkout da raiz): os legíveis, com os arquivos que declaram, e os ids dos ilegíveis. Pasta sem `plano.json` não conta. */
function lerTodosOsPlanos(raiz, busca) {
  const dir = `${raiz}/.harness/entregas`;
  const legiveis = [];
  const ilegiveis = [];
  let entradas = [];
  try { entradas = readdirSync(dir, { withFileTypes: true }); } catch (e) {
    // pasta que não existe: não há outro plano; pasta que não se lista: não sei se há, e na dúvida só o plano.json prova
    if (e?.code !== 'ENOENT' && e?.code !== 'ENOTDIR') ilegiveis.push('.harness/entregas');
  }
  // link simbólico: não sei de quem é o plano para onde ele aponta; na dúvida só o plano.json prova. Link para arquivo, como arquivo solto, não é entrega
  const nomes = [];
  for (const d of entradas) {
    if (d.isDirectory()) { nomes.push(d.name); continue; }
    if (!d.isSymbolicLink()) continue;
    let alvo = null;
    try { alvo = statSync(`${dir}/${d.name}`); } catch { /* link quebrado: ilegível */ }
    if (alvo === null || alvo.isDirectory()) ilegiveis.push(d.name);
  }
  // GM-37 T9: a entrega que só existe num checkout secundário também tem plano que pode citar o arquivo; os NOMES vêm das pastas dos secundários, lidas por ARQUIVO (registro do git, sem `worktree list`);
  // o PLANO de cada uma é o da raiz quando ela o tem, e só as que não têm plano na raiz vão à procura (`dirDoPlano`, nunca a cópia velha de outra branch)
  const sec = secundariosPorArquivo(raiz);
  // registro que não se lê: não sei que entregas há lá, e na dúvida só o plano.json prova
  ilegiveis.push(...sec.ilegiveis);
  for (const caminho of sec.caminhos) {
    let dentro = [];
    try { dentro = readdirSync(join(caminho, '.harness', 'entregas'), { withFileTypes: true }); } catch (e) {
      // checkout sem a pasta: nada a somar; checkout cuja pasta não se lista: não sei se há entrega lá, e na dúvida só o plano.json prova
      if (e?.code !== 'ENOENT' && e?.code !== 'ENOTDIR') ilegiveis.push(`${caminho}/.harness/entregas`);
      continue;
    }
    for (const d of dentro) if (d.isDirectory() && !nomes.includes(d.name)) nomes.push(d.name);
  }
  nomes.sort();
  for (const id of nomes) {
    const p = planoDaEntrega(raiz, id, busca);
    if (p.estado === 'ok') legiveis.push({ id, plano: p.arquivos });
    else if (p.estado === 'ilegivel') ilegiveis.push(id);
  }
  return { legiveis, ilegiveis };
}

/**
 * GM-35 T18 (REQ-PNL-3): o acerto de 1 entrega sem diário e o lote de 2 a 20. Tudo ou nada na conferência (nada é gravado antes de TODAS passarem); a prova da PR é 1 só.
 * Ordem: cada entrega (pasta, diário, já encerrada, plano) ⇒ gh e git ⇒ arquivos da PR contra o plano de cada uma ⇒ pastas graváveis ⇒ simulação ⇒ gravação ⇒ releitura.
 * Entrega já encerrada pelo MESMO PR é pulada no lote; por outro PR recusa tudo. Gravação que falha no meio devolve `gravacao_parcial` com o que gravou e o que não.
 * O evento é o MESMO de hoje (`entrega.encerrada`, via dono): nenhum campo nem tipo novo.
 */
async function encerrarComProva({ cwd, ids, pr, versao, sessao, opcoes, lote, busca }) {
  // GM-37 T9: a procura do plano (git do checkout da entrega, só sem plano.json na raiz) e a prova tiram do MESMO prazo absoluto do comando (`busca.fim`); prazo esgotado recusa em vez de esperar
  const avisosDoPlano = [];
  try {
    return comAvisoDoPlano(await provarEEncerrar({ cwd, ids, pr, versao, sessao, opcoes, lote, busca, avisosDoPlano }), avisosDoPlano);
  } catch (e) {
    if (e instanceof SemOrcamento) return naoConferido(e.message);
    throw e;
  } finally {
    definirPrazoGit();
  }
}

/** O aviso do checkout nunca se perde: na recusa ele vai no fim da mensagem (no sucesso já está em `aviso_plano`). */
function comAvisoDoPlano(r, avisos) {
  if (r.ok === true || avisos.length === 0) return r;
  return { ...r, mensagem: `${r.mensagem} (aviso do plano: ${[...new Set(avisos)].join(' | ')})` };
}

async function provarEEncerrar({ cwd, ids, pr, versao, sessao, opcoes, lote, busca, avisosDoPlano }) {
  const { contexto } = await import('./loop.mjs');
  const raiz = contexto(cwd, { entrega: ids[0], sessao }).raiz;
  const falhas = [];
  const puladas = [];
  const planosDasPuladas = [];
  const alvos = [];
  for (const id of ids) {
    const dir = diario.dirEntrega(raiz, id);
    const pasta = pastaDaEntrega(raiz, id, busca);
    if (!pasta.ok) { falhas.push({ id, erro: 'entrega_inexistente', mensagem: `a entrega ${id} não existe (sem .harness/entregas/${id}${pasta.aviso === null ? '' : `; ${pasta.aviso}`}); nada foi criado` }); continue; }
    const lido = lerDiarioDaEntrega(dir);
    if (!lido.ok) { falhas.push({ id, erro: 'diario_invalido', mensagem: `diário corrompido na entrega ${id} (${lido.motivo})` }); continue; }
    const antes = encerramentoDe(lido.eventos, id);
    if (antes.encerrada) {
      if (antes.primeira.pr === pr) { puladas.push(id); const lp = planoDaEntrega(raiz, id, busca); if (lp.aviso !== null) avisosDoPlano.push(lp.aviso); if (lp.estado === 'ok') planosDasPuladas.push({ id, plano: lp.arquivos }); }
      else falhas.push({ id, erro: 'entrega_ja_encerrada', mensagem: `a entrega ${id} já está encerrada (PR #${antes.primeira.pr}, via ${antes.primeira.via}); para encerrar de novo, reabra antes com /${PREFIXO}reabrir-entrega ${id}` });
      continue;
    }
    const plano = planoDaEntrega(raiz, id, busca);
    if (plano.aviso !== null) avisosDoPlano.push(plano.aviso);
    if (lido.eventos.length === 0 && plano.estado === 'ausente') { falhas.push({ id, erro: 'diario_invalido', mensagem: `pasta sem diário na entrega ${id} (nenhum events.*.jsonl) e sem plano.json` }); continue; }
    if (plano.estado === 'ilegivel') { falhas.push({ id, erro: 'plano_invalido', mensagem: `plano.json da entrega ${id} ilegível (${plano.motivo})` }); continue; }
    alvos.push({ id, dir, eventos: lido.eventos, plano: plano.estado === 'ok' ? plano.arquivos : new Set(), planoJson: `.harness/entregas/${id}/plano.json` });
  }
  const recusa = (fs) => ({ ok: false, erro: fs[0].erro, mensagem: `${fs.length === 1 && !lote ? fs[0].mensagem : fs.map((f) => `${f.id}: ${f.mensagem}`).join('; ')}; nada foi gravado` });
  if (falhas.length > 0) return recusa(falhas);
  if (alvos.length === 0) return { ok: true, lote, pr, ...(versao === undefined ? {} : { versao }), encerradas: [], puladas };

  // sem procura (plano na raiz, como na 2.9.0) a prova tem o orçamento inteiro dela; depois de uma procura, o que o prazo do comando deixa, com a folga de autor e gravação
  const orcamentoMs = busca.buscou ? Math.min(opcoes.orcamentoMs ?? LIMITES_DA_PROVA.total_ms, Math.max(0, busca.fim - busca.agora() - RESERVA_DE_GRAVAR_MS)) : opcoes.orcamentoMs;
  const prova = await provarPr(raiz, pr, { ...opcoes, orcamentoMs }, { comDiario: alvos.filter((a) => a.eventos.length > 0).map((a) => a.id), versao });
  if (!prova.ok) return prova;
  busca.reservaMs = RESERVA_DE_GRAVAR_MS;
  // Quem provou cada entrega. Com o commit na base a PR inteira chegou: vale o plano.json dela ou 1 arquivo do plano dela na PR. Pelo conteúdo (base reescrita) chega 1 arquivo, e a regra é mais dura:
  // o plano.json dela ou 1 arquivo do plano dela que NENHUM outro plano de `.harness/entregas` cita; outro plano ilegível ⇒ só o plano.json prova.
  const doLote = [...alvos, ...planosDasPuladas];
  const planos = prova.modo === 'conteudo' ? lerTodosOsPlanos(raiz, busca) : { legiveis: [], ilegiveis: [] };
  const citadoPorOutro = (a, f) => planos.legiveis.some((o) => o.id !== a.id && casaComOPlano(o.plano, f));
  const doLoteQueCita = (a, f) => doLote.some((o) => o.id !== a.id && casaComOPlano(o.plano, f));
  const planosDeOutras = (a) => prova.daPr.map((f) => PLANO_JSON_RE.exec(f)?.[1]).filter((x) => x !== undefined && x !== a.id);
  const quemProva = (a) => {
    if (prova.arquivos.includes(a.planoJson)) return { arquivo: a.planoJson };
    const doPlano = prova.arquivos.filter((f) => casaComOPlano(a.plano, f));
    if (prova.modo === 'conteudo') {
      const soDela = planos.ilegiveis.length > 0 ? undefined : doPlano.find((f) => !citadoPorOutro(a, f));
      return soDela === undefined ? null : { arquivo: soDela };
    }
    if (doPlano.length === 0) return null;
    const soDela = doPlano.find((f) => !doLoteQueCita(a, f));
    return soDela === undefined ? { arquivo: doPlano[0], comum: true } : { arquivo: soDela };
  };
  const provas = [];
  const semAEntrega = [];
  for (const a of alvos) {
    const q = quemProva(a);
    if (q === null) semAEntrega.push(a);
    else provas.push({ id: a.id, arquivo: q.arquivo.slice(0, 200), comum: q.comum === true, planoDeOutras: prova.daPr.includes(a.planoJson) ? [] : [...new Set(planosDeOutras(a))] });
  }
  if (semAEntrega.length > 0) {
    if (prova.modo === 'conteudo') {
      const porque = (a) => {
        if (planos.ilegiveis.length > 0) return `plano de ${lista(planos.ilegiveis.slice(0, 5))} ilegível: só o plano.json prova`;
        const comuns = prova.arquivos.filter((f) => casaComOPlano(a.plano, f));
        return comuns.length > 0 ? `só arquivo comum a outro plano: ${lista(comuns.slice(0, 5))}` : 'nenhum arquivo do plano chegou com o mesmo conteúdo';
      };
      return { ok: false, erro: 'pr_sem_a_entrega', mensagem: `o commit do merge do PR #${pr} saiu da base e o conteúdo não prova ${semAEntrega.map((a) => `${a.id} (${porque(a)})`).join('; ')}: pelo conteúdo vale o plano.json da entrega ou arquivo que nenhum outro plano cita; nada foi gravado` };
    }
    return { ok: false, erro: 'pr_sem_a_entrega', mensagem: `o PR #${pr} não mudou o plano.json nem arquivo do plano de ${lista(semAEntrega.map((a) => a.id))}; nada foi gravado` };
  }
  const naoGravaveis = alvos.filter((a) => !aceitaGravar(a.dir));
  if (naoGravaveis.length > 0) return { ok: false, erro: 'gravacao_recusada', mensagem: `a pasta de ${lista(naoGravaveis.map((a) => a.id))} não aceita gravação; nada foi gravado` };

  const ts = new Date().toISOString();
  let autor = 'desconhecido';
  try { autor = spawnSync('git', ['config', 'user.email'], { cwd: raiz, encoding: 'utf8', timeout: Math.max(1, Math.min(1000, busca.fim - busca.agora())) }).stdout.trim() || autor; } catch { /* sem user.email */ }
  const dadosDe = (id) => ({ entrega: id, pr, via: 'dono', mergeado_em: prova.mergeado_em, ...(versao === undefined ? {} : { versao }) });
  const semEfeito = alvos.filter((a) => {
    const seq = Math.max(0, ...a.eventos.filter((e) => e.sessao === sessao).map((e) => e.seq)) + 1;
    return !encerramentoDe([...a.eventos, { seq, ts, autor, sessao, agente: 'orquestrador', tipo: 'entrega.encerrada', dados: dadosDe(a.id), hash_anterior: null }], a.id).encerrada;
  });
  if (semEfeito.length > 0) {
    return { ok: false, erro: 'encerramento_sem_efeito', mensagem: `o diário de ${lista(semEfeito.map((a) => a.id))} (ordenado por ts entre sessões) não daria a entrega por encerrada com este evento (há evento de outra sessão à frente do relógio); nada foi gravado` };
  }

  const gravar = opcoes.append ?? diario.append;
  const gravadas = [];
  for (const [i, a] of alvos.entries()) {
    let motivo = null;
    try {
      const r = gravar(a.dir, sessao, { ts, autor, sessao, agente: 'orquestrador', tipo: 'entrega.encerrada', dados: dadosDe(a.id) });
      if (!r.ok || r.gravado !== 'evento') motivo = `o diário recusou o evento (${r.ok ? r.gravado : r.erro})`;
      else {
        const depois = diario.lerEstrito(a.dir);
        const enc = depois.ok ? encerramentoDe(depois.eventos, a.id) : null;
        if (enc === null || !enc.encerrada || enc.primeira.via !== 'dono' || enc.primeira.pr !== pr || !entregaPublicada(raiz, a.id, SESSAO_QUALQUER)) motivo = 'o evento foi gravado mas o diário relido não dá a entrega por encerrada pelo dono';
      }
    } catch (e) { motivo = e instanceof Error ? e.message : String(e); }
    if (motivo !== null) {
      const faltam = alvos.slice(i).map((x) => x.id);
      return { ok: false, erro: 'gravacao_parcial', mensagem: `falhou em ${a.id}: ${motivo}; gravadas: ${gravadas.length === 0 ? 'nenhuma' : lista(gravadas)}; não gravadas: ${lista(faltam)}; repita o mesmo comando: as gravadas serão puladas` };
    }
    gravadas.push(a.id);
  }
  return { ok: true, lote, entrega: ids[0], pr, ...(versao === undefined ? {} : { versao }), encerradas: gravadas, puladas, acerto: !lote, modo: prova.modo, provas, ...(avisosDoPlano.length > 0 ? { aviso_plano: [...new Set(avisosDoPlano)].join(' | ') } : {}) };
}

/** A frase da resposta ao dono com o arquivo que provou cada entrega (só texto: o evento não ganha campo). Vazia quando não houve prova (nada novo gravado pela prova). */
function textoDaProva(r) {
  const avisoDoPlano = typeof r.aviso_plano === 'string' ? ` Aviso do plano: ${r.aviso_plano}.` : '';
  if (!Array.isArray(r.provas) || r.provas.length === 0) return avisoDoPlano;
  const partes = r.provas.map((p) => `${p.id}: ${p.arquivo}${p.comum ? ' (arquivo comum a outra entrega do lote)' : ''}${p.planoDeOutras.length > 0 ? ` (aviso: a PR traz o plano.json de ${lista(p.planoDeOutras.slice(0, 5))} e não o de ${p.id})` : ''}`);
  return ` Prova${r.modo === 'conteudo' ? ' pelo conteúdo (a base foi reescrita depois do merge: o commit do merge não está nela)' : ''}: ${partes.join('; ')}.${avisoDoPlano}`;
}

/**
 * GM-18 (REQ-ENC-2): a ÚNICA gravação de `entrega.encerrada` com `via: "dono"`. Fora de `ESPEC`: nenhum argumento do CLI chega aqui, só o hook do comando que o dono
 * digita. Ordem: forma ⇒ pasta ⇒ diário legível ⇒ ainda não encerrada ⇒ `gh` (PR mergeado) ⇒ simulação ⇒ gravação ⇒ releitura. Cada recusa não grava nada.
 * `opcoes.gh(numero, cwd, timeoutMs)` devolve o resultado de `spawnSync` (padrão: o `gh` real). Nunca lança: `{ok:true, entrega, pr, versao?}` ou `{ok:false, erro, mensagem}`.
 */
export async function encerrarEntrega(cwd, args, sessao, opcoes = {}) {
  const busca = novaBusca(opcoes); // o prazo absoluto do comando começa aqui; contexto, procura, prova e autor tiram dele
  try {
    const m = typeof args === 'string' ? ARGS_ENCERRAR_RE.exec(args) : null;
    const ids = m === null ? [] : m[1].split(',');
    const lote = ids.length > 1;
    if (m === null || ids.length > LOTE_MAX || new Set(ids).size !== ids.length || !ids.every((x) => ENTREGA_RE.test(x)) || Number(m[2]) < 1
      || (m[3] !== undefined && m[3] !== PARCIAL && !SEMVER_RE.test(m[3])) || (lote && m[3] === PARCIAL)) {
      return { ok: false, erro: 'id_invalido', mensagem: `argumento ${JSON.stringify(String(args).slice(0, 80))} inválido (uso: ${USO.encerrar}); nada foi gravado` };
    }
    const [, , prTexto, terceiro] = m;
    const id = ids[0];
    const parcial = terceiro === PARCIAL;
    const versao = parcial ? undefined : terceiro;
    const pr = Number(prTexto);
    if (typeof sessao !== 'string' || !SESSAO_RE.test(sessao)) return { ok: false, erro: 'argumento_invalido', mensagem: `sessão fora da forma ${SESSAO_RE}` };
    if (lote) return await encerrarComProva({ cwd, ids, pr, versao, sessao, opcoes, lote, busca });
    const { contexto } = await import('./loop.mjs');
    const c = contexto(cwd, { entrega: id, sessao });
    let lido;
    try {
      // GM-37 T9: a pasta que falta na raiz principal só recusa se o checkout da entrega também não a tem; o diário é o da raiz e uma pasta que ainda não nasceu é diário vazio
      const pasta = pastaDaEntrega(c.raiz, id, busca);
      if (!pasta.ok) return { ok: false, erro: 'entrega_inexistente', mensagem: `a entrega ${id} não existe (sem .harness/entregas/${id}${pasta.aviso === null ? '' : `; ${pasta.aviso}`}); nada foi criado nem gravado` };
      lido = lerDiarioDaEntrega(c.dirEntrega);
      if (!lido.ok) return { ok: false, erro: 'diario_invalido', mensagem: `diário corrompido na entrega ${id} (${lido.motivo}); nada foi gravado` };
      // GM-35 T18 (#164): o acerto. Entrega com plano.json e sem nenhum diário passa pela prova da PR; sem plano.json, ou com `parcial`, segue recusada como hoje.
      if (lido.eventos.length === 0) {
        const doAcerto = parcial ? null : planoDaEntrega(c.raiz, id, busca);
        if (doAcerto !== null && doAcerto.estado !== 'ausente') return await encerrarComProva({ cwd, ids, pr, versao, sessao, opcoes, lote, busca });
        return comAvisoDoPlano({ ok: false, erro: 'diario_invalido', mensagem: `pasta sem diário na entrega ${id} (nenhum events.*.jsonl); nada foi gravado` }, doAcerto?.aviso == null ? [] : [doAcerto.aviso]);
      }
    } catch (e) {
      if (e instanceof SemOrcamento) return naoConferido(e.message);
      throw e;
    } finally {
      definirPrazoGit();
    }
    const antes = encerramentoDe(lido.eventos, id);
    if (antes.encerrada) {
      return { ok: false, erro: 'entrega_ja_encerrada', mensagem: `a entrega ${id} já está encerrada (PR #${antes.primeira.pr}, via ${antes.primeira.via}); para encerrar de novo, reabra antes com /${PREFIXO}reabrir-entrega ${id}; nada foi gravado` };
    }
    const conf = conferirPr(pr, c.raiz, opcoes);
    if (!conf.ok) return conf;
    const ts = new Date().toISOString();
    let autor = 'desconhecido';
    try { autor = spawnSync('git', ['config', 'user.email'], { cwd: c.raiz, encoding: 'utf8' }).stdout.trim() || autor; } catch { /* sem user.email */ }
    if (parcial) {
      // GM-23 T14 (REQ-PNL-1, S11): reconhece o PR mergeado como parcial; não encerra. O painel para de avisar daquele PR.
      const r = diario.append(c.dirEntrega, sessao, { ts, autor, sessao, agente: 'orquestrador', tipo: 'pr.parcial', dados: { entrega: id, pr } });
      if (!r.ok || r.gravado !== 'evento') return { ok: false, erro: 'gravacao_recusada', mensagem: `o diário recusou o evento (${r.ok ? r.gravado : r.erro}); nada foi gravado` };
      return { ok: true, entrega: id, pr, parcial: true };
    }
    const dados = { entrega: id, pr, via: 'dono', mergeado_em: conf.mergeado_em, ...(versao === undefined ? {} : { versao }) };
    const seqDaSessao = Math.max(0, ...lido.eventos.filter((e) => e.sessao === sessao).map((e) => e.seq)) + 1;
    const candidato = { seq: seqDaSessao, ts, autor, sessao, agente: 'orquestrador', tipo: 'entrega.encerrada', dados, hash_anterior: null };
    if (!encerramentoDe([...lido.eventos, candidato], id).encerrada) {
      return { ok: false, erro: 'encerramento_sem_efeito', mensagem: `o diário da entrega ${id} (ordenado por ts entre sessões) não daria a entrega por encerrada com este evento (há evento de outra sessão à frente do relógio); nada foi gravado` };
    }
    const r = diario.append(c.dirEntrega, sessao, { ts, autor, sessao, agente: 'orquestrador', tipo: 'entrega.encerrada', dados });
    if (!r.ok || r.gravado !== 'evento') return { ok: false, erro: 'gravacao_recusada', mensagem: `o diário recusou o evento (${r.ok ? r.gravado : r.erro}); nada foi gravado` };
    const depois = diario.lerEstrito(c.dirEntrega);
    const enc = depois.ok ? encerramentoDe(depois.eventos, id) : null;
    if (enc === null || !enc.encerrada || enc.primeira.via !== 'dono' || enc.primeira.pr !== pr || !entregaPublicada(c.raiz, id, SESSAO_QUALQUER)) {
      return { ok: false, erro: 'encerramento_sem_efeito', mensagem: `o evento de ${id} foi gravado mas o diário relido não dá a entrega por encerrada pelo dono (PR #${pr}); confira o diário` };
    }
    return { ok: true, entrega: id, pr, ...(versao === undefined ? {} : { versao }) };
  } catch (e) {
    return { ok: false, erro: e?.erro ?? 'excecao', mensagem: e instanceof Error ? e.message : String(e) };
  }
}

/** Separa `[<entrega>] <resto>`: o 1º token que casa `ENTREGA_RE` é sempre a entrega (D-G31); o `resto` é o que sobra depois dele (ou `null` se nada sobra). */
function separarEntrega(args) {
  const m = /^(\S+) ([\s\S]*)$/.exec(args);
  if (m !== null && ENTREGA_RE.test(m[1])) return { entrega: m[1], resto: m[2] };
  return { entrega: ENTREGA_RE.test(args) ? args : undefined, resto: ENTREGA_RE.test(args) ? null : args };
}

/** Núcleo puro de decisão: devolve o objeto a imprimir, ou `null` para silêncio. Nunca lança. */
export async function decidir(texto, cwdProcesso = process.cwd()) {
  let nome = 'do dono';
  try {
    if (texto === null || String(texto).trim() === '') return bloquear(nome, 'stdin do hook ausente; nada foi gravado');
    let o;
    try { o = JSON.parse(texto); } catch { return bloquear(nome, 'stdin do hook não é JSON; nada foi gravado'); }
    if (o === null || typeof o !== 'object' || Array.isArray(o)) return bloquear(nome, 'stdin do hook não é um objeto JSON; nada foi gravado');
    const comando = typeof o.command_name === 'string' && o.command_name.startsWith(PREFIXO) ? o.command_name.slice(PREFIXO.length) : null;
    if (comando === null || !COMANDOS.includes(comando)) return null;
    nome = `/${PREFIXO}${comando}`;
    if (Object.hasOwn(o, 'agent_id')) return bloquear(nome, 'pedido de subagent (agent_id presente): só o dono decide, digitando o comando; nada foi gravado');
    if (!(await podeTrabalharNaVaga())) return bloquear(nome, SEM_POSSE);
    const args = o.command_args;
    if (typeof args !== 'string' || args.length > ARGS_MAX) return bloquear(nome, `argumento ausente ou grande demais (uso: ${USO[comando]}); nada foi gravado`);
    const sessao = typeof o.session_id === 'string' && SESSAO_RE.test(o.session_id) ? o.session_id : SESSAO_PADRAO;
    const cwd = typeof o.cwd === 'string' && o.cwd !== '' ? o.cwd : cwdProcesso;
    const uso = () => bloquear(nome, `argumento ${JSON.stringify(args.length > 80 ? `${args.slice(0, 80)}…` : args)} inválido (uso: ${USO[comando]}); nada foi gravado`);

    if (comando === 'reabrir-entrega') {
      if (!ID_ENTREGA_RE.test(args)) return uso();
      const r = await reabrirEntrega(cwd, args, sessao);
      return r.ok === true ? { systemMessage: `Entrega ${r.entrega} reaberta pelo dono (${r.em}): deixa de contar como entregue.` } : bloquear(nome, `${r.erro}: ${r.mensagem}`);
    }
    if (comando === 'encerrar') {
      const r = await encerrarEntrega(cwd, args, sessao);
      if (r.ok === true && r.parcial === true) return { systemMessage: `PR #${r.pr} reconhecido como parcial da entrega ${r.entrega}: o painel deixa de avisar dele; a entrega segue em curso.` };
      if (r.ok === true && r.lote === true) {
        const partes = [...(r.encerradas.length > 0 ? [`encerradas pelo dono: ${lista(r.encerradas)}`] : []), ...(r.puladas.length > 0 ? [`puladas (já encerradas por este PR): ${lista(r.puladas)}`] : [])];
        return { systemMessage: `Lote do PR #${r.pr}${r.versao === undefined ? '' : `, versão ${r.versao}`}: ${partes.join('; ')}.${textoDaProva(r)}` };
      }
      return r.ok === true ? { systemMessage: `Entrega ${r.entrega} encerrada pelo dono (PR #${r.pr}${r.versao === undefined ? '' : `, versão ${r.versao}`}): passa a contar como entregue${r.acerto === true ? ' (acerto: o diário foi criado com a prova da PR; as tasks saem como estimadas, nunca medidas)' : ''}.${textoDaProva(r)}` } : bloquear(nome, `${r.erro}: ${r.mensagem}`);
    }
    const { foraDono, reabrirDono } = await import('./loop.mjs');
    const { entrega, resto } = separarEntrega(args);
    if (comando === 'reabrir') {
      if (resto === null || !ID_TASK_RE.test(resto)) return uso();
      const r = reabrirDono(cwd, resto, sessao, entrega);
      return r.ok === true ? { systemMessage: `Task ${r.task} reaberta pelo dono (entrega ${r.entrega}): volta a ${r.estado}.` } : bloquear(nome, `${r.erro}: ${r.mensagem}`);
    }
    const m = resto === null ? null : /^(\S+) (\S[\s\S]*)$/.exec(resto);
    if (m === null || !ID_TASK_RE.test(m[1]) || m[2].trim().length > MOTIVO_MAX) return uso();
    const como = comando === 'adiar' ? 'adiada' : 'cortada';
    const r = foraDono(cwd, m[1], como, m[2].trim(), sessao, entrega);
    if (r.ok === true) return { systemMessage: `Task ${r.task} ${como} pelo dono (entrega ${r.entrega}): sai do alvo da entrega.` };
    const dep = Array.isArray(r.dependentes) && r.dependentes.length > 0 ? ` (dependentes: ${r.dependentes.join(', ')})` : '';
    return bloquear(nome, `${r.erro}: ${r.mensagem}${dep}`);
  } catch (e) {
    return bloquear(nome, `o hook falhou (${e instanceof Error ? e.message : String(e)}); nada foi gravado`);
  }
}

const USO = {
  'reabrir-entrega': '/gabarito-mestre:reabrir-entrega <ID da entrega>',
  adiar: '/gabarito-mestre:adiar [<entrega>] <task> <motivo>',
  cortar: '/gabarito-mestre:cortar [<entrega>] <task> <motivo>',
  reabrir: '/gabarito-mestre:reabrir [<entrega>] <task>',
  encerrar: '/gabarito-mestre:encerrar <entrega>[,<entrega>…] <PR> [<versão>|parcial]',
};

async function principal() {
  let texto = null;
  try { texto = readFileSync(0, 'utf8'); } catch { /* stdin ausente */ }
  const saida = await decidir(texto);
  if (saida !== null) process.stdout.write(`${JSON.stringify(saida)}\n`);
  process.exitCode = 0;
}

if (ehEntrypoint(import.meta.url)) await principal();
