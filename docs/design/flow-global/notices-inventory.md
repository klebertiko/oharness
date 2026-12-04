# Inventário: avisos não bloqueantes (S6)

Escopo: o que a interface já mostra sem exigir uma ação imediata, e o que o Flow adiaria num resumo. Críticos (erro, aprovação, teto, parada) **nunca** entram no resumo — listados só para contraste.

Confirmado por busca em `frontend/src` (2026-12-03): **não há** `Notification`, `Audio`, `AudioContext`, `.play()` de mídia nem beep. O Flow **não** adiciona som nem notificação do sistema (spec §2).

## Não bloqueantes (candidatos ao resumo sob Flow)

| Superfície | Onde | Tom típico | Sob Flow |
| --- | --- | --- | --- |
| Toast `info` / `warn` | `components/ui/Toast.tsx` (`useToast`) | status / aviso | Adiar no chip; abrir depois |
| Aviso de fila (cheia / longa / sem provider) | `AgentStage` → `Notice` warn | aviso | Adiar |
| Fallback de provider | `ChatFallbackNotice` / `chatFallbackStore` | aviso | Adiar |
| Aviso de cópia / feedback leve | `MessageActions` (`role="status"`) | status | Pode adiar; hoje efêmero |
| Chips de runtime com motivo | `Transcript` (`RunChip` warn quando há `reason`) | aviso | Manter no transcript (é histórico da run, não toast) |

## Críticos — imediatos, fora do resumo

| Superfície | Onde | Por quê |
| --- | --- | --- |
| Toast `fault` | `Toast.tsx` (`role="alert"`) | Erro |
| `Notice` tone `fault` | `Notice.tsx` / AgentStage | Erro |
| Aprovação de ferramenta / Gate HITL | `Gate`, `ToolCard`, Notices de approval | Aprovação |
| Teto de tokens / `budget_exceeded` / `budgetWarning` | `Transcript`, `RunControls` | Orçamento |
| Parar / run stopped | `RunControls`, status na Transcript | Parada |
| Banner de limite de uso | `UsageLimitBanner` | Orçamento / assinatura |
| Erro de stream / harness | AgentStage Notices fault | Erro |

## Fora do inventário de “avisos”

- Indicador Flow / anúncio `aria-live` do interruptor (estado compartilhado, não aviso).
- Empty / Error states de página (`ErrorState`).
- Conteúdo da própria transcrição (passos, ferramentas, raciocínio).

## Regra operacional (S6)

Sob `data-flow="on"`, toasts não-fault e avisos de fila vão para o store de adiados; o chip `{n} avisos adiados` abre o painel por teclado; Esc fecha. Nada é descartado. Faults e a lista crítica acima seguem no mesmo lugar e peso de hoje.
