const read = (options: PositionOptions) => new Promise<GeolocationPosition>((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, reject, options));

const DENIED = "Location is blocked for this site. Click the icon left of the address bar, set Location to Allow, then try again. You can also enter the place by hand.";
const UNKNOWN = "This device could not find its location. Turn on location in its settings, or enter the place by hand.";

/** Where this device is. Rejects with words the person can act on. */
export async function currentPosition(): Promise<{ lat: number; lng: number }> {
  if (typeof navigator === "undefined" || !navigator.geolocation) throw new Error(UNKNOWN);
  const denied = (err: unknown) => (err as GeolocationPositionError | undefined)?.code === 1;
  try {
    // A computer without GPS often never answers the exact question, but does answer the rough one.
    const { coords } = await read({ enableHighAccuracy: true, timeout: 8000 }).catch((err: unknown) => {
      if (denied(err)) throw err;
      return read({ enableHighAccuracy: false, timeout: 12000, maximumAge: 60000 });
    });
    return { lat: coords.latitude, lng: coords.longitude };
  } catch (err) {
    throw new Error(denied(err) ? DENIED : UNKNOWN);
  }
}
