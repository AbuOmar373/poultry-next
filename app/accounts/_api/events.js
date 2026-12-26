import { eventWriter } from '../../_api/events.js';

export const financeEvents = {
  capital: eventWriter('capital'),
  draw: eventWriter('draw'),
  expense: eventWriter('expense'),
  receive: eventWriter('receive'),
  pay: eventWriter('pay'),
  open_cash: eventWriter('open_cash'),
  open_due: eventWriter('open_due'),
};
