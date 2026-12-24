import { Logger } from '@nestjs/common';
import { FakeClock } from '../../test/support/fake-clock.js';
import { AppointmentReminderCron } from './appointment-reminder.cron.js';
import type { AppointmentReminderService } from './appointment-reminder.service.js';

/** Promessa que o teste resolve ou rejeita quando quiser. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('AppointmentReminderCron', () => {
  const NOW = '2030-01-02T12:00:00.000Z';

  let clock: FakeClock;
  let reminder: { enqueueDue: ReturnType<typeof vi.fn> };
  let cron: AppointmentReminderCron;
  let logSpy: ReturnType<typeof vi.spyOn>;
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    clock = new FakeClock(NOW);
    reminder = { enqueueDue: vi.fn().mockResolvedValue(0) };
    cron = new AppointmentReminderCron(
      reminder as unknown as AppointmentReminderService,
      clock,
    );
    logSpy = vi
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);
    errorSpy = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('chama enqueueDue com a hora do relógio injetado', async () => {
    await cron.run();

    expect(reminder.enqueueDue).toHaveBeenCalledTimes(1);
    expect(reminder.enqueueDue).toHaveBeenCalledWith(new Date(NOW));
  });

  it('usa a hora do relógio no momento de cada execução', async () => {
    await cron.run();
    clock.advanceMinutes(1);
    await cron.run();

    expect(reminder.enqueueDue).toHaveBeenNthCalledWith(
      2,
      new Date('2030-01-02T12:01:00.000Z'),
    );
  });

  it('pula a execução quando a anterior ainda não terminou', async () => {
    const pending = deferred<number>();
    reminder.enqueueDue.mockReturnValueOnce(pending.promise);

    const first = cron.run();
    await cron.run();

    expect(reminder.enqueueDue).toHaveBeenCalledTimes(1);
    pending.resolve(0);
    await first;
  });

  it('registra um aviso no log quando pula a execução (execução anterior presa não fica em silêncio)', async () => {
    const warnSpy = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const pending = deferred<number>();
    reminder.enqueueDue.mockReturnValueOnce(pending.promise);

    const first = cron.run();
    await cron.run();

    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      'Execução anterior dos lembretes ainda em andamento; esta foi pulada',
    );
    pending.resolve(0);
    await first;
  });

  it('volta a executar depois que a anterior termina', async () => {
    const pending = deferred<number>();
    reminder.enqueueDue.mockReturnValueOnce(pending.promise);
    const first = cron.run();
    pending.resolve(0);
    await first;

    await cron.run();

    expect(reminder.enqueueDue).toHaveBeenCalledTimes(2);
  });

  it('não lança quando o serviço falha e registra o erro no log', async () => {
    const failure = new Error('banco fora do ar');
    reminder.enqueueDue.mockRejectedValue(failure);

    await expect(cron.run()).resolves.toBeUndefined();

    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy.mock.calls[0]).toEqual([
      'Falha ao pôr os lembretes na fila',
      failure.stack,
    ]);
  });

  it('volta a executar depois de uma falha (a flag é liberada)', async () => {
    reminder.enqueueDue.mockRejectedValueOnce(new Error('falha'));
    await cron.run();

    await cron.run();

    expect(reminder.enqueueDue).toHaveBeenCalledTimes(2);
  });

  it('registra no log a quantidade de lembretes quando é maior que zero', async () => {
    reminder.enqueueDue.mockResolvedValue(2);

    await cron.run();

    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(logSpy).toHaveBeenCalledWith(
      'Lembrete de 2 avaliação(ões) posto na fila',
    );
  });

  it('não registra nada no log quando não há lembrete', async () => {
    await cron.run();

    expect(logSpy).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });
});
