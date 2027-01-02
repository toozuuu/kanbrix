# Accessibility Statement

Kanbrix is committed to making project management accessible to everyone, including people using keyboards, screen readers, magnification, and reduced-motion or high-contrast settings.

## Conformance Target

We aim to conform to **WCAG 2.2 Level AA** across the Kanbrix web application (`apps/web`).

## Accessibility Features

### Keyboard Navigation
- **Skip link:** A "Skip to workspace content" link is provided at the top of workspace pages so keyboard users can jump directly to `<main>`.
- **Visible focus indicators:** Interactive elements use a consistent `:focus-visible` outline (`2px` width, `2px` offset), with `forced-colors` / system `Highlight` support for high-contrast modes.
- **Drag-and-drop alternatives:** Every Kanban card includes an accessible status `<select>` (`Move <KEY> to status`) so issues can be moved between columns without using a pointer.
- **Keyboard shortcuts:** Quick search (`/`) and `Escape` dismissal for dialogs and popovers work from the keyboard.

### Visual & Motion Preferences
- **Themes:** Light, Dark, and System appearance modes are available from the sidebar and personal settings.
- **Adjustable text size:** Users can choose between `Compact` (14px), `Default` (16px), `Comfortable` (17px), and `Large` (18px) base font scales in Personal Settings (`data-font-scale`).
- **Reduced motion:** Animations and transitions respect the operating system's `prefers-reduced-motion: reduce` preference.

### Screen Readers & Semantic Structure
- **Landmarks and headings:** Pages use semantic HTML landmarks (`header`, `nav`, `aside`, `main`, `section`, `fieldset`/`legend`) and structured headings across issue tracking, Service Desk & Customer Portal, Assets & CMDB, Code Browser, Pull Requests, Kanbrix Actions, and Package Registry views.
- **ARIA support:** Modals, dropdowns (`SelectBox`, `.dropdown-surface`), date/time pickers (`DateField`), tabs, toolbars, and toggles expose roles and states (`role="dialog"`, `aria-modal="true"`, `role="listbox"`, `role="menu"`, `role="tablist"` / `role="tab"`, `aria-expanded`, `aria-pressed`, `aria-invalid`).
- **Live feedback:** Form validation errors and async feedback use `role="alert"` and `role="status"` regions so updates are announced without moving focus.

## Testing Practices

- **Static a11y linting (v1.5.0):** `npm run lint` runs Biome accessibility (`a11y`) rules across the entire frontend with zero errors and zero warnings.
- **Internationalization & RTL (v1.5.0):** Ships 7 built-in language packs (`en`, `es`, `fr`, `de`, `ja`, `ar` RTL, `si`) and browser-translation DOM guards (`translate="yes"` with `notranslate` protection for code, keys, and diagrams).
- **Component tests:** Frontend tests in `apps/web` prioritize accessible Testing Library queries (`getByRole`, `getByLabelText`) to catch missing labels and broken semantics.
- **Browser tests:** End-to-end Playwright checks in `scripts/` interact with the UI through ARIA roles and accessible names.

## Known Limitations

- **Data visualizations & timelines:** Charts (burndown, cumulative flow, control chart) and timeline/calendar layouts are primarily visual; tabular and list views are provided as alternatives where applicable.
- **Third-party Markdown & Mermaid content:** User-authored diagrams rendered via Mermaid may have limited screen-reader descriptions depending on diagram complexity.

## Reporting an Accessibility Issue

If you encounter an accessibility barrier in Kanbrix, please [open an issue](https://github.com/toozuuu/kanbrix/issues/new) with the `accessibility` label and include:

- The page, view, or component where the issue occurs.
- What you expected to happen and what happened instead.
- Your browser, operating system, and assistive technology (if applicable, e.g. NVDA, VoiceOver, JAWS, keyboard-only).
