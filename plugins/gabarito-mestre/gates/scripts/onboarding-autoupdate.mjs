/**
 * `onboarding.mjs autoupdate --root <d> [--sim]` (GM-25 T1, REQ-AU-1): o "sim" GRAVA a chave de auto-update.
 *
 * Sem `--sim` só LÊ (`ofertaAutoupdate`). Com `--sim` (o ok do dono) `ligarAutoupdate` grava UMA entrada no `settings.json` da
 * pasta de config em uso: `extraKnownMarketplaces.<m>.autoUpdate: true`. T0-Q1 REFUTADA: entrada sem `source` é ignorada pelo
 * Claude Code, então a forma é `{ source, autoUpdate: true }` (`GRAVA_SO_AUTOUPDATE = false`): se a entrada já existe, só
 * acrescenta `autoUpdate` e preserva o `source`; senão copia o `source` literal de `plugins/known_marketplaces.json` (só leitura).
 * Só grava com a pasta PROVADA (env `CLAUDE_CONFIG_DIR` válido, ou instalação achada em `HOME/.claude` com o plugin carregado de
 * lá) e com `uso !== null`; o marketplace vem só do `uso`. Escrita: realpath do alvo, tmp no mesmo diretório, chmod, rename.
 */

import { chmodSync, lstatSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { dirConfigClaude } from '../lib/config-claude.mjs';
import { instalacaoEmUso, raizesDoProjeto } from './aviso-update.mjs';
import { lerSettings } from './onboarding-foco.mjs';

export { Falha } from './onboarding-foco.mjs';

/** T0-Q1 (t0-relatorio.md): REFUTADA, entrada sem `source` é ignorada. `true` só se CONFIRMADA. */
export const GRAVA_SO_AUTOUPDATE = false;

const OPCOES = ['sim', 'não, obrigado'];
const PADRAO = 'não, obrigado';
const TEXTO = 'Quer que o Claude Code atualize o gabarito-mestre sozinho? Eu gravo 1 chave no settings.json desta pasta de config. Vale para a instalação da conta e as de projeto; a versão nova entra na sessão seguinte.';
const TEXTO_FALSE = ' Hoje está desligado de propósito; o sim troca para ligado.';
const EFEITO = 'sobe em sessão interativa; entra na próxima sessão ou após /reload-plugins';
const REPITA = 'repita em cada pasta de config que você usa';

const ehObjeto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function lerJson(caminho) {
  try {
    const o = JSON.parse(readFileSync(caminho, 'utf8'));
    return ehObjeto(o) ? o : null;
  } catch {
    return null;
  }
}

function real(p) {
  try { return realpathSync(p); } catch { return null; }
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
  const entrada = lerJson(join(config.dir, 'settings.json'))?.extraKnownMarketplaces?.[marketplace];
  if (entrada?.autoUpdate === true) return { ...base, oferecer: false, motivo: 'ja_ligado' };
  return { ...base, texto: entrada?.autoUpdate === false ? TEXTO + TEXTO_FALSE : TEXTO, oferecer: true };
}

/** A pasta é certa quando há env válido com a instalação nela, ou (sem env) o plugin carregado de `HOME/.claude/plugins/`. */
function pastaCerta({ config, uso, pluginRoot }) {
  if (uso === null) return false;
  if (config.certo) return true;
  const pasta = real(config.dir);
  const raizReal = real(pluginRoot);
  return pasta !== null && raizReal !== null && raizReal.startsWith(`${pasta}${sep}plugins${sep}`);
}

function instrucao(m, extra) {
  return `Para ligar, abra o settings.json da pasta de config em uso e ponha extraKnownMarketplaces.${m ?? 'gabarito-mestre'}.autoUpdate: true (a entrada precisa do source do marketplace, que o "claude plugin marketplace add" já grava). Vale para a instalação da conta e as de projeto; ${EFEITO}. ${REPITA[0].toUpperCase()}${REPITA.slice(1)}. Para desligar, apague a chave ou ponha false.${extra ?? ''}`;
}

function naoGrava(motivo, { arquivo = null, marketplace = null } = {}) {
  const m = marketplace ?? 'gabarito-mestre';
  return { ok: true, gravado: false, arquivo, chave: null, anterior: undefined, motivo, frase: instrucao(m), comoVoltar: `Apague extraKnownMarketplaces.${m}.autoUpdate do settings.json, ou ponha false.` };
}

function indentacaoDe(texto) {
  const m = /\n([ \t]+)\S/.exec(texto ?? '');
  return m ? m[1] : '  ';
}

/** O "sim". → ver o contrato no plano (T1). Nunca grava fora de `<pasta provada>/settings.json`. */
export function ligarAutoupdate(raiz, { env, pluginRoot, gravaSoAutoUpdate = GRAVA_SO_AUTOUPDATE } = {}) {
  const ctx = contexto(raiz, { env, pluginRoot });
  const { config, uso, marketplace } = ctx;
  if (!pastaCerta({ ...ctx, pluginRoot })) return naoGrava(config.certo ? 'instalacao_nao_identificada' : 'pasta_incerta');
  if (marketplace === '' || marketplace === '__proto__') return naoGrava('instalacao_nao_identificada');

  const caminho = join(config.dir, 'settings.json');
  // symlink pendente: lstat existe, realpath lança ⇒ não grava
  let alvo = caminho;
  let existe = false;
  try { lstatSync(caminho); existe = true; } catch { /* ausente */ }
  if (existe) {
    try { alvo = realpathSync(caminho); } catch { return naoGrava('settings_ilegivel', { arquivo: caminho, marketplace }); }
  }
  const s = existe ? lerSettings(alvo) : { ausente: true };
  if (s.erro !== undefined) return naoGrava('settings_ilegivel', { arquivo: caminho, marketplace });
  const atual = s.obj ?? {};
  if (atual.extraKnownMarketplaces !== undefined && !ehObjeto(atual.extraKnownMarketplaces)) return naoGrava('settings_ilegivel', { arquivo: caminho, marketplace });
  const extra = atual.extraKnownMarketplaces ?? {};
  const entradaAtual = Object.hasOwn(extra, marketplace) ? extra[marketplace] : undefined;
  if (entradaAtual !== undefined && !ehObjeto(entradaAtual)) return naoGrava('settings_ilegivel', { arquivo: caminho, marketplace });

  const anterior = entradaAtual?.autoUpdate;
  if (anterior === true) {
    return { ok: true, gravado: false, arquivo: caminho, chave: `extraKnownMarketplaces.${marketplace}.autoUpdate`, anterior, motivo: 'ja_ligado', frase: `O auto-update já estava ligado em ${caminho}; nada mudou.`, comoVoltar: `Para desligar, volte \`autoUpdate\` para false em extraKnownMarketplaces.${marketplace} no settings.json.` };
  }

  let novaEntrada;
  if (gravaSoAutoUpdate) {
    novaEntrada = { ...(entradaAtual ?? {}), autoUpdate: true };
  } else {
    let source = entradaAtual?.source;
    if (source === undefined) {
      const known = lerJson(join(config.dir, 'plugins', 'known_marketplaces.json'));
      const k = known !== null && Object.hasOwn(known, marketplace) ? known[marketplace]?.source : undefined;
      if (k !== undefined && k !== null) source = JSON.parse(JSON.stringify(k));
    }
    if (source === undefined || source === null) return naoGrava('sem_source', { arquivo: caminho, marketplace });
    novaEntrada = { ...(entradaAtual ?? {}), source, autoUpdate: true };
  }

  const novo = { ...atual, extraKnownMarketplaces: { ...extra, [marketplace]: novaEntrada } };
  let conteudo = `${JSON.stringify(novo, null, indentacaoDe(s.texto))}\n`;
  if (s.texto?.includes('\r\n')) conteudo = conteudo.replace(/\n/g, '\r\n');
  const tmp = `${alvo}.${process.pid}.tmp`;
  try {
    mkdirSync(dirname(alvo), { recursive: true });
    writeFileSync(tmp, conteudo);
    if (existe) chmodSync(tmp, statSync(alvo).mode & 0o7777);
    renameSync(tmp, alvo);
  } catch (e) {
    try { if (existsSync(tmp)) unlinkSync(tmp); } catch { /* o erro que importa é o da escrita */ }
    return { ok: false, erro: 'escrita_falhou', motivo: String(e?.message ?? e).split('\n')[0] };
  }

  const chave = `extraKnownMarketplaces.${marketplace}.autoUpdate`;
  const comoVoltar = anterior === false
    ? `Para desligar, edite ${caminho} e volte \`autoUpdate\` para false em extraKnownMarketplaces.${marketplace}.`
    : entradaAtual === undefined
      ? `Para desligar, edite ${caminho} e apague \`extraKnownMarketplaces.${marketplace}\` (a entrada foi criada agora).`
      : `Para desligar, edite ${caminho} e apague \`autoUpdate\` de extraKnownMarketplaces.${marketplace}.`;
  const frase = `Pronto: gravei ${chave}: true em ${caminho}. Vale para a instalação da conta e as de projeto; ${EFEITO}. ${REPITA[0].toUpperCase()}${REPITA.slice(1)}.`;
  return { ok: true, gravado: true, arquivo: caminho, chave, anterior, frase, comoVoltar };
}
