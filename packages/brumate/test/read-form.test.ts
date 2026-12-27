// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readForm } from '../src/runtime/read-form.ts';

// Compares the entries that `readForm` makes without the second argument of `FormData`, as in
// Chrome 111, with the native ones. happy-dom differs from browsers for a button with an empty
// value, a disabled button and an image button, so `e2e/suites/nitro.mjs` compares in Chrome.
const Native = window.FormData;

/** Takes the second argument of `FormData` away, as in Chrome 111. */
function dropSubmitter(): void {
  vi.stubGlobal(
    'FormData',
    class extends Native {
      // oxlint-disable-next-line typescript/no-useless-constructor -- it drops the second argument
      constructor(form?: HTMLFormElement) {
        super(form);
      }
    },
  );
}

/** Puts a form in the page, and gives it with its button `#go`. */
function mount(html: string): [HTMLFormElement, HTMLElement | null] {
  document.body.innerHTML = html;
  return [document.querySelector('form')!, document.querySelector<HTMLElement>('#go')];
}

async function list(data: FormData): Promise<[string, string][]> {
  const entries: [string, string][] = [];
  for (const [name, value] of data) {
    entries.push([name, typeof value === 'string' ? value : `${value.name}:${await value.text()}`]);
  }
  return entries;
}

afterEach(() => vi.unstubAllGlobals());

describe('readForm without the submitter argument', () => {
  const CASES: Record<string, string> = {
    'a named button, between two fields':
      '<form><input name="a" value="1"><button id="go" name="op" value="delete"></button><input name="b" value="2"></form>',
    'a submit input, beside another button':
      '<form><button name="op" value="save"></button><input id="go" type="submit" name="op" value="delete"></form>',
    'a button without a name':
      '<form><input name="a" value="1"><button id="go" value="x"></button></form>',
    'a button outside its form':
      '<form id="f"><input name="a" value="1"></form><button id="go" form="f" name="op" value="delete"></button>',
    'a button in a disabled fieldset':
      '<form><input name="a" value="1"><fieldset disabled><button id="go" name="op" value="delete"></button></fieldset></form>',
    'a disabled field':
      '<form><input name="a" value="1" disabled><button id="go" name="op" value="delete"></button></form>',
    'a name used twice':
      '<form><input name="op" value="first"><button id="go" name="op" value="second"></button><input name="op" value="third"></form>',
    'no submitter':
      '<form><input name="a" value="1"><button name="op" value="delete"></button></form>',
  };

  for (const [name, html] of Object.entries(CASES)) {
    it(`gives the native entries for ${name}`, async () => {
      const [form, button] = mount(html);
      const before = document.body.innerHTML;
      const wanted = await list(new Native(form, button));
      dropSubmitter();
      expect(await list(readForm(form, button))).toEqual(wanted);
      // The fields that it adds are gone.
      expect(document.body.innerHTML).toBe(before);
    });
  }

  it('sends nothing for a disabled button', async () => {
    // happy-dom sends it, which no browser does.
    const [form, button] = mount(
      '<form><input name="a" value="1"><button id="go" name="op" value="delete" disabled></button></form>',
    );
    dropSubmitter();
    expect(await list(readForm(form, button))).toEqual([['a', '1']]);
  });

  it('sends an empty string for a submit input without a value', async () => {
    // Chrome sends its label, which the second argument would give.
    const [form, button] = mount('<form><input id="go" type="submit" name="op"></form>');
    dropSubmitter();
    expect(await list(readForm(form, button))).toEqual([['op', '']]);
  });

  it('gives the native entries for a form with a file', async () => {
    const [form, button] = mount(
      '<form><input type="file" name="doc"><button id="go" name="op" value="send"></button></form>',
    );
    const input = form.querySelector('input')!;
    Object.defineProperty(input, 'files', { value: [new File(['text'], 'a.txt')] });
    const wanted = await list(new Native(form, button));
    dropSubmitter();
    expect(await list(readForm(form, button))).toEqual(wanted);
  });

  it('sends the name and value of an image button, not where it was clicked', async () => {
    const [form, button] = mount(
      '<form><input name="a" value="1"><input id="go" type="image" name="map" value="v"></form>',
    );
    dropSubmitter();
    // happy-dom also reads an image input as a text field, which no browser does, so the entry
    // is there twice.
    expect(await list(readForm(form, button))).toEqual([
      ['a', '1'],
      ['map', 'v'],
      ['map', 'v'],
    ]);
  });

  it('sends nothing for an image button without a name', async () => {
    const [form, button] = mount('<form><input id="go" type="image"></form>');
    dropSubmitter();
    expect(await list(readForm(form, button))).toEqual([]);
  });
});
