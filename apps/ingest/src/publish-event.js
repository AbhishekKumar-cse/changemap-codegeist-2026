import { randomUUID } from 'node:crypto';
import { Kafka, logLevel } from 'kafkajs';
import { validateInventoryEvent } from '@changemap/domain';
import { buildKafkaClientOptions } from './config.js';

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`Missing value for --${key}`);
    }
    args[key] = value;
    i += 1;
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const installationId = args.installation?.trim();
if (!installationId) {
  throw new Error('Usage: node --env-file=.env apps/ingest/src/publish-event.js --installation <id> --part <part> --lot <lot> --revision <rev> --site <site> --quantity <qty> --disposition <disp> --version <ver>');
}

const event = validateInventoryEvent({
  eventId: args['event-id'] ?? `evt-${randomUUID()}`,
  part: args.part,
  lot: args.lot,
  revision: args.revision,
  site: args.site,
  quantity: Number(args.quantity),
  disposition: args.disposition,
  version: Number(args.version),
});

const brokers = (process.env.KAFKA_BROKERS ?? 'localhost:9092')
  .split(',')
  .map((b) => b.trim())
  .filter(Boolean);
const topic = process.env.KAFKA_TOPIC?.trim() || 'changemap.inventory.events';

const kafka = new Kafka({
  ...buildKafkaClientOptions(process.env, { clientId: 'changemap-event-cli', brokers }),
  logLevel: logLevel.WARN,
});
const producer = kafka.producer();

await producer.connect();
try {
  await producer.send({
    topic,
    messages: [
      {
        key: `${installationId}:${event.part}:${event.lot}`,
        value: JSON.stringify({ installationId, event }),
      },
    ],
  });
  console.log(JSON.stringify({ status: 'published', topic, installationId, event }));
} finally {
  await producer.disconnect();
}
