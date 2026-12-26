import { Injectable } from '@nestjs/common';
import type { FarmContext } from '../../common/context.js';
import { owner, requireRole } from '../../common/permissions.js';
import type { CreateUserDto, UserLanguageDto, UserStatusDto } from './dto/users.dto.js';

@Injectable()
export class UsersService {
  async list({ store, u, lang, json }: FarmContext) {
    requireRole(owner(u));
    return json({ users: await store.listUsers(lang) });
  }

  async create({ store, u, lang, json }: FarmContext, body: CreateUserDto) {
    requireRole(owner(u));
    return json(await store.createUser(body, u.username, lang), 201);
  }

  async changeLanguage({ store, u, json }: FarmContext, body: UserLanguageDto) {
    requireRole(owner(u));
    return json(await store.changeUserLanguage(body, u.username));
  }

  async changeStatus({ store, u, json }: FarmContext, body: UserStatusDto) {
    requireRole(owner(u));
    return json(await store.changeUser(body, u.username));
  }
}
