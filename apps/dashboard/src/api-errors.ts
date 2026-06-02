export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

export function errorFromUnknown(error: unknown): ApiError {
  if (error instanceof ApiError) {
    return error;
  }
  if (error instanceof Error && error.message.startsWith("CK_INVALID_TRANSITION")) {
    return new ApiError(409, "CK_INVALID_TRANSITION");
  }
  if (error instanceof Error && error.message.startsWith("CK_")) {
    return new ApiError(400, error.message.split(":")[0] ?? "CK_API_ERROR");
  }
  return new ApiError(500, "CK_API_INTERNAL_ERROR");
}
