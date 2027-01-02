import { isEquipment, requirement, type Piece, type RuleFacts } from './required-equipment';

const piece = (assetCode: string, equipmentType: string, more: Partial<Piece> = {}): Piece => ({ assetCode, equipmentType, assetLabel: assetCode, name: '', model: '', exceptions: [], exceptionLabel: null, onJob: false, ...more });
const rule = (more: Partial<RuleFacts> = {}): RuleFacts => ({ id: 'r', equipment: '4-GAS MONITOR', qty: 1, per: 'JOB', enforcement: 'BLOCKS_DISPATCH', substitutes: null, condition: null, overrides: [], ...more });
const job = { customerId: 'c', technicians: 2, trucks: 1 };
const overdue = { exceptions: ['CALIBRATION_EXPIRED'], exceptionLabel: 'CALIBRATION EXPIRED' };

describe('required equipment', () => {
  it('matches whole words, whatever the dashes and plurals', () => {
    expect(isEquipment('4-Gas Monitors', piece('A', '4 GAS MONITOR'))).toBe(true);
    expect(isEquipment('AIR TRAILER', piece('A', '', { name: 'Cascade air trailer 12' }))).toBe(true);
    // Any gas monitor is not a 4-gas monitor, and "AIR" is not in "REPAIR KIT".
    expect(isEquipment('4-GAS MONITOR', piece('A', 'GAS MONITOR'))).toBe(false);
    expect(isEquipment('AIR', piece('A', 'REPAIR KIT'))).toBe(false);
    expect(isEquipment(' - ', piece('A', 'GAS MONITOR'))).toBe(false);
  });

  it('is ready with a good piece, even with an overdue one beside it', () => {
    const pieces = [piece('OLD', '4 GAS MONITOR', overdue), piece('GOOD', '4 GAS MONITOR')];
    expect(requirement(rule(), pieces, job)).toMatchObject({ state: 'READY', label: 'ON TRUCK · READY', assets: ['GOOD'], found: 2 });
    expect(requirement(rule(), [piece('J', '4 GAS MONITOR', { onJob: true })], job).label).toBe('ON JOB · READY');
  });

  it('says what is wrong with the only piece', () => {
    expect(requirement(rule(), [piece('OLD', '4 GAS MONITOR', overdue)], job)).toMatchObject({ state: 'ATTENTION', label: 'CALIBRATION EXPIRED' });
    expect(requirement(rule(), [piece('BAD', '4 GAS MONITOR', { exceptions: ['OUT_OF_SERVICE'], exceptionLabel: 'OUT OF SERVICE' })], job)).toMatchObject({ state: 'BLOCKED', label: 'OUT OF SERVICE' });
    expect(requirement(rule(), [], job)).toMatchObject({ state: 'NOT_FOUND', label: 'NOT FOUND' });
  });

  it('counts per technician, and by the customer override', () => {
    const one = [piece('A', '4 GAS MONITOR')];
    expect(requirement(rule({ per: 'TECHNICIAN' }), one, job)).toMatchObject({ needed: 2, label: '1 OF 2 FOUND', state: 'NOT_FOUND' });
    expect(requirement(rule({ overrides: [{ customerId: 'c', qty: 3 }] }), one, job).needed).toBe(3);
    expect(requirement(rule({ overrides: [{ customerId: 'other', qty: 3 }] }), one, job).needed).toBe(1);
  });

  it('takes a substitute, and names it', () => {
    expect(requirement(rule({ substitutes: 'Altair 5X, 5-gas monitor' }), [piece('X', '', { model: 'Altair 5X' })], job)).toMatchObject({ state: 'READY', substitute: 'X' });
  });
});
