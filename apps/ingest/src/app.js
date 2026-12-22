import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import { parseInventoryCsv, validateInventoryEvent } from '@changemap/domain';

const DEFAULT_DIST_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../forge/static/dist',
);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

function partFromQuery(query) {
  const part = query?.part;
  return typeof part === 'string' && part.length <= 100 && part.trim() !== '' ? part.trim() : null;
}

export function createApp({
  verifyFit,
  inventory,
  publisher,
  checkReadiness = null,
  staticDir = DEFAULT_DIST_DIR,
  logger = false,
}) {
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

  if (staticDir) {
    const rootDir = path.resolve(staticDir);

    async function serveStatic(request, reply) {
      const reqPath = (request.url || '/').split('?')[0];
      if (reqPath.startsWith('/v1/') || reqPath === '/health' || reqPath === '/ready') {
        return reply.code(404).send({ error: 'Not found' });
      }
      const rel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
      const candidate = path.resolve(rootDir, rel);
      if (candidate !== rootDir && !candidate.startsWith(`${rootDir}${path.sep}`)) {
        return reply.code(403).send({ error: 'Forbidden' });
      }
      let target = candidate;
      try {
        const stat = await fs.stat(target);
        if (stat.isDirectory()) target = path.join(rootDir, 'index.html');
      } catch {
        target = path.join(rootDir, 'index.html');
      }
      try {
        const body = await fs.readFile(target);
        const ext = path.extname(target).toLowerCase();
        if (target.includes(`${path.sep}assets${path.sep}`)) {
          reply.header('Cache-Control', 'public, max-age=31536000, immutable');
        }
        return reply.type(MIME_TYPES[ext] || 'application/octet-stream').send(body);
      } catch {
        return reply.code(404).send({ error: 'Frontend bundle not built' });
      }
    }

    app.get('/', serveStatic);
    app.get('/*', serveStatic);
  }

  return app;
}
