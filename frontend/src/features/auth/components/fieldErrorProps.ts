/** Links a field to its visible error message so assistive tech reads the error with the field. */
export function fieldErrorProps(errorId: string, message: string | undefined) {
  return {
    'aria-invalid': Boolean(message),
    'aria-describedby': message ? errorId : undefined,
  };
}
