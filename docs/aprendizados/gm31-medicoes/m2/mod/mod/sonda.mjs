// GM-31 M2 (B): o que o filho de process.run e o env.get veem. So 2 variaveis, pelo nome.
const V = '__REPO__/.claude-tmp/gm31/m2/ver.sh', D = '__REPO__/.claude-tmp/gm31/m2';
async function medir($, quando) {
  const o = { quando, sid: (await $.session.id()).slice(0, 8) };
  for (const [k, f] of [['get_pid', () => $.env.get('CLAUDE_PID')], ['get_teste', () => $.env.get('M2_TESTE')],
    ['run', async () => JSON.parse((await $.process.run([V, 'mod-run'])).stdout)],
    ['run_hookEnv', async () => JSON.parse((await $.process.run([V, 'mod-run-hookEnv'], { env: await $.process.hookEnv() })).stdout)]])
    try { o[k] = (await f()) ?? 'AUSENTE'; } catch (e) { o[k] = 'ERRO ' + String(e).slice(0, 200); }
  await $.fs.write(`${D}/mod-${o.sid}-${Date.now()}.json`, JSON.stringify(o));
}
export const register = (on) => {
  on('session.start', async ($, e, next) => {
    const r = await next(e);
    await medir($, 'inicio').catch(() => {});
    $.clock.after(3000, () => { medir($, '3s').catch(() => {}); });
    return r;
  });
};
