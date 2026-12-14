export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message?: string,
  ) {
    super(message ?? code);
  }
}

export const unauthorized = () => new HttpError(401, "unauthorized");
export const forbidden = () => new HttpError(403, "forbidden");
export const notFound = (what = "resource") => new HttpError(404, "not_found", `${what} not found`);
export const conflict = (code: string, message?: string) => new HttpError(409, code, message);
