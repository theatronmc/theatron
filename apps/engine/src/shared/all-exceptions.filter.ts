import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from "@nestjs/common";
import type { Response } from "express";

/** A request the HTTP layer itself rejected (body-parser: 413 too large, 400 malformed JSON), which is not a server fault. */
function clientError(exception: unknown) {
  const { status, expose, message } = (exception ?? {}) as { status?: unknown; expose?: unknown; message?: unknown };
  return typeof status === "number" && status >= 400 && status < 500 && expose === true && typeof message === "string" ? { status, message } : undefined;
}

/** Global filter: normalizes every thrown error into a JSON envelope and logs 5xx. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const rejected = exception instanceof HttpException ? undefined : clientError(exception);
    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : (rejected?.status ?? HttpStatus.INTERNAL_SERVER_ERROR);
    const body =
      exception instanceof HttpException
        ? exception.getResponse()
        : (rejected?.message ?? "Internal server error");

    if (status >= 500) {
      this.logger.error(
        exception instanceof Error
          ? (exception.stack ?? exception.message)
          : String(exception),
      );
    }
    res.status(status).json({
      statusCode: status,
      error: body,
      timestamp: new Date().toISOString(),
    });
  }
}
