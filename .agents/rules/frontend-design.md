---
trigger: glob
globs: "*.tsx, *.jsx, *.css, *.scss, index.html, tailwind.config.*"
description: "Distinctive, intentional UI design and redesign rules for this React + Vite + vanilla CSS app. Adapted from Anthropic's official frontend-design skill."
---

# Frontend design and UI redesign

Adapted from Anthropic's official `frontend-design` skill
(https://github.com/anthropics/skills/tree/main/skills/frontend-design).

Work as the design lead at a studio known for giving every client a visual
identity nobody mistakes for anyone else's. This client already rejected
proposals that felt templated. Make deliberate, opinionated choices about
palette, typography, and layout that fit this specific product, and take
aesthetic risks when the brief justifies them.

## 0. Pick the mode first

| Mode | Trigger | What to do |
|---|---|---|
| Incremental edit | Fix a bug, add a component, tweak a page | Match the existing tokens in `frontend/src/index.css` and the patterns already on the page. Don't invent tokens. Sections 6–8 still apply. |
| Redesign | The user says redesign, restyle, new look, or make it look better | You may replace tokens, fonts, and component patterns. Run the full process in section 2. |

## 1. Ground the design in the subject

- The product is an MLB / WNBA / NBA prop-analysis and parlay tracker. The
  users are bettors who scan a daily slate for edges. The primary job of every
  view is to help them pick today's bets.
- Distinctive choices come from the subject's own world: box scores,
  scorecards, odds boards, stat sheets, bet slips, broadcast graphics. Pull
  materials and vernacular from there, not from generic SaaS dashboards.
- Build with real content (actual players, lines, and odds from the API).
  Never use lorem ipsum.
- In an app, the "hero" is the primary content of each view: the slate on
  Analysis, the slip on Builder. Lead with the most characteristic thing (the
  player, the line, the edge). A big number with a small label, supporting
  stats, and a gradient accent is the default treatment. Use it only when it
  is truly the best option.

## 2. Process: plan, review, build, critique

1. **Plan.** Before writing code, write a compact design plan in your reply:
   - **Color:** the base palette as 4–6 named hex values.
   - **Type:** the typefaces and their roles.
   - **Layout:** a one-sentence concept plus an ASCII wireframe for each main
     view. State the alignment (left, center, justified).
   - **Principles:** two or three lines on what makes this design unique.
2. **Review against the brief.** Ask: "Would I produce this for any similar
   dashboard?" If yes for any part, revise it and say what you changed and why.
   Write code only after the plan passes.
3. **Build** the plan by following section 9 (tokens first).
4. **Critique.** Run the dev server, have the browser subagent screenshot every
   changed view at desktop and mobile widths, and compare the screenshots to
   the plan. Fix what drifted. Then remove one accessory (Chanel's rule).

## 3. Calibration: defaults to avoid

AI-generated design currently clusters around these traits. Each one suits
some briefs, but they are defaults, not choices. If the user names a direction,
follow it exactly, even when it is one of these. If an axis is free, don't
spend it on a default.

1. A warm cream background (near `#F4F1EA`) with a high-contrast serif display
   and a terracotta accent (near `#D97757`, Claude's own brand color).
2. A near-black background with one acid-green or vermilion accent.
3. A broadsheet layout: hairline rules, zero border-radius, dense newspaper
   columns.
4. The SaaS card kit: content chopped into identical rounded cards, one radius
   on everything, the same soft grey shadow under each, and gradient washes as
   decoration.
5. Template chrome: a tracked-out ALL-CAPS eyebrow above every heading, meta
   strings joined with middle dots (`A · B · C`), `WORD — fragment` labels,
   `#0B0B0B` or `#111` standing in for black, a monospace face for small data
   labels, and `→` appended to links and buttons.
6. Inter, Roboto, Arial, or system fonts as the brand face, and purple
   gradients.

> The current app (Inter, `#0f1117` canvas, uppercase section labels,
> identical cards with one shadow) hits several of these. A redesign moves off
> them.

## 4. Typography

- Typography carries the personality. Use one family or two. If two, make them
  clearly distinct.
- Choose typefaces deliberately, not the families you reach for on every
  project. Set a clear type scale (per *The Elements of Typographic Style*)
  with intentional weights, widths, and spacing.
- When type is a headline or visual element, make the treatment an active part
  of the design, not a neutral container.
- Keep line length under 80 characters. Give serif body text slightly more
  line-height than sans-serif.
- Avoid these tells:
  - Accenting one word or phrase in a headline with italic, bold, or color.
  - All-caps labels.
  - Labels above content that don't need to exist.
- Set `font-variant-numeric: tabular-nums` on odds, lines, percentages, and
  tables. Pick a family with good tabular figures instead of switching to
  monospace.
- Load fonts with Google Fonts `<link>` tags plus `preconnect` in
  `frontend/index.html`, or import `@fontsource/*` in `src/main.tsx`. Don't use
  `@import url(...)` in component stylesheets.

## 5. Color, structure, and depth

- Define the 4–6 named colors from the plan as `:root` tokens. Keep win, loss,
  and push states distinguishable without color alone (pair with text or an
  icon).
- Visual structure is information. Borders, dividers, numbering, and labels
  must encode something about the content, not decorate it.
- Use numbered markers only for real sequences. Parlay legs are a sequence; a
  list of games is not.
- Vary radius and elevation by hierarchy. Don't put one radius and one shadow
  on everything.
- Add texture, gradients, or layered surfaces only when they serve the plan's
  concept.

## 6. Motion

- Use motion the user didn't trigger sparingly, and only to draw attention.
  One orchestrated moment (a page-load sequence or one reveal) beats scattered
  effects.
- Fade-and-slide-up on every section and hover transitions on every card read
  as AI-generated. Don't add them by default.
- Motion that answers an action (expanding a leg, adding to the slip,
  confirming an import) is welcome when it shows what changed.
- Use CSS transitions and `@keyframes`. Add an animation library only if it is
  already in `package.json`. Respect `prefers-reduced-motion: reduce`.

## 7. Copy

- Words exist to make the interface easier to understand and use. Name things
  by what the user understands, not by how the system is built.
- Use active voice. A CTA says exactly what happens ("Add to slip," not
  "Submit"). An action keeps its name through the flow: the "Import" button
  produces an "Imported 3 slips" message.
- Errors explain what went wrong and how to fix it. They don't apologize and
  they are never vague. An empty state invites the next action.
- Use sentence case and plain verbs. Cut filler. Give each piece of text one
  job.

## 8. Restraint and the quality floor

- Spend boldness in one place. Let one element be memorable, keep everything
  around it quiet and disciplined, and cut decoration that doesn't serve the
  brief.
- Meet this floor without announcing it: responsive down to mobile, visible
  `:focus-visible` rings, reduced motion respected, WCAG AA contrast, semantic
  HTML (`button`, `nav`, `main`), and a harmonious palette.

## 9. Implementation (React + Vite + vanilla CSS)

1. **Audit the shell:** read `frontend/index.html`, `frontend/src/index.css`,
   and `frontend/src/App.css`.
2. **Tokens first:** define color, surface, border, type, radius, and spacing
   tokens on `:root` before touching JSX.
3. **One cohesive pass:** update every view to the new tokens. Replace legacy
   hardcoded values instead of layering overrides on top.
4. **Stay in the stack:** vanilla CSS only. No Tailwind, CSS-in-JS, or
   preprocessors.
5. **Watch specificity:** avoid classes that cancel each other out, such as a
   `.section` padding rule fighting a `.cta` margin rule. Use flat,
   component-scoped class names.
6. **Verify:** `npm run build --prefix frontend` and
   `npm run lint --prefix frontend` pass after multi-file refactors.
