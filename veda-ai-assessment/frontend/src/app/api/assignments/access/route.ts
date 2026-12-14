import { createHmac } from "node:crypto";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/authOptions";

export async function GET() {
  const headers = { "Cache-Control": "private, no-store" };
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return Response.json({ error: "Sign in to access your assessments." }, { status: 401, headers });
  }

  const secret = process.env.ASSIGNMENTS_API_SECRET;
  if (!secret || secret.length < 32) {
    return Response.json({ error: "Assessment access is not configured." }, { status: 503, headers });
  }

  const claims = Buffer.from(JSON.stringify({
    aud: "graphite-assignments",
    sub: session.user.id,
    exp: Math.floor(Date.now() / 1000) + 60,
  })).toString("base64url");
  const signature = createHmac("sha256", secret).update(claims).digest("base64url");
  return Response.json({ token: `${claims}.${signature}` }, { headers });
}
