import { validateInventoryEvent } from '@changemap/domain';

export function createKafkaPipeline({ kafka, topic, groupId, onEvent }) {
  const producer = kafka.producer();
  const consumer = kafka.consumer({ groupId });
  let started = false;

  async function start() {
    if (started) return;
    const admin = kafka.admin();
    await admin.connect();
    try {
      const existingTopics = await admin.listTopics();
      if (!existingTopics.includes(topic)) {
        await admin.createTopics({
          topics: [{ topic, numPartitions: 3, replicationFactor: 1 }],
        });
      }
    } finally {
      await admin.disconnect();
    }

    await producer.connect();
    await consumer.connect();
    await consumer.subscribe({ topic, fromBeginning: true });
    await consumer.run({
      eachMessage: async ({ message }) => {
        if (!message.value) return;
        let envelope;
        try {
          envelope = JSON.parse(message.value.toString('utf8'));
        } catch {
          return;
        }
        if (typeof envelope?.installationId !== 'string' || !envelope.installationId) return;
        let event;
        try {
          event = validateInventoryEvent(envelope.event);
        } catch {
          return;
        }
        await onEvent(envelope.installationId, event);
      },
    });
    started = true;
  }

  async function publish(installationId, event) {
    const key = `${installationId}:${event.part}:${event.lot}`;
    await producer.send({
      topic,
      messages: [
        {
          key,
          value: JSON.stringify({ installationId, event }),
        },
      ],
    });
  }

  async function stop() {
    if (!started) return;
    await consumer.disconnect();
    await producer.disconnect();
    started = false;
  }

  return { start, publish, stop };
}
