/**
 * Limites de entrada da API. Fazem parte do contrato: cada constante é usada
 * ao mesmo tempo pelo class-validator (`@MaxLength`, `@Max`...) e pelo
 * Swagger (`@ApiProperty({ maxLength, maximum })`), de onde o front gera os
 * tipos. Mude o valor aqui, nunca no DTO.
 *
 * Todos os números ficam abaixo de 2.147.483.647, o teto das colunas `Int`
 * (32 bits) do Postgres: acima disso o banco rejeita e a API respondia 500.
 */

import { InspectionItem, Specialty } from '../generated/prisma/client.js';

// Usuário
export const NAME_MIN_LENGTH = 2;
export const NAME_MAX_LENGTH = 100;
/** Teto de endereço de e-mail do RFC 5321. */
export const EMAIL_MAX_LENGTH = 254;
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 72;
/** O bcrypt só considera os primeiros 72 bytes (UTF-8) da senha. */
export const PASSWORD_MAX_BYTES = 72;

// Dados pessoais da conta
/** 000.000.000-00, com a pontuação. */
export const CPF_MAX_LENGTH = 14;
/** aaaa-mm-dd. */
export const BIRTH_DATE_LENGTH = 10;

// Celular da conta
/** O maior formato aceito, +55 (15) 99999-1234, cabe com folga. */
export const PHONE_MAX_LENGTH = 20;
/** Dígitos do código enviado por SMS. */
export const PHONE_CODE_LENGTH = 6;

// Links da conta (o código que vem no link do e-mail)
export const LINK_TOKEN_MIN_LENGTH = 1;
export const LINK_TOKEN_MAX_LENGTH = 128;

// Localização (anúncio, perfil do avaliador e filtros)
export const CITY_MIN_LENGTH = 2;
export const CITY_MAX_LENGTH = 100;
/** Sigla do estado. */
export const STATE_LENGTH = 2;

// Anúncio
export const LISTING_TITLE_MIN_LENGTH = 5;
export const LISTING_TITLE_MAX_LENGTH = 120;
export const LISTING_DESCRIPTION_MIN_LENGTH = 20;
export const LISTING_DESCRIPTION_MAX_LENGTH = 2000;
export const LISTING_PRICE_MIN_CENTS = 1;
/** R$ 10.000.000,00. */
export const LISTING_PRICE_MAX_CENTS = 1_000_000_000;
/** Os filtros de preço de GET /listings aceitam 0 (sem piso). */
export const PRICE_FILTER_MIN_CENTS = 0;

// Veículo (e filtros de GET /listings)
export const VEHICLE_BRAND_MIN_LENGTH = 2;
export const VEHICLE_BRAND_MAX_LENGTH = 100;
export const VEHICLE_MODEL_MIN_LENGTH = 1;
export const VEHICLE_MODEL_MAX_LENGTH = 100;
export const VEHICLE_YEAR_MIN = 1950;
/**
 * Ano que vem. Calculado quando o módulo carrega: um processo que atravessa
 * o Ano-Novo continua com o teto antigo até reiniciar (ver docs/audit.md).
 */
export const VEHICLE_YEAR_MAX = new Date().getFullYear() + 1;
/**
 * A regra do ano no Swagger. O VEHICLE_YEAR_MAX não entra como `maximum` no
 * OpenAPI: mudaria o openapi.json a cada virada de ano.
 */
export const VEHICLE_YEAR_DESCRIPTION = `Ano do veículo, de ${VEHICLE_YEAR_MIN} até o ano atual + 1`;
export const VEHICLE_MILEAGE_MIN_KM = 0;
export const VEHICLE_MILEAGE_MAX_KM = 2_000_000;

// Perfil do avaliador
export const INSPECTOR_BIO_MIN_LENGTH = 20;
export const INSPECTOR_BIO_MAX_LENGTH = 2000;
/** Especialidades: pelo menos uma e no máximo todas as do enum, sem repetir. */
export const SPECIALTIES_MIN_ITEMS = 1;
export const SPECIALTIES_MAX_ITEMS = Object.values(Specialty).length;
export const SERVICE_RADIUS_MIN_KM = 1;
export const SERVICE_RADIUS_MAX_KM = 200;
/** Descrição do campo depreciado no Swagger, na entrada e na resposta. */
export const SERVICE_RADIUS_DESCRIPTION =
  'Raio de atendimento em km. Não é usado desde a versão de teste: o avaliador não se desloca, o local da avaliação é o endereço dele';
// Endereço do avaliador (o CEP é validado pelo formato)
export const ADDRESS_STREET_MIN_LENGTH = 3;
export const ADDRESS_STREET_MAX_LENGTH = 120;
export const ADDRESS_NUMBER_MIN_LENGTH = 1;
export const ADDRESS_NUMBER_MAX_LENGTH = 20;
export const ADDRESS_COMPLEMENT_MAX_LENGTH = 60;
export const ADDRESS_NEIGHBORHOOD_MIN_LENGTH = 2;
export const ADDRESS_NEIGHBORHOOD_MAX_LENGTH = 100;
/**
 * Piso do DTO. O mínimo de negócio (MIN_INSPECTION_PRICE_CENTS, configurável)
 * é aplicado pelo InspectorsService no cadastro e na edição do perfil (400) e
 * de novo ao criar o agendamento; por ser configurável, não fica no DTO.
 */
export const INSPECTION_PRICE_MIN_CENTS = 0;
/** R$ 5.000,00. Também é o teto de MIN_INSPECTION_PRICE_CENTS no validateEnv. */
export const INSPECTION_PRICE_MAX_CENTS = 500_000;

// Laudo da avaliação. Os tamanhos são contados em code points, como o
// char_length dos CHECKs da migration add_inspection_report.
/** Exatamente um de cada item do enum. */
export const REPORT_ITEMS_COUNT = Object.values(InspectionItem).length;
export const REPORT_CONCLUSION_MIN_LENGTH = 20;
export const REPORT_CONCLUSION_MAX_LENGTH = 2000;
export const REPORT_NOTE_MAX_LENGTH = 500;

// Paginação
export const PAGE_MIN = 1;
export const PAGE_LIMIT_MIN = 1;
export const PAGE_LIMIT_DEFAULT = 20;
export const PAGE_LIMIT_MAX = 50;
/** No máximo 10.000 registros pulados (`skip`) numa listagem pública. */
export const MAX_SKIPPED_ROWS = 10_000;
/**
 * Teto de `page` nas listagens públicas e do dono (PageQueryDto). 10.000 ÷ 50
 * = 200: com qualquer `limit`, `skip` não passa de 10.000.
 */
export const PAGE_MAX = Math.floor(MAX_SKIPPED_ROWS / PAGE_LIMIT_MAX);
/** Teto de GET /appointments (lista do próprio usuário), mantido desde o risco 49. */
export const APPOINTMENTS_PAGE_MAX = 10_000;

/**
 * Faixa de anos de startsFrom e startsBefore. O padrão do DTO aceita os
 * séculos inteiros das duas constantes: o mínimo precisa terminar em 00 e o
 * máximo em 99.
 */
export const APPOINTMENTS_PERIOD_YEAR_MIN = 1900;
export const APPOINTMENTS_PERIOD_YEAR_MAX = 2099;
/** Tamanho máximo de startsFrom e startsBefore: aaaa-mm-ddThh:mm:ss.sss±hh:mm. */
export const APPOINTMENTS_DATE_TIME_MAX_LENGTH = 29;

// Corpo da requisição
/** Padrão do body-parser do Express, configurado de forma explícita. */
export const BODY_SIZE_LIMIT = '100kb';
/**
 * Content-Types de corpo que a API lê (um parser registrado para cada um no
 * configureApp). Corpo de outro tipo, ou sem Content-Type, recebe 415 antes
 * do roteamento (rejectUnsupportedContentType). 'multipart/form-data' não
 * entra aqui: o middleware o libera só na rota do envio de foto.
 */
export const ACCEPTED_BODY_CONTENT_TYPES: readonly string[] = [
  'application/json',
  'application/x-www-form-urlencoded',
];

// Fotos dos anúncios
export const PHOTOS_PER_LISTING_MAX = 10;
/** Tamanho máximo do arquivo recebido (10 MB). */
export const PHOTO_FILE_MAX_BYTES = 10 * 1024 * 1024;
/** Pixels da imagem recebida, conferidos antes de decodificar. */
export const PHOTO_MAX_INPUT_PIXELS = 50_000_000;
/** Largura máxima da versão card. */
export const PHOTO_CARD_MAX_WIDTH = 640;
/** Lado maior máximo da versão full. */
export const PHOTO_FULL_MAX_SIDE = 1600;
/** Imagens processadas ao mesmo tempo; o resto espera (memória). */
export const PHOTO_PROCESSING_CONCURRENCY = 2;

// Horários livres do avaliador (GET /inspectors/:id/available-slots)
/** Tamanho do texto aaaa-mm-dd do parâmetro `from`. */
export const AVAILABLE_SLOTS_FROM_LENGTH = 10;
export const AVAILABLE_SLOTS_DAYS_MIN = 1;
export const AVAILABLE_SLOTS_DAYS_MAX = 14;
export const AVAILABLE_SLOTS_DAYS_DEFAULT = 7;
