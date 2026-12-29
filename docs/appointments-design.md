# Desenho: agendamento de avaliações (`appointments`)

Desenho aprovado em 2026-11-11, feito com o agente `api-architect` e revisado pelo dono do projeto. As decisões da seção 9 já estão incorporadas ao texto. Riscos ligados a este desenho estão no [`docs/audit.md`](audit.md) (riscos 26 a 49). Atualizado em 2026-11-11 depois da implementação e da revisão do PR B, em 2026-11-12 com o job de expiração do PR C (seção 4), em 2026-12-10 com o aceite que confirma o agendamento, da PR #50 (decisão 9), em 2026-12-11 com as decisões 10 a 14, da PR #51 (seção 11, que separa o que está no código do que é só decisão), em 2026-12-11 com a cópia do endereço do avaliador no agendamento, da PR #52 (seção 11), em 2026-12-11 e 2026-12-16 com a aprovação do vendedor, da PR #53 (seção 11), e em 2026-12-21 com o laudo, da PR #60 (decisão 15): onde o texto original divergiu do código, vale o que está aqui.

## Resumo

O comprador pede uma avaliação presencial de um anúncio ACTIVE com um avaliador verificado. Nesta versão, o vendedor aprova o pedido (`AWAITING_SELLER` → `REQUESTED`, decisão 11), o aceite do avaliador confirma o agendamento (`REQUESTED` → `ACCEPTED`, sem prazo e sem pagamento na plataforma, decisão 9) e o laudo do avaliador o conclui (`ACCEPTED` → `COMPLETED`, decisão 15). O fluxo final planejado segue com pagamento retido, laudo e liberação. Os valores são congelados na criação. O desenho depende de três garantias:

- **reserva dupla do horário do avaliador** barrada no banco (exclusion constraint);
- **ciclo de vida do anúncio** com regras (arquivar em vez de apagar, transições de status explícitas);
- **respostas por perfil**, em que o campo que o perfil não pode ver não existe nem no JSON nem no OpenAPI.

## 1. Escopo: três PRs

| PR / branch | Entra |
| --- | --- |
| **A. `feat/listing-lifecycle`** | `ARCHIVED` no enum do anúncio; `DELETE /listings/:id` arquiva; rotas `pause`, `activate` e `mark-sold` com máquina de estados; `status` sai do `PATCH`; `sellerId` e `status` saem da resposta pública; rotas do dono usam um DTO próprio com `status` |
| **B. `feat/appointments`** | Model `Appointment` e SQL das constraints, cálculo da comissão, máquina de estados, criar, listar, detalhar, aceitar, recusar, confirmar e cancelar, expiração preguiçosa nas ações, DTOs por perfil, comissão em `GET /inspectors/me`, gancho no anúncio |
| **C. `feat/appointment-expiry-job`** | `@nestjs/schedule` e job que expira os vencidos (desligável com `JOBS_ENABLED=false`) |

**Só declarado no PR B:** os estados `PAID`, `REPORT_SUBMITTED`, `DISPUTED` e `COMPLETED` existem no enum e na tabela de transições, mas nenhuma rota chega neles. Desde a PR #50, o mesmo vale para `AWAITING_PAYMENT` e a ação `CONFIRM`. Desde a PR #60, o envio do laudo chega em `COMPLETED`. `REFUNDED` não entra agora (acrescentar valor a enum é barato; remover é caro).

**Fica para depois**, em tabelas próprias com FK para `Appointment`: `Payment`, `CheckIn` (GPS com PostGIS; fora da versão de teste, decisão 13), disputa, no-show e histórico de eventos (`AppointmentEvent`). O laudo (`InspectionReport`) entrou na PR #60, sem o prazo de 48h, que era do caminho com aprovação do comprador.

## 2. Modelo de dados

### Listing (PR A)

- `ListingStatus` ganha `ARCHIVED`, que substitui a exclusão física e é **final**.
- Transições do anúncio:

| De | Ação (rota) | Para |
| --- | --- | --- |
| `ACTIVE` | `PAUSE` (`POST /listings/:id/pause`) | `PAUSED` |
| `ACTIVE` | `MARK_SOLD` (`POST /listings/:id/mark-sold`) | `SOLD` |
| `PAUSED` | `ACTIVATE` (`POST /listings/:id/activate`) | `ACTIVE` |
| `PAUSED` | `MARK_SOLD` | `SOLD` |
| `ACTIVE`, `PAUSED`, `SOLD` | `ARCHIVE` (`DELETE /listings/:id`) | `ARCHIVED` |
| `ARCHIVED` | nenhuma | — |

- Só o dono executa. Respostas: 404 se o anúncio não existe, 403 se não é do usuário, 409 se a transição não é permitida no status atual ou se outra requisição mudou o status no meio do caminho.
- A gravação usa `updateMany` com o status lido no `where`.
- `PATCH` em anúncio arquivado responde `409 "Anúncio arquivado não pode ser alterado"`.
- Anúncio arquivado não aparece em `GET /listings`, `GET /listings/:id`, `GET /listings/mine` nem `GET /listings/mine/:id`.
- **PR B:** `pause`, `mark-sold` e `DELETE` (arquivar) cancelam os agendamentos `AWAITING_SELLER`, `REQUESTED`, `ACCEPTED` e `AWAITING_PAYMENT` do anúncio, na mesma transação e depois do `UPDATE` do anúncio, com `endedBy = SELLER` (a ação é do vendedor; `SYSTEM` fica só para a expiração). Se houver agendamento `PAID`, respondem `409 "O anúncio tem avaliação paga em andamento; não é possível pausar, vender ou arquivar"` e nada muda (vale também para `PAUSED → SOLD/ARCHIVED`). Desde a PR #67, os avisos por e-mail de cancelamento entram na fila na mesma transação (seção 3).

### Appointment (PR B)

```prisma
enum AppointmentStatus {
  AWAITING_SELLER   // comprador pediu: aguardando o vendedor
  REQUESTED         // vendedor aprovou: aguardando o avaliador
  ACCEPTED          // avaliador aceitou: confirmado, sem prazo
  AWAITING_PAYMENT  // declarado (branch de pagamento)
  PAID              // declarado (branch de pagamento)
  REPORT_SUBMITTED  // declarado (caminho pago)
  DISPUTED          // declarado (branch de disputa)
  COMPLETED         // final: laudo enviado (PR #60)
  DECLINED          // final: o vendedor ou o avaliador recusou
  CANCELLED         // final
  EXPIRED           // final
}

enum AppointmentActor {
  BUYER
  SELLER
  INSPECTOR
  SYSTEM
}

model Appointment {
  id                   String            @id @default(uuid())
  listingId            String
  listing              Listing           @relation(fields: [listingId], references: [id], onDelete: Restrict)
  buyerId              String
  buyer                User              @relation("AppointmentBuyer", fields: [buyerId], references: [id], onDelete: Restrict)
  sellerId             String            // cópia de Listing.sellerId feita na criação
  seller               User              @relation("AppointmentSeller", fields: [sellerId], references: [id], onDelete: Restrict)
  inspectorUserId      String            // User.id do avaliador (não o id do perfil)
  inspector            User              @relation("AppointmentInspector", fields: [inspectorUserId], references: [id], onDelete: Restrict)
  status               AppointmentStatus @default(AWAITING_SELLER)
  startsAt             DateTime          @db.Timestamptz(3)
  endsAt               DateTime          @db.Timestamptz(3)
  expiresAt            DateTime?         @db.Timestamptz(3)
  meetingAddress       String?           // cópia do endereço do avaliador, feita no pedido (PR #52)
  meetingNeighborhood  String?           // PR #52: as três juntas ou nenhuma (Appointment_meeting_area_chk)
  meetingCity          String?
  meetingState         String?
  priceCents           Int               // congelado = InspectorProfile.basePriceCents
  platformFeeBps       Int               // congelado = PLATFORM_FEE_BPS
  platformFeeCents     Int
  inspectorPayoutCents Int
  sellerAcceptedAt     DateTime?         @db.Timestamptz(3) // aprovação do vendedor (PR #53)
  acceptedAt           DateTime?         @db.Timestamptz(3)
  confirmedAt          DateTime?         @db.Timestamptz(3)
  endedAt              DateTime?         @db.Timestamptz(3)
  endedBy              AppointmentActor?
  createdAt            DateTime          @default(now()) @db.Timestamptz(3)
  updatedAt            DateTime          @updatedAt @db.Timestamptz(3)

  // Constraints fora do Prisma (EXCLUDE, índice único parcial, CHECKs):
  // ver prisma/migrations/<ts>_add_appointments/migration.sql
  // (o índice do trio em aberto e o CHECK de expiresAt, na <ts>_seller_approval)
  @@index([buyerId, createdAt])
  @@index([sellerId, createdAt])
  @@index([inspectorUserId, startsAt])
  @@index([listingId, status])
  @@index([status, expiresAt])
}
```

- `User` ganha `buyerAppointments`, `sellerAppointments` e `inspectorAppointments`.
- Colunas novas em `Timestamptz` (as atuais são `TIMESTAMP(3)` sem fuso). A entrada exige ISO 8601 com `Z` ou offset.
- `inspectorUserId` guarda `User.id`: as três partes são ids de usuário, o que simplifica `assertParticipant`, CHECKs e a exclusion. A API recebe `inspectorProfileId` (o `id` de `GET /inspectors`) e o service resolve o usuário.
- `endsAt = startsAt + APPOINTMENT_DURATION_MINUTES` (fixo, padrão 60), calculado pelo servidor. A coluna permite duração por avaliador no futuro sem mudar a constraint.

### SQL acrescentado à migration

Criar com `npx prisma migrate dev --create-only`, colar no fim do `migration.sql` e depois aplicar.

```sql
-- Exclusion constraint com igualdade em TEXT precisa do btree_gist
-- (disponível na imagem postgis/postgis:16-3.4, versão 1.7; confiável desde o PG13)
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- Risco 9: o mesmo avaliador não pode ter dois horários ocupados sobrepostos
ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_inspector_slot_excl"
  EXCLUDE USING gist (
    "inspectorUserId" WITH =,
    tstzrange("startsAt", "endsAt", '[)') WITH &&
  ) WHERE ("status" IN ('ACCEPTED', 'AWAITING_PAYMENT', 'PAID'));

-- Sem duplicado em andamento (mesmo comprador, anúncio e avaliador)
CREATE UNIQUE INDEX "Appointment_open_triplet_key"
  ON "Appointment" ("buyerId", "listingId", "inspectorUserId")
  WHERE ("status" IN ('REQUESTED', 'ACCEPTED', 'AWAITING_PAYMENT', 'PAID', 'REPORT_SUBMITTED', 'DISPUTED'));

ALTER TABLE "Appointment"
  ADD CONSTRAINT "Appointment_distinct_parties_chk"
    CHECK ("buyerId" <> "sellerId" AND "inspectorUserId" <> "buyerId" AND "inspectorUserId" <> "sellerId"),
  ADD CONSTRAINT "Appointment_slot_chk"
    CHECK ("endsAt" > "startsAt"),
  ADD CONSTRAINT "Appointment_money_chk"
    CHECK ("priceCents" > 0
       AND "platformFeeBps" BETWEEN 0 AND 10000
       AND "platformFeeCents" >= 0
       AND "inspectorPayoutCents" >= 0
       AND "platformFeeCents" + "inspectorPayoutCents" = "priceCents"),
  ADD CONSTRAINT "Appointment_expires_chk"
    CHECK ("status" NOT IN ('REQUESTED', 'ACCEPTED', 'AWAITING_PAYMENT') OR "expiresAt" IS NOT NULL),
  ADD CONSTRAINT "Appointment_ended_chk"
    CHECK (("status" IN ('DECLINED', 'CANCELLED', 'EXPIRED')) = ("endedBy" IS NOT NULL)),
  ADD CONSTRAINT "Appointment_address_chk"
    CHECK ("status" NOT IN ('AWAITING_PAYMENT', 'PAID') OR "meetingAddress" IS NOT NULL);
```

**PR #50:** a migration `20261210230000_accepted_without_deadline` trocou o `Appointment_expires_chk` do bloco acima: `REQUESTED` e `AWAITING_PAYMENT` exigem `expiresAt` preenchido, e `ACCEPTED` exige `expiresAt` nulo (os `ACCEPTED` existentes tiveram o prazo zerado). A exclusion constraint não mudou.

**PR #52:** a migration `20261211170633_add_appointment_meeting_area` acrescentou `meetingNeighborhood`, `meetingCity` e `meetingState` (TEXT, anuláveis) e o CHECK `Appointment_meeting_area_chk`: as três preenchidas ou nenhuma (`num_nonnulls(...) IN (0, 3)`). Os agendamentos criados antes da PR #52 ficam com as três nulas, e o `meetingAddress` deles não muda: nulo, exceto nos confirmados antes da PR #50, que guardam o endereço digitado na confirmação.

**PR #53:** duas migrations. A `20261211210852_add_awaiting_seller_status` só acrescenta `AWAITING_SELLER` ao enum, antes de `REQUESTED` (o valor novo de um enum não pode ser usado na mesma transação que o cria). A `20261211210952_seller_approval` cria `sellerAcceptedAt`, troca o padrão de `status` para `AWAITING_SELLER` e inclui o estado novo no `Appointment_open_triplet_key` e no `Appointment_expires_chk` (exige `expiresAt`), criando cada um com nome provisório antes de remover o antigo. Ela tem vários comandos: aplicar com a API parada (risco 26 do `docs/audit.md`). A exclusion constraint não mudou. Os agendamentos que já estavam em `REQUESTED` seguem para o avaliador sem aprovação do vendedor.

**PR #60:** a migration `20261221115721_add_inspection_report` cria os enums `InspectionItem` e `InspectionResult`, as tabelas `InspectionReport` (uma por agendamento) e `InspectionReportItem` (chave `reportId` + `item`) e três CHECKs, que ficam só no SQL: `InspectionReport_conclusion_chk` (parecer de 20 a 2000 caracteres), `InspectionReportItem_note_required_chk` (observação obrigatória fora de `OK`) e `InspectionReportItem_note_chk` (observação nula, ou não vazia e de até 500). Ela tem vários comandos: aplicar com a API parada (risco 26 do `docs/audit.md`).

**Estados que ocupam o horário:** `ACCEPTED`, `AWAITING_PAYMENT` e `PAID`. `AWAITING_SELLER` e `REQUESTED` não ocupam (senão qualquer comprador travaria a agenda do avaliador só pedindo). `COMPLETED` também não ocupa: o laudo é aceito com `agora >= startsAt`, então um envio antes do `endsAt` libera o resto do horário, e um pedido sobreposto em `REQUESTED`, que comece depois do envio, pode ser aceito. Na criação há só uma checagem branda (409); a garantia é a constraint, aplicada no aceite. `ACCEPTED` e `PAID` ocupam o horário **sem prazo** (constante `PERMANENT_SLOT_STATUSES`): nunca são expirados nem tratados como livres, mesmo com `expiresAt` preenchido. Dos estados que ocupam o horário, só `AWAITING_PAYMENT` pode vencer (constante `EXPIRING_SLOT_STATUSES`). `AWAITING_SELLER` e `REQUESTED` também vencem, mas não ocupam horário; a lista completa dos que vencem é `EXPIRABLE_STATUSES` (seção 4).

### Verificado no PR B (2026-11-11, Prisma 7.10.1 com `@prisma/adapter-pg`)

1. **Drift:** o Prisma ignora a exclusion constraint, o índice único parcial e os CHECKs. Com o model real, `migrate dev --create-only` depois da migration gera migration vazia, `migrate diff` (banco → schema) sai vazio e `migrate deploy` num banco vazio cria tudo. O plano B (trocar o índice parcial por outra exclusion) não foi necessário.
2. **Forma do erro 23P01:** chega como `PrismaClientKnownRequestError` com código genérico (`P2039` em query de model, `P2010` em raw) e o SQLSTATE em `meta.driverAdapterError.cause.originalCode` (sem `error.cause`). Fixture em `test/support/prisma-error-fixtures.ts`.
3. **Mapeamento do 23P01:** o service do aceite **não** captura o erro; o `AllExceptionsFilter` detecta com `isPgError(error, '23P01')` (defensivo: formato incompleto devolve `false`) e responde `409 "O agendamento mudou ou o horário não está mais disponível"`, sem logar. Outros SQLSTATE no mesmo formato (ex.: 23514, CHECK) continuam 500 e vão para o log, porque são bug. A mensagem é específica do agendamento porque hoje é a única exclusion constraint (risco 38).
4. **Pedido duplicado:** o 23505 do índice parcial chega como `P2002` com o nome do índice em `meta.driverAdapterError.cause.constraint.index`; o service o reconhece com `isUniqueViolationOn(error, APPOINTMENT_OPEN_TRIPLET_INDEX)`.

## 3. Máquina de estados

Arquivo `src/appointments/appointments.state-machine.ts`, só com funções puras (skill `state-machine-pattern`).

| De | Ação | Para | Condições extras (no service) |
| --- | --- | --- | --- |
| (nenhum) | `REQUEST` (`POST /appointments`) | `AWAITING_SELLER` | anúncio ACTIVE; avaliador `verified`; partes distintas; antecedência mínima; sem duplicado; preço mínimo; avaliador com endereço no perfil (PR #52); conta com o e-mail confirmado e dentro do limite de pedidos em 24 horas (PR #72); conta completa, com CPF, data de nascimento e celular confirmado (PR #76) |
| `AWAITING_SELLER` | `SELLER_ACCEPT` | `REQUESTED` | `expiresAt > agora`; grava `sellerAcceptedAt` e o prazo do avaliador |
| `AWAITING_SELLER` | `SELLER_DECLINE` | `DECLINED` | `expiresAt > agora` |
| `REQUESTED` | `ACCEPT` | `ACCEPTED` | `expiresAt > agora`; avaliador **continua** `verified`; EXCLUDE (horário) |
| `REQUESTED` | `DECLINE` | `DECLINED` | `expiresAt > agora` |
| `ACCEPTED` | `COMPLETE_WITH_REPORT` (`POST /appointments/:id/report`) | `COMPLETED` | `agora >= startsAt`; grava o laudo na mesma transação |
| `ACCEPTED` | `CONFIRM` _(declarado)_ | `AWAITING_PAYMENT` | `meetingAddress` e `expiresAt` preenchidos (CHECKs); lock do perfil |
| `AWAITING_SELLER`, `REQUESTED`, `ACCEPTED`, `AWAITING_PAYMENT` | `CANCEL` | `CANCELLED` | o vendedor não cancela em `AWAITING_SELLER` (409): ele recusa |
| `AWAITING_SELLER`, `REQUESTED`, `AWAITING_PAYMENT` | `EXPIRE` | `EXPIRED` | `expiresAt <= agora` |
| `AWAITING_PAYMENT` | `MARK_PAID` _(declarado)_ | `PAID` | webhook do provedor |
| `PAID` | `SUBMIT_REPORT` _(declarado)_ | `REPORT_SUBMITTED` | `agora >= startsAt` |
| `REPORT_SUBMITTED` | `APPROVE` _(declarado)_ | `COMPLETED` | nenhuma |
| `REPORT_SUBMITTED` | `OPEN_DISPUTE` _(declarado)_ | `DISPUTED` | dentro de 48h |
| `REPORT_SUBMITTED` | `AUTO_RELEASE` _(declarado)_ | `COMPLETED` | 48h sem resposta |

| Ação                   | BUYER | SELLER | INSPECTOR | SYSTEM |
| ---------------------- | ----- | ------ | --------- | ------ |
| `SELLER_ACCEPT`        | não   | sim    | não       | não    |
| `SELLER_DECLINE`       | não   | sim    | não       | não    |
| `ACCEPT`               | não   | não    | sim       | não    |
| `DECLINE`              | não   | não    | sim       | não    |
| `CONFIRM`              | não   | sim    | não       | não    |
| `CANCEL`               | sim   | sim    | sim       | não    |
| `COMPLETE_WITH_REPORT` | não   | não    | sim       | não    |
| `EXPIRE`               | não   | não    | não       | sim    |
| `MARK_PAID`            | não   | não    | não       | sim    |
| `SUBMIT_REPORT`        | não   | não    | sim       | não    |
| `APPROVE`              | sim   | não    | não       | não    |
| `OPEN_DISPUTE`         | sim   | não    | não       | não    |
| `AUTO_RELEASE`         | não   | não    | não       | sim    |

- O avaliador pode dar `CANCEL` em `REQUESTED` (efeito igual a recusar, mas vira `CANCELLED`); o front mostra "Recusar" nesse estado.
- `CANCEL` em `PAID` proibido até existir política de reembolso.
- Finais: `COMPLETED`, `DECLINED`, `CANCELLED`, `EXPIRED`. Chega-se a `COMPLETED` pelo laudo (`COMPLETE_WITH_REPORT`); o caminho pago declarado chega por `APPROVE` ou `AUTO_RELEASE`. `DISPUTED` fica sem saída até a branch de disputa (resolução por ADMIN).
- `endedBy`: quem cancelou (`BUYER`, `SELLER` ou `INSPECTOR`); `INSPECTOR` em `DECLINE`; `SELLER` em `SELLER_DECLINE` e quando o cancelamento vem da transição do anúncio; `SYSTEM` só em `EXPIRE`.
- Sem campo de motivo na recusa ou no cancelamento. Sem remarcação: cancela e pede de novo.
- A resposta traz `availableActions` (ações com rota que `decide()` permite ao papel de quem chama no estado atual). O `CONFIRM`, sem rota, continua no enum do contrato, que só cresce, mas nunca aparece na lista. A lista olha só o estado: `COMPLETE_WITH_REPORT` aparece ao avaliador em todo `ACCEPTED`, inclusive antes do `startsAt`, quando a rota responde 409 `REPORT_TOO_EARLY`.

**Ordem das checagens em cada ação:**

1. `assertParticipant`: não existe ou não participa → `404 "Agendamento não encontrado"`.
2. `decide()`: papel sem permissão → `403 "Você não pode <ação> este agendamento"`; estado errado → `409 "Ação não permitida no estado atual"`.
3. Prazo vencido (`expiresAt <= agora`): grava `EXPIRED` e responde `409 "O prazo para esta ação expirou"`. **A gravação do `EXPIRED` precisa ser confirmada antes do 409**: ela e os avisos por e-mail entram numa transação própria (`expireAndNotify`, a mesma função do job), que termina antes de a exceção ser lançada.
4. Gravação com `updateMany({ where: { id, status: atual, expiresAt: { gt: agora } } })`; o filtro de `expiresAt` só entra nos estados que vencem. `count === 0` → `409 "O agendamento mudou de estado; recarregue e tente novamente"` (sem consulta de apoio: o 404 já foi decidido no passo 1). 23P01 no aceite → sobe para o filtro global: `409 "O agendamento mudou ou o horário não está mais disponível"`.

O `ACCEPT` roda numa transação: trava o perfil do avaliador (`SELECT 1 FROM "InspectorProfile" WHERE "userId" = ... FOR NO KEY UPDATE`, o modo mínimo que conflita consigo mesmo), para que dois aceites sobrepostos do mesmo avaliador entrem em fila e o perdedor receba o 23P01 em vez de um deadlock na checagem da exclusion constraint (risco 82 do `docs/audit.md`); confere `verified` no momento do aceite (`409 "Seu perfil de avaliador precisa estar verificado para aceitar"`), expira os `AWAITING_PAYMENT` vencidos do mesmo avaliador (nunca `ACCEPTED` nem `PAID`) e grava `ACCEPTED` com `expiresAt` nulo.

O envio do laudo (`COMPLETE_WITH_REPORT`) faz as checagens 1 e 2, depois o horário (`agora >= startsAt`, com o instante exato aceito; antes dele, 409 `REPORT_TOO_EARLY`) e só então abre a transação: primeiro o `updateMany` para `COMPLETED`, filtrado por `ACCEPTED` (`count === 0` → 409 `STATE_CHANGED`, sem inserir nada), depois o insert do laudo com os 4 itens. Sem o lock do perfil: `COMPLETED` fica fora da exclusion constraint. Não grava `endedAt` nem `endedBy`; o momento da conclusão é o `createdAt` do laudo, lido do `CLOCK`. O `verified` não é conferido de novo. A validação do corpo (400) acontece antes, no `ValidationPipe`, como nas outras rotas.

**Regra geral do lock do perfil:** toda escrita que coloca ou mantém uma linha no conjunto de `Appointment_inspector_slot_excl` (status `ACCEPTED`, `AWAITING_PAYMENT` ou `PAID`), seja entrando nele ou continuando nele com uma versão nova da linha, pega antes o lock do perfil do avaliador (`FOR NO KEY UPDATE`), como **primeira instrução da transação**. Quem travasse uma linha de `Appointment` antes e o perfil depois poderia fechar um ciclo de deadlock com o `ACCEPT`. O `ACCEPT` segue a regra, e a futura transição para `PAID` deve segui-la.

**Avisos por e-mail do resultado (PR #66):** o aviso entra na fila na mesma transação da mudança de estado, depois da gravação; quem agiu não recebe.

| Ação | Quem recebe | Só é enviado com |
| --- | --- | --- |
| Recusa do vendedor | comprador | `DECLINED` |
| Aceite do avaliador | comprador e vendedor | `ACCEPTED` e `startsAt` no futuro |
| Recusa do avaliador | comprador e vendedor | `DECLINED` |
| Envio do laudo | comprador | `COMPLETED` |

Um 409 não grava aviso, e uma falha na fila desfaz a mudança de estado. Um aviso com mais de 48 horas é descartado. O e-mail não traz nome de pessoa, rua, preço nem o conteúdo do laudo.

**Avisos de aprovação, cancelamento e vencimento (PR #67):** seguem as mesmas regras de fila.

| Mudança | Quem recebe | Só é enviado com |
| --- | --- | --- |
| Aprovação do vendedor | comprador (além do avaliador, como antes) | `REQUESTED` e prazo não vencido |
| Cancelamento (rota `cancel` ou transição do anúncio) | comprador; vendedor, se `sellerAcceptedAt` está preenchido; avaliador, se `acceptedAt` está preenchido; nunca quem cancelou | `CANCELLED` |
| Vencimento (job ou ação atrasada) | comprador; vendedor, se `sellerAcceptedAt` está preenchido; com `acceptedAt` preenchido (etapa de pagamento), ninguém; o avaliador, nunca | `EXPIRED` |

A regra dos destinatários é a função pura `endedNoticeRecipients` (`src/appointments/appointment-ended-recipients.ts`). Por ela, o avaliador com um pedido em `REQUESTED` não é avisado quando o pedido é cancelado. O `cancel` passou a gravar numa transação, sem o lock do perfil (`CANCELLED` fica fora da exclusion constraint). Na transição do anúncio e no vencimento, o `updateManyAndReturn` devolve só as linhas que aquela gravação mudou, sem leitura anterior, então duas instâncias não avisam duas vezes, e os avisos entram num `createMany` só. A limpeza dos `AWAITING_PAYMENT` dentro do aceite não avisa.

**Lembrete da avaliação (PR #68):** é o único aviso que não nasce de uma ação, e sim do relógio (o job está na seção 4).

- **Quem recebe:** o comprador, o vendedor e o avaliador.
- **Quando entra na fila:** o agendamento está `ACCEPTED`, o `startsAt` está no futuro e a no máximo 24 horas (`REMINDER_LEAD_HOURS`), a confirmação (`acceptedAt`) veio pelo menos 24 horas antes do `startsAt` (exatamente 24 horas conta) e ele ainda não tem lembrete.
- **Quando não entra:** confirmado com menos de 24 horas de antecedência, em qualquer outro estado ou com o horário já chegado.
- **Quando é descartado no envio:** o agendamento deixou de estar `ACCEPTED` ou o `startsAt` chegou (a mesma regra do aviso de confirmação), ou a mensagem tem mais de 48 horas.

O texto não diz "amanhã", porque um lembrete atrasado pode sair no próprio dia, e segue a privacidade dos outros avisos.

## 4. Expiração

Horários vêm de um relógio injetável (`CLOCK`), nunca do `now()` do banco.

| Estado             | `expiresAt`                          |
| ------------------ | ------------------------------------ |
| `AWAITING_SELLER`  | `min(pedido + 24h, startsAt)`        |
| `REQUESTED`        | `min(aprovação + 24h, startsAt)`     |
| `ACCEPTED`         | `null` (confirmado, não vence)       |
| `AWAITING_PAYMENT` | `min(confirmedAt + 30min, startsAt)` |
| `PAID`             | `null` (no-show depois)              |
| `REPORT_SUBMITTED` | `submittedAt + 48h` (depois)         |

- **Antecedência mínima:** `APPOINTMENT_MIN_NOTICE_HOURS`, padrão **48h** (decisão 12, PR #53). Horizonte máximo de 60 dias.
- **Estratégia:** preguiçosa nas ações (PR B) + job a cada minuto com uma única gravação condicional e idempotente (PR C, abaixo; desde a PR #67, um `updateManyAndReturn` numa transação com os avisos). O job só faz faxina; a correção vem do `where` com `expiresAt > agora`.
- **Regra única de vencimento:** estado em `EXPIRABLE_STATUSES` (`AWAITING_SELLER`, `REQUESTED`, `AWAITING_PAYMENT`, os mesmos de onde o `EXPIRE` sai na máquina de estados) **e** `expiresAt <= agora`. Fica nas funções puras de `src/appointments/appointment-deadlines.ts`: `isDue` (registro já lido), `dueWhere` (filtro do Prisma) e `expiredData` (`status: EXPIRED`, `endedBy: SYSTEM`, `endedAt: agora`). As ações, a limpeza do `ACCEPT` e o job usam essas funções; não reescreva a comparação. `dueWhere` lança `RangeError` se receber um estado fora de `EXPIRABLE_STATUSES` (ACCEPTED, PAID, posteriores, finais). O lado "ainda no prazo" (`expiresAt > agora`, no `write` das ações e na checagem branda da criação) continua escrito no service; a regra única cobre o lado "vencido".
- **Horário ocupado por vencido:** dentro da transação do `ACCEPT`, antes do `updateMany`, expirar os agendamentos `AWAITING_PAYMENT` daquele avaliador que já venceram (nunca `ACCEPTED` nem `PAID`). Aqui a lista é passada explicitamente (`dueWhere(agora, EXPIRING_SLOT_STATUSES)`): só importa quem ocupa o horário, e `AWAITING_SELLER` ou `REQUESTED` de outros compradores não podem ser expirados por esse aceite. A checagem branda da criação considera `ACCEPTED` e `PAID` sempre ocupados e ignora `AWAITING_PAYMENT` com `expiresAt <= agora`.
- **Prazos** são calculados por `deadlineFor(status, entradaNoEstado, startsAt)` (`src/appointments/appointment-deadlines.ts`).
- **Leitura:** `GET` não aplica a expiração preguiçosa. Com o job ligado, um agendamento vencido aparece no estado antigo por no máximo cerca de um minuto (até a próxima execução); com `JOBS_ENABLED=false`, até alguém agir sobre ele (risco 37).
- **Pedidos concorrentes no mesmo horário:** quando o avaliador aceita um, os outros dão 409 se ele tentar aceitá-los e expiram sozinhos (sem recusa automática por enquanto).

### Job de expiração (PR C)

- **O que faz:** `AppointmentExpiryService.expireDue(agora)` (`src/appointments/appointment-expiry.service.ts`) grava `EXPIRED` em todos os agendamentos vencidos pela regra única (`AWAITING_SELLER`, `REQUESTED`, `AWAITING_PAYMENT` com `expiresAt <= agora`), com `endedBy = SYSTEM` e `endedAt = agora`, põe os avisos por e-mail na fila (PR #67) e devolve quantos expirou. Nunca toca em `ACCEPTED`, em `PAID` nem em estados posteriores (mesmo com `expiresAt` preenchido, risco 47), em agendamentos sem prazo ou com prazo no futuro, nem nos já encerrados.
- **Frequência:** `AppointmentExpiryCron` (`src/appointments/appointment-expiry.cron.ts`), `@Cron` a cada minuto (nome `appointments.expire-due`). A classe só chama o serviço com a hora do `CLOCK`.
- **Atomicidade:** um único `updateManyAndReturn` com a condição completa no `where`, sem ler antes, numa transação com a gravação dos avisos das linhas mudadas: se a fila falhar, a expiração é desfeita e o job tenta de novo. Se alguém agir no mesmo instante, as duas gravações filtram pelo estado e o Postgres serializa as duas na mesma linha: a segunda não encontra mais a condição e não grava (a ação responde 409; o job não conta aquela linha). O job nunca sobrescreve um estado que já mudou. Rodar de novo devolve 0 (idempotente).
- **Horário liberado:** `EXPIRED` está fora do filtro da exclusion constraint (`ACCEPTED`, `AWAITING_PAYMENT`, `PAID`), então expirar um `AWAITING_PAYMENT` libera o horário sem mexer na constraint (`AWAITING_SELLER` e `REQUESTED` não ocupam horário).
- **Respostas das ações em torno do job:** depois do job, `409 "Ação não permitida no estado atual"` (o estado já é `EXPIRED`); antes do job, `409 "O prazo para esta ação expirou"` (a ação grava o `EXPIRED`); se o job grava entre a leitura e a gravação da ação, `409 "O agendamento mudou de estado; recarregue e tente novamente"`.
- **Sem execuções sobrepostas na mesma instância:** uma flag em memória pula a execução se a anterior ainda estiver rodando, com um aviso (`warn`) no log. Não há timeout: uma consulta presa deixa o job parado naquela instância, e o aviso a cada minuto é o sinal. As ações continuam corretas nesse caso (expiração preguiçosa).
- **Erros:** capturados e registrados com o `Logger` do Nest; a aplicação não cai e o job tenta de novo no minuto seguinte. A contagem só vai para o log quando é maior que zero.
- **Liga/desliga:** `JOBS_ENABLED` (boolean `true`/`false`, padrão `true`, validada no `validateEnv`). O `JobsModule` (`src/jobs/jobs.module.ts`, com o `ScheduleModule` e as classes com `@Cron`) entra pelo `ConditionalModule.registerWhen`, que espera o `ConfigModule` carregar e validar o `.env` e lê a variável com a mesma função do `validateEnv` (`isJobsEnabled`). Com `false`, nem o agendador nem o cron entram na aplicação; o `AppointmentExpiryService` continua disponível (`AppointmentExpiryModule`). Os e2e rodam com `false` e chamam `expireDue` direto com o `FakeClock`.
- **Limitação: várias instâncias.** A flag vale só para a própria instância: com várias instâncias da API, cada uma roda o job a cada minuto. É seguro por causa da gravação condicional e idempotente (no máximo, gravações que encontram 0 linhas, sem aviso repetido), mas gasta consultas repetidas. Se isso pesar, eleger uma instância (ex.: `pg_try_advisory_lock`) ou ligar `JOBS_ENABLED` só em uma.

### Job do lembrete (PR #68)

- **Serviço e cron:** `AppointmentReminderService.enqueueDue(agora)` (`src/appointments/appointment-reminder.service.ts`) põe os lembretes na fila e devolve quantos agendamentos passaram no filtro. `AppointmentReminderCron` o chama a cada minuto com a hora do `CLOCK` (nome `appointments.remind-upcoming`), sem sobrepor execuções na mesma instância, e registra o erro sem derrubar a aplicação. O envio continua com o `EmailDispatchService`.
- **Consulta:** `ACCEPTED`, `startsAt` maior que `agora` e menor ou igual a `agora + 24h`, sem `EmailMessage` do tipo `APPOINTMENT_REMINDER`. A antecedência da confirmação (`acceptedAt <= startsAt - 24h`) é filtrada no código, porque o Prisma não faz conta entre colunas. Os três avisos de cada agendamento entram num `createMany` só, sem transação nem lock: um cancelamento no meio deixa o lembrete na fila, e o envio o descarta.
- **API parada:** o lembrete atrasado sai na volta, enquanto a avaliação não começou.
- **Várias instâncias:** o índice único e o `skipDuplicates` impedem a duplicata; duas instâncias podem contar o mesmo agendamento no log.

## 5. Rotas e contrato

Todas com `@UseGuards(JwtAuthGuard)`, **sem `RolesGuard`** (vale o papel no agendamento, não a role global). `parseIdPipe` (uuid) em todo `:id`; 401 documentado em todas. O `POST /appointments` usa também o `VerifiedEmailGuard` (PR #72).

| Método e caminho | Quem | Entrada | 2xx |
| --- | --- | --- | --- |
| `POST /appointments` | autenticado (vira BUYER); limite próprio de 10/min e de 10 pedidos em 24 horas por conta (PR #72) | `CreateAppointmentDto { listingId, inspectorProfileId, startsAt }` | 201 `BuyerAppointmentResponseDto` |
| `GET /appointments` | participante | `ListAppointmentsQueryDto { as?, status?, startsFrom?, startsBefore?, sort?, page<=10000, limit<=50 }` | 200 paginado, `items` com `oneOf` |
| `GET /appointments/:id` | participante | — | 200 `oneOf` |
| `POST /appointments/:id/seller-accept` | SELLER | — | 200 `SellerAppointmentResponseDto` |
| `POST /appointments/:id/seller-decline` | SELLER | — | 200 `SellerAppointmentResponseDto` |
| `POST /appointments/:id/accept` | INSPECTOR | — | 200 `InspectorAppointmentResponseDto` |
| `POST /appointments/:id/decline` | INSPECTOR | — | 200 `InspectorAppointmentResponseDto` |
| `POST /appointments/:id/cancel` | BUYER, SELLER, INSPECTOR | — | 200 `oneOf` |
| `POST /appointments/:id/report` | INSPECTOR | `SubmitInspectionReportDto { items: [{ item, result, note? }], conclusion }` | 200 `InspectorAppointmentResponseDto` |
| `GET /appointments/:id/report` | BUYER, SELLER, INSPECTOR | — | 200 `InspectionReportResponseDto` |

O vendedor vê o pedido desde `AWAITING_SELLER`.

### Período e ordem de `GET /appointments` (PR #58)

- **Motivo:** a agenda do avaliador, uma lista por dia das avaliações confirmadas (`as=INSPECTOR&status=ACCEPTED`). Na PR #58 nenhuma rota levava um `ACCEPTED` a `COMPLETED`, então as avaliações passadas não saíam da lista; sem filtro por data, com no máximo 50 por página e a ordem por `createdAt`, a agenda podia cortar avaliações futuras. Desde a PR #60, a avaliação com laudo sai dessa lista, e a sem laudo continua nela.
- **Período:** `startsFrom` (inclusive) e `startsBefore` (exclusive) filtram o `startsAt`. Os dois são opcionais e independentes. Um dia é `[00:00 do dia, 00:00 do dia seguinte)` no fuso de quem consulta.
- **Formato:** `aaaa-mm-ddThh:mm:ss`, com `.sss` opcional, terminado em `Z` ou `±hh:mm`, ano de 1900 a 2099 e hora de 00 a 23; a data precisa existir. É mais fechado que o do `startsAt` do `POST`. Na URL, o `+` do fuso vai codificado como `%2B`.
- **Intervalo:** `startsFrom` que não é anterior a `startsBefore`, comparados como instantes (datas iguais inclusive), é 400 `VALIDATION_FAILED` ("startsFrom precisa ser anterior a startsBefore"), sem consultar o banco.
- **Ordem (`sort`, enum `AppointmentSort`):** `RECENT`, o padrão (`createdAt desc, id desc`), e `STARTS_AT_ASC` (`startsAt asc, id asc`). Sem os parâmetros novos, a resposta é a mesma de antes.
- **Combinação:** os filtros se somam a `as`, `status`, `page` e `limit`, e o `total` conta só o que passou por eles. O filtro do usuário continua sempre no `where`.
- **Índices:** sem migration. O índice `(inspectorUserId, startsAt)` existe e serviria à consulta da agenda; com `as=BUYER`, `as=SELLER` ou sem `as`, o período e a ordem são aplicados sobre as linhas do próprio usuário. O plano de execução não foi conferido.

#### Limites conhecidos

- A paginação é por deslocamento: se agendamentos forem criados ou mudarem de estado entre uma página e a seguinte, um item pode ser pulado ou repetido.
- O filtro é pelo início (`startsAt`): `startsFrom` igual ao instante atual deixa de fora uma avaliação que já começou e ainda não terminou. Quem quer ver o dia inteiro envia o início do dia.

### Laudo (PR #60)

- **Envio:** `POST /appointments/:id/report` (operationId `submitAppointmentReport`), um só, com os 4 itens (`ENGINE`, `BODYWORK_PAINT`, `SUSPENSION_BRAKES`, `DOCUMENTS`), cada um uma vez, e o parecer. O laudo não é alterado depois.
- **Leitura:** `GET /appointments/:id/report` (operationId `getAppointmentReport`), com `Cache-Control: no-store`, responde `{ appointmentId, items: [{ item, result, note }], conclusion, submittedAt }`, igual para os três participantes, com os itens na ordem do enum, sem ids de usuário e sem valores.
- **Textos:** `result` é `OK`, `ATTENTION` ou `PROBLEM`. A `note` é obrigatória em `ATTENTION` e `PROBLEM` e opcional em `OK`, com até 500 caracteres; o `conclusion` tem de 20 a 2000. Os dois passam por `trim`, e o tamanho é contado em code points (`@CodePointLength`), como o `char_length` dos CHECKs.

| Caso | Código | `code` |
| --- | --- | --- |
| Corpo inválido | 400 | `VALIDATION_FAILED` |
| JSON malformado | 400 | `INVALID_BODY` |
| Id que não é uuid | 400 | `INVALID_ID` |
| Não existe ou não participa (envio e leitura) | 404 | `APPOINTMENT_NOT_FOUND` |
| Comprador ou vendedor no envio | 403 | `FORBIDDEN` |
| Envio fora de `ACCEPTED` (inclui o segundo envio) | 409 | `INVALID_STATE` |
| Envio antes do `startsAt` | 409 | `REPORT_TOO_EARLY` |
| Estado mudou entre a leitura e a gravação | 409 | `STATE_CHANGED` |
| Participante lê um agendamento sem laudo | 404 | `REPORT_NOT_FOUND` |

### Erros de `POST /appointments` (ordem de checagem)

| Caso | Código | Mensagem |
| --- | --- | --- |
| Conta sem o e-mail confirmado (PR #72), antes da validação do corpo | 403 | "Confirme o seu e-mail para continuar." (code `EMAIL_NOT_VERIFIED`) |
| Conta sem CPF, data de nascimento ou celular confirmado (PR #76), antes da validação do corpo | 403 | "Complete os seus dados para continuar." (code `ACCOUNT_INCOMPLETE`) |
| Campo inválido ou desconhecido; `startsAt` sem fuso | 400 | "Dados inválidos" + `errors` (fuso: "startsAt precisa ter fuso horário (Z ou ±hh:mm)") |
| `startsAt` ISO 8601 que não vira data válida (ex.: semana `2030-W02-4T14:00:00Z`, dia ordinal `2030-010T14:00:00Z`) | 400 | "startsAt inválido: use data e hora no formato aaaa-mm-ddThh:mm:ss com fuso (Z ou ±hh:mm)" |
| `startsAt` antes de agora + antecedência mínima | 400 | "O agendamento precisa de pelo menos 48 horas de antecedência" (valor vindo da configuração) |
| `startsAt` além de 60 dias | 400 | "O agendamento pode ser feito com no máximo 60 dias de antecedência" |
| Anúncio não existe ou não está ACTIVE | 404 | "Anúncio não encontrado" |
| Comprador é o vendedor | 403 | "Você não pode agendar avaliação do seu próprio anúncio" |
| Avaliador não existe ou não está verificado | 404 | "Avaliador não encontrado" |
| Avaliador é o comprador | 403 | "Você não pode agendar uma avaliação consigo mesmo" |
| Avaliador é o vendedor | 409 | "Este avaliador não está disponível para este anúncio" |
| Preço do avaliador abaixo do mínimo | 409 | "Este avaliador está indisponível no momento" |
| Avaliador sem endereço no perfil (PR #52) | 409 | "Este avaliador ainda não cadastrou o endereço da avaliação" (code `INSPECTOR_ADDRESS_MISSING`) |
| Duplicado em andamento (checagem prévia; P2002 do índice parcial na corrida) | 409 | "Você já tem um agendamento em andamento para este anúncio com este avaliador" |
| Horário já ocupado (checagem branda) | 409 | "O avaliador não está disponível nesse horário" |
| Conta com 10 pedidos criados nas últimas 24 horas (PR #72) | 429 | "Você já fez 10 pedidos de avaliação nas últimas 24 horas. Tente de novo mais tarde." (code `APPOINTMENT_DAILY_LIMIT`) |

O duplicado é checado **antes** do horário: com um pedido em andamento, a resposta é sempre a mesma e não revela a agenda do avaliador.

O limite por conta é a última checagem, com os locks na ordem `Listing` (`FOR SHARE`) e depois `User` (`FOR NO KEY UPDATE`).

Sem 422: 400 entrada inválida; 403 quem chama não pode; 404 recurso invisível; 409 conflito com o estado.

### DTOs de resposta por perfil

Base (sem dinheiro e **sem ids de usuário**): `id`, `status`, `myRole`, `listing { id, title, city, state }`, `inspector { profileId, name }`, `buyer { name }`, `seller { name }`, `startsAt`, `endsAt`, `expiresAt`, `meetingAddress` (de `ACCEPTED` a `COMPLETED`; `null` nos outros estados), `meetingArea { neighborhood, city, state }` (anulável, em qualquer estado), `endedBy`, `availableActions`, `createdAt`. `GET /appointments` e `GET /appointments/:id` respondem com `Cache-Control: no-store` (PR #52).

| DTO | `myRole` | Campos extras |
| --- | --- | --- |
| `SellerAppointmentResponseDto` | `'SELLER'` | nenhum |
| `BuyerAppointmentResponseDto` | `'BUYER'` | `priceCents` |
| `InspectorAppointmentResponseDto` | `'INSPECTOR'` | `priceCents`, `platformFeeBps`, `platformFeeCents`, `inspectorPayoutCents` |

- Cada classe tem o próprio `static from(entity)`, campo a campo, sem spread. O Inspector não estende o Buyer.
- OpenAPI: `oneOf` + `discriminator: myRole` (`@ApiExtraModels` + `getSchemaPath`) nos GETs e no `cancel`; as ações específicas de um papel devolvem tipos concretos.
- Só `GET /inspectors/me` usa `MyInspectorProfileResponseDto extends InspectorResponseDto`, com `platformFeeBps` e `estimatedPayoutCents` (via `fromOwnProfile`). `POST` e `PATCH /inspectors/me` continuam devolvendo `InspectorResponseDto`. `GET /inspectors` e `GET /inspectors/:id` não trazem comissão nem repasse. Desde a PR #51, o `InspectorResponseDto` traz `neighborhood`, e só o `GET /inspectors/me` traz o `address` completo (seção 11).

## 6. Comissão

- Função pura `splitPlatformFee(priceCents, feeBps)` em `src/common/money/platform-fee.ts`, sem Nest. `RangeError` se os valores não forem inteiros seguros, `priceCents < 0` ou `feeBps` fora de 0..10000.
- Meio para cima, só com inteiros: `fee = Math.floor((priceCents * feeBps + 5000) / 10000)`; `payout = priceCents - fee`. A invariante `fee + payout = price` vale por construção.
- `PLATFORM_FEE_BPS` validado no boot (inteiro 0..10000), documentado no `.env.example`, congelado na criação.
- **Preço mínimo:** `MIN_INSPECTION_PRICE_CENTS`, padrão **5000** (R$ 50,00). Aceita no máximo 500000, o teto do `basePriceCents` (`INSPECTION_PRICE_MAX_CENTS` em `src/common/limits.ts`); acima disso a aplicação não sobe. Validado ao criar o perfil e, ao editar, só quando `basePriceCents` vem no corpo (`400 "O preço base precisa ser de pelo menos 5000 centavos (R$ 50,00)"`), e na criação do agendamento (409 "Este avaliador está indisponível no momento").
- Testes: casos de borda (`price` 0 e 1, `bps` 0 e 10000, empates `(1, 5000)` → 1 e `(3, 5000)` → 2) e 1.000 casos de um PRNG com seed fixa (`mulberry32` no teste, seed na mensagem de falha), conferindo invariante, limites e igualdade com uma referência em `BigInt`.

## 7. Plano de testes

- **Unitários:** matriz completa de `decide()` com `it.each` (atores × ações × estados), esperado escrito à mão; `splitPlatformFee`; `deadlineFor`; service com Prisma mockado e `CLOCK` falso (cada erro do POST, 404 para não participante, 403, 409 por estado, prazo e `count: 0`, 23P01 e P2002 → 409); chaves exatas de cada DTO por perfil.
- **E2E** (`test/appointments.e2e-spec.ts`, `resetDatabase` com `"Appointment"`, fixture `verifiedInspector`, `CLOCK` sobrescrito): fluxo feliz até `ACCEPTED` com o `oneOf` no `/docs-json`; regras de confiança; privacidade; tempo; concorrência (dois `accept` sobrepostos, `accept` × `cancel`, dois `POST` iguais, `POST` × `pause`), sempre afirmando invariantes e nunca 500; `/inspectors/me`; gancho do anúncio.
- **E2E do laudo** (`test/appointments-report.e2e-spec.ts`, PR #60): envio, validação do corpo, leitura, efeitos do `COMPLETED` e os CHECKs por SQL direto.
- **Corrida criação × status do anúncio:** a criação trava o anúncio com `SELECT ... FOR SHARE`; a transição do anúncio faz o `UPDATE` do Listing antes de cancelar os agendamentos.

## 8. Ordem dos commits

**PR A, `feat/listing-lifecycle`:** desenho e riscos → `ARCHIVED` no enum → `DELETE` arquiva → rotas de transição com máquina de estados → `status` sai do `PATCH` (409 em arquivado) → `sellerId`/`status` saem da resposta pública e o dono ganha DTO próprio → e2e → documentação.

**PR B, `feat/appointments`:** comissão pura → `PLATFORM_FEE_BPS`/`MIN_INSPECTION_PRICE_CENTS` no boot → comissão em `/inspectors/me` e preço mínimo no perfil → model e migration (com a conferência de drift) → `test`/`fix` do 23P01 → máquina de estados → relógio injetável → criação → leitura → ações → gancho do anúncio → e2e de concorrência e prazos → documentação.

**PR C, `feat/appointment-expiry-job`:** dependência → regra única de vencimento (refatoração sem mudança de comportamento) → testes do job (falhando) → job → documentação.

## 9. Decisões tomadas

| # | Pergunta | Decisão |
| --- | --- | --- |
| 1 | Pedidos que disputam o horário quando o avaliador aceita um | Os outros dão 409 no aceite e expiram sozinhos |
| 2 | Duração do slot | Fixa, `APPOINTMENT_DURATION_MINUTES` = 60 |
| 3 | Antecedência mínima × prazos | `expiresAt = min(janela, startsAt)`; antecedência mínima configurável `APPOINTMENT_MIN_NOTICE_HOURS`, padrão 24h (o padrão foi substituído pela 12) |
| 4 | Anúncio sai de ACTIVE com agendamento aberto | Cancela os não pagos; 409 se houver `PAID` |
| 5 | `sellerId` na resposta pública | Removido no PR A (junto com `status`, que só o DTO do dono traz) |
| 6 | Custo do provedor de pagamento | `MIN_INSPECTION_PRICE_CENTS` = 5000, validado também no perfil do avaliador |
| 7 | Papel do vendedor | Vê desde `REQUESTED`, confirma com `meetingAddress`, pode cancelar antes do pagamento; sem remarcação (a confirmação foi substituída pela 9, e o primeiro contato, pela 11) |
| 8 | Ciclo sem pagamento | Termina em `AWAITING_PAYMENT`; em dev, avançar pelo `prisma studio` (substituída pela 9) |
| 9 | Versão sem pagamento na plataforma (PR #50) | O aceite do avaliador confirma: `ACCEPTED` é o estado confirmado, sem prazo, e a rota `confirm` sai (substitui a confirmação do vendedor da decisão 7). O pagamento retido continua sendo o modelo final (riscos 46, 47 e 51 do `docs/audit.md`). Nesta versão, o preço, a comissão e o repasse congelados no agendamento são valores de referência: a plataforma não movimenta dinheiro |
| 10 | Local da avaliação (PR #51) | O endereço do avaliador, um por avaliador, copiado para o agendamento no pedido (seção 11; a cópia é da PR #52) |
| 11 | Aprovação do vendedor (PR #51) | O vendedor aprova ou recusa o pedido antes do avaliador, no estado `AWAITING_SELLER` (seção 11; implementada na PR #53) |
| 12 | Prazos e antecedência (PR #51) | 24h para cada resposta, limitadas ao `startsAt`; antecedência mínima de 48h, no lugar das 24h da decisão 3 (seção 11; implementada na PR #53) |
| 13 | Vendedor na avaliação (PR #51) | Está presente, sem check-in no sistema na versão de teste, e vê o laudo (seção 11) |
| 14 | Escolha do avaliador pela plataforma (PR #51) | Ideia futura, sem desenho (seção 11) |
| 15 | Laudo da avaliação (PR #60) | O avaliador envia o laudo, que leva o agendamento de `ACCEPTED` direto a `COMPLETED` (detalhes abaixo) |

### Decisão 15: o laudo (PR #60)

- O avaliador envia o laudo de um `ACCEPTED`, só com `agora >= startsAt`. O caminho `PAID` → `REPORT_SUBMITTED` continua declarado, como estava.
- O envio conclui: `ACCEPTED` → `COMPLETED`, sem aprovação nem disputa. `APPROVE`, `OPEN_DISPUTE` e `AUTO_RELEASE` continuam só declarados.
- Sem fotos.
- As regras do `CANCEL` não mudam: antes do laudo, um `ACCEPTED` é cancelável inclusive depois do `startsAt`; depois dele, está em `COMPLETED` e ninguém cancela.
- Quatro itens fixos (motor; lataria e pintura; suspensão e freios; documentos), cada um `OK`, `ATTENTION` ou `PROBLEM`, com observação obrigatória nos dois últimos (até 500 caracteres) e parecer final obrigatório (20 a 2000).
- Só os três participantes leem o laudo; para os demais, o mesmo 404 do agendamento.
- Um único `POST` com os itens e o parecer; o laudo é imutável.
- Todo texto livre passa por `trim`, e só espaços conta como vazio.
- **Ação nova `COMPLETE_WITH_REPORT`**, em vez de dar dois destinos ao `SUBMIT_REPORT`, que ligaria também o caminho pago.
- **`availableActions` só pelo estado:** o horário é conferido na rota.
- **Duas tabelas** (`InspectionReport` e `InspectionReportItem`). O banco garante no máximo 4 itens sem repetição; o mínimo de 4 é garantido só pela API.
- **CHECKs** do tamanho do parecer e da observação e da observação obrigatória, e **contagem por code points** na API, porque o `@MaxLength` desconta o U+FE0F e o `char_length` conta.
- **Sem `endedAt` nem `endedBy`** em `COMPLETED` (o `Appointment_ended_chk` exige `endedBy` nulo).
- **Enums abertos:** `InspectionItem` e `InspectionResult` só crescem. Um valor novo em `InspectionItem` é uma mudança incompatível no envio, porque o `POST` exige um item de cada, e os laudos enviados antes dele podem não ter o item novo.

**Premissas confirmadas:** `ACCEPT` exige `verified` no momento do aceite; sem campo de motivo; `ARCHIVED` é final e `SOLD` só vai para `ARCHIVED`; `PATCH` em anúncio arquivado responde 409; `POST /appointments` com limite de 10/min.

## 10. Pendências

### Local da avaliação

Resolvido na PR #52: o `POST /appointments` copia o endereço do avaliador para o agendamento (seção 11). Os agendamentos criados antes da PR #52 ficam com `meetingArea` nulo. O `meetingAddress` fica nulo nos criados entre a PR #50 e a PR #52, inclusive os `ACCEPTED`; os confirmados antes da PR #50 guardam o endereço digitado na confirmação, que a resposta mostra com `meetingArea` nulo (risco 44 do `docs/audit.md`).

### Encontros sobrepostos no mesmo anúncio

A exclusion constraint só olha o horário do avaliador. Dois avaliadores podem aceitar pedidos do mesmo anúncio no mesmo horário, e o vendedor fica com dois encontros confirmados. Desde a PR #53 ele aprova cada pedido antes do avaliador (decisão 11), mas nada impede que aprove dois no mesmo horário. Ele vê os dois e pode cancelar um.

### Para o desenho do pagamento

O caminho declarado `ACCEPTED` → `AWAITING_PAYMENT` → `PAID` não funciona só com a criação das rotas:

- **Endereço:** o `Appointment_address_chk` exige `meetingAddress` em `AWAITING_PAYMENT` e `PAID`. Desde a PR #52 o pedido o grava; um `ACCEPTED` criado antes da PR #52 tem o campo nulo, e a transição para `AWAITING_PAYMENT` precisa decidir o que fazer com ele.
- **Prazo:** o `Appointment_expires_chk` exige `expiresAt` em `AWAITING_PAYMENT`, e o `ACCEPTED` tem o campo nulo: a transição precisa gravá-lo.
- **Lock:** a transição para `AWAITING_PAYMENT` mantém a linha na exclusion constraint e segue a regra geral do lock do perfil (seção 3).
- **Quem confirma:** `CONFIRM` segue permitido só ao vendedor na máquina de estados; decidir se a confirmação dele volta.
- **`ACCEPTED` existentes:** nesta versão eles são confirmados de fato. Com pagamento, `ACCEPTED` seria uma etapa intermediária, e nenhuma coluna marca a diferença; um `ACCEPTED` que ninguém paga também seguraria o horário sem prazo.

### Para o desenho do laudo

Resolvido na PR #60 (decisão 15), para a avaliação **com** laudo: o `COMPLETED` é o fim do ciclo, ninguém o cancela, a saída do anúncio de `ACTIVE` não o alcança, e o comprador pode pedir outra avaliação ao mesmo avaliador no mesmo anúncio.

Continua aberto (risco 9 do `docs/audit.md`):

- **Cancelamento depois da avaliação e antes do laudo:** qualquer participante pode cancelar um `ACCEPTED` depois do `startsAt`, e o avaliador perde o envio.
- **Anúncio vendido, pausado ou arquivado antes do laudo:** cancela o `ACCEPTED`, com `endedBy = SELLER`, mesmo de uma avaliação já feita.
- **Sem laudo, sem fim:** um `ACCEPTED` sem laudo só sai do estado por cancelamento, e o `APPOINTMENT_DUPLICATE` vale enquanto ele existir.
- **Fotos:** fora da PR #60.
- **Aprovação e disputa:** o comprador não aprova nem contesta o laudo.
- **Nota do avaliador:** não existe.
- **No-show:** sem check-in, nada distingue a avaliação que não aconteceu. Num no-show, o avaliador consegue enviar o laudo no `startsAt` e encerrar o agendamento em `COMPLETED`.

## 11. Local da avaliação e aprovação do vendedor

Decidido em 2026-12-11 (PR #51). A PR #51 implementa o endereço no perfil do avaliador, a PR #52, a cópia dele no agendamento (subseção "Local da avaliação"), e a PR #53, a aprovação do vendedor, os prazos e a antecedência (subseção "Fluxo do pedido").

### Local da avaliação

- **Onde:** no endereço do avaliador, um por avaliador. O comprador e o vendedor vão até ele, então o `serviceRadiusKm` do perfil fica depreciado, sem uso.
- **No perfil (PR #51):** o `address` é obrigatório no `POST /inspectors/me` e, no `PATCH`, opcional e sempre inteiro. O CHECK `InspectorProfile_address_chk` exige rua, número, bairro e CEP juntos, ou nenhum; o complemento é livre. Um perfil criado antes da PR #51 pode estar sem endereço.
- **Antes da confirmação:** todos veem só o bairro, a cidade e o estado. O `GET /inspectors` e o `GET /inspectors/:id` trazem `neighborhood`, e só o próprio avaliador vê o endereço completo, no `GET /inspectors/me` (PR #51). No agendamento, o `meetingArea` mostra o bairro, a cidade e o estado aos três participantes em qualquer estado, e o `meetingAddress` vem `null` em `AWAITING_SELLER` e em `REQUESTED` (PRs #52 e #53).
- **Depois de `ACCEPTED`:** o comprador, o vendedor e o avaliador veem o endereço completo (`meetingAddress`), de `ACCEPTED` a `COMPLETED`. Em `CANCELLED`, `DECLINED` e `EXPIRED`, ele vem `null`. A regra fica em `MEETING_ADDRESS_VISIBLE` (`src/appointments/appointments.constants.ts`), um `Record` por estado, para que um estado acrescentado ao enum não compile sem essa decisão (PR #52).
- **Cópia no pedido (PR #52):** o `POST /appointments` grava no agendamento o endereço (`meetingAddress`, um texto só, como `Rua das Oficinas, 123, Galpão 2, Centro, Barretos - SP, CEP 14780-000`, sem o complemento quando ele é nulo) e o bairro, a cidade e o estado (`meetingArea`), lidos do perfil na mesma transação do pedido. Se o avaliador mudar o perfil, um agendamento feito antes não muda.
- **Avaliador sem endereço:** não recebe pedido. O `POST /appointments` responde 409 `INSPECTOR_ADDRESS_MISSING` "Este avaliador ainda não cadastrou o endereço da avaliação", depois da checagem de preço e antes da do pedido duplicado (PR #52). O code é próprio, e não o `INSPECTOR_UNAVAILABLE`, para o front poder mostrar uma mensagem específica, porque ele decide pelo code.
- **Edição do perfil (PR #52):** no `PATCH /inspectors/me`, `city`, `state` e `address` vêm os três ou nenhum; só parte deles responde 400 `VALIDATION_FAILED` ("city, state e address precisam ser enviados juntos"), conferido depois do preço e antes de ler o perfil. Trocar o endereço mantém o `verified`, por decisão de produto (risco 4 do `docs/audit.md`).
- **Lista de avaliadores (PR #56):** o `GET /inspectors` aplica as condições do perfil que o `POST /appointments` exige: verificado, com endereço e com `basePriceCents` a partir do mínimo das regras de negócio. Ela não sabe quem é o comprador nem qual é o anúncio, então não filtra dois casos: o pedido ainda recusa o avaliador que é o próprio comprador (403) e o que é o vendedor do anúncio (409 `INSPECTOR_UNAVAILABLE`), e o front trata os dois pelo `code`. Aceita `city`, `state` e `sort` (`RECENT`, o padrão, e `PRICE_ASC`). O `GET /inspectors/:id` mostra o verificado mesmo sem endereço.

### Fluxo do pedido

1. O comprador escolhe o avaliador e o horário, e o pedido nasce em `AWAITING_SELLER`.
2. O vendedor aprova (`POST /appointments/:id/seller-accept`) ou recusa (`POST /appointments/:id/seller-decline`), sem campo de motivo. Aprovado, o pedido vai para `REQUESTED`, que significa "aguardando o avaliador".
3. O avaliador aceita, e o agendamento fica confirmado (`ACCEPTED`), ou recusa.

- **Prazos:** `min(pedido + 24h, startsAt)` para o vendedor e `min(aprovação + 24h, startsAt)` para o avaliador.
- **Antecedência mínima:** 48h, para caberem as duas respostas. O horizonte máximo segue em 60 dias.
- **Horário:** nas duas esperas o horário do avaliador fica livre; só o `ACCEPTED` o ocupa.
- **Avaliador durante `AWAITING_SELLER`:** vê o pedido e só pode cancelar.
- **Vendedor durante `AWAITING_SELLER`:** aprova ou recusa. Não cancela (409 `INVALID_STATE`): ele sai pela recusa, que grava `DECLINED` com `endedBy = SELLER`, sem `sellerAcceptedAt`.
- **Local antes de aprovar:** o vendedor decide pelo `meetingArea` (bairro, cidade e estado) copiado no pedido.
- **Sem lock:** a aprovação e a recusa do vendedor, a recusa do avaliador e, desde a PR #67, o cancelamento gravam o estado e os avisos por e-mail numa transação, sem o lock do perfil. Nenhum deles precisa dele: `REQUESTED`, `DECLINED` e `CANCELLED` ficam fora da exclusion constraint. A aprovação não confere o horário do avaliador nem o `verified`; o aceite confere os dois.
- **Pedido repetido:** depois da recusa do vendedor, o comprador pode pedir de novo. Risco aceito: ele pode insistir com o vendedor (risco 86 do `docs/audit.md`).

Ações que cada papel tem em cada estado (`availableActions`):

| Estado | Comprador | Vendedor | Avaliador |
| --- | --- | --- | --- |
| `AWAITING_SELLER` | `CANCEL` | `SELLER_ACCEPT`, `SELLER_DECLINE` | `CANCEL` |
| `REQUESTED` | `CANCEL` | `CANCEL` | `ACCEPT`, `DECLINE`, `CANCEL` |
| `ACCEPTED` | `CANCEL` | `CANCEL` | `CANCEL`, `COMPLETE_WITH_REPORT` |
| `AWAITING_PAYMENT` | `CANCEL` | `CANCEL` | `CANCEL` |
| demais | nenhuma | nenhuma | nenhuma |

### Vendedor na avaliação

- O vendedor está presente na avaliação, sem check-in no sistema na versão de teste.
- O vendedor vê o laudo.

### Ideia futura: a plataforma escolhe o avaliador

No lugar do comprador, a plataforma escolhe entre os avaliadores livres no horário, com peso pela nota, como o Uber distribui as corridas. O motivo é evitar que comprador e avaliador combinem o resultado contra o vendedor. Na versão de teste, a proteção é o vendedor poder recusar o pedido, estar presente e ver o laudo (sem fotos na PR #60).

## 12. Tela de pedir avaliação

Decidido em 2026-12-17. A tela escolhe o avaliador e depois o horário.

### Escolha do avaliador

- **Primeira versão:** a tela mostra os avaliadores da cidade do carro (`GET /inspectors?city=…&state=…`), e o comprador pode trocar de cidade.
- **Destino:** o comprador digita a cidade numa busca e vê os avaliadores dali, com os mais próximos primeiro (busca por proximidade, com PostGIS). Ela entra com parâmetros próprios, sem mudar o sentido de `city` e `state`, que seguem como filtro exato.

### Horários

- **Primeira versão:** uma grade fixa para todos os avaliadores, de segunda a sábado, das 8h às 18h, com avaliações da duração configurada em `APPOINTMENT_DURATION_MINUTES` (60 minutos em 2026-12-17), menos o que já está ocupado. A grade respeita a antecedência mínima e o horizonte máximo do pedido.
- **Destino:** cada avaliador define os próprios dias e horários de atendimento. A rota de horários livres é a mesma nos dois casos: só muda de onde ela tira a grade.

### Rota de horários livres (PR #57)

`GET /inspectors/:id/available-slots` (operationId `listInspectorAvailableSlots`). O `:id` é o do perfil, o mesmo do `POST /appointments`.

- **Login e cache:** exige `JwtAuthGuard` e responde com `Cache-Control: no-store`, porque os horários livres revelam, por exclusão, os ocupados. Qualquer usuário logado consulta, inclusive o próprio avaliador: a rota não depende de quem pergunta.
- **Parâmetros:** `from` (aaaa-mm-dd no horário de Brasília, opcional) e `days` (inteiro de 1 a 14, padrão 7). `from` ausente ou antes do primeiro dia em que o pedido é possível vale esse primeiro dia, e o intervalo inteiro anda com ele (são `days` dias a partir dele). `days` que passa do horizonte corta no último dia possível. `from` depois desse último dia é 400 `INVALID_SCHEDULE`. Uma data que não existe (2026-02-30) é 400 `VALIDATION_FAILED`, com a mensagem do campo em `errors`.
- **Dias possíveis:** o primeiro e o último são as datas, no fuso da grade, do instante da consulta somado à antecedência mínima e aos 60 dias, e não as datas em UTC.
- **Resposta:** `{ timeZone, from, to, slots: [{ startsAt, endsAt }] }`. `from` e `to` são o intervalo efetivamente consultado (`to` é o último dia incluído) e os instantes saem em ISO 8601 UTC. Só os livres, em ordem: a resposta não diz quais estão ocupados nem por quê.
- **Ordem das checagens:** token (401), `id` (400 `INVALID_ID`), parâmetros (400), perfil (404 `INSPECTOR_NOT_FOUND` se não existe ou não é verificado; depois 409 `INSPECTOR_UNAVAILABLE` para o preço abaixo do mínimo e 409 `INSPECTOR_ADDRESS_MISSING` para a falta de endereço, a mesma regra e a mesma ordem do pedido) e horizonte (400 `INVALID_SCHEDULE`). A lista vazia não esconde a causa: o avaliador que não pode receber pedido recebe o mesmo erro do `POST /appointments`.
- **Mesmas regras do pedido:** a janela (`schedulingWindow` e `schedulingWindowViolation`), a condição de status que ocupa o horário (`slotOccupancyWhere`) e a checagem do perfil (`assertInspectorBookable`) moram em `src/appointments/appointment-slots.ts` e são usadas pelo `POST /appointments` e pela rota. Todo horário devolvido é aceito pelo pedido no mesmo instante, se ninguém o pegar antes. "Livre" vale para o horário e o avaliador: o pedido ainda pode ser recusado por causa do comprador, do anúncio ou de um pedido duplicado.
- **O que ocupa um horário:** `ACCEPTED` e `PAID` sempre; `AWAITING_PAYMENT` só enquanto o prazo (`expiresAt`) está no futuro. `AWAITING_SELLER`, `REQUESTED` e os estados finais não ocupam. A ocupação é por sobreposição: um agendamento das 9h30 tira os horários das 9h e das 10h, e um das 7h30 tira o das 8h, porque o pedido aceita horários fora da grade (risco 88 do `docs/audit.md`).
- **Consultas:** duas, com o relógio lido uma vez por requisição. A do perfil (colunas do preço e do endereço) e a dos agendamentos que ocupam (`startsAt` e `endsAt`), por sobreposição com o intervalo, no máximo 14 dias, apoiada no índice `Appointment_inspectorUserId_startsAt_idx`. O plano de execução não foi conferido.
- **Grade:** `slotsForDay(dia, duração)` em `src/inspectors/inspector-schedule.ts`, uma função pura. Os dias (`SERVICE_WEEKDAYS`, segunda a sábado), as horas (`SERVICE_START_MINUTE` e `SERVICE_END_MINUTE`, 8h às 18h) e o fuso (`SCHEDULE_TIME_ZONE`) são constantes com nome nesse arquivo. Os horários partem das 8h e têm a duração de `APPOINTMENT_DURATION_MINUTES`, e o último termina até as 18h: com 90 minutos, o das 17h sai (terminaria às 18h30).
- **Fuso:** `src/common/time/zoned-time.ts` converte "8h em Brasília" para UTC com o `Intl`, sem dependência e sem deslocamento fixo no código. Se o horário de verão voltar, a base de fusos do Node dá o deslocamento certo e nada muda. Os testes usam instantes UTC escritos à mão, também de 2018 (horário de verão), e não dependem do fuso da máquina.
- **Agenda de cada avaliador:** o que muda é só a origem da grade. `slotsForDay` recebe o perfil e lê os dias, as horas e o fuso dele (colunas no `InspectorProfile`), e a resposta já traz o `timeZone` por isso. Com o fuso no perfil, mudam `slotsForDay` e o serviço, que calcula o primeiro e o último dia com `SCHEDULE_TIME_ZONE`. A janela, a ocupação, a checagem do perfil, a rota e o formato da resposta ficam iguais. Enquanto a grade for única, ela vale o horário de Brasília para todos (risco 89 do `docs/audit.md`).
- **Pedido fora da grade:** o `POST /appointments` não confere a grade (risco 88).

#### Limites conhecidos

- O fim do horário é calculado na grade e no pedido, a partir da mesma duração (`APPOINTMENT_DURATION_MINUTES`); os dois cálculos precisam continuar iguais.
- Para ver os dias seguintes, o front parte do `to` da resposta mais 1 dia.
- Depois do último dia possível, a resposta é 400 `INVALID_SCHEDULE`, e a resposta 200 não informa qual é esse último dia.
- A consulta de ocupação não tem limite inferior em `startsAt` (só `startsAt` antes do fim e `endsAt` depois do começo), e o plano de execução não foi conferido.
- O custo cresce com uma duração muito curta, porque a grade tem mais horários por dia.
- Uma conta logada lê os horários livres de qualquer avaliador (risco 90 do `docs/audit.md`).
