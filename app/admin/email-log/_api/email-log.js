export function emailLogApi(request) {
  return {
    list: (params, signal) => request('email-log?' + params, undefined, signal),
    resend: (id) => request('email-log/resend', { id }),
  };
}
