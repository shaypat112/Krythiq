export class AiProviderError extends Error {
  readonly code: string;
  readonly provider: string;

  constructor(provider: string, code: string, message: string) {
    super(message);
    this.name = "AiProviderError";
    this.provider = provider;
    this.code = code;
  }
}
