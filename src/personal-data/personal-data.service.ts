import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { CLOCK } from '../common/clock/clock.js';
import type { Clock } from '../common/clock/clock.js';
import { ErrorCode, withCode } from '../common/errors/error-code.js';
import { isUniqueViolationOn } from '../common/prisma/prisma-errors.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  brazilianDayOf,
  INVALID_BIRTH_DATE_MESSAGE,
  isAdult,
} from './birth-date.js';
import { PersonalDataResponseDto } from './dto/personal-data-response.dto.js';
import type { SavePersonalDataDto } from './dto/save-personal-data.dto.js';
import { PersonalDataCrypto } from './personal-data-crypto.js';

/** Os nomes dos índices únicos na migration add_personal_data. */
const ACCOUNT_INDEX = 'PersonalData_pkey';
const CPF_INDEX = 'PersonalData_cpfHash_key';

const alreadySaved = () =>
  new ConflictException(
    withCode(
      ErrorCode.PERSONAL_DATA_ALREADY_SAVED,
      'O CPF e a data de nascimento já foram salvos.',
    ),
  );

const cpfTaken = () =>
  new ConflictException(
    withCode(
      ErrorCode.CPF_ALREADY_REGISTERED,
      'Este CPF já está em uso em outra conta.',
    ),
  );

/**
 * CPF e data de nascimento da própria conta: gravados uma vez, sem rota para
 * mudar nem apagar. O CPF em texto puro não chega ao Prisma, então não aparece
 * em erro nem em log do banco.
 */
@Injectable()
export class PersonalDataService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly crypto: PersonalDataCrypto,
  ) {}

  async save(
    userId: string,
    dto: SavePersonalDataDto,
  ): Promise<PersonalDataResponseDto> {
    const now = this.clock.now();
    const today = brazilianDayOf(now);
    // Sai como erro de validação, igual aos do DTO.
    if (dto.birthDate > today) {
      throw new BadRequestException([INVALID_BIRTH_DATE_MESSAGE]);
    }

    const saved = await this.prisma.personalData.findUnique({
      where: { userId },
      select: { userId: true },
    });
    if (saved) throw alreadySaved();

    if (!isAdult(dto.birthDate, today)) {
      throw new BadRequestException(
        withCode(ErrorCode.UNDERAGE, 'É preciso ter 18 anos ou mais.'),
      );
    }

    // A unicidade é do banco: duas chamadas ao mesmo tempo passam pela
    // checagem acima, e o índice violado diz qual foi o caso.
    try {
      await this.prisma.personalData.create({
        data: {
          userId,
          cpfEncrypted: this.crypto.encryptCpf(dto.cpf, userId),
          cpfHash: this.crypto.hashCpf(dto.cpf),
          birthDate: new Date(`${dto.birthDate}T00:00:00.000Z`),
          createdAt: now,
        },
      });
    } catch (error) {
      if (isUniqueViolationOn(error, ACCOUNT_INDEX)) throw alreadySaved();
      if (isUniqueViolationOn(error, CPF_INDEX)) throw cpfTaken();
      throw error;
    }

    return PersonalDataResponseDto.from(dto);
  }

  async get(userId: string): Promise<PersonalDataResponseDto> {
    const data = await this.prisma.personalData.findUnique({
      where: { userId },
      select: { cpfEncrypted: true, birthDate: true },
    });
    if (!data) return PersonalDataResponseDto.from(null);
    return PersonalDataResponseDto.from({
      cpf: this.crypto.decryptCpf(data.cpfEncrypted, userId),
      birthDate: data.birthDate.toISOString().slice(0, 10),
    });
  }
}
