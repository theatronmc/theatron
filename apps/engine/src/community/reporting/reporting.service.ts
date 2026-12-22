import { ForbiddenException, Injectable, type OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ReportRepository } from "./report.repository.ts";
import { SettingsRepository } from "./settings.repository.ts";
import { serializeReport } from "./report.ts";

@Injectable()
export class ReportingService implements OnModuleInit {
  constructor(
    private readonly config: ConfigService,
    private readonly settings: SettingsRepository,
    private readonly reports: ReportRepository,
  ) {}

  private get locked() {
    return this.config.get<boolean>("community.reportingOff") !== false;
  }

  async onModuleInit() {
    if (this.locked) await this.settings.setEnabled(false);
  }

  async status() {
    const enabled = !this.locked && (await this.settings.enabled());
    return { enabled, locked: this.locked, delivery: enabled ? "pending-review" : "off" };
  }

  async change(enabled: boolean) {
    if (enabled && this.locked) throw new ForbiddenException();
    await this.settings.setEnabled(enabled);
    return this.status();
  }

  async preview() {
    if (!(await this.status()).enabled) throw new ForbiddenException();
    return serializeReport(await this.reports.counts(new Date()));
  }
}
