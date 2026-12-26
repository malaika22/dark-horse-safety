import type { PrismaService } from '../../prisma/prisma.service';
import { SafetyLiveSync, SYNC_RETRY_MS } from './safety-live.sync';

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
