/** O valor devolvido por `fn` ou o erro que ela lançou (ou com que rejeitou). */
export type Attempt<T> = { ok: true; value: T } | { ok: false; error: unknown };

/**
 * Roda `fn` sem deixar o erro escapar. Serve para specs que chamam um símbolo
 * que o commit `test:` acrescenta antes do código (uma ação ou um método
 * novo): sem ele, a falha seria um TypeError; com ele, é o diff do
 * toEqual/toMatchObject. Use só nesses casos.
 */
export async function attempt<T>(
  fn: () => T | Promise<T>,
): Promise<Attempt<T>> {
  try {
    return { ok: true, value: await fn() };
  } catch (error) {
    return { ok: false, error };
  }
}
