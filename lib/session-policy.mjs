const hour = 60 * 60;

// Only an explicit opt-in may outlive the browser session.
export function loginMaxAge(rememberMe) {
  return rememberMe === true ? 30 * 24 * hour : null;
}

// Setup, registration and password changes keep their existing 12-hour cookies.
// A session cookie has no Max-Age, but still expires on the server.
export function sessionTiming(now, maxAge = 12 * hour) {
  return { expires: now + (maxAge ?? 12 * hour) * 1000, maxAge };
}

export function sessionCookie(name, path, { token = '', maxAge } = {}) {
  const age = token ? maxAge : 0;
  const lifetime = age == null ? '' : `; Max-Age=${age}`;
  const secure = process.env.FARM_SECURE_COOKIE === '1' ? '; Secure' : '';
  return `${name}=${token}; Path=${path}; HttpOnly; SameSite=Strict${lifetime}${secure}`;
}
