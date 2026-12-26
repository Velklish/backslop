declare module '*/templates/i18n/ru.mjs' {
  export const messages: Record<string, string | ((values: Record<string, unknown>) => string)>;
  export const parserWords: Record<string, string>;
  export const fieldNames: Record<string, string>;
  export const sectionNames: Record<string, string>;
  export function help(version: string): string;
}
