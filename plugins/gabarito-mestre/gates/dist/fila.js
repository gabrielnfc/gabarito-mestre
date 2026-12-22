/**
 * Fila do orquestrador (GM-31 T1 os tipos, T3 a lógica; REQ-FIL-1, REQ-SOM-1). Núcleo puro: sem E/S, sem relógio, nunca lança.
 * Sem `import` de `node:`: o mod carrega `dist/loop.js` (e este módulo por ele). O ciclo `loop.ts` <-> `fila.ts` segue o que já existe com
 * `emenda.ts`: só funções, nada avaliado na carga.
 *
 * Cada item tem id, tipo, responsável efetivo, tasks que segura, etapa e o comando exato da etapa. O estado é só o do diário: a decisão da Sombra
 * se liga ao item pela `fila.consultada {item, pergunta_hash}`; o item sai pelo evento da tabela do REQ-FIL-1 (`fecha`).
 */
import { daAncora, fecharJulgamentos, projetarEmendas, rotuloDaAncora, SESSAO_EMENDAS } from './emenda.js';
import { ehRespostaDeAdiamento, formaInvalida, ITEM_RE } from './formas.js';
import { donaDaTask, estadoDe, freioDaLiberacao, ordenar, sombraDecideOTeto, TIPOS_DE_TASK, vigenciaDaSombra } from './loop.js';
// Namespace: um `dist/loop.js` sem a lista de progresso não pode derrubar a carga do núcleo; o Stop precisa chegar à própria checagem (`stop-loop.test.mjs`).
import * as loop from './loop.js';
import { pendenciasAprendizado } from './pendencias.js';
                                                          

/** Tipo do item: dúvida (técnica ou do dono), emenda proposta, teto de rodadas, operação que falhou, mensagem do dono ainda sem aprendizado ou dona de task em voo que não se lê (GM-32 T39). */
                                                                                                  
/** Quem trata o item agora (o responsável efetivo, não o do tipo): nunca `orquestrador` quando a Sombra falhou 2 vezes. */
                                                                   
/** Em que passo o item está: o `comando` exato dele é o do passo. */
                                                                                          

                        
                                                                                
             
                   
                                 
                                                                 
                  
                
                                                             
                
                                                                                 
                
                                                                                
                      
                     
                                                                                        
                         
                          
                    
                
                    
                  
                      
                                                                                                                               
                  
                                                                                            
                       
  

/**
 * `liberaTeto` e `julgaEmendas`: as flags da config de `origin/HEAD`; `vivos`: agentes vivos agora; `sessao`: a conversa atual (`session_id`) ou `null`;
 * `hashDoTeto`: o hash que a pergunta do teto teria hoje (o insumo), para a decisão antiga não valer depois que ele mudou.
 */
                                                                                                                                                                

/** Falhas da Sombra no mesmo item que passam o item ao dono. */
export const FALHAS_DA_SOMBRA_MAX = 2;

                                   
const ehObj = (v         )           => v !== null && typeof v === 'object' && !Array.isArray(v);
const dd = (e        )      => (ehObj(e?.dados) ? (e.dados       ) : {});
const idDe = (e        )         => `${e.sessao}:${e.seq}`;
const valida = (e        )          => formaInvalida(e.tipo, e.dados) === null;
const texto = (v         )         => (typeof v === 'string' ? v : '');
const opcoesDe = (v         )           => (Array.isArray(v) ? v.filter((x)              => typeof x === 'string') : []);

/** Quando o julgamento não cabe à Sombra: a decisão que sai da regra volta ao dono. */
const quemSeFora = (dec     )                => {
  if (dec.fora_da_regra === true) return 'dono';
  return null;
};

// ── regras compartilhadas com as perguntas (uma só implementação) ─────────────────────────────────────────────────────────────

/** Id que o `dono.resposta` fecha: só a forma por opção, sem adiamento ("agora não") e sem a digitada. `null` = o evento não fecha pergunta. */
export function fechaPorResposta(e        )                {
  const d = dd(e);
  if (e?.tipo !== 'dono.resposta' || typeof d.pergunta !== 'string' || typeof d.rotulo !== 'string' || !Number.isInteger(d.opcao) || ehRespostaDeAdiamento(d)) return null;
  return d.pergunta;
}

/** Ids fechados por resposta do dono (a regra das perguntas do painel). */
export function idsRespondidos(evs          )              {
  const ids = new Set        ();
  for (const e of evs) {
    const id = fechaPorResposta(e);
    if (id !== null) ids.add(id);
  }
  return ids;
}

/** `Emenda <n>` no começo do texto da dúvida ⇒ a proposta `n`; senão `null` (a dúvida não é de emenda). */
export const emendaDaDuvida = (t        )                => {
  const m = /^\s*emenda\s+#?(\d{1,6})\b/i.exec(t);
  return m === null ? null : Number(m[1]);
};

/** Proposta ⇒ posição do último julgamento (`spec.emendada`/`emenda.rejeitada` com `proposta_seq` inteiro) em `evs`. */
export function emendasJulgadas(evs          )                      {
  const m = new Map                ();
  evs.forEach((e, i) => {
    const n = dd(e).proposta_seq;
    if ((e.tipo === 'spec.emendada' || e.tipo === 'emenda.rejeitada') && Number.isInteger(n)) m.set(n          , i);
  });
  return m;
}

// ── a visão do diário ─────────────────────────────────────────────────────────────────────────────────────────────────────────

                                              
              
                
                                                 
                                               
                                                                                     
                                  
                                     
                                                                                                                                      
                                                                
                                                               
                                           
                                            
                                
                                                                                   
                                         
                                           
                                                  
                           
  

                                                                        
                                                                          

/** O comando como o diário o guarda: sem o nome do script (`loop.mjs`) e com `sombra perguntar` para o da Sombra. */
function comandoDe(bruto        )          {
  const c = bruto.trim().replace(/^(?:\S*\/)?(loop|sombra)(?:\.mjs)?\s+/, (_m, quem        ) => (quem === 'sombra' ? 'sombra ' : ''));
  const m = /^(integrar|abrir|sessao abrir|sombra perguntar)(?:\s+(.*))?$/.exec(c);
  return { verbo: m === null ? null : (m[1]         ), arg: m === null || m[2] === undefined ? null : m[2].trim(), texto: c };
}

/** `sombra perguntar <item>`: a falha é daquele item (não abre outro). */
function itemDoComando(c         )                {
  if (c.verbo !== 'sombra perguntar' || c.arg === null) return null;
  const primeiro = c.arg.split(/\s+/)[0];
  return ITEM_RE.test(primeiro) ? primeiro : null;
}

function visaoDe(evs          )        {
  const v        = {
    evs, porId: new Map(), vig: vigenciaDaSombra(evs), decisoes: new Map(), consultas: new Map(), consultasDeHash: new Map(), consultasDaTask: new Map(),
    falhou: new Map(), falhasDeComando: new Map(), recat: new Map(), respondidas: idsRespondidos(evs),
  };
  const soma =       (m             , k   , x   )       => { m.set(k, [...(m.get(k) ?? []), x]); };
  evs.forEach((e, pos) => {
    v.porId.set(idDe(e), { e, pos });
    const d = dd(e);
    if (e.tipo === 'decisao.sombra' && valida(e)) soma(v.decisoes, d.pergunta_hash          , pos);
    else if (e.tipo === 'fila.consultada' && valida(e)) {
      soma(v.consultas, d.item          , { hash: d.pergunta_hash          , pos });
      soma(v.consultasDeHash, d.pergunta_hash          , { item: d.item          , pos });
    }
    else if (e.tipo === 'sombra.consulta' && valida(e) && typeof d.task === 'string') soma(v.consultasDaTask, d.task, { hash: d.pergunta_hash          , pos });
    else if (e.tipo === 'sombra.falhou' && valida(e)) soma(v.falhou, d.pergunta_hash          , pos);
    else if (e.tipo === 'operacao.falhou' && valida(e)) {
      const item = itemDoComando(comandoDe(texto(d.comando)));
      if (item !== null) soma(v.falhasDeComando, item, pos);
    } else if (e.tipo === 'duvida.recategorizada' && valida(e)) v.recat.set(d.duvida          , { pos, id: idDe(e) });
  });
  return v;
}

function ordenado(eventos         )                  {
  if (!Array.isArray(eventos)) return null;
  const ord = ordenar(eventos            );
  return ord.ok ? ord.eventos : null;
}

/** A 1ª posição de `sessao.inicio` da sessão: o começo da conversa; `-1` sem registro. */
function inicioDaSessao(evs          , sessao        )         {
  return evs.findIndex((e) => e.tipo === 'sessao.inicio' && e.sessao === sessao);
}

/**
 * A regra ÚNICA que liga uma decisão da Sombra a um item (dúvida, emenda e teto usam esta): a decisão vale para o item só se respondeu à pergunta DELE.
 * A prova é a `fila.consultada {item, pergunta_hash}` do item (depois de `desde`); o mesmo task, o mesmo REQ ou a `emenda_seq` de outra pergunta não bastam.
 * `vizinhas` são consultas sem essa prova (a pergunta feita pelo caminho antigo, sem item) e só entram se `serve` reconhecer a decisão como resposta do item.
 * Da mais antiga à mais nova.
 */
function ligadasDoItem(
  v       , id        , desde        , vizinhas             = [], serve                                      = () => false,
)                                                       {
  const vistos = new Set        ();
  const saida                                                       = [];
  const candidatas = [...(v.consultas.get(id) ?? []).map((c) => ({ c, propria: true })), ...vizinhas.map((c) => ({ c, propria: false }))];
  for (const { c, propria } of candidatas) {
    if (c.pos <= desde || vistos.has(c.hash)) continue;
    const r = v.vig.get(c.hash);
    if (r === undefined || r.pos <= desde) continue;
    if (!propria && !serve(dd(r.e), c.hash)) continue;
    vistos.add(c.hash);
    saida.push({ hash: c.hash, e: r.e, dec: dd(r.e), pos: r.pos });
  }
  return saida.sort((a, b) => a.pos - b.pos);
}

/**
 * As decisões que RESPONDEM a dúvida: as ligadas a ela sem as da pergunta de categoria. Decisão com `categoria_errada` booleano (true ou false) é
 * resposta à outra pergunta do mesmo item e nunca fecha, nem esconde a decisão anterior, nem conta como progresso. Única para a fila e o progresso.
 */
function respostasDaDuvida(v       , id        , desde        )                                                       {
  return ligadasDoItem(v, id, desde).filter((l) => typeof l.dec.categoria_errada !== 'boolean');
}

/** Falhas da Sombra no item: `sombra.falhou` das perguntas dele e `operacao.falhou` do `sombra perguntar <item>`; só as depois da recategorização. */
function contarFalhas(v       , id        )         {
  const desde = v.recat.get(id)?.pos ?? -1;
  let n = (v.falhasDeComando.get(id) ?? []).filter((p) => p > desde).length;
  // a falha é da última consulta do mesmo hash antes dela: sem consulta antes, ou com a consulta anterior à recategorização, não é deste item
  for (const [hash, falhas] of v.falhou) {
    const consultas = v.consultasDeHash.get(hash) ?? [];
    for (const q of falhas) {
      const dona = consultas.filter((c) => c.pos < q).at(-1);
      if (dona !== undefined && dona.item === id && dona.pos > desde) n++;
    }
  }
  return n;
}

/** Quantas vezes a Sombra falhou neste item (`FALHAS_DA_SOMBRA_MAX` passa o item ao dono). Diário que não ordena ⇒ 0. */
export function falhasDaSombra(eventos          , item        )         {
  try {
    const evs = ordenado(eventos);
    return evs === null ? 0 : contarFalhas(visaoDe(evs), item);
  } catch { return 0; }
}

/** Falhas da Sombra no teto da task: o item é o do último veredito dela (a falha do teto anterior não conta no novo). Sem veredito ⇒ 0. */
export function falhasDoTeto(eventos          , task        )         {
  try {
    const evs = ordenado(eventos);
    if (evs === null) return 0;
    const ultimo = evs.filter((e) => e.tipo === 'review.veredito' && dd(e).task === task).at(-1);
    return ultimo === undefined ? 0 : contarFalhas(visaoDe(evs), idDe(ultimo));
  } catch { return 0; }
}

/**
 * A pergunta feita à Sombra sobre o item ficou sem decisão nem `sombra.falhou` depois dela: a repergunta a conta como falha. `hash` é o da pergunta
 * pendente; sem consulta com esse hash, vale a última consulta do item. A pergunta interrompida por pouso ou `/clear` só vira falha quando
 * quem refaz a pergunta grava o `sombra.falhou`: esta função só diz que cabe gravar.
 */
export function deveGravarFalha(eventos          , item        , hash        )          {
  try {
    const evs = ordenado(eventos);
    if (evs === null) return false;
    const v = visaoDe(evs);
    const lista = v.consultas.get(item) ?? [];
    const c = [...lista].reverse().find((x) => x.hash === hash) ?? lista.at(-1);
    if (c === undefined) return false;
    // a consulta gravada depois da decisão do mesmo hash (a resposta do cache) não é pergunta aberta: a decisão anterior a respondeu
    if ((v.decisoes.get(c.hash) ?? []).some((p) => p < c.pos)) return false;
    const semDecisao = !(v.decisoes.get(c.hash) ?? []).some((p) => p > c.pos);
    const semFalha = !(v.falhou.get(c.hash) ?? []).some((p) => p > c.pos);
    return semDecisao && semFalha;
  } catch { return false; }
}

/** O texto da pergunta à Sombra: o hash dela sai do texto, então cada pergunta sobre a mesma dúvida tem texto próprio. */
export function perguntaDaDuvida(d                                                              , categoria         )         {
  const { id, texto, recategorizada } = d;
  if (categoria) return `${texto} [categoria da dúvida ${id}]`;
  if (recategorizada !== null) return `${texto} [recategorizada em ${recategorizada}]`;
  return texto;
}

/** `<sessao>:<seq>` da recategorização vigente da dúvida (a que a Sombra decidiu), ou `null`. */
export function recategorizadaDe(eventos          , duvida        )                {
  try {
    const evs = ordenado(eventos);
    return evs === null ? null : (visaoDe(evs).recat.get(duvida)?.id ?? null);
  } catch { return null; }
}

// ── o passo da Sombra ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Consulta aberta na mesma conversa: há resposta para registrar; senão a pergunta se refaz. */
function etapaDaConsulta(consultaAberta         , depoisDoInicio         )                            {
  if (consultaAberta && !depoisDoInicio) return 'registrar';
  return 'perguntar';
}

function passoDaConsulta(v       , ctx                , id        , desde        )                                                                           {
  const ultima = (v.consultas.get(id) ?? []).filter((c) => c.pos > desde).at(-1);
  if (ultima === undefined) return { etapa: 'perguntar', aguardando: false };
  const respondida = (v.decisoes.get(ultima.hash) ?? []).some((p) => p > desde);
  const falhou = (v.falhou.get(ultima.hash) ?? []).some((p) => p > ultima.pos);
  const consultaAberta = !respondida && !falhou;
  const depoisDoInicio = ctx.sessao !== null && inicioDaSessao(v.evs, ctx.sessao) > ultima.pos;
  const aguardando = ctx.vivos > 0 && !depoisDoInicio;
  return { etapa: etapaDaConsulta(consultaAberta, depoisDoInicio), aguardando: consultaAberta && aguardando, hash: ultima.hash };
}

const COMANDO_REGISTRAR = (hash        )         => `sombra.mjs registrar ${hash} <resposta.json>`;

/** A etapa de um item da Sombra sem decisão a executar: `registrar` (com o `perguntar` como alternativa) ou `perguntar`. */
function consultaDoItem(v       , ctx                , id        , desde        , perguntar        )                                                                               {
  const p = passoDaConsulta(v, ctx, id, desde);
  if (p.etapa === 'registrar' && p.hash !== undefined) return { etapa: 'registrar', comando: COMANDO_REGISTRAR(p.hash), aguardando: p.aguardando, hash: p.hash, alternativas: [perguntar] };
  return { etapa: 'perguntar', comando: perguntar, aguardando: false };
}

                                              

const cabeca = (e        , tipo            , fecha        )                                                    => ({ id: idDe(e), tipo, desde: e.ts, fecha });

// ── dúvidas ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────

const FECHA_DUVIDA_SOMBRA = 'decisao.sombra da pergunta, sem fora_da_regra, ou dono.resposta';

function itemDeDuvida(v       , ctx                , e        )                  {
  const id = idDe(e);
  if (v.respondidas.has(id)) return null;
  const d = dd(e);
  const ehNota = e.tipo === 'nota';
  const categoria = ehNota ? null : texto(d.categoria);
  const task = ehNota || typeof d.task !== 'string' ? null : d.task;
  const recat = v.recat.get(id);
  const desde = recat?.pos ?? -1;
  const comum = { ...cabeca(e, 'duvida', 'dono.resposta'), tasks: task === null ? [] : [task], texto: texto(d.texto), opcoes: opcoesDe(d.opcoes) };
  // Do dono: outra categoria, ou a nota antiga sem categoria; só a Sombra, ao recategorizar, a traz de volta.
  if (categoria !== 'tecnica' && recat === undefined) {
    return { ...comum, responsavel: 'dono', aguardando: false, etapa: 'responder', comando: null, motivo: categoria ?? 'sem_categoria' };
  }
  const ligadas = respostasDaDuvida(v, id, desde);
  const ultima = ligadas.at(-1);
  if (ultima !== undefined) {
    if (quemSeFora(ultima.dec) === 'dono') {
      return { ...comum, fecha: 'dono.resposta', responsavel: 'dono', aguardando: false, etapa: 'responder', comando: null, motivo: 'fora_da_regra', hash: ultima.hash, resposta: texto(ultima.dec.resposta) };
    }
    return null;
  }
  const sombra = { ...comum, fecha: FECHA_DUVIDA_SOMBRA };
  if (contarFalhas(v, id) >= FALHAS_DA_SOMBRA_MAX) {
    return { ...sombra, responsavel: 'dono', aguardando: false, etapa: 'responder', comando: null, motivo: 'sombra_falhou' };
  }
  return { ...sombra, responsavel: 'sombra', ...consultaDoItem(v, ctx, id, desde, `sombra.mjs perguntar --duvida ${id}`) };
}

function itensDeDuvida(v       , ctx                )           {
  const saida           = [];
  v.evs.forEach((e, pos) => {
    if (e.tipo === 'duvida.aberta') {
      if (!valida(e)) return;
    } else if (e.tipo === 'nota') {
      // nota antiga: do dono, sem task; a de emenda julgada depois dela é obsoleta (prova no diário)
      const d = dd(e);
      if (d.tipo !== 'duvida' || texto(d.texto).trim() === '') return;
      const n = emendaDaDuvida(texto(d.texto));
      if (n !== null && (emendasJulgadas(v.evs).get(n) ?? -1) > pos) return;
    } else return;
    const item = itemDeDuvida(v, ctx, e);
    if (item !== null) saida.push({ pos, item });
  });
  return saida;
}

// ── operações que falharam ────────────────────────────────────────────────────────────────────────────────────────────────────

                                                                                             

/** O evento da mesma task que prova que a operação deu certo, ou que ela deixou de valer; outro evento da task não fecha. */
function provaDaOperacao(g       , e        )          {
  const d = dd(e);
  const daTask = d.task === g.task && g.task !== null;
  switch (g.comando.verbo) {
    case 'integrar':
      return daTask && (e.tipo === 'task.integrada' || e.tipo === 'task.fora' || e.tipo === 'task.reaberta' || e.tipo === 'task.concluida' || (e.tipo === 'review.veredito' && d.veredito === 'REPROVADO'));
    case 'abrir':
      return daTask && (e.tipo === 'task.iniciada' || e.tipo === 'task.fora');
    case 'sessao abrir':
      return e.tipo === 'vaga.aberta' && g.comando.arg !== null && d.apelido === g.comando.arg.split(/\s+/)[0];
    case 'sombra perguntar':
      return daTask && e.tipo === 'sombra.consulta'; // sem task não há prova de que a consulta é da mesma operação
    default:
      return false;
  }
}

function gruposAbertos(v       )          {
  const grupos = new Map               ();
  v.evs.forEach((e, pos) => {
    if (e.tipo === 'operacao.falhou') {
      if (!valida(e)) return;
      const d = dd(e);
      const comando = comandoDe(texto(d.comando));
      if (itemDoComando(comando) !== null) return;
      const task = typeof d.task === 'string' ? d.task : null;
      const chave = `${comando.texto}\u0000${task ?? ''}`;
      const g = grupos.get(chave) ?? { comando, task, falhas: [] };
      g.falhas.push({ e, pos });
      grupos.set(chave, g);
      return;
    }
    if (grupos.size === 0 || !valida(e)) return;
    const d = dd(e);
    const resolvida = e.tipo === 'fila.resolvida' ? texto(d.item) : null;
    const respondida = fechaPorResposta(e);
    for (const [chave, g] of grupos) {
      const id = idDe(g.falhas[0].e);
      if (resolvida === id || respondida === id || provaDaOperacao(g, e)) grupos.delete(chave);
    }
  });
  return [...grupos.values()];
}

/**
 * O comando que o orquestrador pode repetir. `integrar` que falhou só em `fechar` (o merge já entrou e o evento foi gravado) sempre recusa de novo: a alternativa é
 * `fechar <T>`, que termina o que faltou. Só com o verbo `integrar`, com task e com o motivo da última falha começando por `fechar_falhou`; qualquer outro erro repete o comando.
 */
function alternativaDaOperacao(g       , motivo        )         {
  return g.comando.verbo === 'integrar' && g.task !== null && motivo.startsWith('fechar_falhou') ? `fechar ${g.task}` : g.comando.texto;
}

/**
 * A operação `abrir`/`integrar` da task que falhou e segue na fila: o id do item e o motivo da última falha, ou `null`. O CLI a usa quando a repetição dá certo (`abrir`) ou
 * termina o que faltou (`fechar` depois de `fechar_falhou`) para gravar `fila.resolvida`: nenhum desses dois grava evento de task que feche o item.
 */
export function operacaoAberta(eventos          , verbo                      , task        )                                        {
  try {
    const evs = ordenado(eventos);
    if (evs === null) return null;
    const g = gruposAbertos(visaoDe(evs)).find((x) => x.comando.verbo === verbo && x.task === task && x.comando.arg === task);
    if (g === undefined) return null;
    return { id: idDe(g.falhas[0].e), motivo: texto(dd(g.falhas[g.falhas.length - 1].e).motivo) };
  } catch { return null; }
}

function itensDeOperacao(v       )           {
  return gruposAbertos(v).map((g) => {
    const primeira = g.falhas[0];
    const ultima = g.falhas[g.falhas.length - 1];
    const id = idDe(primeira.e);
    const motivo = texto(dd(ultima.e).motivo);
    const comum = {
      ...cabeca(primeira.e, 'operacao', 'fila.resolvida, dono.resposta ou o evento da mesma task que prova a operação'),
      tasks: g.task === null ? [] : [g.task],
      texto: `${g.comando.texto}${g.task === null ? '' : ` (${g.task})`} falhou ${g.falhas.length}x: ${motivo}`,
    };
    if (g.comando.verbo === 'sombra perguntar' && g.falhas.length >= FALHAS_DA_SOMBRA_MAX) {
      return {
        pos: primeira.pos,
        item: {
          ...comum, fecha: 'dono.resposta', responsavel: 'dono'         , aguardando: false, etapa: 'responder'         , comando: null,
          motivo: 'comando_falhou', opcoes: ['tentar de novo', 'seguir sem a Sombra'],
        },
      };
    }
    return {
      pos: primeira.pos,
      item: {
        ...comum, responsavel: 'orquestrador'         , aguardando: false, etapa: 'tratar'         , comando: null,
        alternativas: [alternativaDaOperacao(g, motivo), `loop.mjs fila resolver ${id} --resultado <o que foi feito>`],
      },
    };
  });
}

// ── emendas ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** O comando que pergunta à Sombra sobre a emenda: ancorado no REQ da proposta ou, quando o REQ não está na spec, na task dela. */
function perguntaDeEmenda(seq        , ancora                                    )         {
  const flag = 'req' in ancora ? `--req ${ancora.req}` : `--task ${ancora.task}`;
  return `sombra.mjs perguntar ${flag} --proposta ${seq} --pergunta "Julgar a emenda ${seq}: aprovar ou rejeitar?"`;
}

/**
 * #124: `sombra.mjs perguntar --req` recusa `req_fora_da_spec` quando a emenda é a que cria o REQ. Para a proposta que tem REQ E task e cujo REQ `foraDaSpec` diz que a spec não tem,
 * o comando do item passa a `--task <task> --proposta <seq>`, o caminho que a Sombra aceita (a proposta é da mesma task). Proposta sem task, ou REQ que a spec tem, sai como estava.
 * Só troca o comando de item de emenda; `foraDaSpec` que lança ou devolve outra coisa que `true` deixa o item intacto.
 */
export function reancorarEmendas(itens            , eventos          , foraDaSpec                          )             {
  try {
    const evs = ordenado(eventos);
    if (evs === null || !itens.some((i) => i.tipo === 'emenda')) return itens;
    const abertas = new Map(projetarEmendas(evs).abertas.map((p) => [p.seq, p]));
    return itens.map((i) => {
      const seq = i.tipo === 'emenda' && i.id.startsWith(`${SESSAO_EMENDAS}:`) ? Number(i.id.slice(SESSAO_EMENDAS.length + 1)) : NaN;
      const p = abertas.get(seq);
      if (p === undefined || p.req === undefined || p.task === undefined) return i;
      let fora = false;
      try { fora = foraDaSpec(p.req) === true; } catch { fora = false; }
      if (!fora) return i;
      const de = perguntaDeEmenda(seq, { req: p.req });
      const para = perguntaDeEmenda(seq, { task: p.task });
      return { ...i, ...(i.comando === null ? {} : { comando: i.comando.split(de).join(para) }), ...(i.alternativas === undefined ? {} : { alternativas: i.alternativas.map((a) => a.split(de).join(para)) }) };
    });
  } catch { return itens; }
}

function itensDeEmenda(plano       , v       , ctx                )           {
  const saida           = [];
  for (const p of projetarEmendas(v.evs).abertas) {
    const seq = p.seq;
    const id = `${SESSAO_EMENDAS}:${seq}`;
    const ev = v.porId.get(id);
    const tasks = (plano?.tasks ?? []).filter((t) => (p.req === undefined ? p.task === t.id : Array.isArray(t.reqs) && t.reqs.includes(p.req))).map((t) => t.id);
    const comum = {
      id, tipo: 'emenda'         , tasks, texto: `emenda ${seq}: ${rotuloDaAncora(p)}`, fecha: 'spec.emendada ou emenda.rejeitada', desde: ev?.e.ts ?? p.ts,
    };
    const pos = ev?.pos ?? -1;
    const dono = (motivo        , extra                    = {})         => ({
      pos, item: { ...comum, responsavel: 'dono', aguardando: false, etapa: 'responder', comando: null, motivo, ...extra },
    });
    if (ctx.julgaEmendas !== true) { saida.push(dono('julga_emendas_desligado')); continue; }
    const perguntar = perguntaDeEmenda(seq, p.req !== undefined ? { req: p.req } : { task: p.task           });
    // sem a `fila.consultada` da emenda, só liga a decisão que cita a emenda E a julga: `fora_da_regra` com `emenda_seq` é a resposta de OUTRA pergunta
    const citam             = [];
    for (const [hash, r] of v.vig) if (dd(r.e).emenda_seq === seq) citam.push({ hash, pos: 0 });
    const ultima = ligadasDoItem(v, id, -1, citam, (dec) => quemSeFora(dec) === null && typeof dec.julgamento === 'string').at(-1);
    if (ultima !== undefined) {
      const { dec, hash } = ultima;
      if (quemSeFora(dec) === 'dono') { saida.push(dono('fora_da_regra', { hash, resposta: texto(dec.resposta) })); continue; }
      if (typeof dec.julgamento === 'string') {
        saida.push({ pos, item: { ...comum, responsavel: 'sombra', aguardando: false, etapa: 'executar', comando: `loop.mjs emenda julgar ${seq} ${dec.julgamento}`, hash } });
      } else {
        saida.push({
          pos, item: {
            ...comum, responsavel: 'sombra', aguardando: false, etapa: 'executar', comando: null, hash, resposta: texto(dec.resposta),
            alternativas: [`loop.mjs emenda julgar ${seq} aprovar`, `loop.mjs emenda julgar ${seq} rejeitar`],
          },
        });
      }
      continue;
    }
    if (contarFalhas(v, id) >= FALHAS_DA_SOMBRA_MAX) { saida.push(dono('sombra_falhou')); continue; }
    saida.push({ pos, item: { ...comum, responsavel: 'sombra', ...consultaDoItem(v, ctx, id, -1, perguntar) } });
  }
  return saida;
}

// ── teto de rodadas ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * O teto da task que a Sombra devolveu ao dono: a decisão `fora_da_regra` da pergunta do PRÓPRIO teto (ligada ao último veredito pela `fila.consultada`)
 * que ainda vale. Vale até o próximo `review.veredito` ou `task.reaberta` da task, ou `spec.emendada` de proposta da task (a mesma vigência da recusa), e perde
 * para uma decisão mais nova do mesmo item. `freioDaLiberacao` a lê (o `proxima`, o lote, o painel, o Stop e o mod passam por ele). Sem uma delas ⇒ `null`.
 */
export function foraDaRegraDoTeto(plano       , eventos          , task        )                                            {
  try {
    const evs = ordenado(eventos);
    if (evs === null) return null;
    const v = visaoDe(evs);
    const reqs = (plano?.tasks ?? []).find((t) => t.id === task)?.reqs ?? [];
    let veredito = -1;
    let reabre = -1;
    evs.forEach((e, pos) => {
      if (dd(e).task !== task) return;
      if (e.tipo === 'review.veredito' && valida(e)) { veredito = pos; reabre = Math.max(reabre, pos); } else if (e.tipo === 'task.reaberta') reabre = Math.max(reabre, pos);
    });
    if (veredito < 0) return null;
    const aprovadas = new Map(projetarEmendas(evs).aprovadas.map((p) => [p.seq, p]));
    for (const [seq, f] of fecharJulgamentos(evs)) {
      const p = aprovadas.get(seq);
      if (f.aprova && p !== undefined && daAncora(p, task, reqs)) reabre = Math.max(reabre, evs.indexOf(f.evento));
    }
    const ultima = ligadasDoItem(v, idDe(evs[veredito]), reabre).at(-1);
    if (ultima === undefined || quemSeFora(ultima.dec) !== 'dono') return null;
    return { hash: ultima.hash, resposta: texto(ultima.dec.resposta) };
  } catch { return null; }
}

function itensDeTeto(plano       , v       , ctx                )           {
  const saida           = [];
  for (const t of plano?.tasks ?? []) {
    const daTask = v.evs.filter((e) => TIPOS_DE_TASK.includes(e.tipo) && dd(e).task === t.id);
    const r = estadoDe(daTask);
    if ('invalido' in r || r.estado !== 'no_teto') continue;
    const ultimo = daTask.filter((e) => e.tipo === 'review.veredito').at(-1);
    if (ultimo === undefined) continue;
    const id = idDe(ultimo);
    const pos = v.porId.get(id)?.pos ?? -1;
    const comum = { ...cabeca(ultimo, 'teto', 'a task sair de no_teto (liberação)'), tasks: [t.id], texto: `a task ${t.id} chegou ao limite de rodadas de review` };
    const dono = (motivo        , extra                    = {})         => ({
      pos, item: { ...comum, responsavel: 'dono', aguardando: false, etapa: 'responder', comando: null, motivo, ...extra },
    });
    if (!sombraDecideOTeto(plano, v.evs, t.id, ctx.liberaTeto)) {
      const freio = ctx.liberaTeto === true ? freioDaLiberacao(plano, v.evs, t.id).freio : null;
      const fora = freio?.motivo === 'fora_da_regra' ? foraDaRegraDoTeto(plano, v.evs, t.id) : null;
      saida.push(dono(freio?.motivo ?? 'teto_esgotado', fora !== null ? fora : freio === null ? {} : { resposta: freio.resumo }));
      continue;
    }
    const perguntar = `sombra.mjs perguntar --task ${t.id} --libera-teto`;
    // a decisão do teto é a da pergunta do teto: com o hash que ela teria hoje, a desse hash; sem ele, a ligada ao item pela consulta ou a que traz `libera`
    // (a pergunta feita pelo caminho antigo). O `fora_da_regra` do teto é o freio acima; o de outra pergunta da task não é do teto.
    const hashAtual = ctx.hashDoTeto === undefined ? undefined : ctx.hashDoTeto(t.id);
    const ultima = ligadasDoItem(v, id, pos, v.consultasDaTask.get(t.id) ?? [], (dec, hash) => (hashAtual === undefined ? typeof dec.libera === 'boolean' : hash === hashAtual))
      .filter((l) => quemSeFora(l.dec) === null && (hashAtual === undefined || l.hash === hashAtual)).at(-1);
    if (ultima !== undefined && ultima.dec.libera === true) {
      const hash = ultima.hash;
      saida.push({ pos, item: { ...comum, responsavel: 'sombra', aguardando: false, etapa: 'executar', comando: `loop.mjs liberar ${t.id} --origem sombra --hash ${hash}`, hash } });
      continue;
    }
    saida.push({ pos, item: { ...comum, responsavel: 'sombra', ...consultaDoItem(v, ctx, id, pos, perguntar) } });
  }
  return saida;
}

// ── dona ilegível (GM-32 T39, REQ-DNO-1) ──────────────────────────────────────────────────────────────────────────────────────

/** A forma de um id de sessão (a de `SESSAO_RE` do CLI): só ela vai ao `claude --resume <id>` que o dono copia. */
const SESSAO_DA_DONA_RE = /^[A-Za-z0-9._-]{1,128}$/;

/** A dona de uma task em voo que o diário grava sem processo (`pid: null`) e que não é a sessão de quem pergunta. */
                                                                                                                        

/**
 * A dona ilegível de `task` em `evs` (já ordenados): task em voo (`EM_VOO`), a dona do ÚLTIMO `task.iniciada` ou `task.assumida` com `pid` EXATAMENTE nulo (`pid` ausente é outra coisa: foi gravado)
 * e uma sessão que não é a dela (`sessao` nula, a que não se conhece, vê o item). A idade (`desde`) é a do último evento da conversa dela (`sessao` do evento igual) ou, sem outro, a do evento da dona.
 * A MESMA regra do item da fila e do `liberar`: quem a muda muda os dois.
 */
function donaIlegivelNa(evs          , task        , sessao               )                      {
  const r = estadoDe(evs.filter((e) => TIPOS_DE_TASK.includes(e.tipo) && dd(e).task === task));
  if ('invalido' in r || !loop.EM_VOO.includes(r.estado)) return null;
  const dona = donaDaTask(evs, task);
  if (dona === null || dona.pid !== null) return null;
  if (sessao !== null && dona.sessao === sessao) return null;
  let pos = -1;
  evs.forEach((e, i) => { if ((e.tipo === 'task.iniciada' || e.tipo === 'task.assumida') && dd(e).task === task) pos = i; });
  if (pos < 0) return null;
  const dela = evs.filter((e) => e.sessao === dona.sessao).at(-1);
  return { task, estado: r.estado, sessao: dona.sessao, evento: evs[pos], pos, desde: (dela ?? evs[pos]).ts };
}

/** `donaIlegivelNa` sobre o diário cru: diário que não ordena ou que lança ⇒ `null` (sem item, e o `liberar` recusa). */
export function donaIlegivelDa(eventos          , task        , sessao               )                      {
  try {
    const evs = ordenado(eventos);
    return evs === null ? null : donaIlegivelNa(evs, task, sessao);
  } catch { return null; }
}

function itensDeDonaIlegivel(plano       , v       , ctx                )           {
  const saida           = [];
  for (const t of plano?.tasks ?? []) {
    const d = donaIlegivelNa(v.evs, t.id, ctx.sessao);
    if (d === null) continue;
    const valida = SESSAO_DA_DONA_RE.test(d.sessao);
    saida.push({
      pos: d.pos,
      item: {
        ...cabeca(d.evento, 'dona_ilegivel', 'a task sair de voo: o dono libera, ou a dona volta e retoma ou conclui'),
        desde: d.desde,
        tasks: [t.id],
        texto: `${t.id}: não dá para ler se a sessão que a iniciou ainda existe`,
        responsavel: 'dono',
        aguardando: false,
        etapa: 'responder',
        comando: null,
        ...(valida ? { sessao: d.sessao } : {}),
        opcoes: [
          valida ? `A sessão ainda existe: voltar a ela com \`claude --resume ${d.sessao}\`` : 'A sessão ainda existe: voltar à sessão que a iniciou (`claude --resume`, com o id dela)',
          `A sessão acabou, e você tem certeza: \`/gabarito-mestre:liberar ${t.id}\``,
        ],
        recomendada: 0,
      },
    });
  }
  return saida;
}

// ── mensagem do dono ──────────────────────────────────────────────────────────────────────────────────────────────────────────

function itensDeMensagem(plano       , v       )           {
  return pendenciasAprendizado(plano, v.evs).filter((p) => p.tipo === 'dono').flatMap((p) => {
    const r = v.porId.get(`${p.sessao}:${p.seq}`);
    if (r === undefined) return [];
    return [{
      pos: r.pos,
      item: {
        ...cabeca(r.e, 'mensagem', 'aprendizado ou aprendizado.nada'), tasks: [], texto: 'mensagem do dono ainda sem aprendizado', responsavel: 'orquestrador'         ,
        aguardando: false, etapa: 'tratar'         , comando: null,
      },
    }];
  });
}

// ── a fila ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

const CTX_VAZIO                 = { liberaTeto: false, julgaEmendas: false, vivos: 0, sessao: null };
const PLANO_VAZIO        = { entrega: '', tasks: [] };

/** Os itens abertos, o mais antigo primeiro. Diário que não ordena ⇒ `[]`. */
export function filaDe(plano       , eventos          , ctx                )             {
  try {
    const evs = ordenado(eventos);
    if (evs === null) return [];
    const v = visaoDe(evs);
    const c = { ...CTX_VAZIO, ...(ehObj(ctx) ? ctx : {}) };
    const p = ehObj(plano) && Array.isArray(plano.tasks) ? plano : PLANO_VAZIO;
    const todos = [...itensDeDuvida(v, c), ...itensDeEmenda(p, v, c), ...itensDeTeto(p, v, c), ...itensDeOperacao(v), ...itensDeMensagem(p, v), ...itensDeDonaIlegivel(p, v, c)];
    return todos.sort((a, b) => a.pos - b.pos).map((x) => x.item);
  } catch { return []; }
}

/** Os itens que só o dono resolve e não dependem de config: a dúvida do dono (ou da Sombra depois de 2 falhas ou de `fora_da_regra`) e a operação do dono. */
export function duvidasDoDono(eventos          )             {
  try {
    const evs = ordenado(eventos);
    if (evs === null) return [];
    const v = visaoDe(evs);
    return [...itensDeDuvida(v, CTX_VAZIO), ...itensDeOperacao(v)].sort((a, b) => a.pos - b.pos).map((x) => x.item).filter((i) => i.responsavel === 'dono');
  } catch { return []; }
}

/** Tasks seguradas só pelo diário: `porDuvida` (dúvida aberta com a task) e `porOperacao` (operação que falhou e ainda não fechou). */
export function seguradas(eventos          )                                                       {
  const saida = { porDuvida: new Set        (), porOperacao: new Set        () };
  try {
    const evs = ordenado(eventos);
    if (evs === null) return saida;
    const v = visaoDe(evs);
    for (const { item } of itensDeDuvida(v, CTX_VAZIO)) for (const t of item.tasks) saida.porDuvida.add(t);
    for (const { item } of itensDeOperacao(v)) for (const t of item.tasks) saida.porOperacao.add(t);
  } catch { /* diário que não projeta: ninguém é segurado aqui; quem para é a cláusula (1) */ }
  return saida;
}

// ── a fila no `proxima` ───────────────────────────────────────────────────────────────────────────────────────────────────────

const ESPERAS_QUE_VENCEM = ['pausado', 'pouso_pendente', 'pouso_adiado', 'agentes vivos antes do pouso'];
const PARADAS_QUE_VENCEM = ['diario_invalido', 'teto_tokens', 'ci_vermelho', 'janela_ausente', 'sem_pouso', 'bloqueio_guarda'];

/** O pouso, a integração, o aprendizado, a pausa e as paradas por regra vencem a fila: a fila volta depois. */
const VENCE_A_FILA = (base          )          => {
  const motivo = (base                        ).motivo;
  if (base.tipo === 'pousar' || base.tipo === 'integrar' || base.tipo === 'aprender') return true;
  if (base.tipo === 'esperar') return typeof motivo === 'string' && ESPERAS_QUE_VENCEM.includes(motivo);
  if (base.tipo === 'parar') return typeof motivo === 'string' && PARADAS_QUE_VENCEM.includes(motivo);
  return false;
};

/**
 * Põe a fila na ação do `proxima`, na ordem: (1) o que vence a fila segue; (2) sem item do orquestrador ou da Sombra (fora a mensagem) segue a base;
 * (3) todos aguardando a Sombra: a base, ou `esperar sombra` se ela concluiria, pararia ou esperaria por fila ou emenda; (4) senão `resolver`, com a
 * base em `junto` quando ela é despachar (sem `implementador` se `suspender`), retomar, continuar, assumir ou `parar contexto_base_alto`.
 * O item do dono nunca entra aqui: a suspensão cai sozinha quando o responsável vira o dono.
 */
export function comFila(base          , fila            , suspender         )           {
  if (VENCE_A_FILA(base)) return base;
  const doOrquestrador = (Array.isArray(fila) ? fila : []).filter((i) => i.tipo !== 'mensagem' && (i.responsavel === 'orquestrador' || i.responsavel === 'sombra'));
  if (doOrquestrador.length === 0) return base;
  const itens = doOrquestrador.filter((i) => !i.aguardando);
  const motivo = (base                        ).motivo;
  if (itens.length === 0) {
    const espera = base.tipo === 'concluir' || base.tipo === 'parar' || (base.tipo === 'esperar' && (motivo === 'fila' || motivo === 'emenda'));
    return espera ? { tipo: 'esperar', motivo: 'sombra' } : base;
  }
  let junto                  = null;
  if (base.tipo === 'despachar') {
    const livres = suspender ? base.itens.filter((i) => i.papel !== 'implementador') : base.itens;
    junto = livres.length > 0 ? { ...base, itens: livres } : null;
  } else if (base.tipo === 'retomar' || base.tipo === 'continuar' || base.tipo === 'assumir' || (base.tipo === 'parar' && motivo === 'contexto_base_alto')) junto = base;
  return { tipo: 'resolver', itens, junto };
}

// ── progresso ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Linhas de progresso do diário: `TIPOS_DE_PROGRESSO` (que não muda) mais o que a fila move: `fila.resolvida`, `duvida.recategorizada` e a
 * `decisao.sombra` ou `dono.resposta` que fecha uma `duvida.aberta`. Diário que não ordena ⇒ só a contagem por tipo.
 */
export function linhasDeProgresso(eventos          )         {
  if (!Array.isArray(eventos)) return 0;
  const porTipo = eventos.filter((e) => loop.TIPOS_DE_PROGRESSO.includes(e?.tipo) || ((e?.tipo === 'fila.resolvida' || e?.tipo === 'duvida.recategorizada') && valida(e))).length;
  try {
    const evs = ordenado(eventos);
    if (evs === null) return porTipo;
    const v = visaoDe(evs);
    const fechadores = new Set        ();
    for (const e of evs) {
      if (e.tipo !== 'duvida.aberta' || !valida(e)) continue;
      const id = idDe(e);
      const desde = v.recat.get(id)?.pos ?? -1;
      const ligadas = respostasDaDuvida(v, id, desde).filter((l) => quemSeFora(l.dec) === null);
      const resposta = evs.find((x) => fechaPorResposta(x) === id);
      const fecha = [...ligadas.map((l) => ({ e: l.e, pos: l.pos })), ...(resposta === undefined ? [] : [{ e: resposta, pos: v.porId.get(idDe(resposta))?.pos ?? 0 }])].sort((a, b) => a.pos - b.pos)[0];
      if (fecha !== undefined) fechadores.add(fecha.e);
    }
    return porTipo + fechadores.size;
  } catch { return porTipo; }
}
