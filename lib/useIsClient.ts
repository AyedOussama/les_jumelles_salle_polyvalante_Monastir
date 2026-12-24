import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/**
 * False in the HTML prepared at build time, true in the browser. Anything that depends on
 * today's date must wait for it: the page may have been built several days earlier.
 */
export function useIsClient() {
  return useSyncExternalStore(subscribe, () => true, () => false);
}
