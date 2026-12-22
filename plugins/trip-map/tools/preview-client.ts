import { mountTripStops } from "../src/render";
import { parseCoordinates, readDays, schedule, type DayNote, type Place } from "../src/model";
type Note = { name: string; path: string; coordinates?: unknown; kind?: string; summary?: string; apple_place_id?: string; day?: number; visited?: boolean };
const data = JSON.parse(document.getElementById("trip-data")!.textContent!);
const places: Place[] = data.places.map((note: Note) => ({
  path: note.path, name: note.name, point: parseCoordinates(note.coordinates),
  kind: note.kind ?? "", summary: note.summary ?? "", placeId: note.apple_place_id ?? "", day: note.day ?? null, visited: note.visited ?? false,
}));
const days = readDays((data.dayNotes ?? []) as DayNote[]);
const display = mountTripStops(document.getElementById("trip-stops")!, path => {
  if (!data.vault) return;
  const params = new URLSearchParams({ vault: data.vault, file: path });
  window.location.href = "obsidian://open?" + params;
});
display.update(schedule(places, days), data.trip);
