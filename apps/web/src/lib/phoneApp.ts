/**
 * True inside the Viking phone app (the Android or iPhone shell), which adds its own name to
 * the browser's user agent. The app shows sign-in screens without the public website around
 * them: the stores want an app to be the product, not its brochure.
 */
export const inPhoneApp = (): boolean => /Viking(Driver)?App\//.test(navigator.userAgent);
