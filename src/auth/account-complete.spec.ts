import { isAccountComplete } from './account-complete.js';

const row = { userId: 'user-1' };

describe('isAccountComplete', () => {
  it.each([
    ['as duas linhas', { personalData: row, phone: row }, true],
    ['só a de dados pessoais', { personalData: row, phone: null }, false],
    ['só a de celular', { personalData: null, phone: row }, false],
    ['nenhuma', { personalData: null, phone: null }, false],
    ['as relações undefined', {}, false],
  ])('com %s', (_case, user, expected) => {
    expect(isAccountComplete(user)).toBe(expected);
  });
});
