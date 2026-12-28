/**
 * Recurso restaurado (GM-27 T11, REQ-GAT-1): o que o gate e `loop.mjs recurso limpar` dividem. A T12 reusa `casaPadrao` e `resolverRecurso`.
 *
 * O recurso é o banco, a fila ou o arquivo de estado que uma mutação suja. O restauro roda depois de CADA mutação; o que não voltou deixa uma marca
 * `sujo/<projeto>.<recurso>.json` na pasta de estado da MÁQUINA (por usuário, não por projeto), e qualquer gate do mesmo projeto restaura antes de medir.
 *
 * Prazo do restauro e da conferência: `PRAZO_RESTAURO_S` = 600 s, o mesmo padrão do comando de entrega (`TIMEOUT_PADRAO_S`, entrega.ts:33). Valor NÃO medido:
 * é um teto, não uma estimativa; quem tem restauro mais lento sobe a constante num commit com a medição.
 *
 * Nada aqui guarda o conteúdo de arquivo (só caminho relativo, raiz do clone e sha256), nem escreve conta, token ou caminho de clone em texto de erro.
 * `dist/vaga.js` ausente não derruba quem importa este módulo: só quem USA a marca recebe o motivo (como o gate faz com `dist/diario.js`).
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync, unlinkSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { RECURSO_RE } from './suites.mjs';

export const PRAZO_RESTAURO_S = 600;
export { RECURSO_RE };
const SHA_RE = /^[0-9a-f]{64}$/;
const VOLTAS_DA_MARCA = 3; // quantas vezes `prepararRecurso` relê a marca trocada durante o restauro

let vaga = null;
let erroVaga = 'dist/vaga.js ausente; rode node gates/scripts/build.mjs';
try {
  vaga = await import(pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'vaga.js')).href);
} catch { /* fica o motivo acima */ }

/** `{ vaga }` ou `{ erro }`: quem usa marca confere antes. */
export const usarVaga = () => (vaga === null ? { erro: erroVaga } : { vaga });

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const um = (s) => String(s).replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, ' ').trim();

// ── padrão de arquivo e nome do recurso ────────────────────────────────────────────────────────────────────────────────────────

/**
 * `*` casa dentro de um nível (nunca passa de `/`); `**` casa qualquer coisa, inclusive `/` (`a/**` + `/b` também casa `a/b`). O resto é literal.
 * Caminho relativo à raiz, sem `./`: absoluto ou com `..` nunca casa.
 */
export function casaPadrao(padrao, caminho) {
  if (typeof padrao !== 'string' || typeof caminho !== 'string' || padrao === '' || caminho === '') return false;
  if (caminho.startsWith('/') || caminho.endsWith('/') || caminho.split('/').includes('..')) return false;
  let re = '';
  for (let i = 0; i < padrao.length; i++) {
    const ch = padrao[i];
    if (ch === '*' && padrao[i + 1] === '*') {
      if (padrao[i + 2] === '/') { re += '(?:.*/)?'; i += 2; } else { re += '.*'; i += 1; }
    } else if (ch === '*') re += '[^/]*';
    else re += ch.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  }
  return new RegExp(`^${re}$`).test(caminho);
}

/** Valida `gates.restaurar`: `{ entradas, erros }`. Entrada torta é erro com o motivo, nunca ignorada. */
export function normalizarRestaurar(lista) {
  if (lista === undefined) return { entradas: [], erros: [] };
  if (!Array.isArray(lista)) return { entradas: [], erros: ['gates.restaurar deve ser uma lista de {arquivo, recurso, comando, conferir?}'] };
  const entradas = [];
  const erros = [];
  lista.forEach((e, i) => {
    const o = e !== null && typeof e === 'object' && !Array.isArray(e) ? e : null;
    const texto = (v) => typeof v === 'string' && v.trim() !== '';
    if (o === null) erros.push(`gates.restaurar[${i}]: não é um objeto`);
    else if (!texto(o.arquivo) || o.arquivo.startsWith('/') || o.arquivo.split('/').includes('..')) erros.push(`gates.restaurar[${i}]: arquivo ausente, absoluto ou com ".." (padrão relativo à raiz)`);
    else if (typeof o.recurso !== 'string' || !RECURSO_RE.test(o.recurso)) erros.push(`gates.restaurar[${i}]: recurso ausente ou fora da forma ${RECURSO_RE}`);
    else if (!texto(o.comando)) erros.push(`gates.restaurar[${i}]: comando ausente ou vazio`);
    else if (o.conferir !== undefined && !texto(o.conferir)) erros.push(`gates.restaurar[${i}]: conferir, quando declarado, é comando não vazio`);
    else entradas.push({ arquivo: o.arquivo, recurso: o.recurso, comando: o.comando, conferir: o.conferir });
  });
  const confs = new Map();
  for (const e of entradas) {
    const chave = e.recurso.toLowerCase();
    if (confs.has(chave) && confs.get(chave) !== (e.conferir ?? null)) erros.push(`gates.restaurar: o recurso ${e.recurso} aparece com conferir diferentes (config torta)`);
    else confs.set(chave, e.conferir ?? null);
  }
  return { entradas, erros };
}

/**
 * GM-32 T12: valida `gates.banco`, a lista de padrões de arquivo que SÃO banco (mesma gramática de `casaPadrao`). Mutação em arquivo que casa exige restauro
 * (da mutação ou de `gates.restaurar`) antes de abrir a task. `{ padroes, erros }`; `undefined` = não declarado (`[]` é declaração válida).
 */
export function normalizarBanco(lista) {
  if (lista === undefined) return { padroes: [], erros: [] };
  if (!Array.isArray(lista)) return { padroes: [], erros: ['gates.banco deve ser uma lista de padrões de arquivo'] };
  const padroes = [];
  const erros = [];
  lista.forEach((p, i) => {
    if (typeof p !== 'string' || p.trim() === '' || p.startsWith('/') || p.split('/').includes('..')) erros.push(`gates.banco[${i}]: padrão ausente, absoluto ou com ".." (relativo à raiz)`);
    else padroes.push(p);
  });
  return { padroes, erros };
}

/**
 * O recurso, o comando e a conferência de uma mutação. `m.recurso` vale; sem ele, o da entrada que casa com o arquivo. Comando: o da mutação (`m.restaurar`), senão o da config.
 * `{ nenhum: true }` = a mutação não usa recurso. `{ erro }` = reprova antes de mutar. A T12 usa esta mesma regra.
 */
export function resolverRecurso({ m, entradas, arquivo }) {
  const casando = entradas.filter((e) => casaPadrao(e.arquivo, arquivo));
  const recursos = [...new Set(casando.map((e) => e.recurso.toLowerCase()))];
  if (recursos.length > 1) return { erro: `config torta: o arquivo ${arquivo} casa com entradas de recursos diferentes (${casando.map((e) => e.recurso).join(', ')})` };
  const entrada = casando[0];
  if (m.recurso !== undefined && (typeof m.recurso !== 'string' || !RECURSO_RE.test(m.recurso))) return { erro: `recurso fora da forma ${RECURSO_RE}` };
  if (m.restaurar !== undefined && (typeof m.restaurar !== 'string' || m.restaurar.trim() === '')) return { erro: 'restaurar deve ser comando não vazio' };
  const recurso = m.recurso ?? entrada?.recurso;
  if (recurso === undefined) {
    return m.restaurar !== undefined ? { erro: 'a mutação traz restaurar mas nenhum recurso (campo "recurso" ou entrada de gates.restaurar que case com o arquivo): diga o recurso' } : { nenhum: true };
  }
  const doRecurso = entradas.find((e) => e.recurso.toLowerCase() === recurso.toLowerCase());
  const comando = m.restaurar ?? entrada?.comando ?? doRecurso?.comando;
  if (comando === undefined) return { erro: `o recurso ${recurso} não tem comando de restauro (nem na mutação nem em gates.restaurar)` };
  return { recurso, comando, conferir: doRecurso?.conferir };
}

// ── projeto ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** `{ projeto }` (12 dígitos do sha256 do commit raiz da linha principal a partir de HEAD) ou `{ erro: 'projeto_ilegivel', motivo }`. Clone raso não tem a raiz. */
export function projetoDe(dir) {
  const git = (...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }).trim();
  try {
    if (git('rev-parse', '--is-shallow-repository') !== 'false') return { erro: 'projeto_ilegivel', motivo: 'clone raso não tem o commit raiz; rode git fetch --unshallow' };
    const raiz = git('rev-list', '--first-parent', 'HEAD').split('\n').filter(Boolean).pop();
    if (!raiz || !/^[0-9a-f]{40,64}$/.test(raiz)) return { erro: 'projeto_ilegivel', motivo: 'sem commit raiz legível' };
    return { projeto: sha256(raiz).slice(0, 12) };
  } catch {
    return { erro: 'projeto_ilegivel', motivo: 'git não leu o histórico' };
  }
}

// ── marca ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Pasta das marcas, ou `{ erro }` (sem pasta de estado ou sem `dist/vaga.js`). */
export function pastaDasMarcas(env) {
  const v = usarVaga();
  if (v.erro) return { erro: v.erro };
  try {
    const dir = join(v.vaga.dirDeEstado(env), 'sujo');
    v.vaga.garantirPasta(dir);
    return { dir };
  } catch {
    return { erro: 'a pasta de estado da máquina não existe nem pode ser criada' };
  }
}

/** Caixa não conta: o APFS ignora, e `Banco:x` e `banco:x` são a mesma marca. */
export const arqMarca = (dir, projeto, recurso) => join(dir, `${projeto}.${recurso.toLowerCase()}.json`);

const marcaValida = (m, projeto, recurso) => m !== null && typeof m === 'object' && !Array.isArray(m)
  && m.projeto === projeto && typeof m.recurso === 'string' && m.recurso.toLowerCase() === recurso.toLowerCase()
  && typeof m.comando === 'string' && m.comando.trim() !== '' && (m.conferir === undefined || (typeof m.conferir === 'string' && m.conferir.trim() !== ''))
  && typeof m.arquivo === 'string' && m.arquivo !== '' && typeof m.raiz === 'string' && m.raiz.startsWith('/') && typeof m.sha256 === 'string' && SHA_RE.test(m.sha256)
  && Number.isInteger(m.pid) && m.pid > 0 && typeof m.inicio === 'string' && m.inicio !== '';

/** O dono da trava: `{ pid inteiro > 0, inicio texto }` (`undefined`, `null`, texto, número e lista não têm `pid`). */
const travaValida = (v) => Number.isInteger(v?.pid) && v.pid > 0 && typeof v.inicio === 'string';

/** Impressão do que está no caminho agora: sha256 dos bytes (arquivo comum) ou a identidade do que não é; `null` = não há nada. */
export function impressao(arq) {
  try {
    const st = lstatSync(arq);
    if (st.isFile() && st.size <= 1 << 20) return `b:${sha256(readFileSync(arq))}`;
    return `n:${st.ino}:${st.mode}:${st.size}`;
  } catch {
    return null;
  }
}

/** `{ estado: 'ausente' }`, `{ estado: 'ilegivel', impressao }` ou `{ estado: 'ok', marca, impressao }`. Marca ilegível conta como suja, nunca como limpa. */
export function lerMarca(dir, projeto, recurso) {
  const v = usarVaga();
  if (v.erro) return { estado: 'ilegivel', impressao: null };
  const arq = arqMarca(dir, projeto, recurso);
  const antes = impressao(arq);
  const l = v.vaga.lerArquivo(arq);
  if (!l.ok) return l.motivo === 'ausente' ? { estado: 'ausente' } : { estado: 'ilegivel', impressao: antes };
  return marcaValida(l.valor, projeto, recurso) ? { estado: 'ok', marca: l.valor, impressao: antes } : { estado: 'ilegivel', impressao: antes };
}

/** `vivo` (outro gate vivo, ou que não deu para ler), `morto` (o `ps` rodou e não o achou, ou há outro início) ou `meu` (este processo). */
export function donoDaMarca(marca, eu) {
  if (marca.pid === eu.pid && marca.inicio === eu.inicio) return 'meu';
  const p = vaga.lerProcesso(marca.pid);
  if (p.estado === 'ilegivel') return 'vivo';
  return p.estado === 'vivo' && p.inicio === marca.inicio ? 'vivo' : 'morto';
}

/** Quem sou eu para a marca: `{ pid, inicio }` ou `null` (sem o início não há como gravar marca). */
export function euMesmo() {
  if (vaga === null) return null;
  const p = vaga.lerProcesso(process.pid);
  return p.estado === 'vivo' ? { pid: process.pid, inicio: p.inicio } : null;
}

const GERACOES_DA_TRAVA = 50; // voltas que a trava dá relendo as gerações antes de devolver "em uso" (quem chama relê a marca)
const quieto = (f) => { try { f(); } catch (e) { if (e?.code !== 'ENOENT') throw e; } };

/**
 * Trava da retirada de uma marca de gate morto, por geração (GM-37 T1, REQ-GAT-1). Quem vai tirar a marca cria ANTES, por `criarExclusivo`, o arquivo
 * `<marca>.trava.<sha da impressão lida>.<n>` com `{ pid, inicio }`; só o dono da trava confere a impressão e apaga, de modo que dois gates nunca decidem sobre a mesma
 * marca ao mesmo tempo. Trava de dono vivo: `{ pid }` (em uso). De dono morto: cria a geração seguinte. O nome não termina em `.json`: não é marca.
 * Nunca renomear a marca e devolvê-la: no intervalo a marca viva de outro gate não está no disco e um 3º processo mede junto (falha 10 de 10 com 3 processos).
 * Devolve `{ pid }` (em uso), `{ ausente: true }` (a marca já não existe: nada a tirar) ou `{ retirar(), soltar() }`; `soltar` sai DEPOIS de `retirar`.
 * Sem `eu` legível a trava grava um início que ninguém confirma: vale como trava de dono morto (volta ao que havia antes, sem a proteção).
 * Trava ilegível não se supõe morta: devolve `{ pid: 0 }` (quem chama recusa e aponta `recurso limpar`). Só o `recurso limpar` passa `ilegivelComoMorta`: ele a trata como a de dono morto e cria a geração seguinte,
 * sem apagar nada pelo nome (apagar depois de ler apagaria a trava viva que outro `limpar` pôs no intervalo); a criação continua exclusiva e a `soltar` limpa todas. `conferir()` diz se a marca ainda é a lida (com a trava já na mão).
 */
export function tomarTrava(arq, impressaoLida, eu = euMesmo(), { ilegivelComoMorta = false } = {}) {
  if (impressao(arq) === null) return { ausente: true };
  const dono = eu ?? { pid: process.pid, inicio: 'desconhecido' };
  const pasta = dirname(arq);
  const pre = `${basename(arq)}.trava.${sha256(String(impressaoLida)).slice(0, 16)}.`;
  const geracoes = () => readdirSync(pasta).filter((f) => f.startsWith(pre) && /^[0-9]+$/.test(f.slice(pre.length))).map((f) => Number(f.slice(pre.length))).sort((x, y) => x - y);
  const caminho = (n) => join(pasta, `${pre}${n}`);
  for (let volta = 0; volta < GERACOES_DA_TRAVA; volta++) {
    const n = geracoes().at(-1) ?? 0;
    if (n > 0) {
      const l = vaga.lerArquivo(caminho(n));
      if (!l.ok && l.motivo === 'ausente') continue; // saiu entre a listagem e a leitura: lista de novo
      // JSON que não tem a forma `{ pid inteiro > 0, inicio texto }` (`{}`, `[]`, `"lixo"`, `{"pid":0}`) também é ilegível: não vale como dono vivo e não prende o `limpar`
      const legivel = travaValida(l.valor); // sem `valor` (a leitura falhou) não é legível
      if (!legivel && !ilegivelComoMorta) return { pid: 0 }; // trava ilegível não se supõe morta: fica como em uso, sem pid
      if (legivel && donoDaMarca(l.valor, dono) === 'vivo') return { pid: l.valor.pid };
    }
    if (vaga.criarExclusivo(caminho(n + 1), dono)) {
      return {
        conferir() { return impressao(arq) === impressaoLida; },
        retirar() {
          const agora = impressao(arq);
          if (agora === null) return true;
          if (agora !== impressaoLida) return false;
          quieto(() => unlinkSync(arq));
          return true;
        },
        soltar() { for (const g of geracoes()) quieto(() => unlinkSync(caminho(g))); },
      };
    }
  }
  return { pid: 0 };
}

/**
 * Tira a marca SÓ se o que está lá ainda é o que foi lido, sob a trava por geração. `true` = tirou ou já não havia; `false` = outro a trocou, fica;
 * `{ pid }` = em uso: outro gate vivo tem a trava (ou ela está ilegível: pid 0) e a marca fica (nunca é `true`: quem chama compara com `=== true`). Erro de disco sobe.
 * As travas só saem depois de a retirada responder (`true` ou `false`); erro de disco as deixa, e elas valem como de dono morto quando o processo sai: apagar todas
 * voltaria a geração a 1 com outro gate medindo.
 */
export function retirarMarca(arq, impressaoLida, eu = euMesmo(), opcoes = {}) {
  const t = tomarTrava(arq, impressaoLida, eu, opcoes);
  if (t.ausente === true) return true;
  if (t.retirar === undefined) return { pid: t.pid };
  const r = t.retirar();
  t.soltar();
  return r;
}

/** O aviso de uma retirada que não devolveu `true` (`false`: outro gate trocou a marca; `{ pid }`: a retirada está com outro gate ou a trava está ilegível), ou `null` se a marca saiu. */
export const avisoDaRetirada = (saiu, recurso) => {
  if (saiu === true) return null;
  return saiu === false ? `a marca do recurso ${um(recurso)} foi trocada por outro gate e fica` : `a marca do recurso ${um(recurso)} fica: a retirada ${emUsoPor(saiu.pid, recurso)}`;
};

/** Quem segura a retirada, para a mensagem: o gate vivo, ou (pid 0) a trava ilegível, com a saída oficial. */
export const emUsoPor = (pid, recurso) => (pid > 0
  ? `está em uso pelo gate de pid ${pid}`
  : `está com a trava da retirada ilegível (arquivo .trava. ao lado da marca, na pasta de estado); ${apontaLimpar(recurso)}`);

/** Cria a marca de forma exclusiva. `true` = é minha; `false` = já existe (alguém chegou antes). */
export function criarMarca(arq, marca) {
  return vaga.criarExclusivo(arq, marca);
}

/** Troca a MINHA marca por outra versão (outro arquivo do mesmo recurso); só se o que está lá ainda é o que gravei. */
export function trocarMarca(arq, impressaoMinha, nova) {
  if (impressao(arq) !== impressaoMinha) return false;
  vaga.substituir(arq, nova);
  return true;
}

/** Os bytes originais do arquivo da marca estão em `raiz`? (O comando nunca roda com bytes diferentes.) */
const bytesOriginais = (raiz, marca) => {
  try {
    return sha256(readFileSync(join(raiz, marca.arquivo))) === marca.sha256;
  } catch {
    return false;
  }
};

/**
 * Onde o comando da marca roda: a raiz do clone da marca se o arquivo lá tem o sha256 original; senão a do gate atual, se lá tiver; senão `null`
 * (arquivo sumido: quem chama aponta `loop.mjs recurso limpar`).
 */
export const raizDoRestauro = (marca, raizAtual) => [marca.raiz, raizAtual].find((r) => bytesOriginais(r, marca)) ?? null;

/**
 * Roda o comando da marca (e a conferência, se declarada) e devolve `{ ok: true }` ou `{ ok: false, motivo, sumido? }`. Texto de motivo sem caminho de clone.
 * `rodar(nome, cmd, cwd, { prazoS })` é o executor do gate (rc, nunca rejeita).
 */
export async function restaurarDaMarca({ marca, raizAtual, rodar, prazoS = PRAZO_RESTAURO_S }) {
  const raiz = raizDoRestauro(marca, raizAtual);
  if (raiz === null) return { ok: false, sumido: true, motivo: `o arquivo original do recurso ${marca.recurso} não está em nenhum clone com os bytes originais; o comando não roda com bytes diferentes` };
  return rodarRestauro({ recurso: marca.recurso, comando: marca.comando, conferir: marca.conferir, cwd: raiz, rodar, prazoS });
}

/** O restauro e a conferência de um recurso: `{ ok }` ou `{ ok: false, motivo }`. */
export async function rodarRestauro({ recurso, comando, conferir, cwd, rodar, prazoS = PRAZO_RESTAURO_S }) {
  const passos = [['restauro', comando], ...(conferir === undefined ? [] : [['conferência', conferir]])];
  for (const [que, cmd] of passos) {
    let r;
    try {
      r = await rodar(`${que} ${recurso}`, cmd, cwd, { prazoS });
    } catch {
      return { ok: false, motivo: `${que} do recurso ${recurso} lançou` };
    }
    if (r.prazo === true) return { ok: false, motivo: `${que} do recurso ${recurso} passou do prazo de ${prazoS} s` };
    if (r.rc !== 0) return { ok: false, motivo: `${que} do recurso ${recurso} saiu com rc ${r.rc}` };
  }
  return { ok: true };
}

/** O erro de gate vivo: `avaliar` o lança, o `integrar` de hoje o grava como `gate_erro`, sem merge, com a task ainda aprovada. Sem caminho de clone. */
export function recursoEmUso(recurso, pid) {
  const e = new Error(`recurso_em_uso: o recurso ${um(recurso)} ${emUsoPor(pid, recurso)}; não foi restaurado nem medido; a task segue aprovada, repita depois`);
  e.codigo = 'recurso_em_uso';
  e.recurso = recurso;
  e.pid = pid;
  return e;
}

export const apontaLimpar = (recurso) => `depois de conferir o recurso à mão: loop.mjs recurso limpar ${um(recurso)}`;

/**
 * Confere a marca do recurso ANTES de medir. Sem marca: `{ ok: true }`. Marca de gate vivo que não é este: lança `recursoEmUso` (não restaura, não tira, não mede).
 * Marca de gate morto, ou deixada por este mesmo processo numa chamada anterior: restaura e, conferido, tira (só se ainda é a que foi lida). Se outro gate trocou a marca durante
 * o restauro, relê e decide de novo (viva: `recursoEmUso`; morta: restaura de novo), até 3 voltas. O comando de restauro roda pela foto, sem trava: a trava é do REQ-PAR-2 (spec:229).
 * Marca ilegível, restauro que falha ou arquivo original sumido: `{ ok: false, motivo }` (REPROVADO, a marca fica, 0 mutações).
 */
export async function prepararRecurso({ recurso, projeto, dir, eu, raizAtual, rodar, prazoS = PRAZO_RESTAURO_S }) {
  let restaurado = false;
  for (let volta = 0; volta < VOLTAS_DA_MARCA; volta++) {
    const l = lerMarca(dir, projeto, recurso);
    if (l.estado === 'ausente') return restaurado ? { ok: true, restaurado: true } : { ok: true };
    if (l.estado === 'ilegivel') return { ok: false, motivo: `a marca do recurso ${recurso} está ilegível e conta como suja; ${apontaLimpar(recurso)}` };
    if (donoDaMarca(l.marca, eu) === 'vivo') throw recursoEmUso(recurso, l.marca.pid);
    const r = await restaurarDaMarca({ marca: l.marca, raizAtual, rodar, prazoS });
    if (!r.ok) return { ok: false, motivo: `${r.motivo}${r.sumido ? `; ${apontaLimpar(recurso)}` : ''}` };
    restaurado = true;
    // `false` = outro gate trocou a marca durante o restauro (tomou o recurso): quem deu alguém como morto relê e decide de novo, nunca segue com a marca viva dele
    const tirou = retirarMarca(arqMarca(dir, projeto, recurso), l.impressao, eu);
    if (tirou === true) return { ok: true, restaurado: true };
    // `{ pid }` = outro gate vivo tem a trava da retirada: ele tira a marca e mede; este não segue
    if (tirou !== false) throw recursoEmUso(recurso, tirou.pid);
  }
  return { ok: false, motivo: `o recurso ${recurso} está disputado: a marca mudou ${VOLTAS_DA_MARCA} vezes seguidas durante o restauro` };
}

/**
 * Grava a marca do recurso ANTES da mutação, de forma exclusiva. Se já havia uma, confere (e restaura, se for de gate morto) e tenta de novo.
 * `{ ok: true, arq, impressao }` ou `{ ok: false, motivo }`; gate vivo no meio do caminho lança `recursoEmUso`.
 */
export async function abrirMarca({ recurso, projeto, dir, eu, raizAtual, rodar, prazoS, dados }) {
  const arq = arqMarca(dir, projeto, recurso);
  const marca = { projeto, recurso, ...dados, pid: eu.pid, inicio: eu.inicio, em: Date.now() };
  for (let i = 0; i < 3; i++) {
    if (criarMarca(arq, marca)) return { ok: true, arq, impressao: impressao(arq) };
    const p = await prepararRecurso({ recurso, projeto, dir, eu, raizAtual, rodar, prazoS });
    if (!p.ok) return p;
  }
  return { ok: false, motivo: `o recurso ${recurso} está disputado: outra marca apareceu 3 vezes seguidas` };
}
