// The service checked a request and refused it. The message says what is wrong with it.
// Every other error is a fault of the service, so a new kind of error is never blamed on the caller.
export class Refusal extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function accept(value, message, status) {
  if (!value) throw new Refusal(message, status);
}

// The system can recover from these by itself.
const passing = new Set(["EAGAIN", "EBUSY", "EIO", "EMFILE", "ENFILE", "ENOMEM", "ENOSPC", "ETIMEDOUT"]);

export function answer(error) {
  if (error instanceof Refusal) return {status: error.status, message: error.message};
  return passing.has(error?.code) ? {status: 503, message: "The Asset Library couldn't do this right now. Try again shortly."}
    : {status: 500, message: "The Asset Library failed. Its log says why."};
}

// Describe a fault for the log, without tokens, addresses or folders of this computer.
export function describe(error) {
  if (!(error instanceof Error)) return "Unknown error";
  const {code, syscall, message, cause} = error;
  // The message of a system error repeats its path.
  const text = syscall ? [code, syscall].join(" ") : message.split("\n")[0]
    .replace(/\b[a-z]+:\/\/\S+/gi, "<address>")
    .replace(/(["'`])(?:[a-z]:)?[\\/].*?\1/gi, "<path>")
    .replace(/(?<![\w.<>])(?:[a-z]:)?[\\/]\S+/gi, "<path>").slice(0, 300);
  const place = /([\w.-]+\.js:\d+):\d+/.exec(error.stack?.slice(String(error.stack).indexOf("\n    at ")) ?? "")?.[1];
  return text + (place ? " (" + place + ")" : "") + (cause instanceof Error ? ". Cause: " + describe(cause) : "");
}
