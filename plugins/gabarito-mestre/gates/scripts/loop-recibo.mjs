/**
 * Recibo no CLI (GM-33 T23, REQ-CTX-1). Dois comandos e o que `concluir` e `veredito` fazem com o relatório do papel.
 *
 * `loop.mjs recibo --de <json>`: o implementador e o revisor validam o recibo que gravaram em `.tmp-gabarito/` da própria worktree e devolvem o texto que o comando imprime
 * (forma fechada de `reciboInvalido`, `formas.ts`). Não grava nada: nem diário, nem arquivo. O texto, sem contar o que está em `bloqueia`, vai até 1.200 caracteres; acima disso só passa com
 * BLOCKER ou MAJOR, que nunca são cortados. `loop.mjs recibo --de <json> --mensagem`: a mensagem entre sessões, de até 400 caracteres (a `proxima` é a que encurta; o caminho do relatório
 * e o achado BLOCKER ou MAJOR nunca são cortados); é do orquestrador (a guarda a nega aos papéis).
 *
 * `entregarRelatorio` (chamado por `concluir` e `veredito` do `loop.mjs`, DEPOIS do evento da task): copia `.tmp-gabarito/relatorio-<papel>-r<n>.md` e `recibo-<papel>-r<n>.json` da worktree para
 * `.harness/entregas/<id>/relatorios/<task>-<papel>-r<n>.*` e grava `recibo.gravado`. Ausente ou ilegível é AVISO, nunca recusa: o trabalho pronto não se perde. O revisor que entrega
 * recibo sem `sha` é acusado, e o `sha` que não é o do commit revisado também. Só arquivo comum (link, pasta e arquivo acima de 1 MiB não valem). Nunca lança.
 */
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { RECIBO_TETO, formaInvalida, reciboInvalido } from '../dist/formas.js';

/** Teto da mensagem entre sessões (REQ-CTX-1). */
export const TETO_MENSAGEM = 400;
const TETO_ARQUIVO = 1024 * 1024;
const TMP = '.tmp-gabarito';

const contar = (s) => Array.from(String(s)).length;
const uso = (Falha, msg) => new Falha('uso', msg, {}, 2);

/** O recibo do arquivo: texto de um arquivo comum até `TETO_ARQUIVO` bytes. `{ausente}` se não existe, `{erro}` se não vale, senão `{bytes}`. */
function lerComum(arq) {
  let st;
  try { st = lstatSync(arq); } catch (e) { return e?.code === 'ENOENT' || e?.code === 'ENOTDIR' ? { ausente: true } : { erro: `ilegível (${e?.code ?? 'erro'})` }; }
  if (!st.isFile()) return { erro: 'não é arquivo comum (link, pasta ou outro tipo)' };
  if (st.size > TETO_ARQUIVO) return { erro: `acima de ${TETO_ARQUIVO} bytes` };
  try { return { bytes: readFileSync(arq) }; } catch (e) { return { erro: `ilegível (${e?.code ?? 'erro'})` }; }
}

/** O texto que o papel devolve: 1 campo por linha, o que bloqueia por inteiro (BLOCKER e MAJOR nunca são cortados). */
export function textoDoRecibo(r) {
  const linhas = [`resultado: ${r.resultado}`, `sha: ${r.sha}`];
  if (r.bloqueia.length > 0) {
    linhas.push('bloqueia:');
    for (const a of r.bloqueia) linhas.push(`- ${a.nivel} ${a.texto} (${a.arquivo})`);
  }
  linhas.push(`proxima: ${r.proxima}`, `relatorio: ${r.relatorio}`);
  if (r.faltou.length > 0) linhas.push(`faltou: ${r.faltou.join('; ')}`);
  return linhas.join('\n');
}

/** O texto sem o bloco do que bloqueia: é o que o teto de 1.200 caracteres conta. */
const textoSemBloqueia = (r) => textoDoRecibo({ ...r, bloqueia: [] });

/** Mensagem entre sessões: resultado, sha curto, próxima ação e caminho do relatório em até 400 caracteres; BLOCKER e MAJOR vão por inteiro depois e não contam. */
export function mensagemDoRecibo(r) {
  const fixo = [r.resultado, `sha ${r.sha.slice(0, 12)}`, `relatório ${r.relatorio}`].join(' | ');
  const prefixo = ' | próxima: ';
  const sobra = Math.max(0, TETO_MENSAGEM - contar(fixo) - contar(prefixo));
  const prox = Array.from(r.proxima);
  const proxima = prox.length <= sobra ? r.proxima : `${prox.slice(0, Math.max(0, sobra - 1)).join('')}…`;
  const bloqueia = r.bloqueia.length === 0 ? '' : ` | bloqueia: ${r.bloqueia.map((a) => `${a.nivel} ${a.texto} (${a.arquivo})`).join(' ; ')}`;
  return `${fixo}${prefixo}${proxima}${bloqueia}`;
}

/**
 * Os campos da forma fixa (REQ-CTX-1) tirados do recibo LIDO, não do comando: `resultado`, `sha`, `proxima` e `relatorio` são os do papel e `bloqueia` é a lista de linhas dos achados.
 * O `bloqueia` de antes era o NÚMERO de achados e passa a `bloqueia_total` (nenhum dado some, só troca de nome por colidir com o campo da forma).
 */
function doReciboLido(obj) {
  return {
    resultado: umaLinha(obj.resultado, RESULTADO_MAX),
    sha: typeof obj.sha === 'string' ? obj.sha : null, // `reciboInvalido` já conferiu a forma (40 ou 64 hex): o do recibo lido segue como veio
    bloqueia: obj.bloqueia.map((a) => `${a.nivel} ${a.texto} (${a.arquivo})`), // BLOCKER e MAJOR nunca cortados (REQ-CTX-1): a forma já limita texto (300) e arquivo (200) a 1 linha
    bloqueia_total: obj.bloqueia.length,
    proxima: umaLinha(obj.proxima, PROXIMA_MAX),
    relatorio: umaLinha(obj.relatorio, LINHA_MAX),
  };
}

/** `loop.mjs recibo --de <json> [--mensagem]`. Só lê. */
export async function recibo(deps, pos, flags) {
  const { Falha } = deps;
  if (pos.length !== 0 || typeof flags.de !== 'string' || flags.de === '') throw uso(Falha, 'uso: recibo --de <json> [--mensagem]');
  const lido = lerComum(resolve(deps.cwd, flags.de));
  if (lido.ausente) throw new Falha('recibo_ausente', 'o arquivo do recibo não existe: grave `.tmp-gabarito/recibo-<papel>-r<n>.json` e repita; nada foi gravado');
  if (lido.erro !== undefined) throw new Falha('recibo_ilegivel', `o arquivo do recibo ${lido.erro}; nada foi gravado`);
  let obj;
  try { obj = JSON.parse(lido.bytes.toString('utf8')); } catch { throw new Falha('recibo_ilegivel', 'o arquivo do recibo não é JSON; nada foi gravado'); }
  const invalido = reciboInvalido(obj);
  if (invalido !== null) throw new Falha('recibo_invalido', `${invalido}; nada foi gravado`);
  if (flags.mensagem === true) {
    const mensagem = mensagemDoRecibo(obj);
    return { mensagem, caracteres: contar(mensagem), ...doReciboLido(obj) };
  }
  const texto = textoDoRecibo(obj);
  const medido = contar(textoSemBloqueia(obj));
  if (obj.bloqueia.length === 0 && medido > RECIBO_TETO) {
    throw new Falha('recibo_acima_do_teto', `o texto do recibo tem ${medido} caracteres com os rótulos, máximo ${RECIBO_TETO} sem BLOCKER ou MAJOR em \`bloqueia\`: encurte \`proxima\` ou \`faltou\`; nada foi gravado`);
  }
  return { texto, caracteres: contar(texto), ...doReciboLido(obj) };
}

const primeiraLinha = (s) => String(s).split('\n').find((l) => l.trim() !== '') ?? '';

/**
 * Copia o relatório e o recibo do papel para a entrega e grava `recibo.gravado`. `args`: `{ deps, c, plano, wt, task, papel, rodada, shaEsperado?, resultado, blocker?, major? }`;
 * `deps` traz `gravar`. Devolve `{ aviso: string[], relatorio?: string }`; nunca lança.
 */
export function entregarRelatorio(args) {
  const { deps, c, plano, wt, task, papel, rodada, shaEsperado, resultado } = args;
  const aviso = [];
  try {
    const base = `${papel}-r${rodada}`;
    const origem = (ext) => join(wt, TMP, `${ext === 'md' ? 'relatorio' : 'recibo'}-${base}.${ext}`);
    const nomeNaWt = (ext) => `${TMP}/${ext === 'md' ? 'relatorio' : 'recibo'}-${base}.${ext}`;
    let pasta;
    try { pasta = lstatSync(join(wt, TMP)); } catch { pasta = null; }
    if (pasta === null || !pasta.isDirectory()) {
      aviso.push(`${TMP}/ não existe na worktree de ${task} (ou não é pasta comum): relatório e recibo do ${papel} não foram copiados para a entrega`);
      return { aviso };
    }
    const rel = lerComum(origem('md'));
    const rec = lerComum(origem('json'));
    if (rel.ausente) aviso.push(`relatório ausente: o ${papel} devia gravar ${nomeNaWt('md')} (o detalhe vai para arquivo, o retorno é só o recibo); nada foi copiado dele`);
    else if (rel.erro !== undefined) aviso.push(`relatório ${nomeNaWt('md')} ${rel.erro}; não foi copiado`);
    else if (rel.bytes.toString('utf8').trim() === '') aviso.push(`relatório ${nomeNaWt('md')} vazio; não foi copiado`);
    if (rec.ausente) aviso.push(`recibo ausente: o ${papel} devia gravar ${nomeNaWt('json')} e validar com \`recibo --de\`; nada foi copiado dele`);
    else if (rec.erro !== undefined) aviso.push(`recibo ${nomeNaWt('json')} ${rec.erro}; não foi copiado`);

    let objeto = null;
    if (rec.bytes !== undefined) {
      try { objeto = JSON.parse(rec.bytes.toString('utf8')); } catch { aviso.push(`recibo ${nomeNaWt('json')} não é JSON`); }
      if (objeto !== null) {
        const invalido = reciboInvalido(objeto);
        if (invalido !== null) { aviso.push(`${invalido} (em ${nomeNaWt('json')})`); }
        if (papel === 'revisor' && (typeof objeto?.sha !== 'string' || objeto.sha === '')) aviso.push(`recibo do revisor sem sha em ${nomeNaWt('json')}: o review diz qual commit viu (4 de 7 retornos de revisor não traziam o sha)`);
        else if (typeof shaEsperado === 'string' && typeof objeto?.sha === 'string' && objeto.sha !== shaEsperado) aviso.push(`o sha do recibo (${objeto.sha.slice(0, 12)}) não é o do commit ${papel === 'revisor' ? 'que o revisor recebeu' : 'concluído'} (${shaEsperado.slice(0, 12)})`);
      }
    }

    const reciboValido = objeto !== null && reciboInvalido(objeto) === null;
    const destDir = join(c.dirEntrega, 'relatorios');
    if (rel.bytes === undefined && rec.bytes === undefined) return { aviso };
    mkdirSync(destDir, { recursive: true });
    const st = lstatSync(destDir);
    if (!st.isDirectory()) { aviso.push('relatorios/ da entrega não é pasta comum: nada foi copiado'); return { aviso }; }
    const copiar = (bytes, nome) => {
      const destino = join(destDir, nome);
      const tmp = `${destino}.tmp-${process.pid}`;
      try { writeFileSync(tmp, bytes, { mode: 0o600 }); renameSync(tmp, destino); } catch (e) { try { rmSync(tmp, { force: true }); } catch { /* o aviso diz */ } throw e; }
      return destino;
    };
    const copiados = [];
    const textoValido = rel.bytes !== undefined && rel.bytes.toString('utf8').trim() !== '';
    try {
      if (textoValido) copiados.push(copiar(rel.bytes, `${task}-${base}.md`));
      if (rec.bytes !== undefined) copiados.push(copiar(rec.bytes, `${task}-${base}.json`));
    } catch (e) {
      aviso.push(`cópia para a entrega falhou (${e?.code ?? primeiraLinha(e?.message)}): o que está em ${TMP}/ da worktree segue lá`);
      return { aviso };
    }
    if (!textoValido) return { aviso };

    const arquivo = `relatorios/${task}-${base}.md`;
    const doRecibo = reciboValido ? objeto : null;
    const contagem = (n) => doRecibo === null ? 0 : doRecibo.bloqueia.filter((a) => a.nivel === n).length;
    const sha = typeof objeto?.sha === 'string' && formaInvalida('recibo.gravado', { papel, arquivo, sha: objeto.sha, resultado: 'x', blocker: 0, major: 0 }) === null ? objeto.sha : undefined;
    const dados = {
      task, papel, arquivo, ...(sha !== undefined ? { sha } : {}),
      resultado: doRecibo !== null && formaInvalida('recibo.gravado', { papel, arquivo, resultado: doRecibo.resultado, blocker: 0, major: 0 }) === null ? doRecibo.resultado : resultado,
      blocker: args.blocker ?? contagem('BLOCKER'), major: args.major ?? contagem('MAJOR'),
    };
    try {
      deps.gravar(c, plano, 'recibo.gravado', dados);
    } catch (e) {
      aviso.push(`recibo.gravado não gravado (${e?.erro ?? 'erro'}): os arquivos já estão em ${destDir.slice(c.raiz.length + 1)}; ${primeiraLinha(e?.message)}`);
    }
    return { aviso, relatorio: arquivo };
  } catch (e) {
    aviso.push(`a cópia do relatório para a entrega falhou (${e?.code ?? primeiraLinha(e?.message)}); o que está em ${TMP}/ da worktree segue lá`);
    return { aviso };
  }
}

// ─────────────────────────────────────────────────────────────── GM-33 T37: o recibo na saída dos três CLIs

const CAMPOS_DO_RECIBO = ['resultado', 'sha', 'bloqueia', 'proxima', 'relatorio'];
const SHA_RE = /^[0-9a-f]{40}$/;
const LINHA_MAX = 200;
const PROXIMA_MAX = 300;
const RESULTADO_MAX = 60;

/** A 1ª linha com texto, sem controle, até `max` caracteres (o corte vira `…`). Uma linha só: o dono lê o recibo sem rolar. */
export function umaLinha(texto, max = LINHA_MAX) {
  const linha = String(texto ?? '').split('\n').map((l) => l.replace(/[\u0000-\u001f\u007f]/g, ' ').trim()).find((l) => l !== '') ?? '';
  const cs = Array.from(linha);
  return cs.length <= max ? linha : `${cs.slice(0, max - 1).join('')}…`;
}

/** A linha por falha do gate reprovado: só as `FALHA` do relato, a 1ª linha de cada (o relato inteiro vai ao arquivo). */
export const falhasDoGate = (relato) => (Array.isArray(relato) ? relato : []).filter((l) => typeof l === 'string' && l.startsWith('FALHA ')).map((l) => umaLinha(l, LINHA_MAX));

/**
 * O relato inteiro do gate reprovado em arquivo da entrega (`relatorios/<task>-gate.txt`, o último reprovado de cada task): a saída do `integrar` leva só 1 linha por falha.
 * Devolve `{ relatorio }` (caminho relativo à pasta da entrega) ou `{ aviso }`; nunca lança e nunca troca o motivo da recusa.
 */
export function gravarRelatoDoGate(c, task, relato) {
  try {
    const nome = `${String(task).replace(/[^A-Za-z0-9._-]/g, '_')}-gate.txt`;
    const dir = join(c.dirEntrega, 'relatorios');
    mkdirSync(dir, { recursive: true });
    if (!lstatSync(dir).isDirectory()) return { aviso: 'relatorios/ da entrega não é pasta comum: o relato do gate não foi gravado' };
    const destino = join(dir, nome);
    const tmp = `${destino}.tmp-${process.pid}`;
    try { writeFileSync(tmp, `${(Array.isArray(relato) ? relato : []).join('\n')}\n`, { mode: 0o600 }); renameSync(tmp, destino); } catch (e) { try { rmSync(tmp, { force: true }); } catch { /* o aviso diz */ } throw e; }
    return { relatorio: `relatorios/${nome}` };
  } catch (e) {
    return { aviso: `o relato do gate não foi gravado em arquivo (${e?.code ?? primeiraLinha(e?.message)}): ele segue no campo relato` };
  }
}

/** O próximo passo de um sucesso, numa linha. `proximo` do próprio comando vence; senão a tabela do comando. */
function proximaDoSucesso(cli, argv, saida) {
  if (typeof saida.proximo === 'string' && saida.proximo.trim() !== '') return umaLinha(saida.proximo, PROXIMA_MAX);
  const [cmd, ...resto] = argv;
  const pos = resto.filter((a) => !String(a).startsWith('--'));
  if (cli === 'sombra') return cmd === 'perguntar' ? 'despachar a Sombra (Agent) com o prompt devolvido' : 'loop.mjs proxima';
  if (cli === 'entrega') {
    if (cmd === 'decidir') return saida.decisao?.tipo === 'subir' ? 'executar a entrega (entrega executar)' : `a decisão é ${umaLinha(saida.decisao?.tipo, 40)}: loop.mjs proxima`;
    return 'conferir a entrega no ambiente e rodar loop.mjs proxima';
  }
  const task = pos[0] ?? '<task>';
  if (cmd === 'proxima') {
    const a = saida.acao;
    if (a?.tipo === 'despachar' && Array.isArray(a.itens)) return umaLinha(`despachar ${a.itens.map((i) => `${i?.task} ${i?.papel}`).join(', ')}`, PROXIMA_MAX);
    return umaLinha(`ação ${a?.tipo ?? 'desconhecida'}: faça o que a acao pede`, PROXIMA_MAX);
  }
  if (cmd === 'abrir') return `iniciar ${task} implementador`;
  if (cmd === 'iniciar') return pos[1] === 'revisor' ? `o revisor devolve o recibo; depois veredito ${task} <APROVADO|REPROVADO> <rodada> <blocker> <major>` : `o ${pos[1] ?? 'papel'} commita e devolve o recibo; depois concluir ${task}`;
  if (cmd === 'concluir') return `iniciar ${task} revisor`;
  if (cmd === 'veredito') return pos[1] === 'APROVADO' ? `integrar ${task}` : `loop.mjs proxima: o núcleo diz se vem o aprendizado ou a correção de ${task}`;
  return 'loop.mjs proxima';
}

/**
 * O recibo na saída do CLI (REQ-CTX-1): `{resultado, sha, bloqueia, proxima, relatorio}` junto dos campos de sempre. Nenhum campo atual some nem troca de valor:
 * o que já existe com o mesmo nome (`relatorio` do concluir, `bloqueia` do gate) vale. `cli`: `loop`, `sombra` ou `entrega`; `argv`: os argumentos do comando;
 * `sha`: o commit que o CLI conhece e a saída não traz (a entrega). Nunca lança: a saída sem recibo é melhor que nenhuma.
 */
export function comRecibo(saida, { cli, argv = [], sha } = {}) {
  try {
    const ok = saida.ok === true;
    const doEvento = typeof saida.evento?.sha === 'string' ? saida.evento.sha : undefined;
    const shaAchado = [saida.sha, doEvento, sha].find((s) => typeof s === 'string' && SHA_RE.test(s));
    const recibo = {
      resultado: ok ? 'ok' : umaLinha(`recusado: ${saida.erro ?? 'erro'}`, RESULTADO_MAX),
      sha: shaAchado ?? null,
      bloqueia: ok ? [] : [umaLinha(`${saida.erro ?? 'erro'}: ${umaLinha(saida.mensagem, LINHA_MAX)}`, LINHA_MAX)],
      proxima: ok ? proximaDoSucesso(cli, argv, saida)
        : typeof saida.proximo === 'string' && saida.proximo.trim() !== '' ? umaLinha(saida.proximo, PROXIMA_MAX)
        : umaLinha(`resolva "${saida.erro ?? 'erro'}" como a mensagem diz e repita o comando`, PROXIMA_MAX),
      relatorio: cli === 'sombra' && typeof saida.brief === 'string' ? saida.brief : null,
    };
    const dono = { ...saida };
    for (const k of CAMPOS_DO_RECIBO) if (!Object.hasOwn(dono, k)) dono[k] = recibo[k];
    return dono;
  } catch {
    return saida;
  }
}
