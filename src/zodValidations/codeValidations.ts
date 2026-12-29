import { z } from "zod";

import { MAX_PLAYGROUND_STDIN_LENGTH, MAX_SOURCE_CODE_LENGTH } from "./variablesUsedInValidations";

/** POST /code/run — public playground run. */
export const runCodeBodySchema = z.object({
  language: z.enum(["cpp", "javascript", "python"]),
  code: z.string().max(MAX_SOURCE_CODE_LENGTH, `Source code must be at most ${MAX_SOURCE_CODE_LENGTH} characters`),
  stdin: z.string().max(MAX_PLAYGROUND_STDIN_LENGTH, `Input must be at most ${MAX_PLAYGROUND_STDIN_LENGTH} characters`).default("")
});
