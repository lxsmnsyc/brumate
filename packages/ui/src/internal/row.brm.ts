// What the row of a GridList, a Table and a Tree share: its selection, and its pointer, focus
// and hover.
import { $memo, $setContext, $toStore } from 'brumate/signals';
import type { Key, ListBoxProvided, ListBoxState } from '../collection.ts';
import { CheckboxGroupContext } from '../contexts.ts';
import type { CheckboxGroupState } from '../contexts.ts';
import { interact } from '../interact.brm.ts';
import { SelectionIndicatorContext } from '../selection-indicator.ts';
import type { SelectionIndicatorState } from '../selection-indicator.ts';

/**
 * A row in the list of `list`. `act` runs on a press when nothing is selectable, and `controls`
 * selects the elements in the row whose press is their own.
 */
export function createRow(
  listGiven: ListBoxProvided | undefined,
  list: ListBoxState | null | undefined,
  id: Key,
  disabled: boolean,
  act: () => void,
  controls: string,
) {
  const mode = $memo(list?.selectionMode ?? 'none');
  const selected = $memo(Boolean(list?.selectedKeys.includes(id)));

  // The Checkbox of the selection is checked while the row is selected, and toggles it.
  const checkState = $memo<CheckboxGroupState>({
    value: selected ? [''] : [],
    isDisabled: disabled || mode === 'none',
    isReadOnly: false,
    isInvalid: false,
    isRequired: false,
  });
  $setContext(CheckboxGroupContext, {
    state: $toStore(checkState),
    toggle: () => listGiven?.select?.(id, { shift: false, toggle: true }),
    onInvalid: () => {},
  });

  function select(event: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) {
    if (!list) {
      return;
    }
    if (mode === 'none') {
      act();
      return;
    }
    listGiven?.select!(id, {
      shift: event.shiftKey,
      toggle: list.selectionBehavior === 'toggle' || event.ctrlKey || event.metaKey,
    });
  }

  // The keys of a row are its list's, so the row takes the pointer, the focus and the hover.
  const {
    pressed,
    hovered,
    focused,
    focusVisible,
    onPointerDown: pressDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onPointerEnter,
    onPointerLeave,
    onClick: pressClick,
    onFocus,
    onBlur,
  } = interact(
    disabled,
    disabled,
    select,
    () => {},
    () => {},
    () => {},
    () => {},
    () => {},
    () => {},
    () => {},
    () => {},
  );

  /** True for an event that starts on a control in the row, such as a button, whose press it is. */
  function fromControl(event: Event): boolean {
    const control = (event.target as Element).closest?.(controls);
    return Boolean(control) && control !== event.currentTarget;
  }

  function onPointerDown(event: PointerEvent & { currentTarget: HTMLElement | SVGElement }) {
    if (!fromControl(event)) {
      pressDown(event);
    }
  }

  function onClick(event: MouseEvent & { currentTarget: Element }) {
    if (!fromControl(event)) {
      pressClick(event);
    }
  }

  // A SelectionIndicator inside marks the item while it is selected.
  const selection = $memo<SelectionIndicatorState>({ isSelected: selected });
  $setContext(SelectionIndicatorContext, $toStore(selection));

  return {
    mode,
    selected,
    pressed,
    hovered,
    focused,
    focusVisible,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onPointerEnter,
    onPointerLeave,
    onClick,
    onFocus,
    onBlur,
  };
}
