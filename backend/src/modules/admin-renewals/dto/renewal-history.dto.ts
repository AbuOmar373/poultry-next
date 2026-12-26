export class RenewalHistoryQueryDto extends URLSearchParams {
  override get(name: 'tenant' | 'status' | 'page' | 'from' | 'to' | 'format') {
    return super.get(name);
  }
}
