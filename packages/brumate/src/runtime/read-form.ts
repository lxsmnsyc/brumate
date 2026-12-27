/**
 * The entries of a form, with those of the button that submitted it, as `new FormData(form,
 * submitter)` gives them. Chrome and Edge 111 ignore the second argument. The loader and `rpc.ts`
 * both read forms with it.
 */
export function readForm(form: HTMLFormElement, submitter: HTMLElement | null): FormData {
  try {
    // A browser with the argument throws for a submitter that is no button, such as a form.
    // oxlint-disable-next-line no-new -- only whether it throws counts
    new FormData(document.createElement('form'), form);
  } catch {
    return new FormData(form, submitter);
  }
  // Without it, a hidden field before the button puts its entry where the browser would.
  const button = submitter as HTMLButtonElement | HTMLInputElement | null;
  let field: HTMLInputElement | undefined;
  // A disabled button sends nothing. The field takes the rest from its place, such as a disabled
  // `<fieldset>`.
  if (button?.name && !button.disabled) {
    field = document.createElement('input');
    field.type = 'hidden';
    field.name = button.name;
    field.value = button.value;
    // A button outside its form names it.
    const owner = button.getAttribute('form');
    if (owner !== null) {
      field.setAttribute('form', owner);
    }
    button.before(field);
  }
  const data = new FormData(form);
  field?.remove();
  return data;
}
