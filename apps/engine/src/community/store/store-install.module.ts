import { Module } from "@nestjs/common";
import { AuthoringModule } from "engine/modules/authoring";
import { StoreInstallController } from "./store-install.controller.ts";
import { StoreInstallService } from "./store-install.service.ts";

@Module({
  imports: [AuthoringModule],
  controllers: [StoreInstallController],
  providers: [StoreInstallService],
})
export class StoreInstallModule {}
