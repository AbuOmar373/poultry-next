export function createPermissions(ui) {
  const { model } = ui;

  const finance = () => model.user && ['owner', 'accountant'].includes(model.user.role);
  const owner = () => model.user?.role === 'owner';
  const wh = () => finance() || model.user?.role === 'warehouse';
  const eventTypes = () =>
    finance()
      ? Object.keys(model.TYPE)
      : wh()
        ? ['daily', 'mortality', 'consume', 'egg_waste', 'purchase', 'transfer', 'waste', 'adjust']
        : ['daily', 'mortality', 'consume', 'egg_waste'];

  return { eventTypes, owner, finance, wh };
}
