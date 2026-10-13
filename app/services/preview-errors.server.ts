import { AppError } from "./core.server";

export function previewFailure(error: unknown): {
  error: string;
  status: number;
} {
  return error instanceof AppError
    ? { error: error.message, status: error.status }
    : {
        error:
          "We could not accept this preview. Please try again or contact support.",
        status: 500,
      };
}
