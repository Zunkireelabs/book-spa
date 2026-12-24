// MOCKUP: the sample plan options for the shared plan cards.
import { PLANS, UNIT } from './data';

export const NONE = 'Commission only';
export const CUSTOM = 'Custom';
const note = (p) => (p === NONE ? 'No monthly fee' : p === CUSTOM ? 'Set your own price' : `NPR ${PLANS[p].toLocaleString('en-IN')} a ${UNIT[p]} a month`);
export const OPTIONS = [NONE, ...Object.keys(PLANS), CUSTOM].map((key) => ({ key, title: key, note: note(key) }));
export { default } from 'pages/platform/components/PlanCards';
