import { eventWriter } from '../../_api/events.js';

export const assetEvents = {
  asset: eventWriter('asset'),
  asset_edit: eventWriter('asset_edit'),
  asset_add: eventWriter('asset_add'),
  asset_ready: eventWriter('asset_ready'),
  open_asset: eventWriter('open_asset'),
};
