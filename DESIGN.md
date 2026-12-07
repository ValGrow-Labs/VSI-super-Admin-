# Design notes

The console reuses VSI's own design tokens (`app/tokens.css`, copied from VSI), so it reads as one product:
- **Surfaces:** white page, warm off-white (`--soft`) for the app background, `--line` hairlines, 12px cards, 8px controls, 4px tags.
- **Accent:** the VG gold (`--gold`) for the primary action and the current navigation item. `--gold-soft` for highlights.
- **Text:** charcoal `--ink` for headings, `--text` for body, `--muted` for secondary text.
- **Status:** mint (on, ok), rose (off, error), amber (warn), sky (info) soft pairs only. No other hues.
- **Dark surface:** `--night`, used only for the sign-in panel and toasts.
- **Type:** Outfit for headings, Geist for body, Geist Mono for ids and numbers in tables.

Mode is Operate: scannable tables, one primary action per page, plain-language labels, confirmation dialogs that explain what will happen (and ask for a reason on sensitive changes).

Motion follows a short list of principles: transitions are 150–220 ms with an exponential ease-out, only on state that changes (hover, focus, switches, dialog and toast entry). Nothing animates on page load. `prefers-reduced-motion` turns all of it off.

Every page has loading, empty and error states. Status is never colour-only (tags carry text). Focus rings use the gold-deep outline from the tokens. The layout collapses to a single column with a slide-in menu below 900px.
