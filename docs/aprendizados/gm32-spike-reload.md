# GM-32: o mod chama `reload-plugins` (medição do spike)

Origem: spike de 23/12/2026 (T46, emenda 8). Ambiente: claude 2.1.354, TUI via pty, haiku, `--setting-sources project`, `--plugin-dir` descartável. Nada foi instalado.

Veredito: (a) CONFIRMADA 3/3, (b) CONFIRMADA 3/3 (controle 0/1), (c) PARCIAL: o mod segue vivo 3/3 e o store persiste 3/3, mas o estado de módulo NÃO zera (a hipótese "zera" foi REFUTADA 3/3 para troca só de skill).

- Comando no mod: `await $.command.run({ command: 'reload-plugins' })`. O nome foi aceito de primeira; lançou 0 de 3.
- Retorno: `{"text":"Reloaded: 1 plugin · 2 skills · 7 agents · 0 hooks · 1 plugin MCP server · 0 plugin LSP servers"}`.
- (b) O mod grava `skills/marca-v2/SKILL.md` no disco aos 15 s e chama o comando: nas 3 rodadas "2 skills", e `/marca-v2` digitado depois executou. Controle (grava, não chama): "Unknown command: /marca-v2. Did you mean /marca-v1?"; o debug só mostrou "Loaded 1 skills".
- (c) Mesmo id de instância e `starts=1` antes e depois; `turn.complete` disparou depois (41 s, 43 s, 64 s); o store `{n:1,feito:true}` foi lido depois do `run`. Debug: "hooks modules unchanged, kept as loaded" (o módulo do mod não é reavaliado).
- Efeito colateral medido em rodada anterior: mudar `.claude-plugin/plugin.json` no disco dispara o watcher do `--plugin-dir` ("plugin.json changed — reloaded"), que reavalia o módulo (estado zera, `session.start` dispara de novo, store persiste). Vem do watcher, não do `command.run`.

Não medido: plugin INSTALADO (aqui só origem inline), mudança de código do próprio mod via reload (o módulo "unchanged" indica que não recarrega), `hooks.json` alterado, versão mínima do engine, mais de 1 sessão por rodada, outro modelo.

## O que a T46 decidiu a partir disso

- O mod roda `reload-plugins` no fim normal de turno quando a versão instalada difere da carregada, sem task em voo, sem pouso pendente e fora de `-p`; 1 vez por versão instalada (marca `recarga:<versão>` no `$.store`, gravada antes do comando). Falha ⇒ aviso com `/reload-plugins`, sem nova tentativa nessa versão.
- Versão carregada = `.claude-plugin/plugin.json` da raiz que a sessão carregou; instalada = o `installed_plugins.json` do Claude, só para a pasta de cache da mesma raiz. Fora do cache (`--plugin-dir`) nada é comparado. Esta fonte é (b) presumida: não foi medida com plugin instalado de verdade; o aviso "atualizar o plugin" dos gates não serve (só vê a versão carregada).
- Limite que fica: o código do próprio mod (`mod/*.mjs`) não recarrega pelo reload; só numa sessão nova.
