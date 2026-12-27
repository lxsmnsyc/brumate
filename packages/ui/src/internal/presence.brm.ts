// When an overlay that renders into a portal is in the page, which Popover and ModalOverlay share.
// The part shows and hides its own element, and this decides when, and gives back what the overlay
// held on the page when it leaves.
import { $client, $effect, $signal, $untrack } from 'brumate/signals';
import { queueLoad, queueOpen, release, stopEscapeOutside } from '../overlay.ts';

/**
 * The state of an overlay with a layer. `wanted` says that it should be open. `panel` is the
 * element that `show` holds on the page, and `layer` the element of the portal that holds it. `show`
 * and `hide` take the number of their run, which is over once `run` has another one. `show` calls
 * `mount`, then `settle` once the overlay has entered. `hide` calls `startLeave` when the leave
 * animation starts, and `unmount` at its end.
 */
export function presence(
  wanted: boolean,
  layerId: string,
  panel: unknown,
  layer: HTMLElement | undefined,
  show: (
    token: number,
    taken: (focusEarly: () => boolean) => boolean,
    loaded?: boolean,
  ) => Promise<void>,
  hide: (token: number) => Promise<void>,
) {
  // It is in the page: open, or leaving.
  let mounted = $signal(false);
  let rested = $signal(false);
  let leaving = $signal(false);
  // Whether it is shown or opening, and not leaving. A change to the value it already shows, such as
  // the first write of a bound start value, opens nothing again.
  let shown = $signal(false);
  let run = $signal(0);
  // Set while the queued turn of the client callback is the one to open it, after an #offscreen body
  // hid it.
  let queued = $signal(false);

  function mount() {
    mounted = true;
  }

  function settle() {
    rested = true;
  }

  function startLeave() {
    leaving = true;
  }

  function unmount() {
    leaving = false;
    mounted = false;
  }

  // When the overlay leaves the page while it is open, such as with an #if around it, its element
  // goes with it, and what it held on the page is given back.
  function leave() {
    const element = panel as HTMLElement | undefined;
    if (element && !element.isConnected) {
      release(element, layer);
      stopEscapeOutside(layerId);
    }
  }

  // A client navigation runs the cleanups of the page before it removes its markup, so the
  // element is still in the page. The scope is gone for good, so everything is given back.
  function leavePage() {
    const element = panel as HTMLElement | undefined;
    if (element) {
      release(element, layer);
    }
    stopEscapeOutside(layerId);
    // A route that leaves keeps the markup of a portal, so the layer goes here.
    layer?.remove();
    // An #offscreen body that hides runs this too. When it shows, it runs the effect and the client
    // callback again, and the callback opens the overlay after the ones before it, if it is still
    // wanted. An effect that opened it would not wait for them.
    queued = true;
    // An open that waits for its turn is off too.
    run += 1;
    shown = false;
    mounted = false;
    rested = false;
    leaving = false;
  }

  $effect(() => {
    const next = wanted;
    $untrack(change(next));
    return leave;
  });

  // An effect never runs when the page loads, so a start value of `true` opens it here, after the
  // overlays before it. Its cleanup runs even when the value never changes.
  $client(() => {
    // A closed one, such as one inside another overlay, has no turn to take. One that waits for a
    // turn counts for the overlay before it, which then moves focus in early.
    if (!queued && (!wanted || shown)) {
      return () => leavePage();
    }
    // The overlay can leave before its turn comes, and a show then would add listeners that nothing
    // stops.
    let gone = false;
    queueLoad((taken) => {
      if (gone) {
        return;
      }
      queued = false;
      if (wanted && !shown) {
        run += 1;
        leaving = false;
        shown = true;
        return show(run, taken, true);
      }
    });
    return () => {
      gone = true;
      leavePage();
    };
  }, 'load');

  function change(next: boolean) {
    if (queued || (next && shown)) {
      return;
    }
    run += 1;
    if (next) {
      leaving = false;
      shown = true;
      const token = run;
      // One that closes or leaves before its turn does not open.
      queueOpen((taken) => (token === run ? show(token, taken) : undefined));
    } else {
      shown = false;
      if (mounted) {
        rested = false;
        void hide(run);
      }
    }
  }

  return { mounted, rested, leaving, run, mount, settle, startLeave, unmount };
}
