import { EventDto } from '../../../common/event.js';

export class ShareholderDto extends EventDto {
  code!: string;
  name!: string;
}

export class ShareTypeDto extends EventDto {
  code!: string;
  name!: string;
  price!: string | number;
}

export class ShareIssueDto extends EventDto {
  shareType!: string;
  firstShare!: string | number;
  count!: string | number;
  toHolder!: string;
  cashAccount!: string;
}

export class ShareTransferDto extends EventDto {
  shareType!: string;
  firstShare!: string | number;
  count!: string | number;
  fromHolder!: string;
  toHolder!: string;
}

export class ShareRedeemDto extends EventDto {
  shareType!: string;
  firstShare!: string | number;
  count!: string | number;
  fromHolder!: string;
  cashAccount!: string;
}
