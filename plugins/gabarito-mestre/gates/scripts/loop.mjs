#!/usr/bin/env node
/**
 * REQ-LOOP-3 e REQ-LOOP-2 pela borda — `loop.mjs`: worktree por task, integração com gate e próxima ação.
 *
 *   loop.mjs proxima [--vivos <n>] [--sessao <id>]    slots = `capacidade.mjs --medido`; `loop.slots` do config só reduz (sem calibração: 1 slot e aviso)
 *       `--sessao` (GM-14 FIEL-14): `percent` vem de `.harness/contexto/<sessao>.json` (mod; `em` <= 120 s), senão nulo; pouso pendente ⇒ nada novo despacha.
 *   loop.mjs abrir <task> | fechar <task> | integrar <task>
 *   loop.mjs iniciar <task> <implementador|revisor|correcao> [--modelo <haiku|sonnet|opus|fable>] [--executor orquestrador --motivo <t>] | concluir <task> | reabrir <task>
 *       GM-20 (D-G44): `--executor orquestrador --motivo <t>` (só `implementador`; motivo texto livre não vazio) grava 1 `task.iniciada {executor, motivo}`: a task é do orquestrador, não de um agente.
 *       Recusa `argumento_invalido` (executor outro, papel revisor/correcao, motivo vazio ou sem `--executor`) e `executor_ocupado` (1 por vez, por entrega: `coberturaDoOrquestrador`, a regra do painel).
 *   loop.mjs veredito <task> <APROVADO|REPROVADO> <rodada> <blocker> <major>
 *       REPROVADO exige achados não vazios em `<worktree>/.tmp-gabarito/review-r<rodada>.md` (senão `achados_ausentes`, nada gravado);
 *       `proxima` os aponta (`achados`) no item `correcao`: depois do /clear o arquivo é a única memória deles.
 *       GM-28 T8 (REQ-FLX-2): `--categorias a,b` (lista fechada `CATEGORIAS_DE_ACHADO`, 1 a 5, sem repetida) grava `review.categorias {task, rodada, categorias}` logo depois do veredito REPROVADO com BLOCKER ou MAJOR;
 *       sem a flag nesse caso o veredito grava como antes e avisa (a recusa vem na versão seguinte). Lista inválida recusa `argumento_invalido` antes de gravar qualquer evento; APROVADO ignora a flag.
 *   loop.mjs parar <motivo>
 *   loop.mjs ci <verde|vermelho> [--alvo homolog]
 *   loop.mjs desvio <task> --req <REQ> --evidencia <t> --arquivos <a,b> --causa <regra_negocio|tecnica>      (`--arquivos ''` = lista vazia, explícita)
 *   loop.mjs descoberta --evidencia <t> --causa <regra_negocio|tecnica>
 *   loop.mjs emenda propor [--req <REQ>] [--task <id>] --diff <arquivo> --fato <t> --alternativa <t> --evidencia <t> --causa <c> [--arquivos <a,b>] [--origem sombra]
 *       grava SEMPRE em `events.emendas.jsonl` (`--sessao` é ignorada: o seq da proposta é o dela) e devolve `{proposta_seq, req, task?, congeladas}`;
 *       `proposta_seq` vem da RELEITURA estrita do arquivo (a única `emenda.proposta` com o `ts` e os `dados` gravados), nunca do candidato de `gravar`.
 *       GM-15 T11 (REQ-EME-3 B): na mesma âncora (REQ + task) o orquestrador propõe no máximo 2 vezes que a Sombra rejeita; a 3ª recusa. `--origem sombra`
 *       grava a proposta que a Sombra redigiu, só depois da 2ª rejeição e com `sombra.julga_emendas` em origin; `--origem dono` é rc 2.
 *   loop.mjs emenda julgar <seq> <aprovar|rejeitar>   origem `sombra`: recusa sem `sombra.julga_emendas: true` em `origin/HEAD` (o config local não conta)
 *   loop.mjs emenda aplicar <seq>   (GM-14 T54, emenda 54) grava `spec.aplicada {seq, spec, sha256_antes, sha256_depois}` depois que o texto aprovado da emenda foi aplicado na spec:
 *       só seq com `spec.emendada`, 1 vez por seq; nenhum sha por argumento (antes = ponta da cadeia do diário, depois = sha do arquivo em disco); arquivo igual à ponta ⇒ `nada_a_aplicar`
 *   loop.mjs liberar <task> --origem sombra --hash <h> [--abordagem-nova <texto>]   (GM-14 T36, FIEL-15; GM-15 T36, emendas 22 e 24) a Sombra tira a task do teto, SEM limite numérico de liberações; exige
 *       `sombra.libera_teto: true` em `origin/HEAD` (mesma leitura de `julga_emendas`), task `no_teto`, `<h>` = hash da PERGUNTA DE LIBERAÇÃO da task
 *       (`sombra.mjs perguntar --task <t> --libera-teto`) com `decisao.sombra` vigente `libera: true`, sem `fora_da_regra`, depois do veredito do teto na
 *       ordem do diário (a do teto ATUAL: decisão de ciclo anterior não reusa), com brief e resposta no disco. Progresso MEDIDO (`progressoDaTask`): sem progresso a liberação só vale com
 *       `--abordagem-nova` (1ª linha, até 500 caracteres, gravada em `abordagem_nova`); o 1º teto da task dispensa. Freios (`freioDaLiberacao`): 2 abordagens novas sem convergir ⇒ `abordagens_esgotadas`;
 *       tempo ou tokens acima do limite de orçamento (`freioDaLiberacao`) das integradas ⇒ `orcamento_estourado`. Recusa: `libera_teto_desligado`, `abordagens_esgotadas`, `sombra_recusou` (GM-23 T3: a Sombra recusou e nada mudou depois), `orcamento_estourado`, `fora_do_teto`, `hash_invalido`,
 *       `sem_progresso_sem_abordagem`, `sombra_nao_liberou` (decisão íntegra com `libera` ausente ou false; GM-14 T39) (e `relogio_do_diario`); nada gravado. `--origem` só aceita `sombra` (uso, rc 2): `dono` sai só de `liberarTeto`.
 *   loop.mjs adiar|cortar <task> --motivo <t> --origem sombra --fonte <f>   (GM-15 T6, REQ-ENT-2) grava `task.fora {task, como: adiada|cortada, motivo, origem, fonte}`; exige
 *       `sombra.julga_emendas: true` em `origin/HEAD` (o config local não conta) e `foraPermitido` do núcleo (task não integrada, sem agente em voo, todo dependente já fora; recusa com a lista
 *       em `dependentes`). `--origem dono` (ou outra) é uso, rc 2: o dono sai só de `foraDono`/`reabrirDono`, exportadas e fora de `ESPEC`.
 *   loop.mjs reabrir <task> [--origem sombra --fonte <f>]   sem `--origem` segue `retomada`; `--origem sombra` exige `--fonte` e `julga_emendas` em origin e devolve a task de fora a `pendente` (rodada 0)
 *   loop.mjs aprendizado <E|A> <D|M> --regra --entra-em [--gatilho --eventos --fonte --numero --substitui] | aprendizado nada --gatilho --motivo | aprendizados [--para <destino>]
 *       (GM-13 T8; contrato e ordem de recusa em `loop-aprendizado.mjs`; `aprendizados` não exige entrega na branch).
 *   loop.mjs anotar --tipo <ideia|desvio|assunto|duvida|pendencia> --texto <t> [--entrega <ID>] [--sessao <id>] [--opcao <r>]…   (GM-14 REQ-DIA-2; sem plano)
 *   loop.mjs anotar --fechar <sessao>:<seq>   (GM-15 T35 r.10: fecha só a pendência aberta escrita pelo orquestrador; item do dono recusa)
 *   loop.mjs anotar --tipo duvida --categoria <c> [--task <T>] --texto <t> --opcao <r> --opcao <r>   (GM-31 T6, REQ-FIL-1) grava `duvida.aberta`; `tecnica` exige `--task` (a Sombra precisa da âncora);
 *       sem `--categoria` segue a nota de sempre, com `aviso`, e a dúvida é do dono. Categoria fora da lista, `--task` sem `--categoria` e `tecnica` sem `--task` são uso (rc 2).
 *   loop.mjs fila listar [--vivos <n>] | fila resolver <sessao>:<seq> --resultado <t>   (GM-31 T6; `loop-fila.mjs`) a fila do orquestrador: `listar` traz `{itens, revisao}`; `resolver` fecha só item do orquestrador.
 *       O subcomando vem primeiro (`lerArgs`): flag antes dele é uso, rc 2. `proxima` traz `resolver {itens, junto}` quando há item do orquestrador ou da Sombra (`comFila`).
 *       grava `nota` (forma da T1) e devolve `{ok, evento:{tipo:'nota', dados}, entrega, sessao}`; entrega = `--entrega`, senão a da branch, senão `_sem-id`.
 *   todos aceitam --entrega <GM-10> (senão vem da branch); os que gravam aceitam --sessao <id> (padrão `loop`).
 *
 * CONTRATO DE FALHA. Saída é UMA linha de JSON em stdout, sempre com `ok`; falha traz `erro` (código) e `mensagem`.
 * Dado ausente, corrompido ou ferramenta falhando nunca vira sucesso; rc 0 só com o efeito feito. Uso errado sai 2.
 *
 * QUEM GRAVA NO DIÁRIO. Só `iniciar` (task.iniciada), `concluir` (task.concluida), `veredito` (review.veredito),
 * `desvio`, `descoberta`, `emenda propor` (emenda.proposta), `emenda aplicar` (spec.aplicada, T54) e `emenda julgar` (spec.emendada ou emenda.rejeitada, origem `sombra`; a origem `dono` sai só de
 * `julgarEmendaDono`, que o hook `emenda-dono.mjs` chama), `reabrir` (task.reaberta, origem `retomada`, ou `sombra` com `--fonte` e `de: fora`: nenhum argumento produz `dono`; `adiar`/`cortar` gravam `task.fora`, origem `sombra`, e o `dono` delas sai só de `foraDono`; `dono` sai só de `liberarTeto`, que o hook do comando humano `/gabarito-mestre:liberar` chama),
 * `liberar` (task.reaberta, SÓ origem `sombra` com o `hash` da decisão; GM-14 T36), `integrar` (task.integrada),
 * `ci` (ci.resultado), `parar` (loop.parar) e `anotar` (nota, GM-14: sem plano, sem tabela de transições; confere só a forma, o canário e a legibilidade do diário). `concluir` e `integrar` gravam o `sha`. `abrir` não grava no diário (grava o nome da base em `branch.<branch>.gabaritoBase` e o sha dela em `branch.<branch>.gabaritoBaseSha`)
 * e é idempotente: worktree registrada com HEAD na branch da task devolve o mesmo resultado com `ja_aberta: true`; qualquer outro estado recusa. Todo evento de task é conferido contra `TRANSICOES` ANTES de gravar:
 * o CLI nunca produz um diário que o núcleo recuse.
 *
 * LIMITES DECLARADOS (E3). (1) Com `sombra.julga_emendas: true` o orquestrador pode julgar a própria proposta com origem `sombra` sem consultar a
 * Sombra: nada liga o julgamento a uma `decisao.sombra`; a opção é do dono, em origin. (2) A regra (4) de `proximaAcao` conta todo `ci.resultado`
 * (homolog e PR juntos): o lado é o seguro, para mais cedo. (3) Dois `emenda propor` simultâneos validam fora do lock; o `proposta_seq` devolvido é
 * sempre o da própria linha. (4) O aviso de emenda depende de "posterior" entre sessões: relógio atrasado no julgamento cala o aviso (falso negativo).
 * (5) GM-14 T36 (furo 2): com `sombra.libera_teto: true` quem grava a prova é o orquestrador (`sombra.mjs registrar` transcreve a resposta da Sombra,
 * limite (1) de `sombra.mjs`): `liberar` exige a pergunta de liberação da task (hash recalculado aqui), a `sombra.consulta` dela, o brief e a resposta no
 * disco com o sha do texto e `libera: true` vigente; o que NÃO fecha é o orquestrador escrever ele mesmo a resposta "libera" sem ter despachado a Sombra.
 * A opção é do dono, em origin; o registro e o painel mostram cada liberação como "a Sombra liberou a <task>". (6) GM-14 T36 (furo 7): nada
 * distingue, no CLI, o orquestrador de um subagent que rode `loop.mjs liberar` (sem `agent_id` na borda, mesmo nível do Q14 de `liberar-teto.mjs`);
 * o teto de 1 liberação por task e a ordem (só a 1ª) limitam o dano a um ciclo a mais, visível.
 *
 * Tudo que toca git vai por `execFileSync` com argv, sem shell. Nada é apagado por outro meio que `git worktree remove`
 * sem `--force`, `git branch -d` do que `abrir` acabou de criar, o `.tmp-gabarito` da própria worktree e a pasta da entrega em `.harness/worktrees` que ficou vazia (`rmdir`).
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { ehEntrypoint } from '../lib/cli.mjs';
import { idPadraoDe, lerBaseDaEntrega, lerConfigOrigin, resolverModelo } from '../lib/config.mjs';
import { acharWorktree, caminhoDaWorktree, checkoutParaEscrever, checkoutParaLer, definirPrazoGit, dirDoPlano, esquecerWorktrees as esquecerLista, provarCheckout, worktreesDe } from '../lib/base-entrega.mjs';
import { PADROES } from '../lib/git.mjs';
import { comPrazoGit } from '../lib/prazo-git.mjs';
import { rapidosDaConfig, rodarRapidos, tetosDoAmbiente } from '../lib/rapidos.mjs';
import { aprendizadosVigentes, paraDestino } from '../dist/aprendizado.js';
import * as diario from '../dist/diario.js';
import { daAncora, escopoDaTask, fecharJulgamentos, pontaDaSpec, projetarEmendas, quemRedigeNaAncora, rotuloDaAncora, SESSAO_EMENDAS, shaAceito, validarAplicacao, validarJulgamento, validarProposta } from '../dist/emenda.js';
import { lerConfigEntrega, politicaEfetiva, resolverBaseEntrega } from '../dist/entrega.js';
import { comFila, donaIlegivelDa, operacaoAberta, reancorarEmendas } from '../dist/fila.js';
import { CATEGORIAS, CATEGORIAS_DE_ACHADO, CATEGORIAS_POR_VEREDITO_MAX, formaInvalida, formaNaGravacao, ID_PERGUNTA_RE, MOTIVOS_REENTREGA, NEGACAO_MAX, REQ_RE } from '../dist/formas.js';
import { itemSemFonte, loteDoDono, pendenciaAberta } from '../dist/depende.js';
import { acaoDespachavel, contendaDeTask, entregasEmContenda } from '../dist/painel.js';
import { EM_VOO, estadoDe, foraPermitido, freioDaLiberacao, orfaComRetomadaGasta, ordenar, podeIntegrar, progressoMedido, proximaAcao, reprovacoesDaTask, soAlheia, sombraDecideOTeto, TIPOS_DE_TASK, TRANSICOES, tasksCongeladas, tasksIntegradas } from '../dist/loop.js';
import { lerLeitura, leiturasDepoisDoClear, leituraPropria, noTeto, pousoAceitoSemMod, X_NUNCA } from '../dist/pouso-pendente.js';
import { lerContextoDeOrigin, textoBaseAlta } from '../dist/limite-contexto.js';
import { contextoDaDecisao, lerX, pedidoDeClear } from '../dist/pouso.js';
import { temOnboarding, textoOrigemCapacidade } from './cartao-sessao.mjs';
import { workspacesForaDaWorktree } from './harness-doctor.mjs';
import { lerCapacidade } from './capacidade.mjs';
import { normalizarCaminho, validarPlano } from '../dist/plano.js';
import { hashPergunta, projetarDecisoes, textoAncora, trechoDoReq } from '../dist/sombra.js';
import { vigentes } from '../dist/diario-puro.js';
import { entregaPublicada, SESSAO_QUALQUER } from '../dist/guarda.js';
import { coberturaDoOrquestrador } from '../dist/painel-equipe.js';
import { encerramentoDe, idDaBranch } from '../dist/trilha.js';
import { avaliar } from './gate-task.mjs';
import { conferirExecutavel, dentroDoEscopo, escopo, linhaDoProblema } from './plano-executavel.mjs';
import * as loopAprendizado from './loop-aprendizado.mjs';
import * as loopFila from './loop-fila.mjs';
import * as loopDono from './loop-dono.mjs';
import * as loopEspera from './loop-espera.mjs';
import * as loopIntegrar from './loop-integrar.mjs';
import * as loopMetricas from './loop-metricas.mjs';
import * as loopMutacoes from './loop-mutacoes.mjs';
import { antigaDeOutraEntrega, causaDoGit } from './loop-mutacoes.mjs';
import { refs as comandoRefs, avisoSemOriginHead, comandoRefsPreparar, MOTIVO_SEM_ORIGIN_HEAD } from './loop-refs.mjs';
import * as loopRecibo from './loop-recibo.mjs';
import * as loopRecurso from './loop-recurso.mjs';
import * as loopVeredito from './loop-veredito.mjs';
import { exigirPosse, rodarProcesso, sessao as comandoSessao, vaga as comandoVaga } from './loop-vaga.mjs';
import { clonar, nomeBanco, soltar, validarDb } from './db-template.mjs';

/** Subcomandos do aprendizado, do pouso e do registro: implementados em `loop-aprendizado.mjs` com dependências injetadas. */
const CMDS_E5 = ['aprendizado', 'aprendizados', 'pousar', 'registro'];
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
const ENTREGA_RE = /^[A-Z]+-\d+$/;
const SESSAO_RE = /^[A-Za-z0-9._-]{1,128}$/;
const NUM_RE = /^(0|[1-9]\d{0,14})$/;
const PAPEIS = ['implementador', 'revisor', 'correcao'];
const MODELOS_INICIAR = ['haiku', 'sonnet', 'opus', 'fable'];
const MOTIVOS = ['teto_rodadas', 'ci_vermelho', 'teto_tokens', 'sem_pouso', 'sem_progresso', 'diario_invalido', 'nao_conseguiu', 'smoke', 'rollback', 'janela_ausente', 'bloqueio_guarda'];
/** GM-23 T9 (REQ-PLN-1, DT5): `[` e `]` são caminho literal (`app/s/[slug]/page.tsx`); glob é só `* ? { }`. Todo leitor de `arquivos` compara o texto, sem semântica de glob. */
const GLOB = /[*?{}]/;
const TMP = '.tmp-gabarito';
const X_PADRAO = 50;
const CAUSAS = ['regra_negocio', 'tecnica'];
const TEXTO_MAX = 2000;
const DIFF_MAX = 4000;
const ARQUIVOS_MAX = 50;
const DADOS_MAX = 12000;
/** Tamanho máximo do texto de `--abordagem-nova` (GM-15 T36). */
const ABORDAGEM_MAX_CHARS = 500; // = ABORDAGEM_NOVA_MAX de formas.ts (a forma do evento)
const SEQ_RE = /^[1-9]\d{0,8}$/;
const SINAIS_NEUTROS = { slots: 1, percent: null, x: X_PADRAO, pausado: false, vivos: 0, tokens: null, tetoTokens: null, podePousar: false };
const GIT_REDIRECIONA = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_COMMON_DIR', 'GIT_NAMESPACE'];

/** Falha com código: vira `{ok:false, erro, mensagem, ...extra}` e rc 1 (ou 2 para uso). */
export class Falha extends Error {
  constructor(erro, mensagem, extra = {}, rc = 1) {
    super(mensagem);
    this.erro = erro;
    this.extra = extra;
    this.rc = rc;
  }
}

/**
 * GM-14 T48 (emenda 43, FIEL-1 b/c, REQ-DIA-1): entrega PUBLICADA (a regra única `entregaPublicada` de `dist/guarda.js`, a mesma do painel, da guarda,
 * do cartão e do Stop) não recebe `task.*`, `sessao.*` nem `loop.parar`: o comando recusa ANTES de qualquer efeito (merge, achados movidos, evento).
 * `_sem-id` nunca é publicada. Os tipos vedados valem também dentro de `gravar` (os módulos que o recebem por injeção, como o `pousar`).
 */
function recusarSePublicada(c) {
  // Sem `--sessao` o loop grava como `loop` (iniciar, concluir, veredito, integrar, parar, reabrir, liberar: a skill só passa `--sessao` em proxima/pousar/anotar)
  // e não sabe qual conversa o dono ligou à entrega: depois da resposta do dono (FIEL-1 b, spec:90) o loop NÃO trava. `--sessao` explícito vale como veio.
  if (c.entrega === '_sem-id' || !entregaPublicada(c.raiz, c.entrega, c.sessao === 'loop' ? SESSAO_QUALQUER : c.sessao)) return;
  throw new Falha('entrega_publicada', `a entrega ${c.entrega} já está publicada (PR mergeado, sem outro aberto): task, sessão e parar não gravam nela; nada foi feito`);
}
const TIPO_VEDADO_EM_PUBLICADA = (tipo) => TIPOS_DE_TASK.includes(tipo) || tipo.startsWith('sessao.') || tipo.startsWith('guarda.') || tipo === 'operacao.destrutiva' || tipo === 'loop.parar';
const COMANDOS_VEDADOS_EM_PUBLICADA = new Set(['parar', 'iniciar', 'concluir', 'bloqueio', 'veredito', 'integrar', 'reabrir', 'liberar', 'adiar', 'cortar', 'pousar']);

// ─────────────────────────────────────────────────────────────── git

function ambienteGit() {
  const env = { ...process.env };
  for (const k of GIT_REDIRECIONA) delete env[k];
  return env;
}

/** `git -C cwd <args>`; stdout com trim. Lança `Error` com `.saida` (primeira linha útil de stderr). */
function git(cwd, ...args) { return gitComEntrada(cwd, undefined, ...args); }

function gitComEntrada(cwd, input, ...args) {
  try {
    return comPrazoGit((prazo) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', input, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], env: ambienteGit(), maxBuffer: 64 * 1024 * 1024, ...prazo }), { soOrcamento: true }).trim();
  } catch (e) {
    const texto = String(e.stderr ?? '').trim() || String(e.stdout ?? '').trim() || e.message;
    const erro = new Error(texto.split('\n').filter(Boolean).slice(-3).join(' / '));
    erro.saida = texto;
    // GM-28 T4 (REQ-MIU-1): `code` em texto (ENOENT, EACCES, ETIMEDOUT…) é o git que NÃO executou; o git que executa e recusa traz `status` e nenhum `code`.
    if (typeof e.code === 'string') erro.codigo = e.code;
    throw erro;
  }
}

const GIT_NAO_E_REPOSITORIO = /not a git repository/i;
const CAUSA_DO_GIT_MAX = 240;

/**
 * GM-28 T4 (REQ-MIU-1): o erro de `git` é "pasta que não é repositório"? Só o git que EXECUTOU e disse "not a git repository" (o executável ausente nunca é). A mensagem do git sai no idioma
 * do dono: sem a frase em inglês, 1 sonda igual com `LC_ALL=C` confere (uma chamada a mais, só no caminho da falha); a sonda que passa ou que falha por outro motivo não prova pasta fora de repositório.
 * (O git que não executa, com `codigo`, não tem stderr: a sonda falha igual e responde `false`.)
 */
function gitDisseNaoERepositorio(cwd, e) {
  if (GIT_NAO_E_REPOSITORIO.test(e.saida ?? '')) return true;
  try {
    comPrazoGit((prazo) => execFileSync('git', ['-C', cwd, 'rev-parse', '--git-dir'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...ambienteGit(), LC_ALL: 'C', LANGUAGE: 'C' }, ...prazo }), { soOrcamento: true });
    return false;
  } catch (e2) {
    return GIT_NAO_E_REPOSITORIO.test(String(e2.stderr ?? ''));
  }
}

/**
 * GM-28 T4 (REQ-MIU-1): a `Falha` de uma leitura do repositório que não deu. Pasta que não é repositório ⇒ `fora_de_repo` (a mensagem de sempre, `${texto} (${erro.message})`); o git que não executa ou que sai
 * sem "not a git repository" (licença do Xcode, executável ausente, dono suspeito) ⇒ `git_indisponivel`: a causa lida do stderr em 1 linha e a saída (o comando que conserta, ou o git direto no PATH).
 */
function falhaDeRepositorio(cwd, e, texto) {
  // A pasta de onde o comando roda foi apagada (a worktree já fechada): o git não "recusou", a pasta não existe, e não há comando que a conserte.
  if (typeof cwd === 'string' && !existsSync(cwd)) return new Falha('fora_de_repo', `${texto}: a pasta ${cwd} não existe (apagada, talvez a worktree em que este comando rodava já foi fechada); entre numa pasta que existe, como a raiz do repositório, e repita`);
  if (gitDisseNaoERepositorio(cwd, e)) return new Falha('fora_de_repo', `${texto} (${e.message})`);
  const ausente = e.codigo === 'ENOENT';
  const linha = String(e.saida ?? '').replace(/\s+/g, ' ').trim();
  const causa = ausente ? 'o git não está no PATH' : e.codigo !== undefined ? `o git não executou (${e.codigo})` : linha.length > CAUSA_DO_GIT_MAX ? `${linha.slice(0, CAUSA_DO_GIT_MAX)}…` : linha;
  const comando = /sudo\s+xcodebuild\s+-license/.exec(linha)?.[0];
  const saida = ausente ? 'instale o git ou ponha o diretório dele no PATH'
    : comando !== undefined ? `rode "${comando}" num terminal e aceite a licença, ou ponha no PATH um git que rode`
    : 'rode o comando que a causa indica';
  const verbo = e.codigo !== undefined || comando !== undefined ? 'não roda' : 'recusou';
  return new Falha('git_indisponivel', `o git ${verbo} (${causa}); saída: ${saida}; nada foi feito`);
}

const gitOk = (cwd, ...args) => {
  try { git(cwd, ...args); return { ok: true }; } catch (e) { return { ok: false, motivo: e.message }; }
};

/** Raiz da worktree PRINCIPAL, de qualquer worktree do repositório (`--git-common-dir`). */
export function raizPrincipal(cwd) {
  let comum;
  try {
    comum = git(cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir');
  } catch (e) {
    throw falhaDeRepositorio(cwd, e, 'não é um repositório git');
  }
  const real = realpathSync(comum);
  if (basename(real) !== '.git') throw new Falha('repo_nao_suportado', `git-common-dir inesperado (${real}): só repositório com worktree principal em <raiz>/.git`);
  return dirname(real);
}

/**
 * GM-14 T38 (DP-3 aj. 4): raiz do checkout DA SESSÃO (`git rev-parse --show-toplevel` do `cwd`, por `realpath`). A spec se lê daqui
 * (`lerSpecs`, `shaDaSpec`/`lerSpec`, `aprovarSpec`, REQ na spec), como `painel.mjs medir`; o diário segue na raiz principal (`raizPrincipal`).
 * Um leitor numa raiz e outro noutra daria "mudou depois" falso. Fora de repositório ⇒ `Falha('fora_de_repo')`.
 */
export function checkoutDaSessao(cwd) {
  let topo;
  try {
    topo = git(cwd, 'rev-parse', '--show-toplevel');
  } catch (e) {
    throw falhaDeRepositorio(cwd, e, 'não é um checkout git');
  }
  return realpathSync(topo);
}

// ─────────────────────────────────────────────────────────────── entrada

/** Tabela de comandos do CLI (posicionais, flags, obrigatórias). Exportada só para o teste varrer todo subcomando (GM-15 T6, condição 1). */
const ESPEC = {
  proxima: { pos: 0, flags: ['entrega', 'vivos', 'sessao'] },
  abrir: { pos: 1, flags: ['entrega'] },
  fechar: { pos: 1, flags: ['entrega'] },
  integrar: { pos: 1, flags: ['entrega', 'sessao'] },
  iniciar: { pos: 2, flags: ['entrega', 'sessao', 'modelo', 'executor', 'motivo'] },
  concluir: { pos: 1, flags: ['entrega', 'sessao', 'motivo'] },
  // GM-23 T5 (REQ-TETO-4, S17): a regra de segurança barrou o agente em voo; `--negacao` é o texto da recusa (1 linha)
  bloqueio: { pos: 1, flags: ['entrega', 'sessao', 'negacao'], obrig: ['negacao'] },
  reabrir: { pos: 1, flags: ['entrega', 'sessao', 'origem', 'fonte'] },
  // GM-15 T6 (REQ-ENT-2): só a Sombra, com fonte; `--origem dono` é uso (rc 2). O dono sai só de `foraDono` e `reabrirDono`, fora de `ESPEC`.
  adiar: { pos: 1, flags: ['entrega', 'sessao', 'motivo', 'origem', 'fonte'], obrig: ['motivo', 'origem', 'fonte'] },
  cortar: { pos: 1, flags: ['entrega', 'sessao', 'motivo', 'origem', 'fonte'], obrig: ['motivo', 'origem', 'fonte'] },
  liberar: { pos: 1, flags: ['entrega', 'sessao', 'origem', 'hash', 'abordagem-nova'], obrig: ['origem', 'hash'] },
  veredito: { pos: 5, flags: ['entrega', 'sessao', 'categorias'] },
  parar: { pos: 1, flags: ['entrega', 'sessao'] },
  ci: { pos: 1, flags: ['entrega', 'sessao', 'alvo'] },
  desvio: { pos: 1, flags: ['entrega', 'sessao', 'req', 'evidencia', 'arquivos', 'causa'], obrig: ['req', 'evidencia', 'arquivos', 'causa'] },
  descoberta: { pos: 0, flags: ['entrega', 'sessao', 'evidencia', 'causa'], obrig: ['evidencia', 'causa'] },
  // E5a (GM-13): `aprendizado` confere os posicionais e as flags por tipo em `loop-aprendizado.mjs` (uso, rc 2); `aprendizados` lê a árvore, sem entrega (T8).
  aprendizado: { pos: null, flags: ['entrega', 'sessao', 'regra', 'entra-em', 'gatilho', 'eventos', 'fonte', 'numero', 'substitui', 'motivo'] },
  aprendizados: { pos: 0, flags: ['para', 'exportar'], semValor: ['exportar'] },
  pousar: { pos: null, flags: ['entrega', 'sessao'] },
  // GM-26 T5 (REQ-POU-1): o registro da conversa antes do /clear; `--texto <t>` OU `--nada`. Fora de COMANDOS_VEDADOS_EM_PUBLICADA (não é evento de task nem de sessão: a recusa travaria a conversa suja depois de um /clear).
  decidido: { pos: 0, flags: ['entrega', 'sessao', 'texto', 'nada'], semValor: ['nada'] },
  registro: { pos: null, flags: ['entrega', 'sessao'] },
  emenda: { pos: null, flags: ['entrega', 'sessao', 'req', 'task', 'diff', 'fato', 'alternativa', 'evidencia', 'causa', 'arquivos', 'origem'] },
  // GM-31 T6 (REQ-FIL-1): a fila do orquestrador. `subs`: o 1º argumento é um destes (a outra ponta da regra da guarda, que nega a família inteira a subagent).
  fila: { pos: null, subs: ['listar', 'resolver'], flags: ['entrega', 'sessao', 'resultado', 'vivos'] },
  // GM-31 T7 (REQ-SES-1): a vaga e a sessão. Sem `--sessao`: a regente é a sessão do ambiente, nunca a da flag (flag fora da lista é uso, rc 2; o módulo a recusa também).
  // `--entrega` de `sessao abrir` é a entrega que será aberta; o evento vai sempre à entrega da branch da regente (por isso `vaga` não tem `--entrega`).
  vaga: { pos: null, subs: ['registrar', 'listar'], flags: ['raiz', 'recursos', 'mcp'] },
  sessao: { pos: null, subs: ['abrir', 'mostrar', 'recuperar', 'fechar', 'assumir'], flags: ['entrega', 'assunto'] },
  // GM-27 T5 (REQ-SEG-2): `refs preparar` cria só a ref de origem que falta (`loop-refs.mjs`). Os outros 5 comandos nascem ligados ao despacho e respondem `nao_implementado` (rc 1, nada gravado) até
  // o módulo deles ser preenchido: `assumir` (T33, `loop-dono.mjs`), `mutar` e `mutacoes` (T15, `loop-mutacoes.mjs`), `recurso` (T11, `loop-recurso.mjs`), `esperar` (T17, `loop-espera.mjs`). A forma de cada um é a do módulo.
  refs: { pos: null, subs: ['preparar'], flags: [] },
  assumir: { pos: 1, flags: ['entrega', 'sessao'] },
  mutar: { pos: null, flags: ['entrega', 'sessao', 'arquivo'] },
  mutacoes: { pos: 1, flags: ['entrega', 'sessao', 'de'] },
  recurso: { pos: null, subs: ['limpar'], flags: ['entrega', 'sessao'] },
  esperar: { pos: 0, flags: ['entrega', 'sessao', 'motivo', 'ref', 'ate', 'task', 'encerrar', 'decisao'] },
  // GM-33 T23 (REQ-CTX-1): `recibo --de <json>` valida o recibo do papel e imprime o texto (não grava nada); com `--mensagem`, a mensagem de até 400 caracteres (só do orquestrador, pela guarda). A forma é a do módulo.
  recibo: { pos: 0, flags: ['de', 'mensagem'], semValor: ['mensagem'] },
  // GM-28 T1 (REQ-REG-7, REQ-MET-1): o review da entrega (`loop-veredito.mjs`, T9) e as métricas do diário (`loop-metricas.mjs`, T10). Nascem ligados ao despacho e respondem `nao_implementado` (rc 1, nada
  // gravado, sem pedir entrega nem plano) até o módulo de cada um ser preenchido. O despacho confere só os posicionais (1: APROVADO|REPROVADO; metricas: nenhum) e as flags da lista; o valor de cada flag é do módulo. `--json` não leva valor.
  'veredito-entrega': { pos: 1, flags: ['entrega', 'sessao', 'sha', 'rodada', 'blocker', 'major', 'relatorio'] },
  metricas: { pos: 0, flags: ['entrega', 'json'], semValor: ['json'] },
};
/** Comandos que desviam antes de `contexto` e `carregarPlano`: o módulo recebe `deps` e confere a forma. */
const CMDS_DE_MODULO = ['refs', 'assumir', 'mutar', 'mutacoes', 'recurso', 'esperar', 'recibo', 'veredito-entrega', 'metricas'];
export const ESPEC_DO_CLI = ESPEC;

/** Argumentos estritos. Flag desconhecida, sem valor ou repetida e posicional a mais ou a menos é uso (rc 2). */
function lerArgs(argv) {
  const [cmd, ...resto] = argv;
  const uso = 'uso: loop.mjs proxima | abrir|fechar|integrar|concluir|reabrir <task> | reabrir <task> --origem sombra --fonte <f> | adiar|cortar <task> --motivo <t> --origem sombra --fonte <f> | liberar <task> --origem sombra --hash <h> | concluir <task> --motivo <gate|sombra|dono> | bloqueio <task> --negacao <texto> | iniciar <task> <papel> [--modelo <haiku|sonnet|opus|fable>] [--executor orquestrador --motivo <t>] | veredito <task> <APROVADO|REPROVADO> <rodada> <blocker> <major> [--categorias <a,b,…>] | parar <motivo> | ci <verde|vermelho> [--alvo homolog] | desvio <task> --req --evidencia --arquivos --causa | descoberta --evidencia --causa | emenda propor [--req] [--task] --diff --fato --alternativa --evidencia --causa [--arquivos] [--origem sombra] | emenda julgar <seq> <aprovar|rejeitar> | emenda aplicar <seq> | aprendizado <E|A> <D|M> --regra --entra-em [--gatilho --eventos --fonte --numero --substitui] | aprendizado nada --gatilho --motivo | aprendizados [--para <destino>] | aprendizados --exportar | pousar | registro | decidido (--texto <t> | --nada) | anotar --tipo <ideia|desvio|assunto|duvida|pendencia> --texto <t> [--opcao <r>]… [--categoria <c> [--task <T>]]  [--entrega GM-10] | fila listar [--vivos <n>] | fila resolver <sessao>:<seq> --resultado <t> | vaga registrar <apelido> --raiz <caminho> [--recursos a,b] [--mcp <arquivo>] | vaga listar | sessao abrir <apelido> --entrega <ID> --assunto <t> | sessao mostrar|recuperar|fechar|assumir <apelido> | refs preparar | assumir <task> | mutar <task> (<nome> | --arquivo <json>) | mutacoes <task> --de <arquivo> | recurso limpar <nome> | esperar --motivo <m> --ref <r> --ate <HH:MM|ISO> [--task <T>] | esperar --encerrar <motivo> [--task <T>] | recibo --de <json> [--mensagem] | veredito-entrega APROVADO|REPROVADO --sha <sha> --rodada <n> --blocker <n> --major <n> --relatorio <arquivo> | metricas [--entrega <ID>] [--json]';
  if (typeof cmd !== 'string' || !Object.hasOwn(ESPEC, cmd)) throw new Falha('uso', `comando desconhecido ou ausente. ${uso}`, {}, 2);
  const esp = ESPEC[cmd];
  // GM-31 T6: o subcomando vem antes de qualquer flag. `fila --resultado x resolver s:1` é uso (rc 2) e nada é lido nem gravado: a guarda vê o subcomando logo depois do comando.
  if (esp.subs !== undefined && !esp.subs.includes(resto[0])) throw new Falha('uso', `${cmd} espera o subcomando primeiro (${esp.subs.join(' | ')}), antes de qualquer flag. ${uso}`, {}, 2);
  const pos = [];
  const flags = {};
  for (let i = 0; i < resto.length; i++) {
    const a = resto[i];
    if (a.startsWith('--')) {
      const nome = a.slice(2);
      if (!esp.flags.includes(nome)) throw new Falha('uso', `argumento desconhecido para ${cmd}: ${a}. ${uso}`, {}, 2);
      if (esp.semValor?.includes(nome)) { if (Object.hasOwn(flags, nome)) throw new Falha('uso', `${a} repetido. ${uso}`, {}, 2); flags[nome] = true; continue; }
      const v = resto[i + 1];
      if (v === undefined || v.startsWith('--')) throw new Falha('uso', `${a} sem valor. ${uso}`, {}, 2);
      if (Object.hasOwn(flags, nome)) throw new Falha('uso', `${a} repetido. ${uso}`, {}, 2);
      flags[nome] = v;
      i++;
    } else {
      pos.push(a);
    }
  }
  if (cmd === 'emenda') {
    const sub = pos[0];
    const propor = sub === 'propor' && pos.length === 1;
    const julgar = sub === 'julgar' && pos.length === 3;
    // T54: `aplicar <seq>` não aceita sha por argumento: o `sha256_depois` é o do arquivo em disco e o `sha256_antes` é a ponta da cadeia do diário.
    const aplicar = sub === 'aplicar' && pos.length === 2;
    if (!propor && !julgar && !aplicar) throw new Falha('uso', `emenda espera \`propor\`, \`julgar <seq> <aprovar|rejeitar>\` ou \`aplicar <seq>\`. ${uso}`, {}, 2);
    const obrig = propor ? ['diff', 'fato', 'alternativa', 'evidencia', 'causa'] : [];
    const permitidas = propor ? esp.flags : ['entrega', 'sessao'];
    const fora = Object.keys(flags).find((n) => !permitidas.includes(n));
    if (fora !== undefined) throw new Falha('uso', `--${fora} não vale para emenda ${sub}. ${uso}`, {}, 2);
    const falta = obrig.find((n) => !Object.hasOwn(flags, n));
    if (falta !== undefined) throw new Falha('uso', `emenda propor exige --${falta}. ${uso}`, {}, 2);
    // GM-23 T6 (REQ-EME-1, S3): `--req` é opcional, mas a âncora precisa de um dos dois; sem `--req`, `--task` (task sem `reqs`: o validador confere)
    if (propor && !Object.hasOwn(flags, 'req') && !Object.hasOwn(flags, 'task')) throw new Falha('uso', `emenda propor exige --req ou --task (sem --req a âncora é a task, só de task sem \`reqs\`). ${uso}`, {}, 2);
    return { cmd, pos, flags };
  }
  if (esp.pos !== null && pos.length !== esp.pos) throw new Falha('uso', `${cmd} espera ${esp.pos} argumento(s) posicional(is), veio ${pos.length}. ${uso}`, {}, 2);
  const falta = (esp.obrig ?? []).find((n) => !Object.hasOwn(flags, n));
  if (falta !== undefined) throw new Falha('uso', `${cmd} exige --${falta}. ${uso}`, falta === 'fonte' ? semFonte(cmd, pos[0], flags) : {}, 2);
  return { cmd, pos, flags };
}

/**
 * GM-15 T13 (review T6 r1 P9, REQ-ENT-2): a Sombra sem fonte para adiar, cortar ou reabrir é recusada e vira item do dono (Sombra sem fonte ⇒ dono):
 * a recusa leva `item_do_dono` com o comando humano (`itemSemFonte`), para o orquestrador levar ao dono; nada é gravado. Sem `--origem sombra` não é a Sombra.
 */
function semFonte(cmd, task, flags) {
  return flags.origem === 'sombra' && ['adiar', 'cortar', 'reabrir'].includes(cmd) ? { item_do_dono: itemSemFonte(cmd, task) } : {};
}

// ─────────────────────────────────────────────────────────────── formas de desvio, descoberta e emenda

function causaDe(v) {
  if (!CAUSAS.includes(v)) throw new Falha('argumento_invalido', `--causa ${JSON.stringify(v)}: esperado ${CAUSAS.join(' ou ')}`);
  return v;
}

/** Texto obrigatório não vazio (depois de `trim`): `{[nome]: texto}`. Tamanho e canário vêm depois, em `limitarTextos`. */
function textoDe(nome, v) {
  if (typeof v !== 'string' || v.trim() === '') throw new Falha('argumento_invalido', `--${nome} vazio: esperado texto`);
  return { [nome]: v };
}

/** `a,b` ⇒ lista normalizada; `''` ⇒ `[]` (explícito); item vazio ou caminho que escapa ⇒ `caminho_invalido` (o vazio não some em silêncio). */
function listaDeCaminhos(texto, { normalizar = true } = {}) {
  if (texto === '') return [];
  const itens = texto.split(',');
  if (itens.length > ARQUIVOS_MAX) throw new Falha('proposta_longa', `--arquivos tem ${itens.length} itens, máximo ${ARQUIVOS_MAX}`);
  return itens.map((a) => {
    const n = a === '' ? null : normalizarCaminho(a);
    if (n === null) throw new Falha('caminho_invalido', a === '' ? 'caminho inválido: item vazio em --arquivos' : `caminho inválido: ${a}`);
    return normalizar ? n : a;
  });
}

/** Limite de 2.000 por texto e canário em todos, ANTES de qualquer escrita. A mensagem nomeia o campo e o padrão, nunca o valor. */
function limitarTextos(textos) {
  for (const [nome, v] of Object.entries(textos)) {
    if (v.length > TEXTO_MAX && nome !== 'diff' && nome !== 'arquivos') throw new Falha('proposta_longa', `${nome} tem ${v.length} caracteres, máximo ${TEXTO_MAX}; nada foi gravado`);
  }
  for (const [nome, v] of Object.entries(textos)) {
    const padrao = diario.recusaCanario(v);
    if (padrao !== null) throw new Falha('segredo_na_proposta', `${nome} casa o canário de segredo (${padrao}); nada foi gravado`);
  }
}

function limitarDados(dados) {
  const n = JSON.stringify(dados).length;
  if (n > DADOS_MAX) throw new Falha('proposta_longa', `a proposta tem ${n} caracteres serializados, máximo ${DADOS_MAX}; nada foi gravado`);
}

/** Forma de `emenda propor|julgar`: tudo que vira `dados`, conferido antes de qualquer leitura ou efeito. */
function formaEmenda(pos, flags) {
  if (flags.entrega !== undefined && !ENTREGA_RE.test(flags.entrega)) throw new Falha('entrega_invalida', `--entrega "${flags.entrega}" fora da forma ${ENTREGA_RE}`);
  if (flags.sessao !== undefined && !SESSAO_RE.test(flags.sessao)) throw new Falha('argumento_invalido', `--sessao fora da forma ${SESSAO_RE}`);
  if (pos[0] === 'aplicar') {
    if (!SEQ_RE.test(pos[1])) throw new Falha('argumento_invalido', `seq ${JSON.stringify(pos[1])}: esperado inteiro >= 1 sem zeros à esquerda (até 9 dígitos)`);
    return { sub: 'aplicar', seq: Number(pos[1]) };
  }
  if (pos[0] === 'julgar') {
    const [, seq, decisao] = pos;
    if (!SEQ_RE.test(seq)) throw new Falha('argumento_invalido', `seq ${JSON.stringify(seq)}: esperado inteiro >= 1 sem zeros à esquerda (até 9 dígitos)`);
    if (decisao !== 'aprovar' && decisao !== 'rejeitar') throw new Falha('argumento_invalido', `decisão ${JSON.stringify(decisao)}: esperado aprovar ou rejeitar`);
    return { sub: 'julgar', seq: Number(seq), decisao };
  }
  if (flags.req !== undefined && !REQ_RE.test(flags.req)) throw new Falha('argumento_invalido', `--req ${JSON.stringify(flags.req)} fora da forma REQ-<ÁREA>-<n>`);
  if (flags.task !== undefined && !ID_RE.test(flags.task)) throw new Falha('argumento_invalido', `--task ${JSON.stringify(flags.task)} fora da forma ${ID_RE}`);
  causaDe(flags.causa);
  for (const nome of ['fato', 'alternativa', 'evidencia']) textoDe(nome, flags[nome]);
  // GM-15 T11: o único valor aceito é `sombra`; nenhum argumento produz `dono` (invariante do CLI)
  if (flags.origem !== undefined && flags.origem !== 'sombra') throw new Falha('uso', `--origem ${JSON.stringify(flags.origem)}: emenda propor só aceita sombra (ou nada)`, {}, 2);
  return { sub: 'propor' };
}

/** `--diff` lido do arquivo: ausente × ilegível distintos; vazio e acima de 4.000 caracteres recusam. */
function lerDiffDe(cwd, arquivo) {
  const abs = resolve(cwd, arquivo);
  let texto;
  try {
    const st = statSync(abs);
    if (!st.isFile()) throw Object.assign(new Error('não é arquivo regular'), { code: 'ENOTFILE' });
    if (st.size > DIFF_MAX * 4) throw new Falha('diff_longo', `o diff tem ${st.size} bytes: mais de ${DIFF_MAX} caracteres; nada foi gravado`);
    texto = readFileSync(abs, 'utf8');
  } catch (e) {
    if (e instanceof Falha) throw e;
    if (e.code === 'ENOENT') throw new Falha('diff_ausente', `${arquivo} não existe`);
    throw new Falha('diff_ilegivel', `${arquivo} ilegível (${e.code ?? e.message})`);
  }
  if (texto.trim() === '') throw new Falha('argumento_invalido', `${arquivo}: diff vazio`);
  if (texto.length > DIFF_MAX) throw new Falha('diff_longo', `o diff tem ${texto.length} caracteres, máximo ${DIFF_MAX}; nada foi gravado`);
  return texto;
}

/** `dados` de `emenda.proposta`, tudo conferido antes do diário (diff, limites, canário, caminhos). */
function prepararProposta(cwd, flags) {
  const diff = lerDiffDe(cwd, flags.diff);
  const arquivos = flags.arquivos === undefined ? undefined : listaDeCaminhos(flags.arquivos, { normalizar: false });
  limitarTextos({ diff, fato: flags.fato, alternativa: flags.alternativa, evidencia: flags.evidencia });
  const dados = {
    ...(flags.req !== undefined ? { req: flags.req } : {}), ...(flags.task !== undefined ? { task: flags.task } : {}), diff, fato: flags.fato, alternativa: flags.alternativa, evidencia: flags.evidencia, causa: flags.causa,
    ...(arquivos !== undefined ? { arquivos } : {}),
    ...(flags.origem === 'sombra' ? { origem: 'sombra' } : {}),
  };
  limitarDados(dados);
  return dados;
}

// ─────────────────────────────────────────────────────────────── entrada (validação)

/** Forma de tudo que vira caminho, branch ou argv: conferida ANTES de qualquer leitura ou efeito. */
function validarForma(cmd, pos, flags) {
  if (flags.entrega !== undefined && !ENTREGA_RE.test(flags.entrega)) throw new Falha('entrega_invalida', `--entrega "${flags.entrega}" fora da forma ${ENTREGA_RE}`);
  if (flags.sessao !== undefined && !SESSAO_RE.test(flags.sessao)) throw new Falha('argumento_invalido', `--sessao fora da forma ${SESSAO_RE}`);
  if (CMDS_E5.includes(cmd)) return {};
  if (cmd === 'proxima') {
    if (flags.vivos !== undefined && !NUM_RE.test(flags.vivos)) throw new Falha('argumento_invalido', `--vivos "${flags.vivos}": esperado inteiro >= 0`);
    return {};
  }
  if (CMDS_DE_MODULO.includes(cmd)) return {}; // a forma de cada um é a do módulo, conferida antes de qualquer efeito
  if (cmd === 'fila') return loopFila.formaDoComando(Falha, pos, flags);
  if (cmd === 'vaga' || cmd === 'sessao') return {}; // a forma de cada subcomando é a do módulo (`loop-vaga.mjs`), conferida antes de qualquer efeito
  if (cmd === 'decidido') {
    // exatamente um: o texto (1 linha, até DECIDIDO_MAX caracteres; a forma de `conversa.decidida` confere) ou `--nada` (não há o que guardar)
    const temTexto = Object.hasOwn(flags, 'texto');
    const temNada = Object.hasOwn(flags, 'nada');
    if (temTexto === temNada) throw new Falha('uso', 'decidido exige --texto <t> ou --nada (um só)', {}, 2);
    if (temNada) return { dados: { nada: true } };
    const texto = typeof flags.texto === 'string' ? flags.texto.replace(/\s+/g, ' ').trim() : '';
    if (texto === '') throw new Falha('argumento_invalido', '--texto vazio: esperado o que a conversa decidiu e ainda não está em arquivo (ou --nada)');
    limitarTextos({ texto });
    return { dados: { texto } };
  }
  if (cmd === 'parar') {
    if (!MOTIVOS.includes(pos[0])) throw new Falha('argumento_invalido', `motivo "${pos[0]}" fora da lista: ${MOTIVOS.join(', ')}`);
    return { motivo: pos[0] };
  }
  if (cmd === 'ci') {
    if (pos[0] !== 'verde' && pos[0] !== 'vermelho') throw new Falha('argumento_invalido', `ci "${pos[0]}": esperado verde ou vermelho`);
    if (flags.alvo !== undefined && flags.alvo !== 'homolog') throw new Falha('argumento_invalido', `--alvo ${JSON.stringify(flags.alvo)}: só \`homolog\` (ou sem a flag)`);
    return { verde: pos[0] === 'verde', ...(flags.alvo !== undefined ? { alvo: flags.alvo } : {}) };
  }
  if (cmd === 'descoberta') return { dados: { ...textoDe('evidencia', flags.evidencia), causa: causaDe(flags.causa) }, textos: { evidencia: flags.evidencia } };
  if (cmd === 'emenda') return formaEmenda(pos, flags);
  const [task] = pos;
  if (typeof task !== 'string' || !ID_RE.test(task)) throw new Falha('id_invalido', `task ${JSON.stringify(task)} fora da forma ${ID_RE}`);
  if (cmd === 'desvio') {
    if (!REQ_RE.test(flags.req)) throw new Falha('argumento_invalido', `--req ${JSON.stringify(flags.req)} fora da forma REQ-<ÁREA>-<n>`);
    const causa = causaDe(flags.causa);
    const evid = textoDe('evidencia', flags.evidencia);
    const arquivos = listaDeCaminhos(flags.arquivos);
    return { task, req: flags.req, dados: { task, req: flags.req, ...evid, arquivos, causa }, textos: { evidencia: flags.evidencia, arquivos: arquivos.join(',') } };
  }
  if (cmd === 'liberar') {
    // GM-14 T36: a origem é só `sombra` (uso, rc 2): nenhum argumento produz `dono`. O hash fora da forma é motivo, não uso (FIEL-15 b).
    if (flags.origem !== 'sombra') throw new Falha('uso', `liberar só aceita --origem sombra (a liberação do dono é o comando /gabarito-mestre:liberar); veio ${JSON.stringify(flags.origem)}`, {}, 2);
    // GM-15 T36 (emenda 22 l.2): `abordagem_nova` opcional (replanejar, dividir a task ou emenda proposta), 1 linha de até 500 caracteres.
    if (Object.hasOwn(flags, 'abordagem-nova')) {
      const a = flags['abordagem-nova'];
      if (typeof a !== 'string' || a.trim() === '' || /[\r\n]/.test(a) || a.length > ABORDAGEM_MAX_CHARS) {
        throw new Falha('argumento_invalido', `--abordagem-nova: esperado 1 linha de texto (1 a ${ABORDAGEM_MAX_CHARS} caracteres), sem quebra de linha`, {}, 2);
      }
    }
    return { task, hash: flags.hash, ...(Object.hasOwn(flags, 'abordagem-nova') ? { abordagem: flags['abordagem-nova'] } : {}) };
  }
  if (cmd === 'adiar' || cmd === 'cortar') {
    // GM-15 T6: a origem é só `sombra` (uso, rc 2): nenhum argumento produz `dono`; a Sombra sempre cita a fonte.
    if (flags.origem !== 'sombra') throw new Falha('uso', `${cmd} só aceita --origem sombra (o dono usa o comando /gabarito-mestre:${cmd}); veio ${JSON.stringify(flags.origem)}`, {}, 2);
    const motivo = textoDe('motivo', flags.motivo);
    if (typeof flags.fonte !== 'string' || flags.fonte.trim() === '') throw new Falha('argumento_invalido', '--fonte vazio: esperado texto', semFonte(cmd, task, flags));
    return { task, como: cmd === 'adiar' ? 'adiada' : 'cortada', ...motivo, fonte: flags.fonte };
  }
  if (cmd === 'reabrir') {
    if (flags.origem === undefined) {
      if (flags.fonte !== undefined) throw new Falha('uso', 'reabrir --fonte só vale com --origem sombra', {}, 2);
      return { task };
    }
    if (flags.origem !== 'sombra') throw new Falha('uso', `reabrir só aceita --origem sombra ou nenhuma, a retomada é o padrão sem flag (o dono usa o comando /gabarito-mestre:reabrir); veio ${JSON.stringify(flags.origem)}`, {}, 2);
    if (flags.fonte === undefined) throw new Falha('uso', 'reabrir --origem sombra exige --fonte (a decisão que a autorizou)', semFonte(cmd, task, flags), 2);
    if (typeof flags.fonte !== 'string' || flags.fonte.trim() === '') throw new Falha('argumento_invalido', '--fonte vazio: esperado texto', semFonte(cmd, task, flags));
    return { task, sombra: true, fonte: flags.fonte };
  }
  if (cmd === 'concluir') {
    // FIEL-8 b6: o motivo da reentrega é forma; fora dos 3 literais recusa antes de abrir plano ou diário.
    if (flags.motivo !== undefined && !MOTIVOS_REENTREGA.includes(flags.motivo)) {
      throw new Falha('argumento_invalido', `--motivo ${JSON.stringify(flags.motivo)}: esperado um de ${MOTIVOS_REENTREGA.join(' | ')}; nada foi gravado`);
    }
    return { task, motivo: flags.motivo };
  }
  if (cmd === 'bloqueio') {
    // GM-23 T5: a negação vira 1 linha (espaço e quebra colapsam); vazia ou acima do limite recusa antes de abrir plano ou diário
    const negacao = typeof flags.negacao === 'string' ? flags.negacao.replace(/\s+/g, ' ').trim() : '';
    if (negacao === '') throw new Falha('argumento_invalido', '--negacao vazio: esperado o texto da recusa da regra de segurança; nada foi gravado');
    if ([...negacao].length > NEGACAO_MAX) throw new Falha('argumento_invalido', `--negacao tem ${[...negacao].length} caracteres, máximo ${NEGACAO_MAX}; nada foi gravado`);
    limitarTextos({ negacao });
    return { task, negacao };
  }
  if (cmd === 'iniciar') {
    // FIEL-3 (a): `spike` não é papel do diário; o spike entra como `implementador` (o papel visível vem do tipo da task).
    if (pos[1] === 'spike') throw new Falha('papel_invalido', 'o papel "spike" não existe no diário: inicie o spike como `implementador`; nada foi gravado');
    if (!PAPEIS.includes(pos[1])) throw new Falha('papel_invalido', `papel "${pos[1]}" fora da lista: ${PAPEIS.join(', ')}`);
    // FIEL-3 (c): o modelo real do despacho; a lista é a da forma `task.iniciada.modelo` (MODELOS_TASK em formas.ts).
    if (flags.modelo !== undefined && !MODELOS_INICIAR.includes(flags.modelo)) {
      throw new Falha('argumento_invalido', `--modelo ${JSON.stringify(flags.modelo)}: esperado um de ${MODELOS_INICIAR.join(' | ')}; nada foi gravado`);
    }
    // GM-20 REQ-EXE-1 (D-G44, DT10): `--executor orquestrador --motivo <t>` só no papel `implementador`; o motivo é texto livre não vazio (não é a lista do `concluir`).
    if (flags.executor !== undefined) {
      if (flags.executor !== 'orquestrador') throw new Falha('argumento_invalido', `--executor ${JSON.stringify(flags.executor)}: esperado orquestrador; nada foi gravado`);
      if (pos[1] !== 'implementador') throw new Falha('argumento_invalido', `--executor só vale no papel implementador (veio ${pos[1]}); nada foi gravado`);
      const { motivo } = textoDe('motivo', flags.motivo);
      limitarTextos({ motivo });
      return { task, papel: pos[1], modelo: flags.modelo, executor: flags.executor, motivo };
    }
    if (flags.motivo !== undefined) throw new Falha('argumento_invalido', '--motivo no iniciar só vale com --executor orquestrador; nada foi gravado');
    return { task, papel: pos[1], modelo: flags.modelo };
  }
  if (cmd === 'veredito') {
    const [, v, rodada, blocker, major] = pos;
    if (v !== 'APROVADO' && v !== 'REPROVADO') throw new Falha('argumento_invalido', `veredito "${v}": esperado APROVADO ou REPROVADO`);
    if (!/^[1-9]\d{0,14}$/.test(rodada)) throw new Falha('argumento_invalido', `rodada "${rodada}": esperado inteiro >= 1`);
    for (const [nome, n] of [['blocker', blocker], ['major', major]]) {
      if (!NUM_RE.test(n)) throw new Falha('argumento_invalido', `${nome} "${n}": esperado inteiro >= 0`);
    }
    // GM-28 T8 (REQ-FLX-2): só o REPROVADO lê a flag (APROVADO a ignora, válida ou não); a lista é conferida AQUI, antes de qualquer evento, pela mesma forma que o `gravar` confere depois.
    let categorias;
    if (v === 'REPROVADO' && Object.hasOwn(flags, 'categorias')) {
      categorias = flags.categorias.split(',');
      const invalida = formaInvalida('review.categorias', { task, rodada: Number(rodada), categorias });
      if (invalida !== null) throw new Falha('argumento_invalido', `--categorias "${flags.categorias.slice(0, 200)}" (esperado \`a,b\` sem espaço nem vírgula sobrando): ${invalida}; nada foi gravado`);
    }
    return { task, veredito: v, rodada: Number(rodada), blocker: Number(blocker), major: Number(major), ...(categorias !== undefined ? { categorias } : {}) };
  }
  return { task, papel: cmd === 'iniciar' ? pos[1] : undefined };
}

// ─────────────────────────────────────────────────────────────── contexto, plano, config, diário

/**
 * Exportada para o painel (E4, T9): a MESMA regra de raiz principal, entrega por branch ou `--entrega`.
 * Da branch, a entrega é `idDaBranch` (T3, a mesma de `trilhaDe`); `ENTREGA_RE` segue valendo porque o ID vira diretório.
 */
export function contexto(cwd, flags) {
  const raiz = raizPrincipal(cwd);
  let entrega = flags.entrega;
  if (entrega === undefined) {
    let branch = '';
    try { branch = git(cwd, 'rev-parse', '--abbrev-ref', 'HEAD'); } catch { /* sem branch */ }
    entrega = idDaBranch(branch, idPadraoMedido(raiz)) ?? undefined;
    if (entrega === undefined || !ENTREGA_RE.test(entrega)) {
      // `raiz` vai no erro, fora do `extra` (não sai na resposta): a lista do `/aprovar` não a pergunta ao git de novo
      throw Object.assign(new Falha('entrega_nao_inferida', `não achei a entrega na branch "${branch}"; passe --entrega <ID>`), { raiz });
    }
  }
  const dirEntrega = diario.dirEntrega(raiz, entrega);
  // GM-26 T5 (M4, review do plano r2 MINOR 2): a sessão da LEITURA DE CONTEXTO e do `decidido` é a flag ou a do ambiente do Claude; `c.sessao` (a autoria e o `recusarSePublicada`) não muda.
  const doAmbiente = process.env.CLAUDE_CODE_SESSION_ID;
  const sessaoDoContexto = flags.sessao ?? (typeof doAmbiente === 'string' && SESSAO_RE.test(doAmbiente) ? doAmbiente : undefined);
  return { cwd, raiz, entrega, dirEntrega, sessao: flags.sessao ?? 'loop', sessaoDoContexto };
}

const normalizadoDb = (id) => id.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Raiz principal ⇒ o aviso com a causa, onde o git não respondeu à pergunta do checkout: o resto do comando lê da raiz, sem perguntar de novo (cada pergunta pode custar o prazo inteiro).
 * Cada `carregarPlano` pergunta e troca o que está aqui (falha nova grava, resposta boa apaga): o processo que chama muitas vezes nunca fica preso numa falha velha. Só quem lê VÁRIOS planos na mesma decisão
 * (os hooks do dono, com 10 s para tudo) pede para `lembrar` a falha da 1ª leitura.
 */
const semGit = new Map();
/**
 * Raiz principal ⇒ a decisão em curso: `escolhas` (entrega ⇒ de onde o plano saiu na 1ª leitura) e `orc` (o orçamento da procura; `null`: sem teto). Só quem passa `lembrar` a usa; o CLI e a escrita perguntam sempre.
 */
const decisoes = new Map();
const esquecerDecisao = (raiz) => { semGit.delete(raiz); decisoes.delete(raiz); };
/** Começa uma decisão nova: nada lembrado e o orçamento inteiro (`undefined`: sem teto). `origemMs`: quanto custou a última leitura do config de origin. */
function novaDecisao(raiz, orcamentoMs, origemMs = custoDeOrigin) {
  esquecerDecisao(raiz);
  decisoes.set(raiz, { escolhas: new Map(), orc: orcamentoMs === undefined ? null : { totalMs: orcamentoMs, restaMs: orcamentoMs, origemMs } });
}
/** Esquece a lista de worktrees da raiz, a falha e as escolhas guardadas: a próxima pergunta vai ao git. */
function esquecerWorktrees(raiz) {
  esquecerDecisao(raiz);
  esquecerLista(raiz);
}
/** O aviso da falha do git na última leitura de plano da raiz; `undefined`: o git respondeu. Exportada para o `responder`, que o mostra ao dono. */
export const falhaDoGit = (raiz) => semGit.get(raiz);
/** O que o dono faz com esse aviso, para os 2 hooks. `valeu`: o comando foi aceito. */
export const saidaDoAviso = (valeu) => `${valeu ? 'o comando valeu com o plano da raiz; ' : ''}confira o git e, se há plano da entrega em outro checkout, confira o resultado`;

/** Quanto custou a última leitura do config de origin (ms), a mesma que a procura do plano faz por dentro, sem prazo (lib/config.mjs não o recebe): diz se ela cabe no que resta do orçamento. */
let custoDeOrigin = 0;
function idPadraoMedido(raiz) {
  const t0 = performance.now();
  const id = idPadraoDe(raiz);
  custoDeOrigin = performance.now() - t0;
  return id;
}

/**
 * GM-37 T8 (REQ-PAR-1, #78, #112): o checkout de onde se lê o que é da entrega (config, commit base, spec, mutações fora do escopo, branch): o principal se ele a carrega, senão o único secundário que a carrega,
 * senão a raiz principal. Todo ponto que troca `c.raiz` por ele passa por aqui; o que não é da entrega (diário, worktrees, contexto, capacidade, `origin`) segue em `c.raiz`. Nunca recusa.
 */
const checkoutDe = (c) => (semGit.has(c.raiz) ? c.raiz : checkoutParaLer(c.raiz, c.entrega).caminho);
/** ` no checkout <caminho>`, para a mensagem do que foi lido fora da raiz principal; '' na raiz. */
const noCheckout = (c, checkout) => (checkout === c.raiz ? '' : ` no checkout ${checkout}`);

/** O aviso de onde o último plano deste processo foi lido (`null`: nada a dizer). O `main` o zera no começo do comando e o põe em `aviso` no fim: nenhum comando o perde. */
let avisoDoPlano = null;

/**
 * O retorno de `dirDoPlano`, sem a leitura do config de origin (2 git, em hook com prazo) onde ela não muda a resposta: `idDaBranch` só tira o id do começo do último segmento da branch, qualquer que seja o
 * padrão; sem secundário (fora de `wt/`) com o id da entrega ali, o plano só pode ser o da raiz.
 */
function ondeEstaOPlano(c, orc = null) {
  const daRaiz = { dir: c.dirEntrega, checkout: c.raiz, aviso: null };
  if (semGit.has(c.raiz)) return { ...daRaiz, aviso: semGit.get(c.raiz) };
  if (basename(c.dirEntrega) !== c.entrega) return daRaiz; // a pasta do diário não tem o nome da entrega (id fora da forma cai em `_sem-id`): o id não vira caminho
  const lista = noOrcamento(orc, () => worktreesDe(c.raiz));
  if (!lista.ok) return { ...daRaiz, aviso: `${lista.motivo}: leio da raiz`, motivo: 'sem_git' };
  const podeCarregar = ({ branch }) => branch !== null && !branch.startsWith('wt/') && `${branch.slice(branch.lastIndexOf('/') + 1)}-`.startsWith(`${c.entrega}-`);
  if (!lista.blocos.slice(1).some(podeCarregar)) return daRaiz;
  return orc === null ? dirDoPlano(c.raiz, c.entrega) : escolherNoOrcamento(c, orc, daRaiz);
}

/** Roda `fn(prazo)` com tudo o que resta do orçamento como prazo da chamada, e desconta o tempo gasto: a soma não passa do orçamento, e nenhum git que caberia é cortado. Sem orçamento, só roda. */
function noOrcamento(orc, fn) {
  if (orc === null) return fn();
  const prazo = Math.max(1, Math.floor(orc.restaMs)); // 0 seria "sem prazo"
  definirPrazoGit(prazo);
  const t0 = performance.now();
  const r = fn(prazo); // nenhuma das 3 leituras lança
  orc.restaMs -= performance.now() - t0;
  definirPrazoGit();
  return r;
}

/** Segundos do último commit que tocou o plano no checkout: `{ data }` (`null`: sem commit) ou `{ falha }` com o código. */
function dataDoPlano(checkout, rel, prazoMs) {
  try {
    const s = execFileSync('git', ['log', '-1', '--format=%ct', '--', rel], { cwd: checkout, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: ambienteGit(), timeout: prazoMs }).trim();
    return { data: /^\d{1,12}$/.test(s) ? Number(s) : null };
  } catch (e) { return { falha: e.code ?? `rc ${e.status}` }; }
}

/**
 * O retorno de `dirDoPlano` dentro do orçamento, para a decisão de um hook. Um secundário pode carregar a entrega: o config de origin só se lê se a leitura anterior dele diz que cabe no que resta; plano só num
 * dos dois, ou igual nos dois, não pede data (`dirDoPlano`, sem git); diferente, vale o de commit mais recente, 1 `git log` por checkout. Não coube, ou o git falhou ⇒ a raiz, com a causa, `sem_git`: ninguém mais pergunta.
 */
function escolherNoOrcamento(c, orc, daRaiz) {
  const raizPor = (causa) => ({ ...daRaiz, aviso: `${causa}: leio da raiz`, motivo: 'sem_git' });
  const naoCoube = () => raizPor(`a procura do plano entre os checkouts não coube em ${orc.totalMs / 1000} s`);
  if (orc.origemMs >= orc.restaMs) return naoCoube();
  const l = noOrcamento(orc, () => checkoutParaLer(c.raiz, c.entrega));
  orc.origemMs = 0; // o módulo guarda o config lido: a entrega seguinte não o lê de novo
  if (l.motivo === 'sem_git') return { ...daRaiz, aviso: l.aviso, motivo: 'sem_git' };
  const rel = join('.harness', 'entregas', c.entrega, 'plano.json');
  const [daqui, dela] = [c.raiz, l.caminho].map((p) => { try { return readFileSync(join(p, rel), 'utf8'); } catch { return null; } });
  if (daqui === null || dela === null || daqui === dela) return dirDoPlano(c.raiz, c.entrega); // sem único secundário, `l.caminho` é a própria raiz: iguais
  const datas = [];
  for (const p of [c.raiz, l.caminho]) {
    if (orc.restaMs <= 0) return naoCoube();
    const { data, falha } = noOrcamento(orc, (prazo) => dataDoPlano(p, rel, prazo));
    if (falha !== undefined) return falha === 'ETIMEDOUT' ? naoCoube() : raizPor(`git log do plano falhou em ${p} (${falha})`);
    datas.push(data);
  }
  const [aqui, la] = datas;
  if (aqui === null || la === null || aqui === la) return { ...daRaiz, aviso: `plano lido: o de ${c.raiz}; o plano.json de ${l.caminho} difere e tem a mesma data de commit (ou nenhuma)`, motivo: 'empate' };
  return la > aqui ? { dir: join(l.caminho, dirname(rel)), checkout: l.caminho, aviso: null, motivo: 'mais_recente' } : { ...daRaiz, motivo: 'mais_recente' };
}

/** De onde o plano da entrega sai, com o aviso pronto (`dito`): a 1ª resposta da decisão em curso vale para as leituras seguintes da mesma entrega, sem git. */
function ondeDaDecisao(c) {
  const { escolhas, orc } = decisoes.get(c.raiz);
  if (!escolhas.has(c.entrega)) {
    const onde = ondeEstaOPlano(c, orc);
    if (onde.motivo === 'sem_git') semGit.set(c.raiz, onde.aviso);
    const dito = onde.motivo === 'mais_recente'
      ? `plano lido: o de ${onde.checkout}, de commit mais recente; o plano.json de ${onde.checkout === c.raiz ? checkoutDe(c) : c.raiz} difere` : onde.aviso;
    escolhas.set(c.entrega, { ...onde, dito });
  }
  return escolhas.get(c.entrega);
}

/**
 * Exportada para o painel (E4, T9). Lança `Falha` (`.erro`, `.message`).
 * GM-37 T8 (REQ-PAR-1): o plano é o do checkout da entrega (`dirDoPlano`), nunca recusado por checkout; o diário segue em `c.dirEntrega`, na raiz principal. Toda recusa diz de que checkout leu, se não é a raiz, e o aviso.
 * `lembrar`: a escolha e a falha do git já guardadas para esta raiz valem sem perguntar de novo (a 2ª leitura em diante da mesma decisão).
 * `orcamentoMs`: o teto da soma de todo git da procura na decisão (os hooks do dono); sem ele, só o prazo por chamada. `origemMs`: quanto custou a última leitura do config de origin.
 */
export function carregarPlano(c, { lembrar = false, orcamentoMs, origemMs } = {}) {
  if (!lembrar || !decisoes.has(c.raiz)) novaDecisao(c.raiz, orcamentoMs, origemMs);
  const onde = ondeDaDecisao(c);
  avisoDoPlano = onde.dito;
  const arq = join(onde.dir, 'plano.json');
  const rel = relative(onde.checkout, arq);
  const nota = `${noCheckout(c, onde.checkout)}${avisoDoPlano === null ? '' : ` (${avisoDoPlano})`}`;
  let texto;
  try {
    texto = readFileSync(arq, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') throw new Falha('plano_ausente', `${rel} não existe: sem plano.json não há loop para esta entrega${nota}`);
    throw new Falha('plano_invalido', `${rel} ilegível (${e.code ?? e.message})${nota}`);
  }
  let bruto;
  try { bruto = JSON.parse(texto); } catch (e) { throw new Falha('plano_invalido', `${rel} não é JSON (${String(e.message).split('\n')[0]})${nota}`); }
  const v = validarPlano(bruto);
  if (!v.ok) throw new Falha('plano_invalido', `${rel}: ${v.erro}${nota}`);
  const plano = v.plano;
  if (plano.entrega !== c.entrega) throw new Falha('plano_invalido', `${rel}: entrega "${plano.entrega}" difere da pasta "${c.entrega}"${nota}`);
  const vistos = new Map();
  for (const t of plano.tasks) {
    if (!ID_RE.test(t.id)) throw new Falha('plano_invalido', `task ${JSON.stringify(t.id)} fora da forma ${ID_RE}: id vira branch, caminho e argv${nota}`);
    // APFS ignora caixa; o nome do banco ignora caixa e pontuação: dois ids que colidem em qualquer um dos dois são o mesmo recurso.
    for (const chave of [`caixa:${t.id.toLowerCase()}`, `banco:${normalizadoDb(t.id)}`]) {
      const outro = vistos.get(chave);
      if (outro !== undefined) throw new Falha('plano_invalido', `tasks ${outro} e ${t.id} colidem (${chave.split(':')[0] === 'caixa' ? 'mesmo nome em sistema de arquivos sem distinção de caixa' : 'mesmo nome de banco'})${nota}`);
      vistos.set(chave, t.id);
    }
    if (t.arquivos.length === 0) throw new Falha('plano_invalido', `task ${t.id} sem \`arquivos\`: escopo vazio não é escopo${nota}`);
    const glob = t.arquivos.find((a) => GLOB.test(a));
    if (glob !== undefined) throw new Falha('plano_invalido', `task ${t.id}: \`arquivos\` não aceita glob (${glob}); liste arquivos ou diretórios${nota}`);
  }
  return plano;
}

function tarefa(plano, id) {
  const t = plano.tasks.find((x) => x.id === id);
  if (!t) throw new Falha('task_fora_do_plano', `task ${id} não está no plano da entrega ${plano.entrega}`);
  return t;
}

/** `{cfg}` do checkout da entrega; ausente ⇒ `{cfg:null}`; ilegível ou de forma errada ⇒ falha (a config decide teto e banco: não adivinha). */
function lerConfig(c) {
  const checkout = checkoutDe(c);
  const onde = noCheckout(c, checkout);
  const f = join(checkout, 'harness.config.json');
  let texto;
  try {
    texto = readFileSync(f, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return { cfg: null };
    throw new Falha('config_invalida', `harness.config.json${onde} ilegível (${e.code ?? e.message})`);
  }
  let cfg;
  try { cfg = JSON.parse(texto); } catch (e) { throw new Falha('config_invalida', `harness.config.json${onde} inválido (${String(e.message).split('\n')[0]})`); }
  if (cfg === null || typeof cfg !== 'object' || Array.isArray(cfg)) throw new Falha('config_invalida', `harness.config.json${onde}: a raiz não é um objeto`);
  return { cfg };
}

const sha = (s) => createHash('sha256').update(s).digest('hex');

/**
 * Leitura estrita: `diario.ler` descarta linha corrompida em silêncio, o que aqui viraria `concluir` sobre dado perdido.
 * Linha que não é objeto JSON, cadeia de hash quebrada e arquivo que não é regular ⇒ `diario_ilegivel`.
 */
export function lerDiarioEstrito(dir) {
  let nomes;
  try {
    nomes = readdirSync(dir);
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw new Falha('diario_ilegivel', `diário ilegível (${e.code ?? e.message})`);
  }
  const eventos = [];
  for (const nome of nomes.filter((n) => /^events\..+\.jsonl$/.test(n)).sort()) {
    const p = join(dir, nome);
    let texto;
    try {
      if (!lstatSync(p).isFile()) throw new Error('não é arquivo regular');
      texto = readFileSync(p, 'utf8');
    } catch (e) {
      throw new Falha('diario_ilegivel', `${nome}: ${e.message}`);
    }
    let anterior = null;
    for (const [i, linha] of texto.split('\n').entries()) {
      if (linha === '') continue;
      let o;
      try { o = JSON.parse(linha); } catch { throw new Falha('diario_ilegivel', `${nome}, linha ${i + 1}: não é JSON`); }
      if (o === null || typeof o !== 'object' || Array.isArray(o)) throw new Falha('diario_ilegivel', `${nome}, linha ${i + 1}: não é um objeto`);
      const esperado = anterior === null ? null : sha(anterior);
      if (o.hash_anterior !== esperado) throw new Falha('diario_ilegivel', `${nome}, linha ${i + 1}: cadeia de hash quebrada`);
      anterior = linha;
      eventos.push(o);
    }
  }
  return eventos;
}

/** `parar{diario_invalido}` do núcleo = diário que a tabela recusa (a regra 1 vem antes de qualquer sinal). */
const diarioInvalido = (plano, eventos) => {
  const a = proximaAcao(plano, eventos, SINAIS_NEUTROS);
  return a.tipo === 'parar' && a.motivo === 'diario_invalido';
};

/** FIEL-8 b3/b4: o que a recusa da tabela diz ao orquestrador sobre `concluir` (entrega e reentrega). */
const DICA_REENTREGA = {
  em_revisao: 'revisor em voo: espere o veredito',
  reprovada: 'o caminho é a correção',
  no_teto: 'só o dono tira do teto',
};
function dicaDaTabela(tipo, dados, invalido) {
  if (tipo !== 'task.concluida') return '';
  const m = /^(task\.concluida|concluida\.reentrega) em (\w+)$/.exec(invalido);
  if (m === null) return '';
  if (m[1] === 'task.concluida' && (m[2] === 'concluida' || m[2] === 'aprovada')) {
    return ` (commit novo depois do concluir: \`concluir ${dados.task} --motivo <gate|sombra|dono>\`)`;
  }
  return m[1] === 'concluida.reentrega' && Object.hasOwn(DICA_REENTREGA, m[2]) ? ` (${DICA_REENTREGA[m[2]]})` : '';
}

/**
 * Confere o evento contra a tabela e SÓ ENTÃO grava. O diário atual já inválido recusa (nada piora um diário quebrado);
 * a transição que a tabela não aceita recusa com a causa. Limite declarado: sem lock em volta do par ler+gravar, dois
 * CLIs simultâneos sobre a mesma task podem passar juntos pela conferência.
 */
function gravar(c, plano, tipo, dados, antes = () => {}) {
  if (TIPO_VEDADO_EM_PUBLICADA(tipo)) recusarSePublicada(c);
  const eventos = lerDiarioEstrito(c.dirEntrega);
  // `plano === null` só da aprovação antes do plano (T15): sem plano não há tabela; vale a leitura estrita, a forma e o canário.
  // Desvio da letra da DP-3 aj. 2 ("não passa por gravar"), não do fim: `gravarSemPlano` não tem leitura estrita nem o `antes` onde vivem
  // `ja_aprovada` e `spec_mudou`; passar por aqui com `null` pula só `diarioInvalido`, que pressupõe plano. Nenhum tipo de task chega com `null`.
  if (plano !== null && diarioInvalido(plano, eventos)) throw new Falha('diario_invalido', 'o diário da entrega já não passa na tabela de transições; nada foi gravado');
  const ts = new Date().toISOString();
  const minhas = eventos.filter((e) => e.sessao === c.sessao).map((e) => e.seq);
  const candidato = {
    seq: (minhas.length ? Math.max(...minhas) : 0) + 1, ts, autor: 'desconhecido', sessao: c.sessao, agente: 'orquestrador', tipo, dados, hash_anterior: null,
  };
  if (TIPOS_DE_TASK.includes(tipo)) {
    const ord = ordenar(eventos);
    const fila = (ord.ok ? ord.eventos : []).filter((e) => TIPOS_DE_TASK.includes(e.tipo) && e.dados?.task === dados.task);
    const r = estadoDe([...fila, candidato]);
    if ('invalido' in r) {
      // Depois do /clear a rodada não está em lugar nenhum além do diário: a mensagem diz qual o diário espera.
      const esperada = r.invalido === 'rodada fora de sequência' ? estadoDe(fila) : null;
      const dica = esperada !== null && !('invalido' in esperada) ? ` (rodada esperada: ${esperada.rodada + 1})` : dicaDaTabela(tipo, dados, r.invalido);
      throw new Falha('transicao_invalida', `${tipo} não cabe na tabela para a task ${dados.task}: ${r.invalido}${dica}; nada foi gravado`);
    }
    if (diarioInvalido(plano, [...eventos, candidato])) throw new Falha('transicao_invalida', `${tipo} tornaria o diário inválido; nada foi gravado`);
  }
  // Emenda 12: a borda nova sempre grava `sha` no `iniciar revisor` e no APROVADO (a leitura da 2.0.0 aceita a ausência; a gravação, não).
  const naGravacao = formaNaGravacao(tipo, dados);
  if (naGravacao !== null) throw new Falha('forma_invalida', `${naGravacao}; nada foi gravado`);
  antes(candidato, eventos); // última conferência antes de gravar (depois da tabela: a causa mais fundamental vem primeiro)
  let autor = 'desconhecido';
  try { autor = git(c.raiz, 'config', 'user.email') || autor; } catch { /* sem user.email: o diário aceita "desconhecido" */ }
  const r = diario.append(c.dirEntrega, c.sessao, { ts, autor, sessao: c.sessao, agente: 'orquestrador', tipo, dados });
  // O `append` recusa a forma com o prefixo `forma_invalida: `: só ele é forma; qualquer outro erro é gravação que falhou.
  if (!r.ok) throw new Falha(/^forma_invalida: /.test(r.erro) ? 'forma_invalida' : 'evento_nao_gravado', `${tipo} não gravado: ${r.erro}`);
  if (r.gravado !== 'evento') throw new Falha('evento_nao_gravado', `${tipo} recusado pelo diário (canário ou tamanho)`);
  return { tipo, ...dados };
}

/**
 * GM-31 T6 (REQ-FIL-1): os erros que deixam rastro no diário (`operacao.falhou`) e viram item da fila: o que falha DEPOIS de a operação começar a tocar o repositório,
 * do `integrar` (gate, rebase, merge, fechar) e do `abrir` (worktree, banco, tmpdir). Recusa de uso ou de estado (`nao_integravel`, `db_invalido`, `task_fora_do_plano`) nunca grava.
 * A chave é o verbo do `comando` que o diário guarda (`integrar T3`, `abrir T3`, `sessao abrir vaga-a`).
 * GM-31 T7: `sessao abrir` deixa rastro do que a deixa sem a sessão que ela devia ter: os tetos (aberturas por hora, tentativas), a abertura que falhou ou não confirmou,
 * a pasta sem confiança, o que não grava (settings, registro de aberturas) e a posse ou a reserva que ficam ilegíveis DEPOIS do `--bg` (`posse_ilegivel`, `reserva_ilegivel`: a sessão existe e a vaga fica ocupada).
 * Recusa de uso ou de estado nunca grava: `nome_em_uso`, `vaga_ocupada`, `agents_ilegivel`, `diario_ilegivel` e `vaga_ilegivel` (reserva ou posse ilegível ANTES de reservar ou de abrir, quando nada foi tocado).
 * A falha de escrita da própria reserva (pasta de estado sem escrita) também fica fora: ela vem antes de qualquer `--bg` e sai como `excecao`, que não se distingue de outro erro inesperado.
 */
const ERROS_COM_RASTRO = {
  integrar: ['gate_reprovado', 'gate_erro', 'rebase_falhou', 'rebase_conflito', 'merge_falhou', 'merge_nao_confirmado', 'merge_sem_efeito', 'fechar_falhou'],
  abrir: ['worktree_falhou', 'banco_falhou', 'tmpdir_falhou'],
  'sessao abrir': ['teto_de_aberturas', 'teto_de_tentativas', 'abertura_falhou', 'abertura_incerta', 'pasta_sem_confianca', 'settings_nao_gravado', 'aberturas_ilegivel', 'posse_ilegivel', 'reserva_ilegivel'],
};
/** `sessao abrir vaga-a` guarda o apelido no próprio `comando` (sem `task`): a chave da lista é o verbo. */
const VERBO_COM_APELIDO = /^(sessao abrir) \S+$/;
const MOTIVO_FALHA_MAX = 500;

/** O motivo da falha em 1 linha: quebras e controles viram espaço, o caminho da raiz vira `<raiz>` e o teto de caracteres corta com reticências. */
function motivoEmUmaLinha(texto, raiz) {
  const limpo = String(texto).split(raiz).join('<raiz>').replace(/[\s\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim();
  const cs = [...limpo];
  return cs.length > MOTIVO_FALHA_MAX ? `${cs.slice(0, MOTIVO_FALHA_MAX - 1).join('')}…` : limpo;
}

/**
 * Grava `operacao.falhou {comando, motivo, task?}` de uma operação que falhou, no formato `<comando> <task>` (`integrar T3`). Nunca troca o erro original: tudo aqui é engolido
 * (diário que não grava, plano ilegível). Não grava na entrega publicada nem erro fora da lista de `ERROS_COM_RASTRO`. Segredo no texto do erro (o canário) fica só no código.
 */
export function registrarFalha(c, comando, task, e) {
  try {
    const verbo = VERBO_COM_APELIDO.exec(comando)?.[1] ?? comando;
    if (!(e instanceof Falha) || !Object.hasOwn(ERROS_COM_RASTRO, verbo) || !ERROS_COM_RASTRO[verbo].includes(e.erro)) return;
    if (entregaPublicada(c.raiz, c.entrega, c.sessao === 'loop' ? SESSAO_QUALQUER : c.sessao)) return;
    const comTask = typeof task === 'string' && task !== '';
    let motivo = motivoEmUmaLinha(`${e.erro}: ${e.message}`, c.raiz);
    if (diario.recusaCanario(motivo) !== null) motivo = e.erro;
    gravar(c, carregarPlano(c), 'operacao.falhou', { comando: comTask ? `${comando} ${task}` : comando, motivo, ...(comTask ? { task } : {}) });
  } catch { /* o erro original segue */ }
}

/**
 * GM-32 T43 (backlog 384): a operação que falhou e deu certo na repetição sai da fila. `abrir` e `fechar` não gravam evento de task, então o sucesso grava `fila.resolvida` do item aberto pela
 * falha (`verbo` e `task`); com `motivoInicial`, só o item cuja última falha começa por ele (o `fechar` só termina o `integrar` que falhou em `fechar_falhou`). Nunca troca o resultado da operação:
 * diário que não lê ou não grava, e entrega publicada, ficam como estavam.
 */
function resolverOperacao(c, plano, verbo, task, resultado, motivoInicial) {
  try {
    if (entregaPublicada(c.raiz, c.entrega, c.sessao === 'loop' ? SESSAO_QUALQUER : c.sessao)) return;
    const aberta = operacaoAberta(lerDiarioEstrito(c.dirEntrega), verbo, task);
    if (aberta === null || (motivoInicial !== undefined && !aberta.motivo.startsWith(motivoInicial))) return;
    gravar(c, plano, 'fila.resolvida', { item: aberta.id, resultado });
  } catch { /* o resultado da operação segue */ }
}

// ─────────────────────────────────────────────────────────────── worktrees

/** O caminho ANTIGO da worktree da task (`.harness/worktrees/<task>`, onde o `abrir` criava até a 2.9.0). Hoje ele cria no de `caminhoDaWorktree`; quem LÊ ou age usa `worktreeViva` ou `acharWorktree`. */
const caminhoWt = (c, task) => join(c.raiz, '.harness', 'worktrees', task);
const ramo = (c, task) => `wt/${c.entrega}-${task}`;

/**
 * GM-37 T6 (REQ-PAR-1, #108): o que está no disco e impede a worktree nova `.harness/worktrees/<entrega>/<task>`: recusa `worktree_existe` antes de criar qualquer coisa. Só o disco, sem git.
 * (1) a pasta da entrega de nome só diferente na caixa; (2) a pasta da entrega que não é pasta comum (arquivo ou link); (3) a que tem `.git`: é a worktree antiga de uma task com id de forma de entrega;
 * (4) dentro dela, a task de nome igual ou só diferente na caixa. Sobra sem `.git` na pasta da entrega não recusa. O caminho antigo `.harness/worktrees/<task>` não entra na conta.
 */
function recusarColisao(c, task) {
  const pasta = join(c.raiz, '.harness', 'worktrees');
  if (!existsSync(pasta)) return;
  const existe = (rel, porque) => new Falha('worktree_existe', `já existe ${join('.harness', 'worktrees', rel)} ${porque}; abrir não toca no que existe`);
  const igual = (a, b) => a.toLowerCase() === b.toLowerCase();
  const nomes = readdirSync(pasta);
  const caixa = nomes.find((n) => n !== c.entrega && igual(n, c.entrega));
  if (caixa !== undefined) throw existe(caixa, `(colide por caixa com a pasta da entrega ${c.entrega})`);
  if (!nomes.includes(c.entrega)) return;
  const daEntrega = join(pasta, c.entrega);
  if (!lstatSync(daEntrega).isDirectory()) throw existe(c.entrega, 'e não é uma pasta comum (é arquivo ou link): a pasta da entrega fica nesse caminho');
  const dentro = readdirSync(daEntrega);
  if (dentro.includes('.git')) {
    throw new Falha('worktree_existe', `${join('.harness', 'worktrees', c.entrega)} é a worktree antiga de uma task de id ${c.entrega}, no lugar da pasta da entrega; rode fechar ${c.entrega} --entrega <a entrega dela> e repita; abrir não toca no que existe`);
  }
  const daTask = dentro.find((n) => igual(n, task));
  if (daTask !== undefined) throw existe(join(c.entrega, daTask), '(ou colide por caixa)');
}

/** A pasta da entrega em `.harness/worktrees` sai se ficou vazia (`rmdir` simples); com qualquer coisa dentro, ou ausente, fica como está, sem erro. */
function soltarPastaDaEntrega(c) {
  try { rmdirSync(join(c.raiz, '.harness', 'worktrees', c.entrega)); } catch { /* não vazia ou ausente */ }
}

/**
 * A worktree viva da task: a do caminho novo `<entrega>/<task>` ou a antiga `<task>` (`acharWorktree`, que só recusa a antiga na branch de task de OUTRA entrega).
 * `ausente` ⇒ `worktree_ausente` (o texto diz se há pasta sem registro ou worktree de outra entrega); o git que falha NÃO é "ausente": a causa sobe como exceção (`excecao`, o código de hoje).
 */
function worktreeViva(c, task) {
  const r = acharWorktree(c.raiz, c.entrega, task);
  if (r.estado === 'achada') return r.caminho;
  if (r.estado === 'git_falhou') throw new Error(`não consegui ver as worktrees do git para achar a de ${task} (${causaDoGit(r.causa)}); nada foi feito`);
  const novo = caminhoDaWorktree(c.raiz, c.entrega, task);
  const antigo = caminhoWt(c, task);
  const dOutra = antigaDeOutraEntrega(c.raiz, task);
  if (dOutra !== null) throw new Falha('worktree_ausente', `${relative(c.raiz, antigo)} é a worktree da task ${task} de outra entrega (branch ${dOutra}); esta entrega (${c.entrega}) não tem a dela; rode abrir ${task}`);
  const pasta = [novo, antigo].find((p) => existsSync(p));
  if (pasta !== undefined) throw new Falha('worktree_ausente', `${relative(c.raiz, pasta)} existe mas o git não a conhece como worktree`);
  throw new Falha('worktree_ausente', `não há worktree em ${relative(c.raiz, antigo)}; rode abrir ${task}`);
}

/**
 * Pasta de onde LER ou MOVER os achados do revisor: a worktree achada; sem ela (ou sem a entrega, como o `sombra.mjs` chama hoje) a pasta antiga comum, como sempre.
 * `falha` (texto) diz por que NÃO há pasta a usar: o git falhou (`outra` false) ou a pasta antiga é a worktree da task de OUTRA entrega (`outra` true). Com `falha`, `wt` é só o nome
 * para citar e ninguém lê nem move nada dele. Quem só lê trata `falha` como "não achei"; quem move trata `outra` como "nada a mover" e o git que falhou como recusa.
 */
function pastaDaWorktreeParaLer(raiz, entrega, task) {
  const antigo = join(raiz, '.harness', 'worktrees', task);
  if (typeof entrega !== 'string') return { wt: antigo, falha: null, outra: false };
  const r = acharWorktree(raiz, entrega, task);
  if (r.estado === 'git_falhou') return { wt: antigo, falha: r.causa, outra: false };
  if (r.estado === 'achada') return { wt: r.caminho, falha: null, outra: false };
  const dOutra = antigaDeOutraEntrega(raiz, task);
  if (dOutra !== null) return { wt: antigo, falha: `${relative(raiz, antigo)} é a worktree da task ${task} de outra entrega (branch ${dOutra}); esta entrega não tem a dela`, outra: true };
  return { wt: antigo, falha: null, outra: false };
}

function ramoDoPrincipal(raiz) {
  try {
    return git(raiz, 'symbolic-ref', '-q', '--short', 'HEAD');
  } catch {
    throw new Falha('principal_sem_branch', 'a worktree principal está em HEAD solto: não há branch do PBI para basear nem receber a task');
  }
}

const principalComOId = (c) => idDaBranch(worktreesDe(c.raiz).principal?.branch ?? '', idPadraoDe(c.raiz)) === c.entrega;

/** O comando que põe a branch da entrega num checkout, com os nomes locais dela; sem branch local (ou sem git para dizer), com o nome a preencher. */
function saidaSemCheckout(c) {
  let nomes = [];
  try {
    const idPadrao = idPadraoDe(c.raiz);
    nomes = git(c.raiz, 'for-each-ref', '--format=%(refname:short)', 'refs/heads').split('\n').filter((b) => !b.startsWith('wt/') && idDaBranch(b, idPadrao) === c.entrega);
  } catch { /* fica o nome a preencher */ }
  return `ponha a branch da ${c.entrega} num checkout (git worktree add <pasta> ${nomes.length === 0 ? `<branch da ${c.entrega}>` : nomes.join(' ou ')})`;
}

/**
 * GM-37 T8 (REQ-PAR-1, #78, #112): o checkout em que `abrir` e `integrar` ESCREVEM e a branch dele, provada nele mesmo e na hora (`provarCheckout`: a lista do git só diz onde a branch devia estar).
 * Recusa, com o detalhe e a saída: git que não respondeu ⇒ `git_indisponivel` (visto antes, porque aí também não se sabe a branch do principal); sem checkout único e principal em HEAD solto ⇒
 * `principal_sem_branch`; sem checkout único, ou pasta que não é o checkout da entrega ⇒ `codigo`, o de cada comando. `nada`: os campos da recusa; `efeito`: o que se afirma que não aconteceu.
 */
function destinoDaEscrita(c, codigo, nada, efeito = 'nada foi feito') {
  const recusa = (erro, texto) => new Falha(erro, `${texto} e repita; ${efeito}`, nada);
  const semResposta = (causa) => recusa('git_indisponivel', `não consegui ver em que checkout está a entrega ${c.entrega} (${causaDoGit(causa.split(': leio da raiz')[0])}): confira o git`);
  if (semGit.has(c.raiz)) throw semResposta(semGit.get(c.raiz));
  const d = checkoutParaEscrever(c.raiz, c.entrega);
  if (!d.ok) {
    if (d.motivo === 'sem_git') throw semResposta(d.detalhe);
    const texto = d.motivo === 'varios' ? d.detalhe : `${d.detalhe}: ${saidaSemCheckout(c)}`;
    if (d.principalBranch === null) throw recusa('principal_sem_branch', `a worktree principal está em HEAD solto e não há outro checkout único para a entrega: ${texto}`);
    throw recusa(codigo, texto);
  }
  const p = provarCheckout(d.caminho, c.entrega, { raiz: c.raiz });
  if (p.ok) return { caminho: d.caminho, branch: p.branch };
  if (p.motivo === 'sem_git') throw semResposta(p.causa);
  throw recusa(codigo, `${p.causa}: ${p.motivo === 'sem_ponto_git' || p.motivo === 'topo_diferente'
    ? 'refaça o .git dela (git worktree repair) ou, se a pasta foi recriada ou trocada à mão, devolva a worktree da entrega ao lugar'
    : `ponha esse checkout na branch da ${c.entrega} ou, se as pastas foram trocadas à mão, desfaça a troca`}`);
}

/** Sem seguir symlink: `.tmp-gabarito` e o `.gitignore` dele têm de ser o que o `abrir` cria (diretório e arquivo comuns). */
function garantirTmp(wt) {
  let tmp = validarTmp(wt);
  if (tmp === null) {
    tmp = join(wt, TMP);
    mkdirSync(tmp);
  }
  // O `*` dentro do próprio diretório o ignora (e ao próprio arquivo) sem tocar `.gitignore` versionado nem `info/exclude` compartilhado.
  const ign = join(tmp, '.gitignore');
  const st = lstatOuNull(ign);
  if (st === null) writeFileSync(ign, '*\n');
  else if (!st.isFile()) throw new Falha('tmpdir_invalido', `${TMP}/.gitignore não é um arquivo comum (symlink ou diretório); recusado, nada foi escrito`);
  return tmp;
}

/**
 * TMPDIR da task: FORA da worktree (D2). Dentro dela, qualquer teste que suba a árvore acha o `.git` e os arquivos da task.
 * Nome estável por worktree (sha256 do caminho): `abrir` repetido devolve o mesmo, `fechar` o recalcula sem criar nada.
 * `.tmp-gabarito` fica só para os achados do revisor (REQ-LOOP-2).
 */
const tmpExterno = (wt) => join(realpathSync(tmpdir()), `gabarito-${createHash('sha256').update(wt).digest('hex').slice(0, 16)}`);

/** Confere sem criar nem apagar: `null` = não existe; symlink, não-diretório ou dono alheio recusam. */
function validarTmpExterno(wt) {
  const p = tmpExterno(wt);
  const st = lstatOuNull(p);
  if (st === null) return null;
  if (st.isSymbolicLink() || !st.isDirectory()) throw new Falha('tmpdir_invalido', `${p} não é um diretório comum (symlink ou arquivo); recusado, nada foi tocado`);
  if (typeof process.getuid === 'function' && st.uid !== process.getuid()) throw new Falha('tmpdir_invalido', `${p} é de outro usuário; recusado, nada foi tocado`);
  return p;
}

/** Cria (0700) se não existe. `criado` diz se foi agora, para o `abrir` desfazer só o que fez. */
function garantirTmpExterno(wt) {
  const existente = validarTmpExterno(wt);
  if (existente !== null) return { dir: existente, criado: false };
  const p = tmpExterno(wt);
  mkdirSync(p, { mode: 0o700 });
  chmodSync(p, 0o700);
  return { dir: p, criado: true };
}

function lstatOuNull(p) {
  try {
    return lstatSync(p);
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw new Falha('tmpdir_invalido', `${basename(p)} ilegível (${e.code ?? e.message}); nada foi escrito`);
  }
}

/**
 * `abrir` repetido (depois do /clear o modelo não sabe se já abriu). Só é "já aberta" a worktree que o git REGISTRA no caminho
 * da task E cujo HEAD está na branch da task. Pasta comum, worktree com HEAD solto ou em outra branch, e branch sem worktree
 * não são: seguem recusadas como `branch_existe`. Não toca no trabalho; só garante o `.tmp-gabarito`, que `veredito` e `proxima` usam.
 * Limite declarado: o banco da task não é conferido aqui (o nome vem de `nomeBanco`; `fechar` o solta).
 */
function jaAberta(c, task, branch, v) {
  const achada = acharWorktree(c.raiz, c.entrega, task);
  // git que falhou: o código de hoje (`branch_existe`), agora com a causa; ausente: não é a nossa, recusa como antes
  if (achada.estado === 'git_falhou') throw new Falha('branch_existe', `a branch ${branch} já existe e não consegui ver as worktrees do git para saber se a worktree dela é a desta task (${causaDoGit(achada.causa)}); abrir não toca no que existe`);
  if (achada.estado !== 'achada') return null;
  const caminho = achada.caminho;
  let base;
  try {
    if (git(caminho, 'symbolic-ref', '-q', 'HEAD') !== `refs/heads/${branch}`) return null;
    base = git(c.raiz, 'config', '--get', `branch.${branch}.gabaritoBase`);
  } catch {
    return null; // não dá para provar que é a nossa: recusa como antes
  }
  garantirTmp(caminho); // é a nossa: symlink em `.tmp-gabarito` recusa com motivo (tmpdir_invalido), nada escrito fora
  const tmp = garantirTmpExterno(caminho).dir;
  return { task, branch, base, worktree: caminho, tmpdir: tmp, env: { TMPDIR: tmp }, banco: v.na ? 'n/a' : nomeBanco(c.entrega, task), ja_aberta: true };
}

/** A config que a worktree vai ter: a do commit base (HEAD), não a do working tree. Ausente ou ilegível no commit ⇒ `{}` (o conferir recusa pela falta de gates.suites). */
function configDoCommit(raiz, commit = 'HEAD') {
  try {
    const cfg = JSON.parse(git(raiz, 'show', `${commit}:harness.config.json`));
    return cfg !== null && typeof cfg === 'object' && !Array.isArray(cfg) ? cfg : {};
  } catch { return {}; }
}

/**
 * A config do commit base para a checagem rápida: ausente no commit ⇒ `{}` (sem checagem); `git` que falha ou JSON que não é objeto ⇒ recusa com a causa (nunca vira "sem checagem" em silêncio).
 * `configDoCommit` segue como era para os outros chamadores.
 */
function configDoCommitParaRapidos(raiz) {
  let existe;
  try { existe = git(raiz, 'ls-tree', '--name-only', 'HEAD', '--', 'harness.config.json') !== ''; } catch (e) { throw falhaDeRepositorio(raiz, e, 'não li a config do commit base'); }
  if (!existe) return {};
  let texto;
  try { texto = git(raiz, 'show', 'HEAD:harness.config.json'); } catch (e) { throw falhaDeRepositorio(raiz, e, 'não li a config do commit base'); }
  let cfg;
  try { cfg = JSON.parse(texto); } catch (e) { throw new Falha('config_ilegivel', `o harness.config.json do commit base não é JSON válido (${e.message}); conserte e repita; nada foi gravado`); }
  if (cfg === null || typeof cfg !== 'object' || Array.isArray(cfg)) throw new Falha('config_ilegivel', 'o harness.config.json do commit base não é um objeto; conserte e repita; nada foi gravado');
  return cfg;
}

/** Arquivos rastreados diferentes do HEAD (modificados, apagados, staged) na worktree. */
function arquivosSujos(wt, task) {
  try { return git(wt, 'diff', '--name-only', '-z', '--ignore-submodules=untracked', 'HEAD').split('\0').filter(Boolean); } catch (e) { throw falhaDeRepositorio(wt, e, `não li o estado da worktree de ${task}`); }
}

const listaDeArquivos = (sujos) => `${sujos.slice(0, 5).join(', ')}${sujos.length > 5 ? ` e mais ${sujos.length - 5}` : ''}`;

/**
 * GM-28 T7 (REQ-FLX-1): a checagem rápida do `concluir`. `gates.rapidos` vem do commit base (a fonte de `gates.suites`), nunca da árvore de trabalho. Sem a chave (ou com a lista vazia) não faz nada, sem aviso.
 * Com a chave, o que se confere é o commit que o revisor recebe: `sha` é o da branch, lido 1 vez pelo `concluir` e o mesmo que ele grava. (1) Antes: `conferirAntes` (transição e sha_igual, sem gravar),
 * HEAD == sha (senão `head_fora_da_branch`) e nenhum arquivo RASTREADO modificado sem commit (senão `arvore_suja`); não rastreado não conta. (2) Cada comando roda na worktree, com o TMPDIR dela: vermelho ⇒
 * `rapido_vermelho` com o nome e as últimas 40 linhas; estourou o teto (60 s por comando, 90 s no total) ⇒ `rapido_lento`. (3) Depois: HEAD e branch ainda == sha e árvore limpa, senão `rapido_mudou_arvore`
 * (comando que conserta o arquivo, como `eslint --fix`, deixaria o erro no commit que o revisor recebe). Toda recusa vem antes de gravar: nada é gravado e a rodada não conta. Vale também na reentrega (`--motivo`).
 */
async function conferirRapidos(c, wt, task, sha, conferirAntes) {
  const { rapidos, erros } = rapidosDaConfig(configDoCommitParaRapidos(checkoutDe(c)));
  if (erros.length > 0) throw new Falha('rapidos_invalidos', `${erros.join('; ')}; nada foi gravado`, { erros });
  if (rapidos.length === 0) return;
  conferirAntes();
  let head;
  try { head = git(wt, 'rev-parse', 'HEAD'); } catch (e) { throw falhaDeRepositorio(wt, e, `não li o HEAD da worktree de ${task}`); }
  if (head !== sha) throw new Falha('head_fora_da_branch', `o HEAD da worktree de ${task} (${head.slice(0, 12)}) não é o commit da branch (${sha.slice(0, 12)}) que o concluir grava e o revisor recebe: volte a worktree para a branch e repita; nenhuma checagem rodou e nada foi gravado`, { head, sha });
  const sujos = arquivosSujos(wt, task);
  if (sujos.length > 0) {
    throw new Falha('arvore_suja', `a worktree de ${task} tem ${sujos.length} arquivo(s) rastreado(s) modificado(s) sem commit (${listaDeArquivos(sujos)}): o concluir grava o sha da branch e o revisor só recebe o que está no commit; faça o commit ou desfaça a mudança e repita; nenhuma checagem rodou e nada foi gravado`, { arquivos: sujos });
  }
  const tmp = garantirTmpExterno(wt).dir;
  const tetos = tetosDoAmbiente(process.env);
  const r = await rodarRapidos({ rapidos, cwd: wt, env: { ...ambienteGit(), TMPDIR: tmp }, tetos });
  if (!r.ok && r.motivo === 'lento') {
    const quanto = r.limite === 'total' ? `do total de ${tetos.total / 1000} s` : `de ${tetos.cmd / 1000} s`;
    throw new Falha('rapido_lento', `gates.rapidos "${r.nome}" passou ${quanto} e foi interrompido (SIGKILL no grupo de processos dele; quem saiu do grupo, como setsid ou daemon, não é alcançado); o commit não foi checado: deixe o comando mais curto e repita; nada foi gravado${r.saida === '' ? '' : `\n${r.saida}`}`, { nome: r.nome, limite: r.limite, saida: r.saida });
  }
  if (!r.ok) {
    throw new Falha('rapido_vermelho', `gates.rapidos "${r.nome}" ${r.rc !== undefined ? `saiu ${r.rc}` : `terminou por sinal (${r.sinal})`}; conserte, faça o commit e repita o concluir; nada foi gravado\n${r.saida}`, { nome: r.nome, saida: r.saida, ...(r.rc !== undefined ? { rc: r.rc } : { sinal: r.sinal }) });
  }
  // depois dos comandos: o que passou foi o commit que o revisor recebe?
  let headDepois;
  let ramoDepois;
  try { headDepois = git(wt, 'rev-parse', 'HEAD'); ramoDepois = git(wt, 'rev-parse', `refs/heads/${ramo(c, task)}`); } catch (e) { throw falhaDeRepositorio(wt, e, `não li o HEAD da worktree de ${task}`); }
  if (headDepois !== sha || ramoDepois !== sha) {
    throw new Falha('rapido_mudou_arvore', `a checagem mudou o commit de ${task} (era ${sha.slice(0, 12)}, agora HEAD ${headDepois.slice(0, 12)} e branch ${ramoDepois.slice(0, 12)}): o que passou não é o que o revisor recebe; faça o commit e repita; nada foi gravado`, { sha, head: headDepois, ramo: ramoDepois });
  }
  const sujosDepois = arquivosSujos(wt, task);
  if (sujosDepois.length > 0) {
    throw new Falha('rapido_mudou_arvore', `a checagem mudou arquivo: ${listaDeArquivos(sujosDepois)} (${sujosDepois.length} rastreado(s) diferente(s) do commit de ${task}): faça o commit e repita; nada foi gravado`, { arquivos: sujosDepois });
  }
}

/**
 * GM-26 T5 (REQ-SOM-1): REQ da task sem parágrafo na spec do plano, a do checkout da entrega (`trechoDoReq`, a regra da Sombra): o implementador e a Sombra não acham o texto dele. Só avisa, e só com a spec legível;
 * sem `spec` no plano ou spec ilegível, outros erros já falam. Nunca lança.
 */
function avisosDeReqSemTrecho(c, plano, task) {
  const reqs = tarefa(plano, task).reqs;
  if (!Array.isArray(reqs) || reqs.length === 0) return [];
  try {
    const r = lerSpec(checkoutDe(c), plano);
    if (!r.ok) return [];
    const texto = r.bytes.toString('utf8');
    const sem = reqs.filter((req) => trechoDoReq(texto, req) === null);
    return sem.length === 0 ? [] : [`${sem.join(', ')} sem parágrafo na spec ${r.spec}: a Sombra e o implementador não acham o texto do requisito; escreva \`**REQ-...**\` na spec ou tire o id de \`reqs\` da task`];
  } catch {
    return [];
  }
}

/** GM-27 T5 (REQ-SEG-2): sem a ref de origem a autonomia, os permitidos e a Sombra ficam desligados em silêncio; o `abrir` diz isso e o comando exato. Outro motivo (config ausente ou inválida na ref) não é este aviso. */
function avisoDeOriginHead(raiz) {
  if (lerConfigOrigin(raiz).motivo !== MOTIVO_SEM_ORIGIN_HEAD) return [];
  return [avisoSemOriginHead(comandoRefsPreparar())];
}

/** GM-23 T9 (REQ-PLN-2): a contenda com outra entrega recusa ANTES de criar qualquer coisa e antes de `branch_existe`; diário ausente despacha (S19), ilegível não. */
function recusarContenda(c, plano, task) {
  const contenda = contendaDeTask(tarefa(plano, task), leiturasOutras(c.raiz, plano));
  if (contenda.espera.length > 0) throw new Falha('contenda_externa', contenda.espera.join('; '), { avisos: contenda.avisos });
}

function abrir(c, plano, task) {
  tarefa(plano, task);
  const avisoReq = [...avisosDeReqSemTrecho(c, plano, task), ...avisoDeOriginHead(c.raiz)];
  const comAvisoReq = (r) => (avisoReq.length === 0 ? r : { ...r, aviso: [...(r.aviso ?? []), ...avisoReq] });
  const { cfg } = lerConfig(c);
  const v = validarDb(cfg ?? {});
  if (!v.ok) throw new Falha('db_invalido', v.erro);
  const branch = ramo(c, task);
  const existentes = git(c.raiz, 'for-each-ref', '--format=%(refname:short)', 'refs/heads').split('\n').filter(Boolean);
  const jaExiste = () => new Falha('branch_existe', `a branch ${branch} já existe (ou colide por caixa); abrir não toca no que existe`);
  // o git que não respondeu, e o principal numa branch com o id da entrega (também a de uma task, que não é checkout dela): o que já existe da task responde com o código de antes de haver a pergunta do checkout
  if (existentes.includes(branch) && (semGit.has(c.raiz) || principalComOId(c))) {
    const ja = jaAberta(c, task, branch, v);
    if (ja !== null) return comAvisoReq(ja);
    recusarContenda(c, plano, task);
    throw jaExiste();
  }
  if (semGit.has(c.raiz)) recusarColisao(c, task); // só olha o disco: recusa com o código dela mesmo sem git
  // GM-15 T34 (emenda 7 r.4): a base é a branch do checkout da entrega; fora dela, nasceriam worktrees sobre a branch errada (medido 19:00).
  const { caminho: checkout, branch: base } = destinoDaEscrita(c, 'base_fora_da_entrega', { entrega: c.entrega });
  if (existentes.includes(branch)) {
    const ja = jaAberta(c, task, branch, v);
    if (ja !== null) return comAvisoReq(ja);
  }
  recusarContenda(c, plano, task);
  if (existentes.some((b) => b.toLowerCase() === branch.toLowerCase())) throw jaExiste();
  recusarColisao(c, task);
  // GM-21 T3 (REQ-MIG-1): o plano é executável antes de criar qualquer coisa (worktree, branch, banco).
  const conf = conferirExecutavel({ raiz: checkout, plano, eventos: lerDiarioEstrito(c.dirEntrega), cfg: configDoCommit(checkout), cfgLocal: cfg ?? {}, tasks: [task] });
  if (!conf.ok) {
    throw new Falha('plano_nao_executavel', `o plano não é executável${noCheckout(c, checkout)}: ${conf.problemas.map(linhaDoProblema).join('; ')}; nada foi criado`, { problemas: conf.problemas });
  }
  const caminho = caminhoDaWorktree(c.raiz, c.entrega, task);
  mkdirSync(dirname(caminho), { recursive: true });
  let baseSha;
  try {
    baseSha = git(c.raiz, 'rev-parse', '--verify', `refs/heads/${base}`); // a branch provada, não o HEAD: a troca de branch no meio não muda a base
    git(c.raiz, 'worktree', 'add', '-b', branch, caminho, baseSha);
  } catch (e) {
    soltarPastaDaEntrega(c);
    throw new Falha('worktree_falhou', `git worktree add falhou: ${e.message}`);
  }
  esquecerWorktrees(c.raiz); // a lista que o módulo leu antes não tem a worktree que acabou de nascer
  let banco = 'n/a';
  let clonado = false;
  let tmp = '';
  let tmpCriado = false;
  try {
    if (!v.na) {
      banco = clonar(v.db, c.entrega, task).banco;
      clonado = true;
    }
    garantirTmp(caminho);
    ({ dir: tmp, criado: tmpCriado } = garantirTmpExterno(caminho));
    git(c.raiz, 'config', `branch.${branch}.gabaritoBase`, base);
    // FIEL-9 (a6, Emenda 2): `gabaritoBase` guarda o NOME da base; o sha dela no abrir é o que separa "commit próprio" de "nada entregue".
    git(c.raiz, 'config', `branch.${branch}.gabaritoBaseSha`, baseSha);
  } catch (e) {
    const restos = [];
    if (tmpCriado) {
      try { rmSync(tmp, { recursive: true }); } catch (e2) { restos.push(`tmpdir ${tmp} (${e2.code ?? e2.message})`); }
    }
    if (clonado) {
      try { soltar(v.db, c.entrega, task); } catch (e2) { restos.push(`banco ${banco} (${e2.message})`); }
    }
    const rem = gitOk(c.raiz, 'worktree', 'remove', caminho);
    if (!rem.ok) restos.push(`worktree ${relative(c.raiz, caminho)} (${rem.motivo})`);
    else {
      soltarPastaDaEntrega(c);
      const br = gitOk(checkout, 'branch', '-d', branch); // no checkout da entrega: noutra branch o git recusaria por "não mesclada"
      if (!br.ok) restos.push(`branch ${branch} (${br.motivo})`);
    }
    const causa = e instanceof Error ? e.message : String(e);
    throw new Falha(
      clonado || !v.na ? 'banco_falhou' : 'tmpdir_falhou',
      restos.length === 0
        ? `abrir falhou (${causa}); a worktree e a branch ${branch} criadas agora foram desfeitas`
        : `abrir falhou (${causa}); NÃO consegui desfazer tudo, ficou: ${restos.join('; ')}. Branch criada: ${branch}`,
      { desfeito: restos.length === 0, branch, worktree: caminho, restos },
    );
  }
  // GM-23 T11 (REQ-WKT-1, S7 a): só avisa pacote de workspace que resolve fora da worktree; nada é escrito nem linkado. Sem achado, a chave não existe.
  const avisoWs = workspacesForaDaWorktree(caminho);
  return comAvisoReq({ task, branch, base, worktree: caminho, tmpdir: tmp, env: { TMPDIR: tmp }, banco, ...(avisoWs.length > 0 ? { aviso: avisoWs } : {}) });
}

const caminhoAchados = (wt, rodada) => join(wt, TMP, `review-r${rodada}.md`);

/** Achados de uma rodada: arquivo regular (lstat: symlink e diretório não valem) com texto além de espaço. */
function achadosLegiveis(arq) {
  try {
    if (!lstatSync(dirname(arq)).isDirectory()) return false; // lstat: `.tmp-gabarito` symlink (para fora) não vale
    if (!lstatSync(arq).isFile()) return false;
    return readFileSync(arq, 'utf8').trim() !== '';
  } catch {
    return false;
  }
}

/** Confere, sem apagar nada, que `.tmp-gabarito` é um diretório comum (lstat: symlink e arquivo são recusados). `null` = não existe. */
function validarTmp(wt) {
  const p = join(wt, TMP);
  let st;
  try {
    st = lstatSync(p);
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw new Falha('tmpdir_invalido', `${TMP} ilegível (${e.code ?? e.message}); nada foi apagado`);
  }
  if (st.isSymbolicLink() || !st.isDirectory()) throw new Falha('tmpdir_invalido', `${TMP} não é um diretório comum (symlink ou arquivo); recusado, nada foi apagado`);
  return p;
}

/** Sujeira lida sempre igual, sem depender de `status.showUntrackedFiles` do usuário: modificado, `??` e ignorado (`!!`). */
const STATUS_SUJEIRA = ['status', '--porcelain', '--untracked-files=normal', '--ignored', '--ignore-submodules=none'];

/**
 * GM-15 T34 (emenda 7 r.5): depois de remover a worktree, a branch sem commit além da base sai (`git branch -d`, nunca --force), para reabrir não dar `branch_existe`.
 * Commit próprio, base não gravada ou `-d` recusando ⇒ a branch fica e o motivo vai no retorno.
 */
function soltarBranch(c, task) {
  const branch = ramo(c, task);
  let tip;
  let baseSha = '';
  try {
    tip = git(c.raiz, 'rev-parse', '--verify', '-q', `refs/heads/${branch}`);
  } catch {
    return { branch_removida: false, branch_motivo: `a branch ${branch} não existe mais` };
  }
  try { baseSha = git(c.raiz, 'config', '--get', `branch.${branch}.gabaritoBaseSha`); } catch { /* ausente: sem prova */ }
  if (baseSha === '') return { branch_removida: false, branch_motivo: `a branch ${branch} ficou: sem o sha da base gravado não provo que não há commit próprio` };
  if (tip !== baseSha) return { branch_removida: false, branch_motivo: `a branch ${branch} ficou: tem commit próprio além da base` };
  // GM-37 T8: no checkout da entrega (noutra branch o git recusaria por "não mesclada"), provado na hora; sem prova a branch fica. Sem checkout único, ou sem git para dizer, na raiz, como antes.
  const l = semGit.has(c.raiz) ? { caminho: c.raiz, motivo: 'sem_git' } : checkoutParaLer(c.raiz, c.entrega);
  if (l.motivo === 'principal' || l.motivo === 'secundario') {
    const p = provarCheckout(l.caminho, c.entrega, { raiz: c.raiz });
    if (!p.ok) return { branch_removida: false, branch_motivo: `a branch ${branch} ficou: ${p.causa}; com esse checkout consertado, rode git -C '${l.caminho.replaceAll("'", "'\\''")}' branch -d ${branch}` };
  }
  const r = gitOk(l.caminho, 'branch', '-d', branch);
  return r.ok ? { branch_removida: true } : { branch_removida: false, branch_motivo: `a branch ${branch} ficou: git branch -d recusou (${r.motivo})` };
}

function fechar(c, task) {
  const wt = worktreeViva(c, task);
  const tmpValido = validarTmp(wt);
  const tmpFora = validarTmpExterno(wt);
  try {
    git(wt, 'symbolic-ref', '-q', 'HEAD');
  } catch {
    throw new Falha('head_solto', `a worktree ${task} está em HEAD solto: um commit nela não pertence a branch nenhuma e se perderia; foi MANTIDA, junto do banco`);
  }
  const linhasStatus = git(wt, ...STATUS_SUJEIRA).split('\n').filter(Boolean);
  const sujas = linhasStatus.filter((l) => !l.startsWith('!! '));
  if (sujas.length > 0) {
    throw new Falha('worktree_suja', `a worktree ${task} tem ${sujas.length} item(ns) não commitado(s) ou não rastreado(s) e foi MANTIDA, junto do banco: ${sujas.slice(0, 10).join(' | ')}`, { sujeira: sujas.slice(0, 20) });
  }
  // Ignorado é regenerável (o repo o declarou em .gitignore): sai com a worktree e é relatado, nunca em silêncio.
  const ignorados = linhasStatus.filter((l) => l.startsWith('!! ') && l.slice(3).replace(/\/$/, '') !== TMP).map((l) => l.slice(3));
  const { cfg } = lerConfig(c); // a mesma config com que o `abrir` clonou o banco
  const v = validarDb(cfg ?? {});
  if (!v.ok) throw new Falha('db_invalido', v.erro);
  let banco = 'n/a';
  if (!v.na) {
    try {
      banco = soltar(v.db, c.entrega, task).estado;
    } catch (e) {
      throw new Falha('banco_nao_solto', `o banco da task ${task} não foi solto (${e.message}); a worktree foi mantida`);
    }
  }
  const aviso = v.na || banco === 'ausente' ? avisoDeBancoEsquecido(c, task, cfg?.db) : [];
  if (tmpValido !== null) {
    try {
      rmSync(tmpValido, { recursive: true });
    } catch (e) {
      throw new Falha('tmpdir_falhou', `não consegui apagar ${TMP}: ${e.code ?? e.message}; a worktree foi mantida`, { banco });
    }
  }
  if (tmpFora !== null) {
    try {
      rmSync(tmpFora, { recursive: true });
    } catch (e) {
      throw new Falha('tmpdir_falhou', `não consegui apagar ${tmpFora}: ${e.code ?? e.message}; a worktree foi mantida`, { banco });
    }
  }
  try {
    git(c.raiz, 'worktree', 'remove', wt);
  } catch (e) {
    throw new Falha('remove_falhou', `git worktree remove (sem --force) recusou: ${e.message}; a worktree foi mantida`, { banco });
  }
  if (existsSync(wt)) throw new Falha('remove_falhou', `git worktree remove saiu sem erro, mas ${relative(c.raiz, wt)} continua existindo`, { banco });
  soltarPastaDaEntrega(c); // a última task fechada leva a pasta da entrega
  const br = soltarBranch(c, task);
  return { task, worktree: wt, removida: true, banco, ignorados_removidos: ignorados, ...br, ...(aviso.length > 0 ? { aviso } : {}) };
}

/**
 * GM-37 T8: o `fechar` não achou banco para soltar e a config do commit em que a task abriu tem um `db` que não é o lido agora (`db`: ausente ou outro; o checkout da entrega sumiu, foi recriado ou trocado):
 * o banco clonado pode ter ficado, e o aviso traz o comando que o solta.
 */
function avisoDeBancoEsquecido(c, task, db) {
  let cfg;
  try { cfg = configDoCommit(c.raiz, git(c.raiz, 'config', '--get', `branch.${ramo(c, task)}.gabaritoBaseSha`)); } catch { return []; /* sem a base gravada: nada a comparar */ }
  if (cfg.db === undefined || isDeepStrictEqual(cfg.db, db)) return [];
  return [`o banco ${nomeBanco(c.entrega, task)} pode ter ficado: a config do commit em que ${task} abriu tem db, e a lida agora${noCheckout(c, checkoutDe(c)) || ' na raiz principal'} ${db === undefined ? 'não' : 'tem outro'}; numa pasta com a config da entrega, rode db-template.mjs soltar ${task} --entrega ${c.entrega}`];
}

/**
 * GM-23 T7 (REQ-MUT-1, S4): `t.mutacoes` DENTRO do escopo da task é da branch revisada: lê `git show <sha>:<caminho>` (o sha aprovado no `integrar`, o do
 * último `task.concluida` no `iniciar revisor`). Fora do escopo (ex.: legado em `.harness/`, não rastreado) lê da árvore do checkout da entrega (GM-37 T8), onde o comando `mutacoes` grava.
 * `sha` ausente ⇒ essa mesma árvore (nada foi concluído para ler).
 */
function posicaoDasMutacoes(c, plano, eventos, t, wt) {
  const checkout = checkoutDe(c);
  const arq = resolve(checkout, t.mutacoes);
  const rel = relative(checkout, arq);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) throw new Falha('mutacoes_invalidas', `mutacoes "${t.mutacoes}" aponta para fora da raiz do repositório`);
  const norm = normalizarCaminho(rel);
  const noEscopo = norm !== null && dentroDoEscopo(escopo(wt, escopoDaTask(plano, projetarEmendas(eventos), t.id)), norm);
  return { arq, norm, noEscopo, onde: noCheckout(c, checkout) };
}

function carregarMutacoes(c, plano, eventos, t, sha, wt) {
  if (t.mutacoes === undefined) return undefined;
  const { arq, norm, noEscopo, onde } = posicaoDasMutacoes(c, plano, eventos, t, wt);
  let lista;
  try {
    if (noEscopo && typeof sha === 'string') {
      lista = JSON.parse(git(c.raiz, 'show', `${sha}:${norm}`));
    } else {
      if (!statSync(arq).isFile()) throw new Error('não é arquivo');
      lista = JSON.parse(readFileSync(arq, 'utf8'));
    }
  } catch (e) {
    throw new Falha('mutacoes_invalidas', `mutacoes ${t.mutacoes}${noEscopo && typeof sha === 'string' ? ` em ${sha.slice(0, 12)}` : onde}: ${e.code ?? String(e.message).split('\n')[0]}`);
  }
  if (!Array.isArray(lista) || lista.length === 0) throw new Falha('mutacoes_invalidas', `mutacoes ${t.mutacoes}: esperado lista não vazia`);
  return lista;
}

// `escopo` (diretório vira `dir/`) vive em plano-executavel.mjs: o conferir do abrir e o gate do integrar usam a mesma função.

function suitesDaTask(wt, t) {
  if (t.teste_afetado === undefined) return undefined;
  try {
    const cfg = JSON.parse(readFileSync(join(wt, 'harness.config.json'), 'utf8'));
    const base = cfg?.gates?.suites;
    return Array.isArray(base) ? [...base, { nome: 'teste_afetado', cmd: t.teste_afetado, serial: true }] : undefined;
  } catch {
    return undefined; // o gate lê o mesmo arquivo e reprova com a causa
  }
}

/**
 * `integrar` é tudo ou nada na branch: a falha depois de mexer nela (rebase, gate, merge) devolve `refs/heads/<branch>`
 * ao commit revisado, para a próxima `integrar` não cair em `commit_nao_revisado`. Decide pelo ESTADO medido, não pelo erro:
 * (1) commit que o gate deixou na branch (topo diferente do alvo que ele avaliou) vai antes para `wt-preservado/*`, e se isso falha
 * nada é movido; (2) HEAD na branch da task: `reset --keep`; (3) HEAD em outra branch ou solto: o HEAD não é tocado, só a ref
 * volta, com troca condicional. Só `merge_nao_confirmado` (o merge pode ter entrado) fica sem volta. Commit em ref ou no HEAD ao fim da suíte
 * segue alcançável em toda saída; commit que a própria suíte abandonou antes de terminar está fora.
 */
function devolver(c, wt, branch, revisado, alvo, e) {
  if (!(e instanceof Falha) || e.erro === 'merge_nao_confirmado') return e;
  if (e.erro === 'rebase_conflito' && e.extra?.abortado === false) {
    e.message += `; a ${branch} não foi movida pelo rebase (segue em ${revisado.slice(0, 12)}), mas a worktree continua em rebase`;
    return e;
  }
  const motivos = [];
  const extra = { ...e.extra };
  const ref = `refs/heads/${branch}`;
  let topo = '';
  try { topo = git(wt, 'rev-parse', ref); } catch (e1) { motivos.push(`rev-parse ${ref}: ${String(e1.message ?? e1)}`); }
  let preservadoOk = topo !== '';
  const preservar = (sha) => {
    const nome = `wt-preservado/${c.entrega}-${c.taskDevolvida}-${sha.slice(0, 12)}`;
    const pr = gitOk(wt, 'branch', nome, sha);
    let existe = false;
    if (!pr.ok) { try { existe = git(wt, 'rev-parse', `refs/heads/${nome}`) === sha; } catch { /* sem a branch */ } }
    if (pr.ok || existe) return nome;
    preservadoOk = false;
    motivos.push(`não consegui preservar o commit ${sha.slice(0, 12)} em ${nome}: ${pr.motivo}`);
    return undefined;
  };
  if (topo !== '' && topo !== revisado && topo !== alvo) {
    extra.preservado = preservar(topo);
    if (extra.preservado !== undefined) extra.topo = topo;
  }
  let cabeca = '';
  try { cabeca = git(wt, 'symbolic-ref', '-q', 'HEAD'); } catch { /* solto */ }
  if (cabeca === '') {
    // HEAD solto: nenhuma branch segura o que ele aponta, e `git checkout` da saída o abandonaria.
    let solto = '';
    try { solto = git(wt, 'rev-parse', 'HEAD'); } catch (e2) { preservadoOk = false; motivos.push(`rev-parse HEAD: ${String(e2.message ?? e2)}`); }
    if (solto !== '' && solto !== topo) {
      extra.preservado_solto = preservar(solto);
      if (extra.preservado_solto !== undefined) extra.topo_solto = solto;
    }
  }
  let confere = false;
  if (preservadoOk) {
    if (cabeca === ref) {
      const rs = gitOk(wt, 'reset', '--keep', revisado);
      if (!rs.ok) motivos.push(`reset --keep: ${rs.motivo}`);
      try {
        confere = git(wt, 'rev-parse', ref) === revisado && git(wt, 'rev-parse', 'HEAD') === revisado && git(wt, 'symbolic-ref', '-q', 'HEAD') === ref;
      } catch (e3) {
        motivos.push(String(e3.message ?? e3));
      }
    } else {
      const ur = gitOk(wt, 'update-ref', ref, revisado, topo);
      if (!ur.ok) motivos.push(`update-ref: ${ur.motivo}`);
      let refVoltou = false;
      try { refVoltou = git(wt, 'rev-parse', ref) === revisado; } catch (e3) { motivos.push(String(e3.message ?? e3)); }
      extra.branch_voltou = refVoltou;
      extra.head_em = cabeca === '' ? 'solto' : cabeca;
    }
  }
  extra.voltou = confere;
  let cita = extra.preservado ? `; o commit ${topo.slice(0, 12)} que não foi revisado foi preservado em ${extra.preservado}` : '';
  if (extra.preservado_solto) cita += `; o commit ${extra.topo_solto.slice(0, 12)} do HEAD solto foi preservado em ${extra.preservado_solto}`;
  if (confere) {
    e.message += `; a ${branch} voltou ao commit revisado ${revisado.slice(0, 12)}${cita}`;
  } else if (extra.head_em !== undefined) {
    e.message += `; o HEAD da worktree está em ${extra.head_em}, não na ${branch}: NÃO foi tocado; a ${branch} ${extra.branch_voltou ? 'voltou' : 'NÃO voltou'} ao commit revisado ${revisado.slice(0, 12)}${cita}; faça \`git checkout ${branch}\` com a árvore limpa e repita integrar${motivos.length ? ` (${motivos.join(' / ')})` : ''}`;
  } else {
    e.message += `; E a volta da ${branch} ao commit revisado ${revisado.slice(0, 12)} FALHOU (${motivos.join(' / ') || 'a branch não está no commit revisado'})${cita}: confira à mão${extra.preservado || extra.preservado_solto ? '' : ', nada foi movido ou apagado por esta volta'}`;
  }
  e.extra = extra;
  return e;
}

async function integrar(c, plano, task, opcoes = {}) {
  recusarSePublicada(c);
  const t = tarefa(plano, task);
  const eventos = lerDiarioEstrito(c.dirEntrega);
  if (diarioInvalido(plano, eventos)) throw new Falha('diario_invalido', 'o diário da entrega não passa na tabela de transições; integrar recusado');
  if (!podeIntegrar(plano, eventos, task)) throw new Falha('nao_integravel', `a task ${task} não está aprovada com toda a cadeia de dependências integrada`, { merge: false, evento: false });
  const wt = worktreeViva(c, task);
  const sujo = git(wt, ...STATUS_SUJEIRA).split('\n').filter((l) => l !== '' && !l.startsWith('!! '));
  if (sujo.length > 0) throw new Falha('worktree_suja', `a worktree ${task} tem trabalho não commitado ou não rastreado; nada foi feito: ${sujo.slice(0, 10).join(' | ')}`, { merge: false, evento: false });
  const branch = ramo(c, task);
  const nada = { merge: false, evento: false };
  let mutacoesMedidas;
  let relatoVerde = []; // só `desvio:`/`aviso:` do gate (T16); o relato completo fica no ramo reprovado

  // O que o gate aprova é exatamente o que entra: a base vem do `abrir`, o HEAD é a branch da task e o commit é o que o revisor viu.
  let baseGravada = '';
  try { baseGravada = git(c.raiz, 'config', '--get', `branch.${branch}.gabaritoBase`); } catch { /* ausente */ }
  if (baseGravada === '') throw new Falha('base_divergente', `a base de ${branch} não está gravada (branch.${branch}.gabaritoBase): não sei onde integrar; nada foi feito`, nada);
  const { caminho: checkoutAntes, branch: base } = destinoDaEscrita(c, 'base_divergente', nada);
  if (base !== baseGravada) throw new Falha('base_divergente', `o checkout ${checkoutAntes} está em ${base}, mas ${branch} foi aberta sobre ${baseGravada}: volte a ${baseGravada} nele e repita; nada foi feito`, nada);
  let cabeca = '';
  try { cabeca = git(wt, 'symbolic-ref', '-q', 'HEAD'); } catch { /* solto */ }
  if (cabeca !== `refs/heads/${branch}`) throw new Falha('head_divergente', `o HEAD da worktree ${task} é ${cabeca === '' ? 'solto' : cabeca}, não refs/heads/${branch}: o que o gate avaliaria não é o que entraria; nada foi feito`, nada);
  const ord = ordenar(eventos);
  const concluidas = (ord.ok ? ord.eventos : []).filter((e) => e.tipo === 'task.concluida' && e.dados?.task === task);
  const revisado = concluidas.at(-1)?.dados?.sha;
  const atual = git(wt, 'rev-parse', `refs/heads/${branch}`);
  if (typeof revisado !== 'string' || revisado !== atual) {
    throw new Falha('commit_nao_revisado', `o HEAD de ${branch} (${atual.slice(0, 12)}) não é o commit de task.concluida (${typeof revisado === 'string' ? revisado.slice(0, 12) : 'sem sha'}): há commit que ninguém revisou; nada foi feito`, nada);
  }
  // Emenda 12 (FIEL-8 c): o último APROVADO na ordem precisa ser do `revisado`; ordem torta (relógio entre sessões) recusa, nunca integra.
  // APROVADO sem `sha` (diário 2.0.0) segue só a guarda por ordem acima.
  const aprovado = (ord.ok ? ord.eventos : []).filter((e) => e.tipo === 'review.veredito' && e.dados?.task === task && e.dados?.veredito === 'APROVADO').at(-1);
  if (aprovado !== undefined && Object.hasOwn(aprovado.dados, 'sha') && aprovado.dados.sha !== revisado) {
    throw new Falha('commit_nao_revisado', `o último APROVADO de ${task} é do commit ${String(aprovado.dados.sha).slice(0, 12)}, não do ${revisado.slice(0, 12)} que entraria: há commit que ninguém revisou; nada foi feito`, nada);
  }
  // (a6) FIEL-9: o sha aprovado (`revisado`, lido 1 vez do último task.concluida e já comparado com o HEAD em (a5)) já está na base?
  // 0 ⇒ caminho "já na base"; 1 ⇒ caminho normal; qualquer outro código ⇒ não sei, nada é feito.
  let naBase = (opcoes.ancestral ?? ehAncestral)(c.raiz, revisado, `refs/heads/${base}`);
  // Emenda 2: o caminho (b) só vale com ao menos 1 commit próprio desde a base do `abrir` (o aprovado nem igual nem ancestral dela).
  // Sem commit próprio, ou sem o sha da base gravado para provar, segue o caminho normal, que recusa como antes no gate (A3: 0 commits contra a base).
  if (naBase === 0) {
    let baseAbrir = '';
    try { baseAbrir = git(c.raiz, 'config', '--get', `branch.${branch}.gabaritoBaseSha`); } catch { /* ausente: sem prova */ }
    const proprio = baseAbrir === '' ? 0 : (opcoes.ancestral ?? ehAncestral)(c.raiz, revisado, baseAbrir);
    if (proprio !== 0 && proprio !== 1) {
      throw new Falha('ancestral_indeterminado', `git merge-base --is-ancestor ${revisado.slice(0, 12)} ${baseAbrir.slice(0, 12)} saiu com ${proprio === null ? 'sinal ou erro' : `código ${proprio}`}: não sei se ${task} tem commit próprio desde a base do abrir; nada foi feito`, nada);
    }
    // Emenda 3: exceção DECLARADA, nunca implícita — um `desvio` da mesma task citando o sha aprovado (T0 commitada na base antes do `abrir`).
    if (proprio === 0 && !desvioCitaSha(c, ord.ok ? ord.eventos : [], task, revisado)) naBase = 1;
  }
  if (naBase === 0) return integrarJaNaBase(c, plano, ord.ok ? ord.eventos : [], task, branch, base, revisado);
  if (naBase !== 1) {
    throw new Falha('ancestral_indeterminado', `git merge-base --is-ancestor ${revisado.slice(0, 12)} ${base} saiu com ${naBase === null ? 'sinal ou erro' : `código ${naBase}`}: não sei se o commit aprovado já está na base; nada foi feito`, nada);
  }
  const mutacoes = carregarMutacoes(c, plano, eventos, t, revisado, wt);
  const escEfetivo = escopo(wt, escopoDaTask(plano, projetarEmendas(eventos), task));
  if (mutacoes !== undefined) {
    // GM-32 T14 (REQ-GAT-1, REQ-GAT-4): antes de qualquer rebase e do gate, com o commit revisado: banco sem restauro que nasceu com a task e arquivo de mutações que divergiu da base.
    let cfgDoCommit;
    try { cfgDoCommit = JSON.parse(git(wt, 'show', `${revisado}:harness.config.json`)); } catch { cfgDoCommit = undefined; /* o gate reprova a config ilegível com a causa */ }
    loopIntegrar.conferirBanco({ raiz: c.raiz, t, dentro: (a) => dentroDoEscopo(escEfetivo, a), cfg: cfgDoCommit, lista: mutacoes, Falha });
    const { norm, noEscopo } = posicaoDasMutacoes(c, plano, eventos, t, wt);
    loopIntegrar.conferirDivergencia({ git, wt, entrega: c.entrega, task, base, revisado, norm, noEscopo, Falha });
  }
  // GM-32 T14 (REQ-GAT-3): base ancestral da task ⇒ sem rebase; sem ser, e com merge na task ⇒ `--rebase-merges`; o resto, como antes.
  const ancestralDaBase = ehAncestral(c.raiz, `refs/heads/${base}`, revisado);
  if (ancestralDaBase !== 0 && ancestralDaBase !== 1) {
    throw new Falha('ancestral_indeterminado', `git merge-base --is-ancestor ${base} ${revisado.slice(0, 12)} saiu com ${ancestralDaBase === null ? 'sinal ou erro' : `código ${ancestralDaBase}`}: não sei se a base já está na task; nada foi feito`, nada);
  }
  const comMerge = loopIntegrar.temMerge(git, wt, base, revisado);
  const estrategia = loopIntegrar.estrategiaDeRebase({ ancestral: ancestralDaBase === 0, merge: comMerge });
  let linhaPrincipal;
  let relatoMerges = [];
  if (comMerge) {
    const nomeDaLinha = lerBaseDaEntrega(c.raiz, { lerConfigEntrega, resolverBaseEntrega }).resolvida.base;
    linhaPrincipal = loopIntegrar.lerLinhaPrincipal({ git, raiz: c.raiz, nome: nomeDaLinha, Falha }).ref;
    const merges = loopIntegrar.conferirMerges({ git, ambienteGit, wt, base, revisado, linha: linhaPrincipal, escopoEfetivo: escEfetivo, Falha });
    loopIntegrar.recusarMergeForaDoEscopo(merges, Falha);
    // O rebase refaz todo merge de base..revisado, também os da própria linha principal: a guarda confere esses (só ela; o escopo segue com os da task).
    const reescritos = estrategia === 'rebase-merges' ? loopIntegrar.conferirMerges({ git, ambienteGit, wt, base, revisado, linha: null, escopoEfetivo: escEfetivo, Falha }) : merges;
    loopIntegrar.recusarMergeAMaoSemBase({ merges: reescritos, estrategia, entrega: c.entrega, task, base, Falha });
    relatoMerges = loopIntegrar.relatoDosMerges(merges).map((l) => `aviso: ${l}`);
  }
  let alvo;
  try {
    try {
      if (estrategia !== 'nenhum') git(wt, 'rebase', ...(estrategia === 'rebase-merges' ? ['--rebase-merges'] : []), `refs/heads/${base}`);
    } catch (e) {
      const gitDir = (n) => resolve(wt, git(wt, 'rev-parse', '--git-path', n));
      const emCurso = ['rebase-merge', 'rebase-apply'].some((n) => existsSync(gitDir(n)));
      if (!emCurso) throw new Falha('rebase_falhou', `git rebase falhou sem deixar rebase em curso: ${e.message}`, nada);
      const ab = gitOk(wt, 'rebase', '--abort');
      throw new Falha(
        'rebase_conflito',
        ab.ok
          ? `rebase da ${branch} sobre ${base} deu conflito e foi abortado; a task NÃO foi integrada: ${e.message}`
          : `rebase da ${branch} sobre ${base} deu conflito e \`git rebase --abort\` FALHOU (${ab.motivo}); a worktree ${relative(c.raiz, wt)} segue em rebase, nada foi apagado: resolva ou aborte à mão`,
        { ...nada, abortado: ab.ok },
      );
    }
    alvo = git(wt, 'rev-parse', 'HEAD');

    garantirTmp(wt);
    const tmp = garantirTmpExterno(wt).dir;
    const tmpAntes = process.env.TMPDIR;
    process.env.TMPDIR = tmp;
    let r;
    try {
      r = await (opcoes.avaliar ?? avaliar)({ wt, base: `refs/heads/${base}`, card: c.entrega, files: escEfetivo, mutacoes, suites: suitesDaTask(wt, t), recursos: t.recursos, linhaPrincipal });
    } catch (e) {
      throw new Falha('gate_erro', `o gate falhou ao rodar: ${e.message}; sem merge nem evento`, nada);
    } finally {
      // `fechar` recalcula o nome a partir de `tmpdir()`: com o TMPDIR do gate ainda no ambiente, o nome sairia dentro do próprio.
      if (tmpAntes === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = tmpAntes;
    }
    relatoVerde = [...relatoMerges, ...r.relato.filter((l) => /^(desvio|aviso): /.test(l))];
    if (r.reprova > 0) {
      // GM-33 T37 (REQ-CTX-1): o relato inteiro vai a arquivo da entrega e `bloqueia` leva 1 linha por falha; `relato` fica como estava (nenhum campo some)
      const arquivoDoGate = loopRecibo.gravarRelatoDoGate(c, task, r.relato);
      const falhas = loopRecibo.falhasDoGate(r.relato);
      throw new Falha('gate_reprovado', `gate reprovado (${r.reprova}); sem merge nem evento`, {
        ...nada, relato: r.relato, ...(falhas.length > 0 ? { bloqueia: falhas } : {}),
        ...(arquivoDoGate.relatorio !== undefined ? { relatorio: arquivoDoGate.relatorio } : {}), ...(arquivoDoGate.aviso !== undefined ? { aviso: [arquivoDoGate.aviso] } : {}),
      });
    }
    // `task.integrada.mutacoes` (E4): o que o gate mediu. `mortas < total` só com ALERTA de tempo ~zero (a mutação VIVA reprova antes). A forma é conferida
    // AQUI, antes do merge: depois dele, o dado torto viraria "merge ENTROU, evento NÃO gravado".
    mutacoesMedidas = { total: mutacoes === undefined ? 0 : mutacoes.length, mortas: r.mutacoes };
    const tortura = formaInvalida('task.integrada', { task, sha: alvo, mutacoes: mutacoesMedidas });
    if (tortura !== null) throw new Falha('gate_erro', `o gate devolveu mutações fora da forma (${tortura}); sem merge nem evento`, nada);
    if (git(wt, 'rev-parse', 'HEAD') !== alvo || git(wt, 'rev-parse', `refs/heads/${branch}`) !== alvo) {
      throw new Falha('head_mudou', `o HEAD da ${branch} mudou entre o gate (${alvo.slice(0, 12)}) e o merge: o gate não viu o que entraria; sem merge nem evento`, nada);
    }
    esquecerWorktrees(c.raiz); // o gate demorou: o checkout da entrega pode ter mudado de branch ou de pasta, e a pasta antiga da task (que o fechar solta abaixo) ter passado a outra entrega
    const destino = destinoDaEscrita(c, 'base_divergente', nada, 'sem merge nem evento');
    if (destino.branch !== base) throw new Falha('base_divergente', `o checkout ${destino.caminho} deixou ${base} antes do merge (está em ${destino.branch}): volte a ${base} nele e repita; sem merge nem evento`, nada);

    const baseAntes = git(c.raiz, 'rev-parse', `refs/heads/${base}`);
    let saidaMerge;
    try {
      saidaMerge = git(destino.caminho, 'merge', '--ff-only', alvo);
    } catch (e) {
      throw new Falha('merge_falhou', `git merge --ff-only da ${branch} em ${base}${noCheckout(c, destino.caminho)} falhou: ${e.message}; sem evento`, nada);
    }
    let baseDepois;
    try {
      baseDepois = git(c.raiz, 'rev-parse', `refs/heads/${base}`);
    } catch (e) {
      throw new Falha('merge_nao_confirmado', `não consegui conferir ${base} depois do merge (${e.message}); sem evento`, { merge: null, evento: false });
    }
    if (baseDepois !== alvo || baseAntes === alvo || /already up to date/i.test(saidaMerge)) {
      throw new Falha('merge_sem_efeito', `o merge de ${alvo.slice(0, 12)} não mudou ${base} (antes ${baseAntes.slice(0, 12)}, depois ${baseDepois.slice(0, 12)}); sem evento`, nada);
    }
  } catch (e) {
    throw devolver({ ...c, taskDevolvida: task }, wt, branch, revisado, alvo, e);
  }

  try {
    gravar(c, plano, 'task.integrada', { task, sha: alvo, mutacoes: mutacoesMedidas });
  } catch (e) {
    const causa = e instanceof Falha ? `${e.erro}: ${e.message}` : String(e.message ?? e);
    throw new Falha('evento_nao_gravado', `o merge da ${branch} ENTROU em ${base}, mas o evento task.integrada NÃO foi gravado (${causa}); fechar não foi chamado`, { merge: true, evento: false });
  }
  let fechada;
  try {
    fechada = fechar(c, task);
  } catch (e) {
    const causa = e instanceof Falha ? `${e.erro}: ${e.message}` : String(e.message ?? e);
    throw new Falha('fechar_falhou', `o merge entrou e o evento task.integrada foi gravado, mas fechar falhou (${causa})`, { merge: true, evento: true, causa: e.erro });
  }
  return { task, branch, base, merge: true, sha: alvo, evento: true, fechada: true, banco: fechada.banco, ignorados_removidos: fechada.ignorados_removidos, mutacoes: mutacoesMedidas, relato: relatoVerde };
}

/**
 * Emenda 3 (FIEL-9 a6): algum `desvio` da MESMA task cita o sha aprovado em `evidencia` ou num item de `arquivos`? Cita = um token hexadecimal
 * minúsculo isolado (fronteira de palavra, 7 a 40 caracteres) que é o sha completo, ou prefixo dele com >= 7 que o git resolve SÓ para ele
 * (`rev-parse --verify` recusa prefixo ambíguo). Menos de 7, maiúsculas, colado a outra letra ou com caractere a mais: não cita.
 */
function desvioCitaSha(c, eventos, task, sha) {
  const cita = (tok) => {
    if (tok === sha) return true;
    if (tok.length >= 40 || !sha.startsWith(tok)) return false;
    try { return git(c.raiz, 'rev-parse', '--verify', '--quiet', '--end-of-options', tok) === sha; } catch { return false; }
  };
  return eventos.some((e) => {
    if (e.tipo !== 'desvio' || e.dados?.task !== task) return false;
    const textos = [e.dados.evidencia, ...(Array.isArray(e.dados.arquivos) ? e.dados.arquivos : [])].filter((t) => typeof t === 'string');
    return textos.some((t) => (t.match(/(?<![0-9A-Za-z])[0-9a-f]{7,40}(?![0-9A-Za-z])/g) ?? []).some(cita));
  });
}

/** `git merge-base --is-ancestor`: o código de saída (0 é ancestral, 1 não é), `null` se o git nem rodou, morreu por sinal ou estourou o orçamento do processo. */
function ehAncestral(cwd, ancestral, descendente) {
  try {
    const r = comPrazoGit((prazo) => spawnSync('git', ['-C', cwd, 'merge-base', '--is-ancestor', ancestral, descendente], { stdio: 'ignore', env: ambienteGit(), ...prazo }), { soOrcamento: true });
    return r.error ? null : r.status;
  } catch { return null; }
}

/**
 * FIEL-9 (b4): o que já verificou o commit que entrou direto na base. (i) a 1ª integração com gate (sem `ja_na_base`) cujo sha descende dele;
 * senão (ii) o próximo integrar, só se resta task do plano fora de `integrada`; senão (iii) a CI do pedido de revisão. Nunca promete integração que não virá.
 */
function coberturaJaNaBase(c, plano, ord, task, alvo) {
  const cobriu = ord.find((e) => e.tipo === 'task.integrada' && e.dados?.ja_na_base !== true && typeof e.dados?.sha === 'string' && ehAncestral(c.raiz, alvo, e.dados.sha) === 0);
  if (cobriu !== undefined) return `o gate da integração de ${cobriu.dados.task} já rodou sobre ele`;
  const integrada = (id) => {
    const r = estadoDe(ord.filter((e) => TIPOS_DE_TASK.includes(e.tipo) && e.dados?.task === id));
    return !('invalido' in r) && r.estado === 'integrada';
  };
  const resta = plano.tasks.some((t) => t.id !== task && !integrada(t.id));
  return resta
    ? 'nenhum gate rodou sobre ele ainda; o próximo integrar roda sobre ele'
    : 'nenhum gate rodou sobre ele e não há outro integrar: a CI do pedido de revisão é a 1ª verificação, e o merge espera ela verde';
}

/**
 * FIEL-9 (b): o commit aprovado já é ancestral da base. Sem rebase, sem gate, sem merge: a branch e a base não se movem. Grava `task.integrada`
 * com o MESMO `alvo` que (a5) comparou e (a6) testou (nada é relido) e fecha a worktree como o caminho normal.
 */
function integrarJaNaBase(c, plano, ord, task, branch, base, alvo) {
  const aviso = `aviso: ${task} já estava na base (${alvo.slice(0, 12)} é ancestral de ${base}): integrada sem merge, sem rebase e sem gate; ${coberturaJaNaBase(c, plano, ord, task, alvo)}`;
  try {
    gravar(c, plano, 'task.integrada', { task, sha: alvo, ja_na_base: true });
  } catch (e) {
    const causa = e instanceof Falha ? `${e.erro}: ${e.message}` : String(e.message ?? e);
    throw new Falha('evento_nao_gravado', `${task} já estava na base, mas o evento task.integrada NÃO foi gravado (${causa}); nada foi movido e fechar não foi chamado`, { merge: false, evento: false });
  }
  let fechada;
  esquecerWorktrees(c.raiz); // a mesma releitura do caminho com gate: fecha pelo que o git diz agora
  try {
    fechada = fechar(c, task);
  } catch (e) {
    const causa = e instanceof Falha ? `${e.erro}: ${e.message}` : String(e.message ?? e);
    throw new Falha('fechar_falhou', `${task} já estava na base e o evento task.integrada foi gravado, mas fechar falhou (${causa})`, { merge: false, evento: true, causa: e.erro });
  }
  return { task, branch, base, merge: false, sha: alvo, ja_na_base: true, evento: true, fechada: true, banco: fechada.banco, ignorados_removidos: fechada.ignorados_removidos, relato: [aviso] };
}

// ─────────────────────────────────────────────────────────────── proxima

function inteiroPositivo(v) {
  return Number.isSafeInteger(v) && v >= 1;
}

const CAPACIDADE_CLI = join(dirname(fileURLToPath(import.meta.url)), 'capacidade.mjs');
const CAPACIDADE_TIMEOUT_MS = 30_000;

/**
 * Slots da máquina: a saída de `capacidade.mjs --medido --json` (REQ-SLOT-1). Medição falhando, comando que não roda, saída que
 * não é JSON ou `slots` que não é inteiro >= 1 ⇒ 1 slot e aviso; nunca um número alto por omissão. `rodar` é injetável nos testes.
 */
export function slotsDaCapacidade(raiz, rodar = (args, opts) => spawnSync(process.execPath, args, opts)) {
  const um = (aviso) => ({ slots: 1, aviso: `slots: 1 slot, ${aviso}` });
  let r;
  try {
    r = rodar([CAPACIDADE_CLI, '--medido', '--json', '--root', raiz], { cwd: raiz, encoding: 'utf8', timeout: CAPACIDADE_TIMEOUT_MS, maxBuffer: 1024 * 1024 });
  } catch (e) {
    return um(`capacidade.mjs não rodou (${e.message})`);
  }
  if (r.error) return um(`capacidade.mjs não rodou (${r.error.message})`);
  if (r.signal) return um(`capacidade.mjs morreu por sinal ${r.signal}`);
  if (r.status !== 0) return um(`capacidade.mjs saiu com rc ${r.status}${r.stderr ? ` (${String(r.stderr).trim().split('\n')[0]})` : ''}`);
  let j;
  try { j = JSON.parse(String(r.stdout)); } catch { return um('saída de capacidade.mjs não é JSON'); }
  if (j === null || typeof j !== 'object' || Array.isArray(j)) return um('saída de capacidade.mjs não é um objeto JSON');
  if (!inteiroPositivo(j.slots)) return um(`capacidade.mjs devolveu slots inválido (${JSON.stringify(j.slots)}): esperado inteiro >= 1`);
  // Redução (memória, disco, carga) traz o motivo: `motivo` que não começa por `slots_max` vira aviso, somado ao que já havia.
  // `motivo` ausente ou não texto não lança e não muda `slots`.
  const avisos = [];
  if (typeof j.aviso === 'string' && j.aviso !== '') avisos.push(`slots: ${j.aviso}`);
  if (typeof j.motivo === 'string' && j.motivo !== '' && !j.motivo.startsWith('slots_max')) avisos.push(`slots: ${j.slots}, ${j.motivo}`);
  return { slots: j.slots, aviso: avisos.length > 0 ? avisos.join('; ') : null };
}

/**
 * GM-23 T11 (REQ-CAP-1): de onde saíram os slots, pela MESMA leitura do cartão de sessão (`lerCapacidade(raiz).origem`, `cartao-sessao.mjs:284`),
 * no mesmo texto que o cartão põe depois de `capacidade.json: `. Sem suíte e data registradas é "sem calibração" (nunca "calibrado com" inventado).
 */
function origemDosSlots(raiz) {
  // o mesmo hostname com que `capacidade.mjs --medido` calculou os slots (GABARITO_CAP_HOSTNAME só existe nos testes)
  const lido = lerCapacidade(raiz, process.env.GABARITO_CAP_HOSTNAME || undefined);
  if (lido.origem) return textoOrigemCapacidade(lido.origem);
  const motivo = lido.aviso ?? 'capacidade.json sem suite e data de calibração';
  return motivo.startsWith('sem calibração') ? motivo : `sem calibração: ${motivo}`;
}

function sinaisDe(c, cfg, eventos, flags) {
  const aviso = [];
  const loopBruto = cfg?.loop;
  const loop = loopBruto !== null && typeof loopBruto === 'object' && !Array.isArray(loopBruto) ? loopBruto : {};
  // A fonte dos slots é a medição. `loop.slots` do config só REDUZ: valor ausente não muda nada; presente e inválido
  // (inclusive `loop` que não é objeto) vale 1 slot e aviso, nunca a medição inteira.
  const medido = slotsDaCapacidade(c.raiz);
  if (medido.aviso) aviso.push(medido.aviso);
  let slots = medido.slots;
  const slotsCfg = Object.hasOwn(loop, 'slots') ? loop.slots : undefined;
  if (cfg !== null && cfg !== undefined && loopBruto !== undefined && loop !== loopBruto) {
    slots = 1;
    aviso.push('loop.slots ilegível: `loop` em harness.config.json não é um objeto; 1 slot, a medição não vence config ilegível');
  } else if (slotsCfg !== undefined) {
    if (inteiroPositivo(slotsCfg)) slots = Math.min(slots, slotsCfg);
    else { slots = 1; aviso.push('loop.slots inválido em harness.config.json (esperado inteiro >= 1): 1 slot'); }
  }

  let tetoTokens = null;
  if (Object.hasOwn(loop, 'tetoTokens')) {
    if (!inteiroPositivo(loop.tetoTokens)) throw new Falha('config_invalida', 'loop.tetoTokens inválido: esperado inteiro >= 1 (um teto ilegível não pode virar "sem teto")');
    tetoTokens = loop.tetoTokens;
  }

  // Tokens gastos = entrada + saída + criação de cache de todo `custo.medicao`; leitura de cache não conta (é o que o cache poupa).
  let tokens = null;
  for (const e of eventos) {
    if (e.tipo !== 'custo.medicao') continue;
    let soma = 0;
    for (const campo of ['input_tokens', 'output_tokens', 'cache_creation', 'cache_read']) {
      const n = e.dados?.[campo];
      if (n === undefined) continue;
      if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) throw new Falha('diario_invalido', `custo.medicao com ${campo} inválido (${JSON.stringify(n)}): o teto de tokens não pode ser conferido`);
      if (campo !== 'cache_read') soma += n;
    }
    tokens = (tokens ?? 0) + soma;
  }

  let vivos = 0;
  if (flags.vivos !== undefined) vivos = Number(flags.vivos);
  else aviso.push('--vivos ausente: assumido 0 (o orquestrador conhece os agentes vivos; o diário não)');

  const xEnv = process.env.GABARITO_POUSO_X;
  // GM-15 T34 (emenda 7 r.2): o mesmo `lerX` do Stop e do mod (decimal em (0, 100]; inválido ⇒ 50 com aviso).
  const lx = lerX(xEnv);
  const x = lx.x;
  if (lx.aviso !== null) aviso.push(lx.aviso);

  let pausado = existsSync(join(c.raiz, '.harness', 'PAUSAR'));
  try {
    const topo = git(c.cwd, 'rev-parse', '--show-toplevel');
    if (existsSync(join(topo, '.harness', 'PAUSAR'))) pausado = true;
  } catch { /* o principal já foi conferido */ }

  // GM-26 T5 (REQ-TOK-1): `percent` e `x` saem da regra única do limite em tokens (`contextoDaSessao`); sem tokens na leitura valem só a porcentagem (com aviso).
  const agoraMs = Date.now();
  const ctx = contextoDaSessao(c.raiz, c.sessaoDoContexto, eventos, agoraMs, x);
  aviso.push(...ctx.avisos);
  // `podePousar`: o pouso sem mod é `loop.mjs pousar` (REQ-POU-3); a skill o executa quando `proxima` devolve `pousar` (GM-14 FIEL-14 c).
  return { sinais: { slots, percent: ctx.percent, x: ctx.x, pausado, vivos, tokens, tetoTokens, podePousar: true }, aviso, slotsOrigem: origemDosSlots(c.raiz), ctx, agoraMs };
}

/**
 * GM-23 T2 (REQ-POU-1, review r2): o diário que `medicaoDoPouso`/`percentDaSessao` leem sozinhos quando o chamador não passa `eventos` (painel, `responder adiar`)
 * é o da ENTREGA DA BRANCH, resolvida pela MESMA `contexto()` e lida pela MESMA `lerDiarioEstrito` do `proxima`: painel, responder, proxima e Stop leem o mesmo diário.
 * Sem união das entregas (um diário quebrado de OUTRA entrega não cega ninguém; o /clear gravado em outra entrega não vale aqui).
 * Sem entrega resolvível (fora de branch de entrega) ⇒ `[]`: sem diário, nenhum /clear a aplicar e a leitura da sessão vale (o `proxima` nem decide ali: `entrega_nao_inferida`).
 * Diário DESSA entrega ilegível ⇒ `null`: o `proxima` falha (`diario_invalido`) e não decide; aqui quem recebe `null` trata a leitura como INVÁLIDA (falha fechada), nunca como "sem clear".
 */
function eventosDaRaiz(raiz) {
  let c;
  try { c = contexto(raiz, {}); } catch { return []; }
  try { return lerDiarioEstrito(c.dirEntrega); } catch { return null; }
}
/** A leitura de contexto da sessão como o mod a grava, `.harness/contexto/<sessao>.json`: lida SÓ pela regra única `lerLeitura` (pouso-pendente.ts, a mesma do Stop e do painel). Ausente ou ilegível ⇒ `null`. Nunca lança. */
function lerLeituraDoArquivo(raiz, sessao) {
  try { return lerLeitura(sessao, readFileSync(join(raiz, '.harness', 'contexto', `${sessao}.json`), 'utf8')); } catch { return null; }
}

/**
 * A base da sessão: `.harness/contexto/base.<sessao>.json` `{tokens, janela, em}` (o mod grava no fim do 1º turno; é de CADA sessão, nunca do repositório). Fora da forma ou ausente ⇒ `null`;
 * `em` anterior ao último `sessao.inicio {clear}` da PRÓPRIA sessão ⇒ `null` (a base de antes do /clear descreve a conversa que já não existe). `eventos: null` ⇒ sem filtro.
 */
function lerBaseDaSessao(raiz, sessao, eventos) {
  let j;
  try { j = JSON.parse(readFileSync(join(raiz, '.harness', 'contexto', `base.${sessao}.json`), 'utf8')); } catch { return null; }
  if (j === null || typeof j !== 'object' || Array.isArray(j)) return null;
  if (typeof j.tokens !== 'number' || !Number.isFinite(j.tokens) || j.tokens < 0 || typeof j.em !== 'string') return null;
  const em = Date.parse(j.em);
  if (!Number.isFinite(em)) return null;
  return leiturasDepoisDoClear(eventos, [{ sessao, percent: 0, fonte: 'mod', emMs: em }]).length === 1 ? j.tokens : null;
}

/**
 * GM-26 T5 (REQ-TOK-1, REQ-POU-1): o contexto da sessão para decidir o pouso, numa função só (a regra é `contextoDaDecisao`, pouso.ts; aqui só a leitura do disco). `proxima`, `iniciar`, `medicaoDoPouso`
 * (painel, `responder`) e `percentDaSessao` a chamam. Só a leitura da PRÓPRIA sessão, fresca (120 s, fonte `mod`) e depois do último /clear dela. `eventos` indefinido ⇒ o diário da entrega da branch
 * (`eventosDaRaiz`); diário ilegível ⇒ sem leitura (falha fechada). A config é a de origin/HEAD INTEIRA (`lerContextoDeOrigin`: config corrompida dá aviso, nunca padrão calado); o limite em % vem de `xPct`
 * (`GABARITO_POUSO_X`, `lerX`). Devolve o retorno de `contextoDaDecisao` mais `aguardando`, `leituras` (a leitura já com `x` e `percent` normalizados, para a `Medicao` da regra do pouso) e `avisos`.
 */
export function contextoDaSessao(raiz, sessao, eventos = undefined, agoraMs = Date.now(), xPct = undefined) {
  const avisos = [];
  const { config, avisos: avisosConfig } = lerContextoDeOrigin(lerConfigOrigin(raiz));
  avisos.push(...avisosConfig);
  const lx = lerX(process.env.GABARITO_POUSO_X);
  if (xPct === undefined) { xPct = lx.x; if (lx.aviso !== null) avisos.push(lx.aviso); }
  const atual = typeof sessao === 'string' && SESSAO_RE.test(sessao) ? sessao : null;
  const diarioDe = eventos === undefined ? eventosDaRaiz(raiz) : eventos;
  const semDiario = eventos === undefined && diarioDe === null; // diário ilegível: a leitura não vale (falha fechada)
  let leitura = null; // a leitura própria FRESCA: a que decide
  let lida = null; // a leitura da sessão depois do último /clear, fresca ou não (o consumidor da `Medicao` confere a validade por `leituraPropria`)
  if (atual !== null && !semDiario) {
    const crua = lerLeituraDoArquivo(raiz, atual);
    const viva = crua === null ? [] : leiturasDepoisDoClear(diarioDe, [crua]);
    if (viva.length === 1) {
      const base = lerBaseDaSessao(raiz, atual, diarioDe);
      lida = base === null ? viva[0] : { ...viva[0], base };
      leitura = leituraPropria({ x: xPct, agoraMs, sessaoAtual: atual, leituras: [lida] });
    }
  }
  const d = contextoDaDecisao(Array.isArray(diarioDe) ? diarioDe : [], atual, leitura, xPct, config);
  if (d.aviso !== null) avisos.push(d.aviso);
  // a leitura da `Medicao`: o `percent` exato e o `x` da regra; sem `percent` (medindo, ou base sem veredito) o limite nunca é atingido (X_NUNCA), mas a leitura segue sendo a própria da sessão
  const normalizada = leitura === null ? lida : { ...leitura, percent: d.percent ?? leitura.percent, x: d.percent === null ? X_NUNCA : d.x };
  return { ...d, aguardando: leitura?.aguardando === true, leituras: normalizada === null ? [] : [normalizada], sessaoAtual: atual, config, avisos };
}

/** A `Medicao` de `pousoPendente` (pouso-pendente.ts) a partir do contexto da sessão. */
const medicaoDe = (ctx, x, agoraMs) => ({ x, agoraMs, sessaoAtual: ctx.sessaoAtual, leituras: ctx.leituras });

/**
 * `Medicao` de `pousoPendente` (pouso-pendente.ts, a única regra): SÓ a leitura da sessão que pergunta (I1, T53); nenhuma sessão decide por outra. Nunca lança.
 * GM-23 T2 (REQ-POU-1): com o diário em `eventos`, a leitura de ANTES do último `sessao.inicio {clear}` da própria sessão não vale (`leiturasDepoisDoClear`); sem `eventos`, lê o diário da entrega da branch (`eventosDaRaiz`); `eventos: null` explícito = sem filtro.
 * GM-26 T5: a leitura sai com `percent` e `x` NORMALIZADOS pela regra única do limite em tokens (`contextoDaSessao`).
 */
export function medicaoDoPouso(raiz, sessao, x, agoraMs = Date.now(), eventos = undefined) {
  return medicaoDe(contextoDaSessao(raiz, sessao, eventos, agoraMs, x), x, agoraMs);
}
/**
 * GM-14 T34 (FIEL-14 b): `percent` da sessão do Claude, lido de `<raiz>/.harness/contexto/<sessao>.json` (`{percent, fonte, em}`, gravado pelo mod).
 * Só o arquivo DESSA sessão conta; sem `--sessao`, arquivo ausente, ilegível, fora da forma, `em` velho (> 120 s) ou do futuro (> 5 s) ⇒ `null`
 * (como na 2.0: `percent` nulo não pousa). GM-23 T2 (REQ-POU-1): com o diário em `eventos`, leitura anterior ao último `sessao.inicio {clear}` da sessão ⇒ `null`. Nunca lança.
 * GM-26 T5: o `percent` é o EXATO da regra do limite em tokens (`contextoDaSessao`); medindo (`aguardando`) e base sem veredito ⇒ `null`.
 */
export function percentDaSessao(raiz, sessao, agoraMs = Date.now(), eventos = undefined) {
  return contextoDaSessao(raiz, sessao, eventos, agoraMs).percent;
}

/**
 * Modelo do papel do item: `implementador` e `correcao` usam a chave `implementador`, `revisor` a `revisor`. Fonte: `orquestracao.modelos` do config LOCAL
 * (a mesma de `orquestracao.modelo`; não decide produção), texto ou `{modelo, esforco?}`. Família = 1ª de haiku|sonnet|opus|fable contida no nome em caixa
 * baixa (`claude-opus-5-5` ⇒ `opus`): os agentes têm `model: inherit`, então o que o `Agent` recebe é esta família. Resolução em `resolverModelo`
 * (`lib/config.mjs`): explícito > `orquestracao.perfil` > `MODELOS_PADRAO`; entrada que não se entende ⇒ o perfil e um aviso (ausente ≠ corrompido).
 */
function modeloDoItem(cfg, papel, aviso) {
  const chave = papel === 'revisor' ? 'revisor' : 'implementador';
  const { modelo, esforco, aviso: a } = resolverModelo(cfg?.orquestracao, chave);
  if (a !== undefined) { const t = `modelo do papel ${chave}: ${a}`; if (!aviso.includes(t)) aviso.push(t); }
  return { modelo, ...(esforco !== undefined ? { esforco } : {}) };
}

/**
 * `modelo` de `task.iniciada` (E4, REQ-PNL-14): a família que `proxima` daria ao item deste papel (`modeloDoItem`), lida do config LOCAL no momento do
 * `iniciar` (depois de `tarefa` e `worktreeViva`, para que a config não mude o motivo de nenhuma recusa). Config ausente ⇒ o padrão do papel e aviso;
 * config ilegível (`config_invalida`) ⇒ SEM `modelo` e aviso, rc 0: `proxima` não daria item com essa config, então nenhum modelo é inventado.
 * Ausente e corrompido são casos distintos. Qualquer outra falha segue como falha.
 */
function modeloDaInicio(c, papel) {
  const aviso = [];
  let cfg;
  try {
    ({ cfg } = lerConfig(c));
  } catch (e) {
    if (e instanceof Falha && e.erro === 'config_invalida') {
      aviso.push(`${e.erro}: ${e.message}; task.iniciada sem modelo`);
      return { modelo: undefined, aviso };
    }
    throw e;
  }
  if (cfg === null) aviso.push('harness.config.json ausente');
  return { modelo: modeloDoItem(cfg, papel, aviso).modelo, aviso };
}

/**
 * Os julgamentos que aprovaram, com a posição em `ordenar` do evento que FECHA a proposta. A regra de fechamento é a única de `emenda.ts`
 * (`fecharJulgamentos`, GM-15 T36: nenhuma cópia aqui); só entra a que fecha aprovando, igual à origem da projeção.
 */
function julgamentosAprovados(ord, est) {
  const aprovadas = new Map(est.aprovadas.map((p) => [p.seq, p]));
  const saida = [];
  for (const [seq, f] of fecharJulgamentos(ord)) {
    if (f.aprova && aprovadas.get(seq)?.origem === f.origem) saida.push({ seq, req: aprovadas.get(seq).req, task: aprovadas.get(seq).task, idx: ord.indexOf(f.evento) });
  }
  return saida.sort((x, y) => x.idx - y.idx);
}

/**
 * Aviso de emenda em task já feita: `spec.emendada` POSTERIOR, em `ordenar`, ao último `review.veredito APROVADO` de task com o REQ (`aprovada` ou `integrada`;
 * a integração não passa por revisão, então não prova nada sobre a spec: Sombra C5). Cala enquanto OUTRA task do plano com o mesmo REQ está fora de
 * `integrada` (o ajuste está a caminho) ou teve o seu último APROVADO depois do julgamento (o ajuste foi revisado contra a spec emendada).
 */
function avisosDeEmenda(plano, ord, est) {
  const julg = julgamentosAprovados(ord, est);
  if (julg.length === 0) return [];
  const info = new Map();
  for (const t of plano.tasks) {
    const dela = ord.filter((e) => TIPOS_DE_TASK.includes(e.tipo) && e.dados?.task === t.id);
    const r = estadoDe(dela);
    if ('invalido' in r) continue;
    const ultimo = (f) => ord.findLastIndex((e) => e.dados?.task === t.id && f(e));
    info.set(t.id, {
      estado: r.estado,
      aprovada: ultimo((e) => e.tipo === 'review.veredito' && e.dados.veredito === 'APROVADO'),
    });
  }
  const avisos = [];
  for (const j of julg) {
    const comReq = plano.tasks.filter((t) => daAncora(j, t.id, Array.isArray(t.reqs) ? t.reqs : []) && info.has(t.id));
    for (const t of comReq) {
      const inf = info.get(t.id);
      if (inf.aprovada < 0 || j.idx <= inf.aprovada) continue;
      const cala = comReq.some((u) => u.id !== t.id && (info.get(u.id).estado !== 'integrada' || info.get(u.id).aprovada > j.idx));
      if (!cala) avisos.push(`Atenção: ${rotuloDaAncora(j)} emendado (#${j.seq}) depois de ${t.id} integrada/aprovada: acrescente task de ajuste`);
    }
  }
  return avisos;
}

/**
 * GM-34 T2 (REQ-TET-1, #132 item 1): a saída da recusa da Sombra, num texto só, lido por `liberacao.saida` (`ofertaDeLiberacao`) e por `aviso` (`avisosDaRecusa`). Só com a task em `no_teto`,
 * `libera_teto` e `julga_emendas` em origin (o lote da config), o freio `sombra_recusou` (não outro), nenhuma proposta aberta da task (`daAncora`, a mesma de `sombraRecusou`), uma âncora em que o
 * orquestrador ainda redige (`quemRedigeNaAncora`) e nenhuma emenda da task aprovada depois de uma recusa deste teto (vale 1 vez por teto). Senão `null`: a task é do dono, como antes. Puro, nunca lança.
 */
function saidaDaRecusa(plano, eventos, task, cfgLote) {
  try {
    if (cfgLote.liberaTeto !== true || cfgLote.julgaEmendas !== true) return null;
    const ord = ordenar(eventos);
    if (!ord.ok) return null;
    const evs = ord.eventos;
    const r = estadoDe(evs.filter((e) => TIPOS_DE_TASK.includes(e.tipo) && e.dados?.task === task));
    if ('invalido' in r || r.estado !== 'no_teto') return null;
    if (freioDaLiberacao(plano, eventos, task).freio?.motivo !== 'sombra_recusou') return null;
    const reqs = plano.tasks.find((t) => t.id === task)?.reqs;
    const doTask = Array.isArray(reqs) ? reqs : [];
    const est = projetarEmendas(eventos);
    if (est.invalido !== undefined || est.abertas.some((p) => daAncora(p, task, doTask))) return null;
    // 1 vez por teto: com uma emenda da task aprovada depois de uma recusa (posterior ao último veredito ou reabertura), a recusa de agora é a 2ª e vai ao dono
    const reabre = evs.findLastIndex((e) => (e.tipo === 'review.veredito' || e.tipo === 'task.reaberta') && e.dados?.task === task);
    const recusas = evs.flatMap((e, pos) => (e.tipo === 'decisao.sombra' && e.dados?.task === task && e.dados.libera === false && e.dados.fora_da_regra !== true && pos > reabre ? [pos] : []));
    const aprovadas = julgamentosAprovados(evs, est).filter((j) => daAncora(j, task, doTask) && j.idx > reabre);
    if (recusas.some((pos) => aprovadas.some((j) => j.idx > pos))) return null;
    // a âncora é o REQ (a 1ª da task em que o orquestrador ainda redige) ou, em task sem `reqs`, `task:<id>`
    const req = doTask.find((q) => quemRedigeNaAncora(est, q).quem === 'orquestrador');
    if (doTask.length > 0 ? req === undefined : quemRedigeNaAncora(est, `task:${task}`).quem !== 'orquestrador') return null;
    return `a Sombra recusou a liberação e pede a decisão e a emenda que faltam: proponha-a com \`loop.mjs emenda propor${req !== undefined ? ` --req ${req}` : ''} --task ${task} --diff <arquivo> --fato <t> --alternativa <t> --evidencia <t> --causa <c>\`; aprovada a emenda, a Sombra é perguntada de novo; a recusa nunca libera e a task segue no lote do dono até lá`;
  } catch { return null; }
}

/** GM-34 T2: 1 linha em `aviso` por task recusada pela Sombra que tem saída, em qualquer ação do `proxima` (a `liberacao` só existe para a primeira task no teto). O texto é o de `saidaDaRecusa`. */
function avisosDaRecusa(plano, eventos, cfgLote) {
  return plano.tasks.flatMap((t) => { const saida = saidaDaRecusa(plano, eventos, t.id, cfgLote); return saida === null ? [] : [`${t.id}: ${saida}`]; });
}

/**
 * GM-15 T36: a oferta da liberação da task no teto, em `acao.liberacao` do `proxima` parar `teto_rodadas`: `{oferecer: true, dispensado, progresso, motivo, exigeAbordagem}` quando
 * a Sombra pode decidir (flag ligada em origin e nenhum freio); senão `{oferecer: false, motivo, resumo?}` (`libera_teto_desligado`, `abordagens_esgotadas`,
 * `sombra_recusou` (GM-23 T3) ou `orcamento_estourado`: a task vai ao lote do dono e o orquestrador NÃO faz a pergunta). Sem mediana das integradas não há freio por orçamento: `aviso`.
 */
function ofertaDeLiberacao(c, plano, eventos, task, cfgLote, aviso) {
  // GM-36 T4 (REQ-TET-3): o total de reprovações em toda saída da oferta, só com ciclo anterior (`reprovacoesDaTask`); só informação, nunca muda quem decide
  const total = totalDaTask(eventos, task);
  if (cfgLote.liberaTeto !== true) return { oferecer: false, motivo: 'libera_teto_desligado', ...total };
  const { freio, semMediana } = freioDaLiberacao(plano, eventos, task);
  const semMedianaDita = `sem mediana de tasks integradas nesta entrega: sem freio por orçamento para ${task}`;
  if (semMediana && !aviso.includes(semMedianaDita)) aviso.push(semMedianaDita);
  // r1 MAJOR-2: a decisão de QUEM decide é a regra única `sombraDecideOTeto` (a do lote e do painel); o `freio` só dá o motivo da recusa
  if (!sombraDecideOTeto(plano, eventos, task, cfgLote.liberaTeto)) {
    const saida = saidaDaRecusa(plano, eventos, task, cfgLote);
    return { oferecer: false, motivo: freio?.motivo ?? 'libera_teto_desligado', ...(freio !== null ? { resumo: freio.resumo } : {}), ...(saida !== null ? { saida } : {}), ...total };
  }
  const pr = progressoDaTask(c.raiz, eventos, task, c.entrega);
  return { oferecer: true, dispensado: pr.dispensado, progresso: pr.progresso, motivo: pr.motivo, exigeAbordagem: !pr.dispensado && pr.progresso !== true, ...total };
}

/** GM-36 T4 (REQ-TET-3): `{reprovacoes: N}` quando há total a mostrar (reprovação em ciclo anterior), senão `{}`: a saída de hoje não ganha chave. */
function totalDaTask(eventos, task) {
  const n = reprovacoesDaTask(eventos, task);
  return n === null ? {} : { reprovacoes: n };
}

/**
 * GM-23 T9 (REQ-PLN-2, #58, S19, emenda 9): o adaptador da contenda `serial_com`. A regra é `dist/painel.js` (`contendaDeTask`, `tirarContendaExterna` via `acaoDespachavel`, a MESMA do Stop e do painel);
 * aqui só a leitura (estrita, só leitura) do diário de cada entrega citada: sem `events.*` ⇒ `ausente`; ilegível ⇒ `ilegivel`; senão os eventos.
 */
export function leiturasOutras(raiz, plano) {
  const leituras = {};
  for (const ent of entregasEmContenda(plano)) {
    const dir = diario.dirEntrega(raiz, ent);
    try {
      let nomes = [];
      try { nomes = readdirSync(dir); } catch (e) { if (e.code !== 'ENOENT') throw new Falha('diario_ilegivel', `diário ilegível (${e.code ?? e.message})`); }
      leituras[ent] = nomes.some((n) => /^events\..+\.jsonl$/.test(n)) ? { eventos: lerDiarioEstrito(dir) } : { ausente: true };
    } catch (e) {
      if (!(e instanceof Falha)) throw e;
      leituras[ent] = { ilegivel: e.message };
    }
  }
  return leituras;
}

/** `despachar` só com as tasks cujo plano é executável; sem nenhuma, `esperar plano_nao_executavel`. Os problemas (e os da config, 1 vez) vão para `aviso`. */
function tirarNaoExecutaveis(c, plano, eventos, cfg, acao, aviso) {
  if (acao.tipo !== 'despachar') return acao;
  const checkout = checkoutDe(c);
  const conf = conferirExecutavel({ raiz: checkout, plano, eventos, cfg: configDoCommit(checkout), cfgLocal: cfg ?? {}, tasks: acao.itens.map((i) => i.task) });
  const itens = acao.itens.filter((i) => (conf.porTask[i.task] ?? []).length === 0);
  if (itens.length === acao.itens.length) return acao;
  const vistos = new Set();
  for (const p of acao.itens.flatMap((i) => conf.porTask[i.task] ?? [])) {
    const linha = linhaDoProblema(p);
    if (!vistos.has(linha)) { vistos.add(linha); aviso.push(`plano_nao_executavel${noCheckout(c, checkout)}: ${linha}`); }
  }
  return itens.length === 0 ? { tipo: 'esperar', motivo: 'plano_nao_executavel' } : { ...acao, itens };
}

/**
 * O pouso pendente como `proxima` e `iniciar` o veem (a MESMA expressão): o pedido de /clear da regra única (`pedidoDeClear`: com o mod, só a leitura própria; adiado pelo dono segue pendente) e o `pousar` aceito
 * sem o mod (GM-23 T2, REQ-POU-2: sessao.pouso com percent nulo, sem leitura própria, ainda sem /clear). O PEDIDO de /clear ao dono não muda (D-P13).
 */
function estadoDoPouso(eventos, onboarding, medicao) {
  const clear = pedidoDeClear(eventos, onboarding, medicao);
  const aceito = pousoAceitoSemMod(eventos, onboarding, medicao);
  return { clear, aceito, pendente: clear.pendente || clear.adiado || aceito };
}

/**
 * GM-26 T5 (REQ-POU-1, #91): `iniciar` confere o pouso e o limite ANTES de gravar, pela mesma regra do `proxima` (`estadoDoPouso`, `contextoDaSessao`). A sessão da leitura é `c.sessaoDoContexto`
 * (a flag ou a do ambiente); a autoria e o `recusarSePublicada` seguem com `c.sessao` (M4). Recusa:
 *  - `pouso_pendente`: pouso pendente, adiado ou aceito sem o mod barra TODO papel;
 *  - `contexto_acima_do_limite`: leitura própria no limite ou acima barra quem não é revisor (o revisor é o que termina o que está em andamento);
 *  - `contexto_base_alto`: base alta em `parar` barra só o implementador (revisão, correção e integração seguem).
 * Sem sessão o `iniciar` já recusou (`sessao_ausente`, T8): a leitura é sempre a da sessão da dona. Devolve a lista de avisos (hoje vazia).
 */
function barrarSePousoPendente(c, papel) {
  const eventos = lerDiarioEstrito(c.dirEntrega);
  const onboarding = temOnboarding(c.raiz);
  const { x } = lerX(process.env.GABARITO_POUSO_X);
  const agoraMs = Date.now();
  const ctx = contextoDaSessao(c.raiz, c.sessaoDoContexto, eventos, agoraMs, x);
  const medicao = medicaoDe(ctx, x, agoraMs);
  // Base alta em `parar` com base >= limite: o pouso da conversa anterior (já gravado, a leitura segue no limite) não esconde revisão, correção nem integração (spec:142); a task nova ainda recusa por `contexto_base_alto`.
  const baseParada = ctx.baseAlta?.situacao === 'parar' && baseNoLimite(ctx.baseAlta);
  if (!baseParada && estadoDoPouso(eventos, onboarding, medicao).pendente) {
    throw new Falha('pouso_pendente', 'há pouso pendente (o contexto da conversa pede /clear antes de qualquer despacho novo); espere o /clear e consulte `proxima`; nada foi gravado');
  }
  // Base alta repetida (`parar`) vem ANTES do limite: acima do limite o pouso não resolve (a conversa seguinte repete a base), então a saída é a do `contexto_base_alto` (spec REQ-POU-1).
  if (papel === 'implementador' && ctx.baseAlta?.situacao === 'parar') {
    throw new Falha('contexto_base_alto', `a conversa seguinte repetiu a base alta, sem task entre elas: ${textoBaseAlta(ctx.baseAlta, ctx.config)}; revisor, correção e integração seguem; nada foi gravado`);
  }
  // Base alta em `parar` com base >= limite: o pouso não resolve (a conversa seguinte repete a base), então a correção e a revisão que já correm seguem (spec:134 e :142); abaixo do limite o pouso resolve e a recusa vale.
  const correcaoSegue = papel === 'correcao' && ctx.baseAlta?.situacao === 'parar' && baseNoLimite(ctx.baseAlta);
  if (papel !== 'revisor' && !correcaoSegue && noTeto(medicao)) {
    throw new Falha('contexto_acima_do_limite', `o contexto desta conversa está no limite ou acima dele: só o revisor inicia agora (papel ${papel}); pouse e limpe a conversa, depois consulte \`proxima\`; nada foi gravado`);
  }
  return [];
}

/** O que compõe a base de contexto de uma conversa recém-limpa (medido, F40/F46): é o que `contexto_base_alto` diz ao dono. */
const COMPOE_A_BASE = 'prompt do sistema, conectores da conta (cerca de 25 mil tokens na nossa medição), outras ferramentas e skills, hooks de início de todos os plugins, CLAUDE.md e memória, skill do loop';
const PAPEIS_COM_BASE_ALTA = ['revisor', 'correcao'];

/**
 * GM-26 T8 (REQ-POU-1, REQ-TOK-1): a regra única de quem anda com a base alta em `parar`: dos itens de um `despachar`, só revisor e correção (o que já está em andamento termina);
 * task nova espera. Pura. É a que `acaoDoContexto` (o `proxima`) e o Stop usam; nenhuma tem cópia.
 */
export function itensComBaseAlta(itens) {
  return (Array.isArray(itens) ? itens : []).filter((i) => PAPEIS_COM_BASE_ALTA.includes(i?.papel));
}

/**
 * GM-26 T10 (emenda 10, REQ-POU-1): a base alta em `parar` só PARA quando a base já está no limite ou acima (`base >= limite`): a conversa nova nasceria acima dele, então pousar de novo não resolve.
 * Com a base abaixo do limite o pouso resolve e segue valendo. É a regra do `proxima`, do `iniciar` e do Stop (nenhuma tem cópia). Pura.
 */
export function baseNoLimite(b) {
  return typeof b?.base === 'number' && typeof b?.limite === 'number' && b.base >= b.limite;
}

/**
 * GM-26 T5 (REQ-POU-1): a ação do núcleo vista pelo contexto da sessão.
 *  - `pousar` com conversa suja sem `conversa.decidida` ⇒ `{pousar, antes: 'decidido'}` (o registro vem antes do `/clear`);
 *  - base alta em `parar` (a conversa seguinte repetiu a base alta, sem task entre elas): `despachar` fica só com revisor e correção (o que já está em andamento termina); sem nenhum,
 *    `{parar, motivo: 'contexto_base_alto', base, limite, janela, compoe}`, SEM gravar `loop.parar` (a ação é calculada; nada vira estado).
 *    `pousar` só vira a parada com `base >= limite` (`baseNoLimite`) e, antes, o que corre segue: `semTeto()` é a ação do núcleo sem a leitura no limite; `integrar` e o revisor e a correção dela passam (spec:142).
 *    Com `base < limite` o `pousar` segue como veio (a conversa nova nasce abaixo do limite).
 * Qualquer outra ação passa como veio. Pura.
 */
export function acaoDoContexto(acao, ctx, semTeto = () => acao) {
  if (acao.tipo === 'pousar' && ctx.exigeDecidida) return { tipo: 'pousar', antes: 'decidido' };
  const b = ctx.baseAlta;
  if (b === null || b.situacao !== 'parar' || (acao.tipo !== 'despachar' && acao.tipo !== 'pousar')) return acao;
  // `pousar` com base < limite: o pouso resolve (a conversa nova nasce abaixo do limite), a ação segue como veio.
  if (acao.tipo === 'pousar' && !baseNoLimite(b)) return acao;
  // `pousar` com base >= limite: pousar de novo não muda a base, mas integração, correção e revisão pendentes seguem (spec:142): o que o núcleo faria SEM a leitura no limite vem antes da parada.
  const sem = acao.tipo === 'pousar' ? semTeto() : acao;
  if (sem.tipo === 'integrar') return sem;
  const itens = sem.tipo === 'despachar' ? itensComBaseAlta(sem.itens) : [];
  if (itens.length > 0) return { ...sem, itens };
  return { tipo: 'parar', motivo: 'contexto_base_alto', base: b.base, limite: b.limite, janela: b.janela, compoe: COMPOE_A_BASE, saida: textoBaseAlta(b, ctx.config) };
}

function proxima(c, plano, flags) {
  const { cfg } = lerConfig(c);
  const eventos = lerDiarioEstrito(c.dirEntrega);
  const origin = lerConfigOrigin(c.raiz);
  const avisoOrigin = [];
  if (origin.invalida) avisoOrigin.push(`config de origin inválida: ${origin.motivo}`);
  const ce = lerConfigEntrega(origin.cfg);
  for (const e of ce.erros) avisoOrigin.push(`entrega: ${e}`);
  // GM-28 T4 (REQ-DNO-4, #150): entrega com `entrega.encerrada` VIGENTE (a regra única `encerramentoDe`, a do painel, da guarda, do Stop e do relógio: reaberta pelo dono volta ao normal) não pede nada:
  // `esperar entrega_encerrada`, nunca concluir, despachar nem integrar. O lote do dono segue como o painel o mostra (o lembrete `next ⇒ main` sobrevive ao encerramento). Nada é gravado.
  const enc = encerramentoDe(eventos, c.entrega);
  if (enc.encerrada) {
    const reabrir = `/gabarito-mestre:reabrir-entrega ${c.entrega}`;
    return {
      acao: { tipo: 'esperar', motivo: 'entrega_encerrada' },
      lote: loteDoDono(plano, eventos, configDoLote(origin, ce)),
      proximo: `a entrega ${c.entrega} está encerrada: não há o que fazer; para voltar a trabalhar nela, o dono digita ${reabrir}`,
      aviso: [...avisoOrigin, `a entrega ${c.entrega} já está encerrada (PR #${enc.primeira.pr}, via ${enc.primeira.via}): não há o que concluir, despachar nem integrar; para voltar a trabalhar nela, o dono digita ${reabrir}`],
    };
  }
  const pol = politicaEfetiva(ce, plano.politica_entrega);
  if (!pol.ok) throw new Falha(pol.erro, pol.mensagem);
  const { sinais, aviso, slotsOrigem, ctx, agoraMs } = sinaisDe(c, cfg, eventos, flags);
  aviso.push(...avisoOrigin);
  // GM-27 T33 (REQ-DNO-1, REQ-DNO-2): a situação da dona de cada task em voo, por UMA leitura da tabela de processos; o núcleo recebe `donos` e a hora, e as recusas dos comandos usam a mesma conta
  const dona = loopDono.situacoesDasDonas({ plano, eventos, sessao: c.sessaoDoContexto, env: process.env });
  aviso.push(...dona.aviso);
  const sinaisDaDona = { donos: dona.donos, agora: new Date(agoraMs).toISOString() };
  if (cfg === null) aviso.push('harness.config.json ausente');
  // FIEL-14 e: a regra única (`pouso-pendente.ts`), a mesma que o painel passa a `dependeDe`.
  // GM-14 T53: com o mod medindo ESTA sessão, só a leitura dela decide (I1); sem mod fresco, o /clear do dono
  // GM-15 T35 (r.12, r.9): o pedido de /clear da regra única `pedidoDeClear` (pouso.ts): sem medição de contexto não há pedido; adiado pelo dono
  // ("agora não") segue pendente, então nada novo despacha, mas o loop espera em vez de pousar.
  const onboarding = temOnboarding(c.raiz);
  const medicao = medicaoDe(ctx, sinais.x, agoraMs);
  const { clear, aceito } = estadoDoPouso(eventos, onboarding, medicao);
  // Adiamento NUNCA solta o pendente (r.9, C4): `adiado` implica pendente, então no teto nada novo despacha (nem revisor); só o `pousar` vira espera.
  // GM-23 review final r1 MAJOR-1 (emenda 9): a contenda `serial_com` e (GM-21 T3, REQ-MIG-1) a task com problema de plano saem ANTES do corte de slots
  // (`acaoDespachavel`, a regra única do Stop e do painel). O aviso diz por que a task não executável não foi despachada. O `proximaAcao` puro não muda.
  const acaoNucleo = acaoDespachavel(plano, eventos, { ...sinais, ...sinaisDaDona, politica: pol.politica, pousoPendente: clear.pendente || clear.adiado || aceito }, leiturasOutras(c.raiz, plano), aviso,
    (a) => tirarNaoExecutaveis(c, plano, eventos, cfg, a, aviso));
  const acaoDoPouso = (clear.adiado || aceito) && acaoNucleo.tipo === 'pousar' ? { tipo: 'esperar', motivo: clear.adiado ? 'pouso_adiado' : 'pouso_pendente' } : acaoNucleo;
  // A ação do núcleo sem a leitura no limite (`percent` nulo, sem pouso pendente): só a base alta em `parar` a pede (o pouso, mesmo o já gravado da conversa anterior, não resolve a base), para não esconder integrar, correção e revisão atrás do `pousar`.
  const semTeto = () => acaoDespachavel(plano, eventos, { ...sinais, ...sinaisDaDona, percent: null, politica: pol.politica, pousoPendente: false }, leiturasOutras(c.raiz, plano), [],
    (a) => tirarNaoExecutaveis(c, plano, eventos, cfg, a, []));
  // Base alta em `parar` com base >= limite: o pouso não resolve (a conversa seguinte repete a base) e o pouso da conversa anterior, já gravado, não esconde integrar, correção nem revisão (spec:142): vale a ação do núcleo, não a espera do pouso.
  const baseParada = ctx.baseAlta?.situacao === 'parar' && baseNoLimite(ctx.baseAlta);
  const acao = acaoDoContexto(baseParada ? acaoNucleo : acaoDoPouso, ctx, semTeto);
  if (acao.tipo === 'parar' && acao.motivo === 'diario_invalido') {
    throw new Falha('diario_invalido', 'o diário da entrega não passa na tabela de transições (evento fora de ordem ou de task desconhecida)', { acao, sinais });
  }
  const ord = ordenar(eventos);
  const ordenados = ord.ok ? ord.eventos : [];
  const est = projetarEmendas(eventos);
  aviso.push(...avisosDeEmenda(plano, ordenados, est));
  // GM-15 T36 (emenda 25 m.4): o dono reverteu emenda já aplicada: o orquestrador desfaz o texto (obrigação dele; fora do DEPENDE e do lote do dono)
  const div = pontaDaSpec(eventos).divergente;
  if (div !== null) aviso.push(`desfazer na spec o texto da emenda ${div.seq} (revertida pelo dono) e rodar \`emenda aplicar ${div.seq}\``);
  aviso.push(...avisosDeTaskGrande(plano, ordenados));
  // GM-15 T13 (REQ-AUT-1): o que só o dono destrava sai em 1 lote, ao lado da ação (o loop segue no permitido); a Sombra só de origin, a entrega de `lerConfigEntrega`.
  const cfgLote = configDoLote(origin, ce);
  const lote = loteDoDono(plano, eventos, cfgLote);
  aviso.push(...avisosDaRecusa(plano, eventos, cfgLote)); // GM-34 T2 (REQ-TET-1): a saída de cada task recusada pela Sombra, em qualquer ação
  // GM-31 T6 (REQ-FIL-1): a ação de hoje, já com pouso e contexto, passa por `comFila` no fim: pouso, integração, aprendizado e as paradas por regra vencem a fila; o adiamento do pouso
  // também (o dono pediu para o loop esperar, e o adiamento nunca solta o pendente). Com item do orquestrador ou da Sombra, `resolver {itens, junto}`.
  const fila = filaDaRaiz({ c: comCheckout(c), plano, eventos, cfgLote, vivos: sinais.vivos });
  const comItens = acao.tipo === 'esperar' && acao.motivo === 'pouso_adiado' ? acao : comFila(acao, fila.itens, fila.suspender);
  // A árvore de aprendizados é lida UMA vez por chamada (nunca por item); só quando há o que despachar (o `junto` só é despacho quando a base é `despachar`).
  const extra = { cfg, ordenados, est, decisoes: projetarDecisoes(eventos), vigentes: acao.tipo === 'despachar' ? aprendizadosDaArvore(c, aviso) : [] };
  // GM-15 T36 (emendas 22 l.4 e 24 m.2): a task no teto sai com a OFERTA da liberação à Sombra (ou o porquê de não haver): a pergunta só é oferecida sem freio e com a flag ligada.
  const acaoFinal = comItens.tipo === 'parar' && comItens.motivo === 'teto_rodadas' && typeof comItens.task === 'string'
    ? { ...comItens, liberacao: ofertaDeLiberacao(c, plano, eventos, comItens.task, cfgLote, aviso) } : comItens;
  const despachoEnriquecido = (a) => (a !== null && a.tipo === 'despachar' ? { ...a, itens: a.itens.map((i) => enriquecer(c, plano, eventos, i, aviso, extra)) } : a);
  const comOnde = (a) => ondeContinuar(c, despachoEnriquecido(a), aviso);
  const acaoSaida = acaoFinal.tipo === 'resolver'
    ? { ...acaoFinal, itens: acaoFinal.itens.map((i) => itemDeTeto(c, plano, eventos, cfgLote, i, aviso)), junto: comOnde(acaoFinal.junto) }
    : comOnde(acaoFinal);
  // GM-27 T33: com só a task de outra dona viva em voo, o `proxima` desta sessão não anota os itens como vistos: a anotação dela somada ao turno da dona suspenderia as tasks novas da dona
  const avisoDaFila = soAlheia(plano, eventos, dona.donos) ? null : loopFila.registrarVistos(c, fila.itens, acaoSaida);
  if (avisoDaFila !== null) aviso.push(avisoDaFila);
  return { acao: acaoSaida, lote, sinais, slots_origem: slotsOrigem, ...(aviso.length ? { aviso } : {}) };
}

/**
 * GM-37 T6 (REQ-PAR-1): o `ponteiro` do `continuar` passa a ser onde a worktree está (a nova ou a antiga, pelo `acharWorktree`), relativo à raiz. Sem worktree fica o do núcleo; com o git falhando
 * também, com a causa em `aviso` (a mesma regra do Stop). Outra ação, e `null`, passam como vieram. Nunca lança.
 */
function ondeContinuar(c, acao, aviso) {
  if (acao?.tipo !== 'continuar') return acao;
  const r = acharWorktree(c.raiz, c.entrega, acao.task);
  if (r.estado === 'git_falhou') aviso.push(`não conferi onde está a worktree de ${acao.task} (${r.causa}); o ponteiro é o caminho em que o abrir a cria`);
  return r.estado === 'achada' ? { ...acao, ponteiro: relative(c.raiz, r.caminho) } : acao;
}

/**
 * GM-31 T6 (REQ-FIL-1, REQ-TOK-1): a fila do orquestrador com o que só o CLI sabe (`hashDaLiberacao` lê os achados no disco). Exportada: o Stop e o painel leem a MESMA conta do `proxima`
 * (item, suspensão e turno), sem anotar nada (quem anota é o `proxima`).
 * `c.checkout` (GM-37 T8): de onde sai a spec da reancoragem. O CLI passa o da entrega (`comCheckout`); o Stop e o painel não passam e leem a da raiz, como antes: perguntar aqui poria git novo no prazo do hook.
 */
export function filaDaRaiz({ c, plano, eventos, cfgLote, vivos }) {
  const fila = loopFila.filaDaRaiz({ c, plano, eventos, cfgLote, vivos, hashDoTeto: (task) => hashDaLiberacao(plano, eventos, task, c.raiz) });
  return { ...fila, itens: reancorarEmendas(fila.itens, eventos, (req) => reqForaDaSpec(c, plano, req)) };
}
const comCheckout = (c) => ({ ...c, checkout: checkoutDe(c) });

/** #124: o REQ não tem parágrafo na spec do plano (a regra da Sombra, `trechoDoReq`). Só com a spec legível: sem ela, ou com ela fora da raiz, o comando fica como estava. */
function reqForaDaSpec(c, plano, req) {
  const r = lerSpec(c.checkout ?? c.raiz, plano);
  return r.ok && trechoDoReq(r.bytes.toString('utf8'), req) === null;
}

/** O item de teto leva a oferta da liberação e, quando ela exige abordagem nova, o comando de liberar ganha a flag; os outros itens passam como vieram. */
function itemDeTeto(c, plano, eventos, cfgLote, item, aviso) {
  if (item.tipo !== 'teto' || typeof item.tasks?.[0] !== 'string') return item;
  const liberacao = ofertaDeLiberacao(c, plano, eventos, item.tasks[0], cfgLote, aviso);
  const liberar = typeof item.comando === 'string' && item.comando.startsWith('loop.mjs liberar ');
  return { ...item, liberacao, ...(liberar && liberacao.exigeAbordagem === true ? { comando: `${item.comando} --abordagem-nova "<texto>"` } : {}) };
}

/**
 * GM-31 T6 (REQ-TOK-1): a task cujo implementador passou do aviso de contexto (`subagent.contexto`, que o hook do subagent grava) sai em `aviso`, 1 linha por task, com o maior pico:
 * o plano seguinte a corta menor. Some quando a task sai do jogo (integrada, adiada ou cortada). Só o implementador e só a task do plano; sem task no evento não há de quem avisar.
 */
function avisosDeTaskGrande(plano, ordenados) {
  const maior = new Map();
  for (const e of ordenados) {
    if (e.tipo !== 'subagent.contexto' || formaInvalida(e.tipo, e.dados) !== null) continue;
    const { papel, pico, limite, task } = e.dados;
    if (papel !== 'implementador') continue;
    if (maior.get(task) === undefined || pico > maior.get(task).pico) maior.set(task, { pico, limite });
  }
  const saida = [];
  for (const [task, { pico, limite }] of maior) {
    if (!plano.tasks.some((t) => t.id === task)) continue;
    const r = estadoDe(ordenados.filter((e) => TIPOS_DE_TASK.includes(e.tipo) && e.dados?.task === task));
    if ('invalido' in r || ['integrada', 'adiada', 'cortada'].includes(r.estado)) continue;
    saida.push(`${task}: o implementador passou de ${limite} tokens de contexto (pico ${pico}); a task é grande demais: corte-a menor no plano seguinte`);
  }
  return saida;
}

/** A versão do plugin instalado (o `package.json` dos gates, a mesma do plugin.json); ilegível ⇒ undefined (o item sai sem versão). */
function versaoDoPlugin() {
  try { const v = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version; return typeof v === 'string' ? v : undefined; } catch { return undefined; }
}

/**
 * GM-15 T13 (REQ-AUT-1): a config do lote do dono, UMA leitura para `proxima` e o painel (`painel.mjs`): `sombra.libera_teto`/`julga_emendas` só de
 * `origin/HEAD` (o config local não conta, a regra de `exigirJulgaEmendas`/`liberarComoSombra`); `autonomia` e `base` de `lerConfigEntrega(origin.cfg)`.
 */
export function configDoLote(origin, ce = lerConfigEntrega(origin?.cfg)) {
  const s = origin?.fonte === 'origin' && origin.cfg?.sombra !== null && typeof origin.cfg?.sombra === 'object' ? origin.cfg.sombra : {};
  return { liberaTeto: s.libera_teto === true, julgaEmendas: s.julga_emendas === true, autonomiaEntrega: ce.autonomia === true, base: ce.base, versaoPlugin: versaoDoPlugin() };
}

/** Aprendizados vigentes da árvore (todas as entregas). Entrega ilegível vira aviso; falha na leitura nunca derruba o despacho (lista vazia e aviso). */
function aprendizadosDaArvore(c, aviso) {
  try {
    const { porEntrega, avisos } = diario.lerAprendizados(join(c.raiz, '.harness', 'entregas'));
    aviso.push(...avisos);
    return aprendizadosVigentes(porEntrega);
  } catch (e) {
    aviso.push(`aprendizados: leitura da árvore falhou (${e instanceof Error ? e.message : String(e)}); itens despachados sem aprendizados`);
    return [];
  }
}

/** Decisões vigentes do item: as dos REQs da task e as da âncora `task:<id>`, sem as de consulta anterior à última emenda de um REQ da âncora; mais recente primeiro. */
function decisoesDoItem(c, plano, item, reqs, extra) {
  const { ordenados, est, decisoes } = extra;
  const julg = julgamentosAprovados(ordenados, est);
  const posicao = (f) => ordenados.findLastIndex(f);
  const lista = [];
  for (const d of decisoes.values()) {
    const doReq = d.req !== undefined && reqs.includes(d.req);
    const daTask = d.task !== undefined && d.task === item.task;
    if (!doReq && !daTask) continue;
    // N2: a âncora `task:<id>` conta as emendas da própria task (`daAncora`); a de REQ só as do REQ
    const ultimaEmenda = Math.max(-1, ...julg.filter((j) => (d.req !== undefined ? j.req === d.req : daAncora(j, item.task, reqs))).map((j) => j.idx));
    const consulta = posicao((e) => e.tipo === 'sombra.consulta' && formaInvalida(e.tipo, e.dados) === null && e.dados.pergunta_hash === d.hash);
    if (consulta >= 0 && consulta < ultimaEmenda) continue;
    // `arquivo` relativo à raiz principal não abre de dentro da worktree da task (`.harness/` não existe lá): sai absoluto, e nunca de fora da raiz.
    const abs = resolve(c.raiz, d.arquivo);
    const rel = relative(c.raiz, abs);
    if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) continue;
    lista.push({ pos: posicao((e) => e.tipo === 'decisao.sombra' && e.sessao === d.sessao && e.seq === d.seq), d, abs });
  }
  return lista.sort((a, b) => b.pos - a.pos).map(({ d, abs }) => ({ hash: d.hash, ancora: d.req !== undefined ? d.req : `task:${d.task}`, resposta: d.resposta, arquivo: abs }));
}

/**
 * FIEL-8 b8: o revisor revê o diff INTEIRO, `<gabaritoBase>...<sha do último task.concluida>`, nunca `<sha anterior>..<sha novo>`;
 * se esse último foi reentrega, `reentrega: <motivo>`. Sem base gravada ou sem sha: `diff: null` e aviso (nunca inventa base nem diff parcial).
 */
function diffDoRevisor(c, eventos, task, aviso) {
  const ord = ordenar(eventos);
  const ultimo = (ord.ok ? ord.eventos : []).filter((e) => e.tipo === 'task.concluida' && e.dados?.task === task).at(-1);
  const branch = ramo(c, task);
  let base = '';
  try { base = git(c.raiz, 'config', '--get', `branch.${branch}.gabaritoBase`); } catch { /* ausente */ }
  const sha = ultimo?.dados?.sha;
  const reentrega = typeof ultimo?.dados?.motivo === 'string' ? { reentrega: ultimo.dados.motivo } : {};
  if (base === '' || typeof sha !== 'string' || sha === '') {
    aviso.push(`diff da task ${task} indeterminado (${base === '' ? `sem branch.${branch}.gabaritoBase` : 'último task.concluida sem sha'}): o revisor lê o diff inteiro desde a base da worktree`);
    return { diff: null, ...reentrega };
  }
  return { diff: `${base}...${sha}`, ...reentrega };
}

/**
 * O item de despacho carrega o que o /clear apaga: `spec` (ponteiro do topo do plano), `modelo`, `decisoes`, `aprendizados` (regras D do brief deste papel) e `emendas` (as aprovadas dos REQs da task: o
 * arquivo da spec nunca é editado pela emenda, então o implementador, a correção e o revisor leem o diff aqui) e, na `correcao`, `achados` (caminho do
 * arquivo da rodada reprovada). Arquivo de achados ausente ou vazio não vira caminho: `achados: null` e aviso (o orquestrador não manda corrigir às cegas).
 */
function enriquecer(c, plano, eventos, item, aviso, extra) {
  const t = plano.tasks.find((x) => x.id === item.task);
  const reqs = Array.isArray(t?.reqs) ? t.reqs : [];
  const saida = {
    ...item,
    ...(typeof plano.spec === 'string' ? { spec: plano.spec } : {}),
    // `description` do `Agent` (E4): `"<task> <papel>"` exato; é a ligação do agente vivo com a task em `casarAgente` (painel-equipe.ts).
    descricao: `${item.task} ${item.papel}`,
    modelo: modeloDoItem(extra.cfg, item.papel, aviso),
    decisoes: decisoesDoItem(c, plano, item, reqs, extra),
    emendas: extra.est.aprovadas.filter((p) => daAncora(p, item.task, reqs)).map((p) => ({ proposta_seq: p.seq, req: rotuloDaAncora(p), diff: p.diff })),
    // E5a (GM-13): as regras D vigentes que entram no brief DESTE papel (`brief:<papel>` exato; M nunca entra).
    aprendizados: paraDestino(extra.vigentes, `brief:${item.papel}`).map((a) => a.regra),
    // GM-36 T4 (REQ-TET-3): a task liberada que volta ao despacho leva o total de reprovações da vida dela (só com ciclo anterior); só informação
    ...totalDaTask(eventos, item.task),
  };
  if (item.papel === 'revisor') return { ...saida, ...diffDoRevisor(c, eventos, item.task, aviso) };
  if (item.papel !== 'correcao') return saida;
  const ord = ordenar(eventos);
  const reprovado = (ord.ok ? ord.eventos : []).filter((e) => e.tipo === 'review.veredito' && e.dados?.task === item.task && e.dados?.veredito === 'REPROVADO').at(-1);
  const { wt: pastaWt, falha: semWt } = pastaDaWorktreeParaLer(c.raiz, c.entrega, item.task);
  if (semWt !== null) aviso.push(`não achei a worktree de ${item.task} (${semWt}): os achados dela não foram lidos`);
  const arq = semWt === null && Number.isInteger(reprovado?.dados?.rodada) ? caminhoAchados(pastaWt, reprovado.dados.rodada) : null;
  if (arq !== null && achadosLegiveis(arq)) return { ...saida, achados: arq };
  aviso.push(`achados da task ${item.task} ausentes ou vazios${arq === null ? '' : ` em ${relative(c.raiz, arq)}`}: o revisor precisa regravá-los antes da correção`);
  return { ...saida, achados: null };
}

// ─────────────────────────────────────────────────────────────── emenda, desvio, descoberta

const CODIGO_JULGAMENTO = { 'diário fora de ordem': 'diario_invalido', 'proposta já julgada': 'ja_julgada', 'proposta inexistente': 'proposta_inexistente' };

/**
 * Caminho real da spec do plano, com contenção léxica E por `realpath` na raiz (symlink dentro da raiz que aponta para fora é recusado).
 * Base única de `reqNaSpec` e `shaDaSpec`: a spec que prova um REQ é a mesma que o dono aprova. `raiz` = checkout da sessão
 * (`checkoutDaSessao`, T38), nunca a principal. Nunca lança.
 * `erro` ∈ `sem_spec`, `spec_fora_da_raiz`, `spec_ausente` (ENOENT), `spec_ilegivel` (outro erro, diretório, não regular).
 */
function caminhoDaSpec(raiz, plano) {
  const spec = plano?.spec;
  if (typeof spec !== 'string' || spec === '') return { ok: false, erro: 'sem_spec', mensagem: 'o plano não tem `spec` (texto não vazio): não há spec a aprovar' };
  const fora = { ok: false, erro: 'spec_fora_da_raiz', mensagem: `a spec ${JSON.stringify(spec)} está fora da raiz do repositório` };
  try {
    const abs = resolve(raiz, spec);
    const rel = relative(raiz, abs);
    if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return fora;
    const real = realpathSync(abs);
    const relReal = relative(realpathSync(raiz), real);
    if (relReal.startsWith('..') || isAbsolute(relReal)) return fora;
    if (!statSync(real).isFile()) return { ok: false, erro: 'spec_ilegivel', mensagem: `a spec ${JSON.stringify(spec)} não é um arquivo regular` };
    return { ok: true, spec, real };
  } catch (e) {
    if (e?.code === 'ENOENT') return { ok: false, erro: 'spec_ausente', mensagem: `a spec ${JSON.stringify(spec)} não existe` };
    return { ok: false, erro: 'spec_ilegivel', mensagem: `a spec ${JSON.stringify(spec)} está ilegível (${e?.code ?? e?.message})` };
  }
}

/**
 * O sha256 único da spec (D-P2): "aguardando" no painel (T9) e "já aprovada" no hook (T8) comparam este número.
 * São os BYTES do arquivo no CHECKOUT DA SESSÃO (`checkoutDaSessao`, T38: DP-3 aj. 4), sem decodificar. Nunca lança.
 * `{ok:true, spec, sha256}` ou `{ok:false, erro, mensagem}`, `erro` ∈ `sem_spec`, `spec_fora_da_raiz`, `spec_ausente`, `spec_ilegivel`, `spec_vazia`.
 */
export function shaDaSpec(raiz, plano) {
  const r = lerSpec(raiz, plano);
  return r.ok ? { ok: true, spec: r.spec, sha256: r.sha256 } : r;
}

/**
 * Os bytes da spec e o sha256 deles (E4, T9): o painel tira o título (H1) dos MESMOS bytes que deram o sha. Mesma resolução de `shaDaSpec`.
 * `{ok:true, spec, sha256, bytes}` ou `{ok:false, erro, mensagem}`. Nunca lança.
 */
export function lerSpec(raiz, plano) {
  const r = caminhoDaSpec(raiz, plano);
  if (!r.ok) return r;
  try {
    const bytes = readFileSync(r.real);
    if (bytes.length === 0) return { ok: false, erro: 'spec_vazia', mensagem: `a spec ${JSON.stringify(r.spec)} tem 0 bytes` };
    return { ok: true, spec: r.spec, sha256: createHash('sha256').update(bytes).digest('hex'), bytes };
  } catch (e) {
    if (e?.code === 'ENOENT') return { ok: false, erro: 'spec_ausente', mensagem: `a spec ${JSON.stringify(r.spec)} não existe` };
    return { ok: false, erro: 'spec_ilegivel', mensagem: `a spec ${JSON.stringify(r.spec)} está ilegível (${e?.code ?? e?.message})` };
  }
}

const SPEC_MAX = 4 * 1024 * 1024;
const ausenteFs = (e) => e?.code === 'ENOENT' || e?.code === 'ENOTDIR';

/**
 * GM-14 T15 (REQ-TRI-1): as specs de `docs/superpowers/specs/*.md` da raiz dada, em ordem de nome, como `SpecFato` de `trilha.ts`:
 * `{caminho, pbi, sha256, secoes, titulo}`. `pbi` = o 1º token `PBI: <ID>` do CABEÇALHO (DP-3 aj. 1, a regra de `painel-medir.mjs`
 * `pbiDoCabecalho`): só linhas antes do 1º `## ` e entre as 15 primeiras; token precedido de início, espaço ou `·` e o ID inteiro (sem
 * `[A-Za-z0-9-]` depois) casando `idPadrao` ancorado; senão `null`. O corpo nunca conta. `sha256` dos bytes; `secoes` = linhas `## `;
 * `titulo` = o 1º `# `. Não arquivo regular ou maior que 4 MiB fica de fora. Diretório ausente ⇒ `[]`; ilegível ⇒ lança
 * `Falha('specs_ilegiveis')`: falha de leitura nunca vira "sem spec". `idPadrao` ausente ⇒ `fluxo.idPadrao` de origin (`idPadraoDe`).
 */
export function lerSpecs(raiz, idPadrao = idPadraoDe(raiz)) {
  let reId;
  try { reId = new RegExp(`^(?:${idPadrao})$`); } catch { reId = new RegExp(`^(?:${PADROES.idPadrao})$`); }
  const dir = join(raiz, 'docs', 'superpowers', 'specs');
  let nomes;
  try {
    nomes = readdirSync(dir).filter((n) => n.endsWith('.md')).sort();
  } catch (e) {
    if (ausenteFs(e)) return [];
    throw new Falha('specs_ilegiveis', `não consegui listar as specs (${e.code ?? 'erro'})`);
  }
  const specs = [];
  for (const nome of nomes) {
    const arq = join(dir, nome);
    let st;
    try { st = lstatSync(arq); } catch (e) { throw new Falha('specs_ilegiveis', `não consegui ler ${nome} (${e.code ?? 'erro'})`); }
    if (!st.isFile() || st.size > SPEC_MAX) continue;
    let bytes;
    try { bytes = readFileSync(arq); } catch (e) { throw new Falha('specs_ilegiveis', `não consegui ler ${nome} (${e.code ?? 'erro'})`); }
    const linhas = bytes.toString('utf8').split('\n');
    let pbi = null;
    for (const l of linhas.slice(0, 15)) {
      if (/^##\s/.test(l)) break;
      const m = /(?:^|[\s·])PBI:\s*([A-Za-z0-9-]+)(?![A-Za-z0-9-])/.exec(l.slice(0, 400));
      if (m !== null) { pbi = reId.test(m[1]) ? m[1] : null; break; }
    }
    const t = linhas.find((l) => l.startsWith('# '));
    specs.push({
      caminho: `docs/superpowers/specs/${nome}`, pbi, sha256: createHash('sha256').update(bytes).digest('hex'),
      secoes: linhas.filter((l) => l.startsWith('## ')).length, titulo: t === undefined ? '' : t.slice(2).trim(),
    });
  }
  return specs;
}

/** REQ com trecho na spec do plano. Spec ausente, ilegível ou fora da raiz ⇒ `false` (sem a spec não há como provar o REQ). */
function reqNaSpec(c, plano, req) {
  const r = caminhoDaSpec(checkoutDaSessao(c.cwd), plano);
  if (!r.ok) return false;
  try {
    return trechoDoReq(readFileSync(r.real, 'utf8'), req) !== null;
  } catch {
    return false;
  }
}

function propor(c, plano, dados, antesDoAppend) {
  // GM-15 T11: a Sombra só redige a 3ª proposta com `sombra.julga_emendas` em origin (a mesma regra de `emenda julgar`)
  if (dados.origem === 'sombra') exigirJulgaEmendas(c, 'propõe emenda');
  const eventos = lerDiarioEstrito(c.dirEntrega);
  if (diarioInvalido(plano, eventos)) throw new Falha('diario_invalido', 'o diário da entrega não passa na tabela de transições; nada foi gravado');
  // GM-23 T6 (emenda 4): o estado DERIVADO `integrada` (não "tem task.integrada solta") decide quais tasks não disputam arquivo
  const motivo = validarProposta(plano, projetarEmendas(eventos), dados, tasksIntegradas(plano, eventos));
  if (motivo !== null) throw new Falha(motivo.startsWith('req_obrigatorio') ? 'req_obrigatorio' : 'proposta_recusada', motivo, { motivo });
  if (dados.task === undefined && !plano.tasks.some((t) => Array.isArray(t.reqs) && t.reqs.includes(dados.req)) && !reqNaSpec(c, plano, dados.req)) {
    throw new Falha('req_desconhecido', `${dados.req} não está em nenhuma task do plano nem na spec: erro de digitação prenderia o \`concluir\` até o dono rejeitar; nada foi gravado`);
  }
  let ts = null;
  gravar(c, plano, 'emenda.proposta', dados, (candidato) => { ts = candidato.ts; if (antesDoAppend) antesDoAppend(); });
  // O `seq` da linha só o arquivo sabe (o candidato de `gravar` sai de uma leitura anterior ao lock): relê e acha a linha pelo `ts` e pelos `dados`.
  const depois = lerDiarioEstrito(c.dirEntrega);
  const minhas = depois.filter((e) => e.sessao === SESSAO_EMENDAS && e.tipo === 'emenda.proposta' && e.ts === ts && isDeepStrictEqual(e.dados, dados));
  if (minhas.length !== 1) {
    throw new Falha('seq_nao_confirmado', `a emenda.proposta FOI gravada (events.${SESSAO_EMENDAS}.jsonl), mas achei ${minhas.length} linha(s) com o mesmo ts e os mesmos dados: não sei qual é o proposta_seq; confira o diário`);
  }
  const congeladas = tasksCongeladas(plano, depois);
  return { proposta_seq: minhas[0].seq, ...(dados.req !== undefined ? { req: dados.req } : {}), ancora: rotuloDaAncora(dados), ...(dados.task !== undefined ? { task: dados.task } : {}), congeladas: plano.tasks.map((t) => t.id).filter((id) => congeladas.has(id)) };
}

/** `emenda propor` fora do despacho de `executar`, para o teste injetar uma escrita concorrente (`antes`) entre a conferência e o append. Devolve o resultado ou lança. */
export function proporEmenda(cwd, flags, { antes } = {}) {
  formaEmenda(['propor'], flags);
  const c = contexto(cwd, { entrega: flags.entrega, sessao: SESSAO_EMENDAS });
  const dados = prepararProposta(cwd, flags);
  return propor(c, carregarPlano(c), dados, antes);
}

/** O julgamento que FECHA a proposta: a regra única `fecharJulgamentos` (T36: sem cópia aqui) sobre o diário ordenado. */
function julgamentoQueFecha(eventos, seq) {
  const ord = ordenar(eventos);
  if (!ord.ok) return null;
  const f = fecharJulgamentos(ord.eventos).get(seq);
  return f === undefined ? null : { tipo: f.aprova ? 'spec.emendada' : 'emenda.rejeitada', origem: f.origem };
}

/** Julga a proposta `seq` e relê: `ok` só com o evento gravado E fechando a proposta com a mesma origem. Sem lock (limite do `gravar`). */
function julgar(c, plano, seq, decisao, origem, antes) {
  const eventos = lerDiarioEstrito(c.dirEntrega);
  if (diarioInvalido(plano, eventos)) throw new Falha('diario_invalido', 'o diário da entrega não passa na tabela de transições; nada foi gravado');
  const est = projetarEmendas(eventos);
  const motivo = validarJulgamento(est, seq, origem, origem === 'sombra');
  if (motivo !== null) throw new Falha(CODIGO_JULGAMENTO[motivo] ?? 'julgamento_invalido', motivo);
  const proposta = est.abertas.find((p) => p.seq === seq) ?? est.rejeitadas.find((p) => p.seq === seq) ?? est.aprovadas.find((p) => p.seq === seq); // julgada pela Sombra: revisão do dono (D-G15, D-G18)
  const tipo = decisao === 'aprovar' ? 'spec.emendada' : 'emenda.rejeitada';
  gravar(c, plano, tipo, { proposta_seq: seq, origem }, () => { if (antes) antes(); });
  const fecha = julgamentoQueFecha(lerDiarioEstrito(c.dirEntrega), seq);
  if (fecha === null || fecha.tipo !== tipo || fecha.origem !== origem) {
    throw new Falha('julgamento_sem_efeito', `o evento ${tipo} da proposta #${seq} foi gravado, mas ${fecha === null ? 'o diário relido não a fecha' : `outro julgamento (${fecha.tipo}, origem ${fecha.origem}) a fecha`}: confira o diário`);
  }
  // GM-23 T6 (N2): sem `req` a âncora é a task (`rotuloDaAncora` do chamador); com `req` a forma é a de sempre
  return { seq, ...(proposta.req !== undefined ? { req: proposta.req } : { task: proposta.task }), tipo, entrega: c.entrega };
}

const CODIGO_APLICAR = {
  diario_invalido: ['diario_invalido', 'o diário da entrega não passa na leitura de emendas; nada foi gravado'],
  seq_invalido: ['argumento_invalido', 'seq inválido: esperado inteiro >= 1'],
  emenda_nao_aprovada: ['emenda_nao_aprovada', 'só aplica emenda com `spec.emendada` (aprovada) nesta entrega; aberta, rejeitada ou inexistente não'],
  ja_aplicada: ['ja_aplicada', 'esta emenda já foi aplicada no texto; cada seq se aplica uma vez'],
  spec_sem_aprovacao: ['spec_sem_aprovacao', 'não há `spec.aprovada` nesta entrega: a cadeia parte de uma aprovação do dono'],
};

/**
 * T54 (emenda 54): `emenda aplicar <seq>` grava `spec.aplicada {seq, spec, sha256_antes, sha256_depois}` depois que o orquestrador editou o texto da spec.
 * Nenhum sha vem por argumento: `sha256_antes` é a ponta da cadeia lida do diário (`validarAplicacao`, a regra única de `emenda.ts`) e `sha256_depois` é o
 * sha do arquivo em disco (`shaDaSpec`, bytes do checkout da sessão). Arquivo igual à ponta ⇒ `nada_a_aplicar`. Uma edição que cobre duas emendas
 * aplica UMA seq por vez (1 aplicar por seq; a 2ª fica `nada_a_aplicar` até outra edição). Vale também para o desfazer (`reverte`, emenda 25 m.4): nunca grava `sha256_antes == sha256_depois`; limite declarado: 2 textos desfeitos numa edição só fecham UMA emenda, a outra recusa até nova edição. A conferência final relê o diário depois do gancho `antes`:
 * ponta que mudou ⇒ `cadeia_quebrada`; spec que mudou ⇒ `spec_mudou`. Limite declarado: o orquestrador redige o texto aplicado; conferi-lo contra o diff
 * aprovado é do revisor da entrega (o registro lista cada aplicada).
 */
function aplicar(c, plano, seq, antesDaGravacao) {
  const eventos = lerDiarioEstrito(c.dirEntrega);
  if (diarioInvalido(plano, eventos)) throw new Falha('diario_invalido', 'o diário da entrega não passa na tabela de transições; nada foi gravado');
  const v = validarAplicacao(eventos, seq);
  if (!v.ok) throw new Falha(CODIGO_APLICAR[v.motivo][0], `${CODIGO_APLICAR[v.motivo][1]}; nada foi gravado`);
  const checkout = checkoutDaSessao(c.cwd);
  const alvo = { spec: v.ponta.spec };
  const depois = shaDaSpec(checkout, alvo);
  if (!depois.ok) throw new Falha(depois.erro, `${depois.mensagem}; nada foi gravado`);
  if (depois.sha256 === v.ponta.sha256) throw new Falha('nada_a_aplicar', `a spec ${v.ponta.spec} está igual ao último sha aceito (${v.ponta.sha256.slice(0, 12)}…): edite o texto da emenda antes de aplicar; nada foi gravado`);
  // GM-15 T36 (emenda 25 m.4): o desfazer do texto de emenda revertida pelo dono; o arquivo que volta ao sha que a emenda deixou não desfez nada
  if (v.reverte === true && depois.sha256 === v.sha_aplicado) throw new Falha('nada_a_aplicar', `a spec ${v.ponta.spec} segue com o sha256 que a emenda ${seq} deixou (${depois.sha256.slice(0, 12)}…): desfaça o texto da emenda revertida antes de aplicar; nada foi gravado`);
  const dados = { seq, spec: v.ponta.spec, sha256_antes: v.ponta.sha256, sha256_depois: depois.sha256, ...(v.reverte === true ? { reverte: true } : {}) };
  const conferir = () => {
    antesDaGravacao?.();
    const de_novo = validarAplicacao(lerDiarioEstrito(c.dirEntrega), seq);
    if (!de_novo.ok || de_novo.ponta.sha256 !== v.ponta.sha256 || de_novo.ponta.spec !== v.ponta.spec || de_novo.reverte !== v.reverte) {
      throw new Falha('cadeia_quebrada', 'a cadeia de specs aceitas mudou entre a leitura e a gravação (outra aprovação ou aplicação); leia o diário e aplique de novo. Nada foi gravado');
    }
    const rel = shaDaSpec(checkout, alvo);
    if (!rel.ok || rel.sha256 !== depois.sha256) throw new Falha('spec_mudou', 'a spec mudou entre o cálculo do sha256 e a gravação; aplique de novo. Nada foi gravado');
  };
  gravar(c, plano, 'spec.aplicada', dados, conferir);
  const ponta = pontaDaSpec(lerDiarioEstrito(c.dirEntrega)).ponta;
  if (ponta === null || ponta.sha256 !== depois.sha256) {
    throw new Falha('aplicacao_sem_efeito', `o evento spec.aplicada foi gravado mas o diário relido não leva a cadeia ao sha256 ${depois.sha256.slice(0, 12)}…; confira o diário`);
  }
  return { ...dados, entrega: c.entrega, aplicadas: ponta.aplicadas };
}

/** `emenda aplicar` em processo, com o gancho `antes` (entre as conferências e o append) para o teste simular a corrida. Nunca lança. */
export function aplicarEmenda(cwd, seq, { antes, sessao, entrega } = {}) {
  try {
    if (!Number.isInteger(seq) || seq < 1) throw new Falha('argumento_invalido', `seq ${JSON.stringify(seq)}: esperado inteiro >= 1`);
    const c = contexto(cwd, { sessao, entrega });
    return { ok: true, ...aplicar(c, carregarPlano(c), seq, antes) };
  } catch (e) {
    if (e instanceof Falha) return { ok: false, erro: e.erro, mensagem: e.message };
    return { ok: false, erro: 'excecao', mensagem: e instanceof Error ? e.message : String(e) };
  }
}

/** A Sombra só age (julga emenda, adia, corta, reabre de fora) com `sombra.julga_emendas: true` em `origin/HEAD`; o config local não conta. Uma regra, todas as bordas. */
function exigirJulgaEmendas(c, verbo) {
  const o = lerConfigOrigin(c.raiz);
  const liga = o.fonte === 'origin' && o.cfg.sombra !== null && typeof o.cfg.sombra === 'object' && o.cfg.sombra.julga_emendas === true;
  if (!liga) {
    throw new Falha('julga_emendas_desligado', o.invalida
      ? `config de origin/HEAD inválida (${o.motivo}): sem sombra.julga_emendas verdadeiro lá, a Sombra não ${verbo}; nada foi gravado`
      : `sombra.julga_emendas não é true em origin/HEAD (o config local não conta): a Sombra não ${verbo}; nada foi gravado`);
  }
}

/** `foraPermitido` do núcleo ⇒ `Falha` com o código da recusa; a lista de dependentes vai no corpo e na mensagem. */
function recusarSeNaoPodeSair(p, task) {
  if (p.ok) return;
  if (p.motivo === 'dependentes') throw new Falha('dependentes_nao_fora', `a task ${task} tem dependente que ainda não está fora (${p.dependentes.join(', ')}): tire-os primeiro; nada foi gravado`, { dependentes: p.dependentes });
  if (p.motivo === 'estado') throw new Falha('task_nao_pode_sair', `a task ${task} está em ${p.estado}: só sai do alvo task não integrada e sem agente em voo; nada foi gravado`);
  if (p.motivo === 'task_desconhecida') throw new Falha('task_fora_do_plano', `task ${task} não está no plano`);
  throw new Falha('diario_invalido', 'o diário da entrega não passa na tabela de transições; nada foi gravado');
}

/**
 * REQ-ENT-2: grava `task.fora` (a task sai do alvo). `foraPermitido` roda antes e DENTRO de `gravar`, sobre o diário que ele leu (outra sessão pode ter gravado no meio).
 * Relê o diário: só `{task, estado}` com o estado novo lido do disco é sucesso. Lança `Falha`.
 */
function gravarFora(c, plano, { task, como, motivo, origem, fonte }) {
  const conferir = (_candidato, lidos) => recusarSeNaoPodeSair(foraPermitido(plano, lidos, task), task);
  conferir(null, lerDiarioEstrito(c.dirEntrega));
  gravar(c, plano, 'task.fora', { task, como, motivo, origem, ...(fonte !== undefined ? { fonte } : {}) }, conferir);
  const depois = estadoDaTask(c, task);
  if (depois.estado !== como) throw new Falha('fora_sem_efeito', `o evento de ${task} foi gravado mas o diário relido mostra a task em ${depois.estado}, não ${como}; confira o diário`);
  return { task, entrega: c.entrega, estado: depois.estado };
}

/** `loop.mjs adiar|cortar <task> --motivo --origem sombra --fonte`: a Sombra tira a task do alvo (exige `sombra.julga_emendas` em `origin/HEAD`). */
function foraComoSombra(c, plano, { task, como, motivo, fonte }) {
  tarefa(plano, task);
  exigirJulgaEmendas(c, como === 'adiada' ? 'adia' : 'corta');
  return { ...gravarFora(c, plano, { task, como, motivo, origem: 'sombra', fonte }), origem: 'sombra', fonte };
}

/** `loop.mjs reabrir <task> --origem sombra --fonte`: devolve a task de `adiada`/`cortada` a `pendente` rodada 0 (a tabela recusa fora de `fora`). */
function reabrirComoSombra(c, plano, task, fonte) {
  exigirJulgaEmendas(c, 'reabre');
  gravar(c, plano, 'task.reaberta', { task, origem: 'sombra', fonte, de: 'fora' });
  const depois = estadoDaTask(c, task);
  if (depois.estado !== 'pendente') throw new Falha('reabertura_sem_efeito', `o evento de ${task} foi gravado mas o diário relido mostra a task em ${depois.estado}; confira o diário`);
  return { task, entrega: c.entrega, estado: depois.estado, origem: 'sombra', fonte };
}

/** Comum aos dois caminhos do dono: valida a forma, abre o contexto e recusa entrega publicada. Nunca lança para fora das funções exportadas. */
function contextoDoDono(cwd, task, sessao, entrega) {
  if (typeof task !== 'string' || !ID_RE.test(task)) throw new Falha('id_invalido', `task ${JSON.stringify(task)} fora da forma ${ID_RE}`);
  if (typeof sessao !== 'string' || !SESSAO_RE.test(sessao)) throw new Falha('argumento_invalido', `sessão fora da forma ${SESSAO_RE}`);
  // GM-18 (REQ-ENC-3): com a entrega no argumento, a forma e a pasta vêm antes de tudo (nada é criado); sem ela, a entrega da branch, como na 2.2.0.
  if (entrega !== undefined && (typeof entrega !== 'string' || !ENTREGA_RE.test(entrega))) throw new Falha('id_invalido', `entrega ${JSON.stringify(entrega)} fora da forma ${ENTREGA_RE}`);
  const c = contexto(cwd, entrega === undefined ? { sessao } : { entrega, sessao });
  if (entrega !== undefined && !(existsSync(c.dirEntrega) && statSync(c.dirEntrega).isDirectory())) {
    throw new Falha('entrega_inexistente', `a entrega ${entrega} não existe (sem .harness/entregas/${entrega}); nada foi criado nem gravado`);
  }
  recusarSePublicada(c);
  const plano = carregarPlano(c);
  tarefa(plano, task);
  return { c, plano };
}

/**
 * REQ-ENT-2: a ÚNICA gravação de `task.fora {origem:"dono"}`. Fora de `ESPEC` de propósito, como `liberarTeto`: nenhum argumento do CLI chega aqui,
 * só o hook `UserPromptExpansion` do comando que o dono digita (T7). Nunca lança: `{ok:true, task, estado}` ou `{ok:false, erro, mensagem}`.
 */
export function foraDono(cwd, task, como, motivo, sessao, entrega) {
  try {
    if (como !== 'adiada' && como !== 'cortada') throw new Falha('argumento_invalido', `como ${JSON.stringify(como)}: esperado adiada ou cortada`);
    if (typeof motivo !== 'string' || motivo.trim() === '') throw new Falha('argumento_invalido', 'motivo vazio: esperado texto');
    const { c, plano } = contextoDoDono(cwd, task, sessao, entrega);
    return { ok: true, ...gravarFora(c, plano, { task, como, motivo, origem: 'dono' }) };
  } catch (e) {
    if (e instanceof Falha) return { ok: false, erro: e.erro, mensagem: e.message, ...(e.extra?.dependentes !== undefined ? { dependentes: e.extra.dependentes } : {}) };
    return { ok: false, erro: 'excecao', mensagem: e instanceof Error ? e.message : String(e) };
  }
}

/** REQ-ENT-2: a ÚNICA gravação de `task.reaberta {origem:"dono", de:"fora"}` (fora de `ESPEC`; só o hook do comando humano a chama, T7). Nunca lança. */
export function reabrirDono(cwd, task, sessao, entrega) {
  try {
    const { c, plano } = contextoDoDono(cwd, task, sessao, entrega);
    gravar(c, plano, 'task.reaberta', { task, origem: 'dono', fonte: 'comando do dono', de: 'fora' });
    const depois = estadoDaTask(c, task);
    if (depois.estado !== 'pendente') throw new Falha('reabertura_sem_efeito', `o evento de ${task} foi gravado mas o diário relido mostra a task em ${depois.estado}; confira o diário`);
    return { ok: true, task, entrega: c.entrega, estado: depois.estado };
  } catch (e) {
    if (e instanceof Falha) return { ok: false, erro: e.erro, mensagem: e.message };
    return { ok: false, erro: 'excecao', mensagem: e instanceof Error ? e.message : String(e) };
  }
}

function julgarComoSombra(c, plano, seq, decisao) {
  exigirJulgaEmendas(c, 'julga');
  return { ...julgar(c, plano, seq, decisao, 'sombra'), origem: 'sombra' };
}

/**
 * Julgamento do DONO: a ÚNICA gravação de `spec.emendada`/`emenda.rejeitada` com `origem:"dono"`. Fora de `ESPEC`: nenhum argumento do CLI chega aqui, só o
 * hook `UserPromptExpansion` (`emenda-dono.mjs`), disparado pelo comando que o dono digita. Nunca lança: `{ok:true, seq, req, tipo, entrega}` só com o evento
 * gravado E relido fechando a proposta com origem `dono`; qualquer outra coisa é `{ok:false, erro, mensagem}`. `opcoes.antes` é gancho de teste (corrida).
 */
export function julgarEmendaDono(cwd, seq, decisao, sessao, opcoes = {}) {
  try {
    if (!Number.isInteger(seq) || seq < 1) throw new Falha('argumento_invalido', `seq ${JSON.stringify(seq)}: esperado inteiro >= 1`);
    if (decisao !== 'aprovar' && decisao !== 'rejeitar') throw new Falha('argumento_invalido', `decisão ${JSON.stringify(decisao)}: esperado aprovar ou rejeitar`);
    if (typeof sessao !== 'string' || !SESSAO_RE.test(sessao)) throw new Falha('argumento_invalido', `sessão fora da forma ${SESSAO_RE}`);
    const c = contexto(cwd, { sessao });
    return { ok: true, ...julgar(c, carregarPlano(c), seq, decisao, 'dono', opcoes.antes) };
  } catch (e) {
    if (e instanceof Falha) return { ok: false, erro: e.erro, mensagem: e.message };
    return { ok: false, erro: 'excecao', mensagem: e instanceof Error ? e.message : String(e) };
  }
}

// ─────────────────────────────────────────────────────────────── despacho

/**
 * `sessao` de `anotar`: a mesma forma do `<sessao>` de `IdPergunta` (`[A-Za-z0-9-]{1,128}`, sem `.` nem `_`, que o `SESSAO_RE` do diário aceita) e
 * diferente de `herdar` (`herdar:<n>` é a forma do id herdado). Uma `duvida` gravada numa sessão fora disso viraria pergunta que ninguém responde.
 */
const SESSAO_PERGUNTA_RE = /^[A-Za-z0-9-]{1,128}$/;
/** GM-31 T6 (REQ-FIL-1): o que `anotar --tipo duvida` sem `--categoria` diz: a nota segue, e a dúvida fica com o dono. */
const AVISO_SEM_CATEGORIA = 'sem --categoria a dúvida fica com o dono; dúvida técnica: --categoria tecnica --task <T>';

/** Leitor de `anotar`: `--opcao` se repete (2–4 na `duvida`), as demais flags não; sem posicional. Uso errado sai 2. */
function lerArgsAnotar(argv) {
  const uso = 'uso: loop.mjs anotar --tipo <ideia|desvio|assunto|duvida|pendencia> --texto <t> [--entrega <ID>] [--sessao <id>] [--opcao <r>]… | loop.mjs anotar --fechar <sessao>:<seq> [--entrega <ID>] [--sessao <id>]';
  const flags = {};
  const opcoes = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) throw new Falha('uso', `anotar não tem argumento posicional (${JSON.stringify(a)}). ${uso}`, {}, 2);
    const nome = a.slice(2);
    if (!['tipo', 'texto', 'entrega', 'sessao', 'opcao', 'fechar', 'categoria', 'task'].includes(nome)) throw new Falha('uso', `argumento desconhecido para anotar: ${a}. ${uso}`, {}, 2);
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) throw new Falha('uso', `${a} sem valor. ${uso}`, {}, 2);
    if (nome === 'opcao') opcoes.push(v);
    else if (Object.hasOwn(flags, nome)) throw new Falha('uso', `${a} repetido. ${uso}`, {}, 2);
    else flags[nome] = v;
    i++;
  }
  // GM-15 T35 (r.10): `--fechar <sessao>:<seq>` fecha a própria pendência; não se mistura com o que grava nota
  if (Object.hasOwn(flags, 'fechar')) {
    if (['tipo', 'texto', 'categoria', 'task'].some((n) => Object.hasOwn(flags, n)) || opcoes.length > 0) throw new Falha('uso', `--fechar não se mistura com --tipo, --texto, --opcao, --categoria nem --task. ${uso}`, {}, 2);
    if (!ID_PERGUNTA_RE.test(flags.fechar) || flags.fechar.startsWith('herdar:')) throw new Falha('uso', `--fechar ${JSON.stringify(flags.fechar.slice(0, 60))} fora da forma <sessao>:<seq>. ${uso}`, {}, 2);
    return { flags, opcoes };
  }
  for (const nome of ['tipo', 'texto']) if (!Object.hasOwn(flags, nome)) throw new Falha('uso', `anotar exige --${nome}. ${uso}`, {}, 2);
  // GM-31 T6 (REQ-FIL-1): a dúvida categorizada. Só a flag nova recusa; sem `--categoria` a nota de sempre segue (com aviso).
  if (Object.hasOwn(flags, 'task') && !Object.hasOwn(flags, 'categoria')) throw new Falha('uso', `--task sem --categoria: a task só vale na dúvida categorizada (--categoria <c> --task <T>). ${uso}`, {}, 2);
  if (Object.hasOwn(flags, 'categoria')) {
    if (flags.tipo !== 'duvida') throw new Falha('uso', `--categoria só vale em --tipo duvida. ${uso}`, {}, 2);
    if (!CATEGORIAS.includes(flags.categoria)) throw new Falha('uso', `--categoria fora da lista (${CATEGORIAS.join(', ')}). ${uso}`, {}, 2);
    if (flags.categoria === 'tecnica' && !Object.hasOwn(flags, 'task')) throw new Falha('uso', `categoria tecnica exige --task <T>: sem a task a Sombra não tem âncora. ${uso}`, {}, 2);
  }
  return { flags, opcoes };
}

/**
 * Destino: `--entrega`; senão a entrega da branch (a regra de `contexto`); senão `_sem-id`. `--entrega` diferente da branch grava nela e só nela:
 * a nota não identifica entrega (quem identifica é o painel, por um 2º fato). Fora de repositório falha: sem raiz não há diário.
 */
function destinoDeAnotar(cwd, flags) {
  try {
    return contexto(cwd, flags);
  } catch (e) {
    if (!(e instanceof Falha) || e.erro !== 'entrega_nao_inferida') throw e;
    const raiz = raizPrincipal(cwd);
    return { cwd, raiz, entrega: '_sem-id', dirEntrega: diario.dirEntrega(raiz, null), sessao: flags.sessao ?? 'loop' };
  }
}

/**
 * `anotar` (GM-14, REQ-DIA-2): grava `nota` sem plano. Ordem: uso (2) ⇒ forma da T1 (tipo, 1 linha, até 160 CARACTERES, opções 2–4 só na `duvida`)
 * ⇒ canário no texto e em cada opção ⇒ entrega e raiz ⇒ diário legível ⇒ `diario.append`. Recusa em qualquer passo: rc 1, `erro` com o motivo
 * (nunca o valor), nada gravado. Diário ausente cria a pasta; diário com linha ilegível ou cadeia quebrada recusa (`diario_ilegivel`): anotar não piora o que já quebrou.
 */
/**
 * GM-15 T35 (r.10, C5): `anotar --fechar <sessao>:<seq>` fecha SÓ nota `pendencia` de autoria do orquestrador (`agente: orquestrador`) ainda aberta
 * (`pendenciaAberta`, a regra única), gravando `dono.resposta {pergunta, opcao: 1, rotulo: "feito"}` como o botão "feito". Item do dono (pendência de outro
 * autor, dúvida, emenda, pedido de /clear) ou id que não existe recusa com rc 1 e nada gravado.
 */
function fecharPropria(c, id) {
  const eventos = lerDiarioEstrito(c.dirEntrega);
  const nota = eventos.find((e) => `${e.sessao}:${e.seq}` === id);
  const ord = ordenar(eventos);
  const evs = ord.ok ? ord.eventos : eventos;
  const aberta = nota !== undefined && nota.agente === 'orquestrador' && pendenciaAberta(evs, nota) !== null;
  if (!aberta) {
    throw new Falha('nao_e_pendencia_aberta_do_orquestrador', `${id} não é pendência aberta escrita pelo orquestrador; item do dono (pergunta, dúvida, emenda, pedido de limpar a conversa) só o dono fecha; nada foi gravado`);
  }
  let autor = 'desconhecido';
  try { autor = git(c.raiz, 'config', 'user.email') || autor; } catch { /* sem user.email: o diário aceita "desconhecido" */ }
  const dados = { pergunta: id, opcao: 1, rotulo: 'feito' };
  const r = diario.append(c.dirEntrega, c.sessao, { ts: new Date().toISOString(), autor, sessao: c.sessao, agente: 'orquestrador', tipo: 'dono.resposta', dados });
  if (!r.ok || r.gravado !== 'evento') throw new Falha('evento_nao_gravado', `fechamento não gravado: ${r.ok ? 'recusado pelo diário' : r.erro}`);
  return { evento: { tipo: 'dono.resposta', dados }, entrega: c.entrega, sessao: c.sessao };
}

function anotar(argv, cwd) {
  const { flags, opcoes } = lerArgsAnotar(argv);
  if (Object.hasOwn(flags, 'fechar')) {
    if (flags.entrega !== undefined && !ENTREGA_RE.test(flags.entrega)) throw new Falha('entrega_invalida', `--entrega "${flags.entrega}" fora da forma ${ENTREGA_RE}`);
    return fecharPropria(destinoDeAnotar(cwd, flags), flags.fechar);
  }
  if (flags.entrega !== undefined && !ENTREGA_RE.test(flags.entrega)) throw new Falha('entrega_invalida', `--entrega "${flags.entrega}" fora da forma ${ENTREGA_RE}`);
  if (flags.sessao !== undefined && (!SESSAO_PERGUNTA_RE.test(flags.sessao) || flags.sessao === 'herdar')) {
    throw new Falha('argumento_invalido', `--sessao fora da forma ${SESSAO_PERGUNTA_RE} (ou "herdar"): a pergunta da nota se chamaria <sessao>:<n> e ninguém a responderia`);
  }
  // GM-15 T35 (r.13, D-G12 1): o painel do dono só mostra o que trava e só ele decide; lembrete/obrigação do orquestrador vai ao plano ou à retomada
  if (flags.tipo === 'pendencia') {
    throw new Falha('pendencia_do_orquestrador', 'pendência do orquestrador não vai ao painel do dono: anote no plano (plano.json, brief da task) ou na retomada; o que só o dono decide é --tipo duvida com 2 a 4 --opcao; nada foi gravado');
  }
  // GM-31 T6 (REQ-FIL-1): com `--categoria` o evento é `duvida.aberta {texto, categoria, opcoes, task?}` (a `nota` recusa esses campos); sem ela, a nota de sempre.
  const categorizada = flags.categoria !== undefined;
  const tipoDoEvento = categorizada ? 'duvida.aberta' : 'nota';
  const dados = categorizada
    ? { texto: flags.texto, categoria: flags.categoria, opcoes, ...(flags.task !== undefined ? { task: flags.task } : {}) }
    : { tipo: flags.tipo, texto: flags.texto, ...(opcoes.length > 0 ? { opcoes } : {}) };
  const invalida = formaInvalida(tipoDoEvento, dados);
  if (invalida !== null) throw new Falha('forma_invalida', `${invalida}; nada foi gravado`);
  for (const [nome, v] of [['texto', flags.texto], ...opcoes.map((o, i) => [`opcao ${i + 1}`, o])]) {
    const padrao = diario.recusaCanario(v);
    if (padrao !== null) throw new Falha('segredo_na_nota', `${nome} casa o canário de segredo (${padrao}); nada foi gravado`);
  }
  const c = destinoDeAnotar(cwd, flags);
  // a task da dúvida é do plano da entrega: task que o plano não tem não segura nada, e sem plano não há onde conferir
  if (flags.task !== undefined) tarefa(carregarPlano(c), flags.task);
  lerDiarioEstrito(c.dirEntrega);
  let autor = 'desconhecido';
  try { autor = git(c.raiz, 'config', 'user.email') || autor; } catch { /* sem user.email: o diário aceita "desconhecido" */ }
  const r = diario.append(c.dirEntrega, c.sessao, { ts: new Date().toISOString(), autor, sessao: c.sessao, agente: 'orquestrador', tipo: tipoDoEvento, dados });
  if (!r.ok) throw new Falha(/^forma_invalida: /.test(r.erro) ? 'forma_invalida' : 'evento_nao_gravado', `${tipoDoEvento === 'nota' ? 'nota' : 'dúvida'} não gravada: ${r.erro}`);
  if (r.gravado !== 'evento') throw new Falha('evento_nao_gravado', `${tipoDoEvento === 'nota' ? 'nota' : 'dúvida'} recusada pelo diário (canário ou tamanho)`);
  return { evento: { tipo: tipoDoEvento, dados }, entrega: c.entrega, sessao: c.sessao, ...(flags.tipo === 'duvida' && !categorizada ? { aviso: [AVISO_SEM_CATEGORIA] } : {}) };
}

/**
 * GM-31 T7 (REQ-SES-1): `vaga` e `sessao` desviam antes de `carregarPlano`. O contexto (e o evento) é o da entrega da BRANCH da regente: `--entrega` de `sessao abrir`
 * é só a entrega que será aberta (nunca a do contexto) e `vaga` não tem `--entrega`. Entrega já publicada não ganha sessão nova. O que o módulo
 * lança fora de `Falha` vira `excecao` sem o texto original (que pode citar o caminho do clone, da conta ou da pasta de estado).
 */
async function vagaOuSessao(cmd, pos, flags, cwd) {
  const c = contexto(cwd, {});
  // O diário da regente é lido ANTES de qualquer efeito: o `gravar` o lê de novo, mas só depois de a vaga ser registrada, da sessão abrir ou parar. `vaga listar` só lê.
  if (!(cmd === 'vaga' && pos[0] === 'listar')) lerDiarioEstrito(c.dirEntrega);
  if (cmd === 'sessao' && pos[0] === 'abrir' && typeof flags.entrega === 'string' && entregaPublicada(c.raiz, flags.entrega, SESSAO_QUALQUER)) {
    throw new Falha('entrega_publicada', `a entrega ${flags.entrega} já está publicada (PR mergeado, sem outro aberto): ela não ganha sessão nova; nada foi aberto`);
  }
  const deps = { c, gravar, lerDiarioEstrito, Falha, rodar: rodarProcesso, agora: Date.now, env: process.env };
  try {
    return await (cmd === 'vaga' ? comandoVaga(deps, pos, flags) : comandoSessao(deps, pos, flags));
  } catch (e) {
    if (cmd === 'sessao' && pos[0] === 'abrir' && typeof pos[1] === 'string') registrarFalha(c, `sessao abrir ${pos[1]}`, undefined, e);
    if (e instanceof Falha) throw e;
    throw new Falha('excecao', `${cmd} ${pos[0] ?? ''}: erro inesperado (o texto original pode citar caminho e fica fora da saída)`);
  }
}

/**
 * GM-27 T5: `refs`, `assumir`, `mutar`, `mutacoes`, `recurso` e `esperar` (e, GM-28 T1, `veredito-entrega` e `metricas`) desviam antes de `contexto` e `carregarPlano`; cada um vive no módulo dele, com as dependências injetadas
 * (como `loop-vaga.mjs`). `contexto` e `carregarPlano` chegam como funções: o módulo que precisa da entrega as chama, e `nao_implementado` não depende de entrega nem de plano.
 * O que o módulo lança fora de `Falha` vira `excecao` sem o texto original (que pode citar caminho de clone, de conta ou URL).
 */
async function comandoDeModulo(cmd, pos, flags, cwd) {
  const deps = {
    cwd, flags, Falha, gravar, gravarSemPlano, lerDiarioEstrito, contexto: (extra = {}) => contexto(cwd, { ...flags, ...extra }), carregarPlano,
    raizDe: () => raizPrincipal(cwd), rodar: rodarProcesso, agora: Date.now, env: ambienteGit(),
  };
  const corpo = {
    refs: comandoRefs, assumir: loopDono.assumir, mutar: loopMutacoes.mutar, mutacoes: loopMutacoes.mutacoes, recurso: loopRecurso.recurso, esperar: loopEspera.esperar, recibo: loopRecibo.recibo,
    'veredito-entrega': loopVeredito.vereditoEntrega, metricas: loopMetricas.metricas,
  }[cmd];
  try {
    return await corpo(deps, pos, flags);
  } catch (e) {
    if (e instanceof Falha) throw e;
    throw new Falha('excecao', `${cmd} ${pos[0] ?? ''}: erro inesperado (o texto original pode citar caminho e fica fora da saída)`);
  }
}

/**
 * GM-27 T33 (REQ-DNO-1, REQ-DNO-2): a recusa dos comandos sobre task em voo de outra dona viva (`dono_vivo`) e, em `reabrir` e `parar`, da task sem dona (`sem_dono`): a MESMA `presaPorOutra` do `proxima`.
 * Roda ANTES de qualquer efeito (com o diário que o comando acabou de ler) e de novo DENTRO do `antes` do `gravar`, sobre o diário que ele leu: outra sessão pode ter assumido no meio.
 */
function conferirDona(c, plano, task, comando, eventos = lerDiarioEstrito(c.dirEntrega)) {
  loopDono.conferirDona({ Falha, plano, eventos, task, sessao: c.sessaoDoContexto, env: process.env, comando });
}

async function executar(argv, cwd) {
  // GM-31 T7: a sessão que não é a dona da vaga (cópia, ainda sem posse, token que não vale) não grava estado por nenhum comando. 1ª linha: antes de `anotar` e de `lerArgs`.
  exigirPosse(process.env, Falha);
  // Desvia antes de `lerArgs`: `--opcao` se repete (2–4), o que o leitor comum recusa como flag repetida.
  if (argv[0] === 'anotar') return anotar(argv.slice(1), cwd);
  const { cmd, pos, flags } = lerArgs(argv);
  const forma = validarForma(cmd, pos, flags);
  if (cmd === 'vaga' || cmd === 'sessao') return await vagaOuSessao(cmd, pos, flags, cwd);
  if (CMDS_DE_MODULO.includes(cmd)) return await comandoDeModulo(cmd, pos, flags, cwd);
  // `aprendizados` lê a árvore da raiz principal: não depende da entrega da branch nem de plano (D-P1c-5), então desvia ANTES de `contexto` e `carregarPlano`.
  if (cmd === 'aprendizados') return loopAprendizado.aprendizados({ cwd, raizPrincipal, Falha }, pos, flags);
  // Uso, conversão e canário do `aprendizado` só dependem dos argumentos: conferidos antes de abrir entrega, plano e diário.
  const aprendizadoPronto = cmd === 'aprendizado' ? loopAprendizado.preparar(Falha, pos, flags) : undefined;
  const c = contexto(cwd, cmd === 'emenda' && forma.sub === 'propor' ? { ...flags, sessao: SESSAO_EMENDAS } : flags);
  if (COMANDOS_VEDADOS_EM_PUBLICADA.has(cmd)) recusarSePublicada(c);
  if (cmd === 'parar') {
    // GM-27 T33: `nao_conseguiu` por task em voo de outra dona viva é da dona; sem dona, pede `assumir`. Sem plano, com plano ou diário que não se leem, o `parar` segue como sempre (quem não lê não sabe de dona; o `parar` é o registro de que o loop parou).
    let conferirNaTrava = () => {};
    if (forma.motivo === 'nao_conseguiu') {
      let planoDaParada = null;
      let eventosDaParada = null;
      try { planoDaParada = carregarPlano(c); eventosDaParada = lerDiarioEstrito(c.dirEntrega); } catch (e) { if (!(e instanceof Falha)) throw e; planoDaParada = null; }
      if (planoDaParada !== null) {
        const conferirParada = (eventos) => loopDono.conferirParada({ Falha, plano: planoDaParada, eventos, sessao: c.sessaoDoContexto, env: process.env });
        conferirParada(eventosDaParada);
        // releitura de dentro do append: outra sessão pode ter assumido depois da 1ª leitura; diário que deixou de ler segue (como acima)
        conferirNaTrava = () => {
          let lidos;
          try { lidos = lerDiarioEstrito(c.dirEntrega); } catch (e) { if (e instanceof Falha) return; throw e; }
          conferirParada(lidos);
        };
      }
    }
    return { ...gravarSemPlano(c, 'loop.parar', { motivo: forma.motivo }, conferirNaTrava) };
  }
  // Tudo que só depende dos argumentos (diff, tamanho, canário, caminhos) é conferido antes de abrir o plano e o diário.
  let propostaPronta;
  if (cmd === 'emenda' && forma.sub === 'propor') propostaPronta = prepararProposta(cwd, flags);
  if (cmd === 'desvio' || cmd === 'descoberta') {
    limitarTextos(forma.textos);
    limitarDados(forma.dados);
    const invalida = formaInvalida(cmd, forma.dados);
    if (invalida !== null) throw new Falha('argumento_invalido', invalida);
  }
  let plano;
  try {
    plano = carregarPlano(c);
  } catch (e) {
    // REQ-APR-1 (D-23-7): `proxima` sem `plano.json` diz se a spec já foi aprovada e o próximo passo; `erro` e rc ficam os de sempre.
    if (cmd === 'proxima' && e instanceof Falha && e.erro === 'plano_ausente') throw aprovacaoSemPlano(c, e, flags.entrega);
    throw e;
  }
  const { task } = forma;
  switch (cmd) {
    case 'desvio': {
      const t = tarefa(plano, task);
      if (!Array.isArray(t.reqs) || !t.reqs.includes(forma.req)) throw new Falha('req_fora_da_task', `${forma.req} não está em \`reqs\` da task ${task}`);
      return { evento: gravar(c, plano, 'desvio', forma.dados) };
    }
    case 'descoberta': return { evento: gravar(c, plano, 'descoberta', forma.dados) };
    case 'emenda':
      if (forma.sub === 'propor') return propor(c, plano, propostaPronta);
      if (forma.sub === 'aplicar') return aplicar(c, plano, forma.seq);
      return julgarComoSombra(c, plano, forma.seq, forma.decisao);
    case 'proxima': return proxima(c, plano, flags);
    case 'fila': {
      const eventos = lerDiarioEstrito(c.dirEntrega);
      if (diarioInvalido(plano, eventos)) throw new Falha('diario_invalido', 'o diário da entrega não passa na tabela de transições (evento fora de ordem ou de task desconhecida)');
      const cfgLote = configDoLote(lerConfigOrigin(c.raiz));
      const fila = (evs, vivos) => filaDaRaiz({ c: comCheckout(c), plano, eventos: evs, cfgLote, vivos });
      if (forma.sub === 'listar') return loopFila.listar({ c, eventos, filaDaRaiz: fila }, forma);
      return loopFila.resolver({ c, plano, eventos, filaDaRaiz: fila, gravar, Falha }, forma);
    }
    case 'decidido': {
      // GM-26 T5 (REQ-POU-1): `conversa.decidida` na sessão da conversa (a flag ou a do ambiente), não em `loop`: é a sessão que o `exigeDecidida` compara. A guarda o nega a subagent (T6).
      if (c.sessaoDoContexto === undefined) throw new Falha('sessao_ausente', 'decidido grava na sessão desta conversa: passe --sessao <id> (ou rode onde CLAUDE_CODE_SESSION_ID existe); nada foi gravado');
      return { evento: gravar({ ...c, sessao: c.sessaoDoContexto }, plano, 'conversa.decidida', forma.dados), sessao: c.sessaoDoContexto };
    }
    case 'aprendizado': case 'pousar': case 'registro':
      // T38: a spec do registro é a do checkout da sessão, a mesma que `aprovarSpec` grava (o `raiz` que o módulo passa é ignorado).
      const shaDoCheckout = (_raiz, p) => shaDaSpec(checkoutDaSessao(c.cwd), p);
      // GM-26 T5 r1 (MAJOR 2): `conversaSuja` é a MESMA `contextoDaSessao` do `proxima`: o `pousar` sem mod recusa onde o `proxima` pede o `decidido` antes.
      const conversaSuja = (eventos) => contextoDaSessao(c.raiz, c.sessaoDoContexto, eventos).exigeDecidida;
      // GM-27 T33: o `pousar` ignora a task em voo de outra dona viva (e a sem dona), como o núcleo no limite de contexto: só `minha`, `minha_de_antes` e `morta` o seguram
      const seguramOPouso = (eventos, tasks) => loopDono.seguramOPouso({ plano, eventos, sessao: c.sessaoDoContexto, env: process.env, tasks });
      return loopAprendizado[cmd]({ c, plano, gravar, lerDiarioEstrito, Falha, git, shaDaSpec: shaDoCheckout, pronto: aprendizadoPronto, conversaSuja, seguramOPouso }, pos, flags);
    case 'abrir': {
      let aberto;
      try { aberto = abrir(c, plano, task); } catch (e) { registrarFalha(c, 'abrir', task, e); throw e; }
      resolverOperacao(c, plano, 'abrir', task, `abrir ${task} deu certo na repetição`);
      return aberto;
    }
    case 'fechar': {
      tarefa(plano, task);
      const fechado = fechar(c, task);
      // o `integrar` que merge-ou e falhou só em `fechar` termina aqui: o item que mandava repetir sai
      resolverOperacao(c, plano, 'integrar', task, `fechar ${task} terminou o integrar que falhou em fechar_falhou`, 'fechar_falhou');
      return fechado;
    }
    case 'integrar':
      try { return await integrar(c, plano, task); } catch (e) { registrarFalha(c, 'integrar', task, e); throw e; }
    case 'iniciar': {
      tarefa(plano, task);
      // GM-27 T8 (REQ-DNO-1): a task em voo tem dona. Sem sessão (flag ou CLAUDE_CODE_SESSION_ID) não há quem gravar: recusa ANTES de qualquer efeito. O evento segue na sessão `loop` (a autoria e o `recusarSePublicada` não mudam).
      if (c.sessaoDoContexto === undefined) throw new Falha('sessao_ausente', 'iniciar grava a dona da task: passe --sessao <id> (ou rode onde CLAUDE_CODE_SESSION_ID existe); nada foi gravado');
      // GM-27 T33: task em voo de outra dona viva não é iniciada por esta sessão
      conferirDona(c, plano, task, 'iniciar');
      // GM-26 T5 (REQ-POU-1, #91): pouso pendente, contexto acima do limite e base alta recusam ANTES de qualquer efeito (worktree, modelo, evento)
      const avisoPouso = barrarSePousoPendente(c, forma.papel);
      worktreeViva(c, task);
      // `--modelo` (o do despacho) vence o config; sem o flag, o da 2.0.0 (família do config para o papel).
      const { modelo: doConfig, aviso } = modeloDaInicio(c, forma.papel);
      const modelo = forma.modelo ?? doConfig;
      // Emenda 12: o revisor revê o sha do último task.concluida (o `<sha>` do diff do item, b8); o APROVADO copia este valor.
      const sha = forma.papel === 'revisor' ? ultimoDaTask(c, task, (e) => e.tipo === 'task.concluida')?.dados?.sha : undefined;
      // GM-23 T7 (REQ-MUT-1, N5): o revisor recebe as mutações já conferidas, com a mesma regra do `integrar` (no escopo ⇒ do sha; fora ⇒ árvore principal).
      if (forma.papel === 'revisor') carregarMutacoes(c, plano, lerDiarioEstrito(c.dirEntrega), tarefa(plano, task), sha, worktreeViva(c, task));
      // GM-32 T14: o revisor vê o que entrou por comando (último `mutacoes.gravadas`, T15) e o que o autor do merge decidiu à mão, mesmo com o arquivo fora do diff.
      const doRevisor = forma.papel === 'revisor' ? paraORevisor(c, plano, task, sha) : { aviso: [] };
      const dados = { task, papel: forma.papel, ...(modelo !== undefined ? { modelo } : {}), ...(sha !== undefined ? { sha } : {}), ...(forma.executor !== undefined ? { executor: forma.executor, motivo: forma.motivo } : {}), dono: loopDono.donoDaSessao(c.sessaoDoContexto) };
      // GM-20 DT12: 1 por vez, por entrega. A regra é `coberturaDoOrquestrador` (a do painel), lida sobre o diário que o `gravar` acabou de ler.
      const umPorVez = (_candidato, lidos) => {
        conferirDona(c, plano, task, 'iniciar', lidos);
        if (forma.executor === undefined) return;
        const ord = ordenar(lidos);
        const ocupada = [...coberturaDoOrquestrador(ord.ok ? ord.eventos : [])].find(([t]) => t !== task);
        if (ocupada !== undefined) throw new Falha('executor_ocupado', `a task ${ocupada[0]} já está com o orquestrador nesta entrega (1 por vez); nada foi gravado`, { task: ocupada[0] });
      };
      // o ponto de aviso é de outro módulo: se lançar, o texto original (pode citar caminho de clone ou de conta) fica fora; entra 1 aviso fixo e o iniciar segue
      let doPonto;
      try { doPonto = loopDono.avisosDoIniciar(c, task, forma.papel); } catch { doPonto = ['aviso do iniciar indisponível: erro inesperado no ponto de aviso (o texto original fica fora da saída)']; }
      const avisos = [...avisoPouso, ...aviso, ...doPonto, ...doRevisor.aviso];
      return { evento: gravar(c, plano, 'task.iniciada', dados, umPorVez), ...(doRevisor.mutacoes !== undefined ? { mutacoes: doRevisor.mutacoes } : {}), ...(doRevisor.merges !== undefined ? { merges: doRevisor.merges } : {}), ...(avisos.length > 0 ? { aviso: avisos } : {}) };
    }
    case 'concluir': {
      tarefa(plano, task);
      conferirDona(c, plano, task, 'concluir');
      const wt = worktreeViva(c, task);
      const sha = git(wt, 'rev-parse', `refs/heads/${ramo(c, task)}`);
      // FIEL-8 b5 (e 4.i do P1, PROVISÓRIO): o sha do último task.concluida da task já foi entregue; sem commit novo não há o que revisar.
      // GM-23 T5 (REQ-TETO-3, S5): depois de `task.reaberta` do dono ou da Sombra (a liberação concede rodada nova) o mesmo sha volta ao revisor; a retomada não é liberação.
      const shaIgual = (_candidato, eventos) => {
        conferirDona(c, plano, task, 'concluir', eventos);
        const ord = ordenar(eventos);
        const daTask = (ord.ok ? ord.eventos : []).filter((e) => TIPOS_DE_TASK.includes(e.tipo) && e.dados?.task === task);
        const i = daTask.findLastIndex((e) => e.tipo === 'task.concluida');
        if (i < 0 || daTask[i].dados?.sha !== sha) return;
        const liberada = daTask.slice(i + 1).some((e) => e.tipo === 'task.reaberta' && (e.dados?.origem === 'dono' || e.dados?.origem === 'sombra'));
        if (!liberada) throw new Falha('sha_igual', `o sha ${sha.slice(0, 12)} é o do último task.concluida de ${task}: faça o commit novo antes de concluir; nada foi gravado`);
      };
      const dadosConcluida = { task, sha, ...(forma.motivo !== undefined ? { motivo: forma.motivo } : {}) };
      // GM-28 T7 (REQ-FLX-1): a checagem rápida do projeto, antes de gravar e fora da trava do diário (até 90 s); vale também na reentrega. `conferirAntes` roda as recusas do gravar (transição, sha_igual) sem gravar.
      const SO_CONFERIR = new Error('so-conferir');
      const conferirAntes = () => {
        try { gravar(c, plano, 'task.concluida', dadosConcluida, (candidato, eventos) => { shaIgual(candidato, eventos); throw SO_CONFERIR; }); } catch (e) { if (e !== SO_CONFERIR) throw e; }
      };
      await conferirRapidos(c, wt, task, sha, conferirAntes);
      const evento = gravar(c, plano, 'task.concluida', dadosConcluida, shaIgual);
      // GM-33 T23 (REQ-CTX-1): o relatório e o recibo do implementador vão para a entrega; a entrega n é a contagem de `task.concluida` da task (a que acabou de ser gravada inclusive). Ausente é aviso, nunca recusa.
      const entrega = entregarRelatorioDaTask(c, plano, task, wt, 'implementador', (eventos) => eventos.filter((e) => e.tipo === 'task.concluida' && e.dados?.task === task).length, { shaEsperado: sha, resultado: 'concluida' });
      return { evento, ...entrega };
    }
    case 'bloqueio':
      tarefa(plano, task);
      conferirDona(c, plano, task, 'bloqueio');
      return { evento: gravar(c, plano, 'task.bloqueada', { task, negacao: forma.negacao }, (_candidato, lidos) => conferirDona(c, plano, task, 'bloqueio', lidos)) };
    case 'ci': return { evento: gravar(c, plano, 'ci.resultado', { verde: forma.verde, ...(forma.alvo !== undefined ? { alvo: forma.alvo } : {}) }) };
    case 'veredito': {
      tarefa(plano, task);
      conferirDona(c, plano, task, 'veredito');
      // GM-34 T2 (REQ-TET-1, P3 da Sombra): REPROVADO sem BLOCKER nem MAJOR da rodada 2 em diante cai em `reprovada`, que a cláusula 7 não corrige e o `/liberar` recusa: recusa antes de gravar.
      // Quem aprova ou reclassifica é o revisor, nunca o orquestrador; a rodada 1 segue aceita (a correção a recebe).
      if (forma.veredito === 'REPROVADO' && forma.rodada >= 2 && forma.blocker === 0 && forma.major === 0) {
        throw new Falha('reprovado_sem_grave', `REPROVADO só com MINOR não vale da rodada 2 em diante (rodada ${forma.rodada}, 0 BLOCKER e 0 MAJOR): a correção não o recebe e o /liberar o recusa. Quem decide é o revisor, nunca o orquestrador: ou aprova com APROVADO com os MINOR no backlog (sem BLOCKER nem MAJOR o veredito é APROVADO), ou o revisor reclassifica o achado como BLOCKER ou MAJOR (falta de prova, mutação viva e suíte que não roda são achado grave, não MINOR) e o veredito sai com a contagem certa; nada foi gravado`);
      }
      // REPROVADO sem achados no disco manda uma correção às cegas, e o /clear apaga o que o revisor disse: exige o arquivo.
      const wt = forma.veredito === 'REPROVADO' ? worktreeViva(c, task) : null;
      const exigirAchados = () => {
        if (wt === null) return;
        const arq = caminhoAchados(wt, forma.rodada);
        if (!achadosLegiveis(arq)) {
          throw new Falha('achados_ausentes', `REPROVADO exige os achados em ${relative(c.raiz, arq)} (arquivo não vazio); grave-os e repita o veredito; nada foi gravado`, { achados: arq });
        }
      };
      // Emenda 12: o APROVADO COPIA o sha do último `iniciar revisor` (nunca recalcula do diário) e o HEAD da branch tem de ser ele.
      const aprovado = forma.veredito === 'APROVADO';
      const sha = aprovado ? ultimoDaTask(c, task, (e) => e.tipo === 'task.iniciada' && e.dados?.papel === 'revisor')?.dados?.sha : undefined;
      const conferir = (_candidato, lidos) => {
        conferirDona(c, plano, task, 'veredito', lidos);
        exigirAchados();
        if (!aprovado || typeof sha !== 'string') return;
        let head = '';
        try { head = git(c.raiz, 'rev-parse', `refs/heads/${ramo(c, task)}`); } catch { /* sem branch */ }
        if (head !== sha) {
          // GM-34 T2 (REQ-TET-2): a saída em 3 comandos, nesta ordem; o revisor revê o commit novo, qualquer que seja o diff. Só com a task em `em_revisao`: em `no_teto` o `concluir --motivo gate` é transição inválida (r1 MINOR).
          const saida = estadoDaTask(c, task).estado === 'em_revisao' ? `. Saída, nesta ordem: \`loop.mjs reabrir ${task}\`, \`loop.mjs concluir ${task} --motivo gate\` e \`loop.mjs iniciar ${task} revisor\` (o revisor revê o commit novo)` : '';
          throw new Falha('sha_diferente', `o HEAD de ${ramo(c, task)} (${head === '' ? 'ausente' : head.slice(0, 12)}) não é o sha ${sha.slice(0, 12)} que o revisor recebeu no iniciar: o APROVADO não vale para commit que ele não viu; nada foi gravado${saida}`);
        }
      };
      const dados = { task, veredito: forma.veredito, rodada: forma.rodada, blocker: forma.blocker, major: forma.major, ...(sha !== undefined ? { sha } : {}) };
      const evento = gravar(c, plano, 'review.veredito', dados, conferir);
      // GM-28 T8 (REQ-FLX-2): a categoria vai logo depois do veredito (tipo próprio, a forma do veredito não muda), só com achado grave; a lista já foi conferida em `validarForma`, antes do 1º evento.
      // Sem teste do APROVADO com contagem: a tabela de transições recusa APROVADO com BLOCKER ou MAJOR (`veredito.aprovado.com_achado`), então só o REPROVADO chega aqui com `grave`.
      const grave = forma.blocker + forma.major > 0;
      const categorias = grave && forma.categorias !== undefined ? gravar(c, plano, 'review.categorias', { task, rodada: forma.rodada, categorias: forma.categorias }) : undefined;
      const semCategoria = grave && forma.categorias === undefined
        ? [`veredito REPROVADO com BLOCKER ou MAJOR sem --categorias: gravado como está e não se repete (outro veredito da mesma rodada é recusado ou conta em dobro); a categoria passa a ser exigida na versão seguinte, então a partir do próximo REPROVADO passe --categorias <a,b> (${CATEGORIAS_DE_ACHADO.join(' | ')}), 1 a ${CATEGORIAS_POR_VEREDITO_MAX} por veredito`] : [];
      // GM-33 T23 (REQ-CTX-1): o relatório e o recibo do revisor, da rodada do veredito; o `sha` esperado é o do `iniciar revisor` (o commit que ele recebeu). Ausente é aviso, nunca recusa.
      const shaRecebido = ultimoDaTask(c, task, (e) => e.tipo === 'task.iniciada' && e.dados?.papel === 'revisor')?.dados?.sha;
      const { wt: pastaWt, falha: semWt } = pastaDaWorktreeParaLer(c.raiz, c.entrega, task);
      const entrega = semWt === null ? entregarRelatorioDaTask(c, plano, task, pastaWt, 'revisor', () => forma.rodada, { shaEsperado: shaRecebido, resultado: forma.veredito, blocker: forma.blocker, major: forma.major }) : {};
      const avisosDoVeredito = [...semCategoria, ...(semWt === null ? [] : [`não achei a worktree de ${task} (${semWt}): o relatório e o recibo do revisor não foram copiados para a entrega`]), ...(entrega.aviso ?? [])];
      return { evento, ...(categorias !== undefined ? { categorias } : {}), ...entrega, ...(avisosDoVeredito.length > 0 ? { aviso: avisosDoVeredito } : {}) };
    }
    case 'reabrir':
      tarefa(plano, task);
      if (forma.sombra) return reabrirComoSombra(c, plano, task, forma.fonte);
      conferirDona(c, plano, task, 'reabrir');
      return { evento: gravar(c, plano, 'task.reaberta', { task, origem: 'retomada' }, (_candidato, lidos) => conferirDona(c, plano, task, 'reabrir', lidos)) };
    case 'adiar': case 'cortar': return foraComoSombra(c, plano, forma);
    case 'liberar': return liberarComoSombra(c, plano, task, forma.hash, forma.abordagem);
    default: throw new Falha('uso', `comando desconhecido: ${cmd}`, {}, 2);
  }
}

/**
 * GM-33 T23 (REQ-CTX-1): depois do evento da task, copia o relatório e o recibo do papel para `.harness/entregas/<id>/relatorios/` e grava `recibo.gravado` (`loop-recibo.mjs`).
 * `rodada(eventos)` diz o `<n>` do arquivo, lido do diário já com o evento da task. Nunca lança: o que falta ou falha sai em `aviso`, e a task já foi gravada.
 */
function entregarRelatorioDaTask(c, plano, task, wt, papel, rodada, extra) {
  let r;
  try {
    r = loopRecibo.entregarRelatorio({ deps: { gravar }, c, plano, wt, task, papel, rodada: rodada(lerDiarioEstrito(c.dirEntrega)), ...extra });
  } catch (e) {
    r = { aviso: [`o relatório do ${papel} não foi copiado para a entrega (erro inesperado: ${e instanceof Error ? String(e.message).split('\n')[0] : 'desconhecido'})`] };
  }
  return { ...(r.relatorio !== undefined ? { relatorio: r.relatorio } : {}), ...(r.aviso.length > 0 ? { aviso: r.aviso } : {}) };
}

/** Último evento da task (na ordem do diário) que casa `filtro`; diário fora de ordem ⇒ nenhum (a tabela do `gravar` recusa depois). */
function ultimoDaTask(c, task, filtro) {
  const ord = ordenar(lerDiarioEstrito(c.dirEntrega));
  return (ord.ok ? ord.eventos : []).filter((e) => e.dados?.task === task && filtro(e)).at(-1);
}

/**
 * GM-32 T14: o que o `iniciar <task> revisor` mostra além do evento. `mutacoes`: {total, acrescentadas} do último `mutacoes.gravadas` da task (ausente se nenhum comando gravou).
 * `merges`: cada merge da task com os arquivos que o autor decidiu à mão (conflito ou diferente do automático). Não bloqueia: a linha principal que não se lê, ou o merge que não se confere,
 * vira aviso; o `integrar` é quem recusa.
 */
function paraORevisor(c, plano, task, sha) {
  const saida = { aviso: [] };
  const gravada = ultimoDaTask(c, task, (e) => e.tipo === 'mutacoes.gravadas');
  if (gravada !== undefined) saida.mutacoes = { total: gravada.dados.total, acrescentadas: gravada.dados.acrescentadas };
  if (typeof sha !== 'string') return saida;
  try {
    const wt = worktreeViva(c, task);
    const base = ramoDoPrincipal(checkoutDe(c));
    if (!loopIntegrar.temMerge(git, wt, base, sha)) return saida;
    const eventos = lerDiarioEstrito(c.dirEntrega);
    const nome = lerBaseDaEntrega(c.raiz, { lerConfigEntrega, resolverBaseEntrega }).resolvida.base;
    const linha = loopIntegrar.lerLinhaPrincipal({ git, raiz: c.raiz, nome, Falha }).ref;
    const merges = loopIntegrar.conferirMerges({ git, ambienteGit, wt, base, revisado: sha, linha, escopoEfetivo: escopo(wt, escopoDaTask(plano, projetarEmendas(eventos), task)), Falha });
    saida.merges = merges.map((m) => ({ merge: m.merge, arquivos: m.arquivos, conflito: m.conflito, fora_do_escopo: m.fora }));
    saida.aviso.push(...loopIntegrar.relatoDosMerges(merges));
  } catch (e) {
    saida.aviso.push(`merges da task não conferidos para o revisor (${e instanceof Falha ? e.erro : 'erro'}): o integrar confere de novo e recusa o que não passa`);
  }
  return saida;
}

/** Estado da task segundo o núcleo, lendo o diário de forma estrita; diário que a tabela recusa ⇒ falha, nunca um estado inventado. */
function estadoDaTask(c, task) {
  const eventos = lerDiarioEstrito(c.dirEntrega);
  const ord = ordenar(eventos);
  if (!ord.ok) throw new Falha('diario_invalido', 'o diário da entrega não está em ordem');
  const r = estadoDe(ord.eventos.filter((e) => TIPOS_DE_TASK.includes(e.tipo) && e.dados?.task === task));
  if ('invalido' in r) throw new Falha('diario_invalido', `diário da task ${task} fora da tabela de transições: ${r.invalido}`);
  const liberacoes = (origem) => eventos.filter((e) => e.tipo === 'task.reaberta' && e.dados?.task === task && e.dados?.origem === origem).length;
  // GM-14 T36 (furo 10): as liberações da Sombra contam à parte; `donos` segue sendo só a do dono (a releitura do `liberarTeto` não muda).
  return { estado: r.estado, donos: liberacoes('dono'), sombras: liberacoes('sombra') };
}

/**
 * Tira do caminho os achados do ciclo que terminou no teto: `<wt>/.tmp-gabarito/review-r*.md` da task vai por rename para
 * `.tmp-gabarito/ciclo-<n>/` (n = próximo livre), sem apagar. Sem isso o `veredito REPROVADO` do ciclo novo aceitaria achados velhos.
 * Worktree ou `.tmp-gabarito` ausente = nada a mover. `.tmp-gabarito` symlink/arquivo ⇒ `tmpdir_invalido`; rename que falha ⇒ `achados_nao_movidos`.
 */
function arquivarAchados(c, task) {
  const { wt, falha, outra } = pastaDaWorktreeParaLer(c.raiz, c.entrega, task);
  if (outra) return; // a pasta antiga é de outra entrega: esta task não tem worktree, não há achado dela a mover e os da outra ficam onde estão
  if (falha !== null) throw new Falha('achados_nao_movidos', `não achei a worktree de ${task} para mover os achados do ciclo anterior (${causaDoGit(falha)}); a liberação não foi gravada`);
  if (lstatOuNull(wt) === null) return;
  const tmp = validarTmp(wt);
  if (tmp === null) return;
  let nomes;
  try {
    nomes = readdirSync(tmp);
  } catch (e) {
    throw new Falha('achados_nao_movidos', `${TMP} ilegível (${e.code ?? e.message}); nada foi gravado`);
  }
  const achados = nomes.filter((n) => /^review-r\d+\.md$/.test(n));
  if (achados.length === 0) return;
  const usados = nomes.map((n) => /^ciclo-(\d+)$/.exec(n)).filter(Boolean).map((m) => Number(m[1]));
  const destino = join(tmp, `ciclo-${(usados.length ? Math.max(...usados) : 0) + 1}`);
  try {
    mkdirSync(destino);
    for (const n of achados) renameSync(join(tmp, n), join(destino, n));
  } catch (e) {
    throw new Falha('achados_nao_movidos', `não consegui mover os achados do ciclo anterior para ${relative(c.raiz, destino)} (${e.code ?? e.message}); a liberação não foi gravada`);
  }
}

/**
 * GM-32 T39: o caso da dona sem processo legível só vale na sessão interativa (REQ-SEG-1: o `-p` não confirma pelo dono). `sessaoP` é o resultado do hook (`{p:boolean}` ou `{erro}`) ou uma função que o dá
 * (o hook só a chama aqui, no caso novo: o teto e a órfã não pagam o `ps`). Só `{p:false}` passa: `{p:true}` ⇒ `sessao_p`; qualquer outra coisa (ausente, `{erro}`, torta, função que lança) ⇒ `sessao_nao_lida`.
 */
function exigirSessaoInterativa(sessaoP, task) {
  let leitura;
  try { leitura = typeof sessaoP === 'function' ? sessaoP() : sessaoP; } catch { leitura = undefined; }
  const objeto = leitura !== null && typeof leitura === 'object';
  if (objeto && leitura.p === true) {
    throw new Falha('sessao_p', `esta sessão é \`claude -p\` (sem terminal): confirmar que a dona de ${task} acabou é do dono, digitando /gabarito-mestre:liberar ${task} num terminal (sessão interativa). Nada foi gravado`);
  }
  if (!objeto || leitura.p !== false) {
    const porque = objeto && typeof leitura.erro === 'string' ? ` (${leitura.erro.replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, ' ').trim().slice(0, 120)})` : '';
    throw new Falha('sessao_nao_lida', `não consegui ler se esta sessão é interativa${porque}: digite /gabarito-mestre:liberar ${task} num terminal, ou repita depois. Nada foi gravado`);
  }
}

/**
 * REQ-LOOP-2: a ÚNICA gravação de `task.reaberta {origem:"dono"}`. Fora de `ESPEC` de propósito: nenhum argumento do CLI chega aqui,
 * só o hook `UserPromptExpansion` (`liberar-teto.mjs`), disparado pelo comando que o dono digita. Aceita `no_teto` e, desde a GM-23 T5 (REQ-TETO-4, S6, N4),
 * a ÓRFÃ: task em voo com a retomada gasta (`orfaComRetomadaGasta`, a MESMA regra do `proximaAcao`, lida só do diário: o hook não sabe dos agentes vivos).
 * Task em voo SEM retomada gasta recusa `nao_orfa`; qualquer outro estado, `nao_esta_no_teto` (a tabela aceita `reaberta.dono` como autotransição neles e gravar lá seria evento sem efeito que parece liberação).
 * Destino: do teto, `pendente`; da órfã, o MESMO da retomada (`implementando ⇒ pendente`, `em_revisao ⇒ concluida`, `corrigindo ⇒ reprovada`, rodada mantida).
 * Nunca lança: `{ok:true, task, estado, orfa}` só com o evento gravado E relido (um evento a mais para a task, no estado de destino);
 * qualquer outra coisa é `{ok:false, erro, mensagem}` com 0 eventos novos pela via normal. Sem lock (limite do `gravar`).
 *
 * GM-32 T39 (REQ-DNO-1): o TERCEIRO caso, e só ele: task em voo cuja dona o diário grava com `pid` NULO e que não é a sessão de quem digita (`donaIlegivelDa`, a MESMA regra do item da fila).
 * Só o dono, digitando, o confirma (a dona sem processo legível conta como viva para todo o resto). Exige a leitura de que esta sessão NÃO é `claude -p` (`sessaoP`, o resultado do hook, ou uma função que o dá;
 * só `{p:false}` passa: `-p` ⇒ `sessao_p`; ausente, `{erro}` ou torta ⇒ `sessao_nao_lida`). Dona com `pid` gravado não entra aqui (viva ou ilegível agora, recusa como antes). Relê a dona de dentro do append:
 * outra sessão que a tomou no meio ⇒ `dona_mudou`. Destino: o da retomada, rodada mantida. O teto e a órfã com a retomada gasta não olham o `sessaoP`.
 */
export function liberarTeto(cwd, task, sessao, sessaoP) {
  try {
    if (typeof task !== 'string' || !ID_RE.test(task)) throw new Falha('id_invalido', `task ${JSON.stringify(task)} fora da forma ${ID_RE}`);
    if (typeof sessao !== 'string' || !SESSAO_RE.test(sessao)) throw new Falha('argumento_invalido', `sessão fora da forma ${SESSAO_RE}`);
    const c = contexto(cwd, { sessao });
    recusarSePublicada(c);
    const plano = carregarPlano(c);
    tarefa(plano, task);
    const antes = estadoDaTask(c, task);
    const noTeto = antes.estado === 'no_teto';
    // GM-36 T4 (REQ-TET-3): o total da liberação do TETO, lido do diário de ANTES dela (o 1º teto não tem; a órfã e a dona sem processo legível não dizem total)
    const reprovacoes = noTeto ? reprovacoesDaTask(lerDiarioEstrito(c.dirEntrega), task) : null;
    const ilegivel = noTeto ? null : donaIlegivelDa(lerDiarioEstrito(c.dirEntrega), task, sessao);
    const orfa = !noTeto && ilegivel === null && orfaComRetomadaGasta(lerDiarioEstrito(c.dirEntrega), task);
    if (!noTeto && !orfa && ilegivel === null) {
      if (EM_VOO.includes(antes.estado)) {
        throw new Falha('nao_orfa', `task ${task} está em ${antes.estado} sem a retomada gasta: ainda cabe a retomada do loop, ou o agente está vivo. Só task no teto de rodadas ou órfã (em voo, com a retomada já gasta) se libera. Nada foi gravado`);
      }
      throw new Falha('nao_esta_no_teto', `task ${task} está em ${antes.estado}; só task no teto de rodadas ou órfã se libera. Nada foi gravado`);
    }
    // GM-27 T33 (REQ-DNO-1): a órfã cuja dona vive, ou conta como viva por não se ler (com o processo gravado), não é solta por esta via; sem processo gravado é o caso do dono (GM-32 T39, `ilegivel`)
    const conferirDonaViva = (eventos) => {
      const lida = loopDono.situacoesDasDonas({ plano, eventos, sessao, env: process.env, so: [task] }).leituras[task];
      if (lida !== undefined && lida.situacao === 'viva') {
        throw new Falha(lida.ilegivel === undefined ? 'dono_vivo' : 'dona_ilegivel', `a dona de ${task} ${lida.ilegivel === undefined ? 'está viva' : 'tem o processo sem leitura e conta como viva'}: liberar não a solta; espere, ou volte à sessão dela${loopDono.paraRetomar(lida.dona?.sessao)}. Nada foi gravado`);
      }
    };
    if (orfa) conferirDonaViva(lerDiarioEstrito(c.dirEntrega));
    if (ilegivel !== null) exigirSessaoInterativa(sessaoP, task);
    // a dona de dentro do append, pela MESMA regra: a que tomou a task no meio (ou voltou e agiu) tira o caso, e nada é gravado por cima dela
    const conferirDonaIlegivel = (eventos) => {
      const agora = donaIlegivelDa(eventos, task, sessao);
      if (agora === null || agora.evento.sessao !== ilegivel.evento.sessao || agora.evento.seq !== ilegivel.evento.seq) {
        throw new Falha('dona_mudou', `a dona de ${task} mudou (ou a task saiu de voo) depois da leitura: o caso da dona sem processo legível não vale mais; rode o comando de novo se ainda couber. Nada foi gravado`);
      }
    };
    const destino = noTeto ? 'pendente' : TRANSICOES[antes.estado]['reaberta.retomada'];
    // Projeta o candidato NA ORDEM REAL (relógio de outra sessão pode pô-lo antes do teto): se a task não chegaria ao destino, recusa com 0 bytes.
    const projetar = (candidato, eventos) => {
      if (orfa) conferirDonaViva(eventos); // releitura de dentro do append: outra sessão pode ter assumido depois da 1ª leitura
      if (ilegivel !== null) conferirDonaIlegivel(eventos);
      const ord = ordenar([...eventos, candidato]);
      if (!ord.ok) throw new Falha('diario_invalido', `a liberação de ${task} deixaria o diário fora de ordem; nada foi gravado`);
      const r = estadoDe(ord.eventos.filter((e) => TIPOS_DE_TASK.includes(e.tipo) && e.dados?.task === task));
      if ('invalido' in r || r.estado !== destino) {
        throw new Falha('relogio_do_diario', `a liberação de ${task} não levaria a task a ${destino}: na ordem do diário o evento cairia antes do estado de partida (um evento do diário tem relógio à frente do agora; estado projetado ${'invalido' in r ? r.invalido : r.estado}). Nada foi gravado`);
      }
      if (noTeto) arquivarAchados(c, task); // última coisa antes do append: toda recusa acima deixa os achados onde estão. A órfã em `corrigindo` precisa dos achados da rodada reprovada
    };
    gravar(c, plano, 'task.reaberta', { task, origem: 'dono' }, projetar);
    // O que só o disco revela (o projetado não vê escrita parcial, outra sessão gravando no meio): reler e conferir.
    const depois = estadoDaTask(c, task);
    if (depois.donos !== antes.donos + 1 || depois.estado !== destino) {
      throw new Falha('liberacao_sem_efeito', `o evento de ${task} foi gravado mas o diário relido não mostra a task em ${destino} (estado ${depois.estado}, liberações ${antes.donos} → ${depois.donos}); confira o diário`);
    }
    return { ok: true, task, entrega: c.entrega, estado: depois.estado, orfa, ...(reprovacoes !== null ? { reprovacoes } : {}), ...(ilegivel !== null ? { dona_ilegivel: true, dona: ilegivel.sessao } : {}) };
  } catch (e) {
    if (e instanceof Falha) return { ok: false, erro: e.erro, mensagem: e.message };
    return { ok: false, erro: 'excecao', mensagem: e instanceof Error ? e.message : String(e) };
  }
}

// ─────────────────────────────────────────────────────────────── a Sombra libera o teto (GM-14 T36, FIEL-15)

const HASH_RE = /^[0-9a-f]{64}$/;
const RESPOSTA_RE = (entrega, h) => new RegExp(`^\\.harness/entregas/${entrega}/sombra/${h}\\.([0-9a-f]{12})\\.resposta\\.md$`);

/**
 * A PERGUNTA FECHADA de liberação (furo 3): texto fixo por task; `sombra.mjs perguntar --task <t> --libera-teto` a usa, e só ela vale para `liberar`.
 * GM-14 T39 (emenda 16, FIEL-15 e): o CRITÉRIO está no texto fixo, então mudá-lo muda o hash (FIEL-15 a) e decisão velha não libera.
 */
export function perguntaDaLiberacao(task) {
  return `A task ${task} chegou ao teto de rodadas de review. A spec e os achados sustentam liberar mais um ciclo de implementação e review (sem limite numérico: o CLI mede o progresso dos 2 últimos ciclos, traz o valor no brief e freia por abordagens esgotadas e por orçamento)? `
    + 'Critério: libera: true quando cada BLOCKER/MAJOR em aberto na última rodada tem correção dentro da spec vigente (com emendas) e dos arquivos da task, '
    + 'ou por desvio/task de ajuste já registrados; libera: false quando algum pede mudança de spec ou de desenho (aí emenda ou dono), quando a abordagem da task '
    + 'está errada (diga qual), quando o arquivo da última rodada falta, está ilegível ou foi cortado, ou quando a última rodada não traz nenhum BLOCKER/MAJOR '
    + 'legível (contradiz o REPROVADO que levou ao teto).';
}

/** REQ onde a FIEL-15 mora: as emendas aprovadas dele entram SEMPRE no brief e na versão da pergunta de liberação (T39, emenda 16 e MINOR 665842d7). */
export const REQ_DA_LIBERACAO = 'REQ-DIA-2';

/** REQs que versionam e alimentam a pergunta de liberação da task: os da task mais `REQ_DA_LIBERACAO`, sem repetir. */
export const reqsDaLiberacao = (t) => [...new Set([...(t?.reqs ?? []), REQ_DA_LIBERACAO])];

/** Teto de leitura por arquivo de achados no brief da liberação (emenda 16 e.2); o resto é cortado e marcado. */
export const ACHADO_MAX_BYTES = 40 * 1024;

/**
 * Achados do CICLO CORRENTE da task (emenda 16 e.2): as rodadas com `review.veredito` da task depois da última `task.reaberta` dela (qualquer
 * origem), ou desde o começo se não houve, na ordem do diário; uma entrada por rodada (a última vence). Cada arquivo
 * `<worktree da task>/.tmp-gabarito/review-r<n>.md` (a worktree vem de `acharWorktree`: `<entrega>/<task>` ou a antiga `<task>`; sem `entrega`, ou sem worktree achada e sem a pasta antiga ser de OUTRA entrega, a antiga comum; a de outra entrega não é lida: as rodadas saem `ilegivel` com a causa)
 * vem com estado `integro | cortado | ausente | ilegivel`, sha256 do arquivo
 * inteiro e no máximo `ACHADO_MAX_BYTES` de conteúdo (corte em fronteira de UTF-8). Só lê; symlink (do arquivo ou de `.tmp-gabarito`) é ilegível; o git que falha ao achar a worktree deixa cada rodada `ilegivel` com a causa.
 */
export function achadosDoCiclo(raiz, eventos, task, entrega = undefined) {
  const ord = ordenar(eventos);
  const daTask = (ord.ok ? ord.eventos : eventos).filter((e) => TIPOS_DE_TASK.includes(e.tipo) && e.dados?.task === task);
  let ini = 0;
  daTask.forEach((e, i) => { if (e.tipo === 'task.reaberta') ini = i + 1; });
  const porRodada = new Map();
  for (const e of daTask.slice(ini)) {
    if (e.tipo !== 'review.veredito' || !Number.isInteger(e.dados?.rodada)) continue;
    porRodada.delete(e.dados.rodada);
    porRodada.set(e.dados.rodada, e.dados);
  }
  const { wt, falha } = pastaDaWorktreeParaLer(raiz, entrega, task);
  const relTmp = relative(raiz, join(wt, TMP)).split(sep).join('/');
  const tmp = join(wt, TMP);
  let tmpRuim = falha === null ? null : `não achei a worktree de ${task} (${falha})`;
  try {
    const st = lstatSync(tmp);
    if (tmpRuim === null && (st.isSymbolicLink() || !st.isDirectory())) tmpRuim = `${TMP} não é um diretório comum (symlink ou arquivo)`;
  } catch (e) {
    if (tmpRuim === null && e.code !== 'ENOENT') tmpRuim = `${TMP} ilegível (${e.code ?? e.message})`;
  }
  return [...porRodada.values()].map((d) => {
    const base = { rodada: d.rodada, veredito: d.veredito, blocker: d.blocker, major: d.major, arquivo: `${relTmp}/review-r${d.rodada}.md` };
    if (tmpRuim !== null) return { ...base, estado: 'ilegivel', motivo: tmpRuim };
    const arq = join(tmp, `review-r${d.rodada}.md`);
    let buf;
    try {
      if (!lstatSync(arq).isFile()) return { ...base, estado: 'ilegivel', motivo: 'não é arquivo regular (symlink ou diretório)' };
      buf = readFileSync(arq);
    } catch (e) {
      if (e.code === 'ENOENT') return { ...base, estado: 'ausente' };
      return { ...base, estado: 'ilegivel', motivo: e.code ?? e.message };
    }
    const sha256 = createHash('sha256').update(buf).digest('hex');
    if (buf.length <= ACHADO_MAX_BYTES) {
      const conteudo = buf.toString('utf8');
      if (conteudo.trim() === '') return { ...base, estado: 'ilegivel', motivo: 'arquivo vazio', sha256, bytes: buf.length };
      return { ...base, estado: 'integro', sha256, bytes: buf.length, conteudo };
    }
    let fim = ACHADO_MAX_BYTES;
    while (fim > 0 && (buf[fim] & 0xc0) === 0x80) fim--; // não parte um caractere UTF-8 ao meio
    return { ...base, estado: 'cortado', sha256, bytes: buf.length, conteudo: buf.subarray(0, fim).toString('utf8'), lidos: fim };
  });
}

/**
 * Identidade do insumo da liberação (T39 r1, MAJOR 1): rodada, veredito e contagens de cada rodada do ciclo corrente, na ordem, com o estado e o
 * sha256 do `review-r<n>.md`. Veredito novo ou achado reescrito ⇒ outra identidade ⇒ outro hash ⇒ outro brief: a Sombra nunca decide sobre insumo velho.
 */
export function insumoDaLiberacao(achados) {
  const linhas = achados.map((a) => [a.rodada, a.veredito, a.blocker, a.major, a.estado, a.sha256 ?? null]);
  return createHash('sha256').update(JSON.stringify(linhas)).digest('hex');
}

/**
 * Hash da pergunta de liberação da task com a versão da âncora de hoje (a mesma regra de `sombra.mjs perguntar`: `proposta_seq` da ÚLTIMA emenda
 * aprovada dentre os REQs da task e `REQ-DIA-2`, T39) e a identidade do insumo de hoje (`insumoDaLiberacao` dos achados do ciclo corrente,
 * lidos de `raiz`, T39 r1). Emenda aprovada, veredito novo ou achado reescrito depois da pergunta muda o hash: a decisão velha não libera.
 * `achados` já lidos (o brief de `perguntar`) evitam reler. `null` = task fora do plano ou diário que não projeta. Exportada para `sombra.mjs`
 * (perguntar e registrar) e para o teste.
 */
export function hashDaLiberacao(plano, eventos, task, raiz, achados) {
  const t = plano?.tasks?.find((x) => x.id === task);
  if (t === undefined) return null;
  const est = projetarEmendas(eventos);
  if (est.invalido !== undefined) return null;
  const reqs = reqsDaLiberacao(t); // T39 (MINOR 665842d7): emenda aprovada de REQ-DIA-2 também versiona a pergunta
  const aprovadas = est.aprovadas.filter((p) => daAncora(p, task, reqs));
  const versao = aprovadas.length === 0 ? 0 : aprovadas[aprovadas.length - 1].seq;
  try {
    const insumo = insumoDaLiberacao(achados ?? achadosDoCiclo(raiz, eventos, task, plano?.entrega));
    // GM-15 T36 r1 (MAJOR-1): o nº do ciclo (ingressos em `no_teto`) entra no hash: cada teto gera pergunta NOVA mesmo com o review idêntico ao do ciclo anterior
    return hashPergunta(`${textoAncora({ task })} insumo:${insumo} ciclo:${tetosDaTask(eventos, task).n}`, versao, perguntaDaLiberacao(task));
  } catch { return null; }
}

/**
 * Tetos da task no diário (na ordem de `ordenar`): `n` = nº de ingressos em `no_teto` (o nº do ciclo, entra no hash da liberação) e `posTeto` = posição, na ordem,
 * do evento do ÚLTIMO ingresso (-1 sem teto). A mesma regra serve ao hash (`hashDaLiberacao`) e ao "depois do teto" de `conferirLiberacao`.
 */
export function tetosDaTask(eventos, task) {
  const ord = ordenar(eventos);
  if (!ord.ok) return { n: 0, posTeto: -1 };
  const daTask = ord.eventos.filter((e) => TIPOS_DE_TASK.includes(e.tipo) && e.dados?.task === task);
  let n = 0;
  let posTeto = -1;
  let estavaNoTeto = false;
  for (let i = 0; i < daTask.length; i++) {
    const p = estadoDe(daTask.slice(0, i + 1));
    const noTeto = !('invalido' in p) && p.estado === 'no_teto';
    if (noTeto && !estavaNoTeto) { n++; posTeto = ord.eventos.indexOf(daTask[i]); }
    estavaNoTeto = noTeto;
  }
  return { n, posTeto };
}

/** Estado da task pelo diário inteiro, na ordem de `ordenar` (a régua de `conferirLiberacao`); `{invalido}` se a ordem ou a tabela quebram. */
export function estadoNoDiario(eventos, task) {
  const ord = ordenar(eventos);
  if (!ord.ok) return { invalido: 'diário fora de ordem' };
  return estadoDe(ord.eventos.filter((e) => TIPOS_DE_TASK.includes(e.tipo) && e.dados?.task === task));
}

/** Texto de um review regular (symlink, diretório e erro ⇒ `null`), no máximo `ACHADO_MAX_BYTES` (corte em byte: um BLOCKER/MAJOR depois do teto não é lido). */
function textoDoReview(arq) {
  try {
    if (!lstatSync(arq).isFile()) return null;
    return readFileSync(arq).subarray(0, ACHADO_MAX_BYTES).toString('utf8');
  } catch { return null; }
}

/** Texto do review de MAIOR rodada (`review-r<n>.md`) do diretório `dir`; diretório ausente ou sem review ⇒ `null`. */
function ultimoReviewDe(dir) {
  let nomes;
  try { nomes = readdirSync(dir); } catch { return null; }
  const rodadas = nomes.map((n) => /^review-r(\d+)\.md$/.exec(n)).filter(Boolean).map((m) => Number(m[1]));
  return rodadas.length === 0 ? null : textoDoReview(join(dir, `review-r${Math.max(...rodadas)}.md`));
}

/**
 * O PROGRESSO MEDIDO da task (GM-15 T36, emenda 24 m.1), a função ÚNICA de `liberar --origem sombra`, da pergunta de liberação e do `proxima`. Fonte dos reviews
 * (arquivados por `arquivarAchados`, que `liberar` chama): o ÚLTIMO ciclo é o `review-r<n>.md` de maior rodada em `<worktree da task>/.tmp-gabarito/` (de `acharWorktree`; sem `entrega`, a antiga; a pasta antiga de OUTRA entrega não é lida: `progresso: null` com a causa; a task
 * está no teto, ainda não arquivado); o ANTERIOR é o de maior rodada no `ciclo-<n>/` de maior n do mesmo diretório. 1º teto da task (nenhuma liberação do dono ou
 * da Sombra antes no diário): `dispensado`. Depois: `progressoMedido` (`loop.ts`); review ausente, ilegível ou diretório que não é comum ⇒ `progresso: null`.
 * Devolve `{ dispensado, progresso, motivo }`; só `dispensado` ou `progresso === true` dispensam a `abordagem_nova`.
 */
export function progressoDaTask(raiz, eventos, task, entrega = undefined) {
  const ord = ordenar(eventos);
  const daTask = (ord.ok ? ord.eventos : []).filter((e) => TIPOS_DE_TASK.includes(e.tipo) && e.dados?.task === task);
  if (!daTask.some((e) => e.tipo === 'task.reaberta' && (e.dados?.origem === 'dono' || e.dados?.origem === 'sombra'))) {
    return { dispensado: true, progresso: null, motivo: '1º teto da task: progresso dispensado' };
  }
  const { wt, falha } = pastaDaWorktreeParaLer(raiz, entrega, task);
  if (falha !== null) return { dispensado: false, ...progressoMedido(null, null), motivo: `não achei a worktree de ${task} (${falha}): sem review para medir` };
  const tmp = join(wt, TMP);
  const comum = (d) => { try { const st = lstatSync(d); return st.isDirectory() && !st.isSymbolicLink(); } catch { return false; } };
  if (!comum(tmp)) return { dispensado: false, ...progressoMedido(null, null), motivo: `${TMP} da task ausente ou não é um diretório comum: sem review para medir` };
  let ciclos = [];
  try { ciclos = readdirSync(tmp).map((n) => /^ciclo-(\d+)$/.exec(n)).filter(Boolean).map((m) => Number(m[1])); } catch { /* sem ciclos: review anterior ausente */ }
  const ant = ciclos.length === 0 ? null : join(tmp, `ciclo-${Math.max(...ciclos)}`);
  return { dispensado: false, ...progressoMedido(ultimoReviewDe(tmp), ant !== null && comum(ant) ? ultimoReviewDe(ant) : null, raiz) };
}

const ehArquivoRegular = (p) => { try { return lstatSync(p).isFile(); } catch { return false; } };

/**
 * Tudo que o diário decide sobre a liberação da Sombra, na ordem dos motivos de FIEL-15 (b). Puro sobre `eventos` (mais a leitura do brief e da
 * resposta no disco): roda antes de `gravar` e de novo DENTRO dele, sobre o diário que ele leu. Lança `Falha`; nada grava.
 */
function conferirLiberacao(c, plano, task, hash, eventos, abordagem) {
  const ord = ordenar(eventos);
  if (!ord.ok) throw new Falha('diario_invalido', 'o diário da entrega não está em ordem; nada foi gravado');
  const daTask = ord.eventos.filter((e) => TIPOS_DE_TASK.includes(e.tipo) && e.dados?.task === task);
  const r = estadoDe(daTask);
  if ('invalido' in r) throw new Falha('diario_invalido', `diário da task ${task} fora da tabela de transições: ${r.invalido}; nada foi gravado`);
  if (r.estado !== 'no_teto') throw new Falha('fora_do_teto', `a task ${task} está em ${r.estado}: a Sombra só libera task no teto de rodadas; nada foi gravado`);
  // GM-15 T36 (emendas 22 l.3 e 24 m.2): sem limite numérico de liberações; só os freios (a regra única `freioDaLiberacao`) mandam a task ao dono, antes de qualquer decisão
  const { freio } = freioDaLiberacao(plano, eventos, task);
  if (freio !== null) {
    throw new Falha(freio.motivo, `${freio.resumo}: a Sombra não libera mais a task ${task}, a próxima é do dono (/gabarito-mestre:liberar ${task}); nada foi gravado`);
  }
  const invalido = (porque) => new Falha('hash_invalido', `o hash ${String(hash).slice(0, 12)}… não autoriza a liberação de ${task}: ${porque}; nada foi gravado`);
  if (typeof hash !== 'string' || !HASH_RE.test(hash)) throw invalido('fora da forma sha256 em hex minúsculo (64)');
  // furo 1 e 3: só a pergunta fechada de liberação desta task, na versão de hoje da âncora
  if (hash !== hashDaLiberacao(plano, eventos, task, c.raiz)) throw invalido(`não é o hash da pergunta de liberação da task com os achados de hoje (sombra.mjs perguntar --task ${task} --libera-teto de novo)`);
  const consulta = ord.eventos.some((e) => e.tipo === 'sombra.consulta' && formaInvalida(e.tipo, e.dados) === null && e.dados.pergunta_hash === hash && e.dados.task === task);
  if (!consulta) throw invalido('sem a sombra.consulta da pergunta de liberação no diário');
  // furo 5: vale a decisão VIGENTE (a substituída não conta), na posição da ordem do diário
  const v = vigentes(eventos).get(hash);
  if (v === undefined) throw invalido('sem decisão da Sombra para a pergunta de liberação');
  const d = ord.eventos[v.pos]?.dados ?? {};
  if (d.task !== task) throw invalido('a decisão não é desta task');
  if (d.fora_da_regra === true) throw invalido('a decisão está fora da regra (fora_da_regra)');
  // furo 4: "depois do veredito que levou ao teto" pela ORDEM do diário (`ordenar`), nunca pelo ts cru
  // GM-15 T36 (D-G17): sem limite de liberações, o teto que vale é o ATUAL (o último ingresso em `no_teto`): decisão de ciclo anterior, com o mesmo hash, não libera
  const { posTeto } = tetosDaTask(eventos, task);
  if (v.pos <= posTeto) throw invalido('a decisão vem antes do teto na ordem do diário (só vale a dada depois do veredito que levou ao teto)');
  // furo 2 (o que dá para fechar): o brief que `perguntar` gerou e a resposta que `registrar` gravou estão no disco, com o sha do texto
  if (!ehArquivoRegular(join(c.dirEntrega, 'sombra', `${hash}.md`))) throw invalido('o brief da pergunta não está no disco');
  const m = typeof d.arquivo === 'string' ? RESPOSTA_RE(c.entrega, hash).exec(d.arquivo) : null;
  const arq = m === null ? null : join(c.dirEntrega, 'sombra', basename(d.arquivo));
  let texto = null;
  if (arq !== null && ehArquivoRegular(arq)) { try { texto = readFileSync(arq, 'utf8'); } catch { texto = null; } }
  if (texto === null || sha(texto).slice(0, 12) !== m[1]) throw invalido('o arquivo de resposta da decisão está ausente, fora do lugar ou adulterado');
  // T39 (emenda 16): decisão íntegra que não traz `libera: true` é a Sombra dizendo não, motivo próprio (por último: só a decisão válida chega aqui)
  if (d.libera !== true) {
    throw new Falha('sombra_nao_liberou', `a decisão vigente da Sombra para ${task} não libera (libera ${d.libera === false ? 'false' : 'ausente'}): mais um ciclo é decisão do dono (/gabarito-mestre:liberar ${task}) ou de uma emenda; nada foi gravado`);
  }
  // GM-15 T36 (emenda 22 l.2, emenda 24 m.1): o progresso é MEDIDO aqui (`progressoDaTask`), nunca declarado; sem progresso medido (inclusive review ausente ou
  // ilegível) a Sombra só libera com `abordagem_nova`. O 1º teto da task dispensa.
  const pr = progressoDaTask(c.raiz, eventos, task, c.entrega);
  if (!pr.dispensado && pr.progresso !== true && abordagem === undefined) {
    throw new Falha('sem_progresso_sem_abordagem', `sem progresso medido na task ${task} (${pr.motivo}): a Sombra só libera com --abordagem-nova (replanejar, dividir a task ou emenda proposta); nada foi gravado`);
  }
  return { ord };
}

/**
 * `loop.mjs liberar <task> --origem sombra --hash <h> [--abordagem-nova <texto>]`: a ÚNICA gravação de `task.reaberta {origem:"sombra", hash}` (FIEL-15). Repete o caminho de
 * `liberarTeto` (furo 10): `no_teto`, projeção na ordem real (`relogio_do_diario`), achados arquivados por último e releitura. O caminho do dono não muda.
 */
function liberarComoSombra(c, plano, task, hash, abordagem) {
  // a recusa em publicada já vale em `executar` (`liberar` ∈ COMANDOS_VEDADOS_EM_PUBLICADA), antes de chegar aqui
  tarefa(plano, task);
  const o = lerConfigOrigin(c.raiz);
  const liga = o.fonte === 'origin' && o.cfg.sombra !== null && typeof o.cfg.sombra === 'object' && o.cfg.sombra.libera_teto === true;
  if (!liga) {
    throw new Falha('libera_teto_desligado', o.invalida
      ? `config de origin/HEAD inválida (${o.motivo}): sem sombra.libera_teto verdadeiro lá, a Sombra não libera o teto; nada foi gravado`
      : 'sombra.libera_teto não é true em origin/HEAD (o config local não conta): a Sombra não libera o teto; nada foi gravado');
  }
  const eventos = lerDiarioEstrito(c.dirEntrega);
  if (diarioInvalido(plano, eventos)) throw new Falha('diario_invalido', 'o diário da entrega não passa na tabela de transições; nada foi gravado');
  conferirLiberacao(c, plano, task, hash, eventos, abordagem);
  // Projeta o candidato NA ORDEM REAL (relógio de outra sessão pode pô-lo antes do teto). Fora do teto `reaberta.sombra` é par ausente, então a tabela
  // de `gravar` recusaria antes do gancho: a projeção roda aqui primeiro (com o candidato que `gravar` montaria) e de novo dentro dele.
  const projetarNaOrdem = (candidato, lidos) => {
    const ord = ordenar([...lidos, candidato]);
    if (!ord.ok) throw new Falha('diario_invalido', `a liberação de ${task} deixaria o diário fora de ordem; nada foi gravado`);
    const r = estadoDe(ord.eventos.filter((e) => TIPOS_DE_TASK.includes(e.tipo) && e.dados?.task === task));
    if ('invalido' in r || r.estado !== 'pendente') {
      throw new Falha('relogio_do_diario', `a liberação de ${task} não tiraria a task do teto: na ordem do diário o evento cairia antes do teto (um evento do diário tem relógio à frente do agora; estado projetado ${'invalido' in r ? r.invalido : r.estado}). Nada foi gravado`);
    }
  };
  const minhas = eventos.filter((e) => e.sessao === c.sessao).map((e) => e.seq);
  const dados = { task, origem: 'sombra', hash, ...(abordagem !== undefined ? { abordagem_nova: abordagem } : {}) };
  projetarNaOrdem({ seq: (minhas.length ? Math.max(...minhas) : 0) + 1, ts: new Date().toISOString(), sessao: c.sessao, tipo: 'task.reaberta', dados }, eventos);
  const antes = estadoDaTask(c, task);
  const projetar = (candidato, lidos) => {
    conferirLiberacao(c, plano, task, hash, lidos, abordagem); // o diário que `gravar` leu (outra sessão pode ter gravado no meio)
    projetarNaOrdem(candidato, lidos);
    arquivarAchados(c, task); // última coisa antes do append: toda recusa acima deixa os achados onde estão
  };
  gravar(c, plano, 'task.reaberta', dados, projetar);
  const depois = estadoDaTask(c, task);
  if (depois.sombras !== antes.sombras + 1 || depois.estado !== 'pendente') {
    throw new Falha('liberacao_sem_efeito', `o evento de ${task} foi gravado mas o diário relido não mostra a task fora do teto (estado ${depois.estado}, liberações da Sombra ${antes.sombras} → ${depois.sombras}); confira o diário`);
  }
  // GM-36 T4 (REQ-TET-3): o total do diário de ANTES da liberação (`eventos`); sem ciclo anterior a resposta é a de hoje
  return { task, entrega: c.entrega, estado: depois.estado, origem: 'sombra', hash, ...(abordagem !== undefined ? { abordagem_nova: abordagem } : {}), ...totalDaTask(eventos, task) };
}

/**
 * REQ-PNL-8: a ÚNICA gravação de `spec.aprovada {spec, sha256}`. Fora de `ESPEC` de propósito: nenhum argumento do CLI chega aqui, só o
 * hook `UserPromptExpansion` (`aprovar-spec.mjs`), disparado pelo comando que o dono digita. O sha é o de `shaDaSpec` (bytes, checkout da sessão: T38;
 * o diário segue na raiz principal).
 * A spec é `plano.spec`; sem `plano.json` (GM-14 T15, a aprovação vem antes do plano) é a ÚNICA de `lerSpecs` com `PBI` da entrega: 0 ⇒
 * `spec_ausente`, 2+ ⇒ `spec_ambigua`, specs ilegíveis ⇒ `specs_ilegiveis`; nada gravado em nenhum. Plano presente e inválido segue `plano_invalido`.
 * "Já aprovada" = o sha atual é o último aceito (`shaAceito`, a regra única de `emenda.ts`, T54: última aprovação ou fim da cadeia de emendas aplicadas;
 * voltar a um sha antigo NÃO é aceito e se aprova de novo, o que reinicia a cadeia; a contagem de `spec.aprovada` com o sha só confere a releitura): não entra em
 * transição nem depende de relógio. Nunca lança: `{ok:true, spec, sha256, entrega}` só com o evento gravado E relido (a contagem com esse sha
 * subiu, não "+1 exato": sem lock, duas sessões juntas gravam dois eventos iguais, limite do `gravar`); senão `{ok:false, erro, mensagem}`.
 * `opcoes.antes` e `opcoes.depois` são injeção de teste: `antes` roda logo antes de reler o sha e gravar, `depois` entre o append e a releitura.
 * Issue #41: `opcoes.entrega` (só do hook, do argumento que o dono digita) troca a entrega da branch pela dada (forma `ENTREGA_RE`, senão `id_invalido`):
 * o plano e o diário da raiz principal, e a spec que o PLANO aponta lida do checkout da branch da entrega (`checkoutDaEntrega`, nunca worktree
 * de task); nunca um caminho de spec vindo de fora. O ok traz também `checkout` (de onde os bytes vieram); toda recusa traz o que já se
 * resolveu (`entrega`, `spec`, `checkout`, `sha256`), além de `erro` e `mensagem`.
 * GM-37 T8: `aviso` só quando o git não disse em que checkout está a entrega e o plano foi lido da raiz (a causa). `opcoes.orcamentoMs`: o teto da procura (`carregarPlano`), só do processo do hook.
 */
export function aprovarSpec(cwd, sessao, opcoes = {}) {
  // issue #41: o que já se resolveu vai junto na recusa (entrega, spec, sha), para o dono saber QUAL spec de QUAL entrega foi julgada.
  const resolvido = {};
  try {
    if (typeof sessao !== 'string' || !SESSAO_RE.test(sessao)) throw new Falha('argumento_invalido', `sessão fora da forma ${SESSAO_RE}`);
    const { entrega } = opcoes;
    if (entrega !== undefined && (typeof entrega !== 'string' || !ENTREGA_RE.test(entrega))) throw new Falha('id_invalido', `entrega ${JSON.stringify(entrega)} fora da forma ${ENTREGA_RE}; nada foi gravado`);
    let c;
    try {
      c = contexto(cwd, entrega === undefined ? { sessao } : { entrega, sessao });
    } catch (e) {
      // REQ-APV-1: sem argumento e sem entrega na branch, a recusa lista as entregas ainda sem spec aprovada e o comando de cada uma.
      if (entrega !== undefined || !(e instanceof Falha) || e.erro !== 'entrega_nao_inferida') throw e;
      // GM-36 T6 (REQ-DNO-4): a lista é só das em curso; as terminadas entram na conta, nunca na lista. `/aprovar <ID>` vale para qualquer uma.
      const { raiz } = e;
      const { emCurso, terminadas } = entregasSemAprovacao(raiz, opcoes.orcamentoMs);
      if (semGit.has(raiz)) resolvido.aviso = semGit.get(raiz);
      if (emCurso.length === 0 && terminadas === 0) throw e;
      const conta = `${terminadas} já terminada${terminadas === 1 ? '' : 's'}`;
      if (emCurso.length === 0) throw new Falha(e.erro, `${e.message}; nenhuma em curso; ${conta}`);
      throw new Falha(e.erro, `${e.message}; entregas sem spec aprovada: ${emCurso.map((id) => `${id} (/${'gabarito-mestre:aprovar'} ${id})`).join(', ')}${terminadas > 0 ? `, e mais ${conta}` : ''}`);
    }
    resolvido.entrega = c.entrega;
    // Sem a entrega no argumento, o checkout da sessão (T38). Com ela, o checkout da branch da entrega (`checkoutDaEntrega`; nunca worktree de task).
    const checkout = entrega === undefined ? checkoutDaSessao(cwd) : checkoutDaEntrega(c.raiz, c.entrega);
    resolvido.checkout = checkout;
    const tentado = (onde) => (entrega === undefined ? '' : ` (tentado: ${onde})`);
    // T15 (REQ-TRI-1): sem plano.json a aprovação vem antes do plano; a spec é a ÚNICA da entrega em lerSpecs.
    let plano = null;
    let alvo;
    try {
      plano = carregarPlano(c, { orcamentoMs: opcoes.orcamentoMs });
      alvo = plano;
    } catch (e) {
      if (!(e instanceof Falha) || e.erro !== 'plano_ausente') throw e;
      const daEntrega = lerSpecs(checkout, idPadraoDe(c.raiz)).filter((s) => s.pbi === c.entrega);
      if (daEntrega.length === 0) throw new Falha('spec_ausente', `sem plano.json e sem spec com \`PBI: ${c.entrega}\` em docs/superpowers/specs${tentado(join(checkout, 'docs', 'superpowers', 'specs'))}; nada foi gravado`);
      if (daEntrega.length > 1) throw new Falha('spec_ambigua', `sem plano.json e com ${daEntrega.length} specs com \`PBI: ${c.entrega}\` (${daEntrega.map((s) => s.caminho).join(', ')}); deixe uma só. Nada foi gravado`);
      alvo = { spec: daEntrega[0].caminho };
    } finally {
      if (semGit.has(c.raiz)) resolvido.aviso = semGit.get(c.raiz);
    }
    if (typeof alvo?.spec === 'string' && alvo.spec !== '') resolvido.spec = alvo.spec;
    const atual = shaDaSpec(checkout, alvo);
    if (!atual.ok) throw new Falha(atual.erro, `${atual.mensagem}${typeof alvo?.spec === 'string' ? tentado(resolve(checkout, alvo.spec)) : ''}; nada foi gravado`);
    resolvido.sha256 = atual.sha256;
    const contar = (eventos) => eventos.filter((e) => e.tipo === 'spec.aprovada' && formaInvalida('spec.aprovada', e.dados) === null && e.dados.sha256 === atual.sha256).length;
    let antesN = 0;
    const conferir = (_candidato, eventos) => {
      antesN = contar(eventos);
      if (shaAceito(eventos, atual.sha256)) throw new Falha('ja_aprovada', `${entrega === undefined ? `a spec com o sha256 ${atual.sha256.slice(0, 12)}…` : `a spec ${atual.spec} da entrega ${c.entrega} (sha256 ${atual.sha256.slice(0, 12)}…)`} já foi aprovada; só uma spec que mudou se aprova de novo. Nada foi gravado`);
      opcoes.antes?.();
      const de_novo = shaDaSpec(checkout, alvo);
      if (!de_novo.ok || de_novo.sha256 !== atual.sha256) throw new Falha('spec_mudou', 'a spec mudou entre o cálculo do sha256 e a gravação; aprove de novo. Nada foi gravado');
    };
    gravar(c, plano, 'spec.aprovada', { spec: atual.spec, sha256: atual.sha256 }, conferir);
    opcoes.depois?.();
    // O que só o disco revela: reler e conferir que a aprovação com este sha subiu.
    if (contar(lerDiarioEstrito(c.dirEntrega)) <= antesN) {
      throw new Falha('aprovacao_sem_efeito', `o evento foi gravado mas o diário relido não mostra a aprovação do sha256 ${atual.sha256.slice(0, 12)}…; confira o diário`);
    }
    return { ok: true, ...resolvido, spec: atual.spec };
  } catch (e) {
    if (e instanceof Falha) return { ok: false, erro: e.erro, mensagem: e.message, ...resolvido };
    return { ok: false, erro: 'excecao', mensagem: e instanceof Error ? e.message : String(e), ...resolvido };
  }
}

/**
 * REQ-APR-1: a `plano_ausente` do `proxima` com a aprovação lida do diário. `aprovacao: {spec, sha256, em}` só quando o ÚLTIMO `spec.aprovada`
 * válido tem o sha256 dos bytes de hoje da spec que ele aponta (a do checkout da sessão); senão `null`, e a mensagem diz `spec não aprovada` ou
 * `spec mudou depois da aprovação`. Diário ilegível: a falha original, sem inventar aprovação. Nunca grava.
 */
function aprovacaoSemPlano(c, falha, entregaArg) {
  let eventos;
  try { eventos = lerDiarioEstrito(c.dirEntrega); } catch { return falha; }
  const ultima = eventos.filter((e) => e.tipo === 'spec.aprovada' && formaInvalida('spec.aprovada', e.dados) === null).at(-1);
  if (ultima === undefined) return new Falha(falha.erro, `${falha.message}; spec não aprovada`, { ...falha.extra, aprovacao: null }, falha.rc);
  // Mesmo checkout que o `/aprovar` leu (APV-1): com `--entrega`, o da branch da entrega (`checkoutDaEntrega`); sem, o da sessão.
  let checkout;
  try { checkout = entregaArg === undefined ? checkoutDaSessao(c.cwd) : checkoutDaEntrega(c.raiz, c.entrega); } catch (e) {
    if (e instanceof Falha) return new Falha(falha.erro, `${falha.message}; ${e.message}`, { ...falha.extra, aprovacao: null }, falha.rc);
    throw e;
  }
  const hoje = shaDaSpec(checkout, { spec: ultima.dados.spec });
  if (!hoje.ok) {
    return new Falha(falha.erro, `${falha.message}; spec ${ultima.dados.spec} ausente ou ilegível em ${checkout} (${hoje.mensagem}): não dá para dizer se mudou`, { ...falha.extra, aprovacao: null }, falha.rc);
  }
  if (hoje.sha256 !== ultima.dados.sha256) {
    return new Falha(falha.erro, `${falha.message}; spec mudou depois da aprovação`, { ...falha.extra, aprovacao: null }, falha.rc);
  }
  const aprovacao = { spec: ultima.dados.spec, sha256: ultima.dados.sha256, em: ultima.ts };
  return new Falha(falha.erro, `${falha.message}; spec ${aprovacao.spec} aprovada em ${aprovacao.em} (sha256 ${aprovacao.sha256.slice(0, 12)}…); próximo passo: o plano`,
    { ...falha.extra, aprovacao, proximo: 'escrever o plano.json da entrega e rodar proxima de novo' }, falha.rc);
}

/**
 * REQ-APV-1: as entregas de `.harness/entregas/` (forma `ENTREGA_RE`) sem aprovação VIGENTE: o último `spec.aprovada` válido não tem o sha256 dos
 * bytes de hoje da spec (lida do checkout da entrega, como o `/aprovar`), ou não há `spec.aprovada`. Fora da lista e fora da conta: entrega encerrada
 * (publicada) e diário ilegível (não dá para dizer o que falta).
 * GM-36 T6 (REQ-DNO-4): das que sobram, `{emCurso, terminadas}`: `emCurso` são os ids (a lista da recusa) e `terminadas` só a contagem (`entregaTerminada`).
 */
function entregasSemAprovacao(raiz, orcamentoMs) {
  const r = { emCurso: [], terminadas: 0 };
  novaDecisao(raiz, orcamentoMs); // a 1ª leitura de plano desta lista pergunta ao git; as outras lembram a falha e gastam do mesmo orçamento
  let nomes;
  try { nomes = readdirSync(join(raiz, '.harness', 'entregas')).sort(); } catch { return r; }
  for (const id of nomes) {
    if (!ENTREGA_RE.test(id)) continue;
    try {
      if (entregaPublicada(raiz, id, SESSAO_QUALQUER)) continue;
      const eventos = lerDiarioEstrito(diario.dirEntrega(raiz, id));
      const ultima = eventos.filter((e) => e.tipo === 'spec.aprovada' && formaInvalida('spec.aprovada', e.dados) === null).at(-1);
      if (ultima !== undefined) {
        const hoje = shaDaSpec(checkoutDaEntrega(raiz, id), { spec: ultima.dados.spec });
        if (hoje.ok && hoje.sha256 === ultima.dados.sha256) continue;
      }
      if (entregaTerminada(raiz, id, eventos)) r.terminadas += 1;
      else r.emCurso.push(id);
    } catch { /* diário ilegível ou checkout ambíguo: fora da lista e da conta, como antes */ }
  }
  return r;
}

/**
 * GM-36 T6 (REQ-DNO-4, review do plano r2 N1): a regra ÚNICA de "entrega terminada" da lista do `/aprovar`. Nunca lança. Terminada é uma de duas:
 * (1) o plano é válido, tem task e toda task está `integrada`, `adiada` ou `cortada` no diário (a projeção de `estadoDe`; diário fora da tabela não prova);
 * (2) a pasta tem `registro.md` e o diário não tem evento de task (`TIPOS_DE_TASK`) nem `entrega.reaberta`, com qualquer plano: é a entrega terminada cujo
 * diário não está neste clone. Sem `registro.md`, plano ilegível, inválido ou sem task não prova término: a entrega segue na lista.
 */
function entregaTerminada(raiz, id, eventos) {
  const dir = diario.dirEntrega(raiz, id);
  let plano = null;
  try { plano = carregarPlano({ raiz, entrega: id, dirEntrega: dir }, { lembrar: true }); } catch { /* ausente, ilegível ou inválido: não prova término */ }
  const ord = ordenar(eventos);
  // diário fora da tabela: `estadoDe` devolve `{invalido}`, sem `estado`, e a task não conta como fechada
  const fechada = (t) => ['integrada', 'adiada', 'cortada'].includes(estadoDe(ord.eventos.filter((x) => TIPOS_DE_TASK.includes(x.tipo) && x.dados?.task === t.id)).estado);
  if (plano !== null && plano.tasks.length > 0 && ord.ok && plano.tasks.every(fechada)) return true;
  let registro = false;
  try { registro = statSync(join(dir, 'registro.md')).isFile(); } catch { /* sem registro.md */ }
  const semEventoDeTask = !eventos.some((e) => TIPOS_DE_TASK.includes(e.tipo) || e.tipo === 'entrega.reaberta');
  return registro && semEventoDeTask;
}

/**
 * Issue #41 (review r1): o checkout de onde `/gabarito-mestre:aprovar <ENTREGA>` lê a spec. Do `git worktree list --porcelain`, as worktrees
 * cuja branch carrega a entrega (`idDaBranch`, a mesma regra de `contexto`), MENOS as de task (`wt/…`, escritas por subagent: a prova do dono
 * nunca vem delas). Uma ⇒ ela; nenhuma ⇒ a raiz principal; duas ou mais ⇒ `Falha('entrega_ambigua')` listando-as (nada se escolhe pela ordem).
 */
function checkoutDaEntrega(raiz, entrega) {
  const idPadrao = idPadraoMedido(raiz);
  const achadas = [];
  let atual = null;
  for (const l of `${git(raiz, 'worktree', 'list', '--porcelain')}\n`.split('\n')) {
    if (l.startsWith('worktree ')) atual = { caminho: l.slice(9), branch: null };
    else if (l.startsWith('branch refs/heads/') && atual !== null) atual.branch = l.slice(18);
    else if (l === '' && atual !== null) {
      if (atual.branch !== null && !atual.branch.startsWith('wt/') && idDaBranch(atual.branch, idPadrao) === entrega) achadas.push(atual);
      atual = null;
    }
  }
  const real = (p) => { try { return realpathSync(p); } catch { return p; } };
  const caminhos = [...new Set(achadas.map((w) => real(w.caminho)))];
  if (caminhos.length > 1) {
    throw new Falha('entrega_ambigua', `a entrega ${entrega} está em ${caminhos.length} worktrees (${achadas.map((w) => `${real(w.caminho)} em ${w.branch}`).join(', ')}); deixe a branch da entrega em uma só. Nada foi gravado`);
  }
  return caminhos.length === 1 ? caminhos[0] : raiz;
}

/** `parar` é o registro de que o loop parou, inclusive por diário inválido: não confere o diário nem o plano, só grava. */
function gravarSemPlano(c, tipo, dados, antes = () => {}) {
  if (TIPO_VEDADO_EM_PUBLICADA(tipo)) recusarSePublicada(c);
  antes(); // última conferência antes de gravar (o `parar` relê a dona aqui, dentro do append)
  let autor = 'desconhecido';
  try { autor = git(c.raiz, 'config', 'user.email') || autor; } catch { /* nada */ }
  const r = diario.append(c.dirEntrega, c.sessao, { ts: new Date().toISOString(), autor, sessao: c.sessao, agente: 'orquestrador', tipo, dados });
  if (!r.ok) throw new Falha('evento_nao_gravado', `${tipo} não gravado: ${r.erro}`);
  if (r.gravado !== 'evento') throw new Falha('evento_nao_gravado', `${tipo} recusado pelo canário do diário`);
  return { evento: { tipo, ...dados } };
}

/**
 * `integrar` em processo, com o avaliador do gate injetável (`opcoes.avaliar`): só o teste usa, para dar ao gate uma resposta que o `gate-task` real
 * não dá (mortas > total). Mesma saída do CLI (`{ok, ...}`); nunca lança.
 */
export async function integrarComGate(cwd, task, opcoes = {}) {
  try {
    const forma = validarForma('integrar', [task], {});
    const c = contexto(cwd, { sessao: opcoes.sessao, entrega: opcoes.entrega });
    return { ok: true, ...(await integrar(c, carregarPlano(c), forma.task, opcoes)) };
  } catch (e) {
    if (e instanceof Falha) return { ok: false, erro: e.erro, mensagem: e.message, ...e.extra };
    return { ok: false, erro: 'excecao', mensagem: e instanceof Error ? e.message : String(e) };
  }
}

/** A pasta de onde o comando roda. Apagada (a worktree em que ele rodava já foi fechada), `process.cwd()` lança ENOENT: vira a recusa que diz isso, em vez de derrubar o processo sem resposta. */
function pastaDoComando() {
  try {
    return process.cwd();
  } catch (e) {
    if (e?.code !== 'ENOENT') throw e;
    throw new Falha('fora_de_repo', 'a pasta em que este comando roda não existe (apagada, talvez a worktree em que ele rodava já foi fechada); entre numa pasta que existe, como a raiz do repositório, e repita');
  }
}

/**
 * GM-37 T8 (REQ-PAR-1): põe em `saida.aviso` de onde o plano foi lido, em todo comando, também no que recusa por outro motivo. A causa sai 1 vez: se a mensagem da recusa já a traz, nada; se outro aviso
 * do comando já a traz (o git que falhou, a lista de checkouts), esse aviso diz também que o plano é o da raiz.
 */
function comAvisoDoPlano(saida) {
  if (avisoDoPlano === null) return;
  const causa = avisoDoPlano.split(': leio da raiz')[0];
  if (String(saida.mensagem ?? '').includes(causa)) return;
  const avisos = saida.aviso ?? [];
  const i = avisos.findIndex((a) => a.includes(causa));
  saida.aviso = i === -1 ? [...avisos, avisoDoPlano] : avisos.with(i, `${avisos[i]}; o plano foi lido da raiz`);
}

export async function main(argv, cwd = undefined) {
  let saida;
  let rc = 0;
  avisoDoPlano = null;
  try {
    saida = { ok: true, ...(await executar(argv, cwd ?? pastaDoComando())) };
  } catch (e) {
    if (e instanceof Falha) {
      saida = { ok: false, erro: e.erro, mensagem: e.message, ...e.extra };
      rc = e.rc;
    } else {
      saida = { ok: false, erro: 'excecao', mensagem: e instanceof Error ? e.message : String(e) };
      rc = 1;
    }
  }
  comAvisoDoPlano(saida);
  // GM-33 T37 (REQ-CTX-1): toda saída leva o recibo {resultado, sha, bloqueia, proxima, relatorio} junto dos campos de sempre
  process.stdout.write(`${JSON.stringify(loopRecibo.comRecibo(saida, { cli: 'loop', argv }))}\n`);
  return rc;
}

/** GM-37 T8: o prazo de cada git da pergunta do checkout, só no processo do CLI: um `worktree list` lento sob carga não vira recusa. Quem importa este módulo fica com o prazo dele. */
const PRAZO_GIT_DO_CLI_MS = 60_000;
if (ehEntrypoint(import.meta.url)) {
  definirPrazoGit(PRAZO_GIT_DO_CLI_MS);
  main(process.argv.slice(2)).then((rc) => { process.exitCode = rc; });
}
