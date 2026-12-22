import { BasesView, ListValue, Plugin, getLinkpath, type QueryController, type Value } from "obsidian";
import { MODES, asPoint, parseCoordinates, readDays, schedule, visitedPaths, type DayNote, type Place } from "./model";
import { mountTripStops } from "./render";

const VIEW = "trip-map";
const text = (value: Value | null | undefined) => value?.isTruthy() ? value.toString() : "";

class TripStopsView extends BasesView {
  readonly type = VIEW;
  private readonly root: HTMLDivElement;
  private readonly layout: ReturnType<typeof mountTripStops>;
  private tripPath = "";
  private dayPaths = new Set<string>();
  private visited = new Set<string>();
  private visitsPath = "";

  constructor(controller: QueryController, parent: HTMLElement) {
    super(controller);
    this.root = parent.createDiv();
    this.layout = mountTripStops(this.root, path => { void this.app.workspace.openLinkText(path, "", false); });
    // Day notes are not Base rows. Redraw when one changes or a note gains a `day`.
    this.registerEvent(this.app.metadataCache.on("changed", (file, _data, cache) => {
      if (this.dayPaths.has(file.path) || cache.frontmatter?.day !== undefined) this.onDataUpdated();
    }));
    // visits.csv is not Markdown, so the metadata cache does not see it.
    for (const event of ["create", "modify", "delete"] as const) {
      this.registerEvent(this.app.vault.on(event as "modify", file => {
        if (file.path === this.visitsPath) void this.loadVisits();
      }));
    }
  }

  onDataUpdated() {
    const places: Place[] = [];
    for (const entry of this.data.data) {
      const read = (key: `note.${string}`) => text(entry.getValue(key));
      const value = entry.getValue("note.coordinates");
      const point = value instanceof ListValue
        ? value.length() === 2 ? asPoint(value.get(0).toString(), value.get(1).toString()) : null
        : parseCoordinates(text(value));
      const day = Number(read("note.day"));
      places.push({
        path: entry.file.path, name: entry.file.basename, point, kind: read("note.kind"),
        summary: read("note.summary"), placeId: read("note.apple_place_id"),
        day: Number.isInteger(day) && day > 0 ? day : null, visited: this.visited.has(entry.file.path),
      });
    }

    const tripPath = text(this.config.getEvaluatedFormula(this, "tripNote"));
    if (tripPath !== this.tripPath) {
      this.tripPath = tripPath;
      this.visitsPath = tripPath.includes("/") ? tripPath.replace(/[^/]+$/, "visits.csv") : "visits.csv";
      void this.loadVisits();
    }
    const days = readDays(this.dayNotes(new Set(places.map(place => place.path))));

    const mode = String(this.config.get("tripMode") ?? "");
    this.layout.update(schedule(places, days), {
      start: text(this.config.getEvaluatedFormula(this, "tripStart")).slice(0, 10),
      end: text(this.config.getEvaluatedFormula(this, "tripEnd")).slice(0, 10),
      zone: String(this.config.get("tripZone") ?? "UTC"),
      mode,
    });
  }

  private async loadVisits() {
    const file = this.tripPath ? this.app.vault.getFileByPath(this.visitsPath) : null;
    const next = file ? visitedPaths(await this.app.vault.cachedRead(file)) : new Set<string>();
    if ([...next].join("\n") === [...this.visited].join("\n")) return;
    this.visited = next;
    this.onDataUpdated();
  }

  /**
   * Day notes link to the trip note and carry a `day` number. Place notes can match both, so the
   * Base rows are excluded. Body links keep their order. Frontmatter links are not stops.
   */
  private dayNotes(places: ReadonlySet<string>): DayNote[] {
    const { metadataCache, vault } = this.app;
    const notes: DayNote[] = [];
    this.dayPaths = new Set();
    if (!this.tripPath) return notes;
    for (const [source, targets] of Object.entries(metadataCache.resolvedLinks)) {
      if (!targets[this.tripPath] || places.has(source)) continue;
      const file = vault.getFileByPath(source);
      const cache = file && metadataCache.getFileCache(file);
      if (cache?.frontmatter?.day === undefined) continue;
      this.dayPaths.add(source);
      const links = [...cache.links ?? []]
        .sort((a, b) => a.position.start.offset - b.position.start.offset)
        .map(link => metadataCache.getFirstLinkpathDest(getLinkpath(link.link), source)?.path)
        .filter((path): path is string => path !== undefined);
      notes.push({ day: cache.frontmatter.day, links });
    }
    return notes;
  }

  onunload() {
    this.root.remove();
  }
}

export default class TripMapPlugin extends Plugin {
  onload() {
    this.registerBasesView(VIEW, {
      name: "Trip stops",
      icon: "lucide-list",
      factory: (controller, parent) => new TripStopsView(controller, parent),
      options: () => [
        { type: "formula", displayName: "Trip note", key: "tripNote", default: "this.file.path", placeholder: "this.file.path" },
        { type: "formula", displayName: "Trip start", key: "tripStart", placeholder: "this.date_start" },
        { type: "formula", displayName: "Trip end", key: "tripEnd", placeholder: "this.date_end" },
        { type: "text", displayName: "Trip time zone", key: "tripZone", default: "UTC" },
        {
          type: "dropdown", displayName: "Travel mode", key: "tripMode", default: "",
          options: { "": "Apple Maps default", ...Object.fromEntries(MODES.map(m => [m, m[0].toUpperCase() + m.slice(1)])) },
        },
      ],
    });
  }
}
