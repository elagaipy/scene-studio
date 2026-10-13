import { useState } from "react";
import {
  data,
  Form,
  Outlet,
  redirect,
  useActionData,
  useLoaderData,
  useMatch,
} from "react-router";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { requireMerchant } from "../services/access.server";
import { assertSameOrigin } from "../services/security.server";
import {
  AppError,
  createTicket,
  getMerchantDashboard,
} from "../services/core.server";
import {
  dashboardLinks,
  dateTime,
  DemoBanner,
  EmptyState,
  fieldValue,
  label,
  Notice,
  StatusBadge,
  SubmitButton,
} from "../components/dashboard-ui";

export const links = dashboardLinks;
export async function loader({ request }: LoaderFunctionArgs) {
  const { shop, demo } = await requireMerchant(request);
  return { ...(await getMerchantDashboard(shop.id)), demo };
}
export async function action({ request }: ActionFunctionArgs) {
  assertSameOrigin(request);
  const { shop } = await requireMerchant(request);
  const form = await request.formData();
  const subject = String(form.get("subject") || "").trim(),
    body = String(form.get("body") || "").trim(),
    priority = String(form.get("priority") || "normal");
  const errors: { subject?: string; body?: string } = {};
  if (subject.length < 3 || subject.length > 160)
    errors.subject = "Enter a subject with 3 to 160 characters.";
  if (body.length < 10 || body.length > 5000)
    errors.body = "Describe the issue in 10 to 5,000 characters.";
  if (Object.keys(errors).length)
    return data(
      { error: "Please review your ticket details.", errors },
      { status: 400 },
    );
  if (!["low", "normal", "high"].includes(priority))
    return data(
      { error: "Choose an available priority.", errors },
      { status: 400 },
    );
  try {
    const ticket = await createTicket(shop.id, subject, body, priority);
    return redirect(`/app/support/${ticket.id}`);
  } catch (error) {
    return data(
      {
        error:
          error instanceof AppError
            ? error.message
            : "We could not create your ticket. Your message remains here so you can try again.",
        errors,
      },
      { status: error instanceof AppError ? error.status : 500 },
    );
  }
}
export default function Support() {
  const { tickets, demo } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const detail = useMatch("/app/support/:id");
  const [subject, setSubject] = useState(""),
    [body, setBody] = useState(""),
    [priority, setPriority] = useState("normal");
  if (detail) return <Outlet />;
  return (
    <s-page heading="Support">
      <DemoBanner demo={demo} />
      <Notice
        error={result?.error}
        fieldErrors={{
          "ticket-subject": result?.errors.subject,
          "ticket-body": result?.errors.body,
        }}
      />
      <s-section heading="Your tickets" padding="none">
        {tickets.length ? (
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Subject</s-table-header>
              <s-table-header listSlot="labeled">Status</s-table-header>
              <s-table-header listSlot="labeled">Priority</s-table-header>
              <s-table-header listSlot="labeled">Updated</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {tickets.map((ticket) => (
                <s-table-row key={ticket.id}>
                  <s-table-cell>
                    <s-link href={`/app/support/${ticket.id}`}>
                      {ticket.subject}
                    </s-link>
                  </s-table-cell>
                  <s-table-cell>
                    <StatusBadge status={ticket.status} />
                  </s-table-cell>
                  <s-table-cell>{label(ticket.priority)}</s-table-cell>
                  <s-table-cell>{dateTime(ticket.updatedAt)}</s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        ) : (
          <EmptyState
            title="How can we help?"
            detail="Create a ticket below for setup help, billing questions, or a generation issue. Your conversations stay here."
          />
        )}
      </s-section>
      <s-section heading="Create a support ticket">
        <Form method="post" className="ss-form">
          <input type="hidden" name="subject" value={subject} />
          <input type="hidden" name="body" value={body} />
          <input type="hidden" name="priority" value={priority} />
          <s-text-field
            id="ticket-subject"
            label="Subject"
            value={subject}
            onInput={(event) => setSubject(fieldValue(event))}
            maxLength={160}
            error={result?.errors.subject}
            required
          />
          <s-select
            id="ticket-priority"
            label="Priority"
            value={priority}
            onInput={(event) => setPriority(fieldValue(event))}
          >
            <s-option
              value="low"
              {...(priority === "low" ? { selected: true } : {})}
            >
              Low · General question
            </s-option>
            <s-option
              value="normal"
              {...(priority === "normal" ? { selected: true } : {})}
            >
              Normal · I need help
            </s-option>
            <s-option
              value="high"
              {...(priority === "high" ? { selected: true } : {})}
            >
              High · My shoppers are affected
            </s-option>
          </s-select>
          <s-text-area
            id="ticket-body"
            label="What do you need help with?"
            value={body}
            onInput={(event) => setBody(fieldValue(event))}
            rows={6}
            maxLength={5000}
            details="Include what happened, what you expected, and a generation ID if available. Do not include passwords, payment details, or private shopper photos."
            error={result?.errors.body}
            required
          />
          <s-stack direction="inline" gap="base">
            <SubmitButton>Create ticket</SubmitButton>
          </s-stack>
        </Form>
      </s-section>
      <s-section slot="aside" heading="Before you submit">
        <s-stack direction="block" gap="base">
          <s-paragraph>
            If generation has stopped, check your included allowance, image
            limit, and extra usage budget.
          </s-paragraph>
          <s-link href="/app/usage">Review usage and limits</s-link>
          <s-paragraph>
            If your widget does not appear, confirm that its app block is saved
            in the theme and storefront generation is enabled.
          </s-paragraph>
          <s-link href="/app/settings">Review widget settings</s-link>
        </s-stack>
      </s-section>
    </s-page>
  );
}
