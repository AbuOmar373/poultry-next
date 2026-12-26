export class CreateUserDto {
  username!: string;
  name!: string;
  password!: string;
  role!: 'owner' | 'accountant' | 'warehouse' | 'worker';
  language?: string;
}

export class UserLanguageDto {
  username!: string;
  language!: string;
}

export class UserStatusDto {
  username!: string;
  active!: boolean;
}
