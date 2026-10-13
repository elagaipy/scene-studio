import { redirect, type ActionFunctionArgs } from "react-router";
import {
  assertSameOrigin,
  clearOperatorSession,
  requireOperator,
} from "../services/security.server";
export async function action({ request }: ActionFunctionArgs) {
  await requireOperator(request);
  assertSameOrigin(request);
  return redirect("/operator/login", {
    headers: { "Set-Cookie": await clearOperatorSession() },
  });
}
