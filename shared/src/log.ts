const TAG = '[HMClash]';

export function logInfo(message: string): void {
  console.info(`${TAG} ${message}`);
}

export function logWarn(message: string): void {
  console.warn(`${TAG} ${message}`);
}

export function logError(message: string): void {
  console.error(`${TAG} ${message}`);
}

export function describeError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  if (error !== null && typeof error === 'object' && 'message' in error) {
    return String((error as { message: unknown }).message);
  }
  return String(error);
}
