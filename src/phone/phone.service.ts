import { randomUUID, timingSafeEqual } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { CLOCK } from '../common/clock/clock.js';
import type { Clock } from '../common/clock/clock.js';
import { ErrorCode, withCode } from '../common/errors/error-code.js';
import { lockUser } from '../common/prisma/lock-user.js';
import { isUniqueViolationOn } from '../common/prisma/prisma-errors.js';
import { errorCodeOf } from '../email/email-common.js';
import { PersonalDataCrypto } from '../personal-data/personal-data-crypto.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SMS_SENDER } from '../sms/sms-sender.js';
import type { SmsSender } from '../sms/sms-sender.js';
import { PhoneResponseDto } from './dto/phone-response.dto.js';
import { generatePhoneCode, phoneCodeSms } from './phone-code.js';
import {
  PHONE_CODE_DAILY_MAX,
  PHONE_CODE_DAILY_WINDOW_MS,
  PHONE_CODE_MAX_ATTEMPTS,
  PHONE_CODE_REQUEST_INTERVAL_MS,
  PHONE_CODE_TTL_MS,
} from './phone.constants.js';

/** O nome do índice único na migration add_phone_verification. */
const PHONE_INDEX = 'AccountPhone_phoneHash_key';

/** O código mais recente primeiro, com desempate. */
const NEWEST_FIRST = [{ createdAt: 'desc' as const }, { id: 'desc' as const }];

const alreadyConfirmed = () =>
  new ConflictException(
    withCode(
      ErrorCode.PHONE_ALREADY_CONFIRMED,
      'Este celular já está confirmado.',
    ),
  );

const tooMany = (code: ErrorCode, message: string) =>
  new HttpException(withCode(code, message), HttpStatus.TOO_MANY_REQUESTS);

const codeExpired = () =>
  new BadRequestException(
    withCode(
      ErrorCode.PHONE_CODE_EXPIRED,
      'Este código não vale mais. Peça um novo.',
    ),
  );

const codeInvalid = () =>
  new BadRequestException(
    withCode(
      ErrorCode.PHONE_CODE_INVALID,
      'Código errado. Confira e tente de novo.',
    ),
  );

const phoneTaken = () =>
  new ConflictException(
    withCode(
      ErrorCode.PHONE_ALREADY_REGISTERED,
      'Este celular já está em uso em outra conta.',
    ),
  );

const sendFailed = () =>
  new ServiceUnavailableException(
    withCode(
      ErrorCode.SMS_SEND_FAILED,
      'Não foi possível enviar o SMS agora. Tente de novo em instantes.',
    ),
  );

/**
 * Confirmação do celular da própria conta por um código enviado por SMS. O
 * celular em texto puro e o código não chegam ao Prisma nem vão para o log.
 */
@Injectable()
export class PhoneService {
  private readonly logger = new Logger(PhoneService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly crypto: PersonalDataCrypto,
    @Inject(SMS_SENDER) private readonly sms: SmsSender | null,
  ) {}

  /** Recebe o celular normalizado. */
  async requestCode(userId: string, phone: string): Promise<void> {
    // Sem provedor não há o que gravar.
    if (!this.sms) throw sendFailed();

    const id = randomUUID();
    const code = generatePhoneCode();
    const phoneHash = this.crypto.hashPhone(phone);

    await this.prisma.$transaction(async (tx) => {
      // Em fila por conta: os limites são contados depois da trava.
      await lockUser(tx, userId);
      const now = this.clock.now();

      // Celular de outra conta não é recusado aqui, para a rota não dizer
      // quais celulares têm cadastro.
      const current = await tx.accountPhone.findUnique({
        where: { userId },
        select: { phoneHash: true },
      });
      if (current?.phoneHash === phoneHash) throw alreadyConfirmed();

      const last = await tx.phoneCode.findFirst({
        where: { userId },
        orderBy: NEWEST_FIRST,
        select: { createdAt: true },
      });
      if (
        last &&
        now.getTime() - last.createdAt.getTime() <
          PHONE_CODE_REQUEST_INTERVAL_MS
      ) {
        throw tooMany(
          ErrorCode.PHONE_CODE_TOO_SOON,
          'Você acabou de pedir um código. Espere um minuto e tente de novo.',
        );
      }

      const since = new Date(now.getTime() - PHONE_CODE_DAILY_WINDOW_MS);
      const byAccount = await tx.phoneCode.count({
        where: { userId, createdAt: { gt: since } },
      });
      const byPhone = await tx.phoneCode.count({
        where: { phoneHash, createdAt: { gt: since } },
      });
      if (
        byAccount >= PHONE_CODE_DAILY_MAX ||
        byPhone >= PHONE_CODE_DAILY_MAX
      ) {
        throw tooMany(
          ErrorCode.PHONE_CODE_DAILY_LIMIT,
          'Você já pediu códigos demais. Tente de novo mais tarde.',
        );
      }

      await tx.phoneCode.updateMany({
        where: { userId, usedAt: null, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.phoneCode.create({
        data: {
          id,
          userId,
          phoneEncrypted: this.crypto.encryptPhone(phone, userId),
          phoneHash,
          codeHash: this.crypto.hashPhoneCode(id, code),
          createdAt: now,
          expiresAt: new Date(now.getTime() + PHONE_CODE_TTL_MS),
        },
      });
    });

    // Fora da transação: o envio não segura a trava nem uma conexão.
    try {
      await this.sms.send({ id, to: phone, text: phoneCodeSms(code) });
    } catch (error) {
      await this.prisma.phoneCode.updateMany({
        where: { id, revokedAt: null },
        data: { revokedAt: this.clock.now() },
      });
      // Nunca a mensagem do erro, que pode citar o destinatário.
      this.logger.warn(
        `Falha ao enviar o SMS do código ${id}: ${errorCodeOf(error)}`,
      );
      throw sendFailed();
    }
  }

  async confirm(userId: string, code: string): Promise<PhoneResponseDto> {
    let result: { failure: HttpException } | { phoneEncrypted: string };
    try {
      result = await this.prisma.$transaction(async (tx) => {
        await lockUser(tx, userId);
        const now = this.clock.now();

        const latest = await tx.phoneCode.findFirst({
          where: { userId },
          orderBy: NEWEST_FIRST,
        });
        if (
          !latest ||
          latest.usedAt ||
          latest.revokedAt ||
          latest.expiresAt.getTime() <= now.getTime() ||
          latest.attempts >= PHONE_CODE_MAX_ATTEMPTS
        ) {
          return { failure: codeExpired() };
        }

        if (!this.matches(latest, code)) {
          const attempts = latest.attempts + 1;
          const exhausted = attempts >= PHONE_CODE_MAX_ATTEMPTS;
          await tx.phoneCode.update({
            where: { id: latest.id },
            data: { attempts, revokedAt: exhausted ? now : null },
          });
          // Devolvido, e não lançado: o erro dentro da transação desfaria a
          // contagem da tentativa.
          return { failure: exhausted ? codeExpired() : codeInvalid() };
        }

        await tx.phoneCode.update({
          where: { id: latest.id },
          data: { usedAt: now },
        });
        const phone = {
          phoneEncrypted: latest.phoneEncrypted,
          phoneHash: latest.phoneHash,
          confirmedAt: now,
        };
        await tx.accountPhone.upsert({
          where: { userId },
          create: { userId, ...phone },
          update: phone,
        });
        return { phoneEncrypted: latest.phoneEncrypted };
      });
    } catch (error) {
      // A unicidade é do banco: a transação inteira é desfeita, e o celular
      // que a conta já tinha continua valendo.
      if (isUniqueViolationOn(error, PHONE_INDEX)) throw phoneTaken();
      throw error;
    }

    if ('failure' in result) throw result.failure;
    return PhoneResponseDto.from(
      this.crypto.decryptPhone(result.phoneEncrypted, userId),
    );
  }

  async get(userId: string): Promise<PhoneResponseDto> {
    const saved = await this.prisma.accountPhone.findUnique({
      where: { userId },
      select: { phoneEncrypted: true },
    });
    return PhoneResponseDto.from(
      saved ? this.crypto.decryptPhone(saved.phoneEncrypted, userId) : null,
    );
  }

  private matches(
    row: { id: string; codeHash: string },
    code: string,
  ): boolean {
    return timingSafeEqual(
      Buffer.from(this.crypto.hashPhoneCode(row.id, code), 'hex'),
      Buffer.from(row.codeHash, 'hex'),
    );
  }
}
