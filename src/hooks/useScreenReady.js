import { useEffect } from 'react';
import { rum, SCREEN_READY } from '../lib/rum';

/** ZNLY-515: tell RUM that `screen`'s main content is drawn with data, using that screen's rule in lib/rum SCREEN_READY. Fires once per watched screen. */
export default function useScreenReady(screen, state) {
  const ready = SCREEN_READY[screen](state);
  useEffect(() => { if (ready) rum.screenReady(screen); }, [screen, ready]);
}
