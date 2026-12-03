# Diagnóstico de Providers — `GET /providers/diagnostics` (R-PRV-07, #390)

Relatório estilo doctor, sem segredos, sem rede. Duas portas, uma função (`providers.diagnostics.build_report`): o endpoint HTTP e `oharness providers doctor [--json]`, que lê as conexões do diretório de dados e acrescenta só `schemaVersion` e `command` (schema em `backend/oharness/schema/providers-cli.schema.json`). A CLI sai com 1 se uma conexão habilitada tem `failureClass`; conexão desabilitada não conta. Follow-up: ligar a tela a este JSON.

```json
{
  "app": {"version": "0.1.0", "os": "Windows"},
  "connections": [{
    "id": "anthropic", "provider": "anthropic", "label": "Claude", "enabled": true,
    "credentialKind": "cli | api-key | none",
    "credentialOrigin": "cli | vault | none",
    "state": "ready | not-logged-in | not-installed | unavailable | error | configured | no-credential | disabled",
    "failureClass": "cli-signin | cli-missing | cli-unavailable | cli-error | credential-missing | null",
    "endpoint": "https://host[:port]/path  (sem userinfo, query ou fragmento; \"\" se vazio)",
    "cli": {"id": "claude|codex|cursor", "version": "2.1.4 | null", "path": "~/bin/claude | null"}
  }]
}
```

- `cli` só existe para `credentialKind=cli`; senão `null`.
- `path` tem o diretório do usuário trocado por `~`.
- Nunca aparecem: chave do cofre, e-mail da conta do probe, stderr/stdout cru de CLI, usuário local.
- O estado de CLI vem das mesmas sondas só de status de `GET /providers/clis`; conexões por chave não fazem chamada de rede (testar a chave continua sendo o probe).
- `failureClass` `cli-*` é o mesmo vocabulário fechado de `provider_failure` nas runs (#385 / R-PRV-03): o diagnóstico mapeia o *state* da sonda (`not-logged-in` → `cli-signin`, etc.).
- O HTTP cacheia o relatório por ~5 s no processo para não disparar até seis subprocessos de CLI por poll.

## Texto livre e endpoint

- `label`, `id`, `provider` e `defaultModel` (onde existirem) mascaram e-mails e caminhos com usuário no JSON e no texto.
- O endpoint sai como `esquema://host[:porta]/caminho`, sem userinfo, query, fragmento nem `;params`; host não imprimível ou longo demais → `""`; segmentos de caminho com aparência de segredo → `<redacted>`; caminho > 200 caracteres → `""`.
- A versão do relatório vem de `backend/version.py` (a mesma do app), sem carregar o app inteiro.
