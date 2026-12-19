// @ts-check
/** An error that maps straight onto the API error shape. */
export class AppError extends Error {
  /**
   * @param {number} status HTTP status
   * @param {string} code machine-readable code, e.g. NOT_FOUND
   * @param {string} message plain-English message
   * @param {unknown} [details]
   */
  constructor(status, code, message, details = []) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const notFound = (what = 'Not found') => new AppError(404, 'NOT_FOUND', what);
export const conflict = (msg, details) => new AppError(409, 'CONFLICT', msg, details);
export const invalid = (msg, details) => new AppError(400, 'VALIDATION_FAILED', msg, details);
export const unauthenticated = (msg = 'Please sign in') => new AppError(401, 'UNAUTHENTICATED', msg);
export const forbidden = (msg = 'Not allowed') => new AppError(403, 'FORBIDDEN', msg);
export const outOfDate = (msg, details) => new AppError(409, 'PLAN_OUT_OF_DATE', msg, details);
