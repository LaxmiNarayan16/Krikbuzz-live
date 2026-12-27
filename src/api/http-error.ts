/**
 * Error carrying an HTTP status code. Thrown from route handlers and
 * rendered by the central error handler in app.ts.
 */
export class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
  }
}
