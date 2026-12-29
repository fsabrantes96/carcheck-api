# CarCheck API

Backend de um marketplace de veículos com um diferencial: o comprador pode agendar a avaliação do carro com um **avaliador** (mecânico/especialista) antes de fechar negócio.

> Projeto pessoal de estudo. Foco em boas práticas de contratos e DTOs entre backend e frontend.

## Perfis de usuário

- **Comprador/Vendedor**: anuncia e pesquisa veículos
- **Avaliador**: se coloca à disposição para inspecionar o veículo junto com o comprador

## Stack

- [NestJS](https://nestjs.com) (TypeScript, ESM)
- [Prisma 7](https://www.prisma.io) + PostgreSQL (PostGIS)
- Swagger/OpenAPI (contrato da API gerado a partir dos DTOs)
- Docker Compose (banco local)

## Pré-requisitos

- Node.js e npm nas versões de `devEngines` no `package.json` (fonte única; hoje Node 24 e npm 12). O Node 24 traz o npm 11, então instale o npm declarado em `devEngines.packageManager.version` com `npm i -g npm@<versão>`
- Docker

## Como rodar localmente

```bash
# 1. Variáveis de ambiente
cp .env.example .env        # PowerShell: Copy-Item .env.example .env
# Preencha PERSONAL_DATA_KEY no .env (o comando para gerar está no .env.example)

# 2. Dependências (o postinstall gera o Prisma Client)
npm install

# 3. Banco de dados e caixa de e-mail local (Mailpit)
docker compose up -d

# 4. Migrations
npx prisma migrate dev

# 5. API em modo desenvolvimento
npm run start:dev
```

A API sobe em `http://localhost:3000`.

## Documentação da API

- Swagger: `http://localhost:3000/docs`
- Contrato OpenAPI em JSON: `http://localhost:3000/docs-json`

O mesmo contrato fica versionado em [openapi.json](openapi.json), na raiz, para o front gerar os tipos sem subir a API. Mudou um endpoint ou um DTO? Rode `npm run openapi` e versione o arquivo junto. O CI falha se ele estiver desatualizado.

Em produção, desligue `/docs` e `/docs-json` com `DOCS_ENABLED=false` (as rotas passam a responder 404). O `openapi.json` não muda.

### Erros

Toda resposta de erro tem o mesmo formato (`ErrorResponseDto`), com `Cache-Control: no-store`:

```json
{
  "statusCode": 404,
  "code": "LISTING_NOT_FOUND",
  "error": "Not Found",
  "message": "Anúncio não encontrado",
  "path": "/listings/0b7c6f2e-3f4a-4d5b-9c8d-1e2f3a4b5c6d",
  "timestamp": "2026-11-14T12:00:00.000Z"
}
```

O front decide pelo `code` (enum `ErrorCode` no `openapi.json`), nunca pela `message`, que é texto em pt-BR para pessoas e pode mudar. Erros de validação trazem também `errors`.

## Scripts úteis

| Comando | O que faz |
| --- | --- |
| `npm run start:dev` | Sobe a API com hot reload |
| `npm run build` | Compila para `dist/` |
| `npm run openapi` | Regrava o `openapi.json` a partir do código (sem servidor e sem banco) |
| `npm run format` | Formata com o Prettier tudo o que o `.prettierignore` não exclui |
| `npm run format:check` | Confere a formatação sem alterar arquivos (o CI roda este) |
| `npx prisma migrate dev` | Aplica/cria migrations |
| `npx prisma generate` | Regenera o Prisma Client |
| `npx prisma studio` | Interface web para ver o banco |

## Estrutura

```
prisma/          schema e migrations
src/
├── auth/        cadastro, login, guards e roles
├── personal-data/ CPF (criptografado) e data de nascimento da conta
├── phone/       celular da conta, confirmado por código
├── sms/         envio de SMS (hoje, só o simulado)
├── admin/       rotas de administrador (verificação de avaliadores)
├── account-links/ links de uso único da conta (confirmação de e-mail e troca de senha)
├── inspectors/  perfil de avaliador
├── appointments/ agendamento de avaliações (máquina de estados, respostas por perfil)
├── email/       fila e envio de e-mails
├── listings/    anúncios de veículos (CRUD, filtros e ciclo de vida)
├── photos/      fotos dos anúncios (envio, processamento e rota pública)
├── storage/     armazenamento de arquivos (hoje, disco local)
├── prisma/      PrismaService e PrismaModule
└── generated/   Prisma Client gerado (não versionado)
```

## Convenções

- Request DTO para toda entrada, validado com `class-validator`
- Response DTO para toda saída (nunca expor a entity)
- O contrato é gerado pelo código (Swagger), nunca escrito à mão, e versionado em `openapi.json`

## Sessão

- `POST /auth/login` devolve `{ user }` no corpo e grava o token num cookie `HttpOnly`, `SameSite=Strict`. O token não vem no corpo.
- `POST /auth/logout` apaga o cookie e responde 204, com ou sem sessão. Não revoga o token.
- Trocar a senha derruba todos os logins abertos da conta: os tokens anteriores passam a responder 401.
- As rotas autenticadas usam o cookie; o header `Authorization: Bearer` também é aceito, para testes e ferramentas. Com o header presente, só ele vale.
- Requisições que alteram algo vindas de outro site (`Sec-Fetch-Site`) respondem 403.
- `COOKIE_SECURE` (padrão `true`): use `false` só em desenvolvimento em http.

## Confirmação de e-mail

- Quem se cadastra recebe um e-mail com um link de uso único (`{WEB_BASE_URL}/confirmar-email#codigo=…`), válido por 24 horas. A tela do front manda o código para `POST /auth/email-verification/confirm`, que exige o login da conta dona do link (com o de outra conta, 403 `LINK_FROM_ANOTHER_ACCOUNT`), responde 204 e não abre sessão. Um link que não vale mais responde 400 `LINK_INVALID`.
- `POST /auth/email-verification/request` (exige login) manda um link novo e invalida os anteriores: no máximo 1 por minuto e 5 em 24 horas, contando o do cadastro. Com o e-mail já confirmado, responde 409 `EMAIL_ALREADY_VERIFIED`.
- `GET /auth/me` traz `emailVerified`. Publicar anúncio (`POST /listings`), pedir avaliação (`POST /appointments`), criar o perfil de avaliador (`POST /inspectors/me`), salvar os dados pessoais (`POST /auth/personal-data`) e pedir o código do celular (`POST /auth/phone/request`) exigem o e-mail confirmado; sem ele, 403 `EMAIL_NOT_VERIFIED`. As contas criadas antes da confirmação existir ficaram confirmadas. Publicar anúncio, pedir avaliação e criar o perfil de avaliador exigem também o CPF, a data de nascimento e o celular confirmado; sem eles, 403 `ACCOUNT_INCOMPLETE`.
- O link sai por um job a cada 10 segundos, com as mesmas variáveis e novas tentativas dos [e-mails](#e-mails). Com `EMAIL_ENABLED=false` ou `JOBS_ENABLED=false`, ele não é enviado.

## Esqueci minha senha

- `POST /auth/password-reset/request` (público, `{ email }`) responde sempre 204, exista a conta ou não. Havendo conta, um link de uso único vai por e-mail (`{WEB_BASE_URL}/nova-senha#codigo=…`), válido por 1 hora. No máximo 1 por minuto e 5 em 24 horas; acima disso a resposta continua 204, sem link novo. Um pedido novo não invalida os anteriores.
- `POST /auth/password-reset/confirm` (público, `{ token, password }`) troca a senha, responde 204 e não abre sessão. Um link que não vale mais responde 400 `LINK_INVALID`.
- A troca derruba todos os logins abertos da conta, invalida os outros links de senha e confirma o e-mail de quem ainda não tinha confirmado.
- O envio é o mesmo do link de confirmação.
- A conta recebe um e-mail avisando da troca, com a data, o que fazer se não foi a própria pessoa e o link `{WEB_BASE_URL}/esqueci-minha-senha`. Este aviso sai pela fila dos [e-mails](#e-mails).

## Dados pessoais

- `POST /auth/personal-data` (exige login e e-mail confirmado, `{ cpf, birthDate }`) grava o CPF e a data de nascimento uma única vez e responde 201. `GET /auth/personal-data` (exige login) devolve `{ cpfMasked, birthDate }`, com só os dois últimos dígitos do CPF, ou os dois campos `null`. As duas respondem com `Cache-Control: no-store`.
- Menor de 18 anos recebe 400 `UNDERAGE`; uma conta que já salvou, 409 `PERSONAL_DATA_ALREADY_SAVED`; um CPF de outra conta, 409 `CPF_ALREADY_REGISTERED`.
- Não há rota para mudar nem apagar: a correção é manual, apagando a linha de `PersonalData` no banco, e a pessoa preenche de novo.
- `PERSONAL_DATA_KEY` (obrigatória, 32 bytes em base64) criptografa o CPF e o celular. Sem ela a API não sobe. Trocar a chave impede ler os dados já gravados.

## Celular

- `POST /auth/phone/request` (exige login e e-mail confirmado, `{ phone }`) manda um código de 6 dígitos por SMS, válido por 10 minutos, e responde 204. Só vale celular brasileiro. No máximo 1 código por minuto por conta, e 5 em 24 horas por conta e por celular.
- `POST /auth/phone/confirm` (exige login, `{ code }`) confirma o celular e responde 200. No quinto erro o código deixa de valer. Um celular já confirmado em outra conta responde 409 `PHONE_ALREADY_REGISTERED`.
- `GET /auth/phone` (exige login) devolve `{ phoneMasked }`, ou `null` sem celular confirmado. As três respondem com `Cache-Control: no-store`.
- Não há rota para apagar o celular. Se um número mudou de dono, a correção é manual: apagar a linha de `AccountPhone` no banco.

| Variável | O que é |
| --- | --- |
| `SMS_PROVIDER` | `none` (padrão): o pedido de código responde 503. `simulated`: o SMS chega como e-mail no Mailpit; exige `EMAIL_ENABLED=true` e `COOKIE_SECURE=false`, só para desenvolvimento |

Ainda não há fornecedor real de SMS.

## Perfil do avaliador

- O endereço (`address`) é obrigatório no `POST /inspectors/me`. No `PATCH /inspectors/me` ele é opcional, mas vem sempre inteiro e junto com `city` e `state`: os três ou nenhum (senão 400 `VALIDATION_FAILED`).
- Só o bairro é público (`neighborhood`, em `GET /inspectors` e `GET /inspectors/:id`). O endereço completo aparece só para o próprio avaliador, em `GET /inspectors/me`, e para os administradores.
- `GET /inspectors` lista só quem pode receber pedido: verificado, com endereço e com preço base a partir do mínimo. Aceita `city` (texto inteiro, sem diferenciar maiúsculas; o acento conta), `state` e `sort` (`RECENT`, o padrão, ou `PRICE_ASC`, do menor preço para o maior).
- `GET /inspectors/:id` é público e mostra só avaliador verificado, mesmo sem endereço; o não verificado responde 404 `INSPECTOR_NOT_FOUND`, como um id que não existe.
- `GET /inspectors/:id/available-slots` (exige login, sem cache) devolve os horários livres do avaliador. Os parâmetros são `from` (`aaaa-mm-dd`, horário de Brasília; ausente ou antes do primeiro dia possível, vale o primeiro dia possível) e `days` (de 1 a 14, padrão 7). A grade é de segunda a sábado, das 8h às 18h em Brasília, com a duração do agendamento; ficam de fora os horários que ferem a antecedência mínima ou o horizonte de 60 dias e os que se sobrepõem a um agendamento que ocupa o horário. O avaliador que não pode receber pedido recebe os mesmos erros do `POST /appointments`.
- No `PATCH /inspectors/me`, `null` em qualquer campo do perfil responde 400 (`VALIDATION_FAILED`); dentro do `address`, só `complement` aceita `null`. Campo do perfil ausente não muda.
- O `serviceRadiusKm` está depreciado: é obrigatório no cadastro, mas não é usado.

## Verificação de avaliadores

O perfil novo começa sem verificação, e quem decide é um administrador. A conferência da pessoa é feita fora do site.

- `GET /admin/inspectors?status=PENDING` ou `VERIFIED` (com `page` e `limit`) lista os perfis com o e-mail e o endereço completo, as avaliações confirmadas futuras e a última mudança. `PENDING` vem do perfil mais antigo para o mais novo; `VERIFIED`, do mais novo para o mais antigo.
- `POST /admin/inspectors/:id/verify` e `POST /admin/inspectors/:id/unverify` (o `id` é o do perfil) respondem 200 com o perfil atualizado, ou 409 `INVALID_STATE` se ele já está no estado pedido. Cada mudança é registrada com o administrador e a hora.
- Tirar a verificação não cancela as avaliações já confirmadas; o aceite de um pedido aberto passa a responder 409 `INSPECTOR_NOT_VERIFIED`.
- Os administradores com o e-mail confirmado são avisados por e-mail de cada perfil novo, e o avaliador é avisado quando é verificado.

As rotas exigem a role `ADMIN`, que nenhuma rota dá ou tira. Ela é dada direto no banco, pelo `npx prisma studio` (acrescentar `ADMIN` em `roles` do usuário) ou por SQL. Promova só uma conta com o e-mail confirmado (`emailVerifiedAt` preenchido): qualquer pessoa pode cadastrar o endereço de outra antes dela.

```sql
UPDATE "User" SET roles = array_append(roles, 'ADMIN') WHERE email = 'pessoa@exemplo.com' AND "emailVerifiedAt" IS NOT NULL;
```

## Ciclo de vida do anúncio

| De | Ação | Para |
| --- | --- | --- |
| `ACTIVE` | `POST /listings/:id/pause` | `PAUSED` |
| `PAUSED` | `POST /listings/:id/activate` | `ACTIVE` |
| `ACTIVE`, `PAUSED` | `POST /listings/:id/mark-sold` | `SOLD` |
| `ACTIVE`, `PAUSED`, `SOLD` | `DELETE /listings/:id` | `ARCHIVED` (final) |

- O `PATCH /listings/:id` não altera o status (enviar `status` responde 400) e responde 409 em anúncio arquivado.
- Anúncio arquivado não é apagado do banco, mas some de `GET /listings`, `GET /listings/:id`, `GET /listings/mine` e `GET /listings/mine/:id`.
- A resposta pública não traz `sellerId` nem `status`; as rotas do dono devolvem o status.

O desenho completo do agendamento, que depende destas regras, está em [docs/appointments-design.md](docs/appointments-design.md).

## Fotos do anúncio

- `POST /listings/:id/photos` (dono): um arquivo por requisição, em multipart, no campo `file`. Aceita JPEG, PNG e WebP, até 10 MB e 50 milhões de pixels; no máximo 10 fotos por anúncio.
- `PUT /listings/:id/photos/order` (dono): `{ "photoIds": [...] }` com as fotos do anúncio na nova ordem. A primeira é a capa.
- `DELETE /listings/:id/photos/:photoId` (dono).
- `GET /photos/:photoId/card` e `/full` (público): WebP. Quem tem o endereço vê a foto, em qualquer status do anúncio.
- A imagem é recodificada e perde os metadados (inclusive a localização); o original não é guardado.
- Arquivar o anúncio apaga as fotos; pausar, reativar e vender as mantêm.

Os arquivos ficam em `PHOTOS_DIR` (padrão `./uploads`, fora do git), e as URLs são montadas com `PHOTOS_BASE_URL` (padrão `http://localhost:3000/photos`). Em produção, defina as duas.

## Agendamento de avaliação

Fluxo desta versão (desenho completo em [docs/appointments-design.md](docs/appointments-design.md)):

| De | Ação | Para | Quem |
| --- | --- | --- | --- |
| — | `POST /appointments` | `AWAITING_SELLER` | comprador (usuário logado, com o e-mail confirmado) |
| `AWAITING_SELLER` | `POST /appointments/:id/seller-accept` | `REQUESTED` | vendedor |
| `AWAITING_SELLER` | `POST /appointments/:id/seller-decline` | `DECLINED` | vendedor |
| `REQUESTED` | `POST /appointments/:id/accept` | `ACCEPTED` | avaliador |
| `REQUESTED` | `POST /appointments/:id/decline` | `DECLINED` | avaliador |
| `AWAITING_SELLER`, `REQUESTED`, `ACCEPTED` | `POST /appointments/:id/cancel` | `CANCELLED` | qualquer participante (o vendedor, só depois de aprovar) |
| `ACCEPTED` | `POST /appointments/:id/report` | `COMPLETED` | avaliador (a partir do horário marcado) |

- Só sobre anúncio ACTIVE e com avaliador verificado; comprador, vendedor e avaliador são pessoas diferentes.
- O vendedor aprova ou recusa o pedido antes do avaliador; o aceite do avaliador confirma o agendamento (`ACCEPTED`).
- Antecedência mínima de 48h e máxima de 60 dias; o vendedor e o avaliador têm 24h cada para responder (nunca além do horário marcado), e o agendamento aceito não vence.
- O horário do avaliador fica ocupado a partir do aceite, com garantia no banco (exclusion constraint).
- Uma conta cria no máximo 10 pedidos em 24 horas, contando os cancelados, recusados e vencidos; acima disso, 429 `APPOINTMENT_DAILY_LIMIT`. O limite de 10 por minuto por IP continua à parte.
- O pedido aceita qualquer horário dentro da antecedência mínima e do horizonte; a grade de atendimento só vale para a lista de horários livres.
- Quem não participa recebe 404; o comprador vê só o preço, o avaliador vê preço, comissão e repasse, o vendedor não vê valores.
- O pedido copia o endereço do avaliador; um avaliador sem endereço no perfil não recebe pedidos (409 `INSPECTOR_ADDRESS_MISSING`).
- Os três participantes veem o bairro, a cidade e o estado da avaliação (`meetingArea`) desde o pedido, e o endereço completo (`meetingAddress`) do aceite em diante; em pedido recusado, cancelado ou vencido, o endereço não aparece.
- O avaliador envia o laudo uma única vez: 4 itens (motor, lataria e pintura, suspensão e freios, documentos) e um parecer. Os três participantes o leem em `GET /appointments/:id/report`; antes do envio, a resposta é 404 `REPORT_NOT_FOUND`.
- `AWAITING_PAYMENT`, `PAID`, `REPORT_SUBMITTED` e `DISPUTED` já existem no banco, mas nenhuma rota chega neles ainda.
- Um job roda a cada minuto e marca como `EXPIRED` os agendamentos com prazo vencido. Desligue com `JOBS_ENABLED=false`.

Variáveis novas (ver `.env.example`): `PLATFORM_FEE_BPS` (obrigatória), `MIN_INSPECTION_PRICE_CENTS`, `APPOINTMENT_DURATION_MINUTES`, `APPOINTMENT_MIN_NOTICE_HOURS` e `JOBS_ENABLED`.

## E-mails

- O vendedor é avisado de um pedido novo e, depois da aprovação, o avaliador é avisado. Nos dois casos há 24h para responder. O comprador é avisado da aprovação.
- O resultado também é avisado: a recusa do vendedor, ao comprador; o aceite e a recusa do avaliador, ao comprador e ao vendedor; o laudo pronto, ao comprador.
- O cancelamento (pela rota ou por pausar, vender ou arquivar o anúncio) e o vencimento também avisam. O comprador é avisado sempre, menos quando foi ele quem cancelou; o vendedor, só se já tinha aprovado o pedido; o avaliador, só se já tinha aceitado, e nunca de um vencimento. Quem cancelou não recebe.
- Quando faltam 24 horas para uma avaliação confirmada, o comprador, o vendedor e o avaliador recebem um lembrete. Uma avaliação confirmada com menos de 24 horas de antecedência não tem lembrete.
- Nenhum e-mail traz nome de pessoa, o endereço completo, preço ou o conteúdo do laudo.
- A troca da senha por link também avisa a conta.
- Um perfil de avaliador novo avisa os administradores, e a verificação avisa o avaliador. Estes dois e o da senha são os avisos sem agendamento.
- O aviso entra numa fila no banco, na mesma transação da mudança que o gerou (o lembrete entra por um job a cada minuto). Um job envia a cada minuto, com novas tentativas quando o envio falha, e descarta o aviso que deixou de valer. Com `JOBS_ENABLED=false`, nada é enviado.
- Em desenvolvimento, o `docker compose up -d` sobe o Mailpit, que recebe tudo e mostra em `http://localhost:8025`. Nada sai para fora.

| Variável | O que é |
| --- | --- |
| `EMAIL_ENABLED` | `true` ou `false` (padrão `false`). Com `false`, a fila é gravada e nada é enviado; as outras três podem faltar |
| `SMTP_URL` | `smtp://` ou `smtps://`; pode ter senha |
| `EMAIL_FROM` | Remetente: um endereço, com ou sem nome |
| `WEB_BASE_URL` | Endereço do front (`http` ou `https`), usado nos links |

Os valores do `.env.example` são os do Mailpit. Em produção, use `smtps://` (ou `?requireTLS=true` na `SMTP_URL`).

## Roadmap

- [x] Setup (NestJS + Prisma + Docker)
- [x] Cadastro de usuário
- [x] Login com JWT e guards
- [x] Sessão por cookie `httpOnly`, logout e trava contra outros sites
- [x] Perfil de avaliador, com endereço (só o bairro é público)
- [x] Anúncios de veículos (CRUD + filtros)
- [x] Ciclo de vida do anúncio (pausar, reativar, vender, arquivar)
- [x] Fotos do anúncio (envio, ordem, exclusão; disco local)
- [x] Agendamento de avaliação (pedido, aceite, recusa e cancelamento; o aceite do avaliador confirma)
- [x] Aprovação do vendedor antes do avaliador
- [x] Endereço da avaliação no agendamento (cópia do endereço do avaliador no pedido)
- [x] Expiração automática dos prazos (job a cada minuto)
- [x] Avisos por e-mail de pedido esperando resposta (fila no banco; Mailpit em desenvolvimento)
- [x] Avisos por e-mail do resultado do pedido (confirmado ou recusado) e do laudo pronto
- [x] Avisos por e-mail de pedido aprovado, de cancelamento e de vencimento
- [x] Lembrete por e-mail 24 horas antes da avaliação confirmada
- [x] Confirmação de e-mail por link de uso único
- [x] Troca da senha esquecida por link, com queda dos logins abertos
- [x] Aviso por e-mail de senha trocada
- [x] E-mail confirmado para publicar, pedir avaliação e ser avaliador, e limite de pedidos por conta
- [x] Contrato de erros (`code` em toda resposta de erro, mensagens em pt-BR, `no-store`)
- [x] Contrato para o front (operationId explícito, enums nomeados, listagem de avaliadores paginada e detalhe do avaliador, `roles` no `/auth/me`)
- [x] Horários livres do avaliador (`GET /inspectors/:id/available-slots`, grade fixa de segunda a sábado, das 8h às 18h em Brasília)
- [x] Verificação de avaliadores pelo administrador, com registro e avisos por e-mail
- [x] CPF (criptografado) e data de nascimento da conta
- [x] Confirmação do celular por código (SMS simulado em desenvolvimento)
- [x] CPF, data de nascimento e celular confirmado exigidos para publicar, pedir avaliação e ser avaliador
- [ ] Pagamento retido
- [x] Laudo da avaliação (o avaliador envia, e o agendamento é concluído)
- [ ] Avaliações (nota do avaliador)
- [ ] Busca por proximidade
