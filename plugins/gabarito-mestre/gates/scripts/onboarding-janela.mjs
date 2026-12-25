/**
 * `onboarding.mjs janela --root <d> [--sim]` (GM-34 T3, REQ-TOK-1): a conversa em janela de 1 milhão é limpa em 50 %, 500 mil tokens.
 *
 * São DUAS chaves, e só valem juntas: `autoCompactWindow: 1000000` no topo de `.claude/settings.json` do projeto e `contexto.max_tokens: 500000`
 * em `harness.config.json`. Com 500 mil e sem a janela, o Claude Code compacta perto de 367 mil, antes da limpeza; por isso a ordem é fixa:
 * o settings é gravado primeiro e o `max_tokens` só entra se a janela de 1 milhão vale (nada a segura em `settings.json` nem em
 * `settings.local.json`, topo ou `modelSettings`) e o settings vai para o git. Valor que já existe nunca é trocado.
 * Sem `--sim` só LÊ (`ofertaJanela`). O settings do USUÁRIO nunca é lido nem escrito. A escrita do settings é a mesma de `aplicarDenyGuarda`.
 * Limite declarado: a variável CLAUDE_CODE_AUTO_COMPACT_WINDOW vence o settings; este comando não a lê.
 */

import { join, resolve } from 'node:path';
import { estadoDaJanela, lerJson, ARQUIVOS_JANELA, JANELA_1M, MAX_TOKENS_1M } from '../lib/config.mjs';
import { emendarSettingsProjeto, aplicar, ArquivoInvalido, SETTINGS_FILE, CONFIG_FILE } from './onboarding-config.mjs';
import { Falha } from './onboarding-foco.mjs';

const TIMEOUT_CHECK_IGNORE_MS = 5000;
/** O que vale sem `max_tokens` gravado (`CONTEXTO_PADRAO`, limite-contexto.ts). */
const LIMITE_PADRAO = 200_000;
const mil = (n) => (Number.isInteger(n) && n >= 1000 && n % 1000 === 0 ? `${n / 1000} mil` : String(n));

const PREVIA = `Para a conversa fluir numa janela de 1 milhão de tokens e só ser limpa em 50 % (${mil(MAX_TOKENS_1M)}), o harness grava 2 chaves, que só valem juntas: `
  + `\`autoCompactWindow: ${JANELA_1M}\` em ${SETTINGS_FILE} e \`contexto.max_tokens: ${MAX_TOKENS_1M}\` em ${CONFIG_FILE}. Valor que já existe não é trocado. `
  + `A segunda só entra se a primeira vale, e os dois arquivos vão no mesmo commit.`;

const descreve = (s) => `${s.arquivo} (${s.chave} = ${typeof s.valor === 'number' ? `${mil(s.valor)} (${s.valor})` : JSON.stringify(s.valor)})`;
const motivoDosSeguradores = (segs) => `a janela de 1 milhão não vale: ${segs.map(descreve).join(' e ')} segura${segs.length > 1 ? 'm' : ''} a janela abaixo de 1000000`;

/** Config local: objeto, ou `Falha` se existe e não se lê. */
function lerConfigLocal(raiz) {
  const cfg = lerJson(join(raiz, CONFIG_FILE));
  if (cfg === undefined || (cfg !== null && (typeof cfg !== 'object' || Array.isArray(cfg)))) throw new Falha('config_invalida', `${CONFIG_FILE} ilegível ou não é um objeto JSON; nada foi gravado`);
  return cfg ?? {};
}
const maxTokensDe = (cfg) => (cfg.contexto !== null && typeof cfg.contexto === 'object' && Object.hasOwn(cfg.contexto, 'max_tokens') ? cfg.contexto.max_tokens : undefined);

/** Só lê. → `{ oferecer, texto, arquivos, chaves, seguradores, motivo? }`; nada a gravar ⇒ `oferecer:false`. */
export function ofertaJanela(raiz) {
  const base = resolve(raiz);
  const cfg = lerConfigLocal(base);
  const e = estadoDaJanela(base);
  const max = maxTokensDe(cfg);
  const partes = [PREVIA];
  if (!e.ok) partes.push(`Não consegui ler ${e.erros.map((x) => x.arquivo).join(' e ')}: ${e.erros[0].motivo}. A janela pode entrar, mas o max_tokens não.`);
  else if (e.seguradores.length > 0) partes.push(`Atenção: ${motivoDosSeguradores(e.seguradores)}; por isso o max_tokens não entra e nada disso é trocado.`);
  if (max !== undefined) partes.push(`${CONFIG_FILE} já tem contexto.max_tokens ${JSON.stringify(max)}: fica como está.`);
  if (e.doProjeto !== undefined) partes.push(`${SETTINGS_FILE} já tem autoCompactWindow ${JSON.stringify(e.doProjeto)}: fica como está.`);
  const algo = e.doProjeto === undefined || (max === undefined && e.ok && e.seguradores.length === 0);
  return {
    oferecer: algo,
    ...(algo ? {} : { motivo: 'nada_a_gravar' }),
    texto: partes.join(' '),
    arquivos: [SETTINGS_FILE, CONFIG_FILE],
    chaves: [{ arquivo: SETTINGS_FILE, chave: 'autoCompactWindow', valor: JANELA_1M }, { arquivo: CONFIG_FILE, chave: 'contexto.max_tokens', valor: MAX_TOKENS_1M }],
    seguradores: e.seguradores,
  };
}

/** `rc` do `git check-ignore` em `SETTINGS_FILE`: `'ignorado' | 'nao_ignorado' | { erro }`. */
function ignoradoPeloGit(base, rodar) {
  const ig = rodar('git', ['-C', base, 'check-ignore', '-q', '--', SETTINGS_FILE], { timeoutMs: TIMEOUT_CHECK_IGNORE_MS });
  if (!ig || ig.motivo || (ig.rc !== 0 && ig.rc !== 1)) return { erro: ig?.motivo ?? `código ${ig?.rc}` };
  return ig.rc === 0 ? 'ignorado' : 'nao_ignorado';
}

/**
 * Só com o ok do dono (CLI `--sim`). `rodar(cmd, args, { timeoutMs })` → `{ rc, stdout, stderr, motivo }` é injetado.
 * → `{ ok, settings: {acao, motivo?}, config: {acao: 'gravado'|'ja_existia'|'nao_gravado', motivo?}, limpaEm, gitAdd, frase }`.
 */
export function gravarJanela(raiz, { rodar } = {}) {
  if (typeof rodar !== 'function') throw new Falha('sem_executor', 'gravarJanela exige o executor de processos (rodar); nada foi gravado');
  const base = resolve(raiz);
  const cfg = lerConfigLocal(base);
  const maxAntes = maxTokensDe(cfg);

  // 1) o settings primeiro: a chave só entra se falta no arquivo do projeto; valor existente nunca é trocado
  const s = emendarSettingsProjeto(base, (atual) => (atual !== null && Object.hasOwn(atual, 'autoCompactWindow') ? { igual: true } : { alvo: { ...(atual ?? {}), autoCompactWindow: JANELA_1M } }));
  const settings = s.acao === 'recusado' ? { acao: 'recusado', motivo: s.motivo } : { acao: s.acao };

  // 2) o max_tokens só entra com a janela valendo e o settings indo para o git
  let config;
  if (maxAntes !== undefined) {
    config = { acao: 'ja_existia' };
  } else if (s.acao === 'recusado') {
    config = { acao: 'nao_gravado', motivo: `${SETTINGS_FILE} não foi gravado (${s.motivo}); sem a janela de 1 milhão o max_tokens de ${mil(MAX_TOKENS_1M)} não vale` };
  } else {
    const e = estadoDaJanela(base);
    const ig = ignoradoPeloGit(base, rodar);
    if (!e.ok) config = { acao: 'nao_gravado', motivo: `não consegui ler ${e.erros.map((x) => x.arquivo).join(' e ')} (${e.erros[0].motivo}); sem saber se a janela de 1 milhão vale, o max_tokens não entra` };
    else if (e.seguradores.length > 0) config = { acao: 'nao_gravado', motivo: motivoDosSeguradores(e.seguradores) };
    else if (ig === 'ignorado') config = { acao: 'nao_gravado', motivo: `${SETTINGS_FILE} é ignorado pelo git: a janela de 1 milhão não iria para o repositório, e o max_tokens de ${mil(MAX_TOKENS_1M)} ficaria sem ela` };
    else if (ig !== 'nao_ignorado') config = { acao: 'nao_gravado', motivo: `não consegui conferir se ${SETTINGS_FILE} é ignorado pelo git (${ig.erro}); o max_tokens não entra` };
    else {
      try {
        aplicar(base, 'contexto', { max_tokens: MAX_TOKENS_1M });
        config = { acao: 'gravado' };
      } catch (err) {
        if (!(err instanceof ArquivoInvalido)) throw err;
        throw new Falha('config_invalida', String(err.message).split('\n')[0]);
      }
    }
  }

  // 3) o que resulta, lido de volta
  const depois = estadoDaJanela(base);
  const max = maxAntes ?? (config.acao === 'gravado' ? MAX_TOKENS_1M : undefined);
  let limpaEm = null;
  if (depois.ok) limpaEm = depois.vale ? Math.min(max ?? LIMITE_PADRAO, JANELA_1M / 2) : (max ?? LIMITE_PADRAO);
  const partes = [];
  if (settings.acao === 'recusado') partes.push(`Não gravei ${SETTINGS_FILE}: ${settings.motivo}.`);
  else if (settings.acao === 'igual') partes.push(`${SETTINGS_FILE} já tinha a janela; nada mudou ali.`);
  else partes.push(`${SETTINGS_FILE} ${settings.acao === 'criado' ? 'criado' : 'atualizado'} com autoCompactWindow ${JANELA_1M}.`);
  if (config.acao === 'gravado') partes.push(`${CONFIG_FILE} ganhou contexto.max_tokens ${MAX_TOKENS_1M}.`);
  else if (config.acao === 'ja_existia') partes.push(`${CONFIG_FILE} já tinha contexto.max_tokens ${JSON.stringify(maxAntes)}: não mudei.`);
  else partes.push(`Não gravei contexto.max_tokens: ${config.motivo}.`);
  if (limpaEm !== null) partes.push(`A conversa passa a ser limpa em ${mil(limpaEm)} tokens${depois.vale && max === undefined ? ' (o limite padrão)' : ''}.`);
  else partes.push('Não sei em quantos tokens a conversa é limpa, porque não consegui ler o settings do projeto.');
  if (maxAntes !== undefined && !depois.janelaGravada) partes.push('Atenção: o max_tokens está gravado e a janela de 1 milhão não: o Claude Code compacta perto de 367 mil, antes da limpeza.');

  const escritos = [];
  const settingsEscrito = settings.acao === 'criado' || settings.acao === 'emendado';
  const configEscrita = config.acao === 'gravado';
  const parCompleto = depois.vale && (maxAntes !== undefined || configEscrita);
  if (parCompleto && (settingsEscrito || configEscrita)) escritos.push(SETTINGS_FILE, CONFIG_FILE);
  else {
    if (settingsEscrito && config.motivo === undefined) escritos.push(SETTINGS_FILE);
    if (configEscrita) escritos.push(CONFIG_FILE);
  }
  const gitAdd = escritos.length > 0 ? `git add ${escritos.join(' ')}` : null;
  if (gitAdd !== null && parCompleto) partes.push(`Coloque os dois arquivos no mesmo commit: uma sem a outra não vale. ${ARQUIVOS_JANELA.local} é só seu e fica de fora.`);
  return { ok: true, settings, config, limpaEm, gitAdd, frase: partes.join(' ') };
}
