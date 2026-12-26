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

The Live checkout is gated by `PAYPAL_LIVE_CHECKOUT_ENABLED` and separate Live credentials. Leave the flag off until the merchant, dispute/refund process, and controlled checkout have been verified. Updating Sandbox credentials cannot activate Live.

Live checkout uses the published course’s monthly USD price and provisions the PayPal plan on the first purchase. The buyer approves the recurring charge. Paid sales are checked against PayPal’s transactions for the recorded subscription. The application stores a single order per verified sale, uses the common enrollment/access records, and retains the paid period even if renewal is stopped or fails. A paid renewal grants access again. The normal course and assignment gates use paid expiry; student chat requires at least one accessible course with the same instructor.

Before opening Live to students:

1. Complete verification of the official PayPal Business account and confirm it can receive USD subscription payments. Create a separate Live REST app with Subscriptions enabled.
2. Approve the published policies and the customer-facing merchant identity. Store `PAYPAL_LIVE_CLIENT_ID`, `PAYPAL_LIVE_CLIENT_SECRET` and `PAYPAL_LIVE_WEBHOOK_ID` in the Cloudflare Worker. Configure the Live webhook at `https://educational-platform.naeemmohmd8.workers.dev/api/paypal/live-webhook` for the same six lifecycle/payment events documented above.
3. Verify a controlled payment, private-slot confirmation, renewal, cancellation, and an unsuccessful renewal with the provider. A webhook asserting activation alone never unlocks the course. An unsettled or unknown payment requires investigation before collecting again.
4. Verify the refund and dispute workflow before release. Live refund/reversal reconciliation is not implemented in this change. Review paid sales with no attached order via `paypal_live_sales`, and resolve them with PayPal when capacity or private bookings cannot be fulfilled.
5. Turn on checkout only after review and release decisions. Existing payments, refunds and support may need attention even if checkout is disabled later. Keep the webhook and renewal management available to service existing agreements.

Free courses require no payment. PayPal bills monthly; the existing multimonth and coupon checkout remains with the currently supported methods.
