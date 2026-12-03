// GET /api/auth/config — public info the login screen needs (no login required).

import { connection } from "next/server";
import { errorResponse } from "@/lib/server/auth";
import { getSettings } from "@/lib/server/settings";

export async function GET() {
  await connection();
  try {
    const { allowSignups, adminsOnly } = await getSettings();
    return Response.json(
      { allowSignups: allowSignups && !adminsOnly, private: adminsOnly === true },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    return errorResponse(err);
  }
}
