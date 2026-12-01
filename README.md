# turmas-ufsc

Catálogo de turmas da graduação da UFSC (horários, salas e professores de cada turma), para o app
Nossa UFSC. Fonte: o [Cadastro de Turmas](https://cagr.sistemas.ufsc.br/modules/comunidade/cadastroTurmas/index.xhtml)
público do CAGR, o mesmo que o MatrUFSC usa.

O app usa o catálogo para adicionar disciplinas já com horário ("Adicionar disciplina" busca por código,
nome ou professor) e, depois, para completar as disciplinas que vêm do Moodle na virada de semestre.

## Como funciona

1. **Semestres:** o corrente (pela data de Brasília: ago–dez = .2, fev–jul = .1, jan = .2 anterior) e o
   seguinte, se o CAGR já o oferece no select. Semestres especiais (YYYY3, YYYY4) ficam de fora.
2. **Coleta** (`src/lib/cagr.ts`): para cada semestre × campus, GET da página (sessão JSF), POST "Buscar"
   com semestre + campus e um POST do paginador (`formBusca:dataScroller1 = N`) por página de 50 turmas.
   Florianópolis tem ~110 páginas; tudo leva ~2,5 min.
3. **Parse** (`src/lib/parse.ts`): turmas `[Cancelada]` saem; `2.1330-3 / CCS-J006` vira 3 aulas de
   50 min na segunda (weekDay 1) a partir das 13:30, centro `CCS`, sala `J006` — o mesmo formato
   aula a aula que o app grava da grade do CAGR.
4. **Validação** (`src/lib/validate.ts`) antes de gravar ou enviar:
   - o número de linhas lidas bate com o total declarado ("N resultados foram encontrados");
   - no máximo 1% de linhas ilegíveis;
   - mínimo de turmas por campus (`src/campi.ts`), ≥ 50% delas com horário;
   - não encolher mais de 30% em relação ao snapshot anterior.

   Se falhar, aquele semestre × campus não é gravado nem enviado; os outros seguem e o processo sai com erro.
5. **Envio** ao Convex: `POST {CONVEX_SITE_URL}/ingest/course-catalog` (Bearer `INGEST_API_KEY`, que no
   Convex é a `INGEST_CATALOG_KEY`). `CONVEX_SITE_URL` aceita vários deployments separados por vírgula, e
   cada um é tratado à parte. O Convex guarda o hash do último envio de cada semestre × campus (`status`):
   - **igual ao da coleta:** nada é enviado (custa a leitura de 1 documento);
   - **igual ao do snapshot anterior:** só a diferença: `begin` com `baseHash`, `upsert` das turmas novas e
     alteradas e `commit` com as chaves que saíram (até 50);
   - **qualquer outro caso** (deployment novo, envio interrompido, formato mudou no servidor, muitas
     remoções): envio completo: `begin`, lotes `upsert` de 400 turmas e um `finalize` com a lista completa
     de chaves; o servidor só apaga as turmas que não estão na lista e recusa apagar mais da metade.

   O `begin` marca o hash como `pending:<syncId>` até o fim do envio: um envio que parou no meio vira
   envio completo na próxima vez, e só o dono do `syncId` grava (dois envios simultâneos não se
   misturam). Turma sem mudança não é regravada.
6. **Snapshot** em `data/<semestre>/<campus>.json` (uma turma por linha, para o diff mostrar o que mudou),
   gravado só depois do envio e só quando algo mudou.

## Uso

```bash
bun install
bun src/index.ts                     # corrente + próximo, 5 campi: coleta, valida, grava e envia
bun src/index.ts joinville           # um campus
bun src/index.ts --semestre 20271    # um semestre
bun src/index.ts --skip-db           # grava os snapshots, sem enviar
bun src/index.ts --dry-run           # só coleta e valida
bun test && bun run typecheck
```

## Onde roda

Os sites da UFSC recusam os runners do GitHub Actions (mesmo caso do cardápio e do calendário), então a
coleta roda no VPS: `ops/run.sh --agenda` num cron diário. Com `--agenda` o pipeline só coleta todo dia na
janela de matrícula e ajustes (15/02–31/03 e 15/07–05/09) e às segundas no resto do ano. O runner commita
os snapshots via deploy key. Envs em `/opt/secrets/turmas.env`: `CONVEX_SITE_URL` (dev,prod) e
`INGEST_API_KEY` (= `INGEST_CATALOG_KEY` do Convex). O GitHub Actions só roda os testes (`ci.yml`).
