import fs from "node:fs/promises";
import path from "node:path";

export class MonitorStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.monitors = [];
  }

  async load() {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    try {
      this.monitors = JSON.parse(await fs.readFile(this.filePath, "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      this.monitors = [];
      await this.save();
    }
  }

  all() {
    return this.monitors.map(copyMonitor);
  }

  get(id) {
    const monitor = this.monitors.find((item) => item.id === id);
    return monitor ? copyMonitor(monitor) : null;
  }

  nextId() {
    return this.monitors.reduce((max, monitor) => Math.max(max, monitor.id), 0) + 1;
  }

  async add(monitor) {
    this.monitors.push(monitor);
    await this.save();
  }

  async update(id, patch) {
    const index = this.monitors.findIndex((monitor) => monitor.id === id);
    if (index === -1) throw new Error(`Monitor #${id} not found`);
    this.monitors[index] = { ...this.monitors[index], ...patch, updatedAt: new Date().toISOString() };
    await this.save();
    return this.get(id);
  }

  async delete(id) {
    this.monitors = this.monitors.filter((monitor) => monitor.id !== id);
    await this.save();
  }

  async save() {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    const tempFile = `${this.filePath}.${process.pid}.tmp`;
    await fs.writeFile(tempFile, `${JSON.stringify(this.monitors, null, 2)}\n`);
    await fs.rename(tempFile, this.filePath);
  }
}

function copyMonitor(monitor) {
  return {
    ...monitor,
    rows: [...monitor.rows],
    previousCounts: { ...monitor.previousCounts }
  };
}
