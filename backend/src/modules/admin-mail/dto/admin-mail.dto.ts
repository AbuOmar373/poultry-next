export class EmailLogQueryDto extends URLSearchParams {
  override get(name: 'type' | 'status' | 'recipient' | 'page') {
    return super.get(name);
  }
}

export class ResendEmailDto {
  id!: number;
}

export class SmtpSettingsDto {
  version!: number;
  enabled!: boolean;
  host!: string;
  port!: number;
  secure!: boolean;
  from!: string;
  user?: string;
  password?: string;
}

export class TestSmtpDto extends SmtpSettingsDto {
  recipient!: string;
}
