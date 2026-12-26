import type { Mode } from '../../../common/context.js';

// The request scope has already resolved the selected dataset and session.
export class AuditQueryDto {
  constructor(readonly mode: Mode) {}
}
