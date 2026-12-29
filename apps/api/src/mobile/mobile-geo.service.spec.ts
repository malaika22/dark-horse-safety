import { MobileGeoService } from './mobile-geo.service';

const service = new MobileGeoService({ actor: () => Promise.resolve({}) } as never);
const reply = (body: unknown, status = 200) => jest.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify(body), { status }));

describe('mobile address lookup', () => {
  const before = process.env.GOOGLE_MAPS_API_KEY;
  beforeEach(() => {
    process.env.GOOGLE_MAPS_API_KEY = 'test-key';
    jest.spyOn(service['log'], 'error').mockImplementation();
  });
  afterEach(() => {
    jest.restoreAllMocks();
    if (before === undefined) delete process.env.GOOGLE_MAPS_API_KEY;
    else process.env.GOOGLE_MAPS_API_KEY = before;
  });

  it('returns suggestions with coordinates and skips places without them', async () => {
    reply({ places: [{ id: 'p1', formattedAddress: '410 W Texas Ave', location: { latitude: 31.9, longitude: -102.1 } }, { id: 'p2', formattedAddress: 'No pin' }] });
    expect((await service.autocomplete('u', '410 W Texas')).data.items).toEqual([{ description: '410 W Texas Ave', placeId: 'p1', lat: 31.9, lng: -102.1 }]);
  });

  it('does not call out for a short search', async () => {
    const fetched = reply({});
    expect((await service.autocomplete('u', '41')).data.items).toEqual([]);
    expect(fetched).not.toHaveBeenCalled();
  });

  it('says so when no key is set', async () => {
    delete process.env.GOOGLE_MAPS_API_KEY;
    await expect(service.autocomplete('u', '410 W Texas')).rejects.toMatchObject({ status: 503, response: { code: 'ADDRESS_LOOKUP_NOT_CONFIGURED' } });
  });

  it('finds the address of a pin, or null when there is none', async () => {
    reply({ status: 'OK', results: [{ formatted_address: '410 W Texas Ave' }] });
    expect((await service.reverse('u', '31.9', '-102.1')).data).toEqual({ address: '410 W Texas Ave', lat: 31.9, lng: -102.1 });
    reply({ status: 'ZERO_RESULTS', results: [] });
    expect((await service.reverse('u', '0', '0')).data.address).toBeNull();
  });

  it('refuses a missing coordinate and reports a provider failure', async () => {
    await expect(service.reverse('u', '', '-102.1')).rejects.toMatchObject({ status: 400 });
    await expect(service.reverse('u', '91', '-102.1')).rejects.toMatchObject({ status: 400 });
    reply({ status: 'REQUEST_DENIED' });
    await expect(service.reverse('u', '31.9', '-102.1')).rejects.toMatchObject({ status: 502 });
    reply({}, 500);
    await expect(service.autocomplete('u', '410 W Texas')).rejects.toMatchObject({ status: 502 });
  });
});
