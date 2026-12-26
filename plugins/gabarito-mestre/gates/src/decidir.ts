/**
 * Decisão por faixa (REQ-GRD-4, D1). Pura: sem I/O, sem `process.env`, sem relógio, sem ler `permission_mode`
 * (Q13: o `ask` chega ao humano em todos os modos). Nunca devolve `allow`.
 *
 * Faixas, da mais grave para a mais leve: deny > ask > mostrar > log > silencio.
 */

import { classificar } from './classificar-alvo.ts';
import { TETO_COMANDO } from './aneis.ts';
import type { Classificacao, ConfigGuarda, Contexto, Decisao, EntradaHook, TipoEvento } from './tipos.ts';

// `*` casa qualquer trecho; o resto é literal. Casa o segmento inteiro (Q6).
function casa(padrao: string, texto: string): boolean {
  const re = padrao.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
  return new RegExp(`^${re}$`).test(texto);
}

function permitido(c: Classificacao, config: ConfigGuarda | null): boolean {
  const padroes = config?.permitidos ?? [];
  return c.segmentosProd.every((seg) => padroes.some((p) => casa(p, seg)));
}

const ROTULO_ACAO: Record<string, string> = { leitura: 'leitura', escrita: 'escrita', execucao: 'execução' };
const ROTULO: Record<string, string> = { prod: 'PRODUÇÃO', homolog: 'HOMOLOG', desconhecido: 'ALVO NÃO VERIFICADO', teste: 'TESTE' };

/**
 * GM-35 T15 (REQ-GRD-5, #154): o alvo é uma lista de mutações da entrega: `mutacoes*.json` (sem caixa) em qualquer nível abaixo de `.harness/entregas/`. Só o motivo do `deny` ao subagent usa isto,
 * para dizer o caminho que existe (`loop.mjs mutacoes`); a decisão nunca depende dele. Outro arquivo de `.harness`, o mesmo nome fora de `entregas` e `mutacoes` sem `.json` não contam.
 */
const NOME_DE_LISTA_RE = /^mutacoes.*\.json$/;
export function ehListaDeMutacoes(alvo: string): boolean {
  const partes = alvo.toLowerCase().split('/').filter((p) => p !== '');
  const i = partes.findIndex((p, k) => p === '.harness' && partes[k + 1] === 'entregas');
  return i >= 0 && NOME_DE_LISTA_RE.test(partes.at(-1) ?? '');
}
const DICA_MUTACOES = '. A lista é do implementador da task e entra por `loop.mjs mutacoes <task> --de <arquivo>`, da sua worktree';

function mensagemMostrar(c: Classificacao): string {
  const verbo = c.acao === 'leitura' ? 'leu' : c.acao === 'escrita' ? 'escreveu em' : 'executou em';
  return `${verbo} ${ROTULO[c.ambiente]} · ${c.alvo} · permitido`;
}

function dadosDe(c: Classificacao): Record<string, unknown> {
  const dados: Record<string, unknown> = { ambiente: c.ambiente, acao: c.acao, alvo: c.alvo };
  if (c.anel) dados.anel = c.anel;
  return dados;
}

function decidirConteudo(entrada: EntradaHook, config: ConfigGuarda | null, contexto: Contexto): Decisao {
  const c = classificar(entrada, config, contexto);
  const subagent = entrada?.agent_id !== undefined && entrada?.agent_id !== '';
  const dados = dadosDe(c);

  // GM-27 T2 (REQ-GRD-1, emenda 10): a pergunta de `.git/config` e de `refs/remotes` diz o comando do CLI que prepara a ref de origem, em forma
  // condicional (não diz que ele substitui a operação pedida); só o texto muda, nenhum veredito.
  const alvoMsg = c.alvo === '.git/config' || c.alvo === 'refs/remotes' ? `${c.alvo} (para preparar a ref de origem, use o comando do CLI: loop.mjs refs preparar)` : c.alvo;
  const barrar = (rotulo: string): Decisao =>
    subagent
      ? {
          classificacao: c,
          faixa: 'deny',
          permissionDecision: 'deny',
          evento: { tipo: 'guarda.deny', dados },
          systemMessage: null,
          motivo: `${rotulo} em ${alvoMsg}: só o orquestrador pode pedir; subagent não opera aqui${c.anel === 'integridade' && ehListaDeMutacoes(c.alvo) ? DICA_MUTACOES : ''}`,
        }
      : {
          classificacao: c,
          faixa: 'ask',
          permissionDecision: 'ask',
          evento: { tipo: 'guarda.ask', dados },
          systemMessage: null,
          motivo: `${rotulo} em ${alvoMsg} exige confirmação humana`,
        };

  // O anel vem antes do ambiente.
  if (c.anel === 'segredo') return barrar('segredo');
  if (c.anel === 'integridade') return barrar('integridade');

  // Q26: prod com qualquer ação pede; `permitidos` (só orquestrador) precisa casar todo segmento prod.
  if (c.segmentosProd.length > 0 && !(!subagent && permitido(c, config))) return barrar(`${ROTULO_ACAO[c.acao]} em PRODUÇÃO`);

  const mostra = c.ambiente !== 'teste' && c.alvo !== '';
  if (mostra) {
    const tipo: TipoEvento = c.destrutivo && c.ambiente !== 'desconhecido' ? 'operacao.destrutiva' : 'producao.acesso';
    return { classificacao: c, faixa: 'mostrar', evento: { tipo, dados }, systemMessage: mensagemMostrar(c), motivo: null };
  }
  if (c.destrutivo) return { classificacao: c, faixa: 'log', evento: { tipo: 'operacao.destrutiva', dados }, systemMessage: null, motivo: null };
  return { classificacao: c, faixa: 'silencio', evento: null, systemMessage: null, motivo: null };
}

/**
 * Q17: comando Bash acima do teto não foi lido inteiro (`segmentar` só vê o início). Sem poder inspecionar, pede:
 * orquestrador ⇒ `ask`, subagent ⇒ `deny`. `ask`/`deny` do prefixo prevalece. O evento leva `motivo` e `chars`, nunca o comando.
 */
function decidirComTeto(entrada: EntradaHook, config: ConfigGuarda | null, contexto: Contexto): Decisao {
  const d = decidirConteudo(entrada, config, contexto);
  if (d.faixa === 'ask' || d.faixa === 'deny') return d;
  const comando = entrada?.tool_name === 'Bash' && typeof entrada?.tool_input === 'object' && entrada.tool_input !== null ? entrada.tool_input.command : undefined;
  if (typeof comando !== 'string') return d;
  const longo = comando.length > TETO_COMANDO;
  if (!longo && d.classificacao.cdPerdido !== true) return d;
  const subagent = entrada.agent_id !== undefined && entrada.agent_id !== '';
  const dados = { ...dadosDe(d.classificacao), motivo: 'teto', chars: comando.length };
  const motivo = longo
    ? 'comando acima de 64 KB: a guarda só lê o início e não consegue inspecionar o resto; reduza ou grave o script por Write'
    : 'cadeia de cd longa demais: a guarda perdeu o diretório corrente e não consegue inspecionar o resto; reduza ou grave o script por Write';
  return subagent
    ? { classificacao: d.classificacao, faixa: 'deny', permissionDecision: 'deny', evento: { tipo: 'guarda.deny', dados }, systemMessage: null, motivo }
    : { classificacao: d.classificacao, faixa: 'ask', permissionDecision: 'ask', evento: { tipo: 'guarda.ask', dados }, systemMessage: null, motivo };
}

/**
 * Nível da autonomia (GM-22 DT2, DT8): `publica` = config de origin/HEAD com `guarda.autonomia: orquestrador` E `entrega.autonomia: true`,
 * mais o interruptor da máquina; `trabalha` = a mesma guarda e o interruptor, sem `entrega.autonomia`; `nenhuma` = o resto.
 */
export type NivelAutonomia = 'nenhuma' | 'trabalha' | 'publica';

/** Texto fixo que o `ask` ao orquestrador ganha com nível ≠ `nenhuma` (DT7, REQ-PUB-3): diz o que a autonomia cala desde a 2.3.1. */
const SUFIXO_AUTONOMIA =
  ' · autonomia (2.3.1): cala só publicar (push e merge na branch de produção, deploy), e só com a resposta "publica"; produção de terceiro, delete em massa, harness e push sem hooks sempre perguntam';

/**
 * Autonomia do orquestrador (D-G52, DT2, DT6; dono, GM-22): a autonomia passa a valer só para entrega/deploy. Só o nível `publica` cala, e só
 * um `ask` de PUBLICAR (`classificacao.publicar`: forma fechada de push, merge ou deploy na branch de produção, 1 segmento, não destrutivo,
 * sem anel): vira passagem silenciosa e grava `guarda.autonomia_usada` com os mesmos `dados` (só {acao, alvo, ambiente}, nunca o comando).
 * Continuam `ask` em todo nível: segredo, integridade (inclui a escrita no interruptor, que revoga a emenda de 2026-11-12), push sem hooks,
 * produção de terceiro, delete em massa e destrutivo, comando misto, o comando acima do teto (Q17) ou com `cd` perdido, onde a guarda não
 * leu tudo, e a exceção da guarda (Q21). `trabalha` não cala nada (o rótulo dela é "espere o meu pode para publicar"). O subagent não muda
 * (`deny`, igual nos 3 níveis). Com nível ≠ `nenhuma`, todo `ask` ao orquestrador ganha o sufixo fixo (DT7); `nenhuma` devolve o motivo de hoje.
 */
export function decidir(entrada: EntradaHook, config: ConfigGuarda | null, contexto: Contexto, nivel: NivelAutonomia = 'nenhuma'): Decisao {
  const d = decidirComTeto(entrada, config, contexto);
  if (d.faixa !== 'ask') return d;
  if (nivel === 'nenhuma') return d;
  const c = d.classificacao;
  const comando = entrada?.tool_name === 'Bash' && typeof entrada?.tool_input === 'object' && entrada.tool_input !== null ? entrada.tool_input.command : undefined;
  const naoLeuTudo = typeof comando === 'string' && (comando.length > TETO_COMANDO || c.cdPerdido === true);
  if (nivel === 'publica' && c.publicar && !c.destrutivo && c.anel === null && !naoLeuTudo) {
    const dados = d.evento?.dados ?? dadosDe(c);
    return { classificacao: c, faixa: 'silencio', evento: { tipo: 'guarda.autonomia_usada', dados }, systemMessage: null, motivo: null };
  }
  return { ...d, motivo: `${d.motivo ?? ''}${SUFIXO_AUTONOMIA}` };
}
