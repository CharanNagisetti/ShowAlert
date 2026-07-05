import fs from "node:fs/promises";
import { chromium } from "playwright";
import { logger } from "./logger.js";

export class BrowserManager {
  constructor(config) {
    this.config = config;
    this.context = null;
    this.restartListeners = [];
    this.restarting = null;
  }

  onRestart(listener) {
    this.restartListeners.push(listener);
  }

  async start() {
    await fs.mkdir(this.config.browserProfileDir, { recursive: true });
    this.context = await chromium.launchPersistentContext(this.config.browserProfileDir, {
      headless: this.config.headless
    });
    this.context.setDefaultNavigationTimeout(this.config.navigationTimeoutMs);
    this.context.setDefaultTimeout(this.config.actionTimeoutMs);
    this.context.browser()?.on("disconnected", () => {
      logger.error("Browser crashed or disconnected");
      this.restart();
    });
    logger.info("Browser Started");
  }

  async newPage() {
    if (!this.context) await this.start();
    const page = await this.context.newPage();
    page.on("crash", () => {
      logger.error("Page crashed");
      this.restart();
    });
    return page;
  }

  async restart() {
    if (this.restarting) return this.restarting;
    this.restarting = (async () => {
      await this.context?.close().catch(() => {});
      this.context = null;
      await this.start();
      logger.info("Browser Restarted");
      await Promise.all(this.restartListeners.map((listener) => listener()));
    })().finally(() => {
      this.restarting = null;
    })();
    return this.restarting;
  }

  async stop() {
    await this.context?.close().catch(() => {});
    this.context = null;
  }
}
