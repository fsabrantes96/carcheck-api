/** Versões gravadas de cada foto. */
export const PhotoVariant = {
  /** Largura máxima de 640, para cartões e listas. */
  CARD: 'card',
  /** Lado maior de até 1600. */
  FULL: 'full',
} as const;
export type PhotoVariant = (typeof PhotoVariant)[keyof typeof PhotoVariant];

export const PHOTO_VARIANTS: readonly PhotoVariant[] =
  Object.values(PhotoVariant);

/** Chave no armazenamento: nasce só do uuid e da variante. */
export function photoKey(photoId: string, variant: PhotoVariant): string {
  return `${photoId}-${variant}.webp`;
}

/** URL pública de uma versão (GET /photos/:photoId/:variant). */
export function photoUrl(
  baseUrl: string,
  photoId: string,
  variant: PhotoVariant,
): string {
  return `${baseUrl}/${photoId}/${variant}`;
}
