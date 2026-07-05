import { Markup, Telegraf } from "telegraf";
import { prepareSeatPage, readCategories, readRows } from "./scraper.js";
import { logger } from "./logger.js";

export class TelegramController {
  constructor(config, monitors, browser) {
    this.config = config;
    this.monitors = monitors;
    this.browser = browser;
    this.bot = new Telegraf(config.botToken);
    this.flows = new Map();
    this.register();
  }

  async launch() {
    while (true) {
      try {
        await this.bot.launch();
        logger.info("Telegram bot started");
        return;
      } catch (error) {
        logger.error({ error }, "Telegram startup failed. Retrying in 15 seconds");
        await wait(15000);
      }
    }
  }

  stop() {
    this.bot.stop();
  }

  async notifyAll(message) {
    await Promise.all(
      this.config.allowedUserIds.map((id) =>
        this.bot.telegram.sendMessage(id, message).catch((error) => logger.error({ userId: id, error }, "Telegram send failed"))
      )
    );
  }

  register() {
    this.bot.use(async (ctx, next) => {
      if (!ctx.from?.id || !this.config.allowedUserIds.includes(ctx.from.id)) {
        await ctx.reply("Unauthorized.");
        return;
      }
      await next();
    });

    this.bot.start((ctx) => ctx.reply(helpText()));
    this.bot.help((ctx) => ctx.reply(helpText()));
    this.bot.command("new", (ctx) => this.newMonitor(ctx));
    this.bot.command("list", (ctx) => this.list(ctx));
    this.bot.command("status", (ctx) => this.list(ctx));
    this.bot.command("edit", (ctx) => this.chooseMonitor(ctx, "edit"));
    this.bot.command("delete", (ctx) => this.chooseMonitor(ctx, "delete"));
    this.bot.command("stop", (ctx) => this.chooseMonitor(ctx, "stop"));
    this.bot.command("resume", (ctx) => this.chooseMonitor(ctx, "resume"));

    this.bot.action(/^cat:(\d+)$/, (ctx) => this.selectCategory(ctx, Number(ctx.match[1])));
    this.bot.action(/^row:(\d+)$/, (ctx) => this.toggleRow(ctx, Number(ctx.match[1])));
    this.bot.action("rows_done", (ctx) => this.rowsDone(ctx));
    this.bot.action(/^edit:(\d+)$/, (ctx) => this.editMonitor(ctx, Number(ctx.match[1])));
    this.bot.action(/^stop:(\d+)$/, (ctx) => this.action(ctx, "stop", Number(ctx.match[1])));
    this.bot.action(/^resume:(\d+)$/, (ctx) => this.action(ctx, "resume", Number(ctx.match[1])));
    this.bot.action(/^delete:(\d+)$/, (ctx) => this.action(ctx, "delete", Number(ctx.match[1])));
    this.bot.action(/^noop:/, (ctx) => ctx.answerCbQuery());

    this.bot.on("text", (ctx) => this.handleText(ctx));
  }

  async newMonitor(ctx) {
    if (this.monitors.all().length >= this.config.maxMonitors) {
      await ctx.reply(`Maximum ${this.config.maxMonitors} monitors are already configured.`);
      return;
    }
    this.flows.set(ctx.from.id, { mode: "new", step: "url", selectedRows: new Set() });
    await ctx.reply("Send the BookMyShow seat layout URL.");
  }

  async editMonitor(ctx, id) {
    await ctx.answerCbQuery();
    const monitor = this.monitors.get(id);
    if (!monitor) return ctx.reply(`Monitor #${id} not found.`);

    const page = await this.browser.newPage();
    await ctx.reply("Opening page and reading categories...");
    await prepareSeatPage(page, monitor.url);
    const categories = await readCategories(page);
    this.flows.set(ctx.from.id, {
      mode: "edit",
      step: "category",
      monitorId: id,
      url: monitor.url,
      movie: monitor.movie,
      page,
      categories,
      selectedRows: new Set(monitor.rows)
    });
    await ctx.reply("Choose category.", optionKeyboard("cat", categories));
  }

  async handleText(ctx) {
    const flow = this.flows.get(ctx.from.id);
    if (!flow) return;
    const text = ctx.message.text.trim();

    try {
      if (flow.step === "url") await this.receiveUrl(ctx, flow, text);
      else if (flow.step === "seatRange") {
        flow.seatRange = text;
        flow.step = "poll";
        await ctx.reply("Send polling interval in minutes.");
      } else if (flow.step === "poll") {
        await this.receivePoll(ctx, flow, text);
      }
    } catch (error) {
      logger.error({ error }, "Bot flow error");
      await ctx.reply(error instanceof Error ? error.message : String(error));
    }
  }

  async receiveUrl(ctx, flow, text) {
    const url = parseBookMyShowUrl(text);
    const page = await this.browser.newPage();
    flow.url = url;
    flow.page = page;
    await ctx.reply("Opening page and reading categories...");
    await prepareSeatPage(page, url);
    flow.movie = (await page.title()).trim() || "BookMyShow";
    flow.categories = await readCategories(page);
    flow.step = "category";
    await ctx.reply("Choose category.", optionKeyboard("cat", flow.categories));
  }

  async selectCategory(ctx, index) {
    await ctx.answerCbQuery();
    const flow = this.flows.get(ctx.from.id);
    if (!flow?.page || !flow.categories?.[index]) return ctx.reply("Selection expired. Start again.");
    flow.category = flow.categories[index].label;
    flow.rows = await readRows(flow.page, flow.category);
    flow.selectedRows = new Set([...flow.selectedRows].filter((row) => flow.rows.some((item) => item.label === row)));
    flow.step = "rows";
    await ctx.reply("Select rows, then tap Done.", rowsKeyboard(flow.rows, flow.selectedRows));
  }

  async toggleRow(ctx, index) {
    await ctx.answerCbQuery();
    const flow = this.flows.get(ctx.from.id);
    const row = flow?.rows?.[index];
    if (!row) return ctx.reply("Selection expired. Start again.");
    if (flow.selectedRows.has(row.label)) flow.selectedRows.delete(row.label);
    else flow.selectedRows.add(row.label);
    await ctx.editMessageReplyMarkup(rowsKeyboard(flow.rows, flow.selectedRows).reply_markup);
  }

  async rowsDone(ctx) {
    await ctx.answerCbQuery();
    const flow = this.flows.get(ctx.from.id);
    if (!flow || flow.selectedRows.size === 0) return ctx.reply("Select at least one row.");
    flow.step = "seatRange";
    await ctx.reply("Send seat range, for example 30-40.");
  }

  async receivePoll(ctx, flow, text) {
    const pollMinutes = Number(text);
    if (!Number.isInteger(pollMinutes) || pollMinutes <= 0) {
      await ctx.reply("Polling interval must be a positive whole number of minutes.");
      return;
    }

    const data = {
      url: flow.url,
      movie: flow.movie,
      category: flow.category,
      rows: [...flow.selectedRows],
      seatRange: flow.seatRange,
      pollMinutes
    };

    if (flow.mode === "edit") {
      const monitor = await this.monitors.edit(flow.monitorId, data);
      await flow.page?.close().catch(() => {});
      this.flows.delete(ctx.from.id);
      await ctx.reply(`Monitor #${monitor.id} updated.`);
      return;
    }

    const monitor = await this.monitors.create(data);
    await flow.page?.close().catch(() => {});
    this.flows.delete(ctx.from.id);
    await ctx.reply(`Monitor #${monitor.id} created and started.`);
  }

  async list(ctx) {
    const monitors = this.monitors.all();
    if (monitors.length === 0) return ctx.reply("No monitors configured.");
    const text = monitors
      .map((monitor) => `#${monitor.id} ${monitor.movie}\nStatus: ${monitor.status}\nCategory: ${monitor.category}\nRows: ${monitor.rows.join(", ")}\nRange: ${monitor.seatRange}\nPoll: ${monitor.pollMinutes} min`)
      .join("\n\n");
    await ctx.reply(text, actionKeyboard(monitors));
  }

  async chooseMonitor(ctx, action) {
    const monitors = this.monitors.all();
    if (monitors.length === 0) return ctx.reply("No monitors configured.");
    await ctx.reply("Choose a monitor.", Markup.inlineKeyboard(monitors.map((m) => [Markup.button.callback(`#${m.id} ${m.movie}`, `${action}:${m.id}`)])));
  }

  async action(ctx, action, id) {
    await ctx.answerCbQuery();
    if (action === "stop") await this.monitors.stop(id);
    if (action === "resume") await this.monitors.start(id);
    if (action === "delete") await this.monitors.delete(id);
    await ctx.reply(`Monitor #${id} ${action === "delete" ? "deleted" : action === "stop" ? "stopped" : "resumed"}.`);
  }
}

function optionKeyboard(prefix, options) {
  return Markup.inlineKeyboard(options.map((option, index) => [Markup.button.callback(option.label, `${prefix}:${index}`)]));
}

function rowsKeyboard(rows, selectedRows) {
  const buttons = rows.map((row, index) => {
    const label = `${selectedRows.has(row.label) ? "[x] " : ""}${row.label}`;
    return [Markup.button.callback(label, `row:${index}`)];
  });
  buttons.push([Markup.button.callback("Done", "rows_done")]);
  return Markup.inlineKeyboard(buttons);
}

function actionKeyboard(monitors) {
  return Markup.inlineKeyboard(
    monitors.map((m) => [
      Markup.button.callback(`#${m.id}`, `noop:${m.id}`),
      Markup.button.callback("Stop", `stop:${m.id}`),
      Markup.button.callback("Resume", `resume:${m.id}`),
      Markup.button.callback("Delete", `delete:${m.id}`)
    ])
  );
}

function parseBookMyShowUrl(text) {
  const url = new URL(text);
  if (!/^https?:$/.test(url.protocol) || !url.hostname.includes("bookmyshow")) {
    throw new Error("Send a valid BookMyShow URL.");
  }
  return url.toString();
}

function helpText() {
  return [
    "BookMyShow Seat Monitor",
    "",
    "/new - create monitor",
    "/list - list monitors",
    "/edit - edit monitor",
    "/stop - stop monitor",
    "/resume - resume monitor",
    "/delete - delete monitor",
    "/status - show status",
    "/help - show help"
  ].join("\n");
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
