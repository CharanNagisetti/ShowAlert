import { BrowserManager } from "./browser.js";
import { TelegramController } from "./bot.js";
import { config } from "./config.js";
import { logger } from "./logger.js";
import { MonitorRunner } from "./monitor.js";
import { MonitorStore } from "./storage.js";

const store = new MonitorStore(config.storageFile);
await store.load();

const browser = new BrowserManager(config);
await browser.start();

let telegram;
const monitors = new MonitorRunner(config, store, browser, (message) => telegram.notifyAll(message));
telegram = new TelegramController(config, monitors, browser);

await telegram.launch();
await monitors.startSavedRunning();

logger.info("Application Started");

async function shutdown() {
  logger.info("Shutting down");
  telegram.stop();
  await browser.stop();
  process.exit(0);
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
