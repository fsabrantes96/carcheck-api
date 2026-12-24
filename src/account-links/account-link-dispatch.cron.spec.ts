import { Logger } from '@nestjs/common';
import { FakeClock } from '../../test/support/fake-clock.js';
import { AccountLinkDispatchCron } from './account-link-dispatch.cron.js';
import type { AccountLinkDispatchService } from './account-link-dispatch.service.js';

/** Promessa que o teste resolve quando quiser. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe('AccountLinkDispatchCron', () => {
  const NOW = '2030-01-02T12:00:00.000Z';

  let clock: FakeClock;
  let dispatch: { dispatchDue: ReturnType<typeof vi.fn> };
  let cron: AccountLinkDispatchCron;
  let logSpy: ReturnType<typeof vi.spyOn>;
  let warnSpy: ReturnType<typeof vi.spyOn>;
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    clock = new FakeClock(NOW);
    dispatch = { dispatchDue: vi.fn().mockResolvedValue(0) };
    cron = new AccountLinkDispatchCron(
      dispatch as unknown as AccountLinkDispatchService,
      clock,
    );
    logSpy = vi
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);
    warnSpy = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    errorSpy = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('chama dispatchDue com a hora do relógio no momento de cada execução', async () => {
    await cron.run();
    clock.advanceMinutes(1);
    await cron.run();

    expect(dispatch.dispatchDue.mock.calls).toEqual([
      [new Date(NOW)],
      [new Date('2030-01-02T12:01:00.000Z')],
    ]);
  });

  it('pula a execução, com um aviso, quando a anterior ainda não terminou', async () => {
    const pending = deferred<number>();
    dispatch.dispatchDue.mockReturnValueOnce(pending.promise);

    const first = cron.run();
    await cron.run();

    expect(dispatch.dispatchDue).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      'Execução anterior do envio de links ainda em andamento; esta foi pulada',
    );
    pending.resolve(0);
    await first;
  });

  it('volta a executar depois que a anterior termina', async () => {
    await cron.run();
    await cron.run();

    expect(dispatch.dispatchDue).toHaveBeenCalledTimes(2);
  });

  it('não lança quando o serviço falha, registra o erro e libera a próxima execução', async () => {
    const failure = new Error('banco fora do ar');
    dispatch.dispatchDue.mockRejectedValueOnce(failure);

    await expect(cron.run()).resolves.toBeUndefined();
    await cron.run();

    expect(errorSpy.mock.calls).toEqual([
      ['Falha ao enviar os links pendentes', failure.stack],
    ]);
    expect(dispatch.dispatchDue).toHaveBeenCalledTimes(2);
  });

  it('registra no log a quantidade enviada só quando é maior que zero', async () => {
    await cron.run();
    expect(logSpy).not.toHaveBeenCalled();

    dispatch.dispatchDue.mockResolvedValue(2);
    await cron.run();

    expect(logSpy.mock.calls).toEqual([['2 link(s) enviado(s)']]);
  });
});
