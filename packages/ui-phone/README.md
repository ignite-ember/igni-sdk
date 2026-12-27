# `@ignite-ember/ui-phone`

igni's phone controls: the iOS screens, lists, search bar, segmented
control, switch and navigation stack that igni mobile is drawn with. An
extension's page draws its phone layout with the same ones, so on a phone
it reads as part of the app rather than as a desktop page made small.

```bash
npm install @ignite-ember/ui-phone
```

```tsx
import { connect } from "@ignite-ember/extension-bridge";
import { IosList, IosRow, IosScreen, IosStack } from "@ignite-ember/ui-phone";
import "@ignite-ember/ui-phone/phone.css";

const bridge = await connect();
if (bridge.surface === "phone") {
  document.documentElement.dataset.ui = "phone";
  // Render the phone layout: one screen at a time in an IosStack.
}
```

## On a phone only

Nothing in `phone.css` applies until the page's root carries
`data-ui="phone"`. igni says which surface frames a page in its greeting
(`bridge.surface`: `"phone"` in igni mobile, `"desktop"` everywhere else,
including hosts older than the field), so a page that sets the attribute
only on `"phone"` keeps its desktop look on every desktop, at any window
width.

## What is in it

| Export | What it stands in for |
|---|---|
| `IosScreen` | A screen: a navigation bar over a scrolling body whose large title folds into the bar, which takes the system blur once something scrolls under it. |
| `IosStack`, `StackPage` | A navigation stack: a page pushes in from the right and pops with a swipe from the left edge (or from anywhere, with `anywhere`). |
| `IosList`, `IosRow` | An inset grouped list and its rows: icon, title, subtitle, detail, chevron. |
| `IosSearchField` | The search bar, with Clear and Cancel. |
| `IosSegmented` | The segmented control. |
| `IosSwitch` | The switch. |
| `NavButton`, `BackChevron`, `RowChevron` | A bar's text button and the two chevrons. |
| `useInnerBack`, `takeInnerBack` | Screens that step back before what holds them closes, for an app's own back button. |

Give a screen `className="ios-screen--page"` to lay it out as igni's own
pages are: the large title on a 64-point row under the status bar, where
igni's Files, Inbox and Extensions put theirs. Without it a screen has
iOS's 44-point bar, as a sheet does.

## Tokens

The controls are drawn with igni's theme tokens (`--fg`, `--bg`,
`--bg-surface`, `--bg-raised`, from `@ignite-ember/ui-css`, and sent to a
framed page by igni), so light and dark both follow. `phone.css` adds
iOS's text sizes (the `--text-*` steps), its semantic colours (`--ios-*`)
and the 44-point tap size (`--tap`). `--safe-top` and `--safe-bottom` are
the screen's insets; a framed page sets `--safe-top` to
`var(--inset-top)`, which igni mobile sets to the status bar's height
(the frame reaches the top of the screen).
