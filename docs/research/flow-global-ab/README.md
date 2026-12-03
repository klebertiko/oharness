# Flow A/B: modelo de relatório

Estrutura que cada execução do runner (`scripts/flow_ab.py`, S8 #365) grava em `report.md`. **Este arquivo não traz número nenhum**: resultados só existem depois de uma execução real (S9 #366), com orçamento, corpus, margem δ e avaliador combinados antes, conforme [o plano de medição](../flow-global-measurement.md).

## Saída de cada execução
- `meta.json`: semente, braços, repetições, paráfrases, versão do preâmbulo, versão do app, tarefas, início.
- `results.jsonl`: uma linha por trial: tarefa, bloco, repetição, paráfrase, braço, posição no bloco, modelo, status, tokens, duração (relógio do runner e `elapsed_ms` do motor), retries de Gate, sucesso declarado contradito, `flow_mode` observado e se ele confirma o braço, erro.
- `report.md`: as seções abaixo.

## Seções do `report.md`
1. **Execução**: os campos do `meta.json`, total de trials, trials com erro e trials cujo braço o `flow_mode` não confirmou (devem ser 0).
2. **Guardas** por modelo e braço: retries de Gate, sucesso declarado contradito por Gate e runs que não terminaram em `complete`.
3. **Diferenças pareadas contra `off`**, por modelo e por paráfrase: para A e A+B, em tokens, duração, retries de Gate e sucesso contradito: n, média e IC 95% por bootstrap. Nunca agregado entre modelos.
4. **Proxies do humano (S10)**, quando a exportação de `GET /flow/ab/events` é passada em `--proxies`: tempo contínuo em foco, trocas de destino, interrupções por motivo e tempo até a primeira ação.

## Como ler
A regra de decisão (camada segue disponível ou recua) está no plano de medição e não é aplicada pelo runner. Um relatório em **modo seco** só prova que o pipeline roda: o cabeçalho diz isso e os números dele não são resultado.
