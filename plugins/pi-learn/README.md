# Pi Learn: pi in the Obsidian sidebar

An Obsidian plugin (desktop and mobile) that runs teach, practice, curate, ingest and synthesize
sittings with pi, beside the notes they write. Sittings run a local `pi --mode rpc` on macOS, Linux
and Windows. On a phone, Pi Learn offers Quick review, the Learning Hub, Study Lens and the Vault
Structure checks without Pi.

## What it does

- Starts `pi --mode rpc` in the vault (`docs/rpc.md` in the pi package) with the files in
  [`pi/`](pi/) and the bundled [pi-questions](https://github.com/larsboes/agent-config/tree/main/pi/pi-questions) package
  (`src/launch.ts`). Pi's own settings and the vault's project skills load as well. If pi-questions
  is also installed in Pi, the first copy registers the tools and the other stays inactive.
- Renders ordinary Markdown, LaTeX and wikilinks in replies. Uses Pi Learn's own validated
  `learn-activity` block for interactive exercises, independent of the [Interactive Figures](../interactive/README.md) plugin.
  Chat code fences are inert, and raw HTML and automatic embeds don't render.
  The path graph still renders as Mermaid under Plan.
- Renders `ask`, `quiz`, `narrow`, `recall`, `spot` and `order` as inline cards. It sets
  `PI_QUESTIONS_CLIENT=pi-questions/v1`, and each tool sends its parameters as JSON through an
  abortable `input` dialog ([host protocol](https://github.com/larsboes/agent-config/tree/main/pi/pi-questions#without-a-terminal)).
  Decision cards wait for an answer or explicit
  cancellation, without an idle timeout, pending queue or resume command. Card results retain
  answer, thinking, confidence, note and contest. Cancellation grants nothing.
- Holds Teach, Practice and Curate as persistent modes. **Continue** restores the latest saved
  conversation for the selected track and mode, or starts one when none exists. **New session**
  starts fresh with one click; **History** searches saved learning conversations. Enter in an
  empty view uses Continue for the open note, path or typed topic.
- Closes a sitting on request. **Finish sitting** stops any outstanding question and asks the
  active skill to run its closing procedure; the sitting closes only after a complete reply with
  no failed tool call, so a claim, path or Learning Log write cannot be assumed.
- Keeps every answered card expandable with its question, choice, thinking, confidence and
  feedback. A prediction is reported as explored, not scored.
- Leaves the reader's scroll position alone while an answer streams, unless the reader is at the
  bottom. The composer's button shows Stop while that is what it does.
- Follows eligible concept and claim notes under `Knowledge/`, or learning path notes. Dashboard, MOC, reference and configuration notes are excluded. An active sitting keeps its context when notes are browsed. Before a sitting, an explicitly selected planner target takes priority over the open note. A path note is the path. An eligible concept or claim note is the focus, and its path is a
  learning path that links to it or that it links to. Teach and Practice start from that context:
  the path at the focus note, the path alone, or the note alone when no path holds it.
- Reads the path with the vault contract's learning-path schema: node states as dots in the
  header, and the graph itself under Plan.
- Labels each quiz card by its `purpose`: probe, prediction or check.
- Shows context used and the estimated API cost of the sitting (`get_session_stats`) in the footer.

## Sittings

Permission and other plain dialogs collapse into a result receipt after an answer. Requests
with a timeout expire locally as well as in Pi, disable their controls and never accept a late
click as approval. Routine Markdown writes use machine-configured vault permissions; Curate
uses direct note tools rather than introducing compound shell backup commands.

Curate starts from the open concept, source, exercise or learning path. Its scope contains the
anchor and directly linked active notes, including backlinks; it excludes vault rules, logs and
hidden archives. The opening prompt includes the scoped structure check. The curate skill
slims repetition, adds explanatory links and proposes consolidation without changing mastery,
source qualifications or learning-path states. Merges, deletions, moves, splits and substantial
rewrites receive a concrete preview before approval. Routine wording and metadata fixes apply
directly within scope. Curate uses plain chat questions for necessary approvals. A visible fixed-target
notice explains when the currently browsed note differs from the sitting's anchor.
These semantic rules are agent instructions;
the plugin does not enforce them as a filesystem policy. Finish verifies saved edits and
summarizes pending proposals without creating a teaching/practice log entry. Each mode remembers
its own model and thinking level. Open a note and choose Curate, or select Curate in the planner.

Pi saves conversations in its native session directory. `pi/extensions/sessions.ts`
uses Pi's session discovery to return metadata for the current vault, including older Pi Learn
sittings. Continue switches to a saved session and restores its messages without a model call;
answered cards appear as read-only receipts. Live, unsubmitted card inputs do not survive a
process restart. No pending-decision queue is kept. The vault remains the record of learning
progress; New session starts at the path graph's `current` node rather than assuming mastery.
The session planner accepts a path or new topic, optional outcome and minutes, and mode.
Blank minutes impose no time budget and no setup question. Planning starts no model conversation. Starting a sitting uses the single current graph node, otherwise the first open
node whose prerequisites are held. Cycles, multiple current nodes and unsupported dependency
syntax require inspection rather than selecting an arbitrary node. Directed dependency chains
with `-->`, `-.->` and `==>` are supported. With no learning path open, type a topic first. A message sent while pi works becomes a steer.

## Pi Learn activities

New Teach and Practice sittings tell Pi how to offer a bounded-queue exercise. Ask for a
prediction before showing the widget; then ask what changed and why. Use that explanation to
pick a contrast or transfer case. An activity does not grade or mark a learning-path node held.

````markdown
```learn-activity
{"version":1,"kind":"queue","title":"Bounded queue","prompt":"When does the buffer fill?","capacity":20,"arrival":8,"service":6,"initial":0,"seconds":20}
```
````

Place this top-level block in a completed Pi Learn reply with a written fallback. All numbers
are integers: capacity 1–1000, arrival 0–100, service 0–200, initial 0–capacity, seconds
1–120. Unsupported or malformed specs don't mount. Moving the slider calls no model and
records nothing; describe the observation in chat if it should inform the next turn.
History shows a read-only copy of the original setup. This block is not a note embed.

## Dynamic home

Embed the following in any home note, with optional `cssclasses: [learning-hub]` for the
reading layout:

````markdown
```learning-hub
```
````

The block lists graph-bearing path notes, their progress and next ready step, existing claim
notes and the five latest Learning Log lines. Vault and metadata events refresh it after
create, edit, rename and delete. Empty, blocked and unreadable paths have explicit states.
Plan buttons open the sidebar planner without starting a sitting. Data remains in Markdown;
the hub holds no saved counts, topic links or duplicate progress fields.

Both surfaces use the optional CSS variables `--learn-gap`, `--learn-width`, `--learn-accent`,
`--learn-rule` and `--learn-radius`. A single vault snippet can override these; defaults come
from the active Obsidian theme. Structural styles belong to the plugin.

Finish sitting saves completed work plus an explicit pending handoff for unfinished gates,
claim reviews, problems, retests and contests. It does not require new questions to end a
sitting. Required record-write failures still prevent the closed acknowledgement.

## Settings

`Resources/Vault Layout.json` supplies the vault-relative `learning`, `knowledge`, `resources`
and `log` paths for the plugin and skills. Without it, the defaults are `Learning`, `Knowledge`,
`Resources` and `Learning/Learning Log.md`. Resources must not overlap the other two roots.
Learning may be the same folder as Knowledge or a folder inside it. Knowledge must not sit
inside Learning. The log must be
inside the learning folder. The plugin reads the layout at startup and before review.
Two optional lists refine it. `sources` names more folders with source notes, such as `Library`. `material` names folders inside
Knowledge with raw material, such as course files, which the plugin does not count, curate or check as knowledge notes.

**Pi Learn: Check vault structure** checks the notes in the Learning and Knowledge folders and every
learning path. It previews misplaced typed notes, missing required metadata and unresolved wikilinks.
Typed notes in other folders are not checked. Each Apply move action uses Obsidian's file manager, respects its link-update
setting and refuses existing destinations. Ambiguous notes require inspection; the command
does not infer semantic duplicates, merge notes, move figures or change learning evidence.
New concepts may use `type: concept`; existing `type: note` concepts remain eligible in Knowledge.
Exercise, log, reference and system types make placement explicit. Learning paths remain
discoverable by their heading. The hub lists reusable knowledge and supporting resources separately.

| Setting | Meaning |
|---|---|
| pi command | The pi executable. macOS and Linux start it through the login shell, so a name on the shell's `PATH` works. |
| Run pi in | Windows only: Windows, or WSL with the vault path translated by `wslpath`. |
| Teach, Practice, Curate, Ingest and Synthesize model | Picked with a fuzzy search over the models pi lists (`get_available_models`), with a thinking level each. Pi's default applies when unset. The footer's model chip and thinking menu change the running sitting and remember the choice for its kind. |
| Follow edits | After a successful write, open a plain note. A note with raw HTML or embeds does not open automatically; open it deliberately if trusted. |

## On a phone

Obsidian Mobile has no local Pi, so sittings stay on the desktop. These parts work on iOS and
Android without Pi:

- **Quick review due claims** shows each due claim note. **Reviewed** sets `last_practiced` to
  today. It does not change `status` or `contested`: a self-rating is not a practice verdict.
- The Learning Hub, Study Lens and Vault Structure checks.

## Build and install

Install with the repository's [`install.ts`](../../README.md#build-and-install). It copies `main.js`,
`manifest.json`, `styles.css` and `pi/`. Sittings need the `pi/` folder. Without it, only the phone features work. Enable Pi Learn under Community plugins.

## Bundled pi files

`pi/skills/` holds `teach`, `practice`, `curate`, `ingest` and `synthesize`. `pi/extensions/` holds `learn-cards.ts`
(the `recall`, `spot` and `order` tools, which only Pi Learn draws) and `sessions.ts` (the
`/learn-sessions` command). The `ask`, `quiz` and `narrow` tools come from
[pi-questions](https://github.com/larsboes/agent-config/tree/main/pi/pi-questions), copied into
`pi/packages/pi-questions/` ([source and drift check](tools/pi-questions.SOURCE.md)). The skills read the vault's `AGENTS.md`
and the contract it names before they write.

## Acknowledgements

Pi Learn's method started from Amos Blomqvist's pi learning system
[amosblomqvist/learn](https://github.com/amosblomqvist/learn): the `teach` skill, the graded
`quiz` and the `ask` popup. That repository has no license, so this one copies no code or text
from it. The ideas came from it, and the implementation here is separate. In a check on
2026-11-22, `pi/skills/teach/SKILL.md` shared no seven-word phrase with its `teach` skill.
The questions extension, now [pi-questions](https://github.com/larsboes/agent-config/tree/main/pi/pi-questions), shared 0.7 % with its `quiz.ts`, all of it standard pi-tui key
handling and theme calls. The prediction step, claim extraction and the `practice` skill
paraphrase [amosblomqvist/learnharness](https://github.com/amosblomqvist/learnharness)
(AGPL-3.0). In a check on 2026-12-23, the skills shared no eight-word phrase with either repository.

## License

MIT. See [LICENSE](LICENSE).

## Check

`bun run check` in this directory typechecks `src/` and `pi/` against the pinned Pi version, runs
`tests/` and builds. The tests cover the cards' keyboard and cancellation paths, sitting start, reset
and finish, pending dialogs, scroll position and the exchange with the Pi process. Obsidian and Pi are
stand-ins there, so they do not prove that the view renders.

The view needs Obsidian, so these checks are manual:

1. Open a learning path note, open Pi Learn from the ribbon, type a topic and press Enter. Teach
   starts, and the Teach, Practice and Finish controls stay visible after the first reply.
2. A `quiz` card appears, takes thinking and confidence, and reveals the verdict. Its answered
   question stays expandable after Next, and Stop works during the reveal.
3. Start a new Teach sitting on bounded queues. After the prediction, the completed reply
   mounts a slider. At 8 arrivals/s and 6 service/s, the empty 20-item queue fills after 10 s;
   at 8 service/s, it stays empty. Change the slider with the keyboard and confirm that
   nothing is sent until you describe the observation. Ordinary concept notes still follow edits.
4. Press **Finish sitting**. The closing questions or summary arrive, and the controls report a
   closed sitting only when the skill completed its writes.
5. Reload Pi Learn, then choose Continue on the same track. The saved conversation opens without
   generating a new reply. History opens an older sitting; New session starts fresh without
   changing or deleting its predecessor.
