# ADR 0073 — Demais caminhos sob o diretório de dados único

Status: aceita. Segue #409 / PR #446 (`resolve_data_dir`) e fecha #454.

## Contexto

O PR #446 unificou só `harness.db` e `secrets/`. Ainda restavam quatro resoluções próprias: banco da Forja (`~/.oharness`), token do sidecar (`%LOCALAPPDATA%/OHarness`), workspaces (`%LOCALAPPDATA%/OpenHarness/workspaces`) e `cli-runs` (`%LOCALAPPDATA%/OHarness/cli-runs`).

## Decisão

- Todos esses caminhos passam por `backend/data_dir.py`: `{data}/factory_intake.db`, `{data}/sidecar.token`, `{data}/workspaces`, `{data}/cli-runs`, respeitando `OH_DATA_DIR` e o identificador do app. `OH_WORKSPACES_HOME` continua a sobrescrever só a pasta de workspaces.
- Migração idempotente, só quando o destino ainda não existe: copia (nunca apaga o antigo), via arquivo/pasta temporária + `os.replace`. Arquivos sensíveis (banco da Forja) recebem a mesma restrição de dono usada no cofre (`restrict_to_current_user` / `0600`). O log registra o fato, sem o caminho (evita nome de usuário).
- **Token do sidecar: não migra.** Um token novo é gerado no local unificado; o arquivo antigo fica onde está. Copiar um segredo de autenticação entre pastas com ACLs diferentes é mais arriscado do que invalidar o token antigo no próximo arranque (UI e sidecar leem o caminho novo).
- A árvore `.oharness/forja` dentro de um projeto continua no projeto — não é dado do app.

## Consequências

Quem tinha dados só nos locais antigos os recupera na primeira abertura (exceto o token, que renova). Dois processos com um local antigo e um novo ao mesmo tempo não compartilham o token; isso é o pretendido após a unificação.
