import {
  data,
  type ActionFunctionArgs,
  type LoaderFunctionArgs,
} from "react-router";
import {
  requireOperator,
  assertSameOrigin,
  rateLimit,
} from "./security.server";
import { operatorResponseHeaders } from "./operator-headers.server";
import {
  archiveCustomPlan,
  createCustomPlan,
  CustomPlanError,
  listCustomPlans,
} from "./custom-plans.server";

type Fields = "name" | "description" | "includedImages" | "durationDays";
type Result = {
  error?: string;
  success?: string;
  intent?: string;
  fields?: Partial<Record<Fields, string>>;
  values?: Record<Fields, string>;
};

export async function loader({ request }: LoaderFunctionArgs) {
  const { demo } = await requireOperator(request);
  return data(
    { plans: await listCustomPlans(), demo },
    { headers: operatorResponseHeaders() },
  );
}

export async function action({ request }: ActionFunctionArgs) {
  const { actor, demo } = await requireOperator(request);
  assertSameOrigin(request);
  const reply = (result: Result, status = 200) =>
    data(result, { status, headers: operatorResponseHeaders() });
  if (demo)
    return reply(
      {
        error:
          "Create and archive custom plans in your live admin account. Local previews cannot change the plan library.",
      },
      403,
    );
  let values: Result["values"];
  let intent = "";
  try {
    await rateLimit("operator-custom-plan-library", 30, 15 * 60000);
    if (Number(request.headers.get("Content-Length") || "0") > 10000)
      return reply({ error: "This request is too large." }, 413);
    const form = await request.formData();
    intent = String(form.get("intent") || "");
    if (intent === "create") {
      values = {
        name: String(form.get("name") || "").trim(),
        description: String(form.get("description") || "").trim(),
        includedImages: String(form.get("includedImages") || ""),
        durationDays: String(form.get("durationDays") || ""),
      };
      const fields: Result["fields"] = {};
      if (!values.name || values.name.length > 80)
        fields.name = "Enter a plan name with 1 to 80 characters.";
      if (values.description.length > 500)
        fields.description = "Keep the description to 500 characters or fewer.";
      if (
        !/^\d+$/.test(values.includedImages) ||
        Number(values.includedImages) < 1 ||
        Number(values.includedImages) > 100000
      )
        fields.includedImages =
          "Enter a whole number from 1 to 100,000 images.";
      if (
        !/^\d+$/.test(values.durationDays) ||
        Number(values.durationDays) < 1 ||
        Number(values.durationDays) > 365
      )
        fields.durationDays = "Enter a whole number from 1 to 365 days.";
      if (Object.keys(fields).length)
        return reply(
          {
            error: "Check the highlighted plan details.",
            intent,
            fields,
            values,
          },
          400,
        );
      const plan = await createCustomPlan(
        {
          name: values.name,
          description: values.description,
          includedImages: Number(values.includedImages),
          durationDays: Number(values.durationDays),
        },
        actor,
      );
      return reply({
        success: `${plan.name} is ready. Open a merchant account to activate it.`,
        intent,
      });
    }
    if (intent === "archive") {
      if (form.get("confirmed") !== "yes")
        return reply(
          {
            error:
              "Confirm that this plan should be hidden from future activations.",
            intent,
          },
          400,
        );
      const plan = await archiveCustomPlan(
        String(form.get("planId") || ""),
        actor,
      );
      return reply({
        success: `${plan.name} is archived. Existing merchant allowances keep their original expiry.`,
        intent,
      });
    }
    return reply({ error: "Choose a supported plan action." }, 400);
  } catch (error) {
    if (error instanceof Response && error.status === 429)
      return reply(
        {
          error:
            "Too many plan changes. Wait a few minutes before trying again.",
          intent,
          values,
        },
        429,
      );
    if (error instanceof Response) throw error;
    return reply(
      {
        error:
          error instanceof CustomPlanError
            ? error.message
            : "The plan could not be saved. Try again.",
        intent,
        values,
      },
      error instanceof CustomPlanError ? error.status : 500,
    );
  }
}
