import { eventWriter } from '../../_api/events.js';

export const flockEvents = {
  flock: eventWriter('flock'),
  ready: eventWriter('ready'),
  open_flock: eventWriter('open_flock'),
  mortality: eventWriter('mortality'),
  dispose: eventWriter('dispose'),
};
