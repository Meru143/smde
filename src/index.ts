import { createApp } from "./app.js";
import { config } from "./config.js";
import { db } from "./db/index.js";
import { runMigrations } from "./db/migrations.js";
import { logger } from "./logger.js";
import { setQueueHealthy } from "./queue/state.js";
import { startWorker, stopWorker } from "./queue/worker.js";
import { createLLMProvider } from "./services/llm/factory.js";

const main = (): void => {
  try {
    runMigrations();

    const llm = createLLMProvider(config);
    const timer = startWorker(llm, config.workerPollIntervalMs);
    setQueueHealthy(true);

    const app = createApp(llm);
    const server = app.listen(config.port, () => {
      logger.info({ event: "server_started", port: config.port }, "Server started");
    });

    let shuttingDown = false;

    const shutdown = (): void => {
      if (shuttingDown) {
        return;
      }

      shuttingDown = true;
      stopWorker(timer);
      setQueueHealthy(false);

      server.close(() => {
        db.close();
        process.exit(0);
      });
    };

    process.on("SIGTERM", shutdown);
    process.on("SIGINT", shutdown);
  } catch (error) {
    logger.fatal({ err: error }, "Failed to start SMDE service");
    process.exit(1);
  }
};

main();
