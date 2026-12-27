import type { PrismaService } from '../../prisma/prisma.service';
import { dashboardFigures, SafetyLiveSync, SYNC_RETRY_MS } from './safety-live.sync';

describe('SafetyLiveSync', () => {
  afterEach(() => jest.useRealTimers());

  it('retries the boot sync with backoff until one gets through', async () => {
    jest.useFakeTimers();
    const sync = new SafetyLiveSync({} as PrismaService);
    const load = jest
      .spyOn(sync as unknown as { load(): Promise<boolean> }, 'load')
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    jest.spyOn(sync['log'], 'warn').mockImplementation(() => undefined);

    sync.onModuleInit();
    await jest.advanceTimersByTimeAsync(0);
    expect(load).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(SYNC_RETRY_MS[0]);
    expect(load).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(SYNC_RETRY_MS[1]);
    expect(load).toHaveBeenCalledTimes(3);
    await jest.advanceTimersByTimeAsync(SYNC_RETRY_MS[3] * 2);
    expect(load).toHaveBeenCalledTimes(3);
  });
});

describe('dashboardFigures documents', () => {
  const counts = { hoursRolling: 0, cycle: 'C1', bbsTechs: 0, activeTechs: 0, inspectionsDone: 0, inspectionsDue: 0, trained: 0 };

  it("reports the cycle's work orders with forms filed, as the HR and operations dashboards do", () => {
    const docs = dashboardFigures([], [], [], [], { ...counts, cycleWorkOrders: 29, docsMissing: 13 }).documents;
    expect(docs.submitted).toBe('55% 16 of 29 work orders filed');
    expect(docs.missing).toBe(13);
  });

  it('shows no percentage when the cycle has no work orders', () => {
    const docs = dashboardFigures([], [], [], [], { ...counts, cycleWorkOrders: 0, docsMissing: 0 }).documents;
    expect(docs.submitted).toBe('—');
    expect(docs.missing).toBe(0);
  });
});
