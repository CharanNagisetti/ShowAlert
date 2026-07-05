import { logger } from "./logger.js";
import { scrapeAvailability } from "./scraper.js";

export class MonitorRunner {
  constructor(config, store, browser, notifyAll) {
    this.config = config;
    this.store = store;
    this.browser = browser;
    this.notifyAll = notifyAll;
    this.running = new Map();
    this.browser.onRestart(() => this.restartRunningMonitors());
  }

  all() {
    return this.store.all();
  }

  get(id) {
    return this.store.get(id);
  }

  async create(data) {
    if (this.store.all().length >= this.config.maxMonitors) {
      throw new Error(`Maximum ${this.config.maxMonitors} monitors are already configured`);
    }

    const now = new Date().toISOString();
    const monitor = {
      id: this.store.nextId(),
      url: data.url,
      movie: data.movie,
      category: data.category,
      rows: data.rows,
      seatRange: data.seatRange,
      pollMinutes: data.pollMinutes,
      status: "RUNNING",
      previousCounts: Object.fromEntries(data.rows.map((row) => [row, 0])),
      createdAt: now,
      updatedAt: now
    };

    await this.store.add(monitor);
    await this.start(monitor.id);
    return monitor;
  }

  async startSavedRunning() {
    for (const monitor of this.store.all().filter((item) => item.status === "RUNNING")) {
      await this.start(monitor.id);
    }
  }

  async start(id) {
    const monitor = this.store.get(id);
    if (!monitor) throw new Error(`Monitor #${id} not found`);
    if (this.running.has(id)) return;

    const page = await this.browser.newPage();
    this.running.set(id, { page, timer: null, polling: false });
    await this.store.update(id, { status: "RUNNING" });
    this.schedule(id, 0);
    logger.info({ monitorId: id }, "Monitor Started");
  }

  async stop(id) {
    const runtime = this.running.get(id);
    if (runtime?.timer) clearTimeout(runtime.timer);
    await runtime?.page.close().catch(() => {});
    this.running.delete(id);
    await this.store.update(id, { status: "STOPPED" });
    logger.info({ monitorId: id }, "Monitor Stopped");
  }

  async delete(id) {
    const runtime = this.running.get(id);
    if (runtime?.timer) clearTimeout(runtime.timer);
    await runtime?.page.close().catch(() => {});
    this.running.delete(id);
    await this.store.delete(id);
    logger.info({ monitorId: id }, "Monitor Deleted");
  }

  async edit(id, patch) {
    const current = this.store.get(id);
    if (!current) throw new Error(`Monitor #${id} not found`);
    const previousCounts = Object.fromEntries(patch.rows.map((row) => [row, current.previousCounts[row] ?? 0]));
    const updated = await this.store.update(id, { ...patch, previousCounts });
    const runtime = this.running.get(id);
    if (runtime?.timer) {
      clearTimeout(runtime.timer);
      this.schedule(id, 0);
    }
    logger.info({ monitorId: id }, "Monitor Edited");
    return updated;
  }

  schedule(id, delayMs) {
    const monitor = this.store.get(id);
    const runtime = this.running.get(id);
    if (!monitor || !runtime || monitor.status !== "RUNNING") return;
    runtime.timer = setTimeout(() => this.poll(id), delayMs ?? monitor.pollMinutes * 60 * 1000);
  }

  async poll(id) {
    const monitor = this.store.get(id);
    const runtime = this.running.get(id);
    if (!monitor || !runtime || runtime.polling || monitor.status !== "RUNNING") return;

    runtime.polling = true;
    logger.info({ monitorId: id }, "Polling Started");

    try {
      const availability = await scrapeAvailability(runtime.page, monitor);
      await this.handleAvailability(monitor, availability);
      logger.info({ monitorId: id }, "Polling Finished");
    } catch (error) {
      logger.error({ monitorId: id, error }, "Polling error");
      await this.notifyAll(errorMessage(monitor, error));
    } finally {
      runtime.polling = false;
      this.schedule(id);
    }
  }

  async handleAvailability(monitor, availability) {
    const shouldNotify = monitor.rows.some((row) => {
      const current = availability.counts[row] ?? 0;
      const previous = monitor.previousCounts[row] ?? 0;
      return current > previous && current > 0;
    });

    await this.store.update(monitor.id, { previousCounts: availability.counts });

    if (shouldNotify) {
      await this.notifyAll(availabilityMessage(monitor, availability));
      logger.info({ monitorId: monitor.id }, "Notification Sent");
    }
  }

  async restartRunningMonitors() {
    for (const runtime of this.running.values()) {
      if (runtime.timer) clearTimeout(runtime.timer);
      await runtime.page.close().catch(() => {});
    }
    this.running.clear();
    await this.startSavedRunning();
  }
}

function availabilityMessage(monitor, availability) {
  const lines = [`🎬 ${monitor.movie}`, "", "Category", monitor.category, "", "Rows", ""];
  for (const row of monitor.rows) {
    const count = availability.counts[row] ?? 0;
    const total = availability.totalSeatsInRange[row] ?? 0;
    lines.push(row, total > 0 && count === total ? "ALL AVAILABLE" : `${count} seats available`, "");
  }
  lines.push(`Monitor #${monitor.id}`);
  return lines.join("\n").trim();
}

function errorMessage(monitor, error) {
  const message = error instanceof Error ? error.message : String(error);
  return `⚠️ Monitor #${monitor.id} error\n\n${monitor.movie}\n${monitor.category}\n\n${message}`;
}
