// GM-23 T11 (REQ-CAP-1, parte do proxima; M18 não se aplica): o `proxima` cita a ORIGEM dos slots em campo próprio (`slots_origem`),
// nunca em `aviso` (P19: 6 casos de loop-cli-3 afirmam `aviso` ausente ou de tamanho fixo), com o MESMO texto do cartão de sessão.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir, hostname as osHostname } from 'node:os';
import { join } from 'node:path';
import { ambiente, CAPACIDADE_PADRAO } from './_loop-cli-helpers.mjs';
import { coletar, montarCartao } from '../scripts/cartao-sessao.mjs';

const CALIBRADA = { ...CAPACIDADE_PADRAO, suite: 'gates.suites', calibrado_em: '2026-12-08' };
const pluginFalso = () => {
  const d = mkdtempSync(join(tmpdir(), 'plug-'));
  mkdirSync(join(d, '.claude-plugin'));
  writeFileSync(join(d, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'gabarito-mestre', version: '1.1.0' }));
  return d;
};
const proxima = (amb) => amb.cli(['proxima', '--vivos', '0']);

describe('REQ-CAP-1: proxima cita a origem dos slots', () => {
  test('proxima-cita-origem-dos-slots: calibrado ⇒ slots_origem "calibrado com <suite> em <data>", fora de aviso e de sinais', () => {
    const amb = ambiente({ capacidade: CALIBRADA });
    const r = proxima(amb);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.equal(r.j.slots_origem, 'calibrado com gates.suites em 2026-12-08');
    assert.equal(r.j.aviso, undefined, 'a origem não vai para aviso');
    assert.equal(Object.hasOwn(r.j.sinais, 'slots_origem'), false);
    assert.equal(r.j.sinais.slots, 2);
  });

  test('o texto é o do cartão de sessão para a mesma capacidade (mesma fonte: lerCapacidade().origem)', () => {
    const host = osHostname(); // o cartão lê com o hostname real; o proxima com o mesmo (GABARITO_CAP_HOSTNAME)
    const amb = ambiente({ capacidade: { ...CALIBRADA, hostname: host } });
    const origem = amb.cli(['proxima', '--vivos', '0'], { extra: { GABARITO_CAP_HOSTNAME: host } }).j.slots_origem;
    assert.equal(origem, 'calibrado com gates.suites em 2026-12-08');
    const ctx = coletar(amb.dir, pluginFalso(), { agora: Date.parse('2026-12-09T12:00:00Z'), installedPlugins: '/nao/existe.json' });
    const em = montarCartao(ctx).find((l) => l.startsWith('Em voo:'));
    assert.ok(em.endsWith(`capacidade.json: ${origem}`), `cartão: ${em} | proxima: ${origem}`);
  });

  test('proxima-cita-origem-dos-slots: sem calibração diz "sem calibração" (arquivo ausente) e não afirma calibrado', () => {
    const amb = ambiente({ capacidade: null });
    const r = proxima(amb);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.match(r.j.slots_origem, /^sem calibração/);
    assert.doesNotMatch(r.j.slots_origem, /calibrado com/);
    assert.equal(r.j.sinais.slots, 1);
  });

  test('capacidade válida mas sem suite/data registradas ⇒ "sem calibração" (não inventa suíte)', () => {
    const amb = ambiente({ capacidade: CAPACIDADE_PADRAO });
    const r = proxima(amb);
    assert.match(r.j.slots_origem, /^sem calibração/);
    assert.equal(r.j.sinais.slots, 2);
  });

  test('JSON corrompido ⇒ "sem calibração", rc 0, o resto do proxima intacto', () => {
    const amb = ambiente({ capacidade: '{ corrompido' });
    const r = proxima(amb);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.match(r.j.slots_origem, /^sem calibração/);
    assert.equal(r.j.acao.tipo, 'despachar');
  });
});
