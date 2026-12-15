import type { ReactElement } from "react";
import { renderWithProviders as renderBase, testSession as baseSession } from "./render";
import { SessionContext, useSession } from "../components/session";
export const testSession = { ...baseSession, planningDemo: true };
function WorkflowTestProviders({ children }: { children: ReactElement }) {
  const context = useSession();
  return (
    <SessionContext.Provider value={{ ...context, session: testSession }}>
      {children}
    </SessionContext.Provider>
  );
}
export function renderWithProviders(ui: ReactElement, options?: Parameters<typeof renderBase>[1]) {
  return renderBase(<WorkflowTestProviders>{ui}</WorkflowTestProviders>, options);
}
