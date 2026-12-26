/** A browser reads the layout direction from the page. */
export function applyRightToLeft() {
  document.documentElement.dir = "rtl";
  document.documentElement.lang = "ar";
}
