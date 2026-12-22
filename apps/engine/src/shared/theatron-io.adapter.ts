import { IoAdapter } from "@nestjs/platform-socket.io";
import type { ServerOptions } from "socket.io";

/**
 * engine.io closes upgrades it does not own after one second (code 1006). `destroyUpgrade` can
 * only be set when the io server is constructed, so this adapter sets it.
 */
export class TheatronIoAdapter extends IoAdapter {
  createIOServer(port: number, options?: ServerOptions): unknown {
    return super.createIOServer(port, {
      ...options,
      destroyUpgrade: false,
    });
  }
}
