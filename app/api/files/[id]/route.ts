// GET /api/files/[id] — stream a stored audio file (owner only).

import { Readable } from "node:stream";
import { ObjectId } from "mongodb";
import { NotFound, withUser } from "@/lib/server/auth";
import { collections } from "@/lib/server/mongo";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return withUser(req, async (user) => {
    if (!ObjectId.isValid(id)) throw new NotFound();
    const { files } = await collections();
    const info = await files.find({ _id: new ObjectId(id), "metadata.userId": user._id }).next();
    if (!info) throw new NotFound();

    const stream = files.openDownloadStream(info._id);
    return new Response(Readable.toWeb(stream) as ReadableStream, {
      headers: {
        "Content-Type": String(info.metadata?.contentType || "application/octet-stream"),
        "Content-Length": String(info.length),
        "Cache-Control": "private, max-age=31536000, immutable",
      },
    });
  });
}
