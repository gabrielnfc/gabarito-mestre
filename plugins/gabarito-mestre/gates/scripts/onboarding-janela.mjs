/**
 * `onboarding.mjs janela --root <d> [--sim]` (GM-34 T3, REQ-TOK-1): a conversa em janela de 1 milhão é limpa em 50 %, 500 mil tokens.
 *
 * São DUAS chaves, e só valem juntas: `autoCompactWindow: 1000000` no topo de `.claude/settings.json` do projeto e `contexto.max_tokens: 500000`
 * em `harness.config.json`. Com 500 mil e sem a janela, o Claude Code compacta perto de 367 mil, antes da limpeza; por isso a ordem é fixa:
 * o settings é gravado primeiro e o `max_tokens` só entra se a janela de 1 milhão vale PARA QUEM CLONA e o settings vai para o git.
 * Quem decide isso, e quem diz o que resulta, é `estadoDaJanela` (lib/config.mjs), a mesma resposta que o cartão da sessão lê; este arquivo só a formata.
 * Valor que já existe nunca é trocado. Sem `--sim` só LÊ (`ofertaJanela`). O settings do USUÁRIO nunca é lido nem escrito.
 * A escrita é a mesma da guarda (`emendarJsonDoProjeto`). Limite declarado: a variável CLAUDE_CODE_AUTO_COMPACT_WINDOW vence o settings; este comando não a lê.
 */

import { resolve } from 'node:path';
import { estadoDaJanela, escreverJanela, escreverMaxTokens, mil, ARQUIVOS_JANELA, JANELA_1M, MAX_TOKENS_1M } from '../lib/config.mjs';
import { SETTINGS_FILE, CONFIG_FILE } from './onboarding-config.mjs';
import { Falha } from './onboarding-foco.mjs';

const PRAZO_GIT_MS = 3000;

const PREVIA = `Para a limpeza da conversa ficar em 50 % (${mil(MAX_TOKENS_1M)}) numa janela de 1 milhão de tokens, o harness usa 2 chaves, que só valem juntas: `
  + `\`autoCompactWindow: ${JANELA_1M}\` em ${SETTINGS_FILE} e \`contexto.max_tokens: ${MAX_TOKENS_1M}\` em ${CONFIG_FILE}. Valor que já existe não é trocado. `
  + `A segunda só entra se a primeira vale para quem clona o repositório, e os dois arquivos vão no mesmo commit.`;

/** Recusa antes de qualquer gravação: `harness.config.json` que o comando não sabe emendar. */
function recusarConfig(e) {
  if (e.config.recusa !== null) throw new Falha('config_invalida', `${e.config.recusa}; nada foi gravado`);
}

/** Só lê. → `{ oferecer, texto, arquivos, chaves, seguradores, resultado, motivo? }`; nada a gravar ⇒ `oferecer:false`. */
export function ofertaJanela(raiz, { rodar } = {}) {
  const e = estadoDaJanela(resolve(raiz), { rodar });
  recusarConfig(e);
  const partes = [PREVIA];
  if (e.bloqueio !== null) partes.push(`Atenção: ${e.bloqueio.motivo}.`);
  if (e.config.max !== undefined) partes.push(`${CONFIG_FILE} já tem contexto.max_tokens ${JSON.stringify(e.config.max)}: fica como está.`);
  if (e.janelaNoProjeto) partes.push(`${SETTINGS_FILE} já tem autoCompactWindow ${JSON.stringify(e.doProjeto)}: fica como está.`);
  const algo = e.gravaria.settings || e.gravaria.max;
  partes.push(`${algo ? 'Com o sim' : 'Hoje'}: ${e.previsto.frase}`);
  return {
    oferecer: algo,
    ...(algo ? {} : { motivo: 'nada_a_gravar' }),
    texto: partes.join(' '),
    arquivos: [SETTINGS_FILE, CONFIG_FILE],
    chaves: [{ arquivo: SETTINGS_FILE, chave: 'autoCompactWindow', valor: JANELA_1M }, { arquivo: CONFIG_FILE, chave: 'contexto.max_tokens', valor: MAX_TOKENS_1M }],
    seguradores: e.seguradores,
    resultado: e.previsto,
  };
}

/**
 * O `git add` que a saída entrega, conferido arquivo a arquivo com o próprio git (`--dry-run`). Arquivo rastreado dentro de pasta ignorada só passa com `-f`, que aqui
 * não força nada novo: só entra quem já é rastreado. O harness.config.json nunca vai sem o settings: seria o max_tokens sem a janela. → `{ comando, arquivos }`; comando null = nada a entregar.
 */
function montarGitAdd(raiz, candidatos, rodar) {
  const git = (...args) => rodar('git', ['-C', raiz, ...args], { timeoutMs: PRAZO_GIT_MS })?.rc === 0;
  const arquivos = [];
  let forcar = false;
  for (const rel of candidatos) {
    if (git('add', '--dry-run', '--', rel)) arquivos.push(rel);
    else if (git('ls-files', '--error-unmatch', '--', rel) && git('add', '-f', '--dry-run', '--', rel)) {
      arquivos.push(rel);
      forcar = true;
    }
  }
  if (!arquivos.includes(SETTINGS_FILE)) return { comando: null, arquivos: [] };
  return { comando: `git add ${forcar ? '-f ' : ''}${arquivos.join(' ')}`, arquivos };
}

/**
 * Só com o ok do dono (CLI `--sim`). `rodar(cmd, args, { timeoutMs })` → `{ rc, stdout, stderr, motivo }` é injetado.
 * → `{ ok, settings: {acao, motivo?}, config: {acao: 'gravado'|'ja_existia'|'nao_gravado', motivo?}, resultado, limpaEm, gitAdd, frase }`.
 */
export function gravarJanela(raiz, { rodar } = {}) {
  if (typeof rodar !== 'function') throw new Falha('sem_executor', 'gravarJanela exige o executor de processos (rodar); nada foi gravado');
  const base = resolve(raiz);
  const antes = estadoDaJanela(base, { rodar });
  recusarConfig(antes);

  // 1) o settings primeiro
  const settings = escreverJanela(base);

  // 2) o max_tokens só entra se, lido de novo depois do settings, nada bloqueia (a mesma resposta que o cartão lê)
  let config;
  if (antes.config.max !== undefined) config = { acao: 'ja_existia' };
  else {
    const { bloqueio } = estadoDaJanela(base, { rodar });
    if (bloqueio !== null) config = { acao: 'nao_gravado', motivo: bloqueio.motivo };
    else {
      const c = escreverMaxTokens(base);
      config = c.acao === 'recusado' ? { acao: 'nao_gravado', motivo: `${CONFIG_FILE}: ${c.motivo}` } : { acao: 'gravado' };
    }
  }

  // 3) o que resulta, lido de volta
  const depois = estadoDaJanela(base, { rodar });
  const partes = [];
  if (settings.acao === 'recusado') partes.push(`Não gravei ${SETTINGS_FILE}: ${settings.motivo}.`);
  else if (settings.acao === 'igual') partes.push(`${SETTINGS_FILE} já tinha autoCompactWindow ${JSON.stringify(depois.doProjeto)}; nada mudou ali.`);
  else partes.push(`${SETTINGS_FILE} ${settings.acao === 'criado' ? 'criado' : 'atualizado'} com autoCompactWindow ${JANELA_1M}.`);
  if (config.acao === 'gravado') partes.push(`${CONFIG_FILE} ganhou contexto.max_tokens ${MAX_TOKENS_1M}.`);
  else if (config.acao === 'nao_gravado') partes.push(`Não gravei contexto.max_tokens: ${config.motivo}.`);
  else {
    partes.push(`${CONFIG_FILE} já tinha contexto.max_tokens ${JSON.stringify(antes.config.max)}: não mudei.`);
    if (depois.bloqueio !== null) partes.push(`Atenção: ${depois.bloqueio.motivo}.`);
  }
  partes.push(depois.resultado.frase);

  // 4) o git add: o par quando a janela vale para quem clona; senão só o settings gravado. Com o max_tokens barrado, nada
  const gravouSettings = settings.acao === 'criado' || settings.acao === 'emendado';
  let candidatos = [];
  if (config.acao !== 'nao_gravado' && (gravouSettings || config.acao === 'gravado')) candidatos = depois.projetoVale ? [SETTINGS_FILE, CONFIG_FILE] : [SETTINGS_FILE];
  const add = montarGitAdd(base, candidatos, rodar);
  if (add.arquivos.length === 2) partes.push(`Coloque os dois arquivos no mesmo commit: uma sem a outra não vale. ${ARQUIVOS_JANELA.local} é só seu e fica de fora.`);
  return { ok: true, settings, config, resultado: depois.resultado, limpaEm: depois.resultado.tipo === 'limpa' ? depois.resultado.em : null, gitAdd: add.comando, frase: partes.join(' ') };
}
