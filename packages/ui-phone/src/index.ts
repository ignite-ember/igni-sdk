/**
 * `@ignite-ember/ui-phone`: igni's phone controls, for igni mobile and for
 * an extension's page when igni frames it on a phone (`bridge.surface`).
 *
 * ```tsx
 * import { IosScreen, IosStack } from "@ignite-ember/ui-phone";
 * import "@ignite-ember/ui-phone/phone.css";
 * document.documentElement.dataset.ui = "phone";
 * ```
 */
export {
  BackChevron,
  IosList,
  IosRow,
  IosScreen,
  IosSearchField,
  IosSegmented,
  IosStack,
  IosSwitch,
  IosTile,
  NavButton,
  RowChevron,
  type StackPage,
} from "./Ios.js";
export { takeInnerBack, useInnerBack } from "./innerBack.js";
