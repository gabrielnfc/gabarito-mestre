/**
 * Forma de `dados` por tipo de evento do diário (GM-11 T1, REQ-SOM-2, EME-1, ENT-2). Núcleo puro e total: `formaInvalida` nunca lança,
 * qualquer `dados` (null, array, texto, número, objeto com `__proto__`, getter que lança) vira motivo, nunca exceção.
 *
 * Contrato de falha: `dados` ausente (`undefined`) e `dados` corrompido (qualquer valor que não seja objeto simples) têm motivos distintos;
 * campo obrigatório ausente e campo inválido também. Só vale propriedade própria: o que vem do prototype não conta (D1).
 * `null` = forma ok ou tipo sem regra. Tipos da E1/E2 não ganham regra nova, salvo os campos opcionais de `ci.resultado`,
 * `custo.medicao` e (E4) `task.iniciada.modelo` e `task.integrada.mutacoes`; para eles, `dados` que não é objeto segue aceito (é o que o diário aceita hoje: nenhum evento existente passa a ser recusado). Exceção deliberada (GM-15 T1, F7 a): `task.reaberta` passou a regra estrita.
 */

                                                                 

/** Lista runtime da união `TipoEvento` (GM-14): o teste `tipos-evento-cobre-a-uniao` confere contra o fonte de `tipos.ts`. */
export const TIPOS_EVENTO                        = Object.freeze([
  'producao.acesso', 'operacao.destrutiva', 'guarda.deny', 'guarda.ask', 'sessao.inicio', 'guarda.heartbeat', 'diario.recusa',
  'task.iniciada', 'task.concluida', 'review.veredito', 'task.integrada', 'task.reaberta', 'ci.resultado', 'loop.parar', 'loop.pausa',
  'custo.medicao', 'sessao.pouso', 'sessao.pouso.tentativa', 'sessao.retomada',
  'sombra.consulta', 'decisao.sombra', 'desvio', 'descoberta', 'emenda.proposta', 'spec.emendada', 'emenda.rejeitada',
  'entrega.inicio', 'entrega.smoke', 'entrega.rollback', 'entrega.fim', 'entrega.agendada',
  'spec.aprovada', 'spec.aplicada', 'entrega.devolvida',
  'aprendizado', 'aprendizado.nada', 'dono.mensagem',
  'fato.medido', 'nota', 'dono.resposta',
  'task.fora', 'entrega.encerrada', 'entrega.reaberta', 'guarda.autonomia_usada',
  'task.herdada', 'pr.parcial', 'task.bloqueada',
  'conversa.decidida', 'despacho.negado', 'contexto.base_alta',
  'duvida.aberta', 'duvida.recategorizada', 'fila.consultada', 'fila.resolvida', 'operacao.falhou', 'sombra.falhou', 'subagent.contexto',
  'vaga.registrada', 'vaga.recuperada', 'vaga.assumida', 'vaga.aberta', 'vaga.fechada',
  'task.assumida', 'espera.declarada', 'espera.encerrada', 'pausa.declarada', 'mutacoes.gravadas', 'mutacao.medida', 'recurso.limpo',
  // GM-32 T20: a pergunta ao dono, o recibo gravado, o aviso da sessão e a limpeza confirmada pelo mod (tipos novos da 2.8.1)
  'pergunta.dono', 'recibo.gravado', 'aviso.sessao', 'sessao.limpa',
  // GM-33 T22: a marca do prompt do dono que o hook UserPromptSubmit grava (tipo próprio: dono.mensagem abre a pendência de aprendizado)
  'dono.prompt',
  // GM-28 T1 (REQ-FLX-2, REQ-REG-7): as categorias do achado e o veredito do review da entrega (tipos novos da 2.9.0; o `review.veredito` não ganha campo)
  'review.categorias', 'veredito.entrega',
]                                         );

/** GM-28 T1 (REQ-FLX-2): as categorias de um achado de review, lista fechada (revista se `outro` passar de 30 % em 30 vereditos). Fonte única: a forma, o CLI e as métricas leem esta. */
export const CATEGORIAS_DE_ACHADO                    = Object.freeze([
  'teste_ausente', 'teste_passa_por_acidente', 'regra_de_acesso', 'regra_de_negocio', 'contrato', 'concorrencia', 'escopo', 'documento', 'outro',
]);
/** GM-28 T1: quantas categorias um veredito leva (1 a 5). */
export const CATEGORIAS_POR_VEREDITO_MAX = 5;

/** Lista runtime da união `MotivoParar` (GM-14), conferida do mesmo jeito. */
export const MOTIVOS_PARAR                         = Object.freeze([
  'teto_rodadas', 'ci_vermelho', 'teto_tokens', 'sem_pouso', 'sem_progresso', 'diario_invalido', 'nao_conseguiu', 'smoke', 'rollback', 'janela_ausente', 'bloqueio_guarda',
]                                          );

/**
 * `IdPergunta` (GM-14): `<sessao>:<seq>` (sessão `[A-Za-z0-9-]{1,128}`, seq ≥ 1) ou `herdar:<id>`, com o id ESTÁVEL do candidato herdado em hex
 * minúsculo 8..64 (DP-6: derivado de origem + sha256 do trecho; índice de lista não serve). A sessão `herdar` não entra na 1ª forma.
 */
export const ID_PERGUNTA_RE         = /^(?:(?!herdar:)[A-Za-z0-9-]{1,128}:[1-9]\d{0,14}|herdar:[0-9a-f]{8,64})$/;

/** `REQ-<ÁREA>-<n>`, padrão inteiro (âncoras): `REQ-A-1x` e minúscula não casam. */
export const REQ_RE         = /^REQ-[A-Z0-9]+-\d+$/;

const HASH_RE = /^[0-9a-f]{64}$/;
const TS_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
const CAUSAS                    = ['regra_negocio', 'tecnica'];
const ORIGENS                    = ['dono', 'sombra'];
const ORIGENS_REABERTA                    = ['dono', 'retomada', 'sombra'];
const POLITICAS                    = ['continua', 'janela', 'sob_demanda'];
const MOTIVOS_FIM                    = ['deploy', 'smoke', 'rollback'];
const RESPOSTA_MAX = 1000;
const MOTIVO_DEVOLVIDA_MAX = 200;
const MODELOS_TASK                    = ['haiku', 'sonnet', 'opus', 'fable'];
/** Papéis de task do loop (fonte única: `loop.ts` reexporta; aqui porque `loop.ts` já importa `formas.ts` via `emenda.ts`). */
export const PAPEIS                   = ['implementador', 'revisor', 'correcao'];
/** GM-14 T31 (FIEL-8 b): motivos da reentrega (`concluir --motivo`); fonte única para a forma, o núcleo e a borda. */
export const MOTIVOS_REENTREGA                    = Object.freeze(['gate', 'sombra', 'dono']);
const SESSAO_RE = /^[A-Za-z0-9._-]{1,128}$/;
/** Mesmo padrão de `ENTREGA_RE` em `scripts/loop.mjs`: chave de mapa, nunca caminho. */
const ENTREGA_RE = /^[A-Z]+-\d+$/;
const REGRA_MAX = 300;
const DESTINOS_FIXOS                    = ['instantaneo', 'spec'];
const EVENTO_FONTE_RE = /^evento:([A-Za-z0-9._-]{1,128}):([1-9]\d*)$/;
const NOTA_MAX = 160;
const OPCAO_MAX = 60;
const TIPOS_NOTA                    = ['ideia', 'desvio', 'assunto', 'duvida', 'pendencia'];
const FONTES_FATO                    = ['git', 'gh', 'arquivo', 'mod'];
const ESTADOS_PR                    = ['aberto', 'mergeado', 'fechado'];
/** GM-15: como o PR foi ligado à entrega (head da branch ou título do PR): o `via` do `fato.medido pr`. */
export const VIAS_PR                    = ['head', 'titulo'];
/** GM-18 (DS1): o `via` de `entrega.encerrada` acrescenta `dono` (comando humano); `fato.medido pr` segue só com `VIAS_PR`. */
export const VIAS_ENCERRAMENTO                    = [...VIAS_PR, 'dono'];
/** GM-31 T1 (REQ-FIL-1, D4): as categorias de uma dúvida; `tecnica` vai à Sombra, o resto ao dono; as 3 últimas só o sistema as grava (teto esgotado, comando que falhou 2 vezes, dona sem processo legível: GM-33 T22, D4). */
export const CATEGORIAS                    = Object.freeze(['tecnica', 'regra_negocio', 'custo', 'credencial', 'producao', 'apagar_dado', 'fora_da_regra', 'teto_esgotado', 'comando_falhou', 'dona_ilegivel']);
/** GM-31 T1: id de item da fila, `<sessao>:<seq>` (a dúvida é a do evento; a emenda é `emendas:<seq>`). */
export const ITEM_RE         = /^[A-Za-z0-9._-]{1,128}:[1-9]\d{0,14}$/;
/** GM-31 T1 (REQ-SES-1): apelido da vaga, vira nome de arquivo na pasta de estado: nunca caminho. */
export const APELIDO_RE         = /^[a-z0-9][a-z0-9-]{0,31}$/;
/** GM-31 T1: o `subagent_type` da Sombra, com ou sem prefixo de plugin (a mesma regex da guarda, `guarda.ts`, e do mod, `mod/gabarito.mjs`; as duas cópias passam a importar esta). */
export const SOMBRA_TIPO_RE         = /(^|:)gabarito-sombra$/i;
/** GM-31 T1: o julgamento de uma emenda que a Sombra registra no `decisao.sombra`; o comando sai deste campo, nunca do texto da resposta. */
export const JULGAMENTOS                    = Object.freeze(['aprovar', 'rejeitar']);
/** GM-27 T4 (REQ-ESP-1): os motivos de uma espera declarada; fonte única para a forma, o núcleo e o CLI. */
export const MOTIVOS_ESPERA                    = Object.freeze(['recurso', 'dependencia', 'coordenacao', 'suite_longa']);
/** GM-27 T4 (REQ-DNO-1, decisão 2 da Sombra): `dono.config` é o hash da pasta de config da conta (12 primeiros dígitos do sha256 do caminho real), nunca o caminho. */
export const CONFIG_DONO_RE         = /^[0-9a-f]{12}$/;
const PROVAS_ASSUNCAO                    = ['processo_morto', 'sem_dono'];
const ESTADOS_PAUSA                    = ['pausado', 'retomado'];
const RESULTADOS_MUTACAO                    = ['morta', 'viva', 'basal_vermelho', 'nao_provada'];
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const MOTIVO_FORA_MAX = 160;
const CONFIRMACAO_FONTE_RE = /^(.+):([1-9]\d{0,8})$/;

                                   
const ehObjeto = (v         )           => v !== null && typeof v === 'object' && !Array.isArray(v);
/** Só propriedade própria; `undefined` explícito vale como ausente. */
const campo = (o     , k        )          => (Object.hasOwn(o, k) ? o[k] : undefined);
const texto = (v         )              => typeof v === 'string' && v.trim() !== '';
const inteiroPositivo = (v         )              => typeof v === 'number' && Number.isInteger(v) && v >= 1;

/** Cada regra devolve o motivo (citando o campo) ou `null`. */
                                       

const obrigatorio = (nome        )         => `campo \`${nome}\` ausente`;

/** Texto não vazio (obrigatório). */
function exigirTexto(o     , nome        )                {
  const v = campo(o, nome);
  if (v === undefined) return obrigatorio(nome);
  return texto(v) ? null : `campo \`${nome}\` inválido: esperado texto não vazio`;
}

/** Texto não vazio (opcional). */
function opcionalTexto(o     , nome        )                {
  const v = campo(o, nome);
  if (v === undefined) return null;
  return texto(v) ? null : `campo \`${nome}\` inválido: esperado texto não vazio`;
}

function exigirReq(o     , nome = 'req')                {
  const v = campo(o, nome);
  if (v === undefined) return obrigatorio(nome);
  return typeof v === 'string' && REQ_RE.test(v) ? null : `campo \`${nome}\` inválido: ${JSON.stringify(v)} não casa REQ-<ÁREA>-<n>`;
}

function exigirEnum(o     , nome        , valores                   )                {
  const v = campo(o, nome);
  if (v === undefined) return obrigatorio(nome);
  return typeof v === 'string' && valores.includes(v) ? null : `campo \`${nome}\` inválido: esperado um de ${valores.join(' | ')}`;
}

function exigirBooleano(o     , nome        )                {
  const v = campo(o, nome);
  if (v === undefined) return obrigatorio(nome);
  return typeof v === 'boolean' ? null : `campo \`${nome}\` inválido: esperado booleano`;
}

function exigirHash(o     )                {
  const v = campo(o, 'pergunta_hash');
  if (v === undefined) return obrigatorio('pergunta_hash');
  return typeof v === 'string' && HASH_RE.test(v) ? null : 'campo `pergunta_hash` inválido: esperado sha256 em hex minúsculo (64)';
}

function exigirReqOuTask(o     )                {
  const req = campo(o, 'req');
  const task = campo(o, 'task');
  if (req !== undefined && task !== undefined) return 'campos `req` e `task` juntos: exatamente um dos dois';
  if (req === undefined && task === undefined) return 'campo `req` ou `task` ausente: exatamente um dos dois';
  return req !== undefined ? exigirReq(o) : exigirTexto(o, 'task');
}

function listaDeTextos(o     , nome        , { vazia }                    )                {
  const v = campo(o, nome);
  if (v === undefined) return obrigatorio(nome);
  if (!Array.isArray(v)) return `campo \`${nome}\` inválido: esperado lista de textos`;
  if (!vazia && v.length === 0) return `campo \`${nome}\` inválido: lista vazia`;
  return v.every(texto) ? null : `campo \`${nome}\` inválido: todo item deve ser texto não vazio`;
}

const inteiroPos = (o     , nome        )                => {
  const v = campo(o, nome);
  if (v === undefined) return obrigatorio(nome);
  return inteiroPositivo(v) ? null : `campo \`${nome}\` inválido: esperado inteiro ≥ 1`;
};

function exigirSha256(o     )                {
  const v = campo(o, 'sha256');
  if (v === undefined) return obrigatorio('sha256');
  return typeof v === 'string' && HASH_RE.test(v) ? null : 'campo `sha256` inválido: esperado sha256 em hex minúsculo (64)';
}

/** `spec.aplicada` (T54, emenda 54): forma fechada `{seq, spec, sha256_antes, sha256_depois}`; os dois sha são 64 hex minúsculos. */
function exigirSha64(o     , nome        )                {
  const v = campo(o, nome);
  if (v === undefined) return obrigatorio(nome);
  return typeof v === 'string' && HASH_RE.test(v) ? null : `campo \`${nome}\` inválido: esperado sha256 em hex minúsculo (64)`;
}

/** GM-20 D-G47: sha de commit git (`mergeCommit.oid`), opcional: 40 a 64 hex minúsculos. */
const SHA_GIT_RE = /^[0-9a-f]{40,64}$/;
function shaGitOpcional(o     , nome        )                {
  const v = campo(o, nome);
  return v === undefined || (typeof v === 'string' && SHA_GIT_RE.test(v)) ? null : `campo \`${nome}\` inválido: esperado sha de commit em hex minúsculo (40 a 64)`;
}

/** GM-15 T36 (emenda 25 m.4): `reverte`, quando presente, é o literal `true` (o desfazer do texto de emenda revertida pelo dono). */
function exigirReverte(o     )                {
  const v = campo(o, 'reverte');
  return v === undefined || v === true ? null : 'campo `reverte` inválido: esperado true';
}

const specAplicada        = (o) => primeiro(
  chaveExtra(o, ['seq', 'spec', 'sha256_antes', 'sha256_depois', 'reverte'], '`spec.aplicada` carrega só {seq, spec, sha256_antes, sha256_depois, reverte?}'),
  inteiroPos(o, 'seq'), exigirTexto(o, 'spec'), exigirSha64(o, 'sha256_antes'), exigirSha64(o, 'sha256_depois'), exigirReverte(o),
);

function motivoDevolvida(o     )                {
  const v = campo(o, 'motivo');
  if (v === undefined) return obrigatorio('motivo');
  if (typeof v !== 'string' || v.trim() === '') return 'campo `motivo` inválido: esperado texto não vazio';
  const n = [...v].length;
  return n > MOTIVO_DEVOLVIDA_MAX ? `campo \`motivo\` inválido: ${n} caracteres, máximo ${MOTIVO_DEVOLVIDA_MAX}` : null;
}

/** Ordem de checagem estável: o 1º defeito é o motivo. */
const primeiro = (...rs                   )                => rs.find((r) => r !== null) ?? null;

const decisaoSombra        = (o) => {
  const resposta = campo(o, 'resposta');
  let respostaErro               ;
  if (resposta === undefined) respostaErro = obrigatorio('resposta');
  else if (typeof resposta !== 'string') respostaErro = 'campo `resposta` inválido: esperado texto';
  else {
    const n = [...resposta].length;
    respostaErro = resposta.trim() === '' ? 'campo `resposta` inválido: vazia' : n > RESPOSTA_MAX ? `campo \`resposta\` inválido: ${n} caracteres, máximo ${RESPOSTA_MAX}` : null;
  }
  const subst = campo(o, 'substitui');
  let substErro                = null;
  if (subst !== undefined) {
    substErro = ehObjeto(subst) && texto(campo(subst, 'sessao')) && inteiroPositivo(campo(subst, 'seq'))
      ? null
      : 'campo `substitui` inválido: esperado {sessao: texto, seq: inteiro ≥ 1}';
  }
  const fora = campo(o, 'fora_da_regra');
  const foraErro = fora === undefined || fora === true ? null : 'campo `fora_da_regra` inválido: só `true` ou ausente';
  const emenda = campo(o, 'emenda_seq');
  const emendaErro = emenda === undefined ? null : inteiroPositivo(emenda) ? null : 'campo `emenda_seq` inválido: esperado inteiro ≥ 1';
  const fontes = campo(o, 'fontes');
  const medicao = campo(o, 'medicao');
  const fontesErro = fontes === undefined ? null : listaDeTextos(o, 'fontes', { vazia: false });
  const medicaoErro = medicao === undefined ? null : texto(medicao) ? null : 'campo `medicao` inválido: esperado texto não vazio';
  // GM-14 T36 (FIEL-15, furo 3): `libera` opcional; só `true` explícito libera o teto (ausente ou `false` nunca).
  const libera = campo(o, 'libera');
  const liberaErro = libera === undefined || typeof libera === 'boolean' ? null : 'campo `libera` inválido: esperado booleano';
  // GM-31 T1 (REQ-FIL-1): `julgamento` (a decisão da emenda, nunca deduzida do texto) e `categoria_errada` (a dúvida não é do dono), ambos opcionais; a 2.7.1 lê o evento e os ignora
  const julgamento = campo(o, 'julgamento');
  let julgamentoErro                = null;
  if (julgamento !== undefined && !JULGAMENTOS.includes(julgamento          )) julgamentoErro = `campo \`julgamento\` inválido: esperado um de ${JULGAMENTOS.join(' | ')}`;
  const categoriaErrada = campo(o, 'categoria_errada');
  const categoriaErradaErro = categoriaErrada === undefined || typeof categoriaErrada === 'boolean' ? null : 'campo `categoria_errada` inválido: esperado booleano';
  const base = primeiro(
    exigirHash(o), exigirReqOuTask(o), respostaErro, exigirTexto(o, 'arquivo'), exigirBooleano(o, 'pergunta_enviesada'),
    fontesErro, medicaoErro, substErro, foraErro, emendaErro, liberaErro, julgamentoErro, categoriaErradaErro,
  );
  if (base !== null) return base;
  // GM-23 T6 (REQ-EME-1, S3): `emenda_seq` ausente vale na forma; com proposta aberta na âncora quem exige é o `registrar` (sombra.mjs), que lê o diário
  if (fora === true) return null;
  return fontes === undefined && medicao === undefined ? 'campo `fontes` ou `medicao` ausente: decisão sem fonte nem medição' : null;
};

function quando(o     , nome = 'quando')                {
  const v = campo(o, nome);
  if (v === undefined) return obrigatorio(nome);
  const m = typeof v === 'string' ? TS_RE.exec(v) : null;
  const invalido = `campo \`${nome}\` inválido: esperado instante ISO 8601 com fuso`;
  if (m === null) return invalido;
  const [ano, mes, dia, h, mi, s] = [1, 2, 3, 4, 5, 6].map((i) => Number(m[i]));
  const diasNoMes = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  if (mes < 1 || mes > 12 || dia < 1 || dia > diasNoMes || h > 23 || mi > 59 || s > 59) return invalido;
  return Number.isFinite(Date.parse(v          )) ? null : invalido;
}

// ── E5a (GM-13 T1): aprendizado, aprendizado.nada, dono.mensagem ──────────────────────────────────────────────────────────────

const refEvento = (v         )          => ehObjeto(v) && typeof campo(v, 'sessao') === 'string' && SESSAO_RE.test(campo(v, 'sessao')          ) && inteiroPositivo(campo(v, 'seq'));
const contar = (t        )         => [...t].length;
const temControle = (t        )          => [...t].some((ch) => { const c = ch.codePointAt(0)          ; return c < 0x20 || c === 0x7f; });
/** GM-31 T1: controle e também as quebras de linha Unicode (U+0080 a U+009F, U+2028, U+2029) que o `temControle` antigo deixa passar; só os textos novos e a gravação da conversa decidida a usam. */
const temControleUnicode = (t        )          => temControle(t) || /[\u0080-\u009f\u2028\u2029]/.test(t);

/** Caminho relativo que fica na árvore: sem `..`, nunca absoluto, nunca barra invertida nem letra de unidade, sem controle. */
function caminhoRelativo(f         )              {
  if (typeof f !== 'string' || f.trim() === '' || temControle(f)) return false;
  if (f.includes('\\') || /^[A-Za-z]:/.test(f)) return false;
  // `/` inicial, `a//b` e `a/` viram segmento vazio: recusados junto com `..`.
  return f.split('/').every((seg) => seg !== '..' && seg !== '');
}

/** Fonte da medição: caminho relativo sem `..` (nunca absoluto, nunca barra invertida) ou `evento:<sessao>:<seq>`. */
function fonteValida(f         )          {
  if (typeof f === 'string' && f.startsWith('evento:')) return !temControle(f) && EVENTO_FONTE_RE.test(f);
  return caminhoRelativo(f);
}

/** `confirmacao` (GM-14, D11): exatamente `{fonte: '<arquivo relativo>:<linha ≥ 1>', resposta: {sessao, seq}}`. Só forma; o resto é de `validarAprendizado`. */
function confirmacaoInvalida(c         )                {
  if (!ehObjeto(c)) return '`confirmacao` esperado {fonte, resposta}';
  const extra = Object.keys(c).find((k) => k !== 'fonte' && k !== 'resposta');
  if (extra !== undefined) return `\`confirmacao.${extra}\` não permitido: só {fonte, resposta}`;
  const fonte = campo(c, 'fonte');
  const m = typeof fonte === 'string' ? CONFIRMACAO_FONTE_RE.exec(fonte) : null;
  if (m === null || !caminhoRelativo(m[1])) return '`confirmacao.fonte` esperado `<arquivo relativo sem ..>:<linha ≥ 1>`';
  return refEvento(campo(c, 'resposta')) ? null : '`confirmacao.resposta` esperado {sessao: texto da forma de sessão, seq: inteiro ≥ 1}';
}

/** Obrigatório e do tipo `RefEvento`; `permiteNulo` aceita `null` (gatilho do aprendizado sem pendência). */
function exigirRef(o     , nome        , permiteNulo         )                {
  const v = campo(o, nome);
  if (v === undefined) return obrigatorio(nome);
  if (v === null) return permiteNulo ? null : `campo \`${nome}\` inválido: esperado {sessao, seq}, não null`;
  return refEvento(v) ? null : `campo \`${nome}\` inválido: esperado {sessao: texto da forma de sessão, seq: inteiro ≥ 1}`;
}

function exigirRegra(o     , nome        )                {
  const v = campo(o, nome);
  if (v === undefined) return obrigatorio(nome);
  if (typeof v !== 'string' || v.trim() === '') return `campo \`${nome}\` inválido: esperado texto não vazio`;
  const n = contar(v);
  return n > REGRA_MAX ? `campo \`${nome}\` inválido: ${n} caracteres, máximo ${REGRA_MAX}` : null;
}

function evidenciaDoAprendizado(o     )                {
  const v = campo(o, 'evidencia');
  if (v === undefined) return obrigatorio('evidencia');
  const invalida = (m        )         => `campo \`evidencia\` inválido: ${m}`;
  if (!ehObjeto(v)) return invalida('esperado objeto');
  const eventos = campo(v, 'eventos');
  if (eventos !== undefined && (!Array.isArray(eventos) || eventos.length === 0 || !eventos.every(refEvento))) return invalida('`eventos` esperado lista não vazia de {sessao, seq}');
  const medicao = campo(v, 'medicao');
  if (medicao !== undefined) {
    if (!ehObjeto(medicao)) return invalida('`medicao` esperado {fonte, numero}');
    const numero = campo(medicao, 'numero');
    if (typeof numero !== 'number' || !Number.isFinite(numero)) return invalida('`medicao.numero` esperado número finito');
    if (!fonteValida(campo(medicao, 'fonte'))) return invalida('`medicao.fonte` esperado caminho relativo sem `..` ou `evento:<sessao>:<seq>`');
  }
  const confirmacao = campo(v, 'confirmacao');
  if (confirmacao !== undefined) {
    const m = confirmacaoInvalida(confirmacao);
    if (m !== null) return invalida(m);
  }
  return null;
}

function entraEm(o     )                {
  const v = campo(o, 'entra_em');
  if (v === undefined) return obrigatorio('entra_em');
  const invalido = `campo \`entra_em\` inválido: esperado lista não vazia, sem repetição, de ${DESTINOS_FIXOS.join(' | ')} | brief:<${PAPEIS.join('|')}>`;
  if (!Array.isArray(v) || v.length === 0 || new Set(v).size !== v.length) return invalido;
  return v.every((d) => typeof d === 'string' && (DESTINOS_FIXOS.includes(d) || (d.startsWith('brief:') && PAPEIS.includes(d.slice(6)         )))) ? null : invalido;
}

function substituiDoAprendizado(o     )                {
  const v = campo(o, 'substitui');
  if (v === undefined) return null;
  const invalido = 'campo `substitui` inválido: esperado {sessao, seq, entrega?} com entrega da forma <SIGLA>-<n>';
  if (!refEvento(v)) return invalido;
  const entrega = campo(v       , 'entrega');
  return entrega === undefined || (typeof entrega === 'string' && ENTREGA_RE.test(entrega)) ? null : invalido;
}

/** D só com evidência: sem `eventos`, `medicao` nem `confirmacao` (D herdado, GM-14), o motivo manda gravar como M. */
function dSemEvidencia(o     )                {
  if (campo(o, 'status') !== 'D') return null;
  // `primeiro` avalia todos os argumentos: sem a chave (ou com tipo errado) a regra de `evidencia` já recusa; aqui nunca lança.
  const ev = campo(o, 'evidencia');
  if (!ehObjeto(ev)) return null;
  return campo(ev, 'eventos') === undefined && campo(ev, 'medicao') === undefined && campo(ev, 'confirmacao') === undefined
    ? 'status `D` sem evidência da máquina (`eventos` ou `medicao`) nem `confirmacao`: grave como M'
    : null;
}

const aprendizado        = (o) => primeiro(
  exigirEnum(o, 'tipo', ['E', 'A']), exigirEnum(o, 'status', ['D', 'M']), exigirRef(o, 'gatilho', true), evidenciaDoAprendizado(o),
  exigirRegra(o, 'regra'), entraEm(o), substituiDoAprendizado(o), dSemEvidencia(o),
);

const aprendizadoNada        = (o) => primeiro(exigirRef(o, 'gatilho', false), exigirRegra(o, 'motivo'));

/** `dono.mensagem` carrega só o hash e o tamanho: qualquer outra chave (inclusive `texto`) é recusada, para o texto nunca chegar ao diário. */
const donoMensagem        = (o) => {
  const chars = campo(o, 'chars');
  const charsErro = chars === undefined ? obrigatorio('chars') : typeof chars === 'number' && Number.isInteger(chars) && chars >= 0 ? null : 'campo `chars` inválido: esperado inteiro ≥ 0';
  const extra = Object.keys(o).find((k) => k !== 'sha256' && k !== 'chars');
  return primeiro(exigirSha256(o), charsErro, extra === undefined ? null : `campo \`${extra}\` não permitido: \`dono.mensagem\` e \`dono.prompt\` carregam só {sha256, chars}`);
};

// ── GM-14 T1: fato.medido, nota, dono.resposta ────────────────────────────────────────────────────────────────────────────────

/** Primeira chave fora de `permitidas`, como motivo; `null` se todas pertencem à forma. */
function chaveExtra(o     , permitidas                   , forma        )                {
  const extra = Object.keys(o).find((k) => !permitidas.includes(k));
  return extra === undefined ? null : `campo \`${extra}\` não permitido: ${forma}`;
}

/** Texto de 1 linha (sem controle), não vazio e com no máximo `max` caracteres (por caractere, não byte); sem `max`, só os demais. */
function textoLinha(o     , nome        , max         )                {
  const v = campo(o, nome);
  if (v === undefined) return obrigatorio(nome);
  if (typeof v !== 'string' || v.trim() === '' || temControle(v)) return `campo \`${nome}\` inválido: esperado texto não vazio de 1 linha`;
  const n = contar(v);
  return max !== undefined && n > max ? `campo \`${nome}\` inválido: ${n} caracteres, máximo ${max}` : null;
}

function inteiroNaoNegativo(o     , nome        )                {
  const v = campo(o, nome);
  if (v === undefined) return obrigatorio(nome);
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? null : `campo \`${nome}\` inválido: esperado inteiro ≥ 0`;
}

function exigirCaminho(o     , nome        )                {
  const v = campo(o, nome);
  if (v === undefined) return obrigatorio(nome);
  return caminhoRelativo(v) ? null : `campo \`${nome}\` inválido: esperado caminho relativo sem \`..\``;
}

/** Forma exata do `valor` por `chave`: cada campo com a sua regra; nenhum a mais. */
const FORMAS_FATO                                                                                         = new Map([
  ['branch', { nome: (o, n) => textoLinha(o, n) }],
  ['spec', { caminho: exigirCaminho, sha256: (o) => exigirSha256(o), secoes: inteiroNaoNegativo }],
  ['plano', { tasks: inteiroNaoNegativo }],
  // GM-15 (T1): `base` (branch de destino) e `via` (como o PR foi achado) são opcionais: o fato legado, sem eles, segue válido (e nunca encerra, T3).
  ['pr', {
    numero: inteiroPos, estado: (o, n) => exigirEnum(o, n, ESTADOS_PR), branch: (o, n) => textoLinha(o, n),
    base: (o, n) => (campo(o, n) === undefined ? null : textoLinha(o, n)),
    via: (o, n) => (campo(o, n) === undefined ? null : exigirEnum(o, n, VIAS_PR)),
    // GM-15 T34 (r.13p): a pré-versão semver citada no título ou no head do PR (o que a guarda lê para não dar a entrega como publicada pela virada alpha)
    pre_versao: (o, n) => (campo(o, n) === undefined ? null : textoLinha(o, n, 64)),
    // GM-20 D-G47: o sha de merge da encerrada que este PR (em `main`) contém: o fato que tira da lista "levar <base> para main"
    contem: shaGitOpcional,
    // GM-21 T8 (REQ-DEP-1): o PR aberto está em rascunho (`isDraft` do gh); fato sem ele (diário 2.3.1) = não rascunho
    rascunho: (o, n) => (campo(o, n) === undefined ? null : exigirBooleano(o, n)),
    // GM-23 T14 (N3): o `mergedAt` do gh, só do PR mergeado; o aviso de plano aberto o compara com o 1º evento da entrega
    mergeado_em: (o, n) => (campo(o, n) === undefined ? null : quando(o, n)),
  }],
  ['release', { tag: (o, n) => textoLinha(o, n) }],
  ['agente', { id: (o, n) => textoLinha(o, n), papel: (o, n) => textoLinha(o, n), estado: (o, n) => textoLinha(o, n) }],
]);

const fatoMedido        = (o) => {
  const base = primeiro(
    chaveExtra(o, ['chave', 'fonte', 'valor'], '`fato.medido` carrega só {chave, fonte, valor}'),
    exigirEnum(o, 'chave', [...FORMAS_FATO.keys()]), exigirEnum(o, 'fonte', FONTES_FATO),
  );
  if (base !== null) return base;
  const valor = campo(o, 'valor');
  if (valor === undefined) return obrigatorio('valor');
  if (!ehObjeto(valor)) return 'campo `valor` inválido: esperado objeto';
  const chave = campo(o, 'chave')          ;
  const forma = FORMAS_FATO.get(chave)                                                                     ;
  const campos = Object.keys(forma);
  const erro = primeiro(chaveExtra(valor, campos, `\`valor\` de \`${chave}\` carrega só {${campos.join(', ')}}`), ...campos.map((k) => forma[k](valor, k)));
  return erro === null ? null : `valor de \`${chave}\`: ${erro}`;
};

function opcoesDaNota(o     )                {
  const v = campo(o, 'opcoes');
  if (campo(o, 'tipo') !== 'duvida') return v === undefined ? null : 'campo `opcoes` não permitido: só `duvida` leva opções';
  if (v === undefined) return obrigatorio('opcoes');
  const invalido = `campo \`opcoes\` inválido: esperado 2 a 4 textos de 1 linha com 1 a ${OPCAO_MAX} caracteres, sem repetição`;
  if (!Array.isArray(v) || v.length < 2 || v.length > 4) return invalido;
  if (!v.every((x) => typeof x === 'string' && x.trim() !== '' && !temControle(x) && contar(x) <= OPCAO_MAX)) return invalido;
  return new Set(v.map((x        ) => x.trim().toLowerCase())).size === v.length ? null : invalido;
}

const nota        = (o) => primeiro(
  chaveExtra(o, ['tipo', 'texto', 'opcoes'], '`nota` carrega só {tipo, texto, opcoes?}'),
  exigirEnum(o, 'tipo', TIPOS_NOTA), textoLinha(o, 'texto', NOTA_MAX), opcoesDaNota(o),
);

/** GM-15 T35 (D-G12 2): rótulo de adiamento de pergunta do dono. Resposta cujo rótulo começa por ele adia; nunca fecha. */
export const AGORA_NAO = 'agora não';
/** Rótulo que adia: texto que começa por "agora não" (sem caixa, pontas aparadas). */
export const ehRotuloDeAdiamento = (rotulo         )          => typeof rotulo === 'string' && rotulo.trim().toLowerCase().startsWith(AGORA_NAO);
/**
 * `dono.resposta` que ADIA: a forma própria `{pergunta, rotulo: "agora não…"}`, SEM `opcao` (review r1 MINOR-2). Opção legítima da pergunta que
 * comece por "agora não", escolhida pelo botão, vem com `opcao` e responde (fecha), nunca adia.
 */
export const ehRespostaDeAdiamento = (dados         )          =>
  dados !== null && typeof dados === 'object' && !Array.isArray(dados) && (dados                           ).opcao === undefined
  && ehRotuloDeAdiamento((dados                           ).rotulo);

/** `dono.resposta`: `{pergunta, opcao, rotulo}` OU `{pergunta, sha256, chars}` OU, no adiamento, `{pergunta, rotulo: "agora não…"}`; misturar, ou qualquer outra chave (`texto`), recusa. */
const donoResposta        = (o) => {
  const porOpcao = campo(o, 'opcao') !== undefined || campo(o, 'rotulo') !== undefined;
  const porHash = campo(o, 'sha256') !== undefined || campo(o, 'chars') !== undefined;
  if (porOpcao && porHash) return 'formas misturadas: exatamente uma de {pergunta, opcao, rotulo} ou {pergunta, sha256, chars}';
  const pergunta = campo(o, 'pergunta');
  const perguntaErro = pergunta === undefined
    ? obrigatorio('pergunta')
    : typeof pergunta === 'string' && ID_PERGUNTA_RE.test(pergunta) ? null : 'campo `pergunta` inválido: esperado `<sessao>:<seq>` ou `herdar:<id em hex>`';
  if (porHash) {
    return primeiro(chaveExtra(o, ['pergunta', 'sha256', 'chars'], '`dono.resposta` digitada carrega só {pergunta, sha256, chars}'), perguntaErro, exigirSha256(o), inteiroNaoNegativo(o, 'chars'));
  }
  const opcao = campo(o, 'opcao');
  // GM-15 T35 (r.9, r.14): o adiamento ("agora não…") não é opção da pergunta: forma própria {pergunta, rotulo}, sem `opcao`
  const rotulo = campo(o, 'rotulo');
  if (opcao === undefined && ehRotuloDeAdiamento(rotulo)) {
    return primeiro(chaveExtra(o, ['pergunta', 'rotulo'], '`dono.resposta` de adiamento carrega só {pergunta, rotulo}'), perguntaErro, textoLinha(o, 'rotulo', OPCAO_MAX));
  }
  const opcaoErro = opcao === undefined ? obrigatorio('opcao') : typeof opcao === 'number' && Number.isInteger(opcao) && opcao >= 1 && opcao <= 4 ? null : 'campo `opcao` inválido: esperado inteiro de 1 a 4';
  return primeiro(chaveExtra(o, ['pergunta', 'opcao', 'rotulo'], '`dono.resposta` carrega só {pergunta, opcao, rotulo}'), perguntaErro, opcaoErro, textoLinha(o, 'rotulo', OPCAO_MAX));
};

// ── GM-15 T1: task.fora, entrega.encerrada, entrega.reaberta, guarda.autonomia_usada ──────────────────────────────────────────

/** `task.fora {task, como, motivo, origem, fonte?}`: `origem: sombra` ⇒ `fonte` obrigatória (a decisão que a autorizou). O canário do `motivo` é o do `append`. */
const taskFora        = (o) => primeiro(
  chaveExtra(o, ['task', 'como', 'motivo', 'origem', 'fonte'], '`task.fora` carrega só {task, como, motivo, origem, fonte?}'),
  textoLinha(o, 'task'), exigirEnum(o, 'como', ['adiada', 'cortada']), textoLinha(o, 'motivo', MOTIVO_FORA_MAX), exigirEnum(o, 'origem', ORIGENS),
  campo(o, 'fonte') === undefined ? (campo(o, 'origem') === 'sombra' ? obrigatorio('fonte') + ': a origem `sombra` cita a decisão que a autorizou' : null) : textoLinha(o, 'fonte'),
);

/** Tamanho máximo da `negacao` de `task.bloqueada` (1 linha de texto; a mesma régua do `motivo` do executor). */
export const NEGACAO_MAX = 500;
/** GM-23 T5 (REQ-TETO-4, S17): `task.bloqueada {task, negacao}`: a regra de segurança barrou o agente em voo; `negacao` é o texto da recusa, 1 linha. O canário é o do `append`. */
const taskBloqueada        = (o) => primeiro(
  chaveExtra(o, ['task', 'negacao'], '`task.bloqueada` carrega só {task, negacao}'),
  textoLinha(o, 'task'), textoLinha(o, 'negacao', NEGACAO_MAX),
);

/** Tamanho máximo do `texto` de `conversa.decidida` (1 linha; por caractere). */
export const DECIDIDA_MAX = 1000;
/**
 * GM-26 T1 (REQ-POU-1): `conversa.decidida` é `{texto}` (1 linha, até 1000 caracteres) OU `{nada: true}`, nunca os dois nem nenhum.
 * O CLI não sabe se o texto está completo: a forma só garante o formato.
 */
const conversaDecidida        = (o) => {
  const chaves = chaveExtra(o, ['texto', 'nada'], '`conversa.decidida` carrega só {texto} ou {nada: true}');
  if (chaves !== null) return chaves;
  const nada = campo(o, 'nada');
  const comTexto = campo(o, 'texto') !== undefined;
  if (nada !== undefined) {
    if (nada !== true) return 'campo `nada` inválido: só o literal true';
    return comTexto ? 'campo `texto` não convive com `nada`: ou o texto ou {nada: true}' : null;
  }
  return textoLinha(o, 'texto', DECIDIDA_MAX);
};
/** GM-26 T1 (REQ-POU-1): `despacho.negado {task}`: o despacho foi negado depois do `iniciar`; a retomada seguinte da task não conta. */
const despachoNegado        = (o) => primeiro(chaveExtra(o, ['task'], '`despacho.negado` carrega só {task}'), textoLinha(o, 'task'));
/** GM-26 T1 (REQ-POU-1): `contexto.base_alta {base, limite, janela}`, tokens inteiros ≥ 1. */
const contextoBaseAlta        = (o) => primeiro(
  chaveExtra(o, ['base', 'limite', 'janela'], '`contexto.base_alta` carrega só {base, limite, janela}'),
  inteiroPos(o, 'base'), inteiroPos(o, 'limite'), inteiroPos(o, 'janela'),
);

// ── GM-31 T1 (REQ-FIL-1, REQ-SES-1, REQ-TOK-1): fila, vaga e pico do subagent ──────────────────────────────────────────────────

const TEXTO_UNICODE = 'texto não vazio de 1 linha, sem quebra de linha Unicode';
/** Como `textoLinha`, mais as quebras Unicode: os textos novos nunca levam U+0080 a U+009F, U+2028 nem U+2029. */
function textoLinhaNovo(o     , nome        , max        )                {
  const v = campo(o, nome);
  if (v === undefined) return obrigatorio(nome);
  if (typeof v !== 'string' || v.trim() === '' || temControleUnicode(v)) return `campo \`${nome}\` inválido: esperado ${TEXTO_UNICODE}`;
  const n = contar(v);
  return n > max ? `campo \`${nome}\` inválido: ${n} caracteres, máximo ${max}` : null;
}

function exigirPadrao(o     , nome        , re        , esperado        )                {
  const v = campo(o, nome);
  if (v === undefined) return obrigatorio(nome);
  return typeof v === 'string' && re.test(v) ? null : `campo \`${nome}\` inválido: esperado ${esperado}`;
}
const exigirItem = (o     , nome        )                => exigirPadrao(o, nome, ITEM_RE, 'id de item `<sessao>:<seq>`');
const exigirApelido = (o     )                => exigirPadrao(o, 'apelido', APELIDO_RE, 'apelido de vaga (a-z, 0-9 e -, até 32, sem começar por -)');
const taskDoItem = (o     )                => (campo(o, 'task') === undefined ? null : exigirPadrao(o, 'task', TASK_ID_RE, 'id de task (ex. T3)'));

/** `opcoes` da dúvida: a regra da nota (2 a 4, 1 a 60 caracteres, sem repetição), obrigatória, sem quebra Unicode. */
function opcoesDaDuvida(o     )                {
  const v = campo(o, 'opcoes');
  if (v === undefined) return obrigatorio('opcoes');
  const invalido = `campo \`opcoes\` inválido: esperado 2 a 4 textos de 1 linha com 1 a ${OPCAO_MAX} caracteres, sem repetição`;
  if (!Array.isArray(v) || v.length < 2 || v.length > 4) return invalido;
  if (!v.every((x) => typeof x === 'string' && x.trim() !== '' && !temControleUnicode(x) && contar(x) <= OPCAO_MAX)) return invalido;
  return new Set(v.map((x        ) => x.trim().toLowerCase())).size === v.length ? null : invalido;
}

/** `duvida.aberta {texto ≤160, categoria, opcoes, task?}`; categoria `tecnica` exige `task` (sem ela a Sombra não tem âncora). */
const duvidaAberta        = (o) => {
  const base = primeiro(
    chaveExtra(o, ['texto', 'categoria', 'opcoes', 'task'], '`duvida.aberta` carrega só {texto, categoria, opcoes, task?}'),
    textoLinhaNovo(o, 'texto', NOTA_MAX), exigirEnum(o, 'categoria', CATEGORIAS), opcoesDaDuvida(o), taskDoItem(o),
  );
  if (base !== null) return base;
  const categoria = campo(o, 'categoria');
  const task = campo(o, 'task');
  if (categoria === 'tecnica' && task === undefined) return 'campo `task` ausente: a dúvida de categoria `tecnica` exige a task (a Sombra precisa da âncora)';
  return null;
};

/** `duvida.recategorizada {duvida, pergunta_hash, categoria: 'tecnica'}`: a Sombra decidiu que a dúvida do dono era técnica. */
const duvidaRecategorizada        = (o) => primeiro(
  chaveExtra(o, ['duvida', 'pergunta_hash', 'categoria'], '`duvida.recategorizada` carrega só {duvida, pergunta_hash, categoria}'),
  exigirItem(o, 'duvida'), exigirHash(o), exigirEnum(o, 'categoria', ['tecnica']),
);

/** `fila.consultada {item, pergunta_hash}`: 1 por pergunta feita à Sombra sobre o item. */
const filaConsultada        = (o) => primeiro(chaveExtra(o, ['item', 'pergunta_hash'], '`fila.consultada` carrega só {item, pergunta_hash}'), exigirItem(o, 'item'), exigirHash(o));

/** `fila.resolvida {item, resultado ≤500}`: o orquestrador fechou o item (`fila resolver`). */
const filaResolvida        = (o) => primeiro(chaveExtra(o, ['item', 'resultado'], '`fila.resolvida` carrega só {item, resultado}'), exigirItem(o, 'item'), textoLinhaNovo(o, 'resultado', 500));

/** `operacao.falhou {comando ≤200, motivo ≤500, task?}`: o que falhou fica no diário, nunca o ambiente nem o token. */
const operacaoFalhou        = (o) => primeiro(
  chaveExtra(o, ['comando', 'motivo', 'task'], '`operacao.falhou` carrega só {comando, motivo, task?}'),
  textoLinhaNovo(o, 'comando', 200), textoLinhaNovo(o, 'motivo', 500), taskDoItem(o),
);

/** `sombra.falhou {pergunta_hash, motivo ≤500}`: a pergunta ficou sem resposta ou a resposta não serviu; 2 delas passam o item ao dono. */
const sombraFalhou        = (o) => primeiro(chaveExtra(o, ['pergunta_hash', 'motivo'], '`sombra.falhou` carrega só {pergunta_hash, motivo}'), exigirHash(o), textoLinhaNovo(o, 'motivo', 500));

/** `subagent.contexto {papel, pico, limite, task?}`: o pico de contexto do agente passou do aviso; tokens inteiros ≥ 1. */
const subagentContexto        = (o) => primeiro(
  chaveExtra(o, ['papel', 'pico', 'limite', 'task'], '`subagent.contexto` carrega só {papel, pico, limite, task?}'),
  exigirEnum(o, 'papel', PAPEIS), inteiroPos(o, 'pico'), inteiroPos(o, 'limite'), taskDoItem(o),
);

/** `vaga.aberta {apelido, entrega, nome ≤40, id, tentativa: 1 ou 2}`: a sessão abriu e foi confirmada; nunca o token, o caminho do clone nem a conta. */
const vagaAberta        = (o) => {
  const tentativa = campo(o, 'tentativa');
  return primeiro(
    chaveExtra(o, ['apelido', 'entrega', 'nome', 'id', 'tentativa'], '`vaga.aberta` carrega só {apelido, entrega, nome, id, tentativa}'),
    exigirApelido(o), idEntrega(o), textoLinhaNovo(o, 'nome', 40), idDaSessao(o),
    tentativa === undefined ? obrigatorio('tentativa') : tentativa === 1 || tentativa === 2 ? null : 'campo `tentativa` inválido: esperado 1 ou 2',
  );
};

/** `vaga.fechada {apelido, id: texto ou null}`: `null` = a vaga fechou sem `id` confirmado (a abertura nunca confirmou). */
const vagaFechada        = (o) => primeiro(
  chaveExtra(o, ['apelido', 'id'], '`vaga.fechada` carrega só {apelido, id}'),
  exigirApelido(o), campo(o, 'id') === null ? null : idDaSessao(o),
);

/** `id` curto da sessão em `claude agents` (8 primeiros do `session_id`): letras, dígitos e `-`, sem espaço. */
const idDaSessao = (o     )                => exigirPadrao(o, 'id', /^[A-Za-z0-9-]{1,64}$/, 'id curto da sessão (letras, dígitos e -)');

// ── GM-21 T6 (REQ-HER-1, DT8): task.herdada ──────────────────────────────────────────────────────────────────────────────────

/** Mesma forma do id de task do `loop.mjs` (`ID_RE`): vira chave de diário, nunca caminho. */
const TASK_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
/** `commit`: sha por extenso; `pr`: inteiro ≥ 1; `ledger`: `<arquivo>:<linha ≥ 1>`. O `tipo` é fechado nos 3. */
const REF_DE_ORIGEM                                   = { commit: /^[0-9a-f]{40}$/, pr: /^[1-9]\d{0,9}$/, ledger: /^[^\0\n]+:[1-9]\d{0,9}$/ };

function origemHerdada(o     )                {
  const v = campo(o, 'origem');
  if (v === undefined) return obrigatorio('origem');
  if (!ehObjeto(v)) return 'campo `origem` inválido: esperado {tipo, ref}';
  const extra = chaveExtra(v, ['tipo', 'ref'], '`origem` carrega só {tipo, ref}');
  if (extra !== null) return extra;
  const tipo = campo(v, 'tipo');
  if (tipo === undefined) return obrigatorio('origem.tipo');
  if (typeof tipo !== 'string' || !Object.hasOwn(REF_DE_ORIGEM, tipo)) return 'campo `origem.tipo` inválido: esperado commit, pr ou ledger';
  const ref = campo(v, 'ref');
  if (ref === undefined) return obrigatorio('origem.ref');
  return typeof ref === 'string' && REF_DE_ORIGEM[tipo].test(ref) ? null : `campo \`origem.ref\` inválido para \`${tipo}\`: esperado ${tipo === 'commit' ? 'sha de 40 hex' : tipo === 'pr' ? 'número do PR (inteiro ≥ 1)' : '<arquivo>:<linha ≥ 1>'}`;
}

/** `task.herdada {task, origem:{tipo, ref}, titulo?}`: gravada por `herdar --tasks --gravar`; o título é texto de 1 linha. */
const taskHerdada        = (o) => {
  const t = campo(o, 'task');
  return primeiro(
    chaveExtra(o, ['task', 'origem', 'titulo'], '`task.herdada` carrega só {task, origem, titulo?}'),
    t === undefined ? obrigatorio('task') : typeof t === 'string' && TASK_ID_RE.test(t) ? null : 'campo `task` inválido: esperado id de task (ex. T3)',
    origemHerdada(o),
    campo(o, 'titulo') === undefined ? null : textoLinha(o, 'titulo', MOTIVO_FORA_MAX),
  );
};

function idEntrega(o     )                {
  const v = campo(o, 'entrega');
  return v === undefined ? obrigatorio('entrega') : typeof v === 'string' && ENTREGA_RE.test(v) ? null : 'campo `entrega` inválido: esperado ID de entrega (ex. GM-14)';
}

const entregaEncerrada        = (o) => {
  const ver = campo(o, 'versao');
  return primeiro(
    chaveExtra(o, ['entrega', 'pr', 'via', 'mergeado_em', 'versao', 'sha'], '`entrega.encerrada` carrega só {entrega, pr, via, mergeado_em, versao?, sha?}'),
    idEntrega(o), campo(o, 'pr') === undefined ? obrigatorio('pr') : inteiroPositivo(campo(o, 'pr')) ? null : 'campo `pr` inválido: esperado inteiro ≥ 1',
    exigirEnum(o, 'via', VIAS_ENCERRAMENTO), quando(o, 'mergeado_em'),
    ver === undefined || (typeof ver === 'string' && SEMVER_RE.test(ver)) ? null : 'campo `versao` inválido: esperado X.Y.Z (semver)',
    shaGitOpcional(o, 'sha'),
  );
};

/** GM-23 T14 (S11): `pr.parcial {entrega, pr}`, gravado só por `/gabarito-mestre:encerrar <ID> <n> parcial`. */
const prParcial        = (o) => primeiro(chaveExtra(o, ['entrega', 'pr'], '`pr.parcial` carrega só {entrega, pr}'), idEntrega(o), campo(o, 'pr') === undefined ? obrigatorio('pr') : inteiroPositivo(campo(o, 'pr')) ? null : 'campo `pr` inválido: esperado inteiro ≥ 1');

const entregaReaberta        = (o) => primeiro(chaveExtra(o, ['entrega', 'em'], '`entrega.reaberta` carrega só {entrega, em}'), idEntrega(o), quando(o, 'em'));

/** Nunca o comando cru: `comando` (ou qualquer chave fora da lista) é recusada. */
const guardaAutonomiaUsada        = (o) => primeiro(
  chaveExtra(o, ['anel', 'alvo', 'acao', 'ambiente'], '`guarda.autonomia_usada` carrega só {anel?, alvo, acao, ambiente}: nunca o comando'),
  campo(o, 'anel') === undefined ? null : textoLinha(o, 'anel', 60), textoLinha(o, 'alvo', 200), textoLinha(o, 'acao', 60), textoLinha(o, 'ambiente', 60),
);

/** Tamanho máximo de `abordagem_nova` (a borda `liberar --abordagem-nova` do loop.mjs usa o mesmo limite). */
const ABORDAGEM_NOVA_MAX = 500;

/** `task.reaberta`: `origem` ∈ dono|retomada|sombra (F7 a); `hash` só na liberação da Sombra; a volta de `fora` ({de: 'fora'}) leva `fonte` e nunca `hash`. */
const taskReaberta        = (o) => {
  const origem = campo(o, 'origem');
  if (origem === undefined) return obrigatorio('origem');
  if (typeof origem !== 'string' || !ORIGENS_REABERTA.includes(origem)) return `campo \`origem\` inválido: esperado um de ${ORIGENS_REABERTA.join(' | ')}`;
  const de = campo(o, 'de');
  if (de !== undefined) {
    if (de !== 'fora') return 'campo `de` inválido: só o literal `fora` ou ausente';
    return primeiro(
      chaveExtra(o, ['task', 'origem', 'fonte', 'de'], '`task.reaberta` de `fora` carrega só {task, origem, fonte, de}'),
      origem === 'retomada' ? 'campo `origem` inválido: a volta de `fora` é do dono ou da Sombra, nunca `retomada`' : null,
      textoLinha(o, 'task'), textoLinha(o, 'fonte'),
    );
  }
  const hash = campo(o, 'hash');
  // GM-15 T36 r1 (MINOR-3): `abordagem_nova` (replanejar, dividir a task ou emenda proposta) só na liberação da Sombra: texto de 1 linha, 1 a 500 caracteres
  const abordagem = campo(o, 'abordagem_nova');
  if (abordagem !== undefined) {
    if (origem !== 'sombra') return 'campo `abordagem_nova` só na liberação da Sombra (`origem: sombra`)';
    if (typeof abordagem !== 'string' || abordagem.trim() === '' || /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(abordagem) || [...abordagem].length > ABORDAGEM_NOVA_MAX) {
      return `campo \`abordagem_nova\` inválido: esperado 1 linha de texto (1 a ${ABORDAGEM_NOVA_MAX} caracteres), sem quebra de linha`;
    }
  }
  if (origem === 'sombra') {
    if (hash === undefined) return 'campo `hash` ausente: a liberação da Sombra cita a decisão (sha256 em hex minúsculo)';
    return typeof hash === 'string' && HASH_RE.test(hash) ? null : 'campo `hash` inválido: esperado sha256 em hex minúsculo (64)';
  }
  return hash === undefined ? null : 'campo `hash` só na liberação da Sombra (`origem: sombra`)';
};

// ── GM-27 T4 (REQ-DNO-1, REQ-ESP-1, REQ-GAT-1, REQ-GRD-3, REQ-GRD-5): contratos da 2.8.0 ──────────────────────────────────────────

/** Início do processo, como o `ps -o lstart=` o devolve (`Sat Dec 19 10:00:00 2026`): texto de 1 linha curto; quem lê o compara por igualdade. */
const INICIO_MAX = 64;

/**
 * `dono {sessao, pid, inicio, config}` (task.iniciada e task.assumida): forma fechada. `pid` e `inicio` são os dois nulos ou os dois preenchidos
 * (processo que não se lê grava os dois nulos). `config` é o hash de 12 dígitos: a conta e o caminho nunca entram no evento.
 */
function donoDaTask(o     , nome = 'dono')                {
  const v = campo(o, nome);
  if (v === undefined) return obrigatorio(nome);
  if (!ehObjeto(v)) return `campo \`${nome}\` inválido: esperado {sessao, pid, inicio, config}`;
  const pid = campo(v, 'pid');
  const inicio = campo(v, 'inicio');
  const erro = primeiro(
    chaveExtra(v, ['sessao', 'pid', 'inicio', 'config'], `\`${nome}\` carrega só {sessao, pid, inicio, config}`),
    exigirPadrao(v, 'sessao', SESSAO_RE, 'id de sessão (letras, dígitos, . _ -)'),
    pid === undefined ? obrigatorio('pid') : pid === null || inteiroPositivo(pid) ? null : 'campo `pid` inválido: esperado inteiro ≥ 1 ou null',
    inicio === undefined ? obrigatorio('inicio') : inicio === null ? null : textoLinha(v, 'inicio', INICIO_MAX),
    exigirPadrao(v, 'config', CONFIG_DONO_RE, '12 dígitos hex minúsculos (hash da pasta de config)'),
    (pid === null) === (inicio === null) ? null : 'campos `pid` e `inicio` nulos juntos: um sem o outro não vale',
  );
  return erro === null ? null : `${nome}: ${erro}`;
}

const taskObrigatoria = (o     )                => exigirPadrao(o, 'task', TASK_ID_RE, 'id de task (ex. T3)');

/**
 * `espera.declarada {motivo, ref ≤200, ate, renovacao: 0 a 2, task?, decisao?}`. `decisao` (o hash da decisão da Sombra que liberou mais uma espera) só vale com
 * `renovacao: 2`. O limite de 4 h e o prazo vencido são do CLI e do núcleo: precisam de relógio.
 */
const esperaDeclarada        = (o) => {
  const renovacao = campo(o, 'renovacao');
  const decisao = campo(o, 'decisao');
  return primeiro(
    chaveExtra(o, ['motivo', 'ref', 'ate', 'renovacao', 'task', 'decisao'], '`espera.declarada` carrega só {motivo, ref, ate, renovacao, task?, decisao?}'),
    exigirEnum(o, 'motivo', MOTIVOS_ESPERA), textoLinhaNovo(o, 'ref', 200), quando(o, 'ate'),
    renovacao === undefined ? obrigatorio('renovacao') : typeof renovacao === 'number' && Number.isInteger(renovacao) && renovacao >= 0 && renovacao <= 2 ? null : 'campo `renovacao` inválido: esperado inteiro de 0 a 2',
    taskDoItem(o),
    decisao === undefined ? null : renovacao !== 2 ? 'campo `decisao` só com `renovacao` 2' : exigirPadrao(o, 'decisao', HASH_RE, 'sha256 em hex minúsculo (64)'),
  );
};

const esperaEncerrada        = (o) => primeiro(
  chaveExtra(o, ['motivo', 'task'], '`espera.encerrada` carrega só {motivo, task?}'), exigirEnum(o, 'motivo', MOTIVOS_ESPERA), taskDoItem(o),
);

const mutacoesGravadas        = (o) => {
  const total = campo(o, 'total');
  const acrescentadas = campo(o, 'acrescentadas');
  return primeiro(
    chaveExtra(o, ['task', 'sha256', 'total', 'acrescentadas'], '`mutacoes.gravadas` carrega só {task, sha256, total, acrescentadas}'),
    taskObrigatoria(o), exigirSha256(o), inteiroPos(o, 'total'), inteiroNaoNegativo(o, 'acrescentadas'),
    typeof total === 'number' && typeof acrescentadas === 'number' && acrescentadas > total ? 'campo `acrescentadas` inválido: maior que `total`' : null,
  );
};

// ── GM-32 T20 (REQ-GRD-2, REQ-REG-5, REQ-REL-1, REQ-CTX-1): contratos da 2.8.1 ───────────────────────────────────────────────

/** `pergunta.dono {categoria | pergunta_hash, sessao}`: exatamente uma das duas chaves de identidade da pergunta, mais a sessão que a fez. */
const perguntaDono        = (o) => {
  const tem = (k        )          => campo(o, k) !== undefined;
  const identidade = tem('categoria') === tem('pergunta_hash')
    ? 'exatamente um de `categoria` ou `pergunta_hash` é obrigatório'
    : tem('categoria') ? exigirEnum(o, 'categoria', CATEGORIAS) : exigirHash(o);
  return primeiro(chaveExtra(o, ['categoria', 'pergunta_hash', 'sessao'], '`pergunta.dono` carrega só {categoria | pergunta_hash, sessao}'), identidade, exigirPadrao(o, 'sessao', SESSAO_RE, 'id de sessão (A-Z, a-z, 0-9, ponto, _ e -, até 128)'));
};

/** `recibo.gravado {task?, papel, arquivo, sha?, resultado, blocker, major}`: o registro de que o agente entregou o relatório em arquivo. */
const reciboGravado        = (o) => primeiro(
  chaveExtra(o, ['task', 'papel', 'arquivo', 'sha', 'resultado', 'blocker', 'major'], '`recibo.gravado` carrega só {task?, papel, arquivo, sha?, resultado, blocker, major}'),
  taskDoItem(o), exigirEnum(o, 'papel', PAPEIS), textoLinhaNovo(o, 'arquivo', 200), opcionalSha(o), textoLinhaNovo(o, 'resultado', 60),
  inteiroNaoNegativo(o, 'blocker'), inteiroNaoNegativo(o, 'major'),
);

const NIVEIS_ACHADO                    = ['BLOCKER', 'MAJOR'];
/** Teto do recibo (REQ-CTX-1): 1.200 caracteres no retorno de agente; o achado BLOCKER ou MAJOR nunca é cortado e fica fora da conta. */
export const RECIBO_TETO = 1200;
const RECIBO_ITEM_MAX = 200;
const RECIBO_PROXIMA_MAX = 300;

const achadoDoRecibo = (a         )          => {
  if (!ehObjeto(a) || Object.keys(a).some((k) => !['nivel', 'texto', 'arquivo'].includes(k))) return false;
  const nivel = campo(a, 'nivel');
  return typeof nivel === 'string' && NIVEIS_ACHADO.includes(nivel) && textoLinhaNovo(a, 'texto', 300) === null && textoLinhaNovo(a, 'arquivo', 200) === null;
};
const listaDeLinhas = (o     , nome        )                => {
  const v = campo(o, nome);
  if (v === undefined) return obrigatorio(nome);
  const ruim = `campo \`${nome}\` inválido: esperado lista de textos de 1 linha, até ${RECIBO_ITEM_MAX} caracteres cada`;
  if (!Array.isArray(v)) return ruim;
  return v.every((x) => typeof x === 'string' && x.trim() !== '' && !temControleUnicode(x) && contar(x) <= RECIBO_ITEM_MAX) ? null : ruim;
};

/**
 * Forma fechada do recibo (REQ-CTX-1): `{resultado, sha, bloqueia[], proxima, relatorio, faltou[]}`. `proxima` é UMA ação, numa linha só; `relatorio`
 * é o caminho do arquivo com o detalhe; `faltou` diz o que não foi provado (vazio quando tudo foi). Acima de 1.200 caracteres (sem contar `bloqueia`)
 * só passa com ao menos um achado BLOCKER ou MAJOR. Total: nunca lança; `null` = recibo válido.
 */
export function reciboInvalido(recibo         )                {
  try {
    if (!ehObjeto(recibo)) return 'recibo corrompido: esperado objeto {resultado, sha, bloqueia, proxima, relatorio, faltou}';
    const bloqueia = campo(recibo, 'bloqueia');
    const bloqueiaErro = bloqueia === undefined ? obrigatorio('bloqueia')
      : Array.isArray(bloqueia) && bloqueia.every(achadoDoRecibo) ? null
      : 'campo `bloqueia` inválido: esperado lista de {nivel: BLOCKER | MAJOR, texto, arquivo}, 1 linha cada';
    const motivo = primeiro(
      chaveExtra(recibo, ['resultado', 'sha', 'bloqueia', 'proxima', 'relatorio', 'faltou'], '`recibo` carrega só {resultado, sha, bloqueia, proxima, relatorio, faltou}'),
      textoLinhaNovo(recibo, 'resultado', 60), campo(recibo, 'sha') === undefined ? obrigatorio('sha') : opcionalSha(recibo), bloqueiaErro,
      textoLinhaNovo(recibo, 'proxima', RECIBO_PROXIMA_MAX), textoLinhaNovo(recibo, 'relatorio', 200), listaDeLinhas(recibo, 'faltou'),
    );
    if (motivo !== null) return `recibo: ${motivo}`;
    const total = ['resultado', 'sha', 'proxima', 'relatorio'].reduce((n, k) => n + contar(campo(recibo, k)          ), 0)
      + (campo(recibo, 'faltou')            ).reduce((n, x) => n + contar(x), 0);
    return total > RECIBO_TETO && (bloqueia             ).length === 0 ? `recibo: ${total} caracteres, máximo ${RECIBO_TETO} sem achado BLOCKER ou MAJOR em \`bloqueia\`` : null;
  } catch (e) {
    return `recibo corrompido (ilegível: ${e instanceof Error ? e.message : 'erro desconhecido'})`;
  }
}

// ── GM-28 T1 (REQ-FLX-2, REQ-REG-7): as categorias do achado e o veredito do review da entrega ─────────────────────────────────────

const VEREDITOS_DA_ENTREGA                    = ['APROVADO', 'REPROVADO'];
const RELATORIO_MAX = 200;

/** `categorias`: lista de 1 a `CATEGORIAS_POR_VEREDITO_MAX` itens da lista fechada, sem furo nem repetição (a repetida contaria 2 vezes na métrica por categoria). Confere o tamanho ANTES de andar na lista. */
function listaDeCategorias(o     )                {
  const v = campo(o, 'categorias');
  if (v === undefined) return obrigatorio('categorias');
  if (!Array.isArray(v)) return 'campo `categorias` inválido: esperado lista de categorias';
  if (v.length === 0) return `campo \`categorias\` inválido: lista vazia, esperado de 1 a ${CATEGORIAS_POR_VEREDITO_MAX}`;
  if (v.length > CATEGORIAS_POR_VEREDITO_MAX) return `campo \`categorias\` inválido: ${v.length} itens, esperado de 1 a ${CATEGORIAS_POR_VEREDITO_MAX}`;
  for (let i = 0; i < v.length; i++) {
    // o furo de uma lista esparsa lê `undefined`, que a lista fechada não tem; `includes` compara sem conversão, então o que não é texto nunca casa
    if (!CATEGORIAS_DE_ACHADO.includes(v[i]          )) return `campo \`categorias\` inválido: o item ${i + 1} não é uma categoria da lista (${CATEGORIAS_DE_ACHADO.join(' | ')})`;
  }
  return new Set(v).size === v.length ? null : 'campo `categorias` inválido: categoria repetida';
}

/** `review.categorias {task, rodada, categorias}`: forma fechada; a forma do `review.veredito` não muda (spec, seção 8, Volta). */
const reviewCategorias        = (o) => primeiro(
  chaveExtra(o, ['task', 'rodada', 'categorias'], '`review.categorias` carrega só {task, rodada, categorias}'),
  taskObrigatoria(o), inteiroPos(o, 'rodada'), listaDeCategorias(o),
);

/** Caminho relativo de 1 linha (sem `..`, nem quebra Unicode) com no máximo `max` caracteres: nunca o caminho do clone. */
function caminhoCurto(o     , nome        , max        )                {
  const v = campo(o, nome);
  if (v === undefined) return obrigatorio(nome);
  if (typeof v !== 'string' || !caminhoRelativo(v) || temControleUnicode(v)) return `campo \`${nome}\` inválido: esperado caminho relativo de 1 linha, sem \`..\``;
  const n = contar(v);
  return n > max ? `campo \`${nome}\` inválido: ${n} caracteres, máximo ${max}` : null;
}

/** `veredito.entrega {veredito, sha, rodada, blocker, major, relatorio}`: APROVADO nunca leva blocker nem major acima de 0. */
const vereditoEntrega        = (o) => {
  const blocker = campo(o, 'blocker');
  const major = campo(o, 'major');
  const aprovado = campo(o, 'veredito') === 'APROVADO';
  return primeiro(
    chaveExtra(o, ['veredito', 'sha', 'rodada', 'blocker', 'major', 'relatorio'], '`veredito.entrega` carrega só {veredito, sha, rodada, blocker, major, relatorio}'),
    exigirEnum(o, 'veredito', VEREDITOS_DA_ENTREGA),
    campo(o, 'sha') === undefined ? obrigatorio('sha') : opcionalSha(o),
    inteiroPos(o, 'rodada'), inteiroNaoNegativo(o, 'blocker'), inteiroNaoNegativo(o, 'major'),
    caminhoCurto(o, 'relatorio', RELATORIO_MAX),
    // chegou aqui só com blocker e major inteiros ≥ 0 (a ordem do `primeiro`)
    aprovado && (blocker          ) > 0 ? 'campo `blocker` inválido: APROVADO não convive com blocker acima de 0' : null,
    aprovado && (major          ) > 0 ? 'campo `major` inválido: APROVADO não convive com major acima de 0' : null,
  );
};

const REGRAS                             = new Map               ([
  ['sombra.consulta', (o) => primeiro(exigirHash(o), exigirReqOuTask(o))],
  ['decisao.sombra', decisaoSombra],
  ['desvio', (o) => primeiro(exigirTexto(o, 'task'), exigirReq(o), exigirTexto(o, 'evidencia'), listaDeTextos(o, 'arquivos', { vazia: true }), exigirEnum(o, 'causa', CAUSAS))],
  ['descoberta', (o) => primeiro(exigirTexto(o, 'evidencia'), exigirEnum(o, 'causa', CAUSAS))],
  [
    'emenda.proposta',
    (o) => {
      const arquivos = campo(o, 'arquivos');
      return primeiro(
        // GM-23 T6 (REQ-EME-1, S3): `req` ausente só com `task` (âncora `task:<id>`, task do plano sem `reqs`)
        campo(o, 'req') === undefined ? (campo(o, 'task') === undefined ? 'campo `req` ou `task` ausente: a emenda precisa de uma âncora' : exigirTexto(o, 'task')) : exigirReq(o), opcionalTexto(o, 'task'), exigirTexto(o, 'diff'), exigirTexto(o, 'fato'), exigirTexto(o, 'alternativa'),
        exigirTexto(o, 'evidencia'), exigirEnum(o, 'causa', CAUSAS), arquivos === undefined ? null : listaDeTextos(o, 'arquivos', { vazia: true }),
        // GM-15 T11 (REQ-EME-3 B): `origem` só existe como `sombra` (a redação da 3ª proposta); ausente = orquestrador
        campo(o, 'origem') === undefined ? null : exigirEnum(o, 'origem', ['sombra']),
      );
    },
  ],
  ['spec.emendada', (o) => primeiro(inteiroPos(o, 'proposta_seq'), exigirEnum(o, 'origem', ORIGENS))],
  ['emenda.rejeitada', (o) => primeiro(inteiroPos(o, 'proposta_seq'), exigirEnum(o, 'origem', ORIGENS))],
  ['entrega.inicio', (o) => exigirEnum(o, 'politica', POLITICAS)],
  ['entrega.smoke', (o) => exigirBooleano(o, 'ok')],
  ['entrega.rollback', (o) => exigirBooleano(o, 'ok')],
  [
    'entrega.fim',
    (o) => primeiro(exigirBooleano(o, 'ok'), campo(o, 'motivo') === undefined ? null : exigirEnum(o, 'motivo', MOTIVOS_FIM)),
  ],
  ['entrega.agendada', quando],
  // E4 (GM-12): `spec.aprovada` grava o caminho de `plano.spec` e o sha256 aprovado; `entrega.devolvida` guarda só o motivo (o comando nunca vai ao diário).
  ['spec.aprovada', (o) => primeiro(exigirTexto(o, 'spec'), exigirSha256(o))],
  // T54 (emenda 54): o texto aprovado de uma emenda foi aplicado na spec; a cadeia de sha aceitos vive em `emenda.ts` (`shaAceito`).
  ['spec.aplicada', specAplicada],
  ['entrega.devolvida', motivoDevolvida],
  // E5a (GM-13): aprendizado do diário, fechamento sem regra e mensagem do dono (hash e tamanho, nunca o texto).
  ['aprendizado', aprendizado],
  ['aprendizado.nada', aprendizadoNada],
  ['dono.mensagem', donoMensagem],
  // GM-33 T22: a marca do hook `prompt-dono.sh` tem a mesma forma (só {sha256, chars}) e outro tipo
  ['dono.prompt', donoMensagem],
  // GM-14: fato medido (forma exata por chave), anotação do orquestrador e resposta do dono por botão.
  ['fato.medido', fatoMedido],
  ['nota', nota],
  ['dono.resposta', donoResposta],
  // GM-14 T36 (FIEL-15) + GM-15 T1 (F7 a): `task.reaberta` saiu das regras opcionais: origem fechada, `dados` ausente/corrompido recusado.
  ['task.reaberta', taskReaberta],
  ['task.fora', taskFora],
  ['task.bloqueada', taskBloqueada],
  ['conversa.decidida', conversaDecidida],
  ['despacho.negado', despachoNegado],
  ['contexto.base_alta', contextoBaseAlta],
  // GM-31 T1 (REQ-FIL-1, REQ-SES-1, REQ-TOK-1): a fila, a vaga e o pico do subagent; forma fechada, nunca token, caminho de clone, conta nem config de MCP.
  ['duvida.aberta', duvidaAberta],
  ['duvida.recategorizada', duvidaRecategorizada],
  ['fila.consultada', filaConsultada],
  ['fila.resolvida', filaResolvida],
  ['operacao.falhou', operacaoFalhou],
  ['sombra.falhou', sombraFalhou],
  ['subagent.contexto', subagentContexto],
  ['vaga.registrada', (o) => primeiro(chaveExtra(o, ['apelido'], '`vaga.registrada` carrega só {apelido}'), exigirApelido(o))],
  ['vaga.recuperada', (o) => primeiro(chaveExtra(o, ['apelido'], '`vaga.recuperada` carrega só {apelido}'), exigirApelido(o))],
  ['vaga.assumida', (o) => primeiro(chaveExtra(o, ['apelido'], '`vaga.assumida` carrega só {apelido}'), exigirApelido(o))],
  ['vaga.aberta', vagaAberta],
  ['vaga.fechada', vagaFechada],
  ['task.herdada', taskHerdada],
  // GM-27 T4: a dona assumida, a espera, a pausa do orquestrador, as mutações da task e o recurso limpo; forma fechada, nunca conta, caminho de clone nem token.
  ['task.assumida', (o) => primeiro(chaveExtra(o, ['task', 'dono', 'prova'], '`task.assumida` carrega só {task, dono, prova}'), taskObrigatoria(o), donoDaTask(o), exigirEnum(o, 'prova', PROVAS_ASSUNCAO))],
  ['espera.declarada', esperaDeclarada],
  ['espera.encerrada', esperaEncerrada],
  ['pausa.declarada', (o) => primeiro(chaveExtra(o, ['estado', 'motivo'], '`pausa.declarada` carrega só {estado, motivo}'), exigirEnum(o, 'estado', ESTADOS_PAUSA), textoLinhaNovo(o, 'motivo', 300))],
  ['mutacoes.gravadas', mutacoesGravadas],
  ['mutacao.medida', (o) => primeiro(chaveExtra(o, ['task', 'nome', 'resultado'], '`mutacao.medida` carrega só {task, nome, resultado}'), taskObrigatoria(o), textoLinhaNovo(o, 'nome', 120), exigirEnum(o, 'resultado', RESULTADOS_MUTACAO))],
  ['recurso.limpo', (o) => primeiro(chaveExtra(o, ['recurso'], '`recurso.limpo` carrega só {recurso}'), textoLinhaNovo(o, 'recurso', 200))],
  // GM-32 T20: a pergunta ao dono, o recibo, o aviso da sessão e a limpeza confirmada pelo mod; forma fechada, nunca conta, caminho de clone nem token.
  ['pergunta.dono', perguntaDono],
  ['recibo.gravado', reciboGravado],
  ['aviso.sessao', (o) => primeiro(chaveExtra(o, ['apelido', 'chave'], '`aviso.sessao` carrega só {apelido, chave}'), exigirApelido(o), textoLinhaNovo(o, 'chave', 120))],
  ['sessao.limpa', (o) => primeiro(chaveExtra(o, ['via'], '`sessao.limpa` carrega só {via}'), exigirEnum(o, 'via', ['mod']))],
  // GM-28 T1 (REQ-FLX-2, REQ-REG-7): as categorias do achado e o veredito do review da entrega; forma fechada, o caminho do relatório sempre relativo.
  ['review.categorias', reviewCategorias],
  ['veredito.entrega', vereditoEntrega],
  ['entrega.encerrada', entregaEncerrada],
  ['entrega.reaberta', entregaReaberta],
  ['pr.parcial', prParcial],
  ['guarda.autonomia_usada', guardaAutonomiaUsada],
  // T53 (emenda 53): repetição do pouso pelo mod; `n` é a tentativa (2 ou 3; a 1ª é o próprio `sessao.pouso`), forma exata.
  ['sessao.pouso.tentativa', (o) => primeiro(chaveExtra(o, ['n'], '`sessao.pouso.tentativa` carrega só {n}'), campo(o, 'n') === undefined ? obrigatorio('n') : (typeof campo(o, 'n') === 'number' && [2, 3].includes(campo(o, 'n')          ) ? null : 'campo `n` inválido: esperado 2 ou 3'))],
]);

const SHA_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
function opcionalSha(o     )                {
  const v = campo(o, 'sha');
  if (v === undefined) return null;
  return typeof v === 'string' && SHA_RE.test(v) ? null : 'campo `sha` inválido: esperado sha de commit (40 ou 64 hex minúsculos)';
}

const EXECUTOR_TASK = 'orquestrador';
const MOTIVO_EXECUTOR_MAX = 500;
function executorDaTask(o     )                {
  if (!Object.hasOwn(o, 'executor') || o.executor === undefined) return null;
  if (o.executor !== EXECUTOR_TASK) return `campo \`executor\` inválido: só \`${EXECUTOR_TASK}\` ou ausente`;
  return textoLinha(o, 'motivo', MOTIVO_EXECUTOR_MAX);
}

/** Tipos da E1/E2 que ganharam só campos opcionais: `dados` que não é objeto segue aceito (nada que existe hoje passa a ser recusado). */
const REGRAS_OPCIONAIS                             = new Map               ([
  [
    'ci.resultado',
    (o) => {
      const alvo = campo(o, 'alvo');
      return alvo === undefined || alvo === 'homolog' ? null : 'campo `alvo` inválido: só `homolog` ou ausente';
    },
  ],
  [
    // E4: `modelo` opcional (a task diz com que modelo o agente foi despachado); dado antigo sem o campo segue válido.
    'task.iniciada',
    (o) => {
      const modelo = campo(o, 'modelo');
      return primeiro(
        modelo === undefined || (typeof modelo === 'string' && MODELOS_TASK.includes(modelo))
          ? null
          : `campo \`modelo\` inválido: esperado um de ${MODELOS_TASK.join(' | ')}`,
        // GM-14 T31 Emenda 12: `sha` do `iniciar revisor` (o do diff despachado); na leitura, ausente = diário 2.0.0.
        opcionalSha(o),
        // GM-20 REQ-EXE-1 (DT10): `executor` só `orquestrador` e, com ele, `motivo` texto de 1 linha não vazio; ausente = diário 2.2.2. A recusa de revisor e correção é do CLI.
        executorDaTask(o),
        // GM-27 T4 (REQ-DNO-1): `dono` opcional; ausente = diário 2.7.2. Presente, forma fechada.
        campo(o, 'dono') === undefined ? null : donoDaTask(o),
      );
    },
  ],
  // GM-14 T31 Emenda 12 (anexos C a5): o APROVADO carrega o `sha` que o revisor viu; na leitura, ausente = diário 2.0.0.
  ['review.veredito', (o) => opcionalSha(o)],
  [
    // E4: `mutacoes {total, mortas}` opcional (contagem do gate de mutação desta task); `mortas ≤ total`.
    'task.integrada',
    (o) => {
      const m = campo(o, 'mutacoes');
      // GM-14 T32 (FIEL-9 e): `ja_na_base` opcional, só o literal `true`; o caminho "já na base" não roda gate, então nunca carrega `mutacoes`.
      const jaNaBase = campo(o, 'ja_na_base');
      if (jaNaBase !== undefined) {
        if (jaNaBase !== true) return 'campo `ja_na_base` inválido: só o literal true ou ausente';
        if (m !== undefined) return 'campo `ja_na_base` não convive com `mutacoes`: o caminho já na base não roda gate';
      }
      if (m === undefined) return null;
      const invalido = 'campo `mutacoes` inválido: esperado {total, mortas} inteiros ≥ 0 com mortas ≤ total';
      if (!ehObjeto(m)) return invalido;
      const total = campo(m, 'total');
      const mortas = campo(m, 'mortas');
      const inteiroNaoNegativo = (v         )              => typeof v === 'number' && Number.isInteger(v) && v >= 0;
      return inteiroNaoNegativo(total) && inteiroNaoNegativo(mortas) && mortas <= total ? null : invalido;
    },
  ],
  [
    // GM-14 T31 (FIEL-8 b6): `motivo` opcional marca a reentrega (`concluir --motivo`); dado da 2.0.0 sem o campo segue válido.
    'task.concluida',
    (o) => {
      const motivo = campo(o, 'motivo');
      return motivo === undefined || (typeof motivo === 'string' && MOTIVOS_REENTREGA.includes(motivo))
        ? null
        : `campo \`motivo\` inválido: esperado um de ${MOTIVOS_REENTREGA.join(' | ')}`;
    },
  ],
  [
    'custo.medicao',
    (o) => {
      const papel = campo(o, 'papel');
      const modelo = campo(o, 'modelo');
      return primeiro(
        papel === undefined || typeof papel === 'string' ? null : 'campo `papel` inválido: esperado texto',
        modelo === undefined || modelo === null || typeof modelo === 'string' ? null : 'campo `modelo` inválido: esperado texto ou null',
      );
    },
  ],
]);

/**
 * Motivo pelo qual `dados` não tem a forma do tipo, ou `null` (forma ok, ou tipo sem regra). Total: nunca lança.
 * `dados` ausente ⇒ "dados ausente"; `dados` que não é objeto ⇒ "dados corrompido".
 */
export function formaInvalida(tipo        , dados         )                {
  try {
    if (typeof tipo !== 'string') return null;
    const opcional = REGRAS_OPCIONAIS.get(tipo);
    if (opcional !== undefined) return ehObjeto(dados) ? opcional(dados) : null;
    const regra = REGRAS.get(tipo);
    if (regra === undefined) return null;
    if (dados === undefined) return `${tipo}: dados ausente`;
    if (!ehObjeto(dados)) return `${tipo}: dados corrompido (não é um objeto)`;
    const motivo = regra(dados);
    return motivo === null ? null : `${tipo}: ${motivo}`;
  } catch (e) {
    return `${typeof tipo === 'string' ? tipo : 'evento'}: dados corrompido (ilegível: ${e instanceof Error ? e.message : 'erro desconhecido'})`;
  }
}

/**
 * GM-14 T31 Emenda 12: forma exigida na GRAVAÇÃO (a borda nova), além da de leitura. `iniciar <task> revisor` e o APROVADO gravam `sha`
 * sempre; `formaInvalida` segue aceitando a ausência porque o diário da 2.0.0 é lido com ela. Total: nunca lança.
 */
export function formaNaGravacao(tipo        , dados         )                {
  const leitura = formaInvalida(tipo, dados);
  if (leitura !== null) return leitura;
  try {
    if (!ehObjeto(dados)) return null;
    // GM-31 T1: quebra de linha Unicode (U+0080 a U+009F, U+2028, U+2029) no `texto` da conversa decidida: recusada só aqui; o evento já gravado segue lido
    if (tipo === 'conversa.decidida' && typeof campo(dados, 'texto') === 'string' && temControleUnicode(campo(dados, 'texto')          )) {
      return `${tipo}: campo \`texto\` inválido: esperado texto de 1 linha, sem quebra de linha Unicode (U+0080 a U+009F, U+2028, U+2029)`;
    }
    const exige = (tipo === 'task.iniciada' && campo(dados, 'papel') === 'revisor') || (tipo === 'review.veredito' && campo(dados, 'veredito') === 'APROVADO');
    return exige && campo(dados, 'sha') === undefined ? `${tipo}: ${obrigatorio('sha')} (gravação nova sempre leva o sha revisado)` : null;
  } catch (e) {
    return `${tipo}: dados corrompido (ilegível: ${e instanceof Error ? e.message : 'erro desconhecido'})`;
  }
}
