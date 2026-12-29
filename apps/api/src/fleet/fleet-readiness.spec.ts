import { assetReadiness, assetSerial, isSerial, clientRecord, equipmentType } from './assets/assets.service';
import { answersForAsset } from './inspections/inspections.service';
import { repairInfo } from './repair-requests/repair-requests.service';
import { truckReadiness } from './trucks/trucks.snapshot';

describe('truckReadiness', () => {
  it('weights equipment, calibration, inspections, repairs and inventory', () => {
    const empty = { assets: 2, calibrations: 0, calibExpired: 0, inspections: 0, inspFailed: 0, openRepairs: 0, inventoryTracked: 0, inventoryShort: 0 };
    expect(truckReadiness(empty).weighted).toBe(100);
    // 1 of 2 calibrations expired: calibration 50 -> 100 - 0.25 * 50
    expect(truckReadiness({ ...empty, calibrations: 2, calibExpired: 1 }).weighted).toBe(88);
    expect(truckReadiness({ ...empty, assets: 0 }).equipment).toBe(60);
  });
});

describe('assetReadiness', () => {
  it('subtracts the same penalties the assets list always used', () => {
    expect(assetReadiness({ calibration: 'EXPIRED', failed: true, open: false, out: false }).readiness).toBe(25);
    expect(assetReadiness({ calibration: 'DUE SOON', failed: false, open: true, out: false }).readiness).toBe(68);
    expect(assetReadiness({ calibration: 'CURRENT', failed: false, open: false, out: true }).readiness).toBe(0);
  });
});

describe('answersForAsset', () => {
  const sig = { 'EMPLOYEE SIGNATURE': 'https://x/1', 'PICTURE OF EQUIPMENT': 'https://x/2' };
  it('drops signatures, photos and links', () => {
    expect(answersForAsset([{ ...sig, COMMENTS: 'ok', 'CYLINDER #1 PSI': 'https://x/3' }], 'Scba')).toEqual([
      { label: 'COMMENTS', value: 'ok' },
    ]);
  });
  it('picks the line whose description matches the asset', () => {
    const lines = [
      { ...sig, DESCRIPTION: 'SCBA', COMMENTS: 'cracked strap' },
      { ...sig, DESCRIPTION: 'Cylinder', COMMENTS: 'fine' },
    ];
    expect(answersForAsset(lines, 'Scba')).toEqual([
      { label: 'DESCRIPTION', value: 'SCBA' },
      { label: 'COMMENTS', value: 'cracked strap' },
    ]);
  });
  it('shows nothing when lines cannot be told apart', () => {
    const lines = [
      { DESCRIPTION: 'Hose', COMMENTS: 'a' },
      { DESCRIPTION: 'Mask', COMMENTS: 'b' },
    ];
    expect(answersForAsset(lines, 'Scba')).toEqual([]);
    expect(answersForAsset([{ DESCRIPTION: 'Hose', COMMENTS: 'same' }, { DESCRIPTION: 'Mask', COMMENTS: 'same' }], 'Scba')).toEqual([
      { label: 'COMMENTS', value: 'same' },
    ]);
  });
});

describe('repairInfo', () => {
  it('marks handoff priority as unset until picked in the app', () => {
    expect(repairInfo({ code: 'REP-H-1', status: 'OPEN' }, {}, 'A. TECH')).toEqual({
      reportedBy: 'A. TECH',
      priorityUnset: true,
      closedAt: null,
      returnedTo: null,
    });
    expect(repairInfo({ code: 'REP-H-1', status: 'OPEN' }, { prioritySet: true }, null).priorityUnset).toBe(false);
    expect(repairInfo({ code: 'REP-0001', status: 'OPEN' }, {}, null).priorityUnset).toBe(false);
  });
  it('takes the close date from the latest closing event', () => {
    const extra = {
      timeline: [
        { id: '2', label: 'RESOLVED · RETURNED TO DHS-1011', at: '2026-02-10T00:00:00.000Z' },
        { id: '1', label: 'IN REPAIR', at: '2026-02-01T00:00:00.000Z' },
      ],
    };
    expect(repairInfo({ code: 'REP-0001', status: 'CLOSED' }, extra, null).closedAt?.toISOString()).toBe(
      '2026-02-10T00:00:00.000Z',
    );
    expect(repairInfo({ code: 'REP-0001', status: 'IN_REPAIR' }, extra, null).closedAt).toBeNull();
  });
});

describe('asset fields from the client data', () => {
  it('counts a failed latest calibration like an expired one', () => {
    expect(assetReadiness({ calibration: 'FAILED', failed: false, open: false, out: false }).readiness).toBe(55);
  });

  it('uses the client asset_type as the equipment type', () => {
    expect(equipmentType(' Gas Detection ')).toBe('GAS DETECTION');
    expect(equipmentType('')).toBe('');
  });

  it('never shows the asset code as its serial', () => {
    expect(assetSerial('DHS-4000', 'DHS-4000', '', 'M02004023615')).toBe('M02004023615');
    expect(assetSerial('DHS-4000', 'dhs-4000', null)).toBe('');
  });

  it('skips what is written in the serial box but is no serial', () => {
    expect(['N/S', 'n /a', '1', 'Small', 'DHS-', 'DHS 4001', 'Dhs-4004', 'TST-9'].filter((value) => isSerial(value, 'TST-9'))).toEqual([]);
    expect(assetSerial('DHS-4000', 'DHS-4004', '917872')).toBe('917872');
  });

  it('keeps a remark written in the hydro date box apart from a date', () => {
    const box = (value: string) => clientRecord({ 'Hydro / Posi (last reported)': value }, {});
    expect(box('10/24')).toEqual([{ label: 'Hydro / posi (last reported)', value: '10/24' }]);
    expect(box('Needs replaced')).toEqual([{ label: 'Written in the hydro date box', value: 'Needs replaced' }]);
    expect(box('/')).toEqual([]);
  });

  it('shows only the client fields that have a value', () => {
    const rows = clientRecord({ Status: 'Active', 'Needs Review': '' }, { vehicle_details: { license_plate: '0000', vin: 'V1' } });
    expect(rows).toEqual([
      { label: 'Register status', value: 'Active' },
      { label: 'VIN', value: 'V1' },
    ]);
  });
});
