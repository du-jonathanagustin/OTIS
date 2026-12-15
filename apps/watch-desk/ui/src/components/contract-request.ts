import type { HttpOperations } from "../contracts.generated";
import { accountRequest } from "./session";

// Parameterized paths need an adapter that encodes their identifiers.
type StaticRoute = Exclude<keyof HttpOperations, `${string}{${string}}${string}`>;

export function contractRequest<Route extends StaticRoute>(
  operation: Route,
  input: HttpOperations[Route]["input"],
  options: Pick<RequestInit, "signal" | "cache"> = {},
): Promise<HttpOperations[Route]["output"]> {
  const space = operation.indexOf(" ");
  return accountRequest<HttpOperations[Route]["output"]>(operation.slice(space + 1), {
    ...options,
    method: operation.slice(0, space),
    body: JSON.stringify(input),
  });
}
