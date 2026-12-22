import { Semaphore } from './semaphore.js';

describe('Semaphore', () => {
  it('nunca roda mais tarefas ao mesmo tempo que o limite', async () => {
    const semaphore = new Semaphore(2);
    let running = 0;
    let peak = 0;
    const task = async () => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 10));
      running--;
    };

    await Promise.all([1, 2, 3, 4, 5].map(() => semaphore.run(task)));

    expect(peak).toBe(2);
  });
});
