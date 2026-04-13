export class AppError extends Error {
  public readonly code: string;
  public readonly details?: string[];

  public constructor(code: string, message: string, details?: string[]) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

export class ValidationError extends AppError {
  public constructor(message: string, details?: string[]) {
    super("VALIDATION_ERROR", message, details);
  }
}

export class SafetyError extends AppError {
  public constructor(message: string, details?: string[]) {
    super("SAFETY_ERROR", message, details);
  }
}

export class CommandError extends AppError {
  public constructor(message: string, details?: string[]) {
    super("COMMAND_ERROR", message, details);
  }
}
