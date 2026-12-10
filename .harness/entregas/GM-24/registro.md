# Registro de decisões — GM-24

## Aprovação da spec

- 6074272d-e7bb-4a74-93b2-1e8a88bb3e85:28 · spec docs/superpowers/specs/2026-12-09-gm24-aviso-update-design.md · sha256 f78dfde19a389d60c3a32eaa4151d205722bd05f59edc697624a420d91a4fa8f
- loop:32 · emenda #1 aplicada · spec docs/superpowers/specs/2026-12-09-gm24-aviso-update-design.md · sha256 f78dfde19a389d60c3a32eaa4151d205722bd05f59edc697624a420d91a4fa8f ⇒ 9fc326d55a561705616d16a6181c4cfc8ad55b4a7b6718c6e0165bc3ae1032f8
- loop:66 · emenda #2 aplicada · spec docs/superpowers/specs/2026-12-09-gm24-aviso-update-design.md · sha256 9fc326d55a561705616d16a6181c4cfc8ad55b4a7b6718c6e0165bc3ae1032f8 ⇒ b6609768203ca3a49d181c716618f40be3c2888bb25cf09f506948bbef230d6b
- sha256 atual da spec: b6609768203ca3a49d181c716618f40be3c2888bb25cf09f506948bbef230d6b (confere com a aprovação + 2 emendas aplicadas)

## Decisões da Sombra

- loop:30 · REQ-UPD-1 · APROVAR a emenda 1. A spec já põe na T2 o gates/package.json (só scripts.test*, com GABARITO_AVISO_UPDATE=0) (spec:296; REQ-UPD-1, spec:147). package.test.mjs:136 compara scripts.test por igualdade exata; o prefixo derruba esse teste e ele … · fontes: docs/superpowers/specs/2026-12-09-gm24-aviso-update-design.md:147, docs/superpowers/specs/2026-12-09-gm24-aviso-update-design.md:290, docs/superpowers/specs/2026-12-09-gm24-aviso-update-design.md:296, docs/superpowers/specs/2026-12-09-gm24-aviso-update-design.md:301, docs/superpowers/specs/2026-12-09-gm24-aviso-update-design.md:307-311, docs/superpowers/specs/2026-12-09-gm24-aviso-update-design.md:356, plugins/gabarito-mestre/gates/package.json:27-28, plugins/gabarito-mestre/gates/test/package.test.mjs:136, plugins/gabarito-mestre/gates/test/package.test.mjs:192
- loop:64 · REQ-UPD-3 · APROVAR a emenda 2. Cache vencido mas legível ainda mostra o aviso e dispara o refresh: D-24-2 (spec:48), abordagem A escolhida pelo dono (spec:59, 'a 1ª sessão depois de vencer ainda mostra o cache velho'), Objetivo 1 (spec:65, '≤ 24 h, ma… · fontes: docs/superpowers/specs/2026-12-09-gm24-aviso-update-design.md:46-49, docs/superpowers/specs/2026-12-09-gm24-aviso-update-design.md:59, docs/superpowers/specs/2026-12-09-gm24-aviso-update-design.md:65, docs/superpowers/specs/2026-12-09-gm24-aviso-update-design.md:187-188, docs/superpowers/plans/2026-12-09-gm24-aviso-update.md:169, docs/superpowers/plans/2026-12-09-gm24-aviso-update.md:221, docs/superpowers/plans/2026-12-09-gm24-aviso-update.md:226

## Emendas

- #1 · REQ-UPD-1 · task T2 · tecnica · aprovada por sombra · fato: Prefixo GABARITO_AVISO_UPDATE=0 em scripts.test de gates/package.json (escopo T2, spec UPD-1 m3) derruba package.test.mjs:136, que compara scripts.test por igualdade exata; o teste precisa mudar junto (:136, :192) · diff: --- .harness/entregas/GM-24/plano.json 2026-12-09 20:45:26 +++ .harness/entregas/GM-24/plano.json 2026-12-09 22:16:02 @@ -47,7 +47,8 @@ "plugins/gabarito-mestre/scripts/test/mod-test.sh", "plugins/gabarito-mestre/hooks/test/_comum.mjs", "pl…
- #2 · REQ-UPD-3 · task T3 · regra_negocio · aprovada por sombra · fato: spec:187 e plano:226 põem 'vencido' entre os casos de silêncio, contra spec:48 e spec:59 (decisão do dono, abordagem A: a 1ª sessão depois de vencer ainda mostra o cache velho e dispara o refresh) e plano:169 (T2: cache vencido segue avalia… · diff: --- docs/superpowers/specs/2026-12-09-gm24-aviso-update-design.md 2026-12-10 07:40:01 +++ docs/superpowers/specs/2026-12-09-gm24-aviso-update-design.md 2026-12-10 09:31:12 @@ -184,7 +184,7 @@ - Sem aviso, tudo fica byte a byte igual a hoje.…

## Liberações de teto

- nenhum

## Desvios

- nenhum

## Descobertas

- nenhum

## Aprendizados D

- nenhum

## Aprendizados M

- loop:4 · E · Spike que abre sessão claude (TUI ou -p) roda com DISABLE_AUTOUPDATER=1: a sessão do spike GM-24 T0 disparou o auto-updater nativo e trocou o binário do dono (2.1.340→2.1.341); config isolada não isola o binário · entra em: brief:implementador · sem medição
- loop:6 · E · Spike só marca CONFIRMADA/REFUTADA com evidência do COMPORTAMENTO perguntado, na ordem certa (ligar A antes de abrir B); medir só a chave/config ou parte dos hooks = INCONCLUSIVA, e toda INCONCLUSIVA vai ao backlog; relatório registra a var… · entra em: brief:implementador · sem medição
- loop:18 · E · Checagem de texto que corrige um número/limite no README confere TODAS as ocorrências (grep sem head -1, contagem igual a zero para o valor antigo), não só a 1ª; GM-24 T6 deixou ≤ 6.000 na tabela de camadas · entra em: brief:implementador · sem medição · gatilho: loop:17
- loop:45 · E · Desvio do implementador que cria ramo novo (fallback de import dinâmico, catch) entra no hand-back com o teste que mata a mutação do ramo; ramo de desvio sem teste = MAJOR (GM-24 T4: found true→false sobreviveu) · entra em: brief:implementador · sem medição · gatilho: loop:44
- loop:50 · E · Teste de função que resolve pasta pelo HOME troca o HOME do PROCESSO (os.homedir lê process.env.HOME), não só o env passado ao argumento; senão o teste lê o ~/.claude real e a mutação sobrevive (GM-24 T5 n3-b) · entra em: brief:implementador · sem medição · gatilho: loop:49
- loop:76 · E · Agente que entregou o hand-back mas segue 'waiting on background work' é parado (TaskStop) assim que o relatório chega; na GM-24 3 agentes antigos (2 da GM-23) seguiam vivos e o load chegou a ~110, derrubando entrega-cli e mod-test por time… · entra em: instantaneo · sem medição · gatilho: loop:75
