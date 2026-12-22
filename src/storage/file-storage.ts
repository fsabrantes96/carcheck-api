/**
 * Armazenamento de arquivos por chave. A chave é montada pelo código (uuid e
 * variante), nunca com texto do usuário. Hoje só existe o disco local; outro
 * destino entra aqui sem mudar quem usa.
 */
export interface FileStorage {
  save(key: string, data: Buffer): Promise<void>;
  /** null quando o arquivo não existe. */
  read(key: string): Promise<Buffer | null>;
  /** Apagar um arquivo que não existe não é erro. */
  delete(key: string): Promise<void>;
}

/** Token de injeção: `@Inject(FILE_STORAGE) storage: FileStorage`. */
export const FILE_STORAGE = Symbol('FILE_STORAGE');
