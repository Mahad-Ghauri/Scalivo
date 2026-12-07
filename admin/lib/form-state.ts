/** What a server action hands back to its form. */
export type FormState = {
  ok?: boolean;
  message?: string;
  fields?: Record<string, string>;
  /** A one-time password link to show once, when the action issued one. */
  link?: { url: string; expiresAt: string };
};

export const idle: FormState = {};
