// POST /api/transcribe — multipart form with an audio `file`; returns { text }.
// Forwards to Groq Whisper or another Whisper-compatible server (see getTranscriber).

import { limitUser, withUser } from "@/lib/server/auth";
import { LIMITS } from "@/lib/server/ratelimit";
import { getTranscriber } from "@/lib/server/providers";
import { transcribe, UpstreamError } from "@/lib/server/upstream";

// Groq's free tier accepts files up to 25 MB.
const MAX_BYTES = 25 * 1024 * 1024;

async function handle(req: Request) {
  const stt = await getTranscriber();
  if (!stt) {
    return Response.json(
      { error: "Speech-to-text isn't configured. Set GROQ_API_KEY (or STT_BASE_URL) in .env.local." },
      { status: 501 },
    );
  }

  let file: FormDataEntryValue | null;
  try {
    file = (await req.formData()).get("file");
  } catch {
    return Response.json({ error: "Expected a multipart form with a 'file' field" }, { status: 400 });
  }
  if (!(file instanceof File) || file.size === 0) {
    return Response.json({ error: "No audio file received" }, { status: 400 });
  }
  if (file.size > MAX_BYTES) {
    return Response.json({ error: "Audio file is larger than 25 MB" }, { status: 413 });
  }

  try {
    const text = await transcribe(stt, file, req.signal);
    return Response.json({ text });
  } catch (err) {
    if (!(err instanceof UpstreamError)) console.error("[api/transcribe]", err);
    return Response.json({ error: (err as Error).message }, { status: 502 });
  }
}

/** Requires a logged-in user: the app's API keys must not be usable by anyone on the internet. */
export async function POST(req: Request) {
  return withUser(req, async (user) => {
    await limitUser(user, "transcription", LIMITS.transcribePerMinute(), LIMITS.transcribePerDay());
    return handle(req);
  });
}
