import { UnsupportedMediaTypeException } from '@nestjs/common';
import { translateUploadError } from './photo-upload.interceptor.js';

describe('translateUploadError', () => {
  it.each(['Request aborted', 'Request closed'])(
    'envio interrompido pelo cliente (%s) vira 400 INVALID_BODY, não 500',
    (message) => {
      expect(translateUploadError(new Error(message))).toMatchObject({
        status: 400,
        response: {
          code: 'INVALID_BODY',
          message: 'Corpo da requisição inválido',
        },
      });
    },
  );

  it('Content-Type que o busboy não lê vira 400 INVALID_BODY, não 500', () => {
    expect(
      translateUploadError(new Error('Malformed content type')),
    ).toMatchObject({
      status: 400,
      response: {
        code: 'INVALID_BODY',
        message: 'Corpo da requisição inválido',
      },
    });
  });

  it('o 415 do multer, em inglês, vira o 415 do projeto', () => {
    expect(
      translateUploadError(
        new UnsupportedMediaTypeException('Unsupported content type'),
      ),
    ).toMatchObject({
      status: 415,
      response: {
        code: 'UNSUPPORTED_MEDIA_TYPE',
        message: 'Formato da requisição não suportado',
      },
    });
  });

  it('deixa passar intacto um erro que não é do envio', () => {
    const error = new Error('ENOSPC');

    expect(translateUploadError(error)).toBe(error);
  });
});
