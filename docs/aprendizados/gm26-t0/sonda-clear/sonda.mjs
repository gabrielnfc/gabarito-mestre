// GM-26 T0 (S-A, S-B, S-C): contexto no tool.call do 1o turno apos /clear, pid do hook e id da sessao no Bash. 3 limpezas.
const L = []; let arq = null; let n = 0;
async function log($, o) { L.push(JSON.stringify(o)); try { if (arq === null) arq = `${await $.session.root()}/mod-${(await $.session.id()).slice(0, 8)}.jsonl`; await $.fs.write(arq, L.join('\n') + '\n'); } catch { arq = null; } }
async function tk($) { try { return (await $.session.usage()).context ?? null; } catch (e) { return { erro: String(e) }; } }
async function limpar($) { n += 1; await log($, { ev: 'antes-clear', n, id: await $.session.id(), ctx: await tk($) });
  try { await $.command.run({ command: 'clear' }); await $.prompt.submit({ text: 'Rode no Bash exatamente: printenv CLAUDE_CODE_SESSION_ID. Depois responda so: fim' }); } catch (e) { await log($, { ev: 'erro', e: String(e) }); } }
export const register = (on) => {
  on('session.start', async ($, e, next) => { await log($, { ev: 'start', n, id: await $.session.id(), ctx: await tk($) });
    if (n === 0 && L.length === 1) for (const ms of [20000, 48000, 76000]) $.clock.after(ms, () => { limpar($).catch(() => {}); });
    return next(e); });
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => { await log($, { ev: 'tool.call', n, id: await $.session.id(), ctx: await tk($) }); return next(e); });
  on('turn.complete', async ($, e, next) => { await log($, { ev: 'turn.complete', n, ctx: await tk($) }); return next(e); });
};
