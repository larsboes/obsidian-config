import { directions, section, tripFocus, visibleStops, type Stop, type Trip } from "./model";

export function mountTripStops(root: HTMLElement, openPlace: (path: string) => void, clock = () => new Date()) {
  root.classList.add("trip-stops");
  const doc = root.ownerDocument;
  function element<K extends keyof HTMLElementTagNameMap>(
    parent: HTMLElement, tag: K, className = "", text = "",
  ): HTMLElementTagNameMap[K] {
    const el = doc.createElement(tag);
    el.className = className;
    if (text) el.textContent = text;
    parent.append(el);
    return el;
  }

  function button(parent: HTMLElement, className: string, text: string, action: () => void) {
    const el = element(parent, "button", className, text);
    el.type = "button";
    el.addEventListener("click", action);
    return el;
  }

  const header = element(root, "div", "trip-stops-header");
  const modes = element(header, "div", "trip-stops-modes");
  modes.setAttribute("role", "group");
  modes.setAttribute("aria-label", "Which trip stops to show");
  let mode: "focus" | "all" = "focus";
  let trip: Trip = { start: "", end: "", zone: "UTC" };
  let stops: Stop[] = [];
  const focusButton = button(modes, "trip-stops-mode", "Today", () => select("focus"));
  const allButton = button(modes, "trip-stops-mode", "All", () => select("all"));
  const status = element(header, "span", "trip-stops-status");
  status.setAttribute("role", "status");
  const rows = element(root, "ul", "trip-stops-rows");
  rows.setAttribute("role", "list");
  rows.setAttribute("aria-label", "Trip stops");

  function draw() {
    const focus = tripFocus(trip, clock());
    const day = mode === "focus" ? focus?.day ?? null : null;
    focusButton.textContent = focus?.label ?? "Today";
    focusButton.hidden = !focus;
    focusButton.setAttribute("aria-pressed", String(day !== null));
    allButton.setAttribute("aria-pressed", String(day === null));

    const visible = visibleStops(stops, day);
    const count = visible.length;
    const message = (day === null ? "" : "Day " + day + " · ") + count + (count === 1 ? " stop" : " stops");
    if (status.textContent !== message) status.textContent = message;
    rows.replaceChildren();
    let group = "";
    for (const stop of visible) {
      // In All, a heading starts each day and the ideas. Anchors need no heading.
      const kind = section(stop);
      const label = day !== null || kind === "anchor" ? "" : kind === "idea" ? "Ideas" : "Day " + stop.day;
      if (label && label !== group) element(rows, "li", "trip-stops-group", label);
      group = label;

      const row = element(rows, "li", "trip-stops-row");
      const note = button(row, "trip-stops-note", "", () => openPlace(stop.path));
      element(note, "span", "trip-stops-name", stop.name);
      if (stop.summary) element(note, "span", "trip-stops-summary", stop.summary);
      if (stop.visited) element(note, "span", "trip-stops-visited", "✓ Visited");
      const href = directions(stop, trip.mode);
      if (!href) continue;
      const link = element(row, "a", "trip-stops-directions", "Go");
      element(link, "span", "", "↗").setAttribute("aria-hidden", "true");
      link.href = href;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.setAttribute("aria-label", "Directions to " + stop.name + " in Apple Maps");
    }
  }

  function select(next: typeof mode) {
    if (mode === next) return;
    mode = next;
    draw();
  }

  return {
    update(next: Stop[], nextTrip: Trip) {
      stops = next;
      trip = nextTrip;
      draw();
    },
  };
}
