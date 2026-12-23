/**
 * Validação das variáveis de ambiente das regras de negócio, dos jobs, da documentação, do cookie de sessão, das fotos e do e-mail, feita no boot
 * pelo ConfigModule (opção `validate`). Se algo estiver errado, a aplicação
 * não sobe e a mensagem diz exatamente o que configurar.
 */

import { INSPECTION_PRICE_MAX_CENTS } from '../common/limits.js';

/** Variáveis de regra de negócio já convertidas para número. */
export interface BusinessEnv {
  /** Comissão da plataforma em pontos-base (1000 = 10%). Obrigatória. */
  PLATFORM_FEE_BPS: number;
  /** Preço mínimo da avaliação, em centavos. */
  MIN_INSPECTION_PRICE_CENTS: number;
  /** Duração fixa de uma avaliação, em minutos. */
  APPOINTMENT_DURATION_MINUTES: number;
  /** Antecedência mínima para agendar, em horas. */
  APPOINTMENT_MIN_NOTICE_HOURS: number;
}

interface IntRule {
  min: number;
  max: number;
  /** Ausente = obrigatória. */
  default?: number;
  /** Descrição usada na mensagem de erro. */
  hint: string;
}

/** Horizonte máximo de agendamento (60 dias), em horas. */
const MAX_ADVANCE_HOURS = 60 * 24;

const RULES: Record<keyof BusinessEnv, IntRule> = {
  PLATFORM_FEE_BPS: {
    min: 0,
    max: 10_000,
    hint: 'comissão da plataforma em pontos-base, inteiro entre 0 e 10000 (1000 = 10%)',
  },
  MIN_INSPECTION_PRICE_CENTS: {
    min: 1,
    // Acima do teto do basePriceCents nenhum avaliador seria agendável: a
    // configuração impossível derruba o boot em vez de falhar em silêncio.
    max: INSPECTION_PRICE_MAX_CENTS,
    default: 5000,
    hint: `preço mínimo da avaliação em centavos, inteiro entre 1 e ${INSPECTION_PRICE_MAX_CENTS} (5000 = R$ 50,00)`,
  },
  APPOINTMENT_DURATION_MINUTES: {
    min: 1,
    max: 24 * 60,
    default: 60,
    hint: 'duração da avaliação em minutos, inteiro entre 1 e 1440',
  },
  APPOINTMENT_MIN_NOTICE_HOURS: {
    min: 0,
    max: MAX_ADVANCE_HOURS - 1,
    // 48h: cabem o prazo do vendedor (24h) e o do avaliador (24h).
    default: 48,
    hint: `antecedência mínima em horas, inteiro entre 0 e ${MAX_ADVANCE_HOURS - 1} (menor que o horizonte de 60 dias)`,
  },
};

/** Variáveis dos jobs agendados, já convertidas. */
export interface JobsEnv {
  /** Liga os jobs agendados (cron). Padrão true; os e2e usam false. */
  JOBS_ENABLED: boolean;
}

const JOBS_ENABLED_DEFAULT = true;
const JOBS_ENABLED_HINT = 'liga os jobs agendados, true ou false (padrão true)';

/** Variável da documentação servida pela instância, já convertida. */
export interface DocsEnv {
  /**
   * Serve o Swagger UI (/docs) e o JSON do OpenAPI (/docs-json). Padrão
   * true; desligar em produção (risco 61). Não afeta o openapi.json.
   */
  DOCS_ENABLED: boolean;
}

const DOCS_ENABLED_DEFAULT = true;
const DOCS_ENABLED_HINT =
  'liga o Swagger UI (/docs) e o JSON do OpenAPI (/docs-json), true ou false (padrão true; desligue em produção)';

/** Variável do cookie de sessão, já convertida. */
export interface CookieEnv {
  /**
   * Cookie de sessão só por https (atributo Secure e prefixo __Host- no nome).
   * Padrão true, para esquecer a variável em produção ser seguro; false só em
   * desenvolvimento em http.
   */
  COOKIE_SECURE: boolean;
}

const COOKIE_SECURE_DEFAULT = true;
const COOKIE_SECURE_HINT =
  'cookie de sessão só por https, true ou false (padrão true; false só em desenvolvimento em http)';

/** Variáveis das fotos dos anúncios, já conferidas. */
export interface PhotosEnv {
  /** Pasta das fotos no disco. Padrão ./uploads. */
  PHOTOS_DIR: string;
  /**
   * Base das URLs das fotos nas respostas, sem barra no fim. O padrão aponta
   * para localhost: em produção, precisa ser definida.
   */
  PHOTOS_BASE_URL: string;
}

/** Variáveis do envio de e-mails, já conferidas. */
export interface EmailEnv {
  /** Liga o envio. Padrão false. A fila é gravada mesmo com o envio desligado. */
  EMAIL_ENABLED: boolean;
  /** Só conferidas (e usadas) com EMAIL_ENABLED=true. Pode conter senha. */
  SMTP_URL?: string;
  EMAIL_FROM?: string;
  /** Base dos links do front nos e-mails, sem barra no fim. */
  WEB_BASE_URL?: string;
}

const EMAIL_ENABLED_DEFAULT = false;
const EMAIL_ENABLED_HINT =
  'liga o envio de e-mails, true ou false (padrão false)';

/**
 * Um endereço só, sem vírgula nem quebra de linha, com ou sem nome. O ":" fora
 * do nome é recusado, para uma URL não passar por endereço.
 */
const EMAIL_FROM_PATTERN =
  /^(?:[^<>@,;\r\n]*<[^\s<>@,;:]+@[^\s<>@,;:]+>|[^\s<>@,;:]+@[^\s<>@,;:]+)$/;

/** O único parâmetro aceito: os da URL venceriam as opções do código. */
const SMTP_QUERY_PATTERN = /^\?requireTLS=(true|false)$/;

/** URL smtp:// ou smtps:// com servidor, sem fragmento. */
function isSmtpUrl(text: string): boolean {
  if (!/^smtps?:\/\//i.test(text) || !URL.canParse(text)) return false;
  const extra = text.search(/[?#]/);
  if (extra >= 0 && !SMTP_QUERY_PATTERN.test(text.slice(extra))) return false;
  const { hostname } = new URL(text);
  // O nodemailer aplica ao host as regras de uma URL http, mais estritas que
  // as de smtp:, e o erro dele traz a URL inteira, com a senha.
  return hostname !== '' && URL.canParse(`http://${hostname}`);
}

/** Como a parseBaseUrl, mas sem usuário nem senha: a URL vai nos e-mails. */
function parseWebBaseUrl(text: string): string | undefined {
  const base = parseBaseUrl(text, '');
  if (base === undefined) return undefined;
  const { username, password } = new URL(base);
  return username === '' && password === '' ? base : undefined;
}

/** Parece uma URL com credenciais, qualquer que seja a variável. */
function looksLikeCredentials(raw: unknown): boolean {
  return typeof raw === 'string' && raw.includes('://') && raw.includes('@');
}

interface EmailRule {
  name: 'SMTP_URL' | 'EMAIL_FROM' | 'WEB_BASE_URL';
  hint: string;
  /** Devolve o valor aceito, ou undefined se for inválido. */
  parse: (text: string) => string | undefined;
  /** O valor pode ter senha: nunca entra na mensagem de erro. */
  secret?: boolean;
}

const EMAIL_RULES: EmailRule[] = [
  {
    name: 'SMTP_URL',
    hint: 'servidor de envio, URL smtp:// ou smtps://, sem fragmento e sem parâmetros além de requireTLS=true|false',
    parse: (text) => (isSmtpUrl(text) ? text : undefined),
    secret: true,
  },
  {
    name: 'EMAIL_FROM',
    hint: 'remetente: um endereço, com ou sem nome (ex.: Nome <a@dominio>)',
    parse: (text) => (EMAIL_FROM_PATTERN.test(text) ? text : undefined),
  },
  {
    name: 'WEB_BASE_URL',
    hint: 'endereço do front, URL http ou https absoluta, sem usuário, senha, query nem fragmento',
    parse: parseWebBaseUrl,
  },
];

/** Confere as variáveis exigidas com o envio ligado. */
function validateEmailSettings(
  config: Record<string, unknown>,
  parsed: EmailEnv,
  problems: string[],
): void {
  for (const { name, hint, parse, secret } of EMAIL_RULES) {
    const raw = config[name];
    if (raw === undefined || (typeof raw === 'string' && raw.trim() === '')) {
      problems.push(`${name} é obrigatória com EMAIL_ENABLED=true: ${hint}.`);
      continue;
    }
    const value = typeof raw === 'string' ? parse(raw.trim()) : undefined;
    if (value === undefined) {
      const received =
        secret || looksLikeCredentials(raw)
          ? ''
          : ` (recebido: ${JSON.stringify(raw)})`;
      problems.push(`${name} inválida${received}: ${hint}.`);
      continue;
    }
    parsed[name] = value;
  }
}

const PHOTOS_DIR_DEFAULT = './uploads';
const PHOTOS_BASE_URL_DEFAULT = 'http://localhost:3000/photos';

/** Ausente ou em branco → `fallback`; o que não é texto → undefined. */
function parseText(raw: unknown, fallback: string): string | undefined {
  if (raw === undefined) return fallback;
  if (typeof raw !== 'string') return undefined;
  return raw.trim() || fallback;
}

/** URL http(s) absoluta, sem query nem fragmento; devolve sem a barra final. */
function parseBaseUrl(raw: unknown, fallback: string): string | undefined {
  const text = parseText(raw, fallback);
  // O "//" é exigido no texto: o URL aceita "http:fotos", que não é absoluta.
  if (
    text === undefined ||
    !/^https?:\/\//i.test(text) ||
    /[?#]/.test(text) ||
    !URL.canParse(text)
  ) {
    return undefined;
  }
  return text.replace(/\/+$/, '');
}

/**
 * Lê um boolean do ambiente: ausente ou vazio → `fallback`; "true"/"false"
 * sem diferenciar maiúsculas e com espaços em volta; boolean já convertido
 * passa direto. Qualquer outro valor → undefined (inválido).
 */
function parseBoolean(raw: unknown, fallback: boolean): boolean | undefined {
  if (typeof raw === 'boolean') return raw;
  if (raw === undefined) return fallback;
  if (typeof raw !== 'string') return undefined;
  const text = raw.trim().toLowerCase();
  if (text === '') return fallback;
  if (text === 'true') return true;
  if (text === 'false') return false;
  return undefined;
}

/**
 * Os jobs agendados estão ligados? Mesma leitura do validateEnv; é a condição
 * do ConditionalModule (lida do process.env). Valor inválido não liga nada,
 * mas nem chega aqui: o validateEnv já derrubou o boot.
 */
export function isJobsEnabled(env: Record<string, unknown>): boolean {
  return parseBoolean(env.JOBS_ENABLED, JOBS_ENABLED_DEFAULT) === true;
}

/**
 * A documentação (/docs, /docs-json) é servida? Mesma leitura do validateEnv;
 * é lida do process.env no configureApp. Valor inválido não liga (falha
 * fechada), mas nem chega aqui: o validateEnv já derrubou o boot.
 */
export function isDocsEnabled(env: Record<string, unknown>): boolean {
  return parseBoolean(env.DOCS_ENABLED, DOCS_ENABLED_DEFAULT) === true;
}

function parseInteger(raw: unknown): number | undefined {
  if (typeof raw === 'number')
    return Number.isSafeInteger(raw) ? raw : undefined;
  if (typeof raw !== 'string') return undefined;
  const text = raw.trim();
  if (!/^-?\d+$/.test(text)) return undefined;
  const value = Number(text);
  return Number.isSafeInteger(value) ? value : undefined;
}

/**
 * Confere e converte as variáveis de regra de negócio. Devolve a configuração
 * recebida com esses valores já como número; lança um Error listando todos os
 * problemas encontrados.
 */
export function validateEnv(
  config: Record<string, unknown>,
): Record<string, unknown> &
  BusinessEnv &
  JobsEnv &
  DocsEnv &
  CookieEnv &
  PhotosEnv &
  EmailEnv {
  const problems: string[] = [];
  const parsed = {} as BusinessEnv &
    JobsEnv &
    DocsEnv &
    CookieEnv &
    PhotosEnv &
    EmailEnv;

  for (const [name, rule] of Object.entries(RULES) as [
    keyof BusinessEnv,
    IntRule,
  ][]) {
    const raw = config[name];
    const missing =
      raw === undefined || (typeof raw === 'string' && raw.trim() === '');

    if (missing) {
      if (rule.default === undefined) {
        problems.push(`${name} é obrigatória: ${rule.hint}.`);
      } else {
        parsed[name] = rule.default;
      }
      continue;
    }

    const value = parseInteger(raw);
    if (value === undefined || value < rule.min || value > rule.max) {
      problems.push(
        `${name} inválida (recebido: ${JSON.stringify(raw)}): ${rule.hint}.`,
      );
      continue;
    }
    parsed[name] = value;
  }

  const jobsEnabled = parseBoolean(config.JOBS_ENABLED, JOBS_ENABLED_DEFAULT);
  if (jobsEnabled === undefined) {
    problems.push(
      `JOBS_ENABLED inválida (recebido: ${JSON.stringify(config.JOBS_ENABLED)}): ${JOBS_ENABLED_HINT}.`,
    );
  } else {
    parsed.JOBS_ENABLED = jobsEnabled;
  }

  const docsEnabled = parseBoolean(config.DOCS_ENABLED, DOCS_ENABLED_DEFAULT);
  if (docsEnabled === undefined) {
    problems.push(
      `DOCS_ENABLED inválida (recebido: ${JSON.stringify(config.DOCS_ENABLED)}): ${DOCS_ENABLED_HINT}.`,
    );
  } else {
    parsed.DOCS_ENABLED = docsEnabled;
  }

  const cookieSecure = parseBoolean(
    config.COOKIE_SECURE,
    COOKIE_SECURE_DEFAULT,
  );
  if (cookieSecure === undefined) {
    problems.push(
      `COOKIE_SECURE inválida (recebido: ${JSON.stringify(config.COOKIE_SECURE)}): ${COOKIE_SECURE_HINT}.`,
    );
  } else {
    parsed.COOKIE_SECURE = cookieSecure;
  }

  const photosDir = parseText(config.PHOTOS_DIR, PHOTOS_DIR_DEFAULT);
  if (photosDir === undefined) {
    problems.push('PHOTOS_DIR inválida: caminho da pasta das fotos.');
  } else {
    parsed.PHOTOS_DIR = photosDir;
  }

  const photosBaseUrl = parseBaseUrl(
    config.PHOTOS_BASE_URL,
    PHOTOS_BASE_URL_DEFAULT,
  );
  if (photosBaseUrl === undefined) {
    problems.push(
      `PHOTOS_BASE_URL inválida (recebido: ${JSON.stringify(config.PHOTOS_BASE_URL)}): URL http ou https absoluta, sem query nem fragmento (padrão ${PHOTOS_BASE_URL_DEFAULT}).`,
    );
  } else {
    parsed.PHOTOS_BASE_URL = photosBaseUrl;
  }

  const emailEnabled = parseBoolean(
    config.EMAIL_ENABLED,
    EMAIL_ENABLED_DEFAULT,
  );
  if (emailEnabled === undefined) {
    problems.push(
      `EMAIL_ENABLED inválida (recebido: ${JSON.stringify(config.EMAIL_ENABLED)}): ${EMAIL_ENABLED_HINT}.`,
    );
  } else {
    parsed.EMAIL_ENABLED = emailEnabled;
    if (emailEnabled) validateEmailSettings(config, parsed, problems);
  }

  if (problems.length > 0) {
    throw new Error(
      `Configuração inválida. Corrija as variáveis de ambiente (veja o .env.example):\n- ${problems.join('\n- ')}`,
    );
  }

  return { ...config, ...parsed };
}
