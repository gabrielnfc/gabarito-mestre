/**
 * Stop do loop (GM-23 T1, REQ-STP-1 a STP-3): o `block` só vale para o que o orquestrador pode executar agora.
 * Função pura: recebe a ação já calculada e o contexto, devolve `block` ou `aviso` com o motivo. Quem lê disco e monta o texto é `scripts/stop-loop.mjs`.
 */

/** Ação que o Stop avalia: as de `proximaAcao` e a pseudo-ação `aprendizado` (pendências abertas ainda não avisadas, só o tipo de cada uma). */
export type AcaoDoStop = {
  tipo: string;
  novas?: readonly string[];
  itens?: readonly { task?: unknown; papel?: unknown; id?: unknown; etapa?: unknown }[];
  tasks?: readonly unknown[];
  task?: unknown;
  /** `resolver`: o despacho que segue ao lado dos itens da fila (GM-31 T9). */
  junto?: { tipo?: unknown; itens?: readonly { papel?: unknown }[] } | null;
};

export type ContextoDoStop = {
  /** `pedidoDeClear` pendente: a conversa precisa de /clear antes de qualquer despacho. */
  pendente?: boolean;
  /** Contexto próprio medido >= X. */
  noTeto?: boolean;
  /** Há `nota {tipo: duvida}` aberta nesta entrega: o que anda agora espera o dono. */
  duvidaAberta?: boolean;
  /** Contador do Stop anterior, só quando ele é da mesma contagem de progresso: `acao` = chave da ação já bloqueada. */
  anterior?: { acao?: string } | null;
};

export type MotivoDeAviso = 'dono_so' | 'pouso_pendente' | 'no_teto' | 'duvida_aberta' | 'ja_pedida';
export type DecisaoDoStop = { tipo: 'block' } | { tipo: 'aviso'; motivo: MotivoDeAviso };

/**
 * Chave estável da ação: mesmo tipo e mesmos itens ⇒ mesma chave. O item da fila (`resolver`) entra com o `id` e a `etapa`: mudou a etapa
 * (perguntar ⇒ registrar), é ação nova e o Stop pede de novo (GM-31 T9, REQ-FIL-1). Item de despacho (task e papel) mantém a chave de sempre.
 */
export function chaveDaAcao(acao: AcaoDoStop): string {
  const itens = Array.isArray(acao.itens)
    ? acao.itens.map((i) => (i?.id === undefined ? [String(i?.task), String(i?.papel)] : [String(i.id), String(i.etapa)]))
    : null;
  const tasks = Array.isArray(acao.tasks) ? acao.tasks.map(String) : null;
  return JSON.stringify([acao.tipo, itens, tasks, typeof acao.task === 'string' ? acao.task : null]);
}

const EXIGE_DESPACHO: readonly string[] = ['despachar', 'integrar', 'resolver'];
/**
 * GM-27 T9 (REQ-DNO-1, REQ-DNO-2): `assumir` e `continuar` também têm 1 `block` por ação (sem isso cairiam no `block` sem fim do `!EXIGE_DESPACHO`). Não abrem trabalho novo,
 * então o pouso pendente e o teto de contexto não os calam: a task já é desta conversa (ou só espera o `assumir`), e o pouso só vem depois dela.
 */
const UMA_VEZ: readonly string[] = ['assumir', 'continuar'];

export function stopPodeBloquear(acao: AcaoDoStop, contexto: ContextoDoStop = {}): DecisaoDoStop {
  if (acao.tipo === 'aprendizado') {
    // REQ-STP-1 (S15): a pendência `dono` sozinha nunca bloqueia; basta uma não-dono nova.
    return Array.isArray(acao.novas) && acao.novas.some((t) => t !== 'dono') ? { tipo: 'block' } : { tipo: 'aviso', motivo: 'dono_so' };
  }
  if (UMA_VEZ.includes(acao.tipo)) {
    return typeof contexto.anterior?.acao === 'string' && contexto.anterior.acao === chaveDaAcao(acao) ? { tipo: 'aviso', motivo: 'ja_pedida' } : { tipo: 'block' };
  }
  if (!EXIGE_DESPACHO.includes(acao.tipo)) return { tipo: 'block' };
  // REQ-STP-3: com pouso pendente ou no teto o Stop não pede despacho nenhum.
  if (contexto.pendente === true) return { tipo: 'aviso', motivo: 'pouso_pendente' };
  // `integrar` fica de fora: não abre trabalho novo, fecha o que já está pronto (R4-STOP-B). O revisor segue valendo no teto: fecha a fronteira que o pouso espera.
  // GM-31 T9 r1: o `resolver` também fica de fora. O pouso vence a fila (`comFila`), então `resolver` no limite é a ação em que NÃO há pouso possível:
  // "aguardando o pouso do mod" seria esperar o que não vem (e esconderia o `retomar` de `junto`); o item da fila é pedido, inclusive o teto que a Sombra decide.
  const comRevisor = acao.tipo === 'despachar' && Array.isArray(acao.itens) && acao.itens.some((i) => i?.papel === 'revisor');
  if (contexto.noTeto === true && acao.tipo !== 'integrar' && acao.tipo !== 'resolver' && !comRevisor) return { tipo: 'aviso', motivo: 'no_teto' };
  // REQ-STP-2 (S1)
  if (contexto.duvidaAberta === true && (acao.tipo === 'despachar' || acao.tipo === 'integrar')) return { tipo: 'aviso', motivo: 'duvida_aberta' };
  if (typeof contexto.anterior?.acao === 'string' && contexto.anterior.acao === chaveDaAcao(acao)) return { tipo: 'aviso', motivo: 'ja_pedida' };
  return { tipo: 'block' };
}
