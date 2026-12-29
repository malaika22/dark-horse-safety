import type { AuthUser } from '../../common/decorators/current-user.decorator';
import type { RecordEventsService } from '../../common/services/record-events.service';
import type { PrismaService } from '../../prisma/prisma.service';
import { cardTrucks, jobTrucks, noteTruck } from './job-trucks';

const db = (listed = true) =>
  ({
    $queryRaw: () =>
      Promise.resolve([
        ...(listed ? [{ name: 'dhs-9001 ', listed: true }] : []),
        { name: 'DHS-9001', listed: false },
        { name: 'DHS-9009', listed: false },
      ]),
    employee: { findMany: () => Promise.resolve([{ assignedTruck: 'dhs-9002' }]) },
    dispatchAssignment: {
      findMany: () =>
        Promise.resolve([
          { workOrderId: 'two', truckName: 'DHS-9002', employee: { firstName: 'Ann', lastName: 'One' } },
          { workOrderId: 'two', truckName: 'DHS-9001', employee: { firstName: 'Bo', lastName: 'Two' } },
          { workOrderId: 'gone', truckName: 'DHS-9003' },
        ]),
    },
    workOrderAsset: {
      findMany: () =>
        Promise.resolve([
          { workOrderId: 'two', assetCode: 'DHS-9009' },
          { workOrderId: 'client', assetCode: 'DHS-9009' },
          { workOrderId: 'client', assetCode: 'DHS-9001' },
        ]),
    },
  }) as unknown as PrismaService;

describe('the trucks of a job', () => {
  it("are its technicians' trucks; the ones named on the job only where nobody has one", async () => {
    const trucks = await jobTrucks(db());
    // With several, each says whose it is.
    expect(trucks.get('two')).toEqual([{ name: 'DHS-9001', old: false, people: [expect.stringMatching(/two/i)] }, { name: 'DHS-9002', old: false, people: [expect.stringMatching(/one/i)] }]);
    expect(trucks.get('client')).toEqual([{ name: 'DHS-9001', old: false }, { name: 'DHS-9009', old: true }]);
    // A truck that has left the fleet stays on the job.
    expect(trucks.get('gone')).toEqual([{ name: 'DHS-9003', old: true }]);
    expect(trucks.has('none')).toBe(false);
  });

  it('are all current where the client has no vehicle list to go by', async () => {
    expect((await jobTrucks(db(false))).get('client')!.map((truck) => truck.old)).toEqual([false, false]);
  });

  it("show on a card as the technician's own, and never as another technician's", async () => {
    const of = await cardTrucks(db(), [{ workOrderId: 'two', truckName: null }]);
    expect(of({ workOrderId: 'two', truckName: 'DHS-9002' })).toEqual([{ name: 'DHS-9002', old: false }]);
    expect(of({ workOrderId: 'two', truckName: null })).toEqual([]);
    expect(of({ workOrderId: 'client', truckName: null }).map((truck) => truck.name)).toEqual(['DHS-9001', 'DHS-9009']);
  });

  it('leave a line in the history only when one changes', async () => {
    const record = jest.fn();
    const note = (from: string | null, to: string | null) => noteTruck({ record } as unknown as RecordEventsService, {} as never, {} as AuthUser, { workOrderId: 'w', assignmentId: 'a', technician: 'Q. TECH', from, to });
    await note('DHS-9001', 'DHS-9001');
    await note(null, null);
    expect(record).not.toHaveBeenCalled();
    await note('DHS-9001', null);
    expect(record).toHaveBeenCalledWith({}, expect.objectContaining({ id: 'w', action: 'TRUCK_CHANGED', old: { truck: 'DHS-9001' }, new: { truck: null, assignmentId: 'a', technician: 'Q. TECH' } }));
  });
});
