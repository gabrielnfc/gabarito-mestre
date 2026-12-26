#!/usr/bin/env node
/**
 * ONB-1 (GM-13, E5a) — onboarding: coleta e detecção (T6a). Script puro, sem LLM.
 *
 * Detecta o que o repositório já responde (tipo de repo, ambientes, ferramenta de planejamento, base de
 * versionamento, paralelismo) e devolve, por item, `{ item, estado, valor, fonte, candidatos, motivo? }`.
 * Fato detectado nunca vira pergunta; `ambiguo` leva `valor` = default (o 1º candidato) e `candidatos` = a lista;
 * `nao_detectado` leva `valor: null`. Perguntas, prévia e gravação (T6b) ficam abaixo da detecção: `perguntas`, `previa`,
 * `configDasRespostas` (puras) e `gravar` (única que escreve, 1 escrita de `harness.config.json`, sempre redetectando).
 *
 * Contrato de falha: dado ausente, corrompido ou ferramenta falhando nunca vira sucesso, e ausente ≠ corrompido.
 * `claude mcp list` roda em pasta vazia (o health check sobe os MCP stdio do `.mcp.json` do projeto) e só o NOME
 * do servidor entra no resultado (a URL pode carregar token). `.env.example`: só o nome da chave é lido.
 * A detecção nunca mede a máquina (`medir`/`calcularSlots`): a carga do momento não é um fato do repositório.
 *
 * USO
 *   node onboarding.mjs detectar [--root <d>] [--hoje AAAA-MM-DD]   → { ok, itens }
 *     config ilegível ⇒ { ok:false, erro:'config_invalida', motivo }, exit 1, sem coletar nada mais.
 *     T6b: o resultado ganha `perguntas` (≤ 5) e `previa` (texto).
 *   node onboarding.mjs gravar --respostas <arquivo.json> [--root <d>] [--hoje AAAA-MM-DD] [--fuso <IANA>] [--dry-run]
 *     → { ok, diff, naoDetectado, removidas, efetiva? } ou { ok:false, erro, motivo } com exit 1 e NADA escrito:
 *     respostas_ausentes | respostas_invalidas | config_invalida | deteccao_mudou | resposta_fora_das_opcoes | falha.
 *   node onboarding.mjs herdar --tasks --entrega <ID> --arquivo <lista.json> [--root <d>] [--gravar [--dry-run]]    (GM-21 T6 REQ-HER-2: `task.herdada` com origem conferida, tudo ou nada)
 *   node onboarding.mjs herdar --root <d> [--gravar --planos-legados <p> --terminais <A,B> [--dry-run]]    (GM-20 REQ-ADO-1/2: passo de adoção; `onboarding-herdar.mjs`)
 *   node onboarding.mjs foco --root <d> [--sim]         (GM-14 REQ-ONB-2 foco; `onboarding-foco.mjs`, T9)
 *   node onboarding.mjs janela --root <d> [--sim]       (GM-34 T3 REQ-TOK-1 janela de 1M e max_tokens 500 mil; `onboarding-janela.mjs`)
 *   node onboarding.mjs painel --root <d> [--local lateral|acima]   (GM-14 REQ-ONB-2 local do painel; `onboarding-painel.mjs`, T21)
 *     A T1 só liga o despacho: { ok:false, erro:'nao_implementado', motivo }, exit 1, nada escrito.
 */

import { readFileSync, readdirSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname, basename, extname } from 'node:path';
import { tmpdir, availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { arg, ehEntrypoint } from '../lib/cli.mjs';
import { raizDoRepo } from '../lib/git.mjs';
import { hojeISO, diasEntre } from '../lib/datas.mjs';
import * as capacidade from './capacidade.mjs';
import { lerConfigEntrega, politicaEfetiva } from '../dist/entrega.js';
import { PERFIS_MODELO, resolverModelo } from '../lib/config.mjs';
import { aplicarConfig, ArquivoInvalido, mergeDeep, diffChaves, escreverAtomico } from './onboarding-config.mjs';
import { herdar, herdarTasks } from './onboarding-herdar.mjs';
import { gravarFoco, ofertaFoco } from './onboarding-foco.mjs';
import { gravarJanela, ofertaJanela } from './onboarding-janela.mjs';
import { gravarLocal, ofertaLocal } from './onboarding-painel.mjs';
import { ligarAutoupdate, ofertaAutoupdate } from './onboarding-autoupdate.mjs';
import { explicarPrimeira, previaSimples } from '../lib/glossario.mjs';

export const ORDEM_ITENS = ['tipo_repo', 'ambientes', 'planejamento', 'versionamento', 'orquestracao'];
export const JANELA_DIAS = 60;
export const MOTIVO_BRANCHPADRAO = 'branchPadrao é nome de branch (guarda), não regex (R20)';
export const TIMEOUT_MCP_MS = 30_000;
const BASES_DE_INTEGRACAO = /^(staging|develop|development|dev|homolog|homologacao|hml|next)$/;
const MARCADORES_MONOREPO = ['pnpm-workspace.yaml', 'turbo.json', 'nx.json', 'lerna.json'];
const FERRAMENTAS_MCP = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'reference', 'ferramentas-mcp.json');
const ehObjeto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// ────────────────────────────────────────────────────────────── processos

/** `rodar(cmd, args, { cwd, timeoutMs })` → `{ rc, stdout, stderr, motivo }`; `motivo` = 'ausente' | 'timeout' | null. Nunca lança. */
export function rodarReal(cmd, args, { cwd, timeoutMs } = {}) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout: timeoutMs, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
  let motivo = null;
  if (r.error?.code === 'ENOENT') motivo = 'ausente';
  else if (r.error?.code === 'ETIMEDOUT') motivo = 'timeout';
  else if (r.error) motivo = `erro ${r.error.code ?? r.error.message}`;
  return { rc: motivo ? null : r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '', motivo };
}

const deuCerto = (r) => r && !r.motivo && r.rc === 0;

// ────────────────────────────────────────────────────────────── leitura de arquivos

/** Texto do arquivo, `null` se não existe, `{ erro }` se existe e não lê. */
function lerTexto(caminho) {
  if (!existsSync(caminho)) return null;
  try {
    return readFileSync(caminho, 'utf8');
  } catch (e) {
    return { erro: String(e.message).split('\n')[0] };
  }
}

/** Objeto JSON do arquivo: `null` ausente, `{ erro }` ilegível (não é JSON, ou não é objeto). Arquivo vazio ⇒ `{}`. */
function lerObjeto(caminho) {
  const t = lerTexto(caminho);
  if (t === null) return { ausente: true };
  if (typeof t !== 'string') return { erro: t.erro };
  if (t.trim() === '') return { obj: {}, texto: t };
  try {
    const obj = JSON.parse(t);
    if (!ehObjeto(obj)) return { erro: 'não é um objeto JSON' };
    return { obj, texto: t };
  } catch (e) {
    return { erro: String(e.message).split('\n')[0] };
  }
}

/** Nº da linha (1-based) da 1ª ocorrência de `chaves[0]`, e das seguintes a partir dali; `null` se alguma falta. */
function linhaDeChave(texto, chaves) {
  if (typeof texto !== 'string') return null;
  const linhas = texto.split(/\r?\n/);
  let i = 0;
  for (const c of chaves) {
    const re = new RegExp(`"${c}"\\s*:`);
    while (i < linhas.length && !re.test(linhas[i])) i += 1;
    if (i >= linhas.length) return null;
  }
  return i + 1;
}

// ────────────────────────────────────────────────────────────── workflows (YAML mínimo, sem dependência)

const semComentario = (v) => v.replace(/\s+#.*$/, '');
const desaspas = (v) => {
  const t = v.trim();
  const m = /^(["'])(.*)\1$/.exec(t);
  return m ? m[2] : t;
};
const indentDe = (l) => /^\s*/.exec(l)[0].length;
const vazia = (l) => l.trim() === '' || /^\s*#/.test(l);

/** `{ arquivo, nome, ehDeploy, envs:[{nome,fonte}], ignorados:[fonte], branches:[nome], branchesLinha }` de 1 workflow. Puro. */
export function lerWorkflow(texto, arquivo) {
  const linhas = texto.split(/\r?\n/);
  let nome = null;
  const envs = [];
  const ignorados = [];
  for (let i = 0; i < linhas.length; i += 1) {
    const l = linhas[i];
    if (/^\s*#/.test(l)) continue;
    const mn = /^name:\s*(.*)$/.exec(l);
    if (mn && nome === null) nome = desaspas(semComentario(mn[1])) || null;
    const me = /^(\s*)environment:\s*(.*)$/.exec(l);
    if (!me) continue;
    let valor = semComentario(me[2]).trim();
    let linha = i + 1;
    if (valor === '') {
      for (let j = i + 1; j < linhas.length && (vazia(linhas[j]) || indentDe(linhas[j]) > me[1].length); j += 1) {
        const mm = /^\s+name:\s*(.*)$/.exec(linhas[j]);
        if (mm && !/^\s*#/.test(linhas[j])) {
          valor = semComentario(mm[1]).trim();
          linha = j + 1;
          break;
        }
      }
    } else if (valor.startsWith('{')) {
      const mm = /name:\s*([^,}]+)/.exec(valor);
      valor = mm ? mm[1].trim() : '';
    }
    if (valor === '') continue;
    if (valor.includes('${{')) ignorados.push(`${arquivo}:${linha}`);
    else envs.push({ nome: desaspas(valor), fonte: `${arquivo}:${linha}` });
  }
  const { branches, linha: branchesLinha } = branchesDePush(linhas);
  const base = basename(arquivo, extname(arquivo));
  return { arquivo, nome, ehDeploy: /deploy/i.test(nome ?? '') || /deploy/i.test(base), envs, ignorados, branches, branchesLinha };
}

function branchesDePush(linhas) {
  const ini = linhas.findIndex((l) => /^(?:on|"on"|'on'):\s*(?:#.*)?$/.test(l));
  if (ini < 0) return { branches: [], linha: null };
  let fim = ini + 1;
  while (fim < linhas.length && (vazia(linhas[fim]) || indentDe(linhas[fim]) > 0)) fim += 1;
  const bloco = linhas.slice(ini + 1, fim);
  const pi = bloco.findIndex((l) => !vazia(l) && /^\s+push:\s*(?:#.*)?$/.test(l));
  if (pi < 0) return { branches: [], linha: null };
  const indPush = indentDe(bloco[pi]);
  let pf = pi + 1;
  while (pf < bloco.length && (vazia(bloco[pf]) || indentDe(bloco[pf]) > indPush)) pf += 1;
  const push = bloco.slice(pi + 1, pf);
  const bi = push.findIndex((l) => !vazia(l) && /^\s+branches:/.test(l));
  if (bi < 0) return { branches: [], linha: null };
  const linha = ini + 1 + pi + 1 + bi + 1;
  const resto = semComentario(/^\s+branches:\s*(.*)$/.exec(push[bi])[1]).trim();
  if (resto.startsWith('[')) {
    const interno = resto.replace(/^\[/, '').replace(/\]\s*$/, '');
    return { branches: interno.split(',').map(desaspas).filter(Boolean), linha };
  }
  if (resto !== '') return { branches: [desaspas(resto)], linha };
  const indB = indentDe(push[bi]);
  const itens = [];
  for (let k = bi + 1; k < push.length; k += 1) {
    if (vazia(push[k])) continue;
    if (indentDe(push[k]) <= indB) break;
    const mi = /^\s*-\s*(.*)$/.exec(push[k]);
    if (mi) itens.push(desaspas(semComentario(mi[1])));
  }
  return { branches: itens.filter(Boolean), linha };
}

// ────────────────────────────────────────────────────────────── claude mcp list

/** Servidores CONECTADOS: `string[]`; `null` + motivo quando a saída não é confiável. Guarda só o nome, nunca a URL. */
function lerMcpList(r) {
  if (r.motivo) return { mcps: null, motivo: `claude mcp list falhou (${r.motivo})` };
  if (r.rc !== 0) return { mcps: null, motivo: `claude mcp list falhou (rc ${r.rc})` };
  const texto = String(r.stdout ?? '');
  if (/No MCP servers configured/i.test(texto)) return { mcps: [], motivo: null };
  const nomes = [];
  let reconhecidas = 0;
  for (const bruta of texto.split(/\r?\n/)) {
    const l = bruta.trim();
    const a = l.indexOf(': ');
    const b = l.lastIndexOf(' - ');
    if (a <= 0 || b <= a) continue;
    const nome = l.slice(0, a).trim();
    const status = l.slice(b + 3).trim();
    if (nome.includes('://') || !/✔|✓|✗|✘|⚠|Connected|Failed|Needs auth/i.test(status)) continue;
    reconhecidas += 1;
    const conectado = /✔|✓|\bConnected\b/.test(status) && !/Needs auth|Failed|✗|✘/i.test(status);
    if (conectado && !nomes.includes(nome)) nomes.push(nome);
  }
  if (reconhecidas === 0) return { mcps: null, motivo: 'saída ilegível' };
  return { mcps: nomes, motivo: null };
}

function mcpsDoRepo(raiz) {
  const r = lerObjeto(join(raiz, '.mcp.json'));
  if (r.ausente) return { mcpRepo: [], motivo: null };
  if (r.erro) return { mcpRepo: null, motivo: '.mcp.json ilegível' };
  return { mcpRepo: ehObjeto(r.obj.mcpServers) ? Object.keys(r.obj.mcpServers) : [], motivo: null };
}

// ────────────────────────────────────────────────────────────── git

const prefixoOrigin = 'refs/remotes/origin/';

function desdeDe(hoje) {
  if (typeof hoje !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(hoje) || Number.isNaN(Date.parse(`${hoje}T00:00:00Z`))) {
    throw new RangeError(`hoje inválido: ${JSON.stringify(hoje)} (use AAAA-MM-DD)`);
  }
  const d = new Date(Date.parse(`${hoje}T00:00:00Z`) - JANELA_DIAS * 86_400_000);
  return `${d.toISOString().slice(0, 10)}T00:00:00Z`;
}

/** Merges de PR (≥ 2 pais) ou squash (`(#N)` no fim do assunto) no first-parent da ref, na janela. `null` se o git falhar. */
function contarIntegracao(rodar, raiz, nome, desde) {
  const r = rodar('git', ['-C', raiz, 'log', '--first-parent', `--since=${desde}`, '--format=%P%x00%s', `${prefixoOrigin}${nome}`], {});
  if (!deuCerto(r)) return null;
  let n = 0;
  for (const linha of String(r.stdout).split('\n')) {
    if (linha === '') continue;
    const [pais = '', assunto = ''] = linha.split('\0');
    if (pais.trim().split(/\s+/).filter(Boolean).length >= 2 || /\(#\d+\)$/.test(assunto.trim())) n += 1;
  }
  return n;
}

const BASES_LOCAIS = ['main', 'master', 'trunk'];

/** FX4 D2 (repo sem remoto): candidatos a base = `main`/`master`/`trunk` que existem localmente; senão a branch atual. */
function branchesLocais(rodar, raiz) {
  const r = rodar('git', ['-C', raiz, 'for-each-ref', '--format=%(refname:short)', 'refs/heads'], {});
  if (!deuCerto(r)) return [];
  const todas = String(r.stdout).split('\n').map((x) => x.trim()).filter(Boolean);
  const bases = BASES_LOCAIS.filter((n) => todas.includes(n));
  if (bases.length > 0) return bases;
  const atual = rodar('git', ['-C', raiz, 'symbolic-ref', '--short', '-q', 'HEAD'], {});
  const nome = deuCerto(atual) ? atual.stdout.trim() : '';
  return nome !== '' && todas.includes(nome) ? [nome] : [];
}

function coletarGit(raiz, rodar, hoje) {
  const desde = desdeDe(hoje);
  const dentro = rodar('git', ['-C', raiz, 'rev-parse', '--is-inside-work-tree'], {});
  if (!deuCerto(dentro) || dentro.stdout.trim() !== 'true') return { originHead: null, integracao: null, motivoOrigin: 'sem git', motivoIntegracao: 'sem git' };
  const head = rodar('git', ['-C', raiz, 'symbolic-ref', '-q', `${prefixoOrigin}HEAD`], {});
  const ref = deuCerto(head) ? head.stdout.trim() : '';
  if (!ref.startsWith(prefixoOrigin)) return { originHead: null, integracao: null, motivoOrigin: 'sem origin/HEAD', motivoIntegracao: 'sem origin/HEAD', branchesLocais: branchesLocais(rodar, raiz) };
  const originHead = ref.slice(prefixoOrigin.length);
  const refs = rodar('git', ['-C', raiz, 'for-each-ref', '--format=%(refname)', prefixoOrigin.slice(0, -1)], {});
  if (!deuCerto(refs)) return { originHead, integracao: null, motivoOrigin: null, motivoIntegracao: 'git for-each-ref falhou' };
  const outros = String(refs.stdout).split('\n').filter((x) => x.startsWith(prefixoOrigin)).map((x) => x.slice(prefixoOrigin.length)).filter((n) => BASES_DE_INTEGRACAO.test(n)).sort();
  const candidatos = [originHead, ...outros.filter((n) => n !== originHead)];
  const integracao = {};
  for (const nome of candidatos) {
    const n = contarIntegracao(rodar, raiz, nome, desde);
    if (n === null) return { originHead, integracao: null, motivoOrigin: null, motivoIntegracao: 'git log falhou' };
    integracao[nome] = n;
  }
  return { originHead, integracao, motivoOrigin: null, motivoIntegracao: null };
}

// ────────────────────────────────────────────────────────────── coleta

function lerWorkflows(raiz) {
  const dir = join(raiz, '.github', 'workflows');
  let nomes = [];
  try {
    nomes = readdirSync(dir).filter((n) => /\.ya?ml$/.test(n)).sort();
  } catch {
    return { workflows: [], ilegiveis: [], existe: false };
  }
  const workflows = [];
  const ilegiveis = [];
  for (const n of nomes) {
    const arquivo = `.github/workflows/${n}`;
    const t = lerTexto(join(dir, n));
    if (typeof t !== 'string') ilegiveis.push(arquivo);
    else workflows.push(lerWorkflow(t, arquivo));
  }
  return { workflows, ilegiveis, existe: true };
}

function lerEnvExample(raiz) {
  const t = lerTexto(join(raiz, '.env.example'));
  if (t === null) return { envExample: null, motivo: null };
  if (typeof t !== 'string') return { envExample: null, motivo: '.env.example ilegível' };
  const chaves = [];
  t.split(/\r?\n/).forEach((l, i) => {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(l);
    if (m) chaves.push({ chave: m[1], linha: i + 1 });
  });
  return { envExample: { chaves }, motivo: null };
}

function lerFerramentas() {
  const r = lerObjeto(FERRAMENTAS_MCP);
  if (r.erro || r.ausente || !Array.isArray(r.obj.ferramentas)) return null;
  return r.obj.ferramentas.filter((f) => typeof f?.padraoServidor === 'string' && typeof f?.ferramenta === 'string').map((f) => ({ padraoServidor: f.padraoServidor, ferramenta: f.ferramenta }));
}

/**
 * Coleta crua do repositório. `rodar` executa `git` e `claude` (injetável); `hoje` (AAAA-MM-DD) ancora a janela de 60 d.
 * Cada fato ausente ou corrompido tem um campo e um motivo próprios em `motivos`; nada aqui lança por dado ruim.
 */
export function coletarFatos(raiz, { rodar = rodarReal, hoje = hojeISO() } = {}) {
  const motivos = {};
  let arquivos = [];
  try {
    arquivos = readdirSync(raiz).sort();
  } catch {
    arquivos = [];
  }
  const pj = lerObjeto(join(raiz, 'package.json'));
  const packageJson = pj.obj ?? null;
  if (pj.ausente) motivos.packageJson = 'sem package.json';
  else if (pj.erro) motivos.packageJson = 'package.json ilegível';
  const cfg = lerObjeto(join(raiz, 'harness.config.json'));
  const configExistente = cfg.ausente ? null : cfg.erro ? { erro: `harness.config.json ilegível (${cfg.erro})` } : cfg.obj;
  const { workflows, ilegiveis, existe } = lerWorkflows(raiz);
  const env = lerEnvExample(raiz);
  if (env.motivo) motivos.envExample = env.motivo;
  const repo = mcpsDoRepo(raiz);
  if (repo.motivo) motivos.mcpRepo = repo.motivo;
  const pasta = mkdtempSync(join(tmpdir(), 'gm-onb-mcp-'));
  let mcp;
  try {
    mcp = lerMcpList(rodar('claude', ['mcp', 'list'], { cwd: pasta, timeoutMs: TIMEOUT_MCP_MS }));
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
  if (mcp.motivo) motivos.mcps = mcp.motivo;
  const g = coletarGit(raiz, rodar, hoje);
  if (g.motivoOrigin) motivos.originHead = g.motivoOrigin;
  if (g.motivoIntegracao) motivos.integracao = g.motivoIntegracao;
  return {
    hoje,
    arquivos,
    packageJson,
    workflows,
    workflowsIlegiveis: ilegiveis,
    temWorkflows: existe,
    envExample: env.envExample,
    mcps: mcp.mcps,
    mcpRepo: repo.mcpRepo,
    originHead: g.originHead,
    integracao: g.integracao,
    branchesLocais: g.branchesLocais ?? [],
    configExistente,
    ferramentas: lerFerramentas(),
    textos: { config: cfg.texto ?? null, packageJson: pj.texto ?? null },
    motivos,
  };
}

// ────────────────────────────────────────────────────────────── detecção (pura)

const det = (item, valor, fonte) => ({ item, estado: 'detectado', valor, fonte, candidatos: [] });
const amb = (item, candidatos, fonte, motivo) => ({ item, estado: 'ambiguo', valor: candidatos[0], fonte, candidatos, ...(motivo ? { motivo } : {}) });
const naoDet = (item, motivo, fonte, candidatos = []) => ({ item, estado: 'nao_detectado', valor: null, fonte, candidatos, motivo });

const configErro = (f) => (ehObjeto(f.configExistente) && typeof f.configExistente.erro === 'string' ? f.configExistente.erro : null);
const configObj = (f) => (ehObjeto(f.configExistente) && configErro(f) === null ? f.configExistente : {});

function detectarTipoRepo(f) {
  if (configObj(f).perfil === 'repo-sem-app') return det('tipo_repo', 'repo-sem-app', `harness.config.json:${linhaDeChave(f.textos?.config, ['perfil']) ?? '?'} (perfil)`);
  const marcas = MARCADORES_MONOREPO.filter((m) => f.arquivos.includes(m));
  const ws = f.packageJson?.workspaces;
  if (Array.isArray(ws) ? ws.length > 0 : Array.isArray(ws?.packages) && ws.packages.length > 0) {
    marcas.unshift(`package.json:${linhaDeChave(f.textos?.packageJson, ['workspaces']) ?? '?'} (workspaces)`);
  }
  if (marcas.length > 0) return amb('tipo_repo', ['app', 'repo-sem-app'], `monorepo: ${marcas.join('; ')}`, f.motivos.packageJson);
  if (f.packageJson) return det('tipo_repo', 'app', `package.json:${linhaDeChave(f.textos?.packageJson, ['name']) ?? 1} (sem marcador de monorepo)`);
  return amb('tipo_repo', ['app', 'repo-sem-app'], 'sem package.json legível', f.motivos.packageJson ?? 'sem package.json');
}

// GM-21 T2 (REQ-MIG-2, DT5): `gates.suites` detectada de `package.json:scripts.test`. Não é item do onboarding (não vira
// pergunta nem entra em ORDEM_ITENS): só a prévia mostra e o `gravar` escreve. Config que já tem `gates.suites` (mesmo lista
// vazia) ou `gates` que não é objeto fica como está: o onboarding nunca sobrescreve o que o dono declarou.
const PLACEHOLDER_NPM_TEST = /no test specified/i; // qualquer script que contenha o texto do `npm init`, em qualquer forma de escrever
/** `{ suites: [{nome, cmd}], fonte }` ou `null`. Pura. */
export function detectarSuites(f) {
  if (configErro(f) !== null) return null; // ilegível ≠ ausente: nada é gravado por cima
  const cfg = configObj(f);
  if (cfg.gates !== undefined && (!ehObjeto(cfg.gates) || cfg.gates.suites !== undefined)) return null;
  const s = f.packageJson?.scripts;
  const t = ehObjeto(s) ? s.test : undefined;
  if (typeof t !== 'string' || t.trim() === '' || PLACEHOLDER_NPM_TEST.test(t.trim())) return null;
  return { suites: [{ nome: 'unit', cmd: 'npm test' }], fonte: `package.json:${linhaDeChave(f.textos?.packageJson, ['scripts', 'test']) ?? '?'} (scripts.test)` };
}

/** Item `suites` da prévia (NÃO é item do onboarding): só existe quando detectado; faz o `deteccao_mudou` do `gravar` cobrir a detecção de suítes (DT5). `null` = nada detectado. */
export function itemSuites(f) {
  const s = detectarSuites(f);
  return s === null ? null : { item: 'suites', estado: 'detectado', valor: s.suites, fonte: s.fonte, candidatos: [] };
}
/** `itens` como o dono os vê e o `_previa` os devolve: os 5 do onboarding + `suites` quando detectada. */
export const itensDaPrevia = (f) => [...detectar(f), ...[itemSuites(f)].filter((i) => i !== null)];

const PREFIXO_ENV = /^(PROD|PRODUCTION|STAGING|STG|HOMOLOG|HML)_/;
const CLASSE_DO_PREFIXO = { PROD: 'producao', PRODUCTION: 'producao', STAGING: 'staging', STG: 'staging', HOMOLOG: 'homolog', HML: 'homolog' };
const classeDe = (nome) => (/prod|produc|prd/i.test(nome) ? 'producao' : /stag|stg/i.test(nome) ? 'staging' : /homolog|hml/i.test(nome) ? 'homolog' : null);

function detectarAmbientes(f) {
  const ilegiveis = (f.workflowsIlegiveis ?? []).map((a) => `${a} ilegível`);
  const candidatos = [];
  const ignorados = [];
  const soma = (nome, fonte) => {
    if (!candidatos.some((c) => c.nome === nome)) candidatos.push({ nome, fonte });
  };
  for (const w of f.workflows ?? []) {
    ignorados.push(...w.ignorados.map((x) => `${x} (expressão \${{ }} ignorada)`));
    for (const e of w.envs) soma(e.nome, e.fonte);
    if (w.envs.length === 0 && w.ehDeploy && w.branches.length > 0) {
      const nome = w.branches.length === 1 ? w.branches[0] : (w.nome ?? basename(w.arquivo, extname(w.arquivo))).replace(/^deploy[-_ ]?/i, '') || w.nome;
      soma(nome, `${w.arquivo}:${w.branchesLinha} (on.push.branches)`);
    }
  }
  const notas = [...ilegiveis, ...ignorados];
  const comNotas = (txt) => [txt, ...notas].join('; ');
  if ((f.workflows ?? []).length === 0) return naoDet('ambientes', 'sem CI', comNotas('.github/workflows sem workflow legível'));
  if (candidatos.length === 0) return naoDet('ambientes', 'CI sem deploy', comNotas('workflows sem environment: nem deploy com on.push.branches'));
  const classes = new Set(candidatos.map((c) => classeDe(c.nome)));
  const porClasse = new Map();
  for (const k of f.envExample?.chaves ?? []) {
    const m = PREFIXO_ENV.exec(k.chave);
    if (m && !porClasse.has(CLASSE_DO_PREFIXO[m[1]])) porClasse.set(CLASSE_DO_PREFIXO[m[1]], k);
  }
  for (const [classe, k] of porClasse) {
    if (!classes.has(classe)) soma(classe, `.env.example:${k.linha} (${k.chave})`);
  }
  const prods = candidatos.filter((c) => classeDe(c.nome) === 'producao');
  const fonte = comNotas(candidatos.map((c) => `${c.nome} ${c.fonte}`).join('; '));
  if (prods.length === 1) return det('ambientes', { producao: prods[0].nome, outros: candidatos.filter((c) => c !== prods[0]).map((c) => c.nome) }, fonte);
  const lista = prods.length > 1 ? prods : candidatos;
  return amb('ambientes', lista.map((c) => c.nome), fonte, prods.length > 1 ? 'mais de uma produção' : 'nenhuma produção entre os candidatos');
}

function detectarPlanejamento(f) {
  if (configErro(f)) return naoDet('planejamento', 'harness.config.json ilegível', 'harness.config.json');
  const cfg = configObj(f);
  const notas = [];
  const fer = cfg.fluxo?.ferramenta;
  if (typeof fer === 'string' && fer.trim() !== '') {
    // REQ-ONB-1: o gravado não muda e o conector nunca é adotado: sem `fluxo.mcp` gravado, o valor é `null` (a conta não completa a config).
    const mcp = typeof cfg.fluxo.mcp === 'string' && cfg.fluxo.mcp !== '' ? cfg.fluxo.mcp : null;
    return det('planejamento', { ferramenta: fer.trim(), mcp }, `harness.config.json:${linhaDeChave(f.textos?.config, ['fluxo', 'ferramenta']) ?? '?'} (fluxo.ferramenta)`);
  }
  if (cfg.fluxo && 'ferramenta' in cfg.fluxo) notas.push('fluxo.ferramenta vazio ou inválido, ignorado');
  // REQ-ONB-1 (F39): o planejamento fica no repositório, sem pergunta. Conector (da conta ou do `.mcp.json`) não prova que o projeto
  // o usa: entra só na `fonte` da prévia e na lista do `trocar planejamento`. Tabela ilegível ou `claude mcp list` falhando não mudam o valor.
  const conectores = conectoresDePlanejamento(f);
  const fonte = conectores.length === 0
    ? ['planejamento no próprio repositório', ...notas].join('; ')
    : [`planejamento no próprio repositório; conector disponível, não adotado: ${conectores.map((x) => x.nome).join(', ')} (trocar planejamento)`, ...notas].join('; ');
  return det('planejamento', { ferramenta: 'arquivos', mcp: null }, fonte);
}

/** Conectores de planejamento achados (`.mcp.json` primeiro, depois a conta), sem repetir o nome: `[{ nome, ferramenta, origem }]`. Tabela ilegível ⇒ `[]`. */
export function conectoresDePlanejamento(f) {
  if (!f.ferramentas) return [];
  const vistos = new Set();
  const out = [];
  for (const [lista, origem] of [[f.mcpRepo, '.mcp.json'], [f.mcps, 'conector']]) {
    for (const nome of lista ?? []) {
      const ferramenta = casaFerramenta(f, nome);
      if (ferramenta && !vistos.has(nome)) {
        vistos.add(nome);
        out.push({ nome, ferramenta, origem });
      }
    }
  }
  return out;
}

function casaFerramenta(f, nomeServidor) {
  for (const x of f.ferramentas ?? []) {
    try {
      if (new RegExp(x.padraoServidor, 'i').test(nomeServidor)) return x.ferramenta;
    } catch {
      /* padrão inválido na tabela: não casa */
    }
  }
  return null;
}

function detectarVersionamento(f) {
  const erro = configErro(f);
  if (erro) return naoDet('versionamento', 'harness.config.json ilegível', 'harness.config.json');
  if (f.originHead === null) {
    const locais = f.branchesLocais ?? [];
    const fonte = locais.length > 0 ? 'git for-each-ref refs/heads (sem origin/HEAD: base escolhida entre as branches locais)' : 'git symbolic-ref refs/remotes/origin/HEAD';
    return naoDet('versionamento', f.motivos.originHead ?? 'sem origin/HEAD', fonte, locais);
  }
  if (f.integracao === null) return naoDet('versionamento', f.motivos.integracao ?? 'git log falhou', `origin/${f.originHead}`);
  const head = f.originHead;
  const cont = f.integracao;
  const ordenados = Object.keys(cont).sort((a, b) => cont[b] - cont[a] || (a === head ? -1 : b === head ? 1 : a.localeCompare(b)));
  const lista = ordenados.filter((n) => n === head || cont[n] > 0);
  const contagens = ordenados.map((n) => `origin/${n} ${cont[n]}`).join(', ');
  const literal = configObj(f).versionamento?.branchPadrao;
  if (typeof literal === 'string' && /^[A-Za-z0-9._/-]+$/.test(literal)) {
    return naoDet('versionamento', MOTIVO_BRANCHPADRAO, `harness.config.json:${linhaDeChave(f.textos?.config, ['versionamento', 'branchPadrao']) ?? '?'}; contagens 60 d: ${contagens}`, lista);
  }
  const concorrentes = ordenados.filter((n) => n !== head && cont[n] > 0 && cont[n] >= cont[head]);
  if (concorrentes.length > 0) return amb('versionamento', lista, `origin/HEAD -> origin/${head}; contagens 60 d: ${contagens}`, 'base de integração com mais (ou tantos) merges que origin/HEAD');
  const fonte = cont[head] === 0 ? `origin/HEAD -> origin/${head}; sem merges em 60 d` : `origin/HEAD -> origin/${head}; contagens 60 d: ${contagens}`;
  return det('versionamento', head, fonte);
}

function detectarOrquestracao(f) {
  const erro = configErro(f);
  if (erro) return naoDet('orquestracao', 'harness.config.json ilegível', 'harness.config.json');
  const D = capacidade.DEFAULTS;
  const par = configObj(f).orquestracao?.paralelismo;
  if (!ehObjeto(par)) {
    const por = f.configExistente === null ? 'sem config' : 'sem orquestracao.paralelismo';
    return det('orquestracao', { simultaneos: D.simultaneos, teto: D.teto }, `DEFAULTS de capacidade.mjs (${por})`);
  }
  // Mesma régua do runtime (T6a MINOR-1): `calcularSlots` sem medidas e sem env, então "3" ⇒ 3, 0.5 ⇒ 1, -1 ⇒ 1 e simultaneos acima do teto ⇒ teto.
  // O teto efetivo sai da mesma função com simultaneos ilimitado; a carga da máquina nunca entra (medidas `{}`, env `{}`).
  const SEM_LIMITE = Number.MAX_SAFE_INTEGER;
  const simultaneos = capacidade.calcularSlots(par, {}, {}).slots;
  const teto = capacidade.calcularSlots({ teto: par.teto, simultaneos: SEM_LIMITE }, {}, {}).slots;
  const campo = (nome, efetivo) => {
    if (par[nome] === undefined) return `${nome} DEFAULTS`;
    const l = linhaDeChave(f.textos?.config, ['orquestracao', 'paralelismo', nome]) ?? '?';
    return par[nome] === efetivo ? `${nome} config:${l}` : `${nome} config:${l} (efetivo ${efetivo})`;
  };
  return det('orquestracao', { simultaneos, teto }, `${campo('simultaneos', simultaneos)}; ${campo('teto', teto)}`);
}

/** Validade da calibração do paralelismo; igual a `ATTEST_TTL_DAYS` do doctor (checagem `paralelismo-calibrado`). */
const VALIDADE_CALIBRACAO_DIAS = 180;

/** Calibração por núcleos desta máquina: a de `capacidade.calibrar` (a mesma de `--sugerir`); `GABARITO_CAP_CORES` vale como em `medir`. */
export function calibracaoDaMaquina(hoje) {
  const env = Number(process.env.GABARITO_CAP_CORES);
  const cores = Number.isFinite(env) && env > 0 ? env : availableParallelism();
  const { simultaneos, teto, limites } = capacidade.calibrar({ cores });
  return { cores, paralelismo: { simultaneos, teto, limites, calibradoEm: hoje } };
}

/** Sem nenhum campo de calibração (config nova, ou só `arquivosDeContenda`): é o onboarding de 1ª vez para o paralelismo. */
const semCalibracao = (par) => !ehObjeto(par) || ['simultaneos', 'teto', 'limites', 'calibradoEm'].every((k) => par[k] === undefined);

/**
 * FX3 r2 (GM-13): quem calibra é o script, nunca o usuário colando comando, e nunca por cima do que o dono tem sem ele ver.
 * Só grava a calibração quando (1) o paralelismo está AUSENTE (onboarding de 1ª vez) ou (2) o item `trocar orquestracao` pediu
 * (`recalibrar`, depois de a prévia mostrar antes ⇒ depois e o dono confirmar). Vencido, inválido, teto < simultaneos ou posto à mão
 * ficam como estão em qualquer outro `gravar`: o doctor segue avisando. Pura além da leitura de núcleos.
 */
function paralelismoCalibrado(par, hoje, recalibrar) {
  if (!recalibrar && !semCalibracao(par)) return {};
  return { paralelismo: calibracaoDaMaquina(hoje).paralelismo };
}

const textoParalelismo = (p) => {
  const l = ehObjeto(p?.limites) ? p.limites : {};
  return `simultaneos ${p?.simultaneos ?? '—'}, teto ${p?.teto ?? '—'}, limites carga ${l.loadPorCoreMax ?? '—'}/memória ${l.memDisponivelMinMB ?? '—'} MB/disco ${l.discoLivreMinGB ?? '—'} GB`;
};

/** Prévia do item `trocar orquestracao`: o que está gravado ⇒ o que será gravado (nada é escrito aqui). */
export function previaRecalibracao(par, hoje) {
  const { cores, paralelismo } = calibracaoDaMaquina(hoje);
  const antes = ehObjeto(par) && !semCalibracao(par) ? par : null;
  return {
    antes: antes === null ? null : { simultaneos: antes.simultaneos, teto: antes.teto, limites: antes.limites, calibradoEm: antes.calibradoEm },
    depois: paralelismo,
    cores,
    texto: `recalibrar o paralelismo desta máquina (${cores} núcleos): ${antes === null ? 'hoje sem calibração gravada' : textoParalelismo(antes)} ⇒ ${textoParalelismo(paralelismo)}; só grava com o seu ok`,
  };
}

/** Os 5 itens, na `ORDEM_ITENS`. Pura: só lê `fatos`. */
export function detectar(fatos) {
  return [detectarTipoRepo(fatos), detectarAmbientes(fatos), detectarPlanejamento(fatos), detectarVersionamento(fatos), detectarOrquestracao(fatos)];
}

// ────────────────────────────────────────────────────────────── perguntas, prévia e config (T6b)

export const MAX_PERGUNTAS = 5;
/** O que a autonomia NUNCA cala (GM-22 REQ-TXT-1): a guarda segue perguntando nestes casos. */
const FRASE_CALA_AUTONOMIA = 'Sempre pergunto antes de tocar dados no ar, apagar em massa, mexer ou pular travas.';

export const IDS_FIXAS = ['politica', 'autonomia', 'perfil'];
const POLITICAS = ['continua', 'janela', 'sob_demanda'];
const PERFIS = Object.keys(PERFIS_MODELO);
const PRODUTO = { politica: 'sob_demanda', autonomia: 'espera', perfil: 'padrao' };
// GM-15 T14 (AUT-2 a): 1 pergunta, 3 respostas, 4 chaves. O padrão (1ª) é a mais contida; nenhuma resposta liga o que a anterior desliga.
export const AUTONOMIAS = ['espera', 'trabalha', 'publica'];
export const CHAVES_AUTONOMIA = {
  espera: { entrega: false, guarda: 'nenhuma', julga_emendas: false, libera_teto: false },
  trabalha: { entrega: false, guarda: 'orquestrador', julga_emendas: true, libera_teto: true },
  publica: { entrega: true, guarda: 'orquestrador', julga_emendas: true, libera_teto: true },
};
// A prévia técnica segue byte a byte a da 2.0.0 nos dois extremos ("não"/"sim"); só a resposta nova ganha texto próprio.
const TEXTO_AUTONOMIA = {
  espera: 'não',
  trabalha: 'trabalha sozinha, espera o seu ok para publicar',
  publica: 'sim',
};
const ROTULO_AUTONOMIA_TRABALHA = 'Trabalhe sozinha, mas espere o meu "pode" para publicar';
const ROTULO_AUTONOMIA_PUBLICA = 'Pode publicar sozinha, dentro da regra escolhida';
const autonomiaGravavel = (a) => AUTONOMIAS.includes(a);

/**
 * As 4 chaves de autonomia lidas da config, cada uma por si (`entrega.autonomia`, `guarda.autonomia`, `sombra.julga_emendas`,
 * `sombra.libera_teto`): `{ resposta }` quando batem EXATAMENTE com uma das 3 respostas (chave ausente = valor mais contido);
 * `{ mista: true }` quando não batem, ou quando só a config legada da E3/1.1 (`continua`/`janela` sem `entrega.autonomia`) sobe sozinha;
 * `{ invalida }` quando `entrega.autonomia` não é booleano (default do produto + aviso, como antes).
 */
function autonomiaDaConfig(cfg) {
  const ent = ehObjeto(cfg.entrega) ? cfg.entrega : {};
  const gu = ehObjeto(cfg.guarda) ? cfg.guarda : {};
  const so = ehObjeto(cfg.sombra) ? cfg.sombra : {};
  if (ent.autonomia !== undefined && typeof ent.autonomia !== 'boolean') return { invalida: ent.autonomia };
  if (ent.autonomia === undefined && (ent.politica === 'continua' || ent.politica === 'janela')) return { mista: true };
  const lido = { entrega: ent.autonomia ?? false, guarda: gu.autonomia ?? 'nenhuma', julga_emendas: so.julga_emendas ?? false, libera_teto: so.libera_teto ?? false };
  const achada = AUTONOMIAS.find((r) => Object.keys(lido).every((k) => lido[k] === CHAVES_AUTONOMIA[r][k]));
  return achada ? { resposta: achada } : { mista: true };
}
// GM-14 T7 (REQ-ONB-2): rótulos pela consequência, em palavras de quem não programa; os VALORES seguem os da 2.0.0.
const ROTULO_POLITICA = {
  continua: 'Publique sozinha assim que os testes passarem',
  janela: 'Publique sozinha, só dentro do horário combinado',
  sob_demanda: 'Só abra o pedido de revisão; eu publico',
};
const ROTULO_NAO_COM_POLITICA_FROUXA = 'Espere o meu "pode": só abra o pedido de revisão';
const ROTULO_PERFIL = {
  economia: 'Gastar menos, mesmo que erre um pouco mais',
  padrao: 'Equilibrar: nem o mais barato nem o mais cuidadoso',
  qualidade: 'Errar menos, mesmo que gaste mais',
};
const fusoLocal = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
export const janelaPadrao = (fuso) => ({ dias: [1, 2, 3, 4, 5], inicio: '09:00', fim: '17:00', fuso });
const configLegivel = (existente) => (ehObjeto(existente) && typeof existente.erro !== 'string' ? existente : {});
const ordemDe = (item) => ORDEM_ITENS.indexOf(item);
const rotuloNulo = () => 'Deixar em aberto por enquanto';

/** Perfil nunca inventado aqui: a chave vem de `PERFIS_MODELO`; perfil novo sem frase própria cai no nome dele. */
const rotuloPerfil = (nome) => ROTULO_PERFIL[nome] ?? nome;

/** As 3 decisões fixas, com o default tirado da config existente (valor inválido ⇒ default do produto + `aviso`). */
function perguntasFixas(existente) {
  const cfg = configLegivel(existente);
  const ent = ehObjeto(cfg.entrega) ? cfg.entrega : {};
  const orq = ehObjeto(cfg.orquestracao) ? cfg.orquestracao : {};
  const inval = (campo, bruto, padrao) => `${campo}: config tinha ${JSON.stringify(bruto)} inválido; default ${padrao}`;
  let politica = PRODUTO.politica;
  let avisoPol;
  if (ent.politica !== undefined) {
    if (POLITICAS.includes(ent.politica)) politica = ent.politica;
    else avisoPol = inval('entrega.politica', ent.politica, PRODUTO.politica);
  }
  let autonomia = PRODUTO.autonomia;
  let avisoAut;
  let mista = false;
  const lidaAut = autonomiaDaConfig(cfg);
  if ('invalida' in lidaAut) avisoAut = inval('entrega.autonomia', lidaAut.invalida, 'espera o seu ok para tudo');
  else if (lidaAut.mista) mista = true; // config mista ou legada: sem default; o dono escolhe (nada é promovido nem rebaixado calado)
  else autonomia = lidaAut.resposta;
  let perfil = PRODUTO.perfil;
  let avisoPerfil;
  if (orq.perfil !== undefined) {
    if (typeof orq.perfil === 'string' && PERFIS.includes(orq.perfil)) perfil = orq.perfil;
    else avisoPerfil = inval('orquestracao.perfil', orq.perfil, PRODUTO.perfil);
  }
  const com = (p, aviso) => (aviso ? { ...p, aviso } : p);
  return [
    com({ id: 'politica', texto: 'Com a entrega pronta, a IA abre um pedido de revisão, ou publica sozinha se os testes passarem?', opcoes: POLITICAS.map((v) => ({ valor: v, rotulo: ROTULO_POLITICA[v] })), default: politica }, avisoPol),
    com({
      id: 'autonomia',
      texto: mista
        ? `A autonomia está mista: como devo trabalhar? Nada muda sem a sua escolha. ${FRASE_CALA_AUTONOMIA}`
        : `Posso trabalhar e publicar sozinha? ${FRASE_CALA_AUTONOMIA}`,
      opcoes: [
        { valor: 'espera', rotulo: politica !== 'sob_demanda' ? ROTULO_NAO_COM_POLITICA_FROUXA : 'Espere o meu "pode" para tudo, inclusive antes de publicar' },
        { valor: 'trabalha', rotulo: ROTULO_AUTONOMIA_TRABALHA },
        { valor: 'publica', rotulo: ROTULO_AUTONOMIA_PUBLICA },
      ],
      default: mista ? null : autonomia,
      ...(mista ? { mista: true } : {}),
    }, avisoAut),
    com({ id: 'perfil', texto: 'Entre gastar menos e errar menos, o que pesa mais para você?', opcoes: PERFIS.map((v) => ({ valor: v, rotulo: rotuloPerfil(v) })), default: perfil }, avisoPerfil),
  ];
}

/**
 * Valor já gravado numa resposta anterior (D-T14-2): "trocar" não desfaz a resposta condicional. `undefined` = nada gravado.
 * `tipo_repo` não precisa de ramo: o `app` gravado já é `candidatos[0]` (e `repo-sem-app` volta como fato detectado, sem pergunta).
 */
function respostaGravada(item, cfg) {
  const ent = ehObjeto(cfg.entrega) ? cfg.entrega : {};
  const onb = ehObjeto(cfg.onboarding) ? cfg.onboarding : {};
  if (item === 'versionamento') return ent.base;
  if (item === 'ambientes') return ehObjeto(onb.fatos?.ambientes) ? onb.fatos.ambientes.producao : undefined;
  return undefined;
}

// GM-14 T7: a pergunta de cada fato fala do projeto (sem fonte, estado nem motivo técnico: isso fica na prévia técnica).
const TEXTO_DO_ITEM = {
  tipo_repo: 'O projeto tem um aplicativo ou site para publicar, ou só código de apoio e documentos?',
  ambientes: 'Qual destes é a versão que as pessoas usam de verdade?',
  planejamento: 'Onde vocês anotam o que precisa ser feito?',
  versionamento: 'Em qual linha de trabalho as mudanças aprovadas se juntam?',
  orquestracao: 'Quantas frentes de trabalho a IA pode tocar ao mesmo tempo?',
};
const ROTULO_CANDIDATO = {
  tipo_repo: { app: 'Tem um aplicativo ou site', 'repo-sem-app': 'Não, só código de apoio e documentos' },
  planejamento: { arquivos: 'Em arquivos dentro do próprio projeto' },
};
/** O nome vindo do projeto (ambiente, ferramenta, linha de trabalho) vai como está; só os valores do produto ganham frase. */
const rotuloDeCandidato = (item, c) => ROTULO_CANDIDATO[item]?.[c] ?? String(c);

function perguntaDeItem(i, cfg) {
  const asked = i.estado === 'ambiguo';
  let cands = [...i.candidatos];
  if (!asked && cands.length === 0 && i.item === 'planejamento') cands = ['arquivos']; // regra da 1.1 (ferramentas-mcp.json, _comment)
  const opcoes = cands.map((c) => ({ valor: c, rotulo: rotuloDeCandidato(i.item, c) }));
  if (!asked) opcoes.push({ valor: null, rotulo: rotuloNulo() });
  let padrao = asked ? i.valor : (cands[0] ?? null);
  const gravada = respostaGravada(i.item, cfg);
  if (gravada !== undefined && cands.includes(gravada)) padrao = gravada;
  // MAJOR-1 (r2): "deixar não detectado" é resposta gravada em `onboarding.naoDetectado`; `trocar` de outro item não a desfaz.
  else if (!asked && gravada === undefined && Array.isArray(cfg.onboarding?.naoDetectado) && cfg.onboarding.naoDetectado.includes(i.item)) padrao = null;
  return { id: i.item, texto: TEXTO_DO_ITEM[i.item] ?? 'Qual destas opções vale para o projeto?', opcoes, default: padrao };
}

/** Ferramenta externa já gravada (`fluxo.ferramenta` texto não vazio e ≠ `arquivos`), ou `null`. */
const ferramentaGravada = (cfg) => {
  const f = cfg.fluxo?.ferramenta;
  return typeof f === 'string' && f.trim() !== '' && f.trim() !== 'arquivos' ? f.trim() : null;
};

/**
 * `trocar planejamento`: "no próprio repositório" sempre primeiro (mesmo com conector gravado), depois os conectores achados e, se a
 * ferramenta gravada não tem conector correspondente, ela mesma (para o dono poder mantê-la). O valor de um conector é o nome do servidor;
 * o da ferramenta gravada é o nome dela. O `default` é o que já está gravado; a ordem não muda por causa dele.
 */
function perguntaTrocarPlanejamento(cfg, conectores) {
  const gravado = typeof cfg.fluxo?.mcp === 'string' ? cfg.fluxo.mcp : null;
  const fer = ferramentaGravada(cfg);
  const doGravado = gravado !== null ? conectores.find((c) => c.nome === gravado) : undefined;
  const doNome = fer !== null ? conectores.find((c) => c.ferramenta === fer) : undefined;
  const opcoes = [{ valor: 'arquivos', rotulo: 'No próprio repositório (arquivos)' }, ...conectores.map((c) => ({ valor: c.nome, rotulo: `${c.ferramenta} (conector ${c.nome})` }))];
  if (fer !== null && !doNome && !doGravado) opcoes.push({ valor: fer, rotulo: `${fer} (já gravada neste projeto)` });
  const padrao = doGravado ? doGravado.nome : doNome ? doNome.nome : fer !== null ? fer : 'arquivos';
  return { id: 'planejamento', texto: TEXTO_DO_ITEM.planejamento, opcoes, default: padrao };
}

const semEscolha = (i, cfg) => perguntaDeItem(i, cfg).opcoes.length < 2;

/** D-T14-1: o default vem primeiro (Enter no `AskUserQuestion` escolhe a 1ª opção); as demais ficam na ordem original. */
const defaultPrimeiro = (p) => {
  const k = p.opcoes.findIndex((o) => o.valor === p.default);
  return k <= 0 ? p : { ...p, opcoes: [p.opcoes[k], ...p.opcoes.slice(0, k), ...p.opcoes.slice(k + 1)] };
};

/**
 * Perguntas do onboarding: as 3 fixas (política, autonomia, perfil) e 1 por fato `ambiguo` ou `nao_detectado`, na ordem de
 * `ORDEM_ITENS`. Teto `MAX_PERGUNTAS`: o que não cabe fica sem pergunta (e sem valor: `configDasRespostas` o põe em `naoDetectado`).
 * Fato detectado nunca é perguntado. `existente` = `configExistente` dos fatos (ausente/corrompido ⇒ defaults do produto).
 * Em cada pergunta o default é a 1ª opção (D-T14-1).
 */
export function perguntas(itens, existente, { trocar, conectores = [] } = {}) {
  const fixas = perguntasFixas(existente);
  const cfg = configLegivel(existente);
  // FX4 D1: o `AskUserQuestion` rejeita pergunta com < 2 opções; item sem escolha real é fato (fica não detectado), não pergunta.
  const abertos = [...itens].filter((i) => i.estado !== 'detectado' && !semEscolha(i, cfg)).sort((a, b) => ordemDe(a.item) - ordemDe(b.item));
  // REQ-ONB-1: `trocar planejamento` é o único caminho para uma ferramenta externa; fora dele o item nunca vira pergunta.
  const doTrocar = trocar === 'planejamento' ? [perguntaTrocarPlanejamento(cfg, conectores)] : [];
  const ordenadas = [...fixas, ...abertos.slice(0, MAX_PERGUNTAS - fixas.length).map((i) => perguntaDeItem(i, cfg))].map(defaultPrimeiro).concat(doTrocar); // a do trocar não reordena: "no próprio repositório" é a 1ª
  // GM-14 T7: a 1ª ocorrência de cada termo do glossário, na ordem em que o dono lê (pergunta e depois as opções), leva a explicação
  const vistos = new Set();
  return ordenadas.map((p) => ({ ...p, texto: explicarPrimeira(p.texto, vistos), opcoes: p.opcoes.map((o) => ({ ...o, rotulo: explicarPrimeira(o.rotulo, vistos) })) }));
}

const valorTexto = (v) => (v === null || v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v));

/** Política efetiva de uma escolha, pela função do produto (nunca reimplementada). `null` se a função recusar. */
function efetivaDe(politica, autonomia, fuso) {
  const r = politicaEfetiva(lerConfigEntrega({ entrega: { politica, autonomia, janela: janelaPadrao(fuso) } }));
  return r.ok ? r.politica : null;
}

/**
 * Prévia em texto: `detectei:` com 1 fato por linha (estado e fonte), as 3 decisões com default, a política efetiva quando
 * difere da escolhida, a janela padrão e a linha `trocar <item>`. `fuso` entra na janela padrão (CLI: o do `Intl`).
 */
export function previa(itens, perguntasDoOnboarding, { fuso = fusoLocal(), calibracao = [], existente, suites = null } = {}) {
  const ps = Object.fromEntries(perguntasDoOnboarding.map((p) => [p.id, p]));
  const linhas = ['detectei:'];
  for (const i of itens) {
    const v = valorTexto(i.valor);
    const extra = i.item === 'ambientes' ? '; ambientes: informativo; a guarda usa guarda.ambientes' : '';
    linhas.push(`- ${i.item}: ${i.estado}${v ? ` ${v}` : ''} (fonte: ${i.fonte})${i.motivo ? `; motivo: ${i.motivo}` : ''}${extra}`);
  }
  if (suites !== null) linhas.push(`- suítes de teste: ${suites.suites.map((x) => x.cmd).join(', ')} (fonte: ${suites.fonte})`);
  linhas.push('', 'decido com você (default entre colchetes):');
  const fixas = [['politica', 'política de entrega'], ['autonomia', 'autonomia para publicar'], ['perfil', 'perfil de modelos']];
  for (const [id, nome] of fixas) {
    const p = ps[id];
    if (!p) continue;
    const d = id === 'autonomia' ? (p.mista ? 'autonomia mista: preciso da sua escolha' : TEXTO_AUTONOMIA[p.default] ?? p.default) : p.default;
    linhas.push(`- ${nome}: ${d}${p.aviso ? ` (${p.aviso})` : ''}`);
  }
  const pol = ps.politica?.default;
  const aut = ps.autonomia?.default;
  if (pol !== undefined && autonomiaGravavel(aut)) {
    const publica = aut === 'publica'; // só a resposta 3 liga `entrega.autonomia`: é ela que libera a política
    const ef = efetivaDe(pol, publica, fuso);
    if (ef !== null && ef !== pol) linhas.push(`- política efetiva: ${ef} (escolhida ${pol}, mas a autonomia está ${publica ? 'sim' : 'não'}: só a autonomia libera a política)`);
  }
  // FX4 item 5 (Sombra): a troca do alias do orquestrador aparece antes de gravar, não só depois.
  const orqAtual = ehObjeto(configLegivel(existente).orquestracao) ? configLegivel(existente).orquestracao : {};
  const aliasAntigo = ehObjeto(orqAtual.modelo) ? orqAtual.modelo.alias : undefined;
  const perfilEscolhido = ps.perfil?.default;
  if (typeof aliasAntigo === 'string' && aliasAntigo !== '' && typeof perfilEscolhido === 'string') {
    const novo = resolverModelo({ ...orqAtual, perfil: perfilEscolhido }, 'orquestrador').modelo;
    // FX4 r2 MINOR-1: só cita um perfil que de fato resolve para o alias antigo (o `economia` não é `opus` para quem tinha `sonnet`).
    const mantem = ['padrao', 'economia', 'qualidade'].filter((pf) => resolverModelo({ ...orqAtual, perfil: pf }, 'orquestrador').modelo === aliasAntigo);
    const como = mantem.length > 0 ? `perfil ${mantem.join(' ou ')} ou modelos.orquestrador` : 'modelos.orquestrador';
    if (novo !== aliasAntigo) linhas.push(`- modelo do orquestrador: ${aliasAntigo} ⇒ ${novo} (vem do perfil ${perfilEscolhido}; para manter ${aliasAntigo}: ${como})`);
  }
  const j = janelaPadrao(fuso);
  linhas.push(`- janela padrão, se a política for "janela" e o config não tiver uma: dias ${j.dias.join(',')}, ${j.inicio}-${j.fim}, fuso ${j.fuso}`);
  const abertos = itens.filter((i) => i.estado !== 'detectado');
  if (abertos.length > 0) {
    linhas.push('', 'fatos que preciso de você:');
    for (const i of [...abertos].sort((a, b) => ordemDe(a.item) - ordemDe(b.item))) {
      const p = ps[i.item];
      if (p) linhas.push(`- ${i.item}: pergunto (default ${valorTexto(p.default) || 'deixar não detectado'})`);
      else if (semEscolha(i, {})) linhas.push(`- ${i.item}: sem opção para escolher; fica nao_detectado e nada é gravado para ele (trocar ${i.item} depois)`);
      else linhas.push(`- ${i.item}: fica nao_detectado (acima do teto de ${MAX_PERGUNTAS} perguntas); nada é gravado para ele`);
    }
  }
  if (calibracao.length > 0) linhas.push('', 'calibração do paralelismo:', ...calibracao.map((l) => `- ${l}`));
  linhas.push('', `Para trocar um item depois: trocar <item> (${ORDEM_ITENS.join(', ')}).`);
  return linhas.join('\n');
}

/**
 * Respostas ⇒ o que gravar. Pura: não escreve, não muta `existente`. `respostas` = `{ [id da pergunta]: valor }`; pergunta sem
 * resposta usa o default dela. `fuso` entra só na janela padrão. → `{ patches: { [secao]: object }, perfil?: 'repo-sem-app', naoDetectado }`.
 * Resolvido = detectado ou perguntado e respondido (≠ null); o resto vai a `naoDetectado` na ordem de `ORDEM_ITENS` e nada dele é gravado.
 */
export function configDasRespostas(itens, respostas, existente, hoje, { fuso = 'UTC', recalibrar = false, trocar, conectores = [] } = {}) {
  const cfg = configLegivel(existente);
  const ps = Object.fromEntries(perguntas(itens, existente, { trocar, conectores }).map((p) => [p.id, p]));
  const dado = respostas ?? {};
  const resp = (id) => (Object.hasOwn(dado, id) ? dado[id] : ps[id].default);
  const politica = resp('politica');
  const autonomia = resp('autonomia');
  const perfil = resp('perfil');
  // Sem escolha (config mista sem resposta): as 4 chaves ficam como estão; nada é promovido nem rebaixado calado.
  const entrega = autonomiaGravavel(autonomia) ? { politica, autonomia: CHAVES_AUTONOMIA[autonomia].entrega } : { politica };
  if (politica === 'janela' && lerConfigEntrega(cfg).janela === null) entrega.janela = janelaPadrao(fuso);

  const por = Object.fromEntries(itens.map((i) => [i.item, i]));
  const resolvido = {}; // item ⇒ valor resolvido
  for (const i of itens) {
    if (i.estado === 'detectado') resolvido[i.item] = i.valor;
    else if (ps[i.item]) {
      const r = resp(i.item);
      if (r !== null && r !== undefined) resolvido[i.item] = r;
    }
  }
  if (trocar === 'planejamento' && ps.planejamento) {
    const r = resp('planejamento');
    const c = conectores.find((x) => x.nome === r);
    const fer = ferramentaGravada(cfg);
    if (c) resolvido.planejamento = { ferramenta: c.ferramenta, mcp: c.nome };
    else if (fer !== null && r === fer) resolvido.planejamento = { ferramenta: fer, mcp: typeof cfg.fluxo?.mcp === 'string' && cfg.fluxo.mcp !== '' ? cfg.fluxo.mcp : null }; // manter a gravada
    else resolvido.planejamento = { ferramenta: 'arquivos', mcp: null };
  }

  const patches = { entrega };
  if (autonomiaGravavel(autonomia)) {
    const k = CHAVES_AUTONOMIA[autonomia];
    patches.guarda = { autonomia: k.guarda };
    patches.sombra = { julga_emendas: k.julga_emendas, libera_teto: k.libera_teto };
  }
  let perfilRaiz;
  if (resolvido.tipo_repo === 'repo-sem-app') perfilRaiz = 'repo-sem-app';

  patches.fluxo = { resolvidoEm: hoje };
  const pl = resolvido.planejamento;
  if (pl !== undefined) {
    if (ehObjeto(pl)) {
      patches.fluxo.ferramenta = pl.ferramenta;
      if (typeof pl.mcp === 'string' && pl.mcp !== '') patches.fluxo.mcp = pl.mcp;
      else if (pl.ferramenta === 'arquivos') patches.fluxo.mcp = null; // a chave sai `null`, não ausente (REQ-ONB-1)
    } else patches.fluxo.ferramenta = pl;
  }

  const literal = por.versionamento?.estado === 'nao_detectado' && por.versionamento.motivo === MOTIVO_BRANCHPADRAO;
  if (resolvido.versionamento !== undefined) {
    entrega.base = resolvido.versionamento;
    if (literal) delete resolvido.versionamento; // D-1: grava só a base; o item segue não detectado e sem `resolvidoEm`
    else patches.versionamento = { resolvidoEm: hoje };
  }

  const orq = ehObjeto(cfg.orquestracao) ? cfg.orquestracao : {};
  const modeloAtual = ehObjeto(orq.modelo) ? orq.modelo : {};
  patches.orquestracao = {
    ...paralelismoCalibrado(orq.paralelismo, hoje, recalibrar),
    perfil,
    modelo: {
      alias: resolverModelo({ ...orq, perfil }, 'orquestrador').modelo,
      politica: modeloAtual.politica ?? 'mais-potente',
      validadeDias: modeloAtual.validadeDias ?? 90,
      resolvidoEm: hoje,
    },
  };

  const naoDetectado = ORDEM_ITENS.filter((item) => resolvido[item] === undefined);
  patches.onboarding = { resolvidoEm: hoje, naoDetectado };
  const amb = resolvido.ambientes;
  if (amb !== undefined) {
    const outros = ehObjeto(amb) ? amb.outros : (por.ambientes?.candidatos ?? []).filter((c) => c !== amb);
    patches.onboarding.fatos = { ambientes: ehObjeto(amb) ? { producao: amb.producao, outros } : { producao: amb, outros } };
  }
  // A escolha do dono fica registrada: sem essa marca, ferramenta ≠ arquivos foi adotada sem escolha (o `--atualizar` avisa).
  if (trocar === 'planejamento') patches.onboarding.fatos = { ...patches.onboarding.fatos, planejamento: { origem: 'dono' } };
  return { patches, ...(perfilRaiz ? { perfil: perfilRaiz } : {}), naoDetectado };
}

// ────────────────────────────────────────────────────────────── gravar

const falha = (erro, motivo) => ({ ok: false, erro, motivo });

function lerRespostas(caminho) {
  if (typeof caminho !== 'string' || caminho === '' || !existsSync(caminho)) return falha('respostas_ausentes', 'arquivo de respostas não existe (use --respostas <arquivo.json>)');
  let obj;
  try {
    obj = JSON.parse(readFileSync(caminho, 'utf8'));
  } catch (e) {
    return falha('respostas_invalidas', `respostas não são JSON (${String(e.message).split('\n')[0]})`);
  }
  if (!ehObjeto(obj)) return falha('respostas_invalidas', 'respostas precisam ser um objeto JSON { id: valor }');
  return { respostas: obj };
}

/**
 * Grava a config do onboarding. SEMPRE redetecta (fonte única) e compara com a prévia que o dono viu (`_previa` no arquivo de
 * respostas = `itens` de `detectar`): estado ou valor de QUALQUER fato diferente, abaixo ou acima do teto de perguntas, ou
 * pergunta que mudou ⇒ falha fechado (`deteccao_mudou`) e pede rodar `detectar` de novo. Sem `_previa` ⇒ `previa_ausente`. Falha ⇒ `{ ok:false, erro, motivo }` e nada escrito. Sucesso ⇒
 * `{ ok:true, diff, naoDetectado, removidas, efetiva? }` com UMA escrita de `harness.config.json` (tmp + rename); `efetiva` só quando a
 * política efetiva (função do produto, sobre a config gravada) difere da escolhida. `dryRun` não escreve.
 */
export function gravar(raiz, caminhoRespostas, { rodar = rodarReal, hoje = hojeISO(), fuso = fusoLocal(), dryRun = false, trocar } = {}) {
  const cfg = lerObjeto(join(raiz, 'harness.config.json'));
  if (cfg.erro) return falha('config_invalida', `harness.config.json ilegível (${cfg.erro})`);
  const lidas = lerRespostas(caminhoRespostas);
  if (lidas.ok === false) return lidas;
  const { _previa: previaVista, _recalibrar: recalibrarPedido, ...respostas } = lidas.respostas;
  if (recalibrarPedido !== undefined && recalibrarPedido !== true) return falha('respostas_invalidas', '`_recalibrar` só vale `true` (o item `trocar orquestracao` depois do ok do dono)');
  if (!Array.isArray(previaVista)) return falha('previa_ausente', 'respostas sem `_previa` (copie `itens` da saída de `detectar`); sem a prévia não há como saber se a detecção mudou');
  if (!previaVista.every((i) => ehObjeto(i) && typeof i.item === 'string' && typeof i.estado === 'string')) return falha('respostas_invalidas', '`_previa` precisa ser a lista `itens` de `detectar` ({ item, estado, valor })');
  let fatos;
  try {
    fatos = coletarFatos(raiz, { rodar, hoje });
  } catch (e) {
    return falha('falha', String(e.message).split('\n')[0]);
  }
  const itens = detectar(fatos);
  // Fato que mudou desde a prévia (estado ou valor), abaixo OU acima do teto de perguntas: falha fechado (P1 T6b, MAJOR-1 da r1).
  // Inclui `suites` (GM-21 T2, DT5): o que o `gravar` escreve é o que a prévia mostrou.
  const visto = new Map(previaVista.map((i) => [i.item, i]));
  const atuais = itensDaPrevia(fatos);
  const mudou = atuais.filter((i) => {
    const v = visto.get(i.item);
    return !v || v.estado !== i.estado || JSON.stringify(v.valor ?? null) !== JSON.stringify(i.valor ?? null);
  }).map((i) => i.item);
  if (visto.has('suites') && !atuais.some((i) => i.item === 'suites')) mudou.push('suites'); // a prévia mostrou a suíte e ela sumiu
  if (mudou.length > 0) return falha('deteccao_mudou', `fato mudou desde a prévia: ${mudou.join(', ')}; rode detectar de novo`);
  const conectores = conectoresDePlanejamento(fatos);
  const ps = perguntas(itens, fatos.configExistente, { trocar, conectores });
  const ids = new Set(ps.map((p) => p.id));
  const semPergunta = Object.keys(respostas).filter((k) => !ids.has(k));
  const semResposta = ps.map((p) => p.id).filter((id) => !Object.hasOwn(respostas, id));
  if (semPergunta.length > 0 || semResposta.length > 0) {
    const partes = [];
    if (semPergunta.length > 0) partes.push(`resposta sem pergunta: ${semPergunta.join(', ')}`);
    if (semResposta.length > 0) partes.push(`pergunta sem resposta: ${semResposta.join(', ')}`);
    return falha('deteccao_mudou', `${partes.join('; ')}; a detecção mudou desde a prévia, rode detectar de novo`);
  }
  for (const p of ps) {
    if (!p.opcoes.some((o) => o.valor === respostas[p.id])) {
      return falha('resposta_fora_das_opcoes', `${p.id}: ${JSON.stringify(respostas[p.id])} fora das opções (${p.opcoes.map((o) => JSON.stringify(o.valor)).join(', ')})`);
    }
  }
  const { patches, perfil, naoDetectado } = configDasRespostas(itens, respostas, fatos.configExistente, hoje, { fuso, recalibrar: recalibrarPedido === true, trocar, conectores });
  const suites = detectarSuites(fatos);
  let r;
  try {
    r = aplicarConfig(raiz, { secoes: patches, perfil }, { dryRun: dryRun || suites !== null });
    if (suites !== null) {
      // `gates` não é seção do `aplicarConfig`: junta ao resultado dele e faz a MESMA escrita única (tmp + rename).
      const depois = mergeDeep(r.depois, { gates: { suites: suites.suites } });
      r = { ...r, depois, diff: diffChaves(r.antes, depois) };
      const arquivo = join(raiz, 'harness.config.json');
      if (!dryRun && (r.diff.length > 0 || !existsSync(arquivo))) escreverAtomico(arquivo, depois);
    }
  } catch (e) {
    if (e instanceof ArquivoInvalido) return falha('config_invalida', e.message);
    return falha('falha', String(e.message ?? e).split('\n')[0]);
  }
  const ef = politicaEfetiva(lerConfigEntrega(r.depois));
  const efetiva = ef.ok && ef.politica !== respostas.politica ? ef.politica : undefined;
  return { ok: true, diff: r.diff, naoDetectado, removidas: r.removidas, ...(efetiva !== undefined ? { efetiva } : {}), ...(dryRun ? { dryRun: true } : {}) };
}

// ────────────────────────────────────────────────────────────── CLI

function main(argv) {
  const sub = argv[0];
  if (!['detectar', 'gravar', 'herdar', 'foco', 'janela', 'painel', 'autoupdate'].includes(sub)) {
    process.stderr.write('uso: onboarding.mjs detectar [--root <d>] [--hoje AAAA-MM-DD] [--fuso <IANA>] [--recalibrar] [--trocar planejamento] | gravar --respostas <arquivo.json> [--root <d>] [--hoje AAAA-MM-DD] [--fuso <IANA>] [--dry-run] [--trocar planejamento] | herdar --root <d> [--gravar --planos-legados <p> --terminais <A,B> [--dry-run]] | herdar --tasks --entrega <ID> --arquivo <lista.json> [--root <d>] [--gravar [--dry-run]] | foco --root <d> [--sim] | janela --root <d> [--sim] | painel --root <d> [--local lateral|acima] | autoupdate --root <d> [--sim]\n');
    return 2;
  }
  const raiz = arg(argv, 'root', null) ?? raizDoRepo(process.cwd());
  const saida = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`);
  if (sub === 'herdar' || sub === 'foco' || sub === 'janela' || sub === 'painel' || sub === 'autoupdate') {
    // GM-14 T1: só o despacho (T8 herdar, T9 foco). Falha com código vira `{ok:false, erro, motivo}`, exit 1.
    try {
      const r = sub === 'herdar' && argv.includes('--tasks')
        ? herdarTasks(raiz, { rodar: rodarReal, entrega: arg(argv, 'entrega', undefined), arquivo: arg(argv, 'arquivo', undefined), gravar: argv.includes('--gravar'), dryRun: argv.includes('--dry-run') })
        : sub === 'herdar'
        ? herdar(raiz, { rodar: rodarReal, gravar: argv.includes('--gravar'), planosLegados: arg(argv, 'planos-legados', undefined), terminais: arg(argv, 'terminais', undefined), dryRun: argv.includes('--dry-run') })
        : sub === 'autoupdate'
          ? (argv.includes('--sim') ? ligarAutoupdate : ofertaAutoupdate)(raiz, { env: process.env, pluginRoot: join(dirname(fileURLToPath(import.meta.url)), '..', '..') })
        : sub === 'janela'
          ? (argv.includes('--sim') ? gravarJanela(raiz, { rodar: rodarReal }) : ofertaJanela(raiz))
        : sub === 'painel'
          ? (argv.includes('--local') ? gravarLocal(raiz, arg(argv, 'local', null)) : ofertaLocal(raiz))
          : argv.includes('--sim') ? gravarFoco(raiz, { rodar: rodarReal }) : ofertaFoco(raiz);
      saida({ ok: true, ...r });
      return r.ok === false ? 1 : 0;
    } catch (e) {
      saida({ ok: false, erro: typeof e?.erro === 'string' ? e.erro : 'falha', motivo: String(e?.message ?? e).split('\n')[0] });
      return 1;
    }
  }
  const hoje = arg(argv, 'hoje', hojeISO());
  const fuso = arg(argv, 'fuso', fusoLocal());
  const trocar = arg(argv, 'trocar', undefined);
  if (trocar !== undefined && trocar !== 'planejamento') {
    saida({ ok: false, erro: 'trocar_invalido', motivo: '`--trocar` só aceita `planejamento`' });
    return 1;
  }
  if (sub === 'gravar') {
    const r = gravar(raiz, arg(argv, 'respostas', null), { rodar: rodarReal, hoje, fuso, dryRun: argv.includes('--dry-run'), trocar });
    saida(r);
    return r.ok ? 0 : 1;
  }
  const cfg = lerObjeto(join(raiz, 'harness.config.json'));
  if (cfg.erro) {
    saida({ ok: false, erro: 'config_invalida', motivo: `harness.config.json ilegível (${cfg.erro})` });
    return 1;
  }
  try {
    const fatos = coletarFatos(raiz, { rodar: rodarReal, hoje });
    const itens = detectar(fatos);
    const ps = perguntas(itens, fatos.configExistente, { trocar, conectores: conectoresDePlanejamento(fatos) });
    const par = configLegivel(fatos.configExistente).orquestracao?.paralelismo;
    const recal = argv.includes('--recalibrar') ? previaRecalibracao(par, hoje) : null;
    const nova = recal === null && semCalibracao(par) ? calibracaoDaMaquina(hoje) : null;
    const calibracao = recal !== null ? [recal.texto] : nova !== null ? [`o paralelismo será calibrado para esta máquina (${nova.cores} núcleos): ${textoParalelismo(nova.paralelismo)}`] : [];
    const suitesDet = detectarSuites(fatos);
    saida({ ok: true, itens: itensDaPrevia(fatos), suites: suitesDet === null ? null : suitesDet.suites, perguntas: ps, previaSimples: previaSimples(itens, ps, { conectores: conectoresDePlanejamento(fatos).length }), previa: previa(itens, ps, { fuso, calibracao, existente: fatos.configExistente, suites: suitesDet }), ...(recal !== null ? { recalibrar: { antes: recal.antes, depois: recal.depois, cores: recal.cores } } : {}) });
    return 0;
  } catch (e) {
    saida({ ok: false, erro: 'falha', motivo: String(e.message).split('\n')[0] });
    return 1;
  }
}

if (ehEntrypoint(import.meta.url)) process.exit(main(process.argv.slice(2)));
