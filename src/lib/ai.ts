import Anthropic from "@anthropic-ai/sdk";

export function hasClaudeCredentials(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}

export function claudeModel(): string {
  return process.env.GUIDE_MODEL || "claude-opus-5-5";
}

/** Short, safe error text for the jobs table. */
export function describeError(error: unknown): string {
  if (error instanceof Anthropic.AuthenticationError) return "authentication failed";
  if (error instanceof Anthropic.RateLimitError) return "rate limited";
  if (error instanceof Anthropic.APIError) return `api error ${error.status}`;
  if (error instanceof Error) return error.message.slice(0, 200);
  return "unknown error";
}
