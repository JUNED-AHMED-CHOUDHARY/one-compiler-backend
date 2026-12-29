import { type NextFunction, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { StatusCodes } from "http-status-codes";

import CustomError from "../exceptions/custom-error";
import { queueManager } from "../Queue/QueueManager";
import { QUEUE_NAMES } from "../Queue/QueueNames";
import { MAX_PENDING_CODE_RUNS, MAX_RUNS_PER_WINDOW, RUN_RATE_WINDOW_IN_MS } from "../zodValidations/variablesUsedInValidations";

const CODE_RUN_QUEUES: QUEUE_NAMES[] = ["programming", "problemRun"];

/**
 * One budget per visitor for every endpoint that runs code. Keyed by req.ip: Caddy replaces any
 * X-Forwarded-For the client sends, and "trust proxy" is 1, so a faked header does not change the key.
 */
export const codeRunRateLimit = rateLimit({
  windowMs: RUN_RATE_WINDOW_IN_MS,
  limit: MAX_RUNS_PER_WINDOW,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  handler: (_req, _res, next) => next(new CustomError("Too many runs. Please wait a minute and try again.", StatusCodes.TOO_MANY_REQUESTS))
});

/** Global cap: the warm pool decides how many runs execute at once, this bounds how many may wait for it. */
export const codeRunCapacityMiddleware = async (_req: Request, _res: Response, next: NextFunction) => {
  const pending = await Promise.all(CODE_RUN_QUEUES.map((name) => queueManager.getQueue(name).getJobCountByTypes("waiting", "active", "delayed")));

  if (pending.reduce((total, count) => total + count, 0) >= MAX_PENDING_CODE_RUNS) {
    throw new CustomError("The code runner is busy. Please try again in a few seconds.", StatusCodes.SERVICE_UNAVAILABLE);
  }

  next();
};
