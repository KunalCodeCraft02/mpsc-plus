import { handler, ok } from "@/server/http";
import { ensureSeeded } from "@/server/seed";
import { requireAdmin } from "@/server/auth";

export const dynamic = "force-dynamic";

export const POST = handler(async (request) => {
  await requireAdmin(request);
  const result = await ensureSeeded();
  return ok({ ok: true, ...result });
});

export const GET = POST;
