---
description: "Admin UI design — L1-L5 taxonomy, CSS Modules, tokens, composition"
globs: "**/*.tsx,**/*.css"
alwaysApply: false
---

# Design (Admin UI)

## Stack
- React
- CSS Modules + CSS custom properties (design tokens)
- Icons via `lucide-react`
- React Flow for schema management
- L1-L5 component taxonomy

## Component Taxonomy (L1–L5)

Every element is a discrete thing with its own boundary and reason for existing.

| Level | Role | What it does | Directory |
|-------|------|-------------|-----------|
| **L1** | Shell | Page wrapper, defines slots for Containers | `shells/` |
| **L2** | Container | Dedicated screen region (TopBar, Navigator, SideBar, main pane) | `containers/` |
| **L3** | Widget | Complete end-to-end task; combines organs and primitives into input + output (DataGrid, SchemaEditor, PolicyEditor) | `widgets/` |
| **L4** | Organ | Single-direction — Display (output), Interface (input), or Panel (metric) | `displays/`, `interfaces/`, `panels/` |
| **L5** | Primitive | Content-agnostic mechanism (Button, Icon, Card, Dialog, Input…) | `primitives/` |

CRITICAL: Go review relevant component examples to learn the pattern before building.

### Determining Level

- Orchestrates the whole page with slots? → **L1 Shell**
- Dedicated screen region where a type of activity happens? → **L2 Container**
- Complete task combining input + output? → **L3 Widget**
- Single-direction (renders ONE record OR captures ONE value)? → **L4 Organ**
- Generic mechanism, zero domain knowledge? → **L5 Primitive**

## Composition Rules

- Shell → Container → Widget → Organ → Primitive (strict hierarchy); deeper layers MUST NOT import from shallower ones
- Widgets combine organs into a complete task (input + output together)
- Organs are single-direction: Display (output), Interface (input), or Panel (aggregate metric)
- Primitives know nothing about domain data — if it references tables, policies, or flows, it's an Organ
- The grid's filter panel uses the same JSON filter format as the API
- CRITICAL: No random inline HTML or CSS. Use (or propose to build) an L1-L5 component.

## Before Creating ANY UI Component

1. Determine its **level** using the taxonomy above
2. Check if it already exists in the correct directory
3. Place it in the correct directory based on level
4. Create a co-located `ComponentName.module.css` for styles

## Styling

- **CSS Modules** — every component is a pair: `ComponentName.tsx` + `ComponentName.module.css`
- **Token references** — styles use `var(--token-name)`, never raw hex/px values
- **Class composition** — combine module classes via arrays + `.filter(Boolean).join(" ")`
- **No utility classes** — no Tailwind, no global CSS class overrides

```tsx
import styles from "./MyComponent.module.css"

const cls = [
  styles.root,
  active && styles.active,
  size === "small" && styles.small,
].filter(Boolean).join(" ")

return <div className={cls}>…</div>
```

## What NOT to do

- Do not use Tailwind, Shadcn, Radix, or any utility-class framework
- Do not put domain-aware components in `primitives/`
- Do not create a Widget that only does input OR only output — that's an Organ (L4)

## General

- Semantic HTML
- Keyboard navigation (the grid must be fully keyboard-drivable)
- WCAG 2.1 AA contrast
- Touch targets min 44×44px
- Clear loading/error states
