import { I18nManager } from "react-native";

/**
 * Arabic runs from right to left whatever the phone's language is. `forcesRTL` in app.json covers the first launch;
 * a build made before that setting follows from its second launch on.
 */
export function applyRightToLeft() {
  I18nManager.allowRTL(true);
  I18nManager.forceRTL(true);
}
