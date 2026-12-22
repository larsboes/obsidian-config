# Trip Stops

A read-only Obsidian Bases list of the day's stops in route order. Tap a name to open the
place note, or **Go** to get Apple Maps directions from your current location. Apple Maps
owns the origin and the route. A place without coordinates still appears, without **Go**.

**Today** shows the day's stops in the order the day note links them. The hotel, and any
station without a day, stay at the top as shortcuts. The button says **Next** before
departure. After the trip, only **All** remains. The date uses the trip time zone. **All**
lists every day in order, then **Ideas**: trip places that no day names yet.

The renderer inherits Obsidian's theme, never fetches tiles and never requests location.
The [Maps plugin](https://github.com/obsidianmd/obsidian-maps) still owns the street map
and its iPhone location control. The installed plugin and view type keep the ID `trip-map`.

## Where each fact lives

A place note is reusable across trips. The day notes own the plan.

| Note | Property or content | Meaning |
|---|---|---|
| Place | `coordinates` | `[lat, lon]` or `"lat, lon"`, the two forms the Maps plugin accepts |
| Place | `summary` | One line under the name |
| Place | `kind` | `hotel` pins the place to every day. `station` pins it unless it has a day |
| Place | `apple_place_id` | Optional. Directions go to the Apple Maps place, not only the point |
| Place | `trips` | Links to the trips. The Base filter uses it |
| Day | `day` and a link to the trip note | Marks the note as that trip day |
| Day | Body links to places | The stop order: first mention first. A place can appear on several days |
| Trip folder | `visits.csv` | Recorded visits. A listed place shows **✓ Visited** |

The view finds day notes as notes that link to the trip note and have a `day` number. Base
rows are never day notes, so a place note with `day` stays a place. Links to notes that are
not trip places, such as an essentials page, are not stops.

`visits.csv` is optional and sits next to the trip note. Its `place` column holds links to the
visited place notes. The view only reads it. A plan never marks a place visited.

A place that no day note links falls back to its own `day` property, after the linked stops
of that day. This keeps older trips working. Do not add `day` to new place notes, because
one field cannot hold visits on two trips.

## Build and preview

```sh
bun test
bun run build
bun run preview < /path/to/selected-trip-snapshot.json
```

Open the file path printed by the preview command. Input is a deliberately selected local
snapshot, not a second database. The ignored `.preview/` directory may contain private
trip associations. Never publish or copy it to a service. The browser preview omits the
Obsidian adapter. `dist/` contains the separate native package.

The preview accepts `trip` (`start` and `end` as ISO calendar dates, `zone` as an IANA zone) and
`places` (each: `name`, `path`, and optional `coordinates`, `kind`, `summary`,
`apple_place_id`, legacy `day`). `dayNotes` lists `{ day, links }` with place paths in link
order. An optional `trip.mode` sets the travel mode. An optional `vault` name enables place links to Obsidian.
The preview follows the browser's light or dark color scheme.

## Install and review the native view

Install with the repository's [`install.ts`](../../README.md#build-and-install). For the first install,
refresh Obsidian's plugins and enable **Trip Stops** under **Settings → Community plugins**.
On subsequent builds, reload the plugin.

Embed **Day stops** in the trip note, from a Base that selects only that trip's places. The view consumes matching rows from its Base and does not scan other notes itself:

```yaml
filters:
  and:
    - file.inFolder("Places")
    - list(trips).contains(this.file.asLink())
views:
  - type: trip-map
    name: Day stops
    tripNote: this.file.path
    tripStart: 'date(this.date_start).format("YYYY-MM-DD")'
    tripEnd: 'date(this.date_end).format("YYYY-MM-DD")'
    tripZone: Europe/Lisbon
    tripMode: walking
```

`tripNote` names the trip note that the day notes link to. In an embedded Base, `this` is
the embedding note. `tripMode` is `walking`, `transit`, `driving`, `cycling` or empty, which
leaves the choice to Apple Maps.

See the [Obsidian Bases view API](https://docs.obsidian.md/plugins/guides/bases-view).

## Apple Maps links

**Go** uses the unified `maps.apple.com/directions` URL with `destination` and no `source`
([Apple](https://developer.apple.com/documentation/mapkit/unified-map-urls)). That URL needs
iOS 18.4 or macOS 15.4.

There is no whole-day route link. Apple's URL accepts repeated `waypoint` parameters but
states no limit. Apple Support describes multi-stop routes as driving routes with up to 14
stops ([Apple Support](https://support.apple.com/guide/iphone/change-or-add-stops-to-your-route-iph837d13d03/ios)).
Whether walking or transit keeps the waypoints is not verified.

To test on an iPhone: find the hotel and the next stop without
zooming, read each summary, open the notes, and check the handoff to Apple Maps.
