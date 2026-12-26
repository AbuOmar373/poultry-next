export function plansApi(request) {
  return {
    save: (body) => request('plans', body),
    setStatus: (body) => request('plans/status', body),
  };
}
