export function saveMaster(save, kind, value) {
  return save('master', { kind, value });
}
