import type { Mode } from '../../../common/context.js';

// The request scope has already resolved the selected dataset and session.
export class AuditQueryDto {
  constructor(readonly mode: Mode) {}
}

export class EditDocumentDto {
  ref!: string;
  version!: string;
  reason!: string;
  changes!: Record<string, string>;
}
