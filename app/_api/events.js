// The backend posts each movement and its accounting entries atomically.
// Set the type last so no editable field can replace the selected operation.
export function eventWriter(type) {
  return (save, values) => save('event', { event: { ...values, type } });
}
