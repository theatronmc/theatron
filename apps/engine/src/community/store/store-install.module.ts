import { Module } from "@nestjs/common";
import { AuthoringModule } from "../../AUTHORING_MODULE/authoring.module.ts";
import { StoreInstallController } from "./store-install.controller.ts";
import { StoreInstallService } from "./store-install.service.ts";

/**
 * Installing what a workspace bought from its store. Apart from the local services because it
 * installs through authoring, which itself reads the official copies those services pin.
 */
@Module({
  imports: [AuthoringModule],
  controllers: [StoreInstallController],
  providers: [StoreInstallService],
})
export class StoreInstallModule {}
