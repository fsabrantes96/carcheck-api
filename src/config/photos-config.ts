/** Onde as fotos ficam e a base das URLs que saem nas respostas. */
export interface PhotosConfig {
  dir: string;
  /** Sem barra no fim. */
  baseUrl: string;
}

/** Token de injeção: `@Inject(PHOTOS_CONFIG) config: PhotosConfig`. */
export const PHOTOS_CONFIG = Symbol('PHOTOS_CONFIG');
