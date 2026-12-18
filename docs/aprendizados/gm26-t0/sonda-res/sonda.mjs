// GM-26 T0 (S-D): o que o mod le em startup, resume e compact. Uma linha por evento, arquivo por processo.
const L = []; let arq = null;
async function log($, o) { L.push(JSON.stringify(o)); try { if (arq === null) arq = `${await $.session.root()}/res-${await $.clock.now()}.jsonl`; await $.fs.write(arq, L.join('\n') + '\n'); } catch { arq = null; } }
async function tk($) { try { return (await $.session.usage()).context ?? null; } catch (e) { return { erro: String(e) }; } }
export const register = (on) => {
  on('session.start', async ($, e, next) => { await log($, { ev: 'start', id: (await $.session.id()).slice(0, 8), ctx: await tk($) });
    $.clock.after(6000, () => { tk($).then((c) => log($, { ev: 'start+6s', ctx: c })).catch(() => {}); }); return next(e); });
  on('session.attach', async ($, e, next) => { await log($, { ev: 'attach', ctx: await tk($) }); return next(e); });
  on('session.compact', async ($, e, next) => { await log($, { ev: 'compact.antes', ctx: await tk($) }); const r = await next(e); await log($, { ev: 'compact.depois', ctx: await tk($) }); return r; });
  on('turn.complete', async ($, e, next) => { await log($, { ev: 'turn.complete', ctx: await tk($) }); return next(e); });
};
