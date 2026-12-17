import { Module } from "@nestjs/common";
import { StoreController } from "./controllers/store.controller.ts";

/** The store's shelf in Studio. `StoreSource` is bound by the distribution: `NO_STORE` in Community. */
@Module({ controllers: [StoreController] })
export class StoreModule {}
