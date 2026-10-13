import { useState } from "react";
import { data, Form, Link, useActionData, useLoaderData } from "react-router";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { requireOperator } from "../services/access.server";
import { assertSameOrigin } from "../services/security.server";
import {
  AppError,
  getTicket,
  replyTicket,
  setTicketStatus,
} from "../services/core.server";
import {
  dateTime,
  label,
  OperatorNotice,
  OperatorSubmit,
  TicketConversation,
} from "../components/dashboard-ui";

export async function loader({ request, params }: LoaderFunctionArgs) {
  await requireOperator(request);
  try {
    return { ticket: await getTicket(null, params.id || "") };
  } catch (error) {
    if (error instanceof AppError)
      throw new Response(error.message, { status: error.status });
    throw error;
  }
}
export async function action({ request, params }: ActionFunctionArgs) {
  assertSameOrigin(request);
  await requireOperator(request);
  const form = await request.formData(),
    intent = String(form.get("intent") || "reply");
  try {
    if (intent === "status") {
      await setTicketStatus(
        null,
        params.id || "",
        String(form.get("status") || ""),
      );
      return {
        success: "The ticket status is saved.",
        error: undefined,
        bodyError: undefined,
        replySent: false,
      };
    }
    if (intent !== "reply")
      return data(
        {
          error: "Choose a supported ticket action.",
          success: undefined,
          bodyError: undefined,
          replySent: false,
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
          replySent: false,
        },
        { status: 400 },
      );
    await replyTicket(null, params.id || "", body, "operator");
    return {
      success: "Your reply is available in the merchant's support dashboard.",
      error: undefined,
      bodyError: undefined,
      replySent: true,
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
        replySent: false,
      },
      { status: error instanceof AppError ? error.status : 500 },
    );
  }
}
function ReplyForm({ bodyError }: { bodyError?: string }) {
  const [body, setBody] = useState("");
  return (
    <Form method="post" className="op-form">
      <input type="hidden" name="intent" value="reply" />
      <label className="op-field" htmlFor="operator-reply">
        Your reply
        <textarea
          id="operator-reply"
          name="body"
          value={body}
          onChange={(event) => setBody(event.target.value)}
          maxLength={5000}
          rows={6}
          required
          aria-invalid={Boolean(bodyError)}
          aria-describedby="reply-hint"
        />
        <small id="reply-hint">
          {bodyError ||
            "Replies appear in the merchant's app support conversation."}
        </small>
      </label>
      <OperatorSubmit>Send reply</OperatorSubmit>
    </Form>
  );
}
export default function OperatorTicket() {
  const { ticket } = useLoaderData<typeof loader>(),
    result = useActionData<typeof action>();
  return (
    <>
      <Link className="op-breadcrumb" to="/operator#support-queue">
        ← Support queue
      </Link>
      <div className="op-page-head">
        <div>
          <p className="op-eyebrow">Support ticket · {ticket.id.slice(0, 8)}</p>
          <h1>{ticket.subject}</h1>
          <p className="op-subtitle">
            <Link to={`/operator/shops/${ticket.shopId}`}>
              {ticket.shop.name}
            </Link>{" "}
            · Opened {dateTime(ticket.createdAt)}
          </p>
        </div>
        <span className={`op-pill op-pill-${ticket.status}`}>
          {label(ticket.status)}
        </span>
      </div>
      <OperatorNotice error={result?.error} success={result?.success} />
      <div className="op-two-cols">
        <div>
          <section className="op-card" aria-labelledby="conversation-heading">
            <div className="op-card-head">
              <h2 id="conversation-heading">Conversation</h2>
            </div>
            <div className="op-card-body">
              <TicketConversation
                messages={ticket.messages}
                viewer="operator"
              />
            </div>
          </section>
          <section className="op-card" aria-labelledby="reply-heading">
            <div className="op-card-head">
              <h2 id="reply-heading">Reply to the merchant</h2>
            </div>
            <div className="op-card-body">
              <ReplyForm
                key={ticket.messages.at(-1)?.id}
                bodyError={result?.bodyError}
              />
            </div>
          </section>
        </div>
        <aside>
          <section
            className="op-card"
            aria-labelledby="ticket-controls-heading"
          >
            <div className="op-card-head">
              <h2 id="ticket-controls-heading">Ticket controls</h2>
            </div>
            <div className="op-card-body">
              <dl className="op-data-list">
                <div>
                  <dt>Priority</dt>
                  <dd>{label(ticket.priority)}</dd>
                </div>
                <div>
                  <dt>Updated</dt>
                  <dd>{dateTime(ticket.updatedAt)}</dd>
                </div>
              </dl>
              <hr className="op-divider" />
              <Form method="post" className="op-form">
                <input type="hidden" name="intent" value="status" />
                <label className="op-field" htmlFor="ticket-status">
                  Status
                  <select
                    id="ticket-status"
                    name="status"
                    defaultValue={ticket.status}
                    key={ticket.status}
                  >
                    <option value="open">Open</option>
                    <option value="waiting">Waiting for merchant</option>
                    <option value="resolved">Resolved</option>
                  </select>
                </label>
                <OperatorSubmit>Save status</OperatorSubmit>
              </Form>
              <hr className="op-divider" />
              <p className="op-subtitle">
                Sending a support reply marks the ticket as waiting. A merchant
                reply reopens the conversation.
              </p>
            </div>
          </section>
        </aside>
      </div>
    </>
  );
}
