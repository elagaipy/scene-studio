import { data } from "react-router";
import { AppError } from "./core.server";

export async function publicProxyBoundary<T>(run: () => Promise<T>) {
  try {
    return await run();
  } catch (error) {
    if (error instanceof Response) throw error;
    return data(
      {
        ...(error instanceof AppError ? { code: error.code } : {}),
        error:
          error instanceof AppError
            ? error.message
            : "Styling is temporarily unavailable. Please try again later or contact the store.",
      },
      {
        status: error instanceof AppError ? error.status : 503,
        headers: {
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer",
          "X-Content-Type-Options": "nosniff",
        },
      },
    );
  }
}
