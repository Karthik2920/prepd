// One error type for every provider, so the app can show one clear message per code
// instead of a raw CLI crash. `detail` is for logs only, never shown to the user.
export class AiError extends Error {
  constructor(code, message, detail = "") {
    super(message);
    this.name = "AiError";
    this.code = code; // bad_input | not_installed | not_signed_in | timeout | bad_output | failed
    this.detail = detail;
  }
}
