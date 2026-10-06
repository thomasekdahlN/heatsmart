import { Director } from './Director';
import { Lang } from './types';

/** The narrow view of the app that devices and the API handlers use. */
export interface HeatSmartAppRef {
  getDirector(): Promise<Director>;
  getLang(): Lang;
}
