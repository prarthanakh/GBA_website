// FILE: services/realtimeService.js
// ROLE: Publishes completed application changes to authorized Server-Sent Event clients.

const clients = new Set();
let eventSequence = 0;

function subscribe(response, user) {
  const client = { response, user, connected: true };
  clients.add(client);
  response.write(`event: ready\ndata: ${JSON.stringify({ connected: true })}\n\n`);
  const heartbeat = setInterval(() => {
    if (client.connected) response.write(`: heartbeat ${Date.now()}\n\n`);
  }, 25000);
  heartbeat.unref?.();
  return () => {
    client.connected = false;
    clearInterval(heartbeat);
    clients.delete(client);
  };
}

function publish(type, payload = {}, audience = {}) {
  const event = { id: ++eventSequence, type, payload, at: new Date().toISOString() };
  const userIds = new Set((audience.userIds || []).map(String));
  const roles = new Set(audience.roles || []);
  for (const client of clients) {
    const user = client.user;
    const allowed = user
      ? userIds.has(String(user._id)) || roles.has(user.role) || audience.public === true
      : audience.public === true;
    if (!allowed || !client.connected) continue;
    try { client.response.write(`id: ${event.id}\nevent: update\ndata: ${JSON.stringify(event)}\n\n`); }
    catch { client.connected = false; clients.delete(client); }
  }
  return event.id;
}

function connectedClientCount() { return clients.size; }

module.exports = { subscribe, publish, connectedClientCount };
