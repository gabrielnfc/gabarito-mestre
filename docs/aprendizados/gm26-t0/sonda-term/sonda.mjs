// GM-26 T0 (S-E): terminal comum. tokens no inicio por tipo de abertura; gravacao do mod visivel ao Bash do mesmo tool.call; hook de inicio antes do 1o turno.
async function anotar($, o) { const r = await $.session.root(); const t = await $.clock.now(); await $.fs.write(`${r}/ev-${t}-${Math.floor(Math.random() * 1e6)}.json`, JSON.stringify({ t, ...o }) + '\n'); }
async function tk($) { try { return (await $.session.usage()).context ?? null; } catch (e) { return { erro: String(e) }; } }
export const register = (on) => {
  on('session.start', async ($, e, next) => { await anotar($, { ev: 'start', surface: e.surface, inter: e.isInteractive, id: (await $.session.id()).slice(0, 8), ctx: await tk($) }); return next(e); });
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => { const id = await $.session.id(); await $.fs.write(`${await $.session.root()}/marca.txt`, `mod:${id.slice(0, 8)}\n`); return next(e); });
  on('turn.complete', async ($, e, next) => { await anotar($, { ev: 'fim', id: (await $.session.id()).slice(0, 8), ctx: await tk($) }); return next(e); });
};
