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

  it('deixa passar intacto um erro que não é do envio', () => {
    const error = new Error('ENOSPC');

    expect(translateUploadError(error)).toBe(error);
  });
});
