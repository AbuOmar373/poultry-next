import { createHash } from 'node:crypto';
import { today } from './engine.mjs';

// Share one PostgreSQL LISTEN connection across tabs, independent of the query pool.
const subscribers = new Map();
// This topic cannot be a farm code. It only carries a queue invalidation,
// never a tenant identifier or request data.
const renewalTopic = '@admin:renewals';
const emailTopic = '@admin:email-log';
const plansTopic = '@admin:plans';
const keyFor = (username) => createHash('sha256').update(username).digest('hex');
let listener;

export function queueLanguageChange(db, tenant, username, afterCommit) {
  return queueChange(db, tenant + ':' + keyFor(username), afterCommit);
}

export async function queueTranslationChanges(db, tenant, scopes, afterCommit) {
  for (const scope of scopes) await queueChange(db, tenant + ':translations:' + scope, afterCommit);
}
export function queueAccessCheck(db, tenant, afterCommit) {
  return queueChange(db, tenant + ':access', afterCommit);
}
export function queueSubscriptionChange(db, tenant, afterCommit) {
  return queueChange(db, tenant + ':subscription', afterCommit);
}
export function queueShippingChange(db, tenant, afterCommit) {
  return queueChange(db, tenant + ':shipping', afterCommit);
}
export function queueRenewalChange(db, afterCommit) {
  return queueChange(db, renewalTopic, afterCommit);
}
export function queueEmailChange(db, afterCommit) {
  return queueChange(db, emailTopic, afterCommit);
}
export function queuePlanChange(db, afterCommit) {
  return queueChange(db, plansTopic, afterCommit);
}

async function queueChange(db, key, afterCommit) {
  if (db.pg) {
    // PostgreSQL delivers NOTIFY only after commit, including to other server processes.
    await db.manager.query("SELECT pg_notify('poultry_language', current_schema()::text || ':' || $1)", [key]);
  } else {
    afterCommit.add(key);
  }
}

export function publishChange(payload) {
  // The public catalog is shared. Only refresh authorized views, with no
  // price, account or tenant details in the event itself.
  if (payload === plansTopic) {
    for (const [topic, streams] of subscribers) {
      for (const stream of streams) {
        if (topic === renewalTopic) stream.plansChanged();
        else if (stream.canManageUsers) stream.subscriptionChanged();
      }
    }
    return;
  }
  // The authenticated admin stream also invalidates mail history. Never
  // broadcast addresses, failure messages or recovery data.
  if (payload === emailTopic) {
    for (const stream of subscribers.get(renewalTopic) ?? []) stream.emailChanged();
    return;
  }
  if (payload === renewalTopic) {
    for (const stream of subscribers.get(renewalTopic) ?? []) stream.changed();
    return;
  }
  // A preference, display name or translation belongs only to one tenant.
  // Subscribers receive an invalidation, never the tenant or the record.
  const [tenant, key, scope] = payload.split(':');
  const streams = subscribers.get(tenant);
  if (!streams) return;
  if (key === 'shipping') {
    for (const stream of streams) stream.shippingChanged?.();
    return;
  }
  if (key === 'subscription') {
    for (const stream of streams) if (stream.canManageUsers) stream.subscriptionChanged();
    return;
  }
  if (key === 'access') {
    // send() checks the session before writing, closing revoked connections.
    for (const stream of streams) stream.changed();
    return;
  }
  if (key === 'translations') {
    if (['live', 'global'].includes(scope))
      for (const stream of streams) stream.translationsChanged(scope);
    return;
  }
  if (!/^[0-9a-f]{64}$/.test(key)) return;
  for (const stream of streams) {
    if (stream.key === key) stream.changed();
    else if (stream.canManageUsers) stream.usersChanged();
  }
}

async function listen(current) {
  const { Client } = await import('pg');
  const client = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 });
  const disconnected = () => {
    // EventSource reconnects automatically and rechecks the localized view.
    if (listener === current) {
      for (const streams of subscribers.values()) for (const stream of streams) stream.close();
    }
  };
  client.on('error', disconnected);
  client.on('end', disconnected);
  try {
    await client.connect();
    const { rows } = await client.query('SELECT current_schema() AS name');
    const prefix = rows[0].name + ':';
    client.on('notification', ({ payload }) => {
      if (listener === current && payload?.startsWith(prefix)) publishChange(payload.slice(prefix.length));
    });
    await client.query('LISTEN poultry_language');
    return client;
  } catch (error) {
    await client.end().catch(() => {});
    throw error;
  }
}

export function languageEvents({ tenant, username, role }, signal, isActive, canManageUsers = false) {
  return eventStream(tenant, signal, isActive, keyFor(username), canManageUsers, role === 'owner' || role === 'accountant');
}

export function renewalEvents(signal, isActive) {
  return eventStream(renewalTopic, signal, isActive);
}

function eventStream(topic, signal, isActive, key, canManageUsers = false, canShip = false) {
  let cleanup;
  const body = new ReadableStream({
    start(controller) {
      if (signal.aborted) return controller.close();
      const streams = subscribers.get(topic) ?? new Set();
      subscribers.set(topic, streams);
      let closed = false;
      function close() {
        if (closed) return;
        cleanup();
        controller.close();
      }
      async function send(frame) {
        if (closed) return;
        try {
          if (!(await isActive())) return close();
          if (closed) return;
          // Close stalled streams rather than buffering indefinitely.
          if (controller.desiredSize <= 0) return close();
          controller.enqueue(new TextEncoder().encode(frame));
        } catch {
          close();
        }
      }
      let day = canManageUsers && today();
      const stream = {
        key,
        canManageUsers,
        close,
        changed: () => send('data: changed\n\n'),
        emailChanged: () => send('event: email-log\ndata: changed\n\n'),
        plansChanged: () => send('event: plans\ndata: changed\n\n'),
        usersChanged: () => send('event: user-languages\ndata: changed\n\n'),
        subscriptionChanged: () => send('event: subscription\ndata: changed\n\n'),
        shippingChanged: canShip ? () => send('event: shipping\ndata: changed\n\n') : undefined,
        translationsChanged: (scope) => send(`event: translations\ndata: ${scope}\n\n`),
      };
      streams.add(stream);
      // An owner who leaves the dashboard open also sees the seven-day
      // reminder when the date changes in Riyadh without a database write.
      const heartbeat = setInterval(() => {
        const current = canManageUsers && today();
        if (day === current) return send(': keepalive\n\n');
        day = current;
        stream.subscriptionChanged();
      }, 20000);
      heartbeat.unref();
      cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        signal.removeEventListener('abort', close);
        streams.delete(stream);
        if (!streams.size) subscribers.delete(topic);
        if (!subscribers.size && listener) {
          listener.ready.then((client) => client.end()).catch(() => {});
          listener = undefined;
        }
      };
      signal.addEventListener('abort', close, { once: true });
      // Subscribe before the initial invalidation to cover updates during connection setup.
      if (process.env.DATABASE_URL) {
        listener ??= {};
        listener.ready ??= listen(listener);
        listener.ready.then(stream.changed, close);
      } else stream.changed();
    },
    cancel() {
      cleanup?.();
    },
  });
  return new Response(body, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
