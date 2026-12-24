# PayPal subscriptions rollout

## Sandbox

The student checkout stores a separate test registration and verified paid-through date. It does not update production enrollments, orders or subscriptions. The authenticated return can confirm an initial payment directly against PayPal. Webhooks keep the Sandbox record current while the student is away.

For a paid course, enable **PayPal Sandbox** in the course editor and set the test USD price. An empty plan ID creates a product and monthly billing plan on first checkout. The plan is reused for that course and price. A manually configured Sandbox plan such as the existing cys plan is checked against the configured price.

In PayPal Developer, select **Sandbox → Apps & Credentials → YWA Monthly Sandbox → Webhooks → Add Webhook**. Use `https://educational-platform.naeemmohmd8.workers.dev/api/paypal/sandbox-webhook` and subscribe to:

- Payment sale completed
- Billing subscription activated
- Billing subscription cancelled
- Billing subscription suspended
- Billing subscription expired
- Billing subscription payment failed

Save the returned webhook ID as the Worker secret `PAYPAL_SANDBOX_WEBHOOK_ID`. The sender signature is verified against this webhook ID before any record changes. A completed-sale notification is checked against PayPal's subscription transaction history.

Test with a Sandbox Personal buyer. Confirm first payment and test registration, reload to verify the same paid-through date, and cancel renewal. Use a separate active subscription to observe an actual recurring sale and check that the paid-through date advances. A simulated webhook can test delivery but cannot prove that PayPal collected a renewal.

## Live readiness

1. Complete verification of the official PayPal Business account and confirm receipt of USD subscription payments. Create a separate Live REST app with Subscriptions enabled. Keep its secret in Cloudflare. Do not reuse test credentials or plan IDs.
2. Approve the customer-facing identity and policies, recurring charge consent, cancellation and refunds.
3. Connect verified Live settlements to production enrollment, booking and payment history. Preserve access through the paid period on cancellation and handle failed renewals, refunds and disputes. Test private slot holds, group capacity, duplicate events and retries.
4. Enable the verified Live webhook and per-course plan provisioning after the Live integration is ready. Verify it in Sandbox first. Then perform a controlled Live purchase and cancellation before offering it to students.

Published courses keep their existing PayTabs and CliQ settings until Live PayPal is ready. Free courses require no payment. Initial private bookings retain their booking constraints.
