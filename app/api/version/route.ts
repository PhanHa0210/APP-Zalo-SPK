import { APP_RELEASE } from "@/lib/app-release";

export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({ version: APP_RELEASE }, {
    headers: {
      "Cache-Control": "no-store, max-age=0, must-revalidate",
      "Vercel-CDN-Cache-Control": "no-store",
      "CDN-Cache-Control": "no-store",
    },
  });
}
