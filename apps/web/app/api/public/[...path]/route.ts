import { NextRequest } from "next/server";

// This boundary only proxies public reads. No draft, internal, or signing route exists here.
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const path = (await params).path.join("/");
  const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
  if (
    !new RegExp(
      `^(bounties|activity|bounties/${uuid}(/report(/bundle)?)?|receipts/[0-9a-f]{64})$`,
    ).test(path)
  ) {
    return Response.json(
      { error: { message: "Public read route not found" } },
      { status: 404 },
    );
  }
  const url = new URL(
    `/v1/${path}`,
    process.env.ARENA_API_ORIGIN || "http://127.0.0.1:28083",
  );
  for (const name of ["cursor", "state"]) {
    const value = request.nextUrl.searchParams.get(name);
    if (value) url.searchParams.set(name, value);
  }
  try {
    const result = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
      headers: { Accept: "application/json" },
    });
    return new Response(await result.text(), {
      status: result.status,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return Response.json(
      {
        error: {
          message:
            "Local arena API is unavailable. Start the isolated backend and retry.",
        },
      },
      { status: 503 },
    );
  }
}
