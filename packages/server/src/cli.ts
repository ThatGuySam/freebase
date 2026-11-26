import { createBaasServer } from './app.js';

async function main(): Promise<void> {
  const server = await createBaasServer({
    onWarning: (msg) => {
      process.stderr.write(`[schema-warning] ${msg}\n`);
    },
  });

  const port = await server.start();
  process.stdout.write(
    `${JSON.stringify({
      event: 'server_started',
      port,
      tables: server.getSchemaRegistry().tables.size,
      timestamp: new Date().toISOString(),
    })}\n`,
  );

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    process.stdout.write(
      `${JSON.stringify({
        event: 'server_stopping',
        signal,
        timestamp: new Date().toISOString(),
      })}\n`,
    );
    try {
      await server.stop();
      process.exit(0);
    } catch (err) {
      process.stderr.write(`Shutdown error: ${String(err)}\n`);
      process.exit(1);
    }
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  process.stderr.write(`Fatal startup error: ${String(err)}\n`);
  process.exit(1);
});
