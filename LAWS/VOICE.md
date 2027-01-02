Voice models, runtimes, cloned voice files, and voice preferences MUST NOT be stored inside the vault; they live in the app profile (`userData`), and any Hugging Face download token MUST live in OS secure storage bound to `https://huggingface.co` (`LAWS/SECRETS.md`).

The studio MUST open without waiting for a speech model to load; speech engines MUST lazy-load on demand and release memory after an idle period.

Microphone permission MUST be granted only for audio capture (never camera/video) and only to the primary studio window, never to sandboxed page artifacts or child windows.

Local voice engines MUST NOT send usage telemetry, audio, or transcripts to any third-party service.

When a phone voice capture is transcribed locally, the raw audio recording MUST be preserved beside its transcript (`LAWS/PHONE.md`).

Out-of-process TTS runtimes whose license carries commercial-use restrictions MUST remain isolated behind a process boundary and MUST NOT be statically linked into the application bundle.

Local WAV decoding MUST refuse a recording whose declared sample rate or decoded length is outside the voice stack's bounds, so no uploaded or IPC-supplied audio can allocate unbounded memory.
