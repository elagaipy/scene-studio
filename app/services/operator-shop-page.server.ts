import { randomUUID } from "node:crypto";
import {
  data,
  type ActionFunctionArgs,
  type LoaderFunctionArgs,
} from "react-router";
import prisma from "../db.server";
import { requireOperator } from "./access.server";
import { assertSameOrigin, rateLimit } from "./security.server";
import { operatorResponseHeaders } from "./operator-headers.server";
import { recheckSubscriptionForOperator } from "./billing.server";
import { AppError, getMerchantDashboard, setShopStatus } from "./core.server";
import {
  activateCustomPlan,
  revokeCustomPlan,
  getCustomPlanContext,
  CustomPlanError,
} from "./custom-plans.server";
import { isDemoShop } from "../domain/demo";
export async function loader({ request, params }: LoaderFunctionArgs) {
  const { demo } = await requireOperator(request);
  const id = params.id || "";
  const exists = await prisma.shop.findUnique({
    where: { id },
    select: { id: true, domain: true },
  });
  if (!exists) throw new Response("Store not found", { status: 404 });
  if (demo && !isDemoShop(exists.domain))
    throw new Response("Local preview is limited to sample stores.", {
      status: 403,
    });
  const [dashboard, total, audit, customPlans] = await Promise.all([
    getMerchantDashboard(id),
    prisma.usagePeriod.aggregate({
      where: { shopId: id },
      _sum: { succeeded: true, estimatedCents: true },
    }),
    prisma.auditLog.findMany({
      where: { shopId: id },
      orderBy: { createdAt: "desc" },
      take: 10,
    }),
    getCustomPlanContext(id),
  ]);
  return {
    ...dashboard,
    totalGenerated: total._sum.succeeded || 0,
    totalEstimatedCents: total._sum.estimatedCents || 0,
    audit,
    demo,
    customPlans,
    allowanceRequestKey: randomUUID(),
    revokeRequestKey: randomUUID(),
  };
}
export async function action({ request, params }: ActionFunctionArgs) {
  const { actor, demo } = await requireOperator(request);
  assertSameOrigin(request);
  const shop = await prisma.shop.findUnique({
    where: { id: params.id || "" },
    select: { id: true, domain: true },
  });
  if (!shop) throw new Response("Store not found", { status: 404 });
  if (demo && !isDemoShop(shop.domain))
    throw new Response("Local preview is limited to sample stores.", {
      status: 403,
    });
  if (Number(request.headers.get("Content-Length") || "0") > 10000)
    throw new Response("This request is too large.", { status: 413 });
  const form = await request.formData(),
    status = String(form.get("status") || ""),
    intent = String(form.get("intent") || "accessStatus");
  if (intent === "customPlanActivate" || intent === "customPlanRevoke") {
    const reason = String(form.get("allowanceReason") || "").trim();
    const selectedPlanId = String(form.get("planId") || "");
    const reply = (
      error: string | undefined,
      success: string | undefined,
      httpStatus = 200,
      reasonError?: string,
    ) =>
      data(
        {
          error,
          success,
          reasonError: undefined,
          reason: "",
          allowanceIntent: intent,
          allowanceReason: error ? reason : "",
          allowanceReasonError: reasonError,
          selectedPlanId,
        },
        { status: httpStatus, headers: operatorResponseHeaders() },
      );
    if (reason.length < 3 || reason.length > 500)
      return reply(
        "Add a reason for this allowance change.",
        undefined,
        400,
        "Use 3 to 500 characters. This reason is recorded in the account history.",
      );
    try {
      await rateLimit(`operator-custom-allowance:${shop.id}`, 30, 15 * 60000);
      const shared = {
        shopId: shop.id,
        reason,
        actor,
        requestKey: String(form.get("requestKey") || ""),
        expectedUpdatedAt: String(form.get("expectedUpdatedAt") || ""),
      };
      if (intent === "customPlanActivate") {
        const assignment = await activateCustomPlan({
          ...shared,
          planId: selectedPlanId,
        });
        return reply(
          undefined,
          `${assignment.name} is active. The allowance expires on ${new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" }).format(assignment.endsAt)}. The merchant's image limit and Shopify subscription are unchanged.`,
        );
      }
      if (form.get("confirmed") !== "yes")
        return reply(
          "Confirm that you want to revoke this free allowance.",
          undefined,
          400,
        );
      await revokeCustomPlan({
        ...shared,
        assignmentId: String(form.get("assignmentId") || ""),
      });
      return reply(
        undefined,
        "The custom allowance is revoked. Shopify subscription terms and the merchant's image limit are unchanged.",
      );
    } catch (error) {
      if (error instanceof Response && error.status === 429)
        return reply(
          "Too many allowance changes. Wait a few minutes before trying again.",
          undefined,
          429,
        );
      if (error instanceof Response) throw error;
      return reply(
        error instanceof CustomPlanError || error instanceof AppError
          ? error.message
          : "The allowance could not be updated. Try again.",
        undefined,
        error instanceof CustomPlanError || error instanceof AppError
          ? error.status
          : 500,
      );
    }
  }
  if (intent === "subscriptionRecheck") {
    const reason = String(form.get("reason") || "").trim();
    if (demo)
      return data(
        {
          error:
            "Live Shopify subscription rechecks are unavailable in this local preview.",
          success: undefined,
          reasonError: undefined,
          reason,
        },
        { status: 403 },
      );
    if (reason.length < 10 || reason.length > 500)
      return data(
        {
          error: "Enter an audit reason before re-checking this subscription.",
          reasonError:
            "Use 10 to 500 characters to explain why a re-check is needed.",
          reason,
          success: undefined,
        },
        { status: 400 },
      );
    try {
      const result = await recheckSubscriptionForOperator(
        params.id || "",
        actor,
        reason,
      );
      if (result.outcome !== "verified")
        return data(
          {
            error: result.message,
            success: undefined,
            reasonError: undefined,
            reason,
          },
          { status: 409 },
        );
      return {
        success: result.message,
        error: undefined,
        reasonError: undefined,
        reason,
      };
    } catch {
      return data(
        {
          error:
            "We could not verify the subscription in Shopify. Review the account audit log and billing configuration before trying again.",
          success: undefined,
          reasonError: undefined,
          reason,
        },
        { status: 503 },
      );
    }
  }
  if (intent !== "accessStatus")
    return data(
      {
        error: "Choose a supported account action.",
        success: undefined,
        reasonError: undefined,
        reason: "",
      },
      { status: 400 },
    );
  if (!["active", "paused"].includes(status))
    return data(
      {
        error: "Choose active or paused access.",
        success: undefined,
        reasonError: undefined,
        reason: "",
      },
      { status: 400 },
    );
  try {
    await setShopStatus(params.id || "", status, actor);
    return {
      success: `Store access is now ${status}. This does not change or cancel the Shopify subscription.`,
      error: undefined,
      reasonError: undefined,
      reason: "",
    };
  } catch (error) {
    return data(
      {
        error:
          error instanceof AppError
            ? error.message
            : "Store access could not be updated. Try again.",
        success: undefined,
        reasonError: undefined,
        reason: "",
      },
      { status: error instanceof AppError ? error.status : 500 },
    );
  }
}
