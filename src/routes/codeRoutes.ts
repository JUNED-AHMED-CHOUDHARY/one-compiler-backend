import { Router } from "express";

import { getExecutionResult, runCode } from "../controllers/codeController";
import asyncHandler from "../middlewares/asyncHandlerMiddleware";
import { codeRunCapacityMiddleware, codeRunRateLimit } from "../middlewares/codeRunLimitMiddleware";
import { zodValidateBody } from "../middlewares/validateRequestMiddleware";
import { runCodeBodySchema } from "../zodValidations/codeValidations";

const codeRoutes = Router();

codeRoutes.post("/run", codeRunRateLimit, zodValidateBody(runCodeBodySchema), asyncHandler(codeRunCapacityMiddleware), asyncHandler(runCode));
codeRoutes.get("/result/:id", asyncHandler(getExecutionResult));

export default codeRoutes;
