import { eventWriter } from '../../_api/events.js';

export const stockEvents = {
  purchase: eventWriter('purchase'),
  consume: eventWriter('consume'),
  transfer: eventWriter('transfer'),
  waste: eventWriter('waste'),
  adjust: eventWriter('adjust'),
  open_stock: eventWriter('open_stock'),
};
