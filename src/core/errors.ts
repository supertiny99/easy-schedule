export class UserError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UserError';
  }
}

export function formatError(error: unknown, debug = false): string {
  if (error instanceof UserError) {
    return error.message;
  }

  if (error instanceof Error) {
    return debug && error.stack ? error.stack : error.message;
  }

  return String(error);
}
