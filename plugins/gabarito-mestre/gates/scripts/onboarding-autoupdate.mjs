/**
 * `onboarding.mjs autoupdate --root <d> [--sim]` (GM-24 T5, REQ-UPD-5), variante T0-L2: só INSTRUI.
 *
 * A T0 não mediu o efeito da chave de auto-update (Q1, Q2 e Q5 inconclusivas), então este módulo NUNCA grava settings, nem com
 * `--sim`: o "sim" só devolve a instrução (a chave `extraKnownMarketplaces.<marketplace>.autoUpdate: true` no `settings.json`
 * da pasta de config em uso). Só LÊ: `installed_plugins.json` (para achar a instalação em uso) e `settings.json` (para saber se
 * a chave já vale `true`). Texto promete o lado conservador (Q1 inconclusiva ⇒ "a instalação da conta; as de projeto seguem
 * pelo aviso do cartão"). Não nomeia pasta específica: com `certo: false` a conta é desconhecida.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { dirConfigClaude } from '../lib/config-claude.mjs';
import { instalacaoEmUso, raizesDoProjeto } from './aviso-update.mjs';

export { Falha } from './onboarding-foco.mjs';

const OPCOES = ['sim', 'não, obrigado'];
const PADRAO = 'não, obrigado';
const TEXTO = 'Quer que o Claude Code atualize o gabarito-mestre sozinho? Ele atualiza a instalação da conta; as instalações de projeto seguem pelo aviso do cartão. Eu não mexo nas suas configurações: só mostro a linha para você ligar.';

function lerJson(caminho) {
  try {
    const o = JSON.parse(readFileSync(caminho, 'utf8'));
    return o !== null && typeof o === 'object' && !Array.isArray(o) ? o : null;
  } catch {
    return null;
  }
}

function contexto(raiz, { env, pluginRoot }) {
  const config = dirConfigClaude(env ?? process.env);
  const installed = lerJson(join(config.dir, 'plugins', 'installed_plugins.json'));
  let nome = null;
  try { nome = JSON.parse(readFileSync(join(pluginRoot, '.claude-plugin', 'plugin.json'), 'utf8')).name; } catch { /* sem nome */ }
  const uso = installed === null || typeof nome !== 'string' ? null : instalacaoEmUso({ installed, nome, pluginRoot, raizes: raizesDoProjeto(raiz) });
  const marketplace = uso === null ? null : uso.chave.slice(uso.chave.indexOf('@') + 1);
  return { config, uso, marketplace };
}

/** Só lê. → `{ ok, oferecer, texto, opcoes, default, motivo? }`. */
export function ofertaAutoupdate(raiz, { env, pluginRoot } = {}) {
  const base = { ok: true, texto: TEXTO, opcoes: [...OPCOES], default: PADRAO };
  const { config, uso, marketplace } = contexto(raiz, { env, pluginRoot });
  if (uso === null) return { ...base, oferecer: false, motivo: 'instalacao_nao_identificada' };
  const settings = lerJson(join(config.dir, 'settings.json'));
  if (settings?.extraKnownMarketplaces?.[marketplace]?.autoUpdate === true) return { ...base, oferecer: false, motivo: 'ja_ligado' };
  return { ...base, oferecer: true };
}

/** O "sim": nunca grava (T0-L2). Devolve a instrução. */
export function instruirAutoupdate(raiz, { env, pluginRoot } = {}) {
  const { marketplace } = contexto(raiz, { env, pluginRoot });
  const m = marketplace ?? 'gabarito-mestre';
  const frase = `Para ligar, abra o settings.json da pasta de config em uso e ponha extraKnownMarketplaces.${m}.autoUpdate: true. Repita em cada pasta de config que você usa (efeito não medido: o auto-update pode não cobrir instalações de projeto, e só vale se o Claude Code ler essa chave). Pelo menu /plugin também dá para ligar (caminho não medido). Para desligar, apague a chave ou ponha false.`;
  return { ok: true, gravado: false, frase, comoVoltar: `Apague extraKnownMarketplaces.${m}.autoUpdate do settings.json, ou ponha false.` };
}
