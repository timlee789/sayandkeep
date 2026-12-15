/**
 * Loaded before every test file (package.json "test": --import): no test can make a real call. The keys .env gives the
 * app are taken away here; a test that needs one sets a made-up one itself. fetch reaches this machine only; a test that
 * stands in for a service replaces fetch itself.
 */
const KEYS =
  /^(ANTHROPIC_(API_KEY|AUTH_TOKEN)|OPENAI_API_KEY|ELEVENLABS_API_KEY|STT_PROVIDER|TYPECAST_API_KEY|STRIPE_\w+|R2_\w+|BLOB_READ_WRITE_TOKEN|NTFY_TOPIC|SMS_PROVIDER|TELNYX_\w+|TWILIO_\w+|PIXABAY_\w+|COVERR_\w+|GOOGLE_PHOTOS_\w+)$/;
for (const k of Object.keys(process.env)) if (KEYS.test(k)) delete process.env[k];

const real = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const { hostname } = new URL(input instanceof Request ? input.url : String(input));
  if (!["localhost", "127.0.0.1", "[::1]"].includes(hostname)) throw new Error(`test-guard: no call to ${hostname} from a test`);
  return real(input, init);
};
