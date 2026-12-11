/** After a failed submit, bring the first invalid field into view and put the cursor in it. */
export function focusFirstInvalid() {
  // Wait a frame so the fields re-rendered with their errors are in the DOM.
  requestAnimationFrame(() => {
    const field = document.querySelector<HTMLElement>("[aria-invalid='true']");
    field?.scrollIntoView({ behavior: "smooth", block: "center" });
    field?.focus({ preventScroll: true });
  });
}
