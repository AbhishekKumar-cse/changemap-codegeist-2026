import Fastify from 'fastify';
import { parseInventoryCsv, validateInventoryEvent } from '@changemap/domain';

function partFromQuery(query) {
  const part = query?.part;
  return typeof part === 'string' && part.length <= 100 && part.trim() !== '' ? part.trim() : null;
}

export function createApp({ verifyFit, inventory, publisher, checkReadiness = null, logger = false }) {
  const app = Fastify({ logger, bodyLimit: 1024 * 1024 });

  async function authenticate(request, reply) {
    const bearer = /^Bearer (.+)$/i.exec(request.headers.authorization ?? '');
    if (!bearer) return reply.code(401).send({ error: 'Forge invocation token required' });
    try {
      const identity = await verifyFit(bearer[1]);
      request.installationId = identity.installationId;
    } catch {
      return reply.code(401).send({ error: 'Invalid Forge invocation token' });
    }
  }

  app.get('/health', async () => ({ status: 'ok' }));

  app.get('/ready', async (_request, reply) => {
    if (!checkReadiness) return { status: 'ready' };
    try {
      const details = await checkReadiness();
      return { status: 'ready', ...details };
    } catch (error) {
      return reply.code(503).send({ status: 'not-ready', error: error?.message || 'Dependency check failed' });
    }
  });

  app.get('/v1/inventory', { preHandler: authenticate }, async (request, reply) => {
    const part = partFromQuery(request.query);
    if (!part) return reply.code(400).send({ error: 'A part identifier is required' });
    const lots = await inventory.list(request.installationId, part);
    return { part, lots };
  });

  app.get('/v1/inventory/events', { preHandler: authenticate }, async (request) => {
    const part = partFromQuery(request.query);
    const limit = request.query?.limit ? Number(request.query.limit) : 15;
    const events = inventory.listEvents
      ? await inventory.listEvents(request.installationId, part, limit)
      : [];
    return { part, events };
  });

  app.post('/v1/inventory/import', { preHandler: authenticate }, async (request, reply) => {
    if (typeof request.body?.csv !== 'string') {
      return reply.code(400).send({ error: 'CSV text is required' });
    }
    let parsed;
    try {
      parsed = parseInventoryCsv(request.body.csv);
    } catch (error) {
      return reply.code(422).send({ errors: [error.message] });
    }
    if (parsed.errors.length > 0) return reply.code(422).send({ errors: parsed.errors });
    const result = await inventory.importSnapshot(request.installationId, parsed.records);
    return reply.code(201).send(result);
  });

  app.post('/v1/inventory/events', { preHandler: authenticate }, async (request, reply) => {
    let event;
    try {
      event = validateInventoryEvent(request.body);
    } catch (error) {
      return reply.code(422).send({ error: error.message });
    }
    await publisher.publish(request.installationId, event);
    return reply.code(202).send({ eventId: event.eventId, status: 'queued' });
  });

  return app;
}
