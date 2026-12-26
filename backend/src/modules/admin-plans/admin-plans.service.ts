import { Injectable } from '@nestjs/common';
import { listPlans, savePlan } from '../../../../lib/plans.mjs';
import type { AdminContext } from '../../common/context.js';
import type { PlanStatusDto, SavePlanDto } from './dto/admin-plans.dto.js';

@Injectable()
export class AdminPlansService {
  async list({ db, json }: AdminContext) {
    return json({ plans: await listPlans(db, { admin: true }) });
  }

  async save({ db, admin, afterCommit, json }: AdminContext, body: SavePlanDto) {
    const plan = await savePlan(db, body, admin.username, afterCommit, false);
    return json({ plan }, body.id === undefined ? 201 : 200);
  }

  async status({ db, admin, afterCommit, json }: AdminContext, body: PlanStatusDto) {
    return json({ plan: await savePlan(db, body, admin.username, afterCommit, true) });
  }
}
