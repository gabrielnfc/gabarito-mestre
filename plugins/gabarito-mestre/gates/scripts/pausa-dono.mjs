#!/usr/bin/env node
/**
 * Hook `UserPromptExpansion` do comando humano `/gabarito pausar|retomar` (GM-32 T16, REQ-GRD-3, REQ-SEG-1; molde: `liberar-teto.mjs`).
 *
 * É a pausa do DONO sem o mod: grava `.harness/PAUSAR` com o autor `dono` (o CLI `pausa.mjs` grava `orquestrador`) e o `loop.pausa` no diário, como o mod.
 * O modelo não chega aqui: `commands/gabarito.md` tem `disable-model-invocation: true`; o modelo pausa e retoma pelo CLI, que nunca desfaz a pausa do dono.
 * Adaptador fino: a leitura, a gravação e a retirada são de `lib/pausa.mjs` (as mesmas funções da guarda).
 *
 * Decisão, na ordem:
 *   stdin ausente, não JSON ou não objeto ... block (não dá para saber que o comando não é o nosso)
 *   `command_name` diferente do comando ..... sai 0 calado
 *   `command_args` diferente de `pausar` e `retomar` (aparado) ... sai 0 calado (`painel …` e o resto são do mod e do texto do comando)
 *   `agent_id` presente (subagent) ........... block, qualquer valor
 *   sessão de vaga sem posse (a cópia) ...... block
 *   sessão `-p` ou que não se lê ............. block, indicando o mod e a sessão interativa (`lib/sessao-p.mjs`: `-p`/`--print` em qualquer posição do argv)
 *   principal da worktree ilegível .......... block, nada gravado nem removido
 *   `pausar` .... cria (ou, sobre a do orquestrador, troca por) `{autor: "dono", motivo, em}`; sobre a do dono não reescreve. Relê: não confirmou ⇒ block
 *   `retomar` ... remove a de TODA raiz, qualquer autor (o dono desfaz o que for); relê: continua ⇒ block
 * Falha do próprio hook (exceção, `dist/` ausente) vira block. Sai sempre 0: o bloqueio é o JSON, e `onFailure: block` em hooks.json cobre crash e timeout.
 * Limite declarado (Q14): sob o mesmo usuário de SO, `node -e` com este script e um JSON falso grava a mesma pausa; o núcleo não distingue.
 * Retomar NÃO reabre task nenhuma: quem recomeça é o texto do comando (sem mod) ou o mod.
 */
import { readFileSync } from 'node:fs';
import { ehEntrypoint } from '../lib/cli.mjs';

const COMANDO = 'gabarito-mestre:gabarito';
const SESSAO_RE = /^[A-Za-z0-9._-]{1,128}$/;
const SESSAO_PADRAO = 'dono';
const MOTIVO = 'pausado pelo dono';

const bloquear = (reason) => ({ decision: 'block', reason: `Pausa recusada: ${reason}` });
const MSG_P = 'a sessão é `claude -p` (ou o argumento do processo não se lê): só uma sessão interativa pausa ou retoma. Abra uma, ou use o mod; nada foi alterado';

/** Sessão de vaga sem posse (a cópia) não grava. Sem token `true`, sem tocar o disco. */
async function podeTrabalharNaVaga() {
  const t = process.env.GABARITO_VAGA_TOKEN;
  if (typeof t !== 'string' || t.trim() === '') return true;
  try { return (await import('../dist/vaga.js')).podeTrabalhar(process.env) === true; } catch { return false; }
}

/** Núcleo puro de decisão: devolve o objeto a imprimir, ou `null` para silêncio. Nunca lança. */
export async function decidir(texto, cwdProcesso = process.cwd()) {
  try {
    if (texto === null || String(texto).trim() === '') return bloquear('stdin do hook ausente; nada foi alterado');
    let o;
    try { o = JSON.parse(texto); } catch { return bloquear('stdin do hook não é JSON; nada foi alterado'); }
    if (o === null || typeof o !== 'object' || Array.isArray(o)) return bloquear('stdin do hook não é um objeto JSON; nada foi alterado');
    if (o.command_name !== COMANDO) return null;
    const verbo = typeof o.command_args === 'string' ? o.command_args.trim() : '';
    if (verbo !== 'pausar' && verbo !== 'retomar') return null;
    if (Object.hasOwn(o, 'agent_id')) return bloquear('pedido de subagent (agent_id presente): só o dono pausa ou retoma, digitando o comando; nada foi alterado');
    if (!(await podeTrabalharNaVaga())) return bloquear('sessão de vaga sem posse: só a dona da vaga grava; nada foi alterado');

    const { sessaoComP } = await import('../lib/sessao-p.mjs');
    const s = sessaoComP(process.env);
    if (s.erro !== undefined || s.p !== false) return bloquear(`${MSG_P}${s.erro !== undefined ? ` (${s.erro})` : ''}`);

    const lib = await import('../lib/pausa.mjs');
    const cwd = typeof o.cwd === 'string' && o.cwd !== '' ? o.cwd : cwdProcesso;
    const sessao = typeof o.session_id === 'string' && SESSAO_RE.test(o.session_id) ? o.session_id : SESSAO_PADRAO;
    const e = lib.estadoDaPausa(cwd);
    if (e.raizes.length === 0) return bloquear('fora de repositório; nada foi alterado');
    if (e.ilegivel) return bloquear('o ponteiro da worktree está ilegível e o principal é desconhecido (a pausa, se houver, continua); nada foi alterado');

    const registrar = async (estado) => {
      const r = await lib.registrarNoDiario(cwd, { sessao, tipo: 'loop.pausa', dados: { estado } });
      return r.ok ? '' : ` O diário não gravou loop.pausa (${r.motivo}).`;
    };

    if (verbo === 'pausar') {
      if (e.existentes.length > 0 && e.autor === 'dono') return { systemMessage: `Já pausado pelo dono (${e.existentes.join(', ')}); o arquivo não foi alterado.` };
      if (e.existentes.length > 0) {
        // a do orquestrador (todas): o dono assume; o que não é arquivo comum é do dono e já vale
        for (const r of e.existentes) lib.trocarPorPausaDoDono(r, { motivo: MOTIVO });
      } else {
        lib.criarPausa(e.alvo, { autor: 'dono', motivo: MOTIVO });
      }
      const depois = lib.estadoDaPausa(cwd);
      if (depois.existentes.length === 0 || depois.autor !== 'dono') return bloquear(`não está pausado: não consegui gravar .harness/PAUSAR (autor dono) em ${e.alvo}`);
      return { systemMessage: `Pausado: .harness/PAUSAR gravado em ${e.alvo} (autor dono); nenhum despacho novo. /gabarito retomar continua.${await registrar('pausado')}` };
    }

    if (e.existentes.length === 0) return { systemMessage: 'Não estava pausado: .harness/PAUSAR não existe. Nada foi alterado.' };
    const falhas = lib.removerPausas(e.existentes);
    const depois = lib.estadoDaPausa(cwd);
    if (falhas.length > 0 || depois.existentes.length > 0) return bloquear(`continua pausado: não consegui remover .harness/PAUSAR em ${(falhas.length ? falhas : depois.existentes).join(', ')}`);
    return { systemMessage: `Retomado: .harness/PAUSAR removido de ${e.existentes.join(', ')}. Nada foi reaberto: task em voo segue em voo.${await registrar('retomado')}` };
  } catch (e) {
    return bloquear(`o hook falhou (${e instanceof Error ? e.message : String(e)}); nada foi alterado`);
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
