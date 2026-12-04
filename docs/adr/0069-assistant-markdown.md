# ADR 0069 — Resposta do assistente em markdown, sem HTML

Status: Aceito (reversível) · 2026-11-12 · Issue #299 (paridade A10) · Follow-ups #484 · Código: `frontend/src/components/agent/AssistantMarkdown.tsx`, `frontend/src/components/agent/safeMarkdown.ts`

## Contexto
A resposta final e a resposta ao vivo no chat eram texto puro (`whitespace-pre-wrap`). O texto do modelo é dado não confiável. Transformar markdown em HTML abriria inclusão de script, esquema `javascript:` e imagem que faz pedido. Uma biblioteca de markdown pesa no bundle e, se aceitar HTML, reabre o mesmo buraco.

## Decisão
- Só a resposta do assistente (mensagem gravada e a região ao vivo) passa pelo renderizador. A mensagem da pessoa continua texto puro.
- O renderizador produz elementos React a partir de um subconjunto. Não interpreta HTML e não escreve HTML.
- O subconjunto é: parágrafos, quebra de linha, título ATX como parágrafo em `font-medium` (a conversa já tem um único `h1`), código cercado e em linha com `t-code`, listas, ênfase, links e **tabelas GFM** (cabeçalho + separador de alinhamento + linhas; células só com o mesmo subconjunto em linha).
- Um link só existe quando o esquema, depois do parser de URL, é `http` ou `https`, e o host não é loopback, link-local, IP privado, `localhost` nem rótulo sem ponto. O elemento é sempre `<a target="_blank" rel="noopener noreferrer">`. No WebView do Tauri o frontend não ganha IPC de abrir URL: `on_new_window` no processo nativo abre no navegador do sistema só o que passa `is_catalog_link` ou `is_public_web_link` (esquema `http`/`https`, sem userinfo, host de domínio público com ponto, sem IP literal), com throttle de 1 por segundo, e responde sempre `Deny`. Qualquer outro esquema ou host bloqueado fica texto. Sintaxe de imagem nunca vira `img` (não há pedido): vira link seguro ou texto.
- Quando o rótulo do link difere do host de destino, o host aparece no `title`/`aria-description` e num texto pequeno ao lado do rótulo.
- A coluna segue em no máximo 68ch (`max-w-[68ch]` e `min-w-0`). O bloco de código quebra dentro dela; a tabela rola na horizontal (`overflow-x-auto`) em telas estreitas.
- No stream, blocos já fechados por linha em branco fora de fence são reutilizados (`parseAssistantMarkdownStable`); o resultado é o mesmo de um parse completo.
- Nenhuma dependência nova. O shell do Tauri já existia no crate (sidecar); o open no browser fica só no nativo.

## Por quê
O limite de segurança fica no tipo do elemento, não numa limpeza de tags feita depois. Sem parser de markdown de terceiros, o bundle não ganha um caminho de HTML ao lado. Tabelas entraram no #484 porque o subconjunto inicial (#299) as deixava como texto com `<br>`; o mesmo modelo seguro (dados → React, escape via nós de texto) cobre células sem HTML cru.

## Consequências
- HTML cru, link relativo e esquema que não seja `http`/`https` (ou host privado/loopback) aparecem como texto.
- Um bloco de código ainda aberto na resposta ao vivo já aparece como código, para o texto não alternar a cada token.
- Reverter é voltar o texto puro nas duas chamadas em `AgentStage.tsx`.

## Verificação
`AssistantMarkdown.test.tsx` (entrada hostil, `rel`, tabelas, hosts privados, hint de host, parse estável, `t-code`, 68ch, axe) e `AgentStage.markdown.test.tsx` (mensagem final e resposta ao vivo). Não verificado no app desktop reinstalado: este sandbox não instala o app. O vitest cobre o componente.
