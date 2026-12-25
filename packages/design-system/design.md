# Design system

One accent on quiet neutrals. Color carries meaning; position and weight carry hierarchy.

- **Surfaces.** `background` is the page, `card` a raised panel, `popover` anything floating. `muted` and
  `secondary` are quiet fills, `accent` the hover and selection fill.
- **Text.** `foreground` by default, `muted-foreground` for what matters less. Every `x-foreground` is
  the text color on `x`, and each pair meets WCAG AA in both themes.
- **Edges.** `border` divides and may be faint. `input` is the edge of a control (a field, a checkbox, an
  outlined button): it and the focus `ring` stand at least 3:1 off `background` and `card` in both
  themes (WCAG 1.4.11).
- **Meaning.** `primary` is the one accent: the main action, links, the focus `ring`. `destructive`,
  `ok`, `warn` and `info` are states, never decoration; `ok-wash`, `warn-wash` and `destructive-wash` are
  their pill fills.
- **Shape.** One `radius`; `rounded-sm`, `-md`, `-lg` and `-xl` derive from it. `rounded-panel` is a page
  panel. Three shadows, by elevation.
- **Motion.** `fast` for hover and press, `base` for most changes, `slow` for entering and leaving.
- **Dark.** Follows the system; a `.dark` or `.light` class on an ancestor overrides it.
- **Pages.** Answer first: the page opens with one plain sentence saying what to do or what was learned, and
  whatever needs the owner stays open near the top. Reference tables, commands and hashes are closed in
  `<details>` whose summary states the finding or names the reference inside. A state is a small colored dot
  and one short visible word, shown only when it is not the normal state. Nothing means something only in a
  tooltip, an icon or an accessible name. A chart prints its words and values beside its marks. The title row
  is the `h1`, then a quiet line with the time, and the word Simulation once when the records are simulated.

Name a value by its token (`bg-primary`, `var(--primary)`), never by its value. Where a literal color
is unavoidable, such as a chart series or third-party markup, say why on the line above:
`// eslint-disable-next-line design-system/no-literal-colors -- chart series`.

Pages rendered without Tailwind (every `prototype/*.html` and the reports built from them) open with
`generated/tokens.css` and the shared rules in `packages/engine/src/html-kit.vibe`; `pnpm prototypes`
rewrites that first `<style>` after a token change.

## Changing it

`tokens.json` is the source; the CSS in `generated/` and the table below are built from it. Nothing reads
this prose into tokens. To change the design, describe it, and have the change written as a list in a file:

```json
[{ "path": "color.light.primary", "value": "oklch(0.45 0.2 277)", "reason": "deeper accent" }]
```

- `pnpm exec spec tokens apply changes.json` refuses an unknown path, an invalid value or a
  pair below AA, and prints each token before and after.
- The same with `--write` updates `tokens.json`, the CSS and the table.
- `pnpm --filter @autogtm/design-system build` regenerates; `pnpm --filter @autogtm/design-system check` fails on invalid tokens, low contrast or a stale table.

<!-- tokens:start -->
| Color | Light | Dark |
| --- | --- | --- |
| `background` | oklch(0.985 0.003 250) | oklch(0.155 0.01 255) |
| `foreground` | oklch(0.18 0.015 255) | oklch(0.945 0.006 250) |
| `card` | oklch(1 0 0) | oklch(0.195 0.012 255) |
| `card-foreground` | oklch(0.18 0.015 255) | oklch(0.945 0.006 250) |
| `popover` | oklch(1 0 0) | oklch(0.195 0.012 255) |
| `popover-foreground` | oklch(0.18 0.015 255) | oklch(0.945 0.006 250) |
| `primary` | oklch(0.5 0.19 258) | oklch(0.66 0.17 258) |
| `primary-foreground` | oklch(1 0 0) | oklch(0.155 0.01 255) |
| `secondary` | oklch(0.964 0.004 250) | oklch(0.235 0.014 255) |
| `secondary-foreground` | oklch(0.18 0.015 255) | oklch(0.945 0.006 250) |
| `muted` | oklch(0.964 0.004 250) | oklch(0.235 0.014 255) |
| `muted-foreground` | oklch(0.45 0.012 255) | oklch(0.7 0.012 250) |
| `accent` | oklch(0.945 0.025 258) | oklch(0.265 0.05 258) |
| `accent-foreground` | oklch(0.18 0.015 255) | oklch(0.945 0.006 250) |
| `destructive` | oklch(0.54 0.19 25) | oklch(0.7 0.17 25) |
| `destructive-foreground` | oklch(1 0 0) | oklch(0.155 0.01 255) |
| `border` | oklch(0.905 0.007 250) | oklch(0.285 0.012 255) |
| `input` | oklch(0.6 0.014 250) | oklch(0.54 0.015 255) |
| `ring` | oklch(0.5 0.19 258) | oklch(0.66 0.17 258) |
| `ok` | oklch(0.48 0.14 156) | oklch(0.76 0.15 156) |
| `warn` | oklch(0.53 0.14 68) | oklch(0.8 0.15 72) |
| `info` | oklch(0.5 0.16 258) | oklch(0.78 0.11 258) |
| `ok-wash` | oklch(0.955 0.026 156) | oklch(0.24 0.045 156) |
| `warn-wash` | oklch(0.965 0.032 72) | oklch(0.26 0.045 70) |
| `destructive-wash` | oklch(0.958 0.028 25) | oklch(0.25 0.05 25) |

| Token | Value |
| --- | --- |
| `radius` | 0.5rem |
| `rounded.panel` | 1rem |
| `font.sans` | "Plus Jakarta Sans", ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif |
| `font.mono` | "JetBrains Mono", ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace |
| `shadow.sm` | 0 1px 2px oklch(0.16 0.015 255 / 0.06) |
| `shadow.md` | 0 4px 12px oklch(0.16 0.015 255 / 0.1) |
| `shadow.lg` | 0 12px 32px oklch(0.16 0.015 255 / 0.16) |
| `breakpoint.sm` | 40rem |
| `breakpoint.md` | 48rem |
| `breakpoint.lg` | 64rem |
| `breakpoint.xl` | 80rem |
| `safe.top` | max(env(safe-area-inset-top, 0px), var(--native-inset-top, 0px)) |
| `safe.bottom` | max(env(safe-area-inset-bottom, 0px), var(--native-inset-bottom, 0px)) |
| `safe.left` | max(env(safe-area-inset-left, 0px), var(--native-inset-left, 0px)) |
| `safe.right` | max(env(safe-area-inset-right, 0px), var(--native-inset-right, 0px)) |
| `duration.fast` | 100ms |
| `duration.base` | 150ms |
| `duration.slow` | 300ms |
| `ease.standard` | cubic-bezier(0.4, 0, 0.2, 1) |
<!-- tokens:end -->
