import type { Prisma } from '@prisma/client';
import { WorkOrdersService } from '../work-orders/work-orders.service';
import { isJobLabel, jobLabels } from './job-label';

/** The jobs without rows of their own, and the job numbers the client's records mention. */
const db = (jobs: Array<{ id: string; code: string; later: boolean }>, mentioned: string[] = []) => {
  const queries: string[] = [];
  return {
    queries,
    $queryRaw: jest.fn((query: Prisma.Sql) => {
      queries.push(query.sql);
      return Promise.resolve(query.sql.includes('FROM "WorkOrder"') ? jobs : mentioned.map((code) => ({ code })));
    }),
  };
};
const jobs = [{ id: 'w1', code: '901', later: false }, { id: 'w2', code: '902', later: true }, { id: 'w3', code: '903', later: false }];

describe('jobs with no paperwork', () => {
  it('are named by whether they are dated after the last day of the files; one the records mention keeps its status', async () => {
    expect([...(await jobLabels(db(jobs, ['903']) as never))]).toEqual([['w1', 'NO_PAPERWORK'], ['w2', 'SCHEDULED']]);
    expect((await jobLabels(db(jobs) as never, [])).size).toBe(0);
  });

  it('have nothing on any tab of the job page', async () => {
    const one = db(jobs);
    await jobLabels(one as never);
    const sql = one.queries.join('\n');
    for (const source of ['SalesTicket', 'SafetyFormSubmission', 'FleetInspection', 'TimeEntry', 'WorkOrderAsset', 'DispatchAssignment', 'PurchaseOrder', 'CloseoutReview', 'WorkOrderPhoto'])
      expect(sql).toContain(`NOT EXISTS (SELECT 1 FROM "${source}"`);
    for (const dataset of ['air_report', 'equipment_inspection', 'audit', 'supp_document_submittals', 'supp_calibration_gas_readings', 'supp_fleet_inspection_details'])
      expect(sql).toContain(`'${dataset}'`);
  });

  it('read the client records once, not for every page of a list', async () => {
    const one = db(jobs);
    await jobLabels(one as never, ['w1']);
    await jobLabels(one as never, ['w2']);
    expect(one.queries.filter((sql) => sql.includes('"HandoffRecord"'))).toHaveLength(1);
  });

  it('are filtered apart from the completed ones', async () => {
    expect([isJobLabel('SCHEDULED'), isJobLabel('COMPLETE')]).toEqual([true, false]);
    const service = new WorkOrdersService(db(jobs, ['903']) as never, null as never, null as never, null as never, null as never, null as never, null as never, null as never) as unknown as { where(q: object): Promise<{ AND: unknown[] }> };
    const status = async (value: string) => (await service.where({ status: value })).AND.find((part) => JSON.stringify(part).includes('"id"'));
    expect(await status('COMPLETE')).toEqual({ OR: [{ status: 'COMPLETE', id: { notIn: ['w1', 'w2'] } }, { id: { in: [] } }] });
    expect(await status('ON_HOLD,NO_PAPERWORK')).toEqual({ OR: [{ status: 'ON_HOLD' }, { id: { in: ['w1'] } }] });
  });
});
