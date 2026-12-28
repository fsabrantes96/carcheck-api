import { isValidCpf, maskCpf, normalizeCpf } from './cpf.js';

// Todos fictícios, só com os dígitos verificadores certos.
describe('CPF', () => {
  it.each([
    ['com pontuação', '529.982.247-25'],
    ['com espaços nas pontas', '  52998224725  '],
    ['com pontuação e espaços', ' 529.982.247-25 '],
    ['só com dígitos', '52998224725'],
  ])('normaliza o CPF %s para os 11 dígitos', (_case, value) => {
    expect(normalizeCpf(value)).toBe('52998224725');
  });

  it.each(['529982247-25', '529.982.24725', '529 982 247 25'])(
    'não aceita a pontuação fora do formato (%s)',
    (value) => {
      expect(isValidCpf(normalizeCpf(value))).toBe(false);
    },
  );

  it('deixa intacto o que não é texto', () => {
    expect(normalizeCpf(52998224725)).toBe(52998224725);
  });

  it.each(['52998224725', '11144477735', '12345678909'])(
    'aceita %s',
    (value) => {
      expect(isValidCpf(value)).toBe(true);
    },
  );

  it.each([
    ['o primeiro dígito verificador errado', '52998224733'],
    ['o segundo dígito verificador errado', '52998224724'],
    ['os dígitos todos 0', '00000000000'],
    ['os dígitos todos 1', '11111111111'],
    ['os dígitos todos 9', '99999999999'],
    ['10 dígitos', '5299822472'],
    ['12 dígitos', '529982247250'],
    ['letras', '5299822472A'],
    ['um número em vez de texto', 52998224725],
    ['nada', undefined],
  ])('recusa o CPF com %s', (_case, value) => {
    expect(isValidCpf(value)).toBe(false);
  });

  it('mascara tudo menos os dois últimos dígitos', () => {
    expect(maskCpf('12345678909')).toBe('***.***.***-09');
  });
});
