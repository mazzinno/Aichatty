// POST /api/files — multipart upload of one audio `file`; stored in GridFS.
// Returns { id } to reference from a message attachment.

import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { limitUser, withUser } from "@/lib/server/auth";
import { collections } from "@/lib/server/mongo";
import { BadRequest } from "@/lib/server/validate";

const MAX_BYTES = 25 * 1024 * 1024;

export async function POST(req: Request) {
  return withUser(req, async (user) => {
    await limitUser(user, "upload", 30, 500);
    let file: FormDataEntryValue | null;
    try {
      file = (await req.formData()).get("file");
    } catch {
      throw new BadRequest("Expected a multipart form with a 'file' field");
    }
    if (!(file instanceof File) || file.size === 0) throw new BadRequest("No file received");
    if (file.size > MAX_BYTES) throw new BadRequest("File is larger than 25 MB");
    const audioExt = /\.(mp3|wav|m4a|ogg|oga|opus|flac|webm|mpga|mpeg|aac)$/i.test(file.name);
    if (!file.type.startsWith("audio/") && !file.type.startsWith("video/webm") && !(file.type === "" && audioExt)) {
      throw new BadRequest("Only audio files can be stored");
    }

    const { files } = await collections();
    const upload = files.openUploadStream(file.name.slice(0, 200) || "audio", {
      metadata: { userId: user._id, contentType: file.type },
    });
    await pipeline(Readable.fromWeb(file.stream() as Parameters<typeof Readable.fromWeb>[0]), upload);
    return Response.json({ id: upload.id.toString() }, { status: 201 });
  });
}
