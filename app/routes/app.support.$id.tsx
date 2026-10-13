import { useState } from "react";
import { data, Form, useActionData, useLoaderData } from "react-router";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { requireMerchant } from "../services/access.server";
import { assertSameOrigin } from "../services/security.server";
import {
  AppError,
  getTicket,
  replyTicket,
  setTicketStatus,
} from "../services/core.server";
import {
  dashboardLinks,
  dateTime,
  DemoBanner,
  fieldValue,
  label,
  Notice,
  StatusBadge,
  SubmitButton,
  TicketConversation,
} from "../components/dashboard-ui";

export const links = dashboardLinks;
export async function loader({ request, params }: LoaderFunctionArgs) {
  const { shop, demo } = await requireMerchant(request);
  try {
    return { ticket: await getTicket(shop.id, params.id || ""), demo };
  } catch (error) {
    if (error instanceof AppError)
      throw new Response(error.message, { status: error.status });
    throw error;
  }
}
export async function action({ request, params }: ActionFunctionArgs) {
  assertSameOrigin(request);
  const { shop } = await requireMerchant(request);
  const form = await request.formData(),
    intent = String(form.get("intent") || "reply");
  try {
    if (intent === "resolve") {
      await setTicketStatus(shop.id, params.id || "", "resolved");
      return {
        success:
          "This ticket is resolved. You can reply to continue the conversation.",
        error: undefined,
        bodyError: undefined,
      };
    }
    if (intent !== "reply")
      return data(
        {
          error: "Choose a supported ticket action.",
          success: undefined,
          bodyError: undefined,
        },
        { status: 400 },
      );
    const body = String(form.get("body") || "").trim();
    if (!body || body.length > 5000)
      return data(
        {
          error: "Please review your reply.",
          bodyError: "Enter a reply with 1 to 5,000 characters.",
          success: undefined,
        },
        { status: 400 },
      );
    await replyTicket(shop.id, params.id || "", body, "merchant");
    return {
      success: "Your reply has been sent to support.",
      error: undefined,
      bodyError: undefined,
    };
  } catch (error) {
    return data(
      {
        error:
          error instanceof AppError
            ? error.message
            : "We could not update this ticket. Try again.",
        success: undefined,
        bodyError: undefined,
      },
      { status: error instanceof AppError ? error.status : 500 },
    );
  }
}
function ReplyForm({ bodyError }: { bodyError?: string }) {
  const [body, setBody] = useState("");
  return (
    <Form method="post" className="ss-form">
      <input type="hidden" name="intent" value="reply" />
      <input type="hidden" name="body" value={body} />
      <s-text-area
        id="reply-body"
        label="Message to support"
        value={body}
        onInput={(event) => setBody(fieldValue(event))}
        rows={5}
        maxLength={5000}
        error={bodyError}
        required
      />
      <s-stack direction="inline" gap="base">
        <SubmitButton>Send reply</SubmitButton>
      </s-stack>
    </Form>
  );
}
export default function TicketDetail() {
  const { ticket, demo } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  return (
    <s-page heading={ticket.subject}>
      <s-link slot="breadcrumb-actions" href="/app/support">
        Support
      </s-link>
      <DemoBanner demo={demo} />
      <Notice error={result?.error} success={result?.success} />
      <s-section>
        <s-stack direction="block" gap="base">
          <s-stack direction="inline" gap="base">
            <StatusBadge status={ticket.status} />
            <s-badge>{label(ticket.priority)} priority</s-badge>
          </s-stack>
          <s-paragraph color="subdued">
            Opened {dateTime(ticket.createdAt)} · Ticket {ticket.id.slice(0, 8)}
          </s-paragraph>
          <TicketConversation messages={ticket.messages} />
        </s-stack>
      </s-section>
      <s-section heading="Reply">
        <ReplyForm
          key={ticket.messages.at(-1)?.id}
          bodyError={result?.bodyError}
        />
      </s-section>
      {ticket.status !== "resolved" ? (
        <s-section slot="aside" heading="Issue solved?">
          <s-stack direction="block" gap="base">
            <s-paragraph>
              Mark this conversation resolved when you have the help you need.
            </s-paragraph>
            <Form method="post">
              <input type="hidden" name="intent" value="resolve" />
              <SubmitButton variant="secondary">Mark resolved</SubmitButton>
            </Form>
          </s-stack>
        </s-section>
      ) : null}
    </s-page>
  );
}
