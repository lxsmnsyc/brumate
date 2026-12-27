// The disabled state that a part takes from around it.
import { $getContext, $store } from 'brumate/signals';
import { DisabledContext } from '../contexts.ts';

/**
 * Whether a Fieldset or a Form around the part is disabled, which disables the part too. It is
 * undefined outside both.
 */
export function inheritDisabled() {
  const disabledGiven = $getContext(DisabledContext, undefined);
  const inheritedDisabled = disabledGiven ? $store(disabledGiven) : undefined;
  return { inheritedDisabled };
}
