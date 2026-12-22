import {
  BadRequestException,
  HttpException,
  Injectable,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import type {
  CallHandler,
  ExecutionContext,
  NestInterceptor,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Observable } from 'rxjs';
import { ErrorCode, withCode } from '../common/errors/error-code.js';
import {
  INVALID_BODY_MESSAGE,
  PHOTO_EXTRA_FIELDS_MESSAGE,
  PHOTO_TOO_LARGE_MESSAGE,
  PHOTO_TOO_MANY_FILES_MESSAGE,
  PHOTO_UNEXPECTED_FIELD_MESSAGE,
  UNSUPPORTED_MEDIA_TYPE_MESSAGE,
} from '../common/http/http-error-messages.js';
import { PHOTO_FILE_MAX_BYTES } from '../common/limits.js';

/** Nome do campo do arquivo no multipart. */
export const PHOTO_FIELD = 'file';

/** Arquivo recebido em memória (só o que o código usa do multer). */
export interface UploadedPhoto {
  buffer: Buffer;
  size: number;
}

/**
 * Erros simples (não HttpException) do multer e do busboy que são corpo
 * inválido do cliente: envio interrompido ou Content-Type que o busboy não lê.
 */
const INVALID_BODY_ERRORS = new Set([
  'Request aborted',
  'Request closed',
  'Malformed content type',
]);

/**
 * Troca os erros do multer e do busboy, em inglês e que repetem o nome do
 * campo enviado, pelas respostas do projeto. O que não é do envio passa.
 */
export function translateUploadError(error: unknown): unknown {
  const multerCode = (error as { cause?: { code?: unknown } } | undefined)
    ?.cause?.code;
  if (multerCode === 'LIMIT_FILE_SIZE') {
    return new PayloadTooLargeException(
      withCode(ErrorCode.PAYLOAD_TOO_LARGE, PHOTO_TOO_LARGE_MESSAGE),
    );
  }
  if (multerCode === 'LIMIT_UNEXPECTED_FILE') {
    return new BadRequestException([PHOTO_UNEXPECTED_FIELD_MESSAGE]);
  }
  if (multerCode === 'LIMIT_FILE_COUNT' || multerCode === 'LIMIT_PART_COUNT') {
    return new BadRequestException([PHOTO_TOO_MANY_FILES_MESSAGE]);
  }
  if (typeof multerCode === 'string' && multerCode.includes('FIELD')) {
    return new BadRequestException([PHOTO_EXTRA_FIELDS_MESSAGE]);
  }
  // O Nest já converte o multipart que não é form-data, com mensagem em inglês.
  if (error instanceof HttpException && error.getStatus() === 415) {
    return new UnsupportedMediaTypeException(
      withCode(
        ErrorCode.UNSUPPORTED_MEDIA_TYPE,
        UNSUPPORTED_MEDIA_TYPE_MESSAGE,
      ),
    );
  }
  const malformed =
    error instanceof HttpException
      ? error.getStatus() === 400
      : error instanceof Error && INVALID_BODY_ERRORS.has(error.message);
  return malformed
    ? new BadRequestException(
        withCode(ErrorCode.INVALID_BODY, INVALID_BODY_MESSAGE),
      )
    : error;
}

/**
 * Lê um arquivo (campo "file") para a memória, sem nenhum outro campo. Roda
 * depois dos guards: sem token, o corpo não é lido.
 */
@Injectable()
export class PhotoUploadInterceptor implements NestInterceptor {
  private readonly upload = new (FileInterceptor(PHOTO_FIELD, {
    limits: { fileSize: PHOTO_FILE_MAX_BYTES, files: 1, fields: 0 },
  }))();

  async intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Promise<Observable<unknown>> {
    try {
      // Só a leitura do arquivo rejeita aqui: erro do handler vem no Observable.
      return await this.upload.intercept(context, next);
    } catch (error) {
      throw translateUploadError(error);
    }
  }
}
