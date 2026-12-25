// GM-33 T26 (REQ-SES-2): `lib/terminal.mjs`, a aba na janela da regente. SÓ MOCK: nenhum teste abre aba nem janela; `rodar` é um falso que registra a chamada.
// MA-1 (medição por terminal) não foi feita e a emenda E3 não foi julgada: só o iTerm abre aba; os outros terminais imprimem o comando, como hoje.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRAZO_ABA_MS, TERMINAIS_MEDIDOS, comandoAttach, mostrarSessao, terminalDaRegente } from '../lib/terminal.mjs';

const UUID = '5A3C9E2B-1D4F-4B6A-9C8E-7F0A1B2C3D4E';
const ITERM = { TERM_PROGRAM: 'iTerm.app', ITERM_SESSION_ID: `w0t1p0:${UUID}` };
const ID = 'aaaa1111';

/** Um `rodar` falso: registra cada chamada e responde `resposta` (função ou valor). Nunca executa nada. */
function falso(resposta = { rc: 0, stdout: 'ok\n', stderr: '' }) {
  const chamadas = [];
  const rodar = async (cmd, args, opcoes) => {
    chamadas.push({ cmd, args, opcoes });
    return typeof resposta === 'function' ? await resposta(cmd, args, opcoes) : resposta;
  };
  return { rodar, chamadas };
}

test('terminal-medido: só o iTerm tem medição (E3 ainda não julgada); os outros terminais não abrem aba', () => {
  assert.deepEqual(Object.entries(TERMINAIS_MEDIDOS).filter(([, v]) => v === true).map(([k]) => k), ['iterm']);
  assert.equal(PRAZO_ABA_MS, 5000);
});

test('terminal-da-regente: reconhece cada terminal pelo ambiente; a janela do iTerm sai do UUID depois dos dois pontos', () => {
  assert.deepEqual(terminalDaRegente({ env: ITERM }), { terminal: 'iterm', janela: UUID });
  assert.deepEqual(terminalDaRegente({ env: { TERM_PROGRAM: 'Apple_Terminal' } }), { terminal: 'terminal-app', janela: null });
  assert.deepEqual(terminalDaRegente({ env: { TERM_PROGRAM: 'vscode' } }), { terminal: 'vscode', janela: null });
  assert.deepEqual(terminalDaRegente({ env: { TERM_PROGRAM: 'vscode', CURSOR_TRACE_ID: 'x' } }), { terminal: 'cursor', janela: null });
  assert.deepEqual(terminalDaRegente({ env: {} }), { terminal: 'desconhecido', janela: null });
  // ITERM_SESSION_ID torto não vira janela: o iTerm sem UUID legível é "janela não achada"
  for (const torto of ['', 'w0t1p0', 'w0t1p0:', 'w0t1p0:nao-e-uuid', `w0t1p0:${UUID}"; do shell script "x`, `w0t1p0:${UUID} extra`]) {
    assert.deepEqual(terminalDaRegente({ env: { TERM_PROGRAM: 'iTerm.app', ITERM_SESSION_ID: torto } }), { terminal: 'iterm', janela: null }, JSON.stringify(torto));
  }
});

test('comando-attach: claude attach <id>; id fora da forma não vira comando', () => {
  assert.equal(comandoAttach(ID), `claude attach ${ID}`);
  for (const ruim of ['', 'a b', '-x', 'a;b', 'a$(x)', undefined, 7, 'x'.repeat(65)]) assert.equal(comandoAttach(ruim), null, String(ruim));
});

test('sem-medicao-so-imprime: cada terminal sem medição (Terminal.app, VS Code, Cursor, desconhecido) imprime o comando, diz que não deu para mirar a janela e não chama nada', async () => {
  for (const env of [{ TERM_PROGRAM: 'Apple_Terminal' }, { TERM_PROGRAM: 'vscode' }, { TERM_PROGRAM: 'vscode', CURSOR_TRACE_ID: 'x' }, { TERM_PROGRAM: 'vscode', VSCODE_GIT_ASKPASS_NODE: '/x/Code - Insiders' }, {}]) {
    const f = falso();
    const r = await mostrarSessao({ env, id: ID, rodar: f.rodar });
    assert.equal(r.aba, false, JSON.stringify(env));
    assert.equal(r.comando, `claude attach ${ID}`);
    assert.match(r.aviso, /não deu para mirar a janela/);
    assert.equal(f.chamadas.length, 0, 'sem medição, nenhum processo é chamado');
  }
});

test('iterm-abre-1-aba: com o UUID da janela, 1 chamada ao osascript, mirada nesse UUID, com o comando attach do id', async () => {
  const f = falso();
  const r = await mostrarSessao({ env: ITERM, id: ID, rodar: f.rodar });
  assert.equal(r.aba, true);
  assert.equal(r.comando, `claude attach ${ID}`);
  assert.equal(r.aviso, undefined);
  assert.equal(f.chamadas.length, 1);
  assert.equal(f.chamadas[0].cmd, 'osascript');
  const script = f.chamadas[0].args.join('\n');
  assert.ok(script.includes(UUID), 'a janela é a do UUID');
  assert.ok(script.includes(`claude attach ${ID}`));
  assert.equal(f.chamadas[0].opcoes.timeoutMs, PRAZO_ABA_MS, 'o processo tem o prazo');
});

test('janela-nao-achada-imprime: osascript sem achar a janela, com rc de erro ou com UUID ilegível imprime o comando e não abre aba', async () => {
  for (const resposta of [{ rc: 0, stdout: 'janela_nao_achada\n', stderr: '' }, { rc: 1, stdout: '', stderr: 'erro' }, { rc: 0, stdout: '', stderr: '' }, { rc: -1, stdout: '', stderr: 'spawn osascript ENOENT' }]) {
    const f = falso(resposta);
    const r = await mostrarSessao({ env: ITERM, id: ID, rodar: f.rodar });
    assert.equal(r.aba, false, JSON.stringify(resposta));
    assert.equal(r.comando, `claude attach ${ID}`);
    assert.match(r.aviso, /não deu para mirar a janela/);
    assert.equal(f.chamadas.length, 1, '1 tentativa por pedido');
  }
  const f = falso();
  const r = await mostrarSessao({ env: { TERM_PROGRAM: 'iTerm.app', ITERM_SESSION_ID: 'w0t1p0:lixo' }, id: ID, rodar: f.rodar });
  assert.equal(r.aba, false);
  assert.equal(f.chamadas.length, 0, 'sem UUID legível, nem tenta');
});

test('bg-imprime: a regente em --bg (sem terminal) imprime o comando, mesmo com ITERM_SESSION_ID herdado no ambiente', async () => {
  const f = falso();
  const r = await mostrarSessao({ env: ITERM, bg: true, id: ID, rodar: f.rodar });
  assert.equal(r.aba, false);
  assert.equal(r.comando, `claude attach ${ID}`);
  assert.match(r.aviso, /não deu para mirar a janela/);
  assert.equal(f.chamadas.length, 0);
});

test('nunca-a-janela-da-frente: o script só mira a janela do UUID; nunca "current window", "front window" nem activate', async () => {
  const f = falso();
  await mostrarSessao({ env: ITERM, id: ID, rodar: f.rodar });
  const script = f.chamadas[0].args.join('\n');
  for (const proibido of [/current window/i, /front window/i, /frontmost/i, /\bactivate\b/i, /\bwindow 1\b/i, /create window/i]) assert.doesNotMatch(script, proibido, String(proibido));
  assert.match(script, /unique id of/);
  assert.match(script, /janela_nao_achada/, 'quando não acha, o script devolve o motivo e não cai em outra janela');
});

test('prazo-vencido-nao-repete: o osascript que não responde no prazo vira comando impresso, com 1 só chamada, e nenhuma 2ª tentativa depois', async () => {
  const f = falso(() => new Promise(() => { /* nunca responde */ }));
  const t0 = Date.now();
  const r = await mostrarSessao({ env: ITERM, id: ID, rodar: f.rodar, prazoMs: 60 });
  assert.ok(Date.now() - t0 < 2000, 'voltou pelo prazo, sem esperar o processo');
  assert.equal(r.aba, false);
  assert.equal(r.comando, `claude attach ${ID}`);
  assert.match(r.aviso, /não deu para mirar a janela/);
  await new Promise((ok) => setTimeout(ok, 150));
  assert.equal(f.chamadas.length, 1, 'não repete depois do prazo');
});

test('rodar-que-lanca-imprime: rodar que rejeita vira comando impresso, nunca exceção', async () => {
  const f = falso(() => { throw new Error('boom'); });
  const r = await mostrarSessao({ env: ITERM, id: ID, rodar: f.rodar });
  assert.equal(r.aba, false);
  assert.equal(r.comando, `claude attach ${ID}`);
});

test('id-ruim-nao-chega-ao-script: id fora da forma não gera comando, não chama o osascript e diz o motivo', async () => {
  for (const id of ['a"; do shell script "x', 'a b', '', undefined, '-x']) {
    const f = falso();
    const r = await mostrarSessao({ env: ITERM, id, rodar: f.rodar });
    assert.equal(r.aba, false);
    assert.equal(r.comando, null);
    assert.equal(f.chamadas.length, 0);
  }
});
