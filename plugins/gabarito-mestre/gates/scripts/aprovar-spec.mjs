#!/usr/bin/env node
/**
 * Hook `UserPromptExpansion` do comando humano `/gabarito-mestre:aprovar` (E4, REQ-PNL-8, GM-12).
 *
 * É o único caminho que grava `spec.aprovada {spec, sha256}`. O modelo não chega aqui: a skill tem `disable-model-invocation: true` (a
 * chamada via `Skill` é recusada e não dispara este hook). Adaptador fino, no desenho de `liberar-teto.mjs`: a regra e a gravação são de
 * `aprovarSpec` em `loop.mjs`.
 *
 * Decisão, na ordem:
 *   stdin ausente, não JSON ou não objeto ... block (não dá para saber que o comando não é o nosso)
 *   `command_name` diferente do comando ..... sai 0 calado, sem efeito (outro comando não é problema deste hook)
 *   `agent_id` presente (subagent) ........... block, qualquer valor
 *   sessão de vaga sem posse (a cópia) ...... block (GM-27 T3, REQ-SEG-1: `podeTrabalhar`; sem token nada muda)
 *   `command_args` vazio ou só espaço ........ a entrega da branch do checkout da sessão (como antes da issue #41)
 *   `command_args` = 1 token `ENTREGA_RE` .... essa entrega (issue #41): plano e diário da raiz principal, spec do checkout onde a branch dela está
 *   `command_args` com outra forma ........... block: mais de um token, caminho ou id fora da forma nunca é ignorado em silêncio
 *   `aprovarSpec` com ok:false ............... block com `erro` e `mensagem`; COM argumento, mais `[entrega … · spec … (lida de <checkout>) · sha256 …]`; nada gravado
 *   `aprovarSpec` com ok:true ................ sai 0 com `systemMessage` (COM argumento, no formato `[…]`); só com o evento gravado e relido
 * Sem argumento, ok e toda recusa têm o texto de `main`, byte a byte (REQ-APV-1).
 * Falha do próprio hook (exceção, `loop.mjs` ou `dist/` ausente) também vira block. Sai sempre 0: o bloqueio é o JSON, e
 * `onFailure: block` em hooks.json cobre crash e timeout.
 *
 * O repositório vem do `cwd` do stdin (nunca de variável de ambiente: o teste e o TUI veem o mesmo caminho).
 * Limite declarado (Q14): sob o mesmo usuário de SO, `node -e` com `diario.append` ou JSON falso neste script gravam um evento válido;
 * o núcleo não distingue.
 */
import { readFileSync } from 'node:fs';
import { ehEntrypoint } from '../lib/cli.mjs';

const COMANDO = 'gabarito-mestre:aprovar';
const SESSAO_RE = /^[A-Za-z0-9._-]{1,128}$/;
const SESSAO_PADRAO = 'dono';
/** A forma de `ENTREGA_RE` de `loop.mjs` (lá não exportada): o id vira diretório. */
const ENTREGA_RE = /^[A-Z]+-\d+$/;

const bloquear = (reason) => ({ decision: 'block', reason: `Aprovação recusada: ${reason}` });

/** GM-27 T3 (REQ-SEG-1): sessão de vaga sem posse (a cópia) não grava. Sem token `true`, sem tocar o disco; com token, `vaga.js` que não carrega ou que lança nega. */
async function podeTrabalharNaVaga() {
  const t = process.env.GABARITO_VAGA_TOKEN;
  if (typeof t !== 'string' || t.trim() === '') return true;
  try { return (await import('../dist/vaga.js')).podeTrabalhar(process.env) === true; } catch { return false; }
}
const SEM_POSSE = 'sessão de vaga sem posse: só a dona da vaga grava; nada foi gravado';

/** Núcleo puro de decisão: devolve o objeto a imprimir, ou `null` para silêncio. Nunca lança. `opcoes.orcamentoMs`: o teto da procura do plano no git, só do processo do hook. */
export async function decidir(texto, cwdProcesso = process.cwd(), opcoes = {}) {
  try {
    if (texto === null || String(texto).trim() === '') return bloquear('stdin do hook ausente; nada foi gravado');
    let o;
    try { o = JSON.parse(texto); } catch { return bloquear('stdin do hook não é JSON; nada foi gravado'); }
    if (o === null || typeof o !== 'object' || Array.isArray(o)) return bloquear('stdin do hook não é um objeto JSON; nada foi gravado');
    if (o.command_name !== COMANDO) return null;
    if (Object.hasOwn(o, 'agent_id')) return bloquear('pedido de subagent (agent_id presente): só o dono aprova a spec, digitando o comando; nada foi gravado');
    if (!(await podeTrabalharNaVaga())) return bloquear(SEM_POSSE);
    const args = o.command_args;
    let entrega;
    if (args !== undefined && args !== null && (typeof args !== 'string' || args.trim() !== '')) {
      if (typeof args !== 'string' || !ENTREGA_RE.test(args.trim())) {
        return bloquear(`/${COMANDO} aceita só a entrega, um token na forma ${ENTREGA_RE} (recebi ${JSON.stringify(args)}); nada foi gravado`);
      }
      entrega = args.trim();
    }
    const sessao = typeof o.session_id === 'string' && SESSAO_RE.test(o.session_id) ? o.session_id : SESSAO_PADRAO;
    const cwd = typeof o.cwd === 'string' && o.cwd !== '' ? o.cwd : cwdProcesso;
    const { aprovarSpec, saidaDoAviso } = await import('./loop.mjs');
    const r = aprovarSpec(cwd, sessao, { orcamentoMs: opcoes.orcamentoMs, ...(entrega === undefined ? {} : { entrega }) });
    // review r1 (issue #41): ok e recusa dizem a entrega, a spec, o checkout ABSOLUTO de onde os bytes vieram e o sha.
    const qual = [
      `entrega ${r.entrega ?? entrega ?? 'não resolvida'}`,
      `spec ${r.spec ?? 'não resolvida'}${typeof r.checkout === 'string' ? ` (lida de ${r.checkout})` : ''}`,
      ...(typeof r.sha256 === 'string' ? [`sha256 ${r.sha256.slice(0, 12)}…`] : []),
    ].join(' · ');
    // REQ-APV-1 (r2): sem argumento, o texto é o de `main`, byte a byte; o `[…]` e o corpo novo de `ja_aprovada` só saem com argumento.
    // GM-37 T8: o git que não disse em que checkout está a entrega (o plano saiu da raiz) aparece no fim, 1 vez, com o que o dono faz; com o git são não há `aviso`
    const comAviso = (texto) => (r.aviso === undefined ? texto : `${texto.replace(/\.$/, '')}. Aviso: ${texto.includes(r.aviso) ? '' : `${r.aviso}; `}${saidaDoAviso(r.ok === true)}.`);
    if (r.ok === true) {
      return { systemMessage: comAviso(entrega === undefined ? `Spec ${r.spec} aprovada pelo dono (sha256 ${r.sha256.slice(0, 12)}…, entrega ${r.entrega}).` : `Spec ${r.spec} aprovada pelo dono [${qual}].`) };
    }
    return bloquear(comAviso(entrega === undefined ? `${r.erro}: ${r.mensagem}` : `${r.erro}: ${r.mensagem} [${qual}]`));
  } catch (e) {
    return bloquear(`o hook falhou (${e instanceof Error ? e.message : String(e)}); nada foi gravado`);
  }
}

/** GM-37 T8: o teto da soma de todo git da procura do plano, só no processo do hook (10 s para tudo): quem importa este módulo segue com o prazo por chamada. */
const ORCAMENTO_DA_PROCURA_MS = 1000;

async function principal() {
  let texto = null;
  try { texto = readFileSync(0, 'utf8'); } catch { /* stdin ausente */ }
  const saida = await decidir(texto, undefined, { orcamentoMs: ORCAMENTO_DA_PROCURA_MS });
  if (saida !== null) process.stdout.write(`${JSON.stringify(saida)}\n`);
  process.exitCode = 0;
}

if (ehEntrypoint(import.meta.url)) await principal();
