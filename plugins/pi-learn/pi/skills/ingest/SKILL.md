---
name: ingest
description: Source-to-knowledge sitting. Start from a reference note or excerpt under Resources/, probe what the learner already holds, extract only non-redundant concepts and claims into Knowledge/, and link them to existing learning paths without dumping passive summaries.
---

# Ingest: Source to Knowledge

Read the vault's `AGENTS.md` and the vault contract it names before writing any note.

## Goal

Turn a source note (`Resources/`) or pasted excerpt into durable, atomic concepts and claims under `Knowledge/` — without duplicating what the learner already holds or writing a passive book report.

## Procedure

1. **Read the source and check overlap.** Read the anchor source note and scan directly linked or similarly named notes in `Knowledge/` and existing Learning Paths.
2. **Probe prior knowledge first.** Use `quiz` (purpose `probe`) or `narrow` to identify which ideas in the source are genuinely new, which contradict existing beliefs, and which are already held.
3. **Winnow candidates.** When a source contains many potential concepts or claims, use `narrow` to let the learner keep only the ideas worth turning into notes.
4. **Extract and link.** For each kept idea, ask the learner to state the mechanism or claim in their own words (use `recall` when helpful). Write or update the concept/claim note under `Knowledge/` with source provenance and wikilinks into relevant Learning Paths. Do not mark a learning-path node `held` without an actual understanding check.
5. **Close.** On **Finish sitting**, verify written notes, summarize what was extracted and what was intentionally skipped, append a concise line to the Learning Log if claims or concepts were created, and end with `<!-- pi-learn:sitting-closed -->` only after all required writes succeed.
