export class SetupAdminDto {
  code!: string;
  username!: string;
  password!: string;
}

export class LoginAdminDto {
  username!: string;
  password!: string;
  rememberMe?: boolean;
}

export class ChangeAdminPasswordDto {
  current!: string;
  password!: string;
}

export class ChangeAdminLanguageDto {
  language!: 'ar' | 'en' | 'hi';
}
