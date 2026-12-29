import { YARD_TZ, yardTodayYmd, yardYmd } from "./yard-time";

export type PositionSource = "CLOCK_IN" | "CLOCK_OUT" | "PHOTO" | "FORM" | "CHECK_IN";
type JobName = { id: string; code: string; customerName: string; siteName: string | null };

/** Of one day (API operations/dispatch/positions). A place is where the phone was at `at`: it is sent at single moments only. */
export type LastPositions = {
  day: string;
  technicians: Array<{ id: string; name: string; source: PositionSource; at: string; place: { lat: number; lng: number }; job: JobName | null; milesToSite: number | null }>;
  /** `nearHome`: a place was sent, but from near this person's home, so it is not given. */
  withoutPosition: Array<{ id: string; name: string; nearHome: boolean; jobs: Array<{ id: string; code: string }> }>;
  jobs: Array<JobName & { place: { lat: number; lng: number } | null; technicians: string[] }>;
};

const DID: Record<PositionSource, string> = {
  CLOCK_IN: "Clocked in",
  CLOCK_OUT: "Clocked out",
  PHOTO: "Took a photo",
  FORM: "Sent a form",
  CHECK_IN: "Checked in for on-call",
};

/** "07:04" on the Texas clock, as time entries show it. */
export const clockText = (at: Date) => at.toLocaleTimeString("en-US", { timeZone: YARD_TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** "Clocked in 07:04": what the phone sent the place with, and when. */
export const sentWords = ({ source, at }: { source: PositionSource; at: string }) => `${DID[source]} ${clockText(new Date(at))}`;

/** "2 hours ago", so that an old place does not read as a current one. Null on another day than today: the time says enough. */
export function agoWords(at: string, now: Date) {
  if (yardYmd(at) !== yardTodayYmd(now)) return null;
  const minutes = Math.floor((now.getTime() - Date.parse(at)) / 60_000);
  if (minutes < 1) return "just now";
  const [n, unit] = minutes < 60 ? [minutes, "minute"] : [Math.floor(minutes / 60), "hour"];
  return `${n} ${unit}${n === 1 ? "" : "s"} ago`;
}

/** "0.4 miles from the site"; null when it is not known. */
export function awayWords(miles: number | null) {
  if (miles === null) return null;
  if (miles < 0.1) return "less than 0.1 miles from the site";
  return `${miles < 10 ? miles.toFixed(1) : Math.round(miles).toLocaleString("en-US")} miles from the site`;
}
