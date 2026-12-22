"""Measure the rendered height of each text card in an Obsidian canvas, check the layout, fit heights.

Run: python3 canvas_fit.py <canvas path in vault> [--vault NAME] [--write]
Needs the Obsidian desktop app running with the CLI turned on. Exit 1 when a card clips or
two cards overlap.
"""

import argparse
import json
import math
import subprocess
import sys
from pathlib import Path

PAD = 24  # canvas units kept free below the last rendered line
GRID = 20  # heights round up to this step

MEASURE_JS = r"""(async () => {
  const path = %(path)s;
  const find = () => app.workspace.getLeavesOfType("canvas")
    .find(l => l.view.file && l.view.file.path === path);
  if (!find()) {
    await app.workspace.openLinkText(path, "", false);
    await new Promise(r => setTimeout(r, 1000));
  }
  const leaf = find();
  if (!leaf) return JSON.stringify({error: "cannot open canvas: " + path});
  const c = leaf.view.canvas, nodes = [];
  for (const n of c.nodes.values()) {
    if (n.getData().type !== "text") continue;
    c.zoomToBbox(n.getBBox());
    await new Promise(r => setTimeout(r, 300));
    const view = n.contentEl.querySelector(".markdown-preview-view");
    const kids = view ? [...view.querySelectorAll(".markdown-preview-sizer > *")]
      .filter(k => k.offsetHeight > 0) : [];
    const content = kids.length
      ? (kids[kids.length - 1].getBoundingClientRect().bottom
         - view.getBoundingClientRect().top) / c.scale
      : null;
    nodes.push({id: n.id, content: content === null ? null : Math.ceil(content)});
  }
  c.zoomToFit();
  return JSON.stringify({root: app.vault.adapter.basePath, nodes});
})()"""


def fitted(content):
    """Return the card height for a rendered content height."""
    return math.ceil((content + PAD) / GRID) * GRID


def status(height, content):
    if content is None:
        return "not rendered"
    if content > height:
        return "clips"
    if height > fitted(content):
        return "slack"
    return "ok"


def rect(node):
    return node["x"], node["y"], node["x"] + node["width"], node["y"] + node["height"]


def intersects(a, b):
    ax0, ay0, ax1, ay1 = rect(a)
    bx0, by0, bx1, by1 = rect(b)
    return ax0 < bx1 and bx0 < ax1 and ay0 < by1 and by0 < ay1


def contains(outer, inner):
    ox0, oy0, ox1, oy1 = rect(outer)
    ix0, iy0, ix1, iy1 = rect(inner)
    return ox0 <= ix0 and oy0 <= iy0 and ix1 <= ox1 and iy1 <= oy1


def layout_problems(nodes):
    """Return overlapping cards and cards that stick out of a group they touch."""
    cards = [n for n in nodes if n["type"] != "group"]
    groups = [n for n in nodes if n["type"] == "group"]
    problems = []
    for i, a in enumerate(cards):
        for b in cards[i + 1 :]:
            if intersects(a, b):
                problems.append(f"{a['id']} overlaps {b['id']}")
        for g in groups:
            if intersects(g, a) and not contains(g, a):
                problems.append(
                    f"{a['id']} sticks out of group {g.get('label', g['id'])}"
                )
    return problems


def parse_eval(output):
    """Return the JSON value that `obsidian eval` prints after `=> `."""
    for line in output.splitlines():
        if line.startswith("=> "):
            return json.loads(line[3:])
    raise ValueError(output.strip() or "obsidian eval printed nothing")


def measure(path, vault):
    code = MEASURE_JS % {"path": json.dumps(path)}
    cmd = (
        ["obsidian"] + ([f"vault={vault}"] if vault else []) + ["eval", f"code={code}"]
    )
    done = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
    result = parse_eval(done.stdout + done.stderr)
    if "error" in result:
        raise RuntimeError(result["error"])
    return Path(result["root"]), {n["id"]: n["content"] for n in result["nodes"]}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("path", help="canvas path relative to the vault root")
    parser.add_argument("--vault", help="vault name, as in `obsidian vaults`")
    parser.add_argument(
        "--write", action="store_true", help="set each text card to its fitted height"
    )
    args = parser.parse_args(argv)

    root, content = measure(args.path, args.vault)
    file = root / args.path
    data = json.loads(file.read_text())
    clipped = False
    for node in data["nodes"]:
        if node["id"] not in content:
            continue
        c = content[node["id"]]
        state = status(node["height"], c)
        clipped |= state == "clips"
        target = "" if c is None else f" fitted {fitted(c)}"
        print(f"{node['id']}  height {node['height']}  content {c}{target}  {state}")
        if args.write and c is not None:
            node["height"] = fitted(c)
    if args.write:
        file.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")
        clipped = False
        print(f"wrote {file}")
    problems = layout_problems(data["nodes"])
    for problem in problems:
        print(f"layout: {problem}")
    return 1 if clipped or problems else 0


if __name__ == "__main__":
    sys.exit(main())
