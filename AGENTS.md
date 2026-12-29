# Agent rules

Read the [README](README.md) first. It lists the plugins, the patched plugins and the skills.

- **Already there:** check native Obsidian, the README's table and [community-plugins.json](community-plugins.json) before you write a plugin.
  Extend the plugin that owns the job.
- Edit the sources here, not the copies in a vault. `install.ts` installs them and keeps the settings in `data.json`.
- Run `bun run check` in the plugin's folder and `bun test ./install.test.ts` here before a commit.
- This repository is public. Keep vault content and personal paths out of it.
