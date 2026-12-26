import { Injectable } from '@nestjs/common';
import type { FarmContext } from '../../common/context.js';
import { owner, requireRole } from '../../common/permissions.js';
import type { FarmSettingsDto } from './dto/settings.dto.js';

@Injectable()
export class SettingsService {
  async update({ store, u, mode, lang, t, json }: FarmContext, body: FarmSettingsDto) {
    requireRole(owner(u));
    return json(await store.settings(mode, body, u.username, lang, t));
  }
}
