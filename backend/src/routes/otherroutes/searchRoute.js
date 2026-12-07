import express from "express";
import { globalSearch } from "../../controllers/otherscontrollers/searchController.js";
import { optionalAuth } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";
import { searchSchema } from "../../validations/search.validation.js";

const router = express.Router();

router.get("/search", optionalAuth, validate(searchSchema), globalSearch);

export default router;
