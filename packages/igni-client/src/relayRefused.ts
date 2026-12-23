/** The page's command was refused: the sentence to show and, where igni gave one, its code. */
export class RelayRefused extends Error {
  constructor(
    message: string,
    /** igni's error code (`refused`, `not_found`, `unavailable`, …). Pass it to the page:
     *  its terminal reads from it whether to reattach, open a new shell or stop asking. */
    readonly code: string | null = null,
  ) {
    super(message);
  }
}
