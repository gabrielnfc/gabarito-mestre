/**
 * T14 (GM-13, REQ-ONB-1): a skill `gabarito-instalar` em uma etapa só (sem fases) e `trocar.md`.
 *
 * Os testes de texto são funções puras `violacoes(texto) -> string[]`, rodadas (i) no SKILL.md e no trocar.md REAIS
 * (esperado `[]`) e (ii) em texto plantado, um por cláusula (esperado a violação NOMEADA). Cláusula negativa sem caso
 * plantado seria falha de P15. Âncoras por seção (`## Fluxo`), nunca o arquivo inteiro; busca de "fase" sem caixa.
 *
 * P9: `skill-exemplo-respostas-aceito-pelo-gravar` extrai o JSON de exemplo da skill e o passa pelo `gravar` REAL
 * (repo git em mkdtemp, `claude` falso), em dry-run.
 *
 * MUTAÇÕES PRESCRITAS (JSON em .superpowers/sdd/2026-11-10-e5-fluxo/task-14-mut.json):
 *  M-ONB6   a skill imprime comando para o usuário colar          => skill-sem-comando-para-colar
 *  M-ONB14  exemplo com "autonomia": "não"                         => skill-exemplo-respostas-aceito-pelo-gravar
 *  M-ONB15  exemplo sem `_previa`                                  => skill-exemplo-respostas-aceito-pelo-gravar
 *  M-ONB16  `--root .` no lugar da raiz do git                     => skill-raiz-do-git
 *  M-ONB17  onboarding.mjs de tools/ no lugar do do plugin         => skill-onboarding-do-plugin
 *  M-ONB18  tira a cláusula headless => --dry-run                  => skill-headless-dry-run
 *  M-ONB19  `--set` em prosa fora de bloco bash em trocar.md       => skill-sem-comando-para-colar
 *  M-ONB20  tira o teto de 2 voltas do `deteccao_mudou`            => skill-deteccao-mudou-teto
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, cpSync, realpathSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import { ofertaLocal } from '../scripts/onboarding-painel.mjs';
import { ofertaFoco } from '../scripts/onboarding-foco.mjs';
import { ORDEM_ITENS, IDS_FIXAS, coletarFatos, detectar, perguntas, gravar, rodarReal } from '../scripts/onboarding.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));
const PLUGIN = join(AQUI, '..', '..');
const SKILL = readFileSync(join(PLUGIN, 'skills', 'gabarito-instalar', 'SKILL.md'), 'utf8');
const TROCAR = readFileSync(join(PLUGIN, 'skills', 'gabarito-instalar', 'trocar.md'), 'utf8');
const MARCADOR_TIM1 = '(gabarito-instalar). Uma linha por área:'; // byte a byte: o que `instalar.sh --codeowners` escreve; sem texto de fase
const EXTRAS = ['settings', 'codeowners', 'apendice', 'iniciativa', 'contenda', 'painel'];

// ────────────────────────────────────────────────────────────── funções puras

/** Texto da seção `## <titulo>` até o próximo `## ` (fora de bloco cercado). */
function secao(texto, titulo) {
  const linhas = texto.split('\n');
  const out = [];
  let dentro = false;
  let cerca = false;
  for (const l of linhas) {
    if (l.trimStart().startsWith('```')) cerca = !cerca;
    if (!cerca && l.startsWith('## ')) { dentro = l.slice(3).trim().startsWith(titulo); continue; }
    if (dentro) out.push(l);
  }
  return out.join('\n');
}

/** Linhas fora de bloco cercado ```bash, com o número da linha (0-based) e se estão em `## Proibido`. */
function linhasDeProsa(texto) {
  const out = [];
  let cercaBash = false;
  let proibido = false;
  texto.split('\n').forEach((l, i) => {
    if (/^\s*```bash\s*$/.test(l)) { cercaBash = true; return; }
    if (l.trimStart().startsWith('```')) { cercaBash = false; return; }
    if (!cercaBash && l.startsWith('## ')) proibido = l.slice(3).trim().startsWith('Proibido');
    if (!cercaBash) out.push({ l, i, proibido });
  });
  return out;
}

const prefixoDoPlugin = '${CLAUDE_PLUGIN_ROOT}/gates/scripts/';

/** Regras que valem para SKILL.md e trocar.md. */
function violacoesComuns(texto) {
  const v = [];
  for (const [i, l] of texto.split('\n').entries()) if (/\bfases?\b/i.test(l)) v.push(`fase: linha ${i + 1}: ${l.trim().slice(0, 60)}`);
  for (const { l, i, proibido } of linhasDeProsa(texto)) {
    // "linha de digitar" é o nome do local do painel (REQ-ONB-2), não o pedido de digitar comando
    if (!proibido && /\b(cole|copie|copiar|colar|digite|digitar)\b/i.test(l.replaceAll('linha de digitar', ''))) v.push(`comando-para-colar: linha ${i + 1}: ${l.trim().slice(0, 60)}`);
    if (/--set(?![a-z])/.test(l)) v.push(`--set fora de bloco: linha ${i + 1}`);
  }
  if (/--tudo/.test(texto)) v.push('--tudo');
  if (/--root\s+"?\.(?![\w/])/.test(texto) || /instalar\.sh"?\s+"?\.(?![\w/])/.test(texto)) v.push('raiz-ponto: --root . ou instalar.sh .');
  // todo uso de script do gate: caminho do PLUGIN (nunca `tools/`, nunca nome solto dentro de bloco bash)
  const emBash = new Set(texto.split('\n').map((l, i) => i).filter((i) => !linhasDeProsa(texto).some((x) => x.i === i) && !texto.split('\n')[i].trimStart().startsWith('```')));
  texto.split('\n').forEach((l, i) => {
    for (const arq of ['onboarding.mjs', 'harness-doctor.mjs']) {
      for (const m of l.matchAll(new RegExp(`(\\S*?)${arq.replace('.', '\\.')}`, 'g'))) {
        const solto = m[1] === '' || m[1] === '`';
        if (m[1].includes(prefixoDoPlugin)) continue;
        if (solto && !emBash.has(i)) continue; // nome solto em prosa ("a versão do `onboarding.mjs`") não é comando
        v.push(`${arq}-fora-do-plugin: ${m[0]}`);
      }
    }
  });
  if (/capacidade\.mjs/.test(texto)) v.push('chama-capacidade (a orquestração vem do detectar)');
  // MINOR-5 (r2): comando de terminal para o usuário instalar plugin é comando para colar, mesmo sem o verbo
  if (/claude plugin (install|add)/.test(texto)) v.push('comando-de-instalar-plugin');
  return v;
}

/** O limite do painel em palavras de spec:70 (decisão Sombra 91a18fea): é a única frase em que "ao lado" e "acima" ficam soltos. */
const LIMITE = 'a plataforma só o põe sozinho com 144 colunas ou mais (ao lado da conversa em tela cheia, acima da linha de digitar nas outras); abaixo disso o painel avisa e ele abre quando você pede /gabarito painel, em qualquer largura';
/** REQ-ONB-2: nenhum "ao lado" sem "da conversa" e nenhum "acima" sem "da linha de digitar" fora da frase do limite. */
function violacoesLocal(texto, nome) {
  const v = [];
  // o valor gravado (`acima`, `--local acima`) é código, não texto para o usuário
  const sem = texto.replaceAll(LIMITE, '').replaceAll('--local acima', '').replaceAll('`acima`', '');
  for (const m of sem.matchAll(/\bao lado\b(?! da conversa)/gi)) v.push(`${nome}: "ao lado" sozinho: ${sem.slice(Math.max(0, m.index - 15), m.index + 20).replace(/\n/g, ' ')}`);
  for (const m of sem.matchAll(/\bacima\b(?! da linha de digitar)/gi)) v.push(`${nome}: "acima" sozinho: ${sem.slice(Math.max(0, m.index - 15), m.index + 20).replace(/\n/g, ' ')}`);
  return v;
}

function violacoesSkill(texto) {
  const v = violacoesComuns(texto);
  const fluxo = secao(texto, 'Fluxo');
  const trocar = secao(texto, 'Trocar um item');
  for (const t of ['Fluxo', 'Trocar um item', 'Modo --vincular', 'Proibido']) if (!new RegExp(`^## ${t}`, 'm').test(texto)) v.push(`sem-secao: ${t}`);
  if (/^## Fase /im.test(texto)) v.push('secao-fase');
  if (texto.split('\n').length > 141) v.push(`linhas: ${texto.split('\n').length} > 141`);
  // 3 fixas na ordem, ancoradas em `## Fluxo`
  const [a, b, c] = ['politica', 'autonomia', 'perfil'].map((n) => fluxo.indexOf(`\`${n}\``));
  if (!(a >= 0 && a < b && b < c)) v.push('fixas-fora-de-ordem');
  if (!/só as `perguntas` que o `detectar` devolveu/.test(fluxo)) v.push('condicionais-fora-do-script');
  if (/resolvidoEm/.test(fluxo) || /resolvidoEm/.test(trocar)) v.push('resolvidoEm-no-fluxo');
  // fechamento lista `trocar <item>` com os 5 fatos, as 3 decisões e os 5 de fora das perguntas
  const fecha = fluxo.split('\n').find((l) => /trocar <item>/.test(l) && /tipo_repo/.test(l)) ?? '';
  const todos = [...ORDEM_ITENS, ...IDS_FIXAS, ...EXTRAS];
  const faltam = todos.filter((id) => !fecha.includes(`\`${id}\``));
  if (!/trocar <item>/.test(fluxo) || faltam.length > 0) v.push(`cita-trocar: faltam ${faltam.join(',') || 'trocar <item>'}`);
  if (!/^## Trocar um item/m.test(texto) || !/trocar\.md/.test(trocar)) v.push('trocar-sem-ponteiro-para-trocar.md');
  // 1.1.x presente => --atualizar
  if (!/`tools\/gabarito-gates\/`, `harness\.config\.json` ou `AGENTS\.md`/.test(fluxo) || !/instalar\.sh" "<raiz>" --atualizar/.test(fluxo)) v.push('sem-atualizar-com-110');
  // os 5 itens de fora das perguntas não são procedimento do Fluxo
  if (/--settings|ferramentas-mcp|CODEOWNERS|enabledPlugins/.test(fluxo)) v.push('fora-das-perguntas-no-fluxo');
  if (!/git rev-parse --show-toplevel/.test(fluxo)) v.push('sem-raiz-do-git');
  if (!/headless[^\n]*\n?[^\n]*--dry-run[\s\S]{0,200}não grave/.test(fluxo)) v.push('sem-headless-dry-run');
  if (!/deteccao_mudou[\s\S]{0,400}No máximo 2 voltas/.test(fluxo)) v.push('sem-teto-deteccao-mudou');
  if (!/Mostre a linha `── N criado\(s\)…`, a lista de `\.novo` e cada linha que começa com `AVISO:`/.test(fluxo)) v.push('repassa-saida-do-instalador');
  // MAJOR-2 (r2): o aviso de hooks git não instalados não pode virar silêncio (a renumeração R19–R21 saiu na GM-14 T21: `skill-sem-r19`)
  if (!/hooks do git de versionamento não foram instalados[\s\S]{0,200}aplicar o `versionamento-check\.mjs\.novo`/.test(fluxo)) v.push('sem-aviso-hooks-git');
  if (!/sem o comando que ela sugere/.test(fluxo)) v.push('aviso-com-comando');
  // MAJOR-3 (r2): as opções saem na ordem do script, com o default primeiro: Enter o confirma
  if (!/na ordem do script, sem reordenar \(o default vem primeiro, então Enter o confirma\)/.test(fluxo)) v.push('sem-default-primeiro');
  // MINOR-4 (r2): teto por chamada, parar se o Write falha, sufixo (default)
  if (!/com no máximo 4 perguntas por chamada/.test(fluxo)) v.push('sem-teto-4-por-chamada');
  if (!/se o `Write` falhar, pare: nunca rode o passo 6 com o arquivo antigo/.test(fluxo)) v.push('sem-parar-se-write-falha');
  if (!/ao default acrescente ` \(default\)`/.test(fluxo)) v.push('sem-sufixo-default');
  // MINOR-1 (r2): o doctor acha a raiz sozinho (git rev-parse a partir do cwd): sem `cd` nem permissão de `cd`
  if (/(^|[\s`])cd\s+"?<raiz>/m.test(fluxo)) v.push('cd-no-doctor');
  // MINOR-7 (r2): fala para quem adota pela primeira vez; o fechamento não despeja jargão
  if (!/frases curtas, sem siglas internas/.test(texto)) v.push('sem-regra-de-linguagem-simples');
  const fechamento = fluxo.split('\n').find((l) => /^8\. \*\*Fechamento\.\*\*/.test(l)) ?? '';
  if (/\bR\d+\b|esteira|§|docs\/harness|calibrar/.test(fechamento)) v.push(`jargao-no-fechamento: ${(/\bR\d+\b|esteira|§|docs\/harness|calibrar/.exec(fechamento) ?? [''])[0]}`);
  if (/CONDUZ/.test(texto)) v.push('instrucao-ao-modelo-no-texto-do-usuario');
  if (!/copiado sem mudar/.test(fluxo) || !/mesma ordem de chaves/.test(fluxo)) v.push('previa-sem-copia-fiel');
  if (!/`Read` antes do `Write`/.test(fluxo)) v.push('sem-read-antes-do-write');
  if (!/com o tipo JSON/.test(fluxo)) v.push('sem-tipo-json');
  if (!/até 2 chamadas/.test(fluxo)) v.push('sem-limite-de-chamadas');
  if (!/harness-doctor\.mjs" --explain/.test(fluxo)) v.push('sem-doctor');
  if (!/--base origin\/<base>/.test(fluxo)) v.push('sem-base-do-gabarito.yml');
  for (const arq of ['PULL_REQUEST_TEMPLATE.md', 'CHANGELOG.md', 'backlog.md']) if (!fluxo.includes(arq)) v.push(`sem-instalar-${arq}`);
  // GM-14 T21 (r4): prévia simples por padrão, foco e local do painel depois de gravar, local com o limite, sem R19 nem "como veio"
  const passo3 = fluxo.split('\n').find((l) => /^3\. \*\*Prévia\.\*\*/.test(l)) ?? '';
  const iSimples = passo3.indexOf('`previaSimples`');
  const iDetalhes = passo3.indexOf('"mostrar detalhes"');
  if (!(iSimples >= 0 && iDetalhes > iSimples && passo3.indexOf('`previa`', iDetalhes) > iDetalhes)) v.push('sem-previa-simples-padrao');
  const iGravar = fluxo.indexOf('onboarding.mjs" gravar');
  const iFoco = fluxo.indexOf('onboarding.mjs" foco --root');
  const iPainel = fluxo.indexOf('onboarding.mjs" painel --root');
  if (!(iGravar >= 0 && iFoco > iGravar)) v.push('foco-fora-de-lugar');
  if (!(iFoco >= 0 && iPainel > iFoco)) v.push('local-fora-de-lugar');
  const iAutoupdate = fluxo.indexOf('onboarding.mjs" autoupdate --root');
  if (!(iPainel >= 0 && iAutoupdate > iPainel)) v.push('autoupdate-fora-de-lugar');
  if (!/três ofertas/.test(fluxo)) v.push('autoupdate-sem-tres-ofertas');
  if (!/fora do teto de perguntas/.test(fluxo)) v.push('ofertas-dentro-do-teto');
  if (!/foco[\s\S]{0,500}`--sim`/.test(fluxo)) v.push('foco-sem-sim');
  if (!/Gravou\?[^\n]*sem `AskUserQuestion` \(headless\), nenhuma: consentimento não tem default/.test(fluxo)) v.push('ofertas-sem-headless-nenhuma');
  const linhaFoco = fluxo.split('\n').find((l) => /^\s*Pergunte o `texto`, com `/.test(l) && l.includes('--sim')) ?? '';
  if (!linhaFoco.includes('com `não, obrigado` (o `default`) em 1º e `sim` em 2º, para o Enter confirmar o padrão')) v.push('foco-ordem-padrao-fora-da-oferta');
  if (!/--local lateral` ou `--local acima`/.test(fluxo)) v.push('local-sem-valores');
  // GM-34 T3 (REQ-TOK-1): a janela de 1M é da instalação e do --atualizar, depois do gravar, com prévia (sem --sim) antes do ok; nunca em `Trocar um item`
  const linhaJanela = fluxo.split('\n').find((l) => l.includes('onboarding.mjs" janela --root')) ?? '';
  if (!/só na instalação e no `--atualizar`, nunca em `Trocar um item`/.test(linhaJanela)) v.push('janela-sem-regra-da-instalacao');
  if (trocar.includes('janela --root')) v.push('janela-no-trocar');
  if (!(fluxo.indexOf('onboarding.mjs" janela --root') > fluxo.indexOf('onboarding.mjs" gravar'))) v.push('janela-antes-do-gravar');
  if (!/rode o mesmo comando com `--sim` no fim, mostre `frase` e `gitAdd`/.test(linhaJanela)) v.push('janela-sem-sim');
  if (/\bR(19|2[01]|30)\b|como veio/.test(texto)) v.push(`r19-ou-como-veio: ${(/\bR(19|2[01]|30)\b|como veio/.exec(texto) ?? [''])[0]}`);
  v.push(...violacoesLocal(texto, 'SKILL'));
  if (!fechamento.includes(LIMITE)) v.push('fechamento-sem-limite');
  if (!/sempre um só local|um só por vez/.test(fechamento)) v.push('fechamento-sem-um-so-local');
  // allowed-tools
  const at = (texto.match(/^allowed-tools:.*$/m) ?? [''])[0];
  for (const t of ['Write', 'Bash(cp:*)', 'Bash(test:*)', 'Bash(git rev-parse:*)', 'AskUserQuestion', 'Edit']) if (!at.includes(t)) v.push(`allowed-tools sem ${t}`);
  if (at.includes('claude mcp list')) v.push('allowed-tools com claude mcp list');
  if (at.includes('mcp__')) v.push('allowed-tools com mcp__');
  if (/Bash\(cd:/.test(at)) v.push('allowed-tools com cd');
  return v;
}

/** MINOR-2 (r2): comando que toca arquivo do projeto usa `<raiz>/` por extenso; caminho relativo cai na subpasta da sessão. */
function violacoesRaizRelativa(texto) {
  const v = [];
  texto.split('\n').forEach((l, i) => {
    if (!/\b(test -e|mkdir -p|cp -n|grep|writeFileSync|rmSync)\b/.test(l)) return;
    for (const m of l.matchAll(/(^|[\s"'(`])((?:\.github|\.harness|\.claude|docs)(?:\/[\w./<>-]*)?)(?![\w-])/g)) v.push(`raiz-relativa: linha ${i + 1}: ${m[2]}`);
  });
  return v;
}

function violacoesTrocar(texto) {
  const v = violacoesComuns(texto);
  for (const id of EXTRAS) if (!new RegExp(`^## ${id}\\b`, 'm').test(texto)) v.push(`sem-secao: ${id}`);
  const s = secao(texto, 'settings');
  if (!/dois oks separados/.test(s) || !/sem default `sim`/.test(s)) v.push('settings-sem-dois-consentimentos');
  const i = secao(texto, 'iniciativa');
  if (!/Antes de qualquer chamada `mcp__\*`/.test(i)) v.push('iniciativa-sem-ok-antes-do-mcp');
  if (!/ADR-FLX-2/.test(i) || !/default \*\*não\*\*/.test(i)) v.push('iniciativa-escrita-sem-default-nao');
  // GM-14 T21 (r5): consentimento nunca por Enter; a 1ª opção é a do Enter (SKILL.md, passo 4), então `não` vem em 1º
  for (const [id, marca] of [['orquestracao', 'com `não` em 1º e `sim` em 2º, para o Enter confirmar o padrão'], ['settings', 'cada um com `não` em 1º e `sim` em 2º, para o Enter confirmar o padrão'], ['iniciativa', 'default **não**, listado em 1º e `sim` em 2º, para o Enter confirmar o padrão']]) {
    const sec = secao(texto, id);
    if (!sec.includes(marca) || /`sim` (\/|e) `não`|`sim` em 1º|`sim`, `não`/.test(sec)) v.push(`consentimento-sim-primeiro: ${id}`);
  }
  if (!texto.includes(MARCADOR_TIM1)) v.push('codeowners-sem-marcador-tim1');
  v.push(...violacoesRaizRelativa(texto));
  v.push(...violacoesLocal(texto, 'TROCAR'));
  return v;
}

const planta = (real, de, para) => {
  assert.ok(real.includes(de), `âncora ausente no texto real: ${de}`);
  return real.replaceAll(de, para);
};

// ────────────────────────────────────────────────────────────── textos reais

test('skill-real-sem-violacoes', () => {
  assert.deepEqual(violacoesSkill(SKILL), []);
  assert.deepEqual(violacoesTrocar(TROCAR), []);
});

test('skill-3-fixas-na-ordem', () => {
  assert.deepEqual(violacoesSkill(planta(SKILL, '`politica`, `autonomia` e `perfil`', '`perfil`, `autonomia` e `politica`')), ['fixas-fora-de-ordem']);
  // âncora na seção: as 3 palavras fora do `## Fluxo` (aqui, no `## Trocar um item`) não bastam
  const [antes, depois] = SKILL.split('## Trocar um item');
  const semNoFluxo = antes.replaceAll('`politica`', 'x').replaceAll('`autonomia`', 'y').replaceAll('`perfil`', 'z');
  assert.ok(violacoesSkill(`${semNoFluxo}## Trocar um item${depois}\n`).includes('fixas-fora-de-ordem'), 'sem as 3 no Fluxo falha');
});

test('skill-condicionais-so-do-script', () => {
  assert.ok(violacoesSkill(planta(SKILL, 'só as `perguntas` que o `detectar` devolveu', 'as perguntas que achar úteis')).includes('condicionais-fora-do-script'));
});

test('skill-sem-resolvidoEm', () => {
  assert.ok(violacoesSkill(planta(SKILL, '## Trocar um item\n', '## Trocar um item\nSe falta `fluxo.resolvidoEm`, rode tudo.\n')).includes('resolvidoEm-no-fluxo'));
  assert.ok(violacoesSkill(planta(SKILL, '## Fluxo\n', '## Fluxo\nRode o que falta em `onboarding.resolvidoEm`.\n')).includes('resolvidoEm-no-fluxo'));
});

test('skill-sem-fase', () => {
  const casos = ['Fases 2–4 rodam depois.', 'Faça a fase 2.', 'o onboarding tem quatro fases', '(fase 4)'];
  for (const c of casos) {
    const r = violacoesSkill(planta(SKILL, '## Fluxo\n', `## Fluxo\n${c}\n`));
    assert.ok(r.some((x) => x.startsWith('fase:')), `${c} => ${JSON.stringify(r)}`);
  }
  assert.ok(violacoesSkill(`${SKILL}\n## Fase 1\n`).includes('secao-fase'));
  // sem exceção de texto: o marcador do CODEOWNERS não fala de fase, e o texto antigo ("fase 2") agora é violação
  assert.deepEqual(violacoesComuns(`x ${MARCADOR_TIM1}`), []);
  assert.ok(violacoesComuns('x (gabarito-instalar, fase 2). Uma linha por área:').some((x) => x.startsWith('fase:')));
  assert.ok(violacoesComuns(`x ${MARCADOR_TIM1} e a fase 3`).some((x) => x.startsWith('fase:')));
  assert.ok(violacoesTrocar(TROCAR.replace(MARCADOR_TIM1, '(gabarito-instalar, fase 3). Outro')).some((x) => x.startsWith('fase:')));
});

test('skill-sem-comando-para-colar', () => {
  for (const [nome, texto, planta1] of [['SKILL', SKILL, violacoesSkill], ['TROCAR', TROCAR, violacoesTrocar]]) {
    for (const palavra of ['Cole', 'copie', 'Copiar', 'colar', 'Digite', 'digitar']) {
      const r = planta1(`${palavra} este comando no terminal.\n${texto}`);
      assert.ok(r.some((x) => x.startsWith('comando-para-colar')), `${nome} ${palavra}: ${JSON.stringify(r)}`);
    }
    assert.ok(planta1(`Use --tudo para refazer.\n${texto}`).includes('--tudo'), `${nome} --tudo`);
    // `--set` só dentro de bloco bash: em prosa é violação nomeada; dentro do bloco, passa
    const prosa = planta1(`Rode o script com --set fluxo para gravar.\n${texto}`);
    assert.ok(prosa.some((x) => x.startsWith('--set fora de bloco')), `${nome}: ${JSON.stringify(prosa)}`);
    assert.equal(planta1(`\`\`\`bash\nnode x.mjs --set fluxo '{}'\n\`\`\`\n${texto}`).some((x) => x.startsWith('--set fora de bloco')), false, 'dentro de bloco passa');
    // `--settings` não é `--set`
    assert.equal(planta1(`Use --settings no script.\n${texto}`).some((x) => x.startsWith('--set fora')), false);
  }
  // as palavras dentro de `## Proibido` são permitidas (a seção as proíbe)
  assert.ok(/## Proibido[\s\S]*\b(colar|digitar)\b/i.test(SKILL), '## Proibido nomeia o que é proibido');
  assert.deepEqual(violacoesSkill(SKILL), []);
});

test('skill-autonomia-tres-respostas-quatro-chaves', () => {
  // GM-15 T14: a skill e o `trocar.md` descrevem as 3 respostas e as 4 chaves, sem prometer default para config mista
  const sec = secao(TROCAR, 'autonomia');
  assert.ok(sec.length > 0, 'trocar.md tem a seção autonomia');
  for (const chave of ['entrega.autonomia', 'guarda.autonomia', 'sombra.julga_emendas', 'sombra.libera_teto']) {
    assert.ok(sec.includes(chave), `trocar.md cita ${chave}`);
    assert.ok(secao(SKILL, 'Fluxo').includes(chave), `o passo 4 cita ${chave}`);
  }
  for (const r of ['espera', 'trabalha', 'publica']) assert.ok(sec.includes(`\`${r}\``) && secao(SKILL, 'Fluxo').includes(`\`${r}\``), r);
  assert.match(sec, /autonomia mista/);
  assert.match(sec, /nem promove, nem rebaixa/);
  assert.match(secao(SKILL, 'Trocar um item'), /`autonomia`: .*as 4 chaves/);
  assert.match(TROCAR.split('\n')[2], /`trocar autonomia`/, 'o cabeçalho de trocar.md lista o item');
});

test('skill-cita-trocar', () => {
  const FECHA = SKILL.split('\n').find((l) => /trocar <item>/.test(l) && /tipo_repo/.test(l));
  assert.ok(FECHA, 'o fechamento tem a linha `trocar <item>`');
  const semNaLinha = (x) => planta(SKILL, FECHA, FECHA.replace(`\`${x}\``, x));
  for (const id of [...ORDEM_ITENS, ...IDS_FIXAS, ...EXTRAS]) assert.ok(violacoesSkill(semNaLinha(id)).includes(`cita-trocar: faltam ${id}`), id);
  assert.ok(violacoesSkill(planta(SKILL, FECHA, FECHA.replaceAll('trocar <item>', 'troca'))).some((x) => x.startsWith('cita-trocar')));
  // os ids de ORDEM_ITENS são os que o doctor usa; skill, trocar.md e doctor têm de casar
  const doctor = readFileSync(join(PLUGIN, 'gates', 'scripts', 'harness-doctor.mjs'), 'utf8');
  const cmd = readFileSync(join(PLUGIN, 'commands', 'gabarito-doctor.md'), 'utf8');
  const validos = new Set([...ORDEM_ITENS, ...IDS_FIXAS, ...EXTRAS]);
  const citados = [...doctor.matchAll(/trocar (\w+)\)/g), ...doctor.matchAll(/trocar \$\{(item)\}/g), ...cmd.matchAll(/trocar (\w+)\)/g)].map((m) => m[1]).filter((x) => x !== 'item');
  assert.ok(citados.length >= 3, `o doctor cita ids de trocar (${citados})`);
  for (const id of citados) assert.ok(validos.has(id), `doctor/comando cita "trocar ${id}", que a skill não conhece`);
  for (const id of citados) assert.ok(SKILL.includes(`\`${id}\``), `skill não menciona ${id}`);
  // MINOR-3 (r2): o doctor e o comando mandam o MESMO `trocar <item>` para o aviso `modelo-resolvido`
  const doctorId = /modelo-resolvido[\s\S]{0,400}?gabarito-instalar \(trocar (\w+)\)/.exec(doctor)?.[1];
  const cmdId = /modelo-resolvido[^\n]*gabarito-instalar \(trocar (\w+)\)/.exec(cmd)?.[1];
  assert.ok(doctorId && cmdId, `doctor=${doctorId} comando=${cmdId}`);
  assert.equal(cmdId, doctorId, 'doctor e comando dão o mesmo nome para a mesma ação');
  // FX3 r2: `orquestracao` deixou de ser "trocar perfil" (regra mudou): recalibra o paralelismo, com prévia e ok, na seção `orquestracao` do trocar.md
  assert.ok(SKILL.includes(`\`${doctorId}\`: recalibra o paralelismo desta máquina`), 'a skill descreve o que o doctor manda fazer');
  assert.match(TROCAR, /^## orquestracao\b/m);
  assert.match(TROCAR, /"_recalibrar": true/);
  assert.match(TROCAR, /sem default `sim`/);
  assert.doesNotMatch(cmd, /\(fase \d/);
});

test('skill-atualizar-com-110', () => {
  assert.ok(violacoesSkill(planta(SKILL, 'instalar.sh" "<raiz>" --atualizar', 'instalar.sh" "<raiz>"')).includes('sem-atualizar-com-110'));
  assert.ok(violacoesSkill(planta(SKILL, '`tools/gabarito-gates/`, `harness.config.json` ou `AGENTS.md`', '`tools/gabarito-gates/`')).includes('sem-atualizar-com-110'));
});

test('skill-fora-das-perguntas-so-no-trocar', () => {
  for (const intruso of ['Grave `.claude/settings.json` com --settings.', 'Crie o CODEOWNERS.', 'Leia ferramentas-mcp.json.', 'Ligue enabledPlugins.']) {
    assert.ok(violacoesSkill(planta(SKILL, '## Fluxo\n', `## Fluxo\n${intruso}\n`)).includes('fora-das-perguntas-no-fluxo'), intruso);
  }
  // trocar.md carrega os 5 procedimentos
  for (const id of EXTRAS) assert.ok(violacoesTrocar(TROCAR.replace(new RegExp(`^## ${id}\\b`, 'm'), `## x${id}`)).includes(`sem-secao: ${id}`), id);
  assert.ok(violacoesTrocar(planta(TROCAR, 'dois oks separados', 'um ok')).includes('settings-sem-dois-consentimentos'));
  assert.ok(violacoesTrocar(planta(TROCAR, 'sem default `sim`', 'com default `sim`')).includes('settings-sem-dois-consentimentos'));
  assert.ok(violacoesTrocar(planta(TROCAR, 'Antes de qualquer chamada `mcp__*`', 'Depois de ler')).includes('iniciativa-sem-ok-antes-do-mcp'));
  assert.ok(violacoesTrocar(planta(TROCAR, 'default **não**', 'default **sim**')).includes('iniciativa-escrita-sem-default-nao'));
});

test('trocar-consentimento-nao-em-1o', () => {
  // MAJOR-3 (r4 da T21): "sem default `sim`" com `sim` listado em 1º é consentimento por Enter
  assert.deepEqual(violacoesTrocar(TROCAR).filter((x) => x.startsWith('consentimento-')), []);
  assert.ok(violacoesTrocar(planta(TROCAR, 'com `não` em 1º e `sim` em 2º', 'com `sim` em 1º e `não` em 2º')).includes('consentimento-sim-primeiro: orquestracao'), 'orquestracao: sim em 1º cai');
  assert.ok(violacoesTrocar(planta(TROCAR, '`não` / `sim`.', '`sim` / `não`.')).includes('consentimento-sim-primeiro: settings'), 'settings: sim / não cai');
  assert.ok(violacoesTrocar(planta(TROCAR, 'cada um com `não` em 1º e `sim` em 2º, para o Enter confirmar o padrão', 'cada um com `sim` e `não`')).includes('consentimento-sim-primeiro: settings'), 'settings: sem a marca cai');
  assert.ok(violacoesTrocar(planta(TROCAR, 'default **não**, listado em 1º e `sim` em 2º, para o Enter confirmar o padrão', 'default **não**, com `sim` em 1º')).includes('consentimento-sim-primeiro: iniciativa'), 'iniciativa: sim em 1º cai');
  assert.ok(violacoesTrocar(TROCAR.replace(MARCADOR_TIM1, '(gabarito-instalar). Outra coisa:')).includes('codeowners-sem-marcador-tim1'));
});

test('skill-raiz-do-git', () => {
  assert.ok(violacoesSkill(planta(SKILL, 'detectar --root "<raiz>"', 'detectar --root .')).includes('raiz-ponto: --root . ou instalar.sh .'));
  assert.ok(violacoesSkill(planta(SKILL, 'instalar.sh" "<raiz>" --atualizar', 'instalar.sh" . --atualizar')).includes('raiz-ponto: --root . ou instalar.sh .'));
  assert.ok(violacoesSkill(planta(SKILL, 'git rev-parse --show-toplevel', 'git rev-parse HEAD')).includes('sem-raiz-do-git'));
  // a raiz literal passa (sem falso positivo em `--root "<raiz>"` nem em `.claude-tmp`)
  assert.deepEqual(violacoesComuns('node x --root "<raiz>" .claude-tmp/a.json ./x'), []);
});

test('skill-onboarding-do-plugin', () => {
  const r = violacoesSkill(planta(SKILL, '"${CLAUDE_PLUGIN_ROOT}/gates/scripts/onboarding.mjs" detectar', '"tools/gabarito-gates/scripts/onboarding.mjs" detectar'));
  assert.ok(r.some((x) => x.startsWith('onboarding.mjs-fora-do-plugin')), JSON.stringify(r));
  const d = violacoesSkill(planta(SKILL, '"${CLAUDE_PLUGIN_ROOT}/gates/scripts/harness-doctor.mjs" --explain', '"tools/gabarito-gates/scripts/harness-doctor.mjs" --explain'));
  assert.ok(d.some((x) => x.startsWith('harness-doctor.mjs-fora-do-plugin')), JSON.stringify(d));
  assert.ok(violacoesSkill(`${SKILL}\nnode "\${CLAUDE_PLUGIN_ROOT}/gates/scripts/capacidade.mjs" --sugerir\n`).some((x) => x.startsWith('chama-capacidade')));
});

test('skill-headless-dry-run', () => {
  assert.ok(violacoesSkill(planta(SKILL, '--dry-run', '--sem-gravar')).includes('sem-headless-dry-run'));
  assert.ok(violacoesSkill(planta(SKILL, 'não grave', 'grave')).includes('sem-headless-dry-run'));
});

/** GM-20 REQ-ADO-3 (DT16, DT17; condição 3 da Sombra): o passo 6b roda `herdar` depois do `gravar` e antes das ofertas, pergunta com padrão "não" e não usa o id/forma dormentes. */
function violacoesAdocao(texto) {
  const v = [];
  const fluxo = secao(texto, 'Fluxo');
  const iGravar = fluxo.indexOf('onboarding.mjs" gravar');
  const iHerdar = fluxo.indexOf('onboarding.mjs" herdar --root "<raiz>"');
  const iFoco = fluxo.indexOf('onboarding.mjs" foco --root');
  if (!(iGravar >= 0 && iHerdar > iGravar && iFoco > iHerdar)) v.push('herdar-fora-de-lugar');
  const bloco = iHerdar < 0 ? '' : fluxo.slice(iGravar, iFoco > iHerdar ? iFoco : undefined);
  if (!/\*\*6b\. Adoção\*\*/.test(bloco)) v.push('sem-titulo-6b');
  if (!/herdar --root "<raiz>" --gravar --planos-legados "<padrão>" --terminais "<A,B>"/.test(bloco)) v.push('sem-comando-gravar');
  if (!/`AskUserQuestion`[^\n]*padrão `não`/.test(bloco)) v.push('sem-pergunta-padrao-nao');
  if (!/headless\)[^\n]*`--dry-run`[^\n]*não grave/.test(bloco)) v.push('sem-headless-dry-run-adocao');
  if (!/nenhum card é escrito/.test(bloco)) v.push('sem-nenhum-card-escrito');
  if (/herdar:|confirmacao/.test(texto)) v.push('usa-id-ou-forma-dormente');
  return v;
}

test('skill-instalar-passo-adocao: a skill real tem o passo 6b; cada cláusula tem caso plantado (MA3-a: tirar o passo derruba)', () => {
  assert.deepEqual(violacoesAdocao(SKILL), []);
  assert.ok(violacoesSkill(SKILL).length === 0, JSON.stringify(violacoesSkill(SKILL)));
  assert.ok(violacoesAdocao(planta(SKILL, 'onboarding.mjs" herdar', 'onboarding.mjs" detectar')).includes('herdar-fora-de-lugar'));
  assert.ok(violacoesAdocao(planta(SKILL, "**6b. Adoção**", "**6b. Outra coisa**")).includes('sem-titulo-6b'));
  assert.ok(violacoesAdocao(planta(SKILL, '--terminais "<A,B>"', '')).includes('sem-comando-gravar'));
  assert.ok(violacoesAdocao(planta(SKILL, 'padrão `não`', 'padrão `sim`')).includes('sem-pergunta-padrao-nao'));
  assert.ok(violacoesAdocao(planta(SKILL, 'rode só com `--dry-run` e não grave', 'grave')).includes('sem-headless-dry-run-adocao'));
  assert.ok(violacoesAdocao(planta(SKILL, 'nenhum card é escrito', 'cards são atualizados')).includes('sem-nenhum-card-escrito'));
  assert.ok(violacoesAdocao(`${SKILL}\nresposta herdar:1\n`).includes('usa-id-ou-forma-dormente'));
  // o passo vem depois do gravar: trocar a ordem derruba
  const antes = SKILL.indexOf('onboarding.mjs" gravar');
  assert.ok(antes >= 0 && SKILL.indexOf('onboarding.mjs" herdar') > antes);
});

test('skill-deteccao-mudou-teto', () => {
  assert.ok(violacoesSkill(planta(SKILL, 'No máximo 2 voltas', 'Quantas voltas precisar')).includes('sem-teto-deteccao-mudou'));
});

test('skill-contrato-do-fluxo', () => {
  // cada cláusula do contrato tem caso plantado
  assert.ok(violacoesSkill(planta(SKILL, 'Mostre a linha `── N criado(s)…`', 'Mostre a saída')).includes('repassa-saida-do-instalador'));
  assert.ok(violacoesSkill(planta(SKILL, 'copiado sem mudar', 'resumido')).includes('previa-sem-copia-fiel'));
  assert.ok(violacoesSkill(planta(SKILL, 'mesma ordem de chaves', 'qualquer ordem')).includes('previa-sem-copia-fiel'));
  assert.ok(violacoesSkill(planta(SKILL, '`Read` antes do `Write`', '`Write`')).includes('sem-read-antes-do-write'));
  assert.ok(violacoesSkill(planta(SKILL, 'com o tipo JSON', 'como texto')).includes('sem-tipo-json'));
  assert.ok(violacoesSkill(planta(SKILL, 'até 2 chamadas', 'quantas quiser')).includes('sem-limite-de-chamadas'));
  assert.ok(violacoesSkill(planta(SKILL, '--base origin/<base>', '--base origin/main')).includes('sem-base-do-gabarito.yml'));
  assert.ok(violacoesSkill(planta(SKILL, 'CHANGELOG.md', 'X.md')).includes('sem-instalar-CHANGELOG.md'));
  assert.ok(violacoesSkill(planta(SKILL, 'Write, ', '')).includes('allowed-tools sem Write'));
  assert.ok(violacoesSkill(planta(SKILL, 'Bash(cp:*)', 'Bash(claude mcp list:*), Bash(cp:*)')).includes('allowed-tools com claude mcp list'));
  assert.ok(violacoesSkill(planta(SKILL, 'AskUserQuestion', 'AskUserQuestion, mcp__x__y')).includes('allowed-tools com mcp__'));
  assert.ok(violacoesSkill(`${SKILL}${'x\n'.repeat(60)}`).some((x) => x.startsWith('linhas:')));
  assert.ok(SKILL.split('\n').length <= 141, `SKILL.md tem ${SKILL.split('\n').length} linhas`);
  assert.ok(violacoesSkill(SKILL.replace('## Proibido', '## Outra')).includes('sem-secao: Proibido'));
});

test('skill-enter-confirma-o-default', () => {
  // MAJOR-3 (r2): MR1 trocava "na ordem do script" por "ordem alfabética" e nada caía; em ordem alfabética o Enter grava `continua`/`economia`
  const base = 'na ordem do script, sem reordenar (o default vem primeiro, então Enter o confirma)';
  assert.ok(SKILL.includes(base));
  for (const para of ['em ordem alfabética', 'na ordem do script, sem reordenar', 'ordenadas como achar melhor (o default vem primeiro, então Enter o confirma)', 'na ordem do script, sem reordenar (o default fica por último)']) {
    assert.ok(violacoesSkill(planta(SKILL, base, para)).includes('sem-default-primeiro'), para);
  }
  // o script cumpre a metade dele: o default é a 1ª opção em TODAS as perguntas (o fato `onboarding.test.mjs` prende o resto)
  const raiz = repoVersionamentoAmbiguo();
  const ps = perguntas(detectar(coletarFatos(raiz, { rodar: rodarCom(CLICKUP), hoje: HOJE })), null);
  for (const p of ps) assert.equal(p.opcoes[0].valor, p.default, `${p.id}: Enter confirma o default`);
});

test('skill-clausulas-de-contrato-plantadas', () => {
  // MINOR-4 (r2): MR2, MR3, MR5 do revisor, e o resto do contrato novo, cada uma com o seu caso
  assert.ok(violacoesSkill(planta(SKILL, ', com no máximo 4 perguntas por chamada', '')).includes('sem-teto-4-por-chamada'));
  assert.ok(violacoesSkill(planta(SKILL, 'com no máximo 4 perguntas por chamada', 'com quantas perguntas quiser por chamada')).includes('sem-teto-4-por-chamada'));
  assert.ok(violacoesSkill(planta(SKILL, '; se o `Write` falhar, pare: nunca rode o passo 6 com o arquivo antigo', '')).includes('sem-parar-se-write-falha'));
  assert.ok(violacoesSkill(planta(SKILL, 'pare: nunca rode o passo 6 com o arquivo antigo', 'siga com o passo 6')).includes('sem-parar-se-write-falha'));
  assert.ok(violacoesSkill(planta(SKILL, '; ao default acrescente ` (default)`', '')).includes('sem-sufixo-default'));
  assert.ok(violacoesSkill(planta(SKILL, 'acrescente ` (default)`', 'acrescente ` (padrão)`')).includes('sem-sufixo-default'));
  // linguagem de quem adota pela primeira vez
  assert.ok(violacoesSkill(planta(SKILL, 'frases curtas, sem siglas internas', 'frases técnicas')).includes('sem-regra-de-linguagem-simples'));
  const fecha = SKILL.split('\n').find((l) => /^8\. \*\*Fechamento\.\*\*/.test(l));
  assert.ok(fecha, 'o passo 8 existe');
  for (const jargao of ['R1', 'esteira padrão', 'docs/harness/adocao.md §3', 'calibrar antes de ligar']) {
    assert.ok(violacoesSkill(planta(SKILL, fecha, `${fecha} ${jargao}`)).some((x) => x.startsWith('jargao-no-fechamento')), jargao);
  }
  assert.ok(violacoesSkill(planta(SKILL, 'Para subir de nível, o planejamento', 'superpowers CONDUZ o planejamento')).includes('instrucao-ao-modelo-no-texto-do-usuario'));
  // o fechamento não despeja os 13 ids: só a linha opcional "se o usuário pedir a lista" os traz
  assert.match(fecha, /Só se o usuário pedir a lista: `trocar <item>`/);
  // MINOR-1: o doctor não precisa de `cd`
  assert.ok(violacoesSkill(planta(SKILL, 'Bash(cp:*), ', 'Bash(cp:*), Bash(cd:*), ')).includes('allowed-tools com cd'));
  assert.ok(violacoesSkill(planta(SKILL, 'então não precisa de `cd`:', 'então `cd "<raiz>"` antes:')).includes('cd-no-doctor'));
  // MINOR-5: comando para o usuário instalar plugin
  assert.ok(violacoesTrocar(`${TROCAR}\nRode claude plugin install gabarito-mestre@gabarito-mestre.\n`).includes('comando-de-instalar-plugin'));
  assert.ok(violacoesSkill(`${SKILL}\nclaude plugin add x\n`).includes('comando-de-instalar-plugin'));
});

test('trocar-raiz-literal', () => {
  // MINOR-2 (r2): trocar.md usa `<raiz>/` por extenso em todo comando que toca arquivo do projeto
  assert.deepEqual(violacoesRaizRelativa(TROCAR), []);
  for (const ruim of ['test -e .github/CODEOWNERS', "grep -c x .github/CODEOWNERS", 'mkdir -p .github', 'mkdir -p docs/fluxo/epics', 'cp -n a docs/fluxo/iniciativa.md', "node -e 'fs.writeFileSync(\".github/CODEOWNERS\", 1)'", 'test -e .harness/x.json']) {
    assert.ok(violacoesRaizRelativa(ruim).length > 0, ruim);
    assert.ok(violacoesTrocar(`${TROCAR}\n${ruim}\n`).some((x) => x.startsWith('raiz-relativa')), `trocar: ${ruim}`);
  }
  for (const bom of ['test -e "<raiz>/.github/CODEOWNERS"', 'mkdir -p "<raiz>/docs/fluxo/epics"', 'cp -n "${CLAUDE_PLUGIN_ROOT}/templates/fluxo/epic.md" "<raiz>/docs/fluxo/epics/EPIC-EXEMPLO.md"']) {
    assert.deepEqual(violacoesRaizRelativa(bom), [], bom);
  }
  // o procedimento de CODEOWNERS e o de `arquivos` citam a raiz
  assert.match(secao(TROCAR, 'codeowners'), /test -e "<raiz>\/\.github\/CODEOWNERS"/);
  assert.match(secao(TROCAR, 'iniciativa'), /mkdir -p "<raiz>\/docs\/fluxo\/epics"/);
});

// ────────────────────────────────────────────────────────────── MAJOR-2 (r2): o aviso de hooks git chega ao usuário

const INSTALAR = join(PLUGIN, 'scripts', 'instalar.sh');
/** O que a skill manda mostrar do stdout do instalador (SKILL.md, passo 1): a linha `── N criado(s)…`, a lista de `.novo` e as linhas `AVISO:`. */
function linhasQueASkillMostra(saida) {
  return saida.split('\n').filter((l) => /^── \d+ criado\(s\)/.test(l) || /^\s+novo\s+\S+\.novo\b/.test(l) || /^\s*AVISO:/.test(l));
}

test('skill-repassa-aviso-de-hooks-git-da-110', () => {
  // repo já instalado com o gate de versionamento da 1.1.x (sem --msg/--pre-push): `--atualizar` não instala os hooks e AVISA
  const raiz = novoDir('gm-skill-110-');
  G(raiz, ['init', '-q', '-b', 'main']);
  mkdirSync(join(raiz, 'tools', 'gabarito-gates', 'scripts'), { recursive: true });
  writeFileSync(join(raiz, 'tools', 'gabarito-gates', 'scripts', 'versionamento-check.mjs'), 'export const x = 1; // versionamento-check 1.1.x, sem o modo de hook\n');
  writeFileSync(join(raiz, 'AGENTS.md'), '# AGENTS antigo da 1.1.x\n');
  const r = spawnSync('bash', [INSTALAR, raiz, '--atualizar'], { encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const saida = r.stdout + r.stderr;
  const mostradas = linhasQueASkillMostra(saida);
  const aviso = mostradas.find((l) => /AVISO:/.test(l));
  assert.ok(aviso, `o AVISO está na saída que a skill manda mostrar:\n${mostradas.join('\n')}`);
  assert.match(aviso, /hooks git \(R20\) NÃO instalados/);
  assert.match(aviso, /versionamento-check\.mjs instalado é anterior/);
  assert.ok(mostradas.some((l) => /^── \d+ criado\(s\)/.test(l)), 'a linha-resumo aparece');
  assert.ok(mostradas.some((l) => /AGENTS\.md\.novo/.test(l)), 'a lista de .novo aparece');
  // a linha `Rode: …` que acompanha o aviso é comando para o usuário: a skill NÃO a repassa (e o filtro também não)
  assert.ok(/^\s+Rode: instalar\.sh/m.test(saida), 'premissa: o instalador imprime a linha "Rode:"');
  assert.equal(mostradas.some((l) => /Rode:/.test(l)), false);
  // o hook não foi gravado (o aviso é verdadeiro)
  assert.equal(existsSync(join(raiz, '.git', 'hooks', 'commit-msg')), false);
  // GM-14 T21: a renumeração R19–R21 → R30+ continua na saída do instalador, mas a linha `──` não é repassada e a skill não a diz (sem siglas)
  assert.match(saida, /R19–R21 agora são do harness[^\n]*R30\+/);
  assert.equal(mostradas.some((l) => /R19–R21/.test(l)), false);
  assert.doesNotMatch(SKILL, /R19|R21|R30/);
  // sem a cláusula na skill, o aviso se perde: caso plantado
  assert.ok(violacoesSkill(planta(SKILL, 'e cada linha que começa com `AVISO:`', '')).includes('repassa-saida-do-instalador'));
  assert.ok(violacoesSkill(planta(SKILL, 'não foram instalados', 'foram instalados')).includes('sem-aviso-hooks-git'));
  assert.ok(violacoesSkill(planta(SKILL, 'sem o comando que ela sugere', 'com o comando que ela sugere')).includes('aviso-com-comando'));
});

// ────────────────────────────────────────────────────────────── P9: o exemplo da skill passa pelo `gravar` real

const limpar = [];
const novoDir = (p = 'gm-skill-') => { const d = realpathSync(mkdtempSync(join(tmpdir(), p))); limpar.push(d); return d; };
process.on('exit', () => { for (const d of limpar) rmSync(d, { recursive: true, force: true }); });
const quando = (dia) => ({ GIT_AUTHOR_DATE: `${dia}T12:00:00Z`, GIT_COMMITTER_DATE: `${dia}T12:00:00Z` });
const G = (dir, args, env = {}) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], {
  cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', ...env }, stdio: ['ignore', 'pipe', 'pipe'],
});
function montarRepo(dir) {
  G(dir, ['init', '-q', '-b', 'main']);
  G(dir, ['add', '-A']);
  G(dir, ['commit', '-q', '--allow-empty', '-m', 'init'], quando('2025-01-01'));
  const bare = novoDir('gm-skill-bare-');
  G(bare, ['init', '-q', '--bare', '-b', 'main']);
  G(dir, ['remote', 'add', 'origin', bare]);
  G(dir, ['push', '-q', 'origin', 'main']);
  G(dir, ['remote', 'set-head', 'origin', 'main']);
  return dir;
}
let n = 0;
function mergear(dir, base, data) {
  n += 1;
  G(dir, ['checkout', '-q', '-b', `f${n}`, base]);
  writeFileSync(join(dir, `f${n}.txt`), 'x');
  G(dir, ['add', '-A']);
  G(dir, ['commit', '-q', '-m', `feat: f${n}`], quando(data));
  G(dir, ['checkout', '-q', base]);
  G(dir, ['merge', '-q', '--no-ff', '-m', `Merge f${n}`, `f${n}`], quando(data));
  G(dir, ['push', '-q', 'origin', base]);
}
const HOJE = '2025-06-30';
const CLICKUP = 'claude.ai ClickUp: https://mcp.clickup.com/mcp - ✔ Connected\n';
const SEM_MCP = 'No MCP servers configured.\n';
const rodarCom = (claude) => (cmd, args, opts) => (cmd === 'claude' ? { rc: 0, stdout: claude, stderr: '', motivo: null } : rodarReal(cmd, args, opts));

/** O bloco ```json do `## Fluxo`, como objeto. */
function exemploDaSkill(texto = SKILL) {
  const m = /```json\n([\s\S]*?)\n\s*```/.exec(secao(texto, 'Fluxo'));
  assert.ok(m, 'a skill traz um exemplo ```json de respostas no ## Fluxo');
  return JSON.parse(m[1]);
}

/** Passa o exemplo (com `_previa` trocada pelos `itens` reais) pelo `gravar` real, em dry-run. Condicionais que o exemplo não traz usam o default. */
function gravarExemplo(raiz, exemplo, claude) {
  const rodar = rodarCom(claude);
  const fatos = coletarFatos(raiz, { rodar, hoje: HOJE });
  const itens = detectar(fatos);
  const resp = { ...exemplo };
  if ('_previa' in resp) resp._previa = JSON.parse(JSON.stringify(itens));
  const ids = perguntas(itens, fatos.configExistente).map((p) => p.id);
  for (const k of Object.keys(resp)) if (k !== '_previa' && !ids.includes(k)) delete resp[k]; // o exemplo ilustra 1 condicional; outro repo tem outras
  for (const id of ids) if (!(id in resp)) resp[id] = perguntas(itens, fatos.configExistente).find((p) => p.id === id).default;
  const arq = join(novoDir('gm-skill-resp-'), 'respostas.json');
  writeFileSync(arq, JSON.stringify(resp));
  return gravar(raiz, arq, { rodar, hoje: HOJE, fuso: 'UTC', dryRun: true });
}

function repoVersionamentoAmbiguo() {
  const raiz = novoDir();
  writeFileSync(join(raiz, 'package.json'), '{"name":"x"}');
  mkdirSync(join(raiz, '.github', 'workflows'), { recursive: true });
  writeFileSync(join(raiz, '.github', 'workflows', 'd.yml'), 'name: deploy-producao\non:\n  push:\n    branches: [main]\njobs:\n  d:\n    environment: producao\n');
  montarRepo(raiz);
  G(raiz, ['checkout', '-q', '-b', 'staging', 'main']);
  G(raiz, ['push', '-q', 'origin', 'staging']);
  mergear(raiz, 'main', '2025-06-10');
  for (const d of ['2025-06-05', '2025-06-12', '2025-06-20']) mergear(raiz, 'staging', d);
  return raiz;
}

test('skill-exemplo-respostas-aceito-pelo-gravar', () => {
  // (1) 1 pergunta condicional (versionamento ambíguo): o exemplo, como está, é aceito pelo gravar real
  const raiz = repoVersionamentoAmbiguo();
  const ex = exemploDaSkill();
  assert.ok('_previa' in ex, 'o exemplo traz `_previa`');
  const r = gravarExemplo(raiz, ex, CLICKUP);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.dryRun, true, 'dry-run: nada gravado');
  // no repo do exemplo, as chaves do exemplo são exatamente as perguntas (sem chave a mais nem a menos)
  const ps = perguntas(detectar(coletarFatos(raiz, { rodar: rodarCom(CLICKUP), hoje: HOJE })), null);
  assert.deepEqual(Object.keys(ex).filter((k) => k !== '_previa').sort(), ps.map((p) => p.id).sort());
  // (2) fixture de 5 perguntas (monorepo com duas produções): as 3 fixas do exemplo + defaults das 2 condicionais
  const mono = novoDir();
  cpSync(join(AQUI, 'fixtures', 'onboarding', 'monorepo'), mono, { recursive: true });
  // REQ-ONB-1: o planejamento não é pergunta; a 5ª vaga é o `ambientes` com duas produções
  mkdirSync(join(mono, '.github', 'workflows'), { recursive: true });
  for (const [nome, env] of [['a', 'production'], ['b', 'prod-eu']]) writeFileSync(join(mono, '.github', 'workflows', `${nome}.yml`), `name: ${nome}\non: push\njobs:\n  j:\n    environment: ${env}\n`);
  montarRepo(mono);
  const r5 = gravarExemplo(mono, ex, SEM_MCP);
  assert.equal(r5.ok, true, JSON.stringify(r5));
  const n5 = perguntas(detectar(coletarFatos(mono, { rodar: rodarCom(SEM_MCP), hoje: HOJE })), null).length;
  assert.equal(n5, 5, 'fixture de 5 perguntas');
  // (3) o exemplo é o do contrato: a autonomia é uma das 3 respostas em texto (nunca booleano nem "não")
  assert.ok(['espera', 'trabalha', 'publica'].includes(ex.autonomia));
  assert.equal(typeof ex.politica, 'string');
});

test('skill-exemplo-recusado-quando-quebrado', () => {
  // o teste acima falharia sem estas garantias: exemplo com texto no lugar de booleano, ou sem `_previa`, é recusado pelo gravar real
  const raiz = repoVersionamentoAmbiguo();
  const ex = exemploDaSkill();
  const ruim = gravarExemplo(raiz, { ...ex, autonomia: 'não' }, CLICKUP);
  assert.deepEqual([ruim.ok, ruim.erro], [false, 'resposta_fora_das_opcoes']);
  const { _previa, ...semPrevia } = ex;
  const sem = gravarExemplo(raiz, semPrevia, CLICKUP);
  assert.deepEqual([sem.ok, sem.erro], [false, 'previa_ausente']);
});

// ────────────────────────────────────────────────────────────── GM-14 T21 (r4): onboarding para quem nunca programou

test('skill-previa-simples-padrao', () => {
  const passo3 = SKILL.split('\n').find((l) => /^3\. \*\*Prévia\.\*\*/.test(l));
  assert.ok(passo3?.includes('`previaSimples`'));
  assert.ok(violacoesSkill(planta(SKILL, 'mostre o campo `previa`', 'mostre o campo `previaSimples`')).includes('sem-previa-simples-padrao'), 'detalhes tem de mostrar `previa`');
  assert.ok(violacoesSkill(planta(SKILL, 'Mostre o campo `previaSimples`', 'Mostre o campo `previa`')).includes('sem-previa-simples-padrao'), 'o padrão é a simples');
  assert.ok(violacoesSkill(planta(SKILL, '"mostrar detalhes"', '"ver mais"')).includes('sem-previa-simples-padrao'));
  // o `detectar` real entrega os dois campos que a skill manda mostrar
  assert.match(SKILL, /\{ok, itens, perguntas, previaSimples, previa\}/);
});

test('skill-foco-depois-de-gravar', () => {
  const fluxo = secao(SKILL, 'Fluxo');
  assert.ok(fluxo.indexOf('onboarding.mjs" gravar') < fluxo.indexOf('onboarding.mjs" foco --root'), 'o foco vem depois do gravar');
  assert.ok(violacoesSkill(planta(SKILL, 'onboarding.mjs" foco --root', 'onboarding.mjs" detectar --root')).includes('foco-fora-de-lugar'));
  // oferta antes do gravar (foco trocado de posição com o gravar) cai
  const trocado = SKILL.replace('onboarding.mjs" gravar', 'onboarding.mjs" GRAVAR').replace('onboarding.mjs" foco --root', 'onboarding.mjs" gravar --root').replace('onboarding.mjs" GRAVAR', 'onboarding.mjs" foco --root');
  assert.ok(violacoesSkill(trocado).includes('foco-fora-de-lugar'));
  assert.ok(violacoesSkill(planta(SKILL, 'fora do teto de perguntas', 'dentro do teto de perguntas')).includes('ofertas-dentro-do-teto'));
  assert.ok(violacoesSkill(planta(SKILL, '`--sim` no fim', '`--ok` no fim')).includes('foco-sem-sim'));
});

test('skill-foco-casa-a-oferta-real', () => {
  // MAJOR-1 (r1 da T21): a skill descreve a saída do `ofertaFoco`; o texto cruza com o produtor (spec REQ-ONB-2: "sim / não, obrigado; default não")
  const o = ofertaFoco(novoDir('gm-skill-foco-'));
  assert.deepEqual(o.opcoes, ['sim', 'não, obrigado']);
  assert.equal(o.default, 'não, obrigado');
  const outra = o.opcoes.find((x) => x !== o.default);
  const frase = `com \`${o.default}\` (o \`default\`) em 1º e \`${outra}\` em 2º, para o Enter confirmar o padrão`;
  assert.ok(SKILL.includes(frase), 'a skill diz a ordem e o padrão que o ofertaFoco devolve');
  assert.deepEqual(violacoesSkill(SKILL).filter((x) => x.startsWith('foco-ordem')), []);
  assert.ok(violacoesSkill(planta(SKILL, ', para o Enter confirmar o padrão', '')).includes('foco-ordem-padrao-fora-da-oferta'), 'R6: sem a marca do padrão cai');
  assert.ok(violacoesSkill(planta(SKILL, 'com `não, obrigado` (o `default`) em 1º e `sim` em 2º', 'com `sim` em 1º e `não, obrigado` (o `default`) em 2º')).includes('foco-ordem-padrao-fora-da-oferta'), 'sim em 1º cai');
  assert.ok(violacoesSkill(planta(SKILL, 'com `não, obrigado` (o `default`) em 1º', 'com `sim` (o `default`) em 1º')).includes('foco-ordem-padrao-fora-da-oferta'), 'padrão "sim" cai');
});

test('skill-janela-so-na-instalacao', () => {
  // GM-34 T3 (REQ-TOK-1): a janela de 1M é passo da instalação e do --atualizar; mostra a prévia (sem --sim) antes de gravar; nunca em `Trocar um item`
  const fluxo = secao(SKILL, 'Fluxo');
  const trocar = secao(SKILL, 'Trocar um item');
  const iPrevia = fluxo.indexOf('onboarding.mjs" janela --root "<raiz>"`');
  const iSim = fluxo.indexOf('`--sim` no fim', iPrevia);
  assert.ok(iPrevia > fluxo.indexOf('onboarding.mjs" gravar'), 'a janela vem depois do gravar');
  assert.ok(iPrevia >= 0 && iSim > iPrevia, 'a prévia (só lê) vem antes do --sim');
  const linha = fluxo.split('\n').find((l) => l.includes('onboarding.mjs" janela --root')) ?? '';
  assert.match(linha, /só na instalação e no `--atualizar`, nunca em `Trocar um item`/);
  assert.match(linha, /sem `AskUserQuestion` \(headless\), nenhuma/);
  assert.match(linha, /mostre o `texto`/);
  assert.match(linha, /`gitAdd`/);
  assert.equal(trocar.includes('janela --root'), false, 'o Trocar um item não roda a janela');
  assert.equal(TROCAR.includes('janela --root'), false, 'nem o trocar.md');
  assert.ok(SKILL.split('\n').length <= 141, 'no limite de linhas');
  assert.deepEqual(violacoesSkill(SKILL), []);
  // plantado: sem a regra da instalação, a janela no trocar, a janela antes do gravar e sem o --sim caem
  assert.ok(violacoesSkill(planta(SKILL, 'só na instalação e no `--atualizar`, nunca em `Trocar um item`', 'sempre')).includes('janela-sem-regra-da-instalacao'));
  assert.ok(violacoesSkill(planta(SKILL, '- `<item>` está nas `perguntas`:', '- rode `onboarding.mjs" janela --root` para `<item>` nas `perguntas`:')).includes('janela-no-trocar'));
  const antes = SKILL.replace('onboarding.mjs" gravar', 'onboarding.mjs" GRAVAR').replace('onboarding.mjs" janela --root', 'onboarding.mjs" gravar --root').replace('onboarding.mjs" GRAVAR', 'onboarding.mjs" janela --root');
  assert.ok(violacoesSkill(antes).includes('janela-antes-do-gravar'));
  assert.ok(violacoesSkill(planta(SKILL, 'rode o mesmo comando com `--sim` no fim, mostre `frase` e `gitAdd`', 'rode o comando, mostre `frase` e `gitAdd`')).includes('janela-sem-sim'));
});

test('skill-ofertas-sem-headless', () => {
  // MAJOR-2 (r1 da T21): consentimento não tem default; headless não faz oferta nenhuma
  assert.ok(violacoesSkill(planta(SKILL, '; sem `AskUserQuestion` (headless), nenhuma: consentimento não tem default', '')).includes('ofertas-sem-headless-nenhuma'), 'R7');
  assert.ok(violacoesSkill(planta(SKILL, 'headless), nenhuma:', 'headless), uma só:')).includes('ofertas-sem-headless-nenhuma'));
  assert.deepEqual(violacoesSkill(SKILL).filter((x) => x.startsWith('ofertas-sem')), []);
});

test('skill-local-depois-do-foco', () => {
  const fluxo = secao(SKILL, 'Fluxo');
  assert.ok(fluxo.indexOf('onboarding.mjs" foco --root') < fluxo.indexOf('onboarding.mjs" painel --root'), 'o local vem depois do foco');
  assert.ok(violacoesSkill(planta(SKILL, 'onboarding.mjs" painel --root', 'onboarding.mjs" detectar --root')).includes('local-fora-de-lugar'));
  const trocado = SKILL.replace('onboarding.mjs" foco --root', 'onboarding.mjs" FOCO').replace('onboarding.mjs" painel --root', 'onboarding.mjs" foco --root').replace('onboarding.mjs" FOCO', 'onboarding.mjs" painel --root');
  assert.ok(violacoesSkill(trocado).includes('local-fora-de-lugar'));
  assert.ok(violacoesSkill(planta(SKILL, '`--local lateral` ou `--local acima`', '`--local meio`')).includes('local-sem-valores'));
  // o fechamento diz o local e o limite, em um só local
  assert.ok(violacoesSkill(planta(SKILL, LIMITE, 'fica ao lado em tela cheia')).includes('fechamento-sem-limite'));
  assert.ok(violacoesSkill(planta(SKILL, 'um só por vez', 'dois ao mesmo tempo')).includes('fechamento-sem-um-so-local'));
});

test('skill-local-nos-dois-textos', () => {
  // 0 "ao lado" sozinho e 0 "acima" sozinho, em SKILL.md, trocar.md e no texto que o script oferece; só a frase do limite os solta
  assert.deepEqual(violacoesLocal(SKILL, 'SKILL'), []);
  assert.deepEqual(violacoesLocal(TROCAR, 'TROCAR'), []);
  assert.deepEqual(violacoesLocal(ofertaLocal(novoDir('gm-skill-local-')).texto, 'OFERTA'), []);
  for (const [nome, texto, f] of [['SKILL', SKILL, violacoesSkill], ['TROCAR', TROCAR, violacoesTrocar]]) {
    for (const ruim of ['o painel abre ao lado', 'Ao Lado em terminal largo', 'AO LADO', 'fica acima do prompt', 'Acima da conversa', 'ACIMA']) {
      assert.ok(f(`${texto}\n${ruim}\n`).some((x) => /sozinho/.test(x)), `${nome}: ${ruim}`);
    }
    for (const bom of ['ao lado da conversa', 'acima da linha de digitar', 'Ao lado da conversa']) assert.equal(f(`${texto}\n${bom}\n`).some((x) => /sozinho/.test(x)), false, bom);
  }
  // a frase do limite é a única exceção, e só inteira
  assert.deepEqual(violacoesLocal(`x ${LIMITE} y`, 'T'), []);
  assert.ok(violacoesLocal('x a plataforma só o põe sozinho com 144 colunas ou mais (ao lado em tela cheia) y', 'T').length > 0);
  assert.ok(violacoesLocal(`x ${LIMITE.replace('ao lado da conversa em tela cheia', 'ao lado em tela cheia')} y`, 'T').length > 0, 'frase alterada não é a exceção');
});

test('skill-sem-r19', () => {
  assert.doesNotMatch(SKILL, /\bR(19|2[01]|30)\b/);
  assert.doesNotMatch(SKILL, /como veio/);
  for (const ruim of ['As regras R19 a R21 agora são do harness.', 'passam a R30 em diante', 'Mostre como veio.', 'r21 saiu']) {
    const r = violacoesSkill(`${SKILL}\n${ruim}\n`);
    if (/r21/.test(ruim)) assert.equal(r.some((x) => x.startsWith('r19-ou-como-veio')), false, 'minúscula não é regra');
    else assert.ok(r.some((x) => x.startsWith('r19-ou-como-veio')), ruim);
  }
  // a regra de linguagem continua dando exemplo de sigla interna (R20), no texto para o modelo: só R19, R21 e R30 são vetados
  assert.match(SKILL, /sem siglas internas/);
});

test('trocar-painel-no-trocar-md', () => {
  const s = secao(TROCAR, 'painel');
  assert.match(s, /onboarding\.mjs" painel --root "<raiz>"/);
  assert.match(s, /--local <valor>/);
  assert.ok(s.includes(LIMITE), 'trocar.md painel diz o limite medido (144 colunas, acima da linha de digitar, qualquer largura a pedido)');
  assert.ok(violacoesTrocar(TROCAR.replace(/^## painel\b/m, '## xpainel')).includes('sem-secao: painel'));
  assert.ok(SKILL.includes('`painel`: leia'), 'a skill manda ler a seção painel do trocar.md');
});

test('skill-linha-de-digitar-nao-e-comando-para-colar', () => {
  assert.deepEqual(violacoesComuns('o painel fica acima da linha de digitar'), []);
  assert.ok(violacoesComuns('Digite isto na linha de digitar').some((x) => x.startsWith('comando-para-colar')), 'o verbo solto ainda é violação');
  assert.ok(violacoesComuns('acima da linha de digitar. Digite o comando').some((x) => x.startsWith('comando-para-colar')));
});

test('trocar-planejamento-ferramenta-gravada-sem-conector-volta-a-arquivos (REQ-ONB-1)', () => {
  const sec = TROCAR.slice(TROCAR.indexOf('## planejamento'), TROCAR.indexOf('## orquestracao'));
  assert.match(sec, /a 1ª é sempre "no próprio repositório"/, 'arquivos é a 1ª, mesmo com conector gravado');
  assert.match(sec, /ferramenta externa sem conector achado/, 'a gravada sem conector entra na lista');
  assert.match(sec, /nunca diga que o planejamento já está no repositório/, 'com ferramenta gravada, a skill não diz isso');
  assert.match(sec, /uma opção só \(nada externo gravado e nenhum conector achado\)/, 'só aí a skill diz que fica no repositório');
});
