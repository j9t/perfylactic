// Errors that are the user’s to fix

// Marks a failure as caused by the input, an option, or the setup rather than by a bug
export function inputError(message) {
  const err = new Error(message);
  err.inputError = true;
  return err;
}