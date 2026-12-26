export class SetupDto {
  tenant?: string;
  name!: string;
  username!: string;
  password!: string;
  email?: string;
}

export class RegisterDto extends SetupDto {
  declare tenant: string;
  declare email: string;
  farmName!: string;
}

export class LoginDto {
  username?: string;
  email?: string;
  tenant?: string;
  password!: string;
  rememberMe?: boolean;
  accountType?: 'farm' | 'admin';
}

export class ForgotPasswordDto {
  email!: string;
}

export class ResetPasswordDto extends ForgotPasswordDto {
  code!: string;
  password!: string;
}

export class ChangePasswordDto {
  current!: string;
  password!: string;
}

export class ChangeEmailDto {
  current!: string;
  email!: string;
}

export class ChangeLanguageDto {
  language!: string;
}
