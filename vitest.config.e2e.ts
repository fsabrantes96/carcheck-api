import { realpathSync } from 'node:fs';
import { defineConfig } from 'vitest/config';
import {
  E2E_PHOTOS_BASE_URL,
  e2ePhotosDir,
} from './test/support/photos-dir.js';
import { e2eDatabaseUrl } from './test/support/test-database.js';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    // Grafia canônica do cwd, pelo mesmo motivo do vitest.config.ts: sem
    // ela, vi.mock de pacote falha quando o cwd vem com c: minúsculo. As
    // travas (vitest-root.spec.ts e o beforeAll do auth.service.spec.ts) só
    // rodam nos unitários; aqui nada acusa uma volta para root: './'.
    root: realpathSync.native(process.cwd()),
    include: ['test/**/*.e2e-spec.ts'],
    globalSetup: ['./test/support/global-setup.ts'],
    // Sem segredos reais: valores só para os testes. Sobrescrevem o .env.
    env: {
      DATABASE_URL: e2eDatabaseUrl(),
      JWT_SECRET: 'segredo-apenas-para-e2e',
      JWT_EXPIRES_IN_SECONDS: '3600',
      // Fixa o cookie de sessão: sem isto, os e2e locais leriam o .env.
      COOKIE_SECURE: 'true',
      // Chave fictícia e fixa dos dados pessoais, só dos testes.
      PERSONAL_DATA_KEY: Buffer.alloc(32, 7).toString('base64'),
      PLATFORM_FEE_BPS: '1000',
      // Fixa a antecedência mínima: sem isto, os e2e locais leriam o .env e o
      // CI usaria o padrão, e os dois poderiam divergir.
      APPOINTMENT_MIN_NOTICE_HOURS: '48',
      // Sem cron nos e2e: os testes chamam AppointmentExpiryService.expireDue direto.
      JOBS_ENABLED: 'false',
      // Os e2e nunca enviam e-mail de verdade, mesmo com o .env ligando o envio.
      EMAIL_ENABLED: 'false',
      // Sem SMS de verdade, mesmo com o .env usando o simulado.
      SMS_PROVIDER: 'none',
      // Fotos numa pasta temporária, apagada pelo global setup no fim.
      PHOTOS_DIR: e2ePhotosDir(),
      PHOTOS_BASE_URL: E2E_PHOTOS_BASE_URL,
    },
    // Os arquivos dividem o mesmo banco e limpam as tabelas: um por vez.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
