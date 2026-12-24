#!/usr/bin/env node
/**
 * GM-10 REQ-POU-2 e GM-32 T16 (REQ-GRD-3) — a pausa do loop pelo CLI.
 *
 *   pausa.mjs                                     só LEITURA: `{pausado, ilegivel, alvo, existentes}` (a forma da 2.7, sem outro campo)
 *   pausa.mjs pausar --motivo <texto> [--entrega <ID>] [--sessao <id>]
 *   pausa.mjs retomar [--motivo <texto>] [--entrega <ID>] [--sessao <id>]
 *
 * O autor que o CLI grava em `.harness/PAUSAR` (`{autor, motivo, em}`) é SEMPRE `orquestrador`; `dono` só sai do mod e do hook de prompt humano
 * (`pausa-dono.mjs`). Por isso o CLI nunca desfaz nem troca a pausa do dono: `pausar` sobre pausa que não é do orquestrador (do dono, sem autor, ilegível,
 * link, diretório ou antiga) não reescreve o arquivo e responde "já pausado pelo dono"; `retomar` sobre ela recusa `pausa_do_dono`. Com 2 raízes
 * (worktree e principal), uma do dono basta: nenhuma é removida. Os verbos moram em `lib/pausa.mjs`; este arquivo não escreve nada.
 * Escrita e retirada se confirmam relendo; o que não se confirma sai rc 1 ("não está pausado" / "continua pausado").
 *
 * Usa as mesmas funções da guarda (`dist/guarda.js`): o que este CLI chama de "pausado" é o que a guarda nega.
 * Saída: uma linha JSON. Sai 0 com raiz resolvida, 2 fora de repositório, 1 em recusa ou falha confirmada. Qualquer outra falha (guarda.js ausente,
 * erro inesperado) sai ≠ 0 e ≠ 2, sem JSON: dado ausente ou ferramenta falhando nunca vira "não pausado".
 *
 * Limite medido: `CLAUDE_PROJECT_DIR` não chega ao Bash, então parte do cwd; com `cd` para outro repositório, `alvo` aponta
 * esse repositório (o comando manda parar quando `alvo` não é o da sessão).
 */
import { criarPausa, estadoDaPausa, motivoValido, registrarNoDiario, removerPausas } from '../lib/pausa.mjs';
import { existePausar, lerPausa } from '../lib/pausa.mjs';

const ENTREGA_RE = /^[A-Z]+-\d+$/;
const SESSAO_RE = /^[A-Za-z0-9._-]{1,128}$/;
const SESSAO_PADRAO = 'loop';

const dizer = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);

function ler() {
  const e = estadoDaPausa(process.cwd());
  dizer({ pausado: e.ilegivel || e.existentes.length > 0, ilegivel: e.ilegivel, alvo: e.alvo, existentes: e.existentes });
  process.exit(e.raizes.length ? 0 : 2);
}

/** `--motivo x --entrega Y --sessao z`: só estas 3 opções, cada uma 1 vez e com valor. `null` com o motivo da recusa. */
function opcoes(args) {
  const o = {};
  for (let i = 0; i < args.length; i += 2) {
    const nome = args[i];
    if (!['--motivo', '--entrega', '--sessao'].includes(nome)) return { erro: 'argumento_invalido', mensagem: `argumento inesperado: ${JSON.stringify(nome)}` };
    const chave = nome.slice(2);
    if (Object.hasOwn(o, chave)) return { erro: 'argumento_invalido', mensagem: `${nome} repetido` };
    if (i + 1 >= args.length) {
      if (chave === 'motivo') { o.motivo = undefined; continue; }
      return { erro: 'argumento_invalido', mensagem: `${nome} sem valor` };
    }
    o[chave] = args[i + 1];
  }
  return { o };
}

const recusar = (erro, mensagem, extra = {}, rc = 1) => { dizer({ ok: false, erro, mensagem, ...extra }); process.exit(rc); };

async function diario(cwd, o, tipo, dados) {
  const r = await registrarNoDiario(cwd, { entrega: o.entrega, sessao: o.sessao ?? SESSAO_PADRAO, tipo, dados });
  return r.ok ? { diario: true } : { diario: false, aviso: `o diário não gravou ${tipo}: ${r.motivo}` };
}

async function pausar(o) {
  if (!motivoValido(o.motivo)) recusar('motivo_invalido', `--motivo é obrigatório: uma linha, até 300 caracteres; nada foi gravado`);
  const e = estadoDaPausa(process.cwd());
  if (e.raizes.length === 0) recusar('fora_de_repositorio', 'fora de repositório: nada alterado', { pausado: false }, 2);
  if (e.ilegivel) recusar('principal_desconhecido', 'pausado: o ponteiro da worktree está ilegível e o principal é desconhecido; nada foi gravado', { pausado: true, alvo: null });
  if (e.existentes.length > 0) {
    dizer({ ok: true, pausado: true, autor: e.autor, alvo: e.alvo, existentes: e.existentes, mensagem: `já pausado pelo ${e.autor}; o arquivo não foi alterado` });
    return;
  }
  try {
    criarPausa(e.alvo, { autor: 'orquestrador', motivo: o.motivo });
  } catch (err) {
    recusar('nao_gravou', `não está pausado: não consegui gravar .harness/PAUSAR em ${e.alvo} (${err.code ?? err.message})`, { pausado: false, alvo: e.alvo });
  }
  const depois = estadoDaPausa(process.cwd());
  if (!existePausar(e.alvo)) recusar('nao_confirmou', `não está pausado: .harness/PAUSAR não apareceu em ${e.alvo}`, { pausado: false, alvo: e.alvo });
  const autor = lerPausa(e.alvo).autor;
  const gravou = depois.existentes.includes(e.alvo) && autor === 'orquestrador';
  if (!gravou) {
    // algo apareceu antes da gravação (`wx` não troca): vale o que a guarda lê agora
    dizer({ ok: true, pausado: true, autor: depois.autor, alvo: e.alvo, existentes: depois.existentes, mensagem: `já pausado pelo ${depois.autor}; o arquivo não foi alterado` });
    return;
  }
  const d = await diario(process.cwd(), o, 'pausa.declarada', { estado: 'pausado', motivo: o.motivo });
  dizer({ ok: true, pausado: true, autor: 'orquestrador', alvo: e.alvo, existentes: depois.existentes, mensagem: `pausado em ${e.alvo}/.harness/PAUSAR (autor orquestrador)`, ...d });
}

async function retomar(o) {
  if (o.motivo !== undefined && !motivoValido(o.motivo)) recusar('motivo_invalido', '--motivo: uma linha, até 300 caracteres; nada foi removido');
  const motivo = o.motivo ?? 'retomado pelo orquestrador';
  const e = estadoDaPausa(process.cwd());
  if (e.raizes.length === 0) recusar('fora_de_repositorio', 'fora de repositório: nada alterado', { pausado: false }, 2);
  if (e.ilegivel) recusar('principal_desconhecido', 'continua pausado: o ponteiro da worktree está ilegível e o principal é desconhecido; nada foi removido', { pausado: true, alvo: null });
  if (e.existentes.length === 0) {
    dizer({ ok: true, pausado: false, alvo: e.alvo, existentes: [], mensagem: 'não estava pausado; nada foi alterado' });
    return;
  }
  if (e.autor !== 'orquestrador') {
    recusar('pausa_do_dono', 'a pausa é do dono (ou sem autor, ilegível ou antiga): só o dono retoma, com /gabarito retomar; nada foi removido', { pausado: true, alvo: e.alvo, existentes: e.existentes });
  }
  const falhas = removerPausas(e.existentes);
  const depois = estadoDaPausa(process.cwd());
  if (falhas.length > 0 || depois.existentes.length > 0) {
    recusar('nao_removeu', `continua pausado: não consegui remover .harness/PAUSAR em ${(falhas.length ? falhas : depois.existentes).join(', ')}`, { pausado: true, alvo: e.alvo, existentes: depois.existentes });
  }
  const d = await diario(process.cwd(), o, 'pausa.declarada', { estado: 'retomado', motivo });
  dizer({ ok: true, pausado: false, alvo: e.alvo, existentes: [], mensagem: 'retomado: .harness/PAUSAR removido (nada foi reaberto: task em voo segue em voo)', ...d });
}

const [verbo, ...resto] = process.argv.slice(2);
if (verbo === undefined) ler();
if (verbo !== 'pausar' && verbo !== 'retomar') recusar('argumento_invalido', `verbo ${JSON.stringify(verbo)}: esperado pausar ou retomar (sem argumento só lê); nada foi alterado`);
const { o, erro, mensagem } = opcoes(resto);
if (erro !== undefined) recusar(erro, `${mensagem}; nada foi alterado`);
if (o.entrega !== undefined && !ENTREGA_RE.test(o.entrega)) recusar('entrega_invalida', `--entrega ${JSON.stringify(o.entrega)} fora da forma ${ENTREGA_RE}; nada foi alterado`);
if (o.sessao !== undefined && !SESSAO_RE.test(o.sessao)) recusar('argumento_invalido', `--sessao fora da forma ${SESSAO_RE}; nada foi alterado`);
await (verbo === 'pausar' ? pausar(o) : retomar(o));
