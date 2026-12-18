// The error codes of the built-in solver and the delivery code. A SolveAttempt
// carries one as errorCode, and a delivery failure throws SolveStepError.

export const SOLVE_ERRORS = {
  // No visible widget frame with a layout box to click.
  widgetNotFound: "widget_not_found",
  // A layer that is not a known consent banner covers the checkbox (2.6).
  widgetCovered: "widget_covered",
  // The reCAPTCHA image grid opened after the checkbox click (2.6).
  imageGrid: "image_grid",
  // The success check of the kind did not pass in its time.
  checkFailed: "check_failed",
  // The provider answer lacks the field this kind needs.
  answerMissing: "answer_missing",
  // The page has no response field and no callback to take the answer.
  noAnswerField: "no_answer_field",
  // The kind has no delivery path in version 1.
  kindNotDeliverable: "kind_not_deliverable",
  // setCookies refused the answer cookie.
  cookieRefused: "cookie_refused",
  // Neither a screenshot nor the image bytes gave the captcha image.
  imageUnreadable: "image_unreadable",
} as const;

export type SolveErrorCode = (typeof SOLVE_ERRORS)[keyof typeof SOLVE_ERRORS];

export class SolveStepError extends Error {
  readonly code: SolveErrorCode;

  constructor(code: SolveErrorCode, message: string) {
    super(message);
    this.name = "SolveStepError";
    this.code = code;
  }
}
