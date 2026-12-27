#!/usr/bin/env node
/**
 * Hook `UserPromptExpansion` do comando humano `/gabarito-mestre:liberar <task>` (REQ-LOOP-2, spec r12; spike A1, 2.1.318).
 *
 * É o único caminho do DONO: o único que grava `task.reaberta {origem:"dono"}` e tira uma task do teto de rodadas por decisão humana. O outro
 * caminho para fora do teto é o da Sombra (GM-14 T36, FIEL-15): `loop.mjs liberar <task> --origem sombra --hash <h>`, sem limite numérico
 * (GM-15 T36: a Sombra libera quando o progresso medido sustenta, 2 abordagens novas sem convergir e gasto acima do limite de orçamento (`freioDaLiberacao`) passam ao dono) e só com `sombra.libera_teto: true` em origin;
 * grava `origem:"sombra"`, nunca `dono`. O modelo não chega aqui: a skill tem
 * `disable-model-invocation: true` (a chamada via `Skill` é recusada e não dispara este hook). Adaptador fino: a regra e a gravação
 * são de `liberarTeto` em `loop.mjs`.
 *
 * Decisão, na ordem:
 *   stdin ausente, não JSON ou não objeto ... block (não dá para saber que o comando não é o nosso)
 *   `command_name` diferente do comando ..... sai 0 calado, sem efeito (outro comando não é problema deste hook)
 *   `agent_id` presente (subagent) ........... block
 *   sessão de vaga sem posse (a cópia) ...... block (GM-27 T3, REQ-SEG-1: `podeTrabalhar`; sem token nada muda)
 *   `command_args` fora de ID_RE ............. block (vazio, espaço, caminho, metacaractere)
 *   `liberarTeto` com ok:false ............... block com `erro` e `mensagem`, nada gravado
 *   `liberarTeto` com ok:true ................ sai 0 com `systemMessage`; só com o evento gravado e relido (teto: `pendente`, rodada 0; órfã, GM-23 T5: o destino da retomada, rodada mantida, e o aviso do agente vivo;
 *                                              dona sem processo legível, GM-32 T39: o destino da retomada e a ordem de encerrar a sessão antiga e os agentes dela; só em sessão interativa, lida pelo `ps`)
 * Falha do próprio hook (exceção, `loop.mjs` ou `dist/` ausente) também vira block. Sai sempre 0: o bloqueio é o JSON, e
 * `onFailure: block` em hooks.json cobre crash e timeout.
 *
 * O repositório vem do `cwd` do stdin (nunca de variável de ambiente: o teste e o TUI veem o mesmo caminho).
 * Limite declarado (Q14): sob o mesmo usuário de SO, `node -e` com `diario.append`, `claude -p '/gabarito-mestre:liberar T1'` aninhado
 * ou JSON falso neste script gravam um evento válido; o núcleo não distingue. O Stop em `concluir` lista as liberações ao dono.
 */
import { readFileSync } from 'node:fs';
import { ehEntrypoint } from '../lib/cli.mjs';

const COMANDO = 'gabarito-mestre:liberar';
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
const SESSAO_RE = /^[A-Za-z0-9._-]{1,128}$/;
const SESSAO_PADRAO = 'dono';

const bloquear = (reason) => ({ decision: 'block', reason: `Liberação recusada: ${reason}` });

/** GM-27 T3 (REQ-SEG-1): sessão de vaga sem posse (a cópia) não grava. Sem token `true`, sem tocar o disco; com token, `vaga.js` que não carrega ou que lança nega. */
async function podeTrabalharNaVaga() {
  const t = process.env.GABARITO_VAGA_TOKEN;
  if (typeof t !== 'string' || t.trim() === '') return true;
  try { return (await import('../dist/vaga.js')).podeTrabalhar(process.env) === true; } catch { return false; }
}
const SEM_POSSE = 'sessão de vaga sem posse: só a dona da vaga grava; nada foi gravado';

/**
 * GM-32 T39 (REQ-DNO-1): a leitura de que esta sessão é `claude -p`, como função que só se chama no caso da dona sem processo legível (o teto e a órfã não pagam o `ps`).
 * `lib/sessao-p.mjs` que não carrega ou que lança vira `{erro}`, nunca `{p:false}`. `deps.sessaoP` (só o teste) a troca.
 */
async function leituraDoP(deps) {
  if (Object.hasOwn(deps, 'sessaoP')) return deps.sessaoP;
  try {
    const { sessaoComP } = await import('../lib/sessao-p.mjs');
    return () => { try { return sessaoComP(process.env); } catch (e) { return { erro: `leitura do processo falhou (${e instanceof Error ? e.message : String(e)})` }; } };
  } catch (e) {
    return { erro: `lib/sessao-p.mjs não carregou (${e instanceof Error ? e.message : String(e)})` };
  }
}

/** Núcleo puro de decisão: devolve o objeto a imprimir, ou `null` para silêncio. Nunca lança. `deps.sessaoP`: só o teste. */
export async function decidir(texto, cwdProcesso = process.cwd(), deps = {}) {
  try {
    if (texto === null || String(texto).trim() === '') return bloquear('stdin do hook ausente; nada foi gravado');
    let o;
    try { o = JSON.parse(texto); } catch { return bloquear('stdin do hook não é JSON; nada foi gravado'); }
    if (o === null || typeof o !== 'object' || Array.isArray(o)) return bloquear('stdin do hook não é um objeto JSON; nada foi gravado');
    if (o.command_name !== COMANDO) return null;
    if (Object.hasOwn(o, 'agent_id')) return bloquear('pedido de subagent (agent_id presente): só o dono libera, digitando o comando; nada foi gravado');
    if (!(await podeTrabalharNaVaga())) return bloquear(SEM_POSSE);
    const task = o.command_args;
    if (typeof task !== 'string' || !ID_RE.test(task)) {
      return bloquear(`argumento ${JSON.stringify(task)} não é um id de task (uso: /${COMANDO} <task>); nada foi gravado`);
    }
    const sessao = typeof o.session_id === 'string' && SESSAO_RE.test(o.session_id) ? o.session_id : SESSAO_PADRAO;
    const cwd = typeof o.cwd === 'string' && o.cwd !== '' ? o.cwd : cwdProcesso;
    const { liberarTeto } = await import('./loop.mjs');
    const r = liberarTeto(cwd, task, sessao, await leituraDoP(deps));
    if (r.ok === true) {
      // GM-32 T39 (REQ-DNO-1): a dona sem processo legível, confirmada pelo dono. O diário não sabe da sessão antiga nem dos agentes dela: quem os encerra é o dono.
      if (r.dona_ilegivel === true) {
        const antiga = /^[A-Za-z0-9._-]{1,128}$/.test(String(r.dona)) ? ` (${r.dona})` : '';
        return { systemMessage: `Task ${r.task} liberada pelo dono (entrega ${r.entrega}): a dona dela não tinha processo legível; volta a ${r.estado}, rodada mantida. Encerre a sessão antiga${antiga} e os agentes dela antes de seguir: o diário não sabe deles e um agente atrasado pode gravar por cima.` };
      }
      // GM-23 T5 (REQ-TETO-4, N4): a órfã volta ao destino da retomada com a rodada mantida; o hook não sabe dos agentes vivos, então a mensagem passa ao dono a conferência deles.
      if (r.orfa === true) {
        return { systemMessage: `Task ${r.task} liberada da órfã pelo dono (entrega ${r.entrega}): volta a ${r.estado}, rodada mantida. Se ainda há agente desta task vivo, pare-o: o diário não sabe dos agentes e um agente atrasado pode gravar por cima.` };
      }
      // GM-36 T4 (REQ-TET-3): o total de reprovações da vida da task, só quando há ciclo anterior (o 1º teto responde como antes); só informação
      // (no teto há 2 reprovações do ciclo que acaba, mais as de ciclo anterior: nunca 1)
      const total = typeof r.reprovacoes === 'number' ? `; ${r.reprovacoes} reprovações no total` : '';
      return { systemMessage: `Task ${r.task} liberada do teto de rodadas pelo dono (entrega ${r.entrega}): recomeça em ${r.estado}, rodada 0${total}.` };
    }
    return bloquear(`${r.erro}: ${r.mensagem}`);
  } catch (e) {
    return bloquear(`o hook falhou (${e instanceof Error ? e.message : String(e)}); nada foi gravado`);
  }
}

async function principal() {
  let texto = null;
  try { texto = readFileSync(0, 'utf8'); } catch { /* stdin ausente */ }
  const saida = await decidir(texto);
  if (saida !== null) process.stdout.write(`${JSON.stringify(saida)}\n`);
  process.exitCode = 0;
}

if (ehEntrypoint(import.meta.url)) await principal();
