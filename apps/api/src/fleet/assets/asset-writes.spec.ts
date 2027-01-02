import { NotFoundException } from '@nestjs/common';
import { AssetsService } from './assets.service';

/** The service over a catalog of two assets; `holder` has TST-1 checked out. */
function service(holder = '') {
  const svc = new AssetsService({} as never);
  const any = svc as unknown as Record<string, unknown>;
  const items = ['TST-1', 'TST-2'].map((assetCode) => ({ assetCode, blockingDispatch: false, exceptions: [] }));
  any.catalog = jest.fn().mockResolvedValue(items);
  any.readProfile = jest.fn().mockResolvedValue({ checkedOutTo: holder });
  any.detail = jest.fn().mockRejectedValue(new NotFoundException('Asset NOPE not found'));
  any.move = jest.fn().mockResolvedValue({});
  return { svc, move: any.move as jest.Mock };
}

describe('asset writes', () => {
  it('moves nothing when one of the chosen assets does not exist', async () => {
    const { svc, move } = service();
    await expect(svc.bulk(['TST-1', 'NOPE'], 'MOVE', 'YARD')).rejects.toThrow('not found');
    expect(move).not.toHaveBeenCalled();
    await expect(svc.bulk(['TST-1', 'TST-2'], 'MOVE', 'YARD')).resolves.toMatchObject({ data: { updated: 2 } });
  });

  it('does not hand an asset that is out to somebody else', async () => {
    await expect(service('A. TECH').svc.checkout('TST-1', 'B. TECH')).rejects.toThrow('checked out to A. TECH');
  });

  it('takes nothing out of service without a reason', async () => {
    await expect(service().svc.bulk(['TST-1'], 'OUT_OF_SERVICE', undefined, 'A. BOSS', '  ')).rejects.toThrow('why it is out of service');
  });

  it('refuses a return date in the past', async () => {
    await expect(service().svc.checkout('TST-1', 'B. TECH', '2020-01-01')).rejects.toThrow('already past');
  });
});
