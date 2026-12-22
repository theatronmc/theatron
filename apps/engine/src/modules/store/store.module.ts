import { Module } from "@nestjs/common";
import { StoreController } from "./controllers/store.controller.ts";

@Module({ controllers: [StoreController] })
export class StoreModule {}
