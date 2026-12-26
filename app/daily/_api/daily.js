import { eventWriter } from '../../_api/events.js';

export const productionEvents = {
  daily: eventWriter('daily'),
  open_egg: eventWriter('open_egg'),
  egg_waste: eventWriter('egg_waste'),
};
