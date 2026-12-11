/** Default wristband sheet layout (FR-IO-09, D-56). Pure. */
import type { WristbandLayout } from './types';

export const DEFAULT_LAYOUT: WristbandLayout = {
  paper: 'a6',
  orientation: 'landscape',
  cols: 3,
  rows: 2,
  numberSize: 'md',
  showName: true,
  cutLines: true,
};
