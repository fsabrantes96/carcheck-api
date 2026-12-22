import { Global, Module } from '@nestjs/common';
import type { Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { PhotosEnv } from './env.validation.js';

/** Onde as fotos ficam e a base das URLs que saem nas respostas. */
export interface PhotosConfig {
  dir: string;
  /** Sem barra no fim. */
  baseUrl: string;
}

/** Token de injeção: `@Inject(PHOTOS_CONFIG) config: PhotosConfig`. */
export const PHOTOS_CONFIG = Symbol('PHOTOS_CONFIG');

const photosConfigProvider: Provider = {
  provide: PHOTOS_CONFIG,
  inject: [ConfigService],
  useFactory: (config: ConfigService<PhotosEnv, true>): PhotosConfig => ({
    dir: config.get('PHOTOS_DIR', { infer: true }),
    baseUrl: config.get('PHOTOS_BASE_URL', { infer: true }),
  }),
};

@Global()
@Module({
  providers: [photosConfigProvider],
  exports: [PHOTOS_CONFIG],
})
export class PhotosConfigModule {}
