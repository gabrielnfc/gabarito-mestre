/**
 * Texto base do painel (E4, GM-12 T4): `limpar`, `colunas`, `cortar`, `barra`, `cortarLinha`, `blocoTopo`, `fraseHistorico`, `historicoDe` e `paraTexto`.
 * Núcleo puro: sem `node:*`, sem `Intl.Segmenter` (o mod carrega o `dist/`; D-B), sem relógio (hora só por `painel-hora.ts` com `agoraMs` e `fuso` recebidos).
 *
 * Contrato de falha: dado ausente, de tipo errado ou de forma inválida nunca vira texto bonito. `fraseHistorico` devolve `null`
 * (o evento some do histórico), `blocoTopo` omite a parte que não tem dado, `paraTexto` recusa tema desconhecido com `RangeError`.
 * Ponto único de limpeza: `paraTexto` aplica `limpar` a todo segmento, e `colunas` mede o texto já limpo.
 */

import { ordenar } from './loop.ts';
import { origemDe } from './origem.ts';
import { horaLocal } from './painel-hora.ts';
import { colunas, cortar, limpar } from './painel-largura.ts';
import type { CorTema, EstadoPainel, Evento, Linha, Segmento } from './tipos.ts';

/** D-G12 (emenda 16 r.13): o mesmo texto de `NADA_DEPENDE` (depende.ts) — 1 linha quando nada depende do dono. */
const NADA_DEPENDE = 'nada depende de você';

// limpeza e largura moram em `painel-largura.ts` (sem import, para `plano.ts` não fechar ciclo com `loop.ts`)
export { GLIFOS, limpar, colunas, cortar } from './painel-largura.ts';

/** Barra de `largura` células: `cheios = round(clamp(pct, 0, 100) / 100 × largura)`. `pct` não finito vale 0; `largura` ≤ 0 ou não finita ⇒ `''`. */
export function barra(pct: number, largura: number, cheio: '▰' | '█', vazio: '▱' | '░'): string {
  if (typeof largura !== 'number' || !Number.isFinite(largura)) return '';
  const l = Math.floor(largura);
  if (l <= 0) return '';
  const p = typeof pct === 'number' && Number.isFinite(pct) ? Math.min(100, Math.max(0, pct)) : 0;
  const cheios = Math.round((p / 100) * l);
  return cheio.repeat(cheios) + vazio.repeat(l - cheios);
}

const colunasDaLinha = (l: Linha): number => l.reduce((n, s) => n + colunas(s.texto), 0);

/** Token numérico solto (127, 62k, 1.2M, 64%, 9m, 2h, 10/11, 09:00) no fim do texto; ids como `T8`, `E4` e `GM-12` não contam. */
const NUMERO_NO_FIM = /(?<![A-Za-z0-9_-])[0-9][0-9/:.,]*(?:k|M|%|m|h)?$/;
const SEPARADOR_NO_FIM = /[\s·,(\[±#:;/|]+$/;

/**
 * Número nunca é cortado (P1c D-R6, T14b): se a reticência do corte cai logo depois de um token numérico, o token inteiro cede junto com os
 * separadores que o ligavam ao texto (`…hoje, 1…` ⇒ `…hoje…`). O que cede é sempre texto à direita do último que ficou; a linha só encolhe.
 */
function recuarNumero(saida: Linha): Linha {
  const fim = saida[saida.length - 1];
  if (fim === undefined || !fim.texto.endsWith('…')) return saida;
  const s = [...saida];
  let texto = fim.texto.slice(0, -1);
  let mudou = false;
  for (;;) {
    if (mudou) texto = texto.replace(SEPARADOR_NO_FIM, '');
    const m = NUMERO_NO_FIM.exec(texto);
    if (m) {
      texto = texto.slice(0, m.index);
      mudou = true;
      continue;
    }
    if (texto === '' && mudou && s.length > 1) {
      s.pop();
      texto = s[s.length - 1].texto;
      continue;
    }
    break;
  }
  if (!mudou) return saida;
  s[s.length - 1] = { ...s[s.length - 1], texto: `${texto}…` };
  return s;
}

/** Corta a linha em `max` colunas: o último segmento que estoura é cortado (`…`), os seguintes caem; número nunca fica cortado (`recuarNumero`). Linha que cabe volta igual. */
export function cortarLinha(l: Linha, max: number): Linha {
  if (typeof max !== 'number' || !Number.isFinite(max) || Math.floor(max) <= 0) return [];
  const limite = Math.floor(max);
  const saida: Linha = [];
  let usado = 0;
  for (const seg of l) {
    const c = colunas(seg.texto);
    if (usado + c <= limite) {
      saida.push(seg);
      usado += c;
      continue;
    }
    const resta = limite - usado;
    if (resta >= 1) {
      saida.push({ ...seg, texto: cortar(seg.texto, resta) });
    } else if (saida.length > 0) {
      // nada sobrou para o segmento que estoura: a reticência toma o lugar do fim do anterior
      const ult = saida[saida.length - 1];
      saida[saida.length - 1] = { ...ult, texto: cortar(`${ult.texto}…`, Math.max(1, colunas(ult.texto))) };
    }
    return recuarNumero(saida);
  }
  return saida;
}

// ───────────────────────────── densidade por altura (T14b, emenda D-R4) ─────────────────────────────

/** Linha com a classe de corte a que pertence (`tag`); `trocar` (só a 1ª linha da classe) substitui a linha em vez de removê-la. `vivo` = linha de agente vivo (nunca cortada). */
export type LinhaMarcada = { l: Linha; tag: string; trocar?: Linha };

/** `altura` válida: número finito ≥ 1 (arredondado para baixo); qualquer outra coisa vale ausente. */
export const alturaValida = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && Math.floor(v) >= 1 ? Math.floor(v) : undefined);

/**
 * `altura` ausente (ou inválida) ⇒ as linhas, sem mexer em nenhuma. Presente e a última linha `vivo` fora das `altura` primeiras ⇒ cada classe de `ordem`
 * cai inteira (a parte dela que está acima do agente), uma de cada vez, até a última linha `vivo` caber ou a lista de classes acabar. Linha sem classe em `ordem` (e a `vivo`) nunca cai.
 */
export function cortarPorAltura(ls: LinhaMarcada[], altura: unknown, ordem: string[]): Linha[] {
  const alt = alturaValida(altura);
  let cur = ls;
  if (alt !== undefined) {
    const ultimoVivo = (xs: LinhaMarcada[]): number => xs.reduce((i, x, k) => (x.tag === 'vivo' ? k : i), -1);
    for (const classe of ordem) {
      const i = ultimoVivo(cur);
      if (i < 0 || i < alt) break;
      // só cai linha ACIMA do último agente vivo: o que fica abaixo dele não se corta, rola
      cur = cur.flatMap((x, k) => (x.tag !== classe || k > i ? [x] : x.trocar === undefined ? [] : [{ ...x, l: x.trocar, trocar: undefined }]));
    }
  }
  return cur.map((x) => x.l);
}

// ───────────────────────────── topo (depende de você / PAROU) ─────────────────────────────

const ehObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const txt = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const seg = (texto: string, cor?: CorTema): Segmento => (cor === undefined ? { texto } : { texto, cor });

const MOTIVO_MIN = 12;
const SEP_ACOES = ' · ';
const NOTIF_MOTIVO_MAX = 30;

/** `comando` sem as palavras que ele repete do 1º comando (`…:emenda aprovar 3` e `…:emenda rejeitar 3` ⇒ `rejeitar 3`). Nunca esvazia: fica ao menos a última palavra. */
function semPrefixoComum(primeiro: string, comando: string): string {
  const a = primeiro.split(' ');
  const b = comando.split(' ');
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  if (n >= b.length) n = b.length - 1;
  return b.slice(n).join(' ');
}

type AcaoLida = { rotulo: string; comando: string | null };

function acoesDe(v: unknown): AcaoLida[] {
  if (!Array.isArray(v)) return [];
  const out: AcaoLida[] = [];
  for (const a of v) {
    if (!ehObj(a) || !txt(a.rotulo)) continue;
    out.push({ rotulo: limpar(a.rotulo), comando: txt(a.comando) ? limpar(a.comando) : null });
  }
  return out;
}

/** Ação sem comando: o rótulo com o 1º `: ` trocado por dois espaços. */
const instrucao = (rotulo: string): string => rotulo.replace(': ', '  ');

type Peca = { rotulo: string; cmd: string | null; corpo: string };

/** Cada ação em partes: rótulo, comando (a partir da 2ª sem o prefixo que repete o do 1º) e o corpo `rótulo  comando` ou a instrução. */
function pecasDas(acoes: AcaoLida[], comRotulo: boolean): Peca[] {
  const primeiro = acoes[0]?.comando ?? null;
  return acoes.map((a, i) => {
    if (a.comando === null) return { rotulo: a.rotulo, cmd: null, corpo: instrucao(a.rotulo) };
    const cmd = i > 0 && primeiro !== null ? semPrefixoComum(primeiro, a.comando) : a.comando;
    return { rotulo: a.rotulo, cmd, corpo: comRotulo ? `${a.rotulo}  ${cmd}` : cmd };
  });
}

/** Texto de cada ação, na ordem; a partir da 2ª o comando perde o prefixo que repete o do 1º. */
const corposDas = (acoes: AcaoLida[], comRotulo: boolean): string[] => pecasDas(acoes, comRotulo).map((p) => p.corpo);

/** Cada texto em linha própria, indentada em 4 (menos se só assim ele cabe); maior que a largura sozinho ⇒ cortado só no fim. */
function linhasProprias(textos: string[], largura: number): Linha[] {
  return textos.map((t) => {
    const recuo = Math.max(0, Math.min(4, largura - colunas(t)));
    return [seg(' '.repeat(recuo) + cortar(t, largura - recuo))];
  });
}

/** Item `dono`: `  <motivo>  <ações>`; o motivo encolhe até 12 colunas, depois cada ação vai para linha própria. */
function linhasDoItem(motivo: string, acoes: string[], largura: number): Linha[] {
  if (acoes.length === 0) return [[seg(`  ${cortar(motivo, largura - 2)}`)]];
  const juntas = acoes.join(SEP_ACOES);
  const disp = largura - 4 - colunas(juntas);
  if (disp >= Math.min(MOTIVO_MIN, colunas(motivo))) return [[seg(`  ${cortar(motivo, disp)}  ${juntas}`)]];
  return [[seg(`  ${cortar(motivo, largura - 2)}`)], ...linhasProprias(acoes, largura)];
}

function notificacaoDe(n: unknown): string | null {
  if (!ehObj(n)) return null;
  if (txt(n.hora)) return `notificação enviada ${limpar(n.hora)}`;
  if (txt(n.motivo)) return `não enviada: ${cortar(limpar(n.motivo), NOTIF_MOTIVO_MAX)}`;
  return null;
}

// ───────────────────────────── PAUSADO e AGUARDANDO (GM-32 T18: REQ-GRD-3, REQ-ESP-1) ─────────────────────────────

/** `estado.pausa`: quem pausou, o motivo e há quanto tempo; `idade` e `motivo` `null` = a pausa não os diz (arquivo sem eles ou ilegível). */
export type PausaDoPainel = { autor: 'dono' | 'orquestrador'; motivo: string | null; idade: string | null };
/** Um item de `estado.esperas`: a espera declarada que vale agora (`ate` já em hora local). */
export type EsperaDoPainel = { motivo: string; ref: string; ate: string; task?: string };
/** `estado` com os campos da T18; ausentes, o desenho é o de antes. */
export type EstadoComTopo = EstadoPainel & { pausa?: PausaDoPainel; esperas?: EsperaDoPainel[] };

/** Os 4 motivos de `espera.declarada` em palavras (`MOTIVOS_ESPERA`); motivo fora da tabela não se desenha. */
export const MOTIVO_DA_ESPERA: Readonly<Record<string, string>> = Object.freeze({ recurso: 'recurso', dependencia: 'dependência', coordenacao: 'coordenação', suite_longa: 'suíte longa' });
/** Linhas AGUARDANDO no topo; o resto vira uma linha de contagem. */
export const ESPERAS_NO_TOPO = 3;

/** A pausa do estado, como o render a desenha; o que não é objeto ou não diz o autor certo é do dono. Sem `pausa` ⇒ `null` (o desenho de antes). */
export function pausaDoEstado(e: unknown): PausaDoPainel | null {
  const p = ehObj(e) ? e.pausa : undefined;
  if (!ehObj(p)) return null;
  return { autor: p.autor === 'orquestrador' ? 'orquestrador' : 'dono', motivo: txt(p.motivo) ? limpar(p.motivo) : null, idade: txt(p.idade) ? limpar(p.idade) : null };
}

/** As esperas do estado em ordem, só as que dizem motivo (da tabela), `ref` e hora. */
export function esperasDoEstado(e: unknown): EsperaDoPainel[] {
  const xs = ehObj(e) && Array.isArray(e.esperas) ? e.esperas : [];
  const saida: EsperaDoPainel[] = [];
  for (const x of xs) {
    if (!ehObj(x) || !txt(x.motivo) || !Object.hasOwn(MOTIVO_DA_ESPERA, x.motivo) || !txt(x.ref) || !txt(x.ate)) continue;
    saida.push({ motivo: x.motivo, ref: limpar(x.ref), ate: limpar(x.ate), ...(txt(x.task) ? { task: limpar(x.task) } : {}) });
  }
  return saida;
}

/**
 * A linha PAUSADO: `‖ PAUSADO · <quem> · <motivo> · <há quanto tempo>`; quem = `você` (a pausa do dono, a sem autor e a que não se lê) ou `orquestrador`.
 * UMA função para o desenho legado (`blocoTopo`) e para o de 5 blocos (`renderBlocos`): `tx` é a limpeza do dado de cada um.
 */
export function textoPausa(p: PausaDoPainel, tx: (s: string) => string = limpar): string {
  return ['‖ PAUSADO', p.autor === 'orquestrador' ? 'orquestrador' : 'você', ...(p.motivo === null ? [] : [tx(p.motivo)]), ...(p.idade === null ? [] : [tx(p.idade)])].filter((x) => x !== '').join(' · ');
}

/** A linha AGUARDANDO: `◷ AGUARDANDO · <motivo> · <ref>[ (<task>)] · até <hora>`. */
export function textoEspera(x: EsperaDoPainel, tx: (s: string) => string = limpar): string {
  const ref = `${tx(x.ref)}${x.task === undefined ? '' : ` (${tx(x.task)})`}`;
  return `◷ AGUARDANDO · ${MOTIVO_DA_ESPERA[x.motivo]} · ${ref} · até ${x.ate}`;
}

/** As linhas de espera que o topo escreve (até `ESPERAS_NO_TOPO`) e a contagem do que passou disso. */
export function textosDasEsperas(e: unknown, tx: (s: string) => string = limpar): string[] {
  const xs = esperasDoEstado(e);
  const mais = xs.length - ESPERAS_NO_TOPO;
  return [...xs.slice(0, ESPERAS_NO_TOPO).map((x) => textoEspera(x, tx)), ...(mais > 0 ? [`mais ${mais} ${mais === 1 ? 'espera' : 'esperas'}`] : [])];
}

const RECUO = 2;

/**
 * Ação do PAROU em linha própria (a L2 não coube junta). `rótulo  comando` inteiro se cabe; senão o rótulo numa linha e o comando noutra:
 * o comando nunca é cortado quando cabe sozinho (só no fim, se nem sozinho cabe). Instrução sem comando: cortada no fim.
 */
function linhasDaAcaoParar(p: Peca, largura: number): Linha[] {
  if (p.cmd === null || 4 + colunas(p.corpo) <= largura) return linhasProprias([p.corpo], largura);
  return [...linhasProprias([p.rotulo], largura), ...linhasProprias([p.cmd], largura)];
}

function blocoParar(p: NonNullable<EstadoPainel['parar']>, notificacao: unknown, largura: number): Linha[] {
  const cabeca = `■ PAROU ${limpar(typeof p.hora === 'string' ? p.hora : '--:--')}`;
  const texto = limpar(typeof p.texto === 'string' ? p.texto : '');
  const disp = largura - colunas(cabeca) - 2;
  const l1: Linha = [seg(cabeca, 'error'), seg(`  ${disp >= Math.min(MOTIVO_MIN, colunas(texto)) ? cortar(texto, disp) : texto}`)];
  const linhas: Linha[] = [l1];

  // L2 e L3 recuadas em 2 colunas, como no mockup aprovado pelo dono (mockup-painel.html:90-91)
  const pecas = pecasDas(acoesDe(p.acoes), true);
  if (pecas.length > 0) {
    const juntas = pecas.map((x) => x.corpo).join('   ');
    if (RECUO + colunas(juntas) <= largura) linhas.push([seg(`${' '.repeat(RECUO)}${juntas}`)]);
    else for (const x of pecas) linhas.push(...linhasDaAcaoParar(x, largura));
  }

  const emVoo = Array.isArray(p.emVoo) ? p.emVoo.filter(txt).map(limpar) : [];
  const alt = typeof p.alteracoes === 'number' && Number.isFinite(p.alteracoes) ? Math.max(0, Math.floor(p.alteracoes)) : 0;
  const partes = [
    emVoo.length === 0 ? 'nada continua' : emVoo.length === 1 ? `${emVoo[0]} continua` : `${emVoo.join(' ')} continuam`,
    `produção: ${alt} ${alt === 1 ? 'alteração' : 'alterações'} nesta entrega`,
  ];
  const notif = notificacaoDe(notificacao);
  if (notif !== null) partes.push(notif);
  // as partes caem da direita para a esquerda; a 1ª, se sozinha estoura, é cortada no fim
  const recuo = Math.min(RECUO, Math.max(0, largura - 1));
  while (partes.length > 1 && recuo + colunas(partes.join(SEP_ACOES)) > largura) partes.pop();
  linhas.push([seg(`${' '.repeat(recuo)}${cortar(partes.join(SEP_ACOES), largura - recuo)}`, 'inactive')]);
  return linhas;
}

/**
 * Topo do painel, idêntico nos presets: PAUSADO e AGUARDANDO (GM-32 T18, só com `estado.pausa` e `estado.esperas`; sem eles o topo é o de antes), PAROU (se houver),
 * depois `◆ DEPENDE DE VOCÊ  N item(ns)` e os itens `dono`, ou `nada depende de você` (D-G12).
 * Itens `nivel:'parar'` não se repetem (o bloco PAROU já os mostra); sem PAROU, um item `parar` solto é mostrado como os demais (nunca some). Nenhuma linha passa de `largura`.
 */
export function blocoTopo(e: EstadoPainel, largura: number): Linha[] {
  if (typeof largura !== 'number' || !Number.isFinite(largura) || Math.floor(largura) <= 0) return [];
  const w = Math.floor(largura);
  const linhas: Linha[] = [];
  const parar = ehObj(e?.parar) ? (e.parar as NonNullable<EstadoPainel['parar']>) : null;
  const pausa = pausaDoEstado(e);
  if (pausa !== null) linhas.push([seg(textoPausa(pausa), 'warning')]);
  for (const t of textosDasEsperas(e)) linhas.push([seg(t, 'inactive')]);
  if (parar !== null) linhas.push(...blocoParar(parar, e.notificacao, w));

  // D-G12 (r.13): o "nada depende de você" do núcleo é a linha de situação, não item (nunca "1 item")
  const itens = (Array.isArray(e?.depende) ? e.depende : []).filter((i) => ehObj(i) && (parar === null || i.nivel === 'dono') && i.motivo !== NADA_DEPENDE);
  if (itens.length > 0) {
    linhas.push([seg('◆ DEPENDE DE VOCÊ', 'warning'), seg(`  ${itens.length} ${itens.length === 1 ? 'item' : 'itens'}`, 'warning')]);
    for (const i of itens) linhas.push(...linhasDoItem(limpar(typeof i.motivo === 'string' ? i.motivo : ''), corposDas(acoesDe(i.acoes), false), w));
  } else if (parar === null) {
    linhas.push([seg(NADA_DEPENDE, 'inactive')]);
  }
  return linhas.map((l) => cortarLinha(l, w));
}

// ───────────────────────────── histórico ─────────────────────────────

export type FraseHistorico = { glifo: string; texto: string; cor: CorTema };
export type CtxHistorico = {
  /** De `nomesPorPapel`: chave `${task}:trabalho` | `${task}:revisor`. */
  nomes: Map<string, string>;
  lider: string;
  sabio: string;
  /** `'subagent:<id>'` ⇒ nome (agentes vivos casados). */
  porAgente: Map<string, string>;
  fuso: string;
  agoraMs: number;
  /** Texto do motivo do Parar; `task` é a do evento (`null` se ausente ou não for texto): o chamador só a usa se for id do plano. */
  textoParar: (motivo: string, task: string | null) => string | null;
  /** Duração da revisão em segundos, calculada por `historicoDe`; ausente ⇒ sem sufixo. */
  revisaoS?: number | null;
};

const PAPEIS_TASK: readonly string[] = ['implementador', 'revisor', 'correcao'];
const POLITICAS: readonly string[] = ['continua', 'janela', 'sob_demanda'];
const inteiroNaoNeg = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const frase = (glifo: string, cor: CorTema, texto: string): FraseHistorico => ({ glifo, cor, texto: limpar(texto) });

/**
 * Uma frase do histórico por evento da tabela fechada (REQ-PNL-7); qualquer outro tipo, `dados` que não é objeto ou campo com forma errada ⇒ `null`.
 * `texto` sem o glifo. `error` só no `loop.parar`.
 */
export function fraseHistorico(ev: Evento, ctx: CtxHistorico): FraseHistorico | null {
  if (!ehObj(ev) || typeof ev.tipo !== 'string' || !ehObj(ev.dados)) return null;
  const dados: Record<string, unknown> = ev.dados;
  const d = (k: string): unknown => (Object.hasOwn(dados, k) ? dados[k] : undefined);
  const nome = (task: string, par: 'trabalho' | 'revisor', alternativa: string): string => ctx.nomes?.get(`${task}:${par}`) ?? alternativa;
  const task = d('task');

  switch (ev.tipo) {
    case 'review.veredito': {
      const v = d('veredito');
      const major = d('major');
      const blocker = d('blocker');
      if (!txt(task) || (v !== 'APROVADO' && v !== 'REPROVADO')) return null;
      if ((major !== undefined && !inteiroNaoNeg(major)) || (blocker !== undefined && !inteiroNaoNeg(blocker))) return null;
      const quem = nome(task, 'revisor', 'revisor');
      if (v === 'APROVADO') {
        const s = ctx.revisaoS;
        const min = typeof s === 'number' && Number.isFinite(s) ? ` · ${Math.round(s / 60)} min` : ''; // negativo já virou `null` em `historicoDe`
        return frase('✓', 'success', `${quem} aprovou ${task}${min}`);
      }
      if (!inteiroNaoNeg(major) || !inteiroNaoNeg(blocker)) return null;
      const n = major + blocker;
      return frase('✗', 'warning', `${quem} reprovou ${task} · ${n} ${n === 1 ? 'achado' : 'achados'}`);
    }
    case 'task.iniciada': {
      const papel = d('papel');
      if (!txt(task) || typeof papel !== 'string' || !PAPEIS_TASK.includes(papel)) return null;
      return frase('▶', 'success', `despachou ${nome(task, papel === 'revisor' ? 'revisor' : 'trabalho', papel)} em ${task}`);
    }
    case 'task.integrada': {
      if (!txt(task)) return null;
      const m = d('mutacoes');
      let sufixo = '';
      if (ehObj(m) && inteiroNaoNeg(m.total) && inteiroNaoNeg(m.mortas) && m.total > 0 && m.mortas <= m.total) {
        sufixo = ` · ${m.mortas} ${m.mortas === 1 ? 'mutação morta' : 'mutações mortas'}`;
      }
      return frase('✓', 'success', `${task} integrada${sufixo}`);
    }
    case 'decisao.sombra': {
      const resposta = d('resposta');
      if (typeof resposta !== 'string' || resposta.trim() === '' || !Number.isInteger(ev.seq)) return null;
      return frase('◆', 'planMode', `${ctx.sabio} decidiu #${ev.seq} · ${resposta.trim()}`);
    }
    case 'producao.acesso':
    case 'operacao.destrutiva': {
      const acao = d('acao');
      const alvo = d('alvo');
      const verbo = acao === 'leitura' ? 'leu' : acao === 'escrita' ? 'alterou' : acao === 'execucao' ? 'executou em' : null;
      if (verbo === null || typeof alvo !== 'string') return null;
      const amb = d('ambiente');
      const quem = ev.agente === 'orquestrador' ? ctx.lider : typeof ev.agente === 'string' ? (ctx.porAgente?.get(ev.agente) ?? 'agente') : 'agente';
      const destino = alvo.trim() === '' ? '—' : alvo;
      // FIEL-5 b (GM-14): ambiente não conferido não vira "permitido" nem "ambiente desconhecido"; a guarda não muda
      if (amb !== 'prod' && amb !== 'homolog' && amb !== 'teste') return frase('▲', 'warning', `${quem} ${verbo} ${destino} (não consegui conferir se é produção)`);
      const ambiente = amb === 'prod' ? 'PRODUÇÃO' : amb === 'homolog' ? 'HOMOLOG' : 'TESTE';
      const sufixo = ev.tipo === 'producao.acesso' ? 'permitido' : 'destrutiva';
      return frase('▲', 'warning', `${quem} ${verbo} ${ambiente} · ${destino} · ${sufixo}`);
    }
    case 'ci.resultado': {
      const verde = d('verde');
      if (typeof verde !== 'boolean') return null;
      return frase(verde ? '●' : '✗', verde ? 'success' : 'warning', `${verde ? 'CI verde' : 'CI vermelho'}${d('alvo') === 'homolog' ? ' homolog' : ''}`);
    }
    case 'emenda.proposta': {
      const req = d('req');
      if (!txt(req) || !Number.isInteger(ev.seq)) return null;
      return frase('◆', 'warning', `emenda #${ev.seq} proposta em ${req}`);
    }
    case 'spec.emendada':
    case 'emenda.rejeitada': {
      const n = d('proposta_seq');
      const origem = d('origem');
      if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || (origem !== 'dono' && origem !== 'sombra')) return null;
      const aprovada = ev.tipo === 'spec.emendada';
      return frase(aprovada ? '✓' : '✗', aprovada ? 'success' : 'warning', `emenda #${n} ${aprovada ? 'aprovada' : 'rejeitada'} (${origem})`);
    }
    case 'spec.aprovada':
      return frase('✓', 'success', 'spec aprovada');
    case 'loop.parar': {
      const motivo = d('motivo');
      const t = typeof motivo === 'string' ? ctx.textoParar(motivo, typeof task === 'string' ? task : null) : null;
      return frase('■', 'error', t === null || t === undefined ? 'PAROU' : `PAROU · ${t}`);
    }
    case 'loop.pausa': {
      const estado = d('estado');
      if (estado === 'pausado') return frase('■', 'inactive', 'pausado');
      if (estado === 'retomado') return frase('▶', 'success', 'retomado');
      return null; // `{negado}` e qualquer outra forma
    }
    case 'task.reaberta':
      if (!txt(task)) return null;
      // GM-14 T36 (FIEL-15 c): a liberação da Sombra aparece com o nome dela, nunca como do dono
      return d('origem') === 'dono' ? frase('▶', 'success', `dono liberou ${task}`) : d('origem') === 'sombra' ? frase('▶', 'success', `a Sombra liberou a ${task}`) : null;
    case 'sessao.pouso': {
      const pct = d('percent');
      return typeof pct === 'number' && Number.isFinite(pct) ? frase('▼', 'inactive', `pouso da sessão em ${Math.round(pct)}%`) : null;
    }
    case 'sessao.pouso.tentativa': {
      // T53: o tipo cru nunca aparece; só a frase com o número da tentativa
      const n = d('n');
      return n === 2 || n === 3 ? frase('▼', 'warning', `pouso repetido, tentativa ${n} de 3`) : null;
    }
    case 'sessao.retomada':
      return frase('▶', 'inactive', 'sessão retomada');
    case 'entrega.inicio': {
      const politica = d('politica');
      return typeof politica === 'string' && POLITICAS.includes(politica) ? frase('▲', 'warning', `entrega iniciada · ${politica}`) : null;
    }
    case 'entrega.smoke': {
      const ok = d('ok');
      return typeof ok === 'boolean' ? frase(ok ? '✓' : '✗', ok ? 'success' : 'warning', ok ? 'smoke ok' : 'smoke falhou') : null;
    }
    case 'entrega.rollback': {
      const ok = d('ok');
      return typeof ok === 'boolean' ? frase('▲', 'warning', ok ? 'rollback ok' : 'rollback falhou') : null;
    }
    case 'entrega.fim': {
      const ok = d('ok');
      if (typeof ok !== 'boolean') return null;
      const motivo = d('motivo');
      return ok ? frase('✓', 'success', 'entregue') : frase('✗', 'warning', `entrega falhou${txt(motivo) ? ` · ${motivo}` : ''}`);
    }
    case 'entrega.agendada': {
      const quando = d('quando');
      const ms = typeof quando === 'string' ? Date.parse(quando) : NaN;
      if (!Number.isFinite(ms)) return null;
      return frase('◆', 'warning', `entrega agendada ${horaLocal(ms, ctx.agoraMs, ctx.fuso)}`);
    }
    case 'entrega.devolvida': {
      const motivo = d('motivo');
      return txt(motivo) ? frase('◆', 'warning', `deploy devolvido ao dono · ${motivo}`) : null;
    }
    default:
      return null;
  }
}

/** Itens do histórico mostrados antes de "e mais N" (spec REQ-PNL-7). */
export const HIST_MAX = 20;
export type ItemHistorico = EstadoPainel['historico'][number];

/**
 * Histórico do estado: frases não nulas do diário ordenado, mais recente primeiro, até `HIST_MAX`; `ocultos` = as que sobram.
 * Cada item traz `origem` = `origemDe(ev)` (GM-14 T17, REQ-LNG-1: tabela fechada; `null` = tipo fora dela).
 * Diário que `ordenar` recusa (ou que não é lista) ⇒ vazio: o painel não inventa histórico de diário inválido (o PAROU `diario_invalido` já avisa).
 * `revisaoS` de um veredito = `ts` dele − `ts` do último `task.iniciada {papel:'revisor'}` da mesma task antes dele; ausente ou negativo ⇒ sem duração.
 */
export function historicoDe(eventos: Evento[], ctx: Omit<CtxHistorico, 'revisaoS'>): { itens: ItemHistorico[]; ocultos: number } {
  const vazio = { itens: [], ocultos: 0 };
  if (!Array.isArray(eventos)) return vazio;
  const ord = ordenar(eventos);
  if (!ord.ok) return vazio;
  const inicioRevisao = new Map<string, number>();
  const todos: ItemHistorico[] = [];
  for (const ev of ord.eventos) {
    const dados = ehObj(ev.dados) ? ev.dados : null;
    const task = dados !== null && Object.hasOwn(dados, 'task') ? dados.task : undefined;
    const ms = Date.parse(ev.ts);
    let revisaoS: number | null = null;
    if (txt(task)) {
      if (ev.tipo === 'task.iniciada' && dados?.papel === 'revisor') inicioRevisao.set(task, ms);
      if (ev.tipo === 'review.veredito') {
        const ini = inicioRevisao.get(task);
        if (ini !== undefined && ms - ini >= 0) revisaoS = (ms - ini) / 1000;
      }
    }
    const f = fraseHistorico(ev, { ...ctx, revisaoS });
    if (f !== null) todos.push({ glifo: f.glifo, texto: f.texto, hora: horaLocal(ms, ctx.agoraMs, ctx.fuso), cor: f.cor, origem: origemDe(ev) });
  }
  todos.reverse();
  return { itens: todos.slice(0, HIST_MAX), ocultos: Math.max(0, todos.length - HIST_MAX) };
}

// ───────────────────────────── saída em texto ─────────────────────────────

/** SGR de 16 cores por chave de tema. A CLI não conhece o RGB do tema; o 24 bits é do mod. */
export const SGR: Readonly<Record<CorTema, number>> = {
  success: 32, warning: 33, error: 31, inactive: 90, planMode: 36, claude: 91, suggestion: 94, autoAccept: 95, ide: 34, remember: 96,
};

/**
 * Linhas ⇒ texto. `mono`: segmentos limpos e concatenados, espaço à direita removido, `\n` entre linhas. `color`: o mesmo, cada segmento com cor entre SGR e `\x1b[0m`
 * (a cor nunca vaza para a linha seguinte). Invariante: `color` sem os SGR === `mono`. Tema desconhecido lança (não escolhe um por conta própria).
 */
export function paraTexto(linhas: Linha[], tema: 'color' | 'mono'): string {
  if (tema !== 'color' && tema !== 'mono') throw new RangeError(`tema desconhecido: ${String(tema)} (color | mono)`);
  return linhas
    .map((l) => {
      const segs = l.map((s) => ({ texto: limpar(s.texto), cor: s.cor }));
      // espaço à direita sai da linha toda, atravessando segmentos
      while (segs.length > 0) {
        const ult = segs[segs.length - 1];
        ult.texto = ult.texto.replace(/ +$/, '');
        if (ult.texto !== '') break;
        segs.pop();
      }
      return segs
        .map((s) => (tema === 'color' && s.cor !== undefined && Object.hasOwn(SGR, s.cor) && s.texto !== '' ? `\x1b[${SGR[s.cor]}m${s.texto}\x1b[0m` : s.texto))
        .join('');
    })
    .join('\n');
}
