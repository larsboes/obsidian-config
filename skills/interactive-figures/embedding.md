# Embed a trusted figure in Obsidian

Use the Interactive Figures plugin only for HTML and scripts you trust.
For unreviewed content, deliver a standalone file instead of running it inside a note.

## Native rendering

Use an `interactive` block for a fragment with scoped CSS and JavaScript.
The plugin mounts it inside the note and reloads it when the asset changes.

````markdown
```interactive
file: Knowledge/Computing/Systems/Platforms/Assets/dial-indicator.html
height: 560
```
````

Replace the example path with the vault-relative path the vault rules permit.
Use `title:` for an optional label. Omit `height:` for automatic height.

Scope selectors and DOM lookups to the figure root so multiple copies can coexist.
Use a one-shot `interactive-dispose` listener on that root to release timers, animation frames and listeners.
Handle `interactive-visibility` on the root. Pause animation when `event.detail.visible` is false.
Use the plugin's theme variables and handle `obsidian-theme-change`.

Before adding lifecycle code, check the installed version's renderer and theme contract.
In the plugin source, see `native-renderer.ts` and `theme.ts`.

## Full documents

Use `html-embed` iframe mode when isolation matters or styles depend on the document body.
The native renderer keeps only the body's children. It drops body classes and theme attributes.
Check the iframe renderer's script, resize and asset-loading rules separately.

Verify the result inside the note, including theme changes, navigation away and back, and multiple copies.
If you cannot check the host, mark embedding unverified. A browser preview proves only standalone rendering.
Use a static SVG or PNG for print or sharing, not as a substitute for a requested interactive embed.
