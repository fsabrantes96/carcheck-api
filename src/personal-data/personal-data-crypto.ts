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
const PHONE_ENCRYPTION_INFO = 'carcheck:personal-data:phone-encryption:v1';
const PHONE_HASH_INFO = 'carcheck:personal-data:phone-hash:v1';
const PHONE_CODE_HASH_INFO = 'carcheck:personal-data:phone-code-hash:v1';

function deriveKey(masterKey: Buffer, info: string): Buffer {
  return Buffer.from(
    hkdfSync('sha256', masterKey, Buffer.alloc(0), info, KEY_BYTES),
  );
}

/** Sem a causa e sem o valor: o erro vai para o log. */
function unreadable(): Error {
  return new Error('Não foi possível ler o dado pessoal criptografado');
}

/** AES-256-GCM, com o id do usuário como dado autenticado. */
function encrypt(key: Buffer, value: string, userId: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv, {
    authTagLength: TAG_BYTES,
  });
  cipher.setAAD(Buffer.from(userId, 'utf8'));
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const parts = [iv, cipher.getAuthTag(), data].map((part) =>
    part.toString('base64url'),
  );
  return [VERSION, ...parts].join('.');
}

function decrypt(key: Buffer, encrypted: string, userId: string): string {
  const [version, ...parts] = encrypted.split('.');
  if (version !== VERSION || parts.length !== 3) throw unreadable();
  const [iv, tag, data] = parts.map((part) => Buffer.from(part, 'base64url'));
  // Sem o tamanho conferido, o GCM aceitaria uma tag encurtada.
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw unreadable();

  try {
    const decipher = createDecipheriv(ALGORITHM, key, iv, {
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

function hmac(key: Buffer, value: string): string {
  return createHmac('sha256', key).update(value).digest('hex');
}

/**
 * Criptografa o CPF e o celular (AES-256-GCM, com o id do usuário como dado
 * autenticado, para o texto cifrado não servir em outra conta) e calcula os
 * hashes (HMAC-SHA256): o que garante um CPF e um celular por conta e o do
 * código do SMS. Formato: v1.<iv>.<tag>.<texto cifrado>, em base64url.
 */
export class PersonalDataCrypto {
  private readonly encryptionKey: Buffer;
  private readonly hashKey: Buffer;
  private readonly phoneEncryptionKey: Buffer;
  private readonly phoneHashKey: Buffer;
  private readonly phoneCodeHashKey: Buffer;

  constructor(masterKey: Buffer) {
    this.encryptionKey = deriveKey(masterKey, ENCRYPTION_INFO);
    this.hashKey = deriveKey(masterKey, HASH_INFO);
    this.phoneEncryptionKey = deriveKey(masterKey, PHONE_ENCRYPTION_INFO);
    this.phoneHashKey = deriveKey(masterKey, PHONE_HASH_INFO);
    this.phoneCodeHashKey = deriveKey(masterKey, PHONE_CODE_HASH_INFO);
  }

  encryptCpf(cpf: string, userId: string): string {
    return encrypt(this.encryptionKey, cpf, userId);
  }

  decryptCpf(encrypted: string, userId: string): string {
    return decrypt(this.encryptionKey, encrypted, userId);
  }

  /** Recebe os 11 dígitos, sem pontuação. */
  hashCpf(cpf: string): string {
    return hmac(this.hashKey, cpf);
  }

  encryptPhone(phone: string, userId: string): string {
    return encrypt(this.phoneEncryptionKey, phone, userId);
  }

  decryptPhone(encrypted: string, userId: string): string {
    return decrypt(this.phoneEncryptionKey, encrypted, userId);
  }

  /** Recebe o celular normalizado (normalizePhone). */
  hashPhone(phone: string): string {
    return hmac(this.phoneHashKey, phone);
  }

  /**
   * Com o id do PhoneCode junto: o mesmo código dá um hash diferente em cada
   * linha, e sem a chave não dá para testar o milhão de códigos.
   */
  hashPhoneCode(codeId: string, code: string): string {
    return hmac(this.phoneCodeHashKey, `${codeId}:${code}`);
  }
}
