/**
 * Contrato da fila do orquestrador (GM-31 T1, REQ-FIL-1). Só tipos: a lógica (`filaDe`, `comFila`, `seguradas`) é da T3.
 * Sem `import` de `node:`: o mod carrega `dist/loop.js` (e este módulo por ele), então nada aqui toca disco nem processo.
 */

/** Tipo do item: dúvida (técnica ou do dono), emenda proposta, teto de rodadas, operação que falhou ou mensagem do dono ainda sem aprendizado. */
export type TipoDeItem = 'duvida' | 'emenda' | 'teto' | 'operacao' | 'mensagem';
/** Quem trata o item agora (o responsável efetivo, não o do tipo): nunca `orquestrador` quando a Sombra falhou 2 vezes. */
export type ResponsavelDoItem = 'orquestrador' | 'sombra' | 'dono';
/** Em que passo o item está: o `comando` exato dele é o do passo. */
export type EtapaDoItem = 'perguntar' | 'registrar' | 'executar' | 'tratar' | 'responder';

export type ItemFila = {
  /** `<sessao>:<seq>` do evento que o abriu, ou `emendas:<seq>` (`ITEM_RE`). */
  id: string;
  tipo: TipoDeItem;
  responsavel: ResponsavelDoItem;
  /** Tasks que o item segura (as que dependem delas esperam). */
  tasks: string[];
  texto: string;
  /** O evento que fecha o item, em texto para o dono ler. */
  fecha: string;
  /** Instante (`ts`) do evento que abriu o item: a idade que o painel mostra. */
  desde: string;
  /** Há agente vivo na mesma conversa tratando o item: não repita o comando. */
  aguardando: boolean;
  etapa: EtapaDoItem;
  /** O comando exato da etapa; `null` quando há mais de um caminho (`alternativas`). */
  comando: string | null;
  alternativas?: string[];
  resposta?: string;
  hash?: string;
  opcoes?: string[];
  motivo?: string;
  liberacao?: unknown;
};
