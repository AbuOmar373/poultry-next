export class StateQueryDto {
  constructor(readonly month: string | null) {}

  static from(url: URL) {
    return new StateQueryDto(url.searchParams.get('month'));
  }
}
