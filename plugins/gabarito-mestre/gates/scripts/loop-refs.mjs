/**
 * `loop.mjs refs preparar` (GM-27 T5, REQ-SEG-2, #83). Sem entrypoint: a ligação ao `loop.mjs` é do despacho dele.
 * As dependências vêm injetadas: `deps = { raizDe, Falha, rodar, env }`; `raizDe()` devolve a raiz do repositório e só é chamada depois de conferida a forma do comando. `rodar(cmd, args, { cwd, env, timeoutMs })` devolve `{ rc, stdout, stderr }` e nunca rejeita.
 * Este módulo não importa `loop.mjs`.
 *
 * Sem `refs/remotes/origin/HEAD` (ou sem a branch padrão), a guarda, a autonomia e a Sombra ficam desligadas em silêncio. O reparo cria SÓ o que falta:
 *   1. lê a branch padrão do remoto (`ls-remote --symref origin HEAD`);
 *   2. busca `refs/remotes/origin/<branch>` se ela não existe (refspec sem `+`: nunca move ref);
 *   3. cria o symref `refs/remotes/origin/HEAD` para ela.
 * Ref que já existe, mesmo apontando para outra branch, não muda: a saída diz a diferença. Remoto ausente, rede fora ou resposta sem branch padrão ⇒ `refs_nao_preparadas`,
 * sem criar nada. URL do remoto e texto de erro do git nunca entram na saída (a URL pode levar credencial).
 */

import { fileURLToPath } from 'node:url';

export const REF_ORIGIN_HEAD = 'refs/remotes/origin/HEAD';
/** O motivo que `lerConfigOrigin` (lib/config.mjs) dá quando falta a ref; o teste `abrir-avisa-sem-origin-head` prende o texto dos dois lados. */
export const MOTIVO_SEM_ORIGIN_HEAD = 'sem refs/remotes/origin/HEAD';

const PRAZO_LEITURA_MS = 20000;
const PRAZO_BUSCA_MS = 60000;
const RAMO_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/;

const uso = (Falha, msg) => new Falha('uso', msg, {}, 2);
const naoPreparou = (Falha, motivo, extra = {}) => new Falha('refs_nao_preparadas', `${motivo}; nenhuma ref foi criada ou alterada`, { criadas: [], ...extra });

/**
 * Nome de branch seguro para virar refspec e symref. O alfabeto (`RAMO_RE`) já recusa o que não é letra, dígito, `.`, `_`, `/` ou `-`, e o começo por `-` ou `/` (o que cobre `@{`, espaço e `--flag`);
 * sobram as formas que o alfabeto aceita e o git não: `..`, `//`, barra ou ponto no fim, e componente que começa por `.` ou termina em `.lock`.
 */
export function ramoValido(ramo) {
  return typeof ramo === 'string' && RAMO_RE.test(ramo) && !ramo.includes('..') && !ramo.includes('//')
    && !ramo.endsWith('/') && !ramo.endsWith('.') && !ramo.split('/').some((p) => p.startsWith('.') || p.endsWith('.lock'));
}

/** `ref: refs/heads/<ramo>\tHEAD` da saída de `ls-remote --symref`; `null` se o remoto não diz (ou diz algo fora da forma). */
export function ramoPadraoDe(saida) {
  for (const linha of String(saida).split('\n')) {
    const m = /^ref: refs\/heads\/(\S+)\tHEAD$/.exec(linha.trim());
    if (m !== null) return ramoValido(m[1]) ? m[1] : null;
  }
  return null;
}

/** Texto do aviso do `abrir` quando falta `refs/remotes/origin/HEAD`: o que fica desligado e o comando exato (`comando` vem do `loop.mjs`, com o caminho do script). */
export function avisoSemOriginHead(comando) {
  return `${REF_ORIGIN_HEAD} ausente: a autonomia, os permitidos e a Sombra ficam desligados em silêncio; rode: ${comando}`;
}

/** O comando que repara, com o caminho do `loop.mjs` (irmão deste módulo) citado para sh, bash e zsh: espaço e aspa simples no caminho não o quebram. */
export function comandoRefsPreparar() {
  const caminho = fileURLToPath(new URL('./loop.mjs', import.meta.url));
  const citado = /^[\w./@:+-]+$/.test(caminho) ? caminho : `'${caminho.replaceAll("'", "'\\''")}'`;
  return `node ${citado} refs preparar`;
}

/** `loop.mjs refs preparar`. */
export async function refs(deps, pos, flags) {
  const { raizDe, Falha, rodar, env } = deps;
  const comando = deps.comando ?? comandoRefsPreparar();
  if (pos[0] !== 'preparar' || pos.length !== 1 || Object.keys(flags).length > 0) throw uso(Falha, 'refs espera só `preparar` (sem argumento nem flag)');
  const raiz = raizDe();
  const git = (args, prazo = PRAZO_LEITURA_MS) => rodar('git', ['-C', raiz, ...args], { cwd: raiz, env: { ...env, GIT_TERMINAL_PROMPT: '0' }, timeoutMs: prazo });
  const lerRef = async (nome) => (await git(['rev-parse', '--verify', '-q', nome])).rc;
  /** Busca só `alvo`: refspec sem `+` e `--refmap=` vazio (sem ele o git também atualiza o que `remote.origin.fetch` mapeia para outro destino). Devolve o alvo; falha ⇒ `refs_nao_preparadas`. */
  const buscar = async (ramo, alvo) => {
    const busca = await git(['fetch', '--no-tags', '--refmap=', 'origin', `refs/heads/${ramo}:${alvo}`], PRAZO_BUSCA_MS);
    if (busca.rc !== 0 || (await lerRef(alvo)) !== 0) throw naoPreparou(Falha, `não consegui buscar a branch ${ramo} do remoto origin`);
    return alvo;
  };
  const falhaDeLeitura = () => naoPreparou(Falha, 'não consegui ler as refs do repositório');

  // o que já existe: o symref (para onde aponta) e se ele resolve
  const simbolica = await git(['symbolic-ref', '-q', REF_ORIGIN_HEAD]);
  if (simbolica.rc !== 0 && simbolica.rc !== 1) throw falhaDeLeitura();
  const aponta = simbolica.rc === 0 ? simbolica.stdout.trim() : null;
  const resolve = await lerRef(REF_ORIGIN_HEAD);
  if (resolve !== 0 && resolve !== 1) throw falhaDeLeitura();
  const resolvido = resolve === 0;
  // symref pendurado: o ponteiro existe, o alvo dele não; o que falta é a branch, não o symref
  const pendurado = aponta !== null && !resolvido;
  const existe = resolvido || aponta !== null;

  const remoto = await git(['remote', 'get-url', 'origin']);
  if (remoto.rc !== 0) {
    if (pendurado) throw naoPreparou(Falha, `${REF_ORIGIN_HEAD} aponta para ${aponta}, que não existe, e o repositório não tem o remoto origin`);
    if (existe) return { criadas: [], ja_existia: true, comparado: false, aponta_para: aponta };
    throw naoPreparou(Falha, 'o repositório não tem o remoto origin');
  }
  const lista = await git(['ls-remote', '--symref', 'origin', 'HEAD']);
  if (lista.rc !== 0) {
    if (pendurado) throw naoPreparou(Falha, `${REF_ORIGIN_HEAD} aponta para ${aponta}, que não existe, e o remoto origin não respondeu`);
    // ref já presente: nada a criar e nada a comparar sem o remoto; ainda assim não some a leitura que faltou
    if (existe) return { criadas: [], ja_existia: true, comparado: false, aponta_para: aponta, aviso: ['o remoto origin não respondeu: a ref existente não foi comparada com a dele'] };
    throw naoPreparou(Falha, 'o remoto origin não respondeu (rede, credencial ou caminho)');
  }
  const ramo = ramoPadraoDe(lista.stdout);
  if (ramo === null) {
    if (pendurado) throw naoPreparou(Falha, `${REF_ORIGIN_HEAD} aponta para ${aponta}, que não existe, e o remoto não informou a branch padrão`);
    if (existe) return { criadas: [], ja_existia: true, comparado: false, aponta_para: aponta, aviso: ['o remoto não informou a branch padrão: a ref existente não foi comparada'] };
    throw naoPreparou(Falha, 'o remoto não informou a branch padrão (HEAD sem symref)');
  }
  const alvo = `refs/remotes/origin/${ramo}`;

  const igual = aponta === alvo;
  const criadas = [];
  if (pendurado && igual) {
    // o symref já é o certo: busca só a branch que falta e não toca nele
    const busca = await buscar(ramo, alvo);
    criadas.push(busca);
    return { criadas, ja_existia: true, comparado: true, branch_padrao: ramo, aponta_para: aponta };
  }
  if (pendurado) {
    // symref para outra branch e que não resolve: nada a buscar e nada a trocar aqui (nunca muda ref existente). Um ok deixaria o `abrir` avisando de novo: recusa e dá a troca à mão (sh, bash e zsh)
    const manual = `git symbolic-ref --delete ${REF_ORIGIN_HEAD} && ${comando}`;
    throw naoPreparou(Falha, `${REF_ORIGIN_HEAD} aponta para ${aponta}, que não existe aqui, e o remoto diz ${alvo}; refs preparar nunca muda ref existente. Para trocar, rode: ${manual}`, { diferenca: { local: aponta, remoto: alvo }, manual });
  }
  if (existe) {
    return {
      criadas: [], ja_existia: true, comparado: true, branch_padrao: ramo, aponta_para: aponta,
      ...(igual ? {} : { diferenca: { local: aponta, remoto: alvo } }),
      ...(igual ? {} : { aviso: [`${REF_ORIGIN_HEAD} já existe e aponta para ${aponta ?? 'um commit'}; o remoto diz ${alvo}. Nada foi alterado: refs preparar nunca muda ref existente`] }),
    };
  }

  if ((await lerRef(alvo)) !== 0) criadas.push(await buscar(ramo, alvo));
  const liga = await git(['symbolic-ref', REF_ORIGIN_HEAD, alvo]);
  if (liga.rc !== 0) {
    throw new Falha('refs_nao_preparadas', `não consegui criar ${REF_ORIGIN_HEAD}${criadas.length > 0 ? `; ${alvo} já foi buscada e ficou` : ''}`, { criadas });
  }
  criadas.push(REF_ORIGIN_HEAD);
  return { criadas, ja_existia: false, comparado: true, branch_padrao: ramo, aponta_para: alvo };
}
