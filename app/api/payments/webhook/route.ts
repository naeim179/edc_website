import {
  NextRequest,
  NextResponse,
} from "next/server";

import {
  fulfillPaymentByTranRef,
} from "@/lib/payments";

import {
  verifyPayTabsCallbackSignature,
} from "@/lib/paytabs";
import { readPayTabsBody } from "@/lib/paytabs-request-body";

export async function POST(
  req: NextRequest
) {
  try {
    const signature =
      req.headers.get(
        "signature"
      );

    if (!signature || !/^[a-f0-9]{64}$/i.test(signature)) {
      return NextResponse.json({ ok: false, error: "Invalid signature" }, { status: 401 });
    }

    const bytes = await readPayTabsBody(req);
    if (bytes === null) {
      return NextResponse.json({ ok: false, error: "Payload too large" }, { status: 413 });
    }
    const rawBody = new TextDecoder().decode(bytes);

    if (
      !(await verifyPayTabsCallbackSignature(
        rawBody,
        signature
      ))
    ) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "Invalid signature",
        },
        {
          status: 401,
        }
      );
    }

    const contentType =
      req.headers.get(
        "content-type"
      ) ?? "";

    let body:
      Record<
        string,
        unknown
      >;

    if (
      contentType.includes(
        "application/json"
      )
    ) {
      body =
        JSON.parse(
          rawBody
        ) as Record<
          string,
          unknown
        >;
    } else {
      body =
        Object.fromEntries(
          new URLSearchParams(
            rawBody
          )
        );
    }

    const tranRef =
      (
        body?.tran_ref ??
        body?.tranRef
      ) as
        | string
        | undefined;

    if (typeof tranRef !== "string" || !tranRef.trim() || tranRef.length > 256) {
      return NextResponse.json(
        {
          ok: false,
        },
        {
          status: 400,
        }
      );
    }

    const token =
      typeof body.token ===
      "string"
        ? body.token
        : null;

    await fulfillPaymentByTranRef(
      tranRef,
      token,
      null,
      true,
    );

    return NextResponse.json({
      ok: true,
    });
  } catch {
    return NextResponse.json(
      {
        ok: false,
      },
      {
        status: 500,
      }
    );
  }
}
