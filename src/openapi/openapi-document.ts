import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { OpenAPIObject } from '@nestjs/swagger';
import {
  APPOINTMENT_RESPONSE_MODELS,
  APPOINTMENT_RESPONSE_SCHEMA_NAME,
  appointmentResponseSchema,
} from '../appointments/dto/appointment-response.dto.js';
import { sessionCookieName } from '../config/session-cookie-config.js';
import { applyEnumDescriptions } from './enum-descriptions.js';

/**
 * Documento OpenAPI da API. Uma única função para o /docs-json (configureApp)
 * e para o openapi.json versionado (src/openapi/openapi.spec.ts), então os
 * dois nunca divergem. Não depende do ambiente nem da data: o arquivo só muda
 * quando o código muda.
 */
export function buildOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('CarCheck API')
    .setDescription(
      'As rotas autenticadas usam o cookie de sessão, gravado pelo POST /auth/login. O header Authorization com Bearer também é aceito, para testes e ferramentas. Em qualquer rota, uma escrita vinda de outro site recebe 403 FORBIDDEN.',
    )
    .setVersion('0.1')
    // O nome é o de produção: o documento não depende do ambiente.
    .addCookieAuth(sessionCookieName(true), undefined, 'session')
    .build();
  const document = SwaggerModule.createDocument(app, config, {
    operationIdFactory: missingOperationId,
    // As variantes que a união referencia entram aqui também, para o documento
    // não depender do @ApiExtraModels do controller.
    extraModels: [...APPOINTMENT_RESPONSE_MODELS],
  });
  // Uniões (oneOf) não são classes, então o Nest não as registra como schema
  // nomeado: entram aqui e as rotas as referenciam por $ref.
  document.components ??= {};
  document.components.schemas ??= {};
  document.components.schemas[APPOINTMENT_RESPONSE_SCHEMA_NAME] =
    appointmentResponseSchema();
  applyEnumDescriptions(document);
  return document;
}

/**
 * Toda rota declara o operationId com @ApiOperationId('<verbo><Recurso>'),
 * desacoplado do nome do método. A lib chama esta
 * factory em toda rota e o valor explícito a sobrescreve; uma rota sem ele
 * fica com este sentinela, que o teste de contrato reprova.
 */
export function missingOperationId(
  controllerKey: string,
  methodKey: string,
): string {
  return `MISSING_OPERATION_ID_${controllerKey}_${methodKey}`;
}

/** Formato do openapi.json: 2 espaços e quebra de linha no fim. */
export function serializeOpenApiDocument(document: OpenAPIObject): string {
  return `${JSON.stringify(document, null, 2)}\n`;
}
