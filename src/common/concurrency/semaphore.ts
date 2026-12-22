/** Esqueleto: a implementação entra no commit seguinte. */
export class Semaphore {
  constructor(readonly limit: number) {}

  run<T>(task: () => Promise<T>): Promise<T> {
    return task();
  }
}
