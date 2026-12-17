// GM-26 T0 (S2, S14, S15): grava o que o mod enxerga; com a sessao ociosa, le o uso, limpa a conversa e abre turno.
const L = []; let arq = null; let fase = 0; const t0 = Date.now();
async function log($, n, o) {
  L.push(JSON.stringify({ s: Math.round((Date.now() - t0) / 1000), n, ...o }));
  try { if (arq === null) arq = `${await $.session.root()}/log-${(await $.session.id()).slice(0, 8)}.jsonl`; await $.fs.write(arq, L.join('\n') + '\n'); } catch { arq = null; }
}
async function uso($) { try { return await $.session.usage(); } catch (e) { return { erro: String(e) }; } }
async function passo($) {
  if (fase === 0) {
    fase = 1; await log($, 'ocioso', { id: await $.session.id(), uso: await uso($) });
    try { await $.command.run({ command: 'clear' }); await log($, 'clear', { ok: true }); } catch (e) { await log($, 'clear.erro', { e: String(e) }); }
    try { const r = await $.prompt.submit({ text: 'Responda so: retomei' }); await log($, 'submit', { r: r ?? null }); } catch (e) { await log($, 'submit.erro', { e: String(e) }); }
  } else if (fase === 1) { fase = 2; await log($, 'fim', { id: await $.session.id(), uso: await uso($) }); }
}
export const register = (on) => {
  on('session.start', async ($, e, next) => {
    await log($, 'inicio', { interativo: e.isInteractive, chaves: Object.keys(e), id: await $.session.id(), uso: await uso($) });
    if (fase === 0) { $.clock.after(20000, () => { passo($).catch(() => {}); }); $.clock.after(40000, () => { passo($).catch(() => {}); }); }
    return next(e);
  });
};
