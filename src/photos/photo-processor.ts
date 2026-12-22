export interface ProcessedPhoto {
  full: Buffer;
  card: Buffer;
  /** Da versão full. */
  width: number;
  height: number;
}

/** Esqueleto: a implementação entra no commit seguinte. */
export class PhotoProcessor {
  process(_input: Buffer): Promise<ProcessedPhoto> {
    return Promise.resolve({
      full: Buffer.alloc(0),
      card: Buffer.alloc(0),
      width: 0,
      height: 0,
    });
  }
}
