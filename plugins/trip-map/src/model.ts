export type Point = readonly [lat: number, lon: number];
/** A reusable place note. The trip's day notes own the order. */
export type Place = {
  path: string;
  name: string;
  point: Point | null;
  kind: string;
  summary: string;
  placeId: string;
  /** Legacy: one trip day on the place itself. Day notes take precedence. */
  day?: number | null;
  /** A recorded visit matched this place (the trip folder's `visits.csv`). */
  visited?: boolean;
};
/** One row: a place on a day at a position, or an unscheduled place (day null). */
export type Stop = Place & { day: number | null; index: number };
export type Trip = { start: string; end: string; zone: string; mode?: string };
/** Day number → ordered place paths, read from the trip's day notes. */
export type Days = ReadonlyMap<number, readonly string[]>;
export const MODES = ["walking", "transit", "driving", "cycling"] as const;
const DAY_MS = 86_400_000;

export function asPoint(a: unknown, b: unknown): Point | null {
  const numeric = (v: unknown) =>
    typeof v === "number" || (typeof v === "string" && v.trim()) ? Number(v) : NaN;
  const lat = numeric(a), lon = numeric(b);
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180
    ? [lat, lon] : null;
}

/** Accept both forms the Maps plugin accepts: `[lat, lon]` and `"lat, lon"`. */
export function parseCoordinates(value: unknown): Point | null {
  if (Array.isArray(value)) return value.length === 2 ? asPoint(value[0], value[1]) : null;
  if (typeof value !== "string") return null;
  const parts = value.split(",");
  return parts.length === 2 ? asPoint(parts[0], parts[1]) : null;
}

/** A day note: its `day` number and the paths it links to, in body order. */
export type DayNote = { day: unknown; links: readonly string[] };

/**
 * Day notes own the stop order. Each linked path becomes a stop on that day, first mention first.
 * `schedule` drops paths that are not trip places, so links to other notes do not become stops.
 */
export function readDays(notes: readonly DayNote[]): Days {
  const days = new Map<number, string[]>();
  for (const note of notes) {
    const day = Number(note.day);
    if (!Number.isInteger(day) || day < 1) continue;
    const list = days.get(day) ?? [];
    for (const path of note.links) if (!list.includes(path)) list.push(path);
    days.set(day, list);
  }
  return days;
}

/**
 * Put each trip place on the days whose notes link it, in link order. A place may appear on
 * several days. A place that no day note links falls back to its legacy `day` property, after the
 * linked stops of that day. Remaining places are unscheduled (day null).
 */
export function schedule(places: Place[], days: Days): Stop[] {
  const byPath = new Map(places.map(place => [place.path, place]));
  const stops: Stop[] = [];
  const linked = new Set<string>();
  for (const [day, paths] of days) {
    let index = 0;
    for (const path of paths) {
      const place = byPath.get(path);
      // The hotel stays pinned as an anchor, however often a day note mentions it.
      if (!place || place.kind === "hotel") continue;
      linked.add(path);
      stops.push({ ...place, day, index: index++ });
    }
  }
  for (const place of places) {
    if (linked.has(place.path)) continue;
    stops.push({ ...place, day: place.day ?? null, index: Number.MAX_SAFE_INTEGER });
  }
  return stops;
}

/**
 * Place paths from the `place` column of `visits.csv`, a file of recorded visits next to the trip note.
 * Cells hold `[[path|name]]` links with vault-relative paths and no extension.
 */
export function visitedPaths(csv: string): Set<string> {
  const [header, ...rows] = csv.split(/\r?\n/);
  const column = header?.split(",").indexOf("place") ?? -1;
  const paths = new Set<string>();
  if (column < 0) return paths;
  for (const row of rows) {
    const link = /\[\[([^\]|#]+)/.exec(row.split(",")[column] ?? "")?.[1];
    if (link) paths.add(link.trim() + ".md");
  }
  return paths;
}

function utcDay(key: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return NaN;
  const date = new Date(key + "T00:00:00Z");
  return Number.isFinite(+date) && date.toISOString().startsWith(key) ? +date / DAY_MS : NaN;
}

export function tripFocus(trip: Trip, now = new Date()): { label: "Today" | "Next"; day: number } | null {
  const from = utcDay(trip.start), to = utcDay(trip.end);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return null;
  let today: number;
  try {
    const parts = new Intl.DateTimeFormat("en", {
      year: "numeric", month: "2-digit", day: "2-digit", timeZone: trip.zone,
    }).formatToParts(now);
    today = utcDay(["year", "month", "day"].map(type => parts.find(part => part.type === type)?.value).join("-"));
  } catch {
    return null;
  }
  if (!Number.isFinite(today) || today > to) return null;
  return today < from ? { label: "Next", day: 1 } : { label: "Today", day: today - from + 1 };
}

/** A hotel, or a station with no day, is a shortcut for every day. A station on a day follows it. */
export function isAnchor(stop: Stop) {
  return stop.kind === "hotel" || (stop.kind === "station" && stop.day === null);
}

export type Section = "anchor" | "day" | "idea";
export function section(stop: Stop): Section {
  return isAnchor(stop) ? "anchor" : stop.day === null ? "idea" : "day";
}

/** Anchors first, then days in route order, then ideas. A focus day hides other days and ideas. */
export function visibleStops(stops: Stop[], focusDay: number | null) {
  const rank = { anchor: 0, day: 1, idea: 2 };
  return stops
    .filter(stop => focusDay === null || isAnchor(stop) || stop.day === focusDay)
    .sort((a, b) => rank[section(a)] - rank[section(b)]
      || (a.day ?? 0) - (b.day ?? 0) || a.index - b.index
      || (a.kind === "hotel" ? -1 : 0) - (b.kind === "hotel" ? -1 : 0)
      || a.name.localeCompare(b.name));
}

/** Apple Maps directions from the current location. Needs iOS 18.4 or macOS 15.4. */
export function directions(stop: Pick<Place, "point" | "placeId">, mode = "") {
  if (!stop.point) return null;
  const url = new URL("https://maps.apple.com/directions");
  url.searchParams.set("destination", stop.point.join(","));
  if (stop.placeId) url.searchParams.set("destination-place-id", stop.placeId);
  if ((MODES as readonly string[]).includes(mode)) url.searchParams.set("mode", mode);
  return url.href;
}
