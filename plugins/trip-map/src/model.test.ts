import { expect, test } from "bun:test";
import { directions, parseCoordinates, readDays, schedule, tripFocus, visibleStops, visitedPaths, type Place } from "./model";

const trip = { start: "2030-07-12", end: "2030-07-15", zone: "Europe/Lisbon" };
const place = (name: string, kind = "", point: Place["point"] = [38.7, -9.1], day: number | null = null): Place =>
  ({ path: "Places/" + name + ".md", name, point, kind, summary: "", placeId: "", day });
const inn = place("Inn", "hotel");
const station = place("Station", "station");
const airportRail = place("Airport rail", "station", [38.7, -9.08], 4);
const museum = { ...place("Museum", "museum", null), summary: "Free; closed on Monday" };
const market = place("Market");
const tower = place("Tower");
const pub = place("Pub");
const legacy = place("Gallery", "", [38.7, -9.12], 1);
const places = [tower, pub, market, museum, station, inn, airportRail, legacy];
// Day notes: links in body order, including the hotel and a note that is not a trip place.
const days = readDays([
  { day: 1, links: [inn.path, market.path, "Essentials.md", museum.path, market.path] },
  { day: "2", links: [tower.path, market.path] },
]);
const names = (focus: number | null) => visibleStops(schedule(places, days), focus).map(s => s.name + (s.day ?? ""));

test("Today uses the trip time zone, with Next before departure and All after", () => {
  expect(tripFocus(trip, new Date("2030-07-11T22:59Z"))).toEqual({ label: "Next", day: 1 });
  expect(tripFocus(trip, new Date("2030-07-12T23:01Z"))).toEqual({ label: "Today", day: 2 });
  expect(tripFocus(trip, new Date("2030-07-15T23:01Z"))).toBeNull();
  expect(tripFocus({ ...trip, start: "2030-02-31" })).toBeNull();
});

test("a day follows its note's link order, after the pinned hotel and station", () => {
  expect(names(1)).toEqual(["Inn", "Station", "Market1", "Museum1", "Gallery1"]);
  expect(names(2)).toEqual(["Inn", "Station", "Tower2", "Market2"]);
});

test("a place no day note links falls back to its legacy day, after the linked stops", () => {
  expect(names(4)).toEqual(["Inn", "Station", "Airport rail4"]);
});

test("All lists days in order, then unscheduled places as ideas", () => {
  expect(names(null)).toEqual(["Inn", "Station", "Market1", "Museum1", "Gallery1", "Tower2", "Market2", "Airport rail4", "Pub"]);
});

test("day notes merge by day number, skip repeats and ignore notes without a valid day", () => {
  const merged = readDays([
    { day: 1, links: ["a", "b"] }, { day: 1, links: ["b", "c"] }, { day: 0, links: ["x"] }, { day: "two", links: ["y"] },
  ]);
  expect([...merged]).toEqual([[1, ["a", "b", "c"]]]);
});

test("coordinates accept the list and the text form, like the Maps plugin", () => {
  expect(parseCoordinates(["38.7", "-9.3"])).toEqual([38.7, -9.3]);
  expect(parseCoordinates("38.7, -9.3")).toEqual([38.7, -9.3]);
  expect(parseCoordinates("38.7")).toBeNull();
  expect(parseCoordinates([" ", "-9.3"])).toBeNull();
  expect(parseCoordinates("91, 0")).toBeNull();
});

test("directions set the destination and leave the origin to Maps", () => {
  const url = new URL(directions({ point: [38.7, -9.3], placeId: "I1A2B3" }, "walking")!);
  expect(url.origin + url.pathname).toBe("https://maps.apple.com/directions");
  expect(url.searchParams.get("destination")).toBe("38.7,-9.3");
  expect(url.searchParams.get("destination-place-id")).toBe("I1A2B3");
  expect(url.searchParams.get("mode")).toBe("walking");
  expect(url.searchParams.has("source")).toBe(false);
  expect(new URL(directions({ point: [1, 2], placeId: "" }, "teleport")!).search).toBe("?destination=1%2C2");
  expect(directions({ point: null, placeId: "" })).toBeNull();
});

test("visited places come from the place links in visits.csv", () => {
  const csv = "start,end,place,google_place_id\n"
    + "2030-07-12T10:00+01:00,2030-07-12T11:00+01:00,[[Places/Old Bridge|Old Bridge]],ChIJ1\n"
    + "2030-07-12T12:00+01:00,2030-07-12T13:00+01:00,,ChIJ2\n";
  expect([...visitedPaths(csv)]).toEqual(["Places/Old Bridge.md"]);
  expect(visitedPaths("start,end\n1,2").size).toBe(0);
  expect(visitedPaths("").size).toBe(0);
});
