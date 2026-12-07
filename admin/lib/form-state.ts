/** What a server action hands back to its form. */
export type FormState = {
  ok?: boolean;
  message?: string;
  fields?: Record<string, string>;
};

export const idle: FormState = {};
