import { gasReading, permitDay, permitExpiresAt, permitWindow } from './permits.data';
import { ptwDetail, ptwFromSheet } from './safety-live.sync';

describe('permit expiry in yard time', () => {
  it('reads the form day + expiration time, overnight on the next day, and a typed date as that day', () => {
    expect(permitExpiresAt('2024-04-10', '08:30 AM', '08:30 PM')).toBe('2024-04-11T01:30:00.000Z');
    expect(permitExpiresAt('2026-01-09', '08:30 AM', '02:00 AM')).toBe('2026-01-10T08:00:00.000Z');
    expect(permitExpiresAt('2023-08-10', '07:00 AM', '08/11/2023')).toBe('2023-08-12T04:59:59.999Z');
    expect(permitExpiresAt('2024-04-10', '08:30 AM', '')).toBe('');
    expect(permitExpiresAt('', '08:30 AM', '08:30 PM')).toBe('');
  });

  it('is active until it runs out, expiring in its last 24 hours, never for a rejected permit', () => {
    const expiresAt = '2026-12-29T00:00:00.000Z';
    expect(permitWindow({ expiresAt, status: 'APPROVED' }, Date.parse('2026-12-28T20:30:00.000Z'))).toEqual({ active: true, expiring: true, expiresIn: 'EXPIRES IN 3H 30M' });
    expect(permitWindow({ expiresAt, status: 'APPROVED' }, Date.parse('2026-12-26T00:00:00.000Z')).expiring).toBe(false);
    expect(permitWindow({ expiresAt, status: 'SUBMITTED' }, Date.parse('2026-12-29T00:00:01.000Z')).active).toBe(false);
    expect(permitWindow({ expiresAt, status: 'REJECTED' }, Date.parse('2026-12-28T20:00:00.000Z')).active).toBe(false);
    expect(permitWindow({ expiresAt: '', status: 'SUBMITTED' }).active).toBe(false);
  });

  it('labels the day with its year', () => expect(permitDay('2026-09-25')).toBe('SEP 25, 2026'));
});

describe('gas readings against the ranges printed on the form', () => {
  it('flags readings past the printed range or overloaded, skips NA, and says when a value is not a number', () => {
    expect(gasReading({ o2: '20.9', lel: '0', h2s: '0', co: '0', norm: 'NA' }, '08:34 AM').status).toBe('RECORDED');
    expect(gasReading({ o2: '20.9', lel: '46' }, '09:51 AM')).toEqual({
      title: '09:51 AM', note: "O2 20.9 · LEL 46 · OUTSIDE THE FORM'S RANGE: LEL 46 (FORM 10%-20%)", status: 'OUT OF LIMIT',
    });
    expect(gasReading({ lel: 'Overload' }, 'x').status).toBe('OUT OF LIMIT');
    expect(gasReading({ o2: '19.4' }, 'x').status).toBe('OUT OF LIMIT');
    expect(gasReading({ o2: 'B' }, 'x').status).toBe('NOT A NUMBER');
  });
});

describe('ptwDetail', () => {
  it('shows the form’s own answers and its signature boxes', () => {
    const detail = ptwDetail({
      service_trucks: 'YES', ventilation: 'COMPLETED', technician: 'Test Person', technician_signature: 'https://www.gocanvas.com/values/1',
      company_rep_signature: '', technican_1_signature: 'https://www.gocanvas.com/values/2',
      atmospheric_readings: [{ o2: '20.9', lel: '12', testing_time: '09:00 AM', sample_location: 'top' }],
    });
    expect(detail.sections[0].items).toEqual([
      { title: 'SERVICE TRUCKS', note: '', status: 'YES' },
      { title: 'VENTILATION', note: '', status: 'COMPLETED' },
    ]);
    expect(detail.sections[1].title).toBe("GAS READINGS · 1 · 1 OUTSIDE THE FORM'S RANGE");
    expect(detail.sections[1].items[0].title).toBe('09:00 AM · TOP');
    expect(detail.signoffs.map((s) => `${s.name}|${s.role}|${s.status}`)).toEqual([
      'T. PERSON|TECHNICIAN|SIGNED', 'DHS SAFETY TECHNICIAN #1|DHS SAFETY TECHNICIAN|SIGNED', 'COMPANY REP|COMPANY REP|NOT SIGNED',
    ]);
  });

  it('takes the monitor, calibration and JSA document from the supplement sheet rows', () => {
    const shared = { 'EXPIRATION TIME': '05:00 PM', 'JSA DOCUMENT #': '54001424-JSA' };
    const form = ptwFromSheet([
      { ...shared, 'MAKE & MODEL': 'BW MAX', 'SERIAL NUMBER.1': 'SN1', 'LAST CALIBRATION DATE': '09/01/2026' },
      { ...shared, 'O2 (19.5% - 23.5%)': '20.9', 'SAMPLE LOCATION': 'TOP' },
    ]);
    expect(form).toMatchObject({
      jsa_document: '54001424-JSA', make_model_serial_number: 'BW MAX · SN1', last_calibration_date: '09/01/2026',
      atmospheric_readings: [{ o2: '20.9', sample_location: 'TOP' }],
    });
  });
});
