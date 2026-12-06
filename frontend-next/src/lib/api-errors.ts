export class ApiError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export async function readApiError(response: Response, fallback: string): Promise<ApiError> {
  let message = fallback
  try {
    const data: unknown = await response.json()
    if (data && typeof data === "object" && "detail" in data) {
      const detail = (data as { detail: unknown }).detail
      if (typeof detail === "string" && detail) message = detail
      else if (Array.isArray(detail) && detail.length > 0) {
        const first = detail[0] as { msg?: unknown }
        if (typeof first?.msg === "string") message = first.msg
      }
    }
  } catch {
    // non-JSON error body
  }
  return new ApiError(response.status, message)
}
