// TODO : update status to draft if it was published or archived. (in the end add middleware inside -> res.locals.responseData.data -> updatedProblem)
import { UserRole } from "@prisma/client";
import { Router } from "express";

import { MULTER_UPLOAD_FIELD_NAME } from "../constants/middlewareConstants";
import {
  createDraftProblemController,
  evaluationSettingsController,
  getProblemBySlugController,
  getProblemsListController,
  updateContentController,
  updateProblemParamsController,
  updateReferenceSolutionController,
  uploadTestCasesController,
  upsertProblemTemplatesController,
  verifyAndPublishProblemController
} from "../controllers/problemController";
import { runProblemCodeController } from "../controllers/problemRunController";
import asyncHandler from "../middlewares/asyncHandlerMiddleware";
import { isUserAuthenticatedMiddleware, validateUserRoleMiddleware } from "../middlewares/authMiddleware";
import { codeRunCapacityMiddleware, codeRunRateLimit } from "../middlewares/codeRunLimitMiddleware";
import { uploadMulterTestCaseZip } from "../middlewares/multerMiddleware";
import { getProblemByIdMiddleware, getProblemBySlugMiddleware } from "../middlewares/problemsMiddleware";
import { zodValidateBody, zodValidateParams, zodValidateQuery } from "../middlewares/validateRequestMiddleware";
import { problemRunBodySchema } from "../zodValidations/problemRunValidations";
import {
  createDraftProblemBodySchema,
  listProblemsQuerySchema,
  ProblemEvaluationSettingsBodySchema,
  problemIdInParamSchema,
  ProblemParamsBodySchema,
  problemSlugNameInParamSchema,
  ReferenceSolutionBodySchema,
  UpdateContentBodySchema,
  UpsertProblemTemplatesBodySchema
} from "../zodValidations/problemValidations";

const problemRoutes = Router();

// Learner / solver getters
problemRoutes.get("/list", asyncHandler(isUserAuthenticatedMiddleware), zodValidateQuery(listProblemsQuerySchema), asyncHandler(getProblemsListController));
problemRoutes.get(
  "/get/:problem_slug_name",
  asyncHandler(isUserAuthenticatedMiddleware),
  zodValidateParams(problemSlugNameInParamSchema),
  asyncHandler(getProblemBySlugMiddleware),
  asyncHandler(getProblemBySlugController)
);

// Learner run — samples + custom testcases through the stub's run mode (expected output from samples / reference solution)
problemRoutes.post(
  "/:problemId/run",
  codeRunRateLimit,
  asyncHandler(isUserAuthenticatedMiddleware),
  zodValidateParams(problemIdInParamSchema),
  zodValidateBody(problemRunBodySchema),
  asyncHandler(getProblemByIdMiddleware),
  asyncHandler(codeRunCapacityMiddleware),
  asyncHandler(runProblemCodeController)
);

// below setters routes...
// step 1
problemRoutes.post(
  "/create-draft-problem",
  asyncHandler(isUserAuthenticatedMiddleware),
  validateUserRoleMiddleware([UserRole.ADMIN, UserRole.PROBLEM_SETTER]),
  zodValidateBody(createDraftProblemBodySchema),
  asyncHandler(createDraftProblemController)
);

// step 2 part 1
problemRoutes.patch(
  "/:problemId/content",
  asyncHandler(isUserAuthenticatedMiddleware),
  validateUserRoleMiddleware([UserRole.ADMIN, UserRole.PROBLEM_SETTER]),
  zodValidateParams(problemIdInParamSchema),
  zodValidateBody(UpdateContentBodySchema),
  asyncHandler(getProblemByIdMiddleware),
  // TODO: check if user is a contributor in the problem or not.
  asyncHandler(updateContentController)
);

// step 2 part 2
// TODO: upload a image or gif or video when user drop inside the markdown editor and call this api..

// step 3 tab 1
problemRoutes.patch(
  "/:problemId/templates",
  asyncHandler(isUserAuthenticatedMiddleware),
  validateUserRoleMiddleware([UserRole.ADMIN, UserRole.PROBLEM_SETTER]),
  zodValidateParams(problemIdInParamSchema),
  zodValidateBody(UpsertProblemTemplatesBodySchema),
  asyncHandler(getProblemByIdMiddleware),
  asyncHandler(upsertProblemTemplatesController)
);

// step 3 tab 2
problemRoutes.patch(
  "/:problemId/evaluation-settings",
  asyncHandler(isUserAuthenticatedMiddleware),
  validateUserRoleMiddleware([UserRole.ADMIN, UserRole.PROBLEM_SETTER]),
  zodValidateParams(problemIdInParamSchema),
  zodValidateBody(ProblemEvaluationSettingsBodySchema),
  asyncHandler(getProblemByIdMiddleware),
  asyncHandler(evaluationSettingsController)
);

// step 3 tab 2.5 — param names (stdin line order) for the learner's testcase boxes
problemRoutes.patch(
  "/:problemId/params",
  asyncHandler(isUserAuthenticatedMiddleware),
  validateUserRoleMiddleware([UserRole.ADMIN, UserRole.PROBLEM_SETTER]),
  zodValidateParams(problemIdInParamSchema),
  zodValidateBody(ProblemParamsBodySchema),
  asyncHandler(getProblemByIdMiddleware),
  asyncHandler(updateProblemParamsController)
);

// step 3 tab 3
problemRoutes.post(
  "/:problemId/testcases-upload",
  asyncHandler(isUserAuthenticatedMiddleware),
  validateUserRoleMiddleware([UserRole.ADMIN, UserRole.PROBLEM_SETTER]),
  zodValidateParams(problemIdInParamSchema),
  uploadMulterTestCaseZip.single(MULTER_UPLOAD_FIELD_NAME),
  asyncHandler(getProblemByIdMiddleware),
  asyncHandler(uploadTestCasesController)
);

problemRoutes.post(
  "/:problemId/reference-solution",
  asyncHandler(isUserAuthenticatedMiddleware),
  validateUserRoleMiddleware([UserRole.ADMIN, UserRole.PROBLEM_SETTER]),
  zodValidateParams(problemIdInParamSchema),
  zodValidateBody(ReferenceSolutionBodySchema),
  asyncHandler(getProblemByIdMiddleware),
  asyncHandler(updateReferenceSolutionController)
);

// final verify and publish the problem
problemRoutes.post(
  "/:problemId/verify-publish",
  asyncHandler(isUserAuthenticatedMiddleware),
  validateUserRoleMiddleware([UserRole.ADMIN, UserRole.PROBLEM_SETTER]),
  zodValidateParams(problemIdInParamSchema),
  asyncHandler(getProblemByIdMiddleware),
  asyncHandler(verifyAndPublishProblemController)
);

export default problemRoutes;
