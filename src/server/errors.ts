export class AppError extends Error {
  constructor(public status: number, message: string, public details?: unknown) { super(message); }
}
export const notFound = (what: string) => new AppError(404, `${what} was not found.`);

/** Turns database constraint failures into something a care manager can act on. */
export function publicError(e: unknown): { status: number; message: string; details?: unknown } {
  if (e instanceof AppError) return { status: e.status, message: e.message, details: e.details };
  const err = e as { code?: string; constraint?: string; message?: string };
  if (err?.code === "23505") {
    const text: Record<string, string> = {
      staff_home_id_employee_no_key: "That employee number is already in use at this home.",
      users_email: "An account with that email already exists.",
      shifts_no_exact_duplicate: "That person is already on this shift.",
      training_records_staff_id_course_id_completed_on_key: "That course is already recorded for this date.",
      one_standard_per_kind: "Each shift type can have only one standard template.",
      overrides_home_id_week_start_fingerprint_key: "That warning has already been signed off.",
      pay_periods_home_id_from_date_key: "That pay period is already closed.",
    };
    return { status: 409, message: text[err.constraint ?? ""] ?? "That record already exists." };
  }
  if (err?.code === "23503") return { status: 409, message: "This record is used elsewhere, so it can't be removed. Set a leaving date or archive it instead." };
  if (err?.code === "23514") return { status: 400, message: "One of the values is outside the allowed range." };
  if (err?.code === "P0001") return { status: 409, message: "Signed evidence can't be changed." };
  console.error(e);
  return { status: 500, message: "Something went wrong on our side. Nothing was saved. Please try again." };
}
