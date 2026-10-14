import { redirect, type ActionFunctionArgs } from "react-router";
import {
  assertSameOrigin,
  clearLegacyOperatorSession,
  clearOperatorSession,
  requireOperator,
} from "../services/security.server";
export async function action({ request }: ActionFunctionArgs) {
  await requireOperator(request);
  assertSameOrigin(request);
  const headers = new Headers();
  headers.append("Set-Cookie", await clearLegacyOperatorSession());
  headers.append("Set-Cookie", await clearOperatorSession());
  return redirect("/operator/login", { headers });
}
