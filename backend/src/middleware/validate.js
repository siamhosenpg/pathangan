const SOURCES = ["body", "params", "query"];

const formatIssue = (issue, source) => {
  // .strict() এর কারণে অতিরিক্ত field এলে
  if (issue.code === "unrecognized_keys") {
    const keys = issue.keys.join(", ");
    return {
      source,
      field: keys,
      message: `অনুমোদিত নয় এমন field: ${keys}`,
    };
  }

  return {
    source,
    field: issue.path.join(".") || source,
    message: issue.message,
  };
};

/**
 * ব্যবহার: validate({ body: schema, params: schema, query: schema })
 * সফল হলে → req.validatedData = { body, params, query }
 * ব্যর্থ হলে → HTTP 400
 */
export const validate = (schemas) => {
  // ভুল key (যেমন `param`) দিলে সার্ভার চালুর সময়ই ধরা পড়বে
  const invalidKeys = Object.keys(schemas).filter((k) => !SOURCES.includes(k));
  if (invalidKeys.length > 0) {
    throw new Error(`validate(): অজানা key → ${invalidKeys.join(", ")}`);
  }

  return (req, res, next) => {
    const validatedData = {};
    const errors = [];

    for (const source of SOURCES) {
      const schema = schemas[source];
      if (!schema) continue;

      // Express 5-এ body না থাকলে undefined হয়, তাই ?? {}
      const result = schema.safeParse(req[source] ?? {});

      if (result.success) {
        validatedData[source] = result.data;
      } else {
        errors.push(
          ...result.error.issues.map((issue) => formatIssue(issue, source)),
        );
      }
    }

    if (errors.length > 0) {
      return res.status(400).json({
        success: false,
        message: errors[0].message, // আপনার app এখন যেভাবে `message` দেখায়, সেটাই কাজ করবে
        errors,
      });
    }

    req.validatedData = validatedData;
    next();
  };
};
