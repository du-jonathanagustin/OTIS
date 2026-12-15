/** Empty strings mean "not supplied" in optional display fields. */
export function hasText(value: string | null | undefined): value is string {
  return typeof value === "string" && value.length > 0;
}

export function textOr(value: string | null | undefined, fallback: string): string {
  return hasText(value) ? value : fallback;
}
