import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
} from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const VERSION = 'v1';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** Cada uso tem a própria subchave; o texto do info não pode mudar. */
const ENCRYPTION_INFO = 'carcheck:personal-data:cpf-encryption:v1';
const HASH_INFO = 'carcheck:personal-data:cpf-hash:v1';

function deriveKey(masterKey: Buffer, info: string): Buffer {
  return Buffer.from(
    hkdfSync('sha256', masterKey, Buffer.alloc(0), info, KEY_BYTES),
  );
}

/** Sem a causa e sem o valor: o erro vai para o log. */
function unreadable(): Error {
  return new Error('Não foi possível ler o dado pessoal criptografado');
}

/**
 * Criptografa o CPF (AES-256-GCM, com o id do usuário como dado autenticado,
 * para o texto cifrado não servir em outra conta) e calcula o hash que garante
 * um CPF por conta (HMAC-SHA256). Formato: v1.<iv>.<tag>.<texto cifrado>, em
 * base64url.
 */
export class PersonalDataCrypto {
  private readonly encryptionKey: Buffer;
  private readonly hashKey: Buffer;

  constructor(masterKey: Buffer) {
    this.encryptionKey = deriveKey(masterKey, ENCRYPTION_INFO);
    this.hashKey = deriveKey(masterKey, HASH_INFO);
  }

  encryptCpf(cpf: string, userId: string): string {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, this.encryptionKey, iv, {
      authTagLength: TAG_BYTES,
    });
    cipher.setAAD(Buffer.from(userId, 'utf8'));
    const data = Buffer.concat([cipher.update(cpf, 'utf8'), cipher.final()]);
    const parts = [iv, cipher.getAuthTag(), data].map((part) =>
      part.toString('base64url'),
    );
    return [VERSION, ...parts].join('.');
  }

  decryptCpf(encrypted: string, userId: string): string {
    const [version, ...parts] = encrypted.split('.');
    if (version !== VERSION || parts.length !== 3) throw unreadable();
    const [iv, tag, data] = parts.map((part) => Buffer.from(part, 'base64url'));
    // Sem o tamanho conferido, o GCM aceitaria uma tag encurtada.
    if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw unreadable();

    try {
      const decipher = createDecipheriv(ALGORITHM, this.encryptionKey, iv, {
        authTagLength: TAG_BYTES,
      });
      decipher.setAAD(Buffer.from(userId, 'utf8'));
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(data), decipher.final()]).toString(
        'utf8',
      );
    } catch {
      throw unreadable();
    }
  }

  /** Recebe os 11 dígitos, sem pontuação. */
  hashCpf(cpf: string): string {
    return createHmac('sha256', this.hashKey).update(cpf).digest('hex');
  }

  /** Esqueleto. */
  encryptPhone(_phone: string, _userId: string): string {
    return '';
  }

  /** Esqueleto. */
  decryptPhone(_encrypted: string, _userId: string): string {
    return '';
  }

  /** Esqueleto. */
  hashPhone(_phone: string): string {
    return '';
  }

  /** Esqueleto. */
  hashPhoneCode(_codeId: string, _code: string): string {
    return '';
  }
}
