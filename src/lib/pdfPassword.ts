/** Opening locked PDFs: pure logic around a pdf.js loading task, so it can be tested without pdf.js. */

/** Answers a password request: the typed password, or null when the reader gave up. */
export type AskPdfPassword = (wrongBefore: boolean) => Promise<string | null>;

export interface PasswordTask<T> {
  promise: Promise<T>;
  onPassword: ((update: (password: string) => void, reason: number) => void) | null;
  destroy: () => Promise<void>;
}

/** pdf.js reason code for a password that was typed but did not unlock the file. */
const INCORRECT_PASSWORD = 2;

/**
 * Lets the reader type the password of a locked PDF, as often as they like, until it opens or
 * they cancel. Cancelling rejects with a PasswordCancelled error.
 */
export function openWithPassword<T>(task: PasswordTask<T>, ask?: AskPdfPassword): Promise<T> {
  if (!ask) return task.promise;
  return new Promise<T>((resolve, reject) => {
    let cancelled = false;
    task.onPassword = (update, reason) => {
      ask(reason === INCORRECT_PASSWORD).then(
        (password) => {
          if (password === null) {
            cancelled = true;
            const err = new Error("The reader cancelled the password.");
            err.name = "PasswordCancelled";
            reject(err);
            task.destroy().catch(() => undefined);
          } else {
            update(password);
          }
        },
        (err) => {
          cancelled = true;
          reject(err);
          task.destroy().catch(() => undefined);
        }
      );
    };
    task.promise.then(resolve, (err) => {
      if (!cancelled) reject(err);
    });
  });
}
