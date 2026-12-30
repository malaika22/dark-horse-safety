import { BadGatewayException, BadRequestException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { MobileContext } from './mobile-context.service';

type GooglePlace = { id?: string; displayName?: { text?: string }; formattedAddress?: string; location?: { latitude?: number; longitude?: number } };

/** Address search and pin lookup for the home address screen. Uses Google Maps with GOOGLE_MAPS_API_KEY. */
@Injectable()
export class MobileGeoService {
  private readonly log = new Logger(MobileGeoService.name);

  constructor(private readonly ctx: MobileContext) {}

  private key() {
    const key = process.env.GOOGLE_MAPS_API_KEY?.trim();
    if (!key) {
      throw new ServiceUnavailableException({ code: 'ADDRESS_LOOKUP_NOT_CONFIGURED', message: 'Address lookup is not set up yet. Type the full address instead.' });
    }
    return key;
  }

  /** The provider's error is logged by status only: its URL holds the technician's location. */
  private async call<T>(what: string, url: string, init?: RequestInit): Promise<T> {
    let status = 'no response';
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(6000) });
      if (res.ok) return (await res.json()) as T;
      status = String(res.status);
    } catch {
      // timeout or network error
    }
    this.log.error(`${what} failed: ${status}`);
    throw new BadGatewayException({ code: 'ADDRESS_LOOKUP_FAILED', message: 'Address lookup is not available right now. Try again.' });
  }

  /** GEO-1 */
  async autocomplete(userId: string, q?: string) {
    await this.ctx.actor(userId);
    const text = q?.trim() ?? '';
    if (text.length < 3) return { data: { items: [] } };
    if (text.length > 200) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'The search is too long.', details: { q: 'At most 200 characters.' } });
    // Text Search answers with coordinates in one call; Autocomplete would need a details call per suggestion.
    const body = await this.call<{ places?: GooglePlace[] }>('Address search', 'https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': this.key(), 'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress,places.location' },
      body: JSON.stringify({ textQuery: text, regionCode: 'US', languageCode: 'en', pageSize: 6 }),
    });
    const items = (body.places ?? []).flatMap((p) =>
      p.id && p.formattedAddress && p.location?.latitude != null && p.location.longitude != null
        ? [{ title: p.displayName?.text?.trim() || null, description: p.formattedAddress, placeId: p.id, lat: p.location.latitude, lng: p.location.longitude }]
        : [],
    );
    return { data: { items } };
  }

  /** GEO-2 */
  async reverse(userId: string, latRaw?: string, lngRaw?: string) {
    await this.ctx.actor(userId);
    const lat = latRaw?.trim() ? Number(latRaw) : NaN;
    const lng = lngRaw?.trim() ? Number(lngRaw) : NaN;
    const details: Record<string, string> = {};
    if (!(Math.abs(lat) <= 90)) details.lat = 'lat must be a number from -90 to 90.';
    if (!(Math.abs(lng) <= 180)) details.lng = 'lng must be a number from -180 to 180.';
    if (Object.keys(details).length) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'lat and lng are required.', details });
    // Geocoding v4: the older /maps/api/geocode refuses Google's free demo key. Nothing found is an empty answer.
    const body = await this.call<{ results?: { formattedAddress?: string }[] }>('Pin lookup', `https://geocode.googleapis.com/v4/geocode/location/${lat},${lng}?languageCode=en&regionCode=US`, {
      headers: { 'X-Goog-Api-Key': this.key(), 'X-Goog-FieldMask': 'results.formattedAddress' },
    });
    return { data: { address: body.results?.[0]?.formattedAddress ?? null, lat, lng } };
  }
}
