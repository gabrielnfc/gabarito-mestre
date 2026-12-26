/**
 * A dona da task: `loop.mjs assumir <task>` e a situação da dona que o `proxima`, as recusas e o `pousar` leem (REQ-DNO-1, REQ-DNO-2).
 * Nasceu na T5 com a ligação ao despacho do `loop.mjs`; a T8 grava a dona no `iniciar` e a T33 (aqui) calcula a situação dela e preenche o `assumir`, sem tocar o `loop.mjs` para isso.
 * As dependências chegam injetadas em `deps` (`cwd`, `flags`, `Falha`, `gravar`, `gravarSemPlano`, `lerDiarioEstrito`, `contexto`,
 * `carregarPlano`, `raizDe`, `rodar`, `agora`, `env`: as 12 chaves que `comandoDeModulo` do `loop.mjs` injeta); este módulo não importa o `loop.mjs`.
 */

import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { EM_VOO, TIPOS_DE_TASK, donaDaTask, estadoDe, ordenar, presaPorOutra, situacaoDaDona } from '../dist/loop.js';
import { lerProcesso, nomeDoClaude, processoDaSessao, semVaga, tabelaDeProcessos } from '../dist/vaga.js';
import { lerContas } from '../lib/agentes.mjs';
import { dirConfigClaude, ehConfigPadrao } from '../lib/config-claude.mjs';
import { contasConhecidas } from './loop-vaga.mjs';

/** O início do processo como o `ps -o lstart=` o devolve (a mesma forma de `src/vaga.ts`): outro texto não é prova de que o horário não bate. */
const INICIO_RE = /^[A-Z][a-z]{2} [A-Z][a-z]{2} \d{1,2} \d\d:\d\d:\d\d \d{4}$/;
/** Os auxiliares do `claude` que não são sessão: ficam fora da 3ª checagem do `assumir`. */
const AUXILIARES = ['bg-spare', 'bg-pty-host'];
/** O `comm` do Linux (`/proc/<pid>/comm`) tem no máximo 15 caracteres: `claude-bg-pty-host` chega como `claude-bg-pty-h`. O macOS traz o caminho inteiro. */
const COMM_CORTADO = 15;
/** O pedaço mínimo do nome do auxiliar que o corte tem de deixar para valer (`bg-pty-`, `bg-spar`): menos que isso casaria nome qualquer. */
const PEDACO_MINIMO = 7;
/** A base do nome do binário: `claude` ou a versão (`2.1.352`, o nome do binário em `~/.local/share/claude/versions`). */
const BASE_RE = /^(?:claude|\d+\.\d+\.\d+)$/;
/**
 * O processo é auxiliar do `claude` (não é sessão): o nome inteiro traz o auxiliar, ou o nome tem os 15 caracteres do corte e é exatamente `<base>-` mais o COMEÇO do auxiliar
 * (`claude-bg-pty-h`, `2.1.352-bg-pty-`), com ao menos `PEDACO_MINIMO` caracteres dele. Um nome que só TERMINA num começo (`claude-xxbg-pty`, `claude-dbg-pty-`) não é auxiliar.
 */
export const auxiliarDoClaude = (comm) => {
  const nome = String(comm).split('/').pop() ?? '';
  if (AUXILIARES.some((a) => nome.includes(a))) return true;
  if (nome.length !== COMM_CORTADO) return false;
  return AUXILIARES.some((a) => { for (let k = a.length - 1; k >= PEDACO_MINIMO; k--) { const i = nome.length - k - 1; if (nome[i] === '-' && BASE_RE.test(nome.slice(0, i)) && nome.endsWith(a.slice(0, k))) return true; } return false; });
};

/** Os 12 primeiros dígitos do sha256 do caminho real da pasta de config: o que o evento guarda no lugar da conta (nunca o caminho). */
function hashDaPasta(pasta) {
  let real = pasta;
  try { real = realpathSync(pasta); } catch { real = resolve(pasta); }
  return createHash('sha256').update(real).digest('hex').slice(0, 12);
}

/**
 * GM-27 T8 (REQ-DNO-1): a dona que o `iniciar` grava na `task.iniciada`: `{sessao, pid, inicio, config}`. O processo é o da sessão (`processoDaSessao`, de `vaga.ts`: a única leitura de identidade);
 * o que não se lê grava `pid` e `inicio` nulos JUNTOS (a dona sem processo legível conta como viva). `config` é o hash (12 hex) do caminho real da pasta de config: a conta e o caminho nunca entram no evento.
 */
export function donoDaSessao(sessao, env = process.env) {
  let proc = null;
  try { proc = processoDaSessao(env); } catch { /* ilegível */ }
  return { sessao, pid: proc?.pid ?? null, inicio: proc?.inicio ?? null, config: hashDaPasta(dirConfigClaude(env).dir) };
}

/** O ponto de aviso do `iniciar`: lista de avisos a juntar ao do comando. Vazio nesta task; a T28 o preenche sem tocar o `loop.mjs`. */
export function avisosDoIniciar(_c, _task, _papel) { return []; }

// ── a situação da dona ────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * A situação de UMA dona vista por quem pergunta (`sessao`, o processo `minha` e a tabela de processos já lida):
 *  - sem `dono` no evento ⇒ `sem_dono`;
 *  - o MESMO processo (pid e início) ⇒ `minha` (mesma conversa) ou `minha_de_antes` (outra conversa: o `/clear`);
 *  - a mesma conversa (`sessionId` igual) com o processo antigo morto ou sem leitura ⇒ `minha` (o `--resume` mantém o id);
 *  - outra conversa: o processo não existe, ou o início não bate (os dois lidos) ⇒ `morta`; qualquer outra coisa, inclusive o que não se lê, é `viva` (D6: na dúvida a dona está viva).
 * `ilegivel` diz por que a dona conta como viva sem se ter lido: `pid_nulo` (gravada sem processo), `tabela` (o `ps` falhou), `linha` (a linha do pid não se lê) ou `inicio` (o início gravado não é um início).
 */
export function leituraDaDona(dona, sessao, minha, tabela) {
  if (dona === null) return { situacao: 'sem_dono' };
  const mesmaSessao = sessao !== undefined && dona.sessao === sessao;
  if (dona.pid === null) return { situacao: mesmaSessao ? 'minha' : 'viva', ilegivel: 'pid_nulo' };
  if (minha !== null && minha.pid === dona.pid && minha.inicio === dona.inicio) return { situacao: mesmaSessao || sessao === undefined ? 'minha' : 'minha_de_antes' };
  const p = lerProcesso(dona.pid, tabela);
  if (p.estado === 'ilegivel') return { situacao: mesmaSessao ? 'minha' : 'viva', ilegivel: tabela === null ? 'tabela' : 'linha' };
  // a mesma conversa e o meu processo não se leu: não há como dizer que o processo vivo da dona é outro (o mesmo `sessionId` é minha, `--resume` o mantém)
  if (p.estado === 'vivo' && p.inicio === dona.inicio) return minha === null && mesmaSessao ? { situacao: 'minha' } : { situacao: 'viva' };
  // o processo existe com outro início: só é prova de morte se o início gravado é um início que se lê
  if (p.estado === 'vivo' && !INICIO_RE.test(String(dona.inicio))) return { situacao: mesmaSessao ? 'minha' : 'viva', ilegivel: 'inicio' };
  return { situacao: mesmaSessao ? 'minha' : 'morta' };
}

/**
 * A situação da dona de cada task em voo, por UMA leitura da tabela de processos: `{ donos, leituras, aviso }`. `donos` (task ⇒ situação) é o sinal que o núcleo recebe;
 * `leituras` (task ⇒ `{ estado, dona, situacao, ilegivel? }`) é o que as recusas e o `assumir` leem. Só task em voo tem dona: o resto não entra, salvo com `todas` (as recusas dos comandos leem também
 * a task fora de voo, e quem decide que ela não é presa é `presaPorOutra`, a mesma do núcleo). `so` limita às tasks dadas.
 * Diário que não ordena não diz nada (`donos` vazio: o núcleo para por `diario_invalido` antes de olhar a dona). Nunca lança.
 */
export function situacoesDasDonas({ plano, eventos, sessao, env = process.env, tabela, so, todas = false }) {
  const donos = {};
  const leituras = {};
  const aviso = [];
  const ord = Array.isArray(eventos) ? ordenar(eventos) : { ok: false };
  if (!ord.ok || plano === null || typeof plano !== 'object' || !Array.isArray(plano.tasks)) return { donos, leituras, aviso };
  const emVoo = [];
  for (const t of plano.tasks) {
    if (so !== undefined && !so.includes(t.id)) continue;
    const r = estadoDe(ord.eventos.filter((e) => TIPOS_DE_TASK.includes(e.tipo) && e.dados?.task === t.id));
    if (!('invalido' in r) && (todas || EM_VOO.includes(r.estado))) emVoo.push({ id: t.id, estado: r.estado });
  }
  if (emVoo.length === 0) return { donos, leituras, aviso };
  const lida = tabela === undefined ? tabelaDeProcessos() : tabela;
  let minha = null;
  try { minha = processoDaSessao(env, lida); } catch { /* sem processo */ }
  for (const { id, estado } of emVoo) {
    const dona = donaDaTask(eventos, id);
    const l = leituraDaDona(dona, sessao, minha, lida);
    donos[id] = l.situacao;
    leituras[id] = { estado, dona, ...l };
  }
  if (lida === null && Object.values(leituras).some((l) => l.dona !== null && l.dona.pid !== null)) {
    aviso.push('a tabela de processos não pôde ser lida: toda dona com processo gravado conta como viva (nada foi dado como morto)');
  }
  return { donos, leituras, aviso };
}

/** O que a task em voo de outra dona viva impede, em uma palavra por comando. */
const PEDEM_ASSUMIR = new Set(['reabrir', 'parar']);

const textoDaDona = (l) => (l.ilegivel === undefined ? 'está viva' : 'tem o processo sem leitura e conta como viva');

/**
 * A recusa de `iniciar`, `concluir`, `bloqueio`, `veredito`, `reabrir` e `parar nao_conseguiu` sobre task em voo de outra dona: a MESMA `presaPorOutra` do `proxima`.
 * `dono_vivo` quando a dona de outra sessão vive (ou conta como viva); `sem_dono` (só `reabrir` e `parar`) manda rodar `assumir`; `concluir` e `veredito` sobre `sem_dono` seguem, porque terminam o que já corria.
 * Lança `Falha` ANTES de qualquer efeito; `eventos` é o diário lido por quem chama (relido dentro do `antes` do `gravar`).
 */
export function conferirDona({ Falha, plano, eventos, task, sessao, env, comando, tabela }) {
  const { leituras } = situacoesDasDonas({ plano, eventos, sessao, env, tabela, so: [task], todas: true });
  const l = leituras[task];
  if (l === undefined) return;
  if (presaPorOutra(l.estado, l.situacao)) {
    throw new Falha('dono_vivo', `a task ${task} está em voo e a dona dela ${textoDaDona(l)} em outra sessão: ${comando} não mexe nela; espere (o proxima diz quando ela termina); nada foi gravado`, { task });
  }
  if (EM_VOO.includes(l.estado) && l.situacao === 'sem_dono' && PEDEM_ASSUMIR.has(comando)) {
    throw new Falha('sem_dono', `a task ${task} está em voo e o evento dela não traz dona: rode \`loop.mjs assumir ${task} --sessao <id>\` antes de ${comando}; nada foi gravado`, { task });
  }
}

/** `parar nao_conseguiu` com task em voo de outra dona viva recusa `dono_vivo`; com task sem dona manda `assumir`. Diário que não ordena segue (quem para por ele é outro motivo). */
export function conferirParada({ Falha, plano, eventos, sessao, env }) {
  const { leituras } = situacoesDasDonas({ plano, eventos, sessao, env });
  const lista = Object.entries(leituras);
  const viva = lista.find(([, l]) => presaPorOutra(l.estado, l.situacao));
  if (viva !== undefined) throw new Falha('dono_vivo', `a task ${viva[0]} está em voo e a dona dela ${textoDaDona(viva[1])} em outra sessão: parar por ela é dela; espere; nada foi gravado`, { task: viva[0] });
  const sem = lista.find(([, l]) => l.situacao === 'sem_dono');
  if (sem !== undefined) throw new Falha('sem_dono', `a task ${sem[0]} está em voo e o evento dela não traz dona: rode \`loop.mjs assumir ${sem[0]} --sessao <id>\` antes de parar; nada foi gravado`, { task: sem[0] });
}

/**
 * O que o `pousar` não espera: task em voo de OUTRA dona viva (o trabalho dela não está aqui) e task sem dona (assumir é trabalho novo): a regra da T7 no limite de contexto.
 * Devolve as tasks em voo que seguram o pouso (`minha`, `minha_de_antes` e `morta`).
 */
export function seguramOPouso({ plano, eventos, sessao, env, tasks }) {
  const { donos, leituras } = situacoesDasDonas({ plano, eventos, sessao, env, so: tasks });
  return tasks.filter((t) => {
    const l = leituras[t];
    if (l === undefined) return true; // sem leitura da task em voo: segura (nunca solta por não saber)
    return !(presaPorOutra(l.estado, donos[t]) || situacaoDaDona(donos, t) === 'sem_dono');
  });
}

// ── `assumir` ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** O ambiente de um `claude` filho na conta de `reg`: sem as variáveis da vaga e com a conta (a regra de `envDoFilho`, de `loop-vaga.mjs`). */
function envDaConta(deps, reg) {
  const env = semVaga(deps.env);
  if (dirConfigClaude(deps.env).certo || !ehConfigPadrao(reg.conta)) return { ...env, CLAUDE_CONFIG_DIR: reg.conta };
  const { CLAUDE_CONFIG_DIR: _c, ...resto } = env;
  return resto;
}

const real = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
/** O `cwd` está NO checkout: é a raiz ou fica dentro dela (subpasta, `.harness/worktrees/<task>`): realpath dos dois e prefixo com separador (`/a/b` não contém `/a/bc`). */
export const noCheckoutDe = (cwd, raiz) => {
  const a = real(cwd);
  const b = real(raiz);
  return a === b || a.startsWith(b.endsWith(sep) ? b : b + sep);
};

function recusa(deps, erro, msg, extra = {}) { return new deps.Falha(erro, `${msg}; nada foi gravado`, extra); }

/** A saída de quem vai esperar a dona: a espera declarada da T17 (`esperar --motivo coordenacao`), com a task como referência. */
const oferecerEspera = (task) => `; se vai esperar a dona, declare: \`esperar --motivo coordenacao --ref ${task} --ate <HH:MM>\``;

/** A forma de um id de sessão (a do `SESSAO_RE` do CLI): só ela vai a um comando que alguém copia. */
const SESSAO_DA_DONA_RE = /^[A-Za-z0-9._-]{1,128}$/;
/** ` (`claude --resume <id>`)` com a sessão da dona, ou vazio quando o id não tem a forma de uma sessão (ausente, torto): nunca texto do diário num comando. */
export const paraRetomar = (sessao) => (typeof sessao === 'string' && SESSAO_DA_DONA_RE.test(sessao) ? ` (\`claude --resume ${sessao}\`)` : '');

/** A dona gravada, a leitura dela e as 3 razões de dúvida, em texto, para a recusa `dona_ilegivel`. */
function recusaDaDona(deps, task, l) {
  if (l.ilegivel === undefined) return recusa(deps, 'dono_vivo', `a dona de ${task} está viva: espere, sem tocar na task${oferecerEspera(task)}`, { task });
  if (l.ilegivel === 'pid_nulo') {
    return recusa(deps, 'dona_ilegivel', `a dona de ${task} foi gravada sem processo legível e conta como viva: só a própria dona a tira daí: volte à sessão dela com \`claude --resume ${SESSAO_DA_DONA_RE.test(String(l.dona?.sessao)) ? l.dona.sessao : '<id da sessão>'}\`; se a sessão acabou e você tem certeza, o dono digita \`/gabarito-mestre:liberar ${task}\` num terminal`, { task });
  }
  return recusa(deps, 'dona_ilegivel', `o processo da dona de ${task} não pôde ser lido agora e conta como vivo: repita o assumir depois; liberar recusa nesse caso, não o use`, { task });
}

/**
 * `loop.mjs assumir <task> [--sessao <id>]`: grava `task.assumida {task, dono, prova}` e a sessão vira a dona. Exige as duas condições da spec (REQ-DNO-1):
 *  - a dona: `morta` (a tabela de processos não tem o `pid`, ou tem outro início) ou evento sem `dono`; `viva` ⇒ `dono_vivo`; sem leitura ⇒ `dona_ilegivel`;
 *  - nenhuma outra sessão viva neste checkout, com TODA conta conhecida lida: outra sessão ⇒ `sessao_viva_no_checkout`; conta que não se lê (`claude agents` falhou, entrada descartada,
 *    registro torto, conta da dona fora das conhecidas) ⇒ `conta_nao_consultavel`. Sem `dono` no evento não se sabe a conta: processo `claude` vivo que nenhuma conta lida explica também recusa.
 * A posse e a forma vêm antes de consultar o `claude agents`. Nenhuma recusa grava. Duas sessões juntas: relê depois do append e só a primeira, por ordem, é a dona.
 */
export async function assumir(deps, pos, _flags) {
  const { Falha } = deps;
  const task = pos[0];
  const c = deps.contexto();
  if (c.sessaoDoContexto === undefined) throw new Falha('sessao_ausente', 'assumir grava a dona da task: passe --sessao <id> (ou rode onde CLAUDE_CODE_SESSION_ID existe); nada foi gravado');
  const sessao = c.sessaoDoContexto;
  const plano = deps.carregarPlano(c);
  if (!plano.tasks.some((t) => t.id === task)) throw new Falha('task_fora_do_plano', `task ${task} não está no plano da entrega ${plano.entrega}; nada foi gravado`);
  const eventos = deps.lerDiarioEstrito(c.dirEntrega);
  const ord = ordenar(eventos);
  if (!ord.ok) throw new Falha('diario_invalido', 'o diário da entrega não está em ordem; nada foi gravado');
  const tabela = tabelaDeProcessos();
  const { leituras } = situacoesDasDonas({ plano, eventos, sessao, env: deps.env, tabela, so: [task] });
  const l = leituras[task];
  if (l === undefined) throw recusa(deps, 'nao_em_voo', `a task ${task} não está em voo: só task em voo tem dona`, { task });
  if (l.situacao === 'minha' || l.situacao === 'minha_de_antes') throw recusa(deps, 'ja_e_a_dona', `a dona de ${task} é esta sessão: siga com o proxima`, { task });
  if (l.situacao === 'viva') throw recusaDaDona(deps, task, l);

  // as contas conhecidas e a conta da dona
  const conhecidas = contasConhecidas({ ...deps, c });
  const naoConsultavel = (porque) => recusa(deps, 'conta_nao_consultavel', `${porque}: rode \`vaga registrar\` a partir da outra conta, para ela ficar consultável, e repita`, { task });
  if (conhecidas.ilegiveis.length > 0) throw naoConsultavel('a lista de contas conhecidas não está completa (registro de vaga ou pasta de estado ilegível)');
  if (l.dona !== null && !conhecidas.contas.some((x) => hashDaPasta(x.conta) === l.dona.config)) throw naoConsultavel('a conta da dona não é uma das contas conhecidas');
  const proprio = dirConfigClaude(deps.env).dir;
  const contas = conhecidas.contas.map((x) => (x.conta === proprio
    ? { conta: x.conta, cwd: c.raiz, env: semVaga(deps.env) }
    : { conta: x.conta, cwd: x.raiz, env: envDaConta(deps, x) }));
  const lidas = await lerContas({ rodar: deps.rodar, contas });
  const sessoesVivas = lidas.flatMap((x) => x.sessoes).filter((s) => typeof s.pid === 'number');
  const minha = (() => { try { return processoDaSessao(deps.env, tabela); } catch { return null; } })();
  const dela = (s) => (minha !== null && s.pid === minha.pid) || (typeof s.sessionId === 'string' && s.sessionId === sessao);
  // outra sessão viva neste checkout (ou sem `cwd` que se leia: não prova ausência)
  const noCheckout = sessoesVivas.filter((s) => !dela(s) && (s.cwd === '' || noCheckoutDe(s.cwd, c.raiz)));
  if (noCheckout.length > 0) throw recusa(deps, 'sessao_viva_no_checkout', `há outra sessão viva neste checkout: feche a outra sessão e repita`, { task });
  // o `claude agents` que não respondeu não é conta desconhecida: ausente do PATH não se resolve repetindo; lento ou com erro, sim
  if (lidas.some((x) => !x.ok && x.motivo === 'ausente')) throw recusa(deps, 'claude_ausente', 'o comando `claude` não está no PATH deste processo, e sem ele não se leem as sessões vivas: ponha o `claude` no PATH; repetir o assumir não resolve', { task });
  if (lidas.some((x) => !x.ok && x.motivo === 'rc')) throw recusa(deps, 'agentes_sem_resposta', 'o `claude agents` não respondeu (passou de 2 s ou saiu com erro) em alguma conta: repita o assumir', { task });
  if (lidas.some((x) => !x.ok || (x.descartadas ?? 0) > 0)) throw naoConsultavel('alguma conta conhecida não deu para consultar (o claude agents falhou ou trouxe entrada ilegível)');
  // sem `dono` no evento não se sabe a conta: processo `claude` vivo que nenhuma conta lida explica é uma sessão que não se vê
  if (l.dona === null) {
    if (tabela === null) throw naoConsultavel('a tabela de processos não pôde ser lida');
    const explicados = new Set([...sessoesVivas.map((s) => s.pid), ...(minha === null ? [] : [minha.pid])]);
    for (const [pid, e] of tabela) {
      if (e.ilegivel === true || explicados.has(pid) || !nomeDoClaude(e.comm) || auxiliarDoClaude(e.comm)) continue;
      throw naoConsultavel(`há processo claude vivo (pid ${pid}) que nenhuma conta consultada explica`);
    }
  }

  // grava e relê: o que tomou a task primeiro, por ordem, é a dona
  const dono = donoDaSessao(sessao, deps.env);
  const prova = l.situacao === 'morta' ? 'processo_morto' : 'sem_dono';
  const donasNoDiario = (lidos) => {
    const o = ordenar(lidos);
    return (o.ok ? o.eventos : []).filter((e) => (e.tipo === 'task.iniciada' || e.tipo === 'task.assumida') && e.dados?.task === task);
  };
  let antesDoAppend = 0;
  const conferir = (_candidato, lidos) => {
    const r = situacoesDasDonas({ plano, eventos: lidos, sessao, env: deps.env, so: [task] }).leituras[task];
    if (r === undefined || (r.situacao !== 'morta' && r.situacao !== 'sem_dono')) throw recusa(deps, 'dono_vivo', `a dona de ${task} mudou antes de gravar: espere, sem tocar na task`, { task });
    antesDoAppend = donasNoDiario(lidos).length;
  };
  const evento = deps.gravar(c, plano, 'task.assumida', { task, dono, prova }, conferir);
  const depois = donasNoDiario(deps.lerDiarioEstrito(c.dirEntrega));
  const vencedora = depois[antesDoAppend];
  // o evento é meu pelo que ele diz (a conversa e o processo da dona), nunca por `seq`: duas sessões que gravam juntas em `loop` leem o mesmo `seq`
  const minhaGravada = vencedora !== undefined && vencedora.tipo === 'task.assumida' && vencedora.dados?.dono?.sessao === dono.sessao && vencedora.dados?.dono?.pid === dono.pid;
  if (!minhaGravada) {
    // perdeu: outra sessão gravou antes. O evento que ficou é o último, então ele é desfeito por um evento que devolve a dona à vencedora (nada se apaga)
    if (vencedora !== undefined && vencedora.dados?.dono !== undefined) {
      deps.gravar(c, plano, 'task.assumida', { task, dono: vencedora.dados.dono, prova: vencedora.dados.prova ?? 'processo_morto' });
    }
    throw new Falha('dono_vivo', `outra sessão assumiu ${task} antes desta: a dona é ela; espere, sem tocar na task`, { task });
  }
  // o `ts` sai ANTES da conferência e o append vem depois: outra sessão pode gravar com `ts` maior ANTES do meu append e ficar depois de mim na ordem. Ela já se deu por vencedora (leu antes de mim) e a
  // dona por ordem (a última) é ela: eu não me dou por dona e não devolvo nada (o devolver seria por cima dela)
  if (depois.at(-1) !== vencedora) throw new Falha('dono_vivo', `outra sessão assumiu ${task} ao mesmo tempo que esta: a dona é a última por ordem; espere, sem tocar na task`, { task });
  return { evento, task, entrega: c.entrega, dono: { sessao: dono.sessao }, prova };
}
