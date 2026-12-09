# GM-23 — decisões do dono (2026-12-08)

Fonte: conversa da sessão 1c96dec8 (2026-12-08). [dono] = palavra do dono; [orq aceito] = proposta do orquestrador aceita pelo dono.

- D-23-1 [dono] Escopo: "Vamos atacar todas as issues registradas, o nosso goal vai ser o gabarito corrigido e rodando em prod". Issues abertas #39–#67 + PR #44 (#41).
- D-23-2 [dono] Autorização até prod: next ⇒ main, tag/release e plugin local, no molde da GM-21; qualquer vermelho ⇒ parar antes do merge.
- D-23-3 [orq aceito] Versão 2.5.0 (P1).
- D-23-4 [orq aceito] #39 itens 2 a 5 (guarda de navegador, agente cliente, feedback de uso, fronteira de módulos) viram issues próprias, fora da GM-23; a #39 fecha com o item 1 (P2 = b). REQ-LAC-1 a 4 saem da spec.
- D-23-5 [orq aceito] Segurança (P3), autorizadas todas: REQ-SEG-1 (#42, padrão de credencial em URL), REQ-ANL-1 (#52, heredoc na worktree do loop, se T0 = deny), REQ-MUT-1 opção (b) se a Sombra escolher S4 = b, REQ-TETO-4 (#40, orquestrador executa a parte com segredo). Condição: casos de ataque existentes seguem pegos, com review adversarial.
- D-23-6 [dono] Aprovação da spec delegada: "pode seguir, Sombra aprova a spec" (2026-12-08), após review adversarial (teto 2 rodadas).
- D-23-7 [dono] Defeitos achados no caminho entram direto na GM-23, sem abrir issue ("abrir issues pra que se somos nós mesmos que temos que corrigir?"). Entram: (A1) hook do /aprovar grava spec.aprovada sem plano.json, mas proxima/skill respondem plano_ausente e não dizem que gravou; (A2) painel pede aprovar a spec a cada edição, inclusive durante o review, e não sabe da delegação à Sombra.
